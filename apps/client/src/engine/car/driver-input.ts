import type { Device, Held } from './steering';

/** Things that happen once when a key or button goes down. */
export type Action =
  | 'camera'
  | 'reset'
  | 'nextCar'
  | 'paint'
  | 'menu'
  | 'lights'
  | 'left'
  | 'right'
  | 'hazard'
  | 'door';

/** Where somebody on foot wants to go, as seen on the screen. */
export interface Walk {
  right: number;
  ahead: number;
  run: boolean;
  jump: boolean;
}

/** Physical keys, so WASD stays in place on a Russian layout. */
const HELD_KEYS: Record<string, 'left' | 'right' | 'gas' | 'brake' | 'handbrake' | 'horn' | 'run'> =
  {
    KeyW: 'gas',
    ArrowUp: 'gas',
    KeyS: 'brake',
    ArrowDown: 'brake',
    KeyA: 'left',
    ArrowLeft: 'left',
    KeyD: 'right',
    ArrowRight: 'right',
    Space: 'handbrake',
    KeyH: 'horn',
    ShiftLeft: 'run',
    ShiftRight: 'run',
  };
const ACTION_KEYS: Record<string, Action> = {
  KeyC: 'camera',
  KeyR: 'reset',
  KeyV: 'nextCar',
  KeyB: 'paint',
  Escape: 'menu',
  KeyL: 'lights',
  KeyQ: 'left',
  KeyE: 'right',
  KeyX: 'hazard',
  KeyF: 'door',
};
/** Buttons of a standard gamepad: the triggers, the lower button and the left stick.
 * On foot the right trigger runs and the lower button jumps. */
const PAD = { brake: 6, gas: 7, handbrake: 0, horn: 10 };
/** The right stick, view, right, left, menu, the cross up and down, the two bumpers, and the upper
 * button. */
const ACTION_BUTTONS: Record<number, Action> = {
  11: 'camera',
  8: 'reset',
  1: 'nextCar',
  2: 'paint',
  9: 'menu',
  12: 'lights',
  13: 'hazard',
  4: 'left',
  5: 'right',
  3: 'door',
};
const DEAD_ZONE = 0.1;
const LOOK_RADIANS_PER_PIXEL = 0.005;
const LOOK_RADIANS_PER_SECOND = 2.5;

/** Keyboard, gamepad and dragging, all turned into the same few actions. */
export class DriverInput {
  /** Actions work while this is off as well, driving does not. */
  driving = false;
  readonly #held = new Set<string>();
  readonly #buttons = new Set<number>();
  readonly #pointers = new Map<number, { x: number; y: number }>();
  readonly #listeners = new AbortController();
  #device: Device = 'keyboard';
  #look: [right: number, down: number] = [0, 0];

