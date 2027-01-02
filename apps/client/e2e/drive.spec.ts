import { expect, test, type Locator, type Page } from '@playwright/test';

const speed = async (page: Page) => Number(await page.getByTestId('speed').innerText());

test('the player drives off, stops, and changes the camera and the car', async ({ page }) => {
  // Without a GPU the town runs slower than real time.
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/?backend=webgl2&resolution=0.1');
  await page.getByTestId('play').click({ timeout: 50_000 });
  const dashboard = page.getByTestId('dashboard');
  await expect(dashboard).toBeVisible();
  expect(await speed(page)).toBeLessThan(2);

  await page.keyboard.down('KeyW');
  await expect.poll(() => speed(page), { timeout: 40_000 }).toBeGreaterThan(15);
  await page.keyboard.up('KeyW');
  await page.keyboard.down('Space');
  await expect.poll(() => speed(page), { timeout: 40_000 }).toBe(0);
  await page.keyboard.up('Space');

  await expect(dashboard).toHaveAttribute('data-car', 'chaqmoq');
  await page.keyboard.press('KeyV');
  await expect(dashboard).toHaveAttribute('data-car', 'karvon');

  // The gas that was held for the old car must not drive the new one away.
  await page.keyboard.down('KeyW');
  await expect.poll(() => speed(page), { timeout: 40_000 }).toBeGreaterThan(10);
  await page.keyboard.press('KeyR');
  await expect.poll(() => speed(page)).toBeLessThan(2);
  await page.waitForTimeout(2000);
  expect(await speed(page)).toBeLessThan(2);
  await page.keyboard.up('KeyW');

  // Each car keeps its own colour.
  const first = await dashboard.getAttribute('data-colour');
  await page.keyboard.press('KeyB');
  await expect(dashboard).not.toHaveAttribute('data-colour', first ?? '');
  const second = await dashboard.getAttribute('data-colour');
  await page.keyboard.press('KeyB');
  await expect(dashboard).not.toHaveAttribute('data-colour', second ?? '');

  // A click must not keep the keyboard away from the car.
  const view = page.getByTestId('view');
  await view.click();
  await page.keyboard.down('KeyW');
  await expect.poll(() => speed(page), { timeout: 40_000 }).toBeGreaterThan(5);
  await page.keyboard.up('KeyW');
  await view.click();
  await expect(dashboard).toBeHidden();
  await page.keyboard.press('KeyC');
  await expect(dashboard).toBeVisible();
  expect(errors).toEqual([]);
});

test('the dashboard names the street, and its buttons and keys signal', async ({ page }) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/?backend=webgl2&resolution=0.1&time=day');
  await page.getByTestId('play').click({ timeout: 50_000 });
  await expect(page.getByTestId('street')).toHaveText(/\S/);
  await expect(page.locator('.limit')).toHaveText(/^\d+$/);
  await expect(page.getByTestId('fuel')).toHaveAttribute('aria-valuenow', '100');

  const pressed = (on: boolean) => ['aria-pressed', String(on)] as const;
  const [lights, left, right, hazard] = ['lights', 'signal-left', 'signal-right', 'hazard'].map(
    (id) => page.getByTestId(id),
  ) as [Locator, Locator, Locator, Locator];
  await expect(lights).toHaveAttribute(...pressed(false));
  await lights.click();
  await expect(lights).toHaveAttribute(...pressed(true));
  await page.keyboard.press('KeyL');
  await expect(lights).toHaveAttribute(...pressed(false));

  await left.click();
  await expect(left).toHaveClass('lit');
  await expect(left).not.toHaveClass('lit');
  await page.keyboard.press('KeyE');
  await expect(left).toHaveAttribute(...pressed(false));
  await expect(right).toHaveAttribute(...pressed(true));
  await page.keyboard.press('KeyX');
  await expect(hazard).toHaveAttribute(...pressed(true));
  await expect(left).toHaveClass('lit');

  await page.getByTestId('horn').click({ delay: 300 });
  await page.keyboard.press('KeyH', { delay: 300 });
  expect(errors).toEqual([]);
});

test('the player gets out, walks away, and calls the car; a reload keeps the place', async ({
  page,
}) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/?backend=webgl2&resolution=0.1&time=day');
  const play = page.getByTestId('play');
  await play.click({ timeout: 50_000 });
  const [dashboard, door] = [page.getByTestId('dashboard'), page.getByTestId('door')];
  await expect(dashboard).toBeVisible();

  // Out and in again.
  await page.keyboard.press('KeyF');
  await expect(dashboard).toBeHidden();
  await door.click();
  await expect(dashboard).toBeVisible();

  // Nobody gets out of a moving car.
  await page.keyboard.down('KeyW');
  await expect.poll(() => speed(page), { timeout: 40_000 }).toBeGreaterThan(15);
  await page.keyboard.press('KeyF');
  await expect(page.locator('.refusal')).toBeVisible();
  await expect(dashboard).toBeVisible();
  await page.keyboard.up('KeyW');
  await page.keyboard.down('Space');
  await expect.poll(() => speed(page), { timeout: 40_000 }).toBe(0);
  await page.keyboard.up('Space');

  await door.click();
  await expect(dashboard).toBeHidden();
  await page.keyboard.down('KeyS');
  await expect(door).toBeHidden({ timeout: 40_000 });
  await page.keyboard.up('KeyS');

  await page.reload();
  await play.click({ timeout: 50_000 });
  await expect(page.getByTestId('reset')).toBeVisible();
  await expect(dashboard).toBeHidden();
  await page.keyboard.press('KeyR');
  await expect(dashboard).toBeVisible({ timeout: 40_000 });
  expect(errors).toEqual([]);
});

test('sound starts with the first click, follows the volume, and is really there', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(() => {
    const Original = window.AudioContext;
    const heard = { contexts: [] as AudioContext[], meter: null as AnalyserNode | null };
    Object.assign(window, { heard });
    window.AudioContext = class extends Original {
      constructor() {
        super();
        heard.contexts.push(this);
        heard.meter = this.createAnalyser();
      }
    };
    const connect = AudioNode.prototype.connect as (to: AudioNode) => AudioNode;
    AudioNode.prototype.connect = function (this: AudioNode, to: AudioNode) {
      if (to instanceof AudioDestinationNode && heard.meter) connect.call(this, heard.meter);
      return connect.call(this, to);
    } as typeof AudioNode.prototype.connect;
  });
  type Heard = { heard: { contexts: AudioContext[]; meter: AnalyserNode | null } };
  const states = () =>
    page.evaluate(() => (window as unknown as Heard).heard.contexts.map(({ state }) => state));
  const loudness = () =>
    page.evaluate(() => {
      const { meter } = (window as unknown as Heard).heard;
      const samples = new Float32Array(meter?.fftSize ?? 0);
      meter?.getFloatTimeDomainData(samples);
      return Math.max(0, ...samples.map(Math.abs));
    });

  await page.goto('/?backend=webgl2&resolution=0.1&time=day');
  const play = page.getByTestId('play');
  await expect(play).toBeVisible({ timeout: 50_000 });
  expect(await states()).toEqual([]);
  await play.click();
  await expect(page.getByTestId('dashboard')).toBeVisible();
  await expect.poll(states).toEqual(['running']);
  await expect.poll(loudness).toBeGreaterThan(0.005);

  await page.keyboard.press('Escape');
  await page.getByTestId('volume').selectOption('off');
  await expect.poll(states).toEqual(['suspended']);
  await page.getByTestId('volume').selectOption('normal');
  await expect.poll(states).toEqual(['running']);
  expect(errors).toEqual([]);
});
