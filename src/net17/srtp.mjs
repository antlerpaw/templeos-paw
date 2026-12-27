import { createCipheriv, createHmac, timingSafeEqual } from 'node:crypto';

export const SRTP_AUTH_TAG_LENGTH = 10;
export const SRTCP_AUTH_TAG_LENGTH = 10;

function deriveSessionKey(masterKey, masterSalt, label, length) {
  const iv = Buffer.alloc(16);
  masterSalt.copy(iv, 0, 0, Math.min(14, masterSalt.length));
  iv[7] ^= label;
  const cipher = createCipheriv('aes-128-ctr', masterKey, iv);
  return Buffer.concat([cipher.update(Buffer.alloc(length)), cipher.final()]).subarray(0, length);
}

export function deriveSrtpSessionKeys(masterKey, masterSalt) {
  if (masterKey.length !== 16) throw new RangeError('SRTP master key must be 16 bytes');
  if (masterSalt.length !== 14) throw new RangeError('SRTP master salt must be 14 bytes');
  return {
    encryptionKey: deriveSessionKey(masterKey, masterSalt, 0x00, 16),
    authKey: deriveSessionKey(masterKey, masterSalt, 0x01, 20),
    salt: deriveSessionKey(masterKey, masterSalt, 0x02, 14),
    rtcpEncryptionKey: deriveSessionKey(masterKey, masterSalt, 0x03, 16),
    rtcpAuthKey: deriveSessionKey(masterKey, masterSalt, 0x04, 20),
    rtcpSalt: deriveSessionKey(masterKey, masterSalt, 0x05, 14),
  };
}

function srtpIv(salt, ssrc, packetIndex) {
  const iv = Buffer.alloc(16);
  salt.copy(iv, 0, 0, 14);
  iv[4] ^= (ssrc >>> 24) & 0xff;
  iv[5] ^= (ssrc >>> 16) & 0xff;
  iv[6] ^= (ssrc >>> 8) & 0xff;
  iv[7] ^= ssrc & 0xff;
  const index = BigInt(packetIndex);
  for (let i = 0; i < 6; i++) {
    iv[8 + i] ^= Number((index >> BigInt((5 - i) * 8)) & 0xffn);
  }
  return iv;
}

function aesCtrCrypt(key, iv, data) {
  const cipher = createCipheriv('aes-128-ctr', key, iv);
  return Buffer.concat([cipher.update(data), cipher.final()]);
}

export function rtpHeaderLength(buffer) {
  if (buffer.length < 12) throw new RangeError('short RTP packet');
  const csrcCount = buffer[0] & 0x0f;
  const hasExtension = (buffer[0] & 0x10) !== 0;
  let length = 12 + csrcCount * 4;
  if (hasExtension) {
    if (buffer.length < length + 4) throw new RangeError('truncated RTP extension');
    const extensionWords = buffer.readUInt16BE(length + 2);
    length += 4 + extensionWords * 4;
  }
  if (length > buffer.length) throw new RangeError('RTP header overruns packet');
  return length;
}

export class ReplayWindow64 {
  constructor() {
    this.highestIndex = null;
    this.bitmap = 0n;
  }
  check(index) {
    if (this.highestIndex === null) return true;
    if (index > this.highestIndex) return true;
    const diff = this.highestIndex - index;
    if (diff >= 64) return false;
    return (this.bitmap & (1n << BigInt(diff))) === 0n;
  }
  mark(index) {
    if (this.highestIndex === null || index > this.highestIndex) {
      const shift = this.highestIndex === null ? 64 : index - this.highestIndex;
      this.bitmap = shift >= 64 ? 0n : this.bitmap << BigInt(shift);
      this.bitmap |= 1n;
      this.highestIndex = index;
      return;
    }
    const diff = this.highestIndex - index;
    if (diff < 64) this.bitmap |= 1n << BigInt(diff);
  }
  checkAndMark(index) {
    if (!this.check(index)) return false;
    this.mark(index);
    return true;
  }
}

