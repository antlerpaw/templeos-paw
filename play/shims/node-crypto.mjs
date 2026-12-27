// Browser shim for node:crypto used by templeos-paw engines.
// Real pure-JS sha256/sha1/md5 + hmac + pbkdf2 + random; AES/sign throw
// a clear error instead of pretending (those paths stay node-only).
import { PawBuffer } from "../_engine.mjs";

const toBytes = (data, enc) => typeof data === "string" ? PawBuffer.from(data, enc) : PawBuffer.from(data);
const rotr = (x, n) => (x >>> n) | (x << (32 - n));
const rotl = (x, n) => (x << n) | (x >>> (32 - n));

function padBE(bytes, lenBytes = 8) {
  const bitLen = bytes.length * 8;
  const total = Math.ceil((bytes.length + 1 + lenBytes) / 64) * 64;
  const out = new Uint8Array(total);
  out.set(bytes); out[bytes.length] = 0x80;
  const dv = new DataView(out.buffer);
  if (lenBytes === 8) { dv.setUint32(total - 4, bitLen >>> 0); dv.setUint32(total - 8, Math.floor(bitLen / 2 ** 32)); }
  return out;
}

export function sha256Bytes(bytes) {
  const K = [0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
  let h = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
  const msg = padBE(bytes); const dv = new DataView(msg.buffer); const w = new Uint32Array(64);
  for (let off = 0; off < msg.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i-15],7) ^ rotr(w[i-15],18) ^ (w[i-15] >>> 3);
      const s1 = rotr(w[i-2],17) ^ rotr(w[i-2],19) ^ (w[i-2] >>> 10);
      w[i] = (w[i-16] + s0 + w[i-7] + s1) | 0;
    }
    let [a,b,c,d,e,f,g,hh] = h;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e,6) ^ rotr(e,11) ^ rotr(e,25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + S1 + ch + K[i] + w[i]) | 0;
      const S0 = rotr(a,2) ^ rotr(a,13) ^ rotr(a,22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) | 0;
      hh = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    h = h.map((v, i) => (v + [a,b,c,d,e,f,g,hh][i]) | 0);
  }
  const out = new PawBuffer(32); const odv = new DataView(out.buffer, out.byteOffset);
  h.forEach((v, i) => odv.setUint32(i * 4, v >>> 0));
  return out;
}

export function sha1Bytes(bytes) {
  let h = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0];
  const msg = padBE(bytes); const dv = new DataView(msg.buffer); const w = new Uint32Array(80);
  for (let off = 0; off < msg.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4);
    for (let i = 16; i < 80; i++) w[i] = rotl(w[i-3] ^ w[i-8] ^ w[i-14] ^ w[i-16], 1);
    let [a,b,c,d,e] = h;
    for (let i = 0; i < 80; i++) {
      let f, k;
      if (i < 20) { f = (b & c) | (~b & d); k = 0x5a827999; }
      else if (i < 40) { f = b ^ c ^ d; k = 0x6ed9eba1; }
      else if (i < 60) { f = (b & c) | (b & d) | (c & d); k = 0x8f1bbcdc; }
      else { f = b ^ c ^ d; k = 0xca62c1d6; }
      const tmp = (rotl(a,5) + f + e + k + w[i]) | 0;
      e = d; d = c; c = rotl(b,30); b = a; a = tmp;
    }
    h = h.map((v, i) => (v + [a,b,c,d,e][i]) | 0);
  }
  const out = new PawBuffer(20); const odv = new DataView(out.buffer, out.byteOffset);
  h.forEach((v, i) => odv.setUint32(i * 4, v >>> 0));
  return out;
}

export function md5Bytes(bytes) {
  const S = [7,12,17,22,7,12,17,22,7,12,17,22,7,12,17,22,5,9,14,20,5,9,14,20,5,9,14,20,5,9,14,20,4,11,16,23,4,11,16,23,4,11,16,23,4,11,16,23,6,10,15,21,6,10,15,21,6,10,15,21,6,10,15,21];
  const K = Array.from({length:64},(_,i)=>Math.floor(Math.abs(Math.sin(i+1))*2**32)|0);
  let a0=0x67452301,b0=0xefcdab89|0,c0=0x98badcfe|0,d0=0x10325476;
  const bitLen = bytes.length * 8;
  const total = Math.ceil((bytes.length + 9) / 64) * 64;
  const msg = new Uint8Array(total); msg.set(bytes); msg[bytes.length] = 0x80;
  const dv = new DataView(msg.buffer);
  dv.setUint32(total - 8, bitLen >>> 0, true); dv.setUint32(total - 4, Math.floor(bitLen / 2**32), true);
  for (let off = 0; off < total; off += 64) {
    const M = Array.from({length:16},(_,i)=>dv.getUint32(off+i*4,true)|0);
    let [A,B,C,D] = [a0,b0,c0,d0];
    for (let i = 0; i < 64; i++) {
      let F, g;
      if (i < 16) { F = (B & C) | (~B & D); g = i; }
      else if (i < 32) { F = (D & B) | (~D & C); g = (5*i+1) % 16; }
      else if (i < 48) { F = B ^ C ^ D; g = (3*i+5) % 16; }
      else { F = C ^ (B | ~D); g = (7*i) % 16; }
      F = (F + A + K[i] + M[g]) | 0;
      A = D; D = C; C = B; B = (B + rotl(F, S[i])) | 0;
    }
    a0 = (a0 + A) | 0; b0 = (b0 + B) | 0; c0 = (c0 + C) | 0; d0 = (d0 + D) | 0;
  }
  const out = new PawBuffer(16); const odv = new DataView(out.buffer, out.byteOffset);
  [a0,b0,c0,d0].forEach((v,i)=>odv.setUint32(i*4, v>>>0, true));
  return out;
}

