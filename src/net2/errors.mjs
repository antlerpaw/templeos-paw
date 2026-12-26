export class Net2Error extends Error {
  constructor(message, code = 'NET2_ERROR') {
    super(message);
    this.name = new.target.name;
    this.code = code;
  }
}

export class DnsError extends Net2Error {
  constructor(message, code = 'DNS_ERROR', rcode = null) {
    super(message, code);
    this.rcode = rcode;
  }
}

export class DnsFormatError extends DnsError {
  constructor(message) {
    super(message, 'DNS_FORMERR', 1);
  }
}

export class HpackError extends Net2Error {
  constructor(message, code = 'HPACK_ERROR') {
    super(message, code);
  }
}

export const HTTP2_ERROR_CODES = Object.freeze({
  NO_ERROR: 0x0,
  PROTOCOL_ERROR: 0x1,
  INTERNAL_ERROR: 0x2,
  FLOW_CONTROL_ERROR: 0x3,
  SETTINGS_TIMEOUT: 0x4,
  STREAM_CLOSED: 0x5,
  FRAME_SIZE_ERROR: 0x6,
  REFUSED_STREAM: 0x7,
  CANCEL: 0x8,
  COMPRESSION_ERROR: 0x9,
  CONNECT_ERROR: 0xa,
  ENHANCE_YOUR_CALM: 0xb,
  INADEQUATE_SECURITY: 0xc,
  HTTP_1_1_REQUIRED: 0xd,
});

export const HTTP2_ERROR_NAMES = Object.freeze(
  Object.fromEntries(
    Object.entries(HTTP2_ERROR_CODES).map(([name, value]) => [value, name]),
  ),
);

export class Http2Error extends Net2Error {
  constructor(message, errorCode = HTTP2_ERROR_CODES.PROTOCOL_ERROR, streamId = 0) {
    super(message, HTTP2_ERROR_NAMES[errorCode] ?? 'HTTP2_ERROR');
    this.errorCode = errorCode;
    this.streamId = streamId;
    this.connectionError = streamId === 0;
  }

  static protocol(message, streamId = 0) {
    return new Http2Error(message, HTTP2_ERROR_CODES.PROTOCOL_ERROR, streamId);
  }

  static flowControl(message, streamId = 0) {
    return new Http2Error(message, HTTP2_ERROR_CODES.FLOW_CONTROL_ERROR, streamId);
  }

  static frameSize(message, streamId = 0) {
    return new Http2Error(message, HTTP2_ERROR_CODES.FRAME_SIZE_ERROR, streamId);
  }

  static streamClosed(message, streamId) {
    return new Http2Error(message, HTTP2_ERROR_CODES.STREAM_CLOSED, streamId);
  }

  static compression(message) {
    return new Http2Error(message, HTTP2_ERROR_CODES.COMPRESSION_ERROR, 0);
  }
}

export function assert(condition, message, ErrorType = Net2Error) {
  if (!condition) {
    throw new ErrorType(message);
  }
  return true;
}

export function assertIntegerInRange(value, min, max, label, ErrorType = Net2Error) {
  if (!Number.isInteger(value)) {
    throw new ErrorType(`${label} must be an integer, got ${value}`);
  }
  if (value < min || value > max) {
    throw new ErrorType(`${label} must be between ${min} and ${max}, got ${value}`);
  }
  return value;
}

export function assertBuffer(value, label = 'value') {
  if (!Buffer.isBuffer(value) && !(value instanceof Uint8Array)) {
    throw new Net2Error(`${label} must be a Buffer or Uint8Array`);
  }
  return Buffer.isBuffer(value) ? value : Buffer.from(value);
}
