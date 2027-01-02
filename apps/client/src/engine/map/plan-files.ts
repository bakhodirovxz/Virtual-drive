/** Readers of the two small files behind the map screen: roads.bin and outlines.bin.
 * tools/mapgen/mapgen/graph_file.py and outlines.py describe every field. */

export interface Road {
  /** Number into DRIVABLE in tools/mapgen: 0 is a motorway, 8 a service road. */
  roadClass: number;
  width: number;
  /** 1 when cars go along the line only, -1 when only against it, 0 both ways. */
  oneWay: -1 | 0 | 1;
  /** As in OpenStreetMap, and empty for most yards and lanes. */
  name: string;
  /** km/h. Null when nobody has written down the sign of this street. */
  signed: number | null;
  /** x and z in turn, in metres. */
  line: Float32Array;
}

export interface Outline {
  /** Number into the manifest's `height_rules`. */
  rule: number;
  low: number;
  high: number;
  /** x and z in turn, in metres. */
  ring: Float32Array;
}

const NODE = 16;
const EDGE = 40;
const POINT = 12;
const TURN = 16;
/** The pipeline has filled in a usual speed, because the map has none. */
const SPEED_GUESSED = 32;

function open(file: ArrayBuffer, magic: string): DataView {
  const view = new DataView(file);
  const found = [0, 1, 2, 3].map((i) => String.fromCharCode(view.getUint8(i))).join('');
  if (found !== magic) throw new Error(`Expected ${magic}, found ${found}`);
  return view;
}

export function readRoads(file: ArrayBuffer): Road[] {
  const view = open(file, 'TRG1');
  const [nodes, edges] = [view.getUint32(4, true), view.getUint32(8, true)];
  const firstEdge = 32 + nodes * NODE;
  const firstPoint = firstEdge + edges * EDGE;
  const [points, turns] = [view.getUint32(12, true), view.getUint32(16, true)];
  const text = new Uint8Array(file, firstPoint + points * POINT + turns * TURN);
  const utf8 = new TextDecoder();
  return Array.from({ length: edges }, (_, i) => {
    const at = firstEdge + i * EDGE;
    const start = firstPoint + view.getUint32(at + 16, true) * POINT;
    const count = view.getUint32(at + 20, true);
    const line = new Float32Array(count * 2);
    for (let j = 0; j < count; j++) {
      line[j * 2] = view.getFloat32(start + j * POINT, true);
      line[j * 2 + 1] = view.getFloat32(start + j * POINT + 8, true);
    }
    const [forward, backward] = [view.getUint8(at + 34) > 0, view.getUint8(at + 35) > 0];
    const name = view.getUint32(at + 24, true);
    const guessed = (view.getUint8(at + 37) & SPEED_GUESSED) !== 0;
    return {
      name: utf8.decode(text.subarray(name, text.indexOf(0, name))),
      signed: guessed ? null : view.getUint8(at + 36),
      roadClass: view.getUint8(at + 32),
      width: view.getUint16(at + 38, true) / 100,
      oneWay: forward === backward ? 0 : forward ? 1 : -1,
      line,
    };
  });
}

export function readOutlines(file: ArrayBuffer): Outline[] {
  const view = open(file, 'TOL1');
  const buildings = view.getUint32(4, true);
  let point = 12 + buildings * 8;
  return Array.from({ length: buildings }, (_, i) => {
    const at = 12 + i * 8;
    const ring = new Float32Array(view.getUint16(at, true) * 2);
    for (let j = 0; j < ring.length; j++, point += 2) ring[j] = view.getInt16(point, true) / 8;
    return {
      rule: view.getUint8(at + 2),
      low: view.getInt16(at + 4, true) / 100,
      high: view.getInt16(at + 6, true) / 100,
      ring,
    };
  });
}
