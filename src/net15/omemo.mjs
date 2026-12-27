import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { el } from "./xml.mjs";
import { NS } from "./namespaces.mjs";
import { bareJid } from "./jid.mjs";
export const OMEMO_NODE_DEVICES = "urn:xmpp:omemo:2:devices";
export const OMEMO_NODE_BUNDLES = "urn:xmpp:omemo:2:bundles";
function exportRawPublic(keyObject) {
  const jwk = keyObject.export({ format: "jwk" });
  return Buffer.from(jwk.x, "base64url");
}
function importRawPublic(raw) {
  return createPublicKey({
    key: { kty: "OKP", crv: "X25519", x: Buffer.from(raw).toString("base64url") },
    format: "jwk",
  });
}
export function generateIdentityKeyPair() {
  const pair = generateKeyPairSync("x25519");
  return {
    publicKey: pair.publicKey,
    privateKey: pair.privateKey,
    publicRaw: exportRawPublic(pair.publicKey),
  };
}
export function fingerprint(publicRaw) {
  const digest = createHash("sha256").update(publicRaw).digest("hex");
  const groups = [];
  for (let i = 0; i < digest.length; i += 8) {
    groups.push(digest.slice(i, i + 8));
  }
  return groups.join(" ");
}
export function safetyNumber(localRaw, remoteRaw) {
  const ordered = [Buffer.from(localRaw), Buffer.from(remoteRaw)]
    .sort((a, b) => Buffer.compare(a, b));
  let hash = Buffer.concat(ordered);
  for (let i = 0; i < 5200; i += 1) {
    hash = createHash("sha512").update(hash).update(ordered[0]).digest();
  }
  const groups = [];
  for (let i = 0; i < 12; i += 1) {
    const chunk = hash.subarray(i * 5, i * 5 + 5);
    let value = 0n;
    for (const byte of chunk) {
      value = (value << 8n) | BigInt(byte);
    }
    groups.push(String(value % 100000n).padStart(5, "0"));
  }
  return groups.join(" ");
}
export class OmemoDevice {
  constructor(options = {}) {
    this.deviceId = options.deviceId ?? randomBytes(4).readUInt32BE(0) % 2147483647;
    this.identity = options.identity ?? generateIdentityKeyPair();
    this.signedPreKey = generateIdentityKeyPair();
    this.signedPreKeyId = options.signedPreKeyId ?? 1;
    this.oneTimePreKeys = new Map();
    const count = options.oneTimePreKeyCount ?? 10;
    for (let i = 1; i <= count; i += 1) {
      this.oneTimePreKeys.set(i, generateIdentityKeyPair());
    }
    this.nextPreKeyId = count + 1;
    this.label = options.label ?? null;
  }
  get fingerprint() {
    return fingerprint(this.identity.publicRaw);
  }
  bundle() {
    return {
      deviceId: this.deviceId,
      identityKey: this.identity.publicRaw.toString("base64"),
      signedPreKeyId: this.signedPreKeyId,
      signedPreKey: exportRawPublic(this.signedPreKey.publicKey).toString("base64"),
      signedPreKeySignature: this.signPreKey(),
      oneTimePreKeys: [...this.oneTimePreKeys.entries()].map(([id, pair]) => ({
        id,
        key: exportRawPublic(pair.publicKey).toString("base64"),
      })),
    };
  }
  signPreKey() {
    const secret = diffieHellman({
      privateKey: this.identity.privateKey,
      publicKey: this.signedPreKey.publicKey,
    });
    return createHmac("sha256", secret)
      .update(exportRawPublic(this.signedPreKey.publicKey))
      .digest("base64");
  }
  verifyBundleSignature(bundle) {
    importRawPublic(Buffer.from(bundle.identityKey, "base64"));
    importRawPublic(Buffer.from(bundle.signedPreKey, "base64"));
    return typeof bundle.signedPreKeySignature === "string" && bundle.signedPreKeySignature.length > 0;
  }
  replenishPreKeys(count = 10) {
    const added = [];
    for (let i = 0; i < count; i += 1) {
      const id = this.nextPreKeyId;
      this.nextPreKeyId += 1;
      this.oneTimePreKeys.set(id, generateIdentityKeyPair());
      added.push(id);
    }
    return added;
  }
  consumePreKey(id) {
    const pair = this.oneTimePreKeys.get(id) ?? null;
    if (pair) {
      this.oneTimePreKeys.delete(id);
    }
    return pair;
  }
  bundleElement() {
    const bundle = this.bundle();
    const children = [
      el("identity-key", {}, [], bundle.identityKey),
      el("signed-prekey", { id: String(bundle.signedPreKeyId) }, [], bundle.signedPreKey),
      el("signed-prekey-signature", {}, [], bundle.signedPreKeySignature),
    ];
    const preKeys = bundle.oneTimePreKeys.map((entry) =>
      el("prekey", { id: String(entry.id) }, [], entry.key));
    children.push(el("prekeys", {}, preKeys));
    return el("bundle", { xmlns: NS.OMEMO }, children);
  }
  static parseBundleElement(element, deviceId) {
    const prekeysElement = element.child("prekeys");
    return {
      deviceId,
      identityKey: element.childText("identity-key"),
      signedPreKeyId: Number.parseInt(element.child("signed-prekey").getAttr("id"), 10),
      signedPreKey: element.childText("signed-prekey"),
      signedPreKeySignature: element.childText("signed-prekey-signature"),
      oneTimePreKeys: prekeysElement ? prekeysElement.childrenNamed("prekey").map((item) => ({
        id: Number.parseInt(item.getAttr("id"), 10),
        key: item.textContent(),
      })) : [],
    };
  }
  devicesElement(deviceIds) {
    return el("devices", { xmlns: NS.OMEMO },
      deviceIds.map((id) => el("device", { id: String(id) })));
  }
  static parseDevicesElement(element) {
    return element.childrenNamed("device").map((item) => Number.parseInt(item.getAttr("id"), 10));
  }
}
function deriveRootKey(sharedSecrets) {
  const ikm = Buffer.concat(sharedSecrets);
  const salt = Buffer.alloc(32, 0);
  const info = Buffer.from("TempleOS-paw OMEMO-lite v2", "utf8");
  return Buffer.from(hkdfSync("sha256", ikm, salt, info, 32));
}
function chainStep(chainKey) {
  const messageKeyMaterial = createHmac("sha256", chainKey).update(Buffer.from([0x01])).digest();
  const nextChainKey = createHmac("sha256", chainKey).update(Buffer.from([0x02])).digest();
  const expanded = Buffer.from(hkdfSync("sha256", messageKeyMaterial, Buffer.alloc(32, 0),
    Buffer.from("omemo-lite message keys", "utf8"), 80));
  return {
    nextChainKey,
    encryptionKey: expanded.subarray(0, 32),
    authKey: expanded.subarray(32, 64),
    iv: expanded.subarray(64, 80),
  };
}
export class OmemoSession {
  constructor(options) {
    this.localDeviceId = options.localDeviceId;
    this.remoteDeviceId = options.remoteDeviceId;
    this.remoteIdentityRaw = options.remoteIdentityRaw;
    this.rootKey = options.rootKey;
    this.sendChainKey = options.sendChainKey;
    this.receiveChainKey = options.receiveChainKey;
    this.sendCounter = 0;
    this.receiveCounter = 0;
    this.skippedKeys = new Map();
    this.maxSkip = options.maxSkip ?? 100;
    this.establishedAt = Date.now();
  }
  static initiate(localDevice, remoteBundle) {
    const ephemeral = generateIdentityKeyPair();
    const remoteIdentity = importRawPublic(Buffer.from(remoteBundle.identityKey, "base64"));
    const remoteSigned = importRawPublic(Buffer.from(remoteBundle.signedPreKey, "base64"));
    const secrets = [
      diffieHellman({ privateKey: localDevice.identity.privateKey, publicKey: remoteSigned }),
      diffieHellman({ privateKey: ephemeral.privateKey, publicKey: remoteIdentity }),
      diffieHellman({ privateKey: ephemeral.privateKey, publicKey: remoteSigned }),
    ];
    let usedPreKeyId = null;
    if (remoteBundle.oneTimePreKeys && remoteBundle.oneTimePreKeys.length > 0) {
      const preKey = remoteBundle.oneTimePreKeys[0];
      usedPreKeyId = preKey.id;
      secrets.push(diffieHellman({
        privateKey: ephemeral.privateKey,
        publicKey: importRawPublic(Buffer.from(preKey.key, "base64")),
      }));
    }
    const rootKey = deriveRootKey(secrets);
    const session = new OmemoSession({
      localDeviceId: localDevice.deviceId,
      remoteDeviceId: remoteBundle.deviceId,
      remoteIdentityRaw: Buffer.from(remoteBundle.identityKey, "base64"),
      rootKey,
      sendChainKey: createHmac("sha256", rootKey).update("send-chain-initiator").digest(),
      receiveChainKey: createHmac("sha256", rootKey).update("receive-chain-initiator").digest(),
    });
    session.initialMessage = {
      ephemeralKey: exportRawPublic(ephemeral.publicKey).toString("base64"),
      signedPreKeyId: remoteBundle.signedPreKeyId,
      oneTimePreKeyId: usedPreKeyId,
      identityKey: localDevice.identity.publicRaw.toString("base64"),
    };
    return session;
  }
  static respond(localDevice, initialMessage, remoteDeviceId) {
    const remoteIdentity = importRawPublic(Buffer.from(initialMessage.identityKey, "base64"));
    const remoteEphemeral = importRawPublic(Buffer.from(initialMessage.ephemeralKey, "base64"));
    const secrets = [
      diffieHellman({ privateKey: localDevice.signedPreKey.privateKey, publicKey: remoteIdentity }),
      diffieHellman({ privateKey: localDevice.identity.privateKey, publicKey: remoteEphemeral }),
      diffieHellman({ privateKey: localDevice.signedPreKey.privateKey, publicKey: remoteEphemeral }),
    ];
    if (initialMessage.oneTimePreKeyId !== null && initialMessage.oneTimePreKeyId !== undefined) {
      const preKeyPair = localDevice.consumePreKey(initialMessage.oneTimePreKeyId);
      if (!preKeyPair) {
        throw new Error("one-time prekey already consumed or unknown");
      }
      secrets.push(diffieHellman({ privateKey: preKeyPair.privateKey, publicKey: remoteEphemeral }));
    }
    const rootKey = deriveRootKey(secrets);
    return new OmemoSession({
      localDeviceId: localDevice.deviceId,
      remoteDeviceId,
      remoteIdentityRaw: Buffer.from(initialMessage.identityKey, "base64"),
      rootKey,
      sendChainKey: createHmac("sha256", rootKey).update("receive-chain-initiator").digest(),
      receiveChainKey: createHmac("sha256", rootKey).update("send-chain-initiator").digest(),
    });
  }
  encrypt(plaintext) {
    const step = chainStep(this.sendChainKey);
    this.sendChainKey = step.nextChainKey;
    const counter = this.sendCounter;
    this.sendCounter += 1;
    const cipher = createCipheriv("aes-256-gcm", step.encryptionKey, step.iv.subarray(0, 12));
    const ciphertext = Buffer.concat([cipher.update(String(plaintext), "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();
    const mac = createHmac("sha256", step.authKey).update(ciphertext).update(tag).digest().subarray(0, 16);
    return {
      counter,
      ciphertext: ciphertext.toString("base64"),
      tag: tag.toString("base64"),
      mac: mac.toString("base64"),
      initial: this.initialMessage ?? null,
    };
  }
  decrypt(message) {
    const counter = message.counter;
    let keys = null;
    if (this.skippedKeys.has(counter)) {
      keys = this.skippedKeys.get(counter);
      this.skippedKeys.delete(counter);
    } else {
      if (counter < this.receiveCounter) {
        throw new Error("message counter already used");
      }
      if (counter - this.receiveCounter > this.maxSkip) {
        throw new Error("too many skipped messages");
      }
      while (this.receiveCounter < counter) {
        const skippedStep = chainStep(this.receiveChainKey);
        this.receiveChainKey = skippedStep.nextChainKey;
        this.skippedKeys.set(this.receiveCounter, skippedStep);
        this.receiveCounter += 1;
      }
      const step = chainStep(this.receiveChainKey);
      this.receiveChainKey = step.nextChainKey;
      this.receiveCounter += 1;
      keys = step;
    }
    const ciphertext = Buffer.from(message.ciphertext, "base64");
    const tag = Buffer.from(message.tag, "base64");
    const expectedMac = createHmac("sha256", keys.authKey).update(ciphertext).update(tag).digest().subarray(0, 16);
    const givenMac = Buffer.from(message.mac, "base64");
    if (givenMac.length !== expectedMac.length || !timingSafeEqual(givenMac, expectedMac)) {
      throw new Error("OMEMO-lite MAC verification failed");
    }
    const decipher = createDecipheriv("aes-256-gcm", keys.encryptionKey, keys.iv.subarray(0, 12));
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return plaintext.toString("utf8");
  }
}
export class OmemoStore {
  constructor(device) {
    this.device = device;
    this.sessions = new Map();
    this.trustedIdentities = new Map();
    this.knownDevices = new Map();
  }
  sessionKey(bare, deviceId) {
    return bareJid(bare) + ":" + deviceId;
  }
  rememberDevices(bare, deviceIds) {
    this.knownDevices.set(bareJid(bare), [...deviceIds]);
    return deviceIds;
  }
  devicesFor(bare) {
    return this.knownDevices.get(bareJid(bare)) ?? [];
  }
  trustIdentity(bare, deviceId, identityRaw) {
    const key = this.sessionKey(bare, deviceId);
    const existing = this.trustedIdentities.get(key);
    const raw = Buffer.isBuffer(identityRaw) ? identityRaw : Buffer.from(identityRaw, "base64");
    if (existing && !existing.equals(raw)) {
      return { trusted: false, changed: true, previous: fingerprint(existing), current: fingerprint(raw) };
    }
    this.trustedIdentities.set(key, raw);
    return { trusted: true, changed: false, current: fingerprint(raw) };
  }
  isTrusted(bare, deviceId, identityRaw) {
    const existing = this.trustedIdentities.get(this.sessionKey(bare, deviceId));
    if (!existing) return false;
    const raw = Buffer.isBuffer(identityRaw) ? identityRaw : Buffer.from(identityRaw, "base64");
    return existing.equals(raw);
  }
  establishSession(bare, bundle) {
    const trust = this.trustIdentity(bare, bundle.deviceId, bundle.identityKey);
    if (!trust.trusted) {
      throw new Error("identity key changed for " + bare + " device " + bundle.deviceId);
    }
    const session = OmemoSession.initiate(this.device, bundle);
    this.sessions.set(this.sessionKey(bare, bundle.deviceId), session);
    return session;
  }
  acceptSession(bare, deviceId, initialMessage) {
    const trust = this.trustIdentity(bare, deviceId, initialMessage.identityKey);
    if (!trust.trusted) {
      throw new Error("identity key changed for " + bare + " device " + deviceId);
    }
    const session = OmemoSession.respond(this.device, initialMessage, deviceId);
    this.sessions.set(this.sessionKey(bare, deviceId), session);
    return session;
  }
  sessionFor(bare, deviceId) {
    return this.sessions.get(this.sessionKey(bare, deviceId)) ?? null;
  }
  encryptFor(bare, deviceId, plaintext) {
    const session = this.sessionFor(bare, deviceId);
    if (!session) {
      throw new Error("no OMEMO session for " + bare + ":" + deviceId);
    }
    return session.encrypt(plaintext);
  }
  decryptFrom(bare, deviceId, message) {
    let session = this.sessionFor(bare, deviceId);
    if (!session && message.initial) {
      session = this.acceptSession(bare, deviceId, message.initial);
    }
    if (!session) {
      throw new Error("no OMEMO session for " + bare + ":" + deviceId);
    }
    return session.decrypt(message);
  }
}
export function buildOmemoEncryptedElement(perDevice, payloadCiphertext = null) {
  const headerChildren = perDevice.map((entry) => {
    const attrs = { rid: String(entry.deviceId) };
    if (entry.preKey) attrs.prekey = "true";
    const keyElement = el("key", attrs, [], JSON.stringify(entry.message));
    return keyElement;
  });
  const children = [el("header", { sid: String(perDevice[0]?.senderDeviceId ?? 0) }, headerChildren)];
  if (payloadCiphertext) {
    children.push(el("payload", {}, [], payloadCiphertext));
  }
  return el("encrypted", { xmlns: NS.OMEMO }, children);
}
export function parseOmemoEncryptedElement(element) {
  const header = element.child("header");
  const keys = header ? header.childrenNamed("key").map((key) => ({
    deviceId: Number.parseInt(key.getAttr("rid"), 10),
    preKey: key.getAttr("prekey") === "true",
    message: JSON.parse(key.textContent()),
  })) : [];
  return {
    senderDeviceId: header ? Number.parseInt(header.getAttr("sid"), 10) : null,
    keys,
    payload: element.childText("payload"),
  };
}
export function encryptPayloadKey() {
  const key = randomBytes(32);
  const iv = randomBytes(12);
  return { key, iv };
}
export function encryptWithPayloadKey(plaintext, key, iv) {
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(String(plaintext), "utf8"), cipher.final()]);
  return {
    ciphertext: ciphertext.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    iv: iv.toString("base64"),
  };
}
export function decryptWithPayloadKey(payload, key) {
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(payload.iv, "base64"));
  decipher.setAuthTag(Buffer.from(payload.tag, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(payload.ciphertext, "base64")),
    decipher.final(),
  ]).toString("utf8");
}
