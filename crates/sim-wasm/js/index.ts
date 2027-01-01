import init, { WasmWorld, type InitInput } from '../pkg/sim_wasm.js';

/** x, y, z, then the rotation quaternion x, y, z, w. Same as `FLOATS_PER_BODY` in Rust. */
export const FLOATS_PER_BODY = 7;

export type Push = readonly [x: number, y: number, z: number];

const NO_PUSH: Push = [0, 0, 0];

/** The Rust simulation running in WASM. Call `dispose` when done: WASM memory is not
 * freed by the garbage collector in time. */
export class Simulation {
  readonly #memory: WebAssembly.Memory;
  readonly #world: WasmWorld;
  #view = new Float32Array(0);

  private constructor(memory: WebAssembly.Memory, world: WasmWorld) {
    this.#memory = memory;
    this.#world = world;
  }

  /** `source` is only needed outside the browser, for example in tests. */
  static async create(seed: number, bodies: number, source?: InitInput): Promise<Simulation> {
    const { memory } = await init(source === undefined ? undefined : { module_or_path: source });
    return new Simulation(memory, new WasmWorld(seed, bodies));
  }

  /** Advances by exactly 1/60 s. `push` is a velocity change in m/s. */
  step(push: Push = NO_PUSH): void {
    this.#world.step(push[0], push[1], push[2]);
  }

  /**
   * Transforms of all bodies, `FLOATS_PER_BODY` numbers each. This is a window into WASM
   * memory, not a copy: read it at once and do not keep it after the next call.
   */
  readTransforms(): Float32Array {
    const address = this.#world.read_transforms();
    const length = this.#world.transforms_len();
    const { buffer } = this.#memory;
    // Growing WASM memory replaces its buffer, which would leave the old window empty.
    if (
      this.#view.buffer !== buffer ||
      this.#view.byteOffset !== address ||
      this.#view.length !== length
    ) {
      this.#view = new Float32Array(buffer, address, length);
    }
    return this.#view;
  }

  stateHash(): bigint {
    return this.#world.state_hash();
  }

  dispose(): void {
    this.#world.free();
  }
}
