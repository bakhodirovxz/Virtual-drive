export const DAYTIMES = ['day', 'dusk', 'night'] as const;
export type Daytime = (typeof DAYTIMES)[number];

/** Yangiyoʻl, and its time zone in hours. */
const LATITUDE = (41.11 * Math.PI) / 180;
const LONGITUDE = 69.06;
const ZONE = 5;
/** 20 May: the trees are green, and the sky often has clouds. */
const DAY_OF_YEAR = 140;

/** Where the sun stands on the clock of the town: east, up and south, as in the game. */
export function sunAt(hour: number): [x: number, y: number, z: number] {
  // The short formulas of NOAA. They are right to a fraction of a degree.
  const g = ((2 * Math.PI) / 365) * (DAY_OF_YEAR - 1 + (hour - 12) / 24);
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
