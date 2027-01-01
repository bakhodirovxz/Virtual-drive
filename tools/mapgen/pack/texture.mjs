import { NodeBasisEncoder } from 'ktx2-encoder';

const ARRAY = 1; // cBASISTexType2DArray
const RAW = 0; // plain red, green, blue, alpha

/**
 * One KTX2 file with all pictures as layers, each with its smaller copies. ETC1S keeps the
 * download small, and the graphics card reads it without unpacking to full size.
 */
export async function textureArray(pixels, size, layers) {
  const basis = await new NodeBasisEncoder().init();
  const encoder = new basis.BasisEncoder();
  try {
    encoder.setStatusOutput(false);
    encoder.setTexType(ARRAY);
    encoder.setCreateKTX2File(true);
    encoder.setKTX2AndBasisSRGBTransferFunc(true);
    encoder.setPerceptual(true);
    encoder.setUASTC(false);
    encoder.setETC1SCompressionLevel(1);
    encoder.setQualityLevel(190);
    encoder.setMipGen(true);
    encoder.setMipSRGB(true);
    encoder.setForceAlpha(true);
    const one = size * size * 4;
    for (let i = 0; i < layers; i++) {
      encoder.setSliceSourceImage(i, pixels.slice(i * one, (i + 1) * one), size, size, RAW);
    }
    const room = new Uint8Array(pixels.length);
    const length = encoder.encode(room);
    if (length === 0) throw new Error('The texture encoder failed');
    return room.slice(0, length);
  } finally {
    encoder.delete();
  }
}
