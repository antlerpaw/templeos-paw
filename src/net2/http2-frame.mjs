import { HTTP2_ERROR_CODES, Http2Error } from './errors.mjs';
import {
  FRAME_FLAG,
  FRAME_TYPE,
  HTTP2_DEFAULT_MAX_FRAME_SIZE,
  HTTP2_FRAME_HEADER_SIZE,
  frameTypeName,
} from './http2-constants.mjs';
import { decodeSettingsPayload, encodeSettingsPayload } from './http2-settings.mjs';
import { decodePriorityFields, encodePriorityFields, validateStreamId } from './http2-priority.mjs';

export function encodeFrameHeader({ length, type, flags = 0, streamId = 0 }) {
  if (!Number.isInteger(length) || length < 0 || length > 0xffffff) {
    throw Http2Error.frameSize(`frame length out of range: ${length}`, streamId);
  }
  if (!Number.isInteger(type) || type < 0 || type > 0xff) {
    throw Http2Error.protocol(`invalid frame type: ${type}`);
  }
  if (!Number.isInteger(flags) || flags < 0 || flags > 0xff) {
    throw Http2Error.protocol(`invalid frame flags: ${flags}`);
  }
  validateStreamId(streamId, { allowZero: true });
  const header = Buffer.alloc(HTTP2_FRAME_HEADER_SIZE);
  header[0] = (length >> 16) & 0xff;
  header[1] = (length >> 8) & 0xff;
  header[2] = length & 0xff;
  header[3] = type;
  header[4] = flags;
  header.writeUInt32BE(streamId & 0x7fffffff, 5);
  return header;
}

export function decodeFrameHeader(buffer, offset = 0) {
  if (buffer.length - offset < HTTP2_FRAME_HEADER_SIZE) {
    throw Http2Error.frameSize('truncated HTTP/2 frame header');
  }
  const length = (buffer[offset] << 16) | (buffer[offset + 1] << 8) | buffer[offset + 2];
  const type = buffer[offset + 3];
  const flags = buffer[offset + 4];
  const streamId = buffer.readUInt32BE(offset + 5) & 0x7fffffff;
  return { length, type, typeName: frameTypeName(type), flags, streamId };
}

export function encodeFrame({ type, flags = 0, streamId = 0, payload = Buffer.alloc(0) }) {
  const body = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
  const header = encodeFrameHeader({ length: body.length, type, flags, streamId });
  return Buffer.concat([header, body]);
}

function stripPadding(payload, flags, streamId, typeName) {
  if ((flags & FRAME_FLAG.PADDED) === 0) {
    return { data: payload, padding: 0 };
  }
  if (payload.length < 1) {
    throw Http2Error.frameSize(`${typeName} frame with PADDED flag has no pad length`, streamId);
  }
  const padding = payload[0];
  if (padding + 1 > payload.length) {
    throw Http2Error.protocol(
      `${typeName} padding ${padding} exceeds payload ${payload.length}`,
      streamId,
    );
  }
  return { data: payload.subarray(1, payload.length - padding), padding };
}

function addPadding(data, padding) {
  if (!padding) {
    return { payload: data, padded: false };
  }
  if (!Number.isInteger(padding) || padding < 0 || padding > 255) {
    throw Http2Error.protocol(`padding must be 0..255, got ${padding}`);
  }
  return {
    payload: Buffer.concat([Buffer.from([padding]), data, Buffer.alloc(padding)]),
    padded: true,
  };
}

