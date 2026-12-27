import { ByteWriter, ByteReader, crc32c } from './bytes.mjs';
import { clamp, Emitter } from './rng.mjs';

export const SCTP_CHUNK = {
  DATA: 0,
  INIT: 1,
  INIT_ACK: 2,
  SACK: 3,
  HEARTBEAT: 4,
  HEARTBEAT_ACK: 5,
  ABORT: 6,
  SHUTDOWN: 7,
  SHUTDOWN_ACK: 8,
  ERROR: 9,
  COOKIE_ECHO: 10,
  COOKIE_ACK: 11,
  FORWARD_TSN: 192,
};
export const SCTP_PARAM = { HEARTBEAT_INFO: 1, IPV4: 5, IPV6: 6, STATE_COOKIE: 7, SUPPORTED_EXTENSIONS: 0x8008, FORWARD_TSN_SUPPORTED: 0xc000 };
export const PPID = { DCEP: 50, STRING: 51, BINARY: 53, STRING_PARTIAL: 54, BINARY_PARTIAL: 57 };
export const DCEP_TYPE = { OPEN: 3, ACK: 2 };

export function encodeSctpPacket(options) {
  const writer = new ByteWriter();
  writer.u16(options.sourcePort);
  writer.u16(options.destinationPort);
  writer.u32(options.verificationTag >>> 0);
  writer.u32(0);
  for (const chunk of options.chunks) writer.bytes(encodeChunk(chunk));
  const packet = writer.toBuffer();
  const checksum = crc32c(packet);
  packet.writeUInt32LE(checksum, 8);
  return packet;
}

export function decodeSctpPacket(buffer) {
  if (buffer.length < 12) throw new RangeError('short SCTP packet');
  const sourcePort = buffer.readUInt16BE(0);
  const destinationPort = buffer.readUInt16BE(2);
  const verificationTag = buffer.readUInt32BE(4) >>> 0;
  const checksum = buffer.readUInt32LE(8) >>> 0;
  const zeroed = Buffer.from(buffer);
  zeroed.writeUInt32LE(0, 8);
  const expected = crc32c(zeroed);
  if (checksum !== expected) throw new Error('SCTP checksum mismatch');
  const chunks = [];
  let offset = 12;
  while (offset + 4 <= buffer.length) {
    const type = buffer[offset];
    const flags = buffer[offset + 1];
    const length = buffer.readUInt16BE(offset + 2);
    if (length < 4 || offset + length > buffer.length) throw new RangeError('bad SCTP chunk length');
    const value = buffer.subarray(offset + 4, offset + length);
    chunks.push(decodeChunk(type, flags, value));
    offset += length;
    while (offset % 4 !== 0 && offset < buffer.length) offset++;
  }
  return { sourcePort, destinationPort, verificationTag, checksum, chunks };
}

export function encodeChunk(chunk) {
  const writer = new ByteWriter();
  const value = encodeChunkValue(chunk);
  writer.u8(chunk.type);
  writer.u8(chunk.flags || 0);
  writer.u16(value.length + 4);
  writer.bytes(value);
  writer.padTo(4);
  return writer.toBuffer();
}

function encodeParameters(params) {
  const writer = new ByteWriter();
  for (const param of params || []) {
    writer.u16(param.type);
    writer.u16(param.value.length + 4);
    writer.bytes(param.value);
    writer.padTo(4);
  }
  return writer.toBuffer();
}

function decodeParameters(reader) {
  const params = [];
  while (reader.remaining() >= 4) {
    const type = reader.u16();
    const length = reader.u16();
    if (length < 4) throw new RangeError('bad SCTP parameter length');
    const value = reader.bytes(length - 4);
    reader.align(4);
    params.push({ type, value });
  }
  return params;
}

