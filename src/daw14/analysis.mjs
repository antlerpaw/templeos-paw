import { Biquad, clamp, fftMagnitude, hannWindow, linToDb, nextPowerOfTwo, peakOf, rmsOf } from './dsp.mjs';

export function basicStats(buffer) {
  const peak = peakOf(buffer);
  const rms = rmsOf(buffer);
  let sum = 0;
  let zeroCrossings = 0;
  for (let i = 0; i < buffer.length; i++) {
    sum += buffer[i];
    if (i > 0 && ((buffer[i - 1] >= 0 && buffer[i] < 0) || (buffer[i - 1] < 0 && buffer[i] >= 0))) {
      zeroCrossings++;
    }
  }
  const mean = buffer.length ? sum / buffer.length : 0;
  return {
    length: buffer.length,
    peak,
    peakDb: linToDb(peak),
    rms,
    rmsDb: linToDb(rms),
    crestFactor: rms > 0 ? peak / rms : 0,
    crestDb: rms > 0 ? linToDb(peak / rms) : 0,
    dcOffset: mean,
    zeroCrossings,
    zeroCrossingRate: buffer.length ? zeroCrossings / buffer.length : 0,
  };
}

export function windowedSpectrum(buffer, sampleRate, options = {}) {
  const size = options.size ?? nextPowerOfTwo(Math.min(buffer.length, options.maxSize ?? 16384));
  const start = options.start ?? Math.max(0, Math.floor((buffer.length - size) / 2));
  const segment = new Float64Array(size);
  const window = hannWindow(size);
  let windowSum = 0;
  for (let i = 0; i < size; i++) {
    const sample = buffer[start + i] ?? 0;
    segment[i] = sample * window[i];
    windowSum += window[i];
  }
  const { magnitude, phase } = fftMagnitude(segment, size);
  const normalized = new Float64Array(magnitude.length);
  const scale = 2 / Math.max(windowSum, 1e-9);
  for (let i = 0; i < magnitude.length; i++) {
    normalized[i] = magnitude[i] * scale;
  }
  return {
    magnitude: normalized,
    phase,
    size,
    binHz: sampleRate / size,
    sampleRate,
    frequencyOfBin: (bin) => (bin * sampleRate) / size,
  };
}

export function spectrumPeaks(buffer, sampleRate, options = {}) {
  const spectrum = windowedSpectrum(buffer, sampleRate, options);
  const maxPeaks = options.maxPeaks ?? 12;
  const minFreq = options.minFreq ?? 40;
  const maxFreq = options.maxFreq ?? sampleRate * 0.48;
  const candidates = [];
  for (let bin = 2; bin < spectrum.magnitude.length - 2; bin++) {
    const freq = spectrum.frequencyOfBin(bin);
    if (freq < minFreq || freq > maxFreq) {
      continue;
    }
    const value = spectrum.magnitude[bin];
    if (value > spectrum.magnitude[bin - 1] && value >= spectrum.magnitude[bin + 1] && value > spectrum.magnitude[bin - 2] && value >= spectrum.magnitude[bin + 2]) {
      const alpha = spectrum.magnitude[bin - 1];
      const beta = value;
      const gamma = spectrum.magnitude[bin + 1];
      const denominator = alpha - 2 * beta + gamma;
      const offset = denominator !== 0 ? 0.5 * (alpha - gamma) / denominator : 0;
      candidates.push({
        bin,
        frequency: spectrum.frequencyOfBin(bin + clamp(offset, -0.5, 0.5)),
        magnitude: beta,
        db: linToDb(beta),
      });
    }
  }
  candidates.sort((a, b) => b.magnitude - a.magnitude);
  const selected = [];
  const minSeparationHz = options.minSeparationHz ?? 45;
  for (const candidate of candidates) {
    if (selected.every((peak) => Math.abs(peak.frequency - candidate.frequency) >= minSeparationHz)) {
      selected.push(candidate);
    }
    if (selected.length >= maxPeaks) {
      break;
    }
  }
  return selected.sort((a, b) => a.frequency - b.frequency);
}

export function spectralCentroid(buffer, sampleRate, options = {}) {
  const spectrum = windowedSpectrum(buffer, sampleRate, options);
  let weighted = 0;
  let total = 0;
  for (let bin = 1; bin < spectrum.magnitude.length; bin++) {
    const power = spectrum.magnitude[bin] * spectrum.magnitude[bin];
    weighted += spectrum.frequencyOfBin(bin) * power;
    total += power;
  }
  return total > 0 ? weighted / total : 0;
}

