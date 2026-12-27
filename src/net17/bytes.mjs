import { timingSafeEqual } from 'node:crypto';

export class ByteWriter {
  constructor(capacity = 256) {
    this.buffer = Buffer.alloc(capacity);
    this.length = 0;
  }
  ensure(extra) {
    if (this.length + extra <= this.buffer.length) return;
    let next = this.buffer.length * 2;
    while (next < this.length + extra) next *= 2;
    const grown = Buffer.alloc(next);
    this.buffer.copy(grown, 0, 0, this.length);
    this.buffer = grown;
  }
  u8(value) {
    this.ensure(1);
    this.buffer[this.length++] = value & 0xff;
    return this;
  }
  bool(value) {
    return this.u8(value ? 1 : 0);
  }
  u16(value) {
    this.ensure(2);
    this.buffer.writeUInt16BE(value & 0xffff, this.length);
    this.length += 2;
    return this;
  }
  i16(value) {
    this.ensure(2);
    this.buffer.writeInt16BE(value, this.length);
    this.length += 2;
    return this;
  }
  u24(value) {
    this.ensure(3);
    this.buffer[this.length++] = (value >>> 16) & 0xff;
    this.buffer[this.length++] = (value >>> 8) & 0xff;
    this.buffer[this.length++] = value & 0xff;
    return this;
  }
  u32(value) {
    this.ensure(4);
    this.buffer.writeUInt32BE(value >>> 0, this.length);
    this.length += 4;
    return this;
  }
  i32(value) {
    this.ensure(4);
    this.buffer.writeInt32BE(value | 0, this.length);
    this.length += 4;
    return this;
  }
  u48(value) {
    const big = BigInt(value);
    this.ensure(6);
    for (let i = 5; i >= 0; i--) {
      this.buffer[this.length + i] = Number((big >> BigInt((5 - i) * 8)) & 0xffn);
    }
    this.length += 6;
    return this;
  }
  u64(value) {
    this.ensure(8);
    this.buffer.writeBigUInt64BE(BigInt(value), this.length);
    this.length += 8;
    return this;
  }
  f32(value) {
    this.ensure(4);
    this.buffer.writeFloatBE(value, this.length);
    this.length += 4;
    return this;
  }
  varuint(value) {
    let remaining = BigInt(value);
    if (remaining < 0n) throw new RangeError('varuint cannot be negative');
    do {
      let byte = Number(remaining & 0x7fn);
      remaining >>= 7n;
      if (remaining > 0n) byte |= 0x80;
      this.u8(byte);
    } while (remaining > 0n);
    return this;
  }
  bytes(data) {
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
    this.ensure(buf.length);
    buf.copy(this.buffer, this.length);
    this.length += buf.length;
    return this;
  }
  string(text) {
    return this.bytes(Buffer.from(text, 'utf8'));
  }
  lengthPrefixedString(text) {
    const buf = Buffer.from(text, 'utf8');
    this.u16(buf.length);
    return this.bytes(buf);
  }
  zeros(count) {
    this.ensure(count);
    this.buffer.fill(0, this.length, this.length + count);
    this.length += count;
    return this;
  }
  padTo(alignment) {
    const remainder = this.length % alignment;
    if (remainder !== 0) this.zeros(alignment - remainder);
    return this;
  }
  patchU16(offset, value) {
    this.buffer.writeUInt16BE(value & 0xffff, offset);
    return this;
  }
  patchU32(offset, value) {
    this.buffer.writeUInt32BE(value >>> 0, offset);
    return this;
  }
  toBuffer() {
    return Buffer.from(this.buffer.subarray(0, this.length));
  }
}

