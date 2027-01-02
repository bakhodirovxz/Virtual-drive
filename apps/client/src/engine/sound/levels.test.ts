import sounds from '@tosh/content/sounds.json';
import { CAR_LAYOUT, FLOATS_PER_CAR } from '@tosh/sim-wasm';
import { expect, it } from 'vitest';
import { crashOf, levelsOf, listenToCar, type CarNoise } from './levels';

const calm = { rain: 0, storm: 0, wet: 0, white: 0 };
const car: CarNoise = {
  rpm: 3000,
  limit: 6400,
  pedal: 0.5,
  speed: 15,
  slip: 0.3,
  hard: 4,
  loose: 0,
};

it('makes the engine louder, brighter and higher with the pedal and the speed', () => {
  const idle = levelsOf({ ...car, rpm: 850, pedal: 0, speed: 0 }, calm);
  const full = levelsOf({ ...car, rpm: 6000, pedal: 1 }, calm);
  expect(idle.engine).toBeGreaterThan(0);
  for (const name of ['engine', 'brightness', 'intake', 'cycle'] as const)
    expect(full[name]).toBeGreaterThan(idle[name]);
  expect(levelsOf({ ...car, rpm: 0, pedal: 1 }, calm)).toMatchObject({ engine: 0, intake: 0 });
});

it('squeals only when tyres slide on a hard, dry road', () => {
  expect(levelsOf(car, calm).skid).toBe(0);
  const sliding = { ...car, slip: 3 };
  const loud = levelsOf(sliding, calm).skid;
  expect(loud).toBeGreaterThan(0.1);
  expect(levelsOf(sliding, { ...calm, wet: 1 }).skid).toBeLessThan(loud / 2);
  expect(levelsOf(sliding, { ...calm, white: 1 }).skid).toBe(0);
  expect(levelsOf({ ...sliding, speed: 0 }, calm).skid).toBe(0);
});

it('leaves only the weather to somebody on foot', () => {
  const heard = levelsOf(null, { ...calm, rain: 1, wet: 1 });
  expect(heard).toMatchObject({ engine: 0, roll: 0, skid: 0, spray: 0, roof: 0 });
  expect(heard.rain).toBeGreaterThan(0);
  expect(heard.wind).toBe(sounds.wind.calm);
});

it('stays within the volume of a browser, whatever the car does', () => {
  const wild = { rpm: 9e9, limit: 6400, pedal: 9, speed: 900, slip: 1e6, hard: 4, loose: 4 };
  for (const [name, level] of Object.entries(levelsOf(wild, { ...calm, wet: 5, storm: 3 }))) {
    expect(Number.isFinite(level)).toBe(true);
    if (!/Hertz|cycle|brightness/.test(name)) expect(level).toBeLessThanOrEqual(1);
  }
});

it('reads which wheels slide and what they stand on', () => {
  const numbers = new Float32Array(FLOATS_PER_CAR);
  const wheel = (i: number, slip: number, surface: number) =>
    numbers.set([slip, surface], CAR_LAYOUT.wheels + i * CAR_LAYOUT.perWheel + 3);
  wheel(0, 0.5, 0);
  wheel(1, 2, 0);
  wheel(2, 9, 1); // slides on grass
  wheel(3, 9, -1); // in the air
  numbers[CAR_LAYOUT.speed] = -4;
  const heard = listenToCar(numbers, 6000, (surface) => surface === 0);
  expect(heard).toMatchObject({ slip: 2, hard: 2, loose: 1, speed: 4, limit: 6000 });
});

it('makes a hard blow louder than a scratch', () => {
  expect(crashOf(0.2, 0.2)).toBe(0);
  expect(crashOf(0.2, 0)).toBe(0); // another car
  expect(crashOf(0, 0.01)).toBeLessThan(crashOf(0, 0.1));
  expect(crashOf(0, 1)).toBe(1);
});
