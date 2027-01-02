import {
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  RedFormat,
  RepeatWrapping,
} from 'three/webgpu';

const SIZE = 256;
const COARSEST = 4;
const OCTAVES = 6;

/** A number between 0 and 1 that is always the same for the same corner. */
function chance(x: number, y: number, octave: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7 + octave * 74.7) * 43758.5453;
  return n - Math.floor(n);
}

/** Soft spots of many sizes whose edges fit together. Values go from 0 to 1. */
export function cloudNoise(size = SIZE): Uint8Array<ArrayBuffer> {
  const sum = new Float32Array(size * size);
  let [low, high] = [Infinity, -Infinity];
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      let value = 0;
      for (let octave = 0; octave < OCTAVES; octave++) {
        const cells = COARSEST * 2 ** octave;
        const [u, v] = [(x / size) * cells, (y / size) * cells];
        const [cx, cy] = [Math.floor(u), Math.floor(v)];
        const ease = (t: number) => t * t * (3 - 2 * t);
        const [sx, sy] = [ease(u - cx), ease(v - cy)];
        const at = (i: number, j: number) => chance((cx + i) % cells, (cy + j) % cells, octave);
        const top = at(0, 0) + (at(1, 0) - at(0, 0)) * sx;
        const bottom = at(0, 1) + (at(1, 1) - at(0, 1)) * sx;
        value += (top + (bottom - top) * sy) * 0.5 ** octave;
      }
      sum[y * size + x] = value;
      low = Math.min(low, value);
      high = Math.max(high, value);
    }
  return Uint8Array.from(sum, (value) => Math.round(((value - low) / (high - low)) * 255));
}

/** Clouds in the sky, and puddles and snow on the ground. All engines share it. */
export const spots = spotTexture();

function spotTexture(): DataTexture {
  const texture = new DataTexture(cloudNoise(), SIZE, SIZE, RedFormat);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}
