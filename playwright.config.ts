import { defineConfig } from '@playwright/test';

/** End-to-end tests drive the real built Electron app. Run `pnpm build` first (`pnpm test:e2e` does). */
export default defineConfig({
  testDir: 'e2e',
  timeout: 120_000,
  expect: { timeout: 15_000 },
  workers: 1,
  fullyParallel: false,
  reporter: [['list']],
  outputDir: 'test-results',
});
