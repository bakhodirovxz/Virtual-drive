import type { Controls } from '@tosh/sim-wasm';
import driving from '@tosh/content/driving.json';

export type Device = keyof typeof driving.steering;

/** What the player holds right now, before any smoothing. */
export interface Held {
  /** -1 is left, 1 is right. */
  steer: number;
  throttle: number;
  brake: number;
  handbrake: number;
  device: Device;
}

/** The two numbers of a car that decide how far its wheels should turn at speed. */
export interface Turning {
  wheelbase: number;
  /** Degrees of the front wheels when turned fully. */
  angle: number;
}

const RADIANS = Math.PI / 180;

function towards(from: number, to: number, most: number): number {
  return from + Math.min(most, Math.max(-most, to - from));
}

/** Share of the full steering that is useful at this speed: all of it in a yard, and only a few
 * degrees on a fast road, where more would just make the tyres slide. */
export function usefulSteering(speed: number, car: Turning, device: Device): number {
  const { side_force, spare_degrees } = driving.steering[device];
  const bend = (car.wheelbase * side_force) / Math.max(1, speed * speed);
  const angle = Math.atan(bend) + spare_degrees * RADIANS;
  return Math.min(1, Math.tan(Math.min(angle, 1.2)) / Math.tan(car.angle * RADIANS));
}

/** Turns keys and sticks into steady movements of the steering wheel and the pedals. */
export class DriverHands {
  #steer = 0;
  #throttle = 0;
  #brake = 0;

  update(held: Held, speed: number, car: Turning, seconds: number): Controls {
    const rules = driving.steering[held.device];
    const bent = Math.sign(held.steer) * Math.abs(held.steer) ** rules.curve;
    const wish = bent * usefulSteering(speed, car, held.device);
    const back = Math.abs(wish) < Math.abs(this.#steer) || wish * this.#steer < 0;
    const time = back ? rules.return_seconds : rules.turn_seconds;
    this.#steer = towards(this.#steer, wish, seconds / time);

    const pedal = (now: number, to: number) => {
      // A trigger of a gamepad moves by itself, only keys jump.
      if (held.device === 'gamepad') return to;
      const { press_seconds, release_seconds } = driving.pedals;
      return towards(now, to, seconds / (to > now ? press_seconds : release_seconds));
    };
    this.#throttle = pedal(this.#throttle, held.throttle);
    this.#brake = pedal(this.#brake, held.brake);
    return {
      steer: this.#steer,
      throttle: this.#throttle,
      brake: this.#brake,
      handbrake: held.handbrake,
      abs: true,
      stability: true,
    };
  }
}
