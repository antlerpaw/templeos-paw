import { assert, concatBytes, crc32, DeterministicRandom, Emitter, fail, fromUtf8, readU16be, readU32be, seqDiff32, toBytes, utf8, writeU16be, writeU32be } from "./util.mjs";
export const SctpChunkType = {
  DATA: 0, INIT: 1, INIT_ACK: 2, SACK: 3, HEARTBEAT: 4, HEARTBEAT_ACK: 5,
  ABORT: 6, SHUTDOWN: 7, SHUTDOWN_ACK: 8, ERROR: 9, COOKIE_ECHO: 10,
  COOKIE_ACK: 11, FORWARD_TSN: 192, RECONFIG: 130,
};
export const DataChannelPayloadProtocol = { DCEP: 50, STRING: 51, BINARY: 53, STRING_EMPTY: 56, BINARY_EMPTY: 57 };
export const DcepMessageType = { DATA_CHANNEL_OPEN: 3, DATA_CHANNEL_ACK: 2 };
export const ChannelType = {
  RELIABLE: 0x00, RELIABLE_UNORDERED: 0x80, PARTIAL_RELIABLE_REXMIT: 0x01,
  PARTIAL_RELIABLE_REXMIT_UNORDERED: 0x81, PARTIAL_RELIABLE_TIMED: 0x02,
  PARTIAL_RELIABLE_TIMED_UNORDERED: 0x82,
};
export function encodeSctpPacket({ sourcePort = 5000, destinationPort = 5000, verificationTag = 0, chunks = [] }) {
  const chunkBytes = chunks.map((chunk) => encodeChunk(chunk));
  const header = new Uint8Array(12);
  writeU16be(header, 0, sourcePort);
  writeU16be(header, 2, destinationPort);
  writeU32be(header, 4, verificationTag);
  const withoutChecksum = concatBytes([header, ...chunkBytes]);
  const checksum = crc32(withoutChecksum);
  writeU32be(withoutChecksum, 8, checksum);
  return withoutChecksum;
}
export function decodeSctpPacket(bytes, { verifyChecksum = true } = {}) {
  const b = toBytes(bytes);
  assert(b.length >= 12, "BAD_SCTP", "sctp packet too short");
  const sourcePort = readU16be(b, 0);
  const destinationPort = readU16be(b, 2);
  const verificationTag = readU32be(b, 4);
  const checksum = readU32be(b, 8);
  if (verifyChecksum) {
    const actual = crc32WithZeroChecksum(b);
    assert(actual === checksum, "BAD_SCTP_CHECKSUM", "sctp checksum mismatch");
  }
  const chunks = [];
  let offset = 12;
  while (offset + 4 <= b.length) {
    const type = b[offset];
    const flags = b[offset + 1];
    const length = readU16be(b, offset + 2);
    assert(length >= 4 && offset + length <= b.length, "BAD_SCTP", "chunk length invalid");
    chunks.push(decodeChunk(type, flags, b.slice(offset + 4, offset + length)));
    offset += length + ((4 - (length % 4)) % 4);
  }
  return { sourcePort, destinationPort, verificationTag, checksum, chunks };
}
function crc32WithZeroChecksum(bytes) {
  const copy = new Uint8Array(bytes);
  const originalHeader = copy.slice(0, 12);
  const body = copy.slice(12);
  const header = new Uint8Array(12);
  header.set(originalHeader.slice(0, 8), 0);
  return crc32(concatBytes([header, body]));
}
export function encodeChunk(chunk) {
  let body;
  let flags = chunk.flags || 0;
  switch (chunk.type) {
    case SctpChunkType.DATA: {
      flags = (chunk.unordered ? 0x04 : 0) | (chunk.beginning ? 0x02 : 0) | (chunk.ending ? 0x01 : 0);
      body = new Uint8Array(12 + toBytes(chunk.payload).length);
      writeU32be(body, 0, chunk.tsn);
      writeU16be(body, 4, chunk.streamId);
      writeU16be(body, 6, chunk.streamSequence);
      writeU32be(body, 8, chunk.payloadProtocolId);
      body.set(toBytes(chunk.payload), 12);
      break;
    }
    case SctpChunkType.INIT:
    case SctpChunkType.INIT_ACK: {
      body = new Uint8Array(16 + (chunk.cookie ? toBytes(chunk.cookie).length + 4 : 0));
      writeU32be(body, 0, chunk.initiateTag);
      writeU32be(body, 4, chunk.advertisedRwnd || 262144);
      writeU16be(body, 8, chunk.outboundStreams || 1024);
      writeU16be(body, 10, chunk.inboundStreams || 1024);
      writeU32be(body, 12, chunk.initialTsn);
      if (chunk.cookie) {
        writeU16be(body, 16, 7);
        writeU16be(body, 18, toBytes(chunk.cookie).length + 4);
        body.set(toBytes(chunk.cookie), 20);
      }
      break;
    }
    case SctpChunkType.SACK: {
      const gaps = chunk.gapAckBlocks || [];
      const dups = chunk.duplicateTsns || [];
      body = new Uint8Array(12 + gaps.length * 4 + dups.length * 4);
      writeU32be(body, 0, chunk.cumulativeTsnAck);
      writeU32be(body, 4, chunk.advertisedRwnd || 262144);
      writeU16be(body, 8, gaps.length);
      writeU16be(body, 10, dups.length);
      gaps.forEach((gap, i) => {
        writeU16be(body, 12 + i * 4, gap.start);
        writeU16be(body, 14 + i * 4, gap.end);
      });
      dups.forEach((tsn, i) => writeU32be(body, 12 + gaps.length * 4 + i * 4, tsn));
      break;
    }
    case SctpChunkType.HEARTBEAT:
    case SctpChunkType.HEARTBEAT_ACK: {
      const info = toBytes(chunk.info || new Uint8Array(0));
      body = new Uint8Array(4 + info.length);
      writeU16be(body, 0, 1);
      writeU16be(body, 2, info.length + 4);
      body.set(info, 4);
      break;
    }
    case SctpChunkType.COOKIE_ECHO:
    case SctpChunkType.COOKIE_ACK:
      body = toBytes(chunk.cookie || new Uint8Array(0));
      break;
    case SctpChunkType.SHUTDOWN:
      body = new Uint8Array(4);
      writeU32be(body, 0, chunk.cumulativeTsnAck || 0);
      break;
    case SctpChunkType.ABORT:
    case SctpChunkType.ERROR:
      body = toBytes(chunk.cause || utf8(chunk.reason || "abort"));
      break;
    case SctpChunkType.FORWARD_TSN: {
      const streams = chunk.streams || [];
      body = new Uint8Array(4 + streams.length * 4);
      writeU32be(body, 0, chunk.newCumulativeTsn);
      streams.forEach((stream, i) => {
        writeU16be(body, 4 + i * 4, stream.streamId);
        writeU16be(body, 6 + i * 4, stream.streamSequence);
      });
      break;
    }
    default:
      body = toBytes(chunk.body || new Uint8Array(0));
      break;
  }
  const length = 4 + body.length;
  const paddedLength = length + ((4 - (length % 4)) % 4);
  const out = new Uint8Array(paddedLength);
  out[0] = chunk.type;
  out[1] = flags;
  writeU16be(out, 2, length);
  out.set(body, 4);
  return out;
}
export function decodeChunk(type, flags, body) {
  switch (type) {
    case SctpChunkType.DATA:
      return {
        type, flags,
        unordered: Boolean(flags & 0x04),
        beginning: Boolean(flags & 0x02),
        ending: Boolean(flags & 0x01),
        tsn: readU32be(body, 0),
        streamId: readU16be(body, 4),
        streamSequence: readU16be(body, 6),
        payloadProtocolId: readU32be(body, 8),
        payload: body.slice(12),
      };
    case SctpChunkType.INIT:
    case SctpChunkType.INIT_ACK: {
      let cookie = null;
      if (body.length > 20 && readU16be(body, 16) === 7) {
        const cookieLength = readU16be(body, 18) - 4;
        cookie = body.slice(20, 20 + cookieLength);
      }
      return {
        type, flags, initiateTag: readU32be(body, 0), advertisedRwnd: readU32be(body, 4),
        outboundStreams: readU16be(body, 8), inboundStreams: readU16be(body, 10),
        initialTsn: readU32be(body, 12), cookie,
      };
    }
    case SctpChunkType.SACK: {
      const gapCount = readU16be(body, 8);
      const dupCount = readU16be(body, 10);
      const gapAckBlocks = [];
      for (let i = 0; i < gapCount; i++) gapAckBlocks.push({ start: readU16be(body, 12 + i * 4), end: readU16be(body, 14 + i * 4) });
      const duplicateTsns = [];
      for (let i = 0; i < dupCount; i++) duplicateTsns.push(readU32be(body, 12 + gapCount * 4 + i * 4));
      return { type, flags, cumulativeTsnAck: readU32be(body, 0), advertisedRwnd: readU32be(body, 4), gapAckBlocks, duplicateTsns };
    }
    case SctpChunkType.HEARTBEAT:
    case SctpChunkType.HEARTBEAT_ACK:
      return { type, flags, info: body.length >= 4 ? body.slice(4) : new Uint8Array(0) };
    case SctpChunkType.COOKIE_ECHO:
    case SctpChunkType.COOKIE_ACK:
      return { type, flags, cookie: body };
    case SctpChunkType.SHUTDOWN:
      return { type, flags, cumulativeTsnAck: body.length >= 4 ? readU32be(body, 0) : 0 };
    case SctpChunkType.FORWARD_TSN: {
      const streams = [];
      for (let offset = 4; offset + 4 <= body.length; offset += 4) {
        streams.push({ streamId: readU16be(body, offset), streamSequence: readU16be(body, offset + 2) });
      }
      return { type, flags, newCumulativeTsn: readU32be(body, 0), streams };
    }
    default:
      return { type, flags, body };
  }
}
export function encodeDcepOpen({ channelType = ChannelType.RELIABLE, priority = 256, reliabilityParameter = 0, label = "", protocol = "" }) {
  const labelBytes = utf8(label);
  const protocolBytes = utf8(protocol);
  const out = new Uint8Array(12 + labelBytes.length + protocolBytes.length);
  out[0] = DcepMessageType.DATA_CHANNEL_OPEN;
  out[1] = channelType;
  writeU16be(out, 2, priority);
  writeU32be(out, 4, reliabilityParameter);
  writeU16be(out, 8, labelBytes.length);
  writeU16be(out, 10, protocolBytes.length);
  out.set(labelBytes, 12);
  out.set(protocolBytes, 12 + labelBytes.length);
  return out;
}
export function decodeDcepOpen(bytes) {
  const b = toBytes(bytes);
  assert(b[0] === DcepMessageType.DATA_CHANNEL_OPEN, "BAD_DCEP", "not data channel open");
  const labelLength = readU16be(b, 8);
  const protocolLength = readU16be(b, 10);
  return {
    channelType: b[1],
    priority: readU16be(b, 2),
    reliabilityParameter: readU32be(b, 4),
    label: fromUtf8(b.slice(12, 12 + labelLength)),
    protocol: fromUtf8(b.slice(12 + labelLength, 12 + labelLength + protocolLength)),
    ordered: !(b[1] & 0x80),
  };
}
export function channelTypeFromOptions({ ordered = true, maxRetransmits = null, maxPacketLifeTime = null } = {}) {
  if (maxRetransmits !== null) return ordered ? ChannelType.PARTIAL_RELIABLE_REXMIT : ChannelType.PARTIAL_RELIABLE_REXMIT_UNORDERED;
  if (maxPacketLifeTime !== null) return ordered ? ChannelType.PARTIAL_RELIABLE_TIMED : ChannelType.PARTIAL_RELIABLE_TIMED_UNORDERED;
  return ordered ? ChannelType.RELIABLE : ChannelType.RELIABLE_UNORDERED;
}
export class DataChannel extends Emitter {
  constructor({ id, label = "", protocol = "", ordered = true, maxRetransmits = null, maxPacketLifeTime = null, negotiated = false }) {
    super();
    this.id = id;
    this.label = label;
    this.protocol = protocol;
    this.ordered = ordered;
    this.maxRetransmits = maxRetransmits;
    this.maxPacketLifeTime = maxPacketLifeTime;
    this.negotiated = negotiated;
    this.readyState = "connecting";
    this.bufferedAmount = 0;
    this.bufferedAmountLowThreshold = 0;
    this.binaryType = "arraybuffer";
    this.messagesSent = 0;
    this.messagesReceived = 0;
    this.bytesSent = 0;
    this.bytesReceived = 0;
  }
  open() {
    this.readyState = "open";
    this.emit("open", null);
  }
  close() {
    if (this.readyState === "closed") return;
    this.readyState = "closing";
    this.readyState = "closed";
    this.emit("close", null);
  }
}
export class SctpAssociation extends Emitter {
  constructor({ localPort = 5000, rng = new DeterministicRandom(83), mtu = 1200, advertisedRwnd = 262144, role = "client" } = {}) {
    super();
    this.localPort = localPort;
    this.remotePort = 5000;
    this.rng = rng;
    this.mtu = mtu;
    this.advertisedRwnd = advertisedRwnd;
    this.role = role;
    this.state = "closed";
    this.localTag = rng.nextU32() || 1;
    this.remoteTag = 0;
    this.localInitialTsn = rng.nextU32();
    this.nextTsn = this.localInitialTsn;
    this.remoteInitialTsn = null;
    this.cumulativeAckReceived = null;
    this.cumulativeTsnAckToSend = null;
    this.unacked = new Map();
    this.receivedTsns = new Set();
    this.reassembly = new Map();
    this.orderedQueues = new Map();
    this.nextExpectedStreamSequence = new Map();
    this.streamSequences = new Map();
    this.channels = new Map();
    this.nextChannelId = role === "client" ? 0 : 1;
    this.cwnd = 4380;
    this.ssthresh = 262144;
    this.bytesInFlight = 0;
    this.srttMs = null;
    this.rttvarMs = null;
    this.rtoMs = 1000;
    this.heartbeatSequence = 0;
    this.stats = { packetsSent: 0, packetsReceived: 0, retransmissions: 0, dataChunksSent: 0, dataChunksReceived: 0, sacksSent: 0, sacksReceived: 0 };
  }
  packet(chunks) {
    this.stats.packetsSent++;
    return encodeSctpPacket({ sourcePort: this.localPort, destinationPort: this.remotePort, verificationTag: this.remoteTag, chunks });
  }
  initiate() {
    this.state = "cookie-wait";
    return this.packet([{
      type: SctpChunkType.INIT, initiateTag: this.localTag, advertisedRwnd: this.advertisedRwnd,
      outboundStreams: 1024, inboundStreams: 1024, initialTsn: this.localInitialTsn,
    }]);
  }
  handlePacket(bytes, nowMs = 0) {
    const packet = decodeSctpPacket(bytes);
    this.stats.packetsReceived++;
    const responses = [];
    for (const chunk of packet.chunks) {
      const response = this.handleChunk(chunk, packet, nowMs);
      if (response) responses.push(response);
    }
    return responses;
  }
  handleChunk(chunk, packet, nowMs) {
    switch (chunk.type) {
      case SctpChunkType.INIT: {
        this.remoteTag = chunk.initiateTag;
        this.remoteInitialTsn = chunk.initialTsn;
        this.cumulativeTsnAckToSend = (chunk.initialTsn - 1) >>> 0;
        this.state = "cookie-echoed-wait";
        const cookie = utf8(`net4-cookie:${this.localTag}:${chunk.initiateTag}:${chunk.initialTsn}`);
        return encodeSctpPacket({
          sourcePort: this.localPort, destinationPort: packet.sourcePort, verificationTag: chunk.initiateTag,
          chunks: [{
            type: SctpChunkType.INIT_ACK, initiateTag: this.localTag, advertisedRwnd: this.advertisedRwnd,
            outboundStreams: 1024, inboundStreams: 1024, initialTsn: this.localInitialTsn, cookie,
          }],
        });
      }
      case SctpChunkType.INIT_ACK: {
        assert(this.state === "cookie-wait", "BAD_SCTP_STATE", "init-ack without init");
        this.remoteTag = chunk.initiateTag;
        this.remoteInitialTsn = chunk.initialTsn;
        this.cumulativeTsnAckToSend = (chunk.initialTsn - 1) >>> 0;
        this.state = "cookie-echoed";
        return this.packet([{ type: SctpChunkType.COOKIE_ECHO, cookie: chunk.cookie }]);
      }
      case SctpChunkType.COOKIE_ECHO: {
        this.state = "established";
        this.emit("established", null);
        for (const channel of this.channels.values()) if (!channel.negotiated) channel.open();
        return this.packet([{ type: SctpChunkType.COOKIE_ACK, cookie: new Uint8Array(0) }]);
      }
      case SctpChunkType.COOKIE_ACK: {
        this.state = "established";
        this.emit("established", null);
        for (const channel of this.channels.values()) channel.open();
        return null;
      }
      case SctpChunkType.DATA:
        return this.handleDataChunk(chunk, nowMs);
      case SctpChunkType.SACK:
        this.handleSack(chunk, nowMs);
        return null;
      case SctpChunkType.HEARTBEAT:
        return this.packet([{ type: SctpChunkType.HEARTBEAT_ACK, info: chunk.info }]);
      case SctpChunkType.HEARTBEAT_ACK:
        this.emit("heartbeatAck", chunk.info);
        return null;
      case SctpChunkType.SHUTDOWN:
        this.state = "shutdown-ack-sent";
        return this.packet([{ type: SctpChunkType.SHUTDOWN_ACK }]);
      case SctpChunkType.SHUTDOWN_ACK:
        this.state = "closed";
        return null;
      case SctpChunkType.ABORT:
        this.state = "closed";
        this.emit("abort", chunk);
        return null;
      case SctpChunkType.FORWARD_TSN:
        this.handleForwardTsn(chunk);
        return this.makeSack();
      default:
        return null;
    }
  }
  createChannel(label = "", options = {}) {
    const id = options.id ?? this.nextChannelId;
    if (options.id === undefined) this.nextChannelId += 2;
    assert(!this.channels.has(id), "BAD_CHANNEL", "channel id already exists");
    const channel = new DataChannel({ id, label, protocol: options.protocol || "", ordered: options.ordered !== false, maxRetransmits: options.maxRetransmits ?? null, maxPacketLifeTime: options.maxPacketLifeTime ?? null, negotiated: Boolean(options.negotiated) });
    this.channels.set(id, channel);
    if (this.state === "established") channel.open();
    return channel;
  }
  openChannelMessage(channel) {
    const payload = encodeDcepOpen({
      channelType: channelTypeFromOptions(channel),
      reliabilityParameter: channel.maxRetransmits ?? channel.maxPacketLifeTime ?? 0,
      label: channel.label,
      protocol: channel.protocol,
    });
    return this.sendData({ streamId: channel.id, payload, payloadProtocolId: DataChannelPayloadProtocol.DCEP, ordered: true });
  }
  send(channel, data, nowMs = 0) {
    assert(channel.readyState === "open" || this.state === "established", "BAD_CHANNEL_STATE", "channel not open");
    const isString = typeof data === "string";
    const payload = isString ? utf8(data) : toBytes(data);
    const ppid = payload.length === 0
      ? (isString ? DataChannelPayloadProtocol.STRING_EMPTY : DataChannelPayloadProtocol.BINARY_EMPTY)
      : (isString ? DataChannelPayloadProtocol.STRING : DataChannelPayloadProtocol.BINARY);
    channel.messagesSent++;
    channel.bytesSent += payload.length;
    channel.bufferedAmount += payload.length;
    const packets = this.sendData({ streamId: channel.id, payload, payloadProtocolId: ppid, ordered: channel.ordered, channel, nowMs });
    channel.bufferedAmount = Math.max(0, channel.bufferedAmount - payload.length);
    return packets;
  }
  sendData({ streamId, payload, payloadProtocolId, ordered = true, channel = null, nowMs = 0 }) {
    const data = toBytes(payload);
    const maxChunkPayload = Math.max(64, this.mtu - 12 - 16 - 40);
    const fragments = [];
    if (data.length === 0) fragments.push(new Uint8Array(0));
    else for (let offset = 0; offset < data.length; offset += maxChunkPayload) fragments.push(data.slice(offset, offset + maxChunkPayload));
    const streamSequence = ordered ? (this.streamSequences.get(streamId) || 0) : 0;
    if (ordered) this.streamSequences.set(streamId, (streamSequence + 1) & 0xffff);
    const packets = [];
    fragments.forEach((fragment, index) => {
      const tsn = this.nextTsn;
      this.nextTsn = (this.nextTsn + 1) >>> 0;
      const chunk = {
        type: SctpChunkType.DATA, tsn, streamId, streamSequence,
        payloadProtocolId, payload: fragment, unordered: !ordered,
        beginning: index === 0, ending: index === fragments.length - 1,
      };
      this.unacked.set(tsn, { chunk, sentAtMs: nowMs, retransmits: 0, channel });
      this.bytesInFlight += fragment.length + 16;
      this.stats.dataChunksSent++;
      packets.push(this.packet([chunk]));
    });
    return packets;
  }
  handleDataChunk(chunk, nowMs) {
    this.stats.dataChunksReceived++;
    const duplicate = this.receivedTsns.has(chunk.tsn);
    if (duplicate) return this.makeSack([chunk.tsn]);
    this.receivedTsns.add(chunk.tsn);
    this.updateCumulativeAck();
    const key = `${chunk.streamId}:${chunk.streamSequence}:${chunk.payloadProtocolId}:${chunk.unordered ? "u" : "o"}`;
    if (chunk.beginning && chunk.ending) {
      this.deliverMessage(chunk.streamId, chunk.streamSequence, chunk.payloadProtocolId, chunk.payload, chunk.unordered);
    } else {
      let entry = this.reassembly.get(key);
      if (!entry) {
        entry = { parts: [], expectedTsn: chunk.tsn, complete: false };
        this.reassembly.set(key, entry);
      }
      entry.parts.push({ tsn: chunk.tsn, payload: chunk.payload, beginning: chunk.beginning, ending: chunk.ending });
      entry.parts.sort((a, b) => seqDiff32(a.tsn, b.tsn));
      const hasBeginning = entry.parts.some((p) => p.beginning);
      const hasEnding = entry.parts.some((p) => p.ending);
      const contiguous = entry.parts.every((part, index) => index === 0 || seqDiff32(part.tsn, entry.parts[index - 1].tsn) === 1);
      if (hasBeginning && hasEnding && contiguous) {
        const payload = concatBytes(entry.parts.map((p) => p.payload));
        this.reassembly.delete(key);
        this.deliverMessage(chunk.streamId, chunk.streamSequence, chunk.payloadProtocolId, payload, chunk.unordered);
      }
    }
    void nowMs;
    return this.makeSack();
  }
  updateCumulativeAck() {
    if (this.remoteInitialTsn === null) return;
    let ack = this.cumulativeTsnAckToSend ?? ((this.remoteInitialTsn - 1) >>> 0);
    while (this.receivedTsns.has((ack + 1) >>> 0)) ack = (ack + 1) >>> 0;
    this.cumulativeTsnAckToSend = ack;
  }
  gapAckBlocks() {
    if (this.cumulativeTsnAckToSend === null) return [];
    const blocks = [];
    const received = [...this.receivedTsns]
      .filter((tsn) => seqDiff32(tsn, this.cumulativeTsnAckToSend) > 0)
      .sort((a, b) => seqDiff32(a, b));
    for (const tsn of received) {
      const offset = seqDiff32(tsn, this.cumulativeTsnAckToSend);
      const last = blocks[blocks.length - 1];
      if (last && offset === last.end + 1) last.end = offset;
      else blocks.push({ start: offset, end: offset });
    }
    return blocks;
  }
  makeSack(duplicateTsns = []) {
    this.stats.sacksSent++;
    return this.packet([{
      type: SctpChunkType.SACK,
      cumulativeTsnAck: this.cumulativeTsnAckToSend ?? 0,
      advertisedRwnd: this.advertisedRwnd,
      gapAckBlocks: this.gapAckBlocks(),
      duplicateTsns,
    }]);
  }
  handleSack(chunk, nowMs) {
    this.stats.sacksReceived++;
    this.cumulativeAckReceived = chunk.cumulativeTsnAck;
    const acked = [];
    for (const [tsn, entry] of this.unacked) {
      const gapAcked = (chunk.gapAckBlocks || []).some((gap) => {
        const offset = seqDiff32(tsn, chunk.cumulativeTsnAck);
        return offset >= gap.start && offset <= gap.end;
      });
      if (seqDiff32(tsn, chunk.cumulativeTsnAck) <= 0 || gapAcked) acked.push([tsn, entry]);
    }
    for (const [tsn, entry] of acked) {
      this.unacked.delete(tsn);
      this.bytesInFlight = Math.max(0, this.bytesInFlight - (entry.chunk.payload.length + 16));
      if (entry.sentAtMs && nowMs > entry.sentAtMs) this.updateRtt(nowMs - entry.sentAtMs);
    }
    if (acked.length) {
      if (this.cwnd < this.ssthresh) this.cwnd += Math.min(4380, acked.length * 1200);
      else this.cwnd += Math.max(1, Math.floor((1200 * 1200) / this.cwnd));
    }
    this.emit("sack", { acked: acked.map(([tsn]) => tsn), cumulative: chunk.cumulativeTsnAck });
    return acked.length;
  }
  updateRtt(sampleMs) {
    if (this.srttMs === null) {
      this.srttMs = sampleMs;
      this.rttvarMs = sampleMs / 2;
    } else {
      this.rttvarMs = 0.75 * this.rttvarMs + 0.25 * Math.abs(this.srttMs - sampleMs);
      this.srttMs = 0.875 * this.srttMs + 0.125 * sampleMs;
    }
    this.rtoMs = Math.max(200, Math.min(60000, this.srttMs + 4 * this.rttvarMs));
    return this.rtoMs;
  }
  retransmitDue(nowMs) {
    const packets = [];
    for (const [tsn, entry] of this.unacked) {
      const channel = entry.channel;
      if (channel && channel.maxRetransmits !== null && entry.retransmits >= channel.maxRetransmits) continue;
      if (channel && channel.maxPacketLifeTime !== null && nowMs - entry.sentAtMs > channel.maxPacketLifeTime) continue;
      if (nowMs - entry.sentAtMs >= this.rtoMs) {
        entry.retransmits++;
        entry.sentAtMs = nowMs;
        this.stats.retransmissions++;
        this.ssthresh = Math.max(4380, Math.floor(this.cwnd / 2));
        this.cwnd = 4380;
        packets.push(this.packet([entry.chunk]));
        void tsn;
      }
    }
    return packets;
  }
  abandonExpired(nowMs) {
    const abandoned = [];
    for (const [tsn, entry] of [...this.unacked]) {
      const channel = entry.channel;
      const expiredByRetransmits = channel && channel.maxRetransmits !== null && entry.retransmits > channel.maxRetransmits;
      const expiredByTime = channel && channel.maxPacketLifeTime !== null && nowMs - entry.sentAtMs > channel.maxPacketLifeTime;
      if (expiredByRetransmits || expiredByTime) {
        this.unacked.delete(tsn);
        abandoned.push(tsn);
      }
    }
    if (!abandoned.length) return null;
    const newCumulative = abandoned.reduce((a, b) => (seqDiff32(a, b) > 0 ? a : b));
    return this.packet([{ type: SctpChunkType.FORWARD_TSN, newCumulativeTsn: newCumulative, streams: [] }]);
  }
  handleForwardTsn(chunk) {
    let ack = this.cumulativeTsnAckToSend ?? chunk.newCumulativeTsn;
    if (seqDiff32(chunk.newCumulativeTsn, ack) > 0) ack = chunk.newCumulativeTsn;
    this.cumulativeTsnAckToSend = ack;
    for (const tsn of [...this.receivedTsns]) if (seqDiff32(tsn, ack) <= 0) this.receivedTsns.delete(tsn);
  }
  deliverMessage(streamId, streamSequence, payloadProtocolId, payload, unordered) {
    if (payloadProtocolId === DataChannelPayloadProtocol.DCEP) {
      if (!unordered) this.nextExpectedStreamSequence.set(streamId, (streamSequence + 1) & 0xffff);
      if (payload[0] === DcepMessageType.DATA_CHANNEL_OPEN) {
        const open = decodeDcepOpen(payload);
        let channel = this.channels.get(streamId);
        if (!channel) {
          channel = new DataChannel({ id: streamId, label: open.label, protocol: open.protocol, ordered: open.ordered });
          this.channels.set(streamId, channel);
          this.emit("channel", channel);
        }
        channel.open();
        this.pendingDcepAck = streamId;
      }
      return;
    }
    const deliver = () => {
      let channel = this.channels.get(streamId);
      if (!channel) {
        channel = new DataChannel({ id: streamId, label: `stream-${streamId}` });
        channel.open();
        this.channels.set(streamId, channel);
        this.emit("channel", channel);
      }
      const isString = payloadProtocolId === DataChannelPayloadProtocol.STRING || payloadProtocolId === DataChannelPayloadProtocol.STRING_EMPTY;
      const data = isString ? fromUtf8(payload) : payload;
      channel.messagesReceived++;
      channel.bytesReceived += payload.length;
      channel.emit("message", { data, streamId, streamSequence });
      this.emit("message", { channel, data, streamId, streamSequence });
    };
    if (unordered) {
      deliver();
      return;
    }
    const expected = this.nextExpectedStreamSequence.get(streamId) || 0;
    if (streamSequence === expected) {
      deliver();
      let next = (expected + 1) & 0xffff;
      const queue = this.orderedQueues.get(streamId) || new Map();
      while (queue.has(next)) {
        const queued = queue.get(next);
        queue.delete(next);
        const savedPayload = queued.payload;
        const savedPpid = queued.payloadProtocolId;
        const savedSequence = next;
        next = (next + 1) & 0xffff;
        this.nextExpectedStreamSequence.set(streamId, next);
        const channel = this.channels.get(streamId);
        const isString = savedPpid === DataChannelPayloadProtocol.STRING || savedPpid === DataChannelPayloadProtocol.STRING_EMPTY;
        const data = isString ? fromUtf8(savedPayload) : savedPayload;
        if (channel) {
          channel.messagesReceived++;
          channel.bytesReceived += savedPayload.length;
          channel.emit("message", { data, streamId, streamSequence: savedSequence });
        }
        this.emit("message", { channel, data, streamId, streamSequence: savedSequence });
      }
      this.nextExpectedStreamSequence.set(streamId, next);
      this.orderedQueues.set(streamId, queue);
    } else if (((streamSequence - expected) & 0xffff) < 32768) {
      if (!this.orderedQueues.has(streamId)) this.orderedQueues.set(streamId, new Map());
      this.orderedQueues.get(streamId).set(streamSequence, { payload, payloadProtocolId });
    }
  }
  heartbeat(nowMs = 0) {
    const info = utf8(`hb:${this.heartbeatSequence++}:${nowMs}`);
    return this.packet([{ type: SctpChunkType.HEARTBEAT, info }]);
  }
  shutdown() {
    this.state = "shutdown-sent";
    return this.packet([{ type: SctpChunkType.SHUTDOWN, cumulativeTsnAck: this.cumulativeTsnAckToSend || 0 }]);
  }
  abort(reason = "abort") {
    this.state = "closed";
    return this.packet([{ type: SctpChunkType.ABORT, reason }]);
  }
  snapshot() {
    return {
      state: this.state,
      localTag: this.localTag,
      remoteTag: this.remoteTag,
      nextTsn: this.nextTsn,
      cumulativeAckReceived: this.cumulativeAckReceived,
      cumulativeTsnAckToSend: this.cumulativeTsnAckToSend,
      unacked: this.unacked.size,
      cwnd: this.cwnd,
      ssthresh: this.ssthresh,
      bytesInFlight: this.bytesInFlight,
      srttMs: this.srttMs,
      rtoMs: this.rtoMs,
      channels: [...this.channels.values()].map((c) => ({ id: c.id, label: c.label, readyState: c.readyState, ordered: c.ordered })),
      stats: { ...this.stats },
    };
  }
}
export function runSctpHandshake({ seed = 200 } = {}) {
  const client = new SctpAssociation({ role: "client", rng: new DeterministicRandom(seed) });
  const server = new SctpAssociation({ role: "server", rng: new DeterministicRandom(seed + 1) });
  const init = client.initiate();
  const initAck = server.handlePacket(init)[0];
  const cookieEcho = client.handlePacket(initAck)[0];
  const cookieAck = server.handlePacket(cookieEcho)[0];
  client.handlePacket(cookieAck);
  assert(client.state === "established" && server.state === "established", "BAD_SCTP_STATE", "sctp handshake failed");
  return { client, server };
}
export function deliverPackets(from, to, packets, nowMs = 0) {
  const responses = [];
  for (const packet of packets) responses.push(...to.handlePacket(packet, nowMs));
  if (responses.length) {
    for (const response of responses) from.handlePacket(response, nowMs + 1);
  }
  return responses;
}
export function sctpFail(message) {
  fail("BAD_SCTP", message);
}
