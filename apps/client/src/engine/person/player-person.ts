import walker from '@tosh/content/walker.json';
import walking from '@tosh/content/walking.json';
import { FLOATS_PER_WALKER, WALKER_LAYOUT, type Simulation } from '@tosh/sim-wasm';
import { Vector3, type PerspectiveCamera, type Scene } from 'three/webgpu';
import { shortWay } from '../car/car-camera';
import type { DrawnCar } from '../car/player-car';
import type { Walk } from '../car/driver-input';
import { PersonModel } from './person-model';
import { phaseOf, type Motion, type Seat } from './poses';
import { WalkCamera } from './walk-camera';

/** A place on the map, and where they look there. */
export interface Spot {
  x: number;
  z: number;
  yaw: number;
}

/** Higher than anything in the town. */
const FROM_ABOVE = 500;
const LOST_BELOW = 60;
/** How quickly the picture follows a change between ground and air, and of the speed. */
const SETTLE = 12;
/** From the middle of a head to the hips of somebody who sits: down, and towards the wheel. */
const HEAD_TO_HIPS = [0.85, 0.1] as const;
/** Height of the ankles over the floor of a car. */
const ANKLE = 0.2;

/** The player as a body: in the car, or on foot. */
export class PlayerPerson {
  readonly #camera = new WalkCamera();
  readonly #model: PersonModel;
  readonly #before = new Float32Array(FLOATS_PER_WALKER);
  readonly #now = new Float32Array(FLOATS_PER_WALKER);
  #id: number | null = null;
  /** Where they should stand as soon as the ground there is solid. */
  #wish: Spot | null = null;
  #riding = true;
  #lastHeight = 0;
  #landings = 0;
  /** From 0 on foot to 1 in the seat, and where it goes. */
  #seated = 1;
  readonly #motion: Motion = { time: 0, walked: 0, speed: 0, air: 0, sitting: 0 };
  readonly #feet = new Vector3();
  readonly #seat: Seat = { hips: new Vector3(), wheel: new Vector3(), turned: 0, floor: 0 };
  readonly #door = new Vector3();

