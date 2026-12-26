import {
  assertBytes,
  assertLength,
  bigIntToBytesLE,
  bytesToBigIntLE,
  cloneBytes,
  constantTimeEqual,
  fail,
  isAllZero,
} from "./bytes.mjs";
import { PrimeField } from "./field.mjs";
import { asRandomSource } from "./random.mjs";

export const X25519_P = (1n << 255n) - 19n;
export const X25519_A24 = 121665n;
export const X25519_BASE_POINT = (() => {
  const out = new Uint8Array(32);
  out[0] = 9;
  return out;
})();
const field = new PrimeField(X25519_P, "x25519 field");
export function clampX25519Scalar(scalarBytes) {
  assertLength(scalarBytes, 32, "scalar");
  const clamped = cloneBytes(scalarBytes);
  clamped[0] &= 248;
  clamped[31] &= 127;
  clamped[31] |= 64;
  return clamped;
}
export function decodeUCoordinate(uBytes) {
  assertLength(uBytes, 32, "u coordinate");
  const masked = cloneBytes(uBytes);
  masked[31] &= 127;
  return bytesToBigIntLE(masked) % X25519_P;
}
export function encodeUCoordinate(u) {
  return bigIntToBytesLE(field.normalize(u), 32);
}
function conditionalSwap(swap, a, b) {
  if (swap === 1) {
    return [b, a];
  }
  if (swap === 0) {
    return [a, b];
  }
  fail("conditional swap flag must be 0 or 1");
}
export function x25519(scalarBytes, uBytes) {
  assertLength(scalarBytes, 32, "scalar");
  assertLength(uBytes, 32, "u coordinate");
  const clamped = clampX25519Scalar(scalarBytes);
  const scalar = bytesToBigIntLE(clamped);
  const x1 = decodeUCoordinate(uBytes);
  let x2 = 1n;
  let z2 = 0n;
  let x3 = x1;
  let z3 = 1n;
  let swap = 0;
  for (let bitIndex = 254; bitIndex >= 0; bitIndex--) {
    const bit = Number((scalar >> BigInt(bitIndex)) & 1n);
    swap ^= bit;
    const swappedX = conditionalSwap(swap, x2, x3);
    x2 = swappedX[0];
    x3 = swappedX[1];
    const swappedZ = conditionalSwap(swap, z2, z3);
    z2 = swappedZ[0];
    z3 = swappedZ[1];
    swap = bit;
    const a = field.add(x2, z2);
    const aa = field.square(a);
    const b = field.sub(x2, z2);
    const bb = field.square(b);
    const e = field.sub(aa, bb);
    const c = field.add(x3, z3);
    const d = field.sub(x3, z3);
    const da = field.mul(d, a);
    const cb = field.mul(c, b);
    const sumDaCb = field.add(da, cb);
    const diffDaCb = field.sub(da, cb);
    x3 = field.square(sumDaCb);
    z3 = field.mul(x1, field.square(diffDaCb));
    x2 = field.mul(aa, bb);
    const a24e = field.mul(X25519_A24, e);
    z2 = field.mul(e, field.add(aa, a24e));
  }
  const finalX = conditionalSwap(swap, x2, x3);
  x2 = finalX[0];
  x3 = finalX[1];
  const finalZ = conditionalSwap(swap, z2, z3);
  z2 = finalZ[0];
  z3 = finalZ[1];
  if (z2 === 0n) {
    return new Uint8Array(32);
  }
  const result = field.mul(x2, field.inv(z2));
  return encodeUCoordinate(result);
}
export function x25519Base(scalarBytes) {
  return x25519(scalarBytes, X25519_BASE_POINT);
}
export function generateX25519KeyPair(randomSource = undefined) {
  const source = asRandomSource(randomSource);
  const privateKey = source.bytes(32);
  const publicKey = x25519Base(privateKey);
  if (isAllZero(publicKey)) {
    fail("generated x25519 public key is all zero");
  }
  return { privateKey, publicKey };
}
export function x25519SharedSecret(privateKey, peerPublicKey) {
  assertLength(privateKey, 32, "private key");
  assertLength(peerPublicKey, 32, "peer public key");
  const shared = x25519(privateKey, peerPublicKey);
  if (isAllZero(shared)) {
    fail("x25519 shared secret is all zero, peer key is low order", 47);
  }
  return shared;
}
export function isLowOrderX25519Point(uBytes) {
  assertLength(uBytes, 32, "u coordinate");
  const probe = new Uint8Array(32);
  probe[0] = 0x40;
  const result = x25519(probe, uBytes);
  return isAllZero(result);
}
export function validateX25519PublicKey(publicKey) {
  assertLength(publicKey, 32, "public key");
  if (isAllZero(publicKey)) {
    fail("x25519 public key is all zero", 47);
  }
  if (isLowOrderX25519Point(publicKey)) {
    fail("x25519 public key is a low order point", 47);
  }
  return true;
}
export class X25519KeyPair {
  constructor(privateKey) {
    assertLength(privateKey, 32, "private key");
    this.privateKey = cloneBytes(privateKey);
    this.publicKey = x25519Base(this.privateKey);
  }
  static generate(randomSource = undefined) {
    const pair = generateX25519KeyPair(randomSource);
    const instance = new X25519KeyPair(pair.privateKey);
    if (!constantTimeEqual(instance.publicKey, pair.publicKey)) {
      fail("x25519 key pair derivation mismatch");
    }
    return instance;
  }
  static fromPrivateKey(privateKey) {
    return new X25519KeyPair(privateKey);
  }
  deriveSharedSecret(peerPublicKey) {
    return x25519SharedSecret(this.privateKey, peerPublicKey);
  }
  exportPrivateKey() {
    return cloneBytes(this.privateKey);
  }
  exportPublicKey() {
    return cloneBytes(this.publicKey);
  }
  destroy() {
    this.privateKey.fill(0);
  }
}
export function x25519KeyExchangeTestVectorCheck(scalarHexBytes, uHexBytes, expectedBytes) {
  const actual = x25519(scalarHexBytes, uHexBytes);
  assertBytes(expectedBytes, "expected");
  return constantTimeEqual(actual, expectedBytes);
}
