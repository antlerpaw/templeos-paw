import {
  CLOSE_CODE,
  READY_STATE,
  ROLE,
  WsError,
  handshakeError,
  isRetryableClose,
  nextConnectionId,
  toBuffer,
} from "./constants.mjs";
import { SimpleEmitter, WsConnection } from "./connection.mjs";
import {
  buildClientHandshake,
  buildErrorResponse,
  performClientHandshakeValidation,
  performServerHandshake,
} from "./handshake.mjs";
import { ConnectionLimiter, OriginPolicy } from "./security.mjs";
import { RoomManager } from "./rooms.mjs";
export class MemoryTransport {
  constructor(name = "transport") {
    this.name = name;
    this.peer = null;
    this.open = true;
    this.writable = true;
    this.latencyMs = 0;
    this.dropNext = 0;
    this.sentChunks = 0;
    this.sentBytes = 0;
    this.onData = null;
    this.onClose = null;
    this.queue = [];
  }
  link(peer) {
    this.peer = peer;
    peer.peer = this;
    return this;
  }
  send(data) {
    if (!this.open) return false;
    const buffer = toBuffer(data);
    this.sentChunks += 1;
    this.sentBytes += buffer.length;
    if (this.dropNext > 0) {
      this.dropNext -= 1;
      return true;
    }
    if (!this.writable) {
      this.queue.push(buffer);
      return false;
    }
    this.deliver(buffer);
    return true;
  }
  deliver(buffer) {
    if (!this.peer || !this.peer.open) return false;
    if (this.peer.onData) this.peer.onData(Buffer.from(buffer));
    return true;
  }
  flush() {
    const queued = this.queue.splice(0);
    for (const buffer of queued) this.deliver(buffer);
    return queued.length;
  }
  setWritable(value) {
    this.writable = Boolean(value);
    if (this.writable) this.flush();
    return this.writable;
  }
  close() {
    if (!this.open) return false;
    this.open = false;
    if (this.onClose) this.onClose();
    if (this.peer && this.peer.onClose) this.peer.onClose();
    return true;
  }
  snapshot() {
    return {
      name: this.name,
      open: this.open,
      writable: this.writable,
      queued: this.queue.length,
      sentChunks: this.sentChunks,
      sentBytes: this.sentBytes,
    };
  }
}
export function createMemoryTransportPair() {
  const a = new MemoryTransport("a");
  const b = new MemoryTransport("b");
  a.link(b);
  return { a, b, clientTransport: a, serverTransport: b };
}
export class ReconnectPolicy {
  constructor(options = {}) {
    this.initialDelayMs = options.initialDelayMs ?? 500;
    this.maxDelayMs = options.maxDelayMs ?? 30000;
    this.multiplier = options.multiplier ?? 2;
    this.jitterRatio = options.jitterRatio ?? 0.2;
    this.maxAttempts = options.maxAttempts ?? 10;
    this.random = options.random ?? Math.random;
    this.retryableCodes = new Set(options.retryableCodes ?? [1006, 1011, 1012, 1013, 1014]);
    if (this.initialDelayMs < 0) throw new RangeError("initialDelayMs must not be negative");
    if (this.multiplier < 1) throw new RangeError("multiplier must be at least 1");
  }
  delayForAttempt(attempt) {
    if (attempt < 0) throw new RangeError("attempt must not be negative");
    const base = Math.min(this.maxDelayMs, this.initialDelayMs * Math.pow(this.multiplier, attempt));
    const jitter = base * this.jitterRatio * (this.random() * 2 - 1);
    return Math.max(0, Math.round(base + jitter));
  }
  delays(count) {
    const out = [];
    for (let i = 0; i < count; i += 1) out.push(this.delayForAttempt(i));
    return out;
  }
  shouldRetry(attempt, closeCode) {
    if (attempt >= this.maxAttempts) return false;
    if (closeCode === CLOSE_CODE.NORMAL) return false;
    if (closeCode === CLOSE_CODE.POLICY_VIOLATION) return false;
    if (this.retryableCodes.has(closeCode)) return true;
    return isRetryableClose(closeCode);
  }
  nextAttempt(attempt, closeCode) {
    if (!this.shouldRetry(attempt, closeCode)) return null;
    return { attempt: attempt + 1, delayMs: this.delayForAttempt(attempt) };
  }
  snapshot() {
    return {
      initialDelayMs: this.initialDelayMs,
      maxDelayMs: this.maxDelayMs,
      multiplier: this.multiplier,
      jitterRatio: this.jitterRatio,
      maxAttempts: this.maxAttempts,
      retryableCodes: [...this.retryableCodes],
    };
  }
  reset() {
    return this;
  }
}
export class HeartbeatMonitor {
  constructor(options = {}) {
    this.intervalMs = options.intervalMs ?? 30000;
    this.timeoutMs = options.timeoutMs ?? 10000;
    this.now = options.now ?? (() => Date.now());
    this.lastPingAt = null;
    this.lastPongAt = null;
    this.missed = 0;
    this.maxMissed = options.maxMissed ?? 2;
  }
  recordPing() {
    this.lastPingAt = this.now();
    return this.lastPingAt;
  }
  recordPong() {
    this.lastPongAt = this.now();
    this.missed = 0;
    return this.lastPongAt;
  }
  recordActivity() {
    this.lastPongAt = this.now();
    this.missed = 0;
    return this.lastPongAt;
  }
  check() {
    if (this.lastPingAt === null) return { alive: true, reason: "no-ping-yet", missed: this.missed };
    const pongAfterPing = this.lastPongAt !== null && this.lastPongAt >= this.lastPingAt;
    if (pongAfterPing) return { alive: true, reason: "pong-received", missed: 0 };
    const waitingMs = this.now() - this.lastPingAt;
    if (waitingMs <= this.timeoutMs) return { alive: true, reason: "waiting-for-pong", missed: this.missed, waitingMs };
    this.missed += 1;
    return {
      alive: this.missed < this.maxMissed,
      reason: "pong-timeout",
      missed: this.missed,
      waitingMs,
    };
  }
  dueForPing() {
    if (this.lastPingAt === null) return true;
    return this.now() - this.lastPingAt >= this.intervalMs;
  }
  snapshot() {
    return {
      intervalMs: this.intervalMs,
      timeoutMs: this.timeoutMs,
      lastPingAt: this.lastPingAt,
      lastPongAt: this.lastPongAt,
      missed: this.missed,
      maxMissed: this.maxMissed,
    };
  }
}
export class WsServer extends SimpleEmitter {
  constructor(options = {}) {
    super();
    this.options = { ...options };
    this.protocols = options.protocols ?? options.subprotocols ?? [];
    this.deflate = Boolean(options.deflate);
    this.deflateOptions = options.deflateOptions ?? {};
    this.originPolicy = options.originPolicy
      ? (options.originPolicy instanceof OriginPolicy ? options.originPolicy : new OriginPolicy(options.originPolicy))
      : null;
    this.connectionLimiter = new ConnectionLimiter({
      maxTotal: options.maxConnections ?? 10000,
      maxPerKey: options.maxConnectionsPerKey ?? 100,
    });
    this.rooms = options.rooms ?? new RoomManager(options.roomOptions ?? {});
    this.clients = new Map();
    this.closed = false;
    this.totalAccepted = 0;
    this.totalRejected = 0;
    this.authenticator = options.authenticator ?? null;
  }
  get clientCount() {
    return this.clients.size;
  }
  handleHandshake(requestText, context = {}) {
    if (this.closed) {
      this.totalRejected += 1;
      return { ok: false, status: 503, response: buildErrorResponse(503, "server closed"), connection: null };
    }
    const limitKey = context.remoteAddress ?? context.key ?? "default";
    const slot = this.connectionLimiter.tryAcquire(limitKey);
    if (!slot.allowed) {
      this.totalRejected += 1;
      return { ok: false, status: 429, response: buildErrorResponse(429, slot.reason), connection: null };
    }
    let handshake;
    try {
      handshake = performServerHandshake(requestText, {
        protocols: this.protocols,
        deflate: this.deflate,
        deflateOptions: this.deflateOptions,
        originPolicy: this.originPolicy,
        requireSubprotocol: this.options.requireSubprotocol,
        requireOrigin: this.options.requireOrigin,
        allowedPaths: this.options.allowedPaths,
        pathPrefix: this.options.pathPrefix,
      });
      if (this.authenticator) {
        const auth = this.authenticator(handshake, context);
        if (auth === false || (auth && auth.ok === false)) {
          slot.release();
          this.totalRejected += 1;
          const status = auth?.status ?? 401;
          return { ok: false, status, response: buildErrorResponse(status, auth?.message ?? "unauthorized"), connection: null };
        }
        context.auth = auth;
      }
    } catch (error) {
      slot.release();
      this.totalRejected += 1;
      const status = error.kind === "origin" ? 403 : 400;
      return { ok: false, status, response: buildErrorResponse(status, error.message), connection: null, error };
    }
    const connection = new WsConnection({
      ...this.options.connectionOptions,
      role: ROLE.SERVER,
      protocol: handshake.protocol,
      origin: handshake.origin,
      remoteAddress: context.remoteAddress ?? null,
      deflate: handshake.deflateEnabled,
      deflateOptions: handshake.deflate ?? this.deflateOptions,
      metadata: { path: handshake.path, query: handshake.query, auth: context.auth ?? null },
    });
    connection.metadata.limitKey = limitKey;
    connection.metadata.releaseSlot = slot.release;
    this.clients.set(connection.id, connection);
    this.totalAccepted += 1;
    connection.on("close", () => {
      this.clients.delete(connection.id);
      slot.release();
      this.rooms.leaveAll(connection.id, { announce: true, removePresence: true });
      this.emit("disconnect", { connection, clientCount: this.clientCount });
    });
    connection.on("message", (event) => {
      this.emit("message", { connection, ...event });
    });
    this.emit("connection", { connection, handshake, clientCount: this.clientCount });
    return {
      ok: true,
      status: 101,
      response: handshake.response,
      connection,
      protocol: handshake.protocol,
      deflateEnabled: handshake.deflateEnabled,
      handshake,
    };
  }
  acceptClient(clientConnection, context = {}) {
    const pair = createMemoryTransportPair();
    const result = this.handleHandshake(context.requestText ?? clientConnection.handshakeRequest, context);
    if (!result.ok) return result;
    const serverConnection = result.connection;
    pair.a.onData = (buffer) => clientConnection.receive(buffer);
    pair.b.onData = (buffer) => serverConnection.receive(buffer);
    clientConnection.attachTransport((buffer) => pair.a.send(buffer));
    serverConnection.attachTransport((buffer) => pair.b.send(buffer));
    serverConnection.markOpen({ protocol: result.protocol, deflate: result.deflateEnabled });
    clientConnection.markOpen({ protocol: result.protocol, deflate: result.deflateEnabled });
    return { ...result, transportPair: pair };
  }
  broadcast(data, options = {}) {
    let delivered = 0;
    let failed = 0;
    for (const connection of this.clients.values()) {
      if (options.except && connection.id === options.except) continue;
      if (!connection.isOpen) continue;
      try {
        if (options.json) connection.sendJson(data);
        else connection.send(data);
        delivered += 1;
      } catch {
        failed += 1;
      }
    }
    return { delivered, failed, clients: this.clientCount };
  }
  broadcastJson(value, options = {}) {
    return this.broadcast(value, { ...options, json: true });
  }
  pingAll() {
    let sent = 0;
    for (const connection of this.clients.values()) {
      if (connection.isOpen) {
        connection.pingWithTimestamp();
        sent += 1;
      }
    }
    return sent;
  }
  closeAll(code = CLOSE_CODE.GOING_AWAY, reason = "server shutting down") {
    let closed = 0;
    for (const connection of [...this.clients.values()]) {
      connection.close(code, reason);
      closed += 1;
    }
    return closed;
  }
  close() {
    this.closed = true;
    this.closeAll();
    this.emit("close", { server: this });
    return true;
  }
  pruneDead(now = Date.now(), timeoutMs = null) {
    const pruned = [];
    for (const connection of [...this.clients.values()]) {
      if (!connection.isAlive(now, timeoutMs)) {
        connection.terminate(CLOSE_CODE.ABNORMAL, "heartbeat timeout");
        pruned.push(connection.id);
      }
    }
    return pruned;
  }
  snapshot() {
    return {
      closed: this.closed,
      clientCount: this.clientCount,
      totalAccepted: this.totalAccepted,
      totalRejected: this.totalRejected,
      protocols: [...this.protocols],
      deflate: this.deflate,
      clients: [...this.clients.values()].map((c) => c.snapshot()),
      rooms: this.rooms.snapshot(),
      limiter: this.connectionLimiter.snapshot(),
    };
  }
}
export class WsClient extends SimpleEmitter {
  constructor(options = {}) {
    super();
    this.options = { ...options };
    this.id = options.id ?? nextConnectionId("client");
    this.connection = null;
    this.serverConnection = null;
    this.transportPair = null;
    this.reconnectPolicy = new ReconnectPolicy(options.reconnect ?? {});
    this.heartbeat = new HeartbeatMonitor(options.heartbeat ?? {});
    this.attempt = 0;
    this.lastCloseCode = null;
    this.lastServer = null;
    this.lastConnectOptions = null;
    this.protocol = null;
    this.autoReconnect = Boolean(options.autoReconnect);
  }
  get readyState() {
    return this.connection ? this.connection.readyState : READY_STATE.CLOSED;
  }
  get isOpen() {
    return Boolean(this.connection && this.connection.isOpen);
  }
  buildHandshake(connectOptions = {}) {
    return buildClientHandshake({
      host: connectOptions.host ?? this.options.host ?? "localhost",
      path: connectOptions.path ?? this.options.path ?? "/",
      origin: connectOptions.origin ?? this.options.origin,
      protocols: connectOptions.protocols ?? this.options.protocols ?? [],
      deflate: connectOptions.deflate ?? this.options.deflate,
      deflateOptions: connectOptions.deflateOptions ?? this.options.deflateOptions ?? {},
      key: connectOptions.key,
      headers: connectOptions.headers ?? {},
    });
  }
  connect(server, connectOptions = {}) {
    this.lastServer = server;
    this.lastConnectOptions = { ...connectOptions };
    const handshake = this.buildHandshake(connectOptions);
    const connection = new WsConnection({
      ...this.options.connectionOptions,
      id: this.id,
      role: ROLE.CLIENT,
      deflate: Boolean(connectOptions.deflate ?? this.options.deflate),
      deflateOptions: connectOptions.deflateOptions ?? this.options.deflateOptions ?? {},
    });
    connection.handshakeRequest = handshake.request;
    this.connection = connection;
    connection.on("message", (event) => this.emit("message", event));
    connection.on("close", (event) => {
      this.lastCloseCode = event.code;
      this.emit("close", event);
    });
    connection.on("error", (event) => this.emit("error", event));
    connection.on("pong", () => this.heartbeat.recordPong());
    const result = server.acceptClient(connection, {
      requestText: handshake.request,
      remoteAddress: connectOptions.remoteAddress ?? this.options.remoteAddress ?? "127.0.0.1",
      key: connectOptions.limitKey,
    });
    if (!result.ok) {
      this.emit("handshake-error", result);
      throw handshakeError(`server rejected handshake with status ${result.status}`);
    }
    const validated = performClientHandshakeValidation(result.response, handshake);
    this.protocol = validated.protocol;
    this.serverConnection = result.connection;
    this.transportPair = result.transportPair;
    this.attempt = 0;
    this.emit("open", { client: this, protocol: this.protocol, deflateEnabled: validated.deflateEnabled });
    return {
      connection,
      serverConnection: result.connection,
      protocol: this.protocol,
      deflateEnabled: validated.deflateEnabled,
      response: result.response,
    };
  }
  send(data, options = {}) {
    if (!this.connection) throw new WsError("client is not connected", { kind: "state" });
    return this.connection.send(data, options);
  }
  sendText(text, options = {}) {
    if (!this.connection) throw new WsError("client is not connected", { kind: "state" });
    return this.connection.sendText(text, options);
  }
  sendJson(value, options = {}) {
    if (!this.connection) throw new WsError("client is not connected", { kind: "state" });
    return this.connection.sendJson(value, options);
  }
  ping() {
    if (!this.connection) throw new WsError("client is not connected", { kind: "state" });
    this.heartbeat.recordPing();
    return this.connection.pingWithTimestamp();
  }
  close(code = CLOSE_CODE.NORMAL, reason = "") {
    if (!this.connection) return false;
    return this.connection.close(code, reason);
  }
  simulateDrop() {
    if (this.transportPair) {
      this.transportPair.a.open = false;
      this.transportPair.b.open = false;
    }
    if (this.connection) this.connection.terminate(CLOSE_CODE.ABNORMAL, "simulated drop");
    if (this.serverConnection && this.serverConnection.isOpen) {
      this.serverConnection.terminate(CLOSE_CODE.ABNORMAL, "simulated drop");
    }
    this.lastCloseCode = CLOSE_CODE.ABNORMAL;
    return true;
  }
  reconnect(server = this.lastServer, connectOptions = this.lastConnectOptions ?? {}) {
    if (!server) throw handshakeError("no server known for reconnect");
    const plan = this.reconnectPolicy.nextAttempt(this.attempt, this.lastCloseCode ?? CLOSE_CODE.ABNORMAL);
    if (!plan && this.attempt > 0) {
      return { reconnected: false, reason: "policy-exhausted-or-not-retryable", attempt: this.attempt };
    }
    const delayMs = plan ? plan.delayMs : 0;
    this.attempt = plan ? plan.attempt : this.attempt + 1;
    const result = this.connect(server, connectOptions);
    this.emit("reconnect", { client: this, attempt: this.attempt, delayMs });
    return { reconnected: true, attempt: this.attempt, delayMs, ...result };
  }
  snapshot() {
    return {
      id: this.id,
      readyState: this.readyState,
      isOpen: this.isOpen,
      protocol: this.protocol,
      attempt: this.attempt,
      lastCloseCode: this.lastCloseCode,
      heartbeat: this.heartbeat.snapshot(),
      reconnectPolicy: this.reconnectPolicy.snapshot(),
      connection: this.connection ? this.connection.snapshot() : null,
    };
  }
}
export function createServer(options = {}) {
  return new WsServer(options);
}
export function createClient(options = {}) {
  return new WsClient(options);
}
export function connectPair(serverOptions = {}, clientOptions = {}, connectOptions = {}) {
  const server = new WsServer(serverOptions);
  const client = new WsClient(clientOptions);
  const result = client.connect(server, connectOptions);
  return { server, client, ...result };
}
