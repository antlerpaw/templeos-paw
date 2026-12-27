export const U8 = 0xff;
export const U16 = 0xffff;
export const U32 = 0xffffffff;
export function u8(value) {
  return value & U8;
}
export function u16(value) {
  return value & U16;
}
export function u32(value) {
  return value >>> 0;
}
export function s8(value) {
  const v = value & U8;
  return v & 0x80 ? v - 0x100 : v;
}
export function s16(value) {
  const v = value & U16;
  return v & 0x8000 ? v - 0x10000 : v;
}
export function clamp(value, lo, hi) {
  if (value < lo) return lo;
  if (value > hi) return hi;
  return value;
}
export function clampByte(value) {
  return clamp(Math.round(value), 0, 255);
}
export function signExtend(value, bits) {
  const mask = (1 << bits) - 1;
  const v = value & mask;
  const sign = 1 << (bits - 1);
  return v & sign ? v - (1 << bits) : v;
}
export function rotateLeft8(value, carryIn) {
  const v = value & U8;
  const carryOut = (v >> 7) & 1;
  const result = ((v << 1) | (carryIn ? 1 : 0)) & U8;
  return { result, carryOut };
}
export function rotateRight8(value, carryIn) {
  const v = value & U8;
  const carryOut = v & 1;
  const result = ((v >> 1) | (carryIn ? 0x80 : 0)) & U8;
  return { result, carryOut };
}
export function rotateLeft16(value, carryIn) {
  const v = value & U16;
  const carryOut = (v >> 15) & 1;
  const result = ((v << 1) | (carryIn ? 1 : 0)) & U16;
  return { result, carryOut };
}
export function rotateRight16(value, carryIn) {
  const v = value & U16;
  const carryOut = v & 1;
  const result = ((v >> 1) | (carryIn ? 0x8000 : 0)) & U16;
  return { result, carryOut };
}
export function parity8(value) {
  let v = value & U8;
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
    count += 1;
  }
  return count;
}
export function bitReverse8(value) {
  let v = value & U8;
  v = ((v & 0x55) << 1) | ((v >> 1) & 0x55);
  v = ((v & 0x33) << 2) | ((v >> 2) & 0x33);
  v = ((v & 0x0f) << 4) | ((v >> 4) & 0x0f);
  return v & U8;
}
export function swapNibbles(value) {
  const v = value & U8;
  return ((v << 4) | (v >> 4)) & U8;
}
export function bcdToBinary(value) {
  const hi = (value >> 4) & 0x0f;
  const lo = value & 0x0f;
  if (hi > 9 || lo > 9) throw new RangeError(`invalid BCD byte ${hex8(value)}`);
  return hi * 10 + lo;
}
export function binaryToBcd(value) {
  if (value < 0 || value > 99) throw new RangeError(`BCD range exceeded: ${value}`);
  const hi = Math.floor(value / 10);
  const lo = value % 10;
  return (hi << 4) | lo;
}
export function hex(value, width) {
  return (value >>> 0).toString(16).toUpperCase().padStart(width, "0");
}
export function hex8(value) {
  return hex(value & U8, 2);
}
export function hex16(value) {
  return hex(value & U16, 4);
}
export function hex32(value) {
  return hex(value >>> 0, 8);
}
export function formatAddress(value) {
  return `$${hex16(value)}`;
}
export function formatByte(value) {
  return `$${hex8(value)}`;
}
export function parseNumber(text) {
  if (typeof text === "number") return text;
  const t = String(text).trim();
  if (t.startsWith("$")) return parseInt(t.slice(1), 16);
  if (t.startsWith("%")) return parseInt(t.slice(1), 2);
  if (t.startsWith("0x") || t.startsWith("0X")) return parseInt(t.slice(2), 16);
  if (t.startsWith("0b") || t.startsWith("0B")) return parseInt(t.slice(2), 2);
  if (t.startsWith("'") && t.length >= 3) return t.codePointAt(1);
  const n = Number(t);
  if (Number.isNaN(n)) throw new SyntaxError(`not a number: ${text}`);
  return n;
}
const CRC_TABLE = buildCrcTable();
function buildCrcTable() {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
}
export function crc32(bytes, seed = 0xffffffff) {
  let crc = seed >>> 0;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & U8] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
