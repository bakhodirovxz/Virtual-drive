import { expect, test, type Page } from '@playwright/test';

const ADDRESS = '/?backend=webgl2&resolution=0.1';

interface Saved {
  car: string;
  paints: Record<string, number>;
  x: number;
  z: number;
}

const saved = (page: Page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem('game') ?? 'null') as Saved | null);

/** The town of the tests is invented, so it borrows the name and the places of the real one. */
async function open(page: Page): Promise<void> {
  await page.route('**/map/manifest.json', async (route) => {
    const response = await route.fetch();
    const manifest = (await response.json()) as object;
    await route.fulfill({ response, json: { ...manifest, area: 'yangiyol' } });
  });
  await page.goto(ADDRESS);
}

test('the menu chooses the car and the place, and the next visit goes on there', async ({
  page,
}) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await open(page);
  const play = page.getByTestId('play');
  await expect(play).toHaveText(/Start|Boshlash/, { timeout: 50_000 });
  // What only a developer needs stays out of the game.
  await expect(page.getByTestId('stats')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '© OpenStreetMap contributors' })).toBeVisible();

  await page.getByRole('button', { name: 'Zumrad' }).click();
  await page.locator('.colours button').nth(3).click();
  await page.locator('.choices select').first().selectOption('culture');
  // The car must not move while the menu is open, whatever is pressed.
  await page.locator('h1').click();
  await page.keyboard.press('KeyV');
  await play.click();
  const dashboard = page.getByTestId('dashboard');
  await expect(dashboard).toHaveAttribute('data-car', 'zumrad', { timeout: 40_000 });
  const colour = await dashboard.getAttribute('data-colour');

  await page.reload();
  await expect(play).toHaveText(/Continue|Davom etish/, { timeout: 50_000 });
  const game = await saved(page);
  expect(game).toMatchObject({ car: 'zumrad', paints: { zumrad: 3 } });
  expect(Math.hypot((game?.x ?? 0) + 568, (game?.z ?? 0) + 222)).toBeLessThan(300);
  await play.press('Enter');
  await expect(dashboard).toHaveAttribute('data-car', 'zumrad', { timeout: 40_000 });
  await expect(dashboard).toHaveAttribute('data-colour', colour ?? '');
  await page.keyboard.press('Escape');
  await expect(play).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dashboard).toBeVisible();
  expect(errors).toEqual([]);
});

test('other graphics start the scene anew and are remembered', async ({ page }) => {
  test.setTimeout(120_000);
  await open(page);
  const graphics = page.locator('.choices select').last();
  await expect(graphics).toHaveValue('high', { timeout: 50_000 });
  await page.getByRole('button', { name: 'Karvon' }).click();
  await graphics.selectOption('low');
  await expect(page.getByRole('button', { name: 'Karvon' })).toHaveAttribute(
    'aria-pressed',
    'true',
    { timeout: 50_000 },
  );
  await expect(graphics).toHaveValue('low');
  const time = page.locator('.choices select').nth(1);
  await expect(time).toHaveValue('running');
  await time.selectOption('night');
  const weather = page.locator('.choices select').nth(3);
  await expect(weather).toHaveValue('changing');
  await weather.selectOption('snow');
  const season = page.locator('.choices select').nth(2);
  await season.selectOption('autumn');
  await expect(page.locator('.scene canvas')).toHaveCount(1);
  await page.reload();
  await expect(graphics).toHaveValue('low', { timeout: 50_000 });
  await expect(time).toHaveValue('night');
  await expect(weather).toHaveValue('snow');
  await expect(season).toHaveValue('autumn');
});
