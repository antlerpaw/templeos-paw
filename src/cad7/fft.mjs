import { assertFinite, assertPositive, clamp } from "./core.mjs";

export function nextPowerOfTwo(value) {
  assertPositive(value, "value");
  let power = 1;
  while (power < value) {
    power *= 2;
  }
  return power;
}

export function isPowerOfTwo(value) {
  return Number.isInteger(value) && value > 0 && (value & (value - 1)) === 0;
}

export function fft(realInput, imagInput = null) {
  const n = realInput.length;
  if (!isPowerOfTwo(n)) {
    throw new RangeError(`fft length must be a power of two, got ${n}`);
  }
  const re = Float64Array.from(realInput);
  const im = imagInput ? Float64Array.from(imagInput) : new Float64Array(n);
  if (im.length !== n) {
    throw new RangeError("real and imaginary inputs must have equal length");
  }
  bitReversePermute(re, im);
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
        const oddRe = re[oddIndex] * wr - im[oddIndex] * wi;
        const oddIm = re[oddIndex] * wi + im[oddIndex] * wr;
        re[oddIndex] = re[evenIndex] - oddRe;
        im[oddIndex] = im[evenIndex] - oddIm;
        re[evenIndex] += oddRe;
        im[evenIndex] += oddIm;
      }
    }
  }
  return { re, im };
}

export function ifft(realInput, imagInput) {
  const n = realInput.length;
  if (!isPowerOfTwo(n)) {
    throw new RangeError(`ifft length must be a power of two, got ${n}`);
  }
  const conjugatedIm = Float64Array.from(imagInput, (value) => -value);
  const transformed = fft(realInput, conjugatedIm);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    re[i] = transformed.re[i] / n;
    im[i] = -transformed.im[i] / n;
  }
  return { re, im };
}

function bitReversePermute(re, im) {
  const n = re.length;
  let j = 0;
  for (let i = 1; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) {
      j ^= bit;
    }
    j ^= bit;
    if (i < j) {
      const tempRe = re[i];
      re[i] = re[j];
      re[j] = tempRe;
      const tempIm = im[i];
      im[i] = im[j];
      im[j] = tempIm;
    }
  }
}

export function magnitudeSpectrum(signal, sampleRate) {
  assertPositive(sampleRate, "sampleRate");
  const size = nextPowerOfTwo(signal.length);
  const padded = new Float64Array(size);
  padded.set(signal);
  const { re, im } = fft(padded);
  const bins = [];
  for (let k = 0; k <= size / 2; k++) {
    const magnitude = Math.hypot(re[k], im[k]) / signal.length;
    bins.push({
      frequency: (k * sampleRate) / size,
      magnitude,
      magnitudeDb: 20 * Math.log10(Math.max(magnitude, 1e-15)),
      phase: Math.atan2(im[k], re[k]),
    });
  }
  return bins;
}

export function dominantFrequency(signal, sampleRate) {
  const bins = magnitudeSpectrum(signal, sampleRate);
  let best = bins[1] ?? bins[0];
  for (let i = 2; i < bins.length; i++) {
    if (bins[i].magnitude > best.magnitude) {
      best = bins[i];
    }
  }
  return best;
}

export function convolveDirect(a, b) {
  if (a.length === 0 || b.length === 0) {
    return new Float64Array(0);
  }
  const output = new Float64Array(a.length + b.length - 1);
  for (let i = 0; i < a.length; i++) {
    if (a[i] === 0) {
      continue;
    }
    for (let j = 0; j < b.length; j++) {
      output[i + j] += a[i] * b[j];
    }
  }
  return output;
}

export function convolveFft(a, b) {
  if (a.length === 0 || b.length === 0) {
    return new Float64Array(0);
  }
  const outputLength = a.length + b.length - 1;
  const size = nextPowerOfTwo(outputLength);
  const paddedA = new Float64Array(size);
  const paddedB = new Float64Array(size);
  paddedA.set(a);
  paddedB.set(b);
  const spectrumA = fft(paddedA);
  const spectrumB = fft(paddedB);
  const productRe = new Float64Array(size);
  const productIm = new Float64Array(size);
  for (let i = 0; i < size; i++) {
    productRe[i] =
      spectrumA.re[i] * spectrumB.re[i] - spectrumA.im[i] * spectrumB.im[i];
    productIm[i] =
      spectrumA.re[i] * spectrumB.im[i] + spectrumA.im[i] * spectrumB.re[i];
  }
  const result = ifft(productRe, productIm);
  return result.re.slice(0, outputLength);
}

export function convolve(a, b) {
  const directCost = a.length * b.length;
  if (directCost <= 65536) {
    return convolveDirect(a, b);
  }
  return convolveFft(a, b);
}

export function overlapAddConvolve(signal, impulse, blockSize = 1024) {
  if (!isPowerOfTwo(blockSize)) {
    throw new RangeError("blockSize must be a power of two");
  }
  if (signal.length === 0 || impulse.length === 0) {
    return new Float64Array(0);
  }
  const output = new Float64Array(signal.length + impulse.length - 1);
  for (let start = 0; start < signal.length; start += blockSize) {
    const block = signal.slice(start, Math.min(start + blockSize, signal.length));
    const convolved = convolveFft(block, impulse);
    for (let i = 0; i < convolved.length; i++) {
      output[start + i] += convolved[i];
    }
  }
  return output;
}

