// Wire protocol: fixed header + typed payload + CRC32 trailer.
// Designed for unreliable datagrams: sequence numbers, ack piggybacking,
// input redundancy and snapshot fragmentation live here; transport does not.

import { ByteWriter, ByteReader } from './serialize.mjs';

export const PACKET_MAGIC = Object.freeze([0x50, 0x41, 0x57, 0x31]); // "PAW1"
export const PACKET_VERSION = 1;
export const HEADER_SIZE = 4 + 1 + 1 + 4 + 4 + 1 + 4 + 2;
export const CRC_SIZE = 4;
export const MAX_PACKET_SIZE = 1400;
export const MAX_PAYLOAD_SIZE = MAX_PACKET_SIZE - HEADER_SIZE - CRC_SIZE;

export const PACKET = Object.freeze({
  HELLO: 1,
  WELCOME: 2,
  INPUT: 3,
  INPUT_BATCH: 4,
  SNAPSHOT: 5,
  SNAPSHOT_FRAGMENT: 6,
  CHECKSUM: 7,
  ACK: 8,
  PING: 9,
  PONG: 10,
  RESYNC_REQUEST: 11,
  DISCONNECT: 12,
  LEADERBOARD: 13,
  CHAT: 14,
});

const PACKET_NAMES = new Map(Object.entries(PACKET).map(([name, id]) => [id, name]));
export function packetTypeName(id) {
  return PACKET_NAMES.get(id) ?? `UNKNOWN(${id})`;
}

// CRC-32 (IEEE, reflected) with a precomputed table.
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(buf, crc = 0) {
  let c = (crc ^ 0xffffffff) >>> 0;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export class PacketError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'PacketError';
    this.code = code;
  }
}

export function encodePacket({ type, seq = 0, ack = 0, senderId = 0, frame = 0, payload = new Uint8Array(0) }) {
  if (!PACKET_NAMES.has(type)) throw new PacketError(`unknown packet type ${type}`, 'bad-type');
  const body = payload instanceof Uint8Array ? payload : Uint8Array.from(payload);
  if (body.length > MAX_PAYLOAD_SIZE) {
    throw new PacketError(`payload ${body.length} exceeds ${MAX_PAYLOAD_SIZE}; fragment it`, 'too-large');
  }
  if (senderId < 0 || senderId > 255) throw new PacketError('senderId must fit in a byte', 'bad-sender');
  const w = new ByteWriter(HEADER_SIZE + body.length + CRC_SIZE);
  w.bytes(PACKET_MAGIC);
  w.byte(PACKET_VERSION);
  w.byte(type);
  w.uint32(seq >>> 0);
  w.uint32(ack >>> 0);
  w.byte(senderId);
  w.uint32(frame >>> 0);
  w.uint16(body.length);
  w.bytes(body);
  const withoutCrc = w.finish();
  const out = new Uint8Array(withoutCrc.length + CRC_SIZE);
  out.set(withoutCrc);
  const crc = crc32(withoutCrc);
  out[withoutCrc.length] = crc & 0xff;
  out[withoutCrc.length + 1] = (crc >>> 8) & 0xff;
  out[withoutCrc.length + 2] = (crc >>> 16) & 0xff;
  out[withoutCrc.length + 3] = (crc >>> 24) & 0xff;
  return out;
}

