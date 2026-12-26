import { mod } from "./theory.mjs";
import { diatonicChords, chordSymbol, romanNumeral, parseRoman, chordTension, secondaryDominant, tritoneSubstitution } from "./chords.mjs";
import { getScale, rootToPc, degreeFunction } from "./scales.mjs";
export const FUNCTIONAL_TRANSITIONS = {
  tonic: { tonic: 0.25, predominant: 0.4, dominant: 0.35 },
  predominant: { tonic: 0.1, predominant: 0.2, dominant: 0.7 },
  dominant: { tonic: 0.75, predominant: 0.05, dominant: 0.2 },
};
export const DEGREE_TRANSITIONS = [
  [0.08, 0.16, 0.1, 0.24, 0.22, 0.16, 0.04],
  [0.05, 0.05, 0.05, 0.15, 0.55, 0.05, 0.1],
  [0.2, 0.1, 0.05, 0.2, 0.1, 0.3, 0.05],
  [0.18, 0.18, 0.05, 0.05, 0.42, 0.07, 0.05],
  [0.62, 0.03, 0.05, 0.03, 0.05, 0.2, 0.02],
  [0.12, 0.24, 0.08, 0.3, 0.16, 0.05, 0.05],
  [0.72, 0.03, 0.12, 0.03, 0.05, 0.03, 0.02],
];
export const PROGRESSION_TEMPLATES = {
  pop: ["I", "V", "vi", "IV"],
  popAlt: ["vi", "IV", "I", "V"],
  dooWop: ["I", "vi", "IV", "V"],
  jazz251: ["ii7", "V7", "Imaj7"],
  jazzTurnaround: ["Imaj7", "vi7", "ii7", "V7"],
  minorJazz: ["iiø", "V7", "i"],
  andalusian: ["i", "VII", "VI", "V"],
  pachelbel: ["I", "V", "vi", "iii", "IV", "I", "IV", "V"],
  royalRoad: ["IVmaj7", "V7", "iii7", "vi7"],
  lofi: ["Imaj7", "iii7", "vi7", "IVmaj7"],
  techno: ["i", "i", "VI", "VII"],
  chiptune: ["I", "IV", "V", "I"],
  blues: ["I7", "I7", "I7", "I7", "IV7", "IV7", "I7", "I7", "V7", "IV7", "I7", "V7"],
  folk: ["I", "IV", "I", "V"],
  epic: ["i", "VI", "III", "VII"],
  sad: ["vi", "IV", "I", "V"],
  dreamy: ["Imaj7", "IVmaj7", "vi7", "iii7"],
  funk: ["i7", "i7", "IV7", "i7"],
  modal: ["i", "bVII", "i", "bVII"],
  circle: ["iii7", "vi7", "ii7", "V7", "Imaj7"],
};
export const CADENCES = {
  perfectAuthentic: ["V", "I"],
  imperfectAuthentic: ["V", "vi"],
  plagal: ["IV", "I"],
  half: ["I", "V"],
  deceptive: ["V", "vi"],
  phrygianHalf: ["iv", "V"],
  jazz: ["ii7", "V7", "Imaj7"],
  minor: ["iiø", "V7", "i"],
};
export function chordFromDegree(keyRoot, scaleName, degree, sevenths = false) {
  const chords = diatonicChords(keyRoot, scaleName, sevenths);
  const chord = chords[mod(degree, chords.length)];
  return {
    ...chord, degree: mod(degree, chords.length),
    roman: romanNumeral(degree, chord.quality, scaleName),
    function: degreeFunction(degree),
    tension: chordTension(chord.quality),
  };
}
export function progressionFromTemplate(name, keyRoot = 0, scaleName = "major", sevenths = false) {
  const template = PROGRESSION_TEMPLATES[name];
  if (!template) throw new RangeError(`unknown progression ${name}`);
  return template.map((roman) => chordFromRomanInKey(roman, keyRoot, scaleName, sevenths));
}
export function chordFromRomanInKey(roman, keyRoot = 0, scaleName = "major", sevenths = false) {
  const parsed = parseRoman(roman);
  const scale = getScale(scaleName);
  const rootPc = mod(rootToPc(keyRoot) + scale[mod(parsed.degree, scale.length)] + parsed.accidental, 12);
  let quality = parsed.quality;
  if (sevenths && quality === "major") quality = parsed.degree === 4 ? "dominant7" : "major7";
  if (sevenths && quality === "minor") quality = "minor7";
  return {
    degree: parsed.degree, rootPc, quality, roman,
    symbol: chordSymbol(rootPc, quality),
    function: degreeFunction(parsed.degree),
    tension: chordTension(quality),
  };
}
export function nextDegree(rng, currentDegree, options = {}) {
  const weights = [...DEGREE_TRANSITIONS[mod(currentDegree, 7)]];
  if (options.tension !== undefined) {
    weights[4] *= 0.5 + options.tension;
    weights[6] *= 0.4 + options.tension;
    weights[0] *= 1.4 - options.tension * 0.7;
  }
  if (options.avoidRepeat) weights[mod(currentDegree, 7)] *= 0.25;
  if (options.finalBar) {
    weights[0] *= 4;
    weights[4] *= 0.4;
  }
  return rng.weightedIndex(weights);
}
export function generateProgression(rng, options = {}) {
  const {
    length = 8, keyRoot = 0, scaleName = "major", sevenths = false,
    startDegree = 0, endOnTonic = true, tensionCurve = null, template = null,
  } = options;
  if (template) {
    const base = progressionFromTemplate(template, keyRoot, scaleName, sevenths);
    return Array.from({ length }, (_, i) => ({ ...base[i % base.length] }));
  }
  const chords = [];
  let degree = startDegree;
  for (let i = 0; i < length; i++) {
    if (i === length - 1 && endOnTonic) degree = 0;
    else if (i === length - 2 && endOnTonic && length > 2) degree = rng.bool(0.75) ? 4 : 3;
    chords.push(chordFromDegree(keyRoot, scaleName, degree, sevenths));
    const tension = tensionCurve ? tensionCurve(i / Math.max(1, length - 1)) : undefined;
    degree = nextDegree(rng, degree, { tension, avoidRepeat: true });
  }
  return chords;
}
export function functionalProgression(rng, length = 8, keyRoot = 0, scaleName = "major") {
  const byFunction = { tonic: [0, 2, 5], predominant: [1, 3], dominant: [4, 6] };
  let current = "tonic";
  const chords = [];
  for (let i = 0; i < length; i++) {
    if (i === length - 1) current = "tonic";
    const degree = i === length - 1 ? 0 : rng.pick(byFunction[current]);
    chords.push(chordFromDegree(keyRoot, scaleName, degree, true));
    const transitions = FUNCTIONAL_TRANSITIONS[current];
    current = rng.weighted(Object.keys(transitions), Object.values(transitions));
  }
  return chords;
}
export function markovChordProgression(rng, training, length, keyRoot = 0, scaleName = "major") {
  const transitions = new Map();
  const degrees = training.map((item) =>
    typeof item === "number" ? item : parseRoman(item).degree);
  for (let i = 0; i + 1 < degrees.length; i++) {
    if (!transitions.has(degrees[i])) transitions.set(degrees[i], []);
    transitions.get(degrees[i]).push(degrees[i + 1]);
  }
  let degree = degrees[0] ?? 0;
  const chords = [];
  for (let i = 0; i < length; i++) {
    chords.push(chordFromDegree(keyRoot, scaleName, degree, true));
    const options = transitions.get(degree);
    degree = options?.length ? rng.pick(options) : nextDegree(rng, degree);
  }
  return chords;
}
export function addSecondaryDominants(rng, chords, probability = 0.25) {
  const out = [];
  for (const chord of chords) {
    if (chord.degree !== 0 && rng.bool(probability)) {
      const secondary = secondaryDominant(chord.degree, 0);
      const rootPc = mod(chord.rootPc + 7, 12);
      out.push({
        degree: chord.degree, rootPc, quality: "dominant7",
        symbol: chordSymbol(rootPc, "dominant7"),
        roman: `V/${chord.roman}`, function: "dominant",
        tension: 0.8, secondary: true, targetSymbol: chord.symbol,
      });
      void secondary;
    }
    out.push(chord);
  }
  return out;
}
export function applyTritoneSubstitutions(rng, chords, probability = 0.2) {
  return chords.map((chord) => {
    if (chord.quality === "dominant7" && rng.bool(probability)) {
      const sub = tritoneSubstitution(chord);
      return { ...chord, rootPc: sub.rootPc, symbol: sub.symbol, roman: "subV", substituted: true };
    }
    return chord;
  });
}
export function addBorrowedChords(rng, chords, keyRoot = 0, probability = 0.15) {
  return chords.map((chord) => {
    if (!rng.bool(probability)) return chord;
    const borrowedDegree = rng.pick([3, 5, 6]);
    const minorChords = diatonicChords(keyRoot, "minor", true);
    const borrowed = minorChords[borrowedDegree];
    return {
      ...borrowed, degree: borrowedDegree, roman: chord.roman,
      function: degreeFunction(borrowedDegree), borrowed: true,
      tension: chordTension(borrowed.quality),
    };
  });
}
export function cadenceChords(type, keyRoot = 0, scaleName = "major") {
  const template = CADENCES[type];
  if (!template) throw new RangeError(`unknown cadence ${type}`);
  return template.map((roman) => chordFromRomanInKey(roman, keyRoot, scaleName));
}
export function detectCadence(chords) {
  if (chords.length < 2) return null;
  const last = chords[chords.length - 1];
  const previous = chords[chords.length - 2];
  if (previous.degree === 4 && last.degree === 0) return "perfectAuthentic";
  if (previous.degree === 4 && last.degree === 5) return "deceptive";
  if (previous.degree === 3 && last.degree === 0) return "plagal";
  if (last.degree === 4) return "half";
  return null;
}
export function harmonicRhythm(chords, beatsPerChord = 4, startBeat = 0) {
  return chords.map((chord, i) => ({
    ...chord, start: startBeat + i * beatsPerChord, duration: beatsPerChord,
  }));
}
export function harmonicTension(chords) {
  return chords.map((chord, i) => {
    const base = chord.tension ?? chordTension(chord.quality);
    const dominantBoost = chord.function === "dominant" ? 0.15 : 0;
    const position = chords.length > 1 ? i / (chords.length - 1) : 0;
    return Math.min(1, base * 0.8 + dominantBoost + Math.sin(position * Math.PI) * 0.1);
  });
}
export function modulationPath(fromRoot, toRoot) {
  const diff = mod(toRoot - fromRoot, 12);
  const fifths = mod(diff * 7, 12);
  const signed = fifths > 6 ? fifths - 12 : fifths;
  return {
    semitones: diff, fifths: signed,
    direction: signed > 0 ? "sharp" : signed < 0 ? "flat" : "same",
    pivotDegrees: diff === 7 ? [0, 4] : diff === 5 ? [0, 3] : [0],
  };
}
export function pivotChords(fromRoot, fromScale, toRoot, toScale) {
  const from = diatonicChords(fromRoot, fromScale, true);
  const to = diatonicChords(toRoot, toScale, true);
  const pivots = [];
  for (const chord of from) {
    const match = to.find((other) =>
      other.rootPc === chord.rootPc && other.quality === chord.quality);
    if (match) pivots.push({ chord, fromDegree: chord.degree, toDegree: match.degree });
  }
  return pivots;
}
export function analyzeProgression(chords) {
  const functions = chords.map((chord) => chord.function ?? degreeFunction(chord.degree ?? 0));
  return {
    length: chords.length,
    symbols: chords.map((chord) => chord.symbol),
    romans: chords.map((chord) => chord.roman),
    functions,
    cadence: detectCadence(chords),
    averageTension: harmonicTension(chords).reduce((a, b) => a + b, 0) / Math.max(1, chords.length),
    dominantCount: functions.filter((fn) => fn === "dominant").length,
    tonicCount: functions.filter((fn) => fn === "tonic").length,
  };
}
export function progressionToString(chords) {
  return chords.map((chord) => chord.symbol).join(" | ");
}
export function transposeProgression(chords, semitones) {
  return chords.map((chord) => {
    const rootPc = mod(chord.rootPc + semitones, 12);
    return { ...chord, rootPc, symbol: chordSymbol(rootPc, chord.quality) };
  });
}
export function reharmonize(rng, chords, style = "jazz") {
  if (style === "jazz") {
    return applyTritoneSubstitutions(rng, addSecondaryDominants(rng, chords, 0.3), 0.25);
  }
  if (style === "modal") {
    return chords.map((chord) => ({ ...chord, quality: chord.degree === 0 ? "minor7" : chord.quality }));
  }
  return chords.map((chord) => ({ ...chord }));
}
export function loopProgression(chords, repeats) {
  return Array.from({ length: repeats }, () => chords.map((c) => ({ ...c }))).flat();
}
