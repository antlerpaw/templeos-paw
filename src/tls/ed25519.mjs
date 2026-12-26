import {
  assertBytes,
  assertLength,
  bigIntToBytesLE,
  bytesToBigIntLE,
  cloneBytes,
  concatBytes,
  fail,
} from "./bytes.mjs";
import { PrimeField, modPow } from "./field.mjs";
import { sha512 } from "./hash.mjs";
import { asRandomSource } from "./random.mjs";

export const ED25519_P = (1n << 255n) - 19n;
export const ED25519_L = (1n << 252n) + 27742317777372353535851937790883648493n;
const field = new PrimeField(ED25519_P, "ed25519 field");
export const ED25519_D = field.neg(field.div(121665n, 121666n));
export const ED25519_I = modPow(2n, (ED25519_P - 1n) / 4n, ED25519_P);
function recoverX(y) {
  const yy = field.square(y);
  const numerator = field.sub(yy, 1n);
  const denominator = field.add(field.mul(ED25519_D, yy), 1n);
  const xx = field.div(numerator, denominator);
  let x = modPow(xx, (ED25519_P + 3n) / 8n, ED25519_P);
  if (field.sub(field.square(x), xx) !== 0n) {
    x = field.mul(x, ED25519_I);
  }
  if (field.sub(field.square(x), xx) !== 0n) {
    fail("ed25519 point decoding failed, no square root");
  }
  return x;
}
export class Ed25519Point {
  constructor(x, y, z, t) {
    this.x = field.normalize(x);
    this.y = field.normalize(y);
    this.z = field.normalize(z);
    this.t = field.normalize(t);
  }
  static identity() {
    return new Ed25519Point(0n, 1n, 1n, 0n);
  }
  static fromAffine(x, y) {
    return new Ed25519Point(x, y, 1n, field.mul(x, y));
  }
  static base() {
    const y = field.div(4n, 5n);
    let x = recoverX(y);
    if ((x & 1n) !== 0n) {
      x = field.neg(x);
    }
    return Ed25519Point.fromAffine(x, y);
  }
  toAffine() {
    if (this.z === 0n) {
      fail("ed25519 point has zero z coordinate");
    }
    const zInv = field.inv(this.z);
    return {
      x: field.mul(this.x, zInv),
      y: field.mul(this.y, zInv),
    };
  }
  isIdentity() {
    const affine = this.toAffine();
    return affine.x === 0n && affine.y === 1n;
  }
  neg() {
    return new Ed25519Point(field.neg(this.x), this.y, this.z, field.neg(this.t));
  }
  add(other) {
    const a = field.mul(field.sub(this.y, this.x), field.sub(other.y, other.x));
    const b = field.mul(field.add(this.y, this.x), field.add(other.y, other.x));
    const c = field.mul(field.mul(2n, ED25519_D), field.mul(this.t, other.t));
    const d = field.mul(2n, field.mul(this.z, other.z));
    const e = field.sub(b, a);
    const f = field.sub(d, c);
    const g = field.add(d, c);
    const h = field.add(b, a);
    return new Ed25519Point(
      field.mul(e, f),
      field.mul(g, h),
      field.mul(f, g),
      field.mul(e, h),
    );
  }
  double() {
    const a = field.square(this.x);
    const b = field.square(this.y);
    const c = field.mul(2n, field.square(this.z));
    const d = field.neg(a);
    const xySum = field.add(this.x, this.y);
    const e = field.sub(field.sub(field.square(xySum), a), b);
    const g = field.add(d, b);
    const f = field.sub(g, c);
    const h = field.sub(d, b);
    return new Ed25519Point(
      field.mul(e, f),
      field.mul(g, h),
      field.mul(f, g),
      field.mul(e, h),
    );
  }
  subtract(other) {
    return this.add(other.neg());
  }
  scalarMultiply(scalar) {
    if (typeof scalar !== "bigint" || scalar < 0n) {
      fail("ed25519 scalar must be a non-negative bigint");
    }
    let result = Ed25519Point.identity();
    let addend = this;
    let rest = scalar;
    while (rest > 0n) {
      if ((rest & 1n) === 1n) {
        result = result.add(addend);
      }
      rest >>= 1n;
      if (rest > 0n) {
        addend = addend.double();
      }
    }
    return result;
  }
  equals(other) {
    const leftX = field.mul(this.x, other.z);
    const rightX = field.mul(other.x, this.z);
    const leftY = field.mul(this.y, other.z);
    const rightY = field.mul(other.y, this.z);
    return leftX === rightX && leftY === rightY;
  }
  isOnCurve() {
    const affine = this.toAffine();
    const xx = field.square(affine.x);
    const yy = field.square(affine.y);
    const left = field.add(field.neg(xx), yy);
    const right = field.add(1n, field.mul(ED25519_D, field.mul(xx, yy)));
    return left === right;
  }
  encode() {
    const affine = this.toAffine();
    const out = bigIntToBytesLE(affine.y, 32);
    if ((affine.x & 1n) === 1n) {
      out[31] |= 128;
    }
    return out;
  }
  static decode(bytes) {
    assertLength(bytes, 32, "ed25519 point");
    const signBit = (bytes[31] >> 7) & 1;
    const masked = cloneBytes(bytes);
    masked[31] &= 127;
    const y = bytesToBigIntLE(masked);
    if (y >= ED25519_P) {
      fail("ed25519 y coordinate is not canonical");
    }
    let x = recoverX(y);
    if (x === 0n && signBit === 1) {
      fail("ed25519 encoding has zero x with sign bit set");
    }
    if (Number(x & 1n) !== signBit) {
      x = field.neg(x);
    }
    const point = Ed25519Point.fromAffine(x, y);
    if (!point.isOnCurve()) {
      fail("decoded ed25519 point is not on curve");
    }
    return point;
  }
}
export function ed25519BasePoint() {
  return Ed25519Point.base();
}
function clampEd25519Hash(hashBytes) {
  assertLength(hashBytes, 64, "ed25519 hash");
  const aBytes = cloneBytes(hashBytes.subarray(0, 32));
  aBytes[0] &= 248;
  aBytes[31] &= 63;
  aBytes[31] |= 64;
  return bytesToBigIntLE(aBytes);
}
function hashToScalar(parts) {
  const digest = sha512(concatBytes(parts));
  return bytesToBigIntLE(digest) % ED25519_L;
}
export function ed25519PublicKeyFromSeed(seed) {
  assertLength(seed, 32, "ed25519 seed");
  const hash = sha512(seed);
  const scalar = clampEd25519Hash(hash);
  return Ed25519Point.base().scalarMultiply(scalar).encode();
}
export function generateEd25519KeyPair(randomSource = undefined) {
  const source = asRandomSource(randomSource);
  const seed = source.bytes(32);
  const publicKey = ed25519PublicKeyFromSeed(seed);
  return { seed, privateKey: cloneBytes(seed), publicKey };
}
export function ed25519Sign(seed, message) {
  assertLength(seed, 32, "ed25519 seed");
  assertBytes(message, "message");
  const hash = sha512(seed);
  const scalar = clampEd25519Hash(hash);
  const prefix = hash.subarray(32, 64);
  const publicKey = Ed25519Point.base().scalarMultiply(scalar).encode();
  const r = hashToScalar([prefix, message]);
  const rPoint = Ed25519Point.base().scalarMultiply(r);
  const rEncoded = rPoint.encode();
  const k = hashToScalar([rEncoded, publicKey, message]);
  const s = (r + k * scalar) % ED25519_L;
  const sEncoded = bigIntToBytesLE(s, 32);
  return concatBytes([rEncoded, sEncoded]);
}
export function ed25519Verify(publicKey, message, signature) {
  assertLength(publicKey, 32, "ed25519 public key");
  assertBytes(message, "message");
  assertLength(signature, 64, "ed25519 signature");
  const rEncoded = signature.subarray(0, 32);
  const s = bytesToBigIntLE(signature.subarray(32, 64));
  if (s >= ED25519_L) {
    return false;
  }
  let aPoint;
  let rPoint;
  try {
    aPoint = Ed25519Point.decode(publicKey);
    rPoint = Ed25519Point.decode(rEncoded);
  } catch {
    return false;
  }
  if (aPoint.isIdentity()) {
    return false;
  }
  const k = hashToScalar([rEncoded, publicKey, message]);
  const left = Ed25519Point.base().scalarMultiply(s);
  const right = rPoint.add(aPoint.scalarMultiply(k));
  return left.equals(right);
}
export function ed25519VerifyStrict(publicKey, message, signature) {
  if (!ed25519Verify(publicKey, message, signature)) {
    return false;
  }
  const aPoint = Ed25519Point.decode(publicKey);
  const smallOrderCheck = aPoint.scalarMultiply(8n);
  if (smallOrderCheck.isIdentity()) {
    return false;
  }
  const rPoint = Ed25519Point.decode(signature.subarray(0, 32));
  const rSmallOrderCheck = rPoint.scalarMultiply(8n);
  if (rSmallOrderCheck.isIdentity() && !rPoint.isIdentity()) {
    return false;
  }
  return true;
}
export class Ed25519KeyPair {
  constructor(seed) {
    assertLength(seed, 32, "ed25519 seed");
    this.seed = cloneBytes(seed);
    this.publicKey = ed25519PublicKeyFromSeed(this.seed);
  }
  static generate(randomSource = undefined) {
    const pair = generateEd25519KeyPair(randomSource);
    return new Ed25519KeyPair(pair.seed);
  }
  sign(message) {
    return ed25519Sign(this.seed, message);
  }
  verify(message, signature) {
    return ed25519Verify(this.publicKey, message, signature);
  }
  exportSeed() {
    return cloneBytes(this.seed);
  }
  exportPublicKey() {
    return cloneBytes(this.publicKey);
  }
  destroy() {
    this.seed.fill(0);
  }
}