export function decodePacket(buf) {
  const data = buf instanceof Uint8Array ? buf : Uint8Array.from(buf);
  if (data.length < HEADER_SIZE + CRC_SIZE) {
    throw new PacketError(`packet too short: ${data.length}`, 'too-short');
  }
  if (data.length > MAX_PACKET_SIZE) throw new PacketError(`packet too large: ${data.length}`, 'too-large');
  for (let i = 0; i < 4; i++) {
    if (data[i] !== PACKET_MAGIC[i]) throw new PacketError('bad packet magic', 'bad-magic');
  }
  const storedCrc = (data[data.length - 4]
    | (data[data.length - 3] << 8)
    | (data[data.length - 2] << 16)
    | (data[data.length - 1] << 24)) >>> 0;
  const computedCrc = crc32(data.subarray(0, data.length - CRC_SIZE));
  if (storedCrc !== computedCrc) {
    throw new PacketError(
      `CRC mismatch: stored ${storedCrc.toString(16)}, computed ${computedCrc.toString(16)}`,
      'bad-crc',
    );
  }
  const r = new ByteReader(data);
  r.bytes(4);
  const version = r.byte();
  if (version !== PACKET_VERSION) throw new PacketError(`unsupported packet version ${version}`, 'bad-version');
  const type = r.byte();
  if (!PACKET_NAMES.has(type)) throw new PacketError(`unknown packet type ${type}`, 'bad-type');
  const seq = r.uint32();
  const ack = r.uint32();
  const senderId = r.byte();
  const frame = r.uint32();
  const payloadLength = r.uint16();
  if (payloadLength !== data.length - HEADER_SIZE - CRC_SIZE) {
    throw new PacketError('payload length field does not match packet size', 'bad-length');
  }
  const payload = r.bytes(payloadLength);
  return { type, typeName: packetTypeName(type), seq, ack, senderId, frame, payload, crc: storedCrc };
}

export function tryDecodePacket(buf) {
  try {
    return { ok: true, packet: decodePacket(buf) };
  } catch (err) {
    if (err instanceof PacketError) return { ok: false, error: err };
    throw err;
  }
}

// ---- typed payloads -------------------------------------------------------

export function encodeHelloPayload({ playerName, clientVersion = 1, wantsSpectate = false }) {
  const w = new ByteWriter(64);
  w.string(playerName);
  w.varuint(clientVersion);
  w.bool(wantsSpectate);
  return w.finish();
}
export function decodeHelloPayload(payload) {
  const r = new ByteReader(payload);
  const out = { playerName: r.string(), clientVersion: r.varuint(), wantsSpectate: r.bool() };
  r.expectEnd();
  return out;
}

export function encodeWelcomePayload({ assignedId, seed, playerCount, inputDelay, tickRate }) {
  const w = new ByteWriter(32);
  w.byte(assignedId);
  w.uint32(seed);
  w.byte(playerCount);
  w.byte(inputDelay);
  w.varuint(tickRate);
  return w.finish();
}
export function decodeWelcomePayload(payload) {
  const r = new ByteReader(payload);
  const out = {
    assignedId: r.byte(), seed: r.uint32(), playerCount: r.byte(),
    inputDelay: r.byte(), tickRate: r.varuint(),
  };
  r.expectEnd();
  return out;
}

// One input, plus the previous `redundancy` inputs so a single lost
// datagram does not stall lockstep. inputs[0] is for `frame`, inputs[1]
// for frame-1, and so on.
export function encodeInputPayload(frame, inputsNewestFirst) {
  const w = new ByteWriter(16 + inputsNewestFirst.length);
  w.varuint(frame);
  w.byte(inputsNewestFirst.length);
  for (const input of inputsNewestFirst) w.byte(input === -1 ? 4 : input);
  return w.finish();
}
export function decodeInputPayload(payload) {
  const r = new ByteReader(payload);
  const frame = r.varuint();
  const count = r.byte();
  const inputs = [];
  for (let i = 0; i < count; i++) {
    const code = r.byte();
    if (code > 4) throw new PacketError(`bad input code ${code}`, 'bad-input');
    inputs.push({ frame: frame - i, input: code === 4 ? -1 : code });
  }
  r.expectEnd();
  return { frame, inputs };
}

// Batch: several players' inputs for a range of frames (host relay mode).
export function encodeInputBatchPayload(startFrame, frameInputs) {
  const w = new ByteWriter(64);
  w.varuint(startFrame);
  w.varuint(frameInputs.length);
  const playerCount = frameInputs.length ? frameInputs[0].length : 0;
  w.byte(playerCount);
  for (const row of frameInputs) {
    if (row.length !== playerCount) throw new PacketError('ragged input batch', 'bad-batch');
    for (const input of row) w.byte(input === -1 ? 4 : input);
  }
  return w.finish();
}
export function decodeInputBatchPayload(payload) {
  const r = new ByteReader(payload);
  const startFrame = r.varuint();
  const frameCount = r.varuint();
  const playerCount = r.byte();
  const frames = [];
  for (let f = 0; f < frameCount; f++) {
    const row = [];
    for (let p = 0; p < playerCount; p++) {
      const code = r.byte();
      if (code > 4) throw new PacketError(`bad input code ${code}`, 'bad-input');
      row.push(code === 4 ? -1 : code);
    }
    frames.push({ frame: startFrame + f, inputs: row });
  }
  r.expectEnd();
  return { startFrame, playerCount, frames };
}

