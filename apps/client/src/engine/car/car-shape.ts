import { CarSkin } from './car-skin';
import type { CarFile } from './cars';
import {
  cross,
  directions,
  drawNet,
  GLOW,
  mix,
  Shape,
  sub,
  unit,
  type Colour,
  type Look,
  type Net,
  type Point,
} from './shape';
import { shapeWheel } from './wheel-shape';

export interface CarShape {
  /** Takes the colour that the player picks. */
  paint: Shape;
  /** Lamps, grilles, seams and everything else with a colour of its own. */
  parts: Shape;
  /** Whoever sits at the wheel, so that the seat can be empty. */
  driver: Shape;
  glass: Shape;
  /** The middle of the front and of the rear number plate. */
  plates: Point[];
  /** One wheel around the origin. Its axle runs along x and its outside looks along +x. */
  wheel: Shape;
}

const WHITE: Look = { colour: [1, 1, 1] };
const DARK: Look = { colour: [0.014, 0.015, 0.017] };
const SEAM: Look = { colour: [0.02, 0.02, 0.021] };
const RUBBER: Look = { colour: [0.022, 0.023, 0.025], shine: 0.04 };
const CHROME: Look = { colour: [0.2, 0.2, 0.21], shine: 0.75 };
const MIRROR: Look = { colour: [0.02, 0.02, 0.022], shine: 0.9 };
const GLASS: Look = { colour: [0.012, 0.018, 0.02], shine: 0.3 };
/** Behind the front doors the glass is darker. */
const TINTED: Look = { colour: [0.01, 0.013, 0.015], shine: 0.66 };
const COVER: Look = { colour: [0.06, 0.065, 0.07], shine: 0 };
const HOUSING: Look = { colour: [0.06, 0.062, 0.067], shine: 0.28 };
const BULB: Look = { colour: [0.95, 0.95, 0.88] };
const AMBER: Look = { colour: [0.75, 0.2, 0.012], shine: 0.1 };
const RED: Look = { colour: [0.42, 0.008, 0.01], glow: GLOW.braking, shine: 0.08 };
const DARK_RED: Look = { colour: [0.13, 0.005, 0.007], shine: 0.08 };
const REVERSE: Look = { colour: [0.62, 0.62, 0.62], glow: GLOW.reversing, shine: 0.1 };
const LINING: Look = { colour: [0.16, 0.155, 0.145] };
const TRIM: Look = { colour: [0.03, 0.031, 0.034] };
const LENS: Look = { colour: [0.35, 0.4, 0.45], shine: 0.45 };
const FACE: Look = { colour: [0.44, 0.25, 0.16] };
const HAIR: Look = { colour: [0.018, 0.014, 0.012] };
const SHIRT: Look = { colour: [0.06, 0.13, 0.24] };
const SEAT: Look = { colour: [0.075, 0.078, 0.085] };

type End = 'front' | 'rear';
/** A rounded patch on the skin, in metres along it from the middle of an end, and in height. */
interface Patch {
  at: number;
  y: number;
  half: number;
  high: number;
  /** 2 is an ellipse, and more is closer to a rectangle. */
  power?: number;
  /** Metres that its far end is higher than its middle. */
  rise?: number;
  /** Share by which its far end is thicker, or thinner if negative. */
  taper?: number;
  /** Metres that its middle seems to lie deeper than its edge. */
  dish?: number;
  into?: Shape;
  /** Only on this side of the car. */
  only?: 1 | -1;
}

const evenly = (from: number, to: number, count: number) =>
  Array.from({ length: count + 1 }, (_, i) => mix(from, to, i / count));
/** The power of a patch with straight ends. */
const SQUARE = Infinity;
const SIDES = [1, -1] as const;

