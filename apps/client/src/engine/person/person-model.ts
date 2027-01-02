import {
  Bone,
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  Group,
  MeshStandardNodeMaterial,
  Skeleton,
  SkinnedMesh,
} from 'three/webgpu';
import { diffuseColor } from 'three/tsl';
import { lampLight } from '../night';
import { openness } from '../shade';
import { BONES, boneNumber, shapePerson, type BoneName } from './person-shape';
import type { Point } from '../car/shape';
import type { Pose } from './poses';

/** Somebody in the scene, who takes any pose. The feet are at the origin of the group. */
export class PersonModel {
  readonly group = new Group();
  readonly #material = new MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.85 });
  readonly #mesh: SkinnedMesh;
  readonly #bones: Bone[];

  /** `fine` has more triangles, and shadows. */
  constructor(fine: boolean) {
    const shape = shapePerson(fine);
    const geometry = new BufferGeometry();
    const add = (name: string, values: number[], size: number) =>
      geometry.setAttribute(name, new BufferAttribute(Float32Array.from(values), size));
    add('position', shape.positions, 3);
    add('normal', shape.normals, 3);
    add('color', shape.colours, 3);
    // Four bones are the custom of all skinning code. Two are enough here.
    const four = (values: number[]) =>
      values.flatMap((value, i) => (i % 2 === 1 ? [value, 0, 0] : [value]));
    geometry.setAttribute('skinIndex', new BufferAttribute(Uint16Array.from(four(shape.bones)), 4));
    add('skinWeight', four(shape.weights), 4);
    geometry.setIndex(shape.indices);

    this.#bones = BONES.map(() => new Bone());
    const places: readonly Point[] = BONES.map(([, , place]) => place);
    BONES.forEach(([, parent, [x, y, z]], i) => {
      const bone = this.#bones[i];
      const [px, py, pz] = places[parent] ?? [0, 0, 0];
      bone?.position.set(x - px, y - py, z - pz);
      if (bone) this.#bones[parent]?.add(bone);
    });
    if (fine) this.#material.aoNode = openness;
    this.#material.shadowSide = DoubleSide;
    this.#material.emissiveNode = diffuseColor.rgb.mul(lampLight);
    this.#mesh = new SkinnedMesh(geometry, this.#material);
    const [hips] = this.#bones;
    if (hips) this.#mesh.add(hips);
    this.#mesh.updateMatrixWorld(true);
    this.#mesh.bind(new Skeleton(this.#bones));
    this.#mesh.frustumCulled = false;
    this.#mesh.castShadow = this.#mesh.receiveShadow = fine;
    this.group.add(this.#mesh);
  }

  pose(pose: Pose): void {
    const bone = (name: BoneName) => this.#bones[boneNumber(name)];
    bone('hips')?.position.setY(BONES[0][2][1] + pose.lift);
    // Forward is -z, so leaning forward turns the other way than a leg that swings forward.
    bone('hips')?.rotation.set(-pose.lean, -pose.twist * 0.4, 0);
    bone('spine')?.rotation.set(-pose.bend * 0.5, pose.twist * 0.6, 0);
    bone('chest')?.rotation.set(-pose.bend * 0.5, pose.twist * 0.8, 0);
    bone('head')?.rotation.set(-pose.nod, -pose.twist * 0.9, 0);
    for (const i of [0, 1] as const) {
      const side = (['L', 'R'] as const)[i];
      const out = i === 0 ? -1 : 1;
      // The legs hang on the hips but do not lean with them.
      bone(`thigh${side}`)?.rotation.set(pose.thighs[i] + pose.lean, 0, 0);
      bone(`knee${side}`)?.rotation.set(pose.knees[i], 0, 0);
      bone(`foot${side}`)?.rotation.set(pose.feet[i], 0, 0);
      bone(`arm${side}`)?.rotation.set(pose.arms[i], 0, out * pose.spread[i]);
      bone(`elbow${side}`)?.rotation.set(pose.elbows[i], 0, 0);
    }
  }

  dispose(): void {
    this.group.removeFromParent();
    this.#mesh.geometry.dispose();
    this.#mesh.skeleton.dispose();
    this.#material.dispose();
  }
}
