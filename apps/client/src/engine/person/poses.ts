import { Quaternion, Vector3 } from 'three/webgpu';
import type { Packed } from '../packed';

/** What tools/assets/person.mjs says about the person. */
export interface PersonFacts {
  /** Name, the bone it hangs on, and the place of its joint when somebody stands straight. */
  bones: [name: string, parent: number, place: [number, number, number]][];
  clips: Record<ClipName, { frames: number; seconds: number; stride: number }>;
}
type ClipName = 'stand' | 'walk' | 'run' | 'sit';

/** What decides how somebody looks. */
export interface Motion {
  /** Seconds since any moment. */
  time: number;
  /** Turns of the legs so far, in radians: the sum of `phaseOf`. */
  walked: number;
  /** Over the ground, in m/s. */
  speed: number;
  /** From 0 on the ground to 1 in the air. */
  air: number;
  /** From 0 standing to 1 sitting in a car. */
  sitting: number;
}

/** Where somebody sits, seen from the middle of the car. */
export interface Seat {
  hips: Vector3;
  /** The middle of the steering wheel, and how far it is turned, in radians. */
  wheel: Vector3;
  turned: number;
  /** Height of the ankles. */
  floor: number;
}

const { PI, hypot, max, min } = Math;
/** Metres of two steps, walking and running, as in the recorded motions. */
const STRIDES = [1.5, 3.5] as const;
/** m/s where the legs have left the standing pose, and where walking turns into running. */
const STROLL = 1.2;
const RUN = [2.4, 4.2] as const;
/** The moment of a running round that looks like a jump: both feet off the ground. */
const LEAP = 0.42 * 2 * PI;
/** Sideways from the middle of the wheel to a hand, and how far the hands turn with it. */
const GRIP = 0.165;
const GRIP_TURN = 0.6;
/** Radians that the back leans in a seat. */
const LEANING = 0.2;
/** Three numbers for the hips, and four for the turn of each bone. */
const HIPS = 3;
const STEPS = 32767;

const mix = (a: number, b: number, share: number) => a + (b - a) * share;
const smooth = (from: number, to: number, value: number) => {
  const share = min(1, max(0, (value - from) / (to - from)));
  return share * share * (3 - 2 * share);
};

/** Turns of the legs for the distance walked. Longer steps when faster. */
export function phaseOf(metres: number, speed: number): number {
  return (metres / mix(...STRIDES, smooth(...RUN, speed))) * 2 * PI;
}

const X = new Vector3(1, 0, 0);

/** Mixes recorded motions into the pose of one moment: where each bone is, and how it is turned
 * against the straight pose. */
export class Poser {
  readonly places: Vector3[];
  readonly turns: Quaternion[];
  readonly #arms: Vector3[];
  readonly #numbers: Record<ClipName, ArrayLike<number>>;
  /** A pose in the numbers of the motions. */
  readonly #pose: Float32Array;
  readonly #seated: Quaternion[];

