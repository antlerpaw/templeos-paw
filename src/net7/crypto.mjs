const encoder = new TextEncoder();
const decoder = new TextDecoder();
export function utf8(text) {
  return encoder.encode(String(text));
}
export function fromUtf8(bytes) {
  return decoder.decode(bytes);
}
export function concatBytes(...parts) {
  let total = 0;
  for (const part of parts) total += part.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}
export function xorBytes(a, b) {
  const out = new Uint8Array(Math.min(a.length, b.length));
  for (let i = 0; i < out.length; i++) out[i] = a[i] ^ b[i];
  return out;
}
export function bytesToHex(bytes) {
  let out = "";
  for (const byte of bytes) out += byte.toString(16).padStart(2, "0");
  return out;
}
export function hexToBytes(hex) {
  const clean = String(hex).replace(/\s+/g, "");
  if (clean.length % 2 !== 0 || /[^0-9a-fA-F]/.test(clean)) throw new Error("invalid hex");
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
export function bytesToBase64(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out += B64[a >> 2];
    out += B64[((a & 3) << 4) | (b >> 4)];
    out += i + 1 < bytes.length ? B64[((b & 15) << 2) | (c >> 6)] : "=";
    out += i + 2 < bytes.length ? B64[c & 63] : "=";
  }
  return out;
}
export function base64ToBytes(text) {
  const clean = String(text).replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(clean) || clean.length % 4 === 1) {
    throw new Error("invalid base64");
  }
  const padded = clean.padEnd(Math.ceil(clean.length / 4) * 4, "=");
  const out = [];
  for (let i = 0; i < padded.length; i += 4) {
    const vals = [...padded.slice(i, i + 4)].map((ch) => (ch === "=" ? 0 : B64.indexOf(ch)));
    out.push((vals[0] << 2) | (vals[1] >> 4));
    if (padded[i + 2] !== "=") out.push(((vals[1] & 15) << 4) | (vals[2] >> 2));
    if (padded[i + 3] !== "=") out.push(((vals[2] & 3) << 6) | vals[3]);
  }
  return new Uint8Array(out);
}
export function randomBytes(length) {
  const out = new Uint8Array(length);
  globalThis.crypto.getRandomValues(out);
  return out;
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
function rotr32(x, n) {
  return ((x >>> n) | (x << (32 - n))) >>> 0;
}
function padMessage(bytes, littleEndianLength) {
  const bitLength = bytes.length * 8;
  const total = Math.ceil((bytes.length + 9) / 64) * 64;
  const out = new Uint8Array(total);
  out.set(bytes);
  out[bytes.length] = 0x80;
  const view = new DataView(out.buffer);
  if (littleEndianLength) {
    view.setUint32(total - 8, bitLength >>> 0, true);
    view.setUint32(total - 4, Math.floor(bitLength / 4294967296), true);
  } else {
    view.setUint32(total - 4, bitLength >>> 0, false);
    view.setUint32(total - 8, Math.floor(bitLength / 4294967296), false);
  }
  return out;
}
export function sha1(input) {
  const bytes = typeof input === "string" ? utf8(input) : input;
  const padded = padMessage(bytes, false);
  const view = new DataView(padded.buffer, padded.byteOffset, padded.byteLength);
  let h0 = 0x67452301;
  let h1 = 0xefcdab89;
  let h2 = 0x98badcfe;
  let h3 = 0x10325476;
  let h4 = 0xc3d2e1f0;
  const w = new Uint32Array(80);
  for (let block = 0; block < padded.length; block += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(block + i * 4, false);
    for (let i = 16; i < 80; i++) w[i] = rotl32(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    for (let i = 0; i < 80; i++) {
      let f;
      let k;
      if (i < 20) {
        f = (b & c) | (~b & d);
        k = 0x5a827999;
      } else if (i < 40) {
        f = b ^ c ^ d;
        k = 0x6ed9eba1;
      } else if (i < 60) {
        f = (b & c) | (b & d) | (c & d);
        k = 0x8f1bbcdc;
      } else {
        f = b ^ c ^ d;
        k = 0xca62c1d6;
      }
      const temp = (rotl32(a, 5) + f + e + k + w[i]) >>> 0;
      e = d;
      d = c;
      c = rotl32(b, 30);
      b = a;
      a = temp;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
  }
  const out = new Uint8Array(20);
  const outView = new DataView(out.buffer);
  [h0, h1, h2, h3, h4].forEach((h, i) => outView.setUint32(i * 4, h, false));
  return out;
}
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);
export function sha256(input) {
  const bytes = typeof input === "string" ? utf8(input) : input;
  const padded = padMessage(bytes, false);
  const view = new DataView(padded.buffer, padded.byteOffset, padded.byteLength);
  const h = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const w = new Uint32Array(64);
  for (let block = 0; block < padded.length; block += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(block + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr32(w[i - 15], 7) ^ rotr32(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr32(w[i - 2], 17) ^ rotr32(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const s1 = rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (hh + s1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const s0 = rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    h[0] = (h[0] + a) >>> 0;
    h[1] = (h[1] + b) >>> 0;
    h[2] = (h[2] + c) >>> 0;
    h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0;
    h[5] = (h[5] + f) >>> 0;
    h[6] = (h[6] + g) >>> 0;
    h[7] = (h[7] + hh) >>> 0;
  }
  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  h.forEach((value, i) => outView.setUint32(i * 4, value, false));
  return out;
}
export function hmac(hashFn, blockSize, key, message) {
  let keyBytes = typeof key === "string" ? utf8(key) : key;
  const msgBytes = typeof message === "string" ? utf8(message) : message;
  if (keyBytes.length > blockSize) keyBytes = hashFn(keyBytes);
  const paddedKey = new Uint8Array(blockSize);
  paddedKey.set(keyBytes);
  const innerPad = new Uint8Array(blockSize);
  const outerPad = new Uint8Array(blockSize);
  for (let i = 0; i < blockSize; i++) {
    innerPad[i] = paddedKey[i] ^ 0x36;
    outerPad[i] = paddedKey[i] ^ 0x5c;
  }
  return hashFn(concatBytes(outerPad, hashFn(concatBytes(innerPad, msgBytes))));
}
export function hmacSha1(key, message) {
  return hmac(sha1, 64, key, message);
}
export function hmacSha256(key, message) {
  return hmac(sha256, 64, key, message);
}
export function pbkdf2Sha1(password, salt, iterations, keyLength) {
  const passBytes = typeof password === "string" ? utf8(password) : password;
  const saltBytes = typeof salt === "string" ? utf8(salt) : salt;
  const blocks = [];
  let produced = 0;
  for (let blockIndex = 1; produced < keyLength; blockIndex++) {
    const indexBytes = new Uint8Array(4);
    new DataView(indexBytes.buffer).setUint32(0, blockIndex, false);
    let u = hmacSha1(passBytes, concatBytes(saltBytes, indexBytes));
    const result = new Uint8Array(u);
    for (let i = 1; i < iterations; i++) {
      u = hmacSha1(passBytes, u);
      for (let j = 0; j < result.length; j++) result[j] ^= u[j];
    }
    blocks.push(result);
    produced += result.length;
  }
  return concatBytes(...blocks).slice(0, keyLength);
}
export function hkdfSha256(ikm, salt, info, length) {
  const actualSalt = salt && salt.length ? salt : new Uint8Array(32);
  const prk = hmacSha256(actualSalt, ikm);
  const infoBytes = typeof info === "string" ? utf8(info) : info;
  const blocks = [];
  let previous = new Uint8Array(0);
  let produced = 0;
  for (let counter = 1; produced < length; counter++) {
    previous = hmacSha256(prk, concatBytes(previous, infoBytes, new Uint8Array([counter])));
    blocks.push(previous);
    produced += previous.length;
  }
  return concatBytes(...blocks).slice(0, length);
}
const X25519_P = (1n << 255n) - 19n;
function modP(value) {
  const result = value % X25519_P;
  return result >= 0n ? result : result + X25519_P;
}
function modPow(base, exponent) {
  let result = 1n;
  let current = modP(base);
  let exp = exponent;
  while (exp > 0n) {
    if (exp & 1n) result = modP(result * current);
    current = modP(current * current);
    exp >>= 1n;
  }
  return result;
}
function decodeLittleEndian(bytes) {
  let value = 0n;
  for (let i = bytes.length - 1; i >= 0; i--) value = (value << 8n) | BigInt(bytes[i]);
  return value;
}
function encodeLittleEndian(value, length = 32) {
  const out = new Uint8Array(length);
  let current = value;
  for (let i = 0; i < length; i++) {
    out[i] = Number(current & 0xffn);
    current >>= 8n;
  }
  return out;
}
export function clampX25519Scalar(scalar) {
  const out = new Uint8Array(scalar);
  out[0] &= 248;
  out[31] &= 127;
  out[31] |= 64;
  return out;
}
export function x25519(scalarBytes, uBytes) {
  const scalar = clampX25519Scalar(scalarBytes);
  const k = decodeLittleEndian(scalar);
  const uMasked = new Uint8Array(uBytes);
  uMasked[31] &= 127;
  const x1 = modP(decodeLittleEndian(uMasked));
  let x2 = 1n;
  let z2 = 0n;
  let x3 = x1;
  let z3 = 1n;
  let swap = 0n;
  const a24 = 121665n;
  for (let t = 254; t >= 0; t--) {
    const bit = (k >> BigInt(t)) & 1n;
    swap ^= bit;
    if (swap === 1n) {
      [x2, x3] = [x3, x2];
      [z2, z3] = [z3, z2];
    }
    swap = bit;
    const a = modP(x2 + z2);
    const aa = modP(a * a);
    const b = modP(x2 - z2);
    const bb = modP(b * b);
    const e = modP(aa - bb);
    const c = modP(x3 + z3);
    const d = modP(x3 - z3);
    const da = modP(d * a);
    const cb = modP(c * b);
    x3 = modP((da + cb) * (da + cb));
    z3 = modP(x1 * modP((da - cb) * (da - cb)));
    x2 = modP(aa * bb);
    z2 = modP(e * modP(aa + modP(a24 * e)));
  }
  if (swap === 1n) {
    [x2, x3] = [x3, x2];
    [z2, z3] = [z3, z2];
  }
  const result = modP(x2 * modPow(z2, X25519_P - 2n));
  return encodeLittleEndian(result);
}
export function x25519KeyPair(privateKey = randomBytes(32)) {
  const basePoint = new Uint8Array(32);
  basePoint[0] = 9;
  return { privateKey: new Uint8Array(privateKey), publicKey: x25519(privateKey, basePoint) };
}
export function x25519Shared(privateKey, publicKey) {
  const shared = x25519(privateKey, publicKey);
  if (shared.every((byte) => byte === 0)) throw new Error("all-zero X25519 shared secret");
  return shared;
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
export function chacha20(key, nonce, counter, data) {
  const constants = utf8("expand 32-byte k");
  const initial = new Uint32Array(16);
  const constView = new DataView(constants.buffer, constants.byteOffset, 16);
  for (let i = 0; i < 4; i++) initial[i] = constView.getUint32(i * 4, true);
  const keyView = new DataView(key.buffer, key.byteOffset, 32);
  for (let i = 0; i < 8; i++) initial[4 + i] = keyView.getUint32(i * 4, true);
  initial[12] = counter >>> 0;
  const nonceView = new DataView(nonce.buffer, nonce.byteOffset, 12);
  for (let i = 0; i < 3; i++) initial[13 + i] = nonceView.getUint32(i * 4, true);
  const out = new Uint8Array(data.length);
  let blockCounter = counter;
  for (let offset = 0; offset < data.length; offset += 64) {
    const state = new Uint32Array(initial);
    state[12] = blockCounter >>> 0;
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
    const keystream = new Uint8Array(64);
    const streamView = new DataView(keystream.buffer);
    for (let i = 0; i < 16; i++) streamView.setUint32(i * 4, (working[i] + state[i]) >>> 0, true);
    const chunk = Math.min(64, data.length - offset);
    for (let i = 0; i < chunk; i++) out[offset + i] = data[offset + i] ^ keystream[i];
    blockCounter++;
  }
  return out;
}
export function encryptThenMac(keyMaterial, plaintext, associatedData = new Uint8Array(0)) {
  const keys = hkdfSha256(keyMaterial, utf8("net7-etm-salt"), "net7 encrypt-then-mac", 64);
  const encKey = keys.slice(0, 32);
  const macKey = keys.slice(32, 64);
  const nonce = randomBytes(12);
  const ciphertext = chacha20(encKey, nonce, 1, plaintext);
  const tag = hmacSha256(macKey, concatBytes(associatedData, nonce, ciphertext)).slice(0, 16);
  return { nonce, ciphertext, tag };
}
export function decryptThenMac(keyMaterial, nonce, ciphertext, tag, associatedData = new Uint8Array(0)) {
  const keys = hkdfSha256(keyMaterial, utf8("net7-etm-salt"), "net7 encrypt-then-mac", 64);
  const encKey = keys.slice(0, 32);
  const macKey = keys.slice(32, 64);
  const expected = hmacSha256(macKey, concatBytes(associatedData, nonce, ciphertext)).slice(0, 16);
  if (!timingSafeEqual(expected, tag)) throw new Error("message authentication failed");
  return chacha20(encKey, nonce, 1, ciphertext);
}
export function fingerprintHex(publicKey) {
  const digest = sha256(publicKey);
  const hex = bytesToHex(digest).toUpperCase();
  const groups = [];
  for (let i = 0; i < hex.length; i += 8) groups.push(hex.slice(i, i + 8));
  return groups.join(" ");
}
