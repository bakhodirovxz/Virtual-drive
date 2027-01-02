import { CAR_LAYOUT, FLOATS_PER_CAR, type Simulation } from '@tosh/sim-wasm';
import { Vector3, type PerspectiveCamera, type Scene } from 'three/webgpu';
import type { Road } from '../map/plan-files';
import type { SavedGame } from '../saved-game';
import { CarCamera, type CarView, type Stage } from './car-camera';
import { CarLights } from './car-lights';
import { CarModel } from './car-model';
import { CAR_NAMES, carFile, onCarChange, type CarName } from './cars';
import { nearestLane, type Lane } from './roads';
import { DriverHands, type Held } from './steering';

/** What the dashboard shows. */
export interface DriveState {
  car: CarName;
  /** m/s, negative when rolling back. */
  speed: number;
  rpm: number;
  limit: number;
  /** -1 is reverse. */
  gear: number;
  /** As in the car file, like #d9442f. */
  colour: string;
}

/** Higher than anything in the town. */
const FROM_ABOVE = 500;
/** This far below where it was put, the car has left the world. */
const LOST_BELOW = 60;
/** A car that stands on its nose or tail has no direction on the map. */
const STANDS_UP = 0.05;

/** The car of the player: its place in the simulation, its picture and its camera. */
export class PlayerCar {
  readonly #hands = new DriverHands();
  readonly #camera = new CarCamera();
  readonly #stopListening: () => void;
  readonly #before = new Float32Array(FLOATS_PER_CAR);
  readonly #now = new Float32Array(FLOATS_PER_CAR);
  #name: CarName = CAR_NAMES[0];
  #model: CarModel | null = null;
  readonly #lights = new CarLights();
  /** The chosen paint of each car. */
  #paints: SavedGame['paints'] = {};
  #braking = false;
  #id: number | null = null;
  #roads: readonly Road[] | null = null;
  /** Where the car should appear as soon as the ground there is solid. */
  #wish: Lane | null = null;
  #lastHeight = 0;
  readonly #target = new Vector3();

  constructor(
    private readonly simulation: Simulation,
    private readonly scene: Scene,
    /** More triangles, and shadows. */
    private readonly fine: boolean,
  ) {
    const calm = matchMedia('(prefers-reduced-motion: reduce)');
    this.#camera.calm = calm.matches;
    this.#stopListening = onCarChange((name) => {
      if (name !== this.#name || this.#id === null) return;
      this.simulation.setCarSpec(this.#id, carFile(name));
      this.#buildModel();
    });
  }

  get ready(): boolean {
    return this.#id !== null;
  }

  /** Stands somewhere, or is on its way there. */
  get placed(): boolean {
    return this.ready || this.#wish !== null;
  }

  get position(): Vector3 {
    return this.#target.fromArray(this.#now);
  }

