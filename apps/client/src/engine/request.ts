import { DAYTIMES, type Daytime } from './daytime';
import { WEATHER_CHOICES, type WeatherChoice } from './weather';

/** What the address of the page asks for. Everything is optional. */
export interface Request {
  /** `floor` and `bench` need no map. */
  scene: 'town' | 'floor' | 'bench';
  /** Records the scene for this long and stores `window.benchResult`. 0 turns it off. */
  measureSeconds: number;
  /** `drive` goes 1 km at 120 km/h, `map` flies round the whole map. Stores `tourResult`. */
  tour: 'drive' | 'map' | null;
  /** Where to start: metres east, north and above the ground, then heading and pitch. */
  at: readonly [east: number, north: number, height: number, heading: number, pitch: number] | null;
  /** Share of the screen's pixels along each side that is drawn. Helps a machine without a GPU. */
  resolution: number;
  /** Shows the numbers of the renderer and where the heights of the buildings come from. */
  debug: boolean;
  /** The time of day, instead of the one chosen in the menu. */
  time: Daytime | null;
  /** The weather, instead of the one chosen in the menu. */
  weather: WeatherChoice | null;
}

/** A plain visit to the town starts with the menu. A test, a tour and a given place do not. */
export function wantsMenu({ scene, tour, at, measureSeconds }: Request): boolean {
  return scene === 'town' && !tour && !at && measureSeconds === 0;
}

export function readRequest(search: string): Request {
  const query = new URLSearchParams(search);
  const scene = query.get('scene');
  const seconds = Number(query.get('measure'));
  const tour = query.get('tour');
  const numbers = (query.get('at') ?? '').split(',').map(Number);
  const [east = 0, north = 0, height = 5, heading = 0, pitch = 0] = numbers;
  const resolution = Number(query.get('resolution'));
  const plain = scene === 'bench' || scene === 'floor';
  return {
    scene: plain ? scene : 'town',
    measureSeconds: seconds > 0 ? Math.min(seconds, 600) : 0,
    tour: tour === 'drive' || tour === 'map' ? tour : null,
    at:
      numbers.length >= 2 && numbers.every(Number.isFinite)
        ? [east, north, height, heading, pitch]
        : null,
    resolution: resolution > 0 ? Math.min(Math.max(resolution, 0.1), 1) : 1,
    debug: plain || query.has('debug'),
    time: DAYTIMES.find((time) => time === query.get('time')) ?? null,
    weather: WEATHER_CHOICES.find((name) => name === query.get('weather')) ?? null,
  };
}
