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
  renderGroup,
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
  Vector2,
  Vector3,
  type CubeRenderTarget,
  type Node,
  type WebGPURenderer,
} from 'three/webgpu';
import { spots } from './clouds';
import type { Look } from './daytime';
import { haze, type Air } from './weather';

/** Sharpness of what smooth things mirror. */
const MIRROR = 0.12;
/** Metres for each second that the clouds move, in the picture of the clouds. */
const DRIFT = [0.0011, 0.0005] as const;

/** What a smooth surface mirrors at this point: the sky, and dark houses and ground below it. */
export const mirroredSky = pmremTexture(new CubeTexture(), reflectVector, float(MIRROR));

/** The sky, the fog that hides the end of the town, and the light that comes from all sides. */
export class Sky {
  readonly #towards = uniform(new Vector3(0, 1, 0)).setGroup(renderGroup);
  readonly #zenith = uniform(new Color()).setGroup(renderGroup);
  readonly #horizon = uniform(new Color()).setGroup(renderGroup);
  readonly #glow = uniform(new Color()).setGroup(renderGroup);
  readonly #cloudLit = uniform(new Color()).setGroup(renderGroup);
  readonly #cloudShade = uniform(new Color()).setGroup(renderGroup);
  readonly #ground = uniform(new Color()).setGroup(renderGroup);
  readonly #lamp = uniform(new Color()).setGroup(renderGroup);
  readonly #disk = uniform(0).setGroup(renderGroup);
  readonly #stars = uniform(0).setGroup(renderGroup);
  /** 0 shows a few clouds, and 1 closes the sky. */
  readonly #cover = uniform(0).setGroup(renderGroup);
  /** How little of the clouds one sees in fog and dust. */
  readonly #veil = uniform(0).setGroup(renderGroup);
  readonly #drift = uniform(new Vector2()).setGroup(renderGroup);
  /** Only this is seen by the light from all sides. */
  readonly #around = new Scene();
  readonly #dome: Mesh<SphereGeometry, MeshBasicNodeMaterial>;
  #light: CubeRenderTarget | null = null;
  #generator: PMREMGenerator | null = null;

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
    const hidden = densityFogFactor(haze).max(rangeFogFactor(float(far * 0.55), float(far)));
    scene.fogNode = fog(this.#air(flat), hidden);

    const dome = new MeshBasicNodeMaterial({ side: BackSide });
    dome.colorNode = this.#street(positionLocal.normalize());
    this.#dome = new Mesh(new SphereGeometry(10, 48, 32), dome);
    this.#around.add(this.#dome);
  }

  /** The light from all sides takes a moment, so `fully` is not for every frame. */
  show(look: Look, { clouds, veil }: Air, fully = true): void {
    this.#cover.value = clouds;
    this.#veil.value = veil;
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
    if (!fully) return;
    this.#generator ??= new PMREMGenerator(this.renderer);
    this.#light = this.#generator.fromScene(this.#around, 0, 0.1, 20, {
      renderTarget: this.#light,
    });
    this.scene.environment = this.#light.texture;
  }

  /** The colour of the air, for things that hang in it. */
  get air(): Color {
    return this.#horizon.value;
  }

  /** Gives back what `show` needs, until it is called the next time. */
  rest(): void {
    this.#generator?.dispose();
    this.#generator = null;
  }

  /** Once a frame, because another engine may start and stop at the same time as this one. */
  follow(seconds: number): void {
    this.#drift.value.x += DRIFT[0] * seconds;
    this.#drift.value.y += DRIFT[1] * seconds;
    if (this.#light) mirroredSky.value = this.#light.texture;
  }

  dispose(): void {
    this.#light?.dispose();
    this.rest();
    this.#dome.geometry.dispose();
    this.#dome.material.dispose();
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
    const place = direction.xz.div(up.add(0.14)).mul(0.11).add(this.#drift);
    const thick = (shift: Node<'vec2'>) =>
      texture(spots, place.add(shift))
        .r.mul(0.72)
        .add(texture(spots, place.add(shift).mul(3.7)).r.mul(0.28));
    const here = thick(this.#towards.xz.mul(0));
    const cover = smoothstep(
      this.#cover.mul(-0.62).add(0.5),
      this.#cover.mul(-0.42).add(0.66),
      here,
    ).mul(smoothstep(0.03, 0.24, up));
    // The side of a cloud that looks to the sun is thinner than its middle.
    const lit = here
      .sub(thick(this.#towards.xz.mul(0.025)))
      .mul(3.2)
      .add(0.62)
      .clamp(0, 1);
    const sunny = direction.dot(this.#towards).clamp(0, 1).pow(12);
    const cloud = mix(this.#cloudShade, this.#cloudLit, lit).add(this.#glow.mul(sunny).mul(0.3));
    return mix(
      this.#air(direction),
      cloud,
      cover.mul(this.#veil.mul(this.#veil).mul(-0.85).add(0.9)),
    );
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
