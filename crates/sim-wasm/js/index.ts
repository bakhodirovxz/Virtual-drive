import init, { WasmWorld, type InitInput } from '../pkg/sim_wasm.js';

/** x, y, z, then the rotation quaternion x, y, z, w. Same as `FLOATS_PER_BODY` in Rust. */
export const FLOATS_PER_BODY = 7;

/** Same as `FLOATS_PER_CAR` in Rust, where the order is written down. */
export const FLOATS_PER_CAR = 33;
/** Where the numbers of a wheel begin, how many it has, and where the rest begins. */
export const CAR_LAYOUT = {
  wheels: 7,
  perWheel: 5,
  speed: 27,
  rpm: 28,
  gear: 29,
  pedal: 30,
  fuel: 31,
  damage: 32,
} as const;

/** Same as `FLOATS_PER_WALKER` in Rust, where the order is written down. */
export const FLOATS_PER_WALKER = 10;
export const WALKER_LAYOUT = { yaw: 3, velocity: 4, grounded: 7, car: 8, near: 9 } as const;

export type Push = readonly [x: number, y: number, z: number];
export type Point = readonly [x: number, y: number, z: number];

/** One entry of `packages/content/surfaces.json`. */
export interface Surface {
  friction: number;
  grip: { dry: number; wet: number; snow: number };
  rolling: number;
}

/** `steer` goes from -1 (left) to 1 (right), the others from 0 to 1. */
export interface Controls {
  steer: number;
  throttle: number;
  brake: number;
  handbrake: number;
  abs: boolean;
  stability: boolean;
}

const WEATHERS = ['dry', 'wet', 'snow'] as const;
export type Weather = (typeof WEATHERS)[number];

/** Numbers in WASM memory. */
type Floats = Float32Array<ArrayBuffer>;

const NO_PUSH: Push = [0, 0, 0];

/** Where somebody walks: east and south, together at most 1 long. */
export interface Stride {
  east: number;
  south: number;
  run: boolean;
  /** Jumps once each time it becomes true. */
  jump: boolean;
}

/** Rust asks a parsed file for single numbers, by paths such as `engine.idle`. */
function numbersOf(file: object): { number(path: string): number | undefined } {
  return {
    number(path) {
      let value: unknown = file;
      for (const key of path.split('.')) {
        if (typeof value !== 'object' || value === null) return undefined;
        value = (value as Record<string, unknown>)[key];
      }
      return typeof value === 'number' ? value : undefined;
    },
  };
}

/** The Rust simulation running in WASM. Call `dispose` when done: WASM memory is not
 * freed by the garbage collector in time. */
export class Simulation {
  readonly #memory: WebAssembly.Memory;
  readonly #world: WasmWorld;
  #bodies: Floats = new Float32Array(0);
  #cars: Floats = new Float32Array(0);
  #walkers: Floats = new Float32Array(0);

  private constructor(memory: WebAssembly.Memory, world: WasmWorld) {
    this.#memory = memory;
    this.#world = world;
  }

  /** `source` is only needed outside the browser, for example in tests. */
  static async create(seed: number, bodies: number, source?: InitInput): Promise<Simulation> {
    const { memory } = await init(source === undefined ? undefined : { module_or_path: source });
    return new Simulation(memory, new WasmWorld(seed, bodies));
  }

  /** A world whose ground arrives later with `addTile`. `surfaces` follows the list in
   * the map's manifest, with one more at the end for the open ground. */
  static async createWithMap(
    seed: number,
    bodies: number,
    tileSize: number,
    surfaces: readonly Surface[],
    source?: InitInput,
  ): Promise<Simulation> {
    const { memory } = await init(source === undefined ? undefined : { module_or_path: source });
    const numbers = surfaces.flatMap(({ friction, grip, rolling }) => [
      friction,
      ...WEATHERS.map((weather) => grip[weather]),
      rolling,
    ]);
    const world = WasmWorld.with_map(seed, bodies, tileSize, Float32Array.from(numbers));
    return new Simulation(memory, world);
  }

  /** Hands over a `collision.bin`. Throws when it is broken. `buildTiles` does the work. */
  queueTile(column: number, row: number, origin: Point, file: Uint8Array): void {
    this.#world.queue_tile(column, row, ...origin, file);
  }