export class ByteReader {
  constructor(buffer, offset = 0) {
    this.buffer = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
    this.offset = offset;
  }
  remaining() {
    return this.buffer.length - this.offset;
  }
  eof() {
    return this.remaining() <= 0;
  }
  ensure(count, what = 'field') {
    if (this.remaining() < count) {
      throw new RangeError(`truncated ${what}: need ${count}, have ${this.remaining()}`);
    }
  }
  peekU8() {
    this.ensure(1);
    return this.buffer[this.offset];
  }
  u8() {
    this.ensure(1);
    return this.buffer[this.offset++];
  }
  bool() {
    return this.u8() !== 0;
  }
  u16() {
    this.ensure(2);
    const value = this.buffer.readUInt16BE(this.offset);
    this.offset += 2;
    return value;
  }
  i16() {
    this.ensure(2);
    const value = this.buffer.readInt16BE(this.offset);
    this.offset += 2;
    return value;
  }
  u24() {
    this.ensure(3);
    const value = (this.buffer[this.offset] << 16) | (this.buffer[this.offset + 1] << 8) | this.buffer[this.offset + 2];
    this.offset += 3;
    return value >>> 0;
  }
  u32() {
    this.ensure(4);
    const value = this.buffer.readUInt32BE(this.offset);
    this.offset += 4;
    return value >>> 0;
  }
  i32() {
    this.ensure(4);
    const value = this.buffer.readInt32BE(this.offset);
    this.offset += 4;
    return value;
  }
  u48() {
    this.ensure(6);
    let value = 0n;
    for (let i = 0; i < 6; i++) value = (value << 8n) | BigInt(this.buffer[this.offset++]);
    return value;
  }
  u64() {
    this.ensure(8);
    const value = this.buffer.readBigUInt64BE(this.offset);
    this.offset += 8;
    return value;
  }
  f32() {
    this.ensure(4);
    const value = this.buffer.readFloatBE(this.offset);
    this.offset += 4;
    return value;
  }
  varuint() {
    let result = 0n;
    let shift = 0n;
    for (let i = 0; i < 10; i++) {
      const byte = this.u8();
      result |= BigInt(byte & 0x7f) << shift;
      if ((byte & 0x80) === 0) return result;
      shift += 7n;
    }
    throw new RangeError('varuint too long');
  }
  bytes(count) {
    this.ensure(count, 'bytes');
    const out = Buffer.from(this.buffer.subarray(this.offset, this.offset + count));
    this.offset += count;
    return out;
  }
  rest() {
    return this.bytes(this.remaining());
  }
  string(count) {
    return this.bytes(count).toString('utf8');
  }
  lengthPrefixedString() {
    return this.string(this.u16());
  }
  skip(count) {
    this.ensure(count, 'skip');
    this.offset += count;
    return this;
  }
  align(alignment) {
    const remainder = this.offset % alignment;
    if (remainder !== 0) this.skip(alignment - remainder);
    return this;
  }
  subReader(count) {
    const slice = this.bytes(count);
    return new ByteReader(slice);
  }
}

function buildCrcTable(polynomial) {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? polynomial ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
}

const CRC32_TABLE = buildCrcTable(0xedb88320);
const CRC32C_TABLE = buildCrcTable(0x82f63b78);

