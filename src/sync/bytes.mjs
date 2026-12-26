import { assertBytes, bytesToHex, concatBytes, hexToBytes, sha256Hex, utf8Decode, utf8Encode } from "./sha256.mjs";
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const B64URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
export function toBytes(value) {
  if (value instanceof Uint8Array) {
    return Uint8Array.from(value);
  }
  if (typeof value === "string") {
    return utf8Encode(value);
  }
  if (Array.isArray(value)) {
    return Uint8Array.from(value);
  }
  if (value instanceof ArrayBuffer) {
    return new Uint8Array(value.slice(0));
  }
  throw new TypeError("cannot convert value to bytes");
}
export function cloneBytes(bytes) {
  assertBytes(bytes);
  return Uint8Array.from(bytes);
}
export function base64Encode(bytes, urlSafe = false) {
  assertBytes(bytes);
  const alphabet = urlSafe ? B64URL : B64;
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const has1 = i + 1 < bytes.length;
    const has2 = i + 2 < bytes.length;
    const b1 = has1 ? bytes[i + 1] : 0;
    const b2 = has2 ? bytes[i + 2] : 0;
    out += alphabet[b0 >> 2];
    out += alphabet[((b0 & 0x03) << 4) | (b1 >> 4)];
    out += has1 ? alphabet[((b1 & 0x0f) << 2) | (b2 >> 6)] : "=";
    out += has2 ? alphabet[b2 & 0x3f] : "=";
  }
  if (urlSafe) {
    out = out.replace(/=+$/, "");
  }
  return out;
}
export function base64Decode(text) {
  if (typeof text !== "string") {
    throw new TypeError("base64 text must be string");
  }
  const clean = text.replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/");
  const padded = clean.padEnd(Math.ceil(clean.length / 4) * 4, "=");
  if (padded.length % 4 !== 0) {
    throw new RangeError("invalid base64 length");
  }
  const rev = new Map();
  for (let i = 0; i < B64.length; i++) {
    rev.set(B64[i], i);
  }
  const out = [];
  for (let i = 0; i < padded.length; i += 4) {
    const c0 = padded[i];
    const c1 = padded[i + 1];
    const c2 = padded[i + 2];
    const c3 = padded[i + 3];
    if (!rev.has(c0) || !rev.has(c1)) {
      throw new RangeError("invalid base64 character");
    }
    const v0 = rev.get(c0);
    const v1 = rev.get(c1);
    out.push(((v0 << 2) | (v1 >> 4)) & 0xff);
    if (c2 !== "=") {
      if (!rev.has(c2)) {
        throw new RangeError("invalid base64 character");
      }
      const v2 = rev.get(c2);
      out.push((((v1 & 0x0f) << 4) | (v2 >> 2)) & 0xff);
      if (c3 !== "=") {
        if (!rev.has(c3)) {
          throw new RangeError("invalid base64 character");
        }
        const v3 = rev.get(c3);
        out.push((((v2 & 0x03) << 6) | v3) & 0xff);
      }
    }
  }
  return Uint8Array.from(out);
}
export function encodeVarint(value) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError("varint must be non-negative safe integer");
  }
  const out = [];
  let rest = value;
  do {
    let byte = rest % 128;
    rest = Math.floor(rest / 128);
    if (rest > 0) {
      byte |= 0x80;
    }
    out.push(byte);
  } while (rest > 0);
  return Uint8Array.from(out);
}
export function decodeVarint(bytes, offset = 0) {
  assertBytes(bytes);
  let value = 0;
  let shift = 1;
  let pos = offset;
  while (pos < bytes.length) {
    const byte = bytes[pos];
    pos++;
    value += (byte & 0x7f) * shift;
    if (!Number.isSafeInteger(value)) {
      throw new RangeError("varint overflow");
    }
    if ((byte & 0x80) === 0) {
      return { value, nextOffset: pos };
    }
    shift *= 128;
    if (shift > 2 ** 56) {
      throw new RangeError("varint too long");
    }
  }
  throw new RangeError("truncated varint");
}
export function encodeU32(value) {
  const out = new Uint8Array(4);
  out[0] = (value >>> 24) & 0xff;
  out[1] = (value >>> 16) & 0xff;
  out[2] = (value >>> 8) & 0xff;
  out[3] = value & 0xff;
  return out;
}
export function decodeU32(bytes, offset = 0) {
  assertBytes(bytes);
  if (offset + 4 > bytes.length) {
    throw new RangeError("truncated u32");
  }
  return ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0;
}
export function encodeU64(value) {
  const big = typeof value === "bigint" ? value : BigInt(value);
  if (big < 0n || big > 0xffffffffffffffffn) {
    throw new RangeError("u64 out of range");
  }
  const out = new Uint8Array(8);
  let rest = big;
  for (let i = 7; i >= 0; i--) {
    out[i] = Number(rest & 0xffn);
    rest >>= 8n;
  }
  return out;
}
export function decodeU64(bytes, offset = 0) {
  assertBytes(bytes);
  if (offset + 8 > bytes.length) {
    throw new RangeError("truncated u64");
  }
  let value = 0n;
  for (let i = 0; i < 8; i++) {
    value = (value << 8n) | BigInt(bytes[offset + i]);
  }
  return value;
}
export function encodeLengthPrefixed(bytes) {
  assertBytes(bytes);
  return concatBytes([encodeVarint(bytes.length), bytes]);
}
export function decodeLengthPrefixed(bytes, offset = 0) {
  const head = decodeVarint(bytes, offset);
  const start = head.nextOffset;
  const end = start + head.value;
  if (end > bytes.length) {
    throw new RangeError("truncated length-prefixed field");
  }
  return { value: bytes.subarray(start, end), nextOffset: end };
}
export class ByteWriter {
  constructor() {
    this.parts = [];
    this.length = 0;
  }
  write(bytes) {
    assertBytes(bytes);
    this.parts.push(Uint8Array.from(bytes));
    this.length += bytes.length;
    return this;
  }
  writeByte(byte) {
    if (!Number.isInteger(byte) || byte < 0 || byte > 255) {
      throw new RangeError("byte out of range");
    }
    return this.write(Uint8Array.from([byte]));
  }
  writeVarint(value) {
    return this.write(encodeVarint(value));
  }
  writeU32(value) {
    return this.write(encodeU32(value));
  }
  writeU64(value) {
    return this.write(encodeU64(value));
  }
  writeString(text) {
    return this.write(encodeLengthPrefixed(utf8Encode(text)));
  }
  writeBytesField(bytes) {
    return this.write(encodeLengthPrefixed(bytes));
  }
  writeBoolean(flag) {
    return this.writeByte(flag ? 1 : 0);
  }
  toBytes() {
    return concatBytes(this.parts);
  }
  clear() {
    this.parts = [];
    this.length = 0;
    return this;
  }
}
export class ByteReader {
  constructor(bytes) {
    assertBytes(bytes);
    this.bytes = bytes;
    this.offset = 0;
  }
  remaining() {
    return this.bytes.length - this.offset;
  }
  eof() {
    return this.offset >= this.bytes.length;
  }
  read(length) {
    if (!Number.isInteger(length) || length < 0) {
      throw new RangeError("length must be non-negative integer");
    }
    if (this.offset + length > this.bytes.length) {
      throw new RangeError("read past end of buffer");
    }
    const out = this.bytes.subarray(this.offset, this.offset + length);
    this.offset += length;
    return Uint8Array.from(out);
  }
  readByte() {
    return this.read(1)[0];
  }
  readVarint() {
    const result = decodeVarint(this.bytes, this.offset);
    this.offset = result.nextOffset;
    return result.value;
  }
  readU32() {
    const value = decodeU32(this.bytes, this.offset);
    this.offset += 4;
    return value;
  }
  readU64() {
    const value = decodeU64(this.bytes, this.offset);
    this.offset += 8;
    return value;
  }
  readBytesField() {
    const length = this.readVarint();
    return this.read(length);
  }
  readString() {
    return utf8Decode(this.readBytesField());
  }
  readBoolean() {
    const byte = this.readByte();
    if (byte !== 0 && byte !== 1) {
      throw new RangeError("invalid boolean byte");
    }
    return byte === 1;
  }
  expectEof() {
    if (!this.eof()) {
      throw new RangeError(`trailing bytes: ${this.remaining()}`);
    }
    return true;
  }
  peek(length) {
    if (this.offset + length > this.bytes.length) {
      throw new RangeError("peek past end of buffer");
    }
    return this.bytes.subarray(this.offset, this.offset + length);
  }
  skip(length) {
    this.read(length);
    return this;
  }
}
export function stableStringify(value) {
  if (value === null) {
    return "null";
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new RangeError("non-finite number not serializable");
    }
    return JSON.stringify(value);
  }
  if (typeof value === "string" || typeof value === "boolean") {
    return JSON.stringify(value);
  }
  if (value instanceof Uint8Array) {
    return JSON.stringify({ $bytes: base64Encode(value, true) });
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  }
  if (typeof value === "object") {
    const keys = Object.keys(value).sort();
    const parts = [];
    for (const key of keys) {
      if (value[key] === undefined) {
        continue;
      }
      parts.push(`${JSON.stringify(key)}:${stableStringify(value[key])}`);
    }
    return `{${parts.join(",")}}`;
  }
  throw new TypeError(`cannot stable-stringify ${typeof value}`);
}
export function stableHashHex(value) {
  return sha256Hex(utf8Encode(stableStringify(value)));
}
export function deepCloneJson(value) {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (value instanceof Uint8Array) {
    return Uint8Array.from(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => deepCloneJson(item));
  }
  const out = {};
  for (const key of Object.keys(value)) {
    out[key] = deepCloneJson(value[key]);
  }
  return out;
}
export function deepEqualJson(a, b) {
  return stableStringify(a) === stableStringify(b);
}
export function splitBytes(bytes, size) {
  assertBytes(bytes);
  if (!Number.isInteger(size) || size < 1) {
    throw new RangeError("chunk size must be positive integer");
  }
  const out = [];
  for (let i = 0; i < bytes.length; i += size) {
    out.push(Uint8Array.from(bytes.subarray(i, Math.min(bytes.length, i + size))));
  }
  if (bytes.length === 0) {
    out.push(new Uint8Array(0));
  }
  return out;
}
export function randomBytes(length, rng = null) {
  if (!Number.isInteger(length) || length < 0) {
    throw new RangeError("length must be non-negative integer");
  }
  const out = new Uint8Array(length);
  if (rng) {
    for (let i = 0; i < length; i++) {
      out[i] = Math.floor(rng() * 256) & 0xff;
    }
    return out;
  }
  if (globalThis.crypto && typeof globalThis.crypto.getRandomValues === "function") {
    globalThis.crypto.getRandomValues(out);
    return out;
  }
  for (let i = 0; i < length; i++) {
    out[i] = Math.floor(Math.random() * 256);
  }
  return out;
}
export function seededRng(seedText) {
  let state = 0;
  const seed = utf8Encode(String(seedText));
  for (let i = 0; i < seed.length; i++) {
    state = (Math.imul(state ^ seed[i], 2654435761)) >>> 0;
  }
  if (state === 0) {
    state = 0x9e3779b9;
  }
  return function next() {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state / 0x100000000;
  };
}
export function compareStrings(a, b) {
  if (a < b) {
    return -1;
  }
  if (a > b) {
    return 1;
  }
  return 0;
}
export function sortedKeys(map) {
  return [...map.keys()].sort(compareStrings);
}
export function sumNumbers(values) {
  let total = 0;
  for (const value of values) {
    total += value;
  }
  return total;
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