export function spectralRolloff(buffer, sampleRate, fraction = 0.85, options = {}) {
  const spectrum = windowedSpectrum(buffer, sampleRate, options);
  let total = 0;
  for (let bin = 1; bin < spectrum.magnitude.length; bin++) {
    total += spectrum.magnitude[bin] * spectrum.magnitude[bin];
  }
  let cumulative = 0;
  for (let bin = 1; bin < spectrum.magnitude.length; bin++) {
    cumulative += spectrum.magnitude[bin] * spectrum.magnitude[bin];
    if (cumulative >= total * fraction) {
      return spectrum.frequencyOfBin(bin);
    }
  }
  return sampleRate / 2;
}

export function spectralFlatness(buffer, sampleRate, options = {}) {
  const spectrum = windowedSpectrum(buffer, sampleRate, options);
  let logSum = 0;
  let sum = 0;
  let count = 0;
  for (let bin = 2; bin < spectrum.magnitude.length; bin++) {
    const power = Math.max(spectrum.magnitude[bin] * spectrum.magnitude[bin], 1e-18);
    logSum += Math.log(power);
    sum += power;
    count++;
  }
  if (count === 0 || sum === 0) {
    return 0;
  }
  const geometric = Math.exp(logSum / count);
  const arithmetic = sum / count;
  return clamp(geometric / arithmetic, 0, 1);
}

export function harmonicMagnitudes(buffer, sampleRate, f0, harmonics = 12, options = {}) {
  const spectrum = windowedSpectrum(buffer, sampleRate, { size: options.size ?? 16384, ...options });
  const results = [];
  for (let harmonic = 1; harmonic <= harmonics; harmonic++) {
    const targetFreq = f0 * harmonic;
    if (targetFreq >= sampleRate * 0.48) {
      break;
    }
    const centerBin = Math.round(targetFreq / spectrum.binHz);
    let best = 0;
    let bestBin = centerBin;
    for (let bin = Math.max(1, centerBin - 2); bin <= Math.min(spectrum.magnitude.length - 1, centerBin + 2); bin++) {
      if (spectrum.magnitude[bin] > best) {
        best = spectrum.magnitude[bin];
        bestBin = bin;
      }
    }
    results.push({
      harmonic,
      frequency: spectrum.frequencyOfBin(bestBin),
      targetFrequency: targetFreq,
      magnitude: best,
      db: linToDb(best),
    });
  }
  return results;
}

export function totalHarmonicDistortion(buffer, sampleRate, f0, options = {}) {
  const harmonics = harmonicMagnitudes(buffer, sampleRate, f0, options.harmonics ?? 16, options);
  if (harmonics.length < 2 || harmonics[0].magnitude <= 0) {
    return { thd: 0, thdDb: -Infinity, thdPercent: 0, harmonics };
  }
  let distortionPower = 0;
  for (let i = 1; i < harmonics.length; i++) {
    distortionPower += harmonics[i].magnitude * harmonics[i].magnitude;
  }
  const thd = Math.sqrt(distortionPower) / harmonics[0].magnitude;
  return {
    thd,
    thdDb: linToDb(thd),
    thdPercent: thd * 100,
    fundamentalMagnitude: harmonics[0].magnitude,
    harmonics,
  };
}

export function estimateF0Autocorrelation(buffer, sampleRate, options = {}) {
  const minF0 = options.minF0 ?? 55;
  const maxF0 = options.maxF0 ?? 1200;
  const size = Math.min(buffer.length, options.size ?? 8192);
  const start = Math.max(0, Math.floor((buffer.length - size) / 2));
  const segment = buffer.slice(start, start + size);
  const mean = segment.reduce((a, b) => a + b, 0) / Math.max(segment.length, 1);
  const window = hannWindow(segment.length);
  for (let i = 0; i < segment.length; i++) {
    segment[i] = (segment[i] - mean) * window[i];
  }
  const minLag = Math.floor(sampleRate / maxF0);
  const maxLag = Math.min(Math.ceil(sampleRate / minF0), Math.floor(segment.length / 2));
  let bestLag = -1;
  let bestCorrelation = -Infinity;
  const correlations = new Float64Array(maxLag + 1);
  let energy = 0;
  for (let i = 0; i < segment.length; i++) {
    energy += segment[i] * segment[i];
  }
  if (energy <= 0) {
    return { f0: 0, confidence: 0, lag: 0 };
  }
  for (let lag = minLag; lag <= maxLag; lag++) {
    let sum = 0;
    let energyA = 0;
    let energyB = 0;
    const count = segment.length - lag;
    for (let i = 0; i < count; i++) {
      sum += segment[i] * segment[i + lag];
      energyA += segment[i] * segment[i];
      energyB += segment[i + lag] * segment[i + lag];
    }
    const correlation = sum / Math.max(Math.sqrt(energyA * energyB), 1e-12);
    correlations[lag] = correlation;
    if (correlation > bestCorrelation) {
      bestCorrelation = correlation;
      bestLag = lag;
    }
  }
  let refinedLag = bestLag;
  if (bestLag > minLag && bestLag < maxLag) {
    const alpha = correlations[bestLag - 1];
    const beta = correlations[bestLag];
    const gamma = correlations[bestLag + 1];
    const denominator = alpha - 2 * beta + gamma;
    if (denominator !== 0) {
      refinedLag = bestLag + clamp(0.5 * (alpha - gamma) / denominator, -0.5, 0.5);
    }
  }
  return {
    f0: refinedLag > 0 ? sampleRate / refinedLag : 0,
    confidence: clamp(bestCorrelation, 0, 1),
    lag: refinedLag,
  };
}

