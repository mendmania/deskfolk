import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sq as SQ } from '../apps/desktop/src/renderer/locales/sq';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const FIXTURES = join(ROOT, 'fixtures');
const SHOTS = join(ROOT, 'test-results', 'screens');
/** The app as employees get it, when the tests should run against that instead of the build. */
const PACKAGED = process.env.DESKFOLK_APP?.trim();
/** Playwright keeps the build away from the real Keychain, but not a packaged app: macOS would ask whoever sits here for their password. */
const NO_KEYCHAIN = '--use-mock-keychain';

export function freshDataDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'deskfolk-e2e-'));
  // Each office is tens of megabytes of browser cache; without this every run would leave them behind.
  process.once('exit', () => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

export interface Launched {
  app: ElectronApplication;
  page: Page;
  errors: string[];
}

/** Starts the built app against an isolated data folder. No network, no real workspace. */
export async function launch(dataDir: string, options: { demo?: boolean; width?: number; height?: number; env?: Record<string, string> } = {}): Promise<Launched> {
  const app = await electron.launch({
    ...(PACKAGED ? { executablePath: PACKAGED, args: [NO_KEYCHAIN] } : { args: [join(ROOT, 'apps/desktop')] }),
    env: { ...process.env, DESKFOLK_DATA_DIR: dataDir, DESKFOLK_DEMO: options.demo === false ? '0' : '1', ...options.env },
  });
  // Copying in a test must not replace what whoever uses this computer has copied.
  await app.evaluate(({ clipboard }) => {
    let copied = '';
    clipboard.writeText = async (text) => void (copied = text);
    clipboard.readText = async () => copied;
  });
  const page = await app.firstWindow();
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  await page.setViewportSize({ width: options.width ?? 1366, height: options.height ?? 768 });
  await page.waitForLoadState('domcontentloaded');
  return { app, page, errors };
}

/** Makes the next native "open file" dialog return these paths. */
export async function nextOpenDialog(app: ElectronApplication, paths: string[]): Promise<void> {
  await app.evaluate(({ dialog }, filePaths) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths });
  }, paths);
}

/** What the next paste in another program would give. */
export const copied = (app: ElectronApplication): Promise<string> => app.evaluate(({ clipboard }) => clipboard.readText());

export async function nextSaveDialog(app: ElectronApplication, filePath: string): Promise<void> {
  await app.evaluate(({ dialog }, target) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: target });
  }, filePath);
}

export async function shot(page: Page, name: string): Promise<void> {
  // A picture taken halfway through a fade shows two screens at once.
  await page.evaluate(() => Promise.all(document.getAnimations().filter((animation) => animation.effect?.getComputedTiming().iterations !== Infinity).map((animation) => animation.finished.catch(() => undefined))));
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

/** The Albanian wording of an interface phrase. */
export const sq = (text: string, vars: Record<string, string | number> = {}): string =>
  Object.entries(vars).reduce((out, [name, value]) => out.replace(`{${name}}`, String(value)), SQ[text] ?? `missing: ${text}`);

const wordsIn = { en: (text: string) => text, sq };

/** Goes through the welcome without filling anything in. */
export async function finishOnboarding(page: Page, language: 'en' | 'sq' = 'en'): Promise<void> {
  const t = wordsIn[language];
  for (let i = 0; i < 2; i += 1) await page.getByRole('button', { name: t('Continue') }).click();
  await page.getByRole('button', { name: t('Go to my office') }).click();
}

/** Uses the menu, and unfolds it when the screen is one that most days pass without. */
export async function goTo(page: Page, screen: string): Promise<void> {
  const menu = page.getByRole('navigation', { name: 'Main' });
  const fold = menu.getByRole('button', { name: /^(More|Less)$/ });
  await fold.waitFor();
  const item = menu.getByRole('button', { name: new RegExp(`^${screen}`) });
  if (!(await item.isVisible())) await fold.click();
  await item.click();
}

/** The message box, on the first screen or in the window every other screen opens. */
export const messageBox = (page: Page) => page.getByLabel('Client message, or what you need');

/** A made-up client message, and the one click that prepares its reply. */
export async function startSample(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Sales inquiry (Lisi Studio)' }).click();
  await page.getByRole('button', { name: 'Prepare the reply' }).click();
}
