import { createRngState, rngNextUint32, rngNextInt, rngRange, rngChance, rngPick, rngShuffle, cloneRngState, fnv1a, checksumToHex } from "../netcode/rng.mjs";
import { midiToFreq, scaleNotes } from "../audio/notes.mjs";
import { WavetableSynth } from "../audio/synth.mjs";
import { fillCircle, drawCircle, drawRoundedRect, fillRect, drawLine } from "../graphics/primitives.mjs";
import { BitmapFont } from "../graphics/font.mjs";

export const TAU = Math.PI * 2;
export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}
export function clamp01(v) {
  return clamp(v, 0, 1);
}
export function lerp(a, b, t) {
  return a + (b - a) * t;
}
export function approach(value, target, maxDelta) {
  if (value < target) return Math.min(target, value + Math.abs(maxDelta));
  if (value > target) return Math.max(target, value - Math.abs(maxDelta));
  return value;
}
export function dist2(ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  return dx * dx + dy * dy;
}
export function dist(ax, ay, bx, by) {
  return Math.hypot(bx - ax, by - ay);
}
export function wrapAngle(angle) {
  let a = angle % TAU;
  if (a > Math.PI) a -= TAU;
  if (a < -Math.PI) a += TAU;
  return a;
}
export function angleDiff(from, to) {
  return wrapAngle(to - from);
}
export function turnToward(angle, target, maxTurn) {
  const diff = angleDiff(angle, target);
  if (Math.abs(diff) <= maxTurn) return wrapAngle(target);
  return wrapAngle(angle + Math.sign(diff) * maxTurn);
}
export function checksumString(text) {
  const bytes = new TextEncoder().encode(String(text));
  return fnv1a(bytes);
}
export function checksumHex(text) {
  return checksumToHex(checksumString(text));
}

export class GameRng {
  constructor(seed = 1) {
    this.seed = seed >>> 0 || 1;
    this.state = createRngState(this.seed);
    this.draws = 0;
  }
  nextUint32() {
    this.draws++;
    return rngNextUint32(this.state);
  }
  float() {
    return this.nextUint32() / 4294967296;
  }
  rangeFloat(min, max) {
    return min + this.float() * (max - min);
  }
  int(bound) {
    this.draws++;
    return rngNextInt(this.state, bound);
  }
  range(min, maxInclusive) {
    this.draws++;
    return rngRange(this.state, min, maxInclusive);
  }
  chance(numerator, denominator) {
    this.draws++;
    return rngChance(this.state, numerator, denominator);
  }
  pick(array) {
    this.draws++;
    return rngPick(this.state, array);
  }
  shuffle(array) {
    this.draws++;
    return rngShuffle(this.state, array);
  }
  sign() {
    return this.chance(1, 2) ? 1 : -1;
  }
  angle() {
    return this.float() * TAU;
  }
  weighted(entries) {
    let total = 0;
    for (const entry of entries) total += entry.weight;
    if (!(total > 0)) throw new RangeError("weighted pick needs positive total weight");
    let roll = this.float() * total;
    for (const entry of entries) {
      roll -= entry.weight;
      if (roll < 0) return entry.value;
    }
    return entries[entries.length - 1].value;
  }
  fork(label = "") {
    const childSeed = (this.nextUint32() ^ checksumString(label)) >>> 0;
    return new GameRng(childSeed || 1);
  }
  clone() {
    const copy = new GameRng(this.seed);
    copy.state = cloneRngState(this.state);
    copy.draws = this.draws;
    return copy;
  }
  snapshot() {
    return { seed: this.seed, state: cloneRngState(this.state), draws: this.draws };
  }
  restore(snapshot) {
    this.seed = snapshot.seed >>> 0 || 1;
    this.state = cloneRngState(snapshot.state);
    this.draws = snapshot.draws | 0;
    return this;
  }
}

