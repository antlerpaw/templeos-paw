import { clamp, makeRng } from "./dsp.mjs";
export const SCALES = Object.freeze({
  major: [0, 2, 4, 5, 7, 9, 11],
  naturalMinor: [0, 2, 3, 5, 7, 8, 10],
  harmonicMinor: [0, 2, 3, 5, 7, 8, 11],
  melodicMinor: [0, 2, 3, 5, 7, 9, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  locrian: [0, 1, 3, 5, 6, 8, 10],
  majorPentatonic: [0, 2, 4, 7, 9],
  minorPentatonic: [0, 3, 5, 7, 10],
  blues: [0, 3, 5, 6, 7, 10],
  wholeTone: [0, 2, 4, 6, 8, 10],
  diminished: [0, 2, 3, 5, 6, 8, 9, 11],
  chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  hirajoshi: [0, 2, 3, 7, 8],
  inSen: [0, 1, 5, 7, 10],
});
export const CHORD_TYPES = Object.freeze({
  major: [0, 4, 7], minor: [0, 3, 7], diminished: [0, 3, 6], augmented: [0, 4, 8],
  sus2: [0, 2, 7], sus4: [0, 5, 7], major7: [0, 4, 7, 11], minor7: [0, 3, 7, 10],
  dominant7: [0, 4, 7, 10], halfDiminished7: [0, 3, 6, 10], diminished7: [0, 3, 6, 9],
  major9: [0, 4, 7, 11, 14], minor9: [0, 3, 7, 10, 14], dominant9: [0, 4, 7, 10, 14],
  add9: [0, 4, 7, 14], minorAdd9: [0, 3, 7, 14], power: [0, 7, 12],
  major6: [0, 4, 7, 9], minor6: [0, 3, 7, 9],
});
export function scalePitchClasses(rootPc, scaleName) {
  const scale = SCALES[scaleName];
  if (!scale) throw new Error("unknown scale " + scaleName);
  return scale.map((interval) => ((rootPc + interval) % 12 + 12) % 12);
}
export function isInScale(note, rootPc, scaleName) {
  return scalePitchClasses(rootPc, scaleName).includes(((note % 12) + 12) % 12);
}
export function snapToScale(note, rootPc, scaleName, direction = "nearest") {
  if (isInScale(note, rootPc, scaleName)) return note;
  for (let distance = 1; distance <= 6; distance++) {
    const up = note + distance;
    const down = note - distance;
    if (direction === "up" && up <= 127 && isInScale(up, rootPc, scaleName)) return up;
    if (direction === "down" && down >= 0 && isInScale(down, rootPc, scaleName)) return down;
    if (direction === "nearest") {
      if (down >= 0 && isInScale(down, rootPc, scaleName)) return down;
      if (up <= 127 && isInScale(up, rootPc, scaleName)) return up;
    }
  }
  return note;
}
export function scaleNotesInRange(rootPc, scaleName, lowNote, highNote) {
  const notes = [];
  for (let note = lowNote; note <= highNote; note++) {
    if (isInScale(note, rootPc, scaleName)) notes.push(note);
  }
  return notes;
}
export function degreeToNote(rootNote, scaleName, degree) {
  const scale = SCALES[scaleName];
  if (!scale) throw new Error("unknown scale " + scaleName);
  const octave = Math.floor(degree / scale.length);
  const index = ((degree % scale.length) + scale.length) % scale.length;
  return rootNote + octave * 12 + scale[index];
}
export function chordNotes(rootNote, chordType, inversion = 0, octaveDoubling = false) {
  const intervals = CHORD_TYPES[chordType];
  if (!intervals) throw new Error("unknown chord type " + chordType);
  let notes = intervals.map((interval) => rootNote + interval);
  const inv = ((inversion % notes.length) + notes.length) % notes.length;
  for (let i = 0; i < inv; i++) notes[i] += 12;
  notes.sort((a, b) => a - b);
  if (octaveDoubling) notes.push(rootNote + 12);
  return notes.filter((n) => n >= 0 && n <= 127);
}
export function chordFromDegree(rootNote, scaleName, degree, chordSize = 3) {
  const notes = [];
  for (let i = 0; i < chordSize; i++) {
    notes.push(degreeToNote(rootNote, scaleName, degree + i * 2));
  }
  return notes;
}
export function identifyChord(notes) {
  if (notes.length === 0) return null;
  const pitchClasses = [...new Set(notes.map((n) => ((n % 12) + 12) % 12))].sort((a, b) => a - b);
  for (const rootPc of pitchClasses) {
    const intervals = pitchClasses.map((pc) => (pc - rootPc + 12) % 12).sort((a, b) => a - b);
    for (const [name, chordIntervals] of Object.entries(CHORD_TYPES)) {
      const normalized = [...new Set(chordIntervals.map((i) => i % 12))].sort((a, b) => a - b);
      if (normalized.length === intervals.length && normalized.every((v, i) => v === intervals[i])) {
        const bassPc = ((Math.min(...notes) % 12) + 12) % 12;
        return { rootPc, type: name, inversion: pitchClasses.indexOf(bassPc) };
      }
    }
  }
  return { rootPc: pitchClasses[0], type: "unknown", inversion: 0 };
}
export function voiceLead(previousNotes, targetNotes) {
  if (previousNotes.length === 0) return [...targetNotes].sort((a, b) => a - b);
  const result = [];
  const used = new Set();
  const sortedTargets = [...targetNotes].sort((a, b) => a - b);
  for (const target of sortedTargets) {
    let best = target;
    let bestCost = Infinity;
    for (const shift of [-24, -12, 0, 12, 24]) {
      const candidate = target + shift;
      if (candidate < 0 || candidate > 127 || used.has(candidate)) continue;
      let cost = Infinity;
      for (const prev of previousNotes) cost = Math.min(cost, Math.abs(candidate - prev));
      if (cost < bestCost) { bestCost = cost; best = candidate; }
    }
    used.add(best);
    result.push(best);
  }
  return result.sort((a, b) => a - b);
}
export class PianoRollClip {
  constructor(options = {}) {
    this.name = options.name ?? "Clip";
    this.ticksPerQuarter = options.ticksPerQuarter ?? 480;
    this.lengthTicks = options.lengthTicks ?? this.ticksPerQuarter * 16;
    this.notes = [];
    this.nextId = 1;
  }
  addNote(note) {
    const entry = {
      id: this.nextId++, note: clamp(Math.round(note.note), 0, 127),
      startTick: Math.max(0, Math.round(note.startTick)),
      durationTicks: Math.max(1, Math.round(note.durationTicks ?? this.ticksPerQuarter)),
      velocity: clamp(Math.round(note.velocity ?? 96), 1, 127),
      channel: note.channel ?? 0, muted: note.muted ?? false,
    };
    entry.endTick = entry.startTick + entry.durationTicks;
    this.notes.push(entry);
    this.sortNotes();
    return entry;
  }
  sortNotes() {
    this.notes.sort((a, b) => a.startTick - b.startTick || a.note - b.note);
  }
  removeNote(id) {
    const before = this.notes.length;
    this.notes = this.notes.filter((n) => n.id !== id);
    return this.notes.length !== before;
  }
  getNote(id) { return this.notes.find((n) => n.id === id) ?? null; }
  moveNote(id, deltaTicks, deltaSemitones) {
    const note = this.getNote(id);
    if (!note) return null;
    note.startTick = Math.max(0, note.startTick + deltaTicks);
    note.note = clamp(note.note + deltaSemitones, 0, 127);
    note.endTick = note.startTick + note.durationTicks;
    this.sortNotes();
    return note;
  }
  resizeNote(id, newDurationTicks) {
    const note = this.getNote(id);
    if (!note) return null;
    note.durationTicks = Math.max(1, Math.round(newDurationTicks));
    note.endTick = note.startTick + note.durationTicks;
    return note;
  }
  notesInRange(startTick, endTick) {
    return this.notes.filter((n) => n.endTick > startTick && n.startTick < endTick);
  }
  notesAtTick(tick) {
    return this.notes.filter((n) => n.startTick <= tick && tick < n.endTick);
  }
  duplicateRange(startTick, endTick, targetTick) {
    const source = this.notesInRange(startTick, endTick);
    const copies = [];
    for (const note of source) {
      copies.push(this.addNote({
        note: note.note, startTick: targetTick + (note.startTick - startTick),
        durationTicks: note.durationTicks, velocity: note.velocity, channel: note.channel,
      }));
    }
    return copies;
  }
  transpose(semitones, options = {}) {
    let changed = 0;
    for (const note of this.notes) {
      const moved = note.note + semitones;
      if (options.dropOutOfRange && (moved < 0 || moved > 127)) continue;
      note.note = clamp(moved, 0, 127);
      changed++;
    }
    if (options.dropOutOfRange) this.notes = this.notes.filter((n) => n.note + 0 >= 0);
    return changed;
  }
  scaleVelocity(factor, offset = 0) {
    for (const note of this.notes) note.velocity = clamp(Math.round(note.velocity * factor + offset), 1, 127);
  }
  setAllVelocities(velocity) {
    for (const note of this.notes) note.velocity = clamp(Math.round(velocity), 1, 127);
  }
  legato(gapTicks = 0) {
    const sorted = [...this.notes].sort((a, b) => a.startTick - b.startTick);
    for (let i = 0; i < sorted.length - 1; i++) {
      const nextStart = sorted[i + 1].startTick;
      if (sorted[i].endTick < nextStart - gapTicks || sorted[i].endTick > nextStart) {
        sorted[i].durationTicks = Math.max(1, nextStart - gapTicks - sorted[i].startTick);
        sorted[i].endTick = sorted[i].startTick + sorted[i].durationTicks;
      }
    }
  }
  removeOverlaps() {
    const byPitch = new Map();
    for (const note of this.notes) {
      if (!byPitch.has(note.note)) byPitch.set(note.note, []);
      byPitch.get(note.note).push(note);
    }
    let trimmed = 0;
    for (const group of byPitch.values()) {
      group.sort((a, b) => a.startTick - b.startTick);
      for (let i = 0; i < group.length - 1; i++) {
        if (group[i].endTick > group[i + 1].startTick) {
          group[i].durationTicks = Math.max(1, group[i + 1].startTick - group[i].startTick);
          group[i].endTick = group[i].startTick + group[i].durationTicks;
          trimmed++;
        }
      }
    }
    return trimmed;
  }
  quantize(gridTicks, strength = 1, options = {}) {
    if (!(gridTicks > 0)) throw new RangeError("grid must be positive");
    const s = clamp(strength, 0, 1);
    for (const note of this.notes) {
      const snappedStart = Math.round(note.startTick / gridTicks) * gridTicks;
      note.startTick = Math.max(0, Math.round(note.startTick + (snappedStart - note.startTick) * s));
      if (options.quantizeEnd) {
        const snappedEnd = Math.round(note.endTick / gridTicks) * gridTicks;
        const newEnd = Math.round(note.endTick + (snappedEnd - note.endTick) * s);
        note.durationTicks = Math.max(gridTicks, newEnd - note.startTick);
      }
      if (options.quantizeDuration) {
        const snappedDuration = Math.max(gridTicks, Math.round(note.durationTicks / gridTicks) * gridTicks);
        note.durationTicks = Math.round(note.durationTicks + (snappedDuration - note.durationTicks) * s);
      }
      note.endTick = note.startTick + note.durationTicks;
    }
    this.sortNotes();
    return this;
  }
  humanize(options = {}) {
    const rng = makeRng(options.seed ?? 42);
    const timingTicks = options.timingTicks ?? 12;
    const velocityAmount = options.velocityAmount ?? 10;
    const durationTicks = options.durationTicks ?? 8;
    for (const note of this.notes) {
      const timingShift = Math.round((rng() * 2 - 1) * timingTicks);
      note.startTick = Math.max(0, note.startTick + timingShift);
      note.velocity = clamp(note.velocity + Math.round((rng() * 2 - 1) * velocityAmount), 1, 127);
      note.durationTicks = Math.max(20, note.durationTicks + Math.round((rng() * 2 - 1) * durationTicks));
      note.endTick = note.startTick + note.durationTicks;
    }
    this.sortNotes();
    return this;
  }
  applySwing(gridTicks, swingAmount = 0.6) {
    const swing = clamp(swingAmount, 0, 1);
    for (const note of this.notes) {
      const step = Math.round(note.startTick / gridTicks);
      if (step % 2 === 1) {
        const offset = Math.round(gridTicks * (swing - 0.5));
        note.startTick = Math.max(0, note.startTick + offset);
        note.endTick = note.startTick + note.durationTicks;
      }
    }
    this.sortNotes();
    return this;
  }
  snapAllToScale(rootPc, scaleName, direction = "nearest") {
    for (const note of this.notes) note.note = snapToScale(note.note, rootPc, scaleName, direction);
    return this;
  }
  invert(axisNote = 60) {
    for (const note of this.notes) note.note = clamp(2 * axisNote - note.note, 0, 127);
    return this;
  }
  reverse() {
    const maxEnd = Math.max(0, ...this.notes.map((n) => n.endTick));
    for (const note of this.notes) {
      note.startTick = maxEnd - note.endTick;
      note.endTick = note.startTick + note.durationTicks;
    }
    this.sortNotes();
    return this;
  }
  stretch(factor, anchorTick = 0) {
    if (!(factor > 0)) throw new RangeError("factor must be positive");
    for (const note of this.notes) {
      note.startTick = Math.round(anchorTick + (note.startTick - anchorTick) * factor);
      note.durationTicks = Math.max(1, Math.round(note.durationTicks * factor));
      note.endTick = note.startTick + note.durationTicks;
    }
    this.lengthTicks = Math.round(this.lengthTicks * factor);
    this.sortNotes();
    return this;
  }
  clone() {
    const copy = new PianoRollClip({ name: this.name + " copy", ticksPerQuarter: this.ticksPerQuarter, lengthTicks: this.lengthTicks });
    for (const note of this.notes) copy.addNote({ ...note });
    return copy;
  }
  toJSON() {
    return { name: this.name, ticksPerQuarter: this.ticksPerQuarter, lengthTicks: this.lengthTicks, notes: this.notes.map((n) => ({ ...n })) };
  }
  static fromJSON(data) {
    const clip = new PianoRollClip(data);
    for (const note of data.notes ?? []) clip.addNote(note);
    return clip;
  }
}
export function gridTicksForDivision(ticksPerQuarter, division, triplet = false, dotted = false) {
  let ticks = (ticksPerQuarter * 4) / division;
  if (triplet) ticks = ticks * (2 / 3);
  if (dotted) ticks = ticks * 1.5;
  return Math.round(ticks);
}
export class Arpeggiator {
  constructor(options = {}) {
    this.pattern = options.pattern ?? "up";
    this.octaves = options.octaves ?? 1;
    this.stepTicks = options.stepTicks ?? 120;
    this.gateRatio = clamp(options.gateRatio ?? 0.8, 0.05, 1);
    this.velocity = options.velocity ?? 96;
    this.seed = options.seed ?? 7;
  }
  sequenceFor(heldNotes) {
    const sorted = [...new Set(heldNotes)].sort((a, b) => a - b);
    if (sorted.length === 0) return [];
    const expanded = [];
    for (let octave = 0; octave < this.octaves; octave++) {
      for (const note of sorted) {
        const value = note + octave * 12;
        if (value <= 127) expanded.push(value);
      }
    }
    if (this.pattern === "up") return expanded;
    if (this.pattern === "down") return [...expanded].reverse();
    if (this.pattern === "upDown") {
      if (expanded.length <= 2) return expanded;
      return [...expanded, ...expanded.slice(1, -1).reverse()];
    }
    if (this.pattern === "downUp") {
      const reversed = [...expanded].reverse();
      if (reversed.length <= 2) return reversed;
      return [...reversed, ...reversed.slice(1, -1).reverse()];
    }
    if (this.pattern === "converge") {
      const out = [];
      let low = 0;
      let high = expanded.length - 1;
      while (low <= high) {
        out.push(expanded[low++]);
        if (low <= high) out.push(expanded[high--]);
      }
      return out;
    }
    if (this.pattern === "diverge") {
      const out = [];
      const mid = Math.floor(expanded.length / 2);
      let low = mid;
      let high = mid + 1;
      if (expanded.length % 2 === 1) out.push(expanded[mid]);
      while (low >= 0 || high < expanded.length) {
        if (high < expanded.length) out.push(expanded[high++]);
        if (low >= 0 && !(expanded.length % 2 === 1 && low === mid)) out.push(expanded[low]);
        low--;
      }
      return out.filter((n) => n !== undefined);
    }
    if (this.pattern === "random") {
      const rng = makeRng(this.seed);
      const out = [...expanded];
      for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [out[i], out[j]] = [out[j], out[i]];
      }
      return out;
    }
    if (this.pattern === "chord") return expanded;
    throw new Error("unknown arpeggiator pattern " + this.pattern);
  }
  generate(heldNotes, startTick, totalTicks, options = {}) {
    const sequence = this.sequenceFor(heldNotes);
    if (sequence.length === 0) return [];
    const notes = [];
    const accentPattern = options.accentPattern ?? null;
    let stepIndex = 0;
    for (let tick = startTick; tick < startTick + totalTicks; tick += this.stepTicks) {
      if (this.pattern === "chord") {
        for (const note of sequence) {
          notes.push({ note, startTick: tick, durationTicks: Math.round(this.stepTicks * this.gateRatio), velocity: this.velocity });
        }
      } else {
        const note = sequence[stepIndex % sequence.length];
        let velocity = this.velocity;
        if (accentPattern) velocity = clamp(Math.round(velocity * accentPattern[stepIndex % accentPattern.length]), 1, 127);
        if (options.velocityRamp) velocity = clamp(Math.round(velocity * (0.7 + 0.6 * ((tick - startTick) / totalTicks))), 1, 127);
        notes.push({ note, startTick: tick, durationTicks: Math.max(10, Math.round(this.stepTicks * this.gateRatio)), velocity });
      }
      stepIndex++;
    }
    return notes;
  }
}
export function generateChordProgression(rootNote, scaleName, degrees, options = {}) {
  const ticksPerChord = options.ticksPerChord ?? 1920;
  const startTick = options.startTick ?? 0;
  const velocity = options.velocity ?? 88;
  const chordSize = options.chordSize ?? 3;
  const notes = [];
  let previous = [];
  degrees.forEach((degree, index) => {
    let chord = chordFromDegree(rootNote, scaleName, degree, chordSize);
    if (options.voiceLeading && previous.length > 0) chord = voiceLead(previous, chord);
    if (options.addBass) chord = [rootNote - 12 + (chord[0] - rootNote) % 12, ...chord];
    previous = chord;
    for (const note of chord) {
      notes.push({
        note, startTick: startTick + index * ticksPerChord,
        durationTicks: Math.round(ticksPerChord * (options.gateRatio ?? 0.95)),
        velocity: note < rootNote ? velocity - 8 : velocity,
      });
    }
  });
  return notes;
}
export function generateMelody(options = {}) {
  const rootNote = options.rootNote ?? 60;
  const scaleName = options.scale ?? "major";
  const steps = options.steps ?? 16;
  const stepTicks = options.stepTicks ?? 240;
  const startTick = options.startTick ?? 0;
  const rng = makeRng(options.seed ?? 123);
  const density = clamp(options.density ?? 0.8, 0, 1);
  let degree = options.startDegree ?? 7;
  const notes = [];
  const contour = options.contour ?? "randomWalk";
  for (let step = 0; step < steps; step++) {
    if (rng() > density) continue;
    const moveOptions = [-2, -1, -1, 0, 1, 1, 2, 3, -3];
    let move = moveOptions[Math.floor(rng() * moveOptions.length)];
    if (contour === "ascending") move = Math.abs(move);
    if (contour === "descending") move = -Math.abs(move);
    if (contour === "arch") move = step < steps / 2 ? Math.abs(move) : -Math.abs(move);
    degree = clamp(degree + move, 0, 21);
    const note = degreeToNote(rootNote, scaleName, degree);
    const durationSteps = rng() < 0.2 ? 2 : 1;
    notes.push({
      note, startTick: startTick + step * stepTicks,
      durationTicks: Math.round(stepTicks * durationSteps * 0.9),
      velocity: clamp(Math.round(78 + rng() * 36), 1, 127),
    });
  }
  return notes;
}
export function generateBassline(rootNote, scaleName, degrees, options = {}) {
  const stepTicks = options.stepTicks ?? 240;
  const pattern = options.pattern ?? [1, 0, 1, 0, 1, 0, 1, 1];
  const notes = [];
  degrees.forEach((degree, barIndex) => {
    const root = degreeToNote(rootNote, scaleName, degree);
    pattern.forEach((active, stepIndex) => {
      if (!active) return;
      const octaveJump = options.octaveJumps && stepIndex % 4 === 2 ? 12 : 0;
      const fifth = options.fifths && stepIndex === pattern.length - 1 ? 7 : 0;
      notes.push({
        note: root + octaveJump + fifth,
        startTick: (barIndex * pattern.length + stepIndex) * stepTicks,
        durationTicks: Math.round(stepTicks * 0.85),
        velocity: stepIndex % 2 === 0 ? 104 : 88,
      });
    });
  });
  return notes;
}
export function euclideanRhythm(steps, pulses, rotation = 0) {
  if (pulses > steps) throw new RangeError("pulses cannot exceed steps");
  const pattern = new Array(steps).fill(0);
  if (pulses === 0) return pattern;
  let bucket = 0;
  for (let i = 0; i < steps; i++) {
    bucket += pulses;
    if (bucket >= steps) {
      bucket -= steps;
      pattern[i] = 1;
    }
  }
  const rot = ((rotation % steps) + steps) % steps;
  return [...pattern.slice(rot), ...pattern.slice(0, rot)];
}
export function notesFromRhythm(note, pattern, stepTicks, startTick = 0, velocity = 100) {
  const notes = [];
  pattern.forEach((active, index) => {
    if (active) {
      notes.push({
        note, startTick: startTick + index * stepTicks,
        durationTicks: Math.round(stepTicks * 0.8), velocity,
      });
    }
  });
  return notes;
}
export function analyzeClip(clip) {
  const notes = clip.notes ?? clip;
  if (notes.length === 0) return { noteCount: 0, pitchRange: null, densityPerBeat: 0 };
  const pitches = notes.map((n) => n.note);
  const velocities = notes.map((n) => n.velocity ?? 96);
  const start = Math.min(...notes.map((n) => n.startTick));
  const end = Math.max(...notes.map((n) => n.endTick ?? n.startTick + n.durationTicks));
  const pitchClassCounts = new Array(12).fill(0);
  for (const note of notes) pitchClassCounts[((note.note % 12) + 12) % 12]++;
  const totalDuration = notes.reduce((sum, n) => sum + n.durationTicks, 0);
  return {
    noteCount: notes.length,
    pitchRange: { low: Math.min(...pitches), high: Math.max(...pitches), span: Math.max(...pitches) - Math.min(...pitches) },
    averageVelocity: velocities.reduce((a, b) => a + b, 0) / velocities.length,
    averageDurationTicks: totalDuration / notes.length,
    spanTicks: end - start,
    densityPerBeat: notes.length / Math.max(1, (end - start) / 480),
    pitchClassCounts,
    mostCommonPitchClass: pitchClassCounts.indexOf(Math.max(...pitchClassCounts)),
  };
}
export function detectKey(notes) {
  const counts = new Array(12).fill(0);
  for (const note of notes) counts[((note.note % 12) + 12) % 12] += note.durationTicks ?? 480;
  let best = null;
  for (let rootPc = 0; rootPc < 12; rootPc++) {
    for (const scaleName of ["major", "naturalMinor", "dorian", "mixolydian"]) {
      const pcs = new Set(scalePitchClasses(rootPc, scaleName));
      let score = 0;
      let total = 0;
      counts.forEach((count, pc) => {
        total += count;
        if (pcs.has(pc)) score += count;
      });
      const ratio = total === 0 ? 0 : score / total;
      if (!best || ratio > best.score) best = { rootPc, scale: scaleName, score: ratio };
    }
  }
  return best;
}
