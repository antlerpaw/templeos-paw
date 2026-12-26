import { Biquad, clamp, DcBlocker, FractionalDelay, SeededRandom, midiToFreq, centsToRatio } from "./util.mjs";
import { getInstrument } from "./instruments.mjs";
export class KarplusString {
  constructor({ sampleRate = 44100, frequency = 440, damping = 0.996, brightness = 0.6, stretch = 0.5, pickPosition = 0.18, bodyResonances = [], seed = 3 } = {}) {
    this.sampleRate = sampleRate;
    this.frequency = frequency;
    this.damping = clamp(damping, 0.9, 0.9999);
    this.brightness = clamp(brightness, 0, 1);
    this.stretch = clamp(stretch, 0, 1);
    this.pickPosition = clamp(pickPosition, 0.02, 0.5);
    this.delay = new FractionalDelay(sampleRate / 20);
    this.rng = new SeededRandom(seed);
    this.lowpassState = 0;
    this.allpassState = 0;
    this.allpassInput = 0;
    this.dc = new DcBlocker(sampleRate, 18);
    this.bodyFilters = bodyResonances.map((resonance) => {
      const filter = new Biquad(sampleRate);
      filter.peaking(resonance.freq, resonance.q, resonance.gainDb * 0.45);
      return filter;
    });
    this.excited = false;
    this.ageSamples = 0;
  }
  periodSamples() {
    return this.sampleRate / this.frequency;
  }
  setFrequency(frequency) {
    this.frequency = clamp(frequency, 20, this.sampleRate * 0.45);
    return this;
  }
  pluck(velocity = 0.8, { pickPosition = null, excitation = "noise" } = {}) {
    const position = pickPosition === null ? this.pickPosition : clamp(pickPosition, 0.02, 0.5);
    const period = Math.max(2, Math.round(this.periodSamples()));
    const burst = new Float32Array(period);
    if (excitation === "noise") {
      let smoothed = 0;
      const smoothing = 0.25 + (1 - this.brightness) * 0.6;
      for (let i = 0; i < period; i++) {
        const white = this.rng.range(-1, 1);
        smoothed += (1 - smoothing) * (white - smoothed);
        burst[i] = smoothed;
      }
    } else if (excitation === "triangle") {
      for (let i = 0; i < period; i++) {
        const phase = i / period;
        burst[i] = phase < position ? phase / position : 1 - (phase - position) / (1 - position);
        burst[i] = burst[i] * 2 - 1;
      }
    } else if (excitation === "saw") {
      for (let i = 0; i < period; i++) burst[i] = 1 - 2 * (i / period);
    } else if (excitation === "impulse") {
      burst[0] = 1;
    } else {
      throw new RangeError(`unknown excitation ${excitation}`);
    }
    const combDelay = Math.max(1, Math.round(period * position));
    const shaped = new Float32Array(period);
    for (let i = 0; i < period; i++) {
      const delayed = burst[((i - combDelay) % period + period) % period];
      shaped[i] = burst[i] - 0.72 * delayed;
    }
    let peakValue = 0;
    for (const value of shaped) peakValue = Math.max(peakValue, Math.abs(value));
    const scale = peakValue > 0 ? clamp(velocity, 0, 1.4) / peakValue : 0;
    this.delay.clear();
    for (let i = 0; i < period; i++) this.delay.write(shaped[i] * scale);
    this.lowpassState = 0;
    this.allpassState = 0;
    this.allpassInput = 0;
    this.excited = true;
    this.ageSamples = 0;
    return this;
  }
  process() {
    if (!this.excited) return 0;
    const period = this.periodSamples();
    const stretchDelay = this.stretch * 0.5;
    const readDelay = Math.max(1.5, period - 1 - stretchDelay);
    const delayed = this.delay.readCubic(readDelay);
    const blend = 0.5 - this.brightness * 0.28;
    const averaged = (1 - blend) * delayed + blend * this.lowpassState;
    this.lowpassState = delayed;
    const decayTime = 2.2 + this.brightness * 2.5;
    const perPeriodGain = Math.exp(-1 / (decayTime * this.frequency));
    const feedbackGain = Math.min(this.damping, perPeriodGain + (1 - perPeriodGain) * this.damping);
    const allpassCoefficient = 0.12 * (1 - this.brightness);
    const stretched = -allpassCoefficient * averaged + this.allpassInput + allpassCoefficient * this.allpassState;
    this.allpassInput = averaged;
    this.allpassState = stretched;
    const feedback = stretched * feedbackGain;
    this.delay.write(feedback);
    let output = delayed;
    for (const filter of this.bodyFilters) output = filter.process(output);
    output = this.dc.process(output);
    this.ageSamples++;
    return output * 0.9;
  }
  render(durationSeconds, velocity = 0.8, options = {}) {
    this.pluck(velocity, options);
    const length = Math.max(1, Math.round(durationSeconds * this.sampleRate));
    const out = new Float32Array(length);
    for (let i = 0; i < length; i++) out[i] = this.process();
    return out;
  }
  energyEstimate() {
    let sum = 0;
    const buffer = this.delay.buffer;
    for (let i = 0; i < buffer.length; i++) sum += buffer[i] * buffer[i];
    return Math.sqrt(sum / buffer.length);
  }
}
export function renderPizzicato({ midi, velocity = 96, duration = 1.2, sampleRate = 44100, instrument = "violin", detuneCents = 0, seed = 11, snap = false }) {
  const definition = getInstrument(instrument);
  const frequency = midiToFreq(midi) * centsToRatio(detuneCents);
  const string = new KarplusString({
    sampleRate,
    frequency,
    brightness: snap ? 0.95 : definition.brightness,
    damping: instrument === "bass" ? 0.9985 : instrument === "cello" ? 0.9978 : 0.9968,
    pickPosition: snap ? 0.08 : 0.22,
    bodyResonances: definition.bodyResonances,
    seed,
  });
  const gain = Math.pow(clamp(velocity, 1, 127) / 127, 1.35);
  const buffer = string.render(duration, gain, { excitation: snap ? "impulse" : "noise" });
  if (snap) {
    const rng = new SeededRandom(seed + 99);
    const slapSamples = Math.min(buffer.length, Math.round(sampleRate * 0.018));
    for (let i = 0; i < slapSamples; i++) {
      const envelope = Math.exp(-i / (sampleRate * 0.004));
      buffer[i] += rng.range(-1, 1) * envelope * gain * 0.45;
    }
  }
  const fadeSamples = Math.min(buffer.length, Math.round(sampleRate * 0.02));
  for (let i = 0; i < fadeSamples; i++) {
    const index = buffer.length - fadeSamples + i;
    buffer[index] *= 1 - i / fadeSamples;
  }
  return buffer;
}
export function renderSpiccato({ midi, velocity = 96, duration = 0.32, sampleRate = 44100, instrument = "violin", detuneCents = 0, seed = 13 }) {
  const definition = getInstrument(instrument);
  const frequency = midiToFreq(midi) * centsToRatio(detuneCents);
  const string = new KarplusString({
    sampleRate,
    frequency,
    brightness: Math.min(1, definition.brightness + 0.18),
    damping: 0.994,
    pickPosition: 0.12,
    bodyResonances: definition.bodyResonances,
    seed,
  });
  const gain = Math.pow(clamp(velocity, 1, 127) / 127, 1.25);
  const buffer = string.render(duration, gain, { excitation: "triangle" });
  const attackSamples = Math.min(buffer.length, Math.round(sampleRate * 0.004));
  for (let i = 0; i < attackSamples; i++) buffer[i] *= i / attackSamples;
  const releaseStart = Math.floor(buffer.length * 0.55);
  for (let i = releaseStart; i < buffer.length; i++) {
    const t = (i - releaseStart) / Math.max(1, buffer.length - releaseStart);
    buffer[i] *= Math.exp(-3.2 * t);
  }
  return buffer;
}
export function estimateDecayTime(buffer, sampleRate, thresholdDb = -40) {
  let peakValue = 0;
  let peakIndex = 0;
  for (let i = 0; i < buffer.length; i++) {
    if (Math.abs(buffer[i]) > peakValue) {
      peakValue = Math.abs(buffer[i]);
      peakIndex = i;
    }
  }
  const threshold = peakValue * Math.pow(10, thresholdDb / 20);
  const window = Math.max(64, Math.round(sampleRate * 0.01));
  for (let start = peakIndex; start + window < buffer.length; start += window) {
    let sum = 0;
    for (let i = start; i < start + window; i++) sum += buffer[i] * buffer[i];
    const level = Math.sqrt(sum / window);
    if (level < threshold) return (start - peakIndex) / sampleRate;
  }
  return (buffer.length - peakIndex) / sampleRate;
}
