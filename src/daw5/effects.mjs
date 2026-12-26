import { Module, TAU, clamp, clamp01, makePort } from "./core.mjs";
export class DelayLine {
  constructor(maxSamples) {
    this.buffer = new Float32Array(Math.max(1, maxSamples));
    this.writeIndex = 0;
  }
  reset() {
    this.buffer.fill(0);
    this.writeIndex = 0;
  }
  write(value) {
    this.buffer[this.writeIndex] = value;
    this.writeIndex = (this.writeIndex + 1) % this.buffer.length;
  }
  read(delaySamples) {
    const delay = clamp(Math.round(delaySamples), 0, this.buffer.length - 1);
    const index = (this.writeIndex - 1 - delay + this.buffer.length * 2) % this.buffer.length;
    return this.buffer[index];
  }
  readInterpolated(delaySamples) {
    const delay = clamp(delaySamples, 0, this.buffer.length - 2);
    const whole = Math.floor(delay);
    const frac = delay - whole;
    const a = this.read(whole);
    const b = this.read(whole + 1);
    return a + (b - a) * frac;
  }
  processSample(input, delaySamples) {
    const delayed = this.read(delaySamples);
    this.write(input);
    return delayed;
  }
}
export class Delay extends Module {
  constructor(id = "delay", params = {}) {
    super(
      id,
      "delay",
      {
        time: 0.375,
        feedback: 0.35,
        mix: 0.3,
        damping: 0.35,
        pingPong: false,
        bpm: 120,
        syncDivision: 0,
        ...params,
      },
      [makePort("in", "audio", 0), makePort("inR", "audio", 0), makePort("timeCv", "cv", 0)],
      [makePort("out", "audio"), makePort("outL", "audio"), makePort("outR", "audio"), makePort("wet", "audio")],
    );
    this.lineL = null;
    this.lineR = null;
    this.dampL = 0;
    this.dampR = 0;
  }
  ensureLines(sampleRate) {
    const size = Math.ceil(sampleRate * 4);
    if (!this.lineL || this.lineL.buffer.length !== size) {
      this.lineL = new DelayLine(size);
      this.lineR = new DelayLine(size);
    }
  }
  reset() {
    if (this.lineL) this.lineL.reset();
    if (this.lineR) this.lineR.reset();
    this.dampL = 0;
    this.dampR = 0;
  }
  delaySeconds(timeCv) {
    if (this.params.syncDivision > 0) {
      return (60 / this.params.bpm) * (4 / this.params.syncDivision);
    }
    return clamp(this.params.time * Math.pow(2, timeCv), 0.001, 3.9);
  }
  process(inputs, outputs, ctx) {
    this.ensureLines(ctx.sampleRate);
    const feedback = clamp(this.params.feedback, -0.95, 0.95);
    const mix = clamp01(this.params.mix);
    for (let i = 0; i < ctx.blockSize; i++) {
      const delaySamples = this.delaySeconds(inputs.timeCv[i]) * ctx.sampleRate;
      const wetLRaw = this.lineL.readInterpolated(delaySamples);
      const wetRRaw = this.lineR.readInterpolated(delaySamples);
      this.dampL += (1 - clamp01(this.params.damping)) * (wetLRaw - this.dampL);
      this.dampR += (1 - clamp01(this.params.damping)) * (wetRRaw - this.dampR);
      const inputR = inputs.inR[i] !== 0 ? inputs.inR[i] : inputs.in[i];
      if (this.params.pingPong) {
        this.lineL.write(inputs.in[i] + this.dampR * feedback);
        this.lineR.write(inputR + this.dampL * feedback);
      } else {
        this.lineL.write(inputs.in[i] + this.dampL * feedback);
        this.lineR.write(inputR + this.dampR * feedback);
      }
      const left = inputs.in[i] * (1 - mix) + this.dampL * mix;
      const right = inputR * (1 - mix) + this.dampR * mix;
      outputs.out[i] = left;
      outputs.outL[i] = left;
      outputs.outR[i] = right;
      outputs.wet[i] = this.dampL;
    }
  }
}
class CombFilter {
  constructor(length) {
    this.buffer = new Float32Array(Math.max(1, length));
    this.index = 0;
    this.filterState = 0;
  }
  reset() {
    this.buffer.fill(0);
    this.index = 0;
    this.filterState = 0;
  }
  processSample(input, feedback, damping) {
    const output = this.buffer[this.index];
    this.filterState = output * (1 - damping) + this.filterState * damping;
    this.buffer[this.index] = input + this.filterState * feedback;
    this.index = (this.index + 1) % this.buffer.length;
    return output;
  }
}
class AllpassFilter {
  constructor(length) {
    this.buffer = new Float32Array(Math.max(1, length));
    this.index = 0;
  }
  reset() {
    this.buffer.fill(0);
    this.index = 0;
  }
  processSample(input, feedback = 0.5) {
    const buffered = this.buffer[this.index];
    const output = -input + buffered;
    this.buffer[this.index] = input + buffered * feedback;
    this.index = (this.index + 1) % this.buffer.length;
    return output;
  }
}
export class Reverb extends Module {
  constructor(id = "reverb", params = {}) {
    super(
      id,
      "reverb",
      { size: 0.7, damping: 0.45, mix: 0.3, preDelay: 0.01, width: 0.8, ...params },
      [makePort("in", "audio", 0), makePort("inR", "audio", 0)],
      [makePort("out", "audio"), makePort("outL", "audio"), makePort("outR", "audio"), makePort("wet", "audio")],
    );
    this.combsL = null;
    this.combsR = null;
    this.allpassL = null;
    this.allpassR = null;
    this.preDelayLine = null;
  }
  ensure(sampleRate) {
    const scale = sampleRate / 44100;
    const combLengths = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617];
    const spread = 23;
    if (!this.combsL) {
      this.combsL = combLengths.map((n) => new CombFilter(Math.round(n * scale)));
      this.combsR = combLengths.map((n) => new CombFilter(Math.round((n + spread) * scale)));
      this.allpassL = [556, 441, 341, 225].map((n) => new AllpassFilter(Math.round(n * scale)));
      this.allpassR = [556, 441, 341, 225].map((n) => new AllpassFilter(Math.round((n + spread) * scale)));
      this.preDelayLine = new DelayLine(Math.ceil(sampleRate * 0.5));
    }
  }
  reset() {
    for (const comb of this.combsL ?? []) comb.reset();
    for (const comb of this.combsR ?? []) comb.reset();
    for (const ap of this.allpassL ?? []) ap.reset();
    for (const ap of this.allpassR ?? []) ap.reset();
    if (this.preDelayLine) this.preDelayLine.reset();
  }
  processChannel(input, combs, allpasses, feedback, damping) {
    let wet = 0;
    for (const comb of combs) wet += comb.processSample(input, feedback, damping);
    wet /= combs.length;
    for (const ap of allpasses) wet = ap.processSample(wet, 0.5);
    return wet;
  }
  process(inputs, outputs, ctx) {
    this.ensure(ctx.sampleRate);
    const feedback = clamp(0.55 + this.params.size * 0.4, 0, 0.96);
    const damping = clamp01(this.params.damping);
    const mix = clamp01(this.params.mix);
    const preDelaySamples = clamp(this.params.preDelay, 0, 0.49) * ctx.sampleRate;
    for (let i = 0; i < ctx.blockSize; i++) {
      const inputR = inputs.inR[i] !== 0 ? inputs.inR[i] : inputs.in[i];
      const mono = (inputs.in[i] + inputR) * 0.5;
      const delayed = this.preDelayLine.processSample(mono, preDelaySamples);
      let wetL = this.processChannel(delayed * 0.35, this.combsL, this.allpassL, feedback, damping);
      let wetR = this.processChannel(delayed * 0.35, this.combsR, this.allpassR, feedback, damping);
      const width = clamp01(this.params.width);
      const mid = (wetL + wetR) * 0.5;
      wetL = mid + (wetL - mid) * (0.5 + width);
      wetR = mid + (wetR - mid) * (0.5 + width);
      outputs.outL[i] = inputs.in[i] * (1 - mix) + wetL * mix * 1.6;
      outputs.outR[i] = inputR * (1 - mix) + wetR * mix * 1.6;
      outputs.out[i] = outputs.outL[i];
      outputs.wet[i] = wetL;
    }
  }
}
export class Chorus extends Module {
  constructor(id = "chorus", params = {}) {
    super(
      id,
      "chorus",
      { rate: 0.8, depth: 0.004, mix: 0.4, feedback: 0.15, baseDelay: 0.015, voices: 2, ...params },
      [makePort("in", "audio", 0), makePort("inR", "audio", 0)],
      [makePort("out", "audio"), makePort("outL", "audio"), makePort("outR", "audio")],
    );
    this.lineL = null;
    this.lineR = null;
    this.phase = 0;
  }
  ensure(sampleRate) {
    if (!this.lineL) {
      this.lineL = new DelayLine(Math.ceil(sampleRate * 0.1));
      this.lineR = new DelayLine(Math.ceil(sampleRate * 0.1));
    }
  }
  reset() {
    if (this.lineL) this.lineL.reset();
    if (this.lineR) this.lineR.reset();
    this.phase = 0;
  }
  modulatedDelay(phaseOffset, sampleRate) {
    const lfo = Math.sin(TAU * (this.phase + phaseOffset));
    return Math.max(1, (this.params.baseDelay + lfo * this.params.depth) * sampleRate);
  }
  process(inputs, outputs, ctx) {
    this.ensure(ctx.sampleRate);
    const mix = clamp01(this.params.mix);
    const voices = clamp(Math.round(this.params.voices), 1, 4);
    for (let i = 0; i < ctx.blockSize; i++) {
      const inputR = inputs.inR[i] !== 0 ? inputs.inR[i] : inputs.in[i];
      let wetL = 0;
      let wetR = 0;
      for (let v = 0; v < voices; v++) {
        wetL += this.lineL.readInterpolated(this.modulatedDelay(v / voices, ctx.sampleRate));
        wetR += this.lineR.readInterpolated(this.modulatedDelay(v / voices + 0.25, ctx.sampleRate));
      }
      wetL /= voices;
      wetR /= voices;
      this.lineL.write(inputs.in[i] + wetL * clamp(this.params.feedback, -0.8, 0.8));
      this.lineR.write(inputR + wetR * clamp(this.params.feedback, -0.8, 0.8));
      outputs.outL[i] = inputs.in[i] * (1 - mix) + wetL * mix;
      outputs.outR[i] = inputR * (1 - mix) + wetR * mix;
      outputs.out[i] = outputs.outL[i];
      this.phase = (this.phase + this.params.rate / ctx.sampleRate) % 1;
    }
  }
}
export class Flanger extends Module {
  constructor(id = "flanger", params = {}) {
    super(
      id,
      "flanger",
      { rate: 0.25, depth: 0.002, mix: 0.5, feedback: 0.55, baseDelay: 0.003, ...params },
      [makePort("in", "audio", 0)],
      [makePort("out", "audio"), makePort("outL", "audio"), makePort("outR", "audio")],
    );
    this.line = null;
    this.phase = 0;
  }
  reset() {
    if (this.line) this.line.reset();
    this.phase = 0;
  }
  process(inputs, outputs, ctx) {
    if (!this.line) this.line = new DelayLine(Math.ceil(ctx.sampleRate * 0.05));
    for (let i = 0; i < ctx.blockSize; i++) {
      const lfo = 0.5 + 0.5 * Math.sin(TAU * this.phase);
      const delaySamples = Math.max(1, (this.params.baseDelay + lfo * this.params.depth) * ctx.sampleRate);
      const wet = this.line.readInterpolated(delaySamples);
      this.line.write(inputs.in[i] + wet * clamp(this.params.feedback, -0.9, 0.9));
      const out = inputs.in[i] * (1 - this.params.mix) + wet * this.params.mix;
      outputs.out[i] = out;
      outputs.outL[i] = out;
      outputs.outR[i] = out;
      this.phase = (this.phase + this.params.rate / ctx.sampleRate) % 1;
    }
  }
}
export class Phaser extends Module {
  constructor(id = "phaser", params = {}) {
    super(
      id,
      "phaser",
      { rate: 0.4, depth: 0.7, mix: 0.5, feedback: 0.4, stages: 4, baseFreq: 800, ...params },
      [makePort("in", "audio", 0)],
      [makePort("out", "audio"), makePort("outL", "audio"), makePort("outR", "audio")],
    );
    this.state = new Float32Array(8);
    this.phase = 0;
    this.feedbackSample = 0;
  }
  reset() {
    this.state.fill(0);
    this.phase = 0;
    this.feedbackSample = 0;
  }
  process(inputs, outputs, ctx) {
    const stages = clamp(Math.round(this.params.stages), 1, 8);
    for (let i = 0; i < ctx.blockSize; i++) {
      const lfo = Math.sin(TAU * this.phase);
      const freq = clamp(this.params.baseFreq * Math.pow(2, lfo * this.params.depth), 40, 8000);
      const tan = Math.tan((Math.PI * freq) / ctx.sampleRate);
      const coeff = (tan - 1) / (tan + 1);
      let signal = inputs.in[i] + this.feedbackSample * clamp(this.params.feedback, -0.9, 0.9);
      for (let s = 0; s < stages; s++) {
        const y = coeff * signal + this.state[s];
        this.state[s] = signal - coeff * y;
        signal = y;
      }
      this.feedbackSample = signal;
      const out = inputs.in[i] * (1 - this.params.mix) + signal * this.params.mix;
      outputs.out[i] = out;
      outputs.outL[i] = out;
      outputs.outR[i] = out;
      this.phase = (this.phase + this.params.rate / ctx.sampleRate) % 1;
    }
  }
}
export function waveshapeSample(x, type, amount = 2) {
  if (type === "tanh") return Math.tanh(x * amount) / Math.tanh(amount);
  if (type === "hard") return clamp(x * amount, -1, 1);
  if (type === "soft") {
    const driven = x * amount;
    return driven / (1 + Math.abs(driven));
  }
  if (type === "sineFold") return Math.sin(x * amount * Math.PI * 0.5);
  if (type === "cubic") {
    const driven = clamp(x * amount, -1.5, 1.5);
    return driven - (driven * driven * driven) / 3;
  }
  if (type === "asym") {
    return x >= 0 ? Math.tanh(x * amount) : Math.tanh(x * amount * 0.6) * 0.85;
  }
  if (type === "fuzz") {
    const driven = x * amount * 4;
    return clamp(Math.sign(driven) * (1 - Math.exp(-Math.abs(driven))), -1, 1);
  }
  throw new RangeError(`unknown waveshape: ${type}`);
}
export class Waveshaper extends Module {
  constructor(id = "shaper", params = {}) {
    super(
      id,
      "waveshaper",
      { type: "tanh", amount: 2, mix: 1, outputGain: 0.8, ...params },
      [makePort("in", "audio", 0), makePort("amountCv", "cv", 0)],
      [makePort("out", "audio")],
    );
  }
  process(inputs, outputs, ctx) {
    for (let i = 0; i < ctx.blockSize; i++) {
      const amount = Math.max(0.1, this.params.amount + inputs.amountCv[i] * 4);
      const shaped = waveshapeSample(inputs.in[i], this.params.type, amount);
      outputs.out[i] = (inputs.in[i] * (1 - this.params.mix) + shaped * this.params.mix) * this.params.outputGain;
    }
  }
}
export class Distortion extends Module {
  constructor(id = "dist", params = {}) {
    super(
      id,
      "distortion",
      { drive: 4, type: "tanh", tone: 4000, mix: 0.9, level: 0.7, bias: 0, ...params },
      [makePort("in", "audio", 0), makePort("driveCv", "cv", 0)],
      [makePort("out", "audio")],
    );
    this.toneState = 0;
    this.dcPrevIn = 0;
    this.dcPrevOut = 0;
  }
  reset() {
    this.toneState = 0;
    this.dcPrevIn = 0;
    this.dcPrevOut = 0;
  }
  process(inputs, outputs, ctx) {
    const toneCoeff = 1 - Math.exp((-TAU * clamp(this.params.tone, 100, 16000)) / ctx.sampleRate);
    for (let i = 0; i < ctx.blockSize; i++) {
      const drive = Math.max(0.1, this.params.drive + inputs.driveCv[i] * 8);
      const shaped = waveshapeSample(inputs.in[i] + this.params.bias, this.params.type, drive);
      this.toneState += toneCoeff * (shaped - this.toneState);
      const blocked = this.toneState - this.dcPrevIn + 0.995 * this.dcPrevOut;
      this.dcPrevIn = this.toneState;
      this.dcPrevOut = blocked;
      const raw = (inputs.in[i] * (1 - this.params.mix) + blocked * this.params.mix) * this.params.level;
      outputs.out[i] = clamp(raw, -1, 1);
    }
  }
}
export class BitCrusher extends Module {
  constructor(id = "crush", params = {}) {
    super(
      id,
      "bitCrusher",
      { bits: 8, downsample: 4, mix: 1, ...params },
      [makePort("in", "audio", 0)],
      [makePort("out", "audio")],
    );
    this.held = 0;
    this.counter = 0;
  }
  reset() {
    this.held = 0;
    this.counter = 0;
  }
  process(inputs, outputs, ctx) {
    const levels = Math.pow(2, clamp(Math.round(this.params.bits), 1, 16));
    const hold = clamp(Math.round(this.params.downsample), 1, 64);
    for (let i = 0; i < ctx.blockSize; i++) {
      if (this.counter % hold === 0) {
        this.held = Math.round(clamp(inputs.in[i], -1, 1) * levels) / levels;
      }
      this.counter += 1;
      outputs.out[i] = inputs.in[i] * (1 - this.params.mix) + this.held * this.params.mix;
    }
  }
}
export class Compressor extends Module {
  constructor(id = "compFx", params = {}) {
    super(
      id,
      "compressor",
      { thresholdDb: -18, ratio: 4, attack: 0.005, release: 0.15, makeupDb: 3, kneeDb: 6, ...params },
      [makePort("in", "audio", 0), makePort("sidechain", "audio", 0)],
      [makePort("out", "audio"), makePort("gainReduction", "cv")],
    );
    this.envelope = 0;
    this.gain = 1;
  }
  reset() {
    this.envelope = 0;
    this.gain = 1;
  }
  process(inputs, outputs, ctx) {
    const attackCoeff = 1 - Math.exp(-1 / Math.max(1, this.params.attack * ctx.sampleRate));
    const releaseCoeff = 1 - Math.exp(-1 / Math.max(1, this.params.release * ctx.sampleRate));
    const makeup = Math.pow(10, this.params.makeupDb / 20);
    for (let i = 0; i < ctx.blockSize; i++) {
      const detector = Math.abs(inputs.sidechain[i] !== 0 ? inputs.sidechain[i] : inputs.in[i]);
      const coeff = detector > this.envelope ? attackCoeff : releaseCoeff;
      this.envelope += coeff * (detector - this.envelope);
      const levelDb = 20 * Math.log10(Math.max(1e-9, this.envelope));
      const over = levelDb - this.params.thresholdDb;
      let reductionDb = 0;
      if (over > this.params.kneeDb / 2) {
        reductionDb = over * (1 - 1 / Math.max(1, this.params.ratio));
      } else if (over > -this.params.kneeDb / 2 && this.params.kneeDb > 0) {
        const t = (over + this.params.kneeDb / 2) / this.params.kneeDb;
        reductionDb = (1 - 1 / Math.max(1, this.params.ratio)) * t * t * this.params.kneeDb * 0.5;
      }
      const targetGain = Math.pow(10, -reductionDb / 20);
      this.gain += 0.01 * (targetGain - this.gain);
      outputs.out[i] = inputs.in[i] * this.gain * makeup;
      outputs.gainReduction[i] = reductionDb;
    }
  }
}
export class Eq3 extends Module {
  constructor(id = "eq3", params = {}) {
    super(
      id,
      "eq3",
      { lowDb: 0, midDb: 0, highDb: 0, lowFreq: 200, midFreq: 1000, highFreq: 4000, ...params },
      [makePort("in", "audio", 0)],
      [makePort("out", "audio")],
    );
    this.lowState = 0;
    this.highState = 0;
  }
  reset() {
    this.lowState = 0;
    this.highState = 0;
  }
  process(inputs, outputs, ctx) {
    const lowCoeff = 1 - Math.exp((-TAU * this.params.lowFreq) / ctx.sampleRate);
    const highCoeff = 1 - Math.exp((-TAU * this.params.highFreq) / ctx.sampleRate);
    const lowGain = Math.pow(10, this.params.lowDb / 20) - 1;
    const midGain = Math.pow(10, this.params.midDb / 20) - 1;
    const highGain = Math.pow(10, this.params.highDb / 20) - 1;
    for (let i = 0; i < ctx.blockSize; i++) {
      const x = inputs.in[i];
      this.lowState += lowCoeff * (x - this.lowState);
      this.highState += highCoeff * (x - this.highState);
      const low = this.lowState;
      const high = x - this.highState;
      const mid = x - low - high;
      outputs.out[i] = x + low * lowGain + mid * midGain + high * highGain;
    }
  }
}
export class Tremolo extends Module {
  constructor(id = "tremolo", params = {}) {
    super(
      id,
      "tremolo",
      { rate: 5, depth: 0.6, waveform: "sine", ...params },
      [makePort("in", "audio", 0)],
      [makePort("out", "audio"), makePort("lfoOut", "cv")],
    );
    this.phase = 0;
  }
  reset() {
    this.phase = 0;
  }
  process(inputs, outputs, ctx) {
    for (let i = 0; i < ctx.blockSize; i++) {
      const lfo = this.params.waveform === "square" ? (this.phase < 0.5 ? 1 : 0) : 0.5 + 0.5 * Math.sin(TAU * this.phase);
      const gain = 1 - clamp01(this.params.depth) + clamp01(this.params.depth) * lfo;
      outputs.out[i] = inputs.in[i] * gain;
      outputs.lfoOut[i] = lfo;
      this.phase = (this.phase + this.params.rate / ctx.sampleRate) % 1;
    }
  }
}
