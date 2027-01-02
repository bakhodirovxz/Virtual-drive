import { CAR_NAMES, type CarName } from './car/cars';

/** What is kept in the browser between two visits. Later the server keeps the real one. */
export interface SavedGame {
  /** Of the map. A place means nothing on another map. */
  area: string;
  car: CarName;
  /** The chosen paint of each car, counted from 0. */
  paints: Partial<Record<CarName, number>>;
  x: number;
  z: number;
  /** 0 looks north, and it grows to the left. */
  yaw: number;
  /** What the clock of the town showed. */
  hour?: number;
  /** Where the player stands, when not in the car. */
  walk?: { x: number; z: number; yaw: number };
}

/** Anybody can edit the storage of a browser, and old versions may have written it. */
export function readGame(text: string | null): SavedGame | null {
  let found: Partial<Record<keyof SavedGame, unknown>> | null;
  try {
    found = JSON.parse(text ?? 'null') as typeof found;
  } catch {
    return null;
  }
  if (!found || typeof found !== 'object') return null;
  const { area, x, z, yaw } = found;
  const car = CAR_NAMES.find((name) => name === found.car);
  if (!car || typeof area !== 'string') return null;
  if (!isNumber(x) || !isNumber(z) || !isNumber(yaw)) return null;
  const given = Object(found.paints) as Record<string, unknown>;
  const paints: SavedGame['paints'] = {};
  for (const name of CAR_NAMES) {
    const paint = given[name];
    if (isNumber(paint) && Number.isInteger(paint) && paint >= 0) paints[name] = paint;
  }
  const game: SavedGame = { area, car, paints, x, z, yaw };
  const { hour } = found;
  if (isNumber(hour) && hour >= 0 && hour < 24) game.hour = hour;
  const walk = Object(found.walk) as Record<string, unknown>;
  if (isNumber(walk.x) && isNumber(walk.z) && isNumber(walk.yaw))
    game.walk = { x: walk.x, z: walk.z, yaw: walk.yaw };
  return game;
}

function isNumber(value: unknown): value is number {
  return Number.isFinite(value);
}
