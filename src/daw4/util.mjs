export const TAU = Math.PI * 2;
export function clamp(value, min, max) {
  if (!Number.isFinite(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}
export function clamp01(value) {
  return clamp(value, 0, 1);
}
export function lerp(a, b, t) {
  return a + (b - a) * t;
}
export function inverseLerp(a, b, value) {
  if (a === b) return 0;
  return clamp01((value - a) / (b - a));
}
export function mapRange(value, inMin, inMax, outMin, outMax) {
  const t = inverseLerp(inMin, inMax, value);
  return lerp(outMin, outMax, t);
}
export function mapExponential(value, inMin, inMax, outMin, outMax) {
  const t = inverseLerp(inMin, inMax, value);
  const ratio = outMax / outMin;
  return outMin * Math.pow(ratio, t);
}
export function dbToGain(db) {
  return Math.pow(10, db / 20);
}
export function gainToDb(gain) {
  if (gain <= 0) return -Infinity;
  return 20 * Math.log10(gain);
}
export function dbToPower(db) {
  return Math.pow(10, db / 10);
}
export function powerToDb(power) {
  if (power <= 0) return -Infinity;
  return 10 * Math.log10(power);
}
export function midiToFreq(note) {
  return 440 * Math.pow(2, (note - 69) / 12);
}
export function freqToMidi(freq) {
  if (freq <= 0) return -Infinity;
  return 69 + 12 * Math.log2(freq / 440);
}
export function centsBetween(freqA, freqB) {
  return 1200 * Math.log2(freqB / freqA);
}
export function assertSampleRate(sampleRate) {
  if (!Number.isFinite(sampleRate) || sampleRate < 8000 || sampleRate > 384000) {
    throw new RangeError(`invalid sample rate: ${sampleRate}`);
  }
  return sampleRate;
}
export function assertBuffer(buffer, name = 'buffer') {
  if (!(buffer instanceof Float32Array) && !(buffer instanceof Float64Array)) {
    throw new TypeError(`${name} must be a Float32Array or Float64Array`);
  }
  return buffer;
}
export function ensureOutput(input, output) {
  assertBuffer(input, 'input');
  if (output === undefined) return new Float32Array(input.length);
  assertBuffer(output, 'output');
  if (output.length < input.length) {
    throw new RangeError('output buffer is shorter than input buffer');
  }
  return output;
}
export function copyBuffer(input, output) {
  const out = ensureOutput(input, output);
  for (let i = 0; i < input.length; i++) out[i] = input[i];
  return out;
}
export function mixBuffers(a, b, mix, output) {
  const out = ensureOutput(a, output);
  const t = clamp01(mix);
  const dry = 1 - t;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) out[i] = a[i] * dry + b[i] * t;
  for (let i = n; i < a.length; i++) out[i] = a[i] * dry;
  return out;
}
export function addBuffers(a, b, gainB = 1, output) {
  const out = ensureOutput(a, output);
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) out[i] = a[i] + b[i] * gainB;
  for (let i = n; i < a.length; i++) out[i] = a[i];
  return out;
}
export function applyGain(buffer, gain, output) {
  const out = ensureOutput(buffer, output);
  for (let i = 0; i < buffer.length; i++) out[i] = buffer[i] * gain;
  return out;
}
export function applyGainDb(buffer, db, output) {
  return applyGain(buffer, dbToGain(db), output);
}
export function peakLevel(buffer) {
  let peak = 0;
  for (let i = 0; i < buffer.length; i++) {
    const a = Math.abs(buffer[i]);
    if (a > peak) peak = a;
  }
  return peak;
}
export function rmsLevel(buffer) {
  if (buffer.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < buffer.length; i++) sum += buffer[i] * buffer[i];
  return Math.sqrt(sum / buffer.length);
}
export function meanLevel(buffer) {
  if (buffer.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < buffer.length; i++) sum += buffer[i];
  return sum / buffer.length;
}
export function crestFactorDb(buffer) {
  const rms = rmsLevel(buffer);
  if (rms === 0) return 0;
  return gainToDb(peakLevel(buffer) / rms);
}
export function zeroCrossingRate(buffer) {
  if (buffer.length < 2) return 0;
  let crossings = 0;
  for (let i = 1; i < buffer.length; i++) {
    if ((buffer[i - 1] < 0 && buffer[i] >= 0) || (buffer[i - 1] >= 0 && buffer[i] < 0)) crossings++;
  }
  return crossings / (buffer.length - 1);
}
export function normalizeBuffer(buffer, targetPeak = 0.99, output) {
  const out = ensureOutput(buffer, output);
  const peak = peakLevel(buffer);
  if (peak === 0) {
    out.fill(0, 0, buffer.length);
    return out;
  }
  const gain = targetPeak / peak;
  for (let i = 0; i < buffer.length; i++) out[i] = buffer[i] * gain;
  return out;
}
export function removeDcOffset(buffer, output) {
  const out = ensureOutput(buffer, output);
  const mean = meanLevel(buffer);
  for (let i = 0; i < buffer.length; i++) out[i] = buffer[i] - mean;
  return out;
}
export function softClipSample(x, threshold = 1) {
  const t = Math.max(threshold, 1e-6);
  const v = x / t;
  if (v > 1) return t;
  if (v < -1) return -t;
  return t * (v - (v * v * v) / 3) * 1.5;
}
export function fadeIn(buffer, samples, output) {
  const out = copyBuffer(buffer, output);
  const n = Math.min(Math.max(0, Math.floor(samples)), buffer.length);
  for (let i = 0; i < n; i++) out[i] *= i / Math.max(1, n);
  return out;
}
export function fadeOut(buffer, samples, output) {
  const out = copyBuffer(buffer, output);
  const n = Math.min(Math.max(0, Math.floor(samples)), buffer.length);
  const start = buffer.length - n;
  for (let i = 0; i < n; i++) out[start + i] *= 1 - i / Math.max(1, n);
  return out;
}
export function crossfade(a, b, output) {
  const n = Math.min(a.length, b.length);
  const out = output ?? new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = n <= 1 ? 0 : i / (n - 1);
    const angle = t * Math.PI * 0.5;
    out[i] = a[i] * Math.cos(angle) + b[i] * Math.sin(angle);
  }
  return out;
}
export class SeededRandom {
  constructor(seed = 1) {
    this.state = (seed >>> 0) || 1;
  }
  nextUint() {
    let x = this.state;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.state = x >>> 0;
    return this.state;
  }
  next() {
    return this.nextUint() / 4294967296;
  }
  range(min, max) {
    return min + this.next() * (max - min);
  }
  int(min, max) {
    return Math.floor(this.range(min, max + 1));
  }
  pick(array) {
    if (array.length === 0) return undefined;
    return array[Math.floor(this.next() * array.length)];
  }
  gaussian() {
    let u = 0;
    let v = 0;
    while (u === 0) u = this.next();
    while (v === 0) v = this.next();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(TAU * v);
  }
  shuffle(array) {
    const out = [...array];
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      const tmp = out[i];
      out[i] = out[j];
      out[j] = tmp;
    }
    return out;
  }
  reseed(seed) {
    this.state = (seed >>> 0) || 1;
  }
}
export class OnePoleSmoother {
  constructor(sampleRate = 48000, timeMs = 10, initial = 0) {
    this.sampleRate = assertSampleRate(sampleRate);
    this.value = initial;
    this.target = initial;
    this.setTime(timeMs);
  }
  setTime(timeMs) {
    this.timeMs = Math.max(0.01, timeMs);
    const samples = (this.timeMs / 1000) * this.sampleRate;
    this.coefficient = Math.exp(-1 / Math.max(1, samples));
    return this;
  }
  setTarget(target) {
    this.target = target;
    return this;
  }
  snap(value) {
    this.value = value;
    this.target = value;
    return this;
  }
  next() {
    this.value = this.target + (this.value - this.target) * this.coefficient;
    return this.value;
  }
  processBuffer(input, output) {
    const out = ensureOutput(input, output);
    for (let i = 0; i < input.length; i++) out[i] = input[i] * this.next();
    return out;
  }
}
export class DcBlocker {
  constructor(sampleRate = 48000, cutoffHz = 10) {
    this.sampleRate = assertSampleRate(sampleRate);
    this.xPrev = 0;
    this.yPrev = 0;
    this.setCutoff(cutoffHz);
  }
  setCutoff(cutoffHz) {
    this.cutoffHz = clamp(cutoffHz, 1, 1000);
    this.r = Math.exp((-TAU * this.cutoffHz) / this.sampleRate);
    return this;
  }
  reset() {
    this.xPrev = 0;
    this.yPrev = 0;
  }
  processSample(x) {
    const y = x - this.xPrev + this.r * this.yPrev;
    this.xPrev = x;
    this.yPrev = y;
    return y;
  }
  process(input, output) {
    const out = ensureOutput(input, output);
    for (let i = 0; i < input.length; i++) out[i] = this.processSample(input[i]);
    return out;
  }
}
export class DelayLine {
  constructor(maxSamples) {
    this.size = Math.max(2, Math.ceil(maxSamples) + 2);
    this.buffer = new Float32Array(this.size);
    this.writeIndex = 0;
  }
  reset() {
    this.buffer.fill(0);
    this.writeIndex = 0;
  }
  write(value) {
    this.buffer[this.writeIndex] = value;
    this.writeIndex = (this.writeIndex + 1) % this.size;
  }
  read(delaySamples) {
    const delay = clamp(delaySamples, 0, this.size - 2);
    const whole = Math.floor(delay);
    const frac = delay - whole;
    const i0 = (this.writeIndex - 1 - whole + this.size * 2) % this.size;
    const i1 = (i0 - 1 + this.size) % this.size;
    return this.buffer[i0] * (1 - frac) + this.buffer[i1] * frac;
  }
  readCubic(delaySamples) {
    const delay = clamp(delaySamples, 1, this.size - 3);
    const whole = Math.floor(delay);
    const frac = delay - whole;
    const idx = (offset) => (this.writeIndex - 1 - whole + offset + this.size * 2) % this.size;
    const y0 = this.buffer[idx(1)];
    const y1 = this.buffer[idx(0)];
    const y2 = this.buffer[idx(-1)];
    const y3 = this.buffer[idx(-2)];
    const c0 = y1;
    const c1 = 0.5 * (y2 - y0);
    const c2 = y0 - 2.5 * y1 + 2 * y2 - 0.5 * y3;
    const c3 = -0.5 * y0 + 1.5 * y1 - 1.5 * y2 + 0.5 * y3;
    return ((c3 * frac + c2) * frac + c1) * frac + c0;
  }
  tap(delaySamples) {
    return this.read(delaySamples);
  }
}
export function timeConstantCoefficient(timeMs, sampleRate) {
  if (timeMs <= 0) return 0;
  const samples = (timeMs / 1000) * sampleRate;
  return Math.exp(-1 / Math.max(1, samples));
}
export function attackReleaseCoefficient(current, target, attackMs, releaseMs, sampleRate) {
  const ms = target > current ? attackMs : releaseMs;
  return timeConstantCoefficient(ms, sampleRate);
}
export function quantize(value, steps) {
  if (steps <= 1) return value;
  return Math.round(value * steps) / steps;
}
export function wrapPhase(phase) {
  let p = phase % 1;
  if (p < 0) p += 1;
  return p;
}
export function nextPowerOfTwo(n) {
  let p = 1;
  while (p < n) p *= 2;
  return p;
}
export function isPowerOfTwo(n) {
  return n > 0 && (n & (n - 1)) === 0;
}
export function deepClone(value) {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(deepClone);
  if (value instanceof Float32Array) return new Float32Array(value);
  const out = {};
  for (const key of Object.keys(value)) out[key] = deepClone(value[key]);
  return out;
}
export function deepFreeze(value) {
  if (value === null || typeof value !== 'object') return value;
  for (const key of Object.keys(value)) deepFreeze(value[key]);
  return Object.freeze(value);
}