/** Builds an original car from the measurements in its file. `fine` is for a fast machine. */
export function shapeCar(file: CarFile, fine = true): CarShape {
  const { look, body, wheels } = file;
  const skin = new CarSkin(file);
  /** Levels of the points on the sides, close together at the sharp lines. */
  const levels = fine
    ? [0, 0.12, 0.24, 0.36, 0.488, 0.512, 0.62, 0.725, 0.745, 0.83, 0.91, 0.95, 0.975, 0.99, 1]
    : [0, 0.25, 0.5, 0.745, 0.95, 1];
  const plates: Point[] = [];
  const [paint, parts, glass] = [new Shape(), new Shape(), new Shape()];
  const driver = new Shape();

  drawBody();
  drawCabin();
  drawFront();
  drawRear();
  drawSides();
  drawGaps();
  if (fine) drawInside();
  return { paint, parts, driver, glass, plates, wheel: shapeWheel(wheels.radius, look.rim, fine) };

  function drawBody(): void {
    // Close together where the corners bend and around the wheels.
    const corner = fine
      ? [0, 0.08, 0.17, 0.27, 0.38, 0.48, 0.58, 0.68, 0.78, 0.88]
      : [0, 0.17, 0.4, 0.6, 0.8];
    const steps = fine ? 7 : 3;
    const side = skin.axles.flatMap((axle) => [
      // Just outside, so that the sill is straight up to the arch.
      axle - skin.arch - 0.004,
      ...evenly(-steps, steps, 2 * steps).map(
        (i) => axle + skin.arch * 0.999 * Math.sin((i / steps) * (Math.PI / 2)),
      ),
      axle + skin.arch + 0.004,
    ]);
    const gaps = evenly(0, body.length, fine ? 18 : 7).filter((s) =>
      skin.axles.every((axle) => Math.abs(s - axle) > skin.arch + 0.04),
    );
    const places = [
      ...corner,
      1,
      ...[...side, ...gaps].map((s) => skin.sideAt(s)),
      2,
      ...corner.map((v) => 3 - v),
    ]
      .toSorted((a, b) => a - b)
      // Two points close together add nothing, except at the ends of an arch.
      .filter((v, i, all) => i === 0 || v - (all[i - 1] ?? 0) > 1e-4);
    for (const hand of SIDES) {
      const flip = hand < 0;
      const wall = levels.map((share) =>
        places.map((v) => {
          const s = skin.along(v);
          return skin.body(v, Math.max(skin.bottom(s), skin.height(v, share)), hand);
        }),
      );
      const hole = fine ? headlamp(places, wall, hand) : null;
      drawNet(wall, (r, c) => (hole?.(r, c) ? null : [paint, WHITE]), { flip, half: true });
      const lid = places.map((v) =>
        (fine ? [0, 0.07, 0.15, 0.3, 0.33, 0.6, 1] : [0, 0.5, 1]).map((inwards) =>
          skin.cover(v, inwards, hand),
        ),
      );
      // Nobody sees what lies well under the cabin.
      const hidden = (r: number, c: number) => {
        const s = skin.along(places[r] ?? 0);
        const [from, to] = [(look.windscreen[0] ?? 0) + 0.45, (look.rear_window[1] ?? 0) - 0.5];
        return c >= 2 && s > from && s < to;
      };
      drawNet(lid, (r, c) => (fine && hidden(r, c) ? null : [paint, WHITE]), {
        flip: !flip,
        half: true,
      });
      const floor = places.map((_, i): Point[] => {
        const [x, y, z] = wall[0]?.[i] ?? [0, 0, 0];
        return [
          [x, y, z],
          [0, y, z],
        ];
      });
      drawNet(floor, () => [parts, DARK], { flip, half: true });
    }
  }

  /** Cuts a headlamp into the body: a dark bucket with reflectors, lenses and the indicator in it,
   * and a clear cover. Returns which cells of the wall it replaces. */
  function headlamp(
    places: readonly number[],
    wall: Net,
    hand: 1 | -1,
  ): (r: number, c: number) => boolean {
    const { at, y, half, high, power, rise, taper, bulbs } = look.headlamp;
    const flip = hand < 0;
    const gap = 0.012;
    const reach = high * (1 + Math.abs(taper)) + Math.abs(rise) + gap;
    const along = places.map((v) => (v < 1.4 ? skin.metres('front', v) : Infinity));
    const c0 = along.findLastIndex((m) => m <= at - half - gap);
    const c1 = along.findIndex((m) => m >= at + half + gap);
    const columns = places.slice(c0, c1 + 1);
    const r0 = levels.findLastIndex((l) => columns.every((v) => skin.height(v, l) <= y - reach));
    const r1 = levels.findIndex((l) => columns.every((v) => skin.height(v, l) >= y + reach));
    const span = (from: number, to: number) =>
      Array.from({ length: Math.abs(to - from) }, (_, i) => from + i * Math.sign(to - from));
    const around = directions(wall, flip);
    const edge: { place: Point; normal: Point; angle: number }[] = [
      ...span(c0, c1).map((c) => [r0, c] as const),
      ...span(r0, r1).map((r) => [r, c1] as const),
      ...span(c1, c0).map((c) => [r1, c] as const),
      ...span(r1, r0).map((r) => [r, c0] as const),
      [r0, c0] as const,
    ].map(([r, c]) => {
      const u = ((along[c] ?? 0) - at) / half;
      const height = skin.height(places[c] ?? 0, levels[r] ?? 0);
      return {
        place: wall[r]?.[c] ?? [0, 0, 0],
        normal: around[r]?.[c] ?? [0, 1, 0],
        angle: Math.atan2((height - y - rise * u) / (high * (1 + taper * u)), u),
      };
    });
    // More points between those of the body, on the same lines, for a smooth outline.
    const border = edge.slice(1).flatMap((to, i) => {
      const from = edge[i] ?? to;
      const turn = ((to.angle - from.angle + 3 * Math.PI) % (2 * Math.PI)) - Math.PI;
      const count = Math.max(1, Math.round(Math.abs(turn) / 0.24));
      const blend = (a: Point, b: Point, t: number): Point => [
        mix(a[0], b[0], t),
        mix(a[1], b[1], t),
        mix(a[2], b[2], t),
      ];
      return evenly(0, 1, count)
        .slice(i === 0 ? 0 : 1)
        .map((t) => ({
          place: blend(from.place, to.place, t),
          normal: unit(blend(from.normal, to.normal, t)),
          angle: from.angle + turn * t,
        }));
    });
    const angles = border.map(({ angle }) => angle);
    const inwards = skin.normal(skin.measured('front', at), y, hand).map((n) => -n);
    const sunk = (v: number, height: number, depth: number): Point => {
      const [px, py, pz] = skin.body(v, height, hand);
      const [nx = 0, ny = 0, nz = 0] = inwards;
      return [px + nx * depth, py + ny * depth, pz + nz * depth];
    };
    /** A place on the outline of the lamp, or `k` of the way to it from the middle. */
    const rim = (angle: number, k: number): readonly [number, number] => {
      const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
      const out = k / (Math.abs(cos) ** power + Math.abs(sin) ** power) ** (1 / power);
      const u = cos * out;
      return [
        skin.measured('front', at + u * half),
        y + rise * u + sin * out * high * (1 + taper * u),
      ];
    };
    const rings = (into: Shape, tint: Look, rows: [k: number, depth: number][]) => {
      const net = rows.map(([k, depth]) => angles.map((a) => sunk(...rim(a, k), depth)));
      drawNet(net, () => [into, tint], { flip, closed: true });
    };
    const outline = angles.map((a) => rim(a, 1));
    drawNet(
      [border.map(({ place }) => place), outline.map(([v, height]) => skin.body(v, height, hand))],
      () => [paint, WHITE],
      {
        flip,
        normals: [
          border.map(({ normal }) => normal),
          outline.map(([v, height]) => skin.normal(v, height, hand)),
        ],
      },
    );
    rings(parts, TRIM, [[1, 0], [0.95, 0.006], [0.9, 0.06]]); // prettier-ignore
    rings(parts, HOUSING, [[0.9, 0.06], [0, 0.066]]); // prettier-ignore
    rings(glass, COVER, [[0.99, 0.001], [0.8, -0.003], [0, -0.006]]); // prettier-ignore

    for (let i = 0; i < bulbs; i++) {
      const share = bulbs === 1 ? -0.12 : i === 0 ? -0.5 : 0.1;
      const size = high * (bulbs === 1 ? 0.8 : i === 0 ? 0.68 : 0.76);
      const [m, height] = [at + share * half, y + share * rise];
      const ring = (k: number, depth: number) =>
        evenly(0, 2 * Math.PI, 14).map((a) =>
          sunk(
            skin.measured('front', m + Math.cos(a) * size * k),
            height + Math.sin(a) * size * k,
            depth,
          ),
        );
      const bowl = (tint: Look, rows: [number, number][]) =>
        drawNet(rows.map(([k, depth]) => ring(k, depth)), () => [parts, tint], { flip, closed: true }); // prettier-ignore
      bowl(CHROME, [[1, 0.064], [1, 0.022], [0.9, 0.018], [0.86, 0.024]]); // prettier-ignore
      bowl(MIRROR, [[0.86, 0.024], [0.68, 0.044], [0.4, 0.056], [0, 0.06]]); // prettier-ignore
      const lens = sunk(skin.measured('front', m), height, 0.04);
      const r = size * 0.4;
      blob(parts, lens, [r, r, r], bulbs === 1 ? BULB : LENS, 1);
    }
    const u = 0.68;
    const amber = sunk(skin.measured('front', at + u * half), y + u * rise, 0.04);
    blob(parts, amber, [half * 0.1, high * 0.42, half * 0.1], AMBER);
    return (r, c) => r >= r0 && r < r1 && c >= c0 && c < c1;
  }

  function drawCabin(): void {
    const screen = 0.86; // where the windscreen ends and its post begins
    const posts = look.pillars.map((s) => skin.postAt(s));
    const width = 0.045 / ((look.rear_window[0] ?? 0) - (look.windscreen[1] ?? 0));
    const frames = [1.03, ...posts.flatMap((v) => [v - width, v + width]), look.last_window];
    const bends = fine ? [0, 0.15, 0.3, 0.45, 0.6, 0.73] : [0, 0.3, 0.6];
    const places = [
      ...bends,
      screen,
      0.93,
      ...frames,
      2,
      ...bends.map((v) => 3 - v),
      3 - screen,
    ].toSorted((a, b) => a - b);
    const rows = fine
      ? [0, 0.1, 0.13, 0.35, 0.6, 0.8, 0.9, 0.94, 0.97, 0.99, 1]
      : [0, 0.1, 0.13, 0.5, 0.9, 0.97, 1];
    const isWindow = (v: number) => {
      if (v < screen || v > 3 - screen) return true;
      return frames.some((from, i) => i % 2 === 0 && v > from && v < (frames[i + 1] ?? 0));
    };
    const isPost = (v: number) => posts.some((post) => Math.abs(v - post) < width);
    for (const hand of SIDES) {
      const flip = hand < 0;
      const wall = rows.map((rise) => places.map((v) => skin.cabin(v, rise, hand)));
      const pick = (r: number, c: number): [Shape, Look] => {
        const v = ((places[c] ?? 0) + (places[c + 1] ?? 0)) / 2;
        const rise = ((rows[r] ?? 0) + (rows[r + 1] ?? 0)) / 2;
        if (rise < 0.9 && isPost(v)) return [parts, DARK];
        if (rise > 0.9 || !isWindow(v)) return [paint, WHITE];
        if (rise < 0.13) return [parts, DARK];
        return [glass, v > (posts[0] ?? 1.5) ? TINTED : GLASS];
      };
      drawNet(wall, pick, { flip, half: true });
      // The posts from inside, seen through the windows on the other side.
      const inner = (r: number, c: number): [Shape, Look] | null =>
        pick(r, c)[0] === glass ? null : [parts, LINING];
      if (fine) drawNet(wall, inner, { flip: !flip, half: true, lift: 0.02 });
      const lid = places.map((v) =>
        evenly(0, 1, fine ? 5 : 2).map((inwards) => skin.roof(v, inwards, hand)),
      );
      drawNet(lid, () => [paint, WHITE], { flip: !flip, half: true });
      if (fine) {
        const inside = (place: typeof skin.roof) =>
          places.map((v) => [0, 0.3, 1].map((inwards) => place.call(skin, v, inwards, hand)));
        drawNet(inside(skin.roof), () => [parts, LINING], { flip, half: true, lift: 0.02 });
        drawNet(inside(skin.sill), () => [parts, TRIM], { flip: !flip, half: true });
      }
    }
    // Wipers rest at the foot of the windscreen.
    for (const [from, to] of [
      [0.62, 0.05],
      [0.02, -0.55],
    ] as const) {
      const line = evenly(from, to, fine ? 6 : 3);
      const rows = [0, 0.022].map((thick) =>
        line.map((v, i) =>
          skin.cabin(Math.abs(v), 0.15 + (i / line.length) * 0.084 + thick, v < 0 ? -1 : 1),
        ),
      );
      drawNet(rows, () => [parts, RUBBER], { flip: true, lift: 0.012 });
    }
  }

  /** Lays a patch on both sides, or one across the middle when it starts there. */
  function patch(end: End, what: Patch, tint: Look, lift: number): void {
    const { at, y, half, high, power = 4, rise = 0, taper = 0, dish = 0, into = parts } = what;
    const centred = at === 0;
    // Small ones need fewer points to follow the skin.
    const small = Math.max(half, high) < 0.09;
    const count = power === SQUARE ? 1 : fine ? (small ? 10 : 12) : 6;
    const across = evenly(centred ? 0 : -1, 1, count).map((u) => Math.sin((u * Math.PI) / 2));
    const heights = evenly(
      -1,
      1,
      fine && high > 0.045 ? 4 : fine && (high < 0.015 || power === SQUARE) ? 1 : 2,
    );
    for (const hand of SIDES) {
      if (what.only && what.only !== hand) continue;
      const flip = hand < 0 !== (end === 'rear');
      const bend = (u: number) =>
        power === SQUARE ? 1 : (1 - Math.abs(u) ** power) ** (1 / power);
      const net = heights.map((up) =>
        across.map((u) => {
          const reach = high * bend(u) * (1 + taper * u);
          return skin.body(skin.measured(end, at + u * half), y + rise * u + up * reach, hand);
        }),
      );
      const inwards = end === 'front' ? 1 : -1;
      const shading = net.map((row, r) =>
        row.map(([px, py, pz], c): Point => {
          const [u, up] = [across[c] ?? 0, (heights[r] ?? 0) * bend(across[c] ?? 0)];
          return [px, py, pz + inwards * dish * (1 - u * u - up * up)];
        }),
      );
      drawNet(net, () => [into, tint], { flip, lift, half: centred, shading });
    }
  }

  function plate(end: End, y: number): void {
    const z = skin.body(end === 'front' ? 0 : 3, y, 1)[2];
    parts.box([0, y, z], [0.54, 0.125, 0.035], DARK);
    const middle = end === 'front' ? z - 0.0185 : z + 0.0185;
    plates.push([0, y, middle]);
  }

  function drawFront(): void {
    const { grille, intake, headlamp } = look;
    const slot = { at: 0, power: 5, rise: grille.rise };
    patch(
      'front',
      { ...slot, ...grille, half: grille.half + 0.018, high: grille.high + 0.012 },
      CHROME,
      0.003,
    );
    patch('front', { ...slot, ...grille }, DARK, 0.007);
    for (let i = 1; i <= grille.bars; i++) {
      const y = grille.y - grille.high + (2 * grille.high * i) / (grille.bars + 1);
      patch('front', { ...slot, y, half: grille.half * 0.93, high: 0.005 }, CHROME, 0.011);
    }
    for (let i = 1; fine && i <= grille.upright; i++) {
      const at = (grille.half * i) / (grille.upright + 1);
      patch(
        'front',
        { at, y: grille.y, half: 0.008, high: grille.high * 0.8, power: SQUARE },
        CHROME,
        0.011,
      );
    }
    patch('front', { at: 0, power: 4, ...intake }, DARK, 0.004);
    patch(
      'front',
      { at: 0, power: 6, rise: intake.rise, y: intake.y, half: intake.half * 0.94, high: 0.006 },
      HOUSING,
      0.008,
    );
    for (const share of fine ? [-0.55, 0.55] : []) {
      const y = intake.y + share * intake.high;
      patch(
        'front',
        { ...intake, at: 0, y, half: intake.half * 0.86, high: 0.004 },
        HOUSING,
        0.008,
      );
    }
    if (!fine) lamp('front', headlamp, [DARK, HOUSING]);
    for (let i = 0; !fine && i < headlamp.bulbs; i++) {
      const share = headlamp.bulbs === 1 ? -0.05 : i === 0 ? -0.42 : 0.16;
      const size = headlamp.high * (headlamp.bulbs === 1 ? 0.74 : i === 0 ? 0.6 : 0.68);
      const at = headlamp.at + share * headlamp.half;
      const bulb = { at, y: headlamp.y + share * headlamp.rise, power: 2 };
      patch('front', { ...bulb, half: size, high: size }, CHROME, 0.011);
      patch('front', { ...bulb, half: size * 0.45, high: size * 0.45 }, BULB, 0.0155);
    }
    if (!fine)
      patch(
        'front',
        {
          at: headlamp.at + headlamp.half * 0.74,
          y: headlamp.y + headlamp.rise * 0.74,
          half: headlamp.half * 0.13,
          high: headlamp.high * 0.5,
          power: 3,
        },
        AMBER,
        0.012,
      );
    const fog = { at: intake.half + 0.13, y: intake.y, power: 2 };
    patch('front', { ...fog, half: 0.055, high: 0.05 }, DARK, 0.004);
    patch('front', { ...fog, half: 0.038, high: 0.038, dish: 0.04 }, MIRROR, 0.008);
    patch('front', { ...fog, half: 0.014, high: 0.014 }, BULB, 0.01);
    plate('front', intake.y + intake.high * 0.2);
    badge([0, look.emblem[0] ?? 0], 'front');
  }

  function drawRear(): void {
    const lights = look.tail_lamp;
    lamp('rear', lights, [DARK, DARK_RED]);
    const inner = { power: 4, at: lights.at, half: lights.half * 0.84 };
    const third = lights.high * 0.27;
    patch('rear', { ...inner, y: lights.y + lights.high * 0.5, high: third }, RED, 0.011);
    patch('rear', { ...inner, y: lights.y - lights.high * 0.08, high: third * 0.7 }, AMBER, 0.011);
    patch(
      'rear',
      { ...inner, y: lights.y - lights.high * 0.58, high: third * 0.7 },
      REVERSE,
      0.011,
    );
    const low = body.clearance + 0.11;
    patch('rear', { at: 0, y: low, half: 0.5, high: 0.045, power: 6 }, DARK, 0.004);
    patch('rear', { at: 0, y: look.tail - 0.1, half: 0.16, high: 0.007, power: 8 }, RED, 0.006);
    plate('rear', (look.tail + body.clearance) / 2 - 0.01);
    badge([0, look.emblem[1] ?? 0], 'rear');
    const z = skin.body(3, body.clearance, 1)[2];
    parts.box([-body.width * 0.27, body.clearance + 0.01, z - 0.06], [0.05, 0.05, 0.16], CHROME);
    // The lid of the boot.
    const edge = (body.width / 2) * 0.66;
    for (const hand of SIDES) {
      const ys = evenly(body.clearance + 0.24, look.tail - 0.09, fine ? 6 : 2);
      const v = skin.measured('rear', edge);
      const near = skin.measured('rear', edge - 0.007);
      const net = ys.map((y) => [skin.body(near, y, hand), skin.body(v, y, hand)]);
      drawNet(net, () => [parts, SEAM], { flip: hand > 0, lift: 0.002 });
    }
  }

  function lamp(end: End, what: Patch, [frame, lens]: readonly [Look, Look]): void {
    const grown = { ...what, half: what.half + 0.014, high: what.high + 0.012 };
    patch(end, grown, frame, 0.003);
    patch(end, what, lens, 0.007);
  }

  function drawSides(): void {
    const [front, rear] = skin.axles;
    const first = Math.max(front + skin.arch + 0.07, (look.windscreen[0] ?? 0) + 0.06);
    const last = Math.min(rear + skin.arch * 0.3, body.length - 0.5);
    const doors = [first, ...look.pillars, last];
    for (const hand of SIDES) {
      const flip = hand < 0;
      for (const s of doors) {
        // At the heights of the body's own points, or it would dip into the curves between them.
        const inner = levels.filter((share) => share > 0.05 && share < 0.98);
        const low = skin.bottom(s) + 0.01;
        const ys = inner.map((share) => Math.max(low, skin.height(skin.sideAt(s), share)));
        const net = ys.map((y) => [
          skin.body(skin.sideAt(s), y, hand),
          skin.body(skin.sideAt(s + 0.007), y, hand),
        ]);
        drawNet(net, () => [parts, SEAM], { flip, lift: 0.006 });
      }
      const strip = (
        from: number,
        to: number,
        y: number,
        high: number,
        tint: Look,
        lift: number,
      ) => {
        const places = evenly(from, to, fine ? 10 : 3);
        const net = [y - high, y + high].map((height) =>
          places.map((s) => skin.body(skin.sideAt(s), height, hand)),
        );
        drawNet(net, () => [parts, tint], { flip, lift });
      };
      // A rolled lip around each wheel arch.
      for (const axle of fine ? skin.axles : []) {
        const foot = -Math.asin(Math.min(1, (wheels.radius - body.clearance - 0.04) / skin.arch));
        const net = [0, 0.022, 0.026].map((wide, row) =>
          evenly(Math.PI - foot, foot, 16).map((a): Point => {
            const out = skin.arch + wide;
            const at = skin.sideAt(axle + Math.cos(a) * out);
            const height = wheels.radius + Math.sin(a) * out;
            const [px, py, pz] = skin.body(at, height, hand);
            return [px + hand * (row === 2 ? 0 : 0.007), py, pz];
          }),
        );
        drawNet(net, () => [paint, WHITE], { flip });
      }
      const [start, stop] = [front + skin.arch + 0.02, rear - skin.arch - 0.02];
      strip(start, stop, body.clearance + 0.035, 0.035, RUBBER, 0.004);
      if (look.side_strip > 0)
        strip(start + 0.03, stop - 0.03, look.side_strip, 0.018, RUBBER, 0.008);
      strip(first, last, skin.bottom((first + last) / 2) + 0.085, 0.003, SEAM, 0.002);
      for (const s of doors.slice(1, 3)) {
        const handle = s - 0.14;
        const [x, y, z] = skin.body(skin.sideAt(handle), skin.top(handle) - 0.16, hand);
        parts.box([x, y, z], [0.012, 0.04, 0.17], SEAM);
        const grip: Point = [x + hand * 0.016, y + 0.004, z];
        if (fine) blob(paint, grip, [0.016, 0.014, 0.08], WHITE);
        else paint.box(grip, [0.03, 0.028, 0.16], WHITE);
      }
      // Side lamp for the indicator, and the mirror on its foot.
      strip(first - 0.13, first - 0.08, skin.top(first) - 0.27, 0.014, AMBER, 0.01);
      const [x, y, z] = skin.cabin(1.02, 0.16, hand);
      parts.box([x + hand * 0.05, y - 0.005, z - 0.02], [0.12, 0.03, 0.05], DARK);
      blob(paint, [x + hand * 0.13, y + 0.04, z - 0.03], [0.095, 0.066, 0.05], WHITE);
      parts.box([x + hand * 0.13, y + 0.04, z + 0.012], [0.13, 0.085, 0.02], MIRROR);
    }
  }

  function blob(into: Shape, [x, y, z]: Point, [a, b, c]: Point, tint: Look, full = 0.7): void {
    const net = evenly(0, Math.PI, fine ? 5 : 4).map((up) =>
      evenly(0, 2 * Math.PI, fine ? 9 : 6).map((turn): Point => {
        // Fuller than an ellipsoid, like a moulded case.
        const fill = (v: number) => Math.sign(v) * Math.abs(v) ** full;
        return [
          x + a * fill(Math.sin(up) * Math.cos(turn)),
          y - b * fill(Math.cos(up)),
          z + c * fill(Math.sin(up) * Math.sin(turn)),
        ];
      }),
    );
    drawNet(net, () => [into, tint], { closed: true });
  }

  /** Thin dark gaps around the bonnet, the boot, the bumpers and the fuel flap. */
  function drawGaps(): void {
    const ends = [
      {
        end: 'front',
        from: 0,
        to: skin.sideAt((look.windscreen[0] ?? 0) + 0.02),
        lamps: look.headlamp,
      },
      {
        end: 'rear',
        from: 3,
        to: skin.sideAt((look.rear_window[1] ?? 0) - 0.02),
        lamps: look.tail_lamp,
      },
    ] as const;
    for (const { end, from, to, lamps } of ends) {
      const axle = skin.axles[end === 'front' ? 0 : 1];
      const towards = end === 'front' ? -1 : 1;
      const y = skin.joint(end) - 0.003;
      const away = Math.sqrt(Math.max(0, skin.arch ** 2 - (y - wheels.radius) ** 2));
      const arch = skin.sideAt(axle + towards * (away + 0.01));
      const corner = skin.measured(end, lamps.at - lamps.half * 0.2);
      for (const hand of SIDES) {
        const flip = hand < 0 !== (end === 'rear');
        if (fine) {
          const edge = evenly(from, to, 16).map((v) => skin.cover(v, 0.1, hand));
          const inner = edge.map(([x, height, z]): Point => {
            const pull = 0.007 / Math.hypot(x, z * 0.4);
            return [x * (1 - pull), height + 0.0005, z * (1 - 0.4 * pull)];
          });
          drawNet([edge, inner], () => [parts, SEAM], { flip, lift: 0.0045 });
        }
        const joint = [y, y + 0.006].map((height) =>
          evenly(corner, arch, fine ? 10 : 2).map((v) => skin.body(v, height, hand)),
        );
        drawNet(joint, () => [parts, SEAM], { flip, lift: 0.004 });
      }
    }
    if (!fine) return;
    const at = body.width / 2 + 0.42 * (body.length - skin.axles[1]);
    const flap = { at, y: look.tail - 0.17, half: 0.075, high: 0.07, power: 5, only: 1 } as const;
    patch('rear', flap, SEAM, 0.003);
    patch('rear', { ...flap, half: 0.07, high: 0.065, into: paint }, WHITE, 0.0055);
  }

  /** What shows through the windows: seats, the dashboard and the steering wheel. */
  function drawInside(): void {
    const [foot = 0, head = 0] = look.windscreen;
    const sill = look.bonnet;
    const room = body.height - sill;
    const half = body.width / 2 - 0.2;
    const rows = [mix(foot, head, 1) + 0.5];
    // Right under the end of the roof, before the glass slopes down.
    const rearmost = (look.rear_window[0] ?? 0) - 0.07;
    if (look.pillars.length > 1) rows.push((look.pillars[1] ?? 0) + 0.02);
    for (const s of [...rows, rearmost]) {
      const z = skin.middle(s);
      for (const hand of SIDES) {
        const x = hand * half * 0.52;
        blob(parts, [x, sill + room * 0.18, z], [half * 0.42, room * 0.4, 0.07], SEAT, 0.4);
        blob(parts, [x, sill + room * 0.66, z + 0.03], [0.12, room * 0.13, 0.045], SEAT, 0.5);
      }
    }
    const dash = skin.middle(mix(foot, head, 0.42));
    blob(parts, [0, sill + 0.01, dash], [half * 0.98, 0.075, 0.2], TRIM, 0.5);
    // The driver sits on the left, because traffic keeps to the right.
    const [x, y, z] = [-half * 0.52, sill + 0.05, dash + 0.3];
    blob(parts, [x, sill + 0.06, dash + 0.1], [0.17, 0.06, 0.12], TRIM, 0.6);
    const [turns, ring] = [18, 5];
    const wheel = evenly(0, ring, ring).map((i) =>
      evenly(0, turns, turns).map((n): Point => {
        const [angle, round] = [(n / turns) * 2 * Math.PI, (i / ring) * 2 * Math.PI];
        const out = 0.18 + 0.014 * Math.cos(round);
        const up = Math.sin(angle) * out;
        const deep = 0.014 * Math.sin(round);
        return [x + Math.cos(angle) * out, y + up * 0.9 + deep * 0.4, z - up * 0.4 + deep * 0.9];
      }),
    );
    drawNet(wheel, () => [parts, TRIM]);
    parts.box([x, y, z], [0.33, 0.045, 0.02], TRIM);
    drawDriver(x, skin.middle(rows[0] ?? 0), [x, y, z]);
    const [, top, glassZ] = skin.cabin(0, 0.84, 1);
    blob(parts, [0, top, glassZ + 0.07], [0.11, 0.03, 0.012], TRIM, 0.5);
    const [, eaves, end] = skin.cabin(3, 1, 1);
    parts.box([0, eaves + 0.1, end - 0.06], [0.006, 0.2, 0.006], RUBBER);
  }

  /** Somebody at the wheel, with both hands on it. */
  function drawDriver(x: number, seat: number, [, wheelY, wheelZ]: Point): void {
    const sill = look.bonnet;
    const head = Math.min(sill + (body.height - sill) * 0.68, body.height - 0.19);
    const neck = head - 0.13;
    const z = seat - 0.13;
    const middle = (neck + sill - 0.12) / 2;
    blob(driver, [x, middle, z], [0.2, neck - middle, 0.11], SHIRT, 0.6);
    limb([x, neck - 0.05, z], [x, head, z - 0.01], 0.05, FACE);
    blob(driver, [x, head, z - 0.015], [0.075, 0.115, 0.095], FACE, 0.9);
    blob(driver, [x, head + 0.045, z + 0.012], [0.083, 0.083, 0.095], HAIR, 0.9);
    driver.box([x, head + 0.015, z - 0.108], [0.13, 0.03, 0.02], RUBBER);
    for (const hand of SIDES) {
      const shoulder: Point = [x + hand * 0.18, neck - 0.07, z];
      const elbow: Point = [x + hand * 0.25, sill + 0.03, mix(z, wheelZ, 0.5)];
      const grip: Point = [x + hand * 0.165, wheelY + 0.06, wheelZ - 0.01];
      limb(shoulder, elbow, 0.05, SHIRT);
      limb(elbow, grip, 0.036, FACE);
      blob(driver, grip, [0.035, 0.045, 0.04], FACE, 0.9);
    }
  }

  function limb(from: Point, to: Point, radius: number, tint: Look): void {
    const along = unit(sub(to, from));
    const aside = unit(cross(along, [0.1, 0.3, 1]));
    const up = cross(aside, along);
    const net = [from, to].map((end) =>
      evenly(0, 2 * Math.PI, 6).map((a): Point => {
        const [p, q] = [Math.cos(a) * radius, Math.sin(a) * radius];
        const at = (n: 0 | 1 | 2) => end[n] + aside[n] * p + up[n] * q;
        return [at(0), at(1), at(2)];
      }),
    );
    drawNet(net, () => [driver, tint], { closed: true, flip: true });
  }

  /** Three invented emblems: a flash, two humps, and a cut stone. */
  function badge([x, y]: [number, number], end: End): void {
    const outlines: Record<string, [number, number][][]> = {
      bolt: [
        [[-0.2, 0], [0.5, 1], [0.1, 0.1]], // prettier-ignore
        [[0.2, 0], [-0.5, -1], [-0.1, -0.1]], // prettier-ignore
      ],
      caravan: [
        [[-1, -0.6], [0, -0.6], [-0.5, 0.6]], // prettier-ignore
        [[0, -0.6], [1, -0.6], [0.5, 0.6]], // prettier-ignore
      ],
      gem: [[[0, -1], [0.8, 0.2], [0.4, 0.8], [-0.4, 0.8], [-0.8, 0.2]]], // prettier-ignore
    };
    const towards = end === 'front' ? -1 : 1;
    const z = skin.body(end === 'front' ? 0 : 3, y, 1)[2] + towards * 0.016;
    for (const part of outlines[look.badge] ?? []) {
      const points = part.map(([u, v]): Point => [x + u * 0.05, y + v * 0.045, z]);
      parts.face(towards > 0 ? points : points.reverse(), CHROME);
    }
  }
}

/** A colour of the car files in linear light. */
export function linear(hex: string): Colour {
  const part = (from: number) => (Number.parseInt(hex.slice(from, from + 2), 16) / 255) ** 2.2;
  return [part(1), part(3), part(5)];
}
