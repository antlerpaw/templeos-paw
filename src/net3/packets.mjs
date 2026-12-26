import { ByteWriter, ByteReader, bytesEqual, bytesToHex, SeededRandom } from "./bytes.mjs";
import { encodeFrames, decodeFrames } from "./frames.mjs";
export const QUIC_VERSION_1 = 0x00000001;
export const NET3_VERSION = 0x4e455433;
export const PacketType = Object.freeze({
  INITIAL: 0, ZERO_RTT: 1, HANDSHAKE: 2, RETRY: 3, ONE_RTT: 4, VERSION_NEGOTIATION: 5,
});
export const PacketNumberSpace = Object.freeze({ INITIAL: "initial", HANDSHAKE: "handshake", APPLICATION: "application" });
export class PacketError extends Error {
  constructor(message, code = "PACKET_ERROR") {
    super(message);
    this.name = "PacketError";
    this.code = code;
  }
}
export function spaceForPacketType(type) {
  if (type === PacketType.INITIAL || type === PacketType.RETRY) return PacketNumberSpace.INITIAL;
  if (type === PacketType.HANDSHAKE) return PacketNumberSpace.HANDSHAKE;
  return PacketNumberSpace.APPLICATION;
}
export function generateConnectionId(length = 8, rng = null) {
  if (length < 0 || length > 20) throw new PacketError("connection id length 0..20");
  if (rng) return rng.nextBytes(length);
  const out = new Uint8Array(length);
  for (let i = 0; i < length; i++) out[i] = Math.floor(Math.random() * 256);
  return out;
}
export function connectionIdToHex(cid) { return bytesToHex(cid); }
export function connectionIdsEqual(a, b) { return bytesEqual(a, b); }
export class ConnectionIdPool {
  constructor(options = {}) {
    this.length = options.length || 8;
    this.rng = options.rng || new SeededRandom(options.seed || 12345);
    this.active = new Map();
    this.retired = new Set();
    this.nextSequence = 0;
    this.retirePriorTo = 0;
    this.maxActive = options.maxActive || 8;
  }
  issue(count = 1) {
    const issued = [];
    for (let i = 0; i < count; i++) {
      if (this.active.size >= this.maxActive) break;
      const sequence = this.nextSequence++;
      const cid = generateConnectionId(this.length, this.rng);
      const token = this.rng.nextBytes(16);
      const entry = { sequence, connectionId: cid, statelessResetToken: token, retirePriorTo: this.retirePriorTo };
      this.active.set(sequence, entry);
      issued.push(entry);
    }
    return issued;
  }
  retire(sequence) {
    const existed = this.active.delete(sequence);
    if (existed) this.retired.add(sequence);
    return existed;
  }
  retirePriorToSequence(sequence) {
    this.retirePriorTo = Math.max(this.retirePriorTo, sequence);
    let retired = 0;
    for (const seq of [...this.active.keys()]) {
      if (seq < sequence && this.retire(seq)) retired++;
    }
    return retired;
  }
  findByCid(cid) {
    for (const entry of this.active.values()) {
      if (bytesEqual(entry.connectionId, cid)) return entry;
    }
    return null;
  }
  has(cid) { return this.findByCid(cid) !== null; }
  list() { return [...this.active.values()].sort((a, b) => a.sequence - b.sequence); }
  first() { return this.list()[0] || null; }
  rotate() {
    const current = this.first();
    const issued = this.issue(1);
    if (current) this.retire(current.sequence);
    return issued[0] || null;
  }
  acceptRemote(entry) {
    if (entry.retirePriorTo) this.retirePriorToSequence(entry.retirePriorTo);
    this.active.set(entry.sequence, entry);
    this.nextSequence = Math.max(this.nextSequence, entry.sequence + 1);
    return entry;
  }
}
export function encodePacketNumber(pn, length = 2) {
  if (pn < 0) throw new PacketError("packet number negative");
  if (length < 1 || length > 4) throw new PacketError("packet number length 1..4");
  const out = new Uint8Array(length);
  let value = pn;
  for (let i = length - 1; i >= 0; i--) {
    out[i] = value & 255;
    value = Math.floor(value / 256);
  }
  return out;
}
export function packetNumberLength(pn, largestAcked = -1) {
  const unacked = pn - largestAcked;
  if (unacked < 128) return 1;
  if (unacked < 32768) return 2;
  if (unacked < 8388608) return 3;
  return 4;
}
export function decodePacketNumber(truncated, length, largestReceived) {
  const expected = largestReceived + 1;
  const window = 1 << (length * 8);
  const half = window / 2;
  const mask = window - 1;
  let candidate = (expected & ~mask) | truncated;
  if (candidate <= expected - half && candidate + window < 9007199254740991) candidate += window;
  if (candidate > expected + half && candidate >= window) candidate -= window;
  return candidate;
}
export function buildLongHeaderPacket(options) {
  const type = options.type;
  const version = options.version === undefined ? NET3_VERSION : options.version;
  const dcid = options.destinationConnectionId || new Uint8Array(0);
  const scid = options.sourceConnectionId || new Uint8Array(0);
  const pn = options.packetNumber || 0;
  const pnLength = options.packetNumberLength || 2;
  const frames = options.frames || [];
  const payload = options.payload || encodeFrames(frames);
  const w = new ByteWriter();
  const first = 0xc0 | ((type & 3) << 4) | ((pnLength - 1) & 3);
  w.u8(first);
  w.u32(version);
  w.u8(dcid.length);
  w.push(dcid);
  w.u8(scid.length);
  w.push(scid);
  if (type === PacketType.INITIAL) w.bytesField(options.token || new Uint8Array(0));
  if (type === PacketType.RETRY) {
    w.push(options.retryToken || new Uint8Array(0));
    w.push(options.integrityTag || new Uint8Array(16));
    return w.build();
  }
  w.varint(pnLength + payload.length);
  w.push(encodePacketNumber(pn, pnLength));
  w.push(payload);
  return w.build();
}
export function buildShortHeaderPacket(options) {
  const dcid = options.destinationConnectionId || new Uint8Array(0);
  const pn = options.packetNumber || 0;
  const pnLength = options.packetNumberLength || 2;
  const payload = options.payload || encodeFrames(options.frames || []);
  const w = new ByteWriter();
  let first = 0x40 | ((pnLength - 1) & 3);
  if (options.spinBit) first |= 32;
  if (options.keyPhase) first |= 4;
  w.u8(first);
  w.push(dcid);
  w.push(encodePacketNumber(pn, pnLength));
  w.push(payload);
  return w.build();
}
export function parsePacket(bytes, options = {}) {
  if (!(bytes instanceof Uint8Array) || bytes.length === 0) throw new PacketError("empty packet");
  const reader = new ByteReader(bytes);
  const first = reader.u8();
  const isLong = Boolean(first & 128);
  const pnLength = (first & 3) + 1;
  if (!isLong) {
    if (!(first & 64)) throw new PacketError("short header fixed bit clear");
    const dcidLength = options.destinationConnectionIdLength === undefined ? 8 : options.destinationConnectionIdLength;
    const dcid = reader.bytes(dcidLength);
    const pnBytes = reader.bytes(pnLength);
    let truncated = 0;
    for (const byte of pnBytes) truncated = truncated * 256 + byte;
    const largest = options.largestReceived === undefined ? -1 : options.largestReceived;
    const pn = decodePacketNumber(truncated, pnLength, largest);
    const payload = reader.rest();
    return {
      headerForm: "short", type: PacketType.ONE_RTT, space: PacketNumberSpace.APPLICATION,
      destinationConnectionId: dcid, packetNumber: pn, packetNumberLength: pnLength,
      spinBit: Boolean(first & 32), keyPhase: Boolean(first & 4),
      payload, frames: payload.length ? decodeFrames(payload) : [], length: bytes.length,
    };
  }
  const type = (first >> 4) & 3;
  const version = reader.u32();
  if (version === 0) {
    const dcidLen = reader.u8();
    const dcid = reader.bytes(dcidLen);
    const scidLen = reader.u8();
    const scid = reader.bytes(scidLen);
    const versions = [];
    while (reader.remaining >= 4) versions.push(reader.u32());
    return { headerForm: "long", type: PacketType.VERSION_NEGOTIATION, version, destinationConnectionId: dcid, sourceConnectionId: scid, supportedVersions: versions, frames: [], payload: new Uint8Array(0), length: bytes.length };
  }
  const dcidLength = reader.u8();
  const dcid = reader.bytes(dcidLength);
  const scidLength = reader.u8();
  const scid = reader.bytes(scidLength);
  let token = new Uint8Array(0);
  if (type === PacketType.INITIAL) token = reader.bytesField();
  if (type === PacketType.RETRY) {
    const rest = reader.rest();
    const retryToken = rest.slice(0, Math.max(0, rest.length - 16));
    const integrityTag = rest.slice(Math.max(0, rest.length - 16));
    return { headerForm: "long", type, version, destinationConnectionId: dcid, sourceConnectionId: scid, retryToken, integrityTag, frames: [], payload: new Uint8Array(0), length: bytes.length, space: spaceForPacketType(type) };
  }
  const lengthField = reader.varint();
  const packetEnd = reader.offset + lengthField;
  if (packetEnd > bytes.length) throw new PacketError("truncated long packet");
  const pnBytes = reader.bytes(pnLength);
  let truncated = 0;
  for (const byte of pnBytes) truncated = truncated * 256 + byte;
  const largest = options.largestReceived === undefined ? -1 : options.largestReceived;
  const pn = decodePacketNumber(truncated, pnLength, largest);
  const payload = bytes.slice(reader.offset, packetEnd);
  return {
    headerForm: "long", type, version, destinationConnectionId: dcid, sourceConnectionId: scid,
    token, packetNumber: pn, packetNumberLength: pnLength, payload,
    frames: payload.length ? decodeFrames(payload) : [],
    length: packetEnd, coalescedRemainder: bytes.slice(packetEnd), space: spaceForPacketType(type),
  };
}
export function coalescePackets(packets) {
  const w = new ByteWriter();
  for (const packet of packets) w.push(packet);
  return w.build();
}
export function splitCoalesced(bytes, options = {}) {
  const packets = [];
  let rest = bytes;
  while (rest.length > 0) {
    const parsed = parsePacket(rest, options);
    if (parsed.headerForm === "short") {
      packets.push(parsed);
      break;
    }
    packets.push(parsed);
    rest = parsed.coalescedRemainder || new Uint8Array(0);
    if (parsed.length === 0) break;
  }
  return packets;
}
export function buildVersionNegotiation(dcid, scid, versions) {
  const w = new ByteWriter();
  w.u8(0xc0);
  w.u32(0);
  w.u8(dcid.length); w.push(dcid);
  w.u8(scid.length); w.push(scid);
  for (const version of versions) w.u32(version);
  return w.build();
}
export function buildRetry(dcid, scid, retryToken, integrityTag, version = NET3_VERSION) {
  return buildLongHeaderPacket({ type: PacketType.RETRY, version, destinationConnectionId: dcid, sourceConnectionId: scid, retryToken, integrityTag });
}
export class PacketNumberSpaceState {
  constructor(name) {
    this.name = name;
    this.nextPacketNumber = 0;
    this.largestReceived = -1;
    this.largestAcked = -1;
    this.received = new Set();
    this.ackElicitingReceived = 0;
    this.discarded = false;
  }
  allocate() {
    if (this.discarded) throw new PacketError("space discarded: " + this.name);
    return this.nextPacketNumber++;
  }
  peekNext() { return this.nextPacketNumber; }
  recordReceived(pn, ackEliciting = true) {
    if (this.received.has(pn)) return false;
    this.received.add(pn);
    if (pn > this.largestReceived) this.largestReceived = pn;
    if (ackEliciting) this.ackElicitingReceived++;
    return true;
  }
  isDuplicate(pn) { return this.received.has(pn); }
  recordAcked(pn) {
    if (pn > this.largestAcked) this.largestAcked = pn;
  }
  discard() {
    this.discarded = true;
    this.received.clear();
  }
  ranges() {
    const sorted = [...this.received].sort((a, b) => b - a);
    const ranges = [];
    for (const pn of sorted) {
      const last = ranges[ranges.length - 1];
      if (last && pn === last.smallest - 1) last.smallest = pn;
      else ranges.push({ largest: pn, smallest: pn });
    }
    return ranges;
  }
  pruneBelow(pn) {
    for (const value of [...this.received]) {
      if (value < pn) this.received.delete(value);
    }
  }
}
export class PacketNumberSpaces {
  constructor() {
    this.initial = new PacketNumberSpaceState(PacketNumberSpace.INITIAL);
    this.handshake = new PacketNumberSpaceState(PacketNumberSpace.HANDSHAKE);
    this.application = new PacketNumberSpaceState(PacketNumberSpace.APPLICATION);
  }
  get(name) {
    if (name === PacketNumberSpace.INITIAL) return this.initial;
    if (name === PacketNumberSpace.HANDSHAKE) return this.handshake;
    if (name === PacketNumberSpace.APPLICATION) return this.application;
    throw new PacketError("unknown packet number space " + name);
  }
  forType(type) { return this.get(spaceForPacketType(type)); }
  discardInitial() { this.initial.discard(); }
  discardHandshake() { this.handshake.discard(); }
  snapshot() {
    return {
      initial: this.initial.peekNext(),
      handshake: this.handshake.peekNext(),
      application: this.application.peekNext(),
    };
  }
}
export function estimateHeaderSize(options = {}) {
  if (options.short) return 1 + (options.dcidLength || 8) + (options.pnLength || 2);
  let size = 1 + 4 + 1 + (options.dcidLength || 8) + 1 + (options.scidLength || 8);
  if (options.type === PacketType.INITIAL) size += 1 + (options.tokenLength || 0);
  size += 2 + (options.pnLength || 2);
  return size;
}
