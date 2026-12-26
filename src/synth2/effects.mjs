import { TAU, clamp, clamp01, lerp, wrapPhase, foldback, softClip } from "./core.mjs";
import { BiquadFilter, CombFilter, AllpassFilter, OnePoleFilter } from "./filter.mjs";
import { Lfo } from "./lfo.mjs";
export class DelayLine {
  constructor(sampleRate = 44100, maxSeconds = 2) {
    this.sampleRate = sampleRate;
    this.buffer = new Float32Array(Math.ceil(sampleRate * maxSeconds));
    this.writeIndex = 0;
  }
  write(x) {
    this.buffer[this.writeIndex] = x;
    this.writeIndex = (this.writeIndex + 1) % this.buffer.length;
  }
  read(delaySamples) {
    const d = clamp(delaySamples, 0, this.buffer.length - 1);
    const pos = this.writeIndex - 1 - d;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const n = this.buffer.length;
    const a = this.buffer[((idx % n) + n) % n];
    const b = this.buffer[(((idx + 1) % n) + n) % n];
    return a + (b - a) * frac;
  }
  readAndWrite(x, delaySamples) {
    const y = this.read(delaySamples);
    this.write(x);
    return y;
  }
  clear() { this.buffer.fill(0); this.writeIndex = 0; }
}
export class StereoDelay {
  constructor(sampleRate = 44100, params = {}) {
    this.sampleRate = sampleRate;
    this.timeLeft = params.timeLeft ?? 0.375;
    this.timeRight = params.timeRight ?? 0.5;
    this.feedback = params.feedback ?? 0.35;
    this.mix = params.mix ?? 0.25;
    this.pingPong = params.pingPong ?? false;
    this.dampingHz = params.dampingHz ?? 6000;
    this.lineL = new DelayLine(sampleRate, 4);
    this.lineR = new DelayLine(sampleRate, 4);
    this.dampL = new OnePoleFilter(sampleRate, this.dampingHz, "lowpass");
    this.dampR = new OnePoleFilter(sampleRate, this.dampingHz, "lowpass");
  }
  setParams(params) {
    if (params.timeLeft !== undefined) this.timeLeft = clamp(params.timeLeft, 0.001, 3.9);
    if (params.timeRight !== undefined) this.timeRight = clamp(params.timeRight, 0.001, 3.9);
    if (params.feedback !== undefined) this.feedback = clamp(params.feedback, 0, 0.95);
    if (params.mix !== undefined) this.mix = clamp01(params.mix);
    if (params.pingPong !== undefined) this.pingPong = params.pingPong;
    if (params.dampingHz !== undefined) {
      this.dampingHz = params.dampingHz;
      this.dampL.setFrequency(params.dampingHz);
      this.dampR.setFrequency(params.dampingHz);
    }
  }
  process(left, right) {
    const wetL = this.lineL.read(this.timeLeft * this.sampleRate);
    const wetR = this.lineR.read(this.timeRight * this.sampleRate);
    const fbL = this.dampL.process(wetL) * this.feedback;
    const fbR = this.dampR.process(wetR) * this.feedback;
    if (this.pingPong) {
      this.lineL.write(left + fbR);
      this.lineR.write(right + fbL);
    } else {
      this.lineL.write(left + fbL);
      this.lineR.write(right + fbR);
    }
    return {
      left: left * (1 - this.mix) + wetL * this.mix,
      right: right * (1 - this.mix) + wetR * this.mix,
    };
  }
  reset() {
    this.lineL.clear(); this.lineR.clear();
    this.dampL.reset(); this.dampR.reset();
  }
}
export class Chorus {
  constructor(sampleRate = 44100, params = {}) {
    this.sampleRate = sampleRate;
    this.rateHz = params.rateHz ?? 0.8;
    this.depthMs = params.depthMs ?? 4;
    this.baseMs = params.baseMs ?? 18;
    this.mix = params.mix ?? 0.35;
    this.feedback = params.feedback ?? 0.1;
    this.voices = params.voices ?? 2;
    this.lineL = new DelayLine(sampleRate, 0.2);
    this.lineR = new DelayLine(sampleRate, 0.2);
    this.phase = 0;
  }
  setParams(params) {
    if (params.rateHz !== undefined) this.rateHz = clamp(params.rateHz, 0.01, 10);
    if (params.depthMs !== undefined) this.depthMs = clamp(params.depthMs, 0, 20);
    if (params.baseMs !== undefined) this.baseMs = clamp(params.baseMs, 1, 80);
    if (params.mix !== undefined) this.mix = clamp01(params.mix);
    if (params.feedback !== undefined) this.feedback = clamp(params.feedback, -0.9, 0.9);
    if (params.voices !== undefined) this.voices = clamp(Math.round(params.voices), 1, 6);
  }
  process(left, right) {
    let wetL = 0;
    let wetR = 0;
    for (let v = 0; v < this.voices; v++) {
      const offset = v / this.voices;
      const modL = Math.sin(TAU * wrapPhase(this.phase + offset));
      const modR = Math.sin(TAU * wrapPhase(this.phase + offset + 0.25));
      const delayL = (this.baseMs + modL * this.depthMs) / 1000 * this.sampleRate;
      const delayR = (this.baseMs + modR * this.depthMs) / 1000 * this.sampleRate;
      wetL += this.lineL.read(delayL) / this.voices;
      wetR += this.lineR.read(delayR) / this.voices;
    }
    this.lineL.write(left + wetL * this.feedback);
    this.lineR.write(right + wetR * this.feedback);
    this.phase = wrapPhase(this.phase + this.rateHz / this.sampleRate);
    return {
      left: left * (1 - this.mix) + wetL * this.mix,
      right: right * (1 - this.mix) + wetR * this.mix,
    };
  }
  reset() { this.lineL.clear(); this.lineR.clear(); this.phase = 0; }
}
export class Flanger {
  constructor(sampleRate = 44100, params = {}) {
    this.sampleRate = sampleRate;
    this.rateHz = params.rateHz ?? 0.3;
    this.depthMs = params.depthMs ?? 1.5;
    this.baseMs = params.baseMs ?? 2.5;
    this.feedback = params.feedback ?? 0.6;
    this.mix = params.mix ?? 0.5;
    this.lineL = new DelayLine(sampleRate, 0.05);
    this.lineR = new DelayLine(sampleRate, 0.05);
    this.phase = 0;
  }
  process(left, right) {
    const modL = Math.sin(TAU * this.phase);
    const modR = Math.sin(TAU * wrapPhase(this.phase + 0.5));
    const wetL = this.lineL.read((this.baseMs + modL * this.depthMs) / 1000 * this.sampleRate);
    const wetR = this.lineR.read((this.baseMs + modR * this.depthMs) / 1000 * this.sampleRate);
    this.lineL.write(left + wetL * this.feedback);
    this.lineR.write(right + wetR * this.feedback);
    this.phase = wrapPhase(this.phase + this.rateHz / this.sampleRate);
    return {
      left: left * (1 - this.mix) + (left + wetL) * this.mix * 0.7,
      right: right * (1 - this.mix) + (right + wetR) * this.mix * 0.7,
    };
  }
  reset() { this.lineL.clear(); this.lineR.clear(); this.phase = 0; }
}
export class Phaser {
  constructor(sampleRate = 44100, params = {}) {
    this.sampleRate = sampleRate;
    this.rateHz = params.rateHz ?? 0.5;
    this.depth = params.depth ?? 0.8;
    this.feedback = params.feedback ?? 0.4;
    this.mix = params.mix ?? 0.5;
    this.stages = params.stages ?? 6;
    this.filtersL = [];
    this.filtersR = [];
    for (let i = 0; i < this.stages; i++) {
      this.filtersL.push(new BiquadFilter(sampleRate, "allpass", 800, 0.7));
      this.filtersR.push(new BiquadFilter(sampleRate, "allpass", 800, 0.7));
    }
    this.phase = 0;
    this.lastL = 0;
    this.lastR = 0;
  }
  process(left, right) {
    const modL = 0.5 + 0.5 * Math.sin(TAU * this.phase);
    const modR = 0.5 + 0.5 * Math.sin(TAU * wrapPhase(this.phase + 0.25));
    const freqL = 200 * Math.pow(2, modL * this.depth * 3);
    const freqR = 200 * Math.pow(2, modR * this.depth * 3);
    for (const f of this.filtersL) f.setParams({ frequency: freqL });
    for (const f of this.filtersR) f.setParams({ frequency: freqR });
    let wetL = left + this.lastL * this.feedback;
    let wetR = right + this.lastR * this.feedback;
    for (const f of this.filtersL) wetL = f.process(wetL);
    for (const f of this.filtersR) wetR = f.process(wetR);
    this.lastL = wetL;
    this.lastR = wetR;
    this.phase = wrapPhase(this.phase + this.rateHz / this.sampleRate);
    return {
      left: left * (1 - this.mix) + wetL * this.mix,
      right: right * (1 - this.mix) + wetR * this.mix,
    };
  }
  reset() {
    for (const f of this.filtersL) f.reset();
    for (const f of this.filtersR) f.reset();
    this.lastL = 0; this.lastR = 0; this.phase = 0;
  }
}
export const DISTORTION_KINDS = ["tanh", "hard", "cubic", "fold", "sine", "asymmetric", "rectifier", "bitcrush"];
export function distortionSample(x, drive = 2, kind = "tanh", bias = 0) {
  const input = x * drive + bias;
  if (kind === "tanh") return Math.tanh(input) - Math.tanh(bias);
  if (kind === "hard") return clamp(input, -1, 1);
  if (kind === "cubic") return clamp(input - input * input * input / 3, -1, 1);
  if (kind === "fold") return foldback(input, 1);
  if (kind === "sine") return Math.sin(input * Math.PI / 2);
  if (kind === "asymmetric") return input >= 0 ? Math.tanh(input) : Math.tanh(input * 0.6) * 1.2;
  if (kind === "rectifier") return Math.abs(Math.tanh(input)) * 2 - 0.6;
  if (kind === "soft") return softClip(x, drive);
  throw new RangeError("unknown distortion " + kind);
}
export class Distortion {
  constructor(sampleRate = 44100, params = {}) {
    this.sampleRate = sampleRate;
    this.drive = params.drive ?? 2;
    this.kind = params.kind ?? "tanh";
    this.mix = params.mix ?? 1;
    this.toneHz = params.toneHz ?? 8000;
    this.bias = params.bias ?? 0;
    this.bits = params.bits ?? 8;
    this.downsample = params.downsample ?? 1;
    this.toneL = new OnePoleFilter(sampleRate, this.toneHz, "lowpass");
    this.toneR = new OnePoleFilter(sampleRate, this.toneHz, "lowpass");
    this.holdL = 0; this.holdR = 0; this.counter = 0;
  }
  setParams(params) {
    if (params.drive !== undefined) this.drive = clamp(params.drive, 0.1, 50);
    if (params.kind) this.kind = params.kind;
    if (params.mix !== undefined) this.mix = clamp01(params.mix);
    if (params.bits !== undefined) this.bits = clamp(Math.round(params.bits), 1, 16);
    if (params.downsample !== undefined) this.downsample = clamp(Math.round(params.downsample), 1, 64);
    if (params.toneHz !== undefined) {
      this.toneHz = params.toneHz;
      this.toneL.setFrequency(params.toneHz);
      this.toneR.setFrequency(params.toneHz);
    }
  }
  crush(x) {
    const steps = Math.pow(2, this.bits - 1);
    return Math.round(x * steps) / steps;
  }
  process(left, right) {
    let wetL;
    let wetR;
    if (this.kind === "bitcrush") {
      if (this.counter % this.downsample === 0) {
        this.holdL = this.crush(left);
        this.holdR = this.crush(right);
      }
      this.counter++;
      wetL = this.holdL;
      wetR = this.holdR;
    } else {
      wetL = distortionSample(left, this.drive, this.kind, this.bias);
      wetR = distortionSample(right, this.drive, this.kind, this.bias);
    }
    wetL = this.toneL.process(wetL);
    wetR = this.toneR.process(wetR);
    const compensation = 1 / Math.sqrt(Math.max(1, this.drive * 0.7));
    return {
      left: left * (1 - this.mix) + wetL * this.mix * compensation,
      right: right * (1 - this.mix) + wetR * this.mix * compensation,
    };
  }
  reset() { this.toneL.reset(); this.toneR.reset(); this.holdL = 0; this.holdR = 0; this.counter = 0; }
}
export class FreeverbReverb {
  constructor(sampleRate = 44100, params = {}) {
    this.sampleRate = sampleRate;
    this.roomSize = params.roomSize ?? 0.7;
    this.damping = params.damping ?? 0.4;
    this.mix = params.mix ?? 0.3;
    this.width = params.width ?? 0.8;
    const scale = sampleRate / 44100;
    const combTunings = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617];
    const allpassTunings = [556, 441, 341, 225];
    const stereoSpread = Math.round(23 * scale);
    this.combsL = combTunings.map((n) => new CombFilter(sampleRate, n * scale / sampleRate * 1000, 0.5, this.damping));
    this.combsR = combTunings.map((n) => new CombFilter(sampleRate, (n * scale + stereoSpread) / sampleRate * 1000, 0.5, this.damping));
    this.allpassL = allpassTunings.map((n) => new AllpassFilter(sampleRate, n * scale / sampleRate * 1000, 0.5));
    this.allpassR = allpassTunings.map((n) => new AllpassFilter(sampleRate, (n * scale + stereoSpread) / sampleRate * 1000, 0.5));
    this.updateRoom();
  }
  updateRoom() {
    const feedback = 0.7 + clamp01(this.roomSize) * 0.28;
    for (const c of this.combsL) { c.feedback = feedback; c.damping = clamp01(this.damping); }
    for (const c of this.combsR) { c.feedback = feedback; c.damping = clamp01(this.damping); }
  }
  setParams(params) {
    if (params.roomSize !== undefined) this.roomSize = clamp01(params.roomSize);
    if (params.damping !== undefined) this.damping = clamp01(params.damping);
    if (params.mix !== undefined) this.mix = clamp01(params.mix);
    if (params.width !== undefined) this.width = clamp01(params.width);
    this.updateRoom();
  }
  process(left, right) {
    const input = (left + right) * 0.5 * 0.35;
    let wetL = 0;
    let wetR = 0;
    for (const c of this.combsL) wetL += c.process(input) / this.combsL.length;
    for (const c of this.combsR) wetR += c.process(input) / this.combsR.length;
    for (const a of this.allpassL) wetL = a.process(wetL);
    for (const a of this.allpassR) wetR = a.process(wetR);
    const wetMixL = wetL * (0.5 + this.width / 2) + wetR * (0.5 - this.width / 2);
    const wetMixR = wetR * (0.5 + this.width / 2) + wetL * (0.5 - this.width / 2);
    return {
      left: left * (1 - this.mix) + wetMixL * this.mix * 1.4,
      right: right * (1 - this.mix) + wetMixR * this.mix * 1.4,
    };
  }
  reset() {
    for (const c of this.combsL) c.reset();
    for (const c of this.combsR) c.reset();
    for (const a of this.allpassL) a.reset();
    for (const a of this.allpassR) a.reset();
  }
}
export class Compressor {
  constructor(sampleRate = 44100, params = {}) {
    this.sampleRate = sampleRate;
    this.thresholdDb = params.thresholdDb ?? -18;
    this.ratio = params.ratio ?? 4;
    this.attackMs = params.attackMs ?? 10;
    this.releaseMs = params.releaseMs ?? 120;
    this.makeupDb = params.makeupDb ?? 0;
    this.kneeDb = params.kneeDb ?? 6;
    this.envelope = 0;
    this.gainReductionDb = 0;
  }
  setParams(params) {
    if (params.thresholdDb !== undefined) this.thresholdDb = clamp(params.thresholdDb, -60, 0);
    if (params.ratio !== undefined) this.ratio = clamp(params.ratio, 1, 100);
    if (params.attackMs !== undefined) this.attackMs = clamp(params.attackMs, 0.1, 1000);
    if (params.releaseMs !== undefined) this.releaseMs = clamp(params.releaseMs, 1, 5000);
    if (params.makeupDb !== undefined) this.makeupDb = clamp(params.makeupDb, -12, 24);
    if (params.kneeDb !== undefined) this.kneeDb = clamp(params.kneeDb, 0, 40);
  }
  computeGainDb(levelDb) {
    const over = levelDb - this.thresholdDb;
    if (this.kneeDb > 0 && Math.abs(over) < this.kneeDb / 2) {
      const x = over + this.kneeDb / 2;
      return (1 / this.ratio - 1) * x * x / (2 * this.kneeDb);
    }
    if (over <= 0) return 0;
    return over * (1 / this.ratio - 1);
  }
  process(left, right) {
    const level = Math.max(Math.abs(left), Math.abs(right));
    const attackCoeff = 1 - Math.exp(-1 / (this.sampleRate * this.attackMs / 1000));
    const releaseCoeff = 1 - Math.exp(-1 / (this.sampleRate * this.releaseMs / 1000));
    const coeff = level > this.envelope ? attackCoeff : releaseCoeff;
    this.envelope += coeff * (level - this.envelope);
    const levelDb = 20 * Math.log10(Math.max(1e-9, this.envelope));
    this.gainReductionDb = this.computeGainDb(levelDb);
    const gain = Math.pow(10, (this.gainReductionDb + this.makeupDb) / 20);
    return { left: left * gain, right: right * gain };
  }
  reset() { this.envelope = 0; this.gainReductionDb = 0; }
}
export class Limiter {
  constructor(sampleRate = 44100, ceilingDb = -0.3, releaseMs = 50) {
    this.sampleRate = sampleRate;
    this.ceiling = Math.pow(10, ceilingDb / 20);
    this.releaseMs = releaseMs;
    this.gain = 1;
  }
  process(left, right) {
    const peak = Math.max(Math.abs(left), Math.abs(right));
    const target = peak > this.ceiling ? this.ceiling / peak : 1;
    if (target < this.gain) this.gain = target;
    else {
      const coeff = 1 - Math.exp(-1 / (this.sampleRate * this.releaseMs / 1000));
      this.gain += coeff * (target - this.gain);
    }
    return { left: left * this.gain, right: right * this.gain };
  }
  reset() { this.gain = 1; }
}
export class ThreeBandEq {
  constructor(sampleRate = 44100, params = {}) {
    this.lowL = new BiquadFilter(sampleRate, "lowshelf", params.lowHz ?? 200, 0.7, params.lowDb ?? 0);
    this.lowR = new BiquadFilter(sampleRate, "lowshelf", params.lowHz ?? 200, 0.7, params.lowDb ?? 0);
    this.midL = new BiquadFilter(sampleRate, "peaking", params.midHz ?? 1000, params.midQ ?? 0.9, params.midDb ?? 0);
    this.midR = new BiquadFilter(sampleRate, "peaking", params.midHz ?? 1000, params.midQ ?? 0.9, params.midDb ?? 0);
    this.highL = new BiquadFilter(sampleRate, "highshelf", params.highHz ?? 6000, 0.7, params.highDb ?? 0);
    this.highR = new BiquadFilter(sampleRate, "highshelf", params.highHz ?? 6000, 0.7, params.highDb ?? 0);
  }
  setParams(params) {
    if (params.lowDb !== undefined) { this.lowL.setParams({ gainDb: params.lowDb }); this.lowR.setParams({ gainDb: params.lowDb }); }
    if (params.midDb !== undefined) { this.midL.setParams({ gainDb: params.midDb }); this.midR.setParams({ gainDb: params.midDb }); }
    if (params.highDb !== undefined) { this.highL.setParams({ gainDb: params.highDb }); this.highR.setParams({ gainDb: params.highDb }); }
    if (params.midHz !== undefined) { this.midL.setParams({ frequency: params.midHz }); this.midR.setParams({ frequency: params.midHz }); }
  }
  process(left, right) {
    let l = this.lowL.process(left);
    l = this.midL.process(l);
    l = this.highL.process(l);
    let r = this.lowR.process(right);
    r = this.midR.process(r);
    r = this.highR.process(r);
    return { left: l, right: r };
  }
  reset() {
    this.lowL.reset(); this.lowR.reset();
    this.midL.reset(); this.midR.reset();
    this.highL.reset(); this.highR.reset();
  }
}
export class Tremolo {
  constructor(sampleRate = 44100, params = {}) {
    this.lfo = new Lfo(sampleRate, { rateHz: params.rateHz ?? 5, shape: params.shape ?? "sine" });
    this.depth = params.depth ?? 0.6;
    this.stereoPhase = params.stereoPhase ?? 0.5;
    this.phaseOffset = 0;
    this.sampleRate = sampleRate;
    this.rateHz = params.rateHz ?? 5;
  }
  process(left, right) {
    const v = this.lfo.process();
    const gainL = 1 - clamp01(this.depth) * (0.5 - 0.5 * v);
    const vR = Math.sin(TAU * wrapPhase(this.lfo.phase + this.stereoPhase));
    const gainR = 1 - clamp01(this.depth) * (0.5 - 0.5 * vR);
    return { left: left * gainL, right: right * gainR };
  }
  reset() { this.lfo.reset(); }
}
export class RingModulator {
  constructor(sampleRate = 44100, frequency = 440, mix = 0.5) {
    this.sampleRate = sampleRate;
    this.frequency = frequency;
    this.mix = mix;
    this.phase = 0;
  }
  process(left, right) {
    const carrier = Math.sin(TAU * this.phase);
    this.phase = wrapPhase(this.phase + this.frequency / this.sampleRate);
    return {
      left: left * (1 - this.mix) + left * carrier * this.mix,
      right: right * (1 - this.mix) + right * carrier * this.mix,
    };
  }
  reset() { this.phase = 0; }
}
export function stereoWidener(left, right, width = 1) {
  const mid = (left + right) / 2;
  const side = (left - right) / 2;
  return { left: mid + side * width, right: mid - side * width };
}
export class EffectsChain {
  constructor(sampleRate = 44100, params = {}) {
    this.sampleRate = sampleRate;
    this.distortion = new Distortion(sampleRate, params.distortion ?? {});
    this.chorus = new Chorus(sampleRate, params.chorus ?? {});
    this.delay = new StereoDelay(sampleRate, params.delay ?? {});
    this.reverb = new FreeverbReverb(sampleRate, params.reverb ?? {});
    this.eq = new ThreeBandEq(sampleRate, params.eq ?? {});
    this.compressor = new Compressor(sampleRate, params.compressor ?? {});
    this.limiter = new Limiter(sampleRate, params.ceilingDb ?? -0.3);
    this.enabled = {
      distortion: params.distortion?.enabled ?? false,
      chorus: params.chorus?.enabled ?? false,
      delay: params.delay?.enabled ?? false,
      reverb: params.reverb?.enabled ?? false,
      eq: params.eq?.enabled ?? true,
      compressor: params.compressor?.enabled ?? false,
      limiter: params.limiterEnabled ?? true,
    };
  }
  setEnabled(name, enabled) {
    if (!(name in this.enabled)) throw new RangeError("unknown effect " + name);
    this.enabled[name] = Boolean(enabled);
  }
  process(left, right) {
    let frame = { left, right };
    if (this.enabled.distortion) frame = this.distortion.process(frame.left, frame.right);
    if (this.enabled.eq) frame = this.eq.process(frame.left, frame.right);
    if (this.enabled.chorus) frame = this.chorus.process(frame.left, frame.right);
    if (this.enabled.delay) frame = this.delay.process(frame.left, frame.right);
    if (this.enabled.reverb) frame = this.reverb.process(frame.left, frame.right);
    if (this.enabled.compressor) frame = this.compressor.process(frame.left, frame.right);
    if (this.enabled.limiter) frame = this.limiter.process(frame.left, frame.right);
    return frame;
  }
  processBlock(leftIn, rightIn) {
    const left = new Float32Array(leftIn.length);
    const right = new Float32Array(rightIn.length);
    for (let i = 0; i < leftIn.length; i++) {
      const frame = this.process(leftIn[i], rightIn[i]);
      left[i] = frame.left;
      right[i] = frame.right;
    }
    return { left, right };
  }
  reset() {
    this.distortion.reset(); this.chorus.reset(); this.delay.reset();
    this.reverb.reset(); this.eq.reset(); this.compressor.reset(); this.limiter.reset();
  }
}
