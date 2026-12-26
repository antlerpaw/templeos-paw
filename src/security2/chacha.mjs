import { assertBytes, cloneBytes, concatBytes, constantTimeEqual, readU32LE, rotateLeft32, toBytes, u64LEBytes, wipeBytes, writeU32LE, xorBytes } from "./bytes.mjs";
function quarterRound(state, a, b, c, d) {
  state[a] = (state[a] + state[b]) >>> 0;
  state[d] = rotateLeft32(state[d] ^ state[a], 16);
  state[c] = (state[c] + state[d]) >>> 0;
  state[b] = rotateLeft32(state[b] ^ state[c], 12);
  state[a] = (state[a] + state[b]) >>> 0;
  state[d] = rotateLeft32(state[d] ^ state[a], 8);
  state[c] = (state[c] + state[d]) >>> 0;
  state[b] = rotateLeft32(state[b] ^ state[c], 7);
}
const CONSTANTS = [
  0x61707865,
  0x3320646e,
  0x79622d32,
  0x6b206574,
];
export function chacha20Block(key, nonce, counter) {
  assertBytes(key, "key");
  assertBytes(nonce, "nonce");
  if (key.length !== 32) {
    throw new Error("chacha20 key must be 32 bytes");
  }
  if (nonce.length !== 12) {
    throw new Error("chacha20 nonce must be 12 bytes");
  }
  const state = new Array(16);
  for (let i = 0; i < 4; i++) {
    state[i] = CONSTANTS[i];
  }
  for (let i = 0; i < 8; i++) {
    state[4 + i] = readU32LE(key, i * 4);
  }
  state[12] = counter >>> 0;
  for (let i = 0; i < 3; i++) {
    state[13 + i] = readU32LE(nonce, i * 4);
  }
  const working = state.slice();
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
    writeU32LE(out, i * 4, (working[i] + state[i]) >>> 0);
  }
  return out;
}
export function chacha20Xor(key, nonce, data, initialCounter) {
  assertBytes(data, "data");
  let counter = initialCounter === undefined ? 0 : initialCounter;
  const out = new Uint8Array(data.length);
  let offset = 0;
  while (offset < data.length) {
    const keystream = chacha20Block(key, nonce, counter);
    const take = Math.min(64, data.length - offset);
    for (let i = 0; i < take; i++) {
      out[offset + i] = data[offset + i] ^ keystream[i];
    }
    wipeBytes(keystream);
    offset += take;
    counter = (counter + 1) >>> 0;
  }
  return out;
}
export function hchacha20(key, nonce16) {
  assertBytes(key, "key");
  assertBytes(nonce16, "nonce");
  if (key.length !== 32) {
    throw new Error("hchacha20 key must be 32 bytes");
  }
  if (nonce16.length !== 16) {
    throw new Error("hchacha20 nonce must be 16 bytes");
  }
  const state = new Array(16);
  for (let i = 0; i < 4; i++) {
    state[i] = CONSTANTS[i];
  }
  for (let i = 0; i < 8; i++) {
    state[4 + i] = readU32LE(key, i * 4);
  }
  for (let i = 0; i < 4; i++) {
    state[12 + i] = readU32LE(nonce16, i * 4);
  }
  for (let round = 0; round < 10; round++) {
    quarterRound(state, 0, 4, 8, 12);
    quarterRound(state, 1, 5, 9, 13);
    quarterRound(state, 2, 6, 10, 14);
    quarterRound(state, 3, 7, 11, 15);
    quarterRound(state, 0, 5, 10, 15);
    quarterRound(state, 1, 6, 11, 12);
    quarterRound(state, 2, 7, 8, 13);
    quarterRound(state, 3, 4, 9, 14);
  }
  const out = new Uint8Array(32);
  writeU32LE(out, 0, state[0]);
  writeU32LE(out, 4, state[1]);
  writeU32LE(out, 8, state[2]);
  writeU32LE(out, 12, state[3]);
  writeU32LE(out, 16, state[12]);
  writeU32LE(out, 20, state[13]);
  writeU32LE(out, 24, state[14]);
  writeU32LE(out, 28, state[15]);
  return out;
}
export function xchacha20Xor(key, nonce24, data, initialCounter) {
  assertBytes(nonce24, "nonce");
  if (nonce24.length !== 24) {
    throw new Error("xchacha20 nonce must be 24 bytes");
  }
  const subkey = hchacha20(key, nonce24.slice(0, 16));
  const nonce = new Uint8Array(12);
  nonce.set(nonce24.slice(16, 24), 4);
  const out = chacha20Xor(subkey, nonce, data, initialCounter);
  wipeBytes(subkey);
  return out;
}
function bytesToBigIntLE(bytes) {
  let value = 0n;
  for (let i = bytes.length - 1; i >= 0; i--) {
    value = (value << 8n) | BigInt(bytes[i]);
  }
  return value;
}
function bigIntToBytesLE(value, length) {
  const out = new Uint8Array(length);
  let v = value;
  for (let i = 0; i < length; i++) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return out;
}
export class Poly1305 {
  constructor(key) {
    assertBytes(key, "key");
    if (key.length !== 32) {
      throw new Error("poly1305 key must be 32 bytes");
    }
    const rBytes = cloneBytes(key.slice(0, 16));
    rBytes[3] &= 15;
    rBytes[7] &= 15;
    rBytes[11] &= 15;
    rBytes[15] &= 15;
    rBytes[4] &= 252;
    rBytes[8] &= 252;
    rBytes[12] &= 252;
    this.r = bytesToBigIntLE(rBytes);
    this.s = bytesToBigIntLE(key.slice(16, 32));
    this.accumulator = 0n;
    this.prime = (1n << 130n) - 5n;
    this.buffer = new Uint8Array(0);
    this.finished = false;
  }
  update(data) {
    if (this.finished) {
      throw new Error("poly1305 already finalized");
    }
    const incoming = concatBytes(this.buffer, toBytes(data));
    let offset = 0;
    while (offset + 16 <= incoming.length) {
      this.processBlock(incoming.slice(offset, offset + 16), true);
      offset += 16;
    }
    this.buffer = incoming.slice(offset);
    return this;
  }
  processBlock(block, fullBlock) {
    let n = bytesToBigIntLE(block);
    if (fullBlock) {
      n += 1n << 128n;
    } else {
      n += 1n << BigInt(block.length * 8);
    }
    this.accumulator = ((this.accumulator + n) * this.r) % this.prime;
  }
  digest() {
    if (this.finished) {
      throw new Error("poly1305 already finalized");
    }
    this.finished = true;
    if (this.buffer.length > 0) {
      this.processBlock(this.buffer, false);
      this.buffer = new Uint8Array(0);
    }
    const tag = (this.accumulator + this.s) & ((1n << 128n) - 1n);
    return bigIntToBytesLE(tag, 16);
  }
}
export function poly1305Mac(key, message) {
  const mac = new Poly1305(key);
  mac.update(message);
  return mac.digest();
}
function pad16(length) {
  const remainder = length % 16;
  if (remainder === 0) {
    return new Uint8Array(0);
  }
  return new Uint8Array(16 - remainder);
}
export function aeadPoly1305Input(additionalData, ciphertext) {
  const aad = additionalData ? toBytes(additionalData) : new Uint8Array(0);
  return concatBytes(aad, pad16(aad.length), ciphertext, pad16(ciphertext.length), u64LEBytes(aad.length), u64LEBytes(ciphertext.length));
}
export function chacha20Poly1305Encrypt(key, nonce, plaintext, additionalData) {
  const plainBytes = toBytes(plaintext);
  const oneTimeKeyBlock = chacha20Block(key, nonce, 0);
  const polyKey = oneTimeKeyBlock.slice(0, 32);
  const ciphertext = chacha20Xor(key, nonce, plainBytes, 1);
  const macInput = aeadPoly1305Input(additionalData, ciphertext);
  const tag = poly1305Mac(polyKey, macInput);
  wipeBytes(oneTimeKeyBlock);
  wipeBytes(polyKey);
  return { ciphertext, tag };
}
export function chacha20Poly1305Decrypt(key, nonce, ciphertext, tag, additionalData) {
  assertBytes(ciphertext, "ciphertext");
  assertBytes(tag, "tag");
  if (tag.length !== 16) {
    throw new Error("aead tag must be 16 bytes");
  }
  const oneTimeKeyBlock = chacha20Block(key, nonce, 0);
  const polyKey = oneTimeKeyBlock.slice(0, 32);
  const macInput = aeadPoly1305Input(additionalData, ciphertext);
  const expected = poly1305Mac(polyKey, macInput);
  wipeBytes(oneTimeKeyBlock);
  wipeBytes(polyKey);
  if (!constantTimeEqual(expected, tag)) {
    throw new Error("aead authentication failed");
  }
  return chacha20Xor(key, nonce, ciphertext, 1);
}
export function xchacha20Poly1305Encrypt(key, nonce24, plaintext, additionalData) {
  assertBytes(nonce24, "nonce");
  if (nonce24.length !== 24) {
    throw new Error("xchacha nonce must be 24 bytes");
  }
  const subkey = hchacha20(key, nonce24.slice(0, 16));
  const nonce = new Uint8Array(12);
  nonce.set(nonce24.slice(16, 24), 4);
  const result = chacha20Poly1305Encrypt(subkey, nonce, plaintext, additionalData);
  wipeBytes(subkey);
  return result;
}
export function xchacha20Poly1305Decrypt(key, nonce24, ciphertext, tag, additionalData) {
  assertBytes(nonce24, "nonce");
  if (nonce24.length !== 24) {
    throw new Error("xchacha nonce must be 24 bytes");
  }
  const subkey = hchacha20(key, nonce24.slice(0, 16));
  const nonce = new Uint8Array(12);
  nonce.set(nonce24.slice(16, 24), 4);
  const result = chacha20Poly1305Decrypt(subkey, nonce, ciphertext, tag, additionalData);
  wipeBytes(subkey);
  return result;
}
export function sealWithKey(key, nonce, plaintext, additionalData) {
  const sealed = xchacha20Poly1305Encrypt(key, nonce, plaintext, additionalData);
  return concatBytes(nonce, sealed.tag, sealed.ciphertext);
}
export function openWithKey(key, sealed, additionalData) {
  assertBytes(sealed, "sealed");
  if (sealed.length < 24 + 16) {
    throw new Error("sealed blob too short");
  }
  const nonce = sealed.slice(0, 24);
  const tag = sealed.slice(24, 40);
  const ciphertext = sealed.slice(40);
  return xchacha20Poly1305Decrypt(key, nonce, ciphertext, tag, additionalData);
}
export function verifyAeadTag(key, nonce, ciphertext, tag, additionalData) {
  try {
    chacha20Poly1305Decrypt(key, nonce, ciphertext, tag, additionalData);
    return true;
  } catch (error) {
    return false;
  }
}
export { xorBytes };
