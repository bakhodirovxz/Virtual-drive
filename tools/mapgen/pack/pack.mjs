// node pack.mjs <raw folder> <output folder> textures|0|1|2
// The last word says which part of the work to do: the textures, or every third model.
//
// Second half of `python -m mapgen build`. Python writes plain arrays; this turns them into
// glTF files with Meshopt compression and KTX2 textures. Both compressors are WebAssembly, so
// every computer writes the same bytes.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { glb } from './glb.mjs';
import { textureArray } from './texture.mjs';

const [raw, out, what] = process.argv.slice(2);
const index = JSON.parse(readFileSync(join(raw, 'index.json'), 'utf8'));
const data = readFileSync(join(raw, 'data.bin'));
const slice = ([start, length]) => new Uint8Array(data.subarray(start, start + length));

const write = (name, bytes) => {
  const path = join(out, name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, bytes);
};

const models = Object.entries(index.models).filter((_, i) => String(i % 3) === what);
for (const [name, parts] of models) {
  write(
    name,
    await glb(
      parts.map((part) => ({
        ...part,
        corners: slice(part.corners),
        triangles: new Uint32Array(slice(part.triangles).buffer),
      })),
    ),
  );
}
for (const [name, { bytes, size, layers }] of Object.entries(
  what === 'textures' ? index.textures : {},
)) {
  write(name, await textureArray(slice(bytes), size, layers));
}
