export const TAU = Math.PI * 2;
export function clamp(x, lo, hi) {
  if (Number.isNaN(x)) return lo;
  return x < lo ? lo : x > hi ? hi : x;
}
export function clamp01(x) {
  return clamp(x, 0, 1);
}
export function lerp(a, b, t) {
  return a + (b - a) * t;
}
export function invLerp(a, b, x) {
  if (a === b) return 0;
  return (x - a) / (b - a);
}
export function mapRange(x, a, b, c, d) {
  return lerp(c, d, invLerp(a, b, x));
}
export function smoothstep(edge0, edge1, x) {
  const t = clamp01(invLerp(edge0, edge1, x));
  return t * t * (3 - 2 * t);
}
export function smootherstep(edge0, edge1, x) {
  const t = clamp01(invLerp(edge0, edge1, x));
  return t * t * t * (t * (t * 6 - 15) + 10);
}
export function midiToFreq(midi, a4 = 440) {
  return a4 * Math.pow(2, (midi - 69) / 12);
}
export function freqToMidi(freq, a4 = 440) {
  if (!(freq > 0)) throw new RangeError("freq must be positive");
  return 69 + 12 * Math.log2(freq / a4);
}
export function centsBetween(f1, f2) {
  return 1200 * Math.log2(f2 / f1);
}
export function centsToRatio(cents) {
  return Math.pow(2, cents / 1200);
}
export function semitonesToRatio(semitones) {
  return Math.pow(2, semitones / 12);
}
export function dbToGain(db) {
  return Math.pow(10, db / 20);
}
export function gainToDb(gain) {
  if (!(gain > 0)) return -Infinity;
  return 20 * Math.log10(gain);
}
export function velocityToGain(velocity, curve = 1.6) {
  const v = clamp01(velocity / 127);
  return Math.pow(v, curve);
}
export function panLaw(pan, law = "constantPower") {
  const p = clamp(pan, -1, 1);
  if (law === "linear") {
    return { left: (1 - p) / 2, right: (1 + p) / 2 };
  }
  if (law === "minus3db" || law === "constantPower") {
    const angle = ((p + 1) * Math.PI) / 4;
    return { left: Math.cos(angle), right: Math.sin(angle) };
  }
  if (law === "minus6db") {
    const angle = ((p + 1) * Math.PI) / 4;
    const scale = Math.SQRT1_2;
    return { left: Math.cos(angle) * scale * Math.SQRT2, right: Math.sin(angle) * scale * Math.SQRT2 };
  }
  throw new RangeError(`unknown pan law ${law}`);
}
export class SeededRandom {
  constructor(seed = 1) {
    this.state = seed >>> 0;
    if (this.state === 0) this.state = 0x9e3779b9;
    this.spare = null;
  }
  nextUint32() {
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  }
  next() {
    return this.nextUint32() / 4294967296;
  }
  range(lo, hi) {
    return lo + this.next() * (hi - lo);
  }
  int(lo, hiInclusive) {
    return lo + Math.floor(this.next() * (hiInclusive - lo + 1));
  }
  pick(array) {
    if (!array.length) throw new RangeError("pick from empty array");
    return array[Math.floor(this.next() * array.length)];
  }
  gaussian(mean = 0, sigma = 1) {
    if (this.spare !== null) {
      const value = this.spare;
      this.spare = null;
      return mean + sigma * value;
    }
    let u = 0;
    let v = 0;
    let s = 0;
    do {
      u = this.next() * 2 - 1;
      v = this.next() * 2 - 1;
      s = u * u + v * v;
    } while (s >= 1 || s === 0);
    const mul = Math.sqrt((-2 * Math.log(s)) / s);
    this.spare = v * mul;
    return mean + sigma * u * mul;
  }
  shuffle(array) {
    const out = array.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      const tmp = out[i];
      out[i] = out[j];
      out[j] = tmp;
    }
    return out;
  }
  sign() {
    return this.next() < 0.5 ? -1 : 1;
  }
}
export function hashString(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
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
  process(x) {
    this.state += this.coefficient * (x - this.state);
    return this.state;
  }
  reset() {
    this.state = 0;
  }
}
export class OnePoleHighpass {
  constructor(sampleRate, cutoffHz) {
    this.sampleRate = sampleRate;
    this.prevIn = 0;
    this.prevOut = 0;
    this.setCutoff(cutoffHz);
  }
  setCutoff(cutoffHz) {
    const fc = clamp(cutoffHz, 5, this.sampleRate * 0.49);
    const rc = 1 / (TAU * fc);
    const dt = 1 / this.sampleRate;
    this.alpha = rc / (rc + dt);
    this.cutoffHz = fc;
  }
  process(x) {
    const y = this.alpha * (this.prevOut + x - this.prevIn);
    this.prevIn = x;
    this.prevOut = y;
    return y;
  }
  reset() {
    this.prevIn = 0;
    this.prevOut = 0;
  }
}
export class DcBlocker {
  constructor(sampleRate, cutoffHz = 12) {
    this.r = Math.exp((-TAU * cutoffHz) / sampleRate);
    this.x1 = 0;
    this.y1 = 0;
  }
  process(x) {
    const y = x - this.x1 + this.r * this.y1;
    this.x1 = x;
    this.y1 = y;
    return y;
  }
  reset() {
    this.x1 = 0;
    this.y1 = 0;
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
    const a = dbToGain(gainDb / 2);
    return this.setCoefficients(1 + alpha * a, -2 * cos, 1 - alpha * a, 1 + alpha / a, -2 * cos, 1 - alpha / a);
  }
  lowshelf(freq, q, gainDb) {
    const w = (TAU * clamp(freq, 10, this.sampleRate * 0.49)) / this.sampleRate;
    const alpha = Math.sin(w) / (2 * q);
    const cos = Math.cos(w);
    const a = dbToGain(gainDb / 2);
    const sq = 2 * Math.sqrt(a) * alpha;
    const b0 = a * (a + 1 - (a - 1) * cos + sq);
    const b1 = 2 * a * (a - 1 - (a + 1) * cos);
    const b2 = a * (a + 1 - (a - 1) * cos - sq);
    const a0 = a + 1 + (a - 1) * cos + sq;
    const a1 = -2 * (a - 1 + (a + 1) * cos);
    const a2 = a + 1 + (a - 1) * cos - sq;
    return this.setCoefficients(b0, b1, b2, a0, a1, a2);
  }
  highshelf(freq, q, gainDb) {
    const w = (TAU * clamp(freq, 10, this.sampleRate * 0.49)) / this.sampleRate;
    const alpha = Math.sin(w) / (2 * q);
    const cos = Math.cos(w);
    const a = dbToGain(gainDb / 2);
    const sq = 2 * Math.sqrt(a) * alpha;
    const b0 = a * (a + 1 + (a - 1) * cos + sq);
    const b1 = -2 * a * (a - 1 + (a + 1) * cos);
    const b2 = a * (a + 1 + (a - 1) * cos - sq);
    const a0 = a + 1 - (a - 1) * cos + sq;
    const a1 = 2 * (a - 1 - (a + 1) * cos);
    const a2 = a + 1 - (a - 1) * cos - sq;
    return this.setCoefficients(b0, b1, b2, a0, a1, a2);
  }
  notch(freq, q = 8) {
    const w = (TAU * clamp(freq, 10, this.sampleRate * 0.49)) / this.sampleRate;
    const alpha = Math.sin(w) / (2 * q);
    const cos = Math.cos(w);
    return this.setCoefficients(1, -2 * cos, 1, 1 + alpha, -2 * cos, 1 - alpha);
  }
  process(x) {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = x;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
  processBlock(input, output = new Float32Array(input.length)) {
    for (let i = 0; i < input.length; i++) output[i] = this.process(input[i]);
    return output;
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
    return Math.hypot(numRe, numIm) / Math.max(1e-12, Math.hypot(denRe, denIm));
  }
  reset() {
    this.x1 = 0;
    this.x2 = 0;
    this.y1 = 0;
    this.y2 = 0;
  }
  clone() {
    const copy = new Biquad(this.sampleRate);
    copy.setCoefficients(this.b0, this.b1, this.b2, 1, this.a1, this.a2);
    return copy;
  }
}
export class FractionalDelay {
  constructor(maxDelaySamples) {
    this.buffer = new Float32Array(Math.max(4, Math.ceil(maxDelaySamples) + 4));
    this.writeIndex = 0;
  }
  write(x) {
    this.buffer[this.writeIndex] = x;
    this.writeIndex = (this.writeIndex + 1) % this.buffer.length;
  }
  read(delaySamples) {
    const len = this.buffer.length;
    const delay = clamp(delaySamples, 0, len - 2);
    const pos = this.writeIndex - 1 - delay;
    const i0 = ((Math.floor(pos) % len) + len) % len;
    const i1 = (i0 + 1) % len;
    const frac = pos - Math.floor(pos);
    return lerp(this.buffer[i0], this.buffer[i1], frac);
  }
  readCubic(delaySamples) {
    const len = this.buffer.length;
    const delay = clamp(delaySamples, 1, len - 3);
    const pos = this.writeIndex - 1 - delay;
    const base = Math.floor(pos);
    const frac = pos - base;
    const at = (offset) => this.buffer[(((base + offset) % len) + len) % len];
    const y0 = at(-1);
    const y1 = at(0);
    const y2 = at(1);
    const y3 = at(2);
    const c0 = y1;
    const c1 = 0.5 * (y2 - y0);
    const c2 = y0 - 2.5 * y1 + 2 * y2 - 0.5 * y3;
    const c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);
    return ((c3 * frac + c2) * frac + c1) * frac + c0;
  }
  clear() {
    this.buffer.fill(0);
    this.writeIndex = 0;
  }
}
export class AdsrEnvelope {
  constructor({ attack = 0.01, decay = 0.1, sustain = 0.7, release = 0.2 } = {}) {
    this.attack = Math.max(0.0005, attack);
    this.decay = Math.max(0.001, decay);
    this.sustain = clamp01(sustain);
    this.release = Math.max(0.001, release);
  }
  valueAt(time, noteDuration) {
    if (time < 0) return 0;
    if (time < this.attack) return smootherstep(0, this.attack, time);
    if (time < this.attack + this.decay) {
      const t = (time - this.attack) / this.decay;
      return lerp(1, this.sustain, 1 - Math.exp(-3 * t));
    }
    if (time < noteDuration) return this.sustain;
    const releaseTime = time - noteDuration;
    if (releaseTime >= this.release) return 0;
    return this.sustain * Math.exp((-4 * releaseTime) / this.release);
  }
  totalDuration(noteDuration) {
    return noteDuration + this.release;
  }
}
export function applyFadeIn(buffer, samples) {
  const n = Math.min(samples, buffer.length);
  for (let i = 0; i < n; i++) buffer[i] *= smootherstep(0, n, i);
  return buffer;
}
export function applyFadeOut(buffer, samples) {
  const n = Math.min(samples, buffer.length);
  const start = buffer.length - n;
  for (let i = 0; i < n; i++) buffer[start + i] *= 1 - smootherstep(0, n, i);
  return buffer;
}
export function softClip(x, drive = 1) {
  return Math.tanh(x * drive) / Math.tanh(drive);
}
export function rms(buffer, start = 0, end = buffer.length) {
  let sum = 0;
  const lo = clamp(Math.floor(start), 0, buffer.length);
  const hi = clamp(Math.floor(end), lo, buffer.length);
  for (let i = lo; i < hi; i++) sum += buffer[i] * buffer[i];
  return hi > lo ? Math.sqrt(sum / (hi - lo)) : 0;
}
export function peak(buffer) {
  let max = 0;
  for (let i = 0; i < buffer.length; i++) {
    const a = Math.abs(buffer[i]);
    if (a > max) max = a;
  }
  return max;
}
export function normalizeBuffer(buffer, targetPeak = 0.95) {
  const current = peak(buffer);
  if (current <= 0) return buffer;
  const gain = targetPeak / current;
  for (let i = 0; i < buffer.length; i++) buffer[i] *= gain;
  return buffer;
}
export function mixInto(destination, source, offsetSamples = 0, gain = 1) {
  const start = Math.max(0, Math.floor(offsetSamples));
  const sourceStart = Math.max(0, -Math.floor(offsetSamples));
  const count = Math.min(source.length - sourceStart, destination.length - start);
  for (let i = 0; i < count; i++) destination[start + i] += source[sourceStart + i] * gain;
  return destination;
}
export function secondsToSamples(seconds, sampleRate) {
  return Math.max(0, Math.round(seconds * sampleRate));
}
export function noteName(midi) {
  const names = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  const rounded = Math.round(midi);
  return `${names[((rounded % 12) + 12) % 12]}${Math.floor(rounded / 12) - 1}`;
}
export function parseNoteName(name) {
  const match = /^([A-Ga-g])([#b]?)(-?\d+)$/.exec(String(name).trim());
  if (!match) throw new RangeError(`bad note name ${name}`);
  const base = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 }[match[1].toLowerCase()];
  const accidental = match[2] === "#" ? 1 : match[2] === "b" ? -1 : 0;
  return base + accidental + (Number(match[3]) + 1) * 12;
}
