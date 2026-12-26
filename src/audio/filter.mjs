import { clamp } from './util.mjs';
export const BIQUAD_TYPES = ['lowpass', 'highpass', 'bandpass',
  'notch', 'peaking', 'lowshelf', 'highshelf', 'allpass'];
export function biquadCoefficients(type, freq, q = 0.7071,
    sampleRate = 44100, gainDb = 0) {
  const f = clamp(freq, 10, sampleRate * 0.49);
  const w0 = 2 * Math.PI * f / sampleRate;
  const cosW = Math.cos(w0);
  const sinW = Math.sin(w0);
  const alpha = sinW / (2 * Math.max(0.01, q));
  const A = Math.pow(10, gainDb / 40);
  let b0; let b1; let b2; let a0; let a1; let a2;
  switch (type) {
    case 'lowpass':
      b0 = (1 - cosW) / 2; b1 = 1 - cosW; b2 = (1 - cosW) / 2;
      a0 = 1 + alpha; a1 = -2 * cosW; a2 = 1 - alpha; break;
    case 'highpass':
      b0 = (1 + cosW) / 2; b1 = -(1 + cosW); b2 = (1 + cosW) / 2;
      a0 = 1 + alpha; a1 = -2 * cosW; a2 = 1 - alpha; break;
    case 'bandpass':
      b0 = alpha; b1 = 0; b2 = -alpha;
      a0 = 1 + alpha; a1 = -2 * cosW; a2 = 1 - alpha; break;
    case 'notch':
      b0 = 1; b1 = -2 * cosW; b2 = 1;
      a0 = 1 + alpha; a1 = -2 * cosW; a2 = 1 - alpha; break;
    case 'allpass':
      b0 = 1 - alpha; b1 = -2 * cosW; b2 = 1 + alpha;
      a0 = 1 + alpha; a1 = -2 * cosW; a2 = 1 - alpha; break;
    case 'peaking':
      b0 = 1 + alpha * A; b1 = -2 * cosW; b2 = 1 - alpha * A;
      a0 = 1 + alpha / A; a1 = -2 * cosW; a2 = 1 - alpha / A; break;
    case 'lowshelf': {
      const sq = 2 * Math.sqrt(A) * alpha;
      b0 = A * ((A + 1) - (A - 1) * cosW + sq);
      b1 = 2 * A * ((A - 1) - (A + 1) * cosW);
      b2 = A * ((A + 1) - (A - 1) * cosW - sq);
      a0 = (A + 1) + (A - 1) * cosW + sq;
      a1 = -2 * ((A - 1) + (A + 1) * cosW);
      a2 = (A + 1) + (A - 1) * cosW - sq;
      break;
    }
    case 'highshelf': {
      const sq = 2 * Math.sqrt(A) * alpha;
      b0 = A * ((A + 1) + (A - 1) * cosW + sq);
      b1 = -2 * A * ((A - 1) + (A + 1) * cosW);
      b2 = A * ((A + 1) + (A - 1) * cosW - sq);
      a0 = (A + 1) - (A - 1) * cosW + sq;
      a1 = 2 * ((A - 1) - (A + 1) * cosW);
      a2 = (A + 1) - (A - 1) * cosW - sq;
      break;
    }
    default: throw new RangeError(`unknown biquad type ${type}`);
  }
  return {
    b0: b0 / a0, b1: b1 / a0, b2: b2 / a0,
    a1: a1 / a0, a2: a2 / a0,
  };
}
export class BiquadFilter {
  constructor(opts = {}) {
    this.type = opts.type ?? 'lowpass';
    this.frequency = opts.frequency ?? 1000;
    this.q = opts.q ?? 0.7071;
    this.gainDb = opts.gainDb ?? 0;
    this.sampleRate = opts.sampleRate ?? 44100;
    this.x1 = 0; this.x2 = 0; this.y1 = 0; this.y2 = 0;
    this.updateCoefficients();
  }
  updateCoefficients() {
    this.coeffs = biquadCoefficients(this.type, this.frequency,
      this.q, this.sampleRate, this.gainDb);
    return this.coeffs;
  }
  setFrequency(freq) {
    this.frequency = freq;
    this.updateCoefficients();
  }
  setQ(q) { this.q = q; this.updateCoefficients(); }
  setType(type) { this.type = type; this.updateCoefficients(); }
  reset() { this.x1 = this.x2 = this.y1 = this.y2 = 0; }
  processSample(x) {
    const c = this.coeffs;
    const y = c.b0 * x + c.b1 * this.x1 + c.b2 * this.x2 -
      c.a1 * this.y1 - c.a2 * this.y2;
    this.x2 = this.x1; this.x1 = x;
    this.y2 = this.y1; this.y1 = y;
    return y;
  }
  process(buffer) {
    const out = new Float32Array(buffer.length);
    for (let i = 0; i < buffer.length; i++) {
      out[i] = this.processSample(buffer[i]);
    }
    return out;
  }
  magnitudeResponse(freq) {
    const c = this.coeffs;
    const w = 2 * Math.PI * freq / this.sampleRate;
    const cosW = Math.cos(w); const cos2W = Math.cos(2 * w);
    const sinW = Math.sin(w); const sin2W = Math.sin(2 * w);
    const numRe = c.b0 + c.b1 * cosW + c.b2 * cos2W;
    const numIm = -(c.b1 * sinW + c.b2 * sin2W);
    const denRe = 1 + c.a1 * cosW + c.a2 * cos2W;
    const denIm = -(c.a1 * sinW + c.a2 * sin2W);
    const num = Math.hypot(numRe, numIm);
    const den = Math.hypot(denRe, denIm);
    return den === 0 ? 0 : num / den;
  }
  magnitudeDb(freq) {
    const m = this.magnitudeResponse(freq);
    return m > 0 ? 20 * Math.log10(m) : -Infinity;
  }
}
export class OnePoleFilter {
  constructor(opts = {}) {
    this.type = opts.type ?? 'lowpass';
    this.sampleRate = opts.sampleRate ?? 44100;
    this.y = 0;
    this.xPrev = 0;
    this.setFrequency(opts.frequency ?? 1000);
  }
  setFrequency(freq) {
    this.frequency = clamp(freq, 10, this.sampleRate * 0.49);
    const x = Math.exp(-2 * Math.PI * this.frequency / this.sampleRate);
    this.coefficient = x;
  }
  reset() { this.y = 0; this.xPrev = 0; }
  processSample(x) {
    if (this.type === 'lowpass') {
      this.y = (1 - this.coefficient) * x + this.coefficient * this.y;
      return this.y;
    }
    if (this.type === 'highpass') {
      const y = this.coefficient * (this.y + x - this.xPrev);
      this.xPrev = x;
      this.y = y;
      return y;
    }
    throw new RangeError(`bad one-pole type ${this.type}`);
  }
  process(buffer) {
    const out = new Float32Array(buffer.length);
    for (let i = 0; i < buffer.length; i++) out[i] = this.processSample(buffer[i]);
    return out;
  }
}
export class StateVariableFilter {
  constructor(opts = {}) {
    this.sampleRate = opts.sampleRate ?? 44100;
    this.frequency = opts.frequency ?? 1000;
    this.resonance = clamp(opts.resonance ?? 0.5, 0, 0.99);
    this.low = 0; this.band = 0; this.high = 0;
    this.update();
  }
  update() {
    const f = clamp(this.frequency, 20, this.sampleRate * 0.45);
    this.f = 2 * Math.sin(Math.PI * f / this.sampleRate);
    this.q = 1 - this.resonance;
  }
  setFrequency(freq) { this.frequency = freq; this.update(); }
  setResonance(r) {
    this.resonance = clamp(r, 0, 0.99);
    this.update();
  }
  reset() { this.low = this.band = this.high = 0; }
  processSample(x, mode = 'lowpass') {
    this.low += this.f * this.band;
    this.high = x - this.low - this.q * this.band;
    this.band += this.f * this.high;
    if (mode === 'lowpass') return this.low;
    if (mode === 'highpass') return this.high;
    if (mode === 'bandpass') return this.band;
    if (mode === 'notch') return this.low + this.high;
    throw new RangeError(`bad svf mode ${mode}`);
  }
  process(buffer, mode = 'lowpass') {
    const out = new Float32Array(buffer.length);
    for (let i = 0; i < buffer.length; i++) {
      out[i] = this.processSample(buffer[i], mode);
    }
    return out;
  }
}
export class LadderFilter {
  constructor(opts = {}) {
    this.sampleRate = opts.sampleRate ?? 44100;
    this.frequency = opts.frequency ?? 1200;
    this.resonance = clamp(opts.resonance ?? 0.4, 0, 0.98);
    this.stages = [0, 0, 0, 0];
    this.update();
  }
  update() {
    const f = clamp(this.frequency, 20, this.sampleRate * 0.45);
    this.g = 1 - Math.exp(-2 * Math.PI * f / this.sampleRate);
    this.k = this.resonance * 4;
  }
  setFrequency(freq) { this.frequency = freq; this.update(); }
  setResonance(r) { this.resonance = clamp(r, 0, 0.98); this.update(); }
  reset() { this.stages = [0, 0, 0, 0]; }
  processSample(x) {
    const feedback = this.stages[3];
    let input = x - this.k * Math.tanh(feedback);
    for (let i = 0; i < 4; i++) {
      this.stages[i] += this.g * (Math.tanh(input) - this.stages[i]);
      input = this.stages[i];
    }
    return this.stages[3];
  }
  process(buffer) {
    const out = new Float32Array(buffer.length);
    for (let i = 0; i < buffer.length; i++) out[i] = this.processSample(buffer[i]);
    return out;
  }
}
export class DcBlocker {
  constructor(r = 0.995) { this.r = r; this.x1 = 0; this.y1 = 0; }
  processSample(x) {
    const y = x - this.x1 + this.r * this.y1;
    this.x1 = x; this.y1 = y;
    return y;
  }
  process(buffer) {
    const out = new Float32Array(buffer.length);
    for (let i = 0; i < buffer.length; i++) out[i] = this.processSample(buffer[i]);
    return out;
  }
  reset() { this.x1 = 0; this.y1 = 0; }
}
export class FilterChain {
  constructor(filters = []) { this.filters = filters.slice(); }
  add(filter) { this.filters.push(filter); return this; }
  processSample(x) {
    let v = x;
    for (const f of this.filters) v = f.processSample(v);
    return v;
  }
  process(buffer) {
    let current = buffer;
    for (const f of this.filters) current = f.process(current);
    return current;
  }
  reset() { for (const f of this.filters) f.reset?.(); }
}
export function movingAverage(buffer, windowSize) {
  if (!Number.isInteger(windowSize) || windowSize < 1) {
    throw new RangeError('windowSize must be positive integer');
  }
  const out = new Float32Array(buffer.length);
  let sum = 0;
  for (let i = 0; i < buffer.length; i++) {
    sum += buffer[i];
    if (i >= windowSize) sum -= buffer[i - windowSize];
    out[i] = sum / Math.min(i + 1, windowSize);
  }
  return out;
}
export function firFilter(buffer, coefficients) {
  const out = new Float32Array(buffer.length);
  for (let i = 0; i < buffer.length; i++) {
    let sum = 0;
    for (let k = 0; k < coefficients.length; k++) {
      const idx = i - k;
      if (idx >= 0) sum += coefficients[k] * buffer[idx];
    }
    out[i] = sum;
  }
  return out;
}
export function designLowpassFir(cutoff, sampleRate, taps = 63) {
  if (taps % 2 === 0) taps += 1;
  const coeffs = new Float32Array(taps);
  const fc = cutoff / sampleRate;
  const mid = (taps - 1) / 2;
  let sum = 0;
  for (let i = 0; i < taps; i++) {
    const n = i - mid;
    let sinc;
    if (n === 0) sinc = 2 * fc;
    else sinc = Math.sin(2 * Math.PI * fc * n) / (Math.PI * n);
    const window = 0.54 - 0.46 * Math.cos(2 * Math.PI * i / (taps - 1));
    coeffs[i] = sinc * window;
    sum += coeffs[i];
  }
  for (let i = 0; i < taps; i++) coeffs[i] /= sum;
  return coeffs;
}
