import { TAU, assertSampleRate, clamp, isPowerOfTwo, linToDb } from "./util.mjs";

export const WINDOW_TYPES = [
  "rectangular",
  "hann",
  "hamming",
  "blackman",
  "blackmanHarris",
  "bartlett",
  "flattop",
  "kaiser",
];

export function windowValue(type, i, n, beta = 8.6) {
  if (n <= 1) return 1;
  const t = i / (n - 1);
  const phase = TAU * t;
  switch (type) {
    case "rectangular":
      return 1;
    case "hann":
      return 0.5 - 0.5 * Math.cos(phase);
    case "hamming":
      return 0.54 - 0.46 * Math.cos(phase);
    case "blackman":
      return 0.42 - 0.5 * Math.cos(phase) + 0.08 * Math.cos(2 * phase);
    case "blackmanHarris":
      return (
        0.35875 -
        0.48829 * Math.cos(phase) +
        0.14128 * Math.cos(2 * phase) -
        0.01168 * Math.cos(3 * phase)
      );
    case "bartlett":
      return 1 - Math.abs(2 * t - 1);
    case "flattop":
      return (
        0.21557895 -
        0.41663158 * Math.cos(phase) +
        0.277263158 * Math.cos(2 * phase) -
        0.083578947 * Math.cos(3 * phase) +
        0.006947368 * Math.cos(4 * phase)
      );
    case "kaiser": {
      const r = 2 * t - 1;
      const arg = beta * Math.sqrt(Math.max(0, 1 - r * r));
      return besselI0(arg) / besselI0(beta);
    }
    default:
      throw new RangeError(`unknown window ${type}`);
  }
}

export function besselI0(x) {
  let sum = 1;
  let term = 1;
  const half = x / 2;
  for (let k = 1; k < 40; k++) {
    term *= (half / k) * (half / k);
    sum += term;
    if (term < 1e-14 * sum) break;
  }
  return sum;
}

export function makeWindow(type, n, beta = 8.6) {
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) out[i] = windowValue(type, i, n, beta);
  return out;
}

export function windowCoherentGain(type, n = 4096) {
  const w = makeWindow(type, n);
  let sum = 0;
  for (let i = 0; i < n; i++) sum += w[i];
  return sum / n;
}

export function applyWindow(input, type = "hann") {
  const n = input.length;
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) out[i] = input[i] * windowValue(type, i, n);
  return out;
}

export class FFT {
  constructor(size) {
    if (!isPowerOfTwo(size) || size < 2) {
      throw new RangeError("FFT size must be a power of two >= 2");
    }
    this.size = size;
    this.rev = new Uint32Array(size);
    this.cosTable = new Float64Array(size / 2);
    this.sinTable = new Float64Array(size / 2);
    const bits = Math.log2(size);
    for (let i = 0; i < size; i++) {
      let r = 0;
      let v = i;
      for (let b = 0; b < bits; b++) {
        r = (r << 1) | (v & 1);
        v >>= 1;
      }
      this.rev[i] = r;
    }
    for (let i = 0; i < size / 2; i++) {
      const angle = (-TAU * i) / size;
      this.cosTable[i] = Math.cos(angle);
      this.sinTable[i] = Math.sin(angle);
    }
    this.real = new Float64Array(size);
    this.imag = new Float64Array(size);
  }

  transform(inputReal, inputImag = null) {
    const n = this.size;
    if (inputReal.length !== n) throw new RangeError("FFT input length mismatch");
    const re = this.real;
    const im = this.imag;
    for (let i = 0; i < n; i++) {
      const j = this.rev[i];
      re[j] = inputReal[i];
      im[j] = inputImag ? inputImag[i] : 0;
    }
    this.butterflies(re, im, false);
    return { real: Float64Array.from(re), imag: Float64Array.from(im) };
  }

