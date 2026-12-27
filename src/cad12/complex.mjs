export const EPS = 1e-12;
export function cx(re = 0, im = 0) {
  if (!Number.isFinite(re) || !Number.isFinite(im)) throw new TypeError('complex parts must be finite');
  return { re, im };
}
export function isCx(z) {
  return z !== null && typeof z === 'object' && Number.isFinite(z.re) && Number.isFinite(z.im);
}
export function toCx(z) {
  if (typeof z === 'number') return cx(z, 0);
  if (isCx(z)) return cx(z.re, z.im);
  if (Array.isArray(z) && z.length === 2) return cx(z[0], z[1]);
  throw new TypeError('cannot convert value to complex');
}
export function cAdd(a, b) {
  const x = toCx(a);
  const y = toCx(b);
  return cx(x.re + y.re, x.im + y.im);
}
export function cSub(a, b) {
  const x = toCx(a);
  const y = toCx(b);
  return cx(x.re - y.re, x.im - y.im);
}
export function cMul(a, b) {
  const x = toCx(a);
  const y = toCx(b);
  return cx(x.re * y.re - x.im * y.im, x.re * y.im + x.im * y.re);
}
export function cDiv(a, b) {
  const x = toCx(a);
  const y = toCx(b);
  const d = y.re * y.re + y.im * y.im;
  if (d < EPS) throw new RangeError('complex division by zero');
  return cx((x.re * y.re + x.im * y.im) / d, (x.im * y.re - x.re * y.im) / d);
}
export function cConj(a) {
  const x = toCx(a);
  return cx(x.re, -x.im);
}
export function cNeg(a) {
  const x = toCx(a);
  return cx(-x.re, -x.im);
}
export function cScale(a, s) {
  const x = toCx(a);
  if (!Number.isFinite(s)) throw new TypeError('scale must be finite');
  return cx(x.re * s, x.im * s);
}
export function cAbs(a) {
  const x = toCx(a);
  return Math.hypot(x.re, x.im);
}
export function cAbs2(a) {
  const x = toCx(a);
  return x.re * x.re + x.im * x.im;
}
export function cArg(a) {
  const x = toCx(a);
  return Math.atan2(x.im, x.re);
}
export function cPolar(magnitude, angleRad) {
  if (!Number.isFinite(magnitude) || !Number.isFinite(angleRad)) throw new TypeError('polar parts must be finite');
  return cx(magnitude * Math.cos(angleRad), magnitude * Math.sin(angleRad));
}
export function cFromPolarDeg(magnitude, angleDeg) {
  return cPolar(magnitude, angleDeg * Math.PI / 180);
}
export function cExp(a) {
  const x = toCx(a);
  const m = Math.exp(x.re);
  return cx(m * Math.cos(x.im), m * Math.sin(x.im));
}
export function cLog(a) {
  const x = toCx(a);
  const m = cAbs(x);
  if (m < EPS) throw new RangeError('log of zero');
  return cx(Math.log(m), cArg(x));
}
export function cSqrt(a) {
  const x = toCx(a);
  const r = cAbs(x);
  const u = Math.sqrt(Math.max(0, (r + x.re) / 2));
  const v = Math.sqrt(Math.max(0, (r - x.re) / 2));
  return cx(u, x.im < 0 ? -v : v);
}
export function cPowInt(a, n) {
  if (!Number.isInteger(n)) throw new TypeError('exponent must be integer');
  if (n === 0) return cx(1, 0);
  let base = toCx(a);
  let exp = Math.abs(n);
  let result = cx(1, 0);
  while (exp > 0) {
    if (exp % 2 === 1) result = cMul(result, base);
    exp = Math.floor(exp / 2);
    if (exp > 0) base = cMul(base, base);
  }
  return n < 0 ? cDiv(cx(1, 0), result) : result;
}
export function cInv(a) {
  return cDiv(cx(1, 0), a);
}
export function cSinh(a) {
  const x = toCx(a);
  return cx(Math.sinh(x.re) * Math.cos(x.im), Math.cosh(x.re) * Math.sin(x.im));
}
export function cCosh(a) {
  const x = toCx(a);
  return cx(Math.cosh(x.re) * Math.cos(x.im), Math.sinh(x.re) * Math.sin(x.im));
}
export function cTanh(a) {
  return cDiv(cSinh(a), cCosh(a));
}
export function cEq(a, b, tol = 1e-9) {
  return cAbs(cSub(a, b)) <= tol;
}
export function cFormat(a, digits = 4) {
  const x = toCx(a);
  const sign = x.im < 0 ? '-' : '+';
  return `${x.re.toFixed(digits)}${sign}j${Math.abs(x.im).toFixed(digits)}`;
}
export function sumCx(list) {
  let total = cx(0, 0);
  for (const z of list) total = cAdd(total, z);
  return total;
}
export function zeros(n, m = n) {
  if (!Number.isInteger(n) || !Number.isInteger(m) || n < 0 || m < 0) throw new RangeError('bad matrix size');
  return Array.from({ length: n }, () => Array.from({ length: m }, () => 0));
}
export function zerosCx(n, m = n) {
  if (!Number.isInteger(n) || !Number.isInteger(m) || n < 0 || m < 0) throw new RangeError('bad matrix size');
  return Array.from({ length: n }, () => Array.from({ length: m }, () => cx(0, 0)));
}
export function identity(n) {
  const a = zeros(n);
  for (let i = 0; i < n; i++) a[i][i] = 1;
  return a;
}
export function identityCx(n) {
  const a = zerosCx(n);
  for (let i = 0; i < n; i++) a[i][i] = cx(1, 0);
  return a;
}
export function cloneMatrix(a) {
  return a.map((row) => row.slice());
}
export function cloneMatrixCx(a) {
  return a.map((row) => row.map((z) => cx(z.re, z.im)));
}
export function checkMatrix(a, name = 'matrix') {
  if (!Array.isArray(a) || a.length === 0) throw new TypeError(`${name} must be a non-empty array`);
  const width = a[0].length;
  for (const row of a) {
    if (!Array.isArray(row) || row.length !== width) throw new TypeError(`${name} is ragged`);
  }
  return { rows: a.length, cols: width };
}
export function transpose(a) {
  const { rows, cols } = checkMatrix(a);
  const out = zeros(cols, rows);
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) out[j][i] = a[i][j];
  }
  return out;
}
export function transposeCx(a) {
  const { rows, cols } = checkMatrix(a);
  const out = zerosCx(cols, rows);
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) out[j][i] = cx(a[i][j].re, a[i][j].im);
  }
  return out;
}
export function conjTransposeCx(a) {
  const { rows, cols } = checkMatrix(a);
  const out = zerosCx(cols, rows);
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) out[j][i] = cConj(a[i][j]);
  }
  return out;
}
export function matMul(a, b) {
  const left = checkMatrix(a, 'left');
  const right = checkMatrix(b, 'right');
  if (left.cols !== right.rows) throw new RangeError('matrix dimensions do not agree');
  const out = zeros(left.rows, right.cols);
  for (let i = 0; i < left.rows; i++) {
    for (let k = 0; k < left.cols; k++) {
      const aik = a[i][k];
      if (aik === 0) continue;
      for (let j = 0; j < right.cols; j++) out[i][j] += aik * b[k][j];
    }
  }
  return out;
}
export function matMulCx(a, b) {
  const left = checkMatrix(a, 'left');
  const right = checkMatrix(b, 'right');
  if (left.cols !== right.rows) throw new RangeError('matrix dimensions do not agree');
  const out = zerosCx(left.rows, right.cols);
  for (let i = 0; i < left.rows; i++) {
    for (let k = 0; k < left.cols; k++) {
      if (cAbs2(a[i][k]) === 0) continue;
      for (let j = 0; j < right.cols; j++) out[i][j] = cAdd(out[i][j], cMul(a[i][k], b[k][j]));
    }
  }
  return out;
}
export function matVec(a, x) {
  const { rows, cols } = checkMatrix(a);
  if (x.length !== cols) throw new RangeError('vector length does not agree');
  const out = new Array(rows).fill(0);
  for (let i = 0; i < rows; i++) {
    let sum = 0;
    for (let j = 0; j < cols; j++) sum += a[i][j] * x[j];
    out[i] = sum;
  }
  return out;
}
export function matVecCx(a, x) {
  const { rows, cols } = checkMatrix(a);
  if (x.length !== cols) throw new RangeError('vector length does not agree');
  const out = Array.from({ length: rows }, () => cx(0, 0));
  for (let i = 0; i < rows; i++) {
    let sum = cx(0, 0);
    for (let j = 0; j < cols; j++) sum = cAdd(sum, cMul(a[i][j], x[j]));
    out[i] = sum;
  }
  return out;
}
export function vecDot(a, b) {
  if (a.length !== b.length) throw new RangeError('vector lengths differ');
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
}
export function vecNorm(a) {
  return Math.hypot(...a);
}
export function vecNormInf(a) {
  let best = 0;
  for (const v of a) best = Math.max(best, Math.abs(v));
  return best;
}
export function vecNormInfCx(a) {
  let best = 0;
  for (const z of a) best = Math.max(best, cAbs(z));
  return best;
}
export function solveLinear(aIn, bIn) {
  const { rows, cols } = checkMatrix(aIn);
  if (rows !== cols || bIn.length !== rows) throw new RangeError('linear system must be square');
  const n = rows;
  const a = cloneMatrix(aIn);
  const b = bIn.slice();
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(a[r][col]) > Math.abs(a[pivot][col])) pivot = r;
    }
    if (Math.abs(a[pivot][col]) < 1e-14) throw new RangeError('singular matrix');
    if (pivot !== col) {
      const tmpRow = a[col];
      a[col] = a[pivot];
      a[pivot] = tmpRow;
      const tmpB = b[col];
      b[col] = b[pivot];
      b[pivot] = tmpB;
    }
    for (let r = col + 1; r < n; r++) {
      const factor = a[r][col] / a[col][col];
      if (factor === 0) continue;
      for (let k = col; k < n; k++) a[r][k] -= factor * a[col][k];
      b[r] -= factor * b[col];
    }
  }
  const x = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let sum = b[i];
    for (let k = i + 1; k < n; k++) sum -= a[i][k] * x[k];
    x[i] = sum / a[i][i];
  }
  return x;
}
export function solveLinearCx(aIn, bIn) {
  const { rows, cols } = checkMatrix(aIn);
  if (rows !== cols || bIn.length !== rows) throw new RangeError('linear system must be square');
  const n = rows;
  const a = cloneMatrixCx(aIn);
  const b = bIn.map((z) => cx(z.re, z.im));
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (cAbs(a[r][col]) > cAbs(a[pivot][col])) pivot = r;
    }
    if (cAbs(a[pivot][col]) < 1e-14) throw new RangeError('singular complex matrix');
    if (pivot !== col) {
      const tmpRow = a[col];
      a[col] = a[pivot];
      a[pivot] = tmpRow;
      const tmpB = b[col];
      b[col] = b[pivot];
      b[pivot] = tmpB;
    }
    for (let r = col + 1; r < n; r++) {
      const factor = cDiv(a[r][col], a[col][col]);
      if (cAbs2(factor) === 0) continue;
      for (let k = col; k < n; k++) a[r][k] = cSub(a[r][k], cMul(factor, a[col][k]));
      b[r] = cSub(b[r], cMul(factor, b[col]));
    }
  }
  const x = Array.from({ length: n }, () => cx(0, 0));
  for (let i = n - 1; i >= 0; i--) {
    let sum = b[i];
    for (let k = i + 1; k < n; k++) sum = cSub(sum, cMul(a[i][k], x[k]));
    x[i] = cDiv(sum, a[i][i]);
  }
  return x;
}
export function invertMatrixCx(aIn) {
  const { rows, cols } = checkMatrix(aIn);
  if (rows !== cols) throw new RangeError('only square matrices invert');
  const n = rows;
  const columns = [];
  for (let j = 0; j < n; j++) {
    const e = Array.from({ length: n }, (_, i) => cx(i === j ? 1 : 0, 0));
    columns.push(solveLinearCx(aIn, e));
  }
  const out = zerosCx(n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) out[i][j] = columns[j][i];
  }
  return out;
}
export function invertMatrix(aIn) {
  const { rows, cols } = checkMatrix(aIn);
  if (rows !== cols) throw new RangeError('only square matrices invert');
  const n = rows;
  const columns = [];
  for (let j = 0; j < n; j++) {
    const e = Array.from({ length: n }, (_, i) => (i === j ? 1 : 0));
    columns.push(solveLinear(aIn, e));
  }
  const out = zeros(n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) out[i][j] = columns[j][i];
  }
  return out;
}
export function determinant(aIn) {
  const { rows, cols } = checkMatrix(aIn);
  if (rows !== cols) throw new RangeError('determinant needs square matrix');
  const n = rows;
  const a = cloneMatrix(aIn);
  let det = 1;
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(a[r][col]) > Math.abs(a[pivot][col])) pivot = r;
    }
    if (Math.abs(a[pivot][col]) < 1e-15) return 0;
    if (pivot !== col) {
      const tmp = a[col];
      a[col] = a[pivot];
      a[pivot] = tmp;
      det = -det;
    }
    det *= a[col][col];
    for (let r = col + 1; r < n; r++) {
      const factor = a[r][col] / a[col][col];
      for (let k = col; k < n; k++) a[r][k] -= factor * a[col][k];
    }
  }
  return det;
}
export function conditionEstimateCx(a) {
  const inv = invertMatrixCx(a);
  let normA = 0;
  let normInv = 0;
  for (const row of a) for (const z of row) normA = Math.max(normA, cAbs(z));
  for (const row of inv) for (const z of row) normInv = Math.max(normInv, cAbs(z));
  return normA * normInv;
}
export function isSymmetricCx(a, tol = 1e-9) {
  const { rows, cols } = checkMatrix(a);
  if (rows !== cols) return false;
  for (let i = 0; i < rows; i++) {
    for (let j = i + 1; j < cols; j++) {
      if (!cEq(a[i][j], a[j][i], tol)) return false;
    }
  }
  return true;
}
export function quadraticFormCx(a, x) {
  const ax = matVecCx(a, x);
  let total = cx(0, 0);
  for (let i = 0; i < x.length; i++) total = cAdd(total, cMul(cConj(x[i]), ax[i]));
  return total;
}
export function eigenvalues2x2(a) {
  const trace = a[0][0] + a[1][1];
  const det = a[0][0] * a[1][1] - a[0][1] * a[1][0];
  const disc = trace * trace / 4 - det;
  if (disc >= 0) {
    const root = Math.sqrt(disc);
    return [cx(trace / 2 + root, 0), cx(trace / 2 - root, 0)];
  }
  const root = Math.sqrt(-disc);
  return [cx(trace / 2, root), cx(trace / 2, -root)];
}
export function solveTridiagonal(lower, diag, upper, rhs) {
  const n = diag.length;
  if (lower.length !== n - 1 || upper.length !== n - 1 || rhs.length !== n) throw new RangeError('bad tridiagonal sizes');
  const cStar = new Array(n - 1).fill(0);
  const dStar = new Array(n).fill(0);
  cStar[0] = upper[0] / diag[0];
  dStar[0] = rhs[0] / diag[0];
  for (let i = 1; i < n; i++) {
    const denom = diag[i] - lower[i - 1] * cStar[i - 1];
    if (Math.abs(denom) < EPS) throw new RangeError('singular tridiagonal system');
    if (i < n - 1) cStar[i] = upper[i] / denom;
    dStar[i] = (rhs[i] - lower[i - 1] * dStar[i - 1]) / denom;
  }
  const x = new Array(n).fill(0);
  x[n - 1] = dStar[n - 1];
  for (let i = n - 2; i >= 0; i--) x[i] = dStar[i] - cStar[i] * x[i + 1];
  return x;
}
export function interpolate(x, xs, ys) {
  if (xs.length !== ys.length || xs.length < 2) throw new RangeError('interpolation table needs pairs');
  if (x <= xs[0]) return ys[0];
  if (x >= xs[xs.length - 1]) return ys[ys.length - 1];
  for (let i = 1; i < xs.length; i++) {
    if (x <= xs[i]) {
      const t = (x - xs[i - 1]) / (xs[i] - xs[i - 1]);
      return ys[i - 1] + t * (ys[i] - ys[i - 1]);
    }
  }
  return ys[ys.length - 1];
}
export function clamp(value, low, high) {
  if (low > high) throw new RangeError('clamp bounds reversed');
  return Math.min(high, Math.max(low, value));
}
export function degToRad(deg) {
  return deg * Math.PI / 180;
}
export function radToDeg(rad) {
  return rad * 180 / Math.PI;
}
export function wrapAngle(rad) {
  let a = rad;
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a <= -Math.PI) a += 2 * Math.PI;
  return a;
}
