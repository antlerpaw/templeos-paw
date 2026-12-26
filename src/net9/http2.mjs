// HTTP/2 framing-lite: the subset of RFC 9113 that gRPC needs.
// Frame header codec, HEADERS/DATA with padding and priority fields,
// SETTINGS, PING, GOAWAY, RST_STREAM, WINDOW_UPDATE, CONTINUATION
// reassembly, stream states and flow-control windows.

import { concatBytes, decodeUtf8, encodeUtf8, toUint8Array } from './wire.mjs';

export const FRAME_DATA = 0x0;
export const FRAME_HEADERS = 0x1;
export const FRAME_PRIORITY = 0x2;
export const FRAME_RST_STREAM = 0x3;
export const FRAME_SETTINGS = 0x4;
export const FRAME_PUSH_PROMISE = 0x5;
export const FRAME_PING = 0x6;
export const FRAME_GOAWAY = 0x7;
export const FRAME_WINDOW_UPDATE = 0x8;
export const FRAME_CONTINUATION = 0x9;

export const FLAG_END_STREAM = 0x1;
export const FLAG_ACK = 0x1;
export const FLAG_END_HEADERS = 0x4;
export const FLAG_PADDED = 0x8;
export const FLAG_PRIORITY = 0x20;

export const CONNECTION_PREFACE = 'PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n';

export const SETTINGS = Object.freeze({
  HEADER_TABLE_SIZE: 0x1,
  ENABLE_PUSH: 0x2,
  MAX_CONCURRENT_STREAMS: 0x3,
  INITIAL_WINDOW_SIZE: 0x4,
  MAX_FRAME_SIZE: 0x5,
  MAX_HEADER_LIST_SIZE: 0x6,
  ENABLE_CONNECT_PROTOCOL: 0x8,
  NO_RFC7540_PRIORITIES: 0x9,
});

export const SETTING_NAMES = Object.freeze(Object.fromEntries(
  Object.entries(SETTINGS).map(([name, id]) => [id, name]),
));

