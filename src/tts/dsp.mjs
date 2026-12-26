// Small zero-dependency DSP toolkit for formant synthesis:
// resonators, biquads, deterministic noise, envelopes, analysis.

export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function smoothstep(t) {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}

export function cosineEase(t) {
  const x = clamp(t, 0, 1);
  return 0.5 - 0.5 * Math.cos(Math.PI * x);
}

export function dbToGain(db) {
  return Math.pow(10, db / 20);
}

export function gainToDb(gain) {
  if (!(gain > 0)) return -Infinity;
  return 20 * Math.log10(gain);
}

export function midiToHz(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function hzToMidi(hz) {
  return 69 + 12 * Math.log2(hz / 440);
}

export function semitonesToRatio(semitones) {
  return Math.pow(2, semitones / 12);
}

// Deterministic PRNG so synthesis is reproducible run to run.
export function mulberry32(seed = 0x9e3779b9) {
  let state = seed >>> 0;
  return function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class NoiseGenerator {
  constructor(seed = 1234567) {
    this.random = mulberry32(seed);
    this.pinkState = [0, 0, 0, 0, 0, 0, 0];
    this.brownState = 0;
    this.lastWhite = 0;
  }

  reset(seed = 1234567) {
    this.random = mulberry32(seed);
    this.pinkState.fill(0);
    this.brownState = 0;
    this.lastWhite = 0;
  }

  white() {
    return this.random() * 2 - 1;
  }

  // Paul Kellet's pink-noise approximation.
  pink() {
    const white = this.white();
    const b = this.pinkState;
    b[0] = 0.99886 * b[0] + white * 0.0555179;
    b[1] = 0.99332 * b[1] + white * 0.0750759;
    b[2] = 0.969 * b[2] + white * 0.153852;
    b[3] = 0.8665 * b[3] + white * 0.3104856;
    b[4] = 0.55 * b[4] + white * 0.5329522;
    b[5] = -0.7616 * b[5] - white * 0.016898;
    const out = b[0] + b[1] + b[2] + b[3] + b[4] + b[5] + b[6] + white * 0.5362;
    b[6] = white * 0.115926;
    return out * 0.11;
  }

  brown() {
    const white = this.white();
    this.brownState = (this.brownState + 0.02 * white) / 1.02;
    return this.brownState * 3.5;
  }

  // Blue-ish noise: emphasised high frequencies, good for /s/.
  blue() {
    const white = this.white();
    const out = white - this.lastWhite;
    this.lastWhite = white;
    return out * 0.6;
  }
}

// Klatt two-pole digital resonator: y = A*x + B*y[n-1] + C*y[n-2].
export class Resonator {
  constructor(sampleRate = 22050) {
    this.sampleRate = sampleRate;
    this.y1 = 0;
    this.y2 = 0;
    this.a = 1;
    this.b = 0;
    this.c = 0;
    this.set(500, 100);
  }

  set(freqHz, bandwidthHz) {
    const sr = this.sampleRate;
    const f = clamp(freqHz, 60, sr * 0.48);
    const bw = clamp(bandwidthHz, 25, 900);
    const r = Math.exp((-Math.PI * bw) / sr);
    const theta = (2 * Math.PI * f) / sr;
    this.c = -(r * r);
    this.b = 2 * r * Math.cos(theta);
    this.a = 1 - this.b - this.c;
    this.freq = f;
    this.bandwidth = bw;
    return this;
  }

  process(x) {
    const y = this.a * x + this.b * this.y1 + this.c * this.y2;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }

  reset() {
    this.y1 = 0;
    this.y2 = 0;
  }
}

// Antiresonator (zero pair) used for the nasal side-branch notch.
export class Antiresonator {
  constructor(sampleRate = 22050) {
    this.sampleRate = sampleRate;
    this.x1 = 0;
    this.x2 = 0;
    this.a0 = 1;
    this.a1 = 0;
    this.a2 = 0;
    this.set(1000, 200);
  }

  set(freqHz, bandwidthHz) {
    const sr = this.sampleRate;
    const f = clamp(freqHz, 60, sr * 0.48);
    const bw = clamp(bandwidthHz, 40, 1200);
    const r = Math.exp((-Math.PI * bw) / sr);
    const theta = (2 * Math.PI * f) / sr;
    this.a0 = 1;
    this.a1 = -2 * r * Math.cos(theta);
    this.a2 = r * r;
    const norm = 1 + this.a1 + this.a2;
    if (Math.abs(norm) > 1e-9) {
      this.a0 /= norm;
      this.a1 /= norm;
      this.a2 /= norm;
    }
    return this;
  }

  process(x) {
    const y = this.a0 * x + this.a1 * this.x1 + this.a2 * this.x2;
    this.x2 = this.x1;
    this.x1 = x;
    return y;
  }

  reset() {
    this.x1 = 0;
    this.x2 = 0;
  }
}

export class Biquad {
  constructor(sampleRate = 22050) {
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

  _set(b0, b1, b2, a0, a1, a2) {
    this.b0 = b0 / a0;
    this.b1 = b1 / a0;
    this.b2 = b2 / a0;
    this.a1 = a1 / a0;
    this.a2 = a2 / a0;
    return this;
  }

  lowpass(freqHz, q = 0.7071) {
    const w = (2 * Math.PI * clamp(freqHz, 40, this.sampleRate * 0.48)) / this.sampleRate;
    const alpha = Math.sin(w) / (2 * q);
    const cos = Math.cos(w);
    return this._set((1 - cos) / 2, 1 - cos, (1 - cos) / 2, 1 + alpha, -2 * cos, 1 - alpha);
  }

  highpass(freqHz, q = 0.7071) {
    const w = (2 * Math.PI * clamp(freqHz, 40, this.sampleRate * 0.48)) / this.sampleRate;
    const alpha = Math.sin(w) / (2 * q);
    const cos = Math.cos(w);
    return this._set((1 + cos) / 2, -(1 + cos), (1 + cos) / 2, 1 + alpha, -2 * cos, 1 - alpha);
  }

  bandpass(freqHz, q = 1) {
    const w = (2 * Math.PI * clamp(freqHz, 40, this.sampleRate * 0.48)) / this.sampleRate;
    const alpha = Math.sin(w) / (2 * q);
    const cos = Math.cos(w);
    return this._set(alpha, 0, -alpha, 1 + alpha, -2 * cos, 1 - alpha);
  }

  peaking(freqHz, q, gainDb) {
    const w = (2 * Math.PI * clamp(freqHz, 40, this.sampleRate * 0.48)) / this.sampleRate;
    const alpha = Math.sin(w) / (2 * q);
    const cos = Math.cos(w);
    const a = dbToGain(gainDb / 2);
    return this._set(
      1 + alpha * a, -2 * cos, 1 - alpha * a,
      1 + alpha / a, -2 * cos, 1 - alpha / a,
    );
  }

  process(x) {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2
      - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = x;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }

  reset() {
    this.x1 = 0;
    this.x2 = 0;
    this.y1 = 0;
    this.y2 = 0;
  }
}

export class OnePole {
  constructor(sampleRate = 22050) {
    this.sampleRate = sampleRate;
    this.state = 0;
    this.coeff = 0.5;
  }

  setLowpass(freqHz) {
    const w = (2 * Math.PI * clamp(freqHz, 20, this.sampleRate * 0.48)) / this.sampleRate;
    this.coeff = 1 - Math.exp(-w);
    return this;
  }

  process(x) {
    this.state += this.coeff * (x - this.state);
    return this.state;
  }

  reset() {
    this.state = 0;
  }
}

export class DcBlocker {
  constructor(sampleRate = 22050, cutoffHz = 35) {
    this.r = Math.exp((-2 * Math.PI * cutoffHz) / sampleRate);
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

// Raised-cosine attack/release envelope value at position t in [0,1].
export function envelopeAt(t, attack = 0.12, release = 0.18) {
  if (t <= 0 || t >= 1) return t === 0 || t === 1 ? 0 : 0;
  if (t < attack) return 0.5 - 0.5 * Math.cos((Math.PI * t) / attack);
  if (t > 1 - release) {
    const u = (1 - t) / release;
    return 0.5 - 0.5 * Math.cos(Math.PI * u);
  }
  return 1;
}

export function applyFades(samples, sampleRate, fadeInMs = 5, fadeOutMs = 8) {
  const fadeIn = Math.min(samples.length, Math.round((fadeInMs / 1000) * sampleRate));
  const fadeOut = Math.min(samples.length, Math.round((fadeOutMs / 1000) * sampleRate));
  for (let i = 0; i < fadeIn; i++) {
    samples[i] *= 0.5 - 0.5 * Math.cos((Math.PI * i) / Math.max(1, fadeIn));
  }
  for (let i = 0; i < fadeOut; i++) {
    const idx = samples.length - 1 - i;
    samples[idx] *= 0.5 - 0.5 * Math.cos((Math.PI * i) / Math.max(1, fadeOut));
  }
  return samples;
}

export function peak(samples) {
  let p = 0;
  for (let i = 0; i < samples.length; i++) {
    const a = Math.abs(samples[i]);
    if (a > p) p = a;
  }
  return p;
}

export function rms(samples, start = 0, end = samples.length) {
  const lo = Math.max(0, start);
  const hi = Math.min(samples.length, end);
  if (hi <= lo) return 0;
  let sum = 0;
  for (let i = lo; i < hi; i++) sum += samples[i] * samples[i];
  return Math.sqrt(sum / (hi - lo));
}

export function zeroCrossingRate(samples, sampleRate = 22050) {
  if (samples.length < 2) return 0;
  let crossings = 0;
  for (let i = 1; i < samples.length; i++) {
    if ((samples[i - 1] >= 0 && samples[i] < 0)
      || (samples[i - 1] < 0 && samples[i] >= 0)) crossings++;
  }
  return crossings / (samples.length / sampleRate);
}

export function normalizePeak(samples, targetPeak = 0.89) {
  const p = peak(samples);
  if (p <= 1e-9) return samples;
  const gain = targetPeak / p;
  for (let i = 0; i < samples.length; i++) samples[i] *= gain;
  return samples;
}

export function normalizeRms(samples, targetRms = 0.18, maxPeak = 0.95) {
  const r = rms(samples);
  if (r <= 1e-9) return samples;
  let gain = targetRms / r;
  const p = peak(samples);
  if (p * gain > maxPeak) gain = maxPeak / p;
  for (let i = 0; i < samples.length; i++) samples[i] *= gain;
  return samples;
}

export function softClip(x, drive = 1) {
  const v = x * drive;
  return v / (1 + Math.abs(v));
}

export function applyGainDb(samples, db) {
  const g = dbToGain(db);
  for (let i = 0; i < samples.length; i++) samples[i] *= g;
  return samples;
}

export function mixInto(target, source, offset = 0, gain = 1) {
  const end = Math.min(target.length, offset + source.length);
  for (let i = Math.max(0, offset); i < end; i++) {
    target[i] += source[i - offset] * gain;
  }
  return target;
}

export function concatSamples(chunks) {
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Float32Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

// Linear-interpolation resampler; adequate for preview/sample-rate export.
export function resample(samples, fromRate, toRate) {
  if (fromRate === toRate) return Float32Array.from(samples);
  if (!(fromRate > 0 && toRate > 0)) throw new RangeError('sample rates must be positive');
  const ratio = toRate / fromRate;
  const outLen = Math.max(1, Math.round(samples.length * ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const srcPos = i / ratio;
    const idx = Math.floor(srcPos);
    const frac = srcPos - idx;
    const a = samples[Math.min(idx, samples.length - 1)] ?? 0;
    const b = samples[Math.min(idx + 1, samples.length - 1)] ?? 0;
    out[i] = a + (b - a) * frac;
  }
  return out;
}

// Goertzel magnitude at one frequency; used for formant checks in tests.
export function goertzelMagnitude(samples, sampleRate, freqHz) {
  const n = samples.length;
  if (n === 0) return 0;
  const w = (2 * Math.PI * freqHz) / sampleRate;
  const coeff = 2 * Math.cos(w);
  let s1 = 0;
  let s2 = 0;
  for (let i = 0; i < n; i++) {
    const window = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / Math.max(1, n - 1));
    const s0 = samples[i] * window + coeff * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  const power = s1 * s1 + s2 * s2 - coeff * s1 * s2;
  return Math.sqrt(Math.max(0, power)) / n;
}

// Autocorrelation pitch estimate over a window; returns 0 if unvoiced.
export function estimatePitch(samples, sampleRate, minHz = 60, maxHz = 500) {
  const n = samples.length;
  if (n < sampleRate / maxHz * 2) return 0;
  const minLag = Math.floor(sampleRate / maxHz);
  const maxLag = Math.min(n - 1, Math.ceil(sampleRate / minHz));
  let bestLag = 0;
  let bestCorr = 0;
  let energy = 0;
  for (let i = 0; i < n; i++) energy += samples[i] * samples[i];
  if (energy <= 1e-9) return 0;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let corr = 0;
    let norm = 0;
    for (let i = 0; i + lag < n; i++) {
      corr += samples[i] * samples[i + lag];
      norm += samples[i + lag] * samples[i + lag];
    }
    const value = norm > 0 ? corr / Math.sqrt(energy * norm) : 0;
    if (value > bestCorr) {
      bestCorr = value;
      bestLag = lag;
    }
  }
  if (bestCorr < 0.35 || bestLag === 0) return 0;
  return sampleRate / bestLag;
}

// TPDF dither + quantize to signed 16-bit integers.
export function quantizePcm16(samples, seed = 987654) {
  const random = mulberry32(seed);
  const out = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const dither = (random() - random()) / 32768;
    const v = clamp(samples[i] + dither, -1, 1);
    out[i] = Math.round(v * 32767);
  }
  return out;
}

export function analyzeSamples(samples, sampleRate = 22050) {
  return {
    samples: samples.length,
    durationMs: (samples.length / sampleRate) * 1000,
    peak: peak(samples),
    rms: rms(samples),
    rmsDb: gainToDb(rms(samples)),
    zeroCrossingRate: zeroCrossingRate(samples, sampleRate),
    dcOffset: samples.length
      ? samples.reduce((a, b) => a + b, 0) / samples.length
      : 0,
    silenceRatio: samples.length
      ? samples.filter((v) => Math.abs(v) < 0.001).length / samples.length
      : 1,
  };
}
