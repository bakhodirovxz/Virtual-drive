import type { Simulation } from '@tosh/sim-wasm';
import {
  DoubleSide,
  Group,
  Mesh,
  MeshBasicNodeMaterial,
  RepeatWrapping,
  type BufferGeometry,
  type Object3D,
  type PerspectiveCamera,
  type Texture,
  type WebGPURenderer,
} from 'three/webgpu';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { FileLoader } from './file-loader';
import { toGeometry } from './geometry';
import { byteSize, type Part } from './glb';
import { byTile, heightBoxes } from './height-view';
import { fileUrl, type Lod, type Manifest } from './manifest';
import { createMaterials, type MaterialName, type Materials } from './materials';
import { readOutlines, readRoads, type Outline, type Road } from './plan-files';
import { distanceTo, Planner, readTiles, type Level, type Tile, type Viewer } from './planner';
import { PropField, readProps, type Placed } from './props';

/** Files on their way at the same time. */
const REQUESTS = 8;
/** New corners sent to the graphics card in one frame. One unit always goes, however large. */
const UPLOAD_BYTES = 1_500_000;
const OPENING_UPLOAD_BYTES = 30_000_000;
/** Milliseconds spent on solid ground in one frame. */
const BUILD_MS = 1;
const OPENING_BUILD_MS = 30;
const RETRY_MS = 4000;
/** Slower than this for long enough, in metres a second, and spare tiles are freed. */
const RESTING_SPEED = 0.1;
const RESTING_MS = 1000;
/** The town opens when nothing is missing this close, and nothing closer still is coarse. */
const OPEN_WITHOUT_HOLES = 1500;
const OPEN_IN_DETAIL = 250;
/** Distance behind which the height view stops. */
const HEIGHT_VIEW = 700;

/** Meshes that go to the graphics card together. */
interface Unit {
  meshes: Mesh[];
  bytes: number;
  uploaded: boolean;
}

interface Slot {
  tile: Tile;
  asked: Set<Level>;
  far: Unit | null;
  light: Unit | null;
  /** One unit for each quarter, by its name: `0_0` is the south-western one. */
  full?: Map<string, Unit>;
  props?: Placed;
  solid: boolean;
  near: boolean;
  heights?: Mesh;
}

export interface TownReport {
  /** Metres to the nearest tile in sight that shows nothing at all. */
  nearestHole: number;
  /** Metres to the nearest tile that still shows its coarse far picture. */
  nearestFar: number;
  /** The viewer rests, and nothing is being fetched, unpacked or waiting. */
  settled: boolean;
  failedFiles: number;
}

export interface TownOptions {
  base: string;
  manifest: Manifest;
  lod: Lod;
  shadows: boolean;
  simulation: Simulation;
}

/** The town around the camera: fetches tiles, shows the right level, and frees the rest. */
export class Town {
  readonly group = new Group();
  readonly report: TownReport = {
    nearestHole: 0,
    nearestFar: 0,
    settled: false,
    failedFiles: 0,
  };
  readonly #options: TownOptions;
  readonly #files: FileLoader;
  readonly #planner: Planner;
  readonly #slots: Slot[];
  readonly #materials: Materials;
  readonly #textures: Texture[];
  readonly #models: Map<string, BufferGeometry>;
  readonly #field: PropField;
  /** Drawn without a check of what is in sight for one frame, which sends them to the card. */
  #fresh: Mesh[] = [];
  #requests = 0;
  #movedAt = 0;
  #resting = false;
  #open = false;
  #disposed = false;
  #heightView = false;
  #outlines: Map<string, Outline[]> | null = null;
  readonly #heightMaterial = new MeshBasicNodeMaterial({ vertexColors: true, side: DoubleSide });

