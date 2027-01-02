import { PerspectiveCamera, Vector3 } from 'three/webgpu';
import { expect, it } from 'vitest';
import { WalkCamera } from './walk-camera';

const open = () => 1;

function after(seconds: number, facing: number, speed: number): WalkCamera {
  const walk = new WalkCamera();
  walk.jump(0);
  const camera = new PerspectiveCamera();
  for (let t = 0; t < seconds; t += 1 / 60)
    walk.update(camera, new Vector3(), facing, speed, open, 1 / 60);
  return walk;
}

it('swings in behind somebody who walks to the side', () => {
  expect(after(4, 1.5, 1.5).yaw).toBeGreaterThan(1);
  expect(after(4, -1.5, 1.5).yaw).toBeLessThan(-1);
});

it('stays when they stand still, and when they walk towards it', () => {
  expect(after(4, 1.5, 0).yaw).toBe(0);
  expect(Math.abs(after(4, Math.PI, 1.5).yaw)).toBeLessThan(0.01);
});

it('stays behind them, above the ground, and looks their way', () => {
  const walk = new WalkCamera();
  walk.jump(0);
  const camera = new PerspectiveCamera();
  walk.update(camera, new Vector3(5, 2, 5), 0, 0, open, 1 / 60);
  expect(camera.position.z).toBeGreaterThan(6);
  expect(camera.position.y).toBeGreaterThan(3);
  expect(camera.getWorldDirection(new Vector3()).z).toBeLessThan(-0.9);
});
