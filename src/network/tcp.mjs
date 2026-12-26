import {
  ByteReader,
  ByteWriter,
  bytesToString,
  pseudoHeaderChecksum,
  readU16,
  toBytes,
  writeU16,
} from "./bytes.mjs";
import { IP_PROTOCOL_TCP } from "./ip.mjs";
import { validatePort } from "./icmp-udp.mjs";

export const TCP_FLAG_FIN = 0x01;
export const TCP_FLAG_SYN = 0x02;
export const TCP_FLAG_RST = 0x04;
export const TCP_FLAG_PSH = 0x08;
export const TCP_FLAG_ACK = 0x10;
export const TCP_FLAG_URG = 0x20;
export const TCP_FLAG_ECE = 0x40;
export const TCP_FLAG_CWR = 0x80;
export const TCP_HEADER_SIZE = 20;
export const DEFAULT_MSS = 512;
export const DEFAULT_WINDOW = 8192;

export const TcpState = Object.freeze({
  CLOSED: "CLOSED",
  LISTEN: "LISTEN",
  SYN_SENT: "SYN_SENT",
  SYN_RECEIVED: "SYN_RECEIVED",
  ESTABLISHED: "ESTABLISHED",
  FIN_WAIT_1: "FIN_WAIT_1",
  FIN_WAIT_2: "FIN_WAIT_2",
  CLOSE_WAIT: "CLOSE_WAIT",
  CLOSING: "CLOSING",
  LAST_ACK: "LAST_ACK",
  TIME_WAIT: "TIME_WAIT",
});

export function tcpFlagsToString(flags) {
  const names = [];
  if (flags & TCP_FLAG_SYN) names.push("SYN");
  if (flags & TCP_FLAG_ACK) names.push("ACK");
  if (flags & TCP_FLAG_FIN) names.push("FIN");
  if (flags & TCP_FLAG_RST) names.push("RST");
  if (flags & TCP_FLAG_PSH) names.push("PSH");
  if (flags & TCP_FLAG_URG) names.push("URG");
  if (flags & TCP_FLAG_ECE) names.push("ECE");
  if (flags & TCP_FLAG_CWR) names.push("CWR");
  return names.length ? names.join("|") : "none";
}

export function encodeTcpSegment(options) {
  validatePort(options.srcPort);
  validatePort(options.dstPort);
  const payload = toBytes(options.payload ?? new Uint8Array(0));
  const optionsBytes = options.options ? toBytes(options.options) : new Uint8Array(0);
  if (optionsBytes.length % 4 !== 0) {
    throw new RangeError("TCP options must be padded to a multiple of 4 bytes");
  }
  const headerLength = TCP_HEADER_SIZE + optionsBytes.length;
  const writer = new ByteWriter(headerLength + payload.length);
  writer.u16(options.srcPort);
  writer.u16(options.dstPort);
  writer.u32((options.seq ?? 0) >>> 0);
  writer.u32((options.ack ?? 0) >>> 0);
  writer.u8(((headerLength / 4) << 4) & 0xf0);
  writer.u8(options.flags ?? 0);
  writer.u16(options.window ?? DEFAULT_WINDOW);
  writer.u16(0);
  writer.u16(options.urgentPointer ?? 0);
  writer.bytes(optionsBytes);
  writer.bytes(payload);
  const segment = writer.finish();
  if (options.srcIp && options.dstIp) {
    const checksum = pseudoHeaderChecksum(options.srcIp, options.dstIp, IP_PROTOCOL_TCP, segment);
    writeU16(segment, 16, checksum);
  }
  return segment;
}

