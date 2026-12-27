export function clamp(value, lo, hi) {
  if (value < lo) return lo;
  if (value > hi) return hi;
  return value;
}
export function u8(value) {
  return value & 0xff;
}
export function u16(value) {
  return value & 0xffff;
}
export function s8(value) {
  const v = value & 0xff;
  return v >= 0x80 ? v - 0x100 : v;
}
export function s16(value) {
  const v = value & 0xffff;
  return v >= 0x8000 ? v - 0x10000 : v;
}
export function signExtend(value, bits) {
  const mask = (1 << bits) - 1;
  const v = value & mask;
  return v >= 1 << (bits - 1) ? v - (1 << bits) : v;
}
export function hiByte(value) {
  return (value >> 8) & 0xff;
}
export function loByte(value) {
  return value & 0xff;
}
export function joinBytes(hi, lo) {
  return ((hi & 0xff) << 8) | (lo & 0xff);
}
export function hex(value, width = 2) {
  return (value >>> 0).toString(16).toUpperCase().padStart(width, "0");
}
export function hexAddr(value) {
  return "$" + hex(value & 0xffff, 4);
}
export function bin8(value) {
  return (value & 0xff).toString(2).padStart(8, "0");
}
export function parseNumber(text) {
  if (typeof text === "number") return text;
  const t = String(text).trim();
  if (t === "") throw new Error("empty number");
  let sign = 1;
  let body = t;
  if (body.startsWith("-")) {
    sign = -1;
    body = body.slice(1);
  } else if (body.startsWith("+")) {
    body = body.slice(1);
  }
  let value;
  if (/^0x[0-9a-f]+$/i.test(body)) value = parseInt(body.slice(2), 16);
  else if (/^\$[0-9a-f]+$/i.test(body)) value = parseInt(body.slice(1), 16);
  else if (/^0b[01]+$/i.test(body)) value = parseInt(body.slice(2), 2);
  else if (/^%[01]+$/.test(body)) value = parseInt(body.slice(1), 2);
  else if (/^0o[0-7]+$/i.test(body)) value = parseInt(body.slice(2), 8);
  else if (/^[0-9]+$/.test(body)) value = parseInt(body, 10);
  else if (/^'(\\.|[^'])'$/.test(body)) value = decodeCharLiteral(body);
  else throw new Error(`bad number: ${text}`);
  return sign * value;
}
export function decodeCharLiteral(text) {
  const inner = text.slice(1, -1);
  if (inner === "\\n") return 10;
  if (inner === "\\r") return 13;
  if (inner === "\\t") return 9;
  if (inner === "\\0") return 0;
  if (inner === "\\\\") return 92;
  if (inner === "\\'") return 39;
  if (inner.startsWith("\\x")) return parseInt(inner.slice(2), 16);
  return inner.charCodeAt(0);
}
export function isPowerOfTwo(value) {
  return value > 0 && (value & (value - 1)) === 0;
}
export function alignUp(value, alignment) {
  if (!isPowerOfTwo(alignment)) throw new Error("alignment must be power of two");
  return (value + alignment - 1) & ~(alignment - 1);
}
export function alignDown(value, alignment) {
  if (!isPowerOfTwo(alignment)) throw new Error("alignment must be power of two");
  return value & ~(alignment - 1);
}
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();
export function crc32(bytes, seed = 0) {
  let crc = (seed ^ 0xffffffff) >>> 0;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
export function fnv1a(bytes, seed = 0x811c9dc5) {
  let hash = seed >>> 0;
  for (let i = 0; i < bytes.length; i++) {
    hash ^= bytes[i] & 0xff;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}
export function adler32(bytes) {
  let a = 1;
  let b = 0;
  for (let i = 0; i < bytes.length; i++) {
    a = (a + bytes[i]) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}
export function checksum8(bytes) {
  let sum = 0;
  for (let i = 0; i < bytes.length; i++) sum = (sum + bytes[i]) & 0xff;
  return sum;
}
export function xorChecksum(bytes) {
  let value = 0;
  for (let i = 0; i < bytes.length; i++) value ^= bytes[i] & 0xff;
  return value;
}
export class Rng {
  constructor(seed = 0x12345678) {
    this.state = seed >>> 0 || 0x9e3779b9;
  }
  nextU32() {
    let x = this.state;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.state = x >>> 0;
    return this.state;
  }
  nextU8() {
    return this.nextU32() & 0xff;
  }
  nextRange(lo, hi) {
    if (hi <= lo) throw new Error("empty range");
    return lo + (this.nextU32() % (hi - lo));
  }
  nextFloat() {
    return this.nextU32() / 4294967296;
  }
  shuffle(array) {
    for (let i = array.length - 1; i > 0; i--) {
      const j = this.nextRange(0, i + 1);
      const tmp = array[i];
      array[i] = array[j];
      array[j] = tmp;
    }
    return array;
  }
  snapshot() {
    return this.state;
  }
  restore(state) {
    this.state = state >>> 0 || 0x9e3779b9;
  }
}
export class ByteWriter {
  constructor(capacity = 256) {
    this.buffer = new Uint8Array(capacity);
    this.length = 0;
  }
  ensure(extra) {
    if (this.length + extra <= this.buffer.length) return;
    let next = this.buffer.length * 2;
    while (next < this.length + extra) next *= 2;
    const grown = new Uint8Array(next);
    grown.set(this.buffer.subarray(0, this.length));
    this.buffer = grown;
  }
  u8(value) {
    this.ensure(1);
    this.buffer[this.length++] = value & 0xff;
    return this;
  }
  u16le(value) {
    this.u8(value);
    this.u8(value >> 8);
    return this;
  }
  u16be(value) {
    this.u8(value >> 8);
    this.u8(value);
    return this;
  }
  u32le(value) {
    this.u16le(value & 0xffff);
    this.u16le((value >>> 16) & 0xffff);
    return this;
  }
  bytes(data) {
    this.ensure(data.length);
    this.buffer.set(data, this.length);
    this.length += data.length;
    return this;
  }
  ascii(text, padTo = 0) {
    for (let i = 0; i < text.length; i++) this.u8(text.charCodeAt(i));
    for (let i = text.length; i < padTo; i++) this.u8(0);
    return this;
  }
  fill(byte, count) {
    for (let i = 0; i < count; i++) this.u8(byte);
    return this;
  }
  patchU16le(offset, value) {
    this.buffer[offset] = value & 0xff;
    this.buffer[offset + 1] = (value >> 8) & 0xff;
  }
  patchU32le(offset, value) {
    this.patchU16le(offset, value & 0xffff);
    this.patchU16le(offset + 2, (value >>> 16) & 0xffff);
  }
  toBytes() {
    return this.buffer.slice(0, this.length);
  }
}
export class ByteReader {
  constructor(bytes) {
    this.data = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes);
    this.pos = 0;
  }
  remaining() {
    return this.data.length - this.pos;
  }
  eof() {
    return this.pos >= this.data.length;
  }
  need(count) {
    if (this.remaining() < count) throw new Error("unexpected end of data");
  }
  u8() {
    this.need(1);
    return this.data[this.pos++];
  }
  u16le() {
    const lo = this.u8();
    const hi = this.u8();
    return lo | (hi << 8);
  }
  u16be() {
    const hi = this.u8();
    const lo = this.u8();
    return (hi << 8) | lo;
  }
  u32le() {
    const lo = this.u16le();
    const hi = this.u16le();
    return (lo | (hi << 16)) >>> 0;
  }
  bytes(count) {
    this.need(count);
    const out = this.data.slice(this.pos, this.pos + count);
    this.pos += count;
    return out;
  }
  ascii(count) {
    const data = this.bytes(count);
    let text = "";
    for (const byte of data) {
      if (byte === 0) break;
      text += String.fromCharCode(byte);
    }
    return text;
  }
  seek(pos) {
    if (pos < 0 || pos > this.data.length) throw new Error("seek out of range");
    this.pos = pos;
  }
  skip(count) {
    this.need(count);
    this.pos += count;
  }
}
export function bytesEqual(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}
export function findBytes(haystack, needle, from = 0) {
  outer: for (let i = from; i + needle.length <= haystack.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    return i;
  }
  return -1;
}
export function rotateLeft8(value, count) {
  const n = count & 7;
  const v = value & 0xff;
  return n === 0 ? v : ((v << n) | (v >> (8 - n))) & 0xff;
}
export function rotateRight8(value, count) {
  const n = count & 7;
  const v = value & 0xff;
  return n === 0 ? v : ((v >> n) | (v << (8 - n))) & 0xff;
}
export function swapNibbles(value) {
  const v = value & 0xff;
  return ((v << 4) | (v >> 4)) & 0xff;
}
export function parity8(value) {
  let v = value & 0xff;
  v ^= v >> 4;
  v ^= v >> 2;
  v ^= v >> 1;
  return (v & 1) === 0;
}
export function popcount(value) {
  let v = value >>> 0;
  let count = 0;
  while (v !== 0) {
    v &= v - 1;
    count++;
  }
  return count;
}
export function textToBytes(text) {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i) & 0xff;
  return out;
}
export function bytesToText(bytes) {
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return text;
}
export function formatBytes(bytes, perLine = 16, base = 0) {
  const lines = [];
  for (let i = 0; i < bytes.length; i += perLine) {
    const chunk = bytes.subarray(i, i + perLine);
    const hexPart = [...chunk].map((b) => hex(b)).join(" ");
    const asciiPart = [...chunk]
      .map((b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : "."))
      .join("");
    lines.push(`${hex(base + i, 4)}  ${hexPart.padEnd(perLine * 3 - 1)}  ${asciiPart}`);
  }
  return lines.join("\n");
}
export function diffBytes(a, b, limit = 64) {
  const diffs = [];
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length && diffs.length < limit; i++) {
    if (a[i] !== b[i]) diffs.push({ offset: i, before: a[i], after: b[i] });
  }
  return diffs;
}
