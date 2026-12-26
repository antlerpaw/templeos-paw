import { assert, bytesEqual, chacha20, concatBytes, fail, hmacSha256, readU16be, readU32be, sha256, toBytes, utf8, writeU32be } from "./util.mjs";
import { RtpPacket, decodeRtcpCompound } from "./rtp.mjs";
export const SRTP_AUTH_TAG_LENGTH = 16;
export const SRTCP_AUTH_TAG_LENGTH = 16;
export function deriveSrtpSessionKeys(masterKey, masterSalt, labelPrefix = "net4-srtp") {
  const key = toBytes(masterKey);
  const salt = toBytes(masterSalt);
  assert(key.length >= 16, "BAD_SRTP", "master key too short");
  const derive = (label, length) => {
    const chunks = [];
    let total = 0;
    let counter = 0;
    while (total < length) {
      chunks.push(hmacSha256(key, concatBytes([salt, utf8(`${labelPrefix}:${label}:${counter}`)])));
      total += 32;
      counter++;
    }
    return concatBytes(chunks).slice(0, length);
  };
  return {
    encryptionKey: derive("enc", 32),
    authKey: derive("auth", 32),
    salt: derive("salt", 12),
    rtcpEncryptionKey: derive("rtcp-enc", 32),
    rtcpAuthKey: derive("rtcp-auth", 32),
    rtcpSalt: derive("rtcp-salt", 12),
  };
}
export function srtpNonce(salt, ssrc, roc, sequenceNumber) {
  const nonce = new Uint8Array(toBytes(salt).slice(0, 12));
  const index = (BigInt(roc >>> 0) << 16n) | BigInt(sequenceNumber & 0xffff);
  const ssrcBytes = new Uint8Array(4);
  writeU32be(ssrcBytes, 0, ssrc);
  for (let i = 0; i < 4; i++) nonce[4 + i] ^= ssrcBytes[i];
  let x = index;
  for (let i = 11; i >= 6; i--) {
    nonce[i] ^= Number(x & 255n);
    x >>= 8n;
  }
  return nonce;
}
export class ReplayWindow {
  constructor(size = 128) {
    assert(size >= 32 && size <= 1024, "BAD_SRTP", "replay window size out of range");
    this.size = size;
    this.highestIndex = null;
    this.seen = new Set();
    this.replaysRejected = 0;
    this.tooOldRejected = 0;
  }
  check(index) {
    const idx = BigInt(index);
    if (this.highestIndex === null) return true;
    if (idx > this.highestIndex) return true;
    if (this.highestIndex - idx >= BigInt(this.size)) return false;
    return !this.seen.has(idx.toString());
  }
  update(index) {
    const idx = BigInt(index);
    if (!this.check(index)) {
      if (this.highestIndex !== null && this.highestIndex - idx >= BigInt(this.size)) this.tooOldRejected++;
      else this.replaysRejected++;
      return false;
    }
    this.seen.add(idx.toString());
    if (this.highestIndex === null || idx > this.highestIndex) this.highestIndex = idx;
    for (const key of [...this.seen]) {
      if (this.highestIndex - BigInt(key) >= BigInt(this.size)) this.seen.delete(key);
    }
    return true;
  }
}
export class SrtpContext {
  constructor({ masterKey, masterSalt, ssrc = null, authTagLength = SRTP_AUTH_TAG_LENGTH }) {
    const keys = deriveSrtpSessionKeys(masterKey, masterSalt);
    this.encryptionKey = keys.encryptionKey;
    this.authKey = keys.authKey;
    this.salt = keys.salt;
    this.rtcpEncryptionKey = keys.rtcpEncryptionKey;
    this.rtcpAuthKey = keys.rtcpAuthKey;
    this.rtcpSalt = keys.rtcpSalt;
    this.ssrc = ssrc;
    this.authTagLength = authTagLength;
    this.roc = 0;
    this.lastSequence = null;
    this.replay = new ReplayWindow(128);
    this.perSsrc = new Map();
    this.rtcpIndex = 0;
    this.rtcpReplay = new ReplayWindow(128);
    this.packetsProtected = 0;
    this.packetsUnprotected = 0;
    this.authFailures = 0;
  }
  estimateRoc(sequenceNumber) {
    if (this.lastSequence === null) return this.roc;
    const last = this.lastSequence;
    if (last < 32768 && sequenceNumber > 49152) return Math.max(0, this.roc - 1);
    if (last > 49152 && sequenceNumber < 32768) return this.roc + 1;
    return this.roc;
  }
  stateFor(ssrc) {
    if (!this.perSsrc.has(ssrc)) this.perSsrc.set(ssrc, { roc: 0, lastSequence: null, replay: new ReplayWindow(128) });
    return this.perSsrc.get(ssrc);
  }
  estimateRocFor(ssrc, sequenceNumber) {
    const state = this.stateFor(ssrc);
    if (state.lastSequence === null) return state.roc;
    if (state.lastSequence < 32768 && sequenceNumber > 49152) return Math.max(0, state.roc - 1);
    if (state.lastSequence > 49152 && sequenceNumber < 32768) return state.roc + 1;
    return state.roc;
  }
  noteSequenceFor(ssrc, sequenceNumber, roc) {
    const state = this.stateFor(ssrc);
    if (roc > state.roc) state.roc = roc;
    state.lastSequence = sequenceNumber;
    this.roc = state.roc;
    this.lastSequence = sequenceNumber;
  }
  noteSequence(sequenceNumber, roc) {
    if (this.lastSequence !== null && this.lastSequence > 49152 && sequenceNumber < 32768 && roc === this.roc + 1) {
      this.roc = roc;
    } else if (roc > this.roc) {
      this.roc = roc;
    }
    this.lastSequence = sequenceNumber;
  }
  protectRtp(packet) {
    const rtp = packet instanceof RtpPacket ? packet : RtpPacket.decode(packet);
    if (this.ssrc === null) this.ssrc = rtp.ssrc;
    const roc = this.estimateRocFor(rtp.ssrc, rtp.sequenceNumber);
    const plain = rtp.encode();
    const headerLength = rtp.headerLengthBytes ?? rtp.headerLength();
    const header = plain.slice(0, headerLength);
    const payload = plain.slice(headerLength);
    const nonce = srtpNonce(this.salt, rtp.ssrc, roc, rtp.sequenceNumber);
    const ciphertext = chacha20(this.encryptionKey, nonce, payload);
    const rocBytes = new Uint8Array(4);
    writeU32be(rocBytes, 0, roc);
    const tag = hmacSha256(this.authKey, concatBytes([header, ciphertext, rocBytes])).slice(0, this.authTagLength);
    this.noteSequenceFor(rtp.ssrc, rtp.sequenceNumber, roc);
    this.packetsProtected++;
    return concatBytes([header, ciphertext, tag]);
  }
  unprotectRtp(bytes) {
    const packet = toBytes(bytes);
    assert(packet.length > 12 + this.authTagLength, "BAD_SRTP", "srtp packet too short");
    const headerProbe = packet.slice(0, packet.length - this.authTagLength);
    let headerLength;
    try {
      const probe = RtpPacket.decode(concatBytes([headerProbe, new Uint8Array(0)]));
      headerLength = probe.headerLengthBytes ?? probe.headerLength();
    } catch {
      const csrcCount = packet[0] & 0x0f;
      headerLength = 12 + csrcCount * 4;
      if (packet[0] & 0x10) {
        const extensionWords = readU16be(packet, headerLength + 2);
        headerLength += 4 + extensionWords * 4;
      }
    }
    const sequenceNumber = readU16be(packet, 2);
    const ssrc = readU32be(packet, 8);
    const roc = this.estimateRocFor(ssrc, sequenceNumber);
    const header = packet.slice(0, headerLength);
    const ciphertext = packet.slice(headerLength, packet.length - this.authTagLength);
    const tag = packet.slice(packet.length - this.authTagLength);
    const rocBytes = new Uint8Array(4);
    writeU32be(rocBytes, 0, roc);
    const expected = hmacSha256(this.authKey, concatBytes([header, ciphertext, rocBytes])).slice(0, this.authTagLength);
    if (!bytesEqual(tag, expected)) {
      this.authFailures++;
      fail("SRTP_AUTH_FAILED", "srtp authentication tag mismatch");
    }
    const index = (BigInt(roc) << 16n) | BigInt(sequenceNumber);
    if (!this.stateFor(ssrc).replay.update(index)) fail("SRTP_REPLAY", "srtp replay or too-old packet rejected");
    const nonce = srtpNonce(this.salt, ssrc, roc, sequenceNumber);
    const payload = chacha20(this.encryptionKey, nonce, ciphertext);
    this.noteSequenceFor(ssrc, sequenceNumber, roc);
    this.packetsUnprotected++;
    return RtpPacket.decode(concatBytes([header, payload]));
  }
  protectRtcp(rtcpBytes) {
    const plain = toBytes(rtcpBytes);
    assert(plain.length >= 8, "BAD_SRTCP", "rtcp packet too short");
    const header = plain.slice(0, 8);
    const payload = plain.slice(8);
    const index = this.rtcpIndex;
    this.rtcpIndex = (this.rtcpIndex + 1) & 0x7fffffff;
    const ssrc = readU32be(plain, 4);
    const nonce = srtpNonce(this.rtcpSalt, ssrc, 0, index & 0xffff);
    nonce[6] ^= (index >>> 24) & 0x7f;
    nonce[7] ^= (index >>> 16) & 255;
    const ciphertext = chacha20(this.rtcpEncryptionKey, nonce, payload);
    const indexBytes = new Uint8Array(4);
    writeU32be(indexBytes, 0, 0x80000000 | index);
    const tag = hmacSha256(this.rtcpAuthKey, concatBytes([header, ciphertext, indexBytes])).slice(0, SRTCP_AUTH_TAG_LENGTH);
    this.packetsProtected++;
    return concatBytes([header, ciphertext, indexBytes, tag]);
  }
  unprotectRtcp(bytes) {
    const packet = toBytes(bytes);
    assert(packet.length >= 8 + 4 + SRTCP_AUTH_TAG_LENGTH, "BAD_SRTCP", "srtcp packet too short");
    const header = packet.slice(0, 8);
    const tag = packet.slice(packet.length - SRTCP_AUTH_TAG_LENGTH);
    const indexBytes = packet.slice(packet.length - SRTCP_AUTH_TAG_LENGTH - 4, packet.length - SRTCP_AUTH_TAG_LENGTH);
    const ciphertext = packet.slice(8, packet.length - SRTCP_AUTH_TAG_LENGTH - 4);
    const indexWord = readU32be(indexBytes, 0);
    const encrypted = Boolean(indexWord & 0x80000000);
    const index = indexWord & 0x7fffffff;
    const expected = hmacSha256(this.rtcpAuthKey, concatBytes([header, ciphertext, indexBytes])).slice(0, SRTCP_AUTH_TAG_LENGTH);
    if (!bytesEqual(tag, expected)) {
      this.authFailures++;
      fail("SRTCP_AUTH_FAILED", "srtcp authentication tag mismatch");
    }
    if (!this.rtcpReplay.update(index)) fail("SRTCP_REPLAY", "srtcp replay rejected");
    let payload = ciphertext;
    if (encrypted) {
      const ssrc = readU32be(packet, 4);
      const nonce = srtpNonce(this.rtcpSalt, ssrc, 0, index & 0xffff);
      nonce[6] ^= (index >>> 24) & 0x7f;
      nonce[7] ^= (index >>> 16) & 255;
      payload = chacha20(this.rtcpEncryptionKey, nonce, ciphertext);
    }
    this.packetsUnprotected++;
    const plain = concatBytes([header, payload]);
    return { bytes: plain, packets: decodeRtcpCompound(plain), index };
  }
  stats() {
    return {
      roc: this.roc,
      lastSequence: this.lastSequence,
      packetsProtected: this.packetsProtected,
      packetsUnprotected: this.packetsUnprotected,
      authFailures: this.authFailures,
      replaysRejected: this.replay.replaysRejected,
      tooOldRejected: this.replay.tooOldRejected,
      rtcpIndex: this.rtcpIndex,
    };
  }
}
export class SrtpSessionPair {
  constructor(srtpKeys) {
    this.clientSend = new SrtpContext({ masterKey: srtpKeys.clientWriteKey, masterSalt: srtpKeys.clientWriteSalt });
    this.serverRecv = new SrtpContext({ masterKey: srtpKeys.clientWriteKey, masterSalt: srtpKeys.clientWriteSalt });
    this.serverSend = new SrtpContext({ masterKey: srtpKeys.serverWriteKey, masterSalt: srtpKeys.serverWriteSalt });
    this.clientRecv = new SrtpContext({ masterKey: srtpKeys.serverWriteKey, masterSalt: srtpKeys.serverWriteSalt });
  }
  forRole(role) {
    if (role === "client") return { send: this.clientSend, recv: this.clientRecv };
    return { send: this.serverSend, recv: this.serverRecv };
  }
}
export function srtpKeyFingerprint(masterKey, masterSalt) {
  return sha256(concatBytes([toBytes(masterKey), toBytes(masterSalt), utf8("net4-srtp-fingerprint")]));
}
export const SRTP_HONEST_LIMITS = [
  "ChaCha20 stream cipher with HMAC-SHA256 tag instead of AES-CM/HMAC-SHA1 or AES-GCM SRTP profiles",
  "key derivation is HMAC-based label derivation, not RFC3711 AES-CM KDF",
  "ROC estimation and replay window follow RFC3711 shape",
];