export function encodeChecksumPayload(frame, checksum) {
  const w = new ByteWriter(16);
  w.varuint(frame);
  w.uint32(checksum);
  return w.finish();
}
export function decodeChecksumPayload(payload) {
  const r = new ByteReader(payload);
  const out = { frame: r.varuint(), checksum: r.uint32() };
  r.expectEnd();
  return out;
}

export function encodePingPayload(clientTimeMs) {
  const w = new ByteWriter(8);
  w.uint32(clientTimeMs >>> 0);
  return w.finish();
}
export function decodePingPayload(payload) {
  const r = new ByteReader(payload);
  const out = { clientTimeMs: r.uint32() };
  r.expectEnd();
  return out;
}

export function encodeResyncPayload(fromFrame, reason = '') {
  const w = new ByteWriter(32);
  w.varuint(fromFrame);
  w.string(reason);
  return w.finish();
}
export function decodeResyncPayload(payload) {
  const r = new ByteReader(payload);
  const out = { fromFrame: r.varuint(), reason: r.string() };
  r.expectEnd();
  return out;
}

export function encodeDisconnectPayload(reason = '') {
  const w = new ByteWriter(32);
  w.string(reason);
  return w.finish();
}
export function decodeDisconnectPayload(payload) {
  const r = new ByteReader(payload);
  const out = { reason: r.string() };
  r.expectEnd();
  return out;
}

export function encodeChatPayload(text) {
  const w = new ByteWriter(64);
  w.string(text.slice(0, 512));
  return w.finish();
}
export function decodeChatPayload(payload) {
  const r = new ByteReader(payload);
  const out = { text: r.string() };
  r.expectEnd();
  return out;
}

export function encodeLeaderboardPayload(entries) {
  const w = new ByteWriter(128);
  w.varuint(entries.length);
  for (const e of entries) {
    w.string(e.name);
    w.varint(Math.round(e.rating));
    w.varuint(e.wins ?? 0);
    w.varuint(e.losses ?? 0);
  }
  return w.finish();
}
export function decodeLeaderboardPayload(payload) {
  const r = new ByteReader(payload);
  const count = r.varuint();
  const entries = [];
  for (let i = 0; i < count; i++) {
    entries.push({ name: r.string(), rating: r.varint(), wins: r.varuint(), losses: r.varuint() });
  }
  r.expectEnd();
  return entries;
}

// ---- fragmentation --------------------------------------------------------
// Snapshots routinely exceed one datagram. Fragments carry a transfer id,
// index and count; the reassembler tolerates reordering and duplicates and
// expires incomplete transfers.

const FRAGMENT_HEADER = 4 + 2 + 2 + 4; // transferId, index, count, totalLength
export const MAX_FRAGMENT_DATA = MAX_PAYLOAD_SIZE - FRAGMENT_HEADER;

export function fragmentPayload(transferId, data) {
  const buf = data instanceof Uint8Array ? data : Uint8Array.from(data);
  const count = Math.max(1, Math.ceil(buf.length / MAX_FRAGMENT_DATA));
  if (count > 0xffff) throw new PacketError('payload too large to fragment', 'too-large');
  const fragments = [];
  for (let i = 0; i < count; i++) {
    const slice = buf.subarray(i * MAX_FRAGMENT_DATA, (i + 1) * MAX_FRAGMENT_DATA);
    const w = new ByteWriter(FRAGMENT_HEADER + slice.length);
    w.uint32(transferId >>> 0);
    w.uint16(i);
    w.uint16(count);
    w.uint32(buf.length);
    w.bytes(slice);
    fragments.push(w.finish());
  }
  return fragments;
}

export function parseFragment(payload) {
  const r = new ByteReader(payload);
  const transferId = r.uint32();
  const index = r.uint16();
  const count = r.uint16();
  const totalLength = r.uint32();
  const data = r.bytes(r.remaining());
  if (count === 0 || index >= count) throw new PacketError('bad fragment index/count', 'bad-fragment');
  return { transferId, index, count, totalLength, data };
}

