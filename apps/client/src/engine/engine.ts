import { FLOATS_PER_BODY, Simulation, type Push } from '@tosh/sim-wasm';
import {
  BoxGeometry,
  Color,
  DirectionalLight,
  HemisphereLight,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardNodeMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Quaternion,
  Scene,
  Vector3,
  WebGPURenderer,
} from 'three/webgpu';
import type { Backend } from './backend';
import { BenchRecorder } from './bench-recorder';
import { buildBenchScene } from './bench-scene';
import { FixedClock } from './fixed-clock';
import { FrameMeter, type FrameTimes } from './frame-meter';
import { FreeCamera } from './free-camera';

export interface Stats extends FrameTimes {
  backend: Backend;
  drawCalls: number;
  triangles: number;
  textureBytes: number;
}

export interface EngineOptions {
  canvas: HTMLCanvasElement;
  backend: Backend;
  /** The fixed heavy scene for `pnpm bench` instead of the plain floor. */
  bench: boolean;
  /** Records the bench for this long and stores `window.benchResult`. 0 turns it off. */
  measureSeconds: number;
  onStats: (stats: Stats) => void;
  /** The GPU connection is gone. The engine has stopped and must be disposed. */
  onLost: (backend: Backend) => void;
}

const BOXES = 100;
const SEED = 1;
/** Same size as the boxes in crates/sim. */
const BOX_SIZE = [1, 0.8, 0.6] as const;
const PUSH: Push = [3, 8, -3];
/** Sharper than this costs phones a lot and is hard to see. */
const MAX_PIXEL_RATIO = 2;
/** In the bench the boxes are pushed this often, because sleeping bodies cost nothing. */
const BENCH_PUSH_STEPS = 120;

export class Engine {
  readonly #renderer: WebGPURenderer;
  readonly #simulation: Simulation;
  readonly #options: EngineOptions;
  readonly #scene = new Scene();
  readonly #camera = new PerspectiveCamera(60, 1, 0.1, 500);
  readonly #controls: FreeCamera;
  readonly #boxes: InstancedMesh;
  readonly #clock = new FixedClock();
  readonly #meter = new FrameMeter();
  readonly #resize: ResizeObserver;
  readonly #backend: Backend;
  readonly #recorder: BenchRecorder | null;
  #steps = 0;
  #lastFrame = 0;
  #pushNext = false;
  #stopped = false;

  /** Rejects when neither WebGPU nor WebGL 2 works, or the simulation cannot load. */
  static async start(options: EngineOptions): Promise<Engine> {
    const simulation = await Simulation.create(SEED, BOXES);
    const renderer = new WebGPURenderer({
      canvas: options.canvas,
      antialias: true,
      forceWebGL: options.backend === 'webgl2',
    });
    try {
      // three.js itself moves to WebGL 2 when WebGPU has no adapter.
      await renderer.init();
    } catch (error) {
      simulation.dispose();
      throw error;
    }
    return new Engine(options, renderer, simulation);
  }

  private constructor(options: EngineOptions, renderer: WebGPURenderer, simulation: Simulation) {
    this.#options = options;
    this.#renderer = renderer;
    this.#simulation = simulation;
    this.#backend = 'isWebGPUBackend' in renderer.backend ? 'webgpu' : 'webgl2';

    this.#recorder =
      options.measureSeconds > 0 ? new BenchRecorder(options.measureSeconds * 1000) : null;

    this.#camera.position.set(3, 6, options.bench ? 40 : 22);
    this.#controls = new FreeCamera(this.#camera, options.canvas);
    this.#controls.pitch = -0.15;
    this.#boxes = this.#buildScene();

    renderer.onDeviceLost = () => {
      if (this.#stopped) return;
      this.#stop();
      options.onLost(this.#backend);
    };
    this.#resize = new ResizeObserver(() => this.#fitCanvas());
    this.#resize.observe(options.canvas);
    this.#fitCanvas();
    void renderer.setAnimationLoop((time: number) => this.#frame(time));
  }

  /** Pushes the boxes on the next simulation step. */
  push(): void {
    this.#pushNext = true;
  }

  dispose(): void {
    this.#stop();
    this.#controls.dispose();
    this.#resize.disconnect();
    this.#scene.traverse((object) => {
      if (!(object instanceof Mesh)) return;
      object.geometry.dispose();
      object.material.dispose();
    });
    this.#boxes.dispose();
    this.#renderer.dispose();
    this.#simulation.dispose();
  }

  #stop(): void {
    this.#stopped = true;
    void this.#renderer.setAnimationLoop(null);
  }

