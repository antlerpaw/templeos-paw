import {
  chacha20, hmacSha256Bytes, hkdfSha256, pbkdf2Sha256, randomBytes,
  bytesToBase64, base64ToBytes, timingSafeEqual, utf8Encode, utf8Decode, sha256Hex,
} from "../stdlib/crypto.mjs";
import { serr, assertInteger, normalizeClock } from "./errors.mjs";
export const ENVELOPE_MAGIC = "PAWENC1";
const HEADER_BYTES = 4 + 16 + 12;
export function deriveFileKeys(masterKey, salt, context = "templeos-paw-file") {
  const keyBytes = typeof masterKey === "string" ? utf8Encode(masterKey) : Uint8Array.from(masterKey);
  if (keyBytes.length < 16) throw serr("EINVAL", "master key must be at least 16 bytes");
  const encryptionKey = hkdfSha256(keyBytes, salt, utf8Encode(`${context}:enc`), 32);
  const macKey = hkdfSha256(keyBytes, salt, utf8Encode(`${context}:mac`), 32);
  return { encryptionKey, macKey };
}
export function deriveKeyFromPassword(password, salt, iterations = 30_000) {
  assertInteger(iterations, "pbkdf2 iterations", { min: 1, max: 2_000_000 });
  return pbkdf2Sha256(String(password), salt, iterations, 32);
}
function packEnvelope({ salt, nonce, ciphertext, tag, meta }) {
  const metaBytes = utf8Encode(JSON.stringify(meta ?? {}));
  const header = new Uint8Array(HEADER_BYTES);
  const view = new DataView(header.buffer);
  view.setUint32(0, metaBytes.length);
  header.set(salt, 4);
  header.set(nonce, 20);
  const out = new Uint8Array(header.length + metaBytes.length + ciphertext.length + tag.length);
  out.set(header, 0);
  out.set(metaBytes, header.length);
  out.set(ciphertext, header.length + metaBytes.length);
  out.set(tag, header.length + metaBytes.length + ciphertext.length);
  return out;
}
function unpackEnvelope(bytes) {
  const data = Uint8Array.from(bytes);
  if (data.length < HEADER_BYTES + 32) throw serr("EINVAL", "encrypted envelope is too short");
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const metaLength = view.getUint32(0);
  if (metaLength > 65536) throw serr("EINVAL", "encrypted envelope metadata is implausibly large");
  if (data.length < HEADER_BYTES + metaLength + 32) throw serr("EINVAL", "encrypted envelope is truncated");
  const salt = data.slice(4, 20);
  const nonce = data.slice(20, 32);
  const metaBytes = data.slice(HEADER_BYTES, HEADER_BYTES + metaLength);
  let meta;
  try {
    meta = JSON.parse(utf8Decode(metaBytes));
  } catch {
    throw serr("EINVAL", "encrypted envelope metadata is corrupt");
  }
  const ciphertext = data.slice(HEADER_BYTES + metaLength, data.length - 32);
  const tag = data.slice(data.length - 32);
  const authenticated = data.slice(0, data.length - 32);
  return { salt, nonce, meta, ciphertext, tag, authenticated };
}
export class FileCipher {
  constructor(options = {}) {
    this.random = options.randomBytes ?? randomBytes;
    this.now = normalizeClock(options.now);
    this.audit = options.audit ?? null;
    this.iterations = options.iterations ?? 30_000;
  }
  _audit(event, options = {}) {
    if (this.audit) this.audit.record("crypto", event, options);
  }
  encryptBytes(plaintext, masterKey, options = {}) {
    const data = typeof plaintext === "string" ? utf8Encode(plaintext) : Uint8Array.from(plaintext);
    const salt = options.salt ?? this.random(16);
    const nonce = options.nonce ?? this.random(12);
    if (salt.length !== 16) throw serr("EINVAL", "envelope salt must be 16 bytes");
    if (nonce.length !== 12) throw serr("EINVAL", "ChaCha20 nonce must be 12 bytes");
    const { encryptionKey, macKey } = deriveFileKeys(masterKey, salt, options.context);
    const ciphertext = chacha20(encryptionKey, nonce, 1, data);
    const meta = {
      magic: ENVELOPE_MAGIC,
      alg: "chacha20+hmac-sha256",
      owner: options.owner ?? null,
      name: options.name ?? null,
      createdAt: this.now(),
      plaintextBytes: data.length,
      plaintextSha256: sha256Hex(data),
      ...(options.meta ?? {}),
    };
    const unsigned = packEnvelope({ salt, nonce, ciphertext, tag: new Uint8Array(32), meta });
    const authenticated = unsigned.slice(0, unsigned.length - 32);
    const tag = hmacSha256Bytes(macKey, authenticated);
    const envelope = packEnvelope({ salt, nonce, ciphertext, tag, meta });
    this._audit("crypto.encrypt", {
      actor: options.owner ?? null,
      target: options.name ?? null,
      outcome: "success",
      detail: { bytes: data.length },
    });
    return envelope;
  }
  decryptBytes(envelope, masterKey, options = {}) {
    const { salt, nonce, meta, ciphertext, tag, authenticated } = unpackEnvelope(envelope);
    if (meta.magic !== ENVELOPE_MAGIC) throw serr("EINVAL", "not a TempleOS-paw encrypted envelope");
    const { encryptionKey, macKey } = deriveFileKeys(masterKey, salt, options.context);
    const expectedTag = hmacSha256Bytes(macKey, authenticated);
    if (!timingSafeEqual(expectedTag, tag)) {
      this._audit("crypto.decrypt", {
        actor: options.actor ?? meta.owner ?? null,
        target: meta.name ?? null,
        outcome: "failure",
        severity: "warning",
        detail: { reason: "mac-mismatch" },
      });
      throw serr("EINTEGRITY", "encrypted file failed authentication (wrong key or tampered data)");
    }
    const plaintext = chacha20(encryptionKey, nonce, 1, ciphertext);
    if (meta.plaintextSha256 && sha256Hex(plaintext) !== meta.plaintextSha256) {
      throw serr("EINTEGRITY", "decrypted file hash does not match envelope metadata");
    }
    if (meta.plaintextBytes !== undefined && plaintext.length !== meta.plaintextBytes) {
      throw serr("EINTEGRITY", "decrypted file length does not match envelope metadata");
    }
    this._audit("crypto.decrypt", {
      actor: options.actor ?? meta.owner ?? null,
      target: meta.name ?? null,
      outcome: "success",
      detail: { bytes: plaintext.length },
    });
    return { plaintext, meta };
  }
  encryptText(text, masterKey, options = {}) {
    return this.encryptBytes(utf8Encode(String(text)), masterKey, options);
  }
  decryptText(envelope, masterKey, options = {}) {
    const { plaintext, meta } = this.decryptBytes(envelope, masterKey, options);
    return { text: utf8Decode(plaintext), meta };
  }
  encryptWithPassword(plaintext, password, options = {}) {
    const salt = options.salt ?? this.random(16);
    const iterations = options.iterations ?? this.iterations;
    const key = deriveKeyFromPassword(password, salt, iterations);
    return this.encryptBytes(plaintext, key, {
      ...options,
      salt,
      meta: { ...(options.meta ?? {}), kdf: "pbkdf2-sha256", iterations },
    });
  }
  decryptWithPassword(envelope, password, options = {}) {
    const { salt, meta } = unpackEnvelope(envelope);
    const iterations = meta.iterations ?? this.iterations;
    const key = deriveKeyFromPassword(password, salt, iterations);
    return this.decryptBytes(envelope, key, options);
  }
  toBase64(envelope) {
    return bytesToBase64(envelope);
  }
  fromBase64(text) {
    const cleaned = String(text).replace(/\s+/g, "");
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(cleaned)) throw serr("EINVAL", "envelope is not valid base64");
    return base64ToBytes(cleaned);
  }
  inspect(envelope) {
    const { salt, nonce, meta, ciphertext } = unpackEnvelope(envelope);
    return {
      meta,
      saltHex: [...salt].map((b) => b.toString(16).padStart(2, "0")).join(""),
      nonceHex: [...nonce].map((b) => b.toString(16).padStart(2, "0")).join(""),
      ciphertextBytes: ciphertext.length,
      envelopeBytes: envelope.length,
    };
  }
  rekey(envelope, oldKey, newKey, options = {}) {
    const { plaintext, meta } = this.decryptBytes(envelope, oldKey, options);
    return this.encryptBytes(plaintext, newKey, {
      ...options,
      owner: meta.owner,
      name: meta.name,
      meta: { rekeyedAt: this.now() },
    });
  }
}
export class UserVault {
  constructor(options = {}) {
    if (!options.vfs) throw serr("EINVAL", "UserVault needs a kernel VFS");
    this.vfs = options.vfs;
    this.acl = options.acl ?? null;
    this.cipher = options.cipher ?? new FileCipher(options);
    this.audit = options.audit ?? null;
    this.keys = new Map();
  }
  unlock(username, password, options = {}) {
    const salt = options.salt ?? utf8Encode(`paw-vault:${username}`).slice(0, 16);
    const paddedSalt = new Uint8Array(16);
    paddedSalt.set(salt.slice(0, 16));
    const key = deriveKeyFromPassword(password, paddedSalt, options.iterations ?? this.cipher.iterations);
    this.keys.set(username, key);
    if (this.audit) this.audit.record("crypto", "vault.unlock", { actor: username, outcome: "success" });
    return { username, unlocked: true };
  }
  lock(username) {
    const key = this.keys.get(username);
    if (key) key.fill(0);
    const existed = this.keys.delete(username);
    if (this.audit && existed) this.audit.record("crypto", "vault.lock", { actor: username, outcome: "success" });
    return { username, locked: existed };
  }
  isUnlocked(username) {
    return this.keys.has(username);
  }
  _key(username) {
    const key = this.keys.get(username);
    if (!key) throw serr("EPERM", `vault for ${username} is locked`);
    return key;
  }
  encryptToFile(username, path, plaintext, options = {}) {
    const key = this._key(username);
    const envelope = this.cipher.encryptBytes(plaintext, key, { owner: username, name: path, ...options });
    if (this.acl && this.vfs.exists(path)) this.acl.require(username, path, "write");
    const result = this.vfs.writeFile(path, envelope, {
      mode: options.mode ?? 0o600,
      ownerUid: options.ownerUid,
      groupGid: options.groupGid,
    });
    return { path, envelopeBytes: envelope.length, inode: result.inode };
  }
  decryptFromFile(username, path) {
    const key = this._key(username);
    if (this.acl) this.acl.require(username, path, "read");
    const envelope = this.vfs.readFile(path);
    return this.cipher.decryptBytes(envelope, key, { actor: username });
  }
  decryptTextFromFile(username, path) {
    const { plaintext, meta } = this.decryptFromFile(username, path);
    return { text: utf8Decode(plaintext), meta };
  }
  rotatePassword(username, oldPassword, newPassword, paths, options = {}) {
    const wasUnlocked = this.isUnlocked(username);
    this.unlock(username, oldPassword, options);
    const oldKey = Uint8Array.from(this._key(username));
    const newSalt = new Uint8Array(16);
    newSalt.set(utf8Encode(`paw-vault:${username}`).slice(0, 16));
    const newKey = deriveKeyFromPassword(newPassword, newSalt, options.iterations ?? this.cipher.iterations);
    let rotated = 0;
    for (const path of paths) {
      const envelope = this.vfs.readFile(path);
      const next = this.cipher.rekey(envelope, oldKey, newKey, { actor: username });
      this.vfs.writeFile(path, next, { mode: 0o600 });
      rotated++;
    }
    oldKey.fill(0);
    this.keys.set(username, newKey);
    if (!wasUnlocked && options.keepLocked) this.lock(username);
    if (this.audit) {
      this.audit.record("crypto", "vault.rotate", {
        actor: username,
        outcome: "success",
        severity: "notice",
        detail: { files: rotated },
      });
    }
    return { username, rotated };
  }
  verifyFile(username, path) {
    try {
      const { meta } = this.decryptFromFile(username, path);
      return { ok: true, path, meta };
    } catch (error) {
      return { ok: false, path, reason: error.message, code: error.code ?? "EINVAL" };
    }
  }
}
export function encryptBytes(plaintext, masterKey, options = {}) {
  return new FileCipher(options).encryptBytes(plaintext, masterKey, options);
}
export function decryptBytes(envelope, masterKey, options = {}) {
  return new FileCipher(options).decryptBytes(envelope, masterKey, options);
}
