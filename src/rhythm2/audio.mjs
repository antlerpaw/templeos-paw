import { createChart, addNote, sortNotes, NoteType, FLICK_DIRECTIONS } from "./chart.mjs";
import { clamp, createRng, mean, median, movingAverage, normalize, maxValue } from "./util.mjs";
import { snapBeat } from "./timing.mjs";

export function sineWave(frequency, durationSeconds, sampleRate = 8000, amplitude = 0.5) {
  const length = Math.floor(durationSeconds * sampleRate);
  const signal = new Float32Array(length);
  for (let i = 0; i < length; i += 1) {
    signal[i] = amplitude * Math.sin((2 * Math.PI * frequency * i) / sampleRate);
  }
  return signal;
}
export function applyEnvelope(signal, attackSeconds, decaySeconds, sampleRate) {
  const attack = Math.max(1, Math.floor(attackSeconds * sampleRate));
  const decay = Math.max(1, Math.floor(decaySeconds * sampleRate));
  const output = new Float32Array(signal.length);
  for (let i = 0; i < signal.length; i += 1) {
    let gain = 1;
    if (i < attack) gain = i / attack;
    const remaining = signal.length - i;
    if (remaining < decay) gain *= remaining / decay;
    output[i] = signal[i] * gain;
  }
  return output;
}
export function mixInto(target, source, startSample, gain = 1) {
  for (let i = 0; i < source.length; i += 1) {
    const index = startSample + i;
    if (index < 0 || index >= target.length) continue;
    target[index] += source[i] * gain;
  }
  return target;
}
export function normalizeSignal(signal, peak = 0.95) {
  let max = 0;
  for (const sample of signal) max = Math.max(max, Math.abs(sample));
  if (max === 0) return signal;
  const gain = peak / max;
  const output = new Float32Array(signal.length);
  for (let i = 0; i < signal.length; i += 1) output[i] = signal[i] * gain;
  return output;
}
export function kickBurst(sampleRate = 8000, durationSeconds = 0.18) {
  const length = Math.floor(durationSeconds * sampleRate);
  const signal = new Float32Array(length);
  let phase = 0;
  for (let i = 0; i < length; i += 1) {
    const t = i / sampleRate;
    const frequency = 55 + 95 * Math.exp(-t * 28);
    phase += (2 * Math.PI * frequency) / sampleRate;
    signal[i] = Math.sin(phase) * Math.exp(-t * 16);
  }
  return signal;
}
export function hatBurst(sampleRate = 8000, durationSeconds = 0.06, seed = 3) {
  const rng = createRng(seed);
  const length = Math.floor(durationSeconds * sampleRate);
  const signal = new Float32Array(length);
  let previous = 0;
  for (let i = 0; i < length; i += 1) {
    const t = i / sampleRate;
    const noise = rng() * 2 - 1;
    const highPassed = noise - previous * 0.72;
    previous = noise;
    signal[i] = highPassed * Math.exp(-t * 70) * 0.55;
  }
  return signal;
}
export function pluckTone(frequency, sampleRate = 8000, durationSeconds = 0.35) {
  const length = Math.floor(durationSeconds * sampleRate);
  const signal = new Float32Array(length);
  for (let i = 0; i < length; i += 1) {
    const t = i / sampleRate;
    const fundamental = Math.sin(2 * Math.PI * frequency * t);
    const harmonic = 0.35 * Math.sin(2 * Math.PI * frequency * 2 * t);
    const shimmer = 0.12 * Math.sin(2 * Math.PI * frequency * 3 * t);
    signal[i] = (fundamental + harmonic + shimmer) * Math.exp(-t * 7) * 0.6;
  }
  return signal;
}
export const CUTE_SCALE = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5];
export function generateSynthSong(options = {}) {
  const bpm = options.bpm ?? 128;
  const bars = options.bars ?? 8;
  const sampleRate = options.sampleRate ?? 8000;
  const seed = options.seed ?? 11;
  const rng = createRng(seed);
  const secondsPerBeat = 60 / bpm;
  const totalBeats = bars * 4;
  const duration = totalBeats * secondsPerBeat + 0.5;
  const signal = new Float32Array(Math.ceil(duration * sampleRate));
  const events = [];
  const kick = kickBurst(sampleRate);
  const hat = hatBurst(sampleRate, 0.06, seed);
  for (let beat = 0; beat < totalBeats; beat += 1) {
    const time = beat * secondsPerBeat;
    mixInto(signal, kick, Math.floor(time * sampleRate), 0.9);
    events.push({ time, beat, kind: "kick", strength: 1 });
    const hatTime = time + secondsPerBeat / 2;
    mixInto(signal, hat, Math.floor(hatTime * sampleRate), 0.5);
    events.push({ time: hatTime, beat: beat + 0.5, kind: "hat", strength: 0.45 });
    if (rng.chance(options.melodyDensity ?? 0.72)) {
      const noteIndex = rng.int(0, CUTE_SCALE.length - 1);
      const tone = pluckTone(CUTE_SCALE[noteIndex], sampleRate);
      mixInto(signal, tone, Math.floor(time * sampleRate), 0.75);
      events.push({ time, beat, kind: "melody", strength: 0.8, frequency: CUTE_SCALE[noteIndex] });
    }
    if (beat % 4 === 2 && rng.chance(0.65)) {
      const extraTime = time + secondsPerBeat * 0.75;
      const tone = pluckTone(CUTE_SCALE[rng.int(0, CUTE_SCALE.length - 1)], sampleRate, 0.22);
      mixInto(signal, tone, Math.floor(extraTime * sampleRate), 0.55);
      events.push({ time: extraTime, beat: beat + 0.75, kind: "melody", strength: 0.55 });
    }
  }
  return { signal: normalizeSignal(signal), sampleRate, bpm, bars, durationSeconds: duration, events };
}
export function frameSignal(signal, frameSize = 256, hopSize = 128) {
  const frames = [];
  for (let start = 0; start + frameSize <= signal.length; start += hopSize) {
    frames.push(signal.slice(start, start + frameSize));
  }
  return frames;
}
export function frameEnergy(frame) {
  let total = 0;
  for (const sample of frame) total += sample * sample;
  return total / Math.max(1, frame.length);
}
export function frameRms(frame) {
  return Math.sqrt(frameEnergy(frame));
}
export function zeroCrossingRate(frame) {
  let crossings = 0;
  for (let i = 1; i < frame.length; i += 1) {
    if ((frame[i - 1] >= 0 && frame[i] < 0) || (frame[i - 1] < 0 && frame[i] >= 0)) crossings += 1;
  }
  return crossings / Math.max(1, frame.length);
}
export function goertzelPower(frame, frequency, sampleRate) {
  const omega = (2 * Math.PI * frequency) / sampleRate;
  const coefficient = 2 * Math.cos(omega);
  let previous = 0;
  let previous2 = 0;
  for (let i = 0; i < frame.length; i += 1) {
    const windowed = frame[i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (frame.length - 1)));
    const current = windowed + coefficient * previous - previous2;
    previous2 = previous;
    previous = current;
  }
  const power = previous2 * previous2 + previous * previous - coefficient * previous * previous2;
  return Math.max(0, power) / (frame.length * frame.length);
}
export const ANALYSIS_BANDS = [60, 120, 250, 500, 1000, 2000, 4000];
export function bandEnergies(frame, sampleRate, bands = ANALYSIS_BANDS) {
  return bands.map((frequency) => goertzelPower(frame, frequency, sampleRate));
}
export function spectralFluxSeries(signal, sampleRate, options = {}) {
  const frameSize = options.frameSize ?? 256;
  const hopSize = options.hopSize ?? 128;
  const frames = frameSignal(signal, frameSize, hopSize);
  const flux = [];
  let previousBands = null;
  for (let index = 0; index < frames.length; index += 1) {
    const bands = bandEnergies(frames[index], sampleRate);
    let value = 0;
    if (previousBands) {
      for (let band = 0; band < bands.length; band += 1) {
        const increase = Math.log1p(bands[band] * 1000) - Math.log1p(previousBands[band] * 1000);
        if (increase > 0) value += increase;
      }
    }
    flux.push({ time: (index * hopSize) / sampleRate, flux: value, energy: frameEnergy(frames[index]), bands });
    previousBands = bands;
  }
  return flux;
}
export function energyFluxSeries(signal, sampleRate, options = {}) {
  const frameSize = options.frameSize ?? 256;
  const hopSize = options.hopSize ?? 128;
  const frames = frameSignal(signal, frameSize, hopSize);
  const series = [];
  let previousEnergy = 0;
  for (let index = 0; index < frames.length; index += 1) {
    const energy = frameEnergy(frames[index]);
    series.push({ time: (index * hopSize) / sampleRate, flux: Math.max(0, energy - previousEnergy), energy });
    previousEnergy = energy;
  }
  return series;
}
export function pickPeaks(series, options = {}) {
  const thresholdFactor = options.thresholdFactor ?? 1.6;
  const minDistanceSeconds = options.minDistanceSeconds ?? 0.11;
  const values = series.map((point) => point.flux);
  const smoothed = movingAverage(values, 3);
  const peaks = [];
  let lastPeakTime = -Infinity;
  for (let i = 1; i < series.length - 1; i += 1) {
    const localWindow = values.slice(Math.max(0, i - 12), Math.min(values.length, i + 13));
    const localMean = mean(localWindow);
    const threshold = Math.max(localMean * thresholdFactor, options.minFlux ?? 0.0005);
    const isPeak = smoothed[i] >= smoothed[i - 1] && smoothed[i] >= smoothed[i + 1];
    if (!isPeak) continue;
    if (values[i] < threshold) continue;
    if (series[i].time - lastPeakTime < minDistanceSeconds) continue;
    peaks.push({ time: series[i].time, strength: values[i], energy: series[i].energy, bands: series[i].bands ?? null });
    lastPeakTime = series[i].time;
  }
  return peaks;
}
export function detectOnsets(signal, sampleRate, options = {}) {
  const method = options.method ?? "spectral";
  const series = method === "energy" ? energyFluxSeries(signal, sampleRate, options) : spectralFluxSeries(signal, sampleRate, options);
  const peaks = pickPeaks(series, options);
  const maxStrength = maxValue(peaks.map((peak) => peak.strength)) || 1;
  return peaks.map((peak) => ({
    time: peak.time,
    strength: peak.strength / maxStrength,
    rawStrength: peak.strength,
    energy: peak.energy,
    dominantBand: peak.bands ? ANALYSIS_BANDS[peak.bands.indexOf(maxValue(peak.bands))] : null,
  }));
}
export function estimateBpmFromOnsets(onsets, options = {}) {
  if (onsets.length < 3) return { bpm: options.fallbackBpm ?? 120, confidence: 0, intervals: [] };
  const intervals = [];
  for (let i = 1; i < onsets.length; i += 1) intervals.push(onsets[i].time - onsets[i - 1].time);
  const candidates = [];
  for (let bpm = 60; bpm <= 200; bpm += 1) {
    const beatSeconds = 60 / bpm;
    let score = 0;
    for (const interval of intervals) {
      for (const multiple of [0.5, 1, 2]) {
        const expected = beatSeconds * multiple;
        const error = Math.abs(interval - expected);
        if (error < 0.045) score += 1 - error / 0.045;
      }
    }
    candidates.push({ bpm, score });
  }
  candidates.sort((a, b) => b.score - a.score);
  const best = candidates[0];
  const confidence = clamp(best.score / Math.max(1, intervals.length), 0, 1);
  return { bpm: best.bpm, confidence, intervals, medianInterval: median(intervals) };
}
export function quantizeOnsets(onsets, bpm, offsetSeconds = 0, subdivision = 2) {
  const secondsPerBeat = 60 / bpm;
  return onsets.map((onset) => {
    const rawBeat = (onset.time - offsetSeconds) / secondsPerBeat;
    const beat = snapBeat(rawBeat, subdivision);
    return { ...onset, beat, quantizedTime: offsetSeconds + beat * secondsPerBeat, quantizationError: onset.time - (offsetSeconds + beat * secondsPerBeat) };
  });
}
export function laneForOnset(onset, lanes, previousLane, rng) {
  if (onset.dominantBand && onset.dominantBand <= 120) return rng.chance(0.7) ? 0 : lanes - 1;
  if (onset.dominantBand && onset.dominantBand >= 2000) return Math.floor(lanes / 2);
  let lane = clamp(previousLane + rng.int(-2, 2), 0, lanes - 1);
  if (lane === previousLane && rng.chance(0.6)) lane = clamp(lane + rng.sign(), 0, lanes - 1);
  return lane;
}
export function generateChartFromOnsets(onsets, options = {}) {
  const lanes = options.lanes ?? 4;
  const bpm = options.bpm ?? 128;
  const rng = createRng(options.seed ?? 99);
  const chart = createChart({
    id: options.id ?? "audio-cloud-chart",
    title: options.title ?? "Chmurka z dzwieku",
    artist: options.artist ?? "Pani Popoludnie",
    lanes,
    bpm,
    difficultyName: options.difficultyName ?? "normal",
  });
  const quantized = quantizeOnsets(onsets, bpm, options.offsetSeconds ?? 0, options.subdivision ?? 2);
  const occupied = new Set();
  let previousLane = Math.floor(lanes / 2);
  let previousBeat = -Infinity;
  for (const onset of quantized) {
    if (onset.beat < 0) continue;
    if (onset.strength < (options.minStrength ?? 0.08)) continue;
    const lane = laneForOnset(onset, lanes, previousLane, rng);
    const key = `${onset.beat}:${lane}`;
    if (occupied.has(key)) continue;
    occupied.add(key);
    const gap = onset.beat - previousBeat;
    let type = NoteType.TAP;
    let durationBeats = 0;
    let endLane = null;
    let direction = null;
    if (onset.strength > 0.82 && gap >= 1 && rng.chance(0.3)) {
      type = NoteType.HOLD;
      durationBeats = 1;
    } else if (onset.strength > 0.65 && rng.chance(0.16)) {
      type = NoteType.FLICK;
      direction = FLICK_DIRECTIONS[rng.int(0, FLICK_DIRECTIONS.length - 1)];
    } else if (gap >= 1.5 && rng.chance(0.14)) {
      type = NoteType.SLIDE;
      durationBeats = 1;
      endLane = clamp(lane + rng.sign() * rng.int(1, 2), 0, lanes - 1);
      if (endLane === lane) endLane = (endLane + 1) % lanes;
    }
    addNote(chart, { beat: onset.beat, lane, type, durationBeats, endLane, direction });
    if (onset.strength > 0.9 && rng.chance(options.chordChance ?? 0.18)) {
      const chordLane = (lane + Math.floor(lanes / 2)) % lanes;
      const chordKey = `${onset.beat}:${chordLane}`;
      if (!occupied.has(chordKey)) {
        occupied.add(chordKey);
        addNote(chart, { beat: onset.beat, lane: chordLane, type: NoteType.TAP });
      }
    }
    previousLane = lane;
    previousBeat = onset.beat;
  }
  sortNotes(chart);
  chart.notes = chart.notes.filter((note) => {
    for (const other of chart.notes) {
      if (other === note) continue;
      const longNote = other.type === NoteType.HOLD || other.type === NoteType.SLIDE;
      if (longNote && note.beat > other.beat && note.beat < other.beat + other.durationBeats && note.lane === other.lane) return false;
    }
    return true;
  });
  return chart;
}
export function generateChartFromAudio(signal, sampleRate, options = {}) {
  const onsets = detectOnsets(signal, sampleRate, options);
  const estimate = options.bpm ? { bpm: options.bpm, confidence: 1 } : estimateBpmFromOnsets(onsets, options);
  const chart = generateChartFromOnsets(onsets, { ...options, bpm: estimate.bpm });
  return { chart, onsets, bpmEstimate: estimate };
}
export function analyzeSignal(signal, sampleRate) {
  const frames = frameSignal(signal, 256, 128);
  const energies = frames.map(frameEnergy);
  const crossings = frames.map(zeroCrossingRate);
  let peak = 0;
  for (const sample of signal) peak = Math.max(peak, Math.abs(sample));
  return {
    durationSeconds: signal.length / sampleRate,
    peak,
    rms: Math.sqrt(mean(energies)),
    meanEnergy: mean(energies),
    maxEnergy: maxValue(energies),
    meanZeroCrossingRate: mean(crossings),
    normalizedEnergy: normalize(energies),
    frameCount: frames.length,
  };
}
export function onsetAccuracy(detected, expectedTimes, toleranceSeconds = 0.07) {
  const matchedExpected = new Set();
  let truePositives = 0;
  for (const onset of detected) {
    let bestIndex = -1;
    let bestError = Infinity;
    for (let i = 0; i < expectedTimes.length; i += 1) {
      if (matchedExpected.has(i)) continue;
      const error = Math.abs(onset.time - expectedTimes[i]);
      if (error < bestError) {
        bestError = error;
        bestIndex = i;
      }
    }
    if (bestIndex >= 0 && bestError <= toleranceSeconds) {
      truePositives += 1;
      matchedExpected.add(bestIndex);
    }
  }
  const precision = detected.length ? truePositives / detected.length : 0;
  const recall = expectedTimes.length ? truePositives / expectedTimes.length : 0;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  return { truePositives, precision, recall, f1 };
}
