import {
  Fn,
  If,
  Loop,
  attribute,
  cameraPosition,
  cameraProjectionMatrix,
  cameraViewMatrix,
  float,
  int,
  normalWorld,
  positionGeometry,
  positionWorld,
  renderGroup,
  smoothstep,
  uniform,
  uniformArray,
  vec3,
  vec4,
} from 'three/tsl';
import { haze } from './weather';
import {
  AdditiveBlending,
  Color,
  DoubleSide,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  MeshBasicNodeMaterial,
  PlaneGeometry,
  Vector3,
  Vector4,
  type Node,
  type PerspectiveCamera,
} from 'three/webgpu';

/** 0 by day and 1 at night: how bright lamps of all kinds are. */
export const lampsOn = uniform(0).setGroup(renderGroup);
/** Share of the windows with a light behind them. */
export const windowsLit = uniform(0).setGroup(renderGroup);

/** 1 when the headlights of the car are on, and where their beam comes from and goes to. */
export const headlights = uniform(0).setGroup(renderGroup);
export const beam = {
  from: uniform(new Vector3()).setGroup(renderGroup),
  ahead: uniform(new Vector3(0, 0, -1)).setGroup(renderGroup),
};
/** The quarter without power: x, z, its radius, and 1 while it is dark. */
export const powerCut = uniform(new Vector4(0, 0, 1, 0)).setGroup(renderGroup);

/** 1 where lamps and windows have power. */
export function powered(place: Node<'vec2'>): Node<'float'> {
  return float(1).sub(place.distance(powerCut.xy).lessThan(powerCut.z).toFloat().mul(powerCut.w));
}

/** Painted light is no thing, so a camera that looks for shapes leaves this layer out. */
export const GLOW_LAYER = 1;

/** Lamps that can light the things around them at the same time. */
const MOST = 8;
const LAMP_COLOUR = 0xffd6a0;
/** The headlights: their strength, their reach in metres, and the cosines of the cone. */
const BEAM = { power: 48, reach: 75, edge: Math.cos(0.6), middle: Math.cos(0.12) };
/** Strength of a street lamp, and the metres that its light reaches. */
const POWER = 62;
const REACH = 26;
/** Size of the painted light on the ground, for lamps that are too far to light anything. */
const POOL = 11;
const POOL_BRIGHTNESS = 0.18;
const HALO = 1.1;
/** The ground below the lamps is not quite flat. */
const ABOVE_GROUND = 0.12;
const LAST = [450, 650] as const;
/** The lights gather a little ahead of the camera. */
const AHEAD = 14;
/** A lamp hands its light over within this last part of the distance. */
const HAND_OVER = 0.3;

const chosen = Array.from({ length: MOST }, () => new Vector4());
const lights = uniformArray<'vec4'>(chosen, 'vec4').setGroup(renderGroup);
const lampColour = uniform(new Color(LAMP_COLOUR)).setGroup(renderGroup);

/** What the nearest street lamps and the headlights add to a surface, still to be multiplied with its colour. Real
 * lights of three.js also compute a shine, and eight of them took longer than the whole town. */
export const lampLight = Fn(() => {
  const sum = float(0).toVar();
  If(lampsOn.greaterThan(0), () => {
    Loop({ start: int(0), end: int(MOST), type: 'int', condition: '<' }, ({ i }) => {
      const light = lights.element(i);
      const towards = light.xyz.sub(positionWorld).toVar();
      const far = towards.dot(towards).toVar();
      const fades = float(1)
        .sub(far.div(REACH * REACH))
        .max(0);
      const facing = normalWorld.dot(towards).max(0).div(far.sqrt());
      sum.addAssign(light.w.mul(facing).mul(fades).mul(fades).div(far.add(1)));
    });
  });
  const light = lampColour.mul(sum).toVar();
  If(headlights.greaterThan(0), () => {
    const way = beam.from.sub(positionWorld).toVar();
    const far = way.length().max(0.5).toVar();
    const cone = smoothstep(BEAM.edge, BEAM.middle, way.dot(beam.ahead).negate().div(far));
    const facing = normalWorld.dot(way).max(0).div(far);
    const ends = float(1).sub(far.div(BEAM.reach).pow(4)).max(0);
    const strength = cone.mul(facing).mul(ends).mul(ends).mul(headlights).mul(BEAM.power);
    light.addAssign(vec3(1, 0.9, 0.73).mul(strength).div(far.pow(1.3)));
  });
  return light;
})();

/** Where the lamps are: x, y and z of each light, and the height of the ground below it. */
export type LampPlaces = Float32Array;
export const LAMP_NUMBERS = 4;

/** How much of its light a lamp has at this distance, when `outer` has none. */
export function share(distance: number, outer: number): number {
  return Math.min(1, Math.max(0, (outer - distance) / (outer * HAND_OVER)));
}

/** Street lamps: the nearest ones light everything, and the others have painted light. */
export class StreetLamps {
  readonly group = new Group();
  readonly #focus = uniform(new Vector3()).setGroup(renderGroup);
  readonly #outer = uniform(0).setGroup(renderGroup);
  readonly #pools: Mesh<InstancedBufferGeometry, MeshBasicNodeMaterial>;
  readonly #halos: Mesh<InstancedBufferGeometry, MeshBasicNodeMaterial>;
  #places: LampPlaces = new Float32Array();
  #nearest: { at: number; distance: number }[] = [];

