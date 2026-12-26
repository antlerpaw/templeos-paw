import { assertSampleRate, clamp, clamp01, dbToGain, ensureOutput, timeConstantCoefficient, DcBlocker } from './util.mjs';
import { Biquad } from './biquad.mjs';
import { shapePentode, shapeTriode } from './waveshaper.mjs';
export const TUBE_TYPES = Object.freeze({
  '6V6': { headroom: 0.62, sag: 0.55, breakup: 0.7, brightnessDb: 0.5, bassTightness: 0.55 },
  '6L6': { headroom: 0.88, sag: 0.42, breakup: 0.5, brightnessDb: 0, bassTightness: 0.78 },
  EL34: { headroom: 0.8, sag: 0.38, breakup: 0.62, brightnessDb: 1.8, bassTightness: 0.66 },
  EL84: { headroom: 0.55, sag: 0.62, breakup: 0.82, brightnessDb: 2.4, bassTightness: 0.45 },
  KT88: { headroom: 1, sag: 0.28, breakup: 0.38, brightnessDb: 0.8, bassTightness: 0.92 },
  '6550': { headroom: 0.96, sag: 0.3, breakup: 0.42, brightnessDb: 0.4, bassTightness: 0.88 },
});
export class PowerAmp {
  constructor(sampleRate = 48000, options = {}) {
    this.sampleRate = assertSampleRate(sampleRate);
    this.tubeType = options.tubeType ?? '6L6';
    this.master = options.master ?? 0.55;
    this.sagAmount = options.sagAmount ?? null;
    this.bias = options.bias ?? 0.5;
    this.presence = options.presence ?? 0.5;
    this.resonance = options.resonance ?? 0.5;
    this.enabled = options.enabled ?? true;
    this.supplyVoltage = 1;
    this.envelope = 0;
    this.dcBlocker = new DcBlocker(sampleRate, 14);
    this.presenceFilter = new Biquad(sampleRate, 'highshelf', 4600, 0.7071, 0);
    this.resonanceFilter = new Biquad(sampleRate, 'lowshelf', 105, 0.7071, 0);
    this.transformerLow = new Biquad(sampleRate, 'highpass', 42, 0.7071);
    this.transformerHigh = new Biquad(sampleRate, 'lowpass', 11800, 0.7071);
    this.validateTube();
    this.updateFilters();
  }
  validateTube() {
    if (!TUBE_TYPES[this.tubeType]) throw new RangeError(`unknown tube type: ${this.tubeType}`);
  }
  tube() {
    return TUBE_TYPES[this.tubeType];
  }
  setTubeType(tubeType) {
    this.tubeType = tubeType;
    this.validateTube();
    this.updateFilters();
    return this;
  }
  setMaster(master) { this.master = clamp01(master); return this; }
  setSagAmount(amount) { this.sagAmount = amount === null ? null : clamp01(amount); return this; }
  setBias(bias) { this.bias = clamp01(bias); return this; }
  setPresence(presence) { this.presence = clamp01(presence); this.updateFilters(); return this; }
  setResonance(resonance) { this.resonance = clamp01(resonance); this.updateFilters(); return this; }
  updateFilters() {
    const tube = this.tube();
    const presenceDb = (this.presence - 0.5) * 13 + tube.brightnessDb;
    const resonanceDb = (this.resonance - 0.5) * 11;
    this.presenceFilter.setGainDb(presenceDb);
    this.resonanceFilter.setGainDb(resonanceDb);
    this.transformerLow.setFrequency(34 + tube.bassTightness * 26);
    return this;
  }
  effectiveSag() {
    if (this.sagAmount !== null) return this.sagAmount;
    return this.tube().sag;
  }
  reset() {
    this.supplyVoltage = 1;
    this.envelope = 0;
    this.dcBlocker.reset();
    this.presenceFilter.reset();
    this.resonanceFilter.reset();
    this.transformerLow.reset();
    this.transformerHigh.reset();
  }
  supplyVoltageLevel() {
    return this.supplyVoltage;
  }
  crossoverDistortion(x, amount) {
    const deadZone = amount * 0.045;
    if (Math.abs(x) < deadZone) return x * 0.42;
    const sign = x < 0 ? -1 : 1;
    return x - sign * deadZone * 0.58;
  }
  processSample(x) {
    if (!this.enabled) return x;
    const tube = this.tube();
    const masterGain = dbToGain(-16 + this.master * 30);
    const driven = x * masterGain;
    const level = Math.abs(driven);
    const attackCoeff = timeConstantCoefficient(9, this.sampleRate);
    const releaseCoeff = timeConstantCoefficient(115, this.sampleRate);
    const coeff = level > this.envelope ? attackCoeff : releaseCoeff;
    this.envelope = level + coeff * (this.envelope - level);
    const sag = this.effectiveSag();
    const targetVoltage = clamp(1 - sag * Math.max(0, this.envelope - 0.28) * 0.55, 0.58, 1);
    const sagCoeff = targetVoltage < this.supplyVoltage
      ? timeConstantCoefficient(18, this.sampleRate)
      : timeConstantCoefficient(150, this.sampleRate);
    this.supplyVoltage = targetVoltage + sagCoeff * (this.supplyVoltage - targetVoltage);
    const headroom = tube.headroom * this.supplyVoltage;
    const biasOffset = (this.bias - 0.5) * 0.16;
    let shaped = shapePentode((driven + biasOffset) / Math.max(0.2, headroom), 1 + tube.breakup * 0.7);
    shaped = this.crossoverDistortion(shaped, 1 - this.bias * 0.7);
    shaped *= headroom * 0.92;
    let y = this.dcBlocker.processSample(shaped);
    y = this.transformerLow.processSample(y);
    y = this.resonanceFilter.processSample(y);
    y = this.presenceFilter.processSample(y);
    y = this.transformerHigh.processSample(y);
    return y;
  }
  process(input, output) {
    const out = ensureOutput(input, output);
    for (let i = 0; i < input.length; i++) out[i] = this.processSample(input[i]);
    return out;
  }
  getParams() {
    return {
      tubeType: this.tubeType, master: this.master, sagAmount: this.sagAmount,
      bias: this.bias, presence: this.presence, resonance: this.resonance,
      enabled: this.enabled,
    };
  }
  setParams(params = {}) {
    if (params.tubeType !== undefined) this.setTubeType(params.tubeType);
    if (params.master !== undefined) this.setMaster(params.master);
    if (params.sagAmount !== undefined) this.setSagAmount(params.sagAmount);
    if (params.bias !== undefined) this.setBias(params.bias);
    if (params.presence !== undefined) this.setPresence(params.presence);
    if (params.resonance !== undefined) this.setResonance(params.resonance);
    if (params.enabled !== undefined) this.enabled = Boolean(params.enabled);
    return this;
  }
}
export class RectifierSag {
  constructor(sampleRate = 48000, options = {}) {
    this.sampleRate = assertSampleRate(sampleRate);
    this.type = options.type ?? 'tube';
    this.amount = options.amount ?? 0.5;
    this.voltage = 1;
    this.envelope = 0;
  }
  setType(type) {
    if (!['tube', 'solidState', 'variac'].includes(type)) throw new RangeError(`unknown rectifier: ${type}`);
    this.type = type;
    return this;
  }
  sagFactor() {
    if (this.type === 'tube') return 1;
    if (this.type === 'variac') return 0.72;
    return 0.18;
  }
  reset() {
    this.voltage = 1;
    this.envelope = 0;
  }
  processSample(x) {
    const level = Math.abs(x);
    const coeff = level > this.envelope
      ? timeConstantCoefficient(6, this.sampleRate)
      : timeConstantCoefficient(130, this.sampleRate);
    this.envelope = level + coeff * (this.envelope - level);
    const target = clamp(1 - this.amount * this.sagFactor() * Math.max(0, this.envelope - 0.2) * 0.5, 0.62, 1);
    const voltageCoeff = timeConstantCoefficient(target < this.voltage ? 14 : 170, this.sampleRate);
    this.voltage = target + voltageCoeff * (this.voltage - target);
    return x * this.voltage;
  }
  process(input, output) {
    const out = ensureOutput(input, output);
    for (let i = 0; i < input.length; i++) out[i] = this.processSample(input[i]);
    return out;
  }
}
export function phaseInverter(sample, drive = 1) {
  const positive = shapeTriode(sample, drive, 0.14);
  const negative = shapeTriode(-sample, drive, 0.2);
  return (positive - negative) * 0.5;
}
export function listTubeTypes() {
  return Object.keys(TUBE_TYPES);
}
