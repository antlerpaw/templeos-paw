import { createHmac, createHash } from 'node:crypto';
import { ByteWriter, ByteReader, crc32, parseIp, formatIp, buffersEqual } from './bytes.mjs';
import { fnv1a32, clamp } from './rng.mjs';

export const STUN_MAGIC = 0x2112a442;
export const STUN_METHOD = { BINDING: 0x001, ALLOCATE: 0x003, REFRESH: 0x004, SEND: 0x006, DATA: 0x007, CREATE_PERMISSION: 0x008, CHANNEL_BIND: 0x009 };
export const STUN_CLASS = { REQUEST: 0x000, INDICATION: 0x010, SUCCESS: 0x100, ERROR: 0x110 };
export const STUN_ATTR = {
  MAPPED_ADDRESS: 0x0001,
  USERNAME: 0x0006,
  MESSAGE_INTEGRITY: 0x0008,
  ERROR_CODE: 0x0009,
  CHANNEL_NUMBER: 0x000c,
  LIFETIME: 0x000d,
  XOR_PEER_ADDRESS: 0x0012,
  DATA: 0x0013,
  REALM: 0x0014,
  NONCE: 0x0015,
  XOR_RELAYED_ADDRESS: 0x0016,
  REQUESTED_TRANSPORT: 0x0019,
  XOR_MAPPED_ADDRESS: 0x0020,
  PRIORITY: 0x0024,
  USE_CANDIDATE: 0x0025,
  SOFTWARE: 0x8022,
  ALTERNATE_SERVER: 0x8023,
  FINGERPRINT: 0x8028,
  ICE_CONTROLLED: 0x8029,
  ICE_CONTROLLING: 0x802a,
};

export function stunMessageType(method, messageClass) {
  return ((method & 0x000f) | ((method & 0x0070) << 1) | ((method & 0x0f80) << 2) | messageClass) & 0x3fff;
}

export function parseStunMessageType(type) {
  const method = (type & 0x000f) | ((type >> 1) & 0x0070) | ((type >> 2) & 0x0f80);
  const messageClass = type & 0x0110;
  return { method, messageClass };
}

export function isStunPacket(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 20) return false;
  if ((buffer[0] & 0xc0) !== 0) return false;
  if (buffer.readUInt32BE(4) !== STUN_MAGIC) return false;
  const length = buffer.readUInt16BE(2);
  return length % 4 === 0 && 20 + length <= buffer.length;
}

function encodeAddressValue(ip, port, transactionId, xor) {
  const parsed = parseIp(ip);
  const writer = new ByteWriter();
  writer.u8(0);
  writer.u8(parsed.family === 4 ? 0x01 : 0x02);
  if (xor) {
    writer.u16(port ^ (STUN_MAGIC >>> 16));
    const mask = Buffer.alloc(parsed.bytes.length);
    const magicBytes = Buffer.alloc(4);
    magicBytes.writeUInt32BE(STUN_MAGIC, 0);
    for (let i = 0; i < mask.length; i++) mask[i] = i < 4 ? magicBytes[i] : transactionId[i - 4];
    const masked = Buffer.alloc(parsed.bytes.length);
    for (let i = 0; i < parsed.bytes.length; i++) masked[i] = parsed.bytes[i] ^ mask[i];
    writer.bytes(masked);
  } else {
    writer.u16(port);
    writer.bytes(parsed.bytes);
  }
  return writer.toBuffer();
}

function decodeAddressValue(value, transactionId, xor) {
  const reader = new ByteReader(value);
  reader.u8();
  const family = reader.u8();
  let port = reader.u16();
  const addressBytes = reader.rest();
  if (xor) {
    port ^= STUN_MAGIC >>> 16;
    const magicBytes = Buffer.alloc(4);
    magicBytes.writeUInt32BE(STUN_MAGIC, 0);
    for (let i = 0; i < addressBytes.length; i++) {
      const maskByte = i < 4 ? magicBytes[i] : transactionId[i - 4];
      addressBytes[i] ^= maskByte;
    }
  }
  if (family === 0x01 && addressBytes.length !== 4) throw new RangeError('bad IPv4 STUN address');
  if (family === 0x02 && addressBytes.length !== 16) throw new RangeError('bad IPv6 STUN address');
  return { ip: formatIp(addressBytes), port, family: family === 0x01 ? 4 : 6 };
}

