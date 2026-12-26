import {
  ByteReader,
  ByteWriter,
  bytesToString,
  checksumValid,
  formatIpv4,
  internetChecksum,
  pseudoHeaderChecksum,
  readU16,
  toBytes,
  writeU16,
} from "./bytes.mjs";
import { IP_PROTOCOL_UDP } from "./ip.mjs";

export const ICMP_ECHO_REPLY = 0;
export const ICMP_DEST_UNREACHABLE = 3;
export const ICMP_ECHO_REQUEST = 8;
export const ICMP_TIME_EXCEEDED = 11;

export function icmpTypeName(type) {
  switch (type) {
    case ICMP_ECHO_REPLY:
      return "echo-reply";
    case ICMP_DEST_UNREACHABLE:
      return "destination-unreachable";
    case ICMP_ECHO_REQUEST:
      return "echo-request";
    case ICMP_TIME_EXCEEDED:
      return "time-exceeded";
    default:
      return `icmp-${type}`;
  }
}

export function encodeIcmpPacket({ type, code = 0, identifier = 0, sequence = 0, payload = new Uint8Array(0), restOfHeader = 0 }) {
  const body = toBytes(payload);
  const writer = new ByteWriter(8 + body.length);
  writer.u8(type);
  writer.u8(code);
  writer.u16(0);
  if (type === ICMP_ECHO_REQUEST || type === ICMP_ECHO_REPLY) {
    writer.u16(identifier);
    writer.u16(sequence);
  } else {
    writer.u32(restOfHeader >>> 0);
  }
  writer.bytes(body);
  const packet = writer.finish();
  writeU16(packet, 2, internetChecksum(packet));
  return packet;
}

export function decodeIcmpPacket(packet) {
  const data = toBytes(packet);
  if (data.length < 8) {
    throw new RangeError("ICMP packet too short");
  }
  const reader = new ByteReader(data);
  const type = reader.u8();
  const code = reader.u8();
  const checksum = reader.u16();
  let identifier = null;
  let sequence = null;
  let restOfHeader = null;
  if (type === ICMP_ECHO_REQUEST || type === ICMP_ECHO_REPLY) {
    identifier = reader.u16();
    sequence = reader.u16();
  } else {
    restOfHeader = reader.u32();
  }
  return {
    type,
    typeName: icmpTypeName(type),
    code,
    checksum,
    checksumValid: checksumValid(data),
    identifier,
    sequence,
    restOfHeader,
    payload: reader.rest(),
  };
}

export function buildEchoRequest(identifier, sequence, payload) {
  const body = payload === undefined ? defaultPingPayload(sequence) : toBytes(payload);
  return encodeIcmpPacket({
    type: ICMP_ECHO_REQUEST,
    code: 0,
    identifier,
    sequence,
    payload: body,
  });
}

export function buildEchoReply(requestPacket) {
  const request = decodeIcmpPacket(requestPacket);
  if (request.type !== ICMP_ECHO_REQUEST) {
    throw new RangeError("can only reply to an echo request");
  }
  return encodeIcmpPacket({
    type: ICMP_ECHO_REPLY,
    code: 0,
    identifier: request.identifier,
    sequence: request.sequence,
    payload: request.payload,
  });
}

export function defaultPingPayload(sequence, size = 32) {
  const out = new Uint8Array(size);
  for (let i = 0; i < size; i += 1) {
    out[i] = (sequence + i) & 0xff;
  }
  return out;
}

export class PingSession {
  constructor({ identifier = 1, send, clock, timeoutMs = 1000 }) {
    this.identifier = identifier & 0xffff;
    this.send = send;
    this.clock = clock;
    this.timeoutMs = timeoutMs;
    this.nextSequence = 1;
    this.pending = new Map();
    this.results = [];
    this.stats = { sent: 0, received: 0, lost: 0, duplicates: 0 };
  }

  ping(payload) {
    const sequence = this.nextSequence;
    this.nextSequence = (this.nextSequence + 1) & 0xffff;
    const packet = buildEchoRequest(this.identifier, sequence, payload);
    const sentAt = this.clock.now();
    const entry = { sequence, sentAt, done: false, result: null };
    this.pending.set(sequence, entry);
    this.stats.sent += 1;
    this.send(packet, sequence);
    this.clock.schedule(this.timeoutMs, () => {
      if (!entry.done) {
        entry.done = true;
        entry.result = { sequence, ok: false, rttMs: null, reason: "timeout" };
        this.results.push(entry.result);
        this.stats.lost += 1;
        this.pending.delete(sequence);
      }
    });
    return sequence;
  }

  handleReply(packet) {
    const decoded = decodeIcmpPacket(packet);
    if (decoded.type !== ICMP_ECHO_REPLY) {
      return null;
    }
    if (decoded.identifier !== this.identifier) {
      return null;
    }
    if (!decoded.checksumValid) {
      return null;
    }
    const entry = this.pending.get(decoded.sequence);
    if (!entry || entry.done) {
      this.stats.duplicates += 1;
      return null;
    }
    entry.done = true;
    const rttMs = this.clock.now() - entry.sentAt;
    entry.result = {
      sequence: decoded.sequence,
      ok: true,
      rttMs,
      payload: decoded.payload,
      payloadText: safeText(decoded.payload),
    };
    this.results.push(entry.result);
    this.stats.received += 1;
    this.pending.delete(decoded.sequence);
    return entry.result;
  }

