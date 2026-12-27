import { ValidationError, assertFiniteNumber } from "./errors.mjs";

export function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v) && !(v instanceof Date);
}
export function clone(value) {
  if (value === null || typeof value !== "object") return value;
  if (value instanceof Date) return new Date(value.getTime());
  if (Array.isArray(value)) return value.map((item) => clone(item));
  if (value instanceof Map) {
    const out = new Map();
    for (const [k, v] of value) out.set(clone(k), clone(v));
    return out;
  }
  if (value instanceof Set) {
    const out = new Set();
    for (const item of value) out.add(clone(item));
    return out;
  }
  const out = {};
  for (const key of Object.keys(value)) out[key] = clone(value[key]);
  return out;
}
export function deepEqual(a, b) {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b) return false;
  if (a === null || b === null) return false;
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b)) return false;
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!deepEqual(a[i], b[i])) return false;
    return true;
  }
  if (typeof a === "object") {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    for (const k of ka) {
      if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
      if (!deepEqual(a[k], b[k])) return false;
    }
    return true;
  }
  return false;
}
export function stableStringify(value) {
  if (value === undefined) return "undefined";
  if (value === null) return "null";
  if (typeof value === "number") {
    if (Number.isNaN(value)) return "NaN";
    if (value === Infinity) return "Infinity";
    if (value === -Infinity) return "-Infinity";
    return String(value);
  }
  if (typeof value === "bigint") return `${value}n`;
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "boolean") return String(value);
  if (value instanceof Date) return `Date(${value.getTime()})`;
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value instanceof Set) {
    const parts = [...value].map(stableStringify).sort();
    return `Set{${parts.join(",")}}`;
  }
  if (value instanceof Map) {
    const parts = [...value.entries()].map(([k, v]) => `${stableStringify(k)}=>${stableStringify(v)}`).sort();
    return `Map{${parts.join(",")}}`;
  }
  if (typeof value === "object") {
    const keys = Object.keys(value).sort();
    const parts = keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`);
    return `{${parts.join(",")}}`;
  }
  return String(value);
}
export function hashString(str) {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}
export function hashValue(value) {
  return hashString(stableStringify(value));
}
export function checksum(str) {
  let crc = 0xffffffff;
  for (let i = 0; i < str.length; i++) {
    crc ^= str.charCodeAt(i) & 0xff;
    for (let bit = 0; bit < 8; bit++) {
      const mask = -(crc & 1);
      crc = (crc >>> 1) ^ (0xedb88320 & mask);
    }
    const high = str.charCodeAt(i) >>> 8;
    if (high !== 0) {
      crc ^= high;
      for (let bit = 0; bit < 8; bit++) {
        const mask = -(crc & 1);
        crc = (crc >>> 1) ^ (0xedb88320 & mask);
      }
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}
export function compareValues(a, b) {
  if (Object.is(a, b)) return 0;
  if (a === null || a === undefined) return -1;
  if (b === null || b === undefined) return 1;
  if (typeof a === "number" && typeof b === "number") return a < b ? -1 : 1;
  if (typeof a === "string" && typeof b === "string") return a < b ? -1 : 1;
  if (typeof a === "boolean" && typeof b === "boolean") return a === b ? 0 : a ? 1 : -1;
  const sa = stableStringify(a);
  const sb = stableStringify(b);
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}
export function getPath(obj, path) {
  if (obj === null || obj === undefined) return undefined;
  if (typeof path === "function") return path(obj);
  const parts = String(path).split(".");
  let cur = obj;
  for (const part of parts) {
    if (cur === null || cur === undefined) return undefined;
    cur = cur[part];
  }
  return cur;
}
export function setPath(obj, path, value) {
  const parts = String(path).split(".");
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const part = parts[i];
    if (!isPlainObject(cur[part])) cur[part] = {};
    cur = cur[part];
  }
  cur[parts[parts.length - 1]] = value;
  return obj;
}
export function pick(obj, fields) {
  const out = {};
  for (const field of fields) {
    const value = getPath(obj, field);
    if (value !== undefined) setPath(out, field, clone(value));
  }
  return out;
}
export function omit(obj, fields) {
  const banned = new Set(fields);
  const out = {};
  for (const key of Object.keys(obj)) {
    if (!banned.has(key)) out[key] = clone(obj[key]);
  }
  return out;
}
export function clamp(value, min, max) {
  assertFiniteNumber(value, "value");
  if (value < min) return min;
  if (value > max) return max;
  return value;
}
export function sum(values) {
  let total = 0;
  for (const v of values) total += v;
  return total;
}
export function mean(values) {
  if (values.length === 0) return NaN;
  return sum(values) / values.length;
}
export function quantile(sorted, q) {
  if (sorted.length === 0) return NaN;
  if (sorted.length === 1) return sorted[0];
  const pos = clamp(q, 0, 1) * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  const frac = pos - lo;
  return sorted[lo] * (1 - frac) + sorted[hi] * frac;
}
export class MinHeap {
  constructor(compare = compareValues) {
    this._items = [];
    this._compare = compare;
  }
  get size() { return this._items.length; }
  peek() { return this._items.length ? this._items[0] : undefined; }
  push(item) {
    const items = this._items;
    items.push(item);
    let i = items.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this._compare(items[i], items[parent]) >= 0) break;
      const tmp = items[i];
      items[i] = items[parent];
      items[parent] = tmp;
      i = parent;
    }
    return this;
  }
  pop() {
    const items = this._items;
    if (items.length === 0) return undefined;
    const top = items[0];
    const last = items.pop();
    if (items.length > 0) {
      items[0] = last;
      let i = 0;
      for (;;) {
        const left = i * 2 + 1;
        const right = left + 1;
        let smallest = i;
        if (left < items.length && this._compare(items[left], items[smallest]) < 0) smallest = left;
        if (right < items.length && this._compare(items[right], items[smallest]) < 0) smallest = right;
        if (smallest === i) break;
        const tmp = items[i];
        items[i] = items[smallest];
        items[smallest] = tmp;
        i = smallest;
      }
    }
    return top;
  }
  clear() { this._items.length = 0; }
  toArray() { return [...this._items].sort(this._compare); }
  drain() {
    const out = [];
    while (this.size > 0) out.push(this.pop());
    return out;
  }
  [Symbol.iterator]() { return this.toArray()[Symbol.iterator](); }
}
export class RingBuffer {
  constructor(capacity) {
    if (!Number.isInteger(capacity) || capacity <= 0) {
      throw new ValidationError("RingBuffer capacity must be a positive integer");
    }
    this.capacity = capacity;
    this._buf = new Array(capacity);
    this._head = 0;
    this._size = 0;
    this.dropped = 0;
  }
  get size() { return this._size; }
  get isFull() { return this._size === this.capacity; }
  get isEmpty() { return this._size === 0; }
  push(item) {
    if (this._size === this.capacity) {
      this._buf[this._head] = item;
      this._head = (this._head + 1) % this.capacity;
      this.dropped++;
      return false;
    }
    const idx = (this._head + this._size) % this.capacity;
    this._buf[idx] = item;
    this._size++;
    return true;
  }
  shift() {
    if (this._size === 0) return undefined;
    const item = this._buf[this._head];
    this._buf[this._head] = undefined;
    this._head = (this._head + 1) % this.capacity;
    this._size--;
    return item;
  }
  peek() { return this._size === 0 ? undefined : this._buf[this._head]; }
  peekLast() {
    if (this._size === 0) return undefined;
    return this._buf[(this._head + this._size - 1) % this.capacity];
  }
  toArray() {
    const out = new Array(this._size);
    for (let i = 0; i < this._size; i++) out[i] = this._buf[(this._head + i) % this.capacity];
    return out;
  }
  clear() {
    this._buf.fill(undefined);
    this._head = 0;
    this._size = 0;
  }
  [Symbol.iterator]() { return this.toArray()[Symbol.iterator](); }
}
export class LruMap {
  constructor(capacity = 1000) {
    if (!Number.isInteger(capacity) || capacity <= 0) throw new ValidationError("LruMap capacity must be positive");
    this.capacity = capacity;
    this._map = new Map();
    this.evictions = 0;
    this.hits = 0;
    this.misses = 0;
  }
  get size() { return this._map.size; }
  has(key) { return this._map.has(key); }
  get(key) {
    if (!this._map.has(key)) {
      this.misses++;
      return undefined;
    }
    this.hits++;
    const value = this._map.get(key);
    this._map.delete(key);
    this._map.set(key, value);
    return value;
  }
  peek(key) { return this._map.get(key); }
  set(key, value) {
    if (this._map.has(key)) this._map.delete(key);
    this._map.set(key, value);
    while (this._map.size > this.capacity) {
      const oldest = this._map.keys().next().value;
      this._map.delete(oldest);
      this.evictions++;
    }
    return this;
  }
  delete(key) { return this._map.delete(key); }
  clear() { this._map.clear(); }
  keys() { return [...this._map.keys()]; }
  values() { return [...this._map.values()]; }
  entries() { return [...this._map.entries()]; }
  stats() {
    return { size: this.size, capacity: this.capacity, hits: this.hits, misses: this.misses, evictions: this.evictions };
  }
}
export function binarySearch(sorted, target, compare = compareValues) {
  let lo = 0;
  let hi = sorted.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const cmp = compare(sorted[mid], target);
    if (cmp === 0) return mid;
    if (cmp < 0) lo = mid + 1;
    else hi = mid - 1;
  }
  return -lo - 1;
}
export function lowerBound(sorted, target, compare = compareValues) {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (compare(sorted[mid], target) < 0) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
export function upperBound(sorted, target, compare = compareValues) {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (compare(sorted[mid], target) <= 0) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
export function groupBy(items, keyFn) {
  const groups = new Map();
  for (const item of items) {
    const key = keyFn(item);
    const bucketKey = typeof key === "object" && key !== null ? stableStringify(key) : key;
    if (!groups.has(bucketKey)) groups.set(bucketKey, { key, items: [] });
    groups.get(bucketKey).items.push(item);
  }
  return groups;
}
export function partition(items, predicate) {
  const yes = [];
  const no = [];
  for (const item of items) {
    if (predicate(item)) yes.push(item);
    else no.push(item);
  }
  return [yes, no];
}
export function chunk(items, size) {
  if (!Number.isInteger(size) || size <= 0) throw new ValidationError("chunk size must be positive");
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
export function uniqueBy(items, keyFn) {
  const seen = new Set();
  const out = [];
  for (const item of items) {
    const key = stableStringify(keyFn(item));
    if (!seen.has(key)) {
      seen.add(key);
      out.push(item);
    }
  }
  return out;
}
export function range(start, end, step = 1) {
  if (step === 0) throw new ValidationError("range step must not be 0");
  const out = [];
  if (step > 0) {
    for (let v = start; v < end; v += step) out.push(v);
  } else {
    for (let v = start; v > end; v += step) out.push(v);
  }
  return out;
}
export function formatDuration(ms) {
  if (!Number.isFinite(ms)) return String(ms);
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
  if (days) parts.push(`${days}d`);
  if (hours) parts.push(`${hours}h`);
  if (minutes) parts.push(`${minutes}m`);
  if (seconds) parts.push(`${seconds}s`);
  if (millis || parts.length === 0) parts.push(`${millis}ms`);
  return sign + parts.join(" ");
}
export function parseDuration(text) {
  if (typeof text === "number") return text;
  const match = /^\s*(-?\d+(?:\.\d+)?)\s*(ms|s|m|h|d|w)?\s*$/.exec(String(text));
  if (!match) throw new ValidationError(`invalid duration: ${text}`);
  const value = Number(match[1]);
  const unit = match[2] ?? "ms";
  const factors = { ms: 1, s: 1000, m: 60000, h: 3600000, d: 86400000, w: 604800000 };
  return value * factors[unit];
}
export class Counter {
  constructor() { this._map = new Map(); }
  inc(key, by = 1) {
    const next = (this._map.get(key) ?? 0) + by;
    this._map.set(key, next);
    return next;
  }
  get(key) { return this._map.get(key) ?? 0; }
  set(key, value) { this._map.set(key, value); return value; }
  total() { return sum([...this._map.values()]); }
  entries() { return [...this._map.entries()]; }
  toObject() { return Object.fromEntries(this._map); }
  merge(other) {
    for (const [k, v] of other.entries()) this.inc(k, v);
    return this;
  }
  clear() { this._map.clear(); }
  get size() { return this._map.size; }
}
export function seededRandom(seed) {
  let state = (seed >>> 0) || 1;
  return function next() {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state / 4294967296;
  };
}
export function shuffle(items, random = Math.random) {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return out;
}
export function estimateBytes(value) {
  if (value === null || value === undefined) return 8;
  if (typeof value === "number" || typeof value === "boolean") return 8;
  if (typeof value === "string") return value.length * 2 + 16;
  if (Array.isArray(value)) return 32 + value.reduce((acc, v) => acc + estimateBytes(v), 0);
  if (typeof value === "object") {
    let total = 32;
    for (const key of Object.keys(value)) total += key.length * 2 + estimateBytes(value[key]);
    return total;
  }
  return 16;
}
