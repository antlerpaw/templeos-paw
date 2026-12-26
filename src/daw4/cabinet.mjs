import { assertSampleRate, clamp, clamp01, ensureOutput, SeededRandom, peakLevel } from './util.mjs';
import { Biquad, BiquadCascade } from './biquad.mjs';
import { fftConvolve, directConvolve } from './fft.mjs';
export const CABINET_MODELS = Object.freeze({
  '1x8-combo': { speakers: 1, sizeInches: 8, resonanceHz: 145, rolloffHz: 5200, presenceDb: -2, bassDb: -3, openBack: true },
  '1x10-combo': { speakers: 1, sizeInches: 10, resonanceHz: 118, rolloffHz: 6100, presenceDb: 0, bassDb: -1, openBack: true },
  '1x12-open': { speakers: 1, sizeInches: 12, resonanceHz: 92, rolloffHz: 6800, presenceDb: 1, bassDb: 1, openBack: true },
  '1x12-closed': { speakers: 1, sizeInches: 12, resonanceHz: 104, rolloffHz: 6400, presenceDb: 0, bassDb: 3, openBack: false },
  '2x12-open': { speakers: 2, sizeInches: 12, resonanceHz: 86, rolloffHz: 7000, presenceDb: 1.5, bassDb: 2, openBack: true },
  '2x12-closed': { speakers: 2, sizeInches: 12, resonanceHz: 98, rolloffHz: 6600, presenceDb: 0.5, bassDb: 4, openBack: false },
  '4x12-vintage': { speakers: 4, sizeInches: 12, resonanceHz: 82, rolloffHz: 5900, presenceDb: -1, bassDb: 4, openBack: false },
  '4x12-modern': { speakers: 4, sizeInches: 12, resonanceHz: 88, rolloffHz: 7600, presenceDb: 2.5, bassDb: 5, openBack: false },
  '4x10-bassman': { speakers: 4, sizeInches: 10, resonanceHz: 96, rolloffHz: 6300, presenceDb: 1, bassDb: 2, openBack: true },
  '2x10-vox': { speakers: 2, sizeInches: 10, resonanceHz: 108, rolloffHz: 8200, presenceDb: 4, bassDb: 0, openBack: true },
});
export const MIC_POSITIONS = Object.freeze(['center', 'capEdge', 'cone', 'offAxis', 'room']);
export function micPositionResponse(position) {
  switch (position) {
    case 'center': return { brightnessDb: 4, bodyDb: -1, distanceMs: 0.12, roomMix: 0 };
    case 'capEdge': return { brightnessDb: 1.5, bodyDb: 1, distanceMs: 0.18, roomMix: 0.02 };
    case 'cone': return { brightnessDb: -2, bodyDb: 3, distanceMs: 0.24, roomMix: 0.04 };
    case 'offAxis': return { brightnessDb: -4.5, bodyDb: 2, distanceMs: 0.32, roomMix: 0.08 };
    case 'room': return { brightnessDb: -3, bodyDb: 1.5, distanceMs: 4.5, roomMix: 0.42 };
    default: throw new RangeError(`unknown mic position: ${position}`);
  }
}
export function generateCabinetIr(sampleRate, options = {}) {
  assertSampleRate(sampleRate);
  const modelName = options.model ?? '4x12-modern';
  const model = CABINET_MODELS[modelName];
  if (!model) throw new RangeError(`unknown cabinet model: ${modelName}`);
  const mic = micPositionResponse(options.micPosition ?? 'capEdge');
  const lengthMs = options.lengthMs ?? 90;
  const length = Math.max(64, Math.round((lengthMs / 1000) * sampleRate));
  const random = new SeededRandom(options.seed ?? 987);
  const raw = new Float32Array(length);
  const delaySamples = Math.round((mic.distanceMs / 1000) * sampleRate);
  const resonanceDecay = model.openBack ? 0.012 : 0.02;
  for (let i = 0; i < length; i++) {
    const t = i / sampleRate;
    const decay = Math.exp(-t / (resonanceDecay + model.speakers * 0.004));
    const resonance = Math.sin(2 * Math.PI * model.resonanceHz * t) * decay * 0.55;
    const coneBreakup = Math.sin(2 * Math.PI * 2400 * t + random.next() * 0.4) * Math.exp(-t / 0.004) * 0.16;
    const noise = random.gaussian() * Math.exp(-t / 0.006) * 0.34;
    const direct = i === delaySamples ? 0.9 : 0;
    const early = i > delaySamples && i < delaySamples + 90
      ? random.gaussian() * 0.12 * Math.exp(-(i - delaySamples) / 42)
      : 0;
    raw[i] = direct + resonance + coneBreakup + noise + early;
    if (mic.roomMix > 0 && t > 0.008) {
      raw[i] += random.gaussian() * mic.roomMix * Math.exp(-t / 0.045) * 0.18;
    }
  }
  const filters = new BiquadCascade(sampleRate);
  filters.addStage('highpass', model.openBack ? 72 : 58, 0.7071);
  filters.addStage('peaking', model.resonanceHz, 1.35, model.bassDb + mic.bodyDb);
  filters.addStage('peaking', 420, 0.9, model.openBack ? -1.2 : 0.8);
  filters.addStage('peaking', 1250, 1.0, -1.6);
  filters.addStage('highshelf', 3800, 0.7071, model.presenceDb + mic.brightnessDb);
  filters.addStage('lowpass', model.rolloffHz, 0.85);
  filters.addStage('lowpass', model.rolloffHz * 1.28, 0.7071);
  const shaped = filters.process(raw);
  let energy = 0;
  for (let i = 0; i < shaped.length; i++) energy += shaped[i] * shaped[i];
  const targetEnergy = options.normalizeEnergy ?? 0.72;
  if (energy > 0) {
    const gain = Math.sqrt(targetEnergy / energy);
    for (let i = 0; i < shaped.length; i++) shaped[i] *= gain;
  }
  const peak = peakLevel(shaped);
  const targetPeak = options.normalizePeak ?? 0.95;
  if (peak > targetPeak) {
    const gain = targetPeak / peak;
    for (let i = 0; i < shaped.length; i++) shaped[i] *= gain;
  }
  const fadeSamples = Math.min(512, Math.floor(length / 4));
  for (let i = 0; i < fadeSamples; i++) {
    const index = length - fadeSamples + i;
    shaped[index] *= 1 - i / fadeSamples;
  }
  return shaped;
}
export class Cabinet {
  constructor(sampleRate = 48000, options = {}) {
    this.sampleRate = assertSampleRate(sampleRate);
    this.model = options.model ?? '4x12-modern';
    this.micPosition = options.micPosition ?? 'capEdge';
    this.mix = options.mix ?? 1;
    this.enabled = options.enabled ?? true;
    this.lengthMs = options.lengthMs ?? 90;
    this.ir = options.ir ? new Float32Array(options.ir) : generateCabinetIr(sampleRate, {
      model: this.model, micPosition: this.micPosition, lengthMs: this.lengthMs, seed: options.seed,
    });
    this.history = new Float32Array(this.ir.length);
    this.historyIndex = 0;
  }
  setModel(model) {
    if (!CABINET_MODELS[model]) throw new RangeError(`unknown cabinet model: ${model}`);
    this.model = model;
    this.regenerate();
    return this;
  }
  setMicPosition(position) {
    micPositionResponse(position);
    this.micPosition = position;
    this.regenerate();
    return this;
  }
  setMix(mix) { this.mix = clamp01(mix); return this; }
  regenerate() {
    this.ir = generateCabinetIr(this.sampleRate, {
      model: this.model, micPosition: this.micPosition, lengthMs: this.lengthMs,
    });
    this.history = new Float32Array(this.ir.length);
    this.historyIndex = 0;
    return this;
  }
  loadIr(ir) {
    if (!ir || ir.length === 0) throw new RangeError('impulse response must not be empty');
    this.ir = new Float32Array(ir);
    this.history = new Float32Array(this.ir.length);
    this.historyIndex = 0;
    return this;
  }
  reset() {
    this.history.fill(0);
    this.historyIndex = 0;
  }
  processSample(x) {
    if (!this.enabled) return x;
    this.history[this.historyIndex] = x;
    let wet = 0;
    const n = this.ir.length;
    for (let tap = 0; tap < n; tap++) {
      const index = (this.historyIndex - tap + n) % n;
      wet += this.history[index] * this.ir[tap];
    }
    this.historyIndex = (this.historyIndex + 1) % n;
    return x * (1 - this.mix) + wet * this.mix;
  }
  process(input, output) {
    const out = ensureOutput(input, output);
    if (!this.enabled) {
      for (let i = 0; i < input.length; i++) out[i] = input[i];
      return out;
    }
    if (input.length > 2048 && this.ir.length > 256) {
      const wetFull = fftConvolve(input, this.ir);
      for (let i = 0; i < input.length; i++) {
        out[i] = input[i] * (1 - this.mix) + wetFull[i] * this.mix;
      }
      const tailStart = Math.max(0, input.length - this.ir.length);
      for (let i = tailStart; i < input.length; i++) {
        this.history[(i - tailStart) % this.history.length] = input[i];
      }
      return out;
    }
    for (let i = 0; i < input.length; i++) out[i] = this.processSample(input[i]);
    return out;
  }
  processOffline(input) {
    const wet = this.ir.length > 128 ? fftConvolve(input, this.ir) : directConvolve(input, this.ir);
    const out = new Float32Array(input.length);
    for (let i = 0; i < input.length; i++) {
      out[i] = input[i] * (1 - this.mix) + wet[i] * this.mix;
    }
    return out;
  }
  irPeak() {
    return peakLevel(this.ir);
  }
  irEnergy() {
    let sum = 0;
    for (let i = 0; i < this.ir.length; i++) sum += this.ir[i] * this.ir[i];
    return sum;
  }
  getParams() {
    return { model: this.model, micPosition: this.micPosition, mix: this.mix, enabled: this.enabled, lengthMs: this.lengthMs, irLength: this.ir.length };
  }
  setParams(params = {}) {
    if (params.model !== undefined) this.setModel(params.model);
    if (params.micPosition !== undefined) this.setMicPosition(params.micPosition);
    if (params.mix !== undefined) this.setMix(params.mix);
    if (params.enabled !== undefined) this.enabled = Boolean(params.enabled);
    return this;
  }
}
export class DualCabinet {
  constructor(sampleRate = 48000, options = {}) {
    this.sampleRate = assertSampleRate(sampleRate);
    this.cabA = new Cabinet(sampleRate, { model: options.modelA ?? '4x12-vintage', micPosition: 'capEdge' });
    this.cabB = new Cabinet(sampleRate, { model: options.modelB ?? '2x12-open', micPosition: 'cone' });
    this.blend = options.blend ?? 0.5;
    this.enabled = options.enabled ?? true;
  }
  setBlend(blend) { this.blend = clamp01(blend); return this; }
  reset() {
    this.cabA.reset();
    this.cabB.reset();
  }
  process(input, output) {
    const out = ensureOutput(input, output);
    if (!this.enabled) {
      for (let i = 0; i < input.length; i++) out[i] = input[i];
      return out;
    }
    const a = this.cabA.processOffline(input);
    const b = this.cabB.processOffline(input);
    for (let i = 0; i < input.length; i++) {
      out[i] = a[i] * (1 - this.blend) + b[i] * this.blend;
    }
    return out;
  }
}
export function listCabinetModels() {
  return Object.keys(CABINET_MODELS);
}
export function cabinetDescription(model) {
  const info = CABINET_MODELS[model];
  if (!info) throw new RangeError(`unknown cabinet model: ${model}`);
  return {
    model,
    speakers: info.speakers,
    sizeInches: info.sizeInches,
    resonanceHz: info.resonanceHz,
    rolloffHz: info.rolloffHz,
    openBack: info.openBack,
    label: `${info.speakers}x${info.sizeInches} ${info.openBack ? 'open' : 'closed'} back`,
  };
}
export class SpeakerBreakup {
  constructor(sampleRate = 48000, options = {}) {
    this.sampleRate = assertSampleRate(sampleRate);
    this.amount = options.amount ?? 0.25;
    this.lowpass = new Biquad(sampleRate, 'lowpass', 3400, 0.7071);
    this.highpass = new Biquad(sampleRate, 'highpass', 900, 0.7071);
  }
  setAmount(amount) { this.amount = clamp01(amount); return this; }
  reset() {
    this.lowpass.reset();
    this.highpass.reset();
  }
  processSample(x) {
    const mid = this.highpass.processSample(this.lowpass.processSample(x));
    const breakup = Math.tanh(mid * (1 + this.amount * 5)) * this.amount * 0.35;
    return x + breakup;
  }
  process(input, output) {
    const out = ensureOutput(input, output);
    for (let i = 0; i < input.length; i++) out[i] = this.processSample(input[i]);
    return out;
  }
}
