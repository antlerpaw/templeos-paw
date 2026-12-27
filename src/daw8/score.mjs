import { clamp, clamp01, isNoteName, midiToNoteName, noteNameToMidi } from './util.mjs';
import { SATB, assignChordToSATB, getSection, isInRange } from './sections.mjs';
import { lyricLineToSyllables, phonemesForSyllableText } from './phonemes.mjs';
export const DYNAMICS = {
  pppp: 0.08, ppp: 0.14, pp: 0.22, p: 0.34, mp: 0.47, mf: 0.6, f: 0.74, ff: 0.87, fff: 0.96, ffff: 1,
  sfz: 0.92, fp: 0.7,
};
export function dynamicToVelocity(dynamic, fallback = 0.62) {
  if (typeof dynamic === 'number') return clamp01(dynamic);
  if (!dynamic) return fallback;
  const value = DYNAMICS[String(dynamic).toLowerCase()];
  if (value === undefined) throw new Error('unknown dynamic: ' + dynamic);
  return value;
}
export function velocityToDynamic(velocity) {
  const entries = Object.entries(DYNAMICS).filter(([name]) => name !== 'sfz' && name !== 'fp');
  let best = 'mf';
  let bestDiff = Infinity;
  for (const [name, value] of entries) {
    const diff = Math.abs(value - velocity);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = name;
    }
  }
  return best;
}
export const DURATION_BEATS = {
  w: 4, whole: 4, h: 2, half: 2, q: 1, quarter: 1, '8': 0.5, eighth: 0.5,
  '16': 0.25, sixteenth: 0.25, '32': 0.125, breve: 8, longa: 16,
};
export function parseDurationBeats(duration) {
  if (typeof duration === 'number') return duration;
  const text = String(duration).trim().toLowerCase();
  const triplet = text.endsWith('t');
  const dotted = text.replace(/t$/, '');
  const dots = (dotted.match(/\./g) || []).length;
  const baseText = dotted.replace(/\./g, '');
  const base = DURATION_BEATS[baseText];
  if (base === undefined) throw new Error('unknown duration: ' + duration);
  let beats = base;
  let add = base / 2;
  for (let i = 0; i < dots; i++) {
    beats += add;
    add /= 2;
  }
  if (triplet) beats *= 2 / 3;
  return beats;
}
export class TempoMap {
  constructor(points = [{ beat: 0, bpm: 84 }]) {
    this.points = points.slice().sort((a, b) => a.beat - b.beat);
    if (!this.points.length || this.points[0].beat > 0) this.points.unshift({ beat: 0, bpm: 84 });
  }
  bpmAtBeat(beat) {
    let bpm = this.points[0].bpm;
    for (const point of this.points) {
      if (point.beat <= beat) bpm = point.bpm;
      if (point.ritardandoTo && beat >= point.beat && beat <= point.beat + (point.ritardandoBeats || 4)) {
        const t = (beat - point.beat) / (point.ritardandoBeats || 4);
        bpm = point.bpm + (point.ritardandoTo - point.bpm) * t;
      }
    }
    return bpm;
  }
  beatToSeconds(beat) {
    let seconds = 0;
    let cursor = 0;
    const step = 0.05;
    while (cursor < beat) {
      const chunk = Math.min(step, beat - cursor);
      const bpm = this.bpmAtBeat(cursor + chunk / 2);
      seconds += (chunk * 60) / bpm;
      cursor += chunk;
    }
    return seconds;
  }
  durationSeconds(startBeat, beats) {
    return this.beatToSeconds(startBeat + beats) - this.beatToSeconds(startBeat);
  }
  secondsToBeat(seconds) {
    let low = 0;
    let high = Math.max(16, seconds * 4);
    for (let i = 0; i < 48; i++) {
      const mid = (low + high) / 2;
      if (this.beatToSeconds(mid) < seconds) low = mid;
      else high = mid;
    }
    return (low + high) / 2;
  }
}
const CHORD_QUALITIES = {
  '': [0, 4, 7], maj: [0, 4, 7], m: [0, 3, 7], min: [0, 3, 7], dim: [0, 3, 6],
  aug: [0, 4, 8], sus2: [0, 2, 7], sus4: [0, 5, 7], '5': [0, 7], '6': [0, 4, 7, 9],
  m6: [0, 3, 7, 9], '7': [0, 4, 7, 10], maj7: [0, 4, 7, 11], m7: [0, 3, 7, 10],
  dim7: [0, 3, 6, 9], halfdim7: [0, 3, 6, 10], add9: [0, 4, 7, 14], '9': [0, 4, 7, 10, 14],
};
export function parseChordSymbol(symbol, octave = 4) {
  const match = /^([A-Ga-g])(#|b)?([^/]*)(?:\/([A-Ga-g])(#|b)?)?$/.exec(String(symbol).trim());
  if (!match) throw new Error('invalid chord symbol: ' + symbol);
  const rootName = match[1].toUpperCase() + (match[2] || '') + octave;
  const root = noteNameToMidi(rootName);
  const qualityText = (match[3] || '').trim();
  const intervals = CHORD_QUALITIES[qualityText];
  if (!intervals) throw new Error('unknown chord quality: ' + qualityText);
  const pitches = intervals.map((interval) => root + interval);
  let bass = null;
  if (match[4]) {
    bass = noteNameToMidi(match[4].toUpperCase() + (match[5] || '') + (octave - 1));
    pitches.unshift(bass);
  }
  return { symbol, root, quality: qualityText || 'maj', pitches, bass };
}
const ROMAN_DEGREES = { i: 0, ii: 2, iii: 4, iv: 5, v: 7, vi: 9, vii: 11 };
export function romanChord(roman, keyMidi = 60) {
  const match = /^(b|#)?(VII|VI|IV|V|III|II|I|vii|vi|iv|v|iii|ii|i)(°|o|\+|7|maj7|m7)?$/.exec(String(roman).trim());
  if (!match) throw new Error('invalid roman numeral: ' + roman);
  const numeral = match[2].toLowerCase();
  const isMajor = match[2] === match[2].toUpperCase();
  let root = keyMidi + ROMAN_DEGREES[numeral];
  if (match[1] === 'b') root -= 1;
  if (match[1] === '#') root += 1;
  let intervals = isMajor ? [0, 4, 7] : [0, 3, 7];
  if (match[3] === '°' || match[3] === 'o') intervals = [0, 3, 6];
  if (match[3] === '+') intervals = [0, 4, 8];
  if (match[3] === '7') intervals = [...intervals, isMajor ? 10 : 10];
  if (match[3] === 'maj7') intervals = [...intervals, 11];
  return { roman, root, pitches: intervals.map((i) => root + i) };
}
function normalizeNoteInput(item, sectionId) {
  if (typeof item === 'string') {
    if (item === 'r' || item === 'rest' || item === '-') return { rest: true, beats: 1 };
    const parts = item.split(':');
    return { note: parts[0], beats: parts[1] ? parseDurationBeats(parts[1]) : 1, section: sectionId };
  }
  return { ...item, section: item.section || sectionId };
}
export function compileScore(score, options = {}) {
  const tempoMap = score.tempoMap instanceof TempoMap
    ? score.tempoMap
    : new TempoMap(score.tempoChanges || [{ beat: 0, bpm: score.tempo || score.bpm || 84 }]);
  const lang = score.lang || options.lang || 'pl';
  const events = [];
  const warnings = [];
  const parts = score.parts || {};
  for (const [sectionId, part] of Object.entries(parts)) {
    getSection(sectionId);
    const items = Array.isArray(part) ? part : part.notes || [];
    const lyrics = !Array.isArray(part) && part.lyrics ? lyricLineToSyllables(part.lyrics, lang) : null;
    let beat = part.startBeat || 0;
    let currentDynamic = (!Array.isArray(part) && part.dynamic) || score.dynamic || 'mf';
    let currentArticulation = (!Array.isArray(part) && part.articulation) || score.articulation || 'legato';
    let lyricIndex = 0;
    let phraseId = 0;
    let previousEvent = null;
    for (const rawItem of items) {
      const item = normalizeNoteInput(rawItem, sectionId);
      if (item.dynamic) currentDynamic = item.dynamic;
      if (item.articulation) currentArticulation = item.articulation;
      if (item.phraseStart) phraseId += 1;
      const beats = item.beats ?? (item.duration ? parseDurationBeats(item.duration) : 1);
      if (item.rest) {
        beat += beats;
        previousEvent = null;
        if (item.breath) phraseId += 1;
        continue;
      }
      const pitches = [];
      if (item.chord) {
        const chordPitches = Array.isArray(item.chord) ? item.chord : parseChordSymbol(item.chord, item.octave || 4).pitches;
        for (const pitch of chordPitches) pitches.push(typeof pitch === 'string' ? noteNameToMidi(pitch) : pitch);
      } else if (item.notes) {
        for (const pitch of item.notes) pitches.push(typeof pitch === 'string' ? noteNameToMidi(pitch) : pitch);
      } else if (item.note !== undefined || item.midi !== undefined) {
        pitches.push(item.midi ?? noteNameToMidi(item.note));
      } else {
        warnings.push({ section: sectionId, beat, message: 'item without pitch skipped' });
        beat += beats;
        continue;
      }
      let syllable = item.syllable || item.lyric || null;
      let phonemes = item.phonemes || null;
      if (!syllable && lyrics && lyricIndex < lyrics.length) {
        syllable = lyrics[lyricIndex].text;
        phonemes = lyrics[lyricIndex].phonemes;
        lyricIndex += 1;
      }
      if (syllable && !phonemes) phonemes = phonemesForSyllableText(syllable, lang);
      const velocity = dynamicToVelocity(item.dynamic || currentDynamic) * clamp(item.velocityScale ?? 1, 0.2, 1.4);
      const start = tempoMap.beatToSeconds(beat);
      const duration = tempoMap.durationSeconds(beat, beats);
      pitches.forEach((midi, divisiIndex) => {
        if (item.tie && previousEvent && previousEvent.midi === midi && pitches.length === 1) {
          previousEvent.duration += duration;
          previousEvent.beats += beats;
          previousEvent.tied = true;
          return;
        }
        const event = {
          section: sectionId,
          midi,
          noteName: midiToNoteName(midi),
          start,
          beat,
          beats,
          duration,
          velocity: clamp01(velocity),
          dynamic: item.dynamic || currentDynamic,
          articulation: item.articulation || currentArticulation,
          syllable: syllable || 'a',
          phonemes,
          lang,
          divisiIndex: pitches.length > 1 ? divisiIndex : 0,
          divisiCount: pitches.length,
          phraseId,
          slur: Boolean(item.slur),
          accent: Boolean(item.accent),
        };
        if (!isInRange(sectionId, midi)) {
          warnings.push({ section: sectionId, beat, midi, message: midiToNoteName(midi) + ' outside ' + sectionId + ' range' });
        }
        events.push(event);
        if (pitches.length === 1) previousEvent = event;
      });
      beat += beats;
      if (item.breathAfter) {
        beat += item.breathBeats || 0.5;
        phraseId += 1;
        previousEvent = null;
      }
    }
  }
  if (score.chords) {
    let beat = score.chordsStartBeat || 0;
    let previousAssignment = null;
    for (const chordItem of score.chords) {
      const beats = chordItem.beats ?? parseDurationBeats(chordItem.duration || 'w');
      let pitches;
      if (chordItem.roman) pitches = romanChord(chordItem.roman, chordItem.keyMidi || 60).pitches;
      else if (typeof chordItem.chord === 'string') pitches = parseChordSymbol(chordItem.chord, chordItem.octave || 4).pitches;
      else pitches = (chordItem.pitches || chordItem.chord || []).map((p) => (typeof p === 'string' ? noteNameToMidi(p) : p));
      const assignment = chordItem.assignment || assignChordToSATB(pitches.slice(-4), previousAssignment);
      previousAssignment = assignment;
      const syllable = chordItem.syllable || 'a';
      for (const sectionId of SATB) {
        if (assignment[sectionId] === undefined) continue;
        events.push({
          section: sectionId,
          midi: assignment[sectionId],
          noteName: midiToNoteName(assignment[sectionId]),
          start: tempoMap.beatToSeconds(beat),
          beat,
          beats,
          duration: tempoMap.durationSeconds(beat, beats),
          velocity: dynamicToVelocity(chordItem.dynamic || score.dynamic || 'mf'),
          dynamic: chordItem.dynamic || score.dynamic || 'mf',
          articulation: chordItem.articulation || score.articulation || 'legato',
          syllable,
          phonemes: phonemesForSyllableText(syllable, lang),
          lang,
          divisiIndex: 0,
          divisiCount: 1,
          phraseId: chordItem.phraseId || 0,
          slur: false,
          accent: Boolean(chordItem.accent),
        });
      }
      beat += beats;
    }
  }
  events.sort((a, b) => a.start - b.start || a.section.localeCompare(b.section) || b.midi - a.midi);
  const totalBeats = events.reduce((max, e) => Math.max(max, e.beat + e.beats), 0);
  return {
    title: score.title || 'Untitled choir score',
    lang,
    tempoMap,
    events,
    warnings,
    totalBeats,
    duration: tempoMap.beatToSeconds(totalBeats),
  };
}
export function transposeEvents(events, semitones) {
  return events.map((event) => ({
    ...event,
    midi: event.midi + semitones,
    noteName: midiToNoteName(event.midi + semitones),
  }));
}
export function quantizeEvents(events, gridBeats = 0.25) {
  return events.map((event) => ({
    ...event,
    beat: Math.round(event.beat / gridBeats) * gridBeats,
    beats: Math.max(gridBeats, Math.round(event.beats / gridBeats) * gridBeats),
  }));
}
export function eventsInPhrase(events, phraseId) {
  return events.filter((event) => event.phraseId === phraseId);
}
export function phraseBoundaries(events) {
  const phrases = new Map();
  for (const event of events) {
    const key = event.section + ':' + event.phraseId;
    if (!phrases.has(key)) phrases.set(key, { section: event.section, phraseId: event.phraseId, start: event.start, end: event.start + event.duration, notes: 0 });
    const phrase = phrases.get(key);
    phrase.start = Math.min(phrase.start, event.start);
    phrase.end = Math.max(phrase.end, event.start + event.duration);
    phrase.notes += 1;
  }
  return [...phrases.values()].sort((a, b) => a.start - b.start);
}
export function validateScore(compiled) {
  const problems = [];
  for (const event of compiled.events) {
    if (event.duration <= 0) problems.push({ type: 'duration', event, message: 'non-positive duration' });
    if (event.midi < 24 || event.midi > 96) problems.push({ type: 'pitch', event, message: 'pitch outside choir scope' });
    if (!isInRange(event.section, event.midi)) problems.push({ type: 'range', event, message: 'outside section range' });
  }
  const bySection = {};
  for (const event of compiled.events) {
    bySection[event.section] = bySection[event.section] || [];
    bySection[event.section].push(event);
  }
  for (const [sectionId, own] of Object.entries(bySection)) {
    const sorted = own.slice().sort((a, b) => a.start - b.start);
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1];
      const current = sorted[i];
      const overlaps = current.start < prev.start + prev.duration - 0.001;
      const sameDivisi = prev.divisiCount <= 1 && current.divisiCount <= 1;
      if (overlaps && sameDivisi && prev.midi !== current.midi) {
        problems.push({ type: 'overlap', section: sectionId, message: 'overlapping notes without divisi at beat ' + current.beat });
      }
    }
  }
  return problems;
}
export function scoreStats(compiled) {
  const events = compiled.events;
  const sections = {};
  for (const event of events) {
    sections[event.section] = (sections[event.section] || 0) + 1;
  }
  const midis = events.map((e) => e.midi);
  return {
    title: compiled.title,
    notes: events.length,
    duration: compiled.duration,
    totalBeats: compiled.totalBeats,
    sections,
    low: midis.length ? Math.min(...midis) : null,
    high: midis.length ? Math.max(...midis) : null,
    warnings: compiled.warnings.length,
    phrases: phraseBoundaries(events).length,
  };
}
export function crescendoEvents(events, fromDynamic, toDynamic, startBeat, endBeat) {
  const from = dynamicToVelocity(fromDynamic);
  const to = dynamicToVelocity(toDynamic);
  return events.map((event) => {
    if (event.beat < startBeat || event.beat > endBeat) return { ...event };
    const t = (event.beat - startBeat) / Math.max(0.001, endBeat - startBeat);
    return { ...event, velocity: clamp01(from + (to - from) * t) };
  });
}
export function parseMelodyLine(line, sectionId = 'soprano') {
  return String(line).trim().split(/\s+/).filter(Boolean).map((token) => {
    if (token === 'r' || token.startsWith('r:')) {
      return { rest: true, beats: token.includes(':') ? parseDurationBeats(token.split(':')[1]) : 1 };
    }
    const [notePart, durationPart] = token.split(':');
    if (!isNoteName(notePart)) throw new Error('invalid melody token: ' + token);
    return { note: notePart, beats: durationPart ? parseDurationBeats(durationPart) : 1, section: sectionId };
  });
}
