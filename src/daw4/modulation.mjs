import { TAU, assertSampleRate, clamp, clamp01, ensureOutput, wrapPhase, DelayLine } from './util.mjs';
import { Biquad } from './biquad.mjs';
export const LFO_SHAPES = Object.freeze(['sine', 'triangle', 'square', 'sawtooth', 'random']);
export class Lfo {
  constructor(sampleRate = 48000, options = {}) {
    this.sampleRate = assertSampleRate(sampleRate);
    this.rateHz = options.rateHz ?? 0.5;
    this.shape = options.shape ?? 'sine';
    this.phase = wrapPhase(options.phase ?? 0);
    this.depth = options.depth ?? 1;
    this.randomValue = 0;
    this.randomTarget = 0;
    this.seed = 1234567;
  }
  setRateHz(rateHz) { this.rateHz = clamp(rateHz, 0.01, 30); return this; }
  setShape(shape) {
    if (!LFO_SHAPES.includes(shape)) throw new RangeError(`unknown LFO shape: ${shape}`);
    this.shape = shape;
    return this;
  }
  setDepth(depth) { this.depth = clamp01(depth); return this; }
  reset(phase = 0) {
    this.phase = wrapPhase(phase);
    this.randomValue = 0;
    this.randomTarget = 0;
  }
  nextRandom() {
    this.seed = (this.seed * 1103515245 + 12345) & 0x7fffffff;
    return (this.seed / 0x7fffffff) * 2 - 1;
  }
  valueAtPhase(phase) {
    const p = wrapPhase(phase);
    switch (this.shape) {
      case 'sine': return Math.sin(TAU * p);
      case 'triangle': return p < 0.5 ? p * 4 - 1 : 3 - p * 4;
      case 'square': return p < 0.5 ? 1 : -1;
      case 'sawtooth': return p * 2 - 1;
      case 'random': return this.randomValue;
      default: return Math.sin(TAU * p);
    }
  }
  next() {
    const previousPhase = this.phase;
    this.phase = wrapPhase(this.phase + this.rateHz / this.sampleRate);
    if (this.shape === 'random' && this.phase < previousPhase) {
      this.randomTarget = this.nextRandom();
    }
    if (this.shape === 'random') {
      this.randomValue += (this.randomTarget - this.randomValue) * 0.002;
    }
    return this.valueAtPhase(this.phase) * this.depth;
  }
  peek() {
    return this.valueAtPhase(this.phase) * this.depth;
  }
}
export class Chorus {
  constructor(sampleRate = 48000, options = {}) {
    this.sampleRate = assertSampleRate(sampleRate);
    this.rateHz = options.rateHz ?? 0.45;
    this.depthMs = options.depthMs ?? 4.5;
    this.baseDelayMs = options.baseDelayMs ?? 14;
    this.mix = options.mix ?? 0.38;
    this.feedback = options.feedback ?? 0.12;
    this.voices = clamp(Math.round(options.voices ?? 2), 1, 4);
    this.enabled = options.enabled ?? true;
    this.delayLine = new DelayLine(sampleRate * 0.08);
    this.lfos = [];
    for (let i = 0; i < 4; i++) {
      this.lfos.push(new Lfo(sampleRate, { rateHz: this.rateHz * (1 + i * 0.07), phase: i / 4 }));
    }
    this.feedbackSample = 0;
    this.toneFilter = new Biquad(sampleRate, 'lowpass', 8200, 0.7071);
  }
  setRateHz(rateHz) {
    this.rateHz = clamp(rateHz, 0.02, 8);
    this.lfos.forEach((lfo, i) => lfo.setRateHz(this.rateHz * (1 + i * 0.07)));
    return this;
  }
  setDepthMs(depthMs) { this.depthMs = clamp(depthMs, 0, 18); return this; }
  setMix(mix) { this.mix = clamp01(mix); return this; }
  setFeedback(feedback) { this.feedback = clamp(feedback, -0.85, 0.85); return this; }
  reset() {
    this.delayLine.reset();
    this.feedbackSample = 0;
    this.toneFilter.reset();
    this.lfos.forEach((lfo, i) => lfo.reset(i / 4));
  }
  processSample(x) {
    if (!this.enabled) return x;
    const input = x + this.feedbackSample * this.feedback;
    this.delayLine.write(input);
    let wet = 0;
    for (let v = 0; v < this.voices; v++) {
      const modulation = this.lfos[v].next();
      const delayMs = this.baseDelayMs + modulation * this.depthMs;
      const delaySamples = (delayMs / 1000) * this.sampleRate;
      wet += this.delayLine.readCubic(delaySamples);
    }
    wet /= this.voices;
    wet = this.toneFilter.processSample(wet);
    this.feedbackSample = wet;
    return x * (1 - this.mix) + wet * this.mix;
  }
  process(input, output) {
    const out = ensureOutput(input, output);
    for (let i = 0; i < input.length; i++) out[i] = this.processSample(input[i]);
    return out;
  }
  getParams() {
    return { rateHz: this.rateHz, depthMs: this.depthMs, baseDelayMs: this.baseDelayMs, mix: this.mix, feedback: this.feedback, voices: this.voices, enabled: this.enabled };
  }
  setParams(params = {}) {
    if (params.rateHz !== undefined) this.setRateHz(params.rateHz);
    if (params.depthMs !== undefined) this.setDepthMs(params.depthMs);
    if (params.baseDelayMs !== undefined) this.baseDelayMs = clamp(params.baseDelayMs, 1, 60);
    if (params.mix !== undefined) this.setMix(params.mix);
    if (params.feedback !== undefined) this.setFeedback(params.feedback);
    if (params.voices !== undefined) this.voices = clamp(Math.round(params.voices), 1, 4);
    if (params.enabled !== undefined) this.enabled = Boolean(params.enabled);
    return this;
  }
}
export class Flanger {
  constructor(sampleRate = 48000, options = {}) {
    this.sampleRate = assertSampleRate(sampleRate);
    this.rateHz = options.rateHz ?? 0.28;
    this.depthMs = options.depthMs ?? 1.8;
    this.baseDelayMs = options.baseDelayMs ?? 2.4;
    this.feedback = options.feedback ?? 0.55;
    this.mix = options.mix ?? 0.5;
    this.enabled = options.enabled ?? true;
    this.delayLine = new DelayLine(sampleRate * 0.03);
    this.lfo = new Lfo(sampleRate, { rateHz: this.rateHz, shape: options.shape ?? 'sine' });
    this.feedbackSample = 0;
  }
  setRateHz(rateHz) { this.rateHz = clamp(rateHz, 0.01, 10); this.lfo.setRateHz(this.rateHz); return this; }
  setDepthMs(depthMs) { this.depthMs = clamp(depthMs, 0, 8); return this; }
  setFeedback(feedback) { this.feedback = clamp(feedback, -0.92, 0.92); return this; }
  setMix(mix) { this.mix = clamp01(mix); return this; }
  reset() {
    this.delayLine.reset();
    this.feedbackSample = 0;
    this.lfo.reset();
  }
  processSample(x) {
    if (!this.enabled) return x;
    const input = x + this.feedbackSample * this.feedback;
    this.delayLine.write(input);
    const modulation = this.lfo.next();
    const delayMs = Math.max(0.12, this.baseDelayMs + modulation * this.depthMs);
    const wet = this.delayLine.readCubic((delayMs / 1000) * this.sampleRate);
    this.feedbackSample = wet;
    return x * (1 - this.mix) + wet * this.mix;
  }
  process(input, output) {
    const out = ensureOutput(input, output);
    for (let i = 0; i < input.length; i++) out[i] = this.processSample(input[i]);
    return out;
  }
  getParams() {
    return { rateHz: this.rateHz, depthMs: this.depthMs, baseDelayMs: this.baseDelayMs, feedback: this.feedback, mix: this.mix, enabled: this.enabled };
  }
  setParams(params = {}) {
    if (params.rateHz !== undefined) this.setRateHz(params.rateHz);
    if (params.depthMs !== undefined) this.setDepthMs(params.depthMs);
    if (params.baseDelayMs !== undefined) this.baseDelayMs = clamp(params.baseDelayMs, 0.1, 20);
    if (params.feedback !== undefined) this.setFeedback(params.feedback);
    if (params.mix !== undefined) this.setMix(params.mix);
    if (params.enabled !== undefined) this.enabled = Boolean(params.enabled);
    return this;
  }
}
export class Phaser {
  constructor(sampleRate = 48000, options = {}) {
    this.sampleRate = assertSampleRate(sampleRate);
    this.rateHz = options.rateHz ?? 0.35;
    this.depth = options.depth ?? 0.75;
    this.feedback = options.feedback ?? 0.42;
    this.mix = options.mix ?? 0.5;
    this.stages = clamp(Math.round(options.stages ?? 6), 2, 12);
    this.enabled = options.enabled ?? true;
    this.lfo = new Lfo(sampleRate, { rateHz: this.rateHz });
    this.allpass = [];
    for (let i = 0; i < 12; i++) {
      this.allpass.push(new Biquad(sampleRate, 'allpass', 700, 0.65));
    }
    this.feedbackSample = 0;
    this.centerHz = options.centerHz ?? 750;
  }
  setRateHz(rateHz) { this.rateHz = clamp(rateHz, 0.01, 10); this.lfo.setRateHz(this.rateHz); return this; }
  setDepth(depth) { this.depth = clamp01(depth); return this; }
  setFeedback(feedback) { this.feedback = clamp(feedback, -0.9, 0.9); return this; }
  setMix(mix) { this.mix = clamp01(mix); return this; }
  setStages(stages) { this.stages = clamp(Math.round(stages), 2, 12); return this; }
  reset() {
    for (const stage of this.allpass) stage.reset();
    this.feedbackSample = 0;
    this.lfo.reset();
  }
  processSample(x) {
    if (!this.enabled) return x;
    const modulation = this.lfo.next();
    const sweep = Math.pow(2, modulation * this.depth * 2.1);
    let y = x + this.feedbackSample * this.feedback;
    for (let i = 0; i < this.stages; i++) {
      const stageFreq = clamp(this.centerHz * sweep * (1 + i * 0.16), 90, 7500);
      this.allpass[i].setFrequency(stageFreq);
      y = this.allpass[i].processSample(y);
    }
    this.feedbackSample = y;
    return x * (1 - this.mix) + y * this.mix;
  }
  process(input, output) {
    const out = ensureOutput(input, output);
    for (let i = 0; i < input.length; i++) out[i] = this.processSample(input[i]);
    return out;
  }
  getParams() {
    return { rateHz: this.rateHz, depth: this.depth, feedback: this.feedback, mix: this.mix, stages: this.stages, centerHz: this.centerHz, enabled: this.enabled };
  }
  setParams(params = {}) {
    if (params.rateHz !== undefined) this.setRateHz(params.rateHz);
    if (params.depth !== undefined) this.setDepth(params.depth);
    if (params.feedback !== undefined) this.setFeedback(params.feedback);
    if (params.mix !== undefined) this.setMix(params.mix);
    if (params.stages !== undefined) this.setStages(params.stages);
    if (params.centerHz !== undefined) this.centerHz = clamp(params.centerHz, 120, 3000);
    if (params.enabled !== undefined) this.enabled = Boolean(params.enabled);
    return this;
  }
}
export class Vibrato {
  constructor(sampleRate = 48000, options = {}) {
    this.sampleRate = assertSampleRate(sampleRate);
    this.rateHz = options.rateHz ?? 5.2;
    this.depthCents = options.depthCents ?? 18;
    this.enabled = options.enabled ?? true;
    this.delayLine = new DelayLine(sampleRate * 0.04);
    this.lfo = new Lfo(sampleRate, { rateHz: this.rateHz });
    this.baseDelayMs = 7;
  }
  setRateHz(rateHz) { this.rateHz = clamp(rateHz, 0.1, 14); this.lfo.setRateHz(this.rateHz); return this; }
  setDepthCents(cents) { this.depthCents = clamp(cents, 0, 120); return this; }
  reset() {
    this.delayLine.reset();
    this.lfo.reset();
  }
  processSample(x) {
    if (!this.enabled) return x;
    this.delayLine.write(x);
    const modulation = this.lfo.next();
    const depthMs = (this.depthCents / 100) * 0.55;
    const delayMs = this.baseDelayMs + modulation * depthMs;
    return this.delayLine.readCubic((delayMs / 1000) * this.sampleRate);
  }
  process(input, output) {
    const out = ensureOutput(input, output);
    for (let i = 0; i < input.length; i++) out[i] = this.processSample(input[i]);
    return out;
  }
}
export class Tremolo {
  constructor(sampleRate = 48000, options = {}) {
    this.sampleRate = assertSampleRate(sampleRate);
    this.rateHz = options.rateHz ?? 4.6;
    this.depth = options.depth ?? 0.55;
    this.shape = options.shape ?? 'sine';
    this.enabled = options.enabled ?? true;
    this.lfo = new Lfo(sampleRate, { rateHz: this.rateHz, shape: this.shape });
  }
  setRateHz(rateHz) { this.rateHz = clamp(rateHz, 0.05, 20); this.lfo.setRateHz(this.rateHz); return this; }
  setDepth(depth) { this.depth = clamp01(depth); return this; }
  setShape(shape) { this.shape = shape; this.lfo.setShape(shape); return this; }
  reset() { this.lfo.reset(); }
  processSample(x) {
    if (!this.enabled) return x;
    const modulation = (this.lfo.next() + 1) / 2;
    const gain = 1 - this.depth * modulation;
    return x * gain;
  }
  process(input, output) {
    const out = ensureOutput(input, output);
    for (let i = 0; i < input.length; i++) out[i] = this.processSample(input[i]);
    return out;
  }
  getParams() {
    return { rateHz: this.rateHz, depth: this.depth, shape: this.shape, enabled: this.enabled };
  }
  setParams(params = {}) {
    if (params.rateHz !== undefined) this.setRateHz(params.rateHz);
    if (params.depth !== undefined) this.setDepth(params.depth);
    if (params.shape !== undefined) this.setShape(params.shape);
    if (params.enabled !== undefined) this.enabled = Boolean(params.enabled);
    return this;
  }
}
export class RotarySpeaker {
  constructor(sampleRate = 48000, options = {}) {
    this.sampleRate = assertSampleRate(sampleRate);
    this.speedHz = options.speedHz ?? 0.8;
    this.mix = options.mix ?? 0.65;
    this.enabled = options.enabled ?? true;
    this.lfo = new Lfo(sampleRate, { rateHz: this.speedHz });
    this.delayLine = new DelayLine(sampleRate * 0.03);
    this.lowpass = new Biquad(sampleRate, 'lowpass', 2600, 0.7071);
    this.highpass = new Biquad(sampleRate, 'highpass', 260, 0.7071);
    this.currentSpeed = this.speedHz;
    this.targetSpeed = this.speedHz;
  }
  setSpeedHz(speedHz, ramp = true) {
    this.targetSpeed = clamp(speedHz, 0.05, 8);
    if (!ramp) {
      this.currentSpeed = this.targetSpeed;
      this.lfo.setRateHz(this.currentSpeed);
    }
    return this;
  }
  reset() {
    this.delayLine.reset();
    this.lowpass.reset();
    this.highpass.reset();
    this.lfo.reset();
  }
  processSample(x) {
    if (!this.enabled) return x;
    const rampCoeff = 0.00008;
    this.currentSpeed += (this.targetSpeed - this.currentSpeed) * rampCoeff;
    this.lfo.setRateHz(this.currentSpeed);
    this.delayLine.write(x);
    const modulation = this.lfo.next();
    const delayMs = 4.5 + modulation * 2.2;
    const doppler = this.delayLine.readCubic((delayMs / 1000) * this.sampleRate);
    const amplitude = 0.72 + 0.28 * modulation;
    const filtered = this.highpass.processSample(this.lowpass.processSample(doppler));
    const wet = filtered * amplitude;
    return x * (1 - this.mix) + wet * this.mix;
  }
  process(input, output) {
    const out = ensureOutput(input, output);
    for (let i = 0; i < input.length; i++) out[i] = this.processSample(input[i]);
    return out;
  }
}
export class RingModulator {
  constructor(sampleRate = 48000, options = {}) {
    this.sampleRate = assertSampleRate(sampleRate);
    this.frequencyHz = options.frequencyHz ?? 220;
    this.mix = options.mix ?? 0.4;
    this.phase = 0;
    this.enabled = options.enabled ?? true;
  }
  setFrequencyHz(hz) { this.frequencyHz = clamp(hz, 1, 5000); return this; }
  reset() { this.phase = 0; }
  processSample(x) {
    if (!this.enabled) return x;
    const carrier = Math.sin(TAU * this.phase);
    this.phase = wrapPhase(this.phase + this.frequencyHz / this.sampleRate);
    return x * (1 - this.mix) + x * carrier * this.mix;
  }
  process(input, output) {
    const out = ensureOutput(input, output);
    for (let i = 0; i < input.length; i++) out[i] = this.processSample(input[i]);
    return out;
  }
}
