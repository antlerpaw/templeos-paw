export function clamp(value, min, max) {
  return value < min ? min : value > max ? max : value;
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function dbToLin(db) {
  return Math.pow(10, db / 20);
}

export function linToDb(lin) {
  return 20 * Math.log10(Math.max(Math.abs(lin), 1e-12));
}

export function midiToFreq(midi, a4 = 440) {
  return a4 * Math.pow(2, (midi - 69) / 12);
}

export function freqToMidi(freq, a4 = 440) {
  if (!(freq > 0)) {
    throw new RangeError('frequency must be positive');
  }
  return 69 + 12 * Math.log2(freq / a4);
}

export function centsToRatio(cents) {
  return Math.pow(2, cents / 1200);
}

export function ratioToCents(ratio) {
  return 1200 * Math.log2(ratio);
}

export function isPowerOfTwo(n) {
  return n > 0 && (n & (n - 1)) === 0;
}

export function nextPowerOfTwo(n) {
  let p = 1;
  while (p < n) {
    p <<= 1;
  }
  return p;
}

export function hannWindow(length) {
  const out = new Float64Array(length);
  if (length === 1) {
    out[0] = 1;
    return out;
  }
  for (let i = 0; i < length; i++) {
    out[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (length - 1));
  }
  return out;
}

export function hammingWindow(length) {
  const out = new Float64Array(length);
  for (let i = 0; i < length; i++) {
    out[i] = 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / Math.max(length - 1, 1));
  }
  return out;
}

export function blackmanWindow(length) {
  const out = new Float64Array(length);
  for (let i = 0; i < length; i++) {
    const x = (2 * Math.PI * i) / Math.max(length - 1, 1);
    out[i] = 0.42 - 0.5 * Math.cos(x) + 0.08 * Math.cos(2 * x);
  }
  return out;
}

function besselI0(x) {
  let sum = 1;
  let term = 1;
  const half = x / 2;
  for (let k = 1; k < 32; k++) {
    term *= (half / k) * (half / k);
    sum += term;
    if (term < 1e-14 * sum) {
      break;
    }
  }
  return sum;
}

export function kaiserWindow(length, beta = 8.6) {
  const out = new Float64Array(length);
  const denom = besselI0(beta);
  for (let i = 0; i < length; i++) {
    const r = length === 1 ? 0 : (2 * i) / (length - 1) - 1;
    out[i] = besselI0(beta * Math.sqrt(Math.max(0, 1 - r * r))) / denom;
  }
  return out;
}

export function applyWindow(signal, window) {
  const out = new Float64Array(signal.length);
  const n = Math.min(signal.length, window.length);
  for (let i = 0; i < n; i++) {
    out[i] = signal[i] * window[i];
  }
  return out;
}

