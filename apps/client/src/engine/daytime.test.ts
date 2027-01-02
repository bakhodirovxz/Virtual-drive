import { expect, it } from 'vitest';
import { LOOKS, sunAt } from './daytime';

const height = (hour: number) => (Math.asin(sunAt(hour)[1]) * 180) / Math.PI;

it('follows the sun over Yangiyoʻl in May', () => {
  // Noon comes about twenty minutes late, because the town lies west of its time zone.
  expect(height(12.33)).toBeCloseTo(90 - 41.11 + 20, 0);
  const [morning] = sunAt(8);
  const [evening, , south] = sunAt(18);
  expect(morning).toBeGreaterThan(0.5);
  expect(evening).toBeLessThan(-0.5);
  expect(south).toBeLessThan(0.1);
  expect(height(4)).toBeLessThan(0);
  expect(height(21)).toBeLessThan(0);
});

it('has a low sun at dusk, and a length of one for every direction', () => {
  expect(height(19)).toBeGreaterThan(3);
  expect(height(19)).toBeLessThan(10);
  for (const { towards } of Object.values(LOOKS)) expect(Math.hypot(...towards)).toBeCloseTo(1, 2);
});
