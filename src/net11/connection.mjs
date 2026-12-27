import {
  CLOSE_CODE,
  OPCODE,
  READY_STATE,
  ROLE,
  WsError,
  assertRole,
  assertSendableCloseCode,
  expectMaskFromPeer,
  isRetryableClose,
  nextConnectionId,
  normalizeOptions,
  protocolError,
  readyStateName,
  shouldMaskForRole,
  toBuffer,
  tooBigError,
} from "./constants.mjs";
import { FrameParser, MessageReassembler, buildClosePayload, encodeCloseFrame, encodeFrame, encodeFragmentedMessage, parseClosePayload } from "./frame.mjs";
import { DeflateContext } from "./deflate.mjs";
import { ByteRateLimiter, TokenBucketLimiter, sanitizeCloseReason } from "./security.mjs";
import { Utf8Validator, assertValidUtf8, decodeUtf8Strict, encodeUtf8 } from "./utf8.mjs";
export class SimpleEmitter {
  constructor() {
    this.handlers = new Map();
  }
  on(event, handler) {
    if (!this.handlers.has(event)) this.handlers.set(event, new Set());
    this.handlers.get(event).add(handler);
    return () => this.off(event, handler);
  }
  once(event, handler) {
    const wrapper = (payload) => {
      this.off(event, wrapper);
      handler(payload);
    };
    return this.on(event, wrapper);
  }
  off(event, handler) {
    const set = this.handlers.get(event);
    if (set) set.delete(handler);
    return this;
  }
  emit(event, payload) {
    const set = this.handlers.get(event);
    if (!set || set.size === 0) return false;
    for (const handler of [...set]) handler(payload);
    return true;
  }
  listenerCount(event) {
    return this.handlers.get(event)?.size ?? 0;
  }
  clear() {
    this.handlers.clear();
    return this;
  }
}
export class SendQueue {
  constructor(options = {}) {
    this.highWaterMark = options.highWaterMark ?? 262144;
    this.lowWaterMark = options.lowWaterMark ?? 65536;
    this.maxQueueBytes = options.maxQueueBytes ?? 4194304;
    this.maxQueueItems = options.maxQueueItems ?? 10000;
    this.items = [];
    this.queuedBytes = 0;
    this.writable = true;
    this.dropped = 0;
    this.sentItems = 0;
    this.sentBytes = 0;
  }
  get length() {
    return this.items.length;
  }
  get isBackpressured() {
    return this.queuedBytes >= this.highWaterMark || !this.writable;
  }
  get isDrained() {
    return this.queuedBytes <= this.lowWaterMark;
  }
  enqueue(buffer, meta = {}) {
    const data = toBuffer(buffer);
    if (this.items.length >= this.maxQueueItems) {
      this.dropped += 1;
      return { queued: false, reason: "too-many-items", bufferedAmount: this.queuedBytes };
    }
    if (this.queuedBytes + data.length > this.maxQueueBytes) {
      this.dropped += 1;
      return { queued: false, reason: "queue-bytes-exceeded", bufferedAmount: this.queuedBytes };
    }
    this.items.push({ buffer: data, meta, enqueuedAt: Date.now() });
    this.queuedBytes += data.length;
    return { queued: true, reason: "ok", bufferedAmount: this.queuedBytes, backpressured: this.isBackpressured };
  }
  dequeue() {
    const item = this.items.shift() ?? null;
    if (item) this.queuedBytes -= item.buffer.length;
    return item;
  }
  peek() {
    return this.items[0] ?? null;
  }
  clear() {
    const count = this.items.length;
    this.items = [];
    this.queuedBytes = 0;
    return count;
  }
  flush(sendFn) {
    let sent = 0;
    while (this.writable && this.items.length > 0) {
      const item = this.dequeue();
      const accepted = sendFn(item.buffer, item.meta);
      this.sentItems += 1;
      this.sentBytes += item.buffer.length;
      sent += 1;
      if (accepted === false) {
        this.writable = false;
        break;
      }
    }
    return { sent, remaining: this.items.length, bufferedAmount: this.queuedBytes, drained: this.isDrained };
  }
  setWritable(value) {
    this.writable = Boolean(value);
    return this.writable;
  }
  snapshot() {
    return {
      items: this.items.length,
      queuedBytes: this.queuedBytes,
      writable: this.writable,
      backpressured: this.isBackpressured,
      dropped: this.dropped,
      sentItems: this.sentItems,
      sentBytes: this.sentBytes,
      highWaterMark: this.highWaterMark,
      lowWaterMark: this.lowWaterMark,
    };
  }
}
export class WsConnection extends SimpleEmitter {
  constructor(options = {}) {
    super();
    this.id = options.id ?? nextConnectionId(options.role ?? "ws");
    this.role = assertRole(options.role ?? ROLE.SERVER);
    this.options = normalizeOptions(options);
    this.readyState = options.open ? READY_STATE.OPEN : READY_STATE.CONNECTING;
    this.protocol = options.protocol ?? options.subprotocol ?? null;
    this.origin = options.origin ?? null;
    this.remoteAddress = options.remoteAddress ?? null;
    this.metadata = { ...(options.metadata ?? {}) };
    this.parser = new FrameParser({
      expectMask: expectMaskFromPeer(this.role),
      allowRsv1: Boolean(this.options.deflate),
      maxPayload: this.options.maxPayload,
    });
    this.reassembler = new MessageReassembler({
      maxMessageSize: this.options.maxMessageSize,
      maxFragments: this.options.maxFragments,
    });
    this.deflate = new DeflateContext({
      enabled: Boolean(this.options.deflate),
      threshold: this.options.deflateThreshold,
      ...(options.deflateOptions ?? {}),
    });
    this.queue = new SendQueue({
      highWaterMark: this.options.highWaterMark,
      lowWaterMark: this.options.lowWaterMark,
      maxQueueBytes: options.maxQueueBytes,
      maxQueueItems: options.maxQueueItems,
    });
    this.transport = null;
    this.closeCode = null;
    this.closeReason = "";
    this.closeSent = false;
    this.closeReceived = false;
    this.createdAt = Date.now();
    this.openedAt = this.readyState === READY_STATE.OPEN ? this.createdAt : null;
    this.closedAt = null;
    this.lastMessageAt = null;
    this.lastPingAt = null;
    this.lastPongAt = null;
    this.pingSequence = 0;
    this.pendingPings = new Map();
    this.latencyMs = null;
    this.paused = false;
    this.incomingBuffer = [];
    this.messageLimiter = options.rateLimit
      ? new TokenBucketLimiter({
        capacity: options.rateLimit.burst ?? options.rateLimit.capacity ?? 200,
        refillPerSecond: options.rateLimit.messagesPerSecond ?? options.rateLimit.refillPerSecond ?? 100,
        now: options.now,
      })
      : null;
    this.byteLimiter = options.byteRateLimit
      ? new ByteRateLimiter({ ...options.byteRateLimit, now: options.now })
      : null;
    this.stats = {
      messagesSent: 0,
      messagesReceived: 0,
      bytesSent: 0,
      bytesReceived: 0,
      framesSent: 0,
      framesReceived: 0,
      pingsSent: 0,
      pongsSent: 0,
      pingsReceived: 0,
      pongsReceived: 0,
      errors: 0,
      rateLimited: 0,
      fragmentsSent: 0,
      fragmentsReceived: 0,
    };
    if (options.transport) this.attachTransport(options.transport);
  }
  get stateName() {
    return readyStateName(this.readyState);
  }
  get isOpen() {
    return this.readyState === READY_STATE.OPEN;
  }
  get isClosed() {
    return this.readyState === READY_STATE.CLOSED;
  }
  get bufferedAmount() {
    return this.queue.queuedBytes;
  }
  get backpressured() {
    return this.queue.isBackpressured;
  }
  attachTransport(transport) {
    if (typeof transport === "function") {
      this.transport = transport;
    } else if (transport && typeof transport.send === "function") {
      this.transport = (buffer) => transport.send(buffer);
    } else {
      throw new TypeError("transport must be a function or an object with send()");
    }
    this.flushQueue();
    return this;
  }
  detachTransport() {
    this.transport = null;
    return this;
  }
  markOpen(info = {}) {
    if (this.readyState === READY_STATE.CLOSED) throw protocolError("cannot reopen a closed connection");
    this.readyState = READY_STATE.OPEN;
    this.openedAt = Date.now();
    if (info.protocol !== undefined) this.protocol = info.protocol;
    if (info.deflate !== undefined) this.setDeflate(info.deflate);
    this.emit("open", { connection: this, protocol: this.protocol });
    this.flushQueue();
    return this;
  }
  setDeflate(enabled, deflateOptions = null) {
    this.options.deflate = Boolean(enabled);
    this.deflate.setEnabled(Boolean(enabled));
    if (deflateOptions) this.deflate.options = { ...this.deflate.options, ...deflateOptions };
    this.parser.setAllowRsv1(Boolean(enabled));
    return this;
  }
  setWritable(value) {
    const was = this.queue.writable;
    this.queue.setWritable(value);
    if (value && !was) this.flushQueue();
    return this;
  }
  pause() {
    this.paused = true;
    return this;
  }
  resume() {
    this.paused = false;
    const buffered = this.incomingBuffer.splice(0);
    for (const chunk of buffered) this.receive(chunk);
    return this;
  }
  writeRaw(buffer, meta = {}) {
    const data = toBuffer(buffer);
    if (this.readyState === READY_STATE.CLOSED) {
      return { queued: false, reason: "closed", bufferedAmount: this.bufferedAmount };
    }
    if (this.transport && this.queue.length === 0 && this.queue.writable) {
      const accepted = this.transport(data);
      this.stats.framesSent += meta.frames ?? 1;
      this.stats.bytesSent += data.length;
      if (accepted === false) this.queue.setWritable(false);
      return { queued: false, sent: true, bufferedAmount: this.bufferedAmount, backpressured: this.backpressured };
    }
    const result = this.queue.enqueue(data, meta);
    if (result.queued) {
      this.stats.framesSent += meta.frames ?? 1;
      this.flushQueue();
    }
    if (this.backpressured) this.emit("backpressure", { connection: this, bufferedAmount: this.bufferedAmount });
    return result;
  }
  flushQueue() {
    if (!this.transport) return { sent: 0, remaining: this.queue.length, bufferedAmount: this.bufferedAmount };
    const before = this.queue.queuedBytes;
    const result = this.queue.flush((buffer) => {
      const accepted = this.transport(buffer);
      this.stats.bytesSent += buffer.length;
      return accepted;
    });
    if (before > this.options.lowWaterMark && this.bufferedAmount <= this.options.lowWaterMark) {
      this.emit("drain", { connection: this, bufferedAmount: this.bufferedAmount });
    }
    return result;
  }
  assertOpenForSend() {
    if (this.readyState !== READY_STATE.OPEN) {
      throw new WsError(`cannot send while connection is ${this.stateName}`, { kind: "state" });
    }
  }
  send(data, options = {}) {
    if (typeof data === "string") return this.sendText(data, options);
    return this.sendBinary(data, options);
  }
  sendText(text, options = {}) {
    this.assertOpenForSend();
    const payload = encodeUtf8(String(text));
    return this.sendMessage(OPCODE.TEXT, payload, options);
  }
  sendBinary(data, options = {}) {
    this.assertOpenForSend();
    return this.sendMessage(OPCODE.BINARY, toBuffer(data), options);
  }
  sendJson(value, options = {}) {
    return this.sendText(JSON.stringify(value), options);
  }
  sendMessage(opcode, payload, options = {}) {
    const buffer = toBuffer(payload);
    if (buffer.length > this.options.maxMessageSize) {
      throw tooBigError(`outgoing message ${buffer.length} exceeds ${this.options.maxMessageSize}`);
    }
    let wirePayload = buffer;
    let compressed = false;
    if (this.deflate.enabled && options.compress !== false) {
      const result = this.deflate.compress(buffer);
      wirePayload = result.payload;
      compressed = result.compressed;
    }
    const mask = shouldMaskForRole(this.role);
    const useFragmentation = options.fragment || this.options.autoFragment;
    const fragmentSize = options.fragmentSize ?? this.options.fragmentSize;
    let result;
    if (useFragmentation && wirePayload.length > fragmentSize) {
      const frames = encodeFragmentedMessage(opcode, wirePayload, {
        fragmentSize,
        mask,
        rsv1: compressed,
      });
      this.stats.fragmentsSent += frames.length;
      result = { queued: false, sent: true, frames: frames.length, compressed };
      for (const frame of frames) {
        const written = this.writeRaw(frame, { frames: 1, opcode });
        if (written.queued) result.queued = true;
      }
      result.bufferedAmount = this.bufferedAmount;
      result.backpressured = this.backpressured;
    } else {
      const frame = encodeFrame({
        fin: true,
        rsv1: compressed,
        opcode,
        payload: wirePayload,
        mask,
      });
      result = this.writeRaw(frame, { frames: 1, opcode });
      result = { ...result, frames: 1, compressed };
    }
    this.stats.messagesSent += 1;
    return result;
  }
  ping(payload = Buffer.alloc(0)) {
    this.assertOpenForSend();
    const body = toBuffer(payload);
    if (body.length > 125) throw protocolError("ping payload exceeds 125 bytes");
    const frame = encodeFrame({
      fin: true,
      opcode: OPCODE.PING,
      payload: body,
      mask: shouldMaskForRole(this.role),
    });
    this.stats.pingsSent += 1;
    this.lastPingAt = Date.now();
    return this.writeRaw(frame, { frames: 1, opcode: OPCODE.PING });
  }
  pingWithTimestamp(now = Date.now()) {
    this.pingSequence += 1;
    const payload = Buffer.alloc(12);
    payload.writeUInt32BE(this.pingSequence >>> 0, 0);
    payload.writeBigUInt64BE(BigInt(now), 4);
    this.pendingPings.set(this.pingSequence, now);
    this.ping(payload);
    return this.pingSequence;
  }
  pong(payload = Buffer.alloc(0)) {
    const body = toBuffer(payload);
    if (body.length > 125) throw protocolError("pong payload exceeds 125 bytes");
    const frame = encodeFrame({
      fin: true,
      opcode: OPCODE.PONG,
      payload: body,
      mask: shouldMaskForRole(this.role),
    });
    this.stats.pongsSent += 1;
    return this.writeRaw(frame, { frames: 1, opcode: OPCODE.PONG });
  }
  close(code = CLOSE_CODE.NORMAL, reason = "") {
    if (this.readyState === READY_STATE.CLOSED) return false;
    if (code !== null && code !== undefined) assertSendableCloseCode(code);
    const cleanReason = sanitizeCloseReason(reason);
    if (!this.closeSent) {
      this.closeSent = true;
      this.closeCode = code ?? CLOSE_CODE.NO_STATUS;
      this.closeReason = cleanReason;
      const frame = encodeCloseFrame(code, cleanReason, { mask: shouldMaskForRole(this.role) });
      this.writeRaw(frame, { frames: 1, opcode: OPCODE.CLOSE });
    }
    if (this.closeReceived) {
      this.finishClose(this.closeCode, this.closeReason);
    } else {
      this.readyState = READY_STATE.CLOSING;
    }
    return true;
  }
  terminate(code = CLOSE_CODE.ABNORMAL, reason = "terminated") {
    if (this.readyState === READY_STATE.CLOSED) return false;
    this.queue.clear();
    this.finishClose(code, reason);
    return true;
  }
  fail(error) {
    this.stats.errors += 1;
    const wsError = error instanceof WsError ? error : protocolError(error.message ?? String(error));
    this.emit("error", { connection: this, error: wsError });
    if (this.readyState === READY_STATE.OPEN || this.readyState === READY_STATE.CONNECTING) {
      try {
        this.close(wsError.closeCode, wsError.message.slice(0, 80));
      } catch {
        this.terminate(wsError.closeCode, wsError.message);
      }
    }
    if (this.readyState === READY_STATE.CLOSING && !this.closeReceived) {
      this.finishClose(wsError.closeCode, wsError.message);
    }
    return wsError;
  }
  finishClose(code, reason) {
    if (this.readyState === READY_STATE.CLOSED) return false;
    this.readyState = READY_STATE.CLOSED;
    this.closeCode = code;
    this.closeReason = reason ?? "";
    this.closedAt = Date.now();
    this.emit("close", {
      connection: this,
      code,
      reason: this.closeReason,
      wasClean: code === CLOSE_CODE.NORMAL || code === CLOSE_CODE.GOING_AWAY,
      retryable: isRetryableClose(code),
    });
    return true;
  }
  receive(chunk) {
    if (this.readyState === READY_STATE.CLOSED) return [];
    if (this.paused) {
      this.incomingBuffer.push(toBuffer(chunk));
      return [];
    }
    const data = toBuffer(chunk);
    this.stats.bytesReceived += data.length;
    let frames;
    try {
      frames = this.parser.push(data);
    } catch (error) {
      this.fail(error);
      return [];
    }
    const events = [];
    for (const frame of frames) {
      this.stats.framesReceived += 1;
      try {
        const event = this.handleFrame(frame);
        if (event) events.push(event);
      } catch (error) {
        this.fail(error);
        break;
      }
      if (this.readyState === READY_STATE.CLOSED) break;
    }
    return events;
  }
  handleFrame(frame) {
    if (frame.opcode === OPCODE.PING) return this.handlePing(frame);
    if (frame.opcode === OPCODE.PONG) return this.handlePong(frame);
    if (frame.opcode === OPCODE.CLOSE) return this.handleClose(frame);
    const result = this.reassembler.push(frame);
    if (result.kind === "fragment") {
      this.stats.fragmentsReceived += 1;
      this.emit("fragment", { connection: this, ...result });
      return { type: "fragment", ...result };
    }
    if (result.kind === "message") {
      this.stats.fragmentsReceived += Math.max(0, result.fragments - 1);
      return this.handleMessage(result);
    }
    return null;
  }
  handlePing(frame) {
    this.stats.pingsReceived += 1;
    this.emit("ping", { connection: this, payload: frame.payload });
    if (this.options.autoPong && this.readyState === READY_STATE.OPEN) {
      this.pong(frame.payload);
    }
    return { type: "ping", payload: frame.payload };
  }
  handlePong(frame) {
    this.stats.pongsReceived += 1;
    this.lastPongAt = Date.now();
    if (frame.payload.length === 12) {
      const sequence = frame.payload.readUInt32BE(0);
      const sentAt = this.pendingPings.get(sequence);
      if (sentAt !== undefined) {
        this.latencyMs = Math.max(0, Date.now() - sentAt);
        this.pendingPings.delete(sequence);
      }
    }
    this.emit("pong", { connection: this, payload: frame.payload, latencyMs: this.latencyMs });
    return { type: "pong", payload: frame.payload, latencyMs: this.latencyMs };
  }
  handleClose(frame) {
    if (this.closeReceived || this.readyState === READY_STATE.CLOSED) {
      return { type: "close", code: this.closeCode, reason: this.closeReason, duplicate: true };
    }
    const parsed = parseClosePayload(frame.payload);
    this.closeReceived = true;
    if (!this.closeSent) {
      this.closeSent = true;
      const echoCode = parsed.hasCode ? parsed.code : CLOSE_CODE.NORMAL;
      const echoFrame = encodeCloseFrame(echoCode, "", { mask: shouldMaskForRole(this.role) });
      this.writeRaw(echoFrame, { frames: 1, opcode: OPCODE.CLOSE });
    }
    this.finishClose(parsed.code, parsed.reason);
    return { type: "close", code: parsed.code, reason: parsed.reason };
  }
  handleMessage(result) {
    let payload = result.payload;
    if (result.compressed) {
      if (!this.deflate.enabled) throw protocolError("compressed message without permessage-deflate");
      payload = this.deflate.decompress(payload);
      if (payload.length > this.options.maxMessageSize) {
        throw tooBigError(`decompressed message exceeds ${this.options.maxMessageSize}`);
      }
    }
    if (this.messageLimiter && !this.messageLimiter.tryAcquire(1)) {
      this.stats.rateLimited += 1;
      throw new WsError("message rate limit exceeded", {
        kind: "rate-limit",
        closeCode: CLOSE_CODE.POLICY_VIOLATION,
      });
    }
    if (this.byteLimiter && !this.byteLimiter.tryAcquireBytes(payload.length)) {
      this.stats.rateLimited += 1;
      throw new WsError("byte rate limit exceeded", {
        kind: "rate-limit",
        closeCode: CLOSE_CODE.POLICY_VIOLATION,
      });
    }
    this.stats.messagesReceived += 1;
    this.lastMessageAt = Date.now();
    if (result.opcode === OPCODE.TEXT) {
      let text;
      if (this.options.validateUtf8) {
        assertValidUtf8(payload, "text message");
        text = payload.toString("utf8");
      } else {
        text = payload.toString("utf8");
      }
      const event = { type: "message", data: text, text, binary: false, payload, fragments: result.fragments, compressed: result.compressed };
      this.emit("message", { connection: this, ...event });
      return event;
    }
    const event = { type: "message", data: payload, binary: true, payload, fragments: result.fragments, compressed: result.compressed };
    this.emit("message", { connection: this, ...event });
    return event;
  }
  validateTextIncrementally(chunks) {
    const validator = new Utf8Validator();
    for (const chunk of chunks) validator.push(chunk);
    return validator.finish();
  }
  isAlive(now = Date.now(), timeoutMs = null) {
    if (this.readyState !== READY_STATE.OPEN) return false;
    const timeout = timeoutMs ?? this.options.pongTimeoutMs + this.options.pingIntervalMs;
    const lastSeen = Math.max(this.lastPongAt ?? 0, this.lastMessageAt ?? 0, this.openedAt ?? this.createdAt);
    return now - lastSeen <= timeout;
  }
  uptimeMs(now = Date.now()) {
    const end = this.closedAt ?? now;
    return Math.max(0, end - (this.openedAt ?? this.createdAt));
  }
  snapshot() {
    return {
      id: this.id,
      role: this.role,
      state: this.stateName,
      readyState: this.readyState,
      protocol: this.protocol,
      origin: this.origin,
      bufferedAmount: this.bufferedAmount,
      backpressured: this.backpressured,
      closeCode: this.closeCode,
      closeReason: this.closeReason,
      latencyMs: this.latencyMs,
      uptimeMs: this.uptimeMs(),
      stats: { ...this.stats },
      queue: this.queue.snapshot(),
      parser: this.parser.snapshot(),
      reassembler: this.reassembler.snapshot(),
      deflate: this.deflate.snapshot(),
      rateLimit: this.messageLimiter ? this.messageLimiter.snapshot() : null,
    };
  }
}
export function createConnectionPair(options = {}) {
  const client = new WsConnection({ ...options.client, role: ROLE.CLIENT, open: true });
  const server = new WsConnection({ ...options.server, role: ROLE.SERVER, open: true });
  client.attachTransport((buffer) => {
    server.receive(buffer);
    return true;
  });
  server.attachTransport((buffer) => {
    client.receive(buffer);
    return true;
  });
  return { client, server };
}
export function decodeTextMessage(payload) {
  return decodeUtf8Strict(payload);
}
export function buildCloseFrameForRole(role, code, reason) {
  return encodeCloseFrame(code, sanitizeCloseReason(reason), { mask: shouldMaskForRole(role) });
}
export { buildClosePayload };
