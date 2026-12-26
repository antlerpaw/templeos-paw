import { besselI0 } from "./fft.mjs";
import { sinc } from "./loudness.mjs";
import { assertSampleRate, clamp } from "./util.mjs";

export function kaiserWindow(x, beta = 8.6) {
  if (Math.abs(x) >= 1) return 0;
  const arg = beta * Math.sqrt(1 - x * x);
  return besselI0(arg) / besselI0(beta);
}

export function blackmanWindow(x) {
  if (Math.abs(x) >= 1) return 0;
  const phase = Math.PI * (x + 1);
  return 0.42 - 0.5 * Math.cos(phase) + 0.08 * Math.cos(2 * phase);
}

export function windowFunction(name, x, beta = 8.6) {
  switch (name) {
    case "kaiser":
      return kaiserWindow(x, beta);
    case "blackman":
      return blackmanWindow(x);
    case "hann":
      return Math.abs(x) >= 1 ? 0 : 0.5 + 0.5 * Math.cos(Math.PI * x);
    case "rectangular":
      return Math.abs(x) < 1 ? 1 : 0;
    default:
      throw new RangeError(`unknown resampler window ${name}`);
  }
}

export class SincResampler {
  constructor(options = {}) {
    this.inputRate = assertSampleRate(options.inputRate ?? 48000);
    this.outputRate = assertSampleRate(options.outputRate ?? 44100);
    this.taps = options.taps ?? 64;
    this.window = options.window ?? "kaiser";
    this.beta = options.beta ?? 8.6;
    this.cutoff = clamp(options.cutoff ?? 0.95, 0.5, 1);
    if (this.taps < 8 || this.taps % 2 !== 0) throw new RangeError("taps even >=8");
  }
  ratio() {
    return this.outputRate / this.inputRate;
  }
  outputLength(inputLength) {
    return Math.max(0, Math.round(inputLength * this.ratio()));
  }
  kernel(distance, scale) {
    const half = this.taps / 2;
    if (Math.abs(distance) >= half) return 0;
    const windowed = windowFunction(this.window, distance / half, this.beta);
    return sinc(distance * scale) * scale * windowed;
  }
  process(input) {
    const ratio = this.ratio();
    if (ratio === 1) return Float32Array.from(input);
    const outLength = this.outputLength(input.length);
    const out = new Float32Array(outLength);
    const scale = Math.min(1, ratio) * this.cutoff;
    const half = this.taps / 2;
    for (let i = 0; i < outLength; i++) {
      const position = i / ratio;
      const center = Math.floor(position);
      let sum = 0;
      for (let k = center - half + 1; k <= center + half; k++) {
        if (k < 0 || k >= input.length) continue;
        sum += input[k] * this.kernel(position - k, scale);
      }
      out[i] = sum;
    }
    return out;
  }
  processChannels(channelData) {
    return channelData.map((ch) => this.process(ch));
  }
}

export function resampleSinc(input, inputRate, outputRate, options = {}) {
  return new SincResampler({ inputRate, outputRate, ...options }).process(input);
}

export function resampleChannelsSinc(channelData, inputRate, outputRate, options = {}) {
  return new SincResampler({ inputRate, outputRate, ...options }).processChannels(channelData);
}

export function resampleLinear(input, inputRate, outputRate) {
  assertSampleRate(inputRate);
  assertSampleRate(outputRate);
  const ratio = outputRate / inputRate;
  const outLength = Math.max(0, Math.round(input.length * ratio));
  const out = new Float32Array(outLength);
  for (let i = 0; i < outLength; i++) {
    const position = i / ratio;
    const index = Math.floor(position);
    const frac = position - index;
    const a = index < input.length ? input[index] : 0;
    const b = index + 1 < input.length ? input[index + 1] : a;
    out[i] = a * (1 - frac) + b * frac;
  }
  return out;
}

