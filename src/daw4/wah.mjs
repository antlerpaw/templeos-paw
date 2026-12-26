import { assertSampleRate, clamp, clamp01, ensureOutput, mapExponential } from './util.mjs';
import { Biquad, StateVariableFilter } from './biquad.mjs';
import { EnvelopeFollower } from './dynamics.mjs';
import { Lfo } from './modulation.mjs';
export class Wah {
  constructor(sampleRate = 48000, options = {}) {
    this.sampleRate = assertSampleRate(sampleRate);
    this.position = options.position ?? 0.45;
    this.q = options.q ?? 4.2;
    this.minHz = options.minHz ?? 320;
    this.maxHz = options.maxHz ?? 2400;
    this.mix = options.mix ?? 1;
    this.enabled = options.enabled ?? true;
    this.filter = new StateVariableFilter(sampleRate, 800, 0.78);
    this.peak = new Biquad(sampleRate, 'peaking', 800, this.q, 9);
    this.lowpass = new Biquad(sampleRate, 'lowpass', 5200, 0.7071);
    this.smoothedPosition = this.position;
  }
  frequencyForPosition(position) {
    return mapExponential(clamp01(position), 0, 1, this.minHz, this.maxHz);
  }
  setPosition(position) { this.position = clamp01(position); return this; }
  setQ(q) { this.q = clamp(q, 0.6, 12); this.peak.setQ(this.q); return this; }
  setRange(minHz, maxHz) {
    this.minHz = clamp(minHz, 80, 1200);
    this.maxHz = clamp(maxHz, this.minHz + 200, 6000);
    return this;
  }
  setMix(mix) { this.mix = clamp01(mix); return this; }
  reset() {
    this.filter.reset();
    this.peak.reset();
    this.lowpass.reset();
    this.smoothedPosition = this.position;
  }
  processSample(x) {
    if (!this.enabled) return x;
    const smoothing = 0.004;
    this.smoothedPosition += (this.position - this.smoothedPosition) * smoothing;
    const freq = this.frequencyForPosition(this.smoothedPosition);
    this.filter.setFrequency(freq);
    this.filter.setResonance(clamp(0.55 + this.q * 0.045, 0, 0.94));
    this.peak.setFrequency(freq);
    const band = this.filter.processSample(x, 'bandpass');
    const peaked = this.peak.processSample(x);
    const wet = this.lowpass.processSample(band * 1.35 + peaked * 0.62);
    return x * (1 - this.mix) + wet * this.mix;
  }
  process(input, output) {
    const out = ensureOutput(input, output);
    for (let i = 0; i < input.length; i++) out[i] = this.processSample(input[i]);
    return out;
  }
  sweep(input, startPosition = 0.1, endPosition = 0.9, output) {
    const out = ensureOutput(input, output);
    for (let i = 0; i < input.length; i++) {
      const t = input.length <= 1 ? 0 : i / (input.length - 1);
      this.position = startPosition + (endPosition - startPosition) * t;
      out[i] = this.processSample(input[i]);
    }
    return out;
  }
  getParams() {
    return { position: this.position, q: this.q, minHz: this.minHz, maxHz: this.maxHz, mix: this.mix, enabled: this.enabled };
  }
  setParams(params = {}) {
    if (params.position !== undefined) this.setPosition(params.position);
    if (params.q !== undefined) this.setQ(params.q);
    if (params.minHz !== undefined || params.maxHz !== undefined) {
      this.setRange(params.minHz ?? this.minHz, params.maxHz ?? this.maxHz);
    }
    if (params.mix !== undefined) this.setMix(params.mix);
    if (params.enabled !== undefined) this.enabled = Boolean(params.enabled);
    return this;
  }
}
export class AutoWah {
  constructor(sampleRate = 48000, options = {}) {
    this.sampleRate = assertSampleRate(sampleRate);
    this.sensitivity = options.sensitivity ?? 0.65;
    this.direction = options.direction ?? 'up';
    this.enabled = options.enabled ?? true;
    this.wah = new Wah(sampleRate, options);
    this.detector = new EnvelopeFollower(sampleRate, options.attackMs ?? 6, options.releaseMs ?? 170);
    this.basePosition = options.basePosition ?? 0.18;
  }
  setSensitivity(value) { this.sensitivity = clamp01(value); return this; }
  setDirection(direction) {
    if (!['up', 'down'].includes(direction)) throw new RangeError(`unknown auto-wah direction: ${direction}`);
    this.direction = direction;
    return this;
  }
  reset() {
    this.wah.reset();
    this.detector.reset();
  }
  processSample(x) {
    if (!this.enabled) return x;
    const envelope = this.detector.processSample(x);
    const travel = clamp01(envelope * (1.2 + this.sensitivity * 3.4));
    const position = this.direction === 'up'
      ? clamp01(this.basePosition + travel * (1 - this.basePosition))
      : clamp01(1 - this.basePosition - travel * (1 - this.basePosition));
    this.wah.setPosition(position);
    return this.wah.processSample(x);
  }
  process(input, output) {
    const out = ensureOutput(input, output);
    for (let i = 0; i < input.length; i++) out[i] = this.processSample(input[i]);
    return out;
  }
  getParams() {
    return { sensitivity: this.sensitivity, direction: this.direction, basePosition: this.basePosition, enabled: this.enabled, ...this.wah.getParams() };
  }
  setParams(params = {}) {
    if (params.sensitivity !== undefined) this.setSensitivity(params.sensitivity);
    if (params.direction !== undefined) this.setDirection(params.direction);
    if (params.basePosition !== undefined) this.basePosition = clamp01(params.basePosition);
    if (params.enabled !== undefined) this.enabled = Boolean(params.enabled);
    this.wah.setParams(params);
    return this;
  }
}
export class LfoWah {
  constructor(sampleRate = 48000, options = {}) {
    this.sampleRate = assertSampleRate(sampleRate);
    this.rateHz = options.rateHz ?? 0.7;
    this.depth = options.depth ?? 0.72;
    this.center = options.center ?? 0.5;
    this.enabled = options.enabled ?? true;
    this.wah = new Wah(sampleRate, options);
    this.lfo = new Lfo(sampleRate, { rateHz: this.rateHz, shape: options.shape ?? 'sine' });
  }
  setRateHz(rateHz) { this.rateHz = clamp(rateHz, 0.02, 12); this.lfo.setRateHz(this.rateHz); return this; }
  setDepth(depth) { this.depth = clamp01(depth); return this; }
  reset() {
    this.wah.reset();
    this.lfo.reset();
  }
  processSample(x) {
    if (!this.enabled) return x;
    const modulation = this.lfo.next();
    const position = clamp01(this.center + modulation * this.depth * 0.5);
    this.wah.setPosition(position);
    return this.wah.processSample(x);
  }
  process(input, output) {
    const out = ensureOutput(input, output);
    for (let i = 0; i < input.length; i++) out[i] = this.processSample(input[i]);
    return out;
  }
}
export function wahPreset(sampleRate, name) {
  const presets = {
    classic: { minHz: 350, maxHz: 2200, q: 4.5 },
    funk: { minHz: 280, maxHz: 2800, q: 6.5 },
    bass: { minHz: 120, maxHz: 950, q: 3.8 },
    cocked: { minHz: 650, maxHz: 1150, q: 7, position: 0.55 },
    vocal: { minHz: 420, maxHz: 1900, q: 5.2 },
  };
  const preset = presets[name];
  if (!preset) throw new RangeError(`unknown wah preset: ${name}`);
  return new Wah(sampleRate, preset);
}
export const WAH_PRESETS = Object.freeze(['classic', 'funk', 'bass', 'cocked', 'vocal']);
