import type { Stats } from './engine';

export interface FrameSample {
  elapsedMs: number;
  cpuMs: number;
  simMs: number;
}

export interface BenchResult {
  frames: number;
  frameMs: { median: number; p95: number };
  cpuMs: { median: number; p95: number };
  /** Simulation time per frame, over the frames that ran at least one step. */
  simMs: { median: number; p95: number };
}

declare global {
  interface Window {
    /** Set by `?scene=bench&measure=<seconds>` and read by bench/run.mjs. */
    benchResult?: BenchResult & Pick<Stats, 'backend' | 'drawCalls' | 'triangles' | 'textureBytes'>;
  }
}

export function summarise(values: readonly number[]): { median: number; p95: number } {
  const sorted = values.toSorted((a, b) => a - b);
  const at = (share: number) => sorted[Math.floor((sorted.length - 1) * share)] ?? 0;
  return { median: at(0.5), p95: at(0.95) };
}

/** Skips the start, where shaders compile, then records every frame for a fixed time. */
export class BenchRecorder {
  readonly #samples: FrameSample[] = [];
  #time = 0;
  #done = false;

  constructor(
    private readonly measureMs: number,
    private readonly warmUpMs = 3000,
  ) {}

  /** Returns the result once, when the measuring time is over. */
  add(sample: FrameSample): BenchResult | null {
    if (this.#done) return null;
    this.#time += sample.elapsedMs;
    if (this.#time < this.warmUpMs) return null;
    this.#samples.push(sample);
    if (this.#time < this.warmUpMs + this.measureMs) return null;
    this.#done = true;
    return {
      frames: this.#samples.length,
      frameMs: summarise(this.#samples.map((s) => s.elapsedMs)),
      cpuMs: summarise(this.#samples.map((s) => s.cpuMs)),
      simMs: summarise(this.#samples.map((s) => s.simMs).filter((ms) => ms > 0)),
    };
  }
}
