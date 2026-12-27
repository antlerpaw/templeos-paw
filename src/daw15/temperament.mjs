import {
  centsToRatio,
  clamp,
  ratioToCents,
} from './util.mjs';

export const LOWEST_MIDI = 21;
export const HIGHEST_MIDI = 108;
export const KEY_COUNT = 88;
export const NOTE_NAMES = [
  'C',
  'C#',
  'D',
  'D#',
  'E',
  'F',
  'F#',
  'G',
  'G#',
  'A',
  'A#',
  'B',
];
export const NOTE_NAMES_FLAT = [
  'C',
  'Db',
  'D',
  'Eb',
  'E',
  'F',
  'Gb',
  'G',
  'Ab',
  'A',
  'Bb',
  'B',
];
const BLACK_PITCH_CLASSES = new Set([1, 3, 6, 8, 10]);

export function isBlackKey(midi) {
  return BLACK_PITCH_CLASSES.has(((midi % 12) + 12) % 12);
}

export function pitchClass(midi) {
  return ((Math.round(midi) % 12) + 12) % 12;
}

export function octaveOf(midi) {
  return Math.floor(midi / 12) - 1;
}

export function noteName(midi, preferFlat = false) {
  const names = preferFlat ? NOTE_NAMES_FLAT : NOTE_NAMES;
  return `${names[pitchClass(midi)]}${octaveOf(midi)}`;
}

const NAME_TO_PC = {
  c: 0,
  'b#': 0,
  'c#': 1,
  db: 1,
  d: 2,
  'd#': 3,
  eb: 3,
  e: 4,
  fb: 4,
  'e#': 5,
  f: 5,
  'f#': 6,
  gb: 6,
  g: 7,
  'g#': 8,
  ab: 8,
  a: 9,
  'a#': 10,
  bb: 10,
  b: 11,
  cb: 11,
};

