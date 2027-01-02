import {
  Fn,
  Loop,
  float,
  getViewPosition,
  int,
  normalView,
  screenCoordinate,
  screenUV,
  texture,
  uniform,
  uv,
  vec2,
  vec4,
} from 'three/tsl';
import {
  DataTexture,
  DepthTexture,
  HalfFloatType,
  Matrix4,
  MeshBasicNodeMaterial,
  NodeMaterial,
  PerspectiveCamera,
  QuadMesh,
  RedFormat,
  RenderTarget,
  Vector2,
  type Node,
  type Object3D,
  type Scene,
  type WebGPURenderer,
} from 'three/webgpu';

/** Corners further away than this are too small on the screen to be worth it. */
const FAR = 110;
/** Metres around a point in which other things take light from it. */
const RADIUS = 1.1;
const SAMPLES = 10;
const STRENGTH = 4;
/** Share of the screen's pixels along each side. The result is soft anyway. */
const SHARPNESS = 0.5;
/** The widest circle on the screen, as a share of its height. */
const WIDEST = 0.16;

const white = new DataTexture(new Uint8Array([255]), 1, 1, RedFormat);
white.needsUpdate = true;
const result = texture(white);
const pixel = uniform(new Vector2());

/** The nearest corner between four pixels of the result, so that each sample below mixes four. */
const corner = screenUV.div(pixel).round().mul(pixel);

/** How much light from all sides reaches this point of the screen, for `aoNode`. Four soft
 * samples hide the grain, which repeats every four pixels. */
export const openness: Node<'float'> = [
  [-1, -1],
  [1, -1],
  [-1, 1],
  [1, 1],
]
  .map(([x = 0, y = 0]) => result.sample(corner.add(pixel.mul(vec2(x, y)))).r)
  .reduce<Node<'float'>>((sum, one) => sum.add(one.mul(0.25)), float(0));

/** Darkens corners, and the ground under cars. Draws the near town once more, without colours. */
export class Shade {
  readonly #camera = new PerspectiveCamera();
  readonly #shapes: RenderTarget;
  readonly #shade = new RenderTarget(1, 1, { depthBuffer: false, format: RedFormat });
  /** Writes the direction of every surface. */
  readonly #plain = new MeshBasicNodeMaterial({ fog: false });
  readonly #quad = new QuadMesh(new NodeMaterial());
  readonly #unproject = uniform(new Matrix4());
  readonly #tall = uniform(1);
  readonly #wide = uniform(1);
  readonly #size = new Vector2();

  constructor(
    private readonly renderer: WebGPURenderer,
    private readonly scene: Scene,
    /** Leaves would need their pictures to be drawn right, so they are left out. */
    private readonly without: Object3D,
  ) {
    this.#shapes = new RenderTarget(1, 1, {
      type: HalfFloatType,
      depthTexture: new DepthTexture(1, 1),
    });
    this.#plain.colorNode = vec4(normalView, 1);
    (this.#quad.material as NodeMaterial).fragmentNode = this.#gather();
  }

  /** Before the picture itself. */
  render(camera: PerspectiveCamera): void {
    const { renderer, scene, without } = this;
    // In every frame: another engine may start and stop at the same time as this one.
    result.value = this.#shade.texture;
    renderer.getDrawingBufferSize(this.#size);
    const [width, height] = [this.#size.x, this.#size.y].map((n) =>
      Math.max(1, Math.round(n * SHARPNESS)),
    ) as [number, number];
    this.#shapes.setSize(width, height);
    this.#shade.setSize(width, height);
    pixel.value.set(1 / width, 1 / height);

    const near = this.#camera.copy(camera, false);
    near.layers.set(0);
    near.far = FAR;
    near.updateProjectionMatrix();
    near.updateMatrixWorld();
    this.#unproject.value.copy(near.projectionMatrixInverse);
    this.#tall.value = near.projectionMatrix.elements[5] ?? 1;
    this.#wide.value = near.projectionMatrix.elements[0] ?? 1;

    const { backgroundNode, overrideMaterial } = scene;
    const shown = without.visible;
    without.visible = false;
    scene.backgroundNode = null;
    scene.overrideMaterial = this.#plain;
    renderer.setRenderTarget(this.#shapes);
    renderer.render(scene, near);
    scene.overrideMaterial = overrideMaterial;
    scene.backgroundNode = backgroundNode;
    without.visible = shown;
    renderer.setRenderTarget(this.#shade);
    this.#quad.render(renderer);
    renderer.setRenderTarget(null);
  }

  dispose(): void {
    result.value = white;
    this.#shapes.depthTexture?.dispose();
    this.#shapes.dispose();
    this.#shade.dispose();
    this.#plain.dispose();
    (this.#quad.material as NodeMaterial).dispose();
  }

  /** Looks at points on a spiral around this one. What stands before the surface takes light. */
  #gather(): Node<'vec4'> {
    const { depthTexture, texture: directions } = this.#shapes;
    if (!depthTexture) throw new Error('the shapes have no depth');
    const depthAt = (at: Node<'vec2'>) => texture(depthTexture, at).r;
    return Fn(() => {
      const here = uv();
      const depth = depthAt(here).toVar();
      const point = getViewPosition(here, depth, this.#unproject).toVar();
      const normal = texture(directions, here).xyz.normalize().toVar();
      const cell = screenCoordinate.floor().mod(4);
      const turn = cell.x
        .mul(4)
        .add(cell.y)
        .mul((2 * Math.PI) / 16);
      // The circle looks smaller from far away.
      const size = float(RADIUS / 2).div(point.z.negate().max(0.1));
      const reach = vec2(size.mul(this.#wide), size.mul(this.#tall)).min(WIDEST);
      const taken = float(0).toVar();
      Loop({ start: int(0), end: int(SAMPLES), type: 'int', condition: '<' }, ({ i }) => {
        const share = float(i).add(0.5).div(SAMPLES);
        const angle = share.mul(2 * Math.PI * 3).add(turn);
        const at = here.add(vec2(angle.cos(), angle.sin()).mul(share).mul(reach));
        const towards = getViewPosition(at, depthAt(at), this.#unproject).sub(point).toVar();
        const far = towards.dot(towards).toVar();
        const above = towards.dot(normal).sub(point.z.negate().mul(0.004).add(0.02)).max(0);
        const close = float(1)
          .sub(far.div(RADIUS * RADIUS))
          .max(0);
        taken.addAssign(
          above
            .mul(close)
            .div(far.add(0.01))
            .mul(RADIUS * 0.5),
        );
      });
      const open = float(1)
        .sub(taken.mul((STRENGTH / SAMPLES) * 2))
        .clamp(0.15, 1);
      return vec4(depth.greaterThan(0.99999).select(float(1), open), 0, 0, 1);
    })();
  }
}
