export const TAU = Math.PI * 2;
export const DEFAULT_SAMPLE_RATE = 44100;
export function clamp(value, min, max) {
  if (!Number.isFinite(value)) {
    return min;
  }
  if (value < min) {
    return min;
  }
  if (value > max) {
    return max;
  }
  return value;
}
export function clamp01(value) {
  return clamp(value, 0, 1);
}
export function lerp(a, b, t) {
  return a + (b - a) * t;
}
export function inverseLerp(a, b, value) {
  if (a === b) {
    return 0;
  }
  return (value - a) / (b - a);
}
export function smoothstep(edge0, edge1, value) {
  const t = clamp01(inverseLerp(edge0, edge1, value));
  return t * t * (3 - 2 * t);
}
export function smootherstep(edge0, edge1, value) {
  const t = clamp01(inverseLerp(edge0, edge1, value));
  return t * t * t * (t * (t * 6 - 15) + 10);
}
export function dbToGain(db) {
  return Math.pow(10, db / 20);
}
export function gainToDb(gain) {
  if (gain <= 0) {
    return -Infinity;
  }
  return 20 * Math.log10(gain);
}
export function midiToFreq(midi, a4 = 440) {
  return a4 * Math.pow(2, (midi - 69) / 12);
}
export function freqToMidi(freq, a4 = 440) {
  if (freq <= 0) {
    throw new RangeError("freq must be positive");
  }
  return 69 + 12 * Math.log2(freq / a4);
}
export function centsBetween(freqA, freqB) {
  if (freqA <= 0 || freqB <= 0) {
    throw new RangeError("frequencies must be positive");
  }
  return 1200 * Math.log2(freqB / freqA);
}
export function detuneFreq(freq, cents) {
  return freq * Math.pow(2, cents / 1200);
}
export const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
export const NOTE_NAMES_FLAT = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];
export function midiToNoteName(midi, preferFlat = false) {
  const rounded = Math.round(midi);
  const names = preferFlat ? NOTE_NAMES_FLAT : NOTE_NAMES;
  const name = names[((rounded % 12) + 12) % 12];
  const octave = Math.floor(rounded / 12) - 1;
  return name + String(octave);
}
export function noteNameToMidi(name) {
  if (typeof name !== "string") {
    throw new TypeError("note name must be a string");
  }
  const match = /^([A-Ga-g])([#b♯♭x]*)(-?\d+)$/.exec(name.trim());
  if (!match) {
    throw new SyntaxError("invalid note name: " + name);
  }
  const base = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[match[1].toUpperCase()];
  let accidental = 0;
  for (const ch of match[2]) {
    if (ch === "#" || ch === "♯") {
      accidental += 1;
    } else if (ch === "b" || ch === "♭") {
      accidental -= 1;
    } else if (ch === "x") {
      accidental += 2;
    }
  }
  const octave = Number.parseInt(match[3], 10);
  return (octave + 1) * 12 + base + accidental;
}
export function isNoteName(text) {
  return typeof text === "string" && /^[A-Ga-g][#b♯♭x]*-?\d+$/.test(text.trim());
}
export function mulberry32(seed) {
  let state = (seed >>> 0) || 1;
  return function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function hashString(text) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}
export class SeededRandom {
  constructor(seed = 1) {
    this.seed = seed >>> 0;
    this.nextFloat = mulberry32(this.seed);
    this.spareGaussian = null;
  }
  float(min = 0, max = 1) {
    return min + (max - min) * this.nextFloat();
  }
  int(min, max) {
    const lo = Math.ceil(min);
    const hi = Math.floor(max);
    return lo + Math.floor(this.nextFloat() * (hi - lo + 1));
  }
  pick(array) {
    if (!array.length) {
      throw new RangeError("cannot pick from an empty array");
    }
    return array[Math.floor(this.nextFloat() * array.length)];
  }
  shuffle(array) {
    const out = array.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(this.nextFloat() * (i + 1));
      const tmp = out[i];
      out[i] = out[j];
      out[j] = tmp;
    }
    return out;
  }
  gaussian(mean = 0, sigma = 1) {
    if (this.spareGaussian !== null) {
      const value = this.spareGaussian;
      this.spareGaussian = null;
      return mean + sigma * value;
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
    return mean + sigma * u * mul;
  }
  pinkNoiseState() {
    return { b0: 0, b1: 0, b2: 0, b3: 0, b4: 0, b5: 0, b6: 0 };
  }
  pink(state) {
    const white = this.nextFloat() * 2 - 1;
    state.b0 = 0.99886 * state.b0 + white * 0.0555179;
    state.b1 = 0.99332 * state.b1 + white * 0.0750759;
    state.b2 = 0.969 * state.b2 + white * 0.153852;
    state.b3 = 0.8665 * state.b3 + white * 0.3104856;
    state.b4 = 0.55 * state.b4 + white * 0.5329522;
    state.b5 = -0.7616 * state.b5 - white * 0.016898;
    const out = state.b0 + state.b1 + state.b2 + state.b3 + state.b4 + state.b5 + state.b6 + white * 0.5362;
    state.b6 = white * 0.115926;
    return out * 0.11;
  }
}
export function createBuffer(sampleRate, seconds, channelCount = 2) {
  if (!(sampleRate > 0)) {
    throw new RangeError("sampleRate must be positive");
  }
  if (!(seconds >= 0)) {
    throw new RangeError("seconds must be non-negative");
  }
  const length = Math.round(sampleRate * seconds);
  const channels = [];
  for (let c = 0; c < channelCount; c++) {
    channels.push(new Float32Array(length));
  }
  return { sampleRate, channels, length, duration: length / sampleRate };
}
export function bufferFromChannels(sampleRate, channels) {
  if (!channels.length) {
    throw new RangeError("at least one channel is required");
  }
  const length = channels[0].length;
  for (const channel of channels) {
    if (channel.length !== length) {
      throw new RangeError("all channels must have equal length");
    }
  }
  const copied = channels.map((channel) => Float32Array.from(channel));
  return { sampleRate, channels: copied, length, duration: length / sampleRate };
}
export function cloneBuffer(buffer) {
  return bufferFromChannels(buffer.sampleRate, buffer.channels);
}
export function assertBuffer(buffer) {
  if (!buffer || !Array.isArray(buffer.channels) || !buffer.channels.length) {
    throw new TypeError("expected an audio buffer object");
  }
  if (!(buffer.sampleRate > 0)) {
    throw new TypeError("buffer sampleRate must be positive");
  }
  return buffer;
}
export function mixInto(target, source, offsetSamples = 0, gain = 1) {
  assertBuffer(target);
  assertBuffer(source);
  if (target.sampleRate !== source.sampleRate) {
    throw new RangeError("sample rates must match when mixing");
  }
  const start = Math.max(0, Math.round(offsetSamples));
  const available = Math.min(source.length, target.length - start);
  if (available <= 0) {
    return target;
  }
  for (let c = 0; c < target.channels.length; c++) {
    const src = source.channels[Math.min(c, source.channels.length - 1)];
    const dst = target.channels[c];
    for (let i = 0; i < available; i++) {
      dst[start + i] += src[i] * gain;
    }
  }
  return target;
}
export function addMonoIntoStereo(target, mono, offsetSamples, gainLeft, gainRight) {
  const start = Math.max(0, Math.round(offsetSamples));
  const available = Math.min(mono.length, target.length - start);
  if (available <= 0) {
    return target;
  }
  const left = target.channels[0];
  const right = target.channels.length > 1 ? target.channels[1] : target.channels[0];
  for (let i = 0; i < available; i++) {
    left[start + i] += mono[i] * gainLeft;
    right[start + i] += mono[i] * gainRight;
  }
  return target;
}
export function peakOf(samples) {
  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const value = Math.abs(samples[i]);
    if (value > peak) {
      peak = value;
    }
  }
  return peak;
}
export function bufferPeak(buffer) {
  let peak = 0;
  for (const channel of buffer.channels) {
    peak = Math.max(peak, peakOf(channel));
  }
  return peak;
}
export function rmsOf(samples, start = 0, end = samples.length) {
  const from = clamp(Math.round(start), 0, samples.length);
  const to = clamp(Math.round(end), from, samples.length);
  if (to <= from) {
    return 0;
  }
  let sum = 0;
  for (let i = from; i < to; i++) {
    sum += samples[i] * samples[i];
  }
  return Math.sqrt(sum / (to - from));
}
export function meanOf(samples) {
  if (!samples.length) {
    return 0;
  }
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    sum += samples[i];
  }
  return sum / samples.length;
}
export function normalizeBuffer(buffer, targetPeak = 0.89) {
  const peak = bufferPeak(buffer);
  if (peak <= 0) {
    return buffer;
  }
  const gain = targetPeak / peak;
  for (const channel of buffer.channels) {
    for (let i = 0; i < channel.length; i++) {
      channel[i] *= gain;
    }
  }
  return buffer;
}
export function applyGain(buffer, gain) {
  for (const channel of buffer.channels) {
    for (let i = 0; i < channel.length; i++) {
      channel[i] *= gain;
    }
  }
  return buffer;
}
export function fadeInOut(buffer, fadeInSec, fadeOutSec) {
  const fadeIn = Math.min(buffer.length, Math.round(fadeInSec * buffer.sampleRate));
  const fadeOut = Math.min(buffer.length, Math.round(fadeOutSec * buffer.sampleRate));
  for (const channel of buffer.channels) {
    for (let i = 0; i < fadeIn; i++) {
      channel[i] *= 0.5 - 0.5 * Math.cos((Math.PI * i) / Math.max(1, fadeIn));
    }
    for (let i = 0; i < fadeOut; i++) {
      const index = buffer.length - fadeOut + i;
      channel[index] *= 0.5 + 0.5 * Math.cos((Math.PI * i) / Math.max(1, fadeOut));
    }
  }
  return buffer;
}
export function trimSilence(buffer, thresholdDb = -60, padSec = 0.01) {
  const threshold = dbToGain(thresholdDb);
  let first = buffer.length;
  let last = -1;
  for (const channel of buffer.channels) {
    for (let i = 0; i < channel.length; i++) {
      if (Math.abs(channel[i]) > threshold) {
        if (i < first) {
          first = i;
        }
        if (i > last) {
          last = i;
        }
      }
    }
  }
  if (last < 0) {
    return createBuffer(buffer.sampleRate, 0, buffer.channels.length);
  }
  const pad = Math.round(padSec * buffer.sampleRate);
  first = Math.max(0, first - pad);
  last = Math.min(buffer.length - 1, last + pad);
  const channels = buffer.channels.map((channel) => channel.slice(first, last + 1));
  return bufferFromChannels(buffer.sampleRate, channels);
}
export function resampleLinear(samples, fromRate, toRate) {
  if (!(fromRate > 0) || !(toRate > 0)) {
    throw new RangeError("sample rates must be positive");
  }
  if (fromRate === toRate) {
    return Float32Array.from(samples);
  }
  const outLength = Math.max(1, Math.round((samples.length * toRate) / fromRate));
  const out = new Float32Array(outLength);
  const ratio = fromRate / toRate;
  for (let i = 0; i < outLength; i++) {
    const position = i * ratio;
    const index = Math.floor(position);
    const fraction = position - index;
    const a = samples[Math.min(index, samples.length - 1)] || 0;
    const b = samples[Math.min(index + 1, samples.length - 1)] || 0;
    out[i] = a + (b - a) * fraction;
  }
  return out;
}
export function resampleBuffer(buffer, toRate) {
  const channels = buffer.channels.map((channel) => resampleLinear(channel, buffer.sampleRate, toRate));
  return bufferFromChannels(toRate, channels);
}
export function panGains(pan, law = "equalPower") {
  const p = clamp(pan, -1, 1);
  if (law === "linear") {
    return { left: p <= 0 ? 1 : 1 - p, right: p >= 0 ? 1 : 1 + p };
  }
  if (law === "constantPower3db" || law === "equalPower") {
    const angle = ((p + 1) * Math.PI) / 4;
    return { left: Math.cos(angle), right: Math.sin(angle) };
  }
  if (law === "sinusoidal") {
    return { left: Math.cos(((p + 1) * Math.PI) / 4), right: Math.sin(((p + 1) * Math.PI) / 4) };
  }
  throw new RangeError("unknown pan law: " + law);
}
export class OnePoleLowpass {
  constructor(sampleRate, cutoffHz) {
    this.sampleRate = sampleRate;
    this.state = 0;
    this.setCutoff(cutoffHz);
  }
  setCutoff(cutoffHz) {
    const clamped = clamp(cutoffHz, 10, this.sampleRate * 0.49);
    this.coefficient = 1 - Math.exp((-TAU * clamped) / this.sampleRate);
    this.cutoffHz = clamped;
  }
  process(input) {
    this.state += this.coefficient * (input - this.state);
    return this.state;
  }
  processBlock(samples) {
    const out = new Float32Array(samples.length);
    for (let i = 0; i < samples.length; i++) {
      out[i] = this.process(samples[i]);
    }
    return out;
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
    const clamped = clamp(cutoffHz, 1, this.sampleRate * 0.49);
    const rc = 1 / (TAU * clamped);
    const dt = 1 / this.sampleRate;
    this.alpha = rc / (rc + dt);
    this.cutoffHz = clamped;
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
  constructor(type, sampleRate, frequency, q = 0.7071, gainDb = 0) {
    this.type = type;
    this.sampleRate = sampleRate;
    this.x1 = 0;
    this.x2 = 0;
    this.y1 = 0;
    this.y2 = 0;
    this.set(type, frequency, q, gainDb);
  }
  set(type, frequency, q = 0.7071, gainDb = 0) {
    this.type = type;
    const freq = clamp(frequency, 10, this.sampleRate * 0.49);
    const w0 = (TAU * freq) / this.sampleRate;
    const cos = Math.cos(w0);
    const sin = Math.sin(w0);
    const alpha = sin / (2 * Math.max(0.05, q));
    const a = dbToGain(gainDb / 2);
    let b0 = 1;
    let b1 = 0;
    let b2 = 0;
    let a0 = 1;
    let a1 = 0;
    let a2 = 0;
    if (type === "lowpass") {
      b0 = (1 - cos) / 2;
      b1 = 1 - cos;
      b2 = (1 - cos) / 2;
      a0 = 1 + alpha;
      a1 = -2 * cos;
      a2 = 1 - alpha;
    } else if (type === "highpass") {
      b0 = (1 + cos) / 2;
      b1 = -(1 + cos);
      b2 = (1 + cos) / 2;
      a0 = 1 + alpha;
      a1 = -2 * cos;
      a2 = 1 - alpha;
    } else if (type === "bandpass") {
      b0 = alpha;
      b1 = 0;
      b2 = -alpha;
      a0 = 1 + alpha;
      a1 = -2 * cos;
      a2 = 1 - alpha;
    } else if (type === "notch") {
      b0 = 1;
      b1 = -2 * cos;
      b2 = 1;
      a0 = 1 + alpha;
      a1 = -2 * cos;
      a2 = 1 - alpha;
    } else if (type === "peaking") {
      b0 = 1 + alpha * a;
      b1 = -2 * cos;
      b2 = 1 - alpha * a;
      a0 = 1 + alpha / a;
      a1 = -2 * cos;
      a2 = 1 - alpha / a;
    } else if (type === "lowshelf") {
      const sqrtA = Math.sqrt(a);
      b0 = a * (a + 1 - (a - 1) * cos + 2 * sqrtA * alpha);
      b1 = 2 * a * (a - 1 - (a + 1) * cos);
      b2 = a * (a + 1 - (a - 1) * cos - 2 * sqrtA * alpha);
      a0 = a + 1 + (a - 1) * cos + 2 * sqrtA * alpha;
      a1 = -2 * (a - 1 + (a + 1) * cos);
      a2 = a + 1 + (a - 1) * cos - 2 * sqrtA * alpha;
    } else if (type === "highshelf") {
      const sqrtA = Math.sqrt(a);
      b0 = a * (a + 1 + (a - 1) * cos + 2 * sqrtA * alpha);
      b1 = -2 * a * (a - 1 + (a + 1) * cos);
      b2 = a * (a + 1 + (a - 1) * cos - 2 * sqrtA * alpha);
      a0 = a + 1 - (a - 1) * cos + 2 * sqrtA * alpha;
      a1 = 2 * (a - 1 - (a + 1) * cos);
      a2 = a + 1 - (a - 1) * cos - 2 * sqrtA * alpha;
    } else {
      throw new RangeError("unknown biquad type: " + type);
    }
    this.b0 = b0 / a0;
    this.b1 = b1 / a0;
    this.b2 = b2 / a0;
    this.a1 = a1 / a0;
    this.a2 = a2 / a0;
    this.frequency = freq;
    this.q = q;
    this.gainDb = gainDb;
    return this;
  }
  process(input) {
    const output = this.b0 * input + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = input;
    this.y2 = this.y1;
    this.y1 = output;
    return output;
  }
  processBlock(samples) {
    const out = new Float32Array(samples.length);
    for (let i = 0; i < samples.length; i++) {
      out[i] = this.process(samples[i]);
    }
    return out;
  }
  magnitudeAt(freq) {
    const w = (TAU * freq) / this.sampleRate;
    const cos1 = Math.cos(w);
    const sin1 = Math.sin(w);
    const cos2 = Math.cos(2 * w);
    const sin2 = Math.sin(2 * w);
    const numRe = this.b0 + this.b1 * cos1 + this.b2 * cos2;
    const numIm = -(this.b1 * sin1 + this.b2 * sin2);
    const denRe = 1 + this.a1 * cos1 + this.a2 * cos2;
    const denIm = -(this.a1 * sin1 + this.a2 * sin2);
    const num = Math.hypot(numRe, numIm);
    const den = Math.hypot(denRe, denIm);
    return den === 0 ? 0 : num / den;
  }
  reset() {
    this.x1 = 0;
    this.x2 = 0;
    this.y1 = 0;
    this.y2 = 0;
  }
}
export class DcBlocker {
  constructor(sampleRate, cutoffHz = 12) {
    this.filter = new OnePoleHighpass(sampleRate, cutoffHz);
  }
  process(input) {
    return this.filter.process(input);
  }
  processBlock(samples) {
    const out = new Float32Array(samples.length);
    for (let i = 0; i < samples.length; i++) {
      out[i] = this.process(samples[i]);
    }
    return out;
  }
}
export class EnvelopeFollower {
  constructor(sampleRate, attackMs = 2, releaseMs = 120) {
    this.sampleRate = sampleRate;
    this.value = 0;
    this.setTimes(attackMs, releaseMs);
  }
  setTimes(attackMs, releaseMs) {
    this.attackCoeff = Math.exp(-1 / Math.max(1, (attackMs / 1000) * this.sampleRate));
    this.releaseCoeff = Math.exp(-1 / Math.max(1, (releaseMs / 1000) * this.sampleRate));
  }
  process(input) {
    const target = Math.abs(input);
    const coeff = target > this.value ? this.attackCoeff : this.releaseCoeff;
    this.value = coeff * this.value + (1 - coeff) * target;
    return this.value;
  }
  reset() {
    this.value = 0;
  }
}
export function adsrGain(timeSec, attack, decay, sustainLevel, release, gateSec) {
  if (timeSec < 0) {
    return 0;
  }
  if (timeSec < attack) {
    return attack <= 0 ? 1 : timeSec / attack;
  }
  const afterAttack = timeSec - attack;
  if (afterAttack < decay) {
    const t = decay <= 0 ? 1 : afterAttack / decay;
    return 1 + (sustainLevel - 1) * t;
  }
  if (timeSec < gateSec) {
    return sustainLevel;
  }
  const afterGate = timeSec - gateSec;
  if (afterGate >= release) {
    return 0;
  }
  const t = release <= 0 ? 1 : afterGate / release;
  return sustainLevel * (1 - t);
}
export function softClip(value, drive = 1) {
  const x = value * drive;
  return x / (1 + Math.abs(x));
}
export function tanhClip(value, drive = 1) {
  return Math.tanh(value * drive) / Math.tanh(drive);
}
export function quantizeSample(value, bitDepth) {
  const levels = Math.pow(2, bitDepth - 1);
  return clamp(Math.round(value * levels) / levels, -1, 1 - 1 / levels);
}
export function secondsToSamples(seconds, sampleRate) {
  return Math.round(seconds * sampleRate);
}
export function samplesToSeconds(samples, sampleRate) {
  return samples / sampleRate;
}
export function beatsToSeconds(beats, bpm) {
  return (beats * 60) / bpm;
}
export function secondsToBeats(seconds, bpm) {
  return (seconds * bpm) / 60;
}
export function validateFiniteNumber(value, name) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TypeError(name + " must be a finite number");
  }
  return value;
}
export function deepFreeze(object) {
  if (object && typeof object === "object" && !Object.isFrozen(object)) {
    Object.freeze(object);
    for (const value of Object.values(object)) {
      deepFreeze(value);
    }
  }
  return object;
}
export function stableStringify(value) {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return "[" + value.map(stableStringify).join(",") + "]";
  }
  const keys = Object.keys(value).sort();
  const parts = keys.map((key) => JSON.stringify(key) + ":" + stableStringify(value[key]));
  return "{" + parts.join(",") + "}";
}
