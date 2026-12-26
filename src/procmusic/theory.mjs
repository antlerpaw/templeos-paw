export const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
export const NOTE_NAMES_FLAT = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];
export const LETTER_TO_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
export const INTERVAL_NAMES = [
  "perfect unison", "minor second", "major second", "minor third",
  "major third", "perfect fourth", "tritone", "perfect fifth",
  "minor sixth", "major sixth", "minor seventh", "major seventh",
  "perfect octave",
];
export const INTERVAL_SHORT = ["P1", "m2", "M2", "m3", "M3", "P4", "TT", "P5", "m6", "M6", "m7", "M7", "P8"];
export const CONSONANCE = [1, 0.05, 0.45, 0.82, 0.86, 0.72, 0.12, 0.95, 0.8, 0.84, 0.35, 0.22, 1];
export function mod(value, divisor) {
  return ((value % divisor) + divisor) % divisor;
}
export function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}
export function clampMidi(note) {
  return clamp(Math.round(note), 0, 127);
}
export function pitchClass(note) {
  return mod(Math.round(note), 12);
}
export function octaveOf(note) {
  return Math.floor(note / 12) - 1;
}
export function midiToName(note, flats = false) {
  const names = flats ? NOTE_NAMES_FLAT : NOTE_NAMES;
  return `${names[pitchClass(note)]}${octaveOf(note)}`;
}
export function parseNoteName(name) {
  if (typeof name !== "string") throw new TypeError("note name must be string");
  const match = /^([A-Ga-g])([#b]*)(-?\d+)?$/.exec(name.trim());
  if (!match) throw new RangeError(`invalid note name ${name}`);
  let pc = LETTER_TO_PC[match[1].toUpperCase()];
  for (const accidental of match[2]) pc += accidental === "#" ? 1 : -1;
  const octave = match[3] === undefined ? 4 : Number(match[3]);
  return clampMidi((octave + 1) * 12 + pc);
}
export function isNoteName(value) {
  try {
    parseNoteName(value);
    return true;
  } catch {
    return false;
  }
}
export function midiToFrequency(note, referenceA = 440) {
  return referenceA * Math.pow(2, (note - 69) / 12);
}
export function frequencyToMidi(frequency, referenceA = 440) {
  if (!(frequency > 0)) throw new RangeError("frequency must be positive");
  return 69 + 12 * Math.log2(frequency / referenceA);
}
export function centsBetween(noteA, noteB) {
  return (noteB - noteA) * 100;
}
export function intervalBetween(from, to) {
  return to - from;
}
export function simpleInterval(from, to) {
  return mod(Math.abs(to - from), 12);
}
export function intervalName(semitones) {
  const simple = mod(Math.abs(semitones), 12);
  const octaves = Math.floor(Math.abs(semitones) / 12);
  if (semitones !== 0 && simple === 0) return octaves === 1 ? "perfect octave" : `${octaves} octaves`;
  return INTERVAL_NAMES[simple];
}
export function intervalShort(semitones) {
  const simple = mod(Math.abs(semitones), 12);
  if (semitones !== 0 && simple === 0) return "P8";
  return INTERVAL_SHORT[simple];
}
export function isPerfectInterval(semitones) {
  return [0, 5, 7].includes(mod(Math.abs(semitones), 12));
}
export function isConsonant(semitones, threshold = 0.7) {
  return CONSONANCE[mod(Math.abs(semitones), 12)] >= threshold;
}
export function consonanceScore(semitones) {
  return CONSONANCE[mod(Math.abs(semitones), 12)];
}
export function transpose(notes, semitones) {
  return notes.map((note) => clampMidi(note + semitones));
}
export function transposePitchClass(pc, semitones) {
  return mod(pc + semitones, 12);
}
export function invertAround(note, axis) {
  return clampMidi(axis * 2 - note);
}
export function invertMelody(notes, axis = notes[0] ?? 60) {
  return notes.map((note) => invertAround(note, axis));
}
export function retrograde(notes) {
  return [...notes].reverse();
}
export function nearestPitchClass(note, pc) {
  const candidates = [];
  for (let octave = -1; octave <= 10; octave++) {
    candidates.push((octave + 1) * 12 + mod(pc, 12));
  }
  return candidates
    .filter((candidate) => candidate >= 0 && candidate <= 127)
    .sort((a, b) => Math.abs(a - note) - Math.abs(b - note) || a - b)[0];
}
export function pitchClassDistance(a, b) {
  const diff = Math.abs(mod(a, 12) - mod(b, 12));
  return Math.min(diff, 12 - diff);
}
export function circleOfFifthsPosition(pc) {
  return mod(pc * 7, 12);
}
export function keySignatureAccidentals(rootPc, mode = "major") {
  const majorRoot = mode === "minor" ? mod(rootPc + 3, 12) : rootPc;
  const position = circleOfFifthsPosition(majorRoot);
  return position <= 6 ? position : position - 12;
}
export function preferFlats(rootPc, mode = "major") {
  return keySignatureAccidentals(rootPc, mode) < 0;
}
export function noteInRange(note, low, high) {
  return note >= low && note <= high;
}
export function foldIntoRange(note, low, high) {
  if (high - low < 11) throw new RangeError("range must span at least an octave");
  let folded = note;
  while (folded < low) folded += 12;
  while (folded > high) folded -= 12;
  return folded;
}
export function spreadVoicing(notes, minGap = 3) {
  const sorted = [...notes].sort((a, b) => a - b);
  for (let i = 1; i < sorted.length; i++) {
    while (sorted[i] - sorted[i - 1] < minGap) sorted[i] += 12;
  }
  return sorted.map(clampMidi);
}
export function closeVoicing(notes) {
  if (!notes.length) return [];
  const root = Math.min(...notes);
  return [...new Set(notes.map((note) => root + mod(note - root, 12)))].sort((a, b) => a - b);
}
export function uniquePitchClasses(notes) {
  return [...new Set(notes.map(pitchClass))].sort((a, b) => a - b);
}
export function pitchClassSet(notes) {
  return new Set(notes.map(pitchClass));
}
export function melodicContour(notes) {
  const out = [];
  for (let i = 1; i < notes.length; i++) {
    const diff = notes[i] - notes[i - 1];
    out.push(diff > 0 ? "up" : diff < 0 ? "down" : "same");
  }
  return out;
}
export function contourSigns(notes) {
  return melodicContour(notes).map((step) => step === "up" ? 1 : step === "down" ? -1 : 0);
}
export function melodicRange(notes) {
  if (!notes.length) return 0;
  return Math.max(...notes) - Math.min(...notes);
}
export function averagePitch(notes) {
  if (!notes.length) return 0;
  return notes.reduce((a, b) => a + b, 0) / notes.length;
}
export function pitchHistogram(notes) {
  const histogram = Array(12).fill(0);
  for (const note of notes) histogram[pitchClass(note)]++;
  return histogram;
}
export function durationToSeconds(beats, bpm) {
  if (!(bpm > 0)) throw new RangeError("bpm must be positive");
  return beats * 60 / bpm;
}
export function beatsToTicks(beats, ticksPerBeat = 480) {
  return Math.round(beats * ticksPerBeat);
}
export function ticksToBeats(ticks, ticksPerBeat = 480) {
  return ticks / ticksPerBeat;
}
export function bpmToMicrosecondsPerBeat(bpm) {
  return Math.round(60000000 / bpm);
}
export function describeNote(note) {
  return {
    midi: note,
    name: midiToName(note),
    pitchClass: pitchClass(note),
    octave: octaveOf(note),
    frequency: midiToFrequency(note),
  };
}
export function sortNotes(notes) {
  return [...notes].sort((a, b) => a - b);
}
export function dedupeNotes(notes) {
  return [...new Set(notes)];
}
export function commonTones(notesA, notesB) {
  const setB = pitchClassSet(notesB);
  return uniquePitchClasses(notesA).filter((pc) => setB.has(pc));
}
export function voiceCrossing(lowerVoice, upperVoice) {
  return lowerVoice.some((note, i) => upperVoice[i] !== undefined && note > upperVoice[i]);
}
export function isStep(from, to) {
  const diff = Math.abs(to - from);
  return diff === 1 || diff === 2;
}
export function isLeap(from, to) {
  return Math.abs(to - from) > 2;
}
export function motionType(aFrom, aTo, bFrom, bTo) {
  const a = Math.sign(aTo - aFrom);
  const b = Math.sign(bTo - bFrom);
  if (a === 0 && b === 0) return "static";
  if (a === 0 || b === 0) return "oblique";
  if (a === b) return Math.abs(aTo - aFrom) === Math.abs(bTo - bFrom) ? "parallel" : "similar";
  return "contrary";
}
