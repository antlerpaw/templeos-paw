import { assertSampleRate, clamp, clamp01, ensureOutput, DelayLine, SeededRandom } from './util.mjs';
import { Biquad } from './biquad.mjs';
export class CombFilter {
  constructor(sampleRate, delayMs, feedback = 0.72, damping = 0.32) {
    this.sampleRate = assertSampleRate(sampleRate);
    this.delaySamples = Math.max(1, Math.round((delayMs / 1000) * sampleRate));
    this.buffer = new Float32Array(this.delaySamples);
    this.index = 0;
    this.feedback = clamp(feedback, 0, 0.97);
    this.damping = clamp01(damping);
    this.filterState = 0;
  }
  setFeedback(feedback) { this.feedback = clamp(feedback, 0, 0.97); return this; }
  setDamping(damping) { this.damping = clamp01(damping); return this; }
  reset() {
    this.buffer.fill(0);
    this.index = 0;
    this.filterState = 0;
  }
  processSample(x) {
    const delayed = this.buffer[this.index];
    this.filterState = delayed * (1 - this.damping) + this.filterState * this.damping;
    this.buffer[this.index] = x + this.filterState * this.feedback;
    this.index = (this.index + 1) % this.delaySamples;
    return delayed;
  }
}
export class AllpassDiffuser {
  constructor(sampleRate, delayMs, gain = 0.5) {
    this.sampleRate = assertSampleRate(sampleRate);
    this.delaySamples = Math.max(1, Math.round((delayMs / 1000) * sampleRate));
    this.buffer = new Float32Array(this.delaySamples);
    this.index = 0;
    this.gain = clamp(gain, -0.9, 0.9);
  }
  reset() {
    this.buffer.fill(0);
    this.index = 0;
  }
  processSample(x) {
    const delayed = this.buffer[this.index];
    const y = -x * this.gain + delayed;
    this.buffer[this.index] = x + delayed * this.gain;
    this.index = (this.index + 1) % this.delaySamples;
    return y;
  }
}
export class Reverb {
  constructor(sampleRate = 48000, options = {}) {
    this.sampleRate = assertSampleRate(sampleRate);
    this.mix = options.mix ?? 0.28;
    this.decay = options.decay ?? 0.62;
    this.damping = options.damping ?? 0.38;
    this.preDelayMs = options.preDelayMs ?? 18;
    this.size = options.size ?? 0.65;
    this.enabled = options.enabled ?? true;
    this.type = options.type ?? 'hall';
    this.preDelayLine = new DelayLine(sampleRate * 0.25);
    this.inputHighpass = new Biquad(sampleRate, 'highpass', 140, 0.7071);
    this.inputLowpass = new Biquad(sampleRate, 'lowpass', 7200, 0.7071);
    this.outputLowpass = new Biquad(sampleRate, 'lowpass', 8800, 0.7071);
    this.buildNetwork();
  }
  buildNetwork() {
    const scale = 0.55 + this.size * 0.9;
    const combTimes = [29.7, 31.1, 33.3, 35.9, 37.7, 40.1, 42.3, 44.9];
    const feedback = 0.58 + this.decay * 0.36;
    this.combs = combTimes.map((ms) => new CombFilter(this.sampleRate, ms * scale, feedback, this.damping));
    const allpassTimes = [5.1, 3.7, 2.3, 1.7];
    this.allpasses = allpassTimes.map((ms, i) => new AllpassDiffuser(this.sampleRate, ms * scale, 0.52 - i * 0.05));
    return this;
  }
  setMix(mix) { this.mix = clamp01(mix); return this; }
  setDecay(decay) {
    this.decay = clamp01(decay);
    const feedback = 0.58 + this.decay * 0.36;
    for (const comb of this.combs) comb.setFeedback(feedback);
    return this;
  }
  setDamping(damping) {
    this.damping = clamp01(damping);
    for (const comb of this.combs) comb.setDamping(this.damping);
    return this;
  }
  setSize(size) {
    this.size = clamp01(size);
    this.buildNetwork();
    return this;
  }
  setPreDelayMs(ms) { this.preDelayMs = clamp(ms, 0, 220); return this; }
  setType(type) {
    const recipes = {
      room: { size: 0.32, decay: 0.42, damping: 0.48, preDelayMs: 8 },
      hall: { size: 0.72, decay: 0.68, damping: 0.36, preDelayMs: 22 },
      plate: { size: 0.5, decay: 0.58, damping: 0.22, preDelayMs: 12 },
      spring: { size: 0.38, decay: 0.5, damping: 0.3, preDelayMs: 4 },
      cathedral: { size: 1, decay: 0.9, damping: 0.44, preDelayMs: 38 },
      chamber: { size: 0.46, decay: 0.52, damping: 0.4, preDelayMs: 14 },
    };
    const recipe = recipes[type];
    if (!recipe) throw new RangeError(`unknown reverb type: ${type}`);
    this.type = type;
    this.preDelayMs = recipe.preDelayMs;
    this.size = recipe.size;
    this.decay = recipe.decay;
    this.damping = recipe.damping;
    this.buildNetwork();
    return this;
  }
  reset() {
    this.preDelayLine.reset();
    this.inputHighpass.reset();
    this.inputLowpass.reset();
    this.outputLowpass.reset();
    for (const comb of this.combs) comb.reset();
    for (const ap of this.allpasses) ap.reset();
  }
  processSample(x) {
    if (!this.enabled) return x;
    this.preDelayLine.write(x);
    const preDelayed = this.preDelayLine.read((this.preDelayMs / 1000) * this.sampleRate);
    let input = this.inputHighpass.processSample(preDelayed);
    input = this.inputLowpass.processSample(input);
    let wet = 0;
    for (const comb of this.combs) wet += comb.processSample(input);
    wet /= this.combs.length;
    for (const ap of this.allpasses) wet = ap.processSample(wet);
    wet = this.outputLowpass.processSample(wet);
    return x * (1 - this.mix) + wet * this.mix * 1.7;
  }
  process(input, output) {
    const out = ensureOutput(input, output);
    for (let i = 0; i < input.length; i++) out[i] = this.processSample(input[i]);
    return out;
  }
  tailTimeEstimateSeconds() {
    const feedback = 0.58 + this.decay * 0.36;
    const averageCombMs = 37 * (0.55 + this.size * 0.9);
    const loopsToMinus60 = Math.log(0.001) / Math.log(Math.max(0.01, feedback));
    return (loopsToMinus60 * averageCombMs) / 1000;
  }
  getParams() {
    return { type: this.type, mix: this.mix, decay: this.decay, damping: this.damping, preDelayMs: this.preDelayMs, size: this.size, enabled: this.enabled };
  }
  setParams(params = {}) {
    if (params.type !== undefined) this.setType(params.type);
    if (params.mix !== undefined) this.setMix(params.mix);
    if (params.decay !== undefined) this.setDecay(params.decay);
    if (params.damping !== undefined) this.setDamping(params.damping);
    if (params.preDelayMs !== undefined) this.setPreDelayMs(params.preDelayMs);
    if (params.size !== undefined) this.setSize(params.size);
    if (params.enabled !== undefined) this.enabled = Boolean(params.enabled);
    return this;
  }
}
export const REVERB_TYPES = Object.freeze(['room', 'hall', 'plate', 'spring', 'cathedral', 'chamber']);
export class SpringReverb {
  constructor(sampleRate = 48000, options = {}) {
    this.sampleRate = assertSampleRate(sampleRate);
    this.mix = options.mix ?? 0.3;
    this.decay = options.decay ?? 0.55;
    this.enabled = options.enabled ?? true;
    this.lines = [new DelayLine(sampleRate * 0.12), new DelayLine(sampleRate * 0.12), new DelayLine(sampleRate * 0.12)];
    this.timesMs = [31, 43, 57];
    this.feedback = [0, 0, 0];
    this.bandpass = new Biquad(sampleRate, 'bandpass', 1800, 0.55);
    this.dripFilter = new Biquad(sampleRate, 'peaking', 3200, 2.2, 5);
  }
  setMix(mix) { this.mix = clamp01(mix); return this; }
  setDecay(decay) { this.decay = clamp01(decay); return this; }
  reset() {
    for (const line of this.lines) line.reset();
    this.feedback = [0, 0, 0];
    this.bandpass.reset();
    this.dripFilter.reset();
  }
  processSample(x) {
    if (!this.enabled) return x;
    let wet = 0;
    for (let i = 0; i < this.lines.length; i++) {
      const input = x * 0.7 + this.feedback[i] * (0.35 + this.decay * 0.5);
      this.lines[i].write(input);
      const delayed = this.lines[i].readCubic((this.timesMs[i] / 1000) * this.sampleRate);
      this.feedback[i] = delayed;
      wet += delayed;
    }
    wet /= this.lines.length;
    wet = this.bandpass.processSample(wet);
    wet = this.dripFilter.processSample(wet);
    return x * (1 - this.mix) + wet * this.mix * 1.45;
  }
  process(input, output) {
    const out = ensureOutput(input, output);
    for (let i = 0; i < input.length; i++) out[i] = this.processSample(input[i]);
    return out;
  }
}
export function generateReverbImpulse(sampleRate, seconds = 1.8, decay = 0.65, seed = 42) {
  assertSampleRate(sampleRate);
  const length = Math.max(1, Math.round(seconds * sampleRate));
  const impulse = new Float32Array(length);
  const random = new SeededRandom(seed);
  const lowpass = new Biquad(sampleRate, 'lowpass', 6800, 0.7071);
  const highpass = new Biquad(sampleRate, 'highpass', 120, 0.7071);
  const decayRate = 2.2 + (1 - clamp01(decay)) * 7;
  let earlyReflectionGain = 0;
  for (let i = 0; i < length; i++) {
    const t = i / sampleRate;
    const envelope = Math.exp(-decayRate * t);
    let sample = random.gaussian() * envelope;
    if (i % Math.round(sampleRate * 0.017) === 0 && t < 0.12) {
      earlyReflectionGain = (0.5 - t * 3) * (random.next() > 0.5 ? 1 : -1);
      sample += earlyReflectionGain * 0.35;
    }
    sample = highpass.processSample(sample);
    sample = lowpass.processSample(sample);
    impulse[i] = sample * 0.5;
  }
  let energy = 0;
  for (let i = 0; i < length; i++) energy += impulse[i] * impulse[i];
  const norm = energy > 0 ? 1 / Math.sqrt(energy) : 1;
  const scale = Math.min(norm, 4);
  for (let i = 0; i < length; i++) impulse[i] *= scale * 0.45;
  return impulse;
}
