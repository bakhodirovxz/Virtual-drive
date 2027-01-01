import type { Lod, Manifest, Point } from './manifest';

/** `collision` goes to the physics. The others are pictures, from coarse to fine. */
export const LEVELS = ['collision', 'far', 'light', 'props', 'full'] as const;
export type Level = (typeof LEVELS)[number];

const FILES: Record<Level, string> = {
  collision: 'collision.bin',
  far: 'far.glb',
  light: 'light.glb',
  props: 'props.bin',
  full: 'full.glb',
};

export interface Tile {
  id: string;
  column: number;
  row: number;
  origin: Point;
  /** Borders in game axes. Z points south. */
  west: number;
  north: number;
  size: number;
  files: Partial<Record<Level, string>>;
}

export interface Viewer {
  x: number;
  z: number;
  /** Metres a second. */
  vx: number;
  vz: number;
}

export interface Job {
  tile: Tile;
  level: Level;
}

/** Solid ground is kept this far around the viewer. A car stops within half of it. */
export const COLLISION_RANGE = 250;
/** Tiles are fetched for where the viewer will be after this many seconds ... */
const LEAD_SECONDS = 4;
/** ... but not further ahead than this. */
const LEAD_METRES = 400;
/** On the move a tile goes away only when it is clearly out of range, or turning round would
 * reload it. Someone who stays in one place needs less room. */
const KEEP_FACTOR = { moving: 1.25, resting: 1 };
const KEEP_METRES = { moving: 50, resting: 10 };
/** Metres added to the distance when jobs are put in order. Solid ground goes first. */
const WAITS: Record<Level, number> = {
  collision: -10_000,
  far: 0,
  light: 60,
  props: 80,
  full: 150,
};

export function readTiles(manifest: Manifest): Tile[] {
  return Object.entries(manifest.tiles).map(([id, origin]) => {
    const [column = 0, row = 0] = id.split('_').map(Number);
    const files: Partial<Record<Level, string>> = {};
    for (const level of LEVELS) {
      const name = `${id}/${FILES[level]}`;
      if (manifest.files[name]) files[level] = name;
    }
    const size = manifest.tile;
    return { id, column, row, origin, west: column * size, north: -(row + 1) * size, size, files };
  });
}

/** Metres from a point to the nearest edge of a square, 0 inside it. */
export function distanceTo(
  square: { west: number; north: number; size: number },
  x: number,
  z: number,
): number {
  return Math.hypot(
    Math.max(square.west - x, x - square.west - square.size, 0),
    Math.max(square.north - z, z - square.north - square.size, 0),
  );
}

/** Where the viewer will be soon. */
export function ahead({ x, z, vx, vz }: Viewer): { x: number; z: number } {
  const metres = Math.hypot(vx, vz) * LEAD_SECONDS;
  const seconds = metres > LEAD_METRES ? (LEAD_SECONDS * LEAD_METRES) / metres : LEAD_SECONDS;
  return { x: x + vx * seconds, z: z + vz * seconds };
}

/** Decides what to fetch next and what to drop. Holds no state of its own. */
export class Planner {
  readonly #range: Record<Level, number>;

  constructor(
    readonly tiles: readonly Tile[],
    lod: Lod,
  ) {
    const { far, light, full } = lod;
    this.#range = { collision: COLLISION_RANGE, far, light, props: light, full };
  }

  /**
   * Everything that is needed and was not asked for yet, most urgent first. `asked` covers
   * files on their way, `ready` only those that are in use.
   */
  jobs(
    viewer: Viewer,
    asked: (tile: Tile, level: Level) => boolean,
    ready: (tile: Tile, level: Level) => boolean,
  ): Job[] {
    const soon = ahead(viewer);
    const found: (Job & { wait: number })[] = [];
    for (const tile of this.tiles) {
      const now = distanceTo(tile, viewer.x, viewer.z);
      const later = distanceTo(tile, soon.x, soon.z);
      const near = Math.min(now, later);
      const blocked =
        near <= COLLISION_RANGE && tile.files.collision !== undefined && !ready(tile, 'collision');
      for (const level of LEVELS) {
        if (near > this.#range[level] || tile.files[level] === undefined || asked(tile, level))
          continue;
        // Nobody may see a house that a car can drive through.
        if (blocked && level !== 'collision' && level !== 'far') continue;
        // The light picture stands in while the full one is on its way.
        if (level === 'full' && !ready(tile, 'light')) continue;
        found.push({ tile, level, wait: (now + later) / 2 + WAITS[level] });
      }
    }
    return found.sort((a, b) => a.wait - b.wait);
  }

  /** Whether a file that was loaded is still worth its memory. */
  keeps(viewer: Viewer, tile: Tile, level: Level, state: 'moving' | 'resting' = 'moving'): boolean {
    const soon = ahead(viewer);
    const near = Math.min(distanceTo(tile, viewer.x, viewer.z), distanceTo(tile, soon.x, soon.z));
    return near <= this.#range[level] * KEEP_FACTOR[state] + KEEP_METRES[state];
  }
}
