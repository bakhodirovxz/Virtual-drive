/** Angles of the joints in radians. Forward swings are positive, and so are bent elbows. Knees bend
 * the other way. Everything is zero for somebody who stands straight with hanging arms. */
export interface Pose {
  /** The hips, in metres above (or below) their place when standing. */
  lift: number;
  /** The whole body leans forward. */
  lean: number;
  /** The back bends forward, and turns with the arms. */
  bend: number;
  twist: number;
  nod: number;
  thighs: Pair;
  knees: Pair;
  feet: Pair;
  arms: Pair;
  /** Away from the body. */
  spread: Pair;
  elbows: Pair;
}
/** Left and right. */
type Pair = [number, number];

/** What decides how somebody looks. */
export interface Motion {
  /** Seconds since any moment, for breathing. */
  time: number;
  /** Turns of the legs so far, in radians: the sum of `phaseOf`. */
  walked: number;
  /** Over the ground, in m/s. */
  speed: number;
  /** From 0 on the ground to 1 in the air. */
  air: number;
  /** Upwards, in m/s. */
  rise: number;
  /** From 0 standing to 1 sitting in a car. */
  sitting: number;
}

const { sin, cos, max, min, PI } = Math;
/** Metres of two steps, walking and running. */
const STRIDES = [1.5, 2.9] as const;
/** m/s where the legs have left the standing pose, and where walking turns into running. */
const STROLL = 1.2;
const RUN = [2.4, 4.2] as const;

const mix = (a: number, b: number, share: number) => a + (b - a) * share;
const smooth = (from: number, to: number, value: number) => {
  const share = min(1, max(0, (value - from) / (to - from)));
  return share * share * (3 - 2 * share);
};

function blend(a: Pose, b: Pose, share: number): Pose {
  const pair = (p: Pair, q: Pair): Pair => [mix(p[0], q[0], share), mix(p[1], q[1], share)];
  return {
    lift: mix(a.lift, b.lift, share),
    lean: mix(a.lean, b.lean, share),
    bend: mix(a.bend, b.bend, share),
    twist: mix(a.twist, b.twist, share),
    nod: mix(a.nod, b.nod, share),
    thighs: pair(a.thighs, b.thighs),
    knees: pair(a.knees, b.knees),
    feet: pair(a.feet, b.feet),
    arms: pair(a.arms, b.arms),
    spread: pair(a.spread, b.spread),
    elbows: pair(a.elbows, b.elbows),
  };
}

function standing(time: number): Pose {
  const breath = sin(time * 1.7);
  return {
    lift: -0.004,
    lean: 0,
    bend: 0.02 + breath * 0.008,
    twist: sin(time * 0.43) * 0.03,
    nod: sin(time * 0.61) * 0.03,
    thighs: [0.03, -0.02],
    knees: [-0.05, -0.04],
    feet: [0.02, 0.06],
    arms: [0.02 + breath * 0.012, -0.02 + breath * 0.012],
    spread: [0.09, 0.09],
    elbows: [0.14, 0.18],
  };
}

/** `phase` grows by a whole turn in two steps. */
function walking(phase: number): Pose {
  const leg = (p: number) => ({
    thigh: 0.06 + 0.42 * sin(p),
    // The knee gives way a little under the weight, and bends to carry the foot forward.
    knee: -0.1 - 0.95 * max(0, cos(p + 0.25)) ** 2 - 0.08 * max(0, sin(p)) ** 2,
  });
  const [left, right] = [leg(phase), leg(phase + PI)];
  const foot = (p: number, { thigh, knee }: { thigh: number; knee: number }) =>
    -(thigh + knee) * 0.75 + 0.18 * sin(p) - 0.12;
  return {
    lift: -0.03 + 0.018 * cos(2 * phase + PI),
    lean: 0.03,
    bend: 0.03,
    twist: 0.1 * sin(phase),
    nod: -0.02,
    thighs: [left.thigh, right.thigh],
    knees: [left.knee, right.knee],
    feet: [foot(phase, left), foot(phase + PI, right)],
    arms: [-0.38 * sin(phase), 0.38 * sin(phase)],
    spread: [0.08, 0.08],
    elbows: [0.28 - 0.14 * sin(phase), 0.28 + 0.14 * sin(phase)],
  };
}

