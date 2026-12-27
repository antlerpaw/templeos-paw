import {
  TAU,
  assertSampleRate,
  clamp,
  gainToDb,
  nextPowerOfTwo,
  peakOf,
  rmsOf,
} from './util.mjs';
import { fft } from './reverb.mjs';
import {
  centsDeviation,
  nearestMidi,
  noteName,
} from './temperament.mjs';

export const WINDOWS = {
  rectangular: () => 1,
  hann: (i, n) => 0.5 - 0.5 * Math.cos(TAU * i / (n - 1)),
  hamming: (i, n) => 0.54 - 0.46 * Math.cos(TAU * i / (n - 1)),
  blackman: (i, n) => 0.42 - 0.5 * Math.cos(TAU * i / (n - 1))
    + 0.08 * Math.cos(2 * TAU * i / (n - 1)),
  blackmanHarris: (i, n) => 0.35875 - 0.48829 * Math.cos(TAU * i / (n - 1))
    + 0.14128 * Math.cos(2 * TAU * i / (n - 1))
    - 0.01168 * Math.cos(3 * TAU * i / (n - 1)),
  flattop: (i, n) => 0.21557895 - 0.41663158 * Math.cos(TAU * i / (n - 1))
    + 0.277263158 * Math.cos(2 * TAU * i / (n - 1))
    - 0.083578947 * Math.cos(3 * TAU * i / (n - 1))
    + 0.006947368 * Math.cos(4 * TAU * i / (n - 1)),
  bartlett: (i, n) => 1 - Math.abs((i - (n - 1) / 2) / ((n - 1) / 2)),
};

export function applyWindow(buffer, windowName = 'hann') {
  const fn = WINDOWS[windowName];
  if (!fn) {
    throw new RangeError(`unknown window ${windowName}`);
  }
  const out = new Float64Array(buffer.length);
  for (let i = 0; i < buffer.length; i++) {
    out[i] = buffer[i] * fn(i, buffer.length);
  }
  return out;
}

export function windowCoherentGain(windowName, n = 4096) {
  const fn = WINDOWS[windowName];
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += fn(i, n);
  }
  return sum / n;
}

export function spectrum(buffer, sampleRate, options = {}) {
  assertSampleRate(sampleRate);
  const fftSize = options.fftSize ?? nextPowerOfTwo(Math.min(buffer.length, 32768));
  const windowName = options.window ?? 'hann';
  const segment = buffer.subarray
    ? buffer.subarray(0, Math.min(buffer.length, fftSize))
    : buffer.slice(0, fftSize);
  const windowed = applyWindow(segment, windowName);
  const real = new Float64Array(fftSize);
  const imag = new Float64Array(fftSize);
  real.set(windowed);
  fft(real, imag, false);
  const binCount = fftSize / 2 + 1;
  const magnitudes = new Float64Array(binCount);
  const phases = new Float64Array(binCount);
  const coherentGain = windowCoherentGain(windowName, segment.length);
  for (let i = 0; i < binCount; i++) {
    magnitudes[i] = Math.hypot(real[i], imag[i])
      / (segment.length * coherentGain) * 2;
    phases[i] = Math.atan2(imag[i], real[i]);
  }
  magnitudes[0] /= 2;
  return {
    magnitudes,
    phases,
    fftSize,
    sampleRate,
    binWidthHz: sampleRate / fftSize,
    freqAtBin: (bin) => bin * sampleRate / fftSize,
  };
}

export function findPeaks(spec, options = {}) {
  const minDb = options.minDb ?? -70;
  const maxPeaks = options.maxPeaks ?? 24;
  const minDistanceBins = options.minDistanceBins ?? 3;
  const peaks = [];
  const mags = spec.magnitudes;
  const reference = Math.max(...mags, 1e-12);
  for (let i = 2; i < mags.length - 2; i++) {
    if (mags[i] > mags[i - 1] && mags[i] >= mags[i + 1]
      && mags[i] > mags[i - 2] && mags[i] >= mags[i + 2]) {
      const db = gainToDb(mags[i] / reference);
      if (db < minDb) {
        continue;
      }
      const alpha = Math.log(Math.max(mags[i - 1], 1e-12));
      const beta = Math.log(Math.max(mags[i], 1e-12));
      const gamma = Math.log(Math.max(mags[i + 1], 1e-12));
      const shift = 0.5 * (alpha - gamma)
        / Math.max(1e-12, alpha - 2 * beta + gamma);
      peaks.push({
        bin: i,
        freq: (i + clamp(shift, -0.5, 0.5)) * spec.binWidthHz,
        magnitude: mags[i],
        dbBelowPeak: db,
      });
    }
  }
  peaks.sort((a, b) => b.magnitude - a.magnitude);
  const selected = [];
  for (const peak of peaks) {
    if (selected.every((other) => Math.abs(other.bin - peak.bin) >= minDistanceBins)) {
      selected.push(peak);
    }
    if (selected.length >= maxPeaks) {
      break;
    }
  }
  return selected.sort((a, b) => a.freq - b.freq);
}

