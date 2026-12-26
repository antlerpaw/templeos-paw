import {
  Module,
  SeededRandom,
  bpmToStepSeconds,
  clamp,
  clamp01,
  makePort,
  midiToVoct,
  risingEdge,
  scaleDegreeToMidi,
} from "./core.mjs";
export function makeStep(note = 60, options = {}) {
  return {
    note,
    gate: options.gate ?? true,
    velocity: options.velocity ?? 0.9,
    probability: options.probability ?? 1,
    ratchet: options.ratchet ?? 1,
    glide: options.glide ?? 0,
    length: options.length ?? 0.8,
    accent: options.accent ?? false,
  };
}
export function makeSteps(notes, options = {}) {
  return notes.map((note, index) => {
    if (note === null || note === undefined) return makeStep(60, { gate: false });
    const perStep = Array.isArray(options) ? options[index] ?? {} : options;
    return makeStep(note, perStep);
  });
}
export function euclideanPattern(pulses, steps, rotation = 0) {
  if (steps <= 0) throw new RangeError("steps must be positive");
  const pattern = [];
  let bucket = 0;
  for (let i = 0; i < steps; i++) {
    bucket += pulses;
    if (bucket >= steps) {
      bucket -= steps;
      pattern.push(true);
    } else {
      pattern.push(false);
    }
  }
  const rotated = [];
  for (let i = 0; i < steps; i++) rotated.push(pattern[((i - rotation) % steps + steps) % steps]);
  return rotated;
}
export class StepSequencer extends Module {
  constructor(id = "seq", params = {}) {
    const defaultSteps = makeSteps([60, 62, 64, 65, 67, 65, 64, 62, 60, 62, 64, 67, 69, 67, 64, 62]);
    super(
      id,
      "stepSequencer",
      {
        bpm: 120,
        division: 16,
        length: 16,
        direction: "forward",
        swing: 0,
        gateLength: 0.8,
        externalClock: false,
        running: true,
        transpose: 0,
        seed: 2024,
        steps: defaultSteps,
        ...params,
      },
      [makePort("clock", "gate", 0), makePort("reset", "gate", 0), makePort("transposeCv", "cv", 0)],
      [
        makePort("voct", "cv"),
        makePort("gate", "gate"),
        makePort("velocity", "cv"),
        makePort("accent", "gate"),
        makePort("clockOut", "gate"),
        makePort("stepOut", "cv"),
      ],
    );
    this.rng = new SeededRandom(this.params.seed);
    this.resetState();
  }
  resetState() {
    this.currentStep = -1;
    this.samplesInStep = 0;
    this.stepDuration = 1;
    this.active = false;
    this.currentVoct = 0;
    this.targetVoct = 0;
    this.currentVelocity = 0;
    this.currentAccent = false;
    this.stepGateOn = false;
    this.directionSign = 1;
    this.prevClock = 0;
    this.prevReset = 0;
    this.started = false;
  }
  reset() {
    this.rng.reseed(this.params.seed);
    this.resetState();
  }
  setSteps(steps) {
    this.params.steps = steps.map((s) => ({ ...makeStep(s.note ?? 60), ...s }));
    this.params.length = clamp(this.params.length, 1, Math.max(1, steps.length));
    return this;
  }
  setStep(index, values) {
    while (this.params.steps.length <= index) this.params.steps.push(makeStep(60, { gate: false }));
    Object.assign(this.params.steps[index], values);
    return this;
  }
  effectiveLength() {
    return clamp(Math.round(this.params.length), 1, Math.min(64, Math.max(1, this.params.steps.length)));
  }
  stepAt(index) {
    const steps = this.params.steps;
    return steps[((index % steps.length) + steps.length) % steps.length];
  }
  nextStepIndex() {
    const length = this.effectiveLength();
    if (this.currentStep < 0) return 0;
    if (this.params.direction === "reverse") return (this.currentStep - 1 + length) % length;
    if (this.params.direction === "random") return this.rng.int(0, length - 1);
    if (this.params.direction === "pingpong") {
      let next = this.currentStep + this.directionSign;
      if (next >= length) {
        this.directionSign = -1;
        next = Math.max(0, length - 2);
      } else if (next < 0) {
        this.directionSign = 1;
        next = Math.min(length - 1, 1);
      }
      return next;
    }
    return (this.currentStep + 1) % length;
  }
  advance(sampleRate) {
    this.currentStep = this.nextStepIndex();
    const step = this.stepAt(this.currentStep);
    const probability = clamp01(step.probability ?? 1);
    this.stepGateOn = Boolean(step.gate) && this.rng.chance(probability);
    this.currentVelocity = clamp01(step.velocity ?? 0.9) * (step.accent ? 1 : 0.85);
    this.currentAccent = Boolean(step.accent);
    this.targetVoct = midiToVoct((step.note ?? 60) + this.params.transpose);
    if (!step.glide) this.currentVoct = this.targetVoct;
    const baseSeconds = bpmToStepSeconds(this.params.bpm, this.params.division);
    const swing = clamp(this.params.swing, 0, 0.75);
    const swung = this.currentStep % 2 === 0 ? baseSeconds * (1 + swing) : baseSeconds * (1 - swing);
    this.stepDuration = Math.max(1, Math.round(swung * sampleRate));
    this.samplesInStep = 0;
    this.active = true;
    this.started = true;
  }
  gateValue() {
    if (!this.active || !this.stepGateOn) return 0;
    const step = this.stepAt(this.currentStep);
    const ratchet = clamp(Math.round(step.ratchet ?? 1), 1, 8);
    const gateFraction = clamp01(step.length ?? this.params.gateLength);
    const phaseInStep = this.samplesInStep / this.stepDuration;
    const subPhase = (phaseInStep * ratchet) % 1;
    return subPhase < gateFraction ? 1 : 0;
  }
  process(inputs, outputs, ctx) {
    for (let i = 0; i < ctx.blockSize; i++) {
      if (risingEdge(this.prevReset, inputs.reset[i])) {
        this.currentStep = -1;
        this.active = false;
        this.started = false;
      }
      this.prevReset = inputs.reset[i];
      if (this.params.running) {
        if (this.params.externalClock) {
          if (risingEdge(this.prevClock, inputs.clock[i])) this.advance(ctx.sampleRate);
        } else if (!this.started) {
          this.advance(ctx.sampleRate);
        } else if (this.samplesInStep >= this.stepDuration) {
          this.advance(ctx.sampleRate);
        }
      }
      this.prevClock = inputs.clock[i];
      const step = this.currentStep >= 0 ? this.stepAt(this.currentStep) : makeStep(60, { gate: false });
      if (step.glide && this.active) {
        const coeff = 1 - Math.exp(-1 / Math.max(1, step.glide * ctx.sampleRate));
        this.currentVoct += coeff * (this.targetVoct - this.currentVoct);
      } else if (this.active) {
        this.currentVoct = this.targetVoct;
      }
      const gate = this.params.running ? this.gateValue() : 0;
      outputs.voct[i] = this.currentVoct + inputs.transposeCv[i];
      outputs.gate[i] = gate;
      outputs.velocity[i] = gate ? this.currentVelocity : this.currentVelocity;
      outputs.accent[i] = gate && this.currentAccent ? 1 : 0;
      outputs.clockOut[i] = this.active && this.samplesInStep < this.stepDuration * 0.5 ? 1 : 0;
      outputs.stepOut[i] = Math.max(0, this.currentStep);
      if (this.params.running && !this.params.externalClock && this.active) this.samplesInStep += 1;
      else if (this.params.externalClock && this.active) this.samplesInStep += 1;
    }
  }
}
export class Arpeggiator extends Module {
  constructor(id = "arp", params = {}) {
    super(
      id,
      "arpeggiator",
      {
        bpm: 120,
        division: 16,
        mode: "up",
        octaves: 1,
        gateLength: 0.8,
        running: true,
        heldNotes: [60, 64, 67],
        velocity: 0.9,
        seed: 31,
        ...params,
      },
      [makePort("reset", "gate", 0)],
      [makePort("voct", "cv"), makePort("gate", "gate"), makePort("velocity", "cv"), makePort("noteOut", "cv")],
    );
    this.rng = new SeededRandom(this.params.seed);
    this.index = -1;
    this.samplesInStep = 0;
    this.stepDuration = 1;
    this.currentNote = 60;
    this.directionSign = 1;
    this.prevReset = 0;
    this.started = false;
  }
  reset() {
    this.rng.reseed(this.params.seed);
    this.index = -1;
    this.samplesInStep = 0;
    this.started = false;
    this.directionSign = 1;
  }
  noteOn(note) {
    if (!this.params.heldNotes.includes(note)) this.params.heldNotes.push(note);
    this.params.heldNotes.sort((a, b) => a - b);
    return this;
  }
  noteOff(note) {
    this.params.heldNotes = this.params.heldNotes.filter((n) => n !== note);
    return this;
  }
  setNotes(notes) {
    this.params.heldNotes = notes.slice().sort((a, b) => a - b);
    this.index = -1;
    this.started = false;
    return this;
  }
  expandedNotes() {
    const base = this.params.heldNotes.slice().sort((a, b) => a - b);
    const expanded = [];
    for (let octave = 0; octave < Math.max(1, this.params.octaves); octave++) {
      for (const note of base) expanded.push(note + octave * 12);
    }
    if (this.params.mode === "down") expanded.reverse();
    if (this.params.mode === "upDown" && expanded.length > 2) {
      const descending = expanded.slice(1, -1).reverse();
      return expanded.concat(descending);
    }
    if (this.params.mode === "downUp" && expanded.length > 2) {
      const descending = expanded.slice().reverse();
      return descending.concat(expanded.slice(1, -1));
    }
    return expanded;
  }
  advance(sampleRate) {
    const notes = this.expandedNotes();
    if (!notes.length) {
      this.currentNote = 60;
      this.stepDuration = Math.max(1, Math.round(bpmToStepSeconds(this.params.bpm, this.params.division) * sampleRate));
      this.samplesInStep = 0;
      this.started = true;
      return;
    }
    if (this.params.mode === "random") this.index = this.rng.int(0, notes.length - 1);
    else this.index = (this.index + 1) % notes.length;
    this.currentNote = notes[this.index];
    this.stepDuration = Math.max(1, Math.round(bpmToStepSeconds(this.params.bpm, this.params.division) * sampleRate));
    this.samplesInStep = 0;
    this.started = true;
  }
  process(inputs, outputs, ctx) {
    for (let i = 0; i < ctx.blockSize; i++) {
      if (risingEdge(this.prevReset, inputs.reset[i])) {
        this.index = -1;
        this.started = false;
      }
      this.prevReset = inputs.reset[i];
      if (this.params.running && (!this.started || this.samplesInStep >= this.stepDuration)) {
        this.advance(ctx.sampleRate);
      }
      const hasNotes = this.params.heldNotes.length > 0;
      const phase = this.stepDuration > 0 ? this.samplesInStep / this.stepDuration : 1;
      const gate = this.params.running && hasNotes && phase < clamp01(this.params.gateLength) ? 1 : 0;
      outputs.voct[i] = midiToVoct(this.currentNote);
      outputs.gate[i] = gate;
      outputs.velocity[i] = this.params.velocity;
      outputs.noteOut[i] = this.currentNote;
      if (this.params.running) this.samplesInStep += 1;
    }
  }
}
export class EuclideanSequencer extends Module {
  constructor(id = "euclid", params = {}) {
    super(
      id,
      "euclideanSequencer",
      {
        bpm: 120,
        division: 16,
        pulses: 5,
        steps: 16,
        rotation: 0,
        rootNote: 45,
        scale: "minor",
        degrees: [0, 2, 4, 7, 4, 2, 0, 3],
        gateLength: 0.7,
        running: true,
        ...params,
      },
      [makePort("reset", "gate", 0)],
      [makePort("voct", "cv"), makePort("gate", "gate"), makePort("velocity", "cv"), makePort("stepOut", "cv")],
    );
    this.currentStep = -1;
    this.samplesInStep = 0;
    this.stepDuration = 1;
    this.currentNote = this.params.rootNote;
    this.gateOn = false;
    this.prevReset = 0;
    this.started = false;
    this.hitIndex = 0;
  }
  reset() {
    this.currentStep = -1;
    this.samplesInStep = 0;
    this.started = false;
    this.hitIndex = 0;
    this.prevReset = 0;
  }
  pattern() {
    return euclideanPattern(this.params.pulses, this.params.steps, this.params.rotation);
  }
  advance(sampleRate) {
    const pattern = this.pattern();
    this.currentStep = (this.currentStep + 1) % Math.max(1, this.params.steps);
    this.gateOn = pattern[this.currentStep];
    if (this.gateOn) {
      const degree = this.params.degrees[this.hitIndex % this.params.degrees.length];
      this.currentNote = scaleDegreeToMidi(degree, this.params.scale, this.params.rootNote);
      this.hitIndex += 1;
    }
    this.stepDuration = Math.max(1, Math.round(bpmToStepSeconds(this.params.bpm, this.params.division) * sampleRate));
    this.samplesInStep = 0;
    this.started = true;
  }
  process(inputs, outputs, ctx) {
    for (let i = 0; i < ctx.blockSize; i++) {
      if (risingEdge(this.prevReset, inputs.reset[i])) {
        this.currentStep = -1;
        this.started = false;
        this.hitIndex = 0;
      }
      this.prevReset = inputs.reset[i];
      if (this.params.running && (!this.started || this.samplesInStep >= this.stepDuration)) {
        this.advance(ctx.sampleRate);
      }
      const phase = this.samplesInStep / this.stepDuration;
      outputs.voct[i] = midiToVoct(this.currentNote);
      outputs.gate[i] = this.params.running && this.gateOn && phase < clamp01(this.params.gateLength) ? 1 : 0;
      outputs.velocity[i] = 0.9;
      outputs.stepOut[i] = Math.max(0, this.currentStep);
      if (this.params.running) this.samplesInStep += 1;
    }
  }
}
export class ChordGenerator extends Module {
  constructor(id = "chord", params = {}) {
    super(
      id,
      "chordGenerator",
      { chord: "minor7", inversion: 0, ...params },
      [makePort("voct", "cv", 0), makePort("gate", "gate", 0)],
      [
        makePort("voct1", "cv"),
        makePort("voct2", "cv"),
        makePort("voct3", "cv"),
        makePort("voct4", "cv"),
        makePort("gate", "gate"),
      ],
    );
  }
  intervals() {
    const chords = {
      major: [0, 4, 7, 12],
      minor: [0, 3, 7, 12],
      major7: [0, 4, 7, 11],
      minor7: [0, 3, 7, 10],
      dominant7: [0, 4, 7, 10],
      diminished: [0, 3, 6, 9],
      augmented: [0, 4, 8, 12],
      sus4: [0, 5, 7, 12],
      power: [0, 7, 12, 19],
      add9: [0, 4, 7, 14],
    };
    const base = chords[this.params.chord];
    if (!base) throw new RangeError(`unknown chord: ${this.params.chord}`);
    const result = base.slice();
    for (let k = 0; k < clamp(this.params.inversion, 0, 3); k++) {
      result[k] += 12;
    }
    return result.sort((a, b) => a - b);
  }
  process(inputs, outputs, ctx) {
    const intervals = this.intervals();
    for (let i = 0; i < ctx.blockSize; i++) {
      outputs.voct1[i] = inputs.voct[i] + intervals[0] / 12;
      outputs.voct2[i] = inputs.voct[i] + intervals[1] / 12;
      outputs.voct3[i] = inputs.voct[i] + intervals[2] / 12;
      outputs.voct4[i] = inputs.voct[i] + intervals[3] / 12;
      outputs.gate[i] = inputs.gate[i];
    }
  }
}
export function transposeSteps(steps, semitones) {
  return steps.map((step) => ({ ...step, note: step.note + semitones }));
}
export function stepsFromDegrees(degrees, scale = "minor", rootNote = 60, options = {}) {
  return degrees.map((degree) => {
    if (degree === null) return makeStep(rootNote, { gate: false });
    return makeStep(scaleDegreeToMidi(degree, scale, rootNote), options);
  });
}
