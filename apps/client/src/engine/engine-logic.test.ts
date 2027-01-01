import { expect, test } from 'vitest';
import { backendAfterLoss, requestedBackend, requestedBench } from './backend';
import { FixedClock } from './fixed-clock';
import { FrameMeter } from './frame-meter';

test('only ?backend=webgl2 forces the fallback', () => {
  expect(requestedBackend('?backend=webgl2')).toBe('webgl2');
  expect(requestedBackend('?backend=other')).toBe('webgpu');
  expect(requestedBackend('')).toBe('webgpu');
});

test('measures only in the bench scene', () => {
  expect(requestedBench('?scene=bench&measure=8')).toEqual({ bench: true, measureSeconds: 8 });
  expect(requestedBench('?scene=bench&measure=x')).toEqual({ bench: true, measureSeconds: 0 });
  expect(requestedBench('?measure=8')).toEqual({ bench: false, measureSeconds: 0 });
});

test('a lost WebGPU device falls back, a lost WebGL 2 context does not', () => {
  expect(backendAfterLoss('webgpu')).toBe('webgl2');
  expect(backendAfterLoss('webgl2')).toBeNull();
});

test.each([30, 60, 90, 144])('runs 60 steps per second on a %i Hz display', (hz) => {
  const clock = new FixedClock();
  let steps = 0;
  for (let frame = 0; frame < hz * 10; frame++) steps += clock.advance(1000 / hz);
  expect(Math.abs(steps - 600)).toBeLessThanOrEqual(1);
});

test('drops lost time after a pause, and ignores time going backwards', () => {
  const clock = new FixedClock(5);
  expect(clock.advance(60_000)).toBe(5);
  expect(clock.advance(-50)).toBe(0);
  expect(clock.advance(17)).toBe(1);
});

test('averages frames over the window', () => {
  const meter = new FrameMeter(100);
  expect(meter.add(50, 4)).toBeNull();
  expect(meter.add(50, 6)).toEqual({ fps: 20, frameMs: 50, cpuMs: 5 });
});
