import { ValidationError } from "./errors.mjs";
let uidCounter = 0;
export function uid(prefix = "id") {
  uidCounter += 1;
  const random = Math.floor(Math.random() * 0xffffffff).toString(36);
  return `${prefix}-${Date.now().toString(36)}-${uidCounter.toString(36)}-${random}`;
}
export class ManualClock {
  constructor(start = 0) {
    this.current = start;
  }
  now() {
    return this.current;
  }
  advance(ms) {
    if (!Number.isFinite(ms) || ms < 0) throw new ValidationError("clock advance must be non-negative");
    this.current += ms;
    return this.current;
  }
  set(value) {
    if (!Number.isFinite(value)) throw new ValidationError("clock value must be finite");
    this.current = value;
    return this.current;
  }
}
export class SystemClock {
  now() {
    return Date.now();
  }
  advance() {
    return this.now();
  }
  set() {
    return this.now();
  }
}
export function resolveClock(clock) {
  if (!clock) return new SystemClock();
  if (typeof clock === "function") return { now: clock, advance: () => clock(), set: () => clock() };
  if (typeof clock.now === "function") return clock;
  throw new ValidationError("clock must expose now()");
}
export function fnv1a32(input) {
  const text = String(input);
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i) & 0xff;
    hash = Math.imul(hash, 0x01000193);
    hash ^= (text.charCodeAt(i) >> 8) & 0xff;
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}
export function fnv1a64Hex(input) {
  const text = String(input);
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= BigInt(text.charCodeAt(i) & 0xff);
    hash = (hash * prime) & mask;
    hash ^= BigInt((text.charCodeAt(i) >> 8) & 0xff);
    hash = (hash * prime) & mask;
  }
  return hash.toString(16).padStart(16, "0");
}
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();
export function crc32(input) {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
export function murmurish(input, seed = 0x9747b28c) {
  const text = String(input);
  let h = seed >>> 0;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x5bd1e995);
    h ^= h >>> 15;
  }
  h ^= text.length;
  h = Math.imul(h, 0x5bd1e995);
  h ^= h >>> 13;
  return h >>> 0;
}
export function deepClone(value) {
  if (value === null || typeof value !== "object") return value;
  if (value instanceof Date) return new Date(value.getTime());
  if (Array.isArray(value)) return value.map((item) => deepClone(item));
  const out = {};
  for (const [key, item] of Object.entries(value)) out[key] = deepClone(item);
  return out;
}
export function deepEqual(a, b) {
  if (Object.is(a, b)) return true;
  if (a === null || b === null) return false;
  if (typeof a !== typeof b) return false;
  if (typeof a !== "object") return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    if (a.length !== b.length) return false;
    return a.every((item, index) => deepEqual(item, b[index]));
  }
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  return keysA.every((key) => Object.hasOwn(b, key) && deepEqual(a[key], b[key]));
}
export function stableStringify(value) {
  if (value === null) return "null";
  if (value === undefined) return "undefined";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "bigint") return `${value}n`;
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  if (typeof value === "object") {
    const keys = Object.keys(value).sort();
    const parts = keys.map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`);
    return `{${parts.join(",")}}`;
  }
  return JSON.stringify(String(value));
}
export function byteLength(value) {
  if (value === null || value === undefined) return 0;
  if (typeof value === "string") return new TextEncoder().encode(value).length;
  if (value instanceof Uint8Array) return value.length;
  return new TextEncoder().encode(stableStringify(value)).length;
}
export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}
export function assert(condition, message, details) {
  if (!condition) throw new ValidationError(message, details);
}
export function assertString(value, field, { min = 0, max = Infinity, pattern = null } = {}) {
  if (typeof value !== "string") throw new ValidationError(`${field} must be a string`, { field, value });
  if (value.length < min) throw new ValidationError(`${field} must be at least ${min} characters`, { field });
  if (value.length > max) throw new ValidationError(`${field} must be at most ${max} characters`, { field });
  if (pattern && !pattern.test(value)) throw new ValidationError(`${field} does not match ${pattern}`, { field, value });
  return value;
}
export function assertNumber(value, field, { min = -Infinity, max = Infinity, integer = false } = {}) {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new ValidationError(`${field} must be a finite number`, { field, value });
  if (integer && !Number.isInteger(value)) throw new ValidationError(`${field} must be an integer`, { field, value });
  if (value < min) throw new ValidationError(`${field} must be >= ${min}`, { field, value });
  if (value > max) throw new ValidationError(`${field} must be <= ${max}`, { field, value });
  return value;
}
export function assertBoolean(value, field) {
  if (typeof value !== "boolean") throw new ValidationError(`${field} must be a boolean`, { field, value });
  return value;
}
export function assertArray(value, field, { min = 0, max = Infinity } = {}) {
  if (!Array.isArray(value)) throw new ValidationError(`${field} must be an array`, { field });
  if (value.length < min) throw new ValidationError(`${field} must contain at least ${min} items`, { field });
  if (value.length > max) throw new ValidationError(`${field} must contain at most ${max} items`, { field });
  return value;
}
export function assertObject(value, field) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new ValidationError(`${field} must be an object`, { field });
  return value;
}
export function assertEnum(value, field, allowed) {
  if (!allowed.includes(value)) throw new ValidationError(`${field} must be one of ${allowed.join(", ")}`, { field, value, allowed });
  return value;
}
export function normalizeHeaders(headers = {}) {
  assertObject(headers, "headers");
  const out = {};
  for (const [key, value] of Object.entries(headers)) {
    assertString(key, "header name", { min: 1, max: 256 });
    if (value === null || value === undefined) {
      out[key] = null;
    } else if (typeof value === "string") {
      out[key] = value;
    } else if (typeof value === "number" || typeof value === "boolean") {
      out[key] = String(value);
    } else {
      out[key] = stableStringify(value);
    }
  }
  return out;
}
export function mergeHeaders(base = {}, extra = {}) {
  return { ...normalizeHeaders(base), ...normalizeHeaders(extra) };
}
export function headerValue(headers, name, fallback = null) {
  if (!headers) return fallback;
  if (Object.hasOwn(headers, name)) return headers[name];
  const lower = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === lower) return value;
  }
  return fallback;
}
export function pick(object, keys) {
  const out = {};
  for (const key of keys) {
    if (object && Object.hasOwn(object, key)) out[key] = object[key];
  }
  return out;
}
export function omit(object, keys) {
  const banned = new Set(keys);
  const out = {};
  for (const [key, value] of Object.entries(object ?? {})) {
    if (!banned.has(key)) out[key] = value;
  }
  return out;
}
export function groupBy(items, keyFn) {
  const groups = new Map();
  for (const item of items) {
    const key = keyFn(item);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  return groups;
}
export function sortBy(items, keyFn, direction = "asc") {
  const sign = direction === "desc" ? -1 : 1;
  return [...items].sort((a, b) => {
    const ka = keyFn(a);
    const kb = keyFn(b);
    if (ka < kb) return -1 * sign;
    if (ka > kb) return 1 * sign;
    return 0;
  });
}
export function sum(values) {
  return values.reduce((total, value) => total + value, 0);
}
export function average(values) {
  if (values.length === 0) return 0;
  return sum(values) / values.length;
}
export function percentile(values, p) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = clamp(Math.ceil((p / 100) * sorted.length) - 1, 0, sorted.length - 1);
  return sorted[index];
}
export function minMax(values) {
  if (values.length === 0) return { min: 0, max: 0 };
  return { min: Math.min(...values), max: Math.max(...values) };
}
export function unique(values) {
  return [...new Set(values)];
}
export function chunk(items, size) {
  assertNumber(size, "chunk size", { min: 1, integer: true });
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
export function backoffDelay(attempt, { baseMs = 100, maxMs = 30000, factor = 2, jitter = 0 } = {}) {
  const exponential = baseMs * Math.pow(factor, Math.max(0, attempt));
  const capped = Math.min(maxMs, exponential);
  if (jitter <= 0) return Math.round(capped);
  const spread = capped * jitter;
  return Math.round(capped - spread + Math.random() * spread * 2);
}
export function exponentialBackoffSequence(attempts, options = {}) {
  const out = [];
  for (let i = 0; i < attempts; i += 1) out.push(backoffDelay(i, options));
  return out;
}
export function parseDurationMs(value, field = "duration") {
  if (typeof value === "number") return assertNumber(value, field, { min: 0 });
  if (typeof value !== "string") throw new ValidationError(`${field} must be a number or duration string`, { field });
  const match = value.trim().match(/^(\d+(?:\.\d+)?)(ms|s|m|h|d)$/);
  if (!match) throw new ValidationError(`${field} has invalid duration format: ${value}`, { field });
  const amount = Number(match[1]);
  const multipliers = { ms: 1, s: 1000, m: 60000, h: 3600000, d: 86400000 };
  return Math.round(amount * multipliers[match[2]]);
}
export function formatDurationMs(ms) {
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`;
  if (ms < 3600000) return `${(ms / 60000).toFixed(1)}m`;
  if (ms < 86400000) return `${(ms / 3600000).toFixed(1)}h`;
  return `${(ms / 86400000).toFixed(1)}d`;
}
export function topicPartitionKey(topic, partition) {
  return `${topic}:${partition}`;
}
export function parseTopicPartitionKey(key) {
  const index = key.lastIndexOf(":");
  if (index < 0) throw new ValidationError(`invalid topic-partition key: ${key}`);
  return { topic: key.slice(0, index), partition: Number(key.slice(index + 1)) };
}
export class RingBuffer {
  constructor(capacity = 1024) {
    assertNumber(capacity, "capacity", { min: 1, integer: true });
    this.capacity = capacity;
    this.items = [];
  }
  push(item) {
    this.items.push(item);
    if (this.items.length > this.capacity) this.items.shift();
    return this.items.length;
  }
  toArray() {
    return [...this.items];
  }
  clear() {
    this.items = [];
  }
  get size() {
    return this.items.length;
  }
}
export class PriorityHeap {
  constructor(compare = (a, b) => a - b) {
    this.compare = compare;
    this.items = [];
  }
  get size() {
    return this.items.length;
  }
  peek() {
    return this.items[0] ?? null;
  }
  push(item) {
    this.items.push(item);
    this.bubbleUp(this.items.length - 1);
    return this.items.length;
  }
  pop() {
    if (this.items.length === 0) return null;
    const top = this.items[0];
    const last = this.items.pop();
    if (this.items.length > 0) {
      this.items[0] = last;
      this.bubbleDown(0);
    }
    return top;
  }
  bubbleUp(index) {
    let current = index;
    while (current > 0) {
      const parent = Math.floor((current - 1) / 2);
      if (this.compare(this.items[current], this.items[parent]) >= 0) break;
      [this.items[current], this.items[parent]] = [this.items[parent], this.items[current]];
      current = parent;
    }
  }
  bubbleDown(index) {
    let current = index;
    for (;;) {
      const left = current * 2 + 1;
      const right = left + 1;
      let smallest = current;
      if (left < this.items.length && this.compare(this.items[left], this.items[smallest]) < 0) smallest = left;
      if (right < this.items.length && this.compare(this.items[right], this.items[smallest]) < 0) smallest = right;
      if (smallest === current) break;
      [this.items[current], this.items[smallest]] = [this.items[smallest], this.items[current]];
      current = smallest;
    }
  }
  toArray() {
    return [...this.items];
  }
  clear() {
    this.items = [];
  }
}
export function seededRandom(seed = 42) {
  let state = fnv1a32(String(seed)) || 1;
  return function next() {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state / 0x100000000;
  };
}
export function shuffle(items, random = Math.random) {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