export class FixedLoop {
  constructor({ tickHz = 60, maxSteps = 5, maxFrameMs = 250 } = {}) {
    if (!(tickHz > 0)) throw new RangeError("tickHz must be positive");
    this.tickHz = tickHz;
    this.stepMs = 1000 / tickHz;
    this.stepSeconds = 1 / tickHz;
    this.maxSteps = Math.max(1, maxSteps | 0);
    this.maxFrameMs = maxFrameMs;
    this.accumulatorMs = 0;
    this.tick = 0;
    this.timeSeconds = 0;
    this.paused = false;
    this.timeScale = 1;
    this.droppedMs = 0;
    this.totalSteps = 0;
    this.slowFrames = 0;
  }
  setTimeScale(scale) {
    if (!(scale >= 0)) throw new RangeError("timeScale must not be negative");
    this.timeScale = scale;
    return this;
  }
  pause() {
    this.paused = true;
    return this;
  }
  resume() {
    this.paused = false;
    return this;
  }
  reset() {
    this.accumulatorMs = 0;
    this.tick = 0;
    this.timeSeconds = 0;
    this.droppedMs = 0;
    this.totalSteps = 0;
    this.slowFrames = 0;
    return this;
  }
  get alpha() {
    return clamp01(this.accumulatorMs / this.stepMs);
  }
  advance(elapsedMs, stepFn) {
    if (this.paused || !(elapsedMs > 0) || this.timeScale === 0) {
      return { steps: 0, alpha: this.alpha, tick: this.tick, droppedMs: 0 };
    }
    let frameMs = Math.min(elapsedMs, this.maxFrameMs) * this.timeScale;
    if (elapsedMs > this.maxFrameMs) this.droppedMs += elapsedMs - this.maxFrameMs;
    this.accumulatorMs += frameMs;
    let steps = 0;
    while (this.accumulatorMs >= this.stepMs - 1e-9 && steps < this.maxSteps) {
      stepFn(this.stepSeconds, this.tick);
      this.accumulatorMs = Math.max(0, this.accumulatorMs - this.stepMs);
      this.tick++;
      this.timeSeconds += this.stepSeconds;
      this.totalSteps++;
      steps++;
    }
    let droppedNow = 0;
    if (this.accumulatorMs >= this.stepMs) {
      droppedNow = this.accumulatorMs - (this.accumulatorMs % this.stepMs);
      this.droppedMs += droppedNow;
      this.accumulatorMs %= this.stepMs;
      this.slowFrames++;
    }
    return { steps, alpha: this.alpha, tick: this.tick, droppedMs: droppedNow };
  }
  runTicks(count, stepFn) {
    for (let i = 0; i < count; i++) {
      stepFn(this.stepSeconds, this.tick);
      this.tick++;
      this.timeSeconds += this.stepSeconds;
      this.totalSteps++;
    }
    return count;
  }
  stats() {
    return {
      tick: this.tick,
      timeSeconds: this.timeSeconds,
      totalSteps: this.totalSteps,
      droppedMs: this.droppedMs,
      slowFrames: this.slowFrames,
      alpha: this.alpha,
      paused: this.paused,
    };
  }
}

export const DEFAULT_BINDINGS = Object.freeze({
  up: ["ArrowUp", "KeyW"],
  down: ["ArrowDown", "KeyS"],
  left: ["ArrowLeft", "KeyA"],
  right: ["ArrowRight", "KeyD"],
  fire: ["Space", "KeyJ", "MouseLeft"],
  use: ["KeyE", "Enter"],
  cancel: ["Escape", "KeyQ"],
  strafeLeft: ["KeyQ"],
  strafeRight: ["KeyE"],
  turnLeft: ["ArrowLeft", "Comma"],
  turnRight: ["ArrowRight", "Period"],
  run: ["ShiftLeft", "ShiftRight"],
  pause: ["KeyP", "Escape"],
  confirm: ["Enter", "Space", "KeyZ"],
  back: ["Escape", "KeyX"],
  map: ["KeyM", "Tab"],
  inventory: ["KeyI"],
});

