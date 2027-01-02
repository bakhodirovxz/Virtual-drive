import { Vector3, type PerspectiveCamera } from 'three/webgpu';

/** Share of the straight way between two points that no wall blocks. */
export type ClearWay = (from: Vector3, to: Vector3) => number;

/** Kept between the camera and a wall, in metres. */
const WALL_GAP = 0.25;

/** Holds a camera at some distance from what it looks at, and out of walls. */
export class Boom {
  /** Share of the distance that the walls leave. */
  near = 1;
  readonly #eye = new Vector3();

  /** `direction` is where the camera stands, `slope` how steeply it looks down. */
  place(
    camera: PerspectiveCamera,
    target: Vector3,
    direction: number,
    slope: number,
    far: number,
    clearWay: ClearWay,
    seconds: number,
  ): void {
    this.#eye.set(
      target.x + Math.sin(direction) * Math.cos(slope) * far,
      target.y + Math.sin(slope) * far,
      target.z + Math.cos(direction) * Math.cos(slope) * far,
    );
    // In front of a wall at once, and slowly back out when it has gone.
    const clear = clearWay(target, this.#eye);
    const free = clear < 1 ? Math.max(0.15, clear - WALL_GAP / far) : 1;
    this.near =
      free < this.near ? free : this.near + (free - this.near) * (1 - Math.exp(-3 * seconds));
    camera.position.lerpVectors(target, this.#eye, this.near);
  }
}
