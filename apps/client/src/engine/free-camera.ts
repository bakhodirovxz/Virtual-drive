import type { PerspectiveCamera } from 'three/webgpu';

const SPEED = 12; // m/s
/** With Shift held: 120 km/h times two, to cross the map in a reasonable time. */
const FAST = 67;
const LOOK_RADIANS_PER_PIXEL = 0.004;
const STICK_RADIANS_PER_SECOND = 2;
const STICK_DEAD_ZONE = 0.15;
const PINCH_METRES_PER_PIXEL = 0.04;
const MAX_PITCH = Math.PI / 2 - 0.01;

/** Physical keys, so WASD stays in place on a Russian layout. */
const KEYS: Record<string, readonly [right: number, up: number, forward: number]> = {
  KeyW: [0, 0, 1],
  ArrowUp: [0, 0, 1],
  KeyS: [0, 0, -1],
  ArrowDown: [0, 0, -1],
  KeyD: [1, 0, 0],
  ArrowRight: [1, 0, 0],
  KeyA: [-1, 0, 0],
  ArrowLeft: [-1, 0, 0],
  KeyE: [0, 1, 0],
  KeyQ: [0, -1, 0],
  ShiftLeft: [0, 0, 0],
  ShiftRight: [0, 0, 0],
};

/** Debug camera. Keyboard or left stick: move. Drag or right stick: look. Pinch: forward. */
export class FreeCamera {
  /** While this is off, nothing moves and keys are not remembered. */
  active = true;
  yaw = 0;
  pitch = 0;
  readonly #held = new Set<string>();
  readonly #pointers = new Map<number, { x: number; y: number }>();
  readonly #listeners = new AbortController();

  constructor(
    private readonly camera: PerspectiveCamera,
    canvas: HTMLCanvasElement,
  ) {
    const { signal } = this.#listeners;
    window.addEventListener('keydown', (e) => this.#keyDown(e), { signal });
    window.addEventListener('keyup', (e) => this.#held.delete(e.code), { signal });
    // A key released in another window never sends keyup here.
    window.addEventListener('blur', () => this.#releaseAll(), { signal });
    canvas.addEventListener('pointerdown', (e) => this.#pointerDown(e, canvas), { signal });
    canvas.addEventListener('pointermove', (e) => this.#pointerMove(e), { signal });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const)
      canvas.addEventListener(type, (e) => this.#pointers.delete(e.pointerId), { signal });
  }

  update(seconds: number): void {
    if (!this.active) return;
    let [right, up, forward] = [0, 0, 0];
    for (const code of this.#held) {
      const [x, y, z] = KEYS[code] ?? [0, 0, 0];
      right += x;
      up += y;
      forward += z;
    }
    const pad = navigator.getGamepads().find((p) => p?.connected && p.mapping === 'standard');
    if (pad) {
      const axis = (i: number) => {
        const value = pad.axes[i] ?? 0;
        return Math.abs(value) < STICK_DEAD_ZONE ? 0 : value;
      };
      right += axis(0);
      forward -= axis(1);
      const turn = STICK_RADIANS_PER_SECOND * seconds;
      this.#look(axis(2) * turn, axis(3) * turn);
    }
    const length = Math.hypot(right, up, forward);
    const fast = this.#held.has('ShiftLeft') || this.#held.has('ShiftRight');
    const metres = ((fast ? FAST : SPEED) * seconds) / Math.max(1, length);
    this.#move(right * metres, up * metres, forward * metres);
    this.camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
  }

  /** Starts from where the camera looks now. */
  takeOver(): void {
    this.#releaseAll();
    const { x, y } = this.camera.rotation;
    [this.pitch, this.yaw] = [x, y];
    this.active = true;
  }

  dispose(): void {
    this.#listeners.abort();
    this.#releaseAll();
  }

  #releaseAll(): void {
    this.#held.clear();
    this.#pointers.clear();
  }

  #keyDown(event: KeyboardEvent): void {
    const typing = event.target instanceof Element && event.target.closest('select, input');
    if (
      !this.active ||
      !(event.code in KEYS) ||
      typing ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey
    )
      return;
    event.preventDefault();
    this.#held.add(event.code);
  }

  #pointerDown(event: PointerEvent, canvas: HTMLCanvasElement): void {
    if (!this.active) return;
    canvas.setPointerCapture(event.pointerId);
    this.#pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  }

  #pointerMove(event: PointerEvent): void {
    const pointer = this.#pointers.get(event.pointerId);
    if (!pointer) return;
    const [dx, dy] = [event.clientX - pointer.x, event.clientY - pointer.y];
    const before = this.#spread();
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    if (this.#pointers.size === 1)
      this.#look(dx * LOOK_RADIANS_PER_PIXEL, dy * LOOK_RADIANS_PER_PIXEL);
    else this.#move(0, 0, (this.#spread() - before) * PINCH_METRES_PER_PIXEL);
  }

  /** Distance between the first two fingers, in pixels. */
  #spread(): number {
    const [a, b] = this.#pointers.values();
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  }

  #look(right: number, down: number): void {
    this.yaw -= right;
    this.pitch = Math.min(MAX_PITCH, Math.max(-MAX_PITCH, this.pitch - down));
  }

  #move(right: number, up: number, forward: number): void {
    const [sin, cos] = [Math.sin(this.yaw), Math.cos(this.yaw)];
    const level = forward * Math.cos(this.pitch);
    this.camera.position.x += right * cos - level * sin;
    this.camera.position.y += up + forward * Math.sin(this.pitch);
    this.camera.position.z += -right * sin - level * cos;
  }
}
