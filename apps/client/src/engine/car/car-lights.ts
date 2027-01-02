import {
  attribute,
  cameraPosition,
  cameraProjectionMatrix,
  mix,
  modelViewMatrix,
  modelWorldMatrix,
  positionGeometry,
  uniform,
  vec3,
  vec4,
} from 'three/tsl';
import { BufferGeometry, Float32BufferAttribute, Group, Mesh, Vector3 } from 'three/webgpu';
import { beam, GLOW_LAYER, glowing, headlights } from '../night';
import type { CarFile } from './cars';
import type { Signals } from './signals';

/** The beam meets the road this far ahead. */
const AIM = 24;
/** Metres, for the headlamps and the indicators. */
const GLOW_SIZE = [0.26, 0.2] as const;

/** The headlights and the indicators: one beam for both headlamps, and a glow on every lamp. */
export class CarLights {
  readonly group = new Group();
  readonly #glow = new Mesh(new BufferGeometry(), glowing());
  /** Headlights, left and right indicators: 1 while they burn. */
  readonly #burning = uniform(new Vector3());
  readonly #lamp = new Vector3();
  readonly #aim = new Vector3();

  constructor() {
    this.group.add(this.#glow);
    const centre = attribute<'vec3'>('centre', 'vec3');
    /** Which of the three burning numbers a lamp follows. */
    const which = attribute<'vec3'>('which', 'vec3');
    /** -1 on the nose and 1 on the tail, like z. */
    const end = attribute<'float'>('end', 'float');
    const out = modelWorldMatrix.mul(vec4(0, 0, end, 0)).xyz.normalize();
    const towards = cameraPosition.sub(modelWorldMatrix.mul(vec4(centre, 1)).xyz).normalize();
    const facing = out.dot(towards).max(0);
    const size = mix(GLOW_SIZE[1], GLOW_SIZE[0], which.x);
    const { material } = this.#glow;
    material.vertexNode = cameraProjectionMatrix.mul(
      modelViewMatrix.mul(vec4(centre, 1)).add(vec4(positionGeometry.xy.mul(size), 0.25, 0)),
    );
    const shine = positionGeometry.xy.length().oneMinus().max(0);
    const strength = shine.pow(3).mul(0.5).add(shine.pow(14).mul(5)).mul(facing.sqrt());
    const colour = vec3(1, 0.93, 0.8)
      .mul(which.x)
      .add(vec3(2, 0.62, 0.04).mul(which.x.oneMinus()));
    material.colorNode = vec4(colour.mul(strength).mul(which.dot(this.#burning)), 1);
    this.#glow.frustumCulled = false;
    this.#glow.layers.set(GLOW_LAYER);
  }

  /** Puts the lights where this car has its lamps. */
  fit({ body, wheels, look: { headlamp, tail_lamp } }: CarFile): void {
    const front = -(wheels.base / 2 + body.front_overhang);
    const rear = front + body.length;
    this.#lamp.set(0, headlamp.y + 0.1, front - 0.1);
    this.#aim.set(0, 0, front - AIM);
    const widest = body.width / 2 - 0.16;
    const lamps = [-1, 1].flatMap((side) => {
      const indicator = side < 0 ? [0, 1, 0] : [0, 0, 1];
      // The amber lamps of car-shape.ts.
      const corner = Math.min(headlamp.at + headlamp.half * 0.74, body.width / 2 - 0.08);
      const high = headlamp.y + headlamp.rise * 0.74;
      const low = tail_lamp.y - tail_lamp.high * 0.08;
      return [
        { at: [side * Math.min(headlamp.at, widest), headlamp.y, front + 0.12], which: [1, 0, 0] },
        { at: [side * corner, high, front + 0.16], which: indicator },
        { at: [side * Math.min(tail_lamp.at, widest), low, rear - 0.1], which: indicator },
      ];
    });
    const corners: number[] = [];
    const centres: number[] = [];
    const which: number[] = [];
    const ends: number[] = [];
    const index: number[] = [];
    for (const lamp of lamps) {
      const first = ends.length;
      corners.push(-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0);
      for (let i = 0; i < 4; i++) {
        centres.push(...lamp.at);
        which.push(...lamp.which);
        ends.push(Math.sign(lamp.at[2] ?? 1));
      }
      index.push(first, first + 1, first + 2, first, first + 2, first + 3);
    }
    this.#glow.geometry.dispose();
    const geometry = (this.#glow.geometry = new BufferGeometry());
    geometry.setAttribute('position', new Float32BufferAttribute(corners, 3));
    geometry.setAttribute('centre', new Float32BufferAttribute(centres, 3));
    geometry.setAttribute('which', new Float32BufferAttribute(which, 3));
    geometry.setAttribute('end', new Float32BufferAttribute(ends, 1));
    geometry.setIndex(index);
  }

  /** Once a frame, after the car has moved. */
  follow({ position, quaternion }: Group, signals: Signals): void {
    const [left, right] = [signals.lit('left'), signals.lit('right')];
    this.#burning.value.set(headlights.value, Number(left), Number(right));
    this.group.visible = headlights.value > 0 || left || right;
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
