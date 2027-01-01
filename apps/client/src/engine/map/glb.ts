import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

/** One mesh of a tile, as plain arrays that a worker can hand over without copying. */
export interface Part {
  name: string;
  material: string;
  origin: [number, number, number];
  /** Metres from `origin`. */
  positions: Float32Array;
  /** Four numbers for each corner, the last one unused. */
  normals: Int8Array;
  /** Steps of 1/256 picture. */
  uvs: Int16Array;
  /** Red, green, blue, and the layer of the texture array. */
  colours: Uint8Array;
  indices: Uint16Array | Uint32Array;
  /** Box around the corners: smallest x, y, z, then largest. */
  box: [number, number, number, number, number, number];
}

interface Packed {
  buffer: number;
  byteOffset?: number;
  byteLength: number;
  byteStride: number;
  count: number;
  mode: 'ATTRIBUTES' | 'TRIANGLES';
  filter?: string;
}

interface Gltf {
  nodes: {
    name: string;
    mesh: number;
    translation: [number, number, number];
    scale: [number, number, number];
  }[];
  meshes: {
    primitives: [{ attributes: { POSITION: number }; indices: number; material: number }];
  }[];
  materials: { name: string }[];
  accessors: {
    bufferView: number;
    count: number;
    componentType: number;
    min?: [number, number, number];
    max?: [number, number, number];
  }[];
  bufferViews: { byteLength: number; extensions: { KHR_meshopt_compression: Packed } }[];
}

const MAGIC = 0x46546c67;
/** Bytes of one corner: place i16 x 4, normal i8 x 4, uv i16 x 2, colour u8 x 4. */
const STRIDE = 20;
const WIDE_INDEX = 5125;

/**
 * Reads the files that `tools/mapgen/pack/glb.mjs` writes, and no other glTF. The general
 * loader of three.js would upload every corner three times, once for each number type in it.
 */
export async function readGlb(file: ArrayBuffer): Promise<Part[]> {
  await MeshoptDecoder.ready;
  const head = new DataView(file);
  if (file.byteLength < 28 || head.getUint32(0, true) !== MAGIC) throw new Error('Not a GLB file');
  const textSize = head.getUint32(12, true);
  const gltf = JSON.parse(new TextDecoder().decode(new Uint8Array(file, 20, textSize))) as Gltf;
  const data = new Uint8Array(file, 28 + textSize);

  const unpack = (index: number): Uint8Array => {
    const view = at(gltf.bufferViews, index).extensions.KHR_meshopt_compression;
    const start = view.byteOffset ?? 0;
    const source = data.subarray(start, start + view.byteLength);
    const target = new Uint8Array(view.count * view.byteStride);
    MeshoptDecoder.decodeGltfBuffer(
      target,
      view.count,
      view.byteStride,
      source,
      view.mode,
      view.filter ?? 'NONE',
    );
    return target;
  };

  return gltf.nodes.map(({ name, mesh, translation, scale }) => {
    const [primitive] = at(gltf.meshes, mesh).primitives;
    const place = at(gltf.accessors, primitive.attributes.POSITION);
    const order = at(gltf.accessors, primitive.indices);
    const corners = unpack(place.bufferView);
    const triangles = unpack(order.bufferView);
    const { min = [0, 0, 0], max = [0, 0, 0] } = place;
    const [sx, sy, sz] = scale;
    return {
      name,
      material: at(gltf.materials, primitive.material).name,
      origin: translation,
      ...split(corners, place.count, scale),
      indices:
        order.componentType === WIDE_INDEX
          ? new Uint32Array(triangles.buffer)
          : new Uint16Array(triangles.buffer),
      box: [min[0] * sx, min[1] * sy, min[2] * sz, max[0] * sx, max[1] * sy, max[2] * sz],
    };
  });
}

function at<T>(list: readonly T[], index: number): T {
  const item = list[index];
  if (item === undefined) throw new Error('The GLB file points to something missing');
  return item;
}

/** Pulls the interleaved corners apart into one array for each purpose. */
function split(corners: Uint8Array, count: number, [sx, sy, sz]: [number, number, number]) {
  const shorts = new Int16Array(corners.buffer);
  const positions = new Float32Array(count * 3);
  const normals = new Int8Array(count * 4);
  const uvs = new Int16Array(count * 2);
  const colours = new Uint8Array(count * 4);
  const bytes = new Int8Array(corners.buffer);
  for (let i = 0; i < count; i++) {
    const from = i * STRIDE;
    const short = from / 2;
    positions[i * 3] = (shorts[short] ?? 0) * sx;
    positions[i * 3 + 1] = (shorts[short + 1] ?? 0) * sy;
    positions[i * 3 + 2] = (shorts[short + 2] ?? 0) * sz;
    for (let j = 0; j < 4; j++) {
      normals[i * 4 + j] = bytes[from + 8 + j] ?? 0;
      colours[i * 4 + j] = corners[from + 16 + j] ?? 0;
    }
    uvs[i * 2] = shorts[short + 6] ?? 0;
    uvs[i * 2 + 1] = shorts[short + 7] ?? 0;
  }
  return { positions, normals, uvs, colours };
}

export function byteSize(part: Part): number {
  const { positions, normals, uvs, colours, indices } = part;
  return [positions, normals, uvs, colours, indices].reduce((sum, a) => sum + a.byteLength, 0);
}
