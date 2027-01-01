import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import script from '../../sim/tests/determinism.json';
import { FLOATS_PER_BODY, Simulation, type Push } from './index';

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