export function spectralCentroid(spec) {
  let weighted = 0;
  let total = 0;
  for (let i = 1; i < spec.magnitudes.length; i++) {
    const freq = i * spec.binWidthHz;
    weighted += freq * spec.magnitudes[i];
    total += spec.magnitudes[i];
  }
  return total <= 0 ? 0 : weighted / total;
}

export function spectralRolloff(spec, fraction = 0.85) {
  let total = 0;
  for (let i = 1; i < spec.magnitudes.length; i++) {
    total += spec.magnitudes[i];
  }
  let cumulative = 0;
  for (let i = 1; i < spec.magnitudes.length; i++) {
    cumulative += spec.magnitudes[i];
    if (cumulative >= total * fraction) {
      return i * spec.binWidthHz;
    }
  }
  return spec.sampleRate / 2;
}

export function spectralFlatness(spec) {
  let logSum = 0;
  let sum = 0;
  let count = 0;
  for (let i = 1; i < spec.magnitudes.length; i++) {
    const mag = Math.max(spec.magnitudes[i], 1e-12);
    logSum += Math.log(mag);
    sum += mag;
    count++;
  }
  if (count === 0 || sum === 0) {
    return 0;
  }
  const geometric = Math.exp(logSum / count);
  const arithmetic = sum / count;
  return clamp(geometric / arithmetic, 0, 1);
}

export function spectralBandwidth(spec) {
  const centroid = spectralCentroid(spec);
  let weighted = 0;
  let total = 0;
  for (let i = 1; i < spec.magnitudes.length; i++) {
    const freq = i * spec.binWidthHz;
    weighted += Math.pow(freq - centroid, 2) * spec.magnitudes[i];
    total += spec.magnitudes[i];
  }
  return total <= 0 ? 0 : Math.sqrt(weighted / total);
}

