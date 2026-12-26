import {
  ByteReader,
  ByteWriter,
  broadcastAddress,
  checksumValid,
  formatIpv4,
  formatMac,
  internetChecksum,
  ipInSubnet,
  ipv4Equals,
  ipv4ToInt,
  networkAddress,
  parseCidr,
  parseIpv4,
  parseMac,
  prefixMask,
  readU16,
  toBytes,
  writeU16,
} from "./bytes.mjs";

export const IP_PROTOCOL_ICMP = 1;
export const IP_PROTOCOL_TCP = 6;
export const IP_PROTOCOL_UDP = 17;
export const IPV4_HEADER_SIZE = 20;
export const DEFAULT_TTL = 64;

export function ipProtocolName(protocol) {
  switch (protocol) {
    case IP_PROTOCOL_ICMP:
      return "icmp";
    case IP_PROTOCOL_TCP:
      return "tcp";
    case IP_PROTOCOL_UDP:
      return "udp";
    default:
      return `proto-${protocol}`;
  }
}

export function encodeIpv4Packet(options) {
  const payload = toBytes(options.payload ?? new Uint8Array(0));
  const optionsBytes = options.options ? toBytes(options.options) : new Uint8Array(0);
  if (optionsBytes.length % 4 !== 0) {
    throw new RangeError("IPv4 options must be padded to a multiple of 4 bytes");
  }
  const headerLength = IPV4_HEADER_SIZE + optionsBytes.length;
  const totalLength = headerLength + payload.length;
  if (totalLength > 65535) {
    throw new RangeError("IPv4 packet too large");
  }
  const writer = new ByteWriter(totalLength);
  writer.u8((4 << 4) | (headerLength / 4));
  writer.u8(options.dscpEcn ?? 0);
  writer.u16(totalLength);
  writer.u16(options.identification ?? 0);
  const flags = options.flags ?? {};
  let flagsAndOffset = (options.fragmentOffset ?? 0) & 0x1fff;
  if (flags.df) flagsAndOffset |= 0x4000;
  if (flags.mf) flagsAndOffset |= 0x2000;
  if (flags.reserved) flagsAndOffset |= 0x8000;
  writer.u16(flagsAndOffset);
  writer.u8(options.ttl ?? DEFAULT_TTL);
  writer.u8(options.protocol);
  writer.u16(0);
  writer.bytes(parseIpv4(options.srcIp));
  writer.bytes(parseIpv4(options.dstIp));
  writer.bytes(optionsBytes);
  writer.bytes(payload);
  const packet = writer.finish();
  const checksum = internetChecksum(packet.subarray(0, headerLength));
  writeU16(packet, 10, checksum);
  return packet;
}

export function decodeIpv4Packet(packet) {
  const data = toBytes(packet);
  if (data.length < IPV4_HEADER_SIZE) {
    throw new RangeError("IPv4 packet too short");
  }
  const version = data[0] >>> 4;
  const ihl = data[0] & 0x0f;
  if (version !== 4) {
    throw new RangeError(`unsupported IP version: ${version}`);
  }
  if (ihl < 5) {
    throw new RangeError("invalid IPv4 header length");
  }
  const headerLength = ihl * 4;
  if (data.length < headerLength) {
    throw new RangeError("truncated IPv4 header");
  }
  const totalLength = readU16(data, 2);
  if (totalLength < headerLength) {
    throw new RangeError("invalid IPv4 total length");
  }
  const flagsAndOffset = readU16(data, 6);
  const header = data.subarray(0, headerLength);
  const payloadEnd = Math.min(totalLength, data.length);
  return {
    version,
    headerLength,
    dscpEcn: data[1],
    totalLength,
    identification: readU16(data, 4),
    flags: {
      reserved: (flagsAndOffset & 0x8000) !== 0,
      df: (flagsAndOffset & 0x4000) !== 0,
      mf: (flagsAndOffset & 0x2000) !== 0,
    },
    fragmentOffset: flagsAndOffset & 0x1fff,
    fragmentOffsetBytes: (flagsAndOffset & 0x1fff) * 8,
    ttl: data[8],
    protocol: data[9],
    protocolName: ipProtocolName(data[9]),
    checksum: readU16(data, 10),
    checksumValid: checksumValid(header),
    srcIp: formatIpv4(data.subarray(12, 16)),
    dstIp: formatIpv4(data.subarray(16, 20)),
    options: data.slice(20, headerLength),
    payload: data.slice(headerLength, payloadEnd),
    truncated: data.length < totalLength,
    paddingBytes: Math.max(0, data.length - totalLength),
  };
}