export function hannWindow(length) {
  assertPositive(length, "length");
  const window = new Float64Array(length);
  if (length === 1) {
    window[0] = 1;
    return window;
  }
  for (let i = 0; i < length; i++) {
    window[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (length - 1)));
  }
  return window;
}

export function hammingWindow(length) {
  assertPositive(length, "length");
  const window = new Float64Array(length);
  if (length === 1) {
    window[0] = 1;
    return window;
  }
  for (let i = 0; i < length; i++) {
    window[i] = 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (length - 1));
  }
  return window;
}

export function blackmanWindow(length) {
  assertPositive(length, "length");
  const window = new Float64Array(length);
  if (length === 1) {
    window[0] = 1;
    return window;
  }
  for (let i = 0; i < length; i++) {
    const phase = (2 * Math.PI * i) / (length - 1);
    window[i] =
      0.42 - 0.5 * Math.cos(phase) + 0.08 * Math.cos(2 * phase);
  }
  return window;
}

export function applyWindow(signal, window) {
  if (signal.length !== window.length) {
    throw new RangeError("signal and window must have equal length");
  }
  const output = new Float64Array(signal.length);
  for (let i = 0; i < signal.length; i++) {
    output[i] = signal[i] * window[i];
  }
  return output;
}

export function rmsLevel(signal) {
  if (signal.length === 0) {
    return 0;
  }
  let sumSquares = 0;
  for (const sample of signal) {
    sumSquares += sample * sample;
  }
  return Math.sqrt(sumSquares / signal.length);
}

export function peakLevel(signal) {
  let peak = 0;
  for (const sample of signal) {
    peak = Math.max(peak, Math.abs(sample));
  }
  return peak;
}

export function normalizePeak(signal, targetPeak = 0.99) {
  assertPositive(targetPeak, "targetPeak");
  const peak = peakLevel(signal);
  const output = Float64Array.from(signal);
  if (peak === 0) {
    return output;
  }
  const gain = targetPeak / peak;
  for (let i = 0; i < output.length; i++) {
    output[i] *= gain;
  }
  return output;
}

export function fractionalDelay(signal, delaySamples) {
  assertFinite(delaySamples, "delaySamples");
  if (delaySamples < 0) {
    throw new RangeError("delaySamples must be >= 0");
  }
  const integerPart = Math.floor(delaySamples);
  const fraction = delaySamples - integerPart;
  const output = new Float64Array(signal.length + integerPart + 1);
  for (let i = 0; i < signal.length; i++) {
    output[i + integerPart] += signal[i] * (1 - fraction);
    output[i + integerPart + 1] += signal[i] * fraction;
  }
  return output;
}

export function addImpulse(buffer, positionSamples, amplitude) {
  assertFinite(positionSamples, "positionSamples");
  assertFinite(amplitude, "amplitude");
  const index = Math.floor(positionSamples);
  const fraction = positionSamples - index;
  if (index >= 0 && index < buffer.length) {
    buffer[index] += amplitude * (1 - fraction);
  }
  if (index + 1 >= 0 && index + 1 < buffer.length) {
    buffer[index + 1] += amplitude * fraction;
  }
  return buffer;
}

export function biquadCoefficients(type, frequency, sampleRate, q = Math.SQRT1_2, gainDb = 0) {
  assertPositive(frequency, "frequency");
  assertPositive(sampleRate, "sampleRate");
  assertPositive(q, "q");
  if (frequency >= sampleRate / 2) {
    throw new RangeError("frequency must be below Nyquist");
  }
  const omega = (2 * Math.PI * frequency) / sampleRate;
  const cosOmega = Math.cos(omega);
  const sinOmega = Math.sin(omega);
  const alpha = sinOmega / (2 * q);
  const amplitude = Math.pow(10, gainDb / 40);
  let b0;
  let b1;
  let b2;
  let a0;
  let a1;
  let a2;
  switch (type) {
    case "lowpass":
      b0 = (1 - cosOmega) / 2;
      b1 = 1 - cosOmega;
      b2 = (1 - cosOmega) / 2;
      a0 = 1 + alpha;
      a1 = -2 * cosOmega;
      a2 = 1 - alpha;
      break;
    case "highpass":
      b0 = (1 + cosOmega) / 2;
      b1 = -(1 + cosOmega);
      b2 = (1 + cosOmega) / 2;
      a0 = 1 + alpha;
      a1 = -2 * cosOmega;
      a2 = 1 - alpha;
      break;
    case "bandpass":
      b0 = alpha;
      b1 = 0;
      b2 = -alpha;
      a0 = 1 + alpha;
      a1 = -2 * cosOmega;
      a2 = 1 - alpha;
      break;
    case "notch":
      b0 = 1;
      b1 = -2 * cosOmega;
      b2 = 1;
      a0 = 1 + alpha;
      a1 = -2 * cosOmega;
      a2 = 1 - alpha;
      break;
    case "peaking":
      b0 = 1 + alpha * amplitude;
      b1 = -2 * cosOmega;
      b2 = 1 - alpha * amplitude;
      a0 = 1 + alpha / amplitude;
      a1 = -2 * cosOmega;
      a2 = 1 - alpha / amplitude;
      break;
    default:
      throw new RangeError(`unknown biquad type "${type}"`);
  }
  return {
    b0: b0 / a0,
    b1: b1 / a0,
    b2: b2 / a0,
    a1: a1 / a0,
    a2: a2 / a0,
  };
}

