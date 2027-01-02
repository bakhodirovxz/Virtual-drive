import type { Colour, Point } from '../car/shape';
import { cross, mix, sub, unit } from '../car/shape';

/** The bones, each with the joint it hangs on and the place of its own joint when somebody of
 * 1.76 m stands straight and looks north. Left is -x. Clothes and faces can change later, as long
 * as they follow these bones. */
export const BONES = [
  ['hips', -1, [0, 0.94, 0]],
  ['spine', 0, [0, 1.06, 0.005]],
  ['chest', 1, [0, 1.24, 0.01]],
  ['head', 2, [0, 1.53, 0.005]],
  ['armL', 2, [-0.185, 1.425, 0.01]],
  ['elbowL', 4, [-0.2, 1.145, 0.015]],
  ['handL', 5, [-0.205, 0.895, 0]],
  ['armR', 2, [0.185, 1.425, 0.01]],
  ['elbowR', 7, [0.2, 1.145, 0.015]],
  ['handR', 8, [0.205, 0.895, 0]],
  ['thighL', 0, [-0.09, 0.91, 0]],
  ['kneeL', 10, [-0.095, 0.5, -0.005]],
  ['footL', 11, [-0.097, 0.085, 0.02]],
  ['thighR', 0, [0.09, 0.91, 0]],
  ['kneeR', 13, [0.095, 0.5, -0.005]],
  ['footR', 14, [0.097, 0.085, 0.02]],
] as const satisfies readonly (readonly [string, number, Point])[];

export type BoneName = (typeof BONES)[number][0];
export const boneNumber = (name: BoneName): number => BONES.findIndex(([own]) => own === name);

/** Plain numbers, so that tests need no graphics. */
export interface PersonShape {
  positions: number[];
  normals: number[];
  colours: number[];
  /** Two bones for each corner, and how strongly each of them pulls. */
  bones: number[];
  weights: number[];
  indices: number[];
}

/** One ring round a limb: its middle, half its width and depth, its colour, and the share of the
 * lower bone. */
interface Ring {
  at: Point;
  wide: number;
  deep: number;
  colour: Colour;
  lower?: number;
  /** 1 is an ellipse, and less is closer to a box. */
  round?: number;
}

const SKIN: Colour = [0.44, 0.25, 0.16];
const HAIR: Colour = [0.018, 0.014, 0.012];
const SHIRT: Colour = [0.06, 0.13, 0.24];
const SHIRT_EDGE: Colour = [0.045, 0.1, 0.19];
const TROUSERS: Colour = [0.045, 0.047, 0.055];
const BELT: Colour = [0.02, 0.014, 0.01];
const SHOES: Colour = [0.025, 0.02, 0.018];
const SOLES: Colour = [0.3, 0.29, 0.27];
const EYES: Colour = [0.01, 0.008, 0.007];
const LIPS: Colour = [0.3, 0.12, 0.09];

