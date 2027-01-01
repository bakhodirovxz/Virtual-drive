import { expect, it } from 'vitest';
import { glb } from '../../../../../tools/mapgen/pack/glb.mjs';
import { byteSize, readGlb } from './glb';

/** Corners as tools/mapgen writes them. */
function corner(x: number, y: number, z: number, u: number, layer: number): Uint8Array {
  const bytes = new DataView(new ArrayBuffer(20));
  [x * 64, y * 512, z * 64].forEach((v, i) => bytes.setInt16(i * 2, v, true));
  bytes.setInt8(9, 127);
  bytes.setInt16(12, u * 256, true);
  bytes.setInt16(14, -256, true);
  [10, 20, 30, layer].forEach((v, i) => bytes.setUint8(16 + i, v));
  return new Uint8Array(bytes.buffer);
}

it('reads back what the packer of the map writes', async () => {
  const list = [corner(0, 1, 0, 0, 7), corner(0, 1, 2, 1, 7), corner(4, 3, 0, 2, 7)];
  const corners = new Uint8Array(60);
  list.forEach((c, i) => corners.set(c, i * 20));
  const file = await glb([
    {
      name: 'town_0_1',
      material: 'town',
      origin: [250, 10, -750],
      corners,
      triangles: new Uint32Array([0, 1, 2]),
    },
  ]);
  const [part, ...rest] = await readGlb(file.buffer as ArrayBuffer);
  expect(rest).toEqual([]);
  if (!part) throw new Error('no part');
  expect(part).toMatchObject({ name: 'town_0_1', material: 'town', origin: [250, 10, -750] });
  expect(part.box).toEqual([0, 1, 0, 4, 3, 2]);
  expect(part.indices).toHaveLength(3);
  // The packer may reorder corners, so look at them through the triangle.
  const seen = [...part.indices].map((i) => [
    ...part.positions.subarray(i * 3, i * 3 + 3),
    (part.uvs[i * 2] ?? 0) / 256,
    part.colours[i * 4 + 3],
    part.normals[i * 4 + 1],
  ]);
  expect(seen).toEqual(
    expect.arrayContaining([
      [0, 1, 0, 0, 7, 127],
      [0, 1, 2, 1, 7, 127],
      [4, 3, 0, 2, 7, 127],
    ]),
  );
  expect(byteSize(part)).toBe(3 * 24 + 6);
});

it('refuses anything else', async () => {
  await expect(readGlb(new ArrayBuffer(100))).rejects.toThrow('GLB');
});