  summary() {
    const rtts = this.results.filter((r) => r.ok).map((r) => r.rttMs);
    const sent = this.stats.sent;
    const received = this.stats.received;
    return {
      sent,
      received,
      lost: this.stats.lost,
      lossRate: sent === 0 ? 0 : (sent - received) / sent,
      minRttMs: rtts.length ? Math.min(...rtts) : null,
      maxRttMs: rtts.length ? Math.max(...rtts) : null,
      avgRttMs: rtts.length ? rtts.reduce((a, b) => a + b, 0) / rtts.length : null,
      results: [...this.results],
    };
  }
}

function safeText(bytes) {
  try {
    return bytesToString(bytes);
  } catch {
    return "";
  }
}

export const UDP_HEADER_SIZE = 8;

export function encodeUdpDatagram({ srcPort, dstPort, payload = new Uint8Array(0), srcIp = null, dstIp = null, checksum = true }) {
  validatePort(srcPort);
  validatePort(dstPort);
  const body = toBytes(payload);
  const length = UDP_HEADER_SIZE + body.length;
  if (length > 65535) {
    throw new RangeError("UDP datagram too large");
  }
  const writer = new ByteWriter(length);
  writer.u16(srcPort);
  writer.u16(dstPort);
  writer.u16(length);
  writer.u16(0);
  writer.bytes(body);
  const datagram = writer.finish();
  if (checksum && srcIp && dstIp) {
    let value = pseudoHeaderChecksum(srcIp, dstIp, IP_PROTOCOL_UDP, datagram);
    if (value === 0) {
      value = 0xffff;
    }
    writeU16(datagram, 6, value);
  }
  return datagram;
}

export function decodeUdpDatagram(datagram, options = {}) {
  const data = toBytes(datagram);
  if (data.length < UDP_HEADER_SIZE) {
    throw new RangeError("UDP datagram too short");
  }
  const srcPort = readU16(data, 0);
  const dstPort = readU16(data, 2);
  const length = readU16(data, 4);
  const checksum = readU16(data, 6);
  if (length < UDP_HEADER_SIZE || length > data.length) {
    throw new RangeError("invalid UDP length");
  }
  const payload = data.slice(UDP_HEADER_SIZE, length);
  let checksumValidValue = null;
  if (checksum !== 0 && options.srcIp && options.dstIp) {
    checksumValidValue =
      pseudoHeaderChecksum(options.srcIp, options.dstIp, IP_PROTOCOL_UDP, data.subarray(0, length)) === 0;
  }
  return {
    srcPort,
    dstPort,
    length,
    checksum,
    checksumValid: checksumValidValue,
    payload,
  };
}

export function validatePort(port) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new RangeError(`invalid port: ${port}`);
  }
  return port;
}

export function isWellKnownPort(port) {
  return port >= 0 && port < 1024;
}

export function isEphemeralPort(port) {
  return port >= 49152 && port <= 65535;
}

export class PortAllocator {
  constructor(start = 49152, end = 65535) {
    this.start = start;
    this.end = end;
    this.next = start;
    this.used = new Set();
  }

  allocate() {
    for (let attempts = 0; attempts <= this.end - this.start; attempts += 1) {
      const port = this.next;
      this.next = this.next >= this.end ? this.start : this.next + 1;
      if (!this.used.has(port)) {
        this.used.add(port);
        return port;
      }
    }
    throw new Error("no free ephemeral ports");
  }

  reserve(port) {
    validatePort(port);
    if (this.used.has(port)) {
      throw new Error(`port already in use: ${port}`);
    }
    this.used.add(port);
    return port;
  }

  release(port) {
    return this.used.delete(port);
  }

  isUsed(port) {
    return this.used.has(port);
  }
}

export class UdpSocket {
  constructor({ host, localPort }) {
    this.host = host;
    this.localPort = localPort;
    this.onMessage = null;
    this.closed = false;
    this.stats = { sent: 0, received: 0, bytesSent: 0, bytesReceived: 0 };
  }

  send(dstIp, dstPort, payload) {
    if (this.closed) {
      throw new Error("UDP socket is closed");
    }
    const body = toBytes(payload);
    this.stats.sent += 1;
    this.stats.bytesSent += body.length;
    return this.host.sendUdp({
      srcPort: this.localPort,
      dstIp: formatIpv4(dstIp),
      dstPort,
      payload: body,
    });
  }

  deliver(datagram, srcIp) {
    if (this.closed) {
      return false;
    }
    this.stats.received += 1;
    this.stats.bytesReceived += datagram.payload.length;
    if (this.onMessage) {
      this.onMessage({
        data: datagram.payload,
        text: safeText(datagram.payload),
        srcIp,
        srcPort: datagram.srcPort,
        dstPort: datagram.dstPort,
      });
    }
    return true;
  }

  close() {
    this.closed = true;
    if (this.host && typeof this.host.releaseUdpSocket === "function") {
      this.host.releaseUdpSocket(this);
    }
  }
}
