import { BufferGeometry, MeshBasicNodeMaterial } from 'three/webgpu';
import { expect, it } from 'vitest';
import { LOOKS } from './daytime';
import { PropField } from './map/props';
import { share } from './night';

const LOD = { full: 200, light: 700, far: 4000, props_full: 120, props_light: 500 };

it('takes the light from a lamp little by little, before another lamp gets it', () => {
  expect(share(0, 100)).toBe(1);
  expect(share(70, 100)).toBeCloseTo(1);
  expect(share(85, 100)).toBeCloseTo(0.5);
  expect(share(100, 100)).toBe(0);
  expect(share(120, 100)).toBe(0);
});

it('burns no lamps and no windows by day', () => {
  expect(LOOKS.day).toMatchObject({ lamps: 0, windows: 0 });
  expect(LOOKS.dusk.lamps).toBeLessThan(LOOKS.night.lamps);
  expect(LOOKS.dusk.windows).toBeLessThan(LOOKS.night.windows);
});

it('finds the light at the end of the arm of every street lamp', () => {
  const names = ['tree', 'lamp'];
  const models = new Map(
    names.flatMap((n) => [`${n}_full`, `${n}_light`].map((m) => [m, new BufferGeometry()])),
  );
  const props = new PropField(names, models, new MeshBasicNodeMaterial(), LOD, false);
  const before = props.version;
  props.set('a', {
    kinds: Uint8Array.of(0, 1, 1),
    places: Float32Array.of(1, 1, 1, 0, 1, 10, 2, 20, 0, 1, 10, 2, 20, Math.PI / 2, 2),
  });
  expect(props.version).not.toBe(before);
  const lamps = props.lamps();
  expect(lamps).toHaveLength(8);
  const [x = 0, y = 0, z, foot, turnedX, turnedY, turnedZ = 0] = lamps;
  expect(x).toBeGreaterThan(11);
  expect(y).toBeGreaterThan(9);
  expect([z, foot]).toEqual([20, 2]);
  // Turned a quarter to the left the arm points north, and twice the size is twice as far.
  expect(turnedX).toBeCloseTo(10);
  expect(20 - turnedZ).toBeCloseTo(2 * (x - 10));
  expect((turnedY ?? 0) - 2).toBeCloseTo(2 * (y - 2));
  props.delete('a');
  expect(props.lamps()).toHaveLength(0);
});
