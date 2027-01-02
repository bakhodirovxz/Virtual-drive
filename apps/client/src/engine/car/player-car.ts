import { CAR_LAYOUT, FLOATS_PER_CAR, type Simulation } from '@tosh/sim-wasm';
import { Quaternion, Vector3, type PerspectiveCamera, type Scene } from 'three/webgpu';
import type { Road } from '../map/plan-files';
import type { SavedGame } from '../saved-game';
import { CarCamera, type CarView, type Stage } from './car-camera';
import { CarLights } from './car-lights';
import { CarModel } from './car-model';
import { CAR_NAMES, carFile, onCarChange, type CarFile, type CarName } from './cars';
import { nearestLane, type Lane } from './roads';
import { Signals } from './signals';
import { DriverHands, type Held } from './steering';
import { streetAt, type Street } from './street';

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
  /** From 0, empty, to 1. */
  fuel: number;
  /** Null beside all roads. */
  street: Street | null;
}

/** Where the car is drawn in a frame, and what it is made of. */
export interface DrawnCar {
  file: CarFile;
  at: Vector3;
  turn: Quaternion;
  /** From -1, all the way to the left, to 1. */
  steer: number;
}

/** Higher than anything in the town. */
const FROM_ABOVE = 500;
/** This far below where it was put, the car has left the world. */
const LOST_BELOW = 60;
/** A car that stands on its nose or tail has no direction on the map. */
const STANDS_UP = 0.05;
/** Seconds between two looks at the map for the street of the car. */
const STREET_EVERY = 0.3;

/** The car of the player: its place in the simulation, its picture and its camera. */
export class PlayerCar {
  readonly signals = new Signals();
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
  #street: Street | null = null;
  #streetAge = Infinity;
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

  /** In the simulation. Null while the car stands nowhere. */
  get id(): number | null {
    return this.#id;
  }

  /** As `readCars` gives them. Null while the car stands nowhere. */
  get numbers(): Float32Array | null {
    return this.#id === null ? null : this.#now;
  }

  /** The highest rpm of the engine. */
  get limit(): number {
    return carFile(this.#name).engine.limit;
  }

  get drawn(): DrawnCar {
    const file = carFile(this.#name);
    const wheel = this.#now[CAR_LAYOUT.wheels + 2] ?? 0;
    return {
      file,
      at: this.#model?.group.position ?? this.position,
      turn: this.#model?.group.quaternion ?? this.#turn,
      steer: wheel / Math.tan((file.steering.angle * Math.PI) / 180),
    };
  }

  readonly #turn = new Quaternion();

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
    this.signals.clear();
    this.#streetAge = Infinity;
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
      fuel: (this.#now[CAR_LAYOUT.fuel] ?? 0) / carFile(this.#name).fuel.tank,
      street: this.#street,
    };
  }

  /** Before the steps of a frame: what the driver does. */
  drive(held: Held, seconds: number): void {
    if (this.#id === null) return;
    const { wheels, steering } = carFile(this.#name);
    const turning = { wheelbase: wheels.base, angle: steering.angle };
    const speed = this.#now[CAR_LAYOUT.speed] ?? 0;
    this.simulation.setControls(this.#id, this.#hands.update(held, speed, turning, seconds));
    this.signals.advance(seconds, this.yaw, speed);
    this.#streetAge += seconds;
    if (this.#roads && this.#streetAge > STREET_EVERY) {
      const { x, z } = this.position;
      this.#street = streetAt(this.#roads, x, z, this.yaw);
      this.#streetAge = 0;
    }
    // Backwards, the brake pedal is the accelerator and the other one stops the car.
    const backwards = (this.#now[CAR_LAYOUT.gear] ?? 1) < 0;
    this.#braking = (backwards ? held.throttle : held.brake) > 0.05;
  }

  /** In place of `drive` while nobody sits in the car: its hazard lights go on flashing. */
  stand(seconds: number): void {
    if (this.#id === null) return;
    this.signals.advance(seconds, this.yaw, 0);
    this.#braking = false;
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
    if (this.#model) this.#lights.follow(this.#model.group, this.signals);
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
