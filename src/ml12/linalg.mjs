// Small dense linear-algebra toolkit used by the ml12 detectors.
// Matrices are plain arrays of row arrays; vectors are plain arrays.

export function assertMatrix(X, name = "X") {
  if (!Array.isArray(X) || X.length === 0) {
    throw new TypeError(`${name} must be a non-empty array of rows`);
  }
  const dim = Array.isArray(X[0]) ? X[0].length : 0;
  if (dim === 0) throw new TypeError(`${name} rows must be non-empty arrays`);
  for (let i = 0; i < X.length; i++) {
    if (!Array.isArray(X[i]) || X[i].length !== dim) {
      throw new TypeError(`${name} row ${i} has inconsistent length`);
    }
    for (let j = 0; j < dim; j++) {
      if (!Number.isFinite(X[i][j])) {
        throw new TypeError(`${name}[${i}][${j}] is not finite`);
      }
    }
  }
  return { n: X.length, dim };
}

export function assertVector(x, dim = null, name = "x") {
  if (!Array.isArray(x) || x.length === 0) {
    throw new TypeError(`${name} must be a non-empty array`);
  }
  if (dim !== null && x.length !== dim) {
    throw new TypeError(`${name} must have length ${dim}`);
  }
  for (let i = 0; i < x.length; i++) {
    if (!Number.isFinite(x[i])) throw new TypeError(`${name}[${i}] not finite`);
  }
  return x.length;
}

export function zeros(n, m = null) {
  if (m === null) return new Array(n).fill(0);
  return Array.from({ length: n }, () => new Array(m).fill(0));
}

export function ones(n, m = null) {
  if (m === null) return new Array(n).fill(1);
  return Array.from({ length: n }, () => new Array(m).fill(1));
}

export function identity(dim) {
  const out = zeros(dim, dim);
  for (let i = 0; i < dim; i++) out[i][i] = 1;
  return out;
}

export function cloneMatrix(A) {
  return A.map((row) => row.slice());
}

export function transpose(A) {
  const rows = A.length;
  const cols = A[0].length;
  const out = zeros(cols, rows);
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) out[j][i] = A[i][j];
  }
  return out;
}

export function dot(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
}

export function norm(a) {
  return Math.sqrt(dot(a, a));
}

export function normSq(a) {
  return dot(a, a);
}

export function addVec(a, b) {
  return a.map((v, i) => v + b[i]);
}

export function subVec(a, b) {
  return a.map((v, i) => v - b[i]);
}

export function scaleVec(a, factor) {
  return a.map((v) => v * factor);
}

export function axpy(alpha, a, b) {
  return a.map((v, i) => alpha * v + b[i]);
}

export function normalizeVec(a) {
  const length = norm(a);
  if (length === 0) return a.slice();
  return a.map((v) => v / length);
}

export function matVec(A, x) {
  return A.map((row) => dot(row, x));
}

export function matMul(A, B) {
  const rows = A.length;
  const inner = B.length;
  const cols = B[0].length;
  if (A[0].length !== inner) throw new RangeError("matMul dimension mismatch");
  const out = zeros(rows, cols);
  for (let i = 0; i < rows; i++) {
    for (let k = 0; k < inner; k++) {
      const aik = A[i][k];
      if (aik === 0) continue;
      for (let j = 0; j < cols; j++) out[i][j] += aik * B[k][j];
    }
  }
  return out;
}

export function addMat(A, B) {
  return A.map((row, i) => row.map((v, j) => v + B[i][j]));
}

export function scaleMat(A, factor) {
  return A.map((row) => row.map((v) => v * factor));
}

export function trace(A) {
  let sum = 0;
  for (let i = 0; i < A.length; i++) sum += A[i][i];
  return sum;
}

export function frobeniusNorm(A) {
  let sum = 0;
  for (const row of A) for (const v of row) sum += v * v;
  return Math.sqrt(sum);
}

export function columnMeans(X) {
  const { n, dim } = assertMatrix(X);
  const means = zeros(dim);
  for (const row of X) {
    for (let j = 0; j < dim; j++) means[j] += row[j];
  }
  for (let j = 0; j < dim; j++) means[j] /= n;
  return means;
}

export function centerData(X, means = null) {
  const center = means ?? columnMeans(X);
  return X.map((row) => row.map((v, j) => v - center[j]));
}

