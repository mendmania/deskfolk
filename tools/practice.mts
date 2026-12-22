#!/usr/bin/env tsx
// Practice office: Deskfolk with a pretend Google Chat on this computer, to try the Inbox without a Google account.
//   pnpm practice
// Every start is a new office in a temporary folder, removed when Deskfolk closes. The demo and live offices are not touched.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startPractice } from './practice/office.mts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const windows = process.platform === 'win32';

function openInBrowser(url: string): void {
  const [command, args] = windows ? ['cmd', ['/c', 'start', '', url]] : [process.platform === 'darwin' ? 'open' : 'xdg-open', [url]];
  spawn(command as string, args as string[], { stdio: 'ignore' }).on('error', () => undefined);
}

const dataDir = mkdtempSync(join(tmpdir(), 'deskfolk-practice-'));
process.once('exit', () => rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));

const practice = await startPractice(dataDir);
console.log(`\nPractice Google Chat, with the steps to follow: ${practice.url}\nTo stop, quit Deskfolk or press Ctrl+C here.\n`);
openInBrowser(practice.url);

const app = spawn('pnpm', ['dev'], { cwd: root, env: { ...process.env, ...practice.env }, stdio: 'inherit', shell: windows });
// Ctrl+C reaches Deskfolk too. Wait for it to close before its folder is removed.
process.on('SIGINT', () => undefined);
for (const signal of ['SIGTERM', 'SIGHUP'] as const) process.on(signal, () => app.kill(signal));
app.on('error', (error) => {
  console.error(`Deskfolk could not be started: ${error.message}`);
  process.exit(1);
});
app.on('exit', (code, signal) => process.exit(signal || code === null ? 0 : code));
