import { DEFAULT_PPQ, SeededRandom, clamp, clampInt, gridTicks, sortNotes } from "./util.mjs";
import { buildChord } from "./theory.mjs";
export const ARP_MODES = [
  "up", "down", "upDown", "downUp", "converge", "diverge",
  "random", "randomWalk", "asPlayed", "chord", "thumb", "pinky",
];
export class Arpeggiator {
  constructor({
    mode = "up", division = "1/16", ppq = DEFAULT_PPQ, octaves = 1,
    gate = 0.85, velocity = 100, velocityDecay = 0, seed = 1,
    swing = 0, repeatsPerNote = 1,
  } = {}) {
    if (!ARP_MODES.includes(mode)) throw new RangeError(`Arpeggiator: unknown mode "${mode}"`);
    this.mode = mode;
    this.division = division;
    this.ppq = ppq;
    this.octaves = Math.max(1, Math.round(octaves));
    this.gate = clamp(gate, 0.05, 2);
    this.velocity = velocity;
    this.velocityDecay = velocityDecay;
    this.seed = seed;
    this.swing = clamp(swing, 0, 0.75);
    this.repeatsPerNote = Math.max(1, Math.round(repeatsPerNote));
  }
  get stepTicks() {
    return gridTicks(this.division, this.ppq);
  }
  expandPitches(pitches) {
    const sorted = [...new Set(pitches)].sort((a, b) => a - b);
    const expanded = [];
    for (let octave = 0; octave < this.octaves; octave++) {
      for (const pitch of sorted) {
        const shifted = pitch + octave * 12;
        if (shifted <= 127) expanded.push(shifted);
      }
    }
    return expanded;
  }
  orderPitches(pitches, count, random) {
    const expanded = this.expandPitches(pitches);
    if (expanded.length === 0) return [];
    let sequence;
    switch (this.mode) {
      case "down":
        sequence = [...expanded].reverse();
        break;
      case "upDown":
        sequence = expanded.length > 2 ? [...expanded, ...[...expanded].reverse().slice(1, -1)] : expanded;
        break;
      case "downUp": {
        const down = [...expanded].reverse();
        sequence = expanded.length > 2 ? [...down, ...expanded.slice(1, -1)] : down;
        break;
      }
      case "converge": {
        sequence = [];
        let low = 0;
        let high = expanded.length - 1;
        while (low <= high) {
          sequence.push(expanded[low]);
          if (low !== high) sequence.push(expanded[high]);
          low += 1;
          high -= 1;
        }
        break;
      }
      case "diverge": {
        sequence = [];
        const mid = Math.floor(expanded.length / 2);
        let low = mid - 1;
        let high = mid;
        while (low >= 0 || high < expanded.length) {
          if (high < expanded.length) sequence.push(expanded[high++]);
          if (low >= 0) sequence.push(expanded[low--]);
        }
        break;
      }
      case "asPlayed":
        sequence = pitches.filter((pitch) => pitch >= 0 && pitch <= 127);
        break;
      case "thumb": {
        const bass = expanded[0];
        sequence = [];
        for (let i = 1; i < expanded.length; i++) sequence.push(bass, expanded[i]);
        if (sequence.length === 0) sequence = expanded;
        break;
      }
      case "pinky": {
        const top = expanded[expanded.length - 1];
        sequence = [];
        for (let i = 0; i < expanded.length - 1; i++) sequence.push(expanded[i], top);
        if (sequence.length === 0) sequence = expanded;
        break;
      }
      case "random":
      case "randomWalk":
      case "chord":
      case "up":
      default:
        sequence = expanded;
        break;
    }
    if (this.mode === "random") {
      return Array.from({ length: count }, () => random.pick(expanded));
    }
    if (this.mode === "randomWalk") {
      const out = [];
      let index = Math.floor(expanded.length / 2);
      for (let i = 0; i < count; i++) {
        out.push(expanded[clampInt(index, 0, expanded.length - 1)]);
        index += random.int(-2, 2);
        if (index < 0) index = -index;
        if (index >= expanded.length) index = 2 * (expanded.length - 1) - index;
        index = clampInt(index, 0, expanded.length - 1);
      }
      return out;
    }
    const repeated = [];
    for (const pitch of sequence) {
      for (let repeat = 0; repeat < this.repeatsPerNote; repeat++) repeated.push(pitch);
    }
    return Array.from({ length: count }, (_, i) => repeated[i % repeated.length]);
  }
  generate(pitches, { startTick = 0, steps = 16, channel = 0, velocities = null } = {}) {
    if (!pitches.length) return [];
    const random = new SeededRandom(this.seed);
    if (this.mode === "chord") {
      const expanded = this.expandPitches(pitches);
      const notes = [];
      for (let step = 0; step < steps; step++) {
        const start = startTick + step * this.stepTicks + this.swingOffset(step);
        for (const pitch of expanded) {
          notes.push({
            pitch, start,
            duration: Math.max(1, Math.round(this.stepTicks * this.gate)),
            velocity: clampInt(this.velocity * Math.pow(1 - this.velocityDecay, step), 1, 127),
            channel,
          });
        }
      }
      return sortNotes(notes);
    }
    const ordered = this.orderPitches(pitches, steps, random);
    return ordered.map((pitch, step) => ({
      pitch,
      start: startTick + step * this.stepTicks + this.swingOffset(step),
      duration: Math.max(1, Math.round(this.stepTicks * this.gate)),
      velocity: clampInt(
        (velocities?.[step] ?? this.velocity) * Math.pow(1 - this.velocityDecay, step),
        1, 127,
      ),
      channel,
    }));
  }
  swingOffset(step) {
    if (step % 2 === 0 || this.swing === 0) return 0;
    return Math.round(this.stepTicks * this.swing * 0.5);
  }
  generateFromChord(rootPitch, chordType, options = {}) {
    return this.generate(buildChord(rootPitch, chordType), options);
  }
  generateProgression(chords, { startTick = 0, stepsPerChord = 16, channel = 0 } = {}) {
    const notes = [];
    chords.forEach((chord, index) => {
      const pitches = Array.isArray(chord) ? chord : buildChord(chord.root, chord.type ?? "maj");
      const generated = this.generate(pitches, {
        startTick: startTick + index * stepsPerChord * this.stepTicks,
        steps: stepsPerChord,
        channel,
      });
      notes.push(...generated);
    });
    return sortNotes(notes);
  }
  latch(heldNotes, { startTick = 0, steps = 32 } = {}) {
    const pitches = sortNotes(heldNotes).map((note) => note.pitch);
    const velocities = heldNotes.map((note) => note.velocity ?? this.velocity);
    const meanVelocity = velocities.length
      ? velocities.reduce((sum, value) => sum + value, 0) / velocities.length
      : this.velocity;
    const previous = this.velocity;
    this.velocity = meanVelocity;
    const notes = this.generate(pitches, { startTick, steps, channel: heldNotes[0]?.channel ?? 0 });
    this.velocity = previous;
    return notes;
  }
  withRatchets(notes, ratchetSteps = []) {
    const out = [];
    notes.forEach((note, index) => {
      const ratchet = ratchetSteps[index % Math.max(1, ratchetSteps.length)] ?? 1;
      if (ratchet <= 1) {
        out.push(note);
        return;
      }
      const subDuration = Math.max(1, Math.floor(note.duration / ratchet));
      for (let sub = 0; sub < ratchet; sub++) {
        out.push({
          ...note,
          start: note.start + sub * subDuration,
          duration: subDuration,
          velocity: clampInt(note.velocity * (1 - sub * 0.12), 1, 127),
        });
      }
    });
    return sortNotes(out);
  }
  toJSON() {
    return {
      mode: this.mode, division: this.division, ppq: this.ppq, octaves: this.octaves,
      gate: this.gate, velocity: this.velocity, velocityDecay: this.velocityDecay,
      seed: this.seed, swing: this.swing, repeatsPerNote: this.repeatsPerNote,
    };
  }
  static fromJSON(data) {
    return new Arpeggiator(data);
  }
}
export function strumNotes(pitches, { startTick = 0, strumTicks = 18, duration = 960, velocity = 100, direction = "down", channel = 0 } = {}) {
  const ordered = [...pitches].sort((a, b) => (direction === "down" ? a - b : b - a));
  return ordered.map((pitch, index) => ({
    pitch,
    start: startTick + index * strumTicks,
    duration: Math.max(1, duration - index * strumTicks),
    velocity: clampInt(velocity - index * 3, 1, 127),
    channel,
  }));
}
export function chordStabs(pitches, startTicks, { duration = 120, velocity = 110, channel = 0 } = {}) {
  const notes = [];
  for (const start of startTicks) {
    for (const pitch of pitches) notes.push({ pitch, start, duration, velocity, channel });
  }
  return sortNotes(notes);
}
export function bassLineFromChords(chords, { startTick = 0, ticksPerChord = 1920, pattern = "rootFifth", octave = 2, velocity = 105 } = {}) {
  const notes = [];
  chords.forEach((chord, index) => {
    const rootPc = ((chord.root % 12) + 12) % 12;
    const root = (octave + 1) * 12 + rootPc;
    const chordStart = startTick + index * ticksPerChord;
    const stepTicks = ticksPerChord / 4;
    const patternPitches = {
      root: [root, root, root, root],
      rootFifth: [root, root + 7, root, root + 7],
      rootOctave: [root, root + 12, root, root + 12],
      walking: [root, root + 4, root + 7, root + 11],
      syncopated: [root, null, root + 7, root],
    }[pattern];
    if (!patternPitches) throw new RangeError(`bassLineFromChords: unknown pattern "${pattern}"`);
    patternPitches.forEach((pitch, step) => {
      if (pitch === null) return;
      notes.push({
        pitch: clampInt(pitch, 0, 127),
        start: chordStart + step * stepTicks,
        duration: Math.round(stepTicks * 0.9),
        velocity: step === 0 ? velocity : Math.round(velocity * 0.85),
        channel: 0,
      });
    });
  });
  return sortNotes(notes);
}
