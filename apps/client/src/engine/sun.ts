import { DirectionalLight, Vector3, type PerspectiveCamera } from 'three/webgpu';
import type { Look } from './daytime';

const SHADOW_PIXELS = 2048;
/** Metres from the middle of the shadowed square to its sides. */
const REACH = 90;
const DISTANCE = 250;

/** Sunlight whose shadows cover the surroundings of the camera. */
export class Sun {
  readonly light = new DirectionalLight();
  readonly #shadowPixels: number;
  /** From the ground towards the sun. */
  readonly #towards = new Vector3(0, 1, 0);
  readonly #right = new Vector3();
  readonly #up = new Vector3();
  readonly #middle = new Vector3();
  readonly #forward = new Vector3();

  /** `resolution` is the share of the full sharpness, as in the request. */
  constructor(shadows: boolean, resolution: number) {
    this.#shadowPixels = Math.round(SHADOW_PIXELS * resolution);
    const { shadow } = this.light;
    this.light.castShadow = shadows;
    shadow.mapSize.set(this.#shadowPixels, this.#shadowPixels);
    Object.assign(shadow.camera, { left: -REACH, right: REACH, top: REACH, bottom: -REACH });
    Object.assign(shadow.camera, { near: 1, far: 2 * DISTANCE });
    shadow.bias = -0.0005;
    shadow.normalBias = 0.08;
  }

  show({ towards, light, brightness }: Look): void {
    this.#towards.set(...towards).normalize();
    // The same directions that the shadow camera uses for the sides of its picture.
    this.#right.set(0, 1, 0).cross(this.#towards).normalize();
    this.#up.copy(this.#towards).cross(this.#right);
    this.light.color.set(light);
    this.light.intensity = brightness;
  }

  /** `ground` is the height below the camera. */
  follow(camera: PerspectiveCamera, ground: number): void {
    camera.getWorldDirection(this.#forward).setY(0);
    if (this.#forward.lengthSq() > 0) this.#forward.normalize();
    const middle = this.#middle.copy(camera.position).setY(ground);
    middle.addScaledVector(this.#forward, REACH * 0.6);
    // In whole shadow pixels, or the edges of all shadows would crawl while driving.
    const pixel = (2 * REACH) / this.#shadowPixels;
    for (const side of [this.#right, this.#up]) {
      const at = middle.dot(side);
      middle.addScaledVector(side, Math.round(at / pixel) * pixel - at);
    }
    this.light.target.position.copy(middle);
    this.light.position.copy(middle).addScaledVector(this.#towards, DISTANCE);
  }
}
