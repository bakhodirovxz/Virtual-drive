import type { CarFile } from './cars';
import { mix, type Point } from './shape';

/** How square the corners of the car are, seen from above. 2 would be round. */
const BODY_POWER = 3;
const CABIN_POWER = 2.6;
/** Radius in metres of the edge between the sides and the top. */
const SHOULDER = 0.06;
const LIP = 0.08;
/** Radius of the edge of the roof. */
const EAVES = 0.05;
const ROOF_CROWN = 0.07;
const BONNET_CROWN = 0.045;

const clamp = (value: number) => Math.min(1, Math.max(0, value));
/** How far an edge with this radius lies inside at `below` metres under its top. */
const rounded = (radius: number, below: number) =>
  below >= radius ? 0 : radius - Math.sqrt(Math.max(0, radius ** 2 - (radius - below) ** 2));

/** Half of an outline from above, from the middle of the front to the middle of the rear.
 * `v` goes from 0 to 1 around the front corner, to 2 along the side, and to 3 around the rear. */
function outline(
  v: number,
  front: number,
  rear: number,
  half: number,
  corners: readonly [number, number],
  power: number,
): { x: number; s: number; end: number } {
  const [deep, deepRear] = corners;
  if (v > 1 && v < 2) return { x: half, s: mix(front + deep, rear - deepRear, v - 1), end: 0 };
  const around = ((v <= 1 ? v : 3 - v) * Math.PI) / 2;
  const x = half * Math.max(0, Math.sin(around)) ** (2 / power);
  const end = Math.max(0, Math.cos(around)) ** (2 / power);
  const inset = (1 - end) * (v <= 1 ? deep : deepRear);
  return { x, s: v <= 1 ? front + inset : rear - inset, end };
}

/** The painted surface of a car as a function: every lamp, seam and window asks it where it is.
 * `s` is metres behind the front bumper, and the side is 1 on the right and -1 on the left. */
export class CarSkin {
  /** Of both axles, in metres behind the front bumper. */
  readonly axles: readonly [number, number];
  readonly arch: number;
  readonly #front: number;
  readonly #lengths: { front: number[]; rear: number[] };

  constructor(private readonly file: CarFile) {
    const { body, wheels } = file;
    this.axles = [body.front_overhang, body.front_overhang + wheels.base];
    this.arch = wheels.radius * 1.17;
    this.#front = -(wheels.base / 2 + body.front_overhang);
    // Metres along the skin from the middle of each end, to place things by a tape measure.
    const measure = (from: number) => {
      const y = mix(body.clearance, file.look.nose, 0.6);
      const sums = [0];
      for (let i = 1; i <= 150; i++) {
        const [a, b] = [i - 1, i].map((n) => this.body(Math.abs(from - n / 100), y, 1));
        if (a && b) sums.push((sums.at(-1) ?? 0) + Math.hypot(a[0] - b[0], a[2] - b[2]));
      }
      return sums;
    };
    this.#lengths = { front: measure(0), rear: measure(3) };
  }

  /** Height of the edge between the sides and the top of the lower body. */
  top(s: number): number {
    const { look, body } = this.file;
    const [foot = 0] = look.windscreen;
    const tail = look.rear_window[1] ?? 0;
    if (s < foot) return mix(look.nose, look.bonnet, 1 - (1 - clamp(s / foot)) ** 2);
    if (s < tail) return mix(look.bonnet, look.tail, (s - foot) / (tail - foot));
    return look.tail - 0.03 * ((s - tail) / Math.max(0.1, body.length - tail)) ** 2;
  }

  /** Lower edge of the body, which goes up around the wheels. */
  bottom(s: number): number {
    const { body, wheels } = this.file;
    const lifts = this.axles.map((axle) => {
      const away = Math.abs(s - axle) / this.arch;
      return away < 1 ? wheels.radius + this.arch * Math.sqrt(1 - away * away) : 0;
    });
    return Math.max(body.clearance, ...lifts);
  }

  /** Metres behind the front bumper of a place on the outline. */
  along(v: number): number {
    const { body, look } = this.file;
    const corners = look.corners as [number, number];
    return outline(v, 0, body.length, 1, corners, BODY_POWER).s;
  }

  /** The place on the side of the outline that is `s` metres behind the front bumper. */
  sideAt(s: number): number {
    const { body, look } = this.file;
    const [front = 0, rear = 0] = look.corners;
    return 1 + clamp((s - front) / (body.length - front - rear));
  }

  /** The place that is so many metres along the skin from the middle of the front or rear. */
  measured(end: 'front' | 'rear', metres: number): number {
    const sums = this.#lengths[end];
    const next = Math.max(
      1,
      sums.findIndex((sum) => sum >= metres),
    );
    const [a = 0, b = 1] = [sums[next - 1], sums[next]];
    const v = (next - 1 + clamp((metres - a) / Math.max(1e-6, b - a))) / 100;
    return end === 'front' ? v : 3 - v;
  }

