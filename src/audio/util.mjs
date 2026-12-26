export function clamp(v, lo, hi) {
  if (!Number.isFinite(v)) throw new TypeError(`expected finite number, got ${v}`);
  return v < lo ? lo : v > hi ? hi : v;
}
export function clamp01(v) { return clamp(v, 0, 1); }
export function lerp(a, b, t) { return a + (b - a) * t; }
export function invLerp(a, b, v) {
  if (a === b) throw new RangeError('invLerp range is empty');
  return (v - a) / (b - a);
}
export function dbToGain(db) {
  if (!Number.isFinite(db)) throw new TypeError('db must be finite');
  return Math.pow(10, db / 20);
}
export function gainToDb(gain) {
  if (!(gain > 0)) return -Infinity;
  return 20 * Math.log10(gain);
}
export function assertSampleRate(sr) {
  if (!Number.isInteger(sr) || sr < 1000 || sr > 384000) {
    throw new RangeError(`invalid sample rate ${sr}`);
  }
  return sr;
}
export function assertFinite(v, name) {
  if (!Number.isFinite(v)) throw new TypeError(`${name} must be finite`);
  return v;
}
export function secondsToSamples(seconds, sampleRate) {
  assertSampleRate(sampleRate);
  if (!(seconds >= 0)) throw new RangeError('seconds must be >= 0');
  return Math.round(seconds * sampleRate);
}
export function samplesToSeconds(samples, sampleRate) {
  assertSampleRate(sampleRate);
  return samples / sampleRate;
}
export function makeBuffer(length) {
  if (!Number.isInteger(length) || length < 0) throw new RangeError('bad length');
  return new Float32Array(length);
}
export function copyBuffer(src) {
  const out = new Float32Array(src.length);
  out.set(src);
  return out;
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
  if (buf.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
  return Math.sqrt(sum / buf.length);
}
export function dcOffset(buf) {
  if (buf.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < buf.length; i++) sum += buf[i];
  return sum / buf.length;
}
export function removeDc(buf) {
  const dc = dcOffset(buf);
  const out = copyBuffer(buf);
  for (let i = 0; i < out.length; i++) out[i] -= dc;
  return out;
}
export function normalize(buf, targetPeak = 0.99) {
  const peak = peakOf(buf);
  const out = copyBuffer(buf);
  if (peak === 0) return out;
  const g = targetPeak / peak;
  for (let i = 0; i < out.length; i++) out[i] *= g;
  return out;
}
export function softClipSample(x, drive = 1) {
  return Math.tanh(x * drive) / Math.tanh(drive);
}
export function hardClipSample(x, ceiling = 1) {
  return clamp(x, -ceiling, ceiling);
}
export function fadeIn(buf, samples) {
  const n = Math.min(samples, buf.length);
  for (let i = 0; i < n; i++) buf[i] *= i / Math.max(1, n - 1);
  return buf;
}
export function fadeOut(buf, samples) {
  const n = Math.min(samples, buf.length);
  const start = buf.length - n;
  for (let i = 0; i < n; i++) {
    buf[start + i] *= 1 - i / Math.max(1, n - 1);
  }
  return buf;
}
export function crossfade(a, b, curve = 'equalPower') {
  if (a.length !== b.length) throw new RangeError('crossfade lengths differ');
  const out = new Float32Array(a.length);
  for (let i = 0; i < a.length; i++) {
    const t = a.length <= 1 ? 0 : i / (a.length - 1);
    let ga;
    let gb;
    if (curve === 'linear') { ga = 1 - t; gb = t; }
    else if (curve === 'equalPower') {
      ga = Math.cos(t * Math.PI / 2);
      gb = Math.sin(t * Math.PI / 2);
    } else if (curve === 'sCurve') {
      gb = t * t * (3 - 2 * t);
      ga = 1 - gb;
    } else throw new RangeError(`unknown crossfade curve ${curve}`);
    out[i] = a[i] * ga + b[i] * gb;
  }
  return out;
}
export function mixInto(dst, src, gain = 1, offset = 0) {
  if (offset < 0) throw new RangeError('offset must be >= 0');
  const n = Math.min(src.length, dst.length - offset);
  for (let i = 0; i < n; i++) dst[offset + i] += src[i] * gain;
  return dst;
}
export function seededRandom(seed = 1) {
  let state = (seed >>> 0) || 0x9e3779b9;
  return function next() {
    state ^= state << 13; state >>>= 0;
    state ^= state >> 17;
    state ^= state << 5; state >>>= 0;
    return state / 4294967296;
  };
}
export function whiteNoiseSample(rand) { return rand() * 2 - 1; }
export class PinkNoise {
  constructor(seed = 7) {
    this.rand = seededRandom(seed);
    this.b0 = 0; this.b1 = 0; this.b2 = 0;
    this.b3 = 0; this.b4 = 0; this.b5 = 0; this.b6 = 0;
  }
  next() {
    const white = whiteNoiseSample(this.rand);
    this.b0 = 0.99886 * this.b0 + white * 0.0555179;
    this.b1 = 0.99332 * this.b1 + white * 0.0750759;
    this.b2 = 0.96900 * this.b2 + white * 0.1538520;
    this.b3 = 0.86650 * this.b3 + white * 0.3104856;
    this.b4 = 0.55000 * this.b4 + white * 0.5329522;
    this.b5 = -0.7616 * this.b5 - white * 0.0168980;
    const pink = this.b0 + this.b1 + this.b2 + this.b3 +
      this.b4 + this.b5 + this.b6 + white * 0.5362;
    this.b6 = white * 0.115926;
    return pink * 0.11;
  }
  render(length) {
    const out = new Float32Array(length);
    for (let i = 0; i < length; i++) out[i] = this.next();
    return out;
  }
  reset(seed = 7) {
    this.rand = seededRandom(seed);
    this.b0 = this.b1 = this.b2 = this.b3 = 0;
    this.b4 = this.b5 = this.b6 = 0;
  }
}
export class BrownNoise {
  constructor(seed = 11, leak = 0.998) {
    this.rand = seededRandom(seed);
    this.value = 0;
    this.leak = clamp(leak, 0.9, 0.9999);
  }
  next() {
    this.value = this.leak * this.value +
      whiteNoiseSample(this.rand) * 0.02;
    return clamp(this.value * 3.5, -1, 1);
  }
  render(length) {
    const out = new Float32Array(length);
    for (let i = 0; i < length; i++) out[i] = this.next();
    return out;
  }
}
export function interleave(left, right) {
  if (left.length !== right.length) throw new RangeError('channel lengths differ');
  const out = new Float32Array(left.length * 2);
  for (let i = 0; i < left.length; i++) {
    out[i * 2] = left[i];
    out[i * 2 + 1] = right[i];
  }
  return out;
}
export function deinterleave(buf, channels = 2) {
  if (buf.length % channels !== 0) throw new RangeError('buffer not frame aligned');
  const frames = buf.length / channels;
  const out = [];
  for (let c = 0; c < channels; c++) out.push(new Float32Array(frames));
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < channels; c++) out[c][i] = buf[i * channels + c];
  }
  return out;
}
export function monoToStereo(mono) {
  return { left: copyBuffer(mono), right: copyBuffer(mono) };
}
export function stereoToMono(left, right) {
  if (left.length !== right.length) throw new RangeError('channel lengths differ');
  const out = new Float32Array(left.length);
  for (let i = 0; i < left.length; i++) out[i] = (left[i] + right[i]) * 0.5;
  return out;
}
export function panLawGains(pan, law = 'equalPower') {
  const p = clamp(pan, -1, 1);
  if (law === 'linear') return { left: (1 - p) / 2, right: (1 + p) / 2 };
  if (law === 'constantPower' || law === 'equalPower') {
    const angle = (p + 1) * Math.PI / 4;
    return { left: Math.cos(angle), right: Math.sin(angle) };
  }
  if (law === 'minus3db') {
    const angle = (p + 1) * Math.PI / 4;
    return { left: Math.cos(angle), right: Math.sin(angle) };
  }
  throw new RangeError(`unknown pan law ${law}`);
}
export function applyPan(mono, pan) {
  const { left, right } = panLawGains(pan);
  const l = new Float32Array(mono.length);
  const r = new Float32Array(mono.length);
  for (let i = 0; i < mono.length; i++) {
    l[i] = mono[i] * left;
    r[i] = mono[i] * right;
  }
  return { left: l, right: r };
}
export function zeroCrossingRate(buf) {
  if (buf.length < 2) return 0;
  let crossings = 0;
  for (let i = 1; i < buf.length; i++) {
    if ((buf[i - 1] >= 0 && buf[i] < 0) ||
        (buf[i - 1] < 0 && buf[i] >= 0)) crossings++;
  }
  return crossings / (buf.length - 1);
}
export function estimateFrequencyZcr(buf, sampleRate) {
  return zeroCrossingRate(buf) * sampleRate / 2;
}
export function reverseBuffer(buf) {
  const out = new Float32Array(buf.length);
  for (let i = 0; i < buf.length; i++) out[i] = buf[buf.length - 1 - i];
  return out;
}
export function sliceBuffer(buf, start, end) {
  const s = clamp(Math.floor(start), 0, buf.length);
  const e = clamp(Math.floor(end), s, buf.length);
  return buf.slice(s, e);
}
export function concatBuffers(buffers) {
  let total = 0;
  for (const b of buffers) total += b.length;
  const out = new Float32Array(total);
  let pos = 0;
  for (const b of buffers) { out.set(b, pos); pos += b.length; }
  return out;
}
export function resampleLinear(buf, fromRate, toRate) {
  assertSampleRate(fromRate); assertSampleRate(toRate);
  if (fromRate === toRate) return copyBuffer(buf);
  const outLen = Math.round(buf.length * toRate / fromRate);
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = i * fromRate / toRate;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const a = buf[Math.min(idx, buf.length - 1)] || 0;
    const b = buf[Math.min(idx + 1, buf.length - 1)] || 0;
    out[i] = lerp(a, b, frac);
  }
  return out;
}
