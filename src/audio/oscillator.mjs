import { clamp, seededRandom, whiteNoiseSample, PinkNoise } from './util.mjs';
export const WAVEFORMS = ['sine', 'square', 'sawtooth', 'triangle',
  'pulse', 'noise', 'pink', 'supersaw'];
export function wrapPhase(phase) {
  const p = phase - Math.floor(phase);
  return p < 0 ? p + 1 : p;
}
export function polyBlep(phase, dt) {
  if (dt <= 0) return 0;
  if (phase < dt) {
    const t = phase / dt;
    return t + t - t * t - 1;
  }
  if (phase > 1 - dt) {
    const t = (phase - 1) / dt;
    return t * t + t + t + 1;
  }
  return 0;
}
export function sineSample(phase) {
  return Math.sin(2 * Math.PI * wrapPhase(phase));
}
export function squareSample(phase, duty = 0.5) {
  return wrapPhase(phase) < clamp(duty, 0.01, 0.99) ? 1 : -1;
}
export function sawSample(phase) { return 2 * wrapPhase(phase) - 1; }
export function triangleSample(phase) {
  const p = wrapPhase(phase);
  return p < 0.5 ? 4 * p - 1 : 3 - 4 * p;
}
export function pulseSample(phase, width = 0.25) {
  return squareSample(phase, width);
}
export function naiveWaveSample(type, phase, opts = {}) {
  switch (type) {
    case 'sine': return sineSample(phase);
    case 'square': return squareSample(phase, opts.duty ?? 0.5);
    case 'sawtooth': case 'saw': return sawSample(phase);
    case 'triangle': return triangleSample(phase);
    case 'pulse': return pulseSample(phase, opts.width ?? opts.duty ?? 0.25);
    default: throw new RangeError(`unknown waveform ${type}`);
  }
}
export class Oscillator {
  constructor(opts = {}) {
    this.type = opts.type ?? 'sine';
    this.frequency = opts.frequency ?? 440;
    this.sampleRate = opts.sampleRate ?? 44100;
    this.phase = wrapPhase(opts.phase ?? 0);
    this.duty = clamp(opts.duty ?? 0.5, 0.01, 0.99);
    this.detuneCents = opts.detuneCents ?? 0;
    this.amplitude = opts.amplitude ?? 1;
    this.rand = seededRandom(opts.seed ?? 1234);
    this.pink = new PinkNoise(opts.seed ?? 99);
    this.fmDepth = opts.fmDepth ?? 0;
    this.fmRatio = opts.fmRatio ?? 1;
    this.fmPhase = 0;
    this.glideFrom = null;
    this.glideSamplesLeft = 0;
    this.glideTarget = this.frequency;
  }
  setFrequency(freq, glideSeconds = 0) {
    if (!(freq > 0)) throw new RangeError('frequency must be > 0');
    if (glideSeconds > 0) {
      this.glideFrom = this.frequency;
      this.glideTarget = freq;
      this.glideSamplesLeft = Math.max(1,
        Math.round(glideSeconds * this.sampleRate));
      this.glideTotal = this.glideSamplesLeft;
    } else {
      this.frequency = freq;
      this.glideSamplesLeft = 0;
    }
  }
  effectiveFrequency() {
    return this.frequency * Math.pow(2, this.detuneCents / 1200);
  }
  reset(phase = 0) {
    this.phase = wrapPhase(phase);
    this.fmPhase = 0;
  }
  next() {
    if (this.glideSamplesLeft > 0) {
      const done = 1 - this.glideSamplesLeft / this.glideTotal;
      const logFrom = Math.log(this.glideFrom);
      const logTo = Math.log(this.glideTarget);
      this.frequency = Math.exp(logFrom + (logTo - logFrom) * done);
      this.glideSamplesLeft--;
      if (this.glideSamplesLeft === 0) this.frequency = this.glideTarget;
    }
    const freq = this.effectiveFrequency();
    const dt = freq / this.sampleRate;
    let phase = this.phase;
    if (this.fmDepth > 0) {
      const mod = Math.sin(2 * Math.PI * this.fmPhase);
      phase = wrapPhase(phase + mod * this.fmDepth / (2 * Math.PI));
      this.fmPhase = wrapPhase(this.fmPhase + dt * this.fmRatio);
    }
    let value;
    if (this.type === 'noise') {
      value = whiteNoiseSample(this.rand);
    } else if (this.type === 'pink') {
      value = clamp(this.pink.next() * 2.2, -1, 1);
    } else if (this.type === 'square' || this.type === 'pulse') {
      const duty = this.type === 'pulse' ? this.duty : this.duty;
      value = phase < duty ? 1 : -1;
      value += polyBlep(phase, dt);
      value -= polyBlep(wrapPhase(phase - duty), dt);
      value *= 0.9;
    } else if (this.type === 'sawtooth' || this.type === 'saw') {
      value = 2 * phase - 1 - polyBlep(phase, dt);
    } else if (this.type === 'triangle') {
      value = triangleSample(phase);
    } else if (this.type === 'sine') {
      value = sineSample(phase);
    } else {
      throw new RangeError(`unknown waveform ${this.type}`);
    }
    this.phase = wrapPhase(this.phase + dt);
    return value * this.amplitude;
  }
  render(length) {
    const out = new Float32Array(length);
    for (let i = 0; i < length; i++) out[i] = this.next();
    return out;
  }
  renderSeconds(seconds) {
    return this.render(Math.round(seconds * this.sampleRate));
  }
}
export function renderTone(opts = {}) {
  const osc = new Oscillator(opts);
  const seconds = opts.seconds ?? 1;
  return osc.renderSeconds(seconds);
}
export function makeWavetable(type, size = 2048, harmonics = null) {
  if (!Number.isInteger(size) || size < 16 || (size & (size - 1)) !== 0) {
    throw new RangeError('wavetable size must be power of two >= 16');
  }
  const table = new Float32Array(size);
  if (harmonics) {
    for (let i = 0; i < size; i++) {
      let sum = 0;
      let norm = 0;
      for (let h = 0; h < harmonics.length; h++) {
        const amp = harmonics[h];
        sum += amp * Math.sin(2 * Math.PI * (h + 1) * i / size);
        norm += Math.abs(amp);
      }
      table[i] = norm > 0 ? sum / norm : 0;
    }
    return table;
  }
  for (let i = 0; i < size; i++) {
    table[i] = naiveWaveSample(type, i / size);
  }
  return table;
}
export function additiveTable(partials, size = 2048) {
  const table = new Float32Array(size);
  let norm = 0;
  for (const p of partials) norm += Math.abs(p.amplitude);
  for (let i = 0; i < size; i++) {
    let sum = 0;
    for (const p of partials) {
      const phase = 2 * Math.PI * p.harmonic * i / size +
        (p.phase ?? 0);
      sum += p.amplitude * Math.sin(phase);
    }
    table[i] = norm > 0 ? sum / norm : 0;
  }
  return table;
}
export const WAVETABLE_PRESETS = {
  sine: () => makeWavetable('sine'),
  square: () => makeWavetable('square'),
  sawtooth: () => makeWavetable('sawtooth'),
  triangle: () => makeWavetable('triangle'),
  organ: () => additiveTable([
    { harmonic: 1, amplitude: 1 }, { harmonic: 2, amplitude: 0.6 },
    { harmonic: 3, amplitude: 0.35 }, { harmonic: 4, amplitude: 0.5 },
    { harmonic: 6, amplitude: 0.2 }, { harmonic: 8, amplitude: 0.25 },
  ]),
  brass: () => makeWavetable('sawtooth', 2048,
    [1, 0.9, 0.8, 0.7, 0.55, 0.4, 0.3, 0.2, 0.12]),
  clarinet: () => makeWavetable('sine', 2048,
    [1, 0, 0.55, 0, 0.28, 0, 0.14, 0, 0.07]),
  bell: () => additiveTable([
    { harmonic: 1, amplitude: 1 }, { harmonic: 2.76, amplitude: 0.6 },
    { harmonic: 5.4, amplitude: 0.35 }, { harmonic: 8.9, amplitude: 0.18 },
  ]),
  pawPad: () => additiveTable([
    { harmonic: 1, amplitude: 1 }, { harmonic: 2, amplitude: 0.25 },
    { harmonic: 3, amplitude: 0.12 }, { harmonic: 5, amplitude: 0.05 },
  ]),
  chipLead: () => makeWavetable('square', 2048,
    [1, 0, 0.33, 0, 0.2, 0, 0.14]),
};
export class WavetableOscillator {
  constructor(table, opts = {}) {
    if (!table || table.length < 2) throw new RangeError('bad wavetable');
    this.table = table;
    this.frequency = opts.frequency ?? 440;
    this.sampleRate = opts.sampleRate ?? 44100;
    this.phase = wrapPhase(opts.phase ?? 0);
    this.amplitude = opts.amplitude ?? 1;
    this.detuneCents = opts.detuneCents ?? 0;
  }
  setTable(table) { this.table = table; }
  next() {
    const pos = this.phase * this.table.length;
    const idx = Math.floor(pos) % this.table.length;
    const frac = pos - Math.floor(pos);
    const a = this.table[idx];
    const b = this.table[(idx + 1) % this.table.length];
    const value = a + (b - a) * frac;
    const freq = this.frequency *
      Math.pow(2, this.detuneCents / 1200);
    this.phase = wrapPhase(this.phase + freq / this.sampleRate);
    return value * this.amplitude;
  }
  render(length) {
    const out = new Float32Array(length);
    for (let i = 0; i < length; i++) out[i] = this.next();
    return out;
  }
}
export class UnisonOscillator {
  constructor(opts = {}) {
    this.voices = [];
    const count = opts.voices ?? 5;
    const spread = opts.spreadCents ?? 24;
    for (let i = 0; i < count; i++) {
      const t = count === 1 ? 0 : (i / (count - 1)) * 2 - 1;
      this.voices.push(new Oscillator({
        type: opts.type ?? 'sawtooth',
        frequency: opts.frequency ?? 440,
        sampleRate: opts.sampleRate ?? 44100,
        detuneCents: t * spread,
        phase: (i * 0.6180339887) % 1,
        amplitude: 1 / Math.sqrt(count),
        seed: (opts.seed ?? 5) + i * 101,
      }));
    }
  }
  setFrequency(freq) {
    for (const v of this.voices) v.frequency = freq;
  }
  next() {
    let sum = 0;
    for (const v of this.voices) sum += v.next();
    return sum;
  }
  render(length) {
    const out = new Float32Array(length);
    for (let i = 0; i < length; i++) out[i] = this.next();
    return out;
  }
}
export class Lfo {
  constructor(opts = {}) {
    this.rateHz = opts.rateHz ?? 5;
    this.depth = opts.depth ?? 1;
    this.type = opts.type ?? 'sine';
    this.sampleRate = opts.sampleRate ?? 44100;
    this.phase = wrapPhase(opts.phase ?? 0);
    this.bipolar = opts.bipolar ?? true;
  }
  next() {
    let v;
    if (this.type === 'sine') v = sineSample(this.phase);
    else if (this.type === 'triangle') v = triangleSample(this.phase);
    else if (this.type === 'square') v = squareSample(this.phase);
    else if (this.type === 'sawtooth') v = sawSample(this.phase);
    else throw new RangeError(`bad lfo type ${this.type}`);
    this.phase = wrapPhase(this.phase + this.rateHz / this.sampleRate);
    if (!this.bipolar) v = (v + 1) / 2;
    return v * this.depth;
  }
  render(length) {
    const out = new Float32Array(length);
    for (let i = 0; i < length; i++) out[i] = this.next();
    return out;
  }
}
export function vibratoFreq(baseFreq, lfoValue, depthCents = 25) {
  return baseFreq * Math.pow(2, lfoValue * depthCents / 1200);
}
export function tremoloGain(lfoValue, depth = 0.5) {
  const d = clamp(depth, 0, 1);
  return 1 - d / 2 + lfoValue * d / 2;
}
