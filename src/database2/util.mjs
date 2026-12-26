export class DatabaseError extends Error {
  constructor(message, code = "DB_ERROR") {
    super(message);
    this.name = "DatabaseError";
    this.code = code;
  }
}
export class ConstraintError extends DatabaseError {
  constructor(message) {
    super(message, "CONSTRAINT");
    this.name = "ConstraintError";
  }
}
export class ConflictError extends DatabaseError {
  constructor(message) {
    super(message, "TX_CONFLICT");
    this.name = "ConflictError";
  }
}
export class CorruptionError extends DatabaseError {
  constructor(message) {
    super(message, "CORRUPTION");
    this.name = "CorruptionError";
  }
}
export class ParseError extends DatabaseError {
  constructor(message, position = -1) {
    super(message, "PARSE");
    this.name = "ParseError";
    this.position = position;
  }
}
export function assert(condition, message) {
  if (!condition) {
    throw new DatabaseError(message, "ASSERT");
  }
}
export function assertType(value, type, name) {
  const actual = value === null ? "null" : typeof value;
  if (actual !== type) {
    throw new DatabaseError(`${name} must be ${type}, got ${actual}`, "TYPE");
  }
}
const CRC_TABLE = buildCrcTable();
function buildCrcTable() {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
}
export function crc32(bytes, seed = 0) {
  let crc = (seed ^ 0xffffffff) >>> 0;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
export function fnv1a(bytes) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}
const encoder = new TextEncoder();
const decoder = new TextDecoder();
export function utf8Encode(text) {
  return encoder.encode(String(text));
}
export function utf8Decode(bytes) {
  return decoder.decode(bytes);
}
export function concatBytes(parts) {
  let total = 0;
  for (const part of parts) {
    total += part.length;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}
export function bytesEqual(a, b) {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) {
      return false;
    }
  }
  return true;
}
export function compareBytes(a, b) {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    if (a[i] !== b[i]) {
      return a[i] < b[i] ? -1 : 1;
    }
  }
  if (a.length === b.length) {
    return 0;
  }
  return a.length < b.length ? -1 : 1;
}
export function typeRank(value) {
  if (value === null || value === undefined) {
    return 0;
  }
  if (typeof value === "boolean") {
    return 1;
  }
  if (typeof value === "number") {
    return 2;
  }
  if (typeof value === "string") {
    return 3;
  }
  return 4;
}
export function compareValues(a, b) {
  const ra = typeRank(a);
  const rb = typeRank(b);
  if (ra !== rb) {
    return ra < rb ? -1 : 1;
  }
  if (ra === 0) {
    return 0;
  }
  if (typeof a === "boolean") {
    if (a === b) {
      return 0;
    }
    return a ? 1 : -1;
  }
  if (typeof a === "number") {
    if (Number.isNaN(a) && Number.isNaN(b)) {
      return 0;
    }
    if (Number.isNaN(a)) {
      return -1;
    }
    if (Number.isNaN(b)) {
      return 1;
    }
    if (a === b) {
      return 0;
    }
    return a < b ? -1 : 1;
  }
  if (typeof a === "string") {
    if (a === b) {
      return 0;
    }
    return a < b ? -1 : 1;
  }
  const sa = stableStringify(a);
  const sb = stableStringify(b);
  if (sa === sb) {
    return 0;
  }
  return sa < sb ? -1 : 1;
}
export function valuesEqual(a, b) {
  return compareValues(a, b) === 0;
}
export function encodeKeyPart(value) {
  if (value === null || value === undefined) {
    return "0:";
  }
  if (typeof value === "boolean") {
    return value ? "1:1" : "1:0";
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new DatabaseError("non-finite number cannot be a key", "KEY");
    }
    const sign = value < 0 ? "0" : "1";
    const magnitude = Math.abs(value).toString().padStart(24, "0");
    return `2:${sign}${magnitude}`;
  }
  if (typeof value === "string") {
    return `3:${value.replaceAll("\u0000", "\u0000\u0001")}\u0000\u0000`;
  }
  throw new DatabaseError(`unsupported key type ${typeof value}`, "KEY");
}
export function encodeCompositeKey(values) {
  const parts = [];
  for (const value of values) {
    parts.push(encodeKeyPart(value));
  }
  return parts.join("\u0002");
}
export function stableStringify(value) {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value) ?? "null";
  }
  if (Array.isArray(value)) {
    const items = value.map((item) => stableStringify(item));
    return `[${items.join(",")}]`;
  }
  const keys = Object.keys(value).sort();
  const items = [];
  for (const key of keys) {
    items.push(`${JSON.stringify(key)}:${stableStringify(value[key])}`);
  }
  return `{${items.join(",")}}`;
}
export function deepClone(value) {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (value instanceof Uint8Array) {
    return new Uint8Array(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => deepClone(item));
  }
  const out = {};
  for (const key of Object.keys(value)) {
    out[key] = deepClone(value[key]);
  }
  return out;
}
export function lowerBound(sorted, target, compare = compareValues) {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (compare(sorted[mid], target) < 0) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}
export function upperBound(sorted, target, compare = compareValues) {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (compare(sorted[mid], target) <= 0) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}
export function binarySearch(sorted, target, compare = compareValues) {
  const index = lowerBound(sorted, target, compare);
  if (index < sorted.length && compare(sorted[index], target) === 0) {
    return index;
  }
  return -1;
}
export class ByteWriter {
  constructor(capacity = 256) {
    this.buffer = new Uint8Array(capacity);
    this.length = 0;
  }
  ensure(extra) {
    if (this.length + extra <= this.buffer.length) {
      return;
    }
    let next = Math.max(this.buffer.length * 2, this.length + extra);
    const grown = new Uint8Array(next);
    grown.set(this.buffer.subarray(0, this.length));
    this.buffer = grown;
  }
  u8(value) {
    this.ensure(1);
    this.buffer[this.length++] = value & 0xff;
    return this;
  }
  u16(value) {
    this.ensure(2);
    this.buffer[this.length++] = value & 0xff;
    this.buffer[this.length++] = (value >>> 8) & 0xff;
    return this;
  }
  u32(value) {
    this.ensure(4);
    const view = new DataView(this.buffer.buffer, this.buffer.byteOffset);
    view.setUint32(this.length, value >>> 0, true);
    this.length += 4;
    return this;
  }
  u64(value) {
    this.ensure(8);
    const view = new DataView(this.buffer.buffer, this.buffer.byteOffset);
    view.setBigUint64(this.length, BigInt(value), true);
    this.length += 8;
    return this;
  }
  f64(value) {
    this.ensure(8);
    const view = new DataView(this.buffer.buffer, this.buffer.byteOffset);
    view.setFloat64(this.length, value, true);
    this.length += 8;
    return this;
  }
  bytes(data) {
    this.ensure(data.length);
    this.buffer.set(data, this.length);
    this.length += data.length;
    return this;
  }
  lengthPrefixed(data) {
    this.u32(data.length);
    this.bytes(data);
    return this;
  }
  string(text) {
    this.lengthPrefixed(utf8Encode(text));
    return this;
  }
  json(value) {
    this.string(JSON.stringify(value));
    return this;
  }
  finish() {
    return this.buffer.slice(0, this.length);
  }
}
export class ByteReader {
  constructor(bytes) {
    this.data = bytes;
    this.offset = 0;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  remaining() {
    return this.data.length - this.offset;
  }
  need(count) {
    if (this.remaining() < count) {
      throw new CorruptionError(`unexpected end of data at ${this.offset}`);
    }
  }
  u8() {
    this.need(1);
    return this.data[this.offset++];
  }
  u16() {
    this.need(2);
    const value = this.view.getUint16(this.offset, true);
    this.offset += 2;
    return value;
  }
  u32() {
    this.need(4);
    const value = this.view.getUint32(this.offset, true);
    this.offset += 4;
    return value;
  }
  u64() {
    this.need(8);
    const value = this.view.getBigUint64(this.offset, true);
    this.offset += 8;
    return Number(value);
  }
  f64() {
    this.need(8);
    const value = this.view.getFloat64(this.offset, true);
    this.offset += 8;
    return value;
  }
  bytes(count) {
    this.need(count);
    const out = this.data.slice(this.offset, this.offset + count);
    this.offset += count;
    return out;
  }
  lengthPrefixed() {
    const count = this.u32();
    return this.bytes(count);
  }
  string() {
    return utf8Decode(this.lengthPrefixed());
  }
  json() {
    return JSON.parse(this.string());
  }
  expectMagic(magic) {
    const got = this.bytes(magic.length);
    const want = utf8Encode(magic);
    if (!bytesEqual(got, want)) {
      throw new CorruptionError(`bad magic, expected ${magic}`);
    }
  }
}
export function percentile(sortedNumbers, fraction) {
  if (sortedNumbers.length === 0) {
    return null;
  }
  const clamped = Math.min(1, Math.max(0, fraction));
  const index = Math.floor(clamped * (sortedNumbers.length - 1));
  return sortedNumbers[index];
}
export function summarizeNumbers(values) {
  const numbers = values.filter((v) => typeof v === "number" && Number.isFinite(v));
  numbers.sort((a, b) => a - b);
  if (numbers.length === 0) {
    return { count: 0, min: null, max: null, mean: null, p50: null, p95: null };
  }
  let sum = 0;
  for (const value of numbers) {
    sum += value;
  }
  return {
    count: numbers.length,
    min: numbers[0],
    max: numbers[numbers.length - 1],
    mean: sum / numbers.length,
    p50: percentile(numbers, 0.5),
    p95: percentile(numbers, 0.95),
  };
}
export function buildHistogram(values, buckets = 8) {
  const counts = new Map();
  for (const value of values) {
    const key = stableStringify(value);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const entries = [...counts.entries()];
  entries.sort((a, b) => b[1] - a[1]);
  const top = entries.slice(0, buckets);
  const rest = entries.slice(buckets);
  let restCount = 0;
  for (const [, count] of rest) {
    restCount += count;
  }
  return {
    distinct: counts.size,
    total: values.length,
    top: top.map(([value, count]) => ({ value: JSON.parse(value), count })),
    otherCount: restCount,
  };
}
export function estimateEqualitySelectivity(histogram, value) {
  if (!histogram || histogram.total === 0) {
    return 0;
  }
  const wanted = stableStringify(value);
  for (const entry of histogram.top) {
    if (stableStringify(entry.value) === wanted) {
      return entry.count / histogram.total;
    }
  }
  const unseenDistinct = Math.max(1, histogram.distinct - histogram.top.length);
  if (histogram.otherCount > 0) {
    return histogram.otherCount / unseenDistinct / histogram.total;
  }
  return 1 / Math.max(1, histogram.distinct);
}
export function hashKey(value) {
  return fnv1a(utf8Encode(stableStringify(value)));
}
export function clamp(value, min, max) {
  if (value < min) {
    return min;
  }
  if (value > max) {
    return max;
  }
  return value;
}
export function formatBytes(count) {
  const units = ["B", "KiB", "MiB", "GiB"];
  let value = count;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value.toFixed(unit === 0 ? 0 : 2)} ${units[unit]}`;
}
