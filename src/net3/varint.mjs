export const VARINT_MAX = (1n << 62n) - 1n;
export const VARINT_MAX_NUMBER = Number.MAX_SAFE_INTEGER;
export class VarintError extends Error {
  constructor(message) {
    super(message);
    this.name = "VarintError";
    this.code = "VARINT_ERROR";
  }
}
export function toVarintBigInt(value) {
  if (typeof value === "bigint") {
    return value;
  }
  if (typeof value !== "number") {
    throw new VarintError("varint must be number or bigint");
  }
  if (!Number.isFinite(value)) {
    throw new VarintError("varint must be finite");
  }
  if (!Number.isInteger(value)) {
    throw new VarintError("varint must be integer");
  }
  return BigInt(value);
}
export function assertVarintRange(value) {
  const v = toVarintBigInt(value);
  if (v < 0n) {
    throw new VarintError("varint cannot be negative");
  }
  if (v > VARINT_MAX) {
    throw new VarintError("varint exceeds 62 bits");
  }
  return v;
}
export function varintLength(value) {
  const v = assertVarintRange(value);
  if (v < 64n) {
    return 1;
  }
  if (v < 16384n) {
    return 2;
  }
  if (v < 1073741824n) {
    return 4;
  }
  return 8;
}
export function varintPrefix(length) {
  if (length === 1) {
    return 0;
  }
  if (length === 2) {
    return 64;
  }
  if (length === 4) {
    return 128;
  }
  if (length === 8) {
    return 192;
  }
  throw new VarintError("invalid varint length");
}
export function encodeVarint(value) {
  const v = assertVarintRange(value);
  const len = varintLength(v);
  const out = new Uint8Array(len);
  let rest = v;
  for (let i = len - 1; i >= 0; i--) {
    out[i] = Number(rest & 255n);
    rest >>= 8n;
  }
  out[0] |= varintPrefix(len);
  return out;
}
export function encodeVarintInto(target, offset, value) {
  const encoded = encodeVarint(value);
  if (offset < 0) {
    throw new VarintError("offset cannot be negative");
  }
  if (offset + encoded.length > target.length) {
    throw new VarintError("target too small for varint");
  }
  target.set(encoded, offset);
  return encoded.length;
}
export function decodeVarint(bytes, offset = 0) {
  if (!(bytes instanceof Uint8Array)) {
    throw new VarintError("bytes must be Uint8Array");
  }
  if (offset < 0 || offset >= bytes.length) {
    throw new VarintError("varint offset out of bounds");
  }
  const first = bytes[offset];
  const prefix = first >> 6;
  const len = 1 << prefix;
  if (offset + len > bytes.length) {
    throw new VarintError("truncated varint");
  }
  let value = BigInt(first & 63);
  for (let i = 1; i < len; i++) {
    value = (value << 8n) | BigInt(bytes[offset + i]);
  }
  const asNumber = value <= BigInt(VARINT_MAX_NUMBER) ? Number(value) : value;
  return { value: asNumber, bigint: value, length: len, nextOffset: offset + len };
}
export function decodeVarintNumber(bytes, offset = 0) {
  const decoded = decodeVarint(bytes, offset);
  if (typeof decoded.value !== "number") {
    throw new VarintError("varint exceeds safe number range");
  }
  return decoded;
}
export function isCanonicalVarint(bytes, offset = 0) {
  const decoded = decodeVarint(bytes, offset);
  return decoded.length === varintLength(decoded.bigint);
}
export function encodeVarintList(values) {
  const parts = [];
  let total = 0;
  for (const value of values) {
    const part = encodeVarint(value);
    parts.push(part);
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
export function decodeVarintList(bytes, count, offset = 0) {
  const values = [];
  let cursor = offset;
  for (let i = 0; i < count; i++) {
    const decoded = decodeVarint(bytes, cursor);
    values.push(decoded.value);
    cursor = decoded.nextOffset;
  }
  return { values, nextOffset: cursor };
}
export function encodeLengthPrefixed(bytes) {
  if (!(bytes instanceof Uint8Array)) {
    throw new VarintError("length-prefixed value must be bytes");
  }
  const head = encodeVarint(bytes.length);
  const out = new Uint8Array(head.length + bytes.length);
  out.set(head, 0);
  out.set(bytes, head.length);
  return out;
}
export function decodeLengthPrefixed(bytes, offset = 0) {
  const head = decodeVarintNumber(bytes, offset);
  const start = head.nextOffset;
  const end = start + head.value;
  if (end > bytes.length) {
    throw new VarintError("truncated length-prefixed value");
  }
  return { value: bytes.slice(start, end), length: head.length + head.value, nextOffset: end };
}
export class VarintCursor {
  constructor(bytes, offset = 0) {
    this.bytes = bytes;
    this.offset = offset;
  }
  get remaining() {
    return this.bytes.length - this.offset;
  }
  get done() {
    return this.remaining <= 0;
  }
  read() {
    const decoded = decodeVarint(this.bytes, this.offset);
    this.offset = decoded.nextOffset;
    return decoded.value;
  }
  readNumber() {
    const decoded = decodeVarintNumber(this.bytes, this.offset);
    this.offset = decoded.nextOffset;
    return decoded.value;
  }
  readBytes(count) {
    if (count < 0 || this.offset + count > this.bytes.length) {
      throw new VarintError("truncated byte field");
    }
    const out = this.bytes.slice(this.offset, this.offset + count);
    this.offset += count;
    return out;
  }
  readLengthPrefixed() {
    const decoded = decodeLengthPrefixed(this.bytes, this.offset);
    this.offset = decoded.nextOffset;
    return decoded.value;
  }
  peek() {
    const saved = this.offset;
    const value = this.read();
    this.offset = saved;
    return value;
  }
  skip(count) {
    if (count < 0 || this.offset + count > this.bytes.length) {
      throw new VarintError("skip out of bounds");
    }
    this.offset += count;
  }
  clone() {
    return new VarintCursor(this.bytes, this.offset);
  }
}
export function compareVarint(a, b) {
  const left = assertVarintRange(a);
  const right = assertVarintRange(b);
  if (left < right) {
    return -1;
  }
  if (left > right) {
    return 1;
  }
  return 0;
}
export function varintFitsNumber(value) {
  return assertVarintRange(value) <= BigInt(VARINT_MAX_NUMBER);
}
export function nextVarintBoundary(value) {
  const v = assertVarintRange(value);
  if (v < 64n) {
    return 64n;
  }
  if (v < 16384n) {
    return 16384n;
  }
  if (v < 1073741824n) {
    return 1073741824n;
  }
  return VARINT_MAX + 1n;
}
export function encodeDeltaVarints(values) {
  const deltas = [];
  let previous = 0n;
  for (const value of values) {
    const current = assertVarintRange(value);
    if (current < previous) {
      throw new VarintError("delta sequence must be non-decreasing");
    }
    deltas.push(current - previous);
    previous = current;
  }
  return encodeVarintList(deltas);
}
export function decodeDeltaVarints(bytes, count, offset = 0) {
  const decoded = decodeVarintList(bytes, count, offset);
  const values = [];
  let running = 0n;
  for (const delta of decoded.values) {
    running += toVarintBigInt(delta);
    values.push(running <= BigInt(VARINT_MAX_NUMBER) ? Number(running) : running);
  }
  return { values, nextOffset: decoded.nextOffset };
}
