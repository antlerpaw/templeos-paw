import { bytesToHex, readU32BE, rotateLeft32, toBytes, writeU32BE } from "./bytes.mjs";
const INITIAL = [
  0x67452301,
  0xefcdab89,
  0x98badcfe,
  0x10325476,
  0xc3d2e1f0,
];
function roundFunction(round, b, c, d) {
  if (round < 20) {
    return ((b & c) | (~b & d)) >>> 0;
  }
  if (round < 40) {
    return (b ^ c ^ d) >>> 0;
  }
  if (round < 60) {
    return ((b & c) | (b & d) | (c & d)) >>> 0;
  }
  return (b ^ c ^ d) >>> 0;
}
function roundConstant(round) {
  if (round < 20) {
    return 0x5a827999;
  }
  if (round < 40) {
    return 0x6ed9eba1;
  }
  if (round < 60) {
    return 0x8f1bbcdc;
  }
  return 0xca62c1d6;
}
export class Sha1 {
  constructor() {
    this.state = INITIAL.slice();
    this.buffer = new Uint8Array(64);
    this.bufferLength = 0;
    this.totalLength = 0;
    this.finished = false;
  }
  clone() {
    const copy = new Sha1();
    copy.state = this.state.slice();
    copy.buffer = new Uint8Array(this.buffer);
    copy.bufferLength = this.bufferLength;
    copy.totalLength = this.totalLength;
    copy.finished = this.finished;
    return copy;
  }
  update(data) {
    if (this.finished) {
      throw new Error("sha1 already finalized");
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
      this.buffer.set(bytes.subarray(offset), 0);
      this.bufferLength = bytes.length - offset;
    }
    return this;
  }
  compress(block, offset) {
    const w = new Array(80);
    for (let i = 0; i < 16; i++) {
      w[i] = readU32BE(block, offset + i * 4);
    }
    for (let i = 16; i < 80; i++) {
      const mixed = w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16];
      w[i] = rotateLeft32(mixed >>> 0, 1);
    }
    let a = this.state[0];
    let b = this.state[1];
    let c = this.state[2];
    let d = this.state[3];
    let e = this.state[4];
    for (let i = 0; i < 80; i++) {
      const f = roundFunction(i, b, c, d);
      const k = roundConstant(i);
      const temp = (rotateLeft32(a, 5) + f + e + k + w[i]) >>> 0;
      e = d;
      d = c;
      c = rotateLeft32(b, 30);
      b = a;
      a = temp;
    }
    this.state[0] = (this.state[0] + a) >>> 0;
    this.state[1] = (this.state[1] + b) >>> 0;
    this.state[2] = (this.state[2] + c) >>> 0;
    this.state[3] = (this.state[3] + d) >>> 0;
    this.state[4] = (this.state[4] + e) >>> 0;
  }
  digest() {
    if (this.finished) {
      throw new Error("sha1 already finalized");
    }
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
    this.update(padding);
    this.totalLength = savedTotal;
    this.finished = true;
    const out = new Uint8Array(20);
    for (let i = 0; i < 5; i++) {
      writeU32BE(out, i * 4, this.state[i]);
    }
    return out;
  }
  digestHex() {
    return bytesToHex(this.digest());
  }
}
export function sha1(data) {
  const hash = new Sha1();
  hash.update(data);
  return hash.digest();
}
export function sha1Hex(data) {
  return bytesToHex(sha1(data));
}
export const SHA1_BLOCK_SIZE = 64;
export const SHA1_DIGEST_SIZE = 20;
export function sha1Factory() {
  return new Sha1();
}
sha1Factory.blockSize = SHA1_BLOCK_SIZE;
sha1Factory.digestSize = SHA1_DIGEST_SIZE;
sha1Factory.hash = sha1;