const HASHES = { sha256: sha256Bytes, "sha-256": sha256Bytes, sha1: sha1Bytes, "sha-1": sha1Bytes, md5: md5Bytes };
function hashFn(algo) {
  const fn = HASHES[String(algo).toLowerCase()];
  if (!fn) throw new Error(`node:crypto shim: hash ${algo} niedostępny w przeglądarce (sha256/sha1/md5 tak)`);
  return fn;
}
class Hash {
  constructor(algo) { this.fn = hashFn(algo); this.chunks = []; }
  update(data, enc) { this.chunks.push(toBytes(data, enc)); return this; }
  digest(enc) { const out = this.fn(PawBuffer.concat(this.chunks)); return enc ? out.toString(enc) : out; }
}
class Hmac {
  constructor(algo, key) {
    this.fn = hashFn(algo);
    let k = toBytes(key);
    if (k.length > 64) k = this.fn(k);
    this.ipad = new Uint8Array(64).map((_, i) => (k[i] ?? 0) ^ 0x36);
    this.opad = new Uint8Array(64).map((_, i) => (k[i] ?? 0) ^ 0x5c);
    this.chunks = [];
  }
  update(data, enc) { this.chunks.push(toBytes(data, enc)); return this; }
  digest(enc) {
    const inner = this.fn(PawBuffer.concat([this.ipad, ...this.chunks]));
    const out = this.fn(PawBuffer.concat([this.opad, inner]));
    return enc ? out.toString(enc) : out;
  }
}
export const createHash = (algo) => new Hash(algo);
export const createHmac = (algo, key) => new Hmac(algo, key);
export function randomBytes(size, cb) {
  const out = new PawBuffer(size);
  crypto.getRandomValues(out);
  if (cb) { queueMicrotask(() => cb(null, out)); return undefined; }
  return out;
}
export const randomUUID = () => crypto.randomUUID();
export const randomInt = (min, max) => { if (max === undefined) { max = min; min = 0; } return min + Math.floor(Math.random() * (max - min)); };
export function timingSafeEqual(a, b) {
  const x = toBytes(a), y = toBytes(b);
  if (x.length !== y.length) throw new Error("timingSafeEqual: różne długości");
  let diff = 0; for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}
export function pbkdf2Sync(password, salt, iterations, keylen, digest = "sha256") {
  const fn = hashFn(digest); const hLen = fn(new Uint8Array(0)).length;
  const out = new PawBuffer(keylen); let written = 0;
  for (let block = 1; written < keylen; block++) {
    const suffix = new PawBuffer(4); suffix.writeUInt32BE(block);
    let u = new Hmac(digest, password).update(toBytes(salt)).update(suffix).digest();
    const t = PawBuffer.from(u);
    for (let i = 1; i < iterations; i++) { u = new Hmac(digest, password).update(u).digest(); for (let j = 0; j < hLen; j++) t[j] ^= u[j]; }
    const n = Math.min(hLen, keylen - written);
    out.set(t.subarray(0, n), written); written += n;
  }
  return out;
}
export const pbkdf2 = (password, salt, iterations, keylen, digest, cb) => {
  if (typeof digest === "function") { cb = digest; digest = "sha256"; }
  queueMicrotask(() => { try { cb(null, pbkdf2Sync(password, salt, iterations, keylen, digest)); } catch (e) { cb(e); } });
};
const unsupported = (name) => () => { throw new Error(`node:crypto shim: ${name} niedostępne synchronicznie w przeglądarce`); };
export const createCipheriv = unsupported("createCipheriv (AES)");
export const createDecipheriv = unsupported("createDecipheriv (AES)");
export const createSign = unsupported("createSign");
export const createVerify = unsupported("createVerify");
export const createECDH = unsupported("createECDH");
export const generateKeyPairSync = unsupported("generateKeyPairSync");
export const scryptSync = unsupported("scryptSync");
export const constants = {};
export default { createHash, createHmac, randomBytes, randomUUID, randomInt, timingSafeEqual, pbkdf2Sync, pbkdf2, createCipheriv, createDecipheriv, createSign, createVerify, createECDH, generateKeyPairSync, scryptSync, constants };
