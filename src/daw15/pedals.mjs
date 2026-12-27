import {
  TAU,
  assertSampleRate,
  clamp,
  clamp01,
  lerp,
  mulberry32,
} from './util.mjs';
import {
  freqForMidi,
  inharmonicityB,
  partialFrequency,
} from './temperament.mjs';

export const PEDAL_CC = {
  sustain: 64,
  sostenuto: 66,
  soft: 67,
};

export function pedalNameForCc(cc) {
  for (const [name, number] of Object.entries(PEDAL_CC)) {
    if (number === cc) {
      return name;
    }
  }
  return null;
}

// Damper lift as a function of sustain-pedal travel. The first part of
// travel only takes up lost motion; half-pedalling lives in the middle
// where dampers graze the strings and decay shortens without stopping.
export function halfPedalLift(pedalValue) {
  const x = clamp01(pedalValue);
  if (x < 0.12) {
    return 0;
  }
  if (x > 0.92) {
    return 1;
  }
  const t = (x - 0.12) / 0.8;
  return Math.pow(t, 1.35);
}

export function damperDecaySeconds(lift, midi) {
  const x = clamp01(lift);
  const freeDecay = lerp(11, 1.6, (clamp(midi, 21, 108) - 21) / 87);
  if (x >= 0.99) {
    return freeDecay;
  }
  return lerp(0.07, freeDecay, Math.pow(x, 2.1));
}

export class PedalState {
  constructor() {
    this.sustain = 0;
    this.sostenuto = 0;
    this.soft = 0;
    this.sostenutoCaptured = new Set();
    this.history = [];
    this.changeCount = 0;
  }

  setPedal(name, value, heldNotes = [], timeSeconds = 0) {
    const v = clamp01(value);
    if (name === 'sustain') {
      this.sustain = v;
    } else if (name === 'soft') {
      this.soft = v;
    } else if (name === 'sostenuto') {
      const wasDown = this.sostenuto >= 0.5;
      this.sostenuto = v;
      if (!wasDown && v >= 0.5) {
        this.sostenutoCaptured = new Set(heldNotes);
      }
      if (v < 0.5) {
        this.sostenutoCaptured.clear();
      }
    } else {
      throw new RangeError(`unknown pedal ${name}`);
    }
    this.changeCount++;
    this.history.push({ name, value: v, timeSeconds });
    if (this.history.length > 512) {
      this.history.shift();
    }
    return v;
  }

  setFromCc(cc, value127, heldNotes = [], timeSeconds = 0) {
    const name = pedalNameForCc(cc);
    if (!name) {
      return null;
    }
    return this.setPedal(name, clamp(value127, 0, 127) / 127, heldNotes, timeSeconds);
  }

  sustainLift() {
    return halfPedalLift(this.sustain);
  }

  isSustainDown() {
    return this.sustain >= 0.5;
  }

  isSoftDown() {
    return this.soft >= 0.5;
  }

  damperLiftFor(midi, keyHeld) {
    if (keyHeld) {
      return 1;
    }
    if (this.sostenutoCaptured.has(midi)) {
      return 1;
    }
    if (midi >= 88) {
      return 1;
    }
    return this.sustainLift();
  }

  damperStateFor(midi, keyHeld) {
    const lift = this.damperLiftFor(midi, keyHeld);
    let state = 'down';
    if (lift >= 0.99) {
      state = 'up';
    } else if (lift > 0.05) {
      state = 'half';
    }
    return {
      midi,
      lift,
      state,
      decaySeconds: damperDecaySeconds(lift, midi),
      hasDamper: midi < 88,
    };
  }

  allDampersUp() {
    return this.sustainLift() >= 0.99;
  }

  reset() {
    this.sustain = 0;
    this.sostenuto = 0;
    this.soft = 0;
    this.sostenutoCaptured.clear();
  }

  snapshot() {
    return {
      sustain: this.sustain,
      sostenuto: this.sostenuto,
      soft: this.soft,
      sostenutoCaptured: Array.from(this.sostenutoCaptured),
      sustainLift: this.sustainLift(),
    };
  }
}

export function pedalMarkingsToEvents(markings, secondsPerBeat) {
  const events = [];
  for (const mark of markings) {
    const time = mark.beat * secondsPerBeat;
    if (mark.type === 'down') {
      events.push({ time, type: 'pedal', pedal: 'sustain', value: 1 });
    } else if (mark.type === 'up') {
      events.push({ time, type: 'pedal', pedal: 'sustain', value: 0 });
    } else if (mark.type === 'half') {
      events.push({ time, type: 'pedal', pedal: 'sustain', value: 0.55 });
    } else if (mark.type === 'change') {
      events.push({ time, type: 'pedal', pedal: 'sustain', value: 0 });
      events.push({ time: time + 0.045, type: 'pedal', pedal: 'sustain', value: 1 });
    } else {
      throw new RangeError(`unknown pedal marking ${mark.type}`);
    }
  }
  return events.sort((a, b) => a.time - b.time);
}

