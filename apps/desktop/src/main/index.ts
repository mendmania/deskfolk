import { existsSync, readFileSync } from 'node:fs';
import { url as inspectorUrl } from 'node:inspector';
import { join } from 'node:path';
import { type BrowserWindow, Menu, Tray, app, ipcMain, nativeImage, powerMonitor } from 'electron';
import { API, createOffice, parseProfileJson, seedDemoWorkspace, type CommandResult, type EmployeeProfile, type Office } from '@deskfolk/core';
import { CHANNEL_CHANGED, CHANNEL_INVOKE, CHANNEL_NAVIGATE } from '../shared/bridge';
import { ClaudeAppConnection } from './claude-app';
import { CopiedMessage } from './copied-message';
import { MailboxConnection } from './google';
import { createHost } from './host';
import { showNotification } from './notifications';
import { applyPendingRestore, resolveMode, workspacePaths } from './paths';
import { SecretStore } from './secrets';
import { createMainWindow, interfaceOrigin, lockDownSession, registerAppScheme, safeOrigin, serveInterface } from './window';

const launchedAt = performance.now();
let startupMs: number | null = null;
let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let office: Office | null = null;
let claudeApp: ClaudeAppConnection | null = null;
let quitting = false;
/** Automated checks run without a window or a notification on the screen. */
const headless = process.env.DESKFOLK_HEADLESS === '1';

registerAppScheme();

// A separate data folder is a separate office: give it its own Chromium profile and its own single-instance lock,
// so tests and an administrator's second workspace never collide with the employee's running app.
const dataDirOverride = process.env.DESKFOLK_DATA_DIR?.trim();
if (dataDirOverride) app.setPath('userData', dataDirOverride);

// Chromium's debugging port would let another program click in Deskfolk, and no fuse closes it. Only the packaged copy
// for the end-to-end tests may be driven through it; that is the one in which Node's inspector opens as well.
const debugged = ['remote-debugging-port', 'remote-debugging-pipe'].some((name) => app.commandLine.hasSwitch(name));

// A second launch focuses the running office instead of opening a second database connection.
if (app.isPackaged && debugged && !inspectorUrl()) {
  app.exit(1);
} else if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => showWindow());
  void app.whenReady().then(start);
}

async function start(): Promise<void> {
  const mode = resolveMode();
  const paths = workspacePaths(mode);
  const rollback = applyPendingRestore(paths);
  if (rollback) console.info('[deskfolk] restored a backup; the previous workspace was kept at', rollback);

  const tokens = new SecretStore(paths.tokenFile);
  const claudeKey = new SecretStore(paths.claudeKeyFile);
  const googleRefreshToken = new SecretStore(paths.googleRefreshFile);
  const googleClientSecret = new SecretStore(paths.googleClientSecretFile);
  const mailbox = new MailboxConnection(() => current, googleRefreshToken, googleClientSecret);
  const current = createOffice({
    dbPath: paths.database,
    documentsDir: paths.documents,
    mode,
    fixturesDir: paths.fixtures,
    initialProfile: mode === 'demo' ? demoProfile(paths.fixtures) : undefined,
    getGatewayToken: () => tokens.get(),
    getClaudeKey: () => claudeKey.get(),
    claudeBaseUrl: claudeAddressOverride(),
    getSourceKey: (id) => new SecretStore(paths.sourceKeyFile(id)).get(),
    mailbox: { getAccessToken: mailbox.getAccessToken, baseUrl: mailbox.endpoints?.gmail, chatBaseUrl: mailbox.endpoints?.chat },
    onChange: (topics) => {
      if (topics.includes('workspace')) claudeApp?.sync();
      mainWindow?.webContents.send(CHANNEL_CHANGED, topics);
    },
    onNotify: (request) => {
      if (headless) return;
      const state = current.state();
      showNotification(request, { settings: state.settings, timeZone: state.timeZone, now: current.clock.now(), window: () => mainWindow, attention: askForAttention });
    },
  });
  office = current;
  claudeApp = new ClaudeAppConnection(current, paths.base);
  if (mode === 'demo') seedDemoWorkspace(current);
  current.start();
  claudeApp.sync();

  lockDownSession();
  serveInterface(join(import.meta.dirname, '../renderer'));

  const copied = new CopiedMessage({
    show: () => {
      showWindow();
      // The keys were pressed in another program, which macOS would otherwise leave in front.
      if (!headless) app.focus({ steal: true });
    },
    ready: () => current.state().onboarded,
    announce: () => mainWindow?.webContents.send(CHANNEL_NAVIGATE, { caseId: null, screen: 'new-work' }),
  });

  const host = createHost({
    office: current,
    paths,
    tokens,
    claudeKey,
    mailbox,
    claudeApp,
    copied,
    googleClientSecret,
    googleRefreshToken,
    window: () => mainWindow,
    startupMs: () => startupMs,
    applyBackgroundSettings: () => applyBackground(current),
  });

  ipcMain.handle(CHANNEL_INVOKE, async (event, name: unknown, input: unknown): Promise<CommandResult<unknown>> => {
    // Only the top frame of our own window, showing our own interface, may issue commands.
    const frame = event.senderFrame;
    const trusted = frame !== null && mainWindow !== null && frame === mainWindow.webContents.mainFrame && safeOrigin(frame.url) === interfaceOrigin();
    if (!trusted || typeof name !== 'string') return { ok: false, error: { kind: 'policy', message: 'Request refused.' } };
    if (host.has(name)) return host.execute(name, input);
    if (!Object.hasOwn(API, name)) return { ok: false, error: { kind: 'validation', message: 'Unknown command.' } };
    if (name.startsWith('demo.') && current.mode !== 'demo') return { ok: false, error: { kind: 'policy', message: 'Only available in the demo office.' } };
    return current.execute(name as keyof typeof API, input);
  });

  // The scheduler is a cheap, idempotent pass: on a timer, and whenever the computer wakes.
  const timer = setInterval(() => current.tick(), 30_000);
  powerMonitor.on('resume', () => current.tick());
  powerMonitor.on('unlock-screen', () => current.tick());
  app.on('before-quit', () => {
    quitting = true;
    clearInterval(timer);
  });
  app.on('will-quit', () => {
    copied.listen(false);
    claudeApp?.close();
    current.close();
  });

  buildMenu();
  openWindow();
  applyBackground(current);
  // A second office beside the employee's own does not take the keys from it unless someone asks for that there.
  copied.listen(!dataDirOverride && current.state().settings.background.shortcut);

  app.on('activate', () => showWindow());
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin' && !current.state().settings.background.tray) app.quit();
  });
}

