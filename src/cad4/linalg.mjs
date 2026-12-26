// Dense and sparse linear algebra for CAD4 FEM.
// Matrices are arrays of Float64Array rows unless stated otherwise.

export function zeros(n) {
  return new Float64Array(n);
}
export function ones(n) {
  const v = new Float64Array(n);
  v.fill(1);
  return v;
}
export function vecFrom(a) {
  return Float64Array.from(a);
}
export function dot(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}
export function norm(a) {
  return Math.sqrt(dot(a, a));
}
export function normInf(a) {
  let m = 0;
  for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i]));
  return m;
}
export function axpy(alpha, x, y) {
  const out = Float64Array.from(y);
  for (let i = 0; i < x.length; i++) out[i] += alpha * x[i];
  return out;
}
export function scaleVec(alpha, x) {
  const out = new Float64Array(x.length);
  for (let i = 0; i < x.length; i++) out[i] = alpha * x[i];
  return out;
}
export function addVec(a, b) {
  const out = new Float64Array(a.length);
  for (let i = 0; i < a.length; i++) out[i] = a[i] + b[i];
  return out;
}
export function subVec(a, b) {
  const out = new Float64Array(a.length);
  for (let i = 0; i < a.length; i++) out[i] = a[i] - b[i];
  return out;
}
export function normalize(a) {
  const n = norm(a);
  if (n === 0) throw new Error('cannot normalize zero vector');
  return scaleVec(1 / n, a);
}
export function cross3(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}
export function zeroMatrix(rows, cols = rows) {
  const m = [];
  for (let i = 0; i < rows; i++) m.push(new Float64Array(cols));
  return m;
}
export function identity(n) {
  const m = zeroMatrix(n);
  for (let i = 0; i < n; i++) m[i][i] = 1;
  return m;
}
export function copyMatrix(a) {
  return a.map((row) => Float64Array.from(row));
}
export function transpose(a) {
  const rows = a.length;
  const cols = rows ? a[0].length : 0;
  const out = zeroMatrix(cols, rows);
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) out[j][i] = a[i][j];
  }
  return out;
}
export function matVec(a, x) {
  const out = new Float64Array(a.length);
  for (let i = 0; i < a.length; i++) {
    let s = 0;
    const row = a[i];
    for (let j = 0; j < x.length; j++) s += row[j] * x[j];
    out[i] = s;
  }
  return out;
}
export function matMat(a, b) {
  const rows = a.length;
  const inner = b.length;
  const cols = inner ? b[0].length : 0;
  const out = zeroMatrix(rows, cols);
  for (let i = 0; i < rows; i++) {
    for (let k = 0; k < inner; k++) {
      const aik = a[i][k];
      if (aik === 0) continue;
      for (let j = 0; j < cols; j++) out[i][j] += aik * b[k][j];
    }
  }
  return out;
}
export function addMatrix(a, b, alpha = 1) {
  const out = copyMatrix(a);
  for (let i = 0; i < a.length; i++) {
    for (let j = 0; j < a[i].length; j++) out[i][j] += alpha * b[i][j];
  }
  return out;
}
export function scaleMatrix(alpha, a) {
  return a.map((row) => scaleVec(alpha, row));
}
export function outer(a, b) {
  const out = zeroMatrix(a.length, b.length);
  for (let i = 0; i < a.length; i++) {
    for (let j = 0; j < b.length; j++) out[i][j] = a[i] * b[j];
  }
  return out;
}
export function frobenius(a) {
  let s = 0;
  for (const row of a) for (const v of row) s += v * v;
  return Math.sqrt(s);
}
export function symmetryError(a) {
  let m = 0;
  for (let i = 0; i < a.length; i++) {
    for (let j = i + 1; j < a.length; j++) {
      m = Math.max(m, Math.abs(a[i][j] - a[j][i]));
    }
  }
  return m;
}
export function symmetrize(a) {
  const out = copyMatrix(a);
  for (let i = 0; i < a.length; i++) {
    for (let j = i + 1; j < a.length; j++) {
      const v = 0.5 * (a[i][j] + a[j][i]);
      out[i][j] = v;
      out[j][i] = v;
    }
  }
  return out;
}
// B^T * D * B, the workhorse of every element stiffness below.
export function btDb(b, d) {
  return matMat(transpose(b), matMat(d, b));
}
export function quadraticForm(x, a) {
  return dot(x, matVec(a, x));
}
export function det2(a) {
  return a[0][0] * a[1][1] - a[0][1] * a[1][0];
}
export function inv2(a) {
  const det = det2(a);
  if (Math.abs(det) < 1e-300) throw new Error('singular 2x2 matrix');
  const s = 1 / det;
  return [
    Float64Array.from([a[1][1] * s, -a[0][1] * s]),
    Float64Array.from([-a[1][0] * s, a[0][0] * s]),
  ];
}
export function det3(a) {
  const t1 = a[0][0] * (a[1][1] * a[2][2] - a[1][2] * a[2][1]);
  const t2 = a[0][1] * (a[1][0] * a[2][2] - a[1][2] * a[2][0]);
  const t3 = a[0][2] * (a[1][0] * a[2][1] - a[1][1] * a[2][0]);
  return t1 - t2 + t3;
}
export function inv3(a) {
  const det = det3(a);
  if (Math.abs(det) < 1e-300) throw new Error('singular 3x3 matrix');
  const cof = zeroMatrix(3);
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      const rows = [0, 1, 2].filter((r) => r !== i);
      const cols = [0, 1, 2].filter((c) => c !== j);
      const minor = a[rows[0]][cols[0]] * a[rows[1]][cols[1]]
        - a[rows[0]][cols[1]] * a[rows[1]][cols[0]];
      cof[i][j] = ((i + j) % 2 === 0 ? 1 : -1) * minor;
    }
  }
  return scaleMatrix(1 / det, transpose(cof));
}
// General dense inverse by Gauss-Jordan with partial pivoting.
export function inverse(a) {
  const n = a.length;
  const aug = a.map((row, i) => {
    const r = new Float64Array(2 * n);
    r.set(row);
    r[n + i] = 1;
    return r;
  });
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(aug[r][col]) > Math.abs(aug[pivot][col])) pivot = r;
    }
    if (Math.abs(aug[pivot][col]) < 1e-300) throw new Error('singular matrix');
    if (pivot !== col) {
      const tmp = aug[col];
      aug[col] = aug[pivot];
      aug[pivot] = tmp;
    }
    const d = aug[col][col];
    for (let j = 0; j < 2 * n; j++) aug[col][j] /= d;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = aug[r][col];
      if (f === 0) continue;
      for (let j = 0; j < 2 * n; j++) aug[r][j] -= f * aug[col][j];
    }
  }
  return aug.map((row) => row.slice(n));
}
// LU factorization with partial pivoting; returns solver closure data.
export function luFactor(a) {
  const n = a.length;
  const lu = copyMatrix(a);
  const perm = Array.from({ length: n }, (_, i) => i);
  let sign = 1;
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(lu[r][col]) > Math.abs(lu[pivot][col])) pivot = r;
    }
    if (Math.abs(lu[pivot][col]) < 1e-300) throw new Error('singular matrix in LU');
    if (pivot !== col) {
      const tmp = lu[col];
      lu[col] = lu[pivot];
      lu[pivot] = tmp;
      const tp = perm[col];
      perm[col] = perm[pivot];
      perm[pivot] = tp;
      sign = -sign;
    }
    for (let r = col + 1; r < n; r++) {
      const f = lu[r][col] / lu[col][col];
      lu[r][col] = f;
      for (let j = col + 1; j < n; j++) lu[r][j] -= f * lu[col][j];
    }
  }
  return { lu, perm, sign, n };
}
export function luSolve(fact, b) {
  const { lu, perm, n } = fact;
  const y = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let s = b[perm[i]];
    for (let j = 0; j < i; j++) s -= lu[i][j] * y[j];
    y[i] = s;
  }
  const x = new Float64Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let s = y[i];
    for (let j = i + 1; j < n; j++) s -= lu[i][j] * x[j];
    x[i] = s / lu[i][i];
  }
  return x;
}
export function solveDense(a, b) {
  return luSolve(luFactor(a), b);
}
export function determinant(a) {
  const f = luFactor(a);
  let d = f.sign;
  for (let i = 0; i < f.n; i++) d *= f.lu[i][i];
  return d;
}
// Cholesky for symmetric positive definite systems (stiffness after BCs).
export function choleskyFactor(a) {
  const n = a.length;
  const l = zeroMatrix(n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let s = a[i][j];
      for (let k = 0; k < j; k++) s -= l[i][k] * l[j][k];
      if (i === j) {
        if (s <= 0) throw new Error(`matrix not positive definite at ${i}: ${s}`);
        l[i][j] = Math.sqrt(s);
      } else {
        l[i][j] = s / l[j][j];
      }
    }
  }
  return l;
}
export function choleskySolve(l, b) {
  const n = l.length;
  const y = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let s = b[i];
    for (let k = 0; k < i; k++) s -= l[i][k] * y[k];
    y[i] = s / l[i][i];
  }
  const x = new Float64Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let s = y[i];
    for (let k = i + 1; k < n; k++) s -= l[k][i] * x[k];
    x[i] = s / l[i][i];
  }
  return x;
}
export function solveSPD(a, b) {
  return choleskySolve(choleskyFactor(a), b);
}
// LDL^T factorization; tolerates indefinite matrices with nonzero pivots.
export function ldltFactor(a) {
  const n = a.length;
  const l = identity(n);
  const d = new Float64Array(n);
  for (let j = 0; j < n; j++) {
    let dj = a[j][j];
    for (let k = 0; k < j; k++) dj -= l[j][k] * l[j][k] * d[k];
    if (Math.abs(dj) < 1e-300) throw new Error('zero pivot in LDLT');
    d[j] = dj;
    for (let i = j + 1; i < n; i++) {
      let s = a[i][j];
      for (let k = 0; k < j; k++) s -= l[i][k] * l[j][k] * d[k];
      l[i][j] = s / dj;
    }
  }
  return { l, d };
}
export function ldltSolve(fact, b) {
  const { l, d } = fact;
  const n = d.length;
  const y = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let s = b[i];
    for (let k = 0; k < i; k++) s -= l[i][k] * y[k];
    y[i] = s;
  }
  for (let i = 0; i < n; i++) y[i] /= d[i];
  const x = new Float64Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let s = y[i];
    for (let k = i + 1; k < n; k++) s -= l[k][i] * x[k];
    x[i] = s;
  }
  return x;
}
// Cyclic Jacobi eigensolver for symmetric matrices.
export function jacobiEigen(a, tol = 1e-12, maxSweeps = 100) {
  const n = a.length;
  const m = copyMatrix(a);
  const v = identity(n);
  for (let sweep = 0; sweep < maxSweeps; sweep++) {
    let off = 0;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) off += m[i][j] * m[i][j];
    }
    if (Math.sqrt(off) < tol * Math.max(1, frobenius(a))) break;
    for (let p = 0; p < n; p++) {
      for (let q = p + 1; q < n; q++) {
        if (Math.abs(m[p][q]) < 1e-300) continue;
        const theta = 0.5 * Math.atan2(2 * m[p][q], m[q][q] - m[p][p]);
        const c = Math.cos(theta);
        const s = Math.sin(theta);
        for (let k = 0; k < n; k++) {
          const mkp = m[k][p];
          const mkq = m[k][q];
          m[k][p] = c * mkp - s * mkq;
          m[k][q] = s * mkp + c * mkq;
        }
        for (let k = 0; k < n; k++) {
          const mpk = m[p][k];
          const mqk = m[q][k];
          m[p][k] = c * mpk - s * mqk;
          m[q][k] = s * mpk + c * mqk;
        }
        for (let k = 0; k < n; k++) {
          const vkp = v[k][p];
          const vkq = v[k][q];
          v[k][p] = c * vkp - s * vkq;
          v[k][q] = s * vkp + c * vkq;
        }
      }
    }
  }
  const pairs = [];
  for (let i = 0; i < n; i++) {
    const vec = new Float64Array(n);
    for (let k = 0; k < n; k++) vec[k] = v[k][i];
    pairs.push({ value: m[i][i], vector: vec });
  }
  pairs.sort((x, y) => x.value - y.value);
  return {
    values: pairs.map((p) => p.value),
    vectors: pairs.map((p) => p.vector),
  };
}
// Power iteration for the dominant eigenpair of a matvec operator.
export function powerIteration(matvec, n, options = {}) {
  const tol = options.tol ?? 1e-10;
  const maxIter = options.maxIter ?? 10000;
  let x = options.start ? normalize(Float64Array.from(options.start)) : null;
  if (!x) {
    x = new Float64Array(n);
    for (let i = 0; i < n; i++) x[i] = 1 + 0.01 * i;
    x = normalize(x);
  }
  let lambda = 0;
  for (let iter = 0; iter < maxIter; iter++) {
    const y = matvec(x);
    const next = dot(x, y);
    const ny = norm(y);
    if (ny === 0) return { value: 0, vector: x, iterations: iter };
    x = scaleVec(1 / ny, y);
    if (Math.abs(next - lambda) < tol * Math.max(1, Math.abs(next)) && iter > 0) {
      lambda = next;
      return { value: lambda, vector: x, iterations: iter + 1 };
    }
    lambda = next;
  }
  return { value: lambda, vector: x, iterations: maxIter };
}
// Inverse iteration with Rayleigh shift for eigenpair nearest the shift.
export function inverseIteration(a, shift = 0, options = {}) {
  const n = a.length;
  const shifted = copyMatrix(a);
  for (let i = 0; i < n; i++) shifted[i][i] -= shift;
  const fact = luFactor(shifted);
  const tol = options.tol ?? 1e-10;
  const maxIter = options.maxIter ?? 1000;
  let x = new Float64Array(n);
  for (let i = 0; i < n; i++) x[i] = 1 + 0.1 * Math.sin(i + 1);
  x = normalize(x);
  let lambda = shift;
  for (let iter = 0; iter < maxIter; iter++) {
    const y = luSolve(fact, x);
    x = normalize(y);
    const next = quadraticForm(x, a);
    if (Math.abs(next - lambda) < tol * Math.max(1, Math.abs(next)) && iter > 0) {
      return { value: next, vector: x, iterations: iter + 1 };
    }
    lambda = next;
  }
  return { value: lambda, vector: x, iterations: maxIter };
}
// Sparse matrix in compressed sparse row form.
export class CSRMatrix {
  constructor(nRows, nCols, rowPtr, colIdx, values) {
    this.nRows = nRows;
    this.nCols = nCols;
    this.rowPtr = rowPtr;
    this.colIdx = colIdx;
    this.values = values;
  }
  static fromTriplets(nRows, nCols, rows, cols, vals) {
    const buckets = Array.from({ length: nRows }, () => new Map());
    for (let k = 0; k < rows.length; k++) {
      const bucket = buckets[rows[k]];
      bucket.set(cols[k], (bucket.get(cols[k]) ?? 0) + vals[k]);
    }
    const rowPtr = new Int32Array(nRows + 1);
    const colList = [];
    const valList = [];
    for (let i = 0; i < nRows; i++) {
      const entries = [...buckets[i].entries()].sort((a, b) => a[0] - b[0]);
      for (const [j, v] of entries) {
        if (v !== 0) {
          colList.push(j);
          valList.push(v);
        }
      }
      rowPtr[i + 1] = colList.length;
    }
    return new CSRMatrix(
      nRows,
      nCols,
      rowPtr,
      Int32Array.from(colList),
      Float64Array.from(valList),
    );
  }
  static fromDense(a) {
    const rows = [];
    const cols = [];
    const vals = [];
    for (let i = 0; i < a.length; i++) {
      for (let j = 0; j < a[i].length; j++) {
        if (a[i][j] !== 0) {
          rows.push(i);
          cols.push(j);
          vals.push(a[i][j]);
        }
      }
    }
    return CSRMatrix.fromTriplets(a.length, a.length ? a[0].length : 0, rows, cols, vals);
  }
  get nnz() {
    return this.values.length;
  }
  matVec(x) {
    const out = new Float64Array(this.nRows);
    for (let i = 0; i < this.nRows; i++) {
      let s = 0;
      for (let k = this.rowPtr[i]; k < this.rowPtr[i + 1]; k++) {
        s += this.values[k] * x[this.colIdx[k]];
      }
      out[i] = s;
    }
    return out;
  }
  get(i, j) {
    for (let k = this.rowPtr[i]; k < this.rowPtr[i + 1]; k++) {
      if (this.colIdx[k] === j) return this.values[k];
      if (this.colIdx[k] > j) break;
    }
    return 0;
  }
  diagonal() {
    const d = new Float64Array(Math.min(this.nRows, this.nCols));
    for (let i = 0; i < d.length; i++) d[i] = this.get(i, i);
    return d;
  }
  toDense() {
    const out = zeroMatrix(this.nRows, this.nCols);
    for (let i = 0; i < this.nRows; i++) {
      for (let k = this.rowPtr[i]; k < this.rowPtr[i + 1]; k++) {
        out[i][this.colIdx[k]] = this.values[k];
      }
    }
    return out;
  }
  transpose() {
    const rows = [];
    const cols = [];
    const vals = [];
    for (let i = 0; i < this.nRows; i++) {
      for (let k = this.rowPtr[i]; k < this.rowPtr[i + 1]; k++) {
        rows.push(this.colIdx[k]);
        cols.push(i);
        vals.push(this.values[k]);
      }
    }
    return CSRMatrix.fromTriplets(this.nCols, this.nRows, rows, cols, vals);
  }
  add(other, alpha = 1) {
    const rows = [];
    const cols = [];
    const vals = [];
    for (let i = 0; i < this.nRows; i++) {
      for (let k = this.rowPtr[i]; k < this.rowPtr[i + 1]; k++) {
        rows.push(i);
        cols.push(this.colIdx[k]);
        vals.push(this.values[k]);
      }
    }
    for (let i = 0; i < other.nRows; i++) {
      for (let k = other.rowPtr[i]; k < other.rowPtr[i + 1]; k++) {
        rows.push(i);
        cols.push(other.colIdx[k]);
        vals.push(alpha * other.values[k]);
      }
    }
    return CSRMatrix.fromTriplets(this.nRows, this.nCols, rows, cols, vals);
  }
  scale(alpha) {
    return new CSRMatrix(
      this.nRows,
      this.nCols,
      Int32Array.from(this.rowPtr),
      Int32Array.from(this.colIdx),
      scaleVec(alpha, this.values),
    );
  }
  // Extract the submatrix on the given index set (free DOFs).
  submatrix(indices) {
    const map = new Map(indices.map((v, i) => [v, i]));
    const rows = [];
    const cols = [];
    const vals = [];
    for (let a = 0; a < indices.length; a++) {
      const i = indices[a];
      for (let k = this.rowPtr[i]; k < this.rowPtr[i + 1]; k++) {
        const b = map.get(this.colIdx[k]);
        if (b !== undefined) {
          rows.push(a);
          cols.push(b);
          vals.push(this.values[k]);
        }
      }
    }
    return CSRMatrix.fromTriplets(indices.length, indices.length, rows, cols, vals);
  }
  symmetryError() {
    let m = 0;
    for (let i = 0; i < this.nRows; i++) {
      for (let k = this.rowPtr[i]; k < this.rowPtr[i + 1]; k++) {
        const j = this.colIdx[k];
        m = Math.max(m, Math.abs(this.values[k] - this.get(j, i)));
      }
    }
    return m;
  }
}
// Triplet accumulator used by assemblers.
export class TripletBuilder {
  constructor(nRows, nCols = nRows) {
    this.nRows = nRows;
    this.nCols = nCols;
    this.rows = [];
    this.cols = [];
    this.vals = [];
  }
  add(i, j, v) {
    if (v !== 0) {
      this.rows.push(i);
      this.cols.push(j);
      this.vals.push(v);
    }
  }
  addBlock(dofs, ke, alpha = 1) {
    for (let a = 0; a < dofs.length; a++) {
      for (let b = 0; b < dofs.length; b++) {
        this.add(dofs[a], dofs[b], alpha * ke[a][b]);
      }
    }
  }
  build() {
    return CSRMatrix.fromTriplets(this.nRows, this.nCols, this.rows, this.cols, this.vals);
  }
}
// Conjugate gradient for SPD sparse systems.
export function conjugateGradient(a, b, options = {}) {
  const tol = options.tol ?? 1e-10;
  const maxIter = options.maxIter ?? Math.max(1000, 10 * b.length);
  const matvec = typeof a === 'function' ? a : (x) => a.matVec(x);
  let x = options.x0 ? Float64Array.from(options.x0) : new Float64Array(b.length);
  let r = subVec(b, matvec(x));
  let p = Float64Array.from(r);
  let rs = dot(r, r);
  const bNorm = Math.max(norm(b), 1e-300);
  if (Math.sqrt(rs) / bNorm < tol) return { x, iterations: 0, residual: Math.sqrt(rs) };
  for (let iter = 1; iter <= maxIter; iter++) {
    const ap = matvec(p);
    const pap = dot(p, ap);
    if (pap <= 0) throw new Error('CG breakdown: matrix not positive definite');
    const alpha = rs / pap;
    x = axpy(alpha, p, x);
    r = axpy(-alpha, ap, r);
    const rsNext = dot(r, r);
    if (Math.sqrt(rsNext) / bNorm < tol) {
      return { x, iterations: iter, residual: Math.sqrt(rsNext) };
    }
    p = axpy(rsNext / rs, p, r);
    rs = rsNext;
  }
  return { x, iterations: maxIter, residual: Math.sqrt(rs) };
}
// Preconditioned CG; preconditioner is a function z = M^-1 r.
export function preconditionedCG(a, b, applyPrecond, options = {}) {
  const tol = options.tol ?? 1e-10;
  const maxIter = options.maxIter ?? Math.max(1000, 10 * b.length);
  const matvec = typeof a === 'function' ? a : (x) => a.matVec(x);
  let x = options.x0 ? Float64Array.from(options.x0) : new Float64Array(b.length);
  let r = subVec(b, matvec(x));
  let z = applyPrecond(r);
  let p = Float64Array.from(z);
  let rz = dot(r, z);
  const bNorm = Math.max(norm(b), 1e-300);
  for (let iter = 1; iter <= maxIter; iter++) {
    const ap = matvec(p);
    const pap = dot(p, ap);
    if (pap <= 0) throw new Error('PCG breakdown: matrix not positive definite');
    const alpha = rz / pap;
    x = axpy(alpha, p, x);
    r = axpy(-alpha, ap, r);
    if (norm(r) / bNorm < tol) return { x, iterations: iter, residual: norm(r) };
    z = applyPrecond(r);
    const rzNext = dot(r, z);
    p = axpy(rzNext / rz, p, z);
    rz = rzNext;
  }
  return { x, iterations: maxIter, residual: norm(r) };
}
export function jacobiPreconditioner(a) {
  const diag = a.diagonal();
  for (let i = 0; i < diag.length; i++) {
    if (diag[i] === 0) throw new Error(`zero diagonal at ${i} in Jacobi preconditioner`);
  }
  return (r) => {
    const z = new Float64Array(r.length);
    for (let i = 0; i < r.length; i++) z[i] = r[i] / diag[i];
    return z;
  };
}
// SSOR preconditioner sweep on a CSR matrix.
export function ssorPreconditioner(a, omega = 1.2) {
  const diag = a.diagonal();
  return (r) => {
    const n = r.length;
    const z = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let s = r[i];
      for (let k = a.rowPtr[i]; k < a.rowPtr[i + 1]; k++) {
        const j = a.colIdx[k];
        if (j < i) s -= a.values[k] * z[j];
      }
      z[i] = (omega * s) / diag[i];
    }
    for (let i = n - 1; i >= 0; i--) {
      let s = 0;
      for (let k = a.rowPtr[i]; k < a.rowPtr[i + 1]; k++) {
        const j = a.colIdx[k];
        if (j > i) s += a.values[k] * z[j];
      }
      z[i] -= (omega * s) / diag[i];
    }
    return z;
  };
}
// GMRES(m) for nonsymmetric systems, with modified Gram-Schmidt.
export function gmres(a, b, options = {}) {
  const tol = options.tol ?? 1e-10;
  const restart = options.restart ?? 30;
  const maxOuter = options.maxOuter ?? 100;
  const matvec = typeof a === 'function' ? a : (x) => a.matVec(x);
  const n = b.length;
  let x = options.x0 ? Float64Array.from(options.x0) : new Float64Array(n);
  const bNorm = Math.max(norm(b), 1e-300);
  let totalIter = 0;
  for (let outer = 0; outer < maxOuter; outer++) {
    const r0 = subVec(b, matvec(x));
    const beta = norm(r0);
    if (beta / bNorm < tol) return { x, iterations: totalIter, residual: beta };
    const vs = [scaleVec(1 / beta, r0)];
    const h = zeroMatrix(restart + 1, restart);
    const g = new Float64Array(restart + 1);
    g[0] = beta;
    const cs = new Float64Array(restart);
    const sn = new Float64Array(restart);
    let inner = 0;
    for (let j = 0; j < restart; j++) {
      inner = j + 1;
      totalIter++;
      let w = matvec(vs[j]);
      for (let i = 0; i <= j; i++) {
        h[i][j] = dot(w, vs[i]);
        w = axpy(-h[i][j], vs[i], w);
      }
      h[j + 1][j] = norm(w);
      if (h[j + 1][j] > 0) vs.push(scaleVec(1 / h[j + 1][j], w));
      for (let i = 0; i < j; i++) {
        const t1 = cs[i] * h[i][j] + sn[i] * h[i + 1][j];
        const t2 = -sn[i] * h[i][j] + cs[i] * h[i + 1][j];
        h[i][j] = t1;
        h[i + 1][j] = t2;
      }
      const denom = Math.hypot(h[j][j], h[j + 1][j]);
      if (denom === 0) break;
      cs[j] = h[j][j] / denom;
      sn[j] = h[j + 1][j] / denom;
      h[j][j] = cs[j] * h[j][j] + sn[j] * h[j + 1][j];
      h[j + 1][j] = 0;
      const tg = cs[j] * g[j];
      g[j + 1] = -sn[j] * g[j];
      g[j] = tg;
      if (Math.abs(g[j + 1]) / bNorm < tol) break;
    }
    const y = new Float64Array(inner);
    for (let i = inner - 1; i >= 0; i--) {
      let s = g[i];
      for (let j = i + 1; j < inner; j++) s -= h[i][j] * y[j];
      y[i] = s / h[i][i];
    }
    for (let j = 0; j < inner; j++) x = axpy(y[j], vs[j], x);
  }
  const residual = norm(subVec(b, matvec(x)));
  return { x, iterations: totalIter, residual };
}
// Orthonormalize columns (modified Gram-Schmidt), dropping dependent ones.
export function orthonormalize(vectors) {
  const out = [];
  for (const v0 of vectors) {
    let v = Float64Array.from(v0);
    for (const q of out) v = axpy(-dot(v, q), q, v);
    const n = norm(v);
    if (n > 1e-12) out.push(scaleVec(1 / n, v));
  }
  return out;
}
// Condition estimate via power + inverse iteration on dense SPD matrix.
export function conditionEstimate(a) {
  const hi = powerIteration((x) => matVec(a, x), a.length, { tol: 1e-8 });
  const lo = inverseIteration(a, 0, { tol: 1e-8 });
  if (lo.value === 0) return Infinity;
  return Math.abs(hi.value / lo.value);
}
