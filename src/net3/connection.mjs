import { SeededRandom, bytesEqual } from "./bytes.mjs";
import { FrameType, makeAckFrame, isAckEliciting } from "./frames.mjs";
import { PacketType, PacketNumberSpaces, parsePacket, buildLongHeaderPacket, buildShortHeaderPacket, generateConnectionId, NET3_VERSION } from "./packets.mjs";
import { StreamManager, StreamDirection } from "./streams.mjs";
import { ConnectionFlowController } from "./flow.mjs";
import { LossDetector, AckGenerator } from "./loss.mjs";
import { createCongestionController, Pacer, EcnTracker } from "./congestion.mjs";
import { HandshakeMachine, HandshakeState, defaultTransportParameters, SessionTicketStore } from "./handshake.mjs";
import { MigrationManager } from "./migration.mjs";
import { DatagramQueue, DatagramReceiver } from "./datagram.mjs";
export const ConnectionState = Object.freeze({
  IDLE: "idle", CONNECTING: "connecting", HANDSHAKING: "handshaking",
  CONNECTED: "connected", CLOSING: "closing", DRAINING: "draining", CLOSED: "closed",
});
export class ConnectionError extends Error {
  constructor(message, code = "CONNECTION_ERROR") {
    super(message);
    this.name = "ConnectionError";
    this.code = code;
  }
}
export class Connection {
  constructor(options = {}) {
    this.role = options.role || "client";
    this.localAddress = options.localAddress || (this.role + ":0");
    this.peerAddress = options.peerAddress || "peer:443";
    this.seed = options.seed === undefined ? (this.role === "client" ? 1111 : 2222) : options.seed;
    this.rng = new SeededRandom(this.seed);
    this.state = ConnectionState.IDLE;
    this.version = options.version || NET3_VERSION;
    this.localConnectionId = options.localConnectionId || generateConnectionId(8, this.rng);
    this.peerConnectionId = options.peerConnectionId || generateConnectionId(8, this.rng);
    this.originalDestinationConnectionId = this.peerConnectionId.slice();
    this.spaces = new PacketNumberSpaces();
    this.transportParameters = defaultTransportParameters(options.transportParameters || {});
    this.ticketStore = options.ticketStore || new SessionTicketStore();
    this.handshake = new HandshakeMachine({
      role: this.role,
      alpn: options.alpn || "net3",
      transportParameters: this.transportParameters,
      random: this.rng.nextBytes(32),
      keyShare: this.rng.nextBytes(32),
      sessionTicket: options.sessionTicket || null,
      ticketStore: this.ticketStore,
    });
    this.streams = new StreamManager({
      role: this.role,
      maxBidi: this.transportParameters.initialMaxStreamsBidi,
      maxUni: this.transportParameters.initialMaxStreamsUni,
      initialMaxStreamData: this.transportParameters.initialMaxStreamDataBidiLocal,
    });
    this.flow = new ConnectionFlowController({
      initialMaxData: this.transportParameters.initialMaxData,
      initialMaxStreamData: this.transportParameters.initialMaxStreamDataBidiLocal,
    });
    this.loss = new LossDetector({ maxAckDelay: this.transportParameters.maxAckDelay });
    this.ackGenerator = new AckGenerator({ maxAckDelay: this.transportParameters.maxAckDelay });
    this.congestion = createCongestionController(options.congestion || "newreno", options.congestionOptions || {});
    this.pacer = new Pacer(options.pacerOptions || {});
    this.ecn = new EcnTracker();
    this.migration = new MigrationManager({
      seed: this.seed + 77,
      initialAddress: this.peerAddress,
      disableActiveMigration: this.transportParameters.disableActiveMigration,
    });
    this.datagramQueue = new DatagramQueue({ maxDatagramSize: this.transportParameters.maxDatagramFrameSize });
    this.datagramReceiver = new DatagramReceiver({ maxDatagramSize: this.transportParameters.maxDatagramFrameSize });
    this.pendingFrames = [];
    this.retransmitFrames = [];
    this.maxDatagramSize = options.maxDatagramSize || 1200;
    this.now = options.now || 0;
    this.lastPacketReceivedAt = null;
    this.lastPacketSentAt = null;
    this.idleTimeout = this.transportParameters.maxIdleTimeout;
    this.closeError = null;
    this.newTokens = [];
    this.sessionTicketsReceived = [];
    this.stats = {
      packetsSent: 0, packetsReceived: 0, bytesSent: 0, bytesReceived: 0,
      framesSent: 0, framesReceived: 0, retransmissions: 0, duplicates: 0,
      zeroRttPacketsSent: 0, zeroRttPacketsAccepted: 0, zeroRttPacketsRejected: 0,
    };
    this.spinBit = false;
  }
  get isConnected() {
    return this.state === ConnectionState.CONNECTED || this.handshake.isConfirmed;
  }
  get isClient() { return this.role === "client"; }
  get isServer() { return this.role === "server"; }
  connect(now = this.now) {
    if (!this.isClient) throw new ConnectionError("only client connects");
    if (this.state !== ConnectionState.IDLE) throw new ConnectionError("already connecting");
    this.now = now;
    this.state = ConnectionState.CONNECTING;
    const cryptoFrame = this.handshake.startClientHello();
    const packet = this.sendPacket(PacketType.INITIAL, [{ type: FrameType.CRYPTO, kind: "CRYPTO", offset: cryptoFrame.offset, data: cryptoFrame.data }], now, { padTo: 1200 });
    this.state = ConnectionState.HANDSHAKING;
    return [packet];
  }
  sendPacket(type, frames, now = this.now, options = {}) {
    const spaceName = type === PacketType.INITIAL ? "initial" : type === PacketType.HANDSHAKE ? "handshake" : "application";
    const space = this.spaces.get(spaceName);
    const pn = space.allocate();
    let wireFrames = frames.slice();
    let packet;
    if (type === PacketType.ONE_RTT) {
      packet = buildShortHeaderPacket({
        destinationConnectionId: this.peerConnectionId, packetNumber: pn,
        packetNumberLength: 2, frames: wireFrames, spinBit: this.spinBit,
      });
    } else {
      packet = buildLongHeaderPacket({
        type, version: this.version,
        destinationConnectionId: this.peerConnectionId,
        sourceConnectionId: this.localConnectionId,
        packetNumber: pn, packetNumberLength: 2, frames: wireFrames,
        token: options.token || new Uint8Array(0),
      });
    }
    if (options.padTo && packet.length < options.padTo) {
      const padding = { type: FrameType.PADDING, kind: "PADDING", count: options.padTo - packet.length };
      wireFrames = [...wireFrames, padding];
      if (type === PacketType.ONE_RTT) {
        packet = buildShortHeaderPacket({ destinationConnectionId: this.peerConnectionId, packetNumber: pn, packetNumberLength: 2, frames: wireFrames, spinBit: this.spinBit });
      } else {
        packet = buildLongHeaderPacket({ type, version: this.version, destinationConnectionId: this.peerConnectionId, sourceConnectionId: this.localConnectionId, packetNumber: pn, packetNumberLength: 2, frames: wireFrames, token: options.token || new Uint8Array(0) });
      }
    }
    const ackEliciting = wireFrames.some((frame) => isAckEliciting(frame));
    this.loss.onPacketSent({
      packetNumber: pn, space: spaceName, sentAt: now, size: packet.length,
      ackEliciting, frames: wireFrames.filter((f) => f.kind !== "PADDING"),
    });
    if (ackEliciting) {
      this.congestion.onPacketSent(packet.length);
      this.pacer.consume(packet.length, now);
      this.ecn.markSent("ect0");
    }
    const path = this.migration.currentPath();
    if (path) path.recordSent(packet.length, now);
    this.stats.packetsSent++;
    this.stats.bytesSent += packet.length;
    this.stats.framesSent += wireFrames.length;
    this.lastPacketSentAt = now;
    this.now = now;
    return packet;
  }
  receive(packetBytes, meta = {}) {
    const now = meta.now === undefined ? this.now : meta.now;
    this.now = now;
    const from = meta.from || this.peerAddress;
    const parsed = parsePacket(packetBytes, { destinationConnectionIdLength: 8 });
    this.stats.packetsReceived++;
    this.stats.bytesReceived += packetBytes.length;
    this.stats.framesReceived += parsed.frames.length;
    this.lastPacketReceivedAt = now;
    const migrationResult = this.migration.onPacketFrom(from, packetBytes.length, now);
    if (parsed.sourceConnectionId && parsed.sourceConnectionId.length > 0) {
      this.peerConnectionId = parsed.sourceConnectionId.slice();
    }
    if (parsed.type === PacketType.VERSION_NEGOTIATION) {
      throw new ConnectionError("version negotiation received", "VERSION_NEGOTIATION");
    }
    const spaceName = parsed.space || "application";
    const space = this.spaces.get(spaceName);
    const ackEliciting = parsed.frames.some((frame) => isAckEliciting(frame));
    if (parsed.packetNumber !== undefined) {
      const isNew = space.recordReceived(parsed.packetNumber, ackEliciting);
      if (!isNew) {
        this.stats.duplicates++;
        return [];
      }
      this.ackGenerator.onPacketReceived(spaceName, parsed.packetNumber, ackEliciting, now, "ect0");
    }
    if (parsed.type === PacketType.ZERO_RTT) {
      if (this.isServer && !this.handshake.zeroRttAccepted) {
        this.stats.zeroRttPacketsRejected++;
        return [];
      }
      this.stats.zeroRttPacketsAccepted++;
    }
    const responses = [];
    let forceAck = false;
    let handshakeFlight = null;
    for (const frame of parsed.frames) {
      const result = this.processFrame(frame, parsed, now, from);
      if (result && result.forceAck) forceAck = true;
      if (result && result.handshakeFlight) handshakeFlight = result.handshakeFlight;
      if (result && result.packets) responses.push(...result.packets);
    }
    if (migrationResult.challenge && this.isConnected) {
      this.pendingFrames.push({ type: FrameType.PATH_CHALLENGE, kind: "PATH_CHALLENGE", data: migrationResult.challenge.data });
    }
    if (handshakeFlight) {
      responses.push(handshakeFlight);
      return responses;
    }
    if (this.state === ConnectionState.DRAINING || this.state === ConnectionState.CLOSED) {
      return responses;
    }
    const shouldAck = forceAck || this.ackGenerator.shouldAck(spaceName, now, forceAck);
    if (shouldAck && this.canSendApplicationData()) {
      const ackPacket = this.buildAckPacket(spaceName, now);
      if (ackPacket) responses.push(ackPacket);
    } else if (shouldAck && spaceName === "initial" && this.isServer) {
      const ackPacket = this.buildAckPacket(spaceName, now, PacketType.INITIAL);
      if (ackPacket) responses.push(ackPacket);
    }
    const flushed = this.flush(now);
    responses.push(...flushed);
    return responses;
  }
  processFrame(frame, packet, now, from) {
    switch (frame.kind) {
      case "PADDING":
        return null;
      case "PING":
        return { forceAck: true };
      case "ACK": {
        const { acked, lost } = this.loss.onAckReceived(packet.space || "application", frame.ranges, frame.ackDelay || 0, now);
        if (acked.length) {
          this.congestion.onPacketsAcked(acked, now);
          this.pacer.setRateFromWindow(this.congestion.congestionWindow, this.loss.rtt.smoothedRtt);
          for (const entry of acked) this.markFramesAcked(entry.frames);
        }
        if (lost.length) this.handleLostPackets(lost, now);
        if (frame.ect0 !== undefined) {
          const ecnResult = this.ecn.onAckEcn(frame.ect0, frame.ect1 || 0, frame.ecnCe || 0);
          if (ecnResult.newCe) this.congestion.onEcnCe(now);
        }
        return null;
      }
      case "CRYPTO":
        return this.processCrypto(frame, packet, now);
      case "STREAM": {
        const stream = this.streams.getOrCreateRemote(frame.streamId);
        try {
          this.flow.onStreamDataReceived(frame.streamId, frame.offset, frame.data.length);
        } catch {
          void 0;
        }
        stream.receive(frame.offset, frame.data, frame.fin, now);
        return { forceAck: true };
      }
      case "MAX_DATA":
        this.flow.onMaxData(frame.maximum);
        return null;
      case "MAX_STREAM_DATA": {
        this.flow.onMaxStreamData(frame.streamId, frame.maximum);
        const stream = this.streams.get(frame.streamId);
        if (stream) stream.extendMaxSendData(frame.maximum);
        return null;
      }
      case "MAX_STREAMS_BIDI":
        this.streams.setPeerLimits(frame.maximum, undefined);
        return null;
      case "MAX_STREAMS_UNI":
        this.streams.setPeerLimits(undefined, frame.maximum);
        return null;
      case "DATA_BLOCKED":
      case "STREAM_DATA_BLOCKED":
      case "STREAMS_BLOCKED_BIDI":
      case "STREAMS_BLOCKED_UNI":
        this.queueFlowUpdates(now);
        return null;
      case "RESET_STREAM": {
        const stream = this.streams.getOrCreateRemote(frame.streamId);
        stream.onReset(frame.errorCode, frame.finalSize);
        return { forceAck: true };
      }
      case "STOP_SENDING": {
        const stream = this.streams.get(frame.streamId);
        if (stream) {
          const reset = stream.onStopSending(frame.errorCode);
          this.pendingFrames.push({ type: FrameType.RESET_STREAM, kind: "RESET_STREAM", ...reset });
        }
        return { forceAck: true };
      }
      case "NEW_CONNECTION_ID":
        this.migration.onNewConnectionId(frame);
        return { forceAck: true };
      case "RETIRE_CONNECTION_ID":
        this.migration.onRetireConnectionId(frame.sequence);
        return { forceAck: true };
      case "PATH_CHALLENGE": {
        const response = this.migration.onPathChallenge(frame.data, from, now);
        this.pendingFrames.push({ type: FrameType.PATH_RESPONSE, kind: "PATH_RESPONSE", data: response.data });
        return { forceAck: true };
      }
      case "PATH_RESPONSE":
        this.migration.onPathResponse(frame.data, from, now);
        return { forceAck: true };
      case "CONNECTION_CLOSE":
        this.closeError = { errorCode: frame.errorCode, reason: frame.reason };
        this.state = ConnectionState.DRAINING;
        return null;
      case "HANDSHAKE_DONE":
        this.handshake.markHandshakeDoneReceived();
        this.state = ConnectionState.CONNECTED;
        this.spaces.discardInitial();
        this.spaces.discardHandshake();
        return { forceAck: true };
      case "NEW_TOKEN":
        this.newTokens.push(frame.token);
        this.sessionTicketsReceived.push(frame.token);
        return { forceAck: true };
      case "DATAGRAM":
        this.datagramReceiver.onFrame(frame, now);
        this.datagramQueue.receivedCount++;
        return { forceAck: true };
      default:
        return null;
    }
  }
  processCrypto(frame, packet, now) {
    if (this.isServer && packet.type === PacketType.INITIAL) {
      const result = this.handshake.acceptClientHello(frame.data, now);
      this.state = ConnectionState.HANDSHAKING;
      if (this.handshake.peerParams) this.applyPeerTransportParameters(this.handshake.peerParams);
      const ackFrame = this.ackGenerator.buildAck("initial", now);
      const frames = [];
      if (ackFrame) frames.push({ type: FrameType.ACK, ...ackFrame });
      frames.push({ type: FrameType.CRYPTO, kind: "CRYPTO", offset: result.cryptoFrame.offset, data: result.cryptoFrame.data });
      const flight = this.sendPacket(PacketType.HANDSHAKE, frames, now);
      return { handshakeFlight: flight };
    }
    if (this.isClient && packet.type === PacketType.HANDSHAKE) {
      const result = this.handshake.acceptServerHello(frame.data);
      if (this.handshake.peerParams) this.applyPeerTransportParameters(this.handshake.peerParams);
      const ackFrame = this.ackGenerator.buildAck("handshake", now);
      const frames = [];
      if (ackFrame) frames.push({ type: FrameType.ACK, ...ackFrame });
      frames.push({ type: FrameType.CRYPTO, kind: "CRYPTO", offset: result.cryptoFrame.offset, data: result.cryptoFrame.data });
      const flight = this.sendPacket(PacketType.HANDSHAKE, frames, now);
      return { handshakeFlight: flight };
    }
    if (this.isServer && packet.type === PacketType.HANDSHAKE) {
      this.handshake.acceptClientFinished(frame.data);
      this.state = ConnectionState.CONNECTED;
      const frames = [{ type: FrameType.HANDSHAKE_DONE, kind: "HANDSHAKE_DONE" }];
      for (const entry of this.migration.issueNewConnectionIds(2)) {
        frames.push({ type: FrameType.NEW_CONNECTION_ID, ...entry });
      }
      const issued = this.handshake.issueSessionTicket(now);
      frames.push({ type: FrameType.NEW_TOKEN, kind: "NEW_TOKEN", token: issued.encoded });
      const flight = this.sendPacket(PacketType.ONE_RTT, frames, now);
      return { handshakeFlight: flight };
    }
    return null;
  }
  applyPeerTransportParameters(params) {
    this.streams.setPeerLimits(params.initialMaxStreamsBidi, params.initialMaxStreamsUni);
    this.flow.onMaxData(params.initialMaxData);
    this.flow.initialStreamWindow = params.initialMaxStreamDataBidiRemote;
    this.idleTimeout = Math.min(this.idleTimeout || Infinity, params.maxIdleTimeout || Infinity);
    if (params.maxDatagramFrameSize !== undefined) {
      this.datagramQueue.maxDatagramSize = params.maxDatagramFrameSize;
      this.datagramQueue.enabled = params.maxDatagramFrameSize > 0;
    }
  }
  markFramesAcked(frames) {
    for (const frame of frames || []) {
      if (frame.kind === "STREAM") {
        const stream = this.streams.get(frame.streamId);
        if (stream) stream.markAcked(frame.offset + frame.data.length + (frame.fin ? 0 : 0));
        if (stream && frame.fin && frame.offset + frame.data.length >= (stream.finalSizeSent || 0)) {
          stream.markAcked(stream.finalSizeSent);
        }
      }
    }
  }
  handleLostPackets(lost, now) {
    this.congestion.onPacketsLost(lost, now);
    const frames = this.loss.framesToRetransmit(lost);
    for (const frame of frames) {
      if (frame.kind === "CRYPTO" && this.isConnected) continue;
      this.retransmitFrames.push(frame);
      this.stats.retransmissions++;
    }
  }
  canSendApplicationData() {
    return this.isConnected || this.handshake.state === HandshakeState.HANDSHAKE_KEYS;
  }
  buildAckPacket(spaceName, now, packetType = PacketType.ONE_RTT) {
    const ack = this.ackGenerator.buildAck(spaceName, now, true);
    if (!ack) return null;
    const frame = { type: ack.ect0 !== undefined ? FrameType.ACK_ECN : FrameType.ACK, ...ack };
    return this.sendPacket(packetType, [frame], now);
  }
  openStream(direction = StreamDirection.BIDI, options = {}) {
    return this.streams.openStream(direction, options);
  }
  writeStream(streamId, data, fin = false) {
    let stream = this.streams.get(streamId);
    if (!stream) stream = this.streams.getOrCreateRemote(streamId);
    stream.queueData(data, fin);
    return stream;
  }
  readStream(streamId, maxBytes = Infinity) {
    const stream = this.streams.get(streamId);
    if (!stream) return new Uint8Array(0);
    const data = stream.read(maxBytes);
    if (data.length > 0) {
      const updates = this.flow.onAppConsumed(streamId, data.length, this.now, this.loss.rtt.smoothedRtt);
      for (const update of updates) {
        if (update.kind === "MAX_DATA") this.pendingFrames.push({ type: FrameType.MAX_DATA, kind: "MAX_DATA", maximum: update.maximum });
        if (update.kind === "MAX_STREAM_DATA") {
          this.pendingFrames.push({ type: FrameType.MAX_STREAM_DATA, kind: "MAX_STREAM_DATA", streamId: update.streamId, maximum: update.maximum });
          stream.extendMaxRecvData(update.maximum);
        }
      }
    }
    return data;
  }
  queueFlowUpdates(now) {
    void now;
    this.pendingFrames.push({ type: FrameType.MAX_DATA, kind: "MAX_DATA", maximum: this.flow.recvWindow.limit + 1048576 });
    this.flow.recvWindow.extendBy(1048576);
  }
  sendDatagram(data, options = {}) {
    const entry = this.datagramQueue.enqueue(data, { ...options, now: this.now });
    return entry;
  }
  receiveDatagram() {
    return this.datagramReceiver.read();
  }
  flush(now = this.now) {
    this.now = now;
    if (!this.canSendApplicationData()) return [];
    if (this.state === ConnectionState.CLOSED || this.state === ConnectionState.DRAINING) return [];
    const packets = [];
    let guard = 0;
    while (guard++ < 64) {
      const frames = [];
      let budget = this.maxDatagramSize - 21;
      while (this.retransmitFrames.length > 0 && frames.length < 32) {
        frames.push(this.retransmitFrames.shift());
      }
      while (this.pendingFrames.length > 0 && frames.length < 32) {
        frames.push(this.pendingFrames.shift());
      }
      const ack = this.ackGenerator.shouldAck("application", now) ? this.ackGenerator.buildAck("application", now, true) : null;
      if (ack) frames.push({ type: FrameType.ACK_ECN, ...ack });
      const congestionBudget = Math.max(0, this.congestion.available);
      const streamBudget = Math.min(budget, Math.max(congestionBudget, frames.length ? 0 : this.maxDatagramSize));
      if (streamBudget > 0) {
        const chunks = this.streams.schedule(Math.min(1000, streamBudget), streamBudget);
        for (const chunk of chunks) {
          frames.push({ type: FrameType.STREAM, kind: "STREAM", ...chunk });
        }
      }
      const datagramFrames = this.datagramQueue.dequeueFrames(Math.max(0, budget - 200), now);
      for (const frame of datagramFrames) frames.push(frame);
      if (frames.length === 0) break;
      packets.push(this.sendPacket(PacketType.ONE_RTT, frames, now));
      if (this.streams.totalBuffered() === 0 && this.pendingFrames.length === 0 && this.retransmitFrames.length === 0 && this.datagramQueue.length === 0) break;
      if (!this.congestion.canSend(this.maxDatagramSize)) break;
    }
    return packets;
  }
  sendZeroRtt(streamId, data, fin = false, now = this.now) {
    if (!this.isClient) throw new ConnectionError("only client sends 0-RTT");
    if (!this.handshake.sessionTicket) throw new ConnectionError("no session ticket for 0-RTT");
    this.handshake.recordEarlyData(data.length);
    const stream = this.streams.get(streamId) || this.openStream(StreamDirection.BIDI);
    const frame = { type: FrameType.STREAM, kind: "STREAM", streamId: stream.id, offset: 0, data, fin };
    this.stats.zeroRttPacketsSent++;
    return this.sendPacket(PacketType.ZERO_RTT, [frame], now);
  }
  ping(now = this.now) {
    const type = this.canSendApplicationData() ? PacketType.ONE_RTT : PacketType.INITIAL;
    return this.sendPacket(type, [{ type: FrameType.PING, kind: "PING" }], now);
  }
  resetStream(streamId, errorCode = 0, now = this.now) {
    const stream = this.streams.get(streamId);
    if (!stream) throw new ConnectionError("unknown stream");
    const reset = stream.reset(errorCode);
    this.pendingFrames.push({ type: FrameType.RESET_STREAM, kind: "RESET_STREAM", ...reset });
    return this.flush(now);
  }
  stopSending(streamId, errorCode = 0, now = this.now) {
    this.pendingFrames.push({ type: FrameType.STOP_SENDING, kind: "STOP_SENDING", streamId, errorCode });
    return this.flush(now);
  }
  migrate(newAddress, now = this.now) {
    const result = this.migration.startMigration(newAddress, now);
    this.peerAddress = newAddress;
    this.pendingFrames.push({ type: FrameType.PATH_CHALLENGE, kind: "PATH_CHALLENGE", data: result.challenge.data });
    const packets = this.flush(now);
    return { ...result, packets };
  }
  close(errorCode = 0, reason = "", now = this.now) {
    if (this.state === ConnectionState.CLOSED) return [];
    const frame = { type: FrameType.CONNECTION_CLOSE, kind: "CONNECTION_CLOSE", errorCode, reason, frameType: 0 };
    const type = this.canSendApplicationData() ? PacketType.ONE_RTT : PacketType.INITIAL;
    const packet = this.sendPacket(type, [frame], now);
    this.state = ConnectionState.CLOSING;
    this.closeError = { errorCode, reason };
    return [packet];
  }
  onTimeout(now = this.now) {
    this.now = now;
    const packets = [];
    if (this.idleTimeout && this.lastPacketReceivedAt !== null && now - this.lastPacketReceivedAt > this.idleTimeout && this.isConnected) {
      this.state = ConnectionState.CLOSED;
      return packets;
    }
    const events = this.loss.checkTimeout(now);
    for (const event of events) {
      if (event.kind === "loss") this.handleLostPackets(event.packets, now);
      if (event.kind === "pto" && this.canSendApplicationData()) {
        this.pendingFrames.push({ type: FrameType.PING, kind: "PING" });
      }
    }
    const retries = this.migration.checkTimeouts(now);
    for (const retry of retries) {
      this.pendingFrames.push({ type: FrameType.PATH_CHALLENGE, kind: "PATH_CHALLENGE", data: retry.data });
    }
    packets.push(...this.flush(now));
    return packets;
  }
  snapshot() {
    return {
      role: this.role, state: this.state, handshake: this.handshake.snapshot(),
      localAddress: this.localAddress, peerAddress: this.peerAddress,
      streams: this.streams.list().map((s) => s.snapshot()),
      flow: this.flow.snapshot(), loss: this.loss.snapshot(),
      congestion: this.congestion.snapshot(), pacer: this.pacer.snapshot(),
      migration: this.migration.snapshot(), datagrams: this.datagramQueue.snapshot(),
      stats: { ...this.stats }, spaces: this.spaces.snapshot(),
    };
  }
}
export function createConnectionPair(options = {}) {
  const ticketStore = options.ticketStore || new SessionTicketStore();
  const client = new Connection({ role: "client", localAddress: "client:1234", peerAddress: "server:443", ticketStore, seed: options.clientSeed || 1111, sessionTicket: options.sessionTicket || null, congestion: options.congestion });
  const server = new Connection({ role: "server", localAddress: "server:443", peerAddress: "client:1234", ticketStore, seed: options.serverSeed || 2222, congestion: options.congestion });
  client.peerConnectionId = server.localConnectionId.slice();
  server.peerConnectionId = client.localConnectionId.slice();
  return { client, server, ticketStore };
}
export function pumpPackets(client, server, initialPackets, options = {}) {
  let now = options.now || 0;
  const stepMs = options.stepMs || 10;
  let queue = initialPackets.map((packet) => ({ packet, to: server, from: client.localAddress }));
  let rounds = 0;
  const maxRounds = options.maxRounds || 100;
  while (queue.length > 0 && rounds < maxRounds) {
    const next = [];
    for (const item of queue) {
      now += stepMs;
      const peer = item.to === server ? client : server;
      const responses = item.to.receive(item.packet, { from: item.from, now });
      for (const packet of responses) {
        next.push({ packet, to: peer, from: item.to.localAddress });
      }
    }
    queue = next;
    rounds++;
  }
  return { now, rounds, remaining: queue.length };
}
export function establishConnection(options = {}) {
  const pair = createConnectionPair(options);
  const initial = pair.client.connect(options.now || 0);
  const result = pumpPackets(pair.client, pair.server, initial, options);
  return { ...pair, ...result };
}
export function connectionIdsMatch(a, b) {
  return bytesEqual(a, b);
}
