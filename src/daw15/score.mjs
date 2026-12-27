import {
  clamp,
  clamp01,
  lerp,
  mulberry32,
} from './util.mjs';
import {
  noteName,
  parseNoteName,
} from './temperament.mjs';
import {
  accentPattern,
  chordVelocitySpread,
  dynamicToVelocity,
} from './hammer.mjs';

export const DURATION_BEATS = {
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
  thirtysecond: 0.125,
};

export function parseDuration(text) {
  const match = String(text).trim().match(/^([a-z]+|\d+(?:\.\d+)?)(\.*)$/i);
  if (!match) {
    throw new RangeError(`cannot parse duration ${text}`);
  }
  let beats;
  if (/^\d/.test(match[1])) {
    beats = Number.parseFloat(match[1]);
  } else {
    beats = DURATION_BEATS[match[1].toLowerCase()];
    if (beats === undefined) {
      throw new RangeError(`unknown duration ${text}`);
    }
  }
  let dotValue = beats / 2;
  for (let i = 0; i < match[2].length; i++) {
    beats += dotValue;
    dotValue /= 2;
  }
  return beats;
}

export const CHORD_TYPES = {
  major: [0, 4, 7],
  minor: [0, 3, 7],
  diminished: [0, 3, 6],
  augmented: [0, 4, 8],
  sus2: [0, 2, 7],
  sus4: [0, 5, 7],
  major7: [0, 4, 7, 11],
  minor7: [0, 3, 7, 10],
  dominant7: [0, 4, 7, 10],
  halfDiminished7: [0, 3, 6, 10],
  diminished7: [0, 3, 6, 9],
  minorMajor7: [0, 3, 7, 11],
  major9: [0, 4, 7, 11, 14],
  minor9: [0, 3, 7, 10, 14],
  dominant9: [0, 4, 7, 10, 14],
  add9: [0, 4, 7, 14],
  power: [0, 7, 12],
};

export function buildChord(rootMidi, type = 'major', inversion = 0, octaveDoubling = false) {
  const intervals = CHORD_TYPES[type];
  if (!intervals) {
    throw new RangeError(`unknown chord type ${type}`);
  }
  let notes = intervals.map((interval) => rootMidi + interval);
  const inv = ((inversion % notes.length) + notes.length) % notes.length;
  for (let i = 0; i < inv; i++) {
    notes[i] += 12;
  }
  notes = notes.sort((a, b) => a - b);
  if (octaveDoubling) {
    notes.push(notes[0] + 12);
    notes.push(notes[notes.length - 2] - 12);
    notes = Array.from(new Set(notes)).sort((a, b) => a - b);
  }
  return notes.filter((midi) => midi >= 21 && midi <= 108);
}

export const SCALES = {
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
  chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
};

export function buildScale(rootMidi, type = 'major', octaves = 1, direction = 'up') {
  const intervals = SCALES[type];
  if (!intervals) {
    throw new RangeError(`unknown scale ${type}`);
  }
  const notes = [];
  for (let octave = 0; octave < octaves; octave++) {
    for (const interval of intervals) {
      notes.push(rootMidi + octave * 12 + interval);
    }
  }
  notes.push(rootMidi + octaves * 12);
  const filtered = notes.filter((midi) => midi >= 21 && midi <= 108);
  if (direction === 'down') {
    return filtered.reverse();
  }
  if (direction === 'upDown') {
    return filtered.concat(filtered.slice(0, -1).reverse());
  }
  return filtered;
}

export function scaleDegreeToMidi(rootMidi, type, degree) {
  const intervals = SCALES[type];
  if (!intervals) {
    throw new RangeError(`unknown scale ${type}`);
  }
  const octave = Math.floor(degree / intervals.length);
  const index = ((degree % intervals.length) + intervals.length) % intervals.length;
  return rootMidi + octave * 12 + intervals[index];
}

