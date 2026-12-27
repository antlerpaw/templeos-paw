// Dense and sparse linear algebra for structural analysis (zero dependencies).
export function zeros(n, m = n) {
  const a = new Array(n);
  for (let i = 0; i < n; i++) a[i] = new Array(m).fill(0);
  return a;
}
export function eye(n) {
  const a = zeros(n);
  for (let i = 0; i < n; i++) a[i][i] = 1;
  return a;
}
export function cloneMat(a) {
  return a.map((row) => row.slice());
}
export function transpose(a) {
  const n = a.length;
  const m = n ? a[0].length : 0;
  const t = zeros(m, n);
  for (let i = 0; i < n; i++)
    for (let j = 0; j < m; j++) t[j][i] = a[i][j];
  return t;
}
export function matVec(a, x) {
  const y = new Array(a.length).fill(0);
  for (let i = 0; i < a.length; i++) {
    let s = 0;
    const row = a[i];
    for (let j = 0; j < x.length; j++) s += row[j] * x[j];
    y[i] = s;
  }
  return y;
}
export function matMat(a, b) {
  const n = a.length;
  const k = b.length;
  const m = k ? b[0].length : 0;
  const c = zeros(n, m);
  for (let i = 0; i < n; i++)
    for (let p = 0; p < k; p++) {
      const aip = a[i][p];
      if (aip === 0) continue;
      for (let j = 0; j < m; j++) c[i][j] += aip * b[p][j];
    }
  return c;
}
export function addMat(a, b, scaleB = 1) {
  return a.map((row, i) => row.map((v, j) => v + scaleB * b[i][j]));
}
export function scaleMat(a, s) {
  return a.map((row) => row.map((v) => v * s));
}
export function dot(x, y) {
  let s = 0;
  for (let i = 0; i < x.length; i++) s += x[i] * y[i];
  return s;
}
export function norm2(x) {
  return Math.sqrt(dot(x, x));
}
export function normInf(x) {
  let m = 0;
  for (const v of x) m = Math.max(m, Math.abs(v));
  return m;
}
export function axpy(x, y, alpha = 1) {
  return x.map((v, i) => v + alpha * y[i]);
}
export function symmetrize(a) {
  const n = a.length;
  const b = cloneMat(a);
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) {
      const v = 0.5 * (a[i][j] + a[j][i]);
      b[i][j] = v;
      b[j][i] = v;
    }
  return b;
}
export function isSymmetric(a, tol = 1e-9) {
  const n = a.length;
  let scale = 1;
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) scale = Math.max(scale, Math.abs(a[i][j]));
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++)
      if (Math.abs(a[i][j] - a[j][i]) > tol * scale) return false;
  return true;
}
// LU factorization with partial pivoting. Returns {lu, perm, sign}.
export function luFactor(aIn) {
  const n = aIn.length;
  const a = cloneMat(aIn);
  const perm = Array.from({ length: n }, (_, i) => i);
  let sign = 1;
  for (let k = 0; k < n; k++) {
    let piv = k;
    let best = Math.abs(a[k][k]);
    for (let i = k + 1; i < n; i++) {
      const v = Math.abs(a[i][k]);
      if (v > best) {
        best = v;
        piv = i;
      }
    }
    if (best === 0) throw new Error("singular matrix in LU factorization");
    if (piv !== k) {
      const tmp = a[piv];
      a[piv] = a[k];
      a[k] = tmp;
      const tp = perm[piv];
      perm[piv] = perm[k];
      perm[k] = tp;
      sign = -sign;
    }
    const akk = a[k][k];
    for (let i = k + 1; i < n; i++) {
      const f = a[i][k] / akk;
      a[i][k] = f;
      if (f !== 0)
        for (let j = k + 1; j < n; j++) a[i][j] -= f * a[k][j];
    }
  }
  return { lu: a, perm, sign };
}
export function luSolve(fact, bIn) {
  const { lu, perm } = fact;
  const n = lu.length;
  const x = new Array(n);
  for (let i = 0; i < n; i++) x[i] = bIn[perm[i]];
  for (let i = 1; i < n; i++) {
    let s = x[i];
    for (let j = 0; j < i; j++) s -= lu[i][j] * x[j];
    x[i] = s;
  }
  for (let i = n - 1; i >= 0; i--) {
    let s = x[i];
    for (let j = i + 1; j < n; j++) s -= lu[i][j] * x[j];
    x[i] = s / lu[i][i];
  }
  return x;
}
export function solveDense(a, b) {
  if (a.length === 0) return [];
  return luSolve(luFactor(a), b);
}
export function solveMultiple(a, bs) {
  const fact = luFactor(a);
  return bs.map((b) => luSolve(fact, b));
}
export function determinant(a) {
  if (a.length === 0) return 1;
  const { lu, sign } = luFactor(a);
  let d = sign;
  for (let i = 0; i < lu.length; i++) d *= lu[i][i];
  return d;
}
export function inverse(a) {
  const n = a.length;
  const fact = luFactor(a);
  const inv = zeros(n);
  for (let j = 0; j < n; j++) {
    const e = new Array(n).fill(0);
    e[j] = 1;
    const col = luSolve(fact, e);
    for (let i = 0; i < n; i++) inv[i][j] = col[i];
  }
  return inv;
}
// Cholesky factor L with A = L L^T; throws when not positive definite.
export function cholesky(aIn) {
  const n = aIn.length;
  const l = zeros(n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let s = aIn[i][j];
      for (let k = 0; k < j; k++) s -= l[i][k] * l[j][k];
      if (i === j) {
        if (s <= 0) throw new Error("matrix is not positive definite");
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
  const y = new Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    let s = b[i];
    for (let j = 0; j < i; j++) s -= l[i][j] * y[j];
    y[i] = s / l[i][i];
  }
  const x = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let s = y[i];
    for (let j = i + 1; j < n; j++) s -= l[j][i] * x[j];
    x[i] = s / l[i][i];
  }
  return x;
}
export function solveSPD(a, b) {
  return choleskySolve(cholesky(a), b);
}
// LDL^T factorization for symmetric (possibly indefinite) matrices.
export function ldltFactor(aIn) {
  const n = aIn.length;
  const l = eye(n);
  const d = new Array(n).fill(0);
  const a = cloneMat(aIn);
  for (let j = 0; j < n; j++) {
    let dj = a[j][j];
    for (let k = 0; k < j; k++) dj -= l[j][k] * l[j][k] * d[k];
    if (dj === 0) throw new Error("zero pivot in LDLT factorization");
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
  const y = new Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    let s = b[i];
    for (let j = 0; j < i; j++) s -= l[i][j] * y[j];
    y[i] = s;
  }
  for (let i = 0; i < n; i++) y[i] /= d[i];
  const x = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let s = y[i];
    for (let j = i + 1; j < n; j++) s -= l[j][i] * x[j];
    x[i] = s;
  }
  return x;
}
export function inertiaFromLdlt(fact) {
  let pos = 0;
  let neg = 0;
  let zero = 0;
  for (const v of fact.d) {
    if (v > 0) pos++;
    else if (v < 0) neg++;
    else zero++;
  }
  return { pos, neg, zero };
}
// Cyclic Jacobi eigensolver for a symmetric matrix.
// Returns eigenvalues ascending and eigenvectors as columns vectors[i].
export function jacobiEigen(aIn, tol = 1e-12, maxSweeps = 100) {
  const n = aIn.length;
  if (n === 0) return { values: [], vectors: [] };
  const a = symmetrize(aIn);
  const v = eye(n);
  let scale = 1;
  for (let i = 0; i < n; i++) scale = Math.max(scale, Math.abs(a[i][i]));
  for (let sweep = 0; sweep < maxSweeps; sweep++) {
    let off = 0;
    for (let i = 0; i < n; i++)
      for (let j = i + 1; j < n; j++) off += a[i][j] * a[i][j];
    if (Math.sqrt(off) <= tol * scale) break;
    for (let p = 0; p < n - 1; p++) {
      for (let q = p + 1; q < n; q++) {
        const apq = a[p][q];
        if (Math.abs(apq) <= 1e-15 * scale) continue;
        const app = a[p][p];
        const aqq = a[q][q];
        const theta = 0.5 * (aqq - app) / apq;
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < n; k++) {
          const akp = a[k][p];
          const akq = a[k][q];
          a[k][p] = c * akp - s * akq;
          a[k][q] = s * akp + c * akq;
        }
        for (let k = 0; k < n; k++) {
          const apk = a[p][k];
          const aqk = a[q][k];
          a[p][k] = c * apk - s * aqk;
          a[q][k] = s * apk + c * aqk;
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
  const order = Array.from({ length: n }, (_, i) => i);
  order.sort((i, j) => a[i][i] - a[j][j]);
  const values = order.map((i) => a[i][i]);
  const vectors = order.map((col) => {
    const vec = new Array(n);
    for (let r = 0; r < n; r++) vec[r] = v[r][col];
    return vec;
  });
  return { values, vectors };
}
// Generalized symmetric eigenproblem K phi = lambda M phi, M positive definite.
// Reduced through the Cholesky factor of M to a standard symmetric problem.
export function generalizedEigen(kMat, mMat) {
  const n = kMat.length;
  if (n === 0) return { values: [], vectors: [] };
  const l = cholesky(mMat);
  const lInv = inverse(l);
  const reduced = matMat(matMat(lInv, kMat), transpose(lInv));
  const eig = jacobiEigen(reduced);
  const lInvT = transpose(lInv);
  const vectors = eig.vectors.map((y) => {
    const phi = matVec(lInvT, y);
    const mPhi = matVec(mMat, phi);
    const norm = Math.sqrt(Math.max(dot(phi, mPhi), 0));
    if (norm > 0) for (let i = 0; i < n; i++) phi[i] /= norm;
    return phi;
  });
  return { values: eig.values, vectors };
}
// Power iteration for the dominant eigenvalue of a symmetric matrix.
export function powerIteration(a, maxIter = 1000, tol = 1e-12) {
  const n = a.length;
  let x = new Array(n).fill(1 / Math.sqrt(n));
  let lambda = 0;
  for (let it = 0; it < maxIter; it++) {
    const y = matVec(a, x);
    const ny = norm2(y);
    if (ny === 0) return { value: 0, vector: x, iterations: it };
    const next = y.map((v) => v / ny);
    const newLambda = dot(next, matVec(a, next));
    const diff = Math.abs(newLambda - lambda);
    x = next;
    lambda = newLambda;
    if (diff <= tol * Math.max(1, Math.abs(lambda)))
      return { value: lambda, vector: x, iterations: it + 1 };
  }
  return { value: lambda, vector: x, iterations: maxIter };
}
// Inverse iteration with a shift, for the eigenvalue nearest the shift.
export function inverseIteration(a, shift = 0, maxIter = 200, tol = 1e-12) {
  const n = a.length;
  const shifted = cloneMat(a);
  for (let i = 0; i < n; i++) shifted[i][i] -= shift;
  const fact = luFactor(shifted);
  let x = new Array(n).fill(1 / Math.sqrt(n));
  let lambda = shift;
  for (let it = 0; it < maxIter; it++) {
    const y = luSolve(fact, x);
    const ny = norm2(y);
    if (ny === 0) break;
    x = y.map((v) => v / ny);
    const newLambda = dot(x, matVec(a, x));
    if (Math.abs(newLambda - lambda) <= tol * Math.max(1, Math.abs(newLambda))) {
      lambda = newLambda;
      return { value: lambda, vector: x, iterations: it + 1 };
    }
    lambda = newLambda;
  }
  return { value: lambda, vector: x, iterations: maxIter };
}
export function conditionEstimate(a) {
  const eig = jacobiEigen(symmetrize(a));
  const vals = eig.values.map(Math.abs).filter((v) => v > 0);
  if (!vals.length) return Infinity;
  return Math.max(...vals) / Math.min(...vals);
}
// ---------- Sparse matrices in CSR form ----------
export class SparseMatrix {
  constructor(nRows, nCols, rowPtr, colIdx, values) {
    this.nRows = nRows;
    this.nCols = nCols;
    this.rowPtr = rowPtr;
    this.colIdx = colIdx;
    this.values = values;
  }
  static fromTriplets(nRows, nCols, triplets) {
    const rows = Array.from({ length: nRows }, () => new Map());
    for (const [i, j, v] of triplets) {
      if (v === 0) continue;
      const row = rows[i];
      row.set(j, (row.get(j) || 0) + v);
    }
    const rowPtr = [0];
    const colIdx = [];
    const values = [];
    for (let i = 0; i < nRows; i++) {
      const entries = [...rows[i].entries()].sort((a, b) => a[0] - b[0]);
      for (const [j, v] of entries) {
        if (v !== 0) {
          colIdx.push(j);
          values.push(v);
        }
      }
      rowPtr.push(colIdx.length);
    }
    return new SparseMatrix(nRows, nCols, rowPtr, colIdx, values);
  }
  static fromDense(a) {
    const triplets = [];
    for (let i = 0; i < a.length; i++)
      for (let j = 0; j < a[i].length; j++)
        if (a[i][j] !== 0) triplets.push([i, j, a[i][j]]);
    return SparseMatrix.fromTriplets(a.length, a.length ? a[0].length : 0, triplets);
  }
  get nnz() {
    return this.values.length;
  }
  get density() {
    return this.nRows * this.nCols === 0 ? 0 : this.nnz / (this.nRows * this.nCols);
  }
  matVec(x) {
    const y = new Array(this.nRows).fill(0);
    for (let i = 0; i < this.nRows; i++) {
      let s = 0;
      for (let p = this.rowPtr[i]; p < this.rowPtr[i + 1]; p++)
        s += this.values[p] * x[this.colIdx[p]];
      y[i] = s;
    }
    return y;
  }
  diagonal() {
    const d = new Array(Math.min(this.nRows, this.nCols)).fill(0);
    for (let i = 0; i < d.length; i++)
      for (let p = this.rowPtr[i]; p < this.rowPtr[i + 1]; p++)
        if (this.colIdx[p] === i) d[i] = this.values[p];
    return d;
  }
  toDense() {
    const a = zeros(this.nRows, this.nCols);
    for (let i = 0; i < this.nRows; i++)
      for (let p = this.rowPtr[i]; p < this.rowPtr[i + 1]; p++)
        a[i][this.colIdx[p]] = this.values[p];
    return a;
  }
  transpose() {
    const triplets = [];
    for (let i = 0; i < this.nRows; i++)
      for (let p = this.rowPtr[i]; p < this.rowPtr[i + 1]; p++)
        triplets.push([this.colIdx[p], i, this.values[p]]);
    return SparseMatrix.fromTriplets(this.nCols, this.nRows, triplets);
  }
  add(other, scaleOther = 1) {
    const triplets = [];
    const pushAll = (m, s) => {
      for (let i = 0; i < m.nRows; i++)
        for (let p = m.rowPtr[i]; p < m.rowPtr[i + 1]; p++)
          triplets.push([i, m.colIdx[p], s * m.values[p]]);
    };
    pushAll(this, 1);
    pushAll(other, scaleOther);
    return SparseMatrix.fromTriplets(this.nRows, this.nCols, triplets);
  }
  scale(s) {
    return new SparseMatrix(
      this.nRows,
      this.nCols,
      this.rowPtr.slice(),
      this.colIdx.slice(),
      this.values.map((v) => v * s),
    );
  }
  submatrix(indices) {
    const pos = new Map(indices.map((v, i) => [v, i]));
    const triplets = [];
    for (const i of indices)
      for (let p = this.rowPtr[i]; p < this.rowPtr[i + 1]; p++) {
        const j = this.colIdx[p];
        if (pos.has(j)) triplets.push([pos.get(i), pos.get(j), this.values[p]]);
      }
    return SparseMatrix.fromTriplets(indices.length, indices.length, triplets);
  }
}
// Preconditioned conjugate gradients with a Jacobi preconditioner.
export function pcgSolve(sparse, b, opts = {}) {
  const tol = opts.tol ?? 1e-10;
  const maxIter = opts.maxIter ?? Math.max(100, 10 * sparse.nRows);
  const n = sparse.nRows;
  const diag = sparse.diagonal();
  const x = opts.x0 ? opts.x0.slice() : new Array(n).fill(0);
  let r = axpy(b, sparse.matVec(x), -1);
  const zOf = (vec) => vec.map((v, i) => (diag[i] !== 0 ? v / diag[i] : v));
  let z = zOf(r);
  let p = z.slice();
  let rz = dot(r, z);
  const bNorm = Math.max(norm2(b), 1e-300);
  let iterations = 0;
  for (let it = 0; it < maxIter; it++) {
    iterations = it + 1;
    const ap = sparse.matVec(p);
    const pAp = dot(p, ap);
    if (pAp <= 0) throw new Error("PCG breakdown: matrix is not positive definite");
    const alpha = rz / pAp;
    for (let i = 0; i < n; i++) {
      x[i] += alpha * p[i];
      r[i] -= alpha * ap[i];
    }
    if (norm2(r) / bNorm <= tol) break;
    z = zOf(r);
    const rzNew = dot(r, z);
    const beta = rzNew / rz;
    for (let i = 0; i < n; i++) p[i] = z[i] + beta * p[i];
    rz = rzNew;
  }
  const residual = norm2(axpy(b, sparse.matVec(x), -1)) / bNorm;
  return { x, iterations, residual, converged: residual <= Math.max(tol, 1e-8) };
}
// Unpreconditioned CG kept for comparison in benchmarks.
export function cgSolve(sparse, b, opts = {}) {
  const diagFree = new SparseMatrix(
    sparse.nRows,
    sparse.nCols,
    sparse.rowPtr,
    sparse.colIdx,
    sparse.values,
  );
  const n = sparse.nRows;
  const tol = opts.tol ?? 1e-10;
  const x = new Array(n).fill(0);
  let r = b.slice();
  let p = r.slice();
  let rs = dot(r, r);
  const bNorm = Math.max(norm2(b), 1e-300);
  let iterations = 0;
  for (let it = 0; it < (opts.maxIter ?? 10 * n + 100); it++) {
    iterations = it + 1;
    const ap = diagFree.matVec(p);
    const alpha = rs / dot(p, ap);
    for (let i = 0; i < n; i++) {
      x[i] += alpha * p[i];
      r[i] -= alpha * ap[i];
    }
    const rsNew = dot(r, r);
    if (Math.sqrt(rsNew) / bNorm <= tol) {
      rs = rsNew;
      break;
    }
    const beta = rsNew / rs;
    for (let i = 0; i < n; i++) p[i] = r[i] + beta * p[i];
    rs = rsNew;
  }
  return { x, iterations, residual: Math.sqrt(rs) / bNorm };
}
// Skyline/profile storage check used to estimate direct-solver fill.
export function bandwidth(sparse) {
  let bw = 0;
  for (let i = 0; i < sparse.nRows; i++)
    for (let p = sparse.rowPtr[i]; p < sparse.rowPtr[i + 1]; p++)
      bw = Math.max(bw, Math.abs(i - sparse.colIdx[p]));
  return bw;
}
export function profileSize(sparse) {
  let total = 0;
  for (let i = 0; i < sparse.nRows; i++) {
    let first = i;
    for (let p = sparse.rowPtr[i]; p < sparse.rowPtr[i + 1]; p++)
      first = Math.min(first, sparse.colIdx[p]);
    total += i - first + 1;
  }
  return total;
}
// Reverse Cuthill-McKee ordering of the sparsity graph (bandwidth reduction).
export function rcmOrdering(sparse) {
  const n = sparse.nRows;
  const adj = Array.from({ length: n }, () => new Set());
  for (let i = 0; i < n; i++)
    for (let p = sparse.rowPtr[i]; p < sparse.rowPtr[i + 1]; p++) {
      const j = sparse.colIdx[p];
      if (j !== i) {
        adj[i].add(j);
        adj[j].add(i);
      }
    }
  const degree = adj.map((s) => s.size);
  const visited = new Array(n).fill(false);
  const order = [];
  const starts = Array.from({ length: n }, (_, i) => i).sort(
    (a, b) => degree[a] - degree[b],
  );
  for (const start of starts) {
    if (visited[start]) continue;
    const queue = [start];
    visited[start] = true;
    while (queue.length) {
      const node = queue.shift();
      order.push(node);
      const neighbours = [...adj[node]]
        .filter((j) => !visited[j])
        .sort((a, b) => degree[a] - degree[b]);
      for (const j of neighbours) {
        visited[j] = true;
        queue.push(j);
      }
    }
  }
  return order.reverse();
}
export function permuteSparse(sparse, perm) {
  const pos = new Map(perm.map((v, i) => [v, i]));
  const triplets = [];
  for (let i = 0; i < sparse.nRows; i++)
    for (let p = sparse.rowPtr[i]; p < sparse.rowPtr[i + 1]; p++)
      triplets.push([pos.get(i), pos.get(sparse.colIdx[p]), sparse.values[p]]);
  return SparseMatrix.fromTriplets(sparse.nRows, sparse.nCols, triplets);
}
