import { DoubleSide, MeshStandardNodeMaterial, type Node } from 'three/webgpu';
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

/** What a smooth surface shows of an invented sky and street. Much cheaper than a real picture
 * of the surroundings, and the town has none. `least` is its share when seen straight on. */
function reflection(least: number): Node<'vec3'> {
  const { y } = reflectVector;
  const sky = mix(color(0xdfe8ee), color(0x6f9cc8), smoothstep(0.05, 0.75, y));
  const street = mix(color(0x34322f), color(0x85827c), smoothstep(-0.5, -0.02, y));
  const around = mix(street, sky, smoothstep(-0.03, 0.05, y));
  const facing = normalView.dot(positionViewDirection).clamp(0, 1);
  return around.mul(
    float(1)
      .sub(facing)
      .pow(5)
      .mul(1 - least)
      .add(least),
  );
}

/** The materials of one car, and the few things about them that change while driving. */
export class CarMaterials {
  readonly paint = new MeshStandardNodeMaterial({ roughness: 0.38 });
  readonly parts = new MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.5 });
  readonly glass = new MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.15 });
  readonly #braking = uniform(0);
  readonly #reversing = uniform(0);

  constructor() {
    // The car is open below and has thin edges, where light would get into its shadow.
    for (const material of [this.paint, this.parts, this.glass]) material.shadowSide = DoubleSide;
    this.paint.emissiveNode = reflection(0.045);
    this.glass.emissiveNode = reflection(0.14);
    const glow = attribute<'float'>('glow', 'float');
    const on = mix(
      float(0),
      mix(this.#braking, this.#reversing, glow.sub(GLOW.braking).clamp(0, 1)),
      glow.clamp(0, 1),
    );
    this.parts.emissiveNode = vec3(attribute<'vec3'>('color', 'vec3')).mul(on).mul(LIT);
  }

  setColour(hex: string): void {
    this.paint.color.setRGB(...linear(hex));
  }

  setLamps(braking: boolean, reversing: boolean): void {
    this.#braking.value = Number(braking);
    this.#reversing.value = Number(reversing);
  }

  dispose(): void {
    for (const material of [this.paint, this.parts, this.glass]) material.dispose();
  }
}
