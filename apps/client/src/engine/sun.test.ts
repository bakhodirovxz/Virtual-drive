import { PerspectiveCamera } from 'three/webgpu';
import { expect, it } from 'vitest';
import { LOOKS } from './daytime';
import { Sun } from './sun';

it('throws shadows only on good graphics', () => {
  expect(new Sun(false, 1).light.castShadow).toBe(false);
  const { light } = new Sun(true, 0.5);
  expect(light.castShadow).toBe(true);
  expect(light.shadow.mapSize.x).toBe(1024);
});

it('shines from where the sun stands', () => {
  const sun = new Sun(true, 1);
  sun.show(LOOKS.dusk);
  sun.follow(new PerspectiveCamera());
  expect(sun.light.position.x).toBeLessThan(-0.8);
  expect(sun.light.position.y).toBeGreaterThan(0);
  expect(sun.light.intensity).toBe(LOOKS.dusk.brightness);
  sun.dispose();
});
