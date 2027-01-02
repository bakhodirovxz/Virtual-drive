import { CSMShadowNode } from 'three/addons/csm/CSMShadowNode.js';
import { DirectionalLight, type PerspectiveCamera } from 'three/webgpu';
import type { Look } from './daytime';

const SHADOW_PIXELS = 2048;
/** Each shadow picture ends at this many metres from the camera. The nearest is the sharpest. */
const ENDS = [16, 60, 240] as const;
/** The pictures are drawn anew in every frame, in every second, and in every fourth. Nothing that
 * moves fast on the screen is far away. */
const EVERY = [1, 2, 4] as const;
const SHADOWS_END = ENDS[2];
/** Things this far outside the picture still throw a shadow into it. */
const MARGIN = 200;

/** Sunlight or moonlight, with three shadow pictures: sharp close by, and large far away. */
export class Sun {
  readonly light = new DirectionalLight();
  readonly #shadows: CSMShadowNode | null = null;
  #lens = '';
  #frame = 0;

  /** `resolution` is the share of the full sharpness, as in the request. */
  constructor(shadows: boolean, resolution: number) {
    if (!shadows) return;
    const { light } = this;
    const { shadow } = light;
    light.castShadow = true;
    shadow.mapSize.setScalar(Math.round(SHADOW_PIXELS * resolution));
    Object.assign(shadow.camera, { near: 1, far: MARGIN + 3 * SHADOWS_END });
    shadow.bias = -0.0002;
    shadow.normalBias = 0.05;
    this.#shadows = new CSMShadowNode(light, {
      cascades: ENDS.length,
      maxFar: SHADOWS_END,
      lightMargin: MARGIN,
      mode: 'custom',
      customSplitsCallback: (_cascades, _near, far, breaks) => {
        breaks.push(...ENDS.map((end) => end / far));
      },
    });
    this.#shadows.fade = true;
    shadow.shadowNode = this.#shadows;
  }

  show({ towards, light, brightness }: Look): void {
    this.light.position.set(...towards);
    this.light.color.set(light);
    this.light.intensity = brightness;
  }

  /** Once a frame, because the shadow pictures must fit what the camera sees. */
  follow({ projectionMatrix: { elements } }: PerspectiveCamera): void {
    this.#frame++;
    for (const [i, { shadow }] of (this.#shadows?.lights ?? []).entries()) {
      if (!shadow) continue;
      shadow.autoUpdate = false;
      // Not two large ones in the same frame.
      shadow.needsUpdate = this.#frame < 8 || this.#frame % (EVERY[i] ?? 1) === (i === 2 ? 1 : 0);
    }
    const lens = [0, 5, 8, 9].map((i) => elements[i]?.toFixed(3)).join();
    if (lens === this.#lens) return;
    this.#lens = lens;
    this.#shadows?.updateFrustums();
  }

  dispose(): void {
    this.#shadows?.dispose();
    this.light.dispose();
  }
}
