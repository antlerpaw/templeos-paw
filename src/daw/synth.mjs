import { AdsrEnvelope, Biquad, Lfo, clamp, lerp, makeRng } from "./dsp.mjs";
import { midiNoteToFrequency } from "./midi.mjs";
function polyBlep(phase, phaseInc) {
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
export class Oscillator {
  constructor(sampleRate, waveform = "saw") {
    this.sampleRate = sampleRate;
    this.waveform = waveform;
    this.frequency = 440;
    this.phase = 0;
    this.pulseWidth = 0.5;
    this.rng = makeRng(12345);
    this.noiseState = 0;
  }
  setFrequency(freq) { this.frequency = clamp(freq, 0.01, this.sampleRate * 0.49); }
  setWaveform(waveform) { this.waveform = waveform; }
  reset(phase = 0) { this.phase = phase % 1; }
  next(detuneCents = 0) {
    const freq = this.frequency * Math.pow(2, detuneCents / 1200);
    const inc = freq / this.sampleRate;
    const p = this.phase;
    let value;
    if (this.waveform === "sine") value = Math.sin(2 * Math.PI * p);
    else if (this.waveform === "saw") value = 2 * p - 1 - polyBlep(p, inc);
    else if (this.waveform === "square") {
      value = p < this.pulseWidth ? 1 : -1;
      value += polyBlep(p, inc);
      const shifted = (p + 1 - this.pulseWidth) % 1;
      value -= polyBlep(shifted, inc);
    } else if (this.waveform === "triangle") {
      value = p < 0.5 ? p * 4 - 1 : 3 - p * 4;
    } else if (this.waveform === "noise") {
      value = this.rng() * 2 - 1;
    } else if (this.waveform === "pinkNoise") {
      const white = this.rng() * 2 - 1;
      this.noiseState = 0.98 * this.noiseState + 0.02 * white;
      value = clamp(this.noiseState * 3.5, -1, 1);
    } else throw new Error("unknown waveform " + this.waveform);
    this.phase = (this.phase + inc) % 1;
    return value;
  }
  render(length, frequency) {
    if (frequency !== undefined) this.setFrequency(frequency);
    const out = new Float32Array(length);
    for (let i = 0; i < length; i++) out[i] = this.next();
    return out;
  }
}
export class LadderFilter {
  constructor(sampleRate) {
    this.sampleRate = sampleRate;
    this.stages = [0, 0, 0, 0];
    this.cutoffHz = 1000;
    this.resonance = 0;
  }
  setParams(cutoffHz, resonance) {
    this.cutoffHz = clamp(cutoffHz, 20, this.sampleRate * 0.45);
    this.resonance = clamp(resonance, 0, 0.98);
  }
  process(input) {
    const g = 1 - Math.exp((-2 * Math.PI * this.cutoffHz) / this.sampleRate);
    const feedback = this.resonance * 4;
    const driven = Math.tanh(input - feedback * this.stages[3]);
    let signal = driven;
    for (let i = 0; i < 4; i++) {
      this.stages[i] += g * (signal - this.stages[i]);
      signal = Math.tanh(this.stages[i]);
    }
    return this.stages[3];
  }
  processBuffer(buffer) {
    const out = new Float32Array(buffer.length);
    for (let i = 0; i < buffer.length; i++) out[i] = this.process(buffer[i]);
    return out;
  }
  reset() { this.stages = [0, 0, 0, 0]; }
}
export class SubtractiveVoice {
  constructor(sampleRate, patch = {}) {
    this.sampleRate = sampleRate;
    this.osc1 = new Oscillator(sampleRate, patch.osc1Waveform ?? "saw");
    this.osc2 = new Oscillator(sampleRate, patch.osc2Waveform ?? "square");
    this.subOsc = new Oscillator(sampleRate, "sine");
    this.filter = new LadderFilter(sampleRate);
    this.ampEnv = new AdsrEnvelope(sampleRate, patch.ampEnv ?? {});
    this.filterEnv = new AdsrEnvelope(sampleRate, patch.filterEnv ?? { attack: 0.005, decay: 0.2, sustain: 0.3, release: 0.2 });
    this.lfo = new Lfo(sampleRate, patch.lfoRate ?? 5, patch.lfoWaveform ?? "sine");
    this.patch = {
      osc1Level: patch.osc1Level ?? 0.7, osc2Level: patch.osc2Level ?? 0.4,
      subLevel: patch.subLevel ?? 0.3, osc2DetuneCents: patch.osc2DetuneCents ?? 7,
      osc2Octave: patch.osc2Octave ?? 0, cutoffHz: patch.cutoffHz ?? 2400,
      resonance: patch.resonance ?? 0.4, filterEnvAmount: patch.filterEnvAmount ?? 2.5,
      lfoToPitchCents: patch.lfoToPitchCents ?? 0, lfoToCutoffOctaves: patch.lfoToCutoffOctaves ?? 0.5,
      pulseWidth: patch.pulseWidth ?? 0.5, glideSec: patch.glideSec ?? 0,
      velocityToCutoff: patch.velocityToCutoff ?? 0.5,
    };
    this.note = null;
    this.velocity = 1;
    this.currentFreq = 440;
    this.targetFreq = 440;
  }
  noteOn(note, velocity = 0.9) {
    this.note = note;
    this.velocity = clamp(velocity, 0.01, 1);
    this.targetFreq = midiNoteToFrequency(note);
    if (this.patch.glideSec <= 0 || !this.ampEnv.isActive()) this.currentFreq = this.targetFreq;
    this.osc1.reset(0);
    this.osc2.reset(0.25);
    this.subOsc.reset(0);
    this.ampEnv.noteOn(this.velocity);
    this.filterEnv.noteOn(1);
  }
  noteOff() {
    this.ampEnv.noteOff();
    this.filterEnv.noteOff();
  }
  isActive() { return this.ampEnv.isActive(); }
  next() {
    if (!this.ampEnv.isActive()) return 0;
    if (this.patch.glideSec > 0) {
      const coeff = 1 - Math.exp(-1 / (this.patch.glideSec * this.sampleRate));
      this.currentFreq += coeff * (this.targetFreq - this.currentFreq);
    } else this.currentFreq = this.targetFreq;
    const lfoValue = this.lfo.next();
    const pitchCents = lfoValue * this.patch.lfoToPitchCents;
    const freq = this.currentFreq * Math.pow(2, pitchCents / 1200);
    this.osc1.setFrequency(freq);
    this.osc2.setFrequency(freq * Math.pow(2, this.patch.osc2Octave));
    this.osc2.pulseWidth = this.patch.pulseWidth;
    this.subOsc.setFrequency(freq / 2);
    const mixed = this.osc1.next() * this.patch.osc1Level
      + this.osc2.next(this.patch.osc2DetuneCents) * this.patch.osc2Level
      + this.subOsc.next() * this.patch.subLevel;
    const envLevel = this.filterEnv.next();
    const velocityScale = 1 + this.patch.velocityToCutoff * (this.velocity - 0.5);
    const cutoff = this.patch.cutoffHz * velocityScale
      * Math.pow(2, envLevel * this.patch.filterEnvAmount + lfoValue * this.patch.lfoToCutoffOctaves);
    this.filter.setParams(cutoff, this.patch.resonance);
    const filtered = this.filter.process(mixed);
    return filtered * this.ampEnv.next();
  }
  render(length) {
    const out = new Float32Array(length);
    for (let i = 0; i < length; i++) out[i] = this.next();
    return out;
  }
}
export class FmOperator {
  constructor(sampleRate, params = {}) {
    this.sampleRate = sampleRate;
    this.ratio = params.ratio ?? 1;
    this.detuneHz = params.detuneHz ?? 0;
    this.level = params.level ?? 1;
    this.feedback = clamp(params.feedback ?? 0, 0, 1);
    this.envelope = new AdsrEnvelope(sampleRate, params.envelope ?? { attack: 0.002, decay: 0.3, sustain: 0.4, release: 0.2 });
    this.phase = 0;
    this.prevOutput = 0;
    this.fixedFrequency = params.fixedFrequency ?? null;
  }
  noteOn(velocity = 1) {
    this.phase = 0;
    this.prevOutput = 0;
    this.envelope.noteOn(velocity);
  }
  noteOff() { this.envelope.noteOff(); }
  next(baseFrequency, modulation = 0) {
    const freq = this.fixedFrequency ?? baseFrequency * this.ratio + this.detuneHz;
    const feedbackPhase = this.feedback * this.prevOutput * 0.5;
    const value = Math.sin(2 * Math.PI * this.phase + modulation + feedbackPhase);
    this.phase = (this.phase + freq / this.sampleRate) % 1;
    const out = value * this.envelope.next() * this.level;
    this.prevOutput = out;
    return out;
  }
}
export const FM_ALGORITHMS = Object.freeze({
  stack: { carriers: [3], routes: [[0, 1], [1, 2], [2, 3]] },
  parallelMods: { carriers: [3], routes: [[0, 3], [1, 3], [2, 3]] },
  twoStacks: { carriers: [1, 3], routes: [[0, 1], [2, 3]] },
  allCarriers: { carriers: [0, 1, 2, 3], routes: [] },
  branched: { carriers: [2, 3], routes: [[0, 1], [1, 2], [0, 3]] },
});
export class FmVoice {
  constructor(sampleRate, patch = {}) {
    this.sampleRate = sampleRate;
    const defaults = [
      { ratio: 1, level: 0.8 }, { ratio: 2, level: 0.6 },
      { ratio: 3.01, level: 0.4 }, { ratio: 1, level: 0.9 },
    ];
    const opParams = patch.operators ?? defaults;
    this.operators = opParams.map((p) => new FmOperator(sampleRate, p));
    while (this.operators.length < 4) this.operators.push(new FmOperator(sampleRate, { level: 0 }));
    this.algorithm = patch.algorithm ?? "stack";
    if (!FM_ALGORITHMS[this.algorithm]) throw new Error("unknown FM algorithm " + this.algorithm);
    this.modulationIndex = patch.modulationIndex ?? 3;
    this.note = null;
    this.frequency = 440;
    this.velocity = 1;
  }
  noteOn(note, velocity = 0.9) {
    this.note = note;
    this.velocity = clamp(velocity, 0.01, 1);
    this.frequency = midiNoteToFrequency(note);
    for (const op of this.operators) op.noteOn(this.velocity);
  }
  noteOff() { for (const op of this.operators) op.noteOff(); }
  isActive() { return this.operators.some((op) => op.envelope.isActive()); }
  next() {
    if (!this.isActive()) return 0;
    const algo = FM_ALGORITHMS[this.algorithm];
    const modInputs = [0, 0, 0, 0];
    const outputs = [0, 0, 0, 0];
    const order = [0, 1, 2, 3];
    for (const index of order) {
      outputs[index] = this.operators[index].next(this.frequency, modInputs[index] * this.modulationIndex);
      for (const [from, to] of algo.routes) {
        if (from === index) modInputs[to] += outputs[index];
      }
    }
    let sum = 0;
    for (const carrier of algo.carriers) sum += outputs[carrier];
    return sum / Math.max(1, algo.carriers.length);
  }
  render(length) {
    const out = new Float32Array(length);
    for (let i = 0; i < length; i++) out[i] = this.next();
    return out;
  }
}
export function generateWavetable(frames, frameSize, kind = "harmonic") {
  if (!Number.isInteger(frames) || frames < 1) throw new RangeError("frames must be positive");
  if ((frameSize & (frameSize - 1)) !== 0) throw new RangeError("frameSize must be power of two");
  const table = [];
  for (let frame = 0; frame < frames; frame++) {
    const t = frames === 1 ? 0 : frame / (frames - 1);
    const data = new Float32Array(frameSize);
    for (let i = 0; i < frameSize; i++) {
      const phase = i / frameSize;
      let value = 0;
      if (kind === "harmonic") {
        const harmonics = 1 + Math.floor(t * 24);
        let norm = 0;
        for (let h = 1; h <= harmonics; h++) {
          value += Math.sin(2 * Math.PI * phase * h) / h;
          norm += 1 / h;
        }
        value /= norm;
      } else if (kind === "sawToSquare") {
        const saw = 2 * phase - 1;
        const square = phase < 0.5 ? 1 : -1;
        value = lerp(saw, square, t) * 0.8;
      } else if (kind === "pwm") {
        const width = lerp(0.5, 0.05, t);
        value = phase < width ? 1 - width : -width;
      } else if (kind === "vowel") {
        const formants = [[730, 1090, 2440], [530, 1840, 2480], [270, 2290, 3010]];
        const f = formants[Math.min(2, Math.floor(t * 3))];
        const base = 110;
        for (const formant of f) {
          const harmonic = Math.max(1, Math.round(formant / base));
          value += Math.sin(2 * Math.PI * phase * harmonic) / harmonic;
        }
        value *= 0.6;
      } else throw new Error("unknown wavetable kind " + kind);
      data[i] = value;
    }
    table.push(data);
  }
  return table;
}
export class WavetableOscillator {
  constructor(sampleRate, table) {
    if (!Array.isArray(table) || table.length === 0) throw new Error("table must be non-empty array");
    this.sampleRate = sampleRate;
    this.table = table;
    this.frameSize = table[0].length;
    this.frequency = 440;
    this.phase = 0;
    this.position = 0;
  }
  setFrequency(freq) { this.frequency = clamp(freq, 0.01, this.sampleRate * 0.49); }
  setPosition(position) { this.position = clamp(position, 0, 1); }
  sampleFrame(frameIndex, phasePos) {
    const frame = this.table[frameIndex];
    const index = Math.floor(phasePos) % this.frameSize;
    const nextIndex = (index + 1) % this.frameSize;
    const frac = phasePos - Math.floor(phasePos);
    return lerp(frame[index], frame[nextIndex], frac);
  }
  next() {
    const framePos = this.position * (this.table.length - 1);
    const frameA = Math.floor(framePos);
    const frameB = Math.min(this.table.length - 1, frameA + 1);
    const frameFrac = framePos - frameA;
    const phasePos = this.phase * this.frameSize;
    const valueA = this.sampleFrame(frameA, phasePos);
    const valueB = this.sampleFrame(frameB, phasePos);
    this.phase = (this.phase + this.frequency / this.sampleRate) % 1;
    return lerp(valueA, valueB, frameFrac);
  }
  render(length) {
    const out = new Float32Array(length);
    for (let i = 0; i < length; i++) out[i] = this.next();
    return out;
  }
}
export class WavetableVoice {
  constructor(sampleRate, patch = {}) {
    this.sampleRate = sampleRate;
    const table = patch.table ?? generateWavetable(patch.frames ?? 16, patch.frameSize ?? 1024, patch.kind ?? "harmonic");
    this.osc = new WavetableOscillator(sampleRate, table);
    this.ampEnv = new AdsrEnvelope(sampleRate, patch.ampEnv ?? {});
    this.filter = new Biquad(sampleRate);
    this.filter.design("lowpass", patch.cutoffHz ?? 6000, patch.resonanceQ ?? 0.8);
    this.lfo = new Lfo(sampleRate, patch.lfoRate ?? 0.5, "sine");
    this.patch = {
      position: patch.position ?? 0.3, positionEnvAmount: patch.positionEnvAmount ?? 0.4,
      lfoToPosition: patch.lfoToPosition ?? 0.2, unisonVoices: patch.unisonVoices ?? 1,
      unisonDetuneCents: patch.unisonDetuneCents ?? 12,
    };
    this.unison = [];
    for (let i = 0; i < this.patch.unisonVoices; i++) {
      const osc = new WavetableOscillator(sampleRate, table);
      osc.phase = i / Math.max(1, this.patch.unisonVoices);
      this.unison.push(osc);
    }
    this.note = null;
    this.frequency = 440;
  }
  noteOn(note, velocity = 0.9) {
    this.note = note;
    this.frequency = midiNoteToFrequency(note);
    this.ampEnv.noteOn(clamp(velocity, 0.01, 1));
  }
  noteOff() { this.ampEnv.noteOff(); }
  isActive() { return this.ampEnv.isActive(); }
  next() {
    if (!this.ampEnv.isActive()) return 0;
    const env = this.ampEnv.next();
    const lfoValue = this.lfo.next();
    const position = clamp(this.patch.position + env * this.patch.positionEnvAmount + lfoValue * this.patch.lfoToPosition, 0, 1);
    let sum = 0;
    const count = this.unison.length;
    for (let i = 0; i < count; i++) {
      const spread = count === 1 ? 0 : (i / (count - 1) - 0.5) * 2;
      const detune = spread * this.patch.unisonDetuneCents;
      this.unison[i].setFrequency(this.frequency * Math.pow(2, detune / 1200));
      this.unison[i].setPosition(position);
      sum += this.unison[i].next();
    }
    return this.filter.process(sum / count) * env;
  }
  render(length) {
    const out = new Float32Array(length);
    for (let i = 0; i < length; i++) out[i] = this.next();
    return out;
  }
}
export class PolySynth {
  constructor(sampleRate, voiceFactory, maxVoices = 16) {
    this.sampleRate = sampleRate;
    this.voiceFactory = voiceFactory;
    this.maxVoices = maxVoices;
    this.voices = [];
    this.voiceAge = 0;
    this.sustainPedal = false;
    this.heldNotes = new Set();
    this.masterGain = 0.8;
  }
  noteOn(note, velocity = 0.9) {
    this.heldNotes.add(note);
    let voice = this.voices.find((v) => v.note === note && v.isActive());
    if (!voice) {
      if (this.voices.length >= this.maxVoices) {
        voice = this.voices.reduce((oldest, v) => (v.age < oldest.age ? v : oldest), this.voices[0]);
      } else {
        voice = this.voiceFactory(this.sampleRate);
        this.voices.push(voice);
      }
    }
    voice.age = ++this.voiceAge;
    voice.noteOn(note, velocity);
    return voice;
  }
  noteOff(note) {
    this.heldNotes.delete(note);
    if (this.sustainPedal) return;
    for (const voice of this.voices) {
      if (voice.note === note && voice.isActive()) voice.noteOff();
    }
  }
  setSustainPedal(down) {
    this.sustainPedal = Boolean(down);
    if (!this.sustainPedal) {
      for (const voice of this.voices) {
        if (voice.note !== null && !this.heldNotes.has(voice.note) && voice.isActive()) voice.noteOff();
      }
    }
  }
  allNotesOff() {
    this.heldNotes.clear();
    for (const voice of this.voices) voice.noteOff();
  }
  activeVoiceCount() {
    return this.voices.filter((v) => v.isActive()).length;
  }
  next() {
    let sum = 0;
    for (const voice of this.voices) sum += voice.next();
    return sum * this.masterGain;
  }
  render(length) {
    const out = new Float32Array(length);
    for (let i = 0; i < length; i++) out[i] = this.next();
    return out;
  }
  renderNotes(notes, totalSamples, samplesPerTick) {
    const out = new Float32Array(totalSamples);
    const events = [];
    for (const note of notes) {
      events.push({ sample: Math.round(note.startTick * samplesPerTick), type: "on", note: note.note, velocity: (note.velocity ?? 96) / 127 });
      events.push({ sample: Math.round((note.endTick ?? note.startTick + 480) * samplesPerTick), type: "off", note: note.note });
    }
    events.sort((a, b) => a.sample - b.sample || (a.type === "off" ? -1 : 1));
    let eventIndex = 0;
    for (let i = 0; i < totalSamples; i++) {
      while (eventIndex < events.length && events[eventIndex].sample <= i) {
        const event = events[eventIndex++];
        if (event.type === "on") this.noteOn(event.note, event.velocity);
        else this.noteOff(event.note);
      }
      out[i] = this.next();
    }
    return out;
  }
}
export function createSubtractiveSynth(sampleRate, patch = {}, maxVoices = 16) {
  return new PolySynth(sampleRate, (sr) => new SubtractiveVoice(sr, patch), maxVoices);
}
export function createFmSynth(sampleRate, patch = {}, maxVoices = 16) {
  return new PolySynth(sampleRate, (sr) => new FmVoice(sr, patch), maxVoices);
}
export function createWavetableSynth(sampleRate, patch = {}, maxVoices = 16) {
  const sharedTable = patch.table ?? generateWavetable(patch.frames ?? 16, patch.frameSize ?? 1024, patch.kind ?? "harmonic");
  return new PolySynth(sampleRate, (sr) => new WavetableVoice(sr, { ...patch, table: sharedTable }), maxVoices);
}
export class KarplusStrong {
  constructor(sampleRate, damping = 0.996) {
    this.sampleRate = sampleRate;
    this.damping = clamp(damping, 0.9, 0.9999);
    this.buffer = new Float32Array(0);
    this.index = 0;
    this.note = null;
    this.active = false;
  }
  noteOn(note, velocity = 0.9) {
    const freq = midiNoteToFrequency(note);
    const period = Math.max(2, Math.round(this.sampleRate / freq));
    this.buffer = new Float32Array(period);
    const rng = makeRng(note * 7919 + 13);
    for (let i = 0; i < period; i++) this.buffer[i] = (rng() * 2 - 1) * velocity;
    this.index = 0;
    this.note = note;
    this.active = true;
  }
  noteOff() { this.damping = Math.min(this.damping, 0.98); }
  isActive() {
    if (!this.active) return false;
    let peak = 0;
    for (const v of this.buffer) peak = Math.max(peak, Math.abs(v));
    return peak > 0.0005;
  }
  next() {
    if (this.buffer.length === 0) return 0;
    const current = this.buffer[this.index];
    const nextIndex = (this.index + 1) % this.buffer.length;
    this.buffer[this.index] = this.damping * 0.5 * (current + this.buffer[nextIndex]);
    this.index = nextIndex;
    return current;
  }
  render(length) {
    const out = new Float32Array(length);
    for (let i = 0; i < length; i++) out[i] = this.next();
    return out;
  }
}
export class DrumSynth {
  constructor(sampleRate) {
    this.sampleRate = sampleRate;
    this.rng = makeRng(4242);
  }
  kick(lengthSec = 0.4, startFreq = 150, endFreq = 45) {
    const length = Math.round(lengthSec * this.sampleRate);
    const out = new Float32Array(length);
    let phase = 0;
    for (let i = 0; i < length; i++) {
      const t = i / this.sampleRate;
      const freq = endFreq + (startFreq - endFreq) * Math.exp(-t * 30);
      phase += (2 * Math.PI * freq) / this.sampleRate;
      const amp = Math.exp(-t * 8);
      const click = i < 40 ? (this.rng() * 2 - 1) * (1 - i / 40) * 0.3 : 0;
      out[i] = Math.sin(phase) * amp + click;
    }
    return out;
  }
  snare(lengthSec = 0.25) {
    const length = Math.round(lengthSec * this.sampleRate);
    const out = new Float32Array(length);
    const band = new Biquad(this.sampleRate);
    band.design("bandpass", 1800, 0.7);
    let phase = 0;
    for (let i = 0; i < length; i++) {
      const t = i / this.sampleRate;
      phase += (2 * Math.PI * 190) / this.sampleRate;
      const body = Math.sin(phase) * Math.exp(-t * 25) * 0.6;
      const noise = band.process(this.rng() * 2 - 1) * Math.exp(-t * 18) * 0.9;
      out[i] = body + noise;
    }
    return out;
  }
  hihat(lengthSec = 0.08, open = false) {
    const dur = open ? Math.max(lengthSec, 0.35) : lengthSec;
    const length = Math.round(dur * this.sampleRate);
    const out = new Float32Array(length);
    const high = new Biquad(this.sampleRate);
    high.design("highpass", 8000, 0.7);
    const partials = [263, 400, 421, 474, 587, 845];
    const phases = partials.map(() => 0);
    for (let i = 0; i < length; i++) {
      const t = i / this.sampleRate;
      let metallic = 0;
      partials.forEach((ratio, idx) => {
        phases[idx] += (2 * Math.PI * 40 * ratio) / this.sampleRate;
        metallic += Math.sign(Math.sin(phases[idx])) / partials.length;
      });
      const decay = open ? 9 : 55;
      out[i] = high.process(metallic) * Math.exp(-t * decay) * 0.7;
    }
    return out;
  }
  clap(lengthSec = 0.3) {
    const length = Math.round(lengthSec * this.sampleRate);
    const out = new Float32Array(length);
    const band = new Biquad(this.sampleRate);
    band.design("bandpass", 1200, 1.5);
    const bursts = [0, 0.012, 0.024, 0.04];
    for (let i = 0; i < length; i++) {
      const t = i / this.sampleRate;
      let env = 0;
      for (const burst of bursts) {
        if (t >= burst) env = Math.max(env, Math.exp(-(t - burst) * 90));
      }
      env = Math.max(env, t > 0.04 ? Math.exp(-(t - 0.04) * 14) * 0.7 : 0);
      out[i] = band.process(this.rng() * 2 - 1) * env;
    }
    return out;
  }
}
