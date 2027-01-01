import { Box3, BufferAttribute, BufferGeometry, Sphere, Vector3 } from 'three/webgpu';
import type { Part } from './glb';

export function toGeometry(part: Part): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(part.positions, 3));
  geometry.setAttribute('normal', new BufferAttribute(part.normals, 4, true));
  geometry.setAttribute('uv', new BufferAttribute(part.uvs, 2, true));
  geometry.setAttribute('color', new BufferAttribute(part.colours, 4, true));
  geometry.setIndex(new BufferAttribute(part.indices, 1));
  const [x0, y0, z0, x1, y1, z1] = part.box;
  geometry.boundingBox = new Box3(new Vector3(x0, y0, z0), new Vector3(x1, y1, z1));
  geometry.boundingSphere = geometry.boundingBox.getBoundingSphere(new Sphere());
  return geometry;
}
