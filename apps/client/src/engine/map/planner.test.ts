import { describe, expect, it } from 'vitest';
import type { Manifest } from './manifest';
import {
  ahead,
  COLLISION_RANGE,
  distanceTo,
  LEVELS,
  Planner,
  readTiles,
  type Level,
  type Tile,
} from './planner';

const LOD = { full: 200, light: 700, far: 4000, props_full: 120, props_light: 500 };
const FILES = ['collision.bin', 'far.glb', 'light.glb', 'props.bin', 'full.glb'];

/** 11 by 11 tiles around the origin. */
function town(): Tile[] {
  const ids = Array.from({ length: 121 }, (_, i) => `${(i % 11) - 5}_${Math.floor(i / 11) - 5}`);
  return readTiles({
    tile: 500,
    tiles: Object.fromEntries(ids.map((id) => [id, [0, 0, 0]])),
    files: Object.fromEntries(
      ids.flatMap((id) => FILES.map((file) => [`${id}/${file}`, { bytes: 1, sha256: '' }])),
    ),
  } as unknown as Manifest);
}

const still = { x: 100, z: -100, vx: 0, vz: 0 };
const none = () => false;

/** Loads everything the planner asks for, one file at a time, and returns the order. */
function loadAll(planner: Planner, viewer = still): string[] {
  const done = new Set<string>();
  const key = (tile: Tile, level: Level) => `${tile.id} ${level}`;
  for (;;) {
    const has = (tile: Tile, level: Level) => done.has(key(tile, level));
    const [first] = planner.jobs(viewer, has, has);
    if (!first) return [...done];
    done.add(key(first.tile, first.level));
  }
}

describe('readTiles', () => {
  it('places rows to the north at negative z', () => {
    const tile = town().find(({ id }) => id === '1_2');
    expect(tile).toMatchObject({ west: 500, north: -1500, column: 1, row: 2 });
    expect(Object.keys(tile?.files ?? {})).toEqual([...LEVELS]);
  });
});

describe('distanceTo', () => {
  const square = { west: 0, north: -500, size: 500 };
  it('is zero inside and grows outside', () => {
    expect(distanceTo(square, 250, -250)).toBe(0);
    expect(distanceTo(square, 530, 40)).toBe(50);
  });
});

describe('ahead', () => {
  it('looks forward in the direction of travel, up to a limit', () => {
    expect(ahead({ x: 0, z: 0, vx: 0, vz: -25 })).toEqual({ x: 0, z: -100 });
    expect(ahead({ x: 0, z: 0, vx: 1000, vz: 0 }).x).toBeCloseTo(400);
  });
});

describe('Planner', () => {
  const planner = new Planner(town(), LOD);

  it('starts with the solid ground under the viewer', () => {
    const jobs = planner.jobs(still, none, none);
    expect(jobs[0]).toMatchObject({ level: 'collision', tile: { id: '0_0' } });
  });

  it('asks for no near picture before the solid ground around it is ready', () => {
    const asked = (_: Tile, level: Level) => level === 'collision'; // on its way, not ready
    for (const { tile, level } of planner.jobs(still, asked, none)) {
      if (distanceTo(tile, still.x, still.z) <= COLLISION_RANGE) expect(level).toBe('far');
    }
  });

  it('loads collision, then light, then full for every near tile', () => {
    const order = loadAll(planner);
    const at = (name: string) => order.indexOf(name);
    for (const id of ['0_0', '-1_0', '0_-1', '-1_-1']) {
      expect(at(`${id} collision`)).toBeGreaterThanOrEqual(0);
      expect(at(`${id} light`)).toBeGreaterThan(at(`${id} collision`));
      expect(at(`${id} full`)).toBeGreaterThan(at(`${id} light`));
    }
  });

  it('keeps every asked file, so nothing is dropped right after loading', () => {
    for (const viewer of [still, { ...still, vx: 40, vz: 10 }]) {
      const tiles = new Map(planner.tiles.map((tile) => [tile.id, tile]));
      for (const name of loadAll(planner, viewer)) {
        const [id = '', level] = name.split(' ');
        const tile = tiles.get(id);
        expect(tile && planner.keeps(viewer, tile, level as Level)).toBe(true);
        expect(tile && planner.keeps(viewer, tile, level as Level, 'resting')).toBe(true);
      }
    }
  });

  it('prefers the tile in front to the one behind at the same distance', () => {
    const viewer = { x: 250, z: -250, vx: 33, vz: 0 };
    const jobs = planner.jobs(viewer, none, () => true).filter(({ level }) => level === 'far');
    const at = (id: string) => jobs.findIndex(({ tile }) => tile.id === id);
    expect(at('1_0')).toBeLessThan(at('-1_0'));
  });

  it('drops what lies far behind', () => {
    const tile = planner.tiles.find(({ id }) => id === '0_0') as Tile;
    expect(planner.keeps({ ...still, x: 720 }, tile, 'full')).toBe(true);
    expect(planner.keeps({ ...still, x: 900 }, tile, 'full')).toBe(false);
    expect(planner.keeps({ ...still, x: 900 }, tile, 'light')).toBe(true);
    expect(planner.keeps({ ...still, x: 720 }, tile, 'full', 'resting')).toBe(false);
  });
});