// Tempo map with linear ritardando / accelerando segments, integrated
// analytically so beat -> seconds stays exact across tempo changes.
export class TempoMap {
  constructor(points = [{ beat: 0, bpm: 96 }]) {
    this.points = points
      .map((point) => ({ beat: point.beat, bpm: clamp(point.bpm, 20, 320) }))
      .sort((a, b) => a.beat - b.beat);
    if (this.points.length === 0 || this.points[0].beat > 0) {
      this.points.unshift({ beat: 0, bpm: this.points[0]?.bpm ?? 96 });
    }
  }

  bpmAtBeat(beat) {
    let current = this.points[0];
    for (let i = 1; i < this.points.length; i++) {
      const next = this.points[i];
      if (beat < next.beat) {
        const t = (beat - current.beat) / Math.max(1e-9, next.beat - current.beat);
        return lerp(current.bpm, next.bpm, clamp01(t));
      }
      current = next;
    }
    return current.bpm;
  }

  secondsAtBeat(beat) {
    let seconds = 0;
    let prev = this.points[0];
    for (let i = 1; i <= this.points.length; i++) {
      const next = this.points[i];
      const segmentEnd = next ? Math.min(next.beat, beat) : beat;
      if (segmentEnd > prev.beat) {
        const startBpm = prev.bpm;
        const endBpm = next
          ? lerp(prev.bpm, next.bpm, (segmentEnd - prev.beat) / (next.beat - prev.beat))
          : prev.bpm;
        const beats = segmentEnd - prev.beat;
        if (Math.abs(endBpm - startBpm) < 1e-9) {
          seconds += beats * 60 / startBpm;
        } else {
          const k = (endBpm - startBpm) / beats;
          seconds += (60 / k) * Math.log(endBpm / startBpm);
        }
      }
      if (!next || beat <= next.beat) {
        break;
      }
      prev = next;
    }
    return seconds;
  }

  durationSeconds(startBeat, durationBeats) {
    return this.secondsAtBeat(startBeat + durationBeats)
      - this.secondsAtBeat(startBeat);
  }
}

export function expandOrnament(note) {
  const kind = note.ornament;
  if (!kind) {
    return [note];
  }
  const upper = note.midi + (note.ornamentStep ?? 2);
  const lower = note.midi - (note.ornamentStep ?? 1);
  const beat = note.beat;
  const dur = note.durationBeats;
  const make = (midi, offset, length, velScale = 0.92) => ({
    ...note,
    midi,
    beat: beat + offset,
    durationBeats: length,
    velocity: clamp(Math.round(note.velocity * velScale), 1, 127),
    ornament: null,
  });
  if (kind === 'grace') {
    return [
      make(lower, -Math.min(0.12, dur * 0.2), Math.min(0.12, dur * 0.2), 0.8),
      make(note.midi, 0, dur, 1),
    ];
  }
  if (kind === 'mordent') {
    const step = dur / 4;
    return [
      make(note.midi, 0, step),
      make(lower, step, step),
      make(note.midi, step * 2, dur - step * 2, 1),
    ];
  }
  if (kind === 'invertedMordent') {
    const step = dur / 4;
    return [
      make(note.midi, 0, step),
      make(upper, step, step),
      make(note.midi, step * 2, dur - step * 2, 1),
    ];
  }
  if (kind === 'turn') {
    const step = dur / 4;
    return [
      make(upper, 0, step),
      make(note.midi, step, step),
      make(lower, step * 2, step),
      make(note.midi, step * 3, step, 1),
    ];
  }
  if (kind === 'trill') {
    const count = Math.max(4, Math.round(dur * 8));
    const step = dur / count;
    const out = [];
    for (let i = 0; i < count; i++) {
      out.push(make(i % 2 === 0 ? note.midi : upper, i * step, step, i === 0 ? 1 : 0.9));
    }
    return out;
  }
  throw new RangeError(`unknown ornament ${kind}`);
}

