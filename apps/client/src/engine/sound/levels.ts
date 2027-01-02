import sounds from '@tosh/content/sounds.json';
import { CAR_LAYOUT } from '@tosh/sim-wasm';

const { engine, roll, skid, spray, wind, rain } = sounds;

/** What there is to hear of a car. */
export interface CarNoise {
  /** 0 when the engine stands still. */
  rpm: number;
  limit: number;
  /** From 0 to 1. */
  pedal: number;
  /** m/s. */
  speed: number;
  /** Slip of the wheels that touch a hard surface, where 1 is the best grip, and how many of the
   * four do so. */
  slip: number;
  hard: number;
  /** Wheels on grass, gravel and open ground. */
  loose: number;
}

export interface WeatherNoise {
  /** From 0 to 1: the rain itself, and the dust or snow that the wind carries. */
  rain: number;
  storm: number;
  /** From 0 to 1: water and snow on the ground. */
  wet: number;
  white: number;
}

/** How loud and how high every lasting sound is. */
export interface Levels {
  /** Turns of the crankshaft every two seconds: the whole working cycle of the engine. */
  cycle: number;
  engine: number;
  /** Hz. Nothing above it is heard. */
  brightness: number;
  intake: number;
  roll: number;
  rollHertz: number;
  loose: number;
  skid: number;
  spray: number;
  wind: number;
  windHertz: number;
  rain: number;
  roof: number;
}

const mix = (a: number, b: number, share: number) => a + (b - a) * share;
const share = (value: number) => Math.min(1, Math.max(0, value));

/** Reads a car as `readCars` gives it. `isHard` tells the surfaces that tyres squeal on. */
export function listenToCar(
  car: ArrayLike<number>,
  limit: number,
  isHard: (surface: number) => boolean,
): CarNoise {
  const at = (i: number) => car[i] ?? 0;
  const noise = { slip: 0, hard: 0, loose: 0 };
  for (let wheel = 0; wheel < 4; wheel++) {
    const first = CAR_LAYOUT.wheels + wheel * CAR_LAYOUT.perWheel;
    const surface = at(first + 4);
    if (surface < 0) continue;
    if (isHard(surface)) {
      noise.hard++;
      noise.slip = Math.max(noise.slip, at(first + 3));
    } else noise.loose++;
  }
  const { rpm, pedal, speed } = CAR_LAYOUT;
  return { ...noise, rpm: at(rpm), limit, pedal: at(pedal), speed: Math.abs(at(speed)) };
}

/** `car` is null for somebody on foot. */
export function levelsOf(car: CarNoise | null, air: WeatherNoise): Levels {
  const { rpm, limit, pedal, speed, slip, hard, loose } = car ?? SILENT_CAR;
  const runs = share(rpm / 400);
  const fast = share(rpm / limit);
  const load = share(pedal);
  const moving = (full: number) => share(speed / full);
  const white = share(air.white);
  const sliding = share((slip - skid.from_slip) / (skid.full_slip - skid.from_slip));
  return {
    cycle: Math.max(1, rpm / 120),
    engine: runs * mix(engine.idle, engine.full, share(0.55 * load + 0.45 * fast)),
    brightness: mix(engine.dull_hertz, engine.bright_hertz, share(0.6 * load + 0.4 * fast) ** 1.5),
    intake: runs * engine.intake * load * fast,
    roll: roll.volume * (hard / 4) * moving(roll.full_speed) * (1 - 0.6 * white),
    rollHertz: 180 + 14 * speed,
    loose: roll.loose_volume * (loose / 4) * moving(roll.full_speed / 2),
    // Rubber squeals on a dry road. On a wet one it hisses, and on snow it says nothing.
    skid:
      skid.volume * sliding * moving(skid.full_speed) * (1 - 0.8 * share(air.wet)) * (1 - white),
    spray: spray.volume * share(air.wet) * (hard / 4) * moving(spray.full_speed) * (1 - white),
    wind: wind.calm + wind.storm * share(air.storm) + wind.volume * moving(wind.full_speed) ** 2,
    windHertz: 260 + 9 * speed + 160 * share(air.storm),
    rain: rain.volume * share(air.rain),
    roof: car ? rain.roof * share(air.rain) : 0,
  };
}

const SILENT_CAR: CarNoise = { rpm: 0, limit: 1, pedal: 0, speed: 0, slip: 0, hard: 0, loose: 0 };

/** Loudness of a blow, from 0 to 1, by the damage that it did. */
export function crashOf(before: number, after: number): number {
  const hurt = share((after - before) / sounds.crash_damage);
  return hurt > 0 ? mix(0.15, 1, hurt) : 0;
}
