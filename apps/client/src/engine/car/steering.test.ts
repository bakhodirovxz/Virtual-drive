import { expect, test } from 'vitest';
import { DriverHands, usefulSteering, type Held } from './steering';

const CAR = { wheelbase: 2.4, angle: 35 };
const held = (change: Partial<Held>): Held => ({
  steer: 0,
  throttle: 0,
  brake: 0,
  handbrake: 0,
  device: 'keyboard',
  ...change,
});

test('all of the steering in a yard, and only a little on a fast road', () => {
  expect(usefulSteering(0, CAR, 'keyboard')).toBe(1);
  expect(usefulSteering(3, CAR, 'keyboard')).toBe(1);
  const town = usefulSteering(50 / 3.6, CAR, 'keyboard');
  const fast = usefulSteering(120 / 3.6, CAR, 'keyboard');
  expect(town).toBeLessThan(0.5);
  expect(fast).toBeLessThan(town);
  expect(fast).toBeGreaterThan(0.05);
});

test('a key turns the wheel smoothly, and it comes back when released', () => {
  const hands = new DriverHands();
  let steer = 0;
  for (let i = 0; i < 6; i++) {
    const next = hands.update(held({ steer: 1 }), 0, CAR, 1 / 60).steer;
    expect(next).toBeGreaterThan(steer);
    expect(next - steer).toBeLessThan(0.1);
    steer = next;
  }
  for (let i = 0; i < 30; i++) steer = hands.update(held({}), 0, CAR, 1 / 60).steer;
  expect(steer).toBe(0);
});

test('a trigger reaches the pedal at once, a key takes a moment', () => {
  const press = (device: Held['device']) =>
    new DriverHands().update(held({ throttle: 0.7, device }), 0, CAR, 1 / 60).throttle;
  expect(press('gamepad')).toBe(0.7);
  expect(press('keyboard')).toBeLessThan(0.3);
});
