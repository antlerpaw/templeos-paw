export const TAU = Math.PI * 2;
export const clamp = (v, lo, hi) => v < lo ? lo : v > hi ? hi : v;
export const clamp01 = (v) => clamp(v, 0, 1);
export const lerp = (a, b, t) => a + (b - a) * t;
export const invLerp = (a, b, v) => b === a ? 0 : (v - a) / (b - a);
export const mapRange = (v, a, b, c, d) => lerp(c, d, clamp01(invLerp(a, b, v)));
export const dbToGain = (db) => Math.pow(10, db / 20);
export const gainToDb = (g) => g <= 0 ? -Infinity : 20 * Math.log10(g);
export const centsToRatio = (c) => Math.pow(2, c / 1200);
export const ratioToCents = (r) => 1200 * Math.log2(r);
export const midiToFreq = (m, a4 = 440) => a4 * Math.pow(2, (m - 69) / 12);
export const freqToMidi = (f, a4 = 440) => 69 + 12 * Math.log2(f / a4);
export const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
export const NOTE_NAMES_FLAT = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];
export function midiNoteName(midi, flat = false) {
  const pc = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  return (flat ? NOTE_NAMES_FLAT[pc] : NOTE_NAMES[pc]) + octave;
}
export function parseNoteName(name) {
  const m = /^([A-Ga-g])([#b♯♭x]?)(-?\d+)$/.exec(String(name).trim());
  if (!m) throw new Error(`invalid note name: ${name}`);
  const base = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[m[1].toUpperCase()];
  let acc = 0;
  if (m[2] === "#" || m[2] === "♯") acc = 1;
  if (m[2] === "b" || m[2] === "♭") acc = -1;
  if (m[2] === "x") acc = 2;
  return (parseInt(m[3], 10) + 1) * 12 + base + acc;
}
export function isBlackKey(midi) {
  return [1, 3, 6, 8, 10].includes(((midi % 12) + 12) % 12);
}
export class Rng {
  constructor(seed = 1) {
    this.state = (seed >>> 0) || 0x9e3779b9;
  }
  nextUint() {
    let x = this.state;
    x ^= x << 13; x >>>= 0;
    x ^= x >> 17;
    x ^= x << 5; x >>>= 0;
    this.state = x;
    return x;
  }
  next() { return this.nextUint() / 4294967296; }
  range(lo, hi) { return lo + this.next() * (hi - lo); }
  int(lo, hi) { return lo + Math.floor(this.next() * (hi - lo + 1)); }
  pick(arr) { return arr[Math.floor(this.next() * arr.length)]; }
  gaussian() {
    let u = 0, v = 0;
    while (u === 0) u = this.next();
    while (v === 0) v = this.next();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(TAU * v);
  }
  shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
}
export function smoothstep(t) {
  t = clamp01(t);
  return t * t * (3 - 2 * t);
}
export function smootherstep(t) {
  t = clamp01(t);
  return t * t * t * (t * (t * 6 - 15) + 10);
}
export function expDecayCoeff(timeConstantSec, sampleRate) {
  if (timeConstantSec <= 0) return 0;
  return Math.exp(-1 / (timeConstantSec * sampleRate));
}
export function t60ToCoeff(t60, sampleRate) {
  return Math.pow(10, -3 / (t60 * sampleRate));
}
export class OnePole {
  constructor(sampleRate, cutoffHz = 1000) {
    this.sampleRate = sampleRate;
    this.y = 0;
    this.setCutoff(cutoffHz);
  }
  setCutoff(hz) {
    this.a = 1 - Math.exp(-TAU * clamp(hz, 1, this.sampleRate / 2) / this.sampleRate);
  }
  process(x) {
    this.y += this.a * (x - this.y);
    return this.y;
  }
  reset() { this.y = 0; }
}
export class Biquad {
  constructor(sampleRate) {
    this.sampleRate = sampleRate;
    this.b0 = 1; this.b1 = 0; this.b2 = 0; this.a1 = 0; this.a2 = 0;
    this.x1 = 0; this.x2 = 0; this.y1 = 0; this.y2 = 0;
    this.type = "identity";
  }
  setCoeffs(b0, b1, b2, a0, a1, a2, type) {
    this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0;
    this.a1 = a1 / a0; this.a2 = a2 / a0;
    this.type = type || this.type;
    return this;
  }
  design(type, freq, q = 0.7071, gainDb = 0) {
    const w = TAU * clamp(freq, 10, this.sampleRate * 0.49) / this.sampleRate;
    const cos = Math.cos(w), sin = Math.sin(w);
    const alpha = sin / (2 * Math.max(0.05, q));
    const A = dbToGain(gainDb / 2);
    let b0, b1, b2, a0, a1, a2;
    switch (type) {
      case "lowpass":
        b0 = (1 - cos) / 2; b1 = 1 - cos; b2 = (1 - cos) / 2;
        a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha; break;
      case "highpass":
        b0 = (1 + cos) / 2; b1 = -(1 + cos); b2 = (1 + cos) / 2;
        a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha; break;
      case "bandpass":
        b0 = alpha; b1 = 0; b2 = -alpha;
        a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha; break;
      case "notch":
        b0 = 1; b1 = -2 * cos; b2 = 1;
        a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha; break;
      case "peaking":
        b0 = 1 + alpha * A; b1 = -2 * cos; b2 = 1 - alpha * A;
        a0 = 1 + alpha / A; a1 = -2 * cos; a2 = 1 - alpha / A; break;
      case "lowshelf": {
        const s = 2 * Math.sqrt(A) * alpha;
        b0 = A * ((A + 1) - (A - 1) * cos + s);
        b1 = 2 * A * ((A - 1) - (A + 1) * cos);
        b2 = A * ((A + 1) - (A - 1) * cos - s);
        a0 = (A + 1) + (A - 1) * cos + s;
        a1 = -2 * ((A - 1) + (A + 1) * cos);
        a2 = (A + 1) + (A - 1) * cos - s; break;
      }
      case "highshelf": {
        const s = 2 * Math.sqrt(A) * alpha;
        b0 = A * ((A + 1) + (A - 1) * cos + s);
        b1 = -2 * A * ((A - 1) + (A + 1) * cos);
        b2 = A * ((A + 1) + (A - 1) * cos - s);
        a0 = (A + 1) - (A - 1) * cos + s;
        a1 = 2 * ((A - 1) - (A + 1) * cos);
        a2 = (A + 1) - (A - 1) * cos - s; break;
      }
      case "allpass":
        b0 = 1 - alpha; b1 = -2 * cos; b2 = 1 + alpha;
        a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha; break;
      default:
        throw new Error(`unknown biquad type: ${type}`);
    }
    return this.setCoeffs(b0, b1, b2, a0, a1, a2, type);
  }
  process(x) {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2
      - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1; this.x1 = x;
    this.y2 = this.y1; this.y1 = y;
    return y;
  }
  processBlock(buf, offset = 0, length = buf.length - offset) {
    for (let i = 0; i < length; i++) buf[offset + i] = this.process(buf[offset + i]);
    return buf;
  }
  magnitudeAt(freq) {
    const w = TAU * freq / this.sampleRate;
    const cw = Math.cos(w), sw = Math.sin(w);
    const c2 = Math.cos(2 * w), s2 = Math.sin(2 * w);
    const nr = this.b0 + this.b1 * cw + this.b2 * c2;
    const ni = -(this.b1 * sw + this.b2 * s2);
    const dr = 1 + this.a1 * cw + this.a2 * c2;
    const di = -(this.a1 * sw + this.a2 * s2);
    return Math.hypot(nr, ni) / Math.max(1e-12, Math.hypot(dr, di));
  }
  reset() { this.x1 = this.x2 = this.y1 = this.y2 = 0; }
}
export function nextPow2(n) {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}
export function fft(re, im, inverse = false) {
  const n = re.length;
  if (n !== im.length) throw new Error("fft: re/im length mismatch");
  if (n < 1 || (n & (n - 1)) !== 0) throw new Error("fft: length must be power of two");
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (inverse ? TAU : -TAU) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    const half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cwr = 1, cwi = 0;
      for (let k = 0; k < half; k++) {
        const ur = re[i + k], ui = im[i + k];
        const vr = re[i + k + half] * cwr - im[i + k + half] * cwi;
        const vi = re[i + k + half] * cwi + im[i + k + half] * cwr;
        re[i + k] = ur + vr; im[i + k] = ui + vi;
        re[i + k + half] = ur - vr; im[i + k + half] = ui - vi;
        const nwr = cwr * wr - cwi * wi;
        cwi = cwr * wi + cwi * wr;
        cwr = nwr;
      }
    }
  }
  if (inverse) {
    for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
  }
  return { re, im };
}
export function fftConvolve(signal, impulse) {
  const n = nextPow2(signal.length + impulse.length - 1);
  const sr = new Float64Array(n), si = new Float64Array(n);
  const ir = new Float64Array(n), ii = new Float64Array(n);
  sr.set(signal); ir.set(impulse);
  fft(sr, si); fft(ir, ii);
  for (let i = 0; i < n; i++) {
    const r = sr[i] * ir[i] - si[i] * ii[i];
    const j = sr[i] * ii[i] + si[i] * ir[i];
    sr[i] = r; si[i] = j;
  }
  fft(sr, si, true);
  return Float32Array.from(sr.subarray(0, signal.length + impulse.length - 1));
}
export function directConvolve(signal, impulse) {
  const out = new Float32Array(signal.length + impulse.length - 1);
  for (let i = 0; i < signal.length; i++) {
    if (signal[i] === 0) continue;
    for (let j = 0; j < impulse.length; j++) out[i + j] += signal[i] * impulse[j];
  }
  return out;
}
export class RingBuffer {
  constructor(capacity) {
    this.capacity = capacity;
    this.buf = new Float32Array(capacity);
    this.writePos = 0;
    this.filled = 0;
  }
  push(x) {
    this.buf[this.writePos] = x;
    this.writePos = (this.writePos + 1) % this.capacity;
    if (this.filled < this.capacity) this.filled++;
  }
  readAgo(delay) {
    if (delay >= this.filled) return 0;
    const idx = (this.writePos - 1 - delay + this.capacity * 2) % this.capacity;
    return this.buf[idx];
  }
  clear() { this.buf.fill(0); this.writePos = 0; this.filled = 0; }
}
export function peakOf(buf) {
  let p = 0;
  for (let i = 0; i < buf.length; i++) p = Math.max(p, Math.abs(buf[i]));
  return p;
}
export function rmsOf(buf) {
  if (!buf.length) return 0;
  let s = 0;
  for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
  return Math.sqrt(s / buf.length);
}
export function normalizePeak(buf, target = 0.95) {
  const p = peakOf(buf);
  if (p <= 0) return buf;
  const g = target / p;
  for (let i = 0; i < buf.length; i++) buf[i] *= g;
  return buf;
}
export function fadeInOut(buf, fadeSamples) {
  const n = Math.min(fadeSamples, Math.floor(buf.length / 2));
  for (let i = 0; i < n; i++) {
    const g = 0.5 - 0.5 * Math.cos(Math.PI * i / n);
    buf[i] *= g;
    buf[buf.length - 1 - i] *= g;
  }
  return buf;
}
export function softClip(x, drive = 1) {
  return Math.tanh(x * drive) / Math.tanh(drive);
}
export function median(arr) {
  if (!arr.length) return 0;
  const s = arr.slice().sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}