export function encodeStunMessage(options) {
  const method = options.method ?? STUN_METHOD.BINDING;
  const messageClass = options.messageClass ?? STUN_CLASS.REQUEST;
  const transactionId = options.transactionId;
  if (!Buffer.isBuffer(transactionId) || transactionId.length !== 12) throw new RangeError('STUN transaction id must be 12 bytes');
  const attrs = [];
  const push = (type, value) => attrs.push({ type, value: Buffer.isBuffer(value) ? value : Buffer.from(String(value), 'utf8') });
  if (options.username) push(STUN_ATTR.USERNAME, options.username);
  if (options.software) push(STUN_ATTR.SOFTWARE, options.software);
  if (options.priority !== undefined) {
    const w = new ByteWriter();
    w.u32(options.priority);
    push(STUN_ATTR.PRIORITY, w.toBuffer());
  }
  if (options.iceControlling !== undefined) {
    const w = new ByteWriter();
    w.u64(BigInt(options.iceControlling));
    push(STUN_ATTR.ICE_CONTROLLING, w.toBuffer());
  }
  if (options.iceControlled !== undefined) {
    const w = new ByteWriter();
    w.u64(BigInt(options.iceControlled));
    push(STUN_ATTR.ICE_CONTROLLED, w.toBuffer());
  }
  if (options.useCandidate) push(STUN_ATTR.USE_CANDIDATE, Buffer.alloc(0));
  if (options.xorMappedAddress) push(STUN_ATTR.XOR_MAPPED_ADDRESS, encodeAddressValue(options.xorMappedAddress.ip, options.xorMappedAddress.port, transactionId, true));
  if (options.mappedAddress) push(STUN_ATTR.MAPPED_ADDRESS, encodeAddressValue(options.mappedAddress.ip, options.mappedAddress.port, transactionId, false));
  if (options.xorPeerAddress) push(STUN_ATTR.XOR_PEER_ADDRESS, encodeAddressValue(options.xorPeerAddress.ip, options.xorPeerAddress.port, transactionId, true));
  if (options.xorRelayedAddress) push(STUN_ATTR.XOR_RELAYED_ADDRESS, encodeAddressValue(options.xorRelayedAddress.ip, options.xorRelayedAddress.port, transactionId, true));
  if (options.channelNumber !== undefined) {
    const w = new ByteWriter();
    w.u16(options.channelNumber);
    w.u16(0);
    push(STUN_ATTR.CHANNEL_NUMBER, w.toBuffer());
  }
  if (options.lifetime !== undefined) {
    const w = new ByteWriter();
    w.u32(options.lifetime);
    push(STUN_ATTR.LIFETIME, w.toBuffer());
  }
  if (options.requestedTransport !== undefined) {
    const w = new ByteWriter();
    w.u8(options.requestedTransport);
    w.zeros(3);
    push(STUN_ATTR.REQUESTED_TRANSPORT, w.toBuffer());
  }
  if (options.realm) push(STUN_ATTR.REALM, options.realm);
  if (options.nonce) push(STUN_ATTR.NONCE, options.nonce);
  if (options.errorCode) {
    const reason = Buffer.from(options.errorCode.reason || '', 'utf8');
    const w = new ByteWriter();
    w.u16(0);
    w.u8(Math.floor(options.errorCode.code / 100));
    w.u8(options.errorCode.code % 100);
    w.bytes(reason);
    push(STUN_ATTR.ERROR_CODE, w.toBuffer());
  }
  if (options.data) push(STUN_ATTR.DATA, options.data);
  for (const extra of options.extraAttributes || []) push(extra.type, extra.value);

  const bodyWriter = new ByteWriter();
  for (const attr of attrs) {
    bodyWriter.u16(attr.type);
    bodyWriter.u16(attr.value.length);
    bodyWriter.bytes(attr.value);
    bodyWriter.padTo(4);
  }
  let body = bodyWriter.toBuffer();
  const buildWithLength = (extraLength) => {
    const header = new ByteWriter();
    header.u16(stunMessageType(method, messageClass));
    header.u16(body.length + extraLength);
    header.u32(STUN_MAGIC);
    header.bytes(transactionId);
    return header.toBuffer();
  };
  if (options.integrityKey) {
    const headerForHmac = buildWithLength(24);
    const hmac = createHmac('sha1', options.integrityKey).update(Buffer.concat([headerForHmac, body])).digest();
    const attrWriter = new ByteWriter();
    attrWriter.u16(STUN_ATTR.MESSAGE_INTEGRITY);
    attrWriter.u16(20);
    attrWriter.bytes(hmac);
    body = Buffer.concat([body, attrWriter.toBuffer()]);
  }
  if (options.fingerprint !== false) {
    const headerForCrc = buildWithLength(8);
    const crc = (crc32(Buffer.concat([headerForCrc, body])) ^ 0x5354554e) >>> 0;
    const attrWriter = new ByteWriter();
    attrWriter.u16(STUN_ATTR.FINGERPRINT);
    attrWriter.u16(4);
    attrWriter.u32(crc);
    body = Buffer.concat([body, attrWriter.toBuffer()]);
  }
  return Buffer.concat([buildWithLength(0), body]);
}

