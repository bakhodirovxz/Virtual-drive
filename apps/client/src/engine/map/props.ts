import {
  Group,
  InstancedMesh,
  Matrix4,
  Quaternion,
  Vector3,
  type BufferGeometry,
  type Material,
  type PerspectiveCamera,
} from 'three/webgpu';
import type { LampPlaces } from '../night';
import type { Lod, Point } from './manifest';

/** Trees, lamps and signs of one tile. */
export interface Placed {
  /** Number into the manifest's `props`, for each thing. */
  kinds: Uint8Array;
  /** x, y, z, turn in radians and scale, for each thing. */
  places: Float32Array;
}

/** Where the light of a lamp is, seen from its foot. As in shapes.py. */
const LAMP_ARM = 1.58;
const LAMP_HEIGHT = 8.2;

const BYTES = 8;
const NUMBERS = 5;
/** Small things that nobody misses beyond the light distance. Trees and poles stay. */
const SMALL = new Set(['bush', 'bench', 'bin', 'sign_crossing', 'sign_yield', 'sign_main']);
/** Things this close are drawn even behind the camera, because their shadow may be in sight. */
const ALWAYS = 60;
/** The lists are made again after the camera moved or turned this much. */
const MOVED = 4;
const TURNED = Math.cos((5 * Math.PI) / 180);
/** Sideways room around the view, in radians, so that turning shows no gaps. */
const ROOM = 0.25;

/** props.bin: how many things of each kind, then 8 bytes for each. See tiles.py. */
export function readProps(file: ArrayBuffer, kinds: number, origin: Point): Placed {
  const view = new DataView(file);
  const total = (file.byteLength - kinds * 4) / BYTES;
  const placed = { kinds: new Uint8Array(total), places: new Float32Array(total * NUMBERS) };
  let index = 0;
  for (let kind = 0; kind < kinds; kind++) {
    for (let left = view.getUint32(kind * 4, true); left > 0; left--, index++) {
      const at = kinds * 4 + index * BYTES;
      placed.kinds[index] = kind;
      placed.places.set(
        [
          origin[0] + view.getInt16(at, true) / 64,
          origin[1] + view.getInt16(at + 2, true) / 512,
          origin[2] + view.getInt16(at + 4, true) / 64,
          (view.getUint8(at + 6) / 256) * 2 * Math.PI,
          view.getUint8(at + 7) / 128,
        ],
        index * NUMBERS,
      );
    }
  }
  return placed;
}

interface Kind {
  small: boolean;
  full: InstancedMesh;
  light: InstancedMesh;
}

/** Draws the things of all near tiles: one draw call for each kind, and one more close by. */
export class PropField {
  readonly group = new Group();
  readonly #kinds: Kind[];
  readonly #tiles = new Map<string, Placed>();
  readonly #seenFrom = new Vector3(Infinity, 0, 0);
  readonly #seenTo = new Vector3();
  #stale = true;
  #version = 0;

