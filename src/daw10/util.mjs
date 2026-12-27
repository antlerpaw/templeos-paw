export const TAU = Math.PI * 2;
export const DEFAULT_SAMPLE_RATE = 44100;
export function clamp(value, lo, hi) {
  if (!Number.isFinite(value)) {
    return lo;
  }
  if (value < lo) {
    return lo;
  }
  if (value > hi) {
    return hi;
  }
  return value;
}
export function clamp01(value) {
  return clamp(value, 0, 1);
}
export function lerp(a, b, t) {
  const k = clamp01(t);
  return a + (b - a) * k;
}
export function inverseLerp(a, b, value) {
  if (a === b) {
    return 0;
  }
  return clamp01((value - a) / (b - a));
}
export function mapRange(value, inLo, inHi, outLo, outHi) {
  const t = inverseLerp(inLo, inHi, value);
  return lerp(outLo, outHi, t);
}
export function smoothstep(edge0, edge1, value) {
  const t = inverseLerp(edge0, edge1, value);
  return t * t * (3 - 2 * t);
}
export function smootherstep(edge0, edge1, value) {
  const t = inverseLerp(edge0, edge1, value);
  return t * t * t * (t * (t * 6 - 15) + 10);
}
export function dbToGain(db) {
  return Math.pow(10, db / 20);
}
export function gainToDb(gain) {
  const g = Math.max(Math.abs(gain), 1e-12);
  return 20 * Math.log10(g);
}
export function centsToRatio(cents) {
  return Math.pow(2, cents / 1200);
}
export function ratioToCents(ratio) {
  return 1200 * Math.log2(Math.max(ratio, 1e-12));
}
export function semitonesToRatio(semitones) {
  return Math.pow(2, semitones / 12);
}
export function freqToMidi(freq, a4 = 440) {
  return 69 + 12 * Math.log2(Math.max(freq, 1e-9) / a4);
}
export function midiToFreqEqual(midi, a4 = 440) {
  return a4 * Math.pow(2, (midi - 69) / 12);
}
export function midiName(midi) {
  const names = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  const pc = ((Math.round(midi) % 12) + 12) % 12;
  const octave = Math.floor(Math.round(midi) / 12) - 1;
  return names[pc] + String(octave);
}
const NOTE_OFFSETS = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
};
export function parseNoteName(name) {
  if (typeof name === "number") {
    return Math.round(name);
  }
  const text = String(name).trim();
  const match = /^([A-Ga-g])([#b]?)(-?\d+)$/.exec(text);
  if (!match) {
    throw new Error("invalid note name: " + name);
  }
  const letter = match[1].toUpperCase();
  let offset = NOTE_OFFSETS[letter];
  if (match[2] === "#") {
    offset += 1;
  }
  if (match[2] === "b") {
    offset -= 1;
  }
  const octave = Number.parseInt(match[3], 10);
  return (octave + 1) * 12 + offset;
}
export function isValidMidi(midi) {
  return Number.isInteger(midi) && midi >= 0 && midi <= 127;
}
export function assertMidi(midi) {
  if (!isValidMidi(midi)) {
    throw new RangeError("midi note out of range: " + midi);
  }
  return midi;
}
export function assertSampleRate(sampleRate) {
  if (!Number.isFinite(sampleRate) || sampleRate < 8000 || sampleRate > 192000) {
    throw new RangeError("unsupported sample rate: " + sampleRate);
  }
  return sampleRate;
}
export function secondsToSamples(seconds, sampleRate) {
  return Math.max(0, Math.round(seconds * sampleRate));
}
export function samplesToSeconds(samples, sampleRate) {
  return samples / sampleRate;
}
export function makeRng(seed = 1) {
  let state = (seed >>> 0) || 1;
  function next() {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >> 17;
    state ^= state << 5;
    state >>>= 0;
    return state / 4294967296;
  }
  function range(lo, hi) {
    return lo + next() * (hi - lo);
  }
  function int(lo, hi) {
    return Math.floor(range(lo, hi + 1));
  }
  function pick(items) {
    return items[Math.floor(next() * items.length)];
  }
  function gaussian() {
    let u = 0;
    let v = 0;
    while (u === 0) {
      u = next();
    }
    while (v === 0) {
      v = next();
    }
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(TAU * v);
  }
  return {
    next,
    range,
    int,
    pick,
    gaussian,
    get state() {
      return state;
    },
  };
}
export function hashString(text) {
  let h = 2166136261;
  const s = String(text);
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
export function seededRngFor(text, seed = 0) {
  return makeRng((hashString(text) ^ (seed >>> 0)) >>> 0);
}
export function envelopeValue(time, attack, decay, sustain, release, gateTime) {
  if (time < 0) {
    return 0;
  }
  if (time < attack) {
    return attack <= 0 ? 1 : time / attack;
  }
  const afterAttack = time - attack;
  if (time < gateTime) {
    if (afterAttack < decay) {
      const t = decay <= 0 ? 1 : afterAttack / decay;
      return 1 + (sustain - 1) * t;
    }
    return sustain;
  }
  const releaseTime = time - gateTime;
  if (releaseTime >= release) {
    return 0;
  }
  const startLevel = gateTime <= attack ? gateTime / Math.max(attack, 1e-9) : sustain;
  const t = release <= 0 ? 1 : releaseTime / release;
  return startLevel * (1 - t) * (1 - t);
}
export class OnePoleLowpass {
  constructor(sampleRate, cutoffHz) {
    this.sampleRate = sampleRate;
    this.state = 0;
    this.setCutoff(cutoffHz);
  }
  setCutoff(cutoffHz) {
    const fc = clamp(cutoffHz, 10, this.sampleRate * 0.49);
    this.coefficient = 1 - Math.exp((-TAU * fc) / this.sampleRate);
    this.cutoffHz = fc;
  }
  process(input) {
    this.state += this.coefficient * (input - this.state);
    return this.state;
  }
  reset() {
    this.state = 0;
  }
}
export class OnePoleHighpass {
  constructor(sampleRate, cutoffHz) {
    this.sampleRate = sampleRate;
    this.prevInput = 0;
    this.prevOutput = 0;
    this.setCutoff(cutoffHz);
  }
  setCutoff(cutoffHz) {
    const fc = clamp(cutoffHz, 5, this.sampleRate * 0.49);
    const rc = 1 / (TAU * fc);
    const dt = 1 / this.sampleRate;
    this.alpha = rc / (rc + dt);
    this.cutoffHz = fc;
  }
  process(input) {
    const output = this.alpha * (this.prevOutput + input - this.prevInput);
    this.prevInput = input;
    this.prevOutput = output;
    return output;
  }
  reset() {
    this.prevInput = 0;
    this.prevOutput = 0;
  }
}
export class Biquad {
  constructor(sampleRate) {
    this.sampleRate = sampleRate;
    this.b0 = 1;
    this.b1 = 0;
    this.b2 = 0;
    this.a1 = 0;
    this.a2 = 0;
    this.x1 = 0;
    this.x2 = 0;
    this.y1 = 0;
    this.y2 = 0;
  }
  setCoefficients(b0, b1, b2, a0, a1, a2) {
    this.b0 = b0 / a0;
    this.b1 = b1 / a0;
    this.b2 = b2 / a0;
    this.a1 = a1 / a0;
    this.a2 = a2 / a0;
    return this;
  }
  lowpass(freq, q = 0.7071) {
    const w = (TAU * clamp(freq, 10, this.sampleRate * 0.49)) / this.sampleRate;
    const alpha = Math.sin(w) / (2 * q);
    const cos = Math.cos(w);
    return this.setCoefficients((1 - cos) / 2, 1 - cos, (1 - cos) / 2, 1 + alpha, -2 * cos, 1 - alpha);
  }
  highpass(freq, q = 0.7071) {
    const w = (TAU * clamp(freq, 10, this.sampleRate * 0.49)) / this.sampleRate;
    const alpha = Math.sin(w) / (2 * q);
    const cos = Math.cos(w);
    return this.setCoefficients((1 + cos) / 2, -(1 + cos), (1 + cos) / 2, 1 + alpha, -2 * cos, 1 - alpha);
  }
  bandpass(freq, q = 1) {
    const w = (TAU * clamp(freq, 10, this.sampleRate * 0.49)) / this.sampleRate;
    const alpha = Math.sin(w) / (2 * q);
    const cos = Math.cos(w);
    return this.setCoefficients(alpha, 0, -alpha, 1 + alpha, -2 * cos, 1 - alpha);
  }
  peaking(freq, q, gainDb) {
    const w = (TAU * clamp(freq, 10, this.sampleRate * 0.49)) / this.sampleRate;
    const alpha = Math.sin(w) / (2 * q);
    const cos = Math.cos(w);
    const amp = Math.pow(10, gainDb / 40);
    return this.setCoefficients(1 + alpha * amp, -2 * cos, 1 - alpha * amp, 1 + alpha / amp, -2 * cos, 1 - alpha / amp);
  }
  lowshelf(freq, q, gainDb) {
    const w = (TAU * clamp(freq, 10, this.sampleRate * 0.49)) / this.sampleRate;
    const alpha = Math.sin(w) / (2 * q);
    const cos = Math.cos(w);
    const amp = Math.pow(10, gainDb / 40);
    const twoSqrtAmpAlpha = 2 * Math.sqrt(amp) * alpha;
    const b0 = amp * (amp + 1 - (amp - 1) * cos + twoSqrtAmpAlpha);
    const b1 = 2 * amp * (amp - 1 - (amp + 1) * cos);
    const b2 = amp * (amp + 1 - (amp - 1) * cos - twoSqrtAmpAlpha);
    const a0 = amp + 1 + (amp - 1) * cos + twoSqrtAmpAlpha;
    const a1 = -2 * (amp - 1 + (amp + 1) * cos);
    const a2 = amp + 1 + (amp - 1) * cos - twoSqrtAmpAlpha;
    return this.setCoefficients(b0, b1, b2, a0, a1, a2);
  }
  highshelf(freq, q, gainDb) {
    const w = (TAU * clamp(freq, 10, this.sampleRate * 0.49)) / this.sampleRate;
    const alpha = Math.sin(w) / (2 * q);
    const cos = Math.cos(w);
    const amp = Math.pow(10, gainDb / 40);
    const twoSqrtAmpAlpha = 2 * Math.sqrt(amp) * alpha;
    const b0 = amp * (amp + 1 + (amp - 1) * cos + twoSqrtAmpAlpha);
    const b1 = -2 * amp * (amp - 1 + (amp + 1) * cos);
    const b2 = amp * (amp + 1 + (amp - 1) * cos - twoSqrtAmpAlpha);
    const a0 = amp + 1 - (amp - 1) * cos + twoSqrtAmpAlpha;
    const a1 = 2 * (amp - 1 - (amp + 1) * cos);
    const a2 = amp + 1 - (amp - 1) * cos - twoSqrtAmpAlpha;
    return this.setCoefficients(b0, b1, b2, a0, a1, a2);
  }
  process(input) {
    const output = this.b0 * input + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = input;
    this.y2 = this.y1;
    this.y1 = output;
    return output;
  }
  processBuffer(buffer) {
    const out = new Float32Array(buffer.length);
    for (let i = 0; i < buffer.length; i += 1) {
      out[i] = this.process(buffer[i]);
    }
    return out;
  }
  reset() {
    this.x1 = 0;
    this.x2 = 0;
    this.y1 = 0;
    this.y2 = 0;
  }
}
export function softClipSample(x, drive = 1) {
  const driven = x * Math.max(drive, 0.01);
  return Math.tanh(driven) / Math.tanh(Math.max(drive, 0.01));
}
export function peakOf(buffer) {
  let peak = 0;
  for (let i = 0; i < buffer.length; i += 1) {
    const a = Math.abs(buffer[i]);
    if (a > peak) {
      peak = a;
    }
  }
  return peak;
}
export function rmsOf(buffer) {
  if (buffer.length === 0) {
    return 0;
  }
  let sum = 0;
  for (let i = 0; i < buffer.length; i += 1) {
    sum += buffer[i] * buffer[i];
  }
  return Math.sqrt(sum / buffer.length);
}
export function dcOffsetOf(buffer) {
  if (buffer.length === 0) {
    return 0;
  }
  let sum = 0;
  for (let i = 0; i < buffer.length; i += 1) {
    sum += buffer[i];
  }
  return sum / buffer.length;
}
export function removeDc(buffer) {
  const dc = dcOffsetOf(buffer);
  const out = new Float32Array(buffer.length);
  for (let i = 0; i < buffer.length; i += 1) {
    out[i] = buffer[i] - dc;
  }
  return out;
}
export function normalizeBuffer(buffer, targetPeak = 0.95) {
  const peak = peakOf(buffer);
  const out = new Float32Array(buffer.length);
  if (peak <= 0) {
    return out;
  }
  const gain = targetPeak / peak;
  for (let i = 0; i < buffer.length; i += 1) {
    out[i] = buffer[i] * gain;
  }
  return out;
}
export function applyGain(buffer, gain) {
  const out = new Float32Array(buffer.length);
  for (let i = 0; i < buffer.length; i += 1) {
    out[i] = buffer[i] * gain;
  }
  return out;
}
export function fadeInOut(buffer, sampleRate, fadeInSec, fadeOutSec) {
  const out = Float32Array.from(buffer);
  const inSamples = Math.min(out.length, secondsToSamples(fadeInSec, sampleRate));
  const outSamples = Math.min(out.length, secondsToSamples(fadeOutSec, sampleRate));
  for (let i = 0; i < inSamples; i += 1) {
    out[i] *= i / Math.max(inSamples, 1);
  }
  for (let i = 0; i < outSamples; i += 1) {
    const index = out.length - 1 - i;
    out[index] *= i / Math.max(outSamples, 1);
  }
  return out;
}
export function nextPowerOfTwo(n) {
  let p = 1;
  while (p < n) {
    p <<= 1;
  }
  return p;
}
export function isPowerOfTwo(n) {
  return n > 0 && (n & (n - 1)) === 0;
}
export function hannWindow(length) {
  const out = new Float32Array(length);
  for (let i = 0; i < length; i += 1) {
    out[i] = 0.5 - 0.5 * Math.cos((TAU * i) / Math.max(length - 1, 1));
  }
  return out;
}
export function blackmanWindow(length) {
  const out = new Float32Array(length);
  for (let i = 0; i < length; i += 1) {
    const x = (TAU * i) / Math.max(length - 1, 1);
    out[i] = 0.42 - 0.5 * Math.cos(x) + 0.08 * Math.cos(2 * x);
  }
  return out;
}
export function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) {
      deepFreeze(value[key]);
    }
  }
  return value;
}
export function roundTo(value, digits) {
  const factor = Math.pow(10, digits);
  return Math.round(value * factor) / factor;
}