export class InputMap {
  constructor(bindings = DEFAULT_BINDINGS) {
    this.bindings = new Map();
    for (const [action, keys] of Object.entries(bindings)) this.bind(action, keys);
    this.down = new Set();
    this.pressedThisFrame = new Set();
    this.releasedThisFrame = new Set();
    this.frame = 0;
  }
  bind(action, keys) {
    this.bindings.set(action, [...keys]);
    return this;
  }
  addKey(action, key) {
    const keys = this.bindings.get(action) || [];
    if (!keys.includes(key)) keys.push(key);
    this.bindings.set(action, keys);
    return this;
  }
  removeKey(action, key) {
    const keys = this.bindings.get(action) || [];
    this.bindings.set(action, keys.filter((k) => k !== key));
    return this;
  }
  remap(action, key) {
    for (const [other, keys] of this.bindings) {
      if (other !== action) this.bindings.set(other, keys.filter((k) => k !== key));
    }
    return this.bind(action, [key]);
  }
  keysFor(action) {
    return [...(this.bindings.get(action) || [])];
  }
  actionForKey(key) {
    for (const [action, keys] of this.bindings) if (keys.includes(key)) return action;
    return null;
  }
  press(key) {
    if (!this.down.has(key)) this.pressedThisFrame.add(key);
    this.down.add(key);
    return this;
  }
  release(key) {
    if (this.down.delete(key)) this.releasedThisFrame.add(key);
    return this;
  }
  setKeys(keys) {
    const next = new Set(keys);
    for (const key of next) if (!this.down.has(key)) this.pressedThisFrame.add(key);
    for (const key of this.down) if (!next.has(key)) this.releasedThisFrame.add(key);
    this.down = next;
    return this;
  }
  clear() {
    this.down.clear();
    this.pressedThisFrame.clear();
    this.releasedThisFrame.clear();
    return this;
  }
  isDown(action) {
    return this.keysFor(action).some((key) => this.down.has(key));
  }
  justPressed(action) {
    return this.keysFor(action).some((key) => this.pressedThisFrame.has(key));
  }
  justReleased(action) {
    return this.keysFor(action).some((key) => this.releasedThisFrame.has(key));
  }
  axis(negativeAction, positiveAction) {
    return (this.isDown(positiveAction) ? 1 : 0) - (this.isDown(negativeAction) ? 1 : 0);
  }
  vector() {
    const x = this.axis("left", "right");
    const y = this.axis("up", "down");
    const len = Math.hypot(x, y);
    if (len === 0) return { x: 0, y: 0, magnitude: 0 };
    return { x: x / len, y: y / len, magnitude: 1 };
  }
  snapshot() {
    const actions = {};
    for (const action of this.bindings.keys()) {
      actions[action] = {
        down: this.isDown(action),
        pressed: this.justPressed(action),
        released: this.justReleased(action),
      };
    }
    return { frame: this.frame, keys: [...this.down], actions, vector: this.vector() };
  }
  endFrame() {
    this.pressedThisFrame.clear();
    this.releasedThisFrame.clear();
    this.frame++;
    return this;
  }
  toJSON() {
    return Object.fromEntries([...this.bindings].map(([a, k]) => [a, [...k]]));
  }
  static fromJSON(data) {
    return new InputMap(data);
  }
}

