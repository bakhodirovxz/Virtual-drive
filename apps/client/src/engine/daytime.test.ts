import { describe, expect, it } from 'vitest';
import { LOOKS, lookAt, sunAt } from './daytime';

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

describe('the look of every hour', () => {
  const winter = 15;
  const summer = 190;

  it('is day at noon and night at midnight, in every season', () => {
    for (const day of [winter, summer]) {
      expect(lookAt(12.4, day)).toMatchObject({ lamps: 0, windows: 0, stars: 0 });
      expect(lookAt(0, day)).toMatchObject({ lamps: 1, towards: LOOKS.night.towards });
      expect(lookAt(0, day).zenith).toBe(LOOKS.night.zenith);
    }
    // Winter evenings are early.
    expect(lookAt(18, winter).lamps).toBe(1);
    expect(lookAt(18, summer).lamps).toBe(0);
  });

  it('changes without a jump, and the light comes from above', () => {
    const minute = 1 / 60;
    for (const day of [winter, summer]) {
      let before = lookAt(0, day);
      for (let hour = minute; hour < 24; hour += minute) {
        const now = lookAt(hour, day);
        for (const key of [
          'brightness',
          'exposure',
          'lamps',
          'windows',
          'glowing',
          'stars',
        ] as const)
          expect(Math.abs(now[key] - before[key])).toBeLessThan(0.08);
        expect(now.towards[1]).toBeGreaterThan(0.05);
        const turned = Math.hypot(...now.towards.map((v, i) => v - (before.towards[i] ?? 0)));
        // The sun hands over to the moon only when neither of them shines.
        if (turned > 0.02) expect(now.brightness + before.brightness).toBeLessThan(0.02);
        before = now;
      }
    }
  });

  it('has fewer lit windows when people sleep', () => {
    expect(lookAt(2, winter).windows).toBeLessThan(lookAt(21, winter).windows / 4);
  });
});
