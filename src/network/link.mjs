import {
  BROADCAST_MAC,
  ByteReader,
  ByteWriter,
  SeededRng,
  crc32,
  equalBytes,
  formatMac,
  isBroadcastMac,
  isMulticastMac,
  macEquals,
  parseMac,
  readU32,
  toBytes,
  writeU32,
} from "./bytes.mjs";

export const ETHERTYPE_IPV4 = 0x0800;
export const ETHERTYPE_ARP = 0x0806;
export const ETHERTYPE_IPV6 = 0x86dd;
export const ETHERTYPE_VLAN = 0x8100;
export const MIN_FRAME_SIZE = 64;
export const MAX_FRAME_SIZE = 1518;
export const ETHERNET_HEADER_SIZE = 14;
export const ETHERNET_FCS_SIZE = 4;

export function ethertypeName(ethertype) {
  switch (ethertype) {
    case ETHERTYPE_IPV4:
      return "ipv4";
    case ETHERTYPE_ARP:
      return "arp";
    case ETHERTYPE_IPV6:
      return "ipv6";
    case ETHERTYPE_VLAN:
      return "vlan";
    default:
      return `0x${ethertype.toString(16).padStart(4, "0")}`;
  }
}

export function encodeEthernetFrame({ dstMac, srcMac, ethertype, payload, vlanId = null }) {
  const body = toBytes(payload);
  const writer = new ByteWriter(ETHERNET_HEADER_SIZE + body.length + ETHERNET_FCS_SIZE);
  writer.bytes(parseMac(dstMac));
  writer.bytes(parseMac(srcMac));
  if (vlanId !== null && vlanId !== undefined) {
    if (vlanId < 0 || vlanId > 4095) {
      throw new RangeError("vlan id must be 0..4095");
    }
    writer.u16(ETHERTYPE_VLAN);
    writer.u16(vlanId & 0x0fff);
  }
  writer.u16(ethertype);
  writer.bytes(body);
  const minimumBody = MIN_FRAME_SIZE - ETHERNET_HEADER_SIZE - ETHERNET_FCS_SIZE;
  if (body.length < minimumBody) {
    writer.zero(minimumBody - body.length);
  }
  const withoutFcs = writer.finish();
  const fcs = crc32(withoutFcs);
  const frame = new Uint8Array(withoutFcs.length + ETHERNET_FCS_SIZE);
  frame.set(withoutFcs);
  writeU32(frame, withoutFcs.length, fcs);
  return frame;
}

export function decodeEthernetFrame(frame) {
  const data = toBytes(frame);
  if (data.length < MIN_FRAME_SIZE) {
    throw new RangeError(`frame too short: ${data.length}`);
  }
  const fcsOffset = data.length - ETHERNET_FCS_SIZE;
  const expectedFcs = readU32(data, fcsOffset);
  const actualFcs = crc32(data.subarray(0, fcsOffset));
  const reader = new ByteReader(data.subarray(0, fcsOffset));
  const dstMac = formatMac(reader.bytes(6));
  const srcMac = formatMac(reader.bytes(6));
  let ethertype = reader.u16();
  let vlanId = null;
  let priority = 0;
  if (ethertype === ETHERTYPE_VLAN) {
    const tag = reader.u16();
    priority = (tag >>> 13) & 7;
    vlanId = tag & 0x0fff;
    ethertype = reader.u16();
  }
  const payload = reader.rest();
  return {
    dstMac,
    srcMac,
    ethertype,
    ethertypeName: ethertypeName(ethertype),
    vlanId,
    priority,
    payload,
    fcs: expectedFcs,
    fcsValid: expectedFcs === actualFcs,
    length: data.length,
    broadcast: isBroadcastMac(dstMac),
    multicast: isMulticastMac(dstMac),
  };
}

export function frameFcsValid(frame) {
  try {
    return decodeEthernetFrame(frame).fcsValid;
  } catch {
    return false;
  }
}

export class VirtualCable {
  constructor(clock, options = {}) {
    this.clock = clock;
    this.latencyMs = options.latencyMs ?? 1;
    this.jitterMs = options.jitterMs ?? 0;
    this.lossRate = options.lossRate ?? 0;
    this.duplicateRate = options.duplicateRate ?? 0;
    this.reorderRate = options.reorderRate ?? 0;
    this.reorderDelayMs = options.reorderDelayMs ?? 10;
    this.corruptRate = options.corruptRate ?? 0;
    this.bandwidthBytesPerMs = options.bandwidthBytesPerMs ?? Infinity;
    this.rng = options.rng ?? new SeededRng(options.seed ?? 1);
    this.endA = null;
    this.endB = null;
    this.up = true;
    this.stats = {
      sent: 0,
      delivered: 0,
      droppedLoss: 0,
      droppedDown: 0,
      duplicated: 0,
      reordered: 0,
      corrupted: 0,
      bytesSent: 0,
      bytesDelivered: 0,
    };
  }

  attach(endA, endB) {
    this.endA = endA;
    this.endB = endB;
    return this;
  }

  setUp(up) {
    this.up = Boolean(up);
    return this;
  }

