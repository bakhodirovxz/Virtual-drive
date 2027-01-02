import { renderGroup, uniform } from 'three/tsl';

export const SEASONS = ['spring', 'summer', 'autumn', 'winter'] as const;
export type Season = (typeof SEASONS)[number];

/** The day of the year that stands for each season. The path of the sun follows from it. */
export const SEASON_DAYS: Record<Season, number> = {
  spring: 110,
  summer: 190,
  autumn: 300,
  winter: 15,
};

/** 1 in that season, for the materials of trees and grass. */
export const autumn = uniform(0).setGroup(renderGroup);
export const winter = uniform(0).setGroup(renderGroup);

/** The season on this date, north of the equator. */
export function seasonOn(date: Date): Season {
  return SEASONS[Math.floor(((date.getMonth() + 10) % 12) / 3)] ?? 'summer';
}
