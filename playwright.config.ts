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
    env: { TOSH_MAP: map },
    reuseExistingServer: false,
  },
});
