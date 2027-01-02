import { describe, expect, test } from 'vitest';
import { shapeCar } from './car-shape';
import { CAR_NAMES, carFile } from './cars';
import type { Shape } from './shape';

type Vec = [number, number, number];

function triangles(shape: Shape): { middle: Vec; normal: Vec; area: number }[] {
  const corner = (i = 0): Vec => {
    const [x = 0, y = 0, z = 0] = shape.positions.slice(i * 3, i * 3 + 3);
    return [x, y, z];
  };
  return Array.from({ length: shape.indices.length / 3 }, (_, n) => {
    const [a, b, c] = [0, 1, 2].map((k) => corner(shape.indices[n * 3 + k])) as [Vec, Vec, Vec];
    const [ux, uy, uz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const [vx, vy, vz] = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const cross: Vec = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    const length = Math.hypot(...cross);
    return {
      middle: [0, 1, 2].map((k) => ((a[k] ?? 0) + (b[k] ?? 0) + (c[k] ?? 0)) / 3) as Vec,
      normal: cross.map((v) => v / Math.max(length, 1e-12)) as Vec,
      area: length / 2,
    };
  });
}

describe.each(CAR_NAMES)('%s', (name) => {
  const file = carFile(name);
  const { paint, glass, wheel } = shapeCar(file);
  const { width, length, height } = file.body;

  test('the skin faces outwards on both sides and on top', () => {
    // Mirrors and door handles are closed boxes, so their small inner sides look inwards.
    const skin = [...triangles(paint), ...triangles(glass)].filter(({ area }) => area > 0.0065);
    const sides = skin.filter(
      ({ middle, normal }) => Math.abs(middle[0]) > width * 0.36 && Math.abs(normal[0]) > 0.8,
    );
    expect(sides.length).toBeGreaterThan(20);
    for (const { middle, normal } of sides) expect(normal[0] * middle[0]).toBeGreaterThan(0);
    const top = skin.filter(({ middle }) => middle[1] > height - 0.1);
    expect(top.length).toBeGreaterThan(4);
    for (const { normal } of top) expect(normal[1]).toBeGreaterThan(0);
  });

  test('it has the size that the physics uses', () => {
    const along = (shape: Shape, axis: number) =>
      shape.positions.filter((_, i) => i % 3 === axis).toSorted((a, b) => a - b);
    const z = along(paint, 2);
    expect((z.at(-1) ?? 0) - (z[0] ?? 0)).toBeCloseTo(length, 0);
    const y = along(paint, 1);
    expect(y.at(-1)).toBeCloseTo(height, 1);
    expect(y[0]).toBeCloseTo(file.body.clearance, 1);
    expect(along(wheel, 1).at(-1)).toBeCloseTo(file.wheels.radius, 3);
  });

  test.each([
    ['plain', false, 4000],
    ['fine', true, 18_000],
  ])('the %s one stays light enough', (_, fine, most) => {
    const shape = shapeCar(file, fine);
    const corners = [shape.paint, shape.parts, shape.driver, shape.glass].map(
      ({ indices }) => indices.length,
    );
    const count = (corners.reduce((a, b) => a + b) + 4 * shape.wheel.indices.length) / 3;
    expect(count).toBeLessThan(most);
  });

  test('the seats stay behind the glass', () => {
    const { parts } = shapeCar(file);
    const { look, wheels, body } = file;
    const [head = 0, foot = 0] = look.rear_window;
    const front = -(wheels.base / 2 + body.front_overhang);
    let seats = 0;
    for (let i = 0; i < parts.positions.length; i += 3) {
      // The colour of the seats.
      if (parts.colours[i + 2] !== 0.085) continue;
      seats++;
      const [y = 0, z = 0] = parts.positions.slice(i + 1, i + 3);
      const share = (y - look.bonnet) / (height - 0.05 - look.bonnet);
      expect(z - front).toBeLessThan(foot + (head - foot) * share);
      expect(y).toBeLessThan(height - 0.05);
    }
    expect(seats).toBeGreaterThan(100);
  });

  test('every number in it is usable', () => {
    for (const { positions, normals } of [paint, glass, wheel, shapeCar(file).parts]) {
      expect([...positions, ...normals].every(Number.isFinite)).toBe(true);
      for (let i = 0; i < normals.length; i += 3)
        expect(Math.hypot(...normals.slice(i, i + 3))).toBeCloseTo(1, 3);
    }
  });
});

test('the tread of a wheel faces away from the axle', () => {
  for (const { middle, normal } of triangles(shapeCar(carFile('chaqmoq')).wheel)) {
    const out = Math.hypot(middle[1], middle[2]);
    if (out < 0.27 || Math.abs(normal[0]) > 0.5) continue;
    expect(normal[1] * middle[1] + normal[2] * middle[2]).toBeGreaterThan(0);
  }
});
