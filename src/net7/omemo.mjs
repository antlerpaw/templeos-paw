import { el } from "./xml.mjs";
import { NS } from "./stanza.mjs";
import { bareJid } from "./jid.mjs";
import {
  base64ToBytes,
  bytesToBase64,
  concatBytes,
  decryptThenMac,
  encryptThenMac,
  fingerprintHex,
  fromUtf8,
  hkdfSha256,
  hmacSha256,
  randomBytes,
  utf8,
  x25519KeyPair,
  x25519Shared,
} from "./crypto.mjs";
export class OmemoError extends Error {
  constructor(message) {
    super(message);
    this.name = "OmemoError";
  }
}
export class OmemoIdentity {
  constructor(options = {}) {
    this.deviceId = options.deviceId ?? (1000 + Math.floor(Math.random() * 900000));
    this.identityKeyPair = options.identityKeyPair ?? x25519KeyPair();
    this.signedPreKeyPair = options.signedPreKeyPair ?? x25519KeyPair();
    this.signedPreKeyId = options.signedPreKeyId ?? 1;
    this.preKeys = new Map();
    const preKeyCount = options.preKeyCount ?? 10;
    for (let i = 1; i <= preKeyCount; i++) {
      this.preKeys.set(i, x25519KeyPair());
    }
    this.trust = new Map();
  }
  get identityPublicKey() {
    return this.identityKeyPair.publicKey;
  }
  fingerprint() {
    return fingerprintHex(this.identityPublicKey);
  }
  bundleElement() {
    const preKeyEls = [...this.preKeys.entries()].map(([id, pair]) => {
      return el("preKeyPublic", { preKeyId: String(id) }, bytesToBase64(pair.publicKey));
    });
    const signature = hmacSha256(this.identityKeyPair.privateKey, this.signedPreKeyPair.publicKey);
    return el("bundle", { xmlns: NS.omemo }, [
      el("signedPreKeyPublic", { signedPreKeyId: String(this.signedPreKeyId) },
        bytesToBase64(this.signedPreKeyPair.publicKey)),
      el("signedPreKeySignature", {}, bytesToBase64(signature)),
      el("identityKey", {}, bytesToBase64(this.identityPublicKey)),
      el("prekeys", {}, preKeyEls),
    ]);
  }
  deviceListElement(deviceIds) {
    const devices = deviceIds.map((id) => el("device", { id: String(id) }));
    return el("list", { xmlns: NS.omemo }, devices);
  }
  setTrust(bareJidValue, deviceId, trusted) {
    this.trust.set(`${bareJid(bareJidValue)}:${deviceId}`, Boolean(trusted));
  }
  isTrusted(bareJidValue, deviceId) {
    return this.trust.get(`${bareJid(bareJidValue)}:${deviceId}`) ?? null;
  }
  consumePreKey(id) {
    const pair = this.preKeys.get(id) ?? null;
    if (pair) this.preKeys.delete(id);
    return pair;
  }
  replenishPreKeys(count = 10) {
    let nextId = Math.max(0, ...this.preKeys.keys()) + 1;
    for (let i = 0; i < count; i++) {
      this.preKeys.set(nextId, x25519KeyPair());
      nextId += 1;
    }
    return this.preKeys.size;
  }
}
export function parseOmemoBundle(element) {
  const bundle = element.local === "bundle" ? element : element.child("bundle", NS.omemo);
  if (!bundle) throw new OmemoError("missing OMEMO bundle");
  const signedPreKey = bundle.child("signedPreKeyPublic");
  const preKeys = new Map();
  const preKeysEl = bundle.child("prekeys");
  for (const preKey of preKeysEl?.childrenNamed("preKeyPublic") ?? []) {
    preKeys.set(Number.parseInt(preKey.getAttr("preKeyId"), 10), base64ToBytes(preKey.text));
  }
  return {
    identityKey: base64ToBytes(bundle.child("identityKey")?.text ?? ""),
    signedPreKeyId: Number.parseInt(signedPreKey?.getAttr("signedPreKeyId") ?? "0", 10),
    signedPreKey: base64ToBytes(signedPreKey?.text ?? ""),
    signedPreKeySignature: base64ToBytes(bundle.child("signedPreKeySignature")?.text ?? ""),
    preKeys,
  };
}
export function omemoBundleNode(deviceId) {
  return `${NS.omemo}.bundles:${deviceId}`;
}
export function omemoDeviceListNode() {
  return `${NS.omemo}.devicelist`;
}
function kdfRoot(rootKey, dhOutput) {
  const derived = hkdfSha256(dhOutput, rootKey, "net7-omemo-root", 64);
  return { rootKey: derived.slice(0, 32), chainKey: derived.slice(32, 64) };
}
function kdfChain(chainKey) {
  const messageKey = hmacSha256(chainKey, utf8("net7-message-key"));
  const nextChainKey = hmacSha256(chainKey, utf8("net7-chain-key"));
  return { messageKey, nextChainKey };
}
export class DoubleRatchet {
  constructor(options) {
    this.rootKey = options.rootKey;
    this.sendingChainKey = options.sendingChainKey ?? null;
    this.receivingChainKey = options.receivingChainKey ?? null;
    this.myRatchetKeyPair = options.myRatchetKeyPair;
    this.theirRatchetPublicKey = options.theirRatchetPublicKey ?? null;
    this.sendCounter = 0;
    this.receiveCounter = 0;
    this.previousSendCounter = 0;
    this.skippedKeys = new Map();
    this.maxSkip = 100;
  }
  static initiator(sharedSecret, theirRatchetPublicKey) {
    const myRatchetKeyPair = x25519KeyPair();
    const dhOutput = x25519Shared(myRatchetKeyPair.privateKey, theirRatchetPublicKey);
    const derived = kdfRoot(sharedSecret, dhOutput);
    return new DoubleRatchet({
      rootKey: derived.rootKey,
      sendingChainKey: derived.chainKey,
      myRatchetKeyPair,
      theirRatchetPublicKey,
    });
  }
  static responder(sharedSecret, myRatchetKeyPair) {
    return new DoubleRatchet({
      rootKey: sharedSecret,
      myRatchetKeyPair,
      theirRatchetPublicKey: null,
    });
  }
  header() {
    return {
      ratchetPublicKey: this.myRatchetKeyPair.publicKey,
      counter: this.sendCounter,
      previousCounter: this.previousSendCounter,
    };
  }
  encrypt(plaintext) {
    if (!this.sendingChainKey) throw new OmemoError("no sending chain yet");
    const header = this.header();
    const { messageKey, nextChainKey } = kdfChain(this.sendingChainKey);
    this.sendingChainKey = nextChainKey;
    this.sendCounter += 1;
    const associated = headerAssociatedData(header);
    const sealed = encryptThenMac(messageKey, plaintext, associated);
    return { header, nonce: sealed.nonce, ciphertext: sealed.ciphertext, tag: sealed.tag };
  }
  decrypt(envelope) {
    const header = envelope.header;
    const skippedKeyId = skippedId(header);
    if (this.skippedKeys.has(skippedKeyId)) {
      const messageKey = this.skippedKeys.get(skippedKeyId);
      this.skippedKeys.delete(skippedKeyId);
      return decryptThenMac(messageKey, envelope.nonce, envelope.ciphertext, envelope.tag,
        headerAssociatedData(header));
    }
    const theirKeyChanged = !this.theirRatchetPublicKey ||
      !equalBytes(this.theirRatchetPublicKey, header.ratchetPublicKey);
    if (theirKeyChanged) {
      this.skipMessageKeys(header.previousCounter);
      this.dhRatchet(header.ratchetPublicKey);
    }
    this.skipMessageKeys(header.counter);
    if (!this.receivingChainKey) throw new OmemoError("no receiving chain");
    const { messageKey, nextChainKey } = kdfChain(this.receivingChainKey);
    this.receivingChainKey = nextChainKey;
    this.receiveCounter += 1;
    return decryptThenMac(messageKey, envelope.nonce, envelope.ciphertext, envelope.tag,
      headerAssociatedData(header));
  }
  skipMessageKeys(until) {
    if (!this.receivingChainKey) return;
    if (until - this.receiveCounter > this.maxSkip) {
      throw new OmemoError("too many skipped message keys");
    }
    while (this.receiveCounter < until) {
      const { messageKey, nextChainKey } = kdfChain(this.receivingChainKey);
      this.receivingChainKey = nextChainKey;
      const header = {
        ratchetPublicKey: this.theirRatchetPublicKey,
        counter: this.receiveCounter,
        previousCounter: 0,
      };
      this.skippedKeys.set(skippedId(header), messageKey);
      this.receiveCounter += 1;
    }
  }
  dhRatchet(theirRatchetPublicKey) {
    this.previousSendCounter = this.sendCounter;
    this.sendCounter = 0;
    this.receiveCounter = 0;
    this.theirRatchetPublicKey = theirRatchetPublicKey;
    const receiveDh = x25519Shared(this.myRatchetKeyPair.privateKey, theirRatchetPublicKey);
    const receiveDerived = kdfRoot(this.rootKey, receiveDh);
    this.rootKey = receiveDerived.rootKey;
    this.receivingChainKey = receiveDerived.chainKey;
    this.myRatchetKeyPair = x25519KeyPair();
    const sendDh = x25519Shared(this.myRatchetKeyPair.privateKey, theirRatchetPublicKey);
    const sendDerived = kdfRoot(this.rootKey, sendDh);
    this.rootKey = sendDerived.rootKey;
    this.sendingChainKey = sendDerived.chainKey;
  }
}
function equalBytes(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}
function skippedId(header) {
  return `${bytesToBase64(header.ratchetPublicKey)}:${header.counter}`;
}
function headerAssociatedData(header) {
  const counters = new Uint8Array(8);
  const view = new DataView(counters.buffer);
  view.setUint32(0, header.counter, false);
  view.setUint32(4, header.previousCounter, false);
  return concatBytes(header.ratchetPublicKey, counters);
}
export class OmemoSession {
  constructor(ratchet, options = {}) {
    this.ratchet = ratchet;
    this.remoteBareJid = options.remoteBareJid ? bareJid(options.remoteBareJid) : "";
    this.remoteDeviceId = options.remoteDeviceId ?? 0;
    this.preKeyMessage = options.preKeyMessage ?? null;
    this.establishedAt = new Date();
  }
  static initiate(identity, remoteBundle, remoteBareJid, remoteDeviceId) {
    const ephemeral = x25519KeyPair();
    const preKeyEntries = [...remoteBundle.preKeys.entries()];
    if (preKeyEntries.length === 0) throw new OmemoError("remote bundle has no prekeys");
    const [preKeyId, preKeyPublic] = preKeyEntries[0];
    const dh1 = x25519Shared(identity.identityKeyPair.privateKey, remoteBundle.signedPreKey);
    const dh2 = x25519Shared(ephemeral.privateKey, remoteBundle.identityKey);
    const dh3 = x25519Shared(ephemeral.privateKey, remoteBundle.signedPreKey);
    const dh4 = x25519Shared(ephemeral.privateKey, preKeyPublic);
    const sharedSecret = hkdfSha256(
      concatBytes(dh1, dh2, dh3, dh4),
      utf8("net7-omemo-x3dh-lite"),
      "net7 omemo session",
      32,
    );
    const ratchet = DoubleRatchet.initiator(sharedSecret, remoteBundle.signedPreKey);
    const preKeyMessage = {
      identityKey: identity.identityPublicKey,
      ephemeralKey: ephemeral.publicKey,
      signedPreKeyId: remoteBundle.signedPreKeyId,
      preKeyId,
    };
    return new OmemoSession(ratchet, { remoteBareJid, remoteDeviceId, preKeyMessage });
  }
  static accept(identity, preKeyMessage, remoteBareJid, remoteDeviceId) {
    const preKeyPair = identity.consumePreKey(preKeyMessage.preKeyId);
    if (!preKeyPair) throw new OmemoError("unknown one-time prekey");
    const dh1 = x25519Shared(identity.signedPreKeyPair.privateKey, preKeyMessage.identityKey);
    const dh2 = x25519Shared(identity.identityKeyPair.privateKey, preKeyMessage.ephemeralKey);
    const dh3 = x25519Shared(identity.signedPreKeyPair.privateKey, preKeyMessage.ephemeralKey);
    const dh4 = x25519Shared(preKeyPair.privateKey, preKeyMessage.ephemeralKey);
    const sharedSecret = hkdfSha256(
      concatBytes(dh1, dh2, dh3, dh4),
      utf8("net7-omemo-x3dh-lite"),
      "net7 omemo session",
      32,
    );
    const ratchet = DoubleRatchet.responder(sharedSecret, identity.signedPreKeyPair);
    return new OmemoSession(ratchet, { remoteBareJid, remoteDeviceId });
  }
  encryptText(text) {
    return this.ratchet.encrypt(utf8(text));
  }
  decryptText(envelope) {
    return fromUtf8(this.ratchet.decrypt(envelope));
  }
  encryptPayloadElement(plaintext, recipientDeviceId, senderDeviceId) {
    const payloadKey = randomBytes(32);
    const sealedPayload = encryptThenMac(payloadKey, utf8(plaintext));
    const keyEnvelope = this.ratchet.encrypt(payloadKey);
    const headerChildren = [];
    const keyAttrs = { rid: String(recipientDeviceId) };
    if (this.preKeyMessage) keyAttrs.prekey = "true";
    headerChildren.push(el("key", keyAttrs, bytesToBase64(serializeEnvelope(keyEnvelope))));
    headerChildren.push(el("iv", {}, bytesToBase64(sealedPayload.nonce)));
    if (this.preKeyMessage) {
      headerChildren.push(el("preKeyMessage", {}, bytesToBase64(serializePreKeyMessage(this.preKeyMessage))));
    }
    const header = el("header", { sid: String(senderDeviceId) }, headerChildren);
    const payload = el("payload", {}, bytesToBase64(
      concatBytes(sealedPayload.tag, sealedPayload.ciphertext),
    ));
    const element = el("encrypted", { xmlns: NS.omemo }, [header, payload]);
    this.preKeyMessage = null;
    return element;
  }
  decryptPayloadElement(element) {
    const header = element.child("header");
    const keyEl = header?.child("key");
    const iv = base64ToBytes(header?.child("iv")?.text ?? "");
    const payloadBytes = base64ToBytes(element.child("payload")?.text ?? "");
    if (!keyEl || payloadBytes.length < 16) throw new OmemoError("malformed OMEMO payload");
    const keyEnvelope = deserializeEnvelope(base64ToBytes(keyEl.text));
    const payloadKey = this.ratchet.decrypt(keyEnvelope);
    const tag = payloadBytes.slice(0, 16);
    const ciphertext = payloadBytes.slice(16);
    return fromUtf8(decryptThenMac(payloadKey, iv, ciphertext, tag));
  }
}
export function serializeEnvelope(envelope) {
  const header = envelope.header;
  const counters = new Uint8Array(8);
  const view = new DataView(counters.buffer);
  view.setUint32(0, header.counter, false);
  view.setUint32(4, header.previousCounter, false);
  return concatBytes(
    header.ratchetPublicKey,
    counters,
    envelope.nonce,
    envelope.tag,
    envelope.ciphertext,
  );
}
export function deserializeEnvelope(bytes) {
  if (bytes.length < 32 + 8 + 12 + 16) throw new OmemoError("envelope too short");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    header: {
      ratchetPublicKey: bytes.slice(0, 32),
      counter: view.getUint32(32, false),
      previousCounter: view.getUint32(36, false),
    },
    nonce: bytes.slice(40, 52),
    tag: bytes.slice(52, 68),
    ciphertext: bytes.slice(68),
  };
}
export function serializePreKeyMessage(message) {
  const ids = new Uint8Array(8);
  const view = new DataView(ids.buffer);
  view.setUint32(0, message.signedPreKeyId, false);
  view.setUint32(4, message.preKeyId, false);
  return concatBytes(message.identityKey, message.ephemeralKey, ids);
}
export function deserializePreKeyMessage(bytes) {
  if (bytes.length !== 72) throw new OmemoError("bad prekey message length");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    identityKey: bytes.slice(0, 32),
    ephemeralKey: bytes.slice(32, 64),
    signedPreKeyId: view.getUint32(64, false),
    preKeyId: view.getUint32(68, false),
  };
}
export function extractPreKeyMessage(element) {
  const header = element.child("header");
  const preKeyEl = header?.child("preKeyMessage");
  if (!preKeyEl) return null;
  return deserializePreKeyMessage(base64ToBytes(preKeyEl.text));
}
export function fingerprintOfBundle(bundle) {
  return fingerprintHex(bundle.identityKey);
}
