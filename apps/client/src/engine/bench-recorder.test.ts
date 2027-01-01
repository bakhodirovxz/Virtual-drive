import { expect, test } from 'vitest';
import { BenchRecorder, summarise } from './bench-recorder';

test('finds the median and the 95th percentile', () => {
  const values = Array.from({ length: 101 }, (_, i) => 100 - i);
  expect(summarise(values)).toEqual({ median: 50, p95: 95 });
  expect(summarise([])).toEqual({ median: 0, p95: 0 });
});

test('ignores the warm-up and reports once', () => {
  const recorder = new BenchRecorder(30, 20);
  expect(recorder.add({ elapsedMs: 10, cpuMs: 99, simMs: 99 })).toBeNull();
  const results = Array.from({ length: 6 }, (_, i) =>
    recorder.add({ elapsedMs: 10, cpuMs: 2, simMs: i % 2 }),
  ).filter((result) => result !== null);
  expect(results).toHaveLength(1);
  expect(results[0]).toMatchObject({ frames: 4, cpuMs: { p95: 2 }, simMs: { median: 1 } });
});
