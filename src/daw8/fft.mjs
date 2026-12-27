import { clamp, freqToMidi, midiToNoteName } from './util.mjs';
export function isPowerOfTwo(value) {
  return value > 0 && (value & (value - 1)) === 0;
}
export function nextPowerOfTwo(value) {
  let result = 1;
  while (result < value) result *= 2;
  return result;
}
export function fft(real, imag, inverse = false) {
  const n = real.length;
  if (!isPowerOfTwo(n)) throw new Error('FFT length must be a power of two');
  if (imag.length !== n) throw new Error('FFT real and imag lengths differ');
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tmpRe = real[i];
      real[i] = real[j];
      real[j] = tmpRe;
      const tmpIm = imag[i];
      imag[i] = imag[j];
      imag[j] = tmpIm;
    }
  }
  for (let length = 2; length <= n; length *= 2) {
    const angle = ((inverse ? 2 : -2) * Math.PI) / length;
    const wLengthRe = Math.cos(angle);
    const wLengthIm = Math.sin(angle);
    for (let i = 0; i < n; i += length) {
      let wRe = 1;
      let wIm = 0;
      for (let j = 0; j < length / 2; j++) {
        const uRe = real[i + j];
        const uIm = imag[i + j];
        const vRe = real[i + j + length / 2] * wRe - imag[i + j + length / 2] * wIm;
        const vIm = real[i + j + length / 2] * wIm + imag[i + j + length / 2] * wRe;
        real[i + j] = uRe + vRe;
        imag[i + j] = uIm + vIm;
        real[i + j + length / 2] = uRe - vRe;
        imag[i + j + length / 2] = uIm - vIm;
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
export function windowFunction(name, length) {
  const out = new Float64Array(length);
  for (let i = 0; i < length; i++) {
    const phase = length > 1 ? i / (length - 1) : 0;
    if (name === 'hann') out[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * phase);
    else if (name === 'hamming') out[i] = 0.54 - 0.46 * Math.cos(2 * Math.PI * phase);
    else if (name === 'blackman') out[i] = 0.42 - 0.5 * Math.cos(2 * Math.PI * phase) + 0.08 * Math.cos(4 * Math.PI * phase);
    else if (name === 'rectangular') out[i] = 1;
    else throw new Error('unknown window: ' + name);
  }
  return out;
}
export function magnitudeSpectrum(signal, options = {}) {
  const size = options.size || nextPowerOfTwo(signal.length);
  const windowName = options.window || 'hann';
  const win = windowFunction(windowName, Math.min(signal.length, size));
  const real = new Float64Array(size);
  const imag = new Float64Array(size);
  const count = Math.min(signal.length, size);
  let windowSum = 0;
  for (let i = 0; i < count; i++) {
    real[i] = signal[i] * win[i];
    windowSum += win[i];
  }
  fft(real, imag);
  const bins = size / 2 + 1;
  const magnitudes = new Float64Array(bins);
  const sampleRate = options.sampleRate || 44100;
  const frequencies = new Float64Array(bins);
  for (let i = 0; i < bins; i++) {
    magnitudes[i] = (2 * Math.sqrt(real[i] * real[i] + imag[i] * imag[i])) / Math.max(1, windowSum);
    frequencies[i] = (i * sampleRate) / size;
  }
  return { magnitudes, frequencies, size, sampleRate };
}
export function powerSpectrum(signal, options = {}) {
  const spectrum = magnitudeSpectrum(signal, options);
  const powers = new Float64Array(spectrum.magnitudes.length);
  for (let i = 0; i < powers.length; i++) powers[i] = spectrum.magnitudes[i] * spectrum.magnitudes[i];
  return { ...spectrum, powers };
}
export function spectralCentroid(signal, sampleRate = 44100) {
  const { magnitudes, frequencies } = magnitudeSpectrum(signal, { sampleRate });
  let weighted = 0;
  let total = 0;
  for (let i = 0; i < magnitudes.length; i++) {
    weighted += frequencies[i] * magnitudes[i];
    total += magnitudes[i];
  }
  return total > 0 ? weighted / total : 0;
}
export function spectralRolloff(signal, sampleRate = 44100, fraction = 0.85) {
  const { magnitudes, frequencies } = magnitudeSpectrum(signal, { sampleRate });
  let total = 0;
  for (const magnitude of magnitudes) total += magnitude;
  let cumulative = 0;
  for (let i = 0; i < magnitudes.length; i++) {
    cumulative += magnitudes[i];
    if (cumulative >= total * fraction) return frequencies[i];
  }
  return frequencies[frequencies.length - 1];
}
export function spectralFlatness(signal, sampleRate = 44100) {
  const { magnitudes } = magnitudeSpectrum(signal, { sampleRate });
  let logSum = 0;
  let sum = 0;
  let count = 0;
  for (let i = 1; i < magnitudes.length; i++) {
    if (magnitudes[i] <= 0) continue;
    logSum += Math.log(magnitudes[i]);
    sum += magnitudes[i];
    count += 1;
  }
  if (!count || sum === 0) return 0;
  return Math.exp(logSum / count) / (sum / count);
}
export function peakFrequencies(signal, options = {}) {
  const sampleRate = options.sampleRate || 44100;
  const { magnitudes, frequencies } = magnitudeSpectrum(signal, { sampleRate, size: options.size });
  const minFreq = options.minFreq ?? 60;
  const maxFreq = options.maxFreq ?? 9000;
  const maxPeaks = options.maxPeaks ?? 12;
  const peaks = [];
  for (let i = 2; i < magnitudes.length - 2; i++) {
    const freq = frequencies[i];
    if (freq < minFreq || freq > maxFreq) continue;
    const isPeak = magnitudes[i] > magnitudes[i - 1] && magnitudes[i] >= magnitudes[i + 1]
      && magnitudes[i] > magnitudes[i - 2] && magnitudes[i] >= magnitudes[i + 2];
    if (!isPeak) continue;
    const alpha = magnitudes[i - 1];
    const beta = magnitudes[i];
    const gamma = magnitudes[i + 1];
    const denominator = alpha - 2 * beta + gamma;
    const shift = denominator !== 0 ? 0.5 * (alpha - gamma) / denominator : 0;
    const binWidth = frequencies[1] - frequencies[0];
    peaks.push({ freq: freq + shift * binWidth, magnitude: beta, bin: i });
  }
  peaks.sort((a, b) => b.magnitude - a.magnitude);
  const strongest = peaks.length ? peaks[0].magnitude : 0;
  const threshold = strongest * (options.minRelativeMagnitude ?? 0.02);
  const audible = peaks.filter((peak) => peak.magnitude >= threshold);
  const selected = [];
  for (const peak of audible) {
    if (selected.some((other) => Math.abs(Math.log2(other.freq / peak.freq)) < 0.12)) continue;
    selected.push(peak);
    if (selected.length >= maxPeaks) break;
  }
  return selected.sort((a, b) => a.freq - b.freq);
}
export function estimateFormants(signal, options = {}) {
  const peaks = peakFrequencies(signal, { ...options, minFreq: 180, maxFreq: 4200, maxPeaks: 16 });
  const bands = [[180, 1100], [700, 2800], [1800, 3600], [2800, 4500]];
  const formants = bands.map(([low, high]) => {
    const candidates = peaks.filter((peak) => peak.freq >= low && peak.freq <= high);
    if (!candidates.length) return null;
    candidates.sort((a, b) => b.magnitude - a.magnitude);
    return candidates[0].freq;
  });
  return { formants, peaks };
}
export function spectrogram(signal, options = {}) {
  const sampleRate = options.sampleRate || 44100;
  const frameSize = options.frameSize || 1024;
  const hopSize = options.hopSize || 512;
  const frames = [];
  for (let start = 0; start + frameSize <= signal.length; start += hopSize) {
    const frame = signal.slice(start, start + frameSize);
    const spectrum = magnitudeSpectrum(frame, { sampleRate, size: frameSize });
    frames.push({
      time: start / sampleRate,
      magnitudes: spectrum.magnitudes,
      centroid: spectralCentroid(frame, sampleRate),
    });
  }
  return { frames, frameSize, hopSize, sampleRate, binWidth: sampleRate / frameSize };
}
export function autocorrelatePitch(signal, options = {}) {
  const sampleRate = options.sampleRate || 44100;
  const minFreq = options.minFreq ?? 55;
  const maxFreq = options.maxFreq ?? 1200;
  const minLag = Math.floor(sampleRate / maxFreq);
  const maxLag = Math.min(signal.length - 1, Math.ceil(sampleRate / minFreq));
  let energy = 0;
  for (let i = 0; i < signal.length; i++) energy += signal[i] * signal[i];
  if (energy <= 1e-12) return { freq: 0, confidence: 0, midi: null, noteName: null };
  let bestLag = -1;
  let bestCorrelation = -Infinity;
  const correlations = new Float64Array(maxLag + 1);
  for (let lag = minLag; lag <= maxLag; lag++) {
    let sum = 0;
    let normA = 0;
    let normB = 0;
    const count = signal.length - lag;
    for (let i = 0; i < count; i++) {
      sum += signal[i] * signal[i + lag];
      normA += signal[i] * signal[i];
      normB += signal[i + lag] * signal[i + lag];
    }
    const correlation = sum / Math.max(1e-12, Math.sqrt(normA * normB));
    correlations[lag] = correlation;
    if (correlation > bestCorrelation) {
      bestCorrelation = correlation;
      bestLag = lag;
    }
  }
  let chosenLag = bestLag;
  for (let lag = minLag + 1; lag < bestLag; lag++) {
    if (correlations[lag] > 0.9 * bestCorrelation && correlations[lag] >= correlations[lag - 1] && correlations[lag] >= correlations[lag + 1]) {
      chosenLag = lag;
      break;
    }
  }
  let refinedLag = chosenLag;
  if (chosenLag > minLag && chosenLag < maxLag) {
    const alpha = correlations[chosenLag - 1];
    const beta = correlations[chosenLag];
    const gamma = correlations[chosenLag + 1];
    const denominator = alpha - 2 * beta + gamma;
    if (denominator !== 0) refinedLag = chosenLag + 0.5 * (alpha - gamma) / denominator;
  }
  const freq = sampleRate / refinedLag;
  const midi = freqToMidi(freq);
  return { freq, confidence: clamp(bestCorrelation, 0, 1), midi, noteName: midiToNoteName(midi), lag: refinedLag };
}
export function zeroCrossingRate(signal) {
  if (signal.length < 2) return 0;
  let crossings = 0;
  for (let i = 1; i < signal.length; i++) {
    if ((signal[i - 1] >= 0 && signal[i] < 0) || (signal[i - 1] < 0 && signal[i] >= 0)) crossings += 1;
  }
  return crossings / (signal.length - 1);
}
export function harmonicToNoiseRatio(signal, options = {}) {
  const pitch = autocorrelatePitch(signal, options);
  if (!pitch.freq) return -Infinity;
  const r = clamp(pitch.confidence, 0.001, 0.999);
  return 10 * Math.log10(r / (1 - r));
}
export function analyzeSignal(signal, sampleRate = 44100) {
  const pitch = autocorrelatePitch(signal, { sampleRate });
  const formants = estimateFormants(signal, { sampleRate });
  return {
    duration: signal.length / sampleRate,
    pitch,
    centroid: spectralCentroid(signal, sampleRate),
    rolloff: spectralRolloff(signal, sampleRate),
    flatness: spectralFlatness(signal, sampleRate),
    zeroCrossingRate: zeroCrossingRate(signal),
    formants: formants.formants,
    peaks: peakFrequencies(signal, { sampleRate, maxPeaks: 8 }),
  };
}
export function convolveFft(signal, impulse) {
  const size = nextPowerOfTwo(signal.length + impulse.length - 1);
  const aRe = new Float64Array(size);
  const aIm = new Float64Array(size);
  const bRe = new Float64Array(size);
  const bIm = new Float64Array(size);
  aRe.set(signal);
  bRe.set(impulse);
  fft(aRe, aIm);
  fft(bRe, bIm);
  for (let i = 0; i < size; i++) {
    const re = aRe[i] * bRe[i] - aIm[i] * bIm[i];
    const im = aRe[i] * bIm[i] + aIm[i] * bRe[i];
    aRe[i] = re;
    aIm[i] = im;
  }
  fft(aRe, aIm, true);
  return Float32Array.from(aRe.slice(0, signal.length + impulse.length - 1));
}
