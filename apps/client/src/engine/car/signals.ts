import driving from '@tosh/content/driving.json';

export type Side = 'left' | 'right';

const { signals } = driving;
const DEGREES = 180 / Math.PI;
/** m/s. A car that waits in the middle of a turn has not finished it. */
const MOVING = 1;

/** The switches for the lights and the indicators of a car. */
export class Signals {
  turn: Side | null = null;
  hazard = false;
  /** What the driver chose, until dusk or dawn makes another choice. */
  #chosen: boolean | null = null;
  #needed = false;
  #time = 0;
  #yaw = 0;
  /** Degrees that the car has turned to the side of its indicator. */
  #turned = 0;
  #straight = 0;

  /** True while it is so dark or foggy that a driver switches the lights on. */
  set needed(needed: boolean) {
    if (needed !== this.#needed) this.#chosen = null;
    this.#needed = needed;
  }

  get lights(): boolean {
    return this.#chosen ?? this.#needed;
  }

  switchLights(): void {
    this.#chosen = !this.lights;
  }

  /** The same side again switches it off. */
  indicate(side: Side): void {
    this.turn = this.turn === side ? null : side;
    this.#turned = this.#straight = 0;
    if (!this.hazard) this.#time = 0;
  }

  warn(): void {
    this.hazard = !this.hazard;
    this.#time = 0;
  }

  /** For a car that is put somewhere else. The lights stay as they are. */
  clear(): void {
    this.turn = null;
    this.hazard = false;
  }

  /** Whether the lamps of this side burn at this moment. */
  lit(side: Side): boolean {
    const on = this.#time % signals.blink_seconds < signals.blink_seconds / 2;
    return on && (this.hazard || this.turn === side);
  }

  /** Once a frame. `yaw` grows to the left, and `speed` is in m/s. */
  advance(seconds: number, yaw: number, speed: number): void {
    this.#time += seconds;
    const change = Math.atan2(Math.sin(yaw - this.#yaw), Math.cos(yaw - this.#yaw)) * DEGREES;
    this.#yaw = yaw;
    if (!this.turn || seconds <= 0 || Math.abs(speed) < MOVING) return;
    this.#turned += this.turn === 'left' ? change : -change;
    const straight = Math.abs(change) < signals.straight_degrees * seconds;
    this.#straight = straight ? this.#straight + seconds : 0;
    if (this.#turned > signals.cancel_degrees && this.#straight > signals.cancel_seconds)
      this.turn = null;
  }
}