export function normalizePath(path) {
  const parts = [];
  for (const part of String(path).split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return "/" + parts.join("/");
}

export class MemoryVfs {
  constructor({ quotaBytes = 1024 * 1024 } = {}) {
    this.files = new Map();
    this.quotaBytes = quotaBytes;
    this.writes = 0;
    this.reads = 0;
  }
  get usedBytes() {
    let total = 0;
    for (const data of this.files.values()) total += data.length;
    return total;
  }
  write(path, data) {
    const key = normalizePath(path);
    const bytes = typeof data === "string" ? new TextEncoder().encode(data) : new Uint8Array(data);
    const previous = this.files.get(key);
    const projected = this.usedBytes - (previous ? previous.length : 0) + bytes.length;
    if (projected > this.quotaBytes) throw new RangeError(`vfs quota exceeded writing ${key}`);
    this.files.set(key, bytes);
    this.writes++;
    return bytes.length;
  }
  read(path) {
    const key = normalizePath(path);
    const data = this.files.get(key);
    if (!data) return null;
    this.reads++;
    return new Uint8Array(data);
  }
  readText(path) {
    const data = this.read(path);
    return data ? new TextDecoder().decode(data) : null;
  }
  writeJson(path, value) {
    return this.write(path, JSON.stringify(value));
  }
  readJson(path, fallback = null) {
    const text = this.readText(path);
    if (text === null) return fallback;
    return JSON.parse(text);
  }
  exists(path) {
    return this.files.has(normalizePath(path));
  }
  delete(path) {
    return this.files.delete(normalizePath(path));
  }
  list(prefix = "/") {
    const base = normalizePath(prefix);
    const out = [];
    for (const key of this.files.keys()) {
      if (base === "/" || key === base || key.startsWith(base + "/")) out.push(key);
    }
    return out.sort();
  }
  stat(path) {
    const key = normalizePath(path);
    const data = this.files.get(key);
    if (!data) return null;
    return { path: key, size: data.length, checksum: checksumToHex(fnv1a(data)) };
  }
  copy(from, to) {
    const data = this.read(from);
    if (!data) return false;
    this.write(to, data);
    return true;
  }
  rename(from, to) {
    if (!this.copy(from, to)) return false;
    return this.delete(from);
  }
  clear(prefix = "/") {
    let removed = 0;
    for (const key of this.list(prefix)) if (this.files.delete(key)) removed++;
    return removed;
  }
  snapshot() {
    const out = {};
    for (const [key, data] of this.files) out[key] = [...data];
    return { quotaBytes: this.quotaBytes, files: out };
  }
  restore(snapshot) {
    this.files.clear();
    this.quotaBytes = snapshot.quotaBytes ?? this.quotaBytes;
    for (const [key, data] of Object.entries(snapshot.files || {})) {
      this.files.set(normalizePath(key), new Uint8Array(data));
    }
    return this;
  }
}

export const STAMP_TIERS = Object.freeze([
  { min: 50000, stamp: "LEGENDARY ANDAGI", color: 14 },
  { min: 20000, stamp: "GOLDEN PAW", color: 14 },
  { min: 10000, stamp: "CLOUD MASTER", color: 11 },
  { min: 5000, stamp: "SATA STAR", color: 13 },
  { min: 2000, stamp: "PAW FRIEND", color: 10 },
  { min: 500, stamp: "NICE TRY", color: 15 },
  { min: 0, stamp: "GAME OVER", color: 12 },
]);
export function stampForScore(score) {
  for (const tier of STAMP_TIERS) if (score >= tier.min) return { ...tier };
  return { ...STAMP_TIERS[STAMP_TIERS.length - 1] };
}

export class HighScores {
  constructor(vfs = new MemoryVfs(), { path = "/games/highscores.json", keepPerGame = 10 } = {}) {
    this.vfs = vfs;
    this.path = path;
    this.keepPerGame = keepPerGame;
    this.tables = new Map();
    this.load();
  }
  load() {
    const data = this.vfs.readJson(this.path, null);
    this.tables.clear();
    if (data && typeof data === "object") {
      for (const [game, entries] of Object.entries(data)) {
        if (Array.isArray(entries)) this.tables.set(game, entries.map((e) => this.cleanEntry(e)));
      }
    }
    for (const game of this.tables.keys()) this.sortTable(game);
    return this;
  }
  save() {
    const data = {};
    for (const [game, entries] of this.tables) data[game] = entries;
    this.vfs.writeJson(this.path, data);
    return this;
  }
  cleanEntry(entry) {
    return {
      name: String(entry.name || "OSAKA").slice(0, 16),
      score: Math.max(0, Math.floor(entry.score || 0)),
      detail: String(entry.detail || "").slice(0, 64),
      at: Math.floor(entry.at || 0),
      stamp: stampForScore(Math.max(0, Math.floor(entry.score || 0))).stamp,
    };
  }
  sortTable(game) {
    const entries = this.tables.get(game) || [];
    entries.sort((a, b) => b.score - a.score || a.at - b.at || a.name.localeCompare(b.name));
    this.tables.set(game, entries.slice(0, this.keepPerGame));
    return this.tables.get(game);
  }
  qualifies(game, score) {
    const entries = this.tables.get(game) || [];
    if (entries.length < this.keepPerGame) return score > 0;
    return score > entries[entries.length - 1].score;
  }
  add(game, entry, { save = true } = {}) {
    const clean = this.cleanEntry(entry);
    const entries = this.tables.get(game) || [];
    entries.push(clean);
    this.tables.set(game, entries);
    this.sortTable(game);
    const rank = this.tables.get(game).indexOf(clean);
    if (save) this.save();
    return { rank: rank >= 0 ? rank + 1 : -1, entry: clean, stamp: stampForScore(clean.score) };
  }
  top(game, count = 10) {
    return (this.tables.get(game) || []).slice(0, count).map((e, i) => ({ rank: i + 1, ...e }));
  }
  best(game) {
    const entries = this.tables.get(game) || [];
    return entries.length ? { ...entries[0] } : null;
  }
  games() {
    return [...this.tables.keys()].sort();
  }
  clear(game = null) {
    if (game) this.tables.delete(game);
    else this.tables.clear();
    this.save();
    return this;
  }
  rankOf(game, score) {
    const entries = this.tables.get(game) || [];
    let rank = 1;
    for (const entry of entries) if (entry.score > score) rank++;
    return rank;
  }
}

export class SaveSlots {
  constructor(vfs = new MemoryVfs(), { prefix = "/games/saves", version = 1 } = {}) {
    this.vfs = vfs;
    this.prefix = prefix;
    this.version = version;
  }
  slotPath(game, slot) {
    const safeGame = String(game).replace(/[^a-z0-9_-]/gi, "_");
    const safeSlot = String(slot).replace(/[^a-z0-9_-]/gi, "_");
    return `${this.prefix}/${safeGame}/${safeSlot}.json`;
  }
  save(game, slot, state, meta = {}) {
    const body = JSON.stringify(state);
    const record = {
      version: this.version,
      game,
      slot: String(slot),
      savedAt: Math.floor(meta.savedAt || 0),
      label: String(meta.label || ""),
      checksum: checksumHex(body),
      body,
    };
    this.vfs.writeJson(this.slotPath(game, slot), record);
    return { path: this.slotPath(game, slot), checksum: record.checksum, bytes: body.length };
  }
  load(game, slot) {
    const record = this.vfs.readJson(this.slotPath(game, slot), null);
    if (!record) return null;
    if (record.version !== this.version) throw new Error(`save version mismatch: ${record.version}`);
    if (checksumHex(record.body) !== record.checksum) throw new Error("save checksum mismatch, file is corrupt");
    return { state: JSON.parse(record.body), label: record.label, savedAt: record.savedAt, checksum: record.checksum };
  }
  exists(game, slot) {
    return this.vfs.exists(this.slotPath(game, slot));
  }
  delete(game, slot) {
    return this.vfs.delete(this.slotPath(game, slot));
  }
  list(game) {
    const base = `${this.prefix}/${String(game).replace(/[^a-z0-9_-]/gi, "_")}`;
    return this.vfs.list(base).map((path) => {
      const record = this.vfs.readJson(path, null);
      return {
        path,
        slot: record ? record.slot : path.split("/").pop().replace(/\.json$/, ""),
        label: record ? record.label : "",
        savedAt: record ? record.savedAt : 0,
      };
    });
  }
}

export const SFX_CUES = Object.freeze({
  pickup: { notes: [76, 81, 88], step: 0.07, waveform: "triangle", velocity: 90 },
  sata: { notes: [72, 76, 79, 84, 79, 84], step: 0.09, waveform: "triangle", velocity: 96 },
  shoot: { notes: [88, 76, 64], step: 0.035, waveform: "square", velocity: 80 },
  hit: { notes: [55, 50], step: 0.06, waveform: "sawtooth", velocity: 90 },
  hurt: { notes: [64, 60, 55], step: 0.09, waveform: "square", velocity: 92 },
  door: { notes: [48, 55, 60], step: 0.11, waveform: "triangle", velocity: 84 },
  levelup: { notes: [72, 76, 79, 84, 88, 91], step: 0.09, waveform: "triangle", velocity: 100 },
  quest: { notes: [79, 84, 88, 84], step: 0.1, waveform: "triangle", velocity: 94 },
  coin: { notes: [91, 96], step: 0.06, waveform: "square", velocity: 78 },
  gameover: { notes: [72, 69, 65, 60, 55], step: 0.22, waveform: "triangle", velocity: 92 },
  win: { notes: [72, 76, 79, 84, 79, 84, 88, 91], step: 0.11, waveform: "triangle", velocity: 100 },
  jump: { notes: [60, 67, 72], step: 0.05, waveform: "square", velocity: 76 },
  explosion: { notes: [40, 36, 31, 28], step: 0.08, waveform: "sawtooth", velocity: 110 },
  dialog: { notes: [84], step: 0.05, waveform: "triangle", velocity: 60 },
  select: { notes: [79, 84], step: 0.05, waveform: "square", velocity: 70 },
  denied: { notes: [58, 58], step: 0.09, waveform: "square", velocity: 80 },
});

export class SfxBank {
  constructor() {
    this.queue = [];
    this.time = 0;
    this.played = [];
  }
  cueEvents(name, atTime = 0) {
    const cue = SFX_CUES[name];
    if (!cue) throw new RangeError(`unknown sfx cue: ${name}`);
    return cue.notes.map((midi, i) => ({
      cue: name,
      midi,
      freq: midiToFreq(midi),
      at: atTime + i * cue.step,
      duration: cue.step * 1.8,
      velocity: cue.velocity,
      waveform: cue.waveform,
    }));
  }
  schedule(name, delaySeconds = 0) {
    const events = this.cueEvents(name, this.time + delaySeconds);
    for (const event of events) this.queue.push(event);
    this.queue.sort((a, b) => a.at - b.at);
    return events.length;
  }
  update(dt) {
    this.time += dt;
    const due = [];
    while (this.queue.length && this.queue[0].at <= this.time) {
      const event = this.queue.shift();
      due.push(event);
      this.played.push(event);
    }
    return due;
  }
  pending() {
    return this.queue.length;
  }
  clear() {
    this.queue.length = 0;
    return this;
  }
  renderCue(name, sampleRate = 22050) {
    const events = this.cueEvents(name, 0);
    const totalSeconds = events.length ? events[events.length - 1].at + events[events.length - 1].duration + 0.15 : 0.1;
    const length = Math.ceil(totalSeconds * sampleRate);
    const out = new Float32Array(length);
    for (const event of events) {
      const synth = new WavetableSynth({
        sampleRate,
        waveform: event.waveform,
        cutoff: 3600,
        envelope: { attack: 0.005, decay: 0.08, sustain: 0.5, release: 0.12 },
      });
      synth.noteOn(event.midi, event.velocity);
      const noteSamples = Math.ceil((event.duration + 0.15) * sampleRate);
      const rendered = synth.render(noteSamples);
      synth.allNotesOff();
      const offset = Math.floor(event.at * sampleRate);
      for (let i = 0; i < rendered.length && offset + i < length; i++) {
        out[offset + i] += rendered[i] * 0.6;
      }
    }
    let peak = 0;
    for (const sample of out) peak = Math.max(peak, Math.abs(sample));
    if (peak > 0.95) {
      const gain = 0.95 / peak;
      for (let i = 0; i < out.length; i++) out[i] *= gain;
    }
    return { samples: out, sampleRate, seconds: totalSeconds, peak: Math.min(peak, 0.95) };
  }
  jingleForScale(rootMidi = 72, scaleName = "major", count = 8) {
    const notes = scaleNotes(rootMidi, scaleName, 2);
    const picked = [];
    for (let i = 0; i < count; i++) picked.push(notes[(i * 2) % notes.length]);
    return picked.map((midi, i) => ({ midi, freq: midiToFreq(midi), at: i * 0.12 }));
  }
}

export class Cooldown {
  constructor(duration) {
    this.duration = duration;
    this.remaining = 0;
  }
  get ready() {
    return this.remaining <= 0;
  }
  get fraction() {
    return this.duration > 0 ? clamp01(1 - this.remaining / this.duration) : 1;
  }
  trigger(duration = this.duration) {
    this.duration = duration;
    this.remaining = duration;
    return this;
  }
  update(dt) {
    this.remaining = Math.max(0, this.remaining - dt);
    return this.ready;
  }
  tryUse(duration = this.duration) {
    if (!this.ready) return false;
    this.trigger(duration);
    return true;
  }
  reset() {
    this.remaining = 0;
    return this;
  }
}

export class StateMachine {
  constructor(initial, transitions = {}) {
    this.state = initial;
    this.transitions = transitions;
    this.timeInState = 0;
    this.history = [initial];
    this.listeners = [];
  }
  can(to) {
    const allowed = this.transitions[this.state];
    return !allowed || allowed.includes(to);
  }
  go(to, force = false) {
    if (!force && !this.can(to)) return false;
    const from = this.state;
    this.state = to;
    this.timeInState = 0;
    this.history.push(to);
    for (const listener of this.listeners) listener(from, to);
    return true;
  }
  update(dt) {
    this.timeInState += dt;
    return this.state;
  }
  onChange(listener) {
    this.listeners.push(listener);
    return this;
  }
  is(...states) {
    return states.includes(this.state);
  }
}

const stampFont = new BitmapFont();
export function drawCloud(fb, x, y, scale = 1, color = 15, shade = 11) {
  const s = Math.max(0.4, scale);
  let drawn = 0;
  drawn += fillCircle(fb, x, y, 10 * s, shade);
  drawn += fillCircle(fb, x + 12 * s, y - 5 * s, 13 * s, color);
  drawn += fillCircle(fb, x + 26 * s, y, 10 * s, shade);
  drawn += fillRect(fb, x - 9 * s, y, 44 * s, 8 * s, color);
  drawn += fillCircle(fb, x + 8 * s, y - 3 * s, 4 * s, 15);
  return drawn;
}
export function drawSataAndagi(fb, x, y, radius = 8) {
  let drawn = 0;
  drawn += fillCircle(fb, x, y, radius, 6);
  drawn += fillCircle(fb, x - radius * 0.3, y - radius * 0.35, radius * 0.55, 14);
  drawn += fillCircle(fb, x - radius * 0.45, y - radius * 0.5, Math.max(1, radius * 0.22), 15);
  drawn += drawCircle(fb, x, y, radius, 4);
  for (const [dx, dy] of [[-0.2, 0.25], [0.35, 0.1], [0.1, -0.15], [-0.45, -0.05]]) {
    drawn += fillCircle(fb, x + dx * radius, y + dy * radius, Math.max(1, radius * 0.13), 4);
  }
  return drawn;
}
export function drawPaw(fb, x, y, scale = 1, color = 13) {
  const s = Math.max(0.4, scale);
  let drawn = 0;
  drawn += fillCircle(fb, x, y + 5 * s, 7 * s, color);
  for (const [dx, dy] of [[-10, -3], [-4, -8], [3, -8], [10, -3]]) {
    drawn += fillCircle(fb, x + dx * s, y + dy * s, 3.4 * s, color);
  }
  return drawn;
}
export function drawStamp(fb, cx, cy, text, { color = 12, scale = 2, subtext = "" } = {}) {
  const label = String(text).toUpperCase();
  const measured = stampFont.measureText(label, scale);
  const width = measured.width + 36;
  const height = measured.height + (subtext ? 34 : 24);
  const x = Math.round(cx - width / 2);
  const y = Math.round(cy - height / 2);
  let drawn = 0;
  drawn += drawRoundedRect(fb, x, y, width, height, 8, color, null);
  drawn += drawRoundedRect(fb, x + 3, y + 3, width - 6, height - 6, 6, color, null);
  drawn += stampFont.drawText(fb, label, cx, y + 12, { color, scale, align: "center" });
  if (subtext) {
    drawn += stampFont.drawText(fb, String(subtext).toUpperCase(), cx, y + 12 + measured.height + 6, {
      color, scale: 1, align: "center",
    });
  }
  drawn += drawPaw(fb, x + 14, y + height - 12, 0.55, color);
  drawn += drawPaw(fb, x + width - 14, y + 12, 0.55, color);
  return { drawn, x, y, width, height };
}
export function drawGameOverStamp(fb, score, detail = "") {
  const stamp = stampForScore(score);
  const cx = Math.floor(fb.width / 2);
  const cy = Math.floor(fb.height / 2);
  for (let i = 0; i < 5; i++) drawCloud(fb, 40 + i * (fb.width / 5), 34 + (i % 2) * 22, 0.9, 15, 11);
  const result = drawStamp(fb, cx, cy, stamp.stamp, {
    color: stamp.color,
    scale: 3,
    subtext: `SCORE ${score}${detail ? "  " + detail : ""}`,
  });
  drawSataAndagi(fb, cx - result.width / 2 - 26, cy + 10, 13);
  drawSataAndagi(fb, cx + result.width / 2 + 26, cy - 8, 10);
  return { ...result, stamp };
}
export function drawHearts(fb, x, y, hp, maxHp, perHeart = 25) {
  const hearts = Math.ceil(maxHp / perHeart);
  let drawn = 0;
  for (let i = 0; i < hearts; i++) {
    const hx = x + i * 16;
    const filled = hp > i * perHeart;
    const half = filled && hp <= i * perHeart + perHeart / 2;
    const color = filled ? 12 : 8;
    drawn += fillCircle(fb, hx + 4, y + 4, 4, color);
    drawn += fillCircle(fb, hx + 10, y + 4, 4, color);
    for (let row = 0; row < 7; row++) {
      const inset = Math.floor(row * 0.9);
      drawn += fb.hLine(hx + 1 + inset, y + 6 + row, 13 - inset * 2, half && row > 3 ? 8 : color);
    }
  }
  return drawn;
}
export function drawBar(fb, x, y, width, height, fraction, fillColor, backColor = 8, borderColor = 15) {
  let drawn = 0;
  drawn += fillRect(fb, x, y, width, height, backColor);
  const inner = Math.round((width - 2) * clamp01(fraction));
  if (inner > 0) drawn += fillRect(fb, x + 1, y + 1, inner, height - 2, fillColor);
  drawn += drawLine(fb, x, y, x + width - 1, y, borderColor);
  drawn += drawLine(fb, x, y + height - 1, x + width - 1, y + height - 1, borderColor);
  drawn += drawLine(fb, x, y, x, y + height - 1, borderColor);
  drawn += drawLine(fb, x + width - 1, y, x + width - 1, y + height - 1, borderColor);
  return drawn;
}
