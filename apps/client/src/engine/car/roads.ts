import type { Road } from '../map/plan-files';

export interface Lane {
  x: number;
  z: number;
  /** 0 looks north, and it grows to the left, like the yaw of a camera. */
  yaw: number;
}

/** Service roads and below have no lanes worth speaking of. */
const WIDE_ENOUGH = 5.5;

/** The right-hand lane closest to a place. `yaw` picks the direction on a two-way road: the one
 * that is closer to where the car looks already. */
export function nearestLane(roads: readonly Road[], x: number, z: number, yaw = 0): Lane | null {
  let best: Lane | null = null;
  let least = Infinity;
  for (const { line, width, oneWay } of roads) {
    for (let i = 0; i + 3 < line.length; i += 2) {
      const [ax = 0, az = 0, bx = 0, bz = 0] = line.subarray(i, i + 4);
      let [dx, dz] = [bx - ax, bz - az];
      const length = Math.hypot(dx, dz);
      if (length < 0.1) continue;
      [dx, dz] = [dx / length, dz / length];
      const along = Math.min(length, Math.max(0, (x - ax) * dx + (z - az) * dz));
      const [px, pz] = [ax + dx * along, az + dz * along];
      const away = Math.hypot(x - px, z - pz);
      if (away >= least) continue;
      least = away;
      const looksBack = -Math.sin(yaw) * dx - Math.cos(yaw) * dz < 0;
      const turn = oneWay === 0 ? (looksBack ? -1 : 1) : oneWay;
      const aside = oneWay === 0 && width > WIDE_ENOUGH ? width / 4 : 0;
      [dx, dz] = [dx * turn, dz * turn];
      best = { x: px - dz * aside, z: pz + dx * aside, yaw: Math.atan2(-dx, -dz) };
    }
  }
  return best;
}
