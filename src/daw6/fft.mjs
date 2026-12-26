import { clamp, TAU } from "./util.mjs";
export function isPowerOfTwo(n) {
  return Number.isInteger(n) && n > 0 && (n & (n - 1)) === 0;
}
export function nextPowerOfTwo(n) {
  let p = 1;
  while (p < n) p *= 2;
  return p;
}
export function fft(real, imag, inverse = false) {
  const n = real.length;
  if (!isPowerOfTwo(n)) throw new RangeError("fft size must be a power of two");
  if (imag.length !== n) throw new RangeError("real/imag length mismatch");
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
  for (let length = 2; length <= n; length *= 2) {
    const angle = ((inverse ? TAU : -TAU) / length);
    const wRe = Math.cos(angle);
    const wIm = Math.sin(angle);
    const half = length / 2;
    for (let i = 0; i < n; i += length) {
      let curRe = 1;
      let curIm = 0;
      for (let j = 0; j < half; j++) {
        const uRe = real[i + j];
        const uIm = imag[i + j];
        const vRe0 = real[i + j + half];
        const vIm0 = imag[i + j + half];
        const vRe = vRe0 * curRe - vIm0 * curIm;
        const vIm = vRe0 * curIm + vIm0 * curRe;
        real[i + j] = uRe + vRe;
        imag[i + j] = uIm + vIm;
        real[i + j + half] = uRe - vRe;
        imag[i + j + half] = uIm - vIm;
        const nextRe = curRe * wRe - curIm * wIm;
        curIm = curRe * wIm + curIm * wRe;
        curRe = nextRe;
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
export function windowFunction(name, n) {
  const out = new Float64Array(n);
  if (n === 1) {
    out[0] = 1;
    return out;
  }
  for (let i = 0; i < n; i++) {
    const phase = i / (n - 1);
    if (name === "hann") out[i] = 0.5 - 0.5 * Math.cos(TAU * phase);
    else if (name === "hamming") out[i] = 0.54 - 0.46 * Math.cos(TAU * phase);
    else if (name === "blackman") {
      out[i] = 0.42 - 0.5 * Math.cos(TAU * phase) + 0.08 * Math.cos(2 * TAU * phase);
    } else if (name === "bartlett") out[i] = 1 - Math.abs(2 * phase - 1);
    else if (name === "rectangular") out[i] = 1;
    else throw new RangeError(`unknown window ${name}`);
  }
  return out;
}
export function magnitudeSpectrum(buffer, { fftSize = 2048, window = "hann", offset = 0 } = {}) {
  if (!isPowerOfTwo(fftSize)) throw new RangeError("fftSize must be a power of two");
  const real = new Float64Array(fftSize);
  const imag = new Float64Array(fftSize);
  const win = windowFunction(window, fftSize);
  for (let i = 0; i < fftSize; i++) {
    const sample = offset + i < buffer.length ? buffer[offset + i] : 0;
    real[i] = sample * win[i];
  }
  fft(real, imag, false);
  const bins = fftSize / 2 + 1;
  const magnitudes = new Float64Array(bins);
  const phases = new Float64Array(bins);
  for (let i = 0; i < bins; i++) {
    magnitudes[i] = Math.hypot(real[i], imag[i]) / (fftSize / 2);
    phases[i] = Math.atan2(imag[i], real[i]);
  }
  return { magnitudes, phases, fftSize };
}
export function peakFrequency(buffer, sampleRate, options = {}) {
  const { magnitudes, fftSize } = magnitudeSpectrum(buffer, options);
  let bestBin = 1;
  for (let i = 2; i < magnitudes.length; i++) {
    if (magnitudes[i] > magnitudes[bestBin]) bestBin = i;
  }
  const alpha = magnitudes[bestBin - 1] || 0;
  const beta = magnitudes[bestBin];
  const gamma = magnitudes[bestBin + 1] || 0;
  const denominator = alpha - 2 * beta + gamma;
  const shift = denominator === 0 ? 0 : 0.5 * (alpha - gamma) / denominator;
  return {
    frequency: ((bestBin + clamp(shift, -0.5, 0.5)) * sampleRate) / fftSize,
    magnitude: beta,
    bin: bestBin,
  };
}
export function spectralCentroid(buffer, sampleRate, options = {}) {
  const { magnitudes, fftSize } = magnitudeSpectrum(buffer, options);
  let weighted = 0;
  let total = 0;
  for (let i = 0; i < magnitudes.length; i++) {
    const freq = (i * sampleRate) / fftSize;
    weighted += freq * magnitudes[i];
    total += magnitudes[i];
  }
  return total > 0 ? weighted / total : 0;
}
export function spectralRolloff(buffer, sampleRate, fraction = 0.85, options = {}) {
  const { magnitudes, fftSize } = magnitudeSpectrum(buffer, options);
  let total = 0;
  for (const magnitude of magnitudes) total += magnitude;
  let cumulative = 0;
  for (let i = 0; i < magnitudes.length; i++) {
    cumulative += magnitudes[i];
    if (cumulative >= total * fraction) return (i * sampleRate) / fftSize;
  }
  return sampleRate / 2;
}
export function spectralFlatness(buffer, options = {}) {
  const { magnitudes } = magnitudeSpectrum(buffer, options);
  let logSum = 0;
  let sum = 0;
  let count = 0;
  for (let i = 1; i < magnitudes.length; i++) {
    const value = Math.max(magnitudes[i], 1e-12);
    logSum += Math.log(value);
    sum += value;
    count++;
  }
  const geometric = Math.exp(logSum / count);
  const arithmetic = sum / count;
  return arithmetic > 0 ? geometric / arithmetic : 0;
}
export function harmonicAmplitudes(buffer, sampleRate, fundamental, harmonics = 8, options = {}) {
  const { magnitudes, fftSize } = magnitudeSpectrum(buffer, options);
  const out = [];
  for (let h = 1; h <= harmonics; h++) {
    const freq = fundamental * h;
    if (freq >= sampleRate / 2) {
      out.push(0);
      continue;
    }
    const bin = Math.round((freq * fftSize) / sampleRate);
    let best = 0;
    for (let i = Math.max(0, bin - 1); i <= Math.min(magnitudes.length - 1, bin + 1); i++) {
      best = Math.max(best, magnitudes[i]);
    }
    out.push(best);
  }
  return out;
}
export function spectrogram(buffer, { fftSize = 1024, hop = 512, window = "hann" } = {}) {
  const frames = [];
  for (let offset = 0; offset + fftSize <= buffer.length; offset += hop) {
    const frame = magnitudeSpectrum(buffer, { fftSize, window, offset });
    frames.push({ offset, magnitudes: frame.magnitudes });
  }
  return frames;
}
export function autocorrelationPitch(buffer, sampleRate, { minFreq = 30, maxFreq = 2000 } = {}) {
  const minLag = Math.max(2, Math.floor(sampleRate / maxFreq));
  const maxLag = Math.min(buffer.length - 1, Math.ceil(sampleRate / minFreq));
  if (maxLag <= minLag) return { frequency: 0, confidence: 0, lag: 0 };
  let mean = 0;
  for (let i = 0; i < buffer.length; i++) mean += buffer[i];
  mean /= buffer.length;
  const correlations = new Float64Array(maxLag + 1);
  let energy = 0;
  for (let i = 0; i < buffer.length; i++) energy += (buffer[i] - mean) ** 2;
  if (energy <= 0) return { frequency: 0, confidence: 0, lag: 0 };
  for (let lag = minLag; lag <= maxLag; lag++) {
    let sum = 0;
    const limit = buffer.length - lag;
    for (let i = 0; i < limit; i++) sum += (buffer[i] - mean) * (buffer[i + lag] - mean);
    correlations[lag] = sum / energy;
  }
  let bestLag = minLag;
  for (let lag = minLag + 1; lag <= maxLag; lag++) {
    if (correlations[lag] > correlations[bestLag]) bestLag = lag;
  }
  while (bestLag > minLag && correlations[bestLag - 1] > correlations[bestLag] * 0.98) bestLag--;
  const alpha = correlations[bestLag - 1] || 0;
  const beta = correlations[bestLag];
  const gamma = correlations[bestLag + 1] || 0;
  const denominator = alpha - 2 * beta + gamma;
  const shift = denominator === 0 ? 0 : clamp(0.5 * (alpha - gamma) / denominator, -0.5, 0.5);
  return {
    frequency: sampleRate / (bestLag + shift),
    confidence: clamp(beta, 0, 1),
    lag: bestLag + shift,
  };
}
export function zeroCrossingRate(buffer, sampleRate) {
  if (buffer.length < 2) return 0;
  let crossings = 0;
  for (let i = 1; i < buffer.length; i++) {
    if ((buffer[i - 1] >= 0 && buffer[i] < 0) || (buffer[i - 1] < 0 && buffer[i] >= 0)) crossings++;
  }
  return crossings / (buffer.length / sampleRate);
}
export function convolveFft(signal, impulse) {
  const size = nextPowerOfTwo(signal.length + impulse.length - 1);
  const aRe = new Float64Array(size);
  const aIm = new Float64Array(size);
  const bRe = new Float64Array(size);
  const bIm = new Float64Array(size);
  aRe.set(signal);
  bRe.set(impulse);
  fft(aRe, aIm, false);
  fft(bRe, bIm, false);
  for (let i = 0; i < size; i++) {
    const re = aRe[i] * bRe[i] - aIm[i] * bIm[i];
    const im = aRe[i] * bIm[i] + aIm[i] * bRe[i];
    aRe[i] = re;
    aIm[i] = im;
  }
  fft(aRe, aIm, true);
  const length = signal.length + impulse.length - 1;
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) out[i] = aRe[i];
  return out;
}
export function convolveDirect(signal, impulse) {
  const out = new Float32Array(signal.length + impulse.length - 1);
  for (let i = 0; i < signal.length; i++) {
    if (signal[i] === 0) continue;
    for (let j = 0; j < impulse.length; j++) out[i + j] += signal[i] * impulse[j];
  }
  return out;
}
export function analyzeBuffer(buffer, sampleRate) {
  let sumSquares = 0;
  let peakValue = 0;
  let dc = 0;
  for (let i = 0; i < buffer.length; i++) {
    sumSquares += buffer[i] * buffer[i];
    peakValue = Math.max(peakValue, Math.abs(buffer[i]));
    dc += buffer[i];
  }
  const rmsValue = buffer.length ? Math.sqrt(sumSquares / buffer.length) : 0;
  const pitch = buffer.length >= 2048 ? autocorrelationPitch(buffer.subarray(0, Math.min(buffer.length, 8192)), sampleRate) : { frequency: 0, confidence: 0 };
  return {
    durationSeconds: buffer.length / sampleRate,
    rms: rmsValue,
    peak: peakValue,
    crestFactor: rmsValue > 0 ? peakValue / rmsValue : 0,
    dcOffset: buffer.length ? dc / buffer.length : 0,
    zeroCrossingRate: zeroCrossingRate(buffer, sampleRate),
    spectralCentroid: buffer.length >= 256 ? spectralCentroid(buffer, sampleRate, { fftSize: Math.min(4096, nextPowerOfTwo(Math.min(buffer.length, 4096))) }) : 0,
    estimatedPitch: pitch.frequency,
    pitchConfidence: pitch.confidence,
  };
}
export function bandEnergy(buffer, sampleRate, lowHz, highHz, options = {}) {
  const { magnitudes, fftSize } = magnitudeSpectrum(buffer, options);
  let inside = 0;
  let total = 0;
  for (let i = 0; i < magnitudes.length; i++) {
    const freq = (i * sampleRate) / fftSize;
    const energy = magnitudes[i] * magnitudes[i];
    total += energy;
    if (freq >= lowHz && freq <= highHz) inside += energy;
  }
  return total > 0 ? inside / total : 0;
}
export function chroma(buffer, sampleRate, options = {}) {
  const { magnitudes, fftSize } = magnitudeSpectrum(buffer, options);
  const out = new Float64Array(12);
  for (let i = 1; i < magnitudes.length; i++) {
    const freq = (i * sampleRate) / fftSize;
    if (freq < 50 || freq > 5000) continue;
    const midi = Math.round(69 + 12 * Math.log2(freq / 440));
    out[((midi % 12) + 12) % 12] += magnitudes[i];
  }
  let max = 0;
  for (const value of out) max = Math.max(max, value);
  if (max > 0) for (let i = 0; i < 12; i++) out[i] /= max;
  return out;
}
