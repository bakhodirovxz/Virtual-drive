import { expect, it } from 'vitest';
import { readGame, type SavedGame } from './saved-game';

const game: SavedGame = {
  area: 'yangiyol',
  car: 'karvon',
  paints: { karvon: 3 },
  x: -216,
  z: -771.5,
  yaw: 1.2,
};

it('reads back what was saved', () => {
  expect(readGame(JSON.stringify(game))).toEqual(game);
});

it('starts anew when the saved game is missing or broken', () => {
  for (const text of [null, '', '{', 'null', '5', '[]', '{}']) expect(readGame(text)).toBeNull();
  for (const wrong of [{ car: 'tank' }, { x: null }, { z: '5' }, { yaw: undefined }, { area: 1 }])
    expect(readGame(JSON.stringify({ ...game, ...wrong }))).toBeNull();
});

it('forgets only the paint when the paint is broken', () => {
  for (const paints of [null, 7, { karvon: -1 }, { karvon: 1.5 }, { karvon: 'red' }, { tank: 1 }])
    expect(readGame(JSON.stringify({ ...game, paints }))).toEqual({ ...game, paints: {} });
});
