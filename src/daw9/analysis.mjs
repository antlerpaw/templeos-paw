import { fft, nextPow2, peakOf, rmsOf } from "./util.mjs";
export function windowFunction(name, n, length) {
  const x = length <= 1 ? 0 : n / (length - 1);
  switch (name) {
    case "rect": return 1;
    case "hann": return 0.5 - 0.5 * Math.cos(2 * Math.PI * x);
    case "hamming": return 0.54 - 0.46 * Math.cos(2 * Math.PI * x);
    case "blackman":
      return 0.42 - 0.5 * Math.cos(2 * Math.PI * x) + 0.08 * Math.cos(4 * Math.PI * x);
    case "flattop":
      return 0.2156 - 0.4166 * Math.cos(2 * Math.PI * x)
        + 0.2773 * Math.cos(4 * Math.PI * x)
        - 0.0836 * Math.cos(6 * Math.PI * x)
        + 0.0069 * Math.cos(8 * Math.PI * x);
    default: throw new Error(`unknown window: ${name}`);
  }
}
export function magnitudeSpectrum(signal, sampleRate, options = {}) {
  const size = options.fftSize ?? nextPow2(Math.max(1024, signal.length));
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  const count = Math.min(signal.length, size);
  const window = options.window ?? "hann";
  for (let i = 0; i < count; i++) {
    re[i] = signal[i] * windowFunction(window, i, count);
  }
  fft(re, im);
  const bins = size / 2;
  const magnitudes = new Float64Array(bins);
  const frequencies = new Float64Array(bins);
  for (let i = 0; i < bins; i++) {
    magnitudes[i] = Math.hypot(re[i], im[i]) * 2 / count;
    frequencies[i] = i * sampleRate / size;
  }
  return { magnitudes, frequencies, fftSize: size, binWidthHz: sampleRate / size };
}
export function spectralCentroid(signal, sampleRate, options = {}) {
  const { magnitudes, frequencies } = magnitudeSpectrum(signal, sampleRate, options);
  let weighted = 0, total = 0;
  for (let i = 1; i < magnitudes.length; i++) {
    weighted += frequencies[i] * magnitudes[i];
    total += magnitudes[i];
  }
  return total > 0 ? weighted / total : 0;
}
export function spectralRolloff(signal, sampleRate, fraction = 0.85, options = {}) {
  const { magnitudes, frequencies } = magnitudeSpectrum(signal, sampleRate, options);
  const total = magnitudes.reduce((a, b) => a + b, 0);
  let cumulative = 0;
  for (let i = 0; i < magnitudes.length; i++) {
    cumulative += magnitudes[i];
    if (cumulative >= total * fraction) return frequencies[i];
  }
  return frequencies[frequencies.length - 1];
}
export function findPeaks(signal, sampleRate, options = {}) {
  const { magnitudes, frequencies } = magnitudeSpectrum(signal, sampleRate, options);
  const threshold = (options.thresholdRatio ?? 0.08) * Math.max(...magnitudes);
  const peaks = [];
  for (let i = 2; i < magnitudes.length - 2; i++) {
    if (magnitudes[i] < threshold) continue;
    if (magnitudes[i] <= magnitudes[i - 1] || magnitudes[i] <= magnitudes[i + 1]) continue;
    const alpha = magnitudes[i - 1], beta = magnitudes[i], gamma = magnitudes[i + 1];
    const denom = alpha - 2 * beta + gamma;
    const shift = denom === 0 ? 0 : 0.5 * (alpha - gamma) / denom;
    peaks.push({
      freq: frequencies[i] + shift * (sampleRate / (magnitudes.length * 2)),
      magnitude: beta - 0.25 * (alpha - gamma) * shift,
      bin: i,
    });
  }
  return peaks.sort((a, b) => b.magnitude - a.magnitude)
    .slice(0, options.maxPeaks ?? 24)
    .sort((a, b) => a.freq - b.freq);
}
export function estimateFundamental(signal, sampleRate, options = {}) {
  const peaks = findPeaks(signal, sampleRate, { ...options, maxPeaks: 32 });
  if (!peaks.length) return null;
  const minFreq = options.minFreq ?? 24;
  const candidates = peaks.filter((p) => p.freq >= minFreq);
  if (!candidates.length) return null;
  let best = null;
  for (const candidate of candidates.slice(0, 10)) {
    let score = candidate.magnitude;
    for (let harmonic = 2; harmonic <= 8; harmonic++) {
      const target = candidate.freq * harmonic;
      const match = candidates.find((p) => Math.abs(p.freq - target) / target < 0.025);
      if (match) score += match.magnitude / harmonic;
    }
    if (!best || score > best.score) best = { freq: candidate.freq, score };
  }
  return best ? best.freq : null;
}
export function harmonicProfile(signal, sampleRate, fundamental, count = 12) {
  const peaks = findPeaks(signal, sampleRate, { maxPeaks: 64, thresholdRatio: 0.01 });
  const profile = [];
  for (let n = 1; n <= count; n++) {
    const target = fundamental * n;
    const match = peaks
      .filter((p) => Math.abs(p.freq - target) / target < 0.03)
      .sort((a, b) => Math.abs(a.freq - target) - Math.abs(b.freq - target))[0];
    profile.push({
      n,
      targetFreq: target,
      foundFreq: match ? match.freq : null,
      magnitude: match ? match.magnitude : 0,
      centsOff: match ? 1200 * Math.log2(match.freq / target) : null,
    });
  }
  const peak = Math.max(...profile.map((p) => p.magnitude), 1e-12);
  for (const row of profile) row.relativeDb = 20 * Math.log10(Math.max(row.magnitude, 1e-12) / peak);
  return profile;
}
export function decayEnvelope(signal, sampleRate, windowMs = 50) {
  const windowFrames = Math.max(64, Math.round(sampleRate * windowMs / 1000));
  const points = [];
  for (let start = 0; start < signal.length; start += windowFrames) {
    const slice = signal.subarray(start, Math.min(signal.length, start + windowFrames));
    points.push({
      time: start / sampleRate,
      rms: rmsOf(slice),
      peak: peakOf(slice),
      db: 20 * Math.log10(Math.max(rmsOf(slice), 1e-12)),
    });
  }
  return points;
}
export function estimateDecayT60(signal, sampleRate) {
  const envelope = decayEnvelope(signal, sampleRate, 40);
  if (envelope.length < 4) return 0;
  const peakDb = Math.max(...envelope.map((p) => p.db));
  const startIndex = envelope.findIndex((p) => p.db >= peakDb - 1);
  const endIndex = envelope.findIndex((p, i) => i > startIndex && p.db <= peakDb - 30);
  if (endIndex < 0) {
    const last = envelope[envelope.length - 1];
    const drop = peakDb - last.db;
    return drop > 1 ? (last.time - envelope[startIndex].time) * 60 / drop : Infinity;
  }
  return (envelope[endIndex].time - envelope[startIndex].time) * 2;
}
export function compareRenders(a, b) {
  const length = Math.min(a.left.length, b.left.length);
  let diffEnergy = 0, energyA = 0;
  for (let i = 0; i < length; i++) {
    const d = a.left[i] - b.left[i];
    diffEnergy += d * d;
    energyA += a.left[i] * a.left[i];
  }
  return {
    differenceRms: Math.sqrt(diffEnergy / Math.max(1, length)),
    relativeDifference: energyA > 0 ? Math.sqrt(diffEnergy / energyA) : 0,
    peakA: peakOf(a.left),
    peakB: peakOf(b.left),
    identical: diffEnergy === 0,
  };
}