export function estimateF0Yin(buffer, sampleRate, options = {}) {
  const minF0 = options.minF0 ?? 55;
  const maxF0 = options.maxF0 ?? 1200;
  const threshold = options.threshold ?? 0.12;
  const size = Math.min(buffer.length, options.size ?? 4096);
  const start = Math.max(0, Math.floor((buffer.length - size) / 2));
  const segment = buffer.slice(start, start + size);
  const minLag = Math.max(2, Math.floor(sampleRate / maxF0));
  const maxLag = Math.min(Math.ceil(sampleRate / minF0), Math.floor(segment.length / 2));
  const difference = new Float64Array(maxLag + 1);
  for (let lag = 1; lag <= maxLag; lag++) {
    let sum = 0;
    const count = segment.length - lag;
    for (let i = 0; i < count; i++) {
      const delta = segment[i] - segment[i + lag];
      sum += delta * delta;
    }
    difference[lag] = sum;
  }
  const normalized = new Float64Array(maxLag + 1);
  normalized[0] = 1;
  let runningSum = 0;
  for (let lag = 1; lag <= maxLag; lag++) {
    runningSum += difference[lag];
    normalized[lag] = runningSum > 0 ? (difference[lag] * lag) / runningSum : 1;
  }
  let chosenLag = -1;
  for (let lag = minLag; lag <= maxLag; lag++) {
    if (normalized[lag] < threshold) {
      while (lag + 1 <= maxLag && normalized[lag + 1] < normalized[lag]) {
        lag++;
      }
      chosenLag = lag;
      break;
    }
  }
  if (chosenLag < 0) {
    let best = Infinity;
    for (let lag = minLag; lag <= maxLag; lag++) {
      if (normalized[lag] < best) {
        best = normalized[lag];
        chosenLag = lag;
      }
    }
  }
  let refinedLag = chosenLag;
  if (chosenLag > 1 && chosenLag < maxLag) {
    const alpha = normalized[chosenLag - 1];
    const beta = normalized[chosenLag];
    const gamma = normalized[chosenLag + 1];
    const denominator = alpha - 2 * beta + gamma;
    if (denominator !== 0) {
      refinedLag = chosenLag + clamp(0.5 * (alpha - gamma) / denominator, -0.5, 0.5);
    }
  }
  return {
    f0: refinedLag > 0 ? sampleRate / refinedLag : 0,
    confidence: clamp(1 - (normalized[chosenLag] ?? 1), 0, 1),
    lag: refinedLag,
    normalizedDifference: normalized[chosenLag] ?? 1,
  };
}

export function estimateFormants(buffer, sampleRate, options = {}) {
  const peaks = spectrumPeaks(buffer, sampleRate, {
    maxPeaks: 24,
    minFreq: 120,
    maxFreq: Math.min(4200, sampleRate * 0.46),
    minSeparationHz: 90,
    size: options.size ?? 16384,
  });
  const bands = [
    { name: 'F1', min: 180, max: 1000 },
    { name: 'F2', min: 700, max: 2600 },
    { name: 'F3', min: 1700, max: 3600 },
    { name: 'F4', min: 2800, max: 4500 },
  ];
  const result = {};
  let previousFreq = 0;
  for (const band of bands) {
    const inBand = peaks
      .filter((peak) => peak.frequency >= Math.max(band.min, previousFreq + 120) && peak.frequency <= band.max)
      .sort((a, b) => b.magnitude - a.magnitude);
    if (inBand.length) {
      result[band.name] = inBand[0].frequency;
      result[`${band.name}Magnitude`] = inBand[0].magnitude;
      previousFreq = inBand[0].frequency;
    } else {
      result[band.name] = null;
      result[`${band.name}Magnitude`] = 0;
    }
  }
  result.peaks = peaks;
  return result;
}

