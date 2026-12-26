export const TAU = Math.PI * 2;
export const SAMPLE_RATE_DEFAULT = 44100;
export function clamp(v, lo, hi) {
  if (!Number.isFinite(v)) return lo;
  if (v < lo) return lo;
  if (v > hi) return hi;
  return v;
}
export function clamp01(v) { return clamp(v, 0, 1); }
export function lerp(a, b, t) { return a + (b - a) * t; }
export function invLerp(a, b, v) {
  if (a === b) return 0;
  return clamp01((v - a) / (b - a));
}
export function mapRange(v, inLo, inHi, outLo, outHi) {
  return lerp(outLo, outHi, invLerp(inLo, inHi, v));
}
export function mapExp(v, inLo, inHi, outLo, outHi) {
  const t = invLerp(inLo, inHi, v);
  return outLo * Math.pow(outHi / outLo, t);
}
export function wrapPhase(p) {
  const r = p - Math.floor(p);
  return r < 0 ? r + 1 : r;
}
export function wrapIndex(i, n) {
  const r = i % n;
  return r < 0 ? r + n : r;
}
export function midiToFreq(note, tuning = 440) {
  return tuning * Math.pow(2, (note - 69) / 12);
}
export function freqToMidi(freq, tuning = 440) {
  if (!(freq > 0)) throw new RangeError("freq must be positive");
  return 69 + 12 * Math.log2(freq / tuning);
}
export function centsToRatio(cents) { return Math.pow(2, cents / 1200); }
export function ratioToCents(ratio) {
  if (!(ratio > 0)) throw new RangeError("ratio must be positive");
  return 1200 * Math.log2(ratio);
}
export function semitonesToRatio(semi) { return Math.pow(2, semi / 12); }
export function dbToGain(db) { return Math.pow(10, db / 20); }
export function gainToDb(gain) {
  if (!(gain > 0)) return -Infinity;
  return 20 * Math.log10(gain);
}
export function velocityToGain(velocity, curve = 1.6) {
  const v = clamp01(velocity / 127);
  return Math.pow(v, curve);
}
export const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
export const NOTE_NAMES_FLAT = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];
export function midiNoteName(note, flat = false) {
  const n = Math.round(note);
  const names = flat ? NOTE_NAMES_FLAT : NOTE_NAMES;
  return names[wrapIndex(n, 12)] + String(Math.floor(n / 12) - 1);
}
export function noteNameToMidi(name) {
  const m = /^([A-Ga-g])([#b]?)(-?\d+)$/.exec(String(name).trim());
  if (!m) throw new RangeError("bad note name " + name);
  const base = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[m[1].toUpperCase()];
  const acc = m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0;
  return (Number(m[3]) + 1) * 12 + base + acc;
}
export function isBlackKey(note) {
  return [1, 3, 6, 8, 10].includes(wrapIndex(Math.round(note), 12));
}
export const SCALES = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  harmonicMinor: [0, 2, 3, 5, 7, 8, 11],
  melodicMinor: [0, 2, 3, 5, 7, 9, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  locrian: [0, 1, 3, 5, 6, 8, 10],
  pentatonicMajor: [0, 2, 4, 7, 9],
  pentatonicMinor: [0, 3, 5, 7, 10],
  blues: [0, 3, 5, 6, 7, 10],
  wholeTone: [0, 2, 4, 6, 8, 10],
  diminished: [0, 2, 3, 5, 6, 8, 9, 11],
  chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  hirajoshi: [0, 2, 3, 7, 8],
  insen: [0, 1, 5, 7, 10],
  hungarianMinor: [0, 2, 3, 6, 7, 8, 11],
  doubleHarmonic: [0, 1, 4, 5, 7, 8, 11],
  enigmatic: [0, 1, 4, 6, 8, 10, 11],
};
export function scaleNotes(root, scaleName, octaves = 1) {
  const scale = SCALES[scaleName];
  if (!scale) throw new RangeError("unknown scale " + scaleName);
  const out = [];
  for (let o = 0; o < octaves; o++) {
    for (const step of scale) out.push(root + o * 12 + step);
  }
  out.push(root + octaves * 12);
  return out;
}
export function quantizeToScale(note, root, scaleName) {
  const scale = SCALES[scaleName];
  if (!scale) throw new RangeError("unknown scale " + scaleName);
  let best = note;
  let bestDist = Infinity;
  for (let cand = note - 6; cand <= note + 6; cand++) {
    const pc = wrapIndex(cand - root, 12);
    if (!scale.includes(pc)) continue;
    const d = Math.abs(cand - note);
    if (d < bestDist) { bestDist = d; best = cand; }
  }
  return best;
}
export function scaleDegree(root, scaleName, degree) {
  const scale = SCALES[scaleName];
  if (!scale) throw new RangeError("unknown scale " + scaleName);
  const len = scale.length;
  const oct = Math.floor(degree / len);
  return root + oct * 12 + scale[wrapIndex(degree, len)];
}
export const CHORDS = {
  major: [0, 4, 7],
  minor: [0, 3, 7],
  dim: [0, 3, 6],
  aug: [0, 4, 8],
  sus2: [0, 2, 7],
  sus4: [0, 5, 7],
  major7: [0, 4, 7, 11],
  minor7: [0, 3, 7, 10],
  dominant7: [0, 4, 7, 10],
  halfDim7: [0, 3, 6, 10],
  dim7: [0, 3, 6, 9],
  minorMajor7: [0, 3, 7, 11],
  major9: [0, 4, 7, 11, 14],
  minor9: [0, 3, 7, 10, 14],
  dominant9: [0, 4, 7, 10, 14],
  add9: [0, 4, 7, 14],
  major6: [0, 4, 7, 9],
  minor6: [0, 3, 7, 9],
  power: [0, 7, 12],
  quartal: [0, 5, 10, 15],
  cluster: [0, 1, 2, 3],
};
export function chordNotes(root, chordName, inversion = 0) {
  const chord = CHORDS[chordName];
  if (!chord) throw new RangeError("unknown chord " + chordName);
  const notes = chord.map((s) => root + s);
  const inv = wrapIndex(inversion, notes.length);
  for (let i = 0; i < inv; i++) notes[i] += 12;
  return notes.sort((a, b) => a - b);
}
export class SeededRandom {
  constructor(seed = 1) {
    this.state = (seed >>> 0) || 0x9e3779b9;
  }
  nextUint() {
    let x = this.state;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.state = x >>> 0;
    return this.state;
  }
  next() { return this.nextUint() / 4294967296; }
  range(lo, hi) { return lo + this.next() * (hi - lo); }
  int(lo, hi) { return lo + Math.floor(this.next() * (hi - lo + 1)); }
  choice(arr) {
    if (!arr.length) throw new RangeError("choice from empty array");
    return arr[Math.floor(this.next() * arr.length)];
  }
  shuffle(arr) {
    const out = arr.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      const tmp = out[i];
      out[i] = out[j];
      out[j] = tmp;
    }
    return out;
  }
  gaussian() {
    let u = 0;
    let v = 0;
    while (u === 0) u = this.next();
    while (v === 0) v = this.next();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(TAU * v);
  }
  bipolar() { return this.next() * 2 - 1; }
  reseed(seed) { this.state = (seed >>> 0) || 0x9e3779b9; }
}
export class OnePoleSmoother {
  constructor(sampleRate = SAMPLE_RATE_DEFAULT, timeMs = 10, initial = 0) {
    this.sampleRate = sampleRate;
    this.value = initial;
    this.target = initial;
    this.setTime(timeMs);
  }
  setTime(timeMs) {
    this.timeMs = Math.max(0, timeMs);
    if (this.timeMs === 0) { this.coeff = 1; return; }
    this.coeff = 1 - Math.exp(-1 / (this.sampleRate * this.timeMs / 1000));
  }
  setTarget(v) { this.target = v; }
  snap(v) { this.value = v; this.target = v; }
  process() {
    this.value += this.coeff * (this.target - this.value);
    return this.value;
  }
  processBlock(out) {
    for (let i = 0; i < out.length; i++) out[i] = this.process();
    return out;
  }
}
export class DcBlocker {
  constructor(sampleRate = SAMPLE_RATE_DEFAULT, cutoffHz = 10) {
    this.r = 1 - TAU * cutoffHz / sampleRate;
    this.xPrev = 0;
    this.yPrev = 0;
  }
  process(x) {
    const y = x - this.xPrev + this.r * this.yPrev;
    this.xPrev = x;
    this.yPrev = y;
    return y;
  }
  reset() { this.xPrev = 0; this.yPrev = 0; }
}
export function softClip(x, drive = 1) {
  const d = Math.max(0.01, drive);
  return Math.tanh(d * x) / Math.tanh(d);
}
export function hardClip(x, limit = 1) { return clamp(x, -limit, limit); }
export function foldback(x, threshold = 1) {
  const t = Math.max(0.01, threshold);
  let y = x;
  let guard = 0;
  while ((y > t || y < -t) && guard < 32) {
    if (y > t) y = 2 * t - y;
    if (y < -t) y = -2 * t - y;
    guard++;
  }
  return clamp(y, -t, t);
}
export function cubicInterp(y0, y1, y2, y3, t) {
  const a0 = y3 - y2 - y0 + y1;
  const a1 = y0 - y1 - a0;
  const a2 = y2 - y0;
  const a3 = y1;
  return ((a0 * t + a1) * t + a2) * t + a3;
}
export function hermiteInterp(y0, y1, y2, y3, t) {
  const c0 = y1;
  const c1 = 0.5 * (y2 - y0);
  const c2 = y0 - 2.5 * y1 + 2 * y2 - 0.5 * y3;
  const c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);
  return ((c3 * t + c2) * t + c1) * t + c0;
}
export function equalPowerPan(pan) {
  const p = clamp(pan, -1, 1);
  const angle = (p + 1) * Math.PI / 4;
  return { left: Math.cos(angle), right: Math.sin(angle) };
}
export function linearPan(pan) {
  const p = clamp(pan, -1, 1);
  return { left: p <= 0 ? 1 : 1 - p, right: p >= 0 ? 1 : 1 + p };
}
export function crossfade(a, b, t, equalPower = true) {
  const x = clamp01(t);
  if (!equalPower) return lerp(a, b, x);
  return a * Math.cos(x * Math.PI / 2) + b * Math.sin(x * Math.PI / 2);
}
export function peakOf(buf) {
  let peak = 0;
  for (let i = 0; i < buf.length; i++) {
    const a = Math.abs(buf[i]);
    if (a > peak) peak = a;
  }
  return peak;
}
export function rmsOf(buf) {
  if (!buf.length) return 0;
  let sum = 0;
  for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
  return Math.sqrt(sum / buf.length);
}
export function meanOf(buf) {
  if (!buf.length) return 0;
  let sum = 0;
  for (let i = 0; i < buf.length; i++) sum += buf[i];
  return sum / buf.length;
}
export function zeroCrossingRate(buf) {
  if (buf.length < 2) return 0;
  let count = 0;
  for (let i = 1; i < buf.length; i++) {
    if ((buf[i - 1] >= 0 && buf[i] < 0) || (buf[i - 1] < 0 && buf[i] >= 0)) count++;
  }
  return count / (buf.length - 1);
}
export function normalizeBuffer(buf, targetPeak = 0.99) {
  const peak = peakOf(buf);
  const out = new Float32Array(buf.length);
  if (peak === 0) return out;
  const g = targetPeak / peak;
  for (let i = 0; i < buf.length; i++) out[i] = buf[i] * g;
  return out;
}
export function applyFadeInOut(buf, fadeSamples) {
  const out = Float32Array.from(buf);
  const n = Math.min(fadeSamples, Math.floor(out.length / 2));
  for (let i = 0; i < n; i++) {
    const g = i / n;
    out[i] *= g;
    out[out.length - 1 - i] *= g;
  }
  return out;
}
export function mixBuffers(buffers, gains = null) {
  let len = 0;
  for (const b of buffers) len = Math.max(len, b.length);
  const out = new Float32Array(len);
  buffers.forEach((b, idx) => {
    const g = gains ? gains[idx] : 1;
    for (let i = 0; i < b.length; i++) out[i] += b[i] * g;
  });
  return out;
}
export function timeToSamples(seconds, sampleRate) {
  return Math.max(0, Math.round(seconds * sampleRate));
}
export function bpmToStepSeconds(bpm, stepsPerBeat = 4) {
  if (!(bpm > 0)) throw new RangeError("bpm must be positive");
  return 60 / bpm / stepsPerBeat;
}
export function noteDivisionSeconds(bpm, division) {
  const table = { "1/1": 4, "1/2": 2, "1/4": 1, "1/8": 0.5, "1/16": 0.25, "1/32": 0.125, "1/8t": 1 / 3, "1/16t": 1 / 6, "1/4d": 1.5, "1/8d": 0.75 };
  const beats = table[division];
  if (beats === undefined) throw new RangeError("unknown division " + division);
  return 60 / bpm * beats;
}
export function validateSampleRate(sr) {
  if (!Number.isFinite(sr) || sr < 8000 || sr > 384000) throw new RangeError("bad sample rate " + sr);
  return sr;
}
export function deepCloneParams(obj) {
  return JSON.parse(JSON.stringify(obj));
}
export function mergeParams(base, override) {
  const out = deepCloneParams(base);
  for (const [key, value] of Object.entries(override || {})) {
    if (value && typeof value === "object" && !Array.isArray(value) && out[key] && typeof out[key] === "object") {
      out[key] = mergeParams(out[key], value);
    } else {
      out[key] = value;
    }
  }
  return out;
}
