import sounds from '@tosh/content/sounds.json';
import { CAR_LAYOUT } from '@tosh/sim-wasm';
import { crashOf, levelsOf, listenToCar, type WeatherNoise } from './levels';
import type { Burst } from './sound-board';
import type { Sounds } from './sounds';

const STEPS: Partial<Record<string, Burst>> = sounds.steps as Record<
  keyof typeof sounds.steps,
  Burst
>;
/** m/s of somebody whose steps are as loud as they get. */
const RUNNING = 5;
/** From this much water or snow on, a step sounds of it. */
const COVERED = 0.5;

/** What happens in this frame. */
export interface Scene {
  /** The car as `readCars` gives it, or null while there is none. */
  car: ArrayLike<number> | null;
  limit: number;
  /** The player sits in it. */
  riding: boolean;
  /** An indicator lamp burns. */
  lit: boolean;
  horn: boolean;
  /** Steps and landings so far, and how fast they go. */
  steps: number;
  landings: number;
  walking: number;
  /** What is below their feet, as a name in surfaces.json. */
  ground: () => string | undefined;
  air: WeatherNoise;
}

/** Turns what happens in the game into sounds. */
export class Hearing {
  #lit = false;
  #damage = 0;
  #steps = 0;
  #landings = 0;
  readonly #hard: readonly boolean[];

  /** `surfaces` are the names in the order of the simulation. */
  constructor(
    private readonly sounds: Pick<Sounds, 'update' | 'play'>,
    surfaces: readonly string[],
  ) {
    this.#hard = surfaces.map((name) => STEPS[name] === 'hard');
  }

  update(scene: Scene): void {
    const { car, limit, riding, lit, steps, landings, air } = scene;
    const heard = riding && car ? car : null;
    this.sounds.update(() => {
      const noise = heard && listenToCar(heard, limit, (i) => this.#hard[i] ?? false);
      return levelsOf(noise, air);
    }, scene.horn && riding);

    if (lit !== this.#lit && riding) this.sounds.play(lit ? 'tick' : 'tock');
    this.#lit = lit;
    const damage = car?.[CAR_LAYOUT.damage] ?? 0;
    if (damage > this.#damage) this.sounds.play('crash', crashOf(this.#damage, damage));
    this.#damage = damage;

    if (riding) {
      this.#steps = steps;
      this.#landings = landings;
      return;
    }
    if (steps !== this.#steps)
      this.#step(scene, 0.35 + 0.65 * Math.min(1, scene.walking / RUNNING));
    if (landings !== this.#landings) this.#step(scene, 1);
    this.#steps = steps;
    this.#landings = landings;
  }

  #step({ ground, air }: Scene, loud: number): void {
    const kind = STEPS[ground() ?? ''] ?? 'hard';
    if (air.white > COVERED) this.sounds.play('snow', loud);
    else {
      this.sounds.play(kind, loud);
      if (air.wet > COVERED) this.sounds.play('puddle', loud);
    }
  }
}
