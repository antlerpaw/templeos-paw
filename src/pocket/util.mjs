// Small deterministic helpers shared by every PawPocket subsystem.

const CRC_TABLE = buildCrcTable();

function buildCrcTable() {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
}

export function crc32(bytes, start = 0, length = bytes.length - start) {
  let crc = 0xffffffff;
  const end = Math.min(bytes.length, start + length);
  for (let i = start; i < end; i += 1) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function clamp(value, min, max) {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

export function sign8(value) {
  const byte = value & 0xff;
  return byte >= 0x80 ? byte - 0x100 : byte;
}

export function sign16(value) {
  const word = value & 0xffff;
  return word >= 0x8000 ? word - 0x10000 : word;
}

export function hex(value, width = 2) {
  return (value >>> 0).toString(16).toUpperCase().padStart(width, '0');
}

export function hexAddr(value) {
  return `$${hex(value & 0xffff, 4)}`;
}

export function hexByte(value) {
  return `$${hex(value & 0xff, 2)}`;
}

export function isPowerOfTwo(value) {
  return value > 0 && (value & (value - 1)) === 0;
}

// Deterministic xorshift32 generator. Used for seeded RAM power-on fill
// and by tests/demo code; never for anything security related.
export class SeededRandom {
  constructor(seed = 0x50415721) {
    this.state = (seed >>> 0) || 0x50415721;
  }

  nextUint32() {
    let x = this.state >>> 0;
    x ^= (x << 13) >>> 0;
    x ^= x >>> 17;
    x ^= (x << 5) >>> 0;
    this.state = x >>> 0;
    return this.state;
  }

  nextByte() {
    return this.nextUint32() & 0xff;
  }

  nextInt(maxExclusive) {
    if (!Number.isInteger(maxExclusive) || maxExclusive <= 0) {
      throw new RangeError('maxExclusive must be a positive integer');
    }
    return this.nextUint32() % maxExclusive;
  }

  nextFloat() {
    return this.nextUint32() / 0x100000000;
  }

  fill(bytes, start = 0, length = bytes.length - start) {
    for (let i = 0; i < length; i += 1) {
      bytes[start + i] = this.nextByte();
    }
    return bytes;
  }

  snapshot() {
    return this.state >>> 0;
  }

  restore(state) {
    this.state = (state >>> 0) || 0x50415721;
  }
}

const BASE64_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const BASE64_LOOKUP = buildBase64Lookup();

function buildBase64Lookup() {
  const lookup = new Int16Array(128).fill(-1);
  for (let i = 0; i < BASE64_ALPHABET.length; i += 1) {
    lookup[BASE64_ALPHABET.charCodeAt(i)] = i;
  }
  return lookup;
}

export function bytesToBase64(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const hasB = i + 1 < bytes.length;
    const hasC = i + 2 < bytes.length;
    const b = hasB ? bytes[i + 1] : 0;
    const c = hasC ? bytes[i + 2] : 0;
    out += BASE64_ALPHABET[a >> 2];
    out += BASE64_ALPHABET[((a & 3) << 4) | (b >> 4)];
    out += hasB ? BASE64_ALPHABET[((b & 15) << 2) | (c >> 6)] : '=';
    out += hasC ? BASE64_ALPHABET[c & 63] : '=';
  }
  return out;
}

export function base64ToBytes(text) {
  const clean = String(text).replace(/\s+/g, '');
  if (clean.length % 4 !== 0) {
    throw new Error('invalid base64 length');
  }
  let padding = 0;
  if (clean.endsWith('==')) padding = 2;
  else if (clean.endsWith('=')) padding = 1;
  const out = new Uint8Array((clean.length / 4) * 3 - padding);
  let pos = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const values = [];
    for (let j = 0; j < 4; j += 1) {
      const ch = clean[i + j];
      if (ch === '=') {
        values.push(0);
      } else {
        const code = ch.charCodeAt(0);
        const value = code < 128 ? BASE64_LOOKUP[code] : -1;
        if (value < 0) throw new Error(`invalid base64 character ${ch}`);
        values.push(value);
      }
    }
    const triple =
      (values[0] << 18) | (values[1] << 12) | (values[2] << 6) | values[3];
    if (pos < out.length) out[pos++] = (triple >> 16) & 0xff;
    if (pos < out.length) out[pos++] = (triple >> 8) & 0xff;
    if (pos < out.length) out[pos++] = triple & 0xff;
  }
  return out;
}

export function concatBytes(parts) {
  let total = 0;
  for (const part of parts) total += part.length;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const part of parts) {
    out.set(part, pos);
    pos += part.length;
  }
  return out;
}

export function asciiBytes(text, length, pad = 0) {
  const out = new Uint8Array(length).fill(pad);
  const count = Math.min(length, text.length);
  for (let i = 0; i < count; i += 1) {
    out[i] = text.charCodeAt(i) & 0x7f;
  }
  return out;
}

export function readAscii(bytes, start, length) {
  let out = '';
  for (let i = 0; i < length; i += 1) {
    const byte = bytes[start + i];
    if (byte === 0) break;
    out += String.fromCharCode(byte);
  }
  return out;
}

export function arraysEqual(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}
