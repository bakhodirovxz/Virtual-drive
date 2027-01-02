import {
  Fn,
  If,
  float,
  hash,
  mix,
  positionWorld,
  select,
  smoothstep,
  texture,
  vec2,
  vec3,
} from 'three/tsl';
import type { Node } from 'three/webgpu';
import { spots } from '../clouds';
import { autumn, winter } from '../season';

// In spring and summer all of this is skipped. Shadows are drawn with it, too.

const brightness = (colour: Node<'vec3'>) => colour.dot(vec3(0.3, 0.55, 0.15));

/** Leaves turn yellow and red in autumn. In winter only dry twigs are left of them. */
export function leafColour(colour: Node<'vec3'>): Node<'vec3'> {
  return Fn(() => {
    const result = vec3(colour).toVar();
    If(autumn.add(winter).greaterThan(0), () => {
      const light = brightness(result).toVar();
      // Neighbours differ, because no two trees turn on the same day.
      const which = smoothstep(0.35, 0.65, texture(spots, positionWorld.xz.div(190)).r);
      const turned = mix(vec3(2.6, 2.05, 0.3), vec3(2.6, 1.3, 0.28), which).mul(light);
      const twigs = vec3(1.25, 1.02, 0.84).mul(light);
      result.assign(mix(mix(result, turned, autumn.mul(0.85)), twigs, winter));
    });
    return result;
  })();
}

/** The share of a leaf picture that is still there, made of thin lines like twigs. */
export function leavesLeft(place: Node<'vec2'>, whole: Node<'bool'>): Node<'float'> {
  return Fn(() => {
    const result = float(1).toVar();
    If(winter.greaterThan(0), () => {
      const cells = place.mul(select(whole, 90, 26)).toVar();
      const bent = cells.add(cells.yx.mul(0.6).sin().mul(1.3)).toVar();
      const twigs = bent.x
        .sin()
        .mul(bent.y.mul(0.35).add(bent.x.mul(0.2)).sin())
        .abs();
      const grain = hash(cells.floor().dot(vec2(1, 57)).add(9000)).mul(0.25);
      result.assign(mix(float(1), smoothstep(0.3, 0.16, twigs.add(grain)), winter));
    });
    return result;
  })();
}

/** Grass dries in autumn and is straw in winter. */
export function grassColour(colour: Node<'vec3'>): Node<'vec3'> {
  const straw = vec3(1.55, 1.2, 0.72).mul(brightness(colour));
  return mix(colour, straw, autumn.mul(0.45).add(winter.mul(0.85)));
}