  body(v: number, y: number, side: number): Point {
    const { body, look } = this.file;
    const s = this.along(v);
    const top = this.top(s);
    const rise = clamp((y - body.clearance) / (top - body.clearance));
    // From below: tucked in under the door, a hollow deepest near its upper edge, and leaning in to the glass.
    const tuck = 0.055 * (1 - clamp(rise / 0.28)) ** 2;
    const dent = clamp((rise - 0.3) / 0.44);
    const hollow = 0.12 * dent ** 2 * (1 - dent);
    const lean = 0.035 * clamp((rise - 0.74) / 0.26) ** 1.5;
    const flare = Math.max(
      ...this.axles.map((axle) => {
        const away = Math.hypot(s - axle, y - this.file.wheels.radius) - this.arch;
        return away < 0.09 ? 0.014 * (1 - clamp(away / 0.09)) ** 2 : 0;
      }),
    );
    const width =
      body.width / 2 - 0.014 - tuck - hollow - lean - rounded(SHOULDER, top - y) + flare;
    const back = (end: 0 | 1) =>
      0.07 * (1 - clamp(rise / 0.35)) ** 2 +
      (look.lean[end] ?? 0) * clamp((rise - 0.5) / 0.5) ** 2 +
      rounded(LIP, top - y);
    const corners = look.corners as [number, number];
    const place = outline(v, 0, body.length, width, corners, BODY_POWER);
    const pull = place.end * (v < 1.5 ? back(0) : -back(1));
    return [side * place.x, y, this.#front + place.s + pull];
  }

  /** The bonnet and everything level with it. `inwards` goes from 0 at the side to 1. */
  cover(v: number, inwards: number, side: number): Point {
    const { body, look } = this.file;
    const s = this.along(v);
    const [x, y, z] = this.body(v, this.top(s), 1);
    const across = (x * (1 - inwards)) / (body.width / 2);
    const middle = look.windscreen[0] ?? 0;
    const ends = clamp((z - this.#front) / Math.max(0.2, middle)) ** 0.5;
    const tail = clamp((body.length - (z - this.#front)) / 0.5);
    const rim = x / (body.width / 2);
    const crown = BONNET_CROWN * (rim ** 2 - across ** 2) * ends * tail;
    return [side * x * (1 - inwards), y + crown, z];
  }

  /** Windows and their frames. `rise` goes from 0 at the foot to 1 at the roof. */
  cabin(v: number, rise: number, side: number): Point {
    const { body, look } = this.file;
    const [foot = 0, head = 0] = look.windscreen;
    const [rearHead = 0, rearFoot = 0] = look.rear_window;
    const half = body.width / 2;
    const edge = rounded(EAVES, (1 - rise) * (body.height - look.bonnet));
    const width =
      mix(half - 0.115, half * look.roof, rise) + 0.022 * Math.sin(Math.PI * rise ** 0.8) - edge;
    const place = outline(
      v,
      mix(foot, head, rise) + edge,
      mix(rearFoot, rearHead, rise) - edge,
      width,
      [mix(0.34, 0.24, rise), mix(0.26, 0.18, rise)],
      CABIN_POWER,
    );
    const base = this.top(outline(v, foot, rearFoot, width, [0.3, 0.2], CABIN_POWER).s) - 0.04;
    const y = mix(base, body.height - ROOF_CROWN, rise);
    return [side * place.x, y, this.#front + place.s];
  }

  roof(v: number, inwards: number, side: number): Point {
    const { look } = this.file;
    const [x, y, z] = this.cabin(v, 1, 1);
    const half = Math.max(0.1, this.cabin(1.5, 1, 1)[0]);
    const [head = 0, rearHead = 0] = [look.windscreen[1], look.rear_window[0]];
    const across = (x * (1 - inwards)) / half;
    const middle = this.#front + (head + rearHead) / 2;
    const length = Math.abs(z - middle) / ((rearHead - head) / 2 - EAVES);
    const rim = clamp(x / half);
    const crown = ROOF_CROWN * (rim ** 2.6 - clamp(across) ** 2.6) * (1 - clamp(length) ** 3);
    return [side * x * (1 - inwards), y + crown, z];
  }

  /** What closes the cabin at the height of the window sills, a little above the bonnet. */
  sill(v: number, inwards: number, side: number): Point {
    const [x, y, z] = this.cabin(v, 0.12, 1);
    return [side * x * (1 - inwards), y + BONNET_CROWN * (1 - (1 - inwards) ** 2), z];
  }

  /** Metres from the middle of the car to a place so far behind the front bumper. */
  middle(s: number): number {
    return this.#front + s;
  }

  /** The window post that stands `s` metres behind the bumper, half way up. */
  postAt(s: number): number {
    const { windscreen, rear_window } = this.file.look;
    const front = mix(windscreen[0] ?? 0, windscreen[1] ?? 0, 0.5) + 0.29;
    const rear = mix(rear_window[0] ?? 0, rear_window[1] ?? 0, 0.5) - 0.22;
    return 1 + clamp((s - front) / (rear - front));
  }
}
