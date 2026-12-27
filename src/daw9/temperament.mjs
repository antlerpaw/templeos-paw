import { centsToRatio, clamp, isBlackKey, midiNoteName, midiToFreq, ratioToCents } from "./util.mjs";
export const PIANO_LOW = 21;
export const PIANO_HIGH = 108;
export const PIANO_KEYS = 88;
function centsFromRatios(ratios) {
  return ratios.map((r) => ratioToCents(r));
}
export const TEMPERAMENTS = {
  equal: {
    label: "12-TET equal temperament",
    cents: [0, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000, 1100],
    description: "Every semitone exactly 100 cents; the modern concert standard.",
  },
  pythagorean: {
    label: "Pythagorean tuning",
    cents: centsFromRatios([1, 256 / 243, 9 / 8, 32 / 27, 81 / 64, 4 / 3, 729 / 512, 3 / 2, 128 / 81, 27 / 16, 16 / 9, 243 / 128]),
    description: "Pure fifths stacked; bright thirds, wolf fifth.",
  },
  just: {
    label: "5-limit just intonation",
    cents: centsFromRatios([1, 16 / 15, 9 / 8, 6 / 5, 5 / 4, 4 / 3, 45 / 32, 3 / 2, 8 / 5, 5 / 3, 9 / 5, 15 / 8]),
    description: "Pure major triads in the home key at the cost of distant keys.",
  },
  meantone: {
    label: "Quarter-comma meantone",
    cents: [0, 76.05, 193.16, 310.26, 386.31, 503.42, 579.47, 696.58, 772.63, 889.74, 1006.84, 1082.89],
    description: "Pure major thirds; the classic Renaissance keyboard tuning.",
  },
  werckmeister3: {
    label: "Werckmeister III (1691)",
    cents: [0, 90.22, 192.18, 294.14, 390.62, 498.04, 588.27, 696.09, 792.18, 888.27, 996.09, 1092.18],
    description: "Well temperament popular for Bach; each key has its own colour.",
  },
  kirnberger3: {
    label: "Kirnberger III (1779)",
    cents: [0, 90.22, 193.16, 294.14, 386.31, 498.04, 590.22, 696.58, 792.18, 889.74, 996.09, 1088.27],
    description: "Pure C major triad, gently unequal elsewhere.",
  },
  vallotti: {
    label: "Vallotti (c. 1754)",
    cents: [0, 94.14, 196.09, 298.04, 392.18, 501.96, 592.18, 698.04, 796.09, 894.14, 1001.96, 1090.22],
    description: "Six fifths narrowed by a sixth of a comma; sweet near keys.",
  },
  young: {
    label: "Young (1799)",
    cents: [0, 94.14, 196.09, 298.04, 392.18, 501.96, 598.04, 698.04, 796.09, 894.14, 1001.96, 1090.22],
    description: "Thomas Young well temperament, close cousin of Vallotti.",
  },
  neidhardt: {
    label: "Neidhardt (1724, village)",
    cents: [0, 98.04, 196.09, 296.09, 392.18, 498.04, 596.09, 698.04, 796.09, 894.14, 998.04, 1092.18],
    description: "Mild well temperament for small organs and village churches.",
  },
  lehman: {
    label: "Lehman / Bach (2005 reconstruction)",
    cents: [0, 98.04, 196.09, 294.14, 392.18, 498.04, 592.18, 698.04, 792.18, 894.14, 996.09, 1092.18],
    description: "Bradley Lehman's reading of Bach's tuning squiggle.",
  },
};
export function listTemperaments() {
  return Object.entries(TEMPERAMENTS).map(([id, t]) => ({ id, label: t.label, description: t.description }));
}
export function getTemperament(id = "equal") {
  const t = TEMPERAMENTS[id];
  if (!t) throw new Error(`unknown temperament: ${id} (have ${Object.keys(TEMPERAMENTS).join(", ")})`);
  return t;
}
export function temperamentCents(id, pitchClass) {
  const t = getTemperament(id);
  return t.cents[((pitchClass % 12) + 12) % 12];
}
export function railsbackStretchCents(midi, amount = 1) {
  const x = (midi - 69) / 39;
  const curve = 32 * Math.pow(Math.abs(x), 2.6) * Math.sign(x);
  const bassLift = midi < 45 ? (45 - midi) * 0.35 : 0;
  return (curve - bassLift * Math.sign(x || 1)) * amount;
}
export function tunedFreq(midi, options = {}) {
  const a4 = options.a4 ?? 440;
  const temperament = options.temperament ?? "equal";
  const stretch = options.stretch ?? 0;
  const referencePc = options.referencePc ?? 9;
  const cents = temperamentCents(temperament, midi);
  const refCents = temperamentCents(temperament, referencePc);
  const equalCents = ((midi % 12) + 12) % 12 * 100;
  const equalRef = referencePc * 100;
  const deviation = (cents - refCents) - (equalCents - equalRef);
  const stretchCents = railsbackStretchCents(midi, stretch);
  return midiToFreq(midi, a4) * centsToRatio(deviation + stretchCents);
}
export function deviationCents(midi, options = {}) {
  const f = tunedFreq(midi, options);
  const ref = midiToFreq(midi, options.a4 ?? 440);
  return ratioToCents(f / ref);
}
export function intervalCents(midiA, midiB, options = {}) {
  return ratioToCents(tunedFreq(midiB, options) / tunedFreq(midiA, options));
}
export function beatRateHz(midiA, midiB, options = {}) {
  const fa = tunedFreq(midiA, options);
  const fb = tunedFreq(midiB, options);
  let best = Infinity;
  for (let na = 1; na <= 8; na++) {
    for (let nb = 1; nb <= 8; nb++) {
      const d = Math.abs(na * fa - nb * fb);
      if (d > 0.001 && d < best) best = d;
    }
  }
  return best === Infinity ? 0 : best;
}
export function keyGeometry(midi) {
  const black = isBlackKey(midi);
  let whiteIndex = 0;
  for (let m = PIANO_LOW; m < midi; m++) if (!isBlackKey(m)) whiteIndex++;
  const whiteWidth = 23.6;
  const blackWidth = 13.7;
  const whiteLength = 150;
  const blackLength = 95;
  const x = black ? (whiteIndex) * whiteWidth - blackWidth / 2 : whiteIndex * whiteWidth;
  return {
    midi,
    name: midiNoteName(midi),
    black,
    whiteIndex: black ? null : whiteIndex,
    xMm: x,
    widthMm: black ? blackWidth : whiteWidth,
    lengthMm: black ? blackLength : whiteLength,
    centerMm: x + (black ? blackWidth : whiteWidth) / 2,
  };
}
export function keyboardLayout() {
  const keys = [];
  for (let m = PIANO_LOW; m <= PIANO_HIGH; m++) keys.push(keyGeometry(m));
  const whites = keys.filter((k) => !k.black);
  return {
    keys,
    whiteCount: whites.length,
    blackCount: keys.length - whites.length,
    totalWidthMm: whites.length * 23.6,
  };
}
export function isPianoKey(midi) {
  return Number.isInteger(midi) && midi >= PIANO_LOW && midi <= PIANO_HIGH;
}
export function clampToPiano(midi) {
  return clamp(Math.round(midi), PIANO_LOW, PIANO_HIGH);
}
export function foldToPiano(midi) {
  let m = Math.round(midi);
  while (m < PIANO_LOW) m += 12;
  while (m > PIANO_HIGH) m -= 12;
  return m;
}
export const A4_STANDARDS = {
  baroque415: 415.3,
  classical430: 430,
  verdi432: 432,
  modern440: 440,
  concert442: 442,
  bright444: 444,
};
export function buildTuningTable(options = {}) {
  const table = [];
  for (let midi = PIANO_LOW; midi <= PIANO_HIGH; midi++) {
    table.push({
      midi,
      name: midiNoteName(midi),
      black: isBlackKey(midi),
      freq: tunedFreq(midi, options),
      deviationCents: deviationCents(midi, options),
      equalFreq: midiToFreq(midi, options.a4 ?? 440),
    });
  }
  return table;
}
export function temperamentReport(id = "equal", options = {}) {
  const t = getTemperament(id);
  const rows = [];
  const names = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  for (let pc = 0; pc < 12; pc++) {
    rows.push({
      pitchClass: pc,
      name: names[pc],
      cents: t.cents[pc],
      deviationFromEqual: t.cents[pc] - pc * 100,
    });
  }
  const fifth = intervalCents(60, 67, { ...options, temperament: id });
  const third = intervalCents(60, 64, { ...options, temperament: id });
  const octave = intervalCents(60, 72, { ...options, temperament: id });
  return {
    id,
    label: t.label,
    description: t.description,
    rows,
    perfectFifthCents: fifth,
    majorThirdCents: third,
    octaveCents: octave,
    fifthErrorCents: fifth - ratioToCents(3 / 2),
    thirdErrorCents: third - ratioToCents(5 / 4),
    maxDeviationCents: Math.max(...rows.map((r) => Math.abs(r.deviationFromEqual))),
  };
}
export function compareTemperaments(ids = Object.keys(TEMPERAMENTS)) {
  return ids.map((id) => temperamentReport(id));
}
export class Tuning {
  constructor(options = {}) {
    this.a4 = options.a4 ?? 440;
    this.temperament = options.temperament ?? "equal";
    this.stretch = options.stretch ?? 0;
    getTemperament(this.temperament);
    this.table = buildTuningTable(this);
    this.byMidi = new Map(this.table.map((r) => [r.midi, r]));
  }
  freq(midi) {
    const row = this.byMidi.get(midi);
    if (row) return row.freq;
    return tunedFreq(midi, this);
  }
  deviation(midi) {
    const row = this.byMidi.get(midi);
    return row ? row.deviationCents : deviationCents(midi, this);
  }
  retune(options = {}) {
    Object.assign(this, options);
    getTemperament(this.temperament);
    this.table = buildTuningTable(this);
    this.byMidi = new Map(this.table.map((r) => [r.midi, r]));
    return this;
  }
}
