import { clamp, clamp01, SeededRandom, scaleNotes, quantizeToScale, bpmToStepSeconds } from "./core.mjs";
export const ARP_MODES = ["up", "down", "upDown", "downUp", "random", "chord", "asPlayed", "converge", "diverge", "pinkyUp", "thumbDown"];
export function arpeggioOrder(notes, mode = "up", seed = 1) {
  const sorted = notes.slice().sort((a, b) => a - b);
  if (mode === "up") return sorted;
  if (mode === "down") return sorted.slice().reverse();
  if (mode === "upDown") {
    if (sorted.length < 3) return sorted.concat(sorted.slice().reverse());
    return sorted.concat(sorted.slice(1, -1).reverse());
  }
  if (mode === "downUp") {
    const down = sorted.slice().reverse();
    if (down.length < 3) return down.concat(down.slice().reverse());
    return down.concat(down.slice(1, -1).reverse());
  }
  if (mode === "random") return new SeededRandom(seed).shuffle(sorted);
  if (mode === "asPlayed") return notes.slice();
  if (mode === "chord") return [sorted];
  if (mode === "converge") {
    const out = [];
    let lo = 0;
    let hi = sorted.length - 1;
    while (lo <= hi) {
      out.push(sorted[lo++]);
      if (lo <= hi) out.push(sorted[hi--]);
    }
    return out;
  }
  if (mode === "diverge") {
    const out = [];
    const mid = Math.floor(sorted.length / 2);
    out.push(sorted[mid]);
    for (let d = 1; d < sorted.length; d++) {
      if (mid + d < sorted.length) out.push(sorted[mid + d]);
      if (mid - d >= 0) out.push(sorted[mid - d]);
    }
    return out;
  }
  if (mode === "pinkyUp") {
    const out = [];
    for (let i = 0; i < sorted.length - 1; i++) out.push(sorted[i], sorted[sorted.length - 1]);
    return out.length ? out : sorted;
  }
  if (mode === "thumbDown") {
    const out = [];
    for (let i = sorted.length - 1; i > 0; i--) out.push(sorted[i], sorted[0]);
    return out.length ? out : sorted;
  }
  throw new RangeError("unknown arp mode " + mode);
}
export function expandArpeggio(notes, mode, octaves = 1, seed = 1) {
  const expanded = [];
  for (let o = 0; o < octaves; o++) {
    for (const note of notes) expanded.push(note + o * 12);
  }
  return arpeggioOrder(expanded, mode, seed);
}
export class Arpeggiator {
  constructor(params = {}) {
    this.bpm = params.bpm ?? 120;
    this.stepsPerBeat = params.stepsPerBeat ?? 4;
    this.mode = params.mode ?? "up";
    this.octaves = params.octaves ?? 1;
    this.gate = params.gate ?? 0.8;
    this.swing = params.swing ?? 0;
    this.velocity = params.velocity ?? 96;
    this.accentEvery = params.accentEvery ?? 4;
    this.accentVelocity = params.accentVelocity ?? 120;
    this.notes = [];
    this.pattern = [];
    this.stepIndex = 0;
    this.seed = params.seed ?? 42;
    this.rng = new SeededRandom(this.seed);
    this.transpose = 0;
  }
  setNotes(notes) {
    this.notes = notes.slice();
    this.rebuildPattern();
  }
  addNote(note) {
    if (!this.notes.includes(note)) this.notes.push(note);
    this.rebuildPattern();
  }
  removeNote(note) {
    this.notes = this.notes.filter((n) => n !== note);
    this.rebuildPattern();
  }
  rebuildPattern() {
    if (!this.notes.length) { this.pattern = []; return; }
    this.pattern = expandArpeggio(this.notes, this.mode, this.octaves, this.seed + this.stepIndex);
    if (this.stepIndex >= this.pattern.length) this.stepIndex = 0;
  }
  stepDurationSeconds() { return bpmToStepSeconds(this.bpm, this.stepsPerBeat); }
  nextStep() {
    if (!this.pattern.length) return null;
    if (this.mode === "random" && this.stepIndex === 0 && this.notes.length > 1) this.rebuildPattern();
    const item = this.pattern[this.stepIndex % this.pattern.length];
    const isAccent = this.accentEvery > 0 && this.stepIndex % this.accentEvery === 0;
    const swingOffset = this.stepIndex % 2 === 1 ? this.swing * this.stepDurationSeconds() : 0;
    const event = {
      step: this.stepIndex,
      notes: Array.isArray(item) ? item.map((n) => n + this.transpose) : [item + this.transpose],
      velocity: isAccent ? this.accentVelocity : this.velocity,
      gateSeconds: this.stepDurationSeconds() * clamp01(this.gate),
      durationSeconds: this.stepDurationSeconds(),
      swingOffsetSeconds: swingOffset,
      accent: isAccent,
    };
    this.stepIndex++;
    return event;
  }
  generateSteps(count) {
    const events = [];
    for (let i = 0; i < count; i++) {
      const event = this.nextStep();
      if (event) events.push(event);
    }
    return events;
  }
  reset() { this.stepIndex = 0; this.rebuildPattern(); }
}
export function euclideanRhythm(steps, pulses, rotation = 0) {
  if (steps <= 0) throw new RangeError("steps must be positive");
  const pattern = new Array(steps).fill(false);
  if (pulses <= 0) return pattern;
  if (pulses >= steps) return pattern.fill(true);
  let bucket = 0;
  for (let i = 0; i < steps; i++) {
    bucket += pulses;
    if (bucket >= steps) {
      bucket -= steps;
      pattern[i] = true;
    }
  }
  const rotated = new Array(steps);
  for (let i = 0; i < steps; i++) rotated[(i + rotation) % steps] = pattern[i];
  return rotated;
}
export class StepSequencer {
  constructor(params = {}) {
    this.bpm = params.bpm ?? 120;
    this.stepsPerBeat = params.stepsPerBeat ?? 4;
    this.swing = params.swing ?? 0;
    this.steps = params.steps ?? [];
    this.currentStep = 0;
    this.loop = params.loop ?? true;
    this.transpose = 0;
    this.scaleRoot = params.scaleRoot ?? null;
    this.scaleName = params.scaleName ?? null;
  }
  setStep(index, step) {
    while (this.steps.length <= index) this.steps.push(null);
    this.steps[index] = step;
  }
  clearStep(index) {
    if (index < this.steps.length) this.steps[index] = null;
  }
  stepDurationSeconds() { return bpmToStepSeconds(this.bpm, this.stepsPerBeat); }
  quantize(note) {
    if (this.scaleRoot === null || !this.scaleName) return note;
    return quantizeToScale(note, this.scaleRoot, this.scaleName);
  }
  nextStep() {
    if (!this.steps.length) return null;
    if (!this.loop && this.currentStep >= this.steps.length) return null;
    const index = this.currentStep % this.steps.length;
    const raw = this.steps[index];
    const duration = this.stepDurationSeconds();
    const event = {
      step: index,
      timeSeconds: this.currentStep * duration + (index % 2 === 1 ? this.swing * duration : 0),
      durationSeconds: duration,
      notes: [],
      velocity: 0,
      gateSeconds: 0,
      active: false,
    };
    if (raw && raw.active !== false) {
      const notes = Array.isArray(raw.notes) ? raw.notes : [raw.note];
      event.notes = notes.filter((n) => n !== undefined).map((n) => this.quantize(n + this.transpose + (raw.transpose ?? 0)));
      event.velocity = raw.velocity ?? 96;
      event.gateSeconds = duration * clamp01(raw.gate ?? 0.85);
      event.active = event.notes.length > 0;
      event.probability = raw.probability ?? 1;
    }
    this.currentStep++;
    return event;
  }
  generateSteps(count, seed = 1) {
    const rng = new SeededRandom(seed);
    const events = [];
    for (let i = 0; i < count; i++) {
      const event = this.nextStep();
      if (!event) break;
      if (event.active && event.probability !== undefined && rng.next() > event.probability) {
        event.active = false;
        event.notes = [];
      }
      events.push(event);
    }
    return events;
  }
  reset() { this.currentStep = 0; }
  totalDurationSeconds() { return this.steps.length * this.stepDurationSeconds(); }
}
export function melodyFromScale(root, scaleName, length, seed = 1, startDegree = 0, maxLeap = 3) {
  const rng = new SeededRandom(seed);
  const notes = [];
  let degree = startDegree;
  const scale = scaleNotes(root, scaleName, 3);
  const baseIndex = scale.indexOf(root + 12) >= 0 ? scale.indexOf(root + 12) : 0;
  let index = baseIndex + startDegree;
  for (let i = 0; i < length; i++) {
    index = clamp(index, 0, scale.length - 1);
    notes.push(scale[index]);
    const leap = rng.int(-maxLeap, maxLeap);
    index += leap === 0 ? rng.choice([-1, 1]) : leap;
    degree = index;
  }
  return notes;
}
export function chordProgression(root, progression, chordType = "major") {
  const degreeOffsets = { I: 0, ii: 2, iii: 4, IV: 5, V: 7, vi: 9, vii: 11, i: 0, iv: 5, v: 7, VI: 8, III: 3, VII: 10 };
  return progression.map((degree) => {
    const offset = degreeOffsets[degree];
    if (offset === undefined) throw new RangeError("unknown degree " + degree);
    const isMinor = degree === degree.toLowerCase() && degree !== "vii";
    const type = degree === "vii" ? "dim" : isMinor ? "minor" : chordType;
    const intervals = type === "minor" ? [0, 3, 7] : type === "dim" ? [0, 3, 6] : [0, 4, 7];
    return intervals.map((s) => root + offset + s);
  });
}
export function renderSequenceToEvents(sequencer, bars = 1) {
  const stepsPerBar = sequencer.steps.length || 16;
  return sequencer.generateSteps(stepsPerBar * bars);
}
export function humanizeEvents(events, timingMs = 8, velocityRange = 10, seed = 5) {
  const rng = new SeededRandom(seed);
  return events.map((event) => ({
    ...event,
    timeSeconds: Math.max(0, (event.timeSeconds ?? 0) + rng.range(-timingMs, timingMs) / 1000),
    velocity: clamp(Math.round((event.velocity ?? 96) + rng.range(-velocityRange, velocityRange)), 1, 127),
  }));
}
