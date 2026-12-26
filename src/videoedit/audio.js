import { clamp, clamp01, lerp } from './time.js';
export function dbToGain(db) {
  if (db === -Infinity) return 0;
  return 10 ** (db / 20);
}
export function gainToDb(gain) {
  if (!(gain > 0)) return -Infinity;
  return 20 * Math.log10(gain);
}
export function clampDb(db, min = -60, max = 12) {
  return clamp(db, min, max);
}
export function sumDb(levelsDb) {
  const power = levelsDb.reduce((sum, db) => sum + dbToGain(db) ** 2, 0);
  return gainToDb(Math.sqrt(power));
}
export function panLaw(pan, law = 'equalPower') {
  const p = clamp(pan, -1, 1);
  if (law === 'linear') {
    return { left: p <= 0 ? 1 : 1 - p, right: p >= 0 ? 1 : 1 + p };
  }
  if (law === 'constantPower3dB' || law === 'equalPower') {
    const angle = ((p + 1) * Math.PI) / 4;
    return { left: Math.cos(angle), right: Math.sin(angle) };
  }
  if (law === 'equalGain') {
    return { left: (1 - p) / 2, right: (1 + p) / 2 };
  }
  throw new RangeError(`unknown pan law: ${law}`);
}
export function fadeGain(localTime, duration, fadeIn = 0, fadeOut = 0, curve = 'equalPower') {
  let gain = 1;
  const shape = (t) => {
    if (curve === 'linear') return clamp01(t);
    if (curve === 'exponential') return clamp01(t) ** 2;
    if (curve === 'sCurve') return clamp01(t) ** 2 * (3 - 2 * clamp01(t));
    return Math.sin(clamp01(t) * Math.PI * 0.5);
  };
  if (fadeIn > 0 && localTime < fadeIn) gain *= shape(localTime / fadeIn);
  const remaining = duration - localTime;
  if (fadeOut > 0 && remaining < fadeOut) gain *= shape(remaining / fadeOut);
  if (localTime < 0 || localTime > duration) return 0;
  return gain;
}
export function crossfadeGains(progress, curve = 'equalPower') {
  const t = clamp01(progress);
  if (curve === 'linear') return { outgoing: 1 - t, incoming: t };
  if (curve === 'sCurve') {
    const s = t * t * (3 - 2 * t);
    return { outgoing: 1 - s, incoming: s };
  }
  return { outgoing: Math.cos(t * Math.PI * 0.5), incoming: Math.sin(t * Math.PI * 0.5) };
}
export function compressorGainReductionDb(levelDb, options = {}) {
  const threshold = options.thresholdDb ?? -18;
  const ratio = options.ratio ?? 4;
  const knee = options.kneeDb ?? 6;
  if (!(ratio >= 1)) throw new RangeError('ratio must be at least 1');
  const over = levelDb - threshold;
  if (over <= -knee / 2) return 0;
  if (over >= knee / 2) return over * (1 / ratio - 1);
  const x = over + knee / 2;
  return ((1 / ratio - 1) * x * x) / (2 * knee);
}
export function limiterGainDb(levelDb, ceilingDb = -1) {
  return Math.min(0, ceilingDb - levelDb);
}
export function softClip(sample, drive = 1) {
  return Math.tanh(sample * drive) / Math.tanh(drive);
}
export function gateGainDb(levelDb, thresholdDb = -45, rangeDb = -60) {
  if (levelDb >= thresholdDb) return 0;
  const below = thresholdDb - levelDb;
  return Math.max(rangeDb, -below * 2);
}
export class DuckingProcessor {
  constructor(options = {}) {
    this.thresholdDb = options.thresholdDb ?? -28;
    this.amountDb = options.amountDb ?? -12;
    this.ratio = options.ratio ?? 4;
    this.attackSeconds = options.attackSeconds ?? 0.08;
    this.releaseSeconds = options.releaseSeconds ?? 0.35;
    this.holdSeconds = options.holdSeconds ?? 0.15;
    this.currentDb = 0;
    this.holdRemaining = 0;
  }
  targetDb(sidechainDb) {
    if (sidechainDb <= this.thresholdDb) return 0;
    const over = sidechainDb - this.thresholdDb;
    return Math.max(this.amountDb, -over * (1 - 1 / this.ratio) * 2);
  }
  process(sidechainDb, dt) {
    if (!(dt > 0)) throw new RangeError('dt must be positive');
    const target = this.targetDb(sidechainDb);
    if (target < this.currentDb) {
      const coeff = 1 - Math.exp(-dt / this.attackSeconds);
      this.currentDb += (target - this.currentDb) * coeff;
      this.holdRemaining = this.holdSeconds;
    } else if (this.holdRemaining > 0) {
      this.holdRemaining -= dt;
    } else {
      const coeff = 1 - Math.exp(-dt / this.releaseSeconds);
      this.currentDb += (target - this.currentDb) * coeff;
    }
    if (Math.abs(this.currentDb) < 0.01 && target === 0) this.currentDb = 0;
    return this.currentDb;
  }
  reset() {
    this.currentDb = 0;
    this.holdRemaining = 0;
  }
}
export function duckingEnvelope(dialogueSegments, range, options = {}) {
  const processor = new DuckingProcessor(options);
  const step = options.step ?? 0.05;
  const levelDb = options.dialogueLevelDb ?? -16;
  const points = [];
  for (let time = range.start; time <= range.start + range.duration + 1e-9; time += step) {
    const speaking = dialogueSegments.some(
      (segment) => time >= segment.start && time < segment.start + segment.duration,
    );
    const gainDb = processor.process(speaking ? levelDb : -80, step);
    points.push({ time: Math.round(time * 1000) / 1000, gainDb: Math.round(gainDb * 100) / 100 });
  }
  return points;
}
export function simplifyEnvelope(points, toleranceDb = 0.25) {
  if (points.length <= 2) return [...points];
  const out = [points[0]];
  for (let i = 1; i < points.length - 1; i += 1) {
    const prev = out[out.length - 1];
    const next = points[i + 1];
    const expected = lerp(prev.gainDb, next.gainDb, 0.5);
    if (Math.abs(points[i].gainDb - expected) > toleranceDb) out.push(points[i]);
  }
  out.push(points[points.length - 1]);
  return out;
}
export function envelopeGainAt(points, time) {
  if (!points.length) return 0;
  if (time <= points[0].time) return points[0].gainDb;
  const last = points[points.length - 1];
  if (time >= last.time) return last.gainDb;
  for (let i = 1; i < points.length; i += 1) {
    if (time <= points[i].time) {
      const prev = points[i - 1];
      const t = (time - prev.time) / (points[i].time - prev.time);
      return lerp(prev.gainDb, points[i].gainDb, t);
    }
  }
  return last.gainDb;
}
export class AudioMixer {
  constructor() {
    this.channels = new Map();
    this.masterDb = 0;
    this.masterMuted = false;
  }
  setChannel(trackId, config = {}) {
    const existing = this.channels.get(trackId) ?? {
      volumeDb: 0, pan: 0, muted: false, solo: false, duckDb: 0,
    };
    const merged = { ...existing, ...config };
    merged.pan = clamp(merged.pan, -1, 1);
    this.channels.set(trackId, merged);
    return merged;
  }
  removeChannel(trackId) {
    return this.channels.delete(trackId);
  }
  anySolo() {
    return [...this.channels.values()].some((channel) => channel.solo);
  }
  isAudible(trackId) {
    const channel = this.channels.get(trackId);
    if (!channel || this.masterMuted) return false;
    if (channel.muted) return false;
    if (this.anySolo() && !channel.solo) return false;
    return true;
  }
  effectiveGain(trackId, clipDb = 0, clipPan = 0) {
    const channel = this.channels.get(trackId) ?? { volumeDb: 0, pan: 0, duckDb: 0 };
    if (!this.isAudible(trackId) && this.channels.has(trackId)) {
      return { gain: 0, gainDb: -Infinity, left: 0, right: 0, audible: false };
    }
    const gainDb = this.masterDb + channel.volumeDb + clipDb + (channel.duckDb ?? 0);
    const gain = dbToGain(gainDb);
    const pan = clamp(channel.pan + clipPan, -1, 1);
    const { left, right } = panLaw(pan);
    return { gain, gainDb, left: gain * left, right: gain * right, pan, audible: true };
  }
  syncFromTimeline(timeline) {
    for (const track of timeline.tracks) {
      if (track.kind !== 'audio' && track.kind !== 'video') continue;
      this.setChannel(track.id, {
        volumeDb: track.volumeDb,
        pan: track.pan,
        muted: track.muted,
        solo: track.solo,
      });
    }
    return this;
  }
}
export function peakLevel(samples) {
  let peak = 0;
  for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
  return peak;
}
export function rmsLevel(samples) {
  if (!samples.length) return 0;
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  return Math.sqrt(sum / samples.length);
}
export function peakDb(samples) {
  return gainToDb(peakLevel(samples));
}
export function rmsDb(samples) {
  return gainToDb(rmsLevel(samples));
}
export function crestFactorDb(samples) {
  return peakDb(samples) - rmsDb(samples);
}
export function analyzePeaks(samples, buckets = 100) {
  if (!Number.isInteger(buckets) || buckets < 1) throw new RangeError('buckets must be a positive integer');
  const out = [];
  const perBucket = samples.length / buckets;
  for (let i = 0; i < buckets; i += 1) {
    const start = Math.floor(i * perBucket);
    const end = Math.max(start + 1, Math.floor((i + 1) * perBucket));
    let min = 0;
    let max = 0;
    let sumSquares = 0;
    let count = 0;
    for (let j = start; j < Math.min(end, samples.length); j += 1) {
      min = Math.min(min, samples[j]);
      max = Math.max(max, samples[j]);
      sumSquares += samples[j] * samples[j];
      count += 1;
    }
    out.push({ min, max, rms: count ? Math.sqrt(sumSquares / count) : 0 });
  }
  return out;
}
export function normalizeGainDb(samples, targetPeakDb = -1) {
  const current = peakDb(samples);
  if (!Number.isFinite(current)) return 0;
  return targetPeakDb - current;
}
export function applyGain(samples, gainDb) {
  const gain = dbToGain(gainDb);
  return Float32Array.from(samples, (sample) => clamp(sample * gain, -1, 1));
}
export function mixBuffers(buffers) {
  const length = buffers.reduce((max, item) => Math.max(max, item.samples.length), 0);
  const left = new Float32Array(length);
  const right = new Float32Array(length);
  for (const item of buffers) {
    const gain = dbToGain(item.gainDb ?? 0);
    const { left: panLeft, right: panRight } = panLaw(item.pan ?? 0);
    const offset = item.offsetSamples ?? 0;
    for (let i = 0; i < item.samples.length; i += 1) {
      const index = i + offset;
      if (index < 0 || index >= length) continue;
      left[index] += item.samples[i] * gain * panLeft;
      right[index] += item.samples[i] * gain * panRight;
    }
  }
  return { left, right, length };
}
export function downmixToMono(left, right) {
  const out = new Float32Array(Math.min(left.length, right.length));
  for (let i = 0; i < out.length; i += 1) out[i] = (left[i] + right[i]) / 2;
  return out;
}
export function integratedLoudnessDb(samples) {
  const gated = [];
  const block = Math.max(1, Math.floor(samples.length / 50));
  for (let start = 0; start < samples.length; start += block) {
    const slice = samples.slice(start, start + block);
    const level = rmsDb(slice);
    if (level > -70) gated.push(...slice);
  }
  if (!gated.length) return -Infinity;
  return rmsDb(gated) - 0.691;
}
export function loudnessGainDb(samples, targetDb = -14) {
  const current = integratedLoudnessDb(samples);
  if (!Number.isFinite(current)) return 0;
  return targetDb - current;
}
export function detectSilence(samples, sampleRate, options = {}) {
  const threshold = dbToGain(options.thresholdDb ?? -45);
  const minSamples = Math.floor((options.minDuration ?? 0.4) * sampleRate);
  const segments = [];
  let start = null;
  for (let i = 0; i < samples.length; i += 1) {
    const silent = Math.abs(samples[i]) <= threshold;
    if (silent && start === null) start = i;
    if ((!silent || i === samples.length - 1) && start !== null) {
      const end = silent && i === samples.length - 1 ? i + 1 : i;
      if (end - start >= minSamples) {
        segments.push({
          start: start / sampleRate,
          duration: (end - start) / sampleRate,
          end: end / sampleRate,
        });
      }
      start = null;
    }
  }
  return segments;
}
export function speechSegments(samples, sampleRate, options = {}) {
  const silences = detectSilence(samples, sampleRate, options);
  const total = samples.length / sampleRate;
  const segments = [];
  let cursor = 0;
  for (const silence of silences) {
    if (silence.start > cursor) {
      segments.push({ start: cursor, duration: silence.start - cursor, end: silence.start });
    }
    cursor = Math.max(cursor, silence.end);
  }
  if (cursor < total) segments.push({ start: cursor, duration: total - cursor, end: total });
  const padding = options.padding ?? 0;
  return segments.map((segment) => ({
    start: Math.max(0, segment.start - padding),
    duration: segment.duration + padding * 2,
    end: segment.end + padding,
  }));
}
export function trimSilencePlan(samples, sampleRate, options = {}) {
  const speech = speechSegments(samples, sampleRate, options);
  if (!speech.length) return { keepStart: 0, keepEnd: 0, removedHead: 0, removedTail: samples.length / sampleRate };
  const total = samples.length / sampleRate;
  const keepStart = speech[0].start;
  const keepEnd = Math.min(total, speech[speech.length - 1].end);
  return { keepStart, keepEnd, removedHead: keepStart, removedTail: total - keepEnd };
}
export function eqBandGainDb(frequency, bands) {
  let total = 0;
  for (const band of bands) {
    const octaves = Math.log2(frequency / band.frequency);
    const width = band.q ? 1 / band.q : 1;
    const influence = Math.exp(-(octaves * octaves) / (2 * width * width));
    total += band.gainDb * influence;
  }
  return total;
}
export function biquadCoefficients(type, frequency, sampleRate, q = 0.707, gainDb = 0) {
  const omega = (2 * Math.PI * frequency) / sampleRate;
  const alpha = Math.sin(omega) / (2 * q);
  const cos = Math.cos(omega);
  const a = dbToGain(gainDb / 2);
  let b0;
  let b1;
  let b2;
  let a0;
  let a1;
  let a2;
  if (type === 'lowpass') {
    b0 = (1 - cos) / 2; b1 = 1 - cos; b2 = (1 - cos) / 2;
    a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
  } else if (type === 'highpass') {
    b0 = (1 + cos) / 2; b1 = -(1 + cos); b2 = (1 + cos) / 2;
    a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
  } else if (type === 'peaking') {
    b0 = 1 + alpha * a; b1 = -2 * cos; b2 = 1 - alpha * a;
    a0 = 1 + alpha / a; a1 = -2 * cos; a2 = 1 - alpha / a;
  } else if (type === 'notch') {
    b0 = 1; b1 = -2 * cos; b2 = 1;
    a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
  } else {
    throw new RangeError(`unknown biquad type: ${type}`);
  }
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}
export function applyBiquad(samples, coeffs) {
  const out = new Float32Array(samples.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const x0 = samples[i];
    const y0 = coeffs.b0 * x0 + coeffs.b1 * x1 + coeffs.b2 * x2 - coeffs.a1 * y1 - coeffs.a2 * y2;
    out[i] = y0;
    x2 = x1; x1 = x0; y2 = y1; y1 = y0;
  }
  return out;
}
export function generateTone(frequency, duration, sampleRate = 48000, amplitude = 0.5) {
  const count = Math.floor(duration * sampleRate);
  const out = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    out[i] = amplitude * Math.sin((2 * Math.PI * frequency * i) / sampleRate);
  }
  return out;
}
export function resampleLinear(samples, fromRate, toRate) {
  if (!(fromRate > 0) || !(toRate > 0)) throw new RangeError('sample rates must be positive');
  const ratio = toRate / fromRate;
  const outLength = Math.floor(samples.length * ratio);
  const out = new Float32Array(outLength);
  for (let i = 0; i < outLength; i += 1) {
    const position = i / ratio;
    const index = Math.floor(position);
    const fraction = position - index;
    const a = samples[index] ?? 0;
    const b = samples[index + 1] ?? a;
    out[i] = lerp(a, b, fraction);
  }
  return out;
}
