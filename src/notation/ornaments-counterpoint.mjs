// Ornament realization, figured bass, melodic analysis, counterpoint checks.
import { parsePitch, makePitch, diatonicNumber, pitchFromDiatonic, transposeSemitones, midiOf, pitchName } from './pitch.mjs';
import { makeFraction, multiplyFraction, fractionValue } from './rhythm.mjs';
import { buildChord, buildScale, identifyChord } from './scales-chords.mjs';
import { makeNote } from './score.mjs';
function diatonicNeighbor(pitch, steps, keySignature = {}) {
  const natural = pitchFromDiatonic(diatonicNumber(pitch) + steps, 0);
  return makePitch(natural.step, keySignature[natural.step] ?? 0, natural.octave);
}
export function realizeTrill(pitch, duration, options = {}) {
  const main = parsePitch(pitch);
  const upper = diatonicNeighbor(main, 1, options.keySignature);
  const alternations = options.alternations ?? 6;
  const each = multiplyFraction(duration, makeFraction(1, alternations + 1));
  const events = [];
  for (let i = 0; i < alternations; i++) events.push(makeNote(i % 2 === 0 ? upper : main, each));
  events.push(makeNote(diatonicNeighbor(main, -1, options.keySignature), each));
  return events;
}
export function realizeMordent(pitch, duration, options = {}) {
  const main = parsePitch(pitch);
  const neighbor = diatonicNeighbor(main, options.inverted ? -1 : 1, options.keySignature);
  const short = multiplyFraction(duration, makeFraction(1, 4));
  const rest = multiplyFraction(duration, makeFraction(1, 2));
  return [makeNote(main, short), makeNote(neighbor, short), makeNote(main, rest)];
}
export function realizeTurn(pitch, duration, options = {}) {
  const main = parsePitch(pitch);
  const upper = diatonicNeighbor(main, 1, options.keySignature);
  const lower = diatonicNeighbor(main, -1, options.keySignature);
  const each = multiplyFraction(duration, makeFraction(1, 4));
  const order = options.inverted ? [lower, main, upper, main] : [upper, main, lower, main];
  return order.map((p) => makeNote(p, each));
}
export function realizeAppoggiatura(pitch, duration, options = {}) {
  const main = parsePitch(pitch);
  const grace = diatonicNeighbor(main, options.fromBelow ? -1 : 1, options.keySignature);
  const half = multiplyFraction(duration, makeFraction(1, 2));
  return [makeNote(grace, half), makeNote(main, half)];
}
export function realizeAcciaccatura(pitch, duration, options = {}) {
  const main = parsePitch(pitch);
  const grace = diatonicNeighbor(main, options.fromBelow ? -1 : 1, options.keySignature);
  const crushed = makeFraction(1, 32);
  const remaining = makeFraction(duration.numerator * 32 - duration.denominator, duration.denominator * 32);
  return [makeNote(grace, crushed, { grace: true }), makeNote(main, remaining.numerator > 0 ? remaining : duration)];
}
export function realizeGlissando(fromPitch, toPitch, duration, options = {}) {
  const from = midiOf(fromPitch); const to = midiOf(toPitch);
  const steps = Math.abs(to - from);
  if (steps === 0) return [makeNote(fromPitch, duration)];
  const each = multiplyFraction(duration, makeFraction(1, steps + 1));
  const events = [];
  for (let i = 0; i <= steps; i++) {
    const midi = from + Math.sign(to - from) * i;
    events.push(makeNote(transposeSemitones(parsePitch('C4'), midi - 60, options.prefer ?? 'sharp'), each));
  }
  return events;
}
export function realizeArpeggio(pitches, duration, options = {}) {
  const list = [...pitches].map(parsePitch).sort((a, b) => a.midi - b.midi);
  const order = options.direction === 'down' ? [...list].reverse() : list;
  const each = multiplyFraction(duration, makeFraction(1, Math.max(1, order.length)));
  return order.map((p) => makeNote(p, each));
}
export function realizeOrnament(name, pitch, duration, options = {}) {
  const table = { trill: realizeTrill, mordent: realizeMordent, turn: realizeTurn, appoggiatura: realizeAppoggiatura, acciaccatura: realizeAcciaccatura };
  const fn = table[String(name).toLowerCase()];
  if (!fn) throw new RangeError(`unknown ornament: ${name}`);
  return fn(pitch, duration, options);
}
export const FIGURED_BASS = Object.freeze({
  '': { intervals: [3, 5], quality: '', inversion: 0, label: 'root position triad' },
  '6': { intervals: [3, 6], quality: '', inversion: 1, label: 'first inversion' },
  '64': { intervals: [4, 6], quality: '', inversion: 2, label: 'second inversion' },
  '7': { intervals: [3, 5, 7], quality: '7', inversion: 0, label: 'root position seventh' },
  '65': { intervals: [3, 5, 6], quality: '7', inversion: 1, label: 'first inversion seventh' },
  '43': { intervals: [3, 4, 6], quality: '7', inversion: 2, label: 'second inversion seventh' },
  '42': { intervals: [2, 4, 6], quality: '7', inversion: 3, label: 'third inversion seventh' },
  '2': { intervals: [2, 4, 6], quality: '7', inversion: 3, label: 'third inversion seventh' },
});
export function parseFiguredBass(figures) {
  const raw = String(figures).replace(/\s+/g, '');
  const accidentals = [];
  const digits = raw.replace(/([#b♯♭])(\d)/g, (_, acc, digit) => { accidentals.push({ digit: Number(digit), alter: acc === '#' || acc === '♯' ? 1 : -1 }); return digit; });
  const spec = FIGURED_BASS[digits];
  if (!spec) throw new RangeError(`unknown figured bass: ${figures}`);
  return { ...spec, figures: digits, accidentals };
}
export function realizeFiguredBass(bassPitch, figures, keySignature = {}) {
  const bass = parsePitch(bassPitch);
  const spec = parseFiguredBass(figures);
  const upper = spec.intervals.map((interval) => {
    const natural = pitchFromDiatonic(diatonicNumber(bass) + interval - 1, 0);
    const accidental = spec.accidentals.find((a) => a.digit === interval);
    const alter = accidental ? accidental.alter : (keySignature[natural.step] ?? 0);
    return makePitch(natural.step, alter, natural.octave);
  });
  const pitches = [bass, ...upper];
  const identified = identifyChord(pitches)[0];
  return { bass, figures: spec.figures, label: spec.label, pitches, chord: identified?.symbol ?? null, quality: identified?.quality ?? null };
}
export function figuredBassForChord(root, quality = '', inversion = 0) {
  const seventh = ['7', 'maj7', 'm7', 'dim7', 'm7b5'].includes(quality);
  if (!seventh) return ['', '6', '64'][inversion] ?? '';
  return ['7', '65', '43', '42'][inversion] ?? '7';
}
export function melodicContour(pitches) {
  const list = pitches.map(parsePitch);
  const directions = [];
  for (let i = 1; i < list.length; i++) {
    const diff = list[i].midi - list[i - 1].midi;
    directions.push(diff > 0 ? 'up' : diff < 0 ? 'down' : 'same');
  }
  const intervals = directions.map((_, i) => list[i + 1].midi - list[i].midi);
  const climax = list.reduce((best, p, i) => (p.midi > list[best].midi ? i : best), 0);
  return {
    directions, intervals,
    contour: directions.map((d) => ({ up: 'U', down: 'D', same: 'S' }[d])).join(''),
    climaxIndex: climax, climaxPitch: list[climax]?.name ?? null,
    range: list.length ? Math.max(...list.map((p) => p.midi)) - Math.min(...list.map((p) => p.midi)) : 0,
    leaps: intervals.filter((i) => Math.abs(i) > 4).length,
    steps: intervals.filter((i) => Math.abs(i) > 0 && Math.abs(i) <= 2).length,
  };
}
export function findMotif(pitches, motifIntervals) {
  const list = pitches.map(parsePitch);
  const hits = [];
  for (let i = 0; i + motifIntervals.length < list.length; i++) {
    const intervals = motifIntervals.map((_, j) => list[i + j + 1].midi - list[i + j].midi);
    if (intervals.every((v, j) => v === motifIntervals[j])) hits.push(i);
  }
  return hits;
}
export function invertMelody(pitches, axisPitch) {
  const axis = midiOf(axisPitch ?? pitches[0]);
  return pitches.map((p) => transposeSemitones(parsePitch('C4'), (2 * axis - midiOf(p)) - 60));
}
export function retrograde(pitches) { return [...pitches].reverse().map(parsePitch); }
export function retrogradeInversion(pitches, axisPitch) { return retrograde(invertMelody(pitches, axisPitch)); }
export function augmentMelody(events, factor = 2) {
  return events.map((event) => ({ ...event, duration: multiplyFraction(event.duration, makeFraction(factor)) }));
}
export function diminishMelody(events, factor = 2) {
  return events.map((event) => ({ ...event, duration: multiplyFraction(event.duration, makeFraction(1, factor)) }));
}
export function sequenceMelody(pitches, stepSemitones, repetitions = 3) {
  const out = [];
  for (let r = 0; r < repetitions; r++) for (const p of pitches) out.push(transposeSemitones(p, stepSemitones * r));
  return out;
}
export function checkSpeciesCounterpoint(cantusFirmus, counterpoint) {
  const cf = cantusFirmus.map(parsePitch);
  const cp = counterpoint.map(parsePitch);
  const problems = [];
  const length = Math.min(cf.length, cp.length);
  const consonant = new Set([0, 3, 4, 7, 8, 9]);
  for (let i = 0; i < length; i++) {
    const interval = Math.abs(cp[i].midi - cf[i].midi) % 12;
    if (!consonant.has(interval)) problems.push({ index: i, type: 'dissonance', interval });
    if (i > 0) {
      const prevInterval = Math.abs(cp[i - 1].midi - cf[i - 1].midi) % 12;
      const bothMoved = cp[i].midi !== cp[i - 1].midi && cf[i].midi !== cf[i - 1].midi;
      if (bothMoved && interval === prevInterval && (interval === 7 || interval === 0)) {
        problems.push({ index: i, type: interval === 7 ? 'parallel-fifths' : 'parallel-octaves' });
      }
      const leap = Math.abs(cp[i].midi - cp[i - 1].midi);
      if (leap === 6) problems.push({ index: i, type: 'tritone-leap' });
      if (leap > 12) problems.push({ index: i, type: 'leap-over-octave', semitones: leap });
    }
  }
  if (length) {
    const first = Math.abs(cp[0].midi - cf[0].midi) % 12;
    const last = Math.abs(cp[length - 1].midi - cf[length - 1].midi) % 12;
    if (![0, 7].includes(first)) problems.push({ index: 0, type: 'should-begin-perfect' });
    if (![0, 7].includes(last)) problems.push({ index: length - 1, type: 'should-end-perfect' });
  }
  return { ok: problems.length === 0, problems };
}
export function harmonizeMelody(pitches, keyName = 'C', mode = 'major') {
  const scaleType = mode === 'minor' ? 'harmonicMinor' : 'major';
  const scale = buildScale(`${keyName}4`, scaleType);
  const chords = [];
  for (let degree = 0; degree < 7; degree++) {
    const notes = [0, 2, 4].map((offset) => scale[(degree + offset) % 7]);
    const identified = identifyChord(notes)[0];
    chords.push({ degree: degree + 1, root: notes[0], quality: identified?.quality ?? '', symbol: identified?.symbol ?? pitchName(notes[0], false), pitchClasses: notes.map((n) => n.pitchClass) });
  }
  return pitches.map((pitch) => {
    const pc = parsePitch(pitch).pitchClass;
    const matches = chords.filter((c) => c.pitchClasses.includes(pc));
    const rank = (d) => { const i = [1, 5, 4, 6, 2, 3, 7].indexOf(d); return i < 0 ? 99 : i; };
    const preferred = matches.sort((a, b) => rank(a.degree) - rank(b.degree))[0];
    return { pitch: parsePitch(pitch).name, chord: preferred?.symbol ?? null, degree: preferred?.degree ?? null, alternatives: matches.map((c) => c.symbol) };
  });
}
export function bassLineForChords(symbols) {
  return symbols.map((symbol) => {
    const m = String(symbol).match(/^([A-G](?:#|b)?)/);
    return m ? parsePitch(`${m[1]}2`) : null;
  });
}
export function walkingBass(symbols, beatsPerChord = 4) {
  const roots = bassLineForChords(symbols);
  const line = [];
  roots.forEach((root, i) => {
    if (!root) return;
    const next = roots[i + 1] ?? root;
    const approach = transposeSemitones(next, -1);
    const fifth = transposeSemitones(root, 7);
    const third = transposeSemitones(root, 4);
    const pattern = [root, third, fifth, approach];
    for (let beat = 0; beat < beatsPerChord; beat++) line.push(pattern[beat % pattern.length]);
  });
  return line;
}
export function albertiBass(root, quality = '', repetitions = 2) {
  const chord = buildChord(root, quality);
  const pattern = [chord[0], chord[2] ?? chord[0], chord[1] ?? chord[0], chord[2] ?? chord[0]];
  const out = [];
  for (let i = 0; i < repetitions; i++) out.push(...pattern);
  return out;
}
export function pedalPoint(pitch, measures, timeSignatureMeasure) {
  const events = [];
  for (let i = 0; i < measures; i++) events.push(makeNote(pitch, timeSignatureMeasure, { tieStart: i < measures - 1, tieStop: i > 0 }));
  return events;
}
export function totalOrnamentDuration(events) {
  return events.reduce((sum, e) => sum + fractionValue(e.duration), 0);
}