export function parseNoteName(text) {
  if (typeof text !== 'string') {
    throw new TypeError('note name must be a string');
  }
  const match = text.trim().match(/^([A-Ga-g])(#{1,2}|b{1,2}|x)?(-?\d+)$/);
  if (!match) {
    throw new RangeError(`cannot parse note name ${text}`);
  }
  let accidental = (match[2] || '').toLowerCase();
  if (accidental === 'x') {
    accidental = '##';
  }
  const key = (match[1] + accidental).toLowerCase();
  let pc;
  if (key in NAME_TO_PC) {
    pc = NAME_TO_PC[key];
  } else if (accidental === '##') {
    pc = NAME_TO_PC[match[1].toLowerCase()] + 2;
  } else if (accidental === 'bb') {
    pc = NAME_TO_PC[match[1].toLowerCase()] - 2;
  } else {
    throw new RangeError(`cannot parse note name ${text}`);
  }
  const octave = Number.parseInt(match[3], 10);
  return (octave + 1) * 12 + pc;
}

export function keyIndex(midi) {
  return clamp(Math.round(midi), LOWEST_MIDI, HIGHEST_MIDI) - LOWEST_MIDI;
}

export function midiForKeyIndex(index) {
  return clamp(Math.round(index), 0, KEY_COUNT - 1) + LOWEST_MIDI;
}

export function whiteKeyIndex(midi) {
  let count = 0;
  for (let m = LOWEST_MIDI; m < midi; m++) {
    if (!isBlackKey(m)) {
      count++;
    }
  }
  return count;
}

export function keyInfo(midi) {
  const m = clamp(Math.round(midi), LOWEST_MIDI, HIGHEST_MIDI);
  const black = isBlackKey(m);
  return {
    midi: m,
    name: noteName(m),
    flatName: noteName(m, true),
    pitchClass: pitchClass(m),
    octave: octaveOf(m),
    isBlack: black,
    keyIndex: m - LOWEST_MIDI,
    whiteIndex: black ? -1 : whiteKeyIndex(m),
    position: (m - LOWEST_MIDI) / (KEY_COUNT - 1),
  };
}

export function buildKeyboard() {
  const keys = [];
  for (let midi = LOWEST_MIDI; midi <= HIGHEST_MIDI; midi++) {
    keys.push(keyInfo(midi));
  }
  return keys;
}

export function countWhiteKeys() {
  return buildKeyboard().filter((k) => !k.isBlack).length;
}

export function countBlackKeys() {
  return buildKeyboard().filter((k) => k.isBlack).length;
}

// Cents deviation from equal temperament for each pitch class, C first.
// Values are the classic published offsets for each historical system,
// re-centred so that A stays close to the reference pitch.
export const TEMPERAMENTS = {
  equal: {
    label: 'Equal temperament',
    cents: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  },
  pythagorean: {
    label: 'Pythagorean',
    cents: [0, 13.7, 3.9, 11.7, 1.96, -1.96, 11.7, 1.96, 15.6, 5.87, 9.78, -0.02],
  },
  just5: {
    label: '5-limit just intonation',
    cents: [0, -11.7, 3.91, 15.64, -13.69, -1.96, -9.78, 1.96, 13.69, -15.64, 17.6, -11.73],
  },
  meantoneQuarter: {
    label: 'Quarter-comma meantone',
    cents: [0, -24.0, -6.84, 10.26, -13.69, 3.42, -20.53, -3.42, 13.69, -10.26, 6.84, -17.11],
  },
  werckmeister3: {
    label: 'Werckmeister III',
    cents: [0, -9.78, -7.82, -5.87, -9.78, -1.96, -11.73, -3.91, -7.82, -11.73, -3.91, -7.82],
  },
  kirnberger3: {
    label: 'Kirnberger III',
    cents: [0, -9.78, -3.91, -5.87, -13.69, -1.96, -9.78, -1.96, -7.82, -11.73, -3.91, -11.73],
  },
  vallotti: {
    label: 'Vallotti',
    cents: [0, -5.87, -1.96, -7.82, -7.82, 1.96, -9.78, -1.96, -7.82, -3.91, -3.91, -7.82],
  },
  young2: {
    label: 'Young II',
    cents: [0, -7.82, -1.96, -5.87, -5.87, 1.96, -9.78, -1.96, -7.82, -1.96, -3.91, -5.87],
  },
  neidhardt: {
    label: 'Neidhardt (village)',
    cents: [0, -3.91, -1.96, -3.91, -5.87, 1.96, -5.87, -1.96, -3.91, -3.91, -1.96, -3.91],
  },
  silbermann: {
    label: 'Silbermann 1/6 comma',
    cents: [0, -15.64, -5.87, 5.87, -11.73, 1.96, -13.69, -1.96, 7.82, -9.78, 3.91, -13.69],
  },
};

export function listTemperaments() {
  return Object.entries(TEMPERAMENTS).map(([id, def]) => ({
    id,
    label: def.label,
    cents: def.cents.slice(),
  }));
}

export function temperamentCents(name, midi) {
  const def = TEMPERAMENTS[name];
  if (!def) {
    throw new RangeError(`unknown temperament ${name}`);
  }
  return def.cents[pitchClass(midi)];
}

export function stretchCents(midi, stretchAmount = 1) {
  const distance = midi - 69;
  const sign = distance < 0 ? -1 : 1;
  const x = Math.abs(distance) / 39;
  const curve = Math.pow(x, 2.4) * 28;
  const midDip = -2.2 * Math.exp(-Math.pow(distance / 14, 2));
  return stretchAmount * (sign * curve + midDip);
}

export function freqForMidi(midi, options = {}) {
  const a4 = options.a4 ?? 440;
  const temperament = options.temperament ?? 'equal';
  const stretch = options.stretch ?? 0;
  const detuneCents = options.detuneCents ?? 0;
  const equalFreq = a4 * Math.pow(2, (midi - 69) / 12);
  const cents = temperamentCents(temperament, midi)
    + stretchCents(midi, stretch)
    + detuneCents;
  return equalFreq * centsToRatio(cents);
}

export function midiFloatForFreq(freq, options = {}) {
  const a4 = options.a4 ?? 440;
  if (freq <= 0) {
    throw new RangeError('freq must be positive');
  }
  return 69 + 12 * Math.log2(freq / a4);
}

export function nearestMidi(freq, options = {}) {
  return Math.round(midiFloatForFreq(freq, options));
}

export function centsDeviation(freq, midi, options = {}) {
  const reference = freqForMidi(midi, options);
  return ratioToCents(freq / reference);
}

export function intervalCents(midiA, midiB, options = {}) {
  const fa = freqForMidi(midiA, options);
  const fb = freqForMidi(midiB, options);
  return ratioToCents(fb / fa);
}

export function beatRate(freqA, freqB) {
  return Math.abs(freqA - freqB);
}

export function coincidentPartialBeat(midiA, midiB, partialA, partialB, options = {}) {
  const fa = freqForMidi(midiA, options) * partialA;
  const fb = freqForMidi(midiB, options) * partialB;
  return Math.abs(fa - fb);
}

// Physical string scaling for a concert grand. Speaking length follows a
// foreshortened scale: ideal doubling per octave in the treble, compressed
// in the bass where wound strings take over below roughly F2.
export function stringSpec(midi, options = {}) {
  const m = clamp(Math.round(midi), LOWEST_MIDI, HIGHEST_MIDI);
  const scaleLength = options.scaleLength ?? 1;
  const idealLength = 0.062 * Math.pow(2, (108 - m) / 12);
  const foreshorten = m < 53
    ? Math.pow(0.72, (53 - m) / 12)
    : 1;
  const speakingLength = Math.min(idealLength * foreshorten, 1.52) * scaleLength;
  const wound = m < 41;
  const trichord = m >= 53;
  const bichord = m >= 41 && m < 53;
  const stringsPerNote = trichord ? 3 : bichord ? 2 : 1;
  const coreDiameter = wound
    ? 0.0011 + (41 - m) * 0.00002
    : 0.00072 + Math.max(0, 72 - m) * 0.000008;
  const windingDiameter = wound
    ? coreDiameter + 0.0012 + (41 - m) * 0.00006
    : coreDiameter;
  const tension = 620 + 260 * Math.exp(-Math.pow((m - 62) / 26, 2))
    - Math.max(0, 40 - m) * 7;
  const duplexLength = speakingLength * (m > 84 ? 0.16 : 0.24);
  const strikeRatio = 0.125 + 0.045 * Math.exp(-Math.pow((m - 45) / 18, 2));
  return {
    midi: m,
    speakingLength,
    duplexLength,
    wound,
    stringsPerNote,
    coreDiameter,
    outerDiameter: windingDiameter,
    tensionNewtons: tension,
    strikeRatio,
    agraffe: m >= 77,
    capoBar: m >= 88,
  };
}

// Inharmonicity coefficient B: f_n = n f0 sqrt(1 + B n^2). B grows sharply
// for short, thick bass strings and slightly again in the high treble.
export function inharmonicityB(midi, scale = 1) {
  const m = clamp(midi, LOWEST_MIDI, HIGHEST_MIDI);
  const bassTerm = 0.00042 * Math.exp((36 - m) / 9.5);
  const midTerm = 0.000055 * Math.exp((60 - m) / 30);
  const trebleTerm = 0.000012 * Math.exp((m - 96) / 10);
  const b = (bassTerm + midTerm + trebleTerm) * scale;
  return clamp(b, 1e-6, 0.004);
}

export function partialFrequency(fundamental, partial, bCoefficient) {
  const n = Math.max(1, Math.round(partial));
  return n * fundamental * Math.sqrt(1 + bCoefficient * n * n);
}

export function partialCentsSharp(partial, bCoefficient) {
  const n = Math.max(1, Math.round(partial));
  return 600 * Math.log2(1 + bCoefficient * n * n);
}

export function tuningTable(options = {}) {
  const rows = [];
  for (let midi = LOWEST_MIDI; midi <= HIGHEST_MIDI; midi++) {
    const freq = freqForMidi(midi, options);
    const spec = stringSpec(midi, options);
    const b = inharmonicityB(midi, options.inharmonicityScale ?? 1);
    rows.push({
      midi,
      name: noteName(midi),
      freq,
      centsFromEqual: temperamentCents(options.temperament ?? 'equal', midi)
        + stretchCents(midi, options.stretch ?? 0),
      inharmonicityB: b,
      speakingLength: spec.speakingLength,
      stringsPerNote: spec.stringsPerNote,
      wound: spec.wound,
    });
  }
  return rows;
}

export function validateTemperamentCents(cents) {
  if (!Array.isArray(cents) || cents.length !== 12) {
    return { ok: false, reason: 'need exactly 12 pitch-class offsets' };
  }
  for (const value of cents) {
    if (!Number.isFinite(value) || Math.abs(value) > 60) {
      return { ok: false, reason: 'offset out of plausible range' };
    }
  }
  return { ok: true, reason: '' };
}

export function customTemperament(name, cents) {
  const check = validateTemperamentCents(cents);
  if (!check.ok) {
    throw new RangeError(check.reason);
  }
  TEMPERAMENTS[name] = {
    label: name,
    cents: cents.slice(),
  };
  return name;
}

export function wolfIntervalCheck(name) {
  const results = [];
  for (let pc = 0; pc < 12; pc++) {
    const fifthMidi = 60 + pc;
    const cents = intervalCents(fifthMidi, fifthMidi + 7, { temperament: name });
    results.push({
      root: NOTE_NAMES[pc],
      fifthCents: cents,
      deviationFromJust: cents - 701.955,
      isWolf: Math.abs(cents - 701.955) > 18,
    });
  }
  return results;
}

export function transposeMidi(midi, semitones, clampToKeyboard = true) {
  const moved = midi + semitones;
  if (!clampToKeyboard) {
    return moved;
  }
  return clamp(moved, LOWEST_MIDI, HIGHEST_MIDI);
}

export function isOnKeyboard(midi) {
  return midi >= LOWEST_MIDI && midi <= HIGHEST_MIDI;
}
