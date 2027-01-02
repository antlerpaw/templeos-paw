export const TAU = Math.PI * 2;
export function inRange(x, a, b) {
  if (typeof x !== 'number' || typeof a !== 'number' || typeof b !== 'number' ||
      Number.isNaN(x) || Number.isNaN(a) || Number.isNaN(b)) return false;
  return a <= b ? x >= a && x <= b : x >= b && x <= a;
}
export function clamp(x, lo, hi) {
  if (lo > hi) throw new RangeError('clamp lo must be <= hi');
  return Math.min(hi, Math.max(lo, x));
}
export function lerp(a, b, t) { return a + (b - a) * t; }
export function inverseLerp(a, b, x) {
  if (a === b) throw new RangeError('inverseLerp endpoints must differ');
  return (x - a) / (b - a);
}
export function mapRange(x, inLo, inHi, outLo, outHi) {
  return lerp(outLo, outHi, inverseLerp(inLo, inHi, x));
}
export function smoothstep(edge0, edge1, x) {
  const t = clamp(inverseLerp(edge0, edge1, x), 0, 1);
  return t * t * (3 - 2 * t);
}
export function mod(a, n) {
  if (n === 0) throw new RangeError('mod by zero');
  return ((a % n) + n) % n;
}
export function gcd(a, b) {
  a = Math.abs(Math.trunc(a));
  b = Math.abs(Math.trunc(b));
  while (b) { [a, b] = [b, a % b]; }
  return a;
}
export function lcm(a, b) {
  if (a === 0 || b === 0) return 0;
  return Math.abs((a / gcd(a, b)) * b);
}
export function extendedGcd(a, b) {
  if (b === 0) return { gcd: Math.abs(a), x: Math.sign(a) || 0, y: 0 };
  const { gcd: g, x: x1, y: y1 } = extendedGcd(b, a % b);
  return { gcd: g, x: y1, y: x1 - Math.floor(a / b) * y1 };
}
export function modInverse(a, m) {
  const { gcd: g, x } = extendedGcd(mod(a, m), m);
  if (g !== 1) throw new RangeError('modular inverse does not exist');
  return mod(x, m);
}
export function modPow(base, exponent, modulus) {
  if (!Number.isInteger(exponent) || exponent < 0) throw new RangeError('exponent must be a non-negative integer');
  if (modulus === 1) return 0;
  let result = 1n;
  let b = BigInt(mod(base, modulus));
  let e = BigInt(exponent);
  const m = BigInt(modulus);
  while (e > 0n) {
    if (e & 1n) result = (result * b) % m;
    b = (b * b) % m;
    e >>= 1n;
  }
  return Number(result);
}
export function isPrime(n) {
  if (!Number.isInteger(n) || n < 2) return false;
  if (n < 4) return true;
  if (n % 2 === 0 || n % 3 === 0) return false;
  for (let i = 5; i * i <= n; i += 6) {
    if (n % i === 0 || n % (i + 2) === 0) return false;
  }
  return true;
}
export function sieve(limit) {
  if (limit < 2) return [];
  const composite = new Uint8Array(limit + 1);
  const primes = [];
  for (let i = 2; i <= limit; i++) {
    if (composite[i]) continue;
    primes.push(i);
    if (i * i <= limit) for (let j = i * i; j <= limit; j += i) composite[j] = 1;
  }
  return primes;
}
export function primeFactors(n) {
  if (!Number.isInteger(n) || n < 1) throw new RangeError('n must be a positive integer');
  const factors = [];
  let x = n;
  for (let p = 2; p * p <= x; p += p === 2 ? 1 : 2) {
    if (x % p !== 0) continue;
    let count = 0;
    while (x % p === 0) { x /= p; count++; }
    factors.push({ prime: p, exponent: count });
  }
  if (x > 1) factors.push({ prime: x, exponent: 1 });
  return factors;
}
export function factorial(n) {
  if (!Number.isInteger(n) || n < 0) throw new RangeError('n must be a non-negative integer');
  let result = 1;
  for (let i = 2; i <= n; i++) result *= i;
  return result;
}
export function factorialBig(n) {
  if (!Number.isInteger(n) || n < 0) throw new RangeError('n must be a non-negative integer');
  let result = 1n;
  for (let i = 2n; i <= BigInt(n); i++) result *= i;
  return result;
}
export function binomial(n, k) {
  if (!Number.isInteger(n) || !Number.isInteger(k) || k < 0 || k > n) return 0;
  const kk = Math.min(k, n - k);
  let result = 1;
  for (let i = 0; i < kk; i++) result = (result * (n - i)) / (i + 1);
  return Math.round(result);
}
export function fibonacci(n) {
  if (!Number.isInteger(n) || n < 0) throw new RangeError('n must be a non-negative integer');
  let a = 0n;
  let b = 1n;
  for (let i = 0; i < n; i++) [a, b] = [b, a + b];
  return a;
}
export class Fraction {
  #num;
  #den;
  constructor(numerator, denominator = 1) {
    if (!Number.isInteger(numerator) || !Number.isInteger(denominator) || denominator === 0) {
      throw new RangeError('fraction needs integer numerator and non-zero denominator');
    }
    const sign = denominator < 0 ? -1 : 1;
    const g = gcd(numerator, denominator) || 1;
    this.#num = (sign * numerator) / g;
    this.#den = (sign * denominator) / g;
  }
  get numerator() { return this.#num; }
  get denominator() { return this.#den; }
  add(other) {
    const o = Fraction.from(other);
    return new Fraction(this.#num * o.#den + o.#num * this.#den, this.#den * o.#den);
  }
  sub(other) {
    const o = Fraction.from(other);
    return new Fraction(this.#num * o.#den - o.#num * this.#den, this.#den * o.#den);
  }
  mul(other) {
    const o = Fraction.from(other);
    return new Fraction(this.#num * o.#num, this.#den * o.#den);
  }
  div(other) {
    const o = Fraction.from(other);
    if (o.#num === 0) throw new RangeError('division by zero fraction');
    return new Fraction(this.#num * o.#den, this.#den * o.#num);
  }
  neg() { return new Fraction(-this.#num, this.#den); }
  reciprocal() {
    if (this.#num === 0) throw new RangeError('zero has no reciprocal');
    return new Fraction(this.#den, this.#num);
  }
  compare(other) {
    const o = Fraction.from(other);
    const left = this.#num * o.#den;
    const right = o.#num * this.#den;
    return left < right ? -1 : left > right ? 1 : 0;
  }
  equals(other) { return this.compare(other) === 0; }
  toNumber() { return this.#num / this.#den; }
  toString() { return this.#den === 1 ? String(this.#num) : `${this.#num}/${this.#den}`; }
  static from(value) {
    if (value instanceof Fraction) return value;
    if (Number.isInteger(value)) return new Fraction(value, 1);
    if (typeof value === 'number' && Number.isFinite(value)) {
      const sign = value < 0 ? -1 : 1;
      const text = String(Math.abs(value));
      if (/^\d+\.\d+$/.test(text)) {
        const [whole, frac] = text.split('.');
        const den = 10 ** frac.length;
        return new Fraction(sign * (Number(whole) * den + Number(frac)), den);
      }
      let num = Math.abs(value);
      let den = 1;
      while (!Number.isInteger(num) && den < 1e12) { num *= 10; den *= 10; }
      return new Fraction(sign * Math.round(num), den);
    }
    if (typeof value === 'string' && /^-?\d+\/-?\d+$/.test(value.trim())) {
      const [n, d] = value.split('/').map(Number);
      return new Fraction(n, d);
    }
    throw new TypeError('cannot convert to Fraction');
  }
}
export class Complex {
  constructor(re = 0, im = 0) { this.re = re; this.im = im; }
  add(o) { const c = Complex.from(o); return new Complex(this.re + c.re, this.im + c.im); }
  sub(o) { const c = Complex.from(o); return new Complex(this.re - c.re, this.im - c.im); }
  mul(o) {
    const c = Complex.from(o);
    return new Complex(this.re * c.re - this.im * c.im, this.re * c.im + this.im * c.re);
  }
  div(o) {
    const c = Complex.from(o);
    const den = c.re * c.re + c.im * c.im;
    if (den === 0) throw new RangeError('complex division by zero');
    return new Complex((this.re * c.re + this.im * c.im) / den, (this.im * c.re - this.re * c.im) / den);
  }
  conjugate() { return new Complex(this.re, -this.im); }
  abs() { return Math.hypot(this.re, this.im); }
  arg() { return Math.atan2(this.im, this.re); }
  exp() {
    const scale = Math.exp(this.re);
    return new Complex(scale * Math.cos(this.im), scale * Math.sin(this.im));
  }
  pow(n) {
    if (!Number.isInteger(n)) throw new TypeError('integer power only');
    if (n === 0) return new Complex(1, 0);
    let base = n < 0 ? new Complex(1, 0).div(this) : this;
    let result = new Complex(1, 0);
    let e = Math.abs(n);
    while (e) {
      if (e & 1) result = result.mul(base);
      base = base.mul(base);
      e >>= 1;
    }
    return result;
  }
  sqrt() {
    const r = this.abs();
    const sign = this.im < 0 ? -1 : 1;
    return new Complex(Math.sqrt((r + this.re) / 2), sign * Math.sqrt(Math.max(0, (r - this.re) / 2)));
  }
  equals(o, eps = 1e-12) {
    const c = Complex.from(o);
    return Math.abs(this.re - c.re) <= eps && Math.abs(this.im - c.im) <= eps;
  }
  toString() {
    if (this.im === 0) return String(this.re);
    if (this.re === 0) return `${this.im}i`;
    return `${this.re}${this.im >= 0 ? '+' : ''}${this.im}i`;
  }
  static from(value) {
    if (value instanceof Complex) return value;
    if (typeof value === 'number') return new Complex(value, 0);
    if (value && typeof value === 'object') return new Complex(value.re ?? 0, value.im ?? 0);
    throw new TypeError('cannot convert to Complex');
  }
  static polar(r, theta) { return new Complex(r * Math.cos(theta), r * Math.sin(theta)); }
}
export class Vec2 {
  constructor(x = 0, y = 0) { this.x = x; this.y = y; }
  add(o) { return new Vec2(this.x + o.x, this.y + o.y); }
  sub(o) { return new Vec2(this.x - o.x, this.y - o.y); }
  scale(s) { return new Vec2(this.x * s, this.y * s); }
  dot(o) { return this.x * o.x + this.y * o.y; }
  cross(o) { return this.x * o.y - this.y * o.x; }
  length() { return Math.hypot(this.x, this.y); }
  lengthSquared() { return this.x * this.x + this.y * this.y; }
  normalize() {
    const len = this.length();
    return len === 0 ? new Vec2(0, 0) : this.scale(1 / len);
  }
  rotate(angle) {
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    return new Vec2(this.x * c - this.y * s, this.x * s + this.y * c);
  }
  angle() { return Math.atan2(this.y, this.x); }
  angleTo(o) {
    const den = this.length() * o.length();
    if (den === 0) return 0;
    return Math.acos(clamp(this.dot(o) / den, -1, 1));
  }
  distanceTo(o) { return this.sub(o).length(); }
  lerp(o, t) { return new Vec2(lerp(this.x, o.x, t), lerp(this.y, o.y, t)); }
  perpendicular() { return new Vec2(-this.y, this.x); }
  reflect(normal) {
    const n = normal.normalize();
    return this.sub(n.scale(2 * this.dot(n)));
  }
  toArray() { return [this.x, this.y]; }
  static fromAngle(angle, length = 1) { return new Vec2(Math.cos(angle) * length, Math.sin(angle) * length); }
}
export class Vec3 {
  constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
  add(o) { return new Vec3(this.x + o.x, this.y + o.y, this.z + o.z); }
  sub(o) { return new Vec3(this.x - o.x, this.y - o.y, this.z - o.z); }
  scale(s) { return new Vec3(this.x * s, this.y * s, this.z * s); }
  dot(o) { return this.x * o.x + this.y * o.y + this.z * o.z; }
  cross(o) {
    return new Vec3(
      this.y * o.z - this.z * o.y,
      this.z * o.x - this.x * o.z,
      this.x * o.y - this.y * o.x,
    );
  }
  length() { return Math.hypot(this.x, this.y, this.z); }
  normalize() {
    const len = this.length();
    return len === 0 ? new Vec3() : this.scale(1 / len);
  }
  distanceTo(o) { return this.sub(o).length(); }
  lerp(o, t) { return new Vec3(lerp(this.x, o.x, t), lerp(this.y, o.y, t), lerp(this.z, o.z, t)); }
  toArray() { return [this.x, this.y, this.z]; }
}
export class Matrix {
  #data;
  constructor(rows) {
    if (!Array.isArray(rows) || !rows.length || !Array.isArray(rows[0])) throw new TypeError('Matrix needs non-empty 2D array');
    const cols = rows[0].length;
    if (!cols || rows.some((r) => r.length !== cols)) throw new RangeError('Matrix rows must have equal non-zero length');
    this.#data = rows.map((r) => r.map(Number));
  }
  get rows() { return this.#data.length; }
  get cols() { return this.#data[0].length; }
  get(r, c) { return this.#data[r][c]; }
  toArray() { return this.#data.map((r) => [...r]); }
  transpose() {
    return new Matrix(Array.from({ length: this.cols }, (_, c) =>
      Array.from({ length: this.rows }, (_, r) => this.#data[r][c])));
  }
  add(other) {
    if (this.rows !== other.rows || this.cols !== other.cols) throw new RangeError('matrix shape mismatch');
    return new Matrix(this.#data.map((row, r) => row.map((v, c) => v + other.get(r, c))));
  }
  sub(other) {
    if (this.rows !== other.rows || this.cols !== other.cols) throw new RangeError('matrix shape mismatch');
    return new Matrix(this.#data.map((row, r) => row.map((v, c) => v - other.get(r, c))));
  }
  scale(s) { return new Matrix(this.#data.map((row) => row.map((v) => v * s))); }
  mul(other) {
    if (this.cols !== other.rows) throw new RangeError('matrix shape mismatch for multiplication');
    const out = Array.from({ length: this.rows }, () => new Array(other.cols).fill(0));
    for (let i = 0; i < this.rows; i++) {
      for (let k = 0; k < this.cols; k++) {
        const aik = this.#data[i][k];
        if (aik === 0) continue;
        for (let j = 0; j < other.cols; j++) out[i][j] += aik * other.get(k, j);
      }
    }
    return new Matrix(out);
  }
  mulVector(vector) {
    if (vector.length !== this.cols) throw new RangeError('vector length mismatch');
    return this.#data.map((row) => row.reduce((sum, v, i) => sum + v * vector[i], 0));
  }
  determinant() {
    if (this.rows !== this.cols) throw new RangeError('determinant needs a square matrix');
    const n = this.rows;
    const a = this.toArray();
    let det = 1;
    for (let col = 0; col < n; col++) {
      let pivot = col;
      for (let r = col + 1; r < n; r++) if (Math.abs(a[r][col]) > Math.abs(a[pivot][col])) pivot = r;
      if (Math.abs(a[pivot][col]) < 1e-14) return 0;
      if (pivot !== col) { [a[pivot], a[col]] = [a[col], a[pivot]]; det = -det; }
      det *= a[col][col];
      for (let r = col + 1; r < n; r++) {
        const factor = a[r][col] / a[col][col];
        for (let c = col; c < n; c++) a[r][c] -= factor * a[col][c];
      }
    }
    return det;
  }
  inverse() {
    if (this.rows !== this.cols) throw new RangeError('inverse needs a square matrix');
    const n = this.rows;
    const a = this.#data.map((row, i) => [...row, ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))]);
    for (let col = 0; col < n; col++) {
      let pivot = col;
      for (let r = col + 1; r < n; r++) if (Math.abs(a[r][col]) > Math.abs(a[pivot][col])) pivot = r;
      if (Math.abs(a[pivot][col]) < 1e-14) throw new RangeError('matrix is singular');
      [a[pivot], a[col]] = [a[col], a[pivot]];
      const div = a[col][col];
      for (let c = 0; c < 2 * n; c++) a[col][c] /= div;
      for (let r = 0; r < n; r++) {
        if (r === col) continue;
        const factor = a[r][col];
        if (factor === 0) continue;
        for (let c = 0; c < 2 * n; c++) a[r][c] -= factor * a[col][c];
      }
    }
    return new Matrix(a.map((row) => row.slice(n)));
  }
  solve(vector) { return this.inverse().mulVector(vector); }
  trace() {
    if (this.rows !== this.cols) throw new RangeError('trace needs a square matrix');
    return this.#data.reduce((sum, row, i) => sum + row[i], 0);
  }
  frobeniusNorm() {
    return Math.sqrt(this.#data.flat().reduce((sum, v) => sum + v * v, 0));
  }
  equals(other, eps = 1e-12) {
    return this.rows === other.rows && this.cols === other.cols &&
      this.#data.every((row, r) => row.every((v, c) => Math.abs(v - other.get(r, c)) <= eps));
  }
  static identity(n) {
    return new Matrix(Array.from({ length: n }, (_, i) =>
      Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))));
  }
  static zeros(rows, cols) {
    return new Matrix(Array.from({ length: rows }, () => new Array(cols).fill(0)));
  }
  static rotation2D(angle) {
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    return new Matrix([[c, -s], [s, c]]);
  }
}
function assertNumbers(values, name = 'values') {
  const arr = [...values].map(Number);
  if (!arr.length) throw new RangeError(`${name} must not be empty`);
  if (arr.some((v) => !Number.isFinite(v))) throw new TypeError(`${name} must be finite numbers`);
  return arr;
}
export function sum(values) { return [...values].reduce((a, b) => a + b, 0); }
export function mean(values) {
  const arr = assertNumbers(values);
  return sum(arr) / arr.length;
}
export function median(values) { return quantile(values, 0.5); }
export function quantile(values, q) {
  const arr = assertNumbers(values).sort((a, b) => a - b);
  if (q < 0 || q > 1) throw new RangeError('q must be in [0,1]');
  const pos = (arr.length - 1) * q;
  const base = Math.floor(pos);
  const rest = pos - base;
  return arr[base + 1] === undefined ? arr[base] : arr[base] + rest * (arr[base + 1] - arr[base]);
}
export function mode(values) {
  const counts = new Map();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  let best = [];
  let bestCount = 0;
  for (const [v, c] of counts) {
    if (c > bestCount) { best = [v]; bestCount = c; }
    else if (c === bestCount) best.push(v);
  }
  return best;
}
export function variance(values, { sample = false } = {}) {
  const arr = assertNumbers(values);
  if (sample && arr.length < 2) throw new RangeError('sample variance needs at least 2 values');
  const m = mean(arr);
  return sum(arr.map((v) => (v - m) ** 2)) / (arr.length - (sample ? 1 : 0));
}
export function stddev(values, options) { return Math.sqrt(variance(values, options)); }
export function covariance(xs, ys, { sample = false } = {}) {
  const a = assertNumbers(xs, 'xs');
  const b = assertNumbers(ys, 'ys');
  if (a.length !== b.length) throw new RangeError('xs and ys lengths differ');
  const ma = mean(a);
  const mb = mean(b);
  return sum(a.map((x, i) => (x - ma) * (b[i] - mb))) / (a.length - (sample ? 1 : 0));
}
export function correlation(xs, ys) {
  const denom = stddev(xs) * stddev(ys);
  if (denom === 0) return 0;
  return covariance(xs, ys) / denom;
}
export function linearRegression(xs, ys) {
  const a = assertNumbers(xs, 'xs');
  const b = assertNumbers(ys, 'ys');
  if (a.length !== b.length) throw new RangeError('xs and ys lengths differ');
  const mx = mean(a);
  const my = mean(b);
  let num = 0;
  let den = 0;
  for (let i = 0; i < a.length; i++) {
    num += (a[i] - mx) * (b[i] - my);
    den += (a[i] - mx) ** 2;
  }
  if (den === 0) throw new RangeError('cannot regress constant xs');
  const slope = num / den;
  const intercept = my - slope * mx;
  const predicted = a.map((x) => slope * x + intercept);
  const ssRes = sum(b.map((y, i) => (y - predicted[i]) ** 2));
  const ssTot = sum(b.map((y) => (y - my) ** 2));
  return { slope, intercept, r2: ssTot === 0 ? 1 : 1 - ssRes / ssTot, predict: (x) => slope * x + intercept };
}
export function zScores(values) {
  const arr = assertNumbers(values);
  const m = mean(arr);
  const sd = stddev(arr);
  return sd === 0 ? arr.map(() => 0) : arr.map((v) => (v - m) / sd);
}
export function normalizeMinMax(values, lo = 0, hi = 1) {
  const arr = assertNumbers(values);
  const min = Math.min(...arr);
  const max = Math.max(...arr);
  if (max === min) return arr.map(() => lo);
  return arr.map((v) => lo + ((v - min) / (max - min)) * (hi - lo));
}
export function histogram(values, bins = 10) {
  const arr = assertNumbers(values);
  if (!Number.isInteger(bins) || bins < 1) throw new RangeError('bins must be a positive integer');
  const min = Math.min(...arr);
  const max = Math.max(...arr);
  const width = max === min ? 1 : (max - min) / bins;
  const counts = new Array(bins).fill(0);
  for (const v of arr) {
    const idx = Math.min(bins - 1, Math.floor((v - min) / width));
    counts[idx]++;
  }
  return counts.map((count, i) => ({ start: min + i * width, end: min + (i + 1) * width, count }));
}
export function movingAverage(values, window) {
  const arr = assertNumbers(values);
  if (!Number.isInteger(window) || window < 1) throw new RangeError('window must be a positive integer');
  const out = [];
  let rolling = 0;
  for (let i = 0; i < arr.length; i++) {
    rolling += arr[i];
    if (i >= window) rolling -= arr[i - window];
    if (i >= window - 1) out.push(rolling / window);
  }
  return out;
}
export class RunningStats {
  #n = 0;
  #mean = 0;
  #m2 = 0;
  #min = Infinity;
  #max = -Infinity;
  push(x) {
    this.#n++;
    const delta = x - this.#mean;
    this.#mean += delta / this.#n;
    this.#m2 += delta * (x - this.#mean);
    this.#min = Math.min(this.#min, x);
    this.#max = Math.max(this.#max, x);
    return this;
  }
  pushAll(values) { for (const v of values) this.push(v); return this; }
  get count() { return this.#n; }
  get mean() { return this.#n ? this.#mean : NaN; }
  get variance() { return this.#n ? this.#m2 / this.#n : NaN; }
  get sampleVariance() { return this.#n > 1 ? this.#m2 / (this.#n - 1) : NaN; }
  get stddev() { return Math.sqrt(this.variance); }
  get min() { return this.#min; }
  get max() { return this.#max; }
  merge(other) {
    if (!other.count) return this;
    if (!this.#n) {
      this.#n = other.count;
      this.#mean = other.mean;
      this.#m2 = other.variance * other.count;
      this.#min = other.min;
      this.#max = other.max;
      return this;
    }
    const n = this.#n + other.count;
    const delta = other.mean - this.#mean;
    this.#m2 += other.variance * other.count + (delta * delta * this.#n * other.count) / n;
    this.#mean += (delta * other.count) / n;
    this.#n = n;
    this.#min = Math.min(this.#min, other.min);
    this.#max = Math.max(this.#max, other.max);
    return this;
  }
}
export function fft(input) {
  const values = [...input].map((v) => Complex.from(v));
  const n = values.length;
  if (n === 0 || (n & (n - 1)) !== 0) throw new RangeError('FFT length must be a power of two');
  const out = [...values];
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) [out[i], out[j]] = [out[j], out[i]];
  }
  for (let len = 2; len <= n; len <<= 1) {
    const angle = (-TAU) / len;
    const wLen = new Complex(Math.cos(angle), Math.sin(angle));
    for (let i = 0; i < n; i += len) {
      let w = new Complex(1, 0);
      for (let j = 0; j < len / 2; j++) {
        const u = out[i + j];
        const v = out[i + j + len / 2].mul(w);
        out[i + j] = u.add(v);
        out[i + j + len / 2] = u.sub(v);
        w = w.mul(wLen);
      }
    }
  }
  return out;
}
export function ifft(input) {
  const values = [...input].map((v) => Complex.from(v));
  const n = values.length;
  const conjugated = values.map((v) => v.conjugate());
  return fft(conjugated).map((v) => { const c = v.conjugate(); return new Complex(c.re / n, c.im / n); });
}
export function dft(input) {
  const values = [...input].map((v) => Complex.from(v));
  const n = values.length;
  return Array.from({ length: n }, (_, k) => {
    let acc = new Complex(0, 0);
    for (let t = 0; t < n; t++) {
      const angle = (-TAU * k * t) / n;
      acc = acc.add(values[t].mul(new Complex(Math.cos(angle), Math.sin(angle))));
    }
    return acc;
  });
}
export function convolution(a, b) {
  if (!a.length || !b.length) return [];
  const size = 1 << Math.ceil(Math.log2(a.length + b.length - 1));
  const fa = fft([...a, ...new Array(size - a.length).fill(0)]);
  const fb = fft([...b, ...new Array(size - b.length).fill(0)]);
  const product = fa.map((v, i) => v.mul(fb[i]));
  return ifft(product).slice(0, a.length + b.length - 1).map((v) => v.re);
}
export function polynomialEval(coeffs, x) {
  let result = 0;
  for (let i = coeffs.length - 1; i >= 0; i--) result = result * x + coeffs[i];
  return result;
}
export function polynomialDerivative(coeffs) {
  if (coeffs.length <= 1) return [0];
  return coeffs.slice(1).map((c, i) => c * (i + 1));
}
export function polynomialAdd(a, b) {
  const len = Math.max(a.length, b.length);
  return Array.from({ length: len }, (_, i) => (a[i] ?? 0) + (b[i] ?? 0));
}
export function polynomialMul(a, b) {
  if (!a.length || !b.length) return [0];
  const out = new Array(a.length + b.length - 1).fill(0);
  a.forEach((av, i) => b.forEach((bv, j) => { out[i + j] += av * bv; }));
  return out;
}
export function derivative(fn, x, h = 1e-6) {
  return (fn(x + h) - fn(x - h)) / (2 * h);
}
export function integrate(fn, a, b, steps = 1000) {
  if (!Number.isInteger(steps) || steps < 2) throw new RangeError('steps must be an integer >= 2');
  const n = steps % 2 ? steps + 1 : steps;
  const h = (b - a) / n;
  let total = fn(a) + fn(b);
  for (let i = 1; i < n; i++) total += (i % 2 ? 4 : 2) * fn(a + i * h);
  return (total * h) / 3;
}
export function bisectRoot(fn, lo, hi, { tolerance = 1e-12, maxIterations = 200 } = {}) {
  let flo = fn(lo);
  let fhi = fn(hi);
  if (flo === 0) return lo;
  if (fhi === 0) return hi;
  if (Math.sign(flo) === Math.sign(fhi)) throw new RangeError('root is not bracketed');
  for (let i = 0; i < maxIterations; i++) {
    const mid = (lo + hi) / 2;
    const fm = fn(mid);
    if (Math.abs(fm) < tolerance || (hi - lo) / 2 < tolerance) return mid;
    if (Math.sign(fm) === Math.sign(flo)) { lo = mid; flo = fm; }
    else { hi = mid; fhi = fm; }
  }
  return (lo + hi) / 2;
}
export function newtonRoot(fn, x0, { tolerance = 1e-12, maxIterations = 100 } = {}) {
  let x = x0;
  for (let i = 0; i < maxIterations; i++) {
    const fx = fn(x);
    if (Math.abs(fx) < tolerance) return x;
    const slope = derivative(fn, x);
    if (slope === 0) throw new RangeError('zero derivative in Newton method');
    x -= fx / slope;
  }
  return x;
}
export class SeededRandom {
  #state;
  constructor(seed = 1) {
    this.#state = (typeof seed === 'string' ? SeededRandom.hashSeed(seed) : seed >>> 0) || 0x9e3779b9;
  }
  static hashSeed(text) {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }
  nextUint32() {
    let t = (this.#state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  }
  next() { return this.nextUint32() / 4294967296; }
  range(lo, hi) { return lo + this.next() * (hi - lo); }
  int(lo, hiInclusive) {
    if (!Number.isInteger(lo) || !Number.isInteger(hiInclusive) || hiInclusive < lo) throw new RangeError('bad int range');
    return lo + Math.floor(this.next() * (hiInclusive - lo + 1));
  }
  bool(probability = 0.5) { return this.next() < probability; }
  choice(items) {
    if (!items.length) throw new RangeError('choice from empty array');
    return items[Math.floor(this.next() * items.length)];
  }
  shuffle(items) {
    const arr = [...items];
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }
  sample(items, k) {
    if (k > items.length) throw new RangeError('sample larger than population');
    return this.shuffle(items).slice(0, k);
  }
  gaussian(meanValue = 0, stddevValue = 1) {
    let u = 0;
    let v = 0;
    while (u === 0) u = this.next();
    while (v === 0) v = this.next();
    return meanValue + stddevValue * Math.sqrt(-2 * Math.log(u)) * Math.cos(TAU * v);
  }
  weightedChoice(items, weights) {
    if (items.length !== weights.length || !items.length) throw new RangeError('items/weights mismatch');
    const total = sum(weights);
    if (!(total > 0)) throw new RangeError('weights must sum to a positive value');
    let r = this.next() * total;
    for (let i = 0; i < items.length; i++) {
      r -= weights[i];
      if (r < 0) return items[i];
    }
    return items.at(-1);
  }
}
export function degreesToRadians(deg) { return (deg * Math.PI) / 180; }
export function radiansToDegrees(rad) { return (rad * 180) / Math.PI; }
export function normalizeAngle(angle) {
  const wrapped = mod(angle + Math.PI, TAU) - Math.PI;
  return wrapped === -Math.PI ? Math.PI : wrapped;
}
export function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371.0088;
  const dLat = degreesToRadians(lat2 - lat1);
  const dLon = degreesToRadians(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(degreesToRadians(lat1)) * Math.cos(degreesToRadians(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}
export function pointInPolygon(point, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].x ?? polygon[i][0];
    const yi = polygon[i].y ?? polygon[i][1];
    const xj = polygon[j].x ?? polygon[j][0];
    const yj = polygon[j].y ?? polygon[j][1];
    const px = point.x ?? point[0];
    const py = point.y ?? point[1];
    if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
export function polygonArea(polygon) {
  let area = 0;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i];
    const b = polygon[(i + 1) % polygon.length];
    area += (a.x ?? a[0]) * (b.y ?? b[1]) - (b.x ?? b[0]) * (a.y ?? a[1]);
  }
  return area / 2;
}
export function kMeans(points, k, { iterations = 100, seed = 1 } = {}) {
  if (!points.length || k < 1 || k > points.length) throw new RangeError('bad k for kMeans');
  const rng = new SeededRandom(seed);
  let centroids = rng.sample(points, k).map((p) => [...p]);
  let assignments = new Array(points.length).fill(0);
  const dist2 = (a, b) => sum(a.map((v, i) => (v - b[i]) ** 2));
  for (let iter = 0; iter < iterations; iter++) {
    let changed = false;
    points.forEach((point, i) => {
      let best = 0;
      let bestDist = Infinity;
      centroids.forEach((centroid, c) => {
        const d = dist2(point, centroid);
        if (d < bestDist) { bestDist = d; best = c; }
      });
      if (assignments[i] !== best) { assignments[i] = best; changed = true; }
    });
    const next = centroids.map((centroid, c) => {
      const members = points.filter((_, i) => assignments[i] === c);
      if (!members.length) return centroid;
      return centroid.map((_, dim) => mean(members.map((p) => p[dim])));
    });
    centroids = next;
    if (!changed && iter > 0) break;
  }
  return { centroids, assignments };
}
