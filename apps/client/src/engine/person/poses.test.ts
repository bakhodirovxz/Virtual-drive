import { expect, test } from 'vitest';
import { BONES, shapePerson } from './person-shape';
import { footing, phaseOf, poseOf, type Motion } from './poses';

const still: Motion = { time: 0, walked: 0, speed: 0, air: 0, rise: 0, sitting: 0 };

test('a foot is always on the ground while walking, and never in it while running', () => {
  for (let walked = 0; walked < 7; walked += 0.1) {
    expect(footing(poseOf({ ...still, walked, speed: 1.9 }))).toBeCloseTo(0, 5);
    const run = footing(poseOf({ ...still, walked, speed: 5.4 }));
    expect(run).toBeGreaterThan(-1e-6);
    expect(run).toBeLessThan(0.06);
  }
});

test('the legs take turns, and the arms swing against them', () => {
  const pose = poseOf({ ...still, walked: Math.PI / 2, speed: 1.9 });
  expect(pose.thighs[0]).toBeGreaterThan(0.3);
  expect(pose.thighs[1]).toBeLessThan(-0.2);
  expect(pose.arms[0]).toBeLessThan(-0.2);
  expect(pose.arms[1]).toBeGreaterThan(0.2);
});

test('knees and elbows never bend the wrong way', () => {
  for (const speed of [0, 0.6, 1.9, 3.3, 5.4])
    for (const air of [0, 0.5, 1])
      for (let walked = 0; walked < 7; walked += 0.2) {
        const { knees, elbows } = poseOf({ ...still, speed, air, walked, rise: 2 - walked });
        expect(Math.max(...knees)).toBeLessThanOrEqual(0);
        expect(Math.min(...elbows)).toBeGreaterThanOrEqual(0);
      }
});

test('faster steps are longer', () => {
  expect(phaseOf(1, 5.4)).toBeLessThan(phaseOf(1, 1.9));
});

test.each([
  ['plain', false, 2500],
  ['fine', true, 7000],
])('the %s body is light enough, and hangs on its bones', (_, fine, most) => {
  const { positions, normals, bones, weights, indices } = shapePerson(fine);
  expect(indices.length / 3).toBeLessThan(most);
  expect(Math.max(...bones)).toBeLessThan(BONES.length);
  expect(Math.min(...bones)).toBe(0);
  for (let i = 0; i < weights.length; i += 2)
    expect((weights[i] ?? 0) + (weights[i + 1] ?? 0)).toBeCloseTo(1);
  const heights = positions.filter((_, i) => i % 3 === 1);
  expect(Math.min(...heights)).toBeCloseTo(0);
  expect(Math.max(...heights)).toBeGreaterThan(1.74);
  for (let i = 0; i < normals.length; i += 3)
    expect(Math.hypot(...normals.slice(i, i + 3))).toBeCloseTo(1, 3);
});