function encodeChunkValue(chunk) {
  const writer = new ByteWriter();
  if (chunk.type === SCTP_CHUNK.DATA) {
    writer.u32(chunk.tsn >>> 0);
    writer.u16(chunk.streamId);
    writer.u16(chunk.streamSequence & 0xffff);
    writer.u32(chunk.ppid >>> 0);
    writer.bytes(chunk.data);
    return writer.toBuffer();
  }
  if (chunk.type === SCTP_CHUNK.INIT || chunk.type === SCTP_CHUNK.INIT_ACK) {
    writer.u32(chunk.initiateTag >>> 0);
    writer.u32(chunk.advertisedRwnd >>> 0);
    writer.u16(chunk.outboundStreams);
    writer.u16(chunk.inboundStreams);
    writer.u32(chunk.initialTsn >>> 0);
    writer.bytes(encodeParameters(chunk.params));
    return writer.toBuffer();
  }
  if (chunk.type === SCTP_CHUNK.SACK) {
    writer.u32(chunk.cumulativeTsn >>> 0);
    writer.u32(chunk.advertisedRwnd >>> 0);
    writer.u16((chunk.gapBlocks || []).length);
    writer.u16((chunk.duplicateTsns || []).length);
    for (const gap of chunk.gapBlocks || []) {
      writer.u16(gap.start);
      writer.u16(gap.end);
    }
    for (const tsn of chunk.duplicateTsns || []) writer.u32(tsn >>> 0);
    return writer.toBuffer();
  }
  if (chunk.type === SCTP_CHUNK.HEARTBEAT || chunk.type === SCTP_CHUNK.HEARTBEAT_ACK) {
    writer.bytes(encodeParameters(chunk.params));
    return writer.toBuffer();
  }
  if (chunk.type === SCTP_CHUNK.COOKIE_ECHO || chunk.type === SCTP_CHUNK.COOKIE_ACK) {
    writer.bytes(chunk.cookie || Buffer.alloc(0));
    return writer.toBuffer();
  }
  if (chunk.type === SCTP_CHUNK.SHUTDOWN) {
    writer.u32(chunk.cumulativeTsn >>> 0);
    return writer.toBuffer();
  }
  if (chunk.type === SCTP_CHUNK.FORWARD_TSN) {
    writer.u32(chunk.newCumulativeTsn >>> 0);
    for (const stream of chunk.streams || []) {
      writer.u16(stream.streamId);
      writer.u16(stream.sequence & 0xffff);
    }
    return writer.toBuffer();
  }
  if (chunk.type === SCTP_CHUNK.ABORT || chunk.type === SCTP_CHUNK.ERROR) {
    writer.bytes(chunk.causes || Buffer.alloc(0));
    return writer.toBuffer();
  }
  return Buffer.from(chunk.value || []);
}

function decodeChunk(type, flags, value) {
  const reader = new ByteReader(value);
  if (type === SCTP_CHUNK.DATA) {
    return {
      type,
      flags,
      unordered: (flags & 0x04) !== 0,
      beginning: (flags & 0x02) !== 0,
      ending: (flags & 0x01) !== 0,
      tsn: reader.u32(),
      streamId: reader.u16(),
      streamSequence: reader.u16(),
      ppid: reader.u32(),
      data: reader.rest(),
    };
  }
  if (type === SCTP_CHUNK.INIT || type === SCTP_CHUNK.INIT_ACK) {
    return {
      type,
      flags,
      initiateTag: reader.u32(),
      advertisedRwnd: reader.u32(),
      outboundStreams: reader.u16(),
      inboundStreams: reader.u16(),
      initialTsn: reader.u32(),
      params: decodeParameters(reader),
    };
  }
  if (type === SCTP_CHUNK.SACK) {
    const cumulativeTsn = reader.u32();
    const advertisedRwnd = reader.u32();
    const gapCount = reader.u16();
    const duplicateCount = reader.u16();
    const gapBlocks = [];
    for (let i = 0; i < gapCount; i++) gapBlocks.push({ start: reader.u16(), end: reader.u16() });
    const duplicateTsns = [];
    for (let i = 0; i < duplicateCount; i++) duplicateTsns.push(reader.u32());
    return { type, flags, cumulativeTsn, advertisedRwnd, gapBlocks, duplicateTsns };
  }
  if (type === SCTP_CHUNK.HEARTBEAT || type === SCTP_CHUNK.HEARTBEAT_ACK) {
    return { type, flags, params: decodeParameters(reader) };
  }
  if (type === SCTP_CHUNK.COOKIE_ECHO || type === SCTP_CHUNK.COOKIE_ACK) {
    return { type, flags, cookie: Buffer.from(value) };
  }
  if (type === SCTP_CHUNK.SHUTDOWN) return { type, flags, cumulativeTsn: reader.u32() };
  if (type === SCTP_CHUNK.FORWARD_TSN) {
    const newCumulativeTsn = reader.u32();
    const streams = [];
    while (reader.remaining() >= 4) streams.push({ streamId: reader.u16(), sequence: reader.u16() });
    return { type, flags, newCumulativeTsn, streams };
  }
  return { type, flags, value: Buffer.from(value) };
}

export function encodeDcepOpen(options) {
  const writer = new ByteWriter();
  writer.u8(DCEP_TYPE.OPEN);
  const channelType = options.unordered ? 0x80 : 0x00;
  writer.u8(channelType | (options.maxRetransmits !== undefined ? 0x01 : options.maxPacketLifeTime !== undefined ? 0x02 : 0x00));
  writer.u16(options.priority ?? 256);
  writer.u32(options.maxRetransmits ?? options.maxPacketLifeTime ?? 0);
  const label = Buffer.from(options.label || '', 'utf8');
  const protocol = Buffer.from(options.protocol || '', 'utf8');
  writer.u16(label.length);
  writer.u16(protocol.length);
  writer.bytes(label);
  writer.bytes(protocol);
  return writer.toBuffer();
}

