import { Module, clamp, clamp01, makePort, risingEdge, fallingEdge, shapeCurve } from "./core.mjs";
export class AdsrEnvelope extends Module {
  constructor(id = "env", params = {}) {
    super(
      id,
      "adsr",
      {
        attack: 0.01,
        decay: 0.2,
        sustain: 0.6,
        release: 0.3,
        curve: "linear",
        retrigger: true,
        amount: 1,
        ...params,
      },
      [makePort("gate", "gate", 0), makePort("velocity", "cv", 1)],
      [makePort("out", "cv"), makePort("inverted", "cv"), makePort("eoc", "gate")],
    );
    this.stage = "idle";
    this.value = 0;
    this.stageSamples = 0;
    this.startValue = 0;
    this.prevGate = 0;
    this.velocity = 1;
  }
  reset() {
    this.stage = "idle"; this.value = 0;
    this.stageSamples = 0; this.startValue = 0;
    this.prevGate = 0; this.velocity = 1;
  }
  stageLength(stage, sampleRate) {
    const seconds =
      stage === "attack"
        ? this.params.attack
        : stage === "decay"
          ? this.params.decay
          : stage === "release"
            ? this.params.release
            : 0;
    return Math.max(1, Math.round(seconds * sampleRate));
  }
  begin(stage, fromValue) {
    this.stage = stage;
    this.stageSamples = 0;
    this.startValue = fromValue;
  }
  process(inputs, outputs, ctx) {
    const sr = ctx.sampleRate;
    for (let i = 0; i < ctx.blockSize; i++) {
      const gate = inputs.gate[i];
      if (risingEdge(this.prevGate, gate)) {
        if (this.stage === "idle" || this.params.retrigger) {
          this.velocity = clamp(inputs.velocity[i], 0, 1.5) || 1;
          this.begin("attack", this.value);
        }
      }
      if (fallingEdge(this.prevGate, gate) && this.stage !== "idle") {
        this.begin("release", this.value);
      }
      this.prevGate = gate;
      let eoc = 0;
      if (this.stage === "attack") {
        this.stageSamples += 1;
        const t = clamp01(this.stageSamples / this.stageLength("attack", sr));
        this.value = this.startValue + (1 - this.startValue) * shapeCurve(t, this.params.curve);
        if (t >= 1) this.begin("decay", 1);
      } else if (this.stage === "decay") {
        this.stageSamples += 1;
        const t = clamp01(this.stageSamples / this.stageLength("decay", sr));
        const sustain = clamp01(this.params.sustain);
        this.value = 1 + (sustain - 1) * shapeCurve(t, this.params.curve);
        if (t >= 1) this.stage = "sustain";
      } else if (this.stage === "sustain") {
        this.value = clamp01(this.params.sustain);
      } else if (this.stage === "release") {
        this.stageSamples += 1;
        const t = clamp01(this.stageSamples / this.stageLength("release", sr));
        this.value = this.startValue * (1 - shapeCurve(t, this.params.curve));
        if (t >= 1) {
          this.value = 0;
          this.stage = "idle";
          eoc = 1;
        }
      } else {
        this.value = 0;
      }
      const scaled = this.value * this.velocity * this.params.amount;
      outputs.out[i] = scaled;
      outputs.inverted[i] = (1 - this.value) * this.params.amount;
      outputs.eoc[i] = eoc;
    }
  }
}
export class AdEnvelope extends Module {
  constructor(id = "ad", params = {}) {
    super(
      id,
      "ad",
      { attack: 0.005, decay: 0.25, curve: "exp", loop: false, amount: 1, ...params },
      [makePort("trigger", "gate", 0), makePort("velocity", "cv", 1)],
      [makePort("out", "cv"), makePort("eoc", "gate")],
    );
    this.stage = "idle";
    this.value = 0;
    this.stageSamples = 0;
    this.prevTrigger = 0;
    this.velocity = 1;
  }
  reset() {
    this.stage = "idle"; this.value = 0;
    this.stageSamples = 0; this.prevTrigger = 0;
    this.velocity = 1;
  }
  triggerNow(velocity = 1) {
    this.stage = "attack";
    this.stageSamples = 0;
    this.velocity = clamp(velocity, 0, 1.5) || 1;
  }
  process(inputs, outputs, ctx) {
    const sr = ctx.sampleRate;
    const attackSamples = Math.max(1, Math.round(this.params.attack * sr));
    const decaySamples = Math.max(1, Math.round(this.params.decay * sr));
    for (let i = 0; i < ctx.blockSize; i++) {
      if (risingEdge(this.prevTrigger, inputs.trigger[i])) this.triggerNow(inputs.velocity[i]);
      this.prevTrigger = inputs.trigger[i];
      let eoc = 0;
      if (this.stage === "attack") {
        this.stageSamples += 1;
        const t = clamp01(this.stageSamples / attackSamples);
        this.value = shapeCurve(t, this.params.curve === "exp" ? "linear" : this.params.curve);
        if (t >= 1) {
          this.stage = "decay";
          this.stageSamples = 0;
        }
      } else if (this.stage === "decay") {
        this.stageSamples += 1;
        const t = clamp01(this.stageSamples / decaySamples);
        this.value = 1 - shapeCurve(t, this.params.curve);
        if (t >= 1) {
          this.value = 0;
          eoc = 1;
          if (this.params.loop) this.triggerNow(this.velocity);
          else this.stage = "idle";
        }
      } else {
        this.value = 0;
      }
      outputs.out[i] = this.value * this.velocity * this.params.amount;
      outputs.eoc[i] = eoc;
    }
  }
}
export class DadsrEnvelope extends Module {
  constructor(id = "dadsr", params = {}) {
    super(
      id,
      "dadsr",
      {
        delay: 0.05,
        attack: 0.01,
        decay: 0.2,
        sustain: 0.6,
        release: 0.3,
        curve: "linear",
        amount: 1,
        ...params,
      },
      [makePort("gate", "gate", 0), makePort("velocity", "cv", 1)],
      [makePort("out", "cv"), makePort("inverted", "cv"), makePort("eoc", "gate")],
    );
    this.stage = "idle";
    this.value = 0;
    this.stageSamples = 0;
    this.startValue = 0;
    this.prevGate = 0;
    this.velocity = 1;
  }
  reset() {
    this.stage = "idle"; this.value = 0;
    this.stageSamples = 0; this.startValue = 0;
    this.prevGate = 0; this.velocity = 1;
  }
  lengthFor(stage, sampleRate) {
    const map = {
      delay: this.params.delay,
      attack: this.params.attack,
      decay: this.params.decay,
      release: this.params.release,
    };
    return Math.max(1, Math.round((map[stage] ?? 0) * sampleRate));
  }
  begin(stage, fromValue = this.value) {
    this.stage = stage;
    this.stageSamples = 0;
    this.startValue = fromValue;
  }
  process(inputs, outputs, ctx) {
    const sr = ctx.sampleRate;
    for (let i = 0; i < ctx.blockSize; i++) {
      const gate = inputs.gate[i];
      if (risingEdge(this.prevGate, gate)) {
        this.velocity = clamp(inputs.velocity[i], 0, 1.5) || 1;
        this.begin(this.params.delay > 0 ? "delay" : "attack", 0);
        this.value = 0;
      }
      if (fallingEdge(this.prevGate, gate) && this.stage !== "idle") this.begin("release");
      this.prevGate = gate;
      let eoc = 0;
      if (this.stage === "delay") {
        this.stageSamples += 1;
        this.value = 0;
        if (this.stageSamples >= this.lengthFor("delay", sr)) this.begin("attack", 0);
      } else if (this.stage === "attack") {
        this.stageSamples += 1;
        const t = clamp01(this.stageSamples / this.lengthFor("attack", sr));
        this.value = shapeCurve(t, this.params.curve);
        if (t >= 1) this.begin("decay", 1);
      } else if (this.stage === "decay") {
        this.stageSamples += 1;
        const t = clamp01(this.stageSamples / this.lengthFor("decay", sr));
        this.value = 1 + (clamp01(this.params.sustain) - 1) * shapeCurve(t, this.params.curve);
        if (t >= 1) this.stage = "sustain";
      } else if (this.stage === "sustain") {
        this.value = clamp01(this.params.sustain);
      } else if (this.stage === "release") {
        this.stageSamples += 1;
        const t = clamp01(this.stageSamples / this.lengthFor("release", sr));
        this.value = this.startValue * (1 - shapeCurve(t, this.params.curve));
        if (t >= 1) {
          this.value = 0;
          this.stage = "idle";
          eoc = 1;
        }
      }
      outputs.out[i] = this.value * this.velocity * this.params.amount;
      outputs.inverted[i] = (1 - this.value) * this.params.amount;
      outputs.eoc[i] = eoc;
    }
  }
}
export class EnvelopeFollower extends Module {
  constructor(id = "follower", params = {}) {
    super(
      id,
      "envelopeFollower",
      { attack: 0.005, release: 0.15, gain: 1, ...params },
      [makePort("in", "audio", 0)],
      [makePort("out", "cv"), makePort("gate", "gate")],
    );
    this.value = 0;
  }
  reset() {
    this.value = 0;
  }
  process(inputs, outputs, ctx) {
    const attackCoeff = 1 - Math.exp(-1 / Math.max(1, this.params.attack * ctx.sampleRate));
    const releaseCoeff = 1 - Math.exp(-1 / Math.max(1, this.params.release * ctx.sampleRate));
    for (let i = 0; i < ctx.blockSize; i++) {
      const rectified = Math.abs(inputs.in[i]) * this.params.gain;
      const coeff = rectified > this.value ? attackCoeff : releaseCoeff;
      this.value += coeff * (rectified - this.value);
      outputs.out[i] = this.value;
      outputs.gate[i] = this.value > 0.2 ? 1 : 0;
    }
  }
}
export class ArEnvelope extends Module {
  constructor(id = "ar", params = {}) {
    super(
      id,
      "arEnvelope",
      { attack: 0.02, release: 0.2, curve: "sine", amount: 1, ...params },
      [makePort("gate", "gate", 0)],
      [makePort("out", "cv")],
    );
    this.value = 0;
    this.stage = "idle";
    this.stageSamples = 0;
    this.startValue = 0;
    this.prevGate = 0;
  }
  reset() {
    this.value = 0; this.stage = "idle";
    this.stageSamples = 0; this.prevGate = 0;
  }
  process(inputs, outputs, ctx) {
    for (let i = 0; i < ctx.blockSize; i++) {
      if (risingEdge(this.prevGate, inputs.gate[i])) {
        this.stage = "attack";
        this.stageSamples = 0;
        this.startValue = this.value;
      }
      if (fallingEdge(this.prevGate, inputs.gate[i])) {
        this.stage = "release";
        this.stageSamples = 0;
        this.startValue = this.value;
      }
      this.prevGate = inputs.gate[i];
      if (this.stage === "attack") {
        this.stageSamples += 1;
        const len = Math.max(1, Math.round(this.params.attack * ctx.sampleRate));
        const t = clamp01(this.stageSamples / len);
        this.value = this.startValue + (1 - this.startValue) * shapeCurve(t, this.params.curve);
        if (t >= 1) this.stage = "hold";
      } else if (this.stage === "release") {
        this.stageSamples += 1;
        const len = Math.max(1, Math.round(this.params.release * ctx.sampleRate));
        const t = clamp01(this.stageSamples / len);
        this.value = this.startValue * (1 - shapeCurve(t, this.params.curve));
        if (t >= 1) this.stage = "idle";
      }
      outputs.out[i] = this.value * this.params.amount;
    }
  }
}
export class PulseGenerator extends Module {
  constructor(id = "pulse", params = {}) {
    super(
      id,
      "pulseGenerator",
      { width: 0.01, ...params },
      [makePort("trigger", "gate", 0)],
      [makePort("out", "gate")],
    );
    this.remaining = 0;
    this.prev = 0;
  }
  reset() {
    this.remaining = 0; this.prev = 0;
  }
  process(inputs, outputs, ctx) {
    const widthSamples = Math.max(1, Math.round(this.params.width * ctx.sampleRate));
    for (let i = 0; i < ctx.blockSize; i++) {
      if (risingEdge(this.prev, inputs.trigger[i])) this.remaining = widthSamples;
      this.prev = inputs.trigger[i];
      outputs.out[i] = this.remaining > 0 ? 1 : 0;
      if (this.remaining > 0) this.remaining -= 1;
    }
  }
}
export function envelopePeakTime(params) {
  return (params.delay ?? 0) + params.attack;
}
export function envelopeTotalTime(params, gateHold = 0) {
  return (params.delay ?? 0) + params.attack + params.decay + gateHold + (params.release ?? 0);
}
export class SegmentEnvelope extends Module {
  constructor(id = "segments", params = {}) {
    super(
      id,
      "segmentEnvelope",
      {
        segments: [
          { time: 0.01, level: 1, curve: "linear" },
          { time: 0.2, level: 0.5, curve: "exp" },
          { time: 0.4, level: 0.7, curve: "sine" },
        ],
        releaseTime: 0.3,
        sustainSegment: 2,
        loop: false,
        amount: 1,
        ...params,
      },
      [makePort("gate", "gate", 0), makePort("velocity", "cv", 1)],
      [makePort("out", "cv"), makePort("segmentOut", "cv"), makePort("eoc", "gate")],
    );
    this.segmentIndex = -1;
    this.segmentSamples = 0;
    this.value = 0;
    this.startLevel = 0;
    this.prevGate = 0;
    this.releasing = false;
    this.releaseStart = 0;
    this.velocity = 1;
  }
  reset() {
    this.segmentIndex = -1; this.segmentSamples = 0;
    this.value = 0; this.startLevel = 0;
    this.prevGate = 0; this.releasing = false;
    this.velocity = 1;
  }
  totalTime() {
    return this.params.segments.reduce((sum, segment) => sum + Math.max(0, segment.time), 0);
  }
  setSegments(segments) {
    if (!Array.isArray(segments) || segments.length === 0) throw new RangeError("segments must be non-empty");
    this.params.segments = segments.map((segment) => ({
      time: Math.max(0.0001, segment.time ?? 0.1),
      level: clamp(segment.level ?? 0, 0, 1.5),
      curve: segment.curve ?? "linear",
    }));
    return this;
  }
  beginSegment(index) {
    this.segmentIndex = index;
    this.segmentSamples = 0;
    this.startLevel = this.value;
    this.releasing = false;
  }
  process(inputs, outputs, ctx) {
    const segments = this.params.segments;
    for (let i = 0; i < ctx.blockSize; i++) {
      const gate = inputs.gate[i];
      if (risingEdge(this.prevGate, gate)) {
        this.velocity = clamp(inputs.velocity[i], 0, 1.5) || 1;
        this.value = 0;
        this.beginSegment(0);
      }
      if (fallingEdge(this.prevGate, gate) && this.segmentIndex >= 0) {
        this.releasing = true;
        this.segmentSamples = 0;
        this.releaseStart = this.value;
      }
      this.prevGate = gate;
      let eoc = 0;
      if (this.releasing) {
        this.segmentSamples += 1;
        const releaseSamples = Math.max(1, Math.round(this.params.releaseTime * ctx.sampleRate));
        const t = clamp01(this.segmentSamples / releaseSamples);
        this.value = this.releaseStart * (1 - shapeCurve(t, "exp"));
        if (t >= 1) {
          this.value = 0;
          this.segmentIndex = -1;
          this.releasing = false;
          eoc = 1;
        }
      } else if (this.segmentIndex >= 0 && this.segmentIndex < segments.length) {
        const segment = segments[this.segmentIndex];
        const isSustain = this.segmentIndex === this.params.sustainSegment && gate >= 0.5;
        if (isSustain && this.segmentSamples > Math.round(segment.time * ctx.sampleRate)) {
          this.value = segment.level;
        } else {
          this.segmentSamples += 1;
          const length = Math.max(1, Math.round(segment.time * ctx.sampleRate));
          const t = clamp01(this.segmentSamples / length);
          this.value = this.startLevel + (segment.level - this.startLevel) * shapeCurve(t, segment.curve);
          if (t >= 1 && !isSustain) {
            if (this.segmentIndex + 1 < segments.length) this.beginSegment(this.segmentIndex + 1);
            else if (this.params.loop) this.beginSegment(0);
            else {
              this.segmentIndex = -1;
              eoc = 1;
            }
          }
        }
      }
      outputs.out[i] = this.value * this.velocity * this.params.amount;
      outputs.segmentOut[i] = this.segmentIndex;
      outputs.eoc[i] = eoc;
    }
  }
}