export function goertzelMagnitude(buffer, sampleRate, freq) {
  const n = buffer.length;
  const omega = TAU * freq / sampleRate;
  const coeff = 2 * Math.cos(omega);
  let s1 = 0;
  let s2 = 0;
  const windowed = applyWindow(buffer, 'hann');
  for (let i = 0; i < n; i++) {
    const s0 = windowed[i] + coeff * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  const power = s1 * s1 + s2 * s2 - coeff * s1 * s2;
  const coherentGain = windowCoherentGain('hann', n);
  return Math.sqrt(Math.max(0, power)) / (n * coherentGain) * 2;
}

export function harmonicLevels(buffer, sampleRate, fundamental, count = 10) {
  const levels = [];
  for (let n = 1; n <= count; n++) {
    const freq = fundamental * n;
    if (freq >= sampleRate * 0.49) {
      break;
    }
    levels.push({
      harmonic: n,
      freq,
      magnitude: goertzelMagnitude(buffer, sampleRate, freq),
    });
  }
  const fundamentalLevel = levels[0]?.magnitude ?? 1e-12;
  for (const level of levels) {
    level.dbRelative = gainToDb(Math.max(level.magnitude, 1e-12) / fundamentalLevel);
  }
  return levels;
}

export function totalHarmonicDistortion(buffer, sampleRate, fundamental, harmonics = 10) {
  const levels = harmonicLevels(buffer, sampleRate, fundamental, harmonics);
  if (levels.length < 2) {
    return { thd: 0, thdDb: -Infinity, levels };
  }
  let harmonicPower = 0;
  for (let i = 1; i < levels.length; i++) {
    harmonicPower += levels[i].magnitude * levels[i].magnitude;
  }
  const thd = Math.sqrt(harmonicPower) / Math.max(levels[0].magnitude, 1e-12);
  return {
    thd,
    thdPercent: thd * 100,
    thdDb: gainToDb(Math.max(thd, 1e-12)),
    levels,
  };
}

export function thdPlusNoise(buffer, sampleRate, fundamental) {
  const totalRms = rmsOf(buffer);
  const fundamentalMag = goertzelMagnitude(buffer, sampleRate, fundamental);
  const fundamentalRms = fundamentalMag / Math.SQRT2;
  const residualPower = Math.max(0, totalRms * totalRms - fundamentalRms * fundamentalRms);
  const ratio = Math.sqrt(residualPower) / Math.max(fundamentalRms, 1e-12);
  return {
    thdPlusNoise: ratio,
    thdPlusNoiseDb: gainToDb(Math.max(ratio, 1e-12)),
    snrDb: -gainToDb(Math.max(ratio, 1e-12)),
  };
}

export function crestFactorDb(buffer) {
  const peak = peakOf(buffer);
  const rms = rmsOf(buffer);
  return gainToDb(Math.max(peak, 1e-12) / Math.max(rms, 1e-12));
}

export function zeroCrossingRate(buffer, sampleRate) {
  let crossings = 0;
  for (let i = 1; i < buffer.length; i++) {
    if ((buffer[i - 1] < 0 && buffer[i] >= 0)
      || (buffer[i - 1] >= 0 && buffer[i] < 0)) {
      crossings++;
    }
  }
  const seconds = buffer.length / sampleRate;
  return seconds > 0 ? crossings / seconds : 0;
}

// YIN-style difference function pitch estimate with parabolic refinement.
export function estimatePitch(buffer, sampleRate, options = {}) {
  const minFreq = options.minFreq ?? 24;
  const maxFreq = options.maxFreq ?? 4200;
  const threshold = options.threshold ?? 0.14;
  const maxLag = Math.min(
    Math.floor(sampleRate / minFreq),
    Math.floor(buffer.length / 2),
  );
  const minLag = Math.max(2, Math.floor(sampleRate / maxFreq));
  const difference = new Float64Array(maxLag + 1);
  for (let lag = 1; lag <= maxLag; lag++) {
    let sum = 0;
    const limit = buffer.length - lag;
    for (let i = 0; i < limit; i++) {
      const delta = buffer[i] - buffer[i + lag];
      sum += delta * delta;
    }
    difference[lag] = sum;
  }
  const cumulative = new Float64Array(maxLag + 1);
  let running = 0;
  for (let lag = 1; lag <= maxLag; lag++) {
    running += difference[lag];
    cumulative[lag] = running > 0 ? difference[lag] * lag / running : 1;
  }
  let chosenLag = -1;
  for (let lag = minLag; lag <= maxLag; lag++) {
    if (cumulative[lag] < threshold) {
      while (lag + 1 <= maxLag && cumulative[lag + 1] < cumulative[lag]) {
        lag++;
      }
      chosenLag = lag;
      break;
    }
  }
  if (chosenLag < 0) {
    let best = Infinity;
    for (let lag = minLag; lag <= maxLag; lag++) {
      if (cumulative[lag] < best) {
        best = cumulative[lag];
        chosenLag = lag;
      }
    }
  }
  let refinedLag = chosenLag;
  if (chosenLag > 1 && chosenLag < maxLag) {
    const alpha = cumulative[chosenLag - 1];
    const beta = cumulative[chosenLag];
    const gamma = cumulative[chosenLag + 1];
    const denominator = alpha - 2 * beta + gamma;
    if (Math.abs(denominator) > 1e-12) {
      refinedLag = chosenLag + 0.5 * (alpha - gamma) / denominator;
    }
  }
  const freq = sampleRate / refinedLag;
  const midi = nearestMidi(freq, options);
  return {
    freq,
    midi,
    name: noteName(clamp(midi, 21, 108)),
    centsDeviation: centsDeviation(freq, clamp(midi, 21, 108), options),
    confidence: clamp(1 - cumulative[chosenLag], 0, 1),
    lagSamples: refinedLag,
  };
}

export function spectrogram(buffer, sampleRate, options = {}) {
  const fftSize = options.fftSize ?? 2048;
  const hop = options.hop ?? fftSize / 4;
  const frames = [];
  for (let start = 0; start + fftSize <= buffer.length; start += hop) {
    const frame = buffer.subarray(start, start + fftSize);
    const spec = spectrum(frame, sampleRate, {
      fftSize,
      window: options.window ?? 'hann',
    });
    frames.push({
      timeSeconds: start / sampleRate,
      magnitudes: spec.magnitudes,
      centroidHz: spectralCentroid(spec),
      peakDb: gainToDb(Math.max(peakOf(frame), 1e-12)),
    });
  }
  return {
    frames,
    fftSize,
    hop,
    sampleRate,
    binWidthHz: sampleRate / fftSize,
  };
}

// Schroeder backward integration of the squared impulse response,
// then a least-squares slope fit between -5 and -35 dB for RT60.
export function estimateRt60(buffer, sampleRate) {
  const energy = new Float64Array(buffer.length);
  let cumulative = 0;
  for (let i = buffer.length - 1; i >= 0; i--) {
    cumulative += buffer[i] * buffer[i];
    energy[i] = cumulative;
  }
  const total = energy[0];
  if (total <= 0) {
    return { rt60Seconds: 0, slopeDbPerSecond: 0 };
  }
  const points = [];
  for (let i = 0; i < buffer.length; i += Math.max(1, Math.floor(sampleRate / 200))) {
    const db = 10 * Math.log10(Math.max(energy[i], 1e-15) / total);
    if (db <= -5 && db >= -35) {
      points.push({ time: i / sampleRate, db });
    }
  }
  if (points.length < 4) {
    return { rt60Seconds: 0, slopeDbPerSecond: 0, points: points.length };
  }
  const n = points.length;
  const meanTime = points.reduce((sum, p) => sum + p.time, 0) / n;
  const meanDb = points.reduce((sum, p) => sum + p.db, 0) / n;
  let numerator = 0;
  let denominator = 0;
  for (const point of points) {
    numerator += (point.time - meanTime) * (point.db - meanDb);
    denominator += (point.time - meanTime) * (point.time - meanTime);
  }
  const slope = denominator > 0 ? numerator / denominator : 0;
  return {
    rt60Seconds: slope < 0 ? -60 / slope : 0,
    slopeDbPerSecond: slope,
    points: n,
  };
}

export function decayEnvelope(buffer, sampleRate, windowMs = 25) {
  const windowSamples = Math.max(16, Math.round(windowMs / 1000 * sampleRate));
  const points = [];
  for (let start = 0; start < buffer.length; start += windowSamples) {
    const count = Math.min(windowSamples, buffer.length - start);
    const rms = rmsOf(buffer, start, count);
    points.push({
      timeSeconds: start / sampleRate,
      rms,
      db: gainToDb(Math.max(rms, 1e-12)),
    });
  }
  return points;
}

export function analyseBuffer(buffer, sampleRate, options = {}) {
  const spec = spectrum(buffer, sampleRate, options);
  const peaks = findPeaks(spec, options);
  const result = {
    durationSeconds: buffer.length / sampleRate,
    peak: peakOf(buffer),
    peakDb: gainToDb(Math.max(peakOf(buffer), 1e-12)),
    rms: rmsOf(buffer),
    rmsDb: gainToDb(Math.max(rmsOf(buffer), 1e-12)),
    crestFactorDb: crestFactorDb(buffer),
    zeroCrossingRate: zeroCrossingRate(buffer, sampleRate),
    centroidHz: spectralCentroid(spec),
    rolloffHz: spectralRolloff(spec),
    flatness: spectralFlatness(spec),
    bandwidthHz: spectralBandwidth(spec),
    peaks,
    dominantFreq: peaks.length > 0
      ? peaks.reduce((best, peak) => (peak.magnitude > best.magnitude ? peak : best)).freq
      : 0,
  };
  if (options.fundamental) {
    result.thd = totalHarmonicDistortion(buffer, sampleRate, options.fundamental);
    result.harmonics = harmonicLevels(buffer, sampleRate, options.fundamental);
  }
  if (options.estimatePitch) {
    result.pitch = estimatePitch(buffer, sampleRate, options);
  }
  return result;
}