export function isFragment(packet) {
  const decoded = typeof packet === "object" && packet.payload ? packet : decodeIpv4Packet(packet);
  return decoded.flags.mf || decoded.fragmentOffset > 0;
}

export function fragmentIpv4Packet(packet, mtu) {
  const decoded = decodeIpv4Packet(packet);
  if (decoded.totalLength <= mtu) {
    return [toBytes(packet).slice(0, decoded.totalLength)];
  }
  if (decoded.flags.df) {
    throw new RangeError("packet too large and DF flag is set");
  }
  const maxPayload = Math.floor((mtu - decoded.headerLength) / 8) * 8;
  if (maxPayload <= 0) {
    throw new RangeError("MTU too small for IPv4 fragmentation");
  }
  const fragments = [];
  let offset = 0;
  while (offset < decoded.payload.length) {
    const chunkLength = Math.min(maxPayload, decoded.payload.length - offset);
    const isLast = offset + chunkLength >= decoded.payload.length;
    if (!isLast && chunkLength % 8 !== 0) {
      throw new Error("non-final fragment payload must be multiple of 8");
    }
    const fragment = encodeIpv4Packet({
      srcIp: decoded.srcIp,
      dstIp: decoded.dstIp,
      protocol: decoded.protocol,
      ttl: decoded.ttl,
      identification: decoded.identification,
      dscpEcn: decoded.dscpEcn,
      options: decoded.options,
      flags: { mf: !isLast, df: false },
      fragmentOffset: (decoded.fragmentOffsetBytes + offset) / 8,
      payload: decoded.payload.subarray(offset, offset + chunkLength),
    });
    fragments.push(fragment);
    offset += chunkLength;
  }
  return fragments;
}

export class FragmentReassembler {
  constructor(clock, options = {}) {
    this.clock = clock;
    this.timeoutMs = options.timeoutMs ?? 30000;
    this.maxDatagrams = options.maxDatagrams ?? 128;
    this.pending = new Map();
    this.stats = { received: 0, completed: 0, expired: 0, overlaps: 0, dropped: 0 };
  }

  keyFor(decoded) {
    return `${decoded.srcIp}|${decoded.dstIp}|${decoded.protocol}|${decoded.identification}`;
  }

  expire() {
    const now = this.clock ? this.clock.now() : 0;
    let removed = 0;
    for (const [key, entry] of [...this.pending.entries()]) {
      if (now - entry.firstSeenAt > this.timeoutMs) {
        this.pending.delete(key);
        removed += 1;
        this.stats.expired += 1;
      }
    }
    return removed;
  }

  add(packet) {
    const decoded = decodeIpv4Packet(packet);
    if (!decoded.checksumValid) {
      this.stats.dropped += 1;
      return null;
    }
    if (!isFragment(decoded)) {
      return {
        srcIp: decoded.srcIp,
        dstIp: decoded.dstIp,
        protocol: decoded.protocol,
        ttl: decoded.ttl,
        identification: decoded.identification,
        payload: decoded.payload,
        packet: toBytes(packet).slice(0, decoded.totalLength),
      };
    }
    this.expire();
    this.stats.received += 1;
    const key = this.keyFor(decoded);
    let entry = this.pending.get(key);
    if (!entry) {
      if (this.pending.size >= this.maxDatagrams) {
        this.stats.dropped += 1;
        return null;
      }
      entry = {
        firstSeenAt: this.clock ? this.clock.now() : 0,
        fragments: [],
        totalPayloadLength: null,
        header: decoded,
      };
      this.pending.set(key, entry);
    }
    const start = decoded.fragmentOffsetBytes;
    const end = start + decoded.payload.length;
    for (const existing of entry.fragments) {
      const existingEnd = existing.start + existing.data.length;
      if (start < existingEnd && existing.start < end) {
        this.stats.overlaps += 1;
      }
    }
    entry.fragments.push({ start, data: new Uint8Array(decoded.payload) });
    if (!decoded.flags.mf) {
      entry.totalPayloadLength = end;
    }
    if (entry.totalPayloadLength === null) {
      return null;
    }
    const sorted = [...entry.fragments].sort((a, b) => a.start - b.start);
    let covered = 0;
    for (const fragment of sorted) {
      if (fragment.start > covered) {
        return null;
      }
      covered = Math.max(covered, fragment.start + fragment.data.length);
    }
    if (covered < entry.totalPayloadLength) {
      return null;
    }
    const payload = new Uint8Array(entry.totalPayloadLength);
    for (const fragment of sorted) {
      payload.set(fragment.data.subarray(0, entry.totalPayloadLength - fragment.start), fragment.start);
    }
    this.pending.delete(key);
    this.stats.completed += 1;
    const rebuilt = encodeIpv4Packet({
      srcIp: entry.header.srcIp,
      dstIp: entry.header.dstIp,
      protocol: entry.header.protocol,
      ttl: entry.header.ttl,
      identification: entry.header.identification,
      payload,
    });
    return {
      srcIp: entry.header.srcIp,
      dstIp: entry.header.dstIp,
      protocol: entry.header.protocol,
      ttl: entry.header.ttl,
      identification: entry.header.identification,
      payload,
      packet: rebuilt,
    };
  }

