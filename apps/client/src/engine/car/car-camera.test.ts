import { PerspectiveCamera, Vector3 } from 'three/webgpu';
import { expect, test } from 'vitest';
import { CarCamera } from './car-camera';
import { carFile } from './cars';

const file = carFile('karvon');
const car = { position: new Vector3(100, 2, -50), yaw: 0, speed: 0 };
const free = () => 1;

function watch(stage: { left: number; below: number }, clear: () => number, seconds: number) {
  const camera = new PerspectiveCamera(60, 16 / 9, 0.3, 500);
  const view = new CarCamera();
  view.calm = true;
  view.stage = stage;
  for (let t = 0; t < seconds; t += 0.05) view.update(camera, car, file, clear, 0.05);
  camera.updateMatrixWorld();
  // The middle of the car on the screen, from -1 to 1 along each side.
  const middle = car.position.clone().setY(2 + file.body.height * 0.45);
  return { camera, view, seen: middle.project(camera) };
}

test('in the menu the car stands in the middle of the free part of the screen', () => {
  const beside = watch({ left: 0.4, below: 0 }, free, 1).seen;
  expect(beside.x).toBeCloseTo(0.4, 2);
  expect(beside.y).toBeCloseTo(0, 2);
  const above = watch({ left: 0, below: 0.6 }, free, 1).seen;
  expect(above.x).toBeCloseTo(0, 2);
  expect(above.y).toBeCloseTo(0.6, 2);
});

test('in a narrow lane the menu looks at the nose of the car', () => {
  // The car looks north, which is minus Z, so a camera before it stands further north.
  const open = watch({ left: 0, below: 0 }, free, 1).camera.position;
  expect(open.z).toBeLessThan(-50);
  expect(Math.abs(open.x - 100)).toBeGreaterThan(1);
  const narrow = watch({ left: 0, below: 0 }, () => 0.5, 3).camera.position;
  expect(Math.abs(narrow.x - 100)).toBeLessThan(0.1);
});

test('the road is in the middle of the screen again after the menu', () => {
  const { camera, view } = watch({ left: 0.4, below: 0 }, free, 1);
  view.stage = null;
  view.update(camera, car, file, free, 0.05);
  expect(camera.view?.enabled).toBeFalsy();
  expect(camera.position.z).toBeGreaterThan(-50);
});
