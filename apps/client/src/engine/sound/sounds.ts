import content from '@tosh/content/sounds.json';
import type { Levels } from './levels';
import { SoundBoard, type Burst } from './sound-board';

export type Volume = keyof typeof content.settings;
export const VOLUMES = Object.keys(content.settings) as Volume[];

/** Browsers allow sound only after one of these. */
const GESTURES = ['pointerup', 'keydown', 'touchend'] as const;

/** Seconds. */
const TELL_EVERY = 0.05;

/** Starts and stops the sound with the page. Until the player touches something it stays silent. */
export class Sounds {
  #context: AudioContext | null = null;
  #board: SoundBoard | null = null;
  #volume = 1;
  #quieter = 1;
  /** When the board was told the levels last, on the clock of the context. */
  #told = -Infinity;
  readonly #listeners = new AbortController();

  constructor() {
    const { signal } = this.#listeners;
    for (const name of GESTURES)
      addEventListener(name, () => this.#wake(), { signal, capture: true, passive: true });
    // A hidden page draws no frames, so the last sound would go on for ever.
    const hide = () => {
      if (document.hidden) void this.#context?.suspend();
      else if (this.#volume > 0) void this.#context?.resume();
    };
    document.addEventListener('visibilitychange', hide, { signal });
  }

  set volume(volume: Volume) {
    this.#volume = content.settings[volume];
    if (this.#volume === 0) void this.#context?.suspend();
    else if (this.#context) void this.#context.resume();
    this.#setVolume();
  }

  set menu(open: boolean) {
    this.#quieter = open ? content.menu : 1;
    this.#setVolume();
  }

  /** Once a frame. `levels` is asked only when they are needed. */
  update(levels: () => Levels, horn: boolean): void {
    const board = this.#playing;
    if (!board) return;
    board.horn = horn;
    // The board glides from one level to the next, so telling it in every frame is a waste.
    const now = this.#context?.currentTime ?? 0;
    if (now - this.#told < TELL_EVERY) return;
    this.#told = now;
    board.set(levels());
  }

  play(name: Burst, loud = 1): void {
    if (loud > 0) this.#playing?.play(name, loud);
  }

  dispose(): void {
    this.#listeners.abort();
    void this.#context?.close();
    this.#context = this.#board = null;
  }

  get #playing(): SoundBoard | null {
    return this.#context?.state === 'running' ? this.#board : null;
  }

  #setVolume(): void {
    if (this.#board) this.#board.volume = this.#volume * this.#quieter;
  }

  #wake(): void {
    if (this.#volume === 0 || document.hidden) return;
    if (!this.#context) {
      // Escape and some other keys do not count as a gesture.
      if (!navigator.userActivation?.hasBeenActive) return;
      this.#context = new AudioContext();
      this.#board = new SoundBoard(this.#context);
      this.#setVolume();
    }
    // A phone call stops the sound as well.
    if (this.#context.state !== 'running') void this.#context.resume();
  }
}
