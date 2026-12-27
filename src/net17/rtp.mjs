import { ByteWriter, ByteReader } from './bytes.mjs';
import { clamp } from './rng.mjs';

export const RTCP_TYPE = { SR: 200, RR: 201, SDES: 202, BYE: 203, APP: 204, RTPFB: 205, PSFB: 206, XR: 207 };
export const RTPFB_FMT = { NACK: 1, TMMBR: 3, TMMBN: 4, RTCP_SR_REQ: 5, RAMS: 6, TLLEI: 7, ECN: 8, PS_RPSI: 9, TRANSPORT_CC: 15 };
export const PSFB_FMT = { PLI: 1, SLI: 2, RPSI: 3, FIR: 4, TSTR: 5, TSTN: 6, VBCM: 7, REMB: 15, AFB: 15 };

export function seqDiff(a, b) {
  let diff = (a - b) & 0xffff;
  if (diff >= 0x8000) diff -= 0x10000;
  return diff;
}

export function seqAhead(a, b) {
  return seqDiff(a, b) > 0;
}

export function unwrapSequence(sequenceNumber, referenceExtended) {
  const referenceSeq = referenceExtended & 0xffff;
  const diff = seqDiff(sequenceNumber, referenceSeq);
  return referenceExtended + diff;
}

export function encodeAbsSendTime(timeMs) {
  const seconds = Math.floor(timeMs / 1000) % 64;
  const fraction = Math.floor(((timeMs % 1000) / 1000) * 262144) % 262144;
  return ((seconds << 18) | fraction) >>> 0;
}

export function decodeAbsSendTime(value) {
  const seconds = (value >>> 18) & 0x3f;
  const fraction = value & 0x3ffff;
  return seconds * 1000 + (fraction / 262144) * 1000;
}

export function encodeExtensionElements(elements, twoByte = false) {
  const writer = new ByteWriter();
  if (!twoByte) {
    for (const element of elements) {
      if (element.id < 1 || element.id > 14) throw new RangeError('one-byte extension id must be 1..14');
      if (element.data.length < 1 || element.data.length > 16) throw new RangeError('one-byte extension data must be 1..16 bytes');
      writer.u8((element.id << 4) | (element.data.length - 1));
      writer.bytes(element.data);
    }
    writer.padTo(4);
    const body = writer.toBuffer();
    const header = new ByteWriter();
    header.u16(0xbede);
    header.u16(body.length / 4);
    return Buffer.concat([header.toBuffer(), body]);
  }
  for (const element of elements) {
    if (element.id < 1 || element.id > 255) throw new RangeError('two-byte extension id must be 1..255');
    writer.u8(element.id);
    writer.u8(element.data.length);
    writer.bytes(element.data);
  }
  writer.padTo(4);
  const body = writer.toBuffer();
  const header = new ByteWriter();
  header.u16(0x1000);
  header.u16(body.length / 4);
  return Buffer.concat([header.toBuffer(), body]);
}

export function decodeExtensionElements(profile, body) {
  const elements = [];
  if (profile === 0xbede) {
    let offset = 0;
    while (offset < body.length) {
      const byte = body[offset++];
      if (byte === 0) continue;
      const id = byte >>> 4;
      const length = (byte & 0x0f) + 1;
      if (id === 15) break;
      if (offset + length > body.length) throw new RangeError('truncated one-byte extension');
      elements.push({ id, data: Buffer.from(body.subarray(offset, offset + length)) });
      offset += length;
    }
    return elements;
  }
  if ((profile & 0xfff0) === 0x1000) {
    let offset = 0;
    while (offset < body.length) {
      const id = body[offset++];
      if (id === 0) continue;
      if (offset >= body.length) throw new RangeError('truncated two-byte extension');
      const length = body[offset++];
      if (offset + length > body.length) throw new RangeError('truncated two-byte extension data');
      elements.push({ id, data: Buffer.from(body.subarray(offset, offset + length)) });
      offset += length;
    }
    return elements;
  }
  return [{ id: 0, data: Buffer.from(body), profile }];
}

