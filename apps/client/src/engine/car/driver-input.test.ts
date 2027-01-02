import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { DriverInput, type Action } from './driver-input';

let page: EventTarget;
let input: DriverInput;
let actions: Action[];
let pads: unknown[];

beforeEach(() => {
  page = new EventTarget();
  pads = [];
  actions = [];
  vi.stubGlobal('addEventListener', page.addEventListener.bind(page));
  vi.stubGlobal('document', new EventTarget());
  vi.stubGlobal('navigator', { getGamepads: () => pads });
  vi.stubGlobal('Element', Map); // any class that no target here belongs to
  input = new DriverInput(new EventTarget() as HTMLElement, (action) => actions.push(action));
  input.driving = true;
});
afterEach(() => {
  input.dispose();
  vi.unstubAllGlobals();
});

const key = (type: 'keydown' | 'keyup', code: string, more = {}) =>
  page.dispatchEvent(Object.assign(new Event(type), { code, ...more }));

test('keys drive, and opposite keys cancel each other', () => {
  key('keydown', 'KeyW');
  key('keydown', 'ArrowLeft');
  expect(input.read(0)).toMatchObject({ throttle: 1, steer: -1, brake: 0, device: 'keyboard' });
  key('keydown', 'KeyD');
  expect(input.read(0).steer).toBe(0);
  key('keyup', 'KeyW');
  expect(input.read(0).throttle).toBe(0);
});

test('leaving the window lets go of everything', () => {
  key('keydown', 'KeyW');
  page.dispatchEvent(new Event('blur'));
  expect(input.read(0).throttle).toBe(0);
});

test('a key that is still held after release() counts only when pressed anew', () => {
  key('keydown', 'KeyW');
  input.release();
  key('keydown', 'KeyW', { repeat: true });
  expect(input.read(0).throttle).toBe(0);
  key('keyup', 'KeyW');
  key('keydown', 'KeyW');
  expect(input.read(0).throttle).toBe(1);
});

test('a shortcut acts once, and browser shortcuts stay free', () => {
  key('keydown', 'KeyR');
  key('keydown', 'KeyR', { repeat: true });
  key('keydown', 'KeyR', { ctrlKey: true });
  expect(actions).toEqual(['reset']);
});

test('the free camera keeps the car still', () => {
  input.driving = false;
  key('keydown', 'KeyW');
  expect(input.read(0).throttle).toBe(0);
  key('keydown', 'KeyC');
  expect(actions).toEqual(['camera']);
});

test('a gamepad drives with its stick and triggers', () => {
  const buttons = Array.from({ length: 17 }, () => ({ value: 0 }));
  buttons[7] = { value: 0.6 };
  buttons[3] = { value: 1 };
  pads = [{ connected: true, mapping: 'standard', axes: [-1, 0, 0.05, 0], buttons }];
  expect(input.read(0.1)).toMatchObject({ steer: -1, throttle: 0.6, device: 'gamepad' });
  input.read(0.1);
  expect(actions).toEqual(['door']);
  expect(input.takeLook()).toEqual([0, 0]); // the resting stick is never quite in the middle
});

test('on foot the same keys walk, run and jump', () => {
  key('keydown', 'KeyW');
  key('keydown', 'KeyA');
  key('keydown', 'ShiftLeft');
  expect(input.read(0).walk).toEqual({ right: -1, ahead: 1, run: true, jump: false });
  key('keyup', 'ShiftLeft');
  key('keydown', 'Space');
  expect(input.read(0).walk).toMatchObject({ run: false, jump: true });
  input.driving = false;
  expect(input.read(0).walk).toEqual({ right: 0, ahead: 0, run: false, jump: false });
});

test('the stick of a gamepad walks slowly when it is pushed a little', () => {
  const buttons = Array.from({ length: 17 }, () => ({ value: 0 }));
  pads = [{ connected: true, mapping: 'standard', axes: [0, -0.5, 0, 0], buttons }];
  const { right, ahead } = input.read(0).walk;
  expect(right).toBeCloseTo(0);
  expect(ahead).toBeGreaterThan(0.2);
  expect(ahead).toBeLessThan(0.8);
});

test('the horn sounds while it is held, and only while driving', () => {
  key('keydown', 'KeyH');
  expect(input.read(0).horn).toBe(true);
  input.driving = false;
  expect(input.read(0).horn).toBe(false);
  input.driving = true;
  key('keyup', 'KeyH');
  expect(input.read(0).horn).toBe(false);
});
