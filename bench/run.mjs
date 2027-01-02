/* global window, document -- used inside page.evaluate, which runs in the browser */
// `pnpm bench`: measures the bench scene, and a drive through the town at 120 km/h by day and by night, and compares
// them with bench/baseline.json. The town needs a built map, see the README.
// `pnpm bench:update`: stores the new numbers as the baseline. Explain why in the PR.
//
// The frame rate limit is off, so frame time shows the real cost and not the display's
// refresh rate. These are numbers for THIS computer. The small viewport is not a phone.
import { chromium } from '@playwright/test';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus, platform } from 'node:os';
import { fileURLToPath } from 'node:url';
import { preview } from 'vite';
import { compare } from './compare.mjs';

const SECONDS = 8;
const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
];
const BACKENDS = ['webgpu', 'webgl2'];
const bench = { scene: 'bench' };
const town = { tour: 'drive' };
const night = { tour: 'drive', time: 'night' };
/** One at a time: parallel runs would slow each other down. */
const RUNS = [
  ...VIEWPORTS.flatMap((viewport) =>
    BACKENDS.map((backend) => ({ viewport, backend, ask: bench })),
  ),
  ...[town, night].flatMap((ask) =>
    BACKENDS.map((backend) => ({ viewport: VIEWPORTS[1], backend, ask })),
  ),
];
const map = new URL('../tools/mapgen/data/build/yangiyol/manifest.json', import.meta.url);
if (!existsSync(map)) {
  console.error('No map to measure. Build it first: README, section on the map.');
  process.exit(1);
}
const baselineFile = fileURLToPath(new URL('baseline.json', import.meta.url));
const resultsDir = fileURLToPath(new URL('results', import.meta.url));

const round = (value) =>
  typeof value === 'number'
    ? Math.round(value * 1000) / 1000
    : typeof value === 'object'
      ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, round(v)]))
      : value;

const server = await preview({ root: fileURLToPath(new URL('../apps/client', import.meta.url)) });
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--disable-frame-rate-limit', '--disable-gpu-vsync'],
});
const runs = {};
let gpu = 'unknown GPU';
try {
  for (const { viewport, backend, ask } of RUNS) {
    const name = `${viewport.width}x${viewport.height} ${backend}${ask === town ? ' town' : ask === night ? ' night' : ''}`;
    const page = await browser.newPage({ viewport });
    const url = new URL(server.resolvedUrls.local[0]);
    url.search = new URLSearchParams({ ...ask, measure: SECONDS, backend }).toString();
    await page.goto(url.href);
    await page.waitForFunction(() => window.benchResult, null, { timeout: 90_000 });
    const result = await page.evaluate(() => window.benchResult);
    if (result.backend !== backend) throw new Error(`${name}: ran on ${result.backend}`);
    gpu = await page.evaluate(() => {
      const gl = document.createElement('canvas').getContext('webgl2');
      const info = gl?.getExtension('WEBGL_debug_renderer_info');
      return info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : 'unknown GPU';
    });
    runs[name] = round(result);
    const { frameMs, cpuMs, simMs, drawCalls, triangles } = runs[name];
    console.log(
      `${name}: frame ${frameMs.median} ms (p95 ${frameMs.p95}), cpu ${cpuMs.median}, ` +
        `sim ${simMs.median}, ${drawCalls} draw calls, ${triangles} triangles`,
    );
    await page.close();
  }
} finally {
  await browser.close();
  await server.close();
}

const report = { machine: `${platform()}, ${cpus()[0]?.model.trim()}, ${gpu}`, runs };
const json = `${JSON.stringify(report, null, 2)}\n`;
mkdirSync(resultsDir, { recursive: true });
writeFileSync(`${resultsDir}/latest.json`, json);

if (process.argv.includes('--update') || !existsSync(baselineFile)) {
  writeFileSync(baselineFile, json);
  console.log('Stored as the new bench/baseline.json');
} else {
  const { regressions, notes } = compare(JSON.parse(readFileSync(baselineFile)), report);
  for (const line of [...notes, ...regressions.map((r) => `WORSE ${r}`)]) console.log(line);
  if (regressions.length > 0) process.exit(1);
  console.log('bench: no regressions against the baseline');
}
