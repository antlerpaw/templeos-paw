// Protocol Buffers wire format primitives.
// Implements the binary encoding from the protobuf encoding guide:
// varint, zigzag, fixed-width, length-delimited and tag framing.

export const WIRE_VARINT = 0;
export const WIRE_FIXED64 = 1;
export const WIRE_LENGTH = 2;
export const WIRE_START_GROUP = 3;
export const WIRE_END_GROUP = 4;
export const WIRE_FIXED32 = 5;

export const MAX_FIELD_NUMBER = 536870911;
export const RESERVED_FIELD_START = 19000;
export const RESERVED_FIELD_END = 19999;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: true });
const lenientDecoder = new TextDecoder('utf-8', { fatal: false });

export class WireError extends Error {
  constructor(message, offset = -1) {
    super(message);
    this.name = 'WireError';
    this.offset = offset;
  }
}

export function isValidFieldNumber(number) {
  if (!Number.isInteger(number)) {
    return false;
  }
  if (number < 1 || number > MAX_FIELD_NUMBER) {
    return false;
  }
  if (number >= RESERVED_FIELD_START && number <= RESERVED_FIELD_END) {
    return false;
  }
  return true;
}

export function assertFieldNumber(number) {
  if (!isValidFieldNumber(number)) {
    throw new WireError(`invalid protobuf field number: ${number}`);
  }
  return number;
}

export function toUint8Array(value) {
  if (value instanceof Uint8Array) {
    return value;
  }
  if (value instanceof ArrayBuffer) {
    return new Uint8Array(value);
  }
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  if (Array.isArray(value)) {
    return Uint8Array.from(value);
  }
  throw new TypeError('expected Uint8Array, ArrayBuffer, view or byte array');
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
  const left = toUint8Array(a);
  const right = toUint8Array(b);
  if (left.length !== right.length) {
    return false;
  }
  for (let i = 0; i < left.length; i += 1) {
    if (left[i] !== right[i]) {
      return false;
    }
  }
  return true;
}

export function bytesToHex(bytes) {
  let out = '';
  for (const byte of toUint8Array(bytes)) {
    out += byte.toString(16).padStart(2, '0');
  }
  return out;
}

