import {
  C4_FREQ,
  Module,
  SeededRandom,
  TAU,
  clamp,
  clamp01,
  makePort,
  midiToVoct,
  quantizeVoct,
  risingEdge,
  voctToFreq,
  wrapPhase,
} from "./core.mjs";
export const WAVEFORMS = Object.freeze(["sine", "saw", "square", "triangle", "pulse", "pwm"]);
export function polyBlep(phase, phaseInc) {
  if (phaseInc <= 0) return 0;
  if (phase < phaseInc) {
    const t = phase / phaseInc;
    return t + t - t * t - 1;
  }
  if (phase > 1 - phaseInc) {
    const t = (phase - 1) / phaseInc;
    return t * t + t + t + 1;
  }
  return 0;
}
export function naiveWaveform(waveform, phase, pulseWidth = 0.5) {
  const p = wrapPhase(phase);
  if (waveform === "sine") return Math.sin(TAU * p);
  if (waveform === "saw") return 2 * p - 1;
  if (waveform === "square") return p < 0.5 ? 1 : -1;
  if (waveform === "triangle") return p < 0.5 ? 4 * p - 1 : 3 - 4 * p;
  if (waveform === "pulse" || waveform === "pwm") return p < clamp(pulseWidth, 0.02, 0.98) ? 1 : -1;
  throw new RangeError(`unknown waveform: ${waveform}`);
}
export function bandlimitedWaveform(waveform, phase, phaseInc, pulseWidth = 0.5) {
  const p = wrapPhase(phase);
  if (waveform === "saw") return 2 * p - 1 - polyBlep(p, phaseInc);
  if (waveform === "square") {
    let value = p < 0.5 ? 1 : -1;
    value += polyBlep(p, phaseInc);
    value -= polyBlep(wrapPhase(p + 0.5), phaseInc);
    return value;
  }
  if (waveform === "pulse" || waveform === "pwm") {
    const width = clamp(pulseWidth, 0.02, 0.98);
    let value = p < width ? 1 : -1;
    value += polyBlep(p, phaseInc);
    value -= polyBlep(wrapPhase(p + (1 - width)), phaseInc);
    return value;
  }
  return naiveWaveform(waveform, p, pulseWidth);
}
export class Vco extends Module {
  constructor(id = "vco", params = {}) {
    super(
      id,
      "vco",
      {
        waveform: "saw",
        freq: C4_FREQ,
        detuneCents: 0,
        octave: 0,
        semitone: 0,
        pulseWidth: 0.5,
        amplitude: 0.8,
        fmDepth: 0,
        fmMode: "expo",
        driftAmount: 0,
        driftRate: 0.5,
        phase: 0,
        seed: 1234,
        ...params,
      },
      [
        makePort("voct", "cv", 0),
        makePort("fm", "audio", 0),
        makePort("pwm", "cv", 0),
        makePort("sync", "gate", 0),
        makePort("detuneCv", "cv", 0),
      ],
      [makePort("out", "audio"), makePort("sub", "audio"), makePort("phaseOut", "cv")],
    );
    this.phase = wrapPhase(this.params.phase);
    this.subPhase = 0;
    this.prevSync = 0;
    this.drift = 0;
    this.rng = new SeededRandom(this.params.seed);
  }
  reset() {
    this.phase = wrapPhase(this.params.phase);
    this.subPhase = 0;
    this.prevSync = 0;
    this.drift = 0;
    this.rng.reseed(this.params.seed);
  }
  currentFreq(voct, fm, detuneCv) {
    const cents = this.params.detuneCents + detuneCv * 100 + this.drift;
    let freq = voctToFreq(voct + this.params.octave + this.params.semitone / 12, this.params.freq);
    freq *= Math.pow(2, cents / 1200);
    if (this.params.fmMode === "linear") freq += fm * this.params.fmDepth;
    else freq *= Math.pow(2, fm * this.params.fmDepth);
    return clamp(freq, 0.01, 24000);
  }
  process(inputs, outputs, ctx) {
    const sr = ctx.sampleRate;
    for (let i = 0; i < ctx.blockSize; i++) {
      if (risingEdge(this.prevSync, inputs.sync[i])) {
        this.phase = 0;
        this.subPhase = 0;
      }
      this.prevSync = inputs.sync[i];
      if (this.params.driftAmount > 0) {
        const step = (this.params.driftRate / sr) * this.rng.bipolar();
        this.drift = clamp(this.drift + step, -this.params.driftAmount, this.params.driftAmount);
      }
      const freq = this.currentFreq(inputs.voct[i], inputs.fm[i], inputs.detuneCv[i]);
      const inc = freq / sr;
      const width = clamp(this.params.pulseWidth + inputs.pwm[i] * 0.45, 0.02, 0.98);
      const value = bandlimitedWaveform(this.params.waveform, this.phase, inc, width);
      outputs.out[i] = value * this.params.amplitude;
      outputs.sub[i] = (this.subPhase < 0.5 ? 1 : -1) * this.params.amplitude * 0.7;
      outputs.phaseOut[i] = this.phase;
      this.phase = wrapPhase(this.phase + inc);
      this.subPhase = wrapPhase(this.subPhase + inc / 2);
    }
  }
}
export class Lfo extends Module {
  constructor(id = "lfo", params = {}) {
    super(
      id,
      "lfo",
      {
        waveform: "sine",
        rate: 1,
        depth: 1,
        offset: 0,
        phase: 0,
        bipolar: true,
        syncDivision: 0,
        bpm: 120,
        seed: 77,
        ...params,
      },
      [makePort("rateCv", "cv", 0), makePort("reset", "gate", 0), makePort("depthCv", "cv", 0)],
      [makePort("out", "cv"), makePort("gate", "gate"), makePort("phaseOut", "cv")],
    );
    this.phase = wrapPhase(this.params.phase);
    this.prevReset = 0;
    this.heldRandom = 0;
    this.smoothRandom = 0;
    this.rng = new SeededRandom(this.params.seed);
  }
  reset() {
    this.phase = wrapPhase(this.params.phase);
    this.prevReset = 0;
    this.heldRandom = 0;
    this.smoothRandom = 0;
    this.rng.reseed(this.params.seed);
  }
  effectiveRate(rateCv) {
    if (this.params.syncDivision > 0) {
      const beatsPerSecond = this.params.bpm / 60;
      return beatsPerSecond * (4 / this.params.syncDivision);
    }
    return clamp(this.params.rate * Math.pow(2, rateCv), 0.001, 200);
  }
  waveformValue() {
    const p = this.phase;
    if (this.params.waveform === "random") return this.smoothRandom;
    if (this.params.waveform === "sampleHold") return this.heldRandom;
    if (this.params.waveform === "rampUp") return 2 * p - 1;
    if (this.params.waveform === "rampDown") return 1 - 2 * p;
    return naiveWaveform(this.params.waveform, p, 0.5);
  }
  process(inputs, outputs, ctx) {
    for (let i = 0; i < ctx.blockSize; i++) {
      if (risingEdge(this.prevReset, inputs.reset[i])) this.phase = wrapPhase(this.params.phase);
      this.prevReset = inputs.reset[i];
      const rate = this.effectiveRate(inputs.rateCv[i]);
      const previousPhase = this.phase;
      this.phase = wrapPhase(this.phase + rate / ctx.sampleRate);
      if (this.phase < previousPhase) this.heldRandom = this.rng.bipolar();
      const target = this.heldRandom;
      this.smoothRandom += 0.002 * (target - this.smoothRandom);
      let value = this.waveformValue();
      if (!this.params.bipolar) value = value * 0.5 + 0.5;
      const depth = clamp(this.params.depth + inputs.depthCv[i], 0, 4);
      outputs.out[i] = this.params.offset + value * depth;
      outputs.gate[i] = this.phase < 0.5 ? 1 : 0;
      outputs.phaseOut[i] = this.phase;
    }
  }
}
export class Noise extends Module {
  constructor(id = "noise", params = {}) {
    super(
      id,
      "noise",
      { color: "white", amplitude: 0.7, seed: 4242, ...params },
      [makePort("ampCv", "cv", 1)],
      [makePort("out", "audio"), makePort("cv", "cv")],
    );
    this.rng = new SeededRandom(this.params.seed);
    this.pink = [0, 0, 0, 0, 0, 0, 0];
    this.brown = 0;
    this.prevWhite = 0;
    this.blueState = 0;
  }
  reset() {
    this.rng.reseed(this.params.seed);
    this.pink = [0, 0, 0, 0, 0, 0, 0];
    this.brown = 0;
    this.prevWhite = 0;
    this.blueState = 0;
  }
  nextSample() {
    const white = this.rng.bipolar();
    if (this.params.color === "white") return white;
    if (this.params.color === "pink") {
      const b = this.pink;
      b[0] = 0.99886 * b[0] + white * 0.0555179;
      b[1] = 0.99332 * b[1] + white * 0.0750759;
      b[2] = 0.969 * b[2] + white * 0.153852;
      b[3] = 0.8665 * b[3] + white * 0.3104856;
      b[4] = 0.55 * b[4] + white * 0.5329522;
      b[5] = -0.7616 * b[5] - white * 0.016898;
      const pink = b[0] + b[1] + b[2] + b[3] + b[4] + b[5] + b[6] + white * 0.5362;
      b[6] = white * 0.115926;
      return clamp(pink * 0.11, -1, 1);
    }
    if (this.params.color === "brown") {
      this.brown = clamp((this.brown + 0.02 * white) / 1.02, -1, 1);
      return this.brown * 3.5 > 1 ? 1 : this.brown * 3.5 < -1 ? -1 : this.brown * 3.5;
    }
    if (this.params.color === "blue") {
      const blue = clamp(white - this.prevWhite, -1, 1);
      this.prevWhite = white;
      return blue;
    }
    if (this.params.color === "violet") {
      const blue = white - this.prevWhite;
      this.prevWhite = white;
      this.blueState = clamp(blue - this.blueState * 0.2, -1, 1);
      return this.blueState;
    }
    throw new RangeError(`unknown noise color: ${this.params.color}`);
  }
  process(inputs, outputs, ctx) {
    for (let i = 0; i < ctx.blockSize; i++) {
      const amp = this.params.amplitude * clamp(inputs.ampCv[i], 0, 2);
      const value = this.nextSample() * amp;
      outputs.out[i] = value;
      outputs.cv[i] = value;
    }
  }
}
export class SampleHold extends Module {
  constructor(id = "sh", params = {}) {
    super(
      id,
      "sampleHold",
      { glide: 0, initial: 0, seed: 9, randomWhenUnpatched: false, ...params },
      [makePort("in", "cv", 0), makePort("trigger", "gate", 0)],
      [makePort("out", "cv"), makePort("gate", "gate")],
    );
    this.held = this.params.initial;
    this.current = this.params.initial;
    this.prevTrigger = 0;
    this.rng = new SeededRandom(this.params.seed);
  }
  reset() {
    this.held = this.params.initial;
    this.current = this.params.initial;
    this.prevTrigger = 0;
    this.rng.reseed(this.params.seed);
  }
  process(inputs, outputs, ctx) {
    const glideCoeff = this.params.glide > 0 ? 1 - Math.exp(-1 / (this.params.glide * ctx.sampleRate)) : 1;
    for (let i = 0; i < ctx.blockSize; i++) {
      const triggered = risingEdge(this.prevTrigger, inputs.trigger[i]);
      if (triggered) {
        this.held = this.params.randomWhenUnpatched ? this.rng.bipolar() : inputs.in[i];
      }
      this.prevTrigger = inputs.trigger[i];
      this.current += glideCoeff * (this.held - this.current);
      outputs.out[i] = this.current;
      outputs.gate[i] = triggered ? 1 : 0;
    }
  }
}
export class TrackHold extends Module {
  constructor(id = "th", params = {}) {
    super(
      id,
      "trackHold",
      { initial: 0, ...params },
      [makePort("in", "cv", 0), makePort("gate", "gate", 0)],
      [makePort("out", "cv")],
    );
    this.held = this.params.initial;
  }
  reset() {
    this.held = this.params.initial;
  }
  process(inputs, outputs, ctx) {
    for (let i = 0; i < ctx.blockSize; i++) {
      if (inputs.gate[i] >= 0.5) this.held = inputs.in[i];
      outputs.out[i] = this.held;
    }
  }
}
export class Quantizer extends Module {
  constructor(id = "quant", params = {}) {
    super(
      id,
      "quantizer",
      { scale: "major", root: 0, transpose: 0, octaveShift: 0, ...params },
      [makePort("in", "cv", 0), makePort("transposeCv", "cv", 0)],
      [makePort("out", "cv"), makePort("note", "cv"), makePort("changed", "gate")],
    );
    this.lastNote = null;
  }
  reset() {
    this.lastNote = null;
  }
  process(inputs, outputs, ctx) {
    for (let i = 0; i < ctx.blockSize; i++) {
      const shifted = inputs.in[i] + this.params.octaveShift + inputs.transposeCv[i];
      const quantized = quantizeVoct(shifted, this.params.scale, this.params.root);
      const transposed = quantized + this.params.transpose / 12;
      const note = 60 + transposed * 12;
      outputs.out[i] = transposed;
      outputs.note[i] = note;
      outputs.changed[i] = this.lastNote !== null && Math.abs(note - this.lastNote) > 0.001 ? 1 : 0;
      this.lastNote = note;
    }
  }
}
export class Clock extends Module {
  constructor(id = "clock", params = {}) {
    super(
      id,
      "clock",
      { bpm: 120, division: 16, pulseWidth: 0.5, swing: 0, running: true, ...params },
      [makePort("reset", "gate", 0), makePort("run", "gate", 1)],
      [makePort("gate", "gate"), makePort("phase", "cv"), makePort("bar", "gate")],
    );
    this.phaseSamples = 0;
    this.stepIndex = 0;
    this.prevReset = 0;
  }
  reset() {
    this.phaseSamples = 0;
    this.stepIndex = 0;
    this.prevReset = 0;
  }
  stepSamples(sampleRate) {
    const base = (60 / this.params.bpm) * (4 / this.params.division) * sampleRate;
    const swing = clamp(this.params.swing, 0, 0.75);
    return this.stepIndex % 2 === 0 ? base * (1 + swing) : base * (1 - swing);
  }
  process(inputs, outputs, ctx) {
    for (let i = 0; i < ctx.blockSize; i++) {
      if (risingEdge(this.prevReset, inputs.reset[i])) {
        this.phaseSamples = 0;
        this.stepIndex = 0;
      }
      this.prevReset = inputs.reset[i];
      const running = this.params.running && inputs.run[i] >= 0.5;
      const length = this.stepSamples(ctx.sampleRate);
      const phase = this.phaseSamples / length;
      outputs.gate[i] = running && phase < clamp01(this.params.pulseWidth) ? 1 : 0;
      outputs.phase[i] = phase;
      outputs.bar[i] = running && this.stepIndex % 16 === 0 && phase < 0.1 ? 1 : 0;
      if (running) {
        this.phaseSamples += 1;
        if (this.phaseSamples >= length) {
          this.phaseSamples = 0;
          this.stepIndex += 1;
        }
      }
    }
  }
}
export class ClockDivider extends Module {
  constructor(id = "divider", params = {}) {
    super(
      id,
      "clockDivider",
      { division: 2, ...params },
      [makePort("clock", "gate", 0), makePort("reset", "gate", 0)],
      [makePort("out", "gate"), makePort("count", "cv")],
    );
    this.count = 0;
    this.prevClock = 0;
    this.prevReset = 0;
    this.output = 0;
  }
  reset() {
    this.count = 0;
    this.prevClock = 0;
    this.prevReset = 0;
    this.output = 0;
  }
  process(inputs, outputs, ctx) {
    const division = Math.max(1, Math.round(this.params.division));
    for (let i = 0; i < ctx.blockSize; i++) {
      if (risingEdge(this.prevReset, inputs.reset[i])) {
        this.count = 0;
        this.output = 0;
      }
      this.prevReset = inputs.reset[i];
      if (risingEdge(this.prevClock, inputs.clock[i])) {
        this.count += 1;
        this.output = this.count % division === 1 || division === 1 ? 1 : 0;
        if (division === 1) this.output = 1;
      }
      if (inputs.clock[i] < 0.5) this.output = 0;
      this.prevClock = inputs.clock[i];
      outputs.out[i] = this.output;
      outputs.count[i] = this.count;
    }
  }
}
export class SubOscillator extends Module {
  constructor(id = "sub", params = {}) {
    super(
      id,
      "subOscillator",
      { waveform: "square", octaveDown: 1, amplitude: 0.6, ...params },
      [makePort("voct", "cv", 0)],
      [makePort("out", "audio")],
    );
    this.phase = 0;
  }
  reset() {
    this.phase = 0;
  }
  process(inputs, outputs, ctx) {
    for (let i = 0; i < ctx.blockSize; i++) {
      const freq = voctToFreq(inputs.voct[i] - this.params.octaveDown);
      const inc = freq / ctx.sampleRate;
      outputs.out[i] = bandlimitedWaveform(this.params.waveform, this.phase, inc) * this.params.amplitude;
      this.phase = wrapPhase(this.phase + inc);
    }
  }
}
export class RingModulator extends Module {
  constructor(id = "ring", params = {}) {
    super(
      id,
      "ringModulator",
      { mix: 1, ...params },
      [makePort("a", "audio", 0), makePort("b", "audio", 0)],
      [makePort("out", "audio")],
    );
  }
  process(inputs, outputs, ctx) {
    const mix = clamp01(this.params.mix);
    for (let i = 0; i < ctx.blockSize; i++) {
      outputs.out[i] = inputs.a[i] * (1 - mix) + inputs.a[i] * inputs.b[i] * mix;
    }
  }
}
export function voctForNote(note) {
  return midiToVoct(note);
}