export function decodeTcpSegment(segment, options = {}) {
  const data = toBytes(segment);
  if (data.length < TCP_HEADER_SIZE) {
    throw new RangeError("TCP segment too short");
  }
  const reader = new ByteReader(data);
  const srcPort = reader.u16();
  const dstPort = reader.u16();
  const seq = reader.u32();
  const ack = reader.u32();
  const offsetByte = reader.u8();
  const headerLength = (offsetByte >>> 4) * 4;
  if (headerLength < TCP_HEADER_SIZE || headerLength > data.length) {
    throw new RangeError("invalid TCP header length");
  }
  const flags = reader.u8();
  const window = reader.u16();
  const checksum = reader.u16();
  const urgentPointer = reader.u16();
  const tcpOptions = data.slice(TCP_HEADER_SIZE, headerLength);
  const payload = data.slice(headerLength);
  let checksumValid = null;
  if (options.srcIp && options.dstIp) {
    checksumValid = pseudoHeaderChecksum(options.srcIp, options.dstIp, IP_PROTOCOL_TCP, data) === 0;
  }
  return {
    srcPort,
    dstPort,
    seq,
    ack,
    headerLength,
    flags,
    flagsText: tcpFlagsToString(flags),
    syn: (flags & TCP_FLAG_SYN) !== 0,
    ackFlag: (flags & TCP_FLAG_ACK) !== 0,
    fin: (flags & TCP_FLAG_FIN) !== 0,
    rst: (flags & TCP_FLAG_RST) !== 0,
    psh: (flags & TCP_FLAG_PSH) !== 0,
    window,
    checksum,
    checksumValid,
    urgentPointer,
    options: tcpOptions,
    payload,
  };
}

export function encodeMssOption(mss) {
  const writer = new ByteWriter(4);
  writer.u8(2);
  writer.u8(4);
  writer.u16(mss);
  return writer.finish();
}

export function parseTcpOptions(optionsBytes) {
  const data = toBytes(optionsBytes);
  const parsed = { mss: null, windowScale: null, sackPermitted: false, timestamps: null };
  let offset = 0;
  while (offset < data.length) {
    const kind = data[offset];
    if (kind === 0) {
      break;
    }
    if (kind === 1) {
      offset += 1;
      continue;
    }
    if (offset + 1 >= data.length) {
      break;
    }
    const length = data[offset + 1];
    if (length < 2 || offset + length > data.length) {
      break;
    }
    const value = data.subarray(offset + 2, offset + length);
    if (kind === 2 && value.length === 2) {
      parsed.mss = readU16(value, 0);
    } else if (kind === 3 && value.length === 1) {
      parsed.windowScale = value[0];
    } else if (kind === 4) {
      parsed.sackPermitted = true;
    } else if (kind === 8 && value.length === 8) {
      const reader = new ByteReader(value);
      parsed.timestamps = { tsVal: reader.u32(), tsEcr: reader.u32() };
    }
    offset += length;
  }
  return parsed;
}

export function seqAdd(seq, delta) {
  return (seq + delta) >>> 0;
}

export function seqDiff(a, b) {
  let diff = (a >>> 0) - (b >>> 0);
  if (diff > 0x7fffffff) diff -= 4294967296;
  if (diff < -0x80000000) diff += 4294967296;
  return diff;
}

export function seqBefore(a, b) {
  return seqDiff(a, b) < 0;
}

export function seqAfter(a, b) {
  return seqDiff(a, b) > 0;
}

export class RttEstimator {
  constructor(options = {}) {
    this.srtt = null;
    this.rttvar = null;
    this.minRtoMs = options.minRtoMs ?? 50;
    this.maxRtoMs = options.maxRtoMs ?? 5000;
    this.initialRtoMs = options.initialRtoMs ?? 200;
    this.samples = 0;
  }

  sample(rttMs) {
    if (rttMs < 0) return this.rto();
    this.samples += 1;
    if (this.srtt === null) {
      this.srtt = rttMs;
      this.rttvar = rttMs / 2;
    } else {
      const error = Math.abs(this.srtt - rttMs);
      this.rttvar = 0.75 * this.rttvar + 0.25 * error;
      this.srtt = 0.875 * this.srtt + 0.125 * rttMs;
    }
    return this.rto();
  }