export function makeExtensionData(kind, value) {
  if (kind === 'mid' || kind === 'rid' || kind === 'repaired-rid') return Buffer.from(String(value), 'utf8');
  if (kind === 'abs-send-time') {
    const encoded = encodeAbsSendTime(value);
    return Buffer.from([(encoded >>> 16) & 0xff, (encoded >>> 8) & 0xff, encoded & 0xff]);
  }
  if (kind === 'transport-cc') {
    const writer = new ByteWriter();
    writer.u16(value & 0xffff);
    return writer.toBuffer();
  }
  if (kind === 'audio-level') {
    const level = clamp(Math.round(value.level ?? 0), 0, 127);
    return Buffer.from([(value.voice ? 0x80 : 0) | level]);
  }
  if (kind === 'video-orientation') {
    const byte = (value.camera ? 0x08 : 0) | (value.flip ? 0x04 : 0) | (value.rotation & 0x03);
    return Buffer.from([byte]);
  }
  if (kind === 'playout-delay') {
    const min = clamp(Math.round((value.minMs ?? 0) / 10), 0, 4095);
    const max = clamp(Math.round((value.maxMs ?? 0) / 10), 0, 4095);
    return Buffer.from([(min >>> 4) & 0xff, ((min & 0x0f) << 4) | ((max >>> 8) & 0x0f), max & 0xff]);
  }
  throw new RangeError(`unknown extension kind ${kind}`);
}

export function parseExtensionData(kind, data) {
  if (kind === 'mid' || kind === 'rid' || kind === 'repaired-rid') return data.toString('utf8');
  if (kind === 'abs-send-time') return decodeAbsSendTime((data[0] << 16) | (data[1] << 8) | data[2]);
  if (kind === 'transport-cc') return data.readUInt16BE(0);
  if (kind === 'audio-level') return { voice: (data[0] & 0x80) !== 0, level: data[0] & 0x7f };
  if (kind === 'video-orientation') return { camera: (data[0] & 0x08) !== 0, flip: (data[0] & 0x04) !== 0, rotation: data[0] & 0x03 };
  if (kind === 'playout-delay') {
    const min = (data[0] << 4) | (data[1] >>> 4);
    const max = ((data[1] & 0x0f) << 8) | data[2];
    return { minMs: min * 10, maxMs: max * 10 };
  }
  return Buffer.from(data);
}

export const EXTENSION_URI_TO_KIND = {
  'urn:ietf:params:rtp-hdrext:sdes:mid': 'mid',
  'urn:ietf:params:rtp-hdrext:sdes:rtp-stream-id': 'rid',
  'urn:ietf:params:rtp-hdrext:sdes:repaired-rtp-stream-id': 'repaired-rid',
  'http://www.webrtc.org/experiments/rtp-hdrext/abs-send-time': 'abs-send-time',
  'http://www.ietf.org/id/draft-holmer-rmcat-transport-wide-cc-extensions-01': 'transport-cc',
  'urn:ietf:params:rtp-hdrext:ssrc-audio-level': 'audio-level',
  'urn:3gpp:video-orientation': 'video-orientation',
  'http://www.webrtc.org/experiments/rtp-hdrext/playout-delay': 'playout-delay',
};

export function encodeRtpPacket(options) {
  const payload = Buffer.isBuffer(options.payload) ? options.payload : Buffer.from(options.payload || []);
  const csrcs = options.csrcs || [];
  const extensions = options.extensions || [];
  const padding = options.padding || 0;
  const writer = new ByteWriter();
  let first = 0x80;
  if (padding > 0) first |= 0x20;
  if (extensions.length) first |= 0x10;
  first |= csrcs.length & 0x0f;
  writer.u8(first);
  writer.u8((options.marker ? 0x80 : 0) | (options.payloadType & 0x7f));
  writer.u16(options.sequenceNumber & 0xffff);
  writer.u32(options.timestamp >>> 0);
  writer.u32(options.ssrc >>> 0);
  for (const csrc of csrcs) writer.u32(csrc >>> 0);
  if (extensions.length) writer.bytes(encodeExtensionElements(extensions, options.twoByteExtensions));
  writer.bytes(payload);
  if (padding > 0) {
    writer.zeros(padding - 1);
    writer.u8(padding);
  }
  return writer.toBuffer();
}

