import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import chaqmoq from '@tosh/content/cars/chaqmoq.json';
import karvon from '@tosh/content/cars/karvon.json';
import zumrad from '@tosh/content/cars/zumrad.json';
import walker from '@tosh/content/walker.json';
import script from '../../sim/tests/determinism.json';
import {
  CAR_LAYOUT,
  FLOATS_PER_BODY,
  FLOATS_PER_CAR,
  FLOATS_PER_WALKER,
  Simulation,
  type Push,
} from './index';

const wasm = readFileSync(new URL('../pkg/sim_wasm_bg.wasm', import.meta.url));
const pushes = script.pushes as unknown as Push[];

// The native build is compared with the same file in crates/sim/tests/determinism.rs.
test.each(script.cases)(
  'seed $seed gives the native hash after $steps steps',
  { timeout: 30_000 },
  async ({ seed, steps, hash }) => {
    const sim = await Simulation.create(seed, script.bodies, wasm);
    for (let step = 0; step < steps; step++) {
      const push = pushes[(step / script.pushEvery) % pushes.length];
      sim.step(step % script.pushEvery === 0 ? push : undefined);
    }
    expect(sim.stateHash().toString(16).padStart(16, '0')).toBe(hash);
    sim.dispose();
  },
);

test('reuses one view, and survives memory growth', async () => {
  const sim = await Simulation.create(1, 100, wasm);
  const first = sim.readTransforms();
  const startHeight = first[1];
  sim.step();
  expect(sim.readTransforms()).toBe(first);
  expect(first).toHaveLength(100 * FLOATS_PER_BODY);
  expect(first[1]).toBeLessThan(startHeight ?? 0);

  // A second, large world makes the shared WASM memory grow.
  const large = await Simulation.create(1, 10_000, wasm);
  large.step();
  expect(first).toHaveLength(0);
  const second = sim.readTransforms();
  expect(second).toHaveLength(100 * FLOATS_PER_BODY);
  expect(second.every(Number.isFinite)).toBe(true);
  large.dispose();
  sim.dispose();
});

test.each(script.drive.cases)(
  'the cars give the native hash after $steps steps',
  async ({ steps, hash }) => {
    const { seed, boxes, controls, controlsEvery } = script.drive;
    const sim = await Simulation.create(seed, boxes, wasm);
    sim.setWeather('wet');
    const cars = [chaqmoq, karvon, zumrad].map((car, i) =>
      // The same rounding as in Rust, where 0.1 has fewer digits.
      sim.addCar(car, [i * 4 - 4, 0, 12], Math.fround(i * Math.fround(0.1))),
    );
    for (let step = 0; step < steps; step++) {
      const now = controls[Math.floor(step / controlsEvery) % controls.length];
      const [steer = 0, throttle = 0, brake = 0, handbrake = 0] = now ?? [];
      for (const car of cars) {
        const assist = car !== 1;
        sim.setControls(car, { steer, throttle, brake, handbrake, abs: assist, stability: assist });
      }
      sim.step();
    }
    expect(sim.stateHash().toString(16).padStart(16, '0')).toBe(hash);
    sim.dispose();
  },
);

test.each(script.walk.cases)(
  'a walker gives the native hash after $steps steps',
  async ({ steps, hash }) => {
    const { boxes, strides, stridesEvery, doorEvery } = script.walk;
    const sim = await Simulation.create(3, boxes, wasm);
    sim.addCar(zumrad, [2, 0, 2], 0.5);
    const id = sim.addWalker(walker, [4, 0, 2], 0);
    for (let step = 0; step < steps; step++) {
      const [east = 0, south = 0, run, jump] =
        strides[Math.floor(step / stridesEvery) % strides.length] ?? [];
      sim.setStride(id, { east, south, run: run === 1, jump: jump === 1 });
      if (step % doorEvery === 20 && !sim.leaveCar(id)) sim.enterCar(id);
      sim.step();
    }
    expect(sim.readWalkers()).toHaveLength(FLOATS_PER_WALKER);
    expect(sim.stateHash().toString(16).padStart(16, '0')).toBe(hash);
    sim.dispose();
  },
);

test('a car drives, can be tuned and can leave', async () => {
  const sim = await Simulation.create(1, 0, wasm);
  const car = sim.addCar(chaqmoq, [0, 0, 0], 0);
  const gas = { steer: 0, throttle: 1, brake: 0, handbrake: 0, abs: true, stability: true };
  sim.setControls(car, gas);
  for (let step = 0; step < 180; step++) sim.step();
  const numbers = sim.readCars();
  expect(numbers).toHaveLength(FLOATS_PER_CAR);
  expect(numbers[CAR_LAYOUT.speed]).toBeGreaterThan(8);
  expect(numbers[CAR_LAYOUT.fuel]).toBeLessThan(chaqmoq.fuel.tank);
  expect(numbers[CAR_LAYOUT.damage]).toBe(0);
  expect(numbers[2]).toBeLessThan(-10); // north

  expect(() => sim.addCar({ body: {} }, [0, 0, 0], 0)).toThrow('engine.limit');
  expect(() => sim.setCarSpec(car, { ...chaqmoq, tyres: {} })).toThrow('tyres.grip');
  sim.setCarSpec(car, { ...chaqmoq, fuel: { ...chaqmoq.fuel, tank: 5 } });
  expect(sim.readCars()[CAR_LAYOUT.fuel]).toBe(5);
  sim.removeCar(car);
  expect(sim.readCars()).toHaveLength(0);
  sim.dispose();
});
