export interface FrameTimes {
  fps: number;
  /** Average time between frames. */
  frameMs: number;
  /** Average time our code ran per frame. */
  cpuMs: number;
}

/** Averages frame times over a window, so the numbers can be read. */
export class FrameMeter {
  #frames = 0;
  #elapsed = 0;
  #cpu = 0;

  constructor(private readonly windowMs = 500) {}

  /** Returns averages when a window is complete, otherwise null. */
  add(elapsedMs: number, cpuMs: number): FrameTimes | null {
    this.#frames += 1;
    this.#elapsed += elapsedMs;
    this.#cpu += cpuMs;
    if (this.#elapsed < this.windowMs) return null;
    const frameMs = this.#elapsed / this.#frames;
    const times = { fps: 1000 / frameMs, frameMs, cpuMs: this.#cpu / this.#frames };
    this.#frames = this.#elapsed = this.#cpu = 0;
    return times;
  }
}
