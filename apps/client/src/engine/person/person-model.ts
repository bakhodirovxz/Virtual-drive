import {
  Bone,
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  Group,
  Matrix4,
  MeshStandardNodeMaterial,
  Skeleton,
  SkinnedMesh,
  SRGBColorSpace,
  TextureLoader,
  type Texture,
} from 'three/webgpu';
import { diffuseColor } from 'three/tsl';
import shapeUrl from '../../assets/person.bin?url';
import coloursUrl from '../../assets/person.webp';
import bumpsUrl from '../../assets/person_bumps.webp';
import { lampLight } from '../night';
import { loadPacked, type Packed } from '../packed';
import { openness } from '../shade';
import { Poser, type Motion, type PersonFacts, type Seat } from './poses';

/** Somebody in the scene, who takes any pose. The feet are at the origin of the group. Nothing is
 * seen until the files have arrived. */
export class PersonModel {
  readonly group = new Group();
  readonly #material = new MeshStandardNodeMaterial({ roughness: 0.82, alphaTest: 0.4 });
  readonly #pictures: Texture[] = [];
  #parts: { mesh: SkinnedMesh; bones: Bone[]; poser: Poser } | null = null;
  #gone = false;

  /** `fine` has bumps and shadows. */
  constructor(private readonly fine: boolean) {
    void this.#load().catch((error: unknown) => console.error('The person is missing:', error));
  }

  get ready(): boolean {
    return this.#parts !== null;
  }

  pose(motion: Motion, seat: Seat): void {
    if (!this.#parts) return;
    const { mesh, bones, poser } = this.#parts;
    poser.pose(motion, seat);
    bones.forEach((bone, i) => {
      bone.position.copy(poser.places[i] ?? bone.position);
      bone.quaternion.copy(poser.turns[i] ?? bone.quaternion);
    });
    // The car around them has a shadow already, and every shadow map costs another drawing.
    mesh.castShadow = this.fine && motion.sitting < 1;
  }

  dispose(): void {
    this.#gone = true;
    this.group.removeFromParent();
    this.#parts?.mesh.geometry.dispose();
    this.#parts?.mesh.skeleton.dispose();
    for (const picture of this.#pictures) picture.dispose();
    this.#material.dispose();
  }

  async #load(): Promise<void> {
    const loader = new TextureLoader();
    const [person, colours, bumps] = await Promise.all([
      loadPacked<PersonFacts>(shapeUrl),
      loader.loadAsync(coloursUrl),
      this.fine ? loader.loadAsync(bumpsUrl) : null,
    ]);
    colours.colorSpace = SRGBColorSpace;
    colours.anisotropy = 4;
    this.#pictures.push(colours, ...(bumps ? [bumps] : []));
    if (this.#gone) {
      this.dispose();
      return;
    }
    const material = this.#material;
    material.map = colours;
    material.normalMap = bumps;
    if (this.fine) material.aoNode = openness;
    material.side = DoubleSide;
    material.emissiveNode = diffuseColor.rgb.mul(lampLight);
    const mesh = new SkinnedMesh(geometryOf(person), material);
    // All bones lie side by side, because the poser says where each of them is in the room.
    const bones = person.facts.bones.map(([, , place]) => {
      const bone = new Bone();
      bone.position.fromArray(place);
      mesh.add(bone);
      return bone;
    });
    mesh.updateMatrixWorld(true);
    mesh.bind(new Skeleton(bones), new Matrix4());
    mesh.frustumCulled = false;
    mesh.castShadow = mesh.receiveShadow = this.fine;
    this.#parts = { mesh, bones, poser: new Poser(person) };
    this.group.add(mesh);
  }
}

function geometryOf({ lists }: Packed<PersonFacts>): BufferGeometry {
  const geometry = new BufferGeometry();
  for (const [name, list, size, whole] of [
    ['position', 'positions', 3, false],
    ['normal', 'normals', 4, true],
    ['uv', 'uvs', 2, true],
    ['skinIndex', 'joints', 4, false],
    ['skinWeight', 'weights', 4, true],
  ] as const) {
    const numbers = lists.get(list);
    if (!numbers) throw new Error(`person.bin has no ${list}`);
    geometry.setAttribute(name, new BufferAttribute(numbers, size, whole));
  }
  const indices = lists.get('indices');
  if (indices) geometry.setIndex(new BufferAttribute(indices, 1));
  return geometry;
}
