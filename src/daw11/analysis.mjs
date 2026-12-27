import {
  dominantFrequency,
  estimatePitchAutocorrelation,
  findSpectralPeaks,
  harmonicMagnitudes,
  magnitudeSpectrum,
  spectralBandwidth,
  spectralCentroid,
  spectralFlatness,
  spectralRolloff,
  spectrogram,
  thdPlusNoise,
  totalHarmonicDistortion,
} from "./fft.mjs";
import { approximateLufs, meterBuffer, stereoWidth } from "./mixer.mjs";
import { estimateRt60FromIR } from "./reverb.mjs";
import { clamp, freqToMidi, gainToDb, meanOf, midiToNoteName, peakOf, rmsOf } from "./util.mjs";
export function zeroCrossingRate(samples) {
  if (samples.length < 2) {
    return 0;
  }
  let crossings = 0;
  for (let i = 1; i < samples.length; i++) {
    if ((samples[i - 1] >= 0 && samples[i] < 0) || (samples[i - 1] < 0 && samples[i] >= 0)) {
      crossings++;
    }
  }
  return crossings / (samples.length - 1);
}
export function analyzeChannel(samples, sampleRate, options = {}) {
  const peak = peakOf(samples);
  const rms = rmsOf(samples);
  const dc = meanOf(samples);
  const analysisSamples = options.maxSamples && samples.length > options.maxSamples
    ? samples.slice(0, options.maxSamples)
    : samples;
  const dominant = samples.length >= 64
    ? dominantFrequency(analysisSamples, sampleRate, options)
    : { freq: 0, magnitude: 0 };
  return {
    peak,
    peakDb: gainToDb(peak),
    rms,
    rmsDb: gainToDb(rms),
    crestDb: gainToDb(peak) - gainToDb(rms),
    dc,
    zeroCrossingRate: zeroCrossingRate(samples),
    dominantFreq: dominant.freq,
    dominantNote: dominant.freq > 0 ? midiToNoteName(Math.round(freqToMidi(dominant.freq))) : null,
    spectralCentroid: samples.length >= 64 ? spectralCentroid(analysisSamples, sampleRate, options) : 0,
    spectralRolloff85: samples.length >= 64 ? spectralRolloff(analysisSamples, sampleRate, 0.85, options) : 0,
    spectralFlatness: samples.length >= 64 ? spectralFlatness(analysisSamples, options) : 0,
    spectralBandwidth: samples.length >= 64 ? spectralBandwidth(analysisSamples, sampleRate, options) : 0,
  };
}
export function analyzeBuffer(buffer, options = {}) {
  const meter = meterBuffer(buffer);
  const channels = buffer.channels.map((channel) => analyzeChannel(channel, buffer.sampleRate, options));
  const mono = mixToMono(buffer);
  const pitchWindow = Math.min(mono.length, Math.round(buffer.sampleRate * (options.pitchWindowSec || 0.4)));
  const pitch = estimatePitchAutocorrelation(mono.slice(0, pitchWindow), buffer.sampleRate, { minFreq: 50, ...options });
  return {
    sampleRate: buffer.sampleRate,
    durationSec: buffer.duration,
    frames: buffer.length,
    channelCount: buffer.channels.length,
    peak: meter.peak,
    peakDb: meter.peakDb,
    rms: meter.rms,
    rmsDb: meter.rmsDb,
    crestDb: meter.crestDb,
    lufsApprox: approximateLufs(buffer),
    stereo: stereoWidth(buffer),
    channels,
    pitch: {
      freq: pitch.freq,
      confidence: pitch.confidence,
      note: pitch.freq > 0 ? midiToNoteName(Math.round(freqToMidi(pitch.freq))) : null,
      midi: pitch.freq > 0 ? freqToMidi(pitch.freq) : null,
      centsOff: pitch.freq > 0 ? Math.round((freqToMidi(pitch.freq) - Math.round(freqToMidi(pitch.freq))) * 100) : null,
    },
    decay: estimateDecay(buffer),
  };
}
export function mixToMono(buffer) {
  const out = new Float32Array(buffer.length);
  for (const channel of buffer.channels) {
    for (let i = 0; i < buffer.length; i++) {
      out[i] += channel[i] / buffer.channels.length;
    }
  }
  return out;
}
export function estimateDecay(buffer) {
  const mono = mixToMono(buffer);
  const windowSec = 0.025;
  const window = Math.max(32, Math.round(windowSec * buffer.sampleRate));
  const levels = [];
  for (let start = 0; start + window <= mono.length; start += window) {
    levels.push({ time: start / buffer.sampleRate, rms: rmsOf(mono, start, start + window) });
  }
  if (!levels.length) {
    return { t60: null, levels, peakTime: 0 };
  }
  let peakIndex = 0;
  for (let i = 1; i < levels.length; i++) {
    if (levels[i].rms > levels[peakIndex].rms) {
      peakIndex = i;
    }
  }
  const peakRms = levels[peakIndex].rms;
  const points = [];
  for (let i = peakIndex; i < levels.length; i++) {
    const db = gainToDb(Math.max(levels[i].rms, 1e-12) / Math.max(peakRms, 1e-12));
    if (db <= -5 && db >= -45) {
      points.push({ time: levels[i].time, db });
    }
  }
  let t60 = null;
  if (points.length >= 2) {
    const regression = linearRegression(points.map((point) => point.time), points.map((point) => point.db));
    if (regression.slope < -0.5) {
      t60 = -60 / regression.slope;
    }
  }
  return {
    t60,
    peakTime: levels[peakIndex].time,
    peakRms,
    levels,
    regressionPoints: points.length,
  };
}
export function linearRegression(xs, ys) {
  const n = xs.length;
  if (n < 2) {
    return { slope: 0, intercept: ys[0] || 0, r2: 0 };
  }
  const meanX = xs.reduce((sum, value) => sum + value, 0) / n;
  const meanY = ys.reduce((sum, value) => sum + value, 0) / n;
  let numerator = 0;
  let denominator = 0;
  for (let i = 0; i < n; i++) {
    numerator += (xs[i] - meanX) * (ys[i] - meanY);
    denominator += (xs[i] - meanX) * (xs[i] - meanX);
  }
  const slope = denominator === 0 ? 0 : numerator / denominator;
  const intercept = meanY - slope * meanX;
  let ssTotal = 0;
  let ssResidual = 0;
  for (let i = 0; i < n; i++) {
    const predicted = slope * xs[i] + intercept;
    ssTotal += (ys[i] - meanY) ** 2;
    ssResidual += (ys[i] - predicted) ** 2;
  }
  return { slope, intercept, r2: ssTotal === 0 ? 0 : 1 - ssResidual / ssTotal };
}
export function analyzeHarmonics(bufferOrSamples, sampleRate, fundamental = null, options = {}) {
  const samples = Array.isArray(bufferOrSamples?.channels)
    ? mixToMono(bufferOrSamples)
    : bufferOrSamples;
  const rate = bufferOrSamples?.sampleRate || sampleRate;
  const fund = fundamental || dominantFrequency(samples, rate, options).freq;
  const harmonicCount = options.harmonicCount || 10;
  const magnitudes = harmonicMagnitudes(samples, rate, fund, harmonicCount);
  const thd = totalHarmonicDistortion(samples, rate, fund, harmonicCount);
  const thdn = thdPlusNoise(samples, rate, fund);
  const fundamentalMagnitude = magnitudes[0] || 1e-12;
  const harmonics = magnitudes.map((magnitude, index) => ({
    harmonic: index + 1,
    freq: fund * (index + 1),
    magnitude,
    relativeDb: gainToDb(magnitude / fundamentalMagnitude),
    relativePercent: (magnitude / fundamentalMagnitude) * 100,
  }));
  const oddEnergy = harmonics.filter((item) => item.harmonic % 2 === 1 && item.harmonic > 1)
    .reduce((sum, item) => sum + item.magnitude ** 2, 0);
  const evenEnergy = harmonics.filter((item) => item.harmonic % 2 === 0)
    .reduce((sum, item) => sum + item.magnitude ** 2, 0);
  return {
    fundamental: fund,
    fundamentalNote: midiToNoteName(Math.round(freqToMidi(fund))),
    harmonics,
    thd: thd.thd,
    thdDb: thd.thdDb,
    thdPercent: thd.thdPercent,
    thdPlusNoise: thdn.ratio,
    thdPlusNoiseDb: thdn.db,
    oddEvenRatio: evenEnergy > 0 ? Math.sqrt(oddEnergy / evenEnergy) : Infinity,
    brightnessIndex: harmonics.slice(4).reduce((sum, item) => sum + item.magnitude, 0) / Math.max(1e-12, harmonics.reduce((sum, item) => sum + item.magnitude, 0)),
  };
}
export function analyzeSpectrum(bufferOrSamples, sampleRate, options = {}) {
  const samples = Array.isArray(bufferOrSamples?.channels)
    ? mixToMono(bufferOrSamples)
    : bufferOrSamples;
  const rate = bufferOrSamples?.sampleRate || sampleRate;
  const spectrum = magnitudeSpectrum(samples, options);
  const peaks = findSpectralPeaks(samples, rate, options);
  const bands = octaveBandEnergies(samples, rate, options);
  return {
    fftSize: spectrum.fftSize,
    binCount: spectrum.binCount,
    peaks,
    bands,
    centroid: spectralCentroid(samples, rate, options),
    rolloff85: spectralRolloff(samples, rate, 0.85, options),
    rolloff95: spectralRolloff(samples, rate, 0.95, options),
    flatness: spectralFlatness(samples, options),
    bandwidth: spectralBandwidth(samples, rate, options),
  };
}
export function octaveBandEnergies(samples, sampleRate, options = {}) {
  const spectrum = magnitudeSpectrum(samples, options);
  const centers = [31.5, 63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
  const bands = centers.map((center) => ({ center, energy: 0, magnitude: 0 }));
  let total = 0;
  for (let i = 1; i < spectrum.magnitudes.length; i++) {
    const freq = (i * sampleRate) / spectrum.fftSize;
    const energy = spectrum.magnitudes[i] ** 2;
    total += energy;
    for (const band of bands) {
      const low = band.center / Math.SQRT2;
      const high = band.center * Math.SQRT2;
      if (freq >= low && freq < high) {
        band.energy += energy;
        band.magnitude += spectrum.magnitudes[i];
      }
    }
  }
  for (const band of bands) {
    band.relativeDb = total > 0 ? 10 * Math.log10(Math.max(band.energy, 1e-12) / total) : -Infinity;
    band.fraction = total > 0 ? band.energy / total : 0;
  }
  return bands;
}
export function detectOnsets(buffer, options = {}) {
  const mono = mixToMono(buffer);
  const frameSize = options.frameSize || 1024;
  const hopSize = options.hopSize || 256;
  const thresholdRatio = options.thresholdRatio || 1.8;
  const minDistanceSec = options.minDistanceSec || 0.045;
  const energies = [];
  for (let start = 0; start + frameSize <= mono.length; start += hopSize) {
    energies.push({ time: start / buffer.sampleRate, rms: rmsOf(mono, start, start + frameSize) });
  }
  const onsets = [];
  let lastOnsetTime = -Infinity;
  if (energies.length && energies[0].rms > 0.01) {
    onsets.push({ time: 0, strength: Infinity, rms: energies[0].rms });
    lastOnsetTime = 0;
  }
  for (let i = 2; i < energies.length - 1; i++) {
    const history = energies.slice(Math.max(0, i - 4), i);
    const previousAverage = history.reduce((sum, frame) => sum + frame.rms, 0) / Math.max(1, history.length);
    const isRise = energies[i].rms > previousAverage * thresholdRatio && energies[i].rms > 0.01;
    const isLocalPeak = energies[i].rms >= energies[i + 1].rms * 0.82;
    if (isRise && isLocalPeak && energies[i].time - lastOnsetTime >= minDistanceSec) {
      onsets.push({
        time: energies[i].time,
        strength: previousAverage > 0 ? energies[i].rms / previousAverage : Infinity,
        rms: energies[i].rms,
      });
      lastOnsetTime = energies[i].time;
    }
  }
  return onsets;
}
export function estimateTempoFromOnsets(onsets) {
  if (onsets.length < 3) {
    return { bpm: null, confidence: 0, intervals: [] };
  }
  const intervals = [];
  for (let i = 1; i < onsets.length; i++) {
    intervals.push(onsets[i].time - onsets[i - 1].time);
  }
  const candidates = new Map();
  for (const interval of intervals) {
    for (const multiplier of [0.5, 1, 2]) {
      const bpm = 60 / (interval * multiplier);
      if (bpm >= 40 && bpm <= 220) {
        const rounded = Math.round(bpm);
        candidates.set(rounded, (candidates.get(rounded) || 0) + 1);
      }
    }
  }
  let bestBpm = null;
  let bestCount = 0;
  for (const [bpm, count] of candidates.entries()) {
    if (count > bestCount) {
      bestCount = count;
      bestBpm = bpm;
    }
  }
  return { bpm: bestBpm, confidence: clamp(bestCount / intervals.length, 0, 1), intervals };
}
export function signalToNoiseRatio(signalSamples, noiseSamples) {
  const signalRms = rmsOf(signalSamples);
  const noiseRms = rmsOf(noiseSamples);
  if (noiseRms <= 0) {
    return { ratio: Infinity, db: Infinity, signalRms, noiseRms };
  }
  const ratio = signalRms / noiseRms;
  return { ratio, db: gainToDb(ratio), signalRms, noiseRms };
}
export function dynamicRange(buffer) {
  const mono = mixToMono(buffer);
  const window = Math.max(64, Math.round(buffer.sampleRate * 0.05));
  const levels = [];
  for (let start = 0; start + window <= mono.length; start += window) {
    levels.push(gainToDb(Math.max(rmsOf(mono, start, start + window), 1e-9)));
  }
  if (!levels.length) {
    return { rangeDb: 0, loudDb: -Infinity, quietDb: -Infinity };
  }
  const sorted = levels.slice().sort((a, b) => a - b);
  const quiet = sorted[Math.floor(sorted.length * 0.1)];
  const loud = sorted[Math.floor(sorted.length * 0.95)];
  return { rangeDb: loud - quiet, loudDb: loud, quietDb: quiet, levels };
}
export function compareBuffers(a, b) {
  const length = Math.min(a.length, b.length);
  let differenceEnergy = 0;
  let signalEnergy = 0;
  let maxDifference = 0;
  for (let c = 0; c < Math.min(a.channels.length, b.channels.length); c++) {
    for (let i = 0; i < length; i++) {
      const diff = a.channels[c][i] - b.channels[c][i];
      differenceEnergy += diff * diff;
      signalEnergy += a.channels[c][i] ** 2;
      maxDifference = Math.max(maxDifference, Math.abs(diff));
    }
  }
  const snrDb = differenceEnergy > 0 ? 10 * Math.log10(signalEnergy / differenceEnergy) : Infinity;
  return {
    identical: maxDifference === 0,
    maxDifference,
    rmsDifference: Math.sqrt(differenceEnergy / Math.max(1, length)),
    snrDb,
    peakA: peakOf(a.channels[0]),
    peakB: peakOf(b.channels[0]),
  };
}
export function analyzeImpulseResponse(buffer) {
  const estimate = estimateRt60FromIR(buffer);
  const analysis = analyzeBuffer(buffer, { maxSamples: Math.min(buffer.length, buffer.sampleRate) });
  return {
    rt60: estimate.rt60,
    method: estimate.method,
    earlyDecayTime: estimate.earlyDecayTime,
    durationSec: buffer.duration,
    peakDb: analysis.peakDb,
    centroid: analysis.channels[0].spectralCentroid,
    decayCurve: estimate.curve,
  };
}
export function spectrogramSummary(buffer, options = {}) {
  const mono = mixToMono(buffer);
  const result = spectrogram(mono, buffer.sampleRate, options);
  const centroids = result.frames.map((frame) => frame.centroid);
  return {
    frameCount: result.frames.length,
    frameSize: result.frameSize,
    hopSize: result.hopSize,
    meanCentroid: centroids.length ? centroids.reduce((sum, value) => sum + value, 0) / centroids.length : 0,
    minCentroid: centroids.length ? Math.min(...centroids) : 0,
    maxCentroid: centroids.length ? Math.max(...centroids) : 0,
    frames: result.frames,
  };
}
export function noteDetection(buffer, options = {}) {
  const onsets = detectOnsets(buffer, options);
  const notes = [];
  const mono = mixToMono(buffer);
  for (let i = 0; i < onsets.length; i++) {
    const start = Math.round(onsets[i].time * buffer.sampleRate);
    const endTime = i + 1 < onsets.length ? onsets[i + 1].time : buffer.duration;
    const segmentLength = Math.min(Math.round((endTime - onsets[i].time) * buffer.sampleRate), buffer.sampleRate);
    const segment = mono.slice(start, start + Math.max(256, segmentLength));
    const pitch = estimatePitchAutocorrelation(segment, buffer.sampleRate, options);
    if (pitch.freq > 0 && pitch.confidence > 0.25) {
      notes.push({
        startSec: onsets[i].time,
        durationSec: endTime - onsets[i].time,
        freq: pitch.freq,
        midi: Math.round(freqToMidi(pitch.freq)),
        name: midiToNoteName(Math.round(freqToMidi(pitch.freq))),
        confidence: pitch.confidence,
        strength: onsets[i].strength,
      });
    }
  }
  return notes;
}
export function qualityReport(buffer, options = {}) {
  const analysis = analyzeBuffer(buffer, options);
  const warnings = [];
  if (analysis.peakDb > -0.3) {
    warnings.push("peak close to clipping");
  }
  if (analysis.peakDb < -24) {
    warnings.push("very quiet render");
  }
  if (Math.abs(analysis.channels[0].dc) > 0.01) {
    warnings.push("noticeable DC offset");
  }
  if (analysis.stereo.correlation < 0) {
    warnings.push("negative stereo correlation");
  }
  if (analysis.crestDb < 4) {
    warnings.push("low crest factor, possibly over-compressed");
  }
  return { analysis, warnings, ok: warnings.length === 0 };
}
