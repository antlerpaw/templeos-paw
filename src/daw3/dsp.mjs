import { clamp, clamp01, TAU, dbToGain } from "./util.mjs";
export class Biquad {
  constructor(sampleRate = 48000) {
    this.sampleRate = sampleRate;
    this.type = "lowpass";
    this.frequency = 12000;
    this.q = 0.7071;
    this.gainDb = 0;
    this.b0 = 1;
    this.b1 = 0;
    this.b2 = 0;
    this.a1 = 0;
    this.a2 = 0;
    this.x1 = 0;
    this.x2 = 0;
    this.y1 = 0;
    this.y2 = 0;
    this.updateCoefficients();
  }
  setSampleRate(sampleRate) {
    this.sampleRate = sampleRate;
    this.updateCoefficients();
  }
  set(type, frequency, q = 0.7071, gainDb = 0) {
    this.type = type;
    this.frequency = clamp(frequency, 10, this.sampleRate * 0.49);
    this.q = clamp(q, 0.1, 30);
    this.gainDb = clamp(gainDb, -36, 36);
    this.updateCoefficients();
    return this;
  }
  updateCoefficients() {
    const w0 = (TAU * this.frequency) / this.sampleRate;
    const cosW = Math.cos(w0);
    const sinW = Math.sin(w0);
    const alpha = sinW / (2 * this.q);
    const A = Math.pow(10, this.gainDb / 40);
    let b0 = 1;
    let b1 = 0;
    let b2 = 0;
    let a0 = 1;
    let a1 = 0;
    let a2 = 0;
    if (this.type === "lowpass") {
      b0 = (1 - cosW) / 2;
      b1 = 1 - cosW;
      b2 = (1 - cosW) / 2;
      a0 = 1 + alpha;
      a1 = -2 * cosW;
      a2 = 1 - alpha;
    } else if (this.type === "highpass") {
      b0 = (1 + cosW) / 2;
      b1 = -(1 + cosW);
      b2 = (1 + cosW) / 2;
      a0 = 1 + alpha;
      a1 = -2 * cosW;
      a2 = 1 - alpha;
    } else if (this.type === "bandpass") {
      b0 = alpha;
      b1 = 0;
      b2 = -alpha;
      a0 = 1 + alpha;
      a1 = -2 * cosW;
      a2 = 1 - alpha;
    } else if (this.type === "notch") {
      b0 = 1;
      b1 = -2 * cosW;
      b2 = 1;
      a0 = 1 + alpha;
      a1 = -2 * cosW;
      a2 = 1 - alpha;
    } else if (this.type === "peaking") {
      b0 = 1 + alpha * A;
      b1 = -2 * cosW;
      b2 = 1 - alpha * A;
      a0 = 1 + alpha / A;
      a1 = -2 * cosW;
      a2 = 1 - alpha / A;
    } else if (this.type === "lowshelf") {
      const s = 2 * Math.sqrt(A) * alpha;
      b0 = A * (A + 1 - (A - 1) * cosW + s);
      b1 = 2 * A * (A - 1 - (A + 1) * cosW);
      b2 = A * (A + 1 - (A - 1) * cosW - s);
      a0 = A + 1 + (A - 1) * cosW + s;
      a1 = -2 * (A - 1 + (A + 1) * cosW);
      a2 = A + 1 + (A - 1) * cosW - s;
    } else if (this.type === "highshelf") {
      const s = 2 * Math.sqrt(A) * alpha;
      b0 = A * (A + 1 + (A - 1) * cosW + s);
      b1 = -2 * A * (A - 1 + (A + 1) * cosW);
      b2 = A * (A + 1 + (A - 1) * cosW - s);
      a0 = A + 1 - (A - 1) * cosW + s;
      a1 = 2 * (A - 1 - (A + 1) * cosW);
      a2 = A + 1 - (A - 1) * cosW - s;
    } else if (this.type === "allpass") {
      b0 = 1 - alpha;
      b1 = -2 * cosW;
      b2 = 1 + alpha;
      a0 = 1 + alpha;
      a1 = -2 * cosW;
      a2 = 1 - alpha;
    } else {
      throw new Error(`unknown biquad type: ${this.type}`);
    }
    this.b0 = b0 / a0;
    this.b1 = b1 / a0;
    this.b2 = b2 / a0;
    this.a1 = a1 / a0;
    this.a2 = a2 / a0;
  }
  process(x) {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = x;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
  processBlock(input, output = new Float32Array(input.length)) {
    for (let i = 0; i < input.length; i++) output[i] = this.process(input[i]);
    return output;
  }
  reset() {
    this.x1 = 0;
    this.x2 = 0;
    this.y1 = 0;
    this.y2 = 0;
  }
  magnitudeAt(freq) {
    const w = (TAU * freq) / this.sampleRate;
    const cosW = Math.cos(w);
    const cos2W = Math.cos(2 * w);
    const sinW = Math.sin(w);
    const sin2W = Math.sin(2 * w);
    const numRe = this.b0 + this.b1 * cosW + this.b2 * cos2W;
    const numIm = -(this.b1 * sinW + this.b2 * sin2W);
    const denRe = 1 + this.a1 * cosW + this.a2 * cos2W;
    const denIm = -(this.a1 * sinW + this.a2 * sin2W);
    return Math.sqrt((numRe * numRe + numIm * numIm) / Math.max(1e-18, denRe * denRe + denIm * denIm));
  }
}
export class OnePole {
  constructor(sampleRate = 48000, cutoff = 8000, mode = "lowpass") {
    this.sampleRate = sampleRate;
    this.mode = mode;
    this.state = 0;
    this.setCutoff(cutoff);
  }
  setCutoff(cutoff) {
    this.cutoff = clamp(cutoff, 1, this.sampleRate * 0.49);
    this.coeff = 1 - Math.exp((-TAU * this.cutoff) / this.sampleRate);
  }
  process(x) {
    this.state += this.coeff * (x - this.state);
    return this.mode === "highpass" ? x - this.state : this.state;
  }
  reset() {
    this.state = 0;
  }
}
export class LadderFilter {
  constructor(sampleRate = 48000) {
    this.sampleRate = sampleRate;
    this.cutoff = 8000;
    this.resonance = 0;
    this.drive = 1;
    this.mode = "lowpass24";
    this.stage = [0, 0, 0, 0];
    this.delay = [0, 0, 0, 0];
    this.updateCoefficients();
  }
  set(cutoff, resonance = 0, mode = "lowpass24") {
    this.cutoff = clamp(cutoff, 20, this.sampleRate * 0.45);
    this.resonance = clamp01(resonance);
    this.mode = mode;
    this.updateCoefficients();
    return this;
  }
  updateCoefficients() {
    const fc = this.cutoff / this.sampleRate;
    this.g = 1 - Math.exp(-TAU * fc);
    this.k = 3.9 * this.resonance;
  }
  process(x) {
    const input = Math.tanh(x * this.drive) / Math.max(0.2, Math.tanh(this.drive));
    const feedback = this.stage[3];
    let v = input - this.k * feedback;
    for (let i = 0; i < 4; i++) {
      const prev = i === 0 ? v : this.stage[i - 1];
      const delta = (prev - this.stage[i]) * this.g;
      this.stage[i] += delta;
      this.stage[i] = Math.tanh(this.stage[i] * 1.2) / 1.2;
      v = this.stage[i];
    }
    if (this.mode === "lowpass24") return this.stage[3];
    if (this.mode === "lowpass12") return this.stage[1];
    if (this.mode === "bandpass12") return this.stage[1] - this.stage[3];
    if (this.mode === "highpass24") return input - this.stage[3];
    if (this.mode === "notch") return input - this.stage[1] + this.stage[3];
    throw new Error(`unknown ladder mode: ${this.mode}`);
  }
  processBlock(input, output = new Float32Array(input.length)) {
    for (let i = 0; i < input.length; i++) output[i] = this.process(input[i]);
    return output;
  }
  reset() {
    this.stage = [0, 0, 0, 0];
    this.delay = [0, 0, 0, 0];
  }
}
export class StateVariableFilter {
  constructor(sampleRate = 48000) {
    this.sampleRate = sampleRate;
    this.low = 0;
    this.band = 0;
    this.set(8000, 0.5);
  }
  set(cutoff, resonance = 0.5) {
    this.cutoff = clamp(cutoff, 20, this.sampleRate * 0.45);
    this.resonance = clamp01(resonance);
    this.f = 2 * Math.sin((Math.PI * this.cutoff) / this.sampleRate);
    this.q = 1 - this.resonance * 0.95;
    return this;
  }
  process(x, mode = "lowpass") {
    const high = x - this.low - this.q * this.band;
    this.band += this.f * high;
    this.low += this.f * this.band;
    if (mode === "lowpass") return this.low;
    if (mode === "highpass") return high;
    if (mode === "bandpass") return this.band;
    if (mode === "notch") return high + this.low;
    throw new Error(`unknown svf mode: ${mode}`);
  }
  reset() {
    this.low = 0;
    this.band = 0;
  }
}
export class DcBlocker {
  constructor(sampleRate = 48000, cutoff = 12) {
    this.r = 1 - (TAU * cutoff) / sampleRate;
    this.x1 = 0;
    this.y1 = 0;
  }
  process(x) {
    const y = x - this.x1 + this.r * this.y1;
    this.x1 = x;
    this.y1 = y;
    return y;
  }
  reset() {
    this.x1 = 0;
    this.y1 = 0;
  }
}
export class Smoother {
  constructor(initial = 0, timeMs = 10, sampleRate = 48000) {
    this.value = initial;
    this.target = initial;
    this.setTime(timeMs, sampleRate);
  }
  setTime(timeMs, sampleRate) {
    const samples = Math.max(1, (timeMs / 1000) * sampleRate);
    this.coeff = 1 - Math.exp(-1 / samples);
  }
  setTarget(v) {
    this.target = v;
  }
  snap(v) {
    this.value = v;
    this.target = v;
  }
  next() {
    this.value += this.coeff * (this.target - this.value);
    return this.value;
  }
}
export class DelayLine {
  constructor(maxSamples) {
    this.buffer = new Float32Array(Math.max(1, Math.ceil(maxSamples)));
    this.writeIndex = 0;
  }
  write(x) {
    this.buffer[this.writeIndex] = x;
    this.writeIndex = (this.writeIndex + 1) % this.buffer.length;
  }
  read(delaySamples) {
    const d = clamp(delaySamples, 0, this.buffer.length - 1);
    const pos = this.writeIndex - 1 - d;
    const idx0 = ((Math.floor(pos) % this.buffer.length) + this.buffer.length) % this.buffer.length;
    const idx1 = (idx0 + 1) % this.buffer.length;
    const frac = pos - Math.floor(pos);
    return this.buffer[idx0] * (1 - frac) + this.buffer[idx1] * frac;
  }
  tapWriteRead(x, delaySamples) {
    const y = this.read(delaySamples);
    this.write(x);
    return y;
  }
  clear() {
    this.buffer.fill(0);
    this.writeIndex = 0;
  }
}
export class Compressor {
  constructor(sampleRate = 48000) {
    this.sampleRate = sampleRate;
    this.thresholdDb = -18;
    this.ratio = 4;
    this.attackMs = 5;
    this.releaseMs = 120;
    this.makeupDb = 0;
    this.kneeDb = 6;
    this.envelope = 0;
    this.gainReductionDb = 0;
    this.updateCoefficients();
  }
  set(opts = {}) {
    Object.assign(this, opts);
    this.updateCoefficients();
    return this;
  }
  updateCoefficients() {
    this.attackCoeff = Math.exp(-1 / Math.max(1, (this.attackMs / 1000) * this.sampleRate));
    this.releaseCoeff = Math.exp(-1 / Math.max(1, (this.releaseMs / 1000) * this.sampleRate));
  }
  process(x) {
    const level = Math.abs(x);
    const coeff = level > this.envelope ? this.attackCoeff : this.releaseCoeff;
    this.envelope = coeff * this.envelope + (1 - coeff) * level;
    const levelDb = 20 * Math.log10(Math.max(1e-9, this.envelope));
    const over = levelDb - this.thresholdDb;
    let reduction = 0;
    if (over > this.kneeDb / 2) reduction = over - over / this.ratio;
    else if (over > -this.kneeDb / 2) {
      const t = over + this.kneeDb / 2;
      reduction = ((1 - 1 / this.ratio) * t * t) / (2 * this.kneeDb);
    }
    this.gainReductionDb = -reduction;
    return x * dbToGain(this.makeupDb - reduction);
  }
  reset() {
    this.envelope = 0;
    this.gainReductionDb = 0;
  }
}
export function applyFilterStereo(left, right, makeFilter) {
  const fl = makeFilter();
  const fr = makeFilter();
  const outL = new Float32Array(left.length);
  const outR = new Float32Array(right.length);
  for (let i = 0; i < left.length; i++) outL[i] = fl.process(left[i]);
  for (let i = 0; i < right.length; i++) outR[i] = fr.process(right[i]);
  return { left: outL, right: outR };
}
export function createVoiceFilter(kind, sampleRate, cutoff, resonance) {
  if (kind === "ladder" || kind === "ladder24") {
    const f = new LadderFilter(sampleRate);
    f.set(cutoff, resonance, "lowpass24");
    return f;
  }
  if (kind === "ladder12") {
    const f = new LadderFilter(sampleRate);
    f.set(cutoff, resonance, "lowpass12");
    return f;
  }
  if (kind === "svf") {
    const f = new StateVariableFilter(sampleRate);
    f.set(cutoff, resonance);
    const orig = f.process.bind(f);
    f.process = (x) => orig(x, "lowpass");
    return f;
  }
  const types = ["lowpass", "highpass", "bandpass", "notch", "peaking"];
  const type = types.includes(kind) ? kind : "lowpass";
  const f = new Biquad(sampleRate);
  f.set(type, cutoff, 0.5 + resonance * 12);
  return f;
}
export function updateVoiceFilter(filter, kind, cutoff, resonance) {
  if (filter instanceof LadderFilter) filter.set(cutoff, resonance, filter.mode);
  else if (filter instanceof StateVariableFilter) filter.set(cutoff, resonance);
  else if (filter instanceof Biquad) filter.set(filter.type, cutoff, 0.5 + resonance * 12);
  return filter;
}