  rto() {
    if (this.srtt === null) {
      return this.initialRtoMs;
    }
    const value = this.srtt + Math.max(10, 4 * this.rttvar);
    return Math.min(this.maxRtoMs, Math.max(this.minRtoMs, Math.ceil(value)));
  }
}

export class TcpEndpoint {
  constructor(options) {
    this.clock = options.clock;
    this.localIp = options.localIp;
    this.localPort = options.localPort;
    this.remoteIp = options.remoteIp ?? null;
    this.remotePort = options.remotePort ?? null;
    this.sendSegment = options.sendSegment;
    this.mss = options.mss ?? DEFAULT_MSS;
    this.receiveWindow = options.receiveWindow ?? DEFAULT_WINDOW;
    this.initialSeq = (options.initialSeq ?? 1000) >>> 0;
    this.state = TcpState.CLOSED;
    this.sndUna = this.initialSeq;
    this.sndNxt = this.initialSeq;
    this.rcvNxt = null;
    this.peerWindow = DEFAULT_WINDOW;
    this.peerMss = DEFAULT_MSS;
    this.cwnd = this.mss;
    this.ssthresh = 65535;
    this.unacked = [];
    this.sendQueue = [];
    this.outOfOrder = new Map();
    this.finQueued = false;
    this.finSent = false;
    this.finReceived = false;
    this.rtt = new RttEstimator(options.rttOptions ?? {});
    this.rtoTimerId = null;
    this.rtoBackoff = 1;
    this.dupAckCount = 0;
    this.lastAckReceived = null;
    this.onData = null;
    this.onConnect = null;
    this.onClose = null;
    this.onReset = null;
    this.onStateChange = null;
    this.receivedBytes = [];
    this.receivedLength = 0;
    this.stats = {
      segmentsSent: 0,
      segmentsReceived: 0,
      bytesSent: 0,
      bytesReceived: 0,
      retransmissions: 0,
      fastRetransmissions: 0,
      dupAcks: 0,
      outOfOrderSegments: 0,
      resetsSent: 0,
      resetsReceived: 0,
      rtoTimeouts: 0,
      acksSent: 0,
      maxCwnd: this.cwnd,
    };
    this.stateHistory = [{ state: this.state, at: this.clock.now() }];
  }

  setState(next) {
    if (this.state === next) return;
    this.state = next;
    this.stateHistory.push({ state: next, at: this.clock.now() });
    if (this.onStateChange) {
      this.onStateChange(next, this);
    }
  }

  effectiveMss() {
    return Math.max(64, Math.min(this.mss, this.peerMss || this.mss));
  }

  inFlightBytes() {
    let total = 0;
    for (const segment of this.unacked) {
      total += segment.data.length;
    }
    return total;
  }

  sendWindowBytes() {
    return Math.max(0, Math.min(this.cwnd, this.peerWindow) - this.inFlightBytes());
  }

  connect(remoteIp, remotePort) {
    if (this.state !== TcpState.CLOSED) {
      throw new Error(`cannot connect from state ${this.state}`);
    }
    this.remoteIp = remoteIp;
    this.remotePort = remotePort;
    this.setState(TcpState.SYN_SENT);
    const syn = {
      seq: this.sndNxt,
      flags: TCP_FLAG_SYN,
      data: new Uint8Array(0),
      syn: true,
      fin: false,
      sentAt: this.clock.now(),
      retries: 0,
    };
    this.sndNxt = seqAdd(this.sndNxt, 1);
    this.unacked.push(syn);
    this.transmit(syn);
    this.armRtoTimer();
    return this;
  }

