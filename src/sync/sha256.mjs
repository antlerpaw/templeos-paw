const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);
const H0 = new Uint32Array([
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
  0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
]);
export function rotr(x, n) {
  return ((x >>> n) | (x << (32 - n))) >>> 0;
}
export function rotl(x, n) {
  return ((x << n) | (x >>> (32 - n))) >>> 0;
}
export function assertBytes(value, name = "value") {
  if (!(value instanceof Uint8Array)) {
    throw new TypeError(`${name} must be Uint8Array`);
  }
  return value;
}
export function utf8Encode(text) {
  if (typeof text !== "string") {
    throw new TypeError("text must be string");
  }
  const out = [];
  for (let i = 0; i < text.length; i++) {
    let cp = text.codePointAt(i);
    if (cp > 0xffff) {
      i++;
    }
    if (cp < 0x80) {
      out.push(cp);
    } else if (cp < 0x800) {
      out.push(0xc0 | (cp >> 6));
      out.push(0x80 | (cp & 0x3f));
    } else if (cp < 0x10000) {
      out.push(0xe0 | (cp >> 12));
      out.push(0x80 | ((cp >> 6) & 0x3f));
      out.push(0x80 | (cp & 0x3f));
    } else {
      out.push(0xf0 | (cp >> 18));
      out.push(0x80 | ((cp >> 12) & 0x3f));
      out.push(0x80 | ((cp >> 6) & 0x3f));
      out.push(0x80 | (cp & 0x3f));
    }
  }
  return Uint8Array.from(out);
}
export function utf8Decode(bytes) {
  assertBytes(bytes, "bytes");
  let out = "";
  let i = 0;
  while (i < bytes.length) {
    const b0 = bytes[i];
    let cp = 0;
    let extra = 0;
    if (b0 < 0x80) {
      cp = b0;
      extra = 0;
    } else if ((b0 & 0xe0) === 0xc0) {
      cp = b0 & 0x1f;
      extra = 1;
    } else if ((b0 & 0xf0) === 0xe0) {
      cp = b0 & 0x0f;
      extra = 2;
    } else if ((b0 & 0xf8) === 0xf0) {
      cp = b0 & 0x07;
      extra = 3;
    } else {
      throw new RangeError(`invalid utf8 lead byte at ${i}`);
    }
    if (i + extra >= bytes.length && extra > 0) {
      throw new RangeError("truncated utf8 sequence");
    }
    for (let j = 1; j <= extra; j++) {
      const b = bytes[i + j];
      if ((b & 0xc0) !== 0x80) {
        throw new RangeError(`invalid utf8 continuation at ${i + j}`);
      }
      cp = (cp << 6) | (b & 0x3f);
    }
    if (extra === 1 && cp < 0x80) {
      throw new RangeError("overlong utf8 sequence");
    }
    if (extra === 2 && cp < 0x800) {
      throw new RangeError("overlong utf8 sequence");
    }
    if (extra === 3 && cp < 0x10000) {
      throw new RangeError("overlong utf8 sequence");
    }
    if (cp > 0x10ffff) {
      throw new RangeError("utf8 code point out of range");
    }
    if (cp >= 0xd800 && cp <= 0xdfff) {
      throw new RangeError("utf8 surrogate code point");
    }
    out += String.fromCodePoint(cp);
    i += extra + 1;
  }
  return out;
}
export class Sha256 {
  constructor() {
    this.state = Uint32Array.from(H0);
    this.buffer = new Uint8Array(64);
    this.bufferLength = 0;
    this.totalLength = 0;
    this.finalized = false;
  }
  clone() {
    const copy = new Sha256();
    copy.state = Uint32Array.from(this.state);
    copy.buffer = Uint8Array.from(this.buffer);
    copy.bufferLength = this.bufferLength;
    copy.totalLength = this.totalLength;
    copy.finalized = this.finalized;
    return copy;
  }
  reset() {
    this.state = Uint32Array.from(H0);
    this.buffer.fill(0);
    this.bufferLength = 0;
    this.totalLength = 0;
    this.finalized = false;
    return this;
  }
  update(data) {
    if (this.finalized) {
      throw new Error("sha256 already finalized");
    }
    const bytes = typeof data === "string" ? utf8Encode(data) : assertBytes(data, "data");
    this.totalLength += bytes.length;
    let offset = 0;
    if (this.bufferLength > 0) {
      const need = 64 - this.bufferLength;
      const take = Math.min(need, bytes.length);
      this.buffer.set(bytes.subarray(0, take), this.bufferLength);
      this.bufferLength += take;
      offset += take;
      if (this.bufferLength === 64) {
        this.#compress(this.buffer, 0);
        this.bufferLength = 0;
      }
    }
    while (offset + 64 <= bytes.length) {
      this.#compress(bytes, offset);
      offset += 64;
    }
    if (offset < bytes.length) {
      const rest = bytes.subarray(offset);
      this.buffer.set(rest, 0);
      this.bufferLength = rest.length;
    }
    return this;
  }
  #compress(block, offset) {
    const w = new Uint32Array(64);
    for (let i = 0; i < 16; i++) {
      const j = offset + i * 4;
      w[i] = ((block[j] << 24) | (block[j + 1] << 16) | (block[j + 2] << 8) | block[j + 3]) >>> 0;
    }
    for (let i = 16; i < 64; i++) {
      const s0 = (rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3)) >>> 0;
      const s1 = (rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10)) >>> 0;
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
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
      const s1 = (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) >>> 0;
      const ch = ((e & f) ^ (~e & g)) >>> 0;
      const temp1 = (h + s1 + ch + K[i] + w[i]) >>> 0;
      const s0 = (rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) >>> 0;
      const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
      const temp2 = (s0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    this.state[0] = (this.state[0] + a) >>> 0;
    this.state[1] = (this.state[1] + b) >>> 0;
    this.state[2] = (this.state[2] + c) >>> 0;
    this.state[3] = (this.state[3] + d) >>> 0;
    this.state[4] = (this.state[4] + e) >>> 0;
    this.state[5] = (this.state[5] + f) >>> 0;
    this.state[6] = (this.state[6] + g) >>> 0;
    this.state[7] = (this.state[7] + h) >>> 0;
  }
  digest() {
    if (this.finalized) {
      throw new Error("sha256 already finalized");
    }
    const bitLength = this.totalLength * 8;
    const padLength = this.bufferLength < 56 ? 56 - this.bufferLength : 120 - this.bufferLength;
    const padding = new Uint8Array(padLength + 8);
    padding[0] = 0x80;
    const high = Math.floor(bitLength / 0x100000000);
    const low = bitLength >>> 0;
    padding[padLength] = (high >>> 24) & 0xff;
    padding[padLength + 1] = (high >>> 16) & 0xff;
    padding[padLength + 2] = (high >>> 8) & 0xff;
    padding[padLength + 3] = high & 0xff;
    padding[padLength + 4] = (low >>> 24) & 0xff;
    padding[padLength + 5] = (low >>> 16) & 0xff;
    padding[padLength + 6] = (low >>> 8) & 0xff;
    padding[padLength + 7] = low & 0xff;
    const savedTotal = this.totalLength;
    this.update(padding);
    this.totalLength = savedTotal;
    this.finalized = true;
    const out = new Uint8Array(32);
    for (let i = 0; i < 8; i++) {
      out[i * 4] = (this.state[i] >>> 24) & 0xff;
      out[i * 4 + 1] = (this.state[i] >>> 16) & 0xff;
      out[i * 4 + 2] = (this.state[i] >>> 8) & 0xff;
      out[i * 4 + 3] = this.state[i] & 0xff;
    }
    return out;
  }
  digestHex() {
    return bytesToHex(this.digest());
  }
}
export function sha256(data) {
  return new Sha256().update(data).digest();
}
export function sha256Hex(data) {
  return bytesToHex(sha256(data));
}
export function sha256OfParts(parts) {
  const hasher = new Sha256();
  for (const part of parts) {
    hasher.update(part);
  }
  return hasher.digest();
}
export function doubleSha256(data) {
  return sha256(sha256(data));
}
export function hmacSha256(key, message) {
  const keyBytes = typeof key === "string" ? utf8Encode(key) : assertBytes(key, "key");
  const msgBytes = typeof message === "string" ? utf8Encode(message) : assertBytes(message, "message");
  let blockKey = keyBytes;
  if (blockKey.length > 64) {
    blockKey = sha256(blockKey);
  }
  const padded = new Uint8Array(64);
  padded.set(blockKey, 0);
  const innerPad = new Uint8Array(64);
  const outerPad = new Uint8Array(64);
  for (let i = 0; i < 64; i++) {
    innerPad[i] = padded[i] ^ 0x36;
    outerPad[i] = padded[i] ^ 0x5c;
  }
  const inner = sha256OfParts([innerPad, msgBytes]);
  return sha256OfParts([outerPad, inner]);
}
export function pbkdf2Sha256(password, salt, iterations, keyLength) {
  if (!Number.isInteger(iterations) || iterations < 1) {
    throw new RangeError("iterations must be positive integer");
  }
  if (!Number.isInteger(keyLength) || keyLength < 1 || keyLength > 1024) {
    throw new RangeError("keyLength out of range");
  }
  const pass = typeof password === "string" ? utf8Encode(password) : assertBytes(password, "password");
  const saltBytes = typeof salt === "string" ? utf8Encode(salt) : assertBytes(salt, "salt");
  const blocks = Math.ceil(keyLength / 32);
  const out = new Uint8Array(blocks * 32);
  for (let block = 1; block <= blocks; block++) {
    const suffix = new Uint8Array([
      (block >>> 24) & 0xff,
      (block >>> 16) & 0xff,
      (block >>> 8) & 0xff,
      block & 0xff,
    ]);
    let u = hmacSha256(pass, concatBytes([saltBytes, suffix]));
    const t = Uint8Array.from(u);
    for (let i = 1; i < iterations; i++) {
      u = hmacSha256(pass, u);
      for (let j = 0; j < 32; j++) {
        t[j] ^= u[j];
      }
    }
    out.set(t, (block - 1) * 32);
  }
  return out.subarray(0, keyLength);
}
export function fnv1a32(data) {
  const bytes = typeof data === "string" ? utf8Encode(data) : assertBytes(data, "data");
  let hash = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}
