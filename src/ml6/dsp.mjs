import { RNG, clamp } from "./rng.mjs";
export function isPowerOfTwo(value) {
  return value > 0 && (value & (value - 1)) === 0;
}
export function nextPowerOfTwo(value) {
  let result = 1;
  while (result < value) result <<= 1;
  return result;
}
export function bitReversePermutation(length) {
  const bits = Math.log2(length);
  const out = new Uint32Array(length);
  for (let i = 0; i < length; i++) {
    let reversed = 0;
    let value = i;
    for (let b = 0; b < bits; b++) {
      reversed = (reversed << 1) | (value & 1);
      value >>= 1;
    }
    out[i] = reversed;
  }
  return out;
}
export function fftInPlace(re, im, inverse = false) {
  const n = re.length;
  if (!isPowerOfTwo(n)) throw new RangeError("FFT length must be a power of two");
  const permutation = bitReversePermutation(n);
  for (let i = 0; i < n; i++) {
    const j = permutation[i];
    if (j > i) {
      const tmpRe = re[i];
      re[i] = re[j];
      re[j] = tmpRe;
      const tmpIm = im[i];
      im[i] = im[j];
      im[j] = tmpIm;
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    const angleStep = ((inverse ? 2 : -2) * Math.PI) / size;
    for (let start = 0; start < n; start += size) {
      for (let k = 0; k < half; k++) {
        const angle = angleStep * k;
        const wr = Math.cos(angle);
        const wi = Math.sin(angle);
        const evenIndex = start + k;
        const oddIndex = start + k + half;
        const oddRe = re[oddIndex] * wr - im[oddIndex] * wi;
        const oddIm = re[oddIndex] * wi + im[oddIndex] * wr;
        re[oddIndex] = re[evenIndex] - oddRe;
        im[oddIndex] = im[evenIndex] - oddIm;
        re[evenIndex] += oddRe;
        im[evenIndex] += oddIm;
      }
    }
  }
  if (inverse) {
    for (let i = 0; i < n; i++) {
      re[i] /= n;
      im[i] /= n;
    }
  }
  return { re, im };
}
export function fft(signal) {
  const n = nextPowerOfTwo(signal.length);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let i = 0; i < signal.length; i++) re[i] = signal[i];
  fftInPlace(re, im, false);
  return { re, im, size: n };
}
export function ifft(reInput, imInput) {
  const re = Float64Array.from(reInput);
  const im = Float64Array.from(imInput);
  fftInPlace(re, im, true);
  return { re, im, size: re.length };
}
export function rfft(signal, fftSize = nextPowerOfTwo(signal.length)) {
  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);
  const count = Math.min(signal.length, fftSize);
  for (let i = 0; i < count; i++) re[i] = signal[i];
  fftInPlace(re, im, false);
  const bins = fftSize / 2 + 1;
  return { re: re.slice(0, bins), im: im.slice(0, bins), fftSize, bins };
}
export function irfft(reBins, imBins, fftSize, outputLength = fftSize) {
  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);
  const bins = fftSize / 2 + 1;
  for (let k = 0; k < bins; k++) {
    re[k] = reBins[k];
    im[k] = imBins[k];
  }
  for (let k = 1; k < bins - 1; k++) {
    re[fftSize - k] = reBins[k];
    im[fftSize - k] = -imBins[k];
  }
  fftInPlace(re, im, true);
  return re.slice(0, outputLength);
}
export function magnitudeSpectrum(re, im) {
  const out = new Float64Array(re.length);
  for (let i = 0; i < re.length; i++) out[i] = Math.hypot(re[i], im[i]);
  return out;
}
export function phaseSpectrum(re, im) {
  const out = new Float64Array(re.length);
  for (let i = 0; i < re.length; i++) out[i] = Math.atan2(im[i], re[i]);
  return out;
}
export function polarToCartesian(magnitude, phase) {
  const re = new Float64Array(magnitude.length);
  const im = new Float64Array(magnitude.length);
  for (let i = 0; i < magnitude.length; i++) {
    re[i] = magnitude[i] * Math.cos(phase[i]);
    im[i] = magnitude[i] * Math.sin(phase[i]);
  }
  return { re, im };
}
export function hannWindow(length, periodic = true) {
  const out = new Float64Array(length);
  const denom = periodic ? length : length - 1;
  for (let i = 0; i < length; i++) out[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / denom);
  return out;
}
export function hammingWindow(length) {
  const out = new Float64Array(length);
  for (let i = 0; i < length; i++) out[i] = 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (length - 1));
  return out;
}
export function blackmanWindow(length) {
  const out = new Float64Array(length);
  for (let i = 0; i < length; i++) {
    const phase = (2 * Math.PI * i) / (length - 1);
    out[i] = 0.42 - 0.5 * Math.cos(phase) + 0.08 * Math.cos(2 * phase);
  }
  return out;
}
export function bartlettWindow(length) {
  const out = new Float64Array(length);
  for (let i = 0; i < length; i++) out[i] = 1 - Math.abs((i - (length - 1) / 2) / ((length - 1) / 2));
  return out;
}
export function makeWindow(kind, length) {
  if (kind === "hamming") return hammingWindow(length);
  if (kind === "blackman") return blackmanWindow(length);
  if (kind === "bartlett") return bartlettWindow(length);
  if (kind === "rect") return new Float64Array(length).fill(1);
  return hannWindow(length);
}
export function frameSignal(signal, frameLength, hop, padEnd = true) {
  const frames = [];
  if (signal.length === 0) return frames;
  const frameCount = padEnd
    ? Math.max(1, Math.ceil(Math.max(0, signal.length - frameLength) / hop) + 1)
    : Math.floor((signal.length - frameLength) / hop) + 1;
  for (let index = 0; index < frameCount; index++) {
    const frame = new Float64Array(frameLength);
    const start = index * hop;
    for (let i = 0; i < frameLength; i++) {
      const source = start + i;
      frame[i] = source < signal.length ? signal[source] : 0;
    }
    frames.push(frame);
  }
  return frames;
}
export function overlapAdd(frames, hop, window = null, outputLength = null) {
  if (!frames.length) return new Float64Array(0);
  const frameLength = frames[0].length;
  const length = outputLength ?? (frames.length - 1) * hop + frameLength;
  const out = new Float64Array(length);
  const envelope = new Float64Array(length);
  frames.forEach((frame, index) => {
    const start = index * hop;
    for (let i = 0; i < frameLength; i++) {
      const position = start + i;
      if (position >= length) break;
      const weight = window ? window[i] : 1;
      out[position] += frame[i] * weight;
      envelope[position] += weight * weight;
    }
  });
  for (let i = 0; i < length; i++) {
    if (envelope[i] > 1e-10) out[i] /= envelope[i];
  }
  return out;
}
export function stft(signal, options = {}) {
  const fftSize = options.fftSize ?? 512;
  const hop = options.hop ?? fftSize / 4;
  const window = makeWindow(options.window ?? "hann", fftSize);
  const centerPad = options.center ?? true;
  let padded = signal;
  if (centerPad) {
    const pad = Math.floor(fftSize / 2);
    padded = new Float64Array(signal.length + 2 * pad);
    for (let i = 0; i < signal.length; i++) padded[pad + i] = signal[i];
    for (let i = 0; i < pad; i++) {
      padded[pad - 1 - i] = signal[Math.min(signal.length - 1, i + 1)] ?? 0;
      padded[pad + signal.length + i] = signal[Math.max(0, signal.length - 2 - i)] ?? 0;
    }
  }
  const frames = frameSignal(padded, fftSize, hop, true);
  const bins = fftSize / 2 + 1;
  const re = [];
  const im = [];
  const mag = [];
  const phase = [];
  for (const frame of frames) {
    const windowed = new Float64Array(fftSize);
    for (let i = 0; i < fftSize; i++) windowed[i] = frame[i] * window[i];
    const spectrum = rfft(windowed, fftSize);
    re.push(Array.from(spectrum.re));
    im.push(Array.from(spectrum.im));
    mag.push(Array.from(magnitudeSpectrum(spectrum.re, spectrum.im)));
    phase.push(Array.from(phaseSpectrum(spectrum.re, spectrum.im)));
  }
  return { re, im, mag, phase, fftSize, hop, bins, frames: frames.length, window, signalLength: signal.length, center: centerPad };
}
export function istft(spec, options = {}) {
  const fftSize = spec.fftSize;
  const hop = spec.hop;
  const window = spec.window ?? makeWindow(options.window ?? "hann", fftSize);
  const frames = [];
  for (let f = 0; f < spec.re.length; f++) {
    frames.push(irfft(spec.re[f], spec.im[f], fftSize, fftSize));
  }
  const expected = options.length ?? spec.signalLength;
  const paddedLength = spec.center && expected ? expected + fftSize : undefined;
  const joined = overlapAdd(frames, hop, window, paddedLength);
  if (spec.center && expected) {
    const pad = Math.floor(fftSize / 2);
    return joined.slice(pad, pad + expected);
  }
  return expected ? joined.slice(0, expected) : joined;
}
export function hzToMel(hz) {
  return 2595 * Math.log10(1 + hz / 700);
}
export function melToHz(mel) {
  return 700 * (10 ** (mel / 2595) - 1);
}
export function hzToMelSlaney(hz) {
  const fSp = 200 / 3;
  const minLogHz = 1000;
  const minLogMel = minLogHz / fSp;
  const logStep = Math.log(6.4) / 27;
  return hz < minLogHz ? hz / fSp : minLogMel + Math.log(hz / minLogHz) / logStep;
}
export function melToHzSlaney(mel) {
  const fSp = 200 / 3;
  const minLogHz = 1000;
  const minLogMel = minLogHz / fSp;
  const logStep = Math.log(6.4) / 27;
  return mel < minLogMel ? mel * fSp : minLogHz * Math.exp(logStep * (mel - minLogMel));
}
export function melFilterbank(options = {}) {
  const sampleRate = options.sampleRate ?? 16000;
  const fftSize = options.fftSize ?? 512;
  const nMels = options.nMels ?? 40;
  const fMin = options.fMin ?? 0;
  const fMax = options.fMax ?? sampleRate / 2;
  const bins = fftSize / 2 + 1;
  const melMin = hzToMel(fMin);
  const melMax = hzToMel(fMax);
  const points = [];
  for (let i = 0; i < nMels + 2; i++) points.push(melToHz(melMin + ((melMax - melMin) * i) / (nMels + 1)));
  const bank = [];
  for (let m = 0; m < nMels; m++) {
    const row = new Float64Array(bins);
    const left = points[m];
    const center = points[m + 1];
    const right = points[m + 2];
    for (let bin = 0; bin < bins; bin++) {
      const freq = (bin * sampleRate) / fftSize;
      if (freq > left && freq <= center) row[bin] = (freq - left) / Math.max(1e-12, center - left);
      else if (freq > center && freq < right) row[bin] = (right - freq) / Math.max(1e-12, right - center);
      else row[bin] = 0;
    }
    if (options.normalize !== false) {
      const enorm = 2 / Math.max(1e-12, right - left);
      for (let bin = 0; bin < bins; bin++) row[bin] *= enorm;
    }
    bank.push(Array.from(row));
  }
  return { bank, points, nMels, bins, sampleRate, fftSize, fMin, fMax };
}
export function applyFilterbank(magnitudeFrames, bank) {
  return magnitudeFrames.map((frame) => {
    const out = [];
    for (const filter of bank) {
      let sum = 0;
      for (let bin = 0; bin < frame.length; bin++) sum += filter[bin] * frame[bin];
      out.push(sum);
    }
    return out;
  });
}
export function powerFrames(magnitudeFrames, exponent = 2) {
  return magnitudeFrames.map((frame) => frame.map((value) => value ** exponent));
}
export function logMelTransform(melFrames, floor = 1e-10) {
  return melFrames.map((frame) => frame.map((value) => Math.log(Math.max(floor, value))));
}
export function inverseLogMel(logMelFrames) {
  return logMelFrames.map((frame) => frame.map((value) => Math.exp(clamp(value, -30, 30))));
}
export function dbTransform(melFrames, reference = 1, floorDb = -80) {
  return melFrames.map((frame) =>
    frame.map((value) => Math.max(floorDb, 10 * Math.log10(Math.max(1e-12, value / reference)))),
  );
}
export function melSpectrogram(signal, options = {}) {
  const sampleRate = options.sampleRate ?? 16000;
  const fftSize = options.fftSize ?? 512;
  const hop = options.hop ?? 128;
  const nMels = options.nMels ?? 40;
  const spec = stft(signal, { fftSize, hop, window: options.window });
  const filterbank = melFilterbank({ sampleRate, fftSize, nMels, fMin: options.fMin, fMax: options.fMax });
  const power = powerFrames(spec.mag, options.power ?? 2);
  const mel = applyFilterbank(power, filterbank.bank);
  const logMel = logMelTransform(mel, options.floor);
  return { mel, logMel, mag: spec.mag, phase: spec.phase, re: spec.re, im: spec.im, filterbank, sampleRate, fftSize, hop, nMels, frames: spec.frames, signalLength: signal.length };
}
export function solveLinearSystem(matrix, rhs) {
  const n = matrix.length;
  const augmented = matrix.map((row, i) => [...row, rhs[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++) {
      if (Math.abs(augmented[row][col]) > Math.abs(augmented[pivot][col])) pivot = row;
    }
    const tmp = augmented[col];
    augmented[col] = augmented[pivot];
    augmented[pivot] = tmp;
    const divisor = augmented[col][col] || 1e-12;
    for (let j = col; j <= n; j++) augmented[col][j] /= divisor;
    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const factor = augmented[row][col];
      for (let j = col; j <= n; j++) augmented[row][j] -= factor * augmented[col][j];
    }
  }
  return augmented.map((row) => row[n]);
}
export function invertMatrix(matrix) {
  const n = matrix.length;
  const columns = [];
  for (let c = 0; c < n; c++) {
    const unit = new Array(n).fill(0);
    unit[c] = 1;
    columns.push(solveLinearSystem(matrix, unit));
  }
  const inverse = [];
  for (let r = 0; r < n; r++) {
    const row = [];
    for (let c = 0; c < n; c++) row.push(columns[c][r]);
    inverse.push(row);
  }
  return inverse;
}
export function melInverseMatrix(filterbank, regularization = 1e-4) {
  const bank = filterbank.bank ?? filterbank;
  const nMels = bank.length;
  const bins = bank[0].length;
  const gram = [];
  for (let i = 0; i < nMels; i++) {
    const row = [];
    for (let j = 0; j < nMels; j++) {
      let sum = i === j ? regularization : 0;
      for (let bin = 0; bin < bins; bin++) sum += bank[i][bin] * bank[j][bin];
      row.push(sum);
    }
    gram.push(row);
  }
  const gramInverse = invertMatrix(gram);
  const inverse = [];
  for (let bin = 0; bin < bins; bin++) {
    const row = [];
    for (let m = 0; m < nMels; m++) {
      let sum = 0;
      for (let k = 0; k < nMels; k++) sum += bank[k][bin] * gramInverse[k][m];
      row.push(sum);
    }
    inverse.push(row);
  }
  return inverse;
}
export function melToLinearMagnitude(melFrames, filterbank, options = {}) {
  const inverse = options.inverse ?? melInverseMatrix(filterbank, options.regularization);
  const bins = inverse.length;
  return melFrames.map((frame) => {
    const out = [];
    for (let bin = 0; bin < bins; bin++) {
      let sum = 0;
      for (let m = 0; m < frame.length; m++) sum += inverse[bin][m] * frame[m];
      out.push(Math.sqrt(Math.max(0, sum)));
    }
    return out;
  });
}
export function griffinLim(magnitudeFrames, options = {}) {
  const fftSize = options.fftSize ?? (magnitudeFrames[0].length - 1) * 2;
  const hop = options.hop ?? fftSize / 4;
  const iterations = options.iterations ?? 32;
  const momentum = options.momentum ?? 0.99;
  const rng = options.rng ?? new RNG(options.seed ?? 7);
  const length = options.length;
  let phase = magnitudeFrames.map((frame) => frame.map(() => rng.range(-Math.PI, Math.PI)));
  if (options.initialPhase) phase = options.initialPhase.map((frame) => Array.from(frame));
  let previousRe = null;
  let previousIm = null;
  let signal = new Float64Array(0);
  const errors = [];
  for (let iteration = 0; iteration < iterations; iteration++) {
    const re = [];
    const im = [];
    magnitudeFrames.forEach((frame, f) => {
      const cartesian = polarToCartesian(frame, phase[f]);
      re.push(Array.from(cartesian.re));
      im.push(Array.from(cartesian.im));
    });
    signal = istft({ re, im, fftSize, hop, center: true, signalLength: length }, { length });
    const rebuilt = stft(signal, { fftSize, hop });
    let error = 0;
    let total = 0;
    const nextPhase = [];
    for (let f = 0; f < magnitudeFrames.length; f++) {
      const row = [];
      for (let bin = 0; bin < magnitudeFrames[f].length; bin++) {
        const rebuiltRe = rebuilt.re[f]?.[bin] ?? 0;
        const rebuiltIm = rebuilt.im[f]?.[bin] ?? 0;
        let useRe = rebuiltRe;
        let useIm = rebuiltIm;
        if (previousRe && momentum > 0) {
          useRe = rebuiltRe + momentum * (rebuiltRe - previousRe[f][bin]);
          useIm = rebuiltIm + momentum * (rebuiltIm - previousIm[f][bin]);
        }
        row.push(Math.atan2(useIm, useRe));
        error += (rebuilt.mag[f][bin] - magnitudeFrames[f][bin]) ** 2;
        total += magnitudeFrames[f][bin] ** 2;
      }
      nextPhase.push(row);
    }
    errors.push(Math.sqrt(error / Math.max(1e-12, total)));
    previousRe = rebuilt.re;
    previousIm = rebuilt.im;
    phase = nextPhase;
  }
  const finalRe = [];
  const finalIm = [];
  magnitudeFrames.forEach((frame, f) => {
    const cartesian = polarToCartesian(frame, phase[f]);
    finalRe.push(Array.from(cartesian.re));
    finalIm.push(Array.from(cartesian.im));
  });
  signal = istft({ re: finalRe, im: finalIm, fftSize, hop, center: true, signalLength: length }, { length });
  return { signal, phase, errors, iterations };
}
export function spectralCentroid(magnitude, sampleRate, fftSize) {
  let weighted = 0;
  let total = 0;
  magnitude.forEach((value, bin) => {
    weighted += ((bin * sampleRate) / fftSize) * value;
    total += value;
  });
  return total > 0 ? weighted / total : 0;
}
export function spectralBandwidth(magnitude, sampleRate, fftSize) {
  const centroid = spectralCentroid(magnitude, sampleRate, fftSize);
  let weighted = 0;
  let total = 0;
  magnitude.forEach((value, bin) => {
    const freq = (bin * sampleRate) / fftSize;
    weighted += (freq - centroid) ** 2 * value;
    total += value;
  });
  return total > 0 ? Math.sqrt(weighted / total) : 0;
}
export function spectralFlatness(magnitude) {
  let logSum = 0;
  let sum = 0;
  for (const value of magnitude) {
    logSum += Math.log(Math.max(1e-12, value));
    sum += value;
  }
  const geometric = Math.exp(logSum / magnitude.length);
  const arithmetic = sum / magnitude.length;
  return arithmetic > 0 ? geometric / arithmetic : 0;
}
export function spectralRolloff(magnitude, sampleRate, fftSize, fraction = 0.85) {
  let total = 0;
  for (const value of magnitude) total += value;
  let cumulative = 0;
  for (let bin = 0; bin < magnitude.length; bin++) {
    cumulative += magnitude[bin];
    if (cumulative >= fraction * total) return (bin * sampleRate) / fftSize;
  }
  return sampleRate / 2;
}
export function zeroCrossingRate(signal) {
  if (signal.length < 2) return 0;
  let crossings = 0;
  for (let i = 1; i < signal.length; i++) {
    if ((signal[i - 1] >= 0 && signal[i] < 0) || (signal[i - 1] < 0 && signal[i] >= 0)) crossings++;
  }
  return crossings / (signal.length - 1);
}
export function rmsEnergy(signal) {
  let sum = 0;
  for (const value of signal) sum += value * value;
  return signal.length ? Math.sqrt(sum / signal.length) : 0;
}
export function peakAmplitude(signal) {
  let peak = 0;
  for (const value of signal) peak = Math.max(peak, Math.abs(value));
  return peak;
}
export function autocorrelation(signal, maxLag) {
  const out = new Float64Array(maxLag + 1);
  for (let lag = 0; lag <= maxLag; lag++) {
    let sum = 0;
    for (let i = 0; i + lag < signal.length; i++) sum += signal[i] * signal[i + lag];
    out[lag] = sum;
  }
  return out;
}
export function estimatePitchAutocorr(signal, sampleRate, options = {}) {
  const minFreq = options.minFreq ?? 50;
  const maxFreq = options.maxFreq ?? 1000;
  const minLag = Math.max(1, Math.floor(sampleRate / maxFreq));
  const maxLag = Math.min(signal.length - 1, Math.ceil(sampleRate / minFreq));
  if (maxLag <= minLag) return { frequency: 0, confidence: 0, lag: 0 };
  let mean = 0;
  for (const value of signal) mean += value;
  mean /= signal.length;
  const centered = Float64Array.from(signal, (value) => value - mean);
  const corr = autocorrelation(centered, maxLag);
  let bestLag = minLag;
  for (let lag = minLag; lag <= maxLag; lag++) {
    if (corr[lag] > corr[bestLag]) bestLag = lag;
  }
  const confidence = corr[0] > 0 ? clamp(corr[bestLag] / corr[0], 0, 1) : 0;
  let refinedLag = bestLag;
  if (bestLag > 0 && bestLag < maxLag) {
    const alpha = corr[bestLag - 1];
    const beta = corr[bestLag];
    const gamma = corr[bestLag + 1];
    const denominator = alpha - 2 * beta + gamma;
    if (Math.abs(denominator) > 1e-12) refinedLag = bestLag + (0.5 * (alpha - gamma)) / denominator;
  }
  return { frequency: sampleRate / refinedLag, confidence, lag: refinedLag };
}
export function estimatePitchYin(signal, sampleRate, options = {}) {
  const minFreq = options.minFreq ?? 50;
  const maxFreq = options.maxFreq ?? 1000;
  const threshold = options.threshold ?? 0.15;
  const minLag = Math.max(1, Math.floor(sampleRate / maxFreq));
  const maxLag = Math.min(Math.floor(signal.length / 2), Math.ceil(sampleRate / minFreq));
  const difference = new Float64Array(maxLag + 1);
  for (let lag = 1; lag <= maxLag; lag++) {
    let sum = 0;
    const count = signal.length - lag;
    for (let i = 0; i < count; i++) sum += (signal[i] - signal[i + lag]) ** 2;
    difference[lag] = sum;
  }
  const cumulative = new Float64Array(maxLag + 1);
  cumulative[0] = 1;
  let running = 0;
  for (let lag = 1; lag <= maxLag; lag++) {
    running += difference[lag];
    cumulative[lag] = running > 0 ? (difference[lag] * lag) / running : 1;
  }
  let lag = minLag;
  while (lag <= maxLag && cumulative[lag] > threshold) lag++;
  if (lag > maxLag) {
    lag = minLag;
    for (let candidate = minLag; candidate <= maxLag; candidate++) {
      if (cumulative[candidate] < cumulative[lag]) lag = candidate;
    }
  }
  while (lag + 1 <= maxLag && cumulative[lag + 1] < cumulative[lag]) lag++;
  return { frequency: sampleRate / lag, confidence: clamp(1 - cumulative[lag], 0, 1), lag };
}
export function pitchContour(signal, sampleRate, options = {}) {
  const frameLength = options.frameLength ?? 1024;
  const hop = options.hop ?? 256;
  const frames = frameSignal(signal, frameLength, hop, true);
  return frames.map((frame) => estimatePitchAutocorr(frame, sampleRate, options));
}
export function dctII(values, outputLength = values.length) {
  const out = new Float64Array(outputLength);
  const n = values.length;
  for (let k = 0; k < outputLength; k++) {
    let sum = 0;
    for (let i = 0; i < n; i++) sum += values[i] * Math.cos((Math.PI * k * (2 * i + 1)) / (2 * n));
    out[k] = sum * (k === 0 ? Math.sqrt(1 / n) : Math.sqrt(2 / n));
  }
  return out;
}
export function mfcc(signal, options = {}) {
  const mel = melSpectrogram(signal, options);
  const coefficients = options.coefficients ?? 13;
  return mel.logMel.map((frame) => Array.from(dctII(frame, coefficients)));
}
export function chromaFeatures(magnitudeFrames, sampleRate, fftSize) {
  return magnitudeFrames.map((frame) => {
    const chroma = new Array(12).fill(0);
    frame.forEach((value, bin) => {
      const freq = (bin * sampleRate) / fftSize;
      if (freq < 20) return;
      const midi = Math.round(69 + 12 * Math.log2(freq / 440));
      chroma[((midi % 12) + 12) % 12] += value;
    });
    const total = chroma.reduce((sum, value) => sum + value, 0) || 1;
    return chroma.map((value) => value / total);
  });
}
export function deltaFeatures(frames, width = 2) {
  return frames.map((frame, index) => {
    const previous = frames[Math.max(0, index - width)];
    const next = frames[Math.min(frames.length - 1, index + width)];
    return frame.map((value, dim) => (next[dim] - previous[dim]) / (2 * width));
  });
}
export function normalizeFrames(frames) {
  if (!frames.length) return { normalized: [], mean: [], std: [] };
  const dims = frames[0].length;
  const mean = new Array(dims).fill(0);
  for (const frame of frames) frame.forEach((value, dim) => { mean[dim] += value / frames.length; });
  const variance = new Array(dims).fill(0);
  for (const frame of frames) frame.forEach((value, dim) => { variance[dim] += (value - mean[dim]) ** 2 / frames.length; });
  const std = variance.map((value) => Math.sqrt(value) || 1);
  const normalized = frames.map((frame) => frame.map((value, dim) => (value - mean[dim]) / std[dim]));
  return { normalized, mean, std };
}
export function denormalizeFrames(frames, mean, std) {
  return frames.map((frame) => frame.map((value, dim) => value * std[dim] + mean[dim]));
}
export function preEmphasis(signal, coefficient = 0.97) {
  const out = new Float64Array(signal.length);
  if (!signal.length) return out;
  out[0] = signal[0];
  for (let i = 1; i < signal.length; i++) out[i] = signal[i] - coefficient * signal[i - 1];
  return out;
}
export function deEmphasis(signal, coefficient = 0.97) {
  const out = new Float64Array(signal.length);
  let previous = 0;
  for (let i = 0; i < signal.length; i++) {
    out[i] = signal[i] + coefficient * previous;
    previous = out[i];
  }
  return out;
}
