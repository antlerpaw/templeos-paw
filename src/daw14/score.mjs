import { clamp, midiToFreq } from './dsp.mjs';
import { PitchContour } from './glottal.mjs';
import { isVowel, wordToPhonemes } from './phonetics.mjs';
import { Rng } from './rng.mjs';
import { VOICE_TYPES } from './voice.mjs';

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const PART_ORDER = ['S', 'A', 'T', 'B'];
export const PART_VOICE_TYPES = { S: 'soprano', A: 'alto', T: 'tenor', B: 'bass' };

export const DYNAMICS = {
  pppp: { velocity: 18, gain: 0.12, effort: 0.18 },
  ppp: { velocity: 28, gain: 0.18, effort: 0.25 },
  pp: { velocity: 40, gain: 0.28, effort: 0.34 },
  p: { velocity: 54, gain: 0.4, effort: 0.45 },
  mp: { velocity: 68, gain: 0.54, effort: 0.56 },
  mf: { velocity: 82, gain: 0.68, effort: 0.68 },
  f: { velocity: 96, gain: 0.82, effort: 0.8 },
  ff: { velocity: 110, gain: 0.95, effort: 0.92 },
  fff: { velocity: 120, gain: 1.05, effort: 1 },
  sfz: { velocity: 118, gain: 1.0, effort: 0.98 },
};

export const ARTICULATIONS = {
  normal: { durationScale: 0.96, gainScale: 1, attackSec: 0.035, releaseSec: 0.055, legato: false },
  legato: { durationScale: 1.02, gainScale: 0.98, attackSec: 0.05, releaseSec: 0.04, legato: true, glideSec: 0.08 },
  staccato: { durationScale: 0.45, gainScale: 0.95, attackSec: 0.012, releaseSec: 0.03, legato: false },
  tenuto: { durationScale: 1.0, gainScale: 1.03, attackSec: 0.03, releaseSec: 0.07, legato: false },
  accent: { durationScale: 0.94, gainScale: 1.22, attackSec: 0.01, releaseSec: 0.05, legato: false, contour: 'accent' },
  marcato: { durationScale: 0.72, gainScale: 1.3, attackSec: 0.008, releaseSec: 0.04, legato: false, contour: 'accent' },
  portato: { durationScale: 0.78, gainScale: 1.0, attackSec: 0.025, releaseSec: 0.05, legato: false },
  fermata: { durationScale: 1.8, gainScale: 1.0, attackSec: 0.04, releaseSec: 0.12, legato: false },
  scoop: { durationScale: 0.98, gainScale: 0.98, attackSec: 0.045, releaseSec: 0.055, legato: false, contour: 'scoop' },
  fall: { durationScale: 0.98, gainScale: 0.96, attackSec: 0.03, releaseSec: 0.09, legato: false, contour: 'fall' },
};