  constructor(
    canvas: HTMLElement,
    private readonly onAction: (action: Action) => void,
  ) {
    const { signal } = this.#listeners;
    addEventListener('keydown', (e) => this.#keyDown(e), { signal });
    addEventListener('keyup', (e) => this.#held.delete(e.code), { signal });
    // A key released in another window, or while the page is hidden, never sends keyup here.
    addEventListener('blur', () => this.release(), { signal });
    document.addEventListener('visibilitychange', () => this.release(), { signal });
    canvas.addEventListener('pointerdown', (e) => this.#pointers.set(e.pointerId, spot(e)), {
      signal,
    });
    addEventListener('pointermove', (e) => this.#drag(e), { signal });
    for (const type of ['pointerup', 'pointercancel'] as const)
      addEventListener(type, (e) => this.#pointers.delete(e.pointerId), { signal });
  }

  /** Forgets everything that is held, until it is pressed again. */
  release(): void {
    this.#held.clear();
    this.#pointers.clear();
  }

  dispose(): void {
    this.#listeners.abort();
    this.release();
  }

  /** Call once a frame. */
  read(seconds: number): Held & { horn: boolean; walk: Walk } {
    const pad = navigator.getGamepads().find((p) => p?.connected && p.mapping === 'standard');
    const button = (i: number) => pad?.buttons[i]?.value ?? 0;
    for (const [key, action] of Object.entries(ACTION_BUTTONS)) {
      const index = Number(key);
      if (button(index) < 0.5) this.#buttons.delete(index);
      else if (!this.#buttons.has(index)) {
        this.#buttons.add(index);
        this.onAction(action);
      }
    }
    const axis = (i: number) => {
      const value = pad?.axes[i] ?? 0;
      const size = (Math.abs(value) - DEAD_ZONE) / (1 - DEAD_ZONE);
      return size > 0 ? Math.sign(value) * size : 0;
    };
    this.#look[0] += axis(2) * LOOK_RADIANS_PER_SECOND * seconds;
    this.#look[1] += axis(3) * LOOK_RADIANS_PER_SECOND * seconds;

    const keys = new Set([...this.#held].map((code) => HELD_KEYS[code]));
    const pads = [axis(0), button(PAD.gas), button(PAD.brake), button(PAD.handbrake)];
    if ([...keys].some((key) => key !== 'horn' && key !== 'run')) this.#device = 'keyboard';
    else if (pads.some((value) => Math.abs(value) > 0.05)) this.#device = 'gamepad';
    const horn = this.driving && (keys.has('horn') || button(PAD.horn) > 0.5);
    const side = Number(keys.has('right')) - Number(keys.has('left'));
    const ahead = Number(keys.has('gas')) - Number(keys.has('brake'));
    const walk: Walk = {
      right: side || axis(0),
      ahead: ahead || -axis(1),
      run: keys.has('run') || button(PAD.gas) > 0.5,
      jump: keys.has('handbrake') || button(PAD.handbrake) > 0.5,
    };
    const nothing = {
      steer: 0,
      throttle: 0,
      brake: 0,
      handbrake: 0,
      device: this.#device,
      horn,
      walk,
    };
    if (!this.driving) return { ...nothing, walk: { right: 0, ahead: 0, run: false, jump: false } };
    if (this.#device === 'gamepad') {
      const [steer = 0, throttle = 0, brake = 0, handbrake = 0] = pads;
      return { steer, throttle, brake, handbrake, device: 'gamepad', horn, walk };
    }
    return {
      steer: side,
      throttle: Number(keys.has('gas')),
      brake: Number(keys.has('brake')),
      handbrake: Number(keys.has('handbrake')),
      device: 'keyboard',
      horn,
      walk,
    };
  }

  /** How far the player looked around since the last call, in radians. */
  takeLook(): [right: number, down: number] {
    const look = this.#look;
    this.#look = [0, 0];
    return look;
  }

  #keyDown(event: KeyboardEvent): void {
    const on = event.target instanceof Element ? event.target : null;
    const presses = event.code === 'Space' && on?.closest('button');
    if (
      presses ||
      on?.closest('select, input, dialog') ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey
    )
      return;
    const action = ACTION_KEYS[event.code];
    if (action && !event.repeat) this.onAction(action);
    if (!(event.code in HELD_KEYS) || !this.driving) return;
    event.preventDefault(); // Space and the arrows would scroll
    // After release() a key counts again only once it was let go and pressed anew.
    if (!event.repeat) this.#held.add(event.code);
  }

  #drag(event: PointerEvent): void {
    const from = this.#pointers.get(event.pointerId);
    if (!from) return;
    const to = spot(event);
    this.#look[0] += (to.x - from.x) * LOOK_RADIANS_PER_PIXEL;
    this.#look[1] += (to.y - from.y) * LOOK_RADIANS_PER_PIXEL;
    this.#pointers.set(event.pointerId, to);
  }
}

function spot({ clientX: x, clientY: y }: PointerEvent): { x: number; y: number } {
  return { x, y };
}