export function cubicInterpolate(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

export function resampleCubic(input, inputRate, outputRate) {
  assertSampleRate(inputRate);
  assertSampleRate(outputRate);
  const ratio = outputRate / inputRate;
  const outLength = Math.max(0, Math.round(input.length * ratio));
  const out = new Float32Array(outLength);
  const at = (index) => {
    if (index < 0) return input[0] ?? 0;
    if (index >= input.length) return input[input.length - 1] ?? 0;
    return input[index];
  };
  for (let i = 0; i < outLength; i++) {
    const position = i / ratio;
    const index = Math.floor(position);
    const frac = position - index;
    out[i] = cubicInterpolate(at(index - 1), at(index), at(index + 1), at(index + 2), frac);
  }
  return out;
}

export function upsampleByFactor(input, factor, options = {}) {
  if (!Number.isInteger(factor) || factor < 1) throw new RangeError("factor integer>=1");
  return resampleSinc(input, 48000, 48000 * factor, options);
}

export function downsampleByFactor(input, factor, options = {}) {
  if (!Number.isInteger(factor) || factor < 1) throw new RangeError("factor integer>=1");
  return resampleSinc(input, 48000 * factor, 48000, options);
}

export function designFirLowpass(sampleRate, cutoffHz, taps = 127, window = "kaiser", beta = 8.6) {
  assertSampleRate(sampleRate);
  if (taps % 2 === 0) throw new RangeError("FIR taps should be odd");
  const normalized = cutoffHz / sampleRate;
  const half = (taps - 1) / 2;
  const coeffs = new Float64Array(taps);
  let sum = 0;
  for (let i = 0; i < taps; i++) {
    const distance = i - half;
    const ideal = 2 * normalized * sinc(2 * normalized * distance);
    const win = windowFunction(window, half === 0 ? 0 : distance / half, beta);
    coeffs[i] = ideal * win;
    sum += coeffs[i];
  }
  for (let i = 0; i < taps; i++) coeffs[i] /= sum;
  return coeffs;
}

export function applyFir(input, coeffs) {
  const out = new Float32Array(input.length);
  const half = Math.floor(coeffs.length / 2);
  for (let i = 0; i < input.length; i++) {
    let sum = 0;
    for (let k = 0; k < coeffs.length; k++) {
      const index = i + k - half;
      if (index >= 0 && index < input.length) sum += input[index] * coeffs[k];
    }
    out[i] = sum;
  }
  return out;
}

export class FirFilter {
  constructor(coeffs) {
    this.coeffs = Float64Array.from(coeffs);
    this.history = new Float64Array(coeffs.length);
    this.index = 0;
  }
  reset() {
    this.history.fill(0);
    this.index = 0;
  }
  processSample(x) {
    this.history[this.index] = x;
    let sum = 0;
    const n = this.coeffs.length;
    for (let k = 0; k < n; k++) {
      const historyIndex = (this.index - k + n * 2) % n;
      sum += this.coeffs[k] * this.history[historyIndex];
    }
    this.index = (this.index + 1) % n;
    return sum;
  }
  process(input) {
    const out = new Float32Array(input.length);
    for (let i = 0; i < input.length; i++) out[i] = this.processSample(input[i]);
    return out;
  }
  groupDelaySamples() {
    return (this.coeffs.length - 1) / 2;
  }
}

export function convertSampleRate(channelData, inputRate, outputRate, quality = "sinc") {
  if (inputRate === outputRate) return channelData.map((ch) => Float32Array.from(ch));
  if (quality === "linear") {
    return channelData.map((ch) => resampleLinear(ch, inputRate, outputRate));
  }
  if (quality === "cubic") {
    return channelData.map((ch) => resampleCubic(ch, inputRate, outputRate));
  }
  if (quality === "sinc") {
    return resampleChannelsSinc(channelData, inputRate, outputRate);
  }
  throw new RangeError(`unknown resample quality ${quality}`);
}