export function parseFramePayload(frame) {
  const { type, flags, streamId, payload } = frame;
  const base = { type, typeName: frameTypeName(type), flags, streamId, payload };
  switch (type) {
    case FRAME_TYPE.DATA: {
      if (streamId === 0) {
        throw Http2Error.protocol('DATA frame on stream 0');
      }
      const { data, padding } = stripPadding(payload, flags, streamId, 'DATA');
      return {
        ...base,
        data: Buffer.from(data),
        padding,
        endStream: (flags & FRAME_FLAG.END_STREAM) !== 0,
        flowBytes: payload.length,
      };
    }
    case FRAME_TYPE.HEADERS: {
      if (streamId === 0) {
        throw Http2Error.protocol('HEADERS frame on stream 0');
      }
      const { data, padding } = stripPadding(payload, flags, streamId, 'HEADERS');
      let fragment = data;
      let priority = null;
      if ((flags & FRAME_FLAG.PRIORITY) !== 0) {
        priority = decodePriorityFields(data, 0);
        fragment = data.subarray(5);
      }
      return {
        ...base,
        headerBlockFragment: Buffer.from(fragment),
        padding,
        priority,
        endStream: (flags & FRAME_FLAG.END_STREAM) !== 0,
        endHeaders: (flags & FRAME_FLAG.END_HEADERS) !== 0,
      };
    }
    case FRAME_TYPE.PRIORITY: {
      if (streamId === 0) {
        throw Http2Error.protocol('PRIORITY frame on stream 0');
      }
      if (payload.length !== 5) {
        throw Http2Error.frameSize(`PRIORITY frame length must be 5, got ${payload.length}`, streamId);
      }
      return { ...base, priority: decodePriorityFields(payload, 0) };
    }
    case FRAME_TYPE.RST_STREAM: {
      if (streamId === 0) {
        throw Http2Error.protocol('RST_STREAM frame on stream 0');
      }
      if (payload.length !== 4) {
        throw Http2Error.frameSize(`RST_STREAM frame length must be 4, got ${payload.length}`, streamId);
      }
      return { ...base, errorCode: payload.readUInt32BE(0) };
    }
    case FRAME_TYPE.SETTINGS: {
      if (streamId !== 0) {
        throw Http2Error.protocol('SETTINGS frame on non-zero stream', streamId);
      }
      const ack = (flags & FRAME_FLAG.ACK) !== 0;
      if (ack && payload.length !== 0) {
        throw Http2Error.frameSize('SETTINGS ACK must have empty payload');
      }
      return { ...base, ack, settings: ack ? [] : decodeSettingsPayload(payload) };
    }
    case FRAME_TYPE.PUSH_PROMISE: {
      if (streamId === 0) {
        throw Http2Error.protocol('PUSH_PROMISE frame on stream 0');
      }
      const { data, padding } = stripPadding(payload, flags, streamId, 'PUSH_PROMISE');
      if (data.length < 4) {
        throw Http2Error.frameSize('PUSH_PROMISE payload too short for promised stream id', streamId);
      }
      const promisedStreamId = data.readUInt32BE(0) & 0x7fffffff;
      if (promisedStreamId === 0) {
        throw Http2Error.protocol('PUSH_PROMISE promised stream id is 0', streamId);
      }
      return {
        ...base,
        promisedStreamId,
        headerBlockFragment: Buffer.from(data.subarray(4)),
        padding,
        endHeaders: (flags & FRAME_FLAG.END_HEADERS) !== 0,
      };
    }
    case FRAME_TYPE.PING: {
      if (streamId !== 0) {
        throw Http2Error.protocol('PING frame on non-zero stream', streamId);
      }
      if (payload.length !== 8) {
        throw Http2Error.frameSize(`PING frame length must be 8, got ${payload.length}`);
      }
      return {
        ...base,
        ack: (flags & FRAME_FLAG.ACK) !== 0,
        opaque: Buffer.from(payload),
      };
    }
    case FRAME_TYPE.GOAWAY: {
      if (streamId !== 0) {
        throw Http2Error.protocol('GOAWAY frame on non-zero stream', streamId);
      }
      if (payload.length < 8) {
        throw Http2Error.frameSize(`GOAWAY frame length must be at least 8, got ${payload.length}`);
      }
      return {
        ...base,
        lastStreamId: payload.readUInt32BE(0) & 0x7fffffff,
        errorCode: payload.readUInt32BE(4),
        debugData: Buffer.from(payload.subarray(8)),
      };
    }
    case FRAME_TYPE.WINDOW_UPDATE: {
      if (payload.length !== 4) {
        throw Http2Error.frameSize(
          `WINDOW_UPDATE frame length must be 4, got ${payload.length}`,
          streamId,
        );
      }
      const increment = payload.readUInt32BE(0) & 0x7fffffff;
      if (increment === 0) {
        throw new Http2Error(
          'WINDOW_UPDATE increment of 0',
          HTTP2_ERROR_CODES.PROTOCOL_ERROR,
          streamId,
        );
      }
      return { ...base, increment };
    }
    case FRAME_TYPE.CONTINUATION: {
      if (streamId === 0) {
        throw Http2Error.protocol('CONTINUATION frame on stream 0');
      }
      return {
        ...base,
        headerBlockFragment: Buffer.from(payload),
        endHeaders: (flags & FRAME_FLAG.END_HEADERS) !== 0,
      };
    }
    default:
      return { ...base, unknown: true };
  }
}