  /** Builds queued tiles until `milliseconds` have passed. A tile appears all at once. */
  buildTiles(milliseconds: number): void {
    const end = performance.now() + milliseconds;
    while (this.#world.build_queued() && performance.now() < end);
  }

  hasTile(column: number, row: number): boolean {
    return this.#world.has_tile(column, row);
  }

  removeTile(column: number, row: number): void {
    this.#world.remove_tile(column, row);
  }

  /** Height of the first solid thing below a point, after at least one step. */
  heightBelow(point: Point): number | undefined {
    return this.#world.height_below(...point);
  }

  /** What it is made of, as its place in the list of surfaces. */
  surfaceBelow(point: Point): number | undefined {
    return this.#world.surface_below(...point);
  }

  /** Share of the straight way between two points that no wall and no ground blocks. */
  clearWay(from: Point, to: Point): number {
    return this.#world.clear_way(...from, ...to);
  }

  /** Stacks every box above a point. */
  placeBoxes(point: Point): void {
    this.#world.place_boxes(...point);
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
    return (this.#bodies = this.#window(this.#bodies, address, this.#world.transforms_len()));
  }

  /** All cars in the order in which they came, `FLOATS_PER_CAR` numbers each. Also a window. */
  readCars(): Float32Array {
    const address = this.#world.read_cars();
    return (this.#cars = this.#window(this.#cars, address, this.#world.cars_len()));
  }

  #window(old: Floats, address: number, length: number): Floats {
    const buffer = this.#memory.buffer as ArrayBuffer;
    // Growing WASM memory replaces its buffer, which would leave the old window empty.
    const fits = old.buffer === buffer && old.byteOffset === address && old.length === length;
    return fits ? old : new Float32Array(buffer, address, length);
  }

  /** Puts a parked car on the ground. `car` is a file of `packages/content/cars`. With `yaw` 0
   * it looks north, and a growing `yaw`, in radians, turns it to the left. */
  addCar(car: object, at: Point, yaw: number): number {
    return this.#world.add_car(numbersOf(car), ...at, yaw);
  }

  /** Changes the numbers of a car while it stands or drives. */
  setCarSpec(id: number, car: object): void {
    this.#world.set_car_spec(id, numbersOf(car));
  }

  removeCar(id: number): void {
    this.#world.remove_car(id);
  }

  /** What the driver does from the next step on. */
  setControls(id: number, controls: Controls): void {
    const { steer, throttle, brake, handbrake, abs, stability } = controls;
    this.#world.set_controls(id, steer, throttle, brake, handbrake, abs, stability);
  }

  /** Puts somebody on the ground. `file` is `packages/content/walker.json`. */
  addWalker(file: object, at: Point, yaw: number): number {
    return this.#world.add_walker(numbersOf(file), ...at, yaw);
  }

  removeWalker(id: number): void {
    this.#world.remove_walker(id);
  }

  /** Where somebody walks from the next step on. */
  setStride(id: number, { east, south, run, jump }: Stride): void {
    this.#world.set_stride(id, east, south, run, jump);
  }

  /** Gets into the car within reach. Undefined when there is none. */
  enterCar(id: number): number | undefined {
    return this.#world.enter_car(id);
  }

  /** Puts somebody into a car without a walk to it. False when it is taken. */
  seat(id: number, car: number): boolean {
    return this.#world.seat(id, car);
  }

  /** Gets out beside the car. False while it moves, and where there is no room. */
  leaveCar(id: number): boolean {
    return this.#world.leave_car(id);
  }

  /** Everybody in the order in which they came, `FLOATS_PER_WALKER` numbers each. A window. */
  readWalkers(): Float32Array {
    const address = this.#world.read_walkers();
    return (this.#walkers = this.#window(this.#walkers, address, this.#world.walkers_len()));
  }

  setWeather(weather: Weather): void {
    this.#world.set_weather(WEATHERS.indexOf(weather));
  }

  stateHash(): bigint {
    return this.#world.state_hash();
  }

  dispose(): void {
    this.#world.free();
  }
}
