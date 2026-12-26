import { deepClone, hashHex, stableStringify } from "./rng.mjs";
function requireKey(key) {
  if (typeof key !== "string" || key.length === 0) throw new TypeError("kv key must be non-empty string");
  if (key.length > 512) throw new RangeError("kv key too long");
  return key;
}
function cloneValue(value) {
  return value === undefined ? null : deepClone(value);
}
export class KvStateMachine {
  constructor() {
    this.map = new Map();
    this.versions = new Map();
    this.expiry = new Map();
    this.appliedIndex = 0;
    this.history = [];
    this.historyLimit = 4096;
    this.stats = { puts: 0, gets: 0, deletes: 0, casOk: 0, casFail: 0, incrs: 0, batches: 0, expired: 0 };
  }
  apply(command, index = 0, now = 0) {
    if (!command || typeof command.op !== "string") throw new TypeError("kv command needs op");
    this.appliedIndex = Math.max(this.appliedIndex, index);
    this.expireDue(now);
    let result;
    switch (command.op) {
      case "put": result = this.put(command.key, command.value, command.ttlMs, now); break;
      case "delete": result = this.delete(command.key); break;
      case "cas": result = this.cas(command.key, command.expected, command.value); break;
      case "incr": result = this.incr(command.key, command.delta ?? 1); break;
      case "append": result = this.appendValue(command.key, command.value); break;
      case "batch": result = this.batch(command.ops, now); break;
      case "noop": result = { ok: true, op: "noop" }; break;
      default: throw new Error(`unknown kv op ${command.op}`);
    }
    this.recordHistory(index, command, result);
    return result;
  }
  recordHistory(index, command, result) {
    this.history.push({ index, op: command.op, key: command.key ?? null, ok: result.ok !== false });
    if (this.history.length > this.historyLimit) this.history.splice(0, this.history.length - this.historyLimit);
  }
  put(key, value, ttlMs = null, now = 0) {
    requireKey(key);
    const existed = this.map.has(key);
    this.map.set(key, cloneValue(value));
    this.versions.set(key, (this.versions.get(key) ?? 0) + 1);
    if (ttlMs !== null && ttlMs !== undefined) {
      if (!(ttlMs > 0)) throw new RangeError("ttlMs must be positive");
      this.expiry.set(key, now + ttlMs);
    } else {
      this.expiry.delete(key);
    }
    this.stats.puts++;
    return { ok: true, op: "put", key, existed, version: this.versions.get(key) };
  }
  get(key, now = 0) {
    requireKey(key);
    this.expireDue(now);
    this.stats.gets++;
    if (!this.map.has(key)) return { ok: true, found: false, key, value: null, version: 0 };
    return { ok: true, found: true, key, value: cloneValue(this.map.get(key)), version: this.versions.get(key) ?? 0 };
  }
  has(key, now = 0) {
    this.expireDue(now);
    return this.map.has(requireKey(key));
  }
  delete(key) {
    requireKey(key);
    const existed = this.map.delete(key);
    this.versions.delete(key);
    this.expiry.delete(key);
    this.stats.deletes++;
    return { ok: true, op: "delete", key, existed };
  }
  cas(key, expected, value) {
    requireKey(key);
    const current = this.map.has(key) ? this.map.get(key) : null;
    const matches = stableStringify(current) === stableStringify(expected ?? null);
    if (!matches) {
      this.stats.casFail++;
      return { ok: false, op: "cas", key, current: cloneValue(current), version: this.versions.get(key) ?? 0 };
    }
    this.map.set(key, cloneValue(value));
    this.versions.set(key, (this.versions.get(key) ?? 0) + 1);
    this.stats.casOk++;
    return { ok: true, op: "cas", key, version: this.versions.get(key) };
  }
  incr(key, delta = 1) {
    requireKey(key);
    if (!Number.isFinite(delta)) throw new TypeError("incr delta");
    const current = this.map.has(key) ? this.map.get(key) : 0;
    if (typeof current !== "number") return { ok: false, op: "incr", key, reason: "not-a-number", current: cloneValue(current) };
    const next = current + delta;
    this.map.set(key, next);
    this.versions.set(key, (this.versions.get(key) ?? 0) + 1);
    this.stats.incrs++;
    return { ok: true, op: "incr", key, value: next, version: this.versions.get(key) };
  }
  appendValue(key, value) {
    requireKey(key);
    const current = this.map.has(key) ? this.map.get(key) : [];
    if (!Array.isArray(current)) return { ok: false, op: "append", key, reason: "not-an-array" };
    const next = [...current, cloneValue(value)];
    this.map.set(key, next);
    this.versions.set(key, (this.versions.get(key) ?? 0) + 1);
    return { ok: true, op: "append", key, length: next.length, version: this.versions.get(key) };
  }
  batch(ops, now = 0) {
    if (!Array.isArray(ops) || ops.length === 0) throw new TypeError("batch ops");
    if (ops.length > 256) throw new RangeError("batch too large");
    const backup = this.serialize();
    const results = [];
    try {
      for (const op of ops) {
        if (op.op === "batch") throw new Error("nested batch not allowed");
        results.push(this.applyNested(op, now));
      }
    } catch (error) {
      this.restore(backup);
      return { ok: false, op: "batch", reason: error.message, results };
    }
    this.stats.batches++;
    return { ok: true, op: "batch", results };
  }
  applyNested(command, now) {
    switch (command.op) {
      case "put": return this.put(command.key, command.value, command.ttlMs, now);
      case "delete": return this.delete(command.key);
      case "cas": return this.cas(command.key, command.expected, command.value);
      case "incr": return this.incr(command.key, command.delta ?? 1);
      case "append": return this.appendValue(command.key, command.value);
      case "noop": return { ok: true, op: "noop" };
      default: throw new Error(`unknown kv op ${command.op}`);
    }
  }
  expireDue(now) {
    if (!now) return 0;
    let removed = 0;
    for (const [key, deadline] of [...this.expiry.entries()]) {
      if (deadline <= now) {
        this.map.delete(key);
        this.versions.delete(key);
        this.expiry.delete(key);
        removed++;
      }
    }
    this.stats.expired += removed;
    return removed;
  }
  scan(prefix = "", limit = 1000) {
    const keys = [...this.map.keys()].filter((key) => key.startsWith(prefix)).sort();
    return keys.slice(0, limit).map((key) => ({ key, value: cloneValue(this.map.get(key)), version: this.versions.get(key) ?? 0 }));
  }
  keys() {
    return [...this.map.keys()].sort();
  }
  size() {
    return this.map.size;
  }
  toObject() {
    const out = {};
    for (const key of this.keys()) out[key] = cloneValue(this.map.get(key));
    return out;
  }
  hash() {
    const parts = this.keys().map((key) => `${key}=${stableStringify(this.map.get(key))}@${this.versions.get(key) ?? 0}`);
    return hashHex(parts.join("|") || "empty-kv");
  }
  serialize() {
    return JSON.stringify({
      appliedIndex: this.appliedIndex,
      entries: this.keys().map((key) => [key, this.map.get(key), this.versions.get(key) ?? 0, this.expiry.get(key) ?? null]),
      stats: this.stats,
    });
  }
  restore(serialized) {
    const data = typeof serialized === "string" ? JSON.parse(serialized) : serialized;
    this.map = new Map();
    this.versions = new Map();
    this.expiry = new Map();
    for (const [key, value, version, expiry] of data.entries) {
      this.map.set(key, cloneValue(value));
      this.versions.set(key, version);
      if (expiry !== null) this.expiry.set(key, expiry);
    }
    this.appliedIndex = data.appliedIndex ?? 0;
    if (data.stats) this.stats = { ...this.stats, ...data.stats };
    return this;
  }
  static deserialize(serialized) {
    return new KvStateMachine().restore(serialized);
  }
  clone() {
    return KvStateMachine.deserialize(this.serialize());
  }
  diff(other) {
    const mine = this.toObject();
    const theirs = other.toObject();
    const onlyMine = Object.keys(mine).filter((key) => !(key in theirs));
    const onlyTheirs = Object.keys(theirs).filter((key) => !(key in mine));
    const changed = Object.keys(mine).filter((key) => key in theirs && stableStringify(mine[key]) !== stableStringify(theirs[key]));
    return { onlyMine, onlyTheirs, changed, equal: !onlyMine.length && !onlyTheirs.length && !changed.length };
  }
}
export const KvCommands = {
  put: (key, value, ttlMs = null) => ({ op: "put", key, value, ttlMs }),
  delete: (key) => ({ op: "delete", key }),
  cas: (key, expected, value) => ({ op: "cas", key, expected, value }),
  incr: (key, delta = 1) => ({ op: "incr", key, delta }),
  append: (key, value) => ({ op: "append", key, value }),
  batch: (ops) => ({ op: "batch", ops }),
  noop: () => ({ op: "noop" }),
};
export function validateCommand(command) {
  const errors = [];
  if (!command || typeof command !== "object") return ["command not object"];
  const known = ["put", "delete", "cas", "incr", "append", "batch", "noop"];
  if (!known.includes(command.op)) errors.push(`unknown op ${command.op}`);
  if (["put", "delete", "cas", "incr", "append"].includes(command.op)) {
    if (typeof command.key !== "string" || !command.key) errors.push("missing key");
  }
  if (command.op === "batch") {
    if (!Array.isArray(command.ops) || !command.ops.length) errors.push("batch needs ops");
    else for (const op of command.ops) errors.push(...validateCommand(op));
  }
  if (command.op === "incr" && command.delta !== undefined && !Number.isFinite(command.delta)) errors.push("bad delta");
  return errors;
}