  constructor(
    private readonly simulation: Simulation,
    scene: Scene,
    fine: boolean,
  ) {
    this.#model = new PersonModel(fine);
    this.#model.group.visible = false;
    scene.add(this.#model.group);
  }

  /** On their own feet, or about to be. */
  get onFoot(): boolean {
    return !this.#riding;
  }

  /** The car in which they sit in the simulation. Null on foot, and while it is replaced. */
  get car(): number | null {
    const car = this.#id === null ? -1 : (this.#now[WALKER_LAYOUT.car] ?? -1);
    return car < 0 ? null : car;
  }

  /** Belongs into the car from now on, which may still be on its way. */
  ride(): void {
    this.#riding = true;
    this.#wish = null;
    this.#seated = 1;
  }

  /** They are seen at the wheel, because the way into the car is over. */
  get atWheel(): boolean {
    return !this.onFoot && this.#seated >= 1;
  }

  /** A car is within reach. */
  get nearCar(): boolean {
    return this.onFoot && (this.#now[WALKER_LAYOUT.near] ?? -1) >= 0;
  }

  /** Feet that have touched the ground so far, while walking and after a jump. */
  get steps(): number {
    return Math.floor(this.#motion.walked / Math.PI);
  }

  get landings(): number {
    return this.#landings;
  }

  /** Over the ground, in m/s, as it is seen. */
  get speed(): number {
    return this.#motion.speed;
  }

  /** Null while they sit in the car. */
  get spot(): Spot | null {
    if (!this.onFoot) return null;
    if (this.#wish) return this.#wish;
    const [x = 0, , z = 0, yaw = 0] = this.#now;
    return { x, z, yaw };
  }

  get position(): Vector3 {
    return this.#feet;
  }

  /** In the seat of this car from now on. */
  sit(car: number): void {
    this.ride();
    this.#id ??= this.simulation.addWalker(walker, [0, 0, 0], 0);
    this.simulation.seat(this.#id, car);
    this.#read();
    this.#before.set(this.#now);
    // The simulation tells it with the next step only.
    this.#now[WALKER_LAYOUT.car] = car;
  }

  /** On foot at a place, once the ground there has arrived. */
  stand(spot: Spot): void {
    if (this.#id !== null) this.simulation.removeWalker(this.#id);
    this.#id = null;
    this.#wish = spot;
    this.#riding = false;
    this.#seated = 0;
    this.#camera.jump(spot.yaw);
  }

  /** Into the car within reach. */
  enter(): boolean {
    if (this.#id === null || this.simulation.enterCar(this.#id) === undefined) return false;
    this.#door.copy(this.#feet);
    this.#riding = true;
    this.#read();
    return true;
  }

  /** Out of the car. False where there is no room, and while it moves. */
  leave(): boolean {
    if (this.#id === null || !this.simulation.leaveCar(this.#id)) return false;
    this.#riding = false;
    this.#read();
    this.#before.set(this.#now);
    this.#door.fromArray(this.#now);
    this.#lastHeight = this.#now[1] ?? 0;
    this.#camera.jump(this.#now[WALKER_LAYOUT.yaw] ?? 0);
    return true;
  }

  /** Before the steps of a frame. The keys mean directions on the screen. */
  walk({ right, ahead, run, jump }: Walk): void {
    if (this.#id === null || !this.onFoot) return;
    const [sin, cos] = [Math.sin(this.#camera.yaw), Math.cos(this.#camera.yaw)];
    const east = cos * right - sin * ahead;
    const south = -sin * right - cos * ahead;
    this.simulation.setStride(this.#id, { east, south, run, jump });
  }

  /** After every step. */
  stepped(): void {
    if (this.#wish) {
      this.#appear(this.#wish);
      return;
    }
    if (this.#id === null) return;
    this.#before.set(this.#now);
    this.#read();
    const [x = 0, y = 0, z = 0, yaw = 0] = this.#now;
    if (!this.onFoot) return;
    const [fell, lands] = [this.#before, this.#now].map((of) => of[WALKER_LAYOUT.grounded] ?? 0);
    if (!fell && lands) this.#landings++;
    if (y < this.#lastHeight - LOST_BELOW) this.stand({ x, z, yaw });
    else if ((this.#now[WALKER_LAYOUT.grounded] ?? 0) > 0) this.#lastHeight = y;
  }

  /** Once a frame. `share` is how far the clock is on the way to the next step. */
  draw(share: number, seconds: number, car: DrawnCar): void {
    const { group } = this.#model;
    const out = this.onFoot;
    const change = seconds / walking.door_seconds;
    this.#seated = Math.min(1, Math.max(0, this.#seated + (out ? -change : change)));
    group.visible = this.#id !== null;
    const mixed = (i: number) => {
      const [a = 0, b = 0] = [this.#before[i], this.#now[i]];
      return a + (b - a) * share;
    };
    if (out) this.#feet.set(mixed(0), mixed(1), mixed(2));
    if (!group.visible) return;

    const motion = this.#motion;
    const [vx = 0, , vz = 0] = this.#now.subarray(WALKER_LAYOUT.velocity);
    const settle = 1 - Math.exp(-SETTLE * seconds);
    const toward = (from: number, to: number) => from + (to - from) * settle;
    motion.time += seconds;
    motion.speed = toward(motion.speed, out ? Math.hypot(vx, vz) : 0);
    motion.walked += phaseOf(motion.speed * seconds, motion.speed);
    motion.air = toward(motion.air, out && !this.#now[WALKER_LAYOUT.grounded] ? 1 : 0);
    motion.sitting = this.#seated;
    if (this.#seated > 0) this.#fitSeat(car);
    this.#model.pose(motion, this.#seat);

    const facing = this.#now[WALKER_LAYOUT.yaw] ?? 0;
    const turning = shortWay(facing - (this.#before[WALKER_LAYOUT.yaw] ?? 0));
    group.rotation.set(0, facing - turning * (1 - share), 0);
    group.position.copy(out ? this.#feet : this.#door);
    // In the seat they move with the car. The seat is counted from the middle of it.
    const ease = this.#seated ** 2 * (3 - 2 * this.#seated);
    group.position.lerp(car.at, ease);
    group.quaternion.slerp(car.turn, ease);
  }

  /** The seat and the wheel, where car-shape.ts puts them. */
  #fitSeat({ file: { body, wheels, look }, steer }: DrawnCar): void {
    const { hips, wheel } = this.#seat;
    const [foot = 0, head = 0] = look.windscreen;
    const nose = -(wheels.base / 2 + body.front_overhang);
    const aside = -(body.width / 2 - 0.2) * 0.52;
    const eyes = look.bonnet + (body.height - look.bonnet) * 0.68;
    const [down, ahead] = HEAD_TO_HIPS;
    hips.set(aside, Math.min(eyes, body.height - 0.19) - down, nose + head + 0.36 - ahead);
    wheel.set(aside, look.bonnet + 0.05, nose + foot + (head - foot) * 0.42 + 0.3);
    this.#seat.turned = steer;
    this.#seat.floor = body.clearance + ANKLE;
  }

  look(look: readonly [right: number, down: number]): void {
    this.#camera.look(look);
  }

  follow(camera: PerspectiveCamera, seconds: number): void {
    const clear = (a: Vector3, b: Vector3) =>
      this.simulation.clearWay([a.x, a.y, a.z], [b.x, b.y, b.z]);
    const yaw = this.#now[WALKER_LAYOUT.yaw] ?? 0;
    this.#camera.update(camera, this.#feet, yaw, this.#motion.speed, clear, seconds);
  }

  /** They have a body in the simulation. */
  get ready(): boolean {
    return this.#id !== null;
  }

  dispose(): void {
    this.#model.dispose();
  }

  #appear({ x, z, yaw }: Spot): void {
    const ground = this.simulation.heightBelow([x, FROM_ABOVE, z]);
    if (ground === undefined) return;
    this.#wish = null;
    this.#lastHeight = ground;
    this.#id = this.simulation.addWalker(walker, [x, ground + 0.05, z], yaw);
    this.#read();
    this.#before.set(this.#now);
    this.#feet.fromArray(this.#now);
  }

  #read(): void {
    this.#now.set(this.simulation.readWalkers());
  }
}
