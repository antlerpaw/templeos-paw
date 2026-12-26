// Scales, modes, chords, roman numerals, voicings and chord identification.
import { parsePitch, makePitch, pitchName, mod12, midiOf, transposeByInterval, transposeSemitones, pitchClassOf, diatonicNumber, pitchFromDiatonic, simplifyPitch } from './pitch.mjs';
export const SCALE_TYPES = Object.freeze({
  major: [0, 2, 4, 5, 7, 9, 11], ionian: [0, 2, 4, 5, 7, 9, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10], phrygian: [0, 1, 3, 5, 7, 8, 10], lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10], aeolian: [0, 2, 3, 5, 7, 8, 10], naturalMinor: [0, 2, 3, 5, 7, 8, 10],
  locrian: [0, 1, 3, 5, 6, 8, 10], harmonicMinor: [0, 2, 3, 5, 7, 8, 11], melodicMinor: [0, 2, 3, 5, 7, 9, 11],
  majorPentatonic: [0, 2, 4, 7, 9], minorPentatonic: [0, 3, 5, 7, 10], blues: [0, 3, 5, 6, 7, 10],
  wholeTone: [0, 2, 4, 6, 8, 10], diminishedHalfWhole: [0, 1, 3, 4, 6, 7, 9, 10],
  diminishedWholeHalf: [0, 2, 3, 5, 6, 8, 9, 11], chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  hungarianMinor: [0, 2, 3, 6, 7, 8, 11], doubleHarmonic: [0, 1, 4, 5, 7, 8, 11],
  neapolitanMinor: [0, 1, 3, 5, 7, 8, 11], enigmatic: [0, 1, 4, 6, 8, 10, 11],
  hirajoshi: [0, 2, 3, 7, 8], insen: [0, 1, 5, 7, 10], iwato: [0, 1, 5, 6, 10],
  bebopDominant: [0, 2, 4, 5, 7, 9, 10, 11], bebopMajor: [0, 2, 4, 5, 7, 8, 9, 11],
  lydianDominant: [0, 2, 4, 6, 7, 9, 10], altered: [0, 1, 3, 4, 6, 8, 10],
  phrygianDominant: [0, 1, 4, 5, 7, 8, 10], dorianFlat2: [0, 1, 3, 5, 7, 9, 10],
});
export const MODE_NAMES = ['ionian', 'dorian', 'phrygian', 'lydian', 'mixolydian', 'aeolian', 'locrian'];
export function scaleIntervals(type) {
  const intervals = SCALE_TYPES[type];
  if (!intervals) throw new RangeError(`unknown scale type: ${type}`);
  return [...intervals];
}
export function buildScale(root, type = 'major', octaves = 1) {
  const rootPitch = parsePitch(root);
  const intervals = scaleIntervals(type);
  const diatonic = intervals.length === 7;
  const out = [];
  for (let oct = 0; oct < octaves; oct++) {
    intervals.forEach((semitones, i) => {
      if (diatonic) {
        const natural = pitchFromDiatonic(diatonicNumber(rootPitch) + i + oct * 7, 0);
        const alter = rootPitch.midi + semitones + oct * 12 - natural.midi;
        out.push(alter >= -2 && alter <= 2 ? makePitch(natural.step, alter, natural.octave) : transposeSemitones(rootPitch, semitones + oct * 12));
      } else out.push(transposeSemitones(rootPitch, semitones + oct * 12, rootPitch.alter < 0 ? 'flat' : 'sharp'));
    });
  }
  out.push(transposeSemitones(rootPitch, octaves * 12));
  // Fix final tonic spelling to root step.
  out[out.length - 1] = makePitch(rootPitch.step, rootPitch.alter, rootPitch.octave + octaves);
  return out;
}
export function scalePitchClasses(root, type = 'major') {
  return scaleIntervals(type).map((i) => mod12(midiOf(root) + i));
}
export function isInScale(pitch, root, type = 'major') { return scalePitchClasses(root, type).includes(pitchClassOf(pitch)); }
export function scaleDegreeOf(pitch, root, type = 'major') {
  const rel = mod12(midiOf(pitch) - midiOf(root));
  const idx = scaleIntervals(type).indexOf(rel);
  return idx >= 0 ? idx + 1 : null;
}
export function nearestScalePitch(pitch, root, type = 'major') {
  const target = midiOf(pitch);
  let best = null;
  for (let oct = -1; oct <= 1; oct++) for (const candidate of buildScale(parsePitch(root).name.replace(/\d+$/, '') + (parsePitch(root).octave + oct), type)) {
    const d = Math.abs(candidate.midi - target);
    if (!best || d < best.distance || (d === best.distance && candidate.midi > best.pitch.midi)) best = { pitch: candidate, distance: d };
  }
  return best.pitch;
}
export function snapToScale(pitches, root, type = 'major') { return pitches.map((p) => nearestScalePitch(p, root, type)); }
export function modeOf(parentRoot, degree) {
  const scale = buildScale(parentRoot, 'major');
  const idx = ((degree - 1) % 7 + 7) % 7;
  return { root: scale[idx], mode: MODE_NAMES[idx], pitches: buildScale(scale[idx], MODE_NAMES[idx]) };
}
export function relativeMinor(majorRoot) { return transposeByInterval(parsePitch(majorRoot), 'm3', -1); }
export function relativeMajor(minorRoot) { return transposeByInterval(parsePitch(minorRoot), 'm3', 1); }
export function parallelMode(root, type) { return buildScale(root, type); }
export function scaleFormula(type) {
  const intervals = scaleIntervals(type);
  const steps = intervals.map((v, i) => (i === 0 ? v : v - intervals[i - 1]));
  steps.push(12 - intervals[intervals.length - 1]);
  return steps.map((s) => ({ 1: 'H', 2: 'W', 3: 'W+H' }[s] ?? String(s))).join('-');
}
export function identifyScale(pitches) {
  const pcs = new Set(pitches.map(pitchClassOf));
  const results = [];
  for (const [type, intervals] of Object.entries(SCALE_TYPES)) {
    for (let rootPc = 0; rootPc < 12; rootPc++) {
      const scalePcs = new Set(intervals.map((i) => mod12(rootPc + i)));
      const covered = [...pcs].every((pc) => scalePcs.has(pc));
      if (covered) results.push({ rootPc, type, extra: scalePcs.size - pcs.size });
    }
  }
  return results.sort((a, b) => a.extra - b.extra || a.type.localeCompare(b.type));
}
export const CHORD_TYPES = Object.freeze({
  '': [0, 4, 7], maj: [0, 4, 7], M: [0, 4, 7], m: [0, 3, 7], min: [0, 3, 7], '-': [0, 3, 7],
  dim: [0, 3, 6], '°': [0, 3, 6], aug: [0, 4, 8], '+': [0, 4, 8], sus2: [0, 2, 7], sus4: [0, 5, 7],
  '5': [0, 7], '6': [0, 4, 7, 9], m6: [0, 3, 7, 9], '7': [0, 4, 7, 10], maj7: [0, 4, 7, 11],
  M7: [0, 4, 7, 11], 'Δ7': [0, 4, 7, 11], m7: [0, 3, 7, 10], mmaj7: [0, 3, 7, 11],
  m7b5: [0, 3, 6, 10], 'ø7': [0, 3, 6, 10], dim7: [0, 3, 6, 9], '°7': [0, 3, 6, 9],
  aug7: [0, 4, 8, 10], '7b5': [0, 4, 6, 10], '7#5': [0, 4, 8, 10], '7b9': [0, 4, 7, 10, 13],
  '7#9': [0, 4, 7, 10, 15], '7#11': [0, 4, 7, 10, 18], '9': [0, 4, 7, 10, 14], maj9: [0, 4, 7, 11, 14],
  m9: [0, 3, 7, 10, 14], add9: [0, 4, 7, 14], madd9: [0, 3, 7, 14], '11': [0, 4, 7, 10, 14, 17],
  m11: [0, 3, 7, 10, 14, 17], '13': [0, 4, 7, 10, 14, 21], maj13: [0, 4, 7, 11, 14, 21],
  m13: [0, 3, 7, 10, 14, 21], '6/9': [0, 4, 7, 9, 14], quartal: [0, 5, 10, 15], quintal: [0, 7, 14, 21],
});
export const CHORD_QUALITY_NAMES = Object.freeze({
  '': 'major triad', m: 'minor triad', dim: 'diminished triad', aug: 'augmented triad', sus2: 'suspended second',
  sus4: 'suspended fourth', '7': 'dominant seventh', maj7: 'major seventh', m7: 'minor seventh',
  m7b5: 'half-diminished seventh', dim7: 'diminished seventh', '9': 'dominant ninth', m9: 'minor ninth',
});
const CHORD_DEGREE_STEPS = { 0: 0, 1: 1, 2: 1, 3: 2, 4: 2, 5: 3, 6: 4, 7: 4, 8: 5, 9: 5, 10: 6, 11: 6, 13: 8, 14: 8, 15: 8, 17: 10, 18: 10, 21: 12 };
export function chordIntervals(quality) {
  const intervals = CHORD_TYPES[quality];
  if (!intervals) throw new RangeError(`unknown chord quality: ${quality}`);
  return [...intervals];
}
export function buildChord(root, quality = '', inversion = 0) {
  const rootPitch = parsePitch(root);
  const pitches = chordIntervals(quality).map((semitones) => {
    const steps = CHORD_DEGREE_STEPS[semitones];
    if (steps === undefined) return transposeSemitones(rootPitch, semitones);
    const natural = pitchFromDiatonic(diatonicNumber(rootPitch) + steps, 0);
    const alter = rootPitch.midi + semitones - natural.midi;
    return alter >= -2 && alter <= 2 ? makePitch(natural.step, alter, natural.octave) : transposeSemitones(rootPitch, semitones);
  });
  return invertChord(pitches, inversion);
}
export function invertChord(pitches, inversion = 0) {
  const list = pitches.map(parsePitch).sort((a, b) => a.midi - b.midi);
  if (!list.length) return list;
  const inv = ((inversion % list.length) + list.length) % list.length;
  const rotated = list.slice(inv).concat(list.slice(0, inv).map((p) => makePitch(p.step, p.alter, p.octave + 1)));
  return rotated;
}
export function chordBass(pitches) { return [...pitches].map(parsePitch).sort((a, b) => a.midi - b.midi)[0] ?? null; }
export function chordRootGuess(pitches) {
  const identified = identifyChord(pitches);
  return identified[0]?.root ?? chordBass(pitches);
}
export function parseChordSymbol(symbol) {
  const raw = String(symbol).trim();
  const slash = raw.match(/^(.+?)\/([A-G](?:#|b|x|bb)?)$/);
  const main = slash ? slash[1] : raw;
  const bassName = slash ? slash[2] : null;
  const m = main.match(/^([A-G](?:#|b|x|bb)?)(.*)$/);
  if (!m) throw new SyntaxError(`cannot parse chord symbol: ${symbol}`);
  const rootName = m[1];
  let quality = m[2] ?? '';
  const aliases = { major: '', minor: 'm', mi: 'm', ma7: 'maj7', Maj7: 'maj7', '-7': 'm7', 'ø': 'm7b5', o: 'dim', o7: 'dim7' };
  if (aliases[quality] !== undefined) quality = aliases[quality];
  if (!(quality in CHORD_TYPES)) throw new RangeError(`unknown chord quality in ${symbol}: ${quality}`);
  return { root: parsePitch(`${rootName}4`), rootName, quality, bass: bassName ? parsePitch(`${bassName}3`) : null, symbol: raw };
}
export function chordSymbol(root, quality = '', bass = null) {
  const rootName = pitchName(root, false);
  if (!bass || pitchClassOf(bass) === pitchClassOf(root)) return `${rootName}${quality}`;
  return `${rootName}${quality}/${pitchName(bass, false)}`;
}
export function pitchesForChordSymbol(symbol, octave = 4) {
  const parsed = parseChordSymbol(symbol);
  const root = makePitch(parsed.root.step, parsed.root.alter, octave);
  let pitches = buildChord(root, parsed.quality);
  if (parsed.bass) {
    const bass = makePitch(parsed.bass.step, parsed.bass.alter, octave - 1);
    pitches = [bass, ...pitches.filter((p) => p.pitchClass !== bass.pitchClass || p.midi > bass.midi + 12)];
  }
  return pitches;
}
export function identifyChord(pitches) {
  const list = pitches.map(parsePitch);
  if (!list.length) return [];
  const pcs = [...new Set(list.map((p) => p.pitchClass))];
  const bass = chordBass(list);
  const results = [];
  const qualities = Object.keys(CHORD_TYPES).filter((q) => !['maj', 'M', 'min', '-', '°', '+', 'M7', 'Δ7', 'ø7', '°7'].includes(q));
  for (let rootPc = 0; rootPc < 12; rootPc++) {
    const rel = pcs.map((pc) => mod12(pc - rootPc)).sort((a, b) => a - b);
    for (const quality of qualities) {
      const intervals = [...new Set(CHORD_TYPES[quality].map(mod12))].sort((a, b) => a - b);
      const exact = rel.length === intervals.length && rel.every((v, i) => v === intervals[i]);
      const subset = rel.every((v) => intervals.includes(v)) && rel.includes(0);
      if (!exact && !subset) continue;
      const rootPitch = list.find((p) => p.pitchClass === rootPc) ?? parsePitch('C4');
      const rootName = pitchName(rootPitch, false);
      const inversion = intervals.findIndex((iv) => mod12(rootPc + iv) === bass.pitchClass);
      results.push({
        root: makePitch(rootPitch.step, rootPitch.alter, 4), rootName, quality,
        symbol: chordSymbol(rootPitch, quality, bass.pitchClass === rootPc ? null : bass),
        bass, inversion: Math.max(0, inversion), exact,
        missing: intervals.filter((iv) => !rel.includes(iv)),
        score: (exact ? 100 : 50) - (intervals.length - rel.length) * 5 + (bass.pitchClass === rootPc ? 10 : 0) - quality.length,
      });
    }
  }
  return results.sort((a, b) => b.score - a.score);
}
export function isChordTone(pitch, root, quality = '') {
  return chordIntervals(quality).map(mod12).includes(mod12(midiOf(pitch) - midiOf(root)));
}
export function chordTensions(root, quality = '') {
  const tones = new Set(chordIntervals(quality).map(mod12));
  const labels = { 1: 'b9', 2: '9', 3: '#9', 5: '11', 6: '#11', 8: 'b13', 9: '13' };
  return Object.entries(labels).filter(([semi]) => !tones.has(Number(semi))).map(([, label]) => label);
}
export function diatonicChords(root, type = 'major', sevenths = false) {
  const scale = buildScale(root, type);
  const chords = [];
  for (let degree = 0; degree < 7; degree++) {
    const notes = [0, 2, 4, ...(sevenths ? [6] : [])].map((offset) => {
      const idx = degree + offset;
      const base = scale[idx % 7];
      return makePitch(base.step, base.alter, base.octave + Math.floor(idx / 7));
    });
    const identified = identifyChord(notes)[0];
    chords.push({ degree: degree + 1, root: notes[0], pitches: notes, quality: identified?.quality ?? '', symbol: identified?.symbol ?? pitchName(notes[0], false), roman: romanNumeral(degree + 1, identified?.quality ?? '', type) });
  }
  return chords;
}
const ROMANS = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];
export function romanNumeral(degree, quality = '', mode = 'major') {
  let roman = ROMANS[degree - 1] ?? String(degree);
  const minorish = ['m', 'm7', 'm6', 'm9', 'm11', 'dim', 'dim7', 'm7b5'].includes(quality);
  if (minorish) roman = roman.toLowerCase();
  if (quality === 'dim' || quality === 'dim7') roman += '°';
  if (quality === 'm7b5') roman += 'ø';
  if (quality === 'aug') roman += '+';
  if (['7', 'maj7', 'm7', 'dim7', 'm7b5'].includes(quality)) roman += '7';
  if (mode === 'minor' && degree === 5 && quality === '7') roman = 'V7';
  return roman;
}
export function parseRomanNumeral(text, keyRoot, mode = 'major') {
  const m = String(text).trim().match(/^([b#]?)([ivIV]+)(°|ø|\+)?(maj7|7|6|9)?$/);
  if (!m) throw new SyntaxError(`cannot parse roman numeral: ${text}`);
  const roman = m[2].toUpperCase();
  const degree = ROMANS.indexOf(roman) + 1;
  if (!degree) throw new RangeError(`bad roman numeral: ${text}`);
  const scaleType = mode === 'minor' ? 'harmonicMinor' : 'major';
  const scale = buildScale(keyRoot, scaleType);
  let root = scale[degree - 1];
  if (m[1] === 'b') root = transposeSemitones(root, -1, 'flat');
  if (m[1] === '#') root = transposeSemitones(root, 1, 'sharp');
  const isLower = m[2] === m[2].toLowerCase();
  let quality = isLower ? 'm' : '';
  if (m[3] === '°') quality = m[4] === '7' ? 'dim7' : 'dim';
  else if (m[3] === 'ø') quality = 'm7b5';
  else if (m[3] === '+') quality = 'aug';
  else if (m[4] === '7') quality = isLower ? 'm7' : (degree === 5 || mode === 'minor' ? '7' : 'maj7');
  else if (m[4] === 'maj7') quality = 'maj7';
  else if (m[4] === '6') quality = isLower ? 'm6' : '6';
  else if (m[4] === '9') quality = isLower ? 'm9' : '9';
  if (mode === 'minor' && degree === 5 && !isLower && !m[4]) quality = '';
  return { degree, root, quality, symbol: chordSymbol(root, quality), pitches: buildChord(root, quality) };
}
export function progressionFromRomans(romans, keyRoot, mode = 'major') {
  return romans.map((r) => parseRomanNumeral(r, keyRoot, mode));
}
export function secondaryDominant(targetRoot) {
  const root = transposeByInterval(parsePitch(targetRoot), 'P5');
  return { root, quality: '7', symbol: chordSymbol(root, '7'), target: parsePitch(targetRoot) };
}
export function tritoneSubstitution(dominantRoot) {
  const root = transposeSemitones(parsePitch(dominantRoot), 6, 'flat');
  return { root, quality: '7', symbol: chordSymbol(root, '7') };
}
export function voiceLeadingDistance(chordA, chordB) {
  const a = chordA.map(midiOf).sort((x, y) => x - y);
  const b = chordB.map(midiOf).sort((x, y) => x - y);
  const n = Math.min(a.length, b.length);
  let total = 0;
  for (let i = 0; i < n; i++) total += Math.abs(a[i] - b[i]);
  return total + Math.abs(a.length - b.length) * 12;
}
export function smoothVoicing(previousPitches, root, quality = '', range = [48, 84]) {
  const base = buildChord(root, quality);
  const candidates = [];
  for (let inversion = 0; inversion < base.length; inversion++) {
    for (let octaveShift = -1; octaveShift <= 1; octaveShift++) {
      const voicing = invertChord(base, inversion).map((p) => makePitch(p.step, p.alter, p.octave + octaveShift));
      if (voicing.every((p) => p.midi >= range[0] && p.midi <= range[1])) candidates.push(voicing);
    }
  }
  candidates.sort((a, b) => voiceLeadingDistance(previousPitches, a) - voiceLeadingDistance(previousPitches, b));
  return candidates[0] ?? base;
}
export function openVoicing(pitches) {
  const list = [...pitches].map(parsePitch).sort((a, b) => a.midi - b.midi);
  return list.map((p, i) => (i % 2 === 1 ? makePitch(p.step, p.alter, p.octave + 1) : p)).sort((a, b) => a.midi - b.midi);
}
export function drop2Voicing(pitches) {
  const list = [...pitches].map(parsePitch).sort((a, b) => b.midi - a.midi);
  if (list.length < 3) return list.reverse();
  const second = list[1];
  const dropped = makePitch(second.step, second.alter, second.octave - 1);
  return [dropped, ...list.filter((_, i) => i !== 1)].sort((a, b) => a.midi - b.midi);
}
export function spreadVoicing(root, quality = '') {
  const chord = buildChord(root, quality);
  return chord.map((p, i) => (i >= 2 ? makePitch(p.step, p.alter, p.octave + 1) : p));
}
export function arpeggio(pitches, pattern = 'up', octaves = 1) {
  const list = [...pitches].map(parsePitch).sort((a, b) => a.midi - b.midi);
  const extended = [];
  for (let o = 0; o < octaves; o++) for (const p of list) extended.push(makePitch(p.step, p.alter, p.octave + o));
  if (pattern === 'down') return extended.reverse();
  if (pattern === 'upDown') return extended.concat([...extended].reverse().slice(1, -1));
  if (pattern === 'alberti') {
    const out = [];
    for (let i = 0; i + 2 < extended.length; i += 3) out.push(extended[i], extended[i + 2], extended[i + 1], extended[i + 2]);
    return out.length ? out : extended;
  }
  return extended;
}
export function commonTones(chordA, chordB) {
  const bPcs = new Set(chordB.map(pitchClassOf));
  return chordA.map(parsePitch).filter((p) => bPcs.has(p.pitchClass));
}
export function guideTones(root, quality = '') {
  const chord = buildChord(root, quality);
  return chord.filter((_, i) => i === 1 || i === 3);
}
export function shellVoicing(root, quality = '7') {
  const chord = buildChord(root, quality);
  return [chord[0], chord[1], chord[3]].filter(Boolean);
}
export function rootlessVoicing(root, quality = '9') {
  return buildChord(root, quality).slice(1);
}
export function polychord(upperRoot, upperQuality, lowerRoot, lowerQuality) {
  return { upper: buildChord(upperRoot, upperQuality), lower: buildChord(lowerRoot, lowerQuality), symbol: `${chordSymbol(upperRoot, upperQuality)}/${chordSymbol(lowerRoot, lowerQuality)}` };
}
export function upperStructureTriad(root, quality = '7') {
  const tensions = [transposeByInterval(parsePitch(root), 'M2'), transposeByInterval(parsePitch(root), 'A4'), transposeByInterval(parsePitch(root), 'M6')];
  return { pitches: tensions.map((p) => simplifyPitch(p)), over: chordSymbol(root, quality) };
}
export function keyCentersForChord(root, quality = '') {
  const pcs = chordIntervals(quality).map((i) => mod12(midiOf(root) + i));
  return identifyScale(pcs.map((pc) => pc + 60)).filter((r) => r.extra <= 3).slice(0, 8);
}
export function borrowedChords(keyRoot) {
  const parallel = diatonicChords(keyRoot, 'naturalMinor');
  return parallel.map((c) => ({ ...c, roman: romanNumeral(c.degree, c.quality, 'minor'), borrowed: true }));
}
export function neapolitanChord(keyRoot) {
  const root = transposeSemitones(transposeByInterval(parsePitch(keyRoot), 'm2'), 0, 'flat');
  return { root, quality: '', symbol: chordSymbol(root, ''), roman: 'bII', pitches: buildChord(root, '') };
}
export function augmentedSixthChord(keyRoot, variant = 'italian') {
  const tonic = parsePitch(keyRoot);
  const flatSix = transposeSemitones(transposeByInterval(tonic, 'm6'), 0, 'flat');
  const tonicPitch = makePitch(tonic.step, tonic.alter, tonic.octave);
  const sharpFour = transposeSemitones(transposeByInterval(tonic, 'A4'), 0, 'sharp');
  const pitches = [flatSix, tonicPitch, sharpFour];
  if (variant === 'french') pitches.splice(2, 0, transposeByInterval(tonic, 'M2'));
  if (variant === 'german') pitches.splice(2, 0, transposeByInterval(tonic, 'm3'));
  return { variant, pitches: pitches.sort((a, b) => a.midi - b.midi), symbol: `Aug6(${variant})` };
}
export function picardyThird(minorRoot) {
  const chord = buildChord(minorRoot, '');
  return { pitches: chord, symbol: chordSymbol(minorRoot, ''), roman: 'I' };
}
