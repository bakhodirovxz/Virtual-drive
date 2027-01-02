import { expect, test, type Page } from '@playwright/test';

// The map is the invented town of tools/mapgen/tests/make_demo.py, two by two kilometres.

interface Tour {
  memoryBefore: number;
  memoryAfter: number;
  nearestHole: number;
  nearestFar: number;
  failedFiles: number;
}

const tourResult = (page: Page) =>
  page
    .waitForFunction(() => 'tourResult' in window, null, { timeout: 150_000 })
    .then(() => page.evaluate(() => (window as unknown as { tourResult: Tour }).tourResult));

async function open(page: Page, query = ''): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  // CI draws on its processor, so it gets a tenth of the pixels along each side.
  await page.goto(`/?backend=webgl2&debug&resolution=0.1${query}`);
  await expect(page.getByTestId('stats')).toBeVisible({ timeout: 50_000 });
  return errors;
}

test('solid ground arrives before the near pictures of the same tile', async ({ page }) => {
  const asked: string[] = [];
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith('/map/')) asked.push(pathname.slice(5));
  });
  await open(page);
  const near = asked.filter((name) => name.endsWith('full.glb')).map((n) => n.split('/')[0]);
  expect(near.length).toBeGreaterThan(0);
  for (const tile of near) {
    const order = ['collision.bin', 'light.glb', 'full.glb'].map((f) =>
      asked.indexOf(`${tile}/${f}`),
    );
    expect(order[0]).toBeGreaterThanOrEqual(0);
    expect(order).toEqual(order.toSorted((a, b) => a - b));
  }
});

test('a flight around the map gives its GPU memory back', async ({ page }) => {
  test.setTimeout(200_000);
  await page.setViewportSize({ width: 640, height: 360 });
  const errors = await open(page, '&tour=map');
  const { memoryBefore, memoryAfter, failedFiles } = await tourResult(page);
  expect(memoryBefore).toBeGreaterThan(1_000_000);
  expect(Math.abs(memoryAfter / memoryBefore - 1)).toBeLessThan(0.05);
  expect(failedFiles).toBe(0);
  expect(errors).toEqual([]);
});

test('the map screen moves the camera, and names its sources', async ({ page }) => {
  await open(page, '&at=-300,0');
  const small = page.locator('.minimap canvas');
  await expect(small).toBeVisible();
  // Reads the small map itself. A screenshot would wait for the slow scene behind it.
  const picture = () => small.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
  const before = await picture();
  await page.locator('.minimap > button').first().click();
  const map = page.getByRole('dialog').first();
  await expect(map).toBeVisible();
  await map.getByRole('button', { name: '© OpenStreetMap contributors' }).click();
  const sources = page.locator('.sources:modal');
  for (const text of ['Overture Maps Foundation', 'Copernicus WorldDEM-30 ©', 'liability'])
    await expect(sources).toContainText(text);
  await sources.getByRole('button').click();
  const box = await map.locator('canvas').boundingBox();
  if (!box) throw new Error('the map has no size');
  await page.mouse.click(box.x + box.width / 2 + 60, box.y + box.height / 2 + 40);
  await expect(map).toBeHidden();
  await expect(small).toBeVisible();
  await expect.poll(picture).not.toBe(before);
});

test('the town can be drawn at night', async ({ page }) => {
  const warnings: string[] = [];
  page.on('console', (line) => {
    if (/shader|program|GL_INVALID/i.test(line.text())) warnings.push(line.text());
  });
  const errors = await open(page, '&time=night&at=-300,0');
  await expect(page.locator('.minimap canvas')).toBeVisible();
  expect(errors).toEqual([]);
  expect(warnings).toEqual([]);
});

for (const weather of ['rain', 'snow'])
  test(`the town can be drawn in ${weather}`, async ({ page }) => {
    const errors = await open(page, `&time=night&weather=${weather}&at=-300,0`);
    await expect(page.locator('.minimap canvas')).toBeVisible();
    expect(errors).toEqual([]);
  });

test('the clock of the town runs, also in a winter night without power', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = await open(page, '&time=running&hour=23.7&season=winter&dark&at=-300,0');
  const clock = page.getByTestId('clock');
  // Five minutes of the town are ten seconds, and a slow machine needs some of them to load.
  await expect(clock).toHaveText(/^(23:[45]|00:)/);
  const first = await clock.innerText();
  await expect(clock).not.toHaveText(first);
  await expect(clock).toHaveText(/^00:/, { timeout: 60_000 });
  expect(errors).toEqual([]);
});

test('without a map the client shows the plain floor', async ({ page }) => {
  await page.route('**/map/manifest.json', (route) => route.fulfill({ status: 404 }));
  const errors = await open(page);
  await expect(page.locator('.minimap')).toHaveCount(0);
  expect(errors).toEqual([]);
});
