import { defineConfig } from '@playwright/test';

/** These point Deskfolk at pretend versions of Claude and Google, which a packaged app refuses. */
const NEED_PRETEND_SERVERS = ['chat', 'claude', 'gmail', 'inbox', 'practice'].map((name) => `**/${name}.spec.ts`);

/**
 * End-to-end tests drive the real built Electron app. Run `pnpm build` first (`pnpm test:e2e` does). With DESKFOLK_APP they
 * drive a packaged one instead (docs/DEPLOYMENT-MACOS.md).
 */
export default defineConfig({
  testDir: 'e2e',
  testIgnore: process.env.DESKFOLK_APP ? NEED_PRETEND_SERVERS : [],
  timeout: 120_000,
  expect: { timeout: 15_000 },
  workers: 1,
  fullyParallel: false,
  reporter: [['list']],
  outputDir: 'test-results',
});