export function arpeggiate(notes, options = {}) {
  const pattern = options.pattern ?? 'up';
  const stepBeats = options.stepBeats ?? 0.25;
  const startBeat = options.startBeat ?? 0;
  const velocity = options.velocity ?? 78;
  const repeats = options.repeats ?? 1;
  let order = notes.slice().sort((a, b) => a - b);
  if (pattern === 'down') {
    order = order.reverse();
  } else if (pattern === 'upDown') {
    order = order.concat(order.slice(1, -1).reverse());
  } else if (pattern === 'downUp') {
    const down = order.slice().reverse();
    order = down.concat(down.slice(1, -1).reverse());
  } else if (pattern === 'alberti') {
    if (order.length >= 3) {
      order = [order[0], order[order.length - 1], order[1], order[order.length - 1]];
    }
  } else if (pattern === 'random') {
    const rng = mulberry32(options.seed ?? 9);
    order = order.slice();
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
  } else if (pattern !== 'up') {
    throw new RangeError(`unknown arpeggio pattern ${pattern}`);
  }
  const accents = accentPattern(order.length * repeats, options.accent ?? 'downbeat');
  const out = [];
  let index = 0;
  for (let repeat = 0; repeat < repeats; repeat++) {
    for (const midi of order) {
      out.push({
        midi,
        beat: startBeat + index * stepBeats,
        durationBeats: stepBeats * (options.legato ?? 1.6),
        velocity: clamp(velocity + accents[index], 1, 127),
      });
      index++;
    }
  }
  return out;
}

function normaliseNote(raw, trackVelocity) {
  let midi;
  if (raw.midi !== undefined) {
    midi = raw.midi;
  } else if (raw.note !== undefined) {
    midi = typeof raw.note === 'number' ? raw.note : parseNoteName(raw.note);
  } else if (raw.name !== undefined) {
    midi = parseNoteName(raw.name);
  } else {
    throw new TypeError('note needs midi, note or name');
  }
  const durationBeats = raw.durationBeats
    ?? (raw.duration !== undefined ? parseDuration(raw.duration) : 1);
  let velocity = raw.velocity ?? trackVelocity ?? 80;
  if (raw.dynamic) {
    velocity = dynamicToVelocity(raw.dynamic);
  }
  return {
    midi: clamp(Math.round(midi), 21, 108),
    beat: raw.beat ?? 0,
    durationBeats,
    velocity: clamp(Math.round(velocity), 1, 127),
    articulation: raw.articulation ?? 'normal',
    ornament: raw.ornament ?? null,
    ornamentStep: raw.ornamentStep,
    tie: raw.tie ?? false,
  };
}