  pendingCount() {
    return this.pending.size;
  }
}

export class RoutingTable {
  constructor() {
    this.routes = [];
    this.stats = { lookups: 0, hits: 0, misses: 0 };
  }

  addRoute({ network, prefixLength, nextHop = null, interfaceName = "eth0", metric = 0 }) {
    const parsedNetwork = networkAddress(network, prefixLength);
    const route = {
      network: parsedNetwork,
      prefixLength,
      nextHop: nextHop ? formatIpv4(nextHop) : null,
      interfaceName,
      metric,
      addedOrder: this.routes.length,
    };
    this.routes = this.routes.filter(
      (existing) =>
        !(
          existing.network === route.network &&
          existing.prefixLength === route.prefixLength &&
          existing.nextHop === route.nextHop
        ),
    );
    this.routes.push(route);
    return route;
  }

  addCidrRoute(cidr, options = {}) {
    const parsed = parseCidr(cidr);
    return this.addRoute({
      network: parsed.network,
      prefixLength: parsed.prefixLength,
      nextHop: options.nextHop ?? null,
      interfaceName: options.interfaceName ?? "eth0",
      metric: options.metric ?? 0,
    });
  }

  addDefaultRoute(nextHop, options = {}) {
    return this.addRoute({
      network: "0.0.0.0",
      prefixLength: 0,
      nextHop,
      interfaceName: options.interfaceName ?? "eth0",
      metric: options.metric ?? 100,
    });
  }

  removeRoute(network, prefixLength) {
    const parsedNetwork = networkAddress(network, prefixLength);
    const before = this.routes.length;
    this.routes = this.routes.filter(
      (route) => !(route.network === parsedNetwork && route.prefixLength === prefixLength),
    );
    return before - this.routes.length;
  }

  lookup(ip) {
    this.stats.lookups += 1;
    let best = null;
    for (const route of this.routes) {
      if (!ipInSubnet(ip, route.network, route.prefixLength)) {
        continue;
      }
      if (!best) {
        best = route;
        continue;
      }
      if (route.prefixLength > best.prefixLength) {
        best = route;
        continue;
      }
      if (route.prefixLength === best.prefixLength && route.metric < best.metric) {
        best = route;
      }
    }
    if (best) {
      this.stats.hits += 1;
    } else {
      this.stats.misses += 1;
    }
    return best;
  }

  nextHopFor(ip) {
    const route = this.lookup(ip);
    if (!route) {
      return null;
    }
    return route.nextHop ?? formatIpv4(ip);
  }

  isDirectlyConnected(ip) {
    const route = this.lookup(ip);
    return Boolean(route && route.nextHop === null);
  }

  list() {
    return [...this.routes]
      .sort((a, b) => b.prefixLength - a.prefixLength || a.metric - b.metric)
      .map((route) => ({ ...route }));
  }

  clear() {
    this.routes = [];
  }
}

export const ARP_OP_REQUEST = 1;
export const ARP_OP_REPLY = 2;

export function encodeArpPacket({ operation, senderMac, senderIp, targetMac, targetIp }) {
  const writer = new ByteWriter(28);
  writer.u16(1);
  writer.u16(0x0800);
  writer.u8(6);
  writer.u8(4);
  writer.u16(operation);
  writer.bytes(parseMac(senderMac));
  writer.bytes(parseIpv4(senderIp));
  writer.bytes(parseMac(targetMac));
  writer.bytes(parseIpv4(targetIp));
  return writer.finish();
}

