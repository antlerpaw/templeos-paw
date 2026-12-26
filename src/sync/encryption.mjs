import { base64Decode, base64Encode, randomBytes, toBytes } from "./bytes.mjs";
import {
  assertBytes,
  bytesEqual,
  bytesToHex,
  concatBytes,
  hexToBytes,
  hmacSha256,
  pbkdf2Sha256,
  rotl,
  sha256,
  utf8Decode,
  utf8Encode,
} from "./sha256.mjs";
const CHACHA_CONSTANTS = [0x61707865, 0x3320646e, 0x79622d32, 0x6b206574];
export function quarterRound(state, a, b, c, d) {
  state[a] = (state[a] + state[b]) >>> 0;
  state[d] = rotl(state[d] ^ state[a], 16);
  state[c] = (state[c] + state[d]) >>> 0;
  state[b] = rotl(state[b] ^ state[c], 12);
  state[a] = (state[a] + state[b]) >>> 0;
  state[d] = rotl(state[d] ^ state[a], 8);
  state[c] = (state[c] + state[d]) >>> 0;
  state[b] = rotl(state[b] ^ state[c], 7);
  return state;
}
export function loadU32LE(bytes, offset) {
  return (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0;
}
export function storeU32LE(value, out, offset) {
  out[offset] = value & 0xff;
  out[offset + 1] = (value >>> 8) & 0xff;
  out[offset + 2] = (value >>> 16) & 0xff;
  out[offset + 3] = (value >>> 24) & 0xff;
  return out;
}
export function chacha20Block(key, nonce, counter) {
  assertBytes(key, "key");
  assertBytes(nonce, "nonce");
  if (key.length !== 32) {
    throw new RangeError("chacha20 key must be 32 bytes");
  }
  if (nonce.length !== 12) {
    throw new RangeError("chacha20 nonce must be 12 bytes");
  }
  if (!Number.isInteger(counter) || counter < 0 || counter > 0xffffffff) {
    throw new RangeError("chacha20 counter out of range");
  }
  const state = new Uint32Array(16);
  state[0] = CHACHA_CONSTANTS[0];
  state[1] = CHACHA_CONSTANTS[1];
  state[2] = CHACHA_CONSTANTS[2];
  state[3] = CHACHA_CONSTANTS[3];
  for (let i = 0; i < 8; i++) {
    state[4 + i] = loadU32LE(key, i * 4);
  }
  state[12] = counter >>> 0;
  for (let i = 0; i < 3; i++) {
    state[13 + i] = loadU32LE(nonce, i * 4);
  }
  const working = Uint32Array.from(state);
  for (let round = 0; round < 10; round++) {
    quarterRound(working, 0, 4, 8, 12);
    quarterRound(working, 1, 5, 9, 13);
    quarterRound(working, 2, 6, 10, 14);
    quarterRound(working, 3, 7, 11, 15);
    quarterRound(working, 0, 5, 10, 15);
    quarterRound(working, 1, 6, 11, 12);
    quarterRound(working, 2, 7, 8, 13);
    quarterRound(working, 3, 4, 9, 14);
  }
  const out = new Uint8Array(64);
  for (let i = 0; i < 16; i++) {
    const value = (working[i] + state[i]) >>> 0;
    storeU32LE(value, out, i * 4);
  }
  return out;
}
export function chacha20Xor(key, nonce, data, initialCounter = 0) {
  const bytes = toBytes(data);
  const out = new Uint8Array(bytes.length);
  let counter = initialCounter;
  let offset = 0;
  while (offset < bytes.length) {
    const block = chacha20Block(key, nonce, counter);
    counter = (counter + 1) >>> 0;
    const take = Math.min(64, bytes.length - offset);
    for (let i = 0; i < take; i++) {
      out[offset + i] = bytes[offset + i] ^ block[i];
    }
    offset += take;
  }
  return out;
}
export function deriveKey(password, salt, iterations = 4096) {
  const saltBytes = typeof salt === "string" ? utf8Encode(salt) : assertBytes(salt, "salt");
  return pbkdf2Sha256(password, saltBytes, iterations, 32);
}
export function deriveSubkeys(masterKey, context) {
  assertBytes(masterKey, "masterKey");
  if (masterKey.length !== 32) {
    throw new RangeError("master key must be 32 bytes");
  }
  const contextBytes = utf8Encode(String(context));
  const encryptionKey = hmacSha256(masterKey, concatBytes([utf8Encode("enc:"), contextBytes]));
  const macKey = hmacSha256(masterKey, concatBytes([utf8Encode("mac:"), contextBytes]));
  const nonceKey = hmacSha256(masterKey, concatBytes([utf8Encode("nonce:"), contextBytes]));
  return { encryptionKey, macKey, nonceKey };
}
export function keyIdFor(masterKey) {
  assertBytes(masterKey, "masterKey");
  return bytesToHex(sha256(masterKey).subarray(0, 8));
}
export function sealBytes(masterKey, plaintext, options = {}) {
  assertBytes(masterKey, "masterKey");
  const data = toBytes(plaintext);
  const context = options.context || "templeos-paw-sync";
  const associated = options.associatedData ? toBytes(options.associatedData) : new Uint8Array(0);
  const nonce = options.nonce ? Uint8Array.from(options.nonce) : randomBytes(12, options.rng || null);
  if (nonce.length !== 12) {
    throw new RangeError("nonce must be 12 bytes");
  }
  const keys = deriveSubkeys(masterKey, context);
  const ciphertext = chacha20Xor(keys.encryptionKey, nonce, data, 1);
  const macInput = concatBytes([
    utf8Encode("sealed-v1"),
    nonce,
    associated,
    ciphertext,
  ]);
  const tag = hmacSha256(keys.macKey, macInput);
  return {
    type: "sealed-box",
    version: 1,
    algorithm: "chacha20-hmac-sha256",
    context,
    keyId: keyIdFor(masterKey),
    nonce: base64Encode(nonce, true),
    associatedData: base64Encode(associated, true),
    ciphertext: base64Encode(ciphertext, true),
    tag: bytesToHex(tag),
    size: data.length,
  };
}
export function openBytes(masterKey, sealed) {
  assertBytes(masterKey, "masterKey");
  if (!sealed || sealed.type !== "sealed-box") {
    throw new TypeError("invalid sealed box");
  }
  if (sealed.keyId && sealed.keyId !== keyIdFor(masterKey)) {
    throw new Error("sealed box key id mismatch");
  }
  const nonce = base64Decode(sealed.nonce);
  const associated = sealed.associatedData ? base64Decode(sealed.associatedData) : new Uint8Array(0);
  const ciphertext = base64Decode(sealed.ciphertext);
  const keys = deriveSubkeys(masterKey, sealed.context || "templeos-paw-sync");
  const macInput = concatBytes([
    utf8Encode("sealed-v1"),
    nonce,
    associated,
    ciphertext,
  ]);
  const expected = hmacSha256(keys.macKey, macInput);
  const actual = hexToBytes(sealed.tag);
  if (!bytesEqual(expected, actual)) {
    throw new Error("sealed box authentication failed");
  }
  const plaintext = chacha20Xor(keys.encryptionKey, nonce, ciphertext, 1);
  if (sealed.size !== undefined && plaintext.length !== sealed.size) {
    throw new Error("sealed box size mismatch");
  }
  return plaintext;
}
export function sealText(masterKey, text, options = {}) {
  return sealBytes(masterKey, utf8Encode(text), options);
}
export function openText(masterKey, sealed) {
  return utf8Decode(openBytes(masterKey, sealed));
}
export function sealJson(masterKey, value, options = {}) {
  return sealBytes(masterKey, utf8Encode(JSON.stringify(value)), options);
}
export function openJson(masterKey, sealed) {
  return JSON.parse(openText(masterKey, sealed));
}
export class KeyRing {
  constructor() {
    this.keys = new Map();
    this.activeKeyId = null;
  }
  addKey(masterKey, makeActive = true) {
    assertBytes(masterKey, "masterKey");
    if (masterKey.length !== 32) {
      throw new RangeError("master key must be 32 bytes");
    }
    const id = keyIdFor(masterKey);
    this.keys.set(id, Uint8Array.from(masterKey));
    if (makeActive || !this.activeKeyId) {
      this.activeKeyId = id;
    }
    return id;
  }
  addPassword(password, salt, iterations = 4096) {
    const key = deriveKey(password, salt, iterations);
    return this.addKey(key, true);
  }
  activeKey() {
    if (!this.activeKeyId) {
      throw new Error("key ring has no active key");
    }
    return Uint8Array.from(this.keys.get(this.activeKeyId));
  }
  keyById(id) {
    const key = this.keys.get(id);
    return key ? Uint8Array.from(key) : undefined;
  }
  has(id) {
    return this.keys.has(id);
  }
  rotate(newMasterKey) {
    const oldId = this.activeKeyId;
    const newId = this.addKey(newMasterKey, true);
    return { oldKeyId: oldId, newKeyId: newId };
  }
  seal(plaintext, options = {}) {
    return sealBytes(this.activeKey(), plaintext, options);
  }
  open(sealed) {
    const key = this.keyById(sealed.keyId);
    if (!key) {
      throw new Error(`unknown key id ${sealed.keyId}`);
    }
    return openBytes(key, sealed);
  }
  reencrypt(sealed, options = {}) {
    const plaintext = this.open(sealed);
    return this.seal(plaintext, { ...options, context: sealed.context });
  }
  keyIds() {
    return [...this.keys.keys()];
  }
  removeKey(id) {
    if (id === this.activeKeyId) {
      throw new Error("cannot remove active key");
    }
    return this.keys.delete(id);
  }
}
export function encryptChunk(masterKey, chunkId, data, options = {}) {
  const sealed = sealBytes(masterKey, data, {
    ...options,
    context: `chunk:${chunkId}`,
    associatedData: utf8Encode(chunkId),
  });
  return { chunkId, sealed };
}
export function decryptChunk(masterKey, record) {
  const data = openBytes(masterKey, record.sealed);
  return data;
}
export function convergentNonce(data, context) {
  const digest = hmacSha256(utf8Encode(String(context)), toBytes(data));
  return digest.subarray(0, 12);
}
export function sealConvergent(masterKey, data, context = "convergent") {
  const bytes = toBytes(data);
  const nonce = convergentNonce(bytes, context);
  return sealBytes(masterKey, bytes, { context, nonce });
}
export function verifySealed(masterKey, sealed) {
  try {
    openBytes(masterKey, sealed);
    return true;
  } catch {
    return false;
  }
}
export function generateMasterKey(rng = null) {
  return randomBytes(32, rng);
}
export function fingerprintKey(masterKey) {
  assertBytes(masterKey, "masterKey");
  const digest = sha256(masterKey);
  const groups = [];
  for (let i = 0; i < 16; i += 2) {
    groups.push(bytesToHex(digest.subarray(i, i + 2)));
  }
  return groups.join(":");
}
