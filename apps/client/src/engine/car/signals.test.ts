import driving from '@tosh/content/driving.json';
import { expect, test } from 'vitest';
import { Signals } from './signals';

const STEP = 1 / 60;
/** Turns by so many degrees to the left in a second, and then goes straight for another. */
function bend(signals: Signals, degrees: number, speed = 8): void {
  for (let i = 1; i <= 60; i++) signals.advance(STEP, ((degrees / 60) * i * Math.PI) / 180, speed);
  for (let i = 0; i < 60; i++) signals.advance(STEP, (degrees * Math.PI) / 180, speed);
}

test('an indicator blinks on its side only, and the same key ends it', () => {
  const signals = new Signals();
  signals.indicate('left');
  expect([signals.lit('left'), signals.lit('right')]).toEqual([true, false]);
  signals.advance(driving.signals.blink_seconds * 0.75, 0, 0);
  expect(signals.lit('left')).toBe(false);
  signals.indicate('left');
  expect(signals.turn).toBeNull();
});

test('an indicator goes out after the turn, but not after a bend or a turn the other way', () => {
  const after = (degrees: number, speed?: number) => {
    const signals = new Signals();
    signals.indicate('left');
    bend(signals, degrees, speed);
    return signals.turn;
  };
  expect(after(90)).toBeNull();
  expect(after(20)).toBe('left');
  expect(after(-90)).toBe('left');
  expect(after(90, 0)).toBe('left'); // still waiting in the middle of it
});

test('hazard lights blink on both sides and do not end by themselves', () => {
  const signals = new Signals();
  signals.warn();
  expect([signals.lit('left'), signals.lit('right')]).toEqual([true, true]);
  bend(signals, 90);
  expect(signals.hazard).toBe(true);
});

test('the lights come on at dusk, and the driver has the last word until dawn', () => {
  const signals = new Signals();
  expect(signals.lights).toBe(false);
  signals.needed = true;
  expect(signals.lights).toBe(true);
  signals.switchLights();
  signals.needed = true;
  expect(signals.lights).toBe(false);
  signals.needed = false;
  signals.switchLights();
  expect(signals.lights).toBe(true);
  signals.needed = true;
  signals.needed = false;
  expect(signals.lights).toBe(false);
});
