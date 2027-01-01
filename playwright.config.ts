import { defineConfig } from '@playwright/test';

// Uses the installed Google Chrome, which GitHub's Ubuntu runners also have.
export default defineConfig({
  testDir: 'apps/client/e2e',
  timeout: 30_000,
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
