import { CAR_LAYOUT } from '@tosh/sim-wasm';
import {
  BufferAttribute,
  BufferGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  PlaneGeometry,
  Quaternion,
  Vector3,
} from 'three/webgpu';
import { CarMaterials } from './car-materials';
import { shapeCar } from './car-shape';
import type { Shape } from './shape';
import type { CarFile } from './cars';

const ROLL = new Vector3(1, 0, 0);
const UP = new Vector3(0, 1, 0);
const ONE = new Vector3(1, 1, 1);

function geometryOf(...shapes: readonly Shape[]): BufferGeometry {
  const geometry = new BufferGeometry();
  const add = (name: string, values: (shape: Shape) => number[], size: number) =>
    geometry.setAttribute(
      name,
      new BufferAttribute(Float32Array.from(shapes.flatMap(values)), size),
    );
  add('position', (shape) => shape.positions, 3);
  add('normal', (shape) => shape.normals, 3);
  add('color', (shape) => shape.colours, 3);
  add('glow', (shape) => shape.glows, 1);
  add('shine', (shape) => shape.shines, 1);
  const indices: number[] = [];
  let corners = 0;
  for (const shape of shapes) {
    for (const index of shape.indices) indices.push(corners + index);
    corners += shape.glows.length;
  }
  geometry.setIndex(indices);
  return geometry;
}

/** One car in the scene. It knows nothing about driving and only follows the numbers. */
export class CarModel {
  readonly group = new Group();
  readonly #materials: CarMaterials;
  readonly #wheels: InstancedMesh;
  readonly #parts: BufferGeometry;
  /** So many corners of the parts are drawn when nobody sits in the car. */
  readonly #empty: number;

  /** `fine` has more triangles, and shadows. */
  constructor(
    private readonly file: CarFile,
    fine: boolean,
  ) {
    const { paint, parts, driver, glass, plates, wheel } = shapeCar(file, fine);
    const materials = (this.#materials = new CarMaterials(file.look.plate, fine));
    this.#wheels = new InstancedMesh(geometryOf(wheel), materials.parts, 4);
    // The body around them decides whether they are in view.
    this.#wheels.frustumCulled = false;
    // The driver comes last in the same mesh. One of their own would cost about 1 ms a frame,
    // because every shadow map draws it again.
    this.#parts = geometryOf(parts, driver);
    this.#empty = parts.indices.length;
    this.group.add(
      new Mesh(geometryOf(paint), materials.paint),
      new Mesh(this.#parts, materials.parts),
      new Mesh(geometryOf(glass), materials.glass),
      this.#wheels,
    );
    for (const [i, place] of plates.entries()) {
      const plate = new Mesh(new PlaneGeometry(0.52, 0.108), materials.plates);
      plate.position.set(...place);
      if (i === 0) plate.rotation.y = Math.PI;
      this.group.add(plate);
    }
    this.group.traverse((object) => {
      object.castShadow = object.receiveShadow = fine;
    });
  }

  setColour(hex: string): void {
    this.#materials.setColour(hex);
  }

  /** Whether somebody is seen at the wheel. */
  set driven(driven: boolean) {
    this.#parts.setDrawRange(0, driven ? Infinity : this.#empty);
  }

  setLamps(braking: boolean, reversing: boolean): void {
    this.#materials.setLamps(braking, reversing);
  }

  /** Takes over a mix of two states of the simulation, `share` of the way from old to new. */
  show(before: Float32Array, now: Float32Array, share: number): void {
    const { position, quaternion } = this.group;
    position.fromArray(before).lerp(this.#place.fromArray(now), share);
    quaternion.fromArray(before, 3).slerp(this.#turn.fromArray(now, 3), share);
    const { base, track, radius } = this.file.wheels;
    for (let i = 0; i < 4; i++) {
      const at = CAR_LAYOUT.wheels + i * CAR_LAYOUT.perWheel;
      const mixed = (n: number) => {
        const [a = 0, b = 0] = [before[at + n], now[at + n]];
        return a + (b - a) * share;
      };
      const side = i % 2 === 0 ? -1 : 1;
      this.#place.set((side * track) / 2, radius + mixed(0), ((i < 2 ? -1 : 1) * base) / 2);
      // The left wheels are turned round, so they roll the other way.
      const turned = (side < 0 ? Math.PI : 0) - Math.atan(mixed(2));
      this.#turn.setFromAxisAngle(UP, turned);
      this.#turn.multiply(this.#roll.setFromAxisAngle(ROLL, -side * mixed(1)));
      this.#wheels.setMatrixAt(i, this.#matrix.compose(this.#place, this.#turn, ONE));
    }
    this.#wheels.instanceMatrix.needsUpdate = true;
  }

  readonly #place = new Vector3();
  readonly #turn = new Quaternion();
  readonly #roll = new Quaternion();
  readonly #matrix = new Matrix4();

  dispose(): void {
    this.group.removeFromParent();
    this.group.traverse((object) => object instanceof Mesh && object.geometry.dispose());
    this.#wheels.dispose();
    this.#materials.dispose();
  }
}