// How strongly a struck string drives another through the soundboard.
// Coincident partials (octaves, fifths, thirds) couple far more than
// unrelated pitches, which is the whole point of sympathetic resonance.
export function sympatheticCoupling(midiStruck, midiResonating, options = {}) {
  if (midiStruck === midiResonating) {
    return 0;
  }
  const fStruck = freqForMidi(midiStruck, options);
  const fRes = freqForMidi(midiResonating, options);
  const bStruck = inharmonicityB(midiStruck, options.inharmonicityScale ?? 1);
  const bRes = inharmonicityB(midiResonating, options.inharmonicityScale ?? 1);
  let coupling = 0;
  for (let n = 1; n <= 8; n++) {
    const partialStruck = partialFrequency(fStruck, n, bStruck);
    for (let m = 1; m <= 4; m++) {
      const partialRes = partialFrequency(fRes, m, bRes);
      const centsOff = Math.abs(1200 * Math.log2(partialStruck / partialRes));
      if (centsOff < 26) {
        const closeness = 1 - centsOff / 26;
        coupling += closeness / (n * Math.sqrt(m));
      }
    }
  }
  const distanceDamping = Math.exp(-Math.abs(midiStruck - midiResonating) / 46);
  return clamp01(coupling * 0.85 * distanceDamping);
}

export function sympatheticPartners(midi, threshold = 0.04, options = {}) {
  const partners = [];
  for (let other = 21; other <= 108; other++) {
    const coupling = sympatheticCoupling(midi, other, options);
    if (coupling >= threshold) {
      partners.push({ midi: other, coupling });
    }
  }
  return partners.sort((a, b) => b.coupling - a.coupling);
}

class Resonator {
  constructor(midi, sampleRate, options) {
    this.midi = midi;
    this.sampleRate = sampleRate;
    this.fundamental = freqForMidi(midi, options);
    this.partials = [];
    const b = inharmonicityB(midi, options.inharmonicityScale ?? 1);
    for (let n = 1; n <= 3; n++) {
      const freq = partialFrequency(this.fundamental, n, b);
      if (freq >= sampleRate * 0.48) {
        break;
      }
      this.partials.push({
        freq,
        re: 0,
        im: 0,
        cosStep: Math.cos(TAU * freq / sampleRate),
        sinStep: Math.sin(TAU * freq / sampleRate),
        decay: Math.exp(-1 / ((3.4 / n) * sampleRate)),
        gain: 1 / Math.pow(n, 1.3),
      });
    }
    this.lift = 0;
  }

  excite(amount) {
    for (const partial of this.partials) {
      partial.im += amount * partial.gain;
    }
  }

  level() {
    let sum = 0;
    for (const partial of this.partials) {
      sum += Math.hypot(partial.re, partial.im);
    }
    return sum;
  }

  processSample() {
    let sum = 0;
    const damperDamping = this.lift >= 0.99
      ? 1
      : Math.exp(-1 / (lerp(0.08, 3.2, this.lift) * this.sampleRate));
    for (const partial of this.partials) {
      const nextRe = (partial.re * partial.cosStep
        - partial.im * partial.sinStep) * partial.decay * damperDamping;
      const nextIm = (partial.re * partial.sinStep
        + partial.im * partial.cosStep) * partial.decay * damperDamping;
      partial.re = nextRe;
      partial.im = nextIm;
      sum += partial.im;
    }
    return sum * this.lift;
  }

  clear() {
    for (const partial of this.partials) {
      partial.re = 0;
      partial.im = 0;
    }
  }
}

// All 88 undamped strings as resonators. Only strings whose dampers are
// lifted (pedal, sostenuto, held key, or the damperless top octave)
// can ring, and only in proportion to their harmonic coupling.
export class SympatheticResonance {
  constructor(options = {}) {
    this.sampleRate = assertSampleRate(options.sampleRate ?? 44100);
    this.options = options;
    this.amount = options.amount ?? 0.5;
    this.resonators = new Map();
    for (let midi = 21; midi <= 108; midi++) {
      this.resonators.set(midi, new Resonator(midi, this.sampleRate, options));
    }
    this.couplingCache = new Map();
    this.excitationCount = 0;
  }

