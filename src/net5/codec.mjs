import {
  parseIPv4, formatIPv4, parsePrefix, ipToBytes, bytesToIp,
} from './ip.mjs';
import {
  ATTR, ORIGIN_NAMES, SEGMENT_NAMES, SEGMENT_TYPES, normalizeAsPath, makeSegment,
  normalizeCommunities, communityToInt, parseCommunity, normalizeRoute, validateAsn,
  originCode, parseLargeCommunity,
} from './attributes.mjs';

export const MSG = Object.freeze({
  OPEN: 1, UPDATE: 2, NOTIFICATION: 3, KEEPALIVE: 4, ROUTE_REFRESH: 5,
});
export const MSG_NAMES = Object.freeze({
  1: 'open', 2: 'update', 3: 'notification', 4: 'keepalive', 5: 'route-refresh',
});
export const CAP = Object.freeze({
  MP: 1, ROUTE_REFRESH: 2, GRACEFUL_RESTART: 64, FOUR_OCTET_AS: 65,
  ADD_PATH: 69, ENHANCED_ROUTE_REFRESH: 70,
});
export const AFI = Object.freeze({ IPV4: 1, IPV6: 2 });
export const SAFI = Object.freeze({ UNICAST: 1, MULTICAST: 2, MPLS_LABEL: 4 });
export const NOTIFICATION_CODES = Object.freeze({
  1: 'message-header-error',
  2: 'open-message-error',
  3: 'update-message-error',
  4: 'hold-timer-expired',
  5: 'fsm-error',
  6: 'cease',
});
export const NOTIFICATION_SUBCODES = Object.freeze({
  '1:1': 'connection-not-synchronized',
  '1:2': 'bad-message-length',
  '1:3': 'bad-message-type',
  '2:1': 'unsupported-version-number',
  '2:2': 'bad-peer-as',
  '2:3': 'bad-bgp-identifier',
  '2:4': 'unsupported-optional-parameter',
  '2:5': 'authentication-failure',
  '2:6': 'unacceptable-hold-time',
  '2:7': 'unsupported-capability',
  '3:1': 'malformed-attribute-list',
  '3:2': 'unrecognized-well-known-attribute',
  '3:3': 'missing-well-known-attribute',
  '3:4': 'attribute-flags-error',
  '3:5': 'attribute-length-error',
  '3:6': 'invalid-origin-attribute',
  '3:7': 'deprecated',
  '3:8': 'invalid-next-hop-attribute',
  '3:9': 'optional-attribute-error',
  '3:10': 'invalid-network-field',
  '3:11': 'malformed-as-path',
  '6:1': 'maximum-number-of-prefixes-reached',
  '6:2': 'administrative-shutdown',
  '6:3': 'peer-deconfigured',
  '6:4': 'administrative-reset',
  '6:5': 'connection-rejected',
  '6:6': 'other-configuration-change',
  '6:7': 'connection-collision-resolution',
  '6:8': 'out-of-resources',
});
export class CodecError extends Error {
  constructor(message, code = 3, subcode = 1) {
    super(message);
    this.name = 'CodecError';
    this.code = code;
    this.subcode = subcode;
  }
}
function fail(message, code = 3, subcode = 1) {
  throw new CodecError(message, code, subcode);
}
export class ByteWriter {
  constructor() {
    this.bytes = [];
  }
  u8(value) {
    if (!Number.isInteger(value) || value < 0 || value > 255) {
      fail(`u8 out of range: ${value}`);
    }
    this.bytes.push(value);
    return this;
  }
  u16(value) {
    if (!Number.isInteger(value) || value < 0 || value > 65535) {
      fail(`u16 out of range: ${value}`);
    }
    this.bytes.push(Math.floor(value / 256), value % 256);
    return this;
  }
  u32(value) {
    if (!Number.isInteger(value) || value < 0 || value > 4294967295) {
      fail(`u32 out of range: ${value}`);
    }
    this.bytes.push(
      Math.floor(value / 16777216) % 256,
      Math.floor(value / 65536) % 256,
      Math.floor(value / 256) % 256,
      value % 256,
    );
    return this;
  }
  raw(bytes) {
    for (const byte of bytes) {
      this.u8(byte);
    }
    return this;
  }
  ipv4(address) {
    return this.raw(parseIPv4(address));
  }
  get length() {
    return this.bytes.length;
  }
  toBuffer() {
    return Buffer.from(this.bytes);
  }
  toArray() {
    return this.bytes.slice();
  }
}
export class ByteReader {
  constructor(bytes, offset = 0, end = null) {
    this.bytes = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
    this.offset = offset;
    this.end = end === null ? this.bytes.length : end;
  }
  remaining() {
    return this.end - this.offset;
  }
  need(count, what = 'field') {
    if (this.remaining() < count) {
      fail(`truncated ${what}: need ${count}, have ${this.remaining()}`);
    }
  }
  u8() {
    this.need(1, 'u8');
    return this.bytes[this.offset++];
  }
  u16() {
    this.need(2, 'u16');
    const value = this.bytes[this.offset] * 256 + this.bytes[this.offset + 1];
    this.offset += 2;
    return value;
  }
  u32() {
    this.need(4, 'u32');
    let value = 0;
    for (let i = 0; i < 4; i++) {
      value = value * 256 + this.bytes[this.offset++];
    }
    return value >>> 0;
  }
  raw(count) {
    this.need(count, 'bytes');
    const slice = this.bytes.subarray(this.offset, this.offset + count);
    this.offset += count;
    return Buffer.from(slice);
  }
  ipv4() {
    return formatIPv4(Array.from(this.raw(4)));
  }
  subReader(count) {
    this.need(count, 'subfield');
    const reader = new ByteReader(this.bytes, this.offset, this.offset + count);
    this.offset += count;
    return reader;
  }
}
export function encodeHeader(type, bodyLength) {
  if (!(type in MSG_NAMES)) {
    fail(`unknown BGP message type: ${type}`, 1, 3);
  }
  const total = 19 + bodyLength;
  if (total < 19 || total > 4096) {
    fail(`BGP message length out of range: ${total}`, 1, 2);
  }
  const writer = new ByteWriter();
  for (let i = 0; i < 16; i++) {
    writer.u8(0xff);
  }
  writer.u16(total);
  writer.u8(type);
  return writer.toBuffer();
}
export function wrapMessage(type, body) {
  const bodyBuffer = Buffer.isBuffer(body) ? body : Buffer.from(body);
  return Buffer.concat([encodeHeader(type, bodyBuffer.length), bodyBuffer]);
}
export function decodeHeader(bytes, offset = 0) {
  const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  if (buffer.length - offset < 19) {
    fail('truncated BGP header', 1, 2);
  }
  for (let i = 0; i < 16; i++) {
    if (buffer[offset + i] !== 0xff) {
      fail('bad BGP marker', 1, 1);
    }
  }
  const length = buffer[offset + 16] * 256 + buffer[offset + 17];
  const type = buffer[offset + 18];
  if (length < 19 || length > 4096) {
    fail(`bad BGP message length: ${length}`, 1, 2);
  }
  if (!(type in MSG_NAMES)) {
    fail(`bad BGP message type: ${type}`, 1, 3);
  }
  if (type === MSG.KEEPALIVE && length !== 19) {
    fail('KEEPALIVE must be exactly 19 bytes', 1, 2);
  }
  if (buffer.length - offset < length) {
    fail('truncated BGP message', 1, 2);
  }
  return { length, type, typeName: MSG_NAMES[type] };
}
export function encodePrefix(prefix) {
  const parsed = parsePrefix(prefix);
  const byteCount = Math.ceil(parsed.length / 8);
  const writer = new ByteWriter();
  writer.u8(parsed.length);
  writer.raw(parsed.bytes.slice(0, byteCount));
  return writer.toBuffer();
}
export function decodePrefix(reader, version = 4) {
  const length = reader.u8();
  const max = version === 4 ? 32 : 128;
  if (length > max) {
    fail(`prefix length ${length} exceeds ${max}`, 3, 10);
  }
  const byteCount = Math.ceil(length / 8);
  const raw = Array.from(reader.raw(byteCount));
  const full = raw.slice();
  while (full.length < (version === 4 ? 4 : 16)) {
    full.push(0);
  }
  if (byteCount > 0 && length % 8 !== 0) {
    const keep = (0xff << (8 - (length % 8))) & 0xff;
    full[byteCount - 1] = full[byteCount - 1] & keep;
  }
  return `${bytesToIp(full, version)}/${length}`;
}
export function encodePrefixList(prefixes) {
  const writer = new ByteWriter();
  for (const prefix of prefixes) {
    writer.raw(encodePrefix(prefix));
  }
  return writer.toBuffer();
}
export function decodePrefixList(reader, version = 4) {
  const prefixes = [];
  while (reader.remaining() > 0) {
    prefixes.push(decodePrefix(reader, version));
  }
  return prefixes;
}
export function encodeCapability(capability) {
  const writer = new ByteWriter();
  const code = capability.code;
  let value = capability.value;
  if (code === CAP.MP) {
    const inner = new ByteWriter();
    inner.u16(capability.afi ?? AFI.IPV4);
    inner.u8(0);
    inner.u8(capability.safi ?? SAFI.UNICAST);
    value = inner.toBuffer();
  } else if (code === CAP.FOUR_OCTET_AS) {
    const inner = new ByteWriter();
    inner.u32(validateAsn(capability.asn));
    value = inner.toBuffer();
  } else if (code === CAP.ROUTE_REFRESH || code === CAP.ENHANCED_ROUTE_REFRESH) {
    value = Buffer.alloc(0);
  } else if (value === undefined) {
    value = Buffer.alloc(0);
  }
  const valueBuffer = Buffer.isBuffer(value) ? value : Buffer.from(value);
  writer.u8(code);
  writer.u8(valueBuffer.length);
  writer.raw(valueBuffer);
  return writer.toBuffer();
}
export function decodeCapability(reader) {
  const code = reader.u8();
  const length = reader.u8();
  const value = reader.raw(length);
  const capability = { code, value: Array.from(value) };
  if (code === CAP.MP && length === 4) {
    capability.afi = value[0] * 256 + value[1];
    capability.safi = value[3];
  }
  if (code === CAP.FOUR_OCTET_AS && length === 4) {
    capability.asn = value.readUInt32BE(0);
  }
  if (code === CAP.GRACEFUL_RESTART && length >= 2) {
    capability.restartTime = ((value[0] & 0x0f) << 8) | value[1];
    capability.restartState = (value[0] & 0x80) !== 0;
  }
  return capability;
}
export function defaultCapabilities(options = {}) {
  const capabilities = [
    { code: CAP.MP, afi: AFI.IPV4, safi: SAFI.UNICAST },
    { code: CAP.MP, afi: AFI.IPV6, safi: SAFI.UNICAST },
    { code: CAP.ROUTE_REFRESH },
    { code: CAP.ENHANCED_ROUTE_REFRESH },
  ];
  if (options.asn !== undefined) {
    capabilities.push({ code: CAP.FOUR_OCTET_AS, asn: options.asn });
  }
  if (options.gracefulRestart) {
    const time = options.restartTime ?? 120;
    capabilities.push({
      code: CAP.GRACEFUL_RESTART,
      value: Buffer.from([Math.floor(time / 256) & 0x0f, time % 256, 0, 1, 1, 0x80]),
    });
  }
  return capabilities;
}
export function encodeOpen(message) {
  const asn = validateAsn(message.asn);
  const holdTime = message.holdTime ?? 180;
  if (!Number.isInteger(holdTime) || holdTime < 0 || holdTime > 65535) {
    fail(`hold time out of range: ${holdTime}`, 2, 6);
  }
  if (holdTime !== 0 && holdTime < 3) {
    fail('hold time must be 0 or at least 3 seconds', 2, 6);
  }
  const capabilities = message.capabilities ?? defaultCapabilities({ asn });
  const hasFourOctet = capabilities.some((cap) => cap.code === CAP.FOUR_OCTET_AS);
  const capsWithAs = hasFourOctet
    ? capabilities
    : [...capabilities, { code: CAP.FOUR_OCTET_AS, asn }];
  const paramWriter = new ByteWriter();
  for (const capability of capsWithAs) {
    const encoded = encodeCapability(capability);
    paramWriter.u8(2);
    paramWriter.u8(encoded.length);
    paramWriter.raw(encoded);
  }
  const params = paramWriter.toBuffer();
  const writer = new ByteWriter();
  writer.u8(4);
  writer.u16(asn > 65535 ? 23456 : asn);
  writer.u16(holdTime);
  writer.ipv4(message.routerId);
  writer.u8(params.length);
  writer.raw(params);
  return wrapMessage(MSG.OPEN, writer.toBuffer());
}
export function decodeOpen(body) {
  const reader = new ByteReader(body);
  const version = reader.u8();
  if (version !== 4) {
    fail(`unsupported BGP version: ${version}`, 2, 1);
  }
  const myAs = reader.u16();
  const holdTime = reader.u16();
  const routerId = reader.ipv4();
  const paramLength = reader.u8();
  const params = reader.subReader(paramLength);
  const capabilities = [];
  while (params.remaining() > 0) {
    const paramType = params.u8();
    const paramLen = params.u8();
    const value = params.subReader(paramLen);
    if (paramType === 2) {
      while (value.remaining() > 0) {
        capabilities.push(decodeCapability(value));
      }
    }
  }
  const fourOctet = capabilities.find((cap) => cap.code === CAP.FOUR_OCTET_AS);
  const asn = fourOctet && fourOctet.asn !== undefined ? fourOctet.asn : myAs;
  return { type: 'open', version, asn, myAs, holdTime, routerId, capabilities };
}
export function encodeKeepalive() {
  return wrapMessage(MSG.KEEPALIVE, Buffer.alloc(0));
}
export function encodeNotification(message) {
  const code = message.code;
  const subcode = message.subcode ?? 0;
  if (!Number.isInteger(code) || code < 1 || code > 6) {
    fail(`notification code out of range: ${code}`);
  }
  const writer = new ByteWriter();
  writer.u8(code);
  writer.u8(subcode);
  if (message.data) {
    writer.raw(Buffer.isBuffer(message.data) ? message.data : Buffer.from(message.data));
  } else if (message.reason) {
    writer.raw(Buffer.from(String(message.reason), 'utf8'));
  }
  return wrapMessage(MSG.NOTIFICATION, writer.toBuffer());
}
export function decodeNotification(body) {
  const reader = new ByteReader(body);
  const code = reader.u8();
  const subcode = reader.u8();
  const data = reader.raw(reader.remaining());
  return {
    type: 'notification',
    code,
    subcode,
    codeName: NOTIFICATION_CODES[code] || `code-${code}`,
    subcodeName: NOTIFICATION_SUBCODES[`${code}:${subcode}`] || `subcode-${subcode}`,
    data: Array.from(data),
    reason: data.toString('utf8'),
  };
}
export function encodeRouteRefresh(message = {}) {
  const writer = new ByteWriter();
  writer.u16(message.afi ?? AFI.IPV4);
  writer.u8(message.subtype ?? 0);
  writer.u8(message.safi ?? SAFI.UNICAST);
  return wrapMessage(MSG.ROUTE_REFRESH, writer.toBuffer());
}
export function decodeRouteRefresh(body) {
  const reader = new ByteReader(body);
  const afi = reader.u16();
  const subtype = reader.u8();
  const safi = reader.u8();
  return { type: 'route-refresh', afi, subtype, safi };
}
function attributeFlags(code, extended) {
  let flags = 0;
  const optional = [ATTR.MED, ATTR.LOCAL_PREF, ATTR.ATOMIC_AGGREGATE, ATTR.AGGREGATOR,
    ATTR.COMMUNITY, ATTR.ORIGINATOR_ID, ATTR.CLUSTER_LIST, ATTR.MP_REACH,
    ATTR.MP_UNREACH, ATTR.EXTENDED_COMMUNITY, ATTR.LARGE_COMMUNITY];
  const transitive = [ATTR.ORIGIN, ATTR.AS_PATH, ATTR.NEXT_HOP, ATTR.ATOMIC_AGGREGATE,
    ATTR.AGGREGATOR, ATTR.COMMUNITY, ATTR.EXTENDED_COMMUNITY, ATTR.LARGE_COMMUNITY];
  if (optional.includes(code)) {
    flags |= 0x80;
  }
  if (transitive.includes(code)) {
    flags |= 0x40;
  }
  if (extended) {
    flags |= 0x10;
  }
  return flags;
}
export function encodeAttribute(code, value) {
  const buffer = Buffer.isBuffer(value) ? value : Buffer.from(value);
  const extended = buffer.length > 255;
  const writer = new ByteWriter();
  writer.u8(attributeFlags(code, extended));
  writer.u8(code);
  if (extended) {
    writer.u16(buffer.length);
  } else {
    writer.u8(buffer.length);
  }
  writer.raw(buffer);
  return writer.toBuffer();
}
export function encodeAsPathValue(path, fourOctet = true) {
  const writer = new ByteWriter();
  for (const segment of normalizeAsPath(path)) {
    const chunks = [];
    for (let i = 0; i < segment.asns.length; i += 255) {
      chunks.push(segment.asns.slice(i, i + 255));
    }
    if (chunks.length === 0) {
      chunks.push([]);
    }
    for (const chunk of chunks) {
      writer.u8(SEGMENT_TYPES[segment.type]);
      writer.u8(chunk.length);
      for (const asn of chunk) {
        if (fourOctet) {
          writer.u32(asn);
        } else {
          writer.u16(asn > 65535 ? 23456 : asn);
        }
      }
    }
  }
  return writer.toBuffer();
}
export function decodeAsPathValue(reader, fourOctet = true) {
  const segments = [];
  while (reader.remaining() > 0) {
    const typeCode = reader.u8();
    const type = SEGMENT_NAMES[typeCode];
    if (!type) {
      fail(`malformed AS_PATH segment type: ${typeCode}`, 3, 11);
    }
    const count = reader.u8();
    const asns = [];
    for (let i = 0; i < count; i++) {
      asns.push(fourOctet ? reader.u32() : reader.u16());
    }
    segments.push(makeSegment(type, asns));
  }
  return segments;
}
export function encodeMpReach(route) {
  const writer = new ByteWriter();
  writer.u16(AFI.IPV6);
  writer.u8(SAFI.UNICAST);
  const nextHopBytes = ipToBytes(route.nextHop);
  writer.u8(nextHopBytes.length);
  writer.raw(nextHopBytes);
  writer.u8(0);
  writer.raw(encodePrefix(route.prefix));
  return writer.toBuffer();
}
export function decodeMpReach(reader) {
  const afi = reader.u16();
  const safi = reader.u8();
  const nextHopLength = reader.u8();
  const nextHopBytes = Array.from(reader.raw(nextHopLength));
  const version = afi === AFI.IPV6 ? 6 : 4;
  let nextHop = null;
  if (nextHopLength === 16 || nextHopLength === 32) {
    nextHop = bytesToIp(nextHopBytes.slice(0, 16), 6);
  } else if (nextHopLength === 4) {
    nextHop = bytesToIp(nextHopBytes, 4);
  }
  reader.u8();
  const prefixes = decodePrefixList(reader, version);
  return { afi, safi, nextHop, prefixes };
}
export function encodeMpUnreach(prefixes) {
  const writer = new ByteWriter();
  writer.u16(AFI.IPV6);
  writer.u8(SAFI.UNICAST);
  for (const prefix of prefixes) {
    writer.raw(encodePrefix(prefix));
  }
  return writer.toBuffer();
}
export function decodeMpUnreach(reader) {
  const afi = reader.u16();
  const safi = reader.u8();
  const version = afi === AFI.IPV6 ? 6 : 4;
  const prefixes = decodePrefixList(reader, version);
  return { afi, safi, prefixes };
}
export function encodeAttributes(routeInput, options = {}) {
  const route = normalizeRoute(routeInput);
  const parts = [];
  const fourOctet = options.fourOctet !== false;
  const internal = options.internal === true;
  parts.push(encodeAttribute(ATTR.ORIGIN, Buffer.from([originCode(route.origin)])));
  parts.push(encodeAttribute(ATTR.AS_PATH, encodeAsPathValue(route.asPath, fourOctet)));
  if (route.version === 4) {
    if (!route.nextHop) {
      fail('IPv4 route needs NEXT_HOP', 3, 8);
    }
    const writer = new ByteWriter();
    writer.ipv4(route.nextHop);
    parts.push(encodeAttribute(ATTR.NEXT_HOP, writer.toBuffer()));
  }
  if (route.med !== null && route.med !== undefined) {
    const writer = new ByteWriter();
    writer.u32(route.med);
    parts.push(encodeAttribute(ATTR.MED, writer.toBuffer()));
  }
  if (internal) {
    const writer = new ByteWriter();
    writer.u32(route.localPref);
    parts.push(encodeAttribute(ATTR.LOCAL_PREF, writer.toBuffer()));
  }
  if (route.atomicAggregate) {
    parts.push(encodeAttribute(ATTR.ATOMIC_AGGREGATE, Buffer.alloc(0)));
  }
  if (route.aggregator) {
    const writer = new ByteWriter();
    if (fourOctet) {
      writer.u32(route.aggregator.asn);
    } else {
      writer.u16(route.aggregator.asn > 65535 ? 23456 : route.aggregator.asn);
    }
    writer.ipv4(route.aggregator.address);
    parts.push(encodeAttribute(ATTR.AGGREGATOR, writer.toBuffer()));
  }
  if (route.communities.length > 0) {
    const writer = new ByteWriter();
    for (const community of route.communities) {
      writer.u32(communityToInt(community));
    }
    parts.push(encodeAttribute(ATTR.COMMUNITY, writer.toBuffer()));
  }
  if (route.originatorId) {
    const writer = new ByteWriter();
    writer.ipv4(route.originatorId);
    parts.push(encodeAttribute(ATTR.ORIGINATOR_ID, writer.toBuffer()));
  }
  if (route.clusterList.length > 0) {
    const writer = new ByteWriter();
    for (const id of route.clusterList) {
      writer.ipv4(id);
    }
    parts.push(encodeAttribute(ATTR.CLUSTER_LIST, writer.toBuffer()));
  }
  if (route.largeCommunities.length > 0) {
    const writer = new ByteWriter();
    for (const large of route.largeCommunities) {
      for (const part of parseLargeCommunity(large).split(':')) {
        writer.u32(Number(part));
      }
    }
    parts.push(encodeAttribute(ATTR.LARGE_COMMUNITY, writer.toBuffer()));
  }
  if (route.version === 6) {
    parts.push(encodeAttribute(ATTR.MP_REACH, encodeMpReach(route)));
  }
  for (const unknown of route.unknownAttributes) {
    parts.push(encodeAttribute(unknown.code, Buffer.from(unknown.value || [])));
  }
  return Buffer.concat(parts);
}
export function decodeAttributes(reader, options = {}) {
  const fourOctet = options.fourOctet !== false;
  const attributes = {
    origin: 'igp',
    asPath: [],
    nextHop: null,
    med: null,
    localPref: 100,
    atomicAggregate: false,
    aggregator: null,
    communities: [],
    largeCommunities: [],
    originatorId: null,
    clusterList: [],
    mpReach: null,
    mpUnreach: null,
    unknownAttributes: [],
    seen: [],
  };
  while (reader.remaining() > 0) {
    const flags = reader.u8();
    const code = reader.u8();
    const extended = (flags & 0x10) !== 0;
    const length = extended ? reader.u16() : reader.u8();
    const value = reader.subReader(length);
    attributes.seen.push(code);
    if (code === ATTR.ORIGIN) {
      const origin = value.u8();
      if (origin > 2) {
        fail(`invalid origin: ${origin}`, 3, 6);
      }
      attributes.origin = ORIGIN_NAMES[origin];
    } else if (code === ATTR.AS_PATH) {
      attributes.asPath = decodeAsPathValue(value, fourOctet);
    } else if (code === ATTR.NEXT_HOP) {
      attributes.nextHop = value.ipv4();
    } else if (code === ATTR.MED) {
      attributes.med = value.u32();
    } else if (code === ATTR.LOCAL_PREF) {
      attributes.localPref = value.u32();
    } else if (code === ATTR.ATOMIC_AGGREGATE) {
      attributes.atomicAggregate = true;
    } else if (code === ATTR.AGGREGATOR) {
      const asn = length === 8 ? value.u32() : value.u16();
      attributes.aggregator = { asn, address: value.ipv4() };
    } else if (code === ATTR.COMMUNITY) {
      if (length % 4 !== 0) {
        fail('community attribute length must be multiple of four', 3, 5);
      }
      const communities = [];
      while (value.remaining() > 0) {
        communities.push(parseCommunity(value.u32()));
      }
      attributes.communities = normalizeCommunities(communities);
    } else if (code === ATTR.ORIGINATOR_ID) {
      attributes.originatorId = value.ipv4();
    } else if (code === ATTR.CLUSTER_LIST) {
      while (value.remaining() > 0) {
        attributes.clusterList.push(value.ipv4());
      }
    } else if (code === ATTR.MP_REACH) {
      attributes.mpReach = decodeMpReach(value);
      attributes.nextHop = attributes.mpReach.nextHop;
    } else if (code === ATTR.MP_UNREACH) {
      attributes.mpUnreach = decodeMpUnreach(value);
    } else if (code === ATTR.LARGE_COMMUNITY) {
      if (length % 12 !== 0) {
        fail('large community length must be multiple of twelve', 3, 5);
      }
      while (value.remaining() > 0) {
        attributes.largeCommunities.push(`${value.u32()}:${value.u32()}:${value.u32()}`);
      }
    } else {
      const raw = value.raw(value.remaining());
      const transitive = (flags & 0x40) !== 0;
      const optional = (flags & 0x80) !== 0;
      if (!optional) {
        fail(`unrecognized well-known attribute: ${code}`, 3, 2);
      }
      attributes.unknownAttributes.push({
        code, flags, transitive, value: Array.from(raw),
      });
    }
    if (value.remaining() > 0) {
      value.raw(value.remaining());
    }
  }
  return attributes;
}
export function encodeUpdate(message = {}, options = {}) {
  const withdrawn = (message.withdrawn || []).filter(
    (prefix) => parsePrefix(prefix).version === 4,
  );
  const withdrawnV6 = (message.withdrawn || []).filter(
    (prefix) => parsePrefix(prefix).version === 6,
  );
  const announced = (message.announced || []).map((route) => normalizeRoute(route));
  const announcedV4 = announced.filter((route) => route.version === 4);
  const announcedV6 = announced.filter((route) => route.version === 6);
  const shared = announced[0] || null;
  let attributes = Buffer.alloc(0);
  if (shared) {
    attributes = encodeAttributes(shared, options);
  }
  if (withdrawnV6.length > 0 && announcedV6.length === 0) {
    const base = message.attributes || {
      prefix: withdrawnV6[0], origin: 'igp', asPath: [], nextHop: '::1',
    };
    const encoded = encodeAttributes({ ...base, version: 6 }, options);
    const unreach = encodeAttribute(ATTR.MP_UNREACH, encodeMpUnreach(withdrawnV6));
    attributes = Buffer.concat([encoded, unreach]);
  } else if (withdrawnV6.length > 0) {
    const unreach = encodeAttribute(ATTR.MP_UNREACH, encodeMpUnreach(withdrawnV6));
    attributes = Buffer.concat([attributes, unreach]);
  }
  const withdrawnBytes = encodePrefixList(withdrawn);
  const nlri = encodePrefixList(announcedV4.map((route) => route.prefix));
  const writer = new ByteWriter();
  writer.u16(withdrawnBytes.length);
  writer.raw(withdrawnBytes);
  writer.u16(attributes.length);
  writer.raw(attributes);
  writer.raw(nlri);
  return wrapMessage(MSG.UPDATE, writer.toBuffer());
}
export function decodeUpdate(body, options = {}) {
  const reader = new ByteReader(body);
  const withdrawnLength = reader.u16();
  const withdrawnReader = reader.subReader(withdrawnLength);
  const withdrawn = decodePrefixList(withdrawnReader, 4);
  const attributeLength = reader.u16();
  const attributeReader = reader.subReader(attributeLength);
  const attributes = attributeLength > 0
    ? decodeAttributes(attributeReader, options)
    : null;
  const nlri = decodePrefixList(reader, 4);
  const announced = [];
  if (attributes) {
    for (const prefix of nlri) {
      announced.push(normalizeRoute({ ...attributes, prefix }));
    }
    if (attributes.mpReach) {
      for (const prefix of attributes.mpReach.prefixes) {
        announced.push(normalizeRoute({
          ...attributes,
          prefix,
          nextHop: attributes.mpReach.nextHop,
        }));
      }
    }
    if (attributes.mpUnreach) {
      for (const prefix of attributes.mpUnreach.prefixes) {
        withdrawn.push(prefix);
      }
    }
  }
  return {
    type: 'update',
    withdrawn,
    announced,
    attributes,
    nlri,
  };
}
export function encodeMessage(message, options = {}) {
  const type = message.type;
  if (type === 'open') return encodeOpen(message);
  if (type === 'update') return encodeUpdate(message, options);
  if (type === 'keepalive') return encodeKeepalive();
  if (type === 'notification') return encodeNotification(message);
  if (type === 'route-refresh') return encodeRouteRefresh(message);
  fail(`cannot encode message type: ${type}`, 1, 3);
}
export function decodeMessage(bytes, offset = 0, options = {}) {
  const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
  const header = decodeHeader(buffer, offset);
  const body = buffer.subarray(offset + 19, offset + header.length);
  let decoded;
  if (header.type === MSG.OPEN) {
    decoded = decodeOpen(body);
  } else if (header.type === MSG.UPDATE) {
    decoded = decodeUpdate(body, options);
  } else if (header.type === MSG.NOTIFICATION) {
    decoded = decodeNotification(body);
  } else if (header.type === MSG.KEEPALIVE) {
    decoded = { type: 'keepalive' };
  } else {
    decoded = decodeRouteRefresh(body);
  }
  decoded.length = header.length;
  decoded.rawType = header.type;
  return decoded;
}
export class MessageFramer {
  constructor(options = {}) {
    this.buffer = Buffer.alloc(0);
    this.options = options;
  }
  push(chunk) {
    const incoming = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    this.buffer = Buffer.concat([this.buffer, incoming]);
    const messages = [];
    while (this.buffer.length >= 19) {
      const header = decodeHeader(
        this.buffer.length >= 19 ? Buffer.concat([this.buffer, Buffer.alloc(4096)]) : this.buffer,
      );
      if (this.buffer.length < header.length) {
        break;
      }
      messages.push(decodeMessage(this.buffer.subarray(0, header.length), 0, this.options));
      this.buffer = this.buffer.subarray(header.length);
    }
    return messages;
  }
  get buffered() {
    return this.buffer.length;
  }
  reset() {
    this.buffer = Buffer.alloc(0);
  }
}
export function notificationForError(error) {
  if (error instanceof CodecError) {
    return { type: 'notification', code: error.code, subcode: error.subcode, reason: error.message };
  }
  return { type: 'notification', code: 5, subcode: 0, reason: String(error.message || error) };
}
export function summarizeMessage(message) {
  if (message.type === 'open') {
    return `OPEN asn=${message.asn} hold=${message.holdTime} routerId=${message.routerId} caps=${message.capabilities.length}`;
  }
  if (message.type === 'update') {
    return `UPDATE announced=${message.announced.length} withdrawn=${message.withdrawn.length}`;
  }
  if (message.type === 'notification') {
    return `NOTIFICATION ${message.code}/${message.subcode} ${message.codeName}`;
  }
  if (message.type === 'route-refresh') {
    return `ROUTE-REFRESH afi=${message.afi} safi=${message.safi} subtype=${message.subtype}`;
  }
  return 'KEEPALIVE';
}
