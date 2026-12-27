export const TAU = Math.PI * 2;
export const EPS = 1e-12;

export function clamp(value, lo, hi) {
  if (Number.isNaN(value)) {
    return lo;
  }
  if (value < lo) {
    return lo;
  }
  if (value > hi) {
    return hi;
  }
  return value;
}

export function clamp01(value) {
  return clamp(value, 0, 1);
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function inverseLerp(a, b, value) {
  if (Math.abs(b - a) < EPS) {
    return 0;
  }
  return (value - a) / (b - a);
}

export function mapRange(value, inLo, inHi, outLo, outHi) {
  const t = inverseLerp(inLo, inHi, value);
  return lerp(outLo, outHi, t);
}

export function smoothstep(edge0, edge1, value) {
  const t = clamp01(inverseLerp(edge0, edge1, value));
  return t * t * (3 - 2 * t);
}

export function smootherstep(edge0, edge1, value) {
  const t = clamp01(inverseLerp(edge0, edge1, value));
  return t * t * t * (t * (t * 6 - 15) + 10);
}

export function dbToGain(db) {
  return Math.pow(10, db / 20);
}

export function gainToDb(gain) {
  if (gain <= EPS) {
    return -Infinity;
  }
  return 20 * Math.log10(gain);
}

export function centsToRatio(cents) {
  return Math.pow(2, cents / 1200);
}

export function ratioToCents(ratio) {
  if (ratio <= 0) {
    throw new RangeError('ratio must be positive');
  }
  return 1200 * Math.log2(ratio);
}

export function semitonesToRatio(semitones) {
  return Math.pow(2, semitones / 12);
}

export function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

export function assertFinite(value, name) {
  if (!isFiniteNumber(value)) {
    throw new TypeError(`${name} must be a finite number`);
  }
  return value;
}

export function assertSampleRate(sampleRate) {
  assertFinite(sampleRate, 'sampleRate');
  if (sampleRate < 4000 || sampleRate > 384000) {
    throw new RangeError('sampleRate out of supported range');
  }
  return sampleRate;
}

export function mulberry32(seed) {
  let state = (seed >>> 0) || 0x9e3779b9;
  return function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class XorShift32 {
  constructor(seed = 0x1234567) {
    this.state = (seed >>> 0) || 0x1234567;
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

  range(lo, hi) {
    return lo + this.next() * (hi - lo);
  }

  int(lo, hiInclusive) {
    const span = hiInclusive - lo + 1;
    return lo + Math.floor(this.next() * span);
  }

  gaussian() {
    let u = 0;
    let v = 0;
    while (u === 0) {
      u = this.next();
    }
    while (v === 0) {
      v = this.next();
    }
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(TAU * v);
  }

  shuffle(array) {
    const out = array.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      const tmp = out[i];
      out[i] = out[j];
      out[j] = tmp;
    }
    return out;
  }
}

export function hashString(text) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export class OnePole {
  constructor(sampleRate, cutoffHz) {
    this.sampleRate = assertSampleRate(sampleRate);
    this.value = 0;
    this.setCutoff(cutoffHz);
  }

  setCutoff(cutoffHz) {
    const f = clamp(cutoffHz, 1, this.sampleRate * 0.49);
    this.coeff = Math.exp(-TAU * f / this.sampleRate);
    return this;
  }

  setTimeConstant(seconds) {
    const tau = Math.max(seconds, 1e-6);
    this.coeff = Math.exp(-1 / (tau * this.sampleRate));
    return this;
  }

  process(input) {
    this.value = input + this.coeff * (this.value - input);
    return this.value;
  }

  reset(value = 0) {
    this.value = value;
  }
}

export class SlewLimiter {
  constructor(sampleRate, attackSeconds, releaseSeconds) {
    this.sampleRate = assertSampleRate(sampleRate);
    this.value = 0;
    this.attackCoeff = Math.exp(-1 / (Math.max(attackSeconds, 1e-6) * sampleRate));
    this.releaseCoeff = Math.exp(-1 / (Math.max(releaseSeconds, 1e-6) * sampleRate));
  }

  process(target) {
    const coeff = target > this.value ? this.attackCoeff : this.releaseCoeff;
    this.value = target + coeff * (this.value - target);
    return this.value;
  }

  reset(value = 0) {
    this.value = value;
  }
}

export class DcBlocker {
  constructor(sampleRate, cutoffHz = 8) {
    this.sampleRate = assertSampleRate(sampleRate);
    this.r = Math.exp(-TAU * cutoffHz / sampleRate);
    this.xPrev = 0;
    this.yPrev = 0;
  }

  process(input) {
    const out = input - this.xPrev + this.r * this.yPrev;
    this.xPrev = input;
    this.yPrev = out;
    return out;
  }

  processBlock(buffer, start = 0, count = buffer.length - start) {
    for (let i = 0; i < count; i++) {
      buffer[start + i] = this.process(buffer[start + i]);
    }
    return buffer;
  }

  reset() {
    this.xPrev = 0;
    this.yPrev = 0;
  }
}

export function softClip(x, drive = 1) {
  const d = Math.max(drive, 0.01);
  return Math.tanh(x * d) / Math.tanh(d);
}

export function hardClip(x, ceiling = 1) {
  return clamp(x, -ceiling, ceiling);
}

export function peakOf(buffer, start = 0, count = buffer.length - start) {
  let peak = 0;
  for (let i = 0; i < count; i++) {
    const a = Math.abs(buffer[start + i]);
    if (a > peak) {
      peak = a;
    }
  }
  return peak;
}

export function rmsOf(buffer, start = 0, count = buffer.length - start) {
  if (count <= 0) {
    return 0;
  }
  let sum = 0;
  for (let i = 0; i < count; i++) {
    const v = buffer[start + i];
    sum += v * v;
  }
  return Math.sqrt(sum / count);
}

export function meanOf(buffer, start = 0, count = buffer.length - start) {
  if (count <= 0) {
    return 0;
  }
  let sum = 0;
  for (let i = 0; i < count; i++) {
    sum += buffer[start + i];
  }
  return sum / count;
}

export function energyOf(buffer, start = 0, count = buffer.length - start) {
  let sum = 0;
  for (let i = 0; i < count; i++) {
    const v = buffer[start + i];
    sum += v * v;
  }
  return sum;
}

export function normalizeBuffer(buffer, targetPeak = 0.98) {
  const peak = peakOf(buffer);
  if (peak <= EPS) {
    return buffer;
  }
  const gain = targetPeak / peak;
  for (let i = 0; i < buffer.length; i++) {
    buffer[i] *= gain;
  }
  return buffer;
}

export function applyGain(buffer, gain, start = 0, count = buffer.length - start) {
  for (let i = 0; i < count; i++) {
    buffer[start + i] *= gain;
  }
  return buffer;
}

export function mixInto(destination, source, gain = 1, destStart = 0, srcStart = 0, count = null) {
  const n = count === null
    ? Math.min(destination.length - destStart, source.length - srcStart)
    : count;
  for (let i = 0; i < n; i++) {
    destination[destStart + i] += source[srcStart + i] * gain;
  }
  return destination;
}

export function fadeCurve(t, shape = 'equalPower') {
  const x = clamp01(t);
  if (shape === 'linear') {
    return x;
  }
  if (shape === 'equalPower') {
    return Math.sin(x * Math.PI * 0.5);
  }
  if (shape === 'exponential') {
    return x * x;
  }
  if (shape === 'logarithmic') {
    return Math.sqrt(x);
  }
  if (shape === 'sCurve') {
    return smootherstep(0, 1, x);
  }
  throw new RangeError(`unknown fade shape ${shape}`);
}

export function crossfadeBuffers(a, b, shape = 'equalPower') {
  const n = Math.min(a.length, b.length);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = n <= 1 ? 1 : i / (n - 1);
    const gB = fadeCurve(t, shape);
    const gA = shape === 'equalPower'
      ? Math.cos(t * Math.PI * 0.5)
      : 1 - gB;
    out[i] = a[i] * gA + b[i] * gB;
  }
  return out;
}

export function interpPoints(points, x) {
  if (!Array.isArray(points) || points.length === 0) {
    throw new TypeError('points must be a non-empty array');
  }
  const sorted = points.slice().sort((p, q) => p[0] - q[0]);
  if (x <= sorted[0][0]) {
    return sorted[0][1];
  }
  const last = sorted[sorted.length - 1];
  if (x >= last[0]) {
    return last[1];
  }
  for (let i = 1; i < sorted.length; i++) {
    if (x <= sorted[i][0]) {
      const [x0, y0] = sorted[i - 1];
      const [x1, y1] = sorted[i];
      const t = inverseLerp(x0, x1, x);
      return lerp(y0, y1, t);
    }
  }
  return last[1];
}

export function median(values) {
  if (values.length === 0) {
    return 0;
  }
  const sorted = Array.from(values).sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid];
  }
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