  acceptSyn(segment, remoteIp) {
    this.remoteIp = remoteIp;
    this.remotePort = segment.srcPort;
    this.rcvNxt = seqAdd(segment.seq, 1);
    const parsed = parseTcpOptions(segment.options);
    if (parsed.mss) {
      this.peerMss = parsed.mss;
    }
    this.peerWindow = segment.window;
    this.setState(TcpState.SYN_RECEIVED);
    const synAck = {
      seq: this.sndNxt,
      flags: TCP_FLAG_SYN | TCP_FLAG_ACK,
      data: new Uint8Array(0),
      syn: true,
      fin: false,
      sentAt: this.clock.now(),
      retries: 0,
    };
    this.sndNxt = seqAdd(this.sndNxt, 1);
    this.unacked.push(synAck);
    this.transmit(synAck);
    this.armRtoTimer();
    return this;
  }

  transmit(entry) {
    entry.sentAt = this.clock.now();
    const segment = encodeTcpSegment({
      srcPort: this.localPort,
      dstPort: this.remotePort,
      seq: entry.seq,
      ack: this.rcvNxt ?? 0,
      flags: entry.flags | (this.rcvNxt !== null && !entry.syn ? TCP_FLAG_ACK : entry.flags & TCP_FLAG_ACK),
      window: this.receiveWindow,
      payload: entry.data,
      options: entry.syn ? encodeMssOption(this.mss) : new Uint8Array(0),
      srcIp: this.localIp,
      dstIp: this.remoteIp,
    });
    this.stats.segmentsSent += 1;
    this.stats.bytesSent += entry.data.length;
    if (entry.flags & TCP_FLAG_ACK) {
      this.stats.acksSent += 1;
    }
    this.sendSegment(segment, this.remoteIp, this.remotePort);
  }

  sendPureAck() {
    if (this.rcvNxt === null || this.remotePort === null) {
      return;
    }
    const segment = encodeTcpSegment({
      srcPort: this.localPort,
      dstPort: this.remotePort,
      seq: this.sndNxt,
      ack: this.rcvNxt,
      flags: TCP_FLAG_ACK,
      window: this.receiveWindow,
      payload: new Uint8Array(0),
      srcIp: this.localIp,
      dstIp: this.remoteIp,
    });
    this.stats.segmentsSent += 1;
    this.stats.acksSent += 1;
    this.sendSegment(segment, this.remoteIp, this.remotePort);
  }

  sendReset(seq = null, ack = null) {
    if (this.remotePort === null) return;
    const flags = ack !== null ? TCP_FLAG_RST | TCP_FLAG_ACK : TCP_FLAG_RST;
    const segment = encodeTcpSegment({
      srcPort: this.localPort,
      dstPort: this.remotePort,
      seq: seq ?? this.sndNxt,
      ack: ack ?? 0,
      flags,
      window: 0,
      payload: new Uint8Array(0),
      srcIp: this.localIp,
      dstIp: this.remoteIp,
    });
    this.stats.resetsSent += 1;
    this.stats.segmentsSent += 1;
    this.sendSegment(segment, this.remoteIp, this.remotePort);
  }

  write(data) {
    const bytes = toBytes(data);
    if (this.state !== TcpState.ESTABLISHED && this.state !== TcpState.CLOSE_WAIT) {
      this.sendQueue.push(bytes);
      return bytes.length;
    }
    this.sendQueue.push(bytes);
    this.pump();
    return bytes.length;
  }

  pump() {
    if (this.state !== TcpState.ESTABLISHED && this.state !== TcpState.CLOSE_WAIT) {
      return;
    }
    while (this.sendQueue.length > 0) {
      const window = this.sendWindowBytes();
      if (window <= 0) {
        break;
      }
      const head = this.sendQueue[0];
      const chunkLength = Math.min(this.effectiveMss(), window, head.length);
      if (chunkLength <= 0) {
        break;
      }
      const chunk = head.slice(0, chunkLength);
      if (chunkLength === head.length) {
        this.sendQueue.shift();
      } else {
        this.sendQueue[0] = head.slice(chunkLength);
      }
      const entry = {
        seq: this.sndNxt,
        flags: TCP_FLAG_PSH | TCP_FLAG_ACK,
        data: chunk,
        syn: false,
        fin: false,
        sentAt: this.clock.now(),
        retries: 0,
      };
      this.sndNxt = seqAdd(this.sndNxt, chunk.length);
      this.unacked.push(entry);
      this.transmit(entry);
      this.armRtoTimer();
    }
    if (this.sendQueue.length === 0 && this.finQueued && !this.finSent) {
      this.sendFin();
    }
  }

