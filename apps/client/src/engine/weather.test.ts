import { describe, expect, it } from 'vitest';
import { LOOKS } from './daytime';
import { SEASONS } from './season';
import { AIRS, lookIn, WeatherClock, WEATHERS } from './weather';

const run = (clock: WeatherClock, seconds: number) => {
  for (let i = 0; i < seconds * 10; i++) clock.advance(0.1);
};

describe('the weather', () => {
  it('is there at once when it is chosen, with its ground', () => {
    const clock = new WeatherClock();
    expect(clock.ground).toBe('dry');
    for (const [name, ground] of [
      ['rain', 'wet'],
      ['snow', 'snow'],
      ['fog', 'dry'],
    ] as const) {
      clock.choose(name);
      expect(clock.air).toEqual(AIRS[name]);
      expect(clock.ground).toBe(ground);
      run(clock, 1000);
      expect(clock.name).toBe(name);
    }
  });

  it('changes slowly, and the road dries after the rain', () => {
    // Clear, then cloudy, then rain, then cloudy.
    const clock = new WeatherClock(() => 0.4);
    clock.choose('changing');
    const jumps: number[] = [];
    const grounds: string[] = [];
    let before = clock.air.sun;
    for (let i = 0; i < 9000; i++) {
      clock.advance(0.1);
      jumps.push(Math.abs(clock.air.sun - before));
      before = clock.air.sun;
      if (grounds.at(-1) !== clock.ground) grounds.push(clock.ground);
    }
    expect(Math.max(...jumps)).toBeLessThan(0.01);
    expect(grounds.slice(0, 3)).toEqual(['dry', 'wet', 'dry']);
  });

  it('never rains out of a blue sky', () => {
    let seed = 1;
    const clock = new WeatherClock(() => (seed = (seed * 16807) % 2147483647) / 2147483647);
    clock.choose('changing');
    const seen = new Set<string>();
    let before = clock.name;
    for (let i = 0; i < 100_000; i++) {
      clock.advance(1);
      if (clock.name === 'rain' || clock.name === 'snow')
        expect(['cloudy', clock.name]).toContain(before);
      before = clock.name;
      seen.add(before);
    }
    // Without snow and fog, which belong to other seasons.
    expect(seen.size).toBe(WEATHERS.length - 2);
  });

  it('brings snow only in winter', () => {
    for (const season of SEASONS) {
      let seed = 7;
      const clock = new WeatherClock(() => (seed = (seed * 16807) % 2147483647) / 2147483647);
      clock.season = season;
      clock.choose('changing');
      const seen = new Set<string>();
      for (let i = 0; i < 50_000; i++) {
        clock.advance(1);
        seen.add(clock.name);
      }
      expect(seen.has('snow')).toBe(season === 'winter');
      expect(seen.has('rain')).toBe(true);
    }
  });

  it('leaves water where snow has melted', () => {
    const clock = new WeatherClock(() => 0);
    clock.choose('snow');
    clock.choose('changing');
    run(clock, 120 + 25 + 60);
    expect(clock.white).toBeLessThan(0.6);
    expect(clock.ground).toBe('wet');
  });
});

it('leaves the clear look as it is, and hides sun and stars behind clouds', () => {
  expect(lookIn(LOOKS.day, AIRS.clear)).toEqual(LOOKS.day);
  expect(lookIn(LOOKS.night, AIRS.fog).stars).toBe(0);
  const rain = lookIn(LOOKS.day, AIRS.rain);
  expect(rain.disk).toBe(0);
  expect(rain.brightness).toBeLessThan(LOOKS.day.brightness / 4);
});
