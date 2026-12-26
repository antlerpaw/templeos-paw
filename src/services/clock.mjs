export class ClockError extends Error {
  constructor(message, code = "ECLOCK") {
    super(message);
    this.name = "ClockError";
    this.code = code;
  }
}
function assertFinite(value, label) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new ClockError(`${label} must be a finite number`, "EINVAL");
  }
  return value;
}
function assertNonNegative(value, label) {
  assertFinite(value, label);
  if (value < 0) {
    throw new ClockError(`${label} must not be negative`, "EINVAL");
  }
  return value;
}
export class VirtualClock {
  #now;
  #timers = new Map();
  #nextId = 1;
  #sequence = 0;
  #listeners = new Set();
  #firing = false;
  constructor(startMs = 0) {
    this.#now = assertFinite(startMs, "startMs");
  }
  now() {
    return this.#now;
  }
  date() {
    return new Date(this.#now);
  }
  iso() {
    return new Date(this.#now).toISOString();
  }
  get pendingCount() {
    let count = 0;
    for (const timer of this.#timers.values()) {
      if (!timer.cancelled) count += 1;
    }
    return count;
  }
  onTick(listener) {
    if (typeof listener !== "function") {
      throw new ClockError("listener must be a function", "EINVAL");
    }
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }
  schedule(delayMs, callback, options = {}) {
    assertNonNegative(delayMs, "delayMs");
    if (typeof callback !== "function") {
      throw new ClockError("callback must be a function", "EINVAL");
    }
    const id = this.#nextId++;
    const timer = {
      id,
      due: this.#now + delayMs,
      callback,
      interval: null,
      tag: options.tag ?? null,
      sequence: this.#sequence++,
      cancelled: false,
      createdAt: this.#now,
    };
    this.#timers.set(id, timer);
    return id;
  }
  scheduleAt(atMs, callback, options = {}) {
    assertFinite(atMs, "atMs");
    return this.schedule(Math.max(0, atMs - this.#now), callback, options);
  }
  every(intervalMs, callback, options = {}) {
    assertFinite(intervalMs, "intervalMs");
    if (intervalMs <= 0) {
      throw new ClockError("intervalMs must be positive", "EINVAL");
    }
    if (typeof callback !== "function") {
      throw new ClockError("callback must be a function", "EINVAL");
    }
    const firstDelay = options.immediate ? 0 : intervalMs;
    const id = this.#nextId++;
    const timer = {
      id,
      due: this.#now + firstDelay,
      callback,
      interval: intervalMs,
      tag: options.tag ?? null,
      sequence: this.#sequence++,
      cancelled: false,
      createdAt: this.#now,
      fires: 0,
      maxFires: options.maxFires ?? Infinity,
    };
    if (!(timer.maxFires > 0)) {
      throw new ClockError("maxFires must be positive", "EINVAL");
    }
    this.#timers.set(id, timer);
    return id;
  }
  cancel(id) {
    const timer = this.#timers.get(id);
    if (!timer || timer.cancelled) return false;
    timer.cancelled = true;
    this.#timers.delete(id);
    return true;
  }
  cancelByTag(tag) {
    let cancelled = 0;
    for (const timer of [...this.#timers.values()]) {
      if (timer.tag === tag && this.cancel(timer.id)) cancelled += 1;
    }
    return cancelled;
  }
  has(id) {
    const timer = this.#timers.get(id);
    return Boolean(timer && !timer.cancelled);
  }
  timeUntil(id) {
    const timer = this.#timers.get(id);
    if (!timer || timer.cancelled) return null;
    return Math.max(0, timer.due - this.#now);
  }
  nextDue() {
    let best = null;
    for (const timer of this.#timers.values()) {
      if (timer.cancelled) continue;
      if (best === null || timer.due < best) best = timer.due;
    }
    return best;
  }
  listTimers() {
    return [...this.#timers.values()]
      .filter((timer) => !timer.cancelled)
      .sort((a, b) => a.due - b.due || a.sequence - b.sequence)
      .map((timer) => ({
        id: timer.id,
        due: timer.due,
        inMs: Math.max(0, timer.due - this.#now),
        interval: timer.interval,
        tag: timer.tag,
        createdAt: timer.createdAt,
      }));
  }
  #earliestDue(limit) {
    let best = null;
    for (const timer of this.#timers.values()) {
      if (timer.cancelled || timer.due > limit) continue;
      if (
        best === null ||
        timer.due < best.due ||
        (timer.due === best.due && timer.sequence < best.sequence)
      ) {
        best = timer;
      }
    }
    return best;
  }
  advance(deltaMs) {
    assertNonNegative(deltaMs, "deltaMs");
    if (this.#firing) {
      throw new ClockError("cannot advance clock from inside a timer callback", "EBUSY");
    }
    const target = this.#now + deltaMs;
    const fired = [];
    this.#firing = true;
    try {
      for (;;) {
        const timer = this.#earliestDue(target);
        if (!timer) break;
        this.#now = timer.due;
        if (timer.interval === null) {
          this.#timers.delete(timer.id);
        } else {
          timer.fires += 1;
          if (timer.fires >= timer.maxFires) {
            this.#timers.delete(timer.id);
          } else {
            timer.due += timer.interval;
            timer.sequence = this.#sequence++;
          }
        }
        fired.push(timer.id);
        timer.callback({ id: timer.id, now: this.#now, tag: timer.tag });
      }
    } finally {
      this.#firing = false;
    }
    this.#now = target;
    for (const listener of [...this.#listeners]) {
      listener({ now: this.#now, fired: [...fired] });
    }
    return fired;
  }
  advanceTo(atMs) {
    assertFinite(atMs, "atMs");
    if (atMs < this.#now) {
      throw new ClockError("cannot move clock backwards", "EINVAL");
    }
    return this.advance(atMs - this.#now);
  }
  advanceToNext() {
    const due = this.nextDue();
    if (due === null) return null;
    const fired = this.advance(Math.max(0, due - this.#now));
    return { now: this.#now, fired };
  }
  runUntilIdle(maxSteps = 10000) {
    let steps = 0;
    let totalFired = 0;
    while (this.pendingCount > 0) {
      if (steps >= maxSteps) {
        throw new ClockError("runUntilIdle exceeded maxSteps", "ELOOP");
      }
      const result = this.advanceToNext();
      totalFired += result.fired.length;
      steps += 1;
    }
    return { steps, totalFired, now: this.#now };
  }
  sleep(delayMs) {
    return new Promise((resolve) => {
      this.schedule(delayMs, () => resolve(this.#now));
    });
  }
  clear() {
    const count = this.pendingCount;
    this.#timers.clear();
    return count;
  }
  snapshot() {
    return {
      now: this.#now,
      pending: this.listTimers(),
      nextId: this.#nextId,
    };
  }
}
export function formatDuration(ms) {
  assertFinite(ms, "ms");
  const sign = ms < 0 ? "-" : "";
  let rest = Math.abs(Math.round(ms));
  const days = Math.floor(rest / 86400000);
  rest -= days * 86400000;
  const hours = Math.floor(rest / 3600000);
  rest -= hours * 3600000;
  const minutes = Math.floor(rest / 60000);
  rest -= minutes * 60000;
  const seconds = Math.floor(rest / 1000);
  const millis = rest - seconds * 1000;
  const parts = [];
  if (days > 0) parts.push(`${days}d`);
  if (hours > 0) parts.push(`${hours}h`);
  if (minutes > 0) parts.push(`${minutes}m`);
  if (seconds > 0 || parts.length === 0) {
    if (millis > 0 && days === 0 && hours === 0 && minutes === 0) {
      parts.push(`${seconds}.${String(millis).padStart(3, "0")}s`);
    } else {
      parts.push(`${seconds}s`);
    }
  } else if (millis > 0 && parts.length === 0) {
    parts.push(`${millis}ms`);
  }
  return sign + parts.join(" ");
}
const DURATION_UNITS = new Map([
  ["ms", 1],
  ["msec", 1],
  ["s", 1000],
  ["sec", 1000],
  ["second", 1000],
  ["seconds", 1000],
  ["m", 60000],
  ["min", 60000],
  ["minute", 60000],
  ["minutes", 60000],
  ["h", 3600000],
  ["hr", 3600000],
  ["hour", 3600000],
  ["hours", 3600000],
  ["d", 86400000],
  ["day", 86400000],
  ["days", 86400000],
  ["w", 604800000],
  ["week", 604800000],
  ["weeks", 604800000],
]);
export function parseDuration(text) {
  if (typeof text === "number") return assertNonNegative(text, "duration");
  if (typeof text !== "string" || text.trim() === "") {
    throw new ClockError("duration must be a non-empty string", "EINVAL");
  }
  const trimmed = text.trim().toLowerCase();
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    return Math.round(Number(trimmed) * 1000);
  }
  let total = 0;
  let consumed = "";
  const pattern = /(\d+(?:\.\d+)?)\s*([a-z]+)/g;
  let match;
  while ((match = pattern.exec(trimmed)) !== null) {
    const unit = DURATION_UNITS.get(match[2]);
    if (unit === undefined) {
      throw new ClockError(`unknown duration unit: ${match[2]}`, "EINVAL");
    }
    total += Number(match[1]) * unit;
    consumed += match[0];
  }
  const leftover = trimmed.replace(/(\d+(?:\.\d+)?)\s*([a-z]+)/g, "").trim();
  if (consumed === "" || leftover !== "") {
    throw new ClockError(`invalid duration: ${text}`, "EINVAL");
  }
  return Math.round(total);
}
export class Stopwatch {
  #clock;
  #startedAt = null;
  #accumulated = 0;
  #laps = [];
  constructor(clock) {
    if (!(clock instanceof VirtualClock)) {
      throw new ClockError("Stopwatch needs a VirtualClock", "EINVAL");
    }
    this.#clock = clock;
  }
  start() {
    if (this.#startedAt !== null) return false;
    this.#startedAt = this.#clock.now();
    return true;
  }
  stop() {
    if (this.#startedAt === null) return this.elapsed();
    this.#accumulated += this.#clock.now() - this.#startedAt;
    this.#startedAt = null;
    return this.#accumulated;
  }
  reset() {
    this.#startedAt = null;
    this.#accumulated = 0;
    this.#laps = [];
  }
  get running() {
    return this.#startedAt !== null;
  }
  elapsed() {
    if (this.#startedAt === null) return this.#accumulated;
    return this.#accumulated + (this.#clock.now() - this.#startedAt);
  }
  lap(label = null) {
    const total = this.elapsed();
    const previous = this.#laps.length ? this.#laps[this.#laps.length - 1].total : 0;
    const entry = { index: this.#laps.length + 1, label, total, split: total - previous };
    this.#laps.push(entry);
    return { ...entry };
  }
  laps() {
    return this.#laps.map((lap) => ({ ...lap }));
  }
  fastestLap() {
    if (this.#laps.length === 0) return null;
    return { ...this.#laps.reduce((a, b) => (b.split < a.split ? b : a)) };
  }
  slowestLap() {
    if (this.#laps.length === 0) return null;
    return { ...this.#laps.reduce((a, b) => (b.split > a.split ? b : a)) };
  }
}
export class Deadline {
  #clock;
  #at;
  constructor(clock, timeoutMs) {
    if (!(clock instanceof VirtualClock)) {
      throw new ClockError("Deadline needs a VirtualClock", "EINVAL");
    }
    this.#clock = clock;
    this.#at = clock.now() + assertNonNegative(timeoutMs, "timeoutMs");
  }
  get at() {
    return this.#at;
  }
  remaining() {
    return Math.max(0, this.#at - this.#clock.now());
  }
  expired() {
    return this.#clock.now() >= this.#at;
  }
  extend(extraMs) {
    this.#at += assertNonNegative(extraMs, "extraMs");
    return this.remaining();
  }
  throwIfExpired(message = "deadline exceeded") {
    if (this.expired()) throw new ClockError(message, "ETIMEDOUT");
    return this.remaining();
  }
}
