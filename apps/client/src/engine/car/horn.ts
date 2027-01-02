import driving from '@tosh/content/driving.json';

const { hertz, volume, fade_seconds } = driving.horn;
/** Hz. Takes the sharpness out of the tones, like the grille before a real horn. */
const SOFTER = 2400;

/** The horn. Browsers allow sound only after a key or a click, so it is made at the first use. */
export class Horn {
  #context: AudioContext | null = null;
  #loudness: GainNode | null = null;
  #on = false;
  readonly #listeners = new AbortController();

  constructor() {
    // A hidden page draws no frames, so nobody would notice there that the key was let go.
    const quiet = () => this.sound(false);
    document.addEventListener('visibilitychange', quiet, { signal: this.#listeners.signal });
  }

  sound(on: boolean): void {
    if (on === this.#on) return;
    this.#on = on;
    if (on && !this.#context) this.#build();
    const [context, loudness] = [this.#context, this.#loudness];
    if (!context || !loudness) return;
    if (on) void context.resume();
    loudness.gain.setTargetAtTime(on ? volume : 0, context.currentTime, fade_seconds);
  }

  dispose(): void {
    this.#listeners.abort();
    void this.#context?.close();
  }

  #build(): void {
    const context = (this.#context = new AudioContext());
    const loudness = (this.#loudness = context.createGain());
    loudness.gain.value = 0;
    const filter = context.createBiquadFilter();
    filter.frequency.value = SOFTER;
    filter.connect(loudness).connect(context.destination);
    for (const frequency of hertz) {
      const tone = context.createOscillator();
      tone.type = 'sawtooth';
      tone.frequency.value = frequency;
      const part = context.createGain();
      part.gain.value = 1 / hertz.length;
      tone.connect(part).connect(filter);
      tone.start();
    }
  }
}