export class FragmentReassembler {
  constructor({ maxTransfers = 16, ttlMs = 10000 } = {}) {
    this.maxTransfers = maxTransfers;
    this.ttlMs = ttlMs;
    this.transfers = new Map();
  }
  // Returns the reassembled bytes when a transfer completes, else null.
  push(payload, nowMs = 0) {
    const frag = parseFragment(payload);
    this.expire(nowMs);
    let entry = this.transfers.get(frag.transferId);
    if (!entry) {
      if (this.transfers.size >= this.maxTransfers) {
        const oldest = this.transfers.keys().next().value;
        this.transfers.delete(oldest);
      }
      entry = {
        count: frag.count,
        totalLength: frag.totalLength,
        parts: new Array(frag.count).fill(null),
        received: 0,
        startedAt: nowMs,
      };
      this.transfers.set(frag.transferId, entry);
    }
    if (entry.count !== frag.count || entry.totalLength !== frag.totalLength) {
      throw new PacketError('fragment disagrees with transfer header', 'bad-fragment');
    }
    if (entry.parts[frag.index] === null) {
      entry.parts[frag.index] = frag.data;
      entry.received++;
    }
    if (entry.received < entry.count) return null;
    const out = new Uint8Array(entry.totalLength);
    let offset = 0;
    for (const part of entry.parts) {
      out.set(part, offset);
      offset += part.length;
    }
    this.transfers.delete(frag.transferId);
    if (offset !== entry.totalLength) throw new PacketError('reassembled length mismatch', 'bad-fragment');
    return out;
  }
  expire(nowMs) {
    for (const [id, entry] of this.transfers) {
      if (nowMs - entry.startedAt > this.ttlMs) this.transfers.delete(id);
    }
  }
  pendingCount() {
    return this.transfers.size;
  }
  missingFragments(transferId) {
    const entry = this.transfers.get(transferId);
    if (!entry) return [];
    const missing = [];
    entry.parts.forEach((part, i) => { if (part === null) missing.push(i); });
    return missing;
  }
}

// ---- sequence tracking ----------------------------------------------------
// Tracks received sequence numbers per sender for dedup, loss estimation
// and ack generation (highest contiguous + bitfield of the next 32).

export class SequenceTracker {
  constructor(windowSize = 1024) {
    this.windowSize = windowSize;
    this.highest = -1;
    this.seen = new Set();
    this.received = 0;
    this.duplicates = 0;
    this.outOfOrder = 0;
  }
  // Returns true if this sequence number is new.
  observe(seq) {
    const s = seq >>> 0;
    if (this.seen.has(s)) {
      this.duplicates++;
      return false;
    }
    if (this.highest >= 0 && s < this.highest) this.outOfOrder++;
    this.seen.add(s);
    this.received++;
    if (s > this.highest) this.highest = s;
    // Prune far-behind entries so the set stays bounded on long matches.
    if (this.seen.size > this.windowSize * 2) {
      const floor = this.highest - this.windowSize;
      for (const v of this.seen) if (v < floor) this.seen.delete(v);
    }
    return true;
  }
  has(seq) {
    return this.seen.has(seq >>> 0);
  }
  ackState() {
    if (this.highest < 0) return { ack: 0, ackBits: 0 };
    let bits = 0;
    for (let i = 1; i <= 32; i++) {
      if (this.seen.has(this.highest - i)) bits |= 1 << (i - 1);
    }
    return { ack: this.highest >>> 0, ackBits: bits >>> 0 };
  }
  // Fraction of sequence numbers in [0, highest] never observed.
  lossRate() {
    if (this.highest < 0) return 0;
    const expected = this.highest + 1;
    return Math.max(0, (expected - this.received) / expected);
  }
}

export function ackCovers(ack, ackBits, seq) {
  const s = seq >>> 0;
  if (s === (ack >>> 0)) return true;
  const diff = (ack >>> 0) - s;
  if (diff < 1 || diff > 32) return false;
  return ((ackBits >>> (diff - 1)) & 1) === 1;
}
