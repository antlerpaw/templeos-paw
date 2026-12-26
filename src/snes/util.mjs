export const u8 = (v) => v & 0xff;
export const u16 = (v) => v & 0xffff;
export const u24 = (v) => v & 0xffffff;
export const s8 = (v) => (v & 0x80 ? v - 0x100 : v & 0xff);
export const s16 = (v) => (v & 0x8000 ? v - 0x10000 : v & 0xffff);
export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const clampByte = (v) => clamp(Math.round(v), 0, 255);
export const signExtend = (v, bits) => {
  const shift = 32 - bits;
  return (v << shift) >> shift;
};
export const bit = (v, n) => (v >> n) & 1;
export const setBit = (v, n, on) => (on ? v | (1 << n) : v & ~(1 << n));
export const rotateLeft8 = (v, carry) => ((v << 1) | (carry ? 1 : 0)) & 0x1ff;
export const rotateRight8 = (v, carry) => ((carry ? 0x100 : 0) | (v >> 1)) & 0x1ff;
export const rotateLeft16 = (v, carry) => ((v << 1) | (carry ? 1 : 0)) & 0x1ffff;
export const rotateRight16 = (v, carry) => ((carry ? 0x10000 : 0) | (v >> 1)) & 0x1ffff;
export const hex = (v, width = 2) => (v >>> 0).toString(16).toUpperCase().padStart(width, "0");
export const hexAddr = (bank, addr) => `$${hex(bank & 0xff)}:${hex(addr & 0xffff, 4)}`;
export const hex24 = (addr) => hexAddr((addr >> 16) & 0xff, addr & 0xffff);
export function parseHex(text) {
  const cleaned = String(text).trim().replace(/^\$/, "").replace(/^0x/i, "");
  if (!/^[0-9a-fA-F]+$/.test(cleaned)) throw new Error(`invalid hex value: ${text}`);
  return parseInt(cleaned, 16);
}
export function parseNumber(text, labels = null) {
  const t = String(text).trim();
  if (labels && Object.prototype.hasOwnProperty.call(labels, t)) return labels[t];
  if (t.startsWith("$")) return parseHex(t);
  if (t.startsWith("%")) return parseInt(t.slice(1), 2);
  if (/^0x[0-9a-fA-F]+$/.test(t)) return parseInt(t, 16);
  if (/^-?\d+$/.test(t)) return parseInt(t, 10);
  if (t.startsWith("<")) return parseNumber(t.slice(1), labels) & 0xff;
  if (t.startsWith(">")) return (parseNumber(t.slice(1), labels) >> 8) & 0xff;
  throw new Error(`cannot parse number: ${text}`);
}
export class ByteReader {
  constructor(bytes, offset = 0) {
    this.bytes = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes);
    this.offset = offset;
  }
  remaining() {
    return this.bytes.length - this.offset;
  }
  eof() {
    return this.offset >= this.bytes.length;
  }
  read8() {
    if (this.eof()) throw new RangeError("read past end of buffer");
    return this.bytes[this.offset++];
  }
  read16le() {
    const lo = this.read8();
    const hi = this.read8();
    return lo | (hi << 8);
  }
  read24le() {
    const lo = this.read16le();
    const bank = this.read8();
    return lo | (bank << 16);
  }
  read32le() {
    const lo = this.read16le();
    const hi = this.read16le();
    return (lo | (hi << 16)) >>> 0;
  }
  peek8() {
    return this.eof() ? 0 : this.bytes[this.offset];
  }
  skip(count) {
    this.offset = Math.min(this.bytes.length, this.offset + count);
    return this;
  }
  slice(count) {
    const out = this.bytes.slice(this.offset, this.offset + count);
    this.offset += out.length;
    return out;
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
  write8(value) {
    this.ensure(1);
    this.buffer[this.length++] = value & 0xff;
    return this;
  }
  write16le(value) {
    this.write8(value & 0xff);
    this.write8((value >> 8) & 0xff);
    return this;
  }
  write24le(value) {
    this.write16le(value & 0xffff);
    this.write8((value >> 16) & 0xff);
    return this;
  }
  writeBytes(bytes) {
    this.ensure(bytes.length);
    this.buffer.set(bytes, this.length);
    this.length += bytes.length;
    return this;
  }
  toUint8Array() {
    return this.buffer.slice(0, this.length);
  }
}
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const B64_REVERSE = new Map([...B64].map((ch, i) => [ch, i]));
export function bytesToBase64(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const triple = (a << 16) | (b << 8) | c;
    out += B64[(triple >> 18) & 63];
    out += B64[(triple >> 12) & 63];
    out += i + 1 < bytes.length ? B64[(triple >> 6) & 63] : "=";
    out += i + 2 < bytes.length ? B64[triple & 63] : "=";
  }
  return out;
}
export function base64ToBytes(text) {
  const clean = String(text).replace(/\s+/g, "");
  if (clean.length % 4 !== 0) throw new Error("base64 length must be multiple of 4");
  const padding = clean.endsWith("==") ? 2 : clean.endsWith("=") ? 1 : 0;
  const out = new Uint8Array((clean.length / 4) * 3 - padding);
  let pos = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const vals = [];
    for (let j = 0; j < 4; j++) {
      const ch = clean[i + j];
      vals.push(ch === "=" ? 0 : B64_REVERSE.get(ch));
      if (vals[j] === undefined) throw new Error(`invalid base64 character: ${ch}`);
    }
    const triple = (vals[0] << 18) | (vals[1] << 12) | (vals[2] << 6) | vals[3];
    if (pos < out.length) out[pos++] = (triple >> 16) & 0xff;
    if (pos < out.length) out[pos++] = (triple >> 8) & 0xff;
    if (pos < out.length) out[pos++] = triple & 0xff;
  }
  return out;
}
export function checksum16(bytes) {
  let sum = 0;
  for (let i = 0; i < bytes.length; i++) sum = (sum + bytes[i]) & 0xffff;
  return sum;
}
export function fnv1a(bytes) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}
export function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i];
    for (let bitIndex = 0; bitIndex < 8; bitIndex++) {
      crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}
