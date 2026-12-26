export class FlowError extends Error {
  constructor(message, code = "FLOW_CONTROL_ERROR") {
    super(message);
    this.name = "FlowError";
    this.code = code;
  }
}
export class FlowWindow {
  constructor(initial = 65536, options = {}) {
    this.limit = initial;
    this.consumed = 0;
    this.highestReceived = 0;
    this.maxWindow = options.maxWindow || 16777216;
    this.autoTune = options.autoTune !== false;
    this.lastUpdateAt = 0;
    this.updateCount = 0;
    this.blockedCount = 0;
  }
  get available() {
    return Math.max(0, this.limit - this.consumed);
  }
  get windowSize() {
    return this.limit - this.consumed + this.consumed;
  }
  canSend(bytes) {
    return bytes <= this.available;
  }
  consume(bytes) {
    if (bytes < 0) throw new FlowError("negative consume");
    if (bytes > this.available) {
      this.blockedCount++;
      throw new FlowError("flow window exceeded");
    }
    this.consumed += bytes;
    return this.available;
  }
  tryConsume(bytes) {
    if (!this.canSend(bytes)) {
      this.blockedCount++;
      return false;
    }
    this.consumed += bytes;
    return true;
  }
  extendTo(newLimit) {
    if (newLimit > this.limit) {
      this.limit = Math.min(newLimit, this.consumed + this.maxWindow);
      this.updateCount++;
    }
    return this.limit;
  }
  extendBy(bytes) {
    return this.extendTo(this.limit + bytes);
  }
  onReceived(offsetEnd) {
    if (offsetEnd > this.limit) throw new FlowError("received beyond flow limit");
    if (offsetEnd > this.highestReceived) this.highestReceived = offsetEnd;
  }
  shouldUpdate(consumedByApp) {
    const remaining = this.limit - consumedByApp;
    return remaining < (this.limit - this.consumed) / 2 || remaining < 16384;
  }
  computeUpdate(consumedByApp, now = 0, rttMs = 0) {
    let window = Math.max(65536, this.limit - this.consumed);
    if (this.autoTune && rttMs > 0 && now > this.lastUpdateAt) {
      const elapsed = now - this.lastUpdateAt;
      if (elapsed < rttMs * 2) window = Math.min(this.maxWindow, window * 2);
    }
    this.lastUpdateAt = now;
    return consumedByApp + window;
  }
  snapshot() {
    return { limit: this.limit, consumed: this.consumed, available: this.available, highestReceived: this.highestReceived, blockedCount: this.blockedCount, updateCount: this.updateCount };
  }
}
export class ConnectionFlowController {
  constructor(options = {}) {
    this.sendWindow = new FlowWindow(options.initialMaxData || 1048576, options);
    this.recvWindow = new FlowWindow(options.initialMaxData || 1048576, options);
    this.streamSendWindows = new Map();
    this.streamRecvWindows = new Map();
    this.initialStreamWindow = options.initialMaxStreamData || 65536;
    this.recvConsumedByApp = 0;
    this.streamRecvConsumed = new Map();
    this.blockedEvents = [];
  }
  streamSendWindow(streamId) {
    let window = this.streamSendWindows.get(streamId);
    if (!window) {
      window = new FlowWindow(this.initialStreamWindow);
      this.streamSendWindows.set(streamId, window);
    }
    return window;
  }
  streamRecvWindow(streamId) {
    let window = this.streamRecvWindows.get(streamId);
    if (!window) {
      window = new FlowWindow(this.initialStreamWindow);
      this.streamRecvWindows.set(streamId, window);
    }
    return window;
  }
  sendAllowance(streamId) {
    return Math.min(this.sendWindow.available, this.streamSendWindow(streamId).available);
  }
  canSend(streamId, bytes) {
    return bytes <= this.sendAllowance(streamId);
  }
  consumeSend(streamId, bytes) {
    if (!this.canSend(streamId, bytes)) {
      this.blockedEvents.push({ streamId, bytes, at: this.blockedEvents.length });
      throw new FlowError("send blocked by flow control");
    }
    this.sendWindow.consume(bytes);
    this.streamSendWindow(streamId).consume(bytes);
    return this.sendAllowance(streamId);
  }
  tryConsumeSend(streamId, bytes) {
    if (!this.canSend(streamId, bytes)) return false;
    this.sendWindow.consume(bytes);
    this.streamSendWindow(streamId).consume(bytes);
    return true;
  }
  onStreamDataReceived(streamId, offset, length) {
    const end = offset + length;
    this.streamRecvWindow(streamId).onReceived(end);
    this.recvWindow.onReceived(Math.max(this.recvWindow.highestReceived, this.totalReceivedEstimate()));
    return end;
  }
  totalReceivedEstimate() {
    let total = 0;
    for (const window of this.streamRecvWindows.values()) total += window.highestReceived;
    return total;
  }
  onAppConsumed(streamId, bytes, now = 0, rttMs = 0) {
    this.recvConsumedByApp += bytes;
    const previous = this.streamRecvConsumed.get(streamId) || 0;
    const consumed = previous + bytes;
    this.streamRecvConsumed.set(streamId, consumed);
    const updates = [];
    const streamWindow = this.streamRecvWindow(streamId);
    if (streamWindow.shouldUpdate(consumed)) {
      const maximum = streamWindow.computeUpdate(consumed, now, rttMs);
      streamWindow.extendTo(maximum);
      updates.push({ kind: "MAX_STREAM_DATA", streamId, maximum });
    }
    if (this.recvWindow.shouldUpdate(this.recvConsumedByApp)) {
      const maximum = this.recvWindow.computeUpdate(this.recvConsumedByApp, now, rttMs);
      this.recvWindow.extendTo(maximum);
      updates.push({ kind: "MAX_DATA", maximum });
    }
    return updates;
  }
  onMaxData(maximum) {
    return this.sendWindow.extendTo(maximum);
  }
  onMaxStreamData(streamId, maximum) {
    return this.streamSendWindow(streamId).extendTo(maximum);
  }
  isConnectionBlocked() {
    return this.sendWindow.available === 0;
  }
  isStreamBlocked(streamId) {
    return this.streamSendWindow(streamId).available === 0;
  }
  blockedFrames() {
    const frames = [];
    if (this.isConnectionBlocked()) frames.push({ kind: "DATA_BLOCKED", limit: this.sendWindow.limit });
    for (const [streamId, window] of this.streamSendWindows) {
      if (window.available === 0) frames.push({ kind: "STREAM_DATA_BLOCKED", streamId, limit: window.limit });
    }
    return frames;
  }
  forgetStream(streamId) {
    this.streamSendWindows.delete(streamId);
    this.streamRecvWindows.delete(streamId);
    this.streamRecvConsumed.delete(streamId);
  }
  snapshot() {
    return {
      send: this.sendWindow.snapshot(),
      recv: this.recvWindow.snapshot(),
      streams: this.streamSendWindows.size,
      blockedEvents: this.blockedEvents.length,
    };
  }
}
export class StreamCreditScheduler {
  constructor() {
    this.credits = new Map();
    this.deficit = new Map();
    this.quantum = 1200;
  }
  addCredit(streamId, bytes) {
    this.credits.set(streamId, (this.credits.get(streamId) || 0) + bytes);
  }
  creditFor(streamId) {
    return this.credits.get(streamId) || 0;
  }
  allocate(streamIds, totalBudget) {
    const allocations = new Map();
    let remaining = totalBudget;
    const active = streamIds.filter((id) => this.creditFor(id) > 0);
    if (active.length === 0) return allocations;
    let rounds = 0;
    while (remaining > 0 && rounds < 1000) {
      let progressed = false;
      for (const id of active) {
        if (remaining <= 0) break;
        const deficit = (this.deficit.get(id) || 0) + this.quantum;
        const grant = Math.min(deficit, this.creditFor(id), remaining);
        if (grant > 0) {
          allocations.set(id, (allocations.get(id) || 0) + grant);
          this.credits.set(id, this.creditFor(id) - grant);
          this.deficit.set(id, deficit - grant);
          remaining -= grant;
          progressed = true;
        } else {
          this.deficit.set(id, deficit);
        }
      }
      if (!progressed) break;
      rounds++;
    }
    return allocations;
  }
  reset(streamId) {
    this.credits.delete(streamId);
    this.deficit.delete(streamId);
  }
  totalCredit() {
    let total = 0;
    for (const value of this.credits.values()) total += value;
    return total;
  }
}
export function initialTransportFlowDefaults() {
  return {
    initialMaxData: 1048576,
    initialMaxStreamDataBidiLocal: 262144,
    initialMaxStreamDataBidiRemote: 262144,
    initialMaxStreamDataUni: 262144,
    initialMaxStreamsBidi: 100,
    initialMaxStreamsUni: 100,
  };
}
export function validateFlowLimits(limits) {
  const errors = [];
  for (const [key, value] of Object.entries(limits)) {
    if (typeof value !== "number" || value < 0) errors.push(key + " must be non-negative number");
    if (value > 4611686018427387903) errors.push(key + " too large");
  }
  return errors;
}
export function windowUpdateThreshold(windowSize) {
  return Math.floor(windowSize / 2);
}
export function bandwidthDelayProduct(bandwidthBytesPerSec, rttMs) {
  return Math.floor(bandwidthBytesPerSec * rttMs / 1000);
}
export function recommendedWindow(bandwidthBytesPerSec, rttMs, minWindow = 65536, maxWindow = 16777216) {
  const bdp = bandwidthDelayProduct(bandwidthBytesPerSec, rttMs);
  return Math.max(minWindow, Math.min(maxWindow, bdp * 2));
}
