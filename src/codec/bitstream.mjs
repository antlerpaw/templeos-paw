// Bit-level and byte-level stream primitives for the Paw video codec.
// Everything here is dependency free and deterministic: the encoder and the
// decoder must agree bit for bit, so no platform dependent behaviour is used.

export class BitstreamError extends Error {
  constructor(message) {
    super(message);
    this.name = 'BitstreamError';
  }
}

function assertNonNegativeInteger(value, name) {
  if (!Number.isInteger(value) || value < 0) {
    throw new BitstreamError(`${name} must be a non-negative integer, got ${value}`);
  }
}

function assertBitCount(count, name = 'bit count') {
  if (!Number.isInteger(count) || count < 0 || count > 32) {
    throw new BitstreamError(`${name} must be an integer in [0, 32], got ${count}`);
  }
}

export class BitWriter {
  constructor(initialCapacity = 256) {
    assertNonNegativeInteger(initialCapacity, 'initialCapacity');
    this.bytes = new Uint8Array(Math.max(16, initialCapacity));
    this.byteLength = 0;
    this.bitBuffer = 0;
    this.bitCount = 0;
    this.totalBits = 0;
  }

  ensureCapacity(extraBytes) {
    const needed = this.byteLength + extraBytes;
    if (needed <= this.bytes.length) {
      return;
    }
    let capacity = this.bytes.length;
    while (capacity < needed) {
      capacity *= 2;
    }
    const grown = new Uint8Array(capacity);
    grown.set(this.bytes.subarray(0, this.byteLength));
    this.bytes = grown;
  }

  pushByte(byte) {
    this.ensureCapacity(1);
    this.bytes[this.byteLength] = byte & 0xff;
    this.byteLength += 1;
  }

  writeBit(bit) {
    this.bitBuffer = (this.bitBuffer << 1) | (bit & 1);
    this.bitCount += 1;
    this.totalBits += 1;
    if (this.bitCount === 8) {
      this.pushByte(this.bitBuffer);
      this.bitBuffer = 0;
      this.bitCount = 0;
    }
  }

  writeBits(value, count) {
    assertBitCount(count);
    if (count === 0) {
      return;
    }
    if (!Number.isInteger(value)) {
      throw new BitstreamError(`value must be an integer, got ${value}`);
    }
    const masked = count === 32 ? value >>> 0 : value & ((1 << count) - 1);
    for (let shift = count - 1; shift >= 0; shift -= 1) {
      this.writeBit((masked >>> shift) & 1);
    }
  }

  writeUnary(value) {
    assertNonNegativeInteger(value, 'unary value');
    for (let i = 0; i < value; i += 1) {
      this.writeBit(0);
    }
    this.writeBit(1);
  }

  writeExpGolombUnsigned(value) {
    assertNonNegativeInteger(value, 'Exp-Golomb value');
    const codeNum = value + 1;
    const leadingZeros = 31 - Math.clz32(codeNum);
    for (let i = 0; i < leadingZeros; i += 1) {
      this.writeBit(0);
    }
    this.writeBits(codeNum, leadingZeros + 1);
  }

  writeExpGolombSigned(value) {
    if (!Number.isInteger(value)) {
      throw new BitstreamError(`signed Exp-Golomb value must be an integer, got ${value}`);
    }
    const mapped = value <= 0 ? -2 * value : 2 * value - 1;
    this.writeExpGolombUnsigned(mapped);
  }

  writeFixedPoint(value, integerBits, fractionBits) {
    assertBitCount(integerBits, 'integerBits');
    assertBitCount(fractionBits, 'fractionBits');
    const scale = 2 ** fractionBits;
    const scaled = Math.round(value * scale);
    this.writeBits(scaled, integerBits + fractionBits);
  }

  alignToByte(padBit = 1) {
    while (this.bitCount !== 0) {
      this.writeBit(padBit);
    }
  }

  get bitLength() {
    return this.totalBits;
  }

  get byteSize() {
    return this.byteLength + (this.bitCount > 0 ? 1 : 0);
  }

  finish() {
    if (this.bitCount > 0) {
      const padded = this.bitBuffer << (8 - this.bitCount);
      const out = new Uint8Array(this.byteLength + 1);
      out.set(this.bytes.subarray(0, this.byteLength));
      out[this.byteLength] = padded & 0xff;
      return out;
    }
    return this.bytes.slice(0, this.byteLength);
  }

  clone() {
    const copy = new BitWriter(this.bytes.length);
    copy.bytes.set(this.bytes);
    copy.byteLength = this.byteLength;
    copy.bitBuffer = this.bitBuffer;
    copy.bitCount = this.bitCount;
    copy.totalBits = this.totalBits;
    return copy;
  }
}