export function decodeArpPacket(packet) {
  const reader = new ByteReader(packet);
  const hardwareType = reader.u16();
  const protocolType = reader.u16();
  const hardwareLength = reader.u8();
  const protocolLength = reader.u8();
  const operation = reader.u16();
  if (hardwareType !== 1 || protocolType !== 0x0800) {
    throw new RangeError("unsupported ARP hardware/protocol type");
  }
  if (hardwareLength !== 6 || protocolLength !== 4) {
    throw new RangeError("unsupported ARP address lengths");
  }
  const senderMac = formatMac(reader.bytes(6));
  const senderIp = formatIpv4(reader.bytes(4));
  const targetMac = formatMac(reader.bytes(6));
  const targetIp = formatIpv4(reader.bytes(4));
  return {
    hardwareType,
    protocolType,
    operation,
    operationName: operation === ARP_OP_REQUEST ? "request" : operation === ARP_OP_REPLY ? "reply" : "unknown",
    senderMac,
    senderIp,
    targetMac,
    targetIp,
  };
}

export class ArpCache {
  constructor(clock, options = {}) {
    this.clock = clock;
    this.ttlMs = options.ttlMs ?? 120000;
    this.entries = new Map();
    this.stats = { hits: 0, misses: 0, learned: 0, expired: 0 };
  }

  learn(ip, mac, state = "reachable") {
    const key = formatIpv4(ip);
    const isNew = !this.entries.has(key);
    this.entries.set(key, {
      ip: key,
      mac: formatMac(mac),
      state,
      learnedAt: this.clock ? this.clock.now() : 0,
      expiresAt: (this.clock ? this.clock.now() : 0) + this.ttlMs,
    });
    if (isNew) {
      this.stats.learned += 1;
    }
    return this.entries.get(key);
  }

  lookup(ip) {
    const key = formatIpv4(ip);
    const entry = this.entries.get(key);
    if (!entry) {
      this.stats.misses += 1;
      return null;
    }
    if (this.clock && this.clock.now() > entry.expiresAt) {
      this.entries.delete(key);
      this.stats.expired += 1;
      this.stats.misses += 1;
      return null;
    }
    this.stats.hits += 1;
    return entry.mac;
  }

  peek(ip) {
    const entry = this.entries.get(formatIpv4(ip));
    return entry ? { ...entry } : null;
  }

  forget(ip) {
    return this.entries.delete(formatIpv4(ip));
  }

  flush() {
    const size = this.entries.size;
    this.entries.clear();
    return size;
  }

  expire() {
    if (!this.clock) return 0;
    const now = this.clock.now();
    let removed = 0;
    for (const [ip, entry] of [...this.entries.entries()]) {
      if (now > entry.expiresAt) {
        this.entries.delete(ip);
        removed += 1;
        this.stats.expired += 1;
      }
    }
    return removed;
  }

  list() {
    this.expire();
    return [...this.entries.values()].map((entry) => ({ ...entry }));
  }
}

export function decrementTtl(packet) {
  const decoded = decodeIpv4Packet(packet);
  if (decoded.ttl <= 1) {
    return null;
  }
  return encodeIpv4Packet({
    srcIp: decoded.srcIp,
    dstIp: decoded.dstIp,
    protocol: decoded.protocol,
    ttl: decoded.ttl - 1,
    identification: decoded.identification,
    dscpEcn: decoded.dscpEcn,
    options: decoded.options,
    flags: decoded.flags,
    fragmentOffset: decoded.fragmentOffset,
    payload: decoded.payload,
  });
}

export function sameSubnet(a, b, prefixLength) {
  return networkAddress(a, prefixLength) === networkAddress(b, prefixLength);
}

export function subnetInfo(ip, prefixLength) {
  const mask = prefixMask(prefixLength);
  const network = networkAddress(ip, prefixLength);
  const broadcast = broadcastAddress(ip, prefixLength);
  const total = prefixLength === 32 ? 1 : 2 ** (32 - prefixLength);
  return {
    ip: formatIpv4(ip),
    prefixLength,
    netmask: formatIpv4(mask),
    network,
    broadcast,
    totalAddresses: total,
    usableHosts: prefixLength >= 31 ? total : total - 2,
    firstHost: prefixLength >= 31 ? network : formatIpv4(ipv4ToInt(network) + 1),
    lastHost: prefixLength >= 31 ? broadcast : formatIpv4(ipv4ToInt(broadcast) - 1),
    isNetworkAddress: ipv4Equals(ip, network),
    isBroadcastAddress: ipv4Equals(ip, broadcast),
  };
}

export class IpIdGenerator {
  constructor(start = 1) {
    this.next = start & 0xffff;
  }

  allocate() {
    const id = this.next;
    this.next = (this.next + 1) & 0xffff;
    return id;
  }
}
