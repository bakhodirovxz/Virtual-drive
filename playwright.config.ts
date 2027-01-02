import { defineConfig } from '@playwright/test';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// A small invented town. The real map is too large for the repo.
const map = fileURLToPath(new URL('tools/mapgen/data/build/demo', import.meta.url));
if (!existsSync(`${map}/manifest.json`))
  throw new Error('No test map. In tools/mapgen run: python tests/make_demo.py data/build/demo');

// Uses the installed Google Chrome, which GitHub's Ubuntu runners also have.
export default defineConfig({
  testDir: 'apps/client/e2e',
  // CI has no GPU, and some of its machines are half as fast as others: there the town can take
  // more than 20 s to appear.
  timeout: process.env.CI ? 120_000 : 60_000,
  expect: { timeout: process.env.CI ? 40_000 : 20_000 },
  fullyParallel: true,
  // Without a GPU one town keeps the whole processor busy.
  workers: process.env.CI ? 1 : 2,
  forbidOnly: Boolean(process.env.CI),
  reporter: 'list',
  use: { baseURL: 'http://localhost:4173', channel: 'chrome' },
  webServer: {
    command: 'pnpm --filter client preview',
    url: 'http://localhost:4173',
    env: { TOSH_MAP: map },
    reuseExistingServer: false,
  },
});
