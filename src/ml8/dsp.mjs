import { logSumExp } from './linalg.mjs';
export const DEFAULT_FRONTEND = Object.freeze({
  sampleRate: 16000,
  frameLengthMs: 25,
  frameShiftMs: 10,
  preEmphasis: 0.97,
  numMelBins: 26,
  numMfcc: 13,
  lowFreq: 20,
  highFreq: null,
  window: 'hamming',
  lifter: 22,
  includeEnergy: true,
});
export function nextPow2(n) {
  if (n <= 1) {
    return 1;
  }
  let power = 1;
  while (power < n) {
    power *= 2;
  }
  return power;
}
export function isPow2(n) {
  return n > 0 && (n & (n - 1)) === 0;
}
export function preEmphasis(signal, coefficient = 0.97) {
  if (coefficient < 0 || coefficient >= 1) {
    throw new RangeError('pre-emphasis coefficient must lie in [0,1)');
  }
  const out = new Float64Array(signal.length);
  if (signal.length === 0) {
    return out;
  }
  out[0] = signal[0] * (1 - coefficient);
  for (let i = 1; i < signal.length; i++) {
    out[i] = signal[i] - coefficient * signal[i - 1];
  }
  return out;
}
export function deEmphasis(signal, coefficient = 0.97) {
  const out = new Float64Array(signal.length);
  let previous = 0;
  for (let i = 0; i < signal.length; i++) {
    const value = signal[i] + coefficient * previous;
    out[i] = value;
    previous = value;
  }
  return out;
}
export function removeDc(signal) {
  if (signal.length === 0) {
    return new Float64Array(0);
  }
  let mean = 0;
  for (const value of signal) {
    mean += value;
  }
  mean /= signal.length;
  const out = new Float64Array(signal.length);
  for (let i = 0; i < signal.length; i++) {
    out[i] = signal[i] - mean;
  }
  return out;
}
export function normalizePeak(signal, target = 0.99) {
  let peak = 0;
  for (const value of signal) {
    peak = Math.max(peak, Math.abs(value));
  }
  const out = Float64Array.from(signal);
  if (peak === 0) {
    return out;
  }
  const gain = target / peak;
  for (let i = 0; i < out.length; i++) {
    out[i] *= gain;
  }
  return out;
}
export function rms(signal) {
  if (signal.length === 0) {
    return 0;
  }
  let sum = 0;
  for (const value of signal) {
    sum += value * value;
  }
  return Math.sqrt(sum / signal.length);
}
export function frameSignal(signal, frameLength, frameShift, padEnd = true) {
  if (frameLength <= 0 || frameShift <= 0) {
    throw new RangeError('frame dimensions must be positive');
  }
  if (signal.length === 0) {
    return [];
  }
  let numFrames;
  if (signal.length <= frameLength) {
    numFrames = 1;
  } else if (padEnd) {
    numFrames = 1 + Math.ceil((signal.length - frameLength) / frameShift);
  } else {
    numFrames = 1 + Math.floor((signal.length - frameLength) / frameShift);
  }
  const frames = [];
  for (let f = 0; f < numFrames; f++) {
    const frame = new Float64Array(frameLength);
    const start = f * frameShift;
    for (let i = 0; i < frameLength; i++) {
      const index = start + i;
      frame[i] = index < signal.length ? signal[index] : 0;
    }
    frames.push(frame);
  }
  return frames;
}
export function hammingWindow(length) {
  const out = new Float64Array(length);
  if (length === 1) {
    out[0] = 1;
    return out;
  }
  for (let i = 0; i < length; i++) {
    out[i] = 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (length - 1));
  }
  return out;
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
export function blackmanWindow(length) {
  const out = new Float64Array(length);
  if (length === 1) {
    out[0] = 1;
    return out;
  }
  for (let i = 0; i < length; i++) {
    const phase = (2 * Math.PI * i) / (length - 1);
    out[i] = 0.42 - 0.5 * Math.cos(phase) + 0.08 * Math.cos(2 * phase);
  }
  return out;
}
export function rectangularWindow(length) {
  return new Float64Array(length).fill(1);
}
export function makeWindow(name, length) {
  if (name === 'hamming') {
    return hammingWindow(length);
  }
  if (name === 'hann') {
    return hannWindow(length);
  }
  if (name === 'blackman') {
    return blackmanWindow(length);
  }
  if (name === 'rectangular' || name === 'rect') {
    return rectangularWindow(length);
  }
  throw new RangeError(`unknown window: ${name}`);
}
export function applyWindow(frame, window) {
  if (frame.length !== window.length) {
    throw new RangeError('window length mismatch');
  }
  const out = new Float64Array(frame.length);
  for (let i = 0; i < frame.length; i++) {
    out[i] = frame[i] * window[i];
  }
  return out;
}
export function fft(realInput, imagInput = null) {
  const n = realInput.length;
  if (!isPow2(n)) {
    throw new RangeError('fft length must be a power of two');
  }
  const real = Float64Array.from(realInput);
  const imag = imagInput === null ? new Float64Array(n) : Float64Array.from(imagInput);
  if (imag.length !== n) {
    throw new RangeError('fft imaginary length mismatch');
  }
  let j = 0;
  for (let i = 1; i < n; i++) {
    let bit = n >> 1;
    while (j & bit) {
      j ^= bit;
      bit >>= 1;
    }
    j |= bit;
    if (i < j) {
      const tmpReal = real[i];
      real[i] = real[j];
      real[j] = tmpReal;
      const tmpImag = imag[i];
      imag[i] = imag[j];
      imag[j] = tmpImag;
    }
  }
  for (let size = 2; size <= n; size *= 2) {
    const half = size / 2;
    const angleStep = (-2 * Math.PI) / size;
    for (let start = 0; start < n; start += size) {
      for (let k = 0; k < half; k++) {
        const angle = angleStep * k;
        const wr = Math.cos(angle);
        const wi = Math.sin(angle);
        const evenIndex = start + k;
        const oddIndex = start + k + half;
        const oddReal = real[oddIndex] * wr - imag[oddIndex] * wi;
        const oddImag = real[oddIndex] * wi + imag[oddIndex] * wr;
        real[oddIndex] = real[evenIndex] - oddReal;
        imag[oddIndex] = imag[evenIndex] - oddImag;
        real[evenIndex] += oddReal;
        imag[evenIndex] += oddImag;
      }
    }
  }
  return { real, imag };
}
export function ifft(realInput, imagInput) {
  const n = realInput.length;
  const conjugatedImag = Float64Array.from(imagInput, (value) => -value);
  const result = fft(realInput, conjugatedImag);
  const real = new Float64Array(n);
  const imag = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    real[i] = result.real[i] / n;
    imag[i] = -result.imag[i] / n;
  }
  return { real, imag };
}
export function powerSpectrum(frame, fftSize = null) {
  const size = fftSize === null ? nextPow2(frame.length) : fftSize;
  if (size < frame.length) {
    throw new RangeError('fftSize smaller than frame');
  }
  const padded = new Float64Array(size);
  padded.set(frame);
  const spectrum = fft(padded);
  const bins = Math.floor(size / 2) + 1;
  const out = new Float64Array(bins);
  for (let i = 0; i < bins; i++) {
    const re = spectrum.real[i];
    const im = spectrum.imag[i];
    out[i] = (re * re + im * im) / size;
  }
  return out;
}
export function magnitudeSpectrum(frame, fftSize = null) {
  const power = powerSpectrum(frame, fftSize);
  const out = new Float64Array(power.length);
  for (let i = 0; i < power.length; i++) {
    out[i] = Math.sqrt(power[i]);
  }
  return out;
}
export function hzToMel(freq) {
  if (freq < 0) {
    throw new RangeError('frequency must be non-negative');
  }
  return 2595 * Math.log10(1 + freq / 700);
}
export function melToHz(mel) {
  return 700 * (10 ** (mel / 2595) - 1);
}
export function hzToMelSlaney(freq) {
  const linearThreshold = 1000;
  const logStep = Math.log(6.4) / 27;
  if (freq < linearThreshold) {
    return freq / (200 / 3);
  }
  return 15 + Math.log(freq / linearThreshold) / logStep;
}
export function melToHzSlaney(mel) {
  const logStep = Math.log(6.4) / 27;
  if (mel < 15) {
    return mel * (200 / 3);
  }
  return 1000 * Math.exp(logStep * (mel - 15));
}
export function melFilterbank(options = {}) {
  const sampleRate = options.sampleRate ?? 16000;
  const fftSize = options.fftSize ?? 512;
  const numBins = options.numMelBins ?? 26;
  const lowFreq = options.lowFreq ?? 20;
  const highFreq = options.highFreq ?? sampleRate / 2;
  if (highFreq > sampleRate / 2) {
    throw new RangeError('highFreq exceeds Nyquist');
  }
  if (lowFreq < 0 || lowFreq >= highFreq) {
    throw new RangeError('invalid mel frequency range');
  }
  const lowMel = hzToMel(lowFreq);
  const highMel = hzToMel(highFreq);
  const melPoints = new Float64Array(numBins + 2);
  for (let i = 0; i < numBins + 2; i++) {
    melPoints[i] = lowMel + ((highMel - lowMel) * i) / (numBins + 1);
  }
  const hzPoints = Array.from(melPoints, (mel) => melToHz(mel));
  const binPoints = hzPoints.map((hz) => Math.floor(((fftSize + 1) * hz) / sampleRate));
  const numSpectrumBins = Math.floor(fftSize / 2) + 1;
  const filters = [];
  for (let m = 0; m < numBins; m++) {
    const filter = new Float64Array(numSpectrumBins);
    const left = binPoints[m];
    const center = binPoints[m + 1];
    const right = binPoints[m + 2];
    for (let bin = left; bin < center; bin++) {
      if (bin >= 0 && bin < numSpectrumBins && center > left) {
        filter[bin] = (bin - left) / (center - left);
      }
    }
    for (let bin = center; bin < right; bin++) {
      if (bin >= 0 && bin < numSpectrumBins && right > center) {
        filter[bin] = (right - bin) / (right - center);
      }
    }
    if (center >= 0 && center < numSpectrumBins) {
      filter[center] = Math.max(filter[center], 1);
    }
    if (options.normalize === 'slaney') {
      const enorm = 2 / (hzPoints[m + 2] - hzPoints[m]);
      for (let bin = 0; bin < numSpectrumBins; bin++) {
        filter[bin] *= enorm;
      }
    }
    filters.push(filter);
  }
  return { filters, hzPoints, binPoints, fftSize, sampleRate };
}
export function applyFilterbank(power, filterbank) {
  const filters = filterbank.filters ?? filterbank;
  const out = new Float64Array(filters.length);
  for (let m = 0; m < filters.length; m++) {
    const filter = filters[m];
    if (filter.length !== power.length) {
      throw new RangeError('filterbank spectrum length mismatch');
    }
    let sum = 0;
    for (let bin = 0; bin < power.length; bin++) {
      sum += filter[bin] * power[bin];
    }
    out[m] = sum;
  }
  return out;
}
export function dctII(input, numCoefficients = null) {
  const n = input.length;
  const count = numCoefficients === null ? n : numCoefficients;
  if (count > n) {
    throw new RangeError('more DCT coefficients than inputs');
  }
  const out = new Float64Array(count);
  for (let k = 0; k < count; k++) {
    let sum = 0;
    for (let i = 0; i < n; i++) {
      sum += input[i] * Math.cos((Math.PI * k * (2 * i + 1)) / (2 * n));
    }
    out[k] = sum * Math.sqrt(2 / n);
    if (k === 0) {
      out[k] /= Math.sqrt(2);
    }
  }
  return out;
}
export function lifterCoefficients(coefficients, lifter = 22) {
  const out = Float64Array.from(coefficients);
  if (lifter <= 0) {
    return out;
  }
  for (let i = 0; i < out.length; i++) {
    out[i] *= 1 + (lifter / 2) * Math.sin((Math.PI * i) / lifter);
  }
  return out;
}
export function frameEnergy(frame) {
  let sum = 0;
  for (const value of frame) {
    sum += value * value;
  }
  return sum;
}
export function zeroCrossingRate(frame) {
  if (frame.length < 2) {
    return 0;
  }
  let crossings = 0;
  for (let i = 1; i < frame.length; i++) {
    if ((frame[i - 1] >= 0 && frame[i] < 0) || (frame[i - 1] < 0 && frame[i] >= 0)) {
      crossings++;
    }
  }
  return crossings / (frame.length - 1);
}
export function spectralCentroid(power, sampleRate, fftSize) {
  let weighted = 0;
  let total = 0;
  for (let bin = 0; bin < power.length; bin++) {
    const freq = (bin * sampleRate) / fftSize;
    weighted += freq * power[bin];
    total += power[bin];
  }
  if (total === 0) {
    return 0;
  }
  return weighted / total;
}
export function spectralFlatness(power) {
  if (power.length === 0) {
    return 0;
  }
  let logSum = 0;
  let arithmetic = 0;
  for (const value of power) {
    const floored = Math.max(value, 1e-12);
    logSum += Math.log(floored);
    arithmetic += floored;
  }
  const geometric = Math.exp(logSum / power.length);
  arithmetic /= power.length;
  if (arithmetic === 0) {
    return 0;
  }
  return geometric / arithmetic;
}
export function spectralRolloff(power, sampleRate, fftSize, fraction = 0.85) {
  let total = 0;
  for (const value of power) {
    total += value;
  }
  if (total === 0) {
    return 0;
  }
  let cumulative = 0;
  for (let bin = 0; bin < power.length; bin++) {
    cumulative += power[bin];
    if (cumulative >= fraction * total) {
      return (bin * sampleRate) / fftSize;
    }
  }
  return sampleRate / 2;
}
export class FrontEnd {
  constructor(options = {}) {
    this.config = { ...DEFAULT_FRONTEND, ...options };
    const cfg = this.config;
    this.frameLength = Math.round((cfg.frameLengthMs * cfg.sampleRate) / 1000);
    this.frameShift = Math.round((cfg.frameShiftMs * cfg.sampleRate) / 1000);
    this.fftSize = options.fftSize ?? nextPow2(this.frameLength);
    this.window = makeWindow(cfg.window, this.frameLength);
    this.filterbank = melFilterbank({
      sampleRate: cfg.sampleRate,
      fftSize: this.fftSize,
      numMelBins: cfg.numMelBins,
      lowFreq: cfg.lowFreq,
      highFreq: cfg.highFreq ?? cfg.sampleRate / 2,
      normalize: options.melNormalize,
    });
  }
  frames(signal) {
    const emphasized = preEmphasis(removeDc(signal), this.config.preEmphasis);
    return frameSignal(emphasized, this.frameLength, this.frameShift, true);
  }
  logMelFrame(frame) {
    const windowed = applyWindow(frame, this.window);
    const power = powerSpectrum(windowed, this.fftSize);
    const melEnergies = applyFilterbank(power, this.filterbank);
    const out = new Float64Array(melEnergies.length);
    for (let i = 0; i < melEnergies.length; i++) {
      out[i] = Math.log(Math.max(melEnergies[i], 1e-10));
    }
    return out;
  }
  logMel(signal) {
    return this.frames(signal).map((frame) => this.logMelFrame(frame));
  }
  mfccFrame(frame) {
    const logMel = this.logMelFrame(frame);
    const cepstra = dctII(logMel, this.config.numMfcc);
    const lifted = lifterCoefficients(cepstra, this.config.lifter);
    if (this.config.includeEnergy) {
      lifted[0] = Math.log(Math.max(frameEnergy(frame), 1e-10));
    }
    return lifted;
  }
  mfcc(signal) {
    return this.frames(signal).map((frame) => this.mfccFrame(frame));
  }
  features(signal, kind = 'mfcc-delta') {
    if (kind === 'logmel') {
      return this.logMel(signal);
    }
    if (kind === 'mfcc') {
      return this.mfcc(signal);
    }
    if (kind === 'mfcc-delta') {
      return appendDeltas(this.mfcc(signal), 2);
    }
    if (kind === 'logmel-delta') {
      return appendDeltas(this.logMel(signal), 1);
    }
    throw new RangeError(`unknown feature kind: ${kind}`);
  }
  frameTimes(numFrames) {
    const times = [];
    for (let i = 0; i < numFrames; i++) {
      times.push({
        startSec: (i * this.frameShift) / this.config.sampleRate,
        centerSec: (i * this.frameShift + this.frameLength / 2) / this.config.sampleRate,
        endSec: (i * this.frameShift + this.frameLength) / this.config.sampleRate,
      });
    }
    return times;
  }
}
export function computeDeltas(features, window = 2) {
  if (features.length === 0) {
    return [];
  }
  const dim = features[0].length;
  let denominator = 0;
  for (let n = 1; n <= window; n++) {
    denominator += 2 * n * n;
  }
  const out = [];
  for (let t = 0; t < features.length; t++) {
    const delta = new Float64Array(dim);
    for (let n = 1; n <= window; n++) {
      const ahead = features[Math.min(features.length - 1, t + n)];
      const behind = features[Math.max(0, t - n)];
      for (let d = 0; d < dim; d++) {
        delta[d] += n * (ahead[d] - behind[d]);
      }
    }
    for (let d = 0; d < dim; d++) {
      delta[d] /= denominator;
    }
    out.push(delta);
  }
  return out;
}
export function appendDeltas(features, order = 2, window = 2) {
  if (order < 0 || order > 2) {
    throw new RangeError('delta order must be 0, 1 or 2');
  }
  if (features.length === 0 || order === 0) {
    return features.map((row) => Float64Array.from(row));
  }
  const first = computeDeltas(features, window);
  const second = order === 2 ? computeDeltas(first, window) : null;
  const out = [];
  for (let t = 0; t < features.length; t++) {
    const parts = [features[t], first[t]];
    if (second !== null) {
      parts.push(second[t]);
    }
    const total = parts.reduce((acc, part) => acc + part.length, 0);
    const row = new Float64Array(total);
    let offset = 0;
    for (const part of parts) {
      row.set(part, offset);
      offset += part.length;
    }
    out.push(row);
  }
  return out;
}
export function spliceContext(features, left = 2, right = 2) {
  if (features.length === 0) {
    return [];
  }
  const dim = features[0].length;
  const width = left + right + 1;
  const out = [];
  for (let t = 0; t < features.length; t++) {
    const row = new Float64Array(dim * width);
    for (let offset = -left; offset <= right; offset++) {
      const index = Math.min(features.length - 1, Math.max(0, t + offset));
      row.set(features[index], (offset + left) * dim);
    }
    out.push(row);
  }
  return out;
}
export function cepstralMeanNormalization(features, window = 0) {
  if (features.length === 0) {
    return [];
  }
  const dim = features[0].length;
  const out = [];
  if (window <= 0) {
    const mean = new Float64Array(dim);
    for (const row of features) {
      for (let d = 0; d < dim; d++) {
        mean[d] += row[d];
      }
    }
    for (let d = 0; d < dim; d++) {
      mean[d] /= features.length;
    }
    for (const row of features) {
      const copy = new Float64Array(dim);
      for (let d = 0; d < dim; d++) {
        copy[d] = row[d] - mean[d];
      }
      out.push(copy);
    }
    return out;
  }
  for (let t = 0; t < features.length; t++) {
    const start = Math.max(0, t - window);
    const end = Math.min(features.length, t + window + 1);
    const copy = new Float64Array(dim);
    for (let d = 0; d < dim; d++) {
      let sum = 0;
      for (let i = start; i < end; i++) {
        sum += features[i][d];
      }
      copy[d] = features[t][d] - sum / (end - start);
    }
    out.push(copy);
  }
  return out;
}
export function cepstralMeanVarianceNormalization(features) {
  if (features.length === 0) {
    return [];
  }
  const dim = features[0].length;
  const mean = new Float64Array(dim);
  for (const row of features) {
    for (let d = 0; d < dim; d++) {
      mean[d] += row[d];
    }
  }
  for (let d = 0; d < dim; d++) {
    mean[d] /= features.length;
  }
  const variance = new Float64Array(dim);
  for (const row of features) {
    for (let d = 0; d < dim; d++) {
      const diff = row[d] - mean[d];
      variance[d] += diff * diff;
    }
  }
  const std = new Float64Array(dim);
  for (let d = 0; d < dim; d++) {
    std[d] = Math.sqrt(variance[d] / features.length) || 1;
  }
  return features.map((row) => {
    const copy = new Float64Array(dim);
    for (let d = 0; d < dim; d++) {
      copy[d] = (row[d] - mean[d]) / std[d];
    }
    return copy;
  });
}
export function logMelToDb(logMel, topDb = 80) {
  let max = -Infinity;
  for (const row of logMel) {
    for (const value of row) {
      max = Math.max(max, value);
    }
  }
  const floor = max - topDb / (10 / Math.log(10));
  return logMel.map((row) => {
    const copy = new Float64Array(row.length);
    for (let i = 0; i < row.length; i++) {
      copy[i] = Math.max(row[i], floor);
    }
    return copy;
  });
}
export function resampleLinear(signal, fromRate, toRate) {
  if (fromRate <= 0 || toRate <= 0) {
    throw new RangeError('sample rates must be positive');
  }
  if (fromRate === toRate) {
    return Float64Array.from(signal);
  }
  const ratio = toRate / fromRate;
  const outLength = Math.max(1, Math.round(signal.length * ratio));
  const out = new Float64Array(outLength);
  for (let i = 0; i < outLength; i++) {
    const position = i / ratio;
    const index = Math.floor(position);
    const fraction = position - index;
    const current = signal[Math.min(index, signal.length - 1)] ?? 0;
    const next = signal[Math.min(index + 1, signal.length - 1)] ?? current;
    out[i] = current * (1 - fraction) + next * fraction;
  }
  return out;
}
export function autocorrelation(frame, maxLag = null) {
  const limit = maxLag === null ? frame.length - 1 : Math.min(maxLag, frame.length - 1);
  const out = new Float64Array(limit + 1);
  for (let lag = 0; lag <= limit; lag++) {
    let sum = 0;
    for (let i = 0; i + lag < frame.length; i++) {
      sum += frame[i] * frame[i + lag];
    }
    out[lag] = sum;
  }
  return out;
}
export function estimatePitch(frame, sampleRate, minFreq = 60, maxFreq = 400) {
  const minLag = Math.floor(sampleRate / maxFreq);
  const maxLag = Math.min(frame.length - 1, Math.ceil(sampleRate / minFreq));
  if (maxLag <= minLag) {
    return { frequency: 0, confidence: 0, lag: 0 };
  }
  const corr = autocorrelation(frame, maxLag);
  if (corr[0] <= 0) {
    return { frequency: 0, confidence: 0, lag: 0 };
  }
  let bestLag = minLag;
  let bestValue = -Infinity;
  for (let lag = minLag; lag <= maxLag; lag++) {
    if (corr[lag] > bestValue) {
      bestValue = corr[lag];
      bestLag = lag;
    }
  }
  const confidence = bestValue / corr[0];
  let refinedLag = bestLag;
  if (bestLag > 0 && bestLag < corr.length - 1) {
    const alpha = corr[bestLag - 1];
    const beta = corr[bestLag];
    const gamma = corr[bestLag + 1];
    const denom = alpha - 2 * beta + gamma;
    if (denom !== 0) {
      refinedLag = bestLag + (0.5 * (alpha - gamma)) / denom;
    }
  }
  return { frequency: sampleRate / refinedLag, confidence, lag: refinedLag };
}
export function linearPredictiveCoefficients(frame, order = 12) {
  const corr = autocorrelation(frame, order);
  const coeffs = new Float64Array(order + 1);
  coeffs[0] = 1;
  if (corr[0] === 0) {
    return coeffs;
  }
  const reflection = new Float64Array(order);
  let error = corr[0];
  const previous = new Float64Array(order + 1);
  previous[0] = 1;
  for (let i = 1; i <= order; i++) {
    let acc = corr[i];
    for (let j = 1; j < i; j++) {
      acc += previous[j] * corr[i - j];
    }
    const k = -acc / error;
    reflection[i - 1] = k;
    coeffs[i] = k;
    for (let j = 1; j < i; j++) {
      coeffs[j] = previous[j] + k * previous[i - j];
    }
    for (let j = 0; j <= i; j++) {
      previous[j] = coeffs[j];
    }
    error *= 1 - k * k;
    if (error <= 0) {
      break;
    }
  }
  return coeffs;
}
export function logSumExpFrames(frames) {
  return frames.map((row) => logSumExp(Array.from(row)));
}
