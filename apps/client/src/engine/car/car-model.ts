import { CAR_LAYOUT } from '@tosh/sim-wasm';
import {
  BufferAttribute,
  BufferGeometry,
  Group,
  Mesh,
  MeshStandardNodeMaterial,
  Quaternion,
  Vector3,
} from 'three/webgpu';
import { shapeCar, type Shape } from './car-shape';
import type { CarFile } from './cars';

function geometryOf(shape: Shape): BufferGeometry {
  const geometry = new BufferGeometry();
  const numbers = (values: number[]) => new BufferAttribute(Float32Array.from(values), 3);
  geometry.setAttribute('position', numbers(shape.positions));
  geometry.setAttribute('color', numbers(shape.colours));
  geometry.setIndex(shape.indices);
  geometry.computeVertexNormals();
  return geometry;
}

/** One car in the scene. It knows nothing about driving and only follows the numbers. */
export class CarModel {
  readonly group = new Group();
  readonly #materials = [
    new MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.42 }),
    new MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.12 }),
  ] as const;
  readonly #wheels: Group[];
  readonly #radius: number;

  constructor(file: CarFile, shadows: boolean) {
    const { paint, glass, wheel } = shapeCar(file);
    const [matt, shiny] = this.#materials;
    const body = new Mesh(geometryOf(paint), matt);
    const panes = new Mesh(geometryOf(glass), shiny);
    const rubber = geometryOf(wheel);
    this.#radius = file.wheels.radius;
    this.#wheels = [0, 1, 2, 3].map((i) => {
      const place = new Group();
      const mesh = new Mesh(rubber, matt);
      const side = i % 2 === 0 ? -1 : 1;
      if (side < 0) mesh.rotation.y = Math.PI;
      place.add(mesh);
      place.position.set(
        (side * file.wheels.track) / 2,
        this.#radius,
        ((i < 2 ? -1 : 1) * file.wheels.base) / 2,
      );
      return place;
    });
    this.group.add(body, panes, ...this.#wheels);
    this.group.traverse((object) => {
      object.castShadow = object.receiveShadow = shadows;
    });
  }

  /** Takes over a mix of two states of the simulation, `share` of the way from old to new. */
  show(before: Float32Array, now: Float32Array, share: number): void {
    const { position, quaternion } = this.group;
    position.fromArray(before).lerp(this.#place.fromArray(now), share);
    quaternion.fromArray(before, 3).slerp(this.#turn.fromArray(now, 3), share);
    this.#wheels.forEach((wheel, i) => {
      const at = CAR_LAYOUT.wheels + i * CAR_LAYOUT.perWheel;
      const [height = 0, angle = 0, steer = 0] = now.subarray(at, at + 3);
      wheel.position.y = this.#radius + height;
      wheel.rotation.y = -Math.atan(steer);
      const mesh = wheel.children[0];
      // The left wheels are turned round, so they roll the other way.
      if (mesh) mesh.rotation.x = i % 2 === 0 ? angle : -angle;
    });
  }

  readonly #place = new Vector3();
  readonly #turn = new Quaternion();

  dispose(): void {
    this.group.removeFromParent();
    this.group.traverse((object) => object instanceof Mesh && object.geometry.dispose());
    for (const material of this.#materials) material.dispose();
  }
}
