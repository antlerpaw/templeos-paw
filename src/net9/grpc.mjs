// gRPC wire protocol pieces that sit on top of HTTP/2:
// the 5-byte length-prefixed message framing, message compression,
// status codes, metadata/trailers, grpc-timeout and grpc-message
// percent-encoding.

import { deflateSync, gunzipSync, gzipSync, inflateSync } from 'node:zlib';
import {
  base64ToBytes,
  bytesToBase64,
  concatBytes,
  decodeUtf8,
  encodeUtf8,
  toUint8Array,
} from './wire.mjs';

export const STATUS = Object.freeze({
  OK: 0,
  CANCELLED: 1,
  UNKNOWN: 2,
  INVALID_ARGUMENT: 3,
  DEADLINE_EXCEEDED: 4,
  NOT_FOUND: 5,
  ALREADY_EXISTS: 6,
  PERMISSION_DENIED: 7,
  RESOURCE_EXHAUSTED: 8,
  FAILED_PRECONDITION: 9,
  ABORTED: 10,
  OUT_OF_RANGE: 11,
  UNIMPLEMENTED: 12,
  INTERNAL: 13,
  UNAVAILABLE: 14,
  DATA_LOSS: 15,
  UNAUTHENTICATED: 16,
});

export const STATUS_NAMES = Object.freeze(Object.fromEntries(
  Object.entries(STATUS).map(([name, code]) => [code, name]),
));

export function statusName(code) {
  return STATUS_NAMES[code] ?? `STATUS_${code}`;
}

export function statusCode(name) {
  const code = STATUS[String(name).toUpperCase()];
  if (code === undefined) {
    throw new Error(`unknown gRPC status name: ${name}`);
  }
  return code;
}

export class GrpcError extends Error {
  constructor(code, message = '', metadata = null) {
    super(message || statusName(code));
    this.name = 'GrpcError';
    this.code = code;
    this.statusName = statusName(code);
    this.metadata = metadata ?? new Metadata();
    this.details = message;
  }

  static cancelled(message = 'call cancelled') {
    return new GrpcError(STATUS.CANCELLED, message);
  }

  static deadlineExceeded(message = 'deadline exceeded') {
    return new GrpcError(STATUS.DEADLINE_EXCEEDED, message);
  }

  static unavailable(message = 'service unavailable') {
    return new GrpcError(STATUS.UNAVAILABLE, message);
  }

  static unimplemented(message = 'method not implemented') {
    return new GrpcError(STATUS.UNIMPLEMENTED, message);
  }

  static invalidArgument(message = 'invalid argument') {
    return new GrpcError(STATUS.INVALID_ARGUMENT, message);
  }

  static internal(message = 'internal error') {
    return new GrpcError(STATUS.INTERNAL, message);
  }

  static fromUnknown(error) {
    if (error instanceof GrpcError) {
      return error;
    }
    if (error && typeof error === 'object' && Number.isInteger(error.code)
      && error.code >= 0 && error.code <= 16) {
      return new GrpcError(error.code, error.message ?? '');
    }
    const message = error instanceof Error ? error.message : String(error);
    return new GrpcError(STATUS.UNKNOWN, message);
  }

  toTrailers() {
    const trailers = this.metadata.clone();
    trailers.set('grpc-status', String(this.code));
    if (this.details) {
      trailers.set('grpc-message', percentEncodeMessage(this.details));
    }
    return trailers;
  }
}

export function isRetryableStatus(code, retryable = null) {
  const set = retryable ?? [
    STATUS.UNAVAILABLE,
    STATUS.RESOURCE_EXHAUSTED,
    STATUS.ABORTED,
  ];
  return set.includes(code);
}

const METADATA_KEY_PATTERN = /^[0-9a-z_.\-]+$/;

export function normalizeMetadataKey(key) {
  const normalized = String(key).toLowerCase();
  if (!METADATA_KEY_PATTERN.test(normalized)) {
    throw new GrpcError(
      STATUS.INVALID_ARGUMENT,
      `invalid metadata key: ${key}`,
    );
  }
  return normalized;
}

export function isBinaryMetadataKey(key) {
  return String(key).toLowerCase().endsWith('-bin');
}