export class BitReader {
  constructor(bytes, bitLength = null) {
    if (!(bytes instanceof Uint8Array)) {
      throw new BitstreamError('BitReader expects a Uint8Array');
    }
    this.bytes = bytes;
    this.bitLength = bitLength === null ? bytes.length * 8 : bitLength;
    if (this.bitLength < 0 || this.bitLength > bytes.length * 8) {
      throw new BitstreamError(`invalid bit length ${this.bitLength} for ${bytes.length} bytes`);
    }
    this.position = 0;
  }

  get remainingBits() {
    return this.bitLength - this.position;
  }

  get exhausted() {
    return this.position >= this.bitLength;
  }

  readBit() {
    if (this.position >= this.bitLength) {
      throw new BitstreamError('bit reader overrun');
    }
    const byte = this.bytes[this.position >> 3];
    const bit = (byte >> (7 - (this.position & 7))) & 1;
    this.position += 1;
    return bit;
  }

  peekBit() {
    if (this.position >= this.bitLength) {
      throw new BitstreamError('bit reader overrun on peek');
    }
    const byte = this.bytes[this.position >> 3];
    return (byte >> (7 - (this.position & 7))) & 1;
  }

  readBits(count) {
    assertBitCount(count);
    let value = 0;
    for (let i = 0; i < count; i += 1) {
      value = ((value << 1) | this.readBit()) >>> 0;
    }
    return value;
  }

  readBitsSigned(count) {
    if (count === 0) {
      return 0;
    }
    const raw = this.readBits(count);
    const signBit = 1 << (count - 1);
    if ((raw & signBit) !== 0) {
      return raw - (1 << count);
    }
    return raw;
  }

  readUnary(maxValue = 4096) {
    let value = 0;
    while (this.readBit() === 0) {
      value += 1;
      if (value > maxValue) {
        throw new BitstreamError('unary code too long');
      }
    }
    return value;
  }

  readExpGolombUnsigned() {
    let leadingZeros = 0;
    while (this.readBit() === 0) {
      leadingZeros += 1;
      if (leadingZeros > 31) {
        throw new BitstreamError('Exp-Golomb code too long');
      }
    }
    if (leadingZeros === 0) {
      return 0;
    }
    const suffix = this.readBits(leadingZeros);
    return (1 << leadingZeros) - 1 + suffix;
  }

  readExpGolombSigned() {
    const mapped = this.readExpGolombUnsigned();
    if (mapped === 0) {
      return 0;
    }
    if (mapped % 2 === 0) {
      return -mapped / 2;
    }
    return (mapped + 1) / 2;
  }

  readFixedPoint(integerBits, fractionBits, signed = false) {
    const total = integerBits + fractionBits;
    const raw = signed ? this.readBitsSigned(total) : this.readBits(total);
    return raw / (2 ** fractionBits);
  }

  alignToByte() {
    const remainder = this.position % 8;
    if (remainder !== 0) {
      this.position += 8 - remainder;
    }
  }

  skipBits(count) {
    assertNonNegativeInteger(count, 'skip count');
    if (this.position + count > this.bitLength) {
      throw new BitstreamError('bit reader skip overrun');
    }
    this.position += count;
  }

  seek(bitPosition) {
    assertNonNegativeInteger(bitPosition, 'bit position');
    if (bitPosition > this.bitLength) {
      throw new BitstreamError('bit reader seek out of range');
    }
    this.position = bitPosition;
  }

  clone() {
    const copy = new BitReader(this.bytes, this.bitLength);
    copy.position = this.position;
    return copy;
  }
}

export function expGolombUnsignedBitLength(value) {
  assertNonNegativeInteger(value, 'Exp-Golomb value');
  const codeNum = value + 1;
  const leadingZeros = 31 - Math.clz32(codeNum);
  return 2 * leadingZeros + 1;
}

export function expGolombSignedBitLength(value) {
  const mapped = value <= 0 ? -2 * value : 2 * value - 1;
  return expGolombUnsignedBitLength(mapped);
}

export function encodeVarint(value) {
  assertNonNegativeInteger(value, 'varint value');
  const out = [];
  let remaining = value;
  do {
    let byte = remaining % 128;
    remaining = Math.floor(remaining / 128);
    if (remaining > 0) {
      byte |= 0x80;
    }
    out.push(byte);
  } while (remaining > 0);
  return Uint8Array.from(out);
}

export function decodeVarint(bytes, offset = 0) {
  let value = 0;
  let shift = 0;
  let position = offset;
  while (position < bytes.length) {
    const byte = bytes[position];
    position += 1;
    value += (byte & 0x7f) * (2 ** shift);
    if ((byte & 0x80) === 0) {
      return { value, bytesRead: position - offset, nextOffset: position };
    }
    shift += 7;
    if (shift > 63) {
      throw new BitstreamError('varint is too long');
    }
  }
  throw new BitstreamError('truncated varint');
}

