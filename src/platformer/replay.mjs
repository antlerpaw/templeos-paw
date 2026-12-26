import { hashString } from "./rng.mjs";
import { formatClock } from "./math.mjs";
import { normalizeInput } from "./player.mjs";
export const SAVE_VERSION = 3;
export const REPLAY_VERSION = 2;
export const INPUT_BITS = Object.freeze({
  left: 1,
  right: 2,
  up: 4,
  down: 8,
  jump: 16,
  jumpPressed: 32,
  dash: 64,
  dashPressed: 128,
});
export function encodeInput(rawInput) {
  const input = normalizeInput(rawInput);
  let bits = 0;
  for (const [name, bit] of Object.entries(INPUT_BITS)) {
    if (input[name]) {
      bits |= bit;
    }
  }
  return bits;
}
export function decodeInput(bits) {
  const input = {};
  for (const [name, bit] of Object.entries(INPUT_BITS)) {
    input[name] = Boolean(bits & bit);
  }
  return input;
}
export function compressFrames(frames) {
  const runs = [];
  for (const frame of frames) {
    const last = runs[runs.length - 1];
    if (last && last.bits === frame) {
      last.count += 1;
    } else {
      runs.push({ bits: frame, count: 1 });
    }
  }
  return runs;
}
export function decompressFrames(runs) {
  const frames = [];
  for (const run of runs) {
    if (!Number.isInteger(run.count) || run.count < 0) {
      throw new TypeError("replay run count must be a non-negative integer");
    }
    for (let index = 0; index < run.count; index += 1) {
      frames.push(run.bits);
    }
  }
  return frames;
}
export class ReplayRecorder {
  constructor(meta = {}) {
    this.meta = {
      levelId: meta.levelId ?? "unknown",
      seed: meta.seed ?? null,
      startedAtFrame: 0,
      version: REPLAY_VERSION,
    };
    this.frames = [];
    this.checkpoints = [];
    this.recording = true;
  }
  record(input, frameIndex = this.frames.length) {
    if (!this.recording) {
      return null;
    }
    const bits = typeof input === "number" ? input : encodeInput(input);
    this.frames.push(bits);
    return { frame: frameIndex, bits };
  }
  markCheckpoint(label, stateHash) {
    const checkpoint = { label, frame: this.frames.length, stateHash };
    this.checkpoints.push(checkpoint);
    return checkpoint;
  }
  stop() {
    this.recording = false;
  }
  get length() {
    return this.frames.length;
  }
  durationSeconds(fixedDt = 1 / 60) {
    return this.frames.length * fixedDt;
  }
  serialize() {
    return {
      version: REPLAY_VERSION,
      meta: { ...this.meta },
      runs: compressFrames(this.frames),
      checkpoints: this.checkpoints.map((entry) => ({ ...entry })),
      frameCount: this.frames.length,
      checksum: replayChecksum(this.frames),
    };
  }
  toJSON() {
    return JSON.stringify(this.serialize());
  }
  static deserialize(data) {
    const parsed = typeof data === "string" ? JSON.parse(data) : data;
    if (!parsed || parsed.version !== REPLAY_VERSION) {
      throw new TypeError(`unsupported replay version: ${parsed?.version}`);
    }
    const frames = decompressFrames(parsed.runs ?? []);
    if (parsed.frameCount !== undefined && parsed.frameCount !== frames.length) {
      throw new TypeError("replay frame count does not match its runs");
    }
    if (parsed.checksum && parsed.checksum !== replayChecksum(frames)) {
      throw new TypeError("replay checksum mismatch, the sata crumbs do not line up");
    }
    const recorder = new ReplayRecorder(parsed.meta ?? {});
    recorder.frames = frames;
    recorder.checkpoints = parsed.checkpoints ?? [];
    recorder.recording = false;
    return recorder;
  }
}
export function replayChecksum(frames) {
  let hash = 0x811c9dc5;
  for (const frame of frames) {
    hash ^= frame & 0xff;
    hash = Math.imul(hash, 0x01000193);
    hash ^= hash >>> 11;
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}
export class ReplayPlayer {
  constructor(recorderOrData) {
    this.recorder = recorderOrData instanceof ReplayRecorder
      ? recorderOrData
      : ReplayRecorder.deserialize(recorderOrData);
    this.cursor = 0;
  }
  get finished() {
    return this.cursor >= this.recorder.frames.length;
  }
  get progress() {
    return this.recorder.frames.length === 0 ? 1 : this.cursor / this.recorder.frames.length;
  }
  nextInput() {
    if (this.finished) {
      return decodeInput(0);
    }
    const bits = this.recorder.frames[this.cursor];
    this.cursor += 1;
    return decodeInput(bits);
  }
  peekInput() {
    if (this.finished) {
      return decodeInput(0);
    }
    return decodeInput(this.recorder.frames[this.cursor]);
  }
  reset() {
    this.cursor = 0;
  }
  seek(frame) {
    this.cursor = Math.max(0, Math.min(this.recorder.frames.length, Math.floor(frame)));
    return this.cursor;
  }
}
export function hashGameState(snapshot) {
  const stable = stableStringify(snapshot);
  return hashString(stable).toString(16).padStart(8, "0");
}
export function stableStringify(value) {
  if (value === null || typeof value !== "object") {
    if (typeof value === "number") {
      return Number.isInteger(value) ? String(value) : value.toFixed(4);
    }
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((entry) => stableStringify(entry)).join(",")}]`;
  }
  const keys = Object.keys(value).sort();
  const parts = keys.map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`);
  return `{${parts.join(",")}}`;
}
export function serializeSave(snapshot, meta = {}) {
  const payload = {
    version: SAVE_VERSION,
    savedAt: meta.savedAt ?? null,
    levelId: meta.levelId ?? snapshot.levelId ?? "unknown",
    snapshot,
  };
  payload.checksum = hashGameState(payload.snapshot);
  return payload;
}
export function deserializeSave(data) {
  const parsed = typeof data === "string" ? JSON.parse(data) : data;
  if (!parsed || typeof parsed !== "object") {
    throw new TypeError("save data must be an object");
  }
  if (parsed.version !== SAVE_VERSION) {
    throw new TypeError(`unsupported save version: ${parsed.version}`);
  }
  if (!parsed.snapshot || typeof parsed.snapshot !== "object") {
    throw new TypeError("save data is missing its snapshot");
  }
  if (parsed.checksum && parsed.checksum !== hashGameState(parsed.snapshot)) {
    throw new TypeError("save checksum mismatch, refusing to load a crumbled save");
  }
  return parsed;
}
export class SpeedrunTimer {
  constructor(splitNames = []) {
    this.splitNames = splitNames.slice();
    this.splits = [];
    this.started = false;
    this.finished = false;
    this.elapsed = 0;
    this.personalBest = null;
    this.bestSegments = new Map();
  }
  start(personalBest = null) {
    this.started = true;
    this.finished = false;
    this.elapsed = 0;
    this.splits = [];
    this.personalBest = personalBest;
    return this;
  }
  update(dt) {
    if (this.started && !this.finished) {
      this.elapsed += dt;
    }
    return this.elapsed;
  }
  split(label = null) {
    if (!this.started || this.finished) {
      return null;
    }
    const name = label ?? this.splitNames[this.splits.length] ?? `split-${this.splits.length + 1}`;
    const previous = this.splits.length > 0 ? this.splits[this.splits.length - 1].time : 0;
    const segment = this.elapsed - previous;
    const pbSplit = this.personalBest?.splits?.[this.splits.length] ?? null;
    const entry = {
      name,
      time: this.elapsed,
      segment,
      delta: pbSplit ? this.elapsed - pbSplit.time : null,
      segmentDelta: pbSplit ? segment - pbSplit.segment : null,
      gold: this.bestSegments.has(name) ? segment < this.bestSegments.get(name) : false,
    };
    if (!this.bestSegments.has(name) || segment < this.bestSegments.get(name)) {
      this.bestSegments.set(name, segment);
      entry.gold = this.splits.length > 0 || entry.gold;
    }
    this.splits.push(entry);
    return entry;
  }
  finish(label = "finish") {
    const entry = this.split(label);
    this.finished = true;
    return entry;
  }
  get finalTime() {
    return this.splits.length > 0 ? this.splits[this.splits.length - 1].time : this.elapsed;
  }
  isPersonalBest() {
    if (!this.personalBest) {
      return this.finished;
    }
    return this.finished && this.finalTime < this.personalBest.finalTime;
  }
  summary() {
    return {
      finalTime: this.finalTime,
      formatted: formatClock(this.finalTime, { millis: true }),
      splits: this.splits.map((split) => ({
        name: split.name,
        time: split.time,
        segment: split.segment,
        delta: split.delta,
        gold: split.gold,
        formatted: formatClock(split.time, { millis: true }),
        deltaFormatted: split.delta === null ? null : formatDelta(split.delta),
      })),
      isPersonalBest: this.isPersonalBest(),
    };
  }
  snapshot() {
    return {
      elapsed: this.elapsed,
      started: this.started,
      finished: this.finished,
      splits: this.splits.map((split) => ({ ...split })),
      splitNames: this.splitNames.slice(),
    };
  }
  restore(snapshot) {
    this.elapsed = snapshot.elapsed ?? 0;
    this.started = Boolean(snapshot.started);
    this.finished = Boolean(snapshot.finished);
    this.splits = (snapshot.splits ?? []).map((split) => ({ ...split }));
    this.splitNames = (snapshot.splitNames ?? []).slice();
    return this;
  }
}
export function formatDelta(seconds) {
  const signText = seconds < 0 ? "-" : "+";
  return `${signText}${formatClock(Math.abs(seconds), { centis: true })}`;
}
export function compareRuns(current, reference) {
  const rows = [];
  const length = Math.max(current.splits.length, reference.splits.length);
  for (let index = 0; index < length; index += 1) {
    const mine = current.splits[index] ?? null;
    const theirs = reference.splits[index] ?? null;
    rows.push({
      name: mine?.name ?? theirs?.name ?? `split-${index + 1}`,
      currentTime: mine?.time ?? null,
      referenceTime: theirs?.time ?? null,
      delta: mine && theirs ? mine.time - theirs.time : null,
    });
  }
  return {
    rows,
    finalDelta: current.finalTime - reference.finalTime,
    faster: current.finalTime < reference.finalTime,
  };
}
