import { Rng, clip } from "./rng.mjs";
export const zeros = (n) => new Array(n).fill(0);
export const ones = (n) => new Array(n).fill(1);
export function dot(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}
export function norm(a) { return Math.sqrt(dot(a, a)); }
export function normInf(a) { return Math.max(...a.map(Math.abs), 0); }
export function add(a, b) { return a.map((x, i) => x + b[i]); }
export function sub(a, b) { return a.map((x, i) => x - b[i]); }
export function scale(a, k) { return a.map((x) => x * k); }
export function axpy(a, x, y) { return y.map((v, i) => v + a * x[i]); }
export function hadamard(a, b) { return a.map((x, i) => x * b[i]); }
export function mean(a) { return a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0; }
export function variance(a) {
  if (!a.length) return 0;
  const m = mean(a);
  return a.reduce((s, x) => s + (x - m) * (x - m), 0) / a.length;
}
export function std(a) { return Math.sqrt(variance(a)); }
export function identity(n) {
  return Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)));
}
export function transpose(m) {
  if (!m.length) return [];
  return m[0].map((_, j) => m.map((row) => row[j]));
}
export function matVec(m, v) { return m.map((row) => dot(row, v)); }
export function matMat(a, b) {
  const bt = transpose(b);
  return a.map((row) => bt.map((col) => dot(row, col)));
}
export function outer(a, b) { return a.map((x) => b.map((y) => x * y)); }
export function solveLinear(Ain, bin) {
  const n = bin.length;
  const A = Ain.map((row, i) => [...row, bin[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(A[r][col]) > Math.abs(A[pivot][col])) pivot = r;
    if (Math.abs(A[pivot][col]) < 1e-12) throw new Error("singular matrix");
    if (pivot !== col) { const tmp = A[col]; A[col] = A[pivot]; A[pivot] = tmp; }
    const div = A[col][col];
    for (let j = col; j <= n; j++) A[col][j] /= div;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = A[r][col];
      if (factor === 0) continue;
      for (let j = col; j <= n; j++) A[r][j] -= factor * A[col][j];
    }
  }
  return A.map((row) => row[n]);
}
export function invertMatrix(A) {
  const n = A.length;
  const cols = [];
  for (let i = 0; i < n; i++) {
    const e = zeros(n); e[i] = 1;
    cols.push(solveLinear(A, e));
  }
  return transpose(cols);
}
export function ridgeSolve(X, y, lambda = 1e-3) {
  const d = X[0]?.length || 0;
  const A = identity(d).map((row) => row.map((v) => v * lambda));
  const b = zeros(d);
  for (let i = 0; i < X.length; i++) {
    for (let r = 0; r < d; r++) {
      b[r] += X[i][r] * y[i];
      for (let c = 0; c < d; c++) A[r][c] += X[i][r] * X[i][c];
    }
  }
  return solveLinear(A, b);
}
export function cholesky(Ain) {
  const n = Ain.length;
  const L = Array.from({ length: n }, () => zeros(n));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let s = Ain[i][j];
      for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k];
      if (i === j) {
        if (s <= 0) throw new Error("not positive definite");
        L[i][j] = Math.sqrt(s);
      } else L[i][j] = s / L[j][j];
    }
  }
  return L;
}
export function sampleMultivariateNormal(rng, meanVec, cov) {
  const L = cholesky(cov);
  const z = meanVec.map(() => rng.gaussian());
  return meanVec.map((m, i) => m + dot(L[i], z));
}
export function covarianceMatrix(rows) {
  const d = rows[0]?.length || 0;
  const means = Array.from({ length: d }, (_, j) => mean(rows.map((r) => r[j])));
  const cov = Array.from({ length: d }, () => zeros(d));
  for (const row of rows) {
    for (let i = 0; i < d; i++) for (let j = 0; j < d; j++) cov[i][j] += (row[i] - means[i]) * (row[j] - means[j]);
  }
  const denom = Math.max(1, rows.length - 1);
  return cov.map((row) => row.map((v) => v / denom));
}
export function oneHot(index, n) {
  const v = zeros(n);
  if (index >= 0 && index < n) v[index] = 1;
  return v;
}
export function discretize(value, low, high, bins) {
  if (value <= low) return 0;
  if (value >= high) return bins - 1;
  return Math.min(bins - 1, Math.floor((value - low) / (high - low) * bins));
}
export function discretizeVector(values, lows, highs, binsPerDim) {
  return values.map((v, i) => discretize(v, lows[i], highs[i], binsPerDim[i]));
}
export function flattenIndex(indices, binsPerDim) {
  let idx = 0; let mult = 1;
  for (let i = indices.length - 1; i >= 0; i--) { idx += indices[i] * mult; mult *= binsPerDim[i]; }
  return idx;
}
export function unflattenIndex(index, binsPerDim) {
  const out = new Array(binsPerDim.length);
  let rest = index;
  for (let i = binsPerDim.length - 1; i >= 0; i--) { out[i] = rest % binsPerDim[i]; rest = Math.floor(rest / binsPerDim[i]); }
  return out;
}
export class RunningStats {
  constructor() { this.count = 0; this.mean = 0; this.m2 = 0; this.min = Infinity; this.max = -Infinity; }
  push(x) {
    this.count++;
    const delta = x - this.mean;
    this.mean += delta / this.count;
    this.m2 += delta * (x - this.mean);
    this.min = Math.min(this.min, x);
    this.max = Math.max(this.max, x);
    return this;
  }
  pushAll(xs) { for (const x of xs) this.push(x); return this; }
  variance() { return this.count > 1 ? this.m2 / (this.count - 1) : 0; }
  std() { return Math.sqrt(this.variance()); }
  sem() { return this.count ? this.std() / Math.sqrt(this.count) : 0; }
  summary() {
    return { count: this.count, mean: this.mean, std: this.std(), min: this.count ? this.min : null, max: this.count ? this.max : null, sem: this.sem() };
  }
  merge(other) {
    if (!other.count) return this;
    if (!this.count) { Object.assign(this, other); return this; }
    const total = this.count + other.count;
    const delta = other.mean - this.mean;
    this.m2 += other.m2 + delta * delta * this.count * other.count / total;
    this.mean += delta * other.count / total;
    this.count = total;
    this.min = Math.min(this.min, other.min);
    this.max = Math.max(this.max, other.max);
    return this;
  }
}
export class VectorRunningStats {
  constructor(dim) {
    this.dim = dim;
    this.count = 0;
    this.mean = zeros(dim);
    this.m2 = zeros(dim);
  }
  push(x) {
    this.count++;
    for (let i = 0; i < this.dim; i++) {
      const delta = x[i] - this.mean[i];
      this.mean[i] += delta / this.count;
      this.m2[i] += delta * (x[i] - this.mean[i]);
    }
    return this;
  }
  std() { return this.m2.map((v) => Math.sqrt(this.count > 1 ? v / (this.count - 1) : 0)); }
  normalize(x) {
    const s = this.std();
    return x.map((v, i) => (v - this.mean[i]) / (s[i] + 1e-8));
  }
}
export const activations = {
  identity: { f: (x) => x, d: () => 1 },
  relu: { f: (x) => Math.max(0, x), d: (x) => (x > 0 ? 1 : 0) },
  leakyRelu: { f: (x) => (x > 0 ? x : 0.01 * x), d: (x) => (x > 0 ? 1 : 0.01) },
  tanh: { f: (x) => Math.tanh(x), d: (x) => 1 - Math.tanh(x) ** 2 },
  sigmoid: { f: (x) => 1 / (1 + Math.exp(-clip(x, -30, 30))), d: (x) => { const s = 1 / (1 + Math.exp(-clip(x, -30, 30))); return s * (1 - s); } },
  elu: { f: (x) => (x > 0 ? x : Math.exp(x) - 1), d: (x) => (x > 0 ? 1 : Math.exp(x)) },
  gelu: { f: (x) => 0.5 * x * (1 + Math.tanh(Math.sqrt(2 / Math.PI) * (x + 0.044715 * x ** 3))), d: (x) => { const t = Math.tanh(Math.sqrt(2 / Math.PI) * (x + 0.044715 * x ** 3)); return 0.5 * (1 + t) + 0.5 * x * (1 - t * t) * Math.sqrt(2 / Math.PI) * (1 + 3 * 0.044715 * x * x); } },
  swish: { f: (x) => x / (1 + Math.exp(-clip(x, -30, 30))), d: (x) => { const s = 1 / (1 + Math.exp(-clip(x, -30, 30))); return s + x * s * (1 - s); } },
  softplus: { f: (x) => Math.log1p(Math.exp(clip(x, -30, 30))), d: (x) => 1 / (1 + Math.exp(-clip(x, -30, 30))) },
};
export function huberLoss(error, delta = 1) {
  const a = Math.abs(error);
  return a <= delta ? 0.5 * error * error : delta * (a - 0.5 * delta);
}
export function huberGrad(error, delta = 1) { return clip(error, -delta, delta); }
export function mse(errors) { return mean(errors.map((e) => e * e)); }
export function mae(errors) { return mean(errors.map(Math.abs)); }
export function randomMatrix(rng, rows, cols, scaleFactor = 1) {
  return Array.from({ length: rows }, () => Array.from({ length: cols }, () => rng.gaussian(0, scaleFactor)));
}
export function xavierScale(fanIn, fanOut) { return Math.sqrt(2 / (fanIn + fanOut)); }
export function heScale(fanIn) { return Math.sqrt(2 / fanIn); }
export { Rng };
