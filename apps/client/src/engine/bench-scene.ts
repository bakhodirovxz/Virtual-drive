import {
  BoxGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  InstancedMesh,
  Matrix4,
  MeshStandardNodeMaterial,
  Quaternion,
  Vector3,
  type DirectionalLight,
  type Object3D,
} from 'three/webgpu';

const COLUMNS = 50;
const ROWS = 40;
export const BUILDINGS = COLUMNS * ROWS;
export const TREES = 200;
/** Distance between building centres. The middle of the grid stays free for the boxes. */
const SPACING = 20;
const SHADOW_SIZE_PX = 2048;
const SHADOW_RADIUS = 120;

/** Same number in 0..1 for the same index, so every run draws the same town. */
function noise(index: number, salt: number): number {
  let x = Math.imul(index + 1, 0x9e3779b1) ^ Math.imul(salt + 1, 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 15), 0x2c1b3c6d);
  x = Math.imul(x ^ (x >>> 12), 0x297a2d39);
  return ((x ^ (x >>> 15)) >>> 0) / 2 ** 32;
}

/** Fixed load for `pnpm bench`: 2,000 buildings, 200 trees and one shadow-casting sun. */
export function buildBenchScene(sun: DirectionalLight): Object3D[] {
  const at = new Vector3();
  const size = new Vector3();
  const upright = new Quaternion();
  const matrix = new Matrix4();
  const colour = new Color();

  const buildings = new InstancedMesh(
    new BoxGeometry(),
    new MeshStandardNodeMaterial({ roughness: 0.9 }),
    BUILDINGS,
  );
  for (let i = 0; i < BUILDINGS; i++) {
    const height = 4 + 24 * noise(i, 0) ** 3;
    at.set(
      ((i % COLUMNS) - COLUMNS / 2 + 0.5) * SPACING,
      height / 2,
      // Half a grid in front of the camera start and half behind, with a street between.
      (Math.floor(i / COLUMNS) - ROWS / 2 + 0.5) * SPACING,
    );
    // Keeps the boxes' landing place and the camera free.
    if (Math.abs(at.x) < 35) at.x += Math.sign(at.x) * COLUMNS * SPACING * 0.5;
    size.set(8 + 6 * noise(i, 1), height, 8 + 6 * noise(i, 2));
    buildings.setMatrixAt(i, matrix.compose(at, upright, size));
    buildings.setColorAt(i, colour.setHSL(0.09, 0.15 + 0.2 * noise(i, 3), 0.6));
  }

  const trunks = new InstancedMesh(
    new CylinderGeometry(0.2, 0.3, 2, 6),
    new MeshStandardNodeMaterial({ color: 0x6b4f35 }),
    TREES,
  );
  const crowns = new InstancedMesh(
    new ConeGeometry(1.8, 5, 8),
    new MeshStandardNodeMaterial({ color: 0x3f6f3a }),
    TREES,
  );
  size.set(1, 1, 1);
  for (let i = 0; i < TREES; i++) {
    // Two rows along the street that runs away from the camera.
    const x = (i % 2 ? 1 : -1) * 18;
    const z = 40 - Math.floor(i / 2) * 5;
    trunks.setMatrixAt(i, matrix.compose(at.set(x, 1, z), upright, size));
    crowns.setMatrixAt(i, matrix.compose(at.set(x, 4.5, z), upright, size));
  }

  sun.castShadow = true;
  sun.shadow.mapSize.set(SHADOW_SIZE_PX, SHADOW_SIZE_PX);
  Object.assign(sun.shadow.camera, {
    left: -SHADOW_RADIUS,
    right: SHADOW_RADIUS,
    top: SHADOW_RADIUS,
    bottom: -SHADOW_RADIUS,
    near: 1,
    far: 400,
  });
  sun.shadow.normalBias = 0.1;
  sun.position.set(80, 160, 60);

  const objects = [buildings, trunks, crowns];
  for (const object of objects) {
    object.castShadow = true;
    object.receiveShadow = true;
  }
  return objects;
}
