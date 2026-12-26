import { SeededRng, checksumNumbers, clamp } from "./math.mjs";
export class FixedTimestepLoop {
  constructor(options = {}) {
    this.stepHz = options.stepHz ?? 60;
    this.stepDt = 1 / this.stepHz;
    this.maxFrameTime = options.maxFrameTime ?? 0.25;
    this.maxStepsPerFrame = options.maxStepsPerFrame ?? 5;
    this.accumulator = 0;
    this.tick = 0;
    this.time = 0;
    this.alpha = 0;
    this.timeScale = options.timeScale ?? 1;
    this.paused = false;
    this.droppedTime = 0;
    this.onStep = options.onStep ?? null;
    this.onRender = options.onRender ?? null;
  }
  advance(frameDt) {
    if (frameDt < 0) throw new Error("frame dt must be non-negative");
    if (this.paused) {
      this.alpha = this.accumulator / this.stepDt;
      if (this.onRender) this.onRender(this.alpha, 0);
      return { steps: 0, alpha: this.alpha, dropped: 0 };
    }
    let scaled = frameDt * this.timeScale;
    let dropped = 0;
    if (scaled > this.maxFrameTime) {
      dropped = scaled - this.maxFrameTime;
      this.droppedTime += dropped;
      scaled = this.maxFrameTime;
    }
    this.accumulator += scaled;
    let steps = 0;
    while (this.accumulator >= this.stepDt && steps < this.maxStepsPerFrame) {
      this.tick += 1;
      this.time += this.stepDt;
      if (this.onStep) this.onStep(this.stepDt, this.tick, this.time);
      this.accumulator -= this.stepDt;
      steps += 1;
    }
    if (this.accumulator >= this.stepDt) {
      const excess = this.accumulator - (this.accumulator % this.stepDt);
      this.droppedTime += excess;
      dropped += excess;
      this.accumulator %= this.stepDt;
    }
    this.alpha = this.accumulator / this.stepDt;
    if (this.onRender) this.onRender(this.alpha, frameDt);
    return { steps, alpha: this.alpha, dropped };
  }
  stepOnce() {
    this.tick += 1;
    this.time += this.stepDt;
    if (this.onStep) this.onStep(this.stepDt, this.tick, this.time);
    return this.tick;
  }
  runTicks(count) {
    for (let i = 0; i < count; i++) this.stepOnce();
    return this.tick;
  }
  pause() { this.paused = true; }
  resume() { this.paused = false; }
  setTimeScale(scale) {
    this.timeScale = clamp(scale, 0, 8);
    return this.timeScale;
  }
  reset() {
    this.accumulator = 0;
    this.tick = 0;
    this.time = 0;
    this.alpha = 0;
    this.droppedTime = 0;
  }
  serialize() {
    return {
      stepHz: this.stepHz, tick: this.tick, time: this.time,
      accumulator: this.accumulator, timeScale: this.timeScale,
      droppedTime: this.droppedTime,
    };
  }
  restore(data) {
    this.tick = data.tick ?? 0;
    this.time = data.time ?? 0;
    this.accumulator = data.accumulator ?? 0;
    this.timeScale = data.timeScale ?? 1;
    this.droppedTime = data.droppedTime ?? 0;
    this.alpha = this.accumulator / this.stepDt;
  }
}
export class DeterministicSim {
  constructor(options = {}) {
    this.rng = new SeededRng(options.seed ?? 1);
    this.loop = new FixedTimestepLoop(options);
    this.inputs = new Map();
    this.checksums = new Map();
    this.stepFn = options.stepFn ?? null;
    this.checksumFn = options.checksumFn ?? null;
    this.loop.onStep = (dt, tick) => {
      const input = this.inputs.get(tick) ?? null;
      if (this.stepFn) this.stepFn(dt, tick, input, this.rng);
      if (this.checksumFn) this.checksums.set(tick, this.checksumFn(tick));
    };
  }
  recordInput(tick, input) {
    this.inputs.set(tick, input);
  }
  advance(frameDt) {
    return this.loop.advance(frameDt);
  }
  runTicks(count, inputForTick = null) {
    for (let i = 0; i < count; i++) {
      const nextTick = this.loop.tick + 1;
      if (inputForTick) this.recordInput(nextTick, inputForTick(nextTick));
      this.loop.stepOnce();
    }
    return this.loop.tick;
  }
  checksumAt(tick) {
    return this.checksums.get(tick) ?? null;
  }
  verifyChecksums(expected) {
    const mismatches = [];
    for (const [tick, checksum] of Object.entries(expected)) {
      const actual = this.checksums.get(Number(tick));
      if (actual !== checksum) mismatches.push({ tick: Number(tick), expected: checksum, actual });
    }
    return mismatches;
  }
  exportReplay() {
    return {
      version: 1,
      seed: this.rng.serialize(),
      stepHz: this.loop.stepHz,
      ticks: this.loop.tick,
      inputs: [...this.inputs.entries()].sort((a, b) => a[0] - b[0]),
      checksums: Object.fromEntries(this.checksums),
    };
  }
}
export function interpolate(prev, current, alpha) {
  return prev + (current - prev) * alpha;
}
export class SnapshotBuffer {
  constructor(capacity = 128) {
    this.capacity = capacity;
    this.snapshots = [];
  }
  push(tick, state) {
    this.snapshots.push({ tick, state });
    if (this.snapshots.length > this.capacity) this.snapshots.shift();
  }
  get(tick) {
    return this.snapshots.find((s) => s.tick === tick)?.state ?? null;
  }
  latest() {
    return this.snapshots.length > 0 ? this.snapshots[this.snapshots.length - 1] : null;
  }
  interpolateAt(tickFloat, lerpFn) {
    if (this.snapshots.length === 0) return null;
    const sorted = [...this.snapshots].sort((a, b) => a.tick - b.tick);
    if (tickFloat <= sorted[0].tick) return sorted[0].state;
    const last = sorted[sorted.length - 1];
    if (tickFloat >= last.tick) return last.state;
    for (let i = 0; i < sorted.length - 1; i++) {
      const a = sorted[i];
      const b = sorted[i + 1];
      if (tickFloat >= a.tick && tickFloat <= b.tick) {
        const t = (tickFloat - a.tick) / (b.tick - a.tick);
        return lerpFn(a.state, b.state, t);
      }
    }
    return last.state;
  }
  clear() { this.snapshots = []; }
  get size() { return this.snapshots.length; }
}
export class SaveGame {
  constructor(options = {}) {
    this.version = options.version ?? 1;
    this.migrations = new Map();
    this.slots = new Map();
  }
  registerMigration(fromVersion, fn) {
    this.migrations.set(fromVersion, fn);
  }
  createSave(state, meta = {}) {
    const payload = {
      version: this.version,
      savedAtTick: meta.tick ?? null,
      meta: { ...meta },
      state,
    };
    payload.checksum = this.computeChecksum(payload);
    return payload;
  }
  computeChecksum(payload) {
    const text = JSON.stringify({ version: payload.version, state: payload.state });
    const nums = [];
    for (let i = 0; i < text.length; i++) nums.push(text.charCodeAt(i));
    return checksumNumbers(nums);
  }
  verify(payload) {
    if (!payload || typeof payload !== "object") return { ok: false, error: "not an object" };
    if (payload.version === undefined) return { ok: false, error: "missing version" };
    if (payload.checksum !== undefined) {
      const expected = this.computeChecksum(payload);
      if (expected !== payload.checksum) return { ok: false, error: "checksum mismatch" };
    }
    return { ok: true };
  }
  migrate(payload) {
    let current = payload;
    let guard = 0;
    while (current.version < this.version && guard < 64) {
      const fn = this.migrations.get(current.version);
      if (!fn) throw new Error(`no migration from save version ${current.version}`);
      current = fn(current);
      guard += 1;
    }
    if (current.version !== this.version) {
      throw new Error(`unsupported save version: ${current.version}`);
    }
    return current;
  }
  saveToSlot(slot, state, meta = {}) {
    const payload = this.createSave(state, meta);
    this.slots.set(slot, JSON.stringify(payload));
    return payload;
  }
  loadFromSlot(slot) {
    const raw = this.slots.get(slot);
    if (!raw) return null;
    const payload = JSON.parse(raw);
    const check = this.verify(payload);
    if (!check.ok) throw new Error(`corrupt save in slot ${slot}: ${check.error}`);
    return this.migrate(payload);
  }
  hasSlot(slot) { return this.slots.has(slot); }
  deleteSlot(slot) { return this.slots.delete(slot); }
  listSlots() {
    return [...this.slots.entries()].map(([slot, raw]) => {
      const payload = JSON.parse(raw);
      return { slot, version: payload.version, meta: payload.meta ?? {} };
    });
  }
  exportSlot(slot) {
    return this.slots.get(slot) ?? null;
  }
  importSlot(slot, raw) {
    const payload = JSON.parse(raw);
    const check = this.verify(payload);
    if (!check.ok) throw new Error(`corrupt imported save: ${check.error}`);
    this.slots.set(slot, raw);
    return payload;
  }
}
export function serializeEngineState(parts) {
  const out = { version: 1 };
  for (const [key, value] of Object.entries(parts)) {
    if (value && typeof value.serialize === "function") out[key] = value.serialize();
    else out[key] = value;
  }
  return out;
}
export class Timer {
  constructor(duration, options = {}) {
    this.duration = duration;
    this.elapsed = 0;
    this.loop = options.loop ?? false;
    this.onComplete = options.onComplete ?? null;
    this.running = options.autoStart ?? true;
    this.completions = 0;
  }
  get remaining() { return Math.max(0, this.duration - this.elapsed); }
  get progress() { return this.duration <= 0 ? 1 : clamp(this.elapsed / this.duration, 0, 1); }
  get done() { return !this.loop && this.elapsed >= this.duration; }
  update(dt) {
    if (!this.running || this.done) return false;
    this.elapsed += dt;
    if (this.elapsed >= this.duration) {
      this.completions += 1;
      if (this.onComplete) this.onComplete(this);
      if (this.loop) {
        this.elapsed %= this.duration;
        return true;
      }
      this.elapsed = this.duration;
      return false;
    }
    return true;
  }
  reset() {
    this.elapsed = 0;
    this.completions = 0;
  }
  start() { this.running = true; }
  stop() { this.running = false; }
}
export class TimerManager {
  constructor() { this.timers = new Map(); }
  add(name, timer) {
    this.timers.set(name, timer);
    return timer;
  }
  after(name, seconds, onComplete) {
    return this.add(name, new Timer(seconds, { onComplete }));
  }
  every(name, seconds, onComplete) {
    return this.add(name, new Timer(seconds, { onComplete, loop: true }));
  }
  get(name) { return this.timers.get(name) ?? null; }
  remove(name) { return this.timers.delete(name); }
  update(dt) {
    for (const [name, timer] of [...this.timers]) {
      timer.update(dt);
      if (timer.done) this.timers.delete(name);
    }
  }
  clear() { this.timers.clear(); }
  get size() { return this.timers.size; }
}
