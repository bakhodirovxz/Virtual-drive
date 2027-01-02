import { readFileSync } from 'node:fs';
import { Vector3 } from 'three/webgpu';
import { expect, test } from 'vitest';
import { unpack } from '../packed';
import { phaseOf, Poser, type Motion, type PersonFacts, type Seat } from './poses';

const file = readFileSync(new URL('../../assets/person.bin', import.meta.url));
const person = unpack<PersonFacts>(new Uint8Array(file).buffer);
const poser = new Poser(person);
const still: Motion = { time: 0, walked: 0, speed: 0, air: 0, sitting: 0 };
const seat: Seat = {
  hips: new Vector3(-0.35, 0.5, 0.3),
  wheel: new Vector3(-0.35, 0.95, -0.25),
  turned: 0,
  floor: 0.3,
};
const at = (name: string) => poser.places[poser.bone(name)] ?? new Vector3(NaN);
/** The lower ankle: about 0.1 m when the shoe is flat on the ground. */
const ankle = () => Math.min(at('L_Foot').y, at('R_Foot').y);

test('one foot is on the ground while standing and walking', () => {
  for (const speed of [0, 0.6, 1.9])
    for (let walked = 0; walked < 7; walked += 0.2) {
      poser.pose({ ...still, time: walked * 3, walked, speed }, seat);
      expect(ankle()).toBeGreaterThan(0.06);
      expect(ankle()).toBeLessThan(0.17);
    }
});

test('the left foot comes down at the start of a round, and the right one half a round later', () => {
  for (const speed of [1.9, 5.4]) {
    poser.pose({ ...still, speed }, seat);
    expect(at('L_Foot').z).toBeLessThan(at('R_Foot').z - 0.3);
    poser.pose({ ...still, speed, walked: Math.PI }, seat);
    expect(at('R_Foot').z).toBeLessThan(at('L_Foot').z - 0.3);
  }
});

test('a motion goes round without a jump', () => {
  for (const speed of [1.9, 5.4]) {
    poser.pose({ ...still, speed, walked: 2 * Math.PI - 0.01 }, seat);
    const before = at('R_Hand').clone();
    poser.pose({ ...still, speed, walked: 2 * Math.PI + 0.01 }, seat);
    expect(at('R_Hand').distanceTo(before)).toBeLessThan(0.02);
  }
});

test('the driver has both hands at the wheel, and turns it', () => {
  poser.pose({ ...still, sitting: 1 }, seat);
  for (const [name, side] of [
    ['L_Hand', -1],
    ['R_Hand', 1],
  ] as const) {
    expect(at(name).distanceTo(seat.wheel)).toBeLessThan(0.25);
    expect((at(name).x - seat.wheel.x) * side).toBeGreaterThan(0.1);
  }
  const straight = at('L_Hand').y;
  poser.pose({ ...still, sitting: 1 }, { ...seat, turned: 1 });
  expect(at('L_Hand').y).toBeGreaterThan(straight + 0.05);
});

test('faster steps are longer', () => {
  expect(phaseOf(1, 5.4)).toBeLessThan(phaseOf(1, 1.9));
});

test('the body is light enough, and hangs on its bones', () => {
  const { facts, lists } = person;
  const list = (name: string) => [...(lists.get(name) ?? [])];
  expect(list('indices').length / 3).toBeLessThan(8000);
  expect(Math.max(...list('joints'))).toBeLessThan(facts.bones.length);
  expect(Math.max(...list('indices'))).toBe(list('positions').length / 3 - 1);
  const weights = list('weights');
  for (let i = 0; i < weights.length; i += 4)
    expect(weights.slice(i, i + 4).reduce((sum, one) => sum + one)).toBe(255);
  const heights = list('positions').filter((_, i) => i % 3 === 1);
  expect(Math.min(...heights)).toBeCloseTo(0, 1);
  expect(Math.max(...heights)).toBeGreaterThan(1.74);
});