export function decodeRtpPacket(buffer) {
  if (buffer.length < 12) throw new RangeError('short RTP packet');
  const version = buffer[0] >>> 6;
  if (version !== 2) throw new RangeError(`bad RTP version ${version}`);
  const hasPadding = (buffer[0] & 0x20) !== 0;
  const hasExtension = (buffer[0] & 0x10) !== 0;
  const csrcCount = buffer[0] & 0x0f;
  const marker = (buffer[1] & 0x80) !== 0;
  const payloadType = buffer[1] & 0x7f;
  const sequenceNumber = buffer.readUInt16BE(2);
  const timestamp = buffer.readUInt32BE(4) >>> 0;
  const ssrc = buffer.readUInt32BE(8) >>> 0;
  let offset = 12;
  const csrcs = [];
  for (let i = 0; i < csrcCount; i++) {
    csrcs.push(buffer.readUInt32BE(offset) >>> 0);
    offset += 4;
  }
  let extensions = [];
  let extensionProfile = null;
  if (hasExtension) {
    extensionProfile = buffer.readUInt16BE(offset);
    const words = buffer.readUInt16BE(offset + 2);
    const body = buffer.subarray(offset + 4, offset + 4 + words * 4);
    extensions = decodeExtensionElements(extensionProfile, body);
    offset += 4 + words * 4;
  }
  let payloadEnd = buffer.length;
  let padding = 0;
  if (hasPadding) {
    padding = buffer[buffer.length - 1];
    payloadEnd -= padding;
  }
  const payload = Buffer.from(buffer.subarray(offset, payloadEnd));
  return {
    version,
    marker,
    payloadType,
    sequenceNumber,
    timestamp,
    ssrc,
    csrcs,
    extensions,
    extensionProfile,
    payload,
    padding,
    headerLength: offset,
    rawLength: buffer.length,
  };
}

export function extensionValue(packet, extmap, kind) {
  const entry = (extmap || []).find((e) => EXTENSION_URI_TO_KIND[e.uri] === kind);
  if (!entry) return null;
  const element = packet.extensions.find((e) => e.id === entry.id);
  if (!element) return null;
  return parseExtensionData(kind, element.data);
}

export function packetizeFrame(options) {
  const data = Buffer.isBuffer(options.data) ? options.data : Buffer.from(options.data);
  const mtu = options.mtu || 1200;
  const headerEstimate = 12 + (options.extensions ? 16 : 0);
  const maxPayload = Math.max(64, mtu - headerEstimate);
  const packets = [];
  let offset = 0;
  let sequenceNumber = options.sequenceNumber;
  if (data.length === 0) {
    packets.push(
      encodeRtpPacket({
        payloadType: options.payloadType,
        sequenceNumber,
        timestamp: options.timestamp,
        ssrc: options.ssrc,
        marker: true,
        payload: Buffer.alloc(0),
        extensions: options.extensions,
      }),
    );
    return { packets, nextSequenceNumber: (sequenceNumber + 1) & 0xffff };
  }
  while (offset < data.length) {
    const chunk = data.subarray(offset, offset + maxPayload);
    const last = offset + chunk.length >= data.length;
    packets.push(
      encodeRtpPacket({
        payloadType: options.payloadType,
        sequenceNumber,
        timestamp: options.timestamp,
        ssrc: options.ssrc,
        marker: last,
        payload: chunk,
        extensions: options.extensions,
      }),
    );
    sequenceNumber = (sequenceNumber + 1) & 0xffff;
    offset += chunk.length;
  }
  return { packets, nextSequenceNumber: sequenceNumber };
}

export function ntpTimestampFromMs(timeMs) {
  const epochOffsetSeconds = 2208988800;
  const seconds = Math.floor(timeMs / 1000) + epochOffsetSeconds;
  const fraction = Math.floor(((timeMs % 1000) / 1000) * 4294967296);
  return { seconds: seconds >>> 0, fraction: fraction >>> 0, middle32: (((seconds & 0xffff) << 16) | (fraction >>> 16)) >>> 0 };
}

