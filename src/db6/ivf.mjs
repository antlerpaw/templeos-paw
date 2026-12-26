import { kMeans } from './kmeans.mjs';
import { BoundedTopK, VectorError, assertMetric, distance, distanceToScore, toFloat32 } from './metrics.mjs';
export class IVFIndex {
  constructor(options = {}) {
    this.dim = options.dim ?? null;
    this.nlist = options.nlist ?? 16;
    this.nprobe = options.nprobe ?? 4;
    this.metric = assertMetric(options.metric ?? 'cosine');
    this.seed = options.seed ?? 99;
    this.centroids = [];
    this.lists = [];
    this.entries = new Map();
    this.assignments = new Map();
    this.deleted = new Set();
    this.trained = false;
    this.pending = [];
    this.searches = 0;
    this.distanceComputations = 0;
    if (this.nlist < 1) throw new VectorError('nlist must be >= 1');
    if (this.nprobe < 1) throw new VectorError('nprobe must be >= 1');
  }
  get size() { return this.entries.size; }
  has(id) { return this.entries.has(id); }
  get(id) {
    const vector = this.entries.get(id);
    return vector ? Float32Array.from(vector) : null;
  }
  train(vectors) {
    if (!vectors.length) throw new VectorError('cannot train IVF on empty set', 'EMPTY_DATASET');
    const dim = vectors[0].length;
    if (this.dim === null) this.dim = dim;
    const effectiveNlist = Math.min(this.nlist, vectors.length);
    const result = kMeans(vectors.map((v) => toFloat32(v, this.dim)), effectiveNlist, {
      seed: this.seed,
      metric: this.metric === 'dot' ? 'l2' : this.metric,
      iterations: 100,
    });
    this.centroids = result.centroids;
    this.lists = Array.from({ length: this.centroids.length }, () => new Set());
    this.trained = true;
    this.trainingInertia = result.inertia;
    const pending = this.pending;
    this.pending = [];
    for (const [id, vector] of this.entries) this.assignEntry(id, vector);
    for (const entry of pending) {
      if (!this.entries.has(entry.id)) this.add(entry.id, entry.vector);
    }
    return this;
  }
  trainOnEntries(entries) {
    const vectors = entries.map((e) => (Array.isArray(e) ? e[1] : e.vector));
    for (const entry of entries) {
      const id = Array.isArray(entry) ? entry[0] : entry.id;
      const vector = Array.isArray(entry) ? entry[1] : entry.vector;
      const vec = toFloat32(vector, this.dim);
      if (this.dim === null) this.dim = vec.length;
      this.entries.set(id, vec);
    }
    return this.train(vectors);
  }
  nearestCentroid(vector) {
    let best = 0;
    let bestDist = Infinity;
    for (let i = 0; i < this.centroids.length; i++) {
      this.distanceComputations++;
      const d = distance(vector, this.centroids[i], this.metric);
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    }
    return { index: best, distance: bestDist };
  }
  rankedCentroids(vector) {
    return this.centroids
      .map((centroid, index) => ({ index, distance: distance(vector, centroid, this.metric) }))
      .sort((a, b) => a.distance - b.distance);
  }
  assignEntry(id, vector) {
    const previous = this.assignments.get(id);
    if (previous !== undefined && this.lists[previous]) this.lists[previous].delete(id);
    const { index } = this.nearestCentroid(vector);
    this.assignments.set(id, index);
    this.lists[index].add(id);
    return index;
  }
  add(id, vector) {
    const vec = toFloat32(vector, this.dim);
    if (this.dim === null) this.dim = vec.length;
    this.entries.set(id, vec);
    this.deleted.delete(id);
    if (!this.trained) {
      this.pending.push({ id, vector: vec });
      if (this.entries.size >= Math.max(this.nlist * 4, 64)) this.train([...this.entries.values()]);
      return this;
    }
    this.assignEntry(id, vec);
    return this;
  }
  addMany(entries) {
    const list = [...entries];
    if (!this.trained && list.length >= this.nlist) {
      this.trainOnEntries(list);
      return this;
    }
    for (const entry of list) {
      if (Array.isArray(entry)) this.add(entry[0], entry[1]);
      else this.add(entry.id, entry.vector);
    }
    return this;
  }
  ensureTrained() {
    if (!this.trained && this.entries.size) this.train([...this.entries.values()]);
    return this.trained;
  }
  delete(id) {
    if (!this.entries.delete(id)) return false;
    const listIndex = this.assignments.get(id);
    if (listIndex !== undefined && this.lists[listIndex]) this.lists[listIndex].delete(id);
    this.assignments.delete(id);
    this.deleted.add(id);
    this.pending = this.pending.filter((entry) => entry.id !== id);
    return true;
  }
  setNprobe(nprobe) {
    if (!Number.isInteger(nprobe) || nprobe < 1) throw new VectorError('nprobe must be positive integer');
    this.nprobe = nprobe;
    return this;
  }
  search(query, k = 10, options = {}) {
    const vec = toFloat32(query, this.dim);
    if (k <= 0 || this.size === 0) return [];
    this.ensureTrained();
    this.searches++;
    const nprobe = Math.min(options.nprobe ?? this.nprobe, this.centroids.length);
    const filter = options.filter ?? null;
    const ranked = this.rankedCentroids(vec).slice(0, nprobe);
    const top = new BoundedTopK(k, (r) => r.score);
    let scanned = 0;
    for (const { index } of ranked) {
      for (const id of this.lists[index]) {
        if (filter && !filter(id)) continue;
        const vector = this.entries.get(id);
        if (!vector) continue;
        scanned++;
        this.distanceComputations++;
        const dist = distance(vec, vector, this.metric);
        top.offer({ id, distance: dist, score: distanceToScore(dist, this.metric), list: index });
      }
    }
    this.lastSearchScanned = scanned;
    this.lastSearchProbedLists = ranked.map((r) => r.index);
    return top.results();
  }
  searchAdaptive(query, k = 10, options = {}) {
    const maxProbe = options.maxNprobe ?? this.centroids.length;
    let nprobe = options.startNprobe ?? 1;
    let results = [];
    while (nprobe <= maxProbe) {
      results = this.search(query, k, { ...options, nprobe });
      if (results.length >= k && (this.lastSearchScanned >= k * 4 || nprobe >= maxProbe)) break;
      if (nprobe >= maxProbe) break;
      nprobe = Math.min(maxProbe, nprobe * 2);
    }
    return results;
  }
  rebalance() {
    if (!this.entries.size) return { moved: 0 };
    const before = new Map(this.assignments);
    this.train([...this.entries.values()]);
    let moved = 0;
    for (const [id, listIndex] of this.assignments) if (before.get(id) !== listIndex) moved++;
    return { moved, lists: this.listSizes() };
  }
  listSizes() {
    return this.lists.map((list) => list.size);
  }
  imbalance() {
    const sizes = this.listSizes();
    if (!sizes.length) return 0;
    const avg = sizes.reduce((s, v) => s + v, 0) / sizes.length;
    if (avg === 0) return 0;
    return Math.max(...sizes) / avg;
  }
  stats() {
    return {
      type: 'ivf',
      dim: this.dim,
      metric: this.metric,
      nlist: this.centroids.length || this.nlist,
      nprobe: this.nprobe,
      trained: this.trained,
      size: this.size,
      pending: this.pending.length,
      deleted: this.deleted.size,
      listSizes: this.listSizes(),
      imbalance: this.imbalance(),
      trainingInertia: this.trainingInertia ?? null,
      searches: this.searches,
      distanceComputations: this.distanceComputations,
      lastSearchScanned: this.lastSearchScanned ?? 0,
    };
  }
  toJSON() {
    return {
      dim: this.dim,
      nlist: this.nlist,
      nprobe: this.nprobe,
      metric: this.metric,
      seed: this.seed,
      trained: this.trained,
      centroids: this.centroids.map((c) => Array.from(c)),
      entries: [...this.entries].map(([id, vector]) => ({ id, vector: Array.from(vector) })),
    };
  }
  static fromJSON(data) {
    const index = new IVFIndex(data);
    index.centroids = (data.centroids || []).map((c) => Float32Array.from(c));
    index.lists = Array.from({ length: index.centroids.length }, () => new Set());
    index.trained = Boolean(data.trained && index.centroids.length);
    for (const entry of data.entries || []) {
      const vec = Float32Array.from(entry.vector);
      index.entries.set(entry.id, vec);
      if (index.trained) index.assignEntry(entry.id, vec);
      else index.pending.push({ id: entry.id, vector: vec });
    }
    return index;
  }
  clear() {
    this.entries.clear();
    this.assignments.clear();
    this.lists = this.lists.map(() => new Set());
    this.pending = [];
    this.deleted.clear();
    return this;
  }
}
export function suggestNlist(count) {
  if (count <= 0) return 1;
  return Math.max(1, Math.min(4096, Math.round(4 * Math.sqrt(count))));
}
export function suggestNprobe(nlist, targetScanFraction = 0.1) {
  return Math.max(1, Math.min(nlist, Math.ceil(nlist * targetScanFraction)));
}
export function tuneNprobe(index, queries, groundTruth, k, nprobeValues) {
  return nprobeValues.map((nprobe) => {
    let recallSum = 0;
    let scannedSum = 0;
    const started = performance.now();
    queries.forEach((query, i) => {
      const got = new Set(index.search(query, k, { nprobe }).map((r) => r.id));
      const truth = groundTruth[i].slice(0, k).map((r) => r.id ?? r);
      recallSum += truth.filter((id) => got.has(id)).length / Math.max(1, truth.length);
      scannedSum += index.lastSearchScanned || 0;
    });
    return {
      nprobe,
      recall: recallSum / Math.max(1, queries.length),
      avgScanned: scannedSum / Math.max(1, queries.length),
      avgMs: (performance.now() - started) / Math.max(1, queries.length),
    };
  });
}