  inverse(inputReal, inputImag) {
    const n = this.size;
    if (inputReal.length !== n || inputImag.length !== n) {
      throw new RangeError("IFFT input length mismatch");
    }
    const re = new Float64Array(n);
    const im = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const j = this.rev[i];
      re[j] = inputReal[i];
      im[j] = -inputImag[i];
    }
    this.butterflies(re, im, false);
    for (let i = 0; i < n; i++) {
      re[i] /= n;
      im[i] = -im[i] / n;
    }
    return { real: re, imag: im };
  }

  butterflies(re, im, inverse) {
    const n = this.size;
    for (let len = 2; len <= n; len <<= 1) {
      const half = len >> 1;
      const step = n / len;
      for (let start = 0; start < n; start += len) {
        for (let k = 0; k < half; k++) {
          const tw = k * step;
          const wr = this.cosTable[tw];
          const wi = inverse ? -this.sinTable[tw] : this.sinTable[tw];
          const a = start + k;
          const b = start + k + half;
          const br = re[b] * wr - im[b] * wi;
          const bi = re[b] * wi + im[b] * wr;
          re[b] = re[a] - br;
          im[b] = im[a] - bi;
          re[a] += br;
          im[a] += bi;
        }
      }
    }
  }

  magnitudeSpectrum(input, window = "hann") {
    const windowed = window === "rectangular" ? Float64Array.from(input) : applyWindow(input, window);
    const { real, imag } = this.transform(windowed);
    const bins = this.size / 2 + 1;
    const mag = new Float64Array(bins);
    const gain = windowCoherentGain(window, this.size);
    const scale = 2 / (this.size * gain);
    for (let i = 0; i < bins; i++) {
      const m = Math.hypot(real[i], imag[i]) * scale;
      mag[i] = i === 0 || i === bins - 1 ? m / 2 : m;
    }
    return mag;
  }

  powerSpectrum(input, window = "hann") {
    const mag = this.magnitudeSpectrum(input, window);
    const out = new Float64Array(mag.length);
    for (let i = 0; i < mag.length; i++) out[i] = mag[i] * mag[i];
    return out;
  }

  magnitudeDbSpectrum(input, window = "hann", floorDb = -120) {
    const mag = this.magnitudeSpectrum(input, window);
    const out = new Float64Array(mag.length);
    for (let i = 0; i < mag.length; i++) out[i] = linToDb(mag[i], floorDb);
    return out;
  }

  phaseSpectrum(input, window = "rectangular") {
    const windowed = window === "rectangular" ? Float64Array.from(input) : applyWindow(input, window);
    const { real, imag } = this.transform(windowed);
    const bins = this.size / 2 + 1;
    const phase = new Float64Array(bins);
    for (let i = 0; i < bins; i++) phase[i] = Math.atan2(imag[i], real[i]);
    return phase;
  }
}

const fftCache = new Map();
export function getFFT(size) {
  let fft = fftCache.get(size);
  if (!fft) {
    fft = new FFT(size);
    fftCache.set(size, fft);
  }
  return fft;
}

export function fftReal(input) {
  return getFFT(input.length).transform(input);
}

export function ifftReal(real, imag) {
  return getFFT(real.length).inverse(real, imag).real;
}

export function binFrequency(bin, fftSize, sampleRate) {
  assertSampleRate(sampleRate);
  return (bin * sampleRate) / fftSize;
}

export function frequencyToBin(freq, fftSize, sampleRate) {
  assertSampleRate(sampleRate);
  return (freq * fftSize) / sampleRate;
}

export function nearestBin(freq, fftSize, sampleRate) {
  return clamp(Math.round(frequencyToBin(freq, fftSize, sampleRate)), 0, fftSize / 2);
}

export function parabolicPeakInterpolation(mag, bin) {
  if (bin <= 0 || bin >= mag.length - 1) {
    return { bin, offset: 0, magnitude: mag[bin] ?? 0 };
  }
  const a = Math.log(Math.max(mag[bin - 1], 1e-15));
  const b = Math.log(Math.max(mag[bin], 1e-15));
  const c = Math.log(Math.max(mag[bin + 1], 1e-15));
  const denom = a - 2 * b + c;
  const offset = denom === 0 ? 0 : (0.5 * (a - c)) / denom;
  const magnitude = Math.exp(b - 0.25 * (a - c) * offset);
  return { bin: bin + offset, offset, magnitude };
}

export function findSpectralPeaks(mag, options = {}) {
  const thresholdDb = options.thresholdDb ?? -60;
  const maxPeaks = options.maxPeaks ?? 32;
  const minDistance = options.minDistanceBins ?? 2;
  let peak = 0;
  for (let i = 0; i < mag.length; i++) if (mag[i] > peak) peak = mag[i];
  if (peak <= 0) return [];
  const floor = peak * Math.pow(10, thresholdDb / 20);
  const candidates = [];
  for (let i = 1; i < mag.length - 1; i++) {
    if (mag[i] > mag[i - 1] && mag[i] >= mag[i + 1] && mag[i] >= floor) {
      const interp = parabolicPeakInterpolation(mag, i);
      candidates.push({ bin: interp.bin, index: i, magnitude: interp.magnitude });
    }
  }
  candidates.sort((x, y) => y.magnitude - x.magnitude);
  const chosen = [];
  for (const cand of candidates) {
    let tooClose = false;
    for (const other of chosen) {
      if (Math.abs(other.index - cand.index) < minDistance) tooClose = true;
    }
    if (!tooClose) chosen.push(cand);
    if (chosen.length >= maxPeaks) break;
  }
  chosen.sort((x, y) => x.bin - y.bin);
  return chosen;
}

