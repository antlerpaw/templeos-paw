export class BitWriter {
  constructor() {
    this.bytes = [];
    this.current = 0;
    this.used = 0;
    this.bitLength = 0;
  }
  writeBit(bit) {
    this.current = (this.current << 1) | (bit & 1);
    this.used += 1;
    this.bitLength += 1;
    if (this.used === 8) {
      this.bytes.push(this.current);
      this.current = 0;
      this.used = 0;
    }
    return this;
  }
  writeBits(value, count) {
    let v = BigInt(value);
    if (count < 0 || count > 64) {
      throw new RangeError(`invalid bit count ${count}`);
    }
    if (count === 0) {
      return this;
    }
    const mask = (1n << BigInt(count)) - 1n;
    v &= mask;
    for (let i = count - 1; i >= 0; i -= 1) {
      this.writeBit(Number((v >> BigInt(i)) & 1n));
    }
    return this;
  }
  writeSigned(value, count) {
    const v = BigInt(value);
    const encoded = v < 0n ? (1n << BigInt(count)) + v : v;
    return this.writeBits(encoded, count);
  }
  align() {
    while (this.used !== 0) {
      this.writeBit(0);
    }
    return this;
  }
  toBuffer() {
    const copy = new BitWriter();
    copy.bytes = [...this.bytes];
    copy.current = this.current;
    copy.used = this.used;
    copy.bitLength = this.bitLength;
    copy.align();
    return Buffer.from(copy.bytes);
  }
  get byteLength() {
    return Math.ceil(this.bitLength / 8);
  }
}
export class BitReader {
  constructor(buffer, bitLength = null) {
    this.buffer = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
    this.position = 0;
    this.bitLength = bitLength === null ? this.buffer.length * 8 : bitLength;
  }
  remaining() {
    return this.bitLength - this.position;
  }
  readBit() {
    if (this.position >= this.bitLength) {
      throw new RangeError('bit reader overrun');
    }
    const byte = this.buffer[this.position >> 3];
    const shift = 7 - (this.position & 7);
    this.position += 1;
    return (byte >> shift) & 1;
  }
  readBits(count) {
    if (count < 0 || count > 64) {
      throw new RangeError(`invalid bit count ${count}`);
    }
    let value = 0n;
    for (let i = 0; i < count; i += 1) {
      value = (value << 1n) | BigInt(this.readBit());
    }
    return value;
  }
  readSigned(count) {
    const raw = this.readBits(count);
    const signBit = 1n << BigInt(count - 1);
    if ((raw & signBit) !== 0n) {
      return raw - (1n << BigInt(count));
    }
    return raw;
  }
  skip(count) {
    if (count < 0 || this.position + count > this.bitLength) {
      throw new RangeError('bit reader skip overrun');
    }
    this.position += count;
    return this;
  }
}
export function encodeUVarint(value) {
  let v = BigInt(value);
  if (v < 0n) {
    throw new RangeError('uvarint cannot be negative');
  }
  const out = [];
  do {
    let byte = Number(v & 0x7fn);
    v >>= 7n;
    if (v !== 0n) {
      byte |= 0x80;
    }
    out.push(byte);
  } while (v !== 0n);
  return Buffer.from(out);
}
export function decodeUVarint(buffer, offset = 0) {
  let result = 0n;
  let shift = 0n;
  let pos = offset;
  while (pos < buffer.length) {
    const byte = buffer[pos];
    pos += 1;
    result |= BigInt(byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) {
      return { value: result, bytesRead: pos - offset, nextOffset: pos };
    }
    shift += 7n;
    if (shift > 70n) {
      throw new RangeError('uvarint too long');
    }
  }
  throw new RangeError('truncated uvarint');
}
export function zigzagEncode(value) {
  const v = BigInt(value);
  return v >= 0n ? v * 2n : -v * 2n - 1n;
}
export function zigzagDecode(value) {
  const v = BigInt(value);
  return (v & 1n) === 0n ? v / 2n : -(v + 1n) / 2n;
}
export function encodeSVarint(value) {
  return encodeUVarint(zigzagEncode(value));
}
export function decodeSVarint(buffer, offset = 0) {
  const decoded = decodeUVarint(buffer, offset);
  return {
    value: zigzagDecode(decoded.value),
    bytesRead: decoded.bytesRead,
    nextOffset: decoded.nextOffset,
  };
}
export class ByteWriter {
  constructor() {
    this.parts = [];
    this.length = 0;
  }
  raw(buffer) {
    const b = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
    this.parts.push(b);
    this.length += b.length;
    return this;
  }
  u8(value) {
    return this.raw(Buffer.from([value & 0xff]));
  }
  u32(value) {
    const b = Buffer.alloc(4);
    b.writeUInt32BE(value >>> 0, 0);
    return this.raw(b);
  }
  i32(value) {
    const b = Buffer.alloc(4);
    b.writeInt32BE(value | 0, 0);
    return this.raw(b);
  }
  f64(value) {
    const b = Buffer.alloc(8);
    b.writeDoubleBE(value, 0);
    return this.raw(b);
  }
  uvarint(value) {
    return this.raw(encodeUVarint(value));
  }
  svarint(value) {
    return this.raw(encodeSVarint(value));
  }
  string(value) {
    const b = Buffer.from(String(value), 'utf8');
    this.uvarint(b.length);
    return this.raw(b);
  }
  bytes(buffer) {
    const b = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
    this.uvarint(b.length);
    return this.raw(b);
  }
  bool(value) {
    return this.u8(value ? 1 : 0);
  }
  toBuffer() {
    return Buffer.concat(this.parts, this.length);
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
  ensure(count) {
    if (this.remaining() < count) {
      throw new RangeError('byte reader overrun');
    }
  }
  raw(count) {
    this.ensure(count);
    const out = this.buffer.subarray(this.offset, this.offset + count);
    this.offset += count;
    return Buffer.from(out);
  }
  u8() {
    this.ensure(1);
    const value = this.buffer[this.offset];
    this.offset += 1;
    return value;
  }
  u32() {
    this.ensure(4);
    const value = this.buffer.readUInt32BE(this.offset);
    this.offset += 4;
    return value;
  }
  i32() {
    this.ensure(4);
    const value = this.buffer.readInt32BE(this.offset);
    this.offset += 4;
    return value;
  }
  f64() {
    this.ensure(8);
    const value = this.buffer.readDoubleBE(this.offset);
    this.offset += 8;
    return value;
  }
  uvarint() {
    const decoded = decodeUVarint(this.buffer, this.offset);
    this.offset = decoded.nextOffset;
    return decoded.value;
  }
  svarint() {
    const decoded = decodeSVarint(this.buffer, this.offset);
    this.offset = decoded.nextOffset;
    return decoded.value;
  }
  string() {
    const length = Number(this.uvarint());
    return this.raw(length).toString('utf8');
  }
  bytes() {
    const length = Number(this.uvarint());
    return this.raw(length);
  }
  bool() {
    return this.u8() !== 0;
  }
}
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();
export function crc32(buffer) {
  const b = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  let crc = 0xffffffff;
  for (let i = 0; i < b.length; i += 1) {
    crc = CRC_TABLE[(crc ^ b[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
export function fnv1a64(text) {
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const bytes = Buffer.from(String(text), 'utf8');
  for (const byte of bytes) {
    hash ^= BigInt(byte);
    hash = (hash * prime) & 0xffffffffffffffffn;
  }
  return hash;
}
export function countLeadingZeros64(value) {
  const v = BigInt(value) & 0xffffffffffffffffn;
  if (v === 0n) {
    return 64;
  }
  let count = 0;
  let bit = 1n << 63n;
  while ((v & bit) === 0n) {
    count += 1;
    bit >>= 1n;
  }
  return count;
}
export function countTrailingZeros64(value) {
  const v = BigInt(value) & 0xffffffffffffffffn;
  if (v === 0n) {
    return 64;
  }
  let count = 0;
  let bit = 1n;
  while ((v & bit) === 0n) {
    count += 1;
    bit <<= 1n;
  }
  return count;
}
const floatView = new DataView(new ArrayBuffer(8));
export function floatToBits(value) {
  floatView.setFloat64(0, value);
  return floatView.getBigUint64(0);
}
export function bitsToFloat(bits) {
  floatView.setBigUint64(0, BigInt(bits) & 0xffffffffffffffffn);
  return floatView.getFloat64(0);
}
