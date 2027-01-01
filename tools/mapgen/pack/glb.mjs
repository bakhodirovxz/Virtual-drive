import { MeshoptEncoder } from 'meshoptimizer';

const STRIDE = 20; // bytes of one corner, see CORNER in mapgen/tiles.py
const SCALE = [1 / 64, 1 / 512, 1 / 64]; // metres for each step, see STEPS there
const EXTENSION = 'KHR_meshopt_compression';
const padded = (length) => Math.ceil(length / 4) * 4;

/**
 * One binary glTF file. Every part is a node with its own place, and one interleaved block of
 * corners: position, normal, texture place and colour. The fourth colour number is the layer of
 * the texture array.
 */
export async function glb(parts) {
  await MeshoptEncoder.ready;
  const json = {
    asset: { version: '2.0', generator: 'mapgen' },
    extensionsUsed: ['KHR_mesh_quantization', EXTENSION],
    extensionsRequired: ['KHR_mesh_quantization', EXTENSION],
    scene: 0,
    scenes: [{ nodes: parts.map((_, i) => i) }],
    nodes: [],
    meshes: [],
    materials: [],
    accessors: [],
    bufferViews: [],
    buffers: [
      { byteLength: 0 },
      // Where the loader unpacks to. It is never stored.
      { byteLength: 0, extensions: { [EXTENSION]: { fallback: true } } },
    ],
  };
  const chunks = [];
  let packedSize = 0;
  let plainSize = 0;

  const view = (bytes, count, byteStride, mode, target) => {
    // Version 1 is the newer and smaller coding, which only the KHR extension allows.
    const packed = MeshoptEncoder.encodeGltfBuffer(bytes, count, byteStride, mode, 1);
    const block = new Uint8Array(padded(packed.length));
    block.set(packed);
    json.bufferViews.push({
      buffer: 1,
      byteOffset: plainSize,
      byteLength: bytes.length,
      ...(mode === 'ATTRIBUTES' && { byteStride }),
      target,
      extensions: {
        [EXTENSION]: {
          buffer: 0,
          byteOffset: packedSize,
          byteLength: packed.length,
          byteStride,
          count,
          mode,
        },
      },
    });
    chunks.push(block);
    packedSize += block.length;
    plainSize += padded(bytes.length);
    return json.bufferViews.length - 1;
  };

  for (const { name, material, origin, corners, triangles } of parts) {
    const indices = triangles.slice();
    const [remap, count] = MeshoptEncoder.reorderMesh(indices, true, true);
    const sorted = new Uint8Array(count * STRIDE);
    for (let i = 0; i < remap.length; i++) {
      if (remap[i] !== 0xffffffff) {
        sorted.set(corners.subarray(i * STRIDE, (i + 1) * STRIDE), remap[i] * STRIDE);
      }
    }
    const small = count <= 65535;
    const order = small ? new Uint16Array(indices) : indices;
    const orderBytes = new Uint8Array(order.buffer, order.byteOffset, order.byteLength);
    const cornerView = view(sorted, count, STRIDE, 'ATTRIBUTES', 34962);
    const orderView = view(orderBytes, indices.length, small ? 2 : 4, 'TRIANGLES', 34963);

    const places = new Int16Array(sorted.buffer);
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < count; i++) {
      for (let axis = 0; axis < 3; axis++) {
        const value = places[(i * STRIDE) / 2 + axis];
        min[axis] = Math.min(min[axis], value);
        max[axis] = Math.max(max[axis], value);
      }
    }
    const first = json.accessors.length;
    const at = { bufferView: cornerView, count };
    json.accessors.push(
      { ...at, byteOffset: 0, componentType: 5122, type: 'VEC3', min, max },
      { ...at, byteOffset: 8, componentType: 5120, type: 'VEC3', normalized: true },
      { ...at, byteOffset: 12, componentType: 5122, type: 'VEC2' },
      { ...at, byteOffset: 16, componentType: 5121, type: 'VEC4', normalized: true },
      {
        bufferView: orderView,
        componentType: small ? 5123 : 5125,
        count: indices.length,
        type: 'SCALAR',
      },
    );
    if (!json.materials.some((m) => m.name === material)) json.materials.push({ name: material });
    json.nodes.push({ name, mesh: json.meshes.length, translation: origin, scale: SCALE });
    json.meshes.push({
      primitives: [
        {
          attributes: {
            POSITION: first,
            NORMAL: first + 1,
            TEXCOORD_0: first + 2,
            COLOR_0: first + 3,
          },
          indices: first + 4,
          material: json.materials.findIndex((m) => m.name === material),
        },
      ],
    });
  }
  json.buffers[0].byteLength = packedSize;
  json.buffers[1].byteLength = plainSize;

  const text = new TextEncoder().encode(JSON.stringify(json));
  const textSize = padded(text.length);
  const file = new Uint8Array(12 + 8 + textSize + 8 + packedSize).fill(0x20, 20, 20 + textSize);
  const header = new DataView(file.buffer);
  const words = [0x46546c67, 2, file.length, textSize, 0x4e4f534a];
  words.forEach((word, i) => header.setUint32(i * 4, word, true));
  file.set(text, 20);
  header.setUint32(20 + textSize, packedSize, true);
  header.setUint32(24 + textSize, 0x004e4942, true);
  let offset = 28 + textSize;
  for (const chunk of chunks) {
    file.set(chunk, offset);
    offset += chunk.length;
  }
  return file;
}
