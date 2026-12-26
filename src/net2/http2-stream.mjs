import { HTTP2_ERROR_CODES, Http2Error } from './errors.mjs';
import { FRAME_TYPE, HTTP2_MAX_STREAM_ID, isClientStreamId, isServerStreamId } from './http2-constants.mjs';

export const STREAM_STATE = Object.freeze({
  IDLE: 'idle',
  RESERVED_LOCAL: 'reserved (local)',
  RESERVED_REMOTE: 'reserved (remote)',
  OPEN: 'open',
  HALF_CLOSED_LOCAL: 'half-closed (local)',
  HALF_CLOSED_REMOTE: 'half-closed (remote)',
  CLOSED: 'closed',
});

const DATA_BEARING = new Set([
  FRAME_TYPE.DATA,
  FRAME_TYPE.HEADERS,
  FRAME_TYPE.PUSH_PROMISE,
  FRAME_TYPE.CONTINUATION,
]);

export class Http2Stream {
  constructor(streamId, options = {}) {
    if (!Number.isInteger(streamId) || streamId <= 0 || streamId > HTTP2_MAX_STREAM_ID) {
      throw Http2Error.protocol(`invalid stream id: ${streamId}`);
    }
    this.id = streamId;
    this.state = STREAM_STATE.IDLE;
    this.initiatedBy = options.initiatedBy ?? (isClientStreamId(streamId) ? 'client' : 'server');
    this.headersReceived = false;
    this.headersSent = false;
    this.trailersReceived = false;
    this.trailersSent = false;
    this.dataBytesReceived = 0;
    this.dataBytesSent = 0;
    this.resetErrorCode = null;
    this.createdAt = options.now ?? Date.now();
  }

  get isOpen() {
    return this.state === STREAM_STATE.OPEN;
  }

  get isClosed() {
    return this.state === STREAM_STATE.CLOSED;
  }

  get canSendData() {
    return this.state === STREAM_STATE.OPEN || this.state === STREAM_STATE.HALF_CLOSED_REMOTE;
  }

  get canReceiveData() {
    return this.state === STREAM_STATE.OPEN || this.state === STREAM_STATE.HALF_CLOSED_LOCAL;
  }

  transition(next) {
    const previous = this.state;
    this.state = next;
    return { streamId: this.id, from: previous, to: next };
  }

  sendHeaders({ endStream = false } = {}) {
    return this.applyFrame('send', FRAME_TYPE.HEADERS, { endStream });
  }

  receiveHeaders({ endStream = false } = {}) {
    return this.applyFrame('receive', FRAME_TYPE.HEADERS, { endStream });
  }

  sendData(bytes = 0, { endStream = false } = {}) {
    const result = this.applyFrame('send', FRAME_TYPE.DATA, { endStream });
    this.dataBytesSent += bytes;
    return result;
  }

  receiveData(bytes = 0, { endStream = false } = {}) {
    const result = this.applyFrame('receive', FRAME_TYPE.DATA, { endStream });
    this.dataBytesReceived += bytes;
    return result;
  }

  sendPushPromise() {
    return this.applyFrame('send', FRAME_TYPE.PUSH_PROMISE, {});
  }

  receivePushPromise() {
    return this.applyFrame('receive', FRAME_TYPE.PUSH_PROMISE, {});
  }

  reset(errorCode = HTTP2_ERROR_CODES.CANCEL, direction = 'send') {
    if (this.state === STREAM_STATE.IDLE) {
      throw Http2Error.protocol(`RST_STREAM on idle stream ${this.id}`, this.id);
    }
    this.resetErrorCode = errorCode;
    return this.transition(STREAM_STATE.CLOSED);
  }

