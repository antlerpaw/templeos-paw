export const TAU = Math.PI * 2;
export const EPS = 1e-12;
export function clamp(v, lo, hi) {
  if (!Number.isFinite(v)) throw new TypeError("clamp: non-finite value");
  return v < lo ? lo : v > hi ? hi : v;
}
export function clamp01(v) {
  return clamp(v, 0, 1);
}
export function dbToLin(db) {
  return Math.pow(10, db / 20);
}
export function linToDb(lin, floorDb = -120) {
  if (!(lin > 0)) return floorDb;
  const db = 20 * Math.log10(lin);
  return db < floorDb ? floorDb : db;
}
export function powerToDb(p, floorDb = -120) {
  if (!(p > 0)) return floorDb;
  const db = 10 * Math.log10(p);
  return db < floorDb ? floorDb : db;
}
export function dbToPower(db) {
  return Math.pow(10, db / 10);
}
export function assertSampleRate(sr) {
  if (!Number.isFinite(sr) || sr < 1000 || sr > 768000) {
    throw new RangeError(`invalid sampleRate ${sr}`);
  }
  return sr;
}
export function assertFinite(v, name) {
  if (!Number.isFinite(v)) throw new TypeError(`${name} must be finite`);
  return v;
}
export function isPowerOfTwo(n) {
  return Number.isInteger(n) && n > 0 && (n & (n - 1)) === 0;
}
export function nextPowerOfTwo(n) {
  if (!(n > 0)) throw new RangeError("nextPowerOfTwo: n>0");
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}
export function prevPowerOfTwo(n) {
  if (!(n > 0)) throw new RangeError("prevPowerOfTwo: n>0");
  let p = 1;
  while (p * 2 <= n) p <<= 1;
  return p;
}
export function msToSamples(ms, sampleRate) {
  assertSampleRate(sampleRate);
  return Math.max(0, Math.round((ms / 1000) * sampleRate));
}
export function samplesToMs(samples, sampleRate) {
  assertSampleRate(sampleRate);
  return (samples / sampleRate) * 1000;
}
export function timeConstantCoeff(timeMs, sampleRate) {
  assertSampleRate(sampleRate);
  if (!(timeMs > 0)) return 0;
  const tau = (timeMs / 1000) * sampleRate;
  return Math.exp(-1 / tau);
}
export function onePoleCoeff(freqHz, sampleRate) {
  assertSampleRate(sampleRate);
  const f = clamp(freqHz, 0.1, sampleRate / 2 - 1);
  return Math.exp((-TAU * f) / sampleRate);
}
export function midiToFreq(note, a4 = 440) {
  return a4 * Math.pow(2, (note - 69) / 12);
}
export function freqToMidi(freq, a4 = 440) {
  if (!(freq > 0)) throw new RangeError("freq>0");
  return 69 + 12 * Math.log2(freq / a4);
}
export function centsBetween(f1, f2) {
  return 1200 * Math.log2(f2 / f1);
}
export function ensureFloat32(input) {
  if (input instanceof Float32Array) return input;
  if (input instanceof Float64Array) return Float32Array.from(input);
  if (Array.isArray(input) || ArrayBuffer.isView(input)) {
    return Float32Array.from(input);
  }
  throw new TypeError("expected Float32Array or array-like");
}
export function copyBuffer(input) {
  return Float32Array.from(ensureFloat32(input));
}
export function makeBuffer(length, fill = 0) {
  if (!Number.isInteger(length) || length < 0) {
    throw new RangeError("invalid buffer length");
  }
  const out = new Float32Array(length);
  if (fill !== 0) out.fill(fill);
  return out;
}
export function peakOf(input) {
  const x = ensureFloat32(input);
  let peak = 0;
  for (let i = 0; i < x.length; i++) {
    const a = Math.abs(x[i]);
    if (a > peak) peak = a;
  }
  return peak;
}
export function peakDbOf(input) {
  return linToDb(peakOf(input));
}
export function rmsOf(input) {
  const x = ensureFloat32(input);
  if (x.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < x.length; i++) sum += x[i] * x[i];
  return Math.sqrt(sum / x.length);
}
export function rmsDbOf(input) {
  return linToDb(rmsOf(input));
}
export function meanOf(input) {
  const x = ensureFloat32(input);
  if (x.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < x.length; i++) sum += x[i];
  return sum / x.length;
}
export function dcOffsetOf(input) {
  return meanOf(input);
}
export function crestFactorDb(input) {
  const peak = peakOf(input);
  const rms = rmsOf(input);
  if (rms <= 0) return 0;
  return linToDb(peak / rms);
}
export function applyGain(input, gainLin, out = null) {
  const x = ensureFloat32(input);
  const y = out ?? new Float32Array(x.length);
  if (y.length !== x.length) throw new RangeError("output length mismatch");
  for (let i = 0; i < x.length; i++) y[i] = x[i] * gainLin;
  return y;
}
export function applyGainDb(input, gainDb, out = null) {
  return applyGain(input, dbToLin(gainDb), out);
}
export function mixBuffers(a, b, gainA = 1, gainB = 1) {
  const x = ensureFloat32(a);
  const y = ensureFloat32(b);
  if (x.length !== y.length) throw new RangeError("mix length mismatch");
  const out = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) out[i] = x[i] * gainA + y[i] * gainB;
  return out;
}
export function addInPlace(target, source, gain = 1) {
  const x = ensureFloat32(source);
  if (target.length !== x.length) throw new RangeError("add length mismatch");
  for (let i = 0; i < x.length; i++) target[i] += x[i] * gain;
  return target;
}
export function normalizePeak(input, targetDb = -0.3) {
  const x = ensureFloat32(input);
  const peak = peakOf(x);
  if (peak <= 0) return copyBuffer(x);
  const gain = dbToLin(targetDb) / peak;
  return applyGain(x, gain);
}
export function fadeIn(input, fadeSamples, curve = "raisedCosine") {
  const x = copyBuffer(input);
  const n = Math.min(x.length, Math.max(0, Math.floor(fadeSamples)));
  for (let i = 0; i < n; i++) {
    const t = n <= 1 ? 1 : i / (n - 1);
    x[i] *= fadeCurve(t, curve);
  }
  return x;
}
export function fadeOut(input, fadeSamples, curve = "raisedCosine") {
  const x = copyBuffer(input);
  const n = Math.min(x.length, Math.max(0, Math.floor(fadeSamples)));
  const start = x.length - n;
  for (let i = 0; i < n; i++) {
    const t = n <= 1 ? 0 : 1 - i / (n - 1);
    x[start + i] *= fadeCurve(t, curve);
  }
  return x;
}
export function fadeCurve(t, curve = "raisedCosine") {
  const u = clamp01(t);
  switch (curve) {
    case "linear":
      return u;
    case "raisedCosine":
      return 0.5 - 0.5 * Math.cos(Math.PI * u);
    case "equalPower":
      return Math.sin((u * Math.PI) / 2);
    case "smoothstep":
      return u * u * (3 - 2 * u);
    case "exponential":
      return u * u;
    default:
      throw new RangeError(`unknown fade curve ${curve}`);
  }
}
export function crossfade(a, b, curve = "equalPower") {
  const x = ensureFloat32(a);
  const y = ensureFloat32(b);
  const n = Math.min(x.length, y.length);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = n <= 1 ? 0.5 : i / (n - 1);
    const gB = fadeCurve(t, curve);
    const gA = curve === "equalPower" ? Math.cos((t * Math.PI) / 2) : 1 - gB;
    out[i] = x[i] * gA + y[i] * gB;
  }
  return out;
}
export function deinterleave(interleaved, channels) {
  const x = ensureFloat32(interleaved);
  if (!Number.isInteger(channels) || channels < 1) {
    throw new RangeError("channels>=1");
  }
  if (x.length % channels !== 0) throw new RangeError("not divisible");
  const frames = x.length / channels;
  const out = [];
  for (let c = 0; c < channels; c++) out.push(new Float32Array(frames));
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < channels; c++) out[c][i] = x[i * channels + c];
  }
  return out;
}
export function interleave(channelData) {
  if (!Array.isArray(channelData) || channelData.length === 0) {
    throw new TypeError("channelData required");
  }
  const chans = channelData.map(ensureFloat32);
  const frames = chans[0].length;
  for (const ch of chans) {
    if (ch.length !== frames) throw new RangeError("channel length mismatch");
  }
  const out = new Float32Array(frames * chans.length);
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < chans.length; c++) out[i * chans.length + c] = chans[c][i];
  }
  return out;
}
export function validateChannels(channelData) {
  if (!Array.isArray(channelData) || channelData.length === 0) {
    throw new TypeError("expected non-empty channel array");
  }
  const chans = channelData.map(ensureFloat32);
  const frames = chans[0].length;
  for (const ch of chans) {
    if (ch.length !== frames) throw new RangeError("channel length mismatch");
  }
  return chans;
}
export function mapChannels(channelData, fn) {
  const chans = validateChannels(channelData);
  return chans.map((ch, i) => fn(ch, i));
}
export function silence(frames, channels = 1) {
  const out = [];
  for (let c = 0; c < channels; c++) out.push(new Float32Array(frames));
  return out;
}
export function sineWave(freq, sampleRate, frames, amplitude = 1, phase = 0) {
  assertSampleRate(sampleRate);
  const out = new Float32Array(frames);
  const inc = (TAU * freq) / sampleRate;
  for (let i = 0; i < frames; i++) out[i] = amplitude * Math.sin(phase + inc * i);
  return out;
}
export function seededRandom(seed = 123456789) {
  let state = seed >>> 0;
  if (state === 0) state = 0x9e3779b9;
  return function next() {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state / 4294967296;
  };
}
export function whiteNoise(frames, amplitude = 1, seed = 42) {
  const rnd = seededRandom(seed);
  const out = new Float32Array(frames);
  for (let i = 0; i < frames; i++) out[i] = (rnd() * 2 - 1) * amplitude;
  return out;
}
export function pinkNoise(frames, amplitude = 1, seed = 42) {
  const rnd = seededRandom(seed);
  const out = new Float32Array(frames);
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  for (let i = 0; i < frames; i++) {
    const white = rnd() * 2 - 1;
    b0 = 0.99765 * b0 + white * 0.099046;
    b1 = 0.963 * b1 + white * 0.2965164;
    b2 = 0.57 * b2 + white * 1.0526913;
    out[i] = amplitude * (b0 + b1 + b2 + white * 0.1848) * 0.25;
  }
  return out;
}
export function zeroCrossingRate(input) {
  const x = ensureFloat32(input);
  if (x.length < 2) return 0;
  let count = 0;
  for (let i = 1; i < x.length; i++) {
    if ((x[i - 1] >= 0 && x[i] < 0) || (x[i - 1] < 0 && x[i] >= 0)) count++;
  }
  return count / (x.length - 1);
}
export function countClipped(input, threshold = 0.999) {
  const x = ensureFloat32(input);
  let count = 0;
  for (let i = 0; i < x.length; i++) if (Math.abs(x[i]) >= threshold) count++;
  return count;
}
export function softClipSample(x, drive = 1) {
  return Math.tanh(x * drive) / Math.tanh(drive || 1);
}
export function hardClipSample(x, ceiling = 1) {
  return clamp(x, -ceiling, ceiling);
}
export function lerp(a, b, t) {
  return a + (b - a) * t;
}
export function smoothParameter(current, target, coeff) {
  return target + coeff * (current - target);
}
export class ParameterSmoother {
  constructor(initial = 0, timeMs = 20, sampleRate = 48000) {
    this.value = initial;
    this.target = initial;
    this.coeff = timeConstantCoeff(timeMs, sampleRate);
  }
  setTarget(v) {
    this.target = v;
  }
  setImmediate(v) {
    this.value = v;
    this.target = v;
  }
  next() {
    this.value = this.target + this.coeff * (this.value - this.target);
    if (Math.abs(this.value - this.target) < 1e-9) this.value = this.target;
    return this.value;
  }
  processBlock(length) {
    const out = new Float32Array(length);
    for (let i = 0; i < length; i++) out[i] = this.next();
    return out;
  }
}