  /** `count` of them light the things around them, at most eight. */
  constructor(private readonly count: number) {
    const lamp = attribute<'vec4'>('lamp', 'vec4');
    const colour = lampColour;
    const from = cameraPosition.distance(lamp.xyz);
    const clear = from.mul(haze).pow(2).negate().exp();
    const seen = smoothstep(LAST[1], LAST[0], from).mul(lampsOn).mul(clear).mul(powered(lamp.xz));
    const spot = positionGeometry.xy.length().mul(2);

    const pool = glowing();
    pool.positionNode = vec3(
      positionGeometry.x.mul(POOL * 2).add(lamp.x),
      lamp.w.add(ABOVE_GROUND),
      positionGeometry.y.mul(POOL * 2).add(lamp.z),
    );
    const real = this.#outer
      .sub(this.#focus.distance(lamp.xyz))
      .div(this.#outer.mul(HAND_OVER).max(0.001))
      .clamp(0, 1);
    const soft = float(1).sub(spot.mul(spot)).max(0);
    const strength = soft.mul(soft).mul(seen).mul(real.oneMinus()).mul(POOL_BRIGHTNESS);
    pool.colorNode = vec4(colour.mul(strength), 1);

    const halo = glowing();
    // Always turned to the camera, and a little before the lamp so that it does not hide it.
    const centre = cameraViewMatrix.mul(vec4(lamp.xyz, 1));
    const pulled = centre.xyz.mul(float(1).sub(float(0.3).div(centre.xyz.length().max(1))));
    halo.vertexNode = cameraProjectionMatrix.mul(
      vec4(pulled.add(vec3(positionGeometry.xy.mul(HALO * 2), 0)), 1),
    );
    const shine = float(1).sub(spot).max(0);
    halo.colorNode = vec4(colour.mul(shine.pow(3).mul(1.2).add(shine.pow(24).mul(6)).mul(seen)), 1);

    this.#pools = lampMesh(pool);
    this.#halos = lampMesh(halo);
    this.group.add(this.#pools, this.#halos);
    this.group.visible = false;
  }

  set(places: LampPlaces): void {
    this.#places = places;
    for (const mesh of [this.#pools, this.#halos]) {
      mesh.geometry.dispose();
      mesh.geometry = lampGeometry(places);
    }
  }

  /** Once a frame while the lamps burn. Chooses the lamps that light something. */
  follow(camera: PerspectiveCamera): void {
    const focus = this.#focus.value;
    camera.getWorldDirection(focus).multiplyScalar(AHEAD).add(camera.position);
    const nearest = this.#nearest;
    nearest.length = 0;
    const places = this.#places;
    const wanted = this.count + 1;
    for (let at = 0; at < places.length; at += LAMP_NUMBERS) {
      const distance = Math.hypot(
        (places[at] ?? 0) - focus.x,
        (places[at + 1] ?? 0) - focus.y,
        (places[at + 2] ?? 0) - focus.z,
      );
      if (nearest.length === wanted && distance >= (nearest[wanted - 1]?.distance ?? 0)) continue;
      const place = nearest.findIndex((other) => other.distance > distance);
      nearest.splice(place < 0 ? nearest.length : place, 0, { at, distance });
      if (nearest.length > wanted) nearest.pop();
    }
    // The first lamp that is not chosen decides how far the others still shine fully.
    const outer = this.count === 0 ? 0 : (nearest[wanted - 1]?.distance ?? 1e6);
    this.#outer.value = outer;
    for (let i = 0; i < MOST; i++) {
      const lamp = i < this.count ? nearest[i] : undefined;
      const light = chosen[i] as Vector4;
      if (lamp) light.fromArray(places, lamp.at);
      light.w = lamp ? POWER * share(lamp.distance, outer) * lampsOn.value : 0;
      const { x, y, z, w } = powerCut.value;
      if (Math.hypot(light.x - x, light.z - y) < z) light.w *= 1 - w;
    }
  }

  dispose(): void {
    for (const mesh of [this.#pools, this.#halos]) {
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
  }
}

/** Adds light to what is behind it. */
export function glowing(): MeshBasicNodeMaterial {
  return new MeshBasicNodeMaterial({
    blending: AdditiveBlending,
    transparent: true,
    depthWrite: false,
    fog: false,
    side: DoubleSide,
  });
}

function lampGeometry(places: LampPlaces): InstancedBufferGeometry {
  const plane = new PlaneGeometry(1, 1);
  const geometry = new InstancedBufferGeometry();
  geometry.setIndex(plane.index);
  geometry.setAttribute('position', plane.getAttribute('position'));
  geometry.setAttribute('lamp', new InstancedBufferAttribute(places, LAMP_NUMBERS));
  geometry.instanceCount = places.length / LAMP_NUMBERS;
  return geometry;
}

function lampMesh(material: MeshBasicNodeMaterial) {
  const mesh = new Mesh(lampGeometry(new Float32Array(LAMP_NUMBERS)), material);
  mesh.frustumCulled = false;
  mesh.layers.set(GLOW_LAYER);
  return mesh;
}
