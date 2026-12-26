import { clamp } from "./util.mjs";
import { Score, Part, chordNotes, scaleNotes } from "./score.mjs";
import { clampToRange, getInstrument } from "./instruments.mjs";
export function createStringScore({ title = "Strings", tempo = 92, timeSignature = [4, 4] } = {}) {
  const score = new Score({ title, tempo, timeSignature });
  score.addPart({ instrument: "violin", name: "Violin I", channel: 0 });
  score.addPart({ instrument: "violin", name: "Violin II", channel: 1, pan: -0.18, depth: 0.3 });
  score.addPart({ instrument: "viola", name: "Viola", channel: 2 });
  score.addPart({ instrument: "cello", name: "Cello", channel: 3 });
  score.addPart({ instrument: "bass", name: "Double Bass", channel: 4 });
  return score;
}
export function orchestrateMelody(melody, {
  title = "Orchestrated Melody",
  tempo = 92,
  harmony = "thirds",
  bassPattern = "rootFifth",
  articulation = "legato",
  velocity = 86,
} = {}) {
  const score = createStringScore({ title, tempo });
  const violin1 = score.getPart("Violin I");
  const violin2 = score.getPart("Violin II");
  const viola = score.getPart("Viola");
  const cello = score.getPart("Cello");
  const bass = score.getPart("Double Bass");
  for (const note of melody) {
    const startBeat = note.startBeat ?? 0;
    const durationBeats = note.durationBeats ?? 1;
    violin1.addNote({ midi: clampToRange("violin", note.midi), startBeat, durationBeats, velocity, articulation });
    if (harmony === "thirds") {
      violin2.addNote({ midi: clampToRange("violin", note.midi - 4), startBeat, durationBeats, velocity: velocity - 8, articulation });
      viola.addNote({ midi: clampToRange("viola", note.midi - 9), startBeat, durationBeats, velocity: velocity - 12, articulation });
    } else if (harmony === "octaves") {
      violin2.addNote({ midi: clampToRange("violin", note.midi - 12), startBeat, durationBeats, velocity: velocity - 6, articulation });
      viola.addNote({ midi: clampToRange("viola", note.midi - 12), startBeat, durationBeats, velocity: velocity - 10, articulation });
    } else if (harmony === "unison") {
      violin2.addNote({ midi: clampToRange("violin", note.midi), startBeat, durationBeats, velocity: velocity - 4, articulation });
    }
    if (bassPattern === "rootFifth") {
      const root = clampToRange("cello", note.midi - 24);
      cello.addNote({ midi: root, startBeat, durationBeats: Math.max(0.5, durationBeats / 2), velocity: velocity - 6, articulation: "arco" });
      if (durationBeats >= 1) {
        cello.addNote({ midi: clampToRange("cello", root + 7), startBeat: startBeat + durationBeats / 2, durationBeats: durationBeats / 2, velocity: velocity - 10, articulation: "arco" });
      }
      bass.addNote({ midi: clampToRange("bass", note.midi - 36), startBeat, durationBeats, velocity: velocity - 4, articulation: "arco" });
    } else if (bassPattern === "pedal") {
      cello.addNote({ midi: clampToRange("cello", note.midi - 24), startBeat, durationBeats, velocity: velocity - 8, articulation: "tenuto" });
      bass.addNote({ midi: clampToRange("bass", note.midi - 36), startBeat, durationBeats, velocity: velocity - 6, articulation: "tenuto" });
    } else if (bassPattern === "pizzicato") {
      cello.addNote({ midi: clampToRange("cello", note.midi - 24), startBeat, durationBeats: 0.5, velocity: velocity - 2, articulation: "pizzicato" });
      bass.addNote({ midi: clampToRange("bass", note.midi - 36), startBeat, durationBeats: 0.5, velocity, articulation: "pizzicato" });
    }
  }
  return score;
}
export function harmonizeChordProgression(progression, {
  title = "String Harmonization",
  tempo = 84,
  beatsPerChord = 4,
  style = "sustained",
  velocity = 80,
} = {}) {
  const score = createStringScore({ title, tempo });
  const parts = {
    violin1: score.getPart("Violin I"),
    violin2: score.getPart("Violin II"),
    viola: score.getPart("Viola"),
    cello: score.getPart("Cello"),
    bass: score.getPart("Double Bass"),
  };
  progression.forEach((chord, index) => {
    const startBeat = index * beatsPerChord;
    const notes = chordNotes(chord.root, chord.quality || "major", chord.inversion || 0);
    const sorted = notes.slice().sort((a, b) => a - b);
    const top = sorted[sorted.length - 1] + 12;
    const middle = sorted[Math.floor(sorted.length / 2)];
    const low = sorted[0];
    if (style === "sustained") {
      parts.violin1.addNote({ midi: clampToRange("violin", top), startBeat, durationBeats: beatsPerChord, velocity, articulation: "legato" });
      parts.violin2.addNote({ midi: clampToRange("violin", middle + 12), startBeat, durationBeats: beatsPerChord, velocity: velocity - 8, articulation: "legato" });
      parts.viola.addNote({ midi: clampToRange("viola", middle), startBeat, durationBeats: beatsPerChord, velocity: velocity - 10, articulation: "legato" });
      parts.cello.addNote({ midi: clampToRange("cello", low), startBeat, durationBeats: beatsPerChord, velocity: velocity - 6, articulation: "tenuto" });
      parts.bass.addNote({ midi: clampToRange("bass", low - 12), startBeat, durationBeats: beatsPerChord, velocity: velocity - 4, articulation: "tenuto" });
    } else if (style === "arpeggiated") {
      parts.violin1.addArpeggio(sorted.map((midi) => clampToRange("violin", midi + 12)), { startBeat, stepBeats: beatsPerChord / 8, durationBeats: beatsPerChord / 4, direction: "upDown", velocity, articulation: "spiccato" });
      parts.violin2.addArpeggio(sorted.map((midi) => clampToRange("violin", midi + 7)), { startBeat: startBeat + beatsPerChord / 8, stepBeats: beatsPerChord / 8, durationBeats: beatsPerChord / 4, direction: "down", velocity: velocity - 10, articulation: "spiccato" });
      parts.viola.addNote({ midi: clampToRange("viola", middle), startBeat, durationBeats: beatsPerChord, velocity: velocity - 14, articulation: "tremolo", tremoloRate: 10 });
      parts.cello.addNote({ midi: clampToRange("cello", low), startBeat, durationBeats: 0.5, velocity, articulation: "pizzicato" });
      parts.bass.addNote({ midi: clampToRange("bass", low - 12), startBeat, durationBeats: 0.5, velocity, articulation: "pizzicato" });
    } else if (style === "tremoloBed") {
      parts.violin1.addNote({ midi: clampToRange("violin", top), startBeat, durationBeats: beatsPerChord, velocity: velocity - 6, articulation: "tremolo", tremoloRate: 12 });
      parts.violin2.addNote({ midi: clampToRange("violin", middle + 12), startBeat, durationBeats: beatsPerChord, velocity: velocity - 12, articulation: "tremolo", tremoloRate: 11 });
      parts.viola.addNote({ midi: clampToRange("viola", middle), startBeat, durationBeats: beatsPerChord, velocity: velocity - 14, articulation: "tremolo", tremoloRate: 10 });
      parts.cello.addNote({ midi: clampToRange("cello", low), startBeat, durationBeats: beatsPerChord, velocity: velocity - 8, articulation: "legato" });
      parts.bass.addNote({ midi: clampToRange("bass", low - 12), startBeat, durationBeats: beatsPerChord, velocity: velocity - 6, articulation: "legato" });
    } else {
      throw new RangeError(`unknown harmonization style ${style}`);
    }
  });
  return score;
}
export function addDivisiChord(part, midis, startBeat, durationBeats, options = {}) {
  part.divisi = Math.max(part.divisi, midis.length);
  return part.addChord(midis.map((midi) => clampToRange(part.instrument, midi)), startBeat, durationBeats, options);
}
export function applyArticulationToRange(score, partName, startBeat, endBeat, articulation) {
  const part = score.getPart(partName);
  if (!part) throw new RangeError(`no part ${partName}`);
  let changed = 0;
  for (const note of part.notes) {
    if (note.startBeat >= startBeat && note.startBeat < endBeat) {
      note.articulation = articulation;
      changed++;
    }
  }
  return changed;
}
export function doubleAtOctave(score, sourceName, targetName, octaveShift = -1) {
  const source = score.getPart(sourceName);
  const target = score.getPart(targetName);
  if (!source || !target) throw new RangeError("source/target part missing");
  for (const note of source.notes) {
    target.addNote(note.clone({ midi: clampToRange(target.instrument, note.midi + octaveShift * 12), velocity: clamp(note.velocity - 6, 1, 127) }));
  }
  return target;
}
export function checkVoiceLeading(score) {
  const issues = [];
  for (const part of score.parts) {
    const sorted = part.notes.slice().sort((a, b) => a.startBeat - b.startBeat);
    for (let i = 1; i < sorted.length; i++) {
      const interval = Math.abs(sorted[i].midi - sorted[i - 1].midi);
      const gap = sorted[i].startBeat - sorted[i - 1].endBeat;
      if (interval > 19 && gap < 0.1) {
        issues.push({ part: part.name, type: "largeLeap", interval, beat: sorted[i].startBeat });
      }
      if (!getInstrument(part.instrument)) issues.push({ part: part.name, type: "unknownInstrument" });
    }
  }
  return issues;
}
export function demoScore() {
  const score = createStringScore({ title: "Sata Andagi Strings", tempo: 88 });
  const violin1 = score.getPart("Violin I");
  const violin2 = score.getPart("Violin II");
  const viola = score.getPart("Viola");
  const cello = score.getPart("Cello");
  const bass = score.getPart("Double Bass");
  const melody = [69, 72, 76, 74, 72, 69, 67, 69];
  violin1.addMelody(melody, { startBeat: 0, durationBeats: 1, velocity: 88, articulation: "legato" });
  violin1.addNote({ midi: 76, startBeat: 8, durationBeats: 2, velocity: 92, articulation: "glissando", endMidi: 81 });
  violin1.addNote({ midi: 81, startBeat: 10, durationBeats: 2, velocity: 84, articulation: "harmonic", harmonicPartial: 2 });
  violin2.addMelody(melody.map((midi) => midi - 5), { startBeat: 0, durationBeats: 1, velocity: 76, articulation: "legato" });
  viola.addMelody([57, 60, 64, 62, 60, 57, 55, 57], { startBeat: 0, durationBeats: 1, velocity: 74, articulation: "arco" });
  cello.addMelody([45, 48, 52, 50, 48, 45, 43, 45], { startBeat: 0, durationBeats: 1, velocity: 80, articulation: "arco" });
  bass.addMelody([33, null, 40, null, 38, null, 33, null], { startBeat: 0, durationBeats: 1, velocity: 82, articulation: "pizzicato" });
  for (const part of score.parts) {
    part.addHairpin(0, 8, "mp", "f");
    part.addHairpin(8, 12, "f", "pp");
    part.applyDynamicsToNotes();
  }
  return score;
}
export function scaleExercise(instrument = "violin", rootMidi = 69, scale = "major") {
  const score = new Score({ title: `${instrument} scale`, tempo: 100 });
  const part = score.addPart({ instrument, name: getInstrument(instrument).name });
  const notes = scaleNotes(clampToRange(instrument, rootMidi), scale, 2);
  part.addMelody(notes, { durationBeats: 0.5, velocity: 84, articulation: "legato" });
  part.addMelody(notes.slice().reverse(), { startBeat: notes.length * 0.5, durationBeats: 0.5, velocity: 80, articulation: "spiccato" });
  return score;
}
export const ARRANGEMENT_PRESETS = Object.freeze({
  lushRomantic: Object.freeze({ harmony: "thirds", bassPattern: "rootFifth", articulation: "legato", hall: "concert", layout: "standard" }),
  baroqueChamber: Object.freeze({ harmony: "octaves", bassPattern: "pedal", articulation: "arco", hall: "chamber", layout: "chamber" }),
  pizzicatoScherzo: Object.freeze({ harmony: "unison", bassPattern: "pizzicato", articulation: "spiccato", hall: "chamber", layout: "chamber" }),
  cinematicTremolo: Object.freeze({ style: "tremoloBed", hall: "cathedral", layout: "standard" }),
});
