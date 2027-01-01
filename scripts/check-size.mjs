// `pnpm size`: compares the built client with bench/size-limits.json. Sizes are gzip kB.
import { globSync, readFileSync } from 'node:fs';
import { extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const dist = fileURLToPath(new URL('../apps/client/dist', import.meta.url));
const limits = JSON.parse(readFileSync(new URL('../bench/size-limits.json', import.meta.url)));
const sizes = { total: 0 };
for (const entry of globSync('**/*', { cwd: dist, withFileTypes: true })) {
  if (!entry.isFile()) continue;
  const kb = gzipSync(readFileSync(`${entry.parentPath}/${entry.name}`)).length / 1000;
  const type = extname(entry.name).slice(1);
  sizes[type] = (sizes[type] ?? 0) + kb;
  sizes.total += kb;
}
if (sizes.total === 0) {
  console.error('Nothing is built. Run `pnpm build` first.');
  process.exit(1);
}
for (const [type, limit] of Object.entries(limits)) {
  const size = sizes[type] ?? 0;
  const ok = size <= limit;
  console.log(`${ok ? 'ok  ' : 'OVER'} ${type}: ${size.toFixed(0)} of ${limit} kB`);
  if (!ok) process.exitCode = 1;
}
