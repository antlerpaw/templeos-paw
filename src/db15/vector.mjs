export function fnv1a(text, seed = 2166136261) {
  let hash = seed >>> 0;
  const source = String(text);
  for (let i = 0; i < source.length; i++) {
    hash ^= source.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}
export function hashEmbedding(terms, dimensions = 128, options = {}) {
  const vector = new Float64Array(dimensions);
  const counts = new Map();
  for (const term of terms) counts.set(term, (counts.get(term) ?? 0) + 1);
  for (const [term, count] of counts) {
    const weight = options.sublinear === false ? count : 1 + Math.log(count);
    const hash = fnv1a(term, options.seed ?? 2166136261);
    const index = hash % dimensions;
    const sign = ((hash >>> 16) & 1) === 0 ? 1 : -1;
    vector[index] += sign * weight;
    if (options.ngrams) {
      const padded = `^${term}$`;
      for (let i = 0; i + 3 <= padded.length; i++) {
        const gram = padded.slice(i, i + 3);
        const gramHash = fnv1a(gram, 424243);
        const gramIndex = gramHash % dimensions;
        const gramSign = ((gramHash >>> 16) & 1) === 0 ? 1 : -1;
        vector[gramIndex] += gramSign * weight * 0.35;
      }
    }
  }
  return normalizeVector(vector);
}
export function normalizeVector(vector) {
  let norm = 0;
  for (const value of vector) norm += value * value;
  norm = Math.sqrt(norm);
  const out = new Float64Array(vector.length);
  if (norm === 0) return out;
  for (let i = 0; i < vector.length; i++) out[i] = vector[i] / norm;
  return out;
}
export function cosineSimilarity(a, b) {
  const length = Math.min(a.length, b.length);
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}
export function dotProduct(a, b) {
  const length = Math.min(a.length, b.length);
  let dot = 0;
  for (let i = 0; i < length; i++) dot += a[i] * b[i];
  return dot;
}
export function euclideanDistance(a, b) {
  const length = Math.min(a.length, b.length);
  let sum = 0;
  for (let i = 0; i < length; i++) sum += (a[i] - b[i]) ** 2;
  return Math.sqrt(sum);
}
export class TfidfVectorizer {
  constructor(analyzer, options = {}) {
    this.analyzer = analyzer;
    this.maxFeatures = options.maxFeatures ?? 4096;
    this.minDf = options.minDf ?? 1;
    this.vocabulary = new Map();
    this.idfValues = new Float64Array(0);
    this.docCount = 0;
    this.fitted = false;
  }
  fit(documents) {
    const df = new Map();
    this.docCount = documents.length;
    for (const doc of documents) {
      const terms = typeof doc === 'string'
        ? this.analyzer.uniqueTerms(doc)
        : [...new Set(doc)];
      for (const term of terms) df.set(term, (df.get(term) ?? 0) + 1);
    }
    const kept = [...df.entries()]
      .filter(([, count]) => count >= this.minDf)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, this.maxFeatures)
      .sort((a, b) => a[0].localeCompare(b[0]));
    this.vocabulary = new Map(kept.map(([term], index) => [term, index]));
    this.idfValues = new Float64Array(kept.length);
    kept.forEach(([, count], index) => {
      this.idfValues[index] = Math.log(1 + (this.docCount - count + 0.5) / (count + 0.5)) + 1;
    });
    this.fitted = true;
    return this;
  }
  transform(input) {
    if (!this.fitted) throw new Error('vectorizer is not fitted');
    const terms = typeof input === 'string' ? this.analyzer.terms(input) : input;
    const vector = new Float64Array(this.vocabulary.size);
    const counts = new Map();
    for (const term of terms) counts.set(term, (counts.get(term) ?? 0) + 1);
    for (const [term, count] of counts) {
      const index = this.vocabulary.get(term);
      if (index === undefined) continue;
      vector[index] = (1 + Math.log(count)) * this.idfValues[index];
    }
    return normalizeVector(vector);
  }
  fitTransform(documents) {
    this.fit(documents);
    return documents.map((doc) => this.transform(doc));
  }
  topTerms(vector, limit = 10) {
    const inverse = [...this.vocabulary.entries()]
      .sort((a, b) => a[1] - b[1])
      .map(([term]) => term);
    return [...vector]
      .map((weight, index) => ({ term: inverse[index], weight }))
      .filter((item) => item.weight > 0)
      .sort((a, b) => b.weight - a.weight)
      .slice(0, limit);
  }
  toJSON() {
    return {
      vocabulary: [...this.vocabulary.entries()],
      idfValues: [...this.idfValues],
      docCount: this.docCount,
      maxFeatures: this.maxFeatures,
      minDf: this.minDf,
    };
  }
  static fromJSON(data, analyzer) {
    const vectorizer = new TfidfVectorizer(analyzer, {
      maxFeatures: data.maxFeatures,
      minDf: data.minDf,
    });
    vectorizer.vocabulary = new Map(data.vocabulary);
    vectorizer.idfValues = Float64Array.from(data.idfValues);
    vectorizer.docCount = data.docCount;
    vectorizer.fitted = true;
    return vectorizer;
  }
}
export class VectorIndex {
  constructor(options = {}) {
    this.dimensions = options.dimensions ?? 128;
    this.vectors = new Map();
    this.metadata = new Map();
  }
  add(id, vector, metadata = {}) {
    if (vector.length !== this.dimensions) {
      throw new Error(`vector dimension ${vector.length} != ${this.dimensions}`);
    }
    this.vectors.set(String(id), normalizeVector(Float64Array.from(vector)));
    this.metadata.set(String(id), metadata);
    return this;
  }
  addTerms(id, terms, metadata = {}) {
    return this.add(id, hashEmbedding(terms, this.dimensions, { ngrams: true }), metadata);
  }
  remove(id) {
    this.metadata.delete(String(id));
    return this.vectors.delete(String(id));
  }
  has(id) {
    return this.vectors.has(String(id));
  }
  get size() {
    return this.vectors.size;
  }
  search(queryVector, options = {}) {
    const limit = options.limit ?? 10;
    const minScore = options.minScore ?? -Infinity;
    const filter = options.filter ?? null;
    const results = [];
    for (const [id, vector] of this.vectors) {
      if (options.excludeId && id === String(options.excludeId)) continue;
      if (filter && !filter(id, this.metadata.get(id))) continue;
      const score = cosineSimilarity(queryVector, vector);
      if (score >= minScore) results.push({ id, score });
    }
    results.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
    return results.slice(0, limit);
  }
  searchTerms(terms, options = {}) {
    const query = hashEmbedding(terms, this.dimensions, { ngrams: true });
    return this.search(query, options);
  }
  similar(id, options = {}) {
    const vector = this.vectors.get(String(id));
    if (!vector) return [];
    return this.search(vector, { ...options, excludeId: id });
  }
  centroid(ids) {
    const out = new Float64Array(this.dimensions);
    let count = 0;
    for (const id of ids) {
      const vector = this.vectors.get(String(id));
      if (!vector) continue;
      for (let i = 0; i < this.dimensions; i++) out[i] += vector[i];
      count++;
    }
    if (count === 0) return out;
    for (let i = 0; i < this.dimensions; i++) out[i] /= count;
    return normalizeVector(out);
  }
  toJSON() {
    return {
      dimensions: this.dimensions,
      vectors: [...this.vectors.entries()].map(([id, vector]) => [id, [...vector]]),
      metadata: [...this.metadata.entries()],
    };
  }
  static fromJSON(data) {
    const index = new VectorIndex({ dimensions: data.dimensions });
    for (const [id, vector] of data.vectors ?? []) {
      index.vectors.set(id, Float64Array.from(vector));
    }
    index.metadata = new Map(data.metadata ?? []);
    return index;
  }
}
function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}
export class HnswLite {
  constructor(options = {}) {
    this.dimensions = options.dimensions ?? 128;
    this.maxConnections = options.maxConnections ?? 16;
    this.efConstruction = options.efConstruction ?? 64;
    this.levelMultiplier = 1 / Math.log(Math.max(2, this.maxConnections));
    this.nodes = new Map();
    this.entryPoint = null;
    this.maxLevel = -1;
    this.random = seededRandom(options.seed ?? 123456789);
  }
  get size() {
    return this.nodes.size;
  }
  randomLevel() {
    const uniform = Math.max(this.random(), 1e-12);
    return Math.floor(-Math.log(uniform) * this.levelMultiplier);
  }
  distance(a, b) {
    return 1 - cosineSimilarity(a, b);
  }
  add(id, vector) {
    const key = String(id);
    const normalized = normalizeVector(Float64Array.from(vector));
    if (normalized.length !== this.dimensions) {
      throw new Error(`vector dimension ${normalized.length} != ${this.dimensions}`);
    }
    if (this.nodes.has(key)) this.remove(key);
    const level = this.randomLevel();
    const node = { id: key, vector: normalized, level, neighbors: [] };
    for (let i = 0; i <= level; i++) node.neighbors.push(new Set());
    this.nodes.set(key, node);
    if (!this.entryPoint) {
      this.entryPoint = key;
      this.maxLevel = level;
      return this;
    }
    let current = this.entryPoint;
    for (let layer = this.maxLevel; layer > level; layer--) {
      current = this.greedyClosest(normalized, current, layer);
    }
    for (let layer = Math.min(level, this.maxLevel); layer >= 0; layer--) {
      const candidates = this.searchLayer(normalized, current, this.efConstruction, layer);
      const chosen = candidates
        .filter((candidate) => candidate.id !== key)
        .slice(0, this.maxConnections);
      for (const candidate of chosen) {
        node.neighbors[layer].add(candidate.id);
        const neighbor = this.nodes.get(candidate.id);
        if (!neighbor.neighbors[layer]) neighbor.neighbors[layer] = new Set();
        neighbor.neighbors[layer].add(key);
        if (neighbor.neighbors[layer].size > this.maxConnections) {
          this.pruneNeighbors(candidate.id, layer);
        }
      }
      if (candidates.length > 0) current = candidates[0].id;
    }
    if (level > this.maxLevel) {
      this.entryPoint = key;
      this.maxLevel = level;
    }
    return this;
  }
  pruneNeighbors(id, layer) {
    const node = this.nodes.get(id);
    const neighbors = [...node.neighbors[layer]]
      .map((neighborId) => ({
        id: neighborId,
        distance: this.distance(node.vector, this.nodes.get(neighborId).vector),
      }))
      .sort((a, b) => a.distance - b.distance)
      .slice(0, this.maxConnections);
    node.neighbors[layer] = new Set(neighbors.map((n) => n.id));
  }
  greedyClosest(query, entryId, layer) {
    let current = entryId;
    let currentDistance = this.distance(query, this.nodes.get(current).vector);
    let improved = true;
    while (improved) {
      improved = false;
      const node = this.nodes.get(current);
      const neighbors = node.neighbors[layer] ?? new Set();
      for (const neighborId of neighbors) {
        const neighbor = this.nodes.get(neighborId);
        if (!neighbor) continue;
        const distance = this.distance(query, neighbor.vector);
        if (distance < currentDistance) {
          current = neighborId;
          currentDistance = distance;
          improved = true;
        }
      }
    }
    return current;
  }
  searchLayer(query, entryId, ef, layer) {
    const visited = new Set([entryId]);
    const entryDistance = this.distance(query, this.nodes.get(entryId).vector);
    const candidates = [{ id: entryId, distance: entryDistance }];
    const results = [{ id: entryId, distance: entryDistance }];
    while (candidates.length > 0) {
      candidates.sort((a, b) => a.distance - b.distance);
      const current = candidates.shift();
      const worst = Math.max(...results.map((r) => r.distance));
      if (current.distance > worst && results.length >= ef) break;
      const node = this.nodes.get(current.id);
      const neighbors = node.neighbors[layer] ?? new Set();
      for (const neighborId of neighbors) {
        if (visited.has(neighborId)) continue;
        visited.add(neighborId);
        const neighbor = this.nodes.get(neighborId);
        if (!neighbor) continue;
        const distance = this.distance(query, neighbor.vector);
        const currentWorst = Math.max(...results.map((r) => r.distance));
        if (distance < currentWorst || results.length < ef) {
          candidates.push({ id: neighborId, distance });
          results.push({ id: neighborId, distance });
          results.sort((a, b) => a.distance - b.distance);
          if (results.length > ef) results.length = ef;
        }
      }
    }
    return results.sort((a, b) => a.distance - b.distance);
  }
  search(queryVector, options = {}) {
    const limit = options.limit ?? 10;
    const ef = Math.max(options.ef ?? 64, limit);
    if (!this.entryPoint) return [];
    const query = normalizeVector(Float64Array.from(queryVector));
    let current = this.entryPoint;
    for (let layer = this.maxLevel; layer > 0; layer--) {
      current = this.greedyClosest(query, current, layer);
    }
    const found = this.searchLayer(query, current, ef, 0);
    return found
      .filter((item) => !options.excludeId || item.id !== String(options.excludeId))
      .slice(0, limit)
      .map((item) => ({ id: item.id, score: 1 - item.distance }));
  }
  remove(id) {
    const key = String(id);
    const node = this.nodes.get(key);
    if (!node) return false;
    for (let layer = 0; layer < node.neighbors.length; layer++) {
      for (const neighborId of node.neighbors[layer]) {
        const neighbor = this.nodes.get(neighborId);
        if (neighbor?.neighbors[layer]) neighbor.neighbors[layer].delete(key);
      }
    }
    this.nodes.delete(key);
    if (this.entryPoint === key) {
      const remaining = [...this.nodes.values()]
        .sort((a, b) => b.level - a.level);
      this.entryPoint = remaining[0]?.id ?? null;
      this.maxLevel = remaining[0]?.level ?? -1;
    }
    return true;
  }
  stats() {
    let edges = 0;
    for (const node of this.nodes.values()) {
      for (const layer of node.neighbors) edges += layer.size;
    }
    return {
      nodes: this.nodes.size,
      maxLevel: this.maxLevel,
      entryPoint: this.entryPoint,
      edges,
      avgDegree: this.nodes.size ? edges / this.nodes.size : 0,
    };
  }
}
export function kMeans(vectors, k, options = {}) {
  const iterations = options.iterations ?? 20;
  const random = seededRandom(options.seed ?? 42);
  if (vectors.length === 0 || k <= 0) return { centroids: [], assignments: [] };
  const dimensions = vectors[0].length;
  const centroids = [];
  const used = new Set();
  while (centroids.length < Math.min(k, vectors.length)) {
    const index = Math.floor(random() * vectors.length);
    if (used.has(index)) continue;
    used.add(index);
    centroids.push(Float64Array.from(vectors[index]));
  }
  let assignments = new Array(vectors.length).fill(0);
  for (let iteration = 0; iteration < iterations; iteration++) {
    let changed = false;
    vectors.forEach((vector, index) => {
      let best = 0;
      let bestScore = -Infinity;
      centroids.forEach((centroid, cluster) => {
        const score = cosineSimilarity(vector, centroid);
        if (score > bestScore) {
          bestScore = score;
          best = cluster;
        }
      });
      if (assignments[index] !== best) changed = true;
      assignments[index] = best;
    });
    const sums = centroids.map(() => new Float64Array(dimensions));
    const counts = new Array(centroids.length).fill(0);
    vectors.forEach((vector, index) => {
      const cluster = assignments[index];
      counts[cluster]++;
      for (let i = 0; i < dimensions; i++) sums[cluster][i] += vector[i];
    });
    for (let cluster = 0; cluster < centroids.length; cluster++) {
      if (counts[cluster] > 0) centroids[cluster] = normalizeVector(sums[cluster]);
    }
    if (!changed && iteration > 0) break;
  }
  return { centroids, assignments };
}