export function msFromNtp(seconds, fraction) {
  return (seconds - 2208988800) * 1000 + (fraction / 4294967296) * 1000;
}

function rtcpHeader(countOrFmt, packetType, lengthWords) {
  const writer = new ByteWriter();
  writer.u8(0x80 | (countOrFmt & 0x1f));
  writer.u8(packetType);
  writer.u16(lengthWords);
  return writer;
}

export function encodeReportBlock(block) {
  const writer = new ByteWriter();
  writer.u32(block.ssrc >>> 0);
  writer.u8(clamp(Math.round((block.fractionLost || 0) * 256), 0, 255));
  const cumulative = clamp(block.cumulativeLost || 0, -8388608, 8388607);
  writer.u24(cumulative & 0xffffff);
  writer.u32(block.extendedHighestSeq >>> 0);
  writer.u32(block.jitter >>> 0);
  writer.u32(block.lastSr >>> 0);
  writer.u32(block.delaySinceLastSr >>> 0);
  return writer.toBuffer();
}

export function decodeReportBlock(reader) {
  const ssrc = reader.u32();
  const fractionLost = reader.u8() / 256;
  let cumulativeLost = reader.u24();
  if (cumulativeLost & 0x800000) cumulativeLost -= 0x1000000;
  return {
    ssrc,
    fractionLost,
    cumulativeLost,
    extendedHighestSeq: reader.u32(),
    jitter: reader.u32(),
    lastSr: reader.u32(),
    delaySinceLastSr: reader.u32(),
  };
}

export function encodeSenderReport(options) {
  const blocks = options.reportBlocks || [];
  const body = new ByteWriter();
  body.u32(options.ssrc >>> 0);
  const ntp = ntpTimestampFromMs(options.ntpTimeMs ?? 0);
  body.u32(ntp.seconds);
  body.u32(ntp.fraction);
  body.u32(options.rtpTimestamp >>> 0);
  body.u32(options.packetCount >>> 0);
  body.u32(options.octetCount >>> 0);
  for (const block of blocks) body.bytes(encodeReportBlock(block));
  const bodyBytes = body.toBuffer();
  const header = rtcpHeader(blocks.length, RTCP_TYPE.SR, bodyBytes.length / 4);
  return Buffer.concat([header.toBuffer(), bodyBytes]);
}

export function encodeReceiverReport(options) {
  const blocks = options.reportBlocks || [];
  const body = new ByteWriter();
  body.u32(options.ssrc >>> 0);
  for (const block of blocks) body.bytes(encodeReportBlock(block));
  const bodyBytes = body.toBuffer();
  const header = rtcpHeader(blocks.length, RTCP_TYPE.RR, bodyBytes.length / 4);
  return Buffer.concat([header.toBuffer(), bodyBytes]);
}

export function encodeSdes(options) {
  const chunks = options.chunks || [{ ssrc: options.ssrc, items: [{ type: 1, text: options.cname || 'net17' }] }];
  const body = new ByteWriter();
  for (const chunk of chunks) {
    const startLength = body.length;
    body.u32(chunk.ssrc >>> 0);
    for (const item of chunk.items) {
      const text = Buffer.from(item.text, 'utf8');
      body.u8(item.type);
      body.u8(text.length);
      body.bytes(text);
    }
    body.u8(0);
    while ((body.length - startLength) % 4 !== 0) body.u8(0);
  }
  const bodyBytes = body.toBuffer();
  const header = rtcpHeader(chunks.length, RTCP_TYPE.SDES, bodyBytes.length / 4);
  return Buffer.concat([header.toBuffer(), bodyBytes]);
}

export function encodeBye(options) {
  const ssrcs = options.ssrcs || [options.ssrc];
  const body = new ByteWriter();
  for (const ssrc of ssrcs) body.u32(ssrc >>> 0);
  if (options.reason) {
    const reason = Buffer.from(options.reason, 'utf8');
    body.u8(reason.length);
    body.bytes(reason);
    body.padTo(4);
  }
  const bodyBytes = body.toBuffer();
  const header = rtcpHeader(ssrcs.length, RTCP_TYPE.BYE, bodyBytes.length / 4);
  return Buffer.concat([header.toBuffer(), bodyBytes]);
}