  constructor(private readonly person: Packed<PersonFacts>) {
    const { bones } = person.facts;
    const at = (i: number) => new Vector3(...(bones[i]?.[2] ?? [0, 0, 0]));
    this.#arms = bones.map(([, parent], i) => (parent < 0 ? at(i) : at(i).sub(at(parent))));
    this.places = bones.map((_, i) => at(i));
    this.turns = bones.map(() => new Quaternion());
    this.#seated = bones.map(() => new Quaternion());
    const list = (name: ClipName) => person.lists.get(name) ?? [];
    this.#numbers = {
      stand: list('stand'),
      walk: list('walk'),
      run: list('run'),
      sit: list('sit'),
    };
    this.#pose = new Float32Array(HIPS + bones.length * 4);
  }

  bone(name: string): number {
    return this.person.facts.bones.findIndex(([own]) => own === name);
  }

  /** `seat` counts as soon as `sitting` is above 0. */
  pose({ time, walked, speed, air, sitting }: Motion, seat: Seat): void {
    const { clips } = this.person.facts;
    const round = walked / (2 * PI);
    this.#pose.fill(0);
    const moving = smooth(0, STROLL, speed);
    const running = smooth(...RUN, speed);
    const ground = 1 - air;
    // There and back again, because the end of the recording differs from its beginning.
    const idle = (time / clips.stand.seconds) % 2;
    this.#add('stand', idle > 1 ? 2 - idle : idle, (1 - moving) * ground, false);
    this.#add('walk', round, moving * (1 - running) * ground, true);
    this.#add('run', round, moving * running * ground, true);
    this.#add('run', LEAP / (2 * PI), air, true);
    this.#unfold(this.turns);
    const hips = this.places[0];
    if (!hips) return;
    hips.fromArray(this.#pose);
    if (sitting > 0) {
      this.#pose.fill(0);
      this.#add('sit', 0, 1, false);
      this.#unfold(this.#seated);
      this.#settle(seat);
      const share = smooth(0, 1, sitting);
      hips.lerp(seat.hips, share);
      this.turns.forEach((turn, i) => turn.slerp(this.#seated[i] ?? turn, share));
    }
    this.#join(this.turns);
  }

  /** Adds a share of one moment of a motion. `at` counts whole motions. */
  #add(name: ClipName, at: number, share: number, round: boolean): void {
    if (share <= 0) return;
    const numbers = this.#numbers[name];
    const { frames } = this.person.facts.clips[name];
    const exact = round ? (at - Math.floor(at)) * frames : at * (frames - 1);
    const first = min(frames - 1, Math.floor(exact));
    const second = round ? (first + 1) % frames : min(frames - 1, first + 1);
    const size = this.#pose.length;
    for (const [frame, part] of [
      [first, (1 - (exact - first)) * share],
      [second, (exact - first) * share],
    ] as const) {
      const from = frame * size;
      const number = (i: number) => ((numbers[from + i] ?? 0) / STEPS) * part;
      for (let i = 0; i < HIPS; i++) this.#pose[i] = (this.#pose[i] ?? 0) + number(i);
      for (let i = HIPS; i < size; i += 4) {
        // A turn and its negative are the same. Only those on the same side can be added.
        let same = 0;
        for (let n = 0; n < 4; n++) same += (this.#pose[i + n] ?? 0) * number(i + n);
        for (let n = 0; n < 4; n++)
          this.#pose[i + n] =
            (this.#pose[i + n] ?? 0) + (same < 0 ? -number(i + n) : number(i + n));
      }
    }
  }

  /** From turns against the parent to turns in the room. */
  #unfold(turns: Quaternion[]): void {
    this.person.facts.bones.forEach(([, parent], i) => {
      const turn = turns[i]?.fromArray(this.#pose, HIPS + i * 4).normalize();
      const above = turns[parent];
      if (above) turn?.premultiply(above);
    });
  }

  /** Puts every bone at the end of the one it hangs on. */
  #join(turns: readonly Quaternion[]): void {
    this.person.facts.bones.forEach(([, parent], i) => {
      const [above, turn, arm] = [this.places[parent], turns[parent], this.#arms[i]];
      if (above && turn && arm) this.places[i]?.copy(arm).applyQuaternion(turn).add(above);
    });
  }

  /** Leans back, and puts the hands on the wheel and the feet on the floor. */
  #settle({ hips, wheel, turned, floor }: Seat): void {
    const lean = this.#turn.setFromAxisAngle(X, LEANING);
    for (const [i, turn] of this.#seated.entries()) if (!this.#isLeg(i)) turn.premultiply(lean);
    this.places[0]?.copy(hips);
    this.#join(this.#seated);
    const angle = max(-1, min(1, turned)) * GRIP_TURN;
    for (const [side, hand] of [
      ['L', -1],
      ['R', 1],
    ] as const) {
      const [x, y] = [hand * GRIP * Math.cos(angle), 0.05 - hand * GRIP * Math.sin(angle)];
      const grip = this.#goal.set(wheel.x + x, wheel.y + y, wheel.z + 0.06);
      this.#reach([`${side}_UpperArm`, `${side}_Forearm`, `${side}_Hand`], grip, [hand, -1, 0.3]);
      const foot = this.#goal.set(hips.x + hand * 0.11, floor, hips.z - 0.7);
      this.#reach([`${side}_Thigh`, `${side}_Calf`, `${side}_Foot`], foot, [hand * 0.15, 1, -0.3]);
      // The soles rest on the pedals.
      for (const name of [`${side}_Foot`, `${side}_Toe0`])
        this.#seated[this.bone(name)]?.setFromAxisAngle(X, 0.5);
    }
  }

  #isLeg(bone: number): boolean {
    return /Thigh|Calf|Foot|Toe/.test(this.person.facts.bones[bone]?.[0] ?? '');
  }

  /** Bends an arm or a leg so that it ends at `goal`. The joint in the middle points to `bend`. */
  #reach(names: readonly string[], goal: Vector3, bend: readonly [number, number, number]): void {
    const [top = 0, middle = 0, end = 0] = names.map((name) => this.bone(name));
    const [from, upper, lower] = [this.places[top], this.#arms[middle], this.#arms[end]];
    if (!from || !upper || !lower) return;
    const [a, b] = [upper.length(), lower.length()];
    const way = this.#way.copy(goal).sub(from);
    const far = min(way.length(), (a + b) * 0.995);
    way.normalize();
    // Two sides of the triangle and the way between its corners give the height of the third.
    const along = (a * a - b * b + far * far) / (2 * far);
    const out = Math.sqrt(max(0, a * a - along * along));
    const aside = this.#aside.set(...bend).addScaledVector(way, -way.dot(this.#aside));
    const joint = this.#joint.copy(way).multiplyScalar(along);
    joint.addScaledVector(aside.normalize(), out);
    way.multiplyScalar(far).sub(joint);
    this.#point(top, upper, joint);
    this.#point(middle, lower, way);
    const hand = this.#seated[end];
    const arm = this.#seated[middle];
    if (hand && arm) hand.copy(arm);
  }

  /** Turns a bone, no more than needed, until it points along `way`. */
  #point(bone: number, arm: Vector3, way: Vector3): void {
    const turn = this.#seated[bone];
    if (!turn) return;
    const now = this.#now.copy(arm).applyQuaternion(turn).normalize();
    const size = hypot(way.x, way.y, way.z);
    turn.premultiply(this.#turn.setFromUnitVectors(now, this.#to.copy(way).divideScalar(size)));
  }

  readonly #turn = new Quaternion();
  readonly #goal = new Vector3();
  readonly #way = new Vector3();
  readonly #aside = new Vector3();
  readonly #joint = new Vector3();
  readonly #now = new Vector3();
  readonly #to = new Vector3();
}