export function decodeDcep(buffer) {
  const reader = new ByteReader(buffer);
  const type = reader.u8();
  if (type === DCEP_TYPE.ACK) return { type: 'ack' };
  if (type !== DCEP_TYPE.OPEN) throw new RangeError(`unknown DCEP message type ${type}`);
  const channelType = reader.u8();
  const priority = reader.u16();
  const reliability = reader.u32();
  const labelLength = reader.u16();
  const protocolLength = reader.u16();
  const label = reader.string(labelLength);
  const protocol = reader.string(protocolLength);
  const partialReliability = channelType & 0x03;
  return {
    type: 'open',
    unordered: (channelType & 0x80) !== 0,
    ordered: (channelType & 0x80) === 0,
    priority,
    maxRetransmits: partialReliability === 1 ? reliability : undefined,
    maxPacketLifeTime: partialReliability === 2 ? reliability : undefined,
    label,
    protocol,
  };
}

export function encodeDcepAck() {
  return Buffer.from([DCEP_TYPE.ACK]);
}

export class RtoEstimator {
  constructor(options = {}) {
    this.srttMs = null;
    this.rttvarMs = null;
    this.rtoMs = options.initialRtoMs ?? 1000;
    this.minRtoMs = options.minRtoMs ?? 200;
    this.maxRtoMs = options.maxRtoMs ?? 60000;
  }
  update(rttMs) {
    if (this.srttMs === null) {
      this.srttMs = rttMs;
      this.rttvarMs = rttMs / 2;
    } else {
      const error = Math.abs(this.srttMs - rttMs);
      this.rttvarMs = 0.75 * this.rttvarMs + 0.25 * error;
      this.srttMs = 0.875 * this.srttMs + 0.125 * rttMs;
    }
    this.rtoMs = clamp(this.srttMs + Math.max(10, 4 * this.rttvarMs), this.minRtoMs, this.maxRtoMs);
    return this.rtoMs;
  }
  backoff() {
    this.rtoMs = clamp(this.rtoMs * 2, this.minRtoMs, this.maxRtoMs);
    return this.rtoMs;
  }
}

export class DataChannelSim extends Emitter {
  constructor(association, options) {
    super();
    this.association = association;
    this.id = options.id;
    this.label = options.label || '';
    this.protocol = options.protocol || '';
    this.ordered = options.ordered !== false;
    this.maxRetransmits = options.maxRetransmits;
    this.maxPacketLifeTime = options.maxPacketLifeTime;
    this.readyState = options.readyState || 'connecting';
    this.bufferedAmount = 0;
    this.bufferedAmountLowThreshold = 0;
    this.messagesSent = 0;
    this.messagesReceived = 0;
    this.bytesSent = 0;
    this.bytesReceived = 0;
  }
  send(data) {
    if (this.readyState !== 'open') throw new Error(`data channel ${this.label} not open (${this.readyState})`);
    const isString = typeof data === 'string';
    const buffer = isString ? Buffer.from(data, 'utf8') : Buffer.from(data);
    this.association.sendUserData({
      streamId: this.id,
      ppid: isString ? PPID.STRING : PPID.BINARY,
      data: buffer,
      ordered: this.ordered,
      maxRetransmits: this.maxRetransmits,
      maxPacketLifeTime: this.maxPacketLifeTime,
      channel: this,
    });
    this.messagesSent++;
    this.bytesSent += buffer.length;
  }
  deliver(ppid, data) {
    this.messagesReceived++;
    this.bytesReceived += data.length;
    const payload = ppid === PPID.STRING || ppid === PPID.STRING_PARTIAL ? data.toString('utf8') : Buffer.from(data);
    this.emit('message', { data: payload, ppid });
    if (this.onmessage) this.onmessage({ data: payload });
  }
  setOpen() {
    if (this.readyState === 'open') return;
    this.readyState = 'open';
    this.emit('open', {});
    if (this.onopen) this.onopen({});
  }
  close() {
    if (this.readyState === 'closed') return;
    this.readyState = 'closed';
    this.emit('close', {});
    if (this.onclose) this.onclose({});
  }
  snapshot() {
    return {
      id: this.id,
      label: this.label,
      protocol: this.protocol,
      ordered: this.ordered,
      state: this.readyState,
      messagesSent: this.messagesSent,
      messagesReceived: this.messagesReceived,
      bytesSent: this.bytesSent,
      bytesReceived: this.bytesReceived,
      bufferedAmount: this.bufferedAmount,
    };
  }
}