export function encodeNack(options) {
  const lost = [...options.lostSequenceNumbers].sort((a, b) => seqDiff(a, b));
  const entries = [];
  let index = 0;
  while (index < lost.length) {
    const pid = lost[index];
    let blp = 0;
    let next = index + 1;
    while (next < lost.length) {
      const diff = seqDiff(lost[next], pid);
      if (diff >= 1 && diff <= 16) {
        blp |= 1 << (diff - 1);
        next++;
      } else break;
    }
    entries.push({ pid, blp });
    index = next;
  }
  const body = new ByteWriter();
  body.u32(options.senderSsrc >>> 0);
  body.u32(options.mediaSsrc >>> 0);
  for (const entry of entries) {
    body.u16(entry.pid);
    body.u16(entry.blp);
  }
  const bodyBytes = body.toBuffer();
  const header = rtcpHeader(RTPFB_FMT.NACK, RTCP_TYPE.RTPFB, bodyBytes.length / 4);
  return Buffer.concat([header.toBuffer(), bodyBytes]);
}

export function expandNackEntries(entries) {
  const lost = [];
  for (const entry of entries) {
    lost.push(entry.pid);
    for (let i = 0; i < 16; i++) {
      if (entry.blp & (1 << i)) lost.push((entry.pid + i + 1) & 0xffff);
    }
  }
  return lost;
}

export function encodePli(options) {
  const body = new ByteWriter();
  body.u32(options.senderSsrc >>> 0);
  body.u32(options.mediaSsrc >>> 0);
  const bodyBytes = body.toBuffer();
  const header = rtcpHeader(PSFB_FMT.PLI, RTCP_TYPE.PSFB, bodyBytes.length / 4);
  return Buffer.concat([header.toBuffer(), bodyBytes]);
}

export function encodeFir(options) {
  const body = new ByteWriter();
  body.u32(options.senderSsrc >>> 0);
  body.u32(0);
  body.u32(options.mediaSsrc >>> 0);
  body.u8(options.sequenceNumber & 0xff);
  body.zeros(3);
  const bodyBytes = body.toBuffer();
  const header = rtcpHeader(PSFB_FMT.FIR, RTCP_TYPE.PSFB, bodyBytes.length / 4);
  return Buffer.concat([header.toBuffer(), bodyBytes]);
}

export function encodeRemb(options) {
  const body = new ByteWriter();
  body.u32(options.senderSsrc >>> 0);
  body.u32(0);
  body.string('REMB');
  const bitrate = Math.max(0, Math.floor(options.bitrateBps));
  let exponent = 0;
  let mantissa = bitrate;
  while (mantissa > 0x3ffff && exponent < 63) {
    mantissa = Math.floor(mantissa / 2);
    exponent++;
  }
  const ssrcs = options.ssrcs || [];
  body.u8(ssrcs.length);
  body.u8((exponent << 2) | ((mantissa >>> 16) & 0x03));
  body.u16(mantissa & 0xffff);
  for (const ssrc of ssrcs) body.u32(ssrc >>> 0);
  const bodyBytes = body.toBuffer();
  const header = rtcpHeader(PSFB_FMT.REMB, RTCP_TYPE.PSFB, bodyBytes.length / 4);
  return Buffer.concat([header.toBuffer(), bodyBytes]);
}

export function decodeRembBody(reader) {
  const uniqueId = reader.string(4);
  if (uniqueId !== 'REMB') throw new RangeError('not a REMB packet');
  const count = reader.u8();
  const byte = reader.u8();
  const exponent = byte >>> 2;
  const mantissa = ((byte & 0x03) << 16) | reader.u16();
  const bitrateBps = mantissa * 2 ** exponent;
  const ssrcs = [];
  for (let i = 0; i < count; i++) ssrcs.push(reader.u32());
  return { bitrateBps, ssrcs };
}

