import { createRNG } from "./rng.mjs";
import { cosineDistance, dot, euclidean, jacobiEigen, knnIndices, normalizeRows, normalizeVector, pairwiseDistances, squaredEuclidean, validateDataset, zeros } from "./linalg.mjs";
import { KMeans } from "./kmeans.mjs";
export function rbfAffinity(data, gamma = null) {
  validateDataset(data);
  const effectiveGamma = gamma ?? 1 / data[0].length;
  const matrix = zeros(data.length, data.length);
  for (let i = 0; i < data.length; i++) {
    for (let j = i; j < data.length; j++) {
      const value = i === j ? 1 : Math.exp(-effectiveGamma * squaredEuclidean(data[i], data[j]));
      matrix[i][j] = value;
      matrix[j][i] = value;
    }
  }
  return matrix;
}
export function knnAffinity(data, neighbors = 10, options = {}) {
  validateDataset(data);
  const mode = options.mode ?? "connectivity";
  const gamma = options.gamma ?? null;
  const effectiveGamma = gamma ?? 1 / data[0].length;
  const matrix = zeros(data.length, data.length);
  const knn = knnIndices(data, neighbors, options.metric ?? "euclidean");
  knn.forEach((entries, i) => {
    matrix[i][i] = 1;
    for (const entry of entries) {
      const value = mode === "distance" ? Math.exp(-effectiveGamma * entry.distance ** 2) : 1;
      matrix[i][entry.j] = Math.max(matrix[i][entry.j], value);
      matrix[entry.j][i] = Math.max(matrix[entry.j][i], value);
    }
  });
  return matrix;
}
export function nearestNeighborsAffinity(data, neighbors = 10) {
  return knnAffinity(data, neighbors, { mode: "connectivity" });
}
export function cosineAffinity(data) {
  validateDataset(data);
  const normalized = normalizeRows(data);
  return normalized.map((row) => normalized.map((other) => Math.max(0, dot(row, other))));
}
export function sigmoidAffinity(data, gamma = null, coef0 = 1) {
  const effectiveGamma = gamma ?? 1 / data[0].length;
  return data.map((row) => data.map((other) => Math.tanh(effectiveGamma * dot(row, other) + coef0)));
}
export function polynomialAffinity(data, degree = 3, gamma = null, coef0 = 1) {
  const effectiveGamma = gamma ?? 1 / data[0].length;
  return data.map((row) => data.map((other) => Math.pow(effectiveGamma * dot(row, other) + coef0, degree)));
}
export function selfTuningAffinity(data, neighbors = 7) {
  validateDataset(data);
  const distances = pairwiseDistances(data);
  const scales = distances.map((row, index) => {
    const sorted = row.filter((_, j) => j !== index).sort((a, b) => a - b);
    return Math.max(sorted[Math.min(neighbors - 1, sorted.length - 1)], 1e-12);
  });
  const matrix = zeros(data.length, data.length);
  for (let i = 0; i < data.length; i++) {
    for (let j = 0; j < data.length; j++) {
      matrix[i][j] = i === j ? 1 : Math.exp(-(distances[i][j] ** 2) / (scales[i] * scales[j]));
    }
  }
  return { affinity: matrix, scales };
}
export function buildAffinity(data, options = {}) {
  const affinity = options.affinity ?? "rbf";
  if (Array.isArray(affinity)) return affinity.map((row) => [...row]);
  switch (affinity) {
    case "rbf": return rbfAffinity(data, options.gamma ?? null);
    case "nearest_neighbors": return knnAffinity(data, options.nNeighbors ?? 10, { mode: "connectivity" });
    case "knn_rbf": return knnAffinity(data, options.nNeighbors ?? 10, { mode: "distance", gamma: options.gamma ?? null });
    case "cosine": return cosineAffinity(data);
    case "sigmoid": return sigmoidAffinity(data, options.gamma ?? null, options.coef0 ?? 1);
    case "polynomial": return polynomialAffinity(data, options.degree ?? 3, options.gamma ?? null, options.coef0 ?? 1);
    case "self_tuning": return selfTuningAffinity(data, options.nNeighbors ?? 7).affinity;
    case "precomputed": throw new TypeError("precomputed affinity must be passed as matrix");
    default: throw new RangeError(`unknown affinity ${affinity}`);
  }
}
export function graphLaplacian(affinity, options = {}) {
  const type = options.type ?? "normalized";
  const n = affinity.length;
  const degrees = affinity.map((row) => row.reduce((a, b) => a + b, 0));
  const laplacian = zeros(n, n);
  if (type === "unnormalized") {
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) laplacian[i][j] = (i === j ? degrees[i] : 0) - affinity[i][j];
    }
    return { laplacian, degrees };
  }
  if (type === "random_walk") {
    for (let i = 0; i < n; i++) {
      const degree = degrees[i] || 1;
      for (let j = 0; j < n; j++) laplacian[i][j] = (i === j ? 1 : 0) - affinity[i][j] / degree;
    }
    return { laplacian, degrees };
  }
  if (type === "normalized") {
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        const denom = Math.sqrt((degrees[i] || 1) * (degrees[j] || 1));
        laplacian[i][j] = (i === j ? 1 : 0) - affinity[i][j] / denom;
      }
    }
    return { laplacian, degrees };
  }
  throw new RangeError(`unknown laplacian type ${type}`);
}
export function spectralEmbedding(data, options = {}) {
  validateDataset(data);
  const nComponents = options.nComponents ?? 2;
  const affinity = buildAffinity(data, options);
  const { laplacian, degrees } = graphLaplacian(affinity, { type: options.laplacian ?? "normalized" });
  const eigen = jacobiEigen(laplacian);
  const ascending = eigen.values.map((value, index) => ({ value, vector: eigen.vectors[index] })).sort((a, b) => a.value - b.value);
  const selected = ascending.slice(0, Math.min(nComponents, data.length));
  let embedding = data.map((_, row) => selected.map((entry) => entry.vector[row]));
  if (options.dropFirst && embedding[0].length > 1) embedding = embedding.map((row) => row.slice(1));
  if (options.rowNormalize ?? true) embedding = normalizeRows(embedding);
  return {
    embedding,
    eigenvalues: selected.map((entry) => entry.value),
    allEigenvalues: ascending.map((entry) => entry.value),
    affinity,
    degrees,
  };
}
export class SpectralClustering {
  constructor(options = {}) {
    this.k = options.k ?? options.nClusters ?? 3;
    this.affinity = options.affinity ?? "rbf";
    this.gamma = options.gamma ?? null;
    this.nNeighbors = options.nNeighbors ?? 10;
    this.assignLabels = options.assignLabels ?? "kmeans";
    this.seed = options.seed ?? 42;
    this.laplacian = options.laplacian ?? "normalized";
    this.nComponents = options.nComponents ?? null;
  }
  fit(data) {
    validateDataset(data);
    if (this.k < 1 || this.k > data.length) throw new RangeError("k out of range");
    const components = this.nComponents ?? this.k;
    const result = spectralEmbedding(data, {
      nComponents: components,
      affinity: this.affinity,
      gamma: this.gamma,
      nNeighbors: this.nNeighbors,
      laplacian: this.laplacian,
      rowNormalize: true,
    });
    this.embedding_ = result.embedding;
    this.eigenvalues_ = result.eigenvalues;
    this.allEigenvalues_ = result.allEigenvalues;
    this.affinityMatrix_ = result.affinity;
    if (this.assignLabels === "discretize") {
      this.labels_ = discretizeEmbedding(this.embedding_, this.k, this.seed);
      this.clusterCenters_ = null;
    } else if (this.assignLabels === "cluster_qr") {
      this.labels_ = clusterQrEmbedding(this.embedding_, this.k);
      this.clusterCenters_ = null;
    } else {
      const model = new KMeans({ k: this.k, seed: this.seed, nInit: 6 }).fit(this.embedding_);
      this.labels_ = model.labels_;
      this.clusterCenters_ = model.clusterCenters_;
      this.embeddingModel_ = model;
    }
    this.nClusters_ = new Set(this.labels_).size;
    this.normalizedCut_ = normalizedCutValue(this.affinityMatrix_, this.labels_);
    return this;
  }
  fitPredict(data) {
    return this.fit(data).labels_;
  }
  checkpoint() {
    return { type: "SpectralClustering", version: 1, params: { k: this.k, affinity: typeof this.affinity === "string" ? this.affinity : "precomputed", gamma: this.gamma, nNeighbors: this.nNeighbors, assignLabels: this.assignLabels, seed: this.seed }, labels: this.labels_, embedding: this.embedding_, eigenvalues: this.eigenvalues_, normalizedCut: this.normalizedCut_ };
  }
  toJSON() {
    return this.checkpoint();
  }
}
export function discretizeEmbedding(embedding, k, seed = 42) {
  const rng = createRNG(seed);
  const normalized = normalizeRows(embedding);
  const model = new KMeans({ k, seed: rng.seed, nInit: 4 }).fit(normalized);
  let labels = model.labels_;
  let centers = model.clusterCenters_.map(normalizeVector);
  for (let iteration = 0; iteration < 20; iteration++) {
    const nextLabels = normalized.map((row) => {
      let best = 0;
      let bestValue = -Infinity;
      centers.forEach((center, index) => {
        const value = dot(row, center);
        if (value > bestValue) {
          bestValue = value;
          best = index;
        }
      });
      return best;
    });
    if (nextLabels.every((label, index) => label === labels[index])) break;
    labels = nextLabels;
    centers = centers.map((center, cluster) => {
      const members = normalized.filter((_, index) => labels[index] === cluster);
      if (members.length === 0) return center;
      return normalizeVector(center.map((_, j) => members.reduce((sum, row) => sum + row[j], 0)));
    });
  }
  return labels;
}
export function clusterQrEmbedding(embedding, k) {
  const normalized = normalizeRows(embedding);
  const selectedRows = [];
  const residual = normalized.map((row) => [...row]);
  for (let component = 0; component < Math.min(k, normalized.length); component++) {
    let bestRow = 0;
    let bestNorm = -Infinity;
    residual.forEach((row, index) => {
      const value = row.reduce((sum, entry) => sum + entry * entry, 0);
      if (value > bestNorm) {
        bestNorm = value;
        bestRow = index;
      }
    });
    selectedRows.push(bestRow);
    const pivot = normalizeVector(residual[bestRow]);
    for (let i = 0; i < residual.length; i++) {
      const projection = dot(residual[i], pivot);
      residual[i] = residual[i].map((value, j) => value - projection * pivot[j]);
    }
  }
  const centers = selectedRows.map((index) => normalized[index]);
  return normalized.map((row) => {
    let best = 0;
    let bestDistance = Infinity;
    centers.forEach((center, index) => {
      const distance = euclidean(row, center);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = index;
      }
    });
    return best;
  });
}
export function normalizedCutValue(affinity, labels) {
  const clusters = [...new Set(labels)];
  let total = 0;
  for (const cluster of clusters) {
    let cut = 0;
    let volume = 0;
    labels.forEach((label, i) => {
      if (label !== cluster) return;
      affinity[i].forEach((weight, j) => {
        volume += weight;
        if (labels[j] !== cluster) cut += weight;
      });
    });
    total += volume === 0 ? 0 : cut / volume;
  }
  return total;
}
export function ratioCutValue(affinity, labels) {
  const clusters = [...new Set(labels)];
  let total = 0;
  for (const cluster of clusters) {
    let cut = 0;
    let size = 0;
    labels.forEach((label, i) => {
      if (label !== cluster) return;
      size++;
      affinity[i].forEach((weight, j) => {
        if (labels[j] !== cluster) cut += weight;
      });
    });
    total += size === 0 ? 0 : cut / size;
  }
  return total;
}
export function eigengapHeuristic(eigenvalues, maxK = 10) {
  const sorted = [...eigenvalues].sort((a, b) => a - b);
  const gaps = [];
  for (let k = 1; k < Math.min(maxK, sorted.length); k++) {
    gaps.push({ k, gap: sorted[k] - sorted[k - 1] });
  }
  gaps.sort((a, b) => b.gap - a.gap);
  return { suggestedK: gaps[0]?.k ?? 1, gaps };
}
export class LabelPropagation {
  constructor(options = {}) {
    this.affinity = options.affinity ?? "knn_rbf";
    this.nNeighbors = options.nNeighbors ?? 10;
    this.gamma = options.gamma ?? null;
    this.alpha = options.alpha ?? 0.8;
    this.maxIter = options.maxIter ?? 200;
    this.tol = options.tol ?? 1e-6;
  }
  fit(data, labels) {
    validateDataset(data);
    if (labels.length !== data.length) throw new TypeError("labels length mismatch");
    const affinity = buildAffinity(data, { affinity: this.affinity, nNeighbors: this.nNeighbors, gamma: this.gamma });
    const degrees = affinity.map((row) => row.reduce((a, b) => a + b, 0));
    const transition = affinity.map((row, i) => row.map((value, j) => value / Math.sqrt((degrees[i] || 1) * (degrees[j] || 1))));
    const classes = [...new Set(labels.filter((label) => label >= 0))].sort((a, b) => a - b);
    const classIndex = new Map(classes.map((label, index) => [label, index]));
    const initial = labels.map((label) => {
      const row = new Array(classes.length).fill(0);
      if (label >= 0) row[classIndex.get(label)] = 1;
      return row;
    });
    let scores = initial.map((row) => [...row]);
    this.history_ = [];
    for (let iteration = 0; iteration < this.maxIter; iteration++) {
      const next = scores.map((_, i) => classes.map((_, c) => {
        let propagated = 0;
        for (let j = 0; j < data.length; j++) propagated += transition[i][j] * scores[j][c];
        return this.alpha * propagated + (1 - this.alpha) * initial[i][c];
      }));
      let change = 0;
      next.forEach((row, i) => row.forEach((value, c) => {
        change = Math.max(change, Math.abs(value - scores[i][c]));
      }));
      scores = next;
      this.history_.push({ iteration, change });
      if (change < this.tol) break;
    }
    this.classes_ = classes;
    this.scores_ = scores;
    this.labels_ = scores.map((row, index) => (labels[index] >= 0 ? labels[index] : classes[row.indexOf(Math.max(...row))]));
    this.affinityMatrix_ = affinity;
    return this;
  }
  fitPredict(data, labels) {
    return this.fit(data, labels).labels_;
  }
}
export function diffusionMap(data, options = {}) {
  const affinity = buildAffinity(data, { affinity: options.affinity ?? "rbf", gamma: options.gamma ?? null, nNeighbors: options.nNeighbors ?? 10 });
  const degrees = affinity.map((row) => row.reduce((a, b) => a + b, 0));
  const normalized = affinity.map((row, i) => row.map((value, j) => value / Math.sqrt((degrees[i] || 1) * (degrees[j] || 1))));
  const eigen = jacobiEigen(normalized);
  const time = options.time ?? 1;
  const components = options.nComponents ?? 2;
  const embedding = data.map((_, row) => eigen.vectors.slice(1, components + 1).map((vector, index) => Math.pow(Math.max(eigen.values[index + 1], 0), time) * vector[row]));
  return { embedding, eigenvalues: eigen.values.slice(0, components + 1), affinity };
}
export function cosineAffinityDistance(a, b) {
  return cosineDistance(a, b);
}
