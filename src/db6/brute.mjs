import { BoundedTopK, VectorError, assertMetric, distance, distanceToScore, recallAtK, toFloat32 } from './metrics.mjs';
export class BruteForceIndex {
  constructor(options = {}) {
    this.dim = options.dim ?? null;
    this.metric = assertMetric(options.metric ?? 'cosine');
    this.entries = new Map();
    this.deleted = new Set();
    this.searches = 0;
    this.distanceComputations = 0;
  }
  get size() { return this.entries.size; }
  has(id) { return this.entries.has(id); }
  get(id) {
    const vector = this.entries.get(id);
    return vector ? Float32Array.from(vector) : null;
  }
  add(id, vector) {
    const vec = toFloat32(vector, this.dim);
    if (this.dim === null) this.dim = vec.length;
    this.entries.set(id, vec);
    this.deleted.delete(id);
    return this;
  }
  addMany(entries) {
    for (const entry of entries) {
      if (Array.isArray(entry)) this.add(entry[0], entry[1]);
      else this.add(entry.id, entry.vector);
    }
    return this;
  }
  delete(id) {
    const existed = this.entries.delete(id);
    if (existed) this.deleted.add(id);
    return existed;
  }
  clear() {
    this.entries.clear();
    this.deleted.clear();
    return this;
  }
  ids() { return [...this.entries.keys()]; }
  search(query, k = 10, options = {}) {
    const vec = toFloat32(query, this.dim);
    if (k <= 0) return [];
    this.searches++;
    const filter = options.filter ?? null;
    const exclude = options.exclude ? new Set(options.exclude) : null;
    const top = new BoundedTopK(k, (r) => r.score);
    for (const [id, vector] of this.entries) {
      if (exclude && exclude.has(id)) continue;
      if (filter && !filter(id)) continue;
      this.distanceComputations++;
      const dist = distance(vec, vector, this.metric);
      top.offer({ id, distance: dist, score: distanceToScore(dist, this.metric) });
    }
    return top.results();
  }
  radiusSearch(query, radius, options = {}) {
    const vec = toFloat32(query, this.dim);
    const filter = options.filter ?? null;
    const results = [];
    for (const [id, vector] of this.entries) {
      if (filter && !filter(id)) continue;
      const dist = distance(vec, vector, this.metric);
      if (dist <= radius) results.push({ id, distance: dist, score: distanceToScore(dist, this.metric) });
    }
    return results.sort((a, b) => a.distance - b.distance).slice(0, options.limit ?? Infinity);
  }
  batchSearch(queries, k = 10, options = {}) {
    return queries.map((query) => this.search(query, k, options));
  }
  distanceMatrix(ids = null) {
    const selected = ids ?? this.ids();
    const matrix = selected.map(() => new Float32Array(selected.length));
    for (let i = 0; i < selected.length; i++) {
      for (let j = i + 1; j < selected.length; j++) {
        const d = distance(this.entries.get(selected[i]), this.entries.get(selected[j]), this.metric);
        matrix[i][j] = d;
        matrix[j][i] = d;
      }
    }
    return { ids: selected, matrix };
  }
  knnGraph(k = 10) {
    const graph = new Map();
    for (const [id, vector] of this.entries) {
      graph.set(id, this.search(vector, k + 1).filter((r) => r.id !== id).slice(0, k));
    }
    return graph;
  }
  mutualKnnGraph(k = 10) {
    const graph = this.knnGraph(k);
    const mutual = new Map();
    for (const [id, neighbors] of graph) {
      mutual.set(id, neighbors.filter((n) => graph.get(n.id)?.some((m) => m.id === id)));
    }
    return mutual;
  }
  stats() {
    return {
      type: 'brute',
      dim: this.dim,
      metric: this.metric,
      size: this.size,
      deleted: this.deleted.size,
      searches: this.searches,
      distanceComputations: this.distanceComputations,
      memoryBytes: this.size * (this.dim || 0) * 4,
    };
  }
  toJSON() {
    return {
      dim: this.dim,
      metric: this.metric,
      entries: [...this.entries].map(([id, vector]) => ({ id, vector: Array.from(vector) })),
    };
  }
  static fromJSON(data) {
    const index = new BruteForceIndex(data);
    index.addMany(data.entries);
    return index;
  }
}
export function bruteForceSearch(entries, query, k = 10, metric = 'cosine', filter = null) {
  const index = new BruteForceIndex({ metric, dim: query.length });
  index.addMany(entries);
  return index.search(query, k, { filter });
}
export function benchmarkIndex(index, brute, queries, k = 10, searchOptions = {}) {
  const latencies = [];
  const recalls = [];
  for (const query of queries) {
    const truth = brute.search(query, k);
    const started = performance.now();
    const got = index.search(query, k, searchOptions);
    latencies.push(performance.now() - started);
    recalls.push(recallAtK(got, truth, k));
  }
  const bruteLatencies = [];
  for (const query of queries) {
    const started = performance.now();
    brute.search(query, k);
    bruteLatencies.push(performance.now() - started);
  }
  const avg = (values) => values.reduce((s, v) => s + v, 0) / Math.max(1, values.length);
  const sorted = [...latencies].sort((a, b) => a - b);
  return {
    k,
    queries: queries.length,
    recall: avg(recalls),
    minRecall: recalls.length ? Math.min(...recalls) : 0,
    avgLatencyMs: avg(latencies),
    p95LatencyMs: sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] : 0,
    bruteAvgLatencyMs: avg(bruteLatencies),
    speedup: avg(latencies) > 0 ? avg(bruteLatencies) / avg(latencies) : Infinity,
    recalls,
  };
}
export function recallCurve(index, brute, queries, ks, searchOptions = {}) {
  return ks.map((k) => {
    const result = benchmarkIndex(index, brute, queries, k, searchOptions);
    return { k, recall: result.recall, avgLatencyMs: result.avgLatencyMs };
  });
}
export function assertRecallAtLeast(benchmark, threshold) {
  if (benchmark.recall < threshold) {
    throw new VectorError(`recall ${benchmark.recall.toFixed(4)} < ${threshold}`, 'LOW_RECALL');
  }
  return true;
}
