import {
  attribute,
  cameraPosition,
  cameraProjectionMatrix,
  cameraViewMatrix,
  float,
  mix,
  positionGeometry,
  smoothstep,
  uniform,
  vec3,
  vec4,
} from 'three/tsl';
import {
  Color,
  DoubleSide,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  MeshBasicNodeMaterial,
  PlaneGeometry,
  Vector3,
} from 'three/webgpu';
import { GLOW_LAYER, lampsOn, powered } from './night';
import type { Air } from './weather';

/** Rain and snow fall in a box of this many metres around the camera. */
const BOX = vec3(28, 16, 28);
const RAIN = { speed: 9, width: 0.008, length: 0.04 };
const SNOW = { speed: 1.3, width: 0.036 };
/** Metres for each second. */
const WIND = [1.1, 0.6] as const;

/** Rain and snow. The graphics card moves every drop, so they cost the processor nothing. */
export class Falling {
  readonly mesh: Mesh<InstancedBufferGeometry, MeshBasicNodeMaterial>;
  readonly #fallen = uniform(new Vector3());
  readonly #speed = uniform(new Vector3());
  readonly #snowing = uniform(0);
  readonly #amount = uniform(0);
  readonly #colour = uniform(new Color());

  constructor(private readonly count: number) {
    const plane = new PlaneGeometry(1, 1);
    const geometry = new InstancedBufferGeometry();
    geometry.index = plane.index;
    geometry.setAttribute('position', plane.getAttribute('position'));
    const seeds = Float32Array.from({ length: count * 4 }, () => Math.random());
    geometry.setAttribute('seed', new InstancedBufferAttribute(seeds, 4));

    const seed = attribute<'vec4'>('seed', 'vec4');
    const sway = seed.w.mul(40).add(this.#fallen.y.mul(1.4));
    const swing = vec3(sway.sin(), 0, sway.mul(0.8).cos()).mul(this.#snowing.mul(0.35));
    // The box goes with the camera, but what falls in it keeps its place in the world.
    const place = seed.xyz.mul(BOX).add(this.#fallen).sub(cameraPosition).add(swing);
    const near = place.sub(place.div(BOX).floor().mul(BOX)).sub(BOX.mul(0.5));
    const centre = cameraViewMatrix.mul(vec4(near, 0)).xyz;
    // A drop is a short line along its way as the moving camera sees it.
    const way = cameraViewMatrix.mul(vec4(this.#speed, 0)).xyz;
    const streak = way.mul(RAIN.length);
    const across = streak.cross(centre).normalize();
    const size = mix(float(RAIN.width), float(SNOW.width), this.#snowing);
    const { x, y } = positionGeometry;
    const drop = streak.mul(y).add(across.mul(x).mul(size));
    const flake = vec3(x, y, 0).mul(size).mul(seed.w.mul(0.8).add(0.7));
    const corner = centre.add(mix(drop, flake, this.#snowing));

    const material = new MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      fog: false,
      side: DoubleSide,
    });
    material.vertexNode = cameraProjectionMatrix.mul(vec4(corner, 1));
    const far = near.length();
    const fades = smoothstep(14, 8, far)
      .mul(smoothstep(0.6, 2, far))
      .toVarying();
    const round = smoothstep(0.5, 0.25, positionGeometry.xy.length());
    const solid = mix(float(0.3), round.mul(0.85), this.#snowing);
    material.colorNode = vec4(
      vec3(0.24, 0.2, 0.15).mul(lampsOn).mul(powered(cameraPosition.xz)).add(this.#colour),
      1,
    );
    material.opacityNode = solid.mul(fades).mul(this.#amount);

    this.mesh = new Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.layers.set(GLOW_LAYER);
    this.mesh.visible = false;
  }

  /** `camera` is the speed of the camera, and `sky` the colour of the light. */
  update({ rain, snow }: Air, camera: Vector3, sky: Color, seconds: number): void {
    const amount = Math.max(rain, snow);
    this.mesh.visible = amount > 0.02 && this.count > 0;
    if (!this.mesh.visible) return;
    const snowing = snow > rain;
    const fall = new Vector3(WIND[0], -(snowing ? SNOW : RAIN).speed, WIND[1]);
    this.#fallen.value.addScaledVector(fall, seconds);
    this.#speed.value.copy(fall).sub(camera);
    this.#snowing.value = snowing ? 1 : 0;
    this.#amount.value = Math.min(1, amount * 1.5);
    this.#colour.value.copy(sky).multiplyScalar(snowing ? 1.5 : 1.25);
    this.mesh.geometry.instanceCount = Math.ceil(this.count * amount);
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
