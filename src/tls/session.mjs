import {
  assertBytes,
  bytesEqual,
  cloneBytes,
  concatBytes,
  fail,
} from "./bytes.mjs";
import { AeadContext } from "./chacha.mjs";
import {
  AlertDescription,
  AlertLevel,
  CIPHER_TLS_CHACHA20_POLY1305_SHA256,
  GROUP_SECP256R1,
  GROUP_X25519,
  HandshakeType,
  KeySchedule,
  SIG_ECDSA_SECP256R1_SHA256,
  SIG_ED25519,
  TLS_VERSION_1_3,
  buildCertificateMessage,
  buildCertificateVerify,
  buildClientHello,
  buildEncryptedExtensions,
  buildFinished,
  buildHelloRetryRequest,
  buildKeyUpdate,
  buildNewSessionTicket,
  buildServerHello,
  certificateVerifyContent,
  finishedVerifyData,
  negotiateAlpn,
  negotiateCipherSuite,
  nextTrafficSecret,
  parseCertificateMessage,
  parseCertificateVerify,
  parseClientHello,
  parseEncryptedExtensions,
  parseFinished,
  parseKeyUpdate,
  parseNewSessionTicket,
  parseServerHello,
  pskBinderValue,
  signatureSchemeForKeyType,
  syntheticMessageHash,
  trafficKeysFromSecret,
  verifyFinished,
} from "./handshake.mjs";
import { TranscriptHash, hmacSha256, sha256 } from "./hash.mjs";
import { asRandomSource } from "./random.mjs";
import {
  ContentType,
  HandshakeReassembler,
  encodeAlertRecord,
  encodeHandshakeRecord,
  fragmentProtected,
  protectRecord,
  splitRecords,
  unprotectRecord,
  validateRecordHeader,
} from "./record.mjs";
import { generateX25519KeyPair, x25519SharedSecret } from "./x25519.mjs";
import {
  Certificate,
  Oid,
  parseCertificate,
  signData,
  verifyCertificateChain,
  verifyData,
} from "./x509.mjs";

