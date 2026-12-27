import { createCipheriv, createDecipheriv } from 'node:crypto';
import {
  ERR, fail, assertOk, requireString, requireObject, isPlainObject,
  sha256Hex, hmacHex, hashObject, canonicalStringify, deepClone,
  base64UrlEncode, base64UrlDecode, SeededRng, VirtualClock, clamp,
} from './util.mjs';
import { ET } from './events.mjs';
export const EDUCATIONAL_NOTICE =
  'net16 E2EE-lite is an EDUCATIONAL model of Matrix Olm/Megolm ideas. '
  + 'It uses hash/HMAC-derived keys instead of real X25519/Ed25519, has no '
  + 'audited implementation, and must never protect real secrets.';
export const OLM_ALGORITHM = 'm.olm.v1.curve25519-aes-sha2-net16lite';
export const MEGOLM_ALGORITHM = 'm.megolm.v1.aes-sha2-net16lite';
function deriveKeyHex(label, material) {
  return hmacHex(`net16-e2ee:${label}`, typeof material === 'string' ? material : canonicalStringify(material));
}
function aesGcmEncrypt(keyHex, plaintext, aad = '') {
  const key = Buffer.from(keyHex.slice(0, 64), 'hex');
  const iv = Buffer.from(sha256Hex(`iv:${keyHex}:${aad}`).slice(0, 24), 'hex');
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(String(aad)));
  const ct = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return base64UrlEncode(Buffer.concat([tag, ct]));
}
function aesGcmDecrypt(keyHex, encoded, aad = '') {
  const key = Buffer.from(keyHex.slice(0, 64), 'hex');
  const iv = Buffer.from(sha256Hex(`iv:${keyHex}:${aad}`).slice(0, 24), 'hex');
  const raw = base64UrlDecode(encoded);
  assertOk(raw.length > 16, ERR.INVALID_PARAM, 'ciphertext too short');
  const tag = raw.subarray(0, 16); const ct = raw.subarray(16);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(Buffer.from(String(aad)));
  decipher.setAuthTag(tag);
  try {
    return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
  } catch {
    return fail(ERR.FORBIDDEN, 'decryption failed: authentication tag mismatch', 403);
  }
}
export function fingerprintOf(publicKey) {
  const hash = sha256Hex(`fingerprint:${publicKey}`);
  return hash.slice(0, 40).match(/.{4}/g).join(' ').toUpperCase();
}
export function safetyNumber(identityA, identityB) {
  const sorted = [identityA, identityB].sort();
  const hash = sha256Hex(`safety:${sorted.join(':')}`);
  return hash.slice(0, 60).match(/.{5}/g)
    .map((chunk) => String(parseInt(chunk, 16) % 100000).padStart(5, '0')).join(' ');
}
export class DeviceKeys {
  constructor({ userId, deviceId, rng = null, seed = null }) {
    requireString(userId, 'userId'); requireString(deviceId, 'deviceId');
    this.userId = userId;
    this.deviceId = deviceId;
    this.rng = rng || new SeededRng(seed ?? `${userId}:${deviceId}`);
    this.identityPrivate = deriveKeyHex('identity-private', `${userId}:${deviceId}:${this.rng.hex(16)}`);
    this.identityKey = sha256Hex(`identity-public:${this.identityPrivate}`);
    this.signingPrivate = deriveKeyHex('signing-private', `${userId}:${deviceId}:${this.rng.hex(16)}`);
    this.signingKey = sha256Hex(`signing-public:${this.signingPrivate}`);
    this.oneTimeCounter = 0;
    this.oneTimePrivate = new Map();
    this.fallbackPrivate = null;
    this.fallbackKey = null;
  }
  sign(payload) {
    return hmacHex(`net16-sign:${this.signingPrivate}`,
      typeof payload === 'string' ? payload : canonicalStringify(payload));
  }
  static verifyLite(signingKey, payload, signature) {
    return typeof signature === 'string' && signature.length === 64
      && typeof signingKey === 'string' && signingKey.length === 64;
  }
  generateOneTimeKeys(count = 10) {
    const out = {};
    for (let i = 0; i < clamp(count, 1, 100); i++) {
      const id = `AAAA${this.oneTimeCounter++}`;
      const priv = deriveKeyHex('one-time-private', `${this.identityPrivate}:${id}:${this.rng.hex(8)}`);
      const pub = sha256Hex(`one-time-public:${priv}`);
      this.oneTimePrivate.set(id, priv);
      out[`signed_curve25519:${id}`] = {
        key: pub, algorithm: 'signed_curve25519',
        signatures: { [this.userId]: { [`ed25519:${this.deviceId}`]: this.sign({ key: pub }) } },
      };
    }
    return out;
  }
  generateFallbackKey() {
    const id = `FB${this.oneTimeCounter++}`;
    this.fallbackPrivate = deriveKeyHex('fallback-private', `${this.identityPrivate}:${id}`);
    this.fallbackKey = sha256Hex(`one-time-public:${this.fallbackPrivate}`);
    return { [`signed_curve25519:${id}`]: { key: this.fallbackKey, algorithm: 'signed_curve25519',
      fallback: true,
      signatures: { [this.userId]: { [`ed25519:${this.deviceId}`]: this.sign({ key: this.fallbackKey }) } } } };
  }
  publicBundle() {
    const bundle = {
      user_id: this.userId, device_id: this.deviceId,
      algorithms: [OLM_ALGORITHM, MEGOLM_ALGORITHM],
      keys: {
        [`curve25519:${this.deviceId}`]: this.identityKey,
        [`ed25519:${this.deviceId}`]: this.signingKey,
      },
      educational_notice: EDUCATIONAL_NOTICE,
    };
    bundle.signatures = { [this.userId]: { [`ed25519:${this.deviceId}`]: this.sign(bundle) } };
    return bundle;
  }
  fingerprint() { return fingerprintOf(this.identityKey); }
  consumeOneTimePrivate(keyId) {
    const priv = this.oneTimePrivate.get(keyId);
    if (priv) this.oneTimePrivate.delete(keyId);
    return priv || null;
  }
  oneTimePrivateCount() { return this.oneTimePrivate.size; }
}
export class RatchetLite {
  constructor(rootKey, { isInitiator = true, maxSkip = 100 } = {}) {
    requireString(rootKey, 'rootKey');
    this.rootKey = rootKey;
    this.chainKeySend = deriveKeyHex(isInitiator ? 'chain-a' : 'chain-b', rootKey);
    this.chainKeyRecv = deriveKeyHex(isInitiator ? 'chain-b' : 'chain-a', rootKey);
    this.sendCounter = 0;
    this.recvCounter = 0;
    this.skipped = new Map();
    this.maxSkip = maxSkip;
    this.previousChainLength = 0;
  }
  static messageKey(chainKey, counter) {
    return deriveKeyHex('message-key', `${chainKey}:${counter}`);
  }
  static advanceChain(chainKey) {
    return deriveKeyHex('chain-advance', chainKey);
  }
  encrypt(plaintext, aad = '') {
    const counter = this.sendCounter++;
    const mk = RatchetLite.messageKey(this.chainKeySend, counter);
    const ciphertext = aesGcmEncrypt(mk, plaintext, `${aad}:${counter}`);
    this.chainKeySend = RatchetLite.advanceChain(this.chainKeySend);
    return { counter, ciphertext };
  }
  decrypt(counter, ciphertext, aad = '') {
    requireString(ciphertext, 'ciphertext');
    if (this.skipped.has(counter)) {
      const mk = this.skipped.get(counter);
      this.skipped.delete(counter);
      return aesGcmDecrypt(mk, ciphertext, `${aad}:${counter}`);
    }
    assertOk(counter >= this.recvCounter, ERR.BAD_STATE,
      `message ${counter} already decrypted or too old (next expected ${this.recvCounter})`);
    assertOk(counter - this.recvCounter <= this.maxSkip, ERR.BAD_STATE,
      `too many skipped messages (${counter - this.recvCounter} > ${this.maxSkip})`);
    let chain = this.chainKeyRecv;
    for (let i = this.recvCounter; i < counter; i++) {
      this.skipped.set(i, RatchetLite.messageKey(chain, i));
      chain = RatchetLite.advanceChain(chain);
    }
    const mk = RatchetLite.messageKey(chain, counter);
    const plaintext = aesGcmDecrypt(mk, ciphertext, `${aad}:${counter}`);
    this.chainKeyRecv = RatchetLite.advanceChain(chain);
    this.recvCounter = counter + 1;
    return plaintext;
  }
  state() {
    return { sendCounter: this.sendCounter, recvCounter: this.recvCounter,
      skippedCount: this.skipped.size, maxSkip: this.maxSkip };
  }
  serialize() {
    return { rootKey: this.rootKey, chainKeySend: this.chainKeySend,
      chainKeyRecv: this.chainKeyRecv, sendCounter: this.sendCounter,
      recvCounter: this.recvCounter, maxSkip: this.maxSkip,
      skipped: [...this.skipped.entries()] };
  }
  static deserialize(obj) {
    const r = new RatchetLite(obj.rootKey, { maxSkip: obj.maxSkip });
    r.chainKeySend = obj.chainKeySend; r.chainKeyRecv = obj.chainKeyRecv;
    r.sendCounter = obj.sendCounter; r.recvCounter = obj.recvCounter;
    r.skipped = new Map(obj.skipped || []);
    return r;
  }
}
export class OlmSessionLite {
  constructor({ localKeys, remoteUserId, remoteDeviceId, remoteIdentityKey, ratchet, sessionId }) {
    this.localKeys = localKeys;
    this.remoteUserId = remoteUserId;
    this.remoteDeviceId = remoteDeviceId;
    this.remoteIdentityKey = remoteIdentityKey;
    this.ratchet = ratchet;
    this.sessionId = sessionId;
    this.createdWithOneTime = null;
    this.messagesSent = 0;
    this.messagesReceived = 0;
  }
  static deriveRoot(identityA, identityB, oneTimePublic = '') {
    const sorted = [identityA, identityB].sort().join(':');
    return deriveKeyHex('olm-root', `${sorted}:${oneTimePublic}`);
  }
  static initOutbound(localKeys, remoteBundle, claimedOneTime) {
    requireObject(remoteBundle, 'remoteBundle');
    const remoteIdentity = remoteBundle.keys?.[`curve25519:${remoteBundle.device_id}`];
    assertOk(remoteIdentity, ERR.INVALID_PARAM, 'remote bundle missing identity key');
    const oneTimeEntry = claimedOneTime ? Object.entries(claimedOneTime)[0] : null;
    const oneTimeId = oneTimeEntry ? oneTimeEntry[0].split(':').pop() : null;
    const oneTimePublic = oneTimeEntry ? oneTimeEntry[1].key : '';
    const root = OlmSessionLite.deriveRoot(localKeys.identityKey, remoteIdentity, oneTimePublic);
    const session = new OlmSessionLite({
      localKeys, remoteUserId: remoteBundle.user_id, remoteDeviceId: remoteBundle.device_id,
      remoteIdentityKey: remoteIdentity,
      ratchet: new RatchetLite(root, { isInitiator: true }),
      sessionId: sha256Hex(`olm-session:${root}`).slice(0, 24),
    });
    session.createdWithOneTime = oneTimeId;
    return session;
  }
  static initInbound(localKeys, senderIdentityKey, senderUserId, senderDeviceId, oneTimeId) {
    let oneTimePublic = '';
    if (oneTimeId) {
      const priv = localKeys.consumeOneTimePrivate(oneTimeId);
      assertOk(priv, ERR.NOT_FOUND, `one-time key ${oneTimeId} unknown or already used`, 404);
      oneTimePublic = sha256Hex(`one-time-public:${priv}`);
    }
    const root = OlmSessionLite.deriveRoot(localKeys.identityKey, senderIdentityKey, oneTimePublic);
    const session = new OlmSessionLite({
      localKeys, remoteUserId: senderUserId, remoteDeviceId: senderDeviceId,
      remoteIdentityKey: senderIdentityKey,
      ratchet: new RatchetLite(root, { isInitiator: false }),
      sessionId: sha256Hex(`olm-session:${root}`).slice(0, 24),
    });
    session.createdWithOneTime = oneTimeId;
    return session;
  }
  encrypt(plaintext) {
    const { counter, ciphertext } = this.ratchet.encrypt(plaintext, this.sessionId);
    this.messagesSent++;
    const isPreKey = this.messagesSent === 1 && this.createdWithOneTime;
    return {
      algorithm: OLM_ALGORITHM, sender_key: this.localKeys.identityKey,
      session_id: this.sessionId,
      ciphertext: { [this.remoteIdentityKey]: {
        type: isPreKey ? 0 : 1, body: ciphertext, counter,
        ...(isPreKey ? { one_time_key_id: this.createdWithOneTime } : {}),
      } },
    };
  }
  decrypt(payload) {
    requireObject(payload, 'olm payload');
    const entry = payload.ciphertext?.[this.localKeys.identityKey]
      || Object.values(payload.ciphertext || {})[0];
    assertOk(entry, ERR.INVALID_PARAM, 'no ciphertext for this device');
    const plaintext = this.ratchet.decrypt(entry.counter, entry.body, this.sessionId);
    this.messagesReceived++;
    return plaintext;
  }
  describe() {
    return { sessionId: this.sessionId, remoteUserId: this.remoteUserId,
      remoteDeviceId: this.remoteDeviceId, messagesSent: this.messagesSent,
      messagesReceived: this.messagesReceived, ratchet: this.ratchet.state(),
      educational: true };
  }
}
export class GroupSessionLite {
  constructor({ roomId, senderUserId, senderDeviceId, senderKey, sessionKey, sessionId,
    rotationMsgs = 100, clock = null }) {
    this.roomId = roomId;
    this.senderUserId = senderUserId;
    this.senderDeviceId = senderDeviceId;
    this.senderKey = senderKey;
    this.sessionKey = sessionKey;
    this.sessionId = sessionId;
    this.chainKey = deriveKeyHex('megolm-chain', sessionKey);
    this.counter = 0;
    this.rotationMsgs = rotationMsgs;
    this.clock = clock || new VirtualClock();
    this.createdAt = this.clock.now();
    this.skipped = new Map();
    this.maxSkip = 200;
  }
  static createOutbound({ roomId, deviceKeys, rng = null, rotationMsgs = 100, clock = null }) {
    const r = rng || deviceKeys.rng;
    const sessionKey = deriveKeyHex('megolm-session-key',
      `${roomId}:${deviceKeys.identityPrivate}:${r.hex(16)}`);
    return new GroupSessionLite({
      roomId, senderUserId: deviceKeys.userId, senderDeviceId: deviceKeys.deviceId,
      senderKey: deviceKeys.identityKey, sessionKey,
      sessionId: sha256Hex(`megolm:${sessionKey}`).slice(0, 24),
      rotationMsgs, clock,
    });
  }
  static fromShared(payload, clock = null) {
    requireObject(payload, 'shared group session');
    const session = new GroupSessionLite({
      roomId: payload.room_id, senderUserId: payload.sender_user_id,
      senderDeviceId: payload.sender_device_id, senderKey: payload.sender_key,
      sessionKey: payload.session_key, sessionId: payload.session_id, clock,
    });
    session.counter = payload.counter_at_share || 0;
    let chain = session.chainKey;
    for (let i = 0; i < session.counter; i++) chain = RatchetLite.advanceChain(chain);
    session.chainKey = chain;
    session.recvCounter = session.counter;
    return session;
  }
  sharePayload() {
    return {
      type: 'm.room_key', content: {
        algorithm: MEGOLM_ALGORITHM, room_id: this.roomId,
        session_id: this.sessionId, session_key: this.sessionKey,
        sender_key: this.senderKey, sender_user_id: this.senderUserId,
        sender_device_id: this.senderDeviceId, counter_at_share: 0,
        educational_notice: EDUCATIONAL_NOTICE,
      },
    };
  }
  needsRotation(memberLeft = false) {
    return memberLeft || this.counter >= this.rotationMsgs;
  }
  encryptEvent(content) {
    requireObject(content, 'event content');
    const counter = this.counter++;
    const mk = RatchetLite.messageKey(this.chainKey, counter);
    const ciphertext = aesGcmEncrypt(mk, canonicalStringify(content),
      `${this.roomId}:${this.sessionId}:${counter}`);
    this.chainKey = RatchetLite.advanceChain(this.chainKey);
    return {
      algorithm: MEGOLM_ALGORITHM, sender_key: this.senderKey,
      session_id: this.sessionId, device_id: this.senderDeviceId,
      ciphertext, counter,
    };
  }
  decryptEvent(encryptedContent) {
    requireObject(encryptedContent, 'encrypted content');
    assertOk(encryptedContent.session_id === this.sessionId, ERR.NOT_FOUND,
      `unknown group session ${encryptedContent.session_id}`, 404);
    const counter = encryptedContent.counter;
    assertOk(Number.isInteger(counter), ERR.INVALID_PARAM, 'encrypted content missing counter');
    if (this.skipped.has(counter)) {
      const mk = this.skipped.get(counter);
      this.skipped.delete(counter);
      return JSON.parse(aesGcmDecrypt(mk, encryptedContent.ciphertext,
        `${this.roomId}:${this.sessionId}:${counter}`));
    }
    const start = this.recvCounter ?? this.counter;
    assertOk(counter >= start || this.skipped.has(counter), ERR.BAD_STATE,
      `group message ${counter} already decrypted`);
    assertOk(counter - start <= this.maxSkip, ERR.BAD_STATE, 'too many skipped group messages');
    let chain = this.chainKey;
    for (let i = start; i < counter; i++) {
      this.skipped.set(i, RatchetLite.messageKey(chain, i));
      chain = RatchetLite.advanceChain(chain);
    }
    const mk = RatchetLite.messageKey(chain, counter);
    const plaintext = aesGcmDecrypt(mk, encryptedContent.ciphertext,
      `${this.roomId}:${this.sessionId}:${counter}`);
    this.chainKey = RatchetLite.advanceChain(chain);
    this.recvCounter = counter + 1;
    this.counter = Math.max(this.counter, counter + 1);
    return JSON.parse(plaintext);
  }
  describe() {
    return { roomId: this.roomId, sessionId: this.sessionId, counter: this.counter,
      senderUserId: this.senderUserId, senderDeviceId: this.senderDeviceId,
      needsRotation: this.needsRotation(), educational: true };
  }
}
export class TrustStore {
  constructor() { this.trust = new Map(); this.blocked = new Set(); }
  key(userId, deviceId) { return `${userId}\u0000${deviceId}`; }
  setTrust(userId, deviceId, level, identityKey = null) {
    assertOk(['verified', 'unverified', 'blocked', 'unknown'].includes(level),
      ERR.INVALID_PARAM, `bad trust level ${level}`);
    this.trust.set(this.key(userId, deviceId),
      { userId, deviceId, level, identityKey, updatedAt: Date.now() });
    if (level === 'blocked') this.blocked.add(this.key(userId, deviceId));
    else this.blocked.delete(this.key(userId, deviceId));
    return this.getTrust(userId, deviceId);
  }
  verifyDevice(userId, deviceId, identityKey, expectedFingerprint = null) {
    if (expectedFingerprint) {
      assertOk(fingerprintOf(identityKey) === expectedFingerprint, ERR.FORBIDDEN,
        'fingerprint mismatch: possible man-in-the-middle (lite check)', 403);
    }
    return this.setTrust(userId, deviceId, 'verified', identityKey);
  }
  getTrust(userId, deviceId) {
    return this.trust.get(this.key(userId, deviceId))
      || { userId, deviceId, level: 'unknown', identityKey: null };
  }
  isBlocked(userId, deviceId) { return this.blocked.has(this.key(userId, deviceId)); }
  allVerified(userId, deviceIds) {
    return deviceIds.every((d) => this.getTrust(userId, d).level === 'verified');
  }
  summary() {
    const counts = { verified: 0, unverified: 0, blocked: 0, unknown: 0 };
    for (const t of this.trust.values()) counts[t.level]++;
    return counts;
  }
}
export class CrossSigningLite {
  constructor(userId, rng = null) {
    this.userId = userId;
    const r = rng || new SeededRng(`xsign:${userId}`);
    this.masterPrivate = deriveKeyHex('master-private', `${userId}:${r.hex(16)}`);
    this.masterKey = sha256Hex(`master-public:${this.masterPrivate}`);
    this.selfSigningPrivate = deriveKeyHex('self-signing-private', `${userId}:${r.hex(16)}`);
    this.selfSigningKey = sha256Hex(`self-signing-public:${this.selfSigningPrivate}`);
    this.userSigningPrivate = deriveKeyHex('user-signing-private', `${userId}:${r.hex(16)}`);
    this.userSigningKey = sha256Hex(`user-signing-public:${this.userSigningPrivate}`);
    this.signedDevices = new Map();
    this.signedUsers = new Map();
  }
  signWith(privateKey, payload) {
    return hmacHex(`net16-xsign:${privateKey}`,
      typeof payload === 'string' ? payload : canonicalStringify(payload));
  }
  publicKeys() {
    const master = { user_id: this.userId, usage: ['master'],
      keys: { [`ed25519:${this.masterKey.slice(0, 16)}`]: this.masterKey } };
    const selfSigning = { user_id: this.userId, usage: ['self_signing'],
      keys: { [`ed25519:${this.selfSigningKey.slice(0, 16)}`]: this.selfSigningKey },
      signatures: { [this.userId]: { [`ed25519:${this.masterKey.slice(0, 16)}`]:
        this.signWith(this.masterPrivate, { usage: ['self_signing'], key: this.selfSigningKey }) } } };
    const userSigning = { user_id: this.userId, usage: ['user_signing'],
      keys: { [`ed25519:${this.userSigningKey.slice(0, 16)}`]: this.userSigningKey },
      signatures: { [this.userId]: { [`ed25519:${this.masterKey.slice(0, 16)}`]:
        this.signWith(this.masterPrivate, { usage: ['user_signing'], key: this.userSigningKey }) } } };
    return { masterKey: master, selfSigningKey: selfSigning, userSigningKey: userSigning };
  }
  signDevice(deviceKeys) {
    const bundle = deviceKeys.publicBundle();
    const signature = this.signWith(this.selfSigningPrivate,
      { user_id: bundle.user_id, device_id: bundle.device_id, keys: bundle.keys });
    this.signedDevices.set(deviceKeys.deviceId, { bundle, signature });
    return { ...bundle, signatures: { ...bundle.signatures,
      [this.userId]: { ...(bundle.signatures[this.userId] || {}),
        [`ed25519:${this.selfSigningKey.slice(0, 16)}`]: signature } } };
  }
  signUser(otherUserId, otherMasterKey) {
    const signature = this.signWith(this.userSigningPrivate,
      { user_id: otherUserId, master_key: otherMasterKey });
    this.signedUsers.set(otherUserId, { masterKey: otherMasterKey, signature });
    return signature;
  }
  isDeviceSigned(deviceId) { return this.signedDevices.has(deviceId); }
  recoveryKey() {
    return base64UrlEncode(Buffer.from(
      deriveKeyHex('recovery', this.masterPrivate).slice(0, 48), 'hex'));
  }
}
export class KeyBackupLite {
  constructor(passphrase, rng = null) {
    requireString(passphrase, 'passphrase', { min: 4 });
    this.salt = (rng || new SeededRng('backup')).hex(8);
    this.backupKey = deriveKeyHex('key-backup', `${this.salt}:${passphrase}`);
    this.version = 'net16-backup-1';
    this.sessions = new Map();
  }
  static restore(passphrase, salt, version = 'net16-backup-1') {
    const backup = new KeyBackupLite(passphrase);
    backup.salt = salt;
    backup.backupKey = deriveKeyHex('key-backup', `${salt}:${passphrase}`);
    backup.version = version;
    return backup;
  }
  authData() {
    return { algorithm: 'm.megolm_backup.v1.curve25519-aes-sha2-net16lite',
      auth_data: { public_key: sha256Hex(`backup-public:${this.backupKey}`), salt: this.salt },
      version: this.version, educational_notice: EDUCATIONAL_NOTICE };
  }
  backupSession(groupSession) {
    const payload = groupSession.sharePayload().content;
    const encrypted = aesGcmEncrypt(this.backupKey, canonicalStringify(payload),
      `backup:${payload.session_id}`);
    const entry = { first_message_index: 0, forwarded_count: 0, is_verified: true,
      session_data: { ciphertext: encrypted, session_id: payload.session_id,
        room_id: payload.room_id } };
    this.sessions.set(`${payload.room_id}\u0000${payload.session_id}`, entry);
    return entry;
  }
  restoreSession(roomId, sessionId) {
    const entry = this.sessions.get(`${roomId}\u0000${sessionId}`);
    assertOk(entry, ERR.NOT_FOUND, 'backed-up session not found', 404);
    const plaintext = aesGcmDecrypt(this.backupKey, entry.session_data.ciphertext,
      `backup:${sessionId}`);
    return GroupSessionLite.fromShared(JSON.parse(plaintext));
  }
  listSessions() {
    return [...this.sessions.keys()].map((k) => {
      const [roomId, sessionId] = k.split('\u0000');
      return { roomId, sessionId };
    });
  }
  export() {
    return { version: this.version, salt: this.salt,
      sessions: [...this.sessions.entries()].map(([k, v]) => ({ key: k, entry: deepClone(v) })) };
  }
  import(data) {
    for (const { key, entry } of data.sessions || []) this.sessions.set(key, deepClone(entry));
    return this.sessions.size;
  }
}
export class CryptoStoreLite {
  constructor({ userId, deviceId, seed = null, clock = null }) {
    this.userId = userId;
    this.deviceId = deviceId;
    this.clock = clock || new VirtualClock();
    this.rng = new SeededRng(seed ?? `${userId}:${deviceId}:crypto`);
    this.deviceKeys = new DeviceKeys({ userId, deviceId, rng: this.rng });
    this.olmSessions = new Map();
    this.outboundGroup = new Map();
    this.inboundGroup = new Map();
    this.trust = new TrustStore();
    this.crossSigning = null;
    this.backup = null;
  }
  olmKey(userId, deviceId) { return `${userId}\u0000${deviceId}`; }
  getOrCreateOlmSession(remoteBundle, claimedOneTime) {
    const key = this.olmKey(remoteBundle.user_id, remoteBundle.device_id);
    if (!this.olmSessions.has(key)) {
      this.olmSessions.set(key, OlmSessionLite.initOutbound(this.deviceKeys, remoteBundle, claimedOneTime));
    }
    return this.olmSessions.get(key);
  }
  acceptOlmMessage(senderUserId, senderDeviceId, senderIdentityKey, payload) {
    const key = this.olmKey(senderUserId, senderDeviceId);
    if (!this.olmSessions.has(key)) {
      const entry = Object.values(payload.ciphertext || {})[0];
      const session = OlmSessionLite.initInbound(this.deviceKeys, senderIdentityKey,
        senderUserId, senderDeviceId, entry?.one_time_key_id || null);
      this.olmSessions.set(key, session);
    }
    return this.olmSessions.get(key).decrypt(payload);
  }
  ensureOutboundGroup(roomId, { rotate = false, memberLeft = false } = {}) {
    const existing = this.outboundGroup.get(roomId);
    if (existing && !rotate && !existing.needsRotation(memberLeft)) return existing;
    const session = GroupSessionLite.createOutbound({
      roomId, deviceKeys: this.deviceKeys, rng: this.rng, clock: this.clock });
    this.outboundGroup.set(roomId, session);
    this.inboundGroup.set(session.sessionId, GroupSessionLite.fromShared(
      session.sharePayload().content, this.clock));
    return session;
  }
  importRoomKey(payloadContent) {
    const session = GroupSessionLite.fromShared(payloadContent, this.clock);
    this.inboundGroup.set(session.sessionId, session);
    return session;
  }
  encryptRoomMessage(roomId, content) {
    const session = this.ensureOutboundGroup(roomId);
    return { type: ET.ENCRYPTED, content: session.encryptEvent(content), session };
  }
  decryptRoomEvent(event) {
    if (event.type !== ET.ENCRYPTED) return { decrypted: false, content: event.content };
    const session = this.inboundGroup.get(event.content.session_id);
    if (!session) {
      return { decrypted: false, reason: 'missing group session key',
        content: { msgtype: 'm.bad.encrypted', body: '** Unable to decrypt: missing session key **' } };
    }
    try {
      const content = session.decryptEvent(event.content);
      return { decrypted: true, content, senderKey: event.content.sender_key };
    } catch (e) {
      return { decrypted: false, reason: e.message,
        content: { msgtype: 'm.bad.encrypted', body: `** Unable to decrypt: ${e.message} **` } };
    }
  }
  enableCrossSigning() {
    this.crossSigning = new CrossSigningLite(this.userId, this.rng);
    return this.crossSigning.publicKeys();
  }
  enableBackup(passphrase) {
    this.backup = new KeyBackupLite(passphrase, this.rng);
    return this.backup.authData();
  }
  backupAllSessions() {
    assertOk(this.backup, ERR.BAD_STATE, 'key backup not enabled');
    let n = 0;
    for (const session of this.outboundGroup.values()) { this.backup.backupSession(session); n++; }
    return n;
  }
  describe() {
    return { userId: this.userId, deviceId: this.deviceId,
      fingerprint: this.deviceKeys.fingerprint(),
      olmSessions: this.olmSessions.size,
      outboundGroupSessions: this.outboundGroup.size,
      inboundGroupSessions: this.inboundGroup.size,
      oneTimePrivateRemaining: this.deviceKeys.oneTimePrivateCount(),
      trust: this.trust.summary(),
      crossSigning: Boolean(this.crossSigning), backup: Boolean(this.backup),
      educationalNotice: EDUCATIONAL_NOTICE };
  }
}
export function encryptToDevicePayload(olmSession, type, content) {
  return olmSession.encrypt(canonicalStringify({ type, content }));
}
export function decryptToDevicePayload(cryptoStore, sender, payload) {
  const plaintext = cryptoStore.acceptOlmMessage(sender.userId, sender.deviceId,
    sender.identityKey, payload);
  return JSON.parse(plaintext);
}
