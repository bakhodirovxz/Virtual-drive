import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { include: ['{apps,packages,crates}/**/*.test.{ts,tsx,mjs}', 'scripts/**/*.test.mjs'] },
});
