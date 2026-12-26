import { cloneValue, valuesEqual } from "./world-state.mjs";
export class Blackboard {
  constructor(initial = {}) {
    this.data = new Map();
    this.listeners = new Map();
    this.anyListeners = new Set();
    this.versions = new Map();
    this.history = [];
    this.historyLimit = 200;
    for (const [k, v] of Object.entries(initial)) this.set(k, v, { silent: true });
  }
  get(key, fallback = undefined) {
    return this.data.has(key) ? cloneValue(this.data.get(key)) : fallback;
  }
  has(key) {
    return this.data.has(key);
  }
  set(key, value, options = {}) {
    const old = this.data.get(key);
    const existed = this.data.has(key);
    if (existed && valuesEqual(old, value) && !options.force) return false;
    this.data.set(key, cloneValue(value));
    this.versions.set(key, (this.versions.get(key) ?? 0) + 1);
    this.pushHistory({ type: "set", key, old: cloneValue(old), value: cloneValue(value) });
    if (!options.silent) this.notify(key, value, old);
    return true;
  }
  delete(key) {
    if (!this.data.has(key)) return false;
    const old = this.data.get(key);
    this.data.delete(key);
    this.versions.set(key, (this.versions.get(key) ?? 0) + 1);
    this.pushHistory({ type: "delete", key, old: cloneValue(old), value: undefined });
    this.notify(key, undefined, old);
    return true;
  }
  clear() {
    const keys = [...this.data.keys()];
    for (const k of keys) this.delete(k);
  }
  keys() {
    return [...this.data.keys()].sort();
  }
  entries() {
    return this.keys().map((k) => [k, this.get(k)]);
  }
  toObject() {
    return Object.fromEntries(this.entries());
  }
  version(key) {
    return this.versions.get(key) ?? 0;
  }
  increment(key, amount = 1) {
    const cur = this.get(key, 0);
    const next = (typeof cur === "number" ? cur : 0) + amount;
    this.set(key, next);
    return next;
  }
  push(key, item) {
    const cur = this.get(key, []);
    const arr = Array.isArray(cur) ? cur : [cur];
    arr.push(cloneValue(item));
    this.set(key, arr, { force: true });
    return arr.length;
  }
  pop(key) {
    const cur = this.get(key, []);
    if (!Array.isArray(cur) || !cur.length) return undefined;
    const item = cur.pop();
    this.set(key, cur, { force: true });
    return item;
  }
  getOrSet(key, factory) {
    if (!this.has(key)) this.set(key, typeof factory === "function" ? factory() : factory);
    return this.get(key);
  }
  subscribe(key, listener) {
    if (typeof listener !== "function") throw new TypeError("listener must be function");
    if (!this.listeners.has(key)) this.listeners.set(key, new Set());
    this.listeners.get(key).add(listener);
    return () => this.unsubscribe(key, listener);
  }
  subscribeAny(listener) {
    this.anyListeners.add(listener);
    return () => this.anyListeners.delete(listener);
  }
  unsubscribe(key, listener) {
    const set = this.listeners.get(key);
    if (set) set.delete(listener);
  }
  notify(key, value, old) {
    const event = { key, value: cloneValue(value), old: cloneValue(old), version: this.version(key) };
    for (const fn of this.listeners.get(key) ?? []) fn(event);
    for (const fn of this.anyListeners) fn(event);
  }
  pushHistory(entry) {
    this.history.push({ ...entry, seq: this.history.length });
    while (this.history.length > this.historyLimit) this.history.shift();
  }
  snapshot() {
    return { data: this.toObject(), versions: Object.fromEntries(this.versions) };
  }
  restore(snapshot) {
    this.clear();
    for (const [k, v] of Object.entries(snapshot.data ?? {})) this.set(k, v);
    for (const [k, v] of Object.entries(snapshot.versions ?? {})) this.versions.set(k, v);
    return this;
  }
  child(prefix) {
    return new ScopedBlackboard(this, prefix);
  }
  waitFor(key, predicate = (v) => v !== undefined) {
    if (predicate(this.get(key))) return Promise.resolve(this.get(key));
    return new Promise((resolve) => {
      const off = this.subscribe(key, ({ value }) => {
        if (predicate(value)) { off(); resolve(value); }
      });
    });
  }
}
export class ScopedBlackboard {
  constructor(parent, prefix) {
    if (!prefix) throw new TypeError("prefix required");
    this.parent = parent;
    this.prefix = prefix.endsWith(".") ? prefix : `${prefix}.`;
  }
  scoped(key) { return `${this.prefix}${key}`; }
  get(key, fallback) { return this.parent.get(this.scoped(key), fallback); }
  set(key, value, options) { return this.parent.set(this.scoped(key), value, options); }
  has(key) { return this.parent.has(this.scoped(key)); }
  delete(key) { return this.parent.delete(this.scoped(key)); }
  subscribe(key, fn) { return this.parent.subscribe(this.scoped(key), fn); }
  keys() {
    return this.parent.keys().filter((k) => k.startsWith(this.prefix)).map((k) => k.slice(this.prefix.length));
  }
  toObject() {
    return Object.fromEntries(this.keys().map((k) => [k, this.get(k)]));
  }
  clear() {
    for (const k of this.keys()) this.delete(k);
  }
  increment(key, amount = 1) { return this.parent.increment(this.scoped(key), amount); }
}
export class SharedBlackboard extends Blackboard {
  constructor(initial = {}) {
    super(initial);
    this.locks = new Map();
    this.claims = new Map();
  }
  lock(key, owner) {
    const current = this.locks.get(key);
    if (current && current !== owner) return false;
    this.locks.set(key, owner);
    return true;
  }
  unlock(key, owner) {
    if (this.locks.get(key) !== owner) return false;
    this.locks.delete(key);
    return true;
  }
  isLocked(key) { return this.locks.has(key); }
  lockOwner(key) { return this.locks.get(key) ?? null; }
  claim(resource, owner, ttlTicks = Infinity, now = 0) {
    const existing = this.claims.get(resource);
    if (existing && existing.owner !== owner && existing.expiresAt > now) return false;
    this.claims.set(resource, { owner, expiresAt: now + ttlTicks, claimedAt: now });
    return true;
  }
  release(resource, owner) {
    const existing = this.claims.get(resource);
    if (!existing || existing.owner !== owner) return false;
    this.claims.delete(resource);
    return true;
  }
  claimOwner(resource, now = 0) {
    const c = this.claims.get(resource);
    if (!c || c.expiresAt <= now) return null;
    return c.owner;
  }
  expireClaims(now = 0) {
    const expired = [];
    for (const [resource, c] of this.claims) {
      if (c.expiresAt <= now) { this.claims.delete(resource); expired.push(resource); }
    }
    return expired;
  }
  setIfOwner(key, value, owner) {
    if (this.isLocked(key) && this.lockOwner(key) !== owner) return false;
    return this.set(key, value);
  }
}
