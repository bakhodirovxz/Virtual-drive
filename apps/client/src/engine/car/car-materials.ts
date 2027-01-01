import {
  CanvasTexture,
  DoubleSide,
  MeshStandardNodeMaterial,
  SRGBColorSpace,
  type Node,
} from 'three/webgpu';
import {
  attribute,
  color,
  float,
  mix,
  normalView,
  positionViewDirection,
  reflectVector,
  smoothstep,
  uniform,
  vec3,
} from 'three/tsl';
import { linear } from './car-shape';
import { GLOW } from './shape';

/** Brightness of the lamps when they are on. */
const LIT = 3.5;

/** What a smooth surface shows of an invented street: sky, dark trees and houses, and asphalt.
 * Much cheaper than a real picture of the surroundings, and the town has none. */
function surroundings(): Node<'vec3'> {
  const { x, y, z } = reflectVector;
  const sky = mix(color(0xe9eef0), color(0x5f92c6), smoothstep(0.1, 0.8, y));
  const street = mix(color(0x2b2a28), color(0x8a877f), smoothstep(-0.6, -0.02, y));
  const along = x.mul(5).add(z.mul(2)).sin();
  const waves = along.mul(z.mul(6).sub(x.mul(2)).sin());
  const roofs = waves.mul(0.05).add(0.13);
  const houses = mix(color(0x4a4c45), color(0x2c3527), waves.mul(0.5).add(0.5));
  const upper = mix(houses, sky, smoothstep(roofs.sub(0.05), roofs.add(0.05), y));
  return mix(street, upper, smoothstep(-0.02, 0.02, y));
}

/** How much a surface mirrors. `least` is its share when seen straight on. */
function mirrored(least: Node<'float'>): Node<'float'> {
  const facing = normalView.dot(positionViewDirection).clamp(0, 1);
  return float(1).sub(facing).pow(5).mul(float(1).sub(least)).add(least);
}

/** The materials of one car, and the few things about them that change while driving. */
export class CarMaterials {
  readonly paint = new MeshStandardNodeMaterial({ roughness: 0.3 });
  readonly parts = new MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.45 });
  readonly glass = new MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.12 });
  readonly plates: MeshStandardNodeMaterial;
  readonly #braking = uniform(0);
  readonly #reversing = uniform(0);

  /** `clear` shows the inside of the car through its windows. */
  constructor(plate: string, clear: boolean) {
    this.plates = new MeshStandardNodeMaterial({ map: plateTexture(plate), roughness: 0.5 });
    // The car is open below and has thin edges, where light would get into its shadow.
    for (const material of this.#all()) material.shadowSide = DoubleSide;
    const around = surroundings();
    this.paint.emissiveNode = around.mul(mirrored(float(0.045)));

    const shine = attribute<'float'>('shine', 'float');
    const share = mirrored(float(0.05));
    if (clear) {
      // Light from behind passes, and what the glass mirrors is added on top.
      const holds = shine.add(share).clamp(0, 1);
      this.glass.transparent = true;
      this.glass.depthWrite = false;
      this.glass.opacityNode = holds;
      this.glass.emissiveNode = around.mul(share).div(holds);
    } else this.glass.emissiveNode = around.mul(mirrored(float(0.14)));

    const glow = attribute<'float'>('glow', 'float');
    const on = mix(
      float(0),
      mix(this.#braking, this.#reversing, glow.sub(GLOW.braking).clamp(0, 1)),
      glow.clamp(0, 1),
    );
    // Dull things have no shine at all, not even at their edges.
    const glossy = mirrored(shine).mul(shine.mul(12).clamp(0, 1));
    const lit = vec3(attribute<'vec3'>('color', 'vec3')).mul(on).mul(LIT);
    this.parts.emissiveNode = lit.add(around.mul(glossy));
  }

  #all() {
    return [this.paint, this.parts, this.glass, this.plates];
  }

  setColour(hex: string): void {
    this.paint.color.setRGB(...linear(hex));
  }

  setLamps(braking: boolean, reversing: boolean): void {
    this.#braking.value = Number(braking);
    this.#reversing.value = Number(reversing);
  }

  dispose(): void {
    this.plates.map?.dispose();
    for (const material of this.#all()) material.dispose();
  }
}

/** A number plate: the region on the left of a line, and the number on its right. */
function plateTexture(text: string): CanvasTexture {
  const canvas = document.createElement('canvas');
  const [width, height] = [(canvas.width = 512), (canvas.height = 112)];
  const pen = canvas.getContext('2d');
  if (pen) {
    pen.fillStyle = '#eceeec';
    pen.fillRect(0, 0, width, height);
    pen.strokeStyle = pen.fillStyle = '#16181a';
    pen.lineWidth = 5;
    pen.strokeRect(6, 6, width - 12, height - 12);
    pen.fillRect(104, 6, 5, height - 12);
    pen.textAlign = 'center';
    pen.textBaseline = 'middle';
    const [region = '', ...number] = text.split(' ');
    pen.font = 'bold 70px Arial, sans-serif';
    pen.fillText(region, 56, height / 2 + 5, 80);
    pen.font = 'bold 84px Arial, sans-serif';
    pen.fillText(number.join(' '), 308, height / 2 + 6, 370);
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}
