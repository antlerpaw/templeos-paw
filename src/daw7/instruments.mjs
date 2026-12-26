import { BrassVoice, muteProfile } from "./waveguide.mjs";
import {
  brassFingering,
  clamp,
  midiToFreq,
  midiToName,
  trombonePosition,
  tubeLengthForFreq,
} from "./theory.mjs";
export const INSTRUMENTS = {
  piccoloTrumpet: {
    id: "piccoloTrumpet", name: "Piccolo Trumpet in Bb", family: "trumpet",
    transposition: -14, writtenRange: [66, 96], soundingRange: [52, 82],
    boreLengthM: 0.74, bellDiameterM: 0.1, boreMm: 10.2, brightness: 0.92,
    lipMass: 0.007, feedback: 0.925, pedalMidi: 46, mechanism: "valves",
    gmProgram: 56, clef: "treble", mutes: ["straight", "cup", "harmon", "practice"],
    defaultPan: 0.25, staffLabel: "Picc. Tpt.",
  },
  trumpet: {
    id: "trumpet", name: "Trumpet in Bb", family: "trumpet",
    transposition: -2, writtenRange: [54, 84], soundingRange: [52, 82],
    boreLengthM: 1.48, bellDiameterM: 0.123, boreMm: 11.7, brightness: 0.78,
    lipMass: 0.011, feedback: 0.945, pedalMidi: 34, mechanism: "valves",
    gmProgram: 56, clef: "treble", mutes: ["straight", "cup", "harmon", "bucket", "plunger", "practice", "derby"],
    defaultPan: 0.2, staffLabel: "Tpt.",
  },
  cornet: {
    id: "cornet", name: "Cornet in Bb", family: "trumpet",
    transposition: -2, writtenRange: [54, 82], soundingRange: [52, 80],
    boreLengthM: 1.48, bellDiameterM: 0.12, boreMm: 11.9, brightness: 0.58,
    lipMass: 0.0115, feedback: 0.94, pedalMidi: 34, mechanism: "valves",
    gmProgram: 56, clef: "treble", mutes: ["straight", "cup", "practice"],
    defaultPan: 0.15, staffLabel: "Cnt.",
  },
  flugelhorn: {
    id: "flugelhorn", name: "Flugelhorn in Bb", family: "trumpet",
    transposition: -2, writtenRange: [54, 80], soundingRange: [52, 78],
    boreLengthM: 1.48, bellDiameterM: 0.152, boreMm: 10.5, brightness: 0.38,
    lipMass: 0.013, feedback: 0.935, pedalMidi: 34, mechanism: "valves",
    gmProgram: 56, clef: "treble", mutes: ["straight", "cup", "practice"],
    defaultPan: -0.1, staffLabel: "Flg.",
  },
  horn: {
    id: "horn", name: "Horn in F", family: "horn",
    transposition: -7, writtenRange: [53, 89], soundingRange: [46, 82],
    boreLengthM: 3.7, bellDiameterM: 0.31, boreMm: 11.9, brightness: 0.45,
    lipMass: 0.014, feedback: 0.95, pedalMidi: 29, mechanism: "valves",
    gmProgram: 60, clef: "treble", mutes: ["straight", "stopping", "practice"],
    defaultPan: -0.3, staffLabel: "Hn.",
  },
  mellophone: {
    id: "mellophone", name: "Mellophone in F", family: "horn",
    transposition: -7, writtenRange: [54, 84], soundingRange: [47, 77],
    boreLengthM: 2.6, bellDiameterM: 0.26, boreMm: 11.7, brightness: 0.62,
    lipMass: 0.013, feedback: 0.94, pedalMidi: 29, mechanism: "valves",
    gmProgram: 60, clef: "treble", mutes: ["straight", "practice"],
    defaultPan: -0.2, staffLabel: "Mello.",
  },
  trombone: {
    id: "trombone", name: "Tenor Trombone", family: "trombone",
    transposition: 0, writtenRange: [40, 77], soundingRange: [40, 77],
    boreLengthM: 2.74, bellDiameterM: 0.216, boreMm: 12.7, brightness: 0.66,
    lipMass: 0.016, feedback: 0.95, pedalMidi: 34, mechanism: "slide",
    gmProgram: 57, clef: "bass", mutes: ["straight", "cup", "bucket", "plunger", "practice", "derby", "harmon"],
    defaultPan: 0.3, staffLabel: "Tbn.",
  },
  bassTrombone: {
    id: "bassTrombone", name: "Bass Trombone", family: "trombone",
    transposition: 0, writtenRange: [34, 72], soundingRange: [34, 72],
    boreLengthM: 2.74, bellDiameterM: 0.241, boreMm: 14.3, brightness: 0.55,
    lipMass: 0.018, feedback: 0.955, pedalMidi: 34, mechanism: "slide",
    gmProgram: 57, clef: "bass", mutes: ["straight", "cup", "bucket", "practice"],
    defaultPan: 0.35, staffLabel: "B. Tbn.",
  },
  euphonium: {
    id: "euphonium", name: "Euphonium in Bb", family: "lowBrass",
    transposition: -14, writtenRange: [54, 84], soundingRange: [40, 70],
    boreLengthM: 2.96, bellDiameterM: 0.28, boreMm: 15, brightness: 0.42,
    lipMass: 0.017, feedback: 0.95, pedalMidi: 29, mechanism: "valves",
    gmProgram: 57, clef: "treble", mutes: ["straight", "practice"],
    defaultPan: -0.15, staffLabel: "Euph.",
  },
  tuba: {
    id: "tuba", name: "Tuba in BBb", family: "lowBrass",
    transposition: 0, writtenRange: [26, 65], soundingRange: [26, 65],
    boreLengthM: 5.5, bellDiameterM: 0.45, boreMm: 19, brightness: 0.3,
    lipMass: 0.024, feedback: 0.96, pedalMidi: 22, mechanism: "valves",
    gmProgram: 58, clef: "bass", mutes: ["straight", "practice"],
    defaultPan: 0, staffLabel: "Tba.",
  },
  sousaphone: {
    id: "sousaphone", name: "Sousaphone in BBb", family: "lowBrass",
    transposition: 0, writtenRange: [26, 62], soundingRange: [26, 62],
    boreLengthM: 5.5, bellDiameterM: 0.66, boreMm: 18.5, brightness: 0.36,
    lipMass: 0.023, feedback: 0.955, pedalMidi: 22, mechanism: "valves",
    gmProgram: 58, clef: "bass", mutes: ["practice"],
    defaultPan: 0.05, staffLabel: "Sousa.",
  },
};
export function getInstrument(id) {
  const instrument = INSTRUMENTS[id];
  if (!instrument) throw new RangeError("unknown instrument: " + id);
  return instrument;
}
export function listInstruments(family) {
  const all = Object.values(INSTRUMENTS);
  if (!family) return all;
  return all.filter((instrument) => instrument.family === family);
}
export function soundingMidi(instrumentId, writtenMidi) {
  return writtenMidi + getInstrument(instrumentId).transposition;
}
export function writtenMidi(instrumentId, sounding) {
  return sounding - getInstrument(instrumentId).transposition;
}
export function inWrittenRange(instrumentId, written) {
  const range = getInstrument(instrumentId).writtenRange;
  return written >= range[0] && written <= range[1];
}
export function inSoundingRange(instrumentId, sounding) {
  const range = getInstrument(instrumentId).soundingRange;
  return sounding >= range[0] && sounding <= range[1];
}
export function rangeWarning(instrumentId, sounding) {
  const instrument = getInstrument(instrumentId);
  if (sounding < instrument.soundingRange[0]) {
    return instrument.name + " note " + midiToName(sounding) + " below range";
  }
  if (sounding > instrument.soundingRange[1]) {
    return instrument.name + " note " + midiToName(sounding) + " above range";
  }
  return null;
}
export function comfortableRange(instrumentId) {
  const range = getInstrument(instrumentId).soundingRange;
  return [range[0] + 5, range[1] - 5];
}
export function registerOf(instrumentId, sounding) {
  const range = getInstrument(instrumentId).soundingRange;
  const t = (sounding - range[0]) / (range[1] - range[0]);
  if (t < 0.25) return "pedal";
  if (t < 0.5) return "low";
  if (t < 0.75) return "middle";
  if (t < 0.92) return "high";
  return "extreme";
}
export function fingeringFor(instrumentId, sounding) {
  const instrument = getInstrument(instrumentId);
  if (instrument.mechanism === "slide") {
    const result = trombonePosition(sounding, instrument.pedalMidi);
    if (!result) return { mechanism: "slide", position: null, partial: null };
    return { mechanism: "slide", ...result };
  }
  const result = brassFingering(sounding, instrument.pedalMidi);
  if (!result) return { mechanism: "valves", valves: [], partial: null };
  return { mechanism: "valves", ...result };
}
export function supportsMute(instrumentId, mute) {
  if (!mute || mute === "none") return true;
  if (mute === "stopping") return instrumentId === "horn";
  try {
    muteProfile(mute);
  } catch {
    return false;
  }
  return getInstrument(instrumentId).mutes.includes(mute);
}
export function effectiveMute(instrumentId, mute) {
  if (!mute || mute === "none") return "none";
  if (mute === "stopping") return "harmon";
  return supportsMute(instrumentId, mute) ? mute : "straight";
}
export function airRequirement(instrumentId, sounding, velocity) {
  const instrument = getInstrument(instrumentId);
  const freq = midiToFreq(sounding);
  const boreArea = Math.PI * Math.pow(instrument.boreMm / 2000, 2);
  const dynamicFactor = 0.4 + (velocity / 127) * 1.1;
  const registerFactor = clamp(220 / freq, 0.45, 2.4);
  return boreArea * 10000 * dynamicFactor * registerFactor;
}
export function maxPhraseSeconds(instrumentId, sounding, velocity) {
  const air = airRequirement(instrumentId, sounding, velocity);
  return clamp(14 / Math.max(air, 0.2), 2.5, 24);
}
export function breathMarks(notes, instrumentId, options = {}) {
  const marks = [];
  let accumulated = 0;
  let limit = maxPhraseSeconds(instrumentId, notes[0]?.midi ?? 60, notes[0]?.velocity ?? 88);
  for (let i = 0; i < notes.length; i++) {
    const note = notes[i];
    accumulated += note.duration;
    if (accumulated > limit && i < notes.length - 1) {
      marks.push({ afterIndex: i, time: note.start !== undefined ? note.start + note.duration : accumulated });
      accumulated = 0;
      limit = maxPhraseSeconds(instrumentId, notes[i + 1].midi, notes[i + 1].velocity ?? 88);
    }
    if (options.restThreshold && note.gapAfter >= options.restThreshold) accumulated = 0;
  }
  return marks;
}
export class BrassInstrument {
  constructor(id, options = {}) {
    this.def = getInstrument(id);
    this.id = id;
    this.sampleRate = options.sampleRate ?? 44100;
    this.voice = new BrassVoice({
      sampleRate: this.sampleRate,
      brightness: options.brightness ?? this.def.brightness,
      boreLengthM: this.def.boreLengthM,
      bellDiameterM: this.def.bellDiameterM,
      lipMass: this.def.lipMass,
      feedback: this.def.feedback,
    });
    this.defaultMute = options.mute ?? "none";
    this.seedCounter = options.seed ?? 1000;
  }
  nextSeed() {
    this.seedCounter += 7919;
    return this.seedCounter;
  }
  renderNote(sounding, options = {}) {
    const duration = options.duration ?? 1;
    const velocity = clamp(options.velocity ?? 88, 1, 127);
    const register = registerOf(this.id, sounding);
    let brightnessShift = 0;
    if (register === "high" || register === "extreme") brightnessShift = 0.08;
    if (register === "pedal" || register === "low") brightnessShift = -0.07;
    this.voice.brightness = clamp(this.def.brightness + brightnessShift, 0.05, 1);
    const stopped = options.mute === "stopping" || options.stopped;
    const mute = effectiveMute(this.id, options.mute ?? this.defaultMute);
    const detune = (options.detuneCents ?? 0) + (stopped ? 35 : 0);
    return this.voice.renderNote({
      midi: sounding,
      fromMidi: options.fromMidi,
      toMidi: options.toMidi,
      duration,
      velocity,
      articulation: options.articulation ?? "normal",
      mute,
      seed: options.seed ?? this.nextSeed(),
      detuneCents: detune,
      growl: options.growl ?? 0,
      flutter: options.flutter ?? 0,
      breath: options.breath ?? (register === "pedal" ? 0.22 : 0.11),
      bend: options.bend,
      vibratoDepthCents: options.vibratoDepthCents ?? (this.def.family === "horn" ? 0 : 14),
      vibratoRateHz: options.vibratoRateHz ?? 5.1,
      glissandoSec: options.glissandoSec,
      wah: options.wah ?? (mute === "harmon" && options.wahWah ? { rateHz: 1.8 } : null),
    });
  }
  renderWritten(written, options = {}) {
    const sounding = soundingMidi(this.id, written);
    const from = options.fromWritten !== undefined ? soundingMidi(this.id, options.fromWritten) : undefined;
    return this.renderNote(sounding, { ...options, fromMidi: from });
  }
  renderPhrase(notes, options = {}) {
    const soundingNotes = notes.map((note) => ({
      ...note,
      midi: note.written !== undefined ? soundingMidi(this.id, note.written) : note.midi,
    }));
    const totalDuration = soundingNotes.reduce(
      (max, note) => Math.max(max, (note.start ?? 0) + note.duration),
      0,
    );
    const hasStarts = soundingNotes.some((note) => note.start !== undefined);
    if (!hasStarts) {
      return this.voice.renderLegatoPhrase(soundingNotes, {
        ...options,
        mute: effectiveMute(this.id, options.mute ?? this.defaultMute),
      });
    }
    const out = new Float32Array(Math.ceil(totalDuration * this.sampleRate));
    for (let i = 0; i < soundingNotes.length; i++) {
      const note = soundingNotes[i];
      const buffer = this.renderNote(note.midi, {
        ...options,
        duration: note.duration,
        velocity: note.velocity,
        articulation: note.articulation,
        mute: note.mute,
        growl: note.growl,
        flutter: note.flutter,
        bend: note.bend,
        fromMidi: note.fromMidi,
        glissandoSec: note.glissandoSec,
      });
      const offset = Math.round((note.start ?? 0) * this.sampleRate);
      for (let s = 0; s < buffer.length && offset + s < out.length; s++) {
        out[offset + s] += buffer[s];
      }
    }
    for (let i = 0; i < out.length; i++) out[i] = Math.tanh(out[i] * 1.05);
    return out;
  }
  describeNote(sounding) {
    return {
      instrument: this.def.name,
      sounding: midiToName(sounding),
      written: midiToName(writtenMidi(this.id, sounding)),
      freq: midiToFreq(sounding),
      register: registerOf(this.id, sounding),
      fingering: fingeringFor(this.id, sounding),
      tubeLengthM: tubeLengthForFreq(midiToFreq(sounding)),
      inRange: inSoundingRange(this.id, sounding),
      warning: rangeWarning(this.id, sounding),
    };
  }
}
export function createInstrument(id, options) {
  return new BrassInstrument(id, options);
}
export const STANDARD_SECTIONS = {
  trumpetSection: { instrument: "trumpet", players: 4, label: "Trumpets" },
  hornSection: { instrument: "horn", players: 4, label: "Horns" },
  tromboneSection: { instrument: "trombone", players: 3, label: "Trombones" },
  bassTromboneSection: { instrument: "bassTrombone", players: 1, label: "Bass Trombone" },
  tubaSection: { instrument: "tuba", players: 2, label: "Tubas" },
  flugelhornSection: { instrument: "flugelhorn", players: 2, label: "Flugelhorns" },
  euphoniumSection: { instrument: "euphonium", players: 2, label: "Euphoniums" },
};
export function orchestralBrassLineup() {
  return [
    { ...STANDARD_SECTIONS.hornSection },
    { ...STANDARD_SECTIONS.trumpetSection },
    { ...STANDARD_SECTIONS.tromboneSection },
    { ...STANDARD_SECTIONS.bassTromboneSection },
    { ...STANDARD_SECTIONS.tubaSection },
  ];
}
export function bigBandBrassLineup() {
  return [
    { instrument: "trumpet", players: 4, label: "Trumpets" },
    { instrument: "trombone", players: 3, label: "Trombones" },
    { instrument: "bassTrombone", players: 1, label: "Bass Trombone" },
  ];
}
export function brassQuintetLineup() {
  return [
    { instrument: "trumpet", players: 2, label: "Trumpets" },
    { instrument: "horn", players: 1, label: "Horn" },
    { instrument: "trombone", players: 1, label: "Trombone" },
    { instrument: "tuba", players: 1, label: "Tuba" },
  ];
}
export function balanceGain(instrumentId, players) {
  const def = getInstrument(instrumentId);
  const bellFactor = clamp(0.16 / def.bellDiameterM, 0.55, 1.35);
  const sectionFactor = 1 / Math.sqrt(Math.max(1, players));
  return clamp(bellFactor * sectionFactor, 0.2, 1.2);
}
