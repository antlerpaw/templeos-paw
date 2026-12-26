import { getInstrument, rangeWarning, soundingMidi } from "./instruments.mjs";
import {
  clamp,
  dynamicVelocity,
  hairpinGain,
  midiToName,
  noteValueBeats,
} from "./theory.mjs";
export class TempoMap {
  constructor(defaultBpm = 120) {
    this.points = [{ beat: 0, bpm: defaultBpm }];
  }
  setTempo(beat, bpm) {
    if (!(bpm > 0)) throw new RangeError("bpm must be positive");
    const existing = this.points.find((point) => point.beat === beat);
    if (existing) existing.bpm = bpm;
    else this.points.push({ beat, bpm });
    this.points.sort((a, b) => a.beat - b.beat);
    return this;
  }
  bpmAt(beat) {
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
      const end = i + 1 < this.points.length ? this.points[i + 1].beat : beat;
      if (beat <= start) break;
      const segmentEnd = Math.min(beat, end);
      if (segmentEnd > start) seconds += ((segmentEnd - start) * 60) / this.points[i].bpm;
      if (beat <= end) break;
    }
    return seconds;
  }
  secondsToBeat(seconds) {
    let remaining = seconds;
    for (let i = 0; i < this.points.length; i++) {
      const start = this.points[i].beat;
      const nextBeat = i + 1 < this.points.length ? this.points[i + 1].beat : Infinity;
      const segmentBeats = nextBeat - start;
      const segmentSeconds = (segmentBeats * 60) / this.points[i].bpm;
      if (remaining <= segmentSeconds) return start + (remaining * this.points[i].bpm) / 60;
      remaining -= segmentSeconds;
    }
    const last = this.points[this.points.length - 1];
    return last.beat + (remaining * last.bpm) / 60;
  }
  durationSeconds(fromBeat, toBeat) {
    return this.beatToSeconds(toBeat) - this.beatToSeconds(fromBeat);
  }
}
export class Part {
  constructor(instrumentId, options = {}) {
    this.instrumentId = instrumentId;
    this.def = getInstrument(instrumentId);
    this.label = options.label ?? this.def.staffLabel;
    this.players = options.players ?? 1;
    this.channel = options.channel ?? 0;
    this.notes = [];
    this.dynamics = [];
    this.hairpins = [];
    this.muteChanges = [];
    this.divisi = options.divisi ?? "split";
  }
  addNote(note) {
    const entry = {
      written: note.written,
      midi: note.midi,
      beat: note.beat ?? 0,
      beats: note.beats ?? (note.value ? noteValueBeats(note.value, note.dots ?? 0) : 1),
      velocity: note.velocity,
      dynamic: note.dynamic,
      articulation: note.articulation ?? "normal",
      mute: note.mute,
      growl: note.growl ?? 0,
      flutter: note.flutter ?? 0,
      bend: note.bend,
      tieFromPrev: note.tieFromPrev ?? false,
      glissFromPrev: note.glissFromPrev ?? false,
      vibratoDepthCents: note.vibratoDepthCents,
    };
    if (entry.written === undefined && entry.midi === undefined) {
      throw new TypeError("note needs written or midi");
    }
    this.notes.push(entry);
    this.notes.sort((a, b) => a.beat - b.beat);
    return entry;
  }
  addNotes(notes) {
    for (const note of notes) this.addNote(note);
    return this;
  }
  addChord(writtenNotes, beat, beats, options = {}) {
    for (const written of writtenNotes) {
      this.addNote({ ...options, written, beat, beats });
    }
    return this;
  }
  addMelody(writtenNotes, options = {}) {
    let beat = options.startBeat ?? 0;
    const beatsEach = options.beatsEach ?? 1;
    for (const item of writtenNotes) {
      if (item === null) {
        beat += beatsEach;
        continue;
      }
      const written = typeof item === "number" ? item : item.written;
      const beats = typeof item === "number" ? beatsEach : item.beats ?? beatsEach;
      this.addNote({
        written,
        beat,
        beats,
        articulation: typeof item === "object" ? item.articulation : options.articulation,
        dynamic: options.dynamic,
        velocity: options.velocity,
        mute: options.mute,
      });
      beat += beats;
    }
    return this;
  }
  setDynamic(beat, mark) {
    this.dynamics.push({ beat, mark });
    this.dynamics.sort((a, b) => a.beat - b.beat);
    return this;
  }
  addHairpin(fromBeat, toBeat, fromMark, toMark) {
    this.hairpins.push({ fromBeat, toBeat, fromMark, toMark });
    return this;
  }
  setMute(beat, mute) {
    this.muteChanges.push({ beat, mute });
    this.muteChanges.sort((a, b) => a.beat - b.beat);
    return this;
  }
  dynamicAt(beat) {
    let mark = "mf";
    for (const entry of this.dynamics) {
      if (entry.beat <= beat) mark = entry.mark;
      else break;
    }
    return mark;
  }
  muteAt(beat) {
    let mute = "none";
    for (const entry of this.muteChanges) {
      if (entry.beat <= beat) mute = entry.mute;
      else break;
    }
    return mute;
  }
  velocityAt(beat, explicitVelocity, explicitDynamic) {
    if (explicitVelocity !== undefined) return explicitVelocity;
    if (explicitDynamic) return dynamicVelocity(explicitDynamic);
    for (const hairpin of this.hairpins) {
      if (beat >= hairpin.fromBeat && beat <= hairpin.toBeat) {
        const t = (beat - hairpin.fromBeat) / Math.max(hairpin.toBeat - hairpin.fromBeat, 0.001);
        const gain = hairpinGain(hairpin.fromMark, hairpin.toMark, t);
        return clamp(Math.round(Math.pow(clamp(gain, 0, 1), 1 / 1.6) * 127), 1, 127);
      }
    }
    return dynamicVelocity(this.dynamicAt(beat));
  }
  soundingOf(note) {
    if (note.midi !== undefined) return note.midi;
    return soundingMidi(this.instrumentId, note.written);
  }
  endBeat() {
    return this.notes.reduce((max, note) => Math.max(max, note.beat + note.beats), 0);
  }
}
export class Score {
  constructor(options = {}) {
    this.title = options.title ?? "Untitled Fanfare";
    this.composer = options.composer ?? "Osaka";
    this.tempoMap = new TempoMap(options.bpm ?? 120);
    this.timeSignature = options.timeSignature ?? [4, 4];
    this.keySignature = options.keySignature ?? "Bb";
    this.parts = [];
    this.rehearsalMarks = [];
    this.repeats = [];
    this.measures = options.measures ?? null;
  }
  addPart(instrumentId, options = {}) {
    const part = new Part(instrumentId, {
      ...options,
      channel: options.channel ?? this.parts.length,
    });
    this.parts.push(part);
    return part;
  }
  partByLabel(label) {
    return this.parts.find((part) => part.label === label) || null;
  }
  setTempo(beat, bpm) {
    this.tempoMap.setTempo(beat, bpm);
    return this;
  }
  addRehearsalMark(beat, label) {
    this.rehearsalMarks.push({ beat, label });
    this.rehearsalMarks.sort((a, b) => a.beat - b.beat);
    return this;
  }
  addRepeat(fromBeat, toBeat, times = 2) {
    this.repeats.push({ fromBeat, toBeat, times });
    return this;
  }
  beatsPerMeasure() {
    return (this.timeSignature[0] * 4) / this.timeSignature[1];
  }
  measureOfBeat(beat) {
    return Math.floor(beat / this.beatsPerMeasure()) + 1;
  }
  beatInMeasure(beat) {
    return beat % this.beatsPerMeasure();
  }
  endBeat() {
    return this.parts.reduce((max, part) => Math.max(max, part.endBeat()), 0);
  }
  durationSeconds() {
    return this.tempoMap.beatToSeconds(this.endBeat());
  }
  expandRepeats(events) {
    if (!this.repeats.length) return events;
    const out = [...events];
    for (const repeat of this.repeats) {
      const segment = events.filter(
        (event) => event.beat >= repeat.fromBeat && event.beat < repeat.toBeat,
      );
      const segmentBeats = repeat.toBeat - repeat.fromBeat;
      for (let pass = 1; pass < repeat.times; pass++) {
        for (const event of segment) {
          const beat = event.beat + segmentBeats * pass;
          out.push({
            ...event,
            beat,
            start: this.tempoMap.beatToSeconds(beat),
            repeatPass: pass,
          });
        }
      }
    }
    return out.sort((a, b) => a.start - b.start);
  }
  compile(options = {}) {
    const events = [];
    for (const part of this.parts) {
      let previousSounding = null;
      const sorted = [...part.notes].sort((a, b) => a.beat - b.beat);
      for (const note of sorted) {
        const sounding = part.soundingOf(note);
        const start = this.tempoMap.beatToSeconds(note.beat);
        const end = this.tempoMap.beatToSeconds(note.beat + note.beats);
        const event = {
          partLabel: part.label,
          instrumentId: part.instrumentId,
          channel: part.channel,
          players: part.players,
          divisi: part.divisi,
          midi: sounding,
          written: note.written ?? sounding - part.def.transposition,
          name: midiToName(sounding),
          beat: note.beat,
          beats: note.beats,
          start,
          duration: Math.max(0.03, end - start),
          velocity: part.velocityAt(note.beat, note.velocity, note.dynamic),
          articulation: note.articulation,
          mute: note.mute ?? part.muteAt(note.beat),
          growl: note.growl,
          flutter: note.flutter,
          bend: note.bend,
          vibratoDepthCents: note.vibratoDepthCents,
          measure: this.measureOfBeat(note.beat),
        };
        if (note.glissFromPrev && previousSounding !== null) {
          event.fromMidi = previousSounding;
          event.glissandoSec = Math.min(0.4, event.duration * 0.8);
        }
        if (note.tieFromPrev && events.length) {
          const prevEvent = [...events].reverse().find(
            (candidate) => candidate.partLabel === part.label && candidate.midi === sounding,
          );
          if (prevEvent) {
            prevEvent.duration += event.duration;
            prevEvent.beats += event.beats;
            prevEvent.tied = true;
            continue;
          }
        }
        events.push(event);
        previousSounding = sounding;
      }
    }
    const expanded = options.expandRepeats === false ? events : this.expandRepeats(events);
    return expanded.sort((a, b) => a.start - b.start || b.midi - a.midi);
  }
  eventsByPart(options = {}) {
    const grouped = new Map();
    for (const part of this.parts) grouped.set(part.label, []);
    for (const event of this.compile(options)) {
      if (!grouped.has(event.partLabel)) grouped.set(event.partLabel, []);
      grouped.get(event.partLabel).push(event);
    }
    return grouped;
  }
  validate() {
    const warnings = [];
    const errors = [];
    for (const part of this.parts) {
      const sorted = [...part.notes].sort((a, b) => a.beat - b.beat);
      const byBeat = new Map();
      for (const note of sorted) {
        const sounding = part.soundingOf(note);
        const warning = rangeWarning(part.instrumentId, sounding);
        if (warning) warnings.push({ part: part.label, beat: note.beat, message: warning });
        if (note.beats <= 0) errors.push({ part: part.label, beat: note.beat, message: "non-positive duration" });
        const key = Math.round(note.beat * 1000);
        if (!byBeat.has(key)) byBeat.set(key, []);
        byBeat.get(key).push(sounding);
      }
      for (const [key, pitches] of byBeat) {
        const unique = new Set(pitches);
        if (unique.size !== pitches.length) {
          warnings.push({ part: part.label, beat: key / 1000, message: "duplicate pitch in chord" });
        }
        if (pitches.length > Math.max(part.players, 1) && part.players === 1) {
          warnings.push({
            part: part.label,
            beat: key / 1000,
            message: "chord of " + pitches.length + " notes for single player",
          });
        }
      }
      for (let i = 1; i < sorted.length; i++) {
        const prev = sorted[i - 1];
        const current = sorted[i];
        const sameBeatChord = Math.abs(prev.beat - current.beat) < 0.001;
        if (!sameBeatChord && current.beat < prev.beat + prev.beats - 0.001) {
          const overlapNotes = sorted.filter(
            (note) => note.beat <= current.beat && note.beat + note.beats > current.beat,
          );
          if (overlapNotes.length > Math.max(part.players, 2)) {
            warnings.push({ part: part.label, beat: current.beat, message: "overlapping notes beyond divisi" });
            break;
          }
        }
      }
    }
    return { valid: errors.length === 0, warnings, errors };
  }
  summary() {
    const events = this.compile();
    return {
      title: this.title,
      composer: this.composer,
      parts: this.parts.map((part) => ({
        label: part.label,
        instrument: part.def.name,
        players: part.players,
        notes: part.notes.length,
      })),
      totalNotes: events.length,
      endBeat: this.endBeat(),
      measures: Math.ceil(this.endBeat() / this.beatsPerMeasure()),
      durationSeconds: this.durationSeconds(),
      timeSignature: this.timeSignature,
      keySignature: this.keySignature,
      rehearsalMarks: this.rehearsalMarks,
    };
  }
  toJSON() {
    return {
      title: this.title,
      composer: this.composer,
      timeSignature: this.timeSignature,
      keySignature: this.keySignature,
      tempo: this.tempoMap.points,
      parts: this.parts.map((part) => ({
        instrumentId: part.instrumentId,
        label: part.label,
        players: part.players,
        channel: part.channel,
        divisi: part.divisi,
        notes: part.notes,
        dynamics: part.dynamics,
        hairpins: part.hairpins,
        muteChanges: part.muteChanges,
      })),
      rehearsalMarks: this.rehearsalMarks,
      repeats: this.repeats,
    };
  }
  static fromJSON(data) {
    const score = new Score({
      title: data.title,
      composer: data.composer,
      timeSignature: data.timeSignature,
      keySignature: data.keySignature,
    });
    score.tempoMap.points = data.tempo?.length ? data.tempo : [{ beat: 0, bpm: 120 }];
    for (const partData of data.parts || []) {
      const part = score.addPart(partData.instrumentId, partData);
      part.notes = partData.notes || [];
      part.dynamics = partData.dynamics || [];
      part.hairpins = partData.hairpins || [];
      part.muteChanges = partData.muteChanges || [];
    }
    score.rehearsalMarks = data.rehearsalMarks || [];
    score.repeats = data.repeats || [];
    return score;
  }
}
export function createScore(options) {
  return new Score(options);
}
export function createFanfare(options = {}) {
  const score = new Score({
    title: options.title ?? "Sata Andagi Fanfare",
    bpm: options.bpm ?? 112,
    timeSignature: [4, 4],
    keySignature: "Bb",
  });
  const horns = score.addPart("horn", { label: "Horns", players: 4 });
  const trumpets = score.addPart("trumpet", { label: "Trumpets", players: 4 });
  const trombones = score.addPart("trombone", { label: "Trombones", players: 3 });
  const tubas = score.addPart("tuba", { label: "Tubas", players: 2 });
  horns.setDynamic(0, "mf");
  trumpets.setDynamic(0, "f");
  trombones.setDynamic(0, "mf");
  tubas.setDynamic(0, "mf");
  const hornLine = [65, 69, 72, 69, 65, 69, 74, 72];
  horns.addMelody(hornLine.map((written) => ({ written, beats: 1 })), { articulation: "tenuto" });
  const trumpetLine = [70, 70, 74, 77, 74, 70, 69, 70];
  trumpetLine.forEach((written, i) => {
    trumpets.addNote({
      written,
      beat: i,
      beats: i === trumpetLine.length - 1 ? 2 : 1,
      articulation: i % 2 === 0 ? "accent" : "normal",
    });
    trumpets.addNote({ written: written - 7, beat: i, beats: 1, articulation: "normal" });
  });
  const tromboneRoots = [58, 58, 63, 58, 53, 58, 55, 58];
  tromboneRoots.forEach((midi, i) => {
    trombones.addNote({ midi, beat: i, beats: 1, articulation: "marcato" });
    trombones.addNote({ midi: midi + 7, beat: i, beats: 1, articulation: "normal" });
  });
  const tubaRoots = [46, 46, 51, 46, 41, 46, 43, 46];
  tubaRoots.forEach((midi, i) => {
    tubas.addNote({ midi, beat: i, beats: i % 2 === 0 ? 2 : 1, articulation: "tenuto" });
  });
  score.addRehearsalMark(0, "A");
  score.addRehearsalMark(4, "B");
  trumpets.addHairpin(4, 8, "f", "ff");
  return score;
}
export function transposeScore(score, semitones) {
  const data = score.toJSON();
  for (const part of data.parts) {
    for (const note of part.notes) {
      if (note.written !== undefined) note.written += semitones;
      if (note.midi !== undefined) note.midi += semitones;
    }
  }
  return Score.fromJSON(data);
}
export function quantizeScore(score, grid = 0.25) {
  const data = score.toJSON();
  for (const part of data.parts) {
    for (const note of part.notes) {
      note.beat = Math.round(note.beat / grid) * grid;
      note.beats = Math.max(grid, Math.round(note.beats / grid) * grid);
    }
  }
  return Score.fromJSON(data);
}
