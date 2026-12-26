import {
  assertBytes,
  bigIntToBytesBE,
  bigIntToBytesLE,
  bytesToBigIntBE,
  bytesToBigIntLE,
  fail,
} from "./bytes.mjs";

export function modNormalize(value, modulus) {
  if (typeof value !== "bigint" || typeof modulus !== "bigint") {
    fail("field values must be bigints");
  }
  if (modulus <= 0n) {
    fail("modulus must be positive");
  }
  const result = value % modulus;
  if (result < 0n) {
    return result + modulus;
  }
  return result;
}
export function modAdd(a, b, modulus) {
  return modNormalize(a + b, modulus);
}
export function modSub(a, b, modulus) {
  return modNormalize(a - b, modulus);
}
export function modMul(a, b, modulus) {
  return modNormalize(a * b, modulus);
}
export function modNeg(a, modulus) {
  const value = modNormalize(a, modulus);
  if (value === 0n) {
    return 0n;
  }
  return modulus - value;
}
export function modPow(base, exponent, modulus) {
  if (typeof exponent !== "bigint") {
    fail("exponent must be a bigint");
  }
  if (exponent < 0n) {
    fail("negative exponent in modPow");
  }
  if (modulus === 1n) {
    return 0n;
  }
  let result = 1n;
  let factor = modNormalize(base, modulus);
  let exp = exponent;
  while (exp > 0n) {
    if ((exp & 1n) === 1n) {
      result = (result * factor) % modulus;
    }
    exp >>= 1n;
    if (exp > 0n) {
      factor = (factor * factor) % modulus;
    }
  }
  return result;
}
export function modInv(value, modulus) {
  const normalized = modNormalize(value, modulus);
  if (normalized === 0n) {
    fail("zero has no modular inverse");
  }
  let oldR = normalized;
  let r = modulus;
  let oldS = 1n;
  let s = 0n;
  while (r !== 0n) {
    const quotient = oldR / r;
    const nextR = oldR - quotient * r;
    oldR = r;
    r = nextR;
    const nextS = oldS - quotient * s;
    oldS = s;
    s = nextS;
  }
  if (oldR !== 1n) {
    fail("value is not invertible modulo modulus");
  }
  return modNormalize(oldS, modulus);
}
export function modDiv(a, b, modulus) {
  return modMul(a, modInv(b, modulus), modulus);
}
export function modSqrtPrime(value, prime) {
  const normalized = modNormalize(value, prime);
  if (normalized === 0n) {
    return 0n;
  }
  if (prime % 4n === 3n) {
    const root = modPow(normalized, (prime + 1n) / 4n, prime);
    if ((root * root) % prime !== normalized) {
      fail("value is not a quadratic residue");
    }
    return root;
  }
  if (modPow(normalized, (prime - 1n) / 2n, prime) !== 1n) {
    fail("value is not a quadratic residue");
  }
  let q = prime - 1n;
  let s = 0n;
  while ((q & 1n) === 0n) {
    q >>= 1n;
    s += 1n;
  }
  let z = 2n;
  while (modPow(z, (prime - 1n) / 2n, prime) !== prime - 1n) {
    z += 1n;
  }
  let m = s;
  let c = modPow(z, q, prime);
  let t = modPow(normalized, q, prime);
  let r = modPow(normalized, (q + 1n) / 2n, prime);
  while (t !== 1n) {
    let i = 1n;
    let tSquared = (t * t) % prime;
    while (i < m) {
      if (tSquared === 1n) {
        break;
      }
      tSquared = (tSquared * tSquared) % prime;
      i += 1n;
    }
    if (i >= m) {
      fail("tonelli-shanks failed to find square root");
    }
    const exponent = 1n << (m - i - 1n);
    const b = modPow(c, exponent, prime);
    m = i;
    c = (b * b) % prime;
    t = (t * c) % prime;
    r = (r * b) % prime;
  }
  if ((r * r) % prime !== normalized) {
    fail("square root verification failed");
  }
  return r;
}
export function legendreSymbol(value, prime) {
  const normalized = modNormalize(value, prime);
  if (normalized === 0n) {
    return 0;
  }
  const result = modPow(normalized, (prime - 1n) / 2n, prime);
  if (result === 1n) {
    return 1;
  }
  if (result === prime - 1n) {
    return -1;
  }
  fail("legendre symbol computation failed, modulus may not be prime");
}
export function isQuadraticResidue(value, prime) {
  return legendreSymbol(value, prime) !== -1;
}
export function gcdBigInt(a, b) {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) {
    const rest = x % y;
    x = y;
    y = rest;
  }
  return x;
}
export function extendedGcd(a, b) {
  let oldR = a;
  let r = b;
  let oldS = 1n;
  let s = 0n;
  let oldT = 0n;
  let t = 1n;
  while (r !== 0n) {
    const quotient = oldR / r;
    const nextR = oldR - quotient * r;
    oldR = r;
    r = nextR;
    const nextS = oldS - quotient * s;
    oldS = s;
    s = nextS;
    const nextT = oldT - quotient * t;
    oldT = t;
    t = nextT;
  }
  return { gcd: oldR, x: oldS, y: oldT };
}
export function isProbablyPrime(value, bases = [2n, 3n, 5n, 7n, 11n, 13n, 17n, 19n, 23n, 29n]) {
  if (typeof value !== "bigint") {
    fail("primality input must be a bigint");
  }
  if (value < 2n) {
    return false;
  }
  const smallPrimes = [2n, 3n, 5n, 7n, 11n, 13n, 17n, 19n, 23n, 29n, 31n, 37n];
  for (const prime of smallPrimes) {
    if (value === prime) {
      return true;
    }
    if (value % prime === 0n) {
      return false;
    }
  }
  let d = value - 1n;
  let r = 0n;
  while ((d & 1n) === 0n) {
    d >>= 1n;
    r += 1n;
  }
  for (const base of bases) {
    if (base % value === 0n) {
      continue;
    }
    let x = modPow(base, d, value);
    if (x === 1n || x === value - 1n) {
      continue;
    }
    let composite = true;
    for (let i = 1n; i < r; i++) {
      x = (x * x) % value;
      if (x === value - 1n) {
        composite = false;
        break;
      }
    }
    if (composite) {
      return false;
    }
  }
  return true;
}
export class PrimeField {
  constructor(prime, name = "field") {
    if (typeof prime !== "bigint" || prime <= 2n) {
      fail("prime field modulus must be a bigint above 2");
    }
    this.p = prime;
    this.name = name;
    this.byteLength = Math.ceil(prime.toString(2).length / 8);
  }
  normalize(value) {
    return modNormalize(value, this.p);
  }
  add(a, b) {
    return modAdd(a, b, this.p);
  }
  sub(a, b) {
    return modSub(a, b, this.p);
  }
  mul(a, b) {
    return modMul(a, b, this.p);
  }
  neg(a) {
    return modNeg(a, this.p);
  }
  inv(a) {
    return modInv(a, this.p);
  }
  div(a, b) {
    return modDiv(a, b, this.p);
  }
  pow(a, exponent) {
    return modPow(a, exponent, this.p);
  }
  square(a) {
    const value = this.normalize(a);
    return (value * value) % this.p;
  }
  sqrt(a) {
    return modSqrtPrime(a, this.p);
  }
  equals(a, b) {
    return this.normalize(a) === this.normalize(b);
  }
  isZero(a) {
    return this.normalize(a) === 0n;
  }
  isOne(a) {
    return this.normalize(a) === 1n;
  }
  fromBytesBE(bytes) {
    assertBytes(bytes, "bytes");
    const value = bytesToBigIntBE(bytes);
    if (value >= this.p) {
      fail(`${this.name} element encoding is not canonical`);
    }
    return value;
  }
  fromBytesLE(bytes) {
    assertBytes(bytes, "bytes");
    const value = bytesToBigIntLE(bytes);
    if (value >= this.p) {
      fail(`${this.name} element encoding is not canonical`);
    }
    return value;
  }
  fromBytesBEReduced(bytes) {
    assertBytes(bytes, "bytes");
    return bytesToBigIntBE(bytes) % this.p;
  }
  toBytesBE(value, length = this.byteLength) {
    return bigIntToBytesBE(this.normalize(value), length);
  }
  toBytesLE(value, length = this.byteLength) {
    return bigIntToBytesLE(this.normalize(value), length);
  }
}
export function scalarMultiplyDoubleAndAdd(scalar, base, identity, addFn, doubleFn) {
  if (typeof scalar !== "bigint" || scalar < 0n) {
    fail("scalar must be a non-negative bigint");
  }
  let result = identity;
  let addend = base;
  let rest = scalar;
  while (rest > 0n) {
    if ((rest & 1n) === 1n) {
      result = addFn(result, addend);
    }
    rest >>= 1n;
    if (rest > 0n) {
      addend = doubleFn(addend);
    }
  }
  return result;
}
export function windowedScalarMultiply(scalar, base, identity, addFn, doubleFn, windowSize = 4) {
  if (typeof scalar !== "bigint" || scalar < 0n) {
    fail("scalar must be a non-negative bigint");
  }
  if (!Number.isSafeInteger(windowSize) || windowSize < 1 || windowSize > 8) {
    fail("window size must be between 1 and 8");
  }
  const tableSize = 1 << windowSize;
  const table = new Array(tableSize);
  table[0] = identity;
  if (tableSize > 1) {
    table[1] = base;
  }
  for (let i = 2; i < tableSize; i++) {
    table[i] = addFn(table[i - 1], base);
  }
  const mask = BigInt(tableSize - 1);
  const windows = [];
  let rest = scalar;
  if (rest === 0n) {
    return identity;
  }
  while (rest > 0n) {
    windows.push(Number(rest & mask));
    rest >>= BigInt(windowSize);
  }
  let result = identity;
  for (let i = windows.length - 1; i >= 0; i--) {
    if (i !== windows.length - 1) {
      for (let j = 0; j < windowSize; j++) {
        result = doubleFn(result);
      }
    }
    if (windows[i] !== 0) {
      result = addFn(result, table[windows[i]]);
    }
  }
  return result;
}