  static async load(options: TownOptions, renderer: WebGPURenderer): Promise<Town> {
    const { base, manifest } = options;
    const files = new FileLoader();
    const loader = new KTX2Loader().detectSupport(renderer);
    try {
      const sheet = async (name: string) => {
        const texture = await loader.loadAsync(fileUrl(base, manifest, name));
        texture.wrapS = texture.wrapT = RepeatWrapping;
        texture.anisotropy = 8;
        return texture;
      };
      const [town, props, models] = await Promise.all([
        sheet('town.ktx2'),
        sheet('props.ktx2'),
        files.parts(fileUrl(base, manifest, 'models.glb')),
      ]);
      return new Town(options, files, town, props, models);
    } catch (error) {
      files.dispose();
      throw error;
    } finally {
      loader.dispose();
    }
  }

  private constructor(
    options: TownOptions,
    files: FileLoader,
    town: Texture,
    props: Texture,
    models: Part[],
  ) {
    const { manifest, lod, shadows } = options;
    this.#options = options;
    this.#files = files;
    this.#textures = [town, props];
    this.#materials = createMaterials(town, props, manifest, shadows);
    this.#planner = new Planner(readTiles(manifest), lod);
    this.#slots = this.#planner.tiles.map((tile) => ({
      tile,
      asked: new Set(),
      far: null,
      light: null,
      solid: false,
      near: false,
    }));
    this.#models = new Map(models.map((part) => [part.name, toGeometry(part)]));
    this.#field = new PropField(manifest.props, this.#models, this.#materials.props, lod, shadows);
    this.group.add(this.#field.group);
  }

  /** True from the moment the surroundings of the start are complete. */
  get open(): boolean {
    return this.#open;
  }

  /** Colours every building by where its height came from. */
  setHeightView(on: boolean): void {
    this.#heightView = on;
    if (on && !this.#outlines) {
      this.#outlines = new Map();
      this.outlines().then(
        (list) => (this.#outlines = byTile(list, this.#options.manifest.tile)),
        (error: unknown) => this.#failed(error),
      );
    }
  }

  async outlines(): Promise<Outline[]> {
    return readOutlines(await this.#shared('outlines.bin'));
  }

  async roads(): Promise<Road[]> {
    return readRoads(await this.#shared('roads.bin'));
  }

  update(camera: PerspectiveCamera, viewer: Viewer): void {
    for (const mesh of this.#fresh) mesh.frustumCulled = true;
    this.#fresh = [];
    this.#drop(viewer);
    this.#request(viewer);
    const { simulation } = this.#options;
    simulation.buildTiles(this.#open ? BUILD_MS : OPENING_BUILD_MS);
    for (const slot of this.#slots)
      if (slot.asked.has('collision') && !slot.solid)
        slot.solid = simulation.hasTile(slot.tile.column, slot.tile.row);
    const changed = this.#show(viewer);
    const near = new Set(this.#slots.filter((slot) => slot.near).map(({ tile }) => tile.id));
    this.#field.update(camera, (id) => near.has(id), changed);
    const { nearestHole, nearestFar } = this.report;
    this.#open ||= nearestHole > OPEN_WITHOUT_HOLES && nearestFar > OPEN_IN_DETAIL;
  }

  dispose(): void {
    this.#disposed = true;
    this.#files.dispose();
    for (const slot of this.#slots) for (const level of slot.asked) this.#free(slot, level);
    this.#field.dispose();
    for (const geometry of this.#models.values()) geometry.dispose();
    for (const material of Object.values(this.#materials)) material.dispose();
    this.#heightMaterial.dispose();
    for (const texture of this.#textures) texture.dispose();
  }

  async #shared(name: string): Promise<ArrayBuffer> {
    return this.#files.bytes(fileUrl(this.#options.base, this.#options.manifest, name));
  }

  #failed(error: unknown): void {
    if (this.#disposed) return;
    this.report.failedFiles++;
    console.error(error);
  }

  #ready(slot: Slot, level: Level): boolean {
    return level === 'collision' ? slot.solid : Boolean(slot[level]);
  }

  #drop(viewer: Viewer): void {
    const now = performance.now();
    if (Math.hypot(viewer.vx, viewer.vz) > RESTING_SPEED) this.#movedAt = now;
    this.#resting = now - this.#movedAt > RESTING_MS;
    const state = this.#resting ? 'resting' : 'moving';
    for (const slot of this.#slots)
      for (const level of slot.asked)
        if (this.#ready(slot, level) && !this.#planner.keeps(viewer, slot.tile, level, state)) {
          this.#free(slot, level);
          slot.asked.delete(level);
        }
  }

  #free(slot: Slot, level: Level): void {
    const release = ({ meshes }: Unit) => {
      for (const mesh of meshes) {
        mesh.removeFromParent();
        mesh.geometry.dispose();
      }
    };
    if (level === 'collision') {
      this.#options.simulation.removeTile(slot.tile.column, slot.tile.row);
      slot.solid = false;
    } else if (level === 'props') {
      this.#field.delete(slot.tile.id);
      delete slot.props;
    } else if (level === 'full') {
      slot.full?.forEach(release);
      delete slot.full;
    } else {
      const unit = slot[level];
      if (unit) release(unit);
      slot[level] = null;
    }
    if (level === 'light') this.#freeHeights(slot);
  }

  #freeHeights(slot: Slot): void {
    slot.heights?.removeFromParent();
    slot.heights?.geometry.dispose();
    delete slot.heights;
  }

  #request(viewer: Viewer): void {
    const slots = this.#slotOf;
    const jobs = this.#planner.jobs(
      viewer,
      (tile, level) => slots.get(tile)?.asked.has(level) ?? true,
      (tile, level) => {
        const slot = slots.get(tile);
        return slot !== undefined && this.#ready(slot, level);
      },
    );
    this.report.settled = this.#resting && jobs.length === 0 && this.#requests === 0;
    for (const { tile, level } of jobs) {
      if (this.#requests >= REQUESTS) return;
      const slot = slots.get(tile);
      const name = tile.files[level];
      if (!slot || !name) continue;
      slot.asked.add(level);
      this.#requests++;
      this.#fetch(slot, level, name)
        .catch((error: unknown) => {
          this.#failed(error);
          // Asked again after a pause, so a short break in the network heals by itself.
          setTimeout(() => slot.asked.delete(level), RETRY_MS);
        })
        .finally(() => this.#requests--);
    }
  }

  get #slotOf(): Map<Tile, Slot> {
    return (this.#slotByTile ??= new Map(this.#slots.map((slot) => [slot.tile, slot])));
  }
  #slotByTile: Map<Tile, Slot> | null = null;

  async #fetch(slot: Slot, level: Level, name: string): Promise<void> {
    const { base, manifest, simulation } = this.#options;
    const url = fileUrl(base, manifest, name);
    const { tile } = slot;
    if (level === 'collision') {
      const bytes = await this.#files.bytes(url);
      if (this.#disposed) return;
      simulation.queueTile(tile.column, tile.row, tile.origin, new Uint8Array(bytes));
    } else if (level === 'props') {
      const bytes = await this.#files.bytes(url);
      if (this.#disposed) return;
      slot.props = readProps(bytes, manifest.props.length, tile.origin);
      this.#field.set(tile.id, slot.props);
    } else {
      const parts = await this.#files.parts(url);
      if (this.#disposed) return;
      if (level === 'full') {
        const quarters = new Map<string, Part[]>();
        for (const part of parts) {
          const quarter = part.name.slice(-3);
          quarters.set(quarter, [...(quarters.get(quarter) ?? []), part]);
        }
        slot.full = new Map([...quarters].map(([quarter, own]) => [quarter, this.#unit(own)]));
      } else slot[level] = this.#unit(parts);
    }
  }

  #unit(parts: readonly Part[]): Unit {
    const meshes = parts.map((part) => {
      const mesh = new Mesh(toGeometry(part), this.#materials[part.material as MaterialName]);
      mesh.name = part.name;
      mesh.position.set(...part.origin);
      mesh.updateMatrixWorld();
      mesh.matrixAutoUpdate = false;
      mesh.visible = false;
      mesh.receiveShadow = this.#options.shadows;
      // The ground lies below everything, so its shadow falls on nothing.
      mesh.castShadow = this.#options.shadows && part.material !== 'ground';
      this.group.add(mesh);
      return mesh;
    });
    const bytes = parts.reduce((sum, part) => sum + byteSize(part), 0);
    return { meshes, bytes, uploaded: false };
  }

  /** Trees, lamps and signs. */
  get props(): Object3D {
    return this.#field.group;
  }

  /** Picks one level for every tile. Returns whether a tile switched between far and near. */
  #show({ x, z }: Viewer): boolean {
    const { lod } = this.#options;
    let budget = this.#open ? UPLOAD_BYTES : OPENING_UPLOAD_BYTES;
    let first = true;
    let changed = false;
    let waiting = false;
    /** Whether a unit can be drawn in this frame. Sends it to the card if there is room. */
    const usable = (unit: Unit | null): boolean => {
      if (!unit || unit.uploaded) return unit !== null;
      if (!first && unit.bytes > budget) {
        waiting = true;
        return false;
      }
      first = false;
      budget -= unit.bytes;
      unit.uploaded = true;
      for (const mesh of unit.meshes) mesh.frustumCulled = false;
      this.#fresh.push(...unit.meshes);
      return true;
    };

    const order = this.#slots
      .map((slot) => ({ slot, distance: distanceTo(slot.tile, x, z) }))
      .sort((a, b) => a.distance - b.distance);
    let [nearestHole, nearestFar] = [Infinity, Infinity];
    for (const { slot, distance } of order) {
      const { tile, light, far, full } = slot;
      const complete = slot.props !== undefined || tile.files.props === undefined;
      const near = distance <= lod.light && complete && usable(light);
      const distant = !near && distance <= lod.far && usable(far);
      if (near !== slot.near) changed = true;
      slot.near = near;
      if (distance <= lod.far && !near) {
        if (!distant) nearestHole = Math.min(nearestHole, distance);
        nearestFar = Math.min(nearestFar, distance);
      }
      for (const mesh of far?.meshes ?? []) mesh.visible = distant;
      const detailed = new Set<string>();
      for (const [quarter, unit] of full ?? []) {
        const size = tile.size / 2;
        const west = tile.west + (quarter.startsWith('1') ? size : 0);
        const north = tile.north + (quarter.endsWith('1') ? 0 : size);
        const close = near && distanceTo({ west, north, size }, x, z) <= lod.full;
        const shown = close && usable(unit);
        if (shown) detailed.add(quarter);
        for (const mesh of unit.meshes) mesh.visible = shown;
      }
      for (const mesh of light?.meshes ?? [])
        mesh.visible = near && !detailed.has(mesh.name.slice(-3));
      this.#showHeights(slot, near && distance <= HEIGHT_VIEW);
    }
    this.report.nearestHole = nearestHole;
    this.report.nearestFar = nearestFar;
    if (waiting) this.report.settled = false;
    return changed;
  }

  #showHeights(slot: Slot, near: boolean): void {
    if (!this.#heightView || !near) {
      if (slot.heights) this.#freeHeights(slot);
      return;
    }
    const outlines = this.#outlines?.get(slot.tile.id);
    if (slot.heights || !outlines) return;
    const { height_rules: rules } = this.#options.manifest;
    const mesh = new Mesh(heightBoxes(slot.tile, outlines, rules), this.#heightMaterial);
    mesh.position.set(slot.tile.origin[0], 0, slot.tile.origin[2]);
    this.group.add(mesh);
    slot.heights = mesh;
  }
}
