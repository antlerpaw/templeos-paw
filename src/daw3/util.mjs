export const TAU = Math.PI * 2;
export function clamp(v, lo, hi) {
  if (!Number.isFinite(v)) return lo;
  return v < lo ? lo : v > hi ? hi : v;
}
export function clamp01(v) {
  return clamp(v, 0, 1);
}
export function lerp(a, b, t) {
  return a + (b - a) * t;
}
export function invLerp(a, b, v) {
  if (a === b) return 0;
  return (v - a) / (b - a);
}
export function remap(v, inLo, inHi, outLo, outHi) {
  return lerp(outLo, outHi, clamp01(invLerp(inLo, inHi, v)));
}
export function dbToGain(db) {
  return Math.pow(10, db / 20);
}
export function gainToDb(gain) {
  if (gain <= 0) return -Infinity;
  return 20 * Math.log10(gain);
}
export function midiToFreq(note, tuningA4 = 440) {
  return tuningA4 * Math.pow(2, (note - 69) / 12);
}
export function freqToMidi(freq, tuningA4 = 440) {
  if (freq <= 0) return -Infinity;
  return 69 + 12 * Math.log2(freq / tuningA4);
}
export function centsToRatio(cents) {
  return Math.pow(2, cents / 1200);
}
export function semitonesToRatio(semitones) {
  return Math.pow(2, semitones / 12);
}
export function ratioToCents(ratio) {
  if (ratio <= 0) return -Infinity;
  return 1200 * Math.log2(ratio);
}
export function noteName(note) {
  const names = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  const n = Math.round(note);
  const octave = Math.floor(n / 12) - 1;
  return names[((n % 12) + 12) % 12] + octave;
}
export function parseNoteName(name) {
  const m = /^([A-Ga-g])([#b]?)(-?\d+)$/.exec(String(name).trim());
  if (!m) throw new Error(`invalid note name: ${name}`);
  const base = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[m[1].toUpperCase()];
  const acc = m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0;
  return (parseInt(m[3], 10) + 1) * 12 + base + acc;
}
export function velocityToGain(velocity, curve = "exponential") {
  const v = clamp01(velocity / 127);
  if (curve === "linear") return v;
  if (curve === "square") return v * v;
  if (curve === "sqrt") return Math.sqrt(v);
  if (curve === "exponential") return v <= 0 ? 0 : Math.pow(v, 1.6);
  throw new Error(`unknown velocity curve: ${curve}`);
}
export function panGains(pan, law = "equalPower") {
  const p = clamp(pan, -1, 1);
  if (law === "linear") return { left: (1 - p) / 2, right: (1 + p) / 2 };
  if (law === "constantPower" || law === "equalPower") {
    const angle = ((p + 1) * Math.PI) / 4;
    return { left: Math.cos(angle), right: Math.sin(angle) };
  }
  if (law === "minus3db") {
    const g = panGains(p, "equalPower");
    return { left: g.left * Math.SQRT1_2 * Math.SQRT2, right: g.right };
  }
  throw new Error(`unknown pan law: ${law}`);
}
export class SeededRng {
  constructor(seed = 123456789) {
    this.state = (seed >>> 0) || 1;
  }
  nextUint() {
    let x = this.state;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.state = x >>> 0;
    return this.state;
  }
  next() {
    return this.nextUint() / 4294967296;
  }
  range(lo, hi) {
    return lo + this.next() * (hi - lo);
  }
  int(lo, hiInclusive) {
    return lo + Math.floor(this.next() * (hiInclusive - lo + 1));
  }
  choice(arr) {
    if (!arr.length) return undefined;
    return arr[Math.floor(this.next() * arr.length)];
  }
  gaussian() {
    let u = 0;
    let v = 0;
    while (u === 0) u = this.next();
    while (v === 0) v = this.next();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(TAU * v);
  }
  shuffle(arr) {
    const out = arr.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }
  reseed(seed) {
    this.state = (seed >>> 0) || 1;
  }
}
export function smoothstep(t) {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
}
export function smootherstep(t) {
  const x = clamp01(t);
  return x * x * x * (x * (x * 6 - 15) + 10);
}
export function raisedCosine(t) {
  return 0.5 - 0.5 * Math.cos(Math.PI * clamp01(t));
}
export function hannWindow(size) {
  const w = new Float32Array(size);
  for (let i = 0; i < size; i++) w[i] = 0.5 - 0.5 * Math.cos((TAU * i) / Math.max(1, size - 1));
  return w;
}
export function hammingWindow(size) {
  const w = new Float32Array(size);
  for (let i = 0; i < size; i++) w[i] = 0.54 - 0.46 * Math.cos((TAU * i) / Math.max(1, size - 1));
  return w;
}
export function blackmanWindow(size) {
  const w = new Float32Array(size);
  for (let i = 0; i < size; i++) {
    const x = (TAU * i) / Math.max(1, size - 1);
    w[i] = 0.42 - 0.5 * Math.cos(x) + 0.08 * Math.cos(2 * x);
  }
  return w;
}
export function tukeyWindow(size, alpha = 0.5) {
  const w = new Float32Array(size);
  const a = clamp01(alpha);
  for (let i = 0; i < size; i++) {
    const x = size <= 1 ? 0 : i / (size - 1);
    if (x < a / 2) w[i] = 0.5 * (1 + Math.cos(Math.PI * (2 * x / a - 1)));
    else if (x > 1 - a / 2) w[i] = 0.5 * (1 + Math.cos(Math.PI * (2 * (x - 1) / a + 1)));
    else w[i] = 1;
  }
  return w;
}
export function windowByName(name, size) {
  if (name === "hann") return hannWindow(size);
  if (name === "hamming") return hammingWindow(size);
  if (name === "blackman") return blackmanWindow(size);
  if (name === "tukey") return tukeyWindow(size);
  if (name === "rect" || name === "rectangular") return new Float32Array(size).fill(1);
  if (name === "triangle") {
    const w = new Float32Array(size);
    for (let i = 0; i < size; i++) w[i] = 1 - Math.abs((2 * i) / Math.max(1, size - 1) - 1);
    return w;
  }
  throw new Error(`unknown window: ${name}`);
}
export function rms(buffer, start = 0, end = buffer.length) {
  let sum = 0;
  let n = 0;
  for (let i = Math.max(0, start); i < Math.min(buffer.length, end); i++) {
    sum += buffer[i] * buffer[i];
    n++;
  }
  return n ? Math.sqrt(sum / n) : 0;
}
export function peak(buffer, start = 0, end = buffer.length) {
  let p = 0;
  for (let i = Math.max(0, start); i < Math.min(buffer.length, end); i++) {
    const a = Math.abs(buffer[i]);
    if (a > p) p = a;
  }
  return p;
}
export function dcOffset(buffer) {
  if (!buffer.length) return 0;
  let sum = 0;
  for (let i = 0; i < buffer.length; i++) sum += buffer[i];
  return sum / buffer.length;
}
export function normalize(buffer, targetPeak = 0.99) {
  const p = peak(buffer);
  const out = new Float32Array(buffer.length);
  if (p === 0) return out;
  const g = targetPeak / p;
  for (let i = 0; i < buffer.length; i++) out[i] = buffer[i] * g;
  return out;
}
export function removeDc(buffer) {
  const dc = dcOffset(buffer);
  const out = new Float32Array(buffer.length);
  for (let i = 0; i < buffer.length; i++) out[i] = buffer[i] - dc;
  return out;
}
export function fadeIn(buffer, samples, curve = "raisedCosine") {
  const out = Float32Array.from(buffer);
  const n = Math.min(samples, out.length);
  for (let i = 0; i < n; i++) {
    const t = n <= 1 ? 1 : i / (n - 1);
    out[i] *= curve === "linear" ? t : raisedCosine(t);
  }
  return out;
}
export function fadeOut(buffer, samples, curve = "raisedCosine") {
  const out = Float32Array.from(buffer);
  const n = Math.min(samples, out.length);
  for (let i = 0; i < n; i++) {
    const t = n <= 1 ? 0 : 1 - i / (n - 1);
    out[out.length - n + i] *= curve === "linear" ? t : raisedCosine(t);
  }
  return out;
}
export function zeroCrossings(buffer, start = 0, end = buffer.length) {
  const out = [];
  for (let i = Math.max(1, start); i < Math.min(buffer.length, end); i++) {
    if ((buffer[i - 1] < 0 && buffer[i] >= 0) || (buffer[i - 1] > 0 && buffer[i] <= 0)) out.push(i);
  }
  return out;
}
export function nearestZeroCrossing(buffer, index, searchRadius = 512) {
  const center = clamp(Math.round(index), 0, buffer.length - 1);
  let best = center;
  let bestScore = Infinity;
  const lo = Math.max(1, center - searchRadius);
  const hi = Math.min(buffer.length - 1, center + searchRadius);
  for (let i = lo; i <= hi; i++) {
    if ((buffer[i - 1] < 0 && buffer[i] >= 0) || (buffer[i - 1] > 0 && buffer[i] <= 0)) {
      const score = Math.abs(i - center) + Math.abs(buffer[i]) * 4;
      if (score < bestScore) {
        bestScore = score;
        best = i;
      }
    }
  }
  return best;
}
export function estimatePitchAutocorrelation(buffer, sampleRate, minFreq = 40, maxFreq = 2000) {
  const minLag = Math.floor(sampleRate / maxFreq);
  const maxLag = Math.min(Math.floor(sampleRate / minFreq), buffer.length - 1);
  if (maxLag <= minLag) return { freq: 0, confidence: 0, lag: 0 };
  let bestLag = 0;
  let bestCorr = -Infinity;
  let energy = 0;
  for (let i = 0; i < buffer.length; i++) energy += buffer[i] * buffer[i];
  if (energy === 0) return { freq: 0, confidence: 0, lag: 0 };
  for (let lag = minLag; lag <= maxLag; lag++) {
    let corr = 0;
    let norm = 0;
    for (let i = 0; i + lag < buffer.length; i++) {
      corr += buffer[i] * buffer[i + lag];
      norm += buffer[i + lag] * buffer[i + lag];
    }
    const normalized = corr / Math.sqrt(Math.max(1e-12, energy * norm));
    if (normalized > bestCorr) {
      bestCorr = normalized;
      bestLag = lag;
    }
  }
  let refinedLag = bestLag;
  if (bestLag > minLag && bestLag < maxLag) {
    const corrAt = (lag) => {
      let c = 0;
      for (let i = 0; i + lag < buffer.length; i++) c += buffer[i] * buffer[i + lag];
      return c;
    };
    const a = corrAt(bestLag - 1);
    const b = corrAt(bestLag);
    const c = corrAt(bestLag + 1);
    const denom = a - 2 * b + c;
    if (denom !== 0) refinedLag = bestLag + (0.5 * (a - c)) / denom;
  }
  return { freq: sampleRate / refinedLag, confidence: clamp01(bestCorr), lag: refinedLag };
}
export function softClip(x, drive = 1) {
  const d = Math.max(0.01, drive);
  return Math.tanh(d * x) / Math.tanh(d);
}
export function hardClip(x, ceiling = 1) {
  return clamp(x, -ceiling, ceiling);
}
export function onePoleCoefficient(cutoffHz, sampleRate) {
  return 1 - Math.exp((-TAU * cutoffHz) / sampleRate);
}
export function secondsToSamples(seconds, sampleRate) {
  return Math.max(0, Math.round(seconds * sampleRate));
}
export function samplesToSeconds(samples, sampleRate) {
  return samples / sampleRate;
}
export function beatsToSeconds(beats, bpm) {
  return (beats * 60) / bpm;
}
export function deepClone(value) {
  if (value === null || typeof value !== "object") return value;
  if (value instanceof Float32Array) return new Float32Array(value);
  if (Array.isArray(value)) return value.map(deepClone);
  const out = {};
  for (const [k, v] of Object.entries(value)) out[k] = deepClone(v);
  return out;
}
export function assertFinite(value, name) {
  if (!Number.isFinite(value)) throw new Error(`${name} must be finite, got ${value}`);
  return value;
}