export function columnSds(X, means = null) {
  const { n, dim } = assertMatrix(X);
  const center = means ?? columnMeans(X);
  const sds = zeros(dim);
  for (const row of X) {
    for (let j = 0; j < dim; j++) {
      const d = row[j] - center[j];
      sds[j] += d * d;
    }
  }
  const denom = Math.max(1, n - 1);
  for (let j = 0; j < dim; j++) sds[j] = Math.sqrt(sds[j] / denom);
  return sds;
}

export function standardizeData(X, means = null, sds = null) {
  const center = means ?? columnMeans(X);
  const scales = sds ?? columnSds(X, center);
  return X.map((row) =>
    row.map((v, j) => (v - center[j]) / (scales[j] || 1)),
  );
}

export function covarianceMatrix(X, means = null, shrinkage = 0) {
  const { n, dim } = assertMatrix(X);
  const center = means ?? columnMeans(X);
  const cov = zeros(dim, dim);
  for (const row of X) {
    for (let i = 0; i < dim; i++) {
      const di = row[i] - center[i];
      for (let j = i; j < dim; j++) {
        cov[i][j] += di * (row[j] - center[j]);
      }
    }
  }
  const denom = Math.max(1, n - 1);
  for (let i = 0; i < dim; i++) {
    for (let j = i; j < dim; j++) {
      cov[i][j] /= denom;
      cov[j][i] = cov[i][j];
    }
  }
  if (shrinkage > 0) {
    const target = trace(cov) / dim;
    for (let i = 0; i < dim; i++) {
      for (let j = 0; j < dim; j++) {
        const goal = i === j ? target : 0;
        cov[i][j] = (1 - shrinkage) * cov[i][j] + shrinkage * goal;
      }
    }
  }
  return cov;
}

export function correlationMatrix(X) {
  const means = columnMeans(X);
  const sds = columnSds(X, means);
  const cov = covarianceMatrix(X, means);
  const dim = means.length;
  const out = zeros(dim, dim);
  for (let i = 0; i < dim; i++) {
    for (let j = 0; j < dim; j++) {
      const denom = sds[i] * sds[j];
      out[i][j] = denom === 0 ? (i === j ? 1 : 0) : cov[i][j] / denom;
    }
  }
  return out;
}

export function solveLinear(A, b) {
  const n = A.length;
  const aug = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(aug[r][col]) > Math.abs(aug[pivot][col])) pivot = r;
    }
    if (Math.abs(aug[pivot][col]) < 1e-14) {
      throw new RangeError("singular matrix in solveLinear");
    }
    if (pivot !== col) {
      const tmp = aug[col];
      aug[col] = aug[pivot];
      aug[pivot] = tmp;
    }
    const pivotValue = aug[col][col];
    for (let j = col; j <= n; j++) aug[col][j] /= pivotValue;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = aug[r][col];
      if (factor === 0) continue;
      for (let j = col; j <= n; j++) aug[r][j] -= factor * aug[col][j];
    }
  }
  return aug.map((row) => row[n]);
}

export function inverseMatrix(A) {
  const n = A.length;
  const columns = [];
  for (let j = 0; j < n; j++) {
    const unit = zeros(n);
    unit[j] = 1;
    columns.push(solveLinear(A, unit));
  }
  return transpose(columns);
}

export function regularizedInverse(A, ridge = 1e-6) {
  const n = A.length;
  const copy = cloneMatrix(A);
  const scale = Math.max(1, trace(A) / n);
  for (let i = 0; i < n; i++) copy[i][i] += ridge * scale;
  try {
    return inverseMatrix(copy);
  } catch {
    for (let i = 0; i < n; i++) copy[i][i] += 1e-3 * scale;
    return inverseMatrix(copy);
  }
}

export function determinant(A) {
  const n = A.length;
  const copy = cloneMatrix(A);
  let det = 1;
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(copy[r][col]) > Math.abs(copy[pivot][col])) pivot = r;
    }
    if (Math.abs(copy[pivot][col]) < 1e-15) return 0;
    if (pivot !== col) {
      const tmp = copy[col];
      copy[col] = copy[pivot];
      copy[pivot] = tmp;
      det = -det;
    }
    det *= copy[col][col];
    for (let r = col + 1; r < n; r++) {
      const factor = copy[r][col] / copy[col][col];
      for (let j = col; j < n; j++) copy[r][j] -= factor * copy[col][j];
    }
  }
  return det;
}

