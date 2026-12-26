export class VectorError extends Error {
  constructor(message, code = 'VECTOR_ERROR') {
    super(message);
    this.name = 'VectorError';
    this.code = code;
  }
}
export const METRICS = Object.freeze(['cosine', 'l2', 'dot', 'manhattan', 'chebyshev']);
export function assertMetric(metric) {
  if (!METRICS.includes(metric)) throw new VectorError(`unknown metric: ${metric}`, 'BAD_METRIC');
  return metric;
}
export function mulberry32(seed = 1) {
  let state = (seed >>> 0) || 0x9e3779b9;
  return function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function hashSeed(text) {
  let h = 2166136261 >>> 0;
  const s = String(text);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
export function gaussian(rng = Math.random) {
  let u = 0;
  let v = 0;
  while (u === 0) u = rng();
  while (v === 0) v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
export function randomVector(dim, rng = Math.random, scale = 1) {
  const out = new Float32Array(dim);
  for (let i = 0; i < dim; i++) out[i] = gaussian(rng) * scale;
  return out;
}
export function uniformVector(dim, rng = Math.random, lo = -1, hi = 1) {
  const out = new Float32Array(dim);
  for (let i = 0; i < dim; i++) out[i] = lo + rng() * (hi - lo);
  return out;
}
export function validateVector(vector, dim = null, name = 'vector') {
  if (!vector || typeof vector.length !== 'number') throw new VectorError(`${name} must be array-like`, 'BAD_VECTOR');
  if (vector.length === 0) throw new VectorError(`${name} must not be empty`, 'BAD_VECTOR');
  if (dim !== null && vector.length !== dim) throw new VectorError(`${name} dim ${vector.length} != ${dim}`, 'DIM_MISMATCH');
  for (let i = 0; i < vector.length; i++) {
    if (!Number.isFinite(vector[i])) throw new VectorError(`${name}[${i}] is not finite`, 'BAD_VECTOR');
  }
  return vector;
}
export function toFloat32(vector, dim = null) {
  validateVector(vector, dim);
  return Float32Array.from(vector);
}
export function assertSameDim(a, b) {
  if (a.length !== b.length) throw new VectorError(`dim mismatch ${a.length} vs ${b.length}`, 'DIM_MISMATCH');
}
export function dot(a, b) {
  assertSameDim(a, b);
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
}
export function normSquared(a) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * a[i];
  return sum;
}
export function norm(a) {
  return Math.sqrt(normSquared(a));
}
export function normalize(a, out = null) {
  const n = norm(a);
  const result = out || new Float32Array(a.length);
  if (n === 0) {
    result.fill(0);
    return result;
  }
  for (let i = 0; i < a.length; i++) result[i] = a[i] / n;
  return result;
}
export function isNormalized(a, eps = 1e-5) {
  return Math.abs(norm(a) - 1) <= eps;
}
export function cosineSimilarity(a, b) {
  assertSameDim(a, b);
  const na = norm(a);
  const nb = norm(b);
  if (na === 0 || nb === 0) return 0;
  const value = dot(a, b) / (na * nb);
  return Math.max(-1, Math.min(1, value));
}
export function cosineDistance(a, b) {
  return 1 - cosineSimilarity(a, b);
}
export function l2Squared(a, b) {
  assertSameDim(a, b);
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    const d = a[i] - b[i];
    sum += d * d;
  }
  return sum;
}
export function l2Distance(a, b) {
  return Math.sqrt(l2Squared(a, b));
}
export function manhattanDistance(a, b) {
  assertSameDim(a, b);
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
  return sum;
}
export function chebyshevDistance(a, b) {
  assertSameDim(a, b);
  let max = 0;
  for (let i = 0; i < a.length; i++) max = Math.max(max, Math.abs(a[i] - b[i]));
  return max;
}
export function canberraDistance(a, b) {
  assertSameDim(a, b);
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    const denom = Math.abs(a[i]) + Math.abs(b[i]);
    if (denom > 0) sum += Math.abs(a[i] - b[i]) / denom;
  }
  return sum;
}
export function minkowskiDistance(a, b, p = 3) {
  assertSameDim(a, b);
  if (!(p >= 1)) throw new VectorError('minkowski p must be >= 1');
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]) ** p;
  return sum ** (1 / p);
}
export function angularDistance(a, b) {
  return Math.acos(Math.max(-1, Math.min(1, cosineSimilarity(a, b)))) / Math.PI;
}
export function distance(a, b, metric = 'cosine') {
  assertMetric(metric);
  if (metric === 'cosine') return cosineDistance(a, b);
  if (metric === 'l2') return l2Distance(a, b);
  if (metric === 'dot') return -dot(a, b);
  if (metric === 'manhattan') return manhattanDistance(a, b);
  return chebyshevDistance(a, b);
}
export function similarity(a, b, metric = 'cosine') {
  assertMetric(metric);
  if (metric === 'cosine') return cosineSimilarity(a, b);
  if (metric === 'dot') return dot(a, b);
  return -distance(a, b, metric);
}
export function distanceToScore(dist, metric = 'cosine') {
  if (metric === 'cosine') return 1 - dist;
  if (metric === 'dot') return -dist;
  return -dist;
}
export function addVectors(a, b, out = null) {
  assertSameDim(a, b);
  const result = out || new Float32Array(a.length);
  for (let i = 0; i < a.length; i++) result[i] = a[i] + b[i];
  return result;
}
export function subVectors(a, b, out = null) {
  assertSameDim(a, b);
  const result = out || new Float32Array(a.length);
  for (let i = 0; i < a.length; i++) result[i] = a[i] - b[i];
  return result;
}
export function scaleVector(a, factor, out = null) {
  const result = out || new Float32Array(a.length);
  for (let i = 0; i < a.length; i++) result[i] = a[i] * factor;
  return result;
}
export function axpy(alpha, x, y, out = null) {
  assertSameDim(x, y);
  const result = out || new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) result[i] = alpha * x[i] + y[i];
  return result;
}
export function meanVector(vectors) {
  if (!vectors.length) throw new VectorError('mean of empty set');
  const dim = vectors[0].length;
  const out = new Float64Array(dim);
  for (const vector of vectors) {
    validateVector(vector, dim);
    for (let i = 0; i < dim; i++) out[i] += vector[i];
  }
  for (let i = 0; i < dim; i++) out[i] /= vectors.length;
  return Float32Array.from(out);
}
export function weightedMeanVector(vectors, weights) {
  if (vectors.length !== weights.length || !vectors.length) throw new VectorError('vectors/weights mismatch');
  const dim = vectors[0].length;
  const out = new Float64Array(dim);
  let total = 0;
  for (let v = 0; v < vectors.length; v++) {
    total += weights[v];
    for (let i = 0; i < dim; i++) out[i] += vectors[v][i] * weights[v];
  }
  if (total === 0) throw new VectorError('weights sum to zero');
  for (let i = 0; i < dim; i++) out[i] /= total;
  return Float32Array.from(out);
}
export function centroid(vectors, metric = 'l2') {
  const mean = meanVector(vectors);
  return metric === 'cosine' ? normalize(mean) : mean;
}
export function variancePerDim(vectors) {
  const mean = meanVector(vectors);
  const out = new Float64Array(mean.length);
  for (const vector of vectors) {
    for (let i = 0; i < mean.length; i++) out[i] += (vector[i] - mean[i]) ** 2;
  }
  for (let i = 0; i < out.length; i++) out[i] /= vectors.length;
  return Float32Array.from(out);
}
export function minMaxPerDim(vectors) {
  if (!vectors.length) throw new VectorError('minMax of empty set');
  const dim = vectors[0].length;
  const min = Float32Array.from(vectors[0]);
  const max = Float32Array.from(vectors[0]);
  for (const vector of vectors) {
    for (let i = 0; i < dim; i++) {
      if (vector[i] < min[i]) min[i] = vector[i];
      if (vector[i] > max[i]) max[i] = vector[i];
    }
  }
  return { min, max };
}
export function clampVector(a, lo, hi) {
  const out = new Float32Array(a.length);
  for (let i = 0; i < a.length; i++) out[i] = Math.max(lo, Math.min(hi, a[i]));
  return out;
}
export function slerp(a, b, t) {
  const ua = normalize(a);
  const ub = normalize(b);
  const cos = Math.max(-1, Math.min(1, dot(ua, ub)));
  const theta = Math.acos(cos);
  if (theta < 1e-8) return normalize(addVectors(scaleVector(ua, 1 - t), scaleVector(ub, t)));
  const sinTheta = Math.sin(theta);
  const wa = Math.sin((1 - t) * theta) / sinTheta;
  const wb = Math.sin(t * theta) / sinTheta;
  return addVectors(scaleVector(ua, wa), scaleVector(ub, wb));
}
export function projectOnto(a, b) {
  const denom = normSquared(b);
  if (denom === 0) return new Float32Array(a.length);
  return scaleVector(b, dot(a, b) / denom);
}
export function gramSchmidt(vectors) {
  const basis = [];
  for (const vector of vectors) {
    let residual = Float32Array.from(vector);
    for (const q of basis) residual = subVectors(residual, projectOnto(residual, q));
    if (norm(residual) > 1e-10) basis.push(normalize(residual));
  }
  return basis;
}
export function randomOrthogonalMatrix(dim, rng = Math.random) {
  const columns = [];
  for (let i = 0; i < dim; i++) columns.push(randomVector(dim, rng));
  const basis = gramSchmidt(columns);
  while (basis.length < dim) {
    const extra = gramSchmidt([...basis, randomVector(dim, rng)]);
    basis.push(extra[extra.length - 1]);
  }
  return basis;
}
export function applyMatrixRows(rows, vector) {
  const out = new Float32Array(rows.length);
  for (let i = 0; i < rows.length; i++) out[i] = dot(rows[i], vector);
  return out;
}
export function powerIteration(vectors, { iterations = 50, seed = 7 } = {}) {
  if (!vectors.length) throw new VectorError('power iteration needs vectors');
  const dim = vectors[0].length;
  const mean = meanVector(vectors);
  const rng = mulberry32(seed);
  let component = normalize(randomVector(dim, rng));
  for (let iter = 0; iter < iterations; iter++) {
    const next = new Float64Array(dim);
    for (const vector of vectors) {
      const centered = subVectors(vector, mean);
      const coeff = dot(centered, component);
      for (let i = 0; i < dim; i++) next[i] += coeff * centered[i];
    }
    const candidate = normalize(Float32Array.from(next));
    const change = l2Distance(candidate, component);
    component = candidate;
    if (change < 1e-9) break;
  }
  let eigenvalue = 0;
  for (const vector of vectors) eigenvalue += dot(subVectors(vector, mean), component) ** 2;
  return { component, mean, eigenvalue: eigenvalue / vectors.length };
}
export class BinaryHeap {
  constructor(compare) {
    this.compare = compare;
    this.items = [];
  }
  get size() { return this.items.length; }
  peek() { return this.items[0]; }
  clear() { this.items.length = 0; }
  push(item) {
    const items = this.items;
    items.push(item);
    let i = items.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.compare(items[i], items[parent]) >= 0) break;
      [items[i], items[parent]] = [items[parent], items[i]];
      i = parent;
    }
    return this;
  }
  pop() {
    const items = this.items;
    if (!items.length) return undefined;
    const top = items[0];
    const last = items.pop();
    if (items.length) {
      items[0] = last;
      let i = 0;
      for (;;) {
        const left = i * 2 + 1;
        const right = left + 1;
        let best = i;
        if (left < items.length && this.compare(items[left], items[best]) < 0) best = left;
        if (right < items.length && this.compare(items[right], items[best]) < 0) best = right;
        if (best === i) break;
        [items[i], items[best]] = [items[best], items[i]];
        i = best;
      }
    }
    return top;
  }
  toArray() { return [...this.items]; }
  drainSorted() {
    const out = [];
    while (this.size) out.push(this.pop());
    return out;
  }
}
export function minHeapBy(key) {
  return new BinaryHeap((a, b) => key(a) - key(b));
}
export function maxHeapBy(key) {
  return new BinaryHeap((a, b) => key(b) - key(a));
}
export class BoundedTopK {
  constructor(k, scoreOf = (x) => x.score) {
    this.k = Math.max(0, k);
    this.scoreOf = scoreOf;
    this.heap = minHeapBy(scoreOf);
  }
  get size() { return this.heap.size; }
  threshold() { return this.heap.size < this.k ? -Infinity : this.scoreOf(this.heap.peek()); }
  offer(item) {
    if (this.k === 0) return false;
    if (this.heap.size < this.k) {
      this.heap.push(item);
      return true;
    }
    if (this.scoreOf(item) > this.scoreOf(this.heap.peek())) {
      this.heap.pop();
      this.heap.push(item);
      return true;
    }
    return false;
  }
  results() {
    return this.heap.toArray().sort((a, b) => this.scoreOf(b) - this.scoreOf(a));
  }
}
export function topKByScore(items, k, scoreOf = (x) => x.score) {
  const bounded = new BoundedTopK(k, scoreOf);
  for (const item of items) bounded.offer(item);
  return bounded.results();
}
export function sortByScoreDesc(results) {
  return [...results].sort((a, b) => b.score - a.score || String(a.id).localeCompare(String(b.id)));
}
export function sortByDistanceAsc(results) {
  return [...results].sort((a, b) => a.distance - b.distance || String(a.id).localeCompare(String(b.id)));
}
export function idsOf(results) {
  return results.map((r) => (typeof r === 'object' && r !== null ? r.id : r));
}
export function recallAtK(retrieved, groundTruth, k = null) {
  const truth = idsOf(groundTruth);
  const got = idsOf(retrieved);
  const limit = k === null ? truth.length : k;
  if (limit === 0) return 1;
  const truthSet = new Set(truth.slice(0, limit));
  let hits = 0;
  for (const id of got.slice(0, limit)) if (truthSet.has(id)) hits++;
  return hits / limit;
}
export function precisionAtK(retrieved, relevant, k = 10) {
  const rel = new Set(idsOf(relevant));
  const got = idsOf(retrieved).slice(0, k);
  if (!got.length) return 0;
  return got.filter((id) => rel.has(id)).length / got.length;
}
export function reciprocalRank(retrieved, relevant) {
  const rel = new Set(idsOf(relevant));
  const got = idsOf(retrieved);
  for (let i = 0; i < got.length; i++) if (rel.has(got[i])) return 1 / (i + 1);
  return 0;
}
export function averagePrecision(retrieved, relevant) {
  const rel = new Set(idsOf(relevant));
  if (!rel.size) return 0;
  const got = idsOf(retrieved);
  let hits = 0;
  let sum = 0;
  for (let i = 0; i < got.length; i++) {
    if (rel.has(got[i])) {
      hits++;
      sum += hits / (i + 1);
    }
  }
  return sum / rel.size;
}
export function ndcgAtK(retrieved, gains, k = 10) {
  const gainOf = gains instanceof Map ? (id) => gains.get(id) || 0 : (id) => gains[id] || 0;
  const got = idsOf(retrieved).slice(0, k);
  let dcg = 0;
  got.forEach((id, i) => { dcg += gainOf(id) / Math.log2(i + 2); });
  const ideal = [...new Set([...got, ...Object.keys(gains instanceof Map ? Object.fromEntries(gains) : gains)])]
    .sort((a, b) => gainOf(b) - gainOf(a)).slice(0, k);
  let idcg = 0;
  ideal.forEach((id, i) => { idcg += gainOf(id) / Math.log2(i + 2); });
  return idcg === 0 ? 0 : dcg / idcg;
}
export function jaccard(a, b) {
  const setA = new Set(a);
  const setB = new Set(b);
  let inter = 0;
  for (const item of setA) if (setB.has(item)) inter++;
  const union = setA.size + setB.size - inter;
  return union === 0 ? 1 : inter / union;
}
export function mean(values) {
  if (!values.length) return 0;
  return values.reduce((s, v) => s + v, 0) / values.length;
}
export function stddev(values) {
  if (!values.length) return 0;
  const m = mean(values);
  return Math.sqrt(mean(values.map((v) => (v - m) ** 2)));
}
export function percentile(values, p) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.max(0, Math.min(1, p)) * (sorted.length - 1);
  const lo = Math.floor(rank);
  const hi = Math.ceil(rank);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (rank - lo);
}
export function median(values) {
  return percentile(values, 0.5);
}
export function summarizeNumbers(values) {
  if (!values.length) return { count: 0, min: 0, max: 0, mean: 0, stddev: 0, p50: 0, p95: 0, p99: 0 };
  return {
    count: values.length,
    min: Math.min(...values),
    max: Math.max(...values),
    mean: mean(values),
    stddev: stddev(values),
    p50: percentile(values, 0.5),
    p95: percentile(values, 0.95),
    p99: percentile(values, 0.99),
  };
}
export function shuffle(array, rng = Math.random) {
  const out = [...array];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
export function sampleWithoutReplacement(array, n, rng = Math.random) {
  return shuffle(array, rng).slice(0, Math.min(n, array.length));
}
export function chunkArray(array, size) {
  const out = [];
  for (let i = 0; i < array.length; i += size) out.push(array.slice(i, i + size));
  return out;
}
export function softmax(values, temperature = 1) {
  const scaled = values.map((v) => v / temperature);
  const max = Math.max(...scaled);
  const exps = scaled.map((v) => Math.exp(v - max));
  const total = exps.reduce((s, v) => s + v, 0);
  return exps.map((v) => v / total);
}
export function sigmoid(x) {
  return 1 / (1 + Math.exp(-x));
}
export function pairwiseDistances(vectors, metric = 'l2') {
  const n = vectors.length;
  const matrix = Array.from({ length: n }, () => new Float32Array(n));
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const d = distance(vectors[i], vectors[j], metric);
      matrix[i][j] = d;
      matrix[j][i] = d;
    }
  }
  return matrix;
}
export function nearestCentroid(vector, centroids, metric = 'l2') {
  let best = -1;
  let bestDist = Infinity;
  for (let i = 0; i < centroids.length; i++) {
    const d = distance(vector, centroids[i], metric);
    if (d < bestDist) {
      bestDist = d;
      best = i;
    }
  }
  return { index: best, distance: bestDist };
}
export function generateClusteredVectors({ count = 100, dim = 16, clusters = 5, seed = 1, spread = 0.35, centerScale = 3 } = {}) {
  const rng = mulberry32(seed);
  const centers = [];
  for (let c = 0; c < clusters; c++) centers.push(randomVector(dim, rng, centerScale));
  const vectors = [];
  const labels = [];
  for (let i = 0; i < count; i++) {
    const label = Math.floor(rng() * clusters);
    const vector = new Float32Array(dim);
    for (let d = 0; d < dim; d++) vector[d] = centers[label][d] + gaussian(rng) * spread;
    vectors.push(vector);
    labels.push(label);
  }
  return { vectors, labels, centers };
}
export function generateUniformSphereVectors(count, dim, seed = 1) {
  const rng = mulberry32(seed);
  const vectors = [];
  for (let i = 0; i < count; i++) vectors.push(normalize(randomVector(dim, rng)));
  return vectors;
}