  setLossRate(rate) {
    if (rate < 0 || rate > 1) {
      throw new RangeError("loss rate must be 0..1");
    }
    this.lossRate = rate;
    return this;
  }

  peerOf(endpoint) {
    if (endpoint === this.endA) return this.endB;
    if (endpoint === this.endB) return this.endA;
    throw new Error("endpoint is not attached to this cable");
  }

  transmit(fromEndpoint, frame) {
    const data = toBytes(frame);
    this.stats.sent += 1;
    this.stats.bytesSent += data.length;
    if (!this.up) {
      this.stats.droppedDown += 1;
      return false;
    }
    if (this.rng.chance(this.lossRate)) {
      this.stats.droppedLoss += 1;
      return false;
    }
    const peer = this.peerOf(fromEndpoint);
    if (!peer) {
      this.stats.droppedDown += 1;
      return false;
    }
    let delay = this.latencyMs;
    if (this.jitterMs > 0) {
      delay += this.rng.nextInt(0, this.jitterMs);
    }
    if (Number.isFinite(this.bandwidthBytesPerMs) && this.bandwidthBytesPerMs > 0) {
      delay += Math.ceil(data.length / this.bandwidthBytesPerMs);
    }
    if (this.rng.chance(this.reorderRate)) {
      delay += this.reorderDelayMs;
      this.stats.reordered += 1;
    }
    let wire = data;
    if (this.rng.chance(this.corruptRate) && wire.length > 20) {
      wire = new Uint8Array(wire);
      const index = this.rng.nextInt(14, wire.length - 5);
      wire[index] ^= 1 << this.rng.nextInt(0, 7);
      this.stats.corrupted += 1;
    }
    const deliver = () => {
      this.stats.delivered += 1;
      this.stats.bytesDelivered += wire.length;
      peer.receiveFrame(new Uint8Array(wire), this);
    };
    this.clock.schedule(delay, deliver);
    if (this.rng.chance(this.duplicateRate)) {
      this.stats.duplicated += 1;
      this.clock.schedule(delay + 1, deliver);
    }
    return true;
  }

  describe() {
    return {
      latencyMs: this.latencyMs,
      jitterMs: this.jitterMs,
      lossRate: this.lossRate,
      duplicateRate: this.duplicateRate,
      reorderRate: this.reorderRate,
      up: this.up,
      stats: { ...this.stats },
    };
  }
}

export class NetworkInterface {
  constructor({ name = "eth0", mac, mtu = 1500 } = {}) {
    if (!mac) {
      throw new TypeError("network interface needs a MAC address");
    }
    this.name = name;
    this.mac = formatMac(mac);
    this.mtu = mtu;
    this.cable = null;
    this.onFrame = null;
    this.up = true;
    this.promiscuous = false;
    this.stats = {
      txFrames: 0,
      rxFrames: 0,
      txBytes: 0,
      rxBytes: 0,
      rxDroppedFcs: 0,
      rxDroppedForeign: 0,
      rxDroppedDown: 0,
      txDroppedDown: 0,
    };
  }

  connectCable(cable) {
    this.cable = cable;
    return this;
  }

  setUp(up) {
    this.up = Boolean(up);
    return this;
  }

  sendFrame(frame) {
    if (!this.up || !this.cable) {
      this.stats.txDroppedDown += 1;
      return false;
    }
    const data = toBytes(frame);
    this.stats.txFrames += 1;
    this.stats.txBytes += data.length;
    return this.cable.transmit(this, data);
  }

  send(dstMac, ethertype, payload, options = {}) {
    const frame = encodeEthernetFrame({
      dstMac,
      srcMac: this.mac,
      ethertype,
      payload,
      vlanId: options.vlanId ?? null,
    });
    return this.sendFrame(frame);
  }

  receiveFrame(frame) {
    const data = toBytes(frame);
    if (!this.up) {
      this.stats.rxDroppedDown += 1;
      return false;
    }
    let decoded;
    try {
      decoded = decodeEthernetFrame(data);
    } catch {
      this.stats.rxDroppedFcs += 1;
      return false;
    }
    if (!decoded.fcsValid) {
      this.stats.rxDroppedFcs += 1;
      return false;
    }
    const addressedToMe =
      macEquals(decoded.dstMac, this.mac) || decoded.broadcast || decoded.multicast;
    if (!addressedToMe && !this.promiscuous) {
      this.stats.rxDroppedForeign += 1;
      return false;
    }
    this.stats.rxFrames += 1;
    this.stats.rxBytes += data.length;
    if (this.onFrame) {
      this.onFrame(decoded, data);
    }
    return true;
  }
}

export class SwitchPort {
  constructor(switchDevice, index, name) {
    this.switch = switchDevice;
    this.index = index;
    this.name = name;
    this.cable = null;
    this.up = true;
    this.vlanId = null;
    this.stats = { rxFrames: 0, txFrames: 0, rxBytes: 0, txBytes: 0, dropped: 0 };
  }

  connectCable(cable) {
    this.cable = cable;
    return this;
  }

