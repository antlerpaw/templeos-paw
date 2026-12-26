// Score model: parts, staves, voices, measures, events, tempo/dynamics maps.
import { parsePitch, pitchName } from './pitch.mjs';
import { makeFraction, parseDuration, addFractions, subtractFractions, compareFractions, fractionValue, sumDurations, parseTimeSignature, validateMeasure, durationName } from './rhythm.mjs';
let nextId = 1;
export function resetIds(start = 1) { nextId = start; }
function uid(prefix) { return `${prefix}-${nextId++}`; }
export const DYNAMICS = Object.freeze({ pppp: 8, ppp: 20, pp: 32, p: 48, mp: 64, mf: 80, f: 96, ff: 112, fff: 120, ffff: 127, sfz: 120, fp: 96 });
export function dynamicVelocity(dynamic, fallback = 80) { return DYNAMICS[String(dynamic).toLowerCase()] ?? fallback; }
export const ARTICULATIONS = Object.freeze(['staccato', 'staccatissimo', 'tenuto', 'accent', 'marcato', 'fermata', 'breath', 'caesura', 'trill', 'mordent', 'turn', 'glissando', 'arpeggio', 'harmonic', 'pizzicato', 'arco']);
export const CLEFS = Object.freeze({
  treble: { sign: 'G', line: 2, name: 'treble' }, bass: { sign: 'F', line: 4, name: 'bass' },
  alto: { sign: 'C', line: 3, name: 'alto' }, tenor: { sign: 'C', line: 4, name: 'tenor' },
  soprano: { sign: 'C', line: 1, name: 'soprano' }, mezzo: { sign: 'C', line: 2, name: 'mezzo' },
  baritone: { sign: 'F', line: 3, name: 'baritone' }, percussion: { sign: 'percussion', line: 3, name: 'percussion' },
});
export function normalizeDuration(duration) {
  if (duration == null) return makeFraction(1, 4);
  if (typeof duration === 'string') return parseDuration(duration);
  if (typeof duration === 'number') return makeFraction(Math.round(duration * 256), 256);
  if (duration.numerator !== undefined) return makeFraction(duration.numerator, duration.denominator);
  throw new TypeError(`bad duration: ${duration}`);
}
export function makeNote(pitch, duration = 'quarter', options = {}) {
  const pitches = (Array.isArray(pitch) ? pitch : [pitch]).map(parsePitch);
  return {
    id: options.id ?? uid('note'), type: pitches.length > 1 ? 'chord' : 'note', pitches,
    duration: normalizeDuration(duration), tieStart: Boolean(options.tieStart), tieStop: Boolean(options.tieStop),
    articulations: [...(options.articulations ?? [])], dynamic: options.dynamic ?? null,
    velocity: options.velocity ?? null, lyric: options.lyric ?? null, stem: options.stem ?? null,
    voice: options.voice ?? 1, grace: Boolean(options.grace), tuplet: options.tuplet ?? null,
    fingering: options.fingering ?? null, string: options.string ?? null,
  };
}
export function makeRest(duration = 'quarter', options = {}) {
  return {
    id: options.id ?? uid('rest'), type: 'rest', pitches: [], duration: normalizeDuration(duration),
    tieStart: false, tieStop: false, articulations: [], dynamic: null, velocity: null,
    lyric: null, stem: null, voice: options.voice ?? 1, grace: false, tuplet: options.tuplet ?? null,
    wholeMeasure: Boolean(options.wholeMeasure),
  };
}
export function cloneEvent(event) {
  return { ...event, pitches: event.pitches.map((p) => parsePitch(p.name)), duration: makeFraction(event.duration.numerator, event.duration.denominator), articulations: [...(event.articulations ?? [])] };
}
export function eventLabel(event) {
  if (event.type === 'rest') return `rest ${durationName(event.duration)}`;
  return `${event.pitches.map((p) => p.name).join('+')} ${durationName(event.duration)}`;
}
export class Measure {
  constructor(number = 1, options = {}) {
    this.id = options.id ?? uid('measure');
    this.number = number;
    this.timeSignature = options.timeSignature ? (typeof options.timeSignature === 'string' ? parseTimeSignature(options.timeSignature) : options.timeSignature) : null;
    this.keySignature = options.keySignature ?? null;
    this.clef = options.clef ?? null;
    this.voices = new Map();
    this.dynamics = [...(options.dynamics ?? [])];
    this.tempo = options.tempo ?? null;
    this.rehearsalMark = options.rehearsalMark ?? null;
    this.barline = options.barline ?? 'regular';
    this.repeatStart = Boolean(options.repeatStart);
    this.repeatEnd = Boolean(options.repeatEnd);
    this.ending = options.ending ?? null;
    this.coda = Boolean(options.coda);
    this.segno = Boolean(options.segno);
  }
  voice(id = 1) {
    if (!this.voices.has(id)) this.voices.set(id, []);
    return this.voices.get(id);
  }
  add(event, voiceId = event.voice ?? 1) { event.voice = voiceId; this.voice(voiceId).push(event); return event; }
  addNote(pitch, duration, options = {}) { return this.add(makeNote(pitch, duration, options), options.voice ?? 1); }
  addRest(duration, options = {}) { return this.add(makeRest(duration, options), options.voice ?? 1); }
  events(voiceId = 1) { return this.voices.get(voiceId) ?? []; }
  allEvents() { return [...this.voices.entries()].flatMap(([voice, events]) => events.map((event) => ({ voice, event }))); }
  durationUsed(voiceId = 1) { return sumDurations(this.events(voiceId).filter((e) => !e.grace).map((e) => e.duration)); }
  remaining(voiceId = 1, timeSignature) {
    const ts = timeSignature ?? this.timeSignature;
    if (!ts) return null;
    return subtractFractions(ts.measure, this.durationUsed(voiceId));
  }
  isComplete(voiceId = 1, timeSignature) { const r = this.remaining(voiceId, timeSignature); return r !== null && r.numerator === 0; }
  validate(timeSignature) {
    const ts = timeSignature ?? this.timeSignature;
    if (!ts) return { ok: true, problems: [], voices: {} };
    const voices = {};
    const problems = [];
    for (const [voiceId, events] of this.voices) {
      const result = validateMeasure(events.filter((e) => !e.grace), ts);
      voices[voiceId] = result;
      for (const p of result.problems) problems.push(`measure ${this.number} voice ${voiceId}: ${p}`);
    }
    return { ok: problems.length === 0, problems, voices };
  }
  fillWithRests(voiceId = 1, timeSignature) {
    const remaining = this.remaining(voiceId, timeSignature);
    if (remaining && remaining.numerator > 0) this.addRest(remaining, { voice: voiceId });
    return this;
  }
  clone() {
    const copy = new Measure(this.number, { timeSignature: this.timeSignature, keySignature: this.keySignature, clef: this.clef, dynamics: this.dynamics, tempo: this.tempo, rehearsalMark: this.rehearsalMark, barline: this.barline, repeatStart: this.repeatStart, repeatEnd: this.repeatEnd, ending: this.ending });
    for (const [voiceId, events] of this.voices) copy.voices.set(voiceId, events.map(cloneEvent));
    return copy;
  }
  toJSON() {
    return {
      number: this.number, timeSignature: this.timeSignature?.label ?? null, keySignature: this.keySignature,
      clef: this.clef, tempo: this.tempo, dynamics: this.dynamics, barline: this.barline,
      voices: Object.fromEntries([...this.voices].map(([v, events]) => [v, events.map(serializeEvent)])),
    };
  }
}
export function serializeEvent(event) {
  return {
    type: event.type, pitches: event.pitches.map((p) => p.name),
    duration: `${event.duration.numerator}/${event.duration.denominator}`,
    tieStart: event.tieStart, tieStop: event.tieStop, articulations: event.articulations,
    dynamic: event.dynamic, lyric: event.lyric, voice: event.voice,
  };
}
export function deserializeEvent(data) {
  const duration = data.duration;
  if (data.type === 'rest') return makeRest(duration, { voice: data.voice });
  return makeNote(data.pitches, duration, { tieStart: data.tieStart, tieStop: data.tieStop, articulations: data.articulations, dynamic: data.dynamic, lyric: data.lyric, voice: data.voice });
}
export class Staff {
  constructor(options = {}) {
    this.id = options.id ?? uid('staff');
    this.name = options.name ?? 'Staff';
    this.clef = options.clef ?? 'treble';
    this.keySignature = options.keySignature ?? {};
    this.keyName = options.keyName ?? 'C';
    this.timeSignature = options.timeSignature ? (typeof options.timeSignature === 'string' ? parseTimeSignature(options.timeSignature) : options.timeSignature) : parseTimeSignature('4/4');
    this.measures = [];
    this.instrument = options.instrument ?? null;
    this.midiProgram = options.midiProgram ?? 0;
    this.midiChannel = options.midiChannel ?? 0;
    this.transposition = options.transposition ?? 0;
  }
  addMeasure(options = {}) {
    const measure = options instanceof Measure ? options : new Measure(this.measures.length + 1, options);
    if (!measure.timeSignature) measure.timeSignature = this.timeSignature;
    this.measures.push(measure);
    return measure;
  }
  ensureMeasures(count) { while (this.measures.length < count) this.addMeasure(); return this; }
  measure(index) { return this.measures[index] ?? null; }
  appendEvent(event, voiceId = 1) {
    if (!this.measures.length) this.addMeasure();
    let measure = this.measures[this.measures.length - 1];
    const remaining = measure.remaining(voiceId, measure.timeSignature ?? this.timeSignature);
    if (remaining && compareFractions(event.duration, remaining) > 0 && measure.events(voiceId).length) {
      measure = this.addMeasure();
    }
    measure.add(event, voiceId);
    return event;
  }
  appendNote(pitch, duration, options = {}) { return this.appendEvent(makeNote(pitch, duration, options), options.voice ?? 1); }
  appendRest(duration, options = {}) { return this.appendEvent(makeRest(duration, options), options.voice ?? 1); }
  appendSequence(items, voiceId = 1) {
    for (const item of items) {
      if (item === 'rest' || item?.type === 'rest') this.appendRest(item?.duration ?? 'quarter', { voice: voiceId });
      else if (Array.isArray(item)) this.appendNote(item[0], item[1] ?? 'quarter', { ...(item[2] ?? {}), voice: voiceId });
      else this.appendNote(item.pitch ?? item.pitches, item.duration ?? 'quarter', { ...item, voice: voiceId });
    }
    return this;
  }
  *iterateEvents() {
    let onset = makeFraction(0);
    for (const [measureIndex, measure] of this.measures.entries()) {
      const ts = measure.timeSignature ?? this.timeSignature;
      const measureOnset = onset;
      const voices = [...measure.voices.keys()].sort((a, b) => a - b);
      const rows = [];
      for (const voice of voices) {
        let pos = measureOnset;
        for (const event of measure.events(voice)) {
          rows.push({ event, voice, measure, measureIndex, onset: pos, end: addFractions(pos, event.duration) });
          if (!event.grace) pos = addFractions(pos, event.duration);
        }
      }
      rows.sort((a, b) => fractionValue(a.onset) - fractionValue(b.onset) || a.voice - b.voice);
      yield* rows;
      onset = addFractions(onset, ts.measure);
    }
  }
  eventsFlat() { return [...this.iterateEvents()]; }
  notesFlat() { return this.eventsFlat().filter((r) => r.event.type !== 'rest'); }
  totalDuration() { return sumDurations(this.measures.map((m) => (m.timeSignature ?? this.timeSignature).measure)); }
  validate() {
    const problems = [];
    this.measures.forEach((measure) => problems.push(...measure.validate(measure.timeSignature ?? this.timeSignature).problems));
    return { ok: problems.length === 0, problems };
  }
  clone() {
    const copy = new Staff({ name: this.name, clef: this.clef, keySignature: { ...this.keySignature }, keyName: this.keyName, timeSignature: this.timeSignature, instrument: this.instrument, midiProgram: this.midiProgram, midiChannel: this.midiChannel, transposition: this.transposition });
    copy.measures = this.measures.map((m) => m.clone());
    return copy;
  }
  pitchRange() {
    const pitches = this.notesFlat().flatMap((r) => r.event.pitches);
    if (!pitches.length) return null;
    const sorted = [...pitches].sort((a, b) => a.midi - b.midi);
    return { low: sorted[0], high: sorted[sorted.length - 1] };
  }
  toJSON() {
    return { name: this.name, clef: this.clef, keyName: this.keyName, keySignature: this.keySignature, timeSignature: this.timeSignature.label, instrument: this.instrument, midiProgram: this.midiProgram, measures: this.measures.map((m) => m.toJSON()) };
  }
}
export class Score {
  constructor(options = {}) {
    this.id = options.id ?? uid('score');
    this.title = options.title ?? 'Untitled';
    this.composer = options.composer ?? '';
    this.arranger = options.arranger ?? '';
    this.tempo = options.tempo ?? 120;
    this.timeSignature = options.timeSignature ? (typeof options.timeSignature === 'string' ? parseTimeSignature(options.timeSignature) : options.timeSignature) : parseTimeSignature('4/4');
    this.keyName = options.keyName ?? 'C';
    this.keySignature = options.keySignature ?? {};
    this.staves = [];
    this.tempoMap = [...(options.tempoMap ?? [])];
    this.metadata = { ...(options.metadata ?? {}) };
  }
  addStaff(options = {}) {
    const staff = options instanceof Staff ? options : new Staff({ timeSignature: this.timeSignature, keyName: this.keyName, keySignature: this.keySignature, ...options });
    staff.midiChannel = options.midiChannel ?? this.staves.length % 16;
    this.staves.push(staff);
    return staff;
  }
  staff(index = 0) { return this.staves[index] ?? null; }
  measureCount() { return Math.max(0, ...this.staves.map((s) => s.measures.length)); }
  ensureMeasures(count) { for (const staff of this.staves) staff.ensureMeasures(count); return this; }
  addTempoChange(measureNumber, bpm, beat = makeFraction(0)) {
    this.tempoMap.push({ measure: measureNumber, bpm, beat });
    this.tempoMap.sort((a, b) => a.measure - b.measure || fractionValue(a.beat) - fractionValue(b.beat));
    return this;
  }
  tempoAtMeasure(measureNumber) {
    let bpm = this.tempo;
    for (const change of this.tempoMap) if (change.measure <= measureNumber) bpm = change.bpm;
    const staffMeasure = this.staves[0]?.measures[measureNumber - 1];
    if (staffMeasure?.tempo) bpm = staffMeasure.tempo;
    return bpm;
  }
  *iterateEvents() {
    for (const [staffIndex, staff] of this.staves.entries()) {
      for (const row of staff.iterateEvents()) yield { ...row, staff, staffIndex };
    }
  }
  eventsFlat() { return [...this.iterateEvents()].sort((a, b) => fractionValue(a.onset) - fractionValue(b.onset) || a.staffIndex - b.staffIndex || a.voice - b.voice); }
  notesFlat() { return this.eventsFlat().filter((r) => r.event.type !== 'rest'); }
  totalDuration() { return this.staves.length ? this.staves[0].totalDuration() : makeFraction(0); }
  validate() {
    const problems = [];
    this.staves.forEach((staff, i) => { for (const p of staff.validate().problems) problems.push(`staff ${i} (${staff.name}): ${p}`); });
    const counts = this.staves.map((s) => s.measures.length);
    if (new Set(counts).size > 1) problems.push(`staves have differing measure counts: ${counts.join(', ')}`);
    return { ok: problems.length === 0, problems };
  }
  clone() {
    const copy = new Score({ title: this.title, composer: this.composer, arranger: this.arranger, tempo: this.tempo, timeSignature: this.timeSignature, keyName: this.keyName, keySignature: { ...this.keySignature }, tempoMap: this.tempoMap.map((t) => ({ ...t })), metadata: { ...this.metadata } });
    copy.staves = this.staves.map((s) => s.clone());
    return copy;
  }
  transposeAll(fn) {
    const copy = this.clone();
    for (const staff of copy.staves) for (const measure of staff.measures) for (const events of measure.voices.values()) {
      for (const event of events) event.pitches = event.pitches.map((p) => fn(p));
    }
    return copy;
  }
  lyrics() {
    return this.notesFlat().map((r) => r.event.lyric).filter(Boolean);
  }
  setLyrics(words, staffIndex = 0, voice = 1) {
    const notes = this.staves[staffIndex]?.notesFlat().filter((r) => r.voice === voice) ?? [];
    words.forEach((word, i) => { if (notes[i]) notes[i].event.lyric = word; });
    return this;
  }
  dynamicsTimeline() {
    const out = [];
    for (const row of this.eventsFlat()) if (row.event.dynamic) out.push({ onset: row.onset, measure: row.measure.number, dynamic: row.event.dynamic, velocity: dynamicVelocity(row.event.dynamic), staffIndex: row.staffIndex });
    for (const [staffIndex, staff] of this.staves.entries()) staff.measures.forEach((measure) => {
      for (const d of measure.dynamics) out.push({ onset: null, measure: measure.number, dynamic: d, velocity: dynamicVelocity(d), staffIndex });
    });
    return out;
  }
  repeatStructure() {
    const measures = this.staves[0]?.measures ?? [];
    return measures.map((m) => ({ number: m.number, repeatStart: m.repeatStart, repeatEnd: m.repeatEnd, ending: m.ending, segno: m.segno, coda: m.coda }));
  }
  expandRepeats() {
    // Returns measure indices in performance order, handling simple repeats and 1st/2nd endings once.
    const measures = this.staves[0]?.measures ?? [];
    const order = [];
    let repeatStart = 0;
    let i = 0; let repeated = false; let guard = 0;
    while (i < measures.length && guard++ < 10000) {
      const measure = measures[i];
      if (measure.repeatStart && !repeated) repeatStart = i;
      if (measure.ending === 1 && repeated) { i++; continue; }
      order.push(i);
      if (measure.repeatEnd && !repeated) { repeated = true; i = repeatStart; continue; }
      i++;
    }
    return order;
  }
  statistics() {
    const notes = this.notesFlat();
    const pitchCounts = new Map();
    let chordCount = 0; let restCount = 0;
    for (const row of this.eventsFlat()) {
      if (row.event.type === 'rest') restCount++;
      if (row.event.type === 'chord') chordCount++;
      for (const p of row.event.pitches) pitchCounts.set(p.name, (pitchCounts.get(p.name) ?? 0) + 1);
    }
    const range = this.staves.map((s) => s.pitchRange()).filter(Boolean);
    return {
      staves: this.staves.length, measures: this.measureCount(), noteEvents: notes.length,
      chordEvents: chordCount, rests: restCount,
      distinctPitches: pitchCounts.size,
      mostCommonPitch: [...pitchCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null,
      low: range.length ? range.reduce((a, r) => (r.low.midi < a.midi ? r.low : a), range[0].low).name : null,
      high: range.length ? range.reduce((a, r) => (r.high.midi > a.midi ? r.high : a), range[0].high).name : null,
      durationWholeNotes: fractionValue(this.totalDuration()),
    };
  }
  toJSON() {
    return { title: this.title, composer: this.composer, tempo: this.tempo, timeSignature: this.timeSignature.label, keyName: this.keyName, staves: this.staves.map((s) => s.toJSON()), metadata: this.metadata };
  }
  static fromJSON(data) {
    const score = new Score({ title: data.title, composer: data.composer, tempo: data.tempo, timeSignature: data.timeSignature, keyName: data.keyName, metadata: data.metadata });
    for (const staffData of data.staves ?? []) {
      const staff = score.addStaff({ name: staffData.name, clef: staffData.clef, keyName: staffData.keyName, keySignature: staffData.keySignature, timeSignature: staffData.timeSignature, instrument: staffData.instrument, midiProgram: staffData.midiProgram });
      for (const measureData of staffData.measures ?? []) {
        const measure = staff.addMeasure({ timeSignature: measureData.timeSignature ?? staffData.timeSignature, keySignature: measureData.keySignature, clef: measureData.clef, tempo: measureData.tempo, dynamics: measureData.dynamics, barline: measureData.barline });
        for (const [voice, events] of Object.entries(measureData.voices ?? {})) {
          for (const eventData of events) measure.add(deserializeEvent(eventData), Number(voice));
        }
      }
    }
    return score;
  }
}
export function createScore(options = {}) { return new Score(options); }
export function singleStaffScore(notes, options = {}) {
  const score = new Score(options);
  const staff = score.addStaff({ name: options.staffName ?? 'Piano', clef: options.clef ?? 'treble' });
  staff.appendSequence(notes);
  return score;
}
export function pianoScore(rightHand, leftHand, options = {}) {
  const score = new Score(options);
  const treble = score.addStaff({ name: 'Piano RH', clef: 'treble' });
  const bass = score.addStaff({ name: 'Piano LH', clef: 'bass' });
  treble.appendSequence(rightHand);
  bass.appendSequence(leftHand);
  score.ensureMeasures(score.measureCount());
  return score;
}
export function melodyFromPitches(pitchNames, duration = 'quarter', options = {}) {
  return singleStaffScore(pitchNames.map((p) => [p, duration]), options);
}
export function addChordSymbols(score, symbolsByMeasure) {
  const staff = score.staves[0];
  if (!staff) return score;
  symbolsByMeasure.forEach((symbol, i) => {
    staff.ensureMeasures(i + 1);
    staff.measures[i].chordSymbol = symbol;
  });
  return score;
}
export function chordSymbolsOf(score) {
  return (score.staves[0]?.measures ?? []).map((m) => m.chordSymbol ?? null);
}
export function sliceScore(score, fromMeasure, toMeasure) {
  const copy = score.clone();
  for (const staff of copy.staves) {
    staff.measures = staff.measures.slice(fromMeasure - 1, toMeasure);
    staff.measures.forEach((m, i) => { m.number = i + 1; });
  }
  return copy;
}
export function appendScore(target, source) {
  const copy = target.clone();
  const offset = copy.measureCount();
  source.staves.forEach((sourceStaff, i) => {
    if (!copy.staves[i]) copy.addStaff({ name: sourceStaff.name, clef: sourceStaff.clef });
    copy.staves[i].ensureMeasures(offset);
    for (const measure of sourceStaff.measures) {
      const cloned = measure.clone();
      cloned.number = copy.staves[i].measures.length + 1;
      copy.staves[i].measures.push(cloned);
    }
  });
  return copy;
}
export function quantizeScore(score, grid = makeFraction(1, 16)) {
  const copy = score.clone();
  for (const staff of copy.staves) for (const measure of staff.measures) for (const events of measure.voices.values()) {
    for (const event of events) {
      const units = Math.max(1, Math.round(fractionValue(event.duration) / fractionValue(grid)));
      event.duration = makeFraction(grid.numerator * units, grid.denominator);
    }
  }
  return copy;
}
export function describeScore(score) {
  const stats = score.statistics();
  return `${score.title} by ${score.composer || 'unknown'}: ${stats.measures} measures, ${stats.staves} staff/staves, ${stats.noteEvents} note events, range ${stats.low ?? '-'}..${stats.high ?? '-'}, tempo ${score.tempo} bpm, ${score.timeSignature.label}, key ${score.keyName}`;
}
export function pitchNamesInScore(score) {
  return [...new Set(score.notesFlat().flatMap((r) => r.event.pitches.map((p) => pitchName(p, false))))];
}
