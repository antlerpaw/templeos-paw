import { SeededRandom, clamp, clamp01, midiToFreq } from "./util.mjs";
import { describeString, stringFreq, stringMidi } from "./tuning.mjs";
export function karplusStrongDamping(freq, t60Seconds) {
  if (!(freq > 0) || !(t60Seconds > 0)) {
    throw new RangeError("freq and t60 must be positive");
  }
  const periods = freq * t60Seconds;
  return Math.pow(10, -3 / periods);
}
export function defaultT60ForMidi(midi) {
  const t = clamp((midi - 24) / 72, 0, 1);
  return 9 * Math.pow(1.4 / 9, t);
}
export function pluckExcitation(length, options = {}) {
  const velocity = clamp01(options.velocity ?? 0.8);
  const position = clamp(options.position ?? 0.22, 0.02, 0.5);
  const brightness = clamp01(options.brightness ?? 0.55);
  const rng = options.rng || new SeededRandom(options.seed ?? 1234);
  const out = new Float32Array(length);
  const peakIndex = Math.max(1, Math.floor(position * length));
  for (let i = 0; i < length; i++) {
    const phase = i / Math.max(1, length - 1);
    let triangle;
    if (i <= peakIndex) {
      triangle = i / peakIndex;
    } else {
      triangle = 1 - (i - peakIndex) / Math.max(1, length - peakIndex);
    }
    const noise = rng.float(-1, 1);
    const shapedNoise = noise * Math.sin(Math.PI * phase);
    const nail = options.nail ? rng.float(-1, 1) * Math.exp(-i / Math.max(2, length * 0.08)) : 0;
    out[i] = velocity * ((1 - brightness * 0.65) * triangle + brightness * 0.65 * shapedNoise + nail * 0.25);
  }
  let mean = 0;
  for (let i = 0; i < length; i++) {
    mean += out[i];
  }
  mean /= Math.max(1, length);
  for (let i = 0; i < length; i++) {
    out[i] -= mean;
  }
  return out;
}
export function harmonicExcitation(length, harmonic, options = {}) {
  const velocity = clamp01(options.velocity ?? 0.7);
  const rng = options.rng || new SeededRandom(options.seed ?? 4321);
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const phase = i / length;
    const fundamentalShape = Math.sin(2 * Math.PI * harmonic * phase);
    const envelope = Math.sin(Math.PI * phase);
    const noise = rng.float(-1, 1) * 0.08;
    out[i] = velocity * (fundamentalShape * envelope * 0.9 + noise);
  }
  return out;
}
export class FractionalDelayLine {
  constructor(maxLength) {
    this.buffer = new Float32Array(Math.max(4, Math.ceil(maxLength) + 4));
    this.writeIndex = 0;
  }
  clear() {
    this.buffer.fill(0);
    this.writeIndex = 0;
  }
  write(value) {
    this.buffer[this.writeIndex] = value;
    this.writeIndex = (this.writeIndex + 1) % this.buffer.length;
  }
  read(delaySamples) {
    const length = this.buffer.length;
    const position = this.writeIndex - delaySamples;
    const index = Math.floor(position);
    const fraction = position - index;
    const a = this.buffer[((index % length) + length) % length];
    const b = this.buffer[(((index + 1) % length) + length) % length];
    return a + (b - a) * fraction;
  }
  fillFrom(samples, delaySamples) {
    this.clear();
    const count = Math.min(samples.length, Math.ceil(delaySamples));
    for (let i = 0; i < count; i++) {
      this.write(samples[i]);
    }
  }
}
export class AllpassSection {
  constructor(coefficient = 0.3) {
    this.coefficient = clamp(coefficient, -0.95, 0.95);
    this.prevInput = 0;
    this.prevOutput = 0;
  }
  process(input) {
    const output = -this.coefficient * input + this.prevInput + this.coefficient * this.prevOutput;
    this.prevInput = input;
    this.prevOutput = output;
    return output;
  }
  reset() {
    this.prevInput = 0;
    this.prevOutput = 0;
  }
}
export class DampingFilter {
  constructor(brightness = 0.55) {
    this.brightness = clamp01(brightness);
    this.prevInput = 0;
    this.state = 0;
  }
  setBrightness(brightness) {
    this.brightness = clamp01(brightness);
  }
  process(input) {
    const blend = 0.5 - this.brightness * 0.42;
    const averaged = (1 - blend) * input + blend * this.prevInput;
    this.prevInput = input;
    const pole = 0.08 + (1 - this.brightness) * 0.35;
    this.state += (1 - pole) * (averaged - this.state);
    return this.state;
  }
  reset() {
    this.prevInput = 0;
    this.state = 0;
  }
}
export class HarpString {
  constructor(index, options = {}) {
    this.index = index;
    this.sampleRate = options.sampleRate || 44100;
    this.a4 = options.a4 || 440;
    this.pedals = options.pedals || { C: 0, D: 0, E: 0, F: 0, G: 0, A: 0, B: 0 };
    this.brightness = clamp01(options.brightness ?? 0.55);
    this.t60Scale = options.t60Scale ?? 1;
    this.pluckPosition = clamp(options.pluckPosition ?? 0.22, 0.02, 0.5);
    this.stiffness = clamp01(options.stiffness ?? 0.18);
    this.bodyCoupling = clamp01(options.bodyCoupling ?? 0.25);
    this.seed = options.seed ?? 1000 + index * 7919;
    this.rng = new SeededRandom(this.seed);
    this.info = describeString(index, this.pedals, this.a4);
    this.midi = this.info.midi;
    this.freq = this.info.freq;
    this.activeFreq = this.freq;
    this.harmonic = 1;
    this.velocity = 0;
    this.active = false;
    this.muted = false;
    this.muteGain = 1;
    this.muteTarget = 1;
    this.ageSamples = 0;
    this.energy = 0;
    const maxPeriod = this.sampleRate / Math.max(18, midiToFreq(23, this.a4));
    this.delay = new FractionalDelayLine(maxPeriod + 8);
    this.dampingFilter = new DampingFilter(this.brightness);
    this.stiffnessFilter = new AllpassSection(this.stiffness * 0.45);
    this.pickFilterState = 0;
    this.updateDamping();
  }
  updateDamping() {
    const baseT60 = defaultT60ForMidi(this.midi) * this.t60Scale;
    const harmonicT60 = this.harmonic > 1 ? baseT60 / (1 + (this.harmonic - 1) * 0.9) : baseT60;
    this.t60 = harmonicT60;
    this.feedbackGain = karplusStrongDamping(this.activeFreq, harmonicT60);
    const blend = 0.5 - this.brightness * 0.42;
    const pole = 0.08 + (1 - this.brightness) * 0.35;
    const allpassCoeff = this.stiffness * 0.45;
    const allpassDelay = this.stiffness > 0.01 ? (1 - allpassCoeff) / (1 + allpassCoeff) : 0;
    this.filterDelaySamples = blend + pole / Math.max(0.05, 1 - pole) + allpassDelay;
    this.periodSamples = Math.max(2, this.sampleRate / this.activeFreq - this.filterDelaySamples);
    return this.feedbackGain;
  }
  setPedals(pedals) {
    const oldMidi = this.midi;
    this.pedals = { ...pedals };
    this.info = describeString(this.index, this.pedals, this.a4);
    this.midi = this.info.midi;
    this.freq = this.info.freq;
    if (this.harmonic === 1) {
      this.activeFreq = this.freq;
    } else {
      this.activeFreq = this.freq * this.harmonic;
    }
    this.updateDamping();
    return { changed: oldMidi !== this.midi, fromMidi: oldMidi, toMidi: this.midi };
  }
  setBrightness(brightness) {
    this.brightness = clamp01(brightness);
    this.dampingFilter.setBrightness(this.brightness);
    return this;
  }
  setT60Scale(scale) {
    this.t60Scale = clamp(scale, 0.05, 4);
    this.updateDamping();
    return this;
  }
  pluck(options = {}) {
    const velocity = clamp01(options.velocity ?? 0.8);
    this.harmonic = 1;
    this.activeFreq = this.freq * Math.pow(2, (options.detuneCents || 0) / 1200);
    this.updateDamping();
    const period = Math.max(2, Math.round(this.periodSamples));
    const excitation = pluckExcitation(period, {
      velocity,
      position: options.position ?? this.pluckPosition,
      brightness: options.brightness ?? this.brightness,
      nail: options.nail || false,
      rng: this.rng,
    });
    this.delay.fillFrom(excitation, this.periodSamples);
    this.dampingFilter.reset();
    this.stiffnessFilter.reset();
    this.velocity = velocity;
    this.active = true;
    this.muted = false;
    this.muteGain = 1;
    this.muteTarget = 1;
    this.ageSamples = 0;
    this.energy = velocity * velocity;
    return this;
  }
  pluckHarmonic(harmonic = 2, options = {}) {
    const node = Math.round(clamp(harmonic, 2, 5));
    const velocity = clamp01(options.velocity ?? 0.65);
    this.harmonic = node;
    this.activeFreq = this.freq * node;
    if (this.activeFreq >= this.sampleRate * 0.48) {
      this.activeFreq = this.freq;
      this.harmonic = 1;
    }
    this.updateDamping();
    const period = Math.max(2, Math.round(this.periodSamples));
    const excitation = harmonicExcitation(period, 1, { velocity, rng: this.rng });
    this.delay.fillFrom(excitation, this.periodSamples);
    this.dampingFilter.reset();
    this.stiffnessFilter.reset();
    this.velocity = velocity;
    this.active = true;
    this.muted = false;
    this.muteGain = 1;
    this.muteTarget = 1;
    this.ageSamples = 0;
    this.energy = velocity * velocity * 0.7;
    return this;
  }
  exciteSympathetic(amount, sourceFreq) {
    const ratio = sourceFreq / this.freq;
    const nearestInteger = Math.round(ratio);
    const inverseRatio = this.freq / sourceFreq;
    const nearestInverse = Math.round(inverseRatio);
    let coupling = 0;
    if (nearestInteger >= 1 && nearestInteger <= 6 && Math.abs(ratio - nearestInteger) < 0.02) {
      coupling = 1 / nearestInteger;
    } else if (nearestInverse >= 2 && nearestInverse <= 6 && Math.abs(inverseRatio - nearestInverse) < 0.02) {
      coupling = 0.6 / nearestInverse;
    }
    if (coupling <= 0 || amount <= 0) {
      return 0;
    }
    const velocity = clamp01(amount * coupling * this.bodyCoupling * 2);
    if (!this.active || velocity > this.velocity * 0.4) {
      this.pluck({ velocity: Math.max(0.02, velocity), brightness: this.brightness * 0.7 });
    }
    return coupling;
  }
  mute(fadeMs = 35) {
    this.muted = true;
    this.muteTarget = 0;
    this.muteFadeSamples = Math.max(1, Math.round((fadeMs / 1000) * this.sampleRate));
    return this;
  }
  unmute() {
    this.muted = false;
    this.muteTarget = 1;
    return this;
  }
  damp() {
    return this.mute(18);
  }
  processSample() {
    if (!this.active) {
      return 0;
    }
    if (this.muteGain !== this.muteTarget) {
      const step = 1 / Math.max(1, this.muteFadeSamples || 1024);
      if (this.muteGain < this.muteTarget) {
        this.muteGain = Math.min(this.muteTarget, this.muteGain + step);
      } else {
        this.muteGain = Math.max(this.muteTarget, this.muteGain - step);
      }
      if (this.muteGain <= 0.0001 && this.muteTarget === 0) {
        this.active = false;
        this.energy = 0;
        return 0;
      }
    }
    const delayed = this.delay.read(this.periodSamples);
    const damped = this.dampingFilter.process(delayed);
    const stiffened = this.stiffness > 0.01 ? this.stiffnessFilter.process(damped) : damped;
    const feedback = stiffened * this.feedbackGain;
    this.delay.write(feedback);
    this.ageSamples++;
    this.energy *= Math.pow(this.feedbackGain, 2 / Math.max(1, this.periodSamples));
    if (this.ageSamples > this.sampleRate * 0.25 && Math.abs(delayed) < 0.00002 && this.energy < 1e-7) {
      this.active = false;
    }
    const pickTransient = this.ageSamples < 64 ? delayed * 0.12 * (1 - this.ageSamples / 64) : 0;
    return (delayed + pickTransient) * this.muteGain;
  }
  processBlock(length) {
    const out = new Float32Array(length);
    for (let i = 0; i < length; i++) {
      out[i] = this.processSample();
    }
    return out;
  }
  renderNote(durationSec, options = {}) {
    if (options.harmonic && options.harmonic > 1) {
      this.pluckHarmonic(options.harmonic, options);
    } else {
      this.pluck(options);
    }
    const length = Math.max(1, Math.round(durationSec * this.sampleRate));
    const out = this.processBlock(length);
    const fadeLength = Math.min(length, Math.round(0.008 * this.sampleRate));
    for (let i = 0; i < fadeLength; i++) {
      const index = length - fadeLength + i;
      out[index] *= 1 - i / Math.max(1, fadeLength);
    }
    return out;
  }
  describe() {
    return {
      ...this.info,
      active: this.active,
      harmonic: this.harmonic,
      activeFreq: this.activeFreq,
      t60: this.t60,
      periodSamples: this.periodSamples,
      feedbackGain: this.feedbackGain,
      brightness: this.brightness,
      energy: this.energy,
    };
  }
}
export class WaveguideString {
  constructor(freq, sampleRate, options = {}) {
    this.freq = freq;
    this.sampleRate = sampleRate;
    this.period = sampleRate / freq;
    this.halfPeriod = Math.max(2, Math.round(this.period / 2));
    this.rightGoing = new Float32Array(this.halfPeriod + 2);
    this.leftGoing = new Float32Array(this.halfPeriod + 2);
    this.readIndex = 0;
    this.brightness = clamp01(options.brightness ?? 0.5);
    this.t60 = options.t60 ?? defaultT60ForMidi(Math.round(69 + 12 * Math.log2(freq / 440)));
    this.reflection = -karplusStrongDamping(freq, this.t60);
    this.bridgeReflection = clamp(options.bridgeReflection ?? -0.92, -0.999, 0.999);
    this.nutReflection = clamp(options.nutReflection ?? -0.96, -0.999, 0.999);
    this.damping = new DampingFilter(this.brightness);
    this.active = false;
    this.rng = new SeededRandom(options.seed ?? 777);
  }
  pluck(options = {}) {
    const velocity = clamp01(options.velocity ?? 0.8);
    const position = clamp(options.position ?? 0.2, 0.03, 0.5);
    const excitation = pluckExcitation(this.halfPeriod, {
      velocity,
      position,
      brightness: options.brightness ?? this.brightness,
      rng: this.rng,
    });
    for (let i = 0; i < this.halfPeriod; i++) {
      this.rightGoing[i] = excitation[i] * 0.5;
      this.leftGoing[i] = excitation[this.halfPeriod - 1 - i] * 0.5;
    }
    this.readIndex = 0;
    this.active = true;
    return this;
  }
  processSample() {
    if (!this.active) {
      return 0;
    }
    const length = this.halfPeriod;
    const index = this.readIndex % length;
    const nextIndex = (this.readIndex + 1) % length;
    const bridgeInput = this.rightGoing[index];
    const nutInput = this.leftGoing[index];
    const output = bridgeInput + nutInput;
    const dampedBridge = this.damping.process(bridgeInput);
    this.leftGoing[nextIndex] = dampedBridge * Math.abs(this.bridgeReflection) * Math.sign(this.bridgeReflection || -1) * -1;
    this.rightGoing[nextIndex] = nutInput * this.nutReflection * -1;
    this.readIndex++;
    return output;
  }
  processBlock(length) {
    const out = new Float32Array(length);
    for (let i = 0; i < length; i++) {
      out[i] = this.processSample();
    }
    return out;
  }
  renderNote(durationSec, options = {}) {
    this.pluck(options);
    return this.processBlock(Math.round(durationSec * this.sampleRate));
  }
}
export function renderKarplusStrong(freq, durationSec, sampleRate, options = {}) {
  const midi = Math.round(69 + 12 * Math.log2(freq / 440));
  const fakeIndex = clamp(Math.round((midi - 24) / 1.55), 0, 46);
  const string = new HarpString(fakeIndex, { sampleRate, brightness: options.brightness, seed: options.seed });
  string.freq = freq;
  string.midi = midi;
  return string.renderNote(durationSec, options);
}
export function inharmonicityCoefficient(index) {
  const info = describeString(index);
  const length = info.lengthMeters;
  const gauge = info.gaugeMm / 1000;
  return 0.00012 * Math.pow(gauge / Math.max(0.05, length), 1.4) * 1000;
}
export function stretchedPartialFreq(fundamental, partial, index = 23) {
  const coefficient = inharmonicityCoefficient(index);
  return partial * fundamental * Math.sqrt(1 + coefficient * partial * partial);
}
export function partialAmplitudes(index, options = {}) {
  const brightness = clamp01(options.brightness ?? 0.55);
  const position = clamp(options.position ?? 0.22, 0.02, 0.5);
  const count = options.count || 16;
  const amplitudes = [];
  for (let partial = 1; partial <= count; partial++) {
    const comb = Math.abs(Math.sin(Math.PI * partial * position));
    const rolloff = Math.pow(partial, -(1.7 - brightness * 0.9));
    amplitudes.push(comb * rolloff);
  }
  const max = Math.max(...amplitudes, 1e-9);
  return amplitudes.map((value) => value / max);
}
export function stringPan(index) {
  return clamp(((index / 46) * 2 - 1) * 0.62, -0.85, 0.85);
}
export function stringGain(index) {
  const t = index / 46;
  return 0.72 + 0.38 * Math.sin(Math.PI * clamp(t, 0, 1));
}
export function estimateStringDecay(samples, sampleRate) {
  const window = Math.max(64, Math.round(sampleRate * 0.02));
  const levels = [];
  for (let start = 0; start + window <= samples.length; start += window) {
    let sum = 0;
    for (let i = start; i < start + window; i++) {
      sum += samples[i] * samples[i];
    }
    levels.push({ time: start / sampleRate, rms: Math.sqrt(sum / window) });
  }
  if (levels.length < 2 || levels[0].rms <= 0) {
    return { t60: 0, levels };
  }
  const target = levels[0].rms * 0.001;
  for (const level of levels) {
    if (level.rms <= target) {
      return { t60: level.time, levels };
    }
  }
  const last = levels[levels.length - 1];
  const dbDrop = 20 * Math.log10(Math.max(last.rms, 1e-12) / levels[0].rms);
  const t60 = dbDrop < -1 ? (last.time * -60) / dbDrop : Infinity;
  return { t60, levels };
}
export { stringFreq, stringMidi };
