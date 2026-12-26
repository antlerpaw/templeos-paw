import { clamp } from '../audio/util.mjs';
import { bpmToSecondsPerBeat, parseNoteName } from '../audio/notes.mjs';
export const TRACK_KINDS = ['piano', 'tracker', 'drums', 'beep', 'audio'];
export const CLIP_KINDS = ['piano', 'tracker', 'drums', 'beep'];
let nextId = 1;
export function makeId(prefix = 'id') {
  const id = `${prefix}-${nextId}`;
  nextId += 1;
  return id;
}
export function resetIdCounter(value = 1) {
  nextId = Math.max(1, Math.floor(value));
  return nextId;
}
export function assertBeat(value, name = 'beat') {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${name} must be a finite number >= 0`);
  }
  return value;
}
export function assertPositive(value, name) {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${name} must be > 0`);
  }
  return value;
}
export function normalizeTimeSignature(sig = {}) {
  const numerator = Math.round(sig.numerator ?? 4);
  const denominator = Math.round(sig.denominator ?? 4);
  if (numerator < 1 || numerator > 32) {
    throw new RangeError('time signature numerator must be 1..32');
  }
  if (![1, 2, 4, 8, 16, 32].includes(denominator)) {
    throw new RangeError('time signature denominator must be a power of two');
  }
  return { numerator, denominator };
}
export function beatsPerBar(sig) {
  const s = normalizeTimeSignature(sig);
  return s.numerator * (4 / s.denominator);
}
export function barBeatToBeat(bar, beatInBar, sig) {
  if (!Number.isInteger(bar) || bar < 0) {
    throw new RangeError('bar must be an integer >= 0');
  }
  assertBeat(beatInBar, 'beatInBar');
  const perBar = beatsPerBar(sig);
  if (beatInBar >= perBar) {
    throw new RangeError('beatInBar is outside the bar');
  }
  return bar * perBar + beatInBar;
}
export function beatToBarBeat(beat, sig) {
  assertBeat(beat);
  const perBar = beatsPerBar(sig);
  const bar = Math.floor(beat / perBar);
  const beatInBar = beat - bar * perBar;
  return { bar, beatInBar, beatsPerBar: perBar };
}
export function formatBeatPosition(beat, sig, subdivision = 4) {
  const pos = beatToBarBeat(beat, sig);
  const wholeBeat = Math.floor(pos.beatInBar);
  const fraction = pos.beatInBar - wholeBeat;
  const tick = Math.round(fraction * subdivision);
  return `${pos.bar + 1}.${wholeBeat + 1}.${tick}`;
}
export function snapBeat(beat, gridBeats, mode = 'round') {
  assertBeat(beat);
  assertPositive(gridBeats, 'gridBeats');
  const units = beat / gridBeats;
  let snapped;
  if (mode === 'floor') snapped = Math.floor(units);
  else if (mode === 'ceil') snapped = Math.ceil(units);
  else if (mode === 'round') snapped = Math.round(units);
  else throw new RangeError(`unknown snap mode ${mode}`);
  return snapped * gridBeats;
}
export class TempoPoint {
  constructor(beat, bpm) {
    this.beat = assertBeat(beat);
    this.bpm = clamp(assertPositive(bpm, 'bpm'), 20, 400);
  }
  toJSON() {
    return { beat: this.beat, bpm: this.bpm };
  }
  static fromJSON(data) {
    return new TempoPoint(data.beat, data.bpm);
  }
}
export class Clip {
  constructor(opts = {}) {
    this.id = opts.id ?? makeId('clip');
    this.kind = opts.kind ?? 'piano';
    if (!CLIP_KINDS.includes(this.kind)) {
      throw new RangeError(`unknown clip kind ${this.kind}`);
    }
    this.name = String(opts.name ?? 'clip');
    this.startBeat = assertBeat(opts.startBeat ?? 0, 'startBeat');
    this.lengthBeats = assertPositive(opts.lengthBeats ?? 4, 'lengthBeats');
    this.offsetBeats = assertBeat(opts.offsetBeats ?? 0, 'offsetBeats');
    this.loop = Boolean(opts.loop ?? false);
    this.muted = Boolean(opts.muted ?? false);
    this.color = String(opts.color ?? 'paw-pink');
    this.notes = structuredClone(opts.notes ?? []);
    this.pattern = opts.pattern ? structuredClone(opts.pattern) : null;
    this.steps = opts.steps ? structuredClone(opts.steps) : null;
    this.melody = opts.melody ? structuredClone(opts.melody) : null;
    this.gain = clamp(opts.gain ?? 1, 0, 2);
    this.fadeInBeats = clamp(opts.fadeInBeats ?? 0, 0, this.lengthBeats);
    this.fadeOutBeats = clamp(opts.fadeOutBeats ?? 0, 0, this.lengthBeats);
  }
  get endBeat() {
    return this.startBeat + this.lengthBeats;
  }
  containsBeat(beat) {
    return beat >= this.startBeat && beat < this.endBeat;
  }
  overlaps(other) {
    return this.startBeat < other.endBeat && other.startBeat < this.endBeat;
  }
  overlapBeats(other) {
    const start = Math.max(this.startBeat, other.startBeat);
    const end = Math.min(this.endBeat, other.endBeat);
    return Math.max(0, end - start);
  }
  moveTo(startBeat) {
    this.startBeat = assertBeat(startBeat, 'startBeat');
    return this;
  }
  moveBy(deltaBeats) {
    if (!Number.isFinite(deltaBeats)) {
      throw new RangeError('deltaBeats must be finite');
    }
    return this.moveTo(Math.max(0, this.startBeat + deltaBeats));
  }
  resize(lengthBeats) {
    this.lengthBeats = assertPositive(lengthBeats, 'lengthBeats');
    this.fadeInBeats = clamp(this.fadeInBeats, 0, this.lengthBeats);
    this.fadeOutBeats = clamp(this.fadeOutBeats, 0, this.lengthBeats);
    return this;
  }
  trimStart(deltaBeats) {
    if (!Number.isFinite(deltaBeats)) {
      throw new RangeError('deltaBeats must be finite');
    }
    const applied = clamp(deltaBeats, -this.offsetBeats, this.lengthBeats - 0.0625);
    this.startBeat = Math.max(0, this.startBeat + applied);
    this.offsetBeats += applied;
    this.lengthBeats -= applied;
    return applied;
  }
  trimEnd(deltaBeats) {
    if (!Number.isFinite(deltaBeats)) {
      throw new RangeError('deltaBeats must be finite');
    }
    const next = Math.max(0.0625, this.lengthBeats + deltaBeats);
    const applied = next - this.lengthBeats;
    this.lengthBeats = next;
    return applied;
  }
  setFades(fadeInBeats, fadeOutBeats) {
    this.fadeInBeats = clamp(fadeInBeats ?? this.fadeInBeats, 0, this.lengthBeats);
    this.fadeOutBeats = clamp(fadeOutBeats ?? this.fadeOutBeats, 0, this.lengthBeats);
    if (this.fadeInBeats + this.fadeOutBeats > this.lengthBeats) {
      const scale = this.lengthBeats / (this.fadeInBeats + this.fadeOutBeats);
      this.fadeInBeats *= scale;
      this.fadeOutBeats *= scale;
    }
    return this;
  }
  fadeGainAt(beat) {
    const local = beat - this.startBeat;
    if (local < 0 || local >= this.lengthBeats) return 0;
    let gain = 1;
    if (this.fadeInBeats > 0 && local < this.fadeInBeats) {
      gain = Math.min(gain, local / this.fadeInBeats);
    }
    const fromEnd = this.lengthBeats - local;
    if (this.fadeOutBeats > 0 && fromEnd < this.fadeOutBeats) {
      gain = Math.min(gain, fromEnd / this.fadeOutBeats);
    }
    return clamp(gain, 0, 1) * this.gain;
  }
  clone(newStartBeat = null) {
    const copy = new Clip(this.toJSON());
    copy.id = makeId('clip');
    if (newStartBeat !== null) copy.moveTo(newStartBeat);
    return copy;
  }
  splitAt(beat) {
    if (beat <= this.startBeat || beat >= this.endBeat) {
      throw new RangeError('split point must be inside the clip');
    }
    const rightLength = this.endBeat - beat;
    const right = this.clone(beat);
    right.lengthBeats = rightLength;
    right.offsetBeats = this.offsetBeats + (beat - this.startBeat);
    right.fadeInBeats = 0;
    this.lengthBeats = beat - this.startBeat;
    this.fadeOutBeats = 0;
    if (this.kind === 'piano') {
      const cut = this.offsetBeats + this.lengthBeats;
      right.notes = this.notes.filter((n) => n.startBeat >= cut);
      this.notes = this.notes.filter((n) => n.startBeat < cut);
      for (const note of this.notes) {
        if (note.startBeat + note.durationBeats > cut) {
          note.durationBeats = cut - note.startBeat;
        }
      }
    }
    return right;
  }
  notesInRange(fromBeat, toBeat) {
    const out = [];
    for (const note of this.notes) {
      const absStart = this.startBeat + (note.startBeat - this.offsetBeats);
      const absEnd = absStart + note.durationBeats;
      if (absEnd > fromBeat && absStart < toBeat) {
        out.push({ ...note, absoluteStartBeat: absStart, absoluteEndBeat: absEnd });
      }
    }
    out.sort((a, b) => a.absoluteStartBeat - b.absoluteStartBeat || a.midi - b.midi);
    return out;
  }
  toJSON() {
    return {
      id: this.id,
      kind: this.kind,
      name: this.name,
      startBeat: this.startBeat,
      lengthBeats: this.lengthBeats,
      offsetBeats: this.offsetBeats,
      loop: this.loop,
      muted: this.muted,
      color: this.color,
      notes: structuredClone(this.notes),
      pattern: this.pattern ? structuredClone(this.pattern) : null,
      steps: this.steps ? structuredClone(this.steps) : null,
      melody: this.melody ? structuredClone(this.melody) : null,
      gain: this.gain,
      fadeInBeats: this.fadeInBeats,
      fadeOutBeats: this.fadeOutBeats,
    };
  }
  static fromJSON(data) {
    return new Clip(data);
  }
}
export class Track {
  constructor(opts = {}) {
    this.id = opts.id ?? makeId('track');
    this.name = String(opts.name ?? 'track');
    this.kind = opts.kind ?? 'piano';
    if (!TRACK_KINDS.includes(this.kind)) {
      throw new RangeError(`unknown track kind ${this.kind}`);
    }
    this.preset = String(opts.preset ?? 'chipSquare');
    this.volumeDb = clamp(opts.volumeDb ?? -6, -60, 12);
    this.pan = clamp(opts.pan ?? 0, -1, 1);
    this.muted = Boolean(opts.muted ?? false);
    this.solo = Boolean(opts.solo ?? false);
    this.armed = Boolean(opts.armed ?? false);
    this.color = String(opts.color ?? 'cloud-blue');
    this.sends = { reverb: 0, delay: 0, chorus: 0, ...(opts.sends ?? {}) };
    for (const key of Object.keys(this.sends)) {
      this.sends[key] = clamp(this.sends[key], 0, 1.5);
    }
    this.clips = (opts.clips ?? []).map((c) => (c instanceof Clip ? c : new Clip(c)));
    this.automation = structuredClone(opts.automation ?? { volumeDb: [], pan: [] });
    if (!Array.isArray(this.automation.volumeDb)) this.automation.volumeDb = [];
    if (!Array.isArray(this.automation.pan)) this.automation.pan = [];
    this.sortClips();
  }
  sortClips() {
    this.clips.sort((a, b) => a.startBeat - b.startBeat || a.name.localeCompare(b.name));
    return this;
  }
  addClip(clip) {
    const value = clip instanceof Clip ? clip : new Clip(clip);
    if (this.clips.some((c) => c.id === value.id)) {
      throw new RangeError(`duplicate clip id ${value.id}`);
    }
    this.clips.push(value);
    this.sortClips();
    return value;
  }
  getClip(id) {
    const clip = this.clips.find((c) => c.id === id);
    if (!clip) throw new RangeError(`unknown clip ${id}`);
    return clip;
  }
  findClip(id) {
    return this.clips.find((c) => c.id === id) ?? null;
  }
  removeClip(id) {
    const index = this.clips.findIndex((c) => c.id === id);
    if (index < 0) return null;
    return this.clips.splice(index, 1)[0];
  }
  duplicateClip(id, atBeat = null) {
    const source = this.getClip(id);
    const copy = source.clone(atBeat ?? source.endBeat);
    copy.name = `${source.name} copy`;
    this.clips.push(copy);
    this.sortClips();
    return copy;
  }
  splitClip(id, beat) {
    const clip = this.getClip(id);
    const right = clip.splitAt(beat);
    right.name = `${clip.name} b`;
    this.clips.push(right);
    this.sortClips();
    return right;
  }
  clipsAt(beat) {
    return this.clips.filter((c) => c.containsBeat(beat) && !c.muted);
  }
  clipsInRange(fromBeat, toBeat) {
    return this.clips.filter((c) => c.endBeat > fromBeat && c.startBeat < toBeat);
  }
  overlappingPairs() {
    const pairs = [];
    for (let i = 0; i < this.clips.length; i++) {
      for (let j = i + 1; j < this.clips.length; j++) {
        if (this.clips[i].overlaps(this.clips[j])) {
          pairs.push([this.clips[i].id, this.clips[j].id]);
        }
      }
    }
    return pairs;
  }
  resolveOverlaps(mode = 'trim') {
    this.sortClips();
    let changed = 0;
    for (let i = 1; i < this.clips.length; i++) {
      const prev = this.clips[i - 1];
      const current = this.clips[i];
      if (!prev.overlaps(current)) continue;
      if (mode === 'trim') {
        prev.resize(Math.max(0.0625, current.startBeat - prev.startBeat));
        changed += 1;
      } else if (mode === 'push') {
        current.moveTo(prev.endBeat);
        changed += 1;
      } else if (mode === 'keep') {
        continue;
      } else {
        throw new RangeError(`unknown overlap mode ${mode}`);
      }
    }
    this.sortClips();
    return changed;
  }
  get endBeat() {
    let end = 0;
    for (const clip of this.clips) end = Math.max(end, clip.endBeat);
    return end;
  }
  get noteCount() {
    let count = 0;
    for (const clip of this.clips) count += clip.notes.length;
    return count;
  }
  setSend(bus, amount) {
    if (!(bus in this.sends)) throw new RangeError(`unknown send bus ${bus}`);
    this.sends[bus] = clamp(amount, 0, 1.5);
    return this.sends[bus];
  }
  addAutomationPoint(param, beat, value) {
    if (!(param in this.automation)) {
      throw new RangeError(`unknown automation param ${param}`);
    }
    assertBeat(beat);
    if (!Number.isFinite(value)) throw new RangeError('automation value must be finite');
    const points = this.automation[param];
    const existing = points.find((p) => Math.abs(p.beat - beat) < 1e-9);
    if (existing) existing.value = value;
    else points.push({ beat, value });
    points.sort((a, b) => a.beat - b.beat);
    return this;
  }
  removeAutomationPoint(param, beat) {
    if (!(param in this.automation)) {
      throw new RangeError(`unknown automation param ${param}`);
    }
    const before = this.automation[param].length;
    this.automation[param] = this.automation[param].filter(
      (p) => Math.abs(p.beat - beat) > 1e-9,
    );
    return before - this.automation[param].length;
  }
  automationValueAt(param, beat, fallback) {
    const points = this.automation[param] ?? [];
    if (points.length === 0) return fallback;
    if (beat <= points[0].beat) return points[0].value;
    for (let i = 1; i < points.length; i++) {
      if (beat <= points[i].beat) {
        const prev = points[i - 1];
        const next = points[i];
        const span = next.beat - prev.beat;
        const t = span === 0 ? 1 : (beat - prev.beat) / span;
        return prev.value + (next.value - prev.value) * t;
      }
    }
    return points[points.length - 1].value;
  }
  volumeDbAt(beat) {
    return clamp(this.automationValueAt('volumeDb', beat, this.volumeDb), -60, 12);
  }
  panAt(beat) {
    return clamp(this.automationValueAt('pan', beat, this.pan), -1, 1);
  }
  clearAutomation(param = null) {
    if (param === null) {
      this.automation = { volumeDb: [], pan: [] };
    } else if (param in this.automation) {
      this.automation[param] = [];
    } else {
      throw new RangeError(`unknown automation param ${param}`);
    }
    return this;
  }
  toJSON() {
    return {
      id: this.id,
      name: this.name,
      kind: this.kind,
      preset: this.preset,
      volumeDb: this.volumeDb,
      pan: this.pan,
      muted: this.muted,
      solo: this.solo,
      armed: this.armed,
      color: this.color,
      sends: { ...this.sends },
      clips: this.clips.map((c) => c.toJSON()),
      automation: structuredClone(this.automation),
    };
  }
  static fromJSON(data) {
    return new Track(data);
  }
}
export class StudioProject {
  constructor(opts = {}) {
    this.id = opts.id ?? makeId('project');
    this.title = String(opts.title ?? 'sata andagi sketch');
    this.sampleRate = Math.round(opts.sampleRate ?? 44100);
    if (![8000, 11025, 16000, 22050, 32000, 44100, 48000, 96000].includes(this.sampleRate)) {
      throw new RangeError(`unsupported sample rate ${this.sampleRate}`);
    }
    this.timeSignature = normalizeTimeSignature(opts.timeSignature ?? {});
    const tempoData = opts.tempoMap ?? [{ beat: 0, bpm: opts.bpm ?? 120 }];
    this.tempoMap = tempoData.map((p) => (p instanceof TempoPoint ? p : TempoPoint.fromJSON(p)));
    this.tempoMap.sort((a, b) => a.beat - b.beat);
    if (this.tempoMap.length === 0 || this.tempoMap[0].beat !== 0) {
      this.tempoMap.unshift(new TempoPoint(0, opts.bpm ?? 120));
    }
    this.swing = clamp(opts.swing ?? 0, 0, 0.75);
    this.masterVolumeDb = clamp(opts.masterVolumeDb ?? -3, -60, 12);
    this.tracks = (opts.tracks ?? []).map((t) => (t instanceof Track ? t : new Track(t)));
    this.markers = structuredClone(opts.markers ?? []);
    this.loop = opts.loop ? { ...opts.loop } : null;
    if (this.loop) this.setLoop(this.loop.startBeat, this.loop.endBeat, this.loop.enabled);
    this.keyRoot = opts.keyRoot ?? 60;
    if (typeof this.keyRoot === 'string') this.keyRoot = parseNoteName(this.keyRoot);
    this.scaleName = String(opts.scaleName ?? 'major');
    this.createdWith = String(opts.createdWith ?? 'templeos-paw studio');
  }
  get bpm() {
    return this.tempoMap[0].bpm;
  }
  setBpm(bpm, atBeat = 0) {
    const point = new TempoPoint(atBeat, bpm);
    const existing = this.tempoMap.find((p) => p.beat === atBeat);
    if (existing) existing.bpm = point.bpm;
    else {
      this.tempoMap.push(point);
      this.tempoMap.sort((a, b) => a.beat - b.beat);
    }
    return this;
  }
  bpmAtBeat(beat) {
    let bpm = this.tempoMap[0].bpm;
    for (const point of this.tempoMap) {
      if (point.beat <= beat) bpm = point.bpm;
      else break;
    }
    return bpm;
  }
  beatToSeconds(beat) {
    assertBeat(beat);
    let seconds = 0;
    for (let i = 0; i < this.tempoMap.length; i++) {
      const start = this.tempoMap[i].beat;
      const end = i + 1 < this.tempoMap.length ? this.tempoMap[i + 1].beat : Infinity;
      if (beat <= start) break;
      const segment = Math.min(beat, end) - start;
      if (segment > 0) seconds += segment * bpmToSecondsPerBeat(this.tempoMap[i].bpm);
    }
    return seconds;
  }
  secondsToBeat(seconds) {
    assertBeat(seconds, 'seconds');
    let remaining = seconds;
    let beat = 0;
    for (let i = 0; i < this.tempoMap.length; i++) {
      const spb = bpmToSecondsPerBeat(this.tempoMap[i].bpm);
      const segmentBeats = i + 1 < this.tempoMap.length
        ? this.tempoMap[i + 1].beat - this.tempoMap[i].beat
        : Infinity;
      const segmentSeconds = segmentBeats * spb;
      if (remaining <= segmentSeconds) return beat + remaining / spb;
      remaining -= segmentSeconds;
      beat += segmentBeats;
    }
    return beat;
  }
  beatToSample(beat) {
    return Math.round(this.beatToSeconds(beat) * this.sampleRate);
  }
  sampleToBeat(sample) {
    return this.secondsToBeat(sample / this.sampleRate);
  }
  setTimeSignature(numerator, denominator) {
    this.timeSignature = normalizeTimeSignature({ numerator, denominator });
    return this.timeSignature;
  }
  get beatsPerBar() {
    return beatsPerBar(this.timeSignature);
  }
  addTrack(opts = {}) {
    const track = opts instanceof Track ? opts : new Track(opts);
    if (this.tracks.some((t) => t.id === track.id)) {
      throw new RangeError(`duplicate track id ${track.id}`);
    }
    this.tracks.push(track);
    return track;
  }
  getTrack(idOrName) {
    const track = this.tracks.find((t) => t.id === idOrName || t.name === idOrName);
    if (!track) throw new RangeError(`unknown track ${idOrName}`);
    return track;
  }
  findTrack(idOrName) {
    return this.tracks.find((t) => t.id === idOrName || t.name === idOrName) ?? null;
  }
  removeTrack(idOrName) {
    const index = this.tracks.findIndex((t) => t.id === idOrName || t.name === idOrName);
    if (index < 0) return null;
    return this.tracks.splice(index, 1)[0];
  }
  moveTrack(idOrName, newIndex) {
    const index = this.tracks.findIndex((t) => t.id === idOrName || t.name === idOrName);
    if (index < 0) throw new RangeError(`unknown track ${idOrName}`);
    const target = clamp(Math.round(newIndex), 0, this.tracks.length - 1);
    const [track] = this.tracks.splice(index, 1);
    this.tracks.splice(target, 0, track);
    return track;
  }
  duplicateTrack(idOrName) {
    const source = this.getTrack(idOrName);
    const data = source.toJSON();
    data.id = makeId('track');
    data.name = `${source.name} copy`;
    for (const clip of data.clips) clip.id = makeId('clip');
    const copy = new Track(data);
    const index = this.tracks.indexOf(source);
    this.tracks.splice(index + 1, 0, copy);
    return copy;
  }
  get anySolo() {
    return this.tracks.some((t) => t.solo);
  }
  isTrackAudible(track) {
    if (track.muted) return false;
    if (this.anySolo && !track.solo) return false;
    return true;
  }
  audibleTracks() {
    return this.tracks.filter((t) => this.isTrackAudible(t));
  }
  get lengthBeats() {
    let end = this.beatsPerBar;
    for (const track of this.tracks) end = Math.max(end, track.endBeat);
    return end;
  }
  get lengthBars() {
    return Math.ceil(this.lengthBeats / this.beatsPerBar);
  }
  get durationSeconds() {
    return this.beatToSeconds(this.lengthBeats);
  }
  addMarker(beat, label) {
    assertBeat(beat);
    const marker = { id: makeId('marker'), beat, label: String(label ?? 'marker') };
    this.markers.push(marker);
    this.markers.sort((a, b) => a.beat - b.beat);
    return marker;
  }
  removeMarker(id) {
    const before = this.markers.length;
    this.markers = this.markers.filter((m) => m.id !== id);
    return before - this.markers.length;
  }
  markerAtOrBefore(beat) {
    let found = null;
    for (const marker of this.markers) {
      if (marker.beat <= beat) found = marker;
      else break;
    }
    return found;
  }
  setLoop(startBeat, endBeat, enabled = true) {
    assertBeat(startBeat, 'loop start');
    assertPositive(endBeat, 'loop end');
    if (endBeat <= startBeat) throw new RangeError('loop end must be after loop start');
    this.loop = { startBeat, endBeat, enabled: Boolean(enabled) };
    return this.loop;
  }
  clearLoop() {
    this.loop = null;
    return this;
  }
  loopLengthBeats() {
    return this.loop ? this.loop.endBeat - this.loop.startBeat : 0;
  }
  wrapBeatIntoLoop(beat) {
    if (!this.loop || !this.loop.enabled) return beat;
    const length = this.loopLengthBeats();
    if (beat < this.loop.startBeat) return beat;
    const offset = (beat - this.loop.startBeat) % length;
    return this.loop.startBeat + offset;
  }
  transposeAll(semitones, kinds = ['piano']) {
    let changed = 0;
    for (const track of this.tracks) {
      if (!kinds.includes(track.kind)) continue;
      for (const clip of track.clips) {
        for (const note of clip.notes) {
          note.midi = clamp(Math.round(note.midi + semitones), 0, 127);
          changed += 1;
        }
      }
    }
    this.keyRoot = clamp(this.keyRoot + semitones, 0, 127);
    return changed;
  }
  validate() {
    const problems = [];
    const trackIds = new Set();
    for (const track of this.tracks) {
      if (trackIds.has(track.id)) problems.push(`duplicate track ${track.id}`);
      trackIds.add(track.id);
      const clipIds = new Set();
      for (const clip of track.clips) {
        if (clipIds.has(clip.id)) problems.push(`duplicate clip ${clip.id}`);
        clipIds.add(clip.id);
        if (clip.lengthBeats <= 0) problems.push(`clip ${clip.id} has no length`);
        for (const note of clip.notes) {
          if (note.midi < 0 || note.midi > 127) {
            problems.push(`note midi out of range in ${clip.id}`);
          }
          if (note.durationBeats <= 0) {
            problems.push(`note duration invalid in ${clip.id}`);
          }
        }
      }
    }
    if (this.tempoMap.length === 0) problems.push('tempo map is empty');
    return { ok: problems.length === 0, problems };
  }
  summary() {
    let clips = 0;
    let notes = 0;
    for (const track of this.tracks) {
      clips += track.clips.length;
      notes += track.noteCount;
    }
    return {
      title: this.title,
      bpm: this.bpm,
      timeSignature: { ...this.timeSignature },
      tracks: this.tracks.length,
      audibleTracks: this.audibleTracks().length,
      clips,
      notes,
      lengthBeats: this.lengthBeats,
      lengthBars: this.lengthBars,
      durationSeconds: this.durationSeconds,
      sampleRate: this.sampleRate,
      markers: this.markers.length,
    };
  }
  toJSON() {
    return {
      format: 'templeos-paw-studio',
      version: 1,
      id: this.id,
      title: this.title,
      sampleRate: this.sampleRate,
      timeSignature: { ...this.timeSignature },
      tempoMap: this.tempoMap.map((p) => p.toJSON()),
      swing: this.swing,
      masterVolumeDb: this.masterVolumeDb,
      keyRoot: this.keyRoot,
      scaleName: this.scaleName,
      createdWith: this.createdWith,
      markers: structuredClone(this.markers),
      loop: this.loop ? { ...this.loop } : null,
      tracks: this.tracks.map((t) => t.toJSON()),
    };
  }
  static fromJSON(data) {
    const parsed = typeof data === 'string' ? JSON.parse(data) : data;
    if (!parsed || typeof parsed !== 'object') {
      throw new TypeError('project data must be an object or JSON string');
    }
    if (parsed.format && parsed.format !== 'templeos-paw-studio') {
      throw new RangeError(`unknown project format ${parsed.format}`);
    }
    if (parsed.version !== undefined && parsed.version > 1) {
      throw new RangeError(`unsupported project version ${parsed.version}`);
    }
    return new StudioProject(parsed);
  }
  serialize() {
    return JSON.stringify(this.toJSON(), null, 2);
  }
  static deserialize(text) {
    return StudioProject.fromJSON(text);
  }
  clone() {
    return StudioProject.fromJSON(structuredClone(this.toJSON()));
  }
}
export function createEmptyProject(opts = {}) {
  const project = new StudioProject(opts);
  project.addTrack({ name: 'lead', kind: 'piano', preset: 'chipSquare' });
  project.addTrack({ name: 'bass', kind: 'piano', preset: 'pawBass' });
  project.addTrack({ name: 'drums', kind: 'drums', preset: 'noiseHat' });
  project.addTrack({ name: 'speaker', kind: 'beep', preset: 'chipSquare' });
  return project;
}