  applyFrame(direction, frameType, options = {}) {
    const endStream = Boolean(options.endStream);
    const sending = direction === 'send';
    switch (this.state) {
      case STREAM_STATE.IDLE: {
        if (frameType === FRAME_TYPE.HEADERS) {
          if (sending) this.headersSent = true;
          else this.headersReceived = true;
          if (endStream) {
            return this.transition(
              sending ? STREAM_STATE.HALF_CLOSED_LOCAL : STREAM_STATE.HALF_CLOSED_REMOTE,
            );
          }
          return this.transition(STREAM_STATE.OPEN);
        }
        if (frameType === FRAME_TYPE.PUSH_PROMISE) {
          return this.transition(
            sending ? STREAM_STATE.RESERVED_LOCAL : STREAM_STATE.RESERVED_REMOTE,
          );
        }
        if (frameType === FRAME_TYPE.PRIORITY) {
          return { streamId: this.id, from: this.state, to: this.state };
        }
        throw Http2Error.protocol(
          `frame type 0x${frameType.toString(16)} on idle stream ${this.id}`,
          this.id,
        );
      }
      case STREAM_STATE.RESERVED_LOCAL: {
        if (!sending) {
          throw Http2Error.protocol(`frame received on reserved (local) stream ${this.id}`, this.id);
        }
        if (frameType === FRAME_TYPE.HEADERS) {
          this.headersSent = true;
          return this.transition(
            endStream ? STREAM_STATE.HALF_CLOSED_LOCAL : STREAM_STATE.HALF_CLOSED_REMOTE,
          );
        }
        if (frameType === FRAME_TYPE.RST_STREAM) {
          return this.transition(STREAM_STATE.CLOSED);
        }
        throw Http2Error.protocol(`invalid frame on reserved (local) stream ${this.id}`, this.id);
      }
      case STREAM_STATE.RESERVED_REMOTE: {
        if (sending && frameType !== FRAME_TYPE.PRIORITY && frameType !== FRAME_TYPE.RST_STREAM) {
          throw Http2Error.protocol(`frame sent on reserved (remote) stream ${this.id}`, this.id);
        }
        if (frameType === FRAME_TYPE.HEADERS && !sending) {
          this.headersReceived = true;
          return this.transition(
            endStream ? STREAM_STATE.HALF_CLOSED_REMOTE : STREAM_STATE.HALF_CLOSED_LOCAL,
          );
        }
        if (frameType === FRAME_TYPE.RST_STREAM || frameType === FRAME_TYPE.PRIORITY) {
          if (frameType === FRAME_TYPE.RST_STREAM) {
            return this.transition(STREAM_STATE.CLOSED);
          }
          return { streamId: this.id, from: this.state, to: this.state };
        }
        throw Http2Error.protocol(`invalid frame on reserved (remote) stream ${this.id}`, this.id);
      }
      case STREAM_STATE.OPEN: {
        if (frameType === FRAME_TYPE.RST_STREAM) {
          return this.transition(STREAM_STATE.CLOSED);
        }
        if (frameType === FRAME_TYPE.PRIORITY || frameType === FRAME_TYPE.WINDOW_UPDATE) {
          return { streamId: this.id, from: this.state, to: this.state };
        }
        if (frameType === FRAME_TYPE.HEADERS) {
          if (sending) {
            this.trailersSent = this.headersSent;
            this.headersSent = true;
          } else {
            this.trailersReceived = this.headersReceived;
            this.headersReceived = true;
          }
        }
        if (DATA_BEARING.has(frameType) && endStream) {
          return this.transition(
            sending ? STREAM_STATE.HALF_CLOSED_LOCAL : STREAM_STATE.HALF_CLOSED_REMOTE,
          );
        }
        if (DATA_BEARING.has(frameType)) {
          return { streamId: this.id, from: this.state, to: this.state };
        }
        throw Http2Error.protocol(
          `frame type 0x${frameType.toString(16)} not allowed on open stream ${this.id}`,
          this.id,
        );
      }
      case STREAM_STATE.HALF_CLOSED_LOCAL: {
        if (sending && frameType !== FRAME_TYPE.PRIORITY && frameType !== FRAME_TYPE.RST_STREAM && frameType !== FRAME_TYPE.WINDOW_UPDATE) {
          throw Http2Error.streamClosed(
            `sending on half-closed (local) stream ${this.id}`,
            this.id,
          );
        }
        if (frameType === FRAME_TYPE.RST_STREAM) {
          return this.transition(STREAM_STATE.CLOSED);
        }
        if (!sending && DATA_BEARING.has(frameType) && endStream) {
          return this.transition(STREAM_STATE.CLOSED);
        }
        if (frameType === FRAME_TYPE.PRIORITY || frameType === FRAME_TYPE.WINDOW_UPDATE) {
          return { streamId: this.id, from: this.state, to: this.state };
        }
        if (!sending && DATA_BEARING.has(frameType)) {
          return { streamId: this.id, from: this.state, to: this.state };
        }
        throw Http2Error.protocol(`invalid frame on half-closed (local) stream ${this.id}`, this.id);
      }
      case STREAM_STATE.HALF_CLOSED_REMOTE: {
        if (!sending && frameType !== FRAME_TYPE.PRIORITY && frameType !== FRAME_TYPE.RST_STREAM && frameType !== FRAME_TYPE.WINDOW_UPDATE) {
          throw Http2Error.streamClosed(
            `receiving on half-closed (remote) stream ${this.id}`,
            this.id,
          );
        }
        if (frameType === FRAME_TYPE.RST_STREAM) {
          return this.transition(STREAM_STATE.CLOSED);
        }
        if (sending && DATA_BEARING.has(frameType) && endStream) {
          return this.transition(STREAM_STATE.CLOSED);
        }
        if (frameType === FRAME_TYPE.PRIORITY || frameType === FRAME_TYPE.WINDOW_UPDATE) {
          return { streamId: this.id, from: this.state, to: this.state };
        }
        if (sending && DATA_BEARING.has(frameType)) {
          return { streamId: this.id, from: this.state, to: this.state };
        }
        throw Http2Error.protocol(`invalid frame on half-closed (remote) stream ${this.id}`, this.id);
      }
      case STREAM_STATE.CLOSED: {
        if (
          frameType === FRAME_TYPE.PRIORITY ||
          frameType === FRAME_TYPE.WINDOW_UPDATE ||
          frameType === FRAME_TYPE.RST_STREAM
        ) {
          return { streamId: this.id, from: this.state, to: this.state };
        }
        throw Http2Error.streamClosed(`frame on closed stream ${this.id}`, this.id);
      }
      default:
        throw Http2Error.protocol(`unknown stream state ${this.state}`, this.id);
    }
  }