function aeadFromSecret(secret) {
  const keys = trafficKeysFromSecret(secret);
  return new AeadContext(keys.key, keys.iv);
}
function readHandshakeMessagesFromRecords(records, reassembler) {
  const messages = [];
  for (const record of records) {
    validateRecordHeader(record.header, false);
    if (record.header.type === ContentType.ALERT) {
      const level = record.fragment[0];
      const description = record.fragment[1];
      fail(`peer sent alert ${description} at level ${level}`, description);
    }
    if (record.header.type === ContentType.CHANGE_CIPHER_SPEC) {
      continue;
    }
    if (record.header.type !== ContentType.HANDSHAKE) {
      fail(`expected handshake record, got content type ${record.header.type}`, AlertDescription.UNEXPECTED_MESSAGE);
    }
    const produced = reassembler.push(record.fragment);
    for (const message of produced) {
      messages.push(message);
    }
  }
  return messages;
}
function handshakeTypeOf(message) {
  assertBytes(message, "handshake message");
  if (message.length < 4) {
    fail("handshake message is truncated", AlertDescription.DECODE_ERROR);
  }
  return message[0];
}
export class TlsClient {
  constructor(options = {}) {
    this.serverName = options.serverName || null;
    this.alpnProtocols = options.alpn || [];
    this.trustedRoots = options.trustedRoots || [];
    this.allowSelfSigned = Boolean(options.allowSelfSigned);
    this.verifyHostname = options.verifyHostname !== false;
    this.random = asRandomSource(options.randomSource);
    this.pskSession = options.pskSession || null;
    this.offerKeyShare = options.offerKeyShare !== false;
    this.cipherSuites = options.cipherSuites || [CIPHER_TLS_CHACHA20_POLY1305_SHA256];
    this.state = "idle";
    this.transcript = new TranscriptHash("sha256");
    this.keyPair = null;
    this.clientRandom = null;
    this.legacySessionId = null;
    this.clientHelloMessage = null;
    this.firstClientHelloMessage = null;
    this.helloRetryCount = 0;
    this.schedule = null;
    this.readAead = null;
    this.writeAead = null;
    this.readSecret = null;
    this.writeSecret = null;
    this.negotiatedAlpn = null;
    this.peerCertificates = [];
    this.pskAccepted = false;
    this.sessionTicket = null;
    this.closed = false;
    this.receivedCloseNotify = false;
    this.now = options.now || (() => Date.now());
  }
  buildClientHelloMessage(cookie = null, includeKeyShare = true) {
    this.clientRandom = this.random.bytes(32);
    this.legacySessionId = this.random.bytes(32);
    this.keyPair = generateX25519KeyPair(this.random);
    const keyShares = includeKeyShare
      ? [{ group: GROUP_X25519, keyExchange: this.keyPair.publicKey }]
      : [];
    const options = {
      random: this.clientRandom,
      legacySessionId: this.legacySessionId,
      cipherSuites: this.cipherSuites,
      serverName: this.serverName,
      alpn: this.alpnProtocols,
      supportedGroups: [GROUP_X25519, GROUP_SECP256R1],
      signatureAlgorithms: [SIG_ED25519, SIG_ECDSA_SECP256R1_SHA256],
      keyShares,
      cookie,
    };
    if (this.pskSession && this.helloRetryCount === 0) {
      const ageMs = Math.max(0, this.now() - this.pskSession.receivedAt);
      const obfuscatedAge = (ageMs + this.pskSession.ageAdd) % 4294967296;
      options.pskIdentities = [{
        identity: this.pskSession.ticket,
        obfuscatedTicketAge: obfuscatedAge,
      }];
      const built = buildClientHello(options);
      const binder = pskBinderValue(this.pskSession.psk, built.truncated);
      return built.finalize([binder]);
    }
    const built = buildClientHello(options);
    return built.message;
  }
  start() {
    if (this.state !== "idle") {
      fail(`client cannot start in state ${this.state}`);
    }
    const message = this.buildClientHelloMessage(null, this.offerKeyShare);
    this.clientHelloMessage = message;
    this.firstClientHelloMessage = message;
    this.transcript.update(message);
    this.state = "awaiting_server_hello";
    return encodeHandshakeRecord(message);
  }
  processHelloRetryRequest(serverHelloMessage, serverHello) {
    if (this.helloRetryCount >= 1) {
      fail("server sent a second hello retry request", AlertDescription.UNEXPECTED_MESSAGE);
    }
    if (serverHello.selectedVersion !== TLS_VERSION_1_3) {
      fail("hello retry request selected unsupported version", AlertDescription.PROTOCOL_VERSION);
    }
    if (serverHello.selectedGroup !== GROUP_X25519) {
      fail("hello retry request selected unsupported group", AlertDescription.HANDSHAKE_FAILURE);
    }
    if (serverHello.cipherSuite !== CIPHER_TLS_CHACHA20_POLY1305_SHA256) {
      fail("hello retry request selected unsupported cipher suite", AlertDescription.HANDSHAKE_FAILURE);
    }
    if (!bytesEqual(serverHello.legacySessionIdEcho, this.legacySessionId)) {
      fail("hello retry request session id echo mismatch", AlertDescription.ILLEGAL_PARAMETER);
    }
    this.helloRetryCount++;
    const synthetic = syntheticMessageHash(this.firstClientHelloMessage);
    this.transcript = new TranscriptHash("sha256");
    this.transcript.update(synthetic);
    this.transcript.update(serverHelloMessage);
    const retryMessage = this.buildClientHelloMessage(serverHello.cookie, true);
    this.clientHelloMessage = retryMessage;
    this.transcript.update(retryMessage);
    this.state = "awaiting_server_hello";
    return {
      response: encodeHandshakeRecord(retryMessage),
      helloRetry: true,
      established: false,
    };
  }
  processServerFlight(bytes) {
    if (this.state !== "awaiting_server_hello") {
      fail(`client cannot process server flight in state ${this.state}`);
    }
    assertBytes(bytes, "server flight");
    const records = splitRecords(bytes);
    if (records.length === 0) {
      fail("server flight is empty", AlertDescription.DECODE_ERROR);
    }
    const firstRecord = records[0];
    validateRecordHeader(firstRecord.header, false);
    if (firstRecord.header.type === ContentType.ALERT) {
      fail(`server sent alert ${firstRecord.fragment[1]}`, firstRecord.fragment[1]);
    }
    if (firstRecord.header.type !== ContentType.HANDSHAKE) {
      fail("server flight must start with a handshake record", AlertDescription.UNEXPECTED_MESSAGE);
    }
    const reassembler = new HandshakeReassembler();
    const firstMessages = reassembler.push(firstRecord.fragment);
    if (firstMessages.length !== 1) {
      fail("server hello record must contain exactly one message", AlertDescription.DECODE_ERROR);
    }
    const serverHelloMessage = firstMessages[0];
    if (handshakeTypeOf(serverHelloMessage) !== HandshakeType.SERVER_HELLO) {
      fail("expected server hello", AlertDescription.UNEXPECTED_MESSAGE);
    }
    const serverHello = parseServerHello(serverHelloMessage);
    if (serverHello.isHelloRetryRequest) {
      if (records.length !== 1) {
        fail("hello retry request flight has extra records", AlertDescription.UNEXPECTED_MESSAGE);
      }
      return this.processHelloRetryRequest(serverHelloMessage, serverHello);
    }
    if (serverHello.selectedVersion !== TLS_VERSION_1_3) {
      fail("server selected unsupported tls version", AlertDescription.PROTOCOL_VERSION);
    }
    if (serverHello.cipherSuite !== CIPHER_TLS_CHACHA20_POLY1305_SHA256) {
      fail("server selected unsupported cipher suite", AlertDescription.HANDSHAKE_FAILURE);
    }
    if (!this.cipherSuites.includes(serverHello.cipherSuite)) {
      fail("server selected cipher suite the client did not offer", AlertDescription.ILLEGAL_PARAMETER);
    }
    if (!bytesEqual(serverHello.legacySessionIdEcho, this.legacySessionId)) {
      fail("server hello session id echo mismatch", AlertDescription.ILLEGAL_PARAMETER);
    }
    if (!serverHello.keyShare || serverHello.keyShare.group !== GROUP_X25519) {
      fail("server hello lacks x25519 key share", AlertDescription.MISSING_EXTENSION);
    }
    this.pskAccepted = serverHello.selectedPskIdentity !== null;
    if (this.pskAccepted && !this.pskSession) {
      fail("server selected a psk the client did not offer", AlertDescription.ILLEGAL_PARAMETER);
    }
    if (this.pskAccepted && serverHello.selectedPskIdentity !== 0) {
      fail("server selected unknown psk identity index", AlertDescription.ILLEGAL_PARAMETER);
    }
    const sharedSecret = x25519SharedSecret(this.keyPair.privateKey, serverHello.keyShare.keyExchange);
    this.schedule = new KeySchedule(this.pskAccepted ? this.pskSession.psk : null);
    this.transcript.update(serverHelloMessage);
    const handshakeTranscriptHash = this.transcript.digest();
    const handshakeSecrets = this.schedule.deriveHandshakeSecret(sharedSecret, handshakeTranscriptHash);
    const serverHandshakeAead = aeadFromSecret(handshakeSecrets.serverHandshakeTrafficSecret);
    const clientHandshakeAead = aeadFromSecret(handshakeSecrets.clientHandshakeTrafficSecret);
    const encryptedMessages = [];
    const encryptedReassembler = new HandshakeReassembler();
    for (let i = 1; i < records.length; i++) {
      const record = records[i];
      if (record.header.type === ContentType.CHANGE_CIPHER_SPEC) {
        continue;
      }
      const opened = unprotectRecord(serverHandshakeAead, record);
      if (opened.innerType !== ContentType.HANDSHAKE) {
        fail("server flight encrypted record is not handshake", AlertDescription.UNEXPECTED_MESSAGE);
      }
      const produced = encryptedReassembler.push(opened.content);
      for (const message of produced) {
        encryptedMessages.push(message);
      }
    }
    encryptedReassembler.ensureEmpty();
    const expectedTypes = this.pskAccepted
      ? [HandshakeType.ENCRYPTED_EXTENSIONS, HandshakeType.FINISHED]
      : [
          HandshakeType.ENCRYPTED_EXTENSIONS,
          HandshakeType.CERTIFICATE,
          HandshakeType.CERTIFICATE_VERIFY,
          HandshakeType.FINISHED,
        ];
    if (encryptedMessages.length !== expectedTypes.length) {
      fail(`server flight has ${encryptedMessages.length} encrypted messages, expected ${expectedTypes.length}`, AlertDescription.UNEXPECTED_MESSAGE);
    }
    for (let i = 0; i < expectedTypes.length; i++) {
      if (handshakeTypeOf(encryptedMessages[i]) !== expectedTypes[i]) {
        fail(`server flight message ${i} has wrong type`, AlertDescription.UNEXPECTED_MESSAGE);
      }
    }
    const encryptedExtensions = parseEncryptedExtensions(encryptedMessages[0]);
    this.negotiatedAlpn = encryptedExtensions.alpn;
    if (this.alpnProtocols.length > 0 && this.negotiatedAlpn !== null) {
      if (!this.alpnProtocols.includes(this.negotiatedAlpn)) {
        fail("server selected alpn protocol the client did not offer", AlertDescription.ILLEGAL_PARAMETER);
      }
    }
    this.transcript.update(encryptedMessages[0]);
    let finishedIndex = 1;
    if (!this.pskAccepted) {
      const certificateMessage = parseCertificateMessage(encryptedMessages[1]);
      if (certificateMessage.certificates.length === 0) {
        fail("server sent an empty certificate list", AlertDescription.BAD_CERTIFICATE);
      }
      this.peerCertificates = certificateMessage.certificates.map((entry) => parseCertificate(entry.der));
      verifyCertificateChain(this.peerCertificates, {
        trustedRoots: this.trustedRoots,
        allowSelfSigned: this.allowSelfSigned,
        hostname: this.verifyHostname ? this.serverName : undefined,
        requiredEku: Oid.SERVER_AUTH,
        date: new Date(this.now()),
      });
      this.transcript.update(encryptedMessages[1]);
      const certificateVerify = parseCertificateVerify(encryptedMessages[2]);
      const leaf = this.peerCertificates[0];
      const expectedScheme = signatureSchemeForKeyType(leaf.keyType);
      if (certificateVerify.signatureScheme !== expectedScheme) {
        fail("certificate verify signature scheme does not match leaf key", AlertDescription.ILLEGAL_PARAMETER);
      }
      const verifyContent = certificateVerifyContent("server", this.transcript.digest());
      const signatureOk = verifyData(leaf.keyType, leaf.publicKey, verifyContent, certificateVerify.signature);
      if (!signatureOk) {
        fail("certificate verify signature is invalid", AlertDescription.DECRYPT_ERROR);
      }
      this.transcript.update(encryptedMessages[2]);
      finishedIndex = 3;
    }
    const serverFinished = parseFinished(encryptedMessages[finishedIndex]);
    const finishedOk = verifyFinished(
      handshakeSecrets.serverHandshakeTrafficSecret,
      this.transcript.digest(),
      serverFinished.verifyData,
    );
    if (!finishedOk) {
      fail("server finished mac verification failed", AlertDescription.DECRYPT_ERROR);
    }
    this.transcript.update(encryptedMessages[finishedIndex]);
    const masterSecrets = this.schedule.deriveMasterSecret(this.transcript.digest());
    this.readSecret = masterSecrets.serverApplicationTrafficSecret;
    this.writeSecret = masterSecrets.clientApplicationTrafficSecret;
    this.readAead = aeadFromSecret(this.readSecret);
    const clientFinishedData = finishedVerifyData(
      handshakeSecrets.clientHandshakeTrafficSecret,
      this.transcript.digest(),
    );
    const clientFinishedMessage = buildFinished(clientFinishedData);
    const clientFinishedRecord = protectRecord(clientHandshakeAead, ContentType.HANDSHAKE, clientFinishedMessage);
    this.transcript.update(clientFinishedMessage);
    this.schedule.deriveResumptionMasterSecret(this.transcript.digest());
    this.writeAead = aeadFromSecret(this.writeSecret);
    this.state = "established";
    return {
      response: clientFinishedRecord,
      helloRetry: false,
      established: true,
      alpn: this.negotiatedAlpn,
      pskAccepted: this.pskAccepted,
      peerCertificates: this.peerCertificates,
    };
  }
  receive(bytes) {
    if (this.state !== "established") {
      fail(`client cannot receive application records in state ${this.state}`);
    }
    return receiveEstablishedRecords(this, bytes, "client");
  }
  sendApplicationData(data) {
    if (this.state !== "established" || this.closed) {
      fail("client connection is not established");
    }
    assertBytes(data, "application data");
    return concatBytes(fragmentProtected(this.writeAead, ContentType.APPLICATION_DATA, data));
  }
  sendKeyUpdate(requested = false) {
    if (this.state !== "established" || this.closed) {
      fail("client connection is not established");
    }
    const record = protectRecord(this.writeAead, ContentType.HANDSHAKE, buildKeyUpdate(requested));
    this.writeSecret = nextTrafficSecret(this.writeSecret);
    this.writeAead = aeadFromSecret(this.writeSecret);
    return record;
  }
  close() {
    if (this.closed) {
      return new Uint8Array(0);
    }
    this.closed = true;
    if (this.state === "established" && this.writeAead) {
      return protectRecord(this.writeAead, ContentType.ALERT, Uint8Array.of(AlertLevel.WARNING, AlertDescription.CLOSE_NOTIFY));
    }
    return encodeAlertRecord(AlertLevel.WARNING, AlertDescription.CLOSE_NOTIFY);
  }
}
export class TlsServer {
  constructor(options = {}) {
    if (!options.certificateChain || options.certificateChain.length === 0) {
      fail("server needs a certificate chain");
    }
    if (!options.privateKey || !options.keyType) {
      fail("server needs keyType and privateKey");
    }
    this.certificateChain = options.certificateChain.map((cert) => {
      if (cert instanceof Certificate) {
        return cert;
      }
      return parseCertificate(cert);
    });
    this.privateKey = cloneBytes(options.privateKey);
    this.keyType = options.keyType;
    this.alpnProtocols = options.alpn || [];
    this.random = asRandomSource(options.randomSource);
    this.ticketLifetime = options.ticketLifetime === undefined ? 7200 : options.ticketLifetime;
    this.ticketStore = options.ticketStore || new Map();
    this.cookieSecret = this.random.bytes(32);
    this.state = "awaiting_client_hello";
    this.transcript = new TranscriptHash("sha256");
    this.schedule = null;
    this.readAead = null;
    this.writeAead = null;
    this.readSecret = null;
    this.writeSecret = null;
    this.negotiatedAlpn = null;
    this.serverName = null;
    this.pskAccepted = false;
    this.pendingHelloRetry = null;
    this.clientHandshakeTrafficSecret = null;
    this.closed = false;
    this.receivedCloseNotify = false;
    this.now = options.now || (() => Date.now());
  }
  makeCookie(clientHelloMessage) {
    return hmacSha256(this.cookieSecret, sha256(clientHelloMessage));
  }
  acceptClientHello(bytes) {
    if (this.state !== "awaiting_client_hello") {
      fail(`server cannot accept client hello in state ${this.state}`);
    }
    assertBytes(bytes, "client hello records");
    const records = splitRecords(bytes);
    const reassembler = new HandshakeReassembler();
    const messages = readHandshakeMessagesFromRecords(records, reassembler);
    reassembler.ensureEmpty();
    if (messages.length !== 1) {
      fail("client hello flight must contain exactly one message", AlertDescription.UNEXPECTED_MESSAGE);
    }
    const clientHelloMessage = messages[0];
    if (handshakeTypeOf(clientHelloMessage) !== HandshakeType.CLIENT_HELLO) {
      fail("expected client hello", AlertDescription.UNEXPECTED_MESSAGE);
    }
    const clientHello = parseClientHello(clientHelloMessage);
    this.serverName = clientHello.serverName;
    if (!clientHello.supportedVersions || !clientHello.supportedVersions.includes(TLS_VERSION_1_3)) {
      fail("client does not support tls 1.3", AlertDescription.PROTOCOL_VERSION);
    }
    const cipherSuite = negotiateCipherSuite(clientHello.cipherSuites, [CIPHER_TLS_CHACHA20_POLY1305_SHA256]);
    if (!clientHello.signatureAlgorithms || clientHello.signatureAlgorithms.length === 0) {
      fail("client hello lacks signature algorithms", AlertDescription.MISSING_EXTENSION);
    }
    const serverScheme = signatureSchemeForKeyType(this.keyType);
    const pskMayBeAccepted = clientHello.psk !== null;
    if (!pskMayBeAccepted && !clientHello.signatureAlgorithms.includes(serverScheme)) {
      fail("client does not accept server signature scheme", AlertDescription.HANDSHAKE_FAILURE);
    }
    const x25519Share = clientHello.keyShares.find((share) => share.group === GROUP_X25519);
    if (!x25519Share) {
      if (this.pendingHelloRetry !== null) {
        fail("client hello after retry still lacks x25519 key share", AlertDescription.ILLEGAL_PARAMETER);
      }
      if (!clientHello.supportedGroups || !clientHello.supportedGroups.includes(GROUP_X25519)) {
        fail("client does not support x25519", AlertDescription.HANDSHAKE_FAILURE);
      }
      const cookie = this.makeCookie(clientHelloMessage);
      const helloRetryMessage = buildHelloRetryRequest({
        legacySessionIdEcho: clientHello.legacySessionId,
        cipherSuite,
        selectedGroup: GROUP_X25519,
        cookie,
      });
      this.pendingHelloRetry = {
        firstClientHelloMessage: clientHelloMessage,
        helloRetryMessage,
        cookie,
      };
      return {
        response: encodeHandshakeRecord(helloRetryMessage),
        helloRetry: true,
        established: false,
      };
    }
    if (this.pendingHelloRetry !== null) {
      if (!clientHello.cookie || !bytesEqual(clientHello.cookie, this.pendingHelloRetry.cookie)) {
        fail("client hello retry cookie mismatch", AlertDescription.ILLEGAL_PARAMETER);
      }
      this.transcript = new TranscriptHash("sha256");
      this.transcript.update(syntheticMessageHash(this.pendingHelloRetry.firstClientHelloMessage));
      this.transcript.update(this.pendingHelloRetry.helloRetryMessage);
      this.pendingHelloRetry = null;
    }
    this.negotiatedAlpn = negotiateAlpn(clientHello.alpn, this.alpnProtocols);
    let selectedPskIdentity = null;
    let selectedPsk = null;
    if (clientHello.psk !== null) {
      if (!clientHello.pskKeyExchangeModes || !clientHello.pskKeyExchangeModes.includes(1)) {
        fail("client psk key exchange modes lack psk_dhe_ke", AlertDescription.ILLEGAL_PARAMETER);
      }
      for (let i = 0; i < clientHello.psk.identities.length; i++) {
        const identity = clientHello.psk.identities[i].identity;
        const ticketKey = ticketStoreKey(identity);
        const stored = this.ticketStore.get(ticketKey);
        if (!stored) {
          continue;
        }
        if (stored.expiresAt <= this.now()) {
          this.ticketStore.delete(ticketKey);
          continue;
        }
        const expectedBinder = pskBinderValue(stored.psk, clientHello.truncatedForBinder);
        const offeredBinder = clientHello.psk.binders[i];
        if (!bytesEqual(expectedBinder, offeredBinder)) {
          fail("psk binder verification failed", AlertDescription.DECRYPT_ERROR);
        }
        selectedPskIdentity = i;
        selectedPsk = stored.psk;
        break;
      }
    }
    this.pskAccepted = selectedPsk !== null;
    const serverKeyPair = generateX25519KeyPair(this.random);
    const sharedSecret = x25519SharedSecret(serverKeyPair.privateKey, x25519Share.keyExchange);
    const serverHelloMessage = buildServerHello({
      random: this.random.bytes(32),
      legacySessionIdEcho: clientHello.legacySessionId,
      cipherSuite,
      selectedVersion: TLS_VERSION_1_3,
      keyShare: { group: GROUP_X25519, keyExchange: serverKeyPair.publicKey },
      selectedPskIdentity,
    });
    this.transcript.update(clientHelloMessage);
    this.transcript.update(serverHelloMessage);
    this.schedule = new KeySchedule(selectedPsk);
    const handshakeSecrets = this.schedule.deriveHandshakeSecret(sharedSecret, this.transcript.digest());
    this.clientHandshakeTrafficSecret = handshakeSecrets.clientHandshakeTrafficSecret;
    const serverHandshakeAead = aeadFromSecret(handshakeSecrets.serverHandshakeTrafficSecret);
    const encryptedMessages = [];
    const encryptedExtensionsMessage = buildEncryptedExtensions({
      alpn: this.negotiatedAlpn,
      serverNameAccepted: Boolean(clientHello.serverName),
    });
    encryptedMessages.push(encryptedExtensionsMessage);
    this.transcript.update(encryptedExtensionsMessage);
    if (!this.pskAccepted) {
      const certificateMessage = buildCertificateMessage(this.certificateChain.map((cert) => cert.der));
      encryptedMessages.push(certificateMessage);
      this.transcript.update(certificateMessage);
      const verifyContent = certificateVerifyContent("server", this.transcript.digest());
      const signature = signData(this.keyType, this.privateKey, verifyContent);
      const certificateVerifyMessage = buildCertificateVerify(serverScheme, signature);
      encryptedMessages.push(certificateVerifyMessage);
      this.transcript.update(certificateVerifyMessage);
    }
    const finishedData = finishedVerifyData(
      handshakeSecrets.serverHandshakeTrafficSecret,
      this.transcript.digest(),
    );
    const finishedMessage = buildFinished(finishedData);
    encryptedMessages.push(finishedMessage);
    this.transcript.update(finishedMessage);
    const masterSecrets = this.schedule.deriveMasterSecret(this.transcript.digest());
    this.readSecret = masterSecrets.clientApplicationTrafficSecret;
    this.writeSecret = masterSecrets.serverApplicationTrafficSecret;
    this.handshakeReadAead = aeadFromSecret(handshakeSecrets.clientHandshakeTrafficSecret);
    this.writeAead = aeadFromSecret(this.writeSecret);
    const responseParts = [encodeHandshakeRecord(serverHelloMessage)];
    for (const message of encryptedMessages) {
      responseParts.push(protectRecord(serverHandshakeAead, ContentType.HANDSHAKE, message));
    }
    this.state = "awaiting_client_finished";
    return {
      response: concatBytes(responseParts),
      helloRetry: false,
      established: false,
      alpn: this.negotiatedAlpn,
      pskAccepted: this.pskAccepted,
      serverName: this.serverName,
    };
  }
  processClientFinished(bytes) {
    if (this.state !== "awaiting_client_finished") {
      fail(`server cannot process client finished in state ${this.state}`);
    }
    assertBytes(bytes, "client finished records");
    const records = splitRecords(bytes);
    const reassembler = new HandshakeReassembler();
    const messages = [];
    for (const record of records) {
      if (record.header.type === ContentType.CHANGE_CIPHER_SPEC) {
        continue;
      }
      const opened = unprotectRecord(this.handshakeReadAead, record);
      if (opened.innerType !== ContentType.HANDSHAKE) {
        fail("client finished record is not handshake", AlertDescription.UNEXPECTED_MESSAGE);
      }
      const produced = reassembler.push(opened.content);
      for (const message of produced) {
        messages.push(message);
      }
    }
    reassembler.ensureEmpty();
    if (messages.length !== 1 || handshakeTypeOf(messages[0]) !== HandshakeType.FINISHED) {
      fail("expected exactly one client finished message", AlertDescription.UNEXPECTED_MESSAGE);
    }
    const clientFinished = parseFinished(messages[0]);
    const finishedOk = verifyFinished(
      this.clientHandshakeTrafficSecret,
      this.transcript.digest(),
      clientFinished.verifyData,
    );
    if (!finishedOk) {
      fail("client finished mac verification failed", AlertDescription.DECRYPT_ERROR);
    }
    this.transcript.update(messages[0]);
    this.schedule.deriveResumptionMasterSecret(this.transcript.digest());
    this.readAead = aeadFromSecret(this.readSecret);
    this.state = "established";
    const ticketRecord = this.issueSessionTicket();
    return {
      response: ticketRecord,
      established: true,
      alpn: this.negotiatedAlpn,
      pskAccepted: this.pskAccepted,
    };
  }
  issueSessionTicket() {
    if (this.state !== "established") {
      fail("session tickets can only be issued on established connections");
    }
    const nonce = this.random.bytes(8);
    const ticket = this.random.bytes(32);
    const ageAddBytes = this.random.bytes(4);
    const ageAdd = ageAddBytes[0] * 16777216 + ageAddBytes[1] * 65536 + ageAddBytes[2] * 256 + ageAddBytes[3];
    const psk = this.schedule.pskFromResumptionNonce(nonce);
    this.ticketStore.set(ticketStoreKey(ticket), {
      psk,
      expiresAt: this.now() + this.ticketLifetime * 1000,
      issuedAt: this.now(),
      ageAdd,
      alpn: this.negotiatedAlpn,
      serverName: this.serverName,
    });
    const message = buildNewSessionTicket({
      lifetime: this.ticketLifetime,
      ageAdd,
      nonce,
      ticket,
      extensions: [],
    });
    return protectRecord(this.writeAead, ContentType.HANDSHAKE, message);
  }
  receive(bytes) {
    if (this.state !== "established") {
      fail(`server cannot receive application records in state ${this.state}`);
    }
    return receiveEstablishedRecords(this, bytes, "server");
  }
  sendApplicationData(data) {
    if (this.state !== "established" || this.closed) {
      fail("server connection is not established");
    }
    assertBytes(data, "application data");
    return concatBytes(fragmentProtected(this.writeAead, ContentType.APPLICATION_DATA, data));
  }
  sendKeyUpdate(requested = false) {
    if (this.state !== "established" || this.closed) {
      fail("server connection is not established");
    }
    const record = protectRecord(this.writeAead, ContentType.HANDSHAKE, buildKeyUpdate(requested));
    this.writeSecret = nextTrafficSecret(this.writeSecret);
    this.writeAead = aeadFromSecret(this.writeSecret);
    return record;
  }
  close() {
    if (this.closed) {
      return new Uint8Array(0);
    }
    this.closed = true;
    if (this.state === "established" && this.writeAead) {
      return protectRecord(this.writeAead, ContentType.ALERT, Uint8Array.of(AlertLevel.WARNING, AlertDescription.CLOSE_NOTIFY));
    }
    return encodeAlertRecord(AlertLevel.WARNING, AlertDescription.CLOSE_NOTIFY);
  }
}
function ticketStoreKey(ticket) {
  assertBytes(ticket, "ticket");
  let key = "";
  for (const byte of ticket) {
    key += byte.toString(16).padStart(2, "0");
  }
  return key;
}
function receiveEstablishedRecords(endpoint, bytes, role) {
  assertBytes(bytes, "records");
  const records = splitRecords(bytes);
  const events = [];
  const responseParts = [];
  for (const record of records) {
    if (record.header.type === ContentType.CHANGE_CIPHER_SPEC) {
      continue;
    }
    const opened = unprotectRecord(endpoint.readAead, record);
    if (opened.innerType === ContentType.APPLICATION_DATA) {
      events.push({ type: "application_data", data: opened.content });
    } else if (opened.innerType === ContentType.ALERT) {
      if (opened.content.length !== 2) {
        fail("alert content must be two bytes", AlertDescription.DECODE_ERROR);
      }
      const level = opened.content[0];
      const description = opened.content[1];
      events.push({ type: "alert", level, description });
      if (description === AlertDescription.CLOSE_NOTIFY) {
        endpoint.receivedCloseNotify = true;
      } else {
        fail(`peer sent fatal alert ${description}`, description);
      }
    } else if (opened.innerType === ContentType.HANDSHAKE) {
      const reassembler = new HandshakeReassembler();
      const messages = reassembler.push(opened.content);
      reassembler.ensureEmpty();
      for (const message of messages) {
        const type = handshakeTypeOf(message);
        if (type === HandshakeType.NEW_SESSION_TICKET) {
          if (role !== "client") {
            fail("server received a new session ticket", AlertDescription.UNEXPECTED_MESSAGE);
          }
          const ticket = parseNewSessionTicket(message);
          const psk = endpoint.schedule.pskFromResumptionNonce(ticket.nonce);
          endpoint.sessionTicket = {
            ticket: ticket.ticket,
            psk,
            lifetime: ticket.lifetime,
            ageAdd: ticket.ageAdd,
            nonce: ticket.nonce,
            receivedAt: endpoint.now(),
            alpn: endpoint.negotiatedAlpn,
            serverName: endpoint.serverName,
          };
          events.push({ type: "new_session_ticket", ticket: endpoint.sessionTicket });
        } else if (type === HandshakeType.KEY_UPDATE) {
          const keyUpdate = parseKeyUpdate(message);
          endpoint.readSecret = nextTrafficSecret(endpoint.readSecret);
          endpoint.readAead = aeadFromSecret(endpoint.readSecret);
          events.push({ type: "key_update", requested: keyUpdate.requested });
          if (keyUpdate.requested) {
            responseParts.push(endpoint.sendKeyUpdate(false));
          }
        } else {
          fail(`unexpected post-handshake message type ${type}`, AlertDescription.UNEXPECTED_MESSAGE);
        }
      }
    } else {
      fail(`unexpected inner content type ${opened.innerType}`, AlertDescription.UNEXPECTED_MESSAGE);
    }
  }
  return { events, response: concatBytes(responseParts) };
}
export function runHandshake(client, server) {
  if (!(client instanceof TlsClient)) {
    fail("runHandshake needs a TlsClient");
  }
  if (!(server instanceof TlsServer)) {
    fail("runHandshake needs a TlsServer");
  }
  let clientFlight = client.start();
  let serverResult = server.acceptClientHello(clientFlight);
  if (serverResult.helloRetry) {
    const retryResult = client.processServerFlight(serverResult.response);
    if (!retryResult.helloRetry) {
      fail("client did not produce a retry client hello");
    }
    serverResult = server.acceptClientHello(retryResult.response);
    if (serverResult.helloRetry) {
      fail("server requested hello retry twice");
    }
  }
  const clientResult = client.processServerFlight(serverResult.response);
  if (!clientResult.established) {
    fail("client did not reach established state");
  }
  const serverFinishedResult = server.processClientFinished(clientResult.response);
  if (!serverFinishedResult.established) {
    fail("server did not reach established state");
  }
  const ticketResult = client.receive(serverFinishedResult.response);
  return {
    alpn: client.negotiatedAlpn,
    pskAccepted: client.pskAccepted,
    peerCertificates: client.peerCertificates,
    sessionTicket: client.sessionTicket,
    ticketEvents: ticketResult.events,
  };
}
export function fatalAlertRecord(description) {
  return encodeAlertRecord(AlertLevel.FATAL, description);
}
export function describeEndpoint(endpoint) {
  const lines = [];
  lines.push(`state: ${endpoint.state}`);
  lines.push(`alpn: ${endpoint.negotiatedAlpn || "none"}`);
  lines.push(`psk accepted: ${endpoint.pskAccepted}`);
  lines.push(`closed: ${endpoint.closed}`);
  return lines.join("\n");
}