export function adler32(bytes) {
  let a = 1;
  let b = 0;
  for (let i = 0; i < bytes.length; i += 1) {
    a = (a + bytes[i]) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}
export function fnv1a(bytes) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i += 1) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}
export function checksum8(bytes) {
  let sum = 0;
  for (let i = 0; i < bytes.length; i += 1) sum = (sum + bytes[i]) & U8;
  return sum;
}
export function xorChecksum(bytes) {
  let x = 0;
  for (let i = 0; i < bytes.length; i += 1) x ^= bytes[i];
  return x & U8;
}
export class XorShift32 {
  constructor(seed = 0x9e3779b9) {
    this.state = seed >>> 0;
    if (this.state === 0) this.state = 0x2545f491;
  }
  nextU32() {
    let x = this.state;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.state = x >>> 0;
    return this.state;
  }
  nextByte() {
    return this.nextU32() & U8;
  }
  nextFloat() {
    return this.nextU32() / 0x100000000;
  }
  range(lo, hi) {
    if (hi < lo) throw new RangeError("empty range");
    const span = hi - lo + 1;
    return lo + (this.nextU32() % span);
  }
  shuffle(array) {
    for (let i = array.length - 1; i > 0; i -= 1) {
      const j = this.nextU32() % (i + 1);
      const tmp = array[i];
      array[i] = array[j];
      array[j] = tmp;
    }
    return array;
  }
  reseed(seed) {
    this.state = seed >>> 0;
    if (this.state === 0) this.state = 0x2545f491;
  }
  snapshot() {
    return this.state;
  }
  restore(state) {
    this.reseed(state);
  }
}
export class Lcg {
  constructor(seed = 1) {
    this.state = seed >>> 0;
  }
  nextU32() {
    this.state = (Math.imul(this.state, 1664525) + 1013904223) >>> 0;
    return this.state;
  }
  nextByte() {
    return (this.nextU32() >> 24) & U8;
  }
}
export function bytesEqual(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}
export function bytesToHex(bytes, separator = " ") {
  const parts = [];
  for (let i = 0; i < bytes.length; i += 1) parts.push(hex8(bytes[i]));
  return parts.join(separator);
}
export function hexToBytes(text) {
  const clean = String(text).replace(/[^0-9a-fA-F]/g, "");
  if (clean.length % 2 !== 0) throw new SyntaxError("odd hex length");
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}
export function asciiToBytes(text) {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) out[i] = text.charCodeAt(i) & U8;
  return out;
}
export function bytesToAscii(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) {
    const c = bytes[i];
    out += c >= 0x20 && c < 0x7f ? String.fromCharCode(c) : ".";
  }
  return out;
}
export function readU16LE(bytes, offset) {
  return bytes[offset] | (bytes[offset + 1] << 8);
}
export function readU32LE(bytes, offset) {
  return (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0;
}
export function writeU16LE(bytes, offset, value) {
  bytes[offset] = value & U8;
  bytes[offset + 1] = (value >> 8) & U8;
}
export function writeU32LE(bytes, offset, value) {
  bytes[offset] = value & U8;
  bytes[offset + 1] = (value >> 8) & U8;
  bytes[offset + 2] = (value >> 16) & U8;
  bytes[offset + 3] = (value >> 24) & U8;
}
export function concatBytes(chunks) {
  let total = 0;
  for (const chunk of chunks) total += chunk.length;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const chunk of chunks) {
    out.set(chunk, pos);
    pos += chunk.length;
  }
  return out;
}
export function rleEncode(bytes) {
  const out = [];
  let i = 0;
  while (i < bytes.length) {
    const value = bytes[i];
    let run = 1;
    while (i + run < bytes.length && bytes[i + run] === value && run < 255) run += 1;
    if (run >= 3) {
      out.push(0x00, run, value);
      i += run;
    } else {
      const start = i;
      i += run;
      while (i < bytes.length) {
        let ahead = 1;
        while (i + ahead < bytes.length && bytes[i + ahead] === bytes[i] && ahead < 3) ahead += 1;
        if (ahead >= 3) break;
        i += 1;
        if (i - start >= 254) break;
      }
      const literalLength = i - start;
      out.push(literalLength);
      for (let j = start; j < i; j += 1) out.push(bytes[j]);
    }
  }
  out.push(0xff);
  return Uint8Array.from(out);
}
export function rleDecode(bytes, expectedLength = -1) {
  const out = [];
  let i = 0;
  while (i < bytes.length) {
    const tag = bytes[i];
    i += 1;
    if (tag === 0xff) break;
    if (tag === 0x00) {
      if (i + 1 >= bytes.length) throw new RangeError("truncated RLE run");
      const run = bytes[i];
      const value = bytes[i + 1];
      i += 2;
      for (let j = 0; j < run; j += 1) out.push(value);
    } else {
      if (i + tag > bytes.length) throw new RangeError("truncated RLE literal");
      for (let j = 0; j < tag; j += 1) out.push(bytes[i + j]);
      i += tag;
    }
    if (expectedLength >= 0 && out.length > expectedLength) {
      throw new RangeError("RLE output exceeds expected length");
    }
  }
  if (expectedLength >= 0 && out.length !== expectedLength) {
    throw new RangeError(`RLE length ${out.length} != ${expectedLength}`);
  }
  return Uint8Array.from(out);
}
export function deltaEncode(bytes) {
  const out = new Uint8Array(bytes.length);
  let prev = 0;
  for (let i = 0; i < bytes.length; i += 1) {
    out[i] = (bytes[i] - prev) & U8;
    prev = bytes[i];
  }
  return out;
}
export function deltaDecode(bytes) {
  const out = new Uint8Array(bytes.length);
  let prev = 0;
  for (let i = 0; i < bytes.length; i += 1) {
    prev = (prev + bytes[i]) & U8;
    out[i] = prev;
  }
  return out;
}
export function lerp(a, b, t) {
  return a + (b - a) * t;
}
export function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}
export function sineTable256() {
  const table = new Int8Array(256);
  for (let i = 0; i < 256; i += 1) {
    table[i] = Math.round(Math.sin((i / 256) * Math.PI * 2) * 127);
  }
  return table;
}
export function cosineTable256() {
  const table = new Int8Array(256);
  for (let i = 0; i < 256; i += 1) {
    table[i] = Math.round(Math.cos((i / 256) * Math.PI * 2) * 127);
  }
  return table;
}
export function wrapAngle256(angle) {
  return ((angle % 256) + 256) % 256;
}
export function angleDifference256(a, b) {
  let diff = wrapAngle256(a - b);
  if (diff > 127) diff -= 256;
  return diff;
}
export class RingBuffer {
  constructor(capacity) {
    if (capacity <= 0) throw new RangeError("capacity must be positive");
    this.capacity = capacity;
    this.items = new Array(capacity);
    this.head = 0;
    this.size = 0;
  }
  push(item) {
    this.items[this.head] = item;
    this.head = (this.head + 1) % this.capacity;
    if (this.size < this.capacity) this.size += 1;
  }
  toArray() {
    const out = [];
    const start = this.size < this.capacity ? 0 : this.head;
    for (let i = 0; i < this.size; i += 1) {
      out.push(this.items[(start + i) % this.capacity]);
    }
    return out;
  }
  last() {
    if (this.size === 0) return undefined;
    return this.items[(this.head - 1 + this.capacity) % this.capacity];
  }
  clear() {
    this.head = 0;
    this.size = 0;
    this.items.fill(undefined);
  }
}
export function deepFreezeState(state) {
  return JSON.parse(JSON.stringify(state));
}
export function assertRange(name, value, lo, hi) {
  if (!Number.isInteger(value) || value < lo || value > hi) {
    throw new RangeError(`${name} out of range ${lo}..${hi}: ${value}`);
  }
  return value;
}