export class Metadata {
  constructor(entries = null) {
    this.map = new Map();
    if (entries) {
      for (const [key, value] of Object.entries(entries)) {
        if (Array.isArray(value)) {
          for (const single of value) {
            this.add(key, single);
          }
        } else {
          this.add(key, value);
        }
      }
    }
  }

  set(key, value) {
    const normalized = normalizeMetadataKey(key);
    this.map.set(normalized, [this.coerceValue(normalized, value)]);
    return this;
  }

  add(key, value) {
    const normalized = normalizeMetadataKey(key);
    if (!this.map.has(normalized)) {
      this.map.set(normalized, []);
    }
    this.map.get(normalized).push(this.coerceValue(normalized, value));
    return this;
  }

  coerceValue(key, value) {
    if (isBinaryMetadataKey(key)) {
      if (value instanceof Uint8Array) {
        return value;
      }
      return toUint8Array(value);
    }
    if (value instanceof Uint8Array) {
      return decodeUtf8(value, false);
    }
    return String(value);
  }

  get(key) {
    const values = this.map.get(normalizeMetadataKey(key));
    return values ? [...values] : [];
  }

  getOne(key) {
    const values = this.get(key);
    return values.length > 0 ? values[0] : undefined;
  }

  has(key) {
    return this.map.has(normalizeMetadataKey(key));
  }

  remove(key) {
    this.map.delete(normalizeMetadataKey(key));
    return this;
  }

  keys() {
    return [...this.map.keys()];
  }

  entries() {
    const out = [];
    for (const [key, values] of this.map) {
      for (const value of values) {
        out.push([key, value]);
      }
    }
    return out;
  }

  clone() {
    const copy = new Metadata();
    for (const [key, values] of this.map) {
      copy.map.set(key, [...values]);
    }
    return copy;
  }

  merge(other) {
    const merged = this.clone();
    for (const [key, value] of other.entries()) {
      merged.add(key, value);
    }
    return merged;
  }

  toHeaders() {
    const headers = [];
    for (const [key, values] of this.map) {
      if (isBinaryMetadataKey(key)) {
        const encoded = values
          .map((value) => bytesToBase64(value).replace(/=+$/, ''))
          .join(',');
        headers.push([key, encoded]);
      } else {
        headers.push([key, values.join(',')]);
      }
    }
    return headers;
  }

  static fromHeaders(headers) {
    const metadata = new Metadata();
    for (const [rawKey, rawValue] of headers) {
      const key = String(rawKey).toLowerCase();
      if (key.startsWith(':')) {
        continue;
      }
      if (isBinaryMetadataKey(key)) {
        for (const part of String(rawValue).split(',')) {
          metadata.add(key, base64ToBytes(part.trim()));
        }
      } else {
        metadata.add(key, String(rawValue));
      }
    }
    return metadata;
  }

  toObject() {
    const out = {};
    for (const [key, values] of this.map) {
      out[key] = values.length === 1 ? values[0] : [...values];
    }
    return out;
  }

  get size() {
    let count = 0;
    for (const values of this.map.values()) {
      count += values.length;
    }
    return count;
  }
}

export function percentEncodeMessage(message) {
  const bytes = encodeUtf8(message);
  let out = '';
  for (const byte of bytes) {
    if (byte >= 0x20 && byte <= 0x7e && byte !== 0x25) {
      out += String.fromCharCode(byte);
    } else {
      out += `%${byte.toString(16).toUpperCase().padStart(2, '0')}`;
    }
  }
  return out;
}

