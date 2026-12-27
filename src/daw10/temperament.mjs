import { centsToRatio, clamp, midiToFreqEqual } from "./util.mjs";
export const TEMPERAMENTS = {
  "equal": {
    id: "equal",
    name: "Equal Temperament",
    era: "modern",
    centsFromEqual: [
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
    ],
  },
  "pythagorean": {
    id: "pythagorean",
    name: "Pythagorean",
    era: "medieval",
    centsFromEqual: [
      0,
      13.69,
      3.91,
      -5.87,
      -1.96,
      -1.96,
      11.73,
      1.96,
      15.64,
      5.87,
      -3.91,
      9.78,
    ],
  },
  "just": {
    id: "just",
    name: "Just Intonation 5-limit",
    era: "renaissance",
    centsFromEqual: [
      0,
      -29.33,
      3.91,
      15.64,
      -13.69,
      -1.96,
      -31.17,
      1.96,
      27.37,
      -15.64,
      17.6,
      -11.73,
    ],
  },
  "meantone-quarter": {
    id: "meantone-quarter",
    name: "Quarter-comma Meantone",
    era: "baroque",
    centsFromEqual: [
      0,
      -24.05,
      -6.84,
      10.27,
      -13.69,
      -3.42,
      -27.37,
      3.42,
      -20.53,
      -10.27,
      13.69,
      -17.11,
    ],
  },
  "werckmeister3": {
    id: "werckmeister3",
    name: "Werckmeister III",
    era: "baroque",
    centsFromEqual: [
      0,
      -9.78,
      -7.82,
      -5.87,
      -9.78,
      -1.96,
      -11.73,
      -3.91,
      -7.82,
      -11.73,
      -3.91,
      -7.82,
    ],
  },
  "vallotti": {
    id: "vallotti",
    name: "Vallotti",
    era: "classical",
    centsFromEqual: [
      0,
      -7.82,
      -3.91,
      -5.87,
      -7.82,
      -1.96,
      -9.78,
      -1.96,
      -5.87,
      -7.82,
      -3.91,
      -5.87,
    ],
  },
  "kirnberger3": {
    id: "kirnberger3",
    name: "Kirnberger III",
    era: "classical",
    centsFromEqual: [
      0,
      -9.78,
      -3.91,
      -5.87,
      -13.69,
      -1.96,
      -9.78,
      -3.91,
      -7.82,
      -11.73,
      -3.91,
      -11.73,
    ],
  },
  "young2": {
    id: "young2",
    name: "Young II",
    era: "romantic",
    centsFromEqual: [
      0,
      -7.82,
      -3.91,
      -3.91,
      -7.82,
      -1.96,
      -7.82,
      -1.96,
      -5.87,
      -5.87,
      -1.96,
      -5.87,
    ],
  },
  "neidhardt": {
    id: "neidhardt",
    name: "Neidhardt village",
    era: "baroque",
    centsFromEqual: [
      0,
      -7.82,
      -5.87,
      -3.91,
      -7.82,
      -1.96,
      -7.82,
      -1.96,
      -5.87,
      -7.82,
      -3.91,
      -5.87,
    ],
  },
};

export function listTemperaments() {
  return Object.values(TEMPERAMENTS).map((t) => {
    return {
      id: t.id,
      name: t.name,
      era: t.era,
    };
  });
}
export function getTemperament(id) {
  const found = TEMPERAMENTS[id];
  if (!found) {
    throw new Error("unknown temperament: " + id);
  }
  return found;
}
export function temperamentCents(midi, temperamentId = "equal") {
  const temperament = getTemperament(temperamentId);
  const pc = ((Math.round(midi) % 12) + 12) % 12;
  return temperament.centsFromEqual[pc];
}
export function midiToFreq(midi, options = {}) {
  const a4 = options.a4 ?? 440;
  const temperamentId = options.temperament ?? "equal";
  const base = midiToFreqEqual(midi, a4);
  const cents = temperamentCents(midi, temperamentId);
  const referenceCents = temperamentCents(69, temperamentId);
  return base * centsToRatio(cents - referenceCents);
}
export function pitchClassCentsTable(temperamentId = "equal") {
  const temperament = getTemperament(temperamentId);
  const names = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  const rows = [];
  for (let pc = 0; pc < 12; pc += 1) {
    rows.push({
      pitchClass: pc,
      name: names[pc],
      centsFromEqual: temperament.centsFromEqual[pc],
      centsFromC: pc * 100 + temperament.centsFromEqual[pc],
      ratioFromC: centsToRatio(pc * 100 + temperament.centsFromEqual[pc]),
    });
  }
  return rows;
}
export function intervalCents(midiA, midiB, temperamentId = "equal") {
  const fa = midiToFreq(midiA, { temperament: temperamentId });
  const fb = midiToFreq(midiB, { temperament: temperamentId });
  return 1200 * Math.log2(fb / fa);
}
export function wolfIntervalCheck(temperamentId = "equal") {
  let worst = null;
  for (let pc = 0; pc < 12; pc += 1) {
    const cents = intervalCents(60 + pc, 67 + pc, temperamentId);
    const error = Math.abs(cents - 701.955);
    if (!worst || error > worst.error) {
      worst = {
        pitchClass: pc,
        fifthCents: cents,
        error,
      };
    }
  }
  return worst;
}
export function transposeFreq(freq, semitones) {
  return freq * Math.pow(2, semitones / 12);
}
export function detuneFreq(freq, cents) {
  return freq * centsToRatio(clamp(cents, -1200, 1200));
}

