export const TAU = Math.PI * 2;
export function clamp(x, lo, hi) {
  if (x < lo) return lo;
  if (x > hi) return hi;
  return x;
}
export function clamp01(x) {
  return clamp(x, 0, 1);
}
export function lerp(a, b, t) {
  return a + (b - a) * t;
}
export function invLerp(a, b, x) {
  if (b === a) return 0;
  return (x - a) / (b - a);
}
export function mapRange(x, a, b, c, d) {
  return lerp(c, d, clamp01(invLerp(a, b, x)));
}
export function dbToLin(db) {
  return Math.pow(10, db / 20);
}
export function linToDb(x) {
  if (x <= 0) return -Infinity;
  return 20 * Math.log10(x);
}
export function midiToFreq(midi, a4 = 440) {
  return a4 * Math.pow(2, (midi - 69) / 12);
}
export function freqToMidi(freq, a4 = 440) {
  if (freq <= 0) return -Infinity;
  return 69 + 12 * Math.log2(freq / a4);
}
export function centsBetween(f1, f2) {
  return 1200 * Math.log2(f2 / f1);
}
export function centsToRatio(cents) {
  return Math.pow(2, cents / 1200);
}
export function semitonesToRatio(semi) {
  return Math.pow(2, semi / 12);
}
export function softClip(x, drive = 1) {
  const y = x * drive;
  return y / (1 + Math.abs(y));
}
export function tanhClip(x, drive = 1) {
  return Math.tanh(x * drive);
}
export function hardClip(x, ceiling = 1) {
  return clamp(x, -ceiling, ceiling);
}
export function sign(x) {
  if (x > 0) return 1;
  if (x < 0) return -1;
  return 0;
}
export function isPowerOfTwo(n) {
  return n > 0 && (n & (n - 1)) === 0;
}
export function nextPowerOfTwo(n) {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function hashString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
export class Rng {
  constructor(seed = 1) {
    this.nextFloat = mulberry32(seed);
    this.spare = null;
  }
  float() {
    return this.nextFloat();
  }
  range(lo, hi) {
    return lo + this.float() * (hi - lo);
  }
  int(lo, hi) {
    return Math.floor(this.range(lo, hi + 1));
  }
  bipolar() {
    return this.float() * 2 - 1;
  }
  gaussian(mean = 0, sigma = 1) {
    if (this.spare !== null) {
      const v = this.spare;
      this.spare = null;
      return mean + sigma * v;
    }
    let u = 0;
    let v = 0;
    let s = 0;
    do {
      u = this.bipolar();
      v = this.bipolar();
      s = u * u + v * v;
    } while (s >= 1 || s === 0);
    const mul = Math.sqrt((-2 * Math.log(s)) / s);
    this.spare = v * mul;
    return mean + sigma * u * mul;
  }
  choice(arr) {
    return arr[Math.floor(this.float() * arr.length)];
  }
  shuffle(arr) {
    const out = arr.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(this.float() * (i + 1));
      const tmp = out[i];
      out[i] = out[j];
      out[j] = tmp;
    }
    return out;
  }
}
export class OnePole {
  constructor(sampleRate = 48000, cutoff = 1000) {
    this.sampleRate = sampleRate;
    this.y = 0;
    this.setCutoff(cutoff);
  }
  setCutoff(cutoff) {
    this.cutoff = clamp(cutoff, 1, this.sampleRate * 0.49);
    this.a = 1 - Math.exp((-TAU * this.cutoff) / this.sampleRate);
    return this;
  }
  setTimeConstant(seconds) {
    this.a = 1 - Math.exp(-1 / Math.max(1, seconds * this.sampleRate));
    return this;
  }
  process(x) {
    this.y += this.a * (x - this.y);
    return this.y;
  }
  processHighpass(x) {
    return x - this.process(x);
  }
  reset(value = 0) {
    this.y = value;
  }
}
export class DCBlocker {
  constructor(sampleRate = 48000, cutoff = 8) {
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
export class Biquad {
  constructor(sampleRate = 48000) {
    this.sampleRate = sampleRate;
    this.b0 = 1;
    this.b1 = 0;
    this.b2 = 0;
    this.a1 = 0;
    this.a2 = 0;
    this.x1 = 0;
    this.x2 = 0;
    this.y1 = 0;
    this.y2 = 0;
    this.type = 'identity';
    this.frequency = 1000;
    this.q = 0.7071;
    this.gainDb = 0;
  }
  setCoefficients(b0, b1, b2, a0, a1, a2) {
    this.b0 = b0 / a0;
    this.b1 = b1 / a0;
    this.b2 = b2 / a0;
    this.a1 = a1 / a0;
    this.a2 = a2 / a0;
    return this;
  }
  design(type, frequency, q = 0.7071, gainDb = 0) {
    this.type = type;
    this.frequency = clamp(frequency, 10, this.sampleRate * 0.49);
    this.q = clamp(q, 0.1, 30);
    this.gainDb = gainDb;
    const w = (TAU * this.frequency) / this.sampleRate;
    const cos = Math.cos(w);
    const sin = Math.sin(w);
    const alpha = sin / (2 * this.q);
    const A = Math.pow(10, gainDb / 40);
    if (type === 'lowpass') {
      this.setCoefficients((1 - cos) / 2, 1 - cos, (1 - cos) / 2, 1 + alpha, -2 * cos, 1 - alpha);
    } else if (type === 'highpass') {
      this.setCoefficients((1 + cos) / 2, -(1 + cos), (1 + cos) / 2, 1 + alpha, -2 * cos, 1 - alpha);
    } else if (type === 'bandpass') {
      this.setCoefficients(alpha, 0, -alpha, 1 + alpha, -2 * cos, 1 - alpha);
    } else if (type === 'notch') {
      this.setCoefficients(1, -2 * cos, 1, 1 + alpha, -2 * cos, 1 - alpha);
    } else if (type === 'allpass') {
      this.setCoefficients(1 - alpha, -2 * cos, 1 + alpha, 1 + alpha, -2 * cos, 1 - alpha);
    } else if (type === 'peaking') {
      this.setCoefficients(1 + alpha * A, -2 * cos, 1 - alpha * A, 1 + alpha / A, -2 * cos, 1 - alpha / A);
    } else if (type === 'lowshelf') {
      const s = 2 * Math.sqrt(A) * alpha;
      const b0 = A * (A + 1 - (A - 1) * cos + s);
      const b1 = 2 * A * (A - 1 - (A + 1) * cos);
      const b2 = A * (A + 1 - (A - 1) * cos - s);
      const a0 = A + 1 + (A - 1) * cos + s;
      const a1 = -2 * (A - 1 + (A + 1) * cos);
      const a2 = A + 1 + (A - 1) * cos - s;
      this.setCoefficients(b0, b1, b2, a0, a1, a2);
    } else if (type === 'highshelf') {
      const s = 2 * Math.sqrt(A) * alpha;
      const b0 = A * (A + 1 + (A - 1) * cos + s);
      const b1 = -2 * A * (A - 1 + (A + 1) * cos);
      const b2 = A * (A + 1 + (A - 1) * cos - s);
      const a0 = A + 1 - (A - 1) * cos + s;
      const a1 = 2 * (A - 1 - (A + 1) * cos);
      const a2 = A + 1 - (A - 1) * cos - s;
      this.setCoefficients(b0, b1, b2, a0, a1, a2);
    } else {
      throw new Error(`unknown biquad type ${type}`);
    }
    return this;
  }
  static lowpass(sr, f, q) {
    return new Biquad(sr).design('lowpass', f, q);
  }
  static highpass(sr, f, q) {
    return new Biquad(sr).design('highpass', f, q);
  }
  static peaking(sr, f, q, g) {
    return new Biquad(sr).design('peaking', f, q, g);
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
    const cos1 = Math.cos(w);
    const sin1 = Math.sin(w);
    const cos2 = Math.cos(2 * w);
    const sin2 = Math.sin(2 * w);
    const nr = this.b0 + this.b1 * cos1 + this.b2 * cos2;
    const ni = -(this.b1 * sin1 + this.b2 * sin2);
    const dr = 1 + this.a1 * cos1 + this.a2 * cos2;
    const di = -(this.a1 * sin1 + this.a2 * sin2);
    return Math.sqrt((nr * nr + ni * ni) / Math.max(1e-18, dr * dr + di * di));
  }
  clone() {
    const b = new Biquad(this.sampleRate);
    b.design(this.type === 'identity' ? 'lowpass' : this.type, this.frequency, this.q, this.gainDb);
    return b;
  }
}
export class DelayLine {
  constructor(maxSamples) {
    this.buffer = new Float32Array(Math.max(2, Math.ceil(maxSamples)));
    this.writeIndex = 0;
  }
  write(x) {
    this.buffer[this.writeIndex] = x;
    this.writeIndex = (this.writeIndex + 1) % this.buffer.length;
  }
  read(delaySamples) {
    const len = this.buffer.length;
    const pos = this.writeIndex - delaySamples;
    const i0 = Math.floor(pos);
    const frac = pos - i0;
    const a = this.buffer[((i0 % len) + len) % len];
    const b = this.buffer[(((i0 + 1) % len) + len) % len];
    return lerp(a, b, frac);
  }
  tap(delaySamples) {
    return this.read(delaySamples);
  }
  clear() {
    this.buffer.fill(0);
    this.writeIndex = 0;
  }
}
export class Allpass {
  constructor(coefficient = 0.5) {
    this.c = clamp(coefficient, -0.99, 0.99);
    this.x1 = 0;
    this.y1 = 0;
  }
  setCoefficient(c) {
    this.c = clamp(c, -0.99, 0.99);
  }
  process(x) {
    const y = -this.c * x + this.x1 + this.c * this.y1;
    this.x1 = x;
    this.y1 = y;
    return y;
  }
  reset() {
    this.x1 = 0;
    this.y1 = 0;
  }
}
export class Adsr {
  constructor(sampleRate, attack = 0.01, decay = 0.1, sustain = 0.7, release = 0.2) {
    this.sampleRate = sampleRate;
    this.attack = attack;
    this.decay = decay;
    this.sustain = sustain;
    this.release = release;
    this.stage = 'idle';
    this.value = 0;
    this.releaseStart = 0;
    this.samplesInStage = 0;
  }
  noteOn(velocity = 1) {
    this.stage = 'attack';
    this.peak = clamp01(velocity);
    this.samplesInStage = 0;
  }
  noteOff() {
    if (this.stage !== 'idle') {
      this.stage = 'release';
      this.releaseStart = this.value;
      this.samplesInStage = 0;
    }
  }
  process() {
    this.samplesInStage++;
    if (this.stage === 'attack') {
      const n = Math.max(1, this.attack * this.sampleRate);
      this.value = this.peak * Math.min(1, this.samplesInStage / n);
      if (this.samplesInStage >= n) {
        this.stage = 'decay';
        this.samplesInStage = 0;
      }
    } else if (this.stage === 'decay') {
      const n = Math.max(1, this.decay * this.sampleRate);
      const t = Math.min(1, this.samplesInStage / n);
      this.value = lerp(this.peak, this.sustain * this.peak, t);
      if (t >= 1) this.stage = 'sustain';
    } else if (this.stage === 'sustain') {
      this.value = this.sustain * this.peak;
    } else if (this.stage === 'release') {
      const n = Math.max(1, this.release * this.sampleRate);
      const t = Math.min(1, this.samplesInStage / n);
      this.value = this.releaseStart * Math.pow(1 - t, 1.5);
      if (t >= 1) {
        this.stage = 'idle';
        this.value = 0;
      }
    } else {
      this.value = 0;
    }
    return this.value;
  }
  get active() {
    return this.stage !== 'idle';
  }
  reset() {
    this.stage = 'idle';
    this.value = 0;
  }
}
export function windowValue(name, i, n) {
  const x = n <= 1 ? 0 : i / (n - 1);
  if (name === 'rect') return 1;
  if (name === 'hann') return 0.5 - 0.5 * Math.cos(TAU * x);
  if (name === 'hamming') return 0.54 - 0.46 * Math.cos(TAU * x);
  if (name === 'blackman') return 0.42 - 0.5 * Math.cos(TAU * x) + 0.08 * Math.cos(2 * TAU * x);
  if (name === 'bartlett') return 1 - Math.abs(2 * x - 1);
  if (name === 'flattop') {
    return 0.21557895 - 0.41663158 * Math.cos(TAU * x) + 0.277263158 * Math.cos(2 * TAU * x) - 0.083578947 * Math.cos(3 * TAU * x) + 0.006947368 * Math.cos(4 * TAU * x);
  }
  throw new Error(`unknown window ${name}`);
}
export function applyWindow(input, name = 'hann') {
  const out = new Float32Array(input.length);
  for (let i = 0; i < input.length; i++) out[i] = input[i] * windowValue(name, i, input.length);
  return out;
}
export function fft(real, imag, inverse = false) {
  const n = real.length;
  if (!isPowerOfTwo(n)) throw new Error('FFT size must be power of two');
  if (imag.length !== n) throw new Error('FFT real/imag length mismatch');
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let tmp = real[i];
      real[i] = real[j];
      real[j] = tmp;
      tmp = imag[i];
      imag[i] = imag[j];
      imag[j] = tmp;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = ((inverse ? TAU : -TAU) / len);
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    const half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cwr = 1;
      let cwi = 0;
      for (let j = 0; j < half; j++) {
        const ur = real[i + j];
        const ui = imag[i + j];
        const vr0 = real[i + j + half];
        const vi0 = imag[i + j + half];
        const vr = vr0 * cwr - vi0 * cwi;
        const vi = vr0 * cwi + vi0 * cwr;
        real[i + j] = ur + vr;
        imag[i + j] = ui + vi;
        real[i + j + half] = ur - vr;
        imag[i + j + half] = ui - vi;
        const nwr = cwr * wr - cwi * wi;
        cwi = cwr * wi + cwi * wr;
        cwr = nwr;
      }
    }
  }
  if (inverse) {
    for (let i = 0; i < n; i++) {
      real[i] /= n;
      imag[i] /= n;
    }
  }
  return { real, imag };
}
export function rfftMagnitude(input, window = 'hann') {
  const n = nextPowerOfTwo(input.length);
  const real = new Float64Array(n);
  const imag = new Float64Array(n);
  const win = window ? applyWindow(input, window) : input;
  for (let i = 0; i < input.length; i++) real[i] = win[i];
  fft(real, imag, false);
  const mags = new Float64Array(n / 2 + 1);
  for (let i = 0; i < mags.length; i++) mags[i] = Math.hypot(real[i], imag[i]);
  return mags;
}
export function convolveDirect(a, b) {
  if (a.length === 0 || b.length === 0) return new Float32Array(0);
  const out = new Float32Array(a.length + b.length - 1);
  for (let i = 0; i < a.length; i++) {
    if (a[i] === 0) continue;
    for (let j = 0; j < b.length; j++) out[i + j] += a[i] * b[j];
  }
  return out;
}
export function convolveFft(a, b) {
  if (a.length === 0 || b.length === 0) return new Float32Array(0);
  const size = nextPowerOfTwo(a.length + b.length - 1);
  const ar = new Float64Array(size);
  const ai = new Float64Array(size);
  const br = new Float64Array(size);
  const bi = new Float64Array(size);
  for (let i = 0; i < a.length; i++) ar[i] = a[i];
  for (let i = 0; i < b.length; i++) br[i] = b[i];
  fft(ar, ai, false);
  fft(br, bi, false);
  for (let i = 0; i < size; i++) {
    const r = ar[i] * br[i] - ai[i] * bi[i];
    const im = ar[i] * bi[i] + ai[i] * br[i];
    ar[i] = r;
    ai[i] = im;
  }
  fft(ar, ai, true);
  const out = new Float32Array(a.length + b.length - 1);
  for (let i = 0; i < out.length; i++) out[i] = ar[i];
  return out;
}
export function rms(input) {
  if (input.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < input.length; i++) sum += input[i] * input[i];
  return Math.sqrt(sum / input.length);
}
export function peak(input) {
  let p = 0;
  for (let i = 0; i < input.length; i++) p = Math.max(p, Math.abs(input[i]));
  return p;
}
export function mean(input) {
  if (input.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < input.length; i++) sum += input[i];
  return sum / input.length;
}
export function normalize(input, targetPeak = 0.99) {
  const p = peak(input);
  const out = new Float32Array(input.length);
  if (p === 0) return out;
  const g = targetPeak / p;
  for (let i = 0; i < input.length; i++) out[i] = input[i] * g;
  return out;
}
export function fadeIn(input, samples) {
  const out = Float32Array.from(input);
  const n = Math.min(samples, out.length);
  for (let i = 0; i < n; i++) out[i] *= i / Math.max(1, n);
  return out;
}
export function fadeOut(input, samples) {
  const out = Float32Array.from(input);
  const n = Math.min(samples, out.length);
  for (let i = 0; i < n; i++) out[out.length - 1 - i] *= i / Math.max(1, n);
  return out;
}
export function mixInto(target, source, offset = 0, gain = 1) {
  for (let i = 0; i < source.length; i++) {
    const idx = offset + i;
    if (idx >= 0 && idx < target.length) target[idx] += source[i] * gain;
  }
  return target;
}
export function resampleLinear(input, fromRate, toRate) {
  if (fromRate === toRate) return Float32Array.from(input);
  const outLen = Math.max(1, Math.round((input.length * toRate) / fromRate));
  const out = new Float32Array(outLen);
  const ratio = fromRate / toRate;
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const i0 = Math.floor(pos);
    const frac = pos - i0;
    const a = input[Math.min(i0, input.length - 1)] || 0;
    const b = input[Math.min(i0 + 1, input.length - 1)] || 0;
    out[i] = lerp(a, b, frac);
  }
  return out;
}
export class PinkNoise {
  constructor(seed = 7) {
    this.rng = new Rng(seed);
    this.b0 = 0;
    this.b1 = 0;
    this.b2 = 0;
    this.b3 = 0;
    this.b4 = 0;
    this.b5 = 0;
    this.b6 = 0;
  }
  process() {
    const white = this.rng.bipolar();
    this.b0 = 0.99886 * this.b0 + white * 0.0555179;
    this.b1 = 0.99332 * this.b1 + white * 0.0750759;
    this.b2 = 0.969 * this.b2 + white * 0.153852;
    this.b3 = 0.8665 * this.b3 + white * 0.3104856;
    this.b4 = 0.55 * this.b4 + white * 0.5329522;
    this.b5 = -0.7616 * this.b5 - white * 0.016898;
    const pink = this.b0 + this.b1 + this.b2 + this.b3 + this.b4 + this.b5 + this.b6 + white * 0.5362;
    this.b6 = white * 0.115926;
    return pink * 0.11;
  }
  fill(length) {
    const out = new Float32Array(length);
    for (let i = 0; i < length; i++) out[i] = this.process();
    return out;
  }
}
export class Lfo {
  constructor(sampleRate, rateHz = 5, depth = 1, shape = 'sine') {
    this.sampleRate = sampleRate;
    this.rateHz = rateHz;
    this.depth = depth;
    this.shape = shape;
    this.phase = 0;
  }
  process() {
    this.phase += this.rateHz / this.sampleRate;
    if (this.phase >= 1) this.phase -= Math.floor(this.phase);
    const p = this.phase;
    let v = 0;
    if (this.shape === 'sine') v = Math.sin(TAU * p);
    else if (this.shape === 'triangle') v = 2 * Math.abs(2 * p - 1) - 1;
    else if (this.shape === 'square') v = p < 0.5 ? 1 : -1;
    else if (this.shape === 'saw') v = 2 * p - 1;
    else throw new Error(`unknown lfo shape ${this.shape}`);
    return v * this.depth;
  }
  reset(phase = 0) {
    this.phase = phase;
  }
}
export function goertzel(input, freq, sampleRate) {
  const w = (TAU * freq) / sampleRate;
  const coeff = 2 * Math.cos(w);
  let s0 = 0;
  let s1 = 0;
  let s2 = 0;
  for (let i = 0; i < input.length; i++) {
    s0 = input[i] + coeff * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  const power = s1 * s1 + s2 * s2 - coeff * s1 * s2;
  return Math.sqrt(Math.max(0, power)) / Math.max(1, input.length / 2);
}
export function autocorrelationPitch(input, sampleRate, minFreq = 40, maxFreq = 2000) {
  const minLag = Math.floor(sampleRate / maxFreq);
  const maxLag = Math.min(input.length - 1, Math.ceil(sampleRate / minFreq));
  let bestLag = -1;
  let bestCorr = -Infinity;
  const energy = rms(input);
  if (energy < 1e-6) return null;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let corr = 0;
    let norm = 0;
    for (let i = 0; i + lag < input.length; i++) {
      corr += input[i] * input[i + lag];
      norm += input[i] * input[i];
    }
    const score = corr / Math.max(1e-12, norm);
    if (score > bestCorr) {
      bestCorr = score;
      bestLag = lag;
    }
  }
  if (bestLag <= 0) return null;
  return { frequency: sampleRate / bestLag, lag: bestLag, confidence: clamp01(bestCorr) };
}
