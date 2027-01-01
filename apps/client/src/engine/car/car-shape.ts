import type { CarFile } from './cars';

/** Triangles with a colour for each corner. Plain numbers, so that tests need no graphics. */
export class Shape {
  readonly positions: number[] = [];
  readonly colours: number[] = [];
  readonly indices: number[] = [];

  /** A net of corners: rows of points, each joined to the next row. Lit smoothly. */
  net(rows: readonly (readonly Point[])[], colour: Colour): void {
    const first = this.positions.length / 3;
    const width = rows[0]?.length ?? 0;
    for (const point of rows.flat()) {
      this.positions.push(...point);
      this.colours.push(...colour);
    }
    for (let row = 0; row + 1 < rows.length; row++)
      for (let i = 0; i + 1 < width; i++) {
        const a = first + row * width + i;
        this.indices.push(a, a + width, a + 1, a + 1, a + width, a + width + 1);
      }
  }

  /** Around the middle of the front. Corners go counter-clockwise, seen from outside. */
  face(points: readonly Point[], colour: Colour): void {
    const first = this.positions.length / 3;
    for (const point of points) {
      this.positions.push(...point);
      this.colours.push(...colour);
    }
    for (let i = 2; i < points.length; i++) this.indices.push(first, first + i - 1, first + i);
  }

  box([x, y, z]: Point, [w, h, l]: Point, colour: Colour): void {
    const at = (i: number): Point => [
      x + (i & 1 ? w : -w) / 2,
      y + (i & 2 ? h : -h) / 2,
      z + (i & 4 ? l : -l) / 2,
    ];
    for (const side of [
      [0, 2, 3, 1],
      [4, 5, 7, 6],
      [0, 4, 6, 2],
      [1, 3, 7, 5],
      [2, 6, 7, 3],
      [0, 1, 5, 4],
    ])
      this.face(side.map(at), colour);
  }

  /** A disc that looks along the z axis, or against it. */
  disc([x, y, z]: Point, radius: number, towards: 1 | -1, colour: Colour, corners = 12): void {
    const ring = Array.from({ length: corners }, (_, i): Point => {
      const angle = (i / corners) * 2 * Math.PI * towards;
      return [x + Math.cos(angle) * radius, y + Math.sin(angle) * radius, z];
    });
    this.face(ring, colour);
  }
}

export type Point = readonly [x: number, y: number, z: number];
/** Red, green and blue from 0 to 1, in linear light. */
export type Colour = readonly [number, number, number];

export interface CarShape {
  paint: Shape;
  glass: Shape;
  /** One wheel around the origin. Its axle runs along x and its outside looks along +x. */
  wheel: Shape;
}

const linear = (value: number) => value ** 2.2;
const DARK: Colour = [0.018, 0.019, 0.021];
const TYRE: Colour = [0.012, 0.012, 0.013];
const METAL: Colour = [0.42, 0.43, 0.45];
const CHROME: Colour = [0.55, 0.56, 0.58];
const GLASS: Colour = [0.014, 0.022, 0.028];
const LAMP: Colour = [0.85, 0.86, 0.8];
const AMBER: Colour = [0.75, 0.25, 0.02];
const RED: Colour = [0.45, 0.012, 0.012];
const PLATE: Colour = [0.75, 0.76, 0.76];

function paintOf(hex: string): Colour {
  const part = (from: number) => linear(Number.parseInt(hex.slice(from, from + 2), 16) / 255);
  return [part(1), part(3), part(5)];
}

const mix = (from: number, to: number, share: number) => from + (to - from) * share;

/** Builds an original car from the measurements in its file. The body is a row of cross-sections
 * from bumper to bumper, and the cabin is a second row on top of it. */
