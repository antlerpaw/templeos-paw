import { VectorError, distance, meanVector, mulberry32, normalize, validateVector } from './metrics.mjs';
export function validateDataset(vectors, dim = null) {
  if (!Array.isArray(vectors) || !vectors.length) throw new VectorError('dataset must be non-empty array', 'EMPTY_DATASET');
  const expected = dim ?? vectors[0].length;
  for (const vector of vectors) validateVector(vector, expected);
  return expected;
}
export function initRandomCentroids(vectors, k, rng) {
  const chosen = new Set();
  const centroids = [];
  while (centroids.length < Math.min(k, vectors.length)) {
    const idx = Math.floor(rng() * vectors.length);
    if (chosen.has(idx)) continue;
    chosen.add(idx);
    centroids.push(Float32Array.from(vectors[idx]));
  }
  while (centroids.length < k) centroids.push(Float32Array.from(vectors[centroids.length % vectors.length]));
  return centroids;
}
export function initKMeansPlusPlus(vectors, k, rng, metric = 'l2') {
  const centroids = [Float32Array.from(vectors[Math.floor(rng() * vectors.length)])];
  const closest = vectors.map((v) => distance(v, centroids[0], metric) ** 2);
  while (centroids.length < k) {
    const total = closest.reduce((s, v) => s + v, 0);
    let nextIndex = vectors.length - 1;
    if (total <= 0) {
      nextIndex = Math.floor(rng() * vectors.length);
    } else {
      let threshold = rng() * total;
      for (let i = 0; i < closest.length; i++) {
        threshold -= closest[i];
        if (threshold <= 0) {
          nextIndex = i;
          break;
        }
      }
    }
    const centroid = Float32Array.from(vectors[nextIndex]);
    centroids.push(centroid);
    for (let i = 0; i < vectors.length; i++) {
      const d = distance(vectors[i], centroid, metric) ** 2;
      if (d < closest[i]) closest[i] = d;
    }
  }
  return centroids;
}
export function assignToCentroids(vectors, centroids, metric = 'l2') {
  const assignments = new Int32Array(vectors.length);
  const distances = new Float64Array(vectors.length);
  for (let i = 0; i < vectors.length; i++) {
    let best = 0;
    let bestDist = Infinity;
    for (let c = 0; c < centroids.length; c++) {
      const d = distance(vectors[i], centroids[c], metric);
      if (d < bestDist) {
        bestDist = d;
        best = c;
      }
    }
    assignments[i] = best;
    distances[i] = bestDist;
  }
  return { assignments, distances };
}
export function computeInertia(vectors, centroids, assignments, metric = 'l2') {
  let inertia = 0;
  for (let i = 0; i < vectors.length; i++) inertia += distance(vectors[i], centroids[assignments[i]], metric) ** 2;
  return inertia;
}
export function clusterSizes(assignments, k) {
  const sizes = new Array(k).fill(0);
  for (const a of assignments) sizes[a]++;
  return sizes;
}
function recomputeCentroids(vectors, assignments, k, metric, distances) {
  const dim = vectors[0].length;
  const sums = Array.from({ length: k }, () => new Float64Array(dim));
  const counts = new Array(k).fill(0);
  for (let i = 0; i < vectors.length; i++) {
    counts[assignments[i]]++;
    for (let d = 0; d < dim; d++) sums[assignments[i]][d] += vectors[i][d];
  }
  const centroids = [];
  let farthest = 0;
  for (let i = 1; i < vectors.length; i++) if (distances[i] > distances[farthest]) farthest = i;
  for (let c = 0; c < k; c++) {
    if (counts[c] === 0) {
      centroids.push(Float32Array.from(vectors[farthest]));
      continue;
    }
    const centroid = new Float32Array(dim);
    for (let d = 0; d < dim; d++) centroid[d] = sums[c][d] / counts[c];
    centroids.push(metric === 'cosine' ? normalize(centroid) : centroid);
  }
  return centroids;
}
export function kMeans(vectors, k, options = {}) {
  const dim = validateDataset(vectors);
  if (!Number.isInteger(k) || k < 1) throw new VectorError('k must be positive integer');
  const iterations = options.iterations ?? 100;
  const tolerance = options.tolerance ?? 1e-6;
  const metric = options.metric ?? 'l2';
  const rng = mulberry32(options.seed ?? 42);
  const init = options.init ?? 'kmeans++';
  let centroids;
  if (options.initialCentroids) centroids = options.initialCentroids.map((c) => Float32Array.from(c));
  else if (init === 'random') centroids = initRandomCentroids(vectors, k, rng);
  else centroids = initKMeansPlusPlus(vectors, k, rng, metric);
  const inertiaHistory = [];
  let assignments = new Int32Array(vectors.length);
  let distances = new Float64Array(vectors.length);
  let previousInertia = Infinity;
  let iterationsRun = 0;
  for (let iter = 0; iter < iterations; iter++) {
    iterationsRun++;
    const assigned = assignToCentroids(vectors, centroids, metric);
    assignments = assigned.assignments;
    distances = assigned.distances;
    const inertia = computeInertia(vectors, centroids, assignments, metric);
    inertiaHistory.push(inertia);
    if (Math.abs(previousInertia - inertia) <= tolerance * Math.max(1, previousInertia)) break;
    previousInertia = inertia;
    centroids = recomputeCentroids(vectors, assignments, k, metric, distances);
  }
  const finalAssign = assignToCentroids(vectors, centroids, metric);
  assignments = finalAssign.assignments;
  const inertia = computeInertia(vectors, centroids, assignments, metric);
  return {
    centroids,
    assignments: Array.from(assignments),
    inertia,
    inertiaHistory,
    iterationsRun,
    clusterSizes: clusterSizes(assignments, k),
    dim,
    k,
    metric,
  };
}
export function sphericalKMeans(vectors, k, options = {}) {
  const normalized = vectors.map((v) => normalize(v));
  return kMeans(normalized, k, { ...options, metric: 'cosine' });
}
export function miniBatchKMeans(vectors, k, options = {}) {
  const dim = validateDataset(vectors);
  const batchSize = options.batchSize ?? 64;
  const epochs = options.epochs ?? 20;
  const metric = options.metric ?? 'l2';
  const rng = mulberry32(options.seed ?? 11);
  let centroids = initKMeansPlusPlus(vectors, k, rng, metric);
  const counts = new Array(k).fill(1);
  const history = [];
  for (let epoch = 0; epoch < epochs; epoch++) {
    const order = vectors.map((_, i) => i);
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    for (let start = 0; start < order.length; start += batchSize) {
      const batch = order.slice(start, start + batchSize).map((i) => vectors[i]);
      const { assignments } = assignToCentroids(batch, centroids, metric);
      const batchCounts = clusterSizes(assignments, k);
      for (let c = 0; c < k; c++) {
        if (!batchCounts[c]) continue;
        const members = batch.filter((_, i) => assignments[i] === c);
        const batchMean = meanVector(members);
        counts[c] += batchCounts[c];
        const eta = batchCounts[c] / counts[c];
        const updated = new Float32Array(dim);
        for (let d = 0; d < dim; d++) updated[d] = centroids[c][d] * (1 - eta) + batchMean[d] * eta;
        centroids[c] = metric === 'cosine' ? normalize(updated) : updated;
      }
    }
    const { assignments } = assignToCentroids(vectors, centroids, metric);
    history.push(computeInertia(vectors, centroids, assignments, metric));
  }
  const { assignments } = assignToCentroids(vectors, centroids, metric);
  return {
    centroids,
    assignments: Array.from(assignments),
    inertia: computeInertia(vectors, centroids, assignments, metric),
    inertiaHistory: history,
    iterationsRun: epochs,
    clusterSizes: clusterSizes(assignments, k),
    dim,
    k,
    metric,
  };
}
export function silhouetteScore(vectors, assignments, { sampleSize = 200, seed = 3, metric = 'l2' } = {}) {
  const n = vectors.length;
  if (n < 3) return 0;
  const rng = mulberry32(seed);
  const indices = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [indices[i], indices[j]] = [indices[j], indices[i]];
  }
  const sampled = indices.slice(0, Math.min(sampleSize, n));
  const clusters = new Map();
  assignments.forEach((label, i) => {
    if (!clusters.has(label)) clusters.set(label, []);
    clusters.get(label).push(i);
  });
  if (clusters.size < 2) return 0;
  let total = 0;
  for (const i of sampled) {
    const own = clusters.get(assignments[i]).filter((j) => j !== i);
    const a = own.length ? own.reduce((s, j) => s + distance(vectors[i], vectors[j], metric), 0) / own.length : 0;
    let b = Infinity;
    for (const [label, members] of clusters) {
      if (label === assignments[i] || !members.length) continue;
      const avg = members.reduce((s, j) => s + distance(vectors[i], vectors[j], metric), 0) / members.length;
      if (avg < b) b = avg;
    }
    total += Math.max(a, b) === 0 ? 0 : (b - a) / Math.max(a, b);
  }
  return total / sampled.length;
}
export function elbowCurve(vectors, ks, options = {}) {
  return ks.map((k) => {
    const result = kMeans(vectors, k, options);
    return { k, inertia: result.inertia, clusterSizes: result.clusterSizes };
  });
}
export function bisectingKMeans(vectors, k, options = {}) {
  validateDataset(vectors);
  let clusters = [{ indices: vectors.map((_, i) => i), centroid: meanVector(vectors) }];
  const rngSeed = options.seed ?? 5;
  let split = 0;
  while (clusters.length < k) {
    let target = 0;
    let worst = -1;
    clusters.forEach((cluster, idx) => {
      if (cluster.indices.length < 2) return;
      let sse = 0;
      for (const i of cluster.indices) sse += distance(vectors[i], cluster.centroid, options.metric ?? 'l2') ** 2;
      if (sse > worst) {
        worst = sse;
        target = idx;
      }
    });
    const cluster = clusters.splice(target, 1)[0];
    const subset = cluster.indices.map((i) => vectors[i]);
    const result = kMeans(subset, 2, { ...options, seed: rngSeed + split });
    split++;
    for (let c = 0; c < 2; c++) {
      const indices = cluster.indices.filter((_, i) => result.assignments[i] === c);
      if (indices.length) clusters.push({ indices, centroid: result.centroids[c] });
    }
    if (clusters.length === 0) break;
  }
  const assignments = new Array(vectors.length).fill(0);
  clusters.forEach((cluster, label) => cluster.indices.forEach((i) => { assignments[i] = label; }));
  const centroids = clusters.map((c) => c.centroid);
  return {
    centroids,
    assignments,
    inertia: computeInertia(vectors, centroids, assignments, options.metric ?? 'l2'),
    clusterSizes: clusterSizes(assignments, centroids.length),
    k: centroids.length,
  };
}
export class KMeansModel {
  constructor({ k = 8, metric = 'l2', seed = 42, iterations = 100 } = {}) {
    this.k = k;
    this.metric = metric;
    this.seed = seed;
    this.iterations = iterations;
    this.centroids = [];
    this.inertia = null;
  }
  fit(vectors) {
    const result = kMeans(vectors, this.k, { metric: this.metric, seed: this.seed, iterations: this.iterations });
    this.centroids = result.centroids;
    this.inertia = result.inertia;
    this.clusterSizes = result.clusterSizes;
    return this;
  }
  predict(vector) {
    if (!this.centroids.length) throw new VectorError('model not fitted', 'NOT_FITTED');
    let best = 0;
    let bestDist = Infinity;
    this.centroids.forEach((centroid, i) => {
      const d = distance(vector, centroid, this.metric);
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    });
    return best;
  }
  predictAll(vectors) {
    return vectors.map((v) => this.predict(v));
  }
  transform(vector) {
    return this.centroids.map((c) => distance(vector, c, this.metric));
  }
  toJSON() {
    return { k: this.k, metric: this.metric, seed: this.seed, inertia: this.inertia, centroids: this.centroids.map((c) => Array.from(c)) };
  }
  static fromJSON(data) {
    const model = new KMeansModel(data);
    model.centroids = data.centroids.map((c) => Float32Array.from(c));
    model.inertia = data.inertia;
    return model;
  }
}
