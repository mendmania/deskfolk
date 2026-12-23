import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { freshDataDir } from './app';

const APP = process.env.DESKFOLK_APP ?? '';
test.skip(!APP, 'needs a packaged app, see docs/DEPLOYMENT-MACOS.md');

/** Starts the app the way another program on the computer could. Its exit code, or null when it was still running at the end. */
function start(dataDir: string, args: string[], env: Record<string, string> = {}): Promise<number | null> {
  return new Promise((resolve) => {
    const app = spawn(APP, [...args, '--use-mock-keychain'], { env: { ...process.env, DESKFOLK_DATA_DIR: dataDir, DESKFOLK_HEADLESS: '1', ...env }, stdio: 'ignore' });
    const enough = setTimeout(() => app.kill('SIGKILL'), 5_000);
    app.on('exit', (code) => {
      clearTimeout(enough);
      resolve(code);
    });
  });
}

test('another program cannot drive the app through a debugging port', async () => {
  const dir = freshDataDir();
  expect(await start(dir, ['--remote-debugging-port=0'])).toBe(1);
  expect(existsSync(join(dir, 'workspace'))).toBe(false);
});

test('another program cannot run its own code as the app', async () => {
  const dir = freshDataDir();
  const proof = join(dir, 'ran');
  const code = `require('fs').writeFileSync(${JSON.stringify(proof)}, '')`;
  await start(dir, ['-e', code], { ELECTRON_RUN_AS_NODE: '1' });
  expect(existsSync(proof)).toBe(false);
});