export function crc32(data, initial = 0) {
  let crc = (initial ^ 0xffffffff) >>> 0;
  for (let i = 0; i < data.length; i++) crc = CRC32_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

export function crc32c(data, initial = 0) {
  let crc = (initial ^ 0xffffffff) >>> 0;
  for (let i = 0; i < data.length; i++) crc = CRC32C_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

export function adler32(data) {
  let a = 1;
  let b = 0;
  for (let i = 0; i < data.length; i++) {
    a = (a + data[i]) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

export function internetChecksum(data) {
  let sum = 0;
  let i = 0;
  for (; i + 1 < data.length; i += 2) sum += (data[i] << 8) | data[i + 1];
  if (i < data.length) sum += data[i] << 8;
  while (sum >>> 16) sum = (sum & 0xffff) + (sum >>> 16);
  return (~sum) & 0xffff;
}

export function xorBuffers(a, b) {
  const length = Math.min(a.length, b.length);
  const out = Buffer.alloc(length);
  for (let i = 0; i < length; i++) out[i] = a[i] ^ b[i];
  return out;
}

export function buffersEqual(a, b) {
  if (!Buffer.isBuffer(a) || !Buffer.isBuffer(b)) return false;
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function concatBuffers(parts) {
  return Buffer.concat(parts.map((p) => (Buffer.isBuffer(p) ? p : Buffer.from(p))));
}

export function hexEncode(data) {
  return Buffer.from(data).toString('hex');
}

export function hexDecode(text) {
  const clean = String(text).replace(/[^0-9a-fA-F]/g, '');
  if (clean.length % 2 !== 0) throw new RangeError('odd-length hex string');
  return Buffer.from(clean, 'hex');
}

export function colonHex(data) {
  return [...Buffer.from(data)].map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join(':');
}

export function parseColonHex(text) {
  const parts = String(text).trim().split(':');
  const out = Buffer.alloc(parts.length);
  for (let i = 0; i < parts.length; i++) {
    if (!/^[0-9a-fA-F]{2}$/.test(parts[i])) throw new RangeError(`bad hex byte: ${parts[i]}`);
    out[i] = parseInt(parts[i], 16);
  }
  return out;
}

export function base64Encode(data) {
  return Buffer.from(data).toString('base64');
}

export function base64Decode(text) {
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(String(text).trim())) throw new RangeError('invalid base64');
  return Buffer.from(text, 'base64');
}

export function base64UrlEncode(data) {
  return Buffer.from(data).toString('base64url');
}

export function base64UrlDecode(text) {
  return Buffer.from(text, 'base64url');
}

export class BitWriter {
  constructor() {
    this.bytes = [];
    this.current = 0;
    this.bitsFilled = 0;
    this.totalBits = 0;
  }
  writeBits(value, count) {
    for (let i = count - 1; i >= 0; i--) {
      const bit = (Number(value) >>> i) & 1;
      this.current = (this.current << 1) | bit;
      this.bitsFilled++;
      this.totalBits++;
      if (this.bitsFilled === 8) {
        this.bytes.push(this.current);
        this.current = 0;
        this.bitsFilled = 0;
      }
    }
    return this;
  }
  writeBool(value) {
    return this.writeBits(value ? 1 : 0, 1);
  }
  alignToByte() {
    if (this.bitsFilled > 0) this.writeBits(0, 8 - this.bitsFilled);
    return this;
  }
  toBuffer() {
    this.alignToByte();
    return Buffer.from(this.bytes);
  }
}

export class BitReader {
  constructor(buffer) {
    this.buffer = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
    this.bitOffset = 0;
  }
  remainingBits() {
    return this.buffer.length * 8 - this.bitOffset;
  }
  readBits(count) {
    if (this.remainingBits() < count) throw new RangeError('truncated bit field');
    let value = 0;
    for (let i = 0; i < count; i++) {
      const byte = this.buffer[this.bitOffset >>> 3];
      const bit = (byte >>> (7 - (this.bitOffset & 7))) & 1;
      value = (value << 1) | bit;
      this.bitOffset++;
    }
    return value >>> 0;
  }
  readBool() {
    return this.readBits(1) === 1;
  }
  alignToByte() {
    const remainder = this.bitOffset % 8;
    if (remainder !== 0) this.bitOffset += 8 - remainder;
    return this;
  }
}

export function parseIpv4(text) {
  const parts = String(text).split('.');
  if (parts.length !== 4) throw new RangeError(`bad IPv4 address: ${text}`);
  const out = Buffer.alloc(4);
  for (let i = 0; i < 4; i++) {
    if (!/^\d{1,3}$/.test(parts[i])) throw new RangeError(`bad IPv4 octet: ${parts[i]}`);
    const value = Number(parts[i]);
    if (value > 255) throw new RangeError(`IPv4 octet out of range: ${parts[i]}`);
    out[i] = value;
  }
  return out;
}

export function formatIpv4(bytes) {
  if (bytes.length !== 4) throw new RangeError('IPv4 needs 4 bytes');
  return `${bytes[0]}.${bytes[1]}.${bytes[2]}.${bytes[3]}`;
}

export function parseIpv6(text) {
  let input = String(text).trim().toLowerCase();
  if (input.startsWith('[') && input.endsWith(']')) input = input.slice(1, -1);
  const doubleColon = input.indexOf('::');
  let head = [];
  let tail = [];
  if (doubleColon >= 0) {
    const headText = input.slice(0, doubleColon);
    const tailText = input.slice(doubleColon + 2);
    head = headText ? headText.split(':') : [];
    tail = tailText ? tailText.split(':') : [];
  } else {
    head = input.split(':');
  }
  const expand = (groups) => {
    const words = [];
    for (const group of groups) {
      if (group.includes('.')) {
        const v4 = parseIpv4(group);
        words.push((v4[0] << 8) | v4[1]);
        words.push((v4[2] << 8) | v4[3]);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(group)) throw new RangeError(`bad IPv6 group: ${group}`);
        words.push(parseInt(group, 16));
      }
    }
    return words;
  };
  const headWords = expand(head);
  const tailWords = expand(tail);
  const missing = 8 - headWords.length - tailWords.length;
  if (doubleColon < 0 && missing !== 0) throw new RangeError(`bad IPv6 address: ${text}`);
  if (missing < 0) throw new RangeError(`bad IPv6 address: ${text}`);
  const words = [...headWords, ...new Array(missing).fill(0), ...tailWords];
  const out = Buffer.alloc(16);
  for (let i = 0; i < 8; i++) out.writeUInt16BE(words[i], i * 2);
  return out;
}

export function formatIpv6(bytes) {
  if (bytes.length !== 16) throw new RangeError('IPv6 needs 16 bytes');
  const words = [];
  for (let i = 0; i < 8; i++) words.push(bytes.readUInt16BE(i * 2));
  let bestStart = -1;
  let bestLength = 0;
  let runStart = -1;
  let runLength = 0;
  for (let i = 0; i <= 8; i++) {
    if (i < 8 && words[i] === 0) {
      if (runStart < 0) runStart = i;
      runLength++;
    } else {
      if (runLength > bestLength) {
        bestStart = runStart;
        bestLength = runLength;
      }
      runStart = -1;
      runLength = 0;
    }
  }
  if (bestLength < 2) return words.map((w) => w.toString(16)).join(':');
  const left = words.slice(0, bestStart).map((w) => w.toString(16)).join(':');
  const right = words.slice(bestStart + bestLength).map((w) => w.toString(16)).join(':');
  return `${left}::${right}`;
}

export function parseIp(text) {
  const value = String(text).trim();
  if (value.includes(':')) return { family: 6, bytes: parseIpv6(value), text: formatIpv6(parseIpv6(value)) };
  const bytes = parseIpv4(value);
  return { family: 4, bytes, text: formatIpv4(bytes) };
}

export function formatIp(bytes) {
  if (bytes.length === 4) return formatIpv4(bytes);
  if (bytes.length === 16) return formatIpv6(bytes);
  throw new RangeError('IP must be 4 or 16 bytes');
}

export function isPrivateIp(text) {
  const parsed = parseIp(text);
  if (parsed.family === 4) {
    const [a, b] = parsed.bytes;
    if (a === 10) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 127) return true;
    if (a === 169 && b === 254) return true;
    return false;
  }
  const first = parsed.bytes[0];
  if ((first & 0xfe) === 0xfc) return true;
  if (first === 0xfe && (parsed.bytes[1] & 0xc0) === 0x80) return true;
  return parsed.bytes.every((b) => b === 0) || parsed.bytes.subarray(0, 15).every((b) => b === 0);
}

export function ipToInt(text) {
  const bytes = parseIpv4(text);
  return bytes.readUInt32BE(0) >>> 0;
}

export function intToIp(value) {
  const out = Buffer.alloc(4);
  out.writeUInt32BE(value >>> 0, 0);
  return formatIpv4(out);
}