export class SrtpContext {
  constructor(options) {
    this.keys = deriveSrtpSessionKeys(options.masterKey, options.masterSalt);
    this.sendRocBySsrc = new Map();
    this.sendHighestSeqBySsrc = new Map();
    this.recvStateBySsrc = new Map();
    this.srtcpIndex = options.srtcpIndex ?? 1;
    this.recvSrtcpIndexBySsrc = new Map();
    this.stats = {
      protectedPackets: 0,
      unprotectedPackets: 0,
      authFailures: 0,
      replayDrops: 0,
      rtcpProtected: 0,
      rtcpUnprotected: 0,
      rocRollovers: 0,
    };
  }
  senderPacketIndex(ssrc, sequenceNumber) {
    let roc = this.sendRocBySsrc.get(ssrc) || 0;
    const highest = this.sendHighestSeqBySsrc.get(ssrc);
    if (highest !== undefined && sequenceNumber < highest - 32768) {
      roc = (roc + 1) >>> 0;
      this.stats.rocRollovers++;
    }
    if (highest === undefined || sequenceNumber > highest || sequenceNumber < highest - 32768) {
      this.sendHighestSeqBySsrc.set(ssrc, sequenceNumber);
    }
    this.sendRocBySsrc.set(ssrc, roc);
    return roc * 65536 + sequenceNumber;
  }
  estimateReceiverIndex(ssrc, sequenceNumber) {
    const state = this.recvStateBySsrc.get(ssrc);
    if (!state) return { index: sequenceNumber, roc: 0 };
    const roc = state.roc;
    const highestSeq = state.highestSeq;
    let candidateRoc = roc;
    if (highestSeq < 32768 && sequenceNumber > highestSeq + 32768) candidateRoc = Math.max(0, roc - 1);
    else if (highestSeq >= 32768 && sequenceNumber < highestSeq - 32768) candidateRoc = roc + 1;
    return { index: candidateRoc * 65536 + sequenceNumber, roc: candidateRoc };
  }
  protectRtp(plainPacket) {
    const headerLength = rtpHeaderLength(plainPacket);
    const sequenceNumber = plainPacket.readUInt16BE(2);
    const ssrc = plainPacket.readUInt32BE(8) >>> 0;
    const packetIndex = this.senderPacketIndex(ssrc, sequenceNumber);
    const roc = Math.floor(packetIndex / 65536);
    const header = Buffer.from(plainPacket.subarray(0, headerLength));
    const payload = plainPacket.subarray(headerLength);
    const paddingLength = (plainPacket[0] & 0x20) !== 0 ? payload[payload.length - 1] : 0;
    const encryptLength = payload.length - paddingLength;
    const iv = srtpIv(this.keys.salt, ssrc, packetIndex);
    const encrypted = aesCtrCrypt(this.keys.encryptionKey, iv, payload.subarray(0, encryptLength));
    const body = Buffer.concat([header, encrypted, payload.subarray(encryptLength)]);
    const rocBuffer = Buffer.alloc(4);
    rocBuffer.writeUInt32BE(roc >>> 0, 0);
    const tag = createHmac('sha1', this.keys.authKey).update(body).update(rocBuffer).digest().subarray(0, SRTP_AUTH_TAG_LENGTH);
    this.stats.protectedPackets++;
    return Buffer.concat([body, tag]);
  }
  unprotectRtp(protectedPacket) {
    if (protectedPacket.length < 12 + SRTP_AUTH_TAG_LENGTH) throw new RangeError('short SRTP packet');
    const body = protectedPacket.subarray(0, protectedPacket.length - SRTP_AUTH_TAG_LENGTH);
    const tag = protectedPacket.subarray(protectedPacket.length - SRTP_AUTH_TAG_LENGTH);
    const sequenceNumber = body.readUInt16BE(2);
    const ssrc = body.readUInt32BE(8) >>> 0;
    const { index, roc } = this.estimateReceiverIndex(ssrc, sequenceNumber);
    const rocBuffer = Buffer.alloc(4);
    rocBuffer.writeUInt32BE(roc >>> 0, 0);
    const expected = createHmac('sha1', this.keys.authKey).update(body).update(rocBuffer).digest().subarray(0, SRTP_AUTH_TAG_LENGTH);
    if (!timingSafeEqual(expected, tag)) {
      this.stats.authFailures++;
      throw new Error('SRTP authentication failed');
    }
    let state = this.recvStateBySsrc.get(ssrc);
    if (!state) {
      state = { roc, highestSeq: sequenceNumber, replay: new ReplayWindow64() };
      this.recvStateBySsrc.set(ssrc, state);
    }
    if (!state.replay.checkAndMark(index)) {
      this.stats.replayDrops++;
      throw new Error('SRTP replay detected');
    }
    if (index >= state.roc * 65536 + state.highestSeq) {
      state.roc = roc;
      state.highestSeq = sequenceNumber;
    }
    const headerLength = rtpHeaderLength(body);
    const header = Buffer.from(body.subarray(0, headerLength));
    const payload = body.subarray(headerLength);
    const paddingLength = (body[0] & 0x20) !== 0 && payload.length > 0 ? payload[payload.length - 1] : 0;
    const decryptLength = Math.max(0, payload.length - paddingLength);
    const iv = srtpIv(this.keys.salt, ssrc, index);
    const decrypted = aesCtrCrypt(this.keys.encryptionKey, iv, payload.subarray(0, decryptLength));
    this.stats.unprotectedPackets++;
    return Buffer.concat([header, decrypted, payload.subarray(decryptLength)]);
  }
  protectRtcp(plainPacket) {
    if (plainPacket.length < 8) throw new RangeError('short RTCP packet');
    const ssrc = plainPacket.readUInt32BE(4) >>> 0;
    const index = this.srtcpIndex++;
    const header = Buffer.from(plainPacket.subarray(0, 8));
    const payload = plainPacket.subarray(8);
    const iv = srtpIv(this.keys.rtcpSalt, ssrc, index);
    const encrypted = aesCtrCrypt(this.keys.rtcpEncryptionKey, iv, payload);
    const indexWord = Buffer.alloc(4);
    indexWord.writeUInt32BE((0x80000000 | (index & 0x7fffffff)) >>> 0, 0);
    const body = Buffer.concat([header, encrypted, indexWord]);
    const tag = createHmac('sha1', this.keys.rtcpAuthKey).update(body).digest().subarray(0, SRTCP_AUTH_TAG_LENGTH);
    this.stats.rtcpProtected++;
    return Buffer.concat([body, tag]);
  }
  unprotectRtcp(protectedPacket) {
    if (protectedPacket.length < 8 + 4 + SRTCP_AUTH_TAG_LENGTH) throw new RangeError('short SRTCP packet');
    const body = protectedPacket.subarray(0, protectedPacket.length - SRTCP_AUTH_TAG_LENGTH);
    const tag = protectedPacket.subarray(protectedPacket.length - SRTCP_AUTH_TAG_LENGTH);
    const expected = createHmac('sha1', this.keys.rtcpAuthKey).update(body).digest().subarray(0, SRTCP_AUTH_TAG_LENGTH);
    if (!timingSafeEqual(expected, tag)) {
      this.stats.authFailures++;
      throw new Error('SRTCP authentication failed');
    }
    const ssrc = body.readUInt32BE(4) >>> 0;
    const indexWord = body.readUInt32BE(body.length - 4) >>> 0;
    const encryptedFlag = (indexWord & 0x80000000) !== 0;
    const index = indexWord & 0x7fffffff;
    const lastIndex = this.recvSrtcpIndexBySsrc.get(ssrc) || 0;
    if (index <= lastIndex && lastIndex - index > 1024) {
      this.stats.replayDrops++;
      throw new Error('SRTCP replay detected');
    }
    if (index > lastIndex) this.recvSrtcpIndexBySsrc.set(ssrc, index);
    const header = Buffer.from(body.subarray(0, 8));
    const payload = body.subarray(8, body.length - 4);
    if (!encryptedFlag) {
      this.stats.rtcpUnprotected++;
      return Buffer.concat([header, payload]);
    }
    const iv = srtpIv(this.keys.rtcpSalt, ssrc, index);
    const decrypted = aesCtrCrypt(this.keys.rtcpEncryptionKey, iv, payload);
    this.stats.rtcpUnprotected++;
    return Buffer.concat([header, decrypted]);
  }
}

export function isRtpPacket(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return false;
  if ((buffer[0] & 0xc0) !== 0x80) return false;
  const payloadType = buffer[1] & 0x7f;
  return payloadType < 64 || payloadType >= 96;
}

export function isRtcpPacket(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) return false;
  if ((buffer[0] & 0xc0) !== 0x80) return false;
  const packetType = buffer[1];
  return packetType >= 192 && packetType <= 223;
}

export function demuxPacket(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) return 'unknown';
  const first = buffer[0];
  if (first >= 0x40 && first <= 0x7f && buffer.length >= 4) {
    const channel = buffer.readUInt16BE(0);
    if (channel >= 0x4000 && channel <= 0x7fff) return 'turn-channel';
  }
  if ((first & 0xc0) === 0 && buffer.length >= 20 && buffer.readUInt32BE(4) === 0x2112a442) return 'stun';
  if (first >= 20 && first <= 63) return 'dtls';
  if ((first & 0xc0) === 0x80) {
    if (isRtcpPacket(buffer)) return 'rtcp';
    return 'rtp';
  }
  return 'unknown';
}
