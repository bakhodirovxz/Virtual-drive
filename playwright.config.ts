import { defineConfig } from '@playwright/test';

// Uses the installed Google Chrome, which GitHub's Ubuntu runners also have.
export default defineConfig({
  testDir: 'apps/client/e2e',
  // CI has no GPU: at 2560x1440 the first frame alone can take longer than the default 5 s.
  timeout: 60_000,
  expect: { timeout: 20_000 },
  fullyParallel: true,
  workers: 2,
  forbidOnly: Boolean(process.env.CI),
  reporter: 'list',
  use: { baseURL: 'http://localhost:4173', channel: 'chrome' },
  webServer: {
    command: 'pnpm --filter client preview',
    url: 'http://localhost:4173',
    reuseExistingServer: false,
  },
});