export function shapeCar({ body, wheels, look }: CarFile): CarShape {
  const paint = new Shape();
  const glass = new Shape();
  const colour = paintOf(look.colour);
  const front = -(wheels.base / 2 + body.front_overhang);
  const half = body.width / 2;
  const axles = [body.front_overhang, body.front_overhang + wheels.base];
  const arch = wheels.radius * 1.18;
  const [foot = 0, roofFront = 0] = look.windscreen;
  const [roofRear = 0, tailFoot = 0] = look.rear_window;

  /** Top of the lower body, `s` metres behind the front bumper. */
  const top = (s: number): number => {
    if (s < foot) return mix(look.nose, look.bonnet, Math.sqrt(s / foot));
    if (s < tailFoot) return mix(look.bonnet, look.tail, (s - foot) / (tailFoot - foot));
    return look.tail - 0.04 * ((s - tailFoot) / Math.max(0.1, body.length - tailFoot));
  };
  const bottom = (s: number): number => {
    const lifts = axles.map((axle) => {
      const away = Math.abs(s - axle) / arch;
      return away < 1 ? wheels.radius + arch * Math.sqrt(1 - away * away) : 0;
    });
    return Math.max(body.clearance, ...lifts);
  };
  /** Bumpers are rounded, seen from above. */
  const wide = (s: number): number => {
    const end = Math.min(1, Math.min(s, body.length - s) / 0.38);
    return half * mix(0.84, 1, Math.sqrt(end * (2 - end)));
  };

  const cuts = new Set([0, 0.06, 0.16, 0.38, foot, tailFoot, body.length]);
  for (const s of [0.06, 0.16, 0.38]) cuts.add(body.length - s);
  for (const axle of axles)
    for (let i = -8; i <= 8; i++) cuts.add(axle + arch * Math.sin((i / 16) * Math.PI));
  const stations = [...cuts].filter((s) => s >= 0 && s <= body.length).sort((a, b) => a - b);

  for (const side of [-1, 1] as const) {
    // Going down the left side and up the right one keeps every face turned outwards.
    const strip = (points: (s: number) => Point[], tint: Colour) =>
      paint.net(
        stations.map((s) => (side < 0 ? points(s) : points(s).reverse())),
        tint,
      );
    const at = (s: number, x: number, y: number): Point => [side * x, y, front + s];
    const shoulder = (s: number) => top(s) - 0.07;
    const sill = (s: number) => Math.min(bottom(s) + 0.1, shoulder(s));
    strip((s) => [at(s, wide(s) * 0.97, bottom(s)), at(s, wide(s) * 0.985, sill(s))], DARK);
    strip(
      (s) => [
        at(s, wide(s) * 0.985, sill(s)),
        at(s, wide(s), mix(sill(s), shoulder(s), 0.55)),
        at(s, wide(s) * 0.97, shoulder(s)),
      ],
      colour,
    );
    strip(
      (s) => [
        at(s, wide(s) * 0.97, shoulder(s)),
        at(s, wide(s) * 0.88, top(s)),
        at(s, 0, top(s) + 0.02),
      ],
      colour,
    );
    // The inside of the wheel arches and the floor.
    strip((s) => [at(s, 0, bottom(s)), at(s, wide(s) * 0.97, bottom(s))], DARK);
    paint.box(
      [side * (half + 0.07), look.bonnet + 0.1, front + foot + 0.42],
      [0.16, 0.12, 0.1],
      colour,
    );
    for (const seam of look.pillars)
      paint.box(
        [side * half * 0.995, look.bonnet - 0.13, front + seam - 0.14],
        [0.03, 0.025, 0.15],
        CHROME,
      );
  }

  // Ends of the body: a painted wall with a dark bumper, lamps, a plate and the badge.
  for (const [s, towards] of [
    [0, -1],
    [body.length, 1],
  ] as const) {
    const z = front + s;
    const w = wide(s);
    const [low, high] = [body.clearance, top(s)];
    const wall = (y0: number, y1: number, tint: Colour, out = 0) => {
      const points: Point[] = [
        [-w * 0.97, y0, z + towards * out],
        [w * 0.97, y0, z + towards * out],
        [w * 0.97, y1, z + towards * out],
        [-w * 0.97, y1, z + towards * out],
      ];
      paint.face(towards > 0 ? points : points.reverse(), tint);
    };
    wall(low, low + 0.16, DARK);
    wall(low + 0.16, high, colour);
    const isFront = towards < 0;
    const lampY = isFront ? high - 0.13 : high - 0.16;
    const out = z + towards * 0.012;
    for (const side of [-1, 1]) {
      const x = side * w * 0.72;
      const bulb = isFront ? LAMP : RED;
      if (look.lamps === 'round' && isFront) {
        paint.disc([x, lampY, out], 0.105, towards, CHROME);
        paint.disc([x, lampY, out + towards * 0.006], 0.085, towards, bulb);
      } else {
        const size: Point =
          look.lamps === 'wide'
            ? [0.36, 0.12, 0.03]
            : look.lamps === 'square'
              ? [0.2, 0.2, 0.03]
              : [0.14, 0.24, 0.03];
        paint.box([x, lampY, z], size, bulb);
      }
      paint.box([side * w * 0.9, lampY - 0.17, z], [0.12, 0.05, 0.03], AMBER);
    }
    if (isFront) {
      const slats = { bolt: 1, caravan: 4, gem: 2 }[look.badge as Badge];
      for (let i = 0; i < slats; i++)
        paint.box([0, lampY + 0.03 - i * 0.045, z], [w * 0.8, 0.022, 0.025], DARK);
    }
    paint.box([0, low + 0.2, z], [0.52, 0.11, 0.03], PLATE);
    badge(paint, look.badge as Badge, [0, lampY - 0.005, out + towards * 0.02], towards);
  }

  // The cabin: glass all round, and painted pillars and a roof a little outside of it.
  const roofY = body.height;
  const narrow = half * 0.8;
  const edge = (s: number) => half * 0.9 * (wide(s) / half);
  const cabin = (
    into: Shape,
    share: number,
    from: number,
    to: number,
    out: number,
    tint: Colour,
  ) => {
    // `from` and `to` are metres at the foot, and the same shares of the roof above.
    const lean = (s: number) => {
      const along = (s - foot) / (tailFoot - foot);
      return mix(s, mix(roofFront, roofRear, along), share);
    };
    for (const side of [-1, 1] as const) {
      const column = (s: number): Point[] => [
        [side * (edge(s) + out), top(s) - 0.01, front + s],
        [
          side * (mix(edge(s), narrow, share) + out),
          mix(top(s), roofY - 0.05, share),
          front + lean(s),
        ],
      ];
      const rows = [from, to].map((s) => (side < 0 ? column(s) : column(s).reverse()));
      into.net(rows, tint);
    }
  };
  cabin(glass, 1, foot, tailFoot, 0, GLASS);
  const posts = [foot + 0.04, ...look.pillars, tailFoot - 0.05];
  for (const post of posts) cabin(paint, 1, post - 0.045, post + 0.045, 0.012, colour);

  const pane = (
    s: number,
    y: number,
    x: number,
    z: number,
    towards: 1 | -1,
    lift: number,
  ): void => {
    const points: Point[] = [
      [-edge(s), top(s) - 0.01, front + s],
      [edge(s), top(s) - 0.01, front + s],
      [x, y, front + z],
      [-x, y, front + z],
    ];
    glass.face(towards > 0 ? points : points.reverse(), GLASS);
    // Painted posts at both edges of the pane.
    for (const side of [-1, 1]) {
      const post: Point[] = [
        [side * edge(s), top(s), front + s + towards * lift],
        [side * (edge(s) - 0.07), top(s), front + s + towards * lift],
        [side * (x - 0.07), y, front + z + towards * lift],
        [side * x, y, front + z + towards * lift],
      ];
      paint.face(side * towards < 0 ? post : post.reverse(), colour);
    }
  };
  pane(foot, roofY - 0.05, narrow, roofFront, -1, 0.012);
  pane(tailFoot, roofY - 0.05, narrow, roofRear, 1, 0.012);

  const roof = [0, 0.12, 0.5, 0.88, 1].map((share): Point[] => {
    const z = front + mix(roofFront - 0.03, roofRear + 0.03, share);
    const high = roofY - 0.05 + 0.05 * Math.sin(Math.PI * Math.min(1, 0.25 + share * 0.6));
    return [-1, -0.9, 0, 0.9, 1].map((x): Point => [
      x * (narrow + 0.015),
      Math.abs(x) === 1 ? roofY - 0.06 : Math.abs(x) === 0.9 ? roofY - 0.02 : high,
      z,
    ]);
  });
  paint.net(roof, colour);

  return { paint, glass, wheel: shapeWheel(wheels.radius) };
}