export function encodeTransportFeedback(options) {
  const packets = [...options.packets].sort((a, b) => seqDiff(a.sequenceNumber, b.sequenceNumber));
  if (packets.length === 0) throw new RangeError('transport feedback needs packets');
  const baseSeq = packets[0].sequenceNumber;
  const referenceTimeMs = options.referenceTimeMs ?? packets[0].arrivalMs ?? 0;
  const body = new ByteWriter();
  body.u32(options.senderSsrc >>> 0);
  body.u32(options.mediaSsrc >>> 0);
  body.u16(baseSeq);
  body.u16(packets.length);
  const reference64ms = Math.floor(referenceTimeMs / 64) & 0xffffff;
  body.u24(reference64ms);
  body.u8((options.feedbackPacketCount ?? 0) & 0xff);
  const statuses = packets.map((p) => (p.received ? 1 : 0));
  let index = 0;
  while (index < statuses.length) {
    const status = statuses[index];
    let run = 1;
    while (index + run < statuses.length && statuses[index + run] === status && run < 8191) run++;
    body.u16((status << 13) | run);
    index += run;
  }
  for (const packet of packets) {
    if (!packet.received) continue;
    const deltaUs = Math.round(((packet.arrivalMs ?? referenceTimeMs) - referenceTimeMs) * 1000);
    const delta250 = clamp(Math.round(deltaUs / 250), -32768, 32767);
    body.i16(delta250);
  }
  body.padTo(4);
  const bodyBytes = body.toBuffer();
  const header = rtcpHeader(RTPFB_FMT.TRANSPORT_CC, RTCP_TYPE.RTPFB, bodyBytes.length / 4);
  return Buffer.concat([header.toBuffer(), bodyBytes]);
}

export function decodeTransportFeedback(reader) {
  const baseSeq = reader.u16();
  const packetCount = reader.u16();
  const reference64ms = reader.u24();
  const feedbackPacketCount = reader.u8();
  const statuses = [];
  while (statuses.length < packetCount) {
    const chunk = reader.u16();
    if ((chunk & 0x8000) === 0) {
      const symbol = (chunk >>> 13) & 0x03;
      const run = chunk & 0x1fff;
      for (let i = 0; i < run && statuses.length < packetCount; i++) statuses.push(symbol);
    } else {
      const symbolSize = (chunk >>> 14) & 0x01;
      if (symbolSize === 0) {
        for (let i = 0; i < 14 && statuses.length < packetCount; i++) statuses.push((chunk >>> (13 - i)) & 0x01);
      } else {
        for (let i = 0; i < 7 && statuses.length < packetCount; i++) statuses.push((chunk >>> (12 - i * 2)) & 0x03);
      }
    }
  }
  const referenceTimeMs = reference64ms * 64;
  const packets = [];
  for (let i = 0; i < packetCount; i++) {
    const received = statuses[i] !== 0;
    let arrivalMs = null;
    if (received) {
      const delta250 = reader.i16();
      arrivalMs = referenceTimeMs + (delta250 * 250) / 1000;
    }
    packets.push({ sequenceNumber: (baseSeq + i) & 0xffff, received, arrivalMs });
  }
  return { baseSeq, packetCount, referenceTimeMs, feedbackPacketCount, packets };
}

export function decodeRtcpCompound(buffer) {
  const packets = [];
  let offset = 0;
  while (offset + 4 <= buffer.length) {
    const first = buffer[offset];
    const version = first >>> 6;
    if (version !== 2) throw new RangeError('bad RTCP version');
    const countOrFmt = first & 0x1f;
    const packetType = buffer[offset + 1];
    const lengthWords = buffer.readUInt16BE(offset + 2);
    const totalLength = (lengthWords + 1) * 4;
    if (offset + totalLength > buffer.length) throw new RangeError('truncated RTCP packet');
    const body = buffer.subarray(offset + 4, offset + totalLength);
    packets.push(decodeRtcpPacket(packetType, countOrFmt, body));
    offset += totalLength;
  }
  if (offset !== buffer.length) throw new RangeError('trailing bytes in RTCP compound');
  return packets;
}

