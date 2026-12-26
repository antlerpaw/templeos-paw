import { mod, pitchClass, nearestPitchClass, parseNoteName, NOTE_NAMES } from "./theory.mjs";
export const SCALES = {
  major: [0, 2, 4, 5, 7, 9, 11],
  ionian: [0, 2, 4, 5, 7, 9, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  minor: [0, 2, 3, 5, 7, 8, 10],
  aeolian: [0, 2, 3, 5, 7, 8, 10],
  locrian: [0, 1, 3, 5, 6, 8, 10],
  harmonicMinor: [0, 2, 3, 5, 7, 8, 11],
  melodicMinor: [0, 2, 3, 5, 7, 9, 11],
  majorPentatonic: [0, 2, 4, 7, 9],
  minorPentatonic: [0, 3, 5, 7, 10],
  blues: [0, 3, 5, 6, 7, 10],
  wholeTone: [0, 2, 4, 6, 8, 10],
  diminished: [0, 2, 3, 5, 6, 8, 9, 11],
  halfWholeDiminished: [0, 1, 3, 4, 6, 7, 9, 10],
  chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  hirajoshi: [0, 2, 3, 7, 8],
  inSen: [0, 1, 5, 7, 10],
  hungarianMinor: [0, 2, 3, 6, 7, 8, 11],
  neapolitanMinor: [0, 1, 3, 5, 7, 8, 11],
  enigmatic: [0, 1, 4, 6, 8, 10, 11],
  bebopDominant: [0, 2, 4, 5, 7, 9, 10, 11],
  bebopMajor: [0, 2, 4, 5, 7, 8, 9, 11],
  altered: [0, 1, 3, 4, 6, 8, 10],
  lydianDominant: [0, 2, 4, 6, 7, 9, 10],
  phrygianDominant: [0, 1, 4, 5, 7, 8, 10],
  doubleHarmonic: [0, 1, 4, 5, 7, 8, 11],
  prometheus: [0, 2, 4, 6, 9, 10],
  tritone: [0, 1, 4, 6, 7, 10],
  iwato: [0, 1, 5, 6, 10],
  kumoi: [0, 2, 3, 7, 9],
  egyptian: [0, 2, 5, 7, 10],
  balinese: [0, 1, 3, 7, 8],
};
export const MODE_ORDER = ["ionian", "dorian", "phrygian", "lydian", "mixolydian", "aeolian", "locrian"];
export const MODE_BRIGHTNESS = {
  lydian: 6, ionian: 5, mixolydian: 4, dorian: 3,
  aeolian: 2, phrygian: 1, locrian: 0, major: 5, minor: 2,
};
export const DEGREE_NAMES = [
  "tonic", "supertonic", "mediant", "subdominant",
  "dominant", "submediant", "leading tone",
];
export const DEGREE_FUNCTION = [
  "tonic", "predominant", "tonic", "predominant",
  "dominant", "tonic", "dominant",
];
export function scaleNames() {
  return Object.keys(SCALES);
}
export function getScale(name = "major") {
  const scale = SCALES[name];
  if (!scale) throw new RangeError(`unknown scale ${name}`);
  return [...scale];
}
export function rootToPc(root) {
  if (typeof root === "string") return pitchClass(parseNoteName(root));
  return mod(Math.round(root), 12);
}
export function scalePitchClasses(root = 0, name = "major") {
  const rootPc = rootToPc(root);
  return getScale(name).map((interval) => mod(rootPc + interval, 12));
}
export function scaleNotes(rootMidi = 60, name = "major", octaves = 1) {
  const intervals = getScale(name);
  const notes = [];
  for (let octave = 0; octave < octaves; octave++) {
    for (const interval of intervals) notes.push(rootMidi + octave * 12 + interval);
  }
  notes.push(rootMidi + octaves * 12);
  return notes;
}
export function degreeToMidi(rootMidi, degree, name = "major") {
  const intervals = getScale(name);
  const octave = Math.floor(degree / intervals.length);
  const index = mod(degree, intervals.length);
  return rootMidi + octave * 12 + intervals[index];
}
export function midiToDegree(note, rootMidi, name = "major") {
  const intervals = getScale(name);
  const relative = note - rootMidi;
  const octave = Math.floor(relative / 12);
  const pc = mod(relative, 12);
  const index = intervals.indexOf(pc);
  if (index === -1) return null;
  return octave * intervals.length + index;
}
export function isInScale(note, root = 0, name = "major") {
  return scalePitchClasses(root, name).includes(pitchClass(note));
}
export function quantizeToScale(note, root = 0, name = "major", direction = "nearest") {
  const pcs = scalePitchClasses(root, name);
  if (pcs.includes(pitchClass(note))) return note;
  if (direction === "up") {
    for (let candidate = note + 1; candidate <= note + 12; candidate++) {
      if (pcs.includes(pitchClass(candidate))) return candidate;
    }
  }
  if (direction === "down") {
    for (let candidate = note - 1; candidate >= note - 12; candidate--) {
      if (pcs.includes(pitchClass(candidate))) return candidate;
    }
  }
  const candidates = pcs.map((pc) => nearestPitchClass(note, pc));
  candidates.sort((a, b) => Math.abs(a - note) - Math.abs(b - note) || a - b);
  return candidates[0];
}
export function quantizeMelody(notes, root, name, direction) {
  return notes.map((note) => quantizeToScale(note, root, name, direction));
}
export function scaleStep(note, steps, rootMidi = 60, name = "major") {
  const degree = midiToDegree(quantizeToScale(note, rootMidi, name), rootMidi, name);
  return degreeToMidi(rootMidi, degree + steps, name);
}
export function nearestScaleDegree(note, rootMidi, name = "major") {
  return midiToDegree(quantizeToScale(note, rootMidi, name), rootMidi, name);
}
export function modeOf(parentRootPc, degree) {
  const intervals = SCALES.major;
  const rootPc = mod(parentRootPc + intervals[mod(degree, 7)], 12);
  return { rootPc, mode: MODE_ORDER[mod(degree, 7)], rootName: NOTE_NAMES[rootPc] };
}
export function parentMajor(rootPc, mode) {
  const index = MODE_ORDER.indexOf(mode);
  if (index === -1) throw new RangeError(`not a diatonic mode ${mode}`);
  return mod(rootPc - SCALES.major[index], 12);
}
export function relativeMinor(rootPc) {
  return mod(rootPc + 9, 12);
}
export function relativeMajor(rootPc) {
  return mod(rootPc + 3, 12);
}
export function parallelMode(rootPc, mode) {
  return { rootPc: mod(rootPc, 12), mode };
}
export function characteristicTone(mode) {
  const tones = {
    dorian: 9, phrygian: 1, lydian: 6, mixolydian: 10,
    aeolian: 8, locrian: 6, ionian: 11,
  };
  return tones[mode] ?? null;
}
export function degreeName(degree) {
  return DEGREE_NAMES[mod(degree, 7)];
}
export function degreeFunction(degree) {
  return DEGREE_FUNCTION[mod(degree, 7)];
}
export function stableDegrees(name = "major") {
  if (name === "minorPentatonic" || name === "blues") return [0, 2, 4];
  return [0, 2, 4];
}
export function tensionDegrees(name = "major") {
  const length = getScale(name).length;
  return Array.from({ length }, (_, i) => i).filter((i) => ![0, 2, 4].includes(i));
}
export function scaleTension(note, root = 0, name = "major") {
  const degree = midiToDegree(note, rootToPc(root) + 60, name);
  if (degree === null) return 1;
  const index = mod(degree, getScale(name).length);
  if (index === 0) return 0;
  if ([2, 4].includes(index)) return 0.15;
  if ([1, 5].includes(index)) return 0.45;
  return 0.7;
}
export function availableTensions(chordRootPc, scaleRoot, scaleName) {
  return scalePitchClasses(scaleRoot, scaleName)
    .map((pc) => mod(pc - chordRootPc, 12))
    .filter((interval) => [2, 6, 9, 11].includes(interval))
    .sort((a, b) => a - b);
}
export function avoidNotes(chordRootPc, scaleRoot, scaleName) {
  return scalePitchClasses(scaleRoot, scaleName)
    .map((pc) => mod(pc - chordRootPc, 12))
    .filter((interval) => [1, 5, 8].includes(interval));
}
export function scaleFitsChord(chordPcs, scaleRoot, scaleName) {
  const pcs = new Set(scalePitchClasses(scaleRoot, scaleName));
  return chordPcs.every((pc) => pcs.has(mod(pc, 12)));
}
export function suggestScales(chordPcs, limit = 8) {
  const suggestions = [];
  for (const name of scaleNames()) {
    for (let root = 0; root < 12; root++) {
      if (scaleFitsChord(chordPcs, root, name)) {
        suggestions.push({ root, rootName: NOTE_NAMES[root], scale: name, size: SCALES[name].length });
      }
    }
  }
  suggestions.sort((a, b) => a.size - b.size || a.root - b.root);
  return suggestions.slice(0, limit);
}
export function commonScale(notesA, notesB) {
  const pcs = [...new Set([...notesA, ...notesB].map(pitchClass))];
  return suggestScales(pcs, 1)[0] ?? null;
}
export function scaleIntervalPattern(name) {
  const intervals = getScale(name);
  return intervals.map((value, i) => {
    const next = i + 1 < intervals.length ? intervals[i + 1] : intervals[0] + 12;
    return next - value;
  });
}
export function isSymmetricScale(name) {
  const pattern = scaleIntervalPattern(name);
  return pattern.every((step) => step === pattern[0]) ||
    ["diminished", "halfWholeDiminished", "wholeTone", "augmented"].includes(name);
}
export function transposeScale(root, name, semitones) {
  return { root: mod(rootToPc(root) + semitones, 12), scale: name };
}
export function scaleDegreeWeights(name = "major", tonicBias = 2.2) {
  return getScale(name).map((_, degree) => {
    if (degree === 0) return tonicBias;
    if (degree === 4) return 1.5;
    if (degree === 2) return 1.35;
    if (degree === 6) return 0.8;
    return 1;
  });
}
export function randomScaleNote(rng, rootMidi, name = "major", octaveSpan = 2) {
  const intervals = getScale(name);
  const degree = rng.weightedIndex(scaleDegreeWeights(name));
  const octave = rng.int(0, Math.max(0, octaveSpan - 1));
  return rootMidi + octave * 12 + intervals[degree];
}
export function scaleRun(rootMidi, name, length, direction = 1, startDegree = 0) {
  return Array.from({ length }, (_, i) => degreeToMidi(rootMidi, startDegree + i * direction, name));
}
export function describeScale(root, name) {
  const pcs = scalePitchClasses(root, name);
  return {
    root: NOTE_NAMES[rootToPc(root)],
    scale: name,
    pitchClasses: pcs,
    noteNames: pcs.map((pc) => NOTE_NAMES[pc]),
    pattern: scaleIntervalPattern(name),
    brightness: MODE_BRIGHTNESS[name] ?? null,
  };
}
