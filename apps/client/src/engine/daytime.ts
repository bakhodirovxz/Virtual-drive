import { Color } from 'three/webgpu';

export const DAYTIMES = ['day', 'dusk', 'night'] as const;
export type Daytime = (typeof DAYTIMES)[number];
/** What the player chooses: a clock that runs, or one time of day that stays. */
export const TIME_CHOICES = ['running', ...DAYTIMES] as const;
export type TimeChoice = (typeof TIME_CHOICES)[number];
/** What the clock shows when the time stands still. */
export const HOURS: Record<Daytime, number> = { day: 15, dusk: 19, night: 23 };

/** Yangiyoʻl, and its time zone in hours. */
const LATITUDE = (41.11 * Math.PI) / 180;
const LONGITUDE = 69.06;
const ZONE = 5;
/** 20 May: the trees are green, and the sky often has clouds. */
const DAY_OF_YEAR = 140;

/** Where the sun stands on the clock of the town: east, up and south, as in the game. */
export function sunAt(hour: number, day = DAY_OF_YEAR): [x: number, y: number, z: number] {
  // The short formulas of NOAA. They are right to a fraction of a degree.
  const g = ((2 * Math.PI) / 365) * (day - 1 + (hour - 12) / 24);
  const late =
    229.18 *
    (0.000075 +
      0.001868 * Math.cos(g) -
      0.032077 * Math.sin(g) -
      0.014615 * Math.cos(2 * g) -
      0.040849 * Math.sin(2 * g));
  const tilt =
    0.006918 -
    0.399912 * Math.cos(g) +
    0.070257 * Math.sin(g) -
    0.006758 * Math.cos(2 * g) +
    0.000907 * Math.sin(2 * g);
  const minutes = hour * 60 + late + 4 * LONGITUDE - 60 * ZONE;
  const turned = ((minutes / 4 - 180) * Math.PI) / 180;
  const north =
    Math.cos(LATITUDE) * Math.sin(tilt) - Math.sin(LATITUDE) * Math.cos(tilt) * Math.cos(turned);
  return [
    -Math.cos(tilt) * Math.sin(turned),
    Math.sin(LATITUDE) * Math.sin(tilt) + Math.cos(LATITUDE) * Math.cos(tilt) * Math.cos(turned),
    -north,
  ];
}

export interface Look {
  /** Towards the sun, or the moon at night. */
  towards: readonly [x: number, y: number, z: number];
  light: number;
  brightness: number;
  zenith: number;
  horizon: number;
  /** Around the sun, and along the horizon below it. */
  glow: number;
  glowing: number;
  cloudLit: number;
  cloudShade: number;
  /** The sun itself, as bright as this. */
  disk: number;
  stars: number;
  /** Houses, trees and asphalt as the sky light shows them. */
  ground: number;
  exposure: number;
  /** How bright street lamps and headlights are, from 0 to 1. */
  lamps: number;
  /** Share of the windows with a light behind them. */
  windows: number;
}

export const LOOKS: Record<Daytime, Look> = {
  day: {
    towards: sunAt(15),
    light: 0xfff1dc,
    brightness: 3.4,
    zenith: 0x2f69ad,
    horizon: 0xafc8dc,
    glow: 0xfff0d2,
    glowing: 0.5,
    cloudLit: 0xffffff,
    cloudShade: 0x9eafc2,
    disk: 20,
    stars: 0,
    ground: 0x8f8a7e,
    exposure: 0.92,
    lamps: 0,
    windows: 0,
  },
  dusk: {
    towards: sunAt(19),
    light: 0xffa465,
    brightness: 2.4,
    zenith: 0x4a628f,
    horizon: 0xb79a96,
    glow: 0xff8a3d,
    glowing: 1,
    cloudLit: 0xffb184,
    cloudShade: 0x6d6585,
    disk: 12,
    stars: 0,
    ground: 0x5d5250,
    exposure: 1.1,
    lamps: 0.7,
    windows: 0.3,
  },
  night: {
    // No real moon stands so high every night, but a dark town needs one.
    towards: [-0.5, 0.7, 0.51],
    light: 0x9db6e6,
    brightness: 0.55,
    zenith: 0x10192b,
    horizon: 0x2b3648,
    glow: 0x6f83a8,
    glowing: 0.12,
    cloudLit: 0x3a465c,
    cloudShade: 0x1a2232,
    disk: 1.2,
    stars: 1,
    ground: 0x15171c,
    exposure: 1.6,
    lamps: 1,
    windows: 0.42,
  },
};

