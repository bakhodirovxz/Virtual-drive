import life from '@tosh/content/life.json';
import { expect, it } from 'vitest';
import { PowerCuts } from './power-cuts';
import { seasonOn } from './season';
import { TownClock } from './town-clock';

const { every_minutes: every, last_minutes: last, radius } = life.power_cuts;

it('cuts the power near the player in winter, and gives it back', () => {
  const power = new PowerCuts(() => 0.5);
  const middle = ([a = 0, b = 0]: number[]) => 30 * (a + b);
  let dark = 0;
  let changes = 0;
  let before = 0;
  const seconds = middle(every) + middle(last) + 30;
  for (let i = 0; i < seconds * 50; i++) {
    power.advance(0.02, 'winter', 1000, -500);
    dark += power.dark * 0.02;
    if (power.dark !== before) changes++;
    before = power.dark;
  }
  expect(power.dark).toBe(0);
  expect(dark).toBeGreaterThan(middle(last) - 1);
  expect(dark).toBeLessThan(middle(last) + 1);
  expect(Math.hypot(power.x - 1000, power.z + 500)).toBeLessThan(radius);
  // It flickers when it goes and when it comes.
  expect(changes).toBeGreaterThan(4);
  expect(changes % 2).toBe(0);
});

it('keeps the light on in summer', () => {
  const power = new PowerCuts(() => 0);
  for (let i = 0; i < 10_000; i++) {
    power.advance(1, 'summer', 0, 0);
    expect(power.dark).toBe(0);
  }
});

it('runs through a day in the time of life.json, and stands still when told', () => {
  const clock = new TownClock();
  clock.choose('dusk');
  clock.advance(1000);
  expect(clock.hour).toBe(19);
  clock.choose('running');
  clock.advance(life.minutes_per_day * 30);
  expect(clock.hour).toBeCloseTo(7);
});

it('knows the season of a date', () => {
  const months = [0, 1, 2, 4, 5, 7, 8, 10, 11].map((month) => seasonOn(new Date(2027, month, 10)));
  expect(months.map((name) => name.slice(0, 2)).join()).toBe('wi,wi,sp,sp,su,su,au,au,wi');
});
