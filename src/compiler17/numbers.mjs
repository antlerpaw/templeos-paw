// Numeric tower: exact integers (JS safe integers), exact rationals
// (BigInt), inexact reals (JS doubles) and complex numbers over both.
import {
  Rational, Complex, makeRational, makeComplex, isNumberVal, SchemeError,
  numberLiteral, bigintGcd,
} from "./values.mjs";
export function isExact(v) {
  if (v instanceof Rational) return true;
  if (typeof v === "number") return Number.isInteger(v) && Math.abs(v) <= Number.MAX_SAFE_INTEGER;
  if (v instanceof Complex) return isExact(v.re) && isExact(v.im);
  return false;
}
export function isInexact(v) {
  return isNumberVal(v) && !isExact(v);
}
export function toFloat(v) {
  if (typeof v === "number") return v;
  if (v instanceof Rational) return Number(v.num) / Number(v.den);
  throw new SchemeError("not a real number", [v]);
}
export function toRational(v) {
  if (v instanceof Rational) return v;
  if (typeof v === "number" && Number.isInteger(v)) return new Rational(BigInt(v), 1n);
  return null;
}
export function exactToInexact(v) {
  if (v instanceof Rational) return toFloat(v);
  if (v instanceof Complex) return makeComplex(exactToInexact(v.re), exactToInexact(v.im));
  if (typeof v === "number") return v + 0.0 === v && Number.isInteger(v) ? v : v;
  throw new SchemeError("exact->inexact: not a number", [v]);
}
export function inexactToExact(v) {
  if (typeof v === "number") {
    if (!Number.isFinite(v)) {
      throw new SchemeError("inexact->exact: no exact representation", [v]);
    }
    if (Number.isInteger(v)) {
      return makeRational(BigInt(v), 1n);
    }
    let num = v;
    let den = 1n;
    let guard = 0;
    while (!Number.isInteger(num) && guard < 64) {
      num *= 2;
      den *= 2n;
      guard++;
    }
    return makeRational(BigInt(Math.round(num)), den);
  }
  if (v instanceof Complex) {
    return makeComplex(inexactToExact(v.re), inexactToExact(v.im));
  }
  return v;
}
function bothExact(a, b) {
  return toRational(a) !== null && toRational(b) !== null;
}
function ratOp(a, b, op) {
  const x = toRational(a);
  const y = toRational(b);
  if (op === "add") return makeRational(x.num * y.den + y.num * x.den, x.den * y.den);
  if (op === "sub") return makeRational(x.num * y.den - y.num * x.den, x.den * y.den);
  if (op === "mul") return makeRational(x.num * y.num, x.den * y.den);
  if (y.num === 0n) throw new SchemeError("division by zero", [a, b]);
  return makeRational(x.num * y.den, x.den * y.num);
}
function realOp(a, b, op) {
  if (bothExact(a, b)) {
    return ratOp(a, b, op);
  }
  const x = toFloat(a);
  const y = toFloat(b);
  if (op === "add") return x + y;
  if (op === "sub") return x - y;
  if (op === "mul") return x * y;
  return x / y;
}
function parts(v) {
  return v instanceof Complex ? [v.re, v.im] : [v, 0];
}
export function numAdd(a, b) {
  if (a instanceof Complex || b instanceof Complex) {
    const [ar, ai] = parts(a);
    const [br, bi] = parts(b);
    return makeComplex(realOp(ar, br, "add"), realOp(ai, bi, "add"));
  }
  return realOp(a, b, "add");
}
export function numSub(a, b) {
  if (a instanceof Complex || b instanceof Complex) {
    const [ar, ai] = parts(a);
    const [br, bi] = parts(b);
    return makeComplex(realOp(ar, br, "sub"), realOp(ai, bi, "sub"));
  }
  return realOp(a, b, "sub");
}
export function numMul(a, b) {
  if (a instanceof Complex || b instanceof Complex) {
    const [ar, ai] = parts(a);
    const [br, bi] = parts(b);
    const re = realOp(realOp(ar, br, "mul"), realOp(ai, bi, "mul"), "sub");
    const im = realOp(realOp(ar, bi, "mul"), realOp(ai, br, "mul"), "add");
    return makeComplex(re, im);
  }
  return realOp(a, b, "mul");
}
export function numDiv(a, b) {
  if (a instanceof Complex || b instanceof Complex) {
    const [ar, ai] = parts(a);
    const [br, bi] = parts(b);
    const denom = realOp(realOp(br, br, "mul"), realOp(bi, bi, "mul"), "add");
    const re = realOp(realOp(realOp(ar, br, "mul"), realOp(ai, bi, "mul"), "add"), denom, "div");
    const im = realOp(realOp(realOp(ai, br, "mul"), realOp(ar, bi, "mul"), "sub"), denom, "div");
    return makeComplex(re, im);
  }
  if ((typeof b === "number" && b === 0 && isExact(a)) || (b instanceof Rational && b.num === 0n)) {
    throw new SchemeError("division by zero", [a, b]);
  }
  return realOp(a, b, "div");
}
export function numNeg(a) {
  return numSub(0, a);
}
export function numAbs(a) {
  if (a instanceof Complex) {
    throw new SchemeError("abs: not a real number", [a]);
  }
  if (a instanceof Rational) {
    return makeRational(a.num < 0n ? -a.num : a.num, a.den);
  }
  return Math.abs(a);
}
export function numEqual(a, b) {
  if (a instanceof Complex || b instanceof Complex) {
    const [ar, ai] = parts(a);
    const [br, bi] = parts(b);
    return numEqual(ar, br) && numEqual(ai, bi);
  }
  if (bothExact(a, b)) {
    const x = toRational(a);
    const y = toRational(b);
    return x.num * y.den === y.num * x.den;
  }
  return toFloat(a) === toFloat(b);
}
export function numCompare(a, b) {
  if (a instanceof Complex || b instanceof Complex) {
    throw new SchemeError("comparison of complex numbers", [a, b]);
  }
  if (bothExact(a, b)) {
    const x = toRational(a);
    const y = toRational(b);
    const lhs = x.num * y.den;
    const rhs = y.num * x.den;
    return lhs < rhs ? -1 : lhs > rhs ? 1 : 0;
  }
  const x = toFloat(a);
  const y = toFloat(b);
  if (Number.isNaN(x) || Number.isNaN(y)) return NaN;
  return x < y ? -1 : x > y ? 1 : 0;
}
export function isIntegerVal(v) {
  if (typeof v === "number") return Number.isInteger(v);
  if (v instanceof Rational) return v.den === 1n;
  return false;
}
export function isRationalVal(v) {
  if (typeof v === "number") return Number.isFinite(v);
  return v instanceof Rational;
}
export function isRealVal(v) {
  return typeof v === "number" || v instanceof Rational;
}
export function isZero(v) {
  return numEqual(v, 0);
}
export function isPositive(v) {
  return numCompare(v, 0) > 0;
}
export function isNegative(v) {
  return numCompare(v, 0) < 0;
}
export function isOdd(v) {
  if (!isIntegerVal(v)) throw new SchemeError("odd?: not an integer", [v]);
  const r = toRational(v);
  if (r !== null) return r.num % 2n !== 0n;
  return Math.abs(v % 2) === 1;
}
export function isEven(v) {
  return !isOdd(v);
}
function roundReal(v, mode) {
  if (v instanceof Rational) {
    const { num, den } = v;
    let q = num / den;
    const rem = num % den;
    if (mode === "floor" && rem !== 0n && num < 0n) q -= 1n;
    if (mode === "ceiling" && rem !== 0n && num > 0n) q += 1n;
    if (mode === "round") {
      const twice = (rem < 0n ? -rem : rem) * 2n;
      if (twice > den || (twice === den && q % 2n !== 0n)) {
        q += num < 0n ? -1n : 1n;
      }
    }
    return makeRational(q, 1n);
  }
  if (typeof v === "number") {
    if (mode === "floor") return Math.floor(v);
    if (mode === "ceiling") return Math.ceil(v);
    if (mode === "truncate") return Math.trunc(v);
    const f = Math.floor(v);
    const diff = v - f;
    if (diff > 0.5) return f + 1;
    if (diff < 0.5) return f;
    return f % 2 === 0 ? f : f + 1;
  }
  throw new SchemeError(`${mode}: not a real number`, [v]);
}
export function numFloor(v) { return roundReal(v, "floor"); }
export function numCeiling(v) { return roundReal(v, "ceiling"); }
export function numTruncate(v) { return roundReal(v, "truncate"); }
export function numRound(v) { return roundReal(v, "round"); }
function divMod(a, b, mode) {
  if (!isRealVal(a) || !isRealVal(b)) {
    throw new SchemeError("integer division: not real", [a, b]);
  }
  if (isZero(b)) {
    throw new SchemeError("integer division by zero", [a, b]);
  }
  const q = mode === "floor" ? numFloor(numDiv(a, b)) : numTruncate(numDiv(a, b));
  const r = numSub(a, numMul(q, b));
  return [q, r];
}
export function floorQuotient(a, b) { return divMod(a, b, "floor")[0]; }
export function floorRemainder(a, b) { return divMod(a, b, "floor")[1]; }
export function truncateQuotient(a, b) { return divMod(a, b, "truncate")[0]; }
export function truncateRemainder(a, b) { return divMod(a, b, "truncate")[1]; }
export function quotient(a, b) { return truncateQuotient(a, b); }
export function remainder(a, b) { return truncateRemainder(a, b); }
export function modulo(a, b) { return floorRemainder(a, b); }
export function numGcd(a, b) {
  if (!isIntegerVal(a) || !isIntegerVal(b)) {
    throw new SchemeError("gcd: not integers", [a, b]);
  }
  const x = toRational(a);
  const y = toRational(b);
  if (x !== null && y !== null) {
    return makeRational(bigintGcd(x.num, y.num), 1n);
  }
  let u = Math.abs(a);
  let w = Math.abs(b);
  while (w !== 0) {
    const t = u % w;
    u = w;
    w = t;
  }
  return u;
}
export function numLcm(a, b) {
  if (isZero(a) || isZero(b)) return 0;
  return numAbs(numDiv(numMul(a, b), numGcd(a, b)));
}
export function numExpt(a, b) {
  if (isIntegerVal(b) && isExact(b) && !(a instanceof Complex)) {
    const e = toRational(b);
    if (e !== null && e.num >= -10000n && e.num <= 10000n) {
      const n = Number(e.num);
      let result = 1;
      let base = n < 0 ? numDiv(1, a) : a;
      let k = Math.abs(n);
      while (k > 0) {
        if (k % 2 === 1) result = numMul(result, base);
        base = numMul(base, base);
        k = Math.floor(k / 2);
      }
      return result;
    }
  }
  if (a instanceof Complex || b instanceof Complex || (isRealVal(a) && isNegative(a))) {
    const la = complexLog(a);
    const prod = numMul(b, la);
    return complexExp(prod);
  }
  return Math.pow(toFloat(a), toFloat(b));
}
export function numSqrt(v) {
  if (v instanceof Complex || (isRealVal(v) && isNegative(v))) {
    const r = magnitude(v);
    const theta = angle(v) / 2;
    return makePolar(Math.sqrt(toFloat(r)), theta);
  }
  if (v instanceof Rational) {
    const sn = bigintSqrt(v.num);
    const sd = bigintSqrt(v.den);
    if (sn * sn === v.num && sd * sd === v.den) {
      return makeRational(sn, sd);
    }
    return Math.sqrt(toFloat(v));
  }
  if (typeof v === "number" && Number.isInteger(v) && v >= 0) {
    const s = Math.round(Math.sqrt(v));
    if (s * s === v) return s;
  }
  return Math.sqrt(toFloat(v));
}
export function bigintSqrt(n) {
  if (n < 0n) throw new SchemeError("sqrt of negative exact integer", []);
  if (n < 2n) return n;
  let x = n;
  let y = (x + 1n) / 2n;
  while (y < x) {
    x = y;
    y = (x + n / x) / 2n;
  }
  return x;
}
export function exactIntegerSqrt(v) {
  if (!isIntegerVal(v) || isNegative(v)) {
    throw new SchemeError("exact-integer-sqrt: not a nonnegative integer", [v]);
  }
  const r = toRational(v);
  if (r === null) {
    const s = Math.floor(Math.sqrt(v));
    return [s, v - s * s];
  }
  const s = bigintSqrt(r.num);
  return [makeRational(s, 1n), makeRational(r.num - s * s, 1n)];
}
export function numerator(v) {
  const r = toRational(v);
  if (r !== null) return makeRational(r.num, 1n);
  if (typeof v === "number" && Number.isFinite(v)) {
    return numerator(inexactToExact(v));
  }
  throw new SchemeError("numerator: not rational", [v]);
}
export function denominator(v) {
  const r = toRational(v);
  if (r !== null) return makeRational(r.den, 1n);
  if (typeof v === "number" && Number.isFinite(v)) {
    return denominator(inexactToExact(v));
  }
  throw new SchemeError("denominator: not rational", [v]);
}
export function rationalize(x, y) {
  const lo = numSub(x, numAbs(y));
  const hi = numAdd(x, numAbs(y));
  if (numCompare(lo, 0) <= 0 && numCompare(hi, 0) >= 0) {
    return isExact(x) && isExact(y) ? 0 : 0.0;
  }
  const sign = isNegative(x) ? -1 : 1;
  const alo = sign > 0 ? lo : numNeg(hi);
  const ahi = sign > 0 ? hi : numNeg(lo);
  let a = 0n;
  let b = 1n;
  let c = 1n;
  let d = 0n;
  for (let iter = 0; iter < 200; iter++) {
    const mediant = makeRational(a + c, b + d);
    if (numCompare(mediant, alo) < 0) {
      a += c;
      b += d;
    } else if (numCompare(mediant, ahi) > 0) {
      c += a;
      d += b;
    } else {
      const result = sign > 0 ? mediant : numNeg(mediant);
      return isExact(x) && isExact(y) ? result : exactToInexact(result);
    }
  }
  return x;
}
export function realPart(v) {
  return v instanceof Complex ? v.re : v;
}
export function imagPart(v) {
  return v instanceof Complex ? v.im : (isExact(v) ? 0 : 0.0);
}
export function magnitude(v) {
  if (v instanceof Complex) {
    return numSqrt(numAdd(numMul(v.re, v.re), numMul(v.im, v.im)));
  }
  return numAbs(v);
}
export function angle(v) {
  const [re, im] = parts(v);
  return Math.atan2(toFloat(im), toFloat(re));
}
export function makeRectangular(re, im) {
  return makeComplex(re, im);
}
export function makePolar(mag, ang) {
  const m = toFloat(mag);
  const t = toFloat(ang);
  return makeComplex(m * Math.cos(t), m * Math.sin(t));
}
export function complexExp(v) {
  const [re, im] = parts(v);
  const e = Math.exp(toFloat(re));
  return makeComplex(e * Math.cos(toFloat(im)), e * Math.sin(toFloat(im)));
}
export function complexLog(v) {
  return makeComplex(Math.log(toFloat(magnitude(v))), angle(v));
}
export function numExp(v) {
  return v instanceof Complex ? complexExp(v) : Math.exp(toFloat(v));
}
export function numLog(v, base) {
  const result = v instanceof Complex || (isRealVal(v) && isNegative(v)) ? complexLog(v) : Math.log(toFloat(v));
  if (base === undefined) return result;
  return numDiv(result, numLog(base));
}
function trig(v, fn, complexFn) {
  if (v instanceof Complex) return complexFn(v.re, v.im);
  return fn(toFloat(v));
}
export function numSin(v) {
  return trig(v, Math.sin, (x, y) => makeComplex(Math.sin(toFloat(x)) * Math.cosh(toFloat(y)), Math.cos(toFloat(x)) * Math.sinh(toFloat(y))));
}
export function numCos(v) {
  return trig(v, Math.cos, (x, y) => makeComplex(Math.cos(toFloat(x)) * Math.cosh(toFloat(y)), -Math.sin(toFloat(x)) * Math.sinh(toFloat(y))));
}
export function numTan(v) {
  return numDiv(numSin(v), numCos(v));
}
export function numAsin(v) {
  if (v instanceof Complex || Math.abs(toFloat(v)) > 1) {
    const inner = numAdd(numMul(makeComplex(0, 1), v), numSqrt(numSub(1, numMul(v, v))));
    return numMul(makeComplex(0, -1), complexLog(inner));
  }
  return Math.asin(toFloat(v));
}
export function numAcos(v) {
  return numSub(Math.PI / 2, numAsin(v));
}
export function numAtan(v, x) {
  if (x !== undefined) {
    return Math.atan2(toFloat(v), toFloat(x));
  }
  if (v instanceof Complex) {
    const num = numAdd(makeComplex(0, 1), v);
    const den = numSub(makeComplex(0, 1), v);
    return numMul(makeComplex(0, 0.5), complexLog(numDiv(num, den)));
  }
  return Math.atan(toFloat(v));
}
export function isFiniteVal(v) {
  if (typeof v === "number") return Number.isFinite(v);
  if (v instanceof Rational) return true;
  if (v instanceof Complex) return isFiniteVal(v.re) && isFiniteVal(v.im);
  return false;
}
export function isInfiniteVal(v) {
  if (typeof v === "number") return v === Infinity || v === -Infinity;
  if (v instanceof Complex) return isInfiniteVal(v.re) || isInfiniteVal(v.im);
  return false;
}
export function isNanVal(v) {
  if (typeof v === "number") return Number.isNaN(v);
  if (v instanceof Complex) return isNanVal(v.re) || isNanVal(v.im);
  return false;
}
export function numberToStringRadix(v, radix = 10) {
  if (radix === 10) {
    return numberLiteral(v);
  }
  if (v instanceof Complex) {
    const im = numberToStringRadix(v.im, radix);
    const sign = im.startsWith("-") ? "" : "+";
    return `${numberToStringRadix(v.re, radix)}${sign}${im}i`;
  }
  if (v instanceof Rational) {
    return `${v.num.toString(radix)}/${v.den.toString(radix)}`;
  }
  if (typeof v === "number" && Number.isInteger(v)) {
    return v.toString(radix);
  }
  throw new SchemeError("number->string: radix needs exact number", [v]);
}
const DIGITS = "0123456789abcdefghijklmnopqrstuvwxyz";
function parseUnsignedInt(text, radix) {
  if (text.length === 0) return null;
  let value = 0n;
  for (const ch of text.toLowerCase()) {
    const d = DIGITS.indexOf(ch);
    if (d < 0 || d >= radix) return null;
    value = value * BigInt(radix) + BigInt(d);
  }
  return value;
}
function parseRealToken(text, radix, exactness) {
  let s = text;
  let sign = 1n;
  if (s.startsWith("+")) {
    s = s.slice(1);
  } else if (s.startsWith("-")) {
    sign = -1n;
    s = s.slice(1);
  }
  const lower = s.toLowerCase();
  if (lower === "inf.0") return sign < 0n ? -Infinity : Infinity;
  if (lower === "nan.0") return NaN;
  if (s.includes("/")) {
    const partsArr = s.split("/");
    if (partsArr.length !== 2) return null;
    const n = parseUnsignedInt(partsArr[0], radix);
    const d = parseUnsignedInt(partsArr[1], radix);
    if (n === null || d === null || d === 0n) return null;
    const r = makeRational(sign * n, d);
    return exactness === "i" ? exactToInexact(r) : r;
  }
  if (radix !== 10) {
    const n = parseUnsignedInt(s, radix);
    if (n === null) return null;
    const r = makeRational(sign * n, 1n);
    return exactness === "i" ? exactToInexact(r) : r;
  }
  if (/^\d+$/.test(s)) {
    const r = makeRational(sign * BigInt(s), 1n);
    return exactness === "i" ? exactToInexact(r) : r;
  }
  if (/^(\d+\.\d*|\.\d+|\d+)([esfdl][+-]?\d+)?$/i.test(s) && /[.eEsSfFdDlL]/.test(s)) {
    const normalized = s.replace(/[esfdl]/i, "e");
    const value = Number(normalized) * Number(sign);
    if (exactness === "e") {
      return inexactToExact(value);
    }
    return value;
  }
  return null;
}
export function parseNumberToken(token) {
  let s = token;
  let radix = 10;
  let exactness = null;
  let prefixes = 0;
  while (s.startsWith("#") && s.length > 2 && prefixes < 2) {
    const p = s[1].toLowerCase();
    if (p === "x") radix = 16;
    else if (p === "b") radix = 2;
    else if (p === "o") radix = 8;
    else if (p === "d") radix = 10;
    else if (p === "e") exactness = "e";
    else if (p === "i") exactness = "i";
    else break;
    s = s.slice(2);
    prefixes++;
  }
  if (s.length === 0) return null;
  const lower = s.toLowerCase();
  if (lower.endsWith("i") && s.length > 1) {
    const body = s.slice(0, -1);
    if (body === "+" || body === "-") {
      return makeComplex(0, body === "+" ? 1 : -1);
    }
    const split = findComplexSplit(body);
    if (split > 0) {
      const re = parseRealToken(body.slice(0, split), radix, exactness);
      const imText = body.slice(split);
      const im = imText === "+" ? 1 : imText === "-" ? -1 : parseRealToken(imText, radix, exactness);
      if (re !== null && im !== null) {
        return makeComplex(re, im);
      }
      return null;
    }
    const im = parseRealToken(body, radix, exactness);
    if (im !== null) {
      return makeComplex(exactness === "i" ? 0.0 : 0, im);
    }
    return null;
  }
  if (lower.includes("@")) {
    const [magText, angText] = s.split("@");
    const mag = parseRealToken(magText, radix, exactness);
    const ang = parseRealToken(angText, radix, exactness);
    if (mag !== null && ang !== null) {
      return makePolar(mag, ang);
    }
    return null;
  }
  return parseRealToken(s, radix, exactness);
}
function findComplexSplit(body) {
  for (let i = body.length - 1; i > 0; i--) {
    const ch = body[i];
    if ((ch === "+" || ch === "-") && !/[eEsSfFdDlL/]$/.test(body.slice(0, i))) {
      return i;
    }
  }
  return -1;
}
export function looksNumeric(token) {
  return /^[+-]?(\d|\.\d|inf\.0|nan\.0)/i.test(token) || /^#[xbo dei]/i.test(token);
}
