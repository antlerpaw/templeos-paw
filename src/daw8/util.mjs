export const TAU = Math.PI * 2;
export function clamp(value, min, max) {
  if (Number.isNaN(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}
export function clamp01(value) {
  return clamp(value, 0, 1);
}
export function lerp(a, b, t) {
  return a + (b - a) * t;
}
export function invLerp(a, b, value) {
  if (b === a) return 0;
  return (value - a) / (b - a);
}
export function smoothstep(edge0, edge1, value) {
  const t = clamp01(invLerp(edge0, edge1, value));
  return t * t * (3 - 2 * t);
}
export function smootherstep(edge0, edge1, value) {
  const t = clamp01(invLerp(edge0, edge1, value));
  return t * t * t * (t * (t * 6 - 15) + 10);
}
export function dbToGain(db) {
  return Math.pow(10, db / 20);
}
export function gainToDb(gain) {
  if (gain <= 0) return -Infinity;
  return 20 * Math.log10(gain);
}
export function midiToFreq(midi, a4 = 440) {
  return a4 * Math.pow(2, (midi - 69) / 12);
}
export function freqToMidi(freq, a4 = 440) {
  if (freq <= 0) return -Infinity;
  return 69 + 12 * Math.log2(freq / a4);
}
export function centsToRatio(cents) {
  return Math.pow(2, cents / 1200);
}
export function ratioToCents(ratio) {
  if (ratio <= 0) return -Infinity;
  return 1200 * Math.log2(ratio);
}
export function detuneFreq(freq, cents) {
  return freq * centsToRatio(cents);
}
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const NOTE_OFFSETS = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11, H: 11 };
export function midiToNoteName(midi) {
  const rounded = Math.round(midi);
  const name = NOTE_NAMES[((rounded % 12) + 12) % 12];
  const octave = Math.floor(rounded / 12) - 1;
  return name + octave;
}
export function noteNameToMidi(name) {
  if (typeof name === 'number') return name;
  const text = String(name).trim();
  const match = /^([A-Ha-h])(#{1,2}|b{1,2}|x)?(-?\d+)?$/.exec(text);
  if (!match) throw new Error('invalid note name: ' + name);
  let offset = NOTE_OFFSETS[match[1].toUpperCase()];
  const accidental = match[2] || '';
  if (accidental === '#') offset += 1;
  if (accidental === '##' || accidental === 'x') offset += 2;
  if (accidental === 'b') offset -= 1;
  if (accidental === 'bb') offset -= 2;
  const octave = match[3] === undefined ? 4 : parseInt(match[3], 10);
  return (octave + 1) * 12 + offset;
}
export function isNoteName(value) {
  return typeof value === 'string' && /^[A-Ha-h](#{1,2}|b{1,2}|x)?-?\d+$/.test(value.trim());
}
export function hashString(text) {
  let hash = 2166136261;
  const str = String(text);
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}
export function mulberry32(seed) {
  let state = (typeof seed === 'string' ? hashString(seed) : seed >>> 0) || 1;
  return function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export class SeededRandom {
  constructor(seed = 1) {
    this.nextFloat = mulberry32(seed);
    this.spareGaussian = null;
  }
  next() {
    return this.nextFloat();
  }
  range(min, max) {
    return min + (max - min) * this.nextFloat();
  }
  int(min, max) {
    return Math.floor(this.range(min, max + 1));
  }
  pick(items) {
    if (!items.length) return undefined;
    return items[Math.floor(this.nextFloat() * items.length)];
  }
  sign() {
    return this.nextFloat() < 0.5 ? -1 : 1;
  }
  gaussian(mean = 0, stdDev = 1) {
    if (this.spareGaussian !== null) {
      const value = this.spareGaussian;
      this.spareGaussian = null;
      return mean + stdDev * value;
    }
    let u = 0;
    let v = 0;
    let s = 0;
    do {
      u = this.nextFloat() * 2 - 1;
      v = this.nextFloat() * 2 - 1;
      s = u * u + v * v;
    } while (s >= 1 || s === 0);
    const mul = Math.sqrt((-2 * Math.log(s)) / s);
    this.spareGaussian = v * mul;
    return mean + stdDev * u * mul;
  }
  shuffle(items) {
    const copy = items.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(this.nextFloat() * (i + 1));
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    return copy;
  }
}
export function equalPowerPan(pan) {
  const clamped = clamp(pan, -1, 1);
  const angle = (clamped + 1) * Math.PI * 0.25;
  return { left: Math.cos(angle), right: Math.sin(angle) };
}
export function linearPan(pan) {
  const clamped = clamp(pan, -1, 1);
  return { left: Math.min(1, 1 - clamped), right: Math.min(1, 1 + clamped) };
}
export function onePoleCoeff(cutoffHz, sampleRate) {
  if (cutoffHz <= 0) return 0;
  if (cutoffHz >= sampleRate / 2) return 1;
  return 1 - Math.exp((-TAU * cutoffHz) / sampleRate);
}
export class OnePoleLowpass {
  constructor(cutoffHz, sampleRate) {
    this.sampleRate = sampleRate;
    this.setCutoff(cutoffHz);
    this.state = 0;
  }
  setCutoff(cutoffHz) {
    this.cutoffHz = cutoffHz;
    this.coeff = onePoleCoeff(cutoffHz, this.sampleRate);
  }
  process(input) {
    this.state += this.coeff * (input - this.state);
    return this.state;
  }
  reset() {
    this.state = 0;
  }
}
export class OnePoleHighpass {
  constructor(cutoffHz, sampleRate) {
    this.lowpass = new OnePoleLowpass(cutoffHz, sampleRate);
  }
  process(input) {
    return input - this.lowpass.process(input);
  }
  reset() {
    this.lowpass.reset();
  }
}
export function createBuffer(sampleRate, channelCount, durationSeconds) {
  const length = Math.max(0, Math.round(sampleRate * durationSeconds));
  const channels = [];
  for (let i = 0; i < channelCount; i++) channels.push(new Float32Array(length));
  return { sampleRate, channels };
}
export function bufferFromChannels(sampleRate, channels) {
  return { sampleRate, channels };
}
export function bufferLength(buffer) {
  return buffer.channels.length ? buffer.channels[0].length : 0;
}
export function bufferDuration(buffer) {
  return bufferLength(buffer) / buffer.sampleRate;
}
export function cloneBuffer(buffer) {
  return { sampleRate: buffer.sampleRate, channels: buffer.channels.map((c) => new Float32Array(c)) };
}
export function peakOf(signal) {
  let peak = 0;
  for (let i = 0; i < signal.length; i++) {
    const abs = Math.abs(signal[i]);
    if (abs > peak) peak = abs;
  }
  return peak;
}
export function bufferPeak(buffer) {
  let peak = 0;
  for (const channel of buffer.channels) peak = Math.max(peak, peakOf(channel));
  return peak;
}
export function rmsOf(signal, start = 0, end = signal.length) {
  const from = clamp(Math.floor(start), 0, signal.length);
  const to = clamp(Math.floor(end), from, signal.length);
  if (to <= from) return 0;
  let sum = 0;
  for (let i = from; i < to; i++) sum += signal[i] * signal[i];
  return Math.sqrt(sum / (to - from));
}
export function bufferRms(buffer) {
  if (!buffer.channels.length) return 0;
  let sum = 0;
  for (const channel of buffer.channels) {
    const rms = rmsOf(channel);
    sum += rms * rms;
  }
  return Math.sqrt(sum / buffer.channels.length);
}
export function mixInto(target, source, startSample, gain = 1) {
  const end = Math.min(target.length, startSample + source.length);
  for (let i = Math.max(0, startSample); i < end; i++) {
    target[i] += source[i - startSample] * gain;
  }
}
export function applyGain(signal, gain) {
  const out = new Float32Array(signal.length);
  for (let i = 0; i < signal.length; i++) out[i] = signal[i] * gain;
  return out;
}
export function normalizeBuffer(buffer, targetPeak = 0.89) {
  const peak = bufferPeak(buffer);
  if (peak <= 0) return buffer;
  const gain = targetPeak / peak;
  for (const channel of buffer.channels) {
    for (let i = 0; i < channel.length; i++) channel[i] *= gain;
  }
  return buffer;
}
export function softClipSample(x, drive = 1) {
  return Math.tanh(x * drive) / Math.tanh(drive);
}
export function dcBlock(signal, coeff = 0.995) {
  const out = new Float32Array(signal.length);
  let prevIn = 0;
  let prevOut = 0;
  for (let i = 0; i < signal.length; i++) {
    const y = signal[i] - prevIn + coeff * prevOut;
    out[i] = y;
    prevIn = signal[i];
    prevOut = y;
  }
  return out;
}
export function fadeInOut(signal, sampleRate, fadeInSec, fadeOutSec) {
  const out = new Float32Array(signal);
  const inLen = Math.min(out.length, Math.round(fadeInSec * sampleRate));
  const outLen = Math.min(out.length, Math.round(fadeOutSec * sampleRate));
  for (let i = 0; i < inLen; i++) out[i] *= 0.5 - 0.5 * Math.cos((Math.PI * i) / Math.max(1, inLen));
  for (let i = 0; i < outLen; i++) {
    const idx = out.length - 1 - i;
    out[idx] *= 0.5 - 0.5 * Math.cos((Math.PI * i) / Math.max(1, outLen));
  }
  return out;
}
export function resampleLinear(signal, fromRate, toRate) {
  if (fromRate === toRate) return new Float32Array(signal);
  const outLength = Math.round((signal.length * toRate) / fromRate);
  const out = new Float32Array(outLength);
  const ratio = fromRate / toRate;
  for (let i = 0; i < outLength; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const a = signal[Math.min(idx, signal.length - 1)] || 0;
    const b = signal[Math.min(idx + 1, signal.length - 1)] || 0;
    out[i] = lerp(a, b, frac);
  }
  return out;
}
export function envelopeValue(points, t) {
  if (!points.length) return 0;
  if (t <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    if (t <= points[i][0]) {
      const span = points[i][0] - points[i - 1][0];
      const frac = span > 0 ? (t - points[i - 1][0]) / span : 1;
      return lerp(points[i - 1][1], points[i][1], frac);
    }
  }
  return points[points.length - 1][1];
}
export function adsrValue(t, duration, adsr) {
  const attack = adsr.attack ?? 0.08;
  const decay = adsr.decay ?? 0.12;
  const sustain = adsr.sustain ?? 0.85;
  const release = adsr.release ?? 0.18;
  if (t < 0 || t > duration) return 0;
  const releaseStart = Math.max(attack + decay, duration - release);
  if (t < attack) return smootherstep(0, attack, t);
  if (t < attack + decay) return lerp(1, sustain, smootherstep(attack, attack + decay, t));
  if (t < releaseStart) return sustain;
  return sustain * (1 - smootherstep(releaseStart, duration, t));
}
export function median(values) {
  if (!values.length) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}
export function mean(values) {
  if (!values.length) return 0;
  let sum = 0;
  for (const value of values) sum += value;
  return sum / values.length;
}
export function stdDev(values) {
  if (values.length < 2) return 0;
  const avg = mean(values);
  let sum = 0;
  for (const value of values) sum += (value - avg) * (value - avg);
  return Math.sqrt(sum / (values.length - 1));
}
export function assertFiniteNumber(value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(label + ' must be a finite number');
  }
  return value;
}
export function secondsToSamples(seconds, sampleRate) {
  return Math.round(seconds * sampleRate);
}
export function samplesToSeconds(samples, sampleRate) {
  return samples / sampleRate;
}