export class RingBuffer {
  constructor(capacity) {
    if (!Number.isInteger(capacity) || capacity <= 0) throw new RangeError("capacity must be positive");
    this.capacity = capacity;
    this.data = new Float32Array(capacity);
    this.head = 0;
    this.filled = 0;
  }
  push(value) {
    this.data[this.head] = value;
    this.head = (this.head + 1) % this.capacity;
    if (this.filled < this.capacity) this.filled++;
  }
  readDelayed(delay) {
    const index = (this.head - 1 - delay + this.capacity * 2) % this.capacity;
    return this.data[index];
  }
  clear() {
    this.data.fill(0);
    this.head = 0;
    this.filled = 0;
  }
  snapshot() {
    return { capacity: this.capacity, head: this.head, filled: this.filled, data: Array.from(this.data) };
  }
  restore(state) {
    if (state.capacity !== this.capacity) throw new Error("ring buffer capacity mismatch");
    this.data.set(state.data);
    this.head = state.head;
    this.filled = state.filled;
  }
}
export class Lfsr {
  constructor(seed = 0x7fff) {
    this.state = seed & 0x7fff;
    if (this.state === 0) this.state = 0x7fff;
  }
  nextBit() {
    const feedback = ((this.state >> 14) ^ (this.state >> 13)) & 1;
    this.state = ((this.state << 1) & 0x7fff) | feedback;
    return (this.state >> 14) & 1;
  }
  nextSample() {
    return this.nextBit() ? 1 : -1;
  }
  reset(seed = 0x7fff) {
    this.state = (seed & 0x7fff) || 0x7fff;
  }
}
export function bcdToBinary(value) {
  return ((value >> 4) & 0x0f) * 10 + (value & 0x0f);
}
export function binaryToBcd(value) {
  const v = clamp(Math.floor(value), 0, 99);
  return (Math.floor(v / 10) << 4) | (v % 10);
}
export function mirrorAddress(address, size) {
  if (size <= 0) return 0;
  if ((size & (size - 1)) === 0) return address & (size - 1);
  return address % size;
}
export function nextPowerOfTwo(value) {
  let result = 1;
  while (result < value) result *= 2;
  return result;
}
export function rgb555ToRgba32(color) {
  const r5 = color & 0x1f;
  const g5 = (color >> 5) & 0x1f;
  const b5 = (color >> 10) & 0x1f;
  const r = (r5 << 3) | (r5 >> 2);
  const g = (g5 << 3) | (g5 >> 2);
  const b = (b5 << 3) | (b5 >> 2);
  return ((0xff << 24) | (b << 16) | (g << 8) | r) >>> 0;
}
export function rgba32ToRgb555(pixel) {
  const r = (pixel & 0xff) >> 3;
  const g = ((pixel >> 8) & 0xff) >> 3;
  const b = ((pixel >> 16) & 0xff) >> 3;
  return r | (g << 5) | (b << 10);
}
export function blendRgb555(a, b, mode = "add") {
  const ar = a & 0x1f;
  const ag = (a >> 5) & 0x1f;
  const ab = (a >> 10) & 0x1f;
  const br = b & 0x1f;
  const bg = (b >> 5) & 0x1f;
  const bb = (b >> 10) & 0x1f;
  let r;
  let g;
  let bl;
  if (mode === "subtract") {
    r = Math.max(0, ar - br);
    g = Math.max(0, ag - bg);
    bl = Math.max(0, ab - bb);
  } else if (mode === "half-add") {
    r = Math.min(31, (ar + br) >> 1);
    g = Math.min(31, (ag + bg) >> 1);
    bl = Math.min(31, (ab + bb) >> 1);
  } else if (mode === "half-subtract") {
    r = Math.max(0, (ar - br) >> 1);
    g = Math.max(0, (ag - bg) >> 1);
    bl = Math.max(0, (ab - bb) >> 1);
  } else {
    r = Math.min(31, ar + br);
    g = Math.min(31, ag + bg);
    bl = Math.min(31, ab + bb);
  }
  return r | (g << 5) | (bl << 10);
}
export function brightnessScale(color, brightness) {
  const level = clamp(brightness, 0, 15);
  const scale = (component) => Math.floor((component * level) / 15);
  const r = scale(color & 0x1f);
  const g = scale((color >> 5) & 0x1f);
  const b = scale((color >> 10) & 0x1f);
  return r | (g << 5) | (b << 10);
}
export function arraysEqual(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
export function fillPattern(bytes, pattern) {
  for (let i = 0; i < bytes.length; i++) bytes[i] = pattern[i % pattern.length];
  return bytes;
}