  couplingBetween(struck, resonating) {
    const key = struck * 128 + resonating;
    if (!this.couplingCache.has(key)) {
      this.couplingCache.set(
        key,
        sympatheticCoupling(struck, resonating, this.options),
      );
    }
    return this.couplingCache.get(key);
  }

  updateLifts(pedalState, heldNotes = new Set()) {
    for (const [midi, resonator] of this.resonators) {
      resonator.lift = pedalState.damperLiftFor(midi, heldNotes.has(midi));
    }
  }

  setAllLifts(lift) {
    for (const resonator of this.resonators.values()) {
      resonator.lift = clamp01(lift);
    }
  }

  exciteFromNote(midi, velocity) {
    const drive = this.amount * Math.pow(clamp(velocity, 1, 127) / 127, 1.4) * 0.16;
    let excited = 0;
    for (const [other, resonator] of this.resonators) {
      if (resonator.lift <= 0.01) {
        continue;
      }
      const coupling = this.couplingBetween(midi, other);
      if (coupling < 0.015) {
        continue;
      }
      resonator.excite(drive * coupling);
      excited++;
    }
    this.excitationCount++;
    return excited;
  }

  processSample() {
    let sum = 0;
    for (const resonator of this.resonators.values()) {
      sum += resonator.processSample();
    }
    return sum;
  }

  processStereo(left, right, start = 0, count = left.length - start, gain = 1) {
    for (let i = 0; i < count; i++) {
      const sample = this.processSample() * gain;
      left[start + i] += sample * 0.92;
      right[start + i] += sample;
    }
  }

  ringingNotes(threshold = 0.0006) {
    const ringing = [];
    for (const [midi, resonator] of this.resonators) {
      const level = resonator.level();
      if (level > threshold) {
        ringing.push({ midi, level });
      }
    }
    return ringing.sort((a, b) => b.level - a.level);
  }

  totalLevel() {
    let sum = 0;
    for (const resonator of this.resonators.values()) {
      sum += resonator.level();
    }
    return sum;
  }

  clear() {
    for (const resonator of this.resonators.values()) {
      resonator.clear();
    }
  }
}

export class PedalNoise {
  constructor(options = {}) {
    this.sampleRate = assertSampleRate(options.sampleRate ?? 44100);
    this.rng = mulberry32(options.seed ?? 777);
    this.amp = 0;
    this.decay = 1;
    this.lowState = 0;
    this.level = options.level ?? 0.012;
  }

  trigger(kind, speed = 0.7) {
    const base = kind === 'down' ? 1 : kind === 'up' ? 0.72 : 0.45;
    this.amp = this.level * base * clamp01(speed + 0.2);
    this.decay = Math.exp(-1 / (0.07 * this.sampleRate));
  }

  processSample() {
    if (this.amp < 1e-8) {
      return 0;
    }
    const white = this.rng() * 2 - 1;
    this.lowState += 0.08 * (white - this.lowState);
    const out = this.lowState * this.amp * 3.2;
    this.amp *= this.decay;
    return out;
  }

  process(buffer, start = 0, count = buffer.length - start) {
    for (let i = 0; i < count; i++) {
      buffer[start + i] += this.processSample();
    }
    return buffer;
  }
}

export function autoPedalEvents(notes, options = {}) {
  const changeThreshold = options.changeThreshold ?? 5;
  const sorted = notes.slice().sort((a, b) => a.time - b.time);
  const events = [];
  let currentHarmony = new Set();
  let pedalDown = false;
  for (const note of sorted) {
    const pc = ((note.midi % 12) + 12) % 12;
    const foreign = currentHarmony.size > 0 && !currentHarmony.has(pc);
    if (pedalDown && foreign && currentHarmony.size >= changeThreshold) {
      events.push({ time: note.time - 0.02, type: 'pedal', pedal: 'sustain', value: 0 });
      events.push({ time: note.time + 0.025, type: 'pedal', pedal: 'sustain', value: 1 });
      currentHarmony = new Set([pc]);
    } else {
      if (!pedalDown) {
        events.push({ time: Math.max(0, note.time - 0.01), type: 'pedal', pedal: 'sustain', value: 1 });
        pedalDown = true;
      }
      currentHarmony.add(pc);
    }
  }
  if (pedalDown && sorted.length > 0) {
    const last = sorted[sorted.length - 1];
    events.push({
      time: last.time + (last.duration ?? 0.5) + 0.1,
      type: 'pedal',
      pedal: 'sustain',
      value: 0,
    });
  }
  return events.sort((a, b) => a.time - b.time);
}