export function compileScore(score, options = {}) {
  const tempoMap = new TempoMap(
    score.tempoMap ?? [{ beat: 0, bpm: score.tempo ?? 96 }],
  );
  const swing = clamp01(score.swing ?? options.swing ?? 0);
  const humanize = options.humanize ?? score.humanize ?? 0;
  const rng = mulberry32(options.seed ?? score.seed ?? 2026);
  const events = [];
  const tracks = score.tracks ?? [{ notes: score.notes ?? [] }];
  tracks.forEach((track, trackIndex) => {
    const trackVelocity = track.velocity
      ?? (track.dynamic ? dynamicToVelocity(track.dynamic) : undefined);
    let cursorBeat = track.startBeat ?? 0;
    const rawNotes = [];
    for (const raw of track.notes ?? []) {
      if (raw.chord) {
        const root = typeof raw.chord.root === 'number'
          ? raw.chord.root
          : parseNoteName(raw.chord.root);
        const chordNotes = buildChord(
          root,
          raw.chord.type ?? 'major',
          raw.chord.inversion ?? 0,
          raw.chord.octaveDoubling ?? false,
        );
        const spread = chordVelocitySpread(
          chordNotes,
          raw.velocity ?? trackVelocity ?? 80,
          raw.voicing ?? 'melodyTop',
        );
        const beat = raw.beat ?? cursorBeat;
        for (const entry of spread) {
          rawNotes.push({
            midi: entry.midi,
            beat,
            durationBeats: raw.durationBeats
              ?? (raw.duration ? parseDuration(raw.duration) : 1),
            velocity: entry.velocity,
            articulation: raw.articulation,
          });
        }
        if (raw.beat === undefined) {
          cursorBeat = beat + (raw.durationBeats ?? 1);
        }
        continue;
      }
      if (raw.rest) {
        const restBeats = raw.durationBeats
          ?? (raw.duration ? parseDuration(raw.duration) : 1);
        if (raw.beat === undefined) {
          cursorBeat += restBeats;
        }
        continue;
      }
      const note = normaliseNote(
        { ...raw, beat: raw.beat ?? cursorBeat },
        trackVelocity,
      );
      rawNotes.push(note);
      if (raw.beat === undefined) {
        cursorBeat = note.beat + note.durationBeats;
      }
    }
    const expanded = [];
    for (const note of rawNotes) {
      expanded.push(...expandOrnament(note));
    }
    expanded.sort((a, b) => a.beat - b.beat || a.midi - b.midi);
    for (const note of expanded) {
      let beat = note.beat;
      const eighthIndex = Math.round(beat / 0.5);
      if (swing > 0 && Math.abs(beat - eighthIndex * 0.5) < 1e-6
        && eighthIndex % 2 === 1) {
        beat += swing * 0.5 * (2 / 3 - 0.5) * 2;
      }
      let time = tempoMap.secondsAtBeat(beat);
      let duration = tempoMap.durationSeconds(beat, note.durationBeats);
      if (note.articulation === 'staccato') {
        duration *= 0.42;
      } else if (note.articulation === 'tenuto') {
        duration *= 1.02;
      } else if (note.articulation === 'legato') {
        duration *= 1.12;
      } else if (note.articulation === 'accent') {
        note.velocity = clamp(note.velocity + 16, 1, 127);
      }
      let velocity = note.velocity;
      if (humanize > 0) {
        time += (rng() * 2 - 1) * 0.012 * humanize;
        velocity = clamp(
          Math.round(velocity + (rng() * 2 - 1) * 9 * humanize),
          1,
          127,
        );
      }
      events.push({
        type: 'note',
        midi: note.midi,
        name: noteName(note.midi),
        beat,
        time: Math.max(0, time),
        duration: Math.max(0.03, duration),
        velocity,
        track: trackIndex,
        articulation: note.articulation,
      });
    }
  });
  for (const pedal of score.pedals ?? []) {
    events.push({
      type: 'pedal',
      pedal: pedal.pedal ?? 'sustain',
      value: pedal.value ?? 1,
      beat: pedal.beat ?? 0,
      time: tempoMap.secondsAtBeat(pedal.beat ?? 0),
    });
  }
  for (const hairpin of score.hairpins ?? []) {
    const fromVel = dynamicToVelocity(hairpin.from);
    const toVel = dynamicToVelocity(hairpin.to);
    for (const event of events) {
      if (event.type === 'note'
        && event.beat >= hairpin.startBeat
        && event.beat <= hairpin.endBeat) {
        const t = (event.beat - hairpin.startBeat)
          / Math.max(1e-9, hairpin.endBeat - hairpin.startBeat);
        event.velocity = clamp(Math.round(lerp(fromVel, toVel, t)), 1, 127);
      }
    }
  }
  events.sort((a, b) => a.time - b.time || (a.type < b.type ? -1 : 1));
  const lastEnd = events.reduce(
    (max, event) => Math.max(max, event.time + (event.duration ?? 0)),
    0,
  );
  return {
    events,
    tempoMap,
    durationSeconds: lastEnd,
    noteCount: events.filter((event) => event.type === 'note').length,
  };
}