export function decodeStunMessage(buffer, options = {}) {
  if (!isStunPacket(buffer)) throw new RangeError('not a STUN packet');
  const type = buffer.readUInt16BE(0);
  const length = buffer.readUInt16BE(2);
  const transactionId = Buffer.from(buffer.subarray(8, 20));
  const { method, messageClass } = parseStunMessageType(type);
  const message = {
    type,
    method,
    messageClass,
    transactionId,
    attributes: [],
    username: null,
    priority: null,
    iceControlling: null,
    iceControlled: null,
    useCandidate: false,
    xorMappedAddress: null,
    mappedAddress: null,
    xorPeerAddress: null,
    xorRelayedAddress: null,
    channelNumber: null,
    lifetime: null,
    realm: null,
    nonce: null,
    errorCode: null,
    data: null,
    software: null,
    integrityValid: null,
    fingerprintValid: null,
  };
  let offset = 20;
  const end = 20 + length;
  while (offset + 4 <= end) {
    const attrType = buffer.readUInt16BE(offset);
    const attrLength = buffer.readUInt16BE(offset + 2);
    const valueStart = offset + 4;
    if (valueStart + attrLength > end) throw new RangeError('STUN attribute overruns message');
    const value = Buffer.from(buffer.subarray(valueStart, valueStart + attrLength));
    message.attributes.push({ type: attrType, value, offset });
    if (attrType === STUN_ATTR.USERNAME) message.username = value.toString('utf8');
    else if (attrType === STUN_ATTR.SOFTWARE) message.software = value.toString('utf8');
    else if (attrType === STUN_ATTR.PRIORITY) message.priority = value.readUInt32BE(0) >>> 0;
    else if (attrType === STUN_ATTR.ICE_CONTROLLING) message.iceControlling = value.readBigUInt64BE(0);
    else if (attrType === STUN_ATTR.ICE_CONTROLLED) message.iceControlled = value.readBigUInt64BE(0);
    else if (attrType === STUN_ATTR.USE_CANDIDATE) message.useCandidate = true;
    else if (attrType === STUN_ATTR.XOR_MAPPED_ADDRESS) message.xorMappedAddress = decodeAddressValue(value, transactionId, true);
    else if (attrType === STUN_ATTR.MAPPED_ADDRESS) message.mappedAddress = decodeAddressValue(value, transactionId, false);
    else if (attrType === STUN_ATTR.XOR_PEER_ADDRESS) message.xorPeerAddress = decodeAddressValue(value, transactionId, true);
    else if (attrType === STUN_ATTR.XOR_RELAYED_ADDRESS) message.xorRelayedAddress = decodeAddressValue(value, transactionId, true);
    else if (attrType === STUN_ATTR.CHANNEL_NUMBER) message.channelNumber = value.readUInt16BE(0);
    else if (attrType === STUN_ATTR.LIFETIME) message.lifetime = value.readUInt32BE(0);
    else if (attrType === STUN_ATTR.REALM) message.realm = value.toString('utf8');
    else if (attrType === STUN_ATTR.NONCE) message.nonce = value.toString('utf8');
    else if (attrType === STUN_ATTR.DATA) message.data = value;
    else if (attrType === STUN_ATTR.ERROR_CODE) {
      message.errorCode = { code: value[2] * 100 + value[3], reason: value.subarray(4).toString('utf8') };
    } else if (attrType === STUN_ATTR.MESSAGE_INTEGRITY && options.integrityKey) {
      const header = Buffer.from(buffer.subarray(0, 20));
      header.writeUInt16BE(offset - 20 + 24, 2);
      const expected = createHmac('sha1', options.integrityKey).update(Buffer.concat([header, buffer.subarray(20, offset)])).digest();
      message.integrityValid = buffersEqual(expected, value);
    } else if (attrType === STUN_ATTR.FINGERPRINT) {
      const expected = (crc32(buffer.subarray(0, offset)) ^ 0x5354554e) >>> 0;
      message.fingerprintValid = expected === value.readUInt32BE(0);
    }
    offset = valueStart + attrLength;
    const padding = (4 - (attrLength % 4)) % 4;
    offset += padding;
  }
  return message;
}

export const CANDIDATE_TYPE_PREFERENCE = { host: 126, prflx: 110, srflx: 100, relay: 0 };

export function candidatePriority(type, localPreference = 65535, componentId = 1) {
  const typePref = CANDIDATE_TYPE_PREFERENCE[type];
  if (typePref === undefined) throw new RangeError(`unknown candidate type ${type}`);
  return ((typePref << 24) | ((localPreference & 0xffff) << 8) | (256 - componentId)) >>> 0;
}

export function pairPriority(controllingPriority, controlledPriority) {
  const min = Math.min(controllingPriority, controlledPriority);
  const max = Math.max(controllingPriority, controlledPriority);
  const tie = controllingPriority > controlledPriority ? 1 : 0;
  return BigInt(min) * 4294967296n + BigInt(max) * 2n + BigInt(tie);
}

export function foundationFor(candidate) {
  const base = `${candidate.type}|${candidate.transport}|${candidate.baseIp || candidate.ip}|${candidate.relatedAddress || ''}`;
  return (fnv1a32(base) % 0x7fffffff).toString(36);
}

export function makeCandidate(options) {
  const candidate = {
    foundation: options.foundation || null,
    componentId: options.componentId ?? 1,
    transport: (options.transport || 'udp').toLowerCase(),
    priority: options.priority ?? candidatePriority(options.type, options.localPreference ?? 65535, options.componentId ?? 1),
    ip: options.ip,
    port: options.port,
    type: options.type,
    relatedAddress: options.relatedAddress || null,
    relatedPort: options.relatedPort || null,
    tcpType: options.tcpType || null,
    generation: options.generation ?? 0,
    networkId: options.networkId ?? 1,
    ufrag: options.ufrag || null,
    baseIp: options.baseIp || options.ip,
    basePort: options.basePort || options.port,
  };
  if (!candidate.foundation) candidate.foundation = foundationFor(candidate);
  return candidate;
}

