import { TAU, clamp, gainToDb, nextPowerOfTwo, isPowerOfTwo } from './util.mjs';
export function fft(real, imag, inverse = false) {
  const n = real.length;
  if (!isPowerOfTwo(n)) throw new RangeError(`FFT size must be a power of two, got ${n}`);
  if (imag.length !== n) throw new RangeError('real and imag lengths differ');
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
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
  for (let size = 2; size <= n; size *= 2) {
    const half = size / 2;
    const angleStep = (sign * TAU) / size;
    for (let start = 0; start < n; start += size) {
      for (let k = 0; k < half; k++) {
        const angle = angleStep * k;
        const wr = Math.cos(angle);
        const wi = Math.sin(angle);
        const even = start + k;
        const odd = start + k + half;
        const or = real[odd] * wr - imag[odd] * wi;
        const oi = real[odd] * wi + imag[odd] * wr;
        real[odd] = real[even] - or;
        imag[odd] = imag[even] - oi;
        real[even] += or;
        imag[even] += oi;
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
export function ifft(real, imag) {
  return fft(real, imag, true);
}
export const WINDOW_TYPES = Object.freeze(['rectangular', 'hann', 'hamming', 'blackman', 'bartlett', 'flattop']);
export function windowCoefficient(type, i, n) {
  if (n <= 1) return 1;
  const x = i / (n - 1);
  switch (type) {
    case 'rectangular': return 1;
    case 'hann': return 0.5 * (1 - Math.cos(TAU * x));
    case 'hamming': return 0.54 - 0.46 * Math.cos(TAU * x);
    case 'bartlett': return 1 - Math.abs(2 * x - 1);
    case 'blackman':
      return 0.42 - 0.5 * Math.cos(TAU * x) + 0.08 * Math.cos(2 * TAU * x);
    case 'flattop':
      return 0.21557895 - 0.41663158 * Math.cos(TAU * x)
        + 0.277263158 * Math.cos(2 * TAU * x)
        - 0.083578947 * Math.cos(3 * TAU * x)
        + 0.006947368 * Math.cos(4 * TAU * x);
    default: throw new RangeError(`unknown window: ${type}`);
  }
}
export function applyWindow(buffer, type = 'hann') {
  const out = new Float64Array(buffer.length);
  for (let i = 0; i < buffer.length; i++) out[i] = buffer[i] * windowCoefficient(type, i, buffer.length);
  return out;
}
export function magnitudeSpectrum(buffer, options = {}) {
  const window = options.window ?? 'hann';
  const size = options.size ?? nextPowerOfTwo(buffer.length);
  const real = new Float64Array(size);
  const imag = new Float64Array(size);
  const n = Math.min(buffer.length, size);
  let windowSum = 0;
  for (let i = 0; i < n; i++) {
    const w = windowCoefficient(window, i, n);
    windowSum += w;
    real[i] = buffer[i] * w;
  }
  fft(real, imag, false);
  const half = size / 2;
  const magnitudes = new Float64Array(half);
  const scale = windowSum > 0 ? 2 / windowSum : 1;
  for (let i = 0; i < half; i++) {
    magnitudes[i] = Math.hypot(real[i], imag[i]) * scale;
  }
  if (half > 0) magnitudes[0] *= 0.5;
  return { magnitudes, size, binHz: (options.sampleRate ?? 48000) / size };
}
export function spectrumDb(buffer, options = {}) {
  const spec = magnitudeSpectrum(buffer, options);
  const db = new Float64Array(spec.magnitudes.length);
  for (let i = 0; i < db.length; i++) {
    db[i] = spec.magnitudes[i] <= 0 ? -120 : Math.max(-120, gainToDb(spec.magnitudes[i]));
  }
  return { db, magnitudes: spec.magnitudes, size: spec.size, binHz: spec.binHz };
}
export function peakFrequency(buffer, sampleRate = 48000, options = {}) {
  const spec = magnitudeSpectrum(buffer, { ...options, sampleRate });
  let bestBin = 1;
  let bestMag = 0;
  for (let i = 1; i < spec.magnitudes.length; i++) {
    if (spec.magnitudes[i] > bestMag) {
      bestMag = spec.magnitudes[i];
      bestBin = i;
    }
  }
  const prev = spec.magnitudes[bestBin - 1] ?? bestMag;
  const next = spec.magnitudes[bestBin + 1] ?? bestMag;
  const denom = prev - 2 * bestMag + next;
  const offset = denom === 0 ? 0 : 0.5 * (prev - next) / denom;
  return {
    frequency: (bestBin + clamp(offset, -0.5, 0.5)) * spec.binHz,
    magnitude: bestMag,
    bin: bestBin,
    binHz: spec.binHz,
  };
}
export function harmonicMagnitudes(buffer, fundamentalHz, sampleRate = 48000, count = 10) {
  const spec = magnitudeSpectrum(buffer, { sampleRate, window: 'hann' });
  const harmonics = [];
  for (let h = 1; h <= count; h++) {
    const freq = fundamentalHz * h;
    if (freq >= sampleRate / 2) break;
    const bin = Math.round(freq / spec.binHz);
    let best = 0;
    for (let b = Math.max(0, bin - 1); b <= Math.min(spec.magnitudes.length - 1, bin + 1); b++) {
      if (spec.magnitudes[b] > best) best = spec.magnitudes[b];
    }
    harmonics.push({ harmonic: h, frequency: freq, magnitude: best, db: best <= 0 ? -120 : gainToDb(best) });
  }
  return harmonics;
}
export function totalHarmonicDistortion(buffer, fundamentalHz, sampleRate = 48000, harmonics = 10) {
  const levels = harmonicMagnitudes(buffer, fundamentalHz, sampleRate, harmonics);
  if (levels.length === 0 || levels[0].magnitude === 0) {
    return { thd: 0, thdPercent: 0, thdDb: -Infinity, harmonics: levels, fundamental: fundamentalHz };
  }
  let sumSquares = 0;
  for (let i = 1; i < levels.length; i++) sumSquares += levels[i].magnitude ** 2;
  const thd = Math.sqrt(sumSquares) / levels[0].magnitude;
  return {
    thd,
    thdPercent: thd * 100,
    thdDb: thd <= 0 ? -Infinity : gainToDb(thd),
    harmonics: levels,
    fundamental: fundamentalHz,
  };
}
export function signalToNoiseDb(signal, noiseFloorDb = -90) {
  let sum = 0;
  for (let i = 0; i < signal.length; i++) sum += signal[i] * signal[i];
  const rms = signal.length ? Math.sqrt(sum / signal.length) : 0;
  if (rms === 0) return -Infinity;
  return gainToDb(rms) - noiseFloorDb;
}
export function spectralCentroid(buffer, sampleRate = 48000) {
  const spec = magnitudeSpectrum(buffer, { sampleRate });
  let weighted = 0;
  let total = 0;
  for (let i = 0; i < spec.magnitudes.length; i++) {
    weighted += i * spec.binHz * spec.magnitudes[i];
    total += spec.magnitudes[i];
  }
  return total === 0 ? 0 : weighted / total;
}
export function spectralRolloff(buffer, sampleRate = 48000, fraction = 0.85) {
  const spec = magnitudeSpectrum(buffer, { sampleRate });
  let total = 0;
  for (let i = 0; i < spec.magnitudes.length; i++) total += spec.magnitudes[i];
  const target = total * clamp(fraction, 0, 1);
  let cumulative = 0;
  for (let i = 0; i < spec.magnitudes.length; i++) {
    cumulative += spec.magnitudes[i];
    if (cumulative >= target) return i * spec.binHz;
  }
  return sampleRate / 2;
}
export function bandEnergy(buffer, sampleRate, lowHz, highHz) {
  const spec = magnitudeSpectrum(buffer, { sampleRate });
  let energy = 0;
  let total = 0;
  for (let i = 0; i < spec.magnitudes.length; i++) {
    const e = spec.magnitudes[i] ** 2;
    total += e;
    const freq = i * spec.binHz;
    if (freq >= lowHz && freq <= highHz) energy += e;
  }
  return { energy, fraction: total === 0 ? 0 : energy / total, db: energy <= 0 ? -120 : 10 * Math.log10(energy) };
}
export function octaveBandLevels(buffer, sampleRate = 48000) {
  const centers = [31.5, 63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
  return centers.map((center) => {
    const low = center / Math.SQRT2;
    const high = center * Math.SQRT2;
    const result = bandEnergy(buffer, sampleRate, low, high);
    return { center, low, high, fraction: result.fraction, db: result.db };
  });
}
export function spectrogram(buffer, options = {}) {
  const frameSize = options.frameSize ?? 1024;
  const hop = options.hop ?? frameSize / 2;
  const sampleRate = options.sampleRate ?? 48000;
  const frames = [];
  for (let start = 0; start + frameSize <= buffer.length; start += hop) {
    const frame = buffer.subarray(start, start + frameSize);
    const spec = spectrumDb(frame, { sampleRate, window: options.window ?? 'hann', size: frameSize });
    frames.push({ time: start / sampleRate, db: spec.db, binHz: spec.binHz });
  }
  return frames;
}
export function fftConvolve(signal, impulse) {
  const size = nextPowerOfTwo(signal.length + impulse.length - 1);
  const sr = new Float64Array(size);
  const si = new Float64Array(size);
  const ir = new Float64Array(size);
  const ii = new Float64Array(size);
  for (let i = 0; i < signal.length; i++) sr[i] = signal[i];
  for (let i = 0; i < impulse.length; i++) ir[i] = impulse[i];
  fft(sr, si, false);
  fft(ir, ii, false);
  for (let i = 0; i < size; i++) {
    const re = sr[i] * ir[i] - si[i] * ii[i];
    const im = sr[i] * ii[i] + si[i] * ir[i];
    sr[i] = re;
    si[i] = im;
  }
  fft(sr, si, true);
  const length = signal.length + impulse.length - 1;
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) out[i] = sr[i];
  return out;
}
export function directConvolve(signal, impulse) {
  const length = signal.length + impulse.length - 1;
  const out = new Float32Array(Math.max(0, length));
  for (let i = 0; i < signal.length; i++) {
    const s = signal[i];
    if (s === 0) continue;
    for (let j = 0; j < impulse.length; j++) {
      out[i + j] += s * impulse[j];
    }
  }
  return out;
}
export function analyzeBuffer(buffer, sampleRate = 48000) {
  let peak = 0;
  let sumSquares = 0;
  let crossings = 0;
  for (let i = 0; i < buffer.length; i++) {
    const a = Math.abs(buffer[i]);
    if (a > peak) peak = a;
    sumSquares += buffer[i] * buffer[i];
    if (i > 0 && ((buffer[i - 1] < 0 && buffer[i] >= 0) || (buffer[i - 1] >= 0 && buffer[i] < 0))) crossings++;
  }
  const rms = buffer.length ? Math.sqrt(sumSquares / buffer.length) : 0;
  const peakInfo = buffer.length >= 64 ? peakFrequency(buffer, sampleRate) : { frequency: 0, magnitude: 0 };
  return {
    length: buffer.length,
    durationSeconds: buffer.length / sampleRate,
    peak,
    peakDb: peak <= 0 ? -Infinity : gainToDb(peak),
    rms,
    rmsDb: rms <= 0 ? -Infinity : gainToDb(rms),
    crestDb: rms > 0 && peak > 0 ? gainToDb(peak / rms) : 0,
    zeroCrossingRate: buffer.length > 1 ? crossings / (buffer.length - 1) : 0,
    dominantFrequency: peakInfo.frequency,
    spectralCentroid: buffer.length >= 64 ? spectralCentroid(buffer, sampleRate) : 0,
    spectralRolloff: buffer.length >= 64 ? spectralRolloff(buffer, sampleRate) : 0,
  };
}
export class SpectrumAnalyzer {
  constructor(sampleRate = 48000, fftSize = 2048) {
    this.sampleRate = sampleRate;
    this.fftSize = isPowerOfTwo(fftSize) ? fftSize : nextPowerOfTwo(fftSize);
    this.history = new Float32Array(this.fftSize);
    this.writePos = 0;
    this.smoothing = 0.7;
    this.smoothed = null;
  }
  setSmoothing(value) {
    this.smoothing = clamp(value, 0, 0.99);
    return this;
  }
  push(buffer) {
    for (let i = 0; i < buffer.length; i++) {
      this.history[this.writePos] = buffer[i];
      this.writePos = (this.writePos + 1) % this.fftSize;
    }
    return this;
  }
  orderedBuffer() {
    const out = new Float32Array(this.fftSize);
    for (let i = 0; i < this.fftSize; i++) {
      out[i] = this.history[(this.writePos + i) % this.fftSize];
    }
    return out;
  }
  analyze() {
    const spec = spectrumDb(this.orderedBuffer(), { sampleRate: this.sampleRate, size: this.fftSize });
    if (this.smoothed === null || this.smoothed.length !== spec.db.length) {
      this.smoothed = new Float64Array(spec.db);
    } else {
      for (let i = 0; i < spec.db.length; i++) {
        this.smoothed[i] = this.smoothed[i] * this.smoothing + spec.db[i] * (1 - this.smoothing);
      }
    }
    return { db: this.smoothed, binHz: spec.binHz, size: spec.size };
  }
  reset() {
    this.history.fill(0);
    this.writePos = 0;
    this.smoothed = null;
  }
}
