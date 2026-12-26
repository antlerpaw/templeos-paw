import { clamp, clamp01, lerp } from "./core.mjs";
export const ENVELOPE_CURVES = ["linear", "exponential", "logarithmic", "sCurve", "convex", "concave"];
export function applyCurve(t, curve = "linear") {
  const x = clamp01(t);
  if (curve === "linear") return x;
  if (curve === "exponential") return x * x;
  if (curve === "logarithmic") return Math.sqrt(x);
  if (curve === "sCurve") return x * x * (3 - 2 * x);
  if (curve === "convex") return Math.pow(x, 3);
  if (curve === "concave") return 1 - Math.pow(1 - x, 3);
  if (curve === "expFast") return 1 - Math.exp(-5 * x);
  if (curve === "expSlow") return (Math.exp(3 * x) - 1) / (Math.exp(3) - 1);
  throw new RangeError("unknown curve " + curve);
}
export class AdsrEnvelope {
  constructor(sampleRate = 44100, params = {}) {
    this.sampleRate = sampleRate;
    this.attack = params.attack ?? 0.01;
    this.decay = params.decay ?? 0.2;
    this.sustain = params.sustain ?? 0.7;
    this.release = params.release ?? 0.3;
    this.attackCurve = params.attackCurve ?? "linear";
    this.decayCurve = params.decayCurve ?? "exponential";
    this.releaseCurve = params.releaseCurve ?? "exponential";
    this.hold = params.hold ?? 0;
    this.delay = params.delay ?? 0;
    this.velocitySensitivity = params.velocitySensitivity ?? 0;
    this.stage = "idle";
    this.level = 0;
    this.stageTime = 0;
    this.stageStartLevel = 0;
    this.velocity = 1;
    this.gate = false;
  }
  setParams(params) {
    if (params.attack !== undefined) this.attack = Math.max(0, params.attack);
    if (params.decay !== undefined) this.decay = Math.max(0, params.decay);
    if (params.sustain !== undefined) this.sustain = clamp01(params.sustain);
    if (params.release !== undefined) this.release = Math.max(0.001, params.release);
    if (params.hold !== undefined) this.hold = Math.max(0, params.hold);
    if (params.delay !== undefined) this.delay = Math.max(0, params.delay);
    if (params.attackCurve) this.attackCurve = params.attackCurve;
    if (params.decayCurve) this.decayCurve = params.decayCurve;
    if (params.releaseCurve) this.releaseCurve = params.releaseCurve;
  }
  peakLevel() {
    const sens = clamp01(this.velocitySensitivity);
    return (1 - sens) + sens * this.velocity;
  }
  noteOn(velocity = 1, retriggerFromZero = false) {
    this.velocity = clamp01(velocity);
    this.gate = true;
    this.stageStartLevel = retriggerFromZero ? 0 : this.level;
    if (retriggerFromZero) this.level = 0;
    this.stageTime = 0;
    this.stage = this.delay > 0 ? "delay" : "attack";
  }
  noteOff() {
    this.gate = false;
    if (this.stage === "idle") return;
    this.stage = "release";
    this.stageTime = 0;
    this.stageStartLevel = this.level;
  }
  forceIdle() {
    this.stage = "idle";
    this.level = 0;
    this.gate = false;
    this.stageTime = 0;
  }
  isActive() { return this.stage !== "idle"; }
  isReleasing() { return this.stage === "release"; }
  stageDuration(stage) {
    if (stage === "delay") return this.delay;
    if (stage === "attack") return Math.max(0.0005, this.attack);
    if (stage === "hold") return this.hold;
    if (stage === "decay") return Math.max(0.0005, this.decay);
    if (stage === "release") return Math.max(0.0005, this.release);
    return Infinity;
  }
  advanceStage() {
    this.stageTime = 0;
    this.stageStartLevel = this.level;
    if (this.stage === "delay") this.stage = "attack";
    else if (this.stage === "attack") this.stage = this.hold > 0 ? "hold" : "decay";
    else if (this.stage === "hold") this.stage = "decay";
    else if (this.stage === "decay") this.stage = "sustain";
    else if (this.stage === "release") { this.stage = "idle"; this.level = 0; }
  }
  process() {
    if (this.stage === "idle") return 0;
    if (this.stage === "sustain") {
      this.level = this.sustain * this.peakLevel();
      return this.level;
    }
    const duration = this.stageDuration(this.stage);
    this.stageTime += 1 / this.sampleRate;
    const t = clamp01(this.stageTime / duration);
    const peak = this.peakLevel();
    if (this.stage === "delay") {
      this.level = this.stageStartLevel;
    } else if (this.stage === "attack") {
      this.level = lerp(this.stageStartLevel, peak, applyCurve(t, this.attackCurve));
    } else if (this.stage === "hold") {
      this.level = peak;
    } else if (this.stage === "decay") {
      const shaped = applyCurve(t, this.decayCurve);
      this.level = lerp(peak, this.sustain * peak, shaped);
    } else if (this.stage === "release") {
      const shaped = applyCurve(t, this.releaseCurve);
      this.level = lerp(this.stageStartLevel, 0, shaped);
    }
    if (t >= 1) this.advanceStage();
    return this.level;
  }
  processBlock(out) {
    for (let i = 0; i < out.length; i++) out[i] = this.process();
    return out;
  }
  timeToIdleEstimate() {
    if (this.stage === "idle") return 0;
    if (this.stage === "release") return Math.max(0, this.release - this.stageTime);
    return this.attack + this.decay + this.release;
  }
}
export class MultiSegmentEnvelope {
  constructor(sampleRate = 44100, segments = [], loopStart = -1, loopEnd = -1) {
    this.sampleRate = sampleRate;
    this.segments = segments.map((s) => ({ time: Math.max(0.0005, s.time), level: clamp01(s.level), curve: s.curve ?? "linear" }));
    this.loopStart = loopStart;
    this.loopEnd = loopEnd;
    this.index = -1;
    this.level = 0;
    this.startLevel = 0;
    this.timeInSegment = 0;
    this.gate = false;
    this.releaseTime = 0.2;
    this.releasing = false;
    this.releaseStart = 0;
    this.releaseElapsed = 0;
  }
  noteOn() {
    this.gate = true;
    this.releasing = false;
    this.index = this.segments.length ? 0 : -1;
    this.startLevel = this.level;
    this.timeInSegment = 0;
  }
  noteOff() {
    this.gate = false;
    this.releasing = true;
    this.releaseStart = this.level;
    this.releaseElapsed = 0;
  }
  isActive() { return this.index >= 0 || this.releasing; }
  process() {
    if (this.releasing) {
      this.releaseElapsed += 1 / this.sampleRate;
      const t = clamp01(this.releaseElapsed / this.releaseTime);
      this.level = lerp(this.releaseStart, 0, applyCurve(t, "exponential"));
      if (t >= 1) { this.releasing = false; this.index = -1; this.level = 0; }
      return this.level;
    }
    if (this.index < 0 || this.index >= this.segments.length) return this.level;
    const seg = this.segments[this.index];
    this.timeInSegment += 1 / this.sampleRate;
    const t = clamp01(this.timeInSegment / seg.time);
    this.level = lerp(this.startLevel, seg.level, applyCurve(t, seg.curve));
    if (t >= 1) {
      this.startLevel = seg.level;
      this.timeInSegment = 0;
      if (this.gate && this.loopEnd === this.index && this.loopStart >= 0) {
        this.index = this.loopStart;
      } else if (this.index + 1 < this.segments.length) {
        this.index++;
      } else {
        this.index = this.segments.length;
      }
    }
    return this.level;
  }
}
export class EnvelopeFollower {
  constructor(sampleRate = 44100, attackMs = 5, releaseMs = 100) {
    this.sampleRate = sampleRate;
    this.level = 0;
    this.setTimes(attackMs, releaseMs);
  }
  setTimes(attackMs, releaseMs) {
    this.attackCoeff = 1 - Math.exp(-1 / (this.sampleRate * attackMs / 1000));
    this.releaseCoeff = 1 - Math.exp(-1 / (this.sampleRate * releaseMs / 1000));
  }
  process(x) {
    const target = Math.abs(x);
    const coeff = target > this.level ? this.attackCoeff : this.releaseCoeff;
    this.level += coeff * (target - this.level);
    return this.level;
  }
  reset() { this.level = 0; }
}
export function renderAdsrCurve(params, seconds, sampleRate = 44100, gateSeconds = null) {
  const env = new AdsrEnvelope(sampleRate, params);
  const total = Math.round(seconds * sampleRate);
  const gate = gateSeconds === null ? total : Math.round(gateSeconds * sampleRate);
  const out = new Float32Array(total);
  env.noteOn(1, true);
  for (let i = 0; i < total; i++) {
    if (i === gate) env.noteOff();
    out[i] = env.process();
  }
  return out;
}
export function adsrToSegments(params) {
  return [
    { time: Math.max(0.0005, params.attack ?? 0.01), level: 1, curve: params.attackCurve ?? "linear" },
    { time: Math.max(0.0005, params.decay ?? 0.2), level: clamp01(params.sustain ?? 0.7), curve: params.decayCurve ?? "exponential" },
  ];
}
