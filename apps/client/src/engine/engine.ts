import walker from '@tosh/content/walker.json';
import surfaces from '@tosh/content/surfaces.json';
import { FLOATS_PER_BODY, Simulation, type Push, type Surface } from '@tosh/sim-wasm';
import {
  ACESFilmicToneMapping,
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
import type { CarView, Stage } from './car/car-camera';
import type { CarName } from './car/cars';
import { DriverInput, type Action } from './car/driver-input';
import { Hearing } from './sound/hearing';
import { Sounds, type Volume } from './sound/sounds';
import { PlayerCar, type DriveState } from './car/player-car';
import type { Signals } from './car/signals';
import type { TimeChoice } from './daytime';
import { Falling } from './falling';
import { FixedClock } from './fixed-clock';
import { FrameMeter, type FrameTimes } from './frame-meter';
import { FreeCamera } from './free-camera';
import { loadManifest, type Manifest } from './map/manifest';
import { GLOW_LAYER, headlights, lampsOn, powerCut, StreetLamps, windowsLit } from './night';
import { PowerCuts } from './power-cuts';
import type { Outline, Road } from './map/plan-files';
import { Town } from './map/town';
import walking from '@tosh/content/walking.json';
import { PlayerPerson } from './person/player-person';
import { GRAPHICS, type Quality } from './quality';
import type { Request } from './request';
import type { SavedGame } from './saved-game';
import { Shade } from './shade';
import { Sky } from './sky';
import { autumn, winter, type Season } from './season';
import { Sun } from './sun';
import { TownClock } from './town-clock';
import { haze, lookIn, wetness, WeatherClock, whiteness, type WeatherChoice } from './weather';
import { around, straight, Tour, type Spot } from './tour';

export interface Stats extends FrameTimes {
  backend: Backend;
  drawCalls: number;
  triangles: number;
  textureBytes: number;
}

export interface EngineOptions {
  canvas: HTMLCanvasElement;
  backend: Backend;
  request: Request;
  quality: Quality;
  /** Where the last visit ended. */
  saved: SavedGame | null;
  onStats: (stats: Stats) => void;
  /** The GPU connection is gone. The engine has stopped and must be disposed. */
  onLost: (backend: Backend) => void;
  /** The player pressed the menu button of a keyboard or gamepad. */
  onMenu: () => void;
}

/** What a tour saw. Read by the tests and by bench/run.mjs. */
export interface TourResult {
  /** GPU memory in bytes at the start, and at the end once all loading is over. */
  memoryBefore: number;
  memoryAfter: number;
  /** The closest that anything missing, or anything still coarse, came to the camera. */
  nearestHole: number;
  nearestFar: number;
  /** Frames in which the ground under the camera was not solid yet. */
  framesWithoutGround: number;
  longestFrameMs: number;
  failedFiles: number;
}

declare global {
  interface Window {
    /** Set by `?tour=drive` and `?tour=map` at the end of the tour. */
    tourResult?: TourResult;
  }
}

/** How far from somebody on foot the menu still shows their car, in metres. */
const MENU_REACH = 100;

/** Why nobody gets out of the car: it moves, or there is a wall on every side. */
export type DoorProblem = 'moving' | 'room';

/** `free` is the flying camera for looking around. */
export type View = CarView | 'free';
const VIEWS: readonly View[] = ['chase', 'bonnet', 'free'];

/** What the map screen draws from. */
export interface PlanData {
  manifest: Manifest;
  roads: Road[];
  outlines: Outline[];
}

const MAP_BASE = `${import.meta.env.BASE_URL}map/`;
const SEED = 1;
const FLOOR_BOXES = 100;
/** Same size as the boxes in crates/sim. */
const BOX_SIZE = [1, 0.8, 0.6] as const;
const PUSH: Push = [3, 8, -3];
/** In the bench the boxes are pushed this often, because sleeping bodies cost nothing. */
const BENCH_PUSH_STEPS = 120;
/** The camera stays this far above whatever is solid below it. */
const CAMERA_ABOVE_GROUND = 1.2;
const FREE_FOV = 60;
/** Higher than anything in the town. */
const FROM_ABOVE = 500;
const TOUR_HEIGHT = 10;
const TOUR_SPEEDS = { drive: 120 / 3.6, map: 400 };
/** Everything must have been quiet for this long before GPU memory is read. */
const QUIET_MS = 1500;
/** Seconds between two pictures of the light from all sides, while the weather turns or only the
 * hours pass. */
const SKY_EVERY = { weather: 1, hours: 5 };
/** From this much fog or dusk on, the headlights burn. */
const DRIVERS_LIGHT = { haze: 0.0015, lamps: 0.35 };

export class Engine {
  readonly #renderer: WebGPURenderer;
  readonly #simulation: Simulation;
  readonly #options: EngineOptions;
  readonly #scene = new Scene();
  readonly #camera = new PerspectiveCamera(FREE_FOV, 1, 0.1, 500);
  readonly #controls: FreeCamera;
  /** Only on the plain floor. */
  readonly #boxes: InstancedMesh | null;
  readonly #input: DriverInput;
  readonly #car: PlayerCar | null = null;
  #surfaces: readonly string[] = [];
  readonly #person: PlayerPerson | null = null;
  /** Why the door did not open, and for how many seconds to say it. */
  #refusal: { why: DoorProblem; left: number } | null = null;
  readonly #sounds = new Sounds();
  #hearing: Hearing | null = null;
  /** The button on the screen is held. */
  #hornButton = false;
  #hornHeld = false;
  /** It is dark or foggy. */
  #needsLight = false;
  #view: View = 'free';
  /** In the menu the car stands still and the camera walks round it. */
  #menu = false;
  readonly #clock = new FixedClock();
  readonly #meter = new FrameMeter();
  readonly #resize: ResizeObserver;
  readonly #backend: Backend;
  readonly #town: Town | null;
  readonly #manifest: Manifest | null;
  readonly #sun: Sun | null = null;
  #sky: Sky | null = null;
  #shade: Shade | null = null;
  #lamps: StreetLamps | null = null;
  #lampVersion = -1;
  readonly #hours = new TownClock();
  readonly #power = new PowerCuts();
  readonly #weather = new WeatherClock();
  #falling: Falling | null = null;
  #skyAge = 0;
  #recorder: BenchRecorder | null = null;
  #steps = 0;
  #lastFrame = 0;
  #pushNext = false;
  #stopped = false;
  #ground = 0;
  /** Height above the ground that the camera takes as soon as the ground is known. */
  #landAt: number | null = null;
  readonly #before = new Vector3();
  readonly #velocity = new Vector3();
  #tour: Tour | null = null;
  #tourResult: TourResult | null = null;
  #quietMs = 0;
  #heaviest = { drawCalls: 0, triangles: 0 };

  /** Rejects when neither WebGPU nor WebGL 2 works, or the simulation cannot load. */
  static async start(options: EngineOptions): Promise<Engine> {
    const manifest = options.request.scene === 'town' ? await loadManifest(MAP_BASE) : null;
    const simulation = manifest
      ? await Simulation.createWithMap(SEED, 0, manifest.tile, groundOf(manifest))
      : await Simulation.create(SEED, FLOOR_BOXES);
    const renderer = new WebGPURenderer({
      canvas: options.canvas,
      antialias: true,
      forceWebGL: options.backend === 'webgl2',
    });
    try {
      // three.js itself moves to WebGL 2 when WebGPU has no adapter.
      await renderer.init();
      const { lod, fine } = GRAPHICS[options.quality];
      const town = manifest
        ? await Town.load(
            {
              base: MAP_BASE,
              manifest,
              lod: manifest.lod[lod],
              shadows: fine,
              simulation,
            },
            renderer,
          )
        : null;
      return new Engine(options, renderer, simulation, town, manifest);
    } catch (error) {
      simulation.dispose();
      throw error;
    }
  }

  private constructor(
    options: EngineOptions,
    renderer: WebGPURenderer,
    simulation: Simulation,
    town: Town | null,
    manifest: Manifest | null,
  ) {
    this.#options = options;
    this.#renderer = renderer;
    // A picture is drawn in several rounds, and all of them count.
    renderer.info.autoReset = false;
    this.#simulation = simulation;
    this.#town = town;
    this.#manifest = manifest;
    this.#backend = 'isWebGPUBackend' in renderer.backend ? 'webgpu' : 'webgl2';

    this.#controls = new FreeCamera(this.#camera, options.canvas);
    this.#boxes = town ? null : this.#buildBoxes(FLOOR_BOXES);
    this.#input = new DriverInput(options.canvas, (action) => this.#act(action));
    if (town && manifest) {
      const { fine } = GRAPHICS[options.quality];
      this.#sun = new Sun(fine, options.request.resolution);
      this.#car = new PlayerCar(simulation, this.#scene, fine);
      this.#surfaces = surfaceNames(manifest);
      this.#hearing = new Hearing(this.#sounds, this.#surfaces);
      this.#person = new PlayerPerson(simulation, this.#scene, fine);
      this.#buildTownScene(town, this.#sun, manifest);
      this.#startDriving(town, this.#car);
    } else this.#buildFloorScene();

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

  get hasMap(): boolean {
    return this.#town !== null;
  }

  /** Place and direction of the camera, for the map screen. */
  view(): { x: number; z: number; yaw: number } {
    const spot = this.#view === 'free' ? null : this.#person?.spot;
    if (spot) return { x: spot.x, z: spot.z, yaw: spot.yaw };
    if (this.#view !== 'free' && this.#car?.ready) {
      const { x, z } = this.#car.position;
      return { x, z, yaw: this.#car.yaw };
    }
    const { x, z } = this.#camera.position;
    return { x, z, yaw: this.#controls.yaw };
  }

  /** Jumps to a place, with the car unless the free camera is on. */
  moveTo(x: number, z: number): void {
    if (this.#view !== 'free') this.#placeCar(x, z, this.#car?.yaw ?? 0);
    this.#flyTo(x, z);
  }

  /** Takes the camera to a place, where it stands above the ground as soon as that is known. */
  #flyTo(x: number, z: number, height = 5): void {
    this.#camera.position.set(x, FROM_ABOVE, z);
    this.#before.copy(this.#camera.position);
    this.#landAt = height;
  }

  async plan(): Promise<PlanData | null> {
    if (!this.#town || !this.#manifest) return null;
    const [roads, outlines] = await Promise.all([this.#town.roads(), this.#town.outlines()]);
    return { manifest: this.#manifest, roads, outlines };
  }

  setTime(time: TimeChoice): void {
    this.#hours.choose(time);
    this.#showSky(true);
  }

  setSeason(season: Season): void {
    this.#hours.season = this.#weather.season = season;
    this.#showSky(true);
  }

  /** What the clock of the town shows, from 0 up to 24. */
  get hour(): number {
    return this.#hours.hour;
  }

  setWeather(choice: WeatherChoice): void {
    this.#weather.choose(choice);
    this.#showSky(true);
  }

  #showSky(fully: boolean): void {
    const look = lookIn(this.#hours.look, this.#weather.air);
    this.#renderer.toneMappingExposure = look.exposure;
    lampsOn.value = look.lamps;
    windowsLit.value = look.windows;
    if (this.#lamps) this.#lamps.group.visible = look.lamps > 0;
    this.#needsLight =
      look.lamps > DRIVERS_LIGHT.lamps || this.#weather.air.haze > DRIVERS_LIGHT.haze;
    autumn.value = Number(this.#hours.season === 'autumn');
    winter.value = Number(this.#hours.season === 'winter');
    this.#sun?.show(look);
    this.#sky?.show(look, this.#weather.air, fully);
    if (fully) this.#skyAge = 0;
    if (!this.#weather.turning && !this.#hours.running) this.#sky?.rest();
  }

  #updateSky(seconds: number): void {
    const weather = this.#weather;
    const hours = this.#hours;
    const turned = weather.turning;
    weather.advance(seconds);
    hours.advance(seconds);
    const { x, z } = this.#camera.position;
    this.#power.advance(seconds, hours.season, x, z);
    powerCut.value.set(this.#power.x, this.#power.z, this.#power.radius, this.#power.dark);
    // Every frame, because another engine may start and stop at the same time as this one.
    const signals = this.#car?.signals;
    if (signals) signals.needed = this.#needsLight;
    headlights.value = Number(signals?.lights ?? this.#needsLight);
    haze.value = weather.air.haze;
    wetness.value = weather.wet;
    whiteness.value = weather.white;
    this.#simulation.setWeather(weather.ground);
    this.#skyAge += seconds;
    const old = this.#skyAge > (turned ? SKY_EVERY.weather : SKY_EVERY.hours);
    if (turned || hours.running) this.#showSky(old || (turned && !weather.turning));
    if (this.#sky) this.#falling?.update(weather.air, this.#velocity, this.#sky.air, seconds);
  }

  setHeightView(on: boolean): void {
    this.#town?.setHeightView(on);
  }

  /** Pushes the boxes on the next simulation step. */
  push(): void {
    this.#pushNext = true;
  }

  /** What the player sees and how the car is doing. The car is null while it is on its way. */
  driving(): {
    view: View;
    drive: DriveState | null;
    signals: Signals | null;
    /** Null in the car. */
    walk: { nearCar: boolean } | null;
    refusal: DoorProblem | null;
  } {
    const car = this.#car;
    const person = this.#person;
    return {
      view: this.#view,
      drive: car?.state() ?? null,
      signals: car?.signals ?? null,
      walk: person?.onFoot ? { nearCar: person.nearCar } : null,
      refusal: this.#refusal?.why ?? null,
    };
  }

  /** Lights and indicators, from a button or a key. */
  signal(action: 'lights' | 'left' | 'right' | 'hazard'): void {
    const signals = this.#car?.signals;
    if (!signals || this.#view === 'free' || this.#person?.onFoot) return;
    if (action === 'lights') signals.switchLights();
    else if (action === 'hazard') signals.warn();
    else signals.indicate(action);
  }

  /** The horn sounds while its button is held. */
  holdHorn(held: boolean): void {
    this.#hornButton = held;
  }

  setVolume(volume: Volume): void {
    this.#sounds.volume = volume;
  }

  #listen(): void {
    const [car, person] = [this.#car, this.#person];
    if (!car || !person || !this.#hearing) return;
    const { air, wet, white } = this.#weather;
    const { signals } = car;
    this.#hearing.update({
      car: car.numbers,
      limit: car.limit,
      // The free camera leaves the car behind.
      riding: !person.onFoot && this.#view !== 'free',
      lit: signals.lit('left') || signals.lit('right'),
      horn: this.#hornHeld,
      steps: person.steps,
      landings: person.landings,
      walking: person.speed,
      ground: () => {
        const { x, y, z } = person.position;
        return this.#surfaces[this.#simulation.surfaceBelow([x, y + 0.3, z]) ?? 0];
      },
      air: { rain: air.rain, storm: Math.max(air.dust, air.snow), wet, white },
    });
  }

  /** The name of the map, for the places on it. */
  get area(): string | undefined {
    return this.#manifest?.area;
  }

  /** Parks the car for the menu, which covers this much of the screen. Null drives on. */
  setMenu(stage: Stage | null): void {
    const car = this.#car;
    if (!car) return;
    car.stage = stage;
    if (this.#menu === (stage !== null)) return;
    this.#menu = stage !== null;
    this.#sounds.menu = this.#menu;
    this.#setView(this.#view === 'free' ? 'chase' : this.#view);
  }

  /** The car and its paint, counted from 0. */
  garage(): { car: CarName; paint: number } | null {
    return this.#car?.chosen ?? null;
  }

  chooseCar(name: CarName): void {
    this.#input.release();
    this.#car?.choose(name);
  }

  paintCar(index: number): void {
    this.#car?.paint(index);
  }

  /** Everything that the next visit needs. Null when there is no car yet. */
  save(): SavedGame | null {
    const game = this.#car?.save();
    if (!game || !this.#manifest) return null;
    const walk = this.#person?.spot;
    return { area: this.#manifest.area, ...game, hour: this.hour, ...(walk ? { walk } : {}) };
  }

  nextView(): void {
    if (!this.#car || this.#tour) return;
    if (this.#person?.onFoot) {
      this.#setView(this.#view === 'free' ? 'chase' : 'free');
      return;
    }
    this.#setView(VIEWS[(VIEWS.indexOf(this.#view) + 1) % VIEWS.length] ?? 'chase');
  }

  resetCar(): void {
    if (this.#view === 'free') return;
    this.#input.release();
    // On foot this is the way back to a car that is lost, or too far away.
    const spot = this.#person?.spot;
    if (spot) this.#placeCar(spot.x, spot.z, spot.yaw);
    else this.#car?.reset();
  }

  /** Puts the car somewhere, with the player in it. */
  #placeCar(x: number, z: number, yaw: number): void {
    this.#person?.ride();
    this.#car?.place(x, z, yaw);
  }

  /** Lets the camera float from where it is to its next place, instead of jumping. */
  #glide(): void {
    this.#glideFrom.place.copy(this.#camera.position);
    this.#glideFrom.turn.copy(this.#camera.quaternion);
    this.#glideLeft = 1;
  }

  #glideOn(seconds: number): void {
    if (this.#glideLeft <= 0) return;
    this.#glideLeft = Math.max(0, this.#glideLeft - seconds / walking.door_seconds);
    const back = this.#glideLeft ** 2 * (3 - 2 * this.#glideLeft);
    this.#camera.position.lerp(this.#glideFrom.place, back);
    this.#camera.quaternion.slerp(this.#glideFrom.turn, back);
  }

  readonly #glideFrom = { place: new Vector3(), turn: new Quaternion() };
  #glideLeft = 0;

  /** Gets into the car or out of it. */
  useDoor(): void {
    const [person, car] = [this.#person, this.#car];
    if (!person || !car?.ready || this.#view === 'free' || this.#menu) return;
    this.#input.release();
    if (person.onFoot) {
      if (!person.enter()) return;
      this.#glide();
      this.#sounds.play('door');
      return;
    }
    if (!person.atWheel) return;
    this.#refusal = null;
    if (person.leave()) {
      this.#glide();
      this.#sounds.play('door');
      return;
    }
    const moving = Math.abs(car.state()?.speed ?? 0) > walker.car_speed;
    this.#refusal = { why: moving ? 'moving' : 'room', left: walking.message_seconds };
  }

  nextCar(): void {
    if (this.#view === 'free' || this.#person?.onFoot) return;
    // Or the new car would drive off at once, because the old one was still under way.
    this.#input.release();
    this.#car?.next();
  }

  repaintCar(): void {
    if (this.#view !== 'free' && !this.#person?.onFoot) this.#car?.repaint();
  }

  #act(action: Action): void {
    if (action === 'menu') this.#options.onMenu();
    else if (this.#menu) return;
    else if (action === 'door') this.useDoor();
    else if (action === 'camera') this.nextView();
    else if (action === 'reset') this.resetCar();
    else if (action === 'nextCar') this.nextCar();
    else if (action === 'paint') this.repaintCar();
    else this.signal(action);
  }

  #setView(view: View): void {
    const car = this.#car;
    if (!car) return;
    this.#view = view;
    this.#input.driving = view !== 'free' && !this.#menu;
    this.#input.release();
    if (view === 'free') {
      this.#camera.fov = FREE_FOV;
      this.#camera.updateProjectionMatrix();
      this.#controls.takeOver();
      return;
    }
    this.#controls.active = false;
    car.view = view;
    const { x, z } = this.#camera.position;
    if (!car.placed) car.place(x, z, this.#controls.yaw);
  }

  /** A visit to a given place, and every tour, begin with the free camera. */
  #startDriving(town: Town, car: PlayerCar): void {
    town.roads().then(
      (roads) => car.setRoads(roads),
      (error: unknown) => {
        if (!this.#stopped) console.error(error);
      },
    );
    const { request, saved } = this.#options;
    const { at, tour } = request;
    if (saved) car.restore(saved);
    const last = this.#manifest && !at && !tour ? savedPlace(saved, this.#manifest) : null;
    if (last?.walk) {
      this.#person?.stand(last.walk);
      car.place(last.x, last.z, last.yaw);
    }
    if (!at && !tour) this.#setView('chase');
  }

  dispose(): void {
    this.#stop();
    this.#controls.dispose();
    this.#input.dispose();
    this.#sounds.dispose();
    this.#car?.dispose();
    this.#person?.dispose();
    this.#resize.disconnect();
    this.#town?.dispose();
    this.#sky?.dispose();
    this.#sun?.dispose();
    this.#shade?.dispose();
    this.#lamps?.dispose();
    this.#falling?.dispose();
    this.#scene.traverse((object) => {
      if (!(object instanceof Mesh)) return;
      object.geometry.dispose();
      object.material.dispose();
    });
    this.#boxes?.dispose();
    this.#renderer.dispose();
    this.#simulation.dispose();
  }

  #stop(): void {
    this.#stopped = true;
    void this.#renderer.setAnimationLoop(null);
  }

  #buildBoxes(count: number): InstancedMesh {
    const boxes = new InstancedMesh(
      new BoxGeometry(...BOX_SIZE),
      new MeshStandardNodeMaterial({ roughness: 0.7 }),
      count,
    );
    const colour = new Color();
    for (let i = 0; i < count; i++) boxes.setColorAt(i, colour.setHSL((i * 0.618) % 1, 0.55, 0.5));
    // Its bounds change every frame and it is always near the camera.
    boxes.frustumCulled = false;
    this.#scene.add(boxes);
    return boxes;
  }

  #buildFloorScene(): void {
    const bench = this.#options.request.scene === 'bench';
    this.#camera.position.set(3, 6, bench ? 40 : 22);
    this.#controls.pitch = -0.15;
    this.#scene.background = new Color(0x9cc4e4);
    const sun = new DirectionalLight(0xfff1d6, 3);
    sun.position.set(20, 40, 15);
    const floor = new Mesh(
      new PlaneGeometry(400, 400),
      new MeshStandardNodeMaterial({ color: 0x8a9a6b, roughness: 1 }),
    );
    floor.rotation.x = -Math.PI / 2;
    if (bench) {
      this.#renderer.shadowMap.enabled = true;
      floor.scale.set(4, 4, 1);
      floor.receiveShadow = true;
      if (this.#boxes) this.#boxes.castShadow = this.#boxes.receiveShadow = true;
      this.#scene.add(...buildBenchScene(sun));
    }
    this.#scene.add(sun, new HemisphereLight(0xcfe6ff, 0x6b6b4a, 1.5), floor);
    this.#startRecording();
  }

  #buildTownScene(town: Town, sun: Sun, manifest: Manifest): void {
    const { at } = this.#options.request;
    const [east, north, heading] = manifest.start;
    const radians = Math.PI / 180;
    const last = at ? null : savedPlace(this.#options.saved, manifest);
    this.#controls.yaw = last?.yaw ?? -(at?.[3] ?? heading) * radians;
    this.#controls.pitch = (at?.[4] ?? -5) * radians;
    this.#flyTo(
      last?.walk?.x ?? last?.x ?? at?.[0] ?? east,
      last?.walk?.z ?? last?.z ?? -(at?.[1] ?? north),
      at?.[2],
    );

    const { far } = manifest.lod[GRAPHICS[this.#options.quality].lod];
    this.#camera.near = 0.3;
    this.#camera.far = far * 1.5;
    this.#camera.updateProjectionMatrix();
    this.#renderer.toneMapping = ACESFilmicToneMapping;
    this.#renderer.shadowMap.enabled = sun.light.castShadow;
    // Without this a corner three kilometres from the origin trembles by a fraction of a mm.
    this.#renderer.highPrecision = true;
    this.#camera.layers.enable(GLOW_LAYER);
    this.#sky = new Sky(this.#renderer, this.#scene, far * 0.95);
    if (GRAPHICS[this.#options.quality].fine)
      this.#shade = new Shade(this.#renderer, this.#scene, town.props.group);
    this.#lamps = new StreetLamps(GRAPHICS[this.#options.quality].lamps);
    this.#falling = new Falling(GRAPHICS[this.#options.quality].drops);
    this.#scene.add(sun.light, sun.light.target, town.group);
    this.#scene.add(this.#lamps.group, this.#falling.mesh);
    const { request, saved } = this.#options;
    this.#hours.hour = request.hour ?? saved?.hour ?? this.#hours.hour;
    const { x, z } = this.#camera.position;
    if (request.dark) this.#power.force(x, z);
    this.#showSky(true);
  }

  #startRecording(): void {
    const { measureSeconds } = this.#options.request;
    if (measureSeconds > 0) this.#recorder = new BenchRecorder(measureSeconds * 1000);
  }

  #fitCanvas(): void {
    const { clientWidth: width, clientHeight: height } = this.#options.canvas;
    if (width === 0 || height === 0) return;
    const { request, quality } = this.#options;
    const sharp = Math.min(devicePixelRatio, GRAPHICS[quality].pixels);
    this.#renderer.setPixelRatio(sharp * request.resolution);
    this.#renderer.setSize(width, height, false);
    this.#camera.aspect = width / height;
    this.#camera.updateProjectionMatrix();
  }

  #frame(time: number): void {
    const elapsed = this.#lastFrame === 0 ? 0 : time - this.#lastFrame;
    this.#lastFrame = time;
    const started = performance.now();
    this.#renderer.info.reset();

    const { scene } = this.#options.request;
    const seconds = Math.min(elapsed, 100) / 1000;
    const held = this.#input.read(seconds);
    const onFoot = this.#person?.onFoot ?? false;
    this.#hornHeld = held.horn || (this.#hornButton && this.#input.driving);
    if (onFoot) {
      this.#person?.walk(held.walk);
      this.#car?.stand(seconds);
    } else this.#car?.drive(this.#menu ? { ...held, handbrake: 1 } : held, seconds);
    if (this.#refusal && (this.#refusal.left -= seconds) < 0) this.#refusal = null;
    const steps = this.#clock.advance(elapsed);
    for (let i = 0; i < steps; i++) {
      const push = this.#pushNext || (scene === 'bench' && ++this.#steps % BENCH_PUSH_STEPS === 0);
      this.#simulation.step(push ? PUSH : undefined);
      this.#pushNext = false;
      this.#car?.stepped();
      this.#person?.stepped();
      this.#takeSeat();
    }
    const simMs = steps > 0 ? performance.now() - started : 0;
    if (this.#boxes) this.#placeBoxes(this.#boxes);
    this.#controls.update(seconds);
    this.#followCar(seconds);
    this.#listen();
    if (this.#town) this.#updateTown(this.#town, elapsed);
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
    // The loading message stays until the town around the start is complete.
    if (times && (this.#town?.open ?? true)) this.#options.onStats({ ...times, ...load });
    if (!this.#recorder) return;
    // The heaviest frame counts, because a tour sees something else in every frame.
    this.#heaviest = {
      drawCalls: Math.max(this.#heaviest.drawCalls, load.drawCalls),
      triangles: Math.max(this.#heaviest.triangles, load.triangles),
    };
    const result = this.#recorder.add({ elapsedMs: elapsed, cpuMs, simMs });
    if (result) window.benchResult = { ...result, ...load, ...this.#heaviest };
  }

  /** A car that was put somewhere, or exchanged, has appeared under the player. */
  #takeSeat(): void {
    const [id, person] = [this.#car?.id ?? null, this.#person];
    if (id !== null && person && !person.onFoot && person.car !== id) person.sit(id);
  }

  #followCar(seconds: number): void {
    const look = this.#input.takeLook();
    const [car, person] = [this.#car, this.#person];
    if (!car || !person) return;
    if (car.ready) {
      car.driven = person.atWheel;
      car.draw(this.#clock.share);
    }
    person.draw(this.#clock.share, seconds, car.drawn);
    if (this.#view === 'free') return;
    // The menu shows the car that is chosen there, unless its surroundings would have to load.
    const shown = this.#menu && car.ready && car.position.distanceTo(person.position) < MENU_REACH;
    if (person.onFoot && !shown) {
      if (!person.ready) return;
      person.look(look);
      person.follow(this.#camera, seconds);
      this.#glideOn(seconds);
      this.#ground = person.position.y;
      this.#landAt = null;
      return;
    }
    if (!car.ready) return;
    car.follow(this.#camera, look, seconds);
    this.#glideOn(seconds);
    this.#ground = car.position.y;
    this.#landAt = null;
  }

  #updateTown(town: Town, elapsed: number): void {
    const { position } = this.#camera;
    const seconds = elapsed / 1000;
    if (this.#tour) this.#followTour(this.#tour, town, elapsed);
    const followed = this.#person?.onFoot ? this.#person.ready : this.#car?.ready;
    if (this.#view === 'free' || !followed) this.#stayAboveGround(position);

    if (elapsed > 0) {
      const speed = this.#step.copy(position).sub(this.#before).divideScalar(seconds);
      // Smooth, because frame times jump about. A jump across the map is not a speed.
      if (speed.length() < 1000) this.#velocity.lerp(speed, Math.min(1, seconds * 4));
      else this.#velocity.set(0, 0, 0);
    }
    this.#before.copy(position);
    const { x, z } = position;
    town.update(this.#camera, { x, z, vx: this.#velocity.x, vz: this.#velocity.z });
    this.#sun?.follow(this.#camera);
    this.#sky?.follow(seconds);
    this.#updateSky(seconds);
    this.#lightLamps(town);
    this.#shade?.render(this.#camera);

    if (town.open && !this.#recorder) this.#startRecording();
    if (town.open && !this.#tour && !this.#tourResult) this.#startTourWhenQuiet(town, elapsed);
    if (this.#tourResult && !this.#tour) this.#finishTourWhenQuiet(town, this.#tourResult, elapsed);
  }

  readonly #step = new Vector3();

  #lightLamps({ props }: Town): void {
    const lamps = this.#lamps;
    if (!lamps?.group.visible) return;
    if (this.#lampVersion !== props.version) lamps.set(props.lamps());
    this.#lampVersion = props.version;
    lamps.follow(this.#camera);
  }

  #stayAboveGround(position: Vector3): void {
    const { x, y, z } = position;
    const ground = this.#simulation.heightBelow([x, y + 0.5, z]);
    if (ground === undefined) return;
    this.#ground = ground;
    if (this.#landAt !== null) {
      position.y = ground + this.#landAt;
      this.#before.copy(position);
      this.#landAt = null;
    }
    position.y = Math.max(position.y, ground + CAMERA_ABOVE_GROUND);
  }

  #isQuiet(town: Town, elapsed: number): boolean {
    this.#quietMs = town.report.settled ? this.#quietMs + Math.min(elapsed, 50) : 0;
    return this.#quietMs > QUIET_MS;
  }

  #startTourWhenQuiet(town: Town, elapsed: number): void {
    const { tour } = this.#options.request;
    if (!tour || !this.#manifest || !this.#isQuiet(town, elapsed)) return;
    this.#quietMs = 0;
    const { x, z, yaw } = this.view();
    const start: Spot = [x, z];
    const route = tour === 'drive' ? straight(start, yaw) : around(start, this.#manifest.bounds);
    this.#tour = new Tour(route, TOUR_SPEEDS[tour]);
    this.#tourResult = {
      memoryBefore: this.#renderer.info.memory.total,
      memoryAfter: 0,
      nearestHole: Infinity,
      nearestFar: Infinity,
      framesWithoutGround: 0,
      longestFrameMs: 0,
      failedFiles: 0,
    };
  }

  #followTour(tour: Tour, town: Town, elapsed: number): void {
    const { x, z, yaw, done } = tour.advance(elapsed / 1000);
    const { position } = this.#camera;
    const ground = this.#simulation.heightBelow([x, FROM_ABOVE, z]);
    position.set(x, (ground ?? this.#ground) + TOUR_HEIGHT, z);
    this.#controls.yaw = yaw;
    this.#camera.rotation.y = yaw;
    const result = this.#tourResult;
    if (result) {
      result.nearestHole = Math.min(result.nearestHole, town.report.nearestHole);
      result.nearestFar = Math.min(result.nearestFar, town.report.nearestFar);
      result.longestFrameMs = Math.max(result.longestFrameMs, elapsed);
      if (ground === undefined) result.framesWithoutGround++;
    }
    if (done) this.#tour = null;
  }

  #finishTourWhenQuiet(town: Town, result: TourResult, elapsed: number): void {
    if (window.tourResult || !this.#isQuiet(town, elapsed)) return;
    window.tourResult = {
      ...result,
      memoryAfter: this.#renderer.info.memory.total,
      failedFiles: town.report.failedFiles,
    };
  }

  readonly #position = new Vector3();
  readonly #rotation = new Quaternion();
  readonly #scale = new Vector3(1, 1, 1);
  readonly #matrix = new Matrix4();

  #placeBoxes(boxes: InstancedMesh): void {
    const transforms = this.#simulation.readTransforms();
    for (let i = 0; i < boxes.count; i++) {
      const at = i * FLOATS_PER_BODY;
      this.#position.fromArray(transforms, at);
      this.#rotation.fromArray(transforms, at + 3);
      boxes.setMatrixAt(i, this.#matrix.compose(this.#position, this.#rotation, this.#scale));
    }
    boxes.instanceMatrix.needsUpdate = true;
  }
}

/** The last place, as long as it is on this map. */
function savedPlace(saved: SavedGame | null, { area, bounds }: Manifest): SavedGame | null {
  if (saved?.area !== area) return null;
  const { x, z } = saved;
  const inside = x > bounds.west && x < bounds.east && -z > bounds.south && -z < bounds.north;
  return inside ? saved : null;
}

/** In the order in which the simulation counts them. */
const surfaceNames = (manifest: Manifest) => [...manifest.surfaces, 'ground'];

/** Every surface of the map, and the open ground last. */
function groundOf(manifest: Manifest): Surface[] {
  const known: Record<string, Surface> = surfaces.surfaces;
  return surfaceNames(manifest).map((name) => {
    const surface = known[name];
    if (!surface) throw new Error(`packages/content/surfaces.json has no ${name}`);
    return surface;
  });
}
