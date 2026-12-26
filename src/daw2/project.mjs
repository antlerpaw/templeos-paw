import { DEFAULT_PPQ, clamp, clampInt, deepClone, nextId, sortNotes } from "./util.mjs";
import { PianoRoll } from "./pianoroll.mjs";
import { TempoMap, TimeSignatureMap } from "./tempo.mjs";
import { AutomationSet } from "./automation.mjs";
import { Mixer } from "./mixer.mjs";
import { SongArrangement } from "./sequencer.mjs";
import { CommandStack, snapshotCommand } from "./history.mjs";
export const PROJECT_VERSION = 2;
export class Clip {
  constructor({ id = null, name = "clip", startTick = 0, lengthTicks = null, notes = [], ppq = DEFAULT_PPQ, muted = false, color = null, loop = false } = {}) {
    this.id = id ?? nextId("clip");
    this.name = name;
    this.startTick = Math.max(0, Math.round(startTick));
    this.roll = new PianoRoll({ ppq, notes });
    this.lengthTicks = lengthTicks ?? Math.max(ppq * 4, this.roll.durationTicks());
    this.muted = muted;
    this.color = color;
    this.loop = loop;
  }
  get endTick() {
    return this.startTick + this.lengthTicks;
  }
  get notes() {
    return this.roll.notes;
  }
  absoluteNotes() {
    return this.roll.notes.map((note) => ({ ...note, start: note.start + this.startTick, clipId: this.id }));
  }
  addNote(note) {
    const added = this.roll.addNote(note);
    if (added.start + added.duration > this.lengthTicks && !this.loop) {
      this.lengthTicks = added.start + added.duration;
    }
    return added;
  }
  moveTo(tick) {
    this.startTick = Math.max(0, Math.round(tick));
    return this;
  }
  resize(lengthTicks) {
    this.lengthTicks = Math.max(1, Math.round(lengthTicks));
    return this;
  }
  splitAt(tick) {
    const relative = tick - this.startTick;
    if (relative <= 0 || relative >= this.lengthTicks) {
      throw new RangeError(`splitAt: tick ${tick} outside clip ${this.startTick}..${this.endTick}`);
    }
    const leftNotes = [];
    const rightNotes = [];
    for (const note of this.roll.notes) {
      if (note.start + note.duration <= relative) leftNotes.push(note);
      else if (note.start >= relative) rightNotes.push({ ...note, start: note.start - relative });
      else {
        leftNotes.push({ ...note, duration: relative - note.start });
        rightNotes.push({ ...note, id: undefined, start: 0, duration: note.start + note.duration - relative });
      }
    }
    const right = new Clip({
      name: `${this.name} (2)`, startTick: tick,
      lengthTicks: this.lengthTicks - relative, notes: rightNotes,
      ppq: this.roll.ppq, color: this.color,
    });
    this.roll = new PianoRoll({ ppq: this.roll.ppq, notes: leftNotes });
    this.lengthTicks = relative;
    return right;
  }
  duplicate({ deltaTick = null } = {}) {
    return new Clip({
      name: `${this.name} copy`,
      startTick: this.startTick + (deltaTick ?? this.lengthTicks),
      lengthTicks: this.lengthTicks,
      notes: deepClone(this.roll.notes).map((note) => ({ ...note, id: undefined })),
      ppq: this.roll.ppq,
      color: this.color,
      muted: this.muted,
    });
  }
  transpose(semitones) {
    return this.roll.transpose(semitones);
  }
  quantize(options) {
    return this.roll.quantize(options);
  }
  toJSON() {
    return {
      id: this.id, name: this.name, startTick: this.startTick,
      lengthTicks: this.lengthTicks, muted: this.muted, color: this.color,
      loop: this.loop, notes: this.roll.notes,
    };
  }
  static fromJSON(data, ppq = DEFAULT_PPQ) {
    return new Clip({ ...data, ppq });
  }
}
export class Track {
  constructor({ id = null, name = "track", kind = "midi", channel = 0, program = 0, color = null, clips = [], ppq = DEFAULT_PPQ } = {}) {
    if (!["midi", "drums", "audio", "bus"].includes(kind)) throw new RangeError(`Track: unknown kind "${kind}"`);
    this.id = id ?? nextId("track");
    this.name = name;
    this.kind = kind;
    this.channel = clampInt(channel, 0, 15);
    this.program = clampInt(program, 0, 127);
    this.color = color;
    this.ppq = ppq;
    this.clips = clips.map((clip) => (clip instanceof Clip ? clip : Clip.fromJSON(clip, ppq)));
    this.automation = new AutomationSet();
    this.waveform = kind === "drums" ? "noise" : "sawtooth";
    this.instrument = { waveform: this.waveform, attack: 0.005, decay: 0.12, sustain: 0.7, release: 0.18, cutoff: 3800 };
  }
  addClip(clip) {
    const instance = clip instanceof Clip ? clip : new Clip({ ...clip, ppq: this.ppq });
    this.clips.push(instance);
    this.clips.sort((a, b) => a.startTick - b.startTick);
    return instance;
  }
  removeClip(clipId) {
    const before = this.clips.length;
    this.clips = this.clips.filter((clip) => clip.id !== clipId);
    return this.clips.length !== before;
  }
  getClip(clipId) {
    return this.clips.find((clip) => clip.id === clipId) ?? null;
  }
  clipAt(tick) {
    return this.clips.find((clip) => clip.startTick <= tick && tick < clip.endTick) ?? null;
  }
  allNotes({ includeMuted = false } = {}) {
    const notes = [];
    for (const clip of this.clips) {
      if (clip.muted && !includeMuted) continue;
      for (const note of clip.absoluteNotes()) {
        notes.push({ ...note, channel: note.channel ?? this.channel, trackId: this.id });
      }
    }
    return sortNotes(notes);
  }
  durationTicks() {
    return this.clips.reduce((max, clip) => Math.max(max, clip.endTick), 0);
  }
  consolidate() {
    const notes = this.allNotes({ includeMuted: true });
    const clip = new Clip({
      name: `${this.name} consolidated`, startTick: 0,
      lengthTicks: Math.max(this.ppq * 4, this.durationTicks()),
      notes: notes.map((note) => ({ ...note, clipId: undefined, trackId: undefined })),
      ppq: this.ppq,
    });
    this.clips = [clip];
    return clip;
  }
  toJSON() {
    return {
      id: this.id, name: this.name, kind: this.kind, channel: this.channel,
      program: this.program, color: this.color, instrument: { ...this.instrument },
      clips: this.clips.map((clip) => clip.toJSON()),
      automation: this.automation.toJSON(),
    };
  }
  static fromJSON(data, ppq = DEFAULT_PPQ) {
    const track = new Track({ ...data, ppq, clips: [] });
    track.clips = (data.clips ?? []).map((clipData) => Clip.fromJSON(clipData, ppq));
    if (data.instrument) track.instrument = { ...track.instrument, ...data.instrument };
    if (data.automation) track.automation = AutomationSet.fromJSON(data.automation);
    return track;
  }
}
export class Project {
  constructor({ name = "untitled", ppq = DEFAULT_PPQ, bpm = 120, numerator = 4, denominator = 4 } = {}) {
    this.name = name;
    this.ppq = ppq;
    this.tempoMap = new TempoMap({ ppq, bpm });
    this.signatureMap = new TimeSignatureMap({ ppq, numerator, denominator });
    this.tracks = [];
    this.mixer = new Mixer();
    this.arrangement = new SongArrangement({ ppq });
    this.markers = [];
    this.loopRegion = null;
    this.history = new CommandStack({ limit: 200 });
    this.createdAt = new Date().toISOString();
    this.modifiedAt = this.createdAt;
  }
  addTrack(options = {}) {
    const track = new Track({ ppq: this.ppq, channel: this.tracks.length % 16, ...options });
    this.tracks.push(track);
    const channel = this.mixer.addChannel({ id: track.id, name: track.name });
    channel.color = track.color;
    return track;
  }
  removeTrack(trackId) {
    const before = this.tracks.length;
    this.tracks = this.tracks.filter((track) => track.id !== trackId);
    this.mixer.removeChannel(trackId);
    return this.tracks.length !== before;
  }
  getTrack(trackId) {
    return this.tracks.find((track) => track.id === trackId) ?? null;
  }
  moveTrack(trackId, toIndex) {
    const from = this.tracks.findIndex((track) => track.id === trackId);
    if (from < 0) throw new RangeError(`moveTrack: unknown track ${trackId}`);
    const [track] = this.tracks.splice(from, 1);
    this.tracks.splice(clamp(toIndex, 0, this.tracks.length), 0, track);
    return this.tracks;
  }
  duplicateTrack(trackId) {
    const source = this.getTrack(trackId);
    if (!source) throw new RangeError(`duplicateTrack: unknown track ${trackId}`);
    const data = source.toJSON();
    data.id = undefined;
    data.name = `${source.name} copy`;
    data.clips = data.clips.map((clip) => ({ ...clip, id: undefined }));
    const copy = Track.fromJSON(data, this.ppq);
    this.tracks.push(copy);
    this.mixer.addChannel({ id: copy.id, name: copy.name });
    return copy;
  }
  durationTicks() {
    const trackEnd = this.tracks.reduce((max, track) => Math.max(max, track.durationTicks()), 0);
    return Math.max(trackEnd, this.arrangement.durationTicks());
  }
  durationSeconds() {
    return this.tempoMap.ticksToSeconds(this.durationTicks());
  }
  allNotes() {
    const notes = [];
    for (const track of this.tracks) notes.push(...track.allNotes());
    return sortNotes(notes);
  }
  addMarker(tick, label) {
    const marker = { id: nextId("marker"), tick: Math.round(tick), label };
    this.markers.push(marker);
    this.markers.sort((a, b) => a.tick - b.tick);
    return marker;
  }
  removeMarker(markerId) {
    const before = this.markers.length;
    this.markers = this.markers.filter((marker) => marker.id !== markerId);
    return this.markers.length !== before;
  }
  markerAt(tick, tolerance = 0) {
    return this.markers.find((marker) => Math.abs(marker.tick - tick) <= tolerance) ?? null;
  }
  setLoopRegion(fromTick, toTick) {
    if (toTick <= fromTick) throw new RangeError("setLoopRegion: toTick must exceed fromTick");
    this.loopRegion = { fromTick: Math.round(fromTick), toTick: Math.round(toTick) };
    return this.loopRegion;
  }
  clearLoopRegion() {
    this.loopRegion = null;
  }
  edit(label, mutate) {
    const command = snapshotCommand({
      label,
      getState: () => this.toJSON(),
      setState: (state) => this.#restore(state),
      mutate: () => {
        const result = mutate(this);
        this.modifiedAt = new Date().toISOString();
        return result;
      },
    });
    return this.history.execute(command);
  }
  undo() {
    return this.history.undo();
  }
  redo() {
    return this.history.redo();
  }
  #restore(data) {
    const restored = Project.fromJSON(data);
    this.name = restored.name;
    this.tempoMap = restored.tempoMap;
    this.signatureMap = restored.signatureMap;
    this.tracks = restored.tracks;
    this.mixer = restored.mixer;
    this.arrangement = restored.arrangement;
    this.markers = restored.markers;
    this.loopRegion = restored.loopRegion;
    this.modifiedAt = new Date().toISOString();
  }
  validate() {
    const problems = [];
    const trackIds = new Set();
    for (const track of this.tracks) {
      if (trackIds.has(track.id)) problems.push(`duplicate track id ${track.id}`);
      trackIds.add(track.id);
      for (const clip of track.clips) {
        if (clip.startTick < 0) problems.push(`clip ${clip.id} starts before 0`);
        if (clip.lengthTicks <= 0) problems.push(`clip ${clip.id} has non-positive length`);
        for (const note of clip.notes) {
          if (note.pitch < 0 || note.pitch > 127) problems.push(`note pitch ${note.pitch} out of range in clip ${clip.id}`);
          if (note.start + note.duration > clip.lengthTicks && !clip.loop) {
            problems.push(`note in clip ${clip.id} extends past clip end`);
          }
        }
      }
    }
    if (this.tempoMap.entries.length === 0) problems.push("tempo map is empty");
    return { valid: problems.length === 0, problems };
  }
  statistics() {
    const notes = this.allNotes();
    return {
      name: this.name,
      trackCount: this.tracks.length,
      clipCount: this.tracks.reduce((sum, track) => sum + track.clips.length, 0),
      noteCount: notes.length,
      durationTicks: this.durationTicks(),
      durationSeconds: this.durationSeconds(),
      bars: this.signatureMap.barNumberAt(this.durationTicks()) + (this.durationTicks() > 0 ? 1 : 0),
      bpm: this.tempoMap.bpmAtTick(0),
    };
  }
  toJSON() {
    return {
      version: PROJECT_VERSION,
      name: this.name,
      ppq: this.ppq,
      createdAt: this.createdAt,
      modifiedAt: this.modifiedAt,
      tempoMap: this.tempoMap.toJSON(),
      signatureMap: this.signatureMap.toJSON(),
      tracks: this.tracks.map((track) => track.toJSON()),
      mixer: this.mixer.toJSON(),
      arrangement: this.arrangement.toJSON(),
      markers: this.markers.map((marker) => ({ ...marker })),
      loopRegion: this.loopRegion ? { ...this.loopRegion } : null,
    };
  }
  serialize() {
    return JSON.stringify(this.toJSON());
  }
  static fromJSON(data) {
    const parsed = typeof data === "string" ? JSON.parse(data) : data;
    if (parsed === null || typeof parsed !== "object") throw new TypeError("Project.fromJSON: expected object or JSON string");
    if (parsed.version !== undefined && parsed.version > PROJECT_VERSION) {
      throw new RangeError(`Project.fromJSON: version ${parsed.version} newer than supported ${PROJECT_VERSION}`);
    }
    const project = new Project({ name: parsed.name ?? "untitled", ppq: parsed.ppq ?? DEFAULT_PPQ });
    if (parsed.tempoMap) project.tempoMap = TempoMap.fromJSON(parsed.tempoMap);
    if (parsed.signatureMap) project.signatureMap = TimeSignatureMap.fromJSON(parsed.signatureMap);
    project.tracks = (parsed.tracks ?? []).map((trackData) => Track.fromJSON(trackData, project.ppq));
    if (parsed.mixer) project.mixer = Mixer.fromJSON(parsed.mixer);
    else {
      for (const track of project.tracks) project.mixer.addChannel({ id: track.id, name: track.name });
    }
    if (parsed.arrangement) project.arrangement = SongArrangement.fromJSON(parsed.arrangement);
    project.markers = (parsed.markers ?? []).map((marker) => ({ ...marker }));
    project.loopRegion = parsed.loopRegion ?? null;
    project.createdAt = parsed.createdAt ?? project.createdAt;
    project.modifiedAt = parsed.modifiedAt ?? project.modifiedAt;
    return project;
  }
  static deserialize(text) {
    return Project.fromJSON(text);
  }
  clone() {
    return Project.fromJSON(deepClone(this.toJSON()));
  }
}
export function createDemoProject() {
  const project = new Project({ name: "sata andagi demo", bpm: 112 });
  const keys = project.addTrack({ name: "keys", kind: "midi", channel: 0, program: 4 });
  const bass = project.addTrack({ name: "bass", kind: "midi", channel: 1, program: 33 });
  const drums = project.addTrack({ name: "drums", kind: "drums", channel: 9 });
  const chordRoots = [57, 53, 48, 55];
  const chordTypes = [[0, 3, 7], [0, 4, 7], [0, 4, 7], [0, 4, 7]];
  const keysClip = keys.addClip({ name: "chords", startTick: 0, lengthTicks: project.ppq * 16 });
  chordRoots.forEach((root, bar) => {
    for (const interval of chordTypes[bar]) {
      keysClip.addNote({ pitch: root + interval, start: bar * project.ppq * 4, duration: project.ppq * 4, velocity: 82 });
    }
    keysClip.addNote({ pitch: root + 12, start: bar * project.ppq * 4 + project.ppq * 2, duration: project.ppq, velocity: 70 });
  });
  const bassClip = bass.addClip({ name: "bassline", startTick: 0, lengthTicks: project.ppq * 16 });
  chordRoots.forEach((root, bar) => {
    for (let beat = 0; beat < 4; beat++) {
      bassClip.addNote({
        pitch: root - 24 + (beat === 3 ? 7 : 0),
        start: bar * project.ppq * 4 + beat * project.ppq,
        duration: Math.round(project.ppq * 0.9),
        velocity: beat === 0 ? 110 : 92,
      });
    }
  });
  const drumClip = drums.addClip({ name: "beat", startTick: 0, lengthTicks: project.ppq * 16 });
  for (let step = 0; step < 64; step++) {
    const start = step * (project.ppq / 4);
    if (step % 4 === 0) drumClip.addNote({ pitch: 36, start, duration: 60, velocity: 118, channel: 9 });
    if (step % 8 === 4) drumClip.addNote({ pitch: 38, start, duration: 60, velocity: 108, channel: 9 });
    drumClip.addNote({ pitch: 42, start, duration: 30, velocity: step % 2 ? 58 : 78, channel: 9 });
  }
  project.addMarker(0, "intro");
  project.addMarker(project.ppq * 8, "halfway");
  project.setLoopRegion(0, project.ppq * 16);
  return project;
}
