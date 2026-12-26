import { assertBytes, bytesToHex, readU32BE, rotateRight32, toBytes, writeU32BE } from "./bytes.mjs";
const K = [
  0x428a2f98,
  0x71374491,
  0xb5c0fbcf,
  0xe9b5dba5,
  0x3956c25b,
  0x59f111f1,
  0x923f82a4,
  0xab1c5ed5,
  0xd807aa98,
  0x12835b01,
  0x243185be,
  0x550c7dc3,
  0x72be5d74,
  0x80deb1fe,
  0x9bdc06a7,
  0xc19bf174,
  0xe49b69c1,
  0xefbe4786,
  0x0fc19dc6,
  0x240ca1cc,
  0x2de92c6f,
  0x4a7484aa,
  0x5cb0a9dc,
  0x76f988da,
  0x983e5152,
  0xa831c66d,
  0xb00327c8,
  0xbf597fc7,
  0xc6e00bf3,
  0xd5a79147,
  0x06ca6351,
  0x14292967,
  0x27b70a85,
  0x2e1b2138,
  0x4d2c6dfc,
  0x53380d13,
  0x650a7354,
  0x766a0abb,
  0x81c2c92e,
  0x92722c85,
  0xa2bfe8a1,
  0xa81a664b,
  0xc24b8b70,
  0xc76c51a3,
  0xd192e819,
  0xd6990624,
  0xf40e3585,
  0x106aa070,
  0x19a4c116,
  0x1e376c08,
  0x2748774c,
  0x34b0bcb5,
  0x391c0cb3,
  0x4ed8aa4a,
  0x5b9cca4f,
  0x682e6ff3,
  0x748f82ee,
  0x78a5636f,
  0x84c87814,
  0x8cc70208,
  0x90befffa,
  0xa4506ceb,
  0xbef9a3f7,
  0xc67178f2,
];
const INITIAL = [
  0x6a09e667,
  0xbb67ae85,
  0x3c6ef372,
  0xa54ff53a,
  0x510e527f,
  0x9b05688c,
  0x1f83d9ab,
  0x5be0cd19,
];
function ch(x, y, z) {
  return ((x & y) ^ (~x & z)) >>> 0;
}
function maj(x, y, z) {
  return ((x & y) ^ (x & z) ^ (y & z)) >>> 0;
}
function bigSigma0(x) {
  return (rotateRight32(x, 2) ^ rotateRight32(x, 13) ^ rotateRight32(x, 22)) >>> 0;
}
function bigSigma1(x) {
  return (rotateRight32(x, 6) ^ rotateRight32(x, 11) ^ rotateRight32(x, 25)) >>> 0;
}
function smallSigma0(x) {
  return (rotateRight32(x, 7) ^ rotateRight32(x, 18) ^ (x >>> 3)) >>> 0;
}
function smallSigma1(x) {
  return (rotateRight32(x, 17) ^ rotateRight32(x, 19) ^ (x >>> 10)) >>> 0;
}
export class Sha256 {
  constructor() {
    this.state = INITIAL.slice();
    this.buffer = new Uint8Array(64);
    this.bufferLength = 0;
    this.totalLength = 0;
    this.finished = false;
  }
  clone() {
    const copy = new Sha256();
    copy.state = this.state.slice();
    copy.buffer = new Uint8Array(this.buffer);
    copy.bufferLength = this.bufferLength;
    copy.totalLength = this.totalLength;
    copy.finished = this.finished;
    return copy;
  }
  update(data) {
    if (this.finished) {
      throw new Error("sha256 already finalized");
    }
    const bytes = toBytes(data);
    this.totalLength += bytes.length;
    let offset = 0;
    if (this.bufferLength > 0) {
      const take = Math.min(64 - this.bufferLength, bytes.length);
      this.buffer.set(bytes.subarray(0, take), this.bufferLength);
      this.bufferLength += take;
      offset += take;
      if (this.bufferLength === 64) {
        this.compress(this.buffer, 0);
        this.bufferLength = 0;
      }
    }
    while (offset + 64 <= bytes.length) {
      this.compress(bytes, offset);
      offset += 64;
    }
    if (offset < bytes.length) {
      const rest = bytes.length - offset;
      this.buffer.set(bytes.subarray(offset), 0);
      this.bufferLength = rest;
    }
    return this;
  }
  compress(block, offset) {
    const w = new Array(64);
    for (let i = 0; i < 16; i++) {
      w[i] = readU32BE(block, offset + i * 4);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = smallSigma0(w[i - 15]);
      const s1 = smallSigma1(w[i - 2]);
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
      const s1 = bigSigma1(e);
      const choice = ch(e, f, g);
      const temp1 = (h + s1 + choice + K[i] + w[i]) >>> 0;
      const s0 = bigSigma0(a);
      const majority = maj(a, b, c);
      const temp2 = (s0 + majority) >>> 0;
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
    if (this.finished) {
      throw new Error("sha256 already finalized");
    }
    this.finished = true;
    const bitLength = BigInt(this.totalLength) * 8n;
    const padLength = this.bufferLength < 56 ? 56 - this.bufferLength : 120 - this.bufferLength;
    const padding = new Uint8Array(padLength + 8);
    padding[0] = 0x80;
    let remaining = bitLength;
    for (let i = padding.length - 1; i >= padLength; i--) {
      padding[i] = Number(remaining & 0xffn);
      remaining >>= 8n;
    }
    const savedTotal = this.totalLength;
    this.finished = false;
    this.update(padding);
    this.totalLength = savedTotal;
    this.finished = true;
    const out = new Uint8Array(32);
    for (let i = 0; i < 8; i++) {
      writeU32BE(out, i * 4, this.state[i]);
    }
    return out;
  }
  digestHex() {
    return bytesToHex(this.digest());
  }
}
export function sha256(data) {
  const hash = new Sha256();
  hash.update(data);
  return hash.digest();
}
export function sha256Hex(data) {
  return bytesToHex(sha256(data));
}
export function doubleSha256(data) {
  return sha256(sha256(data));
}
export const SHA256_BLOCK_SIZE = 64;
export const SHA256_DIGEST_SIZE = 32;
export function sha256Factory() {
  return new Sha256();
}
sha256Factory.blockSize = SHA256_BLOCK_SIZE;
sha256Factory.digestSize = SHA256_DIGEST_SIZE;
sha256Factory.hash = sha256;
export function hashChunksSha256(chunks) {
  const hash = new Sha256();
  for (const chunk of chunks) {
    assertBytes(chunk, "chunk");
    hash.update(chunk);
  }
  return hash.digest();
}