export function formatCandidate(candidate) {
  const parts = [
    candidate.foundation,
    candidate.componentId,
    candidate.transport,
    candidate.priority,
    candidate.ip,
    candidate.port,
    'typ',
    candidate.type,
  ];
  if (candidate.relatedAddress) parts.push('raddr', candidate.relatedAddress, 'rport', candidate.relatedPort || 0);
  if (candidate.tcpType) parts.push('tcptype', candidate.tcpType);
  parts.push('generation', candidate.generation ?? 0, 'network-id', candidate.networkId ?? 1);
  if (candidate.ufrag) parts.push('ufrag', candidate.ufrag);
  return parts.join(' ');
}

export function parseCandidate(text) {
  const clean = String(text).replace(/^a=/, '').replace(/^candidate:/, '').trim();
  const parts = clean.split(/\s+/);
  if (parts.length < 8 || parts[6] !== 'typ') throw new RangeError(`bad candidate line: ${text}`);
  const candidate = {
    foundation: parts[0],
    componentId: Number(parts[1]),
    transport: parts[2].toLowerCase(),
    priority: Number(parts[3]) >>> 0,
    ip: parts[4],
    port: Number(parts[5]),
    type: parts[7],
    relatedAddress: null,
    relatedPort: null,
    tcpType: null,
    generation: 0,
    networkId: 1,
    ufrag: null,
    baseIp: parts[4],
    basePort: Number(parts[5]),
  };
  for (let i = 8; i + 1 < parts.length; i += 2) {
    const key = parts[i];
    const value = parts[i + 1];
    if (key === 'raddr') candidate.relatedAddress = value;
    else if (key === 'rport') candidate.relatedPort = Number(value);
    else if (key === 'tcptype') candidate.tcpType = value;
    else if (key === 'generation') candidate.generation = Number(value);
    else if (key === 'network-id') candidate.networkId = Number(value);
    else if (key === 'ufrag') candidate.ufrag = value;
  }
  if (!CANDIDATE_TYPE_PREFERENCE.hasOwnProperty(candidate.type)) throw new RangeError(`unknown candidate type ${candidate.type}`);
  parseIp(candidate.ip);
  if (candidate.port < 0 || candidate.port > 65535) throw new RangeError('candidate port out of range');
  return candidate;
}

export class NatSim {
  constructor(options = {}) {
    this.publicIp = options.publicIp || '203.0.113.10';
    this.mapping = new Map();
    this.nextPort = options.firstPort || 40000;
    this.type = options.type || 'endpoint-independent';
  }
  map(privateIp, privatePort, destinationKey = '') {
    const key = this.type === 'address-dependent' ? `${privateIp}:${privatePort}|${destinationKey}` : `${privateIp}:${privatePort}`;
    if (!this.mapping.has(key)) {
      this.mapping.set(key, { ip: this.publicIp, port: this.nextPort++ });
    }
    return { ...this.mapping.get(key) };
  }
  mappingCount() {
    return this.mapping.size;
  }
}

export class StunServerSim {
  constructor(options = {}) {
    this.ip = options.ip || '198.51.100.5';
    this.port = options.port || 3478;
    this.software = options.software || 'net17-stun';
    this.requests = 0;
  }
  handleBindingRequest(buffer, sourceAddress) {
    const request = decodeStunMessage(buffer);
    this.requests++;
    if (request.method !== STUN_METHOD.BINDING || request.messageClass !== STUN_CLASS.REQUEST) return null;
    return encodeStunMessage({
      method: STUN_METHOD.BINDING,
      messageClass: STUN_CLASS.SUCCESS,
      transactionId: request.transactionId,
      xorMappedAddress: sourceAddress,
      mappedAddress: sourceAddress,
      software: this.software,
    });
  }
}