  get yaw(): number {
    return yawOf(this.#now);
  }

  set view(view: CarView) {
    this.#camera.view = view;
  }

  set stage(stage: Stage | null) {
    this.#camera.stage = stage;
  }

  setRoads(roads: readonly Road[]): void {
    this.#roads = roads;
  }

  /** Parks the car in the nearest lane. It appears once the ground there has arrived. */
  place(x: number, z: number, yaw: number): void {
    this.#remove();
    this.#wish = { x, z, yaw };
  }

  /** Repaired, upright, and back in the nearest lane. */
  reset(): void {
    if (this.#id === null) return;
    const { x, z } = this.position;
    this.place(x, z, this.yaw);
  }

  next(): void {
    const index = CAR_NAMES.indexOf(this.#name);
    this.choose(CAR_NAMES[(index + 1) % CAR_NAMES.length] ?? this.#name);
  }

  choose(name: CarName): void {
    this.#name = name;
    this.reset();
  }

  /** The next colour, for this car only. */
  repaint(): void {
    this.paint(this.#paint + 1);
  }

  /** One of the colours of this car, counted from 0. */
  paint(index: number): void {
    this.#paints[this.#name] = index % carFile(this.#name).look.colours.length;
    this.#model?.setColour(this.colour);
  }

  /** The car and the paints of an earlier visit. Call it before the car appears. */
  restore({ car, paints }: SavedGame): void {
    this.#name = car;
    this.#paints = { ...paints };
  }

  /** Null while the car stands nowhere. */
  save(): Omit<SavedGame, 'area'> | null {
    const { x, z } = this.#wish ?? this.position;
    const yaw = this.#wish?.yaw ?? this.yaw;
    return this.placed ? { car: this.#name, paints: { ...this.#paints }, x, z, yaw } : null;
  }

  /** What is chosen now, also while the car is on its way. */
  get chosen(): { car: CarName; paint: number } {
    return { car: this.#name, paint: this.#paint };
  }

  get #paint(): number {
    return (this.#paints[this.#name] ?? 0) % carFile(this.#name).look.colours.length;
  }

  get colour(): string {
    return carFile(this.#name).look.colours[this.#paint] ?? '#ffffff';
  }

  state(): DriveState | null {
    if (this.#id === null) return null;
    return {
      car: this.#name,
      speed: this.#now[CAR_LAYOUT.speed] ?? 0,
      rpm: this.#now[CAR_LAYOUT.rpm] ?? 0,
      limit: carFile(this.#name).engine.limit,
      gear: this.#now[CAR_LAYOUT.gear] ?? 1,
      colour: this.colour,
    };
  }

  /** Before the steps of a frame: what the driver does. */
  drive(held: Held, seconds: number): void {
    if (this.#id === null) return;
    const { wheels, steering } = carFile(this.#name);
    const turning = { wheelbase: wheels.base, angle: steering.angle };
    const speed = this.#now[CAR_LAYOUT.speed] ?? 0;
    this.simulation.setControls(this.#id, this.#hands.update(held, speed, turning, seconds));
    // Backwards, the brake pedal is the accelerator and the other one stops the car.
    const backwards = (this.#now[CAR_LAYOUT.gear] ?? 1) < 0;
    this.#braking = (backwards ? held.throttle : held.brake) > 0.05;
  }

  /** After every step. */
  stepped(): void {
    if (this.#id === null) {
      this.#appear();
      return;
    }
    this.#before.set(this.#now);
    this.#now.set(this.simulation.readCars());
    if ((this.#now[1] ?? 0) < this.#lastHeight - LOST_BELOW) this.reset();
  }

  /** Once a frame. `share` is how far the clock is on the way to the next step. */
  draw(share: number): void {
    this.#model?.show(this.#before, this.#now, share);
    if (this.#model) {
      const { position, quaternion } = this.#model.group;
      this.#lights.group.position.copy(position);
      this.#lights.group.quaternion.copy(quaternion);
    }
    const reversing = (this.#now[CAR_LAYOUT.gear] ?? 1) < 0;
    this.#model?.setLamps(this.#braking, reversing);
  }

  follow(
    camera: PerspectiveCamera,
    look: readonly [right: number, down: number],
    seconds: number,
  ): void {
    if (!this.#model) return;
    this.#camera.look(look);
    const { position, quaternion } = this.#model.group;
    const forward = this.#forward.set(0, 0, -1).applyQuaternion(quaternion);
    const upright = Math.hypot(forward.x, forward.z) > STANDS_UP;
    const car = {
      position,
      yaw: upright ? Math.atan2(-forward.x, -forward.z) : this.yaw,
      speed: this.#now[CAR_LAYOUT.speed] ?? 0,
    };
    const clear = (a: Vector3, b: Vector3) =>
      this.simulation.clearWay([a.x, a.y, a.z], [b.x, b.y, b.z]);
    this.#camera.update(camera, car, carFile(this.#name), clear, seconds);
  }

  readonly #forward = new Vector3();

  /** The headlights. They cost time even when they are dark, so they go out by day. */
  set headlights(on: boolean) {
    this.#lights.group.visible = on;
  }

  dispose(): void {
    this.#stopListening();
    this.#lights.dispose();
    this.#model?.dispose();
  }

  #remove(): void {
    if (this.#id !== null) this.simulation.removeCar(this.#id);
    this.#id = null;
    if (this.#model) this.#model.group.visible = false;
  }

  #appear(): void {
    if (!this.#wish || !this.#roads) return;
    const { x, z, yaw } = this.#wish;
    const lane = nearestLane(this.#roads, x, z, yaw) ?? this.#wish;
    const ground = this.simulation.heightBelow([lane.x, FROM_ABOVE, lane.z]);
    if (ground === undefined) return;
    this.#wish = null;
    this.#lastHeight = ground;
    this.#id = this.simulation.addCar(
      carFile(this.#name),
      [lane.x, ground + 0.05, lane.z],
      lane.yaw,
    );
    this.#now.set(this.simulation.readCars());
    this.#before.set(this.#now);
    this.#buildModel();
    this.#camera.jump(lane.yaw);
  }

  #buildModel(): void {
    this.#model?.dispose();
    this.#model = new CarModel(carFile(this.#name), this.fine);
    this.#model.setColour(this.colour);
    this.#lights.fit(carFile(this.#name));
    this.scene.add(this.#model.group, this.#lights.group);
  }
}

/** The direction of a car from its rotation. */
function yawOf(car: Float32Array): number {
  const [x = 0, y = 0, z = 0, w = 1] = car.subarray(3, 7);
  return Math.atan2(2 * (x * z + w * y), 1 - 2 * (x * x + y * y));
}
