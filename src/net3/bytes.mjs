import { encodeVarint, decodeVarintNumber } from "./varint.mjs";
export class ByteError extends Error {
  constructor(message) {
    super(message);
    this.name = "ByteError";
    this.code = "BYTE_ERROR";
  }
}
export function assertBytes(value, name = "bytes") {
  if (!(value instanceof Uint8Array)) {
    throw new ByteError(name + " must be Uint8Array");
  }
  return value;
}
export function concatBytes(parts) {
  let total = 0;
  for (const part of parts) {
    assertBytes(part, "part");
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
  if (!(a instanceof Uint8Array) || !(b instanceof Uint8Array)) {
    return false;
  }
  if (a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}
export function bytesToHex(bytes) {
  assertBytes(bytes);
  let out = "";
  for (const byte of bytes) {
    out += byte.toString(16).padStart(2, "0");
  }
  return out;
}
export function hexToBytes(hex) {
  if (typeof hex !== "string") {
    throw new ByteError("hex must be string");
  }
  const clean = hex.startsWith("0x") ? hex.slice(2) : hex;
  if (clean.length % 2 !== 0) {
    throw new ByteError("hex length must be even");
  }
  if (!/^[0-9a-fA-F]*$/.test(clean)) {
    throw new ByteError("invalid hex digit");
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}
export function textToBytes(text) {
  return new TextEncoder().encode(String(text));
}
export function bytesToText(bytes) {
  assertBytes(bytes);
  return new TextDecoder().decode(bytes);
}
export function fnv1a32(bytes, seed = 2166136261) {
  assertBytes(bytes);
  let hash = seed >>> 0;
  for (const byte of bytes) {
    hash ^= byte;
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash >>> 0;
}
export function fnv1a64(bytes, seed = 14695981039346656037n) {
  assertBytes(bytes);
  let hash = BigInt(seed);
  const prime = 1099511628211n;
  const mask = (1n << 64n) - 1n;
  for (const byte of bytes) {
    hash ^= BigInt(byte);
    hash = (hash * prime) & mask;
  }
  return hash;
}
export function checksum16(bytes) {
  assertBytes(bytes);
  let sum = 0;
  for (let i = 0; i < bytes.length; i += 2) {
    const hi = bytes[i];
    const lo = i + 1 < bytes.length ? bytes[i + 1] : 0;
    sum += (hi << 8) | lo;
    sum = (sum & 65535) + (sum >> 16);
  }
  return (~sum) & 65535;
}
export function xorBytes(a, b) {
  assertBytes(a);
  assertBytes(b);
  const len = Math.max(a.length, b.length);
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = (a[i % Math.max(1, a.length)] || 0) ^ (b[i % Math.max(1, b.length)] || 0);
  }
  return out;
}
export function expandKey(seedBytes, length, label = "net3") {
  assertBytes(seedBytes, "seed");
  const labelBytes = textToBytes(label);
  const out = new Uint8Array(length);
  let produced = 0;
  let counter = 0;
  while (produced < length) {
    const blockSeed = concatBytes([seedBytes, labelBytes, new Uint8Array([counter & 255, (counter >> 8) & 255])]);
    let state = fnv1a64(blockSeed);
    for (let i = 0; i < 8 && produced < length; i++) {
      state ^= state << 13n;
      state ^= state >> 7n;
      state ^= state << 17n;
      state &= (1n << 64n) - 1n;
      out[produced] = Number(state & 255n);
      produced++;
    }
    counter++;
  }
  return out;
}
export class SeededRandom {
  constructor(seed = 1) {
    this.state = (seed >>> 0) || 2654435769;
    this.calls = 0;
  }
  nextU32() {
    let x = this.state >>> 0;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.state = x >>> 0;
    this.calls++;
    return this.state;
  }
  nextFloat() {
    return this.nextU32() / 4294967296;
  }
  nextInt(maxExclusive) {
    if (!Number.isInteger(maxExclusive) || maxExclusive <= 0) {
      throw new ByteError("maxExclusive must be positive integer");
    }
    return Math.floor(this.nextFloat() * maxExclusive);
  }
  nextRange(min, max) {
    if (max < min) {
      throw new ByteError("max below min");
    }
    return min + this.nextFloat() * (max - min);
  }
  nextBytes(length) {
    const out = new Uint8Array(length);
    for (let i = 0; i < length; i++) {
      out[i] = this.nextU32() & 255;
    }
    return out;
  }
  chance(probability) {
    if (probability < 0 || probability > 1) {
      throw new ByteError("probability out of range");
    }
    return this.nextFloat() < probability;
  }
  shuffle(array) {
    const out = array.slice();
    for (let i = out.length - 1; i > 0; i--) {
      const j = this.nextInt(i + 1);
      const tmp = out[i];
      out[i] = out[j];
      out[j] = tmp;
    }
    return out;
  }
  pick(array) {
    if (array.length === 0) {
      throw new ByteError("cannot pick from empty array");
    }
    return array[this.nextInt(array.length)];
  }
  clone() {
    const copy = new SeededRandom(this.state);
    copy.calls = this.calls;
    return copy;
  }
}
export class ByteWriter {
  constructor() {
    this.parts = [];
    this.length = 0;
  }
  push(bytes) {
    assertBytes(bytes);
    this.parts.push(bytes.slice());
    this.length += bytes.length;
    return this;
  }
  u8(value) {
    return this.push(new Uint8Array([value & 255]));
  }
  u16(value) {
    return this.push(new Uint8Array([(value >> 8) & 255, value & 255]));
  }
  u24(value) {
    return this.push(new Uint8Array([(value >> 16) & 255, (value >> 8) & 255, value & 255]));
  }
  u32(value) {
    const v = value >>> 0;
    return this.push(new Uint8Array([(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]));
  }
  u64(value) {
    let v = BigInt(value);
    const out = new Uint8Array(8);
    for (let i = 7; i >= 0; i--) {
      out[i] = Number(v & 255n);
      v >>= 8n;
    }
    return this.push(out);
  }
  varint(value) {
    return this.push(encodeVarint(value));
  }
  bytesField(bytes) {
    this.varint(bytes.length);
    return this.push(bytes);
  }
  fixed(bytes, length) {
    assertBytes(bytes);
    if (bytes.length !== length) {
      throw new ByteError("fixed field length mismatch");
    }
    return this.push(bytes);
  }
  textField(text) {
    return this.bytesField(textToBytes(text));
  }
  padding(count) {
    return this.push(new Uint8Array(count));
  }
  build() {
    return concatBytes(this.parts);
  }
  reset() {
    this.parts = [];
    this.length = 0;
    return this;
  }
}
export class ByteReader {
  constructor(bytes, offset = 0) {
    assertBytes(bytes);
    this.buffer = bytes;
    this.offset = offset;
  }
  get remaining() {
    return this.buffer.length - this.offset;
  }
  get done() {
    return this.remaining <= 0;
  }
  ensure(count) {
    if (count < 0 || this.offset + count > this.buffer.length) {
      throw new ByteError("truncated input");
    }
  }
  u8() {
    this.ensure(1);
    return this.buffer[this.offset++];
  }
  peekU8() {
    this.ensure(1);
    return this.buffer[this.offset];
  }
  u16() {
    this.ensure(2);
    const value = (this.buffer[this.offset] << 8) | this.buffer[this.offset + 1];
    this.offset += 2;
    return value;
  }
  u24() {
    this.ensure(3);
    const value = (this.buffer[this.offset] << 16) | (this.buffer[this.offset + 1] << 8) | this.buffer[this.offset + 2];
    this.offset += 3;
    return value;
  }
  u32() {
    this.ensure(4);
    const value = ((this.buffer[this.offset] << 24) | (this.buffer[this.offset + 1] << 16) | (this.buffer[this.offset + 2] << 8) | this.buffer[this.offset + 3]) >>> 0;
    this.offset += 4;
    return value;
  }
  u64() {
    this.ensure(8);
    let value = 0n;
    for (let i = 0; i < 8; i++) {
      value = (value << 8n) | BigInt(this.buffer[this.offset + i]);
    }
    this.offset += 8;
    return value;
  }
  varint() {
    const decoded = decodeVarintNumber(this.buffer, this.offset);
    this.offset = decoded.nextOffset;
    return decoded.value;
  }
  bytes(count) {
    this.ensure(count);
    const out = this.buffer.slice(this.offset, this.offset + count);
    this.offset += count;
    return out;
  }
  bytesField() {
    const len = this.varint();
    return this.bytes(len);
  }
  textField() {
    return bytesToText(this.bytesField());
  }
  rest() {
    return this.bytes(this.remaining);
  }
  skip(count) {
    this.ensure(count);
    this.offset += count;
  }
  clone() {
    return new ByteReader(this.buffer, this.offset);
  }
  subReader(count) {
    const slice = this.bytes(count);
    return new ByteReader(slice, 0);
  }
}
export function padToLength(bytes, length) {
  assertBytes(bytes);
  if (bytes.length >= length) {
    return bytes.slice();
  }
  const out = new Uint8Array(length);
  out.set(bytes, 0);
  return out;
}
export function splitBytes(bytes, size) {
  assertBytes(bytes);
  if (!Number.isInteger(size) || size <= 0) {
    throw new ByteError("split size must be positive");
  }
  const parts = [];
  for (let i = 0; i < bytes.length; i += size) {
    parts.push(bytes.slice(i, i + size));
  }
  if (parts.length === 0) {
    parts.push(new Uint8Array(0));
  }
  return parts;
}
