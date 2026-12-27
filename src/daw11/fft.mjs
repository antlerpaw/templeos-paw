import { TAU, clamp } from "./util.mjs";
export function isPowerOfTwo(value) {
  return Number.isInteger(value) && value > 0 && (value & (value - 1)) === 0;
}
export function nextPowerOfTwo(value) {
  let power = 1;
  while (power < value) {
    power <<= 1;
  }
  return power;
}
export function previousPowerOfTwo(value) {
  let power = 1;
  while (power * 2 <= value) {
    power <<= 1;
  }
  return power;
}
export function fft(real, imag, inverse = false) {
  const n = real.length;
  if (imag.length !== n) {
    throw new RangeError("real and imaginary arrays must match");
  }
  if (!isPowerOfTwo(n)) {
    throw new RangeError("FFT length must be a power of two");
  }
  if (n === 1) {
    return { real, imag };
  }
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) {
      j ^= bit;
    }
    j ^= bit;
    if (i < j) {
      const tmpR = real[i];
      real[i] = real[j];
      real[j] = tmpR;
      const tmpI = imag[i];
      imag[i] = imag[j];
      imag[j] = tmpI;
    }
  }
  const sign = inverse ? 1 : -1;
  for (let length = 2; length <= n; length <<= 1) {
    const angle = (sign * TAU) / length;
    const wLengthRe = Math.cos(angle);
    const wLengthIm = Math.sin(angle);
    const half = length >> 1;
    for (let i = 0; i < n; i += length) {
      let wRe = 1;
      let wIm = 0;
      for (let j = 0; j < half; j++) {
        const evenIndex = i + j;
        const oddIndex = i + j + half;
        const oddRe = real[oddIndex] * wRe - imag[oddIndex] * wIm;
        const oddIm = real[oddIndex] * wIm + imag[oddIndex] * wRe;
        real[oddIndex] = real[evenIndex] - oddRe;
        imag[oddIndex] = imag[evenIndex] - oddIm;
        real[evenIndex] += oddRe;
        imag[evenIndex] += oddIm;
        const nextWRe = wRe * wLengthRe - wIm * wLengthIm;
        wIm = wRe * wLengthIm + wIm * wLengthRe;
        wRe = nextWRe;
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
export function windowCoefficients(name, length) {
  const out = new Float64Array(length);
  if (length === 1) {
    out[0] = 1;
    return out;
  }
  for (let i = 0; i < length; i++) {
    const phase = i / (length - 1);
    const angle = TAU * phase;
    if (name === "rectangular" || name === "rect") {
      out[i] = 1;
    } else if (name === "hann") {
      out[i] = 0.5 - 0.5 * Math.cos(angle);
    } else if (name === "hamming") {
      out[i] = 0.54 - 0.46 * Math.cos(angle);
    } else if (name === "blackman") {
      out[i] = 0.42 - 0.5 * Math.cos(angle) + 0.08 * Math.cos(2 * angle);
    } else if (name === "blackmanHarris") {
      out[i] = 0.35875 - 0.48829 * Math.cos(angle) + 0.14128 * Math.cos(2 * angle) - 0.01168 * Math.cos(3 * angle);
    } else if (name === "bartlett" || name === "triangle") {
      out[i] = 1 - Math.abs(2 * phase - 1);
    } else if (name === "flattop") {
      out[i] = 0.21557895 - 0.41663158 * Math.cos(angle) + 0.277263158 * Math.cos(2 * angle) - 0.083578947 * Math.cos(3 * angle) + 0.006947368 * Math.cos(4 * angle);
    } else if (name === "kaiser") {
      const beta = 8.6;
      const x = 2 * phase - 1;
      out[i] = besselI0(beta * Math.sqrt(Math.max(0, 1 - x * x))) / besselI0(beta);
    } else {
      throw new RangeError("unknown window: " + name);
    }
  }
  return out;
}
export function besselI0(x) {
  let sum = 1;
  let term = 1;
  const half = x / 2;
  for (let k = 1; k < 40; k++) {
    term *= (half * half) / (k * k);
    sum += term;
    if (term < 1e-14 * sum) {
      break;
    }
  }
  return sum;
}
export function applyWindow(samples, name = "hann") {
  const window = windowCoefficients(name, samples.length);
  const out = new Float64Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    out[i] = samples[i] * window[i];
  }
  return out;
}
export function magnitudeSpectrum(samples, options = {}) {
  const windowName = options.window || "hann";
  const requestedSize = options.fftSize || nextPowerOfTwo(Math.max(2, samples.length));
  const fftSize = nextPowerOfTwo(requestedSize);
  const real = new Float64Array(fftSize);
  const imag = new Float64Array(fftSize);
  const windowed = applyWindow(samples, windowName);
  const copyLength = Math.min(windowed.length, fftSize);
  for (let i = 0; i < copyLength; i++) {
    real[i] = windowed[i];
  }
  fft(real, imag, false);
  const binCount = fftSize / 2 + 1;
  const magnitudes = new Float64Array(binCount);
  const phases = new Float64Array(binCount);
  for (let i = 0; i < binCount; i++) {
    magnitudes[i] = Math.hypot(real[i], imag[i]);
    phases[i] = Math.atan2(imag[i], real[i]);
  }
  return { magnitudes, phases, fftSize, binCount };
}
export function powerSpectrum(samples, options = {}) {
  const spectrum = magnitudeSpectrum(samples, options);
  const power = new Float64Array(spectrum.magnitudes.length);
  for (let i = 0; i < power.length; i++) {
    power[i] = spectrum.magnitudes[i] * spectrum.magnitudes[i];
  }
  return { power, fftSize: spectrum.fftSize, binCount: spectrum.binCount };
}
export function binFrequency(bin, fftSize, sampleRate) {
  return (bin * sampleRate) / fftSize;
}
export function frequencyBin(freq, fftSize, sampleRate) {
  return (freq * fftSize) / sampleRate;
}
export function peakBin(magnitudes, minBin = 1, maxBin = magnitudes.length - 1) {
  let best = minBin;
  let bestValue = -Infinity;
  const hi = Math.min(maxBin, magnitudes.length - 1);
  for (let i = Math.max(0, minBin); i <= hi; i++) {
    if (magnitudes[i] > bestValue) {
      bestValue = magnitudes[i];
      best = i;
    }
  }
  return best;
}
export function parabolicPeak(magnitudes, bin) {
  if (bin <= 0 || bin >= magnitudes.length - 1) {
    return { bin, offset: 0, magnitude: magnitudes[bin] || 0 };
  }
  const alpha = magnitudes[bin - 1];
  const beta = magnitudes[bin];
  const gamma = magnitudes[bin + 1];
  const denominator = alpha - 2 * beta + gamma;
  const offset = denominator === 0 ? 0 : (0.5 * (alpha - gamma)) / denominator;
  const magnitude = beta - 0.25 * (alpha - gamma) * offset;
  return { bin: bin + offset, offset, magnitude };
}
export function dominantFrequency(samples, sampleRate, options = {}) {
  const minFreq = options.minFreq || 20;
  const maxFreq = options.maxFreq || sampleRate / 2;
  const spectrum = magnitudeSpectrum(samples, options);
  const minBin = Math.max(1, Math.floor(frequencyBin(minFreq, spectrum.fftSize, sampleRate)));
  const maxBin = Math.min(spectrum.binCount - 1, Math.ceil(frequencyBin(maxFreq, spectrum.fftSize, sampleRate)));
  const bin = peakBin(spectrum.magnitudes, minBin, maxBin);
  const refined = parabolicPeak(spectrum.magnitudes, bin);
  return {
    freq: binFrequency(refined.bin, spectrum.fftSize, sampleRate),
    bin: refined.bin,
    magnitude: refined.magnitude,
    fftSize: spectrum.fftSize,
  };
}
export function findSpectralPeaks(samples, sampleRate, options = {}) {
  const maxPeaks = options.maxPeaks || 16;
  const thresholdRatio = options.thresholdRatio || 0.05;
  const minDistanceBins = options.minDistanceBins || 3;
  const spectrum = magnitudeSpectrum(samples, options);
  const magnitudes = spectrum.magnitudes;
  const globalPeak = magnitudes[peakBin(magnitudes, 1)];
  const candidates = [];
  for (let i = 2; i < magnitudes.length - 2; i++) {
    const isPeak = magnitudes[i] > magnitudes[i - 1] && magnitudes[i] >= magnitudes[i + 1];
    if (isPeak && magnitudes[i] >= globalPeak * thresholdRatio) {
      const refined = parabolicPeak(magnitudes, i);
      candidates.push({
        bin: refined.bin,
        freq: binFrequency(refined.bin, spectrum.fftSize, sampleRate),
        magnitude: refined.magnitude,
        rawBin: i,
      });
    }
  }
  candidates.sort((a, b) => b.magnitude - a.magnitude);
  const chosen = [];
  for (const candidate of candidates) {
    const tooClose = chosen.some((item) => Math.abs(item.rawBin - candidate.rawBin) < minDistanceBins);
    if (!tooClose) {
      chosen.push(candidate);
    }
    if (chosen.length >= maxPeaks) {
      break;
    }
  }
  chosen.sort((a, b) => a.freq - b.freq);
  return chosen;
}
export function spectralCentroid(samples, sampleRate, options = {}) {
  const spectrum = magnitudeSpectrum(samples, options);
  let weighted = 0;
  let total = 0;
  for (let i = 0; i < spectrum.magnitudes.length; i++) {
    const freq = binFrequency(i, spectrum.fftSize, sampleRate);
    weighted += freq * spectrum.magnitudes[i];
    total += spectrum.magnitudes[i];
  }
  return total === 0 ? 0 : weighted / total;
}
export function spectralRolloff(samples, sampleRate, ratio = 0.85, options = {}) {
  const spectrum = magnitudeSpectrum(samples, options);
  let total = 0;
  for (const magnitude of spectrum.magnitudes) {
    total += magnitude;
  }
  const target = total * clamp(ratio, 0, 1);
  let cumulative = 0;
  for (let i = 0; i < spectrum.magnitudes.length; i++) {
    cumulative += spectrum.magnitudes[i];
    if (cumulative >= target) {
      return binFrequency(i, spectrum.fftSize, sampleRate);
    }
  }
  return sampleRate / 2;
}
export function spectralFlatness(samples, options = {}) {
  const spectrum = magnitudeSpectrum(samples, options);
  let logSum = 0;
  let sum = 0;
  let count = 0;
  for (let i = 1; i < spectrum.magnitudes.length; i++) {
    const value = Math.max(spectrum.magnitudes[i], 1e-12);
    logSum += Math.log(value);
    sum += value;
    count++;
  }
  if (count === 0 || sum === 0) {
    return 0;
  }
  const geometric = Math.exp(logSum / count);
  const arithmetic = sum / count;
  return geometric / arithmetic;
}
export function spectralBandwidth(samples, sampleRate, options = {}) {
  const centroid = spectralCentroid(samples, sampleRate, options);
  const spectrum = magnitudeSpectrum(samples, options);
  let weighted = 0;
  let total = 0;
  for (let i = 0; i < spectrum.magnitudes.length; i++) {
    const freq = binFrequency(i, spectrum.fftSize, sampleRate);
    const diff = freq - centroid;
    weighted += diff * diff * spectrum.magnitudes[i];
    total += spectrum.magnitudes[i];
  }
  return total === 0 ? 0 : Math.sqrt(weighted / total);
}
export function convolveDirect(a, b) {
  if (!a.length || !b.length) {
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
export function convolveFFT(a, b) {
  if (!a.length || !b.length) {
    return new Float32Array(0);
  }
  const outLength = a.length + b.length - 1;
  const fftSize = nextPowerOfTwo(outLength);
  const aReal = new Float64Array(fftSize);
  const aImag = new Float64Array(fftSize);
  const bReal = new Float64Array(fftSize);
  const bImag = new Float64Array(fftSize);
  for (let i = 0; i < a.length; i++) {
    aReal[i] = a[i];
  }
  for (let i = 0; i < b.length; i++) {
    bReal[i] = b[i];
  }
  fft(aReal, aImag, false);
  fft(bReal, bImag, false);
  for (let i = 0; i < fftSize; i++) {
    const re = aReal[i] * bReal[i] - aImag[i] * bImag[i];
    const im = aReal[i] * bImag[i] + aImag[i] * bReal[i];
    aReal[i] = re;
    aImag[i] = im;
  }
  fft(aReal, aImag, true);
  const out = new Float32Array(outLength);
  for (let i = 0; i < outLength; i++) {
    out[i] = aReal[i];
  }
  return out;
}
export class OverlapAddConvolver {
  constructor(impulse, blockSize = 4096) {
    this.impulse = Float32Array.from(impulse);
    this.blockSize = nextPowerOfTwo(Math.max(64, blockSize));
    this.fftSize = nextPowerOfTwo(this.blockSize + this.impulse.length - 1);
    this.tail = new Float64Array(this.impulse.length - 1);
    this.irReal = new Float64Array(this.fftSize);
    this.irImag = new Float64Array(this.fftSize);
    for (let i = 0; i < this.impulse.length; i++) {
      this.irReal[i] = this.impulse[i];
    }
    fft(this.irReal, this.irImag, false);
  }
  processBlock(input) {
    const output = new Float32Array(input.length);
    let position = 0;
    while (position < input.length) {
      const chunkLength = Math.min(this.blockSize, input.length - position);
      const real = new Float64Array(this.fftSize);
      const imag = new Float64Array(this.fftSize);
      for (let i = 0; i < chunkLength; i++) {
        real[i] = input[position + i];
      }
      fft(real, imag, false);
      for (let i = 0; i < this.fftSize; i++) {
        const re = real[i] * this.irReal[i] - imag[i] * this.irImag[i];
        const im = real[i] * this.irImag[i] + imag[i] * this.irReal[i];
        real[i] = re;
        imag[i] = im;
      }
      fft(real, imag, true);
      const produced = chunkLength + this.impulse.length - 1;
      for (let i = 0; i < produced; i++) {
        let value = real[i];
        if (i < this.tail.length) {
          value += this.tail[i];
        }
        if (i < chunkLength) {
          output[position + i] = value;
        }
      }
      const newTail = new Float64Array(this.impulse.length - 1);
      for (let i = 0; i < newTail.length; i++) {
        const sourceIndex = chunkLength + i;
        let value = sourceIndex < produced ? real[sourceIndex] : 0;
        if (sourceIndex < this.tail.length) {
          value += this.tail[sourceIndex];
        }
        newTail[i] = value;
      }
      this.tail = newTail;
      position += chunkLength;
    }
    return output;
  }
  flush() {
    return Float32Array.from(this.tail);
  }
  reset() {
    this.tail.fill(0);
  }
}
export function autocorrelation(samples, maxLag) {
  const limit = Math.min(maxLag || samples.length - 1, samples.length - 1);
  const out = new Float64Array(limit + 1);
  for (let lag = 0; lag <= limit; lag++) {
    let sum = 0;
    const count = samples.length - lag;
    for (let i = 0; i < count; i++) {
      sum += samples[i] * samples[i + lag];
    }
    out[lag] = count > 0 ? sum / count : 0;
  }
  return out;
}
export function estimatePitchAutocorrelation(samples, sampleRate, options = {}) {
  const minFreq = options.minFreq || 30;
  const maxFreq = options.maxFreq || 4000;
  const minLag = Math.max(2, Math.floor(sampleRate / maxFreq));
  const maxLag = Math.min(samples.length - 2, Math.ceil(sampleRate / minFreq));
  if (maxLag <= minLag) {
    return { freq: 0, confidence: 0, lag: 0 };
  }
  const corr = autocorrelation(samples, maxLag + 1);
  const zero = corr[0] || 1e-12;
  let bestLag = minLag;
  let bestValue = -Infinity;
  for (let lag = minLag; lag <= maxLag; lag++) {
    const isPeak = corr[lag] > corr[lag - 1] && corr[lag] >= corr[lag + 1];
    if (isPeak && corr[lag] > bestValue) {
      bestValue = corr[lag];
      bestLag = lag;
    }
  }
  if (bestValue === -Infinity) {
    for (let lag = minLag; lag <= maxLag; lag++) {
      if (corr[lag] > bestValue) {
        bestValue = corr[lag];
        bestLag = lag;
      }
    }
  }
  for (let lag = minLag; lag < bestLag; lag++) {
    const isPeak = corr[lag] > corr[lag - 1] && corr[lag] >= corr[lag + 1];
    const ratio = bestLag / lag;
    if (isPeak && corr[lag] >= bestValue * 0.9 && Math.abs(ratio - Math.round(ratio)) < 0.06) {
      bestLag = lag;
      bestValue = corr[lag];
      break;
    }
  }
  const alpha = corr[bestLag - 1];
  const beta = corr[bestLag];
  const gamma = corr[bestLag + 1];
  const denominator = alpha - 2 * beta + gamma;
  const offset = denominator === 0 ? 0 : (0.5 * (alpha - gamma)) / denominator;
  const refinedLag = bestLag + offset;
  return {
    freq: sampleRate / refinedLag,
    confidence: clamp(beta / zero, 0, 1),
    lag: refinedLag,
  };
}
export function goertzelMagnitude(samples, sampleRate, targetFreq) {
  const n = samples.length;
  const k = Math.round((n * targetFreq) / sampleRate);
  const omega = (TAU * k) / n;
  const coeff = 2 * Math.cos(omega);
  let s0 = 0;
  let s1 = 0;
  let s2 = 0;
  for (let i = 0; i < n; i++) {
    s0 = samples[i] + coeff * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  const real = s1 - s2 * Math.cos(omega);
  const imag = s2 * Math.sin(omega);
  return Math.hypot(real, imag);
}
export function harmonicMagnitudes(samples, sampleRate, fundamental, harmonicCount = 8) {
  const magnitudes = [];
  for (let harmonic = 1; harmonic <= harmonicCount; harmonic++) {
    const freq = fundamental * harmonic;
    if (freq >= sampleRate / 2) {
      magnitudes.push(0);
    } else {
      magnitudes.push(goertzelMagnitude(samples, sampleRate, freq));
    }
  }
  return magnitudes;
}
export function totalHarmonicDistortion(samples, sampleRate, fundamental, harmonicCount = 10) {
  const magnitudes = harmonicMagnitudes(samples, sampleRate, fundamental, harmonicCount);
  const fundamentalMagnitude = magnitudes[0] || 0;
  if (fundamentalMagnitude <= 0) {
    return { thd: 0, thdDb: -Infinity, thdPercent: 0, harmonics: magnitudes };
  }
  let sumSquares = 0;
  for (let i = 1; i < magnitudes.length; i++) {
    sumSquares += magnitudes[i] * magnitudes[i];
  }
  const thd = Math.sqrt(sumSquares) / fundamentalMagnitude;
  return {
    thd,
    thdDb: 20 * Math.log10(Math.max(thd, 1e-12)),
    thdPercent: thd * 100,
    harmonics: magnitudes,
  };
}
export function thdPlusNoise(samples, sampleRate, fundamental) {
  const spectrum = magnitudeSpectrum(samples, { window: "blackmanHarris" });
  const fundamentalBin = Math.round(frequencyBin(fundamental, spectrum.fftSize, sampleRate));
  let totalPower = 0;
  let fundamentalPower = 0;
  for (let i = 1; i < spectrum.magnitudes.length; i++) {
    const power = spectrum.magnitudes[i] * spectrum.magnitudes[i];
    totalPower += power;
    if (Math.abs(i - fundamentalBin) <= 2) {
      fundamentalPower += power;
    }
  }
  if (fundamentalPower <= 0) {
    return { ratio: 0, db: -Infinity };
  }
  const ratio = Math.sqrt(Math.max(0, totalPower - fundamentalPower) / fundamentalPower);
  return { ratio, db: 20 * Math.log10(Math.max(ratio, 1e-12)) };
}
export function spectrogram(samples, sampleRate, options = {}) {
  const frameSize = options.frameSize || 2048;
  const hopSize = options.hopSize || 512;
  const windowName = options.window || "hann";
  const frames = [];
  for (let start = 0; start + frameSize <= samples.length; start += hopSize) {
    const frame = samples.slice(start, start + frameSize);
    const spectrum = magnitudeSpectrum(frame, { window: windowName, fftSize: frameSize });
    frames.push({
      time: start / sampleRate,
      magnitudes: spectrum.magnitudes,
      centroid: spectralCentroid(frame, sampleRate, { window: windowName, fftSize: frameSize }),
    });
  }
  return { frames, frameSize, hopSize, sampleRate };
}
export function cepstrum(samples, options = {}) {
  const size = nextPowerOfTwo(Math.max(2, samples.length));
  const real = new Float64Array(size);
  const imag = new Float64Array(size);
  const windowed = applyWindow(samples, options.window || "hann");
  for (let i = 0; i < Math.min(windowed.length, size); i++) {
    real[i] = windowed[i];
  }
  fft(real, imag, false);
  for (let i = 0; i < size; i++) {
    real[i] = Math.log(Math.hypot(real[i], imag[i]) + 1e-12);
    imag[i] = 0;
  }
  fft(real, imag, true);
  return real;
}
