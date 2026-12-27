import { encodeKey, hashValue, valuesEqual } from "./types.mjs";
export class HashIndex {
  constructor(name, column, opts = {}) {
    this.name = name;
    this.column = column;
    this.unique = !!opts.unique;
    this.capacity = 16;
    while (this.capacity < (opts.capacity || 16)) this.capacity *= 2;
    this.buckets = Array.from({ length: this.capacity }, () => []);
    this.size = 0;
    this.distinct = 0;
    this.lookups = 0;
    this.resizes = 0;
    this.collisions = 0;
    this.maxChain = 0;
  }
  _bucket(key) { return this.buckets[hashValue(key) & (this.capacity - 1)]; }
  _findEntry(key) {
    const bucket = this._bucket(key);
    for (const e of bucket) if (valuesEqual(e.key, key)) return e;
    return null;
  }
  has(key) { return key !== null && key !== undefined && this._findEntry(key) !== null; }
  get(key) {
    this.lookups++;
    if (key === null || key === undefined) return [];
    const e = this._findEntry(key);
    return e ? [...e.vals] : [];
  }
  insert(key, value) {
    if (key === null || key === undefined) return false;
    let e = this._findEntry(key);
    if (!e) {
      const bucket = this._bucket(key);
      if (bucket.length > 0) this.collisions++;
      e = { key, vals: new Set() };
      bucket.push(e);
      this.distinct++;
      this.maxChain = Math.max(this.maxChain, bucket.length);
    }
    if (e.vals.has(value)) return false;
    e.vals.add(value);
    this.size++;
    if (this.distinct > this.capacity * 0.75) this._resize(this.capacity * 2);
    return true;
  }
  delete(key, value) {
    if (key === null || key === undefined) return false;
    const bucket = this._bucket(key);
    const idx = bucket.findIndex((e) => valuesEqual(e.key, key));
    if (idx < 0) return false;
    if (!bucket[idx].vals.delete(value)) return false;
    this.size--;
    if (bucket[idx].vals.size === 0) { bucket.splice(idx, 1); this.distinct--; }
    if (this.capacity > 16 && this.distinct < this.capacity * 0.2) this._resize(this.capacity / 2);
    return true;
  }
  _resize(newCapacity) {
    const old = this.buckets;
    this.capacity = newCapacity;
    this.buckets = Array.from({ length: newCapacity }, () => []);
    this.maxChain = 0;
    for (const bucket of old) {
      for (const e of bucket) {
        const nb = this._bucket(e.key);
        nb.push(e);
        this.maxChain = Math.max(this.maxChain, nb.length);
      }
    }
    this.resizes++;
  }
  entries() {
    const out = [];
    for (const bucket of this.buckets) for (const e of bucket) for (const v of e.vals) out.push([e.key, v]);
    return out;
  }
  keys() {
    const out = [];
    for (const bucket of this.buckets) for (const e of bucket) out.push(e.key);
    return out;
  }
  clear() {
    this.capacity = 16;
    this.buckets = Array.from({ length: 16 }, () => []);
    this.size = 0;
    this.distinct = 0;
    this.maxChain = 0;
  }
  rebuild(pairs) { this.clear(); for (const [k, v] of pairs) this.insert(k, v); return this; }
  loadFactor() { return this.distinct / this.capacity; }
  validate() {
    const errors = [];
    let counted = 0;
    let distinct = 0;
    const seen = new Set();
    for (let i = 0; i < this.buckets.length; i++) {
      for (const e of this.buckets[i]) {
        if ((hashValue(e.key) & (this.capacity - 1)) !== i) errors.push("entry in wrong bucket");
        const id = encodeKey(e.key);
        if (seen.has(id)) errors.push("duplicate key entry");
        seen.add(id);
        counted += e.vals.size;
        distinct++;
        if (e.vals.size === 0) errors.push("empty value set");
      }
    }
    if (counted !== this.size) errors.push(`size mismatch ${counted} != ${this.size}`);
    if (distinct !== this.distinct) errors.push(`distinct mismatch ${distinct} != ${this.distinct}`);
    return { ok: errors.length === 0, errors };
  }
  stats() {
    let empty = 0;
    let maxChain = 0;
    for (const b of this.buckets) { if (b.length === 0) empty++; maxChain = Math.max(maxChain, b.length); }
    return { name: this.name, column: this.column, kind: "hash", unique: this.unique, size: this.size, distinct: this.distinct, capacity: this.capacity, loadFactor: this.loadFactor(), emptyBuckets: empty, maxChain, resizes: this.resizes, collisions: this.collisions, lookups: this.lookups };
  }
  estimateEquality() { return this.distinct === 0 ? 0 : Math.max(1, Math.round(this.size / this.distinct)); }
}
export function createIndex(kind, name, column, opts, BTreeCtor) {
  if (kind === "hash") return new HashIndex(name, column, opts);
  return new BTreeCtor(name, column, opts);
}
