import { SipError } from "./errors.mjs";
export class RtpPacket {
  constructor({
    version = 2, padding = false, extension = false, marker = false,
    payloadType = 0, sequenceNumber = 0, timestamp = 0, ssrc = 0,
    csrcs = [], payload = new Uint8Array(0), extensionProfile = 0,
    extensionData = new Uint8Array(0),
  }) {
    this.version = version;
    this.padding = padding;
    this.extension = extension;
    this.marker = marker;
    this.payloadType = payloadType;
    this.sequenceNumber = sequenceNumber & 0xffff;
    this.timestamp = timestamp >>> 0;
    this.ssrc = ssrc >>> 0;
    this.csrcs = csrcs.map((c) => c >>> 0);
    this.payload = payload instanceof Uint8Array ? payload : Uint8Array.from(payload);
    this.extensionProfile = extensionProfile;
    this.extensionData = extensionData instanceof Uint8Array
      ? extensionData : Uint8Array.from(extensionData);
  }
  get headerLength() {
    let len = 12 + this.csrcs.length * 4;
    if (this.extension) len += 4 + Math.ceil(this.extensionData.length / 4) * 4;
    return len;
  }
  encode() {
    if (this.version !== 2) throw new SipError("RTP version must be 2");
    if (this.csrcs.length > 15) throw new SipError("too many CSRCs");
    if (this.payloadType < 0 || this.payloadType > 127) {
      throw new SipError("payload type out of range");
    }
    const extWords = this.extension ? Math.ceil(this.extensionData.length / 4) : 0;
    const total = this.headerLength + this.payload.length;
    const buffer = new Uint8Array(total);
    const view = new DataView(buffer.buffer);
    buffer[0] = (this.version << 6) | (this.padding ? 0x20 : 0) |
      (this.extension ? 0x10 : 0) | this.csrcs.length;
    buffer[1] = (this.marker ? 0x80 : 0) | this.payloadType;
    view.setUint16(2, this.sequenceNumber, false);
    view.setUint32(4, this.timestamp, false);
    view.setUint32(8, this.ssrc, false);
    let offset = 12;
    for (const csrc of this.csrcs) {
      view.setUint32(offset, csrc, false);
      offset += 4;
    }
    if (this.extension) {
      view.setUint16(offset, this.extensionProfile, false);
      view.setUint16(offset + 2, extWords, false);
      offset += 4;
      buffer.set(this.extensionData, offset);
      offset += extWords * 4;
    }
    buffer.set(this.payload, offset);
    return buffer;
  }
  static decode(bytes) {
    const buffer = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes);
    if (buffer.length < 12) throw new SipError("RTP packet too short");
    const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
    const version = buffer[0] >> 6;
    if (version !== 2) throw new SipError(`unsupported RTP version ${version}`);
    const padding = (buffer[0] & 0x20) !== 0;
    const extension = (buffer[0] & 0x10) !== 0;
    const cc = buffer[0] & 0x0f;
    const marker = (buffer[1] & 0x80) !== 0;
    const payloadType = buffer[1] & 0x7f;
    const sequenceNumber = view.getUint16(2, false);
    const timestamp = view.getUint32(4, false);
    const ssrc = view.getUint32(8, false);
    let offset = 12;
    const csrcs = [];
    for (let i = 0; i < cc; i++) {
      if (offset + 4 > buffer.length) throw new SipError("truncated CSRC list");
      csrcs.push(view.getUint32(offset, false));
      offset += 4;
    }
    let extensionProfile = 0;
    let extensionData = new Uint8Array(0);
    if (extension) {
      if (offset + 4 > buffer.length) throw new SipError("truncated RTP extension");
      extensionProfile = view.getUint16(offset, false);
      const extWords = view.getUint16(offset + 2, false);
      offset += 4;
      if (offset + extWords * 4 > buffer.length) {
        throw new SipError("truncated RTP extension data");
      }
      extensionData = buffer.slice(offset, offset + extWords * 4);
      offset += extWords * 4;
    }
    let payloadEnd = buffer.length;
    if (padding) {
      const padLen = buffer[buffer.length - 1];
      if (padLen === 0 || padLen > buffer.length - offset) {
        throw new SipError("invalid RTP padding");
      }
      payloadEnd -= padLen;
    }
    const payload = buffer.slice(offset, payloadEnd);
    return new RtpPacket({
      version, padding, extension, marker, payloadType, sequenceNumber,
      timestamp, ssrc, csrcs, payload, extensionProfile, extensionData,
    });
  }
  clone() {
    return new RtpPacket({
      version: this.version, padding: this.padding, extension: this.extension,
      marker: this.marker, payloadType: this.payloadType,
      sequenceNumber: this.sequenceNumber, timestamp: this.timestamp,
      ssrc: this.ssrc, csrcs: [...this.csrcs], payload: Uint8Array.from(this.payload),
      extensionProfile: this.extensionProfile,
      extensionData: Uint8Array.from(this.extensionData),
    });
  }
}
export function seqDiff(a, b) {
  let diff = (a - b) & 0xffff;
  if (diff >= 0x8000) diff -= 0x10000;
  return diff;
}
export function isSeqNewer(a, b) {
  return seqDiff(a, b) > 0;
}
export class RtpSender {
  constructor({ ssrc = 0x12345678, payloadType = 0, clockRate = 8000, ptimeMs = 20, initialSeq = 0, initialTimestamp = 0 }) {
    this.ssrc = ssrc >>> 0;
    this.payloadType = payloadType;
    this.clockRate = clockRate;
    this.ptimeMs = ptimeMs;
    this.sequenceNumber = initialSeq & 0xffff;
    this.timestamp = initialTimestamp >>> 0;
    this.packetsSent = 0;
    this.bytesSent = 0;
    this.markerNext = true;
  }
  get samplesPerPacket() {
    return Math.round((this.clockRate * this.ptimeMs) / 1000);
  }
  packetize(payload, { marker = null, timestampAdvance = null } = {}) {
    const packet = new RtpPacket({
      marker: marker === null ? this.markerNext : marker,
      payloadType: this.payloadType,
      sequenceNumber: this.sequenceNumber,
      timestamp: this.timestamp,
      ssrc: this.ssrc,
      payload: payload instanceof Uint8Array ? payload : Uint8Array.from(payload),
    });
    this.sequenceNumber = (this.sequenceNumber + 1) & 0xffff;
    const advance = timestampAdvance === null ? this.samplesPerPacket : timestampAdvance;
    this.timestamp = (this.timestamp + advance) >>> 0;
    this.markerNext = false;
    this.packetsSent++;
    this.bytesSent += packet.payload.length;
    return packet;
  }
  packetizeStream(data, frameSize) {
    const bytes = data instanceof Uint8Array ? data : Uint8Array.from(data);
    const packets = [];
    for (let offset = 0; offset < bytes.length; offset += frameSize) {
      packets.push(this.packetize(bytes.slice(offset, offset + frameSize)));
    }
    if (bytes.length === 0) packets.push(this.packetize(new Uint8Array(0)));
    return packets;
  }
  markTalkSpurt() {
    this.markerNext = true;
  }
  setPayloadType(pt) {
    this.payloadType = pt;
    this.markerNext = true;
  }
}
export class RtpReceiverStats {
  constructor() {
    this.ssrc = null;
    this.baseSeq = null;
    this.maxSeq = null;
    this.cycles = 0;
    this.packetsReceived = 0;
    this.duplicates = 0;
    this.jitter = 0;
    this.lastTransit = null;
    this.lastTimestamp = null;
  }
  receive(packet, arrivalMs) {
    if (this.ssrc === null) {
      this.ssrc = packet.ssrc;
      this.baseSeq = packet.sequenceNumber;
      this.maxSeq = packet.sequenceNumber;
    }
    const diff = seqDiff(packet.sequenceNumber, this.maxSeq);
    let isDuplicate = false;
    if (this.packetsReceived > 0 && diff === 0) {
      isDuplicate = true;
      this.duplicates++;
    } else if (diff > 0) {
      if (packet.sequenceNumber < this.maxSeq && diff > 0) this.cycles++;
      this.maxSeq = packet.sequenceNumber;
    }
    if (!isDuplicate) this.packetsReceived++;
    const transit = arrivalMs - packet.timestamp / 8;
    if (this.lastTransit !== null) {
      const d = Math.abs(transit - this.lastTransit);
      this.jitter += (d - this.jitter) / 16;
    }
    this.lastTransit = transit;
    this.lastTimestamp = packet.timestamp;
    return { duplicate: isDuplicate, jitter: this.jitter };
  }
  get expected() {
    if (this.baseSeq === null) return 0;
    const extendedMax = this.cycles * 65536 + this.maxSeq;
    return extendedMax - this.baseSeq + 1;
  }
  get lost() {
    return Math.max(0, this.expected - this.packetsReceived);
  }
  get lossFraction() {
    if (this.expected === 0) return 0;
    return this.lost / this.expected;
  }
}
export class JitterBuffer {
  constructor({ capacity = 50, targetDelayMs = 60, ptimeMs = 20 }) {
    this.capacity = capacity;
    this.targetDelayMs = targetDelayMs;
    this.ptimeMs = ptimeMs;
    this.buffer = new Map();
    this.nextSeq = null;
    this.played = 0;
    this.droppedLate = 0;
    this.droppedOverflow = 0;
    this.concealed = 0;
    this.underruns = 0;
  }
  get size() {
    return this.buffer.size;
  }
  get depthMs() {
    return this.buffer.size * this.ptimeMs;
  }
  push(packet, arrivalMs = 0) {
    void arrivalMs;
    if (this.nextSeq === null) this.nextSeq = packet.sequenceNumber;
    if (seqDiff(packet.sequenceNumber, this.nextSeq) < 0) {
      this.droppedLate++;
      return false;
    }
    if (this.buffer.has(packet.sequenceNumber)) return false;
    if (this.buffer.size >= this.capacity) {
      this.droppedOverflow++;
      return false;
    }
    this.buffer.set(packet.sequenceNumber, packet);
    return true;
  }
  pop() {
    if (this.nextSeq === null) return null;
    const packet = this.buffer.get(this.nextSeq);
    if (packet) {
      this.buffer.delete(this.nextSeq);
      this.nextSeq = (this.nextSeq + 1) & 0xffff;
      this.played++;
      return packet;
    }
    if (this.buffer.size > 0) {
      let smallest = null;
      let smallestDiff = Infinity;
      for (const seq of this.buffer.keys()) {
        const diff = seqDiff(seq, this.nextSeq);
        if (diff > 0 && diff < smallestDiff) {
          smallestDiff = diff;
          smallest = seq;
        }
      }
      if (smallest !== null && smallestDiff <= 3) {
        this.concealed++;
        this.nextSeq = (this.nextSeq + 1) & 0xffff;
        return null;
      }
      if (smallest !== null) {
        this.nextSeq = smallest;
        return this.pop();
      }
    }
    this.underruns++;
    return null;
  }
  drain() {
    const out = [];
    let guard = 0;
    while (this.buffer.size > 0 && guard++ < this.capacity * 4) {
      const packet = this.pop();
      if (packet) out.push(packet);
    }
    return out;
  }
  flush() {
    const count = this.buffer.size;
    this.buffer.clear();
    this.nextSeq = null;
    return count;
  }
  stats() {
    return {
      size: this.size, depthMs: this.depthMs, played: this.played,
      droppedLate: this.droppedLate, droppedOverflow: this.droppedOverflow,
      concealed: this.concealed, underruns: this.underruns,
    };
  }
}
export const DTMF_EVENTS = {
  "0": 0, "1": 1, "2": 2, "3": 3, "4": 4, "5": 5, "6": 6, "7": 7,
  "8": 8, "9": 9, "*": 10, "#": 11, A: 12, B: 13, C: 14, D: 15,
};
export const DTMF_CHARS = Object.fromEntries(
  Object.entries(DTMF_EVENTS).map(([ch, code]) => [code, ch]),
);
export function encodeDtmfPayload(digit, { end = false, volume = 10, duration = 160 } = {}) {
  const event = DTMF_EVENTS[String(digit).toUpperCase()];
  if (event === undefined) throw new SipError(`invalid DTMF digit: ${digit}`);
  if (volume < 0 || volume > 63) throw new SipError("DTMF volume out of range");
  if (duration < 0 || duration > 65535) throw new SipError("DTMF duration out of range");
  const payload = new Uint8Array(4);
  payload[0] = event;
  payload[1] = (end ? 0x80 : 0) | volume;
  payload[2] = (duration >> 8) & 0xff;
  payload[3] = duration & 0xff;
  return payload;
}
export function decodeDtmfPayload(payload) {
  const bytes = payload instanceof Uint8Array ? payload : Uint8Array.from(payload);
  if (bytes.length < 4) throw new SipError("DTMF payload too short");
  const event = bytes[0];
  return {
    event,
    digit: DTMF_CHARS[event] ?? null,
    end: (bytes[1] & 0x80) !== 0,
    reserved: (bytes[1] & 0x40) !== 0,
    volume: bytes[1] & 0x3f,
    duration: (bytes[2] << 8) | bytes[3],
  };
}
export class DtmfSender {
  constructor({ sender, payloadType = 101, clockRate = 8000 }) {
    this.sender = sender;
    this.payloadType = payloadType;
    this.clockRate = clockRate;
  }
  sendDigit(digit, { durationMs = 100, volume = 10, retransmits = 3 } = {}) {
    const totalSamples = Math.round((this.clockRate * durationMs) / 1000);
    const stepSamples = Math.round((this.clockRate * 20) / 1000);
    const packets = [];
    const startTimestamp = this.sender.timestamp;
    const startSeq = this.sender.sequenceNumber;
    const savedPt = this.sender.payloadType;
    this.sender.payloadType = this.payloadType;
    let sent = 0;
    let first = true;
    while (sent < totalSamples) {
      const duration = Math.min(sent + stepSamples, totalSamples);
      const isLast = duration >= totalSamples;
      const payload = encodeDtmfPayload(digit, { end: isLast, volume, duration });
      const packet = new RtpPacket({
        marker: first,
        payloadType: this.payloadType,
        sequenceNumber: this.sender.sequenceNumber,
        timestamp: startTimestamp,
        ssrc: this.sender.ssrc,
        payload,
      });
      this.sender.sequenceNumber = (this.sender.sequenceNumber + 1) & 0xffff;
      this.sender.packetsSent++;
      packets.push(packet);
      first = false;
      sent += stepSamples;
      if (isLast) {
        for (let i = 1; i < retransmits; i++) {
          const repeat = packet.clone();
          repeat.marker = false;
          repeat.sequenceNumber = this.sender.sequenceNumber;
          this.sender.sequenceNumber = (this.sender.sequenceNumber + 1) & 0xffff;
          this.sender.packetsSent++;
          packets.push(repeat);
        }
      }
    }
    this.sender.timestamp = (startTimestamp + totalSamples) >>> 0;
    this.sender.payloadType = savedPt;
    this.sender.markerNext = true;
    void startSeq;
    return packets;
  }
  sendString(digits, opts = {}) {
    const all = [];
    for (const digit of String(digits)) {
      all.push(...this.sendDigit(digit, opts));
    }
    return all;
  }
}
export class DtmfReceiver {
  constructor({ payloadType = 101 } = {}) {
    this.payloadType = payloadType;
    this.current = null;
    this.digits = [];
    this.events = [];
    this.finishedKeys = new Set();
  }
  receive(packet) {
    if (packet.payloadType !== this.payloadType) return null;
    const decoded = decodeDtmfPayload(packet.payload);
    const key = `${packet.ssrc}:${packet.timestamp}:${decoded.digit}`;
    if (this.finishedKeys.has(key)) return null;
    if (packet.marker || !this.current || this.current.digit !== decoded.digit ||
        this.current.timestamp !== packet.timestamp) {
      if (this.current && !this.current.ended) this.finishCurrent();
      this.current = {
        digit: decoded.digit, timestamp: packet.timestamp,
        duration: decoded.duration, ended: false,
      };
    } else {
      this.current.duration = Math.max(this.current.duration, decoded.duration);
    }
    if (decoded.end && !this.current.ended) {
      this.current.ended = true;
      this.finishedKeys.add(key);
      this.finishCurrent();
      return decoded.digit;
    }
    return null;
  }
  finishCurrent() {
    if (!this.current) return;
    this.digits.push(this.current.digit);
    this.events.push({ ...this.current });
    this.current = null;
  }
  flush() {
    if (this.current) this.finishCurrent();
    return this.digits.join("");
  }
  get collected() {
    return this.digits.join("");
  }
  reset() {
    this.current = null;
    this.digits = [];
    this.events = [];
    this.finishedKeys = new Set();
  }
}
export class RtcpPacket {
  constructor({ packetType = 200, count = 0, length = 0, ssrc = 0, payload = new Uint8Array(0) }) {
    this.version = 2;
    this.padding = false;
    this.count = count;
    this.packetType = packetType;
    this.length = length;
    this.ssrc = ssrc >>> 0;
    this.payload = payload instanceof Uint8Array ? payload : Uint8Array.from(payload);
  }
  encode() {
    const totalWords = 2 + Math.ceil(this.payload.length / 4);
    const buffer = new Uint8Array(totalWords * 4);
    const view = new DataView(buffer.buffer);
    buffer[0] = (2 << 6) | (this.count & 0x1f);
    buffer[1] = this.packetType;
    view.setUint16(2, totalWords - 1, false);
    view.setUint32(4, this.ssrc, false);
    buffer.set(this.payload, 8);
    return buffer;
  }
  static decode(bytes) {
    const buffer = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes);
    if (buffer.length < 8) throw new SipError("RTCP packet too short");
    const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
    const version = buffer[0] >> 6;
    if (version !== 2) throw new SipError("unsupported RTCP version");
    const count = buffer[0] & 0x1f;
    const packetType = buffer[1];
    const length = view.getUint16(2, false);
    const ssrc = view.getUint32(4, false);
    const totalBytes = (length + 1) * 4;
    if (totalBytes > buffer.length) throw new SipError("truncated RTCP packet");
    return new RtcpPacket({
      packetType, count, length, ssrc, payload: buffer.slice(8, totalBytes),
    });
  }
}
export function buildSenderReport({ ssrc, ntpSeconds, ntpFraction, rtpTimestamp, packetCount, octetCount }) {
  const payload = new Uint8Array(20);
  const view = new DataView(payload.buffer);
  view.setUint32(0, ntpSeconds >>> 0, false);
  view.setUint32(4, ntpFraction >>> 0, false);
  view.setUint32(8, rtpTimestamp >>> 0, false);
  view.setUint32(12, packetCount >>> 0, false);
  view.setUint32(16, octetCount >>> 0, false);
  return new RtcpPacket({ packetType: 200, count: 0, ssrc, payload });
}
export function buildReceiverReport({ ssrc, reportSsrc, fractionLost, cumulativeLost, extendedSeq, jitter, lastSr, delaySinceLastSr }) {
  const payload = new Uint8Array(24);
  const view = new DataView(payload.buffer);
  view.setUint32(0, reportSsrc >>> 0, false);
  payload[4] = Math.round(Math.min(1, Math.max(0, fractionLost)) * 256) & 0xff;
  const lost = Math.max(-8388608, Math.min(8388607, cumulativeLost));
  payload[5] = (lost >> 16) & 0xff;
  payload[6] = (lost >> 8) & 0xff;
  payload[7] = lost & 0xff;
  view.setUint32(8, extendedSeq >>> 0, false);
  view.setUint32(12, jitter >>> 0, false);
  view.setUint32(16, lastSr >>> 0, false);
  view.setUint32(20, delaySinceLastSr >>> 0, false);
  return new RtcpPacket({ packetType: 201, count: 1, ssrc, payload });
}
export function buildBye({ ssrc, reason = "" }) {
  const reasonBytes = new TextEncoder().encode(reason);
  const payload = new Uint8Array(reason ? 1 + reasonBytes.length : 0);
  if (reason) {
    payload[0] = reasonBytes.length;
    payload.set(reasonBytes, 1);
  }
  return new RtcpPacket({ packetType: 203, count: 1, ssrc, payload });
}
export function g711EncodeSample(sample) {
  const clamped = Math.max(-32768, Math.min(32767, sample));
  const sign = clamped < 0 ? 0x80 : 0x00;
  let magnitude = Math.abs(clamped);
  magnitude = Math.min(magnitude, 32635);
  let exponent = 7;
  for (let expMask = 0x4000; exponent > 0 && (magnitude & expMask) === 0; exponent--, expMask >>= 1) {
    void expMask;
  }
  const mantissa = exponent === 0
    ? (magnitude >> 4) & 0x0f
    : (magnitude >> (exponent + 3)) & 0x0f;
  return (~(sign | (exponent << 4) | mantissa)) & 0xff;
}
export function g711DecodeSample(byte) {
  const inverted = ~byte & 0xff;
  const sign = inverted & 0x80;
  const exponent = (inverted >> 4) & 0x07;
  const mantissa = inverted & 0x0f;
  let magnitude = ((mantissa << 3) + 0x84) << exponent;
  magnitude -= 0x84;
  return sign ? -magnitude : magnitude;
}
export function encodePcmu(samples) {
  const out = new Uint8Array(samples.length);
  for (let i = 0; i < samples.length; i++) out[i] = g711EncodeSample(samples[i]);
  return out;
}
export function decodePcmu(bytes) {
  const out = new Int16Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) out[i] = g711DecodeSample(bytes[i]);
  return out;
}
