import { clamp, clamp01 } from "./util.mjs";
export const CC = {
  BANK_SELECT: 0, MOD_WHEEL: 1, BREATH: 2, VOLUME: 7, PAN: 10, EXPRESSION: 11,
  SUSTAIN: 64, PORTAMENTO: 65, SOSTENUTO: 66, SOFT_PEDAL: 67, LEGATO: 68,
  SOUND_VARIATION: 70, RESONANCE: 71, RELEASE_TIME: 72, ATTACK_TIME: 73,
  BRIGHTNESS: 74, DECAY_TIME: 75, ALL_SOUND_OFF: 120, RESET_CONTROLLERS: 121,
  ALL_NOTES_OFF: 123,
};
export function parseMidiMessage(bytes) {
  if (!bytes.length) return null;
  const status = bytes[0];
  const type = status & 0xf0;
  const channel = status & 0x0f;
  if (type === 0x90 && bytes.length >= 3) {
    if (bytes[2] === 0) return { type: "noteOff", channel, note: bytes[1], velocity: 0 };
    return { type: "noteOn", channel, note: bytes[1], velocity: bytes[2] };
  }
  if (type === 0x80 && bytes.length >= 3) return { type: "noteOff", channel, note: bytes[1], velocity: bytes[2] };
  if (type === 0xb0 && bytes.length >= 3) return { type: "controlChange", channel, controller: bytes[1], value: bytes[2] };
  if (type === 0xe0 && bytes.length >= 3) {
    const value14 = (bytes[2] << 7) | bytes[1];
    return { type: "pitchBend", channel, value: (value14 - 8192) / 8192, value14 };
  }
  if (type === 0xd0 && bytes.length >= 2) return { type: "channelAftertouch", channel, value: bytes[1] / 127 };
  if (type === 0xa0 && bytes.length >= 3) return { type: "polyAftertouch", channel, note: bytes[1], value: bytes[2] / 127 };
  if (type === 0xc0 && bytes.length >= 2) return { type: "programChange", channel, program: bytes[1] };
  return { type: "unknown", status, bytes: Array.from(bytes) };
}
export function encodeNoteOn(channel, note, velocity) {
  return new Uint8Array([0x90 | (channel & 0x0f), clamp(note, 0, 127), clamp(velocity, 1, 127)]);
}
export function encodeNoteOff(channel, note, velocity = 0) {
  return new Uint8Array([0x80 | (channel & 0x0f), clamp(note, 0, 127), clamp(velocity, 0, 127)]);
}
export function encodeControlChange(channel, controller, value) {
  return new Uint8Array([0xb0 | (channel & 0x0f), clamp(controller, 0, 127), clamp(value, 0, 127)]);
}
export function encodePitchBend(channel, normalized) {
  const value14 = Math.round(clamp(normalized, -1, 1) * 8192 + 8192);
  return new Uint8Array([0xe0 | (channel & 0x0f), value14 & 0x7f, (value14 >> 7) & 0x7f]);
}
export class MidiState {
  constructor() {
    this.channels = Array.from({ length: 16 }, () => ({
      sustainPedal: false,
      sostenutoPedal: false,
      softPedal: false,
      modWheel: 0,
      volume: 1,
      expression: 1,
      pan: 0,
      pitchBend: 0,
      pitchBendRange: 2,
      heldNotes: new Map(),
      sustainedNotes: new Set(),
      program: 0,
    }));
  }
  channelState(channel) {
    return this.channels[clamp(channel, 0, 15)];
  }
  noteOn(channel, note, velocity) {
    const state = this.channelState(channel);
    state.heldNotes.set(note, velocity);
    state.sustainedNotes.delete(note);
  }
  noteOff(channel, note) {
    const state = this.channelState(channel);
    const wasHeld = state.heldNotes.delete(note);
    if (state.sustainPedal && wasHeld) {
      state.sustainedNotes.add(note);
      return { releaseNow: false, sustained: true };
    }
    return { releaseNow: true, sustained: false };
  }
  setSustain(channel, down) {
    const state = this.channelState(channel);
    const wasDown = state.sustainPedal;
    state.sustainPedal = down;
    if (wasDown && !down) {
      const toRelease = Array.from(state.sustainedNotes).filter((note) => !state.heldNotes.has(note));
      state.sustainedNotes.clear();
      return toRelease;
    }
    return [];
  }
  applyControlChange(channel, controller, value) {
    const state = this.channelState(channel);
    const normalized = value / 127;
    if (controller === CC.MOD_WHEEL) state.modWheel = normalized;
    else if (controller === CC.VOLUME) state.volume = normalized;
    else if (controller === CC.EXPRESSION) state.expression = normalized;
    else if (controller === CC.PAN) state.pan = normalized * 2 - 1;
    else if (controller === CC.SOFT_PEDAL) state.softPedal = value >= 64;
    else if (controller === CC.SOSTENUTO) state.sostenutoPedal = value >= 64;
    else if (controller === CC.SUSTAIN) return { sustainRelease: this.setSustain(channel, value >= 64) };
    else if (controller === CC.ALL_NOTES_OFF) {
      const notes = Array.from(state.heldNotes.keys());
      state.heldNotes.clear();
      state.sustainedNotes.clear();
      return { allNotesOff: notes };
    } else if (controller === CC.RESET_CONTROLLERS) {
      state.modWheel = 0;
      state.expression = 1;
      state.pitchBend = 0;
      state.sustainPedal = false;
      state.sustainedNotes.clear();
    }
    return {};
  }
  effectiveGain(channel) {
    const state = this.channelState(channel);
    let gain = state.volume * state.expression;
    if (state.softPedal) gain *= 0.55;
    return gain;
  }
  pitchBendSemitones(channel) {
    const state = this.channelState(channel);
    return state.pitchBend * state.pitchBendRange;
  }
}
export function quantizeEvents(events, bpm, divisionBeats = 0.25, strength = 1) {
  const gridSeconds = (divisionBeats * 60) / bpm;
  return events.map((event) => {
    const target = Math.round(event.time / gridSeconds) * gridSeconds;
    return { ...event, time: event.time + (target - event.time) * clamp01(strength), originalTime: event.time };
  });
}
export function humanizeEvents(events, opts = {}) {
  const timingMs = opts.timingMs ?? 6;
  const velocityAmount = opts.velocityAmount ?? 6;
  let seed = opts.seed ?? 13579;
  const rand = () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    seed >>>= 0;
    return seed / 4294967296;
  };
  return events.map((event) => {
    const copy = { ...event };
    if (copy.time !== undefined) copy.time = Math.max(0, copy.time + (rand() * 2 - 1) * (timingMs / 1000));
    if (copy.velocity !== undefined) copy.velocity = clamp(Math.round(copy.velocity + (rand() * 2 - 1) * velocityAmount), 1, 127);
    return copy;
  });
}
export function chordNotes(root, quality = "major") {
  const intervals = {
    major: [0, 4, 7], minor: [0, 3, 7], diminished: [0, 3, 6], augmented: [0, 4, 8],
    major7: [0, 4, 7, 11], minor7: [0, 3, 7, 10], dominant7: [0, 4, 7, 10],
    sus4: [0, 5, 7], sus2: [0, 2, 7], add9: [0, 4, 7, 14], power: [0, 7, 12],
  };
  if (!intervals[quality]) throw new Error(`unknown chord quality: ${quality}`);
  return intervals[quality].map((i) => root + i);
}
export function scaleNotes(root, scale = "major", octaves = 1) {
  const scales = {
    major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10],
    dorian: [0, 2, 3, 5, 7, 9, 10], phrygian: [0, 1, 3, 5, 7, 8, 10],
    lydian: [0, 2, 4, 6, 7, 9, 11], mixolydian: [0, 2, 4, 5, 7, 9, 10],
    pentatonicMajor: [0, 2, 4, 7, 9], pentatonicMinor: [0, 3, 5, 7, 10],
    wholeTone: [0, 2, 4, 6, 8, 10], chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  };
  if (!scales[scale]) throw new Error(`unknown scale: ${scale}`);
  const out = [];
  for (let octave = 0; octave < octaves; octave++) {
    for (const interval of scales[scale]) out.push(root + octave * 12 + interval);
  }
  out.push(root + octaves * 12);
  return out;
}
export function arpeggio(notes, pattern = "up", steps = 16, stepSeconds = 0.25, velocity = 96) {
  let sequence = notes.slice();
  if (pattern === "down") sequence = notes.slice().reverse();
  else if (pattern === "upDown") sequence = notes.concat(notes.slice(1, -1).reverse());
  else if (pattern === "downUp") {
    const rev = notes.slice().reverse();
    sequence = rev.concat(rev.slice(1, -1).reverse());
  }
  const events = [];
  for (let i = 0; i < steps; i++) {
    events.push({
      type: "noteOn",
      note: sequence[i % sequence.length],
      velocity: i % 4 === 0 ? Math.min(127, velocity + 14) : velocity,
      time: i * stepSeconds,
      duration: stepSeconds * 0.9,
    });
  }
  return events;
}
export function notesToEvents(notes, opts = {}) {
  const step = opts.stepSeconds ?? 0.5;
  const duration = opts.durationSeconds ?? step * 0.92;
  const velocity = opts.velocity ?? 96;
  return notes.map((note, i) => {
    if (typeof note === "object") return { type: "noteOn", time: i * step, duration, velocity, ...note };
    return { type: "noteOn", note, velocity, time: i * step, duration };
  });
}
export function expandNoteEvents(events) {
  const expanded = [];
  for (const event of events) {
    expanded.push(event);
    if (event.type === "noteOn" && event.duration !== undefined) {
      expanded.push({ type: "noteOff", note: event.note, channel: event.channel ?? 0, time: event.time + event.duration, velocity: 0 });
    }
  }
  return expanded.sort((a, b) => a.time - b.time);
}
