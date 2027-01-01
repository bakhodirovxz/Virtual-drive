import { expect, it } from 'vitest';
import { around, straight, Tour } from './tour';

it('walks round corners at a steady speed and stops at the end', () => {
  const tour = new Tour(
    [
      [0, 0],
      [0, -100],
      [50, -100],
    ],
    10,
  );
  expect(tour.advance(5)).toEqual({ x: 0, z: -50, yaw: 0, done: false });
  expect(tour.advance(7)).toMatchObject({ x: 20, z: -100, yaw: -Math.PI / 2, done: false });
  expect(tour.advance(100)).toMatchObject({ x: 50, z: -100, done: true });
});

it('goes straight ahead of the camera', () => {
  const [, [x, z] = [0, 0]] = straight([5, 5], Math.PI / 2, 100);
  expect([x, z]).toEqual([-95, expect.closeTo(5)]);
});

it('ends the round trip where it began', () => {
  const points = around([10, 20], { west: -2500, south: -2500, east: 3000, north: 3000 });
  expect(points[0]).toEqual(points.at(-1));
  expect(points[1]).toEqual([-1950, -2450]);
});
