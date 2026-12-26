import {
  assertBytes,
  assertLength,
  bigIntToBytesBE,
  bytesToBigIntBE,
  cloneBytes,
  concatBytes,
  fail,
} from "./bytes.mjs";
import { PrimeField, modInv, modPow } from "./field.mjs";
import { hmacSha256, sha256 } from "./hash.mjs";
import { asRandomSource } from "./random.mjs";

export const P256_P = (1n << 256n) - (1n << 224n) + (1n << 192n) + (1n << 96n) - 1n;
export const P256_A = P256_P - 3n;
export const P256_B = 0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604bn;
export const P256_GX = 0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296n;
export const P256_GY = 0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5n;
export const P256_N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
const field = new PrimeField(P256_P, "p256 field");
export class P256Point {
  constructor(x, y, infinity = false) {
    this.infinity = infinity;
    if (infinity) {
      this.x = 0n;
      this.y = 0n;
    } else {
      this.x = field.normalize(x);
      this.y = field.normalize(y);
    }
  }
  static infinityPoint() {
    return new P256Point(0n, 0n, true);
  }
  static generator() {
    return new P256Point(P256_GX, P256_GY);
  }
  static fromAffine(x, y) {
    const point = new P256Point(x, y);
    if (!point.isOnCurve()) {
      fail("p256 point is not on curve");
    }
    return point;
  }
  isOnCurve() {
    if (this.infinity) {
      return true;
    }
    const left = field.square(this.y);
    const xCubed = field.mul(field.square(this.x), this.x);
    const right = field.add(field.add(xCubed, field.mul(P256_A, this.x)), P256_B);
    return left === right;
  }
  neg() {
    if (this.infinity) {
      return P256Point.infinityPoint();
    }
    return new P256Point(this.x, field.neg(this.y));
  }
  equals(other) {
    if (this.infinity || other.infinity) {
      return this.infinity === other.infinity;
    }
    return this.x === other.x && this.y === other.y;
  }
  double() {
    if (this.infinity) {
      return P256Point.infinityPoint();
    }
    if (this.y === 0n) {
      return P256Point.infinityPoint();
    }
    const xx = field.square(this.x);
    const numerator = field.add(field.mul(3n, xx), P256_A);
    const denominator = field.mul(2n, this.y);
    const slope = field.div(numerator, denominator);
    const x3 = field.sub(field.sub(field.square(slope), this.x), this.x);
    const y3 = field.sub(field.mul(slope, field.sub(this.x, x3)), this.y);
    return new P256Point(x3, y3);
  }
  add(other) {
    if (this.infinity) {
      return new P256Point(other.x, other.y, other.infinity);
    }
    if (other.infinity) {
      return new P256Point(this.x, this.y, false);
    }
    if (this.x === other.x) {
      if (field.add(this.y, other.y) === 0n) {
        return P256Point.infinityPoint();
      }
      return this.double();
    }
    const slope = field.div(field.sub(other.y, this.y), field.sub(other.x, this.x));
    const x3 = field.sub(field.sub(field.square(slope), this.x), other.x);
    const y3 = field.sub(field.mul(slope, field.sub(this.x, x3)), this.y);
    return new P256Point(x3, y3);
  }
  subtract(other) {
    return this.add(other.neg());
  }
  scalarMultiply(scalar) {
    if (typeof scalar !== "bigint" || scalar < 0n) {
      fail("p256 scalar must be a non-negative bigint");
    }
    let result = P256Point.infinityPoint();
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
  encodeUncompressed() {
    if (this.infinity) {
      fail("cannot encode p256 point at infinity");
    }
    return concatBytes([
      Uint8Array.of(4),
      bigIntToBytesBE(this.x, 32),
      bigIntToBytesBE(this.y, 32),
    ]);
  }
  encodeCompressed() {
    if (this.infinity) {
      fail("cannot encode p256 point at infinity");
    }
    const prefix = (this.y & 1n) === 1n ? 3 : 2;
    return concatBytes([Uint8Array.of(prefix), bigIntToBytesBE(this.x, 32)]);
  }
  static decode(bytes) {
    assertBytes(bytes, "p256 point");
    if (bytes.length === 65 && bytes[0] === 4) {
      const x = bytesToBigIntBE(bytes.subarray(1, 33));
      const y = bytesToBigIntBE(bytes.subarray(33, 65));
      if (x >= P256_P || y >= P256_P) {
        fail("p256 coordinate out of range");
      }
      return P256Point.fromAffine(x, y);
    }
    if (bytes.length === 33 && (bytes[0] === 2 || bytes[0] === 3)) {
      const x = bytesToBigIntBE(bytes.subarray(1, 33));
      if (x >= P256_P) {
        fail("p256 x coordinate out of range");
      }
      const xCubed = field.mul(field.square(x), x);
      const rhs = field.add(field.add(xCubed, field.mul(P256_A, x)), P256_B);
      let y = field.sqrt(rhs);
      const wantOdd = bytes[0] === 3;
      const isOdd = (y & 1n) === 1n;
      if (wantOdd !== isOdd) {
        y = field.neg(y);
      }
      return P256Point.fromAffine(x, y);
    }
    fail("unsupported p256 point encoding");
  }
}
export function validateP256Scalar(scalar) {
  if (typeof scalar !== "bigint") {
    fail("p256 scalar must be a bigint");
  }
  if (scalar <= 0n || scalar >= P256_N) {
    fail("p256 scalar out of range");
  }
  return scalar;
}
export function p256PublicKeyFromPrivate(privateBytes) {
  assertLength(privateBytes, 32, "p256 private key");
  const scalar = validateP256Scalar(bytesToBigIntBE(privateBytes));
  return P256Point.generator().scalarMultiply(scalar).encodeUncompressed();
}
export function generateP256KeyPair(randomSource = undefined) {
  const source = asRandomSource(randomSource);
  while (true) {
    const privateKey = source.bytes(32);
    const scalar = bytesToBigIntBE(privateKey);
    if (scalar > 0n && scalar < P256_N) {
      return { privateKey, publicKey: p256PublicKeyFromPrivate(privateKey) };
    }
  }
}
function bits2int(bytes) {
  const value = bytesToBigIntBE(bytes);
  const bitLength = bytes.length * 8;
  const orderBits = 256;
  if (bitLength > orderBits) {
    return value >> BigInt(bitLength - orderBits);
  }
  return value;
}
function bits2octets(bytes) {
  const z = bits2int(bytes);
  const reduced = z >= P256_N ? z - P256_N : z;
  return bigIntToBytesBE(reduced, 32);
}
export function rfc6979GenerateK(privateBytes, messageHash) {
  assertLength(privateBytes, 32, "p256 private key");
  assertLength(messageHash, 32, "message hash");
  const x = cloneBytes(privateBytes);
  const h1 = bits2octets(messageHash);
  let v = new Uint8Array(32).fill(1);
  let k = new Uint8Array(32);
  k = hmacSha256(k, concatBytes([v, Uint8Array.of(0), x, h1]));
  v = hmacSha256(k, v);
  k = hmacSha256(k, concatBytes([v, Uint8Array.of(1), x, h1]));
  v = hmacSha256(k, v);
  while (true) {
    v = hmacSha256(k, v);
    const candidate = bits2int(v);
    if (candidate >= 1n && candidate < P256_N) {
      return candidate;
    }
    k = hmacSha256(k, concatBytes([v, Uint8Array.of(0)]));
    v = hmacSha256(k, v);
  }
}
export function ecdsaP256SignHash(privateBytes, messageHash) {
  assertLength(privateBytes, 32, "p256 private key");
  assertLength(messageHash, 32, "message hash");
  const d = validateP256Scalar(bytesToBigIntBE(privateBytes));
  const z = bits2int(messageHash);
  let k = rfc6979GenerateK(privateBytes, messageHash);
  while (true) {
    const rPoint = P256Point.generator().scalarMultiply(k);
    const r = rPoint.x % P256_N;
    if (r !== 0n) {
      const kInv = modInv(k, P256_N);
      let s = (kInv * ((z + r * d) % P256_N)) % P256_N;
      if (s !== 0n) {
        if (s > P256_N / 2n) {
          s = P256_N - s;
        }
        return { r, s };
      }
    }
    k = (k + 1n) % P256_N;
    if (k === 0n) {
      k = 1n;
    }
  }
}
export function ecdsaP256Sign(privateBytes, message) {
  assertBytes(message, "message");
  return ecdsaP256SignHash(privateBytes, sha256(message));
}
export function ecdsaP256VerifyHash(publicKeyBytes, messageHash, signature) {
  assertLength(messageHash, 32, "message hash");
  if (!signature || typeof signature.r !== "bigint" || typeof signature.s !== "bigint") {
    fail("ecdsa signature must have bigint r and s");
  }
  const { r, s } = signature;
  if (r <= 0n || r >= P256_N || s <= 0n || s >= P256_N) {
    return false;
  }
  let publicPoint;
  try {
    publicPoint = P256Point.decode(publicKeyBytes);
  } catch {
    return false;
  }
  if (publicPoint.infinity) {
    return false;
  }
  const z = bits2int(messageHash);
  const sInv = modInv(s, P256_N);
  const u1 = (z * sInv) % P256_N;
  const u2 = (r * sInv) % P256_N;
  const point = P256Point.generator().scalarMultiply(u1).add(publicPoint.scalarMultiply(u2));
  if (point.infinity) {
    return false;
  }
  return point.x % P256_N === r;
}
export function ecdsaP256Verify(publicKeyBytes, message, signature) {
  assertBytes(message, "message");
  return ecdsaP256VerifyHash(publicKeyBytes, sha256(message), signature);
}
export function ecdsaSignatureToBytes(signature) {
  if (!signature || typeof signature.r !== "bigint" || typeof signature.s !== "bigint") {
    fail("ecdsa signature must have bigint r and s");
  }
  if (signature.r < 0n || signature.r >= (1n << 256n)) {
    fail("ecdsa r out of range");
  }
  if (signature.s < 0n || signature.s >= (1n << 256n)) {
    fail("ecdsa s out of range");
  }
  return concatBytes([bigIntToBytesBE(signature.r, 32), bigIntToBytesBE(signature.s, 32)]);
}
export function ecdsaSignatureFromBytes(bytes) {
  assertLength(bytes, 64, "ecdsa signature");
  return {
    r: bytesToBigIntBE(bytes.subarray(0, 32)),
    s: bytesToBigIntBE(bytes.subarray(32, 64)),
  };
}
export function ecdhP256(privateBytes, peerPublicKeyBytes) {
  assertLength(privateBytes, 32, "p256 private key");
  const scalar = validateP256Scalar(bytesToBigIntBE(privateBytes));
  const peerPoint = P256Point.decode(peerPublicKeyBytes);
  if (peerPoint.infinity) {
    fail("peer p256 point is infinity");
  }
  const sharedPoint = peerPoint.scalarMultiply(scalar);
  if (sharedPoint.infinity) {
    fail("p256 ecdh produced point at infinity");
  }
  return bigIntToBytesBE(sharedPoint.x, 32);
}
export class P256KeyPair {
  constructor(privateKey) {
    assertLength(privateKey, 32, "p256 private key");
    validateP256Scalar(bytesToBigIntBE(privateKey));
    this.privateKey = cloneBytes(privateKey);
    this.publicKey = p256PublicKeyFromPrivate(this.privateKey);
  }
  static generate(randomSource = undefined) {
    const pair = generateP256KeyPair(randomSource);
    return new P256KeyPair(pair.privateKey);
  }
  sign(message) {
    return ecdsaP256Sign(this.privateKey, message);
  }
  signBytes(message) {
    return ecdsaSignatureToBytes(this.sign(message));
  }
  verify(message, signature) {
    return ecdsaP256Verify(this.publicKey, message, signature);
  }
  deriveSharedSecret(peerPublicKey) {
    return ecdhP256(this.privateKey, peerPublicKey);
  }
  destroy() {
    this.privateKey.fill(0);
  }
}
export function p256OrderCheck() {
  const point = P256Point.generator().scalarMultiply(P256_N);
  return point.infinity;
}
export function p256CofactorCheck(publicKeyBytes) {
  const point = P256Point.decode(publicKeyBytes);
  return point.scalarMultiply(P256_N).infinity;
}