  sendFin() {
    this.finSent = true;
    const entry = {
      seq: this.sndNxt,
      flags: TCP_FLAG_FIN | TCP_FLAG_ACK,
      data: new Uint8Array(0),
      syn: false,
      fin: true,
      sentAt: this.clock.now(),
      retries: 0,
    };
    this.sndNxt = seqAdd(this.sndNxt, 1);
    this.unacked.push(entry);
    this.transmit(entry);
    this.armRtoTimer();
    if (this.state === TcpState.ESTABLISHED) {
      this.setState(TcpState.FIN_WAIT_1);
    } else if (this.state === TcpState.CLOSE_WAIT) {
      this.setState(TcpState.LAST_ACK);
    }
  }

  close() {
    if (this.state === TcpState.CLOSED || this.state === TcpState.TIME_WAIT) {
      return;
    }
    if (this.state === TcpState.LISTEN || this.state === TcpState.SYN_SENT) {
      this.cancelRtoTimer();
      this.setState(TcpState.CLOSED);
      if (this.onClose) this.onClose(this);
      return;
    }
    this.finQueued = true;
    if (this.sendQueue.length === 0 && this.state !== TcpState.FIN_WAIT_1 && this.state !== TcpState.LAST_ACK) {
      if (this.state === TcpState.ESTABLISHED || this.state === TcpState.CLOSE_WAIT) {
        this.sendFin();
      }
    } else {
      this.pump();
    }
  }

  abort() {
    this.sendReset();
    this.cancelRtoTimer();
    this.unacked = [];
    this.sendQueue = [];
    this.setState(TcpState.CLOSED);
    if (this.onReset) this.onReset(this);
  }

  armRtoTimer() {
    if (this.rtoTimerId !== null) {
      return;
    }
    if (this.unacked.length === 0) {
      return;
    }
    const delay = this.rtt.rto() * this.rtoBackoff;
    this.rtoTimerId = this.clock.schedule(delay, () => {
      this.rtoTimerId = null;
      this.handleRto();
    });
  }

  cancelRtoTimer() {
    if (this.rtoTimerId !== null) {
      this.clock.cancel(this.rtoTimerId);
      this.rtoTimerId = null;
    }
  }

  restartRtoTimer() {
    this.cancelRtoTimer();
    this.armRtoTimer();
  }

  handleRto() {
    if (this.unacked.length === 0 || this.state === TcpState.CLOSED) {
      return;
    }
    this.stats.rtoTimeouts += 1;
    this.ssthresh = Math.max(2 * this.effectiveMss(), Math.floor(this.cwnd / 2));
    this.cwnd = this.effectiveMss();
    this.rtoBackoff = Math.min(8, this.rtoBackoff * 2);
    const oldest = this.unacked[0];
    oldest.retries += 1;
    if (oldest.retries > 12) {
      this.abort();
      return;
    }
    this.stats.retransmissions += 1;
    this.transmit(oldest);
    this.armRtoTimer();
  }

