const encoder = new TextEncoder();
const decoder = new TextDecoder();
export function utf8Encode(str) { return encoder.encode(String(str)); }
export function utf8Decode(bytes) { return decoder.decode(toBytes(bytes)); }
export function toBytes(input) {
  if (input instanceof Uint8Array) return input;
  if (Array.isArray(input)) return Uint8Array.from(input);
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  return utf8Encode(input);
}
export function bytesToHex(bytes) {
  return [...toBytes(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
export function hexToBytes(hex) {
  const s = String(hex).trim().toLowerCase().replace(/^0x/, '');
  if (s.length % 2 || /[^0-9a-f]/.test(s)) throw new SyntaxError('invalid hex string');
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16);
  return out;
}
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
export function bytesToBase64(bytes, { urlSafe = false, padding = true } = {}) {
  const data = toBytes(bytes);
  let out = '';
  for (let i = 0; i < data.length; i += 3) {
    const a = data[i];
    const b = data[i + 1];
    const c = data[i + 2];
    out += B64[a >> 2];
    out += B64[((a & 3) << 4) | (b === undefined ? 0 : b >> 4)];
    out += b === undefined ? '=' : B64[((b & 15) << 2) | (c === undefined ? 0 : c >> 6)];
    out += c === undefined ? '=' : B64[c & 63];
  }
  if (urlSafe) out = out.replace(/\+/g, '-').replace(/\//g, '_');
  if (!padding) out = out.replace(/=+$/, '');
  return out;
}
export function base64ToBytes(text) {
  let s = String(text).trim().replace(/-/g, '+').replace(/_/g, '/').replace(/\s/g, '');
  if (/[^A-Za-z0-9+/=]/.test(s)) throw new SyntaxError('invalid base64 string');
  while (s.length % 4) s += '=';
  const lookup = new Map([...B64].map((ch, i) => [ch, i]));
  const out = [];
  for (let i = 0; i < s.length; i += 4) {
    const vals = [...s.slice(i, i + 4)].map((ch) => (ch === '=' ? 0 : lookup.get(ch)));
    const pads = [...s.slice(i, i + 4)].filter((ch) => ch === '=').length;
    const triple = (vals[0] << 18) | (vals[1] << 12) | (vals[2] << 6) | vals[3];
    out.push((triple >> 16) & 255);
    if (pads < 2) out.push((triple >> 8) & 255);
    if (pads < 1) out.push(triple & 255);
  }
  return Uint8Array.from(out);
}
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function bytesToBase32(bytes, { padding = true } = {}) {
  const data = toBytes(bytes);
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of data) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  if (padding) while (out.length % 8) out += '=';
  return out;
}
export function base32ToBytes(text) {
  const s = String(text).toUpperCase().replace(/=+$/, '').replace(/\s/g, '');
  const lookup = new Map([...B32].map((ch, i) => [ch, i]));
  let bits = 0;
  let value = 0;
  const out = [];
  for (const ch of s) {
    if (!lookup.has(ch)) throw new SyntaxError('invalid base32 string');
    value = (value << 5) | lookup.get(ch);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Uint8Array.from(out);
}
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
export function bytesToBase58(bytes) {
  const data = toBytes(bytes);
  if (!data.length) return '';
  let zeros = 0;
  while (zeros < data.length && data[zeros] === 0) zeros++;
  const digits = [0];
  for (let i = zeros; i < data.length; i++) {
    let carry = data[i];
    for (let j = 0; j < digits.length; j++) {
      carry += digits[j] << 8;
      digits[j] = carry % 58;
      carry = Math.floor(carry / 58);
    }
    while (carry) {
      digits.push(carry % 58);
      carry = Math.floor(carry / 58);
    }
  }
  return '1'.repeat(zeros) + digits.reverse().map((d) => B58[d]).join('').replace(/^1+(?=\S)/, (m) => (zeros ? '' : m));
}
export function base58ToBytes(text) {
  const s = String(text);
  if (!s) return new Uint8Array(0);
  let zeros = 0;
  while (zeros < s.length && s[zeros] === '1') zeros++;
  const bytes = [0];
  for (let i = zeros; i < s.length; i++) {
    const digit = B58.indexOf(s[i]);
    if (digit === -1) throw new SyntaxError('invalid base58 string');
    let carry = digit;
    for (let j = 0; j < bytes.length; j++) {
      carry += bytes[j] * 58;
      bytes[j] = carry & 255;
      carry >>= 8;
    }
    while (carry) {
      bytes.push(carry & 255);
      carry >>= 8;
    }
  }
  const body = s.length === zeros ? [] : bytes.reverse();
  return Uint8Array.from([...new Array(zeros).fill(0), ...body]);
}
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();
export function crc32(input) {
  const data = toBytes(input);
  let crc = 0xffffffff;
  for (const byte of data) crc = CRC_TABLE[(crc ^ byte) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
export function adler32(input) {
  const data = toBytes(input);
  let a = 1;
  let b = 0;
  for (const byte of data) {
    a = (a + byte) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}
export function fnv1a32(input) {
  const data = toBytes(input);
  let hash = 0x811c9dc5;
  for (const byte of data) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}
export function fnv1a64(input) {
  const data = toBytes(input);
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const mask = (1n << 64n) - 1n;
  for (const byte of data) {
    hash ^= BigInt(byte);
    hash = (hash * prime) & mask;
  }
  return hash;
}
const SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];
function rotr(x, n) { return ((x >>> n) | (x << (32 - n))) >>> 0; }
export function sha256Bytes(input) {
  const data = toBytes(input);
  const bitLength = data.length * 8;
  const paddedLength = Math.ceil((data.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLength);
  padded.set(data);
  padded[data.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLength - 4, bitLength >>> 0);
  view.setUint32(paddedLength - 8, Math.floor(bitLength / 4294967296));
  let h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const w = new Uint32Array(64);
  for (let block = 0; block < paddedLength; block += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(block + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (hh + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      hh = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    h = [
      (h[0] + a) >>> 0, (h[1] + b) >>> 0, (h[2] + c) >>> 0, (h[3] + d) >>> 0,
      (h[4] + e) >>> 0, (h[5] + f) >>> 0, (h[6] + g) >>> 0, (h[7] + hh) >>> 0,
    ];
  }
  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  h.forEach((word, i) => outView.setUint32(i * 4, word));
  return out;
}
export function sha256Hex(input) { return bytesToHex(sha256Bytes(input)); }
export function sha1Bytes(input) {
  const data = toBytes(input);
  const bitLength = data.length * 8;
  const paddedLength = Math.ceil((data.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLength);
  padded.set(data);
  padded[data.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLength - 4, bitLength >>> 0);
  view.setUint32(paddedLength - 8, Math.floor(bitLength / 4294967296));
  let h = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0];
  const w = new Uint32Array(80);
  const rotl = (x, n) => ((x << n) | (x >>> (32 - n))) >>> 0;
  for (let block = 0; block < paddedLength; block += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(block + i * 4);
    for (let i = 16; i < 80; i++) w[i] = rotl(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
    let [a, b, c, d, e] = h;
    for (let i = 0; i < 80; i++) {
      let f;
      let k;
      if (i < 20) { f = (b & c) | (~b & d); k = 0x5a827999; }
      else if (i < 40) { f = b ^ c ^ d; k = 0x6ed9eba1; }
      else if (i < 60) { f = (b & c) | (b & d) | (c & d); k = 0x8f1bbcdc; }
      else { f = b ^ c ^ d; k = 0xca62c1d6; }
      const temp = (rotl(a, 5) + f + e + k + w[i]) >>> 0;
      e = d; d = c; c = rotl(b, 30); b = a; a = temp;
    }
    h = [(h[0] + a) >>> 0, (h[1] + b) >>> 0, (h[2] + c) >>> 0, (h[3] + d) >>> 0, (h[4] + e) >>> 0];
  }
  const out = new Uint8Array(20);
  const outView = new DataView(out.buffer);
  h.forEach((word, i) => outView.setUint32(i * 4, word));
  return out;
}
export function sha1Hex(input) { return bytesToHex(sha1Bytes(input)); }
export function hmacSha256Bytes(key, message) {
  let keyBytes = toBytes(key);
  if (keyBytes.length > 64) keyBytes = sha256Bytes(keyBytes);
  const paddedKey = new Uint8Array(64);
  paddedKey.set(keyBytes);
  const inner = new Uint8Array(64 + toBytes(message).length);
  const outerPad = new Uint8Array(64);
  for (let i = 0; i < 64; i++) {
    inner[i] = paddedKey[i] ^ 0x36;
    outerPad[i] = paddedKey[i] ^ 0x5c;
  }
  inner.set(toBytes(message), 64);
  const innerHash = sha256Bytes(inner);
  const outer = new Uint8Array(64 + innerHash.length);
  outer.set(outerPad);
  outer.set(innerHash, 64);
  return sha256Bytes(outer);
}
export function hmacSha256Hex(key, message) { return bytesToHex(hmacSha256Bytes(key, message)); }
export function pbkdf2Sha256(password, salt, iterations, keyLength = 32) {
  if (!Number.isInteger(iterations) || iterations < 1) throw new RangeError('iterations must be a positive integer');
  if (!Number.isInteger(keyLength) || keyLength < 1) throw new RangeError('keyLength must be a positive integer');
  const saltBytes = toBytes(salt);
  const blocks = Math.ceil(keyLength / 32);
  const out = new Uint8Array(blocks * 32);
  for (let block = 1; block <= blocks; block++) {
    const first = new Uint8Array(saltBytes.length + 4);
    first.set(saltBytes);
    new DataView(first.buffer).setUint32(saltBytes.length, block);
    let u = hmacSha256Bytes(password, first);
    const t = Uint8Array.from(u);
    for (let i = 1; i < iterations; i++) {
      u = hmacSha256Bytes(password, u);
      for (let j = 0; j < 32; j++) t[j] ^= u[j];
    }
    out.set(t, (block - 1) * 32);
  }
  return out.slice(0, keyLength);
}
export function hkdfSha256(ikm, salt, info, keyLength = 32) {
  const saltBytes = salt == null || toBytes(salt).length === 0 ? new Uint8Array(32) : toBytes(salt);
  const prk = hmacSha256Bytes(saltBytes, ikm);
  const infoBytes = toBytes(info ?? '');
  const blocks = Math.ceil(keyLength / 32);
  const out = new Uint8Array(blocks * 32);
  let previous = new Uint8Array(0);
  for (let block = 1; block <= blocks; block++) {
    const input = new Uint8Array(previous.length + infoBytes.length + 1);
    input.set(previous);
    input.set(infoBytes, previous.length);
    input[input.length - 1] = block;
    previous = hmacSha256Bytes(prk, input);
    out.set(previous, (block - 1) * 32);
  }
  return out.slice(0, keyLength);
}
export function timingSafeEqual(a, b) {
  const left = toBytes(a);
  const right = toBytes(b);
  let diff = left.length ^ right.length;
  const len = Math.max(left.length, right.length);
  for (let i = 0; i < len; i++) diff |= (left[i] ?? 0) ^ (right[i] ?? 0);
  return diff === 0;
}
export function xorBytes(a, b) {
  const left = toBytes(a);
  const right = toBytes(b);
  if (!right.length) throw new RangeError('xor key must not be empty');
  return Uint8Array.from(left, (byte, i) => byte ^ right[i % right.length]);
}
function quarterRound(state, a, b, c, d) {
  const rotl = (x, n) => ((x << n) | (x >>> (32 - n))) >>> 0;
  state[a] = (state[a] + state[b]) >>> 0; state[d] = rotl(state[d] ^ state[a], 16);
  state[c] = (state[c] + state[d]) >>> 0; state[b] = rotl(state[b] ^ state[c], 12);
  state[a] = (state[a] + state[b]) >>> 0; state[d] = rotl(state[d] ^ state[a], 8);
  state[c] = (state[c] + state[d]) >>> 0; state[b] = rotl(state[b] ^ state[c], 7);
}
export function chacha20(key, nonce, counter, plaintext) {
  const keyBytes = toBytes(key);
  const nonceBytes = toBytes(nonce);
  if (keyBytes.length !== 32) throw new RangeError('ChaCha20 key must be 32 bytes');
  if (nonceBytes.length !== 12) throw new RangeError('ChaCha20 nonce must be 12 bytes');
  const data = toBytes(plaintext);
  const constants = utf8Encode('expand 32-byte k');
  const read32 = (bytes, offset) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(offset, true);
  const out = new Uint8Array(data.length);
  let blockCounter = counter >>> 0;
  for (let offset = 0; offset < data.length; offset += 64) {
    const state = new Uint32Array(16);
    for (let i = 0; i < 4; i++) state[i] = read32(constants, i * 4);
    for (let i = 0; i < 8; i++) state[4 + i] = read32(keyBytes, i * 4);
    state[12] = blockCounter;
    for (let i = 0; i < 3; i++) state[13 + i] = read32(nonceBytes, i * 4);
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
    const keystream = new Uint8Array(64);
    const view = new DataView(keystream.buffer);
    for (let i = 0; i < 16; i++) view.setUint32(i * 4, (working[i] + state[i]) >>> 0, true);
    const chunk = Math.min(64, data.length - offset);
    for (let i = 0; i < chunk; i++) out[offset + i] = data[offset + i] ^ keystream[i];
    blockCounter = (blockCounter + 1) >>> 0;
  }
  return out;
}
export function rc4(key, data) {
  const keyBytes = toBytes(key);
  if (!keyBytes.length) throw new RangeError('RC4 key must not be empty');
  const s = Uint8Array.from({ length: 256 }, (_, i) => i);
  let j = 0;
  for (let i = 0; i < 256; i++) {
    j = (j + s[i] + keyBytes[i % keyBytes.length]) & 255;
    [s[i], s[j]] = [s[j], s[i]];
  }
  const input = toBytes(data);
  const out = new Uint8Array(input.length);
  let i = 0;
  j = 0;
  for (let n = 0; n < input.length; n++) {
    i = (i + 1) & 255;
    j = (j + s[i]) & 255;
    [s[i], s[j]] = [s[j], s[i]];
    out[n] = input[n] ^ s[(s[i] + s[j]) & 255];
  }
  return out;
}
export function randomBytes(length) {
  if (!Number.isInteger(length) || length < 0) throw new RangeError('length must be a non-negative integer');
  const out = new Uint8Array(length);
  if (globalThis.crypto?.getRandomValues) {
    for (let offset = 0; offset < length; offset += 65536) {
      globalThis.crypto.getRandomValues(out.subarray(offset, Math.min(length, offset + 65536)));
    }
    return out;
  }
  throw new Error('no secure random source available');
}
export function randomHex(byteLength = 16) { return bytesToHex(randomBytes(byteLength)); }
export function uuidV4(random = randomBytes) {
  const bytes = Uint8Array.from(random(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytesToHex(bytes);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
export function hashPassword(password, { iterations = 100000, salt = randomBytes(16) } = {}) {
  const derived = pbkdf2Sha256(password, salt, iterations, 32);
  return `pbkdf2-sha256$${iterations}$${bytesToBase64(salt)}$${bytesToBase64(derived)}`;
}
export function verifyPassword(password, encoded) {
  const parts = String(encoded).split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2-sha256') return false;
  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 1) return false;
  const salt = base64ToBytes(parts[2]);
  const expected = base64ToBytes(parts[3]);
  const actual = pbkdf2Sha256(password, salt, iterations, expected.length);
  return timingSafeEqual(actual, expected);
}
export class MerkleTree {
  #levels = [];
  constructor(leaves = []) {
    let level = leaves.map((leaf) => sha256Bytes(leaf));
    this.#levels.push(level);
    while (level.length > 1) {
      const next = [];
      for (let i = 0; i < level.length; i += 2) {
        const left = level[i];
        const right = level[i + 1] ?? left;
        const joined = new Uint8Array(64);
        joined.set(left);
        joined.set(right, 32);
        next.push(sha256Bytes(joined));
      }
      this.#levels.push(next);
      level = next;
    }
  }
  get root() {
    const top = this.#levels.at(-1);
    return top.length ? bytesToHex(top[0]) : sha256Hex('');
  }
  proof(index) {
    if (!Number.isInteger(index) || index < 0 || index >= this.#levels[0].length) throw new RangeError('leaf index out of range');
    const proof = [];
    let idx = index;
    for (let level = 0; level < this.#levels.length - 1; level++) {
      const nodes = this.#levels[level];
      const sibling = idx % 2 === 0 ? idx + 1 : idx - 1;
      proof.push({
        hash: bytesToHex(nodes[sibling] ?? nodes[idx]),
        side: idx % 2 === 0 ? 'right' : 'left',
      });
      idx >>= 1;
    }
    return proof;
  }
  static verify(leaf, proof, rootHex) {
    let current = sha256Bytes(leaf);
    for (const step of proof) {
      const sibling = hexToBytes(step.hash);
      const joined = new Uint8Array(64);
      if (step.side === 'left') { joined.set(sibling); joined.set(current, 32); }
      else { joined.set(current); joined.set(sibling, 32); }
      current = sha256Bytes(joined);
    }
    return timingSafeEqual(current, hexToBytes(rootHex));
  }
}
