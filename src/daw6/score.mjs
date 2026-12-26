import { clamp, lerp, noteName } from "./util.mjs";
import { getInstrument, isInRange } from "./instruments.mjs";
export const DYNAMICS = Object.freeze({
  pppp: 12,
  ppp: 24,
  pp: 36,
  p: 50,
  mp: 64,
  mf: 78,
  f: 92,
  ff: 108,
  fff: 120,
  ffff: 127,
  sfz: 118,
  fp: 96,
});
export const ARTICULATIONS = Object.freeze({
  arco: Object.freeze({ attack: 0.075, release: 0.14, lengthFactor: 1, velocityFactor: 1, vibrato: true }),
  legato: Object.freeze({ attack: 0.03, release: 0.06, lengthFactor: 1.04, velocityFactor: 0.96, vibrato: true }),
  staccato: Object.freeze({ attack: 0.02, release: 0.06, lengthFactor: 0.55, velocityFactor: 1.02, vibrato: false }),
  spiccato: Object.freeze({ attack: 0.012, release: 0.05, lengthFactor: 0.5, velocityFactor: 1.05, vibrato: false }),
  pizzicato: Object.freeze({ attack: 0.003, release: 0.4, lengthFactor: 1, velocityFactor: 1.05, vibrato: false }),
  snapPizzicato: Object.freeze({ attack: 0.002, release: 0.3, lengthFactor: 1, velocityFactor: 1.12, vibrato: false }),
  tremolo: Object.freeze({ attack: 0.04, release: 0.1, lengthFactor: 1, velocityFactor: 0.94, vibrato: false }),
  marcato: Object.freeze({ attack: 0.018, release: 0.09, lengthFactor: 0.82, velocityFactor: 1.14, vibrato: true }),
  tenuto: Object.freeze({ attack: 0.05, release: 0.08, lengthFactor: 1.02, velocityFactor: 1.03, vibrato: true }),
  harmonic: Object.freeze({ attack: 0.09, release: 0.18, lengthFactor: 1, velocityFactor: 0.72, vibrato: false }),
  glissando: Object.freeze({ attack: 0.05, release: 0.1, lengthFactor: 1, velocityFactor: 0.9, vibrato: false }),
  portamento: Object.freeze({ attack: 0.04, release: 0.08, lengthFactor: 1.02, velocityFactor: 0.92, vibrato: true }),
  sulPonticello: Object.freeze({ attack: 0.06, release: 0.12, lengthFactor: 1, velocityFactor: 0.88, vibrato: false }),
  sulTasto: Object.freeze({ attack: 0.09, release: 0.16, lengthFactor: 1, velocityFactor: 0.8, vibrato: true }),
  colLegno: Object.freeze({ attack: 0.01, release: 0.08, lengthFactor: 0.7, velocityFactor: 0.85, vibrato: false }),
});
export function articulationParams(name = "arco") {
  const params = ARTICULATIONS[name];
  if (!params) throw new RangeError(`unknown articulation ${name}`);
  return params;
}
export class Note {
  constructor({
    midi,
    startBeat = 0,
    durationBeats = 1,
    velocity = 84,
    articulation = "arco",
    endMidi = null,
    tieFromPrevious = false,
    tieToNext = false,
    dynamic = null,
    vibrato = null,
    tremoloRate = 0,
    harmonicPartial = 0,
    glissando = null,
    channel = 0,
    voice = 0,
    detuneCents = 0,
    timingOffsetBeats = 0,
  } = {}) {
    if (!Number.isFinite(midi)) throw new TypeError("note midi required");
    this.midi = midi;
    this.startBeat = startBeat;
    this.durationBeats = Math.max(0.01, durationBeats);
    this.velocity = dynamic && DYNAMICS[dynamic] ? DYNAMICS[dynamic] : clamp(Math.round(velocity), 1, 127);
    this.articulation = articulation;
    articulationParams(articulation);
    this.endMidi = endMidi;
    this.tieFromPrevious = tieFromPrevious;
    this.tieToNext = tieToNext;
    this.dynamic = dynamic;
    this.vibrato = vibrato;
    this.tremoloRate = tremoloRate;
    this.harmonicPartial = harmonicPartial;
    this.glissando = glissando;
    this.channel = channel;
    this.voice = voice;
    this.detuneCents = detuneCents;
    this.timingOffsetBeats = timingOffsetBeats;
  }
  get endBeat() {
    return this.startBeat + this.durationBeats;
  }
  get name() {
    return noteName(this.midi);
  }
  clone(overrides = {}) {
    return new Note({ ...this, ...overrides });
  }
  transpose(semitones) {
    return this.clone({
      midi: this.midi + semitones,
      endMidi: this.endMidi === null ? null : this.endMidi + semitones,
    });
  }
  overlaps(other) {
    return this.startBeat < other.endBeat && other.startBeat < this.endBeat;
  }
  toJSON() {
    return { ...this };
  }
  static fromJSON(data) {
    return new Note(data);
  }
}
export class Part {
  constructor({ instrument = "violin", name = null, channel = 0, pan = null, depth = null, gainDb = 0, divisi = 1, muted = false, solo = false } = {}) {
    this.instrument = getInstrument(instrument).id;
    this.name = name || getInstrument(instrument).name;
    this.channel = channel;
    this.pan = pan;
    this.depth = depth;
    this.gainDb = gainDb;
    this.divisi = Math.max(1, Math.floor(divisi));
    this.muted = muted;
    this.solo = solo;
    this.notes = [];
    this.dynamics = [];
  }
  addNote(noteOrOptions) {
    const note = noteOrOptions instanceof Note ? noteOrOptions : new Note(noteOrOptions);
    note.channel = this.channel;
    this.notes.push(note);
    this.notes.sort((a, b) => a.startBeat - b.startBeat || a.midi - b.midi);
    return note;
  }
  addNotes(notes) {
    return notes.map((note) => this.addNote(note));
  }
  addChord(midis, startBeat, durationBeats, options = {}) {
    return midis.map((midi, index) => this.addNote({
      ...options,
      midi,
      startBeat,
      durationBeats,
      voice: index,
    }));
  }
  addMelody(midis, { startBeat = 0, durationBeats = 1, gapBeats = 0, ...options } = {}) {
    const added = [];
    let cursor = startBeat;
    for (const midi of midis) {
      if (midi !== null && midi !== undefined) {
        added.push(this.addNote({ ...options, midi, startBeat: cursor, durationBeats }));
      }
      cursor += durationBeats + gapBeats;
    }
    return added;
  }
  addArpeggio(midis, { startBeat = 0, stepBeats = 0.25, durationBeats = 0.5, direction = "up", ...options } = {}) {
    let sequence = midis.slice();
    if (direction === "down") sequence.reverse();
    if (direction === "upDown") sequence = sequence.concat(sequence.slice(1, -1).reverse());
    return sequence.map((midi, index) => this.addNote({
      ...options,
      midi,
      startBeat: startBeat + index * stepBeats,
      durationBeats,
    }));
  }
  addDynamic(beat, marking) {
    if (!DYNAMICS[marking]) throw new RangeError(`unknown dynamic ${marking}`);
    this.dynamics.push({ beat, marking, velocity: DYNAMICS[marking] });
    this.dynamics.sort((a, b) => a.beat - b.beat);
    return this;
  }
  addHairpin(startBeat, endBeat, fromMarking, toMarking) {
    if (!DYNAMICS[fromMarking] || !DYNAMICS[toMarking]) throw new RangeError("bad hairpin dynamic");
    this.dynamics.push({ beat: startBeat, marking: fromMarking, velocity: DYNAMICS[fromMarking], hairpinTo: toMarking, hairpinEnd: endBeat });
    this.dynamics.sort((a, b) => a.beat - b.beat);
    return this;
  }
  velocityAtBeat(beat, fallback = 84) {
    let current = fallback;
    for (const marking of this.dynamics) {
      if (beat < marking.beat) break;
      if (marking.hairpinTo && beat <= marking.hairpinEnd) {
        const t = (beat - marking.beat) / Math.max(0.001, marking.hairpinEnd - marking.beat);
        current = lerp(marking.velocity, DYNAMICS[marking.hairpinTo], clamp(t, 0, 1));
      } else {
        current = marking.velocity;
      }
    }
    return clamp(Math.round(current), 1, 127);
  }
  applyDynamicsToNotes() {
    for (const note of this.notes) {
      if (!note.dynamic) note.velocity = this.velocityAtBeat(note.startBeat, note.velocity);
    }
    return this;
  }
  notesInRange(startBeat, endBeat) {
    return this.notes.filter((note) => note.endBeat > startBeat && note.startBeat < endBeat);
  }
  durationBeats() {
    return this.notes.reduce((max, note) => Math.max(max, note.endBeat), 0);
  }
  transpose(semitones) {
    this.notes = this.notes.map((note) => note.transpose(semitones));
    return this;
  }
  quantize(gridBeats = 0.25, strength = 1) {
    for (const note of this.notes) {
      const snapped = Math.round(note.startBeat / gridBeats) * gridBeats;
      note.startBeat = lerp(note.startBeat, snapped, clamp(strength, 0, 1));
      const snappedDuration = Math.max(gridBeats, Math.round(note.durationBeats / gridBeats) * gridBeats);
      note.durationBeats = lerp(note.durationBeats, snappedDuration, clamp(strength, 0, 1));
    }
    this.notes.sort((a, b) => a.startBeat - b.startBeat);
    return this;
  }
  applySwing(amount = 0.12, subdivision = 0.5) {
    for (const note of this.notes) {
      const position = note.startBeat / subdivision;
      const isOffbeat = Math.abs(position - Math.round(position)) < 1e-6 && Math.round(position) % 2 === 1;
      if (isOffbeat) note.startBeat += subdivision * amount;
    }
    return this;
  }
  makeLegato(overlapBeats = 0.04) {
    const sorted = this.notes.slice().sort((a, b) => a.startBeat - b.startBeat);
    for (let i = 0; i < sorted.length - 1; i++) {
      const gap = sorted[i + 1].startBeat - sorted[i].endBeat;
      if (gap > -0.01 && gap < 0.5) {
        sorted[i].durationBeats += gap + overlapBeats;
        if (sorted[i].articulation === "arco") sorted[i].articulation = "legato";
        sorted[i + 1].tieFromPrevious = false;
      }
    }
    return this;
  }
  validate() {
    const issues = [];
    for (const note of this.notes) {
      if (!isInRange(this.instrument, note.midi)) {
        issues.push({ type: "outOfRange", part: this.name, midi: note.midi, name: note.name, startBeat: note.startBeat });
      }
      if (note.durationBeats <= 0) issues.push({ type: "badDuration", part: this.name, startBeat: note.startBeat });
      if (note.endMidi !== null && !isInRange(this.instrument, note.endMidi)) {
        issues.push({ type: "glissOutOfRange", part: this.name, midi: note.endMidi, startBeat: note.startBeat });
      }
    }
    return issues;
  }
  clone() {
    const copy = new Part({
      instrument: this.instrument,
      name: this.name,
      channel: this.channel,
      pan: this.pan,
      depth: this.depth,
      gainDb: this.gainDb,
      divisi: this.divisi,
      muted: this.muted,
      solo: this.solo,
    });
    copy.notes = this.notes.map((note) => note.clone());
    copy.dynamics = this.dynamics.map((marking) => ({ ...marking }));
    return copy;
  }
  toJSON() {
    return {
      instrument: this.instrument,
      name: this.name,
      channel: this.channel,
      pan: this.pan,
      depth: this.depth,
      gainDb: this.gainDb,
      divisi: this.divisi,
      notes: this.notes.map((note) => note.toJSON()),
      dynamics: this.dynamics,
    };
  }
  static fromJSON(data) {
    const part = new Part(data);
    part.notes = (data.notes || []).map((note) => Note.fromJSON(note));
    part.dynamics = data.dynamics || [];
    return part;
  }
}
export class TempoMap {
  constructor(points = [{ beat: 0, bpm: 96 }]) {
    this.points = points.slice().sort((a, b) => a.beat - b.beat);
    if (!this.points.length || this.points[0].beat > 0) this.points.unshift({ beat: 0, bpm: 96 });
  }
  addPoint(beat, bpm) {
    this.points.push({ beat, bpm: clamp(bpm, 20, 300) });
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
    for (let i = 0; i < this.points.length; i++) {
      const start = this.points[i].beat;
      const end = i + 1 < this.points.length ? this.points[i + 1].beat : Infinity;
      if (beat <= start) break;
      const segmentBeats = Math.min(beat, end) - start;
      if (segmentBeats > 0) seconds += (segmentBeats * 60) / this.points[i].bpm;
      if (beat <= end) break;
    }
    return seconds;
  }
  secondsToBeat(seconds) {
    let remaining = seconds;
    for (let i = 0; i < this.points.length; i++) {
      const start = this.points[i].beat;
      const end = i + 1 < this.points.length ? this.points[i + 1].beat : Infinity;
      const segmentBeats = end - start;
      const segmentSeconds = Number.isFinite(segmentBeats) ? (segmentBeats * 60) / this.points[i].bpm : Infinity;
      if (remaining <= segmentSeconds) return start + (remaining * this.points[i].bpm) / 60;
      remaining -= segmentSeconds;
    }
    return 0;
  }
  durationSeconds(beats) {
    return this.beatToSeconds(beats);
  }
}
export class Score {
  constructor({ title = "Untitled", composer = "", tempo = 96, timeSignature = [4, 4], keySignature = 0 } = {}) {
    this.title = title;
    this.composer = composer;
    this.tempoMap = new TempoMap([{ beat: 0, bpm: tempo }]);
    this.timeSignature = timeSignature;
    this.keySignature = keySignature;
    this.parts = [];
  }
  addPart(partOrOptions) {
    const part = partOrOptions instanceof Part ? partOrOptions : new Part(partOrOptions);
    if (part.channel === 0 && this.parts.length > 0) part.channel = this.parts.length;
    this.parts.push(part);
    return part;
  }
  getPart(nameOrInstrument) {
    return this.parts.find((part) => part.name === nameOrInstrument || part.instrument === nameOrInstrument) || null;
  }
  durationBeats() {
    return this.parts.reduce((max, part) => Math.max(max, part.durationBeats()), 0);
  }
  durationSeconds() {
    return this.tempoMap.beatToSeconds(this.durationBeats());
  }
  allNotes() {
    const events = [];
    for (const part of this.parts) {
      for (const note of part.notes) events.push({ part, note });
    }
    events.sort((a, b) => a.note.startBeat - b.note.startBeat);
    return events;
  }
  noteCount() {
    return this.parts.reduce((sum, part) => sum + part.notes.length, 0);
  }
  transpose(semitones) {
    for (const part of this.parts) part.transpose(semitones);
    this.keySignature += semitones;
    return this;
  }
  slice(startBeat, endBeat) {
    const copy = new Score({ title: this.title, composer: this.composer, timeSignature: this.timeSignature, keySignature: this.keySignature });
    copy.tempoMap = new TempoMap(this.tempoMap.points.map((point) => ({ ...point })));
    for (const part of this.parts) {
      const newPart = part.clone();
      newPart.notes = part.notesInRange(startBeat, endBeat).map((note) => note.clone({ startBeat: Math.max(0, note.startBeat - startBeat) }));
      copy.parts.push(newPart);
    }
    return copy;
  }
  merge(other, atBeat = 0) {
    for (const otherPart of other.parts) {
      let target = this.parts.find((part) => part.instrument === otherPart.instrument && part.name === otherPart.name);
      if (!target) target = this.addPart(otherPart.clone());
      else {
        for (const note of otherPart.notes) target.addNote(note.clone({ startBeat: note.startBeat + atBeat }));
      }
    }
    return this;
  }
  validate() {
    const issues = [];
    for (const part of this.parts) issues.push(...part.validate());
    if (this.timeSignature[0] <= 0 || ![2, 4, 8, 16].includes(this.timeSignature[1])) {
      issues.push({ type: "badTimeSignature", timeSignature: this.timeSignature });
    }
    return issues;
  }
  barBeat(beat) {
    const beatsPerBar = this.timeSignature[0] * (4 / this.timeSignature[1]);
    return { bar: Math.floor(beat / beatsPerBar) + 1, beatInBar: (beat % beatsPerBar) + 1, beatsPerBar };
  }
  clone() {
    const copy = new Score({ title: this.title, composer: this.composer, timeSignature: this.timeSignature.slice(), keySignature: this.keySignature });
    copy.tempoMap = new TempoMap(this.tempoMap.points.map((point) => ({ ...point })));
    copy.parts = this.parts.map((part) => part.clone());
    return copy;
  }
  toJSON() {
    return {
      title: this.title,
      composer: this.composer,
      tempoMap: this.tempoMap.points,
      timeSignature: this.timeSignature,
      keySignature: this.keySignature,
      parts: this.parts.map((part) => part.toJSON()),
    };
  }
  static fromJSON(data) {
    const score = new Score(data);
    score.tempoMap = new TempoMap(data.tempoMap || [{ beat: 0, bpm: 96 }]);
    score.parts = (data.parts || []).map((part) => Part.fromJSON(part));
    return score;
  }
}
export const SCALES = Object.freeze({
  major: Object.freeze([0, 2, 4, 5, 7, 9, 11]),
  naturalMinor: Object.freeze([0, 2, 3, 5, 7, 8, 10]),
  harmonicMinor: Object.freeze([0, 2, 3, 5, 7, 8, 11]),
  dorian: Object.freeze([0, 2, 3, 5, 7, 9, 10]),
  pentatonic: Object.freeze([0, 2, 4, 7, 9]),
});
export function scaleNotes(rootMidi, scaleName = "major", octaves = 1) {
  const intervals = SCALES[scaleName];
  if (!intervals) throw new RangeError(`unknown scale ${scaleName}`);
  const notes = [];
  for (let octave = 0; octave < octaves; octave++) {
    for (const interval of intervals) notes.push(rootMidi + octave * 12 + interval);
  }
  notes.push(rootMidi + octaves * 12);
  return notes;
}
export function chordNotes(rootMidi, quality = "major", inversion = 0) {
  const qualities = {
    major: [0, 4, 7],
    minor: [0, 3, 7],
    diminished: [0, 3, 6],
    augmented: [0, 4, 8],
    major7: [0, 4, 7, 11],
    minor7: [0, 3, 7, 10],
    dominant7: [0, 4, 7, 10],
    sus4: [0, 5, 7],
  };
  const intervals = qualities[quality];
  if (!intervals) throw new RangeError(`unknown chord quality ${quality}`);
  const notes = intervals.map((interval) => rootMidi + interval);
  for (let i = 0; i < inversion; i++) notes.push(notes.shift() + 12);
  return notes;
}
export function voiceLead(previousChord, nextChord) {
  const remaining = nextChord.slice();
  const result = [];
  for (const previous of previousChord) {
    let bestIndex = 0;
    let bestDistance = Infinity;
    remaining.forEach((candidate, index) => {
      for (const shifted of [candidate - 12, candidate, candidate + 12]) {
        const distance = Math.abs(shifted - previous);
        if (distance < bestDistance) {
          bestDistance = distance;
          bestIndex = index;
          result[previousChord.indexOf(previous)] = shifted;
        }
      }
    });
    remaining.splice(bestIndex, 1);
  }
  return result;
}
