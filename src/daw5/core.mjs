export const TAU = Math.PI * 2;
export const C4_FREQ = 261.6255653005986;
export const C4_MIDI = 60;
export const PORT_KINDS = Object.freeze(["audio", "cv", "gate"]);
export function clamp(value, lo, hi) {
  if (!Number.isFinite(value)) return lo;
  if (value < lo) return lo;
  if (value > hi) return hi;
  return value;
}
export function clamp01(value) {
  return clamp(value, 0, 1);
}
export function lerp(a, b, t) {
  return a + (b - a) * t;
}
export function midiToFreq(note, tuning = 440) {
  return tuning * Math.pow(2, (note - 69) / 12);
}
export function freqToMidi(freq, tuning = 440) {
  if (!(freq > 0)) throw new RangeError("freq must be positive");
  return 69 + 12 * Math.log2(freq / tuning);
}
export function voctToFreq(voct, baseFreq = C4_FREQ) {
  return baseFreq * Math.pow(2, voct);
}
export function freqToVoct(freq, baseFreq = C4_FREQ) {
  if (!(freq > 0)) throw new RangeError("freq must be positive");
  return Math.log2(freq / baseFreq);
}
export function midiToVoct(note) {
  return (note - C4_MIDI) / 12;
}
export function voctToMidi(voct) {
  return C4_MIDI + voct * 12;
}
export function centsToRatio(cents) {
  return Math.pow(2, cents / 1200);
}
export function semitonesToRatio(semitones) {
  return Math.pow(2, semitones / 12);
}
export function dbToGain(db) {
  return Math.pow(10, db / 20);
}
export function gainToDb(gain) {
  if (!(gain > 0)) return -Infinity;
  return 20 * Math.log10(gain);
}
export function softClip(x) {
  return Math.tanh(x);
}
export function hardClip(x, limit = 1) {
  return clamp(x, -limit, limit);
}
export function wrapPhase(phase) {
  const wrapped = phase - Math.floor(phase);
  return wrapped < 0 ? wrapped + 1 : wrapped;
}
export function isPowerOfTwo(n) {
  return Number.isInteger(n) && n > 0 && (n & (n - 1)) === 0;
}
export function nextPowerOfTwo(n) {
  let p = 1;
  while (p < n) p *= 2;
  return p;
}
export class SeededRandom {
  constructor(seed = 1) {
    this.state = (seed >>> 0) || 0x9e3779b9;
  }
  next() {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(lo, hi) {
    return lo + this.next() * (hi - lo);
  }
  int(lo, hiInclusive) {
    return lo + Math.floor(this.next() * (hiInclusive - lo + 1));
  }
  bipolar() {
    return this.next() * 2 - 1;
  }
  chance(probability) {
    return this.next() < clamp01(probability);
  }
  pick(items) {
    if (!items.length) throw new RangeError("cannot pick from empty array");
    return items[Math.floor(this.next() * items.length)];
  }
  shuffle(items) {
    const copy = items.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    return copy;
  }
  reseed(seed) {
    this.state = (seed >>> 0) || 0x9e3779b9;
  }
}
export const SCALES = Object.freeze({
  chromatic: Object.freeze([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]),
  major: Object.freeze([0, 2, 4, 5, 7, 9, 11]),
  minor: Object.freeze([0, 2, 3, 5, 7, 8, 10]),
  dorian: Object.freeze([0, 2, 3, 5, 7, 9, 10]),
  phrygian: Object.freeze([0, 1, 3, 5, 7, 8, 10]),
  lydian: Object.freeze([0, 2, 4, 6, 7, 9, 11]),
  mixolydian: Object.freeze([0, 2, 4, 5, 7, 9, 10]),
  harmonicMinor: Object.freeze([0, 2, 3, 5, 7, 8, 11]),
  melodicMinor: Object.freeze([0, 2, 3, 5, 7, 9, 11]),
  pentMajor: Object.freeze([0, 2, 4, 7, 9]),
  pentMinor: Object.freeze([0, 3, 5, 7, 10]),
  blues: Object.freeze([0, 3, 5, 6, 7, 10]),
  wholeTone: Object.freeze([0, 2, 4, 6, 8, 10]),
  hirajoshi: Object.freeze([0, 2, 3, 7, 8]),
  inSen: Object.freeze([0, 1, 5, 7, 10]),
  diminished: Object.freeze([0, 2, 3, 5, 6, 8, 9, 11]),
});
export function scaleNames() {
  return Object.keys(SCALES);
}
export function getScale(name) {
  const scale = SCALES[name];
  if (!scale) throw new RangeError(`unknown scale: ${name}`);
  return scale;
}
export function quantizeMidiNote(note, scaleName = "major", root = 0) {
  const scale = getScale(scaleName);
  const rounded = Math.round(note);
  let best = rounded;
  let bestDistance = Infinity;
  for (let candidate = rounded - 12; candidate <= rounded + 12; candidate++) {
    const degree = (((candidate - root) % 12) + 12) % 12;
    if (!scale.includes(degree)) continue;
    const distance = Math.abs(candidate - note);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = candidate;
    }
  }
  return best;
}
export function quantizeVoct(voct, scaleName = "major", root = 0) {
  return midiToVoct(quantizeMidiNote(voctToMidi(voct), scaleName, root));
}
export function scaleDegreeToMidi(degree, scaleName = "major", rootNote = 60) {
  const scale = getScale(scaleName);
  const octave = Math.floor(degree / scale.length);
  const index = ((degree % scale.length) + scale.length) % scale.length;
  return rootNote + octave * 12 + scale[index];
}
export function noteName(note) {
  const names = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  const rounded = Math.round(note);
  const octave = Math.floor(rounded / 12) - 1;
  return names[((rounded % 12) + 12) % 12] + String(octave);
}
export function parseNoteName(text) {
  const match = /^([A-G])(#|b)?(-?\d+)$/.exec(String(text).trim());
  if (!match) throw new RangeError(`invalid note name: ${text}`);
  const base = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[match[1]];
  const accidental = match[2] === "#" ? 1 : match[2] === "b" ? -1 : 0;
  return (Number(match[3]) + 1) * 12 + base + accidental;
}
export function makePort(name, kind = "audio", defaultValue = 0) {
  if (!PORT_KINDS.includes(kind)) throw new RangeError(`unknown port kind: ${kind}`);
  return Object.freeze({ name, kind, defaultValue });
}
export function portsCompatible(fromKind, toKind) {
  if (fromKind === toKind) return true;
  if (fromKind === "gate" && toKind === "cv") return true;
  if (fromKind === "cv" && toKind === "gate") return true;
  if (fromKind === "audio" && toKind === "cv") return true;
  if (fromKind === "cv" && toKind === "audio") return true;
  if (fromKind === "gate" && toKind === "audio") return true;
  if (fromKind === "audio" && toKind === "gate") return true;
  return false;
}
export function cloneParams(params) {
  return JSON.parse(JSON.stringify(params ?? {}));
}
export class Module {
  constructor(id, type, params, inputPorts, outputPorts) {
    if (!id || typeof id !== "string") throw new TypeError("module id must be a string");
    this.id = id;
    this.type = type;
    this.params = { ...params };
    this.inputPorts = inputPorts.slice();
    this.outputPorts = outputPorts.slice();
    this.enabled = true;
  }
  inputPort(name) {
    return this.inputPorts.find((p) => p.name === name) ?? null;
  }
  outputPort(name) {
    return this.outputPorts.find((p) => p.name === name) ?? null;
  }
  hasInput(name) {
    return this.inputPort(name) !== null;
  }
  hasOutput(name) {
    return this.outputPort(name) !== null;
  }
  setParam(name, value) {
    if (typeof value === "number" && !Number.isFinite(value)) {
      throw new RangeError(`param ${name} must be finite`);
    }
    this.params[name] = value;
    this.onParamChange(name, value);
    return this;
  }
  setParams(values) {
    for (const [name, value] of Object.entries(values)) this.setParam(name, value);
    return this;
  }
  getParam(name, fallback) {
    return name in this.params ? this.params[name] : fallback;
  }
  onParamChange() {}
  reset() {}
  process() {
    throw new Error(`${this.type} does not implement process`);
  }
  serialize() {
    return { id: this.id, type: this.type, params: cloneParams(this.params) };
  }
  describe() {
    return {
      id: this.id,
      type: this.type,
      inputs: this.inputPorts.map((p) => ({ ...p })),
      outputs: this.outputPorts.map((p) => ({ ...p })),
      params: cloneParams(this.params),
    };
  }
}
export function makeBuffers(ports, blockSize) {
  const buffers = {};
  for (const port of ports) buffers[port.name] = new Float32Array(blockSize);
  return buffers;
}
export function fillInputBuffers(module, provided, blockSize) {
  const inputs = {};
  for (const port of module.inputPorts) {
    const buffer = new Float32Array(blockSize);
    const value = provided ? provided[port.name] : undefined;
    if (value === undefined || value === null) buffer.fill(port.defaultValue);
    else if (typeof value === "number") buffer.fill(value);
    else if (typeof value === "function") {
      for (let i = 0; i < blockSize; i++) buffer[i] = value(i);
    } else {
      for (let i = 0; i < blockSize; i++) buffer[i] = value[i] ?? port.defaultValue;
    }
    inputs[port.name] = buffer;
  }
  return inputs;
}
export function runModule(module, providedInputs, sampleCount, sampleRate = 44100) {
  const inputs = fillInputBuffers(module, providedInputs, sampleCount);
  const outputs = makeBuffers(module.outputPorts, sampleCount);
  const ctx = { sampleRate, blockSize: sampleCount, sampleIndex: 0, time: 0 };
  module.process(inputs, outputs, ctx);
  return outputs;
}
export function runModuleBlocks(module, providedInputs, sampleCount, sampleRate = 44100, blockSize = 128) {
  const collected = {};
  for (const port of module.outputPorts) collected[port.name] = new Float32Array(sampleCount);
  let offset = 0;
  while (offset < sampleCount) {
    const size = Math.min(blockSize, sampleCount - offset);
    const sliced = {};
    for (const [name, value] of Object.entries(providedInputs ?? {})) {
      if (typeof value === "number" || typeof value === "function") sliced[name] = value;
      else sliced[name] = value.subarray ? value.subarray(offset, offset + size) : value.slice(offset, offset + size);
    }
    const inputs = fillInputBuffers(module, sliced, size);
    const outputs = makeBuffers(module.outputPorts, size);
    const ctx = { sampleRate, blockSize: size, sampleIndex: offset, time: offset / sampleRate };
    module.process(inputs, outputs, ctx);
    for (const port of module.outputPorts) collected[port.name].set(outputs[port.name], offset);
    offset += size;
  }
  return collected;
}
export function onePoleCoefficient(cutoffHz, sampleRate) {
  const clamped = clamp(cutoffHz, 1, sampleRate * 0.49);
  return 1 - Math.exp((-TAU * clamped) / sampleRate);
}
export class OnePoleLowpass {
  constructor() {
    this.state = 0;
  }
  reset() {
    this.state = 0;
  }
  processSample(x, cutoffHz, sampleRate) {
    const coeff = onePoleCoefficient(cutoffHz, sampleRate);
    this.state += coeff * (x - this.state);
    return this.state;
  }
}
export class DcBlocker {
  constructor() {
    this.prevIn = 0;
    this.prevOut = 0;
  }
  reset() {
    this.prevIn = 0;
    this.prevOut = 0;
  }
  processSample(x, coefficient = 0.995) {
    const y = x - this.prevIn + coefficient * this.prevOut;
    this.prevIn = x;
    this.prevOut = y;
    return y;
  }
}
export function risingEdge(previous, current, threshold = 0.5) {
  return previous < threshold && current >= threshold;
}
export function fallingEdge(previous, current, threshold = 0.5) {
  return previous >= threshold && current < threshold;
}
export function shapeCurve(t, curve) {
  const x = clamp01(t);
  if (curve === "exp") return x * x;
  if (curve === "log") return Math.sqrt(x);
  if (curve === "sine") return 0.5 - 0.5 * Math.cos(Math.PI * x);
  if (curve === "cube") return x * x * x;
  return x;
}
export function validateSampleRate(sampleRate) {
  if (!Number.isFinite(sampleRate) || sampleRate < 1000 || sampleRate > 384000) {
    throw new RangeError(`invalid sampleRate: ${sampleRate}`);
  }
  return sampleRate;
}
export function secondsToSamples(seconds, sampleRate) {
  return Math.max(0, Math.round(seconds * sampleRate));
}
export function bpmToStepSeconds(bpm, division = 16) {
  if (!(bpm > 0)) throw new RangeError("bpm must be positive");
  return (60 / bpm) * (4 / division);
}
