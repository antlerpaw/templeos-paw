import { clamp } from './util.mjs';
export const ENVELOPE_STAGES = ['idle', 'attack', 'decay',
  'sustain', 'release', 'done'];
function curveValue(t, curve) {
  const x = clamp(t, 0, 1);
  if (curve === 'linear') return x;
  if (curve === 'exponential') return x * x;
  if (curve === 'sqrt') return Math.sqrt(x);
  if (curve === 'sCurve') return x * x * (3 - 2 * x);
  if (curve === 'log') return Math.log1p(x * 9) / Math.log(10);
  throw new RangeError(`unknown envelope curve ${curve}`);
}
export class AdsrEnvelope {
  constructor(opts = {}) {
    this.sampleRate = opts.sampleRate ?? 44100;
    this.attack = opts.attack ?? 0.01;
    this.decay = opts.decay ?? 0.1;
    this.sustain = clamp(opts.sustain ?? 0.7, 0, 1);
    this.release = opts.release ?? 0.2;
    this.peak = clamp(opts.peak ?? 1, 0, 1.5);
    this.curve = opts.curve ?? 'exponential';
    this.stage = 'idle';
    this.value = 0;
    this.stagePos = 0;
    this.releaseFrom = 0;
    this.validate();
  }
  validate() {
    for (const key of ['attack', 'decay', 'release']) {
      if (!(this[key] >= 0)) throw new RangeError(`${key} must be >= 0`);
    }
  }
  stageLength(stage) {
    if (stage === 'attack') return Math.max(1, Math.round(this.attack * this.sampleRate));
    if (stage === 'decay') return Math.max(1, Math.round(this.decay * this.sampleRate));
    if (stage === 'release') return Math.max(1, Math.round(this.release * this.sampleRate));
    return Infinity;
  }
  noteOn(velocity = 1) {
    this.velocity = clamp(velocity, 0, 1);
    this.stage = 'attack';
    this.stagePos = 0;
    this.attackFrom = this.value;
  }
  noteOff() {
    if (this.stage === 'idle' || this.stage === 'done') return;
    this.releaseFrom = this.value;
    this.stage = 'release';
    this.stagePos = 0;
  }
  get isActive() {
    return this.stage !== 'idle' && this.stage !== 'done';
  }
  get isReleasing() { return this.stage === 'release'; }
  next() {
    const vel = this.velocity ?? 1;
    if (this.stage === 'idle' || this.stage === 'done') {
      this.value = 0;
      return 0;
    }
    if (this.stage === 'sustain') {
      this.value = this.sustain * this.peak * vel;
      return this.value;
    }
    const len = this.stageLength(this.stage);
    const t = clamp((this.stagePos + 1) / len, 0, 1);
    const shaped = curveValue(t, this.curve);
    if (this.stage === 'attack') {
      const from = this.attackFrom ?? 0;
      this.value = (from + (this.peak * vel - from) * shaped);
      if (t >= 1) { this.stage = 'decay'; this.stagePos = 0; return this.value; }
    } else if (this.stage === 'decay') {
      const target = this.sustain * this.peak * vel;
      const start = this.peak * vel;
      this.value = start + (target - start) * shaped;
      if (t >= 1) { this.stage = 'sustain'; this.stagePos = 0; return this.value; }
    } else if (this.stage === 'release') {
      this.value = this.releaseFrom * (1 - shaped);
      if (t >= 1) {
        this.value = 0;
        this.stage = 'done';
        this.stagePos = 0;
        return 0;
      }
    }
    this.stagePos++;
    return this.value;
  }
  render(length, gateSamples = null) {
    const out = new Float32Array(length);
    this.noteOn(this.velocity ?? 1);
    for (let i = 0; i < length; i++) {
      if (gateSamples !== null && i === gateSamples) this.noteOff();
      out[i] = this.next();
    }
    return out;
  }
  totalSamples(gateSeconds) {
    return Math.round((this.attack + this.decay +
      Math.max(0, gateSeconds) + this.release) * this.sampleRate);
  }
  reset() {
    this.stage = 'idle';
    this.value = 0;
    this.stagePos = 0;
  }
  clone() {
    return new AdsrEnvelope({
      sampleRate: this.sampleRate, attack: this.attack,
      decay: this.decay, sustain: this.sustain,
      release: this.release, peak: this.peak, curve: this.curve,
    });
  }
}
export function adsrValueAt(time, gateTime, opts = {}) {
  const attack = opts.attack ?? 0.01;
  const decay = opts.decay ?? 0.1;
  const sustain = opts.sustain ?? 0.7;
  const release = opts.release ?? 0.2;
  const curve = opts.curve ?? 'exponential';
  if (time < 0) return 0;
  if (time < attack) return curveValue(attack === 0 ? 1 : time / attack, curve);
  if (time < attack + decay) {
    const t = decay === 0 ? 1 : (time - attack) / decay;
    return 1 + (sustain - 1) * curveValue(t, curve);
  }
  if (time < gateTime) return sustain;
  if (time < gateTime + release) {
    const t = release === 0 ? 1 : (time - gateTime) / release;
    const from = gateTime < attack ? curveValue(gateTime / attack, curve)
      : gateTime < attack + decay
        ? 1 + (sustain - 1) * curveValue((gateTime - attack) / decay, curve)
        : sustain;
    return from * (1 - curveValue(t, curve));
  }
  return 0;
}
export class AdEnvelope {
  constructor(opts = {}) {
    this.sampleRate = opts.sampleRate ?? 44100;
    this.attack = opts.attack ?? 0.005;
    this.decay = opts.decay ?? 0.3;
    this.curve = opts.curve ?? 'exponential';
    this.stage = 'idle';
    this.pos = 0;
    this.value = 0;
  }
  trigger(velocity = 1) {
    this.velocity = clamp(velocity, 0, 1);
    this.stage = 'attack';
    this.pos = 0;
  }
  get isActive() { return this.stage === 'attack' || this.stage === 'decay'; }
  next() {
    if (!this.isActive) return 0;
    const vel = this.velocity ?? 1;
    if (this.stage === 'attack') {
      const len = Math.max(1, Math.round(this.attack * this.sampleRate));
      const t = clamp((this.pos + 1) / len, 0, 1);
      this.value = vel * curveValue(t, this.curve);
      this.pos++;
      if (t >= 1) { this.stage = 'decay'; this.pos = 0; }
      return this.value;
    }
    const len = Math.max(1, Math.round(this.decay * this.sampleRate));
    const t = clamp((this.pos + 1) / len, 0, 1);
    this.value = vel * (1 - curveValue(t, this.curve));
    this.pos++;
    if (t >= 1) { this.stage = 'done'; this.value = 0; return 0; }
    return this.value;
  }
  render(length) {
    const out = new Float32Array(length);
    this.trigger(this.velocity ?? 1);
    for (let i = 0; i < length; i++) out[i] = this.next();
    return out;
  }
}
export class MultiStageEnvelope {
  constructor(points, opts = {}) {
    if (!Array.isArray(points) || points.length < 2) {
      throw new RangeError('need at least two envelope points');
    }
    this.points = points.map((p) => ({
      time: p.time, value: clamp(p.value, 0, 1.5),
      curve: p.curve ?? opts.curve ?? 'linear',
    })).sort((a, b) => a.time - b.time);
    this.sampleRate = opts.sampleRate ?? 44100;
    this.loopStart = opts.loopStart ?? null;
    this.loopEnd = opts.loopEnd ?? null;
    this.pos = 0;
    this.active = false;
  }
  trigger() { this.pos = 0; this.active = true; }
  get duration() { return this.points[this.points.length - 1].time; }
  valueAt(time) {
    const pts = this.points;
    if (time <= pts[0].time) return pts[0].value;
    for (let i = 1; i < pts.length; i++) {
      if (time <= pts[i].time) {
        const span = pts[i].time - pts[i - 1].time;
        const t = span === 0 ? 1 : (time - pts[i - 1].time) / span;
        const shaped = curveValue(t, pts[i].curve);
        return pts[i - 1].value +
          (pts[i].value - pts[i - 1].value) * shaped;
      }
    }
    return pts[pts.length - 1].value;
  }
  next() {
    if (!this.active) return 0;
    let time = this.pos / this.sampleRate;
    if (this.loopStart !== null && this.loopEnd !== null &&
        time >= this.loopEnd) {
      const loopLen = this.loopEnd - this.loopStart;
      if (loopLen > 0) {
        this.pos = Math.round(this.loopStart * this.sampleRate);
        time = this.loopStart;
      }
    }
    const v = this.valueAt(time);
    this.pos++;
    if (this.loopStart === null && time > this.duration) this.active = false;
    return v;
  }
  render(length) {
    const out = new Float32Array(length);
    this.trigger();
    for (let i = 0; i < length; i++) out[i] = this.next();
    return out;
  }
}
export function applyEnvelope(buffer, envelopeValues) {
  const out = new Float32Array(buffer.length);
  const n = Math.min(buffer.length, envelopeValues.length);
  for (let i = 0; i < n; i++) out[i] = buffer[i] * envelopeValues[i];
  return out;
}
export const ENVELOPE_PRESETS = {
  pluck: { attack: 0.002, decay: 0.25, sustain: 0.0, release: 0.08 },
  pad: { attack: 0.6, decay: 0.4, sustain: 0.75, release: 1.2 },
  organ: { attack: 0.01, decay: 0.05, sustain: 0.95, release: 0.08 },
  brass: { attack: 0.06, decay: 0.18, sustain: 0.8, release: 0.15 },
  chip: { attack: 0.001, decay: 0.04, sustain: 0.85, release: 0.03 },
  bell: { attack: 0.001, decay: 1.4, sustain: 0.0, release: 0.4 },
  pianoLike: { attack: 0.003, decay: 0.9, sustain: 0.18, release: 0.35 },
  sataAndagi: { attack: 0.02, decay: 0.2, sustain: 0.65, release: 0.45 },
};
export function presetEnvelope(name, sampleRate = 44100) {
  const preset = ENVELOPE_PRESETS[name];
  if (!preset) throw new RangeError(`unknown envelope preset ${name}`);
  return new AdsrEnvelope({ ...preset, sampleRate });
}