export class TurnServerSim {
  constructor(options = {}) {
    this.ip = options.ip || '198.51.100.20';
    this.port = options.port || 3478;
    this.realm = options.realm || 'net17.local';
    this.users = new Map(Object.entries(options.users || { osaka: 'sata-andagi' }));
    this.allocations = new Map();
    this.nextRelayPort = options.firstRelayPort || 50000;
    this.nextChannel = 0x4000;
    this.stats = { allocations: 0, refreshes: 0, channelBinds: 0, sendIndications: 0, dataIndications: 0, errors: 0 };
  }
  longTermKey(username) {
    const password = this.users.get(username);
    if (!password) return null;
    return createHash('md5').update(`${username}:${this.realm}:${password}`).digest();
  }
  allocate(username, lifetimeSeconds = 600, nowMs = 0) {
    if (!this.users.has(username)) {
      this.stats.errors++;
      return { error: { code: 401, reason: 'Unauthorized' }, realm: this.realm, nonce: 'net17nonce' };
    }
    const relayedAddress = { ip: this.ip, port: this.nextRelayPort++ };
    const allocation = {
      username,
      relayedAddress,
      expiresAtMs: nowMs + lifetimeSeconds * 1000,
      permissions: new Set(),
      channels: new Map(),
      bytesRelayed: 0,
    };
    this.allocations.set(`${relayedAddress.ip}:${relayedAddress.port}`, allocation);
    this.stats.allocations++;
    return { allocation, relayedAddress, lifetime: lifetimeSeconds };
  }
  refresh(relayedAddress, lifetimeSeconds, nowMs) {
    const allocation = this.allocations.get(`${relayedAddress.ip}:${relayedAddress.port}`);
    if (!allocation) return { error: { code: 437, reason: 'Allocation Mismatch' } };
    if (lifetimeSeconds === 0) {
      this.allocations.delete(`${relayedAddress.ip}:${relayedAddress.port}`);
      return { deleted: true, lifetime: 0 };
    }
    allocation.expiresAtMs = nowMs + lifetimeSeconds * 1000;
    this.stats.refreshes++;
    return { lifetime: lifetimeSeconds };
  }
  createPermission(relayedAddress, peerAddress) {
    const allocation = this.allocations.get(`${relayedAddress.ip}:${relayedAddress.port}`);
    if (!allocation) return { error: { code: 437, reason: 'Allocation Mismatch' } };
    allocation.permissions.add(peerAddress.ip);
    return { ok: true };
  }
  channelBind(relayedAddress, peerAddress) {
    const allocation = this.allocations.get(`${relayedAddress.ip}:${relayedAddress.port}`);
    if (!allocation) return { error: { code: 437, reason: 'Allocation Mismatch' } };
    allocation.permissions.add(peerAddress.ip);
    const channelNumber = this.nextChannel++;
    allocation.channels.set(channelNumber, { ...peerAddress });
    this.stats.channelBinds++;
    return { channelNumber };
  }
  relayData(relayedAddress, peerAddress, data, nowMs) {
    const allocation = this.allocations.get(`${relayedAddress.ip}:${relayedAddress.port}`);
    if (!allocation) return { error: 'no allocation' };
    if (nowMs > allocation.expiresAtMs) return { error: 'allocation expired' };
    if (!allocation.permissions.has(peerAddress.ip)) return { error: 'no permission for peer' };
    allocation.bytesRelayed += data.length;
    this.stats.sendIndications++;
    return { ok: true, from: relayedAddress, to: peerAddress, data };
  }
  encodeSendIndication(transactionId, peerAddress, data) {
    return encodeStunMessage({
      method: STUN_METHOD.SEND,
      messageClass: STUN_CLASS.INDICATION,
      transactionId,
      xorPeerAddress: peerAddress,
      data,
      fingerprint: true,
    });
  }
  encodeDataIndication(transactionId, peerAddress, data) {
    this.stats.dataIndications++;
    return encodeStunMessage({
      method: STUN_METHOD.DATA,
      messageClass: STUN_CLASS.INDICATION,
      transactionId,
      xorPeerAddress: peerAddress,
      data,
      fingerprint: true,
    });
  }
  encodeChannelData(channelNumber, data) {
    const writer = new ByteWriter();
    writer.u16(channelNumber);
    writer.u16(data.length);
    writer.bytes(data);
    writer.padTo(4);
    return writer.toBuffer();
  }
  decodeChannelData(buffer) {
    if (buffer.length < 4) throw new RangeError('short ChannelData');
    const channelNumber = buffer.readUInt16BE(0);
    if (channelNumber < 0x4000 || channelNumber > 0x7fff) throw new RangeError('not ChannelData');
    const length = buffer.readUInt16BE(2);
    return { channelNumber, data: Buffer.from(buffer.subarray(4, 4 + length)) };
  }
  expireAllocations(nowMs) {
    let removed = 0;
    for (const [key, allocation] of this.allocations) {
      if (nowMs > allocation.expiresAtMs) {
        this.allocations.delete(key);
        removed++;
      }
    }
    return removed;
  }
}

export function gatherCandidates(options) {
  const candidates = [];
  const interfaces = options.interfaces || [{ ip: '192.168.1.10', name: 'wlan0' }];
  const basePort = options.basePort || 50000;
  let portOffset = 0;
  for (const iface of interfaces) {
    candidates.push(
      makeCandidate({
        type: 'host',
        ip: iface.ip,
        port: basePort + portOffset,
        localPreference: iface.localPreference ?? 65535,
        ufrag: options.ufrag,
        networkId: iface.networkId ?? 1,
      }),
    );
    if (options.nat && options.stunServers && options.stunServers.length) {
      const mapped = options.nat.map(iface.ip, basePort + portOffset, `${options.stunServers[0].ip}:${options.stunServers[0].port}`);
      candidates.push(
        makeCandidate({
          type: 'srflx',
          ip: mapped.ip,
          port: mapped.port,
          relatedAddress: iface.ip,
          relatedPort: basePort + portOffset,
          localPreference: iface.localPreference ?? 65535,
          ufrag: options.ufrag,
          baseIp: iface.ip,
          basePort: basePort + portOffset,
        }),
      );
    }
    portOffset += 2;
  }
  if (options.turnServer && options.turnUsername) {
    const result = options.turnServer.allocate(options.turnUsername, 600, options.nowMs || 0);
    if (result.relayedAddress) {
      candidates.push(
        makeCandidate({
          type: 'relay',
          ip: result.relayedAddress.ip,
          port: result.relayedAddress.port,
          relatedAddress: options.turnServer.ip,
          relatedPort: options.turnServer.port,
          ufrag: options.ufrag,
        }),
      );
    }
  }
  const policy = options.iceTransportPolicy || 'all';
  if (policy === 'relay') return candidates.filter((c) => c.type === 'relay');
  return candidates;
}

