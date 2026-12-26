export function toUint8Array(input) {
  if (input instanceof Uint8Array) {
    return input;
  }
  if (input instanceof ArrayBuffer) {
    return new Uint8Array(input);
  }
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  if (Array.isArray(input)) {
    return Uint8Array.from(input);
  }
  throw new TypeError("expected ArrayBuffer, typed array, or byte array");
}
export function align4(value) {
  return (value + 3) & ~3;
}
export function alignTo(value, alignment) {
  if (!Number.isInteger(alignment) || alignment <= 0) {
    throw new RangeError("alignment must be a positive integer");
  }
  const remainder = value % alignment;
  if (remainder === 0) {
    return value;
  }
  return value + alignment - remainder;
}
export function tableChecksum(bytes, offset = 0, length = bytes.length - offset) {
  const data = toUint8Array(bytes);
  let sum = 0;
  const end = offset + length;
  let position = offset;
  while (position + 4 <= end) {
    const word =
      ((data[position] << 24) |
        (data[position + 1] << 16) |
        (data[position + 2] << 8) |
        data[position + 3]) >>>
      0;
    sum = (sum + word) >>> 0;
    position += 4;
  }
  if (position < end) {
    let word = 0;
    let shift = 24;
    while (position < end) {
      word |= data[position] << shift;
      shift -= 8;
      position += 1;
    }
    sum = (sum + (word >>> 0)) >>> 0;
  }
  return sum >>> 0;
}
export function tagToString(tagValue) {
  const bytes = [
    (tagValue >>> 24) & 0xff,
    (tagValue >>> 16) & 0xff,
    (tagValue >>> 8) & 0xff,
    tagValue & 0xff,
  ];
  let result = "";
  for (const byte of bytes) {
    result += String.fromCharCode(byte);
  }
  return result;
}
export function stringToTag(text) {
  if (typeof text !== "string" || text.length !== 4) {
    throw new RangeError("OpenType tag must contain exactly four characters");
  }
  let value = 0;
  for (let index = 0; index < 4; index += 1) {
    value = ((value << 8) | (text.charCodeAt(index) & 0xff)) >>> 0;
  }
  return value >>> 0;
}
const MAC_ROMAN_HIGH =
  "ÄÅÇÉÑÖÜáàâäãåçéèêëíìîïñóòôöõúùûü†°¢£§•¶ß®©™´¨≠ÆØ∞±≤≥¥µ∂∑∏π∫ªºΩæø¿¡¬√ƒ≈∆«»…\u00a0ÀÃÕŒœ–—“”‘’÷◊ÿŸ⁄€‹›ﬁﬂ‡·‚„‰ÂÊÁËÈÍÎÏÌÓÔ\uf8ffÒÚÛÙıˆ˜¯˘˙¸˝˛ˇ";