export function percentile(values, p) {
  if (values.length === 0) {
    return 0;
  }
  const sorted = Array.from(values).sort((a, b) => a - b);
  const idx = clamp01(p) * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  return lerp(sorted[lo], sorted[hi], idx - lo);
}

export class RingBuffer {
  constructor(capacity) {
    if (!Number.isInteger(capacity) || capacity <= 0) {
      throw new RangeError('capacity must be a positive integer');
    }
    this.data = new Float32Array(capacity);
    this.capacity = capacity;
    this.writeIndex = 0;
    this.filled = 0;
  }

  push(value) {
    this.data[this.writeIndex] = value;
    this.writeIndex = (this.writeIndex + 1) % this.capacity;
    if (this.filled < this.capacity) {
      this.filled++;
    }
  }

  readDelayed(delaySamples) {
    const d = clamp(Math.round(delaySamples), 0, this.capacity - 1);
    const idx = (this.writeIndex - 1 - d + this.capacity * 2) % this.capacity;
    return this.data[idx];
  }

  readInterpolated(delaySamples) {
    const d = clamp(delaySamples, 0, this.capacity - 2);
    const whole = Math.floor(d);
    const frac = d - whole;
    const a = this.readDelayed(whole);
    const b = this.readDelayed(whole + 1);
    return lerp(a, b, frac);
  }

  clear() {
    this.data.fill(0);
    this.writeIndex = 0;
    this.filled = 0;
  }
}

export function secondsToSamples(seconds, sampleRate) {
  return Math.round(seconds * sampleRate);
}

export function samplesToSeconds(samples, sampleRate) {
  return samples / sampleRate;
}

export function nextPowerOfTwo(n) {
  let p = 1;
  while (p < n) {
    p <<= 1;
  }
  return p;
}

export function isPowerOfTwo(n) {
  return n > 0 && (n & (n - 1)) === 0;
}
