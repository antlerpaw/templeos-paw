export const u8 = (v) => v & 0xff;
export const u16 = (v) => v & 0xffff;
export const u32 = (v) => v >>> 0;
export const s8 = (v) => (v << 24) >> 24;
export const s16 = (v) => (v << 16) >> 16;
export const s32 = (v) => v | 0;
export function clamp(v, lo, hi) {
  if (v < lo) return lo;
  if (v > hi) return hi;
  return v;
}
export function clamp01(v) {
  if (Number.isNaN(v)) return 0;
  return clamp(v, 0, 1);
}
export function signExtend(v, bits) {
  const shift = 32 - bits;
  return (v << shift) >> shift;
}
export function zeroExtend(v, bits) {
  return v & ((1 << bits) - 1);
}
export function rotateLeft32(v, n) {
  const s = n & 31;
  if (s === 0) return v >>> 0;
  return ((v << s) | (v >>> (32 - s))) >>> 0;
}
export function rotateRight32(v, n) {
  const s = n & 31;
  if (s === 0) return v >>> 0;
  return ((v >>> s) | (v << (32 - s))) >>> 0;
}
export function rotateLeft16(v, n) {
  const s = n & 15;
  const x = v & 0xffff;
  if (s === 0) return x;
  return ((x << s) | (x >>> (16 - s))) & 0xffff;
}
export function parity8(v) {
  let x = v & 0xff;
  x ^= x >> 4;
  x ^= x >> 2;
  x ^= x >> 1;
  return x & 1;
}
export function popcount32(v) {
  let x = v >>> 0;
  x = x - ((x >> 1) & 0x55555555);
  x = (x & 0x33333333) + ((x >> 2) & 0x33333333);
  x = (x + (x >> 4)) & 0x0f0f0f0f;
  return (x * 0x01010101) >>> 24;
}
export function countLeadingZeros32(v) {
  return Math.clz32(v >>> 0);
}
export function swapBytes16(v) {
  return ((v & 0xff) << 8) | ((v >>> 8) & 0xff);
}
export function swapBytes32(v) {
  const x = v >>> 0;
  return (((x & 0xff) << 24) | ((x & 0xff00) << 8) | ((x >>> 8) & 0xff00) | (x >>> 24)) >>> 0;
}
export function swapWords32(v) {
  const x = v >>> 0;
  return (((x & 0xffff) << 16) | (x >>> 16)) >>> 0;
}
export function hex(v, width = 8) {
  return (v >>> 0).toString(16).padStart(width, "0");
}
export function hexAddr(v) {
  return "0x" + hex(v, 8);
}
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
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
export function fnv1a(bytes) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}
export function bytesToBase64(bytes) {
  let out = "";
  const chunk = 0x6000;
  for (let i = 0; i < bytes.length; i += chunk) {
    const slice = bytes.subarray(i, Math.min(bytes.length, i + chunk));
    let binary = "";
    for (let j = 0; j < slice.length; j++) {
      binary += String.fromCharCode(slice[j]);
    }
    out += btoa(binary);
  }
  return out;
}
export function base64ToBytes(text) {
  if (typeof text !== "string") throw new TypeError("base64 payload must be a string");
  const binary = atob(text);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i) & 0xff;
  }
  return out;
}
export function encodeU16LE(bytes, offset, value) {
  bytes[offset] = value & 0xff;
  bytes[offset + 1] = (value >>> 8) & 0xff;
}
export function encodeU16BE(bytes, offset, value) {
  bytes[offset] = (value >>> 8) & 0xff;
  bytes[offset + 1] = value & 0xff;
}
export function encodeU32LE(bytes, offset, value) {
  bytes[offset] = value & 0xff;
  bytes[offset + 1] = (value >>> 8) & 0xff;
  bytes[offset + 2] = (value >>> 16) & 0xff;
  bytes[offset + 3] = (value >>> 24) & 0xff;
}
export function encodeU32BE(bytes, offset, value) {
  bytes[offset] = (value >>> 24) & 0xff;
  bytes[offset + 1] = (value >>> 16) & 0xff;
  bytes[offset + 2] = (value >>> 8) & 0xff;
  bytes[offset + 3] = value & 0xff;
}
export function decodeU16LE(bytes, offset) {
  return bytes[offset] | (bytes[offset + 1] << 8);
}
export function decodeU16BE(bytes, offset) {
  return (bytes[offset] << 8) | bytes[offset + 1];
}
export function decodeU32LE(bytes, offset) {
  return (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0;
}
export function decodeU32BE(bytes, offset) {
  return ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0;
}
export function rgb555ToRgba(color, alpha = 255) {
  const r5 = (color >>> 10) & 31;
  const g5 = (color >>> 5) & 31;
  const b5 = color & 31;
  const r = (r5 << 3) | (r5 >> 2);
  const g = (g5 << 3) | (g5 >> 2);
  const b = (b5 << 3) | (b5 >> 2);
  return ((alpha << 24) | (b << 16) | (g << 8) | r) >>> 0;
}
export function rgbaToRgb555(r, g, b) {
  return 0x8000 | ((clamp(r, 0, 255) >> 3) << 10) | ((clamp(g, 0, 255) >> 3) << 5) | (clamp(b, 0, 255) >> 3);
}
export function unpackRgb555(color) {
  return {
    r: ((color >>> 10) & 31) * 255 / 31,
    g: ((color >>> 5) & 31) * 255 / 31,
    b: (color & 31) * 255 / 31,
  };
}
export function packRgb555Float(r, g, b) {
  const rr = clamp(Math.round(r * 31 / 255), 0, 31);
  const gg = clamp(Math.round(g * 31 / 255), 0, 31);
  const bb = clamp(Math.round(b * 31 / 255), 0, 31);
  return 0x8000 | (rr << 10) | (gg << 5) | bb;
}
export function blendRgb555(dst, src, alpha) {
  const a = clamp01(alpha);
  const d = unpackRgb555(dst);
  const s = unpackRgb555(src);
  return packRgb555Float(d.r + (s.r - d.r) * a, d.g + (s.g - d.g) * a, d.b + (s.b - d.b) * a);
}
export function addRgb555(a, b) {
  const x = unpackRgb555(a);
  const y = unpackRgb555(b);
  return packRgb555Float(x.r + y.r, x.g + y.g, x.b + y.b);
}
export function scaleRgb555(color, factor) {
  const c = unpackRgb555(color);
  return packRgb555Float(c.r * factor, c.g * factor, c.b * factor);
}
export function lerp(a, b, t) {
  return a + (b - a) * t;
}
export function inverseLerp(a, b, v) {
  if (a === b) return 0;
  return (v - a) / (b - a);
}
export function edgeFunction(ax, ay, bx, by, cx, cy) {
  return (cx - ax) * (by - ay) - (cy - ay) * (bx - ax);
}
export function barycentric(px, py, ax, ay, bx, by, cx, cy) {
  const area = edgeFunction(ax, ay, bx, by, cx, cy);
  if (area === 0) return null;
  const w0 = edgeFunction(bx, by, cx, cy, px, py) / area;
  const w1 = edgeFunction(cx, cy, ax, ay, px, py) / area;
  const w2 = edgeFunction(ax, ay, bx, by, px, py) / area;
  return [w0, w1, w2];
}
export function fixedToFloat(v, fracBits = 16) {
  return v / (1 << fracBits);
}
export function floatToFixed(v, fracBits = 16) {
  return Math.round(v * (1 << fracBits)) | 0;
}
export function dbToGain(db) {
  return Math.pow(10, db / 20);
}
export function gainToDb(gain) {
  if (gain <= 0) return -Infinity;
  return 20 * Math.log10(gain);
}
export function midiToFreq(note) {
  return 440 * Math.pow(2, (note - 69) / 12);
}
export function freqToMidi(freq) {
  return 69 + 12 * Math.log2(freq / 440);
}
export class RingBuffer {
  constructor(capacity) {
    this.capacity = Math.max(1, capacity | 0);
    this.data = new Array(this.capacity);
    this.head = 0;
    this.size = 0;
  }
  push(item) {
    this.data[this.head] = item;
    this.head = (this.head + 1) % this.capacity;
    if (this.size < this.capacity) this.size++;
    return item;
  }
  clear() {
    this.data.fill(undefined);
    this.head = 0;
    this.size = 0;
  }
  toArray() {
    const out = [];
    const start = (this.head - this.size + this.capacity) % this.capacity;
    for (let i = 0; i < this.size; i++) {
      out.push(this.data[(start + i) % this.capacity]);
    }
    return out;
  }
  last() {
    if (this.size === 0) return undefined;
    return this.data[(this.head - 1 + this.capacity) % this.capacity];
  }
  get length() {
    return this.size;
  }
}
export class ByteWriter {
  constructor() {
    this.chunks = [];
    this.length = 0;
  }
  bytes(data) {
    const copy = Uint8Array.from(data);
    this.chunks.push(copy);
    this.length += copy.length;
    return this;
  }
  u8(v) {
    return this.bytes([v & 0xff]);
  }
  u16be(v) {
    return this.bytes([(v >>> 8) & 0xff, v & 0xff]);
  }
  u16le(v) {
    return this.bytes([v & 0xff, (v >>> 8) & 0xff]);
  }
  u32be(v) {
    const out = new Uint8Array(4);
    encodeU32BE(out, 0, v >>> 0);
    return this.bytes(out);
  }
  u32le(v) {
    const out = new Uint8Array(4);
    encodeU32LE(out, 0, v >>> 0);
    return this.bytes(out);
  }
  string(text) {
    return this.bytes(new TextEncoder().encode(text));
  }
  build() {
    const out = new Uint8Array(this.length);
    let offset = 0;
    for (const chunk of this.chunks) {
      out.set(chunk, offset);
      offset += chunk.length;
    }
    return out;
  }
}
export class ByteReader {
  constructor(bytes) {
    this.bytes = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes);
    this.offset = 0;
  }
  remaining() {
    return this.bytes.length - this.offset;
  }
  need(n) {
    if (this.remaining() < n) throw new RangeError("unexpected end of data");
  }
  u8() {
    this.need(1);
    return this.bytes[this.offset++];
  }
  u16be() {
    this.need(2);
    const v = decodeU16BE(this.bytes, this.offset);
    this.offset += 2;
    return v;
  }
  u16le() {
    this.need(2);
    const v = decodeU16LE(this.bytes, this.offset);
    this.offset += 2;
    return v;
  }
  u32be() {
    this.need(4);
    const v = decodeU32BE(this.bytes, this.offset);
    this.offset += 4;
    return v;
  }
  u32le() {
    this.need(4);
    const v = decodeU32LE(this.bytes, this.offset);
    this.offset += 4;
    return v;
  }
  take(n) {
    this.need(n);
    const out = this.bytes.subarray(this.offset, this.offset + n);
    this.offset += n;
    return out;
  }
  string(n) {
    return new TextDecoder().decode(this.take(n));
  }
}
export function assertRange(value, lo, hi, name) {
  if (!Number.isFinite(value) || value < lo || value > hi) {
    throw new RangeError(`${name} out of range: ${value}`);
  }
  return value;
}
export function deepCloneJson(value) {
  return JSON.parse(JSON.stringify(value));
}
export function checksumObject(value) {
  return crc32(new TextEncoder().encode(JSON.stringify(value)));
}
