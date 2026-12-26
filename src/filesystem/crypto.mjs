import {
  assertFs, bytesEqual, concatBytes, fail, randomBytes, readMagic,
  readU32, toBytes, utf8Encode, writeMagic, writeU32,
} from "./util.mjs";

const SHA_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5,
  0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc,
  0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7,
  0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3,
  0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5,
  0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);
function rotr(x, n) {
  return ((x >>> n) | (x << (32 - n))) >>> 0;
}
function sha256Compress(state, block, offset) {
  const w = new Uint32Array(64);
  for (let i = 0; i < 16; i++) {
    const o = offset + i * 4;
    w[i] = ((block[o] << 24) | (block[o + 1] << 16) |
      (block[o + 2] << 8) | block[o + 3]) >>> 0;
  }
  for (let i = 16; i < 64; i++) {
    const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
    const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
    w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
  }
  let [a, b, c, d, e, f, g, h] = state;
  for (let i = 0; i < 64; i++) {
    const bigS1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
    const choose = (e & f) ^ (~e & g);
    const temp1 = (h + bigS1 + choose + SHA_K[i] + w[i]) >>> 0;
    const bigS0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
    const majority = (a & b) ^ (a & c) ^ (b & c);
    const temp2 = (bigS0 + majority) >>> 0;
    h = g;
    g = f;
    f = e;
    e = (d + temp1) >>> 0;
    d = c;
    c = b;
    b = a;
    a = (temp1 + temp2) >>> 0;
  }
  state[0] = (state[0] + a) >>> 0;
  state[1] = (state[1] + b) >>> 0;
  state[2] = (state[2] + c) >>> 0;
  state[3] = (state[3] + d) >>> 0;
  state[4] = (state[4] + e) >>> 0;
  state[5] = (state[5] + f) >>> 0;
  state[6] = (state[6] + g) >>> 0;
  state[7] = (state[7] + h) >>> 0;
}
export class Sha256 {
  constructor() {
    this.state = new Uint32Array([
      0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
      0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
    ]);
    this.buffer = new Uint8Array(64);
    this.bufferLength = 0;
    this.totalLength = 0;
    this.finished = false;
  }
  update(data) {
    assertFs(!this.finished, "EINVAL", "sha256 already finished");
    const bytes = toBytes(data);
    this.totalLength += bytes.length;
    let offset = 0;
    if (this.bufferLength > 0) {
      const take = Math.min(64 - this.bufferLength, bytes.length);
      this.buffer.set(bytes.subarray(0, take), this.bufferLength);
      this.bufferLength += take;
      offset += take;
      if (this.bufferLength === 64) {
        sha256Compress(this.state, this.buffer, 0);
        this.bufferLength = 0;
      }
    }
    while (offset + 64 <= bytes.length) {
      sha256Compress(this.state, bytes, offset);
      offset += 64;
    }
    if (offset < bytes.length) {
      this.buffer.set(bytes.subarray(offset), 0);
      this.bufferLength = bytes.length - offset;
    }
    return this;
  }
  digest() {
    assertFs(!this.finished, "EINVAL", "sha256 already finished");
    this.finished = true;
    const bitLengthLow = (this.totalLength << 3) >>> 0;
    const bitLengthHigh = Math.floor(this.totalLength / 0x20000000) >>> 0;
    const padLength = this.bufferLength < 56
      ? 56 - this.bufferLength
      : 120 - this.bufferLength;
    const tail = new Uint8Array(padLength + 8);
    tail[0] = 0x80;
    const view = new DataView(tail.buffer);
    view.setUint32(padLength, bitLengthHigh, false);
    view.setUint32(padLength + 4, bitLengthLow, false);
    const pending = concatBytes([
      this.buffer.subarray(0, this.bufferLength),
      tail,
    ]);
    for (let offset = 0; offset < pending.length; offset += 64) {
      sha256Compress(this.state, pending, offset);
    }
    const out = new Uint8Array(32);
    const outView = new DataView(out.buffer);
    for (let i = 0; i < 8; i++) {
      outView.setUint32(i * 4, this.state[i], false);
    }
    return out;
  }
  clone() {
    const copy = new Sha256();
    copy.state.set(this.state);
    copy.buffer.set(this.buffer);
    copy.bufferLength = this.bufferLength;
    copy.totalLength = this.totalLength;
    copy.finished = this.finished;
    return copy;
  }
}
export function sha256(data) {
  return new Sha256().update(toBytes(data)).digest();
}
export function hmacSha256(keyData, messageData) {
  let key = toBytes(keyData);
  const message = toBytes(messageData);
  if (key.length > 64) key = sha256(key);
  const padded = new Uint8Array(64);
  padded.set(key);
  const innerPad = new Uint8Array(64);
  const outerPad = new Uint8Array(64);
  for (let i = 0; i < 64; i++) {
    innerPad[i] = padded[i] ^ 0x36;
    outerPad[i] = padded[i] ^ 0x5c;
  }
  const inner = new Sha256().update(innerPad).update(message).digest();
  return new Sha256().update(outerPad).update(inner).digest();
}
export function pbkdf2Sha256(password, salt, iterations, keyLength) {
  assertFs(iterations >= 1, "EINVAL", "pbkdf2 iterations must be positive");
  assertFs(keyLength >= 1 && keyLength <= 1024, "EINVAL", "bad key length");
  const passwordBytes = typeof password === "string"
    ? utf8Encode(password)
    : toBytes(password);
  const saltBytes = toBytes(salt);
  const blocks = Math.ceil(keyLength / 32);
  const out = new Uint8Array(blocks * 32);
  for (let block = 1; block <= blocks; block++) {
    const indexBytes = new Uint8Array(4);
    new DataView(indexBytes.buffer).setUint32(0, block, false);
    let u = hmacSha256(passwordBytes, concatBytes([saltBytes, indexBytes]));
    const t = new Uint8Array(u);
    for (let round = 1; round < iterations; round++) {
      u = hmacSha256(passwordBytes, u);
      for (let i = 0; i < 32; i++) t[i] ^= u[i];
    }
    out.set(t, (block - 1) * 32);
  }
  return out.subarray(0, keyLength);
}
export function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}
function rotl32(x, n) {
  return ((x << n) | (x >>> (32 - n))) >>> 0;
}
function quarterRound(state, a, b, c, d) {
  state[a] = (state[a] + state[b]) >>> 0;
  state[d] = rotl32(state[d] ^ state[a], 16);
  state[c] = (state[c] + state[d]) >>> 0;
  state[b] = rotl32(state[b] ^ state[c], 12);
  state[a] = (state[a] + state[b]) >>> 0;
  state[d] = rotl32(state[d] ^ state[a], 8);
  state[c] = (state[c] + state[d]) >>> 0;
  state[b] = rotl32(state[b] ^ state[c], 7);
}
export function chacha20Block(key, nonce, counter) {
  assertFs(key.length === 32, "EINVAL", "chacha20 key must be 32 bytes");
  assertFs(nonce.length === 12, "EINVAL", "chacha20 nonce must be 12 bytes");
  const constants = utf8Encode("expand 32-byte k");
  const state = new Uint32Array(16);
  const load = (bytes, offset) =>
    (bytes[offset] | (bytes[offset + 1] << 8) |
      (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0;
  for (let i = 0; i < 4; i++) state[i] = load(constants, i * 4);
  for (let i = 0; i < 8; i++) state[4 + i] = load(key, i * 4);
  state[12] = counter >>> 0;
  for (let i = 0; i < 3; i++) state[13 + i] = load(nonce, i * 4);
  const working = new Uint32Array(state);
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
    out[i * 4] = value & 0xff;
    out[i * 4 + 1] = (value >>> 8) & 0xff;
    out[i * 4 + 2] = (value >>> 16) & 0xff;
    out[i * 4 + 3] = (value >>> 24) & 0xff;
  }
  return out;
}
export function chacha20Xor(key, nonce, data, initialCounter = 1) {
  const bytes = toBytes(data);
  const out = new Uint8Array(bytes.length);
  let counter = initialCounter >>> 0;
  for (let offset = 0; offset < bytes.length; offset += 64) {
    const stream = chacha20Block(key, nonce, counter);
    counter = (counter + 1) >>> 0;
    const take = Math.min(64, bytes.length - offset);
    for (let i = 0; i < take; i++) {
      out[offset + i] = bytes[offset + i] ^ stream[i];
    }
  }
  return out;
}
export const ENCRYPTION_MAGIC = "PAWE";
export const ENCRYPTION_HEADER_SIZE = 76;
export const DEFAULT_PBKDF2_ITERATIONS = 4096;
function deriveFileKeys(password, salt, iterations) {
  const material = pbkdf2Sha256(password, salt, iterations, 64);
  return {
    encryptionKey: material.subarray(0, 32),
    macKey: material.subarray(32, 64),
  };
}
export function encryptWithPassword(plainData, password, options = {}) {
  const plain = toBytes(plainData);
  assertFs(typeof password === "string" && password.length > 0,
    "EINVAL", "password must be a non-empty string");
  const iterations = options.iterations || DEFAULT_PBKDF2_ITERATIONS;
  const salt = options.salt ? toBytes(options.salt) : randomBytes(16, options.rng);
  const nonce = options.nonce ? toBytes(options.nonce) : randomBytes(12, options.rng);
  assertFs(salt.length === 16, "EINVAL", "salt must be 16 bytes");
  assertFs(nonce.length === 12, "EINVAL", "nonce must be 12 bytes");
  const keys = deriveFileKeys(password, salt, iterations);
  const cipher = chacha20Xor(keys.encryptionKey, nonce, plain, 1);
  const header = new Uint8Array(ENCRYPTION_HEADER_SIZE);
  writeMagic(header, 0, ENCRYPTION_MAGIC);
  header[4] = 1;
  header[5] = 0;
  writeU32(header, 8, iterations);
  header.set(salt, 12);
  header.set(nonce, 28);
  writeU32(header, 40, plain.length);
  const macInput = concatBytes([header.subarray(0, 44), cipher]);
  const mac = hmacSha256(keys.macKey, macInput);
  header.set(mac, 44);
  return concatBytes([header, cipher]);
}
export function parseEncryptionHeader(bytes) {
  const data = toBytes(bytes);
  if (data.length < ENCRYPTION_HEADER_SIZE) return null;
  if (readMagic(data, 0) !== ENCRYPTION_MAGIC) return null;
  return {
    version: data[4],
    iterations: readU32(data, 8),
    salt: data.slice(12, 28),
    nonce: data.slice(28, 40),
    plainLength: readU32(data, 40),
    mac: data.slice(44, 76),
    cipherLength: data.length - ENCRYPTION_HEADER_SIZE,
  };
}
export function decryptWithPassword(storedData, password) {
  const stored = toBytes(storedData);
  const header = parseEncryptionHeader(stored);
  if (!header) fail("EINVAL", "not an encrypted PawFS payload");
  if (header.version !== 1) fail("EINVAL", `unsupported encryption version ${header.version}`);
  if (header.cipherLength !== header.plainLength) {
    fail("EBADMSG", "encrypted payload length does not match header");
  }
  if (header.iterations < 1 || header.iterations > 1000000) {
    fail("EBADMSG", "unreasonable pbkdf2 iteration count in header");
  }
  const keys = deriveFileKeys(password, header.salt, header.iterations);
  const cipher = stored.subarray(ENCRYPTION_HEADER_SIZE);
  const macInput = concatBytes([stored.subarray(0, 44), cipher]);
  const expectedMac = hmacSha256(keys.macKey, macInput);
  if (!timingSafeEqual(expectedMac, header.mac)) {
    fail("EACCES", "wrong password or corrupted encrypted file");
  }
  return chacha20Xor(keys.encryptionKey, header.nonce, cipher, 1);
}
export function verifyPassword(storedData, password) {
  try {
    decryptWithPassword(storedData, password);
    return true;
  } catch (error) {
    if (error && error.code === "EACCES") return false;
    throw error;
  }
}
export function hashPasswordVerifier(password, salt) {
  return pbkdf2Sha256(password, salt, DEFAULT_PBKDF2_ITERATIONS, 32);
}
export function checksumMatches(bytes, expected) {
  return bytesEqual(sha256(bytes), expected);
}
