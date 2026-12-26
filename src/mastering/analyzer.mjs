import { FFT, dominantFrequency, findSpectralPeaks, getFFT, spectralCentroid, spectralFlatness, spectralRolloff } from "./fft.mjs";
import { analyzeLoudness } from "./loudness.mjs";
import { correlation, monoCompatibility, stereoStats } from "./stereo.mjs";
import {
  assertSampleRate,
  crestFactorDb,
  linToDb,
  peakOf,
  rmsOf,
  validateChannels,
  zeroCrossingRate,
} from "./util.mjs";

export const OCTAVE_CENTERS = [31.25, 62.5, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
export const THIRD_OCTAVE_CENTERS = [
  25, 31.5, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800,
  1000, 1250, 1600, 2000, 2500, 3150, 4000, 5000, 6300, 8000, 10000, 12500, 16000, 20000,
];

export class SpectrumAnalyzer {
  constructor(options = {}) {
    this.fftSize = options.fftSize ?? 4096;
    this.sampleRate = assertSampleRate(options.sampleRate ?? 48000);
    this.window = options.window ?? "hann";
    this.smoothing = options.smoothing ?? 0.7;
    this.fft = new FFT(this.fftSize);
    this.smoothedMagnitude = null;
    this.peakHoldMagnitude = null;
  }
  reset() {
    this.smoothedMagnitude = null;
    this.peakHoldMagnitude = null;
  }
  analyzeFrame(input) {
    const frame = new Float64Array(this.fftSize);
    const copyLength = Math.min(input.length, this.fftSize);
    const start = Math.max(0, input.length - this.fftSize);
    for (let i = 0; i < copyLength; i++) frame[i] = input[start + i];
    const magnitude = this.fft.magnitudeSpectrum(frame, this.window);
    if (!this.smoothedMagnitude) {
      this.smoothedMagnitude = Float64Array.from(magnitude);
      this.peakHoldMagnitude = Float64Array.from(magnitude);
    } else {
      for (let i = 0; i < magnitude.length; i++) {
        this.smoothedMagnitude[i] =
          this.smoothing * this.smoothedMagnitude[i] + (1 - this.smoothing) * magnitude[i];
        this.peakHoldMagnitude[i] = Math.max(this.peakHoldMagnitude[i] * 0.995, magnitude[i]);
      }
    }
    const bins = [];
    for (let i = 0; i < magnitude.length; i++) {
      bins.push({
        bin: i,
        freq: (i * this.sampleRate) / this.fftSize,
        magnitude: magnitude[i],
        db: linToDb(magnitude[i]),
        smoothedDb: linToDb(this.smoothedMagnitude[i]),
        peakHoldDb: linToDb(this.peakHoldMagnitude[i]),
      });
    }
    return {
      bins,
      magnitude,
      centroidHz: spectralCentroid(magnitude, this.sampleRate, this.fftSize),
      rolloffHz: spectralRolloff(magnitude, this.sampleRate, this.fftSize, 0.85),
      flatness: spectralFlatness(magnitude),
      peaks: findSpectralPeaks(magnitude).map((peak) => ({
        freq: (peak.bin * this.sampleRate) / this.fftSize,
        magnitude: peak.magnitude,
        db: linToDb(peak.magnitude),
      })),
    };
  }
  logBands(input, bandsPerOctave = 3) {
    const { magnitude } = this.analyzeFrame(input);
    const centers = bandsPerOctave === 1 ? OCTAVE_CENTERS : THIRD_OCTAVE_CENTERS;
    return centers.map((center) => {
      const factor = Math.pow(2, 1 / (2 * bandsPerOctave));
      const low = center / factor;
      const high = center * factor;
      let power = 0;
      let count = 0;
      for (let i = 0; i < magnitude.length; i++) {
        const freq = (i * this.sampleRate) / this.fftSize;
        if (freq >= low && freq < high) {
          power += magnitude[i] * magnitude[i];
          count++;
        }
      }
      const rms = count > 0 ? Math.sqrt(power / count) : 0;
      const total = Math.sqrt(power);
      return { centerHz: center, lowHz: low, highHz: high, rmsDb: linToDb(rms), totalDb: linToDb(total) };
    });
  }
}

export function averageSpectrum(input, sampleRate, fftSize = 4096, window = "hann") {
  assertSampleRate(sampleRate);
  const fft = getFFT(fftSize);
  const hop = fftSize / 2;
  const bins = fftSize / 2 + 1;
  const accumulated = new Float64Array(bins);
  let frames = 0;
  const frame = new Float64Array(fftSize);
  if (input.length < fftSize) {
    frame.fill(0);
    frame.set(input);
    const mag = fft.magnitudeSpectrum(frame, window);
    return { magnitude: mag, frames: 1, fftSize, sampleRate };
  }
  for (let start = 0; start + fftSize <= input.length; start += hop) {
    for (let i = 0; i < fftSize; i++) frame[i] = input[start + i];
    const mag = fft.magnitudeSpectrum(frame, window);
    for (let i = 0; i < bins; i++) accumulated[i] += mag[i] * mag[i];
    frames++;
  }
  const magnitude = new Float64Array(bins);
  for (let i = 0; i < bins; i++) magnitude[i] = Math.sqrt(accumulated[i] / Math.max(frames, 1));
  return { magnitude, frames, fftSize, sampleRate };
}

export function bandEnergyDb(magnitude, fftSize, sampleRate, lowHz, highHz) {
  let power = 0;
  for (let i = 0; i < magnitude.length; i++) {
    const freq = (i * sampleRate) / fftSize;
    if (freq >= lowHz && freq < highHz) power += magnitude[i] * magnitude[i];
  }
  return power > 0 ? 10 * Math.log10(power) : -120;
}

export function spectralBalance(input, sampleRate, fftSize = 8192) {
  const { magnitude } = averageSpectrum(input, sampleRate, fftSize);
  const bands = [
    { name: "sub", lowHz: 20, highHz: 60 },
    { name: "bass", lowHz: 60, highHz: 250 },
    { name: "lowMid", lowHz: 250, highHz: 500 },
    { name: "mid", lowHz: 500, highHz: 2000 },
    { name: "upperMid", lowHz: 2000, highHz: 4000 },
    { name: "presence", lowHz: 4000, highHz: 8000 },
    { name: "air", lowHz: 8000, highHz: 20000 },
  ];
  const results = bands.map((band) => ({
    ...band,
    db: bandEnergyDb(magnitude, fftSize, sampleRate, band.lowHz, band.highHz),
  }));
  const maxDb = Math.max(...results.map((r) => r.db));
  for (const result of results) result.relativeDb = result.db - maxDb;
  return results;
}

export function waveformStats(input, sampleRate = 48000) {
  const peak = peakOf(input);
  const rms = rmsOf(input);
  let min = Infinity;
  let max = -Infinity;
  let clipped = 0;
  for (let i = 0; i < input.length; i++) {
    if (input[i] < min) min = input[i];
    if (input[i] > max) max = input[i];
    if (Math.abs(input[i]) >= 0.999) clipped++;
  }
  return {
    frames: input.length,
    durationSeconds: input.length / sampleRate,
    peak,
    peakDb: linToDb(peak),
    rms,
    rmsDb: linToDb(rms),
    crestDb: crestFactorDb(input),
    min: input.length ? min : 0,
    max: input.length ? max : 0,
    dcOffset: input.length ? input.reduce((a, b) => a + b, 0) / input.length : 0,
    clippedSamples: clipped,
    zeroCrossingRate: zeroCrossingRate(input),
  };
}

export function waveformPeaks(input, buckets = 256) {
  if (buckets <= 0) throw new RangeError("buckets>0");
  const out = [];
  const bucketSize = Math.max(1, Math.floor(input.length / buckets));
  for (let b = 0; b < buckets; b++) {
    const start = b * bucketSize;
    const end = b === buckets - 1 ? input.length : Math.min(start + bucketSize, input.length);
    let min = 0;
    let max = 0;
    let sumSquares = 0;
    for (let i = start; i < end; i++) {
      if (input[i] < min) min = input[i];
      if (input[i] > max) max = input[i];
      sumSquares += input[i] * input[i];
    }
    const count = Math.max(end - start, 1);
    out.push({ min, max, rms: Math.sqrt(sumSquares / count) });
  }
  return out;
}

export function estimateThd(input, sampleRate, fundamentalHz = null, fftSize = 8192) {
  const size = Math.min(fftSize, input.length);
  let pow2 = 1;
  while (pow2 * 2 <= size) pow2 <<= 1;
  const frame = input.subarray(0, pow2);
  const fundamental = fundamentalHz ?? dominantFrequency(frame, sampleRate).frequency;
  const fft = getFFT(pow2);
  const mag = fft.magnitudeSpectrum(frame, "blackmanHarris");
  const binWidth = sampleRate / pow2;
  const magnitudeAt = (freq) => {
    const bin = Math.round(freq / binWidth);
    let best = 0;
    for (let i = Math.max(1, bin - 2); i <= Math.min(mag.length - 1, bin + 2); i++) {
      best = Math.max(best, mag[i]);
    }
    return best;
  };
  const fundamentalMag = magnitudeAt(fundamental);
  const harmonics = [];
  let harmonicPower = 0;
  for (let h = 2; h <= 10; h++) {
    const freq = fundamental * h;
    if (freq >= sampleRate / 2) break;
    const magH = magnitudeAt(freq);
    harmonics.push({ harmonic: h, freq, magnitude: magH, dbRelative: linToDb(magH / Math.max(fundamentalMag, 1e-12)) });
    harmonicPower += magH * magH;
  }
  const thdRatio = fundamentalMag > 0 ? Math.sqrt(harmonicPower) / fundamentalMag : 0;
  return {
    fundamentalHz: fundamental,
    fundamentalMagnitude: fundamentalMag,
    harmonics,
    thdRatio,
    thdPercent: thdRatio * 100,
    thdDb: linToDb(thdRatio),
  };
}

export function spectrogram(input, sampleRate, options = {}) {
  const fftSize = options.fftSize ?? 2048;
  const hop = options.hopSize ?? 512;
  const analyzer = new SpectrumAnalyzer({ fftSize, sampleRate, window: options.window ?? "hann", smoothing: 0 });
  const frames = [];
  for (let start = 0; start + fftSize <= input.length; start += hop) {
    const frame = input.subarray(start, start + fftSize);
    const result = analyzer.analyzeFrame(frame);
    frames.push({
      start,
      timeSeconds: start / sampleRate,
      magnitudeDb: result.bins.map((b) => b.db),
      centroidHz: result.centroidHz,
    });
  }
  return { fftSize, hopSize: hop, sampleRate, frames };
}

export function analyzeAudio(channelData, sampleRate = 48000) {
  const chans = validateChannels(channelData);
  const loudness = analyzeLoudness(chans, sampleRate);
  const perChannel = chans.map((ch) => waveformStats(ch, sampleRate));
  const mono = chans.length >= 2
    ? Float32Array.from(chans[0], (v, i) => (v + chans[1][i]) * 0.5)
    : chans[0];
  const balance = spectralBalance(mono, sampleRate);
  const result = {
    sampleRate,
    channels: chans.length,
    frames: chans[0].length,
    durationSeconds: chans[0].length / sampleRate,
    loudness,
    perChannel,
    spectralBalance: balance,
  };
  if (chans.length >= 2) {
    result.stereo = stereoStats(chans[0], chans[1]);
    result.monoCompatibility = monoCompatibility(chans[0], chans[1]);
    result.correlation = correlation(chans[0], chans[1]);
  }
  return result;
}

export function compareSpectra(a, b, sampleRate, fftSize = 8192) {
  const specA = averageSpectrum(a, sampleRate, fftSize).magnitude;
  const specB = averageSpectrum(b, sampleRate, fftSize).magnitude;
  const bands = spectralBalance(a, sampleRate, fftSize).map((band) => {
    const dbA = bandEnergyDb(specA, fftSize, sampleRate, band.lowHz, band.highHz);
    const dbB = bandEnergyDb(specB, fftSize, sampleRate, band.lowHz, band.highHz);
    return { name: band.name, lowHz: band.lowHz, highHz: band.highHz, dbA, dbB, differenceDb: dbB - dbA };
  });
  return bands;
}

export function findSilenceRegions(input, sampleRate, options = {}) {
  const thresholdDb = options.thresholdDb ?? -60;
  const minDurationMs = options.minDurationMs ?? 200;
  const threshold = Math.pow(10, thresholdDb / 20);
  const minSamples = Math.round((minDurationMs / 1000) * sampleRate);
  const regions = [];
  let start = -1;
  for (let i = 0; i <= input.length; i++) {
    const silent = i < input.length && Math.abs(input[i]) <= threshold;
    if (silent && start < 0) start = i;
    if (!silent && start >= 0) {
      if (i - start >= minSamples) {
        regions.push({
          startSample: start,
          endSample: i,
          startSeconds: start / sampleRate,
          endSeconds: i / sampleRate,
          durationSeconds: (i - start) / sampleRate,
        });
      }
      start = -1;
    }
  }
  return regions;
}

export function trimSilence(channelData, sampleRate, options = {}) {
  const chans = validateChannels(channelData);
  const thresholdDb = options.thresholdDb ?? -60;
  const threshold = Math.pow(10, thresholdDb / 20);
  const frames = chans[0].length;
  let start = 0;
  let end = frames;
  while (start < frames) {
    let peak = 0;
    for (const ch of chans) peak = Math.max(peak, Math.abs(ch[start]));
    if (peak > threshold) break;
    start++;
  }
  while (end > start) {
    let peak = 0;
    for (const ch of chans) peak = Math.max(peak, Math.abs(ch[end - 1]));
    if (peak > threshold) break;
    end--;
  }
  const pad = Math.round(((options.padMs ?? 0) / 1000) * sampleRate);
  start = Math.max(0, start - pad);
  end = Math.min(frames, end + pad);
  return {
    channels: chans.map((ch) => ch.slice(start, end)),
    startSample: start,
    endSample: end,
    trimmedStartSeconds: start / sampleRate,
    trimmedEndSeconds: (frames - end) / sampleRate,
  };
}