export const ERROR_CODES = Object.freeze({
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

export const DEFAULT_SETTINGS = Object.freeze({
  [SETTINGS.HEADER_TABLE_SIZE]: 4096,
  [SETTINGS.ENABLE_PUSH]: 1,
  [SETTINGS.INITIAL_WINDOW_SIZE]: 65535,
  [SETTINGS.MAX_FRAME_SIZE]: 16384,
});

export class Http2Error extends Error {
  constructor(message, code = ERROR_CODES.PROTOCOL_ERROR) {
    super(message);
    this.name = 'Http2Error';
    this.code = code;
  }
}

export function encodeFrame(type, flags, streamId, payload = new Uint8Array(0)) {
  const body = toUint8Array(payload);
  if (body.length > 0xffffff) {
    throw new Http2Error('frame payload exceeds the 24-bit length field');
  }
  if (!Number.isInteger(streamId) || streamId < 0 || streamId > 0x7fffffff) {
    throw new Http2Error(`invalid stream id ${streamId}`);
  }
  const header = new Uint8Array(9);
  header[0] = (body.length >> 16) & 0xff;
  header[1] = (body.length >> 8) & 0xff;
  header[2] = body.length & 0xff;
  header[3] = type & 0xff;
  header[4] = flags & 0xff;
  const view = new DataView(header.buffer);
  view.setUint32(5, streamId & 0x7fffffff, false);
  return concatBytes([header, body]);
}

export function decodeFrameHeader(bytes, offset = 0) {
  const input = toUint8Array(bytes);
  if (input.length - offset < 9) {
    throw new Http2Error('truncated HTTP/2 frame header');
  }
  const length = (input[offset] << 16)
    | (input[offset + 1] << 8)
    | input[offset + 2];
  const type = input[offset + 3];
  const flags = input[offset + 4];
  const view = new DataView(
    input.buffer,
    input.byteOffset + offset + 5,
    4,
  );
  const streamId = view.getUint32(0, false) & 0x7fffffff;
  return { length, type, flags, streamId, headerBytes: 9 };
}

export class FrameParser {
  constructor(options = {}) {
    this.buffer = new Uint8Array(0);
    this.maxFrameSize = options.maxFrameSize ?? 16777215;
    this.expectPreface = options.expectPreface === true;
    this.prefaceSeen = !this.expectPreface;
  }

  push(chunk) {
    const incoming = toUint8Array(chunk);
    this.buffer = concatBytes([this.buffer, incoming]);
    if (!this.prefaceSeen) {
      const preface = encodeUtf8(CONNECTION_PREFACE);
      if (this.buffer.length < preface.length) {
        return [];
      }
      const head = this.buffer.subarray(0, preface.length);
      for (let i = 0; i < preface.length; i += 1) {
        if (head[i] !== preface[i]) {
          throw new Http2Error('invalid HTTP/2 connection preface');
        }
      }
      this.buffer = this.buffer.slice(preface.length);
      this.prefaceSeen = true;
    }
    const frames = [];
    for (;;) {
      if (this.buffer.length < 9) {
        break;
      }
      const header = decodeFrameHeader(this.buffer, 0);
      if (header.length > this.maxFrameSize) {
        throw new Http2Error(
          `frame length ${header.length} exceeds MAX_FRAME_SIZE`,
          ERROR_CODES.FRAME_SIZE_ERROR,
        );
      }
      if (this.buffer.length < 9 + header.length) {
        break;
      }
      const payload = this.buffer.slice(9, 9 + header.length);
      this.buffer = this.buffer.slice(9 + header.length);
      frames.push({ ...header, payload });
    }
    return frames;
  }

  get bufferedBytes() {
    return this.buffer.length;
  }
}

export function encodeSettings(settings) {
  const entries = Object.entries(settings ?? {});
  const payload = new Uint8Array(entries.length * 6);
  const view = new DataView(payload.buffer);
  entries.forEach(([id, value], index) => {
    view.setUint16(index * 6, Number(id), false);
    view.setUint32(index * 6 + 2, Number(value) >>> 0, false);
  });
  return encodeFrame(FRAME_SETTINGS, 0, 0, payload);
}

export function encodeSettingsAck() {
  return encodeFrame(FRAME_SETTINGS, FLAG_ACK, 0, new Uint8Array(0));
}

export function decodeSettings(payload) {
  const input = toUint8Array(payload);
  if (input.length % 6 !== 0) {
    throw new Http2Error(
      'SETTINGS payload is not a multiple of 6 bytes',
      ERROR_CODES.FRAME_SIZE_ERROR,
    );
  }
  const settings = {};
  const view = new DataView(input.buffer, input.byteOffset, input.length);
  for (let offset = 0; offset < input.length; offset += 6) {
    const id = view.getUint16(offset, false);
    const value = view.getUint32(offset + 2, false);
    validateSetting(id, value);
    settings[id] = value;
  }
  return settings;
}

export function validateSetting(id, value) {
  if (id === SETTINGS.ENABLE_PUSH && value !== 0 && value !== 1) {
    throw new Http2Error(
      'SETTINGS_ENABLE_PUSH must be 0 or 1',
      ERROR_CODES.PROTOCOL_ERROR,
    );
  }
  if (id === SETTINGS.INITIAL_WINDOW_SIZE && value > 0x7fffffff) {
    throw new Http2Error(
      'SETTINGS_INITIAL_WINDOW_SIZE exceeds 2^31-1',
      ERROR_CODES.FLOW_CONTROL_ERROR,
    );
  }
  if (id === SETTINGS.MAX_FRAME_SIZE
    && (value < 16384 || value > 16777215)) {
    throw new Http2Error(
      'SETTINGS_MAX_FRAME_SIZE outside [16384, 16777215]',
      ERROR_CODES.PROTOCOL_ERROR,
    );
  }
  return true;
}

export function applySettings(current, update) {
  const merged = { ...current };
  for (const [id, value] of Object.entries(update)) {
    validateSetting(Number(id), value);
    merged[id] = value;
  }
  return merged;
}

export function encodePing(data = new Uint8Array(8), ack = false) {
  const payload = toUint8Array(data);
  if (payload.length !== 8) {
    throw new Http2Error(
      'PING payload must be exactly 8 bytes',
      ERROR_CODES.FRAME_SIZE_ERROR,
    );
  }
  return encodeFrame(FRAME_PING, ack ? FLAG_ACK : 0, 0, payload);
}

export function encodeGoaway(lastStreamId, errorCode, debugData = '') {
  const debug = typeof debugData === 'string'
    ? encodeUtf8(debugData)
    : toUint8Array(debugData);
  const payload = new Uint8Array(8 + debug.length);
  const view = new DataView(payload.buffer);
  view.setUint32(0, lastStreamId & 0x7fffffff, false);
  view.setUint32(4, errorCode >>> 0, false);
  payload.set(debug, 8);
  return encodeFrame(FRAME_GOAWAY, 0, 0, payload);
}

export function decodeGoaway(payload) {
  const input = toUint8Array(payload);
  if (input.length < 8) {
    throw new Http2Error('truncated GOAWAY payload');
  }
  const view = new DataView(input.buffer, input.byteOffset, input.length);
  return {
    lastStreamId: view.getUint32(0, false) & 0x7fffffff,
    errorCode: view.getUint32(4, false),
    debugData: decodeUtf8(input.subarray(8), false),
  };
}

export function encodeRstStream(streamId, errorCode) {
  const payload = new Uint8Array(4);
  new DataView(payload.buffer).setUint32(0, errorCode >>> 0, false);
  return encodeFrame(FRAME_RST_STREAM, 0, streamId, payload);
}

export function decodeRstStream(payload) {
  const input = toUint8Array(payload);
  if (input.length !== 4) {
    throw new Http2Error(
      'RST_STREAM payload must be 4 bytes',
      ERROR_CODES.FRAME_SIZE_ERROR,
    );
  }
  const view = new DataView(input.buffer, input.byteOffset, 4);
  return { errorCode: view.getUint32(0, false) };
}

export function encodeWindowUpdate(streamId, increment) {
  if (!Number.isInteger(increment) || increment < 1
    || increment > 0x7fffffff) {
    throw new Http2Error(
      `invalid WINDOW_UPDATE increment ${increment}`,
      ERROR_CODES.FLOW_CONTROL_ERROR,
    );
  }
  const payload = new Uint8Array(4);
  new DataView(payload.buffer).setUint32(0, increment, false);
  return encodeFrame(FRAME_WINDOW_UPDATE, 0, streamId, payload);
}

export function decodeWindowUpdate(payload) {
  const input = toUint8Array(payload);
  if (input.length !== 4) {
    throw new Http2Error(
      'WINDOW_UPDATE payload must be 4 bytes',
      ERROR_CODES.FRAME_SIZE_ERROR,
    );
  }
  const view = new DataView(input.buffer, input.byteOffset, 4);
  const increment = view.getUint32(0, false) & 0x7fffffff;
  if (increment === 0) {
    throw new Http2Error(
      'WINDOW_UPDATE increment of zero is a protocol error',
      ERROR_CODES.PROTOCOL_ERROR,
    );
  }
  return { increment };
}

export function encodePriority(streamId, dependency, weight, exclusive = false) {
  const payload = new Uint8Array(5);
  const view = new DataView(payload.buffer);
  view.setUint32(
    0,
    (dependency & 0x7fffffff) | (exclusive ? 0x80000000 : 0),
    false,
  );
  payload[4] = Math.max(0, Math.min(255, weight - 1));
  return encodeFrame(FRAME_PRIORITY, 0, streamId, payload);
}

export function decodePriority(payload) {
  const input = toUint8Array(payload);
  if (input.length !== 5) {
    throw new Http2Error('PRIORITY payload must be 5 bytes');
  }
  const view = new DataView(input.buffer, input.byteOffset, 5);
  const raw = view.getUint32(0, false);
  return {
    exclusive: (raw & 0x80000000) !== 0,
    dependency: raw & 0x7fffffff,
    weight: input[4] + 1,
  };
}

function addPadding(payload, paddingLength) {
  if (!paddingLength) {
    return { payload, padded: false };
  }
  if (paddingLength < 0 || paddingLength > 255) {
    throw new Http2Error('padding length must fit in one byte');
  }
  const out = new Uint8Array(1 + payload.length + paddingLength);
  out[0] = paddingLength;
  out.set(payload, 1);
  return { payload: out, padded: true };
}

function stripPadding(payload, flags) {
  const input = toUint8Array(payload);
  if ((flags & FLAG_PADDED) === 0) {
    return { data: input, paddingLength: 0 };
  }
  if (input.length < 1) {
    throw new Http2Error('padded frame lacks its pad length byte');
  }
  const paddingLength = input[0];
  if (1 + paddingLength > input.length) {
    throw new Http2Error(
      'padding length exceeds the frame payload',
      ERROR_CODES.PROTOCOL_ERROR,
    );
  }
  return {
    data: input.subarray(1, input.length - paddingLength),
    paddingLength,
  };
}

export function encodeHeadersFrame(streamId, headerBlock, options = {}) {
  let flags = FLAG_END_HEADERS;
  if (options.endStream) {
    flags |= FLAG_END_STREAM;
  }
  let payload = toUint8Array(headerBlock);
  if (options.priority) {
    flags |= FLAG_PRIORITY;
    const priorityBytes = new Uint8Array(5);
    const view = new DataView(priorityBytes.buffer);
    const { dependency = 0, weight = 16, exclusive = false } = options.priority;
    view.setUint32(
      0,
      (dependency & 0x7fffffff) | (exclusive ? 0x80000000 : 0),
      false,
    );
    priorityBytes[4] = Math.max(0, Math.min(255, weight - 1));
    payload = concatBytes([priorityBytes, payload]);
  }
  const padded = addPadding(payload, options.paddingLength ?? 0);
  if (padded.padded) {
    flags |= FLAG_PADDED;
  }
  const maxFrameSize = options.maxFrameSize ?? 16384;
  if (padded.payload.length <= maxFrameSize) {
    return [encodeFrame(FRAME_HEADERS, flags, streamId, padded.payload)];
  }
  const frames = [];
  const firstChunk = padded.payload.subarray(0, maxFrameSize);
  const firstFlags = flags & ~FLAG_END_HEADERS;
  frames.push(encodeFrame(FRAME_HEADERS, firstFlags, streamId, firstChunk));
  let offset = maxFrameSize;
  while (offset < padded.payload.length) {
    const chunk = padded.payload.subarray(offset, offset + maxFrameSize);
    const isLast = offset + chunk.length >= padded.payload.length;
    frames.push(encodeFrame(
      FRAME_CONTINUATION,
      isLast ? FLAG_END_HEADERS : 0,
      streamId,
      chunk,
    ));
    offset += chunk.length;
  }
  return frames;
}

export function decodeHeadersPayload(frame) {
  const { data, paddingLength } = stripPadding(frame.payload, frame.flags);
  let rest = data;
  let priority = null;
  if ((frame.flags & FLAG_PRIORITY) !== 0) {
    if (rest.length < 5) {
      throw new Http2Error('HEADERS priority fields are truncated');
    }
    priority = decodePriority(rest.subarray(0, 5));
    rest = rest.subarray(5);
  }
  return {
    headerBlock: rest.slice(),
    paddingLength,
    priority,
    endStream: (frame.flags & FLAG_END_STREAM) !== 0,
    endHeaders: (frame.flags & FLAG_END_HEADERS) !== 0,
  };
}

export function encodeDataFrames(streamId, data, options = {}) {
  const payload = toUint8Array(data);
  const maxFrameSize = options.maxFrameSize ?? 16384;
  const frames = [];
  if (payload.length === 0) {
    const flags = options.endStream ? FLAG_END_STREAM : 0;
    frames.push(encodeFrame(FRAME_DATA, flags, streamId, payload));
    return frames;
  }
  let offset = 0;
  while (offset < payload.length) {
    const chunk = payload.subarray(offset, offset + maxFrameSize);
    const isLast = offset + chunk.length >= payload.length;
    let flags = 0;
    if (isLast && options.endStream) {
      flags |= FLAG_END_STREAM;
    }
    let framePayload = chunk;
    if (isLast && options.paddingLength) {
      const padded = addPadding(chunk, options.paddingLength);
      framePayload = padded.payload;
      flags |= FLAG_PADDED;
    }
    frames.push(encodeFrame(FRAME_DATA, flags, streamId, framePayload));
    offset += chunk.length;
  }
  return frames;
}

export function decodeDataPayload(frame) {
  const { data, paddingLength } = stripPadding(frame.payload, frame.flags);
  return {
    data: data.slice(),
    paddingLength,
    endStream: (frame.flags & FLAG_END_STREAM) !== 0,
    flowControlledLength: frame.payload.length,
  };
}

export class HeaderBlockAssembler {
  constructor() {
    this.pending = null;
  }

  push(frame) {
    if (frame.type === FRAME_HEADERS || frame.type === FRAME_PUSH_PROMISE) {
      if (this.pending) {
        throw new Http2Error(
          'new header block started before CONTINUATION finished',
        );
      }
      if ((frame.flags & FLAG_END_HEADERS) !== 0) {
        return frame;
      }
      this.pending = {
        streamId: frame.streamId,
        flags: frame.flags,
        type: frame.type,
        chunks: [frame.payload],
      };
      return null;
    }
    if (frame.type === FRAME_CONTINUATION) {
      if (!this.pending || this.pending.streamId !== frame.streamId) {
        throw new Http2Error('unexpected CONTINUATION frame');
      }
      this.pending.chunks.push(frame.payload);
      if ((frame.flags & FLAG_END_HEADERS) === 0) {
        return null;
      }
      const assembled = {
        type: this.pending.type,
        streamId: this.pending.streamId,
        flags: this.pending.flags | FLAG_END_HEADERS,
        payload: concatBytes(this.pending.chunks),
        length: 0,
      };
      assembled.length = assembled.payload.length;
      this.pending = null;
      return assembled;
    }
    if (this.pending) {
      throw new Http2Error(
        'frame interleaved inside a header block fragment sequence',
      );
    }
    return frame;
  }
}

export const STREAM_STATES = Object.freeze([
  'idle',
  'reservedLocal',
  'reservedRemote',
  'open',
  'halfClosedLocal',
  'halfClosedRemote',
  'closed',
]);

export class StreamState {
  constructor(streamId, locallyInitiated) {
    this.streamId = streamId;
    this.locallyInitiated = locallyInitiated;
    this.state = 'idle';
    this.sentEndStream = false;
    this.receivedEndStream = false;
  }

  sendHeaders(endStream = false) {
    if (this.state === 'idle') {
      this.state = 'open';
    } else if (this.state === 'reservedLocal') {
      this.state = 'halfClosedRemote';
    } else if (this.state !== 'open' && this.state !== 'halfClosedRemote') {
      throw new Http2Error(
        `cannot send HEADERS on stream in state ${this.state}`,
        ERROR_CODES.STREAM_CLOSED,
      );
    }
    if (endStream) {
      this.sendEndStream();
    }
    return this.state;
  }

  receiveHeaders(endStream = false) {
    if (this.state === 'idle') {
      this.state = 'open';
    } else if (this.state === 'reservedRemote') {
      this.state = 'halfClosedLocal';
    } else if (this.state !== 'open' && this.state !== 'halfClosedLocal') {
      throw new Http2Error(
        `cannot receive HEADERS on stream in state ${this.state}`,
        ERROR_CODES.STREAM_CLOSED,
      );
    }
    if (endStream) {
      this.receiveEndStream();
    }
    return this.state;
  }

  sendData(endStream = false) {
    if (this.state !== 'open' && this.state !== 'halfClosedRemote') {
      throw new Http2Error(
        `cannot send DATA on stream in state ${this.state}`,
        ERROR_CODES.STREAM_CLOSED,
      );
    }
    if (endStream) {
      this.sendEndStream();
    }
    return this.state;
  }

  receiveData(endStream = false) {
    if (this.state !== 'open' && this.state !== 'halfClosedLocal') {
      throw new Http2Error(
        `cannot receive DATA on stream in state ${this.state}`,
        ERROR_CODES.STREAM_CLOSED,
      );
    }
    if (endStream) {
      this.receiveEndStream();
    }
    return this.state;
  }

  sendEndStream() {
    this.sentEndStream = true;
    if (this.state === 'open') {
      this.state = 'halfClosedLocal';
    } else if (this.state === 'halfClosedRemote') {
      this.state = 'closed';
    }
    return this.state;
  }

  receiveEndStream() {
    this.receivedEndStream = true;
    if (this.state === 'open') {
      this.state = 'halfClosedRemote';
    } else if (this.state === 'halfClosedLocal') {
      this.state = 'closed';
    }
    return this.state;
  }

  reset() {
    this.state = 'closed';
    return this.state;
  }

  get isClosed() {
    return this.state === 'closed';
  }

  get canSend() {
    return this.state === 'open' || this.state === 'halfClosedRemote'
      || this.state === 'idle';
  }

  get canReceive() {
    return this.state === 'open' || this.state === 'halfClosedLocal'
      || this.state === 'idle';
  }
}

export class FlowControlWindow {
  constructor(initialSize = 65535) {
    this.size = initialSize;
    this.initialSize = initialSize;
  }

  consume(count) {
    if (count < 0) {
      throw new Http2Error('cannot consume a negative flow-control amount');
    }
    if (count > this.size) {
      throw new Http2Error(
        `flow-control window exceeded: need ${count}, have ${this.size}`,
        ERROR_CODES.FLOW_CONTROL_ERROR,
      );
    }
    this.size -= count;
    return this.size;
  }

  increase(increment) {
    if (this.size + increment > 0x7fffffff) {
      throw new Http2Error(
        'flow-control window would overflow 2^31-1',
        ERROR_CODES.FLOW_CONTROL_ERROR,
      );
    }
    this.size += increment;
    return this.size;
  }

  adjustInitialSize(newInitialSize) {
    const delta = newInitialSize - this.initialSize;
    this.initialSize = newInitialSize;
    this.size += delta;
    if (this.size > 0x7fffffff) {
      throw new Http2Error(
        'flow-control window overflow after SETTINGS change',
        ERROR_CODES.FLOW_CONTROL_ERROR,
      );
    }
    return this.size;
  }

  availableFor(desired) {
    return Math.max(0, Math.min(desired, this.size));
  }
}

export function nextClientStreamId(current) {
  const next = current === 0 ? 1 : current + 2;
  if (next > 0x7fffffff) {
    throw new Http2Error('client stream ids exhausted; reconnect required');
  }
  return next;
}

export function isClientStreamId(streamId) {
  return streamId !== 0 && streamId % 2 === 1;
}

export function frameTypeName(type) {
  const names = {
    [FRAME_DATA]: 'DATA',
    [FRAME_HEADERS]: 'HEADERS',
    [FRAME_PRIORITY]: 'PRIORITY',
    [FRAME_RST_STREAM]: 'RST_STREAM',
    [FRAME_SETTINGS]: 'SETTINGS',
    [FRAME_PUSH_PROMISE]: 'PUSH_PROMISE',
    [FRAME_PING]: 'PING',
    [FRAME_GOAWAY]: 'GOAWAY',
    [FRAME_WINDOW_UPDATE]: 'WINDOW_UPDATE',
    [FRAME_CONTINUATION]: 'CONTINUATION',
  };
  return names[type] ?? `UNKNOWN(0x${type.toString(16)})`;
}