/** Somebody in a shirt, trousers and shoes. `fine` has more triangles. */
export function shapePerson(fine = true): PersonShape {
  const shape: PersonShape = {
    positions: [],
    normals: [],
    colours: [],
    bones: [],
    weights: [],
    indices: [],
  };
  const around = fine ? 14 : 8;

  /** Skin over rings. The names are the bones of a ring with `lower` 0 and 1. */
  function tube(upper: BoneName, lower: BoneName, rings: readonly Ring[], ends = true): void {
    const first = shape.positions.length / 3;
    const columns = around + 1;
    const net = rings.map(({ at, wide, deep, round = 1 }) =>
      Array.from({ length: columns }, (_, i): Point => {
        const angle = (i / around) * 2 * Math.PI;
        const soft = (value: number) => Math.sign(value) * Math.abs(value) ** round;
        return [at[0] + soft(Math.cos(angle)) * wide, at[1], at[2] + soft(Math.sin(angle)) * deep];
      }),
    );
    // Going down a limb, the way round the ring and the way along it give the outside.
    const falling = (rings[0]?.at[1] ?? 0) > (rings.at(-1)?.at[1] ?? 0);
    rings.forEach(({ colour, lower: share = 0 }, r) => {
      for (let i = 0; i < columns; i++) {
        const near = (row: number, column: number) => net[row]?.[(column + around) % around];
        const [up, down] = [near(Math.max(0, r - 1), i), near(Math.min(net.length - 1, r + 1), i)];
        const [back, next] = [near(r, i - 1), near(r, i + 1)];
        if (!up || !down || !back || !next) continue;
        const out = cross(sub(next, back), sub(down, up));
        const normal = unit(falling ? [-out[0], -out[1], -out[2]] : out);
        shape.positions.push(...(net[r]?.[i] ?? [0, 0, 0]));
        shape.normals.push(...normal.map((v) => -v));
        shape.colours.push(...colour);
        shape.bones.push(boneNumber(upper), boneNumber(lower));
        shape.weights.push(1 - share, share);
      }
    });
    const triangle = (a: number, b: number, c: number) =>
      shape.indices.push(...(falling ? [a, b, c] : [a, c, b]));
    for (let r = 0; r + 1 < rings.length; r++)
      for (let i = 0; i < around; i++) {
        const [a, b] = [first + r * columns + i, first + (r + 1) * columns + i];
        triangle(a, a + 1, b);
        triangle(a + 1, b + 1, b);
      }
    if (!ends) return;
    for (const [r, flip] of [
      [0, false],
      [rings.length - 1, true],
    ] as const) {
      const row = first + r * columns;
      for (let i = 1; i + 1 < around; i++)
        if (flip) triangle(row, row + i, row + i + 1);
        else triangle(row, row + i + 1, row + i);
    }
  }

  /** An egg, for heads, hands and shoes. */
  function ball(
    bone: BoneName,
    [x, y, z]: Point,
    [wide, high, deep]: Point,
    colour: Colour | ((share: number) => Colour),
    { round = 1, from = 0, to = 1 } = {},
  ): void {
    const rows = fine ? 9 : 6;
    const rings = Array.from({ length: rows + 1 }, (_, i): Ring => {
      const share = mix(from, to, i / rows);
      const angle = share * Math.PI;
      const size = Math.max(0.02, Math.sin(angle) ** round);
      return {
        at: [x, y + Math.cos(angle) * high, z],
        wide: wide * size,
        deep: deep * size,
        colour: typeof colour === 'function' ? colour(share) : colour,
      };
    });
    tube(bone, bone, rings);
  }

  // The trunk in two parts, because it bends at the waist and in the back.
  const ring = (
    y: number,
    wide: number,
    deep: number,
    colour: Colour,
    lower = 0,
    z = 0,
    round = 0.85,
  ): Ring => ({ at: [0, y, z], wide, deep, colour, lower, round });
  tube('spine', 'hips', [
    ring(1.16, 0.142, 0.1, SHIRT, 0),
    ring(1.08, 0.145, 0.102, SHIRT, 0.4),
    ring(1.01, 0.153, 0.108, SHIRT, 0.8),
    ring(0.965, 0.162, 0.113, SHIRT_EDGE, 1),
    ring(0.96, 0.15, 0.1, BELT, 1),
    ring(0.94, 0.15, 0.1, TROUSERS, 1),
    ring(0.88, 0.16, 0.112, TROUSERS, 1, 0.006),
    ring(0.82, 0.145, 0.1, TROUSERS, 1, 0.006),
    ring(0.79, 0.09, 0.07, TROUSERS, 1, 0.006),
  ]);
  tube('chest', 'spine', [
    ring(1.52, 0.05, 0.052, SKIN, 0, 0.005, 1),
    ring(1.475, 0.056, 0.058, SKIN, 0, 0.01, 1),
    ring(1.47, 0.066, 0.066, SHIRT_EDGE, 0, 0.01, 1),
    ring(1.458, 0.125, 0.075, SHIRT, 0, 0.01),
    ring(1.432, 0.178, 0.085, SHIRT, 0, 0.01),
    ring(1.38, 0.183, 0.108, SHIRT, 0, 0.005),
    ring(1.31, 0.176, 0.116, SHIRT, 0.1, 0),
    ring(1.23, 0.16, 0.108, SHIRT, 0.5, 0),
    ring(1.15, 0.143, 0.1, SHIRT, 1, 0),
  ]);

  // Head and neck.
  tube('head', 'chest', [
    { at: [0, 1.58, -0.01], wide: 0.05, deep: 0.055, colour: SKIN },
    { at: [0, 1.5, 0.008], wide: 0.05, deep: 0.052, colour: SKIN, lower: 0.6 },
    { at: [0, 1.46, 0.012], wide: 0.055, deep: 0.055, colour: SKIN, lower: 1 },
  ]);
  ball('head', [0, 1.655, -0.012], [0.074, 0.115, 0.094], SKIN, { round: 0.85 });
  ball('head', [0, 1.683, 0.006], [0.08, 0.1, 0.098], HAIR, { round: 0.8, to: 0.52 });
  ball('head', [0, 1.645, 0.03], [0.073, 0.09, 0.07], HAIR, { round: 0.8 });
  if (fine) {
    ball('head', [0, 1.637, -0.108], [0.011, 0.022, 0.014], SKIN);
    ball('head', [0, 1.597, -0.094], [0.022, 0.006, 0.008], LIPS);
    for (const side of [-1, 1]) {
      ball('head', [side * 0.075, 1.645, 0], [0.01, 0.03, 0.018], SKIN);
      ball('head', [side * 0.029, 1.657, -0.094], [0.011, 0.007, 0.008], EYES);
      ball('head', [side * 0.029, 1.676, -0.096], [0.017, 0.004, 0.007], HAIR);
    }
  }

  for (const side of ['L', 'R'] as const) {
    const x = side === 'L' ? -1 : 1;
    const limb = (at: Point, wide: number, deep: number, colour: Colour, lower = 0): Ring => ({
      at: [x * at[0], at[1], at[2]],
      wide,
      deep,
      colour,
      lower,
    });
    // A shirt with short sleeves, for the summer of Tashkent.
    tube(`arm${side}`, `elbow${side}`, [
      limb([0.168, 1.453, 0.01], 0.026, 0.034, SHIRT),
      limb([0.182, 1.436, 0.01], 0.045, 0.053, SHIRT),
      limb([0.192, 1.39, 0.01], 0.056, 0.064, SHIRT),
      limb([0.196, 1.31, 0.012], 0.054, 0.06, SHIRT),
      limb([0.198, 1.25, 0.013], 0.056, 0.061, SHIRT_EDGE),
      limb([0.198, 1.248, 0.013], 0.042, 0.046, SKIN),
      limb([0.2, 1.19, 0.015], 0.039, 0.043, SKIN, 0.15),
      limb([0.2, 1.145, 0.015], 0.037, 0.041, SKIN, 0.5),
      limb([0.2, 1.1, 0.013], 0.038, 0.042, SKIN, 0.85),
      limb([0.202, 1.04, 0.01], 0.036, 0.04, SKIN, 1),
      limb([0.204, 0.96, 0.004], 0.028, 0.032, SKIN, 1),
      limb([0.205, 0.9, 0], 0.023, 0.028, SKIN, 1),
      limb([0.205, 0.87, 0], 0.02, 0.028, SKIN, 1),
    ]);
    ball(`hand${side}`, [x * 0.204, 0.818, -0.003], [0.017, 0.082, 0.039], SKIN, { round: 0.6 });
    ball(`hand${side}`, [x * 0.195, 0.845, -0.04], [0.011, 0.035, 0.012], SKIN);
    tube(`thigh${side}`, `knee${side}`, [
      limb([0.085, 0.93, 0.004], 0.075, 0.1, TROUSERS),
      limb([0.088, 0.86, 0.004], 0.082, 0.1, TROUSERS),
      limb([0.09, 0.75, 0], 0.078, 0.088, TROUSERS),
      limb([0.093, 0.62, -0.002], 0.068, 0.074, TROUSERS),
      limb([0.095, 0.55, -0.005], 0.061, 0.066, TROUSERS, 0.2),
      limb([0.095, 0.5, -0.005], 0.058, 0.063, TROUSERS, 0.5),
      limb([0.095, 0.45, -0.002], 0.057, 0.062, TROUSERS, 0.8),
      limb([0.096, 0.36, 0.008], 0.057, 0.064, TROUSERS, 1),
      limb([0.097, 0.2, 0.014], 0.053, 0.06, TROUSERS, 1),
      limb([0.097, 0.09, 0.01], 0.055, 0.066, TROUSERS, 1),
      limb([0.097, 0.085, 0.01], 0.04, 0.05, TROUSERS, 1),
    ]);
    // Shoes that are flat below.
    const shoe = (y: number, wide: number, deep: number, z: number, colour: Colour): Ring => ({
      at: [x * 0.099, y, z],
      wide,
      deep,
      colour,
      round: 0.7,
    });
    tube(`foot${side}`, `foot${side}`, [
      shoe(0.115, 0.036, 0.045, 0.02, SHOES),
      shoe(0.085, 0.042, 0.075, -0.004, SHOES),
      shoe(0.055, 0.046, 0.125, -0.047, SHOES),
      shoe(0.025, 0.049, 0.14, -0.056, SHOES),
      shoe(0.022, 0.051, 0.143, -0.056, SOLES),
      shoe(0, 0.049, 0.139, -0.056, SOLES),
    ]);
  }
  return shape;
}
