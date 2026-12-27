import { Rng } from './rng.mjs';
export const zeros = (n) => new Array(n).fill(0);
export const ones = (n) => new Array(n).fill(1);
export function dot(a, b) {
  let s = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) s += a[i] * b[i];
  return s;
}
export function norm(a) { return Math.sqrt(dot(a, a)); }
export function normSq(a) { return dot(a, a); }
export function add(a, b) { return a.map((x, i) => x + (b[i] ?? 0)); }
export function sub(a, b) { return a.map((x, i) => x - (b[i] ?? 0)); }
export function scale(a, s) { return a.map((x) => x * s); }
export function axpy(a, b, alpha) { return a.map((x, i) => x + alpha * (b[i] ?? 0)); }
export function addInPlace(a, b, alpha = 1) {
  for (let i = 0; i < a.length; i++) a[i] += alpha * (b[i] ?? 0);
  return a;
}
export function scaleInPlace(a, s) {
  for (let i = 0; i < a.length; i++) a[i] *= s;
  return a;
}
export function normalize(a) {
  const n = norm(a);
  return n === 0 ? [...a] : a.map((x) => x / n);
}
export function mean(xs) { return xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0; }
export function variance(xs, sample = false) {
  if (xs.length < (sample ? 2 : 1)) return 0;
  const m = mean(xs);
  return xs.reduce((s, x) => s + (x - m) * (x - m), 0) / (xs.length - (sample ? 1 : 0));
}
export function std(xs, sample = false) { return Math.sqrt(variance(xs, sample)); }
export function median(xs) {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}
export function quantile(xs, q) {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const pos = (s.length - 1) * q;
  const lo = Math.floor(pos), hi = Math.ceil(pos);
  return lo === hi ? s[lo] : s[lo] + (s[hi] - s[lo]) * (pos - lo);
}
export function argmax(xs) {
  let best = 0;
  for (let i = 1; i < xs.length; i++) if (xs[i] > xs[best]) best = i;
  return best;
}
export function argmin(xs) {
  let best = 0;
  for (let i = 1; i < xs.length; i++) if (xs[i] < xs[best]) best = i;
  return best;
}
export function topKIndices(scores, k, exclude = null) {
  const idx = [];
  for (let i = 0; i < scores.length; i++) {
    if (exclude && exclude.has(i)) continue;
    idx.push(i);
  }
  idx.sort((a, b) => scores[b] - scores[a]);
  return idx.slice(0, k);
}
export function rankDescending(scores) {
  const order = scores.map((s, i) => [s, i]).sort((a, b) => b[0] - a[0]);
  const ranks = new Array(scores.length);
  order.forEach(([, i], r) => { ranks[i] = r + 1; });
  return ranks;
}
export function randomVector(n, rng, sd = 0.1) {
  return Array.from({ length: n }, () => rng.gaussian(0, sd));
}
export function randomMatrix(rows, cols, rng, sd = 0.1) {
  return Array.from({ length: rows }, () => randomVector(cols, rng, sd));
}
export function matVec(M, v) { return M.map((row) => dot(row, v)); }
export function matTVec(M, v) {
  if (!M.length) return [];
  const out = zeros(M[0].length);
  for (let i = 0; i < M.length; i++) addInPlace(out, M[i], v[i]);
  return out;
}
export function matMat(A, B) {
  const Bt = transpose(B);
  return A.map((row) => Bt.map((col) => dot(row, col)));
}
export function transpose(M) {
  if (!M.length) return [];
  return M[0].map((_, j) => M.map((row) => row[j]));
}
export function outer(a, b) { return a.map((x) => b.map((y) => x * y)); }
export function identity(n) {
  return Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)));
}
export function gramMatrix(vectors, ridge = 0) {
  const d = vectors.length ? vectors[0].length : 0;
  const G = Array.from({ length: d }, () => zeros(d));
  for (const v of vectors) {
    for (let i = 0; i < d; i++) {
      if (v[i] === 0) continue;
      for (let j = 0; j < d; j++) G[i][j] += v[i] * v[j];
    }
  }
  for (let i = 0; i < d; i++) G[i][i] += ridge;
  return G;
}
export function solveLinear(Ain, bin) {
  const n = bin.length;
  const A = Ain.map((row, i) => [...row, bin[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(A[r][col]) > Math.abs(A[pivot][col])) pivot = r;
    if (Math.abs(A[pivot][col]) < 1e-12) A[pivot][col] = 1e-12;
    [A[col], A[pivot]] = [A[pivot], A[col]];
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
export function cholesky(Ain) {
  const n = Ain.length;
  const L = Array.from({ length: n }, () => zeros(n));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let s = Ain[i][j];
      for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k];
      if (i === j) L[i][j] = Math.sqrt(Math.max(s, 1e-12));
      else L[i][j] = s / (L[j][j] || 1e-12);
    }
  }
  return L;
}
export function solveCholesky(L, b) {
  const n = b.length;
  const y = zeros(n);
  for (let i = 0; i < n; i++) {
    let s = b[i];
    for (let k = 0; k < i; k++) s -= L[i][k] * y[k];
    y[i] = s / (L[i][i] || 1e-12);
  }
  const x = zeros(n);
  for (let i = n - 1; i >= 0; i--) {
    let s = y[i];
    for (let k = i + 1; k < n; k++) s -= L[k][i] * x[k];
    x[i] = s / (L[i][i] || 1e-12);
  }
  return x;
}
export function ridgeSolve(X, y, lambda = 1, weights = null) {
  const d = X.length ? X[0].length : 0;
  const G = Array.from({ length: d }, () => zeros(d));
  const rhs = zeros(d);
  for (let r = 0; r < X.length; r++) {
    const w = weights ? weights[r] : 1;
    for (let i = 0; i < d; i++) {
      rhs[i] += w * X[r][i] * y[r];
      for (let j = 0; j < d; j++) G[i][j] += w * X[r][i] * X[r][j];
    }
  }
  for (let i = 0; i < d; i++) G[i][i] += lambda;
  return solveLinear(G, rhs);
}
export function powerIteration(M, iterations = 100, seed = 1) {
  const rng = new Rng(seed);
  let v = normalize(randomVector(M.length, rng, 1));
  let lambda = 0;
  for (let it = 0; it < iterations; it++) {
    const w = matVec(M, v);
    lambda = dot(v, w);
    const n = norm(w);
    if (n === 0) break;
    v = w.map((x) => x / n);
  }
  return { vector: v, value: lambda };
}
export function pca(vectors, components = 2, iterations = 200, seed = 1) {
  if (!vectors.length) return { components: [], mean: [], explained: [] };
  const d = vectors[0].length;
  const mu = zeros(d);
  for (const v of vectors) addInPlace(mu, v, 1 / vectors.length);
  const centered = vectors.map((v) => sub(v, mu));
  let cov = gramMatrix(centered, 0).map((row) => row.map((x) => x / Math.max(1, vectors.length - 1)));
  const totalVar = cov.reduce((s, row, i) => s + row[i], 0) || 1;
  const comps = [], explained = [];
  for (let c = 0; c < Math.min(components, d); c++) {
    const { vector, value } = powerIteration(cov, iterations, seed + c);
    comps.push(vector);
    explained.push(Math.max(0, value) / totalVar);
    cov = cov.map((row, i) => row.map((x, j) => x - value * vector[i] * vector[j]));
  }
  return { components: comps, mean: mu, explained };
}
export function projectPca(model, v) {
  const centered = sub(v, model.mean);
  return model.components.map((c) => dot(centered, c));
}
export class SparseVector {
  constructor(entries = []) {
    this.map = new Map();
    for (const [k, v] of entries) if (v !== 0) this.map.set(k, v);
  }
  static fromObject(obj) { return new SparseVector(Object.entries(obj).map(([k, v]) => [k, v])); }
  get(k) { return this.map.get(k) ?? 0; }
  set(k, v) { if (v === 0) this.map.delete(k); else this.map.set(k, v); return this; }
  add(k, v) { return this.set(k, this.get(k) + v); }
  get size() { return this.map.size; }
  keys() { return [...this.map.keys()]; }
  entries() { return [...this.map.entries()]; }
  dot(other) {
    const [small, big] = this.size <= other.size ? [this, other] : [other, this];
    let s = 0;
    for (const [k, v] of small.map) s += v * big.get(k);
    return s;
  }
  norm() { return Math.sqrt(this.dot(this)); }
  normalize() {
    const n = this.norm();
    if (n === 0) return new SparseVector();
    return new SparseVector([...this.map].map(([k, v]) => [k, v / n]));
  }
  scale(s) { return new SparseVector([...this.map].map(([k, v]) => [k, v * s])); }
  addVec(other, alpha = 1) {
    const out = new SparseVector(this.entries());
    for (const [k, v] of other.map) out.add(k, alpha * v);
    return out;
  }
  topK(k) { return this.entries().sort((a, b) => b[1] - a[1]).slice(0, k); }
  toObject() { return Object.fromEntries(this.map); }
  toDense(dim, indexOf) {
    const out = zeros(dim);
    for (const [k, v] of this.map) {
      const i = indexOf ? indexOf(k) : k;
      if (i >= 0 && i < dim) out[i] = v;
    }
    return out;
  }
}
export function cosineDense(a, b) {
  const na = norm(a), nb = norm(b);
  return na === 0 || nb === 0 ? 0 : dot(a, b) / (na * nb);
}
export function euclidean(a, b) { return norm(sub(a, b)); }
export function manhattan(a, b) { return a.reduce((s, x, i) => s + Math.abs(x - (b[i] ?? 0)), 0); }
