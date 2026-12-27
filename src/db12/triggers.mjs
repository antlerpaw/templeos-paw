import { ValidationError } from "./errors.mjs";
import { parseDuration } from "./util.mjs";

export const TriggerResult = Object.freeze({
  CONTINUE: "continue",
  FIRE: "fire",
  PURGE: "purge",
  FIRE_AND_PURGE: "fireAndPurge",
});
export function shouldFire(result) {
  return result === TriggerResult.FIRE || result === TriggerResult.FIRE_AND_PURGE;
}
export function shouldPurge(result) {
  return result === TriggerResult.PURGE || result === TriggerResult.FIRE_AND_PURGE;
}
export class EventTimeTrigger {
  constructor() { this.kind = "eventTime"; }
  onElement() { return TriggerResult.CONTINUE; }
  onEventTime(time, window) {
    return time >= window.end ? TriggerResult.FIRE : TriggerResult.CONTINUE;
  }
  onProcessingTime() { return TriggerResult.CONTINUE; }
  onMerge() { return TriggerResult.CONTINUE; }
  clear() {}
  describe() { return { kind: this.kind }; }
}
export class ProcessingTimeTrigger {
  constructor() { this.kind = "processingTime"; }
  onElement(event, timestamp, window, ctx) {
    if (ctx && typeof ctx.registerProcessingTimer === "function") ctx.registerProcessingTimer(window.end);
    return TriggerResult.CONTINUE;
  }
  onEventTime() { return TriggerResult.CONTINUE; }
  onProcessingTime(time, window) {
    return time >= window.end ? TriggerResult.FIRE : TriggerResult.CONTINUE;
  }
  onMerge() { return TriggerResult.CONTINUE; }
  clear() {}
  describe() { return { kind: this.kind }; }
}
export class CountTrigger {
  constructor(count) {
    if (!Number.isInteger(count) || count <= 0) throw new ValidationError("count trigger needs positive count");
    this.count = count;
    this.kind = "count";
    this._counts = new Map();
  }
  _key(window, key) { return `${String(key)}|${window.start}:${window.end}`; }
  onElement(event, timestamp, window, ctx = {}) {
    const id = this._key(window, ctx.key);
    const next = (this._counts.get(id) ?? 0) + 1;
    if (next >= this.count) {
      this._counts.set(id, 0);
      return TriggerResult.FIRE;
    }
    this._counts.set(id, next);
    return TriggerResult.CONTINUE;
  }
  onEventTime() { return TriggerResult.CONTINUE; }
  onProcessingTime() { return TriggerResult.CONTINUE; }
  onMerge() { return TriggerResult.CONTINUE; }
  clear(window, ctx = {}) { this._counts.delete(this._key(window, ctx.key)); }
  describe() { return { kind: this.kind, count: this.count }; }
}
export class EarlyFiringTrigger {
  constructor(inner, earlyEvery) {
    this.inner = inner;
    this.earlyEvery = parseDuration(earlyEvery);
    if (this.earlyEvery <= 0) throw new ValidationError("early firing interval must be > 0");
    this.kind = "earlyFiring";
    this._lastFired = new Map();
  }
  _key(window, key) { return `${String(key)}|${window.start}:${window.end}`; }
  onElement(event, timestamp, window, ctx = {}) {
    const innerResult = this.inner.onElement(event, timestamp, window, ctx);
    if (shouldFire(innerResult)) return innerResult;
    const id = this._key(window, ctx.key);
    const last = this._lastFired.get(id);
    if (last === undefined) {
      this._lastFired.set(id, timestamp);
      return TriggerResult.CONTINUE;
    }
    if (timestamp - last >= this.earlyEvery) {
      this._lastFired.set(id, timestamp);
      return TriggerResult.FIRE;
    }
    return TriggerResult.CONTINUE;
  }
  onEventTime(time, window, ctx) { return this.inner.onEventTime(time, window, ctx); }
  onProcessingTime(time, window, ctx) { return this.inner.onProcessingTime(time, window, ctx); }
  onMerge(window, ctx) { return this.inner.onMerge?.(window, ctx) ?? TriggerResult.CONTINUE; }
  clear(window, ctx = {}) {
    this._lastFired.delete(this._key(window, ctx.key));
    this.inner.clear?.(window, ctx);
  }
  describe() { return { kind: this.kind, earlyEvery: this.earlyEvery, inner: this.inner.describe?.() }; }
}
export class RepeatedlyTrigger {
  constructor(inner) {
    this.inner = inner;
    this.kind = "repeatedly";
  }
  onElement(event, timestamp, window, ctx) {
    const result = this.inner.onElement(event, timestamp, window, ctx);
    return result === TriggerResult.PURGE ? TriggerResult.FIRE : result;
  }
  onEventTime(time, window, ctx) {
    const result = this.inner.onEventTime(time, window, ctx);
    return result === TriggerResult.PURGE ? TriggerResult.FIRE : result;
  }
  onProcessingTime(time, window, ctx) {
    const result = this.inner.onProcessingTime(time, window, ctx);
    return result === TriggerResult.PURGE ? TriggerResult.FIRE : result;
  }
  onMerge(window, ctx) { return this.inner.onMerge?.(window, ctx) ?? TriggerResult.CONTINUE; }
  clear(window, ctx) { this.inner.clear?.(window, ctx); }
  describe() { return { kind: this.kind, inner: this.inner.describe?.() }; }
}
export class AfterWatermarkTrigger {
  constructor({ earlyFiring, lateFiring } = {}) {
    this.kind = "afterWatermark";
    this.earlyFiring = earlyFiring ?? null;
    this.lateFiring = lateFiring ?? null;
  }
  onElement(event, timestamp, window, ctx = {}) {
    if (ctx.watermark !== undefined && ctx.watermark >= window.end) {
      if (this.lateFiring) return this.lateFiring.onElement(event, timestamp, window, ctx);
      return TriggerResult.FIRE;
    }
    if (this.earlyFiring) return this.earlyFiring.onElement(event, timestamp, window, ctx);
    return TriggerResult.CONTINUE;
  }
  onEventTime(time, window, ctx) {
    if (time >= window.end) return TriggerResult.FIRE;
    if (this.earlyFiring) return this.earlyFiring.onEventTime(time, window, ctx);
    return TriggerResult.CONTINUE;
  }
  onProcessingTime(time, window, ctx) {
    if (this.earlyFiring) return this.earlyFiring.onProcessingTime(time, window, ctx);
    return TriggerResult.CONTINUE;
  }
  onMerge() { return TriggerResult.CONTINUE; }
  clear(window, ctx) {
    this.earlyFiring?.clear?.(window, ctx);
    this.lateFiring?.clear?.(window, ctx);
  }
  describe() {
    return {
      kind: this.kind,
      earlyFiring: this.earlyFiring?.describe?.() ?? null,
      lateFiring: this.lateFiring?.describe?.() ?? null,
    };
  }
}
export class AfterProcessingTimeTrigger {
  constructor(delay) {
    this.delay = parseDuration(delay);
    this.kind = "afterProcessingTime";
    this._firstSeen = new Map();
  }
  _key(window, key) { return `${String(key)}|${window.start}:${window.end}`; }
  onElement(event, timestamp, window, ctx = {}) {
    const id = this._key(window, ctx.key);
    if (!this._firstSeen.has(id)) this._firstSeen.set(id, ctx.processingTime ?? Date.now());
    return TriggerResult.CONTINUE;
  }
  onEventTime() { return TriggerResult.CONTINUE; }
  onProcessingTime(time, window, ctx = {}) {
    const first = this._firstSeen.get(this._key(window, ctx.key));
    if (first === undefined) return TriggerResult.CONTINUE;
    return time - first >= this.delay ? TriggerResult.FIRE : TriggerResult.CONTINUE;
  }
  onMerge() { return TriggerResult.CONTINUE; }
  clear(window, ctx = {}) { this._firstSeen.delete(this._key(window, ctx.key)); }
  describe() { return { kind: this.kind, delay: this.delay }; }
}
export class AfterEventTimeTrigger {
  constructor(delay) {
    this.delay = parseDuration(delay);
    this.kind = "afterEventTime";
  }
  onElement() { return TriggerResult.CONTINUE; }
  onEventTime(time, window) {
    return time >= window.end + this.delay ? TriggerResult.FIRE : TriggerResult.CONTINUE;
  }
  onProcessingTime() { return TriggerResult.CONTINUE; }
  onMerge() { return TriggerResult.CONTINUE; }
  clear() {}
  describe() { return { kind: this.kind, delay: this.delay }; }
}
export class PurgingTrigger {
  constructor(inner) {
    this.inner = inner;
    this.kind = "purging";
  }
  _convert(result) {
    if (result === TriggerResult.FIRE) return TriggerResult.FIRE_AND_PURGE;
    return result;
  }
  onElement(e, ts, w, ctx) { return this._convert(this.inner.onElement(e, ts, w, ctx)); }
  onEventTime(t, w, ctx) { return this._convert(this.inner.onEventTime(t, w, ctx)); }
  onProcessingTime(t, w, ctx) { return this._convert(this.inner.onProcessingTime(t, w, ctx)); }
  onMerge(w, ctx) { return this.inner.onMerge?.(w, ctx) ?? TriggerResult.CONTINUE; }
  clear(w, ctx) { this.inner.clear?.(w, ctx); }
  describe() { return { kind: this.kind, inner: this.inner.describe?.() }; }
}
export class CompositeTrigger {
  constructor(triggers, mode = "any") {
    if (!Array.isArray(triggers) || triggers.length === 0) throw new ValidationError("composite trigger needs triggers");
    if (mode !== "any" && mode !== "all") throw new ValidationError("composite trigger mode must be any|all");
    this.triggers = triggers;
    this.mode = mode;
    this.kind = "composite";
  }
  _combine(results) {
    const fired = results.filter(shouldFire).length;
    const purged = results.some(shouldPurge);
    const should = this.mode === "any" ? fired > 0 : fired === results.length;
    if (should && purged) return TriggerResult.FIRE_AND_PURGE;
    if (should) return TriggerResult.FIRE;
    if (purged) return TriggerResult.PURGE;
    return TriggerResult.CONTINUE;
  }
  onElement(e, ts, w, ctx) { return this._combine(this.triggers.map((t) => t.onElement(e, ts, w, ctx))); }
  onEventTime(t, w, ctx) { return this._combine(this.triggers.map((tr) => tr.onEventTime(t, w, ctx))); }
  onProcessingTime(t, w, ctx) { return this._combine(this.triggers.map((tr) => tr.onProcessingTime(t, w, ctx))); }
  onMerge(w, ctx) { return TriggerResult.CONTINUE; }
  clear(w, ctx) { for (const t of this.triggers) t.clear?.(w, ctx); }
  describe() { return { kind: this.kind, mode: this.mode, triggers: this.triggers.map((t) => t.describe?.()) }; }
}
export function createTrigger(spec) {
  if (spec === null || spec === undefined) return new EventTimeTrigger();
  if (typeof spec.onElement === "function") return spec;
  const kind = spec.kind ?? spec.type;
  if (kind === "eventTime") return new EventTimeTrigger();
  if (kind === "processingTime") return new ProcessingTimeTrigger();
  if (kind === "count") return new CountTrigger(spec.count);
  if (kind === "earlyFiring") return new EarlyFiringTrigger(createTrigger(spec.inner), spec.earlyEvery ?? spec.interval);
  if (kind === "repeatedly") return new RepeatedlyTrigger(createTrigger(spec.inner));
  if (kind === "afterWatermark") {
    return new AfterWatermarkTrigger({
      earlyFiring: spec.earlyFiring ? createTrigger(spec.earlyFiring) : null,
      lateFiring: spec.lateFiring ? createTrigger(spec.lateFiring) : null,
    });
  }
  if (kind === "afterProcessingTime") return new AfterProcessingTimeTrigger(spec.delay);
  if (kind === "afterEventTime") return new AfterEventTimeTrigger(spec.delay);
  if (kind === "purging") return new PurgingTrigger(createTrigger(spec.inner));
  if (kind === "composite") return new CompositeTrigger(spec.triggers.map(createTrigger), spec.mode);
  throw new ValidationError(`unknown trigger kind: ${kind}`);
}
export const triggers = Object.freeze({
  eventTime: () => new EventTimeTrigger(),
  processingTime: () => new ProcessingTimeTrigger(),
  count: (n) => new CountTrigger(n),
  afterWatermark: (opts) => new AfterWatermarkTrigger(opts),
  repeatedly: (inner) => new RepeatedlyTrigger(inner),
  purging: (inner) => new PurgingTrigger(inner),
});