export function applyBiquad(signal, coefficients) {
  const output = new Float64Array(signal.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < signal.length; i++) {
    const x0 = signal[i];
    const y0 =
      coefficients.b0 * x0 +
      coefficients.b1 * x1 +
      coefficients.b2 * x2 -
      coefficients.a1 * y1 -
      coefficients.a2 * y2;
    output[i] = y0;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
  }
  return output;
}

export function biquadMagnitudeResponse(coefficients, frequency, sampleRate) {
  assertPositive(sampleRate, "sampleRate");
  const omega = (2 * Math.PI * frequency) / sampleRate;
  const cos1 = Math.cos(omega);
  const sin1 = Math.sin(omega);
  const cos2 = Math.cos(2 * omega);
  const sin2 = Math.sin(2 * omega);
  const numeratorRe = coefficients.b0 + coefficients.b1 * cos1 + coefficients.b2 * cos2;
  const numeratorIm = -(coefficients.b1 * sin1 + coefficients.b2 * sin2);
  const denominatorRe = 1 + coefficients.a1 * cos1 + coefficients.a2 * cos2;
  const denominatorIm = -(coefficients.a1 * sin1 + coefficients.a2 * sin2);
  const numerator = Math.hypot(numeratorRe, numeratorIm);
  const denominator = Math.hypot(denominatorRe, denominatorIm);
  return numerator / denominator;
}

export function octaveBandFilter(signal, centreFrequency, sampleRate) {
  assertPositive(centreFrequency, "centreFrequency");
  const lowEdge = centreFrequency / Math.SQRT2;
  const highEdge = centreFrequency * Math.SQRT2;
  const q = 1 / (Math.pow(2, 0.5) - Math.pow(2, -0.5));
  let filtered = Float64Array.from(signal);
  if (highEdge < sampleRate / 2) {
    const lowpass = biquadCoefficients("lowpass", highEdge, sampleRate, q);
    filtered = applyBiquad(filtered, lowpass);
    filtered = applyBiquad(filtered, lowpass);
  }
  const highpass = biquadCoefficients("highpass", lowEdge, sampleRate, q);
  filtered = applyBiquad(filtered, highpass);
  filtered = applyBiquad(filtered, highpass);
  return filtered;
}

export function octaveBandEnergies(signal, sampleRate, bands) {
  return bands.map((centreFrequency) => {
    const filtered = octaveBandFilter(signal, centreFrequency, sampleRate);
    let energy = 0;
    for (const sample of filtered) {
      energy += sample * sample;
    }
    return {
      frequency: centreFrequency,
      energy,
      rms: rmsLevel(filtered),
      levelDb: 10 * Math.log10(Math.max(energy, 1e-20)),
    };
  });
}

export function crossCorrelation(a, b, maxLag = null) {
  const limit = maxLag ?? Math.min(a.length, b.length) - 1;
  if (!Number.isInteger(limit) || limit < 0) {
    throw new RangeError("maxLag must be a non-negative integer");
  }
  const results = [];
  const normA = Math.sqrt(a.reduce((sum, value) => sum + value * value, 0));
  const normB = Math.sqrt(b.reduce((sum, value) => sum + value * value, 0));
  const denominator = normA * normB;
  for (let lag = -limit; lag <= limit; lag++) {
    let sum = 0;
    for (let i = 0; i < a.length; i++) {
      const j = i + lag;
      if (j >= 0 && j < b.length) {
        sum += a[i] * b[j];
      }
    }
    results.push({
      lag,
      correlation: denominator === 0 ? 0 : sum / denominator,
    });
  }
  return results;
}

export function autocorrelation(signal, maxLag = null) {
  return crossCorrelation(signal, signal, maxLag);
}

export function estimatePitchAutocorrelation(signal, sampleRate, minHz = 50, maxHz = 1000) {
  assertPositive(sampleRate, "sampleRate");
  const minLag = Math.floor(sampleRate / maxHz);
  const maxLag = Math.min(Math.ceil(sampleRate / minHz), signal.length - 1);
  if (maxLag <= minLag) {
    throw new RangeError("signal too short for the requested pitch range");
  }
  const correlations = autocorrelation(signal, maxLag);
  let best = null;
  for (const entry of correlations) {
    if (entry.lag < minLag) {
      continue;
    }
    if (!best || entry.correlation > best.correlation) {
      best = entry;
    }
  }
  return {
    frequency: sampleRate / best.lag,
    lagSamples: best.lag,
    correlation: clamp(best.correlation, -1, 1),
  };
}
