import {
  assertBytes,
  assertLength,
  assertRange,
  bytesEqual,
  cloneBytes,
  concatBytes,
  fail,
  utf8Encode,
} from "./bytes.mjs";

function firstPrimes(count) {
  const primes = [];
  let candidate = 2;
  while (primes.length < count) {
    let prime = true;
    for (const p of primes) {
      if (p * p > candidate) {
        break;
      }
      if (candidate % p === 0) {
        prime = false;
        break;
      }
    }
    if (prime) {
      primes.push(candidate);
    }
    candidate++;
  }
  return primes;
}
function integerRoot(value, degree) {
  if (value < 0n) {
    fail("integer root of negative value");
  }
  if (value < 2n) {
    return value;
  }
  const bits = value.toString(2).length;
  let x = 1n << BigInt(Math.ceil(bits / degree) + 1);
  const d = BigInt(degree);
  while (true) {
    const power = x ** (d - 1n);
    const y = ((d - 1n) * x + value / power) / d;
    if (y >= x) {
      break;
    }
    x = y;
  }
  while (x ** d > value) {
    x -= 1n;
  }
  while ((x + 1n) ** d <= value) {
    x += 1n;
  }
  return x;
}
function fractionalRootConstant(prime, degree, bits) {
  const scaled = BigInt(prime) << BigInt(bits * degree);
  const root = integerRoot(scaled, degree);
  const mask = (1n << BigInt(bits)) - 1n;
  return root & mask;
}
let cachedSha256K = null;
let cachedSha256H = null;
let cachedSha512K = null;
let cachedSha512H = null;
function sha256Constants() {
  if (cachedSha256K !== null) {
    return { k: cachedSha256K, h: cachedSha256H };
  }
  const primes = firstPrimes(64);
  cachedSha256K = primes.map((p) => Number(fractionalRootConstant(p, 3, 32)));
  cachedSha256H = primes.slice(0, 8).map((p) => Number(fractionalRootConstant(p, 2, 32)));
  return { k: cachedSha256K, h: cachedSha256H };
}
function sha512Constants() {
  if (cachedSha512K !== null) {
    return { k: cachedSha512K, h: cachedSha512H };
  }
  const primes = firstPrimes(80);
  cachedSha512K = primes.map((p) => fractionalRootConstant(p, 3, 64));
  cachedSha512H = primes.slice(0, 8).map((p) => fractionalRootConstant(p, 2, 64));
  return { k: cachedSha512K, h: cachedSha512H };
}
function rotr32(x, n) {
  return ((x >>> n) | (x << (32 - n))) >>> 0;
}
function shr32(x, n) {
  return x >>> n;
}
function add32(...values) {
  let sum = 0;
  for (const value of values) {
    sum = (sum + (value >>> 0)) >>> 0;
  }
  return sum >>> 0;
}
const MASK64 = (1n << 64n) - 1n;
function rotr64(x, n) {
  const shift = BigInt(n);
  return ((x >> shift) | (x << (64n - shift))) & MASK64;
}
function add64(...values) {
  let sum = 0n;
  for (const value of values) {
    sum = (sum + value) & MASK64;
  }
  return sum;
}
export class Sha256 {
  constructor() {
    const { h } = sha256Constants();
    this.state = h.slice();
    this.buffer = new Uint8Array(0);
    this.totalLength = 0;
    this.finalized = false;
  }
  clone() {
    const copy = new Sha256();
    copy.state = this.state.slice();
    copy.buffer = cloneBytes(this.buffer);
    copy.totalLength = this.totalLength;
    copy.finalized = this.finalized;
    return copy;
  }
  update(data) {
    if (this.finalized) {
      fail("sha256 context already finalized");
    }
    const bytes = typeof data === "string" ? utf8Encode(data) : assertBytes(data, "data");
    this.totalLength += bytes.length;
    const joined = concatBytes([this.buffer, bytes]);
    let offset = 0;
    while (joined.length - offset >= 64) {
      this.compress(joined.subarray(offset, offset + 64));
      offset += 64;
    }
    this.buffer = joined.slice(offset);
    return this;
  }
  compress(block) {
    const { k } = sha256Constants();
    const w = new Array(64);
    for (let i = 0; i < 16; i++) {
      const j = i * 4;
      w[i] = ((block[j] << 24) | (block[j + 1] << 16) | (block[j + 2] << 8) | block[j + 3]) >>> 0;
    }
    for (let i = 16; i < 64; i++) {
      const s0 = (rotr32(w[i - 15], 7) ^ rotr32(w[i - 15], 18) ^ shr32(w[i - 15], 3)) >>> 0;
      const s1 = (rotr32(w[i - 2], 17) ^ rotr32(w[i - 2], 19) ^ shr32(w[i - 2], 10)) >>> 0;
      w[i] = add32(w[i - 16], s0, w[i - 7], s1);
    }
    let a = this.state[0];
    let b = this.state[1];
    let c = this.state[2];
    let d = this.state[3];
    let e = this.state[4];
    let f = this.state[5];
    let g = this.state[6];
    let h = this.state[7];
    for (let i = 0; i < 64; i++) {
      const bigS1 = (rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25)) >>> 0;
      const ch = ((e & f) ^ (~e & g)) >>> 0;
      const temp1 = add32(h, bigS1, ch, k[i], w[i]);
      const bigS0 = (rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22)) >>> 0;
      const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
      const temp2 = add32(bigS0, maj);
      h = g;
      g = f;
      f = e;
      e = add32(d, temp1);
      d = c;
      c = b;
      b = a;
      a = add32(temp1, temp2);
    }
    this.state[0] = add32(this.state[0], a);
    this.state[1] = add32(this.state[1], b);
    this.state[2] = add32(this.state[2], c);
    this.state[3] = add32(this.state[3], d);
    this.state[4] = add32(this.state[4], e);
    this.state[5] = add32(this.state[5], f);
    this.state[6] = add32(this.state[6], g);
    this.state[7] = add32(this.state[7], h);
  }
  digest() {
    const copy = this.clone();
    copy.finalized = true;
    const bitLength = BigInt(copy.totalLength) * 8n;
    const paddingZeros = (64 - ((copy.totalLength + 9) % 64)) % 64;
    const tail = new Uint8Array(1 + paddingZeros + 8);
    tail[0] = 0x80;
    let rest = bitLength;
    for (let i = tail.length - 1; i >= tail.length - 8; i--) {
      tail[i] = Number(rest & 255n);
      rest >>= 8n;
    }
    const joined = concatBytes([copy.buffer, tail]);
    for (let offset = 0; offset < joined.length; offset += 64) {
      copy.compress(joined.subarray(offset, offset + 64));
    }
    const out = new Uint8Array(32);
    for (let i = 0; i < 8; i++) {
      out[i * 4] = (copy.state[i] >>> 24) & 255;
      out[i * 4 + 1] = (copy.state[i] >>> 16) & 255;
      out[i * 4 + 2] = (copy.state[i] >>> 8) & 255;
      out[i * 4 + 3] = copy.state[i] & 255;
    }
    return out;
  }
}
export function sha256(data) {
  const ctx = new Sha256();
  ctx.update(data);
  return ctx.digest();
}
export class Sha512 {
  constructor() {
    const { h } = sha512Constants();
    this.state = h.slice();
    this.buffer = new Uint8Array(0);
    this.totalLength = 0;
    this.finalized = false;
  }
  clone() {
    const copy = new Sha512();
    copy.state = this.state.slice();
    copy.buffer = cloneBytes(this.buffer);
    copy.totalLength = this.totalLength;
    copy.finalized = this.finalized;
    return copy;
  }
  update(data) {
    if (this.finalized) {
      fail("sha512 context already finalized");
    }
    const bytes = typeof data === "string" ? utf8Encode(data) : assertBytes(data, "data");
    this.totalLength += bytes.length;
    const joined = concatBytes([this.buffer, bytes]);
    let offset = 0;
    while (joined.length - offset >= 128) {
      this.compress(joined.subarray(offset, offset + 128));
      offset += 128;
    }
    this.buffer = joined.slice(offset);
    return this;
  }
  compress(block) {
    const { k } = sha512Constants();
    const w = new Array(80);
    for (let i = 0; i < 16; i++) {
      let word = 0n;
      for (let j = 0; j < 8; j++) {
        word = (word << 8n) | BigInt(block[i * 8 + j]);
      }
      w[i] = word;
    }
    for (let i = 16; i < 80; i++) {
      const s0 = rotr64(w[i - 15], 1) ^ rotr64(w[i - 15], 8) ^ (w[i - 15] >> 7n);
      const s1 = rotr64(w[i - 2], 19) ^ rotr64(w[i - 2], 61) ^ (w[i - 2] >> 6n);
      w[i] = add64(w[i - 16], s0, w[i - 7], s1);
    }
    let a = this.state[0];
    let b = this.state[1];
    let c = this.state[2];
    let d = this.state[3];
    let e = this.state[4];
    let f = this.state[5];
    let g = this.state[6];
    let h = this.state[7];
    for (let i = 0; i < 80; i++) {
      const bigS1 = rotr64(e, 14) ^ rotr64(e, 18) ^ rotr64(e, 41);
      const ch = (e & f) ^ (~e & g);
      const temp1 = add64(h, bigS1, ch & MASK64, k[i], w[i]);
      const bigS0 = rotr64(a, 28) ^ rotr64(a, 34) ^ rotr64(a, 39);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = add64(bigS0, maj & MASK64);
      h = g;
      g = f;
      f = e;
      e = add64(d, temp1);
      d = c;
      c = b;
      b = a;
      a = add64(temp1, temp2);
    }
    this.state[0] = add64(this.state[0], a);
    this.state[1] = add64(this.state[1], b);
    this.state[2] = add64(this.state[2], c);
    this.state[3] = add64(this.state[3], d);
    this.state[4] = add64(this.state[4], e);
    this.state[5] = add64(this.state[5], f);
    this.state[6] = add64(this.state[6], g);
    this.state[7] = add64(this.state[7], h);
  }
  digest() {
    const copy = this.clone();
    copy.finalized = true;
    const bitLength = BigInt(copy.totalLength) * 8n;
    const paddingZeros = (128 - ((copy.totalLength + 17) % 128)) % 128;
    const tail = new Uint8Array(1 + paddingZeros + 16);
    tail[0] = 0x80;
    let rest = bitLength;
    for (let i = tail.length - 1; i >= tail.length - 8; i--) {
      tail[i] = Number(rest & 255n);
      rest >>= 8n;
    }
    const joined = concatBytes([copy.buffer, tail]);
    for (let offset = 0; offset < joined.length; offset += 128) {
      copy.compress(joined.subarray(offset, offset + 128));
    }
    const out = new Uint8Array(64);
    for (let i = 0; i < 8; i++) {
      let word = copy.state[i];
      for (let j = 7; j >= 0; j--) {
        out[i * 8 + j] = Number(word & 255n);
        word >>= 8n;
      }
    }
    return out;
  }
}
export function sha512(data) {
  const ctx = new Sha512();
  ctx.update(data);
  return ctx.digest();
}
export function hashByName(name, data) {
  if (name === "sha256" || name === "SHA-256") {
    return sha256(data);
  }
  if (name === "sha512" || name === "SHA-512") {
    return sha512(data);
  }
  fail(`unsupported hash ${name}`);
}
export function hashLength(name) {
  if (name === "sha256" || name === "SHA-256") {
    return 32;
  }
  if (name === "sha512" || name === "SHA-512") {
    return 64;
  }
  fail(`unsupported hash ${name}`);
}
export function hashBlockSize(name) {
  if (name === "sha256" || name === "SHA-256") {
    return 64;
  }
  if (name === "sha512" || name === "SHA-512") {
    return 128;
  }
  fail(`unsupported hash ${name}`);
}
function hmacGeneric(hashFn, blockSize, key, data) {
  assertBytes(key, "key");
  const bytes = typeof data === "string" ? utf8Encode(data) : assertBytes(data, "data");
  let effectiveKey = key;
  if (effectiveKey.length > blockSize) {
    effectiveKey = hashFn(effectiveKey);
  }
  const innerPad = new Uint8Array(blockSize);
  const outerPad = new Uint8Array(blockSize);
  for (let i = 0; i < blockSize; i++) {
    const keyByte = i < effectiveKey.length ? effectiveKey[i] : 0;
    innerPad[i] = keyByte ^ 0x36;
    outerPad[i] = keyByte ^ 0x5c;
  }
  const innerHash = hashFn(concatBytes([innerPad, bytes]));
  return hashFn(concatBytes([outerPad, innerHash]));
}
export function hmacSha256(key, data) {
  return hmacGeneric(sha256, 64, key, data);
}
export function hmacSha512(key, data) {
  return hmacGeneric(sha512, 128, key, data);
}
export function hmac(name, key, data) {
  if (name === "sha256" || name === "SHA-256") {
    return hmacSha256(key, data);
  }
  if (name === "sha512" || name === "SHA-512") {
    return hmacSha512(key, data);
  }
  fail(`unsupported hmac hash ${name}`);
}
export class HmacSha256 {
  constructor(key) {
    assertBytes(key, "key");
    this.key = cloneBytes(key);
    this.parts = [];
  }
  update(data) {
    const bytes = typeof data === "string" ? utf8Encode(data) : assertBytes(data, "data");
    this.parts.push(cloneBytes(bytes));
    return this;
  }
  digest() {
    return hmacSha256(this.key, concatBytes(this.parts));
  }
  verify(expected) {
    assertBytes(expected, "expected");
    const actual = this.digest();
    if (actual.length !== expected.length) {
      return false;
    }
    let diff = 0;
    for (let i = 0; i < actual.length; i++) {
      diff |= actual[i] ^ expected[i];
    }
    return diff === 0;
  }
}
export function hkdfExtract(salt, ikm, hashName = "sha256") {
  assertBytes(ikm, "ikm");
  const length = hashLength(hashName);
  const effectiveSalt = salt === null || salt === undefined || salt.length === 0 ? new Uint8Array(length) : assertBytes(salt, "salt");
  return hmac(hashName, effectiveSalt, ikm);
}
export function hkdfExpand(prk, info, length, hashName = "sha256") {
  assertBytes(prk, "prk");
  const infoBytes = typeof info === "string" ? utf8Encode(info) : assertBytes(info, "info");
  assertRange(length, 0, 255 * hashLength(hashName), "length");
  if (prk.length < hashLength(hashName)) {
    fail("hkdf prk is shorter than hash output");
  }
  const blocks = [];
  let previous = new Uint8Array(0);
  let produced = 0;
  let counter = 1;
  while (produced < length) {
    previous = hmac(hashName, prk, concatBytes([previous, infoBytes, Uint8Array.of(counter)]));
    blocks.push(previous);
    produced += previous.length;
    counter++;
  }
  return concatBytes(blocks).slice(0, length);
}
export function hkdf(ikm, salt, info, length, hashName = "sha256") {
  const prk = hkdfExtract(salt, ikm, hashName);
  return hkdfExpand(prk, info, length, hashName);
}
export function pbkdf2(password, salt, iterations, length, hashName = "sha256") {
  const passwordBytes = typeof password === "string" ? utf8Encode(password) : assertBytes(password, "password");
  assertBytes(salt, "salt");
  assertRange(iterations, 1, 10000000, "iterations");
  assertRange(length, 1, 1048576, "length");
  const hashLen = hashLength(hashName);
  const blockCount = Math.ceil(length / hashLen);
  const blocks = [];
  for (let blockIndex = 1; blockIndex <= blockCount; blockIndex++) {
    const indexBytes = Uint8Array.of((blockIndex >>> 24) & 255, (blockIndex >>> 16) & 255, (blockIndex >>> 8) & 255, blockIndex & 255);
    let u = hmac(hashName, passwordBytes, concatBytes([salt, indexBytes]));
    const t = cloneBytes(u);
    for (let i = 1; i < iterations; i++) {
      u = hmac(hashName, passwordBytes, u);
      for (let j = 0; j < t.length; j++) {
        t[j] ^= u[j];
      }
    }
    blocks.push(t);
  }
  return concatBytes(blocks).slice(0, length);
}
export class TranscriptHash {
  constructor(hashName = "sha256") {
    this.hashName = hashName;
    this.messages = [];
    this.totalLength = 0;
  }
  update(message) {
    assertBytes(message, "message");
    this.messages.push(cloneBytes(message));
    this.totalLength += message.length;
    return this;
  }
  digest() {
    return hashByName(this.hashName, concatBytes(this.messages));
  }
  digestOf(extra) {
    assertBytes(extra, "extra");
    return hashByName(this.hashName, concatBytes([...this.messages, extra]));
  }
  clone() {
    const copy = new TranscriptHash(this.hashName);
    copy.messages = this.messages.map((m) => cloneBytes(m));
    copy.totalLength = this.totalLength;
    return copy;
  }
  get messageCount() {
    return this.messages.length;
  }
  equals(other) {
    if (!(other instanceof TranscriptHash)) {
      return false;
    }
    return bytesEqual(this.digest(), other.digest());
  }
}
export function emptyHash(hashName = "sha256") {
  return hashByName(hashName, new Uint8Array(0));
}
export function verifyHmacSha256(key, data, expected) {
  assertLength(expected, 32, "expected");
  const actual = hmacSha256(key, data);
  let diff = 0;
  for (let i = 0; i < 32; i++) {
    diff |= actual[i] ^ expected[i];
  }
  return diff === 0;
}