  handleAck(segment) {
    const ack = segment.ack;
    if (seqDiff(ack, this.sndNxt) > 0) {
      return false;
    }
    if (seqDiff(ack, this.sndUna) <= 0) {
      if (
        this.state === TcpState.ESTABLISHED &&
        segment.payload.length === 0 &&
        !segment.fin &&
        !segment.syn &&
        this.unacked.length > 0 &&
        this.lastAckReceived === ack
      ) {
        this.dupAckCount += 1;
        this.stats.dupAcks += 1;
        if (this.dupAckCount === 3) {
          this.ssthresh = Math.max(2 * this.effectiveMss(), Math.floor(this.cwnd / 2));
          this.cwnd = this.ssthresh + 3 * this.effectiveMss();
          const oldest = this.unacked[0];
          if (oldest) {
            oldest.retries += 1;
            this.stats.retransmissions += 1;
            this.stats.fastRetransmissions += 1;
            this.transmit(oldest);
          }
        }
      }
      return false;
    }
    this.dupAckCount = 0;
    this.lastAckReceived = ack;
    this.rtoBackoff = 1;
    let ackedBytes = 0;
    let ackedFin = false;
    let ackedSyn = false;
    const now = this.clock.now();
    const remaining = [];
    for (const entry of this.unacked) {
      const entryEnd = seqAdd(entry.seq, entry.data.length + (entry.syn ? 1 : 0) + (entry.fin ? 1 : 0));
      if (seqDiff(ack, entryEnd) >= 0) {
        ackedBytes += entry.data.length;
        if (entry.fin) ackedFin = true;
        if (entry.syn) ackedSyn = true;
        if (entry.retries === 0 && (entry.data.length > 0 || entry.syn)) {
          this.rtt.sample(Math.max(1, now - entry.sentAt));
        }
      } else {
        remaining.push(entry);
      }
    }
    this.unacked = remaining;
    this.sndUna = ack;
    if (ackedBytes > 0 || ackedSyn) {
      this.growCongestionWindow(Math.max(ackedBytes, this.effectiveMss()));
    }
    if (this.unacked.length === 0) {
      this.cancelRtoTimer();
    } else {
      this.restartRtoTimer();
    }
    if (this.state === TcpState.SYN_RECEIVED && ackedSyn) {
      this.setState(TcpState.ESTABLISHED);
      if (this.onConnect) this.onConnect(this);
      this.pump();
    } else if (this.state === TcpState.FIN_WAIT_1 && ackedFin) {
      this.setState(this.finReceived ? TcpState.TIME_WAIT : TcpState.FIN_WAIT_2);
      if (this.state === TcpState.TIME_WAIT) this.enterTimeWait();
    } else if (this.state === TcpState.CLOSING && ackedFin) {
      this.setState(TcpState.TIME_WAIT);
      this.enterTimeWait();
    } else if (this.state === TcpState.LAST_ACK && ackedFin) {
      this.finishClose();
    }
    this.pump();
    return true;
  }

  growCongestionWindow(ackedBytes) {
    if (this.cwnd < this.ssthresh) {
      this.cwnd += Math.min(ackedBytes, this.effectiveMss() * 2);
    } else {
      const increment = Math.max(1, Math.floor((this.effectiveMss() * this.effectiveMss()) / this.cwnd));
      this.cwnd += increment;
    }
    if (this.cwnd > this.stats.maxCwnd) {
      this.stats.maxCwnd = this.cwnd;
    }
  }

  enterTimeWait() {
    this.clock.schedule(200, () => {
      if (this.state === TcpState.TIME_WAIT) {
        this.finishClose();
      }
    });
  }

  finishClose() {
    this.cancelRtoTimer();
    this.setState(TcpState.CLOSED);
    if (this.onClose) this.onClose(this);
  }

  deliverInOrder(data) {
    if (data.length === 0) return;
    this.receivedBytes.push(new Uint8Array(data));
    this.receivedLength += data.length;
    this.stats.bytesReceived += data.length;
    if (this.onData) {
      this.onData(new Uint8Array(data), this);
    }
  }

