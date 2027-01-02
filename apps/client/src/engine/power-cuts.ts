import life from '@tosh/content/life.json';
import type { Season } from './season';

const { every_minutes: EVERY, last_minutes: LAST, radius: RADIUS, seasons } = life.power_cuts;
/** Light goes and comes back with a flicker: on for the odd numbers of these seconds. */
const FLICKER = [0.07, 0.16, 0.22, 0.5, 0.56] as const;
/** The dark quarter begins at most this share of its radius away from the player. */
const BESIDE = 0.5;

/** When the light goes out in a quarter of the town, and where. */
export class PowerCuts {
  x = 0;
  z = 0;
  readonly radius = RADIUS;
  #out = false;
  /** Seconds since the last change, and until the next one. */
  #since = 60;
  #left: number;
  #forced = false;

  /** `chance` gives numbers from 0 up to 1. */
  constructor(private readonly chance: () => number = Math.random) {
    this.#left = this.#between(EVERY);
  }

  /** 1 while there is no light in the quarter, and 0 while there is. */
  get dark(): number {
    const switched = FLICKER.filter((at) => at < this.#since).length;
    // After the last flicker, an even number of changes has to lead to the final state.
    const settled = switched === FLICKER.length || switched % 2 === 0;
    return Number(this.#out === settled);
  }

  /** For tests and pictures: dark here, from now on. */
  force(x: number, z: number): void {
    Object.assign(this, { x, z });
    this.#forced = this.#out = true;
  }

  /** `x` and `z` are the place of the player. */
  advance(seconds: number, season: Season, x: number, z: number): void {
    this.#since += seconds;
    if (this.#forced) return;
    if (!this.#out && !seasons.includes(season)) return;
    this.#left -= seconds;
    if (this.#left > 0) return;
    this.#out = !this.#out;
    this.#since = 0;
    this.#left = this.#between(this.#out ? LAST : EVERY);
    if (!this.#out) return;
    const [turn, far] = [this.chance() * 2 * Math.PI, this.chance() * RADIUS * BESIDE];
    this.x = x + Math.cos(turn) * far;
    this.z = z + Math.sin(turn) * far;
  }

  #between([least = 1, most = 1]: readonly number[]): number {
    return 60 * (least + this.chance() * (most - least));
  }
}
