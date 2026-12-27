import { ValidationError, assertFiniteNumber, assertNonNegative } from "./errors.mjs";
import { parseDuration } from "./util.mjs";

export const MIN_TIMESTAMP = -8640000000000000;
export const MAX_TIMESTAMP = 8640000000000000;
export function toTimestamp(value, name = "timestamp") {
  if (value instanceof Date) {
    const t = value.getTime();
    if (!Number.isFinite(t)) throw new ValidationError(`${name} is an invalid Date`);
    return t;
  }
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    if (!Number.isFinite(parsed)) throw new ValidationError(`${name} is not a parseable date: ${value}`);
    return parsed;
  }
  assertFiniteNumber(value, name);
  return value;
}
export function extractTimestamp(event, extractor) {
  if (typeof extractor === "function") return toTimestamp(extractor(event), "eventTime");
  if (typeof extractor === "string") {
    let cur = event;
    for (const part of extractor.split(".")) {
      if (cur === null || cur === undefined) break;
      cur = cur[part];
    }
    if (cur === undefined) throw new ValidationError(`event missing timestamp field ${extractor}`);
    return toTimestamp(cur, extractor);
  }
  const candidates = ["timestamp", "eventTime", "ts", "time", "_ts", "createdAt"];
  for (const field of candidates) {
    if (event !== null && typeof event === "object" && event[field] !== undefined) {
      return toTimestamp(event[field], field);
    }
  }
  throw new ValidationError("event has no recognizable timestamp field", { event });
}
export class Watermark {
  constructor(value = MIN_TIMESTAMP, source = "initial") {
    this.value = value;
    this.source = source;
    this.emittedAt = Date.now();
  }
  get isInitial() { return this.value === MIN_TIMESTAMP; }
  get isFinal() { return this.value === MAX_TIMESTAMP; }
  advanceTo(next) {
    if (next <= this.value) return false;
    this.value = next;
    this.emittedAt = Date.now();
    return true;
  }
  toJSON() { return { value: this.value, source: this.source }; }
  static min(a, b) { return a.value <= b.value ? a : b; }
  static max(a, b) { return a.value >= b.value ? a : b; }
}
export class BoundedOutOfOrdernessWatermark {
  constructor(maxOutOfOrdernessMs = 0, options = {}) {
    this.maxOutOfOrderness = assertNonNegative(parseDuration(maxOutOfOrdernessMs), "maxOutOfOrderness");
    this.idlenessTimeout = options.idlenessTimeout === undefined ? Infinity : parseDuration(options.idlenessTimeout);
    this.currentMaxTimestamp = MIN_TIMESTAMP;
    this.currentWatermark = MIN_TIMESTAMP;
    this.lastEventWallTime = null;
    this.eventCount = 0;
    this.lateCount = 0;
    this.extractor = options.timestampExtractor;
  }
  onEvent(event, wallTime = Date.now()) {
    const ts = typeof event === "number" ? event : extractTimestamp(event, this.extractor);
    this.eventCount++;
    this.lastEventWallTime = wallTime;
    if (ts < this.currentWatermark) this.lateCount++;
    if (ts > this.currentMaxTimestamp) this.currentMaxTimestamp = ts;
    const candidate = this.currentMaxTimestamp - this.maxOutOfOrderness - 1;
    if (candidate > this.currentWatermark) this.currentWatermark = candidate;
    return this.currentWatermark;
  }
  onPeriodic(wallTime = Date.now()) {
    if (this.lastEventWallTime !== null && wallTime - this.lastEventWallTime > this.idlenessTimeout) {
      return MAX_TIMESTAMP;
    }
    return this.currentWatermark;
  }
  isIdle(wallTime = Date.now()) {
    return this.lastEventWallTime !== null && wallTime - this.lastEventWallTime > this.idlenessTimeout;
  }
  get watermark() { return this.currentWatermark; }
  reset() {
    this.currentMaxTimestamp = MIN_TIMESTAMP;
    this.currentWatermark = MIN_TIMESTAMP;
    this.lastEventWallTime = null;
    this.eventCount = 0;
    this.lateCount = 0;
  }
  snapshot() {
    return {
      kind: "bounded-out-of-orderness",
      maxOutOfOrderness: this.maxOutOfOrderness,
      currentMaxTimestamp: this.currentMaxTimestamp,
      currentWatermark: this.currentWatermark,
      eventCount: this.eventCount,
      lateCount: this.lateCount,
    };
  }
  restore(snap) {
    this.currentMaxTimestamp = snap.currentMaxTimestamp;
    this.currentWatermark = snap.currentWatermark;
    this.eventCount = snap.eventCount ?? 0;
    this.lateCount = snap.lateCount ?? 0;
    return this;
  }
}
export class MonotonousWatermark extends BoundedOutOfOrdernessWatermark {
  constructor(options = {}) {
    super(0, options);
  }
}
export class PunctuatedWatermark {
  constructor({ extractor, predicate, delay = 0 } = {}) {
    if (typeof predicate !== "function") throw new ValidationError("PunctuatedWatermark requires predicate function");
    this.extractor = extractor;
    this.predicate = predicate;
    this.delay = parseDuration(delay);
    this.currentWatermark = MIN_TIMESTAMP;
    this.eventCount = 0;
  }
  onEvent(event) {
    this.eventCount++;
    const ts = typeof event === "number" ? event : extractTimestamp(event, this.extractor);
    if (this.predicate(event, ts)) {
      const candidate = ts - this.delay;
      if (candidate > this.currentWatermark) this.currentWatermark = candidate;
    }
    return this.currentWatermark;
  }
  onPeriodic() { return this.currentWatermark; }
  get watermark() { return this.currentWatermark; }
  reset() {
    this.currentWatermark = MIN_TIMESTAMP;
    this.eventCount = 0;
  }
  snapshot() {
    return { kind: "punctuated", delay: this.delay, currentWatermark: this.currentWatermark, eventCount: this.eventCount };
  }
  restore(snap) {
    this.currentWatermark = snap.currentWatermark;
    this.eventCount = snap.eventCount ?? 0;
    return this;
  }
}
export class ProcessingTimeWatermark {
  constructor(options = {}) {
    this.clock = options.clock ?? (() => Date.now());
    this.currentWatermark = MIN_TIMESTAMP;
  }
  onEvent() {
    const now = this.clock();
    if (now > this.currentWatermark) this.currentWatermark = now;
    return this.currentWatermark;
  }
  onPeriodic() { return this.onEvent(); }
  get watermark() { return this.currentWatermark; }
  reset() { this.currentWatermark = MIN_TIMESTAMP; }
  snapshot() { return { kind: "processing-time", currentWatermark: this.currentWatermark }; }
  restore(snap) { this.currentWatermark = snap.currentWatermark; return this; }
}
export class WatermarkCombiner {
  constructor(partitionCount = 1, options = {}) {
    if (!Number.isInteger(partitionCount) || partitionCount <= 0) {
      throw new ValidationError("partitionCount must be a positive integer");
    }
    this.idlenessTimeout = options.idlenessTimeout === undefined ? Infinity : parseDuration(options.idlenessTimeout);
    this.partitions = new Map();
    for (let i = 0; i < partitionCount; i++) {
      this.partitions.set(i, { watermark: MIN_TIMESTAMP, lastSeen: null, idle: false });
    }
    this.combined = MIN_TIMESTAMP;
  }
  update(partition, watermark, wallTime = Date.now()) {
    if (!this.partitions.has(partition)) {
      this.partitions.set(partition, { watermark: MIN_TIMESTAMP, lastSeen: null, idle: false });
    }
    const entry = this.partitions.get(partition);
    if (watermark > entry.watermark) entry.watermark = watermark;
    entry.lastSeen = wallTime;
    entry.idle = false;
    return this.recompute(wallTime);
  }
  markIdle(partition) {
    const entry = this.partitions.get(partition);
    if (entry) entry.idle = true;
    return this.recompute(Date.now());
  }
  recompute(wallTime = Date.now()) {
    let min = MAX_TIMESTAMP;
    let anyActive = false;
    for (const entry of this.partitions.values()) {
      const timedOut = entry.lastSeen !== null && wallTime - entry.lastSeen > this.idlenessTimeout;
      if (entry.idle || timedOut) continue;
      anyActive = true;
      if (entry.watermark < min) min = entry.watermark;
    }
    if (!anyActive) min = MAX_TIMESTAMP;
    if (min > this.combined) this.combined = min;
    return this.combined;
  }
  get watermark() { return this.combined; }
  lag(partition) {
    const entry = this.partitions.get(partition);
    if (!entry) return null;
    let max = MIN_TIMESTAMP;
    for (const other of this.partitions.values()) if (other.watermark > max) max = other.watermark;
    return max - entry.watermark;
  }
  snapshot() {
    return {
      kind: "combiner",
      combined: this.combined,
      partitions: [...this.partitions.entries()].map(([id, e]) => ({ id, watermark: e.watermark, idle: e.idle })),
    };
  }
  restore(snap) {
    this.combined = snap.combined;
    this.partitions.clear();
    for (const p of snap.partitions) {
      this.partitions.set(p.id, { watermark: p.watermark, lastSeen: null, idle: p.idle });
    }
    return this;
  }
}
export function createWatermarkGenerator(spec = {}) {
  if (spec instanceof BoundedOutOfOrdernessWatermark) return spec;
  if (spec instanceof PunctuatedWatermark) return spec;
  if (spec instanceof ProcessingTimeWatermark) return spec;
  const kind = spec.kind ?? spec.type ?? "bounded";
  if (kind === "bounded" || kind === "bounded-out-of-orderness") {
    return new BoundedOutOfOrdernessWatermark(spec.maxOutOfOrderness ?? spec.delay ?? 0, spec);
  }
  if (kind === "monotonous") return new MonotonousWatermark(spec);
  if (kind === "punctuated") return new PunctuatedWatermark(spec);
  if (kind === "processing-time" || kind === "processingTime") return new ProcessingTimeWatermark(spec);
  if (kind === "none") return new ProcessingTimeWatermark(spec);
  throw new ValidationError(`unknown watermark generator kind: ${kind}`);
}
export class EventTimeClock {
  constructor(options = {}) {
    this.watermark = MIN_TIMESTAMP;
    this.processingTime = options.clock ?? (() => Date.now());
    this.timers = [];
    this.nextTimerId = 1;
  }
  now() { return this.watermark; }
  processingNow() { return this.processingTime(); }
  advanceWatermark(to) {
    if (to <= this.watermark) return [];
    this.watermark = to;
    const fired = [];
    const remaining = [];
    for (const timer of this.timers) {
      if (timer.time <= to) fired.push(timer);
      else remaining.push(timer);
    }
    this.timers = remaining;
    fired.sort((a, b) => a.time - b.time || a.id - b.id);
    for (const timer of fired) timer.callback(timer.time);
    return fired;
  }
  registerTimer(time, callback, key = null) {
    assertFiniteNumber(time, "timer time");
    const existing = this.timers.find((t) => t.key === key && t.time === time && key !== null);
    if (existing) return existing.id;
    const timer = { id: this.nextTimerId++, time, callback, key };
    this.timers.push(timer);
    return timer.id;
  }
  deleteTimer(id) {
    const before = this.timers.length;
    this.timers = this.timers.filter((t) => t.id !== id);
    return this.timers.length !== before;
  }
  deleteTimersForKey(key) {
    const before = this.timers.length;
    this.timers = this.timers.filter((t) => t.key !== key);
    return before - this.timers.length;
  }
  pendingTimers() {
    return [...this.timers].sort((a, b) => a.time - b.time).map((t) => ({ id: t.id, time: t.time, key: t.key }));
  }
  nextTimerTime() {
    if (this.timers.length === 0) return null;
    return Math.min(...this.timers.map((t) => t.time));
  }
}
export function isLate(timestamp, watermark, allowedLateness = 0) {
  return timestamp <= watermark - allowedLateness;
}
export function latenessOf(timestamp, watermark) {
  return Math.max(0, watermark - timestamp);
}
export function alignToWindowStart(timestamp, size, offset = 0) {
  assertFiniteNumber(timestamp, "timestamp");
  if (size <= 0) throw new ValidationError("window size must be > 0");
  const shifted = timestamp - offset;
  return Math.floor(shifted / size) * size + offset;
}
export function endOfDay(timestamp) {
  const d = new Date(timestamp);
  d.setUTCHours(23, 59, 59, 999);
  return d.getTime();
}
export function startOfDay(timestamp) {
  const d = new Date(timestamp);
  d.setUTCHours(0, 0, 0, 0);
  return d.getTime();
}
export function addBusinessDays(timestamp, days) {
  const d = new Date(timestamp);
  let remaining = days;
  const step = days >= 0 ? 1 : -1;
  while (remaining !== 0) {
    d.setUTCDate(d.getUTCDate() + step);
    const dow = d.getUTCDay();
    if (dow !== 0 && dow !== 6) remaining -= step;
  }
  return d.getTime();
}
