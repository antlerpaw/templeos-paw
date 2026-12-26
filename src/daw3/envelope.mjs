import { clamp, clamp01, lerp, TAU } from "./util.mjs";
export const ENVELOPE_STAGES = ["idle", "attack", "hold", "decay", "sustain", "release", "done"];
function curveValue(t, curve) {
  const x = clamp01(t);
  if (curve === "linear") return x;
  if (curve === "exponential") return 1 - Math.pow(1 - x, 3);
  if (curve === "logarithmic") return Math.pow(x, 2.2);
  if (curve === "sCurve") return x * x * (3 - 2 * x);
  return x;
}
export class AdsrEnvelope {
  constructor(opts = {}) {
    this.attack = opts.attack ?? 0.005;
    this.hold = opts.hold ?? 0;
    this.decay = opts.decay ?? 0.18;
    this.sustain = clamp01(opts.sustain ?? 0.7);
    this.release = opts.release ?? 0.25;
    this.attackCurve = opts.attackCurve ?? "exponential";
    this.decayCurve = opts.decayCurve ?? "exponential";
    this.releaseCurve = opts.releaseCurve ?? "exponential";
    this.velocitySensitivity = clamp01(opts.velocitySensitivity ?? 0);
    this.keyTrack = opts.keyTrack ?? 0;
    this.stage = "idle";
    this.value = 0;
    this.stageTime = 0;
    this.releaseStart = 0;
    this.velocity = 1;
    this.note = 60;
    this.sampleRate = opts.sampleRate ?? 48000;
  }
  clone() {
    const e = new AdsrEnvelope(this.toJSON());
    e.sampleRate = this.sampleRate;
    return e;
  }
  toJSON() {
    return {
      attack: this.attack,
      hold: this.hold,
      decay: this.decay,
      sustain: this.sustain,
      release: this.release,
      attackCurve: this.attackCurve,
      decayCurve: this.decayCurve,
      releaseCurve: this.releaseCurve,
      velocitySensitivity: this.velocitySensitivity,
      keyTrack: this.keyTrack,
    };
  }
  static fromJSON(data) {
    return new AdsrEnvelope(data ?? {});
  }
  timeScale() {
    const keyFactor = Math.pow(2, (-this.keyTrack * (this.note - 60)) / 12);
    return clamp(keyFactor, 0.05, 20);
  }
  peakLevel() {
    return lerp(1, this.velocity, this.velocitySensitivity);
  }
  trigger(velocity = 1, note = 60) {
    this.velocity = clamp01(velocity);
    this.note = note;
    this.stage = "attack";
    this.stageTime = 0;
    this.value = 0;
  }
  retrigger(velocity = 1, note = 60) {
    const current = this.value;
    this.trigger(velocity, note);
    this.value = current;
    this.stageTime = this.attack * current;
  }
  releaseNote() {
    if (this.stage === "idle" || this.stage === "done" || this.stage === "release") return;
    this.stage = "release";
    this.stageTime = 0;
    this.releaseStart = this.value;
  }
  isActive() {
    return this.stage !== "idle" && this.stage !== "done";
  }
  isReleasing() {
    return this.stage === "release";
  }
  next(sampleRate = this.sampleRate) {
    const dt = 1 / sampleRate;
    const scale = this.timeScale();
    if (this.stage === "idle" || this.stage === "done") {
      this.value = 0;
      return 0;
    }
    this.stageTime += dt;
    if (this.stage === "attack") {
      const dur = Math.max(0.0001, this.attack * scale);
      const t = this.stageTime / dur;
      this.value = this.peakLevel() * curveValue(t, this.attackCurve);
      if (t >= 1) {
        this.value = this.peakLevel();
        this.stage = this.hold > 0 ? "hold" : "decay";
        this.stageTime = 0;
      }
    } else if (this.stage === "hold") {
      this.value = this.peakLevel();
      if (this.stageTime >= this.hold * scale) {
        this.stage = "decay";
        this.stageTime = 0;
      }
    } else if (this.stage === "decay") {
      const dur = Math.max(0.0001, this.decay * scale);
      const t = clamp01(this.stageTime / dur);
      const target = this.sustain * this.peakLevel();
      const shaped = curveValue(t, this.decayCurve);
      this.value = lerp(this.peakLevel(), target, shaped);
      if (t >= 1) {
        this.stage = "sustain";
        this.stageTime = 0;
        this.value = target;
      }
    } else if (this.stage === "sustain") {
      this.value = this.sustain * this.peakLevel();
    } else if (this.stage === "release") {
      const dur = Math.max(0.0001, this.release * scale);
      const t = clamp01(this.stageTime / dur);
      const shaped = curveValue(t, this.releaseCurve);
      this.value = this.releaseStart * (1 - shaped);
      if (t >= 1 || this.value < 0.00001) {
        this.value = 0;
        this.stage = "done";
      }
    }
    return this.value;
  }
  render(seconds, sampleRate = 48000, gateSeconds = null) {
    const n = Math.round(seconds * sampleRate);
    const out = new Float32Array(n);
    const gate = gateSeconds === null ? n : Math.round(gateSeconds * sampleRate);
    for (let i = 0; i < n; i++) {
      if (i === gate) this.releaseNote();
      out[i] = this.next(sampleRate);
    }
    return out;
  }
  valueAt(timeSeconds, gateSeconds = Infinity) {
    const clone = this.clone();
    clone.trigger(this.velocity || 1, this.note);
    const steps = Math.max(1, Math.round(timeSeconds * 1000));
    let v = 0;
    for (let i = 0; i < steps; i++) {
      const t = i / 1000;
      if (t >= gateSeconds && clone.stage !== "release") clone.releaseNote();
      v = clone.next(1000);
    }
    return v;
  }
}
export class ModEnvelope {
  constructor(points = null, opts = {}) {
    this.points = points ?? [
      { time: 0, value: 0, curve: "linear" },
      { time: 0.02, value: 1, curve: "exponential" },
      { time: 0.35, value: 0.35, curve: "exponential" },
      { time: 1.2, value: 0, curve: "linear" },
    ];
    this.loopStart = opts.loopStart ?? -1;
    this.loopEnd = opts.loopEnd ?? -1;
    this.sustainPoint = opts.sustainPoint ?? -1;
    this.releaseTime = opts.releaseTime ?? 0.2;
    this.bipolar = opts.bipolar ?? false;
    this.amount = opts.amount ?? 1;
    this.reset();
  }
  reset() {
    this.time = 0;
    this.value = this.points[0]?.value ?? 0;
    this.released = false;
    this.releaseStartValue = 0;
    this.releaseElapsed = 0;
    this.active = false;
  }
  trigger() {
    this.reset();
    this.active = true;
  }
  releaseNote() {
    if (!this.active) return;
    this.released = true;
    this.releaseStartValue = this.value;
    this.releaseElapsed = 0;
  }
  isActive() {
    return this.active;
  }
  addPoint(time, value, curve = "linear") {
    this.points.push({ time, value, curve });
    this.points.sort((a, b) => a.time - b.time);
    return this;
  }
  removePoint(index) {
    if (index >= 0 && index < this.points.length) this.points.splice(index, 1);
    return this;
  }
  duration() {
    return this.points.length ? this.points[this.points.length - 1].time : 0;
  }
  valueAtTime(t) {
    if (!this.points.length) return 0;
    if (t <= this.points[0].time) return this.points[0].value;
    for (let i = 1; i < this.points.length; i++) {
      const prev = this.points[i - 1];
      const cur = this.points[i];
      if (t <= cur.time) {
        const span = Math.max(1e-9, cur.time - prev.time);
        const frac = (t - prev.time) / span;
        return lerp(prev.value, cur.value, curveValue(frac, cur.curve));
      }
    }
    return this.points[this.points.length - 1].value;
  }
  next(sampleRate = 48000) {
    if (!this.active) return 0;
    const dt = 1 / sampleRate;
    if (this.released) {
      this.releaseElapsed += dt;
      const t = clamp01(this.releaseElapsed / Math.max(0.001, this.releaseTime));
      this.value = this.releaseStartValue * (1 - curveValue(t, "exponential"));
      if (t >= 1) {
        this.active = false;
        this.value = 0;
      }
      return this.output();
    }
    this.time += dt;
    if (this.sustainPoint >= 0 && this.points[this.sustainPoint]) {
      const sustainTime = this.points[this.sustainPoint].time;
      if (this.time > sustainTime) this.time = sustainTime;
    }
    if (this.loopStart >= 0 && this.loopEnd > this.loopStart && this.time >= this.loopEnd) {
      this.time = this.loopStart + (this.time - this.loopEnd);
    }
    this.value = this.valueAtTime(this.time);
    if (this.time >= this.duration() && this.loopStart < 0 && this.sustainPoint < 0) {
      if (Math.abs(this.value) < 0.0001) this.active = false;
    }
    return this.output();
  }
  output() {
    const v = this.bipolar ? this.value * 2 - 1 : this.value;
    return v * this.amount;
  }
  toJSON() {
    return {
      points: this.points.map((p) => ({ ...p })),
      loopStart: this.loopStart,
      loopEnd: this.loopEnd,
      sustainPoint: this.sustainPoint,
      releaseTime: this.releaseTime,
      bipolar: this.bipolar,
      amount: this.amount,
    };
  }
  static fromJSON(data) {
    if (!data) return new ModEnvelope();
    return new ModEnvelope(data.points, data);
  }
}
export class Lfo {
  constructor(opts = {}) {
    this.rateHz = opts.rateHz ?? 5;
    this.waveform = opts.waveform ?? "sine";
    this.depth = opts.depth ?? 1;
    this.delay = opts.delay ?? 0;
    this.fadeIn = opts.fadeIn ?? 0;
    this.phase = opts.phase ?? 0;
    this.bipolar = opts.bipolar ?? true;
    this.syncDivision = opts.syncDivision ?? null;
    this.retrigger = opts.retrigger ?? true;
    this.elapsed = 0;
    this.currentPhase = this.phase;
    this.randomValue = 0;
    this.lastCycle = -1;
    this.sampleHoldValue = 0;
  }
  clone() {
    return new Lfo({ ...this, phase: this.phase });
  }
  trigger() {
    this.elapsed = 0;
    if (this.retrigger) this.currentPhase = this.phase;
    this.lastCycle = -1;
  }
  setRateFromSync(bpm, divisionBeats) {
    const secondsPerCycle = (divisionBeats * 60) / bpm;
    this.rateHz = 1 / Math.max(0.001, secondsPerCycle);
    this.syncDivision = divisionBeats;
    return this.rateHz;
  }
  waveformValue(phase) {
    const p = phase - Math.floor(phase);
    if (this.waveform === "sine") return Math.sin(TAU * p);
    if (this.waveform === "triangle") return 1 - 4 * Math.abs(Math.round(p - 0.25) - (p - 0.25));
    if (this.waveform === "saw") return 2 * p - 1;
    if (this.waveform === "rampDown") return 1 - 2 * p;
    if (this.waveform === "square") return p < 0.5 ? 1 : -1;
    if (this.waveform === "pulse25") return p < 0.25 ? 1 : -1;
    if (this.waveform === "sampleHold") return this.sampleHoldValue;
    if (this.waveform === "smoothRandom") {
      return Math.sin(TAU * p) * 0.6 + Math.sin(TAU * p * 2.7 + 1.3) * 0.4;
    }
    throw new Error(`unknown lfo waveform: ${this.waveform}`);
  }
  next(sampleRate = 48000) {
    const dt = 1 / sampleRate;
    this.elapsed += dt;
    this.currentPhase += this.rateHz * dt;
    const cycle = Math.floor(this.currentPhase);
    if (cycle !== this.lastCycle) {
      this.lastCycle = cycle;
      const seed = Math.sin(cycle * 127.1 + 311.7) * 43758.5453;
      this.sampleHoldValue = (seed - Math.floor(seed)) * 2 - 1;
    }
    let amp = this.depth;
    if (this.elapsed < this.delay) amp = 0;
    else if (this.fadeIn > 0) amp *= clamp01((this.elapsed - this.delay) / this.fadeIn);
    const raw = this.waveformValue(this.currentPhase);
    const shaped = this.bipolar ? raw : (raw + 1) / 2;
    return shaped * amp;
  }
  render(seconds, sampleRate = 48000) {
    const out = new Float32Array(Math.round(seconds * sampleRate));
    for (let i = 0; i < out.length; i++) out[i] = this.next(sampleRate);
    return out;
  }
  toJSON() {
    return {
      rateHz: this.rateHz,
      waveform: this.waveform,
      depth: this.depth,
      delay: this.delay,
      fadeIn: this.fadeIn,
      phase: this.phase,
      bipolar: this.bipolar,
      syncDivision: this.syncDivision,
      retrigger: this.retrigger,
    };
  }
  static fromJSON(data) {
    return new Lfo(data ?? {});
  }
}
export const MOD_SOURCES = ["lfo1", "lfo2", "modEnv", "ampEnv", "velocity", "keyTrack", "modWheel", "aftertouch", "pitchBend", "random"];
export const MOD_DESTINATIONS = ["pitch", "cutoff", "resonance", "amp", "pan", "grainPosition", "grainSize", "sampleStart"];
export class ModMatrix {
  constructor(routes = []) {
    this.routes = routes.map((r) => ({ ...r }));
  }
  addRoute(source, destination, amount, curve = "linear") {
    if (!MOD_SOURCES.includes(source)) throw new Error(`unknown mod source: ${source}`);
    if (!MOD_DESTINATIONS.includes(destination)) throw new Error(`unknown mod destination: ${destination}`);
    this.routes.push({ source, destination, amount, curve });
    return this;
  }
  removeRoute(index) {
    this.routes.splice(index, 1);
    return this;
  }
  clear() {
    this.routes.length = 0;
  }
  evaluate(sourceValues) {
    const out = {};
    for (const dest of MOD_DESTINATIONS) out[dest] = 0;
    for (const route of this.routes) {
      let v = sourceValues[route.source] ?? 0;
      if (route.curve === "square") v = Math.sign(v) * v * v;
      else if (route.curve === "sqrt") v = Math.sign(v) * Math.sqrt(Math.abs(v));
      else if (route.curve === "inverted") v = -v;
      out[route.destination] += v * route.amount;
    }
    return out;
  }
  routesFor(destination) {
    return this.routes.filter((r) => r.destination === destination);
  }
  toJSON() {
    return this.routes.map((r) => ({ ...r }));
  }
  static fromJSON(data) {
    return new ModMatrix(data ?? []);
  }
}
export function envelopePreset(name) {
  const presets = {
    piano: { attack: 0.002, decay: 1.4, sustain: 0.12, release: 0.35 },
    pad: { attack: 0.45, decay: 0.6, sustain: 0.78, release: 1.4 },
    pluck: { attack: 0.001, decay: 0.28, sustain: 0, release: 0.12 },
    organ: { attack: 0.008, decay: 0.05, sustain: 0.92, release: 0.09 },
    strings: { attack: 0.18, decay: 0.4, sustain: 0.82, release: 0.6 },
    bass: { attack: 0.004, decay: 0.22, sustain: 0.55, release: 0.18 },
    percussive: { attack: 0.0005, decay: 0.09, sustain: 0, release: 0.05 },
    swell: { attack: 1.2, decay: 0.8, sustain: 0.65, release: 2.0 },
  };
  if (!presets[name]) throw new Error(`unknown envelope preset: ${name}`);
  return new AdsrEnvelope(presets[name]);
}
