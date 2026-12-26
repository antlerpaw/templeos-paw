import { TAU, clamp, clamp01 } from "./core.mjs";
export function nextPowerOfTwo(n) {
  let p = 1;
  while (p < n) p *= 2;
  return p;
}
export function hannWindow(length) {
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    out[i] = 0.5 - 0.5 * Math.cos(TAU * i / Math.max(1, length - 1));
  }
  return out;
}
export function hammingWindow(length) {
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    out[i] = 0.54 - 0.46 * Math.cos(TAU * i / Math.max(1, length - 1));
  }
  return out;
}
export function blackmanWindow(length) {
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const x = TAU * i / Math.max(1, length - 1);
    out[i] = 0.42 - 0.5 * Math.cos(x) + 0.08 * Math.cos(2 * x);
  }
  return out;
}
export function applyWindow(buf, windowKind = "hann") {
  const win = windowKind === "hamming" ? hammingWindow(buf.length)
    : windowKind === "blackman" ? blackmanWindow(buf.length)
    : windowKind === "rect" ? new Float32Array(buf.length).fill(1)
    : hannWindow(buf.length);
  const out = new Float32Array(buf.length);
  for (let i = 0; i < buf.length; i++) out[i] = buf[i] * win[i];
  return out;
}
export function fft(realInput, imagInput = null) {
  const n = realInput.length;
  if (n === 0 || (n & (n - 1)) !== 0) throw new RangeError("FFT length must be a power of two");
  const real = Float64Array.from(realInput);
  const imag = imagInput ? Float64Array.from(imagInput) : new Float64Array(n);
  let j = 0;
  for (let i = 1; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = real[i]; real[i] = real[j]; real[j] = tr;
      const ti = imag[i]; imag[i] = imag[j]; imag[j] = ti;
    }
  }
  for (let size = 2; size <= n; size *= 2) {
    const half = size / 2;
    const angleStep = -TAU / size;
    for (let start = 0; start < n; start += size) {
      for (let k = 0; k < half; k++) {
        const angle = angleStep * k;
        const wr = Math.cos(angle);
        const wi = Math.sin(angle);
        const evenIndex = start + k;
        const oddIndex = start + k + half;
        const oddRe = real[oddIndex] * wr - imag[oddIndex] * wi;
        const oddIm = real[oddIndex] * wi + imag[oddIndex] * wr;
        real[oddIndex] = real[evenIndex] - oddRe;
        imag[oddIndex] = imag[evenIndex] - oddIm;
        real[evenIndex] += oddRe;
        imag[evenIndex] += oddIm;
      }
    }
  }
  return { real, imag };
}
export function ifft(realInput, imagInput) {
  const n = realInput.length;
  const conjugatedImag = Float64Array.from(imagInput, (v) => -v);
  const result = fft(realInput, conjugatedImag);
  const real = new Float64Array(n);
  const imag = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    real[i] = result.real[i] / n;
    imag[i] = -result.imag[i] / n;
  }
  return { real, imag };
}
export function magnitudeSpectrum(buf, fftSize = 2048, windowKind = "hann") {
  const size = nextPowerOfTwo(Math.max(16, fftSize));
  const frame = new Float32Array(size);
  const count = Math.min(buf.length, size);
  for (let i = 0; i < count; i++) frame[i] = buf[i];
  const windowed = applyWindow(frame, windowKind);
  const { real, imag } = fft(windowed);
  const bins = size / 2 + 1;
  const magnitudes = new Float32Array(bins);
  const phases = new Float32Array(bins);
  for (let i = 0; i < bins; i++) {
    magnitudes[i] = Math.sqrt(real[i] * real[i] + imag[i] * imag[i]) * 2 / size;
    phases[i] = Math.atan2(imag[i], real[i]);
  }
  return { magnitudes, phases, fftSize: size, bins };
}
export function spectralCentroid(magnitudes, sampleRate, fftSize) {
  let weighted = 0;
  let total = 0;
  for (let i = 0; i < magnitudes.length; i++) {
    const freq = i * sampleRate / fftSize;
    weighted += freq * magnitudes[i];
    total += magnitudes[i];
  }
  return total === 0 ? 0 : weighted / total;
}
export function spectralRolloff(magnitudes, sampleRate, fftSize, fraction = 0.85) {
  let total = 0;
  for (let i = 0; i < magnitudes.length; i++) total += magnitudes[i];
  const target = total * clamp01(fraction);
  let cumulative = 0;
  for (let i = 0; i < magnitudes.length; i++) {
    cumulative += magnitudes[i];
    if (cumulative >= target) return i * sampleRate / fftSize;
  }
  return sampleRate / 2;
}
export function spectralFlatness(magnitudes) {
  let logSum = 0;
  let sum = 0;
  let count = 0;
  for (let i = 1; i < magnitudes.length; i++) {
    const m = Math.max(1e-12, magnitudes[i]);
    logSum += Math.log(m);
    sum += m;
    count++;
  }
  if (count === 0 || sum === 0) return 0;
  const geometric = Math.exp(logSum / count);
  const arithmetic = sum / count;
  return clamp01(geometric / arithmetic);
}
export function spectralFlux(prevMagnitudes, magnitudes) {
  const n = Math.min(prevMagnitudes.length, magnitudes.length);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const diff = magnitudes[i] - prevMagnitudes[i];
    if (diff > 0) sum += diff * diff;
  }
  return Math.sqrt(sum);
}
export function peakFrequency(magnitudes, sampleRate, fftSize, minHz = 30) {
  const minBin = Math.max(1, Math.floor(minHz * fftSize / sampleRate));
  let bestBin = minBin;
  let bestMag = -1;
  for (let i = minBin; i < magnitudes.length; i++) {
    if (magnitudes[i] > bestMag) {
      bestMag = magnitudes[i];
      bestBin = i;
    }
  }
  let refinedBin = bestBin;
  if (bestBin > 0 && bestBin < magnitudes.length - 1) {
    const alpha = magnitudes[bestBin - 1];
    const beta = magnitudes[bestBin];
    const gamma = magnitudes[bestBin + 1];
    const denominator = alpha - 2 * beta + gamma;
    if (denominator !== 0) refinedBin = bestBin + 0.5 * (alpha - gamma) / denominator;
  }
  return { frequency: refinedBin * sampleRate / fftSize, bin: bestBin, magnitude: bestMag };
}
export function chromagram(buf, sampleRate = 44100, fftSize = 4096) {
  const { magnitudes } = magnitudeSpectrum(buf, fftSize);
  const chroma = new Float32Array(12);
  for (let bin = 1; bin < magnitudes.length; bin++) {
    const freq = bin * sampleRate / fftSize;
    if (freq < 50 || freq > 5000) continue;
    const midi = 69 + 12 * Math.log2(freq / 440);
    const pitchClass = ((Math.round(midi) % 12) + 12) % 12;
    chroma[pitchClass] += magnitudes[bin];
  }
  let max = 0;
  for (let i = 0; i < 12; i++) max = Math.max(max, chroma[i]);
  if (max > 0) for (let i = 0; i < 12; i++) chroma[i] /= max;
  return chroma;
}
export function estimatePitchAutocorrelation(buf, sampleRate = 44100, minHz = 50, maxHz = 1200) {
  const minLag = Math.floor(sampleRate / maxHz);
  const maxLag = Math.min(buf.length - 1, Math.ceil(sampleRate / minHz));
  if (maxLag <= minLag) return { frequency: 0, confidence: 0, lag: 0 };
  let energy = 0;
  for (let i = 0; i < buf.length; i++) energy += buf[i] * buf[i];
  if (energy === 0) return { frequency: 0, confidence: 0, lag: 0 };
  const correlations = new Float32Array(maxLag + 1);
  let bestLag = minLag;
  let bestValue = -Infinity;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let sum = 0;
    const count = buf.length - lag;
    for (let i = 0; i < count; i++) sum += buf[i] * buf[i + lag];
    correlations[lag] = sum / count;
    if (correlations[lag] > bestValue) {
      bestValue = correlations[lag];
      bestLag = lag;
    }
  }
  const threshold = bestValue * 0.92;
  for (let lag = minLag + 1; lag < maxLag; lag++) {
    const isPeak = correlations[lag] >= correlations[lag - 1] && correlations[lag] >= correlations[lag + 1];
    if (isPeak && correlations[lag] >= threshold) {
      bestLag = lag;
      bestValue = correlations[lag];
      break;
    }
  }
  let refinedLag = bestLag;
  if (bestLag > minLag && bestLag < maxLag) {
    const alpha = correlations[bestLag - 1];
    const beta = correlations[bestLag];
    const gamma = correlations[bestLag + 1];
    const denominator = alpha - 2 * beta + gamma;
    if (denominator !== 0) refinedLag = bestLag + 0.5 * (alpha - gamma) / denominator;
  }
  const zeroLagEnergy = energy / buf.length;
  return {
    frequency: sampleRate / refinedLag,
    confidence: clamp01(bestValue / zeroLagEnergy),
    lag: refinedLag,
  };
}
export function spectrogram(buf, sampleRate = 44100, fftSize = 1024, hopSize = 512) {
  const frames = [];
  for (let start = 0; start + fftSize <= buf.length; start += hopSize) {
    const slice = buf.slice(start, start + fftSize);
    const { magnitudes } = magnitudeSpectrum(slice, fftSize);
    frames.push({
      timeSeconds: start / sampleRate,
      magnitudes,
      centroid: spectralCentroid(magnitudes, sampleRate, fftSize),
      flatness: spectralFlatness(magnitudes),
    });
  }
  return frames;
}
export function onsetEnvelope(buf, sampleRate = 44100, fftSize = 1024, hopSize = 256) {
  const frames = spectrogram(buf, sampleRate, fftSize, hopSize);
  const envelope = new Float32Array(frames.length);
  for (let i = 1; i < frames.length; i++) {
    envelope[i] = spectralFlux(frames[i - 1].magnitudes, frames[i].magnitudes);
  }
  return { envelope, hopSeconds: hopSize / sampleRate, frames: frames.length };
}
export function detectOnsets(buf, sampleRate = 44100, thresholdRatio = 2.5) {
  const { envelope, hopSeconds } = onsetEnvelope(buf, sampleRate);
  let mean = 0;
  for (let i = 0; i < envelope.length; i++) mean += envelope[i];
  mean = envelope.length ? mean / envelope.length : 0;
  const threshold = mean * thresholdRatio;
  const onsets = [];
  for (let i = 1; i < envelope.length - 1; i++) {
    if (envelope[i] > threshold && envelope[i] >= envelope[i - 1] && envelope[i] >= envelope[i + 1]) {
      onsets.push(i * hopSeconds);
    }
  }
  return onsets;
}
export function harmonicProductSpectrum(buf, sampleRate = 44100, fftSize = 4096, harmonics = 4) {
  const { magnitudes } = magnitudeSpectrum(buf, fftSize);
  const product = Float32Array.from(magnitudes);
  for (let h = 2; h <= harmonics; h++) {
    for (let bin = 0; bin < magnitudes.length; bin++) {
      const sourceBin = bin * h;
      product[bin] *= sourceBin < magnitudes.length ? magnitudes[sourceBin] : 0;
    }
  }
  return peakFrequency(product, sampleRate, fftSize, 50);
}
export function bandEnergy(magnitudes, sampleRate, fftSize, lowHz, highHz) {
  const lowBin = Math.max(0, Math.floor(lowHz * fftSize / sampleRate));
  const highBin = Math.min(magnitudes.length - 1, Math.ceil(highHz * fftSize / sampleRate));
  let sum = 0;
  for (let i = lowBin; i <= highBin; i++) sum += magnitudes[i] * magnitudes[i];
  return Math.sqrt(sum);
}
export function analyzeSpectrum(buf, sampleRate = 44100, fftSize = 4096) {
  const spectrum = magnitudeSpectrum(buf, fftSize);
  const peak = peakFrequency(spectrum.magnitudes, sampleRate, spectrum.fftSize);
  return {
    peakFrequency: peak.frequency,
    peakMagnitude: peak.magnitude,
    centroid: spectralCentroid(spectrum.magnitudes, sampleRate, spectrum.fftSize),
    rolloff85: spectralRolloff(spectrum.magnitudes, sampleRate, spectrum.fftSize, 0.85),
    flatness: spectralFlatness(spectrum.magnitudes),
    lowEnergy: bandEnergy(spectrum.magnitudes, sampleRate, spectrum.fftSize, 20, 250),
    midEnergy: bandEnergy(spectrum.magnitudes, sampleRate, spectrum.fftSize, 250, 4000),
    highEnergy: bandEnergy(spectrum.magnitudes, sampleRate, spectrum.fftSize, 4000, 16000),
    chroma: chromagram(buf, sampleRate, fftSize),
  };
}
export function convolve(a, b) {
  const out = new Float32Array(a.length + b.length - 1);
  for (let i = 0; i < a.length; i++) {
    if (a[i] === 0) continue;
    for (let j = 0; j < b.length; j++) {
      out[i + j] += a[i] * b[j];
    }
  }
  return out;
}
export function firFilter(buf, taps) {
  const out = new Float32Array(buf.length);
  for (let i = 0; i < buf.length; i++) {
    let sum = 0;
    for (let k = 0; k < taps.length; k++) {
      const index = i - k;
      if (index >= 0) sum += taps[k] * buf[index];
    }
    out[i] = sum;
  }
  return out;
}
export function designLowpassFir(cutoffHz, sampleRate, tapCount = 63) {
  const taps = new Float32Array(tapCount);
  const center = (tapCount - 1) / 2;
  const normalizedCutoff = clamp(cutoffHz / sampleRate, 0.001, 0.49);
  let sum = 0;
  for (let i = 0; i < tapCount; i++) {
    const x = i - center;
    const sinc = x === 0 ? 2 * normalizedCutoff : Math.sin(TAU * normalizedCutoff * x) / (Math.PI * x);
    const window = 0.54 - 0.46 * Math.cos(TAU * i / (tapCount - 1));
    taps[i] = sinc * window;
    sum += taps[i];
  }
  for (let i = 0; i < tapCount; i++) taps[i] /= sum;
  return taps;
}
