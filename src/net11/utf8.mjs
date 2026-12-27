import { invalidPayloadError, toBuffer } from "./constants.mjs";
export function isContinuationByte(byte) {
  return (byte & 0xc0) === 0x80;
}
export function leadingByteLength(byte) {
  if (byte <= 0x7f) return 1;
  if (byte >= 0xc2 && byte <= 0xdf) return 2;
  if (byte >= 0xe0 && byte <= 0xef) return 3;
  if (byte >= 0xf0 && byte <= 0xf4) return 4;
  return 0;
}
export function minCodePointForLength(length) {
  if (length === 1) return 0x00;
  if (length === 2) return 0x80;
  if (length === 3) return 0x800;
  if (length === 4) return 0x10000;
  return -1;
}
export function maxCodePointForLength(length) {
  if (length === 1) return 0x7f;
  if (length === 2) return 0x7ff;
  if (length === 3) return 0xffff;
  if (length === 4) return 0x10ffff;
  return -1;
}
export function isSurrogateCodePoint(codePoint) {
  return codePoint >= 0xd800 && codePoint <= 0xdfff;
}
export function isValidCodePoint(codePoint) {
  if (!Number.isInteger(codePoint)) return false;
  if (codePoint < 0 || codePoint > 0x10ffff) return false;
  if (isSurrogateCodePoint(codePoint)) return false;
  return true;
}
function decodeSequenceAt(buffer, offset, length) {
  let codePoint = 0;
  if (length === 1) codePoint = buffer[offset] & 0x7f;
  if (length === 2) codePoint = buffer[offset] & 0x1f;
  if (length === 3) codePoint = buffer[offset] & 0x0f;
  if (length === 4) codePoint = buffer[offset] & 0x07;
  for (let i = 1; i < length; i += 1) {
    codePoint = (codePoint << 6) | (buffer[offset + i] & 0x3f);
  }
  return codePoint;
}
function secondByteRange(first) {
  if (first === 0xe0) return [0xa0, 0xbf];
  if (first === 0xed) return [0x80, 0x9f];
  if (first === 0xf0) return [0x90, 0xbf];
  if (first === 0xf4) return [0x80, 0x8f];
  return [0x80, 0xbf];
}
export function validateUtf8(data) {
  const buffer = toBuffer(data);
  let offset = 0;
  let codePoints = 0;
  while (offset < buffer.length) {
    const first = buffer[offset];
    const length = leadingByteLength(first);
    if (length === 0) {
      return { valid: false, errorOffset: offset, reason: "invalid-leading-byte", codePoints };
    }
    if (offset + length > buffer.length) {
      return { valid: false, errorOffset: offset, reason: "truncated-sequence", codePoints, needed: length };
    }
    if (length > 1) {
      const [low, high] = secondByteRange(first);
      const second = buffer[offset + 1];
      if (second < low || second > high) {
        return { valid: false, errorOffset: offset + 1, reason: "invalid-second-byte", codePoints };
      }
      for (let i = 2; i < length; i += 1) {
        if (!isContinuationByte(buffer[offset + i])) {
          return { valid: false, errorOffset: offset + i, reason: "invalid-continuation-byte", codePoints };
        }
      }
    }
    const codePoint = decodeSequenceAt(buffer, offset, length);
    if (codePoint < minCodePointForLength(length)) {
      return { valid: false, errorOffset: offset, reason: "overlong-encoding", codePoints };
    }
    if (isSurrogateCodePoint(codePoint)) {
      return { valid: false, errorOffset: offset, reason: "surrogate-code-point", codePoints };
    }
    if (codePoint > 0x10ffff) {
      return { valid: false, errorOffset: offset, reason: "code-point-out-of-range", codePoints };
    }
    offset += length;
    codePoints += 1;
  }
  return { valid: true, errorOffset: -1, reason: null, codePoints };
}
export function isValidUtf8(data) {
  return validateUtf8(data).valid;
}
export function assertValidUtf8(data, label = "text payload") {
  const result = validateUtf8(data);
  if (!result.valid) {
    throw invalidPayloadError(`invalid UTF-8 in ${label} at byte ${result.errorOffset}: ${result.reason}`, result);
  }
  return true;
}
export function decodeUtf8Strict(data) {
  const buffer = toBuffer(data);
  assertValidUtf8(buffer);
  return buffer.toString("utf8");
}
export function encodeUtf8(text) {
  if (typeof text !== "string") throw new TypeError("encodeUtf8 expects a string");
  for (let i = 0; i < text.length; i += 1) {
    const unit = text.charCodeAt(i);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) {
        throw invalidPayloadError(`lone high surrogate at index ${i}`);
      }
      i += 1;
    } else if (unit >= 0xdc00 && unit <= 0xdfff) {
      throw invalidPayloadError(`lone low surrogate at index ${i}`);
    }
  }
  return Buffer.from(text, "utf8");
}
export function countCodePoints(data) {
  if (typeof data === "string") return [...data].length;
  const result = validateUtf8(data);
  if (!result.valid) {
    throw invalidPayloadError(`invalid UTF-8 at byte ${result.errorOffset}: ${result.reason}`, result);
  }
  return result.codePoints;
}
export function utf8ByteLength(text) {
  return encodeUtf8(text).length;
}
export function truncateUtf8(data, maxBytes) {
  const buffer = toBuffer(data);
  if (maxBytes <= 0) return Buffer.alloc(0);
  if (buffer.length <= maxBytes) return Buffer.from(buffer);
  let end = maxBytes;
  while (end > 0 && isContinuationByte(buffer[end])) end -= 1;
  const candidate = buffer.subarray(0, end);
  if (isValidUtf8(candidate)) return Buffer.from(candidate);
  let shorter = end - 1;
  while (shorter > 0) {
    const slice = buffer.subarray(0, shorter);
    if (isValidUtf8(slice)) return Buffer.from(slice);
    shorter -= 1;
  }
  return Buffer.alloc(0);
}
export function truncateTextToBytes(text, maxBytes) {
  return truncateUtf8(encodeUtf8(text), maxBytes).toString("utf8");
}
export function splitUtf8Safe(data, chunkSize) {
  const buffer = toBuffer(data);
  assertValidUtf8(buffer);
  if (!Number.isInteger(chunkSize) || chunkSize <= 0) throw new RangeError("chunkSize must be positive");
  const chunks = [];
  let offset = 0;
  while (offset < buffer.length) {
    const remaining = buffer.length - offset;
    if (remaining <= chunkSize) {
      chunks.push(Buffer.from(buffer.subarray(offset)));
      break;
    }
    let end = offset + chunkSize;
    while (end > offset && isContinuationByte(buffer[end])) end -= 1;
    if (end === offset) end = offset + leadingByteLength(buffer[offset]);
    chunks.push(Buffer.from(buffer.subarray(offset, end)));
    offset = end;
  }
  if (chunks.length === 0) chunks.push(Buffer.alloc(0));
  return chunks;
}
export class Utf8Validator {
  constructor() {
    this.reset();
  }
  reset() {
    this.pending = Buffer.alloc(0);
    this.totalBytes = 0;
    this.codePoints = 0;
    this.failed = null;
    return this;
  }
  get pendingBytes() {
    return this.pending.length;
  }
  get isComplete() {
    return this.pending.length === 0 && this.failed === null;
  }
  push(data) {
    if (this.failed) throw this.failed;
    const incoming = toBuffer(data);
    this.totalBytes += incoming.length;
    const combined = this.pending.length === 0 ? incoming : Buffer.concat([this.pending, incoming]);
    let offset = 0;
    while (offset < combined.length) {
      const first = combined[offset];
      const length = leadingByteLength(first);
      if (length === 0) {
        this.failed = invalidPayloadError(`invalid UTF-8 leading byte 0x${first.toString(16)}`);
        throw this.failed;
      }
      if (offset + length > combined.length) break;
      const slice = combined.subarray(offset, offset + length);
      const result = validateUtf8(slice);
      if (!result.valid) {
        this.failed = invalidPayloadError(`invalid UTF-8 sequence: ${result.reason}`, result);
        throw this.failed;
      }
      offset += length;
      this.codePoints += 1;
    }
    this.pending = Buffer.from(combined.subarray(offset));
    return this;
  }
  finish() {
    if (this.failed) throw this.failed;
    if (this.pending.length > 0) {
      this.failed = invalidPayloadError("truncated UTF-8 sequence at end of message");
      throw this.failed;
    }
    return { totalBytes: this.totalBytes, codePoints: this.codePoints };
  }
  snapshot() {
    return {
      totalBytes: this.totalBytes,
      codePoints: this.codePoints,
      pendingBytes: this.pending.length,
      failed: this.failed ? this.failed.message : null,
    };
  }
}
export class Utf8StreamDecoder {
  constructor() {
    this.validator = new Utf8Validator();
    this.parts = [];
  }
  push(data) {
    const buffer = toBuffer(data);
    this.validator.push(buffer);
    const safeLength = buffer.length - this.validator.pendingBytes;
    let text = "";
    if (safeLength > 0 && this.parts.length === 0) {
      text = buffer.subarray(0, safeLength).toString("utf8");
    }
    this.parts.push(Buffer.from(buffer));
    return text;
  }
  finish() {
    this.validator.finish();
    const whole = Buffer.concat(this.parts);
    const text = whole.toString("utf8");
    this.parts = [];
    this.validator.reset();
    return text;
  }
  reset() {
    this.parts = [];
    this.validator.reset();
    return this;
  }
}
export function findFirstInvalidUtf8(data) {
  const result = validateUtf8(data);
  return result.valid ? -1 : result.errorOffset;
}
export function sanitizeUtf8(data, replacement = "\uFFFD") {
  const buffer = toBuffer(data);
  const replacementBytes = encodeUtf8(replacement);
  const out = [];
  let offset = 0;
  let replacements = 0;
  while (offset < buffer.length) {
    const length = leadingByteLength(buffer[offset]);
    if (length === 0 || offset + length > buffer.length) {
      out.push(replacementBytes);
      replacements += 1;
      offset += 1;
      continue;
    }
    const slice = buffer.subarray(offset, offset + length);
    if (!isValidUtf8(slice)) {
      out.push(replacementBytes);
      replacements += 1;
      offset += 1;
      continue;
    }
    out.push(Buffer.from(slice));
    offset += length;
  }
  return { buffer: Buffer.concat(out), text: Buffer.concat(out).toString("utf8"), replacements };
}
export function containsNullByte(data) {
  return toBuffer(data).includes(0);
}
export function containsControlCharacters(text, allowTabNewline = true) {
  for (const char of text) {
    const code = char.codePointAt(0);
    if (allowTabNewline && (code === 9 || code === 10 || code === 13)) continue;
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}
export function stripControlCharacters(text, allowTabNewline = true) {
  let out = "";
  for (const char of text) {
    const code = char.codePointAt(0);
    if (allowTabNewline && (code === 9 || code === 10 || code === 13)) {
      out += char;
      continue;
    }
    if (code < 0x20 || code === 0x7f) continue;
    out += char;
  }
  return out;
}
export function codePointAtByteOffset(data, byteOffset) {
  const buffer = toBuffer(data);
  assertValidUtf8(buffer);
  if (byteOffset < 0 || byteOffset >= buffer.length) return null;
  const length = leadingByteLength(buffer[byteOffset]);
  if (length === 0) return null;
  return decodeSequenceAt(buffer, byteOffset, length);
}
export function byteOffsetOfCodePointIndex(text, index) {
  let current = 0;
  let bytes = 0;
  for (const char of text) {
    if (current === index) return bytes;
    bytes += Buffer.byteLength(char, "utf8");
    current += 1;
  }
  if (current === index) return bytes;
  return -1;
}
export function describeUtf8Error(data) {
  const result = validateUtf8(data);
  if (result.valid) return "valid UTF-8";
  return `invalid UTF-8 at byte ${result.errorOffset}: ${result.reason}`;
}
export const UTF8_TEST_VECTORS = Object.freeze([
  { text: "", bytes: [] },
  { text: "a", bytes: [0x61] },
  { text: "é", bytes: [0xc3, 0xa9] },
  { text: "€", bytes: [0xe2, 0x82, 0xac] },
  { text: "☁", bytes: [0xe2, 0x98, 0x81] },
  { text: "𝄞", bytes: [0xf0, 0x9d, 0x84, 0x9e] },
  { text: "sata andagi", bytes: [...Buffer.from("sata andagi", "utf8")] },
]);
export function runUtf8SelfCheck() {
  const failures = [];
  for (const vector of UTF8_TEST_VECTORS) {
    const encoded = encodeUtf8(vector.text);
    if (!encoded.equals(Buffer.from(vector.bytes))) failures.push(`encode ${vector.text}`);
    if (decodeUtf8Strict(vector.bytes) !== vector.text) failures.push(`decode ${vector.text}`);
  }
  const invalid = [[0xc0, 0x80], [0xed, 0xa0, 0x80], [0xf4, 0x90, 0x80, 0x80], [0x80], [0xe2, 0x82]];
  for (const bytes of invalid) {
    if (isValidUtf8(bytes)) failures.push(`accepted invalid ${bytes.join(",")}`);
  }
  return { ok: failures.length === 0, failures };
}