export function mean(arr) {
  return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;
}
export function stddev(arr) {
  if (arr.length < 2) return 0;
  const m = mean(arr);
  return Math.sqrt(arr.reduce((a, b) => a + (b - m) * (b - m), 0) / (arr.length - 1));
}
export function quantize(value, grid) {
  return Math.round(value / grid) * grid;
}
export function velocityCurve(v, curve = "linear", amount = 1) {
  const x = clamp01(v);
  let y;
  switch (curve) {
    case "linear": y = x; break;
    case "soft": y = Math.pow(x, 1.6); break;
    case "hard": y = Math.pow(x, 0.6); break;
    case "s-curve": y = smoothstep(x); break;
    case "exp": y = (Math.exp(2.5 * x) - 1) / (Math.exp(2.5) - 1); break;
    case "log": y = Math.log1p(9 * x) / Math.log(10); break;
    default: throw new Error(`unknown velocity curve: ${curve}`);
  }
  return clamp01(lerp(x, y, clamp01(amount)));
}
export const DYNAMICS = {
  pppp: 8, ppp: 16, pp: 32, p: 48, mp: 64, mf: 80, f: 96, ff: 112, fff: 124, ffff: 127,
  sfz: 118, fp: 104, sf: 112, rfz: 108,
};
export function dynamicToVelocity(name) {
  const v = DYNAMICS[String(name).toLowerCase()];
  if (v === undefined) throw new Error(`unknown dynamic: ${name}`);
  return v;
}
export function assertFinite(value, label) {
  if (!Number.isFinite(value)) throw new Error(`${label} must be finite, got ${value}`);
  return value;
}
export function deepFreeze(obj) {
  if (obj && typeof obj === "object" && !Object.isFrozen(obj)) {
    Object.freeze(obj);
    for (const v of Object.values(obj)) deepFreeze(v);
  }
  return obj;
}
export function mergeDefaults(defaults, overrides = {}) {
  const out = { ...defaults };
  for (const [k, v] of Object.entries(overrides)) {
    if (v === undefined) continue;
    if (v && typeof v === "object" && !Array.isArray(v) && defaults[k] && typeof defaults[k] === "object") {
      out[k] = mergeDefaults(defaults[k], v);
    } else out[k] = v;
  }
  return out;
}
