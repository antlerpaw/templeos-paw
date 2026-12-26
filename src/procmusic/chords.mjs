import { mod, pitchClass, clampMidi, NOTE_NAMES, uniquePitchClasses } from "./theory.mjs";
import { getScale, rootToPc } from "./scales.mjs";
export const CHORD_QUALITIES = {
  major: { intervals: [0, 4, 7], symbol: "", family: "major" },
  minor: { intervals: [0, 3, 7], symbol: "m", family: "minor" },
  diminished: { intervals: [0, 3, 6], symbol: "dim", family: "diminished" },
  augmented: { intervals: [0, 4, 8], symbol: "aug", family: "augmented" },
  sus2: { intervals: [0, 2, 7], symbol: "sus2", family: "suspended" },
  sus4: { intervals: [0, 5, 7], symbol: "sus4", family: "suspended" },
  power: { intervals: [0, 7], symbol: "5", family: "power" },
  major7: { intervals: [0, 4, 7, 11], symbol: "maj7", family: "major" },
  dominant7: { intervals: [0, 4, 7, 10], symbol: "7", family: "dominant" },
  minor7: { intervals: [0, 3, 7, 10], symbol: "m7", family: "minor" },
  minorMajor7: { intervals: [0, 3, 7, 11], symbol: "mMaj7", family: "minor" },
  halfDiminished7: { intervals: [0, 3, 6, 10], symbol: "m7b5", family: "diminished" },
  diminished7: { intervals: [0, 3, 6, 9], symbol: "dim7", family: "diminished" },
  augmented7: { intervals: [0, 4, 8, 10], symbol: "aug7", family: "augmented" },
  major6: { intervals: [0, 4, 7, 9], symbol: "6", family: "major" },
  minor6: { intervals: [0, 3, 7, 9], symbol: "m6", family: "minor" },
  add9: { intervals: [0, 4, 7, 14], symbol: "add9", family: "major" },
  minorAdd9: { intervals: [0, 3, 7, 14], symbol: "madd9", family: "minor" },
  dominant9: { intervals: [0, 4, 7, 10, 14], symbol: "9", family: "dominant" },
  major9: { intervals: [0, 4, 7, 11, 14], symbol: "maj9", family: "major" },
  minor9: { intervals: [0, 3, 7, 10, 14], symbol: "m9", family: "minor" },
  dominant11: { intervals: [0, 4, 7, 10, 14, 17], symbol: "11", family: "dominant" },
  minor11: { intervals: [0, 3, 7, 10, 14, 17], symbol: "m11", family: "minor" },
  major13: { intervals: [0, 4, 7, 11, 14, 21], symbol: "maj13", family: "major" },
  dominant13: { intervals: [0, 4, 7, 10, 14, 21], symbol: "13", family: "dominant" },
  minor13: { intervals: [0, 3, 7, 10, 14, 21], symbol: "m13", family: "minor" },
  dominant7sus4: { intervals: [0, 5, 7, 10], symbol: "7sus4", family: "suspended" },
  lydian: { intervals: [0, 4, 7, 11, 14, 18], symbol: "maj7#11", family: "major" },
  altered: { intervals: [0, 4, 10, 13, 15, 20], symbol: "7alt", family: "dominant" },
  quartal: { intervals: [0, 5, 10, 15], symbol: "quartal", family: "quartal" },
  cluster: { intervals: [0, 2, 4, 7], symbol: "cluster", family: "cluster" },
};
export const EXTENSIONS = {
  b9: 13, "9": 14, "#9": 15, "11": 17, "#11": 18,
  b13: 20, "13": 21, b5: 6, "#5": 8,
};
export function qualityNames() {
  return Object.keys(CHORD_QUALITIES);
}
export function getQuality(quality) {
  const found = CHORD_QUALITIES[quality];
  if (!found) throw new RangeError(`unknown chord quality ${quality}`);
  return found;
}
export function buildChord(rootMidi = 60, quality = "major", options = {}) {
  const { inversion = 0, extensions = [], omit = [], octaveDoubling = false } = options;
  let intervals = [...getQuality(quality).intervals];
  for (const extension of extensions) {
    const interval = EXTENSIONS[extension];
    if (interval === undefined) throw new RangeError(`unknown extension ${extension}`);
    if (!intervals.includes(interval)) intervals.push(interval);
  }
  intervals = intervals.filter((interval) => !omit.includes(interval));
  intervals.sort((a, b) => a - b);
  let notes = intervals.map((interval) => rootMidi + interval);
  notes = invertChord(notes, inversion);
  if (octaveDoubling && notes.length) notes.push(notes[0] + 12);
  return notes.map(clampMidi);
}
export function chordPitchClasses(root, quality = "major") {
  const rootPc = rootToPc(root);
  return getQuality(quality).intervals.map((interval) => mod(rootPc + interval, 12));
}
export function chordSymbol(root, quality = "major", bassPc = null) {
  const rootPc = rootToPc(root);
  const base = `${NOTE_NAMES[rootPc]}${getQuality(quality).symbol}`;
  if (bassPc === null || mod(bassPc, 12) === rootPc) return base;
  return `${base}/${NOTE_NAMES[mod(bassPc, 12)]}`;
}
export function invertChord(notes, inversion = 0) {
  if (!notes.length) return [];
  const sorted = [...notes].sort((a, b) => a - b);
  const turns = mod(inversion, sorted.length);
  const out = [...sorted];
  for (let i = 0; i < turns; i++) {
    out.push(out.shift() + 12);
  }
  return out.sort((a, b) => a - b);
}
export function inversionName(inversion) {
  return ["root position", "first inversion", "second inversion", "third inversion"][inversion] ??
    `inversion ${inversion}`;
}
export function dropVoicing(notes, drop = 2) {
  const sorted = [...notes].sort((a, b) => a - b);
  if (drop < 1 || drop > sorted.length) throw new RangeError("drop out of range");
  sorted[sorted.length - drop] -= 12;
  return sorted.sort((a, b) => a - b);
}
export function openVoicing(notes) {
  return notes.map((note, i) => i % 2 === 1 ? note + 12 : note).sort((a, b) => a - b);
}
export function shellVoicing(rootMidi, quality = "major") {
  const intervals = getQuality(quality).intervals;
  const third = intervals.find((interval) => [3, 4, 5].includes(interval));
  const seventh = intervals.find((interval) => [9, 10, 11].includes(mod(interval, 12)) && interval >= 9);
  return [rootMidi, third !== undefined ? rootMidi + third : null,
    seventh !== undefined ? rootMidi + seventh : null].filter((note) => note !== null);
}
export function rootlessVoicing(rootMidi, quality = "major") {
  return buildChord(rootMidi, quality).slice(1);
}
export function guideTones(rootMidi, quality = "major") {
  const notes = buildChord(rootMidi, quality);
  return notes.filter((note) => [3, 4, 10, 11].includes(mod(note - rootMidi, 12)));
}
export function chordTonesInRange(root, quality, low, high) {
  const pcs = new Set(chordPitchClasses(root, quality));
  const notes = [];
  for (let note = low; note <= high; note++) {
    if (pcs.has(pitchClass(note))) notes.push(note);
  }
  return notes;
}
export function identifyChord(notes) {
  const pcs = uniquePitchClasses(notes);
  if (!pcs.length) return null;
  const bassPc = pitchClass(Math.min(...notes));
  let best = null;
  for (let root = 0; root < 12; root++) {
    for (const quality of qualityNames()) {
      const chordPcs = chordPitchClasses(root, quality);
      const exact = chordPcs.length === pcs.length && chordPcs.every((pc) => pcs.includes(pc));
      const subset = pcs.every((pc) => chordPcs.includes(pc));
      const score = exact ? 100 : subset ? 60 - (chordPcs.length - pcs.length) * 5 : 0;
      const bassBonus = bassPc === root ? 3 : 0;
      if (score + bassBonus > (best?.score ?? -1)) {
        best = { root, rootName: NOTE_NAMES[root], quality, symbol: chordSymbol(root, quality, bassPc), score: score + bassBonus, exact };
      }
    }
  }
  return best?.score > 0 ? best : null;
}
export function diatonicChords(root = 0, scaleName = "major", sevenths = false) {
  const intervals = getScale(scaleName);
  const rootPc = rootToPc(root);
  return intervals.map((interval, degree) => {
    const chordRootPc = mod(rootPc + interval, 12);
    const third = mod(intervals[mod(degree + 2, intervals.length)] +
      12 * Math.floor((degree + 2) / intervals.length) - interval, 12);
    const fifth = mod(intervals[mod(degree + 4, intervals.length)] +
      12 * Math.floor((degree + 4) / intervals.length) - interval, 12);
    const seventhInterval = mod(intervals[mod(degree + 6, intervals.length)] +
      12 * Math.floor((degree + 6) / intervals.length) - interval, 12);
    let quality = "major";
    if (third === 3 && fifth === 7) quality = "minor";
    if (third === 3 && fifth === 6) quality = "diminished";
    if (third === 4 && fifth === 8) quality = "augmented";
    if (sevenths) {
      if (quality === "major" && seventhInterval === 11) quality = "major7";
      else if (quality === "major" && seventhInterval === 10) quality = "dominant7";
      else if (quality === "minor" && seventhInterval === 10) quality = "minor7";
      else if (quality === "minor" && seventhInterval === 11) quality = "minorMajor7";
      else if (quality === "diminished" && seventhInterval === 10) quality = "halfDiminished7";
      else if (quality === "diminished" && seventhInterval === 9) quality = "diminished7";
    }
    return {
      degree, rootPc: chordRootPc, rootName: NOTE_NAMES[chordRootPc], quality,
      symbol: chordSymbol(chordRootPc, quality),
      pitchClasses: chordPitchClasses(chordRootPc, quality),
    };
  });
}
export function romanNumeral(degree, quality, scaleName = "major") {
  const numerals = ["I", "II", "III", "IV", "V", "VI", "VII"];
  let numeral = numerals[mod(degree, 7)];
  const family = getQuality(quality).family;
  if (["minor", "diminished"].includes(family)) numeral = numeral.toLowerCase();
  if (family === "diminished") numeral += quality === "halfDiminished7" ? "ø" : "°";
  if (family === "augmented") numeral += "+";
  if (quality.includes("7") || quality === "dominant7") numeral += "7";
  if (scaleName === "minor" && degree === 6 && quality === "major") numeral = "VII";
  return numeral;
}
export function parseRoman(roman) {
  const match = /^([b#]?)([ivIV]+)(.*)$/.exec(String(roman).trim());
  if (!match) throw new RangeError(`invalid roman numeral ${roman}`);
  const values = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7 };
  const degree = values[match[2].toLowerCase()] - 1;
  if (degree < 0) throw new RangeError(`invalid roman numeral ${roman}`);
  const suffix = match[3] ?? "";
  const isMinor = match[2] === match[2].toLowerCase();
  let quality = isMinor ? "minor" : "major";
  if (suffix.includes("ø")) quality = "halfDiminished7";
  else if (suffix.includes("°") || suffix.includes("dim")) quality = suffix.includes("7") ? "diminished7" : "diminished";
  else if (suffix.includes("maj7")) quality = "major7";
  else if (suffix.includes("m7")) quality = "minor7";
  else if (suffix.includes("7")) quality = isMinor ? "minor7" : "dominant7";
  else if (suffix.includes("9")) quality = isMinor ? "minor9" : "dominant9";
  return { degree, quality, accidental: match[1] === "b" ? -1 : match[1] === "#" ? 1 : 0, suffix };
}
export function chordFromRoman(root, scaleName, roman, rootMidi = 60) {
  const parsed = parseRoman(roman);
  const scale = getScale(scaleName);
  const rootPc = rootToPc(root);
  const chordRootPc = mod(rootPc + scale[mod(parsed.degree, scale.length)] + parsed.accidental, 12);
  const base = rootMidi - mod(rootMidi, 12) + chordRootPc;
  const adjusted = base < rootMidi - 6 ? base + 12 : base;
  return {
    ...parsed, roman, rootPc: chordRootPc,
    symbol: chordSymbol(chordRootPc, parsed.quality),
    notes: buildChord(adjusted, parsed.quality),
  };
}
export function secondaryDominant(targetDegree, keyRoot = 0, scaleName = "major") {
  const chords = diatonicChords(keyRoot, scaleName);
  const target = chords[mod(targetDegree, chords.length)];
  const rootPc = mod(target.rootPc + 7, 12);
  return { rootPc, quality: "dominant7", symbol: chordSymbol(rootPc, "dominant7"), targetDegree };
}
export function tritoneSubstitution(chord) {
  const rootPc = mod(chord.rootPc + 6, 12);
  return { ...chord, rootPc, symbol: chordSymbol(rootPc, chord.quality ?? "dominant7"), substituted: true };
}
export function borrowedChord(degree, keyRoot = 0) {
  const minorChords = diatonicChords(keyRoot, "minor", true);
  return { ...minorChords[mod(degree, 7)], borrowed: true };
}
export function neapolitanChord(keyRoot = 0) {
  const rootPc = mod(keyRoot + 1, 12);
  return { rootPc, quality: "major", symbol: chordSymbol(rootPc, "major"), roman: "bII" };
}
export function augmentedSixthChord(keyRoot = 0) {
  const rootPc = mod(keyRoot + 8, 12);
  return { rootPc, quality: "dominant7", symbol: chordSymbol(rootPc, "dominant7"), roman: "Ger+6" };
}
export function chordTension(quality) {
  const tensions = {
    major: 0.1, minor: 0.2, major7: 0.25, minor7: 0.3, dominant7: 0.75,
    diminished: 0.85, diminished7: 0.95, halfDiminished7: 0.8, augmented: 0.7,
    sus4: 0.45, sus2: 0.4, altered: 1, dominant13: 0.65, minor9: 0.35,
  };
  return tensions[quality] ?? 0.5;
}
export function isDominantFunction(chord, keyRoot = 0) {
  return mod(chord.rootPc - keyRoot, 12) === 7 || chord.quality === "dominant7";
}
export function arpeggioNotes(rootMidi, quality, pattern = "up", octaves = 1) {
  let notes = [];
  for (let octave = 0; octave < octaves; octave++) {
    notes.push(...buildChord(rootMidi + octave * 12, quality));
  }
  notes.push(rootMidi + octaves * 12);
  if (pattern === "down") return notes.reverse();
  if (pattern === "upDown") return [...notes, ...notes.slice(1, -1).reverse()];
  if (pattern === "broken") {
    const out = [];
    for (let i = 0; i < notes.length; i += 2) out.push(notes[i]);
    for (let i = 1; i < notes.length; i += 2) out.push(notes[i]);
    return out;
  }
  if (pattern === "alberti") {
    const base = buildChord(rootMidi, quality);
    if (base.length >= 3) return [base[0], base[2], base[1], base[2]];
  }
  return notes;
}
export function voicingCandidates(rootMidi, quality, low = 48, high = 76) {
  const candidates = [];
  const base = buildChord(rootMidi, quality);
  for (let inversion = 0; inversion < base.length; inversion++) {
    for (const shift of [-12, 0, 12]) {
      const notes = invertChord(base, inversion).map((note) => note + shift);
      if (notes.every((note) => note >= low && note <= high)) candidates.push(notes);
      const dropped = dropVoicing(notes, Math.min(2, notes.length));
      if (dropped.every((note) => note >= low && note <= high)) candidates.push(dropped);
    }
  }
  const seen = new Set();
  return candidates.filter((notes) => {
    const key = notes.join(",");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
export function describeChord(root, quality) {
  return {
    root: NOTE_NAMES[rootToPc(root)], quality,
    symbol: chordSymbol(root, quality),
    pitchClasses: chordPitchClasses(root, quality),
    tension: chordTension(quality),
    family: getQuality(quality).family,
  };
}