export function decodeFrame(buffer, offset = 0, options = {}) {
  const header = decodeFrameHeader(buffer, offset);
  const maxFrameSize = options.maxFrameSize ?? HTTP2_DEFAULT_MAX_FRAME_SIZE;
  if (header.length > maxFrameSize && options.enforceMaxFrameSize) {
    throw Http2Error.frameSize(
      `frame length ${header.length} exceeds MAX_FRAME_SIZE ${maxFrameSize}`,
      header.streamId,
    );
  }
  const start = offset + HTTP2_FRAME_HEADER_SIZE;
  const end = start + header.length;
  if (end > buffer.length) {
    throw Http2Error.frameSize('truncated HTTP/2 frame payload', header.streamId);
  }
  const payload = Buffer.from(buffer.subarray(start, end));
  const frame = parseFramePayload({ ...header, payload });
  return { frame, nextOffset: end, bytesConsumed: end - offset };
}

export class FrameDecoder {
  constructor(options = {}) {
    this.buffer = Buffer.alloc(0);
    this.maxFrameSize = options.maxFrameSize ?? HTTP2_DEFAULT_MAX_FRAME_SIZE;
    this.enforceMaxFrameSize = Boolean(options.enforceMaxFrameSize);
  }

  get bufferedBytes() {
    return this.buffer.length;
  }

  push(chunk) {
    const incoming = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    this.buffer = this.buffer.length === 0 ? incoming : Buffer.concat([this.buffer, incoming]);
    const frames = [];
    for (;;) {
      if (this.buffer.length < HTTP2_FRAME_HEADER_SIZE) {
        break;
      }
      const header = decodeFrameHeader(this.buffer, 0);
      if (this.enforceMaxFrameSize && header.length > this.maxFrameSize) {
        throw Http2Error.frameSize(
          `frame length ${header.length} exceeds MAX_FRAME_SIZE ${this.maxFrameSize}`,
          header.streamId,
        );
      }
      const total = HTTP2_FRAME_HEADER_SIZE + header.length;
      if (this.buffer.length < total) {
        break;
      }
      const { frame } = decodeFrame(this.buffer, 0, {
        maxFrameSize: this.maxFrameSize,
        enforceMaxFrameSize: this.enforceMaxFrameSize,
      });
      frames.push(frame);
      this.buffer = this.buffer.subarray(total);
    }
    return frames;
  }

  reset() {
    this.buffer = Buffer.alloc(0);
  }
}

export function buildDataFrame(streamId, data, options = {}) {
  validateStreamId(streamId);
  const body = Buffer.isBuffer(data) ? data : Buffer.from(String(data));
  const { payload, padded } = addPadding(body, options.padding ?? 0);
  let flags = 0;
  if (options.endStream) flags |= FRAME_FLAG.END_STREAM;
  if (padded) flags |= FRAME_FLAG.PADDED;
  return encodeFrame({ type: FRAME_TYPE.DATA, flags, streamId, payload });
}

export function buildHeadersFrame(streamId, headerBlock, options = {}) {
  validateStreamId(streamId);
  let body = Buffer.isBuffer(headerBlock) ? headerBlock : Buffer.from(headerBlock);
  let flags = 0;
  if (options.endStream) flags |= FRAME_FLAG.END_STREAM;
  if (options.endHeaders !== false) flags |= FRAME_FLAG.END_HEADERS;
  if (options.priority) {
    body = Buffer.concat([encodePriorityFields(options.priority), body]);
    flags |= FRAME_FLAG.PRIORITY;
  }
  const { payload, padded } = addPadding(body, options.padding ?? 0);
  if (padded) flags |= FRAME_FLAG.PADDED;
  return encodeFrame({ type: FRAME_TYPE.HEADERS, flags, streamId, payload });
}

export function buildContinuationFrame(streamId, fragment, options = {}) {
  validateStreamId(streamId);
  const flags = options.endHeaders === false ? 0 : FRAME_FLAG.END_HEADERS;
  return encodeFrame({
    type: FRAME_TYPE.CONTINUATION,
    flags,
    streamId,
    payload: Buffer.isBuffer(fragment) ? fragment : Buffer.from(fragment),
  });
}

export function buildPriorityFrame(streamId, priority) {
  validateStreamId(streamId);
  return encodeFrame({
    type: FRAME_TYPE.PRIORITY,
    flags: 0,
    streamId,
    payload: encodePriorityFields(priority),
  });
}