function running(phase: number): Pose {
  const leg = (p: number) => ({
    thigh: 0.28 + 0.78 * sin(p),
    knee: -0.28 - 1.55 * max(0, cos(p + 0.15)) ** 1.5 - 0.2 * max(0, sin(p)),
  });
  const [left, right] = [leg(phase), leg(phase + PI)];
  // Flat under the body, and hanging behind it.
  const foot = (p: number, { thigh, knee }: { thigh: number; knee: number }) =>
    min(0.15, -(thigh + knee) * 0.7) + 0.2 * sin(p) - 0.15;
  return {
    lift: -0.05 + 0.04 * cos(2 * phase + PI * 0.8),
    lean: 0.16,
    bend: 0.08,
    twist: 0.2 * sin(phase),
    nod: -0.14,
    thighs: [left.thigh, right.thigh],
    knees: [left.knee, right.knee],
    feet: [foot(phase, left), foot(phase + PI, right)],
    arms: [-0.1 - 0.75 * sin(phase), -0.1 + 0.75 * sin(phase)],
    spread: [0.14, 0.14],
    elbows: [1.5 - 0.25 * sin(phase), 1.5 + 0.25 * sin(phase)],
  };
}

/** Knees up while rising, and legs out for the landing. */
function flying(rise: number): Pose {
  const up = smooth(-3, 3, rise);
  return {
    lift: 0,
    lean: 0.08,
    bend: 0.08,
    twist: 0,
    nod: mix(0.15, -0.1, up),
    thighs: [mix(0.35, 0.95, up), mix(0.1, 0.25, up)],
    knees: [mix(-0.45, -1.3, up), mix(-0.4, -0.8, up)],
    feet: [0.1, -0.3],
    arms: [mix(0.3, -0.5, up), mix(0.3, 0.7, up)],
    spread: [mix(0.7, 0.3, up), mix(0.7, 0.3, up)],
    elbows: [0.7, 0.8],
  };
}

const SITTING: Pose = {
  lift: -0.42,
  lean: -0.2,
  bend: 0.1,
  twist: 0,
  nod: 0.1,
  thighs: [1.45, 1.4],
  knees: [-1.05, -0.95],
  feet: [-0.1, -0.15],
  arms: [0.75, 0.75],
  spread: [0.1, 0.1],
  elbows: [0.9, 0.9],
};

/** Turns of the legs for the distance walked. Longer steps when faster. */
export function phaseOf(metres: number, speed: number): number {
  return (metres / mix(...STRIDES, smooth(...RUN, speed))) * 2 * PI;
}

/** Lengths of a leg and a shoe, as in `BONES`, and how far the shoe reaches before and behind. */
const LEG = { hip: 0.91, thigh: 0.41, shin: 0.415, sole: 0.085, toe: 0.19, heel: 0.07 };

/** Height of the lower shoe above the ground. */
export function footing({ lift, thighs, knees, feet }: Pose): number {
  const heights = ([0, 1] as const).map((i) => {
    const shin = thighs[i] + knees[i];
    const shoe = shin + feet[i];
    const ankle = LEG.hip + lift - LEG.thigh * cos(thighs[i]) - LEG.shin * cos(shin);
    return ankle - LEG.sole * cos(shoe) + min(LEG.toe * sin(shoe), -LEG.heel * sin(shoe));
  });
  return min(...heights);
}

export function poseOf({ time, walked, speed, air, rise, sitting }: Motion): Pose {
  let pose = standing(time);
  const moving = smooth(0, STROLL, speed);
  if (moving > 0)
    pose = blend(pose, blend(walking(walked), running(walked), smooth(...RUN, speed)), moving);
  // One foot carries the body, except in the middle of a running step.
  const flight = smooth(...RUN, speed) * 0.05 * max(0, sin(2 * walked + 0.6));
  pose.lift += flight - footing(pose);
  if (air > 0) pose = blend(pose, flying(rise), air);
  if (sitting > 0) pose = blend(pose, SITTING, smooth(0, 1, sitting));
  return pose;
}
