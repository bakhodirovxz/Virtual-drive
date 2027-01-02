import { expect, test, type Page } from '@playwright/test';

// CI has no GPU and draws the town on its processor. These tests look at the page and not at
// the sharpness of the picture, so they ask for a tenth of the pixels along each side.
const FEW_PIXELS = 'debug&resolution=0.1';

const stats = (page: Page) => page.getByTestId('stats');

async function hasWebGpu(page: Page): Promise<boolean> {
  return page.evaluate(async () => Boolean(await navigator.gpu?.requestAdapter()));
}

/** Fails the test on any uncaught error in the page. */
function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  return errors;
}

test('uses WebGPU when the browser has an adapter', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto(`/?${FEW_PIXELS}`);
  const expected = (await hasWebGpu(page)) ? 'webgpu' : 'webgl2';
  await expect(stats(page)).toHaveAttribute('data-backend', expected);
  expect(errors).toEqual([]);
});

test('?backend=webgl2 forces the fallback', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto(`/?backend=webgl2&${FEW_PIXELS}`);
  await expect(stats(page)).toHaveAttribute('data-backend', 'webgl2');
  expect(errors).toEqual([]);
});

test('a missing WebGPU adapter falls back to WebGL 2', async ({ page }) => {
  await page.addInitScript(() => {
    if (navigator.gpu) navigator.gpu.requestAdapter = () => Promise.resolve(null);
  });
  await page.goto(`/?${FEW_PIXELS}`);
  await expect(stats(page)).toHaveAttribute('data-backend', 'webgl2');
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('a lost WebGPU device continues on WebGL 2 and says so', async ({ page }) => {
  await page.goto('/?debug');
  test.skip(!(await hasWebGpu(page)), 'this machine has no WebGPU adapter');
  await page.addInitScript(() => {
    const requestDevice = GPUAdapter.prototype.requestDevice;
    GPUAdapter.prototype.requestDevice = async function (...args) {
      const device = await requestDevice.apply(this, args);
      const lost = new Promise((resolve) => {
        addEventListener('test:lose-device', () => resolve({ reason: 'unknown', message: 'test' }));
      });
      Object.defineProperty(device, 'lost', { value: lost });
      return device;
    };
  });
  const errors = watchErrors(page);
  await page.goto('/?debug');
  await expect(stats(page)).toHaveAttribute('data-backend', 'webgpu');
  await page.evaluate(() => dispatchEvent(new Event('test:lose-device')));
  await expect(stats(page)).toHaveAttribute('data-backend', 'webgl2');
  await expect(page.getByRole('status')).toContainText('WebGL 2');
  await expect(page.locator('.scene canvas')).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('a lost WebGL 2 context shows a message with a reload button', async ({ page }) => {
  await page.goto(`/?backend=webgl2&${FEW_PIXELS}`);
  await expect(stats(page)).toBeVisible();
  await page.evaluate(() => {
    const context = document.querySelector('canvas')?.getContext('webgl2');
    context?.getExtension('WEBGL_lose_context')?.loseContext();
  });
  await expect(page.getByRole('alert')).toBeVisible();
  await page.getByRole('alert').getByRole('button').click();
  await expect(stats(page)).toBeVisible();
});

test('no graphics at all shows a message', async ({ page }) => {
  await page.addInitScript(() => {
    if (navigator.gpu) navigator.gpu.requestAdapter = () => Promise.resolve(null);
    HTMLCanvasElement.prototype.getContext = () => null;
  });
  await page.goto('/');
  await expect(page.getByRole('alert')).toBeVisible();
});

test.describe('language', () => {
  test.use({ locale: 'de-DE' });
  test('falls back to Uzbek, switches, and remembers the choice', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'uz');
    await page.getByLabel('Til').selectOption('ru');
    await expect(page).toHaveTitle('Ташкентская область');
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
  });
});

test('keys move the camera and stop when the window loses focus', async ({ page }) => {
  await page.goto('/?scene=floor&backend=webgl2');
  await expect(stats(page)).toBeVisible();
  // Only the scene itself may change the picture, and only once the boxes have settled.
  // Without a GPU the scene runs slower than real time, so wait for a still picture.
  test.setTimeout(120_000);
  await page.addStyleTag({ content: '.ui { visibility: hidden }' });
  const canvas = page.locator('canvas');
  let still = await canvas.screenshot();
  await expect(async () => {
    const before = still;
    await page.waitForTimeout(1000);
    still = await canvas.screenshot();
    expect(still.equals(before)).toBe(true);
  }).toPass({ timeout: 90_000 });
  await page.keyboard.down('KeyE');
  await page.waitForTimeout(400);
  await page.evaluate(() => dispatchEvent(new Event('blur')));
  await page.waitForTimeout(600);
  const moved = await canvas.screenshot();
  await page.waitForTimeout(600);
  const later = await canvas.screenshot();
  expect(moved.equals(still)).toBe(false);
  expect(later.equals(moved)).toBe(true);
});

/** Runs in the page: what is cut off, too small to touch, or on top of something else. */
const layoutProblems = () => {
  const boxes = [...document.querySelectorAll('.panel, button')]
    .filter((element) => element.checkVisibility())
    .map((element) => ({
      element,
      name: element.className || element.tagName,
      clipped: element.scrollWidth > element.clientWidth + 1,
      small: element.matches('button, select') && element.clientHeight < 44,
      rect: element.getBoundingClientRect(),
    }));
  const found = boxes
    .filter(
      ({ rect, clipped, small }) =>
        clipped ||
        small ||
        rect.left < 0 ||
        rect.top < 0 ||
        rect.right > innerWidth ||
        rect.bottom > innerHeight,
    )
    .map(({ name }) => name);
  boxes.forEach((a, i) =>
    boxes.slice(i + 1).forEach((b) => {
      if (a.element.contains(b.element)) return;
      const apart =
        a.rect.right <= b.rect.left ||
        b.rect.right <= a.rect.left ||
        a.rect.bottom <= b.rect.top ||
        b.rect.bottom <= a.rect.top;
      if (!apart) found.push(`${a.name} overlaps ${b.name}`);
    }),
  );
  return found;
};

const HEIGHTS = { uz: 'Balandlik manbasi', ru: 'Источник высоты', en: 'Height source' };

for (const [width, height] of [
  [360, 640],
  [844, 390],
  [1440, 900],
  [2560, 1440],
] as const) {
  for (const locale of ['uz', 'ru', 'en'] as const) {
    test(`layout fits ${width}x${height} in ${locale}`, async ({ browser }, info) => {
      const page = await browser.newPage({ locale, viewport: { width, height } });
      await page.goto(`/?backend=webgl2&${FEW_PIXELS}`);
      const play = page.getByTestId('play');
      await expect(play).toBeVisible();
      const inMenu = await page.evaluate(layoutProblems);
      await page.screenshot({ path: info.outputPath('menu.png') });
      expect(inMenu).toEqual([]);
      await play.click();
      await expect(page.locator('.minimap')).toBeVisible();
      await page.getByRole('button', { name: HEIGHTS[locale] }).click();
      // A slow machine has longer numbers.
      await page.addStyleTag({ content: ".stats dd::after { content: '00000' }" });
      const problems = await page.evaluate(layoutProblems);
      await page.screenshot({ path: info.outputPath('layout.png') });
      expect(problems).toEqual([]);
      await page.getByTestId('door').click({ timeout: 40_000 });
      await expect(page.getByTestId('dashboard')).toBeHidden();
      await expect(page.getByTestId('door')).toBeVisible();
      const onFoot = await page.evaluate(layoutProblems);
      await page.screenshot({ path: info.outputPath('on-foot.png') });
      expect(onFoot).toEqual([]);
      await page.close();
    });
  }
}

test('the bench scene holds its full load and reports a result', async ({ page }, info) => {
  const errors = watchErrors(page);
  await page.goto('/?scene=bench&measure=1&backend=webgl2');
  await page.waitForFunction(() => 'benchResult' in window);
  const result = await page.evaluate(
    () => (window as unknown as { benchResult: { triangles: number } }).benchResult,
  );
  // 2,000 buildings of 12 triangles are the least that must be on screen.
  expect(result.triangles).toBeGreaterThan(24_000);
  await page.screenshot({ path: info.outputPath('bench.png') });
  expect(errors).toEqual([]);
});
