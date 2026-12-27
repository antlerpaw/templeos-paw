import {
  createHash,
  createHmac,
  createECDH,
  generateKeyPairSync,
  sign as cryptoSign,
  verify as cryptoVerify,
  createCipheriv,
  createDecipheriv,
  timingSafeEqual,
  createPublicKey,
} from 'node:crypto';
import { ByteWriter, ByteReader, colonHex, parseColonHex } from './bytes.mjs';

export const DTLS_CONTENT = { CHANGE_CIPHER_SPEC: 20, ALERT: 21, HANDSHAKE: 22, APPLICATION_DATA: 23 };
export const DTLS_HANDSHAKE = {
  HELLO_REQUEST: 0,
  CLIENT_HELLO: 1,
  SERVER_HELLO: 2,
  HELLO_VERIFY_REQUEST: 3,
  CERTIFICATE: 11,
  SERVER_KEY_EXCHANGE: 12,
  CERTIFICATE_REQUEST: 13,
  SERVER_HELLO_DONE: 14,
  CERTIFICATE_VERIFY: 15,
  CLIENT_KEY_EXCHANGE: 16,
  FINISHED: 20,
};
export const DTLS_VERSION = 0xfefd;
export const CIPHER_SUITE = 0xc02f;
export const SRTP_PROTECTION_PROFILE = 0x0001;

export function isDtlsPacket(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 13) return false;
  const type = buffer[0];
  if (type < 20 || type > 63) return false;
  const version = buffer.readUInt16BE(1);
  return version === 0xfefd || version === 0xfeff;
}

export function encodeDtlsRecord(options) {
  const writer = new ByteWriter();
  writer.u8(options.contentType);
  writer.u16(options.version ?? DTLS_VERSION);
  writer.u16(options.epoch ?? 0);
  writer.u48(BigInt(options.sequence ?? 0));
  writer.u16(options.fragment.length);
  writer.bytes(options.fragment);
  return writer.toBuffer();
}

export function decodeDtlsRecords(buffer) {
  const records = [];
  let offset = 0;
  while (offset + 13 <= buffer.length) {
    const contentType = buffer[offset];
    const version = buffer.readUInt16BE(offset + 1);
    const epoch = buffer.readUInt16BE(offset + 3);
    let sequence = 0n;
    for (let i = 0; i < 6; i++) sequence = (sequence << 8n) | BigInt(buffer[offset + 5 + i]);
    const length = buffer.readUInt16BE(offset + 11);
    if (offset + 13 + length > buffer.length) throw new RangeError('truncated DTLS record');
    const fragment = Buffer.from(buffer.subarray(offset + 13, offset + 13 + length));
    records.push({ contentType, version, epoch, sequence: Number(sequence), fragment });
    offset += 13 + length;
  }
  if (offset !== buffer.length) throw new RangeError('trailing bytes in DTLS datagram');
  return records;
}

export function encodeHandshakeMessage(type, messageSeq, body) {
  const writer = new ByteWriter();
  writer.u8(type);
  writer.u24(body.length);
  writer.u16(messageSeq);
  writer.u24(0);
  writer.u24(body.length);
  writer.bytes(body);
  return writer.toBuffer();
}

export function decodeHandshakeMessage(fragment) {
  if (fragment.length < 12) throw new RangeError('short handshake message');
  const reader = new ByteReader(fragment);
  const type = reader.u8();
  const length = reader.u24();
  const messageSeq = reader.u16();
  const fragmentOffset = reader.u24();
  const fragmentLength = reader.u24();
  const body = reader.rest();
  if (body.length < fragmentLength) throw new RangeError('truncated handshake fragment');
  return { type, length, messageSeq, fragmentOffset, fragmentLength, body: body.subarray(0, fragmentLength) };
}

