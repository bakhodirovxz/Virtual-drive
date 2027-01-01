/** Distances in metres and budgets of one kind of device. See tools/mapgen/rules/lod.json. */
export interface Lod {
  full: number;
  light: number;
  far: number;
  props_full: number;
  props_light: number;
}

export type Point = readonly [x: number, y: number, z: number];

/** What `python -m mapgen build` writes about its files, as far as the client needs it. */
export interface Manifest {
  version: number;
  area: string;
  bounds: { west: number; south: number; east: number; north: number };
  /** Where a visit starts: east, north, and the heading in degrees, 0 is north, 90 is east. */
  start: readonly [east: number, north: number, heading: number];
  tile: number;
  /** The middle of every tile in game axes, by its number: `column_row`, east and north. */
  tiles: Record<string, Point>;
  textures: Record<string, readonly string[]>;
  ground_covers: readonly string[];
  props: readonly string[];
  surfaces: readonly string[];
  height_rules: readonly string[];
  lod: Record<'phone' | 'pc', Lod>;
  files: Record<string, { bytes: number; sha256: string }>;
}

const VERSION = 1;

/** Returns null when this server has no map, for example on a fresh checkout. */
export async function loadManifest(base: string): Promise<Manifest | null> {
  const answer = await fetch(`${base}manifest.json`, { cache: 'no-cache' });
  // Some servers answer a missing file with their start page.
  if (!answer.ok || !answer.headers.get('content-type')?.includes('json')) return null;
  const manifest = (await answer.json()) as Manifest;
  if (manifest.version !== VERSION)
    throw new Error(`Map version ${manifest.version}, this client reads ${VERSION}`);
  return manifest;
}

/** The hash in the address lets browsers keep a file for ever, and still notice a new one. */
export function fileUrl(base: string, manifest: Manifest, name: string): string {
  const file = manifest.files[name];
  if (!file) throw new Error(`The map has no file ${name}`);
  return new URL(`${base}${name}?${file.sha256.slice(0, 12)}`, location.href).href;
}
