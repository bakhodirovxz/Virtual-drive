import { expect, test } from 'vitest';
import { compare } from './compare.mjs';

function report({ machine = 'pc', drawCalls = 10, frame = 5 } = {}) {
  const time = (median) => ({ median, p95: median * 2 });
  const run = { drawCalls, triangles: 1000, textureBytes: 1e6 };
  return { machine, runs: { a: { ...run, frameMs: time(frame), cpuMs: time(2), simMs: time(1) } } };
}

test('accepts an equal run and normal noise', () => {
  expect(compare(report(), report({ frame: 6 })).regressions).toEqual([]);
});

test('reports more draw calls and slower frames', () => {
  const { regressions } = compare(report(), report({ drawCalls: 11, frame: 7 }));
  expect(regressions).toEqual(['a: drawCalls 10 -> 11', 'a: frameMs 5 -> 7']);
});

test('ignores a large share of a tiny time', () => {
  expect(compare(report({ frame: 0.2 }), report({ frame: 0.6 })).regressions).toEqual([]);
});

test('compares only counts on another machine', () => {
  const result = compare(report(), report({ machine: 'other', drawCalls: 20, frame: 50 }));
  expect(result.regressions).toEqual(['a: drawCalls 10 -> 20']);
  expect(result.notes).toHaveLength(1);
});

test('reports a run that is missing', () => {
  expect(compare(report(), { machine: 'pc', runs: {} }).regressions).toEqual(['a: not measured']);
});
