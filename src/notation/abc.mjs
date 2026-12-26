// ABC notation parser/exporter (subset: headers, notes, chords, tuplets, broken rhythm).
import { Score, makeNote, makeRest } from './score.mjs';
import { makeFraction, parseTimeSignature, multiplyFraction, addFractions } from './rhythm.mjs';
import { keySignatureFor, makePitch } from './pitch.mjs';
export const ABC_KEYS = Object.freeze({
  C: 'C', G: 'G', D: 'D', A: 'A', E: 'E', B: 'B', 'F#': 'F#', F: 'F', Bb: 'Bb', Eb: 'Eb', Ab: 'Ab', Db: 'Db',
  Am: 'C', Em: 'G', Bm: 'D', 'F#m': 'A', Dm: 'F', Gm: 'Bb', Cm: 'Eb', Fm: 'Ab',
});
export function abcKeyToScoreKey(abcKey) {
  const raw = String(abcKey).trim().split(/\s+/)[0];
  const minor = raw.endsWith('m') && !raw.endsWith('maj');
  const majorEquivalent = ABC_KEYS[raw];
  if (!majorEquivalent) return { keyName: raw.replace(/m$/, ''), mode: minor ? 'minor' : 'major', keySignature: {} };
  let signature = {};
  try { signature = keySignatureFor(majorEquivalent); } catch { signature = {}; }
  return { keyName: raw.replace(/m$/, ''), mode: minor ? 'minor' : 'major', keySignature: signature };
}
export function parseAbcHeader(lines) {
  const header = {};
  const bodyLines = [];
  let inBody = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (!inBody && /^[A-Z]:/.test(trimmed)) {
      const field = trimmed[0];
      header[field] = trimmed.slice(2).trim();
      if (field === 'K') inBody = true;
    } else if (trimmed && !trimmed.startsWith('%')) bodyLines.push(trimmed);
  }
  return { header, body: bodyLines.join(' ') };
}
function parseAbcLength(text, unit) {
  if (!text) return unit;
  if (text === '/') return multiplyFraction(unit, makeFraction(1, 2));
  let m = text.match(/^(\d+)$/);
  if (m) return multiplyFraction(unit, makeFraction(Number(m[1])));
  m = text.match(/^\/(\d+)$/);
  if (m) return multiplyFraction(unit, makeFraction(1, Number(m[1])));
  m = text.match(/^(\d+)\/(\d+)$/);
  if (m) return multiplyFraction(unit, makeFraction(Number(m[1]), Number(m[2])));
  m = text.match(/^(\/+)$/);
  if (m) return multiplyFraction(unit, makeFraction(1, 2 ** m[1].length));
  throw new SyntaxError(`bad ABC length: ${text}`);
}
function abcPitch(letter, marks, accidental, keySignature, measureAccidentals) {
  const step = letter.toUpperCase();
  let octave = letter === letter.toUpperCase() ? 4 : 5;
  for (const mark of marks) octave += mark === "'" ? 1 : -1;
  let alter;
  if (accidental !== null) alter = accidental;
  else if (measureAccidentals.has(`${step}${octave}`)) alter = measureAccidentals.get(`${step}${octave}`);
  else alter = keySignature[step] ?? 0;
  if (accidental !== null) measureAccidentals.set(`${step}${octave}`, alter);
  return makePitch(step, alter, octave);
}
export function tokenizeAbcBody(body) {
  const tokens = [];
  let i = 0;
  const text = String(body);
  while (i < text.length) {
    const ch = text[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (ch === '%') { while (i < text.length && text[i] !== '\n') i++; continue; }
    if (text.startsWith('"', i)) {
      const end = text.indexOf('"', i + 1);
      tokens.push({ type: 'annotation', value: text.slice(i + 1, end < 0 ? text.length : end) });
      i = end < 0 ? text.length : end + 1; continue;
    }
    if (text.startsWith('!'.repeat(1), i) && text.indexOf('!', i + 1) > i) {
      const end = text.indexOf('!', i + 1);
      tokens.push({ type: 'decoration', value: text.slice(i + 1, end) });
      i = end + 1; continue;
    }
    if (ch === '(' && /\d/.test(text[i + 1] ?? '')) {
      const m = text.slice(i).match(/^\((\d+)(?::(\d+))?(?::(\d+))?/);
      tokens.push({ type: 'tuplet', count: Number(m[1]), normal: m[2] ? Number(m[2]) : null, span: m[3] ? Number(m[3]) : Number(m[1]) });
      i += m[0].length; continue;
    }
    if (ch === '(' || ch === ')') { tokens.push({ type: ch === '(' ? 'slurStart' : 'slurEnd' }); i++; continue; }
    if (text.startsWith('|:'.slice(0, 2), i) || text.startsWith(':|', i) || text.startsWith('||', i) || text.startsWith('|]', i) || ch === '|') {
      const m = text.slice(i).match(/^(\|:|:\||\|\||\|\]|\|)/);
      tokens.push({ type: 'barline', value: m[1] });
      i += m[1].length; continue;
    }
    if (ch === '[' && /\d/.test(text[i + 1] ?? '')) {
      tokens.push({ type: 'ending', value: Number(text[i + 1]) });
      i += 2; continue;
    }
    if (ch === '[') {
      const end = text.indexOf(']', i);
      if (end < 0) throw new SyntaxError('unterminated ABC chord');
      const inside = text.slice(i + 1, end);
      const rest = text.slice(end + 1).match(/^(\d+\/\d+|\d+|\/+\d*|\/)?/)[0];
      tokens.push({ type: 'chord', value: inside, length: rest });
      i = end + 1 + rest.length; continue;
    }
    if (ch === '{') {
      const end = text.indexOf('}', i);
      tokens.push({ type: 'grace', value: text.slice(i + 1, end < 0 ? text.length : end) });
      i = end < 0 ? text.length : end + 1; continue;
    }
    if (ch === '>' || ch === '<') {
      let count = 0;
      while (text[i] === ch) { count++; i++; }
      tokens.push({ type: 'broken', direction: ch, count });
      continue;
    }
    if (ch === '-') { tokens.push({ type: 'tie' }); i++; continue; }
    if (ch === '.') { tokens.push({ type: 'decoration', value: 'staccato' }); i++; continue; }
    if (ch === '~') { tokens.push({ type: 'decoration', value: 'roll' }); i++; continue; }
    if ('zZx'.includes(ch)) {
      const rest = text.slice(i + 1).match(/^(\d+\/\d+|\d+|\/+\d*|\/)?/)[0];
      tokens.push({ type: 'rest', length: rest, invisible: ch === 'x' });
      i += 1 + rest.length; continue;
    }
    const noteMatch = text.slice(i).match(/^(\^\^|__|[\^_=])?([A-Ga-g])([',]*)(\d+\/\d+|\d+|\/+\d*|\/)?/);
    if (noteMatch) {
      const accText = noteMatch[1];
      const accidental = accText === undefined ? null : accText === '^' ? 1 : accText === '^^' ? 2 : accText === '_' ? -1 : accText === '__' ? -2 : 0;
      tokens.push({ type: 'note', letter: noteMatch[2], marks: noteMatch[3], accidental, length: noteMatch[4] ?? '' });
      i += noteMatch[0].length; continue;
    }
    i++; // skip unknown character rather than failing whole tune
  }
  return tokens;
}
function parseChordInside(inside, keySignature, measureAccidentals) {
  const pitches = [];
  const re = /(\^\^|__|[\^_=])?([A-Ga-g])([',]*)/g;
  let m;
  while ((m = re.exec(inside)) !== null) {
    const accText = m[1];
    const accidental = accText === undefined ? null : accText === '^' ? 1 : accText === '^^' ? 2 : accText === '_' ? -1 : accText === '__' ? -2 : 0;
    pitches.push(abcPitch(m[2], m[3], accidental, keySignature, measureAccidentals));
  }
  return pitches;
}
export function parseABC(text) {
  const lines = String(text).split(/\r?\n/);
  const { header, body } = parseAbcHeader(lines);
  const meter = header.M && header.M !== 'none' ? parseTimeSignature(header.M === 'C' ? '4/4' : header.M === 'C|' ? '2/2' : header.M) : parseTimeSignature('4/4');
  let unit = makeFraction(1, 8);
  if (header.L) {
    const m = header.L.match(/^(\d+)\/(\d+)$/);
    if (m) unit = makeFraction(Number(m[1]), Number(m[2]));
  } else if (meter.numerator / meter.denominator < 0.75) unit = makeFraction(1, 16);
  const { keyName, mode, keySignature } = abcKeyToScoreKey(header.K ?? 'C');
  let tempo = 120;
  if (header.Q) {
    const q = header.Q.match(/=(\d+)/) ?? header.Q.match(/^(\d+)$/);
    if (q) tempo = Number(q[1]);
  }
  const score = new Score({ title: header.T ?? 'ABC Tune', composer: header.C ?? '', tempo, timeSignature: meter, keyName, keySignature });
  score.metadata.abcHeader = header;
  score.metadata.mode = mode;
  const staff = score.addStaff({ name: header.T ?? 'Melody', clef: 'treble', keyName, keySignature, timeSignature: meter });
  let measure = staff.addMeasure({ timeSignature: meter });
  let measureAccidentals = new Map();
  let tupletRemaining = 0; let tupletFactor = makeFraction(1);
  let pendingTie = false;
  let brokenNext = null;
  let pendingChordSymbol = null;
  const tokens = tokenizeAbcBody(body);
  const eventsInMeasure = () => measure.events(1).length;
  function applyModifiers(duration) {
    let result = duration;
    if (tupletRemaining > 0) { result = multiplyFraction(result, tupletFactor); tupletRemaining--; }
    if (brokenNext) { result = multiplyFraction(result, brokenNext); brokenNext = null; }
    return result;
  }
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index];
    if (token.type === 'barline') {
      if (token.value === '|:') measure.repeatStart = true;
      if (token.value === ':|') measure.repeatEnd = true;
      if (token.value === '|]') measure.barline = 'final';
      if (index < tokens.length - 1) {
        measure = staff.addMeasure({ timeSignature: meter });
        measureAccidentals = new Map();
        if (pendingChordSymbol) { measure.chordSymbol = pendingChordSymbol; pendingChordSymbol = null; }
      }
      continue;
    }
    if (token.type === 'ending') { measure.ending = token.value; continue; }
    if (token.type === 'annotation') {
      if (/^[A-G]/.test(token.value)) {
        if (eventsInMeasure() === 0) measure.chordSymbol = token.value;
        else pendingChordSymbol = token.value;
      }
      continue;
    }
    if (token.type === 'tuplet') {
      const normal = token.normal ?? (token.count === 3 ? 2 : token.count === 2 ? 3 : 4);
      tupletRemaining = token.span;
      tupletFactor = makeFraction(normal, token.count);
      continue;
    }
    if (token.type === 'tie') {
      const events = measure.events(1);
      if (events.length) events[events.length - 1].tieStart = true;
      pendingTie = true;
      continue;
    }
    if (token.type === 'broken') {
      const events = measure.events(1);
      const factor = makeFraction(2 ** token.count + 1, 2 ** token.count);
      const inverse = makeFraction(1, 2 ** token.count);
      if (events.length) {
        const prev = events[events.length - 1];
        prev.duration = multiplyFraction(prev.duration, token.direction === '>' ? factor : inverse);
      }
      brokenNext = token.direction === '>' ? inverse : factor;
      continue;
    }
    if (token.type === 'grace') {
      for (const graceToken of tokenizeAbcBody(token.value)) {
        if (graceToken.type !== 'note') continue;
        const pitch = abcPitch(graceToken.letter, graceToken.marks, graceToken.accidental, keySignature, measureAccidentals);
        measure.add(makeNote(pitch, makeFraction(1, 32), { grace: true }));
      }
      continue;
    }
    if (token.type === 'rest') {
      const duration = applyModifiers(parseAbcLength(token.length, unit));
      measure.add(makeRest(duration));
      pendingTie = false;
      continue;
    }
    if (token.type === 'note') {
      const pitch = abcPitch(token.letter, token.marks, token.accidental, keySignature, measureAccidentals);
      const duration = applyModifiers(parseAbcLength(token.length, unit));
      measure.add(makeNote(pitch, duration, { tieStop: pendingTie }));
      pendingTie = false;
      continue;
    }
    if (token.type === 'chord') {
      const pitches = parseChordInside(token.value, keySignature, measureAccidentals);
      const duration = applyModifiers(parseAbcLength(token.length, unit));
      if (pitches.length) measure.add(makeNote(pitches, duration, { tieStop: pendingTie }));
      pendingTie = false;
      continue;
    }
  }
  // Drop trailing empty measure created by final barline handling edge cases.
  while (staff.measures.length > 1 && staff.measures[staff.measures.length - 1].events(1).length === 0) staff.measures.pop();
  return score;
}
export function pitchToAbc(pitch, keySignature = {}) {
  const p = pitch;
  let accidental = '';
  const keyAlter = keySignature[p.step] ?? 0;
  if (p.alter !== keyAlter) accidental = p.alter === 1 ? '^' : p.alter === 2 ? '^^' : p.alter === -1 ? '_' : p.alter === -2 ? '__' : '=';
  let letter; let marks = '';
  if (p.octave <= 4) { letter = p.step; marks = ','.repeat(4 - p.octave); }
  else { letter = p.step.toLowerCase(); marks = "'".repeat(p.octave - 5); }
  return `${accidental}${letter}${marks}`;
}
export function durationToAbc(duration, unit = makeFraction(1, 8)) {
  const ratio = (duration.numerator / duration.denominator) / (unit.numerator / unit.denominator);
  if (Math.abs(ratio - 1) < 1e-9) return '';
  if (Number.isInteger(ratio)) return String(ratio);
  const frac = makeFraction(Math.round(ratio * 64), 64);
  if (frac.numerator === 1) return `/${frac.denominator}`;
  return `${frac.numerator}/${frac.denominator}`;
}
export function exportABC(score, options = {}) {
  const staff = score.staves[options.staffIndex ?? 0];
  if (!staff) throw new RangeError('score has no staff to export');
  const unit = options.unit ?? makeFraction(1, 8);
  const lines = [];
  lines.push(`X:${options.reference ?? 1}`);
  lines.push(`T:${score.title}`);
  if (score.composer) lines.push(`C:${score.composer}`);
  lines.push(`M:${staff.timeSignature.label}`);
  lines.push(`L:${unit.numerator}/${unit.denominator}`);
  lines.push(`Q:1/4=${score.tempo}`);
  lines.push(`K:${staff.keyName ?? score.keyName ?? 'C'}`);
  const measureTexts = staff.measures.map((measure) => {
    const parts = [];
    if (measure.chordSymbol) parts.push(`"${measure.chordSymbol}"`);
    for (const event of measure.events(1)) {
      if (event.grace) continue;
      if (event.type === 'rest') parts.push(`z${durationToAbc(event.duration, unit)}`);
      else if (event.pitches.length > 1) parts.push(`[${event.pitches.map((p) => pitchToAbc(p, staff.keySignature)).join('')}]${durationToAbc(event.duration, unit)}`);
      else parts.push(`${pitchToAbc(event.pitches[0], staff.keySignature)}${durationToAbc(event.duration, unit)}`);
      if (event.tieStart) parts.push('-');
    }
    return parts.join(' ');
  });
  for (let i = 0; i < measureTexts.length; i += 4) {
    lines.push(measureTexts.slice(i, i + 4).join(' | ') + ' |');
  }
  return lines.join('\n') + '\n';
}
export function abcRoundTrip(score) { return parseABC(exportABC(score)); }
export function validateABC(text) {
  const problems = [];
  try {
    const score = parseABC(text);
    if (!score.staves[0]?.measures.length) problems.push('no measures parsed');
    const notes = score.notesFlat().length;
    if (!notes) problems.push('no notes parsed');
  } catch (error) { problems.push(error.message); }
  return { ok: problems.length === 0, problems };
}
export function abcNoteCount(text) { return parseABC(text).notesFlat().length; }
export function totalAbcDuration(text) {
  const score = parseABC(text);
  return score.eventsFlat().reduce((acc, row) => addFractions(acc, row.event.duration), makeFraction(0));
}
