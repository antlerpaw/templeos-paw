import { CorruptionError, ValidationError } from "./errors.mjs";
import { crc32, stableStringify } from "./util.mjs";
const encoder = new TextEncoder();
const decoder = new TextDecoder();
export function encodeUtf8(text) {
  return encoder.encode(String(text));
}
export function decodeUtf8(bytes) {
  return decoder.decode(bytes);
}
export function encodeVarint(value) {
  if (!Number.isInteger(value) || value < 0) throw new ValidationError("varint requires non-negative integer");
  const bytes = [];
  let remaining = value;
  do {
    let byte = remaining % 128;
    remaining = Math.floor(remaining / 128);
    if (remaining > 0) byte += 128;
    bytes.push(byte);
  } while (remaining > 0);
  return Uint8Array.from(bytes);
}
export function decodeVarint(bytes, offset = 0) {
  let result = 0;
  let multiplier = 1;
  let index = offset;
  for (;;) {
    if (index >= bytes.length) throw new CorruptionError("truncated varint", { offset });
    const byte = bytes[index];
    index += 1;
    result += (byte & 127) * multiplier;
    if ((byte & 128) === 0) break;
    multiplier *= 128;
    if (multiplier > 2 ** 56) throw new CorruptionError("varint too large", { offset });
  }
  return { value: result, bytesRead: index - offset, nextOffset: index };
}
export function encodeZigzag(value) {
  if (!Number.isInteger(value)) throw new ValidationError("zigzag requires integer");
  return encodeVarint(value >= 0 ? value * 2 : -value * 2 - 1);
}
export function decodeZigzag(bytes, offset = 0) {
  const decoded = decodeVarint(bytes, offset);
  const value = decoded.value % 2 === 0 ? decoded.value / 2 : -(decoded.value + 1) / 2;
  return { value, bytesRead: decoded.bytesRead, nextOffset: decoded.nextOffset };
}
export function encodeInt32BE(value) {
  const buffer = new ArrayBuffer(4);
  new DataView(buffer).setInt32(0, value, false);
  return new Uint8Array(buffer);
}
export function decodeInt32BE(bytes, offset = 0) {
  if (offset + 4 > bytes.length) throw new CorruptionError("truncated int32");
  const view = new DataView(bytes.buffer, bytes.byteOffset + offset, 4);
  return view.getInt32(0, false);
}
export function encodeInt64BE(value) {
  const buffer = new ArrayBuffer(8);
  new DataView(buffer).setBigInt64(0, BigInt(value), false);
  return new Uint8Array(buffer);
}
export function decodeInt64BE(bytes, offset = 0) {
  if (offset + 8 > bytes.length) throw new CorruptionError("truncated int64");
  const view = new DataView(bytes.buffer, bytes.byteOffset + offset, 8);
  return Number(view.getBigInt64(0, false));
}
export function encodeFloat64BE(value) {
  const buffer = new ArrayBuffer(8);
  new DataView(buffer).setFloat64(0, value, false);
  return new Uint8Array(buffer);
}
export function decodeFloat64BE(bytes, offset = 0) {
  if (offset + 8 > bytes.length) throw new CorruptionError("truncated float64");
  const view = new DataView(bytes.buffer, bytes.byteOffset + offset, 8);
  return view.getFloat64(0, false);
}
export function concatBytes(parts) {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
export function bytesToBase64(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out += B64[a >> 2];
    out += B64[((a & 3) << 4) | (b >> 4)];
    out += i + 1 < bytes.length ? B64[((b & 15) << 2) | (c >> 6)] : "=";
    out += i + 2 < bytes.length ? B64[c & 63] : "=";
  }
  return out;
}
export function base64ToBytes(text) {
  const clean = String(text).replace(/\s/g, "");
  const lookup = new Map([...B64].map((ch, index) => [ch, index]));
  const bytes = [];
  for (let i = 0; i < clean.length; i += 4) {
    const chunk = clean.slice(i, i + 4);
    const values = [...chunk].map((ch) => (ch === "=" ? 0 : lookup.get(ch)));
    if (values.some((v) => v === undefined)) throw new CorruptionError("invalid base64 input");
    bytes.push((values[0] << 2) | (values[1] >> 4));
    if (chunk[2] !== "=") bytes.push(((values[1] & 15) << 4) | (values[2] >> 2));
    if (chunk[3] !== "=") bytes.push(((values[2] & 3) << 6) | values[3]);
  }
  return Uint8Array.from(bytes);
}
export function stringToBase64(text) {
  return bytesToBase64(encodeUtf8(text));
}
export function base64ToString(text) {
  return decodeUtf8(base64ToBytes(text));
}
export function bytesToHex(bytes) {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
export function hexToBytes(hex) {
  const clean = String(hex).trim().toLowerCase();
  if (clean.length % 2 !== 0 || /[^0-9a-f]/.test(clean)) throw new CorruptionError("invalid hex input");
  const bytes = new Uint8Array(clean.length / 2);
  for (let i = 0; i < bytes.length; i += 1) bytes[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}
export function encodeLengthPrefixed(bytes) {
  return concatBytes([encodeVarint(bytes.length), bytes]);
}
export function decodeLengthPrefixed(bytes, offset = 0) {
  const length = decodeVarint(bytes, offset);
  const start = length.nextOffset;
  const end = start + length.value;
  if (end > bytes.length) throw new CorruptionError("truncated length-prefixed value");
  return { value: bytes.slice(start, end), nextOffset: end };
}
export function encodeNullableString(value) {
  if (value === null || value === undefined) return encodeZigzag(-1);
  const bytes = encodeUtf8(value);
  return concatBytes([encodeZigzag(bytes.length), bytes]);
}
export function decodeNullableString(bytes, offset = 0) {
  const length = decodeZigzag(bytes, offset);
  if (length.value === -1) return { value: null, nextOffset: length.nextOffset };
  const start = length.nextOffset;
  const end = start + length.value;
  if (end > bytes.length) throw new CorruptionError("truncated nullable string");
  return { value: decodeUtf8(bytes.slice(start, end)), nextOffset: end };
}
export function encodeJsonValue(value) {
  return encodeUtf8(stableStringify(value));
}
export function decodeJsonValue(bytes) {
  const text = typeof bytes === "string" ? bytes : decodeUtf8(bytes);
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new CorruptionError(`invalid JSON payload: ${error.message}`);
  }
}
export function encodeRecordEnvelope(record) {
  const payload = {
    topic: record.topic,
    partition: record.partition,
    offset: record.offset,
    key: record.key ?? null,
    value: record.value ?? null,
    headers: record.headers ?? {},
    timestamp: record.timestamp,
    producerId: record.producerId ?? null,
    sequence: record.sequence ?? null,
    priority: record.priority ?? 0,
  };
  const body = encodeJsonValue(payload);
  const checksum = crc32(body);
  return concatBytes([encodeInt32BE(checksum | 0), encodeLengthPrefixed(body)]);
}
export function decodeRecordEnvelope(bytes) {
  if (bytes.length < 5) throw new CorruptionError("record envelope too short");
  const checksum = decodeInt32BE(bytes, 0) >>> 0;
  const framed = decodeLengthPrefixed(bytes, 4);
  const actual = crc32(framed.value);
  if (actual !== checksum) throw new CorruptionError("record envelope checksum mismatch", { expected: checksum, actual });
  return decodeJsonValue(framed.value);
}
export function encodeBatch(records) {
  const parts = [encodeVarint(records.length)];
  for (const record of records) parts.push(encodeLengthPrefixed(encodeRecordEnvelope(record)));
  return concatBytes(parts);
}
export function decodeBatch(bytes) {
  const count = decodeVarint(bytes, 0);
  let offset = count.nextOffset;
  const records = [];
  for (let i = 0; i < count.value; i += 1) {
    const framed = decodeLengthPrefixed(bytes, offset);
    records.push(decodeRecordEnvelope(framed.value));
    offset = framed.nextOffset;
  }
  return records;
}
export function frameWithCrc(payloadBytes) {
  const checksum = crc32(payloadBytes);
  return concatBytes([encodeInt32BE(checksum | 0), encodeLengthPrefixed(payloadBytes)]);
}
export function unframeWithCrc(bytes) {
  if (bytes.length < 5) throw new CorruptionError("framed payload too short");
  const checksum = decodeInt32BE(bytes, 0) >>> 0;
  const framed = decodeLengthPrefixed(bytes, 4);
  if (crc32(framed.value) !== checksum) throw new CorruptionError("framed payload checksum mismatch");
  return framed.value;
}
export const VALUE_CODECS = Object.freeze({
  string: {
    encode: (value) => encodeUtf8(value ?? ""),
    decode: (bytes) => decodeUtf8(bytes),
  },
  json: {
    encode: (value) => encodeJsonValue(value),
    decode: (bytes) => decodeJsonValue(bytes),
  },
  int32: {
    encode: (value) => encodeInt32BE(value),
    decode: (bytes) => decodeInt32BE(bytes),
  },
  int64: {
    encode: (value) => encodeInt64BE(value),
    decode: (bytes) => decodeInt64BE(bytes),
  },
  float64: {
    encode: (value) => encodeFloat64BE(value),
    decode: (bytes) => decodeFloat64BE(bytes),
  },
  boolean: {
    encode: (value) => Uint8Array.from([value ? 1 : 0]),
    decode: (bytes) => bytes[0] === 1,
  },
  bytes: {
    encode: (value) => (value instanceof Uint8Array ? value : Uint8Array.from(value ?? [])),
    decode: (bytes) => bytes,
  },
});
export function getValueCodec(name) {
  const codec = VALUE_CODECS[name];
  if (!codec) throw new ValidationError(`unknown value codec: ${name}`);
  return codec;
}
export function serializeValue(name, value) {
  return getValueCodec(name).encode(value);
}
export function deserializeValue(name, bytes) {
  return getValueCodec(name).decode(bytes);
}
