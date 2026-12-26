import { ByteWriter, ByteReader, textToBytes, bytesToText, fnv1a64, expandKey, bytesEqual, concatBytes } from "./bytes.mjs";
export const HandshakeState = Object.freeze({
  IDLE: "idle", CLIENT_HELLO_SENT: "client-hello-sent", SERVER_HELLO_SENT: "server-hello-sent",
  HANDSHAKE_KEYS: "handshake-keys", CONFIRMED: "confirmed", COMPLETE: "complete", FAILED: "failed",
});
export const TransportParamId = Object.freeze({
  ORIGINAL_DCID: 0, MAX_IDLE_TIMEOUT: 1, STATELESS_RESET_TOKEN: 2, MAX_UDP_PAYLOAD: 3,
  INITIAL_MAX_DATA: 4, INITIAL_MAX_STREAM_DATA_BIDI_LOCAL: 5, INITIAL_MAX_STREAM_DATA_BIDI_REMOTE: 6,
  INITIAL_MAX_STREAM_DATA_UNI: 7, INITIAL_MAX_STREAMS_BIDI: 8, INITIAL_MAX_STREAMS_UNI: 9,
  ACK_DELAY_EXPONENT: 10, MAX_ACK_DELAY: 11, DISABLE_ACTIVE_MIGRATION: 12,
  ACTIVE_CONNECTION_ID_LIMIT: 14, INITIAL_SOURCE_CONNECTION_ID: 15, MAX_DATAGRAM_FRAME_SIZE: 32,
});
export class HandshakeError extends Error {
  constructor(message, code = "HANDSHAKE_ERROR") {
    super(message);
    this.name = "HandshakeError";
    this.code = code;
  }
}
export function defaultTransportParameters(overrides = {}) {
  return {
    maxIdleTimeout: 30000,
    maxUdpPayloadSize: 65527,
    initialMaxData: 1048576,
    initialMaxStreamDataBidiLocal: 262144,
    initialMaxStreamDataBidiRemote: 262144,
    initialMaxStreamDataUni: 262144,
    initialMaxStreamsBidi: 100,
    initialMaxStreamsUni: 100,
    ackDelayExponent: 3,
    maxAckDelay: 25,
    disableActiveMigration: false,
    activeConnectionIdLimit: 8,
    maxDatagramFrameSize: 65535,
    ...overrides,
  };
}
export function encodeTransportParameters(params) {
  const w = new ByteWriter();
  const entries = [
    [TransportParamId.MAX_IDLE_TIMEOUT, params.maxIdleTimeout],
    [TransportParamId.MAX_UDP_PAYLOAD, params.maxUdpPayloadSize],
    [TransportParamId.INITIAL_MAX_DATA, params.initialMaxData],
    [TransportParamId.INITIAL_MAX_STREAM_DATA_BIDI_LOCAL, params.initialMaxStreamDataBidiLocal],
    [TransportParamId.INITIAL_MAX_STREAM_DATA_BIDI_REMOTE, params.initialMaxStreamDataBidiRemote],
    [TransportParamId.INITIAL_MAX_STREAM_DATA_UNI, params.initialMaxStreamDataUni],
    [TransportParamId.INITIAL_MAX_STREAMS_BIDI, params.initialMaxStreamsBidi],
    [TransportParamId.INITIAL_MAX_STREAMS_UNI, params.initialMaxStreamsUni],
    [TransportParamId.ACK_DELAY_EXPONENT, params.ackDelayExponent],
    [TransportParamId.MAX_ACK_DELAY, params.maxAckDelay],
    [TransportParamId.ACTIVE_CONNECTION_ID_LIMIT, params.activeConnectionIdLimit],
    [TransportParamId.MAX_DATAGRAM_FRAME_SIZE, params.maxDatagramFrameSize],
  ];
  for (const [id, value] of entries) {
    if (value === undefined || value === null) continue;
    const valueBytes = new ByteWriter().varint(value).build();
    w.varint(id);
    w.bytesField(valueBytes);
  }
  if (params.disableActiveMigration) {
    w.varint(TransportParamId.DISABLE_ACTIVE_MIGRATION);
    w.bytesField(new Uint8Array(0));
  }
  if (params.initialSourceConnectionId) {
    w.varint(TransportParamId.INITIAL_SOURCE_CONNECTION_ID);
    w.bytesField(params.initialSourceConnectionId);
  }
  if (params.originalDestinationConnectionId) {
    w.varint(TransportParamId.ORIGINAL_DCID);
    w.bytesField(params.originalDestinationConnectionId);
  }
  return w.build();
}
export function decodeTransportParameters(bytes) {
  const reader = new ByteReader(bytes);
  const params = defaultTransportParameters();
  const seen = new Set();
  while (!reader.done) {
    const id = reader.varint();
    if (seen.has(id)) throw new HandshakeError("duplicate transport parameter " + id);
    seen.add(id);
    const value = reader.bytesField();
    const valueReader = new ByteReader(value);
    const readVarint = () => value.length ? valueReader.varint() : 0;
    switch (id) {
      case TransportParamId.MAX_IDLE_TIMEOUT: params.maxIdleTimeout = readVarint(); break;
      case TransportParamId.MAX_UDP_PAYLOAD: params.maxUdpPayloadSize = readVarint(); break;
      case TransportParamId.INITIAL_MAX_DATA: params.initialMaxData = readVarint(); break;
      case TransportParamId.INITIAL_MAX_STREAM_DATA_BIDI_LOCAL: params.initialMaxStreamDataBidiLocal = readVarint(); break;
      case TransportParamId.INITIAL_MAX_STREAM_DATA_BIDI_REMOTE: params.initialMaxStreamDataBidiRemote = readVarint(); break;
      case TransportParamId.INITIAL_MAX_STREAM_DATA_UNI: params.initialMaxStreamDataUni = readVarint(); break;
      case TransportParamId.INITIAL_MAX_STREAMS_BIDI: params.initialMaxStreamsBidi = readVarint(); break;
      case TransportParamId.INITIAL_MAX_STREAMS_UNI: params.initialMaxStreamsUni = readVarint(); break;
      case TransportParamId.ACK_DELAY_EXPONENT: params.ackDelayExponent = readVarint(); break;
      case TransportParamId.MAX_ACK_DELAY: params.maxAckDelay = readVarint(); break;
      case TransportParamId.DISABLE_ACTIVE_MIGRATION: params.disableActiveMigration = true; break;
      case TransportParamId.ACTIVE_CONNECTION_ID_LIMIT: params.activeConnectionIdLimit = readVarint(); break;
      case TransportParamId.MAX_DATAGRAM_FRAME_SIZE: params.maxDatagramFrameSize = readVarint(); break;
      case TransportParamId.INITIAL_SOURCE_CONNECTION_ID: params.initialSourceConnectionId = value; break;
      case TransportParamId.ORIGINAL_DCID: params.originalDestinationConnectionId = value; break;
      default: params["unknown_" + id] = value; break;
    }
  }
  validateTransportParameters(params);
  return params;
}
export function validateTransportParameters(params) {
  if (params.ackDelayExponent > 20) throw new HandshakeError("ack delay exponent too large");
  if (params.maxAckDelay >= 16384) throw new HandshakeError("max ack delay too large");
  if (params.activeConnectionIdLimit < 2) throw new HandshakeError("active cid limit below 2");
  if (params.maxUdpPayloadSize < 1200) throw new HandshakeError("max udp payload below 1200");
  return true;
}
export function transcriptHash(parts) {
  let hash = 14695981039346656037n;
  for (const part of parts) hash = fnv1a64(part, hash);
  const out = new Uint8Array(8);
  let value = hash;
  for (let i = 7; i >= 0; i--) {
    out[i] = Number(value & 255n);
    value >>= 8n;
  }
  return out;
}
export function deriveKeys(sharedSecret, transcript, labelPrefix = "net3") {
  const seed = concatBytes([sharedSecret, transcript]);
  return {
    clientInitial: expandKey(seed, 32, labelPrefix + " client initial"),
    serverInitial: expandKey(seed, 32, labelPrefix + " server initial"),
    clientHandshake: expandKey(seed, 32, labelPrefix + " client handshake"),
    serverHandshake: expandKey(seed, 32, labelPrefix + " server handshake"),
    clientApplication: expandKey(seed, 32, labelPrefix + " client app"),
    serverApplication: expandKey(seed, 32, labelPrefix + " server app"),
    exporterSecret: expandKey(seed, 32, labelPrefix + " exporter"),
  };
}
export function computeFinishedVerifyData(key, transcript) {
  return expandKey(concatBytes([key, transcript]), 16, "finished");
}
export function encodeHello(kind, fields) {
  const w = new ByteWriter();
  w.u8(kind === "client" ? 1 : 2);
  w.bytesField(fields.random || new Uint8Array(32));
  w.bytesField(fields.keyShare || new Uint8Array(32));
  w.bytesField(textToBytes(fields.alpn || "net3"));
  w.bytesField(fields.transportParameters || new Uint8Array(0));
  if (fields.sessionTicket) w.bytesField(fields.sessionTicket);
  else w.bytesField(new Uint8Array(0));
  if (fields.finished) w.bytesField(fields.finished);
  return w.build();
}
export function decodeHello(bytes) {
  const reader = new ByteReader(bytes);
  const kindByte = reader.u8();
  const kind = kindByte === 1 ? "client" : kindByte === 2 ? "server" : "unknown";
  if (kind === "unknown") throw new HandshakeError("unknown hello kind");
  const random = reader.bytesField();
  const keyShare = reader.bytesField();
  const alpn = bytesToText(reader.bytesField());
  const transportParameters = reader.bytesField();
  const sessionTicket = reader.done ? new Uint8Array(0) : reader.bytesField();
  const finished = reader.done ? null : reader.bytesField();
  return { kind, random, keyShare, alpn, transportParameters, sessionTicket, finished };
}
export class CryptoStream {
  constructor() {
    this.sendOffset = 0;
    this.recvBuffer = new Map();
    this.recvOffset = 0;
    this.pending = [];
  }
  write(data) {
    const frame = { kind: "CRYPTO", offset: this.sendOffset, data: data.slice() };
    this.sendOffset += data.length;
    return frame;
  }
  receive(offset, data) {
    this.recvBuffer.set(offset, data.slice());
    const messages = [];
    let advanced = true;
    while (advanced) {
      advanced = false;
      for (const [chunkOffset, chunk] of [...this.recvBuffer]) {
        if (chunkOffset <= this.recvOffset && chunkOffset + chunk.length > this.recvOffset) {
          const start = this.recvOffset - chunkOffset;
          const piece = chunk.slice(start);
          messages.push(piece);
          this.recvOffset += piece.length;
          this.recvBuffer.delete(chunkOffset);
          advanced = true;
        }
      }
    }
    if (messages.length === 0) return null;
    return concatBytes(messages);
  }
  get bufferedBytes() {
    let total = 0;
    for (const chunk of this.recvBuffer.values()) total += chunk.length;
    return total;
  }
}
export class SessionTicketStore {
  constructor(options = {}) {
    this.tickets = new Map();
    this.maxTickets = options.maxTickets || 16;
    this.usedNonces = new Set();
    this.counter = 0;
  }
  issue(serverSecret, params, now = 0, lifetimeMs = 86400000) {
    const id = "ticket-" + (++this.counter);
    const nonce = expandKey(serverSecret, 16, id + ":" + now);
    const ticket = {
      id, nonce, issuedAt: now, expiresAt: now + lifetimeMs,
      maxEarlyData: params.maxEarlyData === undefined ? 1048576 : params.maxEarlyData,
      transportParameters: params.transportParameters || defaultTransportParameters(),
      alpn: params.alpn || "net3",
      psk: expandKey(serverSecret, 32, "psk:" + id),
    };
    this.tickets.set(id, ticket);
    while (this.tickets.size > this.maxTickets) {
      const first = this.tickets.keys().next().value;
      this.tickets.delete(first);
    }
    const w = new ByteWriter();
    w.textField(id);
    w.push(nonce);
    w.u64(BigInt(ticket.expiresAt));
    w.varint(ticket.maxEarlyData);
    w.textField(ticket.alpn);
    return { ticket, encoded: w.build() };
  }
  decode(encoded) {
    const reader = new ByteReader(encoded);
    const id = reader.textField();
    const nonce = reader.bytes(16);
    const expiresAt = Number(reader.u64());
    const maxEarlyData = reader.varint();
    const alpn = reader.textField();
    return { id, nonce, expiresAt, maxEarlyData, alpn };
  }
  validate(encoded, now = 0, alpn = "net3") {
    let decoded;
    try {
      decoded = this.decode(encoded);
    } catch {
      return { valid: false, reason: "malformed" };
    }
    const ticket = this.tickets.get(decoded.id);
    if (!ticket) return { valid: false, reason: "unknown-ticket" };
    if (!bytesEqual(ticket.nonce, decoded.nonce)) return { valid: false, reason: "nonce-mismatch" };
    if (now > ticket.expiresAt) return { valid: false, reason: "expired" };
    if (ticket.alpn !== alpn) return { valid: false, reason: "alpn-mismatch" };
    const nonceKey = decoded.id + ":" + [...decoded.nonce].join(",");
    if (this.usedNonces.has(nonceKey)) return { valid: false, reason: "replay" };
    this.usedNonces.add(nonceKey);
    return { valid: true, ticket, maxEarlyData: ticket.maxEarlyData };
  }
  revoke(id) { return this.tickets.delete(id); }
  pruneExpired(now) {
    let removed = 0;
    for (const [id, ticket] of [...this.tickets]) {
      if (now > ticket.expiresAt) {
        this.tickets.delete(id);
        removed++;
      }
    }
    return removed;
  }
}
export class HandshakeMachine {
  constructor(options = {}) {
    this.role = options.role || "client";
    this.state = HandshakeState.IDLE;
    this.alpn = options.alpn || "net3";
    this.localParams = defaultTransportParameters(options.transportParameters || {});
    this.peerParams = null;
    this.localRandom = options.random || expandKey(textToBytes(this.role + "-random"), 32, "random");
    this.localKeyShare = options.keyShare || expandKey(textToBytes(this.role + "-key"), 32, "keyshare");
    this.peerRandom = null;
    this.peerKeyShare = null;
    this.transcriptParts = [];
    this.keys = null;
    this.crypto = new CryptoStream();
    this.zeroRttAccepted = false;
    this.zeroRttAttempted = false;
    this.earlyDataBytes = 0;
    this.maxEarlyData = 0;
    this.sessionTicket = options.sessionTicket || null;
    this.ticketStore = options.ticketStore || null;
    this.serverSecret = options.serverSecret || expandKey(textToBytes("server-secret"), 32, "secret");
    this.handshakeDoneSent = false;
    this.handshakeDoneReceived = false;
  }
  get isComplete() { return this.state === HandshakeState.COMPLETE || this.state === HandshakeState.CONFIRMED; }
  get isConfirmed() { return this.state === HandshakeState.CONFIRMED; }
  startClientHello() {
    if (this.role !== "client") throw new HandshakeError("only client starts");
    if (this.state !== HandshakeState.IDLE) throw new HandshakeError("handshake already started");
    this.zeroRttAttempted = Boolean(this.sessionTicket);
    const hello = encodeHello("client", {
      random: this.localRandom,
      keyShare: this.localKeyShare,
      alpn: this.alpn,
      transportParameters: encodeTransportParameters(this.localParams),
      sessionTicket: this.sessionTicket || new Uint8Array(0),
    });
    this.transcriptParts.push(hello);
    this.state = HandshakeState.CLIENT_HELLO_SENT;
    return this.crypto.write(hello);
  }
  acceptClientHello(data, now = 0) {
    if (this.role !== "server") throw new HandshakeError("only server accepts client hello");
    const hello = decodeHello(data);
    if (hello.kind !== "client") throw new HandshakeError("expected client hello");
    if (hello.alpn !== this.alpn) throw new HandshakeError("alpn mismatch", "ALPN_ERROR");
    this.peerRandom = hello.random;
    this.peerKeyShare = hello.keyShare;
    this.peerParams = decodeTransportParameters(hello.transportParameters);
    this.transcriptParts.push(data.slice());
    if (hello.sessionTicket.length > 0 && this.ticketStore) {
      const result = this.ticketStore.validate(hello.sessionTicket, now, this.alpn);
      this.zeroRttAccepted = result.valid;
      this.maxEarlyData = result.valid ? result.maxEarlyData : 0;
    }
    const shared = expandKey(concatBytes([this.localKeyShare, this.peerKeyShare]), 32, "shared");
    const serverHello = encodeHello("server", {
      random: this.localRandom,
      keyShare: this.localKeyShare,
      alpn: this.alpn,
      transportParameters: encodeTransportParameters(this.localParams),
      sessionTicket: new Uint8Array(0),
    });
    this.transcriptParts.push(serverHello);
    const transcript = transcriptHash(this.transcriptParts);
    this.keys = deriveKeys(shared, transcript);
    const finishedKey = this.role === "server" ? this.keys.serverHandshake : this.keys.clientHandshake;
    const finished = computeFinishedVerifyData(finishedKey, transcript);
    const flight = concatBytes([serverHello, new ByteWriter().bytesField(finished).build()]);
    this.state = HandshakeState.SERVER_HELLO_SENT;
    return { cryptoFrame: this.crypto.write(flight), zeroRttAccepted: this.zeroRttAccepted };
  }
  acceptServerHello(data) {
    if (this.role !== "client") throw new HandshakeError("only client accepts server hello");
    const reader = new ByteReader(data);
    const helloLength = data.length;
    let helloBytes = data;
    let finished = null;
    try {
      const hello = decodeHello(data);
      helloBytes = encodeHello("server", {
        random: hello.random, keyShare: hello.keyShare, alpn: hello.alpn,
        transportParameters: hello.transportParameters, sessionTicket: hello.sessionTicket,
      });
      const rest = data.slice(helloBytes.length);
      if (rest.length > 0) finished = new ByteReader(rest).bytesField();
      this.peerRandom = hello.random;
      this.peerKeyShare = hello.keyShare;
      this.peerParams = decodeTransportParameters(hello.transportParameters);
      if (hello.alpn !== this.alpn) throw new HandshakeError("alpn mismatch");
    } catch (error) {
      this.state = HandshakeState.FAILED;
      throw error;
    }
    void reader;
    void helloLength;
    this.transcriptParts.push(helloBytes);
    const shared = expandKey(concatBytes([this.peerKeyShare, this.localKeyShare]), 32, "shared");
    const transcript = transcriptHash(this.transcriptParts);
    this.keys = deriveKeys(shared, transcript);
    if (finished) {
      const expected = computeFinishedVerifyData(this.keys.serverHandshake, transcript);
      if (!bytesEqual(finished, expected)) {
        this.state = HandshakeState.FAILED;
        throw new HandshakeError("finished verification failed", "CRYPTO_ERROR");
      }
    }
    this.state = HandshakeState.HANDSHAKE_KEYS;
    const clientFinished = computeFinishedVerifyData(this.keys.clientHandshake, transcript);
    const flight = new ByteWriter().bytesField(clientFinished).build();
    return { cryptoFrame: this.crypto.write(flight) };
  }
  acceptClientFinished(data) {
    if (this.role !== "server") throw new HandshakeError("only server accepts client finished");
    const finished = new ByteReader(data).bytesField();
    const transcript = transcriptHash(this.transcriptParts);
    const expected = computeFinishedVerifyData(this.keys.clientHandshake, transcript);
    if (!bytesEqual(finished, expected)) {
      this.state = HandshakeState.FAILED;
      throw new HandshakeError("client finished verification failed");
    }
    this.state = HandshakeState.CONFIRMED;
    return true;
  }
  markHandshakeDoneReceived() {
    this.handshakeDoneReceived = true;
    if (this.state === HandshakeState.HANDSHAKE_KEYS) this.state = HandshakeState.CONFIRMED;
  }
  markComplete() {
    this.state = HandshakeState.COMPLETE;
  }
  canSendZeroRtt(bytes) {
    return this.zeroRttAttempted && this.earlyDataBytes + bytes <= (this.maxEarlyData || 1048576);
  }
  recordEarlyData(bytes) {
    this.earlyDataBytes += bytes;
    return this.earlyDataBytes;
  }
  issueSessionTicket(now = 0) {
    if (!this.ticketStore) this.ticketStore = new SessionTicketStore();
    return this.ticketStore.issue(this.serverSecret, {
      transportParameters: this.localParams, alpn: this.alpn, maxEarlyData: 1048576,
    }, now);
  }
  snapshot() {
    return {
      role: this.role, state: this.state, alpn: this.alpn,
      zeroRttAttempted: this.zeroRttAttempted, zeroRttAccepted: this.zeroRttAccepted,
      earlyDataBytes: this.earlyDataBytes, hasKeys: Boolean(this.keys),
      peerParams: this.peerParams ? { ...this.peerParams, initialSourceConnectionId: undefined } : null,
    };
  }
}
export function retryTokenFor(address, originalDcid, secret, now = 0) {
  const seed = concatBytes([textToBytes(String(address)), originalDcid, secret, textToBytes(String(now))]);
  return expandKey(seed, 32, "retry-token");
}
export function validateRetryToken(token, address, originalDcid, secret, now = 0) {
  return bytesEqual(token, retryTokenFor(address, originalDcid, secret, now));
}
