import { MeshoptDecoder } from 'meshoptimizer';
import { expect, test } from 'vitest';
import { glb } from './glb.mjs';
import { textureArray } from './texture.mjs';

const STRIDE = 20;

/** A bent sheet of `n` by `n` squares in the layout that Python writes. */
function sheet(n) {
  const corners = new DataView(new ArrayBuffer((n + 1) ** 2 * STRIDE));
  for (let i = 0; i < (n + 1) ** 2; i++) {
    const [x, z] = [i % (n + 1), Math.floor(i / (n + 1))];
    corners.setInt16(i * STRIDE, x * 64, true);
    corners.setInt16(i * STRIDE + 2, (x * z) % 90, true);
    corners.setInt16(i * STRIDE + 4, z * 64, true);
    corners.setInt8(i * STRIDE + 9, 127);
    corners.setUint8(i * STRIDE + 19, 7);
  }
  const triangles = [];
  for (let z = 0; z < n; z++) {
    for (let x = 0; x < n; x++) {
      const a = z * (n + 1) + x;
      triangles.push(a, a + n + 1, a + 1, a + 1, a + n + 1, a + n + 2);
    }
  }
  return {
    name: 'town_0_0',
    material: 'town',
    origin: [250, 3, -250],
    corners: new Uint8Array(corners.buffer),
    triangles: new Uint32Array(triangles),
  };
}

/** Every triangle as text with its corners in a fixed order, so order does not matter. */
function described(corners, triangles) {
  const names = Array.from({ length: corners.length / STRIDE }, (_, i) =>
    corners.subarray(i * STRIDE, (i + 1) * STRIDE).join(),
  );
  const result = [];
  for (let i = 0; i < triangles.length; i += 3) {
    const three = [0, 1, 2].map((j) => names[triangles[i + j]]);
    const first = three.indexOf([...three].sort()[0]);
    result.push([0, 1, 2].map((j) => three[(first + j) % 3]).join('|'));
  }
  return result.sort();
}

function read(file) {
  const view = new DataView(file.buffer, file.byteOffset);
  const textSize = view.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(file.subarray(20, 20 + textSize)));
  return { total: view.getUint32(8, true), json, binary: file.subarray(28 + textSize) };
}

async function unpack({ json, binary }, accessor) {
  await MeshoptDecoder.ready;
  const view = json.bufferViews[json.accessors[accessor].bufferView];
  const { byteOffset, byteLength, count, byteStride, mode } =
    view.extensions.KHR_meshopt_compression;
  const result = new Uint8Array(count * byteStride);
  const packed = binary.subarray(byteOffset, byteOffset + byteLength);
  MeshoptDecoder.decodeGltfBuffer(result, count, byteStride, packed, mode);
  return result;
}

test.each([
  [20, 5123],
  [300, 5125],
])('a model of %i squares comes back unchanged', async (n, indexType) => {
  const part = sheet(n);
  const file = await glb([part]);
  const model = read(file);
  expect(model.total).toBe(file.length);
  const { attributes, indices } = model.json.meshes[0].primitives[0];
  const order = model.json.accessors[indices];
  expect(order.componentType).toBe(indexType);
  const bytes = (await unpack(model, indices)).buffer;
  const triangles = indexType === 5123 ? new Uint16Array(bytes) : new Uint32Array(bytes);
  const corners = await unpack(model, attributes.POSITION);
  expect(described(corners, triangles)).toEqual(described(part.corners, part.triangles));
  expect(file.length).toBeLessThan(part.corners.length / 2);
});

test('parts keep their name, place and material', async () => {
  const one = sheet(2);
  const { json } = read(await glb([one, { ...one, name: 'ground_0_0', material: 'ground' }, one]));
  expect(json.nodes.map((n) => n.name)).toEqual(['town_0_0', 'ground_0_0', 'town_0_0']);
  expect(json.nodes[0].translation).toEqual([250, 3, -250]);
  expect(json.materials.map((m) => m.name)).toEqual(['town', 'ground']);
  expect(json.accessors[0].max).toEqual([128, 4, 128]);
});

test('the same model gives the same bytes', async () => {
  expect(await glb([sheet(30)])).toEqual(await glb([sheet(30)]));
});

test('textures become layers of one file with smaller copies', async () => {
  const size = 32;
  const pixels = new Uint8Array(size * size * 4 * 3).map((_, i) => (i * 7) % 256);
  const file = await textureArray(pixels, size, 3);
  const view = new DataView(file.buffer);
  expect([...file.subarray(1, 7)].map((c) => String.fromCharCode(c)).join('')).toBe('KTX 20');
  expect(view.getUint32(20, true)).toBe(size);
  expect(view.getUint32(32, true)).toBe(3); // layers
  expect(view.getUint32(40, true)).toBe(6); // 32, 16, 8, 4, 2, 1
  expect(await textureArray(pixels, size, 3)).toEqual(file);
});
