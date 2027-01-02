import {
  attribute,
  cameraPosition,
  cameraProjectionMatrix,
  modelViewMatrix,
  modelWorldMatrix,
  positionGeometry,
  vec3,
  vec4,
} from 'three/tsl';
import { BufferGeometry, Float32BufferAttribute, Group, Mesh, Vector3 } from 'three/webgpu';
import { beam, GLOW_LAYER, glowing, headlights } from '../night';
import type { CarFile } from './cars';

/** The beam meets the road this far ahead. */
const AIM = 24;
const GLOW_SIZE = 0.26;

/** The headlights: one beam for both, and a glow on each lamp. */
export class CarLights {
  readonly group = new Group();
  readonly #glow = new Mesh(new BufferGeometry(), glowing());
  readonly #lamp = new Vector3();
  readonly #aim = new Vector3();

  constructor() {
    this.group.add(this.#glow);
    const centre = attribute<'vec3'>('centre', 'vec3');
    const ahead = modelWorldMatrix.mul(vec4(0, 0, -1, 0)).xyz.normalize();
    const towards = cameraPosition.sub(modelWorldMatrix.mul(vec4(centre, 1)).xyz).normalize();
    const facing = ahead.dot(towards).max(0);
    const { material } = this.#glow;
    material.vertexNode = cameraProjectionMatrix.mul(
      modelViewMatrix.mul(vec4(centre, 1)).add(vec4(positionGeometry.xy.mul(GLOW_SIZE), 0.25, 0)),
    );
    const shine = positionGeometry.xy.length().oneMinus().max(0);
    const strength = shine.pow(3).mul(0.5).add(shine.pow(14).mul(5)).mul(facing.sqrt());
    material.colorNode = vec4(vec3(1, 0.93, 0.8).mul(strength).mul(headlights), 1);
    this.#glow.frustumCulled = false;
    this.#glow.layers.set(GLOW_LAYER);
  }

  /** Puts the lights where this car has its headlamps. */
  fit({ body, wheels, look: { headlamp } }: CarFile): void {
    const front = -(wheels.base / 2 + body.front_overhang);
    this.#lamp.set(0, headlamp.y + 0.1, front - 0.1);
    this.#aim.set(0, 0, front - AIM);
    const side = Math.min(headlamp.at, body.width / 2 - 0.16);
    const [corners, centres, index] = [[] as number[], [] as number[], [] as number[]];
    for (const x of [-side, side]) {
      const first = corners.length / 3;
      corners.push(-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0);
      for (let i = 0; i < 4; i++) centres.push(x, headlamp.y, front + 0.12);
      index.push(first, first + 1, first + 2, first, first + 2, first + 3);
    }
    this.#glow.geometry.dispose();
    const geometry = (this.#glow.geometry = new BufferGeometry());
    geometry.setAttribute('position', new Float32BufferAttribute(corners, 3));
    geometry.setAttribute('centre', new Float32BufferAttribute(centres, 3));
    geometry.setIndex(index);
  }

  /** Once a frame, after the car has moved. */
  follow({ position, quaternion }: Group): void {
    this.group.visible = headlights.value > 0;
    this.group.position.copy(position);
    this.group.quaternion.copy(quaternion);
    beam.from.value.copy(this.#lamp).applyQuaternion(quaternion).add(position);
    beam.ahead.value.copy(this.#aim).sub(this.#lamp).applyQuaternion(quaternion).normalize();
  }

  dispose(): void {
    this.group.removeFromParent();
    this.#glow.geometry.dispose();
    this.#glow.material.dispose();
  }
}
