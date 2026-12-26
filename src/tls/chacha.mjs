import {
  assertBytes,
  assertLength,
  assertRange,
  cloneBytes,
  concatBytes,
  constantTimeEqual,
  encodeU32LE,
  fail,
} from "./bytes.mjs";

function rotl32(value, shift) {
  return ((value << shift) | (value >>> (32 - shift))) >>> 0;
}
function add32(a, b) {
  return (a + b) >>> 0;
}
function load32LE(bytes, offset) {
  return (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0;
}
function store32LE(out, offset, value) {
  out[offset] = value & 255;
  out[offset + 1] = (value >>> 8) & 255;
  out[offset + 2] = (value >>> 16) & 255;
  out[offset + 3] = (value >>> 24) & 255;
}
const CHACHA_CONSTANTS = [0x61707865, 0x3320646e, 0x79622d32, 0x6b206574];
function quarterRound(state, a, b, c, d) {
  state[a] = add32(state[a], state[b]);
  state[d] = rotl32(state[d] ^ state[a], 16);
  state[c] = add32(state[c], state[d]);
  state[b] = rotl32(state[b] ^ state[c], 12);
  state[a] = add32(state[a], state[b]);
  state[d] = rotl32(state[d] ^ state[a], 8);
  state[c] = add32(state[c], state[d]);
  state[b] = rotl32(state[b] ^ state[c], 7);
}
function chachaRounds(state, rounds) {
  assertRange(rounds, 2, 20, "rounds");
  if (rounds % 2 !== 0) {
    fail("chacha rounds must be even");
  }
  for (let round = 0; round < rounds; round += 2) {
    quarterRound(state, 0, 4, 8, 12);
    quarterRound(state, 1, 5, 9, 13);
    quarterRound(state, 2, 6, 10, 14);
    quarterRound(state, 3, 7, 11, 15);
    quarterRound(state, 0, 5, 10, 15);
    quarterRound(state, 1, 6, 11, 12);
    quarterRound(state, 2, 7, 8, 13);
    quarterRound(state, 3, 4, 9, 14);
  }
}
export function chacha20Block(key, nonce, counter = 0, rounds = 20) {
  assertLength(key, 32, "key");
  assertRange(counter, 0, 4294967295, "counter");
  const state = new Array(16);
  state[0] = CHACHA_CONSTANTS[0];
  state[1] = CHACHA_CONSTANTS[1];
  state[2] = CHACHA_CONSTANTS[2];
  state[3] = CHACHA_CONSTANTS[3];
  for (let i = 0; i < 8; i++) {
    state[4 + i] = load32LE(key, i * 4);
  }
  if (nonce.length === 12) {
    state[12] = counter >>> 0;
    state[13] = load32LE(nonce, 0);
    state[14] = load32LE(nonce, 4);
    state[15] = load32LE(nonce, 8);
  } else if (nonce.length === 8) {
    state[12] = counter & 0xffffffff;
    state[13] = Math.floor(counter / 4294967296) >>> 0;
    state[14] = load32LE(nonce, 0);
    state[15] = load32LE(nonce, 4);
  } else {
    fail("chacha nonce must be 8 or 12 bytes");
  }
  const working = state.slice();
  chachaRounds(working, rounds);
  const out = new Uint8Array(64);
  for (let i = 0; i < 16; i++) {
    store32LE(out, i * 4, add32(working[i], state[i]));
  }
  return out;
}
export function hchacha20(key, nonce16, rounds = 20) {
  assertLength(key, 32, "key");
  assertLength(nonce16, 16, "nonce");
  const state = new Array(16);
  state[0] = CHACHA_CONSTANTS[0];
  state[1] = CHACHA_CONSTANTS[1];
  state[2] = CHACHA_CONSTANTS[2];
  state[3] = CHACHA_CONSTANTS[3];
  for (let i = 0; i < 8; i++) {
    state[4 + i] = load32LE(key, i * 4);
  }
  state[12] = load32LE(nonce16, 0);
  state[13] = load32LE(nonce16, 4);
  state[14] = load32LE(nonce16, 8);
  state[15] = load32LE(nonce16, 12);
  chachaRounds(state, rounds);
  const out = new Uint8Array(32);
  const indices = [0, 1, 2, 3, 12, 13, 14, 15];
  for (let i = 0; i < indices.length; i++) {
    store32LE(out, i * 4, state[indices[i]]);
  }
  return out;
}
export function chacha20Xor(key, nonce, data, initialCounter = 0, rounds = 20) {
  assertBytes(data, "data");
  assertRange(initialCounter, 0, 4294967295, "initialCounter");
  const out = new Uint8Array(data.length);
  let counter = initialCounter;
  let offset = 0;
  while (offset < data.length) {
    if (counter > 4294967295) {
      fail("chacha counter overflow");
    }
    const block = chacha20Block(key, nonce, counter, rounds);
    const take = Math.min(64, data.length - offset);
    for (let i = 0; i < take; i++) {
      out[offset + i] = data[offset + i] ^ block[i];
    }
    offset += take;
    counter++;
  }
  return out;
}
export function chacha20Keystream(key, nonce, length, initialCounter = 0) {
  assertRange(length, 0, 1048576 * 64, "length");
  return chacha20Xor(key, nonce, new Uint8Array(length), initialCounter);
}
export class ChaCha20Stream {
  constructor(key, nonce, initialCounter = 0) {
    assertLength(key, 32, "key");
    if (nonce.length !== 8 && nonce.length !== 12) {
      fail("chacha nonce must be 8 or 12 bytes");
    }
    this.key = cloneBytes(key);
    this.nonce = cloneBytes(nonce);
    this.counter = initialCounter;
    this.block = new Uint8Array(0);
    this.blockOffset = 0;
    this.totalProcessed = 0;
  }
  nextKeystreamByte() {
    if (this.blockOffset >= this.block.length) {
      this.block = chacha20Block(this.key, this.nonce, this.counter);
      this.counter++;
      this.blockOffset = 0;
    }
    const byte = this.block[this.blockOffset];
    this.blockOffset++;
    return byte;
  }
  process(data) {
    assertBytes(data, "data");
    const out = new Uint8Array(data.length);
    for (let i = 0; i < data.length; i++) {
      out[i] = data[i] ^ this.nextKeystreamByte();
    }
    this.totalProcessed += data.length;
    return out;
  }
  seek(counter) {
    assertRange(counter, 0, 4294967295, "counter");
    this.counter = counter;
    this.block = new Uint8Array(0);
    this.blockOffset = 0;
  }
}
const POLY1305_P = (1n << 130n) - 5n;
function clampPoly1305R(rBytes) {
  const clamped = cloneBytes(rBytes);
  clamped[3] &= 15;
  clamped[7] &= 15;
  clamped[11] &= 15;
  clamped[15] &= 15;
  clamped[4] &= 252;
  clamped[8] &= 252;
  clamped[12] &= 252;
  return clamped;
}
function leBytesToBigInt(bytes) {
  let out = 0n;
  for (let i = bytes.length - 1; i >= 0; i--) {
    out = (out << 8n) | BigInt(bytes[i]);
  }
  return out;
}
function bigIntToLeBytes(value, length) {
  const out = new Uint8Array(length);
  let rest = value;
  for (let i = 0; i < length; i++) {
    out[i] = Number(rest & 255n);
    rest >>= 8n;
  }
  return out;
}
export class Poly1305 {
  constructor(key) {
    assertLength(key, 32, "key");
    this.r = leBytesToBigInt(clampPoly1305R(key.subarray(0, 16)));
    this.s = leBytesToBigInt(key.subarray(16, 32));
    this.accumulator = 0n;
    this.buffer = new Uint8Array(0);
    this.finalized = false;
  }
  update(data) {
    if (this.finalized) {
      fail("poly1305 context already finalized");
    }
    assertBytes(data, "data");
    const joined = concatBytes([this.buffer, data]);
    let offset = 0;
    while (joined.length - offset >= 16) {
      this.processBlock(joined.subarray(offset, offset + 16), true);
      offset += 16;
    }
    this.buffer = joined.slice(offset);
    return this;
  }
  processBlock(block, fullBlock) {
    const appended = concatBytes([block, Uint8Array.of(1)]);
    const n = leBytesToBigInt(appended);
    this.accumulator = ((this.accumulator + n) * this.r) % POLY1305_P;
    if (!fullBlock && block.length === 0) {
      fail("empty poly1305 block");
    }
  }
  digest() {
    const copyR = this.r;
    const copyS = this.s;
    let accumulator = this.accumulator;
    if (this.buffer.length > 0) {
      const appended = concatBytes([this.buffer, Uint8Array.of(1)]);
      const n = leBytesToBigInt(appended);
      accumulator = ((accumulator + n) * copyR) % POLY1305_P;
    }
    const tag = (accumulator + copyS) & ((1n << 128n) - 1n);
    return bigIntToLeBytes(tag, 16);
  }
  verify(expected) {
    assertLength(expected, 16, "tag");
    return constantTimeEqual(this.digest(), expected);
  }
}
export function poly1305Mac(key, data) {
  const ctx = new Poly1305(key);
  ctx.update(data);
  return ctx.digest();
}
function pad16Length(length) {
  const remainder = length % 16;
  if (remainder === 0) {
    return 0;
  }
  return 16 - remainder;
}
function aeadMacData(aad, ciphertext) {
  const parts = [];
  parts.push(aad);
  parts.push(new Uint8Array(pad16Length(aad.length)));
  parts.push(ciphertext);
  parts.push(new Uint8Array(pad16Length(ciphertext.length)));
  const aadLengthLow = encodeU32LE(aad.length);
  const aadLengthHigh = encodeU32LE(0);
  const ctLengthLow = encodeU32LE(ciphertext.length);
  const ctLengthHigh = encodeU32LE(0);
  parts.push(aadLengthLow);
  parts.push(aadLengthHigh);
  parts.push(ctLengthLow);
  parts.push(ctLengthHigh);
  return concatBytes(parts);
}
export function chacha20Poly1305Seal(key, nonce, plaintext, aad = new Uint8Array(0)) {
  assertLength(key, 32, "key");
  assertLength(nonce, 12, "nonce");
  assertBytes(plaintext, "plaintext");
  assertBytes(aad, "aad");
  const polyKeyBlock = chacha20Block(key, nonce, 0);
  const polyKey = polyKeyBlock.subarray(0, 32);
  const ciphertext = chacha20Xor(key, nonce, plaintext, 1);
  const tag = poly1305Mac(polyKey, aeadMacData(aad, ciphertext));
  return { ciphertext, tag, combined: concatBytes([ciphertext, tag]) };
}
export function chacha20Poly1305Open(key, nonce, ciphertext, tag, aad = new Uint8Array(0)) {
  assertLength(key, 32, "key");
  assertLength(nonce, 12, "nonce");
  assertBytes(ciphertext, "ciphertext");
  assertLength(tag, 16, "tag");
  assertBytes(aad, "aad");
  const polyKeyBlock = chacha20Block(key, nonce, 0);
  const polyKey = polyKeyBlock.subarray(0, 32);
  const expectedTag = poly1305Mac(polyKey, aeadMacData(aad, ciphertext));
  if (!constantTimeEqual(expectedTag, tag)) {
    fail("chacha20-poly1305 authentication failed", 20);
  }
  return chacha20Xor(key, nonce, ciphertext, 1);
}
export function chacha20Poly1305OpenCombined(key, nonce, combined, aad = new Uint8Array(0)) {
  assertBytes(combined, "combined");
  if (combined.length < 16) {
    fail("combined aead input shorter than tag", 20);
  }
  const ciphertext = combined.subarray(0, combined.length - 16);
  const tag = combined.subarray(combined.length - 16);
  return chacha20Poly1305Open(key, nonce, ciphertext, tag, aad);
}
export function xchacha20Poly1305Seal(key, nonce24, plaintext, aad = new Uint8Array(0)) {
  assertLength(key, 32, "key");
  assertLength(nonce24, 24, "nonce");
  const subkey = hchacha20(key, nonce24.subarray(0, 16));
  const nonce12 = concatBytes([new Uint8Array(4), nonce24.subarray(16, 24)]);
  return chacha20Poly1305Seal(subkey, nonce12, plaintext, aad);
}
export function xchacha20Poly1305Open(key, nonce24, ciphertext, tag, aad = new Uint8Array(0)) {
  assertLength(key, 32, "key");
  assertLength(nonce24, 24, "nonce");
  const subkey = hchacha20(key, nonce24.subarray(0, 16));
  const nonce12 = concatBytes([new Uint8Array(4), nonce24.subarray(16, 24)]);
  return chacha20Poly1305Open(subkey, nonce12, ciphertext, tag, aad);
}
export function deriveRecordNonce(iv, sequenceNumber) {
  assertLength(iv, 12, "iv");
  if (typeof sequenceNumber !== "bigint" && !Number.isSafeInteger(sequenceNumber)) {
    fail("sequence number must be an integer or bigint");
  }
  const seq = BigInt(sequenceNumber);
  if (seq < 0n || seq > 0xffffffffffffffffn) {
    fail("sequence number out of range");
  }
  const nonce = cloneBytes(iv);
  let rest = seq;
  for (let i = 11; i >= 4; i--) {
    nonce[i] ^= Number(rest & 255n);
    rest >>= 8n;
  }
  return nonce;
}
export class AeadContext {
  constructor(key, iv) {
    assertLength(key, 32, "key");
    assertLength(iv, 12, "iv");
    this.key = cloneBytes(key);
    this.iv = cloneBytes(iv);
    this.sequence = 0n;
  }
  get sequenceNumber() {
    return this.sequence;
  }
  seal(plaintext, aad) {
    const nonce = deriveRecordNonce(this.iv, this.sequence);
    const result = chacha20Poly1305Seal(this.key, nonce, plaintext, aad);
    this.sequence += 1n;
    return result;
  }
  open(ciphertext, tag, aad) {
    const nonce = deriveRecordNonce(this.iv, this.sequence);
    const plaintext = chacha20Poly1305Open(this.key, nonce, ciphertext, tag, aad);
    this.sequence += 1n;
    return plaintext;
  }
  openCombined(combined, aad) {
    assertBytes(combined, "combined");
    if (combined.length < 16) {
      fail("combined aead input shorter than tag", 20);
    }
    const ciphertext = combined.subarray(0, combined.length - 16);
    const tag = combined.subarray(combined.length - 16);
    return this.open(ciphertext, tag, aad);
  }
  rekey(newKey, newIv) {
    assertLength(newKey, 32, "newKey");
    assertLength(newIv, 12, "newIv");
    this.key = cloneBytes(newKey);
    this.iv = cloneBytes(newIv);
    this.sequence = 0n;
  }
  clone() {
    const copy = new AeadContext(this.key, this.iv);
    copy.sequence = this.sequence;
    return copy;
  }
}
