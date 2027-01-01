const STEP_MS = 1000 / 60;

/** Turns uneven frame times into a whole number of 1/60 s simulation steps. */
export class FixedClock {
  #rest = 0;

  /** At most `maxSteps`: after a long pause the lost time is dropped, not caught up. */
  constructor(private readonly maxSteps = 5) {}

  advance(elapsedMs: number): number {
    this.#rest += Math.max(0, elapsedMs);
    // The small margin keeps a steady 60 Hz display at one step per frame.
    const due = Math.floor(this.#rest / STEP_MS + 1e-6);
    if (due > this.maxSteps) {
      this.#rest = 0;
      return this.maxSteps;
    }
    this.#rest = Math.max(0, this.#rest - due * STEP_MS);
    return due;
  }
}
