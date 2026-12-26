import { assert, concatBytes, crc32, md5, fail, formatIpv4, formatIpv6, hmacSha1, parseIp, readU16be, readU32be, toBytes, utf8, fromUtf8, writeU16be, writeU32be, DeterministicRandom } from "./util.mjs";
export const STUN_MAGIC = 0x2112a442;
export const STUN_FINGERPRINT_XOR = 0x5354554e;
export const StunClass = { REQUEST: 0, INDICATION: 1, SUCCESS: 2, ERROR: 3 };
export const StunMethod = { BINDING: 0x001, ALLOCATE: 0x003, REFRESH: 0x004, SEND: 0x006, DATA: 0x007, CREATE_PERMISSION: 0x008, CHANNEL_BIND: 0x009 };
export const StunAttr = {
  MAPPED_ADDRESS: 0x0001, USERNAME: 0x0006, MESSAGE_INTEGRITY: 0x0008, ERROR_CODE: 0x0009,
  CHANNEL_NUMBER: 0x000c, LIFETIME: 0x000d, XOR_PEER_ADDRESS: 0x0012, DATA: 0x0013,
  REALM: 0x0014, NONCE: 0x0015, XOR_RELAYED_ADDRESS: 0x0016, REQUESTED_ADDRESS_FAMILY: 0x0017,
  EVEN_PORT: 0x0018, REQUESTED_TRANSPORT: 0x0019, DONT_FRAGMENT: 0x001a,
  XOR_MAPPED_ADDRESS: 0x0020, RESERVATION_TOKEN: 0x0022, PRIORITY: 0x0024,
  USE_CANDIDATE: 0x0025, SOFTWARE: 0x8022, ALTERNATE_SERVER: 0x8023,
  FINGERPRINT: 0x8028, ICE_CONTROLLED: 0x8029, ICE_CONTROLLING: 0x802a,
  MESSAGE_INTEGRITY_SHA256: 0x001c, PASSWORD_ALGORITHM: 0x001d, USERHASH: 0x001e,
};
export function encodeMessageType(method, cls) {
  const m = method & 0xfff;
  let type = m & 0x000f;
  type |= (m & 0x0070) << 1;
  type |= (m & 0x0f80) << 2;
  type |= (cls & 0x01) << 4;
  type |= (cls & 0x02) << 7;
  return type & 0x3fff;
}
export function decodeMessageType(type) {
  const cls = ((type >> 4) & 0x01) | ((type >> 7) & 0x02);
  let method = type & 0x000f;
  method |= (type >> 1) & 0x0070;
  method |= (type >> 2) & 0x0f80;
  return { method, cls };
}
export function isStunPacket(bytes) {
  const b = toBytes(bytes);
  if (b.length < 20) return false;
  if ((b[0] & 0xc0) !== 0) return false;
  if (readU32be(b, 4) !== STUN_MAGIC) return false;
  const length = readU16be(b, 2);
  if (length % 4 !== 0) return false;
  return b.length >= 20 + length;
}
export function randomTransactionId(rng = new DeterministicRandom(Date.now() & 0xffffffff)) {
  return rng.bytes(12);
}
function pad4(length) {
  return (4 - (length % 4)) % 4;
}
export function encodeAttribute(type, value) {
  const v = toBytes(value);
  const out = new Uint8Array(4 + v.length + pad4(v.length));
  writeU16be(out, 0, type);
  writeU16be(out, 2, v.length);
  out.set(v, 4);
  return out;
}
export function encodeAddressAttribute(address, port, transactionId, xor = false) {
  const ip = parseIp(address);
  assert(port >= 0 && port <= 65535, "BAD_PORT", "port out of range");
  const family = ip.family === 4 ? 0x01 : 0x02;
  let encodedPort = port;
  let encodedAddress = new Uint8Array(ip.bytes);
  if (xor) {
    encodedPort = port ^ (STUN_MAGIC >>> 16);
    const mask = new Uint8Array(16);
    writeU32be(mask, 0, STUN_MAGIC);
    if (transactionId) mask.set(toBytes(transactionId).slice(0, 12), 4);
    for (let i = 0; i < encodedAddress.length; i++) encodedAddress[i] ^= mask[i];
  }
  const value = new Uint8Array(4 + encodedAddress.length);
  value[0] = 0;
  value[1] = family;
  writeU16be(value, 2, encodedPort);
  value.set(encodedAddress, 4);
  return value;
}
export function decodeAddressAttribute(value, transactionId, xor = false) {
  const v = toBytes(value);
  assert(v.length >= 4, "BAD_STUN", "address attribute too short");
  const family = v[1];
  let port = readU16be(v, 2);
  let addressBytes = v.slice(4);
  if (xor) {
    port ^= STUN_MAGIC >>> 16;
    const mask = new Uint8Array(16);
    writeU32be(mask, 0, STUN_MAGIC);
    if (transactionId) mask.set(toBytes(transactionId).slice(0, 12), 4);
    addressBytes = addressBytes.map((b, i) => b ^ mask[i]);
  }
  if (family === 0x01) {
    assert(addressBytes.length === 4, "BAD_STUN", "ipv4 address attribute length");
    return { family: 4, address: formatIpv4(addressBytes), port };
  }
  if (family === 0x02) {
    assert(addressBytes.length === 16, "BAD_STUN", "ipv6 address attribute length");
    return { family: 6, address: formatIpv6(addressBytes), port };
  }
  fail("BAD_STUN", "unknown address family", { family });
}
export function encodeErrorCode(code, reason) {
  assert(code >= 300 && code <= 699, "BAD_STUN", "error code out of range");
  const reasonBytes = utf8(reason || "");
  const value = new Uint8Array(4 + reasonBytes.length);
  value[2] = Math.floor(code / 100) & 0x07;
  value[3] = code % 100;
  value.set(reasonBytes, 4);
  return value;
}
export function decodeErrorCode(value) {
  const v = toBytes(value);
  assert(v.length >= 4, "BAD_STUN", "error-code too short");
  return { code: (v[2] & 0x07) * 100 + v[3], reason: fromUtf8(v.slice(4)) };
}
export class StunMessage {
  constructor({ method = StunMethod.BINDING, cls = StunClass.REQUEST, transactionId = null, attributes = [] } = {}) {
    this.method = method;
    this.cls = cls;
    this.transactionId = transactionId ? toBytes(transactionId) : randomTransactionId();
    assert(this.transactionId.length === 12, "BAD_STUN", "transaction id must be 12 bytes");
    this.attributes = attributes.map((a) => ({ type: a.type, value: toBytes(a.value), offset: a.offset }));
  }
  add(type, value) {
    this.attributes.push({ type, value: toBytes(value) });
    return this;
  }
  addString(type, text) {
    return this.add(type, utf8(text));
  }
  addU32(type, value) {
    const b = new Uint8Array(4);
    writeU32be(b, 0, value >>> 0);
    return this.add(type, b);
  }
  addU64(type, value) {
    const b = new Uint8Array(8);
    let x = BigInt(value);
    for (let i = 7; i >= 0; i--) { b[i] = Number(x & 255n); x >>= 8n; }
    return this.add(type, b);
  }
  addAddress(type, address, port, xor = false) {
    return this.add(type, encodeAddressAttribute(address, port, this.transactionId, xor));
  }
  get(type) {
    return this.attributes.find((a) => a.type === type) || null;
  }
  getAll(type) {
    return this.attributes.filter((a) => a.type === type);
  }
  getString(type) {
    const attr = this.get(type);
    return attr ? fromUtf8(attr.value) : null;
  }
  getU32(type) {
    const attr = this.get(type);
    return attr ? readU32be(attr.value, 0) : null;
  }
  getAddress(type, xor = false) {
    const attr = this.get(type);
    return attr ? decodeAddressAttribute(attr.value, this.transactionId, xor) : null;
  }
  encode({ password = null, integrityKey = null, fingerprint = true } = {}) {
    const attrBytes = [];
    let attrsLength = 0;
    for (const attr of this.attributes) {
      const encoded = encodeAttribute(attr.type, attr.value);
      attrBytes.push(encoded);
      attrsLength += encoded.length;
    }
    const key = integrityKey ? toBytes(integrityKey) : password !== null ? utf8(password) : null;
    let integrityLength = key ? 24 : 0;
    let fingerprintLength = fingerprint ? 8 : 0;
    const totalLength = attrsLength + integrityLength + fingerprintLength;
    const header = new Uint8Array(20);
    writeU16be(header, 0, encodeMessageType(this.method, this.cls));
    writeU16be(header, 2, totalLength);
    writeU32be(header, 4, STUN_MAGIC);
    header.set(this.transactionId, 8);
    let packet = concatBytes([header, ...attrBytes]);
    if (key) {
      const adjusted = new Uint8Array(packet);
      writeU16be(adjusted, 2, attrsLength + integrityLength);
      const mac = hmacSha1(key, adjusted);
      packet = concatBytes([packet, encodeAttribute(StunAttr.MESSAGE_INTEGRITY, mac)]);
    }
    if (fingerprint) {
      const adjusted = new Uint8Array(packet);
      writeU16be(adjusted, 2, totalLength);
      const crc = (crc32(adjusted) ^ STUN_FINGERPRINT_XOR) >>> 0;
      const value = new Uint8Array(4);
      writeU32be(value, 0, crc);
      packet = concatBytes([packet, encodeAttribute(StunAttr.FINGERPRINT, value)]);
    }
    return packet;
  }
  static decode(bytes, { verifyFingerprint = true } = {}) {
    const b = toBytes(bytes);
    assert(isStunPacket(b), "BAD_STUN", "not a stun packet");
    const type = readU16be(b, 0);
    const length = readU16be(b, 2);
    const { method, cls } = decodeMessageType(type);
    const transactionId = b.slice(8, 20);
    const attributes = [];
    let offset = 20;
    const end = 20 + length;
    while (offset + 4 <= end) {
      const attrType = readU16be(b, offset);
      const attrLength = readU16be(b, offset + 2);
      assert(offset + 4 + attrLength <= end, "BAD_STUN", "attribute overruns message");
      attributes.push({ type: attrType, value: b.slice(offset + 4, offset + 4 + attrLength), offset });
      offset += 4 + attrLength + pad4(attrLength);
    }
    assert(offset === end, "BAD_STUN", "attribute padding mismatch", { offset, end });
    const message = new StunMessage({ method, cls, transactionId, attributes });
    message.raw = b.slice(0, end);
    if (verifyFingerprint) {
      const fp = attributes.find((a) => a.type === StunAttr.FINGERPRINT);
      if (fp) {
        assert(fp.offset + 8 === end, "BAD_STUN", "fingerprint must be last attribute");
        const expected = readU32be(fp.value, 0);
        const actual = (crc32(b.slice(0, fp.offset)) ^ STUN_FINGERPRINT_XOR) >>> 0;
        assert(actual === expected, "BAD_FINGERPRINT", "stun fingerprint mismatch");
      }
    }
    return message;
  }
  verifyIntegrity(passwordOrKey) {
    const attr = this.attributes.find((a) => a.type === StunAttr.MESSAGE_INTEGRITY);
    assert(attr, "BAD_STUN", "missing message-integrity");
    assert(this.raw, "BAD_STUN", "message was not decoded from wire");
    const key = typeof passwordOrKey === "string" ? utf8(passwordOrKey) : toBytes(passwordOrKey);
    const adjusted = new Uint8Array(this.raw.slice(0, attr.offset));
    writeU16be(adjusted, 2, attr.offset - 20 + 24);
    const expected = hmacSha1(key, adjusted);
    const actual = attr.value;
    let diff = expected.length ^ actual.length;
    for (let i = 0; i < Math.min(expected.length, actual.length); i++) diff |= expected[i] ^ actual[i];
    return diff === 0;
  }
  successResponse() {
    return new StunMessage({ method: this.method, cls: StunClass.SUCCESS, transactionId: this.transactionId });
  }
  errorResponse(code, reason) {
    const msg = new StunMessage({ method: this.method, cls: StunClass.ERROR, transactionId: this.transactionId });
    msg.add(StunAttr.ERROR_CODE, encodeErrorCode(code, reason));
    return msg;
  }
}
export function longTermKey(username, realm, password) {
  return md5(utf8(`${username}:${realm}:${password}`));
}
export function bindingRequest({ username = null, password = null, priority = null, iceControlling = null, iceControlled = null, useCandidate = false, software = "net4", transactionId = null } = {}) {
  const msg = new StunMessage({ method: StunMethod.BINDING, cls: StunClass.REQUEST, transactionId });
  if (username) msg.addString(StunAttr.USERNAME, username);
  if (priority !== null) msg.addU32(StunAttr.PRIORITY, priority);
  if (iceControlling !== null) msg.addU64(StunAttr.ICE_CONTROLLING, iceControlling);
  if (iceControlled !== null) msg.addU64(StunAttr.ICE_CONTROLLED, iceControlled);
  if (useCandidate) msg.add(StunAttr.USE_CANDIDATE, new Uint8Array(0));
  if (software) msg.addString(StunAttr.SOFTWARE, software);
  return { message: msg, bytes: msg.encode({ password }) };
}
export function bindingSuccessResponse(request, mappedAddress, mappedPort, { password = null, software = "net4" } = {}) {
  const msg = request.successResponse();
  msg.addAddress(StunAttr.XOR_MAPPED_ADDRESS, mappedAddress, mappedPort, true);
  msg.addAddress(StunAttr.MAPPED_ADDRESS, mappedAddress, mappedPort, false);
  if (software) msg.addString(StunAttr.SOFTWARE, software);
  return { message: msg, bytes: msg.encode({ password }) };
}
export function parseBindingResponse(bytes, password = null) {
  const msg = StunMessage.decode(bytes);
  assert(msg.method === StunMethod.BINDING, "BAD_STUN", "not binding response");
  if (msg.cls === StunClass.ERROR) {
    const err = decodeErrorCode(msg.get(StunAttr.ERROR_CODE).value);
    fail("STUN_ERROR", `stun error ${err.code} ${err.reason}`, err);
  }
  assert(msg.cls === StunClass.SUCCESS, "BAD_STUN", "not binding success");
  if (password && msg.get(StunAttr.MESSAGE_INTEGRITY)) assert(msg.verifyIntegrity(password), "BAD_INTEGRITY", "message integrity failed");
  const xorMapped = msg.getAddress(StunAttr.XOR_MAPPED_ADDRESS, true);
  const mapped = msg.getAddress(StunAttr.MAPPED_ADDRESS, false);
  assert(xorMapped || mapped, "BAD_STUN", "missing mapped address");
  return { message: msg, xorMapped, mapped, reflexive: xorMapped || mapped };
}
export class StunServerSim {
  constructor({ software = "net4-stun", natMapping = null } = {}) {
    this.software = software;
    this.natMapping = natMapping || ((addr, port) => ({ address: addr, port }));
    this.requests = 0;
    this.errors = 0;
  }
  handle(bytes, sourceAddress, sourcePort) {
    this.requests++;
    let request;
    try {
      request = StunMessage.decode(bytes);
    } catch (error) {
      this.errors++;
      return null;
    }
    if (request.method !== StunMethod.BINDING || request.cls !== StunClass.REQUEST) {
      const err = request.errorResponse(400, "Bad Request");
      return err.encode({});
    }
    const mapped = this.natMapping(sourceAddress, sourcePort);
    return bindingSuccessResponse(request, mapped.address, mapped.port, { software: this.software }).bytes;
  }
}
export class StunClientSim {
  constructor({ serverAddress = "203.0.113.10", serverPort = 3478, localAddress = "192.168.1.20", localPort = 54321, nat = null, rng = new DeterministicRandom(7) } = {}) {
    this.serverAddress = serverAddress;
    this.serverPort = serverPort;
    this.localAddress = localAddress;
    this.localPort = localPort;
    this.nat = nat;
    this.rng = rng;
    this.server = new StunServerSim({
      natMapping: (addr, port) => {
        if (this.nat) return this.nat(addr, port, this.serverAddress);
        return { address: addr, port };
      },
    });
    this.transactions = new Map();
  }
  discover({ retries = 3, dropFirst = 0 } = {}) {
    let drops = dropFirst;
    for (let attempt = 0; attempt < retries; attempt++) {
      const { message, bytes } = bindingRequest({ transactionId: this.rng.bytes(12) });
      this.transactions.set([...message.transactionId].join(","), { attempt, sentAt: attempt * 500 });
      if (drops > 0) {
        drops--;
        continue;
      }
      const responseBytes = this.server.handle(bytes, this.localAddress, this.localPort);
      assert(responseBytes, "STUN_NO_RESPONSE", "stun server did not respond");
      const parsed = parseBindingResponse(responseBytes);
      return { reflexive: parsed.reflexive, attempts: attempt + 1, transactionId: message.transactionId };
    }
    fail("STUN_TIMEOUT", "stun discovery timed out", { retries });
  }
}
export function classifyNat(mappings) {
  assert(Array.isArray(mappings) && mappings.length >= 2, "BAD_NAT", "need at least two mappings");
  const sameAddress = mappings.every((m) => m.address === mappings[0].address);
  const samePort = mappings.every((m) => m.port === mappings[0].port);
  if (sameAddress && samePort) return "endpoint-independent";
  if (sameAddress && !samePort) return "address-dependent";
  return "address-and-port-dependent";
}
export const STUN_ERROR_REASONS = {
  300: "Try Alternate", 400: "Bad Request", 401: "Unauthorized", 403: "Forbidden",
  420: "Unknown Attribute", 437: "Allocation Mismatch", 438: "Stale Nonce",
  440: "Address Family not Supported", 442: "Wrong Credentials", 443: "Peer Address Family Mismatch",
  486: "Allocation Quota Reached", 487: "Role Conflict", 500: "Server Error", 508: "Insufficient Capacity",
};
export function errorReason(code) {
  return STUN_ERROR_REASONS[code] || "Unknown Error";
}