export function parseNoteName(name) {
  if (typeof name === 'number') {
    return Math.round(name);
  }
  const match = String(name).trim().match(/^([A-Ga-g])([#b♯♭x]?)(-?\d+)$/);
  if (!match) {
    throw new RangeError(`cannot parse note name ${name}`);
  }
  const letter = match[1].toUpperCase();
  const accidental = match[2];
  const octave = parseInt(match[3], 10);
  const base = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[letter];
  let offset = 0;
  if (accidental === '#' || accidental === '♯') {
    offset = 1;
  } else if (accidental === 'b' || accidental === '♭') {
    offset = -1;
  } else if (accidental === 'x') {
    offset = 2;
  }
  return (octave + 1) * 12 + base + offset;
}

export function noteName(midi) {
  const rounded = Math.round(midi);
  const octave = Math.floor(rounded / 12) - 1;
  return `${NOTE_NAMES[((rounded % 12) + 12) % 12]}${octave}`;
}

export function pitchClass(midi) {
  return ((Math.round(midi) % 12) + 12) % 12;
}

export function intervalName(semitones) {
  const names = ['P1', 'm2', 'M2', 'm3', 'M3', 'P4', 'TT', 'P5', 'm6', 'M6', 'm7', 'M7', 'P8'];
  const absolute = Math.abs(Math.round(semitones));
  if (absolute <= 12) {
    return names[absolute];
  }
  const octaves = Math.floor(absolute / 12);
  const rest = absolute % 12;
  return `${names[rest]}+${octaves}va`;
}

export class TempoMap {
  constructor(points = [{ beat: 0, bpm: 72 }]) {
    if (!points.length) {
      throw new RangeError('tempo map needs at least one point');
    }
    this.points = points
      .map((point) => ({ beat: point.beat ?? 0, bpm: clamp(point.bpm ?? 72, 20, 300) }))
      .sort((a, b) => a.beat - b.beat);
    if (this.points[0].beat > 0) {
      this.points.unshift({ beat: 0, bpm: this.points[0].bpm });
    }
    this.segments = [];
    let seconds = 0;
    for (let i = 0; i < this.points.length; i++) {
      const point = this.points[i];
      const next = this.points[i + 1];
      const endBeat = next ? next.beat : Infinity;
      const secondsPerBeat = 60 / point.bpm;
      this.segments.push({ startBeat: point.beat, endBeat, bpm: point.bpm, secondsPerBeat, startSec: seconds });
      if (next) {
        seconds += (next.beat - point.beat) * secondsPerBeat;
      }
    }
  }

  static constant(bpm) {
    return new TempoMap([{ beat: 0, bpm }]);
  }

  bpmAtBeat(beat) {
    let bpm = this.points[0].bpm;
    for (const point of this.points) {
      if (beat >= point.beat) {
        bpm = point.bpm;
      }
    }
    return bpm;
  }

  beatToSeconds(beat) {
    for (const segment of this.segments) {
      if (beat >= segment.startBeat && beat < segment.endBeat) {
        return segment.startSec + (beat - segment.startBeat) * segment.secondsPerBeat;
      }
    }
    const last = this.segments[this.segments.length - 1];
    return last.startSec + (beat - last.startBeat) * last.secondsPerBeat;
  }

  secondsToBeat(seconds) {
    for (const segment of this.segments) {
      const segmentDuration = segment.endBeat === Infinity ? Infinity : (segment.endBeat - segment.startBeat) * segment.secondsPerBeat;
      if (seconds >= segment.startSec && seconds < segment.startSec + segmentDuration) {
        return segment.startBeat + (seconds - segment.startSec) / segment.secondsPerBeat;
      }
    }
    const last = this.segments[this.segments.length - 1];
    return last.startBeat + (seconds - last.startSec) / last.secondsPerBeat;
  }

  durationSeconds(startBeat, durationBeats) {
    return this.beatToSeconds(startBeat + durationBeats) - this.beatToSeconds(startBeat);
  }

  withRitardando(startBeat, endBeat, targetBpm, steps = 8) {
    const startBpm = this.bpmAtBeat(startBeat);
    const points = this.points.filter((point) => point.beat < startBeat);
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const beat = startBeat + (endBeat - startBeat) * t;
      const bpm = startBpm + (targetBpm - startBpm) * (t * t * (3 - 2 * t));
      points.push({ beat, bpm });
    }
    return new TempoMap(points);
  }
}

export class DynamicCurve {
  constructor(points = [{ beat: 0, dynamic: 'mf' }]) {
    this.points = points
      .map((point) => ({
        beat: point.beat ?? 0,
        gain: point.gain ?? (DYNAMICS[point.dynamic] ? DYNAMICS[point.dynamic].gain : 0.68),
        effort: point.effort ?? (DYNAMICS[point.dynamic] ? DYNAMICS[point.dynamic].effort : 0.68),
        velocity: point.velocity ?? (DYNAMICS[point.dynamic] ? DYNAMICS[point.dynamic].velocity : 82),
      }))
      .sort((a, b) => a.beat - b.beat);
  }

  atBeat(beat) {
    if (beat <= this.points[0].beat) {
      return { ...this.points[0] };
    }
    for (let i = 1; i < this.points.length; i++) {
      if (beat <= this.points[i].beat) {
        const a = this.points[i - 1];
        const b = this.points[i];
        const t = (beat - a.beat) / Math.max(b.beat - a.beat, 1e-9);
        return {
          beat,
          gain: a.gain + (b.gain - a.gain) * t,
          effort: a.effort + (b.effort - a.effort) * t,
          velocity: Math.round(a.velocity + (b.velocity - a.velocity) * t),
        };
      }
    }
    return { ...this.points[this.points.length - 1] };
  }
}

function expandTies(notes) {
  const out = [];
  let pending = null;
  const sorted = notes.slice().sort((a, b) => (a.beat ?? 0) - (b.beat ?? 0));
  for (const note of sorted) {
    if (pending && note.tieFromPrevious) {
      pending.durationBeats += note.durationBeats ?? note.dur ?? 1;
      if (!note.tieToNext) {
        out.push(pending);
        pending = null;
      }
      continue;
    }
    if (pending) {
      out.push(pending);
      pending = null;
    }
    const copy = { ...note, durationBeats: note.durationBeats ?? note.dur ?? 1 };
    if (note.tieToNext) {
      pending = copy;
    } else {
      out.push(copy);
    }
  }
  if (pending) {
    out.push(pending);
  }
  return out;
}

export function lyricSyllableToPhonemes(syllable, language = 'pl') {
  if (!syllable) {
    return ['a'];
  }
  const clean = String(syllable).replace(/[-_]+$/g, '').replace(/^[-_]+/g, '').trim();
  if (!clean || clean === '_') {
    return null;
  }
  const phonemes = wordToPhonemes(clean, language);
  return phonemes.length ? phonemes : ['a'];
}

export function vowelOfPhonemes(phonemes) {
  return phonemes.find((symbol) => isVowel(symbol)) || 'a';
}

export function compileScore(score, options = {}) {
  const tempoMap = score.tempoMap instanceof TempoMap
    ? score.tempoMap
    : new TempoMap(score.tempoPoints || [{ beat: 0, bpm: score.bpm ?? 72 }]);
  const dynamicCurve = score.dynamicCurve instanceof DynamicCurve
    ? score.dynamicCurve
    : new DynamicCurve(score.dynamicPoints || [{ beat: 0, dynamic: score.dynamic ?? 'mf' }]);
  const language = score.language ?? options.language ?? 'pl';
  const a4 = score.a4 ?? 440;
  const partsInput = score.parts || {};
  const compiledParts = {};
  let endBeat = 0;
  let endSec = 0;
  for (const partName of Object.keys(partsInput)) {
    const rawNotes = expandTies(partsInput[partName]);
    const events = [];
    let currentDynamic = null;
    let previousVowel = 'a';
    for (const note of rawNotes) {
      if (note.dynamic) {
        currentDynamic = note.dynamic;
      }
      if (note.rest || note.midi === null || note.note === 'rest') {
        endBeat = Math.max(endBeat, (note.beat ?? 0) + (note.durationBeats ?? 1));
        continue;
      }
      const beat = note.beat ?? 0;
      const durationBeats = note.durationBeats ?? note.dur ?? 1;
      const articulation = ARTICULATIONS[note.articulation ?? 'normal'] || ARTICULATIONS.normal;
      const dynamic = currentDynamic && !note.dynamicCurve
        ? DYNAMICS[currentDynamic]
        : dynamicCurve.atBeat(beat);
      const velocity = note.velocity ?? dynamic.velocity;
      const gain = clamp((note.gain ?? dynamic.gain) * articulation.gainScale * (velocity / 96), 0.02, 1.25);
      const effort = clamp(note.effort ?? dynamic.effort, 0.05, 1);
      const startSec = tempoMap.beatToSeconds(beat);
      const rawDurationSec = tempoMap.durationSeconds(beat, durationBeats);
      const durationSec = Math.max(0.05, rawDurationSec * articulation.durationScale);
      let phonemes;
      if (note.phonemes) {
        phonemes = note.phonemes.slice();
      } else if (note.lyric === '_' || note.melisma) {
        phonemes = [previousVowel];
      } else if (note.lyric) {
        phonemes = lyricSyllableToPhonemes(note.lyric, note.language ?? language) || [previousVowel];
      } else {
        phonemes = [score.defaultVowel ?? 'a'];
      }
      previousVowel = vowelOfPhonemes(phonemes);
      const midis = Array.isArray(note.midi) ? note.midi : Array.isArray(note.notes) ? note.notes.map(parseNoteName) : [parseNoteName(note.midi ?? note.note ?? 69)];
      let contour = null;
      if (articulation.contour === 'scoop') {
        contour = PitchContour.scoop(0.1, -60);
      } else if (articulation.contour === 'fall') {
        contour = PitchContour.fall(Math.min(0.25, durationSec * 0.5), -75);
      } else if (articulation.contour === 'accent') {
        contour = new PitchContour([
          { timeSec: 0, cents: 18 },
          { timeSec: 0.06, cents: 0 },
        ]);
      }
      midis.forEach((midi, chordIndex) => {
        events.push({
          part: partName,
          beat,
          durationBeats,
          startSec,
          durationSec,
          midi,
          noteName: noteName(midi),
          f0: midiToFreq(midi, a4),
          f0End: note.glissTo !== undefined ? midiToFreq(parseNoteName(note.glissTo), a4) : undefined,
          velocity,
          gain: gain / Math.sqrt(midis.length),
          effort,
          phonemes: phonemes.slice(),
          lyric: note.lyric ?? null,
          articulation: note.articulation ?? 'normal',
          legato: articulation.legato || Boolean(note.legato),
          glideSec: articulation.glideSec,
          attackSec: articulation.attackSec,
          releaseSec: articulation.releaseSec,
          contour,
          chordIndex,
          chordSize: midis.length,
          voiceType: note.voiceType ?? PART_VOICE_TYPES[partName] ?? 'alto',
        });
      });
      endBeat = Math.max(endBeat, beat + durationBeats);
      endSec = Math.max(endSec, startSec + durationSec);
    }
    events.sort((a, b) => a.startSec - b.startSec || b.midi - a.midi);
    compiledParts[partName] = events;
  }
  return {
    title: score.title ?? 'untitled',
    language,
    tempoMap,
    dynamicCurve,
    parts: compiledParts,
    endBeat,
    endSec,
    durationSec: endSec,
  };
}

export function splitDivisi(events, divisiCount) {
  if (divisiCount <= 1) {
    return [events.map((event) => ({ ...event, divisiIndex: 0, divisiCount: 1 }))];
  }
  const voices = Array.from({ length: divisiCount }, () => []);
  const byBeat = new Map();
  for (const event of events) {
    const key = `${event.beat}:${event.durationBeats}`;
    if (!byBeat.has(key)) {
      byBeat.set(key, []);
    }
    byBeat.get(key).push(event);
  }
  for (const group of byBeat.values()) {
    const sorted = group.slice().sort((a, b) => b.midi - a.midi);
    if (sorted.length >= divisiCount) {
      sorted.forEach((event, index) => {
        const voiceIndex = Math.min(index, divisiCount - 1);
        voices[voiceIndex].push({ ...event, divisiIndex: voiceIndex, divisiCount, gain: event.gain });
      });
    } else {
      for (let voiceIndex = 0; voiceIndex < divisiCount; voiceIndex++) {
        const source = sorted[voiceIndex % sorted.length];
        voices[voiceIndex].push({
          ...source,
          divisiIndex: voiceIndex,
          divisiCount,
          gain: source.gain / Math.sqrt(divisiCount),
          unisonDouble: sorted.length === 1,
        });
      }
    }
  }
  voices.forEach((voice) => voice.sort((a, b) => a.startSec - b.startSec));
  return voices;
}

export function humanizeEvents(events, options = {}) {
  const seed = options.seed ?? 42;
  const rng = new Rng(seed);
  const timingMs = options.timingMs ?? 9;
  const pitchCents = options.pitchCents ?? 5;
  const gainVariation = options.gainVariation ?? 0.07;
  const durationVariation = options.durationVariation ?? 0.025;
  let phraseDrift = 0;
  return events.map((event, index) => {
    if (index % 8 === 0) {
      phraseDrift = rng.gaussianClamped(0, timingMs * 0.35);
    }
    const timingOffsetSec = (phraseDrift + rng.gaussianClamped(0, timingMs)) / 1000;
    const detuneCents = rng.gaussianClamped(0, pitchCents) + (event.detuneCents ?? 0);
    const gain = event.gain * (1 + rng.gaussianClamped(0, gainVariation));
    const durationSec = Math.max(0.04, event.durationSec * (1 + rng.gaussianClamped(0, durationVariation)));
    return {
      ...event,
      startSec: Math.max(0, event.startSec + timingOffsetSec),
      durationSec,
      detuneCents,
      gain: clamp(gain, 0.02, 1.3),
      humanized: true,
      timingOffsetSec,
    };
  });
}

export function checkRanges(compiled) {
  const warnings = [];
  for (const [partName, events] of Object.entries(compiled.parts)) {
    const voiceType = PART_VOICE_TYPES[partName];
    if (!voiceType) {
      continue;
    }
    const range = VOICE_TYPES[voiceType].range;
    const tessitura = VOICE_TYPES[voiceType].tessitura;
    for (const event of events) {
      if (event.midi < range[0] || event.midi > range[1]) {
        warnings.push({
          type: 'out-of-range',
          part: partName,
          beat: event.beat,
          midi: event.midi,
          noteName: event.noteName,
          message: `${partName} ${event.noteName} outside ${noteName(range[0])}-${noteName(range[1])}`,
        });
      } else if (event.midi < tessitura[0] - 4 || event.midi > tessitura[1] + 4) {
        warnings.push({
          type: 'extreme-tessitura',
          part: partName,
          beat: event.beat,
          midi: event.midi,
          noteName: event.noteName,
          message: `${partName} ${event.noteName} far outside tessitura`,
        });
      }
    }
  }
  return warnings;
}

function noteAtBeat(events, beat) {
  let best = null;
  for (const event of events) {
    if (beat >= event.beat && beat < event.beat + event.durationBeats) {
      if (!best || event.midi > best.midi) {
        best = event;
      }
    }
  }
  return best;
}

export function analyzeVoiceLeading(compiled) {
  const issues = [];
  const beats = new Set();
  Object.values(compiled.parts).flat().forEach((event) => beats.add(event.beat));
  const sortedBeats = [...beats].sort((a, b) => a - b);
  const partNames = PART_ORDER.filter((part) => compiled.parts[part]);
  for (let i = 1; i < sortedBeats.length; i++) {
    const prevBeat = sortedBeats[i - 1];
    const beat = sortedBeats[i];
    for (let a = 0; a < partNames.length; a++) {
      for (let b = a + 1; b < partNames.length; b++) {
        const partA = partNames[a];
        const partB = partNames[b];
        const prevA = noteAtBeat(compiled.parts[partA], prevBeat);
        const prevB = noteAtBeat(compiled.parts[partB], prevBeat);
        const nowA = noteAtBeat(compiled.parts[partA], beat);
        const nowB = noteAtBeat(compiled.parts[partB], beat);
        if (!prevA || !prevB || !nowA || !nowB) {
          continue;
        }
        const prevInterval = Math.abs(prevA.midi - prevB.midi) % 12;
        const nowInterval = Math.abs(nowA.midi - nowB.midi) % 12;
        const movedA = nowA.midi - prevA.midi;
        const movedB = nowB.midi - prevB.midi;
        const similarMotion = movedA !== 0 && movedB !== 0 && Math.sign(movedA) === Math.sign(movedB);
        if (similarMotion && prevInterval === 7 && nowInterval === 7) {
          issues.push({ type: 'parallel-fifths', parts: [partA, partB], fromBeat: prevBeat, toBeat: beat });
        }
        if (similarMotion && prevInterval === 0 && nowInterval === 0 && prevA.midi !== prevB.midi) {
          issues.push({ type: 'parallel-octaves', parts: [partA, partB], fromBeat: prevBeat, toBeat: beat });
        }
        if (nowA.midi < nowB.midi && PART_ORDER.indexOf(partA) < PART_ORDER.indexOf(partB)) {
          issues.push({ type: 'voice-crossing', parts: [partA, partB], beat, notes: [nowA.noteName, nowB.noteName] });
        }
      }
    }
  }
  for (const partName of partNames) {
    const events = compiled.parts[partName].slice().sort((x, y) => x.beat - y.beat);
    for (let i = 1; i < events.length; i++) {
      const leap = events[i].midi - events[i - 1].midi;
      if (Math.abs(leap) > 12) {
        issues.push({ type: 'large-leap', part: partName, beat: events[i].beat, semitones: leap, interval: intervalName(leap) });
      }
      if (Math.abs(leap) === 6) {
        issues.push({ type: 'tritone-leap', part: partName, beat: events[i].beat, semitones: leap });
      }
    }
  }
  return issues;
}

export function validateScore(score) {
  const errors = [];
  if (!score || typeof score !== 'object') {
    return { valid: false, errors: ['score must be an object'] };
  }
  if (!score.parts || Object.keys(score.parts).length === 0) {
    errors.push('score.parts must contain at least one part');
  }
  for (const [partName, notes] of Object.entries(score.parts || {})) {
    if (!Array.isArray(notes)) {
      errors.push(`part ${partName} must be an array`);
      continue;
    }
    notes.forEach((note, index) => {
      if (note.beat !== undefined && note.beat < 0) {
        errors.push(`${partName}[${index}] has negative beat`);
      }
      const duration = note.durationBeats ?? note.dur ?? 1;
      if (!(duration > 0)) {
        errors.push(`${partName}[${index}] has non-positive duration`);
      }
      if (!note.rest && note.midi === undefined && note.note === undefined && note.notes === undefined) {
        errors.push(`${partName}[${index}] has no pitch`);
      }
      if (note.articulation && !ARTICULATIONS[note.articulation]) {
        errors.push(`${partName}[${index}] unknown articulation ${note.articulation}`);
      }
      if (note.dynamic && !DYNAMICS[note.dynamic]) {
        errors.push(`${partName}[${index}] unknown dynamic ${note.dynamic}`);
      }
    });
  }
  return { valid: errors.length === 0, errors };
}

export function makeChordScore(chords, options = {}) {
  const beatsPerChord = options.beatsPerChord ?? 2;
  const lyrics = options.lyrics ?? [];
  const parts = { S: [], A: [], T: [], B: [] };
  chords.forEach((chord, index) => {
    const beat = index * beatsPerChord;
    const sorted = chord.map(parseNoteName).sort((a, b) => b - a);
    const assignment = {
      S: sorted[0],
      A: sorted[1] ?? sorted[0] - 4,
      T: sorted[2] ?? sorted[0] - 7,
      B: sorted[3] ?? sorted[sorted.length - 1] - 12,
    };
    for (const part of PART_ORDER) {
      parts[part].push({
        beat,
        durationBeats: beatsPerChord,
        midi: assignment[part],
        lyric: lyrics[index] ?? options.vowel ?? 'a',
        articulation: options.articulation ?? 'legato',
        dynamic: options.dynamic ?? 'mf',
      });
    }
  });
  return {
    title: options.title ?? 'chord progression',
    bpm: options.bpm ?? 66,
    language: options.language ?? 'pl',
    parts,
  };
}