  drainOutOfOrder() {
    let progressed = true;
    while (progressed) {
      progressed = false;
      for (const [seq, entry] of [...this.outOfOrder.entries()]) {
        const diff = seqDiff(seq, this.rcvNxt);
        if (diff <= 0) {
          const overlap = -diff;
          if (overlap < entry.data.length) {
            this.deliverInOrder(entry.data.subarray(overlap));
            this.rcvNxt = seqAdd(this.rcvNxt, entry.data.length - overlap);
          }
          this.outOfOrder.delete(seq);
          progressed = true;
          if (entry.fin && !this.finReceived) {
            this.handlePeerFin();
          }
        }
      }
    }
  }

  handlePeerFin() {
    this.finReceived = true;
    this.rcvNxt = seqAdd(this.rcvNxt, 1);
    this.sendPureAck();
    if (this.state === TcpState.ESTABLISHED) {
      this.setState(TcpState.CLOSE_WAIT);
      if (this.onClose) this.onClose(this);
    } else if (this.state === TcpState.FIN_WAIT_1) {
      this.setState(TcpState.CLOSING);
    } else if (this.state === TcpState.FIN_WAIT_2) {
      this.setState(TcpState.TIME_WAIT);
      this.enterTimeWait();
    } else if (this.state === TcpState.SYN_RECEIVED) {
      this.setState(TcpState.CLOSE_WAIT);
    }
  }

  handleDataSegment(segment) {
    if (this.rcvNxt === null) {
      return;
    }
    const payload = segment.payload;
    const hasFin = segment.fin;
    if (payload.length === 0 && !hasFin) {
      return;
    }
    const diff = seqDiff(segment.seq, this.rcvNxt);
    if (diff === 0) {
      if (payload.length > 0) {
        this.deliverInOrder(payload);
        this.rcvNxt = seqAdd(this.rcvNxt, payload.length);
      }
      this.drainOutOfOrder();
      if (hasFin && seqDiff(seqAdd(segment.seq, payload.length), this.rcvNxt) === 0) {
        this.handlePeerFin();
        return;
      }
      this.sendPureAck();
      return;
    }
    if (diff > 0) {
      this.stats.outOfOrderSegments += 1;
      if (!this.outOfOrder.has(segment.seq)) {
        this.outOfOrder.set(segment.seq, { data: new Uint8Array(payload), fin: hasFin });
      }
      this.sendPureAck();
      return;
    }
    const overlap = -diff;
    if (overlap < payload.length) {
      const fresh = payload.subarray(overlap);
      this.deliverInOrder(fresh);
      this.rcvNxt = seqAdd(this.rcvNxt, fresh.length);
      this.drainOutOfOrder();
      if (hasFin) {
        this.handlePeerFin();
        return;
      }
    }
    this.sendPureAck();
  }

  receiveSegment(segment, remoteIp) {
    this.stats.segmentsReceived += 1;
    if (segment.checksumValid === false) {
      return false;
    }
    if (segment.rst) {
      this.stats.resetsReceived += 1;
      this.cancelRtoTimer();
      this.unacked = [];
      this.setState(TcpState.CLOSED);
      if (this.onReset) this.onReset(this);
      if (this.onClose) this.onClose(this);
      return true;
    }
    this.peerWindow = segment.window;
    if (this.state === TcpState.SYN_SENT) {
      if (segment.syn && segment.ackFlag) {
        const expectedAck = seqAdd(this.initialSeq, 1);
        if (segment.ack !== expectedAck) {
          this.sendReset(0, segment.seq);
          return false;
        }
        this.rcvNxt = seqAdd(segment.seq, 1);
        const parsed = parseTcpOptions(segment.options);
        if (parsed.mss) this.peerMss = parsed.mss;
        this.handleAck(segment);
        this.setState(TcpState.ESTABLISHED);
        this.sendPureAck();
        if (this.onConnect) this.onConnect(this);
        this.pump();
        return true;
      }
      if (segment.syn && !segment.ackFlag) {
        this.rcvNxt = seqAdd(segment.seq, 1);
        this.setState(TcpState.SYN_RECEIVED);
        const synAck = {
          seq: this.sndNxt,
          flags: TCP_FLAG_SYN | TCP_FLAG_ACK,
          data: new Uint8Array(0),
          syn: true,
          fin: false,
          sentAt: this.clock.now(),
          retries: 0,
        };
        this.sndNxt = seqAdd(this.sndNxt, 1);
        this.unacked.push(synAck);
        this.transmit(synAck);
        this.armRtoTimer();
        return true;
      }
      return false;
    }
    if (segment.syn && this.state === TcpState.SYN_RECEIVED) {
      const synAck = this.unacked.find((entry) => entry.syn);
      if (synAck) {
        this.transmit(synAck);
      }
      return true;
    }
    if (segment.ackFlag) {
      this.handleAck(segment);
    }
    if (segment.payload.length > 0 || segment.fin) {
      if (
        this.state === TcpState.ESTABLISHED ||
        this.state === TcpState.FIN_WAIT_1 ||
        this.state === TcpState.FIN_WAIT_2 ||
        this.state === TcpState.CLOSE_WAIT ||
        this.state === TcpState.SYN_RECEIVED
      ) {
        this.handleDataSegment(segment);
      }
    }
    return true;
  }