export function fnv1a64Hex(data) {
  const bytes = typeof data === "string" ? utf8Encode(data) : assertBytes(data, "data");
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  for (let i = 0; i < bytes.length; i++) {
    hash ^= BigInt(bytes[i]);
    hash = (hash * prime) & mask;
  }
  return hash.toString(16).padStart(16, "0");
}
export function bytesToHex(bytes) {
  assertBytes(bytes, "bytes");
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}
export function hexToBytes(hex) {
  if (typeof hex !== "string" || hex.length % 2 !== 0) {
    throw new TypeError("hex must be even-length string");
  }
  if (!/^[0-9a-fA-F]*$/.test(hex)) {
    throw new TypeError("hex contains invalid characters");
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}
export function isHexDigest(value) {
  return typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
}
export function concatBytes(parts) {
  let total = 0;
  for (const part of parts) {
    assertBytes(part, "part");
    total += part.length;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}
export function bytesEqual(a, b) {
  assertBytes(a, "a");
  assertBytes(b, "b");
  if (a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}
export function compareBytes(a, b) {
  assertBytes(a, "a");
  assertBytes(b, "b");
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    if (a[i] !== b[i]) {
      return a[i] < b[i] ? -1 : 1;
    }
  }
  if (a.length === b.length) {
    return 0;
  }
  return a.length < b.length ? -1 : 1;
}
export function xorBytes(a, b) {
  assertBytes(a, "a");
  assertBytes(b, "b");
  const len = Math.min(a.length, b.length);
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = a[i] ^ b[i];
  }
  return out;
}
