import { clamp, midiToFreq, midiToNoteName, noteNameToMidi } from "./util.mjs";
export const STRING_COUNT = 47;
export const DIATONIC_LETTERS = ["C", "D", "E", "F", "G", "A", "B"];
export const LETTER_SEMITONES = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
export const PEDAL_ORDER_LEFT = ["D", "C", "B"];
export const PEDAL_ORDER_RIGHT = ["E", "F", "G", "A"];
export const PEDAL_ORDER = [...PEDAL_ORDER_LEFT, ...PEDAL_ORDER_RIGHT];
export const PEDAL_POSITIONS = { flat: -1, natural: 0, sharp: 1 };
export const PEDAL_POSITION_NAMES = { "-1": "flat", 0: "natural", 1: "sharp" };
export const STRING_COLORS = { C: "red", F: "blue", other: "natural" };
export function stringLetter(index) {
  assertStringIndex(index);
  return DIATONIC_LETTERS[index % 7];
}
export function stringOctave(index) {
  assertStringIndex(index);
  return 1 + Math.floor(index / 7);
}
export function assertStringIndex(index) {
  if (!Number.isInteger(index) || index < 0 || index >= STRING_COUNT) {
    throw new RangeError("string index must be an integer in 0.." + (STRING_COUNT - 1));
  }
  return index;
}
export function baseMidiForString(index) {
  const letter = stringLetter(index);
  const octave = stringOctave(index);
  return (octave + 1) * 12 + LETTER_SEMITONES[letter];
}
export function defaultPedals(position = 0) {
  const pedals = {};
  for (const letter of DIATONIC_LETTERS) {
    pedals[letter] = normalizePedalPosition(position);
  }
  return pedals;
}
export function normalizePedalPosition(position) {
  if (typeof position === "string") {
    const key = position.toLowerCase();
    if (key === "flat" || key === "b" || key === "♭" || key === "-1") {
      return -1;
    }
    if (key === "natural" || key === "n" || key === "♮" || key === "0") {
      return 0;
    }
    if (key === "sharp" || key === "#" || key === "♯" || key === "1" || key === "+1") {
      return 1;
    }
    throw new RangeError("unknown pedal position: " + position);
  }
  if (position === -1 || position === 0 || position === 1) {
    return position;
  }
  throw new RangeError("pedal position must be -1, 0 or 1");
}
export function normalizePedals(pedals = {}) {
  const out = defaultPedals(0);
  for (const letter of DIATONIC_LETTERS) {
    if (pedals[letter] !== undefined) {
      out[letter] = normalizePedalPosition(pedals[letter]);
    }
    const lower = letter.toLowerCase();
    if (pedals[lower] !== undefined) {
      out[letter] = normalizePedalPosition(pedals[lower]);
    }
  }
  return out;
}
export function pedalAccidentalSymbol(position) {
  if (position < 0) {
    return "♭";
  }
  if (position > 0) {
    return "♯";
  }
  return "♮";
}
export function pedalAccidentalAscii(position) {
  if (position < 0) {
    return "b";
  }
  if (position > 0) {
    return "#";
  }
  return "";
}
export function stringMidi(index, pedals = defaultPedals(0)) {
  const normalized = normalizePedals(pedals);
  return baseMidiForString(index) + normalized[stringLetter(index)];
}
export function stringFreq(index, pedals = defaultPedals(0), a4 = 440) {
  return midiToFreq(stringMidi(index, pedals), a4);
}
export function stringName(index, pedals = defaultPedals(0)) {
  const normalized = normalizePedals(pedals);
  const letter = stringLetter(index);
  return letter + pedalAccidentalAscii(normalized[letter]) + String(stringOctave(index));
}
export function stringDisplayName(index, pedals = defaultPedals(0)) {
  const normalized = normalizePedals(pedals);
  const letter = stringLetter(index);
  return letter + pedalAccidentalSymbol(normalized[letter]) + String(stringOctave(index));
}
export function stringColor(index) {
  const letter = stringLetter(index);
  if (letter === "C") {
    return "red";
  }
  if (letter === "F") {
    return "blue";
  }
  return "natural";
}
export function stringLengthMeters(index) {
  assertStringIndex(index);
  const longest = 1.55;
  const shortest = 0.075;
  const t = index / (STRING_COUNT - 1);
  return longest * Math.pow(shortest / longest, t);
}
export function stringGaugeMm(index) {
  assertStringIndex(index);
  const t = index / (STRING_COUNT - 1);
  return 1.6 * Math.pow(0.45 / 1.6, t);
}
export function stringMaterial(index) {
  assertStringIndex(index);
  if (index < 10) {
    return "wire-wound";
  }
  if (index < 28) {
    return "gut";
  }
  return "nylon";
}
export function stringTensionNewtons(index, pedals = defaultPedals(0)) {
  const freq = stringFreq(index, pedals);
  const length = stringLengthMeters(index);
  const gauge = stringGaugeMm(index) / 1000;
  const density = index < 10 ? 7800 : index < 28 ? 1300 : 1150;
  const area = Math.PI * Math.pow(gauge / 2, 2);
  const linearDensity = density * area;
  return Math.pow(2 * length * freq, 2) * linearDensity;
}
export function describeString(index, pedals = defaultPedals(0), a4 = 440) {
  const normalized = normalizePedals(pedals);
  const midi = stringMidi(index, normalized);
  return {
    index,
    letter: stringLetter(index),
    octave: stringOctave(index),
    name: stringName(index, normalized),
    displayName: stringDisplayName(index, normalized),
    midi,
    freq: midiToFreq(midi, a4),
    color: stringColor(index),
    lengthMeters: stringLengthMeters(index),
    gaugeMm: stringGaugeMm(index),
    material: stringMaterial(index),
    tensionNewtons: stringTensionNewtons(index, normalized),
    pedalPosition: normalized[stringLetter(index)],
  };
}
export function allStrings(pedals = defaultPedals(0), a4 = 440) {
  const out = [];
  for (let i = 0; i < STRING_COUNT; i++) {
    out.push(describeString(i, pedals, a4));
  }
  return out;
}
export function harpRange(pedals = defaultPedals(0)) {
  return {
    lowIndex: 0,
    highIndex: STRING_COUNT - 1,
    lowMidi: stringMidi(0, pedals),
    highMidi: stringMidi(STRING_COUNT - 1, pedals),
    lowName: stringName(0, pedals),
    highName: stringName(STRING_COUNT - 1, pedals),
    lowFreq: stringFreq(0, pedals),
    highFreq: stringFreq(STRING_COUNT - 1, pedals),
  };
}
export function findStringsForMidi(midi, pedals = defaultPedals(0)) {
  const normalized = normalizePedals(pedals);
  const matches = [];
  for (let i = 0; i < STRING_COUNT; i++) {
    if (stringMidi(i, normalized) === midi) {
      matches.push(i);
    }
  }
  return matches;
}
export function findStringForMidi(midi, pedals = defaultPedals(0), options = {}) {
  const matches = findStringsForMidi(midi, pedals);
  if (!matches.length) {
    return -1;
  }
  if (options.preferIndex !== undefined) {
    let best = matches[0];
    for (const match of matches) {
      if (Math.abs(match - options.preferIndex) < Math.abs(best - options.preferIndex)) {
        best = match;
      }
    }
    return best;
  }
  return matches[0];
}
export function nearestStringForMidi(midi, pedals = defaultPedals(0)) {
  const normalized = normalizePedals(pedals);
  let best = 0;
  let bestDistance = Infinity;
  for (let i = 0; i < STRING_COUNT; i++) {
    const distance = Math.abs(stringMidi(i, normalized) - midi);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = i;
    }
  }
  return best;
}
export function isPlayableMidi(midi, pedals = defaultPedals(0)) {
  return findStringsForMidi(midi, pedals).length > 0;
}
export function playableMidis(pedals = defaultPedals(0)) {
  const set = new Set();
  for (let i = 0; i < STRING_COUNT; i++) {
    set.add(stringMidi(i, pedals));
  }
  return [...set].sort((a, b) => a - b);
}
export function pedalsForKeySignature(sharpsOrFlats) {
  const pedals = defaultPedals(0);
  const sharpOrder = ["F", "C", "G", "D", "A", "E", "B"];
  const flatOrder = ["B", "E", "A", "D", "G", "C", "F"];
  if (sharpsOrFlats > 0) {
    for (let i = 0; i < Math.min(7, sharpsOrFlats); i++) {
      pedals[sharpOrder[i]] = 1;
    }
  } else if (sharpsOrFlats < 0) {
    for (let i = 0; i < Math.min(7, -sharpsOrFlats); i++) {
      pedals[flatOrder[i]] = -1;
    }
  }
  return pedals;
}
export const MAJOR_KEY_SIGNATURES = {
  Cb: -7, Gb: -6, Db: -5, Ab: -4, Eb: -3, Bb: -2, F: -1, C: 0,
  G: 1, D: 2, A: 3, E: 4, B: 5, "F#": 6, "C#": 7,
};
export const MINOR_KEY_SIGNATURES = {
  Abm: -7, Ebm: -6, Bbm: -5, Fm: -4, Cm: -3, Gm: -2, Dm: -1, Am: 0,
  Em: 1, Bm: 2, "F#m": 3, "C#m": 4, "G#m": 5, "D#m": 6, "A#m": 7,
};
export function pedalsForKey(keyName) {
  if (MAJOR_KEY_SIGNATURES[keyName] !== undefined) {
    return pedalsForKeySignature(MAJOR_KEY_SIGNATURES[keyName]);
  }
  if (MINOR_KEY_SIGNATURES[keyName] !== undefined) {
    return pedalsForKeySignature(MINOR_KEY_SIGNATURES[keyName]);
  }
  throw new RangeError("unknown key: " + keyName);
}
export function pedalDiagram(pedals = defaultPedals(0)) {
  const normalized = normalizePedals(pedals);
  const left = PEDAL_ORDER_LEFT.map((letter) => letter + pedalAccidentalSymbol(normalized[letter])).join(" ");
  const right = PEDAL_ORDER_RIGHT.map((letter) => letter + pedalAccidentalSymbol(normalized[letter])).join(" ");
  return left + " | " + right;
}
export function parsePedalDiagram(text) {
  const pedals = defaultPedals(0);
  const tokens = String(text).replace(/\|/g, " ").trim().split(/\s+/).filter(Boolean);
  for (const token of tokens) {
    const match = /^([A-Ga-g])([#b♯♭♮n]?)$/.exec(token);
    if (!match) {
      throw new SyntaxError("invalid pedal token: " + token);
    }
    const letter = match[1].toUpperCase();
    const symbol = match[2];
    if (symbol === "#" || symbol === "♯") {
      pedals[letter] = 1;
    } else if (symbol === "b" || symbol === "♭") {
      pedals[letter] = -1;
    } else {
      pedals[letter] = 0;
    }
  }
  return pedals;
}
export function pedalChangesBetween(fromPedals, toPedals) {
  const from = normalizePedals(fromPedals);
  const to = normalizePedals(toPedals);
  const changes = [];
  for (const letter of PEDAL_ORDER) {
    if (from[letter] !== to[letter]) {
      changes.push({
        letter,
        from: from[letter],
        to: to[letter],
        foot: PEDAL_ORDER_LEFT.includes(letter) ? "left" : "right",
        notches: Math.abs(to[letter] - from[letter]),
      });
    }
  }
  return changes;
}
export function pedalChangeCost(fromPedals, toPedals) {
  const changes = pedalChangesBetween(fromPedals, toPedals);
  let cost = 0;
  const feetUsed = new Set();
  for (const change of changes) {
    cost += change.notches;
    feetUsed.add(change.foot);
  }
  if (feetUsed.size > 1) {
    cost += 0.5;
  }
  return cost;
}
export function solvePedalsForNotes(midis, currentPedals = defaultPedals(0)) {
  const current = normalizePedals(currentPedals);
  let best = null;
  let bestCost = Infinity;
  const total = Math.pow(3, 7);
  for (let code = 0; code < total; code++) {
    let remainder = code;
    const candidate = {};
    for (const letter of DIATONIC_LETTERS) {
      candidate[letter] = (remainder % 3) - 1;
      remainder = Math.floor(remainder / 3);
    }
    let playable = true;
    for (const midi of midis) {
      if (!isPlayableMidi(midi, candidate)) {
        playable = false;
        break;
      }
    }
    if (!playable) {
      continue;
    }
    const cost = pedalChangeCost(current, candidate);
    if (cost < bestCost) {
      bestCost = cost;
      best = candidate;
    }
  }
  if (!best) {
    return { possible: false, pedals: current, changes: [], cost: Infinity };
  }
  return {
    possible: true,
    pedals: best,
    changes: pedalChangesBetween(current, best),
    cost: bestCost,
    diagram: pedalDiagram(best),
  };
}
export function enharmonicSpellings(midi) {
  const spellings = [];
  for (let octave = 0; octave <= 8; octave++) {
    for (const letter of DIATONIC_LETTERS) {
      const natural = (octave + 1) * 12 + LETTER_SEMITONES[letter];
      const diff = midi - natural;
      if (diff >= -1 && diff <= 1) {
        spellings.push({
          letter,
          octave,
          accidental: diff,
          name: letter + pedalAccidentalAscii(diff) + String(octave),
        });
      }
    }
  }
  return spellings;
}
export const GLISSANDO_SCALES = {
  cMajor: { C: 0, D: 0, E: 0, F: 0, G: 0, A: 0, B: 0 },
  cFlatMajor: { C: -1, D: -1, E: -1, F: -1, G: -1, A: -1, B: -1 },
  cSharpMajor: { C: 1, D: 1, E: 1, F: 1, G: 1, A: 1, B: 1 },
  dFlatMajor: { C: 0, D: -1, E: -1, F: 0, G: -1, A: -1, B: -1 },
  eFlatMajor: { C: 0, D: 0, E: -1, F: 0, G: 0, A: -1, B: -1 },
  fMajor: { C: 0, D: 0, E: 0, F: 0, G: 0, A: 0, B: -1 },
  gMajor: { C: 0, D: 0, E: 0, F: 1, G: 0, A: 0, B: 0 },
  dMajor: { C: 1, D: 0, E: 0, F: 1, G: 0, A: 0, B: 0 },
  wholeTone: { C: 0, D: 0, E: 0, F: 1, G: 1, A: 1, B: 1 },
  wholeToneFlat: { C: -1, D: -1, E: -1, F: 0, G: 0, A: 0, B: -1 },
  diminished: { C: 0, D: -1, E: -1, F: 0, G: -1, A: -1, B: 0 },
  augmented: { C: 0, D: 1, E: 1, F: 0, G: 1, A: 1, B: 0 },
  pentatonic: { C: 0, D: 0, E: 0, F: 1, G: 0, A: 0, B: 1 },
  blues: { C: 0, D: 0, E: -1, F: 1, G: 0, A: -1, B: -1 },
  dorian: { C: 0, D: 0, E: -1, F: 0, G: 0, A: 0, B: -1 },
  lydian: { C: 0, D: 0, E: 0, F: 1, G: 0, A: 0, B: 0 },
  mixolydian: { C: 0, D: 0, E: 0, F: 0, G: 0, A: 0, B: -1 },
  phrygian: { C: 0, D: -1, E: -1, F: 0, G: 0, A: -1, B: -1 },
  locrian: { C: 0, D: -1, E: -1, F: 0, G: -1, A: -1, B: -1 },
  harmonicMinor: { C: 0, D: 0, E: -1, F: 0, G: 0, A: -1, B: 0 },
  melodicMinor: { C: 0, D: 0, E: -1, F: 0, G: 0, A: 0, B: 0 },
};
export function glissandoScaleNames() {
  return Object.keys(GLISSANDO_SCALES);
}
export function glissandoPedals(scaleName) {
  const scale = GLISSANDO_SCALES[scaleName];
  if (!scale) {
    throw new RangeError("unknown glissando scale: " + scaleName);
  }
  return normalizePedals(scale);
}
export function glissandoPitches(scaleName, fromIndex = 0, toIndex = STRING_COUNT - 1) {
  const pedals = glissandoPedals(scaleName);
  const pitches = [];
  const step = fromIndex <= toIndex ? 1 : -1;
  for (let i = fromIndex; step > 0 ? i <= toIndex : i >= toIndex; i += step) {
    pitches.push({ stringIndex: i, midi: stringMidi(i, pedals), name: stringName(i, pedals) });
  }
  return pitches;
}
export function chordMidis(rootName, quality = "major", octave = 4) {
  const root = noteNameToMidi(rootName + String(octave));
  const intervals = {
    major: [0, 4, 7],
    minor: [0, 3, 7],
    diminished: [0, 3, 6],
    augmented: [0, 4, 8],
    major7: [0, 4, 7, 11],
    minor7: [0, 3, 7, 10],
    dominant7: [0, 4, 7, 10],
    halfDiminished7: [0, 3, 6, 10],
    diminished7: [0, 3, 6, 9],
    sus2: [0, 2, 7],
    sus4: [0, 5, 7],
    add9: [0, 4, 7, 14],
    major9: [0, 4, 7, 11, 14],
    minor9: [0, 3, 7, 10, 14],
    major6: [0, 4, 7, 9],
    minor6: [0, 3, 7, 9],
    power: [0, 7, 12],
    quartal: [0, 5, 10, 15],
    cluster: [0, 1, 2, 3],
  }[quality];
  if (!intervals) {
    throw new RangeError("unknown chord quality: " + quality);
  }
  return intervals.map((interval) => root + interval);
}
export function scaleMidis(rootName, scale = "major", octave = 4, octaves = 1) {
  const root = noteNameToMidi(rootName + String(octave));
  const patterns = {
    major: [0, 2, 4, 5, 7, 9, 11],
    naturalMinor: [0, 2, 3, 5, 7, 8, 10],
    harmonicMinor: [0, 2, 3, 5, 7, 8, 11],
    melodicMinor: [0, 2, 3, 5, 7, 9, 11],
    dorian: [0, 2, 3, 5, 7, 9, 10],
    phrygian: [0, 1, 3, 5, 7, 8, 10],
    lydian: [0, 2, 4, 6, 7, 9, 11],
    mixolydian: [0, 2, 4, 5, 7, 9, 10],
    locrian: [0, 1, 3, 5, 6, 8, 10],
    majorPentatonic: [0, 2, 4, 7, 9],
    minorPentatonic: [0, 3, 5, 7, 10],
    wholeTone: [0, 2, 4, 6, 8, 10],
    diminished: [0, 2, 3, 5, 6, 8, 9, 11],
    blues: [0, 3, 5, 6, 7, 10],
    chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  };
  const pattern = patterns[scale];
  if (!pattern) {
    throw new RangeError("unknown scale: " + scale);
  }
  const out = [];
  for (let o = 0; o < octaves; o++) {
    for (const interval of pattern) {
      out.push(root + o * 12 + interval);
    }
  }
  out.push(root + octaves * 12);
  return out;
}
export function transposeMidi(midi, semitones) {
  return clamp(Math.round(midi + semitones), 0, 127);
}
export function intervalName(semitones) {
  const names = [
    "perfect unison", "minor second", "major second", "minor third",
    "major third", "perfect fourth", "tritone", "perfect fifth",
    "minor sixth", "major sixth", "minor seventh", "major seventh",
    "perfect octave",
  ];
  const absolute = Math.abs(Math.round(semitones));
  if (absolute < names.length) {
    return names[absolute];
  }
  return absolute + " semitones";
}
export function describeMidi(midi, pedals = defaultPedals(0)) {
  return {
    midi,
    name: midiToNoteName(midi),
    flatName: midiToNoteName(midi, true),
    freq: midiToFreq(midi),
    playable: isPlayableMidi(midi, pedals),
    stringIndices: findStringsForMidi(midi, pedals),
    spellings: enharmonicSpellings(midi),
  };
}
export class PedalState {
  constructor(initial = defaultPedals(0)) {
    this.pedals = normalizePedals(initial);
    this.history = [];
  }
  get(letter) {
    return this.pedals[letter.toUpperCase()];
  }
  set(letter, position) {
    const key = letter.toUpperCase();
    if (!DIATONIC_LETTERS.includes(key)) {
      throw new RangeError("unknown pedal letter: " + letter);
    }
    const next = normalizePedalPosition(position);
    const previous = this.pedals[key];
    if (previous !== next) {
      this.history.push({ letter: key, from: previous, to: next });
      this.pedals[key] = next;
    }
    return this;
  }
  setAll(pedals) {
    const normalized = normalizePedals(pedals);
    for (const letter of DIATONIC_LETTERS) {
      this.set(letter, normalized[letter]);
    }
    return this;
  }
  applyKey(keyName) {
    return this.setAll(pedalsForKey(keyName));
  }
  applyGlissandoScale(scaleName) {
    return this.setAll(glissandoPedals(scaleName));
  }
  diagram() {
    return pedalDiagram(this.pedals);
  }
  clone() {
    const copy = new PedalState(this.pedals);
    copy.history = this.history.slice();
    return copy;
  }
  toJSON() {
    return { pedals: { ...this.pedals }, diagram: this.diagram() };
  }
}