  receiveFrame(frame) {
    if (!this.up) {
      this.stats.dropped += 1;
      return false;
    }
    this.stats.rxFrames += 1;
    this.stats.rxBytes += frame.length;
    return this.switch.forward(this, frame);
  }

  sendFrame(frame) {
    if (!this.up || !this.cable) {
      this.stats.dropped += 1;
      return false;
    }
    this.stats.txFrames += 1;
    this.stats.txBytes += frame.length;
    return this.cable.transmit(this, frame);
  }
}

export class EthernetSwitch {
  constructor(clock, options = {}) {
    this.clock = clock;
    this.name = options.name ?? "switch0";
    this.macAgingMs = options.macAgingMs ?? 300000;
    this.ports = [];
    this.macTable = new Map();
    this.stats = {
      forwardedUnicast: 0,
      floodedBroadcast: 0,
      floodedUnknown: 0,
      droppedFcs: 0,
      droppedLoop: 0,
      learned: 0,
      moved: 0,
    };
  }

  addPort(name = null) {
    const port = new SwitchPort(this, this.ports.length, name ?? `port${this.ports.length}`);
    this.ports.push(port);
    return port;
  }

  learnMac(mac, port) {
    const key = formatMac(mac);
    const existing = this.macTable.get(key);
    if (!existing) {
      this.stats.learned += 1;
    } else if (existing.port !== port) {
      this.stats.moved += 1;
    }
    this.macTable.set(key, { port, learnedAt: this.clock.now(), hits: existing?.hits ?? 0 });
  }

  lookupMac(mac) {
    const key = formatMac(mac);
    const entry = this.macTable.get(key);
    if (!entry) {
      return null;
    }
    if (this.clock.now() - entry.learnedAt > this.macAgingMs) {
      this.macTable.delete(key);
      return null;
    }
    entry.hits += 1;
    return entry.port;
  }

  ageMacTable() {
    const now = this.clock.now();
    let removed = 0;
    for (const [mac, entry] of [...this.macTable.entries()]) {
      if (now - entry.learnedAt > this.macAgingMs) {
        this.macTable.delete(mac);
        removed += 1;
      }
    }
    return removed;
  }

  flushMacTable() {
    const size = this.macTable.size;
    this.macTable.clear();
    return size;
  }

  macTableSnapshot() {
    const rows = [];
    for (const [mac, entry] of this.macTable.entries()) {
      rows.push({
        mac,
        port: entry.port.name,
        portIndex: entry.port.index,
        learnedAt: entry.learnedAt,
        ageMs: this.clock.now() - entry.learnedAt,
        hits: entry.hits,
      });
    }
    rows.sort((a, b) => a.mac.localeCompare(b.mac));
    return rows;
  }

  flood(ingressPort, frame, reason) {
    let sent = 0;
    for (const port of this.ports) {
      if (port === ingressPort || !port.up) {
        continue;
      }
      if (port.sendFrame(frame)) {
        sent += 1;
      }
    }
    if (reason === "broadcast") {
      this.stats.floodedBroadcast += 1;
    } else {
      this.stats.floodedUnknown += 1;
    }
    return sent > 0;
  }

  forward(ingressPort, frame) {
    let decoded;
    try {
      decoded = decodeEthernetFrame(frame);
    } catch {
      this.stats.droppedFcs += 1;
      return false;
    }
    if (!decoded.fcsValid) {
      this.stats.droppedFcs += 1;
      return false;
    }
    if (!isBroadcastMac(decoded.srcMac) && !isMulticastMac(decoded.srcMac)) {
      this.learnMac(decoded.srcMac, ingressPort);
    }
    if (decoded.broadcast || decoded.multicast) {
      return this.flood(ingressPort, frame, "broadcast");
    }
    const egress = this.lookupMac(decoded.dstMac);
    if (!egress) {
      return this.flood(ingressPort, frame, "unknown");
    }
    if (egress === ingressPort) {
      this.stats.droppedLoop += 1;
      return false;
    }
    this.stats.forwardedUnicast += 1;
    return egress.sendFrame(frame);
  }

  describe() {
    return {
      name: this.name,
      ports: this.ports.map((port) => ({
        name: port.name,
        index: port.index,
        up: port.up,
        stats: { ...port.stats },
      })),
      macTable: this.macTableSnapshot(),
      stats: { ...this.stats },
    };
  }
}

export function connectWithCable(clock, endA, endB, options = {}) {
  const cable = new VirtualCable(clock, options);
  cable.attach(endA, endB);
  if (typeof endA.connectCable === "function") {
    endA.connectCable(cable);
  }
  if (typeof endB.connectCable === "function") {
    endB.connectCable(cable);
  }
  return cable;
}

export function randomMac(rng) {
  const bytes = rng.bytes(6);
  bytes[0] = (bytes[0] & 0xfe) | 0x02;
  return formatMac(bytes);
}

export function macFromSeed(seed, index = 0) {
  const rng = new SeededRng((seed ^ (index * 0x9e3779b9)) >>> 0);
  return randomMac(rng);
}

export function framesEqual(a, b) {
  return equalBytes(a, b);
}
