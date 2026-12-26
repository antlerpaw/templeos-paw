import {
  DEFAULT_PPQ, SeededRandom, clamp, clampInt, compareNotes, deepClone,
  gridTicks, nextId, normalizeNote, noteEnd, notesOverlap, snapToGrid, sortNotes,
} from "./util.mjs";
import { detectChord, foldToScale, snapPitchToScale } from "./theory.mjs";
export const VELOCITY_CURVES = {
  linear: (t) => t,
  exponential: (t) => t * t,
  logarithmic: (t) => Math.sqrt(t),
  sCurve: (t) => t * t * (3 - 2 * t),
  inverse: (t) => 1 - t,
  soft: (t) => Math.pow(t, 1.5),
  hard: (t) => Math.pow(t, 0.6),
};
export class PianoRoll {
  #notes = new Map();
  #ppq;
  constructor({ ppq = DEFAULT_PPQ, notes = [] } = {}) {
    this.#ppq = ppq;
    for (const note of notes) this.addNote(note);
  }
  get ppq() {
    return this.#ppq;
  }
  get size() {
    return this.#notes.size;
  }
  get notes() {
    return sortNotes([...this.#notes.values()]).map((note) => ({ ...note }));
  }
  addNote(note) {
    const normalized = normalizeNote(note);
    if (this.#notes.has(normalized.id)) normalized.id = nextId("note");
    this.#notes.set(normalized.id, normalized);
    return { ...normalized };
  }
  addNotes(notes) {
    return notes.map((note) => this.addNote(note));
  }
  getNote(id) {
    const note = this.#notes.get(id);
    return note ? { ...note } : null;
  }
  hasNote(id) {
    return this.#notes.has(id);
  }
  updateNote(id, patch) {
    const existing = this.#notes.get(id);
    if (!existing) throw new RangeError(`updateNote: no note with id ${id}`);
    const merged = normalizeNote({ ...existing, ...patch, id });
    this.#notes.set(id, merged);
    return { ...merged };
  }
  removeNote(id) {
    return this.#notes.delete(id);
  }
  removeNotes(ids) {
    let removed = 0;
    for (const id of ids) if (this.#notes.delete(id)) removed += 1;
    return removed;
  }
  clear() {
    const count = this.#notes.size;
    this.#notes.clear();
    return count;
  }
  notesInRange(fromTick, toTick, { lowPitch = 0, highPitch = 127 } = {}) {
    return this.notes.filter((note) => note.start < toTick && noteEnd(note) > fromTick
      && note.pitch >= lowPitch && note.pitch <= highPitch);
  }
  notesAtTick(tick) {
    return this.notes.filter((note) => note.start <= tick && tick < noteEnd(note));
  }
  notesStartingAt(tick) {
    return this.notes.filter((note) => note.start === tick);
  }
  notesOfPitch(pitch) {
    return this.notes.filter((note) => note.pitch === pitch);
  }
  durationTicks() {
    let max = 0;
    for (const note of this.#notes.values()) max = Math.max(max, noteEnd(note));
    return max;
  }
  pitchRange() {
    if (this.#notes.size === 0) return null;
    const pitches = [...this.#notes.values()].map((note) => note.pitch);
    return { low: Math.min(...pitches), high: Math.max(...pitches) };
  }
  select(predicate) {
    return this.notes.filter(predicate);
  }
  selectRange(fromTick, toTick) {
    return this.notesInRange(fromTick, toTick).map((note) => note.id);
  }
  moveNotes(ids, { deltaTick = 0, deltaPitch = 0 } = {}) {
    const moved = [];
    for (const id of ids) {
      const note = this.#notes.get(id);
      if (!note) continue;
      const pitch = clampInt(note.pitch + deltaPitch, 0, 127);
      moved.push(this.updateNote(id, { start: Math.max(0, note.start + deltaTick), pitch }));
    }
    return moved;
  }
  resizeNotes(ids, { deltaDuration = 0, setDuration = null, scaleDuration = null } = {}) {
    const out = [];
    for (const id of ids) {
      const note = this.#notes.get(id);
      if (!note) continue;
      let duration = note.duration + deltaDuration;
      if (setDuration !== null) duration = setDuration;
      if (scaleDuration !== null) duration = note.duration * scaleDuration;
      out.push(this.updateNote(id, { duration: Math.max(1, Math.round(duration)) }));
    }
    return out;
  }
  duplicateNotes(ids, { deltaTick = 0, deltaPitch = 0, repeats = 1 } = {}) {
    const created = [];
    for (let repeat = 1; repeat <= repeats; repeat++) {
      for (const id of ids) {
        const note = this.#notes.get(id);
        if (!note) continue;
        created.push(this.addNote({
          pitch: clampInt(note.pitch + deltaPitch * repeat, 0, 127),
          start: Math.max(0, note.start + deltaTick * repeat),
          duration: note.duration,
          velocity: note.velocity,
          channel: note.channel,
        }));
      }
    }
    return created;
  }
  quantize({ grid = null, division = "1/16", strength = 1, quantizeEnd = false, ids = null, swing = 0 } = {}) {
    const gridSize = grid ?? gridTicks(division, this.#ppq);
    const amount = clamp(strength, 0, 1);
    const targets = ids ?? [...this.#notes.keys()];
    let changed = 0;
    for (const id of targets) {
      const note = this.#notes.get(id);
      if (!note) continue;
      let target = snapToGrid(note.start, gridSize);
      const stepIndex = Math.round(note.start / gridSize);
      if (swing > 0 && stepIndex % 2 === 1) target += Math.round(gridSize * clamp(swing, 0, 0.75) * 0.5);
      const newStart = Math.max(0, Math.round(note.start + (target - note.start) * amount));
      let newDuration = note.duration;
      if (quantizeEnd) {
        const endTarget = snapToGrid(noteEnd(note), gridSize);
        const newEnd = Math.round(noteEnd(note) + (endTarget - noteEnd(note)) * amount);
        newDuration = Math.max(gridSize, newEnd - newStart);
      }
      if (newStart !== note.start || newDuration !== note.duration) {
        this.updateNote(id, { start: newStart, duration: newDuration });
        changed += 1;
      }
    }
    return changed;
  }
  quantizeToGroove(grooveTicks, { strength = 1, ids = null } = {}) {
    if (!grooveTicks.length) throw new RangeError("quantizeToGroove: groove must not be empty");
    const targets = ids ?? [...this.#notes.keys()];
    const amount = clamp(strength, 0, 1);
    for (const id of targets) {
      const note = this.#notes.get(id);
      if (!note) continue;
      let nearest = grooveTicks[0];
      for (const tick of grooveTicks) {
        if (Math.abs(tick - note.start) < Math.abs(nearest - note.start)) nearest = tick;
      }
      this.updateNote(id, { start: Math.max(0, Math.round(note.start + (nearest - note.start) * amount)) });
    }
    return targets.length;
  }
  humanize({ tickJitter = 8, velocityJitter = 6, seed = 42, ids = null } = {}) {
    const random = new SeededRandom(seed);
    const targets = ids ?? [...this.#notes.keys()];
    for (const id of sortNotes(targets.map((targetId) => this.#notes.get(targetId)).filter(Boolean)).map((note) => note.id)) {
      const note = this.#notes.get(id);
      const tickOffset = Math.round(random.gaussian(0, tickJitter / 2));
      const velocityOffset = Math.round(random.gaussian(0, velocityJitter / 2));
      this.updateNote(id, {
        start: Math.max(0, note.start + clamp(tickOffset, -tickJitter, tickJitter)),
        velocity: clampInt(note.velocity + clamp(velocityOffset, -velocityJitter, velocityJitter), 1, 127),
      });
    }
    return targets.length;
  }
  transpose(semitones, { ids = null, fold = false } = {}) {
    const targets = ids ?? [...this.#notes.keys()];
    let dropped = 0;
    for (const id of targets) {
      const note = this.#notes.get(id);
      if (!note) continue;
      let pitch = note.pitch + semitones;
      if (fold) {
        while (pitch > 127) pitch -= 12;
        while (pitch < 0) pitch += 12;
      }
      if (pitch < 0 || pitch > 127) {
        this.#notes.delete(id);
        dropped += 1;
      } else {
        this.updateNote(id, { pitch });
      }
    }
    return { transposed: targets.length - dropped, dropped };
  }
  setVelocity(ids, velocity) {
    return ids.map((id) => this.updateNote(id, { velocity: clampInt(velocity, 1, 127) }));
  }
  scaleVelocity(factor, { ids = null, offset = 0 } = {}) {
    const targets = ids ?? [...this.#notes.keys()];
    for (const id of targets) {
      const note = this.#notes.get(id);
      if (note) this.updateNote(id, { velocity: clampInt(note.velocity * factor + offset, 1, 127) });
    }
    return targets.length;
  }
  velocityRamp(fromTick, toTick, fromVelocity, toVelocity, { curve = "linear", ids = null } = {}) {
    const curveFn = VELOCITY_CURVES[curve];
    if (!curveFn) throw new RangeError(`velocityRamp: unknown curve "${curve}"`);
    const targets = (ids ?? [...this.#notes.keys()])
      .map((id) => this.#notes.get(id))
      .filter((note) => note && note.start >= fromTick && note.start <= toTick);
    for (const note of targets) {
      const t = toTick === fromTick ? 0 : (note.start - fromTick) / (toTick - fromTick);
      const velocity = fromVelocity + (toVelocity - fromVelocity) * curveFn(clamp(t, 0, 1));
      this.updateNote(note.id, { velocity: clampInt(velocity, 1, 127) });
    }
    return targets.length;
  }
  applyVelocityCurve(curve = "sCurve", { ids = null } = {}) {
    const curveFn = VELOCITY_CURVES[curve];
    if (!curveFn) throw new RangeError(`applyVelocityCurve: unknown curve "${curve}"`);
    const targets = ids ?? [...this.#notes.keys()];
    for (const id of targets) {
      const note = this.#notes.get(id);
      if (note) this.updateNote(id, { velocity: clampInt(curveFn(note.velocity / 127) * 127, 1, 127) });
    }
    return targets.length;
  }
  accentBeats({ beatsPerBar = 4, accentVelocity = 120, ghostVelocity = 55 } = {}) {
    const barTicks = this.#ppq * beatsPerBar;
    for (const note of this.notes) {
      const positionInBar = note.start % barTicks;
      const onBeat = positionInBar % this.#ppq === 0;
      const downbeat = positionInBar === 0;
      const velocity = downbeat ? accentVelocity : onBeat ? Math.round((accentVelocity + ghostVelocity) / 2) : ghostVelocity;
      this.updateNote(note.id, { velocity });
    }
    return this.size;
  }
  legato({ gap = 0, ids = null, perPitch = false } = {}) {
    const groups = new Map();
    const targets = (ids ?? [...this.#notes.keys()]).map((id) => this.#notes.get(id)).filter(Boolean);
    for (const note of targets) {
      const key = perPitch ? note.pitch : "all";
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(note);
    }
    let changed = 0;
    for (const group of groups.values()) {
      const sorted = sortNotes(group);
      for (let i = 0; i < sorted.length - 1; i++) {
        const current = sorted[i];
        const next = sorted[i + 1];
        const desiredEnd = next.start - gap;
        if (desiredEnd > current.start && desiredEnd !== noteEnd(current)) {
          this.updateNote(current.id, { duration: desiredEnd - current.start });
          changed += 1;
        }
      }
    }
    return changed;
  }
  staccato({ ratio = 0.5, minDuration = 30, ids = null } = {}) {
    const targets = ids ?? [...this.#notes.keys()];
    for (const id of targets) {
      const note = this.#notes.get(id);
      if (note) this.updateNote(id, { duration: Math.max(minDuration, Math.round(note.duration * clamp(ratio, 0.05, 1))) });
    }
    return targets.length;
  }
  trimOverlaps({ samePitchOnly = true } = {}) {
    const sorted = this.notes;
    let trimmed = 0;
    for (let i = 0; i < sorted.length; i++) {
      for (let j = i + 1; j < sorted.length; j++) {
        const a = this.#notes.get(sorted[i].id);
        const b = sorted[j];
        if (!a) continue;
        if (samePitchOnly && a.pitch !== b.pitch) continue;
        if (b.start >= noteEnd(a)) {
          if (samePitchOnly && b.start > noteEnd(a) + this.#ppq * 4) break;
          continue;
        }
        if (b.start > a.start) {
          this.updateNote(a.id, { duration: b.start - a.start });
          trimmed += 1;
        }
      }
    }
    return trimmed;
  }
  mergeAdjacent({ maxGap = 0 } = {}) {
    const byPitch = new Map();
    for (const note of this.notes) {
      if (!byPitch.has(note.pitch)) byPitch.set(note.pitch, []);
      byPitch.get(note.pitch).push(note);
    }
    let merged = 0;
    for (const group of byPitch.values()) {
      const sorted = sortNotes(group);
      let current = sorted[0];
      for (let i = 1; i < sorted.length; i++) {
        const next = sorted[i];
        if (next.start - noteEnd(current) <= maxGap) {
          const newEnd = Math.max(noteEnd(current), noteEnd(next));
          this.updateNote(current.id, { duration: newEnd - current.start, velocity: Math.max(current.velocity, next.velocity) });
          this.#notes.delete(next.id);
          current = this.#notes.get(current.id);
          merged += 1;
        } else {
          current = next;
        }
      }
    }
    return merged;
  }
  splitNote(id, atTick) {
    const note = this.#notes.get(id);
    if (!note) throw new RangeError(`splitNote: no note ${id}`);
    if (atTick <= note.start || atTick >= noteEnd(note)) {
      throw new RangeError(`splitNote: split point ${atTick} outside note ${note.start}..${noteEnd(note)}`);
    }
    const first = this.updateNote(id, { duration: atTick - note.start });
    const second = this.addNote({
      pitch: note.pitch, start: atTick, duration: noteEnd(note) - atTick,
      velocity: note.velocity, channel: note.channel,
    });
    return [first, second];
  }
  chop(ids, division = "1/16") {
    const grid = gridTicks(division, this.#ppq);
    const created = [];
    for (const id of ids) {
      const note = this.#notes.get(id);
      if (!note || note.duration <= grid) continue;
      const pieces = Math.floor(note.duration / grid);
      this.updateNote(id, { duration: grid });
      for (let piece = 1; piece < pieces; piece++) {
        created.push(this.addNote({
          pitch: note.pitch, start: note.start + piece * grid, duration: grid,
          velocity: note.velocity, channel: note.channel,
        }));
      }
    }
    return created;
  }
  reverse({ fromTick = 0, toTick = null } = {}) {
    const end = toTick ?? this.durationTicks();
    for (const note of this.notesInRange(fromTick, end)) {
      const mirroredStart = fromTick + (end - noteEnd(note));
      this.updateNote(note.id, { start: Math.max(0, mirroredStart) });
    }
    return this.size;
  }
  invertPitches(axisPitch = 60, { ids = null } = {}) {
    const targets = ids ?? [...this.#notes.keys()];
    for (const id of targets) {
      const note = this.#notes.get(id);
      if (note) this.updateNote(id, { pitch: clampInt(2 * axisPitch - note.pitch, 0, 127) });
    }
    return targets.length;
  }
  mirrorTimeAndPitch(axisPitch = 60, range = {}) {
    this.reverse(range);
    return this.invertPitches(axisPitch);
  }
  stretch(factor, { anchorTick = 0, ids = null } = {}) {
    if (!Number.isFinite(factor) || factor <= 0) throw new RangeError(`stretch: factor must be positive, got ${factor}`);
    const targets = ids ?? [...this.#notes.keys()];
    for (const id of targets) {
      const note = this.#notes.get(id);
      if (!note) continue;
      this.updateNote(id, {
        start: Math.max(0, Math.round(anchorTick + (note.start - anchorTick) * factor)),
        duration: Math.max(1, Math.round(note.duration * factor)),
      });
    }
    return targets.length;
  }
  rotatePitches(ids, steps = 1) {
    const targets = sortNotes(ids.map((id) => this.#notes.get(id)).filter(Boolean));
    if (targets.length < 2) return targets;
    const pitches = targets.map((note) => note.pitch);
    const shift = ((steps % pitches.length) + pitches.length) % pitches.length;
    const rotated = pitches.map((_, i) => pitches[(i + shift) % pitches.length]);
    return targets.map((note, i) => this.updateNote(note.id, { pitch: rotated[i] }));
  }
  randomizePitches(ids, { low = 48, high = 72, seed = 7, rootPc = null, scale = null } = {}) {
    const random = new SeededRandom(seed);
    for (const id of ids) {
      let pitch = random.int(low, high);
      if (rootPc !== null && scale) pitch = snapPitchToScale(pitch, rootPc, scale);
      this.updateNote(id, { pitch });
    }
    return ids.length;
  }
  foldToScale(rootPc, scaleName, options = {}) {
    const folded = foldToScale(this.notes, rootPc, scaleName, options);
    for (const note of folded) this.updateNote(note.id, { pitch: note.pitch });
    return folded.length;
  }
  chordAt(tick) {
    const active = this.notesAtTick(tick);
    return { notes: active, chord: detectChord(active.map((note) => note.pitch)) };
  }
  chordProgression({ grid = null, division = "1/4" } = {}) {
    const step = grid ?? gridTicks(division, this.#ppq);
    const end = this.durationTicks();
    const out = [];
    let lastName = null;
    for (let tick = 0; tick < end; tick += step) {
      const { chord } = this.chordAt(tick);
      const name = chord?.name ?? null;
      if (name !== lastName) {
        out.push({ tick, chord, name });
        lastName = name;
      }
    }
    return out;
  }
  densityPerBar(beatsPerBar = 4) {
    const barTicks = this.#ppq * beatsPerBar;
    const bars = Math.max(1, Math.ceil(this.durationTicks() / barTicks));
    const counts = new Array(bars).fill(0);
    for (const note of this.#notes.values()) {
      const bar = Math.min(bars - 1, Math.floor(note.start / barTicks));
      counts[bar] += 1;
    }
    return counts;
  }
  statistics() {
    const notes = this.notes;
    if (notes.length === 0) {
      return { count: 0, durationTicks: 0, pitchRange: null, meanVelocity: 0, meanDuration: 0, polyphonyMax: 0 };
    }
    const events = [];
    for (const note of notes) {
      events.push({ tick: note.start, delta: 1 });
      events.push({ tick: noteEnd(note), delta: -1 });
    }
    events.sort((a, b) => (a.tick - b.tick) || (a.delta - b.delta));
    let current = 0;
    let polyphonyMax = 0;
    for (const event of events) {
      current += event.delta;
      polyphonyMax = Math.max(polyphonyMax, current);
    }
    return {
      count: notes.length,
      durationTicks: this.durationTicks(),
      pitchRange: this.pitchRange(),
      meanVelocity: notes.reduce((sum, note) => sum + note.velocity, 0) / notes.length,
      meanDuration: notes.reduce((sum, note) => sum + note.duration, 0) / notes.length,
      meanPitch: notes.reduce((sum, note) => sum + note.pitch, 0) / notes.length,
      polyphonyMax,
      mutedCount: notes.filter((note) => note.muted).length,
    };
  }
  findOverlaps() {
    const sorted = this.notes;
    const pairs = [];
    for (let i = 0; i < sorted.length; i++) {
      for (let j = i + 1; j < sorted.length; j++) {
        if (sorted[j].start >= noteEnd(sorted[i])) break;
        if (notesOverlap(sorted[i], sorted[j])) pairs.push([sorted[i], sorted[j]]);
      }
    }
    return pairs;
  }
  clone() {
    return new PianoRoll({ ppq: this.#ppq, notes: deepClone(this.notes) });
  }
  toJSON() {
    return { ppq: this.#ppq, notes: this.notes };
  }
  static fromJSON(data) {
    return new PianoRoll({ ppq: data.ppq ?? DEFAULT_PPQ, notes: data.notes ?? [] });
  }
}
export function quantizeNotes(notes, options = {}) {
  const roll = new PianoRoll({ ppq: options.ppq ?? DEFAULT_PPQ, notes: deepClone(notes) });
  roll.quantize(options);
  return roll.notes;
}
export function transposeNotes(notes, semitones, options = {}) {
  const roll = new PianoRoll({ notes: deepClone(notes) });
  roll.transpose(semitones, options);
  return roll.notes;
}
