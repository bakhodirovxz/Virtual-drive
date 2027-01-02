import {
  attribute,
  float,
  int,
  mix,
  normalLocal,
  positionWorld,
  texture,
  transformNormalToView,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { DoubleSide, MeshStandardNodeMaterial, type Texture } from 'three/webgpu';
import { openness } from '../shade';
import type { Manifest } from './manifest';

export type MaterialName = 'town' | 'props' | 'ground';
export type Materials = Record<MaterialName, MeshStandardNodeMaterial>;

/** uv arrives as a number between -1 and 1, and counts steps of 1/256 picture. */
const UV_SCALE = 32767 / 256;
/** Metres that one picture of open ground covers, close by and from far away. */
const COVER_SIZE: Record<string, readonly [near: number, far: number]> = {
  grass: [4, 31],
  dirt: [4, 31],
  field: [5, 5],
  paved: [5, 5],
};

/** One material for everything of its kind, so the renderer rarely has to switch. */
export function createMaterials(
  town: Texture,
  props: Texture,
  manifest: Manifest,
  shadows: boolean,
): Materials {
  const colour = attribute<'vec4'>('color', 'vec4');
  const layer = varying(colour.w.mul(255)).add(0.5).toInt();
  const place = uv().mul(UV_SCALE);
  const picture = (sheet: Texture) =>
    texture(sheet, vec2(place.x, place.y.oneMinus())).depth(layer);
  const tint = colour.xyz.pow(2.2);
  const create = () => new MeshStandardNodeMaterial({ roughness: 0.92, metalness: 0 });

  const walls = create();
  const wall = picture(town);
  // Where the picture is see-through it keeps its own colour: glass, metal, curtains.
  walls.colorNode = vec4(wall.rgb.mul(mix(vec3(1), tint, wall.a)), 1);
  walls.roughnessNode = mix(float(0.25), float(0.95), wall.a);

  const things = create();
  const thing = picture(props);
  things.colorNode = vec4(thing.rgb.mul(tint), thing.a);
  things.alphaTest = 0.4;
  things.side = DoubleSide;
  // Leaves are lit like the crown they belong to, from whichever side they are seen.
  things.normalNode = transformNormalToView(normalLocal);

  const ground = create();
  const layers = manifest.textures['town.ktx2'] ?? [];
  const covers = (far: 0 | 1) =>
    manifest.ground_covers
      .map((name, i) => {
        const size = COVER_SIZE[name]?.[far] ?? 5;
        const share = [colour.x, colour.y, colour.z, colour.w][i] ?? float(0);
        const sample = texture(town, positionWorld.xz.div(size));
        return sample.depth(int(layers.indexOf(name))).rgb.mul(share);
      })
      .reduce((sum, part) => sum.add(part));
  // Two sizes of the same picture on top of each other hide that it repeats.
  ground.colorNode = vec4(mix(covers(0), covers(1), 0.45), 1);

  if (shadows) walls.aoNode = ground.aoNode = openness;
  return { town: walls, props: things, ground };
}