export function cholesky(A, jitter = 1e-10) {
  const n = A.length;
  const L = zeros(n, n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let sum = A[i][j];
      for (let k = 0; k < j; k++) sum -= L[i][k] * L[j][k];
      if (i === j) {
        L[i][j] = Math.sqrt(Math.max(sum, jitter));
      } else {
        L[i][j] = sum / (L[j][j] || Math.sqrt(jitter));
      }
    }
  }
  return L;
}

export function solveTriangular(L, b, lower = true) {
  const n = L.length;
  const x = zeros(n);
  if (lower) {
    for (let i = 0; i < n; i++) {
      let sum = b[i];
      for (let j = 0; j < i; j++) sum -= L[i][j] * x[j];
      x[i] = sum / L[i][i];
    }
  } else {
    for (let i = n - 1; i >= 0; i--) {
      let sum = b[i];
      for (let j = i + 1; j < n; j++) sum -= L[i][j] * x[j];
      x[i] = sum / L[i][i];
    }
  }
  return x;
}

export function symmetricEigen(A, maxSweeps = 100, tolerance = 1e-12) {
  // Cyclic Jacobi rotations; robust for the small covariance matrices here.
  const n = A.length;
  const a = cloneMatrix(A);
  const v = identity(n);
  for (let sweep = 0; sweep < maxSweeps; sweep++) {
    let off = 0;
    for (let p = 0; p < n; p++) {
      for (let q = p + 1; q < n; q++) off += a[p][q] * a[p][q];
    }
    if (Math.sqrt(off) < tolerance) break;
    for (let p = 0; p < n - 1; p++) {
      for (let q = p + 1; q < n; q++) {
        if (Math.abs(a[p][q]) < 1e-15) continue;
        const theta = 0.5 * Math.atan2(2 * a[p][q], a[q][q] - a[p][p]);
        const c = Math.cos(theta);
        const s = Math.sin(theta);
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
  const pairs = [];
  for (let i = 0; i < n; i++) {
    const vector = v.map((row) => row[i]);
    pairs.push({ value: a[i][i], vector: normalizeVec(vector) });
  }
  pairs.sort((x, y) => y.value - x.value);
  return {
    values: pairs.map((p) => p.value),
    vectors: pairs.map((p) => p.vector),
  };
}

export function powerIteration(A, iterations = 200, start = null) {
  const n = A.length;
  let vector = start ? normalizeVec(start.slice()) : normalizeVec(ones(n));
  let value = 0;
  for (let i = 0; i < iterations; i++) {
    const next = matVec(A, vector);
    const length = norm(next);
    if (length === 0) break;
    vector = next.map((v) => v / length);
    value = dot(vector, matVec(A, vector));
  }
  return { value, vector };
}

export function gramSchmidt(vectors) {
  const basis = [];
  for (const original of vectors) {
    let vector = original.slice();
    for (const q of basis) {
      const projection = dot(vector, q);
      vector = vector.map((v, i) => v - projection * q[i]);
    }
    const length = norm(vector);
    if (length > 1e-12) basis.push(vector.map((v) => v / length));
  }
  return basis;
}

export function quadraticForm(x, A) {
  return dot(x, matVec(A, x));
}

export function outerProduct(a, b) {
  return a.map((av) => b.map((bv) => av * bv));
}

export function pairwiseDistances(X, metric = "euclidean") {
  const n = X.length;
  const out = zeros(n, n);
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const d = distance(X[i], X[j], metric);
      out[i][j] = d;
      out[j][i] = d;
    }
  }
  return out;
}

export function distance(a, b, metric = "euclidean", p = 2) {
  if (metric === "euclidean") {
    let sum = 0;
    for (let i = 0; i < a.length; i++) {
      const d = a[i] - b[i];
      sum += d * d;
    }
    return Math.sqrt(sum);
  }
  if (metric === "manhattan") {
    let sum = 0;
    for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
    return sum;
  }
  if (metric === "chebyshev") {
    let max = 0;
    for (let i = 0; i < a.length; i++) {
      max = Math.max(max, Math.abs(a[i] - b[i]));
    }
    return max;
  }
  if (metric === "cosine") {
    const denom = norm(a) * norm(b);
    if (denom === 0) return 1;
    return 1 - dot(a, b) / denom;
  }
  if (metric === "minkowski") {
    let sum = 0;
    for (let i = 0; i < a.length; i++) {
      sum += Math.pow(Math.abs(a[i] - b[i]), p);
    }
    return Math.pow(sum, 1 / p);
  }
  throw new RangeError(`unknown distance metric: ${metric}`);
}

export function euclideanSq(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    const d = a[i] - b[i];
    sum += d * d;
  }
  return sum;
}