type Badge = 'bolt' | 'caravan' | 'gem';

/** Three invented emblems: a flash, two humps, and a cut stone. */
function badge(shape: Shape, kind: Badge, [x, y, z]: Point, towards: 1 | -1): void {
  const outline: [number, number][][] = {
    bolt: [
      [
        [-0.2, 0],
        [0.5, 1],
        [0.1, 0.1],
      ] as [number, number][],
      [
        [0.2, 0],
        [-0.5, -1],
        [-0.1, -0.1],
      ] as [number, number][],
    ],
    caravan: [
      [
        [-1, -0.6],
        [0, -0.6],
        [-0.5, 0.6],
      ] as [number, number][],
      [
        [0, -0.6],
        [1, -0.6],
        [0.5, 0.6],
      ] as [number, number][],
    ],
    gem: [
      [
        [0, -1],
        [0.8, 0.2],
        [0.4, 0.8],
        [-0.4, 0.8],
        [-0.8, 0.2],
      ] as [number, number][],
    ],
  }[kind];
  for (const part of outline) {
    const points = part.map(([u, v]): Point => [x + u * 0.055, y + v * 0.055, z]);
    shape.face(towards > 0 ? points : points.reverse(), CHROME);
  }
}

function shapeWheel(radius: number): Shape {
  const wheel = new Shape();
  const corners = 20;
  const width = 0.17;
  const ring = (share: number, x: number): Point[] =>
    Array.from({ length: corners + 1 }, (_, i) => {
      const angle = (i / corners) * 2 * Math.PI;
      return [x, Math.cos(angle) * radius * share, Math.sin(angle) * radius * share];
    });
  const [inside, outside] = [-width / 2, width / 2];
  const join = (a: Point[], b: Point[], colour: Colour) => wheel.net([a, b], colour);
  join(ring(0.94, outside), ring(1, outside - 0.03), TYRE);
  join(ring(1, outside - 0.03), ring(1, inside + 0.03), TYRE);
  join(ring(1, inside + 0.03), ring(0.94, inside), TYRE);
  join(ring(0.64, outside), ring(0.94, outside), TYRE);
  join(ring(0.94, inside), ring(0.1, inside), DARK);
  join(ring(0.6, outside - 0.035), ring(0.64, outside), METAL);
  join(ring(0.02, outside - 0.05), ring(0.6, outside - 0.035), DARK);
  // Five spokes make it visible that the wheel turns.
  for (let i = 0; i < 5; i++) {
    const angle = (i / 5) * 2 * Math.PI;
    const [sin, cos] = [Math.sin(angle), Math.cos(angle)];
    const at = (along: number, aside: number): Point => [
      outside - 0.015,
      (cos * along - sin * aside) * radius,
      (sin * along + cos * aside) * radius,
    ];
    wheel.face([at(0, -0.1), at(0.61, -0.07), at(0.61, 0.07), at(0, 0.1)], METAL);
  }
  return wheel;
}