export function hexToBytes(hex) {
  const clean = String(hex).replace(/\s+/g, '').toLowerCase();
  if (clean.length % 2 !== 0) {
    throw new WireError('hex string must have an even length');
  }
  if (!/^[0-9a-f]*$/.test(clean)) {
    throw new WireError('hex string contains non-hex characters');
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

const BASE64_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function bytesToBase64(bytes, urlSafe = false) {
  const input = toUint8Array(bytes);
  let out = '';
  for (let i = 0; i < input.length; i += 3) {
    const a = input[i];
    const hasB = i + 1 < input.length;
    const hasC = i + 2 < input.length;
    const b = hasB ? input[i + 1] : 0;
    const c = hasC ? input[i + 2] : 0;
    out += BASE64_ALPHABET[a >> 2];
    out += BASE64_ALPHABET[((a & 0x03) << 4) | (b >> 4)];
    out += hasB ? BASE64_ALPHABET[((b & 0x0f) << 2) | (c >> 6)] : '=';
    out += hasC ? BASE64_ALPHABET[c & 0x3f] : '=';
  }
  if (urlSafe) {
    out = out.replace(/\+/g, '-').replace(/\//g, '_');
  }
  return out;
}

export function base64ToBytes(text) {
  const clean = String(text).replace(/\s+/g, '')
    .replace(/-/g, '+').replace(/_/g, '/');
  const padded = clean.padEnd(Math.ceil(clean.length / 4) * 4, '=');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(padded)) {
    throw new WireError('invalid base64 input');
  }
  const lookup = new Map();
  for (let i = 0; i < BASE64_ALPHABET.length; i += 1) {
    lookup.set(BASE64_ALPHABET[i], i);
  }
  const out = [];
  for (let i = 0; i < padded.length; i += 4) {
    const chunk = padded.slice(i, i + 4);
    const values = [...chunk].map((ch) => (ch === '=' ? 0 : lookup.get(ch)));
    out.push((values[0] << 2) | (values[1] >> 4));
    if (chunk[2] !== '=') {
      out.push(((values[1] & 0x0f) << 4) | (values[2] >> 2));
    }
    if (chunk[3] !== '=') {
      out.push(((values[2] & 0x03) << 6) | values[3]);
    }
  }
  return Uint8Array.from(out);
}

export function encodeUtf8(text) {
  return textEncoder.encode(String(text));
}

export function decodeUtf8(bytes, strict = true) {
  const input = toUint8Array(bytes);
  try {
    return strict ? textDecoder.decode(input) : lenientDecoder.decode(input);
  } catch {
    throw new WireError('invalid UTF-8 in string field');
  }
}

export function varintSize(value) {
  let remaining = BigInt.asUintN(64, BigInt(value));
  let size = 1;
  while (remaining >= 0x80n) {
    remaining >>= 7n;
    size += 1;
  }
  return size;
}

export function encodeVarint(value) {
  let remaining = BigInt.asUintN(64, BigInt(value));
  const out = [];
  do {
    let byte = Number(remaining & 0x7fn);
    remaining >>= 7n;
    if (remaining !== 0n) {
      byte |= 0x80;
    }
    out.push(byte);
  } while (remaining !== 0n);
  return Uint8Array.from(out);
}

export function decodeVarint(bytes, offset = 0) {
  const input = toUint8Array(bytes);
  let result = 0n;
  let shift = 0n;
  let pos = offset;
  while (pos < input.length) {
    const byte = input[pos];
    pos += 1;
    if (shift === 63n && (byte & 0x7e) !== 0) {
      throw new WireError('varint overflows 64 bits', offset);
    }
    result |= BigInt(byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) {
      return { value: BigInt.asUintN(64, result), bytesRead: pos - offset };
    }
    shift += 7n;
    if (shift >= 70n) {
      throw new WireError('varint is longer than 10 bytes', offset);
    }
  }
  throw new WireError('truncated varint', offset);
}

export function zigzagEncode32(value) {
  const n = Number(value) | 0;
  return ((n << 1) ^ (n >> 31)) >>> 0;
}

export function zigzagDecode32(value) {
  const n = Number(value) >>> 0;
  return ((n >>> 1) ^ -(n & 1)) | 0;
}

export function zigzagEncode64(value) {
  const n = BigInt.asIntN(64, BigInt(value));
  return BigInt.asUintN(64, (n << 1n) ^ (n >> 63n));
}

export function zigzagDecode64(value) {
  const n = BigInt.asUintN(64, BigInt(value));
  return BigInt.asIntN(64, (n >> 1n) ^ -(n & 1n));
}

export function encodeTag(fieldNumber, wireType) {
  assertFieldNumber(fieldNumber);
  if (!Number.isInteger(wireType) || wireType < 0 || wireType > 5) {
    throw new WireError(`invalid wire type: ${wireType}`);
  }
  return encodeVarint(BigInt(fieldNumber) * 8n + BigInt(wireType));
}

export function decodeTag(bytes, offset = 0) {
  const { value, bytesRead } = decodeVarint(bytes, offset);
  const wireType = Number(value & 7n);
  const fieldNumber = Number(value >> 3n);
  if (fieldNumber === 0) {
    throw new WireError('tag with field number zero', offset);
  }
  if (wireType === 6 || wireType === 7) {
    throw new WireError(`invalid wire type ${wireType}`, offset);
  }
  return { fieldNumber, wireType, bytesRead };
}

export class ByteWriter {
  constructor(capacity = 128) {
    this.buffer = new Uint8Array(Math.max(16, capacity));
    this.length = 0;
    this.forks = [];
  }

  ensure(extra) {
    const needed = this.length + extra;
    if (needed <= this.buffer.length) {
      return;
    }
    let capacity = this.buffer.length * 2;
    while (capacity < needed) {
      capacity *= 2;
    }
    const grown = new Uint8Array(capacity);
    grown.set(this.buffer.subarray(0, this.length));
    this.buffer = grown;
  }

  byte(value) {
    this.ensure(1);
    this.buffer[this.length] = value & 0xff;
    this.length += 1;
    return this;
  }

  raw(bytes) {
    const input = toUint8Array(bytes);
    this.ensure(input.length);
    this.buffer.set(input, this.length);
    this.length += input.length;
    return this;
  }

  varint(value) {
    let remaining = BigInt.asUintN(64, BigInt(value));
    do {
      let byte = Number(remaining & 0x7fn);
      remaining >>= 7n;
      if (remaining !== 0n) {
        byte |= 0x80;
      }
      this.byte(byte);
    } while (remaining !== 0n);
    return this;
  }

  tag(fieldNumber, wireType) {
    assertFieldNumber(fieldNumber);
    return this.varint(BigInt(fieldNumber) * 8n + BigInt(wireType));
  }

  int32(value) {
    return this.varint(BigInt.asUintN(64, BigInt(Number(value) | 0)));
  }

  int64(value) {
    return this.varint(BigInt.asUintN(64, BigInt(value)));
  }

  uint32(value) {
    return this.varint(BigInt(Number(value) >>> 0));
  }

  uint64(value) {
    return this.varint(BigInt.asUintN(64, BigInt(value)));
  }

  sint32(value) {
    return this.varint(BigInt(zigzagEncode32(value)));
  }

  sint64(value) {
    return this.varint(zigzagEncode64(value));
  }

  bool(value) {
    return this.varint(value ? 1n : 0n);
  }

  enumValue(value) {
    return this.int32(value);
  }

  fixed32(value) {
    const view = new DataView(new ArrayBuffer(4));
    view.setUint32(0, Number(value) >>> 0, true);
    return this.raw(new Uint8Array(view.buffer));
  }

  sfixed32(value) {
    const view = new DataView(new ArrayBuffer(4));
    view.setInt32(0, Number(value) | 0, true);
    return this.raw(new Uint8Array(view.buffer));
  }

  fixed64(value) {
    const view = new DataView(new ArrayBuffer(8));
    view.setBigUint64(0, BigInt.asUintN(64, BigInt(value)), true);
    return this.raw(new Uint8Array(view.buffer));
  }

  sfixed64(value) {
    const view = new DataView(new ArrayBuffer(8));
    view.setBigInt64(0, BigInt.asIntN(64, BigInt(value)), true);
    return this.raw(new Uint8Array(view.buffer));
  }

  float(value) {
    const view = new DataView(new ArrayBuffer(4));
    view.setFloat32(0, Number(value), true);
    return this.raw(new Uint8Array(view.buffer));
  }

  double(value) {
    const view = new DataView(new ArrayBuffer(8));
    view.setFloat64(0, Number(value), true);
    return this.raw(new Uint8Array(view.buffer));
  }

  bytesField(fieldNumber, bytes) {
    const input = toUint8Array(bytes);
    this.tag(fieldNumber, WIRE_LENGTH);
    this.varint(BigInt(input.length));
    return this.raw(input);
  }

  stringField(fieldNumber, text) {
    return this.bytesField(fieldNumber, encodeUtf8(text));
  }

  varintField(fieldNumber, value) {
    this.tag(fieldNumber, WIRE_VARINT);
    return this.varint(value);
  }

  fork() {
    this.forks.push(this.length);
    return this;
  }

  join(fieldNumber) {
    if (this.forks.length === 0) {
      throw new WireError('join() without a matching fork()');
    }
    const start = this.forks.pop();
    const payload = this.buffer.slice(start, this.length);
    this.length = start;
    return this.bytesField(fieldNumber, payload);
  }

  packed(fieldNumber, writeElements) {
    this.fork();
    writeElements(this);
    return this.join(fieldNumber);
  }

  unknownField(field) {
    this.tag(field.number, field.wireType);
    if (field.wireType === WIRE_VARINT) {
      return this.varint(field.value);
    }
    if (field.wireType === WIRE_LENGTH) {
      this.varint(BigInt(field.bytes.length));
      return this.raw(field.bytes);
    }
    return this.raw(field.bytes);
  }

  finish() {
    return this.buffer.slice(0, this.length);
  }

  reset() {
    this.length = 0;
    this.forks.length = 0;
    return this;
  }
}

export class ByteReader {
  constructor(bytes, offset = 0, end = undefined) {
    this.data = toUint8Array(bytes);
    this.pos = offset;
    this.end = end === undefined ? this.data.length : end;
    if (this.pos < 0 || this.end > this.data.length || this.pos > this.end) {
      throw new WireError('reader bounds out of range');
    }
  }

  get remaining() {
    return this.end - this.pos;
  }

  eof() {
    return this.pos >= this.end;
  }

  varint() {
    const slice = this.data.subarray(this.pos, this.end);
    const { value, bytesRead } = decodeVarint(slice, 0);
    this.pos += bytesRead;
    return value;
  }

  tag() {
    const slice = this.data.subarray(this.pos, this.end);
    const decoded = decodeTag(slice, 0);
    this.pos += decoded.bytesRead;
    return decoded;
  }

  int32() {
    return Number(BigInt.asIntN(32, this.varint()));
  }

  int64() {
    return BigInt.asIntN(64, this.varint());
  }

  uint32() {
    return Number(BigInt.asUintN(32, this.varint()));
  }

  uint64() {
    return BigInt.asUintN(64, this.varint());
  }

  sint32() {
    return zigzagDecode32(Number(BigInt.asUintN(32, this.varint())));
  }

  sint64() {
    return zigzagDecode64(this.varint());
  }

  bool() {
    return this.varint() !== 0n;
  }

  enumValue() {
    return this.int32();
  }

  require(count, what) {
    if (this.remaining < count) {
      throw new WireError(`truncated ${what}`, this.pos);
    }
  }

  fixed32() {
    this.require(4, 'fixed32');
    const view = new DataView(
      this.data.buffer,
      this.data.byteOffset + this.pos,
      4,
    );
    this.pos += 4;
    return view.getUint32(0, true);
  }

  sfixed32() {
    this.require(4, 'sfixed32');
    const view = new DataView(
      this.data.buffer,
      this.data.byteOffset + this.pos,
      4,
    );
    this.pos += 4;
    return view.getInt32(0, true);
  }

  fixed64() {
    this.require(8, 'fixed64');
    const view = new DataView(
      this.data.buffer,
      this.data.byteOffset + this.pos,
      8,
    );
    this.pos += 8;
    return view.getBigUint64(0, true);
  }

  sfixed64() {
    this.require(8, 'sfixed64');
    const view = new DataView(
      this.data.buffer,
      this.data.byteOffset + this.pos,
      8,
    );
    this.pos += 8;
    return view.getBigInt64(0, true);
  }

  float() {
    this.require(4, 'float');
    const view = new DataView(
      this.data.buffer,
      this.data.byteOffset + this.pos,
      4,
    );
    this.pos += 4;
    return view.getFloat32(0, true);
  }

  double() {
    this.require(8, 'double');
    const view = new DataView(
      this.data.buffer,
      this.data.byteOffset + this.pos,
      8,
    );
    this.pos += 8;
    return view.getFloat64(0, true);
  }

  length() {
    const value = this.varint();
    if (value > BigInt(this.remaining)) {
      throw new WireError('length-delimited field overruns input', this.pos);
    }
    return Number(value);
  }

  bytes() {
    const count = this.length();
    const out = this.data.slice(this.pos, this.pos + count);
    this.pos += count;
    return out;
  }

  string(strict = true) {
    return decodeUtf8(this.bytes(), strict);
  }

  subReader() {
    const count = this.length();
    const sub = new ByteReader(this.data, this.pos, this.pos + count);
    this.pos += count;
    return sub;
  }

  skip(wireType) {
    if (wireType === WIRE_VARINT) {
      this.varint();
      return;
    }
    if (wireType === WIRE_FIXED64) {
      this.require(8, 'fixed64');
      this.pos += 8;
      return;
    }
    if (wireType === WIRE_LENGTH) {
      const count = this.length();
      this.pos += count;
      return;
    }
    if (wireType === WIRE_FIXED32) {
      this.require(4, 'fixed32');
      this.pos += 4;
      return;
    }
    if (wireType === WIRE_START_GROUP) {
      this.skipGroup();
      return;
    }
    if (wireType === WIRE_END_GROUP) {
      throw new WireError('unexpected end-group tag', this.pos);
    }
    throw new WireError(`cannot skip wire type ${wireType}`, this.pos);
  }

  skipGroup() {
    let depth = 1;
    while (!this.eof() && depth > 0) {
      const { wireType } = this.tag();
      if (wireType === WIRE_START_GROUP) {
        depth += 1;
      } else if (wireType === WIRE_END_GROUP) {
        depth -= 1;
      } else {
        this.skip(wireType);
      }
    }
    if (depth !== 0) {
      throw new WireError('unterminated group', this.pos);
    }
  }

  readUnknown(fieldNumber, wireType) {
    if (wireType === WIRE_VARINT) {
      return { number: fieldNumber, wireType, value: this.varint() };
    }
    if (wireType === WIRE_LENGTH) {
      return { number: fieldNumber, wireType, bytes: this.bytes() };
    }
    if (wireType === WIRE_FIXED64) {
      this.require(8, 'fixed64');
      const raw = this.data.slice(this.pos, this.pos + 8);
      this.pos += 8;
      return { number: fieldNumber, wireType, bytes: raw };
    }
    if (wireType === WIRE_FIXED32) {
      this.require(4, 'fixed32');
      const raw = this.data.slice(this.pos, this.pos + 4);
      this.pos += 4;
      return { number: fieldNumber, wireType, bytes: raw };
    }
    if (wireType === WIRE_START_GROUP) {
      const start = this.pos;
      this.skipGroup();
      const raw = this.data.slice(start, this.pos);
      return { number: fieldNumber, wireType, bytes: raw, group: true };
    }
    throw new WireError(`cannot capture wire type ${wireType}`, this.pos);
  }

  clone() {
    return new ByteReader(this.data, this.pos, this.end);
  }
}

export function parseUnknownFields(bytes) {
  const reader = new ByteReader(bytes);
  const fields = [];
  while (!reader.eof()) {
    const { fieldNumber, wireType } = reader.tag();
    fields.push(reader.readUnknown(fieldNumber, wireType));
  }
  return fields;
}

export function serializeUnknownFields(fields) {
  const writer = new ByteWriter();
  for (const field of fields ?? []) {
    writer.unknownField(field);
  }
  return writer.finish();
}

export function mergeUnknownFields(a, b) {
  return [...(a ?? []), ...(b ?? [])];
}

export function discardUnknownFields(message) {
  if (message && typeof message === 'object') {
    delete message.$unknown;
  }
  return message;
}

export function wireTypeForType(type) {
  switch (type) {
    case 'double':
    case 'fixed64':
    case 'sfixed64':
      return WIRE_FIXED64;
    case 'float':
    case 'fixed32':
    case 'sfixed32':
      return WIRE_FIXED32;
    case 'string':
    case 'bytes':
    case 'message':
    case 'group':
      return WIRE_LENGTH;
    default:
      return WIRE_VARINT;
  }
}

export function isPackableType(type) {
  return type !== 'string' && type !== 'bytes' && type !== 'message'
    && type !== 'group';
}

export function isValidUtf8(bytes) {
  try {
    textDecoder.decode(toUint8Array(bytes));
    return true;
  } catch {
    return false;
  }
}

export function compareBytes(a, b) {
  const left = toUint8Array(a);
  const right = toUint8Array(b);
  const shared = Math.min(left.length, right.length);
  for (let i = 0; i < shared; i += 1) {
    if (left[i] !== right[i]) {
      return left[i] < right[i] ? -1 : 1;
    }
  }
  if (left.length === right.length) {
    return 0;
  }
  return left.length < right.length ? -1 : 1;
}

export function readPackedVarints(bytes) {
  const reader = new ByteReader(bytes);
  const values = [];
  while (!reader.eof()) {
    values.push(reader.varint());
  }
  return values;
}

export function writePackedVarints(values) {
  const writer = new ByteWriter();
  for (const value of values) {
    writer.varint(value);
  }
  return writer.finish();
}