function decodeRtcpPacket(packetType, countOrFmt, body) {
  const reader = new ByteReader(body);
  if (packetType === RTCP_TYPE.SR) {
    const ssrc = reader.u32();
    const ntpSeconds = reader.u32();
    const ntpFraction = reader.u32();
    const packet = {
      type: 'sr',
      ssrc,
      ntpTimeMs: msFromNtp(ntpSeconds, ntpFraction),
      ntpMiddle32: (((ntpSeconds & 0xffff) << 16) | (ntpFraction >>> 16)) >>> 0,
      rtpTimestamp: reader.u32(),
      packetCount: reader.u32(),
      octetCount: reader.u32(),
      reportBlocks: [],
    };
    for (let i = 0; i < countOrFmt; i++) packet.reportBlocks.push(decodeReportBlock(reader));
    return packet;
  }
  if (packetType === RTCP_TYPE.RR) {
    const packet = { type: 'rr', ssrc: reader.u32(), reportBlocks: [] };
    for (let i = 0; i < countOrFmt; i++) packet.reportBlocks.push(decodeReportBlock(reader));
    return packet;
  }
  if (packetType === RTCP_TYPE.SDES) {
    const chunks = [];
    for (let i = 0; i < countOrFmt; i++) {
      const ssrc = reader.u32();
      const items = [];
      while (true) {
        const itemType = reader.u8();
        if (itemType === 0) break;
        const length = reader.u8();
        items.push({ type: itemType, text: reader.string(length) });
      }
      reader.align(4);
      chunks.push({ ssrc, items });
    }
    return { type: 'sdes', chunks };
  }
  if (packetType === RTCP_TYPE.BYE) {
    const ssrcs = [];
    for (let i = 0; i < countOrFmt; i++) ssrcs.push(reader.u32());
    let reason = null;
    if (reader.remaining() > 0) {
      const length = reader.u8();
      reason = reader.string(length);
    }
    return { type: 'bye', ssrcs, reason };
  }
  if (packetType === RTCP_TYPE.RTPFB) {
    const senderSsrc = reader.u32();
    const mediaSsrc = reader.u32();
    if (countOrFmt === RTPFB_FMT.NACK) {
      const entries = [];
      while (reader.remaining() >= 4) entries.push({ pid: reader.u16(), blp: reader.u16() });
      return { type: 'nack', senderSsrc, mediaSsrc, entries, lostSequenceNumbers: expandNackEntries(entries) };
    }
    if (countOrFmt === RTPFB_FMT.TRANSPORT_CC) {
      return { type: 'transport-cc', senderSsrc, mediaSsrc, ...decodeTransportFeedback(reader) };
    }
    return { type: 'rtpfb', fmt: countOrFmt, senderSsrc, mediaSsrc, body: reader.rest() };
  }
  if (packetType === RTCP_TYPE.PSFB) {
    const senderSsrc = reader.u32();
    const mediaSsrc = reader.u32();
    if (countOrFmt === PSFB_FMT.PLI) return { type: 'pli', senderSsrc, mediaSsrc };
    if (countOrFmt === PSFB_FMT.FIR) {
      const firSsrc = reader.u32();
      const sequenceNumber = reader.u8();
      return { type: 'fir', senderSsrc, mediaSsrc, firSsrc, sequenceNumber };
    }
    if (countOrFmt === PSFB_FMT.REMB) {
      return { type: 'remb', senderSsrc, mediaSsrc, ...decodeRembBody(reader) };
    }
    return { type: 'psfb', fmt: countOrFmt, senderSsrc, mediaSsrc, body: reader.rest() };
  }
  return { type: 'unknown', packetType, countOrFmt, body: Buffer.from(body) };
}

export function encodeRtcpCompound(packets) {
  return Buffer.concat(packets);
}

