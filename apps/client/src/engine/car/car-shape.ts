import { CarSkin } from './car-skin';
import type { CarFile } from './cars';
import { drawNet, GLOW, mix, Shape, type Colour, type Look, type Point } from './shape';
import { shapeWheel } from './wheel-shape';

export interface CarShape {
  /** Takes the colour that the player picks. */
  paint: Shape;
  /** Lamps, grilles, seams and everything else with a colour of its own. */
  parts: Shape;
  glass: Shape;
  /** One wheel around the origin. Its axle runs along x and its outside looks along +x. */
  wheel: Shape;
}

const WHITE: Look = { colour: [1, 1, 1] };
const DARK: Look = { colour: [0.014, 0.015, 0.017] };
const SEAM: Look = { colour: [0.03, 0.03, 0.032] };
const CHROME: Look = { colour: [0.62, 0.63, 0.65] };
const GLASS: Look = { colour: [0.012, 0.018, 0.022] };
const LENS: Look = { colour: [0.3, 0.32, 0.34] };
const REFLECTOR: Look = { colour: [0.2, 0.21, 0.23] };
const BULB: Look = { colour: [0.95, 0.95, 0.9] };
const AMBER: Look = { colour: [0.8, 0.24, 0.02] };
const PLATE: Look = { colour: [0.78, 0.79, 0.79] };
const RED: Look = { colour: [0.42, 0.008, 0.01], glow: GLOW.braking };
const DARK_RED: Look = { colour: [0.16, 0.006, 0.008] };
const REVERSE: Look = { colour: [0.7, 0.7, 0.7], glow: GLOW.reversing };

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
  const [paint, parts, glass] = [new Shape(), new Shape(), new Shape()];

  drawBody();
  drawCabin();
  drawFront();
  drawRear();
  drawSides();
  return { paint, parts, glass, wheel: shapeWheel(wheels.radius, look.rim, fine) };

  function drawBody(): void {
    // Close together where the corners bend and around the wheels.
    const corner = fine
      ? [0, 0.08, 0.17, 0.27, 0.38, 0.48, 0.58, 0.68, 0.78, 0.88]
      : [0, 0.17, 0.4, 0.6, 0.8];
    const steps = fine ? 9 : 3;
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
    const [front = 0, rear = 0] = look.corners;
    const inside = [...side, ...gaps].filter((s) => s > front && s < body.length - rear);
    const places = [
      ...corner,
      1,
      ...inside.toSorted((a, b) => a - b).map((s) => skin.sideAt(s)),
      2,
      ...corner.map((v) => 3 - v).toReversed(),
    ];
    const rows = fine
      ? [0, 0.1, 0.22, 0.36, 0.5, 0.6, 0.68, 0.74, 0.8, 0.88, 0.93, 0.965, 0.985, 1]
      : [0, 0.3, 0.74, 0.9, 0.97, 1];
    for (const hand of SIDES) {
      const flip = hand < 0;
      const wall = rows.map((share) =>
        places.map((v) => {
          const s = skin.along(v);
          return skin.body(v, mix(skin.bottom(s), skin.top(s), share), hand);
        }),
      );
      drawNet(wall, () => [paint, WHITE], { flip, half: true });
      const lid = places.map((v) =>
        evenly(0, 1, fine ? 4 : 2).map((inwards) => skin.cover(v, inwards, hand)),
      );
      drawNet(lid, () => [paint, WHITE], { flip: !flip, half: true });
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
      drawNet(
        wall,
        (r, c) => {
          const v = ((places[c] ?? 0) + (places[c + 1] ?? 0)) / 2;
          const rise = ((rows[r] ?? 0) + (rows[r + 1] ?? 0)) / 2;
          if (rise < 0.9 && isPost(v)) return [parts, DARK];
          if (rise > 0.9 || !isWindow(v)) return [paint, WHITE];
          return rise < 0.13 ? [parts, DARK] : [glass, GLASS];
        },
        { flip, half: true },
      );
      const lid = places.map((v) =>
        evenly(0, 1, fine ? 5 : 2).map((inwards) => skin.roof(v, inwards, hand)),
      );
      drawNet(lid, () => [paint, WHITE], { flip: !flip, half: true });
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
      drawNet(rows, () => [parts, DARK], { flip: true, lift: 0.012 });
    }
  }

  /** Lays a patch on both sides, or one across the middle when it starts there. */
  function patch(end: End, what: Patch, tint: Look, lift: number): void {
    const { at, y, half, high, power = 4, rise = 0, taper = 0 } = what;
    const count = fine ? 12 : 6;
    const centred = at === 0;
    const across = evenly(centred ? 0 : -1, 1, count).map((u) => Math.sin((u * Math.PI) / 2));
    for (const hand of SIDES) {
      const net = evenly(-1, 1, fine ? 4 : 2).map((up) =>
        across.map((u) => {
          const bend = power === SQUARE ? 1 : (1 - Math.abs(u) ** power) ** (1 / power);
          const reach = high * bend * (1 + taper * u);
          return skin.body(skin.measured(end, at + u * half), y + rise * u + up * reach, hand);
        }),
      );
      const flip = hand < 0 !== (end === 'rear');
      drawNet(net, () => [parts, tint], { flip, lift, half: centred });
    }
  }

  function plate(end: End, y: number): void {
    const z = skin.body(end === 'front' ? 0 : 3, y, 1)[2];
    parts.box([0, y, z], [0.54, 0.125, 0.035], DARK);
    parts.box([0, y, z], [0.52, 0.108, 0.045], PLATE);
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
      SEAM,
      0.008,
    );
    lamp('front', headlamp, [DARK, LENS]);
    for (let i = 0; i < headlamp.bulbs; i++) {
      const share = headlamp.bulbs === 1 ? -0.05 : i === 0 ? -0.42 : 0.16;
      const size = headlamp.high * (headlamp.bulbs === 1 ? 0.74 : i === 0 ? 0.6 : 0.68);
      const at = headlamp.at + share * headlamp.half;
      const bulb = { at, y: headlamp.y + share * headlamp.rise, power: 2 };
      patch('front', { ...bulb, half: size, high: size }, CHROME, 0.011);
      if (fine) patch('front', { ...bulb, half: size * 0.84, high: size * 0.84 }, REFLECTOR, 0.013);
      patch('front', { ...bulb, half: size * 0.45, high: size * 0.45 }, BULB, 0.015);
    }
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
    patch('front', { ...fog, half: 0.036, high: 0.036 }, BULB, 0.008);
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
        const top = skin.top(s) - 0.01;
        const ys = evenly(skin.bottom(s) + 0.05, top, fine ? 9 : 4);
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
      const [start, stop] = [front + skin.arch + 0.02, rear - skin.arch - 0.02];
      strip(start, stop, body.clearance + 0.035, 0.035, DARK, 0.004);
      if (look.side_strip > 0)
        strip(start + 0.03, stop - 0.03, look.side_strip, 0.018, SEAM, 0.008);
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
      strip(first - 0.13, first - 0.08, skin.top(first) - 0.2, 0.014, AMBER, 0.006);
      const [x, y, z] = skin.cabin(1.02, 0.16, hand);
      parts.box([x + hand * 0.05, y - 0.005, z - 0.02], [0.12, 0.03, 0.05], DARK);
      blob(paint, [x + hand * 0.13, y + 0.04, z - 0.03], [0.095, 0.066, 0.05], WHITE);
      parts.box([x + hand * 0.13, y + 0.04, z + 0.012], [0.13, 0.085, 0.02], GLASS);
    }
  }

  function blob(into: Shape, [x, y, z]: Point, [a, b, c]: Point, tint: Look): void {
    const net = evenly(0, Math.PI, fine ? 6 : 4).map((up) =>
      evenly(0, 2 * Math.PI, fine ? 10 : 6).map((turn): Point => {
        // Fuller than an ellipsoid, like a moulded case.
        const full = (v: number) => Math.sign(v) * Math.abs(v) ** 0.7;
        return [
          x + a * full(Math.sin(up) * Math.cos(turn)),
          y - b * full(Math.cos(up)),
          z + c * full(Math.sin(up) * Math.sin(turn)),
        ];
      }),
    );
    drawNet(net, () => [into, tint], { closed: true });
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
