import {
  Fn,
  If,
  float,
  mix,
  normalWorldGeometry,
  positionWorld,
  smoothstep,
  texture,
  vec3,
} from 'three/tsl';
import type { Node } from 'three/webgpu';
import { spots } from '../clouds';
import { wetness, whiteness } from '../weather';

// On a dry day all of this is skipped.

/** 1 on everything that rain and snow fall on, and 0 on walls. */
const upward = () => smoothstep(0.35, 0.8, normalWorldGeometry.y);

/** Spots of many sizes, from 0 to 1. One picture of them covers this many metres. */
const noise = (metres: number) => texture(spots, positionWorld.xz.div(metres)).r;
const patches = () => noise(23).mul(0.75).add(noise(4.1).mul(0.25));

/** Where water stands: in the hollows of flat ground. */
const puddle = () =>
  smoothstep(0.58, 0.64, patches()).mul(smoothstep(0.96, 0.995, normalWorldGeometry.y));

/** Wet things are darker. */
export function rained(colour: Node<'vec3'>): Node<'vec3'> {
  return Fn(() => {
    const result = vec3(colour).toVar();
    If(wetness.greaterThan(0), () => {
      result.mulAssign(float(1).sub(wetness.mul(upward()).mul(puddle().mul(0.2).add(0.35))));
    });
    return result;
  })();
}

/** Water is smooth, above all where it stands. */
export function wetRoughness(dry: Node<'float'>): Node<'float'> {
  return Fn(() => {
    const result = float(dry).toVar();
    If(wetness.greaterThan(0), () => {
      const wet = mix(float(0.5), float(0.07), puddle());
      const share = wetness.mul(upward()).mul(whiteness.oneMinus());
      result.assign(mix(result, result.min(wet), share));
    });
    return result;
  })();
}

/** Snow lies on top of things. `holds` is the share that it covers in the end: cars and sand keep
 * it from roads. */
export function snowed(colour: Node<'vec3'>, holds: Node<'float'> = float(1)): Node<'vec3'> {
  return Fn(() => {
    const result = vec3(colour).toVar();
    If(whiteness.greaterThan(0), () => {
      const edge = whiteness.mul(holds).mul(1.3).sub(0.15).oneMinus();
      const lies = smoothstep(edge.sub(0.15), edge.add(0.15), patches()).mul(upward());
      // Trodden and driven snow is not clean.
      const snow = mix(vec3(0.5, 0.52, 0.55), vec3(0.8, 0.84, 0.9), holds);
      result.assign(mix(result, snow, lies.mul(0.94)));
    });
    return result;
  })();
}
