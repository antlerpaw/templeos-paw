import { compareStrings, deepCloneJson, stableStringify } from "./bytes.mjs";
import { LamportClock, VectorClock, assertNodeId, compareStamps } from "./vector-clock.mjs";
import { sha256Hex, utf8Encode } from "./sha256.mjs";
export class LwwRegister {
  constructor(nodeId, initialValue = null) {
    this.nodeId = assertNodeId(nodeId);
    this.clock = new LamportClock(nodeId);
    this.value = deepCloneJson(initialValue);
    this.stamp = { lamport: 0, nodeId };
    this.deleted = false;
  }
  set(value) {
    this.stamp = this.clock.tick();
    this.value = deepCloneJson(value);
    this.deleted = false;
    return this.toJSON();
  }
  delete() {
    this.stamp = this.clock.tick();
    this.value = null;
    this.deleted = true;
    return this.toJSON();
  }
  get() {
    return this.deleted ? undefined : deepCloneJson(this.value);
  }
  merge(remote) {
    const incoming = remote instanceof LwwRegister ? remote.toJSON() : remote;
    if (!incoming || !incoming.stamp) {
      throw new TypeError("remote register missing stamp");
    }
    this.clock.observe(incoming.stamp.lamport);
    if (compareStamps(incoming.stamp, this.stamp) > 0) {
      this.stamp = { ...incoming.stamp };
      this.value = deepCloneJson(incoming.value ?? null);
      this.deleted = Boolean(incoming.deleted);
      return true;
    }
    return false;
  }
  clone(newNodeId = this.nodeId) {
    const copy = new LwwRegister(newNodeId);
    copy.value = deepCloneJson(this.value);
    copy.stamp = { ...this.stamp };
    copy.deleted = this.deleted;
    copy.clock.value = this.clock.value;
    return copy;
  }
  toJSON() {
    return {
      value: deepCloneJson(this.value),
      stamp: { ...this.stamp },
      deleted: this.deleted,
    };
  }
  static fromJSON(nodeId, json) {
    const reg = new LwwRegister(nodeId);
    reg.value = deepCloneJson(json.value ?? null);
    reg.stamp = { ...json.stamp };
    reg.deleted = Boolean(json.deleted);
    reg.clock.value = json.stamp.lamport;
    return reg;
  }
}
export class LwwMap {
  constructor(nodeId) {
    this.nodeId = assertNodeId(nodeId);
    this.clock = new LamportClock(nodeId);
    this.vector = new VectorClock();
    this.entries = new Map();
    this.conflicts = [];
  }
  #nextStamp() {
    const stamp = this.clock.tick();
    const seq = this.vector.tick(this.nodeId);
    return { ...stamp, seq };
  }
  set(key, value) {
    if (typeof key !== "string" || key.length === 0) {
      throw new TypeError("key must be non-empty string");
    }
    const stamp = this.#nextStamp();
    const entry = {
      key,
      value: deepCloneJson(value),
      stamp,
      deleted: false,
      clock: this.vector.toJSON(),
    };
    this.entries.set(key, entry);
    return deepCloneJson(entry);
  }
  delete(key) {
    if (typeof key !== "string" || key.length === 0) {
      throw new TypeError("key must be non-empty string");
    }
    const stamp = this.#nextStamp();
    const entry = {
      key,
      value: null,
      stamp,
      deleted: true,
      clock: this.vector.toJSON(),
    };
    this.entries.set(key, entry);
    return deepCloneJson(entry);
  }
  get(key) {
    const entry = this.entries.get(key);
    if (!entry || entry.deleted) {
      return undefined;
    }
    return deepCloneJson(entry.value);
  }
  has(key) {
    const entry = this.entries.get(key);
    return Boolean(entry && !entry.deleted);
  }
  keys() {
    const out = [];
    for (const [key, entry] of this.entries) {
      if (!entry.deleted) {
        out.push(key);
      }
    }
    return out.sort(compareStrings);
  }
  tombstoneKeys() {
    const out = [];
    for (const [key, entry] of this.entries) {
      if (entry.deleted) {
        out.push(key);
      }
    }
    return out.sort(compareStrings);
  }
  size() {
    return this.keys().length;
  }
  entriesList() {
    return this.keys().map((key) => [key, this.get(key)]);
  }
  toObject() {
    const out = {};
    for (const key of this.keys()) {
      out[key] = this.get(key);
    }
    return out;
  }
  applyEntry(remoteEntry) {
    if (!remoteEntry || typeof remoteEntry.key !== "string" || !remoteEntry.stamp) {
      throw new TypeError("invalid LWW entry");
    }
    this.clock.observe(remoteEntry.stamp.lamport);
    if (remoteEntry.clock) {
      this.vector.merge(remoteEntry.clock);
    }
    const local = this.entries.get(remoteEntry.key);
    if (!local) {
      this.entries.set(remoteEntry.key, deepCloneJson(remoteEntry));
      return { applied: true, conflict: false, winner: "remote" };
    }
    const order = compareStamps(remoteEntry.stamp, local.stamp);
    const concurrent = remoteEntry.clock && local.clock
      ? new VectorClock(remoteEntry.clock).isConcurrentWith(new VectorClock(local.clock))
      : false;
    if (order > 0) {
      if (concurrent && stableStringify(local.value) !== stableStringify(remoteEntry.value)) {
        this.conflicts.push({
          key: remoteEntry.key,
          local: deepCloneJson(local),
          remote: deepCloneJson(remoteEntry),
          winner: "remote",
          reason: "concurrent-lww-higher-stamp",
        });
      }
      this.entries.set(remoteEntry.key, deepCloneJson(remoteEntry));
      return { applied: true, conflict: concurrent, winner: "remote" };
    }
    if (order < 0 && concurrent && stableStringify(local.value) !== stableStringify(remoteEntry.value)) {
      this.conflicts.push({
        key: remoteEntry.key,
        local: deepCloneJson(local),
        remote: deepCloneJson(remoteEntry),
        winner: "local",
        reason: "concurrent-lww-higher-stamp",
      });
      return { applied: false, conflict: true, winner: "local" };
    }
    return { applied: false, conflict: false, winner: "local" };
  }
  merge(other) {
    const source = other instanceof LwwMap ? other.toJSON() : other;
    if (!source || !Array.isArray(source.entries)) {
      throw new TypeError("merge source must be LwwMap or its JSON");
    }
    let applied = 0;
    let conflicts = 0;
    for (const entry of source.entries) {
      const result = this.applyEntry(entry);
      if (result.applied) {
        applied++;
      }
      if (result.conflict) {
        conflicts++;
      }
    }
    if (source.clock) {
      this.vector.merge(source.clock);
    }
    if (source.lamport) {
      this.clock.observe(source.lamport);
    }
    return { applied, conflicts, total: source.entries.length };
  }
  deltaSince(remoteClock) {
    const remote = remoteClock instanceof VectorClock ? remoteClock : new VectorClock(remoteClock || {});
    const out = [];
    for (const entry of this.entries.values()) {
      const entryClock = new VectorClock(entry.clock || {});
      if (!remote.dominates(entryClock)) {
        out.push(deepCloneJson(entry));
      }
    }
    out.sort((a, b) => compareStamps(a.stamp, b.stamp));
    return out;
  }
  deltaSinceStamps(knownStamps) {
    const known = knownStamps || {};
    const out = [];
    for (const entry of this.entries.values()) {
      const knownStamp = known[entry.key];
      if (!knownStamp || compareStamps(entry.stamp, knownStamp) > 0) {
        out.push(deepCloneJson(entry));
      }
    }
    return out;
  }
  stampIndex() {
    const out = {};
    for (const [key, entry] of this.entries) {
      out[key] = { ...entry.stamp };
    }
    return out;
  }
  pruneTombstones(beforeLamport) {
    let removed = 0;
    for (const [key, entry] of [...this.entries]) {
      if (entry.deleted && entry.stamp.lamport < beforeLamport) {
        this.entries.delete(key);
        removed++;
      }
    }
    return removed;
  }
  clearConflicts() {
    const count = this.conflicts.length;
    this.conflicts = [];
    return count;
  }
  clone(newNodeId = this.nodeId) {
    const copy = new LwwMap(newNodeId);
    copy.clock.value = this.clock.value;
    copy.vector = this.vector.clone();
    for (const [key, entry] of this.entries) {
      copy.entries.set(key, deepCloneJson(entry));
    }
    copy.conflicts = deepCloneJson(this.conflicts);
    return copy;
  }
  hashHex() {
    return sha256Hex(utf8Encode(stableStringify(this.toJSON())));
  }
  toJSON() {
    const entries = [...this.entries.values()].map((entry) => deepCloneJson(entry));
    entries.sort((a, b) => compareStrings(a.key, b.key));
    return {
      type: "lww-map",
      nodeId: this.nodeId,
      lamport: this.clock.value,
      clock: this.vector.toJSON(),
      entries,
    };
  }
  static fromJSON(nodeId, json) {
    const map = new LwwMap(nodeId || json.nodeId);
    map.clock.value = json.lamport || 0;
    map.vector = new VectorClock(json.clock || {});
    for (const entry of json.entries || []) {
      map.entries.set(entry.key, deepCloneJson(entry));
    }
    return map;
  }
}
export function resolveLwwConflict(localEntry, remoteEntry) {
  const order = compareStamps(localEntry.stamp, remoteEntry.stamp);
  if (order > 0) {
    return { winner: localEntry, loser: remoteEntry, side: "local" };
  }
  if (order < 0) {
    return { winner: remoteEntry, loser: localEntry, side: "remote" };
  }
  const localText = stableStringify(localEntry.value);
  const remoteText = stableStringify(remoteEntry.value);
  if (localText >= remoteText) {
    return { winner: localEntry, loser: remoteEntry, side: "local" };
  }
  return { winner: remoteEntry, loser: localEntry, side: "remote" };
}
export class PnCounter {
  constructor(nodeId) {
    this.nodeId = assertNodeId(nodeId);
    this.positive = new Map();
    this.negative = new Map();
  }
  increment(amount = 1) {
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new RangeError("amount must be positive");
    }
    this.positive.set(this.nodeId, (this.positive.get(this.nodeId) || 0) + amount);
    return this.value();
  }
  decrement(amount = 1) {
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new RangeError("amount must be positive");
    }
    this.negative.set(this.nodeId, (this.negative.get(this.nodeId) || 0) + amount);
    return this.value();
  }
  value() {
    let total = 0;
    for (const amount of this.positive.values()) {
      total += amount;
    }
    for (const amount of this.negative.values()) {
      total -= amount;
    }
    return total;
  }
  merge(other) {
    const source = other instanceof PnCounter ? other.toJSON() : other;
    for (const node of Object.keys(source.positive || {})) {
      const current = this.positive.get(node) || 0;
      if (source.positive[node] > current) {
        this.positive.set(node, source.positive[node]);
      }
    }
    for (const node of Object.keys(source.negative || {})) {
      const current = this.negative.get(node) || 0;
      if (source.negative[node] > current) {
        this.negative.set(node, source.negative[node]);
      }
    }
    return this.value();
  }
  toJSON() {
    return {
      type: "pn-counter",
      nodeId: this.nodeId,
      positive: Object.fromEntries([...this.positive].sort()),
      negative: Object.fromEntries([...this.negative].sort()),
    };
  }
  static fromJSON(nodeId, json) {
    const counter = new PnCounter(nodeId || json.nodeId);
    for (const node of Object.keys(json.positive || {})) {
      counter.positive.set(node, json.positive[node]);
    }
    for (const node of Object.keys(json.negative || {})) {
      counter.negative.set(node, json.negative[node]);
    }
    return counter;
  }
}
export class GCounter {
  constructor(nodeId) {
    this.nodeId = assertNodeId(nodeId);
    this.counts = new Map();
  }
  increment(amount = 1) {
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new RangeError("amount must be positive");
    }
    this.counts.set(this.nodeId, (this.counts.get(this.nodeId) || 0) + amount);
    return this.value();
  }
  value() {
    let total = 0;
    for (const amount of this.counts.values()) {
      total += amount;
    }
    return total;
  }
  merge(other) {
    const source = other instanceof GCounter ? other.toJSON() : other;
    for (const node of Object.keys(source.counts || {})) {
      if (source.counts[node] > (this.counts.get(node) || 0)) {
        this.counts.set(node, source.counts[node]);
      }
    }
    return this.value();
  }
  toJSON() {
    return { type: "g-counter", nodeId: this.nodeId, counts: Object.fromEntries([...this.counts].sort()) };
  }
  static fromJSON(nodeId, json) {
    const counter = new GCounter(nodeId || json.nodeId);
    for (const node of Object.keys(json.counts || {})) {
      counter.counts.set(node, json.counts[node]);
    }
    return counter;
  }
}