export function fft(real, imag, inverse = false) {
  const n = real.length;
  if (imag.length !== n) {
    throw new RangeError('real and imaginary arrays must have equal length');
  }
  if (!isPowerOfTwo(n)) {
    throw new RangeError(`FFT length must be a power of two, got ${n}`);
  }
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) {
      j ^= bit;
    }
    j ^= bit;
    if (i < j) {
      const tr = real[i];
      real[i] = real[j];
      real[j] = tr;
      const ti = imag[i];
      imag[i] = imag[j];
      imag[j] = ti;
    }
  }
  const sign = inverse ? 1 : -1;
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    const angleStep = (sign * 2 * Math.PI) / size;
    for (let start = 0; start < n; start += size) {
      for (let k = 0; k < half; k++) {
        const angle = angleStep * k;
        const wr = Math.cos(angle);
        const wi = Math.sin(angle);
        const evenIndex = start + k;
        const oddIndex = start + k + half;
        const or = real[oddIndex] * wr - imag[oddIndex] * wi;
        const oi = real[oddIndex] * wi + imag[oddIndex] * wr;
        real[oddIndex] = real[evenIndex] - or;
        imag[oddIndex] = imag[evenIndex] - oi;
        real[evenIndex] += or;
        imag[evenIndex] += oi;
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

export function fftMagnitude(signal, size = nextPowerOfTwo(signal.length)) {
  const real = new Float64Array(size);
  const imag = new Float64Array(size);
  const n = Math.min(signal.length, size);
  for (let i = 0; i < n; i++) {
    real[i] = signal[i];
  }
  fft(real, imag, false);
  const half = size >> 1;
  const magnitude = new Float64Array(half + 1);
  const phase = new Float64Array(half + 1);
  for (let i = 0; i <= half; i++) {
    magnitude[i] = Math.hypot(real[i], imag[i]);
    phase[i] = Math.atan2(imag[i], real[i]);
  }
  return { magnitude, phase, size };
}

export function convolveDirect(a, b) {
  if (a.length === 0 || b.length === 0) {
    return new Float32Array(0);
  }
  const out = new Float32Array(a.length + b.length - 1);
  for (let i = 0; i < a.length; i++) {
    if (a[i] === 0) {
      continue;
    }
    for (let j = 0; j < b.length; j++) {
      out[i + j] += a[i] * b[j];
    }
  }
  return out;
}

export function convolveFft(a, b) {
  if (a.length === 0 || b.length === 0) {
    return new Float32Array(0);
  }
  const needed = a.length + b.length - 1;
  if (Math.min(a.length, b.length) < 64) {
    return convolveDirect(a, b);
  }
  const size = nextPowerOfTwo(needed);
  const ar = new Float64Array(size);
  const ai = new Float64Array(size);
  const br = new Float64Array(size);
  const bi = new Float64Array(size);
  ar.set(a);
  br.set(b);
  fft(ar, ai, false);
  fft(br, bi, false);
  for (let i = 0; i < size; i++) {
    const re = ar[i] * br[i] - ai[i] * bi[i];
    const im = ar[i] * bi[i] + ai[i] * br[i];
    ar[i] = re;
    ai[i] = im;
  }
  fft(ar, ai, true);
  const out = new Float32Array(needed);
  for (let i = 0; i < needed; i++) {
    out[i] = ar[i];
  }
  return out;
}

export class OnePole {
  constructor(sampleRate, cutoffHz, type = 'lowpass') {
    this.sampleRate = sampleRate;
    this.type = type;
    this.state = 0;
    this.setCutoff(cutoffHz);
  }

  setCutoff(cutoffHz) {
    const fc = clamp(cutoffHz, 1, this.sampleRate * 0.49);
    this.coefficient = Math.exp((-2 * Math.PI * fc) / this.sampleRate);
    this.cutoffHz = fc;
  }

  process(input) {
    this.state = (1 - this.coefficient) * input + this.coefficient * this.state;
    return this.type === 'highpass' ? input - this.state : this.state;
  }

  reset() {
    this.state = 0;
  }
}

export class DcBlocker {
  constructor(sampleRate, cutoffHz = 12) {
    this.r = Math.exp((-2 * Math.PI * cutoffHz) / sampleRate);
    this.xPrev = 0;
    this.yPrev = 0;
  }

  process(input) {
    const out = input - this.xPrev + this.r * this.yPrev;
    this.xPrev = input;
    this.yPrev = out;
    return out;
  }

  processBlock(buffer) {
    for (let i = 0; i < buffer.length; i++) {
      buffer[i] = this.process(buffer[i]);
    }
    return buffer;
  }

  reset() {
    this.xPrev = 0;
    this.yPrev = 0;
  }
}

export class Biquad {
  constructor(sampleRate) {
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
  }

  setCoefficients(b0, b1, b2, a0, a1, a2) {
    if (a0 === 0) {
      throw new RangeError('biquad a0 must be non-zero');
    }
    this.b0 = b0 / a0;
    this.b1 = b1 / a0;
    this.b2 = b2 / a0;
    this.a1 = a1 / a0;
    this.a2 = a2 / a0;
    return this;
  }

  design(type, frequency, q = 0.7071, gainDb = 0) {
    const sr = this.sampleRate;
    const f = clamp(frequency, 5, sr * 0.49);
    const w0 = (2 * Math.PI * f) / sr;
    const cosW = Math.cos(w0);
    const sinW = Math.sin(w0);
    const alpha = sinW / (2 * Math.max(q, 0.01));
    const bigA = Math.pow(10, gainDb / 40);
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
      case 'bandpassPeak':
        b0 = sinW / 2;
        b1 = 0;
        b2 = -sinW / 2;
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
        b0 = 1 + alpha * bigA;
        b1 = -2 * cosW;
        b2 = 1 - alpha * bigA;
        a0 = 1 + alpha / bigA;
        a1 = -2 * cosW;
        a2 = 1 - alpha / bigA;
        break;
      case 'lowshelf': {
        const shelfAlpha = (sinW / 2) * Math.sqrt((bigA + 1 / bigA) * (1 / Math.max(q, 0.01) - 1) + 2);
        const twoSqrtAAlpha = 2 * Math.sqrt(bigA) * shelfAlpha;
        b0 = bigA * (bigA + 1 - (bigA - 1) * cosW + twoSqrtAAlpha);
        b1 = 2 * bigA * (bigA - 1 - (bigA + 1) * cosW);
        b2 = bigA * (bigA + 1 - (bigA - 1) * cosW - twoSqrtAAlpha);
        a0 = bigA + 1 + (bigA - 1) * cosW + twoSqrtAAlpha;
        a1 = -2 * (bigA - 1 + (bigA + 1) * cosW);
        a2 = bigA + 1 + (bigA - 1) * cosW - twoSqrtAAlpha;
        break;
      }
      case 'highshelf': {
        const shelfAlpha = (sinW / 2) * Math.sqrt((bigA + 1 / bigA) * (1 / Math.max(q, 0.01) - 1) + 2);
        const twoSqrtAAlpha = 2 * Math.sqrt(bigA) * shelfAlpha;
        b0 = bigA * (bigA + 1 + (bigA - 1) * cosW + twoSqrtAAlpha);
        b1 = -2 * bigA * (bigA - 1 + (bigA + 1) * cosW);
        b2 = bigA * (bigA + 1 + (bigA - 1) * cosW - twoSqrtAAlpha);
        a0 = bigA + 1 - (bigA - 1) * cosW + twoSqrtAAlpha;
        a1 = 2 * (bigA - 1 - (bigA + 1) * cosW);
        a2 = bigA + 1 - (bigA - 1) * cosW - twoSqrtAAlpha;
        break;
      }
      default:
        throw new RangeError(`unknown biquad type ${type}`);
    }
    this.type = type;
    this.frequency = f;
    this.q = q;
    this.gainDb = gainDb;
    return this.setCoefficients(b0, b1, b2, a0, a1, a2);
  }

  static create(sampleRate, type, frequency, q, gainDb) {
    return new Biquad(sampleRate).design(type, frequency, q, gainDb);
  }

  process(input) {
    const out = this.b0 * input + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = input;
    this.y2 = this.y1;
    this.y1 = out;
    return out;
  }

  processBlock(buffer) {
    for (let i = 0; i < buffer.length; i++) {
      buffer[i] = this.process(buffer[i]);
    }
    return buffer;
  }

  magnitudeAt(frequency) {
    const w = (2 * Math.PI * frequency) / this.sampleRate;
    const cosW = Math.cos(w);
    const cos2W = Math.cos(2 * w);
    const sinW = Math.sin(w);
    const sin2W = Math.sin(2 * w);
    const numRe = this.b0 + this.b1 * cosW + this.b2 * cos2W;
    const numIm = -(this.b1 * sinW + this.b2 * sin2W);
    const denRe = 1 + this.a1 * cosW + this.a2 * cos2W;
    const denIm = -(this.a1 * sinW + this.a2 * sin2W);
    return Math.hypot(numRe, numIm) / Math.max(Math.hypot(denRe, denIm), 1e-12);
  }

  reset() {
    this.x1 = 0;
    this.x2 = 0;
    this.y1 = 0;
    this.y2 = 0;
  }
}

export class Resonator {
  constructor(sampleRate) {
    this.sampleRate = sampleRate;
    this.y1 = 0;
    this.y2 = 0;
    this.a = 0;
    this.b = 0;
    this.gain = 1;
    this.frequency = 500;
    this.bandwidth = 100;
  }

  set(frequency, bandwidth, gain = 1) {
    const f = clamp(frequency, 30, this.sampleRate * 0.48);
    const bw = clamp(bandwidth, 20, 2000);
    const r = Math.exp((-Math.PI * bw) / this.sampleRate);
    this.a = 2 * r * Math.cos((2 * Math.PI * f) / this.sampleRate);
    this.b = -r * r;
    this.gain = gain * (1 - this.a - this.b);
    this.frequency = f;
    this.bandwidth = bw;
    this.radius = r;
    return this;
  }

  process(input) {
    const out = this.gain * input + this.a * this.y1 + this.b * this.y2;
    this.y2 = this.y1;
    this.y1 = out;
    return out;
  }

  reset() {
    this.y1 = 0;
    this.y2 = 0;
  }
}

export class DelayLine {
  constructor(maxSamples) {
    this.buffer = new Float32Array(Math.max(1, Math.ceil(maxSamples)));
    this.writeIndex = 0;
  }

  write(value) {
    this.buffer[this.writeIndex] = value;
    this.writeIndex = (this.writeIndex + 1) % this.buffer.length;
  }

  read(delaySamples) {
    const delay = clamp(delaySamples, 0, this.buffer.length - 1);
    const whole = Math.floor(delay);
    const frac = delay - whole;
    const indexA = (this.writeIndex - 1 - whole + this.buffer.length * 2) % this.buffer.length;
    const indexB = (indexA - 1 + this.buffer.length) % this.buffer.length;
    return this.buffer[indexA] * (1 - frac) + this.buffer[indexB] * frac;
  }

  process(input, delaySamples) {
    this.write(input);
    return this.read(delaySamples);
  }

  clear() {
    this.buffer.fill(0);
    this.writeIndex = 0;
  }
}

export class CombFilter {
  constructor(sampleRate, delayMs, feedback, dampingHz = 4000) {
    this.delay = new DelayLine(Math.ceil((sampleRate * delayMs) / 1000) + 2);
    this.delaySamples = (sampleRate * delayMs) / 1000;
    this.feedback = clamp(feedback, -0.98, 0.98);
    this.damper = new OnePole(sampleRate, dampingHz, 'lowpass');
  }

  process(input) {
    const delayed = this.delay.read(this.delaySamples);
    const filtered = this.damper.process(delayed);
    this.delay.write(input + filtered * this.feedback);
    return delayed;
  }

  clear() {
    this.delay.clear();
    this.damper.reset();
  }
}

export class AllpassFilter {
  constructor(sampleRate, delayMs, gain) {
    this.delay = new DelayLine(Math.ceil((sampleRate * delayMs) / 1000) + 2);
    this.delaySamples = (sampleRate * delayMs) / 1000;
    this.gain = clamp(gain, -0.95, 0.95);
  }

  process(input) {
    const delayed = this.delay.read(this.delaySamples);
    const value = input + delayed * this.gain;
    this.delay.write(value);
    return delayed - value * this.gain;
  }

  clear() {
    this.delay.clear();
  }
}

export class AdsrEnvelope {
  constructor(sampleRate, options = {}) {
    this.sampleRate = sampleRate;
    this.attackSec = options.attack ?? 0.01;
    this.decaySec = options.decay ?? 0.08;
    this.sustainLevel = options.sustain ?? 0.8;
    this.releaseSec = options.release ?? 0.12;
    this.stage = 'idle';
    this.level = 0;
    this.stageSamples = 0;
    this.releaseStartLevel = 0;
  }

  noteOn() {
    this.stage = 'attack';
    this.stageSamples = 0;
  }

  noteOff() {
    if (this.stage !== 'idle') {
      this.stage = 'release';
      this.stageSamples = 0;
      this.releaseStartLevel = this.level;
    }
  }

  isActive() {
    return this.stage !== 'idle';
  }

  next() {
    this.stageSamples++;
    if (this.stage === 'attack') {
      const total = Math.max(1, this.attackSec * this.sampleRate);
      const t = clamp(this.stageSamples / total, 0, 1);
      this.level = 1 - Math.pow(1 - t, 2);
      if (t >= 1) {
        this.stage = 'decay';
        this.stageSamples = 0;
      }
    } else if (this.stage === 'decay') {
      const total = Math.max(1, this.decaySec * this.sampleRate);
      const t = clamp(this.stageSamples / total, 0, 1);
      this.level = lerp(1, this.sustainLevel, 1 - Math.exp(-3 * t));
      if (t >= 1) {
        this.stage = 'sustain';
        this.stageSamples = 0;
      }
    } else if (this.stage === 'sustain') {
      this.level = this.sustainLevel;
    } else if (this.stage === 'release') {
      const total = Math.max(1, this.releaseSec * this.sampleRate);
      const t = clamp(this.stageSamples / total, 0, 1);
      this.level = this.releaseStartLevel * Math.pow(1 - t, 2);
      if (t >= 1) {
        this.stage = 'idle';
        this.level = 0;
      }
    } else {
      this.level = 0;
    }
    return this.level;
  }
}

export function softClip(input, drive = 1) {
  return Math.tanh(input * drive) / Math.tanh(drive);
}

export function peakOf(buffer) {
  let peak = 0;
  for (let i = 0; i < buffer.length; i++) {
    const a = Math.abs(buffer[i]);
    if (a > peak) {
      peak = a;
    }
  }
  return peak;
}

export function rmsOf(buffer) {
  if (buffer.length === 0) {
    return 0;
  }
  let sum = 0;
  for (let i = 0; i < buffer.length; i++) {
    sum += buffer[i] * buffer[i];
  }
  return Math.sqrt(sum / buffer.length);
}

export function normalizePeak(buffer, targetPeak = 0.95) {
  const peak = peakOf(buffer);
  if (peak <= 0) {
    return buffer;
  }
  const gain = targetPeak / peak;
  for (let i = 0; i < buffer.length; i++) {
    buffer[i] *= gain;
  }
  return buffer;
}

export function applyFade(buffer, sampleRate, fadeInSec, fadeOutSec) {
  const fadeIn = Math.min(buffer.length, Math.round(fadeInSec * sampleRate));
  const fadeOut = Math.min(buffer.length, Math.round(fadeOutSec * sampleRate));
  for (let i = 0; i < fadeIn; i++) {
    buffer[i] *= 0.5 - 0.5 * Math.cos((Math.PI * i) / Math.max(fadeIn, 1));
  }
  for (let i = 0; i < fadeOut; i++) {
    const index = buffer.length - 1 - i;
    buffer[index] *= 0.5 - 0.5 * Math.cos((Math.PI * i) / Math.max(fadeOut, 1));
  }
  return buffer;
}

export function mixInto(destination, source, offsetSamples = 0, gain = 1) {
  const start = Math.max(0, Math.floor(offsetSamples));
  const count = Math.min(source.length, destination.length - start);
  for (let i = 0; i < count; i++) {
    destination[start + i] += source[i] * gain;
  }
  return destination;
}

export function resampleLinear(buffer, fromRate, toRate) {
  if (fromRate === toRate) {
    return Float32Array.from(buffer);
  }
  const outLength = Math.max(1, Math.round((buffer.length * toRate) / fromRate));
  const out = new Float32Array(outLength);
  const ratio = fromRate / toRate;
  for (let i = 0; i < outLength; i++) {
    const position = i * ratio;
    const index = Math.floor(position);
    const frac = position - index;
    const a = buffer[Math.min(index, buffer.length - 1)];
    const b = buffer[Math.min(index + 1, buffer.length - 1)];
    out[i] = a * (1 - frac) + b * frac;
  }
  return out;
}

export class SlewLimiter {
  constructor(sampleRate, timeMs) {
    this.coefficient = Math.exp(-1 / Math.max(1, (timeMs / 1000) * sampleRate));
    this.value = 0;
  }

  process(target) {
    this.value = target + this.coefficient * (this.value - target);
    return this.value;
  }

  setImmediate(value) {
    this.value = value;
  }
}
