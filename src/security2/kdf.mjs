import { assertBytes, bytesToHex, cloneBytes, concatBytes, readU32LE, rotateLeft32, toBytes, u32BEBytes, wipeBytes, writeU32LE, xorBytes } from "./bytes.mjs";
import { sha1Factory } from "./sha1.mjs";
import { sha256, sha256Factory } from "./sha256.mjs";
import { sha512, sha512Factory } from "./sha512.mjs";
export function hashFactoryByName(name) {
  if (name === "sha1") {
    return sha1Factory;
  }
  if (name === "sha256") {
    return sha256Factory;
  }
  if (name === "sha512") {
    return sha512Factory;
  }
  throw new Error("unknown hash: " + name);
}
export function hmac(factory, key, message) {
  const blockSize = factory.blockSize;
  let keyBytes = toBytes(key);
  if (keyBytes.length > blockSize) {
    keyBytes = factory.hash(keyBytes);
  }
  const innerPad = new Uint8Array(blockSize);
  const outerPad = new Uint8Array(blockSize);
  for (let i = 0; i < blockSize; i++) {
    const keyByte = i < keyBytes.length ? keyBytes[i] : 0;
    innerPad[i] = keyByte ^ 0x36;
    outerPad[i] = keyByte ^ 0x5c;
  }
  const inner = factory();
  inner.update(innerPad);
  inner.update(toBytes(message));
  const innerDigest = inner.digest();
  const outer = factory();
  outer.update(outerPad);
  outer.update(innerDigest);
  wipeBytes(innerPad);
  wipeBytes(outerPad);
  return outer.digest();
}
export function hmacSha1(key, message) {
  return hmac(sha1Factory, key, message);
}
export function hmacSha256(key, message) {
  return hmac(sha256Factory, key, message);
}
export function hmacSha512(key, message) {
  return hmac(sha512Factory, key, message);
}
export function hmacHex(factory, key, message) {
  return bytesToHex(hmac(factory, key, message));
}
export class Hmac {
  constructor(factory, key) {
    this.factory = factory;
    this.key = cloneBytes(toBytes(key));
    this.parts = [];
  }
  update(data) {
    this.parts.push(cloneBytes(toBytes(data)));
    return this;
  }
  digest() {
    let message = new Uint8Array(0);
    for (const part of this.parts) {
      message = concatBytes(message, part);
    }
    return hmac(this.factory, this.key, message);
  }
}
export function pbkdf2(factory, password, salt, iterations, keyLength) {
  if (!Number.isInteger(iterations) || iterations < 1) {
    throw new Error("iterations must be a positive integer");
  }
  if (!Number.isInteger(keyLength) || keyLength < 1) {
    throw new Error("keyLength must be a positive integer");
  }
  const passwordBytes = toBytes(password);
  const saltBytes = toBytes(salt);
  const hashLength = factory.digestSize;
  const blockCount = Math.ceil(keyLength / hashLength);
  const out = new Uint8Array(blockCount * hashLength);
  for (let block = 1; block <= blockCount; block++) {
    const firstInput = concatBytes(saltBytes, u32BEBytes(block));
    let u = hmac(factory, passwordBytes, firstInput);
    const t = cloneBytes(u);
    for (let i = 1; i < iterations; i++) {
      u = hmac(factory, passwordBytes, u);
      for (let j = 0; j < hashLength; j++) {
        t[j] ^= u[j];
      }
    }
    out.set(t, (block - 1) * hashLength);
    wipeBytes(t);
    wipeBytes(u);
  }
  return out.slice(0, keyLength);
}
export function pbkdf2Sha256(password, salt, iterations, keyLength) {
  return pbkdf2(sha256Factory, password, salt, iterations, keyLength);
}
export function pbkdf2Sha512(password, salt, iterations, keyLength) {
  return pbkdf2(sha512Factory, password, salt, iterations, keyLength);
}
export function hkdfExtract(factory, salt, inputKeyMaterial) {
  const actualSalt = salt && salt.length > 0 ? salt : new Uint8Array(factory.digestSize);
  return hmac(factory, actualSalt, inputKeyMaterial);
}
export function hkdfExpand(factory, pseudoRandomKey, info, length) {
  if (length > 255 * factory.digestSize) {
    throw new Error("hkdf output too long");
  }
  const infoBytes = info ? toBytes(info) : new Uint8Array(0);
  const out = [];
  let previous = new Uint8Array(0);
  let counter = 1;
  let produced = 0;
  while (produced < length) {
    const input = concatBytes(previous, infoBytes, Uint8Array.from([counter]));
    previous = hmac(factory, pseudoRandomKey, input);
    for (let i = 0; i < previous.length && produced < length; i++) {
      out.push(previous[i]);
      produced++;
    }
    counter++;
  }
  return Uint8Array.from(out);
}
export function hkdf(factory, inputKeyMaterial, salt, info, length) {
  const prk = hkdfExtract(factory, salt, inputKeyMaterial);
  return hkdfExpand(factory, prk, info, length);
}
export function hkdfSha256(inputKeyMaterial, salt, info, length) {
  return hkdf(sha256Factory, inputKeyMaterial, salt, info, length);
}
function salsaQuarterRound(y0, y1, y2, y3, out, offset) {
  let z1 = y1 ^ rotateLeft32((y0 + y3) >>> 0, 7);
  let z2 = y2 ^ rotateLeft32((z1 + y0) >>> 0, 9);
  let z3 = y3 ^ rotateLeft32((z2 + z1) >>> 0, 13);
  let z0 = y0 ^ rotateLeft32((z3 + z2) >>> 0, 18);
  out[offset] = z0 >>> 0;
  out[offset + 1] = z1 >>> 0;
  out[offset + 2] = z2 >>> 0;
  out[offset + 3] = z3 >>> 0;
}
export function salsa208Core(input) {
  assertBytes(input, "input");
  if (input.length !== 64) {
    throw new Error("salsa20/8 core needs 64 bytes");
  }
  const x = new Array(16);
  const original = new Array(16);
  for (let i = 0; i < 16; i++) {
    x[i] = readU32LE(input, i * 4);
    original[i] = x[i];
  }
  const tmp = new Array(4);
  for (let round = 0; round < 8; round += 2) {
    salsaQuarterRound(x[0], x[4], x[8], x[12], tmp, 0);
    x[0] = tmp[0];
    x[4] = tmp[1];
    x[8] = tmp[2];
    x[12] = tmp[3];
    salsaQuarterRound(x[5], x[9], x[13], x[1], tmp, 0);
    x[5] = tmp[0];
    x[9] = tmp[1];
    x[13] = tmp[2];
    x[1] = tmp[3];
    salsaQuarterRound(x[10], x[14], x[2], x[6], tmp, 0);
    x[10] = tmp[0];
    x[14] = tmp[1];
    x[2] = tmp[2];
    x[6] = tmp[3];
    salsaQuarterRound(x[15], x[3], x[7], x[11], tmp, 0);
    x[15] = tmp[0];
    x[3] = tmp[1];
    x[7] = tmp[2];
    x[11] = tmp[3];
    salsaQuarterRound(x[0], x[1], x[2], x[3], tmp, 0);
    x[0] = tmp[0];
    x[1] = tmp[1];
    x[2] = tmp[2];
    x[3] = tmp[3];
    salsaQuarterRound(x[5], x[6], x[7], x[4], tmp, 0);
    x[5] = tmp[0];
    x[6] = tmp[1];
    x[7] = tmp[2];
    x[4] = tmp[3];
    salsaQuarterRound(x[10], x[11], x[8], x[9], tmp, 0);
    x[10] = tmp[0];
    x[11] = tmp[1];
    x[8] = tmp[2];
    x[9] = tmp[3];
    salsaQuarterRound(x[15], x[12], x[13], x[14], tmp, 0);
    x[15] = tmp[0];
    x[12] = tmp[1];
    x[13] = tmp[2];
    x[14] = tmp[3];
  }
  const out = new Uint8Array(64);
  for (let i = 0; i < 16; i++) {
    writeU32LE(out, i * 4, (x[i] + original[i]) >>> 0);
  }
  return out;
}
export function scryptBlockMix(input, r) {
  const blockSize = 64;
  const blocks = 2 * r;
  if (input.length !== blocks * blockSize) {
    throw new Error("blockMix input size mismatch");
  }
  let x = input.slice((blocks - 1) * blockSize, blocks * blockSize);
  const y = new Array(blocks);
  for (let i = 0; i < blocks; i++) {
    const block = input.slice(i * blockSize, (i + 1) * blockSize);
    x = salsa208Core(xorBytes(x, block));
    y[i] = cloneBytes(x);
  }
  const out = new Uint8Array(input.length);
  let offset = 0;
  for (let i = 0; i < blocks; i += 2) {
    out.set(y[i], offset);
    offset += blockSize;
  }
  for (let i = 1; i < blocks; i += 2) {
    out.set(y[i], offset);
    offset += blockSize;
  }
  return out;
}
export function scryptIntegerify(input, r) {
  const lastBlockOffset = (2 * r - 1) * 64;
  const low = readU32LE(input, lastBlockOffset);
  const high = readU32LE(input, lastBlockOffset + 4);
  return BigInt(low) | (BigInt(high) << 32n);
}
export function scryptROMix(input, n, r) {
  let x = cloneBytes(input);
  const v = [];
  for (let i = 0; i < n; i++) {
    v.push(cloneBytes(x));
    x = scryptBlockMix(x, r);
  }
  for (let i = 0; i < n; i++) {
    const j = Number(scryptIntegerify(x, r) % BigInt(n));
    x = scryptBlockMix(xorBytes(x, v[j]), r);
  }
  return x;
}
export function scryptLite(password, salt, options) {
  const opts = options || {};
  const n = opts.N === undefined ? 1024 : opts.N;
  const r = opts.r === undefined ? 8 : opts.r;
  const p = opts.p === undefined ? 1 : opts.p;
  const keyLength = opts.keyLength === undefined ? 32 : opts.keyLength;
  if (!Number.isInteger(n) || n < 2 || (n & (n - 1)) !== 0) {
    throw new Error("scrypt-lite N must be a power of two above 1");
  }
  if (!Number.isInteger(r) || r < 1 || r > 32) {
    throw new Error("scrypt-lite r out of range");
  }
  if (!Number.isInteger(p) || p < 1 || p > 16) {
    throw new Error("scrypt-lite p out of range");
  }
  const blockBytes = 128 * r;
  const initial = pbkdf2Sha256(password, salt, 1, p * blockBytes);
  const mixed = new Uint8Array(initial.length);
  for (let i = 0; i < p; i++) {
    const chunk = initial.slice(i * blockBytes, (i + 1) * blockBytes);
    const result = scryptROMix(chunk, n, r);
    mixed.set(result, i * blockBytes);
  }
  return pbkdf2Sha256(password, mixed, 1, keyLength);
}
export function argon2LiteEducational(password, salt, options) {
  const opts = options || {};
  const memoryBlocks = opts.memoryBlocks === undefined ? 64 : opts.memoryBlocks;
  const passes = opts.passes === undefined ? 3 : opts.passes;
  const lanes = opts.lanes === undefined ? 1 : opts.lanes;
  const keyLength = opts.keyLength === undefined ? 32 : opts.keyLength;
  if (!Number.isInteger(memoryBlocks) || memoryBlocks < 8 || memoryBlocks > 65536) {
    throw new Error("argon2-lite memoryBlocks out of range");
  }
  if (!Number.isInteger(passes) || passes < 1 || passes > 16) {
    throw new Error("argon2-lite passes out of range");
  }
  if (!Number.isInteger(lanes) || lanes < 1 || lanes > 8) {
    throw new Error("argon2-lite lanes out of range");
  }
  const passwordBytes = toBytes(password);
  const saltBytes = toBytes(salt);
  const seedInput = concatBytes(passwordBytes, saltBytes, u32BEBytes(memoryBlocks), u32BEBytes(passes), u32BEBytes(lanes), u32BEBytes(keyLength));
  let seed = sha512(seedInput);
  const blocks = [];
  for (let lane = 0; lane < lanes; lane++) {
    blocks.push([]);
    for (let i = 0; i < memoryBlocks; i++) {
      blocks[lane].push(new Uint8Array(64));
    }
  }
  for (let lane = 0; lane < lanes; lane++) {
    blocks[lane][0] = sha512(concatBytes(seed, u32BEBytes(lane), u32BEBytes(0)));
    blocks[lane][1] = sha512(concatBytes(blocks[lane][0], u32BEBytes(lane), u32BEBytes(1)));
  }
  for (let pass = 0; pass < passes; pass++) {
    for (let lane = 0; lane < lanes; lane++) {
      for (let i = 2; i < memoryBlocks; i++) {
        const previous = blocks[lane][i - 1];
        const referenceIndex = (previous[0] | (previous[1] << 8)) % i;
        const referenceLane = previous[2] % lanes;
        const reference = blocks[referenceLane][referenceIndex];
        const mixed = xorBytes(previous, reference);
        const hashed = sha512(concatBytes(mixed, u32BEBytes(pass), u32BEBytes(lane), u32BEBytes(i)));
        if (pass === 0) {
          blocks[lane][i] = hashed;
        } else {
          blocks[lane][i] = xorBytes(blocks[lane][i], hashed);
        }
      }
    }
  }
  let finalBlock = blocks[0][memoryBlocks - 1];
  for (let lane = 1; lane < lanes; lane++) {
    finalBlock = xorBytes(finalBlock, blocks[lane][memoryBlocks - 1]);
  }
  const expanded = [];
  let counter = 0;
  let produced = 0;
  while (produced < keyLength) {
    const chunk = sha512(concatBytes(finalBlock, u32BEBytes(counter)));
    for (let i = 0; i < chunk.length && produced < keyLength; i++) {
      expanded.push(chunk[i]);
      produced++;
    }
    counter++;
  }
  wipeBytes(seed);
  return Uint8Array.from(expanded);
}
export function deriveMasterKey(password, salt, options) {
  const opts = options || {};
  const method = opts.method || "scrypt-lite";
  if (method === "pbkdf2-sha256") {
    return pbkdf2Sha256(password, salt, opts.iterations || 100000, 32);
  }
  if (method === "pbkdf2-sha512") {
    return pbkdf2Sha512(password, salt, opts.iterations || 50000, 32);
  }
  if (method === "argon2-lite") {
    return argon2LiteEducational(password, salt, opts);
  }
  if (method === "scrypt-lite") {
    return scryptLite(password, salt, opts);
  }
  throw new Error("unknown kdf method: " + method);
}
export function kdfParametersAreSane(params) {
  if (!params || typeof params !== "object") {
    return false;
  }
  if (params.method === "scrypt-lite") {
    return params.N >= 1024 && params.r >= 8 && params.p >= 1;
  }
  if (params.method === "pbkdf2-sha256") {
    return params.iterations >= 100000;
  }
  if (params.method === "argon2-lite") {
    return params.memoryBlocks >= 64 && params.passes >= 3;
  }
  return false;
}
export function estimateKdfCost(params) {
  if (params.method === "scrypt-lite") {
    return params.N * params.r * params.p;
  }
  if (params.method === "argon2-lite") {
    return params.memoryBlocks * params.passes * (params.lanes || 1) * 64;
  }
  return params.iterations || 0;
}
export { sha256, sha512 };