export class RtpReceiverStats {
  constructor(ssrc, clockRate = 90000) {
    this.ssrc = ssrc >>> 0;
    this.clockRate = clockRate;
    this.baseSeq = null;
    this.highestSeq = null;
    this.extendedHighestSeq = 0;
    this.received = 0;
    this.duplicates = 0;
    this.bytesReceived = 0;
    this.jitter = 0;
    this.lastTransit = null;
    this.lastSrMiddle32 = 0;
    this.lastSrReceivedMs = null;
    this.expectedPrior = 0;
    this.receivedPrior = 0;
    this.seen = new Set();
  }
  onPacket(packet, arrivalMs) {
    const seq = packet.sequenceNumber;
    if (this.baseSeq === null) {
      this.baseSeq = seq;
      this.highestSeq = seq;
      this.extendedHighestSeq = seq;
    }
    const extended = unwrapSequence(seq, this.extendedHighestSeq);
    if (this.seen.has(extended)) {
      this.duplicates++;
      return { duplicate: true, extended };
    }
    this.seen.add(extended);
    if (this.seen.size > 8192) {
      const cutoff = this.extendedHighestSeq - 4096;
      for (const value of this.seen) if (value < cutoff) this.seen.delete(value);
    }
    if (extended > this.extendedHighestSeq) {
      this.extendedHighestSeq = extended;
      this.highestSeq = seq;
    }
    this.received++;
    this.bytesReceived += packet.rawLength || packet.payload.length + 12;
    const arrivalRtpUnits = (arrivalMs / 1000) * this.clockRate;
    const transit = arrivalRtpUnits - packet.timestamp;
    if (this.lastTransit !== null) {
      const delta = Math.abs(transit - this.lastTransit);
      this.jitter += (delta - this.jitter) / 16;
    }
    this.lastTransit = transit;
    return { duplicate: false, extended };
  }
  expected() {
    if (this.baseSeq === null) return 0;
    return this.extendedHighestSeq - this.baseSeq + 1;
  }
  cumulativeLost() {
    return this.expected() - this.received;
  }
  fractionLostInterval() {
    const expected = this.expected();
    const expectedInterval = expected - this.expectedPrior;
    const receivedInterval = this.received - this.receivedPrior;
    this.expectedPrior = expected;
    this.receivedPrior = this.received;
    if (expectedInterval <= 0) return 0;
    const lostInterval = expectedInterval - receivedInterval;
    return clamp(lostInterval / expectedInterval, 0, 1);
  }
  onSenderReport(sr, arrivalMs) {
    this.lastSrMiddle32 = sr.ntpMiddle32;
    this.lastSrReceivedMs = arrivalMs;
  }
  reportBlock(nowMs) {
    const delaySinceLastSr =
      this.lastSrReceivedMs === null ? 0 : Math.round(((nowMs - this.lastSrReceivedMs) / 1000) * 65536);
    return {
      ssrc: this.ssrc,
      fractionLost: this.fractionLostInterval(),
      cumulativeLost: this.cumulativeLost(),
      extendedHighestSeq: this.extendedHighestSeq >>> 0,
      jitter: Math.round(this.jitter),
      lastSr: this.lastSrMiddle32 >>> 0,
      delaySinceLastSr: delaySinceLastSr >>> 0,
    };
  }
  snapshot() {
    return {
      ssrc: this.ssrc,
      packetsReceived: this.received,
      duplicates: this.duplicates,
      bytesReceived: this.bytesReceived,
      packetsLost: this.cumulativeLost(),
      jitterMs: (this.jitter / this.clockRate) * 1000,
      extendedHighestSeq: this.extendedHighestSeq,
    };
  }
}

export class RtpSenderStats {
  constructor(ssrc) {
    this.ssrc = ssrc >>> 0;
    this.packetsSent = 0;
    this.bytesSent = 0;
    this.lastTimestamp = 0;
  }
  onPacket(packetBuffer, timestamp) {
    this.packetsSent++;
    this.bytesSent += Math.max(0, packetBuffer.length - 12);
    this.lastTimestamp = timestamp >>> 0;
  }
  senderReport(nowMs, reportBlocks = []) {
    return encodeSenderReport({
      ssrc: this.ssrc,
      ntpTimeMs: nowMs,
      rtpTimestamp: this.lastTimestamp,
      packetCount: this.packetsSent,
      octetCount: this.bytesSent,
      reportBlocks,
    });
  }
  snapshot() {
    return { ssrc: this.ssrc, packetsSent: this.packetsSent, bytesSent: this.bytesSent };
  }
}