  #buildScene(): InstancedMesh {
    this.#scene.background = new Color(0x9cc4e4);
    const sun = new DirectionalLight(0xfff1d6, 3);
    sun.position.set(20, 40, 15);
    const floor = new Mesh(
      new PlaneGeometry(400, 400),
      new MeshStandardNodeMaterial({ color: 0x8a9a6b, roughness: 1 }),
    );
    floor.rotation.x = -Math.PI / 2;
    const boxes = new InstancedMesh(
      new BoxGeometry(...BOX_SIZE),
      new MeshStandardNodeMaterial({ roughness: 0.7 }),
      BOXES,
    );
    const colour = new Color();
    for (let i = 0; i < BOXES; i++) boxes.setColorAt(i, colour.setHSL((i * 0.618) % 1, 0.55, 0.5));
    // Its bounds change every frame and it is always near the camera.
    boxes.frustumCulled = false;
    if (this.#options.bench) {
      this.#renderer.shadowMap.enabled = true;
      floor.scale.set(4, 4, 1);
      floor.receiveShadow = boxes.castShadow = boxes.receiveShadow = true;
      this.#scene.add(...buildBenchScene(sun));
    }
    this.#scene.add(sun, new HemisphereLight(0xcfe6ff, 0x6b6b4a, 1.5), floor, boxes);
    return boxes;
  }

  #fitCanvas(): void {
    const { clientWidth: width, clientHeight: height } = this.#options.canvas;
    if (width === 0 || height === 0) return;
    this.#renderer.setPixelRatio(Math.min(devicePixelRatio, MAX_PIXEL_RATIO));
    this.#renderer.setSize(width, height, false);
    this.#camera.aspect = width / height;
    this.#camera.updateProjectionMatrix();
  }

  #frame(time: number): void {
    const elapsed = this.#lastFrame === 0 ? 0 : time - this.#lastFrame;
    this.#lastFrame = time;
    const started = performance.now();

    const steps = this.#clock.advance(elapsed);
    for (let i = 0; i < steps; i++) {
      const push =
        this.#pushNext || (this.#options.bench && ++this.#steps % BENCH_PUSH_STEPS === 0);
      this.#simulation.step(push ? PUSH : undefined);
      this.#pushNext = false;
    }
    const simMs = steps > 0 ? performance.now() - started : 0;
    this.#placeBoxes();
    this.#controls.update(Math.min(elapsed, 100) / 1000);
    this.#renderer.render(this.#scene, this.#camera);

    const cpuMs = performance.now() - started;
    const { render, memory } = this.#renderer.info;
    const load = {
      backend: this.#backend,
      drawCalls: render.drawCalls,
      triangles: render.triangles,
      textureBytes: memory.texturesSize,
    };
    const times = this.#meter.add(elapsed, cpuMs);
    if (times) this.#options.onStats({ ...times, ...load });
    const result = this.#recorder?.add({ elapsedMs: elapsed, cpuMs, simMs });
    if (result) window.benchResult = { ...result, ...load };
  }

  readonly #position = new Vector3();
  readonly #rotation = new Quaternion();
  readonly #scale = new Vector3(1, 1, 1);
  readonly #matrix = new Matrix4();

  #placeBoxes(): void {
    const transforms = this.#simulation.readTransforms();
    for (let i = 0; i < BOXES; i++) {
      const at = i * FLOATS_PER_BODY;
      this.#position.fromArray(transforms, at);
      this.#rotation.fromArray(transforms, at + 3);
      this.#boxes.setMatrixAt(i, this.#matrix.compose(this.#position, this.#rotation, this.#scale));
    }
    this.#boxes.instanceMatrix.needsUpdate = true;
  }
}
