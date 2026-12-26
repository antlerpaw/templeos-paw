// Pitch theory: spelled pitches, MIDI, frequency, intervals, enharmonics.
export const STEPS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
export const STEP_SEMITONES = Object.freeze({ C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 });
export const STEP_INDEX = Object.freeze({ C: 0, D: 1, E: 2, F: 3, G: 4, A: 5, B: 6 });
export const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const FLAT_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
export const PITCH_CLASS_NAMES_SHARP = SHARP_NAMES;
export const PITCH_CLASS_NAMES_FLAT = FLAT_NAMES;
const ALTER_TO_SUFFIX = new Map([[-2, 'bb'], [-1, 'b'], [0, ''], [1, '#'], [2, 'x'], [3, '#x']]);
const SUFFIX_TO_ALTER = new Map([['bb', -2], ['b', -1], ['♭', -1], ['', 0], ['n', 0], ['♮', 0], ['#', 1], ['♯', 1], ['x', 2], ['##', 2], ['𝄪', 2], ['𝄫', -2]]);
export function mod12(n) { return ((Math.trunc(n) % 12) + 12) % 12; }
export function clampMidi(midi) { return Math.max(0, Math.min(127, Math.round(midi))); }
export function isValidStep(step) { return STEPS.includes(step); }
export function alterSuffix(alter) {
  if (ALTER_TO_SUFFIX.has(alter)) return ALTER_TO_SUFFIX.get(alter);
  if (alter > 0) return '#'.repeat(alter);
  return 'b'.repeat(-alter);
}
export function suffixAlter(suffix) {
  if (!SUFFIX_TO_ALTER.has(suffix)) throw new RangeError(`unknown accidental suffix: ${suffix}`);
  return SUFFIX_TO_ALTER.get(suffix);
}
export function makePitch(step, alter = 0, octave = 4) {
  const s = String(step).toUpperCase();
  if (!isValidStep(s)) throw new RangeError(`invalid pitch step: ${step}`);
  if (!Number.isInteger(alter) || alter < -3 || alter > 3) throw new RangeError(`invalid alter: ${alter}`);
  if (!Number.isInteger(octave) || octave < -1 || octave > 10) throw new RangeError(`invalid octave: ${octave}`);
  const midi = (octave + 1) * 12 + STEP_SEMITONES[s] + alter;
  return Object.freeze({ step: s, alter, octave, midi, pitchClass: mod12(midi), name: `${s}${alterSuffix(alter)}${octave}` });
}
export function parsePitch(text) {
  if (text && typeof text === 'object' && 'step' in text) return makePitch(text.step, text.alter ?? 0, text.octave ?? 4);
  if (typeof text === 'number') return midiToPitch(text);
  const m = String(text).trim().match(/^([A-Ga-g])(bb|𝄫|b|♭|##|𝄪|#|♯|x|n|♮)?(-?\d+)?$/);
  if (!m) throw new SyntaxError(`cannot parse pitch: ${text}`);
  return makePitch(m[1], suffixAlter(m[2] ?? ''), m[3] === undefined ? 4 : Number(m[3]));
}
export function tryParsePitch(text) { try { return parsePitch(text); } catch { return null; } }
export function pitchName(pitch, withOctave = true) {
  const p = parsePitch(pitch);
  return withOctave ? p.name : `${p.step}${alterSuffix(p.alter)}`;
}
export function pitchClassOf(pitch) { return typeof pitch === 'number' ? mod12(pitch) : parsePitch(pitch).pitchClass; }
export function midiOf(pitch) { return typeof pitch === 'number' ? pitch : parsePitch(pitch).midi; }
export function midiToPitch(midi, prefer = 'sharp') {
  const m = clampMidi(midi);
  const pc = mod12(m);
  const octave = Math.floor(m / 12) - 1;
  const table = prefer === 'flat' ? FLAT_NAMES : SHARP_NAMES;
  const spelled = table[pc];
  const step = spelled[0];
  const alter = spelled.length > 1 ? (spelled[1] === '#' ? 1 : -1) : 0;
  // For flat spellings like Db the octave belongs to D; midi formula in makePitch handles it
  // because (octave+1)*12 + 2 - 1 = m when pc=1. For B# / Cb style results adjust octave.
  const candidate = makePitch(step, alter, octave);
  if (candidate.midi === m) return candidate;
  return makePitch(step, alter, octave + Math.sign(m - candidate.midi));
}
export function midiToName(midi, prefer = 'sharp') { return midiToPitch(midi, prefer).name; }
export function midiToFrequency(midi, a4 = 440) { return a4 * Math.pow(2, (midi - 69) / 12); }
export function pitchToFrequency(pitch, a4 = 440) { return midiToFrequency(midiOf(pitch), a4); }
export function frequencyToMidi(freq, a4 = 440) {
  if (!(freq > 0)) throw new RangeError('frequency must be positive');
  return 69 + 12 * Math.log2(freq / a4);
}
export function frequencyToPitch(freq, prefer = 'sharp', a4 = 440) {
  const exact = frequencyToMidi(freq, a4);
  const midi = Math.round(exact);
  return { pitch: midiToPitch(midi, prefer), midi, cents: Math.round((exact - midi) * 100) };
}
export function centsBetween(freqA, freqB) { return 1200 * Math.log2(freqB / freqA); }
export function centsDeviation(pitch, freq, a4 = 440) { return centsBetween(pitchToFrequency(pitch, a4), freq); }
export function equalTemperamentRatio(semitones) { return Math.pow(2, semitones / 12); }
export const JUST_RATIOS = Object.freeze({ 0: [1, 1], 1: [16, 15], 2: [9, 8], 3: [6, 5], 4: [5, 4], 5: [4, 3], 6: [45, 32], 7: [3, 2], 8: [8, 5], 9: [5, 3], 10: [9, 5], 11: [15, 8], 12: [2, 1] });
export function justFrequency(rootPitch, semitones, a4 = 440) {
  const octaves = Math.floor(semitones / 12);
  const [num, den] = JUST_RATIOS[mod12(semitones)] ?? [1, 1];
  return pitchToFrequency(rootPitch, a4) * (num / den) * Math.pow(2, octaves);
}
export function diatonicNumber(pitch) { const p = parsePitch(pitch); return p.octave * 7 + STEP_INDEX[p.step]; }
export function pitchFromDiatonic(number, alter = 0) {
  const octave = Math.floor(number / 7);
  const step = STEPS[((number % 7) + 7) % 7];
  return makePitch(step, alter, octave);
}
export function staffPosition(pitch, clef = 'treble') {
  // Diatonic steps above the bottom line of the staff (0 = bottom line).
  const bottom = { treble: 'E4', bass: 'G2', alto: 'F3', tenor: 'D3', soprano: 'C4', mezzo: 'A3', baritone: 'B2' }[clef];
  if (!bottom) throw new RangeError(`unknown clef: ${clef}`);
  return diatonicNumber(pitch) - diatonicNumber(bottom);
}
export function pitchAtStaffPosition(position, clef = 'treble', alter = 0) {
  const bottom = { treble: 'E4', bass: 'G2', alto: 'F3', tenor: 'D3', soprano: 'C4', mezzo: 'A3', baritone: 'B2' }[clef];
  if (!bottom) throw new RangeError(`unknown clef: ${clef}`);
  return pitchFromDiatonic(diatonicNumber(bottom) + position, alter);
}
export function ledgerLinesNeeded(pitch, clef = 'treble') {
  const pos = staffPosition(pitch, clef);
  if (pos < 0) return Math.floor(-pos / 2);
  if (pos > 8) return Math.floor((pos - 8) / 2);
  return 0;
}
export function isOnStaffLine(pitch, clef = 'treble') { return staffPosition(pitch, clef) % 2 === 0; }
const INTERVAL_BASE = [
  { number: 1, semitones: 0, quality: 'perfect', name: 'unison' },
  { number: 2, semitones: 2, quality: 'major', name: 'second' },
  { number: 3, semitones: 4, quality: 'major', name: 'third' },
  { number: 4, semitones: 5, quality: 'perfect', name: 'fourth' },
  { number: 5, semitones: 7, quality: 'perfect', name: 'fifth' },
  { number: 6, semitones: 9, quality: 'major', name: 'sixth' },
  { number: 7, semitones: 11, quality: 'major', name: 'seventh' },
  { number: 8, semitones: 12, quality: 'perfect', name: 'octave' },
];
export const INTERVAL_NAMES = Object.freeze(Object.fromEntries(INTERVAL_BASE.map((i) => [i.number, i.name])));
const QUALITY_ABBR = { perfect: 'P', major: 'M', minor: 'm', augmented: 'A', diminished: 'd' };
export function intervalBetween(from, to) {
  const a = parsePitch(from); const b = parsePitch(to);
  const semitones = b.midi - a.midi;
  const steps = diatonicNumber(b) - diatonicNumber(a);
  const direction = semitones > 0 || (semitones === 0 && steps > 0) ? 1 : semitones < 0 || steps < 0 ? -1 : 0;
  const absSteps = Math.abs(steps);
  const number = absSteps + 1;
  const octaves = Math.floor(absSteps / 7);
  const simpleNumber = (absSteps % 7) + 1;
  const base = INTERVAL_BASE[simpleNumber - 1];
  const expected = base.semitones + octaves * 12;
  const diff = Math.abs(semitones) - expected;
  let quality;
  if (base.quality === 'perfect') quality = diff === 0 ? 'perfect' : diff > 0 ? 'augmented' : 'diminished';
  else quality = diff === 0 ? 'major' : diff === -1 ? 'minor' : diff > 0 ? 'augmented' : 'diminished';
  const compound = number > 8;
  return Object.freeze({
    from: a, to: b, semitones, steps, direction, number, simpleNumber, octaves,
    quality, name: `${quality} ${compound ? 'compound ' : ''}${INTERVAL_NAMES[simpleNumber] ?? `interval ${number}`}`,
    short: `${QUALITY_ABBR[quality]}${number}`, simpleShort: `${QUALITY_ABBR[quality]}${simpleNumber}`,
    isPerfect: quality === 'perfect', isConsonant: [0, 3, 4, 7, 8, 9].includes(mod12(semitones)),
  });
}
export function intervalFromSemitones(semitones) {
  const table = ['P1', 'm2', 'M2', 'm3', 'M3', 'P4', 'A4', 'P5', 'm6', 'M6', 'm7', 'M7', 'P8'];
  const oct = Math.floor(Math.abs(semitones) / 12);
  const simple = table[Math.abs(semitones) % 12];
  if (oct === 0) return simple;
  const num = Number(simple.slice(1)) + oct * 7;
  return `${simple[0]}${num}`;
}
const INTERVAL_PARSE = /^([PpMmAaDd])(\d+)$/;
export function parseInterval(text) {
  const m = String(text).trim().match(INTERVAL_PARSE);
  if (!m) throw new SyntaxError(`cannot parse interval: ${text}`);
  const qualityLetter = m[1];
  const number = Number(m[2]);
  if (number < 1) throw new RangeError('interval number must be >= 1');
  const simpleNumber = ((number - 1) % 7) + 1;
  const octaves = Math.floor((number - 1) / 7);
  const base = INTERVAL_BASE[simpleNumber - 1];
  let diff = 0; let quality;
  if (qualityLetter === 'P' || qualityLetter === 'p') { quality = 'perfect'; diff = 0; }
  else if (qualityLetter === 'M') { quality = 'major'; diff = 0; }
  else if (qualityLetter === 'm') { quality = 'minor'; diff = base.quality === 'perfect' ? -1 : -1; }
  else if (qualityLetter === 'A' || qualityLetter === 'a') { quality = 'augmented'; diff = 1; }
  else { quality = 'diminished'; diff = base.quality === 'perfect' ? -1 : -2; }
  return Object.freeze({ quality, number, simpleNumber, octaves, steps: number - 1, semitones: base.semitones + octaves * 12 + diff, short: `${qualityLetter === 'p' ? 'P' : qualityLetter}${number}` });
}
export function transposeByInterval(pitch, intervalText, direction = 1) {
  const p = parsePitch(pitch);
  const iv = typeof intervalText === 'string' ? parseInterval(intervalText) : intervalText;
  const targetDiatonic = diatonicNumber(p) + direction * iv.steps;
  const targetMidi = p.midi + direction * iv.semitones;
  const natural = pitchFromDiatonic(targetDiatonic, 0);
  const alter = targetMidi - natural.midi;
  if (alter < -3 || alter > 3) throw new RangeError(`transposition needs alter ${alter}`);
  return makePitch(natural.step, alter, natural.octave);
}
export function transposeSemitones(pitch, semitones, prefer = 'sharp') {
  const p = parsePitch(pitch);
  if (semitones === 0) return p;
  // Keep spelling sensible: try diatonic moves whose natural pitch is close.
  let best = null;
  for (let steps = -14; steps <= 14; steps++) {
    const natural = pitchFromDiatonic(diatonicNumber(p) + steps, 0);
    const alter = (p.midi + semitones) - natural.midi;
    if (alter < -2 || alter > 2) continue;
    const penalty = Math.abs(alter) * 10 + Math.abs(steps - semitones * 0.58);
    const bias = prefer === 'flat' && alter > 0 ? 3 : prefer === 'sharp' && alter < 0 ? 3 : 0;
    if (!best || penalty + bias < best.score) best = { score: penalty + bias, pitch: makePitch(natural.step, alter, natural.octave) };
  }
  return best ? best.pitch : midiToPitch(p.midi + semitones, prefer);
}
export function transposeOctaves(pitch, octaves) { const p = parsePitch(pitch); return makePitch(p.step, p.alter, p.octave + octaves); }
export function enharmonicEquivalents(pitch) {
  const p = parsePitch(pitch);
  const out = [];
  for (let d = -2; d <= 2; d++) {
    if (d === 0) continue;
    const natural = pitchFromDiatonic(diatonicNumber(p) + d, 0);
    const alter = p.midi - natural.midi;
    if (alter >= -2 && alter <= 2) out.push(makePitch(natural.step, alter, natural.octave));
  }
  return out;
}
export function isEnharmonic(a, b) { return midiOf(a) === midiOf(b) && pitchName(a) !== pitchName(b); }
export function simplifyPitch(pitch, prefer = 'sharp') {
  const p = parsePitch(pitch);
  if (Math.abs(p.alter) <= 1) return p;
  return midiToPitch(p.midi, prefer);
}
export function comparePitches(a, b) { return midiOf(a) - midiOf(b) || diatonicNumber(a) - diatonicNumber(b); }
export function sortPitches(pitches) { return [...pitches].map(parsePitch).sort(comparePitches); }
export function pitchRange(pitches) {
  const list = sortPitches(pitches);
  if (!list.length) return null;
  return { low: list[0], high: list[list.length - 1], semitones: list[list.length - 1].midi - list[0].midi };
}
export function ambitus(pitches) { const r = pitchRange(pitches); return r ? intervalBetween(r.low, r.high) : null; }
export function pitchClassSet(pitches) { return [...new Set(pitches.map(pitchClassOf))].sort((a, b) => a - b); }
export function normalOrder(pitchClasses) {
  const pcs = [...new Set(pitchClasses.map(mod12))].sort((a, b) => a - b);
  if (pcs.length <= 1) return pcs;
  let best = null;
  for (let i = 0; i < pcs.length; i++) {
    const rotated = pcs.slice(i).concat(pcs.slice(0, i).map((p) => p + 12));
    const span = rotated[rotated.length - 1] - rotated[0];
    if (!best || span < best.span) best = { rotated, span };
  }
  return best.rotated.map(mod12);
}
export function primeForm(pitchClasses) {
  const normal = normalOrder(pitchClasses);
  if (!normal.length) return [];
  const transposed = normal.map((p) => mod12(p - normal[0]));
  const inverted = normalOrder(pitchClasses.map((p) => mod12(-p)));
  const invTransposed = inverted.map((p) => mod12(p - inverted[0]));
  const a = transposed.join(','); const b = invTransposed.join(',');
  // Forte convention: choose form packed to the left (smaller intervals from start).
  for (let i = 1; i < transposed.length; i++) {
    if (transposed[i] !== invTransposed[i]) return transposed[i] < invTransposed[i] ? transposed : invTransposed;
  }
  return a <= b ? transposed : invTransposed;
}
export function intervalVector(pitchClasses) {
  const pcs = [...new Set(pitchClasses.map(mod12))];
  const vector = [0, 0, 0, 0, 0, 0];
  for (let i = 0; i < pcs.length; i++) for (let j = i + 1; j < pcs.length; j++) {
    const d = mod12(pcs[j] - pcs[i]);
    const ic = Math.min(d, 12 - d);
    if (ic >= 1 && ic <= 6) vector[ic - 1]++;
  }
  return vector;
}
export const SOLFEGE = ['do', 'di', 're', 'ri', 'mi', 'fa', 'fi', 'sol', 'si', 'la', 'li', 'ti'];
export const SOLFEGE_FLAT = ['do', 'ra', 're', 'me', 'mi', 'fa', 'se', 'sol', 'le', 'la', 'te', 'ti'];
export function solfege(pitch, tonic = 'C4', prefer = 'sharp') {
  const rel = mod12(midiOf(pitch) - midiOf(tonic));
  return (prefer === 'flat' ? SOLFEGE_FLAT : SOLFEGE)[rel];
}
export function scaleDegree(pitch, tonic) {
  const rel = mod12(midiOf(pitch) - midiOf(tonic));
  const major = [0, 2, 4, 5, 7, 9, 11];
  const idx = major.indexOf(rel);
  return idx >= 0 ? idx + 1 : null;
}
export function accidentalFor(pitch, keySignature = {}) {
  const p = parsePitch(pitch);
  const inKey = keySignature[p.step] ?? 0;
  if (p.alter === inKey) return null;
  if (p.alter === 0) return 'natural';
  return { '-2': 'double-flat', '-1': 'flat', 1: 'sharp', 2: 'double-sharp' }[p.alter] ?? null;
}
export function applyKeySignature(step, octave, keySignature = {}) {
  return makePitch(step, keySignature[String(step).toUpperCase()] ?? 0, octave);
}
export const KEY_SIGNATURES = Object.freeze({
  C: {}, G: { F: 1 }, D: { F: 1, C: 1 }, A: { F: 1, C: 1, G: 1 }, E: { F: 1, C: 1, G: 1, D: 1 },
  B: { F: 1, C: 1, G: 1, D: 1, A: 1 }, 'F#': { F: 1, C: 1, G: 1, D: 1, A: 1, E: 1 },
  'C#': { F: 1, C: 1, G: 1, D: 1, A: 1, E: 1, B: 1 },
  F: { B: -1 }, Bb: { B: -1, E: -1 }, Eb: { B: -1, E: -1, A: -1 }, Ab: { B: -1, E: -1, A: -1, D: -1 },
  Db: { B: -1, E: -1, A: -1, D: -1, G: -1 }, Gb: { B: -1, E: -1, A: -1, D: -1, G: -1, C: -1 },
  Cb: { B: -1, E: -1, A: -1, D: -1, G: -1, C: -1, F: -1 },
});
export function keySignatureFor(tonicName) {
  const key = String(tonicName).replace(/\d+$/, '');
  if (!(key in KEY_SIGNATURES)) throw new RangeError(`no key signature for ${tonicName}`);
  return { ...KEY_SIGNATURES[key] };
}
export function fifthsForKey(tonicName) {
  const sig = keySignatureFor(tonicName);
  return Object.values(sig).reduce((a, b) => a + b, 0);
}
export function keyForFifths(fifths, mode = 'major') {
  const major = ['Cb', 'Gb', 'Db', 'Ab', 'Eb', 'Bb', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F#', 'C#'];
  const minor = ['Ab', 'Eb', 'Bb', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F#', 'C#', 'G#', 'D#', 'A#'];
  const table = mode === 'minor' ? minor : major;
  const name = table[fifths + 7];
  if (!name) throw new RangeError(`fifths out of range: ${fifths}`);
  return name;
}
export function circleOfFifths(start = 'C', steps = 12) {
  const out = [];
  let current = parsePitch(`${String(start).replace(/\d+$/, '')}4`);
  for (let i = 0; i < steps; i++) {
    out.push(pitchName(current, false));
    current = simplifyPitch(transposeByInterval(current, 'P5'));
    current = makePitch(current.step, current.alter, 4);
  }
  return out;
}
export function nearestPitchInSet(pitch, candidates) {
  const target = midiOf(pitch);
  let best = null;
  for (const c of candidates) {
    const p = parsePitch(c);
    const d = Math.abs(p.midi - target);
    if (!best || d < best.distance) best = { pitch: p, distance: d };
  }
  return best;
}
export function octaveDesignation(pitch) {
  const p = parsePitch(pitch);
  const names = { 0: 'sub-contra', 1: 'contra', 2: 'great', 3: 'small', 4: 'one-line', 5: 'two-line', 6: 'three-line', 7: 'four-line', 8: 'five-line' };
  return names[p.octave] ?? `octave ${p.octave}`;
}
export function helmholz(pitch) {
  const p = parsePitch(pitch);
  const base = p.step + alterSuffix(p.alter);
  if (p.octave <= 2) return base + ','.repeat(3 - p.octave);
  if (p.octave === 3) return base.toLowerCase();
  return base.toLowerCase() + "'".repeat(p.octave - 3);
}
export function pitchToMidiNoteName(midi) { return midiToName(midi, 'sharp'); }
export const PIANO_RANGE = Object.freeze({ low: parsePitch('A0'), high: parsePitch('C8'), keys: 88 });
export function isPianoKey(pitch) { const m = midiOf(pitch); return m >= 21 && m <= 108; }
export function isBlackKey(pitch) { return [1, 3, 6, 8, 10].includes(pitchClassOf(pitch)); }
export function isWhiteKey(pitch) { return !isBlackKey(pitch); }