export class SctpAssociation extends Emitter {
  constructor(options) {
    super();
    this.role = options.role || 'client';
    this.rng = options.rng;
    this.localPort = options.localPort || 5000;
    this.remotePort = options.remotePort || 5000;
    this.sendPacket = options.sendPacket || (() => {});
    this.mtu = options.mtu || 1200;
    this.state = 'closed';
    this.localTag = 0;
    this.remoteTag = 0;
    this.localInitialTsn = 0;
    this.nextTsn = 0;
    this.remoteInitialTsn = null;
    this.cumulativeAckTsn = null;
    this.highestReceivedTsn = null;
    this.receivedTsns = new Set();
    this.outstanding = new Map();
    this.sendQueue = [];
    this.streamSequences = new Map();
    this.expectedStreamSequences = new Map();
    this.reorderBuffer = new Map();
    this.fragmentBuffer = new Map();
    this.channels = new Map();
    this.nextStreamId = this.role === 'client' ? 0 : 1;
    this.rwnd = options.rwnd || 262144;
    this.peerRwnd = 262144;
    this.cwnd = 4 * 1200;
    this.ssthresh = 65536;
    this.bytesInFlight = 0;
    this.rto = new RtoEstimator();
    this.duplicateSackCount = 0;
    this.lastSackCumulative = null;
    this.cookie = null;
    this.lastHeartbeatMs = null;
    this.heartbeatIntervalMs = options.heartbeatIntervalMs ?? 30000;
    this.stats = {
      packetsSent: 0,
      packetsReceived: 0,
      dataChunksSent: 0,
      dataChunksReceived: 0,
      retransmits: 0,
      fastRetransmits: 0,
      sacksSent: 0,
      sacksReceived: 0,
      heartbeatsSent: 0,
      abandoned: 0,
    };
  }
  setState(state) {
    if (this.state === state) return;
    this.state = state;
    this.emit('statechange', state);
  }
  packet(chunks, verificationTag) {
    const buffer = encodeSctpPacket({
      sourcePort: this.localPort,
      destinationPort: this.remotePort,
      verificationTag: verificationTag ?? this.remoteTag,
      chunks,
    });
    this.stats.packetsSent++;
    this.sendPacket(buffer);
    return buffer;
  }
  connect(nowMs) {
    if (this.state !== 'closed') return;
    this.localTag = this.rng.nextUint32() || 1;
    this.localInitialTsn = this.rng.nextUint32();
    this.nextTsn = this.localInitialTsn;
    this.setState('cookie-wait');
    this.lastInitMs = nowMs;
    this.packet(
      [
        {
          type: SCTP_CHUNK.INIT,
          initiateTag: this.localTag,
          advertisedRwnd: this.rwnd,
          outboundStreams: 65535,
          inboundStreams: 65535,
          initialTsn: this.localInitialTsn,
          params: [{ type: SCTP_PARAM.FORWARD_TSN_SUPPORTED, value: Buffer.alloc(0) }],
        },
      ],
      0,
    );
  }
  createDataChannel(label, options = {}) {
    const id = options.id ?? this.nextStreamId;
    if (options.id === undefined) this.nextStreamId += 2;
    if (this.channels.has(id)) throw new RangeError(`data channel id ${id} already exists`);
    const channel = new DataChannelSim(this, {
      id,
      label,
      protocol: options.protocol || '',
      ordered: options.ordered !== false,
      maxRetransmits: options.maxRetransmits,
      maxPacketLifeTime: options.maxPacketLifeTime,
    });
    this.channels.set(id, channel);
    if (this.state === 'established') this.sendDcepOpen(channel);
    else channel.pendingOpen = true;
    return channel;
  }
  sendDcepOpen(channel) {
    const data = encodeDcepOpen({
      label: channel.label,
      protocol: channel.protocol,
      unordered: !channel.ordered,
      maxRetransmits: channel.maxRetransmits,
      maxPacketLifeTime: channel.maxPacketLifeTime,
    });
    this.sendUserData({ streamId: channel.id, ppid: PPID.DCEP, data, ordered: true, channel });
  }
  flushPendingChannels() {
    for (const channel of this.channels.values()) {
      if (channel.pendingOpen) {
        channel.pendingOpen = false;
        this.sendDcepOpen(channel);
      }
    }
  }
  sendUserData(options) {
    const maxFragment = Math.max(64, this.mtu - 12 - 16);
    const data = Buffer.from(options.data);
    const streamSequence = options.ordered ? this.nextStreamSequence(options.streamId) : 0;
    const fragments = [];
    if (data.length === 0) fragments.push(Buffer.alloc(0));
    for (let offset = 0; offset < data.length; offset += maxFragment) {
      fragments.push(data.subarray(offset, offset + maxFragment));
    }
    fragments.forEach((fragment, index) => {
      const chunk = {
        type: SCTP_CHUNK.DATA,
        flags: (options.ordered ? 0 : 0x04) | (index === 0 ? 0x02 : 0) | (index === fragments.length - 1 ? 0x01 : 0),
        tsn: this.nextTsn,
        streamId: options.streamId,
        streamSequence,
        ppid: options.ppid,
        data: Buffer.from(fragment),
        sentAtMs: null,
        retransmitCount: 0,
        maxRetransmits: options.maxRetransmits,
        maxPacketLifeTime: options.maxPacketLifeTime,
        enqueuedAtMs: options.nowMs ?? this.nowMs ?? null,
        channel: options.channel || null,
      };
      this.nextTsn = (this.nextTsn + 1) >>> 0;
      this.sendQueue.push(chunk);
      if (options.channel) options.channel.bufferedAmount += fragment.length;
    });
    this.pumpSendQueue(options.nowMs ?? this.nowMs ?? 0);
  }
  nextStreamSequence(streamId) {
    const current = this.streamSequences.get(streamId) || 0;
    this.streamSequences.set(streamId, (current + 1) & 0xffff);
    return current;
  }
  pumpSendQueue(nowMs) {
    if (this.state !== 'established') return 0;
    let sent = 0;
    while (this.sendQueue.length) {
      const chunk = this.sendQueue[0];
      const size = chunk.data.length + 16;
      const window = Math.min(this.cwnd, this.peerRwnd);
      if (this.bytesInFlight + size > window && this.bytesInFlight > 0) break;
      this.sendQueue.shift();
      chunk.sentAtMs = nowMs;
      this.outstanding.set(chunk.tsn, chunk);
      this.bytesInFlight += size;
      this.stats.dataChunksSent++;
      this.packet([chunk]);
      sent++;
    }
    return sent;
  }
  handlePacket(buffer, nowMs) {
    this.nowMs = nowMs;
    const packet = decodeSctpPacket(buffer);
    this.stats.packetsReceived++;
    for (const chunk of packet.chunks) this.handleChunk(chunk, packet, nowMs);
    return packet;
  }
  handleChunk(chunk, packet, nowMs) {
    if (chunk.type === SCTP_CHUNK.INIT) {
      this.remoteTag = chunk.initiateTag;
      this.remoteInitialTsn = chunk.initialTsn;
      this.cumulativeAckTsn = (chunk.initialTsn - 1) >>> 0;
      this.highestReceivedTsn = this.cumulativeAckTsn;
      if (!this.localTag) {
        this.localTag = this.rng.nextUint32() || 1;
        this.localInitialTsn = this.rng.nextUint32();
        this.nextTsn = this.localInitialTsn;
      }
      this.peerRwnd = chunk.advertisedRwnd;
      this.cookie = Buffer.concat([
        Buffer.from('net17cookie'),
        (() => {
          const writer = new ByteWriter();
          writer.u32(this.localTag);
          writer.u32(this.remoteTag);
          writer.u32(this.localInitialTsn);
          writer.u32(this.remoteInitialTsn);
          return writer.toBuffer();
        })(),
      ]);
      this.setState('cookie-echoed-pending');
      this.packet(
        [
          {
            type: SCTP_CHUNK.INIT_ACK,
            initiateTag: this.localTag,
            advertisedRwnd: this.rwnd,
            outboundStreams: 65535,
            inboundStreams: 65535,
            initialTsn: this.localInitialTsn,
            params: [{ type: SCTP_PARAM.STATE_COOKIE, value: this.cookie }],
          },
        ],
        this.remoteTag,
      );
      return;
    }
    if (chunk.type === SCTP_CHUNK.INIT_ACK) {
      this.remoteTag = chunk.initiateTag;
      this.remoteInitialTsn = chunk.initialTsn;
      this.cumulativeAckTsn = (chunk.initialTsn - 1) >>> 0;
      this.highestReceivedTsn = this.cumulativeAckTsn;
      this.peerRwnd = chunk.advertisedRwnd;
      const cookieParam = chunk.params.find((p) => p.type === SCTP_PARAM.STATE_COOKIE);
      this.cookie = cookieParam ? cookieParam.value : Buffer.alloc(0);
      this.setState('cookie-echoed');
      this.packet([{ type: SCTP_CHUNK.COOKIE_ECHO, cookie: this.cookie }], this.remoteTag);
      return;
    }
    if (chunk.type === SCTP_CHUNK.COOKIE_ECHO) {
      this.setState('established');
      this.packet([{ type: SCTP_CHUNK.COOKIE_ACK, cookie: Buffer.alloc(0) }], this.remoteTag);
      this.flushPendingChannels();
      this.pumpSendQueue(nowMs);
      this.emit('connected', {});
      return;
    }
    if (chunk.type === SCTP_CHUNK.COOKIE_ACK) {
      this.setState('established');
      this.flushPendingChannels();
      this.pumpSendQueue(nowMs);
      this.emit('connected', {});
      return;
    }
    if (chunk.type === SCTP_CHUNK.DATA) {
      this.handleDataChunk(chunk, nowMs);
      return;
    }
    if (chunk.type === SCTP_CHUNK.SACK) {
      this.handleSack(chunk, nowMs);
      return;
    }
    if (chunk.type === SCTP_CHUNK.HEARTBEAT) {
      this.packet([{ type: SCTP_CHUNK.HEARTBEAT_ACK, params: chunk.params }], this.remoteTag);
      return;
    }
    if (chunk.type === SCTP_CHUNK.HEARTBEAT_ACK) {
      const info = chunk.params.find((p) => p.type === SCTP_PARAM.HEARTBEAT_INFO);
      if (info && info.value.length >= 8) {
        const sentAt = Number(info.value.readBigUInt64BE(0));
        this.rto.update(Math.max(1, nowMs - sentAt));
      }
      return;
    }
    if (chunk.type === SCTP_CHUNK.FORWARD_TSN) {
      this.cumulativeAckTsn = chunk.newCumulativeTsn;
      for (const stream of chunk.streams) {
        this.expectedStreamSequences.set(stream.streamId, (stream.sequence + 1) & 0xffff);
        this.drainReorderBuffer(stream.streamId);
      }
      this.sendSack();
      return;
    }
    if (chunk.type === SCTP_CHUNK.SHUTDOWN) {
      this.setState('shutdown-ack-sent');
      this.packet([{ type: SCTP_CHUNK.SHUTDOWN_ACK }], this.remoteTag);
      return;
    }
    if (chunk.type === SCTP_CHUNK.SHUTDOWN_ACK) {
      this.setState('closed');
      return;
    }
    if (chunk.type === SCTP_CHUNK.ABORT) {
      this.setState('closed');
      this.emit('abort', chunk);
    }
  }
  handleDataChunk(chunk, nowMs) {
    this.stats.dataChunksReceived++;
    const duplicate = this.receivedTsns.has(chunk.tsn);
    if (!duplicate) {
      this.receivedTsns.add(chunk.tsn);
      if (this.highestReceivedTsn === null || tsnAfter(chunk.tsn, this.highestReceivedTsn)) {
        this.highestReceivedTsn = chunk.tsn;
      }
      while (this.receivedTsns.has((this.cumulativeAckTsn + 1) >>> 0)) {
        this.cumulativeAckTsn = (this.cumulativeAckTsn + 1) >>> 0;
      }
      this.reassembleAndDeliver(chunk);
    }
    this.sendSack();
    void nowMs;
  }
  reassembleAndDeliver(chunk) {
    const key = `${chunk.streamId}:${chunk.streamSequence}:${chunk.ppid}:${chunk.unordered ? 'u' : 'o'}`;
    if (chunk.beginning && chunk.ending) {
      this.deliverMessage(chunk.streamId, chunk.streamSequence, chunk.ppid, chunk.data, chunk.unordered);
      return;
    }
    let assembly = this.fragmentBuffer.get(key);
    if (!assembly) {
      assembly = { parts: [], ppid: chunk.ppid, streamId: chunk.streamId, streamSequence: chunk.streamSequence, unordered: chunk.unordered };
      this.fragmentBuffer.set(key, assembly);
    }
    assembly.parts.push({ tsn: chunk.tsn, data: chunk.data, beginning: chunk.beginning, ending: chunk.ending });
    if (chunk.ending) {
      const sorted = assembly.parts.sort((a, b) => (tsnAfter(a.tsn, b.tsn) ? 1 : -1));
      const data = Buffer.concat(sorted.map((p) => p.data));
      this.fragmentBuffer.delete(key);
      this.deliverMessage(assembly.streamId, assembly.streamSequence, assembly.ppid, data, assembly.unordered);
    }
  }
  deliverMessage(streamId, streamSequence, ppid, data, unordered) {
    if (!unordered && ppid !== PPID.DCEP) {
      const expected = this.expectedStreamSequences.get(streamId);
      if (expected !== undefined && streamSequence !== expected) {
        if (!this.reorderBuffer.has(streamId)) this.reorderBuffer.set(streamId, new Map());
        this.reorderBuffer.get(streamId).set(streamSequence, { ppid, data });
        return;
      }
      this.expectedStreamSequences.set(streamId, (streamSequence + 1) & 0xffff);
      this.dispatchMessage(streamId, ppid, data);
      this.drainReorderBuffer(streamId);
      return;
    }
    if (!unordered && ppid === PPID.DCEP) {
      const expected = this.expectedStreamSequences.get(streamId);
      if (expected === undefined) this.expectedStreamSequences.set(streamId, (streamSequence + 1) & 0xffff);
      else if (streamSequence === expected) this.expectedStreamSequences.set(streamId, (streamSequence + 1) & 0xffff);
    }
    this.dispatchMessage(streamId, ppid, data);
  }
  drainReorderBuffer(streamId) {
    const buffer = this.reorderBuffer.get(streamId);
    if (!buffer) return;
    let expected = this.expectedStreamSequences.get(streamId);
    while (buffer.has(expected)) {
      const message = buffer.get(expected);
      buffer.delete(expected);
      this.expectedStreamSequences.set(streamId, (expected + 1) & 0xffff);
      this.dispatchMessage(streamId, message.ppid, message.data);
      expected = this.expectedStreamSequences.get(streamId);
    }
  }
  dispatchMessage(streamId, ppid, data) {
    if (ppid === PPID.DCEP) {
      const dcep = decodeDcep(data);
      if (dcep.type === 'open') {
        let channel = this.channels.get(streamId);
        if (!channel) {
          channel = new DataChannelSim(this, {
            id: streamId,
            label: dcep.label,
            protocol: dcep.protocol,
            ordered: dcep.ordered,
            maxRetransmits: dcep.maxRetransmits,
            maxPacketLifeTime: dcep.maxPacketLifeTime,
          });
          this.channels.set(streamId, channel);
          this.emit('datachannel', channel);
          if (this.ondatachannel) this.ondatachannel({ channel });
        }
        channel.setOpen();
        this.sendUserData({ streamId, ppid: PPID.DCEP, data: encodeDcepAck(), ordered: true, channel });
      } else if (dcep.type === 'ack') {
        const channel = this.channels.get(streamId);
        if (channel) channel.setOpen();
      }
      return;
    }
    const channel = this.channels.get(streamId);
    if (channel) channel.deliver(ppid, data);
    else this.emit('message', { streamId, ppid, data });
  }
  sendSack() {
    const gapBlocks = [];
    if (this.highestReceivedTsn !== null && tsnAfter(this.highestReceivedTsn, this.cumulativeAckTsn)) {
      let runStart = null;
      for (let tsn = (this.cumulativeAckTsn + 1) >>> 0; ; tsn = (tsn + 1) >>> 0) {
        const present = this.receivedTsns.has(tsn);
        const offset = (tsn - this.cumulativeAckTsn) >>> 0;
        if (present && runStart === null) runStart = offset;
        if (!present && runStart !== null) {
          gapBlocks.push({ start: runStart, end: offset - 1 });
          runStart = null;
        }
        if (tsn === this.highestReceivedTsn) {
          if (runStart !== null) gapBlocks.push({ start: runStart, end: offset });
          break;
        }
      }
    }
    this.stats.sacksSent++;
    this.packet(
      [
        {
          type: SCTP_CHUNK.SACK,
          cumulativeTsn: this.cumulativeAckTsn >>> 0,
          advertisedRwnd: this.rwnd,
          gapBlocks,
          duplicateTsns: [],
        },
      ],
      this.remoteTag,
    );
  }
  handleSack(chunk, nowMs) {
    this.stats.sacksReceived++;
    this.peerRwnd = chunk.advertisedRwnd;
    const acked = new Set();
    for (const [tsn, outstanding] of this.outstanding) {
      const offset = (tsn - chunk.cumulativeTsn) >>> 0;
      const cumulativeAcked = offset === 0 || offset > 0x80000000;
      let gapAcked = false;
      if (!cumulativeAcked) {
        for (const gap of chunk.gapBlocks) {
          if (offset >= gap.start && offset <= gap.end) gapAcked = true;
        }
      }
      if (cumulativeAcked || gapAcked) acked.add(tsn);
      void outstanding;
    }
    let ackedBytes = 0;
    for (const tsn of acked) {
      const outstanding = this.outstanding.get(tsn);
      if (!outstanding) continue;
      ackedBytes += outstanding.data.length + 16;
      this.bytesInFlight = Math.max(0, this.bytesInFlight - (outstanding.data.length + 16));
      if (outstanding.channel) {
        outstanding.channel.bufferedAmount = Math.max(0, outstanding.channel.bufferedAmount - outstanding.data.length);
      }
      if (outstanding.retransmitCount === 0 && outstanding.sentAtMs !== null) {
        this.rto.update(Math.max(1, nowMs - outstanding.sentAtMs));
      }
      this.outstanding.delete(tsn);
    }
    if (ackedBytes > 0) {
      if (this.cwnd < this.ssthresh) this.cwnd += ackedBytes;
      else this.cwnd += Math.max(1, Math.floor((1200 * 1200) / this.cwnd));
      this.duplicateSackCount = 0;
    } else if (chunk.cumulativeTsn === this.lastSackCumulative && this.outstanding.size > 0) {
      this.duplicateSackCount++;
      if (this.duplicateSackCount >= 3) {
        this.fastRetransmit(nowMs);
        this.duplicateSackCount = 0;
      }
    }
    this.lastSackCumulative = chunk.cumulativeTsn;
    this.pumpSendQueue(nowMs);
  }
  oldestOutstanding() {
    let oldest = null;
    for (const chunk of this.outstanding.values()) {
      if (!oldest || tsnAfter(oldest.tsn, chunk.tsn)) oldest = chunk;
    }
    return oldest;
  }
  fastRetransmit(nowMs) {
    const chunk = this.oldestOutstanding();
    if (!chunk) return false;
    this.ssthresh = Math.max(4 * 1200, Math.floor(this.cwnd / 2));
    this.cwnd = this.ssthresh;
    chunk.retransmitCount++;
    chunk.sentAtMs = nowMs;
    this.stats.fastRetransmits++;
    this.stats.retransmits++;
    this.packet([chunk], this.remoteTag);
    return true;
  }
  abandonChunk(chunk, nowMs) {
    this.outstanding.delete(chunk.tsn);
    this.bytesInFlight = Math.max(0, this.bytesInFlight - (chunk.data.length + 16));
    this.stats.abandoned++;
    this.packet(
      [
        {
          type: SCTP_CHUNK.FORWARD_TSN,
          newCumulativeTsn: chunk.tsn,
          streams: [{ streamId: chunk.streamId, sequence: chunk.streamSequence }],
        },
      ],
      this.remoteTag,
    );
    void nowMs;
  }
  tick(nowMs) {
    this.nowMs = nowMs;
    let actions = 0;
    if (this.state === 'cookie-wait' && nowMs - (this.lastInitMs || 0) > this.rto.rtoMs) {
      this.setState('closed');
      this.connect(nowMs);
      actions++;
    }
    for (const chunk of [...this.outstanding.values()]) {
      const age = nowMs - (chunk.sentAtMs ?? nowMs);
      if (chunk.maxRetransmits !== undefined && chunk.retransmitCount >= chunk.maxRetransmits && age > this.rto.rtoMs) {
        this.abandonChunk(chunk, nowMs);
        actions++;
        continue;
      }
      if (chunk.maxPacketLifeTime !== undefined && chunk.enqueuedAtMs !== null && nowMs - chunk.enqueuedAtMs > chunk.maxPacketLifeTime) {
        this.abandonChunk(chunk, nowMs);
        actions++;
        continue;
      }
      if (age > this.rto.rtoMs) {
        chunk.retransmitCount++;
        chunk.sentAtMs = nowMs;
        this.stats.retransmits++;
        this.ssthresh = Math.max(4 * 1200, Math.floor(this.cwnd / 2));
        this.cwnd = 4 * 1200;
        this.rto.backoff();
        this.packet([chunk], this.remoteTag);
        actions++;
      }
    }
    if (this.state === 'established' && (this.lastHeartbeatMs === null || nowMs - this.lastHeartbeatMs >= this.heartbeatIntervalMs)) {
      this.lastHeartbeatMs = nowMs;
      const info = Buffer.alloc(8);
      info.writeBigUInt64BE(BigInt(Math.floor(nowMs)), 0);
      this.stats.heartbeatsSent++;
      this.packet(
        [{ type: SCTP_CHUNK.HEARTBEAT, params: [{ type: SCTP_PARAM.HEARTBEAT_INFO, value: info }] }],
        this.remoteTag,
      );
      actions++;
    }
    actions += this.pumpSendQueue(nowMs);
    return actions;
  }
  shutdown() {
    if (this.state !== 'established') return;
    this.setState('shutdown-sent');
    this.packet([{ type: SCTP_CHUNK.SHUTDOWN, cumulativeTsn: this.cumulativeAckTsn >>> 0 }], this.remoteTag);
  }
  abort(reason = '') {
    this.packet([{ type: SCTP_CHUNK.ABORT, causes: Buffer.from(reason, 'utf8') }], this.remoteTag);
    this.setState('closed');
    for (const channel of this.channels.values()) channel.close();
  }
  snapshot() {
    return {
      state: this.state,
      localPort: this.localPort,
      remotePort: this.remotePort,
      cwnd: this.cwnd,
      ssthresh: this.ssthresh,
      peerRwnd: this.peerRwnd,
      bytesInFlight: this.bytesInFlight,
      outstandingChunks: this.outstanding.size,
      queuedChunks: this.sendQueue.length,
      rtoMs: this.rto.rtoMs,
      srttMs: this.rto.srttMs,
      channels: [...this.channels.values()].map((c) => c.snapshot()),
      ...this.stats,
    };
  }
}

export function tsnAfter(a, b) {
  const diff = (a - b) >>> 0;
  return diff !== 0 && diff < 0x80000000;
}

export function tsnDiff(a, b) {
  let diff = (a - b) >>> 0;
  if (diff >= 0x80000000) diff -= 0x100000000;
  return diff;
}
