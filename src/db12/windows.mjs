import { ValidationError, assertFiniteNumber } from "./errors.mjs";
import { alignToWindowStart, MAX_TIMESTAMP, MIN_TIMESTAMP } from "./time.mjs";
import { parseDuration, stableStringify } from "./util.mjs";

export class TimeWindow {
  constructor(start, end) {
    assertFiniteNumber(start, "window start");
    assertFiniteNumber(end, "window end");
    if (end <= start) throw new ValidationError("window end must be > start", { start, end });
    this.start = start;
    this.end = end;
  }
  get size() { return this.end - this.start; }
  get maxTimestamp() { return this.end - 1; }
  contains(timestamp) { return timestamp >= this.start && timestamp < this.end; }
  intersects(other) { return this.start < other.end && other.start < this.end; }
  covers(other) { return this.start <= other.start && other.end <= this.end; }
  equals(other) { return other && this.start === other.start && this.end === other.end; }
  overlaps(other) { return this.intersects(other); }
  merge(other) {
    return new TimeWindow(Math.min(this.start, other.start), Math.max(this.end, other.end));
  }
  intersection(other) {
    const start = Math.max(this.start, other.start);
    const end = Math.min(this.end, other.end);
    if (end <= start) return null;
    return new TimeWindow(start, end);
  }
  isExpired(watermark, allowedLateness = 0) {
    return watermark >= this.end + allowedLateness;
  }
  key() { return `${this.start}:${this.end}`; }
  toJSON() { return { start: this.start, end: this.end }; }
  toString() { return `[${this.start}, ${this.end})`; }
  static fromJSON(obj) { return new TimeWindow(obj.start, obj.end); }
  static parseKey(key) {
    const idx = key.lastIndexOf(":");
    return new TimeWindow(Number(key.slice(0, idx)), Number(key.slice(idx + 1)));
  }
}
export class TumblingWindowAssigner {
  constructor(size, offset = 0) {
    this.size = parseDuration(size);
    this.offset = parseDuration(offset);
    if (this.size <= 0) throw new ValidationError("tumbling window size must be > 0");
    if (Math.abs(this.offset) >= this.size) throw new ValidationError("window offset must be smaller than size");
    this.kind = "tumbling";
    this.isMerging = false;
  }
  assignWindows(timestamp) {
    const start = alignToWindowStart(timestamp, this.size, this.offset);
    return [new TimeWindow(start, start + this.size)];
  }
  windowFor(timestamp) { return this.assignWindows(timestamp)[0]; }
  describe() { return { kind: this.kind, size: this.size, offset: this.offset }; }
}
export class SlidingWindowAssigner {
  constructor(size, slide, offset = 0) {
    this.size = parseDuration(size);
    this.slide = parseDuration(slide);
    this.offset = parseDuration(offset);
    if (this.size <= 0) throw new ValidationError("sliding window size must be > 0");
    if (this.slide <= 0) throw new ValidationError("sliding window slide must be > 0");
    if (this.slide > this.size) throw new ValidationError("slide must not exceed window size");
    this.kind = "sliding";
    this.isMerging = false;
  }
  assignWindows(timestamp) {
    const windows = [];
    const lastStart = alignToWindowStart(timestamp, this.slide, this.offset);
    for (let start = lastStart; start > timestamp - this.size; start -= this.slide) {
      if (start + this.size > timestamp && start <= timestamp) {
        windows.push(new TimeWindow(start, start + this.size));
      }
    }
    windows.reverse();
    return windows;
  }
  panesFor(timestamp) {
    const start = alignToWindowStart(timestamp, this.slide, this.offset);
    return new TimeWindow(start, start + this.slide);
  }
  windowCount() { return Math.ceil(this.size / this.slide); }
  describe() { return { kind: this.kind, size: this.size, slide: this.slide, offset: this.offset }; }
}
export class SessionWindowAssigner {
  constructor(gap) {
    this.gap = parseDuration(gap);
    if (this.gap <= 0) throw new ValidationError("session gap must be > 0");
    this.kind = "session";
    this.isMerging = true;
  }
  assignWindows(timestamp) {
    return [new TimeWindow(timestamp, timestamp + this.gap)];
  }
  mergeWindows(windows) {
    if (windows.length === 0) return [];
    const sorted = [...windows].sort((a, b) => a.start - b.start || a.end - b.end);
    const merged = [];
    let current = sorted[0];
    for (let i = 1; i < sorted.length; i++) {
      const next = sorted[i];
      if (next.start <= current.end) {
        current = current.merge(next);
      } else {
        merged.push(current);
        current = next;
      }
    }
    merged.push(current);
    return merged;
  }
  describe() { return { kind: this.kind, gap: this.gap }; }
}
export class DynamicSessionWindowAssigner {
  constructor(gapExtractor) {
    if (typeof gapExtractor !== "function") throw new ValidationError("gapExtractor must be a function");
    this.gapExtractor = gapExtractor;
    this.kind = "dynamic-session";
    this.isMerging = true;
  }
  assignWindows(timestamp, event) {
    const gap = parseDuration(this.gapExtractor(event));
    if (gap <= 0) throw new ValidationError("dynamic session gap must be > 0");
    return [new TimeWindow(timestamp, timestamp + gap)];
  }
  mergeWindows(windows) {
    return new SessionWindowAssigner(1).mergeWindows(windows);
  }
  describe() { return { kind: this.kind }; }
}
export class GlobalWindowAssigner {
  constructor() {
    this.kind = "global";
    this.isMerging = false;
    this.window = new TimeWindow(MIN_TIMESTAMP, MAX_TIMESTAMP);
  }
  assignWindows() { return [this.window]; }
  describe() { return { kind: this.kind }; }
}
export class CountWindowAssigner {
  constructor(count) {
    if (!Number.isInteger(count) || count <= 0) throw new ValidationError("count window size must be positive integer");
    this.count = count;
    this.kind = "count";
    this.isMerging = false;
    this._counters = new Map();
  }
  assignWindows(timestamp, event, key = "__global__") {
    const current = this._counters.get(key) ?? 0;
    const bucket = Math.floor(current / this.count);
    this._counters.set(key, current + 1);
    const start = bucket * this.count;
    return [new TimeWindow(start, start + this.count)];
  }
  reset(key) {
    if (key === undefined) this._counters.clear();
    else this._counters.delete(key);
  }
  describe() { return { kind: this.kind, count: this.count }; }
}
export function tumbling(size, offset) { return new TumblingWindowAssigner(size, offset); }
export function sliding(size, slide, offset) { return new SlidingWindowAssigner(size, slide, offset); }
export function session(gap) { return new SessionWindowAssigner(gap); }
export function globalWindow() { return new GlobalWindowAssigner(); }
export function countWindow(count) { return new CountWindowAssigner(count); }
export function createWindowAssigner(spec) {
  if (spec === null || spec === undefined) return new GlobalWindowAssigner();
  if (typeof spec.assignWindows === "function") return spec;
  const kind = spec.kind ?? spec.type;
  if (kind === "tumbling") return new TumblingWindowAssigner(spec.size, spec.offset ?? 0);
  if (kind === "sliding") return new SlidingWindowAssigner(spec.size, spec.slide, spec.offset ?? 0);
  if (kind === "session") return new SessionWindowAssigner(spec.gap ?? spec.size);
  if (kind === "global") return new GlobalWindowAssigner();
  if (kind === "count") return new CountWindowAssigner(spec.count ?? spec.size);
  throw new ValidationError(`unknown window assigner kind: ${kind}`);
}
export class WindowState {
  constructor(window, key) {
    this.window = window;
    this.key = key;
    this.value = undefined;
    this.eventCount = 0;
    this.firstEventTime = null;
    this.lastEventTime = null;
    this.fired = false;
    this.fireCount = 0;
    this.createdAt = Date.now();
    this.updatedAt = Date.now();
    this.metadata = {};
  }
  touch(timestamp) {
    this.eventCount++;
    if (this.firstEventTime === null || timestamp < this.firstEventTime) this.firstEventTime = timestamp;
    if (this.lastEventTime === null || timestamp > this.lastEventTime) this.lastEventTime = timestamp;
    this.updatedAt = Date.now();
  }
  markFired() {
    this.fired = true;
    this.fireCount++;
  }
  compositeKey() {
    return `${stableStringify(this.key)}|${this.window.key()}`;
  }
  toJSON() {
    return {
      window: this.window.toJSON(),
      key: this.key,
      value: this.value,
      eventCount: this.eventCount,
      firstEventTime: this.firstEventTime,
      lastEventTime: this.lastEventTime,
      fired: this.fired,
      fireCount: this.fireCount,
    };
  }
}
export class MergingWindowSet {
  constructor(assigner) {
    this.assigner = assigner;
    this.windows = new Map();
  }
  add(window, stateFactory) {
    const overlapping = [];
    for (const [key, entry] of this.windows) {
      if (window.intersects(entry.window) || window.start === entry.window.end || entry.window.start === window.end) {
        overlapping.push([key, entry]);
      }
    }
    if (overlapping.length === 0) {
      const state = stateFactory(window);
      this.windows.set(window.key(), { window, state });
      return { merged: false, window, state, absorbed: [] };
    }
    let mergedWindow = window;
    const absorbed = [];
    for (const [key, entry] of overlapping) {
      mergedWindow = mergedWindow.merge(entry.window);
      absorbed.push(entry);
      this.windows.delete(key);
    }
    const state = stateFactory(mergedWindow, absorbed);
    this.windows.set(mergedWindow.key(), { window: mergedWindow, state });
    return { merged: true, window: mergedWindow, state, absorbed };
  }
  get(window) {
    const entry = this.windows.get(window.key());
    return entry ? entry.state : undefined;
  }
  remove(window) { return this.windows.delete(window.key()); }
  expired(watermark, allowedLateness = 0) {
    const out = [];
    for (const entry of this.windows.values()) {
      if (entry.window.isExpired(watermark, allowedLateness)) out.push(entry);
    }
    return out;
  }
  purgeExpired(watermark, allowedLateness = 0) {
    const expired = this.expired(watermark, allowedLateness);
    for (const entry of expired) this.windows.delete(entry.window.key());
    return expired;
  }
  get size() { return this.windows.size; }
  values() { return [...this.windows.values()]; }
  clear() { this.windows.clear(); }
}
export function windowKeyFor(key, window) {
  return `${stableStringify(key)}|${window.start}:${window.end}`;
}
export function parseWindowKey(composite) {
  const sep = composite.lastIndexOf("|");
  const windowPart = composite.slice(sep + 1);
  const colon = windowPart.lastIndexOf(":");
  return {
    keyPart: composite.slice(0, sep),
    window: new TimeWindow(Number(windowPart.slice(0, colon)), Number(windowPart.slice(colon + 1))),
  };
}
export function assignAndGroup(events, assigner, timestampExtractor, keyExtractor) {
  const groups = new Map();
  for (const event of events) {
    const ts = timestampExtractor(event);
    const key = keyExtractor ? keyExtractor(event) : null;
    for (const window of assigner.assignWindows(ts, event, key)) {
      const composite = windowKeyFor(key, window);
      if (!groups.has(composite)) groups.set(composite, { key, window, events: [] });
      groups.get(composite).events.push(event);
    }
  }
  return [...groups.values()].sort((a, b) => a.window.start - b.window.start);
}
