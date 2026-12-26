import { HTTP2_ERROR_CODES, Http2Error } from './errors.mjs';
import { HTTP2_DEFAULT_INITIAL_WINDOW, HTTP2_MAX_WINDOW } from './http2-constants.mjs';

export class FlowWindow {
  constructor(initialSize = HTTP2_DEFAULT_INITIAL_WINDOW, streamId = 0) {
    if (!Number.isInteger(initialSize) || initialSize < 0 || initialSize > HTTP2_MAX_WINDOW) {
      throw Http2Error.flowControl(`invalid initial window size: ${initialSize}`, streamId);
    }
    this.streamId = streamId;
    this.initialSize = initialSize;
    this.available = initialSize;
    this.consumedTotal = 0;
    this.grantedTotal = 0;
  }

  get isExhausted() {
    return this.available <= 0;
  }

  canSend(bytes) {
    return bytes >= 0 && bytes <= this.available;
  }

  consume(bytes) {
    if (!Number.isInteger(bytes) || bytes < 0) {
      throw Http2Error.flowControl(`cannot consume ${bytes} window bytes`, this.streamId);
    }
    if (bytes > this.available) {
      throw Http2Error.flowControl(
        `flow-control window exceeded on stream ${this.streamId}: need ${bytes}, have ${this.available}`,
        this.streamId,
      );
    }
    this.available -= bytes;
    this.consumedTotal += bytes;
    return this.available;
  }

  tryConsume(bytes) {
    const allowed = Math.max(0, Math.min(bytes, this.available));
    this.available -= allowed;
    this.consumedTotal += allowed;
    return allowed;
  }

  increase(increment) {
    if (!Number.isInteger(increment) || increment <= 0 || increment > HTTP2_MAX_WINDOW) {
      throw Http2Error.flowControl(
        `WINDOW_UPDATE increment must be 1..2^31-1, got ${increment}`,
        this.streamId,
      );
    }
    if (this.available + increment > HTTP2_MAX_WINDOW) {
      throw Http2Error.flowControl(
        `flow-control window overflow on stream ${this.streamId}`,
        this.streamId,
      );
    }
    this.available += increment;
    this.grantedTotal += increment;
    return this.available;
  }

  applyInitialWindowChange(newInitialSize) {
    if (!Number.isInteger(newInitialSize) || newInitialSize < 0 || newInitialSize > HTTP2_MAX_WINDOW) {
      throw new Http2Error(
        `INITIAL_WINDOW_SIZE out of range: ${newInitialSize}`,
        HTTP2_ERROR_CODES.FLOW_CONTROL_ERROR,
        0,
      );
    }
    const delta = newInitialSize - this.initialSize;
    this.initialSize = newInitialSize;
    this.available += delta;
    if (this.available > HTTP2_MAX_WINDOW) {
      throw Http2Error.flowControl(
        `flow-control window overflow after INITIAL_WINDOW_SIZE change on stream ${this.streamId}`,
        this.streamId,
      );
    }
    return delta;
  }

  snapshot() {
    return {
      streamId: this.streamId,
      initialSize: this.initialSize,
      available: this.available,
      consumedTotal: this.consumedTotal,
      grantedTotal: this.grantedTotal,
    };
  }
}

export class FlowController {
  constructor(options = {}) {
    this.connectionSend = new FlowWindow(options.connectionWindow ?? HTTP2_DEFAULT_INITIAL_WINDOW, 0);
    this.connectionReceive = new FlowWindow(options.connectionWindow ?? HTTP2_DEFAULT_INITIAL_WINDOW, 0);
    this.sendInitial = options.sendInitialWindow ?? HTTP2_DEFAULT_INITIAL_WINDOW;
    this.receiveInitial = options.receiveInitialWindow ?? HTTP2_DEFAULT_INITIAL_WINDOW;
    this.sendWindows = new Map();
    this.receiveWindows = new Map();
  }

  sendWindow(streamId) {
    if (!this.sendWindows.has(streamId)) {
      this.sendWindows.set(streamId, new FlowWindow(this.sendInitial, streamId));
    }
    return this.sendWindows.get(streamId);
  }

