import { TAU, clamp, clamp01 } from "./core.mjs";
export const BIQUAD_TYPES = ["lowpass", "highpass", "bandpass", "bandpassPeak", "notch", "allpass", "peaking", "lowshelf", "highshelf"];
export function biquadCoefficients(type, sampleRate, frequency, q = 0.7071, gainDb = 0) {
  const f = clamp(frequency, 10, sampleRate * 0.49);
  const w0 = TAU * f / sampleRate;
  const cosW = Math.cos(w0);
  const sinW = Math.sin(w0);
  const alpha = sinW / (2 * Math.max(0.05, q));
  const A = Math.pow(10, gainDb / 40);
  let b0 = 1; let b1 = 0; let b2 = 0; let a0 = 1; let a1 = 0; let a2 = 0;
  if (type === "lowpass") {
    b0 = (1 - cosW) / 2; b1 = 1 - cosW; b2 = (1 - cosW) / 2;
    a0 = 1 + alpha; a1 = -2 * cosW; a2 = 1 - alpha;
  } else if (type === "highpass") {
    b0 = (1 + cosW) / 2; b1 = -(1 + cosW); b2 = (1 + cosW) / 2;
    a0 = 1 + alpha; a1 = -2 * cosW; a2 = 1 - alpha;
  } else if (type === "bandpass") {
    b0 = alpha; b1 = 0; b2 = -alpha;
    a0 = 1 + alpha; a1 = -2 * cosW; a2 = 1 - alpha;
  } else if (type === "bandpassPeak") {
    b0 = sinW / 2; b1 = 0; b2 = -sinW / 2;
    a0 = 1 + alpha; a1 = -2 * cosW; a2 = 1 - alpha;
  } else if (type === "notch") {
    b0 = 1; b1 = -2 * cosW; b2 = 1;
    a0 = 1 + alpha; a1 = -2 * cosW; a2 = 1 - alpha;
  } else if (type === "allpass") {
    b0 = 1 - alpha; b1 = -2 * cosW; b2 = 1 + alpha;
    a0 = 1 + alpha; a1 = -2 * cosW; a2 = 1 - alpha;
  } else if (type === "peaking") {
    b0 = 1 + alpha * A; b1 = -2 * cosW; b2 = 1 - alpha * A;
    a0 = 1 + alpha / A; a1 = -2 * cosW; a2 = 1 - alpha / A;
  } else if (type === "lowshelf") {
    const sq = 2 * Math.sqrt(A) * alpha;
    b0 = A * ((A + 1) - (A - 1) * cosW + sq);
    b1 = 2 * A * ((A - 1) - (A + 1) * cosW);
    b2 = A * ((A + 1) - (A - 1) * cosW - sq);
    a0 = (A + 1) + (A - 1) * cosW + sq;
    a1 = -2 * ((A - 1) + (A + 1) * cosW);
    a2 = (A + 1) + (A - 1) * cosW - sq;
  } else if (type === "highshelf") {
    const sq = 2 * Math.sqrt(A) * alpha;
    b0 = A * ((A + 1) + (A - 1) * cosW + sq);
    b1 = -2 * A * ((A - 1) + (A + 1) * cosW);
    b2 = A * ((A + 1) + (A - 1) * cosW - sq);
    a0 = (A + 1) - (A - 1) * cosW + sq;
    a1 = 2 * ((A - 1) - (A + 1) * cosW);
    a2 = (A + 1) - (A - 1) * cosW - sq;
  } else {
    throw new RangeError("unknown biquad type " + type);
  }
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}
export class BiquadFilter {
  constructor(sampleRate = 44100, type = "lowpass", frequency = 1000, q = 0.7071, gainDb = 0) {
    this.sampleRate = sampleRate;
    this.type = type;
    this.frequency = frequency;
    this.q = q;
    this.gainDb = gainDb;
    this.x1 = 0; this.x2 = 0; this.y1 = 0; this.y2 = 0;
    this.updateCoefficients();
  }
  updateCoefficients() {
    this.coeffs = biquadCoefficients(this.type, this.sampleRate, this.frequency, this.q, this.gainDb);
  }
  setParams(params) {
    if (params.type) this.type = params.type;
    if (params.frequency !== undefined) this.frequency = clamp(params.frequency, 10, this.sampleRate * 0.49);
    if (params.q !== undefined) this.q = clamp(params.q, 0.05, 30);
    if (params.resonance !== undefined) this.q = 0.5 + clamp01(params.resonance) * 14;
    if (params.gainDb !== undefined) this.gainDb = clamp(params.gainDb, -24, 24);
    this.updateCoefficients();
  }
  process(x) {
    const c = this.coeffs;
    const y = c.b0 * x + c.b1 * this.x1 + c.b2 * this.x2 - c.a1 * this.y1 - c.a2 * this.y2;
    this.x2 = this.x1; this.x1 = x;
    this.y2 = this.y1; this.y1 = y;
    return y;
  }
  processBlock(buf) {
    const out = new Float32Array(buf.length);
    for (let i = 0; i < buf.length; i++) out[i] = this.process(buf[i]);
    return out;
  }
  reset() { this.x1 = 0; this.x2 = 0; this.y1 = 0; this.y2 = 0; }
  magnitudeAt(freq) {
    const w = TAU * freq / this.sampleRate;
    const c = this.coeffs;
    const cos1 = Math.cos(w); const sin1 = Math.sin(w);
    const cos2 = Math.cos(2 * w); const sin2 = Math.sin(2 * w);
    const numRe = c.b0 + c.b1 * cos1 + c.b2 * cos2;
    const numIm = -(c.b1 * sin1 + c.b2 * sin2);
    const denRe = 1 + c.a1 * cos1 + c.a2 * cos2;
    const denIm = -(c.a1 * sin1 + c.a2 * sin2);
    const num = Math.sqrt(numRe * numRe + numIm * numIm);
    const den = Math.sqrt(denRe * denRe + denIm * denIm);
    return den === 0 ? 0 : num / den;
  }
  phaseAt(freq) {
    const w = TAU * freq / this.sampleRate;
    const c = this.coeffs;
    const numRe = c.b0 + c.b1 * Math.cos(w) + c.b2 * Math.cos(2 * w);
    const numIm = -(c.b1 * Math.sin(w) + c.b2 * Math.sin(2 * w));
    const denRe = 1 + c.a1 * Math.cos(w) + c.a2 * Math.cos(2 * w);
    const denIm = -(c.a1 * Math.sin(w) + c.a2 * Math.sin(2 * w));
    return Math.atan2(numIm, numRe) - Math.atan2(denIm, denRe);
  }
}
export class StateVariableFilter {
  constructor(sampleRate = 44100, frequency = 1000, resonance = 0.5) {
    this.sampleRate = sampleRate;
    this.frequency = frequency;
    this.resonance = resonance;
    this.low = 0; this.band = 0; this.high = 0; this.notch = 0;
    this.updateCoefficients();
  }
  updateCoefficients() {
    const f = clamp(this.frequency, 10, this.sampleRate * 0.45);
    this.fCoeff = 2 * Math.sin(Math.PI * f / this.sampleRate);
    this.qCoeff = 1 - clamp01(this.resonance) * 0.95;
  }
  setParams(params) {
    if (params.frequency !== undefined) this.frequency = params.frequency;
    if (params.resonance !== undefined) this.resonance = params.resonance;
    this.updateCoefficients();
  }
  process(x, mode = "lowpass") {
    this.high = x - this.low - this.qCoeff * this.band;
    this.band += this.fCoeff * this.high;
    this.low += this.fCoeff * this.band;
    this.notch = this.high + this.low;
    if (mode === "highpass") return this.high;
    if (mode === "bandpass") return this.band;
    if (mode === "notch") return this.notch;
    if (mode === "peak") return this.low - this.high;
    return this.low;
  }
  reset() { this.low = 0; this.band = 0; this.high = 0; this.notch = 0; }
}
export class LadderFilter {
  constructor(sampleRate = 44100, frequency = 1000, resonance = 0.5, drive = 1) {
    this.sampleRate = sampleRate;
    this.frequency = frequency;
    this.resonance = resonance;
    this.drive = drive;
    this.stage = [0, 0, 0, 0];
    this.delay = [0, 0, 0, 0];
    this.updateCoefficients();
  }
  updateCoefficients() {
    const f = clamp(this.frequency, 10, this.sampleRate * 0.45);
    const w = TAU * f / this.sampleRate;
    this.g = 1 - Math.exp(-w);
    this.k = clamp01(this.resonance) * 4;
  }
  setParams(params) {
    if (params.frequency !== undefined) this.frequency = params.frequency;
    if (params.resonance !== undefined) this.resonance = params.resonance;
    if (params.drive !== undefined) this.drive = clamp(params.drive, 0.1, 8);
    this.updateCoefficients();
  }
  process(x) {
    const feedback = this.stage[3];
    let input = x * this.drive - this.k * feedback;
    input = Math.tanh(input);
    for (let i = 0; i < 4; i++) {
      const prev = i === 0 ? input : this.stage[i - 1];
      this.stage[i] += this.g * (Math.tanh(prev) - this.stage[i]);
    }
    const compensation = 1 + this.k * 0.35;
    return this.stage[3] * compensation;
  }
  processMode(x, mode = "lowpass24") {
    const y = this.process(x);
    if (mode === "lowpass24") return y;
    if (mode === "lowpass12") return this.stage[1] * (1 + this.k * 0.2);
    if (mode === "bandpass") return this.stage[1] - this.stage[3];
    if (mode === "highpass") return x - this.stage[0];
    throw new RangeError("unknown ladder mode " + mode);
  }
  reset() { this.stage = [0, 0, 0, 0]; this.delay = [0, 0, 0, 0]; }
}
export class OnePoleFilter {
  constructor(sampleRate = 44100, frequency = 1000, mode = "lowpass") {
    this.sampleRate = sampleRate;
    this.mode = mode;
    this.state = 0;
    this.setFrequency(frequency);
  }
  setFrequency(frequency) {
    this.frequency = clamp(frequency, 1, this.sampleRate * 0.49);
    this.alpha = 1 - Math.exp(-TAU * this.frequency / this.sampleRate);
  }
  process(x) {
    this.state += this.alpha * (x - this.state);
    return this.mode === "highpass" ? x - this.state : this.state;
  }
  reset() { this.state = 0; }
}
export class CombFilter {
  constructor(sampleRate = 44100, delayMs = 10, feedback = 0.5, damping = 0.3, feedforward = false) {
    this.sampleRate = sampleRate;
    this.buffer = new Float32Array(Math.max(1, Math.round(sampleRate * delayMs / 1000)));
    this.index = 0;
    this.feedback = clamp(feedback, -0.98, 0.98);
    this.damping = clamp01(damping);
    this.feedforward = feedforward;
    this.filterState = 0;
  }
  setDelayMs(delayMs) {
    const size = Math.max(1, Math.round(this.sampleRate * delayMs / 1000));
    if (size !== this.buffer.length) { this.buffer = new Float32Array(size); this.index = 0; }
  }
  process(x) {
    const delayed = this.buffer[this.index];
    this.filterState = delayed * (1 - this.damping) + this.filterState * this.damping;
    if (this.feedforward) {
      this.buffer[this.index] = x;
      this.index = (this.index + 1) % this.buffer.length;
      return x + this.feedback * this.filterState;
    }
    const y = x + this.feedback * this.filterState;
    this.buffer[this.index] = y;
    this.index = (this.index + 1) % this.buffer.length;
    return y;
  }
  reset() { this.buffer.fill(0); this.filterState = 0; this.index = 0; }
}
export class AllpassFilter {
  constructor(sampleRate = 44100, delayMs = 5, gain = 0.5) {
    this.sampleRate = sampleRate;
    this.buffer = new Float32Array(Math.max(1, Math.round(sampleRate * delayMs / 1000)));
    this.index = 0;
    this.gain = clamp(gain, -0.98, 0.98);
  }
  process(x) {
    const delayed = this.buffer[this.index];
    const y = -this.gain * x + delayed;
    this.buffer[this.index] = x + this.gain * y;
    this.index = (this.index + 1) % this.buffer.length;
    return y;
  }
  reset() { this.buffer.fill(0); this.index = 0; }
}
export function resonanceToQ(resonance) {
  return 0.5 + clamp01(resonance) * clamp01(resonance) * 18;
}
export function cutoffWithKeyTracking(baseHz, note, amount = 0.5, referenceNote = 60) {
  const semis = (note - referenceNote) * clamp01(amount);
  return baseHz * Math.pow(2, semis / 12);
}
export function cutoffWithEnvelope(baseHz, envLevel, amountOctaves = 3) {
  return baseHz * Math.pow(2, clamp01(envLevel) * amountOctaves);
}
