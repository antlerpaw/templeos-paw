import { assert, concatBytes, DeterministicRandom, fail, readU16be, readU32be, seqDiff16, toBytes, utf8, fromUtf8, writeU16be, writeU32be } from "./util.mjs";
export const RtpExtensionProfile = { ONE_BYTE: 0xbeef, TWO_BYTE: 0x1000 };
export const RtcpType = { FIR: 192, NACK: 193, SMPTETC: 194, IJ: 195, SR: 200, RR: 201, SDES: 202, BYE: 203, APP: 204, RTPFB: 205, PSFB: 206, XR: 207, AVB: 208, RSI: 209, TOKEN: 210 };
export const RtpFbType = { NACK: 1, TMMBR: 3, TMMBN: 4, SR_REQ: 5, RAMS: 6, TLLEI: 7, ECN: 8, TRANSPORT_CC: 15 };
export const PsFbType = { PLI: 1, SLI: 2, RPSI: 3, FIR: 4, TSTR: 5, TSTN: 6, VBCM: 7, REMB: 15 };
export function isRtpPacket(bytes) {
  const b = toBytes(bytes);
  if (b.length < 12) return false;
  if ((b[0] >> 6) !== 2) return false;
  const payloadType = b[1] & 0x7f;
  if (payloadType >= 64 && payloadType <= 95) return false;
  return true;
}
export function isRtcpPacket(bytes) {
  const b = toBytes(bytes);
  if (b.length < 4) return false;
  if ((b[0] >> 6) !== 2) return false;
  const type = b[1];
  return type >= 192 && type <= 223;
}
export function demuxPacket(bytes) {
  const b = toBytes(bytes);
  if (b.length < 1) return "unknown";
  const first = b[0];
  if (first >= 128 && first <= 191) {
    if (b.length >= 2 && b[1] >= 192 && b[1] <= 223) return "rtcp";
    return "rtp";
  }
  if ((first & 0xc0) === 0 && b.length >= 20) return "stun";
  if (first >= 20 && first <= 64) return "dtls";
  return "unknown";
}
export class RtpPacket {
  constructor({ payloadType = 96, sequenceNumber = 0, timestamp = 0, ssrc = 0, csrcs = [], marker = false, payload = new Uint8Array(0), extensions = [], extensionProfile = RtpExtensionProfile.ONE_BYTE, padding = 0 } = {}) {
    this.version = 2;
    this.padding = padding;
    this.extensionProfile = extensionProfile;
    this.extensions = extensions;
    this.marker = marker;
    this.payloadType = payloadType;
    this.sequenceNumber = sequenceNumber & 0xffff;
    this.timestamp = timestamp >>> 0;
    this.ssrc = ssrc >>> 0;
    this.csrcs = csrcs.map((c) => c >>> 0);
    this.payload = toBytes(payload);
    assert(this.csrcs.length <= 15, "BAD_RTP", "too many csrcs");
    assert(payloadType >= 0 && payloadType <= 127, "BAD_RTP", "payload type out of range");
  }
  headerLength() {
    let length = 12 + this.csrcs.length * 4;
    if (this.extensions.length) length += 4 + this.encodeExtensions().length;
    return length;
  }
  encodeExtensions() {
    if (!this.extensions.length) return new Uint8Array(0);
    const parts = [];
    if (this.extensionProfile === RtpExtensionProfile.ONE_BYTE) {
      for (const ext of this.extensions) {
        assert(ext.id >= 1 && ext.id <= 14, "BAD_RTP", "one-byte extension id out of range");
        const value = toBytes(ext.value);
        assert(value.length >= 1 && value.length <= 16, "BAD_RTP", "one-byte extension value length");
        parts.push(Uint8Array.from([(ext.id << 4) | (value.length - 1)]), value);
      }
    } else {
      for (const ext of this.extensions) {
        assert(ext.id >= 1 && ext.id <= 255, "BAD_RTP", "two-byte extension id out of range");
        const value = toBytes(ext.value);
        assert(value.length <= 255, "BAD_RTP", "two-byte extension too long");
        parts.push(Uint8Array.from([ext.id, value.length]), value);
      }
    }
    let encoded = concatBytes(parts);
    const pad = (4 - (encoded.length % 4)) % 4;
    if (pad) encoded = concatBytes([encoded, new Uint8Array(pad)]);
    return encoded;
  }
  encode() {
    const extensionBytes = this.encodeExtensions();
    const hasExtension = this.extensions.length > 0;
    const headerLength = 12 + this.csrcs.length * 4 + (hasExtension ? 4 + extensionBytes.length : 0);
    const paddingLength = this.padding || 0;
    const out = new Uint8Array(headerLength + this.payload.length + paddingLength);
    out[0] = (2 << 6) | (paddingLength ? 0x20 : 0) | (hasExtension ? 0x10 : 0) | this.csrcs.length;
    out[1] = (this.marker ? 0x80 : 0) | (this.payloadType & 0x7f);
    writeU16be(out, 2, this.sequenceNumber);
    writeU32be(out, 4, this.timestamp);
    writeU32be(out, 8, this.ssrc);
    this.csrcs.forEach((csrc, i) => writeU32be(out, 12 + i * 4, csrc));
    let offset = 12 + this.csrcs.length * 4;
    if (hasExtension) {
      writeU16be(out, offset, this.extensionProfile);
      writeU16be(out, offset + 2, extensionBytes.length / 4);
      out.set(extensionBytes, offset + 4);
      offset += 4 + extensionBytes.length;
    }
    out.set(this.payload, offset);
    if (paddingLength) out[out.length - 1] = paddingLength;
    return out;
  }
  static decode(bytes) {
    const b = toBytes(bytes);
    assert(b.length >= 12, "BAD_RTP", "rtp packet too short");
    const version = b[0] >> 6;
    assert(version === 2, "BAD_RTP", "rtp version must be 2");
    const hasPadding = Boolean(b[0] & 0x20);
    const hasExtension = Boolean(b[0] & 0x10);
    const csrcCount = b[0] & 0x0f;
    const marker = Boolean(b[1] & 0x80);
    const payloadType = b[1] & 0x7f;
    const sequenceNumber = readU16be(b, 2);
    const timestamp = readU32be(b, 4);
    const ssrc = readU32be(b, 8);
    let offset = 12;
    assert(offset + csrcCount * 4 <= b.length, "BAD_RTP", "csrc list truncated");
    const csrcs = [];
    for (let i = 0; i < csrcCount; i++) csrcs.push(readU32be(b, offset + i * 4));
    offset += csrcCount * 4;
    let extensionProfile = RtpExtensionProfile.ONE_BYTE;
    const extensions = [];
    if (hasExtension) {
      assert(offset + 4 <= b.length, "BAD_RTP", "extension header truncated");
      extensionProfile = readU16be(b, offset);
      const extensionWords = readU16be(b, offset + 2);
      const extensionLength = extensionWords * 4;
      assert(offset + 4 + extensionLength <= b.length, "BAD_RTP", "extension body truncated");
      const extBytes = b.slice(offset + 4, offset + 4 + extensionLength);
      extensions.push(...parseExtensions(extBytes, extensionProfile));
      offset += 4 + extensionLength;
    }
    let payloadEnd = b.length;
    let padding = 0;
    if (hasPadding) {
      padding = b[b.length - 1];
      assert(padding > 0 && padding <= b.length - offset, "BAD_RTP", "invalid padding length");
      payloadEnd -= padding;
    }
    const packet = new RtpPacket({
      payloadType, sequenceNumber, timestamp, ssrc, csrcs, marker,
      payload: b.slice(offset, payloadEnd), extensions, extensionProfile, padding,
    });
    packet.headerLengthBytes = offset;
    return packet;
  }
  getExtension(id) {
    const ext = this.extensions.find((e) => e.id === id);
    return ext ? ext.value : null;
  }
  clone(overrides = {}) {
    return new RtpPacket({
      payloadType: this.payloadType, sequenceNumber: this.sequenceNumber, timestamp: this.timestamp,
      ssrc: this.ssrc, csrcs: this.csrcs, marker: this.marker, payload: this.payload,
      extensions: this.extensions, extensionProfile: this.extensionProfile, padding: this.padding,
      ...overrides,
    });
  }
}
export function parseExtensions(bytes, profile) {
  const extensions = [];
  let offset = 0;
  if (profile === RtpExtensionProfile.ONE_BYTE) {
    while (offset < bytes.length) {
      const header = bytes[offset++];
      if (header === 0) continue;
      const id = header >> 4;
      const length = (header & 0x0f) + 1;
      if (id === 15) break;
      assert(offset + length <= bytes.length, "BAD_RTP", "one-byte extension truncated");
      extensions.push({ id, value: bytes.slice(offset, offset + length) });
      offset += length;
    }
  } else {
    while (offset < bytes.length) {
      const id = bytes[offset++];
      if (id === 0) continue;
      assert(offset < bytes.length, "BAD_RTP", "two-byte extension truncated");
      const length = bytes[offset++];
      assert(offset + length <= bytes.length, "BAD_RTP", "two-byte extension body truncated");
      extensions.push({ id, value: bytes.slice(offset, offset + length) });
      offset += length;
    }
  }
  return extensions;
}
export function absSendTimeExtension(id, timestampMs) {
  const value = ((Math.floor(timestampMs / 1000) & 0x3f) << 18) | Math.floor(((timestampMs % 1000) / 1000) * 262144);
  return { id, value: Uint8Array.from([(value >>> 16) & 255, (value >>> 8) & 255, value & 255]) };
}
export function transportCcExtension(id, sequence) {
  const value = new Uint8Array(2);
  writeU16be(value, 0, sequence & 0xffff);
  return { id, value };
}
export function midExtension(id, mid) {
  return { id, value: utf8(mid) };
}
export function audioLevelExtension(id, levelDbov, voiceActivity = true) {
  return { id, value: Uint8Array.from([(voiceActivity ? 0x80 : 0) | (Math.abs(levelDbov) & 0x7f)]) };
}
export class RtpSender {
  constructor({ ssrc, payloadType = 96, clockRate = 90000, rng = new DeterministicRandom(71), initialSequence = null, initialTimestamp = null } = {}) {
    this.ssrc = ssrc ?? rng.nextU32();
    this.payloadType = payloadType;
    this.clockRate = clockRate;
    this.sequenceNumber = initialSequence ?? rng.int(0, 65535);
    this.timestamp = initialTimestamp ?? rng.nextU32();
    this.packetsSent = 0;
    this.bytesSent = 0;
    this.octetsSent = 0;
    this.lastSentAtMs = null;
    this.history = new Map();
    this.historyLimit = 512;
  }
  advanceTimestamp(durationMs) {
    this.timestamp = (this.timestamp + Math.round((durationMs / 1000) * this.clockRate)) >>> 0;
    return this.timestamp;
  }
  packetize(payload, { marker = false, timestamp = null, extensions = [], nowMs = 0 } = {}) {
    const packet = new RtpPacket({
      payloadType: this.payloadType,
      sequenceNumber: this.sequenceNumber,
      timestamp: timestamp ?? this.timestamp,
      ssrc: this.ssrc,
      marker,
      payload,
      extensions,
    });
    this.sequenceNumber = (this.sequenceNumber + 1) & 0xffff;
    this.packetsSent++;
    this.bytesSent += packet.encode().length;
    this.octetsSent += toBytes(payload).length;
    this.lastSentAtMs = nowMs;
    this.history.set(packet.sequenceNumber, { packet, sentAtMs: nowMs });
    if (this.history.size > this.historyLimit) {
      const oldest = this.history.keys().next().value;
      this.history.delete(oldest);
    }
    return packet;
  }
  fragment(payload, { mtu = 1200, markerOnLast = true, timestamp = null, extensions = [], nowMs = 0 } = {}) {
    const data = toBytes(payload);
    const maxPayload = mtu - 12 - 40;
    assert(maxPayload > 0, "BAD_RTP", "mtu too small");
    const packets = [];
    for (let offset = 0; offset < data.length || (data.length === 0 && offset === 0); offset += maxPayload) {
      const chunk = data.slice(offset, offset + maxPayload);
      const isLast = offset + maxPayload >= data.length;
      packets.push(this.packetize(chunk, { marker: markerOnLast && isLast, timestamp, extensions: packets.length === 0 ? extensions : [], nowMs }));
      if (data.length === 0) break;
    }
    return packets;
  }
  retransmit(sequenceNumber) {
    const entry = this.history.get(sequenceNumber & 0xffff);
    return entry ? entry.packet : null;
  }
  senderReportInfo(nowMs) {
    return {
      ssrc: this.ssrc,
      ntpTimestamp: ntpTimestamp(nowMs),
      rtpTimestamp: this.timestamp,
      packetCount: this.packetsSent,
      octetCount: this.octetsSent,
    };
  }
}
export function ntpTimestamp(nowMs) {
  const seconds = Math.floor(nowMs / 1000) + 2208988800;
  const fraction = Math.floor(((nowMs % 1000) / 1000) * 4294967296);
  return (BigInt(seconds >>> 0) << 32n) | BigInt(fraction >>> 0);
}
export function ntpToMs(ntp) {
  const seconds = Number(BigInt(ntp) >> 32n) - 2208988800;
  const fraction = Number(BigInt(ntp) & 0xffffffffn) / 4294967296;
  return Math.round((seconds + fraction) * 1000);
}
export function middle32(ntp) {
  return Number((BigInt(ntp) >> 16n) & 0xffffffffn) >>> 0;
}
export class ReceptionStats {
  constructor(ssrc, clockRate = 90000) {
    this.ssrc = ssrc;
    this.clockRate = clockRate;
    this.baseSequence = null;
    this.maxSequence = null;
    this.cycles = 0;
    this.received = 0;
    this.duplicates = 0;
    this.expectedPrior = 0;
    this.receivedPrior = 0;
    this.jitter = 0;
    this.lastTransit = null;
    this.lastRtpTimestamp = null;
    this.lastArrivalMs = null;
    this.lastSrNtpMiddle = 0;
    this.lastSrReceivedMs = null;
    this.seen = new Set();
  }
  update(packet, arrivalMs) {
    const seq = packet.sequenceNumber;
    if (this.baseSequence === null) {
      this.baseSequence = seq;
      this.maxSequence = seq;
    } else {
      const diff = seqDiff16(seq, this.maxSequence);
      if (diff > 0) {
        if (seq < this.maxSequence) this.cycles += 65536;
        this.maxSequence = seq;
      }
    }
    const extended = this.cycles + seq;
    if (this.seen.has(extended)) {
      this.duplicates++;
      return { duplicate: true, extended };
    }
    this.seen.add(extended);
    if (this.seen.size > 4096) {
      const sorted = [...this.seen].sort((a, b) => a - b);
      for (const old of sorted.slice(0, 1024)) this.seen.delete(old);
    }
    this.received++;
    const transit = arrivalMs * (this.clockRate / 1000) - packet.timestamp;
    if (this.lastTransit !== null) {
      const d = Math.abs(transit - this.lastTransit);
      this.jitter += (d - this.jitter) / 16;
    }
    this.lastTransit = transit;
    this.lastRtpTimestamp = packet.timestamp;
    this.lastArrivalMs = arrivalMs;
    return { duplicate: false, extended };
  }
  extendedHighestSequence() {
    if (this.maxSequence === null) return 0;
    return (this.cycles + this.maxSequence) >>> 0;
  }
  expected() {
    if (this.baseSequence === null) return 0;
    return this.cycles + this.maxSequence - this.baseSequence + 1;
  }
  cumulativeLost() {
    return Math.max(-8388608, Math.min(8388607, this.expected() - this.received));
  }
  fractionLost() {
    const expectedInterval = this.expected() - this.expectedPrior;
    const receivedInterval = this.received - this.receivedPrior;
    const lostInterval = expectedInterval - receivedInterval;
    this.expectedPrior = this.expected();
    this.receivedPrior = this.received;
    if (expectedInterval === 0 || lostInterval <= 0) return 0;
    return Math.min(255, Math.floor((lostInterval << 8) / expectedInterval));
  }
  reportBlock(nowMs) {
    const delaySinceLastSr = this.lastSrReceivedMs === null ? 0 : Math.max(0, Math.floor(((nowMs - this.lastSrReceivedMs) / 1000) * 65536));
    return {
      ssrc: this.ssrc,
      fractionLost: this.fractionLost(),
      cumulativeLost: this.cumulativeLost(),
      extendedHighestSequence: this.extendedHighestSequence(),
      jitter: Math.round(this.jitter),
      lastSr: this.lastSrNtpMiddle,
      delaySinceLastSr,
    };
  }
  noteSenderReport(ntp, receivedMs) {
    this.lastSrNtpMiddle = middle32(ntp);
    this.lastSrReceivedMs = receivedMs;
  }
  missingSequences(limit = 64) {
    if (this.baseSequence === null) return [];
    const missing = [];
    const highest = this.cycles + this.maxSequence;
    for (let ext = this.baseSequence; ext <= highest && missing.length < limit; ext++) {
      if (!this.seen.has(ext)) missing.push(ext & 0xffff);
    }
    return missing;
  }
}
function encodeReportBlock(block) {
  const out = new Uint8Array(24);
  writeU32be(out, 0, block.ssrc);
  out[4] = block.fractionLost & 255;
  const lost = block.cumulativeLost & 0xffffff;
  out[5] = (lost >>> 16) & 255;
  out[6] = (lost >>> 8) & 255;
  out[7] = lost & 255;
  writeU32be(out, 8, block.extendedHighestSequence);
  writeU32be(out, 12, block.jitter);
  writeU32be(out, 16, block.lastSr);
  writeU32be(out, 20, block.delaySinceLastSr);
  return out;
}
function decodeReportBlock(bytes, offset) {
  let cumulativeLost = (bytes[offset + 5] << 16) | (bytes[offset + 6] << 8) | bytes[offset + 7];
  if (cumulativeLost & 0x800000) cumulativeLost -= 0x1000000;
  return {
    ssrc: readU32be(bytes, offset),
    fractionLost: bytes[offset + 4],
    cumulativeLost,
    extendedHighestSequence: readU32be(bytes, offset + 8),
    jitter: readU32be(bytes, offset + 12),
    lastSr: readU32be(bytes, offset + 16),
    delaySinceLastSr: readU32be(bytes, offset + 20),
  };
}
function rtcpHeader({ countOrFmt = 0, type, lengthWords }) {
  const out = new Uint8Array(4);
  out[0] = (2 << 6) | (countOrFmt & 0x1f);
  out[1] = type;
  writeU16be(out, 2, lengthWords);
  return out;
}
function finishRtcp(countOrFmt, type, body) {
  const total = 4 + body.length;
  const paddedTotal = Math.ceil(total / 4) * 4;
  const out = new Uint8Array(paddedTotal);
  out.set(rtcpHeader({ countOrFmt, type, lengthWords: paddedTotal / 4 - 1 }), 0);
  out.set(body, 4);
  return out;
}
export function encodeSenderReport({ ssrc, ntpTimestamp: ntp, rtpTimestamp, packetCount, octetCount, reportBlocks = [] }) {
  const body = new Uint8Array(24 + reportBlocks.length * 24);
  writeU32be(body, 0, ssrc);
  let x = BigInt(ntp);
  for (let i = 11; i >= 4; i--) { body[i] = Number(x & 255n); x >>= 8n; }
  writeU32be(body, 12, rtpTimestamp);
  writeU32be(body, 16, packetCount);
  writeU32be(body, 20, octetCount);
  reportBlocks.forEach((block, i) => body.set(encodeReportBlock(block), 24 + i * 24));
  return finishRtcp(reportBlocks.length, RtcpType.SR, body);
}
export function encodeReceiverReport({ ssrc, reportBlocks = [] }) {
  const body = new Uint8Array(4 + reportBlocks.length * 24);
  writeU32be(body, 0, ssrc);
  reportBlocks.forEach((block, i) => body.set(encodeReportBlock(block), 4 + i * 24));
  return finishRtcp(reportBlocks.length, RtcpType.RR, body);
}
export function encodeSdes(chunks) {
  const parts = [];
  for (const chunk of chunks) {
    const items = [];
    for (const [type, text] of Object.entries(chunk.items)) {
      const typeId = { cname: 1, name: 2, email: 3, phone: 4, loc: 5, tool: 6, note: 7 }[type] || Number(type);
      const value = utf8(text);
      items.push(Uint8Array.from([typeId, value.length]), value);
    }
    items.push(Uint8Array.from([0]));
    let chunkBody = concatBytes(items);
    const pad = (4 - ((4 + chunkBody.length) % 4)) % 4;
    if (pad) chunkBody = concatBytes([chunkBody, new Uint8Array(pad)]);
    const ssrcBytes = new Uint8Array(4);
    writeU32be(ssrcBytes, 0, chunk.ssrc);
    parts.push(ssrcBytes, chunkBody);
  }
  return finishRtcp(chunks.length, RtcpType.SDES, concatBytes(parts));
}
export function encodeBye({ ssrcs, reason = null }) {
  const parts = [];
  for (const ssrc of ssrcs) {
    const b = new Uint8Array(4);
    writeU32be(b, 0, ssrc);
    parts.push(b);
  }
  if (reason) {
    const value = utf8(reason);
    parts.push(Uint8Array.from([value.length]), value);
  }
  return finishRtcp(ssrcs.length, RtcpType.BYE, concatBytes(parts));
}
export function encodeNack({ senderSsrc, mediaSsrc, lostSequences }) {
  assert(lostSequences.length > 0, "BAD_RTCP", "nack needs lost sequences");
  const sorted = [...new Set(lostSequences.map((s) => s & 0xffff))].sort((a, b) => seqDiff16(a, b));
  const entries = [];
  let i = 0;
  while (i < sorted.length) {
    const pid = sorted[i];
    let blp = 0;
    let j = i + 1;
    while (j < sorted.length) {
      const diff = seqDiff16(sorted[j], pid);
      if (diff >= 1 && diff <= 16) {
        blp |= 1 << (diff - 1);
        j++;
      } else break;
    }
    entries.push({ pid, blp });
    i = j;
  }
  const body = new Uint8Array(8 + entries.length * 4);
  writeU32be(body, 0, senderSsrc);
  writeU32be(body, 4, mediaSsrc);
  entries.forEach((entry, index) => {
    writeU16be(body, 8 + index * 4, entry.pid);
    writeU16be(body, 10 + index * 4, entry.blp);
  });
  return finishRtcp(RtpFbType.NACK, RtcpType.RTPFB, body);
}
export function expandNackEntries(entries) {
  const lost = [];
  for (const entry of entries) {
    lost.push(entry.pid);
    for (let bit = 0; bit < 16; bit++) {
      if (entry.blp & (1 << bit)) lost.push((entry.pid + bit + 1) & 0xffff);
    }
  }
  return lost;
}
export function encodePli({ senderSsrc, mediaSsrc }) {
  const body = new Uint8Array(8);
  writeU32be(body, 0, senderSsrc);
  writeU32be(body, 4, mediaSsrc);
  return finishRtcp(PsFbType.PLI, RtcpType.PSFB, body);
}
export function encodeFir({ senderSsrc, mediaSsrc, sequenceNumber = 0 }) {
  const body = new Uint8Array(16);
  writeU32be(body, 0, senderSsrc);
  writeU32be(body, 4, 0);
  writeU32be(body, 8, mediaSsrc);
  body[12] = sequenceNumber & 255;
  return finishRtcp(PsFbType.FIR, RtcpType.PSFB, body);
}
export function encodeRemb({ senderSsrc, mediaSsrcs = [], bitrateBps }) {
  assert(bitrateBps > 0, "BAD_RTCP", "remb bitrate must be positive");
  let exponent = 0;
  let mantissa = Math.round(bitrateBps);
  while (mantissa > 0x3ffff && exponent < 63) {
    mantissa >>= 1;
    exponent++;
  }
  const body = new Uint8Array(8 + 4 + 4 + mediaSsrcs.length * 4);
  writeU32be(body, 0, senderSsrc);
  writeU32be(body, 4, 0);
  body.set(utf8("REMB"), 8);
  body[12] = mediaSsrcs.length & 255;
  body[13] = ((exponent & 0x3f) << 2) | ((mantissa >>> 16) & 0x03);
  body[14] = (mantissa >>> 8) & 255;
  body[15] = mantissa & 255;
  mediaSsrcs.forEach((ssrc, i) => writeU32be(body, 16 + i * 4, ssrc));
  return finishRtcp(PsFbType.REMB, RtcpType.PSFB, body);
}
export function decodeRtcpCompound(bytes) {
  const b = toBytes(bytes);
  const packets = [];
  let offset = 0;
  while (offset + 4 <= b.length) {
    const version = b[offset] >> 6;
    assert(version === 2, "BAD_RTCP", "rtcp version must be 2");
    const countOrFmt = b[offset] & 0x1f;
    const type = b[offset + 1];
    const lengthWords = readU16be(b, offset + 2);
    const totalLength = (lengthWords + 1) * 4;
    assert(offset + totalLength <= b.length, "BAD_RTCP", "rtcp packet truncated");
    const body = b.slice(offset + 4, offset + totalLength);
    packets.push(decodeRtcpPacket(type, countOrFmt, body));
    offset += totalLength;
  }
  assert(offset === b.length, "BAD_RTCP", "trailing bytes in rtcp compound");
  return packets;
}
function decodeRtcpPacket(type, countOrFmt, body) {
  if (type === RtcpType.SR) {
    let ntp = 0n;
    for (let i = 4; i < 12; i++) ntp = (ntp << 8n) | BigInt(body[i]);
    const blocks = [];
    for (let i = 0; i < countOrFmt; i++) blocks.push(decodeReportBlock(body, 24 + i * 24));
    return { type: "SR", senderSsrc: readU32be(body, 0), ntpTimestamp: ntp, rtpTimestamp: readU32be(body, 12), packetCount: readU32be(body, 16), octetCount: readU32be(body, 20), reportBlocks: blocks };
  }
  if (type === RtcpType.RR) {
    const blocks = [];
    for (let i = 0; i < countOrFmt; i++) blocks.push(decodeReportBlock(body, 4 + i * 24));
    return { type: "RR", senderSsrc: readU32be(body, 0), reportBlocks: blocks };
  }
  if (type === RtcpType.SDES) {
    const chunks = [];
    let offset = 0;
    for (let c = 0; c < countOrFmt && offset + 4 <= body.length; c++) {
      const ssrc = readU32be(body, offset);
      offset += 4;
      const items = {};
      while (offset < body.length && body[offset] !== 0) {
        const itemType = body[offset++];
        const length = body[offset++];
        const value = fromUtf8(body.slice(offset, offset + length));
        const name = { 1: "cname", 2: "name", 3: "email", 4: "phone", 5: "loc", 6: "tool", 7: "note" }[itemType] || String(itemType);
        items[name] = value;
        offset += length;
      }
      offset++;
      while (offset % 4 !== 0) offset++;
      chunks.push({ ssrc, items });
    }
    return { type: "SDES", chunks };
  }
  if (type === RtcpType.BYE) {
    const ssrcs = [];
    for (let i = 0; i < countOrFmt; i++) ssrcs.push(readU32be(body, i * 4));
    let reason = null;
    const reasonOffset = countOrFmt * 4;
    if (reasonOffset < body.length && body[reasonOffset] > 0) {
      reason = fromUtf8(body.slice(reasonOffset + 1, reasonOffset + 1 + body[reasonOffset]));
    }
    return { type: "BYE", ssrcs, reason };
  }
  if (type === RtcpType.RTPFB && countOrFmt === RtpFbType.NACK) {
    const entries = [];
    for (let offset = 8; offset + 4 <= body.length; offset += 4) {
      entries.push({ pid: readU16be(body, offset), blp: readU16be(body, offset + 2) });
    }
    return { type: "NACK", senderSsrc: readU32be(body, 0), mediaSsrc: readU32be(body, 4), entries, lostSequences: expandNackEntries(entries) };
  }
  if (type === RtcpType.PSFB && countOrFmt === PsFbType.PLI) {
    return { type: "PLI", senderSsrc: readU32be(body, 0), mediaSsrc: readU32be(body, 4) };
  }
  if (type === RtcpType.PSFB && countOrFmt === PsFbType.FIR) {
    return { type: "FIR", senderSsrc: readU32be(body, 0), mediaSsrc: readU32be(body, 8), sequenceNumber: body[12] };
  }
  if (type === RtcpType.PSFB && countOrFmt === PsFbType.REMB) {
    const uniqueId = fromUtf8(body.slice(8, 12));
    assert(uniqueId === "REMB", "BAD_RTCP", "remb identifier mismatch");
    const count = body[12];
    const exponent = body[13] >> 2;
    const mantissa = ((body[13] & 0x03) << 16) | (body[14] << 8) | body[15];
    const mediaSsrcs = [];
    for (let i = 0; i < count; i++) mediaSsrcs.push(readU32be(body, 16 + i * 4));
    return { type: "REMB", senderSsrc: readU32be(body, 0), bitrateBps: mantissa << exponent, mediaSsrcs };
  }
  return { type: `UNKNOWN_${type}`, fmt: countOrFmt, body };
}
export function encodeTransportCc({ senderSsrc, mediaSsrc, baseSequence, packets, referenceTimeMs = 0, feedbackPacketCount = 0 }) {
  const bodyParts = [];
  const header = new Uint8Array(8 + 8);
  writeU32be(header, 0, senderSsrc);
  writeU32be(header, 4, mediaSsrc);
  writeU16be(header, 8, baseSequence & 0xffff);
  writeU16be(header, 10, packets.length);
  const referenceTime = Math.floor(referenceTimeMs / 64) & 0xffffff;
  header[12] = (referenceTime >>> 16) & 255;
  header[13] = (referenceTime >>> 8) & 255;
  header[14] = referenceTime & 255;
  header[15] = feedbackPacketCount & 255;
  bodyParts.push(header);
  const chunks = [];
  let deltas = [];
  let runSymbol = null;
  let runLength = 0;
  const flushRun = () => {
    if (runSymbol === null) return;
    const chunk = new Uint8Array(2);
    writeU16be(chunk, 0, (runSymbol << 13) | (runLength & 0x1fff));
    chunks.push(chunk);
    runSymbol = null;
    runLength = 0;
  };
  for (const packet of packets) {
    const symbol = !packet.received ? 0 : packet.deltaUs !== undefined && Math.abs(packet.deltaUs) < 64000 ? 1 : 2;
    if (symbol === runSymbol && runLength < 8191) runLength++;
    else { flushRun(); runSymbol = symbol; runLength = 1; }
    if (packet.received) deltas.push(packet.deltaUs || 0);
  }
  flushRun();
  bodyParts.push(...chunks);
  for (const deltaUs of deltas) {
    if (Math.abs(deltaUs) < 64000) {
      bodyParts.push(Uint8Array.from([Math.round(deltaUs / 250) & 255]));
    } else {
      const value = Math.round(deltaUs / 250);
      const bytes = new Uint8Array(2);
      writeU16be(bytes, 0, value & 0xffff);
      bodyParts.push(bytes);
    }
  }
  return finishRtcp(RtpFbType.TRANSPORT_CC, RtcpType.RTPFB, concatBytes(bodyParts));
}
export function rtpFail(message) {
  fail("BAD_RTP", message);
}
