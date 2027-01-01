export type Point = readonly [x: number, y: number, z: number];
/** Red, green and blue from 0 to 1, in linear light. */
export type Colour = readonly [number, number, number];

/** Lights up only when the car asks for it. */
export const GLOW = { never: 0, braking: 1, reversing: 2 } as const;
export type Glow = (typeof GLOW)[keyof typeof GLOW];

export interface Look {
  colour: Colour;
  glow?: Glow;
  /** Share of the surroundings that it mirrors, and of glass the share of light it holds back. */
  shine?: number;
}

export const sub = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const cross = (a: Point, b: Point): Point => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const unit = (v: Point): Point => {
  const length = Math.hypot(...v) || 1;
  return [v[0] / length, v[1] / length, v[2] / length];
};
export const mix = (from: number, to: number, share: number) => from + (to - from) * share;

/** Triangles with a direction and a colour for each corner. Plain numbers, so that tests need no
 * graphics. */
export class Shape {
  readonly positions: number[] = [];
  readonly normals: number[] = [];
  readonly colours: number[] = [];
  readonly glows: number[] = [];
  readonly shines: number[] = [];
  readonly indices: number[] = [];

  corner(place: Point, normal: Point, { colour, glow = GLOW.never, shine = 0 }: Look): number {
    this.positions.push(...place);
    this.normals.push(...normal);
    this.colours.push(...colour);
    this.glows.push(glow);
    this.shines.push(shine);
    return this.glows.length - 1;
  }

  /** A flat piece. Its corners go counter-clockwise, seen from outside. */
  face(points: readonly Point[], look: Look): void {
    const [a, b, c] = points;
    if (!a || !b || !c) return;
    const normal = unit(cross(sub(b, a), sub(c, a)));
    const numbers = points.map((point) => this.corner(point, normal, look));
    for (let i = 2; i < numbers.length; i++)
      this.indices.push(numbers[0] ?? 0, numbers[i - 1] ?? 0, numbers[i] ?? 0);
  }

  box([x, y, z]: Point, [w, h, l]: Point, look: Look): void {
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
      this.face(side.map(at), look);
  }
}

export type Net = readonly (readonly Point[])[];

/** The direction of a net at each of its points, smooth across its cells. */
export function directions(net: Net, flip: boolean, closed = false): Point[][] {
  const sums = net.map((row) => row.map((): [number, number, number] => [0, 0, 0]));
  net.forEach((row, r) =>
    row.forEach((a, c) => {
      const [b, d, e] = [net[r + 1]?.[c], row[c + 1], net[r + 1]?.[c + 1]];
      if (!b || !d || !e) return;
      // From both diagonals, because a cell in a corner can have two points in one place.
      const wide = cross(sub(e, a), sub(d, b));
      for (const [i, j] of [
        [r, c],
        [r + 1, c],
        [r, c + 1],
        [r + 1, c + 1],
      ] as const) {
        const sum = sums[i]?.[j];
        if (sum) for (let k = 0; k < 3; k++) sum[k] = (sum[k] ?? 0) + (wide[k] ?? 0);
      }
    }),
  );
  return sums.map((row) => {
    const [first, last] = [row[0], row.at(-1)];
    if (closed && first && last)
      for (let k = 0; k < 3; k++) first[k] = last[k] = (first[k] ?? 0) + (last[k] ?? 0);
    return row.map(([x, y, z]) => unit(flip ? [-x, -y, -z] : [x, y, z]));
  });
}

interface NetOptions {
  /** By default the outside is where the rows go up while the columns go anticlockwise. */
  flip?: boolean;
  /** The last column lies on the first one. */
  closed?: boolean;
  /** Half of something symmetric: its other half meets it at x = 0 without an edge. */
  half?: boolean;
  /** Moved outwards by this many metres. */
  lift?: number;
  /** Takes its directions from this net instead, to look deeper than it is. */
  shading?: Net;
  /** The direction at each point, where the net alone does not tell it well. */
  normals?: Net;
}

/** Draws the cells of a net, each into the shape and with the look that `pick` names. */
export function drawNet(
  net: Net,
  pick: (row: number, column: number) => [Shape, Look] | null,
  {
    flip = false,
    closed = false,
    half = false,
    lift = 0,
    shading = net,
    normals: given,
  }: NetOptions = {},
): void {
  const normals = (given ?? directions(shading, flip, closed)).map((row, r) =>
    row.map((n, c) => (half && Math.abs(net[r]?.[c]?.[0] ?? 1) < 1e-5 ? unit([0, n[1], n[2]]) : n)),
  );
  const known = new Map<Shape, Map<string, number>>();
  const width = net[0]?.length ?? 0;
  for (let r = 0; r + 1 < net.length; r++)
    for (let c = 0; c + 1 < width; c++) {
      const choice = pick(r, c);
      if (!choice) continue;
      // Where a net draws together, some of its triangles have no area.
      const [p, q, s, u] = [net[r]?.[c], net[r + 1]?.[c], net[r]?.[c + 1], net[r + 1]?.[c + 1]];
      if (!p || !q || !s || !u) continue;
      const areas = [cross(sub(q, p), sub(s, p)), cross(sub(q, s), sub(u, s))].map(
        (area) => Math.hypot(...area) > 1e-9,
      );
      if (!areas.includes(true)) continue;
      const [shape, look] = choice;
      const numbers = known.get(shape) ?? new Map<string, number>();
      known.set(shape, numbers);
      const at = (i: number, j: number): number => {
        const key = `${i}/${j}/${look.colour.join()}/${look.glow ?? 0}/${look.shine ?? 0}`;
        const old = numbers.get(key);
        if (old !== undefined) return old;
        const p = net[i]?.[j] ?? [0, 0, 0];
        const n = normals[i]?.[j] ?? [0, 1, 0];
        const fresh = shape.corner(
          [p[0] + n[0] * lift, p[1] + n[1] * lift, p[2] + n[2] * lift],
          n,
          look,
        );
        numbers.set(key, fresh);
        return fresh;
      };
      const [a, b, d, e] = [at(r, c), at(r + 1, c), at(r, c + 1), at(r + 1, c + 1)];
      if (areas[0]) shape.indices.push(...(flip ? [a, d, b] : [a, b, d]));
      if (areas[1]) shape.indices.push(...(flip ? [d, e, b] : [d, b, e]));
    }
}
