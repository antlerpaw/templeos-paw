import { bytesToHex, toBytes } from "./bytes.mjs";
const MASK64 = (1n << 64n) - 1n;
const PRIMES = [
  2,
  3,
  5,
  7,
  11,
  13,
  17,
  19,
  23,
  29,
  31,
  37,
  41,
  43,
  47,
  53,
  59,
  61,
  67,
  71,
  73,
  79,
  83,
  89,
  97,
  101,
  103,
  107,
  109,
  113,
  127,
  131,
  137,
  139,
  149,
  151,
  157,
  163,
  167,
  173,
  179,
  181,
  191,
  193,
  197,
  199,
  211,
  223,
  227,
  229,
  233,
  239,
  241,
  251,
  257,
  263,
  269,
  271,
  277,
  281,
  283,
  293,
  307,
  311,
  313,
  317,
  331,
  337,
  347,
  349,
  353,
  359,
  367,
  373,
  379,
  383,
  389,
  397,
  401,
  409,
];
export function integerSqrt(value) {
  if (value < 0n) {
    throw new Error("sqrt of negative");
  }
  if (value < 2n) {
    return value;
  }
  let x = value;
  let y = (x + 1n) / 2n;
  while (y < x) {
    x = y;
    y = (x + value / x) / 2n;
  }
  return x;
}
export function integerCbrt(value) {
  if (value < 0n) {
    throw new Error("cbrt of negative");
  }
  if (value < 2n) {
    return value;
  }
  let bits = 0n;
  let probe = value;
  while (probe > 0n) {
    bits++;
    probe >>= 1n;
  }
  let x = 1n << ((bits + 2n) / 3n + 1n);
  for (;;) {
    const y = (2n * x + value / (x * x)) / 3n;
    if (y >= x) {
      break;
    }
    x = y;
  }
  while (x * x * x > value) {
    x -= 1n;
  }
  while ((x + 1n) * (x + 1n) * (x + 1n) <= value) {
    x += 1n;
  }
  return x;
}
function deriveInitial() {
  const out = [];
  for (let i = 0; i < 8; i++) {
    const scaled = BigInt(PRIMES[i]) << 128n;
    out.push(integerSqrt(scaled) & MASK64);
  }
  return out;
}
function deriveConstants() {
  const out = [];
  for (let i = 0; i < 80; i++) {
    const scaled = BigInt(PRIMES[i]) << 192n;
    out.push(integerCbrt(scaled) & MASK64);
  }
  return out;
}
const INITIAL = deriveInitial();
const K = deriveConstants();
export function sha512Constants() {
  return K.slice();
}
export function sha512InitialState() {
  return INITIAL.slice();
}
function rotr(x, bits) {
  const b = BigInt(bits);
  return ((x >> b) | (x << (64n - b))) & MASK64;
}
function ch(x, y, z) {
  return ((x & y) ^ (~x & z)) & MASK64;
}
function maj(x, y, z) {
  return ((x & y) ^ (x & z) ^ (y & z)) & MASK64;
}
function bigSigma0(x) {
  return rotr(x, 28) ^ rotr(x, 34) ^ rotr(x, 39);
}
function bigSigma1(x) {
  return rotr(x, 14) ^ rotr(x, 18) ^ rotr(x, 41);
}
function smallSigma0(x) {
  return rotr(x, 1) ^ rotr(x, 8) ^ (x >> 7n);
}
function smallSigma1(x) {
  return rotr(x, 19) ^ rotr(x, 61) ^ (x >> 6n);
}
function readU64BE(bytes, offset) {
  let value = 0n;
  for (let i = 0; i < 8; i++) {
    value = (value << 8n) | BigInt(bytes[offset + i]);
  }
  return value;
}
function writeU64BE(out, offset, value) {
  let v = value & MASK64;
  for (let i = 7; i >= 0; i--) {
    out[offset + i] = Number(v & 0xffn);
    v >>= 8n;
  }
}
export class Sha512 {
  constructor(truncateTo) {
    this.state = INITIAL.slice();
    this.buffer = new Uint8Array(128);
    this.bufferLength = 0;
    this.totalLength = 0;
    this.finished = false;
    this.truncateTo = truncateTo === undefined ? 64 : truncateTo;
    if (this.truncateTo !== 64 && this.truncateTo !== 48 && this.truncateTo !== 32 && this.truncateTo !== 28) {
      throw new Error("unsupported sha512 truncation");
    }
  }
  clone() {
    const copy = new Sha512(this.truncateTo);
    copy.state = this.state.slice();
    copy.buffer = new Uint8Array(this.buffer);
    copy.bufferLength = this.bufferLength;
    copy.totalLength = this.totalLength;
    copy.finished = this.finished;
    return copy;
  }
  update(data) {
    if (this.finished) {
      throw new Error("sha512 already finalized");
    }
    const bytes = toBytes(data);
    this.totalLength += bytes.length;
    let offset = 0;
    if (this.bufferLength > 0) {
      const take = Math.min(128 - this.bufferLength, bytes.length);
      this.buffer.set(bytes.subarray(0, take), this.bufferLength);
      this.bufferLength += take;
      offset += take;
      if (this.bufferLength === 128) {
        this.compress(this.buffer, 0);
        this.bufferLength = 0;
      }
    }
    while (offset + 128 <= bytes.length) {
      this.compress(bytes, offset);
      offset += 128;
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
      w[i] = readU64BE(block, offset + i * 8);
    }
    for (let i = 16; i < 80; i++) {
      const s0 = smallSigma0(w[i - 15]);
      const s1 = smallSigma1(w[i - 2]);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) & MASK64;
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
      const s1 = bigSigma1(e);
      const choice = ch(e, f, g);
      const temp1 = (h + s1 + choice + K[i] + w[i]) & MASK64;
      const s0 = bigSigma0(a);
      const majority = maj(a, b, c);
      const temp2 = (s0 + majority) & MASK64;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) & MASK64;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) & MASK64;
    }
    this.state[0] = (this.state[0] + a) & MASK64;
    this.state[1] = (this.state[1] + b) & MASK64;
    this.state[2] = (this.state[2] + c) & MASK64;
    this.state[3] = (this.state[3] + d) & MASK64;
    this.state[4] = (this.state[4] + e) & MASK64;
    this.state[5] = (this.state[5] + f) & MASK64;
    this.state[6] = (this.state[6] + g) & MASK64;
    this.state[7] = (this.state[7] + h) & MASK64;
  }
  digest() {
    if (this.finished) {
      throw new Error("sha512 already finalized");
    }
    const bitLength = BigInt(this.totalLength) * 8n;
    const padLength = this.bufferLength < 112 ? 112 - this.bufferLength : 240 - this.bufferLength;
    const padding = new Uint8Array(padLength + 16);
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
    const full = new Uint8Array(64);
    for (let i = 0; i < 8; i++) {
      writeU64BE(full, i * 8, this.state[i]);
    }
    return full.slice(0, this.truncateTo);
  }
  digestHex() {
    return bytesToHex(this.digest());
  }
}
export function sha512(data) {
  const hash = new Sha512();
  hash.update(data);
  return hash.digest();
}
export function sha512Hex(data) {
  return bytesToHex(sha512(data));
}
export const SHA512_BLOCK_SIZE = 128;
export const SHA512_DIGEST_SIZE = 64;
export function sha512Factory() {
  return new Sha512();
}
sha512Factory.blockSize = SHA512_BLOCK_SIZE;
sha512Factory.digestSize = SHA512_DIGEST_SIZE;
sha512Factory.hash = sha512;