/** The sun is gone, and the sky still glows where it went down. */
const TWILIGHT: Look = {
  ...LOOKS.dusk,
  brightness: 0,
  zenith: 0x27365a,
  horizon: 0x7d6571,
  glow: 0xff7a3d,
  glowing: 0.6,
  cloudLit: 0x8a6474,
  cloudShade: 0x3c3a52,
  disk: 0,
  stars: 0.2,
  ground: 0x332f36,
  exposure: 1.35,
  lamps: 1,
  windows: LOOKS.night.windows,
};
/** The moment in which the light changes from the sun to the moon. Neither of them shines. */
const DARKEST: Look = { ...LOOKS.night, brightness: 0, glowing: 0, disk: 0 };
/** Degrees of the sun above the horizon, and how the town looks then. */
const HEIGHTS: readonly (readonly [degrees: number, look: Look])[] = [
  [-14, LOOKS.night],
  [-9, DARKEST],
  [-3, TWILIGHT],
  [5, LOOKS.dusk],
  [20, LOOKS.day],
];
const SUN_GONE = -9;
/** Street lamps begin to burn at the first of these heights, and burn fully at the second. */
const LAMPS = [7, 3] as const;
const COLOURS = ['light', 'zenith', 'horizon', 'glow', 'cloudLit', 'cloudShade', 'ground'] as const;
/** Share of the lit windows that are still lit at each hour: people sleep. */
const AWAKE: readonly (readonly [hour: number, share: number])[] = [
  [0, 0.45],
  [2, 0.15],
  [5, 0.2],
  [7, 1],
  [22, 1],
  [24, 0.45],
];

/** Finds the two entries around `at`, and how far it is from the first to the second. */
function between<T>(list: readonly (readonly [number, T])[], at: number): [T, T, number] {
  const last = list.length - 1;
  const after = list.findIndex(([place]) => place > at);
  const i = after < 0 ? last : Math.max(1, after);
  const [[low, from], [high, to]] = [list[i - 1], list[i]] as [
    readonly [number, T],
    readonly [number, T],
  ];
  return [from, to, Math.min(1, Math.max(0, (at - low) / (high - low)))];
}

const first = new Color();
const second = new Color();

/** The look of the town at any hour of this day of the year. */
export function lookAt(hour: number, day: number): Look {
  const sun = sunAt(hour, day);
  const height = (Math.asin(sun[1]) * 180) / Math.PI;
  const [from, to, share] = between(HEIGHTS, height);
  const look = { ...from };
  for (const key of Object.keys(from) as (keyof Look)[]) {
    if (key === 'towards') continue;
    look[key] = from[key] + (to[key] - from[key]) * share;
  }
  for (const key of COLOURS)
    look[key] = first.set(from[key]).lerp(second.set(to[key]), share).getHex();
  // Shadows of a sun on the horizon would be endless.
  const [x, y, z] = [sun[0], Math.max(sun[1], 0.06), sun[2]];
  const length = Math.hypot(x, y, z);
  look.towards = height > SUN_GONE ? [x / length, y / length, z / length] : LOOKS.night.towards;
  look.lamps = Math.min(1, Math.max(0, (LAMPS[0] - height) / (LAMPS[0] - LAMPS[1])));
  const [less, more, part] = between(AWAKE, hour);
  look.windows *= less + (more - less) * part;
  return look;
}
