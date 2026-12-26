import { assertSampleRate, clamp, clamp01, dbToGain, gainToDb, ensureOutput, timeConstantCoefficient } from './util.mjs';
import { Biquad } from './biquad.mjs';
export class EnvelopeFollower {
  constructor(sampleRate = 48000, attackMs = 5, releaseMs = 120) {
    this.sampleRate = assertSampleRate(sampleRate);
    this.envelope = 0;
    this.setTimes(attackMs, releaseMs);
  }
  setTimes(attackMs, releaseMs) {
    this.attackMs = Math.max(0.01, attackMs);
    this.releaseMs = Math.max(0.01, releaseMs);
    this.attackCoeff = timeConstantCoefficient(this.attackMs, this.sampleRate);
    this.releaseCoeff = timeConstantCoefficient(this.releaseMs, this.sampleRate);
    return this;
  }
  reset() {
    this.envelope = 0;
  }
  processSample(x) {
    const level = Math.abs(x);
    const coeff = level > this.envelope ? this.attackCoeff : this.releaseCoeff;
    this.envelope = level + coeff * (this.envelope - level);
    return this.envelope;
  }
  process(input, output) {
    const out = ensureOutput(input, output);
    for (let i = 0; i < input.length; i++) out[i] = this.processSample(input[i]);
    return out;
  }
  levelDb() {
    return this.envelope <= 0 ? -Infinity : gainToDb(this.envelope);
  }
}
export class RmsDetector {
  constructor(sampleRate = 48000, windowMs = 30) {
    this.sampleRate = assertSampleRate(sampleRate);
    this.meanSquare = 0;
    this.setWindow(windowMs);
  }
  setWindow(windowMs) {
    this.windowMs = Math.max(0.1, windowMs);
    this.coefficient = timeConstantCoefficient(this.windowMs, this.sampleRate);
    return this;
  }
  reset() {
    this.meanSquare = 0;
  }
  processSample(x) {
    const square = x * x;
    this.meanSquare = square + this.coefficient * (this.meanSquare - square);
    return Math.sqrt(Math.max(0, this.meanSquare));
  }
  levelDb() {
    const rms = Math.sqrt(Math.max(0, this.meanSquare));
    return rms <= 0 ? -Infinity : gainToDb(rms);
  }
}
export class NoiseGate {
  constructor(sampleRate = 48000, options = {}) {
    this.sampleRate = assertSampleRate(sampleRate);
    this.thresholdDb = options.thresholdDb ?? -42;
    this.hysteresisDb = options.hysteresisDb ?? 4;
    this.attackMs = options.attackMs ?? 1.5;
    this.holdMs = options.holdMs ?? 45;
    this.releaseMs = options.releaseMs ?? 110;
    this.rangeDb = options.rangeDb ?? -72;
    this.enabled = options.enabled ?? true;
    this.detector = new EnvelopeFollower(sampleRate, 0.8, 28);
    this.sidechainFilter = new Biquad(sampleRate, 'bandpass', options.sidechainHz ?? 900, 0.7);
    this.gain = dbToGain(this.rangeDb);
    this.open = false;
    this.holdSamplesRemaining = 0;
    this.lastGainReductionDb = this.rangeDb;
  }
  setThresholdDb(db) { this.thresholdDb = clamp(db, -90, 0); return this; }
  setAttackMs(ms) { this.attackMs = clamp(ms, 0.05, 100); return this; }
  setHoldMs(ms) { this.holdMs = clamp(ms, 0, 1000); return this; }
  setReleaseMs(ms) { this.releaseMs = clamp(ms, 5, 2000); return this; }
  setRangeDb(db) { this.rangeDb = clamp(db, -96, 0); return this; }
  reset() {
    this.detector.reset();
    this.sidechainFilter.reset();
    this.gain = dbToGain(this.rangeDb);
    this.open = false;
    this.holdSamplesRemaining = 0;
  }
  isOpen() {
    return this.open;
  }
  gainReductionDb() {
    return this.lastGainReductionDb;
  }
  processSample(x) {
    if (!this.enabled) return x;
    const sidechain = this.sidechainFilter.processSample(x);
    const envelope = this.detector.processSample(sidechain * 1.6 + x * 0.35);
    const levelDb = envelope <= 0 ? -120 : gainToDb(envelope);
    const openThreshold = this.thresholdDb;
    const closeThreshold = this.thresholdDb - this.hysteresisDb;
    if (!this.open && levelDb >= openThreshold) {
      this.open = true;
      this.holdSamplesRemaining = Math.round((this.holdMs / 1000) * this.sampleRate);
    } else if (this.open && levelDb < closeThreshold) {
      if (this.holdSamplesRemaining > 0) {
        this.holdSamplesRemaining--;
      } else {
        this.open = false;
      }
    } else if (this.open && levelDb >= closeThreshold) {
      this.holdSamplesRemaining = Math.round((this.holdMs / 1000) * this.sampleRate);
    }
    const targetGain = this.open ? 1 : dbToGain(this.rangeDb);
    const timeMs = targetGain > this.gain ? this.attackMs : this.releaseMs;
    const coeff = timeConstantCoefficient(timeMs, this.sampleRate);
    this.gain = targetGain + coeff * (this.gain - targetGain);
    this.lastGainReductionDb = this.gain <= 0 ? -96 : gainToDb(this.gain);
    return x * this.gain;
  }
  process(input, output) {
    const out = ensureOutput(input, output);
    for (let i = 0; i < input.length; i++) out[i] = this.processSample(input[i]);
    return out;
  }
  getParams() {
    return {
      thresholdDb: this.thresholdDb, hysteresisDb: this.hysteresisDb,
      attackMs: this.attackMs, holdMs: this.holdMs,
      releaseMs: this.releaseMs, rangeDb: this.rangeDb, enabled: this.enabled,
    };
  }
  setParams(params = {}) {
    if (params.thresholdDb !== undefined) this.setThresholdDb(params.thresholdDb);
    if (params.hysteresisDb !== undefined) this.hysteresisDb = clamp(params.hysteresisDb, 0, 18);
    if (params.attackMs !== undefined) this.setAttackMs(params.attackMs);
    if (params.holdMs !== undefined) this.setHoldMs(params.holdMs);
    if (params.releaseMs !== undefined) this.setReleaseMs(params.releaseMs);
    if (params.rangeDb !== undefined) this.setRangeDb(params.rangeDb);
    if (params.enabled !== undefined) this.enabled = Boolean(params.enabled);
    return this;
  }
}
export function compressorGainDb(levelDb, thresholdDb, ratio, kneeDb = 0) {
  const r = Math.max(1, ratio);
  if (kneeDb <= 0) {
    if (levelDb <= thresholdDb) return 0;
    return (thresholdDb + (levelDb - thresholdDb) / r) - levelDb;
  }
  const halfKnee = kneeDb / 2;
  if (levelDb < thresholdDb - halfKnee) return 0;
  if (levelDb > thresholdDb + halfKnee) {
    return (thresholdDb + (levelDb - thresholdDb) / r) - levelDb;
  }
  const x = levelDb - thresholdDb + halfKnee;
  const compressed = levelDb + ((1 / r - 1) * x * x) / (2 * kneeDb);
  return compressed - levelDb;
}
export class Compressor {
  constructor(sampleRate = 48000, options = {}) {
    this.sampleRate = assertSampleRate(sampleRate);
    this.thresholdDb = options.thresholdDb ?? -18;
    this.ratio = options.ratio ?? 4;
    this.attackMs = options.attackMs ?? 8;
    this.releaseMs = options.releaseMs ?? 140;
    this.kneeDb = options.kneeDb ?? 6;
    this.makeupDb = options.makeupDb ?? 0;
    this.mix = options.mix ?? 1;
    this.enabled = options.enabled ?? true;
    this.detector = new RmsDetector(sampleRate, options.detectorMs ?? 12);
    this.gainReductionDb = 0;
    this.smoothedGainDb = 0;
  }
  setThresholdDb(db) { this.thresholdDb = clamp(db, -60, 0); return this; }
  setRatio(ratio) { this.ratio = clamp(ratio, 1, 40); return this; }
  setAttackMs(ms) { this.attackMs = clamp(ms, 0.05, 300); return this; }
  setReleaseMs(ms) { this.releaseMs = clamp(ms, 10, 2000); return this; }
  setMakeupDb(db) { this.makeupDb = clamp(db, -12, 36); return this; }
  setMix(mix) { this.mix = clamp01(mix); return this; }
  reset() {
    this.detector.reset();
    this.gainReductionDb = 0;
    this.smoothedGainDb = 0;
  }
  currentGainReductionDb() {
    return this.gainReductionDb;
  }
  processSample(x) {
    if (!this.enabled) return x;
    const level = this.detector.processSample(x);
    const levelDb = level <= 0 ? -120 : gainToDb(level);
    const targetGainDb = compressorGainDb(levelDb, this.thresholdDb, this.ratio, this.kneeDb);
    const timeMs = targetGainDb < this.smoothedGainDb ? this.attackMs : this.releaseMs;
    const coeff = timeConstantCoefficient(timeMs, this.sampleRate);
    this.smoothedGainDb = targetGainDb + coeff * (this.smoothedGainDb - targetGainDb);
    this.gainReductionDb = this.smoothedGainDb;
    const wet = x * dbToGain(this.smoothedGainDb + this.makeupDb);
    return x * (1 - this.mix) + wet * this.mix;
  }
  process(input, output) {
    const out = ensureOutput(input, output);
    for (let i = 0; i < input.length; i++) out[i] = this.processSample(input[i]);
    return out;
  }
  staticCurve(points = 41) {
    const curve = [];
    for (let i = 0; i < points; i++) {
      const inputDb = -60 + (60 * i) / (points - 1);
      const gainDb = compressorGainDb(inputDb, this.thresholdDb, this.ratio, this.kneeDb);
      curve.push({ inputDb, outputDb: inputDb + gainDb + this.makeupDb, gainDb });
    }
    return curve;
  }
  getParams() {
    return {
      thresholdDb: this.thresholdDb, ratio: this.ratio, attackMs: this.attackMs,
      releaseMs: this.releaseMs, kneeDb: this.kneeDb, makeupDb: this.makeupDb,
      mix: this.mix, enabled: this.enabled,
    };
  }
  setParams(params = {}) {
    if (params.thresholdDb !== undefined) this.setThresholdDb(params.thresholdDb);
    if (params.ratio !== undefined) this.setRatio(params.ratio);
    if (params.attackMs !== undefined) this.setAttackMs(params.attackMs);
    if (params.releaseMs !== undefined) this.setReleaseMs(params.releaseMs);
    if (params.kneeDb !== undefined) this.kneeDb = clamp(params.kneeDb, 0, 24);
    if (params.makeupDb !== undefined) this.setMakeupDb(params.makeupDb);
    if (params.mix !== undefined) this.setMix(params.mix);
    if (params.enabled !== undefined) this.enabled = Boolean(params.enabled);
    return this;
  }
}
export class Limiter {
  constructor(sampleRate = 48000, options = {}) {
    this.sampleRate = assertSampleRate(sampleRate);
    this.ceilingDb = options.ceilingDb ?? -0.3;
    this.releaseMs = options.releaseMs ?? 80;
    this.lookaheadMs = options.lookaheadMs ?? 1.5;
    this.enabled = options.enabled ?? true;
    this.delaySamples = Math.max(0, Math.round((this.lookaheadMs / 1000) * sampleRate));
    this.delayBuffer = new Float32Array(Math.max(1, this.delaySamples));
    this.delayIndex = 0;
    this.gain = 1;
    this.gainReductionDb = 0;
  }
  setCeilingDb(db) { this.ceilingDb = clamp(db, -24, 0); return this; }
  reset() {
    this.delayBuffer.fill(0);
    this.delayIndex = 0;
    this.gain = 1;
    this.gainReductionDb = 0;
  }
  processSample(x) {
    if (!this.enabled) return x;
    const ceiling = dbToGain(this.ceilingDb);
    const peak = Math.abs(x);
    const targetGain = peak > ceiling ? ceiling / peak : 1;
    if (targetGain < this.gain) {
      this.gain = targetGain;
    } else {
      const coeff = timeConstantCoefficient(this.releaseMs, this.sampleRate);
      this.gain = targetGain + coeff * (this.gain - targetGain);
    }
    this.gainReductionDb = this.gain <= 0 ? -60 : gainToDb(this.gain);
    let delayed = x;
    if (this.delaySamples > 0) {
      delayed = this.delayBuffer[this.delayIndex];
      this.delayBuffer[this.delayIndex] = x;
      this.delayIndex = (this.delayIndex + 1) % this.delaySamples;
    }
    return clamp(delayed * this.gain, -ceiling, ceiling);
  }
  process(input, output) {
    const out = ensureOutput(input, output);
    for (let i = 0; i < input.length; i++) out[i] = this.processSample(input[i]);
    return out;
  }
}
export class Expander {
  constructor(sampleRate = 48000, options = {}) {
    this.sampleRate = assertSampleRate(sampleRate);
    this.thresholdDb = options.thresholdDb ?? -36;
    this.ratio = options.ratio ?? 2;
    this.attackMs = options.attackMs ?? 4;
    this.releaseMs = options.releaseMs ?? 160;
    this.detector = new EnvelopeFollower(sampleRate, 2, 60);
    this.gainDb = 0;
  }
  reset() {
    this.detector.reset();
    this.gainDb = 0;
  }
  processSample(x) {
    const level = this.detector.processSample(x);
    const levelDb = level <= 0 ? -120 : gainToDb(level);
    let targetDb = 0;
    if (levelDb < this.thresholdDb) {
      targetDb = (levelDb - this.thresholdDb) * (this.ratio - 1);
      targetDb = Math.max(targetDb, -60);
    }
    const timeMs = targetDb < this.gainDb ? this.releaseMs : this.attackMs;
    const coeff = timeConstantCoefficient(timeMs, this.sampleRate);
    this.gainDb = targetDb + coeff * (this.gainDb - targetDb);
    return x * dbToGain(this.gainDb);
  }
  process(input, output) {
    const out = ensureOutput(input, output);
    for (let i = 0; i < input.length; i++) out[i] = this.processSample(input[i]);
    return out;
  }
}
export class SustainPedal {
  constructor(sampleRate = 48000, options = {}) {
    this.compressor = new Compressor(sampleRate, {
      thresholdDb: options.thresholdDb ?? -30,
      ratio: options.ratio ?? 6,
      attackMs: 4,
      releaseMs: options.releaseMs ?? 320,
      kneeDb: 10,
      makeupDb: options.makeupDb ?? 10,
    });
    this.gate = new NoiseGate(sampleRate, { thresholdDb: -58, releaseMs: 220, rangeDb: -36 });
    this.level = options.level ?? 0.8;
  }
  setSustain(amount) {
    const t = clamp01(amount);
    this.compressor.setThresholdDb(-14 - t * 26);
    this.compressor.setRatio(2 + t * 8);
    this.compressor.setMakeupDb(t * 16);
    return this;
  }
  reset() {
    this.compressor.reset();
    this.gate.reset();
  }
  processSample(x) {
    const compressed = this.compressor.processSample(x);
    return this.gate.processSample(compressed) * this.level;
  }
  process(input, output) {
    const out = ensureOutput(input, output);
    for (let i = 0; i < input.length; i++) out[i] = this.processSample(input[i]);
    return out;
  }
}