// Compact text DSL: "C4:q E4:8. [C4,E4,G4]:h r:q @mf ped:down G4:h~"
// Tokens: note:duration, [C4,E4,G4]:duration, r:duration rest, @dynamic,
// @tempo=120, ped:down|up|half, trailing ~ ties into the next same note.
export function parseScoreText(text, options = {}) {
  const tokens = String(text).trim().split(/\s+/).filter(Boolean);
  const notes = [];
  const pedals = [];
  let beat = 0;
  let velocity = options.velocity ?? 80;
  let tempo = options.tempo ?? 96;
  let pendingTie = null;
  for (const token of tokens) {
    if (token === '|') {
      continue;
    }
    if (token.startsWith('@tempo=')) {
      tempo = Number.parseFloat(token.slice(7));
      continue;
    }
    if (token.startsWith('@')) {
      velocity = dynamicToVelocity(token.slice(1));
      continue;
    }
    if (token.startsWith('ped:')) {
      const kind = token.slice(4);
      const value = kind === 'down' ? 1 : kind === 'half' ? 0.55 : 0;
      pedals.push({ beat, pedal: 'sustain', value });
      continue;
    }
    const tie = token.endsWith('~');
    const clean = tie ? token.slice(0, -1) : token;
    const colon = clean.lastIndexOf(':');
    if (colon < 0) {
      throw new RangeError(`bad score token ${token}`);
    }
    const head = clean.slice(0, colon);
    const durationBeats = parseDuration(clean.slice(colon + 1));
    if (head === 'r' || head === 'rest') {
      beat += durationBeats;
      continue;
    }
    let midis;
    if (head.startsWith('[') && head.endsWith(']')) {
      midis = head.slice(1, -1).split(',').map((name) => parseNoteName(name));
    } else {
      midis = [parseNoteName(head)];
    }
    for (const midi of midis) {
      if (pendingTie && pendingTie.midi === midi) {
        pendingTie.durationBeats += durationBeats;
        pendingTie = null;
        continue;
      }
      const note = {
        midi,
        beat,
        durationBeats,
        velocity,
      };
      notes.push(note);
      if (tie) {
        pendingTie = note;
      }
    }
    beat += durationBeats;
  }
  return {
    tempo,
    tracks: [{ notes }],
    pedals,
    totalBeats: beat,
  };
}

export function quantizeEvents(events, gridBeats = 0.25, strength = 1) {
  return events.map((event) => {
    if (event.beat === undefined) {
      return { ...event };
    }
    const snapped = Math.round(event.beat / gridBeats) * gridBeats;
    return {
      ...event,
      beat: lerp(event.beat, snapped, clamp01(strength)),
    };
  });
}

export function transposeScore(score, semitones) {
  const copy = JSON.parse(JSON.stringify(score));
  for (const track of copy.tracks ?? []) {
    for (const note of track.notes ?? []) {
      if (note.midi !== undefined) {
        note.midi = clamp(note.midi + semitones, 21, 108);
      }
    }
  }
  return copy;
}

export function scoreStatistics(compiled) {
  const notes = compiled.events.filter((event) => event.type === 'note');
  if (notes.length === 0) {
    return { noteCount: 0, durationSeconds: 0, pitchRange: null, meanVelocity: 0 };
  }
  const midis = notes.map((note) => note.midi);
  const velocities = notes.map((note) => note.velocity);
  return {
    noteCount: notes.length,
    durationSeconds: compiled.durationSeconds,
    pitchRange: [Math.min(...midis), Math.max(...midis)],
    meanVelocity: velocities.reduce((a, b) => a + b, 0) / velocities.length,
    notesPerSecond: notes.length / Math.max(0.001, compiled.durationSeconds),
    pedalEvents: compiled.events.filter((event) => event.type === 'pedal').length,
  };
}