export function encodeZigzagVarint(value) {
  if (!Number.isInteger(value)) {
    throw new BitstreamError(`zigzag varint needs an integer, got ${value}`);
  }
  const mapped = value >= 0 ? value * 2 : -value * 2 - 1;
  return encodeVarint(mapped);
}

export function decodeZigzagVarint(bytes, offset = 0) {
  const decoded = decodeVarint(bytes, offset);
  const mapped = decoded.value;
  const value = mapped % 2 === 0 ? mapped / 2 : -(mapped + 1) / 2;
  return { value, bytesRead: decoded.bytesRead, nextOffset: decoded.nextOffset };
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let crc = n;
    for (let k = 0; k < 8; k += 1) {
      crc = (crc & 1) !== 0 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
    }
    table[n] = crc >>> 0;
  }
  return table;
})();

export function crc32(bytes, initial = 0) {
  let crc = (initial ^ 0xffffffff) >>> 0;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function adler32(bytes, initial = 1) {
  const modulus = 65521;
  let a = initial & 0xffff;
  let b = (initial >>> 16) & 0xffff;
  for (let i = 0; i < bytes.length; i += 1) {
    a = (a + bytes[i]) % modulus;
    b = (b + a) % modulus;
  }
  return ((b << 16) | a) >>> 0;
}

export function fnv1a32(bytes) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i += 1) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export class ByteWriter {
  constructor(initialCapacity = 256) {
    this.bytes = new Uint8Array(Math.max(16, initialCapacity));
    this.length = 0;
  }

  ensureCapacity(extra) {
    const needed = this.length + extra;
    if (needed <= this.bytes.length) {
      return;
    }
    let capacity = this.bytes.length;
    while (capacity < needed) {
      capacity *= 2;
    }
    const grown = new Uint8Array(capacity);
    grown.set(this.bytes.subarray(0, this.length));
    this.bytes = grown;
  }

  writeUint8(value) {
    this.ensureCapacity(1);
    this.bytes[this.length] = value & 0xff;
    this.length += 1;
  }

  writeInt8(value) {
    this.writeUint8(value < 0 ? value + 256 : value);
  }

  writeUint16LE(value) {
    this.writeUint8(value & 0xff);
    this.writeUint8((value >> 8) & 0xff);
  }

  writeUint16BE(value) {
    this.writeUint8((value >> 8) & 0xff);
    this.writeUint8(value & 0xff);
  }

  writeUint32LE(value) {
    const v = value >>> 0;
    this.writeUint8(v & 0xff);
    this.writeUint8((v >>> 8) & 0xff);
    this.writeUint8((v >>> 16) & 0xff);
    this.writeUint8((v >>> 24) & 0xff);
  }

  writeUint32BE(value) {
    const v = value >>> 0;
    this.writeUint8((v >>> 24) & 0xff);
    this.writeUint8((v >>> 16) & 0xff);
    this.writeUint8((v >>> 8) & 0xff);
    this.writeUint8(v & 0xff);
  }

  writeInt32LE(value) {
    this.writeUint32LE(value >>> 0);
  }

  writeFloat32LE(value) {
    const buffer = new ArrayBuffer(4);
    new DataView(buffer).setFloat32(0, value, true);
    this.writeBytes(new Uint8Array(buffer));
  }

  writeFloat64LE(value) {
    const buffer = new ArrayBuffer(8);
    new DataView(buffer).setFloat64(0, value, true);
    this.writeBytes(new Uint8Array(buffer));
  }

  writeVarint(value) {
    this.writeBytes(encodeVarint(value));
  }

  writeZigzagVarint(value) {
    this.writeBytes(encodeZigzagVarint(value));
  }

  writeBytes(bytes) {
    this.ensureCapacity(bytes.length);
    this.bytes.set(bytes, this.length);
    this.length += bytes.length;
  }

  writeAscii(text) {
    for (let i = 0; i < text.length; i += 1) {
      const code = text.charCodeAt(i);
      if (code > 127) {
        throw new BitstreamError(`non-ASCII character in writeAscii: ${text[i]}`);
      }
      this.writeUint8(code);
    }
  }

  writeUtf8(text) {
    const encoded = new TextEncoder().encode(text);
    this.writeVarint(encoded.length);
    this.writeBytes(encoded);
  }

  writeFixedAscii(text, length) {
    for (let i = 0; i < length; i += 1) {
      this.writeUint8(i < text.length ? text.charCodeAt(i) & 0x7f : 0);
    }
  }

  patchUint32LE(offset, value) {
    if (offset + 4 > this.length) {
      throw new BitstreamError('patch offset out of range');
    }
    const v = value >>> 0;
    this.bytes[offset] = v & 0xff;
    this.bytes[offset + 1] = (v >>> 8) & 0xff;
    this.bytes[offset + 2] = (v >>> 16) & 0xff;
    this.bytes[offset + 3] = (v >>> 24) & 0xff;
  }

  finish() {
    return this.bytes.slice(0, this.length);
  }
}

