import { hashHex } from "./rng.mjs";
import { deepClone } from "./util.mjs";
export function canonical(value) {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonical(item)).join(",")}]`;
  }
  const keys = Object.keys(value).sort();
  const parts = keys.map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`);
  return `{${parts.join(",")}}`;
}
export class ReplayLog {
  constructor(seedLabel = "mofumofu") {
    this.seedLabel = seedLabel;
    this.events = [];
    this.headHash = hashHex(`genesis:${seedLabel}`);
  }
  append(type, payload = {}, minute = 0) {
    const index = this.events.length + (this.compactedCount || 0);
    const prevHash = this.headHash;
    const body = { index, type, payload: deepClone(payload), minute, prevHash };
    const hash = hashHex(canonical(body));
    const event = { ...body, hash };
    this.events.push(event);
    this.headHash = hash;
    return event;
  }
  verify() {
    let prevHash = this.compactedFrom || hashHex(`genesis:${this.seedLabel}`);
    const indexOffset = this.compactedCount || 0;
    for (let i = 0; i < this.events.length; i++) {
      const event = this.events[i];
      if (event.index !== i + indexOffset) {
        return { ok: false, at: i, reason: "index mismatch" };
      }
      if (event.prevHash !== prevHash) {
        return { ok: false, at: i, reason: "prev hash mismatch" };
      }
      const body = { index: event.index, type: event.type, payload: event.payload, minute: event.minute, prevHash: event.prevHash };
      if (hashHex(canonical(body)) !== event.hash) {
        return { ok: false, at: i, reason: "hash mismatch" };
      }
      prevHash = event.hash;
    }
    if (prevHash !== this.headHash) {
      return { ok: false, at: this.events.length, reason: "head mismatch" };
    }
    return { ok: true, events: this.events.length, headHash: this.headHash };
  }
  byType(type) {
    return this.events.filter((e) => e.type === type);
  }
  since(minute) {
    return this.events.filter((e) => e.minute >= minute);
  }
  counts() {
    const counts = {};
    for (const event of this.events) {
      counts[event.type] = (counts[event.type] || 0) + 1;
    }
    return counts;
  }
  compact(keepLast = 200) {
    if (this.events.length <= keepLast) {
      return 0;
    }
    const removed = this.events.length - keepLast;
    const anchor = this.events[removed - 1];
    this.events = this.events.slice(removed);
    this.compactedFrom = anchor.hash;
    this.compactedCount = (this.compactedCount || 0) + removed;
    return removed;
  }
  exportJson() {
    return JSON.stringify({ seedLabel: this.seedLabel, headHash: this.headHash, events: this.events });
  }
  static importJson(text) {
    const data = JSON.parse(text);
    const log = new ReplayLog(data.seedLabel);
    log.events = data.events.map((e) => ({ ...e, payload: deepClone(e.payload) }));
    log.headHash = data.headHash;
    const check = log.verify();
    if (!check.ok) {
      throw new Error(`replay import failed verification at ${check.at}: ${check.reason}`);
    }
    return log;
  }
  serialize() {
    return { seedLabel: this.seedLabel, headHash: this.headHash, compactedFrom: this.compactedFrom ?? null, compactedCount: this.compactedCount ?? 0, events: this.events.map((e) => ({ ...e, payload: deepClone(e.payload) })) };
  }
  static deserialize(data) {
    const log = new ReplayLog(data.seedLabel);
    log.events = (data.events || []).map((e) => ({ ...e, payload: deepClone(e.payload) }));
    log.headHash = data.headHash;
    log.compactedFrom = data.compactedFrom ?? undefined;
    log.compactedCount = data.compactedCount ?? 0;
    return log;
  }
}
export function replayEvents(events, initialState, reducer) {
  let state = deepClone(initialState);
  for (const event of events) {
    state = reducer(state, event) ?? state;
  }
  return state;
}
export function stateHash(state) {
  return hashHex(canonical(state));
}
export function diffSnapshots(before, after) {
  const changes = [];
  const keys = new Set([...Object.keys(before || {}), ...Object.keys(after || {})]);
  for (const key of keys) {
    if (canonical(before?.[key]) !== canonical(after?.[key])) {
      changes.push({ key, before: before?.[key], after: after?.[key] });
    }
  }
  return changes;
}
export function findFork(logA, logB) {
  const shared = Math.min(logA.events.length, logB.events.length);
  for (let i = 0; i < shared; i++) {
    if (logA.events[i].hash !== logB.events[i].hash) {
      return { forked: true, at: i };
    }
  }
  if (logA.events.length !== logB.events.length) {
    return { forked: false, at: shared, longer: logA.events.length > logB.events.length ? "a" : "b" };
  }
  return { forked: false, at: shared, longer: null };
}
