export type Spot = readonly [x: number, z: number];

/** A walk along straight lines at a steady speed. */
export class Tour {
  readonly #points: readonly Spot[];
  readonly #speed: number;
  #gone = 0;

  constructor(points: readonly Spot[], speed: number) {
    this.#points = points;
    this.#speed = speed;
  }

  /** Moves on and returns the new place, with the direction of travel in radians. */
  advance(seconds: number): { x: number; z: number; yaw: number; done: boolean } {
    this.#gone += this.#speed * seconds;
    let left = this.#gone;
    for (let i = 1; i < this.#points.length; i++) {
      const [ax, az] = this.#points[i - 1] ?? [0, 0];
      const [bx, bz] = this.#points[i] ?? [0, 0];
      const length = Math.hypot(bx - ax, bz - az);
      const last = i === this.#points.length - 1;
      if (left < length || last) {
        const share = length === 0 ? 1 : Math.min(1, left / length);
        return {
          x: ax + (bx - ax) * share,
          z: az + (bz - az) * share,
          yaw: Math.atan2(ax - bx, az - bz),
          done: last && left >= length,
        };
      }
      left -= length;
    }
    throw new Error('A tour needs two points');
  }
}

/** One kilometre straight on, the way a fast car would go. */
export function straight([x, z]: Spot, yaw: number, metres = 1000): Spot[] {
  return [
    [x, z],
    [x - Math.sin(yaw) * metres, z - Math.cos(yaw) * metres],
  ];
}

/** Past all four corners of the map, and back to the start. */
export function around(
  start: Spot,
  bounds: { west: number; south: number; east: number; north: number },
): Spot[] {
  const [x, z] = [(bounds.west + bounds.east) / 2, -(bounds.north + bounds.south) / 2];
  const [dx, dz] = [(bounds.east - bounds.west) * 0.4, (bounds.north - bounds.south) * 0.4];
  return [start, [x - dx, z - dz], [x + dx, z - dz], [x + dx, z + dz], [x - dx, z + dz], start];
}