  snapshot() {
    return {
      id: this.id,
      state: this.state,
      initiatedBy: this.initiatedBy,
      headersSent: this.headersSent,
      headersReceived: this.headersReceived,
      dataBytesSent: this.dataBytesSent,
      dataBytesReceived: this.dataBytesReceived,
      resetErrorCode: this.resetErrorCode,
    };
  }
}

export class StreamManager {
  constructor(role = 'client', options = {}) {
    if (role !== 'client' && role !== 'server') {
      throw Http2Error.protocol(`role must be client or server, got ${role}`);
    }
    this.role = role;
    this.nextLocalId = role === 'client' ? 1 : 2;
    this.highestRemoteId = 0;
    this.highestLocalId = 0;
    this.streams = new Map();
    this.maxConcurrentRemote = options.maxConcurrentStreams ?? Infinity;
    this.recentlyClosedLimit = options.recentlyClosedLimit ?? 128;
    this.closedOrder = [];
  }

  allocateLocal() {
    if (this.nextLocalId > HTTP2_MAX_STREAM_ID) {
      throw Http2Error.protocol('stream id space exhausted; send GOAWAY');
    }
    const stream = new Http2Stream(this.nextLocalId, { initiatedBy: this.role });
    this.highestLocalId = this.nextLocalId;
    this.nextLocalId += 2;
    this.streams.set(stream.id, stream);
    return stream;
  }

  openRemote(streamId) {
    const expectedParity = this.role === 'client' ? isServerStreamId(streamId) : isClientStreamId(streamId);
    if (!expectedParity) {
      throw Http2Error.protocol(
        `peer opened stream ${streamId} with wrong parity for a ${this.role}`,
        streamId,
      );
    }
    if (streamId <= this.highestRemoteId && !this.streams.has(streamId)) {
      throw Http2Error.protocol(
        `peer reused idle stream id ${streamId} at or below highest ${this.highestRemoteId}`,
        streamId,
      );
    }
    if (this.activeRemoteCount() >= this.maxConcurrentRemote) {
      throw new Http2Error(
        `MAX_CONCURRENT_STREAMS exceeded by stream ${streamId}`,
        HTTP2_ERROR_CODES.REFUSED_STREAM,
        streamId,
      );
    }
    this.highestRemoteId = Math.max(this.highestRemoteId, streamId);
    if (!this.streams.has(streamId)) {
      const peerRole = this.role === 'client' ? 'server' : 'client';
      this.streams.set(streamId, new Http2Stream(streamId, { initiatedBy: peerRole }));
    }
    return this.streams.get(streamId);
  }

  get(streamId) {
    return this.streams.get(streamId) ?? null;
  }

  getOrCreateIdle(streamId) {
    if (!this.streams.has(streamId)) {
      this.streams.set(streamId, new Http2Stream(streamId));
    }
    return this.streams.get(streamId);
  }

  isIdle(streamId) {
    const stream = this.streams.get(streamId);
    if (stream) {
      return stream.state === STREAM_STATE.IDLE;
    }
    const localParity = this.role === 'client' ? isClientStreamId(streamId) : isServerStreamId(streamId);
    if (localParity) {
      return streamId >= this.nextLocalId;
    }
    return streamId > this.highestRemoteId;
  }

  activeCount() {
    let count = 0;
    for (const stream of this.streams.values()) {
      if (stream.state === STREAM_STATE.OPEN || stream.state.startsWith('half-closed')) {
        count += 1;
      }
    }
    return count;
  }

  activeRemoteCount() {
    let count = 0;
    for (const stream of this.streams.values()) {
      if (stream.initiatedBy !== this.role && stream.state !== STREAM_STATE.IDLE && stream.state !== STREAM_STATE.CLOSED) {
        count += 1;
      }
    }
    return count;
  }

  noteClosed(streamId) {
    this.closedOrder.push(streamId);
    while (this.closedOrder.length > this.recentlyClosedLimit) {
      const evicted = this.closedOrder.shift();
      const stream = this.streams.get(evicted);
      if (stream && stream.state === STREAM_STATE.CLOSED) {
        this.streams.delete(evicted);
      }
    }
  }

  snapshot() {
    return {
      role: this.role,
      nextLocalId: this.nextLocalId,
      highestRemoteId: this.highestRemoteId,
      highestLocalId: this.highestLocalId,
      active: this.activeCount(),
      streams: [...this.streams.values()].map((stream) => stream.snapshot()),
    };
  }
}
