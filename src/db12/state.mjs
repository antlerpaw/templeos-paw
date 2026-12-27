import { StateError, ValidationError } from "./errors.mjs";
import { checksum, clone, stableStringify } from "./util.mjs";

export class Changelog {
  constructor(options = {}) {
    this.maxEntries = options.maxEntries ?? Infinity;
    this.entries = [];
    this.nextOffset = 0;
    this.baseOffset = 0;
    this.listeners = new Set();
  }
  append(entry) {
    const record = { offset: this.nextOffset++, time: Date.now(), ...clone(entry) };
    this.entries.push(record);
    if (this.entries.length > this.maxEntries) {
      const drop = this.entries.length - this.maxEntries;
      this.entries.splice(0, drop);
      this.baseOffset = this.entries.length ? this.entries[0].offset : this.nextOffset;
    }
    for (const listener of this.listeners) {
      try { listener(clone(record)); } catch { /* listener errors do not break writes */ }
    }
    return record.offset;
  }
  read(fromOffset = 0, limit = Infinity) {
    const out = [];
    for (const entry of this.entries) {
      if (entry.offset < fromOffset) continue;
      out.push(clone(entry));
      if (out.length >= limit) break;
    }
    return out;
  }
  get length() { return this.entries.length; }
  get lastOffset() { return this.nextOffset - 1; }
  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  truncateBefore(offset) {
    const before = this.entries.length;
    this.entries = this.entries.filter((e) => e.offset >= offset);
    this.baseOffset = this.entries.length ? this.entries[0].offset : this.nextOffset;
    return before - this.entries.length;
  }
  compact() {
    const latest = new Map();
    for (const entry of this.entries) {
      const key = `${entry.store ?? ""}|${stableStringify(entry.key)}`;
      latest.set(key, entry);
    }
    const kept = [...latest.values()].filter((e) => e.op !== "delete").sort((a, b) => a.offset - b.offset);
    const removed = this.entries.length - kept.length;
    this.entries = kept;
    return removed;
  }
  snapshot() {
    return { entries: clone(this.entries), nextOffset: this.nextOffset, baseOffset: this.baseOffset };
  }
  restore(snap) {
    this.entries = clone(snap.entries ?? []);
    this.nextOffset = snap.nextOffset ?? this.entries.length;
    this.baseOffset = snap.baseOffset ?? 0;
    return this;
  }
  clear() {
    this.entries = [];
    this.baseOffset = this.nextOffset;
  }
}
function keyString(key) {
  return typeof key === "string" ? `s:${key}` : `j:${stableStringify(key)}`;
}
export class KeyValueStateStore {
  constructor(name = "kv", options = {}) {
    this.name = name;
    this.changelog = options.changelog ?? null;
    this.ttlMs = options.ttlMs ?? null;
    this._map = new Map();
    this.stats = { gets: 0, puts: 0, deletes: 0, hits: 0, misses: 0, expirations: 0 };
    this.clock = options.clock ?? (() => Date.now());
  }
  _expired(entry) {
    return entry.expiresAt !== null && this.clock() >= entry.expiresAt;
  }
  _log(op, key, value) {
    if (this.changelog) this.changelog.append({ store: this.name, op, key: clone(key), value: clone(value) });
  }
  put(key, value, options = {}) {
    const ttl = options.ttlMs ?? this.ttlMs;
    const entry = {
      key: clone(key),
      value: clone(value),
      updatedAt: this.clock(),
      expiresAt: ttl === null || ttl === undefined ? null : this.clock() + ttl,
      version: (this._map.get(keyString(key))?.version ?? 0) + 1,
    };
    this._map.set(keyString(key), entry);
    this.stats.puts++;
    this._log("put", key, value);
    return entry.version;
  }
  get(key) {
    this.stats.gets++;
    const entry = this._map.get(keyString(key));
    if (!entry) {
      this.stats.misses++;
      return undefined;
    }
    if (this._expired(entry)) {
      this._map.delete(keyString(key));
      this.stats.expirations++;
      this.stats.misses++;
      return undefined;
    }
    this.stats.hits++;
    return clone(entry.value);
  }
  getEntry(key) {
    const entry = this._map.get(keyString(key));
    if (!entry || this._expired(entry)) return undefined;
    return clone(entry);
  }
  has(key) { return this.get(key) !== undefined; }
  delete(key) {
    const existed = this._map.delete(keyString(key));
    if (existed) {
      this.stats.deletes++;
      this._log("delete", key, null);
    }
    return existed;
  }
  putIfAbsent(key, value) {
    if (this.has(key)) return false;
    this.put(key, value);
    return true;
  }
  compareAndSwap(key, expectedVersion, value) {
    const entry = this._map.get(keyString(key));
    const currentVersion = entry && !this._expired(entry) ? entry.version : 0;
    if (currentVersion !== expectedVersion) return false;
    this.put(key, value);
    return true;
  }
  update(key, fn, initial = undefined) {
    const current = this.get(key);
    const next = fn(current === undefined ? clone(initial) : current);
    if (next === undefined) {
      this.delete(key);
      return undefined;
    }
    this.put(key, next);
    return clone(next);
  }
  range(fromKey, toKey) {
    const out = [];
    for (const entry of this._map.values()) {
      if (this._expired(entry)) continue;
      const ks = stableStringify(entry.key);
      if (fromKey !== undefined && ks < stableStringify(fromKey)) continue;
      if (toKey !== undefined && ks > stableStringify(toKey)) continue;
      out.push({ key: clone(entry.key), value: clone(entry.value) });
    }
    out.sort((a, b) => (stableStringify(a.key) < stableStringify(b.key) ? -1 : 1));
    return out;
  }
  prefix(prefixText) {
    const out = [];
    for (const entry of this._map.values()) {
      if (this._expired(entry)) continue;
      if (typeof entry.key === "string" && entry.key.startsWith(prefixText)) {
        out.push({ key: entry.key, value: clone(entry.value) });
      }
    }
    out.sort((a, b) => (a.key < b.key ? -1 : 1));
    return out;
  }
  keys() { return this.range().map((e) => e.key); }
  values() { return this.range().map((e) => e.value); }
  entries() { return this.range(); }
  get size() {
    this.purgeExpired();
    return this._map.size;
  }
  purgeExpired() {
    let removed = 0;
    for (const [ks, entry] of this._map) {
      if (this._expired(entry)) {
        this._map.delete(ks);
        removed++;
        this.stats.expirations++;
      }
    }
    return removed;
  }
  clear() {
    const n = this._map.size;
    this._map.clear();
    this._log("clear", null, null);
    return n;
  }
  snapshot() {
    this.purgeExpired();
    return {
      kind: "kv",
      name: this.name,
      entries: [...this._map.values()].map((e) => clone(e)),
    };
  }
  restore(snap) {
    this._map.clear();
    for (const entry of snap.entries ?? []) this._map.set(keyString(entry.key), clone(entry));
    return this;
  }
  applyChangelogEntry(entry) {
    if (entry.store !== this.name) return false;
    if (entry.op === "put") {
      this._map.set(keyString(entry.key), {
        key: clone(entry.key), value: clone(entry.value),
        updatedAt: entry.time ?? Date.now(), expiresAt: null, version: 1,
      });
      return true;
    }
    if (entry.op === "delete") return this._map.delete(keyString(entry.key));
    if (entry.op === "clear") {
      this._map.clear();
      return true;
    }
    return false;
  }
}
export class ListStateStore {
  constructor(name = "list", options = {}) {
    this.name = name;
    this.changelog = options.changelog ?? null;
    this.maxLength = options.maxLength ?? Infinity;
    this._map = new Map();
  }
  _log(op, key, value) {
    if (this.changelog) this.changelog.append({ store: this.name, op, key: clone(key), value: clone(value) });
  }
  append(key, value) {
    const ks = keyString(key);
    if (!this._map.has(ks)) this._map.set(ks, { key: clone(key), items: [] });
    const entry = this._map.get(ks);
    entry.items.push(clone(value));
    while (entry.items.length > this.maxLength) entry.items.shift();
    this._log("append", key, value);
    return entry.items.length;
  }
  get(key) {
    const entry = this._map.get(keyString(key));
    return entry ? clone(entry.items) : [];
  }
  removeFirst(key, predicate) {
    const entry = this._map.get(keyString(key));
    if (!entry) return false;
    const idx = entry.items.findIndex(predicate);
    if (idx === -1) return false;
    entry.items.splice(idx, 1);
    if (entry.items.length === 0) this._map.delete(keyString(key));
    this._log("removeFirst", key, idx);
    return true;
  }
  removeAll(key, predicate) {
    const entry = this._map.get(keyString(key));
    if (!entry) return 0;
    const before = entry.items.length;
    entry.items = entry.items.filter((item) => !predicate(item));
    if (entry.items.length === 0) this._map.delete(keyString(key));
    return before - entry.items.length;
  }
  prune(key, keepPredicate) { return this.removeAll(key, (item) => !keepPredicate(item)); }
  size(key) {
    const entry = this._map.get(keyString(key));
    return entry ? entry.items.length : 0;
  }
  totalSize() {
    let total = 0;
    for (const entry of this._map.values()) total += entry.items.length;
    return total;
  }
  keys() { return [...this._map.values()].map((e) => clone(e.key)); }
  clear(key) {
    if (key === undefined) {
      const n = this._map.size;
      this._map.clear();
      return n;
    }
    return this._map.delete(keyString(key)) ? 1 : 0;
  }
  snapshot() {
    return { kind: "list", name: this.name, entries: [...this._map.values()].map((e) => clone(e)) };
  }
  restore(snap) {
    this._map.clear();
    for (const entry of snap.entries ?? []) this._map.set(keyString(entry.key), clone(entry));
    return this;
  }
}
export class MapStateStore {
  constructor(name = "map", options = {}) {
    this.name = name;
    this.changelog = options.changelog ?? null;
    this._outer = new Map();
  }
  put(key, subKey, value) {
    const ks = keyString(key);
    if (!this._outer.has(ks)) this._outer.set(ks, { key: clone(key), inner: new Map() });
    this._outer.get(ks).inner.set(keyString(subKey), { subKey: clone(subKey), value: clone(value) });
    if (this.changelog) this.changelog.append({ store: this.name, op: "mapPut", key: clone(key), subKey: clone(subKey), value: clone(value) });
  }
  get(key, subKey) {
    const outer = this._outer.get(keyString(key));
    if (!outer) return undefined;
    const entry = outer.inner.get(keyString(subKey));
    return entry ? clone(entry.value) : undefined;
  }
  getAll(key) {
    const outer = this._outer.get(keyString(key));
    if (!outer) return new Map();
    const out = new Map();
    for (const entry of outer.inner.values()) out.set(clone(entry.subKey), clone(entry.value));
    return out;
  }
  delete(key, subKey) {
    const outer = this._outer.get(keyString(key));
    if (!outer) return false;
    const existed = outer.inner.delete(keyString(subKey));
    if (outer.inner.size === 0) this._outer.delete(keyString(key));
    return existed;
  }
  clear(key) {
    if (key === undefined) {
      const n = this._outer.size;
      this._outer.clear();
      return n;
    }
    return this._outer.delete(keyString(key)) ? 1 : 0;
  }
  snapshot() {
    const entries = [];
    for (const outer of this._outer.values()) {
      entries.push({ key: clone(outer.key), inner: [...outer.inner.values()].map((e) => clone(e)) });
    }
    return { kind: "map", name: this.name, entries };
  }
  restore(snap) {
    this._outer.clear();
    for (const entry of snap.entries ?? []) {
      const inner = new Map();
      for (const item of entry.inner) inner.set(keyString(item.subKey), clone(item));
      this._outer.set(keyString(entry.key), { key: clone(entry.key), inner });
    }
    return this;
  }
}
export class StateStoreRegistry {
  constructor(options = {}) {
    this.changelog = options.changelog ?? new Changelog(options.changelogOptions);
    this.stores = new Map();
  }
  register(name, store) {
    if (this.stores.has(name)) throw new StateError(`state store already registered: ${name}`);
    store.changelog = store.changelog ?? this.changelog;
    this.stores.set(name, store);
    return store;
  }
  kv(name, options = {}) {
    if (!this.stores.has(name)) this.register(name, new KeyValueStateStore(name, { ...options, changelog: this.changelog }));
    return this.stores.get(name);
  }
  list(name, options = {}) {
    if (!this.stores.has(name)) this.register(name, new ListStateStore(name, { ...options, changelog: this.changelog }));
    return this.stores.get(name);
  }
  map(name, options = {}) {
    if (!this.stores.has(name)) this.register(name, new MapStateStore(name, { ...options, changelog: this.changelog }));
    return this.stores.get(name);
  }
  get(name) { return this.stores.get(name); }
  names() { return [...this.stores.keys()]; }
  snapshot() {
    const stores = {};
    for (const [name, store] of this.stores) stores[name] = store.snapshot();
    const body = { version: 1, createdAt: Date.now(), stores, changelogOffset: this.changelog.nextOffset };
    body.checksum = checksum(stableStringify(body.stores));
    return body;
  }
  restore(snap) {
    if (snap.checksum !== undefined && snap.checksum !== checksum(stableStringify(snap.stores))) {
      throw new StateError("state snapshot checksum mismatch");
    }
    for (const [name, data] of Object.entries(snap.stores ?? {})) {
      let store = this.stores.get(name);
      if (!store) {
        if (data.kind === "list") store = this.list(name);
        else if (data.kind === "map") store = this.map(name);
        else store = this.kv(name);
      }
      store.restore(data);
    }
    return this;
  }
  replayChangelog(entries) {
    let applied = 0;
    for (const entry of entries) {
      const store = this.stores.get(entry.store);
      if (store && typeof store.applyChangelogEntry === "function" && store.applyChangelogEntry(entry)) applied++;
    }
    return applied;
  }
  stats() {
    const out = {};
    for (const [name, store] of this.stores) {
      out[name] = {
        kind: store.snapshot().kind,
        size: typeof store.size === "number" ? store.size : store.totalSize?.() ?? null,
        stats: store.stats ? { ...store.stats } : undefined,
      };
    }
    return out;
  }
  clearAll() {
    for (const store of this.stores.values()) store.clear();
  }
}
export class WindowStateStore {
  constructor(name = "windows", options = {}) {
    this.name = name;
    this.retentionMs = options.retentionMs ?? Infinity;
    this.changelog = options.changelog ?? null;
    this._map = new Map();
  }
  _composite(key, window) { return `${stableStringify(key)}|${window.start}:${window.end}`; }
  put(key, window, value) {
    const composite = this._composite(key, window);
    this._map.set(composite, { key: clone(key), window: { start: window.start, end: window.end }, value: clone(value), updatedAt: Date.now() });
    if (this.changelog) this.changelog.append({ store: this.name, op: "windowPut", key: clone(key), window: { start: window.start, end: window.end }, value: clone(value) });
  }
  get(key, window) {
    const entry = this._map.get(this._composite(key, window));
    return entry ? clone(entry.value) : undefined;
  }
  has(key, window) { return this._map.has(this._composite(key, window)); }
  delete(key, window) { return this._map.delete(this._composite(key, window)); }
  fetchWindows(key, fromTime, toTime) {
    const out = [];
    for (const entry of this._map.values()) {
      if (stableStringify(entry.key) !== stableStringify(key)) continue;
      if (entry.window.end <= fromTime || entry.window.start > toTime) continue;
      out.push(clone(entry));
    }
    out.sort((a, b) => a.window.start - b.window.start);
    return out;
  }
  purgeExpired(watermark) {
    let removed = 0;
    for (const [composite, entry] of this._map) {
      if (watermark >= entry.window.end + this.retentionMs) {
        this._map.delete(composite);
        removed++;
      }
    }
    return removed;
  }
  get size() { return this._map.size; }
  entries() { return [...this._map.values()].map((e) => clone(e)); }
  clear() { this._map.clear(); }
  snapshot() { return { kind: "window", name: this.name, entries: this.entries() }; }
  restore(snap) {
    this._map.clear();
    for (const entry of snap.entries ?? []) {
      this._map.set(this._composite(entry.key, entry.window), clone(entry));
    }
    return this;
  }
}
export function createStateStore(kind, name, options) {
  if (kind === "kv") return new KeyValueStateStore(name, options);
  if (kind === "list") return new ListStateStore(name, options);
  if (kind === "map") return new MapStateStore(name, options);
  if (kind === "window") return new WindowStateStore(name, options);
  throw new ValidationError(`unknown state store kind: ${kind}`);
}
