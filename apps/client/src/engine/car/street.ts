import streets from '@tosh/content/streets.json';
import type { Road } from '../map/plan-files';

export interface Street {
  /** Null for a street without a name on the map. */
  name: string | null;
  /** Between houses or in a yard. */
  yard: boolean;
  /** km/h */
  limit: number;
}

/** Living streets and service roads, and everything below them. */
const YARD_CLASS = 7;
/** Beside the road, a car still counts as being on it. */
const VERGE = 4;
/** At a crossing, a road across the way of the car counts as being this much further away. */
const ACROSS = 8;

const spelled: Record<string, string> = streets.names;

/** A street name as Uzbek writes it: with the letters oʻ and gʻ, whichever mark the map has. */
export function spell(name: string): string {
  const marks = /['’‘`ʻʼ]/g;
  return (
    spelled[name] ??
    name.replace(marks, (_, at: number) => (/[og]/i.test(name[at - 1] ?? '') ? 'ʻ' : 'ʼ'))
  );
}

/** The street that a car is on. Null where there is none. */
export function streetAt(roads: readonly Road[], x: number, z: number, yaw: number): Street | null {
  const [east, south] = [-Math.sin(yaw), -Math.cos(yaw)];
  let best: Road | null = null;
  let least = Infinity;
  for (const road of roads) {
    const { line, width } = road;
    for (let i = 0; i + 3 < line.length; i += 2) {
      const ax = line[i] ?? 0;
      const az = line[i + 1] ?? 0;
      const dx = (line[i + 2] ?? 0) - ax;
      const dz = (line[i + 3] ?? 0) - az;
      const length = Math.hypot(dx, dz);
      if (length < 0.1) continue;
      const along = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / length ** 2));
      const away = Math.hypot(x - ax - dx * along, z - az - dz * along);
      if (away > width / 2 + VERGE) continue;
      const turned = 1 - Math.abs(east * dx + south * dz) / length;
      if (away + turned * ACROSS >= least) continue;
      least = away + turned * ACROSS;
      best = road;
    }
  }
  if (!best) return null;
  const yard = best.roadClass >= YARD_CLASS;
  const { limits } = streets;
  return {
    name: best.name ? spell(best.name) : null,
    yard,
    limit: best.signed ?? (yard ? limits.yard : limits.town),
  };
}
