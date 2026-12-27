import { clamp, clamp01 } from './dsp.mjs';
import { DYNAMICS, Hairpin, getArticulation, getDynamic, getInstrument, isInRange } from './sections.mjs';
export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const PITCH_CLASSES = {
  C: 0,
  'B#': 0,
  'C#': 1,
  Db: 1,
  D: 2,
  'D#': 3,
  Eb: 3,
  E: 4,
  Fb: 4,
  F: 5,
  'E#': 5,
  'F#': 6,
  Gb: 6,
  G: 7,
  'G#': 8,
  Ab: 8,
  A: 9,
  'A#': 10,
  Bb: 10,
  B: 11,
  Cb: 11,
};
export function parsePitch(text) {
  if (typeof text === 'number') return Math.round(text);
  const match = /^([A-G](?:#|b)?)(-?\d+)$/.exec(String(text).trim());
  if (!match) throw new Error(`cannot parse pitch ${text}`);
  const pc = PITCH_CLASSES[match[1]];
  if (pc === undefined) throw new Error(`unknown pitch class ${match[1]}`);
  return (parseInt(match[2], 10) + 1) * 12 + pc;
}
export function midiToName(midi) {
  const pc = NOTE_NAMES[((midi % 12) + 12) % 12];
  const octave = Math.floor(midi / 12) - 1;
  return `${pc}${octave}`;
}
export const DURATIONS = {
  w: 4,
  h: 2,
  q: 1,
  e: 0.5,
  s: 0.25,
  t: 0.125,
  whole: 4,
  half: 2,
  quarter: 1,
  eighth: 0.5,
  sixteenth: 0.25,
  '32nd': 0.125,
};
export function parseDuration(text) {
  if (typeof text === 'number') return text;
  let str = String(text).trim();
  let dots = 0;
  while (str.endsWith('.')) {
    dots++;
    str = str.slice(0, -1);
  }
  let base = DURATIONS[str];
  if (base === undefined) {
    const numeric = Number(str);
    if (!Number.isFinite(numeric)) throw new Error(`cannot parse duration ${text}`);
    base = numeric;
  }
  let total = base;
  let add = base / 2;
  for (let i = 0; i < dots; i++) {
    total += add;
    add /= 2;
  }
  return total;
}
export class TempoMap {
  constructor(ppq = 480) {
    this.ppq = ppq;
    this.points = [{ beat: 0, bpm: 120 }];
  }
  setTempo(beat, bpm) {
    const existing = this.points.find((p) => p.beat === beat);
    if (existing) existing.bpm = bpm;
    else this.points.push({ beat, bpm });
    this.points.sort((a, b) => a.beat - b.beat);
    return this;
  }
  bpmAtBeat(beat) {
    let bpm = this.points[0].bpm;
    for (const point of this.points) {
      if (point.beat <= beat) bpm = point.bpm;
      else break;
    }
    return bpm;
  }
  beatToSeconds(beat) {
    let seconds = 0;
    let prevBeat = 0;
    let prevBpm = this.points[0].bpm;
    for (const point of this.points) {
      if (point.beat >= beat) break;
      if (point.beat > prevBeat) {
        seconds += ((point.beat - prevBeat) * 60) / prevBpm;
        prevBeat = point.beat;
      }
      prevBpm = point.bpm;
    }
    seconds += ((beat - prevBeat) * 60) / prevBpm;
    return seconds;
  }
  secondsToBeat(seconds) {
    let remaining = seconds;
    let prevBeat = 0;
    let prevBpm = this.points[0].bpm;
    for (let i = 1; i < this.points.length; i++) {
      const point = this.points[i];
      const segmentBeats = point.beat - prevBeat;
      const segmentSeconds = (segmentBeats * 60) / prevBpm;
      if (remaining < segmentSeconds) return prevBeat + (remaining * prevBpm) / 60;
      remaining -= segmentSeconds;
      prevBeat = point.beat;
      prevBpm = point.bpm;
    }
    return prevBeat + (remaining * prevBpm) / 60;
  }
  durationSeconds(startBeat, durationBeats) {
    return this.beatToSeconds(startBeat + durationBeats) - this.beatToSeconds(startBeat);
  }
  beatToTicks(beat) {
    return Math.round(beat * this.ppq);
  }
  ticksToBeat(ticks) {
    return ticks / this.ppq;
  }
}
export class TimeSignature {
  constructor(numerator = 4, denominator = 4) {
    this.numerator = numerator;
    this.denominator = denominator;
  }
  get beatsPerBar() {
    return this.numerator * (4 / this.denominator);
  }
  barBeat(beat) {
    const bar = Math.floor(beat / this.beatsPerBar);
    return { bar: bar + 1, beatInBar: beat - bar * this.beatsPerBar };
  }
  isDownbeat(beat) {
    const pos = beat % this.beatsPerBar;
    return Math.abs(pos) < 1e-9 || Math.abs(pos - this.beatsPerBar) < 1e-9;
  }
}
let nextNoteId = 1;
export class ScoreNote {
  constructor(options) {
    this.id = options.id ?? nextNoteId++;
    this.track = options.track || 'violin1';
    this.instrument = options.instrument || 'violin';
    this.midi = typeof options.midi === 'string' ? parsePitch(options.midi) : options.midi;
    this.startBeat = options.startBeat ?? options.beat ?? 0;
    this.durationBeats = parseDuration(options.durationBeats ?? options.duration ?? 1);
    this.articulation = options.articulation || 'legato';
    this.dynamic = options.dynamic || 'mf';
    this.velocity = options.velocity;
    this.slurId = options.slurId ?? null;
    this.tieFromPrevious = Boolean(options.tieFromPrevious);
    this.tieToNext = Boolean(options.tieToNext);
    this.ornament = options.ornament || null;
    this.accent = options.accent ?? 0;
    this.vibratoScale = options.vibratoScale ?? 1;
    this.glideFromMidi = options.glideFromMidi;
    this.channel = options.channel ?? 0;
  }
  get endBeat() {
    return this.startBeat + this.durationBeats;
  }
  get name() {
    return midiToName(this.midi);
  }
  clone(overrides = {}) {
    return new ScoreNote({ ...this, ...overrides, id: overrides.id ?? nextNoteId++ });
  }
}
export class Score {
  constructor(options = {}) {
    this.title = options.title || 'Untitled Strings';
    this.composer = options.composer || '';
    this.ppq = options.ppq || 480;
    this.tempoMap = new TempoMap(this.ppq);
    if (options.bpm) this.tempoMap.setTempo(0, options.bpm);
    this.timeSignature = new TimeSignature(options.numerator || 4, options.denominator || 4);
    this.keySignature = options.keySignature || 'C';
    this.notes = [];
    this.hairpins = [];
    this.tracks = new Map();
    this.dynamicMarks = [];
  }
  addTrack(name, instrument, channel = 0) {
    this.tracks.set(name, { name, instrument, channel });
    return this;
  }
  addNote(options) {
    const note = options instanceof ScoreNote ? options : new ScoreNote(options);
    if (!this.tracks.has(note.track)) this.addTrack(note.track, note.instrument, note.channel);
    this.notes.push(note);
    return note;
  }
  addNotes(list) {
    return list.map((n) => this.addNote(n));
  }
  addChord(track, instrument, pitches, startBeat, duration, options = {}) {
    return pitches.map((midi, i) =>
      this.addNote({ ...options, track, instrument, midi, startBeat, durationBeats: duration, chordIndex: i, chordSize: pitches.length }),
    );
  }
  addHairpin(from, to, startBeat, endBeat, track = null) {
    const hairpin = new Hairpin(from, to, startBeat, endBeat);
    hairpin.track = track;
    this.hairpins.push(hairpin);
    return hairpin;
  }
  addDynamicMark(track, dynamic, beat) {
    this.dynamicMarks.push({ track, dynamic, beat });
    this.dynamicMarks.sort((a, b) => a.beat - b.beat);
    return this;
  }
  dynamicAt(track, beat, fallback = 'mf') {
    for (const hairpin of this.hairpins) {
      if (hairpin.track && hairpin.track !== track) continue;
      if (beat >= hairpin.startBeat && beat <= hairpin.endBeat) return hairpin.valueAtBeat(beat);
    }
    let current = fallback;
    for (const mark of this.dynamicMarks) {
      if (mark.track === track && mark.beat <= beat) current = mark.dynamic;
    }
    const dyn = getDynamic(current);
    return { velocity: dyn.velocity, gainDb: dyn.gainDb, bowPressure: dyn.bowPressure, bowSpeed: dyn.bowSpeed, name: current };
  }
  get lengthBeats() {
    let end = 0;
    for (const note of this.notes) end = Math.max(end, note.endBeat);
    return end;
  }
  get durationSeconds() {
    return this.tempoMap.beatToSeconds(this.lengthBeats);
  }
  notesInTrack(track) {
    return this.notes.filter((n) => n.track === track).sort((a, b) => a.startBeat - b.startBeat || a.midi - b.midi);
  }
  notesAtBeat(beat, epsilon = 1e-6) {
    return this.notes.filter((n) => Math.abs(n.startBeat - beat) <= epsilon);
  }
  transpose(semitones, track = null) {
    for (const note of this.notes) {
      if (!track || note.track === track) note.midi += semitones;
    }
    return this;
  }
  quantize(gridBeats = 0.25) {
    for (const note of this.notes) {
      note.startBeat = Math.round(note.startBeat / gridBeats) * gridBeats;
      note.durationBeats = Math.max(gridBeats, Math.round(note.durationBeats / gridBeats) * gridBeats);
    }
    return this;
  }
  validate() {
    const errors = [];
    const warnings = [];
    for (const note of this.notes) {
      if (!Number.isFinite(note.midi)) errors.push(`note ${note.id} has no pitch`);
      if (note.durationBeats <= 0) errors.push(`note ${note.id} has non-positive duration`);
      if (note.startBeat < 0) errors.push(`note ${note.id} starts before beat 0`);
      try {
        getInstrument(note.instrument);
        getArticulation(note.articulation);
        getDynamic(note.dynamic);
      } catch (err) {
        errors.push(`note ${note.id}: ${err.message}`);
      }
      if (!isInRange(note.instrument, note.midi)) {
        warnings.push(`${note.name} out of range for ${note.instrument} at beat ${note.startBeat}`);
      }
    }
    return { valid: errors.length === 0, errors, warnings };
  }
  expandOrnaments(note) {
    if (!note.ornament) return [note];
    const events = [];
    if (note.ornament === 'trill') {
      const steps = Math.max(4, Math.round(note.durationBeats * 8));
      const stepDur = note.durationBeats / steps;
      for (let i = 0; i < steps; i++) {
        events.push(
          note.clone({
            midi: note.midi + (i % 2 === 0 ? 0 : 2),
            startBeat: note.startBeat + i * stepDur,
            durationBeats: stepDur,
            ornament: null,
            articulation: 'detache',
          }),
        );
      }
      return events;
    }
    if (note.ornament === 'mordent') {
      const short = Math.min(0.125, note.durationBeats / 4);
      events.push(note.clone({ startBeat: note.startBeat, durationBeats: short, ornament: null }));
      events.push(note.clone({ midi: note.midi - 1, startBeat: note.startBeat + short, durationBeats: short, ornament: null }));
      events.push(
        note.clone({ startBeat: note.startBeat + short * 2, durationBeats: note.durationBeats - short * 2, ornament: null }),
      );
      return events;
    }
    if (note.ornament === 'grace') {
      const graceDur = 0.09;
      events.push(
        note.clone({
          midi: note.midi - 2,
          startBeat: Math.max(0, note.startBeat - graceDur),
          durationBeats: graceDur,
          ornament: null,
          velocity: (note.velocity ?? 0.6) * 0.7,
        }),
      );
      events.push(note.clone({ ornament: null }));
      return events;
    }
    if (note.ornament === 'turn') {
      const step = note.durationBeats / 4;
      const offsets = [2, 0, -1, 0];
      offsets.forEach((off, i) => {
        events.push(
          note.clone({ midi: note.midi + off, startBeat: note.startBeat + i * step, durationBeats: step, ornament: null }),
        );
      });
      return events;
    }
    return [note];
  }
  mergeTies(notes) {
    const sorted = notes.slice().sort((a, b) => a.track.localeCompare(b.track) || a.startBeat - b.startBeat);
    const out = [];
    const open = new Map();
    for (const note of sorted) {
      const key = `${note.track}:${note.midi}`;
      if (note.tieFromPrevious && open.has(key)) {
        const prev = open.get(key);
        prev.durationBeats += note.durationBeats;
        if (!note.tieToNext) open.delete(key);
        continue;
      }
      const copy = note.clone({ id: note.id });
      out.push(copy);
      if (note.tieToNext) open.set(key, copy);
      else open.delete(key);
    }
    return out;
  }
  compile(options = {}) {
    const validation = this.validate();
    if (!validation.valid && !options.allowInvalid) {
      throw new Error(`score invalid: ${validation.errors.join('; ')}`);
    }
    let notes = this.mergeTies(this.notes);
    const expanded = [];
    for (const note of notes) expanded.push(...this.expandOrnaments(note));
    notes = expanded;
    const events = [];
    for (const note of notes) {
      const art = getArticulation(note.articulation);
      const dynInfo = this.dynamicAt(note.track, note.startBeat, note.dynamic);
      const baseVelocity = note.velocity ?? dynInfo.velocity ?? getDynamic(note.dynamic).velocity;
      const accentBoost = 1 + (note.accent || 0) + (art.accent || 0) * 0.5;
      const velocity = clamp01(baseVelocity * art.velocityScale * accentBoost);
      const startSeconds = this.tempoMap.beatToSeconds(note.startBeat);
      const fullDuration = this.tempoMap.durationSeconds(note.startBeat, note.durationBeats);
      const soundingDuration = Math.max(0.03, fullDuration * art.durationScale - (art.gap || 0));
      const chordPeers = notes.filter(
        (other) => other.track === note.track && Math.abs(other.startBeat - note.startBeat) < 1e-6,
      );
      const chordIndex = chordPeers.slice().sort((a, b) => a.midi - b.midi).indexOf(note);
      events.push({
        id: note.id,
        track: note.track,
        instrument: note.instrument,
        channel: this.tracks.get(note.track)?.channel ?? note.channel ?? 0,
        midi: note.midi,
        name: midiToName(note.midi),
        startBeat: note.startBeat,
        durationBeats: note.durationBeats,
        startSeconds,
        durationSeconds: soundingDuration,
        fullDurationSeconds: fullDuration,
        endSeconds: startSeconds + soundingDuration,
        velocity,
        velocity127: Math.round(clamp(velocity, 0, 1) * 127),
        dynamic: note.dynamic,
        articulation: note.articulation,
        bowed: Boolean(art.bowed),
        plucked: Boolean(art.plucked),
        bowPressure: clamp01((dynInfo.bowPressure ?? 0.5) * 0.55 + art.bowPressure * 0.45),
        bowSpeed: clamp01((dynInfo.bowSpeed ?? 0.5) * 0.55 + art.bowSpeed * 0.45),
        bowPosition: art.bowPosition,
        brightness: art.brightness,
        attack: art.attack,
        release: art.release,
        vibratoScale: art.vibratoScale * (note.vibratoScale ?? 1),
        harmonicNode: art.harmonicNode || 0,
        glideSeconds: art.glide || (note.glideFromMidi !== undefined ? 0.2 : 0),
        glideFromMidi: note.glideFromMidi,
        tremoloRate: art.tremoloRate || 0,
        tremoloDepth: art.tremoloDepth || 0,
        muted: Boolean(art.muted),
        snap: Boolean(art.snap),
        slurId: note.slurId,
        chordIndex: Math.max(0, chordIndex),
        chordSize: chordPeers.length,
        downbeat: this.timeSignature.isDownbeat(note.startBeat),
      });
    }
    events.sort((a, b) => a.startSeconds - b.startSeconds || a.track.localeCompare(b.track) || a.midi - b.midi);
    return {
      title: this.title,
      ppq: this.ppq,
      tempoMap: this.tempoMap,
      timeSignature: this.timeSignature,
      events,
      durationSeconds: this.durationSeconds,
      lengthBeats: this.lengthBeats,
      warnings: validation.warnings,
      tracks: [...this.tracks.values()],
    };
  }
  toJSON() {
    return {
      title: this.title,
      composer: this.composer,
      ppq: this.ppq,
      bpm: this.tempoMap.points[0].bpm,
      tempoPoints: this.tempoMap.points,
      timeSignature: { numerator: this.timeSignature.numerator, denominator: this.timeSignature.denominator },
      keySignature: this.keySignature,
      tracks: [...this.tracks.values()],
      notes: this.notes.map((n) => ({ ...n })),
      hairpins: this.hairpins.map((h) => ({ from: h.from, to: h.to, startBeat: h.startBeat, endBeat: h.endBeat, track: h.track })),
    };
  }
  static fromJSON(data) {
    const score = new Score({
      title: data.title,
      composer: data.composer,
      ppq: data.ppq,
      numerator: data.timeSignature?.numerator,
      denominator: data.timeSignature?.denominator,
      keySignature: data.keySignature,
    });
    for (const point of data.tempoPoints || []) score.tempoMap.setTempo(point.beat, point.bpm);
    for (const track of data.tracks || []) score.addTrack(track.name, track.instrument, track.channel);
    for (const note of data.notes || []) score.addNote(note);
    for (const h of data.hairpins || []) score.addHairpin(h.from, h.to, h.startBeat, h.endBeat, h.track);
    return score;
  }
}
export function parseScoreText(text, options = {}) {
  const score = new Score(options);
  const track = options.track || 'violin1';
  const instrument = options.instrument || 'violin';
  score.addTrack(track, instrument, options.channel || 0);
  let beat = options.startBeat || 0;
  let articulation = options.articulation || 'legato';
  let dynamic = options.dynamic || 'mf';
  const tokens = String(text).trim().split(/\s+/).filter(Boolean);
  for (const token of tokens) {
    if (token.startsWith('@')) {
      articulation = token.slice(1);
      continue;
    }
    if (DYNAMICS[token]) {
      dynamic = token;
      continue;
    }
    if (token === '|') continue;
    const parts = token.split(':');
    const pitchPart = parts[0];
    const duration = parseDuration(parts[1] || 'q');
    if (pitchPart === 'R' || pitchPart === 'r' || pitchPart === '-') {
      beat += duration;
      continue;
    }
    if (pitchPart.includes('+')) {
      const pitches = pitchPart.split('+').map((p) => parsePitch(p));
      score.addChord(track, instrument, pitches, beat, duration, { articulation, dynamic });
    } else {
      score.addNote({ track, instrument, midi: parsePitch(pitchPart), startBeat: beat, durationBeats: duration, articulation, dynamic });
    }
    beat += duration;
  }
  return score;
}
export function arpeggio(score, track, instrument, pitches, startBeat, stepBeats, options = {}) {
  pitches.forEach((midi, i) => {
    score.addNote({
      track,
      instrument,
      midi,
      startBeat: startBeat + i * stepBeats,
      durationBeats: options.durationBeats ?? stepBeats * 1.8,
      articulation: options.articulation || 'detache',
      dynamic: options.dynamic || 'mf',
    });
  });
  return score;
}
export function scaleNotes(rootMidi, mode = 'major', octaves = 1) {
  const modes = {
    major: [0, 2, 4, 5, 7, 9, 11],
    minor: [0, 2, 3, 5, 7, 8, 10],
    dorian: [0, 2, 3, 5, 7, 9, 10],
    mixolydian: [0, 2, 4, 5, 7, 9, 10],
    pentatonic: [0, 2, 4, 7, 9],
  };
  const steps = modes[mode];
  if (!steps) throw new Error(`unknown mode ${mode}`);
  const out = [];
  for (let oct = 0; oct < octaves; oct++) {
    for (const step of steps) out.push(rootMidi + oct * 12 + step);
  }
  out.push(rootMidi + octaves * 12);
  return out;
}