  receivedData() {
    const out = new Uint8Array(this.receivedLength);
    let offset = 0;
    for (const chunk of this.receivedBytes) {
      out.set(chunk, offset);
      offset += chunk.length;
    }
    return out;
  }

  receivedText() {
    return bytesToString(this.receivedData());
  }

  describe() {
    return {
      state: this.state,
      localIp: this.localIp,
      localPort: this.localPort,
      remoteIp: this.remoteIp,
      remotePort: this.remotePort,
      sndUna: this.sndUna,
      sndNxt: this.sndNxt,
      rcvNxt: this.rcvNxt,
      cwnd: this.cwnd,
      ssthresh: this.ssthresh,
      peerWindow: this.peerWindow,
      inFlightBytes: this.inFlightBytes(),
      queuedBytes: this.sendQueue.reduce((sum, chunk) => sum + chunk.length, 0),
      rtoMs: this.rtt.rto(),
      srttMs: this.rtt.srtt,
      stats: { ...this.stats },
      stateHistory: [...this.stateHistory],
    };
  }
}

export class TcpListener {
  constructor({ localIp, localPort, clock, sendSegmentFor, initialSeqFor, mss }) {
    this.localIp = localIp;
    this.localPort = localPort;
    this.clock = clock;
    this.sendSegmentFor = sendSegmentFor;
    this.initialSeqFor = initialSeqFor;
    this.mss = mss;
    this.onConnection = null;
    this.connections = [];
    this.backlog = 16;
    this.closed = false;
  }

  handleSyn(segment, remoteIp) {
    if (this.closed) {
      return null;
    }
    const existing = this.connections.find(
      (conn) => conn.remoteIp === remoteIp && conn.remotePort === segment.srcPort && conn.state !== TcpState.CLOSED,
    );
    if (existing) {
      existing.receiveSegment(segment, remoteIp);
      return existing;
    }
    if (this.connections.filter((c) => c.state === TcpState.SYN_RECEIVED).length >= this.backlog) {
      return null;
    }
    const endpoint = new TcpEndpoint({
      clock: this.clock,
      localIp: this.localIp,
      localPort: this.localPort,
      mss: this.mss,
      initialSeq: this.initialSeqFor ? this.initialSeqFor() : 5000 + this.connections.length * 1000,
      sendSegment: (bytes, dstIp) => this.sendSegmentFor(bytes, dstIp),
    });
    this.connections.push(endpoint);
    endpoint.acceptSyn(segment, remoteIp);
    if (this.onConnection) {
      this.onConnection(endpoint);
    }
    return endpoint;
  }

  close() {
    this.closed = true;
    for (const conn of this.connections) {
      if (conn.state !== TcpState.CLOSED) {
        conn.close();
      }
    }
  }
}
