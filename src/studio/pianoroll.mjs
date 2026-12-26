import { clamp, seededRandom } from '../audio/util.mjs';
import {
  chordNotes, isBlackKey, midiToName, parseNoteName, quantizeToScale,
  scaleNotes,
} from '../audio/notes.mjs';
import { assertBeat, assertPositive, makeId, snapBeat } from './project.mjs';
export function normalizeNote(opts = {}) {
  const midiRaw = opts.midi ?? (opts.name ? parseNoteName(opts.name) : null);
  if (midiRaw === null || midiRaw === undefined) {
    throw new RangeError('note needs midi or name');
  }
  return {
    id: opts.id ?? makeId('note'),
    midi: clamp(Math.round(midiRaw), 0, 127),
    startBeat: assertBeat(opts.startBeat ?? opts.beat ?? 0, 'note startBeat'),
    durationBeats: assertPositive(opts.durationBeats ?? 0.5, 'note durationBeats'),
    velocity: clamp(Math.round(opts.velocity ?? 100), 1, 127),
    muted: Boolean(opts.muted ?? false),
    channel: clamp(Math.round(opts.channel ?? 0), 0, 15),
  };
}
export function noteEndBeat(note) {
  return note.startBeat + note.durationBeats;
}
export function notesOverlap(a, b) {
  return a.startBeat < noteEndBeat(b) && b.startBeat < noteEndBeat(a);
}
export function sortNotes(notes) {
  notes.sort((a, b) => a.startBeat - b.startBeat || a.midi - b.midi || a.id.localeCompare(b.id));
  return notes;
}
export class PianoRoll {
  constructor(notes = [], opts = {}) {
    this.notes = notes.map((n) => normalizeNote(n));
    sortNotes(this.notes);
    this.gridBeats = opts.gridBeats ?? 0.25;
    this.rootMidi = opts.rootMidi ?? 60;
    this.scaleName = opts.scaleName ?? 'major';
    this.selection = new Set(opts.selection ?? []);
    this.lastNoteLength = opts.lastNoteLength ?? 0.5;
    this.lastVelocity = opts.lastVelocity ?? 100;
  }
  static fromClip(clip, opts = {}) {
    return new PianoRoll(structuredClone(clip.notes ?? []), opts);
  }
  applyToClip(clip) {
    clip.notes = this.toJSON();
    return clip;
  }
  get length() {
    return this.notes.length;
  }
  get endBeat() {
    let end = 0;
    for (const note of this.notes) end = Math.max(end, noteEndBeat(note));
    return end;
  }
  get pitchRange() {
    if (this.notes.length === 0) return null;
    let low = 127;
    let high = 0;
    for (const note of this.notes) {
      low = Math.min(low, note.midi);
      high = Math.max(high, note.midi);
    }
    return { low, high, lowName: midiToName(low), highName: midiToName(high) };
  }
  addNote(opts) {
    const note = normalizeNote({
      durationBeats: this.lastNoteLength,
      velocity: this.lastVelocity,
      ...opts,
    });
    this.notes.push(note);
    sortNotes(this.notes);
    this.lastNoteLength = note.durationBeats;
    this.lastVelocity = note.velocity;
    return note;
  }
  addNotes(list) {
    return list.map((opts) => this.addNote(opts));
  }
  addMelody(midisOrNames, startBeat = 0, stepBeats = 0.5, opts = {}) {
    const added = [];
    midisOrNames.forEach((item, index) => {
      if (item === null || item === 'rest') return;
      added.push(this.addNote({
        midi: typeof item === 'number' ? item : undefined,
        name: typeof item === 'string' ? item : undefined,
        startBeat: startBeat + index * stepBeats,
        durationBeats: opts.durationBeats ?? stepBeats * 0.92,
        velocity: opts.velocity ?? 100,
        channel: opts.channel ?? 0,
      }));
    });
    return added;
  }
  addChord(root, chordName, startBeat, durationBeats = 1, opts = {}) {
    const rootMidi = typeof root === 'string' ? parseNoteName(root) : root;
    const midis = chordNotes(rootMidi, chordName, opts.inversion ?? 0);
    return midis.map((midi) => this.addNote({
      midi,
      startBeat,
      durationBeats,
      velocity: opts.velocity ?? 92,
      channel: opts.channel ?? 0,
    }));
  }
  addArpeggio(root, chordName, startBeat, stepBeats = 0.25, opts = {}) {
    const rootMidi = typeof root === 'string' ? parseNoteName(root) : root;
    const base = chordNotes(rootMidi, chordName, opts.inversion ?? 0);
    let sequence = [];
    const octaves = opts.octaves ?? 1;
    for (let oct = 0; oct < octaves; oct++) {
      sequence = sequence.concat(base.map((n) => n + oct * 12));
    }
    const pattern = opts.pattern ?? 'up';
    if (pattern === 'down') sequence.reverse();
    if (pattern === 'upDown') {
      sequence = sequence.concat(sequence.slice(1, -1).reverse());
    }
    if (!['up', 'down', 'upDown'].includes(pattern)) {
      throw new RangeError(`unknown arpeggio pattern ${pattern}`);
    }
    return sequence.map((midi, index) => this.addNote({
      midi: clamp(midi, 0, 127),
      startBeat: startBeat + index * stepBeats,
      durationBeats: opts.durationBeats ?? stepBeats * 0.9,
      velocity: opts.velocity ?? 96,
    }));
  }
  getNote(id) {
    const note = this.notes.find((n) => n.id === id);
    if (!note) throw new RangeError(`unknown note ${id}`);
    return note;
  }
  findNote(id) {
    return this.notes.find((n) => n.id === id) ?? null;
  }
  removeNote(id) {
    const index = this.notes.findIndex((n) => n.id === id);
    if (index < 0) return null;
    this.selection.delete(id);
    return this.notes.splice(index, 1)[0];
  }
  removeNotes(ids) {
    let removed = 0;
    for (const id of ids) {
      if (this.removeNote(id)) removed += 1;
    }
    return removed;
  }
  clear() {
    const count = this.notes.length;
    this.notes = [];
    this.selection.clear();
    return count;
  }
  notesAt(beat, midi = null) {
    return this.notes.filter((n) => {
      if (beat < n.startBeat || beat >= noteEndBeat(n)) return false;
      return midi === null || n.midi === midi;
    });
  }
  notesInRange(fromBeat, toBeat, lowMidi = 0, highMidi = 127) {
    return this.notes.filter((n) => {
      return noteEndBeat(n) > fromBeat && n.startBeat < toBeat
        && n.midi >= lowMidi && n.midi <= highMidi;
    });
  }
  selectAll() {
    this.selection = new Set(this.notes.map((n) => n.id));
    return this.selection.size;
  }
  selectNone() {
    this.selection.clear();
    return 0;
  }
  selectRange(fromBeat, toBeat, lowMidi = 0, highMidi = 127, additive = false) {
    if (!additive) this.selection.clear();
    for (const note of this.notesInRange(fromBeat, toBeat, lowMidi, highMidi)) {
      this.selection.add(note.id);
    }
    return this.selection.size;
  }
  selectPitch(midi, additive = false) {
    if (!additive) this.selection.clear();
    for (const note of this.notes) {
      if (note.midi === midi) this.selection.add(note.id);
    }
    return this.selection.size;
  }
  toggleSelect(id) {
    this.getNote(id);
    if (this.selection.has(id)) this.selection.delete(id);
    else this.selection.add(id);
    return this.selection.has(id);
  }
  selectedNotes() {
    if (this.selection.size === 0) return this.notes.slice();
    return this.notes.filter((n) => this.selection.has(n.id));
  }
  moveNotes(ids, deltaBeats, deltaSemitones = 0, snap = false) {
    const targets = ids ? ids.map((id) => this.getNote(id)) : this.selectedNotes();
    for (const note of targets) {
      let nextBeat = Math.max(0, note.startBeat + deltaBeats);
      if (snap) nextBeat = snapBeat(nextBeat, this.gridBeats);
      note.startBeat = nextBeat;
      note.midi = clamp(note.midi + Math.round(deltaSemitones), 0, 127);
    }
    sortNotes(this.notes);
    return targets.length;
  }
  transpose(semitones, ids = null) {
    return this.moveNotes(ids, 0, semitones, false);
  }
  transposeOctave(octaves, ids = null) {
    return this.transpose(Math.round(octaves) * 12, ids);
  }
  resizeNotes(durationBeats, ids = null) {
    assertPositive(durationBeats, 'durationBeats');
    const targets = ids ? ids.map((id) => this.getNote(id)) : this.selectedNotes();
    for (const note of targets) note.durationBeats = durationBeats;
    this.lastNoteLength = durationBeats;
    return targets.length;
  }
  scaleDurations(factor, ids = null) {
    assertPositive(factor, 'factor');
    const targets = ids ? ids.map((id) => this.getNote(id)) : this.selectedNotes();
    for (const note of targets) {
      note.durationBeats = Math.max(0.03125, note.durationBeats * factor);
    }
    return targets.length;
  }
  setVelocity(velocity, ids = null) {
    const targets = ids ? ids.map((id) => this.getNote(id)) : this.selectedNotes();
    for (const note of targets) {
      note.velocity = clamp(Math.round(velocity), 1, 127);
    }
    this.lastVelocity = clamp(Math.round(velocity), 1, 127);
    return targets.length;
  }
  scaleVelocity(factor, ids = null) {
    assertPositive(factor, 'factor');
    const targets = ids ? ids.map((id) => this.getNote(id)) : this.selectedNotes();
    for (const note of targets) {
      note.velocity = clamp(Math.round(note.velocity * factor), 1, 127);
    }
    return targets.length;
  }
  velocityRamp(fromVelocity, toVelocity, ids = null) {
    const targets = (ids ? ids.map((id) => this.getNote(id)) : this.selectedNotes())
      .slice()
      .sort((a, b) => a.startBeat - b.startBeat);
    if (targets.length === 0) return 0;
    targets.forEach((note, index) => {
      const t = targets.length === 1 ? 0 : index / (targets.length - 1);
      note.velocity = clamp(
        Math.round(fromVelocity + (toVelocity - fromVelocity) * t), 1, 127,
      );
    });
    return targets.length;
  }
  velocityAccent(everyNth = 4, accent = 24, ids = null) {
    const targets = (ids ? ids.map((id) => this.getNote(id)) : this.selectedNotes())
      .slice()
      .sort((a, b) => a.startBeat - b.startBeat || a.midi - b.midi);
    targets.forEach((note, index) => {
      if (index % everyNth === 0) {
        note.velocity = clamp(note.velocity + accent, 1, 127);
      } else {
        note.velocity = clamp(note.velocity - Math.round(accent / 3), 1, 127);
      }
    });
    return targets.length;
  }
  quantize(opts = {}) {
    const grid = opts.gridBeats ?? this.gridBeats;
    const strength = clamp(opts.strength ?? 1, 0, 1);
    const swing = clamp(opts.swing ?? 0, 0, 0.75);
    const targets = opts.ids ? opts.ids.map((id) => this.getNote(id)) : this.selectedNotes();
    for (const note of targets) {
      const snapped = snapBeat(note.startBeat, grid);
      let target = snapped;
      const unitIndex = Math.round(snapped / grid);
      if (swing > 0 && unitIndex % 2 === 1) {
        target += grid * swing * 0.5;
      }
      note.startBeat = Math.max(0, note.startBeat + (target - note.startBeat) * strength);
      if (opts.quantizeLength) {
        const snappedLength = Math.max(grid, snapBeat(note.durationBeats, grid));
        note.durationBeats += (snappedLength - note.durationBeats) * strength;
      }
      if (opts.quantizeEnd) {
        const end = noteEndBeat(note);
        const snappedEnd = snapBeat(end, grid);
        const newEnd = end + (snappedEnd - end) * strength;
        note.durationBeats = Math.max(0.03125, newEnd - note.startBeat);
      }
    }
    sortNotes(this.notes);
    return targets.length;
  }
  quantizePitchToScale(rootMidi = this.rootMidi, scaleName = this.scaleName, ids = null) {
    const targets = ids ? ids.map((id) => this.getNote(id)) : this.selectedNotes();
    for (const note of targets) {
      note.midi = clamp(quantizeToScale(note.midi, rootMidi, scaleName), 0, 127);
    }
    return targets.length;
  }
  isInScale(midi, rootMidi = this.rootMidi, scaleName = this.scaleName) {
    const notes = scaleNotes(rootMidi, scaleName, 1).map((n) => ((n % 12) + 12) % 12);
    return notes.includes(((midi % 12) + 12) % 12);
  }
  scaleMask(rootMidi = this.rootMidi, scaleName = this.scaleName) {
    const mask = new Array(12).fill(false);
    for (const midi of scaleNotes(rootMidi, scaleName, 1)) {
      mask[((midi % 12) + 12) % 12] = true;
    }
    return mask;
  }
  duplicateNotes(ids = null, offsetBeats = null) {
    const targets = ids ? ids.map((id) => this.getNote(id)) : this.selectedNotes();
    if (targets.length === 0) return [];
    const span = Math.max(...targets.map((n) => noteEndBeat(n)))
      - Math.min(...targets.map((n) => n.startBeat));
    const offset = offsetBeats ?? span;
    const copies = targets.map((note) => this.addNote({
      ...note,
      id: undefined,
      startBeat: note.startBeat + offset,
    }));
    this.selection = new Set(copies.map((n) => n.id));
    return copies;
  }
  copySelection() {
    const targets = this.selectedNotes();
    if (targets.length === 0) return { notes: [], originBeat: 0 };
    const originBeat = Math.min(...targets.map((n) => n.startBeat));
    return {
      originBeat,
      notes: targets.map((n) => ({ ...n, id: undefined, startBeat: n.startBeat - originBeat })),
    };
  }
  paste(clipboard, atBeat, transposeSemitones = 0) {
    assertBeat(atBeat, 'atBeat');
    const pasted = clipboard.notes.map((note) => this.addNote({
      ...note,
      id: undefined,
      startBeat: atBeat + note.startBeat,
      midi: clamp(note.midi + transposeSemitones, 0, 127),
    }));
    this.selection = new Set(pasted.map((n) => n.id));
    return pasted;
  }
  splitNoteAt(id, beat) {
    const note = this.getNote(id);
    if (beat <= note.startBeat || beat >= noteEndBeat(note)) {
      throw new RangeError('split beat must be inside the note');
    }
    const right = this.addNote({
      ...note,
      id: undefined,
      startBeat: beat,
      durationBeats: noteEndBeat(note) - beat,
    });
    note.durationBeats = beat - note.startBeat;
    sortNotes(this.notes);
    return right;
  }
  splitAllAt(beat) {
    const crossing = this.notes.filter(
      (n) => n.startBeat < beat && noteEndBeat(n) > beat,
    );
    return crossing.map((note) => this.splitNoteAt(note.id, beat));
  }
  mergeOverlappingSamePitch() {
    sortNotes(this.notes);
    let merged = 0;
    const byPitch = new Map();
    for (const note of this.notes) {
      if (!byPitch.has(note.midi)) byPitch.set(note.midi, []);
      byPitch.get(note.midi).push(note);
    }
    const remove = new Set();
    for (const list of byPitch.values()) {
      list.sort((a, b) => a.startBeat - b.startBeat);
      let current = list[0];
      for (let i = 1; i < list.length; i++) {
        const next = list[i];
        if (next.startBeat <= noteEndBeat(current) + 1e-9) {
          const end = Math.max(noteEndBeat(current), noteEndBeat(next));
          current.durationBeats = end - current.startBeat;
          current.velocity = Math.max(current.velocity, next.velocity);
          remove.add(next.id);
          merged += 1;
        } else {
          current = next;
        }
      }
    }
    this.notes = this.notes.filter((n) => !remove.has(n.id));
    return merged;
  }
  removeOverlaps(mode = 'trim') {
    sortNotes(this.notes);
    let changed = 0;
    const byPitch = new Map();
    for (const note of this.notes) {
      if (!byPitch.has(note.midi)) byPitch.set(note.midi, []);
      byPitch.get(note.midi).push(note);
    }
    const remove = new Set();
    for (const list of byPitch.values()) {
      list.sort((a, b) => a.startBeat - b.startBeat);
      for (let i = 1; i < list.length; i++) {
        const prev = list[i - 1];
        const current = list[i];
        if (!notesOverlap(prev, current)) continue;
        if (mode === 'trim') {
          prev.durationBeats = Math.max(0.03125, current.startBeat - prev.startBeat);
          changed += 1;
        } else if (mode === 'delete') {
          remove.add(current.id);
          changed += 1;
        } else {
          throw new RangeError(`unknown overlap mode ${mode}`);
        }
      }
    }
    this.notes = this.notes.filter((n) => !remove.has(n.id));
    return changed;
  }
  legato(gapBeats = 0.01, ids = null) {
    const targets = (ids ? ids.map((id) => this.getNote(id)) : this.selectedNotes())
      .slice()
      .sort((a, b) => a.startBeat - b.startBeat);
    for (let i = 0; i < targets.length - 1; i++) {
      const nextStart = targets[i + 1].startBeat;
      const wanted = nextStart - gapBeats - targets[i].startBeat;
      if (wanted > 0.03125) targets[i].durationBeats = wanted;
    }
    return targets.length;
  }
  staccato(ratio = 0.5, ids = null) {
    const targets = ids ? ids.map((id) => this.getNote(id)) : this.selectedNotes();
    for (const note of targets) {
      note.durationBeats = Math.max(0.03125, note.durationBeats * clamp(ratio, 0.05, 1));
    }
    return targets.length;
  }
  strum(spreadBeats = 0.03, direction = 'up', ids = null) {
    const targets = (ids ? ids.map((id) => this.getNote(id)) : this.selectedNotes())
      .slice()
      .sort((a, b) => (direction === 'down' ? b.midi - a.midi : a.midi - b.midi));
    if (direction !== 'up' && direction !== 'down') {
      throw new RangeError(`unknown strum direction ${direction}`);
    }
    targets.forEach((note, index) => {
      note.startBeat += index * spreadBeats;
      note.velocity = clamp(note.velocity - index * 3, 1, 127);
    });
    sortNotes(this.notes);
    return targets.length;
  }
  humanize(opts = {}) {
    const rand = seededRandom(opts.seed ?? 11);
    const timing = opts.timingBeats ?? 0.015;
    const velocitySpread = opts.velocitySpread ?? 7;
    const targets = opts.ids ? opts.ids.map((id) => this.getNote(id)) : this.selectedNotes();
    for (const note of targets) {
      note.startBeat = Math.max(0, note.startBeat + (rand() * 2 - 1) * timing);
      note.velocity = clamp(
        Math.round(note.velocity + (rand() * 2 - 1) * velocitySpread), 1, 127,
      );
    }
    sortNotes(this.notes);
    return targets.length;
  }
  invert(axisMidi = null, ids = null) {
    const targets = ids ? ids.map((id) => this.getNote(id)) : this.selectedNotes();
    if (targets.length === 0) return 0;
    const axis = axisMidi ?? targets[0].midi;
    for (const note of targets) {
      note.midi = clamp(2 * axis - note.midi, 0, 127);
    }
    return targets.length;
  }
  retrograde(ids = null) {
    const targets = ids ? ids.map((id) => this.getNote(id)) : this.selectedNotes();
    if (targets.length === 0) return 0;
    const start = Math.min(...targets.map((n) => n.startBeat));
    const end = Math.max(...targets.map((n) => noteEndBeat(n)));
    for (const note of targets) {
      note.startBeat = start + (end - noteEndBeat(note));
    }
    sortNotes(this.notes);
    return targets.length;
  }
  timeStretch(factor, originBeat = 0, ids = null) {
    assertPositive(factor, 'factor');
    const targets = ids ? ids.map((id) => this.getNote(id)) : this.selectedNotes();
    for (const note of targets) {
      note.startBeat = originBeat + (note.startBeat - originBeat) * factor;
      note.durationBeats *= factor;
    }
    sortNotes(this.notes);
    return targets.length;
  }
  thinOut(probability = 0.25, seed = 5) {
    const rand = seededRandom(seed);
    const before = this.notes.length;
    this.notes = this.notes.filter(() => rand() >= clamp(probability, 0, 1));
    return before - this.notes.length;
  }
  chordAt(beat) {
    return this.notesAt(beat).map((n) => n.midi).sort((a, b) => a - b);
  }
  densityPerBar(beatsPerBarValue = 4) {
    const bars = new Map();
    for (const note of this.notes) {
      const bar = Math.floor(note.startBeat / beatsPerBarValue);
      bars.set(bar, (bars.get(bar) ?? 0) + 1);
    }
    return [...bars.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([bar, count]) => ({ bar, count }));
  }
  pitchHistogram() {
    const histogram = new Array(12).fill(0);
    for (const note of this.notes) histogram[((note.midi % 12) + 12) % 12] += 1;
    return histogram;
  }
  averageVelocity() {
    if (this.notes.length === 0) return 0;
    let sum = 0;
    for (const note of this.notes) sum += note.velocity;
    return sum / this.notes.length;
  }
  blackKeyRatio() {
    if (this.notes.length === 0) return 0;
    return this.notes.filter((n) => isBlackKey(n.midi)).length / this.notes.length;
  }
  toGridText(fromBeat = 0, toBeat = null, gridBeats = 0.25) {
    const end = toBeat ?? Math.max(fromBeat + gridBeats, this.endBeat);
    const range = this.pitchRange;
    if (!range) return '(empty piano roll)';
    const columns = Math.ceil((end - fromBeat) / gridBeats);
    const lines = [];
    for (let midi = range.high; midi >= range.low; midi--) {
      let row = `${midiToName(midi).padStart(4, ' ')} |`;
      for (let col = 0; col < columns; col++) {
        const beat = fromBeat + col * gridBeats;
        const hit = this.notes.some(
          (n) => n.midi === midi && beat >= n.startBeat && beat < noteEndBeat(n),
        );
        const onset = this.notes.some(
          (n) => n.midi === midi && Math.abs(n.startBeat - beat) < gridBeats / 2,
        );
        row += onset ? 'O' : hit ? '-' : '.';
      }
      lines.push(row);
    }
    return lines.join('\n');
  }
  toJSON() {
    return this.notes.map((n) => ({ ...n }));
  }
  static fromJSON(data, opts = {}) {
    return new PianoRoll(structuredClone(data), opts);
  }
  clone() {
    return new PianoRoll(structuredClone(this.notes), {
      gridBeats: this.gridBeats,
      rootMidi: this.rootMidi,
      scaleName: this.scaleName,
      lastNoteLength: this.lastNoteLength,
      lastVelocity: this.lastVelocity,
    });
  }
}
export function generateScaleExercise(rootMidi, scaleName, startBeat, stepBeats, octaves = 1) {
  const roll = new PianoRoll([], { rootMidi, scaleName });
  const ascending = scaleNotes(rootMidi, scaleName, octaves);
  const descending = ascending.slice(0, -1).reverse();
  const sequence = ascending.concat(descending);
  sequence.forEach((midi, index) => {
    roll.addNote({
      midi,
      startBeat: startBeat + index * stepBeats,
      durationBeats: stepBeats * 0.9,
      velocity: index === 0 ? 112 : 94,
    });
  });
  return roll;
}
export function generateChordProgression(roots, chordNames, startBeat, beatsPerChord) {
  if (roots.length !== chordNames.length) {
    throw new RangeError('roots and chordNames must have equal length');
  }
  const roll = new PianoRoll();
  roots.forEach((root, index) => {
    roll.addChord(root, chordNames[index], startBeat + index * beatsPerChord, beatsPerChord * 0.95, {
      velocity: 88,
    });
  });
  return roll;
}
