export const MASK32 = 0xffffffff;
export const MASK64 = (1n << 64n) - 1n;
export const SIGN32 = 0x80000000;
export const SIGN64 = 1n << 63n;
export function u32(value) {
  if (typeof value === "bigint") {
    return Number(value & 0xffffffffn);
  }
  return value >>> 0;
}
export function s32(value) {
  if (typeof value === "bigint") {
    return Number(value & 0xffffffffn) | 0;
  }
  return value | 0;
}
export function u64(value) {
  return BigInt(value) & MASK64;
}
export function s64(value) {
  const v = BigInt(value) & MASK64;
  if (v & SIGN64) {
    return v - (1n << 64n);
  }
  return v;
}
export function signExtend16(value) {
  const v = value & 0xffff;
  if (v & 0x8000) {
    return v - 0x10000;
  }
  return v;
}
export function signExtend8(value) {
  const v = value & 0xff;
  if (v & 0x80) {
    return v - 0x100;
  }
  return v;
}
export function signExtend32To64(value) {
  return u64(BigInt(s32(value)));
}
export function zeroExtend32To64(value) {
  return BigInt(u32(value));
}
export function sext(value, bits) {
  const shift = BigInt(64 - bits);
  return (u64(value) << shift) >> shift & MASK64;
}
export function clamp(value, lo, hi) {
  if (value < lo) {
    return lo;
  }
  if (value > hi) {
    return hi;
  }
  return value;
}
export function clampByte(value) {
  return clamp(Math.round(value), 0, 255);
}
export function clampS16(value) {
  return clamp(Math.round(value), -32768, 32767);
}
export function clampU16(value) {
  return clamp(Math.round(value), 0, 65535);
}
export function bitField(value, hi, lo) {
  const width = hi - lo + 1;
  const mask = (1 << width) - 1;
  return (value >>> lo) & mask;
}
export function bitField64(value, hi, lo) {
  const width = BigInt(hi - lo + 1);
  const mask = (1n << width) - 1n;
  return (BigInt(value) >> BigInt(lo)) & mask;
}
export function insertBits(value, field, hi, lo) {
  const width = hi - lo + 1;
  const mask = ((1 << width) - 1) << lo;
  return u32((value & ~mask) | ((field << lo) & mask));
}
export function rotateLeft32(value, amount) {
  const a = amount & 31;
  if (a === 0) {
    return u32(value);
  }
  return u32((value << a) | (value >>> (32 - a)));
}
export function rotateRight32(value, amount) {
  const a = amount & 31;
  if (a === 0) {
    return u32(value);
  }
  return u32((value >>> a) | (value << (32 - a)));
}
export function rotateLeft64(value, amount) {
  const a = BigInt(amount & 63);
  const v = u64(value);
  if (a === 0n) {
    return v;
  }
  return u64((v << a) | (v >> (64n - a)));
}
export function rotateRight64(value, amount) {
  const a = BigInt(amount & 63);
  const v = u64(value);
  if (a === 0n) {
    return v;
  }
  return u64((v >> a) | (v << (64n - a)));
}
export function countLeadingZeros32(value) {
  let v = u32(value);
  if (v === 0) {
    return 32;
  }
  let count = 0;
  let bit = 0x80000000;
  while ((v & bit) === 0) {
    count += 1;
    bit >>>= 1;
  }
  return count;
}
export function countLeadingOnes32(value) {
  return countLeadingZeros32(~value);
}
export function countLeadingZeros64(value) {
  const v = u64(value);
  if (v === 0n) {
    return 64;
  }
  let count = 0;
  let bit = SIGN64;
  while ((v & bit) === 0n) {
    count += 1;
    bit >>= 1n;
  }
  return count;
}
export function countLeadingOnes64(value) {
  return countLeadingZeros64(~u64(value));
}
export function parity32(value) {
  let v = u32(value);
  v ^= v >>> 16;
  v ^= v >>> 8;
  v ^= v >>> 4;
  v &= 0xf;
  return (0x6996 >>> v) & 1;
}
export function popCount32(value) {
  let v = u32(value);
  let count = 0;
  while (v !== 0) {
    v &= v - 1;
    count += 1;
  }
  return count;
}
export function byteSwap16(value) {
  return u32(((value & 0xff) << 8) | ((value >>> 8) & 0xff));
}
export function byteSwap32(value) {
  const v = u32(value);
  return u32(
    ((v & 0xff) << 24) |
      ((v & 0xff00) << 8) |
      ((v >>> 8) & 0xff00) |
      (v >>> 24),
  );
}
export function byteSwap64(value) {
  let v = u64(value);
  let out = 0n;
  for (let i = 0; i < 8; i += 1) {
    out = (out << 8n) | (v & 0xffn);
    v >>= 8n;
  }
  return out;
}
export function readU8BE(bytes, offset) {
  return bytes[offset] & 0xff;
}
export function readU16BE(bytes, offset) {
  return ((bytes[offset] << 8) | bytes[offset + 1]) & 0xffff;
}
export function readU32BE(bytes, offset) {
  return u32(
    (bytes[offset] << 24) |
      (bytes[offset + 1] << 16) |
      (bytes[offset + 2] << 8) |
      bytes[offset + 3],
  );
}
export function readU64BE(bytes, offset) {
  let out = 0n;
  for (let i = 0; i < 8; i += 1) {
    out = (out << 8n) | BigInt(bytes[offset + i] & 0xff);
  }
  return out;
}
export function writeU16BE(bytes, offset, value) {
  bytes[offset] = (value >>> 8) & 0xff;
  bytes[offset + 1] = value & 0xff;
}
export function writeU32BE(bytes, offset, value) {
  bytes[offset] = (value >>> 24) & 0xff;
  bytes[offset + 1] = (value >>> 16) & 0xff;
  bytes[offset + 2] = (value >>> 8) & 0xff;
  bytes[offset + 3] = value & 0xff;
}
export function writeU64BE(bytes, offset, value) {
  let v = u64(value);
  for (let i = 7; i >= 0; i -= 1) {
    bytes[offset + i] = Number(v & 0xffn);
    v >>= 8n;
  }
}
export function readU16LE(bytes, offset) {
  return (bytes[offset] | (bytes[offset + 1] << 8)) & 0xffff;
}
export function readU32LE(bytes, offset) {
  return u32(
    bytes[offset] |
      (bytes[offset + 1] << 8) |
      (bytes[offset + 2] << 16) |
      (bytes[offset + 3] << 24),
  );
}
export function writeU16LE(bytes, offset, value) {
  bytes[offset] = value & 0xff;
  bytes[offset + 1] = (value >>> 8) & 0xff;
}
export function writeU32LE(bytes, offset, value) {
  bytes[offset] = value & 0xff;
  bytes[offset + 1] = (value >>> 8) & 0xff;
  bytes[offset + 2] = (value >>> 16) & 0xff;
  bytes[offset + 3] = (value >>> 24) & 0xff;
}
const CRC_TABLE = buildCrcTable();
function buildCrcTable() {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      if (c & 1) {
        c = 0xedb88320 ^ (c >>> 1);
      } else {
        c = c >>> 1;
      }
    }
    table[n] = u32(c);
  }
  return table;
}
export function crc32(bytes, seed = 0) {
  let crc = u32(~seed);
  for (let i = 0; i < bytes.length; i += 1) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    crc = u32(crc);
  }
  return u32(~crc);
}
export function fnv1a32(bytes) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i += 1) {
    hash ^= bytes[i] & 0xff;
    hash = Math.imul(hash, 0x01000193);
    hash = u32(hash);
  }
  return hash;
}
export function checksum32(bytes) {
  let sum = 0;
  let i = 0;
  while (i + 4 <= bytes.length) {
    sum = u32(sum + readU32BE(bytes, i));
    i += 4;
  }
  while (i < bytes.length) {
    sum = u32(sum + bytes[i]);
    i += 1;
  }
  return sum;
}
export function bytesToBase64(bytes) {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    const slice = bytes.subarray(i, i + chunk);
    binary += String.fromCharCode.apply(null, slice);
  }
  return btoa(binary);
}
export function base64ToBytes(text) {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i) & 0xff;
  }
  return bytes;
}
export function hex32(value) {
  return "0x" + u32(value).toString(16).padStart(8, "0");
}
export function hex64(value) {
  return "0x" + u64(value).toString(16).padStart(16, "0");
}
export function hex8(value) {
  return "0x" + (value & 0xff).toString(16).padStart(2, "0");
}
export function parseInteger(text) {
  const t = String(text).trim();
  let sign = 1;
  let body = t;
  if (body.startsWith("-")) {
    sign = -1;
    body = body.slice(1);
  } else if (body.startsWith("+")) {
    body = body.slice(1);
  }
  let value;
  if (/^0x[0-9a-fA-F]+$/.test(body)) {
    value = parseInt(body, 16);
  } else if (/^0b[01]+$/.test(body)) {
    value = parseInt(body.slice(2), 2);
  } else if (/^0o[0-7]+$/.test(body)) {
    value = parseInt(body.slice(2), 8);
  } else if (/^[0-9]+$/.test(body)) {
    value = parseInt(body, 10);
  } else {
    throw new Error("bad integer: " + text);
  }
  return sign * value;
}
export function alignUp(value, alignment) {
  const rem = value % alignment;
  if (rem === 0) {
    return value;
  }
  return value + (alignment - rem);
}
export function alignDown(value, alignment) {
  return value - (value % alignment);
}
export function isPowerOfTwo(value) {
  return value > 0 && (value & (value - 1)) === 0;
}
export function log2Exact(value) {
  if (!isPowerOfTwo(value)) {
    throw new Error("not a power of two: " + value);
  }
  let result = 0;
  let v = value;
  while (v > 1) {
    v >>= 1;
    result += 1;
  }
  return result;
}
export function fixedToFloat(value, fracBits) {
  return value / (1 << fracBits);
}
export function floatToFixed(value, fracBits) {
  return Math.round(value * (1 << fracBits));
}
export function lerp(a, b, t) {
  return a + (b - a) * t;
}
export function barycentric(px, py, ax, ay, bx, by, cx, cy) {
  const v0x = bx - ax;
  const v0y = by - ay;
  const v1x = cx - ax;
  const v1y = cy - ay;
  const v2x = px - ax;
  const v2y = py - ay;
  const den = v0x * v1y - v1x * v0y;
  if (den === 0) {
    return null;
  }
  const u = (v2x * v1y - v1x * v2y) / den;
  const v = (v0x * v2y - v2x * v0y) / den;
  const w = 1 - u - v;
  return [w, u, v];
}
export function edgeFunction(ax, ay, bx, by, px, py) {
  return (px - ax) * (by - ay) - (py - ay) * (bx - ax);
}
export class RingBuffer {
  constructor(capacity) {
    this.capacity = capacity;
    this.items = [];
  }
  push(item) {
    this.items.push(item);
    if (this.items.length > this.capacity) {
      this.items.shift();
    }
  }
  clear() {
    this.items.length = 0;
  }
  toArray() {
    return this.items.slice();
  }
  get size() {
    return this.items.length;
  }
  last() {
    if (this.items.length === 0) {
      return undefined;
    }
    return this.items[this.items.length - 1];
  }
}
export function packRGBA(r, g, b, a) {
  return u32(
    ((clampByte(r) << 24) |
      (clampByte(g) << 16) |
      (clampByte(b) << 8) |
      clampByte(a)) >>>
      0,
  );
}
export function unpackRGBA(pixel) {
  const p = u32(pixel);
  return {
    r: (p >>> 24) & 0xff,
    g: (p >>> 16) & 0xff,
    b: (p >>> 8) & 0xff,
    a: p & 0xff,
  };
}
export function rgba5551ToRGBA(value) {
  const v = value & 0xffff;
  const r5 = (v >>> 11) & 0x1f;
  const g5 = (v >>> 6) & 0x1f;
  const b5 = (v >>> 1) & 0x1f;
  const a1 = v & 1;
  const r = (r5 << 3) | (r5 >>> 2);
  const g = (g5 << 3) | (g5 >>> 2);
  const b = (b5 << 3) | (b5 >>> 2);
  const a = a1 ? 255 : 0;
  return packRGBA(r, g, b, a);
}
export function rgbaTo5551(pixel) {
  const c = unpackRGBA(pixel);
  const r5 = c.r >>> 3;
  const g5 = c.g >>> 3;
  const b5 = c.b >>> 3;
  const a1 = c.a >= 128 ? 1 : 0;
  return ((r5 << 11) | (g5 << 6) | (b5 << 1) | a1) & 0xffff;
}
