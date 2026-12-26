import { clamp } from './util.mjs';
export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F',
  'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const FLAT_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F',
  'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const SEMITONES = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
export function midiToFreq(midi, a4 = 440) {
  if (!Number.isFinite(midi)) throw new TypeError('midi must be finite');
  return a4 * Math.pow(2, (midi - 69) / 12);
}
export function freqToMidi(freq, a4 = 440) {
  if (!(freq > 0)) throw new RangeError('freq must be > 0');
  return 69 + 12 * Math.log2(freq / a4);
}
export function freqToNearestMidi(freq, a4 = 440) {
  return Math.round(freqToMidi(freq, a4));
}
export function centsBetween(freqA, freqB) {
  if (!(freqA > 0) || !(freqB > 0)) throw new RangeError('freq must be > 0');
  return 1200 * Math.log2(freqB / freqA);
}
export function detuneFreq(freq, cents) {
  return freq * Math.pow(2, cents / 1200);
}
export function transposeMidi(midi, semitones) {
  return clamp(Math.round(midi + semitones), 0, 127);
}
export function midiToName(midi, flats = false) {
  const m = clamp(Math.round(midi), 0, 127);
  const names = flats ? FLAT_NAMES : NOTE_NAMES;
  return names[m % 12] + (Math.floor(m / 12) - 1);
}
export function parseNoteName(text) {
  if (typeof text !== 'string') throw new TypeError('note name must be string');
  const match = /^([A-Ga-g])([#b]?)(-?\d+)$/.exec(text.trim());
  if (!match) throw new RangeError(`cannot parse note ${text}`);
  let semi = SEMITONES[match[1].toUpperCase()];
  if (match[2] === '#') semi += 1;
  if (match[2] === 'b') semi -= 1;
  const octave = Number.parseInt(match[3], 10);
  const midi = (octave + 1) * 12 + semi;
  if (midi < 0 || midi > 127) throw new RangeError(`note out of range ${text}`);
  return midi;
}
export function noteNameToFreq(text, a4 = 440) {
  return midiToFreq(parseNoteName(text), a4);
}
export function isBlackKey(midi) {
  return [1, 3, 6, 8, 10].includes(((midi % 12) + 12) % 12);
}
export function pitchClass(midi) { return ((midi % 12) + 12) % 12; }
export function octaveOf(midi) { return Math.floor(midi / 12) - 1; }
export const INTERVALS = {
  unison: 0, minorSecond: 1, majorSecond: 2, minorThird: 3,
  majorThird: 4, perfectFourth: 5, tritone: 6, perfectFifth: 7,
  minorSixth: 8, majorSixth: 9, minorSeventh: 10, majorSeventh: 11,
  octave: 12, minorNinth: 13, majorNinth: 14, perfectEleventh: 17,
  perfectTwelfth: 19, majorThirteenth: 21, doubleOctave: 24,
};
export function intervalName(semitones) {
  const abs = Math.abs(Math.round(semitones));
  for (const [name, value] of Object.entries(INTERVALS)) {
    if (value === abs) return name;
  }
  return `${abs} semitones`;
}
export const SCALES = {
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
  blues: [0, 3, 5, 6, 7, 10],
  wholeTone: [0, 2, 4, 6, 8, 10],
  chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  hirajoshi: [0, 2, 3, 7, 8],
  inSen: [0, 1, 5, 7, 10],
};
export function scaleNotes(rootMidi, scaleName = 'major', octaves = 1) {
  const scale = SCALES[scaleName];
  if (!scale) throw new RangeError(`unknown scale ${scaleName}`);
  const out = [];
  for (let oct = 0; oct < octaves; oct++) {
    for (const step of scale) out.push(rootMidi + oct * 12 + step);
  }
  out.push(rootMidi + octaves * 12);
  return out.filter((n) => n >= 0 && n <= 127);
}
export function degreeToMidi(rootMidi, scaleName, degree) {
  const scale = SCALES[scaleName];
  if (!scale) throw new RangeError(`unknown scale ${scaleName}`);
  const len = scale.length;
  const octave = Math.floor(degree / len);
  const idx = ((degree % len) + len) % len;
  return rootMidi + octave * 12 + scale[idx];
}
export function quantizeToScale(midi, rootMidi, scaleName = 'major') {
  const scale = SCALES[scaleName];
  if (!scale) throw new RangeError(`unknown scale ${scaleName}`);
  let best = midi;
  let bestDist = Infinity;
  for (let cand = midi - 6; cand <= midi + 6; cand++) {
    const pc = pitchClass(cand - rootMidi);
    if (!scale.includes(pc)) continue;
    const dist = Math.abs(cand - midi);
    if (dist < bestDist) { bestDist = dist; best = cand; }
  }
  return best;
}
export const CHORDS = {
  major: [0, 4, 7], minor: [0, 3, 7], diminished: [0, 3, 6],
  augmented: [0, 4, 8], sus2: [0, 2, 7], sus4: [0, 5, 7],
  major7: [0, 4, 7, 11], minor7: [0, 3, 7, 10],
  dominant7: [0, 4, 7, 10], halfDiminished7: [0, 3, 6, 10],
  diminished7: [0, 3, 6, 9], major9: [0, 4, 7, 11, 14],
  minor9: [0, 3, 7, 10, 14], add9: [0, 4, 7, 14],
  power: [0, 7, 12], major6: [0, 4, 7, 9], minor6: [0, 3, 7, 9],
};
export function chordNotes(rootMidi, chordName = 'major', inversion = 0) {
  const chord = CHORDS[chordName];
  if (!chord) throw new RangeError(`unknown chord ${chordName}`);
  const notes = chord.map((s) => rootMidi + s);
  const inv = ((inversion % notes.length) + notes.length) % notes.length;
  for (let i = 0; i < inv; i++) notes[i] += 12;
  return notes.sort((a, b) => a - b);
}
export function arpeggio(rootMidi, chordName, pattern = 'up', octaves = 1) {
  const base = chordNotes(rootMidi, chordName);
  let notes = [];
  for (let o = 0; o < octaves; o++) {
    notes = notes.concat(base.map((n) => n + o * 12));
  }
  if (pattern === 'up') return notes;
  if (pattern === 'down') return notes.slice().reverse();
  if (pattern === 'upDown') {
    return notes.concat(notes.slice(1, -1).reverse());
  }
  if (pattern === 'downUp') {
    const rev = notes.slice().reverse();
    return rev.concat(rev.slice(1, -1).reverse());
  }
  if (pattern === 'randomSeeded') {
    const out = notes.slice();
    let s = rootMidi * 2654435761 >>> 0;
    for (let i = out.length - 1; i > 0; i--) {
      s = (s * 1664525 + 1013904223) >>> 0;
      const j = s % (i + 1);
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }
  throw new RangeError(`unknown arpeggio pattern ${pattern}`);
}
export function bpmToSecondsPerBeat(bpm) {
  if (!(bpm > 0)) throw new RangeError('bpm must be > 0');
  return 60 / bpm;
}
export function bpmToSamplesPerBeat(bpm, sampleRate) {
  return bpmToSecondsPerBeat(bpm) * sampleRate;
}
export function noteDurationSeconds(bpm, beats) {
  return bpmToSecondsPerBeat(bpm) * beats;
}
export const NOTE_VALUES = {
  whole: 4, half: 2, quarter: 1, eighth: 0.5, sixteenth: 0.25,
  thirtySecond: 0.125, dottedHalf: 3, dottedQuarter: 1.5,
  dottedEighth: 0.75, tripletQuarter: 2 / 3, tripletEighth: 1 / 3,
};
export function parseDurationToken(token) {
  const table = {
    w: 4, h: 2, q: 1, e: 0.5, s: 0.25, t: 0.125,
    '1': 4, '2': 2, '4': 1, '8': 0.5, '16': 0.25, '32': 0.125,
  };
  let text = String(token).trim().toLowerCase();
  let dots = 0;
  while (text.endsWith('.')) { dots++; text = text.slice(0, -1); }
  if (!(text in table)) throw new RangeError(`bad duration ${token}`);
  let beats = table[text];
  let add = beats / 2;
  for (let i = 0; i < dots; i++) { beats += add; add /= 2; }
  return beats;
}
export function velocityToGain(velocity, curve = 'square') {
  const v = clamp(velocity, 0, 127) / 127;
  if (curve === 'linear') return v;
  if (curve === 'square') return v * v;
  if (curve === 'sqrt') return Math.sqrt(v);
  if (curve === 'cubic') return v * v * v;
  throw new RangeError(`unknown velocity curve ${curve}`);
}
export function freqRatioForInterval(semitones) {
  return Math.pow(2, semitones / 12);
}
export function harmonicsOf(freq, count, sampleRate = 44100) {
  const out = [];
  for (let n = 1; n <= count; n++) {
    const f = freq * n;
    if (f >= sampleRate / 2) break;
    out.push({ harmonic: n, freq: f, amplitude: 1 / n });
  }
  return out;
}
