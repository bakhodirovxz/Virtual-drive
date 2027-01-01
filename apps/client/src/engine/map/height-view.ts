import { BufferAttribute, BufferGeometry, Color, ShapeUtils, Vector2 } from 'three/webgpu';
import type { Outline } from './plan-files';
import type { Tile } from './planner';

/** One colour for each way a building got its height. The legend in the UI uses them too. */
export const HEIGHT_COLOURS: Record<string, string> = {
  osm_height: '#1fa055',
  osm_levels: '#2f7de1',
  overture_height: '#12b5b0',
  overture_levels: '#8e5bd6',
  estimate: '#f08a24',
};

/** The coloured box stands this far outside the real walls, so both never mix. */
const LARGER = 0.15;
const HIGHER = 3.2; // most roofs rise this far above the eaves

/** Sorts outlines into the tiles that hold their first corner. */
export function byTile(outlines: readonly Outline[], tileSize: number): Map<string, Outline[]> {
  const sorted = new Map<string, Outline[]>();
  for (const outline of outlines) {
    const [x = 0, z = 0] = outline.ring;
    const id = `${Math.floor(x / tileSize)}_${Math.floor(-z / tileSize)}`;
    const list = sorted.get(id);
    if (list) list.push(outline);
    else sorted.set(id, [outline]);
  }
  return sorted;
}

/** Plain boxes around the buildings of a tile, coloured by where the height came from. */
export function heightBoxes(tile: Tile, outlines: readonly Outline[], rules: readonly string[]) {
  const positions: number[] = [];
  const colours: number[] = [];
  const colour = new Color();
  const [ox, , oz] = tile.origin;
  for (const { ring, low, high, rule } of outlines) {
    colour.set(HEIGHT_COLOURS[rules[rule] ?? ''] ?? '#ffffff');
    const corners = enlarged(ring).map((p) => p.set(p.x - ox, p.y - oz));
    const top = high + HIGHER;
    const add = (p: Vector2, y: number, light: number) => {
      positions.push(p.x, y, p.y);
      colours.push(colour.r * light, colour.g * light, colour.b * light);
    };
    corners.forEach((a, i) => {
      const b = corners[(i + 1) % corners.length] ?? a;
      const light = 0.55 + 0.3 * Math.abs(Math.cos(Math.atan2(b.y - a.y, b.x - a.x)));
      for (const [p, y] of [
        [a, low],
        [b, low],
        [b, top],
        [a, low],
        [b, top],
        [a, top],
      ] as const)
        add(p, y, light);
    });
    for (const face of ShapeUtils.triangulateShape(corners, []))
      for (const i of face) add(corners[i] ?? new Vector2(), top, 1);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  geometry.setAttribute('color', new BufferAttribute(new Float32Array(colours), 3));
  return geometry;
}

/** Moves every corner a little away from the middle of its two sides. */
function enlarged(ring: Float32Array): Vector2[] {
  const points = Array.from(
    { length: ring.length / 2 },
    (_, i) => new Vector2(ring[i * 2], ring[i * 2 + 1]),
  );
  const outward = ShapeUtils.isClockWise(points) ? 1 : -1;
  return points.map((p, i) => {
    const before = points[(i + points.length - 1) % points.length] ?? p;
    const after = points[(i + 1) % points.length] ?? p;
    const along = after.clone().sub(before).normalize();
    return new Vector2(p.x - along.y * LARGER * outward, p.y + along.x * LARGER * outward);
  });
}
