export const TYPE_PUT = 1;
export const TYPE_DELETE = 2;
export const TYPE_MERGE = 3;
export const TYPE_NAMES = new Map([
  [TYPE_PUT, "put"],
  [TYPE_DELETE, "delete"],
  [TYPE_MERGE, "merge"],
]);
export function typeFromName(name) {
  if (name === "put") return TYPE_PUT;
  if (name === "delete" || name === "del") return TYPE_DELETE;
  if (name === "merge") return TYPE_MERGE;
  throw new TypeError(`unknown entry type: ${name}`);
}
export function compareKeys(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}
export function compareInternal(a, b) {
  const byKey = compareKeys(a.key, b.key);
  if (byKey !== 0) return byKey;
  if (a.seq > b.seq) return -1;
  if (a.seq < b.seq) return 1;
  return 0;
}
export function commonPrefixLength(a, b) {
  const limit = Math.min(a.length, b.length);
  let i = 0;
  while (i < limit && a[i] === b[i]) i++;
  return i;
}
export function commonPrefixLengthBytes(a, b) {
  const limit = Math.min(a.length, b.length);
  let i = 0;
  while (i < limit && a[i] === b[i]) i++;
  return i;
}
export function encodeVarint(value) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`varint needs a non-negative safe integer, got ${value}`);
  }
  const bytes = [];
  let remaining = value;
  do {
    let byte = remaining % 128;
    remaining = Math.floor(remaining / 128);
    if (remaining > 0) byte |= 0x80;
    bytes.push(byte);
  } while (remaining > 0);
  return Buffer.from(bytes);
}
export function varintLength(value) {
  let length = 1;
  let remaining = value;
  while (remaining >= 128) {
    remaining = Math.floor(remaining / 128);
    length++;
  }
  return length;
}
export function decodeVarint(buffer, offset = 0) {
  let value = 0;
  let multiplier = 1;
  let position = offset;
  for (let i = 0; i < 10; i++) {
    if (position >= buffer.length) {
      throw new RangeError("truncated varint");
    }
    const byte = buffer[position++];
    value += (byte & 0x7f) * multiplier;
    if (!Number.isSafeInteger(value)) {
      throw new RangeError("varint exceeds safe integer range");
    }
    if ((byte & 0x80) === 0) {
      return { value, nextOffset: position };
    }
    multiplier *= 128;
  }
  throw new RangeError("varint is too long");
}
export class ByteWriter {
  #chunks = [];
  #length = 0;
  get length() {
    return this.#length;
  }
  raw(buffer) {
    const chunk = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
    this.#chunks.push(chunk);
    this.#length += chunk.length;
    return this;
  }
  byte(value) {
    return this.raw(Buffer.from([value & 0xff]));
  }
  varint(value) {
    return this.raw(encodeVarint(value));
  }
  fixed32(value) {
    const buffer = Buffer.alloc(4);
    buffer.writeUInt32LE(value >>> 0, 0);
    return this.raw(buffer);
  }
  fixed64(value) {
    const buffer = Buffer.alloc(8);
    buffer.writeBigUInt64LE(BigInt(value), 0);
    return this.raw(buffer);
  }
  lengthPrefixed(buffer) {
    const chunk = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
    this.varint(chunk.length);
    return this.raw(chunk);
  }
  string(text) {
    return this.lengthPrefixed(Buffer.from(text, "utf8"));
  }
  finish() {
    return Buffer.concat(this.#chunks, this.#length);
  }
}
export class ByteReader {
  #buffer;
  #offset = 0;
  constructor(buffer, offset = 0) {
    this.#buffer = buffer;
    this.#offset = offset;
  }
  get offset() {
    return this.#offset;
  }
  get remaining() {
    return this.#buffer.length - this.#offset;
  }
  get exhausted() {
    return this.remaining === 0;
  }
  require(count, what = "bytes") {
    if (this.remaining < count) {
      throw new RangeError(`truncated ${what}: need ${count}, have ${this.remaining}`);
    }
  }
  byte() {
    this.require(1, "byte");
    return this.#buffer[this.#offset++];
  }
  raw(count) {
    this.require(count);
    const slice = this.#buffer.subarray(this.#offset, this.#offset + count);
    this.#offset += count;
    return Buffer.from(slice);
  }
  varint() {
    const decoded = decodeVarint(this.#buffer, this.#offset);
    this.#offset = decoded.nextOffset;
    return decoded.value;
  }
  fixed32() {
    this.require(4, "fixed32");
    const value = this.#buffer.readUInt32LE(this.#offset);
    this.#offset += 4;
    return value;
  }
  fixed64() {
    this.require(8, "fixed64");
    const value = Number(this.#buffer.readBigUInt64LE(this.#offset));
    this.#offset += 8;
    return value;
  }
  lengthPrefixed() {
    const length = this.varint();
    return this.raw(length);
  }
  string() {
    return this.lengthPrefixed().toString("utf8");
  }
  skip(count) {
    this.require(count, "skip");
    this.#offset += count;
  }
}
export function encodeEntryValue(entry) {
  const writer = new ByteWriter();
  writer.varint(entry.seq);
  writer.byte(entry.type);
  writer.varint(entry.expireAt ?? 0);
  writer.raw(Buffer.from(entry.value ?? "", "utf8"));
  return writer.finish();
}
export function decodeEntryValue(key, buffer) {
  const reader = new ByteReader(buffer);
  const seq = reader.varint();
  const type = reader.byte();
  const expireAt = reader.varint();
  const value = reader.raw(reader.remaining).toString("utf8");
  if (!TYPE_NAMES.has(type)) {
    throw new RangeError(`corrupt entry type ${type} for key ${key}`);
  }
  return { key, seq, type, expireAt, value };
}
export function estimateEntryBytes(entry) {
  return Buffer.byteLength(entry.key) + Buffer.byteLength(entry.value ?? "") + 24;
}
export function shortestSeparator(start, limit) {
  const shared = commonPrefixLength(start, limit);
  if (shared >= start.length) return start;
  const last = start.charCodeAt(shared);
  if (last < 0xff && last + 1 < limit.charCodeAt(shared)) {
    return start.slice(0, shared) + String.fromCharCode(last + 1);
  }
  return start;
}
export function shortSuccessor(key) {
  for (let i = 0; i < key.length; i++) {
    const code = key.charCodeAt(i);
    if (code < 0xff) {
      return key.slice(0, i) + String.fromCharCode(code + 1);
    }
  }
  return key;
}
export function validateKey(key) {
  if (typeof key !== "string") throw new TypeError("key must be a string");
  if (key.length === 0) throw new TypeError("key must not be empty");
  if (key.includes("\0")) throw new TypeError("key must not contain NUL");
  return key;
}
export function validateValue(value) {
  if (typeof value !== "string") throw new TypeError("value must be a string");
  return value;
}
export function keyInRange(key, options = {}) {
  if (options.gte !== undefined && compareKeys(key, options.gte) < 0) return false;
  if (options.gt !== undefined && compareKeys(key, options.gt) <= 0) return false;
  if (options.lt !== undefined && compareKeys(key, options.lt) >= 0) return false;
  if (options.lte !== undefined && compareKeys(key, options.lte) > 0) return false;
  if (options.prefix !== undefined && !key.startsWith(options.prefix)) return false;
  return true;
}
export function rangeLowerBound(options = {}) {
  if (options.gte !== undefined) return options.gte;
  if (options.prefix !== undefined) return options.prefix;
  if (options.gt !== undefined) return options.gt;
  return undefined;
}
export function formatFileId(id) {
  return String(id).padStart(6, "0");
}
