import sounds from '@tosh/content/sounds.json';
import type { Levels } from './levels';

export type Burst = keyof typeof sounds.bursts;

const NOISE_SECONDS = 2.7;
/** How quickly the sounds follow the numbers, which change 60 times a second. */
const FOLLOW = 0.04;
/** A change smaller than this share is not heard. */
const SAME = 0.01;
const PARTIALS = 72;
const CYLINDERS = 4;

/** A number in the audio graph that is only touched when it changes. */
class Dial {
  #last = NaN;
  constructor(
    private readonly context: BaseAudioContext,
    private readonly param: AudioParam,
  ) {}

  turn(value: number, follow = FOLLOW): void {
    if (Math.abs(value - this.#last) <= Math.abs(this.#last) * SAME) return;
    this.#last = value;
    this.param.setTargetAtTime(value, this.context.currentTime, follow);
  }
}

/** One working cycle of a four-cylinder engine. The beat of the cylinders is the loudest part, and
 * the small differences between them make the grumble below it. */
function engineWave(context: BaseAudioContext): PeriodicWave {
  const [real, imag] = [new Float32Array(PARTIALS), new Float32Array(PARTIALS)];
  for (let n = 1; n < PARTIALS; n++) {
    const beat = n / CYLINDERS;
    const loud = n % CYLINDERS === 0 ? 1 : n % 2 === 0 ? 0.3 : 0.12;
    // Spread phases, or all partials would meet in one sharp click.
    const phase = n * n * 0.7;
    real[n] = (loud / beat ** 0.85) * Math.cos(phase);
    imag[n] = (loud / beat ** 0.85) * Math.sin(phase);
  }
  // Nobody hears 7 Hz, but it would eat up the volume.
  for (const part of [real, imag]) part.fill(0, 1, 3);
  return context.createPeriodicWave(real, imag);
}

function noise(context: BaseAudioContext): AudioBuffer {
  const buffer = context.createBuffer(1, NOISE_SECONDS * context.sampleRate, context.sampleRate);
  const samples = buffer.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
  return buffer;
}

/** All sounds of the game, as a graph of the Web Audio API. It plays what it is told. */
export class SoundBoard {
  readonly #noise: AudioBuffer;
  readonly #master: GainNode;
  readonly #dials: Record<keyof Levels | 'hum' | 'master' | 'horn', Dial>;

  constructor(private readonly context: BaseAudioContext) {
    this.#noise = noise(context);
    this.#master = context.createGain();
    this.#master.gain.value = 0;
    // Many loud things at once would crackle.
    const limiter = context.createDynamicsCompressor();
    limiter.threshold.value = -12;
    limiter.ratio.value = 12;
    this.#master.connect(limiter).connect(context.destination);

    const rustle = context.createBufferSource();
    rustle.buffer = this.#noise;
    rustle.loop = true;
    rustle.start();
    const hiss = (type: BiquadFilterType, hertz: number, width: number) => {
      const filter = this.#filter(type, hertz, width);
      const loudness = this.#gain();
      rustle.connect(filter).connect(loudness).connect(this.#master);
      return { loudness: loudness.gain, hertz: filter.frequency };
    };

    const engine = context.createOscillator();
    engine.setPeriodicWave(engineWave(context));
    const second = context.createOscillator();
    second.setPeriodicWave(engineWave(context));
    // Not quite the same note, as from an exhaust beside an engine.
    second.detune.value = 9;
    const hood = this.#filter('lowpass', sounds.engine.dull_hertz, 0.5);
    const engineLoudness = this.#gain();
    for (const tone of [engine, second]) {
      tone.connect(hood);
      tone.start();
    }
    hood.connect(engineLoudness).connect(this.#master);

    const roll = hiss('lowpass', 200, 0.4);
    const wind = hiss('bandpass', 300, 0.5);
    const squeal = this.#gain();
    for (const hertz of [870, 1240])
      rustle.connect(this.#filter('bandpass', hertz, 14)).connect(squeal);
    squeal.connect(this.#master);

    const horn = this.#gain();
    const grille = this.#filter('lowpass', 2400, 0.7);
    grille.connect(horn).connect(this.#master);
    for (const hertz of sounds.horn.hertz) {
      const tone = context.createOscillator();
      tone.type = 'sawtooth';
      tone.frequency.value = hertz;
      const part = this.#gain();
      part.gain.value = 1 / sounds.horn.hertz.length;
      tone.connect(part).connect(grille);
      tone.start();
    }

    const dial = (param: AudioParam) => new Dial(context, param);
    this.#dials = {
      master: dial(this.#master.gain),
      horn: dial(horn.gain),
      cycle: dial(engine.frequency),
      hum: dial(second.frequency),
      engine: dial(engineLoudness.gain),
      brightness: dial(hood.frequency),
      intake: dial(hiss('bandpass', 1100, 0.6).loudness),
      roll: dial(roll.loudness),
      rollHertz: dial(roll.hertz),
      loose: dial(hiss('bandpass', 700, 0.4).loudness),
      skid: dial(squeal.gain),
      spray: dial(hiss('highpass', 2800, 0.5).loudness),
      wind: dial(wind.loudness),
      windHertz: dial(wind.hertz),
      rain: dial(hiss('highpass', 3500, 0.3).loudness),
      roof: dial(hiss('bandpass', 1500, 0.9).loudness),
    };
  }

  set volume(volume: number) {
    this.#dials.master.turn(volume);
  }

  set horn(on: boolean) {
    this.#dials.horn.turn(on ? sounds.horn.volume : 0, sounds.horn.fade_seconds);
  }

  set(levels: Levels): void {
    for (const name of Object.keys(levels) as (keyof Levels)[])
      this.#dials[name].turn(levels[name]);
    this.#dials.hum.turn(levels.cycle);
  }

  /** A short sound. `loud` from 0 to 1 is the share of its volume. */
  play(name: Burst, loud = 1): void {
    const { hertz, width, seconds, volume } = sounds.bursts[name];
    const { context } = this;
    const now = context.currentTime;
    const source = context.createBufferSource();
    source.buffer = this.#noise;
    const loudness = this.#gain();
    loudness.gain.setValueAtTime(0, now);
    loudness.gain.linearRampToValueAtTime(volume * loud, now + 0.003);
    loudness.gain.setTargetAtTime(0, now + 0.003, seconds / 3);
    // Two steps in a row never sound the same.
    const filter = this.#filter('bandpass', hertz * (0.9 + Math.random() * 0.2), width);
    source.connect(filter).connect(loudness).connect(this.#master);
    source.onended = () => loudness.disconnect();
    source.start(now, Math.random() * (NOISE_SECONDS - 1), seconds * 2.5);
  }

  #gain(): GainNode {
    const gain = this.context.createGain();
    gain.gain.value = 0;
    return gain;
  }

  #filter(type: BiquadFilterType, hertz: number, width: number): BiquadFilterNode {
    const filter = this.context.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = hertz;
    filter.Q.value = width;
    return filter;
  }
}
