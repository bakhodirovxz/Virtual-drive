import {
  attribute,
  bool,
  diffuseColor,
  float,
  hash,
  int,
  mix,
  normalLocal,
  normalWorldGeometry,
  positionWorld,
  select,
  smoothstep,
  texture,
  transformNormalToView,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { DoubleSide, MeshStandardNodeMaterial, type Node, type Texture } from 'three/webgpu';
import { lampLight, lampsOn, windowsLit } from '../night';
import { openness } from '../shade';
import { rained, snowed, wetRoughness } from './ground-weather';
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

/** Pictures of what cars drive on. */
const ROAD = new Set(['asphalt', 'paint', 'manhole']);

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
  const road = among(manifest, layer, (name) => ROAD.has(name));
  walls.colorNode = vec4(
    snowed(rained(wall.rgb.mul(mix(vec3(1), tint, wall.a))), select(road, 0.55, 1)),
    1,
  );
  walls.emissiveNode = litWindow(place, layer, wall, manifest).add(diffuseColor.rgb.mul(lampLight));
  walls.roughnessNode = wetRoughness(mix(float(0.25), float(0.95), wall.a));

  const things = create();
  const thing = picture(props);
  things.colorNode = vec4(snowed(thing.rgb.mul(tint), float(0.75)), thing.a);
  things.emissiveNode = diffuseColor.rgb.mul(lampLight);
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
  ground.colorNode = vec4(snowed(rained(mix(covers(0), covers(1), 0.45))), 1);
  ground.roughnessNode = wetRoughness(float(0.92));

  ground.emissiveNode = diffuseColor.rgb.mul(lampLight);
  if (shadows) walls.aoNode = ground.aoNode = openness;
  return { town: walls, props: things, ground };
}

/** Whether the picture on a wall is one of those that `chosen` names. */
function among(
  manifest: Manifest,
  layer: Node<'int'>,
  chosen: (name: string) => boolean,
): Node<'bool'> {
  const names = manifest.textures['town.ktx2'] ?? [];
  return names.reduce<Node<'bool'>>(
    (found, one, i) => (chosen(one) ? found.or(layer.equal(int(i))) : found),
    bool(false),
  );
}

/** Light behind some windows and shop fronts. Every window decides for itself, by its place on the
 * wall and the place of the wall, so the same windows are lit in every frame. */
function litWindow(
  place: Node<'vec2'>,
  layer: Node<'int'>,
  wall: Node<'vec4'>,
  manifest: Manifest,
): Node<'vec3'> {
  const window = among(manifest, layer, (name) => name.startsWith('window_')).toVar();
  const shop = among(manifest, layer, (name) => name === 'shopfront').toVar();
  // A picture shows two windows side by side, but only one shop.
  const cell = place.mul(select(window, 2, 1)).floor();
  // The same everywhere on one flat wall.
  const front = normalWorldGeometry.dot(positionWorld).mul(0.37).add(0.19).floor();
  const number = cell.dot(vec2(1, 61)).add(front.mul(131)).add(40000);
  const lit = hash(number).lessThan(windowsLit.mul(select(shop, 1.6, 1)));
  // Frames are nearly white and bars nearly black. What lies between is glass or a curtain.
  const light = wall.r.max(wall.g);
  const pane = wall.a
    .oneMinus()
    .mul(smoothstep(0.035, 0.07, light))
    .mul(smoothstep(0.72, 0.55, light));
  const warm = mix(vec3(1, 0.62, 0.25), vec3(1, 0.86, 0.6), hash(number.add(977)));
  const glow = warm
    .mul(pane)
    .mul(light.mul(0.8).add(0.18))
    .mul(select(shop, 0.55, 1));
  return select(window.or(shop).and(lit), glow, vec3(0)).mul(lampsOn.min(1).sqrt());
}
