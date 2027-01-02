import { expect, test } from 'vitest';
import type { Road } from '../map/plan-files';
import { nearestLane } from './roads';

/** From x = 0 to 100, going east. North is -z. */
const road = (change: Partial<Road> = {}): Road => ({
  roadClass: 2,
  width: 8,
  oneWay: 0,
  name: '',
  signed: null,
  line: Float32Array.of(0, 0, 100, 0),
  ...change,
});
const EAST = -Math.PI / 2;

test('a car goes to the right-hand lane of the direction it looks', () => {
  const east = nearestLane([road()], 50, 5, EAST);
  expect(east).toMatchObject({ x: 50, z: 2 });
  expect(east?.yaw).toBeCloseTo(EAST);
  const west = nearestLane([road()], 50, 5, -EAST);
  expect(west).toMatchObject({ x: 50, z: -2 });
  expect(west?.yaw).toBeCloseTo(-EAST);
});

test('a one-way road decides the direction, and a narrow lane is used in the middle', () => {
  expect(nearestLane([road({ oneWay: -1 })], 50, 5, EAST)?.yaw).toBeCloseTo(-EAST);
  expect(nearestLane([road({ width: 4 })], 50, 5, EAST)?.z).toBeCloseTo(0);
});

test('the closest road wins, and without roads there is no lane', () => {
  const far = road({ line: Float32Array.of(0, 90, 100, 90) });
  expect(nearestLane([far, road()], 50, 60, EAST)?.z).toBeGreaterThan(80);
  expect(nearestLane([], 0, 0)).toBeNull();
});
