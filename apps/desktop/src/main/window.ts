import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { BrowserWindow, app, protocol, session, shell } from 'electron';

export const APP_SCHEME = 'deskfolk';
export const APP_ORIGIN = `${APP_SCHEME}://app`;

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
};

/** Production policy: only our own bundled files; no network, no inline or remote script. */
const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
  "object-src 'none'",
].join('; ');

/** Must run before the app is ready. */
export function registerAppScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: false, corsEnabled: false } },
  ]);
}

/** Serves the bundled interface from a fixed folder. Paths that escape it get a 404. */
export function serveInterface(rendererDir: string): void {
  protocol.handle(APP_SCHEME, async (request) => {
    const url = new URL(request.url);
    if (url.host !== 'app') return new Response('Not found', { status: 404 });
    const relative = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
    const target = normalize(join(rendererDir, relative));
    if (!target.startsWith(rendererDir + sep)) return new Response('Not found', { status: 404 });
    try {
      const body = await readFile(target);
      return new Response(new Uint8Array(body), {
        headers: {
          'content-type': MIME[extname(target).toLowerCase()] ?? 'application/octet-stream',
          'content-security-policy': CSP,
          'x-content-type-options': 'nosniff',
        },
      });
    } catch {
      return new Response('Not found', { status: 404 });
    }
  });
}

/** Origin the interface is loaded from. The dev server URL is only honoured in unpackaged builds. */
export function interfaceOrigin(): string {
  const dev = !app.isPackaged ? process.env.ELECTRON_RENDERER_URL : undefined;
  return dev ? new URL(dev).origin : APP_ORIGIN;
}

export function lockDownSession(): void {
  // The interface needs no device, location or media permission. Deny everything.
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  if (app.isPackaged) {
    // Packaged builds talk to nothing but their own bundled files.
    session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
      const allowed = details.url.startsWith(`${APP_ORIGIN}/`) || details.url.startsWith('devtools://');
      callback({ cancel: !allowed });
    });
  }
}

export function createMainWindow(preloadPath: string, options: { show: boolean }): BrowserWindow {
  const window = new BrowserWindow({
    width: 1366,
    height: 820,
    minWidth: 1100,
    minHeight: 680,
    show: false,
    title: 'Deskfolk',
    backgroundColor: '#F3F5F4',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    trafficLightPosition: { x: 16, y: 16 },
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
      spellcheck: true,
      devTools: !app.isPackaged,
    },
  });

  const origin = interfaceOrigin();
  // The window only ever shows our interface. Any other navigation is refused.
  window.webContents.on('will-navigate', (event, url) => {
    if (safeOrigin(url) !== origin) event.preventDefault();
  });
  window.webContents.on('will-redirect', (event, url) => {
    if (safeOrigin(url) !== origin) event.preventDefault();
  });
  window.webContents.setWindowOpenHandler(({ url }) => {
    // Plain https links (e.g. documentation) open in the user's browser, never in an app window.
    if (/^https:\/\//i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  window.webContents.on('will-attach-webview', (event) => event.preventDefault());

  if (options.show) window.once('ready-to-show', () => window.show());
  void window.loadURL(origin === APP_ORIGIN ? `${APP_ORIGIN}/index.html` : `${origin}/index.html`);
  return window;
}

export function safeOrigin(url: string): string | null {
  try {
    const parsed = new URL(url);
    // Custom schemes report an opaque origin; rebuild it from scheme and host.
    return parsed.origin === 'null' ? `${parsed.protocol}//${parsed.host}` : parsed.origin;
  } catch {
    return null;
  }
}

