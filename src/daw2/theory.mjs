import { NOTE_NAMES, assertPitch, clampInt, noteName, pitchClass } from "./util.mjs";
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
  diminishedHalfWhole: [0, 1, 3, 4, 6, 7, 9, 10],
  diminishedWholeHalf: [0, 2, 3, 5, 6, 8, 9, 11],
  chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  hirajoshi: [0, 2, 3, 7, 8],
  inSen: [0, 1, 5, 7, 10],
  iwato: [0, 1, 5, 6, 10],
  hungarianMinor: [0, 2, 3, 6, 7, 8, 11],
  doubleHarmonic: [0, 1, 4, 5, 7, 8, 11],
  neapolitanMinor: [0, 1, 3, 5, 7, 8, 11],
  enigmatic: [0, 1, 4, 6, 8, 10, 11],
};
export const CHORD_TYPES = {
  maj: [0, 4, 7], min: [0, 3, 7], dim: [0, 3, 6], aug: [0, 4, 8],
  sus2: [0, 2, 7], sus4: [0, 5, 7], maj7: [0, 4, 7, 11], min7: [0, 3, 7, 10],
  dom7: [0, 4, 7, 10], dim7: [0, 3, 6, 9], halfDim7: [0, 3, 6, 10],
  minMaj7: [0, 3, 7, 11], aug7: [0, 4, 8, 10], maj6: [0, 4, 7, 9],
  min6: [0, 3, 7, 9], add9: [0, 4, 7, 14], minAdd9: [0, 3, 7, 14],
  maj9: [0, 4, 7, 11, 14], min9: [0, 3, 7, 10, 14], dom9: [0, 4, 7, 10, 14],
  dom11: [0, 4, 7, 10, 14, 17], maj11: [0, 4, 7, 11, 14, 17],
  min11: [0, 3, 7, 10, 14, 17], dom13: [0, 4, 7, 10, 14, 17, 21],
  power: [0, 7], quartal: [0, 5, 10], quintal: [0, 7, 14],
};
export const CHORD_SUFFIX = {
  maj: "", min: "m", dim: "dim", aug: "aug", sus2: "sus2", sus4: "sus4",
  maj7: "maj7", min7: "m7", dom7: "7", dim7: "dim7", halfDim7: "m7b5",
  minMaj7: "mMaj7", aug7: "aug7", maj6: "6", min6: "m6", add9: "add9",
  minAdd9: "madd9", maj9: "maj9", min9: "m9", dom9: "9", dom11: "11",
  maj11: "maj11", min11: "m11", dom13: "13", power: "5", quartal: "quartal", quintal: "quintal",
};
export const INTERVAL_NAMES = [
  "unison", "minor 2nd", "major 2nd", "minor 3rd", "major 3rd", "perfect 4th",
  "tritone", "perfect 5th", "minor 6th", "major 6th", "minor 7th", "major 7th", "octave",
];
export function scalePitchClasses(rootPc, scaleName) {
  const intervals = SCALES[scaleName];
  if (!intervals) throw new RangeError(`unknown scale "${scaleName}"`);
  return intervals.map((interval) => pitchClass(rootPc + interval));
}
export function isInScale(pitch, rootPc, scaleName) {
  return scalePitchClasses(rootPc, scaleName).includes(pitchClass(pitch));
}
export function scaleNotes(rootPitch, scaleName, octaves = 1, { includeTop = true } = {}) {
  const intervals = SCALES[scaleName];
  if (!intervals) throw new RangeError(`unknown scale "${scaleName}"`);
  const out = [];
  for (let octave = 0; octave < octaves; octave++) {
    for (const interval of intervals) {
      const pitch = rootPitch + octave * 12 + interval;
      if (pitch <= 127) out.push(pitch);
    }
  }
  if (includeTop) {
    const top = rootPitch + octaves * 12;
    if (top <= 127 && !out.includes(top)) out.push(top);
  }
  return out;
}
export function degreeToPitch(rootPitch, scaleName, degree) {
  const intervals = SCALES[scaleName];
  if (!intervals) throw new RangeError(`unknown scale "${scaleName}"`);
  const len = intervals.length;
  const octave = Math.floor(degree / len);
  const index = ((degree % len) + len) % len;
  return rootPitch + octave * 12 + intervals[index];
}
export function pitchToDegree(pitch, rootPc, scaleName) {
  const pcs = scalePitchClasses(rootPc, scaleName);
  const index = pcs.indexOf(pitchClass(pitch));
  if (index < 0) return null;
  const rootPitchApprox = pitch - pitchClass(pitch - rootPc);
  const octave = Math.round((rootPitchApprox - rootPc) / 12);
  return { degree: index, octave, name: ["tonic", "supertonic", "mediant", "subdominant", "dominant", "submediant", "leading"][index] ?? `degree ${index + 1}` };
}
export function snapPitchToScale(pitch, rootPc, scaleName, { direction = "nearest" } = {}) {
  if (isInScale(pitch, rootPc, scaleName)) return pitch;
  if (direction === "up") {
    for (let candidate = pitch + 1; candidate <= 127; candidate++) {
      if (isInScale(candidate, rootPc, scaleName)) return candidate;
    }
    return pitch;
  }
  if (direction === "down") {
    for (let candidate = pitch - 1; candidate >= 0; candidate--) {
      if (isInScale(candidate, rootPc, scaleName)) return candidate;
    }
    return pitch;
  }
  for (let distance = 1; distance <= 6; distance++) {
    if (pitch - distance >= 0 && isInScale(pitch - distance, rootPc, scaleName)) return pitch - distance;
    if (pitch + distance <= 127 && isInScale(pitch + distance, rootPc, scaleName)) return pitch + distance;
  }
  return pitch;
}
export function foldToScale(notes, rootPc, scaleName, options = {}) {
  return notes.map((note) => ({ ...note, pitch: snapPitchToScale(note.pitch, rootPc, scaleName, options) }));
}
export function foldPitchRange(pitch, low, high) {
  if (low > high) throw new RangeError("foldPitchRange: low must not exceed high");
  let folded = pitch;
  while (folded < low) folded += 12;
  while (folded > high) folded -= 12;
  return clampInt(folded, 0, 127);
}
export function buildChord(rootPitch, chordType, { inversion = 0, octaveShift = 0, drop = null } = {}) {
  const intervals = CHORD_TYPES[chordType];
  if (!intervals) throw new RangeError(`unknown chord type "${chordType}"`);
  let pitches = intervals.map((interval) => rootPitch + interval + octaveShift * 12);
  const inv = ((inversion % pitches.length) + pitches.length) % pitches.length;
  for (let i = 0; i < inv; i++) {
    pitches[i] += 12;
  }
  pitches = pitches.sort((a, b) => a - b);
  if (drop === 2 && pitches.length >= 4) pitches[pitches.length - 2] -= 12;
  if (drop === 3 && pitches.length >= 4) pitches[pitches.length - 3] -= 12;
  return pitches.sort((a, b) => a - b).filter((pitch) => pitch >= 0 && pitch <= 127);
}
export function invertChord(pitches, inversion) {
  const sorted = [...pitches].sort((a, b) => a - b);
  if (sorted.length === 0) return [];
  const inv = ((inversion % sorted.length) + sorted.length) % sorted.length;
  const out = [...sorted];
  for (let i = 0; i < inv; i++) out[i] += 12;
  return out.sort((a, b) => a - b);
}
export function chordInversionOf(pitches, rootPc) {
  const sorted = [...pitches].sort((a, b) => a - b);
  if (sorted.length === 0) return -1;
  const bassPc = pitchClass(sorted[0]);
  const uniquePcs = [...new Set(sorted.map(pitchClass))];
  const rootIndex = uniquePcs.indexOf(pitchClass(rootPc));
  if (rootIndex < 0) return -1;
  const bassIndex = uniquePcs.indexOf(bassPc);
  return (bassIndex - rootIndex + uniquePcs.length) % uniquePcs.length;
}
export function detectChord(pitches) {
  const uniquePcs = [...new Set(pitches.map(pitchClass))].sort((a, b) => a - b);
  if (uniquePcs.length < 2) return null;
  const bassPc = pitches.length ? pitchClass(Math.min(...pitches)) : uniquePcs[0];
  let best = null;
  for (const rootPc of uniquePcs) {
    const relative = uniquePcs.map((pc) => pitchClass(pc - rootPc)).sort((a, b) => a - b);
    for (const [type, intervals] of Object.entries(CHORD_TYPES)) {
      const chordPcs = [...new Set(intervals.map((interval) => pitchClass(interval)))].sort((a, b) => a - b);
      const exact = chordPcs.length === relative.length && chordPcs.every((pc, i) => pc === relative[i]);
      const subset = relative.every((pc) => chordPcs.includes(pc));
      const missing = chordPcs.filter((pc) => !relative.includes(pc)).length;
      let score = -1;
      if (exact) score = 100 - chordPcs.length;
      else if (subset && missing === 1 && relative.length >= 3) score = 60 - chordPcs.length;
      if (score > (best?.score ?? -1)) {
        const inversion = chordInversionOf(pitches, rootPc);
        best = {
          rootPc, rootName: NOTE_NAMES[rootPc], type,
          name: NOTE_NAMES[rootPc] + (CHORD_SUFFIX[type] ?? type),
          inversion, bassPc, bassName: NOTE_NAMES[bassPc],
          exact, score, pitchClasses: uniquePcs,
        };
        if (inversion > 0) best.name += `/${NOTE_NAMES[bassPc]}`;
      }
    }
  }
  return best;
}
export function detectChordsAtTick(notes, tick) {
  const active = notes.filter((note) => note.start <= tick && tick < note.start + note.duration);
  return { notes: active, chord: detectChord(active.map((note) => note.pitch)) };
}
export function chordProgression(rootPitch, scaleName, degrees, chordType = "maj") {
  return degrees.map((degree) => {
    const root = degreeToPitch(rootPitch, scaleName, degree);
    return { degree, root, pitches: buildChord(root, chordType), name: detectChord(buildChord(root, chordType))?.name ?? noteName(root) };
  });
}
export function diatonicChords(rootPitch, scaleName = "major", { seventh = false } = {}) {
  const intervals = SCALES[scaleName];
  if (!intervals) throw new RangeError(`unknown scale "${scaleName}"`);
  const roman = ["I", "II", "III", "IV", "V", "VI", "VII"];
  return intervals.map((interval, degree) => {
    const root = rootPitch + interval;
    const third = degreeToPitch(rootPitch, scaleName, degree + 2) - root;
    const fifth = degreeToPitch(rootPitch, scaleName, degree + 4) - root;
    let type = "maj";
    if (third === 3 && fifth === 6) type = "dim";
    else if (third === 3) type = "min";
    else if (third === 4 && fifth === 8) type = "aug";
    if (seventh) {
      const seventhInterval = degreeToPitch(rootPitch, scaleName, degree + 6) - root;
      if (type === "maj" && seventhInterval === 11) type = "maj7";
      else if (type === "maj" && seventhInterval === 10) type = "dom7";
      else if (type === "min" && seventhInterval === 10) type = "min7";
      else if (type === "dim" && seventhInterval === 10) type = "halfDim7";
      else if (type === "dim" && seventhInterval === 9) type = "dim7";
    }
    const pitches = buildChord(root, type);
    let numeral = roman[degree] ?? `${degree + 1}`;
    if (type.startsWith("min") || type === "dim" || type === "halfDim7" || type === "dim7") numeral = numeral.toLowerCase();
    if (type === "dim" || type === "dim7") numeral += "°";
    if (type === "aug") numeral += "+";
    return { degree, roman: numeral, root, type, pitches, name: NOTE_NAMES[pitchClass(root)] + (CHORD_SUFFIX[type] ?? "") };
  });
}
export function voiceLead(previousPitches, targetPitches) {
  const prev = [...previousPitches].sort((a, b) => a - b);
  const target = [...targetPitches].sort((a, b) => a - b);
  if (prev.length === 0 || target.length === 0) return target;
  const candidates = [];
  for (let inversion = 0; inversion < target.length; inversion++) {
    for (const shift of [-12, 0, 12]) {
      const voiced = invertChord(target, inversion).map((pitch) => pitch + shift);
      if (voiced.some((pitch) => pitch < 0 || pitch > 127)) continue;
      let cost = 0;
      const count = Math.max(prev.length, voiced.length);
      for (let i = 0; i < count; i++) {
        const from = prev[Math.min(i, prev.length - 1)];
        const to = voiced[Math.min(i, voiced.length - 1)];
        cost += Math.abs(to - from);
      }
      candidates.push({ pitches: voiced, cost, inversion, shift });
    }
  }
  candidates.sort((a, b) => a.cost - b.cost);
  return candidates[0].pitches;
}
export function intervalBetween(pitchA, pitchB) {
  const semitones = pitchB - pitchA;
  const abs = Math.abs(semitones);
  const octaves = Math.floor(abs / 12);
  const simple = abs % 12;
  const base = simple === 0 && abs > 0 ? "octave" : INTERVAL_NAMES[simple];
  return { semitones, simple, octaves, name: octaves > 1 ? `${base} + ${octaves - (simple === 0 ? 1 : 0)} octaves` : base, consonant: [0, 3, 4, 7, 8, 9].includes(simple) };
}
export function transposePitchClassSet(pcs, semitones) {
  return pcs.map((pc) => pitchClass(pc + semitones));
}
export function keySignatureFor(rootPc, mode = "major") {
  const majorOrder = [0, 7, 2, 9, 4, 11, 6, 1, 8, 3, 10, 5];
  const minorOrder = [9, 4, 11, 6, 1, 8, 3, 10, 5, 0, 7, 2];
  const order = mode === "minor" ? minorOrder : majorOrder;
  const index = order.indexOf(pitchClass(rootPc));
  const sharpsFlats = index <= 6 ? index : index - 12;
  return { sharpsFlats, minor: mode === "minor", rootName: NOTE_NAMES[pitchClass(rootPc)] };
}
export function circleOfFifthsDistance(pcA, pcB) {
  const diff = pitchClass((pcB - pcA) * 7);
  return diff > 6 ? diff - 12 : diff;
}
export function guessKey(notes) {
  const counts = new Array(12).fill(0);
  let total = 0;
  for (const note of notes) {
    const weight = (note.duration ?? 1) * ((note.velocity ?? 100) / 100);
    counts[pitchClass(note.pitch)] += weight;
    total += weight;
  }
  if (total === 0) return null;
  const majorProfile = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
  const minorProfile = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
  let best = null;
  for (let rootPc = 0; rootPc < 12; rootPc++) {
    for (const [mode, profile] of [["major", majorProfile], ["minor", minorProfile]]) {
      let correlation = 0;
      for (let pc = 0; pc < 12; pc++) correlation += counts[pc] * profile[pitchClass(pc - rootPc)];
      if (!best || correlation > best.score) {
        best = { rootPc, rootName: NOTE_NAMES[rootPc], mode, scale: mode === "major" ? "major" : "minor", score: correlation };
      }
    }
  }
  return best;
}
export function harmonizePitch(pitch, rootPc, scaleName, degreeOffset = 2) {
  const degreeInfo = pitchToDegree(snapPitchToScale(pitch, rootPc, scaleName), rootPc, scaleName);
  if (!degreeInfo) return pitch;
  const rootPitch = pitch - pitchClass(pitch - rootPc);
  return degreeToPitch(rootPitch, scaleName, degreeInfo.degree + degreeOffset) + (degreeInfo.octave - Math.round((rootPitch - rootPc) / 12)) * 0;
}
export function arpeggioPitches(rootPitch, chordType, octaves = 2, pattern = "up") {
  const base = buildChord(rootPitch, chordType);
  const expanded = [];
  for (let octave = 0; octave < octaves; octave++) {
    for (const pitch of base) {
      const shifted = pitch + octave * 12;
      if (shifted <= 127) expanded.push(shifted);
    }
  }
  if (pattern === "down") return expanded.reverse();
  if (pattern === "upDown") return [...expanded, ...[...expanded].reverse().slice(1, -1)];
  if (pattern === "downUp") {
    const down = [...expanded].reverse();
    return [...down, ...expanded.slice(1, -1)];
  }
  return expanded;
}
export function assertScaleName(scaleName) {
  if (!SCALES[scaleName]) throw new RangeError(`unknown scale "${scaleName}"`);
  return scaleName;
}
export function assertChordType(chordType) {
  if (!CHORD_TYPES[chordType]) throw new RangeError(`unknown chord type "${chordType}"`);
  return chordType;
}
export function pitchRangeOf(notes) {
  if (notes.length === 0) return null;
  const pitches = notes.map((note) => note.pitch);
  return { low: Math.min(...pitches), high: Math.max(...pitches), span: Math.max(...pitches) - Math.min(...pitches) };
}
