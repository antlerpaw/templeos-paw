import {
  Module,
  TAU,
  clamp,
  clamp01,
  makePort,
  midiToFreq,
  midiToVoct,
  wrapPhase,
} from "./core.mjs";
import { bandlimitedWaveform } from "./oscillators.mjs";
export function velocityCurve(velocity, curve = "linear") {
  const v = clamp01(velocity / 127);
  if (curve === "exp") return v * v;
  if (curve === "sqrt") return Math.sqrt(v);
  if (curve === "log") return Math.log1p(v * 9) / Math.log(10);
  return v;
}
export function ccToValue(ccValue, min, max, curve = "linear") {
  const t = clamp01(ccValue / 127);
  let shaped = t;
  if (curve === "exp") shaped = t * t;
  if (curve === "log") shaped = Math.sqrt(t);
  if (curve === "sine") shaped = 0.5 - 0.5 * Math.cos(Math.PI * t);
  return min + (max - min) * shaped;
}
export function parseMidiMessage(bytes) {
  if (!bytes || bytes.length < 1) throw new RangeError("empty midi message");
  const status = bytes[0] & 0xf0;
  const channel = bytes[0] & 0x0f;
  if (status === 0x90) {
    return { type: bytes[2] === 0 ? "noteOff" : "noteOn", channel, note: bytes[1], velocity: bytes[2] };
  }
  if (status === 0x80) return { type: "noteOff", channel, note: bytes[1], velocity: bytes[2] ?? 0 };
  if (status === 0xb0) return { type: "controlChange", channel, controller: bytes[1], value: bytes[2] };
  if (status === 0xe0) {
    const value = ((bytes[2] << 7) | bytes[1]) - 8192;
    return { type: "pitchBend", channel, value, normalized: value / 8192 };
  }
  if (status === 0xc0) return { type: "programChange", channel, program: bytes[1] };
  if (status === 0xd0) return { type: "channelPressure", channel, value: bytes[1] };
  return { type: "unknown", channel, status, data: [...bytes] };
}
export class MidiCcMap {
  constructor() {
    this.mappings = new Map();
  }
  map(controller, target, options = {}) {
    this.mappings.set(controller, {
      controller,
      moduleId: target.moduleId,
      param: target.param,
      min: options.min ?? 0,
      max: options.max ?? 1,
      curve: options.curve ?? "linear",
    });
    return this;
  }
  unmap(controller) {
    return this.mappings.delete(controller);
  }
  has(controller) {
    return this.mappings.has(controller);
  }
  apply(controller, value, graph) {
    const mapping = this.mappings.get(controller);
    if (!mapping) return null;
    const mapped = ccToValue(value, mapping.min, mapping.max, mapping.curve);
    if (graph) graph.getModule(mapping.moduleId).setParam(mapping.param, mapped);
    return { ...mapping, value: mapped };
  }
  applyMessage(message, graph) {
    if (message.type !== "controlChange") return null;
    return this.apply(message.controller, message.value, graph);
  }
  serialize() {
    return [...this.mappings.values()].map((m) => ({ ...m }));
  }
  static deserialize(data) {
    const map = new MidiCcMap();
    for (const entry of data ?? []) {
      map.map(entry.controller, { moduleId: entry.moduleId, param: entry.param }, entry);
    }
    return map;
  }
  defaultSynthMap(filterId = "filter", envId = "env", lfoId = "lfo") {
    this.map(74, { moduleId: filterId, param: "cutoff" }, { min: 80, max: 12000, curve: "exp" });
    this.map(71, { moduleId: filterId, param: "resonance" }, { min: 0, max: 0.95 });
    this.map(73, { moduleId: envId, param: "attack" }, { min: 0.001, max: 2, curve: "exp" });
    this.map(75, { moduleId: envId, param: "decay" }, { min: 0.01, max: 4, curve: "exp" });
    this.map(72, { moduleId: envId, param: "release" }, { min: 0.01, max: 6, curve: "exp" });
    this.map(1, { moduleId: lfoId, param: "depth" }, { min: 0, max: 1 });
    this.map(76, { moduleId: lfoId, param: "rate" }, { min: 0.05, max: 20, curve: "exp" });
    return this;
  }
}
export class MidiRouter extends Module {
  constructor(id = "midi", params = {}) {
    super(
      id,
      "midiRouter",
      {
        priority: "last",
        glide: 0,
        bendRange: 2,
        velocityCurve: "linear",
        transpose: 0,
        heldNotes: [],
        ccValues: {},
        ...params,
      },
      [],
      [
        makePort("voct", "cv"),
        makePort("gate", "gate"),
        makePort("velocity", "cv"),
        makePort("pitchBend", "cv"),
        makePort("modWheel", "cv"),
        makePort("aftertouch", "cv"),
        makePort("noteOut", "cv"),
      ],
    );
    this.notes = [];
    this.currentVoct = 0;
    this.targetVoct = 0;
    this.velocity = 0;
    this.pitchBend = 0;
    this.modWheel = 0;
    this.aftertouch = 0;
    this.sustainPedal = false;
    this.pendingRelease = new Set();
    for (const note of this.params.heldNotes ?? []) this.noteOn(note, 100);
  }
  reset() {
    this.currentVoct = this.targetVoct;
  }
  activeNote() {
    if (!this.notes.length) return null;
    if (this.params.priority === "low") return Math.min(...this.notes.map((n) => n.note));
    if (this.params.priority === "high") return Math.max(...this.notes.map((n) => n.note));
    return this.notes[this.notes.length - 1].note;
  }
  noteOn(note, velocity = 100) {
    this.notes = this.notes.filter((n) => n.note !== note);
    this.notes.push({ note, velocity });
    this.pendingRelease.delete(note);
    const active = this.activeNote();
    this.targetVoct = midiToVoct(active + this.params.transpose);
    if (!this.params.glide) this.currentVoct = this.targetVoct;
    this.velocity = velocityCurve(velocity, this.params.velocityCurve);
    this.params.heldNotes = this.notes.map((n) => n.note);
    return this;
  }
  noteOff(note) {
    if (this.sustainPedal) {
      this.pendingRelease.add(note);
      return this;
    }
    this.notes = this.notes.filter((n) => n.note !== note);
    const active = this.activeNote();
    if (active !== null) {
      this.targetVoct = midiToVoct(active + this.params.transpose);
      if (!this.params.glide) this.currentVoct = this.targetVoct;
    }
    this.params.heldNotes = this.notes.map((n) => n.note);
    return this;
  }
  setSustainPedal(down) {
    this.sustainPedal = Boolean(down);
    if (!down) {
      for (const note of this.pendingRelease) {
        this.notes = this.notes.filter((n) => n.note !== note);
      }
      this.pendingRelease.clear();
      this.params.heldNotes = this.notes.map((n) => n.note);
    }
    return this;
  }
  controlChange(controller, value) {
    this.params.ccValues[String(controller)] = value;
    if (controller === 1) this.modWheel = value / 127;
    if (controller === 64) this.setSustainPedal(value >= 64);
    if (controller === 123) {
      this.notes = [];
      this.params.heldNotes = [];
    }
    return this;
  }
  setPitchBend(normalized) {
    this.pitchBend = clamp(normalized, -1, 1);
    return this;
  }
  handleMessage(message) {
    if (message.type === "noteOn") this.noteOn(message.note, message.velocity);
    else if (message.type === "noteOff") this.noteOff(message.note);
    else if (message.type === "controlChange") this.controlChange(message.controller, message.value);
    else if (message.type === "pitchBend") this.setPitchBend(message.normalized);
    else if (message.type === "channelPressure") this.aftertouch = message.value / 127;
    return this;
  }
  process(inputs, outputs, ctx) {
    const gate = this.notes.length > 0 ? 1 : 0;
    const glideCoeff = this.params.glide > 0 ? 1 - Math.exp(-1 / (this.params.glide * ctx.sampleRate)) : 1;
    for (let i = 0; i < ctx.blockSize; i++) {
      this.currentVoct += glideCoeff * (this.targetVoct - this.currentVoct);
      const bendVoct = (this.pitchBend * this.params.bendRange) / 12;
      outputs.voct[i] = this.currentVoct + bendVoct;
      outputs.gate[i] = gate;
      outputs.velocity[i] = this.velocity;
      outputs.pitchBend[i] = this.pitchBend;
      outputs.modWheel[i] = this.modWheel;
      outputs.aftertouch[i] = this.aftertouch;
      outputs.noteOut[i] = this.activeNote() ?? 60;
    }
  }
}
export class VoiceAllocator {
  constructor(maxVoices = 8, stealMode = "oldest") {
    this.maxVoices = Math.max(1, Math.round(maxVoices));
    this.stealMode = stealMode;
    this.voices = [];
    this.counter = 0;
    for (let i = 0; i < this.maxVoices; i++) {
      this.voices.push({ index: i, note: null, velocity: 0, active: false, startedAt: 0, level: 0 });
    }
  }
  allocate(note, velocity = 100) {
    const existing = this.voices.find((v) => v.active && v.note === note);
    if (existing) {
      existing.velocity = velocity;
      existing.startedAt = ++this.counter;
      return existing;
    }
    let voice = this.voices.find((v) => !v.active);
    if (!voice) voice = this.chooseStealVictim();
    voice.note = note;
    voice.velocity = velocity;
    voice.active = true;
    voice.startedAt = ++this.counter;
    voice.level = velocity / 127;
    return voice;
  }
  chooseStealVictim() {
    if (this.stealMode === "quietest") {
      return this.voices.reduce((a, b) => (a.level <= b.level ? a : b));
    }
    if (this.stealMode === "lowest") {
      return this.voices.reduce((a, b) => ((a.note ?? 999) <= (b.note ?? 999) ? a : b));
    }
    if (this.stealMode === "highest") {
      return this.voices.reduce((a, b) => ((a.note ?? -1) >= (b.note ?? -1) ? a : b));
    }
    return this.voices.reduce((a, b) => (a.startedAt <= b.startedAt ? a : b));
  }
  release(note) {
    const voice = this.voices.find((v) => v.active && v.note === note);
    if (voice) {
      voice.active = false;
      voice.level = 0;
    }
    return voice ?? null;
  }
  releaseAll() {
    for (const voice of this.voices) {
      voice.active = false;
      voice.level = 0;
    }
  }
  activeNotes() {
    return this.voices.filter((v) => v.active).map((v) => v.note);
  }
  activeCount() {
    return this.voices.filter((v) => v.active).length;
  }
  setLevel(index, level) {
    if (this.voices[index]) this.voices[index].level = level;
  }
}
export function unisonDetuneCents(voices, spreadCents) {
  if (voices <= 1) return [0];
  const result = [];
  for (let i = 0; i < voices; i++) {
    const t = i / (voices - 1);
    result.push((t * 2 - 1) * spreadCents);
  }
  return result;
}
export function unisonPans(voices, width = 0.8) {
  if (voices <= 1) return [0];
  const result = [];
  for (let i = 0; i < voices; i++) {
    result.push(((i / (voices - 1)) * 2 - 1) * width);
  }
  return result;
}
class PolyVoice {
  constructor(index) {
    this.index = index;
    this.note = null;
    this.velocity = 0;
    this.active = false;
    this.releasing = false;
    this.phase = Math.random() * 0;
    this.phases = [0, 0.13, 0.29, 0.47, 0.61, 0.79, 0.91];
    this.filterState = [0, 0, 0, 0];
    this.envStage = "idle";
    this.envValue = 0;
    this.envSamples = 0;
    this.startValue = 0;
    this.age = 0;
  }
  noteOn(note, velocity) {
    this.note = note;
    this.velocity = velocity;
    this.active = true;
    this.releasing = false;
    this.envStage = "attack";
    this.envSamples = 0;
    this.startValue = this.envValue;
    this.age = 0;
  }
  noteOff() {
    if (this.active) {
      this.releasing = true;
      this.envStage = "release";
      this.envSamples = 0;
      this.startValue = this.envValue;
    }
  }
  envelopeStep(params, sampleRate) {
    const length = (seconds) => Math.max(1, Math.round(seconds * sampleRate));
    this.envSamples += 1;
    this.age += 1;
    if (this.envStage === "attack") {
      const t = clamp01(this.envSamples / length(params.attack));
      this.envValue = this.startValue + (1 - this.startValue) * t;
      if (t >= 1) {
        this.envStage = "decay";
        this.envSamples = 0;
      }
    } else if (this.envStage === "decay") {
      const t = clamp01(this.envSamples / length(params.decay));
      this.envValue = 1 + (clamp01(params.sustain) - 1) * t;
      if (t >= 1) this.envStage = "sustain";
    } else if (this.envStage === "sustain") {
      this.envValue = clamp01(params.sustain);
    } else if (this.envStage === "release") {
      const t = clamp01(this.envSamples / length(params.release));
      this.envValue = this.startValue * (1 - t);
      if (t >= 1) {
        this.envValue = 0;
        this.active = false;
        this.envStage = "idle";
      }
    } else {
      this.envValue = 0;
    }
    return this.envValue;
  }
}
export class PolySynth extends Module {
  constructor(id = "poly", params = {}) {
    super(
      id,
      "polySynth",
      {
        voices: 8,
        waveform: "saw",
        cutoff: 2500,
        resonance: 0.25,
        attack: 0.01,
        decay: 0.25,
        sustain: 0.7,
        release: 0.4,
        unison: 1,
        unisonSpread: 12,
        detuneCents: 0,
        pulseWidth: 0.5,
        gain: 0.5,
        stealMode: "oldest",
        heldNotes: [],
        ...params,
      },
      [makePort("cutoffCv", "cv", 0), makePort("pitchCv", "cv", 0)],
      [makePort("out", "audio"), makePort("outL", "audio"), makePort("outR", "audio")],
    );
    this.allocator = new VoiceAllocator(this.params.voices, this.params.stealMode);
    this.voiceObjects = [];
    for (let i = 0; i < this.params.voices; i++) this.voiceObjects.push(new PolyVoice(i));
    for (const note of this.params.heldNotes ?? []) this.noteOn(note, 100);
  }
  reset() {
    for (const voice of this.voiceObjects) {
      voice.active = false;
      voice.envValue = 0;
      voice.envStage = "idle";
      voice.filterState = [0, 0, 0, 0];
    }
    this.allocator.releaseAll();
    for (const note of this.params.heldNotes ?? []) this.noteOn(note, 100);
  }
  noteOn(note, velocity = 100) {
    const allocation = this.allocator.allocate(note, velocity);
    this.voiceObjects[allocation.index].noteOn(note, velocityCurve(velocity));
    if (!this.params.heldNotes.includes(note)) this.params.heldNotes.push(note);
    return allocation;
  }
  noteOff(note) {
    this.allocator.release(note);
    for (const voice of this.voiceObjects) {
      if (voice.active && voice.note === note) voice.noteOff();
    }
    this.params.heldNotes = this.params.heldNotes.filter((n) => n !== note);
    return this;
  }
  allNotesOff() {
    for (const voice of this.voiceObjects) voice.noteOff();
    this.allocator.releaseAll();
    this.params.heldNotes = [];
    return this;
  }
  activeNotes() {
    return this.voiceObjects.filter((v) => v.active).map((v) => v.note);
  }
  process(inputs, outputs, ctx) {
    const unison = clamp(Math.round(this.params.unison), 1, 7);
    const detunes = unisonDetuneCents(unison, this.params.unisonSpread);
    const pans = unisonPans(unison, 0.7);
    for (let i = 0; i < ctx.blockSize; i++) {
      let left = 0;
      let right = 0;
      let activeCount = 0;
      for (const voice of this.voiceObjects) {
        if (!voice.active) continue;
        activeCount += 1;
        const env = voice.envelopeStep(this.params, ctx.sampleRate);
        this.allocator.setLevel(voice.index, env * voice.velocity);
        const baseFreq = midiToFreq(voice.note) * Math.pow(2, inputs.pitchCv[i]);
        let voiceSample = 0;
        let voiceLeft = 0;
        let voiceRight = 0;
        for (let u = 0; u < unison; u++) {
          const freq = baseFreq * Math.pow(2, (detunes[u] + this.params.detuneCents) / 1200);
          const inc = clamp(freq, 1, 20000) / ctx.sampleRate;
          const sample = bandlimitedWaveform(
            this.params.waveform,
            voice.phases[u],
            inc,
            this.params.pulseWidth,
          );
          voice.phases[u] = wrapPhase(voice.phases[u] + inc);
          voiceSample += sample / unison;
          const angle = ((pans[u] + 1) * Math.PI) / 4;
          voiceLeft += (sample / unison) * Math.cos(angle);
          voiceRight += (sample / unison) * Math.sin(angle);
        }
        const cutoff = clamp(this.params.cutoff * Math.pow(2, inputs.cutoffCv[i] + env * 0.5), 30, 16000);
        const g = 1 - Math.exp((-TAU * cutoff) / ctx.sampleRate);
        const feedback = clamp(this.params.resonance, 0, 0.95) * 3.2;
        let x = Math.tanh(voiceSample - feedback * voice.filterState[3]);
        for (let s = 0; s < 4; s++) {
          const input = s === 0 ? x : voice.filterState[s - 1];
          voice.filterState[s] += g * (Math.tanh(input) - voice.filterState[s]);
        }
        const filtered = voice.filterState[3];
        const ratio = voiceSample !== 0 ? filtered / Math.max(0.2, Math.abs(voiceSample)) : 1;
        const amp = env * voice.velocity * this.params.gain;
        left += clamp(voiceLeft * ratio, -1, 1) * amp * 1.4;
        right += clamp(voiceRight * ratio, -1, 1) * amp * 1.4;
      }
      const normalization = 1 / Math.sqrt(Math.max(1, activeCount));
      outputs.outL[i] = left * normalization;
      outputs.outR[i] = right * normalization;
      outputs.out[i] = (left + right) * 0.5 * normalization;
    }
  }
}
export class MonoSynthVoice extends Module {
  constructor(id = "monoVoice", params = {}) {
    super(
      id,
      "monoSynthVoice",
      {
        waveform: "saw",
        cutoff: 1800,
        resonance: 0.4,
        envAmount: 2,
        attack: 0.005,
        decay: 0.2,
        sustain: 0.5,
        release: 0.25,
        gain: 0.7,
        ...params,
      },
      [makePort("voct", "cv", 0), makePort("gate", "gate", 0), makePort("velocity", "cv", 1)],
      [makePort("out", "audio"), makePort("envOut", "cv")],
    );
    this.phase = 0;
    this.filterState = [0, 0, 0, 0];
    this.envStage = "idle";
    this.envValue = 0;
    this.envSamples = 0;
    this.prevGate = 0;
    this.startValue = 0;
  }
  reset() {
    this.phase = 0;
    this.filterState = [0, 0, 0, 0];
    this.envStage = "idle";
    this.envValue = 0;
    this.prevGate = 0;
  }
  process(inputs, outputs, ctx) {
    for (let i = 0; i < ctx.blockSize; i++) {
      const gate = inputs.gate[i];
      if (this.prevGate < 0.5 && gate >= 0.5) {
        this.envStage = "attack";
        this.envSamples = 0;
        this.startValue = this.envValue;
      }
      if (this.prevGate >= 0.5 && gate < 0.5 && this.envStage !== "idle") {
        this.envStage = "release";
        this.envSamples = 0;
        this.startValue = this.envValue;
      }
      this.prevGate = gate;
      this.envSamples += 1;
      const len = (s) => Math.max(1, Math.round(s * ctx.sampleRate));
      if (this.envStage === "attack") {
        const t = clamp01(this.envSamples / len(this.params.attack));
        this.envValue = this.startValue + (1 - this.startValue) * t;
        if (t >= 1) {
          this.envStage = "decay";
          this.envSamples = 0;
        }
      } else if (this.envStage === "decay") {
        const t = clamp01(this.envSamples / len(this.params.decay));
        this.envValue = 1 + (this.params.sustain - 1) * t;
        if (t >= 1) this.envStage = "sustain";
      } else if (this.envStage === "sustain") {
        this.envValue = this.params.sustain;
      } else if (this.envStage === "release") {
        const t = clamp01(this.envSamples / len(this.params.release));
        this.envValue = this.startValue * (1 - t);
        if (t >= 1) this.envStage = "idle";
      } else {
        this.envValue = 0;
      }
      const freq = midiToFreq(60 + inputs.voct[i] * 12);
      const inc = freq / ctx.sampleRate;
      const osc = bandlimitedWaveform(this.params.waveform, this.phase, inc);
      this.phase = wrapPhase(this.phase + inc);
      const cutoff = clamp(this.params.cutoff * Math.pow(2, this.envValue * this.params.envAmount), 30, 16000);
      const g = 1 - Math.exp((-TAU * cutoff) / ctx.sampleRate);
      const feedback = clamp(this.params.resonance, 0, 0.95) * 3.5;
      let x = Math.tanh(osc - feedback * this.filterState[3]);
      for (let s = 0; s < 4; s++) {
        const input = s === 0 ? x : this.filterState[s - 1];
        this.filterState[s] += g * (Math.tanh(input) - this.filterState[s]);
      }
      outputs.out[i] = this.filterState[3] * this.envValue * clamp(inputs.velocity[i], 0, 1.5) * this.params.gain * 1.6;
      outputs.envOut[i] = this.envValue;
    }
  }
}