export function buildRstStreamFrame(streamId, errorCode = HTTP2_ERROR_CODES.CANCEL) {
  validateStreamId(streamId);
  const payload = Buffer.alloc(4);
  payload.writeUInt32BE(errorCode >>> 0, 0);
  return encodeFrame({ type: FRAME_TYPE.RST_STREAM, flags: 0, streamId, payload });
}

export function buildSettingsFrame(settingsOrEntries, options = {}) {
  if (options.ack) {
    return encodeFrame({
      type: FRAME_TYPE.SETTINGS,
      flags: FRAME_FLAG.ACK,
      streamId: 0,
      payload: Buffer.alloc(0),
    });
  }
  const payload = Buffer.isBuffer(settingsOrEntries)
    ? settingsOrEntries
    : encodeSettingsPayload(settingsOrEntries ?? {});
  return encodeFrame({ type: FRAME_TYPE.SETTINGS, flags: 0, streamId: 0, payload });
}

export function buildPushPromiseFrame(streamId, promisedStreamId, headerBlock, options = {}) {
  validateStreamId(streamId);
  validateStreamId(promisedStreamId);
  const idBuffer = Buffer.alloc(4);
  idBuffer.writeUInt32BE(promisedStreamId & 0x7fffffff, 0);
  const body = Buffer.concat([
    idBuffer,
    Buffer.isBuffer(headerBlock) ? headerBlock : Buffer.from(headerBlock),
  ]);
  const { payload, padded } = addPadding(body, options.padding ?? 0);
  let flags = 0;
  if (options.endHeaders !== false) flags |= FRAME_FLAG.END_HEADERS;
  if (padded) flags |= FRAME_FLAG.PADDED;
  return encodeFrame({ type: FRAME_TYPE.PUSH_PROMISE, flags, streamId, payload });
}

export function buildPingFrame(opaque = Buffer.alloc(8), options = {}) {
  const body = Buffer.isBuffer(opaque) ? opaque : Buffer.from(opaque);
  if (body.length !== 8) {
    throw Http2Error.frameSize(`PING opaque data must be 8 bytes, got ${body.length}`);
  }
  return encodeFrame({
    type: FRAME_TYPE.PING,
    flags: options.ack ? FRAME_FLAG.ACK : 0,
    streamId: 0,
    payload: body,
  });
}

export function buildGoawayFrame(lastStreamId, errorCode = 0, debugData = Buffer.alloc(0)) {
  validateStreamId(lastStreamId, { allowZero: true });
  const head = Buffer.alloc(8);
  head.writeUInt32BE(lastStreamId & 0x7fffffff, 0);
  head.writeUInt32BE(errorCode >>> 0, 4);
  const debug = Buffer.isBuffer(debugData) ? debugData : Buffer.from(String(debugData));
  return encodeFrame({
    type: FRAME_TYPE.GOAWAY,
    flags: 0,
    streamId: 0,
    payload: Buffer.concat([head, debug]),
  });
}

export function buildWindowUpdateFrame(streamId, increment) {
  validateStreamId(streamId, { allowZero: true });
  if (!Number.isInteger(increment) || increment <= 0 || increment > 0x7fffffff) {
    throw Http2Error.protocol(`WINDOW_UPDATE increment out of range: ${increment}`, streamId);
  }
  const payload = Buffer.alloc(4);
  payload.writeUInt32BE(increment, 0);
  return encodeFrame({ type: FRAME_TYPE.WINDOW_UPDATE, flags: 0, streamId, payload });
}

export function splitHeaderBlock(streamId, headerBlock, maxFrameSize, options = {}) {
  const block = Buffer.isBuffer(headerBlock) ? headerBlock : Buffer.from(headerBlock);
  if (block.length <= maxFrameSize) {
    return [buildHeadersFrame(streamId, block, { ...options, endHeaders: true })];
  }
  const frames = [];
  const first = block.subarray(0, maxFrameSize);
  frames.push(buildHeadersFrame(streamId, first, { ...options, endHeaders: false }));
  let offset = maxFrameSize;
  while (offset < block.length) {
    const chunk = block.subarray(offset, offset + maxFrameSize);
    offset += chunk.length;
    frames.push(
      buildContinuationFrame(streamId, chunk, { endHeaders: offset >= block.length }),
    );
  }
  return frames;
}
