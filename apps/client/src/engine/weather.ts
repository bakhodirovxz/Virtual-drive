import type { Weather as Ground } from '@tosh/sim-wasm';
import { Color } from 'three/webgpu';
import { renderGroup, uniform } from 'three/tsl';
import type { Look } from './daytime';
import type { Season } from './season';

export const WEATHERS = ['clear', 'cloudy', 'fog', 'dust', 'rain', 'snow'] as const;
export type WeatherName = (typeof WEATHERS)[number];
/** What the player chooses: one kind of weather, or one after the other. */
export const WEATHER_CHOICES = ['changing', ...WEATHERS] as const;
export type WeatherChoice = (typeof WEATHER_CHOICES)[number];

/** The weather as numbers, so that one kind can turn slowly into another. */
export interface Air {
  /** Share of the sky that clouds cover, beyond the few of a clear day. */
  clouds: number;
  /** Share of the sunlight that comes through. */
  sun: number;
  /** How much the sky turns into one even colour. */
  veil: number;
  /** Of the veil: 0 is grey, and 1 is the yellow of dust. */
  dust: number;
  /** Fog for each metre. */
  haze: number;
  rain: number;
  snow: number;
}

export const AIRS: Record<WeatherName, Air> = {
  clear: { clouds: 0, sun: 1, veil: 0, dust: 0, haze: 0.00032, rain: 0, snow: 0 },
  cloudy: { clouds: 0.8, sun: 0.35, veil: 0.35, dust: 0, haze: 0.0006, rain: 0, snow: 0 },
  fog: { clouds: 1, sun: 0.12, veil: 1, dust: 0, haze: 0.011, rain: 0, snow: 0 },
  dust: { clouds: 0.3, sun: 0.4, veil: 0.9, dust: 1, haze: 0.0045, rain: 0, snow: 0 },
  rain: { clouds: 1, sun: 0.14, veil: 0.6, dust: 0, haze: 0.0022, rain: 1, snow: 0 },
  snow: { clouds: 1, sun: 0.2, veil: 0.8, dust: 0, haze: 0.0045, rain: 0, snow: 1 },
};

/** Fog for each metre, and how wet and how white the ground is, for all materials. */
export const haze = uniform(AIRS.clear.haze).setGroup(renderGroup);
export const wetness = uniform(0).setGroup(renderGroup);
export const whiteness = uniform(0).setGroup(renderGroup);

/** Seconds in which one kind of weather turns into the next. */
const TURN = 25;
/** Seconds until a road is soaked or white, and until the sun has dried or cleared it. */
const SOAK = 20;
const DRY = 90;
/** From this much water or snow on, tyres feel it. */
const SLIPPERY = 0.45;
/** Seconds that changing weather stays as it is: the shortest and the longest time. */
const STAYS = [120, 300] as const;
/** What may follow, so that no rain falls out of a blue sky. */
const NEXT: Record<WeatherName, readonly WeatherName[]> = {
  clear: ['cloudy', 'cloudy', 'dust', 'fog'],
  cloudy: ['clear', 'rain', 'rain', 'snow'],
  fog: ['clear', 'cloudy'],
  dust: ['clear', 'cloudy'],
  rain: ['cloudy', 'clear'],
  snow: ['cloudy', 'clear'],
};

/** What never comes in a season. Snow in July can still be chosen. */
const NEVER: Record<Season, readonly WeatherName[]> = {
  spring: ['snow', 'fog'],
  summer: ['snow', 'fog'],
  autumn: ['snow', 'dust'],
  winter: ['dust'],
};

const towards = (from: number, to: number, step: number) =>
  from < to ? Math.min(to, from + step) : Math.max(to, from - step);

/** Keeps the weather, and what it leaves on the ground. */
export class WeatherClock {
  readonly air: Air = { ...AIRS.clear };
  wet = 0;
  white = 0;
  season: Season = 'summer';
  #name: WeatherName = 'clear';
  #changing = false;
  #left = 0;
  #from: Air = { ...AIRS.clear };
  #turned = 1;

  /** `chance` gives numbers from 0 up to 1. */
  constructor(private readonly chance: () => number = Math.random) {}

  get name(): WeatherName {
    return this.#name;
  }

  /** True while the sky looks different from one moment to the next. */
  get turning(): boolean {
    return this.#turned < 1;
  }

  /** What tyres roll on. */
  get ground(): Ground {
    if (this.white >= SLIPPERY) return 'snow';
    return this.wet >= SLIPPERY ? 'wet' : 'dry';
  }

  /** A chosen kind of weather is there at once, with the ground that belongs to it. */
  choose(choice: WeatherChoice): void {
    this.#changing = choice === 'changing';
    if (choice === 'changing') {
      this.#left = this.#stay();
      return;
    }
    this.#name = choice;
    this.#turned = 1;
    Object.assign(this.air, AIRS[choice]);
    this.wet = this.air.rain;
    this.white = this.air.snow;
  }

  advance(seconds: number): void {
    if (this.#changing && (this.#left -= seconds) <= 0) {
      const never = NEVER[this.season];
      const after = NEXT[this.#name].filter((name) => !never.includes(name));
      this.#name = after[Math.floor(this.chance() * after.length)] ?? 'clear';
      this.#from = { ...this.air };
      this.#turned = 0;
      this.#left = TURN + this.#stay();
    }
    if (this.#turned < 1) {
      this.#turned = Math.min(1, this.#turned + seconds / TURN);
      const share = this.#turned ** 2 * (3 - 2 * this.#turned);
      const to = AIRS[this.#name];
      for (const key of Object.keys(to) as (keyof Air)[])
        this.air[key] = this.#from[key] + (to[key] - this.#from[key]) * share;
    }
    const { rain, snow } = this.air;
    const settle = (now: number, falls: number) =>
      towards(now, falls, seconds / (falls > now ? SOAK : DRY));
    this.white = settle(this.white, snow);
    // Snow that melts leaves water.
    this.wet = settle(this.wet, Math.max(rain, this.white > snow ? 1 : 0));
  }

  #stay(): number {
    return STAYS[0] + this.chance() * (STAYS[1] - STAYS[0]);
  }
}

const GREY = new Color(0.62, 0.66, 0.7);
const DUST = new Color(0.72, 0.52, 0.3);
const even = new Color();
const mixed = new Color();

const brightness = ({ r, g, b }: Color) => 0.3 * r + 0.55 * g + 0.15 * b;

/** The look of a time of day in this weather. */
export function lookIn(look: Look, air: Air): Look {
  // The veil is as bright as the horizon at that hour.
  const bright = brightness(mixed.set(look.horizon)) * (1 - 0.12 * air.rain);
  even.copy(GREY).lerp(DUST, air.dust);
  even.multiplyScalar(bright / brightness(even));
  const veiled = (colour: number, share = air.veil) => mixed.set(colour).lerp(even, share).getHex();
  return {
    ...look,
    brightness: look.brightness * air.sun,
    light: veiled(look.light, air.veil * 0.6),
    zenith: veiled(look.zenith, air.veil * 0.92),
    horizon: veiled(look.horizon),
    glowing: look.glowing * air.sun * (1 - 0.7 * air.veil),
    cloudLit: veiled(look.cloudLit, Math.max(air.veil, air.clouds * 0.7)),
    cloudShade: veiled(look.cloudShade, air.veil),
    disk: look.disk * Math.max(0, 1 - Math.max(air.veil, air.clouds) * 1.2),
    stars: look.stars * Math.max(0, 1 - Math.max(air.veil, air.clouds) * 1.2),
  };
}
