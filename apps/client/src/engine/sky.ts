import {
  cameraPosition,
  densityFogFactor,
  float,
  fog,
  hash,
  mix,
  normalWorldGeometry,
  pmremTexture,
  positionLocal,
  positionWorld,
  rangeFogFactor,
  reflectVector,
  smoothstep,
  texture,
  uniform,
  vec3,
} from 'three/tsl';
import {
  BackSide,
  Color,
  CubeTexture,
  Mesh,
  MeshBasicNodeMaterial,
  PMREMGenerator,
  Scene,
  SphereGeometry,
  Vector3,
  type CubeRenderTarget,
  type Node,
  type WebGPURenderer,
} from 'three/webgpu';
import { cloudTexture } from './clouds';
import type { Look } from './daytime';

/** Sharpness of what smooth things mirror. */
const MIRROR = 0.12;
/** Fog of clear air for each metre. The town ends behind a second fog. */
const HAZE = 0.00032;

/** What a smooth surface mirrors at this point: the sky, and dark houses and ground below it. */
export const mirroredSky = pmremTexture(new CubeTexture(), reflectVector, float(MIRROR));

/** The sky, the fog that hides the end of the town, and the light that comes from all sides. */
export class Sky {
  readonly #towards = uniform(new Vector3(0, 1, 0));
  readonly #zenith = uniform(new Color());
  readonly #horizon = uniform(new Color());
  readonly #glow = uniform(new Color());
  readonly #cloudLit = uniform(new Color());
  readonly #cloudShade = uniform(new Color());
  readonly #ground = uniform(new Color());
  readonly #lamp = uniform(new Color());
  readonly #disk = uniform(0);
  readonly #stars = uniform(0);
  readonly #clouds = cloudTexture();
  /** Only this is seen by the light from all sides. */
  readonly #around = new Scene();
  readonly #dome: Mesh<SphereGeometry, MeshBasicNodeMaterial>;
  #light: CubeRenderTarget | null = null;

  constructor(
    private readonly renderer: WebGPURenderer,
    private readonly scene: Scene,
    /** Metres at which the town ends. */
    far: number,
  ) {
    const view = normalWorldGeometry.normalize();
    scene.backgroundNode = this.#sky(view).add(this.#lights(view));
    // Far things fade into the sky that stands right behind them.
    const flat = positionWorld
      .sub(cameraPosition)
      .mul(vec3(1, 0, 1))
      .normalize();
    const hidden = densityFogFactor(float(HAZE)).max(rangeFogFactor(float(far * 0.55), float(far)));
    scene.fogNode = fog(this.#air(flat), hidden);

    const dome = new MeshBasicNodeMaterial({ side: BackSide });
    dome.colorNode = this.#street(positionLocal.normalize());
    this.#dome = new Mesh(new SphereGeometry(10, 48, 32), dome);
    this.#around.add(this.#dome);
  }

  show(look: Look): void {
    this.#towards.value.set(...look.towards);
    this.#zenith.value.set(look.zenith);
    this.#horizon.value.set(look.horizon);
    this.#glow.value.set(look.glow).multiplyScalar(look.glowing);
    this.#cloudLit.value.set(look.cloudLit);
    this.#cloudShade.value.set(look.cloudShade);
    this.#ground.value.set(look.ground);
    this.#lamp.value.set(look.light);
    this.#disk.value = look.disk;
    this.#stars.value = look.stars;
    // Needed only for a moment, once for each time of day.
    const generator = new PMREMGenerator(this.renderer);
    this.#light = generator.fromScene(this.#around, 0, 0.1, 20, {
      renderTarget: this.#light,
    });
    generator.dispose();
    this.scene.environment = this.#light.texture;
  }

  /** Once a frame, because another engine may start and stop at the same time as this one. */
  mirror(): void {
    if (this.#light) mirroredSky.value = this.#light.texture;
  }

  dispose(): void {
    this.#light?.dispose();
    this.#dome.geometry.dispose();
    this.#dome.material.dispose();
    this.#clouds.dispose();
  }

  /** Clear air without clouds. */
  #air(direction: Node<'vec3'>): Node<'vec3'> {
    const up = direction.y.clamp(0, 1);
    const sunny = direction.dot(this.#towards).clamp(0, 1);
    const clear = mix(this.#horizon, this.#zenith, up.pow(0.55));
    const low = up.oneMinus().pow(5);
    const halo = sunny.pow(4).mul(low).mul(0.45).add(sunny.pow(48).mul(0.35));
    return clear.add(this.#glow.mul(halo));
  }

  #sky(direction: Node<'vec3'>): Node<'vec3'> {
    const up = direction.y.clamp(0, 1);
    // A flat layer of clouds: the lower one looks, the closer together they stand.
    const place = direction.xz.div(up.add(0.14)).mul(0.11);
    const thick = (shift: Node<'vec2'>) =>
      texture(this.#clouds, place.add(shift))
        .r.mul(0.72)
        .add(texture(this.#clouds, place.add(shift).mul(3.7)).r.mul(0.28));
    const here = thick(this.#towards.xz.mul(0));
    const cover = smoothstep(0.5, 0.66, here).mul(smoothstep(0.03, 0.24, up));
    // The side of a cloud that looks to the sun is thinner than its middle.
    const lit = here
      .sub(thick(this.#towards.xz.mul(0.025)))
      .mul(3.2)
      .add(0.62)
      .clamp(0, 1);
    const sunny = direction.dot(this.#towards).clamp(0, 1).pow(12);
    const cloud = mix(this.#cloudShade, this.#cloudLit, lit).add(this.#glow.mul(sunny).mul(0.3));
    return mix(this.#air(direction), cloud, cover.mul(0.9));
  }

  /** The sun or the moon, and the stars. Not for the light from all sides: it has a lamp. */
  #lights(direction: Node<'vec3'>): Node<'vec3'> {
    const sun = smoothstep(0.99985, 0.99995, direction.dot(this.#towards)).mul(this.#disk);
    const cell = direction.mul(160).floor();
    const spot = direction.mul(160).fract().sub(0.5).length();
    const chosen = hash(cell.dot(vec3(1, 157, 113)).add(50000))
      .lessThan(0.006)
      .toFloat();
    const star = chosen.mul(smoothstep(0.32, 0.05, spot)).mul(smoothstep(0.05, 0.4, direction.y));
    return this.#lamp.mul(sun).add(star.mul(this.#stars));
  }

  /** An invented street around the viewer, whose houses and trees stand before the sky. */
  #street(direction: Node<'vec3'>): Node<'vec3'> {
    const { x, y, z } = direction;
    const waves = x
      .mul(5)
      .add(z.mul(2))
      .sin()
      .mul(z.mul(6).sub(x.mul(2)).sin());
    const roofs = waves.mul(0.05).add(0.1);
    const houses = this.#ground.mul(waves.mul(0.18).add(0.42));
    const upper = mix(
      houses,
      this.#sky(direction),
      smoothstep(roofs.sub(0.05), roofs.add(0.05), y),
    );
    const street = this.#ground.mul(mix(float(0.55), float(1), smoothstep(-0.7, -0.02, y)));
    return mix(street, upper, smoothstep(-0.02, 0.02, y));
  }
}
