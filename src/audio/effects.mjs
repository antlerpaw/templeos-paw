import { clamp, dbToGain } from './util.mjs';
import { OnePoleFilter, BiquadFilter } from './filter.mjs';
import { Lfo } from './oscillator.mjs';
export class DelayLine {
  constructor(maxSamples) {
    if (!Number.isInteger(maxSamples) || maxSamples < 1) {
      throw new RangeError('maxSamples must be positive');
    }
    this.buffer = new Float32Array(maxSamples);
    this.writePos = 0;
    this.maxSamples = maxSamples;
  }
  write(value) {
    this.buffer[this.writePos] = value;
    this.writePos = (this.writePos + 1) % this.maxSamples;
  }
  read(delaySamples) {
    const d = clamp(Math.round(delaySamples), 0, this.maxSamples - 1);
    const idx = (this.writePos - 1 - d + this.maxSamples * 2) %
      this.maxSamples;
    return this.buffer[idx];
  }
  readInterpolated(delaySamples) {
    const d = clamp(delaySamples, 0, this.maxSamples - 2);
    const whole = Math.floor(d);
    const frac = d - whole;
    const a = this.read(whole);
    const b = this.read(whole + 1);
    return a + (b - a) * frac;
  }
  clear() { this.buffer.fill(0); this.writePos = 0; }
}
export class SimpleDelay {
  constructor(opts = {}) {
    this.sampleRate = opts.sampleRate ?? 44100;
    this.delayTime = opts.delayTime ?? 0.25;
    this.feedback = clamp(opts.feedback ?? 0.35, 0, 0.95);
    this.mix = clamp(opts.mix ?? 0.3, 0, 1);
    this.line = new DelayLine(Math.ceil(this.sampleRate * 2));
    this.dampFilter = new OnePoleFilter({
      type: 'lowpass', frequency: opts.dampFreq ?? 4500,
      sampleRate: this.sampleRate,
    });
  }
  setDelayTime(seconds) {
    this.delayTime = clamp(seconds, 0.001, 1.9);
  }
  processSample(x) {
    const delaySamples = this.delayTime * this.sampleRate;
    const delayed = this.line.readInterpolated(Math.max(0, delaySamples - 1));
    const filtered = this.dampFilter.processSample(delayed);
    this.line.write(x + filtered * this.feedback);
    return x * (1 - this.mix) + delayed * this.mix;
  }
  process(buffer) {
    const out = new Float32Array(buffer.length);
    for (let i = 0; i < buffer.length; i++) out[i] = this.processSample(buffer[i]);
    return out;
  }
  reset() { this.line.clear(); this.dampFilter.reset(); }
}
export class PingPongDelay {
  constructor(opts = {}) {
    this.sampleRate = opts.sampleRate ?? 44100;
    this.delayTime = opts.delayTime ?? 0.3;
    this.feedback = clamp(opts.feedback ?? 0.4, 0, 0.92);
    this.mix = clamp(opts.mix ?? 0.35, 0, 1);
    const size = Math.ceil(this.sampleRate * 2);
    this.leftLine = new DelayLine(size);
    this.rightLine = new DelayLine(size);
  }
  processStereo(leftIn, rightIn) {
    const delaySamples = this.delayTime * this.sampleRate;
    const leftDelayed = this.leftLine.readInterpolated(Math.max(0, delaySamples - 1));
    const rightDelayed = this.rightLine.readInterpolated(Math.max(0, delaySamples - 1));
    this.leftLine.write(leftIn + rightDelayed * this.feedback);
    this.rightLine.write(rightIn + leftDelayed * this.feedback);
    return {
      left: leftIn * (1 - this.mix) + leftDelayed * this.mix,
      right: rightIn * (1 - this.mix) + rightDelayed * this.mix,
    };
  }
  process(left, right) {
    const l = new Float32Array(left.length);
    const r = new Float32Array(right.length);
    for (let i = 0; i < left.length; i++) {
      const out = this.processStereo(left[i], right[i]);
      l[i] = out.left; r[i] = out.right;
    }
    return { left: l, right: r };
  }
  reset() { this.leftLine.clear(); this.rightLine.clear(); }
}
export class CombFilter {
  constructor(delaySamples, feedback = 0.7, damp = 0.3) {
    this.line = new DelayLine(delaySamples + 1);
    this.delaySamples = delaySamples;
    this.feedback = clamp(feedback, 0, 0.98);
    this.damp = clamp(damp, 0, 1);
    this.store = 0;
  }
  processSample(x) {
    const delayed = this.line.read(Math.max(0, this.delaySamples - 1));
    this.store = delayed * (1 - this.damp) + this.store * this.damp;
    this.line.write(x + this.store * this.feedback);
    return delayed;
  }
  clear() { this.line.clear(); this.store = 0; }
}
export class AllpassFilter {
  constructor(delaySamples, feedback = 0.5) {
    this.line = new DelayLine(delaySamples + 1);
    this.delaySamples = delaySamples;
    this.feedback = clamp(feedback, -0.98, 0.98);
  }
  processSample(x) {
    const delayed = this.line.read(Math.max(0, this.delaySamples - 1));
    const y = -x + delayed;
    this.line.write(x + delayed * this.feedback);
    return y;
  }
  clear() { this.line.clear(); }
}
export class SchroederReverb {
  constructor(opts = {}) {
    this.sampleRate = opts.sampleRate ?? 44100;
    this.mix = clamp(opts.mix ?? 0.25, 0, 1);
    this.roomSize = clamp(opts.roomSize ?? 0.7, 0, 1);
    this.damp = clamp(opts.damp ?? 0.35, 0, 1);
    const scale = this.sampleRate / 44100;
    const combTimes = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617];
    const feedback = 0.7 + this.roomSize * 0.28;
    this.combs = combTimes.map((t) => new CombFilter(
      Math.max(1, Math.round(t * scale)), feedback, this.damp));
    const allpassTimes = [556, 441, 341, 225];
    this.allpasses = allpassTimes.map((t) => new AllpassFilter(
      Math.max(1, Math.round(t * scale)), 0.5));
  }
  processSample(x) {
    let wet = 0;
    for (const comb of this.combs) wet += comb.processSample(x);
    wet /= this.combs.length;
    for (const ap of this.allpasses) wet = ap.processSample(wet);
    return x * (1 - this.mix) + wet * this.mix * 1.4;
  }
  process(buffer) {
    const out = new Float32Array(buffer.length);
    for (let i = 0; i < buffer.length; i++) out[i] = this.processSample(buffer[i]);
    return out;
  }
  reset() {
    for (const c of this.combs) c.clear();
    for (const a of this.allpasses) a.clear();
  }
}
export class Chorus {
  constructor(opts = {}) {
    this.sampleRate = opts.sampleRate ?? 44100;
    this.rateHz = opts.rateHz ?? 0.8;
    this.depthMs = opts.depthMs ?? 4;
    this.baseMs = opts.baseMs ?? 12;
    this.mix = clamp(opts.mix ?? 0.4, 0, 1);
    this.line = new DelayLine(Math.ceil(this.sampleRate * 0.1));
    this.lfo = new Lfo({ rateHz: this.rateHz, sampleRate: this.sampleRate });
  }
  processSample(x) {
    this.line.write(x);
    const mod = this.lfo.next();
    const delayMs = this.baseMs + mod * this.depthMs;
    const delayed = this.line.readInterpolated(
      delayMs * 0.001 * this.sampleRate);
    return x * (1 - this.mix) + delayed * this.mix;
  }
  process(buffer) {
    const out = new Float32Array(buffer.length);
    for (let i = 0; i < buffer.length; i++) out[i] = this.processSample(buffer[i]);
    return out;
  }
  reset() { this.line.clear(); }
}
export class Flanger {
  constructor(opts = {}) {
    this.sampleRate = opts.sampleRate ?? 44100;
    this.rateHz = opts.rateHz ?? 0.25;
    this.depthMs = opts.depthMs ?? 1.5;
    this.baseMs = opts.baseMs ?? 2.5;
    this.feedback = clamp(opts.feedback ?? 0.45, -0.9, 0.9);
    this.mix = clamp(opts.mix ?? 0.5, 0, 1);
    this.line = new DelayLine(Math.ceil(this.sampleRate * 0.05));
    this.lfo = new Lfo({ rateHz: this.rateHz, sampleRate: this.sampleRate });
    this.lastDelayed = 0;
  }
  processSample(x) {
    this.line.write(x + this.lastDelayed * this.feedback);
    const delayMs = this.baseMs + this.lfo.next() * this.depthMs;
    const delayed = this.line.readInterpolated(
      Math.max(1, delayMs * 0.001 * this.sampleRate));
    this.lastDelayed = delayed;
    return x * (1 - this.mix) + delayed * this.mix;
  }
  process(buffer) {
    const out = new Float32Array(buffer.length);
    for (let i = 0; i < buffer.length; i++) out[i] = this.processSample(buffer[i]);
    return out;
  }
  reset() { this.line.clear(); this.lastDelayed = 0; }
}
export function waveshape(buffer, type = 'tanh', drive = 2) {
  const out = new Float32Array(buffer.length);
  for (let i = 0; i < buffer.length; i++) {
    const x = buffer[i] * drive;
    if (type === 'tanh') out[i] = Math.tanh(x);
    else if (type === 'hard') out[i] = clamp(x, -1, 1);
    else if (type === 'fold') {
      let y = x;
      while (y > 1 || y < -1) {
        if (y > 1) y = 2 - y;
        if (y < -1) y = -2 - y;
      }
      out[i] = y;
    } else if (type === 'bitcrush') {
      const levels = Math.max(2, Math.round(drive * 4));
      out[i] = Math.round(clamp(buffer[i], -1, 1) * levels) / levels;
    } else if (type === 'cubic') {
      out[i] = clamp(x - x * x * x / 3, -1, 1);
    } else throw new RangeError(`unknown waveshape ${type}`);
  }
  return out;
}
export class Distortion {
  constructor(opts = {}) {
    this.drive = opts.drive ?? 4;
    this.type = opts.type ?? 'tanh';
    this.mix = clamp(opts.mix ?? 1, 0, 1);
    this.tone = new BiquadFilter({
      type: 'lowpass', frequency: opts.toneFreq ?? 6500,
      sampleRate: opts.sampleRate ?? 44100,
    });
    this.outputGain = opts.outputGain ?? 0.7;
  }
  process(buffer) {
    const shaped = waveshape(buffer, this.type, this.drive);
    const toned = this.tone.process(shaped);
    const out = new Float32Array(buffer.length);
    for (let i = 0; i < buffer.length; i++) {
      out[i] = (buffer[i] * (1 - this.mix) +
        toned[i] * this.mix) * this.outputGain;
    }
    return out;
  }
  reset() { this.tone.reset(); }
}
export class Compressor {
  constructor(opts = {}) {
    this.sampleRate = opts.sampleRate ?? 44100;
    this.thresholdDb = opts.thresholdDb ?? -18;
    this.ratio = Math.max(1, opts.ratio ?? 4);
    this.attack = opts.attack ?? 0.005;
    this.release = opts.release ?? 0.12;
    this.makeupDb = opts.makeupDb ?? 0;
    this.envelope = 0;
    this.gainReductionDb = 0;
  }
  coefficient(seconds) {
    return Math.exp(-1 / Math.max(1, seconds * this.sampleRate));
  }
  processSample(x) {
    const level = Math.abs(x);
    const coeff = level > this.envelope
      ? this.coefficient(this.attack)
      : this.coefficient(this.release);
    this.envelope = coeff * this.envelope + (1 - coeff) * level;
    const envDb = this.envelope > 1e-9
      ? 20 * Math.log10(this.envelope) : -120;
    let targetGr = 0;
    if (envDb > this.thresholdDb) {
      const over = envDb - this.thresholdDb;
      targetGr = over - over / this.ratio;
    }
    this.gainReductionDb = targetGr;
    const gain = dbToGain(-targetGr + this.makeupDb);
    return x * gain;
  }
  process(buffer) {
    const out = new Float32Array(buffer.length);
    for (let i = 0; i < buffer.length; i++) out[i] = this.processSample(buffer[i]);
    return out;
  }
  reset() { this.envelope = 0; this.gainReductionDb = 0; }
}
export class Limiter {
  constructor(opts = {}) {
    this.ceiling = clamp(opts.ceiling ?? 0.95, 0.1, 1);
    this.sampleRate = opts.sampleRate ?? 44100;
    this.release = opts.release ?? 0.05;
    this.gain = 1;
  }
  processSample(x) {
    const peak = Math.abs(x);
    const target = peak > this.ceiling ? this.ceiling / peak : 1;
    if (target < this.gain) this.gain = target;
    else {
      const coeff = Math.exp(-1 / (this.release * this.sampleRate));
      this.gain = coeff * this.gain + (1 - coeff) * 1;
      if (this.gain > 1) this.gain = 1;
    }
    return clamp(x * this.gain, -this.ceiling, this.ceiling);
  }
  process(buffer) {
    const out = new Float32Array(buffer.length);
    for (let i = 0; i < buffer.length; i++) out[i] = this.processSample(buffer[i]);
    return out;
  }
  reset() { this.gain = 1; }
}
export class EffectChain {
  constructor(effects = []) { this.effects = effects.slice(); }
  add(effect) { this.effects.push(effect); return this; }
  process(buffer) {
    let current = buffer;
    for (const fx of this.effects) current = fx.process(current);
    return current;
  }
  reset() { for (const fx of this.effects) fx.reset?.(); }
}
export function tremolo(buffer, rateHz, depth, sampleRate = 44100) {
  const lfo = new Lfo({ rateHz, sampleRate, bipolar: false });
  const out = new Float32Array(buffer.length);
  const d = clamp(depth, 0, 1);
  for (let i = 0; i < buffer.length; i++) {
    out[i] = buffer[i] * (1 - d + d * lfo.next());
  }
  return out;
}
export function autoPan(buffer, rateHz, depth, sampleRate = 44100) {
  const lfo = new Lfo({ rateHz, sampleRate });
  const left = new Float32Array(buffer.length);
  const right = new Float32Array(buffer.length);
  for (let i = 0; i < buffer.length; i++) {
    const pan = clamp(lfo.next() * depth, -1, 1);
    const angle = (pan + 1) * Math.PI / 4;
    left[i] = buffer[i] * Math.cos(angle);
    right[i] = buffer[i] * Math.sin(angle);
  }
  return { left, right };
}