export class ByteReader {
  constructor(bytes, offset = 0) {
    if (!(bytes instanceof Uint8Array)) {
      throw new BitstreamError('ByteReader expects a Uint8Array');
    }
    this.bytes = bytes;
    this.position = offset;
  }

  get remaining() {
    return this.bytes.length - this.position;
  }

  get exhausted() {
    return this.position >= this.bytes.length;
  }

  require(count) {
    if (this.position + count > this.bytes.length) {
      throw new BitstreamError(`byte reader overrun: need ${count}, have ${this.remaining}`);
    }
  }

  readUint8() {
    this.require(1);
    const value = this.bytes[this.position];
    this.position += 1;
    return value;
  }

  peekUint8() {
    this.require(1);
    return this.bytes[this.position];
  }

  readInt8() {
    const value = this.readUint8();
    return value > 127 ? value - 256 : value;
  }

  readUint16LE() {
    const low = this.readUint8();
    const high = this.readUint8();
    return low | (high << 8);
  }

  readUint16BE() {
    const high = this.readUint8();
    const low = this.readUint8();
    return (high << 8) | low;
  }

  readUint32LE() {
    const b0 = this.readUint8();
    const b1 = this.readUint8();
    const b2 = this.readUint8();
    const b3 = this.readUint8();
    return (b0 | (b1 << 8) | (b2 << 16) | (b3 << 24)) >>> 0;
  }

  readUint32BE() {
    const b0 = this.readUint8();
    const b1 = this.readUint8();
    const b2 = this.readUint8();
    const b3 = this.readUint8();
    return ((b0 << 24) | (b1 << 16) | (b2 << 8) | b3) >>> 0;
  }

  readInt32LE() {
    const value = this.readUint32LE();
    return value > 0x7fffffff ? value - 0x100000000 : value;
  }

  readFloat32LE() {
    const bytes = this.readBytes(4);
    return new DataView(bytes.buffer, bytes.byteOffset, 4).getFloat32(0, true);
  }

  readFloat64LE() {
    const bytes = this.readBytes(8);
    return new DataView(bytes.buffer, bytes.byteOffset, 8).getFloat64(0, true);
  }

  readVarint() {
    const decoded = decodeVarint(this.bytes, this.position);
    this.position = decoded.nextOffset;
    return decoded.value;
  }

  readZigzagVarint() {
    const decoded = decodeZigzagVarint(this.bytes, this.position);
    this.position = decoded.nextOffset;
    return decoded.value;
  }

  readBytes(count) {
    this.require(count);
    const slice = this.bytes.slice(this.position, this.position + count);
    this.position += count;
    return slice;
  }

  readAscii(count) {
    let text = '';
    for (let i = 0; i < count; i += 1) {
      text += String.fromCharCode(this.readUint8());
    }
    return text;
  }

  readUtf8() {
    const length = this.readVarint();
    const bytes = this.readBytes(length);
    return new TextDecoder().decode(bytes);
  }

  skip(count) {
    this.require(count);
    this.position += count;
  }

  seek(position) {
    if (position < 0 || position > this.bytes.length) {
      throw new BitstreamError('byte reader seek out of range');
    }
    this.position = position;
  }
}

export function packNibbles(values) {
  const out = new Uint8Array(Math.ceil(values.length / 2));
  for (let i = 0; i < values.length; i += 1) {
    const nibble = values[i] & 0x0f;
    if (i % 2 === 0) {
      out[i >> 1] |= nibble << 4;
    } else {
      out[i >> 1] |= nibble;
    }
  }
  return out;
}

export function unpackNibbles(bytes, count, offset = 0) {
  const values = new Uint8Array(count);
  for (let i = 0; i < count; i += 1) {
    const byte = bytes[offset + (i >> 1)];
    if (byte === undefined) {
      throw new BitstreamError('truncated packed nibbles');
    }
    values[i] = i % 2 === 0 ? (byte >> 4) & 0x0f : byte & 0x0f;
  }
  return values;
}

export function concatBytes(parts) {
  let total = 0;
  for (const part of parts) {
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
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) {
      return false;
    }
  }
  return true;
}

export function hexDump(bytes, maxBytes = 64) {
  const limit = Math.min(bytes.length, maxBytes);
  const parts = [];
  for (let i = 0; i < limit; i += 1) {
    parts.push(bytes[i].toString(16).padStart(2, '0'));
  }
  if (bytes.length > limit) {
    parts.push('...');
  }
  return parts.join(' ');
}
