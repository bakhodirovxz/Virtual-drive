import { expect, it } from 'vitest';
import { cloudNoise } from './clouds';

it('makes clouds that repeat without a seam', () => {
  const size = 64;
  const noise = cloudNoise(size);
  const at = (x: number, y: number) => noise[(y % size) * size + (x % size)] ?? 0;
  const step = (x: number) => {
    let sum = 0;
    for (let y = 0; y < size; y++) sum += Math.abs(at(x, y) - at(x + 1, y));
    return sum / size;
  };
  const usual = Array.from({ length: size - 1 }, (_, x) => step(x));
  expect(step(size - 1)).toBeLessThanOrEqual(Math.max(...usual) * 1.2);
  expect(Math.min(...noise)).toBe(0);
  expect(Math.max(...noise)).toBe(255);
});