export class IceAgent {
  constructor(options) {
    this.role = options.role || 'controlled';
    this.localUfrag = options.localUfrag;
    this.localPwd = options.localPwd;
    this.remoteUfrag = options.remoteUfrag || null;
    this.remotePwd = options.remotePwd || null;
    this.tieBreaker = options.tieBreaker ?? 0n;
    this.rng = options.rng;
    this.send = options.send || (() => {});
    this.onStateChange = options.onStateChange || (() => {});
    this.localCandidates = [];
    this.remoteCandidates = [];
    this.checklist = [];
    this.state = 'new';
    this.selectedPair = null;
    this.nominatedPair = null;
    this.generation = 0;
    this.checksSent = 0;
    this.checksReceived = 0;
    this.responsesReceived = 0;
    this.roleConflicts = 0;
    this.consentExpiresAtMs = null;
    this.lastConsentMs = null;
    this.startedAtMs = null;
    this.endOfRemoteCandidates = false;
    this.pendingTransactions = new Map();
  }
  setState(state) {
    if (this.state === state) return;
    this.state = state;
    this.onStateChange(state);
  }
  setRemoteCredentials(ufrag, pwd) {
    this.remoteUfrag = ufrag;
    this.remotePwd = pwd;
  }
  addLocalCandidate(candidate) {
    const key = `${candidate.ip}:${candidate.port}/${candidate.transport}/${candidate.type}`;
    if (this.localCandidates.some((c) => `${c.ip}:${c.port}/${c.transport}/${c.type}` === key)) return false;
    this.localCandidates.push(candidate);
    this.rebuildChecklist();
    return true;
  }
  addRemoteCandidate(candidate) {
    const key = `${candidate.ip}:${candidate.port}/${candidate.transport}/${candidate.type}`;
    if (this.remoteCandidates.some((c) => `${c.ip}:${c.port}/${c.transport}/${c.type}` === key)) return false;
    this.remoteCandidates.push(candidate);
    this.rebuildChecklist();
    return true;
  }
  rebuildChecklist() {
    const existing = new Map(this.checklist.map((p) => [p.id, p]));
    const pairs = [];
    const seenFoundations = new Set();
    for (const local of this.localCandidates) {
      for (const remote of this.remoteCandidates) {
        if (local.componentId !== remote.componentId) continue;
        if (local.transport !== remote.transport) continue;
        const foundationPair = `${local.foundation}|${remote.foundation}`;
        const id = `${local.ip}:${local.port}->${remote.ip}:${remote.port}`;
        const controllingPriority = this.role === 'controlling' ? local.priority : remote.priority;
        const controlledPriority = this.role === 'controlling' ? remote.priority : local.priority;
        const previous = existing.get(id);
        const pair = previous || {
          id,
          local,
          remote,
          state: 'waiting',
          nominated: false,
          attempts: 0,
          lastCheckMs: null,
          rttMs: null,
          foundationPair,
        };
        pair.priority = pairPriority(controllingPriority, controlledPriority);
        if (seenFoundations.has(foundationPair) && pair.state === 'waiting' && this.checklist.length > 0) {
          pair.state = 'frozen';
        }
        seenFoundations.add(foundationPair);
        pairs.push(pair);
      }
    }
    pairs.sort((a, b) => (a.priority === b.priority ? 0 : a.priority > b.priority ? -1 : 1));
    this.checklist = pairs.slice(0, 100);
    return this.checklist;
  }
  start(nowMs) {
    this.startedAtMs = nowMs;
    if (this.checklist.length === 0) {
      this.setState('checking');
      return 0;
    }
    this.setState('checking');
    return this.pumpChecks(nowMs, true);
  }
  pumpChecks(nowMs, force = false) {
    if (this.state === 'connected' || this.state === 'completed' || this.state === 'closed') return 0;
    if (this.role === 'controlling' && !this.selectedPair && this.startedAtMs !== null && nowMs - this.startedAtMs > 500) {
      const bestSucceeded = this.checklist.find((p) => p.state === 'succeeded');
      if (bestSucceeded && !bestSucceeded.nominated) {
        this.sendCheck(bestSucceeded, nowMs, true);
        return 1;
      }
    }
    let sent = 0;
    for (const pair of this.checklist) {
      if (pair.state === 'succeeded' || pair.state === 'failed') continue;
      if (pair.state === 'in-progress' && !force && nowMs - (pair.lastCheckMs || 0) < 500) continue;
      if (pair.state === 'frozen' && !force) continue;
      if (pair.attempts >= 7) {
        pair.state = 'failed';
        continue;
      }
      this.sendCheck(pair, nowMs, false);
      sent++;
      if (sent >= 4) break;
    }
    this.maybeFail(nowMs);
    return sent;
  }
  sendCheck(pair, nowMs, nominate) {
    if (!this.remoteUfrag || !this.remotePwd) return null;
    const transactionId = this.rng.nextBytes(12);
    const options = {
      method: STUN_METHOD.BINDING,
      messageClass: STUN_CLASS.REQUEST,
      transactionId,
      username: `${this.remoteUfrag}:${this.localUfrag}`,
      priority: candidatePriority('prflx', 65535, pair.local.componentId),
      integrityKey: this.remotePwd,
      software: 'net17-ice',
    };
    if (this.role === 'controlling') options.iceControlling = this.tieBreaker;
    else options.iceControlled = this.tieBreaker;
    if (nominate) options.useCandidate = true;
    const packet = encodeStunMessage(options);
    pair.state = 'in-progress';
    pair.attempts++;
    pair.lastCheckMs = nowMs;
    if (nominate) pair.nominated = true;
    this.pendingTransactions.set(transactionId.toString('hex'), { pair, sentAtMs: nowMs, nominate });
    this.checksSent++;
    this.send(packet, pair);
    return packet;
  }
  handlePacket(buffer, nowMs, sourceAddress = null) {
    if (!isStunPacket(buffer)) return { handled: false };
    const peek = decodeStunMessage(buffer);
    if (peek.messageClass === STUN_CLASS.REQUEST) return this.handleBindingRequest(buffer, nowMs, sourceAddress);
    if (peek.messageClass === STUN_CLASS.SUCCESS) return this.handleBindingSuccess(buffer, nowMs);
    if (peek.messageClass === STUN_CLASS.ERROR) return this.handleBindingError(buffer, nowMs);
    return { handled: false };
  }
  handleBindingRequest(buffer, nowMs, sourceAddress) {
    const message = decodeStunMessage(buffer, { integrityKey: this.localPwd });
    this.checksReceived++;
    if (message.method !== STUN_METHOD.BINDING) return { handled: false };
    const expectedUsername = `${this.localUfrag}:${this.remoteUfrag}`;
    if (message.username !== expectedUsername) return { handled: true, error: 'bad-username' };
    if (message.integrityValid === false) return { handled: true, error: 'bad-integrity' };
    if (this.role === 'controlling' && message.iceControlling !== null) {
      this.roleConflicts++;
      if (this.tieBreaker >= message.iceControlling) {
        const error = encodeStunMessage({
          method: STUN_METHOD.BINDING,
          messageClass: STUN_CLASS.ERROR,
          transactionId: message.transactionId,
          errorCode: { code: 487, reason: 'Role Conflict' },
          integrityKey: this.localPwd,
        });
        this.send(error, null);
        return { handled: true, error: 'role-conflict', response: error };
      }
      this.role = 'controlled';
    }
    if (this.role === 'controlled' && message.iceControlled !== null) {
      this.roleConflicts++;
      if (this.tieBreaker < message.iceControlled) {
        const error = encodeStunMessage({
          method: STUN_METHOD.BINDING,
          messageClass: STUN_CLASS.ERROR,
          transactionId: message.transactionId,
          errorCode: { code: 487, reason: 'Role Conflict' },
          integrityKey: this.localPwd,
        });
        this.send(error, null);
        return { handled: true, error: 'role-conflict', response: error };
      }
      this.role = 'controlling';
    }
    if (sourceAddress && !this.remoteCandidates.some((c) => c.ip === sourceAddress.ip && c.port === sourceAddress.port)) {
      const prflx = makeCandidate({
        type: 'prflx',
        ip: sourceAddress.ip,
        port: sourceAddress.port,
        priority: message.priority || candidatePriority('prflx'),
        ufrag: this.remoteUfrag,
      });
      this.addRemoteCandidate(prflx);
    }
    const mapped = sourceAddress || { ip: '192.168.1.10', port: 50000 };
    const response = encodeStunMessage({
      method: STUN_METHOD.BINDING,
      messageClass: STUN_CLASS.SUCCESS,
      transactionId: message.transactionId,
      xorMappedAddress: mapped,
      integrityKey: this.localPwd,
      software: 'net17-ice',
    });
    this.send(response, null);
    if (message.useCandidate && this.role === 'controlled') {
      const pair = this.bestPairForRemote(mapped) || this.checklist.find((p) => p.state === 'succeeded') || this.checklist[0];
      if (pair) this.selectPair(pair, nowMs);
    } else if (this.state === 'new' || this.state === 'checking') {
      this.pumpChecks(nowMs, true);
    }
    return { handled: true, response, useCandidate: message.useCandidate };
  }
  bestPairForRemote(address) {
    return this.checklist.find((p) => p.remote.ip === address.ip && p.remote.port === address.port) || null;
  }
  handleBindingSuccess(buffer, nowMs) {
    const message = decodeStunMessage(buffer, { integrityKey: this.remotePwd });
    const key = message.transactionId.toString('hex');
    const pending = this.pendingTransactions.get(key);
    if (!pending) return { handled: true, error: 'unknown-transaction' };
    this.pendingTransactions.delete(key);
    if (message.integrityValid === false) return { handled: true, error: 'bad-integrity' };
    this.responsesReceived++;
    const pair = pending.pair;
    pair.state = 'succeeded';
    pair.rttMs = Math.max(0, nowMs - pending.sentAtMs);
    this.lastConsentMs = nowMs;
    this.consentExpiresAtMs = nowMs + 30000;
    if (pending.nominate && this.role === 'controlling') {
      this.selectPair(pair, nowMs);
    } else if (this.role === 'controlling' && !this.selectedPair) {
      const higherPairs = this.checklist.slice(0, this.checklist.indexOf(pair));
      const higherStillPending = higherPairs.some((p) => p.state !== 'failed');
      if (!higherStillPending) this.sendCheck(pair, nowMs, true);
    } else if (this.role === 'controlled' && this.selectedPair) {
      this.setState('connected');
    }
    return { handled: true, pair, nominated: pending.nominate };
  }
  handleBindingError(buffer, nowMs) {
    const message = decodeStunMessage(buffer);
    const key = message.transactionId.toString('hex');
    const pending = this.pendingTransactions.get(key);
    if (pending) this.pendingTransactions.delete(key);
    if (message.errorCode && message.errorCode.code === 487) {
      this.role = this.role === 'controlling' ? 'controlled' : 'controlling';
      this.roleConflicts++;
      for (const pair of this.checklist) {
        if (pair.state === 'in-progress') pair.state = 'waiting';
      }
      this.pumpChecks(nowMs, true);
      return { handled: true, error: 'role-conflict', newRole: this.role };
    }
    if (pending) pending.pair.state = 'failed';
    this.maybeFail(nowMs);
    return { handled: true, error: message.errorCode ? message.errorCode.code : 'unknown' };
  }
  selectPair(pair, nowMs) {
    this.selectedPair = pair;
    this.nominatedPair = pair;
    pair.nominated = true;
    pair.state = 'succeeded';
    this.lastConsentMs = nowMs;
    this.consentExpiresAtMs = nowMs + 30000;
    this.setState('connected');
  }
  complete() {
    if (this.selectedPair) this.setState('completed');
  }
  maybeFail(nowMs) {
    if (this.selectedPair) return false;
    if (this.checklist.length === 0) return false;
    const allFailed = this.checklist.every((p) => p.state === 'failed');
    const timedOut = this.startedAtMs !== null && nowMs - this.startedAtMs > 30000 && this.endOfRemoteCandidates;
    if (allFailed || timedOut) {
      this.setState('failed');
      return true;
    }
    return false;
  }
  consentFresh(nowMs) {
    return this.consentExpiresAtMs !== null && nowMs <= this.consentExpiresAtMs;
  }
  sendConsentCheck(nowMs) {
    if (!this.selectedPair) return null;
    return this.sendCheck(this.selectedPair, nowMs, false);
  }
  restart(newUfrag, newPwd, nowMs) {
    this.localUfrag = newUfrag;
    this.localPwd = newPwd;
    this.generation++;
    this.selectedPair = null;
    this.nominatedPair = null;
    this.pendingTransactions.clear();
    for (const pair of this.checklist) {
      pair.state = 'waiting';
      pair.attempts = 0;
      pair.nominated = false;
    }
    this.setState('checking');
    this.startedAtMs = nowMs;
    return this.generation;
  }
  close() {
    this.setState('closed');
    this.pendingTransactions.clear();
  }
  stats() {
    return {
      state: this.state,
      role: this.role,
      generation: this.generation,
      localCandidates: this.localCandidates.length,
      remoteCandidates: this.remoteCandidates.length,
      checklistSize: this.checklist.length,
      checksSent: this.checksSent,
      checksReceived: this.checksReceived,
      responsesReceived: this.responsesReceived,
      roleConflicts: this.roleConflicts,
      selectedPair: this.selectedPair
        ? {
            local: `${this.selectedPair.local.ip}:${this.selectedPair.local.port}`,
            localType: this.selectedPair.local.type,
            remote: `${this.selectedPair.remote.ip}:${this.selectedPair.remote.port}`,
            remoteType: this.selectedPair.remote.type,
            rttMs: this.selectedPair.rttMs,
            nominated: this.selectedPair.nominated,
          }
        : null,
    };
  }
}

export function estimatePairRtt(pair) {
  const base = { host: 2, srflx: 18, prflx: 14, relay: 45 };
  const local = base[pair.local.type] ?? 20;
  const remote = base[pair.remote.type] ?? 20;
  return clamp(local + remote, 1, 300);
}
