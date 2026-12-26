import { clamp, clamp01, midiToFreq } from "./core.mjs";
import { Voice } from "./voice.mjs";
import { EffectsChain } from "./effects.mjs";
import { defaultPatch, getPreset, validatePatch } from "./presets.mjs";
import { mergeParams } from "./core.mjs";
export class VoiceAllocator {
  constructor(maxVoices = 16, strategy = "oldest") {
    this.maxVoices = maxVoices;
    this.strategy = strategy;
    this.voices = [];
  }
  activeVoices() { return this.voices.filter((v) => v.isActive()); }
  findByNote(note, channel = 0) {
    return this.voices.find((v) => v.isActive() && v.note === note && v.channel === channel && !v.isReleasing());
  }
  allocate(note, channel = 0) {
    const existing = this.findByNote(note, channel);
    if (existing) return { voice: existing, stolen: false, retrigger: true };
    const free = this.voices.find((v) => !v.isActive());
    if (free) return { voice: free, stolen: false, retrigger: false };
    const releasing = this.voices.filter((v) => v.isReleasing());
    const pool = releasing.length ? releasing : this.voices;
    let victim = pool[0];
    for (const voice of pool) {
      if (this.strategy === "oldest" && voice.ageSamples > victim.ageSamples) victim = voice;
      else if (this.strategy === "quietest" && voice.lastLevel < victim.lastLevel) victim = voice;
      else if (this.strategy === "lowest" && voice.note < victim.note) victim = voice;
      else if (this.strategy === "highest" && voice.note > victim.note) victim = voice;
      else if (this.strategy === "youngest" && voice.ageSamples < victim.ageSamples) victim = voice;
    }
    return { voice: victim, stolen: true, retrigger: false };
  }
}
export class PolySynth {
  constructor(sampleRate = 44100, options = {}) {
    this.sampleRate = sampleRate;
    this.maxVoices = options.maxVoices ?? 16;
    this.patch = options.patch ?? defaultPatch();
    const errors = validatePatch(this.patch);
    if (errors.length) throw new RangeError("invalid patch: " + errors.join("; "));
    this.allocator = new VoiceAllocator(this.maxVoices, options.stealStrategy ?? "oldest");
    for (let i = 0; i < this.maxVoices; i++) {
      this.allocator.voices.push(new Voice(sampleRate, this.patch, i));
    }
    this.effects = new EffectsChain(sampleRate, this.patch.effects ?? {});
    this.masterGain = options.masterGain ?? 0.9;
    this.pitchBendRange = options.pitchBendRange ?? 2;
    this.sustainPedal = false;
    this.monoMode = options.monoMode ?? false;
    this.lastNoteFreq = null;
    this.heldNotes = [];
    this.sampleCounter = 0;
    this.ccValues = new Map();
  }
  loadPreset(name) {
    this.patch = getPreset(name);
    this.applyPatchToVoices();
    this.effects = new EffectsChain(this.sampleRate, this.patch.effects ?? {});
    return this.patch;
  }
  setPatch(patch) {
    const errors = validatePatch(patch);
    if (errors.length) throw new RangeError("invalid patch: " + errors.join("; "));
    this.patch = patch;
    this.applyPatchToVoices();
    this.effects = new EffectsChain(this.sampleRate, patch.effects ?? {});
  }
  updatePatch(partial) {
    this.patch = mergeParams(this.patch, partial);
    this.applyPatchToVoices();
  }
  applyPatchToVoices() {
    for (const voice of this.allocator.voices) voice.setPatch(this.patch);
  }
  noteOn(note, velocity = 100, channel = 0) {
    if (velocity === 0) { this.noteOff(note, channel); return null; }
    const clampedNote = clamp(Math.round(note), 0, 127);
    if (!this.heldNotes.includes(clampedNote)) this.heldNotes.push(clampedNote);
    let glideFrom = null;
    if ((this.patch.glide > 0 || this.monoMode) && this.lastNoteFreq) glideFrom = this.lastNoteFreq;
    if (this.monoMode) {
      const active = this.allocator.activeVoices();
      for (const voice of active) {
        if (voice.note !== clampedNote) voice.kill(true);
      }
    }
    const { voice, stolen } = this.allocator.allocate(clampedNote, channel);
    if (stolen) voice.kill(false);
    voice.sustainPedalHeld = false;
    voice.noteOn(clampedNote, clamp(Math.round(velocity), 1, 127), channel, glideFrom);
    voice.sustainPedalHeld = this.sustainPedal;
    this.lastNoteFreq = midiToFreq(clampedNote);
    return voice;
  }
  noteOff(note, channel = 0) {
    const clampedNote = clamp(Math.round(note), 0, 127);
    this.heldNotes = this.heldNotes.filter((n) => n !== clampedNote);
    for (const voice of this.allocator.voices) {
      if (voice.isActive() && voice.note === clampedNote && voice.channel === channel) {
        if (this.sustainPedal) {
          voice.sustainPedalHeld = true;
          voice.pendingNoteOff = true;
        } else {
          voice.noteOff();
        }
      }
    }
    if (this.monoMode && this.heldNotes.length) {
      const fallback = this.heldNotes[this.heldNotes.length - 1];
      if (!this.allocator.findByNote(fallback, channel)) this.noteOn(fallback, 90, channel);
    }
  }
  allNotesOff() {
    this.heldNotes = [];
    for (const voice of this.allocator.voices) if (voice.isActive()) voice.noteOff();
  }
  allSoundOff() {
    this.heldNotes = [];
    for (const voice of this.allocator.voices) voice.kill(false);
    this.effects.reset();
  }
  setSustainPedal(down) {
    this.sustainPedal = Boolean(down);
    if (!this.sustainPedal) {
      for (const voice of this.allocator.voices) voice.releaseSustainPedal();
    } else {
      for (const voice of this.allocator.voices) {
        if (voice.isActive()) voice.sustainPedalHeld = true;
      }
    }
  }
  setPitchBend(value) {
    const normalized = clamp(value, -1, 1);
    const semis = normalized * this.pitchBendRange;
    for (const voice of this.allocator.voices) voice.pitchBendSemitones = semis;
    return semis;
  }
  setModWheel(value) {
    const normalized = clamp01(value);
    for (const voice of this.allocator.voices) voice.modWheel = normalized;
  }
  setAftertouch(value, note = null) {
    const normalized = clamp01(value);
    for (const voice of this.allocator.voices) {
      if (note === null || voice.note === note) voice.aftertouch = normalized;
    }
  }
  handleControlChange(controller, value) {
    this.ccValues.set(controller, value);
    const normalized = clamp01(value / 127);
    if (controller === 1) this.setModWheel(normalized);
    else if (controller === 64) this.setSustainPedal(value >= 64);
    else if (controller === 7) this.masterGain = normalized * 1.2;
    else if (controller === 10) {
      for (const voice of this.allocator.voices) voice.pan = normalized * 2 - 1;
    } else if (controller === 74) {
      this.patch.filter.cutoff = 80 * Math.pow(2, normalized * 7.5);
      this.applyPatchToVoices();
    } else if (controller === 71) {
      this.patch.filter.resonance = normalized;
      this.applyPatchToVoices();
    } else if (controller === 91) {
      this.effects.reverb.mix = normalized * 0.8;
      this.effects.setEnabled("reverb", normalized > 0.02);
    } else if (controller === 93) {
      this.effects.chorus.mix = normalized * 0.8;
      this.effects.setEnabled("chorus", normalized > 0.02);
    } else if (controller === 120) this.allSoundOff();
    else if (controller === 123) this.allNotesOff();
    else if (controller === 121) {
      this.setPitchBend(0);
      this.setModWheel(0);
      this.setSustainPedal(false);
    }
    return normalized;
  }
  handleMidiBytes(bytes) {
    if (!bytes || bytes.length < 1) return null;
    const status = bytes[0] & 0xf0;
    const channel = bytes[0] & 0x0f;
    if (status === 0x90 && bytes.length >= 3) {
      if (bytes[2] === 0) { this.noteOff(bytes[1], channel); return { type: "noteOff", note: bytes[1], channel }; }
      this.noteOn(bytes[1], bytes[2], channel);
      return { type: "noteOn", note: bytes[1], velocity: bytes[2], channel };
    }
    if (status === 0x80 && bytes.length >= 3) {
      this.noteOff(bytes[1], channel);
      return { type: "noteOff", note: bytes[1], channel };
    }
    if (status === 0xb0 && bytes.length >= 3) {
      this.handleControlChange(bytes[1], bytes[2]);
      return { type: "controlChange", controller: bytes[1], value: bytes[2], channel };
    }
    if (status === 0xe0 && bytes.length >= 3) {
      const raw = (bytes[2] << 7) | bytes[1];
      const normalized = (raw - 8192) / 8192;
      this.setPitchBend(normalized);
      return { type: "pitchBend", value: normalized, channel };
    }
    if (status === 0xd0 && bytes.length >= 2) {
      this.setAftertouch(bytes[1] / 127);
      return { type: "channelAftertouch", value: bytes[1] / 127, channel };
    }
    if (status === 0xa0 && bytes.length >= 3) {
      this.setAftertouch(bytes[2] / 127, bytes[1]);
      return { type: "polyAftertouch", note: bytes[1], value: bytes[2] / 127, channel };
    }
    if (status === 0xc0 && bytes.length >= 2) {
      return { type: "programChange", program: bytes[1], channel };
    }
    return { type: "unknown", status, channel };
  }
  activeVoiceCount() { return this.allocator.activeVoices().length; }
  process() {
    let left = 0;
    let right = 0;
    for (const voice of this.allocator.voices) {
      if (!voice.isActive()) continue;
      const frame = voice.process();
      left += frame.left;
      right += frame.right;
    }
    const scale = this.masterGain / Math.sqrt(Math.max(1, this.maxVoices / 4));
    const frame = this.effects.process(left * scale, right * scale);
    this.sampleCounter++;
    return frame;
  }
  renderBlock(frames) {
    const left = new Float32Array(frames);
    const right = new Float32Array(frames);
    for (let i = 0; i < frames; i++) {
      const frame = this.process();
      left[i] = frame.left;
      right[i] = frame.right;
    }
    return { left, right };
  }
  renderSeconds(seconds) {
    return this.renderBlock(Math.round(seconds * this.sampleRate));
  }
}
export function renderNoteOffline(patch, note, seconds, sampleRate = 44100, velocity = 100, gateRatio = 0.8) {
  const synth = new PolySynth(sampleRate, { patch, maxVoices: 8 });
  synth.noteOn(note, velocity);
  const total = Math.round(seconds * sampleRate);
  const gate = Math.round(total * gateRatio);
  const left = new Float32Array(total);
  const right = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    if (i === gate) synth.noteOff(note);
    const frame = synth.process();
    left[i] = frame.left;
    right[i] = frame.right;
  }
  return { left, right, sampleRate };
}
export function renderChordOffline(patch, notes, seconds, sampleRate = 44100, velocity = 90) {
  const synth = new PolySynth(sampleRate, { patch, maxVoices: 16 });
  for (const note of notes) synth.noteOn(note, velocity);
  const total = Math.round(seconds * sampleRate);
  const gate = Math.round(total * 0.75);
  const left = new Float32Array(total);
  const right = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    if (i === gate) for (const note of notes) synth.noteOff(note);
    const frame = synth.process();
    left[i] = frame.left;
    right[i] = frame.right;
  }
  return { left, right, sampleRate };
}