export function splitHandshakeFlight(fragment) {
  const messages = [];
  let offset = 0;
  while (offset < fragment.length) {
    if (offset + 12 > fragment.length) throw new RangeError('short handshake in flight');
    const fragmentLength = (fragment[offset + 9] << 16) | (fragment[offset + 10] << 8) | fragment[offset + 11];
    const total = 12 + fragmentLength;
    messages.push(decodeHandshakeMessage(fragment.subarray(offset, offset + total)));
    offset += total;
  }
  return messages;
}

function pHash(secret, seed, length) {
  const out = [];
  let produced = 0;
  let a = createHmac('sha256', secret).update(seed).digest();
  while (produced < length) {
    const block = createHmac('sha256', secret).update(Buffer.concat([a, seed])).digest();
    out.push(block);
    produced += block.length;
    a = createHmac('sha256', secret).update(a).digest();
  }
  return Buffer.concat(out).subarray(0, length);
}

export function tlsPrf(secret, label, seed, length) {
  return pHash(secret, Buffer.concat([Buffer.from(label, 'utf8'), seed]), length);
}

export function makeCertificate(rng, commonName = 'net17') {
  const signing = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const ecdh = createECDH('prime256v1');
  const ecdhPublic = ecdh.generateKeys();
  const signingPublicDer = signing.publicKey.export({ type: 'spki', format: 'der' });
  const bodyWriter = new ByteWriter();
  bodyWriter.string('NET17CERT1');
  bodyWriter.lengthPrefixedString(commonName);
  bodyWriter.u16(signingPublicDer.length);
  bodyWriter.bytes(signingPublicDer);
  bodyWriter.u16(ecdhPublic.length);
  bodyWriter.bytes(ecdhPublic);
  bodyWriter.bytes(rng.nextBytes(8));
  const der = bodyWriter.toBuffer();
  const digest = createHash('sha256').update(der).digest();
  return {
    der,
    fingerprint: `sha-256 ${colonHex(digest)}`,
    fingerprintDigest: digest,
    signingPrivateKey: signing.privateKey,
    signingPublicKey: signing.publicKey,
    ecdh,
    ecdhPublic,
    commonName,
  };
}

export function parseCertificate(der) {
  const reader = new ByteReader(der);
  const magic = reader.string(10);
  if (magic !== 'NET17CERT1') throw new RangeError('unknown certificate format');
  const commonName = reader.lengthPrefixedString();
  const signingPublicDer = reader.bytes(reader.u16());
  const ecdhPublic = reader.bytes(reader.u16());
  const serial = reader.rest();
  const digest = createHash('sha256').update(der).digest();
  return { der, commonName, signingPublicDer, ecdhPublic, serial, fingerprint: `sha-256 ${colonHex(digest)}`, fingerprintDigest: digest };
}