  receiveWindow(streamId) {
    if (!this.receiveWindows.has(streamId)) {
      this.receiveWindows.set(streamId, new FlowWindow(this.receiveInitial, streamId));
    }
    return this.receiveWindows.get(streamId);
  }

  availableToSend(streamId) {
    return Math.max(
      0,
      Math.min(this.connectionSend.available, this.sendWindow(streamId).available),
    );
  }

  consumeSend(streamId, bytes) {
    if (bytes > this.availableToSend(streamId)) {
      throw Http2Error.flowControl(
        `cannot send ${bytes} bytes on stream ${streamId}; window allows ${this.availableToSend(streamId)}`,
        streamId,
      );
    }
    this.connectionSend.consume(bytes);
    this.sendWindow(streamId).consume(bytes);
    return this.availableToSend(streamId);
  }

  consumeReceive(streamId, bytes) {
    if (bytes > this.connectionReceive.available || bytes > this.receiveWindow(streamId).available) {
      throw Http2Error.flowControl(
        `peer exceeded flow-control window on stream ${streamId} with ${bytes} bytes`,
        streamId,
      );
    }
    this.connectionReceive.consume(bytes);
    this.receiveWindow(streamId).consume(bytes);
    return bytes;
  }

  grantSend(streamId, increment) {
    if (streamId === 0) {
      return this.connectionSend.increase(increment);
    }
    return this.sendWindow(streamId).increase(increment);
  }

  grantReceive(streamId, increment) {
    if (streamId === 0) {
      return this.connectionReceive.increase(increment);
    }
    return this.receiveWindow(streamId).increase(increment);
  }

  setSendInitialWindow(newSize) {
    const deltas = [];
    for (const window of this.sendWindows.values()) {
      deltas.push({ streamId: window.streamId, delta: window.applyInitialWindowChange(newSize) });
    }
    this.sendInitial = newSize;
    return deltas;
  }

  setReceiveInitialWindow(newSize) {
    const deltas = [];
    for (const window of this.receiveWindows.values()) {
      deltas.push({ streamId: window.streamId, delta: window.applyInitialWindowChange(newSize) });
    }
    this.receiveInitial = newSize;
    return deltas;
  }

  planDataFrames(streamId, totalBytes, maxFrameSize, paddingPerFrame = 0) {
    if (!Number.isInteger(totalBytes) || totalBytes < 0) {
      throw Http2Error.flowControl(`invalid DATA size: ${totalBytes}`, streamId);
    }
    if (!Number.isInteger(maxFrameSize) || maxFrameSize <= 0) {
      throw Http2Error.protocol(`invalid max frame size: ${maxFrameSize}`);
    }
    const chunks = [];
    let remaining = totalBytes;
    let windowLeft = this.availableToSend(streamId);
    while (remaining > 0) {
      const overhead = paddingPerFrame > 0 ? paddingPerFrame + 1 : 0;
      const capacity = Math.min(maxFrameSize - overhead, windowLeft - overhead);
      if (capacity <= 0) {
        break;
      }
      const size = Math.min(remaining, capacity);
      chunks.push({ dataBytes: size, padding: paddingPerFrame, flowBytes: size + overhead });
      remaining -= size;
      windowLeft -= size + overhead;
    }
    return { chunks, remaining, blocked: remaining > 0 };
  }

  removeStream(streamId) {
    this.sendWindows.delete(streamId);
    this.receiveWindows.delete(streamId);
  }

  snapshot() {
    return {
      connectionSend: this.connectionSend.snapshot(),
      connectionReceive: this.connectionReceive.snapshot(),
      sendInitial: this.sendInitial,
      receiveInitial: this.receiveInitial,
      streams: [...this.sendWindows.keys()].map((streamId) => ({
        streamId,
        send: this.sendWindow(streamId).snapshot(),
        receive: this.receiveWindow(streamId).snapshot(),
      })),
    };
  }
}
