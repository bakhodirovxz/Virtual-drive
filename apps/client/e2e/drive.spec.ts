import { expect, test, type Page } from '@playwright/test';

const speed = async (page: Page) => Number(await page.getByTestId('speed').innerText());

test('the player drives off, stops, and changes the camera and the car', async ({ page }) => {
  // Without a GPU the town runs slower than real time.
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/?backend=webgl2&resolution=0.1');
  const dashboard = page.getByTestId('dashboard');
  await expect(dashboard).toBeVisible({ timeout: 50_000 });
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

  // Each car keeps its own colour.
  const first = await dashboard.getAttribute('data-colour');
  await page.keyboard.press('KeyB');
  await expect(dashboard).not.toHaveAttribute('data-colour', first ?? '');
  const second = await dashboard.getAttribute('data-colour');
  await page.getByTestId('paint').click();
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