export function macRomanDecode(bytes) {
  const data = toUint8Array(bytes);
  let result = "";
  for (const byte of data) {
    if (byte < 0x80) {
      result += String.fromCharCode(byte);
    } else {
      result += MAC_ROMAN_HIGH[byte - 0x80] || "?";
    }
  }
  return result;
}
export function latin1Decode(bytes) {
  const data = toUint8Array(bytes);
  let result = "";
  for (const byte of data) {
    result += String.fromCharCode(byte);
  }
  return result;
}
export function utf16beDecode(bytes) {
  const data = toUint8Array(bytes);
  let result = "";
  for (let index = 0; index + 1 < data.length; index += 2) {
    const unit = (data[index] << 8) | data[index + 1];
    result += String.fromCharCode(unit);
  }
  return result;
}
export function utf8Decode(bytes) {
  const data = toUint8Array(bytes);
  return new TextDecoder("utf-8", { fatal: false }).decode(data);
}
export class BinaryReader {
  constructor(input, offset = 0, length = undefined) {
    this.data = toUint8Array(input);
    if (!Number.isInteger(offset) || offset < 0 || offset > this.data.length) {
      throw new RangeError(`reader offset out of range: ${offset}`);
    }
    const available = this.data.length - offset;
    const size = length === undefined ? available : length;
    if (!Number.isInteger(size) || size < 0 || size > available) {
      throw new RangeError(`reader length out of range: ${size}`);
    }
    this.start = offset;
    this.end = offset + size;
    this.position = offset;
    this.view = new DataView(
      this.data.buffer,
      this.data.byteOffset,
      this.data.byteLength,
    );
  }
  tell() {
    return this.position - this.start;
  }
  absoluteTell() {
    return this.position;
  }
  remaining() {
    return this.end - this.position;
  }
  length() {
    return this.end - this.start;
  }
  eof() {
    return this.position >= this.end;
  }
  seek(offset) {
    if (!Number.isInteger(offset) || offset < 0 || this.start + offset > this.end) {
      throw new RangeError(`seek out of range: ${offset}`);
    }
    this.position = this.start + offset;
    return this;
  }
  seekAbsolute(offset) {
    if (!Number.isInteger(offset) || offset < this.start || offset > this.end) {
      throw new RangeError(`absolute seek out of range: ${offset}`);
    }
    this.position = offset;
    return this;
  }
  skip(count) {
    this.require(count);
    this.position += count;
    return this;
  }
  require(count) {
    if (!Number.isInteger(count) || count < 0 || this.position + count > this.end) {
      throw new RangeError(
        `unexpected end of data at ${this.tell()}, wanted ${count} bytes`,
      );
    }
  }
  subReader(offset, length = undefined) {
    const absolute = this.start + offset;
    const size = length === undefined ? this.end - absolute : length;
    return new BinaryReader(this.data, absolute, size);
  }
  clone() {
    const copy = new BinaryReader(this.data, this.start, this.length());
    copy.position = this.position;
    return copy;
  }
  u8() {
    this.require(1);
    const value = this.data[this.position];
    this.position += 1;
    return value;
  }
  i8() {
    const value = this.u8();
    return value > 127 ? value - 256 : value;
  }
  u16() {
    this.require(2);
    const value = this.view.getUint16(this.position, false);
    this.position += 2;
    return value;
  }
  i16() {
    this.require(2);
    const value = this.view.getInt16(this.position, false);
    this.position += 2;
    return value;
  }
  u24() {
    this.require(3);
    const value =
      (this.data[this.position] << 16) |
      (this.data[this.position + 1] << 8) |
      this.data[this.position + 2];
    this.position += 3;
    return value >>> 0;
  }
  u32() {
    this.require(4);
    const value = this.view.getUint32(this.position, false);
    this.position += 4;
    return value >>> 0;
  }
  i32() {
    this.require(4);
    const value = this.view.getInt32(this.position, false);
    this.position += 4;
    return value;
  }
  u64() {
    const high = this.u32();
    const low = this.u32();
    return high * 4294967296 + low;
  }
  f2dot14() {
    return this.i16() / 16384;
  }
  fixed() {
    return this.i32() / 65536;
  }
  version16dot16() {
    const major = this.u16();
    const minor = this.u16();
    return { major, minor, value: major + minor / 65536 };
  }
  tag() {
    this.require(4);
    let result = "";
    for (let index = 0; index < 4; index += 1) {
      result += String.fromCharCode(this.data[this.position + index]);
    }
    this.position += 4;
    return result;
  }
  bytes(count) {
    this.require(count);
    const result = this.data.slice(this.position, this.position + count);
    this.position += count;
    return result;
  }
  peekU8(at = 0) {
    const position = this.position + at;
    if (position < this.start || position >= this.end) {
      throw new RangeError("peek out of range");
    }
    return this.data[position];
  }
  peekU16(at = 0) {
    const position = this.position + at;
    if (position < this.start || position + 2 > this.end) {
      throw new RangeError("peek out of range");
    }
    return this.view.getUint16(position, false);
  }
  peekU32(at = 0) {
    const position = this.position + at;
    if (position < this.start || position + 4 > this.end) {
      throw new RangeError("peek out of range");
    }
    return this.view.getUint32(position, false) >>> 0;
  }
  u8At(offset) {
    return this.clone().seek(offset).u8();
  }
  u16At(offset) {
    return this.clone().seek(offset).u16();
  }
  i16At(offset) {
    return this.clone().seek(offset).i16();
  }
  u32At(offset) {
    return this.clone().seek(offset).u32();
  }
  i32At(offset) {
    return this.clone().seek(offset).i32();
  }
}
export class BinaryWriter {
  constructor(capacity = 1024) {
    this.data = new Uint8Array(Math.max(16, capacity));
    this.position = 0;
  }
  ensure(extra) {
    const needed = this.position + extra;
    if (needed <= this.data.length) {
      return;
    }
    let capacity = this.data.length;
    while (capacity < needed) {
      capacity *= 2;
    }
    const next = new Uint8Array(capacity);
    next.set(this.data);
    this.data = next;
  }
  tell() {
    return this.position;
  }
  u8(value) {
    this.ensure(1);
    this.data[this.position] = value & 0xff;
    this.position += 1;
    return this;
  }
  i8(value) {
    return this.u8(value < 0 ? value + 256 : value);
  }
  u16(value) {
    this.ensure(2);
    this.data[this.position] = (value >> 8) & 0xff;
    this.data[this.position + 1] = value & 0xff;
    this.position += 2;
    return this;
  }
  i16(value) {
    return this.u16(value < 0 ? value + 65536 : value);
  }
  u32(value) {
    this.ensure(4);
    const unsigned = value >>> 0;
    this.data[this.position] = (unsigned >>> 24) & 0xff;
    this.data[this.position + 1] = (unsigned >>> 16) & 0xff;
    this.data[this.position + 2] = (unsigned >>> 8) & 0xff;
    this.data[this.position + 3] = unsigned & 0xff;
    this.position += 4;
    return this;
  }
  i32(value) {
    return this.u32(value >>> 0);
  }
  f2dot14(value) {
    return this.i16(Math.round(value * 16384));
  }
  fixed(value) {
    return this.i32(Math.round(value * 65536));
  }
  tag(text) {
    if (text.length !== 4) {
      throw new RangeError("tag must have four characters");
    }
    for (let index = 0; index < 4; index += 1) {
      this.u8(text.charCodeAt(index));
    }
    return this;
  }
  bytes(input) {
    const data = toUint8Array(input);
    this.ensure(data.length);
    this.data.set(data, this.position);
    this.position += data.length;
    return this;
  }
  padTo(alignment) {
    const target = alignTo(this.position, alignment);
    while (this.position < target) {
      this.u8(0);
    }
    return this;
  }
  toUint8Array() {
    return this.data.slice(0, this.position);
  }
}
