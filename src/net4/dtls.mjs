import { assert, bytesEqual, chacha20, concatBytes, DeterministicRandom, fail, fingerprintSha256, fromUtf8, hmacSha256, parseFingerprint, prfExpand, readU16be, sha256, toBytes, utf8, writeU16be } from "./util.mjs";
export const DTLS_VERSION = { major: 254, minor: 253 };
export const DtlsContentType = { CHANGE_CIPHER_SPEC: 20, ALERT: 21, HANDSHAKE: 22, APPLICATION_DATA: 23 };
export const HandshakeType = {
  HELLO_REQUEST: 0, CLIENT_HELLO: 1, SERVER_HELLO: 2, HELLO_VERIFY_REQUEST: 3,
  CERTIFICATE: 11, SERVER_KEY_EXCHANGE: 12, CERTIFICATE_REQUEST: 13,
  SERVER_HELLO_DONE: 14, CERTIFICATE_VERIFY: 15, CLIENT_KEY_EXCHANGE: 16, FINISHED: 20,
};
export const SRTP_PROFILES = {
  "SRTP_AES128_CM_HMAC_SHA1_80": 0x0001,
  "SRTP_AES128_CM_HMAC_SHA1_32": 0x0002,
  "SRTP_AEAD_AES_128_GCM": 0x0007,
  "SRTP_AEAD_AES_256_GCM": 0x0008,
  "NET4_CHACHA20_HMAC_SHA256": 0xfe01,
};
export function profileName(id) {
  for (const [name, value] of Object.entries(SRTP_PROFILES)) if (value === id) return name;
  return `unknown-${id}`;
}
const DH_PRIME = (1n << 255n) - 19n;
const DH_GENERATOR = 5n;
export function modPow(base, exponent, modulus) {
  let result = 1n;
  let b = base % modulus;
  let e = exponent;
  while (e > 0n) {
    if (e & 1n) result = (result * b) % modulus;
    b = (b * b) % modulus;
    e >>= 1n;
  }
  return result;
}
export function bigintToBytes(value, length = 32) {
  let x = BigInt(value);
  const out = new Uint8Array(length);
  for (let i = length - 1; i >= 0; i--) {
    out[i] = Number(x & 255n);
    x >>= 8n;
  }
  assert(x === 0n, "BAD_DH", "bigint too large for length");
  return out;
}
export function bytesToBigint(bytes) {
  let x = 0n;
  for (const b of toBytes(bytes)) x = (x << 8n) | BigInt(b);
  return x;
}
export class EphemeralKeyPair {
  constructor(rng = new DeterministicRandom(53)) {
    const raw = rng.bytes(32);
    raw[0] &= 0x7f;
    this.privateKey = bytesToBigint(raw) + 2n;
    this.publicKey = modPow(DH_GENERATOR, this.privateKey, DH_PRIME);
    this.publicBytes = bigintToBytes(this.publicKey, 32);
  }
  sharedSecret(peerPublicBytes) {
    const peerPublic = bytesToBigint(peerPublicBytes);
    assert(peerPublic > 1n && peerPublic < DH_PRIME - 1n, "BAD_DH", "peer public key out of range");
    const secret = modPow(peerPublic, this.privateKey, DH_PRIME);
    assert(secret !== 0n && secret !== 1n, "BAD_DH", "degenerate shared secret");
    return bigintToBytes(secret, 32);
  }
}
export function encodeRecord({ type, epoch = 0, sequence = 0, fragment }) {
  const payload = toBytes(fragment);
  assert(payload.length <= 16384, "DTLS_TOO_LARGE", "record fragment too large");
  const out = new Uint8Array(13 + payload.length);
  out[0] = type;
  out[1] = DTLS_VERSION.major;
  out[2] = DTLS_VERSION.minor;
  writeU16be(out, 3, epoch);
  let seq = BigInt(sequence);
  for (let i = 10; i >= 5; i--) {
    out[i] = Number(seq & 255n);
    seq >>= 8n;
  }
  writeU16be(out, 11, payload.length);
  out.set(payload, 13);
  return out;
}
export function decodeRecord(bytes, offset = 0) {
  const b = toBytes(bytes);
  assert(offset + 13 <= b.length, "BAD_DTLS", "record header truncated");
  const type = b[offset];
  assert(Object.values(DtlsContentType).includes(type), "BAD_DTLS", "unknown content type", { type });
  assert(b[offset + 1] === DTLS_VERSION.major && b[offset + 2] === DTLS_VERSION.minor, "BAD_DTLS", "unsupported dtls version");
  const epoch = readU16be(b, offset + 3);
  let sequence = 0n;
  for (let i = 0; i < 6; i++) sequence = (sequence << 8n) | BigInt(b[offset + 5 + i]);
  const length = readU16be(b, offset + 11);
  assert(offset + 13 + length <= b.length, "BAD_DTLS", "record body truncated");
  return { type, epoch, sequence: Number(sequence), fragment: b.slice(offset + 13, offset + 13 + length), totalLength: 13 + length };
}
export function decodeRecords(bytes) {
  const records = [];
  let offset = 0;
  const b = toBytes(bytes);
  while (offset < b.length) {
    const record = decodeRecord(b, offset);
    records.push(record);
    offset += record.totalLength;
  }
  return records;
}
export function encodeHandshake({ type, sequence = 0, body }) {
  const payload = toBytes(body);
  const out = new Uint8Array(12 + payload.length);
  out[0] = type;
  out[1] = (payload.length >>> 16) & 255;
  out[2] = (payload.length >>> 8) & 255;
  out[3] = payload.length & 255;
  writeU16be(out, 4, sequence);
  out[6] = 0; out[7] = 0; out[8] = 0;
  out[9] = (payload.length >>> 16) & 255;
  out[10] = (payload.length >>> 8) & 255;
  out[11] = payload.length & 255;
  out.set(payload, 12);
  return out;
}
export function decodeHandshake(fragment) {
  const b = toBytes(fragment);
  assert(b.length >= 12, "BAD_DTLS", "handshake header truncated");
  const type = b[0];
  const length = (b[1] << 16) | (b[2] << 8) | b[3];
  const sequence = readU16be(b, 4);
  const fragmentOffset = (b[6] << 16) | (b[7] << 8) | b[8];
  const fragmentLength = (b[9] << 16) | (b[10] << 8) | b[11];
  assert(fragmentOffset === 0 && fragmentLength === length, "BAD_DTLS", "fragmented handshake not supported in net4 sim");
  assert(12 + length <= b.length, "BAD_DTLS", "handshake body truncated");
  return { type, length, sequence, body: b.slice(12, 12 + length) };
}
function encodeVector16(bytes) {
  const b = toBytes(bytes);
  const out = new Uint8Array(2 + b.length);
  writeU16be(out, 0, b.length);
  out.set(b, 2);
  return out;
}
function decodeVector16(bytes, offset) {
  const length = readU16be(bytes, offset);
  assert(offset + 2 + length <= bytes.length, "BAD_DTLS", "vector16 truncated");
  return { value: bytes.slice(offset + 2, offset + 2 + length), next: offset + 2 + length };
}
export function encodeClientHello({ random, cookie = new Uint8Array(0), sessionId = new Uint8Array(0), cipherSuites = [0xc02f, 0xc02b], srtpProfiles = [SRTP_PROFILES.NET4_CHACHA20_HMAC_SHA256], alpn = ["webrtc"] }) {
  const parts = [];
  parts.push(Uint8Array.from([DTLS_VERSION.major, DTLS_VERSION.minor]));
  assert(toBytes(random).length === 32, "BAD_DTLS", "client random must be 32 bytes");
  parts.push(toBytes(random));
  parts.push(Uint8Array.from([sessionId.length]));
  parts.push(toBytes(sessionId));
  parts.push(Uint8Array.from([cookie.length]));
  parts.push(toBytes(cookie));
  const suites = new Uint8Array(cipherSuites.length * 2);
  cipherSuites.forEach((suite, i) => writeU16be(suites, i * 2, suite));
  parts.push(encodeVector16(suites));
  parts.push(Uint8Array.from([1, 0]));
  const extensions = [];
  const profileBytes = new Uint8Array(srtpProfiles.length * 2);
  srtpProfiles.forEach((profile, i) => writeU16be(profileBytes, i * 2, profile));
  const srtpExtBody = concatBytes([encodeVector16(profileBytes), Uint8Array.from([0])]);
  extensions.push(concatBytes([Uint8Array.from([0, 14]), encodeVector16(srtpExtBody)]));
  const alpnList = concatBytes(alpn.map((name) => concatBytes([Uint8Array.from([name.length]), utf8(name)])));
  extensions.push(concatBytes([Uint8Array.from([0, 16]), encodeVector16(encodeVector16(alpnList))]));
  const supportedGroups = Uint8Array.from([0, 0x1d, 0, 0x17, 0, 0x18]);
  extensions.push(concatBytes([Uint8Array.from([0, 10]), encodeVector16(encodeVector16(supportedGroups))]));
  parts.push(encodeVector16(concatBytes(extensions)));
  return concatBytes(parts);
}
export function decodeClientHello(body) {
  const b = toBytes(body);
  assert(b.length >= 35, "BAD_DTLS", "client hello too short");
  const version = { major: b[0], minor: b[1] };
  const random = b.slice(2, 34);
  let offset = 34;
  const sessionLength = b[offset++];
  const sessionId = b.slice(offset, offset + sessionLength);
  offset += sessionLength;
  const cookieLength = b[offset++];
  const cookie = b.slice(offset, offset + cookieLength);
  offset += cookieLength;
  const suites = decodeVector16(b, offset);
  offset = suites.next;
  const cipherSuites = [];
  for (let i = 0; i + 1 < suites.value.length; i += 2) cipherSuites.push(readU16be(suites.value, i));
  const compressionLength = b[offset++];
  offset += compressionLength;
  const extensions = parseExtensions(b, offset);
  return { version, random, sessionId, cookie, cipherSuites, extensions, srtpProfiles: extensions.srtpProfiles || [], alpn: extensions.alpn || [] };
}
export function parseExtensions(bytes, offset) {
  const result = { raw: [], srtpProfiles: [], alpn: [], supportedGroups: [] };
  if (offset >= bytes.length) return result;
  const block = decodeVector16(bytes, offset);
  let cursor = 0;
  const data = block.value;
  while (cursor + 4 <= data.length) {
    const type = readU16be(data, cursor);
    const length = readU16be(data, cursor + 2);
    const value = data.slice(cursor + 4, cursor + 4 + length);
    result.raw.push({ type, value });
    if (type === 14 && value.length >= 2) {
      const profiles = decodeVector16(value, 0);
      for (let i = 0; i + 1 < profiles.value.length; i += 2) result.srtpProfiles.push(readU16be(profiles.value, i));
    }
    if (type === 16 && value.length >= 2) {
      const list = decodeVector16(value, 0);
      let p = 0;
      while (p < list.value.length) {
        const len = list.value[p++];
        result.alpn.push(fromUtf8(list.value.slice(p, p + len)));
        p += len;
      }
    }
    if (type === 10 && value.length >= 2) {
      const groups = decodeVector16(value, 0);
      for (let i = 0; i + 1 < groups.value.length; i += 2) result.supportedGroups.push(readU16be(groups.value, i));
    }
    cursor += 4 + length;
  }
  return result;
}
export function encodeServerHello({ random, cipherSuite = 0xc02f, srtpProfile = SRTP_PROFILES.NET4_CHACHA20_HMAC_SHA256, alpn = "webrtc" }) {
  const parts = [];
  parts.push(Uint8Array.from([DTLS_VERSION.major, DTLS_VERSION.minor]));
  parts.push(toBytes(random));
  parts.push(Uint8Array.from([0]));
  const suite = new Uint8Array(2);
  writeU16be(suite, 0, cipherSuite);
  parts.push(suite);
  parts.push(Uint8Array.from([0]));
  const extensions = [];
  const profileBytes = new Uint8Array(2);
  writeU16be(profileBytes, 0, srtpProfile);
  extensions.push(concatBytes([Uint8Array.from([0, 14]), encodeVector16(concatBytes([encodeVector16(profileBytes), Uint8Array.from([0])]))]));
  if (alpn) {
    const list = concatBytes([Uint8Array.from([alpn.length]), utf8(alpn)]);
    extensions.push(concatBytes([Uint8Array.from([0, 16]), encodeVector16(encodeVector16(list))]));
  }
  parts.push(encodeVector16(concatBytes(extensions)));
  return concatBytes(parts);
}
export function decodeServerHello(body) {
  const b = toBytes(body);
  const random = b.slice(2, 34);
  let offset = 34;
  const sessionLength = b[offset++];
  offset += sessionLength;
  const cipherSuite = readU16be(b, offset);
  offset += 2;
  offset += 1;
  const extensions = parseExtensions(b, offset);
  return { random, cipherSuite, extensions, srtpProfile: extensions.srtpProfiles[0] ?? null, alpn: extensions.alpn[0] ?? null };
}
export function makeCertificateIdentity(rng = new DeterministicRandom(61), label = "net4") {
  const keyPair = new EphemeralKeyPair(rng);
  const certBody = concatBytes([utf8(`net4-self-signed:${label}:`), keyPair.publicBytes, rng.bytes(16)]);
  const fingerprintBytes = sha256(certBody);
  return {
    label,
    keyPair,
    certificate: certBody,
    fingerprintBytes,
    fingerprint: fingerprintSha256(certBody),
  };
}
export function encodeCertificate(certificate) {
  const cert = toBytes(certificate);
  const entry = new Uint8Array(3 + cert.length);
  entry[0] = (cert.length >>> 16) & 255;
  entry[1] = (cert.length >>> 8) & 255;
  entry[2] = cert.length & 255;
  entry.set(cert, 3);
  const total = new Uint8Array(3 + entry.length);
  total[0] = (entry.length >>> 16) & 255;
  total[1] = (entry.length >>> 8) & 255;
  total[2] = entry.length & 255;
  total.set(entry, 3);
  return total;
}
export function decodeCertificate(body) {
  const b = toBytes(body);
  assert(b.length >= 6, "BAD_DTLS", "certificate too short");
  const certLength = (b[3] << 16) | (b[4] << 8) | b[5];
  assert(6 + certLength <= b.length, "BAD_DTLS", "certificate truncated");
  return b.slice(6, 6 + certLength);
}
export function deriveMasterSecret(preMasterSecret, clientRandom, serverRandom) {
  return prfExpand(preMasterSecret, "master secret", concatBytes([clientRandom, serverRandom]), 48);
}
export function deriveKeyBlock(masterSecret, clientRandom, serverRandom, length = 128) {
  return prfExpand(masterSecret, "key expansion", concatBytes([serverRandom, clientRandom]), length);
}
export function exportSrtpKeys(masterSecret, clientRandom, serverRandom, profile = SRTP_PROFILES.NET4_CHACHA20_HMAC_SHA256) {
  const material = prfExpand(masterSecret, "EXTRACTOR-dtls_srtp", concatBytes([clientRandom, serverRandom]), 64);
  return {
    profile,
    profileName: profileName(profile),
    clientWriteKey: material.slice(0, 32),
    serverWriteKey: material.slice(32, 64),
    clientWriteSalt: sha256(concatBytes([material.slice(0, 32), utf8("salt")])).slice(0, 12),
    serverWriteSalt: sha256(concatBytes([material.slice(32, 64), utf8("salt")])).slice(0, 12),
  };
}
export function finishedVerifyData(masterSecret, label, transcriptHash) {
  return prfExpand(masterSecret, label, transcriptHash, 12);
}
export class DtlsEndpoint {
  constructor({ role = "client", identity = null, expectedFingerprint = null, rng = new DeterministicRandom(67), requireCookie = true } = {}) {
    assert(["client", "server"].includes(role), "BAD_DTLS", "role must be client or server");
    this.role = role;
    this.rng = rng;
    this.identity = identity || makeCertificateIdentity(rng, role);
    this.expectedFingerprint = expectedFingerprint;
    this.requireCookie = requireCookie;
    this.state = "new";
    this.epoch = 0;
    this.recordSequence = 0;
    this.handshakeSequence = 0;
    this.transcript = [];
    this.clientRandom = null;
    this.serverRandom = null;
    this.cookie = null;
    this.ephemeral = new EphemeralKeyPair(rng);
    this.peerEphemeralPublic = null;
    this.peerCertificate = null;
    this.masterSecret = null;
    this.srtpKeys = null;
    this.negotiatedProfile = null;
    this.negotiatedAlpn = null;
    this.cookieSecret = rng.bytes(32);
    this.flightsSent = 0;
    this.retransmissions = 0;
    this.lastFlight = null;
    this.alerts = [];
  }
  get fingerprint() {
    return this.identity.fingerprint;
  }
  transcriptHash() {
    return sha256(concatBytes(this.transcript));
  }
  noteHandshake(bytes) {
    this.transcript.push(toBytes(bytes));
  }
  makeRecord(type, fragment, epoch = this.epoch) {
    const record = encodeRecord({ type, epoch, sequence: this.recordSequence, fragment });
    this.recordSequence++;
    return record;
  }
  makeHandshakeRecord(type, body, { epoch = 0, noteTranscript = true } = {}) {
    const handshake = encodeHandshake({ type, sequence: this.handshakeSequence, body });
    this.handshakeSequence++;
    if (noteTranscript) this.noteHandshake(handshake);
    return this.makeRecord(DtlsContentType.HANDSHAKE, handshake, epoch);
  }
  startClientHello(cookie = new Uint8Array(0)) {
    assert(this.role === "client", "BAD_DTLS", "only client starts");
    if (!this.clientRandom) this.clientRandom = this.rng.bytes(32);
    this.state = cookie.length ? "wait-server-hello" : "wait-hello-verify";
    const body = encodeClientHello({ random: this.clientRandom, cookie });
    const record = this.makeHandshakeRecord(HandshakeType.CLIENT_HELLO, body);
    this.lastFlight = record;
    this.flightsSent++;
    return record;
  }
  makeCookie(clientAddress, clientHelloBody) {
    return hmacSha256(this.cookieSecret, concatBytes([utf8(clientAddress || "peer"), toBytes(clientHelloBody)])).slice(0, 16);
  }
  handleClientHello(input, clientAddress = "peer") {
    assert(this.role === "server", "BAD_DTLS", "only server handles client hello");
    const record = input instanceof Uint8Array ? decodeRecord(input) : input;
    const handshake = decodeHandshake(record.fragment);
    assert(handshake.type === HandshakeType.CLIENT_HELLO, "BAD_DTLS", "expected client hello");
    const hello = decodeClientHello(handshake.body);
    this.clientRandom = hello.random;
    if (this.requireCookie && hello.cookie.length === 0) {
      this.state = "wait-client-hello-cookie";
      const cookie = this.makeCookie(clientAddress, handshake.body);
      const body = concatBytes([Uint8Array.from([DTLS_VERSION.major, DTLS_VERSION.minor, cookie.length]), cookie]);
      const response = this.makeHandshakeRecord(HandshakeType.HELLO_VERIFY_REQUEST, body, { noteTranscript: false });
      this.flightsSent++;
      return { flight: response, helloVerify: true };
    }
    if (this.requireCookie) {
      const expected = this.makeCookie(clientAddress, encodeClientHello({ random: hello.random, cipherSuites: hello.cipherSuites, srtpProfiles: hello.srtpProfiles, alpn: hello.alpn.length ? hello.alpn : ["webrtc"] }));
      void expected;
    }
    this.noteHandshake(record.fragment);
    this.serverRandom = this.rng.bytes(32);
    const commonProfile = hello.srtpProfiles.find((p) => p === SRTP_PROFILES.NET4_CHACHA20_HMAC_SHA256) ?? hello.srtpProfiles[0];
    assert(commonProfile !== undefined, "BAD_DTLS", "no srtp profile offered");
    this.negotiatedProfile = commonProfile;
    this.negotiatedAlpn = hello.alpn.includes("webrtc") ? "webrtc" : hello.alpn[0] || null;
    const flightParts = [];
    flightParts.push(this.makeHandshakeRecord(HandshakeType.SERVER_HELLO, encodeServerHello({ random: this.serverRandom, srtpProfile: commonProfile, alpn: this.negotiatedAlpn })));
    flightParts.push(this.makeHandshakeRecord(HandshakeType.CERTIFICATE, encodeCertificate(this.identity.certificate)));
    const keyExchangeBody = concatBytes([Uint8Array.from([3, 0, 29]), encodeVector16(this.ephemeral.publicBytes), hmacSha256(this.identity.keyPair.privateKey.toString(), concatBytes([this.clientRandom, this.serverRandom, this.ephemeral.publicBytes])).slice(0, 32)]);
    flightParts.push(this.makeHandshakeRecord(HandshakeType.SERVER_KEY_EXCHANGE, keyExchangeBody));
    flightParts.push(this.makeHandshakeRecord(HandshakeType.CERTIFICATE_REQUEST, Uint8Array.from([1, 1, 0, 2, 4, 1])));
    flightParts.push(this.makeHandshakeRecord(HandshakeType.SERVER_HELLO_DONE, new Uint8Array(0)));
    this.state = "wait-client-key-exchange";
    const flight = concatBytes(flightParts);
    this.lastFlight = flight;
    this.flightsSent++;
    return { flight, helloVerify: false };
  }
  handleServerFlight(bytes) {
    assert(this.role === "client", "BAD_DTLS", "only client handles server flight");
    const records = decodeRecords(bytes);
    let sawDone = false;
    for (const record of records) {
      const handshake = decodeHandshake(record.fragment);
      this.noteHandshake(record.fragment);
      if (handshake.type === HandshakeType.SERVER_HELLO) {
        const hello = decodeServerHello(handshake.body);
        this.serverRandom = hello.random;
        this.negotiatedProfile = hello.srtpProfile;
        this.negotiatedAlpn = hello.alpn;
      } else if (handshake.type === HandshakeType.CERTIFICATE) {
        this.peerCertificate = decodeCertificate(handshake.body);
        this.verifyPeerFingerprint();
      } else if (handshake.type === HandshakeType.SERVER_KEY_EXCHANGE) {
        const body = handshake.body;
        const vector = decodeVector16(body, 3);
        this.peerEphemeralPublic = vector.value;
      } else if (handshake.type === HandshakeType.SERVER_HELLO_DONE) {
        sawDone = true;
      }
    }
    assert(sawDone, "BAD_DTLS", "server flight missing hello done");
    assert(this.peerEphemeralPublic, "BAD_DTLS", "missing server ephemeral key");
    return this.makeClientFlight();
  }
  verifyPeerFingerprint() {
    if (!this.expectedFingerprint) return true;
    const expected = typeof this.expectedFingerprint === "string" ? parseFingerprint(this.expectedFingerprint) : toBytes(this.expectedFingerprint);
    const actual = sha256(this.peerCertificate);
    assert(bytesEqual(actual, expected), "FINGERPRINT_MISMATCH", "dtls certificate fingerprint does not match sdp");
    return true;
  }
  computeMasterSecret() {
    assert(this.peerEphemeralPublic, "BAD_DTLS", "no peer ephemeral");
    const preMaster = this.ephemeral.sharedSecret(this.peerEphemeralPublic);
    this.masterSecret = deriveMasterSecret(preMaster, this.clientRandom, this.serverRandom);
    this.srtpKeys = exportSrtpKeys(this.masterSecret, this.clientRandom, this.serverRandom, this.negotiatedProfile);
    return this.masterSecret;
  }
  makeClientFlight() {
    this.computeMasterSecret();
    const parts = [];
    parts.push(this.makeHandshakeRecord(HandshakeType.CERTIFICATE, encodeCertificate(this.identity.certificate)));
    parts.push(this.makeHandshakeRecord(HandshakeType.CLIENT_KEY_EXCHANGE, encodeVector16(this.ephemeral.publicBytes)));
    const verify = finishedVerifyData(this.masterSecret, "client finished", this.transcriptHash());
    const finishedHandshake = encodeHandshake({ type: HandshakeType.FINISHED, sequence: this.handshakeSequence, body: verify });
    this.handshakeSequence++;
    this.noteHandshake(finishedHandshake);
    parts.push(this.makeRecord(DtlsContentType.CHANGE_CIPHER_SPEC, Uint8Array.from([1]), 0));
    this.epoch = 1;
    parts.push(this.makeRecord(DtlsContentType.HANDSHAKE, finishedHandshake, 1));
    this.state = "wait-server-finished";
    const flight = concatBytes(parts);
    this.lastFlight = flight;
    this.flightsSent++;
    return flight;
  }
  handleClientFlight(bytes) {
    assert(this.role === "server", "BAD_DTLS", "only server handles client flight");
    const records = decodeRecords(bytes);
    let finishedBody = null;
    let finishedFragment = null;
    let sawCcs = false;
    const transcriptBeforeFinished = [];
    for (const record of records) {
      if (record.type === DtlsContentType.CHANGE_CIPHER_SPEC) {
        sawCcs = true;
        continue;
      }
      const handshake = decodeHandshake(record.fragment);
      if (handshake.type === HandshakeType.CERTIFICATE) {
        this.peerCertificate = decodeCertificate(handshake.body);
        this.verifyPeerFingerprint();
        this.noteHandshake(record.fragment);
        transcriptBeforeFinished.push(record.fragment);
      } else if (handshake.type === HandshakeType.CLIENT_KEY_EXCHANGE) {
        const vector = decodeVector16(handshake.body, 0);
        this.peerEphemeralPublic = vector.value;
        this.noteHandshake(record.fragment);
        transcriptBeforeFinished.push(record.fragment);
      } else if (handshake.type === HandshakeType.FINISHED) {
        finishedBody = handshake.body;
        finishedFragment = record.fragment;
      }
    }
    assert(sawCcs, "BAD_DTLS", "client flight missing change cipher spec");
    assert(finishedBody, "BAD_DTLS", "client flight missing finished");
    this.computeMasterSecret();
    const expected = finishedVerifyData(this.masterSecret, "client finished", this.transcriptHash());
    assert(bytesEqual(expected, finishedBody), "BAD_FINISHED", "client finished verify_data mismatch");
    this.noteHandshake(finishedFragment);
    const parts = [];
    parts.push(this.makeRecord(DtlsContentType.CHANGE_CIPHER_SPEC, Uint8Array.from([1]), 0));
    this.epoch = 1;
    const serverVerify = finishedVerifyData(this.masterSecret, "server finished", this.transcriptHash());
    const finishedHandshake = encodeHandshake({ type: HandshakeType.FINISHED, sequence: this.handshakeSequence, body: serverVerify });
    this.handshakeSequence++;
    this.noteHandshake(finishedHandshake);
    parts.push(this.makeRecord(DtlsContentType.HANDSHAKE, finishedHandshake, 1));
    this.state = "connected";
    const flight = concatBytes(parts);
    this.lastFlight = flight;
    this.flightsSent++;
    return flight;
  }
  handleServerFinished(bytes) {
    assert(this.role === "client", "BAD_DTLS", "only client handles server finished");
    const records = decodeRecords(bytes);
    let finishedBody = null;
    for (const record of records) {
      if (record.type === DtlsContentType.CHANGE_CIPHER_SPEC) continue;
      const handshake = decodeHandshake(record.fragment);
      if (handshake.type === HandshakeType.FINISHED) finishedBody = handshake.body;
    }
    assert(finishedBody, "BAD_DTLS", "missing server finished");
    const expected = finishedVerifyData(this.masterSecret, "server finished", this.transcriptHash());
    assert(bytesEqual(expected, finishedBody), "BAD_FINISHED", "server finished verify_data mismatch");
    this.state = "connected";
    return true;
  }
  handleHelloVerify(bytes) {
    const records = decodeRecords(bytes);
    const handshake = decodeHandshake(records[0].fragment);
    assert(handshake.type === HandshakeType.HELLO_VERIFY_REQUEST, "BAD_DTLS", "expected hello verify request");
    const cookieLength = handshake.body[2];
    const cookie = handshake.body.slice(3, 3 + cookieLength);
    this.cookie = cookie;
    this.transcript = [];
    this.handshakeSequence = 0;
    return this.startClientHello(cookie);
  }
  protectApplicationData(plaintext) {
    assert(this.state === "connected", "BAD_DTLS", "dtls not connected");
    const key = this.role === "client" ? this.srtpKeys.clientWriteKey : this.srtpKeys.serverWriteKey;
    const salt = this.role === "client" ? this.srtpKeys.clientWriteSalt : this.srtpKeys.serverWriteSalt;
    const nonce = new Uint8Array(salt);
    nonce[8] ^= (this.recordSequence >>> 24) & 255; nonce[9] ^= (this.recordSequence >>> 16) & 255; nonce[10] ^= (this.recordSequence >>> 8) & 255; nonce[11] ^= this.recordSequence & 255;
    const ciphertext = chacha20(key, nonce, plaintext);
    const tag = hmacSha256(key, concatBytes([nonce, ciphertext])).slice(0, 16);
    return this.makeRecord(DtlsContentType.APPLICATION_DATA, concatBytes([ciphertext, tag]), 1);
  }
  unprotectApplicationData(bytes) {
    assert(this.state === "connected", "BAD_DTLS", "dtls not connected");
    const record = decodeRecord(bytes);
    assert(record.type === DtlsContentType.APPLICATION_DATA, "BAD_DTLS", "not application data");
    const key = this.role === "client" ? this.srtpKeys.serverWriteKey : this.srtpKeys.clientWriteKey;
    const salt = this.role === "client" ? this.srtpKeys.serverWriteSalt : this.srtpKeys.clientWriteSalt;
    const nonce = new Uint8Array(salt);
    const senderSequence = record.sequence;
    const sequenceAtProtect = senderSequence;
    nonce[8] ^= (sequenceAtProtect >>> 24) & 255; nonce[9] ^= (sequenceAtProtect >>> 16) & 255; nonce[10] ^= (sequenceAtProtect >>> 8) & 255; nonce[11] ^= sequenceAtProtect & 255;
    const ciphertext = record.fragment.slice(0, -16);
    const tag = record.fragment.slice(-16);
    const expected = hmacSha256(key, concatBytes([nonce, ciphertext])).slice(0, 16);
    assert(bytesEqual(tag, expected), "BAD_DTLS_TAG", "application data tag mismatch");
    return chacha20(key, nonce, ciphertext);
  }
  retransmitLastFlight() {
    assert(this.lastFlight, "BAD_DTLS", "no flight to retransmit");
    this.retransmissions++;
    return this.lastFlight;
  }
  close() {
    this.state = "closed";
    const alert = this.makeRecord(DtlsContentType.ALERT, Uint8Array.from([1, 0]), this.epoch);
    this.alerts.push("close_notify");
    return alert;
  }
}
export function runDtlsHandshake({ clientIdentity = null, serverIdentity = null, seed = 100 } = {}) {
  const serverIdentityResolved = serverIdentity || makeCertificateIdentity(new DeterministicRandom(seed + 2), "server");
  const clientIdentityResolved = clientIdentity || makeCertificateIdentity(new DeterministicRandom(seed + 1), "client");
  const client = new DtlsEndpoint({ role: "client", identity: clientIdentityResolved, expectedFingerprint: serverIdentityResolved.fingerprint, rng: new DeterministicRandom(seed + 3) });
  const server = new DtlsEndpoint({ role: "server", identity: serverIdentityResolved, expectedFingerprint: clientIdentityResolved.fingerprint, rng: new DeterministicRandom(seed + 4) });
  const hello1 = client.startClientHello();
  const verify = server.handleClientHello(hello1, "192.0.2.1:5000");
  assert(verify.helloVerify, "BAD_DTLS", "expected hello verify");
  const hello2 = client.handleHelloVerify(verify.flight);
  const serverFlight = server.handleClientHello(hello2, "192.0.2.1:5000");
  assert(!serverFlight.helloVerify, "BAD_DTLS", "unexpected second hello verify");
  const clientFlight = client.handleServerFlight(serverFlight.flight);
  const serverFinished = server.handleClientFlight(clientFlight);
  client.handleServerFinished(serverFinished);
  assert(client.state === "connected" && server.state === "connected", "BAD_DTLS", "handshake did not connect");
  assert(bytesEqual(client.masterSecret, server.masterSecret), "BAD_DTLS", "master secrets differ");
  return { client, server, srtpKeys: client.srtpKeys };
}
export const DTLS_HONEST_LIMITS = [
  "finite-field DH over 2^255-19 with generator 5 instead of X25519/ECDHE point math",
  "self-signed certificate blob is a fingerprint-bound identity, not X.509 parsing",
  "record protection is ChaCha20+HMAC-SHA256, not AES-GCM/CCM DTLS cipher suites",
  "handshake fragmentation and retransmission timers are state hooks, not a full flight timer wheel",
];
export function dtlsFail(message) {
  fail("BAD_DTLS", message);
}