export function fingerprintMatches(expectedFingerprint, certificateDer) {
  const expected = parseColonHex(String(expectedFingerprint).replace(/^sha-256\s+/i, ''));
  const actual = createHash('sha256').update(certificateDer).digest();
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

class ReplayWindow {
  constructor(size = 64) {
    this.size = size;
    this.highest = -1;
    this.bitmap = 0n;
  }
  checkAndMark(sequence) {
    if (sequence > this.highest) {
      const shift = sequence - this.highest;
      this.bitmap = shift >= this.size ? 0n : this.bitmap << BigInt(shift);
      this.bitmap |= 1n;
      this.highest = sequence;
      return true;
    }
    const diff = this.highest - sequence;
    if (diff >= this.size) return false;
    const bit = 1n << BigInt(diff);
    if (this.bitmap & bit) return false;
    this.bitmap |= bit;
    return true;
  }
}

export class DtlsEndpoint {
  constructor(options) {
    this.role = options.role;
    if (this.role !== 'client' && this.role !== 'server') throw new RangeError('DTLS role must be client or server');
    this.rng = options.rng;
    this.certificate = options.certificate;
    this.expectedRemoteFingerprint = options.expectedRemoteFingerprint || null;
    this.send = options.send || (() => {});
    this.onConnected = options.onConnected || (() => {});
    this.onApplicationData = options.onApplicationData || (() => {});
    this.onError = options.onError || (() => {});
    this.state = 'new';
    this.messageSeq = 0;
    this.recordSeq = { 0: 0, 1: 0 };
    this.transcript = [];
    this.clientRandom = null;
    this.serverRandom = null;
    this.cookie = null;
    this.cookieSecret = options.cookieSecret || this.rng.nextBytes(16);
    this.remoteCertificate = null;
    this.remoteEcdhPublic = null;
    this.masterSecret = null;
    this.keyBlock = null;
    this.srtpExporter = null;
    this.lastFlight = null;
    this.lastFlightAtMs = null;
    this.retransmitCount = 0;
    this.replayWindow = new ReplayWindow(64);
    this.stats = { recordsSent: 0, recordsReceived: 0, appDataSent: 0, appDataReceived: 0, retransmits: 0, alerts: 0, handshakeMessages: 0 };
    this.closed = false;
    this.seenHandshake = new Set();
    this.nextHandshakeSeq = this.role === 'client' ? 0 : null;
    this.bufferedHandshake = new Map();
  }
  setState(state) {
    this.state = state;
  }
  transcriptHash() {
    return createHash('sha256').update(Buffer.concat(this.transcript)).digest();
  }
  recordTranscript(handshakeBytes) {
    this.transcript.push(Buffer.from(handshakeBytes));
  }
  sendRecord(contentType, epoch, fragment) {
    const sequence = this.recordSeq[epoch]++;
    const record = encodeDtlsRecord({ contentType, epoch, sequence, fragment });
    this.stats.recordsSent++;
    this.send(record);
    return record;
  }
  sendFlight(records, nowMs) {
    this.lastFlight = records;
    this.lastFlightAtMs = nowMs;
    for (const record of records) {
      this.stats.recordsSent++;
      this.send(record);
    }
  }
  buildRecord(contentType, epoch, fragment) {
    const sequence = this.recordSeq[epoch]++;
    return encodeDtlsRecord({ contentType, epoch, sequence, fragment });
  }
  start(nowMs) {
    if (this.role !== 'client') {
      this.setState('waiting-client-hello');
      return;
    }
    this.clientRandom = this.rng.nextBytes(32);
    this.sendClientHello(nowMs, null);
  }
  sendClientHello(nowMs, cookie) {
    const body = new ByteWriter();
    body.u16(DTLS_VERSION);
    body.bytes(this.clientRandom);
    body.u8(0);
    if (cookie) {
      body.u8(cookie.length);
      body.bytes(cookie);
    } else {
      body.u8(0);
    }
    body.u16(2);
    body.u16(CIPHER_SUITE);
    body.u8(1);
    body.u8(0);
    const extensions = new ByteWriter();
    extensions.u16(14);
    extensions.u16(4);
    extensions.u16(2);
    extensions.u16(SRTP_PROTECTION_PROFILE);
    extensions.u16(10);
    extensions.u16(6);
    extensions.u16(4);
    extensions.u16(0x0403);
    extensions.u16(0x0804);
    const extBytes = extensions.toBuffer();
    body.u16(extBytes.length);
    body.bytes(extBytes);
    const message = encodeHandshakeMessage(DTLS_HANDSHAKE.CLIENT_HELLO, this.messageSeq++, body.toBuffer());
    if (!cookie) this.recordTranscript(message);
    else this.transcript = [message];
    this.setState(cookie ? 'waiting-server-hello' : 'waiting-hello-verify');
    const record = this.buildRecord(DTLS_CONTENT.HANDSHAKE, 0, message);
    this.sendFlight([record], nowMs);
  }
  makeCookie(clientHelloBody, sourceKey = '') {
    return createHmac('sha256', this.cookieSecret).update(sourceKey).update(clientHelloBody.subarray(0, 34)).digest().subarray(0, 16);
  }
  handlePacket(buffer, nowMs, sourceKey = '') {
    let records;
    try {
      records = decodeDtlsRecords(buffer);
    } catch (error) {
      this.fail(error);
      return { handled: false, error: error.message };
    }
    for (const record of records) {
      this.stats.recordsReceived++;
      try {
        this.handleRecord(record, nowMs, sourceKey);
      } catch (error) {
        this.fail(error);
        return { handled: false, error: error.message };
      }
    }
    return { handled: true, state: this.state };
  }
  fail(error) {
    this.setState('failed');
    this.stats.alerts++;
    this.onError(error);
  }
  handleRecord(record, nowMs, sourceKey) {
    if (record.contentType === DTLS_CONTENT.APPLICATION_DATA) {
      const plaintext = this.unprotectApplicationData(record);
      if (plaintext === null) return;
      this.stats.appDataReceived++;
      this.onApplicationData(plaintext);
      return;
    }
    if (record.contentType === DTLS_CONTENT.ALERT) {
      const plain = record.epoch === 1 ? this.unprotectEpoch1(record) : record.fragment;
      if (plain === null) return;
      const level = plain[0];
      const description = plain[1];
      if (description === 0) {
        this.closed = true;
        this.setState('closed');
      } else {
        throw new Error(`DTLS alert level=${level} description=${description}`);
      }
      return;
    }
    if (record.contentType === DTLS_CONTENT.CHANGE_CIPHER_SPEC) {
      this.remoteCipherSpec = true;
      return;
    }
    if (record.contentType !== DTLS_CONTENT.HANDSHAKE) throw new Error(`unknown DTLS content type ${record.contentType}`);
    if (record.epoch === 1) {
      const plaintext = this.unprotectEpoch1(record);
      if (plaintext === null) {
        if (this.state === 'connected' && this.lastFlight) for (const r of this.lastFlight) this.send(r);
        return;
      }
      const messages = splitHandshakeFlight(plaintext);
      for (const message of messages) this.handleHandshake(message, nowMs, sourceKey, true);
      return;
    }
    const messages = splitHandshakeFlight(record.fragment);
    for (const message of messages) this.handleHandshake(message, nowMs, sourceKey, false);
  }
  handleHandshake(message, nowMs, sourceKey, encrypted) {
    const dedupKey = `${message.type}:${message.messageSeq}`;
    if (this.seenHandshake.has(dedupKey)) {
      if (message.type === DTLS_HANDSHAKE.FINISHED && this.state === 'connected' && this.lastFlight) {
        for (const record of this.lastFlight) this.send(record);
      }
      return;
    }
    this.seenHandshake.add(dedupKey);
    this.stats.handshakeMessages++;
    const unordered =
      message.type === DTLS_HANDSHAKE.HELLO_VERIFY_REQUEST || message.type === DTLS_HANDSHAKE.CLIENT_HELLO;
    if (!unordered && this.nextHandshakeSeq !== null && message.messageSeq > this.nextHandshakeSeq) {
      this.bufferedHandshake.set(message.messageSeq, { message, nowMs, sourceKey, encrypted });
      return;
    }
    this.processHandshake(message, nowMs, sourceKey, encrypted);
    if (!unordered && this.nextHandshakeSeq !== null) {
      this.nextHandshakeSeq = message.messageSeq + 1;
      while (this.bufferedHandshake.has(this.nextHandshakeSeq)) {
        const buffered = this.bufferedHandshake.get(this.nextHandshakeSeq);
        this.bufferedHandshake.delete(this.nextHandshakeSeq);
        this.processHandshake(buffered.message, buffered.nowMs, buffered.sourceKey, buffered.encrypted);
        this.nextHandshakeSeq = buffered.message.messageSeq + 1;
      }
    }
  }
  processHandshake(message, nowMs, sourceKey, encrypted) {
    if (this.role === 'server') this.handleServerHandshake(message, nowMs, sourceKey, encrypted);
    else this.handleClientHandshake(message, nowMs, encrypted);
  }
  handleServerHandshake(message, nowMs, sourceKey, encrypted) {
    if (message.type === DTLS_HANDSHAKE.CLIENT_HELLO) {
      const reader = new ByteReader(message.body);
      reader.u16();
      this.clientRandom = reader.bytes(32);
      const sessionIdLength = reader.u8();
      reader.skip(sessionIdLength);
      const cookieLength = reader.u8();
      const cookie = cookieLength ? reader.bytes(cookieLength) : null;
      const expectedCookie = this.makeCookie(message.body, sourceKey);
      if (!cookie || !timingSafeEqual(cookie, expectedCookie)) {
        const body = new ByteWriter();
        body.u16(DTLS_VERSION);
        body.u8(expectedCookie.length);
        body.bytes(expectedCookie);
        const verify = encodeHandshakeMessage(DTLS_HANDSHAKE.HELLO_VERIFY_REQUEST, 0, body.toBuffer());
        const record = this.buildRecord(DTLS_CONTENT.HANDSHAKE, 0, verify);
        this.sendFlight([record], nowMs);
        this.setState('waiting-client-hello-cookie');
        return;
      }
      this.transcript = [encodeHandshakeMessage(message.type, message.messageSeq, message.body)];
      this.nextHandshakeSeq = message.messageSeq + 1;
      this.serverRandom = this.rng.nextBytes(32);
      this.sendServerFlight(nowMs);
      return;
    }
    if (message.type === DTLS_HANDSHAKE.CERTIFICATE) {
      this.acceptRemoteCertificate(message);
      return;
    }
    if (message.type === DTLS_HANDSHAKE.CLIENT_KEY_EXCHANGE) {
      const reader = new ByteReader(message.body);
      this.remoteEcdhPublic = reader.bytes(reader.u16());
      this.recordTranscript(encodeHandshakeMessage(message.type, message.messageSeq, message.body));
      this.deriveKeys();
      return;
    }
    if (message.type === DTLS_HANDSHAKE.FINISHED) {
      if (!encrypted) throw new Error('Finished must be encrypted');
      this.verifyFinished(message, 'client finished');
      this.recordTranscript(encodeHandshakeMessage(message.type, message.messageSeq, message.body));
      this.sendServerFinished(nowMs);
      this.setState('connected');
      this.onConnected(this.srtpExporter);
      return;
    }
    throw new Error(`unexpected handshake type ${message.type} for server`);
  }
  handleClientHandshake(message, nowMs, encrypted) {
    if (message.type === DTLS_HANDSHAKE.HELLO_VERIFY_REQUEST) {
      const reader = new ByteReader(message.body);
      reader.u16();
      const cookie = reader.bytes(reader.u8());
      this.cookie = cookie;
      this.messageSeq = 1;
      this.sendClientHello(nowMs, cookie);
      return;
    }
    if (message.type === DTLS_HANDSHAKE.SERVER_HELLO) {
      const reader = new ByteReader(message.body);
      reader.u16();
      this.serverRandom = reader.bytes(32);
      const sessionIdLength = reader.u8();
      reader.skip(sessionIdLength);
      const cipher = reader.u16();
      if (cipher !== CIPHER_SUITE) throw new Error(`unsupported cipher suite ${cipher}`);
      this.recordTranscript(encodeHandshakeMessage(message.type, message.messageSeq, message.body));
      this.setState('waiting-server-certificate');
      return;
    }
    if (message.type === DTLS_HANDSHAKE.CERTIFICATE) {
      this.acceptRemoteCertificate(message);
      return;
    }
    if (message.type === DTLS_HANDSHAKE.SERVER_KEY_EXCHANGE) {
      const reader = new ByteReader(message.body);
      const curveType = reader.u8();
      const namedCurve = reader.u16();
      if (curveType !== 3 || namedCurve !== 23) throw new Error('unsupported ECDHE curve');
      this.remoteEcdhPublic = reader.bytes(reader.u8());
      const signatureLength = reader.u16();
      const signature = reader.bytes(signatureLength);
      const signedData = Buffer.concat([this.clientRandom, this.serverRandom, message.body.subarray(0, 4 + this.remoteEcdhPublic.length)]);
      const publicKey = this.remoteCertificate.signingPublicKeyObject;
      if (!publicKey) throw new Error('missing remote signing key');
      const valid = cryptoVerify('sha256', signedData, publicKey, signature);
      if (!valid) throw new Error('ServerKeyExchange signature invalid');
      this.recordTranscript(encodeHandshakeMessage(message.type, message.messageSeq, message.body));
      return;
    }
    if (message.type === DTLS_HANDSHAKE.SERVER_HELLO_DONE) {
      this.recordTranscript(encodeHandshakeMessage(message.type, message.messageSeq, message.body));
      this.sendClientFlight(nowMs);
      return;
    }
    if (message.type === DTLS_HANDSHAKE.FINISHED) {
      if (!encrypted) throw new Error('Finished must be encrypted');
      this.verifyFinished(message, 'server finished');
      this.setState('connected');
      this.onConnected(this.srtpExporter);
      return;
    }
    throw new Error(`unexpected handshake type ${message.type} for client`);
  }
  acceptRemoteCertificate(message) {
    const reader = new ByteReader(message.body);
    const totalLength = reader.u24();
    const certLength = reader.u24();
    const der = reader.bytes(certLength);
    if (totalLength !== certLength + 3) throw new Error('bad certificate list length');
    if (this.expectedRemoteFingerprint && !fingerprintMatches(this.expectedRemoteFingerprint, der)) {
      throw new Error('remote certificate fingerprint mismatch');
    }
    const parsed = parseCertificate(der);
    parsed.signingPublicKeyObject = signingKeyFromDer(parsed.signingPublicDer);
    this.remoteCertificate = parsed;
    this.recordTranscript(encodeHandshakeMessage(message.type, message.messageSeq, message.body));
  }
  sendServerFlight(nowMs) {
    const records = [];
    const helloBody = new ByteWriter();
    helloBody.u16(DTLS_VERSION);
    helloBody.bytes(this.serverRandom);
    helloBody.u8(0);
    helloBody.u16(CIPHER_SUITE);
    helloBody.u8(0);
    const extensions = new ByteWriter();
    extensions.u16(14);
    extensions.u16(2);
    extensions.u16(SRTP_PROTECTION_PROFILE);
    const extBytes = extensions.toBuffer();
    helloBody.u16(extBytes.length);
    helloBody.bytes(extBytes);
    const serverHello = encodeHandshakeMessage(DTLS_HANDSHAKE.SERVER_HELLO, this.messageSeq++, helloBody.toBuffer());
    this.recordTranscript(serverHello);
    records.push(this.buildRecord(DTLS_CONTENT.HANDSHAKE, 0, serverHello));
    const certMessage = this.buildCertificateMessage();
    this.recordTranscript(certMessage);
    records.push(this.buildRecord(DTLS_CONTENT.HANDSHAKE, 0, certMessage));
    const skeBody = new ByteWriter();
    skeBody.u8(3);
    skeBody.u16(23);
    skeBody.u8(this.certificate.ecdhPublic.length);
    skeBody.bytes(this.certificate.ecdhPublic);
    const params = skeBody.toBuffer();
    const signedData = Buffer.concat([this.clientRandom, this.serverRandom, params]);
    const signature = cryptoSign('sha256', signedData, this.certificate.signingPrivateKey);
    skeBody.u16(signature.length);
    skeBody.bytes(signature);
    const ske = encodeHandshakeMessage(DTLS_HANDSHAKE.SERVER_KEY_EXCHANGE, this.messageSeq++, skeBody.toBuffer());
    this.recordTranscript(ske);
    records.push(this.buildRecord(DTLS_CONTENT.HANDSHAKE, 0, ske));
    const done = encodeHandshakeMessage(DTLS_HANDSHAKE.SERVER_HELLO_DONE, this.messageSeq++, Buffer.alloc(0));
    this.recordTranscript(done);
    records.push(this.buildRecord(DTLS_CONTENT.HANDSHAKE, 0, done));
    this.setState('waiting-client-flight');
    this.sendFlight(records, nowMs);
  }
  buildCertificateMessage() {
    const body = new ByteWriter();
    body.u24(this.certificate.der.length + 3);
    body.u24(this.certificate.der.length);
    body.bytes(this.certificate.der);
    return encodeHandshakeMessage(DTLS_HANDSHAKE.CERTIFICATE, this.messageSeq++, body.toBuffer());
  }
  sendClientFlight(nowMs) {
    const records = [];
    const certMessage = this.buildCertificateMessage();
    this.recordTranscript(certMessage);
    records.push(this.buildRecord(DTLS_CONTENT.HANDSHAKE, 0, certMessage));
    const ckeBody = new ByteWriter();
    ckeBody.u16(this.certificate.ecdhPublic.length);
    ckeBody.bytes(this.certificate.ecdhPublic);
    const cke = encodeHandshakeMessage(DTLS_HANDSHAKE.CLIENT_KEY_EXCHANGE, this.messageSeq++, ckeBody.toBuffer());
    this.recordTranscript(cke);
    records.push(this.buildRecord(DTLS_CONTENT.HANDSHAKE, 0, cke));
    this.deriveKeys();
    records.push(this.buildRecord(DTLS_CONTENT.CHANGE_CIPHER_SPEC, 0, Buffer.from([1])));
    const finished = this.buildFinishedMessage('client finished');
    this.recordTranscript(finished);
    records.push(this.buildRecord(DTLS_CONTENT.HANDSHAKE, 1, this.protectEpoch1(finished, this.recordSeq[1])));
    this.setState('waiting-server-finished');
    this.sendFlight(records, nowMs);
  }
  sendServerFinished(nowMs) {
    const records = [];
    records.push(this.buildRecord(DTLS_CONTENT.CHANGE_CIPHER_SPEC, 0, Buffer.from([1])));
    const finished = this.buildFinishedMessage('server finished');
    records.push(this.buildRecord(DTLS_CONTENT.HANDSHAKE, 1, this.protectEpoch1(finished, this.recordSeq[1])));
    this.sendFlight(records, nowMs);
  }
  buildFinishedMessage(label) {
    const verifyData = tlsPrf(this.masterSecret, label, this.transcriptHash(), 12);
    return encodeHandshakeMessage(DTLS_HANDSHAKE.FINISHED, this.messageSeq++, verifyData);
  }
  verifyFinished(message, label) {
    if (!this.masterSecret) throw new Error('Finished before key derivation');
    const expected = tlsPrf(this.masterSecret, label, this.transcriptHash(), 12);
    if (message.body.length !== 12 || !timingSafeEqual(expected, message.body)) {
      throw new Error(`${label} verify_data mismatch`);
    }
  }
  deriveKeys() {
    if (this.masterSecret) return;
    if (!this.remoteEcdhPublic) throw new Error('missing remote ECDH public key');
    const premaster = this.certificate.ecdh.computeSecret(this.remoteEcdhPublic);
    const seed = Buffer.concat([this.clientRandom, this.serverRandom]);
    this.masterSecret = tlsPrf(premaster, 'master secret', seed, 48);
    const keySeed = Buffer.concat([this.serverRandom, this.clientRandom]);
    this.keyBlock = tlsPrf(this.masterSecret, 'key expansion', keySeed, 128);
    this.srtpExporter = tlsPrf(this.masterSecret, 'EXTRACTOR-dtls_srtp', Buffer.concat([this.clientRandom, this.serverRandom]), 60);
    this.writeKeys = this.sliceKeys(this.role === 'client');
    this.readKeys = this.sliceKeys(this.role !== 'client');
  }
  sliceKeys(isClientSide) {
    const kb = this.keyBlock;
    const clientMac = kb.subarray(0, 32);
    const serverMac = kb.subarray(32, 64);
    const clientKey = kb.subarray(64, 80);
    const serverKey = kb.subarray(80, 96);
    const clientIv = kb.subarray(96, 108);
    const serverIv = kb.subarray(108, 120);
    if (isClientSide) return { mac: clientMac, key: clientKey, iv: clientIv };
    return { mac: serverMac, key: serverKey, iv: serverIv };
  }
  protectEpoch1(plaintext, sequence) {
    const nonce = Buffer.from(this.writeKeys.iv);
    nonce.writeUInt32BE((nonce.readUInt32BE(8) ^ sequence) >>> 0, 8);
    const cipher = createCipheriv('aes-128-gcm', this.writeKeys.key, nonce);
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    return Buffer.concat([ciphertext, cipher.getAuthTag()]);
  }
  unprotectEpoch1(record) {
    if (!this.readKeys) throw new Error('epoch 1 record before keys');
    if (!this.replayWindow.checkAndMark(record.sequence)) return null;
    const nonce = Buffer.from(this.readKeys.iv);
    nonce.writeUInt32BE((nonce.readUInt32BE(8) ^ record.sequence) >>> 0, 8);
    const tag = record.fragment.subarray(record.fragment.length - 16);
    const ciphertext = record.fragment.subarray(0, record.fragment.length - 16);
    const decipher = createDecipheriv('aes-128-gcm', this.readKeys.key, nonce);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  }
  sendApplicationData(data) {
    if (this.state !== 'connected') throw new Error(`cannot send app data in state ${this.state}`);
    const sequence = this.recordSeq[1];
    const fragment = this.protectEpoch1(Buffer.from(data), sequence);
    const record = this.buildRecord(DTLS_CONTENT.APPLICATION_DATA, 1, fragment);
    this.stats.recordsSent++;
    this.stats.appDataSent++;
    this.send(record);
    return record;
  }
  unprotectApplicationData(record) {
    if (record.epoch !== 1) throw new Error('application data must use epoch 1');
    return this.unprotectEpoch1(record);
  }
  tick(nowMs) {
    if (this.state === 'connected' || this.state === 'closed' || this.state === 'failed') return 0;
    if (!this.lastFlight || this.lastFlightAtMs === null) return 0;
    const timeout = Math.min(1000 * 2 ** this.retransmitCount, 8000);
    if (nowMs - this.lastFlightAtMs < timeout) return 0;
    this.retransmitCount++;
    this.stats.retransmits++;
    this.lastFlightAtMs = nowMs;
    for (const record of this.lastFlight) this.send(record);
    return this.lastFlight.length;
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    if (this.state === 'connected') {
      const sequence = this.recordSeq[1];
      const fragment = this.protectEpoch1(Buffer.from([1, 0]), sequence);
      const record = this.buildRecord(DTLS_CONTENT.ALERT, 1, fragment);
      this.send(record);
    }
    this.setState('closed');
  }
  get connected() {
    return this.state === 'connected';
  }
}

function signingKeyFromDer(der) {
  return createPublicKey({ key: der, format: 'der', type: 'spki' });
}

export function deriveSrtpMaterial(exporter, isClient) {
  if (!Buffer.isBuffer(exporter) || exporter.length < 60) throw new RangeError('SRTP exporter must be 60 bytes');
  const clientKey = exporter.subarray(0, 16);
  const serverKey = exporter.subarray(16, 32);
  const clientSalt = exporter.subarray(32, 46);
  const serverSalt = exporter.subarray(46, 60);
  if (isClient) {
    return {
      sendKey: Buffer.from(clientKey),
      sendSalt: Buffer.from(clientSalt),
      recvKey: Buffer.from(serverKey),
      recvSalt: Buffer.from(serverSalt),
    };
  }
  return {
    sendKey: Buffer.from(serverKey),
    sendSalt: Buffer.from(serverSalt),
    recvKey: Buffer.from(clientKey),
    recvSalt: Buffer.from(clientSalt),
  };
}
