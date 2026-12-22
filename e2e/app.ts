import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const FIXTURES = join(ROOT, 'fixtures');
const SHOTS = join(ROOT, 'test-results', 'screens');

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
    args: [join(ROOT, 'apps/desktop')],
    env: { ...process.env, DESKFOLK_DATA_DIR: dataDir, DESKFOLK_DEMO: options.demo === false ? '0' : '1', ...options.env },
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

/** Clicks through onboarding to the last step. */
export async function finishOnboarding(page: Page, last: 'sample' | 'office'): Promise<void> {
  for (let i = 0; i < 8; i += 1) await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: last === 'sample' ? /Try the sample request|Start my first case/ : 'Go to my office' }).click();
}
