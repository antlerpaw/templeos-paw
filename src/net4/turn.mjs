import { assert, concatBytes, DeterministicRandom, fail, readU16be, toBytes, writeU16be } from "./util.mjs";
import { StunAttr, StunClass, StunMessage, StunMethod, decodeErrorCode, encodeErrorCode, errorReason, longTermKey } from "./stun.mjs";
export const TURN_DEFAULT_LIFETIME = 600;
export const TURN_MAX_LIFETIME = 3600;
export const CHANNEL_MIN = 0x4000;
export const CHANNEL_MAX = 0x7fff;
export function isChannelData(bytes) {
  const b = toBytes(bytes);
  if (b.length < 4) return false;
  const channel = readU16be(b, 0);
  if (channel < CHANNEL_MIN || channel > CHANNEL_MAX) return false;
  return b.length >= 4 + readU16be(b, 2);
}
export function encodeChannelData(channelNumber, data) {
  assert(channelNumber >= CHANNEL_MIN && channelNumber <= CHANNEL_MAX, "BAD_CHANNEL", "channel number out of range");
  const payload = toBytes(data);
  assert(payload.length <= 65535, "BAD_CHANNEL", "channel data too large");
  const paddedLength = payload.length + ((4 - (payload.length % 4)) % 4);
  const out = new Uint8Array(4 + paddedLength);
  writeU16be(out, 0, channelNumber);
  writeU16be(out, 2, payload.length);
  out.set(payload, 4);
  return out;
}
export function decodeChannelData(bytes) {
  const b = toBytes(bytes);
  assert(isChannelData(b), "BAD_CHANNEL", "not channel data");
  const channelNumber = readU16be(b, 0);
  const length = readU16be(b, 2);
  return { channelNumber, data: b.slice(4, 4 + length) };
}
function addAuth(msg, { username, realm, nonce }) {
  if (username) msg.addString(StunAttr.USERNAME, username);
  if (realm) msg.addString(StunAttr.REALM, realm);
  if (nonce) msg.addString(StunAttr.NONCE, nonce);
}
export function turnRequest({ method, username = null, realm = null, nonce = null, password = null, lifetime = null, peerAddress = null, peerPort = null, channelNumber = null, data = null, requestedTransport = 17, dontFragment = false, evenPort = false, reservationToken = null, transactionId = null }) {
  const cls = method === StunMethod.SEND ? StunClass.INDICATION : StunClass.REQUEST;
  const msg = new StunMessage({ method, cls, transactionId });
  if (method === StunMethod.ALLOCATE) {
    msg.add(StunAttr.REQUESTED_TRANSPORT, Uint8Array.from([requestedTransport, 0, 0, 0]));
    if (lifetime !== null) msg.addU32(StunAttr.LIFETIME, lifetime);
    if (dontFragment) msg.add(StunAttr.DONT_FRAGMENT, new Uint8Array(0));
    if (evenPort) msg.add(StunAttr.EVEN_PORT, Uint8Array.from([0x80]));
    if (reservationToken) msg.add(StunAttr.RESERVATION_TOKEN, toBytes(reservationToken));
  }
  if (method === StunMethod.REFRESH && lifetime !== null) msg.addU32(StunAttr.LIFETIME, lifetime);
  if (peerAddress && [StunMethod.CREATE_PERMISSION, StunMethod.CHANNEL_BIND, StunMethod.SEND].includes(method)) {
    msg.addAddress(StunAttr.XOR_PEER_ADDRESS, peerAddress, peerPort, true);
  }
  if (method === StunMethod.CHANNEL_BIND) {
    assert(channelNumber >= CHANNEL_MIN && channelNumber <= CHANNEL_MAX, "BAD_CHANNEL", "bad channel number");
    const value = new Uint8Array(4);
    writeU16be(value, 0, channelNumber);
    msg.add(StunAttr.CHANNEL_NUMBER, value);
  }
  if (method === StunMethod.SEND && data !== null) msg.add(StunAttr.DATA, toBytes(data));
  addAuth(msg, { username, realm, nonce });
  const key = password && username && realm ? longTermKey(username, realm, password) : null;
  return { message: msg, bytes: msg.encode({ integrityKey: cls === StunClass.INDICATION ? null : key }) };
}
export class TurnAllocation {
  constructor({ clientAddress, clientPort, relayedAddress, relayedPort, username, lifetime, now }) {
    this.clientAddress = clientAddress;
    this.clientPort = clientPort;
    this.relayedAddress = relayedAddress;
    this.relayedPort = relayedPort;
    this.username = username;
    this.lifetime = lifetime;
    this.createdAt = now;
    this.expiresAt = now + lifetime * 1000;
    this.permissions = new Map();
    this.channels = new Map();
    this.channelByPeer = new Map();
    this.bytesRelayed = 0;
    this.packetsRelayed = 0;
  }
  isExpired(now) {
    return now >= this.expiresAt;
  }
  refresh(lifetime, now) {
    this.lifetime = lifetime;
    this.expiresAt = now + lifetime * 1000;
    return this.expiresAt;
  }
  installPermission(address, now, ttlMs = 300000) {
    this.permissions.set(address, now + ttlMs);
  }
  hasPermission(address, now) {
    const expiry = this.permissions.get(address);
    return expiry !== undefined && now < expiry;
  }
  bindChannel(channelNumber, peerAddress, peerPort, now, ttlMs = 600000) {
    const existing = this.channels.get(channelNumber);
    if (existing && (existing.peerAddress !== peerAddress || existing.peerPort !== peerPort)) {
      fail("CHANNEL_CONFLICT", "channel already bound to different peer");
    }
    const peerKey = `${peerAddress}:${peerPort}`;
    const existingChannel = this.channelByPeer.get(peerKey);
    if (existingChannel !== undefined && existingChannel !== channelNumber) fail("CHANNEL_CONFLICT", "peer already bound to different channel");
    this.channels.set(channelNumber, { peerAddress, peerPort, expiresAt: now + ttlMs });
    this.channelByPeer.set(peerKey, channelNumber);
    this.installPermission(peerAddress, now);
  }
  prune(now) {
    for (const [address, expiry] of this.permissions) if (now >= expiry) this.permissions.delete(address);
    for (const [channel, binding] of this.channels) {
      if (now >= binding.expiresAt) {
        this.channels.delete(channel);
        this.channelByPeer.delete(`${binding.peerAddress}:${binding.peerPort}`);
      }
    }
  }
}
export class TurnServerSim {
  constructor({ realm = "net4.local", users = {}, relayAddress = "203.0.113.50", baseRelayPort = 50000, rng = new DeterministicRandom(31), nonceTtlMs = 3600000 } = {}) {
    this.realm = realm;
    this.users = users;
    this.relayAddress = relayAddress;
    this.nextRelayPort = baseRelayPort;
    this.rng = rng;
    this.nonceTtlMs = nonceTtlMs;
    this.allocations = new Map();
    this.nonces = new Map();
    this.peerInbox = [];
    this.stats = { allocate: 0, refresh: 0, permissions: 0, channelBinds: 0, sendIndications: 0, channelData: 0, errors: 0 };
  }
  issueNonce(now = 0) {
    const nonce = [...this.rng.bytes(16)].map((b) => b.toString(16).padStart(2, "0")).join("");
    this.nonces.set(nonce, now + this.nonceTtlMs);
    return nonce;
  }
  clientKey(address, port) {
    return `${address}:${port}`;
  }
  errorBytes(request, code, { nonce = null, now = 0 } = {}) {
    this.stats.errors++;
    const msg = request.errorResponse(code, errorReason(code));
    if (code === 401 || code === 438) {
      msg.addString(StunAttr.REALM, this.realm);
      msg.addString(StunAttr.NONCE, nonce || this.issueNonce(now));
    }
    return msg.encode({});
  }
  authenticate(request, now) {
    const username = request.getString(StunAttr.USERNAME);
    const realm = request.getString(StunAttr.REALM);
    const nonce = request.getString(StunAttr.NONCE);
    if (!username || !realm || !nonce || !request.get(StunAttr.MESSAGE_INTEGRITY)) return { ok: false, code: 401 };
    if (realm !== this.realm) return { ok: false, code: 401 };
    const nonceExpiry = this.nonces.get(nonce);
    if (nonceExpiry === undefined || now >= nonceExpiry) return { ok: false, code: 438 };
    const password = this.users[username];
    if (password === undefined) return { ok: false, code: 401 };
    const key = longTermKey(username, realm, password);
    if (!request.verifyIntegrity(key)) return { ok: false, code: 401 };
    return { ok: true, username, key };
  }
  handle(bytes, clientAddress, clientPort, now = 0) {
    const raw = toBytes(bytes);
    if (isChannelData(raw)) return this.handleChannelData(raw, clientAddress, clientPort, now);
    const request = StunMessage.decode(raw);
    if (request.method === StunMethod.SEND && request.cls === StunClass.INDICATION) {
      return this.handleSendIndication(request, clientAddress, clientPort, now);
    }
    const auth = this.authenticate(request, now);
    if (!auth.ok) return this.errorBytes(request, auth.code, { now });
    const key = this.clientKey(clientAddress, clientPort);
    const existing = this.allocations.get(key);
    if (existing && existing.isExpired(now)) this.allocations.delete(key);
    const allocation = this.allocations.get(key);
    switch (request.method) {
      case StunMethod.ALLOCATE: return this.handleAllocate(request, auth, clientAddress, clientPort, now);
      case StunMethod.REFRESH: {
        if (!allocation) return this.errorBytes(request, 437, { now });
        const requested = request.getU32(StunAttr.LIFETIME) ?? TURN_DEFAULT_LIFETIME;
        this.stats.refresh++;
        if (requested === 0) {
          this.allocations.delete(key);
          const msg = request.successResponse();
          msg.addU32(StunAttr.LIFETIME, 0);
          return msg.encode({ integrityKey: auth.key });
        }
        const lifetime = Math.min(requested, TURN_MAX_LIFETIME);
        allocation.refresh(lifetime, now);
        const msg = request.successResponse();
        msg.addU32(StunAttr.LIFETIME, lifetime);
        return msg.encode({ integrityKey: auth.key });
      }
      case StunMethod.CREATE_PERMISSION: {
        if (!allocation) return this.errorBytes(request, 437, { now });
        const peers = request.getAll(StunAttr.XOR_PEER_ADDRESS);
        if (!peers.length) return this.errorBytes(request, 400, { now });
        for (const attr of peers) {
          const peer = request.getAddress(StunAttr.XOR_PEER_ADDRESS, true);
          void attr;
          allocation.installPermission(peer.address, now);
        }
        this.stats.permissions++;
        return request.successResponse().encode({ integrityKey: auth.key });
      }
      case StunMethod.CHANNEL_BIND: {
        if (!allocation) return this.errorBytes(request, 437, { now });
        const channelAttr = request.get(StunAttr.CHANNEL_NUMBER);
        const peer = request.getAddress(StunAttr.XOR_PEER_ADDRESS, true);
        if (!channelAttr || !peer) return this.errorBytes(request, 400, { now });
        const channelNumber = readU16be(channelAttr.value, 0);
        try {
          allocation.bindChannel(channelNumber, peer.address, peer.port, now);
        } catch {
          return this.errorBytes(request, 400, { now });
        }
        this.stats.channelBinds++;
        return request.successResponse().encode({ integrityKey: auth.key });
      }
      default:
        return this.errorBytes(request, 400, { now });
    }
  }
  handleAllocate(request, auth, clientAddress, clientPort, now) {
    const key = this.clientKey(clientAddress, clientPort);
    const transport = request.get(StunAttr.REQUESTED_TRANSPORT);
    if (!transport || transport.value[0] !== 17) return this.errorBytes(request, 400, { now });
    if (this.allocations.has(key)) return this.errorBytes(request, 437, { now });
    const requested = request.getU32(StunAttr.LIFETIME) ?? TURN_DEFAULT_LIFETIME;
    const lifetime = Math.min(Math.max(requested, 60), TURN_MAX_LIFETIME);
    const relayedPort = this.nextRelayPort++;
    const allocation = new TurnAllocation({
      clientAddress, clientPort, relayedAddress: this.relayAddress, relayedPort,
      username: auth.username, lifetime, now,
    });
    this.allocations.set(key, allocation);
    this.stats.allocate++;
    const msg = request.successResponse();
    msg.addAddress(StunAttr.XOR_RELAYED_ADDRESS, this.relayAddress, relayedPort, true);
    msg.addAddress(StunAttr.XOR_MAPPED_ADDRESS, clientAddress, clientPort, true);
    msg.addU32(StunAttr.LIFETIME, lifetime);
    if (request.get(StunAttr.EVEN_PORT) || request.get(StunAttr.RESERVATION_TOKEN)) {
      msg.add(StunAttr.RESERVATION_TOKEN, this.rng.bytes(8));
    }
    return msg.encode({ integrityKey: auth.key });
  }
  handleSendIndication(request, clientAddress, clientPort, now) {
    const allocation = this.allocations.get(this.clientKey(clientAddress, clientPort));
    if (!allocation || allocation.isExpired(now)) return null;
    const peer = request.getAddress(StunAttr.XOR_PEER_ADDRESS, true);
    const dataAttr = request.get(StunAttr.DATA);
    if (!peer || !dataAttr) return null;
    if (!allocation.hasPermission(peer.address, now)) return null;
    allocation.bytesRelayed += dataAttr.value.length;
    allocation.packetsRelayed++;
    this.stats.sendIndications++;
    this.peerInbox.push({ peerAddress: peer.address, peerPort: peer.port, data: dataAttr.value, fromRelay: `${allocation.relayedAddress}:${allocation.relayedPort}` });
    return null;
  }
  handleChannelData(raw, clientAddress, clientPort, now) {
    const allocation = this.allocations.get(this.clientKey(clientAddress, clientPort));
    if (!allocation || allocation.isExpired(now)) return null;
    const { channelNumber, data } = decodeChannelData(raw);
    const binding = allocation.channels.get(channelNumber);
    if (!binding || now >= binding.expiresAt) return null;
    allocation.bytesRelayed += data.length;
    allocation.packetsRelayed++;
    this.stats.channelData++;
    this.peerInbox.push({ peerAddress: binding.peerAddress, peerPort: binding.peerPort, data, channelNumber, fromRelay: `${allocation.relayedAddress}:${allocation.relayedPort}` });
    return null;
  }
  dataIndicationFor(clientAddress, clientPort, peerAddress, peerPort, data) {
    const allocation = this.allocations.get(this.clientKey(clientAddress, clientPort));
    assert(allocation, "TURN_NO_ALLOCATION", "no allocation for client");
    const channel = allocation.channelByPeer.get(`${peerAddress}:${peerPort}`);
    if (channel !== undefined) return encodeChannelData(channel, data);
    const msg = new StunMessage({ method: StunMethod.DATA, cls: StunClass.INDICATION });
    msg.addAddress(StunAttr.XOR_PEER_ADDRESS, peerAddress, peerPort, true);
    msg.add(StunAttr.DATA, toBytes(data));
    return msg.encode({});
  }
  prune(now) {
    for (const [key, allocation] of this.allocations) {
      allocation.prune(now);
      if (allocation.isExpired(now)) this.allocations.delete(key);
    }
  }
}
export class TurnClientSim {
  constructor({ server, username, password, clientAddress = "192.168.1.20", clientPort = 54321, rng = new DeterministicRandom(41) }) {
    this.server = server;
    this.username = username;
    this.password = password;
    this.clientAddress = clientAddress;
    this.clientPort = clientPort;
    this.rng = rng;
    this.realm = null;
    this.nonce = null;
    this.relayed = null;
    this.mapped = null;
    this.lifetime = null;
    this.expiresAt = null;
    this.channels = new Map();
    this.nextChannel = CHANNEL_MIN;
  }
  transact(buildRequest, now = 0) {
    let { bytes } = buildRequest({ realm: this.realm, nonce: this.nonce });
    let responseBytes = this.server.handle(bytes, this.clientAddress, this.clientPort, now);
    if (!responseBytes) return null;
    let response = StunMessage.decode(responseBytes);
    if (response.cls === StunClass.ERROR) {
      const err = decodeErrorCode(response.get(StunAttr.ERROR_CODE).value);
      if (err.code === 401 || err.code === 438) {
        this.realm = response.getString(StunAttr.REALM);
        this.nonce = response.getString(StunAttr.NONCE);
        ({ bytes } = buildRequest({ realm: this.realm, nonce: this.nonce }));
        responseBytes = this.server.handle(bytes, this.clientAddress, this.clientPort, now);
        assert(responseBytes, "TURN_NO_RESPONSE", "turn server did not respond after auth");
        response = StunMessage.decode(responseBytes);
        if (response.cls === StunClass.ERROR) {
          const second = decodeErrorCode(response.get(StunAttr.ERROR_CODE).value);
          fail("TURN_ERROR", `turn error ${second.code} ${second.reason}`, second);
        }
        return response;
      }
      fail("TURN_ERROR", `turn error ${err.code} ${err.reason}`, err);
    }
    return response;
  }
  allocate({ lifetime = TURN_DEFAULT_LIFETIME, now = 0 } = {}) {
    const response = this.transact(({ realm, nonce }) => turnRequest({
      method: StunMethod.ALLOCATE, username: this.username, password: this.password,
      realm, nonce, lifetime, transactionId: this.rng.bytes(12),
    }), now);
    this.relayed = response.getAddress(StunAttr.XOR_RELAYED_ADDRESS, true);
    this.mapped = response.getAddress(StunAttr.XOR_MAPPED_ADDRESS, true);
    this.lifetime = response.getU32(StunAttr.LIFETIME);
    this.expiresAt = now + this.lifetime * 1000;
    assert(this.relayed, "TURN_ERROR", "allocate missing relayed address");
    return { relayed: this.relayed, mapped: this.mapped, lifetime: this.lifetime };
  }
  refresh({ lifetime = TURN_DEFAULT_LIFETIME, now = 0 } = {}) {
    const response = this.transact(({ realm, nonce }) => turnRequest({
      method: StunMethod.REFRESH, username: this.username, password: this.password,
      realm, nonce, lifetime, transactionId: this.rng.bytes(12),
    }), now);
    this.lifetime = response.getU32(StunAttr.LIFETIME);
    this.expiresAt = lifetime === 0 ? now : now + this.lifetime * 1000;
    return this.lifetime;
  }
  createPermission(peerAddress, peerPort, now = 0) {
    this.transact(({ realm, nonce }) => turnRequest({
      method: StunMethod.CREATE_PERMISSION, username: this.username, password: this.password,
      realm, nonce, peerAddress, peerPort, transactionId: this.rng.bytes(12),
    }), now);
    return true;
  }
  bindChannel(peerAddress, peerPort, now = 0) {
    const channelNumber = this.nextChannel++;
    assert(channelNumber <= CHANNEL_MAX, "BAD_CHANNEL", "ran out of channel numbers");
    this.transact(({ realm, nonce }) => turnRequest({
      method: StunMethod.CHANNEL_BIND, username: this.username, password: this.password,
      realm, nonce, peerAddress, peerPort, channelNumber, transactionId: this.rng.bytes(12),
    }), now);
    this.channels.set(`${peerAddress}:${peerPort}`, channelNumber);
    return channelNumber;
  }
  sendViaIndication(peerAddress, peerPort, data, now = 0) {
    const { bytes } = turnRequest({
      method: StunMethod.SEND, peerAddress, peerPort, data, transactionId: this.rng.bytes(12),
    });
    this.server.handle(bytes, this.clientAddress, this.clientPort, now);
    return bytes;
  }
  sendViaChannel(peerAddress, peerPort, data, now = 0) {
    const channelNumber = this.channels.get(`${peerAddress}:${peerPort}`);
    assert(channelNumber !== undefined, "BAD_CHANNEL", "peer has no bound channel");
    const bytes = encodeChannelData(channelNumber, data);
    this.server.handle(bytes, this.clientAddress, this.clientPort, now);
    return bytes;
  }
  relayCandidate() {
    assert(this.relayed, "TURN_NO_ALLOCATION", "allocate first");
    return {
      foundation: "relay1", component: 1, protocol: "udp", priority: 16777215,
      address: this.relayed.address, port: this.relayed.port, type: "relay",
      relatedAddress: this.mapped?.address || this.clientAddress,
      relatedPort: this.mapped?.port || this.clientPort, extensions: {},
    };
  }
}
export function parseTurnUrl(url) {
  const match = /^(turns?|stuns?):([^:?]+)(?::(\d+))?(?:\?transport=(udp|tcp))?$/.exec(String(url).trim());
  assert(match, "BAD_TURN_URL", "bad turn/stun url", { url });
  return {
    scheme: match[1],
    host: match[2],
    port: match[3] ? Number(match[3]) : match[1].endsWith("s") ? 5349 : 3478,
    transport: match[4] || "udp",
    secure: match[1].endsWith("s"),
  };
}
export { concatBytes as turnConcat };
