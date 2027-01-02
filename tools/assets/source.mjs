// What the scripts of this folder share: downloads, FBX files, and the packed files of the client.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
/** Downloads stay out of the repo. */
export const DATA = join(here, 'data');
/** What the client takes into its build. */
export const OUT = join(here, '../../apps/client/src/assets');

/** The path of a downloaded file. It is fetched only once. */
export async function download(url, name) {
  const path = join(DATA, name);
  if (existsSync(path)) return path;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${response.status} for ${url}`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, Buffer.from(await response.arrayBuffer()));
  return path;
}

/** Runs ffmpeg, which has to be installed. */
export function ffmpeg(...args) {
  execFileSync('ffmpeg', ['-v', 'error', '-y', ...args], { stdio: 'inherit' });
}

export async function readFbx(path) {
  // The loader looks for pictures, which are made separately.
  globalThis.window ??= globalThis;
  globalThis.document ??= {
    createElementNS: () => ({ addEventListener() {}, removeEventListener() {} }),
  };
  const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js');
  const { buffer } = new Uint8Array(readFileSync(path));
  return new FBXLoader().parse(buffer, '');
}

const ALIGN = 4;

/**
 * One file with many lists of numbers: the length of the header, the header as JSON, and the
 * numbers. `apps/client/src/engine/packed.ts` reads it.
 */
export function pack(path, lists, facts = {}) {
  const parts = [];
  let at = 0;
  const table = {};
  for (const [name, list] of Object.entries(lists)) {
    table[name] = [list.constructor.name, at, list.length];
    const bytes = Buffer.from(list.buffer, list.byteOffset, list.byteLength);
    const room = Buffer.alloc((ALIGN - (bytes.length % ALIGN)) % ALIGN);
    parts.push(bytes, room);
    at += bytes.length + room.length;
  }
  let header = JSON.stringify({ lists: table, facts });
  header += ' '.repeat((ALIGN - (Buffer.byteLength(header) % ALIGN)) % ALIGN);
  const size = Buffer.alloc(ALIGN);
  size.writeUInt32LE(Buffer.byteLength(header));
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, Buffer.concat([size, Buffer.from(header), ...parts]));
}