export function dominantFrequency(input, sampleRate, window = "hann") {
  assertSampleRate(sampleRate);
  const fft = getFFT(input.length);
  const mag = fft.magnitudeSpectrum(input, window);
  let best = 1;
  for (let i = 2; i < mag.length; i++) if (mag[i] > mag[best]) best = i;
  const interp = parabolicPeakInterpolation(mag, best);
  return {
    frequency: (interp.bin * sampleRate) / input.length,
    magnitude: interp.magnitude,
    bin: interp.bin,
  };
}

export function spectralCentroid(mag, sampleRate, fftSize) {
  let weighted = 0;
  let total = 0;
  for (let i = 0; i < mag.length; i++) {
    const f = (i * sampleRate) / fftSize;
    weighted += f * mag[i];
    total += mag[i];
  }
  return total > 0 ? weighted / total : 0;
}

export function spectralRolloff(mag, sampleRate, fftSize, fraction = 0.85) {
  let total = 0;
  for (let i = 0; i < mag.length; i++) total += mag[i] * mag[i];
  const target = total * fraction;
  let acc = 0;
  for (let i = 0; i < mag.length; i++) {
    acc += mag[i] * mag[i];
    if (acc >= target) return (i * sampleRate) / fftSize;
  }
  return sampleRate / 2;
}

export function spectralFlatness(mag) {
  if (mag.length === 0) return 0;
  let logSum = 0;
  let sum = 0;
  for (let i = 0; i < mag.length; i++) {
    const m = Math.max(mag[i], 1e-15);
    logSum += Math.log(m);
    sum += m;
  }
  const geo = Math.exp(logSum / mag.length);
  const arith = sum / mag.length;
  return arith > 0 ? geo / arith : 0;
}

export function convolveFft(a, b) {
  const need = a.length + b.length - 1;
  let size = 1;
  while (size < need) size <<= 1;
  const fft = getFFT(size);
  const ar = new Float64Array(size);
  const br = new Float64Array(size);
  ar.set(a);
  br.set(b);
  const fa = fft.transform(ar);
  const fb = fft.transform(br);
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  for (let i = 0; i < size; i++) {
    re[i] = fa.real[i] * fb.real[i] - fa.imag[i] * fb.imag[i];
    im[i] = fa.real[i] * fb.imag[i] + fa.imag[i] * fb.real[i];
  }
  const conv = fft.inverse(re, im).real;
  return Float32Array.from(conv.subarray(0, need));
}

export function convolveDirect(a, b) {
  const out = new Float32Array(a.length + b.length - 1);
  for (let i = 0; i < a.length; i++) {
    if (a[i] === 0) continue;
    for (let j = 0; j < b.length; j++) out[i + j] += a[i] * b[j];
  }
  return out;
}

export function overlapAddFilter(input, impulse) {
  const full = convolveFft(input, impulse);
  return full.subarray(0, input.length);
}

export function stft(input, options = {}) {
  const fftSize = options.fftSize ?? 2048;
  const hop = options.hopSize ?? fftSize / 4;
  const window = options.window ?? "hann";
  if (!isPowerOfTwo(fftSize)) throw new RangeError("fftSize power of two");
  if (!(hop > 0)) throw new RangeError("hopSize>0");
  const fft = getFFT(fftSize);
  const frames = [];
  const frame = new Float64Array(fftSize);
  for (let start = 0; start + fftSize <= input.length; start += hop) {
    for (let i = 0; i < fftSize; i++) frame[i] = input[start + i];
    frames.push({
      start,
      magnitude: fft.magnitudeSpectrum(frame, window),
      phase: fft.phaseSpectrum(frame, window),
    });
  }
  return frames;
}

export function goertzel(input, freq, sampleRate) {
  assertSampleRate(sampleRate);
  const omega = (TAU * freq) / sampleRate;
  const coeff = 2 * Math.cos(omega);
  let s1 = 0;
  let s2 = 0;
  for (let i = 0; i < input.length; i++) {
    const s = input[i] + coeff * s1 - s2;
    s2 = s1;
    s1 = s;
  }
  const power = s1 * s1 + s2 * s2 - coeff * s1 * s2;
  return {
    power,
    magnitude: (2 * Math.sqrt(Math.max(power, 0))) / Math.max(input.length, 1),
  };
}
