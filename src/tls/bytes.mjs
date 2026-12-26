export class TlsError extends Error {
  constructor(message, alert = null) {
    super(message);
    this.name = "TlsError";
    this.alert = alert;
  }
}
export function fail(message, alert = null) {
  throw new TlsError(message, alert);
}
export function isBytes(value) {
  return value instanceof Uint8Array;
}
export function assertBytes(value, name = "value") {
  if (!isBytes(value)) {
    fail(`${name} must be a Uint8Array`);
  }
  return value;
}
export function assertLength(value, expected, name = "value") {
  assertBytes(value, name);
  if (value.length !== expected) {
    fail(`${name} must be ${expected} bytes, got ${value.length}`);
  }
  return value;
}
export function assertMinLength(value, minimum, name = "value") {
  assertBytes(value, name);
  if (value.length < minimum) {
    fail(`${name} must be at least ${minimum} bytes, got ${value.length}`);
  }
  return value;
}
export function assertMaxLength(value, maximum, name = "value") {
  assertBytes(value, name);
  if (value.length > maximum) {
    fail(`${name} must be at most ${maximum} bytes, got ${value.length}`);
  }
  return value;
}
export function assertInteger(value, name = "value") {
  if (!Number.isSafeInteger(value)) {
    fail(`${name} must be a safe integer`);
  }
  return value;
}
export function assertRange(value, minimum, maximum, name = "value") {
  assertInteger(value, name);
  if (value < minimum || value > maximum) {
    fail(`${name} must be between ${minimum} and ${maximum}, got ${value}`);
  }
  return value;
}
export function cloneBytes(value) {
  assertBytes(value);
  const out = new Uint8Array(value.length);
  out.set(value);
  return out;
}
export function zeroBytes(length) {
  assertRange(length, 0, 0x7fffffff, "length");
  return new Uint8Array(length);
}
export function filledBytes(length, byte) {
  assertRange(length, 0, 0x7fffffff, "length");
  assertRange(byte, 0, 255, "byte");
  const out = new Uint8Array(length);
  out.fill(byte);
  return out;
}
export function concatBytes(parts) {
  if (!Array.isArray(parts)) {
    fail("parts must be an array");
  }
  let total = 0;
  for (const part of parts) {
    assertBytes(part, "part");
    total += part.length;
    if (total > 0x7fffffff) {
      fail("concatenated byte string is too large");
    }
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}
export function concat2(a, b) {
  return concatBytes([a, b]);
}
export function concat3(a, b, c) {
  return concatBytes([a, b, c]);
}
export function sliceBytes(value, start, end = undefined) {
  assertBytes(value);
  const from = start === undefined ? 0 : start;
  const to = end === undefined ? value.length : end;
  assertRange(from, 0, value.length, "start");
  assertRange(to, from, value.length, "end");
  return value.slice(from, to);
}
export function bytesEqual(a, b) {
  assertBytes(a, "a");
  assertBytes(b, "b");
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
export function constantTimeEqual(a, b) {
  assertBytes(a, "a");
  assertBytes(b, "b");
  let diff = a.length ^ b.length;
  const limit = Math.max(a.length, b.length);
  for (let i = 0; i < limit; i++) {
    const av = i < a.length ? a[i] : 0;
    const bv = i < b.length ? b[i] : 0;
    diff |= av ^ bv;
  }
  return diff === 0;
}
export function compareBytes(a, b) {
  assertBytes(a, "a");
  assertBytes(b, "b");
  const limit = Math.min(a.length, b.length);
  for (let i = 0; i < limit; i++) {
    if (a[i] !== b[i]) {
      return a[i] < b[i] ? -1 : 1;
    }
  }
  if (a.length === b.length) {
    return 0;
  }
  return a.length < b.length ? -1 : 1;
}
export function xorBytes(a, b) {
  assertBytes(a, "a");
  assertBytes(b, "b");
  if (a.length !== b.length) {
    fail("xor operands must have equal length");
  }
  const out = new Uint8Array(a.length);
  for (let i = 0; i < a.length; i++) {
    out[i] = a[i] ^ b[i];
  }
  return out;
}
export function xorInto(target, source, offset = 0) {
  assertBytes(target, "target");
  assertBytes(source, "source");
  assertRange(offset, 0, target.length, "offset");
  if (offset + source.length > target.length) {
    fail("xor source overruns target");
  }
  for (let i = 0; i < source.length; i++) {
    target[offset + i] ^= source[i];
  }
  return target;
}
export function zeroize(value) {
  assertBytes(value);
  value.fill(0);
  return value;
}
export function isAllZero(value) {
  assertBytes(value);
  let acc = 0;
  for (const byte of value) {
    acc |= byte;
  }
  return acc === 0;
}
export function countLeadingZeroBytes(value) {
  assertBytes(value);
  let count = 0;
  while (count < value.length && value[count] === 0) {
    count++;
  }
  return count;
}
export function stripLeadingZeroBytes(value) {
  assertBytes(value);
  const count = countLeadingZeroBytes(value);
  if (count === value.length) {
    return new Uint8Array(0);
  }
  return value.slice(count);
}
export function padLeftBytes(value, length, byte = 0) {
  assertBytes(value);
  assertRange(length, 0, 0x7fffffff, "length");
  assertRange(byte, 0, 255, "byte");
  if (value.length > length) {
    fail("value is longer than requested padded length");
  }
  const out = filledBytes(length, byte);
  out.set(value, length - value.length);
  return out;
}
export function padRightBytes(value, length, byte = 0) {
  assertBytes(value);
  assertRange(length, 0, 0x7fffffff, "length");
  assertRange(byte, 0, 255, "byte");
  if (value.length > length) {
    fail("value is longer than requested padded length");
  }
  const out = filledBytes(length, byte);
  out.set(value, 0);
  return out;
}
const HEX_DIGITS = "0123456789abcdef";
export function hexEncode(value, uppercase = false) {
  assertBytes(value);
  let out = "";
  for (const byte of value) {
    out += HEX_DIGITS[byte >> 4];
    out += HEX_DIGITS[byte & 15];
  }
  return uppercase ? out.toUpperCase() : out;
}
function hexValue(ch) {
  const code = ch.charCodeAt(0);
  if (code >= 48 && code <= 57) {
    return code - 48;
  }
  if (code >= 97 && code <= 102) {
    return code - 97 + 10;
  }
  if (code >= 65 && code <= 70) {
    return code - 65 + 10;
  }
  return -1;
}
export function hexDecode(text) {
  if (typeof text !== "string") {
    fail("hex input must be a string");
  }
  const clean = text.replace(/\s+/g, "");
  if (clean.length % 2 !== 0) {
    fail("hex input must have even length");
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    const hi = hexValue(clean[i * 2]);
    const lo = hexValue(clean[i * 2 + 1]);
    if (hi < 0 || lo < 0) {
      fail(`invalid hex character at position ${i * 2}`);
    }
    out[i] = (hi << 4) | lo;
  }
  return out;
}
const B64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const B64URL_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
function base64EncodeWith(value, alphabet, padding) {
  assertBytes(value);
  let out = "";
  for (let i = 0; i < value.length; i += 3) {
    const remaining = value.length - i;
    const b0 = value[i];
    const b1 = remaining > 1 ? value[i + 1] : 0;
    const b2 = remaining > 2 ? value[i + 2] : 0;
    out += alphabet[b0 >> 2];
    out += alphabet[((b0 & 3) << 4) | (b1 >> 4)];
    if (remaining > 1) {
      out += alphabet[((b1 & 15) << 2) | (b2 >> 6)];
    } else if (padding) {
      out += "=";
    }
    if (remaining > 2) {
      out += alphabet[b2 & 63];
    } else if (padding) {
      out += "=";
    }
  }
  return out;
}
export function base64Encode(value) {
  return base64EncodeWith(value, B64_ALPHABET, true);
}
export function base64UrlEncode(value) {
  return base64EncodeWith(value, B64URL_ALPHABET, false);
}
function base64Value(ch, urlSafe) {
  const alphabet = urlSafe ? B64URL_ALPHABET : B64_ALPHABET;
  const index = alphabet.indexOf(ch);
  return index;
}
function base64DecodeWith(text, urlSafe) {
  if (typeof text !== "string") {
    fail("base64 input must be a string");
  }
  let clean = text.replace(/\s+/g, "");
  let padding = 0;
  while (clean.endsWith("=")) {
    padding++;
    clean = clean.slice(0, -1);
  }
  if (padding > 2) {
    fail("invalid base64 padding");
  }
  if (clean.length % 4 === 1) {
    fail("invalid base64 length");
  }
  const outLength = Math.floor((clean.length * 6) / 8);
  const out = new Uint8Array(outLength);
  let buffer = 0;
  let bits = 0;
  let written = 0;
  for (const ch of clean) {
    const value = base64Value(ch, urlSafe);
    if (value < 0) {
      fail(`invalid base64 character ${ch}`);
    }
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[written] = (buffer >> bits) & 255;
      written++;
    }
  }
  if (written !== outLength) {
    fail("base64 length mismatch");
  }
  return out;
}
export function base64Decode(text) {
  return base64DecodeWith(text, false);
}
export function base64UrlDecode(text) {
  return base64DecodeWith(text, true);
}
export function utf8Encode(text) {
  if (typeof text !== "string") {
    fail("utf8 input must be a string");
  }
  return new TextEncoder().encode(text);
}
export function utf8Decode(value, fatal = true) {
  assertBytes(value);
  try {
    return new TextDecoder("utf-8", { fatal }).decode(value);
  } catch {
    fail("invalid utf-8 byte string");
  }
}
export function asciiEncode(text) {
  if (typeof text !== "string") {
    fail("ascii input must be a string");
  }
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code > 127) {
      fail(`non-ascii character at position ${i}`);
    }
    out[i] = code;
  }
  return out;
}
export function asciiDecode(value) {
  assertBytes(value);
  let out = "";
  for (let i = 0; i < value.length; i++) {
    if (value[i] > 127) {
      fail(`non-ascii byte at position ${i}`);
    }
    out += String.fromCharCode(value[i]);
  }
  return out;
}
export function latin1Decode(value) {
  assertBytes(value);
  let out = "";
  for (const byte of value) {
    out += String.fromCharCode(byte);
  }
  return out;
}
export function encodeU8(value) {
  assertRange(value, 0, 255, "u8");
  return Uint8Array.of(value);
}
export function encodeU16BE(value) {
  assertRange(value, 0, 65535, "u16");
  return Uint8Array.of((value >> 8) & 255, value & 255);
}
export function encodeU24BE(value) {
  assertRange(value, 0, 16777215, "u24");
  return Uint8Array.of((value >> 16) & 255, (value >> 8) & 255, value & 255);
}
export function encodeU32BE(value) {
  assertRange(value, 0, 4294967295, "u32");
  const out = new Uint8Array(4);
  out[0] = Math.floor(value / 16777216) & 255;
  out[1] = Math.floor(value / 65536) & 255;
  out[2] = Math.floor(value / 256) & 255;
  out[3] = value & 255;
  return out;
}
export function encodeU64BE(value) {
  if (typeof value !== "bigint") {
    fail("u64 value must be a bigint");
  }
  if (value < 0n || value > 0xffffffffffffffffn) {
    fail("u64 value out of range");
  }
  const out = new Uint8Array(8);
  let rest = value;
  for (let i = 7; i >= 0; i--) {
    out[i] = Number(rest & 255n);
    rest >>= 8n;
  }
  return out;
}
export function encodeU16LE(value) {
  assertRange(value, 0, 65535, "u16");
  return Uint8Array.of(value & 255, (value >> 8) & 255);
}
export function encodeU32LE(value) {
  assertRange(value, 0, 4294967295, "u32");
  const out = new Uint8Array(4);
  out[0] = value & 255;
  out[1] = Math.floor(value / 256) & 255;
  out[2] = Math.floor(value / 65536) & 255;
  out[3] = Math.floor(value / 16777216) & 255;
  return out;
}
export function decodeU16BE(value, offset = 0) {
  assertBytes(value);
  assertRange(offset, 0, Math.max(0, value.length - 2), "offset");
  if (offset + 2 > value.length) {
    fail("u16 read overruns buffer");
  }
  return (value[offset] << 8) | value[offset + 1];
}
export function decodeU24BE(value, offset = 0) {
  assertBytes(value);
  if (offset < 0 || offset + 3 > value.length) {
    fail("u24 read overruns buffer");
  }
  return (value[offset] << 16) | (value[offset + 1] << 8) | value[offset + 2];
}
export function decodeU32BE(value, offset = 0) {
  assertBytes(value);
  if (offset < 0 || offset + 4 > value.length) {
    fail("u32 read overruns buffer");
  }
  return value[offset] * 16777216 + value[offset + 1] * 65536 + value[offset + 2] * 256 + value[offset + 3];
}
export function decodeU64BE(value, offset = 0) {
  assertBytes(value);
  if (offset < 0 || offset + 8 > value.length) {
    fail("u64 read overruns buffer");
  }
  let out = 0n;
  for (let i = 0; i < 8; i++) {
    out = (out << 8n) | BigInt(value[offset + i]);
  }
  return out;
}
export function decodeU16LE(value, offset = 0) {
  assertBytes(value);
  if (offset < 0 || offset + 2 > value.length) {
    fail("u16le read overruns buffer");
  }
  return value[offset] | (value[offset + 1] << 8);
}
export function decodeU32LE(value, offset = 0) {
  assertBytes(value);
  if (offset < 0 || offset + 4 > value.length) {
    fail("u32le read overruns buffer");
  }
  return value[offset] + value[offset + 1] * 256 + value[offset + 2] * 65536 + value[offset + 3] * 16777216;
}
export function bytesToBigIntBE(value) {
  assertBytes(value);
  let out = 0n;
  for (const byte of value) {
    out = (out << 8n) | BigInt(byte);
  }
  return out;
}
export function bytesToBigIntLE(value) {
  assertBytes(value);
  let out = 0n;
  for (let i = value.length - 1; i >= 0; i--) {
    out = (out << 8n) | BigInt(value[i]);
  }
  return out;
}
export function bigIntByteLength(value) {
  if (typeof value !== "bigint") {
    fail("value must be a bigint");
  }
  if (value < 0n) {
    fail("negative bigint has no unsigned byte length");
  }
  if (value === 0n) {
    return 1;
  }
  let rest = value;
  let count = 0;
  while (rest > 0n) {
    count++;
    rest >>= 8n;
  }
  return count;
}
export function bigIntToBytesBE(value, length = undefined) {
  if (typeof value !== "bigint") {
    fail("value must be a bigint");
  }
  if (value < 0n) {
    fail("cannot encode negative bigint as unsigned bytes");
  }
  const needed = value === 0n ? 1 : bigIntByteLength(value);
  const size = length === undefined ? needed : length;
  assertRange(size, 0, 1048576, "length");
  if (size < needed && !(value === 0n && size === 0)) {
    fail("bigint does not fit in requested length");
  }
  const out = new Uint8Array(size);
  let rest = value;
  for (let i = size - 1; i >= 0; i--) {
    out[i] = Number(rest & 255n);
    rest >>= 8n;
  }
  return out;
}
export function bigIntToBytesLE(value, length = undefined) {
  const be = bigIntToBytesBE(value, length);
  const out = new Uint8Array(be.length);
  for (let i = 0; i < be.length; i++) {
    out[i] = be[be.length - 1 - i];
  }
  return out;
}
export function reverseBytes(value) {
  assertBytes(value);
  const out = new Uint8Array(value.length);
  for (let i = 0; i < value.length; i++) {
    out[i] = value[value.length - 1 - i];
  }
  return out;
}
export function bitLengthOfBytes(value) {
  assertBytes(value);
  const stripped = stripLeadingZeroBytes(value);
  if (stripped.length === 0) {
    return 0;
  }
  let top = stripped[0];
  let bits = 0;
  while (top > 0) {
    bits++;
    top >>= 1;
  }
  return (stripped.length - 1) * 8 + bits;
}
export function getBitBE(value, bitIndex) {
  assertBytes(value);
  assertRange(bitIndex, 0, Math.max(0, value.length * 8 - 1), "bitIndex");
  const byteIndex = Math.floor(bitIndex / 8);
  const bitInByte = 7 - (bitIndex % 8);
  return (value[byteIndex] >> bitInByte) & 1;
}
export function getBitLE(value, bitIndex) {
  assertBytes(value);
  assertRange(bitIndex, 0, Math.max(0, value.length * 8 - 1), "bitIndex");
  const byteIndex = Math.floor(bitIndex / 8);
  const bitInByte = bitIndex % 8;
  return (value[byteIndex] >> bitInByte) & 1;
}
export class ByteReader {
  constructor(value, label = "buffer") {
    assertBytes(value, label);
    this.buffer = value;
    this.offset = 0;
    this.label = label;
  }
  get remaining() {
    return this.buffer.length - this.offset;
  }
  get position() {
    return this.offset;
  }
  get length() {
    return this.buffer.length;
  }
  eof() {
    return this.remaining === 0;
  }
  require(count, what = "field") {
    assertRange(count, 0, 0x7fffffff, "count");
    if (this.remaining < count) {
      fail(`${this.label}: truncated ${what}, need ${count}, have ${this.remaining}`, 50);
    }
  }
  peek(count) {
    this.require(count, "peek");
    return this.buffer.slice(this.offset, this.offset + count);
  }
  peekByte() {
    this.require(1, "byte");
    return this.buffer[this.offset];
  }
  read(count, what = "bytes") {
    this.require(count, what);
    const out = this.buffer.slice(this.offset, this.offset + count);
    this.offset += count;
    return out;
  }
  readByte(what = "byte") {
    this.require(1, what);
    const out = this.buffer[this.offset];
    this.offset += 1;
    return out;
  }
  readU16(what = "u16") {
    this.require(2, what);
    const out = decodeU16BE(this.buffer, this.offset);
    this.offset += 2;
    return out;
  }
  readU24(what = "u24") {
    this.require(3, what);
    const out = decodeU24BE(this.buffer, this.offset);
    this.offset += 3;
    return out;
  }
  readU32(what = "u32") {
    this.require(4, what);
    const out = decodeU32BE(this.buffer, this.offset);
    this.offset += 4;
    return out;
  }
  readU64(what = "u64") {
    this.require(8, what);
    const out = decodeU64BE(this.buffer, this.offset);
    this.offset += 8;
    return out;
  }
  readVector8(what = "vector8") {
    const length = this.readByte(`${what} length`);
    return this.read(length, what);
  }
  readVector16(what = "vector16") {
    const length = this.readU16(`${what} length`);
    return this.read(length, what);
  }
  readVector24(what = "vector24") {
    const length = this.readU24(`${what} length`);
    return this.read(length, what);
  }
  readVector32(what = "vector32") {
    const length = this.readU32(`${what} length`);
    if (length > 16777216) {
      fail(`${this.label}: ${what} length ${length} is implausible`, 50);
    }
    return this.read(length, what);
  }
  subReader(count, what = "substructure") {
    const slice = this.read(count, what);
    return new ByteReader(slice, what);
  }
  vectorReader8(what = "vector8") {
    return new ByteReader(this.readVector8(what), what);
  }
  vectorReader16(what = "vector16") {
    return new ByteReader(this.readVector16(what), what);
  }
  vectorReader24(what = "vector24") {
    return new ByteReader(this.readVector24(what), what);
  }
  skip(count, what = "skipped field") {
    this.require(count, what);
    this.offset += count;
  }
  expectByte(expected, what = "byte") {
    const actual = this.readByte(what);
    if (actual !== expected) {
      fail(`${this.label}: expected ${what} ${expected}, got ${actual}`, 50);
    }
    return actual;
  }
  expectBytes(expected, what = "bytes") {
    assertBytes(expected, "expected");
    const actual = this.read(expected.length, what);
    if (!bytesEqual(actual, expected)) {
      fail(`${this.label}: ${what} mismatch`, 50);
    }
    return actual;
  }
  readAscii(count, what = "ascii") {
    return asciiDecode(this.read(count, what));
  }
  readUtf8(count, what = "utf8") {
    return utf8Decode(this.read(count, what));
  }
  rest() {
    const out = this.buffer.slice(this.offset);
    this.offset = this.buffer.length;
    return out;
  }
  ensureDone(what = "structure") {
    if (!this.eof()) {
      fail(`${this.label}: ${this.remaining} trailing bytes in ${what}`, 50);
    }
  }
  clone() {
    const copy = new ByteReader(this.buffer, this.label);
    copy.offset = this.offset;
    return copy;
  }
  rewind() {
    this.offset = 0;
  }
}
export class ByteWriter {
  constructor() {
    this.parts = [];
    this.size = 0;
  }
  get length() {
    return this.size;
  }
  write(value) {
    assertBytes(value);
    this.parts.push(cloneBytes(value));
    this.size += value.length;
    return this;
  }
  writeByte(value) {
    this.write(encodeU8(value));
    return this;
  }
  writeU16(value) {
    this.write(encodeU16BE(value));
    return this;
  }
  writeU24(value) {
    this.write(encodeU24BE(value));
    return this;
  }
  writeU32(value) {
    this.write(encodeU32BE(value));
    return this;
  }
  writeU64(value) {
    this.write(encodeU64BE(value));
    return this;
  }
  writeVector8(value) {
    assertBytes(value);
    assertRange(value.length, 0, 255, "vector8 length");
    this.writeByte(value.length);
    this.write(value);
    return this;
  }
  writeVector16(value) {
    assertBytes(value);
    assertRange(value.length, 0, 65535, "vector16 length");
    this.writeU16(value.length);
    this.write(value);
    return this;
  }
  writeVector24(value) {
    assertBytes(value);
    assertRange(value.length, 0, 16777215, "vector24 length");
    this.writeU24(value.length);
    this.write(value);
    return this;
  }
  writeVector32(value) {
    assertBytes(value);
    this.writeU32(value.length);
    this.write(value);
    return this;
  }
  writeAscii(text) {
    this.write(asciiEncode(text));
    return this;
  }
  writeUtf8(text) {
    this.write(utf8Encode(text));
    return this;
  }
  writeZeros(count) {
    this.write(zeroBytes(count));
    return this;
  }
  writeRepeated(byte, count) {
    this.write(filledBytes(count, byte));
    return this;
  }
  build() {
    return concatBytes(this.parts);
  }
  clear() {
    this.parts = [];
    this.size = 0;
    return this;
  }
}
export function lengthPrefixed8(value) {
  const writer = new ByteWriter();
  writer.writeVector8(value);
  return writer.build();
}
export function lengthPrefixed16(value) {
  const writer = new ByteWriter();
  writer.writeVector16(value);
  return writer.build();
}
export function lengthPrefixed24(value) {
  const writer = new ByteWriter();
  writer.writeVector24(value);
  return writer.build();
}
export function fingerprintHex(value, groupSize = 2, separator = ":") {
  assertBytes(value);
  assertRange(groupSize, 1, 16, "groupSize");
  const hex = hexEncode(value);
  const groups = [];
  for (let i = 0; i < hex.length; i += groupSize * 2) {
    groups.push(hex.slice(i, i + groupSize * 2));
  }
  return groups.join(separator);
}
export function pemEncode(label, der, lineLength = 64) {
  if (typeof label !== "string" || label.length === 0) {
    fail("pem label must be a non-empty string");
  }
  assertBytes(der, "der");
  assertRange(lineLength, 16, 76, "lineLength");
  const body = base64Encode(der);
  const lines = [];
  lines.push(`-----BEGIN ${label}-----`);
  for (let i = 0; i < body.length; i += lineLength) {
    lines.push(body.slice(i, i + lineLength));
  }
  lines.push(`-----END ${label}-----`);
  return lines.join("\n") + "\n";
}
export function pemDecode(text, expectedLabel = undefined) {
  if (typeof text !== "string") {
    fail("pem input must be a string");
  }
  const beginMatch = text.match(/-----BEGIN ([A-Z0-9 ]+)-----/);
  if (!beginMatch) {
    fail("pem begin marker not found");
  }
  const label = beginMatch[1].trim();
  if (expectedLabel !== undefined && label !== expectedLabel) {
    fail(`pem label ${label} does not match ${expectedLabel}`);
  }
  const endMarker = `-----END ${label}-----`;
  const start = beginMatch.index + beginMatch[0].length;
  const end = text.indexOf(endMarker, start);
  if (end < 0) {
    fail("pem end marker not found");
  }
  const body = text.slice(start, end);
  return { label, der: base64Decode(body) };
}
