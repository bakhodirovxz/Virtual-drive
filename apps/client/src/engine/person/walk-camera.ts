import walking from '@tosh/content/walking.json';
import { Vector3, type PerspectiveCamera } from 'three/webgpu';
import { Boom, type ClearWay } from '../boom';
import { shortWay } from '../car/car-camera';

const { camera: rules } = walking;
const MAX_UP = 1.2;
const MAX_DOWN = 0.5;

/** Looks over the shoulder of somebody on foot. */
export class WalkCamera {
  yaw = 0;
  /** How steeply it looks down. */
  #slope = rules.slope;
  #sinceLook = Infinity;
  readonly #boom = new Boom();
  readonly #target = new Vector3();

  jump(yaw: number): void {
    this.yaw = yaw;
    this.#slope = rules.slope;
    this.#boom.near = 1;
  }

  look([right, down]: readonly [number, number]): void {
    if (right === 0 && down === 0) return;
    this.yaw = shortWay(this.yaw - right);
    this.#slope = Math.min(MAX_UP, Math.max(-MAX_DOWN, this.#slope + down));
    this.#sinceLook = 0;
  }

  /** `facing` is where they look, and `speed` how fast they go, in m/s. */
  update(
    camera: PerspectiveCamera,
    feet: Vector3,
    facing: number,
    speed: number,
    clearWay: ClearWay,
    seconds: number,
  ): void {
    this.#sinceLook += seconds;
    if (this.#sinceLook > rules.look_back_seconds && speed > 0.5) {
      // Swings in behind somebody who walks to the side, but not behind one who walks towards it:
      // that would turn the keys round under their fingers.
      const turn = Math.sin(shortWay(facing - this.yaw));
      this.yaw = shortWay(this.yaw + turn * rules.follow_rate * seconds);
    }
    if (Math.abs(camera.fov - rules.fov) > 0.01) {
      camera.fov = rules.fov;
      camera.updateProjectionMatrix();
    }
    this.#target.copy(feet).y += rules.height;
    const { behind } = rules;
    this.#boom.place(camera, this.#target, this.yaw, this.#slope, behind, clearWay, seconds);
    camera.rotation.set(-this.#slope, this.yaw, 0, 'YXZ');
  }
}
