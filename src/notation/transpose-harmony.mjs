// Transposition (incl. transposing instruments) and harmony analysis.
import { parsePitch, transposeSemitones, transposeByInterval, pitchName, keySignatureFor, fifthsForKey, mod12 } from './pitch.mjs';
import { identifyChord, romanNumeral, buildScale, isInScale } from './scales-chords.mjs';
import { fractionValue } from './rhythm.mjs';
export const INSTRUMENT_TRANSPOSITIONS = Object.freeze({
  concert: 0, piano: 0, violin: 0, flute: 0, oboe: 0, bassoon: 0, trombone: 0, tuba: 0,
  clarinetBb: 2, trumpetBb: 2, sopranoSaxBb: 2, tenorSaxBb: 14,
  altoSaxEb: 9, baritoneSaxEb: 21, hornF: 7, englishHornF: 7,
  clarinetA: 3, trumpetD: -2, piccolo: -12, guitar: 12, doubleBass: 12, contrabassoon: 12,
  celesta: -12, xylophone: -12, bassClarinetBb: 14,
});
export function instrumentTransposition(name) {
  const key = Object.keys(INSTRUMENT_TRANSPOSITIONS).find((k) => k.toLowerCase() === String(name).replace(/[\s-]/g, '').toLowerCase());
  if (!key) throw new RangeError(`unknown instrument: ${name}`);
  return INSTRUMENT_TRANSPOSITIONS[key];
}
export function writtenPitch(concertPitch, instrument) {
  return transposeSemitones(concertPitch, instrumentTransposition(instrument));
}
export function concertPitch(written, instrument) {
  return transposeSemitones(written, -instrumentTransposition(instrument));
}
export function transposeScoreSemitones(score, semitones, prefer = 'sharp') {
  const copy = score.transposeAll((p) => transposeSemitones(p, semitones, prefer));
  const newKey = transposeSemitones(parsePitch(`${score.keyName}4`), semitones, prefer);
  copy.keyName = pitchName(newKey, false);
  try { copy.keySignature = keySignatureFor(copy.keyName); } catch { copy.keySignature = {}; }
  for (const staff of copy.staves) {
    staff.keyName = copy.keyName;
    staff.keySignature = copy.keySignature;
    for (const measure of staff.measures) if (measure.chordSymbol) measure.chordSymbol = transposeChordSymbol(measure.chordSymbol, semitones, prefer);
  }
  return copy;
}
export function transposeScoreInterval(score, interval, direction = 1) {
  const semitones = (typeof interval === 'string' ? null : interval.semitones);
  const copy = score.transposeAll((p) => transposeByInterval(p, interval, direction));
  const newKey = transposeByInterval(parsePitch(`${score.keyName}4`), interval, direction);
  copy.keyName = pitchName(newKey, false);
  try { copy.keySignature = keySignatureFor(copy.keyName); } catch { copy.keySignature = {}; }
  for (const staff of copy.staves) { staff.keyName = copy.keyName; staff.keySignature = copy.keySignature; }
  void semitones;
  return copy;
}
export function transposeToKey(score, targetKey) {
  const from = parsePitch(`${score.keyName}4`).midi;
  const to = parsePitch(`${targetKey}4`).midi;
  let diff = mod12(to - from);
  if (diff > 6) diff -= 12;
  const prefer = (() => { try { return fifthsForKey(targetKey) < 0 ? 'flat' : 'sharp'; } catch { return 'sharp'; } })();
  const copy = transposeScoreSemitones(score, diff, prefer);
  copy.keyName = targetKey;
  try { copy.keySignature = keySignatureFor(targetKey); } catch { /* keep */ }
  for (const staff of copy.staves) { staff.keyName = targetKey; staff.keySignature = copy.keySignature; }
  return copy;
}
export function transposeChordSymbol(symbol, semitones, prefer = 'sharp') {
  const m = String(symbol).match(/^([A-G](?:#|b)?)([^/]*)(?:\/([A-G](?:#|b)?))?$/);
  if (!m) return symbol;
  const root = transposeSemitones(parsePitch(`${m[1]}4`), semitones, prefer);
  let out = `${pitchName(root, false)}${m[2] ?? ''}`;
  if (m[3]) out += `/${pitchName(transposeSemitones(parsePitch(`${m[3]}4`), semitones, prefer), false)}`;
  return out;
}
export function easiestKeyFor(score, candidates = ['C', 'G', 'D', 'F', 'Bb', 'Eb', 'A', 'E']) {
  return candidates.map((key) => {
    const transposed = transposeToKey(score, key);
    const accidentals = transposed.notesFlat().reduce((sum, row) => sum + row.event.pitches.filter((p) => p.alter !== (transposed.keySignature[p.step] ?? 0)).length, 0);
    let fifths = 0;
    try { fifths = Math.abs(fifthsForKey(key)); } catch { fifths = 7; }
    return { key, accidentals, fifths, score: accidentals + fifths * 2 };
  }).sort((a, b) => a.score - b.score);
}
export function keySignatureAfterTranspose(keyName, semitones) {
  const prefer = semitones < 0 ? 'flat' : 'sharp';
  const newKey = pitchName(transposeSemitones(parsePitch(`${keyName}4`), semitones, prefer), false);
  let fifths = null;
  try { fifths = fifthsForKey(newKey); } catch { fifths = null; }
  return { keyName: newKey, fifths };
}
export function analyzeMeasureHarmony(measure, keyName = 'C', mode = 'major') {
  const pitchWeights = new Map();
  for (const events of measure.voices.values()) {
    for (const event of events) {
      if (event.type === 'rest') continue;
      for (const pitch of event.pitches) {
        const weight = fractionValue(event.duration);
        const existing = pitchWeights.get(pitch.pitchClass);
        if (!existing || weight > existing.weight) pitchWeights.set(pitch.pitchClass, { pitch, weight });
        else existing.weight += weight;
      }
    }
  }
  const pitches = [...pitchWeights.values()].map((v) => v.pitch);
  if (!pitches.length) return { measure: measure.number, chord: null, roman: null, pitches: [], nonChordTones: [] };
  const identified = identifyChord(pitches)[0] ?? null;
  const roman = identified ? romanForChord(identified.root, identified.quality, keyName, mode) : null;
  const chordPcs = identified ? new Set(pitches.filter((p) => isChordPitchClass(p, identified)).map((p) => p.pitchClass)) : new Set();
  return {
    measure: measure.number,
    chord: identified ? identified.symbol : null,
    root: identified?.rootName ?? null,
    quality: identified?.quality ?? null,
    inversion: identified?.inversion ?? 0,
    roman,
    function: harmonicFunction(roman),
    pitches: pitches.map((p) => p.name),
    nonChordTones: pitches.filter((p) => !chordPcs.has(p.pitchClass)).map((p) => p.name),
    inKey: pitches.every((p) => isInScale(p, `${keyName}4`, mode === 'minor' ? 'harmonicMinor' : 'major')),
  };
}
function isChordPitchClass(pitch, identified) {
  const intervals = { '': [0, 4, 7], m: [0, 3, 7], dim: [0, 3, 6], aug: [0, 4, 8], '7': [0, 4, 7, 10], maj7: [0, 4, 7, 11], m7: [0, 3, 7, 10], m7b5: [0, 3, 6, 10], dim7: [0, 3, 6, 9], '6': [0, 4, 7, 9], m6: [0, 3, 7, 9], sus4: [0, 5, 7], sus2: [0, 2, 7], '9': [0, 2, 4, 7, 10], m9: [0, 2, 3, 7, 10], maj9: [0, 2, 4, 7, 11], add9: [0, 2, 4, 7] }[identified.quality] ?? [0, 4, 7];
  return intervals.includes(mod12(pitch.pitchClass - identified.root.pitchClass));
}
export function romanForChord(root, quality, keyName = 'C', mode = 'major') {
  const scale = buildScale(`${keyName}4`, mode === 'minor' ? 'naturalMinor' : 'major');
  const degreeIndex = scale.findIndex((p) => p.pitchClass === parsePitch(root).pitchClass);
  if (degreeIndex < 0) {
    const rel = mod12(parsePitch(root).pitchClass - parsePitch(`${keyName}4`).pitchClass);
    const flatDegrees = { 1: 'bII', 3: 'bIII', 6: 'bV', 8: 'bVI', 10: 'bVII' };
    const base = flatDegrees[rel];
    if (!base) return null;
    return quality === 'm' ? base.toLowerCase() : base;
  }
  return romanNumeral(degreeIndex + 1, quality, mode);
}
export function harmonicFunction(roman) {
  if (!roman) return 'unknown';
  const upper = roman.replace(/[^IViv]/g, '').toUpperCase();
  if (['I', 'III', 'VI'].includes(upper)) return 'tonic';
  if (['II', 'IV'].includes(upper)) return 'subdominant';
  if (['V', 'VII'].includes(upper)) return 'dominant';
  return 'unknown';
}
export function analyzeHarmony(score, options = {}) {
  const keyName = options.keyName ?? score.keyName ?? 'C';
  const mode = options.mode ?? score.metadata?.mode ?? 'major';
  const staff = score.staves[options.staffIndex ?? 0];
  if (!staff) return [];
  // Merge pitches across staves per measure for a fuller picture.
  const measureCount = score.measureCount();
  const results = [];
  for (let i = 0; i < measureCount; i++) {
    const merged = { number: i + 1, voices: new Map() };
    let voiceCounter = 1;
    for (const s of score.staves) {
      const measure = s.measures[i];
      if (!measure) continue;
      for (const events of measure.voices.values()) merged.voices.set(voiceCounter++, events);
    }
    results.push(analyzeMeasureHarmony(merged, keyName, mode));
  }
  return results;
}
export function detectCadences(analysis) {
  const cadences = [];
  for (let i = 1; i < analysis.length; i++) {
    const prev = analysis[i - 1]; const current = analysis[i];
    if (!prev.roman || !current.roman) continue;
    const prevBase = prev.roman.replace(/[^IViv]/g, '').toUpperCase();
    const currentBase = current.roman.replace(/[^IViv]/g, '').toUpperCase();
    let type = null;
    if (prevBase === 'V' && currentBase === 'I') type = prev.inversion === 0 && current.inversion === 0 ? 'perfect authentic' : 'imperfect authentic';
    else if (prevBase === 'IV' && currentBase === 'I') type = 'plagal';
    else if (currentBase === 'V') type = 'half';
    else if (prevBase === 'V' && currentBase === 'VI') type = 'deceptive';
    if (type) cadences.push({ measure: current.measure, from: prev.roman, to: current.roman, type });
  }
  return cadences;
}
export function detectModulation(analysis, keyName = 'C') {
  const hints = [];
  analysis.forEach((row, i) => {
    if (row.chord && !row.inKey) hints.push({ measure: row.measure, chord: row.chord, suggestion: `chromatic chord in ${keyName}; possible secondary dominant or modulation`, index: i });
  });
  return hints;
}
export function estimateKey(score) {
  const weights = new Array(12).fill(0);
  for (const row of score.notesFlat()) for (const pitch of row.event.pitches) weights[pitch.pitchClass] += fractionValue(row.event.duration);
  const majorProfile = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
  const minorProfile = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
  const candidates = [];
  for (let tonic = 0; tonic < 12; tonic++) {
    for (const [mode, profile] of [['major', majorProfile], ['minor', minorProfile]]) {
      let correlation = 0;
      for (let pc = 0; pc < 12; pc++) correlation += weights[pc] * profile[mod12(pc - tonic)];
      const rootPitch = transposeSemitones(parsePitch('C4'), tonic, tonic > 6 ? 'flat' : 'sharp');
      candidates.push({ keyName: pitchName(rootPitch, false), mode, tonicPc: tonic, score: correlation });
    }
  }
  return candidates.sort((a, b) => b.score - a.score);
}
export function checkVoiceLeading(score, staffIndex = 0) {
  const staff = score.staves[staffIndex];
  const problems = [];
  if (!staff) return problems;
  const voices = new Map();
  for (const row of staff.iterateEvents()) {
    if (row.event.type === 'rest') continue;
    if (!voices.has(row.voice)) voices.set(row.voice, []);
    voices.get(row.voice).push(row);
  }
  for (const [voice, rows] of voices) {
    for (let i = 1; i < rows.length; i++) {
      const prev = rows[i - 1].event.pitches[0];
      const current = rows[i].event.pitches[0];
      const leap = Math.abs(current.midi - prev.midi);
      if (leap > 12) problems.push({ voice, measure: rows[i].measure.number, type: 'large-leap', from: prev.name, to: current.name, semitones: leap });
      if (leap === 6) problems.push({ voice, measure: rows[i].measure.number, type: 'tritone-leap', from: prev.name, to: current.name });
    }
  }
  // Parallel fifths/octaves between voice pairs at shared onsets.
  const voiceIds = [...voices.keys()];
  for (let a = 0; a < voiceIds.length; a++) for (let b = a + 1; b < voiceIds.length; b++) {
    const rowsA = voices.get(voiceIds[a]); const rowsB = voices.get(voiceIds[b]);
    const byOnsetB = new Map(rowsB.map((r) => [fractionValue(r.onset), r]));
    const pairs = rowsA.filter((r) => byOnsetB.has(fractionValue(r.onset))).map((r) => [r, byOnsetB.get(fractionValue(r.onset))]);
    for (let i = 1; i < pairs.length; i++) {
      const intervalPrev = Math.abs(pairs[i - 1][0].event.pitches[0].midi - pairs[i - 1][1].event.pitches[0].midi) % 12;
      const intervalNow = Math.abs(pairs[i][0].event.pitches[0].midi - pairs[i][1].event.pitches[0].midi) % 12;
      const movedA = pairs[i][0].event.pitches[0].midi !== pairs[i - 1][0].event.pitches[0].midi;
      const movedB = pairs[i][1].event.pitches[0].midi !== pairs[i - 1][1].event.pitches[0].midi;
      if (movedA && movedB && intervalPrev === intervalNow && (intervalNow === 7 || intervalNow === 0)) {
        problems.push({ voices: [voiceIds[a], voiceIds[b]], measure: pairs[i][0].measure.number, type: intervalNow === 7 ? 'parallel-fifths' : 'parallel-octaves' });
      }
    }
  }
  return problems;
}
export function nonChordToneAnalysis(score, keyName, mode = 'major') {
  const analysis = analyzeHarmony(score, { keyName, mode });
  const out = [];
  for (const row of analysis) for (const tone of row.nonChordTones) out.push({ measure: row.measure, pitch: tone, chord: row.chord });
  return out;
}
export function chordProgression(score, options = {}) {
  return analyzeHarmony(score, options).map((row) => row.chord).filter(Boolean);
}
export function romanProgression(score, options = {}) {
  return analyzeHarmony(score, options).map((row) => row.roman).filter(Boolean);
}
export function summarizeHarmony(score, options = {}) {
  const analysis = analyzeHarmony(score, options);
  const estimated = estimateKey(score)[0];
  return {
    key: `${options.keyName ?? score.keyName} ${options.mode ?? 'major'}`,
    estimatedKey: estimated ? `${estimated.keyName} ${estimated.mode}` : null,
    chords: analysis.map((r) => r.chord),
    romans: analysis.map((r) => r.roman),
    cadences: detectCadences(analysis),
    chromatic: detectModulation(analysis, options.keyName ?? score.keyName),
  };
}
