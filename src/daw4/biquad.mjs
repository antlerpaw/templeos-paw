import { TAU, assertSampleRate, clamp, dbToGain, ensureOutput } from './util.mjs';
export const BIQUAD_TYPES = Object.freeze([
  'lowpass', 'highpass', 'bandpass', 'notch', 'peaking',
  'lowshelf', 'highshelf', 'allpass', 'lowpass1', 'highpass1',
]);
export function biquadCoefficients(type, sampleRate, frequency, q = 0.7071, gainDb = 0) {
  assertSampleRate(sampleRate);
  const freq = clamp(frequency, 10, sampleRate * 0.49);
  const qq = clamp(q, 0.1, 30);
  const w0 = (TAU * freq) / sampleRate;
  const cosW = Math.cos(w0);
  const sinW = Math.sin(w0);
  const alpha = sinW / (2 * qq);
  const A = dbToGain(gainDb / 2);
  let b0 = 1;
  let b1 = 0;
  let b2 = 0;
  let a0 = 1;
  let a1 = 0;
  let a2 = 0;
  switch (type) {
    case 'lowpass':
      b0 = (1 - cosW) / 2;
      b1 = 1 - cosW;
      b2 = (1 - cosW) / 2;
      a0 = 1 + alpha;
      a1 = -2 * cosW;
      a2 = 1 - alpha;
      break;
    case 'highpass':
      b0 = (1 + cosW) / 2;
      b1 = -(1 + cosW);
      b2 = (1 + cosW) / 2;
      a0 = 1 + alpha;
      a1 = -2 * cosW;
      a2 = 1 - alpha;
      break;
    case 'bandpass':
      b0 = alpha;
      b1 = 0;
      b2 = -alpha;
      a0 = 1 + alpha;
      a1 = -2 * cosW;
      a2 = 1 - alpha;
      break;
    case 'notch':
      b0 = 1;
      b1 = -2 * cosW;
      b2 = 1;
      a0 = 1 + alpha;
      a1 = -2 * cosW;
      a2 = 1 - alpha;
      break;
    case 'allpass':
      b0 = 1 - alpha;
      b1 = -2 * cosW;
      b2 = 1 + alpha;
      a0 = 1 + alpha;
      a1 = -2 * cosW;
      a2 = 1 - alpha;
      break;
    case 'peaking':
      b0 = 1 + alpha * A;
      b1 = -2 * cosW;
      b2 = 1 - alpha * A;
      a0 = 1 + alpha / A;
      a1 = -2 * cosW;
      a2 = 1 - alpha / A;
      break;
    case 'lowshelf': {
      const shelfAlpha = (sinW / 2) * Math.sqrt((A + 1 / A) * (1 / 0.9 - 1) + 2);
      const twoSqrtAAlpha = 2 * Math.sqrt(A) * shelfAlpha;
      b0 = A * ((A + 1) - (A - 1) * cosW + twoSqrtAAlpha);
      b1 = 2 * A * ((A - 1) - (A + 1) * cosW);
      b2 = A * ((A + 1) - (A - 1) * cosW - twoSqrtAAlpha);
      a0 = (A + 1) + (A - 1) * cosW + twoSqrtAAlpha;
      a1 = -2 * ((A - 1) + (A + 1) * cosW);
      a2 = (A + 1) + (A - 1) * cosW - twoSqrtAAlpha;
      break;
    }
    case 'highshelf': {
      const shelfAlpha = (sinW / 2) * Math.sqrt((A + 1 / A) * (1 / 0.9 - 1) + 2);
      const twoSqrtAAlpha = 2 * Math.sqrt(A) * shelfAlpha;
      b0 = A * ((A + 1) + (A - 1) * cosW + twoSqrtAAlpha);
      b1 = -2 * A * ((A - 1) + (A + 1) * cosW);
      b2 = A * ((A + 1) + (A - 1) * cosW - twoSqrtAAlpha);
      a0 = (A + 1) - (A - 1) * cosW + twoSqrtAAlpha;
      a1 = 2 * ((A - 1) - (A + 1) * cosW);
      a2 = (A + 1) - (A - 1) * cosW - twoSqrtAAlpha;
      break;
    }
    case 'lowpass1': {
      const k = Math.tan(Math.PI * freq / sampleRate);
      const norm = 1 / (1 + k);
      b0 = k * norm;
      b1 = k * norm;
      b2 = 0;
      a0 = 1;
      a1 = (k - 1) * norm;
      a2 = 0;
      return { b0, b1, b2, a1, a2 };
    }
    case 'highpass1': {
      const k = Math.tan(Math.PI * freq / sampleRate);
      const norm = 1 / (1 + k);
      b0 = norm;
      b1 = -norm;
      b2 = 0;
      a0 = 1;
      a1 = (k - 1) * norm;
      a2 = 0;
      return { b0, b1, b2, a1, a2 };
    }
    default:
      throw new RangeError(`unknown biquad type: ${type}`);
  }
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}
export class Biquad {
  constructor(sampleRate = 48000, type = 'lowpass', frequency = 1000, q = 0.7071, gainDb = 0) {
    this.sampleRate = assertSampleRate(sampleRate);
    this.type = type;
    this.frequency = frequency;
    this.q = q;
    this.gainDb = gainDb;
    this.x1 = 0;
    this.x2 = 0;
    this.y1 = 0;
    this.y2 = 0;
    this.updateCoefficients();
  }
  updateCoefficients() {
    const c = biquadCoefficients(this.type, this.sampleRate, this.frequency, this.q, this.gainDb);
    this.b0 = c.b0;
    this.b1 = c.b1;
    this.b2 = c.b2;
    this.a1 = c.a1;
    this.a2 = c.a2;
    return this;
  }
  setType(type) {
    if (!BIQUAD_TYPES.includes(type)) throw new RangeError(`unknown biquad type: ${type}`);
    this.type = type;
    return this.updateCoefficients();
  }
  setFrequency(frequency) {
    this.frequency = clamp(frequency, 10, this.sampleRate * 0.49);
    return this.updateCoefficients();
  }
  setQ(q) {
    this.q = clamp(q, 0.1, 30);
    return this.updateCoefficients();
  }
  setGainDb(gainDb) {
    this.gainDb = clamp(gainDb, -24, 24);
    return this.updateCoefficients();
  }
  setParams(params = {}) {
    if (params.type !== undefined) this.type = params.type;
    if (params.frequency !== undefined) this.frequency = params.frequency;
    if (params.q !== undefined) this.q = params.q;
    if (params.gainDb !== undefined) this.gainDb = params.gainDb;
    return this.updateCoefficients();
  }
  getParams() {
    return { type: this.type, frequency: this.frequency, q: this.q, gainDb: this.gainDb };
  }
  reset() {
    this.x1 = 0;
    this.x2 = 0;
    this.y1 = 0;
    this.y2 = 0;
  }
  processSample(x) {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = x;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
  process(input, output) {
    const out = ensureOutput(input, output);
    for (let i = 0; i < input.length; i++) out[i] = this.processSample(input[i]);
    return out;
  }
  magnitudeAt(frequency) {
    const w = (TAU * clamp(frequency, 1, this.sampleRate / 2)) / this.sampleRate;
    const cosW = Math.cos(w);
    const cos2W = Math.cos(2 * w);
    const sinW = Math.sin(w);
    const sin2W = Math.sin(2 * w);
    const numRe = this.b0 + this.b1 * cosW + this.b2 * cos2W;
    const numIm = -(this.b1 * sinW + this.b2 * sin2W);
    const denRe = 1 + this.a1 * cosW + this.a2 * cos2W;
    const denIm = -(this.a1 * sinW + this.a2 * sin2W);
    const num = Math.hypot(numRe, numIm);
    const den = Math.hypot(denRe, denIm);
    return den === 0 ? 0 : num / den;
  }
  magnitudeDbAt(frequency) {
    const mag = this.magnitudeAt(frequency);
    return mag <= 0 ? -Infinity : 20 * Math.log10(mag);
  }
  phaseAt(frequency) {
    const w = (TAU * clamp(frequency, 1, this.sampleRate / 2)) / this.sampleRate;
    const numRe = this.b0 + this.b1 * Math.cos(w) + this.b2 * Math.cos(2 * w);
    const numIm = -(this.b1 * Math.sin(w) + this.b2 * Math.sin(2 * w));
    const denRe = 1 + this.a1 * Math.cos(w) + this.a2 * Math.cos(2 * w);
    const denIm = -(this.a1 * Math.sin(w) + this.a2 * Math.sin(2 * w));
    return Math.atan2(numIm, numRe) - Math.atan2(denIm, denRe);
  }
  clone() {
    return new Biquad(this.sampleRate, this.type, this.frequency, this.q, this.gainDb);
  }
}
export class BiquadCascade {
  constructor(sampleRate = 48000, stages = []) {
    this.sampleRate = assertSampleRate(sampleRate);
    this.stages = stages.map((s) => {
      if (s instanceof Biquad) return s;
      return new Biquad(sampleRate, s.type, s.frequency, s.q, s.gainDb);
    });
  }
  addStage(type, frequency, q, gainDb) {
    const stage = new Biquad(this.sampleRate, type, frequency, q, gainDb);
    this.stages.push(stage);
    return stage;
  }
  removeStage(index) {
    if (index < 0 || index >= this.stages.length) return null;
    return this.stages.splice(index, 1)[0];
  }
  reset() {
    for (const stage of this.stages) stage.reset();
  }
  processSample(x) {
    let y = x;
    for (const stage of this.stages) y = stage.processSample(y);
    return y;
  }
  process(input, output) {
    const out = ensureOutput(input, output);
    for (let i = 0; i < input.length; i++) out[i] = this.processSample(input[i]);
    return out;
  }
  magnitudeAt(frequency) {
    let mag = 1;
    for (const stage of this.stages) mag *= stage.magnitudeAt(frequency);
    return mag;
  }
  magnitudeDbAt(frequency) {
    const mag = this.magnitudeAt(frequency);
    return mag <= 0 ? -Infinity : 20 * Math.log10(mag);
  }
  frequencyResponse(frequencies) {
    return frequencies.map((f) => ({ frequency: f, magnitude: this.magnitudeAt(f), db: this.magnitudeDbAt(f) }));
  }
}
export function butterworthLowpass(sampleRate, frequency, order = 2) {
  const cascade = new BiquadCascade(sampleRate);
  const pairs = Math.floor(order / 2);
  for (let i = 0; i < pairs; i++) {
    const angle = ((2 * i + 1) * Math.PI) / (2 * order);
    const q = 1 / (2 * Math.cos(angle));
    cascade.addStage('lowpass', frequency, q);
  }
  if (order % 2 === 1) cascade.addStage('lowpass1', frequency, 0.7071);
  return cascade;
}
export function butterworthHighpass(sampleRate, frequency, order = 2) {
  const cascade = new BiquadCascade(sampleRate);
  const pairs = Math.floor(order / 2);
  for (let i = 0; i < pairs; i++) {
    const angle = ((2 * i + 1) * Math.PI) / (2 * order);
    const q = 1 / (2 * Math.cos(angle));
    cascade.addStage('highpass', frequency, q);
  }
  if (order % 2 === 1) cascade.addStage('highpass1', frequency, 0.7071);
  return cascade;
}
export class StateVariableFilter {
  constructor(sampleRate = 48000, frequency = 1000, resonance = 0.5) {
    this.sampleRate = assertSampleRate(sampleRate);
    this.low = 0;
    this.band = 0;
    this.setFrequency(frequency);
    this.setResonance(resonance);
  }
  setFrequency(frequency) {
    this.frequency = clamp(frequency, 20, this.sampleRate * 0.45);
    this.f = 2 * Math.sin((Math.PI * this.frequency) / this.sampleRate);
    return this;
  }
  setResonance(resonance) {
    this.resonance = clamp(resonance, 0, 0.99);
    this.q = 1 - this.resonance;
    return this;
  }
  reset() {
    this.low = 0;
    this.band = 0;
  }
  processSample(x, mode = 'lowpass') {
    const high = x - this.low - this.q * this.band;
    this.band += this.f * high;
    this.low += this.f * this.band;
    const notch = high + this.low;
    switch (mode) {
      case 'lowpass': return this.low;
      case 'highpass': return high;
      case 'bandpass': return this.band;
      case 'notch': return notch;
      default: throw new RangeError(`unknown SVF mode: ${mode}`);
    }
  }
  process(input, mode = 'lowpass', output) {
    const out = ensureOutput(input, output);
    for (let i = 0; i < input.length; i++) out[i] = this.processSample(input[i], mode);
    return out;
  }
}
export class OnePoleFilter {
  constructor(sampleRate = 48000, frequency = 1000, mode = 'lowpass') {
    this.sampleRate = assertSampleRate(sampleRate);
    this.mode = mode;
    this.state = 0;
    this.setFrequency(frequency);
  }
  setFrequency(frequency) {
    this.frequency = clamp(frequency, 5, this.sampleRate * 0.49);
    this.coefficient = Math.exp((-TAU * this.frequency) / this.sampleRate);
    return this;
  }
  reset() {
    this.state = 0;
  }
  processSample(x) {
    this.state = x * (1 - this.coefficient) + this.state * this.coefficient;
    if (this.mode === 'highpass') return x - this.state;
    return this.state;
  }
  process(input, output) {
    const out = ensureOutput(input, output);
    for (let i = 0; i < input.length; i++) out[i] = this.processSample(input[i]);
    return out;
  }
}
export class AllpassSection {
  constructor(sampleRate = 48000, frequency = 1000, q = 0.7071) {
    this.filter = new Biquad(sampleRate, 'allpass', frequency, q);
  }
  setFrequency(frequency) {
    this.filter.setFrequency(frequency);
    return this;
  }
  reset() {
    this.filter.reset();
  }
  processSample(x) {
    return this.filter.processSample(x);
  }
  process(input, output) {
    return this.filter.process(input, output);
  }
}