/** Lets the end-to-end tests use a local fake. Packaged apps always talk to Anthropic. */
function claudeAddressOverride(): string | undefined {
  return app.isPackaged ? undefined : process.env.DESKFOLK_CLAUDE_BASE_URL?.trim() || undefined;
}

/** The demo office opens as the fictional sales employee from the first scenario. */
function demoProfile(fixtures: string): EmployeeProfile | undefined {
  const file = join(fixtures, 'profiles', 'arta-sales.deskfolk.json');
  if (!existsSync(file)) return undefined;
  const parsed = parseProfileJson(readFileSync(file, 'utf8'));
  return parsed.ok ? parsed.profile : undefined;
}

function openWindow(): void {
  const window = createMainWindow(join(import.meta.dirname, '../preload/index.cjs'), { show: !headless });
  mainWindow = window;
  window.webContents.once('did-finish-load', () => {
    if (startupMs === null) startupMs = Math.round(performance.now() - launchedAt);
  });
  window.on('close', (event) => {
    // With background mode on, closing the window keeps reminders running in the tray.
    if (!quitting && office?.state().settings.background.tray) {
      event.preventDefault();
      window.hide();
    }
  });
  window.on('closed', () => {
    if (mainWindow === window) mainWindow = null;
  });
}

function showWindow(): void {
  if (!mainWindow) {
    openWindow();
    return;
  }
  if (headless) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

/** Moves the app’s icon until the employee looks: what is left when the system shows no notification. */
function askForAttention(): void {
  if (process.platform === 'darwin') app.dock?.bounce('critical');
  else mainWindow?.flashFrame(true);
}

function applyBackground(current: Office): void {
  const { tray: useTray, startAtLogin } = current.state().settings.background;
  // Only touch the operating system's login items when the employee's choice differs from what is registered.
  if (app.isPackaged && app.getLoginItemSettings().openAtLogin !== startAtLogin) app.setLoginItemSettings({ openAtLogin: startAtLogin });
  if (useTray && !tray) {
    tray = new Tray(trayIcon());
    tray.setToolTip('Deskfolk');
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: 'Open Deskfolk', click: () => showWindow() },
        { type: 'separator' },
        { label: 'Quit', click: () => app.quit() },
      ]),
    );
    tray.on('click', () => showWindow());
  } else if (!useTray && tray) {
    tray.destroy();
    tray = null;
  }
}

/** A 16×16 monochrome desk mark, drawn here so the app ships no binary tray asset. */
function trayIcon(): Electron.NativeImage {
  const size = 16;
  const rows = [
    '................',
    '................',
    '..############..',
    '..#..........#..',
    '..#..######..#..',
    '..#..........#..',
    '..#..####....#..',
    '..#..........#..',
    '..############..',
    '......####......',
    '......####......',
    '..############..',
    '..##........##..',
    '..##........##..',
    '................',
    '................',
  ];
  const buffer = Buffer.alloc(size * size * 4);
  rows.forEach((row, y) => {
    [...row].forEach((cell, x) => {
      if (cell === '#') buffer.writeUInt32LE(0xff000000, (y * size + x) * 4);
    });
  });
  const image = nativeImage.createFromBitmap(buffer, { width: size, height: size });
  image.setTemplateImage(true);
  return image;
}

function buildMenu(): void {
  const isMac = process.platform === 'darwin';
  const template: Electron.MenuItemConstructorOptions[] = [
    ...(isMac ? [{ role: 'appMenu' as const }] : []),
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
        ...(app.isPackaged ? [] : [{ type: 'separator' as const }, { role: 'reload' as const }, { role: 'toggleDevTools' as const }]),
      ],
    },
    { role: 'windowMenu' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