export function percentDecodeMessage(text) {
  const bytes = [];
  const input = String(text);
  for (let i = 0; i < input.length; i += 1) {
    if (input[i] === '%' && /^[0-9A-Fa-f]{2}$/.test(input.slice(i + 1, i + 3))) {
      bytes.push(parseInt(input.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      for (const byte of encodeUtf8(input[i])) {
        bytes.push(byte);
      }
    }
  }
  return decodeUtf8(Uint8Array.from(bytes), false);
}

const TIMEOUT_UNITS = [
  ['H', 3600000],
  ['M', 60000],
  ['S', 1000],
  ['m', 1],
  ['u', 0.001],
  ['n', 0.000001],
];

export function encodeGrpcTimeout(milliseconds) {
  if (!Number.isFinite(milliseconds) || milliseconds < 0) {
    throw new GrpcError(
      STATUS.INVALID_ARGUMENT,
      `bad timeout value ${milliseconds}`,
    );
  }
  for (const [unit, size] of TIMEOUT_UNITS) {
    const value = milliseconds / size;
    if (value >= 1 && value <= 99999999
      && Math.abs(value - Math.round(value)) < 1e-9) {
      return `${Math.round(value)}${unit}`;
    }
  }
  const rounded = Math.max(1, Math.round(milliseconds));
  if (rounded <= 99999999) {
    return `${rounded}m`;
  }
  return `${Math.ceil(milliseconds / 1000)}S`;
}

export function parseGrpcTimeout(text) {
  const match = /^(\d{1,8})([HMSmun])$/.exec(String(text).trim());
  if (!match) {
    throw new GrpcError(
      STATUS.INVALID_ARGUMENT,
      `malformed grpc-timeout header: ${text}`,
    );
  }
  const value = Number(match[1]);
  const unit = TIMEOUT_UNITS.find(([name]) => name === match[2]);
  return value * unit[1];
}

export const COMPRESSION_ENCODINGS = Object.freeze([
  'identity',
  'gzip',
  'deflate',
]);

export function compressMessage(bytes, encoding) {
  const input = toUint8Array(bytes);
  if (!encoding || encoding === 'identity') {
    return { data: input, compressed: false };
  }
  if (encoding === 'gzip') {
    return { data: new Uint8Array(gzipSync(input)), compressed: true };
  }
  if (encoding === 'deflate') {
    return { data: new Uint8Array(deflateSync(input)), compressed: true };
  }
  throw new GrpcError(
    STATUS.UNIMPLEMENTED,
    `unsupported compression encoding: ${encoding}`,
  );
}

export function decompressMessage(bytes, encoding) {
  const input = toUint8Array(bytes);
  if (!encoding || encoding === 'identity') {
    return input;
  }
  try {
    if (encoding === 'gzip') {
      return new Uint8Array(gunzipSync(input));
    }
    if (encoding === 'deflate') {
      return new Uint8Array(inflateSync(input));
    }
  } catch (error) {
    throw new GrpcError(
      STATUS.INTERNAL,
      `failed to decompress ${encoding} message: ${error.message}`,
    );
  }
  throw new GrpcError(
    STATUS.UNIMPLEMENTED,
    `unsupported compression encoding: ${encoding}`,
  );
}

export function negotiateEncoding(requested, accepted) {
  if (!requested || requested === 'identity') {
    return 'identity';
  }
  const acceptedList = Array.isArray(accepted)
    ? accepted
    : String(accepted ?? 'identity').split(',').map((part) => part.trim());
  if (acceptedList.includes(requested)) {
    return requested;
  }
  return 'identity';
}

export const GRPC_FRAME_HEADER_BYTES = 5;

export function frameGrpcMessage(bytes, options = {}) {
  const encoding = options.encoding ?? 'identity';
  const { data, compressed } = compressMessage(bytes, encoding);
  const useCompression = compressed && data.length < toUint8Array(bytes).length
    ? true
    : compressed && options.forceCompression === true;
  const payload = useCompression ? data : toUint8Array(bytes);
  const header = new Uint8Array(GRPC_FRAME_HEADER_BYTES);
  header[0] = useCompression ? 1 : 0;
  new DataView(header.buffer).setUint32(1, payload.length, false);
  return {
    frame: concatBytes([header, payload]),
    compressed: useCompression,
    encoding: useCompression ? encoding : 'identity',
  };
}

export class GrpcFrameParser {
  constructor(options = {}) {
    this.buffer = new Uint8Array(0);
    this.encoding = options.encoding ?? 'identity';
    this.maxMessageBytes = options.maxMessageBytes ?? 4194304;
  }

  setEncoding(encoding) {
    this.encoding = encoding;
  }

  push(chunk) {
    this.buffer = concatBytes([this.buffer, toUint8Array(chunk)]);
    const messages = [];
    for (;;) {
      if (this.buffer.length < GRPC_FRAME_HEADER_BYTES) {
        break;
      }
      const compressedFlag = this.buffer[0];
      if (compressedFlag !== 0 && compressedFlag !== 1) {
        throw new GrpcError(
          STATUS.INTERNAL,
          `invalid gRPC compressed flag ${compressedFlag}`,
        );
      }
      const view = new DataView(
        this.buffer.buffer,
        this.buffer.byteOffset + 1,
        4,
      );
      const length = view.getUint32(0, false);
      if (length > this.maxMessageBytes) {
        throw new GrpcError(
          STATUS.RESOURCE_EXHAUSTED,
          `gRPC message of ${length} bytes exceeds the `
          + `${this.maxMessageBytes} byte limit`,
        );
      }
      if (this.buffer.length < GRPC_FRAME_HEADER_BYTES + length) {
        break;
      }
      const payload = this.buffer.slice(
        GRPC_FRAME_HEADER_BYTES,
        GRPC_FRAME_HEADER_BYTES + length,
      );
      this.buffer = this.buffer.slice(GRPC_FRAME_HEADER_BYTES + length);
      const message = compressedFlag === 1
        ? decompressMessage(payload, this.encoding)
        : payload;
      messages.push(message);
    }
    return messages;
  }

  finish() {
    if (this.buffer.length > 0) {
      throw new GrpcError(
        STATUS.INTERNAL,
        `stream ended with ${this.buffer.length} bytes of a partial `
        + 'gRPC message frame',
      );
    }
  }

  get bufferedBytes() {
    return this.buffer.length;
  }
}

export function parseGrpcFrames(bytes, options = {}) {
  const parser = new GrpcFrameParser(options);
  const messages = parser.push(bytes);
  parser.finish();
  return messages;
}

export function trailersToError(trailers) {
  const statusText = trailers.getOne('grpc-status');
  if (statusText === undefined) {
    return new GrpcError(
      STATUS.INTERNAL,
      'response ended without grpc-status trailer',
      trailers,
    );
  }
  const code = Number(statusText);
  if (!Number.isInteger(code) || code < 0 || code > 16) {
    return new GrpcError(
      STATUS.INTERNAL,
      `malformed grpc-status trailer: ${statusText}`,
      trailers,
    );
  }
  if (code === STATUS.OK) {
    return null;
  }
  const rawMessage = trailers.getOne('grpc-message') ?? '';
  return new GrpcError(code, percentDecodeMessage(rawMessage), trailers);
}

export function okTrailers(metadata = null) {
  const trailers = metadata ? metadata.clone() : new Metadata();
  trailers.set('grpc-status', '0');
  return trailers;
}

export function buildRequestHeaders(options) {
  const headers = [
    [':method', 'POST'],
    [':scheme', options.scheme ?? 'http'],
    [':path', options.path],
    [':authority', options.authority ?? 'localhost'],
    ['content-type', 'application/grpc'],
    ['te', 'trailers'],
    ['user-agent', options.userAgent ?? 'templeos-paw-net9/1.0'],
  ];
  if (options.timeoutMs !== undefined && options.timeoutMs !== null) {
    headers.push(['grpc-timeout', encodeGrpcTimeout(options.timeoutMs)]);
  }
  if (options.encoding && options.encoding !== 'identity') {
    headers.push(['grpc-encoding', options.encoding]);
  }
  headers.push([
    'grpc-accept-encoding',
    (options.acceptEncodings ?? COMPRESSION_ENCODINGS).join(','),
  ]);
  if (options.metadata) {
    for (const header of options.metadata.toHeaders()) {
      headers.push(header);
    }
  }
  return headers;
}

export function buildResponseHeaders(options = {}) {
  const headers = [
    [':status', '200'],
    ['content-type', 'application/grpc'],
  ];
  if (options.encoding && options.encoding !== 'identity') {
    headers.push(['grpc-encoding', options.encoding]);
  }
  headers.push([
    'grpc-accept-encoding',
    (options.acceptEncodings ?? COMPRESSION_ENCODINGS).join(','),
  ]);
  if (options.metadata) {
    for (const header of options.metadata.toHeaders()) {
      headers.push(header);
    }
  }
  return headers;
}

export function validateContentType(value) {
  if (!value) {
    return false;
  }
  const base = String(value).split(';')[0].trim().toLowerCase();
  return base === 'application/grpc'
    || base.startsWith('application/grpc+');
}

export function contentTypeSubtype(value) {
  const base = String(value ?? '').split(';')[0].trim().toLowerCase();
  if (base === 'application/grpc') {
    return 'proto';
  }
  if (base.startsWith('application/grpc+')) {
    return base.slice('application/grpc+'.length);
  }
  return null;
}
