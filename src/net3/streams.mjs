import { concatBytes } from "./bytes.mjs";
export const StreamDirection = Object.freeze({ BIDI: "bidi", UNI: "uni" });
export const SendState = Object.freeze({
  READY: "ready", SEND: "send", DATA_SENT: "data-sent", DATA_RECVD: "data-recvd",
  RESET_SENT: "reset-sent", RESET_RECVD: "reset-recvd",
});
export const RecvState = Object.freeze({
  RECV: "recv", SIZE_KNOWN: "size-known", DATA_RECVD: "data-recvd", DATA_READ: "data-read",
  RESET_RECVD: "reset-recvd", RESET_READ: "reset-read",
});
export class StreamError extends Error {
  constructor(message, code = "STREAM_ERROR") {
    super(message);
    this.name = "StreamError";
    this.code = code;
  }
}
export function streamInitiator(id) {
  return (id & 1) === 0 ? "client" : "server";
}
export function streamDirection(id) {
  return (id & 2) === 0 ? StreamDirection.BIDI : StreamDirection.UNI;
}
export function makeStreamId(index, initiator, direction) {
  let id = index * 4;
  if (initiator === "server") id |= 1;
  if (direction === StreamDirection.UNI) id |= 2;
  return id;
}
export function streamIndex(id) {
  return Math.floor(id / 4);
}
export class ReassemblyBuffer {
  constructor() {
    this.chunks = new Map();
    this.readOffset = 0;
    this.highestOffset = 0;
    this.finalSize = null;
    this.bufferedBytes = 0;
  }
  insert(offset, data, fin = false) {
    if (offset < 0) throw new StreamError("negative stream offset");
    if (this.finalSize !== null && offset + data.length > this.finalSize) {
      throw new StreamError("data beyond final size", "FINAL_SIZE_ERROR");
    }
    if (fin) this.setFinalSize(offset + data.length);
    if (data.length === 0) return 0;
    const end = offset + data.length;
    if (end <= this.readOffset) return 0;
    let stored = 0;
    const existing = this.chunks.get(offset);
    if (!existing || existing.length < data.length) {
      if (existing) this.bufferedBytes -= existing.length;
      this.chunks.set(offset, data.slice());
      this.bufferedBytes += data.length;
      stored = data.length;
    }
    if (end > this.highestOffset) this.highestOffset = end;
    return stored;
  }
  setFinalSize(size) {
    if (this.finalSize !== null && this.finalSize !== size) {
      throw new StreamError("conflicting final size", "FINAL_SIZE_ERROR");
    }
    if (size < this.highestOffset) throw new StreamError("final size below received", "FINAL_SIZE_ERROR");
    this.finalSize = size;
  }
  contiguousLength() {
    let cursor = this.readOffset;
    let advanced = true;
    while (advanced) {
      advanced = false;
      for (const [offset, data] of this.chunks) {
        if (offset <= cursor && offset + data.length > cursor) {
          cursor = offset + data.length;
          advanced = true;
        }
      }
    }
    return cursor - this.readOffset;
  }
  read(maxBytes = Infinity) {
    const available = Math.min(this.contiguousLength(), maxBytes);
    if (available <= 0) return new Uint8Array(0);
    const out = new Uint8Array(available);
    let cursor = this.readOffset;
    while (cursor < this.readOffset + available) {
      let progressed = false;
      for (const [offset, data] of this.chunks) {
        if (offset <= cursor && offset + data.length > cursor) {
          const startInChunk = cursor - offset;
          const take = Math.min(data.length - startInChunk, this.readOffset + available - cursor);
          out.set(data.slice(startInChunk, startInChunk + take), cursor - this.readOffset);
          cursor += take;
          progressed = true;
        }
      }
      if (!progressed) break;
    }
    this.readOffset += available;
    this.prune();
    return out;
  }
  prune() {
    for (const [offset, data] of [...this.chunks]) {
      if (offset + data.length <= this.readOffset) {
        this.chunks.delete(offset);
        this.bufferedBytes -= data.length;
      }
    }
  }
  get complete() {
    return this.finalSize !== null && this.readOffset >= this.finalSize;
  }
  get fullyReceived() {
    return this.finalSize !== null && this.contiguousLength() + this.readOffset >= this.finalSize;
  }
  gaps() {
    const intervals = [...this.chunks.entries()].map(([o, d]) => [o, o + d.length]).sort((a, b) => a[0] - b[0]);
    const gaps = [];
    let cursor = this.readOffset;
    for (const [start, end] of intervals) {
      if (start > cursor) gaps.push({ start: cursor, end: start });
      if (end > cursor) cursor = end;
    }
    if (this.finalSize !== null && cursor < this.finalSize) gaps.push({ start: cursor, end: this.finalSize });
    return gaps;
  }
  reset() {
    this.chunks.clear();
    this.bufferedBytes = 0;
  }
}
export class Stream {
  constructor(id, options = {}) {
    this.id = id;
    this.initiator = streamInitiator(id);
    this.direction = streamDirection(id);
    this.priority = options.priority === undefined ? 4 : options.priority;
    this.sendState = SendState.READY;
    this.recvState = RecvState.RECV;
    this.sendOffset = 0;
    this.sendBuffer = [];
    this.sendBuffered = 0;
    this.ackedOffset = 0;
    this.finalSizeSent = null;
    this.resetErrorCode = null;
    this.stopSendingErrorCode = null;
    this.reassembly = new ReassemblyBuffer();
    this.maxSendData = options.maxSendData === undefined ? 65536 : options.maxSendData;
    this.maxRecvData = options.maxRecvData === undefined ? 65536 : options.maxRecvData;
    this.bytesSent = 0;
    this.bytesReceived = 0;
    this.createdAt = options.now || 0;
    this.lastActivityAt = this.createdAt;
  }
  get readable() {
    return this.reassembly.contiguousLength() > 0 || this.reassembly.complete;
  }
  get writable() {
    return this.sendState === SendState.READY || this.sendState === SendState.SEND;
  }
  get sendWindowAvailable() {
    return Math.max(0, this.maxSendData - this.sendOffset);
  }
  queueData(data, fin = false) {
    if (!this.writable) throw new StreamError("stream not writable in state " + this.sendState);
    if (this.finalSizeSent !== null) throw new StreamError("data after FIN");
    this.sendBuffer.push({ data: data.slice(), fin });
    this.sendBuffered += data.length;
    if (fin) this.finalSizeSent = this.sendOffset + this.sendBuffered;
    return this.sendBuffered;
  }
  takeSendChunk(maxBytes) {
    if (this.sendBuffer.length === 0) return null;
    const allowed = Math.min(maxBytes, this.sendWindowAvailable);
    const head = this.sendBuffer[0];
    if (allowed <= 0 && head.data.length > 0) return null;
    if (head.data.length === 0 && head.fin) {
      this.sendBuffer.shift();
      this.sendState = SendState.DATA_SENT;
      return { streamId: this.id, offset: this.sendOffset, data: new Uint8Array(0), fin: true };
    }
    const take = Math.min(allowed, head.data.length);
    const data = head.data.slice(0, take);
    const fin = head.fin && take === head.data.length;
    if (take === head.data.length) this.sendBuffer.shift();
    else head.data = head.data.slice(take);
    const offset = this.sendOffset;
    this.sendOffset += take;
    this.sendBuffered -= take;
    this.bytesSent += take;
    this.sendState = fin ? SendState.DATA_SENT : SendState.SEND;
    return { streamId: this.id, offset, data, fin };
  }
  requeueChunk(chunk) {
    this.sendBuffer.unshift({ data: chunk.data.slice(), fin: chunk.fin });
    this.sendBuffered += chunk.data.length;
    this.sendOffset = Math.min(this.sendOffset, chunk.offset);
    if (this.sendState === SendState.DATA_SENT) this.sendState = SendState.SEND;
  }
  markAcked(upToOffset) {
    if (upToOffset > this.ackedOffset) this.ackedOffset = upToOffset;
    if (this.finalSizeSent !== null && this.ackedOffset >= this.finalSizeSent) {
      this.sendState = SendState.DATA_RECVD;
    }
  }
  receive(offset, data, fin = false, now = 0) {
    if (this.recvState === RecvState.RESET_RECVD || this.recvState === RecvState.RESET_READ) {
      throw new StreamError("data on reset stream");
    }
    if (offset + data.length > this.maxRecvData) {
      throw new StreamError("stream flow control exceeded", "FLOW_CONTROL_ERROR");
    }
    const stored = this.reassembly.insert(offset, data, fin);
    this.bytesReceived += stored;
    this.lastActivityAt = now;
    if (fin) this.recvState = this.reassembly.fullyReceived ? RecvState.DATA_RECVD : RecvState.SIZE_KNOWN;
    if (this.reassembly.complete) this.recvState = RecvState.DATA_READ;
    return stored;
  }
  read(maxBytes = Infinity) {
    const data = this.reassembly.read(maxBytes);
    if (this.reassembly.complete) this.recvState = RecvState.DATA_READ;
    return data;
  }
  reset(errorCode = 0) {
    this.resetErrorCode = errorCode;
    this.sendState = SendState.RESET_SENT;
    this.sendBuffer = [];
    this.sendBuffered = 0;
    if (this.finalSizeSent === null) this.finalSizeSent = this.sendOffset;
    return { streamId: this.id, errorCode, finalSize: this.finalSizeSent };
  }
  onReset(errorCode, finalSize) {
    this.resetErrorCode = errorCode;
    this.reassembly.setFinalSize(finalSize);
    this.recvState = RecvState.RESET_RECVD;
    this.reassembly.reset();
  }
  onStopSending(errorCode) {
    this.stopSendingErrorCode = errorCode;
    return this.reset(errorCode);
  }
  extendMaxSendData(maximum) {
    if (maximum > this.maxSendData) this.maxSendData = maximum;
    return this.maxSendData;
  }
  extendMaxRecvData(maximum) {
    if (maximum > this.maxRecvData) this.maxRecvData = maximum;
    return this.maxRecvData;
  }
  isComplete() {
    const sendDone = [SendState.DATA_RECVD, SendState.RESET_RECVD, SendState.RESET_SENT].includes(this.sendState);
    const recvDone = [RecvState.DATA_READ, RecvState.RESET_READ, RecvState.RESET_RECVD].includes(this.recvState);
    if (this.direction === StreamDirection.UNI) return sendDone || recvDone;
    return sendDone && recvDone;
  }
  snapshot() {
    return {
      id: this.id, direction: this.direction, initiator: this.initiator, priority: this.priority,
      sendState: this.sendState, recvState: this.recvState, sendOffset: this.sendOffset,
      ackedOffset: this.ackedOffset, bytesSent: this.bytesSent, bytesReceived: this.bytesReceived,
      buffered: this.sendBuffered, readableBytes: this.reassembly.contiguousLength(),
    };
  }
}
export class StreamManager {
  constructor(options = {}) {
    this.role = options.role || "client";
    this.streams = new Map();
    this.nextBidiIndex = 0;
    this.nextUniIndex = 0;
    this.maxBidi = options.maxBidi === undefined ? 100 : options.maxBidi;
    this.maxUni = options.maxUni === undefined ? 100 : options.maxUni;
    this.peerMaxBidi = options.peerMaxBidi === undefined ? 100 : options.peerMaxBidi;
    this.peerMaxUni = options.peerMaxUni === undefined ? 100 : options.peerMaxUni;
    this.initialMaxStreamData = options.initialMaxStreamData || 65536;
    this.roundRobinCursor = 0;
  }
  openStream(direction = StreamDirection.BIDI, options = {}) {
    const isBidi = direction === StreamDirection.BIDI;
    const limit = isBidi ? this.peerMaxBidi : this.peerMaxUni;
    const index = isBidi ? this.nextBidiIndex : this.nextUniIndex;
    if (index >= limit) throw new StreamError("stream limit reached", "STREAM_LIMIT_ERROR");
    const id = makeStreamId(index, this.role, direction);
    if (isBidi) this.nextBidiIndex++; else this.nextUniIndex++;
    const stream = new Stream(id, { ...options, maxSendData: this.initialMaxStreamData, maxRecvData: this.initialMaxStreamData });
    this.streams.set(id, stream);
    return stream;
  }
  getOrCreateRemote(id, options = {}) {
    let stream = this.streams.get(id);
    if (stream) return stream;
    const direction = streamDirection(id);
    const index = streamIndex(id);
    const limit = direction === StreamDirection.BIDI ? this.maxBidi : this.maxUni;
    if (index >= limit) throw new StreamError("peer exceeded stream limit", "STREAM_LIMIT_ERROR");
    stream = new Stream(id, { ...options, maxSendData: this.initialMaxStreamData, maxRecvData: this.initialMaxStreamData });
    this.streams.set(id, stream);
    return stream;
  }
  get(id) { return this.streams.get(id) || null; }
  has(id) { return this.streams.has(id); }
  list() { return [...this.streams.values()].sort((a, b) => a.id - b.id); }
  writableStreams() { return this.list().filter((s) => s.sendBuffered > 0 || (s.finalSizeSent !== null && s.sendState !== SendState.DATA_SENT)); }
  readableStreams() { return this.list().filter((s) => s.readable); }
  schedule(maxBytesPerStream = 1200, totalBudget = 65536) {
    const candidates = this.writableStreams().sort((a, b) => a.priority - b.priority || a.id - b.id);
    const chunks = [];
    let remaining = totalBudget;
    let progressed = true;
    while (remaining > 0 && progressed) {
      progressed = false;
      for (const stream of candidates) {
        if (remaining <= 0) break;
        const chunk = stream.takeSendChunk(Math.min(maxBytesPerStream, remaining));
        if (chunk) {
          chunks.push(chunk);
          remaining -= Math.max(1, chunk.data.length);
          progressed = true;
        }
      }
    }
    return chunks;
  }
  scheduleRoundRobin(maxBytesPerStream = 1200) {
    const candidates = this.writableStreams();
    if (candidates.length === 0) return [];
    const chunks = [];
    for (let i = 0; i < candidates.length; i++) {
      const stream = candidates[(this.roundRobinCursor + i) % candidates.length];
      const chunk = stream.takeSendChunk(maxBytesPerStream);
      if (chunk) chunks.push(chunk);
    }
    this.roundRobinCursor = (this.roundRobinCursor + 1) % Math.max(1, candidates.length);
    return chunks;
  }
  setPeerLimits(bidi, uni) {
    if (bidi !== undefined) this.peerMaxBidi = Math.max(this.peerMaxBidi, bidi);
    if (uni !== undefined) this.peerMaxUni = Math.max(this.peerMaxUni, uni);
  }
  closeCompleted() {
    let closed = 0;
    for (const stream of this.list()) {
      if (stream.isComplete()) {
        this.streams.delete(stream.id);
        closed++;
      }
    }
    return closed;
  }
  totalBuffered() {
    let total = 0;
    for (const stream of this.streams.values()) total += stream.sendBuffered;
    return total;
  }
  totalReadable() {
    let total = 0;
    for (const stream of this.streams.values()) total += stream.reassembly.contiguousLength();
    return total;
  }
}
export function collectStreamData(chunks) {
  return concatBytes(chunks.map((c) => c.data));
}
