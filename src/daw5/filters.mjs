import { Module, TAU, clamp, clamp01, makePort, risingEdge, shapeCurve } from "./core.mjs";
export function cutoffFromParams(baseCutoff, cutoffCv, voct, keyTracking) {
  const octaves = cutoffCv + voct * clamp01(keyTracking);
  return clamp(baseCutoff * Math.pow(2, octaves), 10, 20000);
}
export class LadderFilter extends Module {
  constructor(id = "ladder", params = {}) {
    super(
      id,
      "ladderFilter",
      { cutoff: 1000, resonance: 0.2, drive: 1, keyTracking: 0, mode: "lowpass", ...params },
      [
        makePort("in", "audio", 0),
        makePort("cutoffCv", "cv", 0),
        makePort("voct", "cv", 0),
        makePort("resCv", "cv", 0),
      ],
      [makePort("out", "audio"), makePort("low", "audio"), makePort("high", "audio")],
    );
    this.stage = [0, 0, 0, 0];
  }
  reset() {
    this.stage = [0, 0, 0, 0];
  }
  process(inputs, outputs, ctx) {
    const sr = ctx.sampleRate;
    for (let i = 0; i < ctx.blockSize; i++) {
      const cutoff = cutoffFromParams(
        this.params.cutoff,
        inputs.cutoffCv[i],
        inputs.voct[i],
        this.params.keyTracking,
      );
      const resonance = clamp(this.params.resonance + inputs.resCv[i], 0, 0.98);
      const g = 1 - Math.exp((-TAU * cutoff) / sr);
      const feedback = resonance * 4;
      let x = inputs.in[i] * this.params.drive;
      x = Math.tanh(x - feedback * this.stage[3]);
      for (let s = 0; s < 4; s++) {
        const input = s === 0 ? x : this.stage[s - 1];
        this.stage[s] += g * (Math.tanh(input) - this.stage[s]);
      }
      const low = this.stage[3];
      const high = inputs.in[i] - low;
      outputs.low[i] = low;
      outputs.high[i] = high;
      outputs.out[i] = this.params.mode === "highpass" ? high : low;
    }
  }
}
export class StateVariableFilter extends Module {
  constructor(id = "svf", params = {}) {
    super(
      id,
      "stateVariableFilter",
      { cutoff: 1000, resonance: 0.2, keyTracking: 0, mode: "lowpass", drive: 1, ...params },
      [
        makePort("in", "audio", 0),
        makePort("cutoffCv", "cv", 0),
        makePort("voct", "cv", 0),
        makePort("resCv", "cv", 0),
      ],
      [
        makePort("out", "audio"),
        makePort("low", "audio"),
        makePort("high", "audio"),
        makePort("band", "audio"),
        makePort("notch", "audio"),
      ],
    );
    this.ic1 = 0;
    this.ic2 = 0;
  }
  reset() {
    this.ic1 = 0;
    this.ic2 = 0;
  }
  process(inputs, outputs, ctx) {
    const sr = ctx.sampleRate;
    for (let i = 0; i < ctx.blockSize; i++) {
      const cutoff = clamp(
        cutoffFromParams(this.params.cutoff, inputs.cutoffCv[i], inputs.voct[i], this.params.keyTracking),
        10,
        sr * 0.45,
      );
      const resonance = clamp(this.params.resonance + inputs.resCv[i], 0, 0.99);
      const g = Math.tan((Math.PI * cutoff) / sr);
      const k = 2 - 2 * resonance;
      const a1 = 1 / (1 + g * (g + k));
      const a2 = g * a1;
      const a3 = g * a2;
      const x = Math.tanh(inputs.in[i] * this.params.drive);
      const v3 = x - this.ic2;
      const v1 = a1 * this.ic1 + a2 * v3;
      const v2 = this.ic2 + a2 * this.ic1 + a3 * v3;
      this.ic1 = 2 * v1 - this.ic1;
      this.ic2 = 2 * v2 - this.ic2;
      const low = v2;
      const band = v1;
      const high = x - k * v1 - v2;
      const notch = low + high;
      outputs.low[i] = low;
      outputs.band[i] = band;
      outputs.high[i] = high;
      outputs.notch[i] = notch;
      if (this.params.mode === "highpass") outputs.out[i] = high;
      else if (this.params.mode === "bandpass") outputs.out[i] = band;
      else if (this.params.mode === "notch") outputs.out[i] = notch;
      else outputs.out[i] = low;
    }
  }
}
export class BiquadFilter extends Module {
  constructor(id = "biquad", params = {}) {
    super(
      id,
      "biquadFilter",
      { mode: "lowpass", freq: 1000, q: 0.707, gainDb: 0, ...params },
      [makePort("in", "audio", 0), makePort("freqCv", "cv", 0)],
      [makePort("out", "audio")],
    );
    this.x1 = 0;
    this.x2 = 0;
    this.y1 = 0;
    this.y2 = 0;
  }
  reset() {
    this.x1 = 0;
    this.x2 = 0;
    this.y1 = 0;
    this.y2 = 0;
  }
  coefficients(freq, sampleRate) {
    const f = clamp(freq, 10, sampleRate * 0.45);
    const w = (TAU * f) / sampleRate;
    const alpha = Math.sin(w) / (2 * Math.max(0.1, this.params.q));
    const cos = Math.cos(w);
    const A = Math.pow(10, this.params.gainDb / 40);
    let b0 = 1;
    let b1 = 0;
    let b2 = 0;
    let a0 = 1;
    let a1 = 0;
    let a2 = 0;
    if (this.params.mode === "lowpass") {
      b0 = (1 - cos) / 2;
      b1 = 1 - cos;
      b2 = (1 - cos) / 2;
      a0 = 1 + alpha;
      a1 = -2 * cos;
      a2 = 1 - alpha;
    } else if (this.params.mode === "highpass") {
      b0 = (1 + cos) / 2;
      b1 = -(1 + cos);
      b2 = (1 + cos) / 2;
      a0 = 1 + alpha;
      a1 = -2 * cos;
      a2 = 1 - alpha;
    } else if (this.params.mode === "bandpass") {
      b0 = alpha;
      b1 = 0;
      b2 = -alpha;
      a0 = 1 + alpha;
      a1 = -2 * cos;
      a2 = 1 - alpha;
    } else if (this.params.mode === "notch") {
      b0 = 1;
      b1 = -2 * cos;
      b2 = 1;
      a0 = 1 + alpha;
      a1 = -2 * cos;
      a2 = 1 - alpha;
    } else if (this.params.mode === "peaking") {
      b0 = 1 + alpha * A;
      b1 = -2 * cos;
      b2 = 1 - alpha * A;
      a0 = 1 + alpha / A;
      a1 = -2 * cos;
      a2 = 1 - alpha / A;
    } else if (this.params.mode === "lowshelf") {
      const shelf = 2 * Math.sqrt(A) * alpha;
      b0 = A * (A + 1 - (A - 1) * cos + shelf);
      b1 = 2 * A * (A - 1 - (A + 1) * cos);
      b2 = A * (A + 1 - (A - 1) * cos - shelf);
      a0 = A + 1 + (A - 1) * cos + shelf;
      a1 = -2 * (A - 1 + (A + 1) * cos);
      a2 = A + 1 + (A - 1) * cos - shelf;
    } else if (this.params.mode === "highshelf") {
      const shelf = 2 * Math.sqrt(A) * alpha;
      b0 = A * (A + 1 + (A - 1) * cos + shelf);
      b1 = -2 * A * (A - 1 + (A + 1) * cos);
      b2 = A * (A + 1 + (A - 1) * cos - shelf);
      a0 = A + 1 - (A - 1) * cos + shelf;
      a1 = 2 * (A - 1 - (A + 1) * cos);
      a2 = A + 1 - (A - 1) * cos - shelf;
    } else {
      throw new RangeError(`unknown biquad mode: ${this.params.mode}`);
    }
    return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
  }
  process(inputs, outputs, ctx) {
    for (let i = 0; i < ctx.blockSize; i++) {
      const freq = this.params.freq * Math.pow(2, inputs.freqCv[i]);
      const c = this.coefficients(freq, ctx.sampleRate);
      const x = inputs.in[i];
      const y = c.b0 * x + c.b1 * this.x1 + c.b2 * this.x2 - c.a1 * this.y1 - c.a2 * this.y2;
      this.x2 = this.x1;
      this.x1 = x;
      this.y2 = this.y1;
      this.y1 = y;
      outputs.out[i] = y;
    }
  }
}
export class Vca extends Module {
  constructor(id = "vca", params = {}) {
    super(
      id,
      "vca",
      { gain: 1, response: "linear", offset: 0, cvAmount: 1, ...params },
      [makePort("in", "audio", 0), makePort("cv", "cv", 1)],
      [makePort("out", "audio")],
    );
  }
  gainFor(cv) {
    let amount = clamp(cv * this.params.cvAmount + this.params.offset, 0, 2);
    if (this.params.response === "exp") amount = amount * amount;
    if (this.params.response === "sqrt") amount = Math.sqrt(clamp01(amount));
    if (this.params.response === "log") amount = Math.log1p(amount * 9) / Math.log(10);
    return amount * this.params.gain;
  }
  process(inputs, outputs, ctx) {
    for (let i = 0; i < ctx.blockSize; i++) {
      outputs.out[i] = inputs.in[i] * this.gainFor(inputs.cv[i]);
    }
  }
}
export class Mixer extends Module {
  constructor(id = "mixer", params = {}) {
    super(
      id,
      "mixer",
      {
        level1: 0.8,
        level2: 0.8,
        level3: 0.8,
        level4: 0.8,
        pan1: 0,
        pan2: 0,
        pan3: 0,
        pan4: 0,
        mute1: false,
        mute2: false,
        mute3: false,
        mute4: false,
        solo1: false,
        solo2: false,
        solo3: false,
        solo4: false,
        master: 0.8,
        softClip: false,
        ...params,
      },
      [
        makePort("in1", "audio", 0),
        makePort("in2", "audio", 0),
        makePort("in3", "audio", 0),
        makePort("in4", "audio", 0),
      ],
      [makePort("out", "audio"), makePort("outL", "audio"), makePort("outR", "audio")],
    );
  }
  channelAudible(index) {
    const anySolo = this.params.solo1 || this.params.solo2 || this.params.solo3 || this.params.solo4;
    if (this.params[`mute${index}`]) return false;
    if (anySolo && !this.params[`solo${index}`]) return false;
    return true;
  }
  panGains(pan) {
    const angle = ((clamp(pan, -1, 1) + 1) * Math.PI) / 4;
    return { left: Math.cos(angle), right: Math.sin(angle) };
  }
  process(inputs, outputs, ctx) {
    for (let i = 0; i < ctx.blockSize; i++) {
      let mono = 0;
      let left = 0;
      let right = 0;
      for (let ch = 1; ch <= 4; ch++) {
        if (!this.channelAudible(ch)) continue;
        const value = inputs[`in${ch}`][i] * this.params[`level${ch}`];
        const gains = this.panGains(this.params[`pan${ch}`]);
        mono += value;
        left += value * gains.left;
        right += value * gains.right;
      }
      mono *= this.params.master;
      left *= this.params.master;
      right *= this.params.master;
      if (this.params.softClip) {
        mono = Math.tanh(mono);
        left = Math.tanh(left);
        right = Math.tanh(right);
      }
      outputs.out[i] = mono;
      outputs.outL[i] = left;
      outputs.outR[i] = right;
    }
  }
}
export class MasterOutput extends Module {
  constructor(id = "master", params = {}) {
    super(
      id,
      "masterOutput",
      { gain: 0.7, softClip: true, dcBlock: true, ...params },
      [makePort("in", "audio", 0), makePort("inR", "audio", 0)],
      [makePort("out", "audio"), makePort("outL", "audio"), makePort("outR", "audio")],
    );
    this.prevInL = 0;
    this.prevOutL = 0;
    this.prevInR = 0;
    this.prevOutR = 0;
  }
  reset() {
    this.prevInL = 0;
    this.prevOutL = 0;
    this.prevInR = 0;
    this.prevOutR = 0;
  }
  shape(x, side) {
    let y = x * this.params.gain;
    if (this.params.dcBlock) {
      if (side === "L") {
        const blocked = y - this.prevInL + 0.995 * this.prevOutL;
        this.prevInL = y;
        this.prevOutL = blocked;
        y = blocked;
      } else {
        const blocked = y - this.prevInR + 0.995 * this.prevOutR;
        this.prevInR = y;
        this.prevOutR = blocked;
        y = blocked;
      }
    }
    return this.params.softClip ? Math.tanh(y) * 0.95 : clamp(y, -0.99, 0.99);
  }
  process(inputs, outputs, ctx) {
    const hasRight = inputs.inR.some((v) => v !== 0);
    for (let i = 0; i < ctx.blockSize; i++) {
      const left = this.shape(inputs.in[i], "L");
      const right = hasRight ? this.shape(inputs.inR[i], "R") : left;
      outputs.out[i] = left;
      outputs.outL[i] = left;
      outputs.outR[i] = right;
    }
  }
}
export class Attenuverter extends Module {
  constructor(id = "atten", params = {}) {
    super(
      id,
      "attenuverter",
      { amount: 1, offset: 0, curve: "linear", ...params },
      [makePort("in", "cv", 0), makePort("amountCv", "cv", 0)],
      [makePort("out", "cv")],
    );
  }
  process(inputs, outputs, ctx) {
    for (let i = 0; i < ctx.blockSize; i++) {
      const amount = this.params.amount + inputs.amountCv[i];
      let value = inputs.in[i] * amount + this.params.offset;
      if (this.params.curve !== "linear") {
        const sign = Math.sign(value);
        value = sign * shapeCurve(Math.abs(value), this.params.curve);
      }
      outputs.out[i] = value;
    }
  }
}
export class Offset extends Module {
  constructor(id = "offset", params = {}) {
    super(id, "offset", { value: 0, ...params }, [makePort("in", "cv", 0)], [makePort("out", "cv")]);
  }
  process(inputs, outputs, ctx) {
    for (let i = 0; i < ctx.blockSize; i++) outputs.out[i] = inputs.in[i] + this.params.value;
  }
}
export class SlewLimiter extends Module {
  constructor(id = "slew", params = {}) {
    super(
      id,
      "slewLimiter",
      { rise: 0.05, fall: 0.05, initial: 0, ...params },
      [makePort("in", "cv", 0)],
      [makePort("out", "cv")],
    );
    this.current = this.params.initial;
  }
  reset() {
    this.current = this.params.initial;
  }
  process(inputs, outputs, ctx) {
    for (let i = 0; i < ctx.blockSize; i++) {
      const target = inputs.in[i];
      const time = target > this.current ? this.params.rise : this.params.fall;
      const coeff = time <= 0 ? 1 : 1 - Math.exp(-1 / (time * ctx.sampleRate));
      this.current += coeff * (target - this.current);
      outputs.out[i] = this.current;
    }
  }
}
export class Comparator extends Module {
  constructor(id = "comp", params = {}) {
    super(
      id,
      "comparator",
      { threshold: 0, hysteresis: 0.05, ...params },
      [makePort("in", "cv", 0)],
      [makePort("gate", "gate"), makePort("inverted", "gate")],
    );
    this.state = false;
  }
  reset() {
    this.state = false;
  }
  process(inputs, outputs, ctx) {
    for (let i = 0; i < ctx.blockSize; i++) {
      const x = inputs.in[i];
      if (!this.state && x > this.params.threshold + this.params.hysteresis) this.state = true;
      if (this.state && x < this.params.threshold - this.params.hysteresis) this.state = false;
      outputs.gate[i] = this.state ? 1 : 0;
      outputs.inverted[i] = this.state ? 0 : 1;
    }
  }
}
export class Logic extends Module {
  constructor(id = "logic", params = {}) {
    super(
      id,
      "logic",
      { op: "and", ...params },
      [makePort("a", "gate", 0), makePort("b", "gate", 0)],
      [makePort("out", "gate")],
    );
  }
  process(inputs, outputs, ctx) {
    for (let i = 0; i < ctx.blockSize; i++) {
      const a = inputs.a[i] >= 0.5;
      const b = inputs.b[i] >= 0.5;
      let result = false;
      if (this.params.op === "and") result = a && b;
      else if (this.params.op === "or") result = a || b;
      else if (this.params.op === "xor") result = a !== b;
      else if (this.params.op === "nand") result = !(a && b);
      else if (this.params.op === "nor") result = !(a || b);
      else if (this.params.op === "not") result = !a;
      else throw new RangeError(`unknown logic op: ${this.params.op}`);
      outputs.out[i] = result ? 1 : 0;
    }
  }
}
export class Multiple extends Module {
  constructor(id = "mult", params = {}) {
    super(
      id,
      "multiple",
      { gain: 1, ...params },
      [makePort("in", "cv", 0)],
      [makePort("out1", "cv"), makePort("out2", "cv"), makePort("out3", "cv"), makePort("out4", "cv")],
    );
  }
  process(inputs, outputs, ctx) {
    for (let i = 0; i < ctx.blockSize; i++) {
      const value = inputs.in[i] * this.params.gain;
      outputs.out1[i] = value;
      outputs.out2[i] = value;
      outputs.out3[i] = value;
      outputs.out4[i] = value;
    }
  }
}
export class Crossfader extends Module {
  constructor(id = "xfade", params = {}) {
    super(
      id,
      "crossfader",
      { position: 0.5, equalPower: true, ...params },
      [makePort("a", "audio", 0), makePort("b", "audio", 0), makePort("positionCv", "cv", 0)],
      [makePort("out", "audio")],
    );
  }
  process(inputs, outputs, ctx) {
    for (let i = 0; i < ctx.blockSize; i++) {
      const pos = clamp01(this.params.position + inputs.positionCv[i]);
      let gainA = 1 - pos;
      let gainB = pos;
      if (this.params.equalPower) {
        gainA = Math.cos((pos * Math.PI) / 2);
        gainB = Math.sin((pos * Math.PI) / 2);
      }
      outputs.out[i] = inputs.a[i] * gainA + inputs.b[i] * gainB;
    }
  }
}
export class Panner extends Module {
  constructor(id = "pan", params = {}) {
    super(
      id,
      "panner",
      { pan: 0, ...params },
      [makePort("in", "audio", 0), makePort("panCv", "cv", 0)],
      [makePort("outL", "audio"), makePort("outR", "audio"), makePort("out", "audio")],
    );
  }
  process(inputs, outputs, ctx) {
    for (let i = 0; i < ctx.blockSize; i++) {
      const pan = clamp(this.params.pan + inputs.panCv[i], -1, 1);
      const angle = ((pan + 1) * Math.PI) / 4;
      outputs.outL[i] = inputs.in[i] * Math.cos(angle);
      outputs.outR[i] = inputs.in[i] * Math.sin(angle);
      outputs.out[i] = inputs.in[i];
    }
  }
}
export class Wavefolder extends Module {
  constructor(id = "folder", params = {}) {
    super(
      id,
      "wavefolder",
      { amount: 2, symmetry: 0, mix: 1, ...params },
      [makePort("in", "audio", 0), makePort("amountCv", "cv", 0)],
      [makePort("out", "audio")],
    );
  }
  fold(x) {
    let y = x;
    for (let k = 0; k < 4; k++) {
      if (y > 1) y = 2 - y;
      else if (y < -1) y = -2 - y;
      else break;
    }
    return clamp(y, -1, 1);
  }
  process(inputs, outputs, ctx) {
    for (let i = 0; i < ctx.blockSize; i++) {
      const amount = Math.max(0.1, this.params.amount + inputs.amountCv[i] * 3);
      const folded = this.fold(inputs.in[i] * amount + this.params.symmetry);
      outputs.out[i] = inputs.in[i] * (1 - this.params.mix) + folded * this.params.mix;
    }
  }
}
export class GateDelay extends Module {
  constructor(id = "gdelay", params = {}) {
    super(
      id,
      "gateDelay",
      { delay: 0.01, pulseWidth: 0.01, ...params },
      [makePort("in", "gate", 0)],
      [makePort("out", "gate")],
    );
    this.queue = [];
    this.prev = 0;
    this.remainingPulse = 0;
    this.sampleCounter = 0;
  }
  reset() {
    this.queue = [];
    this.prev = 0;
    this.remainingPulse = 0;
    this.sampleCounter = 0;
  }
  process(inputs, outputs, ctx) {
    const delaySamples = Math.round(this.params.delay * ctx.sampleRate);
    const pulseSamples = Math.max(1, Math.round(this.params.pulseWidth * ctx.sampleRate));
    for (let i = 0; i < ctx.blockSize; i++) {
      if (risingEdge(this.prev, inputs.in[i])) this.queue.push(this.sampleCounter + delaySamples);
      this.prev = inputs.in[i];
      while (this.queue.length && this.queue[0] <= this.sampleCounter) {
        this.queue.shift();
        this.remainingPulse = pulseSamples;
      }
      outputs.out[i] = this.remainingPulse > 0 ? 1 : 0;
      if (this.remainingPulse > 0) this.remainingPulse -= 1;
      this.sampleCounter += 1;
    }
  }
}
