import { expect, test } from 'vitest';
import type { Road } from '../map/plan-files';
import { spell, streetAt } from './street';

/** From x = 0 to 100, going east. */
const road = (change: Partial<Road> = {}): Road => ({
  roadClass: 4,
  width: 8,
  oneWay: 0,
  name: '',
  signed: null,
  line: Float32Array.of(0, 0, 100, 0),
  ...change,
});
const EAST = -Math.PI / 2;

test('street names get the letters of Uzbek, whichever mark the map has', () => {
  expect(spell("Samarqand ko'chasi")).toBe('Samarqand koʻchasi');
  expect(spell('G’alaba ko’chasi')).toBe('Gʻalaba koʻchasi');
  expect(spell("Ma'rifat ko'chasi")).toBe('Maʼrifat koʻchasi');
  expect(spell('Фуркат улица')).toBe('Furqat koʻchasi');
});

test('a sign counts, and without one the rules of the town or of yards', () => {
  expect(streetAt([road({ signed: 70 })], 50, 1, EAST)?.limit).toBe(70);
  expect(streetAt([road()], 50, 1, EAST)).toEqual({ name: null, yard: false, limit: 60 });
  expect(streetAt([road({ roadClass: 7 })], 50, 1, EAST)).toMatchObject({ yard: true, limit: 20 });
});

test('at a crossing the street along the car wins', () => {
  const along = road({ name: 'A' });
  const across = road({ name: 'B', line: Float32Array.of(50, -50, 50, 50) });
  for (const roads of [
    [along, across],
    [across, along],
  ]) {
    expect(streetAt(roads, 50, 2, EAST)?.name).toBe('A');
    expect(streetAt(roads, 52, 0, 0)?.name).toBe('B');
  }
});

test('beside all roads there is no street', () => {
  expect(streetAt([road()], 50, 9, EAST)).toBeNull();
  expect(streetAt([road()], 130, 0, EAST)).toBeNull();
});