  constructor(
    private readonly names: readonly string[],
    models: ReadonlyMap<string, BufferGeometry>,
    material: Material,
    private readonly lod: Lod,
    shadows: boolean,
  ) {
    const mesh = (name: string, room: number, casts: boolean) => {
      const geometry = models.get(name);
      if (!geometry) throw new Error(`models.glb has no ${name}`);
      const made = new InstancedMesh(geometry, material, room);
      made.count = 0;
      // `update` already leaves out what is behind the camera.
      made.frustumCulled = false;
      made.receiveShadow = shadows;
      made.castShadow = shadows && casts;
      this.group.add(made);
      return made;
    };
    this.#kinds = names.map((name) => ({
      small: SMALL.has(name),
      full: mesh(`${name}_full`, 256, true),
      // The simple models stand where shadows end.
      light: mesh(`${name}_light`, 2048, false),
    }));
  }

  set(tile: string, placed: Placed): void {
    this.#tiles.set(tile, placed);
    this.#version++;
    this.#stale = true;
  }

  delete(tile: string): void {
    if (!this.#tiles.delete(tile)) return;
    this.#stale = true;
    this.#version++;
  }

  /** Changes with every tile that comes or goes. */
  get version(): number {
    return this.#version;
  }

  /** The light of every street lamp: x, y, z, and the height of its foot. */
  lamps(): LampPlaces {
    const lamp = this.names.indexOf('lamp');
    const found: number[] = [];
    for (const { kinds, places } of this.#tiles.values())
      for (let i = kinds.indexOf(lamp); i >= 0; i = kinds.indexOf(lamp, i + 1)) {
        const [x = 0, y = 0, z = 0, turn = 0, size = 1] = places.subarray(i * NUMBERS);
        const out = LAMP_ARM * size;
        found.push(x + Math.cos(turn) * out, y + LAMP_HEIGHT * size, z - Math.sin(turn) * out, y);
      }
    return Float32Array.from(found);
  }

  /** Only tiles for which `shown` is true have their things drawn here. */
  update(camera: PerspectiveCamera, shown: (tile: string) => boolean, changed: boolean): void {
    camera.getWorldDirection(this.#forward);
    const still =
      camera.position.distanceTo(this.#seenFrom) < MOVED &&
      this.#forward.dot(this.#seenTo) > TURNED;
    if (still && !this.#stale && !changed) return;
    this.#stale = false;
    this.#seenFrom.copy(camera.position);
    this.#seenTo.copy(this.#forward);

    const counts = this.#kinds.map(() => [0, 0] as [full: number, light: number]);
    const { x: cx, y: cy, z: cz } = camera.position;
    const half = Math.atan(Math.tan((camera.fov * Math.PI) / 360) * Math.hypot(1, camera.aspect));
    const narrowest = Math.cos(Math.min(Math.PI, half + ROOM));
    const { x: fx, y: fy, z: fz } = this.#forward;
    for (const [tile, { kinds, places }] of this.#tiles) {
      if (!shown(tile)) continue;
      for (let i = 0; i < kinds.length; i++) {
        const at = i * NUMBERS;
        const x = places[at] ?? 0;
        const y = places[at + 1] ?? 0;
        const z = places[at + 2] ?? 0;
        const distance = Math.hypot(x - cx, y - cy, z - cz);
        if (distance > ALWAYS) {
          const ahead = (x - cx) * fx + (y + 4 - cy) * fy + (z - cz) * fz;
          if (ahead < narrowest * distance - 8) continue;
        }
        const index = kinds[i] ?? 0;
        const kind = this.#kinds[index];
        const count = counts[index];
        if (!kind || !count || (kind.small && distance > this.lod.props_light)) continue;
        const close = distance <= this.lod.props_full ? 0 : 1;
        const mesh = close === 0 ? kind.full : kind.light;
        const number = count[close];
        if (number >= mesh.instanceMatrix.count) continue;
        this.#turn.setFromAxisAngle(UP, places[at + 3] ?? 0);
        this.#scale.setScalar(places[at + 4] ?? 1);
        mesh.setMatrixAt(
          number,
          this.#matrix.compose(this.#place.set(x, y, z), this.#turn, this.#scale),
        );
        count[close]++;
      }
    }
    this.#kinds.forEach(({ full, light }, i) => {
      for (const [mesh, count] of [
        [full, counts[i]?.[0] ?? 0],
        [light, counts[i]?.[1] ?? 0],
      ] as const) {
        mesh.count = count;
        mesh.visible = count > 0;
        mesh.instanceMatrix.clearUpdateRanges();
        mesh.instanceMatrix.addUpdateRange(0, count * 16);
        if (count > 0) mesh.instanceMatrix.needsUpdate = true;
      }
    });
  }

  dispose(): void {
    for (const { full, light } of this.#kinds) for (const mesh of [full, light]) mesh.dispose();
  }

  readonly #forward = new Vector3();
  readonly #place = new Vector3();
  readonly #turn = new Quaternion();
  readonly #scale = new Vector3();
  readonly #matrix = new Matrix4();
}

const UP = new Vector3(0, 1, 0);
