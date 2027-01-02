import { CAR_LAYOUT, FLOATS_PER_CAR } from '@tosh/sim-wasm';
import { beforeEach, expect, it } from 'vitest';
import { Hearing, type Scene } from './hearing';

const played: string[] = [];
let hearing: Hearing;
const scene: Scene = {
  car: new Float32Array(FLOATS_PER_CAR),
  limit: 6000,
  riding: true,
  lit: false,
  horn: false,
  steps: 0,
  landings: 0,
  walking: 1.5,
  ground: () => 'asphalt',
  air: { rain: 0, storm: 0, wet: 0, white: 0 },
};

beforeEach(() => {
  played.length = 0;
  const sounds = {
    update: (levels: () => unknown) => void levels(),
    play: (n: string) => void played.push(n),
  };
  hearing = new Hearing(sounds, ['asphalt', 'verge', 'ground']);
});

it('ticks when an indicator goes on and off, and only in the car', () => {
  hearing.update({ ...scene, lit: true });
  hearing.update({ ...scene, lit: true });
  hearing.update(scene);
  expect(played).toEqual(['tick', 'tock']);
  hearing.update({ ...scene, riding: false, lit: true });
  expect(played).toHaveLength(2);
});

it('hears each step once, by what is below the feet', () => {
  const foot = { ...scene, riding: false };
  hearing.update({ ...foot, steps: 1 });
  hearing.update({ ...foot, steps: 1 });
  hearing.update({ ...foot, steps: 2, ground: () => 'verge' });
  hearing.update({ ...foot, steps: 3, air: { ...scene.air, white: 1 } });
  hearing.update({ ...foot, steps: 4, air: { ...scene.air, wet: 1 } });
  expect(played).toEqual(['hard', 'soft', 'snow', 'hard', 'puddle']);
});

it('makes up no steps for the time in the car', () => {
  hearing.update({ ...scene, steps: 7, landings: 2 });
  hearing.update({ ...scene, steps: 7, landings: 2, riding: false });
  expect(played).toEqual([]);
});

it('hears a blow when the car is damaged, and none when it is repaired', () => {
  const hurt = new Float32Array(FLOATS_PER_CAR);
  hurt[CAR_LAYOUT.damage] = 0.1;
  hearing.update({ ...scene, car: hurt });
  hearing.update({ ...scene, car: hurt });
  hearing.update(scene);
  expect(played).toEqual(['crash']);
});