export function stereoCorrelation(left, right) {
  const length = Math.min(left.length, right.length);
  let sumL = 0;
  let sumR = 0;
  for (let i = 0; i < length; i++) {
    sumL += left[i];
    sumR += right[i];
  }
  const meanL = length ? sumL / length : 0;
  const meanR = length ? sumR / length : 0;
  let covariance = 0;
  let energyL = 0;
  let energyR = 0;
  for (let i = 0; i < length; i++) {
    const a = left[i] - meanL;
    const b = right[i] - meanR;
    covariance += a * b;
    energyL += a * a;
    energyR += b * b;
  }
  return covariance / Math.max(Math.sqrt(energyL * energyR), 1e-12);
}

export function stereoWidth(left, right) {
  const length = Math.min(left.length, right.length);
  let midEnergy = 0;
  let sideEnergy = 0;
  for (let i = 0; i < length; i++) {
    const mid = (left[i] + right[i]) / 2;
    const side = (left[i] - right[i]) / 2;
    midEnergy += mid * mid;
    sideEnergy += side * side;
  }
  const total = midEnergy + sideEnergy;
  return {
    midRms: Math.sqrt(midEnergy / Math.max(length, 1)),
    sideRms: Math.sqrt(sideEnergy / Math.max(length, 1)),
    widthRatio: total > 0 ? sideEnergy / total : 0,
    correlation: stereoCorrelation(left, right),
  };
}

export function approximateLoudnessLufs(left, right, sampleRate) {
  const makeKWeighting = () => [
    Biquad.create(sampleRate, 'highshelf', 1681, 0.707, 4),
    Biquad.create(sampleRate, 'highpass', 38, 0.5),
  ];
  const filtersL = makeKWeighting();
  const filtersR = makeKWeighting();
  const length = Math.min(left.length, right ? right.length : left.length);
  const blockSize = Math.max(1, Math.round(sampleRate * 0.4));
  const hop = Math.max(1, Math.round(sampleRate * 0.1));
  const weightedL = new Float32Array(length);
  const weightedR = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    let valueL = left[i];
    let valueR = right ? right[i] : left[i];
    for (const filter of filtersL) {
      valueL = filter.process(valueL);
    }
    for (const filter of filtersR) {
      valueR = filter.process(valueR);
    }
    weightedL[i] = valueL;
    weightedR[i] = valueR;
  }
  const blockLoudness = [];
  for (let start = 0; start + blockSize <= length; start += hop) {
    let energy = 0;
    for (let i = start; i < start + blockSize; i++) {
      energy += weightedL[i] * weightedL[i] + weightedR[i] * weightedR[i];
    }
    const meanSquare = energy / blockSize;
    blockLoudness.push(-0.691 + 10 * Math.log10(Math.max(meanSquare, 1e-12)));
  }
  if (blockLoudness.length === 0) {
    const energy = rmsOf(weightedL) ** 2 + rmsOf(weightedR) ** 2;
    return -0.691 + 10 * Math.log10(Math.max(energy, 1e-12));
  }
  const absoluteGated = blockLoudness.filter((value) => value > -70);
  if (absoluteGated.length === 0) {
    return -70;
  }
  const ungatedMean = absoluteGated.reduce((sum, value) => sum + Math.pow(10, value / 10), 0) / absoluteGated.length;
  const relativeThreshold = 10 * Math.log10(ungatedMean) - 10;
  const gated = absoluteGated.filter((value) => value > relativeThreshold);
  const gatedMean = gated.reduce((sum, value) => sum + Math.pow(10, value / 10), 0) / Math.max(gated.length, 1);
  return 10 * Math.log10(Math.max(gatedMean, 1e-12));
}

export function analyzeStereo(left, right, sampleRate, options = {}) {
  const mono = new Float32Array(Math.min(left.length, right.length));
  for (let i = 0; i < mono.length; i++) {
    mono[i] = (left[i] + right[i]) / 2;
  }
  const result = {
    left: basicStats(left),
    right: basicStats(right),
    mono: basicStats(mono),
    stereo: stereoWidth(left, right),
    centroidHz: spectralCentroid(mono, sampleRate),
    rolloffHz: spectralRolloff(mono, sampleRate),
    flatness: spectralFlatness(mono, sampleRate),
    loudnessLufs: approximateLoudnessLufs(left, right, sampleRate),
    durationSec: mono.length / sampleRate,
  };
  if (options.f0) {
    result.thd = totalHarmonicDistortion(mono, sampleRate, options.f0);
    result.harmonics = result.thd.harmonics;
  }
  if (options.estimatePitch) {
    result.pitch = estimateF0Yin(mono, sampleRate);
  }
  return result;
}
