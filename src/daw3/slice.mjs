import { clamp, clamp01, nearestZeroCrossing, rms, peak } from "./util.mjs";
import { Biquad } from "./dsp.mjs";
import { SampleZone } from "./zones.mjs";
export function energyEnvelope(buffer, hopSize = 256, windowSize = 512) {
  const frames = Math.max(0, Math.floor((buffer.length - windowSize) / hopSize) + 1);
  const out = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    const start = f * hopSize;
    let sum = 0;
    for (let i = 0; i < windowSize; i++) {
      const v = buffer[start + i] ?? 0;
      sum += v * v;
    }
    out[f] = Math.sqrt(sum / windowSize);
  }
  return out;
}
export function spectralFluxEnvelope(buffer, sampleRate, hopSize = 256) {
  const windowSize = 1024;
  const frames = Math.max(0, Math.floor((buffer.length - windowSize) / hopSize) + 1);
  const out = new Float32Array(frames);
  const bands = [
    { filter: new Biquad(sampleRate).set("bandpass", 120, 1.2), prev: 0 },
    { filter: new Biquad(sampleRate).set("bandpass", 500, 1.2), prev: 0 },
    { filter: new Biquad(sampleRate).set("bandpass", 2000, 1.2), prev: 0 },
    { filter: new Biquad(sampleRate).set("bandpass", 7000, 1.2), prev: 0 },
  ];
  const filtered = bands.map(() => new Float32Array(buffer.length));
  bands.forEach((band, bi) => {
    for (let i = 0; i < buffer.length; i++) filtered[bi][i] = band.filter.process(buffer[i]);
  });
  for (let f = 0; f < frames; f++) {
    const start = f * hopSize;
    let flux = 0;
    bands.forEach((band, bi) => {
      let sum = 0;
      for (let i = 0; i < windowSize; i += 4) {
        const v = filtered[bi][start + i] ?? 0;
        sum += v * v;
      }
      const energy = Math.sqrt(sum / (windowSize / 4));
      const diff = energy - band.prev;
      if (diff > 0) flux += diff;
      band.prev = energy;
    });
    out[f] = flux;
  }
  return out;
}
export function highFrequencyContent(buffer, hopSize = 256, windowSize = 512) {
  const frames = Math.max(0, Math.floor((buffer.length - windowSize) / hopSize) + 1);
  const out = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    const start = f * hopSize;
    let sum = 0;
    for (let i = 1; i < windowSize; i++) {
      const diff = (buffer[start + i] ?? 0) - (buffer[start + i - 1] ?? 0);
      sum += diff * diff;
    }
    out[f] = Math.sqrt(sum / windowSize);
  }
  return out;
}
export function detectTransients(buffer, sampleRate, opts = {}) {
  const hopSize = opts.hopSize ?? 256;
  const sensitivity = opts.sensitivity ?? 0.5;
  const minDistanceMs = opts.minDistanceMs ?? 60;
  const minDistanceFrames = Math.max(1, Math.round((minDistanceMs / 1000) * sampleRate / hopSize));
  const method = opts.method ?? "combined";
  let envelope;
  if (method === "energy") envelope = energyEnvelope(buffer, hopSize);
  else if (method === "flux") envelope = spectralFluxEnvelope(buffer, sampleRate, hopSize);
  else if (method === "hfc") envelope = highFrequencyContent(buffer, hopSize);
  else {
    const energy = energyEnvelope(buffer, hopSize);
    const flux = spectralFluxEnvelope(buffer, sampleRate, hopSize);
    const len = Math.min(energy.length, flux.length);
    envelope = new Float32Array(len);
    const energyPeak = Math.max(1e-9, peak(energy));
    const fluxPeak = Math.max(1e-9, peak(flux));
    for (let i = 0; i < len; i++) {
      const energyRise = i > 0 ? Math.max(0, energy[i] - energy[i - 1]) / energyPeak : energy[i] / energyPeak;
      envelope[i] = energyRise * 1.4 + (flux[i] / fluxPeak) * 0.8;
    }
  }
  const mean = envelope.length ? envelope.reduce((a, b) => a + b, 0) / envelope.length : 0;
  let variance = 0;
  for (const v of envelope) variance += (v - mean) * (v - mean);
  const std = envelope.length ? Math.sqrt(variance / envelope.length) : 0;
  const threshold = mean + std * (2.2 - sensitivity * 1.8) + (opts.thresholdFloor ?? 0.01);
  const candidates = [];
  const medianWindow = opts.medianWindow ?? 9;
  for (let i = 1; i < envelope.length - 1; i++) {
    if (envelope[i] < threshold) continue;
    if (envelope[i] < envelope[i - 1] || envelope[i] < envelope[i + 1]) continue;
    const lo = Math.max(0, i - medianWindow);
    const hi = Math.min(envelope.length, i + medianWindow);
    const windowValues = Array.from(envelope.slice(lo, hi)).sort((a, b) => a - b);
    const median = windowValues[Math.floor(windowValues.length / 2)];
    if (envelope[i] < median * (1.5 + (1 - sensitivity)) + threshold * 0.4) continue;
    candidates.push({ frame: i, strength: envelope[i], sample: i * hopSize });
  }
  candidates.sort((a, b) => b.strength - a.strength);
  const accepted = [];
  for (const cand of candidates) {
    if (accepted.every((a) => Math.abs(a.frame - cand.frame) >= minDistanceFrames)) accepted.push(cand);
    if (opts.maxSlices && accepted.length >= opts.maxSlices) break;
  }
  accepted.sort((a, b) => a.sample - b.sample);
  const result = [];
  const includeStart = opts.includeStart ?? true;
  if (includeStart && (!accepted.length || accepted[0].sample > hopSize * 2)) {
    if (rms(buffer, 0, Math.min(buffer.length, hopSize * 4)) > 0.001) {
      result.push({ sample: 0, strength: envelope[0] ?? 0, timeSeconds: 0 });
    }
  }
  for (const cand of accepted) {
    let sample = refineOnset(buffer, cand.sample, hopSize * 2);
    if (opts.snapZeroCrossing !== false) sample = nearestZeroCrossing(buffer, sample, 256);
    if (result.length && sample - result[result.length - 1].sample < (minDistanceMs / 1000) * sampleRate * 0.5) continue;
    result.push({ sample, strength: cand.strength, timeSeconds: sample / sampleRate });
  }
  return result;
}
export function refineOnset(buffer, approxSample, searchRadius = 512) {
  const lo = Math.max(0, approxSample - searchRadius);
  const hi = Math.min(buffer.length - 64, approxSample + searchRadius);
  let best = approxSample;
  let bestRise = -Infinity;
  const window = 64;
  for (let i = lo; i < hi; i += 8) {
    const before = rms(buffer, Math.max(0, i - window), i);
    const after = rms(buffer, i, i + window);
    const rise = after - before * 1.5;
    if (rise > bestRise) {
      bestRise = rise;
      best = i;
    }
  }
  return best;
}
export function chopBuffer(buffer, sampleRate, opts = {}) {
  let points;
  if (opts.mode === "equal") {
    const count = opts.count ?? 16;
    points = [];
    for (let i = 0; i < count; i++) points.push({ sample: Math.floor((i * buffer.length) / count), strength: 1 });
  } else if (opts.mode === "grid") {
    const bpm = opts.bpm ?? 120;
    const beatsPerSlice = opts.beatsPerSlice ?? 0.25;
    const sliceSamples = Math.round((beatsPerSlice * 60 / bpm) * sampleRate);
    points = [];
    for (let s = 0; s < buffer.length; s += sliceSamples) points.push({ sample: s, strength: 1 });
  } else if (opts.points) {
    points = opts.points.map((sample) => ({ sample, strength: 1 }));
  } else {
    points = detectTransients(buffer, sampleRate, opts);
  }
  if (!points.length || points[0].sample !== 0) points.unshift({ sample: 0, strength: 1 });
  const slices = [];
  for (let i = 0; i < points.length; i++) {
    const start = points[i].sample;
    const end = i + 1 < points.length ? points[i + 1].sample : buffer.length;
    if (end - start < (opts.minSliceSamples ?? 128)) continue;
    const data = buffer.slice(start, end);
    slices.push({
      index: slices.length,
      start,
      end,
      length: end - start,
      startSeconds: start / sampleRate,
      durationSeconds: (end - start) / sampleRate,
      strength: points[i].strength,
      peak: peak(data),
      rms: rms(data),
      data,
    });
  }
  return slices;
}
export function slicesToZones(slices, opts = {}) {
  const baseNote = opts.baseNote ?? 36;
  const sampleRate = opts.sampleRate ?? 48000;
  return slices.map((slice, i) => new SampleZone({
    name: `${opts.namePrefix ?? "slice"}-${String(i + 1).padStart(2, "0")}`,
    channels: [slice.data],
    sampleRate,
    rootNote: baseNote + i,
    keyLow: baseNote + i,
    keyHigh: baseNote + i,
    velLow: 1,
    velHigh: 127,
    oneShot: opts.oneShot ?? true,
    gainDb: opts.normalize && slice.peak > 0 ? clamp(-20 * Math.log10(slice.peak) - 1, -12, 18) : 0,
    loopMode: opts.loopMode ?? "off",
  }));
}
export function quantizeSlices(slices, sampleRate, bpm, divisionBeats = 0.25) {
  const gridSamples = (divisionBeats * 60 / bpm) * sampleRate;
  return slices.map((slice) => {
    const quantizedStart = Math.round(slice.start / gridSamples) * gridSamples;
    return { ...slice, quantizedStart, offsetSamples: slice.start - quantizedStart, offsetMs: ((slice.start - quantizedStart) / sampleRate) * 1000 };
  });
}
export function estimateTempoFromTransients(transients, sampleRate, minBpm = 60, maxBpm = 200) {
  if (transients.length < 3) return { bpm: 0, confidence: 0 };
  const intervals = [];
  for (let i = 1; i < transients.length; i++) {
    intervals.push((transients[i].sample - transients[i - 1].sample) / sampleRate);
  }
  let best = { bpm: 0, confidence: 0 };
  for (let bpm = minBpm; bpm <= maxBpm; bpm += 0.5) {
    const beat = 60 / bpm;
    let score = 0;
    for (const interval of intervals) {
      const ratio = interval / beat;
      const nearest = Math.max(0.25, Math.round(ratio * 4) / 4);
      const error = Math.abs(ratio - nearest);
      score += Math.max(0, 1 - error * 6);
    }
    const confidence = score / intervals.length;
    if (confidence > best.confidence) best = { bpm, confidence };
  }
  return best;
}
export function slicePlaybackOrder(slices, pattern = "forward", rng = null) {
  const indices = slices.map((_, i) => i);
  if (pattern === "forward") return indices;
  if (pattern === "reverse") return indices.reverse();
  if (pattern === "shuffle") {
    const rand = rng ?? Math.random;
    for (let i = indices.length - 1; i > 0; i--) {
      const j = Math.floor((typeof rand === "function" ? rand() : rand.next()) * (i + 1));
      [indices[i], indices[j]] = [indices[j], indices[i]];
    }
    return indices;
  }
  if (pattern === "everyOther") {
    return indices.filter((i) => i % 2 === 0).concat(indices.filter((i) => i % 2 === 1));
  }
  throw new Error(`unknown slice pattern: ${pattern}`);
}
export function renderSliceSequence(slices, order, sampleRate, opts = {}) {
  const gapSamples = Math.round((opts.gapSeconds ?? 0) * sampleRate);
  let total = 0;
  for (const idx of order) total += slices[idx].length + gapSamples;
  const left = new Float32Array(total);
  const right = new Float32Array(total);
  let pos = 0;
  const gain = opts.gain ?? 1;
  for (const idx of order) {
    const data = slices[idx].data;
    for (let i = 0; i < data.length; i++) {
      left[pos + i] += data[i] * gain;
      right[pos + i] += data[i] * gain;
    }
    pos += data.length + gapSamples;
  }
  return { left, right, sampleRate };
}
export function analyzeSlice(slice, sampleRate) {
  const data = slice.data;
  let zeroCrossRate = 0;
  for (let i = 1; i < data.length; i++) if ((data[i - 1] < 0) !== (data[i] < 0)) zeroCrossRate++;
  zeroCrossRate /= Math.max(1, data.length);
  const crest = slice.peak / Math.max(1e-9, slice.rms);
  let attackSamples = 0;
  for (let i = 0; i < data.length; i++) {
    if (Math.abs(data[i]) >= slice.peak * 0.9) {
      attackSamples = i;
      break;
    }
  }
  return {
    peak: slice.peak,
    rms: slice.rms,
    crestFactor: crest,
    zeroCrossingRate: zeroCrossRate,
    attackMs: (attackSamples / sampleRate) * 1000,
    brightness: clamp01(zeroCrossRate * 8),
    isPercussive: crest > 3 && attackSamples < sampleRate * 0.01,
  };
}
