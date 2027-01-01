import driving from '@tosh/content/driving.json';
import { Vector3, type PerspectiveCamera } from 'three/webgpu';
import type { CarFile } from './cars';

export type CarView = 'chase' | 'bonnet';

/** What the camera needs to know about the car in this frame. */
export interface Followed {
  position: Vector3;
  /** 0 looks north, and it grows to the left. */
  yaw: number;
  speed: number;
}

type ClearWay = (from: Vector3, to: Vector3) => number;

const MAX_UP = 1.1;
const MAX_DOWN = 0.25;
/** Kept between the camera and a wall, in metres. */
const WALL_GAP = 0.25;

const mix = (from: number, to: number, share: number) => from + (to - from) * share;

/** An angle between minus and plus half a turn. */
export function shortWay(angle: number): number {
  return angle - Math.round(angle / (2 * Math.PI)) * 2 * Math.PI;
}

/** Follows the car from behind, or sits on its bonnet. */
export class CarCamera {
  #view: CarView = 'chase';
  /** Fewer swings and no change of the field of view. */
  calm = false;
  #yaw = 0;
  #around = 0;
  #up = 0;
  #sinceLook = Infinity;
  #near = 1;
  readonly #eye = new Vector3();
  readonly #target = new Vector3();

  set view(view: CarView) {
    this.#view = view;
    this.#around = this.#up = 0;
  }

  /** Straight behind the car at once, after it was put somewhere else. */
  jump(yaw: number): void {
    this.#yaw = yaw;
    this.#around = this.#up = 0;
    this.#near = 1;
  }

  look([right, down]: readonly [number, number]): void {
    if (right === 0 && down === 0) return;
    this.#around = shortWay(this.#around - right);
    this.#up = Math.min(MAX_UP, Math.max(-MAX_DOWN, this.#up + down));
    this.#sinceLook = 0;
  }

  update(
    camera: PerspectiveCamera,
    { position, yaw, speed }: Followed,
    { body, wheels, look }: CarFile,
    clearWay: ClearWay,
    seconds: number,
  ): void {
    const { chase, bonnet, fast, look_back_seconds } = driving;
    this.#sinceLook += seconds;
    if (this.#sinceLook > look_back_seconds && Math.abs(speed) > 1) {
      const keep = Math.exp(-3 * seconds);
      this.#around *= keep;
      this.#up *= keep;
    }
    const rate = this.calm ? chase.calm_turn_rate : chase.turn_rate;
    const follow = 1 - Math.exp(-rate * seconds);
    this.#yaw += shortWay(yaw - this.#yaw) * follow;

    const rules = this.#view === 'chase' ? chase : bonnet;
    const quick = this.calm ? 0 : Math.min(1, Math.abs(speed) / fast);
    const fov = mix(rules.fov, rules.fov_fast, quick * quick);
    if (Math.abs(camera.fov - fov) > 0.01) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }

    if (this.#view === 'bonnet') {
      // Just before the foot of the windscreen, whatever the shape of the car.
      const ahead = wheels.base / 2 + body.front_overhang - (look.windscreen[0] ?? 0) * 0.8;
      const direction = yaw + this.#around;
      this.#eye.set(
        position.x - Math.sin(yaw) * ahead,
        position.y + look.bonnet + 0.3,
        position.z - Math.cos(yaw) * ahead,
      );
      camera.position.copy(this.#eye);
      camera.rotation.set(-0.06 - this.#up, direction, 0, 'YXZ');
      return;
    }

    const direction = this.#yaw + this.#around;
    const back = body.length / 2 + chase.behind;
    const rise = body.height + chase.above - chase.look_up;
    const far = Math.hypot(back, rise);
    const slope = Math.min(1.35, Math.max(0.02, Math.atan2(rise, back) + this.#up));
    this.#target.copy(position).y += chase.look_up;
    this.#eye.set(
      this.#target.x + Math.sin(direction) * Math.cos(slope) * far,
      this.#target.y + Math.sin(slope) * far,
      this.#target.z + Math.cos(direction) * Math.cos(slope) * far,
    );
    // In front of a wall at once, and slowly back out when it has gone.
    const clear = clearWay(this.#target, this.#eye);
    const free = clear < 1 ? Math.max(0.15, clear - WALL_GAP / far) : 1;
    this.#near = free < this.#near ? free : mix(this.#near, free, 1 - Math.exp(-3 * seconds));
    camera.position.lerpVectors(this.#target, this.#eye, this.#near);
    camera.rotation.set(-Math.max(0.02, slope) + 0.06, direction, 0, 'YXZ');
  }
}
