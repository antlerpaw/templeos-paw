import { BinaryHeap, VectorError, assertMetric, distance, distanceToScore, mulberry32, toFloat32 } from './metrics.mjs';
export class HNSWIndex {
  constructor(options = {}) {
    this.dim = options.dim ?? null;
    this.M = options.M ?? 16;
    this.Mmax0 = options.Mmax0 ?? this.M * 2;
    this.efConstruction = options.efConstruction ?? 200;
    this.efSearch = options.efSearch ?? 50;
    this.metric = assertMetric(options.metric ?? 'cosine');
    this.ml = options.ml ?? 1 / Math.log(this.M);
    this.seed = options.seed ?? 1234;
    this.rng = mulberry32(this.seed);
    this.nodes = new Map();
    this.entryPoint = null;
    this.maxLevel = -1;
    this.deletedCount = 0;
    this.insertions = 0;
    this.searches = 0;
    this.distanceComputations = 0;
    if (this.M < 2) throw new VectorError('M must be >= 2');
    if (this.efConstruction < this.M) throw new VectorError('efConstruction should be >= M');
  }
  get size() {
    return this.nodes.size - this.deletedCount;
  }
  get totalNodes() {
    return this.nodes.size;
  }
  has(id) {
    const node = this.nodes.get(id);
    return Boolean(node && !node.deleted);
  }
  get(id) {
    const node = this.nodes.get(id);
    return node && !node.deleted ? Float32Array.from(node.vector) : null;
  }
  randomLevel() {
    const uniform = Math.max(this.rng(), 1e-12);
    return Math.floor(-Math.log(uniform) * this.ml);
  }
  distToQuery(query, node) {
    this.distanceComputations++;
    return distance(query, node.vector, this.metric);
  }
  distBetween(a, b) {
    this.distanceComputations++;
    return distance(a.vector, b.vector, this.metric);
  }
  searchLayer(query, entryIds, ef, level) {
    const visited = new Set(entryIds);
    const candidates = new BinaryHeap((a, b) => a.distance - b.distance);
    const results = new BinaryHeap((a, b) => b.distance - a.distance);
    for (const id of entryIds) {
      const node = this.nodes.get(id);
      if (!node) continue;
      const d = this.distToQuery(query, node);
      candidates.push({ id, distance: d });
      results.push({ id, distance: d });
    }
    while (candidates.size) {
      const current = candidates.pop();
      const worst = results.peek();
      if (worst && current.distance > worst.distance && results.size >= ef) break;
      const node = this.nodes.get(current.id);
      if (!node || level >= node.neighbors.length) continue;
      for (const neighborId of node.neighbors[level]) {
        if (visited.has(neighborId)) continue;
        visited.add(neighborId);
        const neighbor = this.nodes.get(neighborId);
        if (!neighbor) continue;
        const d = this.distToQuery(query, neighbor);
        const worstNow = results.peek();
        if (results.size < ef || d < worstNow.distance) {
          candidates.push({ id: neighborId, distance: d });
          results.push({ id: neighborId, distance: d });
          if (results.size > ef) results.pop();
        }
      }
    }
    return results.toArray().sort((a, b) => a.distance - b.distance);
  }
  greedyDescend(query, entryId, fromLevel, toLevel) {
    let currentId = entryId;
    let currentDist = this.distToQuery(query, this.nodes.get(currentId));
    for (let level = fromLevel; level > toLevel; level--) {
      let improved = true;
      while (improved) {
        improved = false;
        const node = this.nodes.get(currentId);
        if (!node || level >= node.neighbors.length) break;
        for (const neighborId of node.neighbors[level]) {
          const neighbor = this.nodes.get(neighborId);
          if (!neighbor) continue;
          const d = this.distToQuery(query, neighbor);
          if (d < currentDist) {
            currentDist = d;
            currentId = neighborId;
            improved = true;
          }
        }
      }
    }
    return currentId;
  }
  selectNeighborsHeuristic(queryVector, candidates, M, level, extendCandidates = false) {
    const pool = new Map();
    for (const candidate of candidates) pool.set(candidate.id, candidate);
    if (extendCandidates) {
      for (const candidate of candidates) {
        const node = this.nodes.get(candidate.id);
        if (!node || level >= node.neighbors.length) continue;
        for (const neighborId of node.neighbors[level]) {
          if (pool.has(neighborId)) continue;
          const neighbor = this.nodes.get(neighborId);
          if (neighbor) pool.set(neighborId, { id: neighborId, distance: distance(queryVector, neighbor.vector, this.metric) });
        }
      }
    }
    const sorted = [...pool.values()].sort((a, b) => a.distance - b.distance);
    const selected = [];
    for (const candidate of sorted) {
      if (selected.length >= M) break;
      const candidateNode = this.nodes.get(candidate.id);
      let diverse = true;
      for (const chosen of selected) {
        const chosenNode = this.nodes.get(chosen.id);
        if (distance(candidateNode.vector, chosenNode.vector, this.metric) < candidate.distance) {
          diverse = false;
          break;
        }
      }
      if (diverse) selected.push(candidate);
    }
    if (selected.length < M) {
      for (const candidate of sorted) {
        if (selected.length >= M) break;
        if (!selected.some((s) => s.id === candidate.id)) selected.push(candidate);
      }
    }
    return selected;
  }
  connectBidirectional(node, neighborIds, level) {
    const maxLinks = level === 0 ? this.Mmax0 : this.M;
    node.neighbors[level] = [...new Set(neighborIds)].filter((id) => id !== node.id);
    for (const neighborId of node.neighbors[level]) {
      const neighbor = this.nodes.get(neighborId);
      if (!neighbor) continue;
      while (neighbor.neighbors.length <= level) neighbor.neighbors.push([]);
      if (!neighbor.neighbors[level].includes(node.id)) neighbor.neighbors[level].push(node.id);
      if (neighbor.neighbors[level].length > maxLinks) {
        const candidates = neighbor.neighbors[level].map((id) => ({
          id,
          distance: distance(neighbor.vector, this.nodes.get(id).vector, this.metric),
        }));
        neighbor.neighbors[level] = this.selectNeighborsHeuristic(neighbor.vector, candidates, maxLinks, level).map((c) => c.id);
      }
    }
  }
  add(id, vector) {
    const vec = toFloat32(vector, this.dim);
    if (this.dim === null) this.dim = vec.length;
    if (this.nodes.has(id) && !this.nodes.get(id).deleted) this.removePhysical(id);
    if (this.nodes.has(id)) this.nodes.delete(id);
    const level = this.randomLevel();
    const node = { id, vector: vec, level, neighbors: Array.from({ length: level + 1 }, () => []), deleted: false };
    this.nodes.set(id, node);
    this.insertions++;
    if (this.entryPoint === null) {
      this.entryPoint = id;
      this.maxLevel = level;
      return this;
    }
    let entryId = this.entryPoint;
    if (this.maxLevel > level) entryId = this.greedyDescend(vec, entryId, this.maxLevel, level);
    let entryPoints = [entryId];
    for (let currentLevel = Math.min(level, this.maxLevel); currentLevel >= 0; currentLevel--) {
      const candidates = this.searchLayer(vec, entryPoints, this.efConstruction, currentLevel)
        .filter((c) => c.id !== id);
      const maxLinks = currentLevel === 0 ? this.Mmax0 : this.M;
      const selected = this.selectNeighborsHeuristic(vec, candidates, Math.min(this.M, maxLinks), currentLevel);
      this.connectBidirectional(node, selected.map((c) => c.id), currentLevel);
      entryPoints = candidates.slice(0, Math.max(1, this.efConstruction)).map((c) => c.id);
      if (!entryPoints.length) entryPoints = [this.entryPoint];
    }
    if (level > this.maxLevel) {
      this.maxLevel = level;
      this.entryPoint = id;
    }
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
    const node = this.nodes.get(id);
    if (!node || node.deleted) return false;
    node.deleted = true;
    this.deletedCount++;
    return true;
  }
  removePhysical(id) {
    const node = this.nodes.get(id);
    if (!node) return false;
    const wasDeleted = node.deleted;
    for (let level = 0; level < node.neighbors.length; level++) {
      for (const neighborId of node.neighbors[level]) {
        const neighbor = this.nodes.get(neighborId);
        if (neighbor && neighbor.neighbors[level]) {
          neighbor.neighbors[level] = neighbor.neighbors[level].filter((n) => n !== id);
        }
      }
    }
    this.nodes.delete(id);
    if (wasDeleted) this.deletedCount--;
    if (this.entryPoint === id) this.recomputeEntryPoint();
    return true;
  }
  recomputeEntryPoint() {
    this.entryPoint = null;
    this.maxLevel = -1;
    for (const node of this.nodes.values()) {
      if (node.level > this.maxLevel) {
        this.maxLevel = node.level;
        this.entryPoint = node.id;
      }
    }
  }
  compact() {
    const live = [...this.nodes.values()].filter((n) => !n.deleted).map((n) => ({ id: n.id, vector: n.vector }));
    const removed = this.deletedCount;
    this.nodes.clear();
    this.entryPoint = null;
    this.maxLevel = -1;
    this.deletedCount = 0;
    this.rng = mulberry32(this.seed + live.length);
    for (const entry of live) this.add(entry.id, entry.vector);
    return { removed, remaining: live.length };
  }
  rebuild() {
    return this.compact();
  }
  search(query, k = 10, options = {}) {
    const vec = toFloat32(query, this.dim);
    if (k <= 0 || this.size === 0 || this.entryPoint === null) return [];
    this.searches++;
    const efSearch = Math.max(options.efSearch ?? this.efSearch, k);
    const filter = options.filter ?? null;
    const overfetch = filter ? Math.max(efSearch, k * (options.overfetchFactor ?? 8)) : efSearch;
    let entryId = this.entryPoint;
    if (this.maxLevel > 0) entryId = this.greedyDescend(vec, entryId, this.maxLevel, 0);
    const candidates = this.searchLayer(vec, [entryId], overfetch, 0);
    const results = [];
    for (const candidate of candidates) {
      const node = this.nodes.get(candidate.id);
      if (!node || node.deleted) continue;
      if (filter && !filter(candidate.id)) continue;
      results.push({
        id: candidate.id,
        distance: candidate.distance,
        score: distanceToScore(candidate.distance, this.metric),
      });
      if (results.length >= k && !options.returnAllCandidates) break;
    }
    return results.slice(0, k);
  }
  searchWithEfSweep(query, k, efValues) {
    return efValues.map((efSearch) => ({ efSearch, results: this.search(query, k, { efSearch }) }));
  }
  setEfSearch(efSearch) {
    if (!Number.isInteger(efSearch) || efSearch < 1) throw new VectorError('efSearch must be positive integer');
    this.efSearch = efSearch;
    return this;
  }
  levelDistribution() {
    const distribution = {};
    for (const node of this.nodes.values()) distribution[node.level] = (distribution[node.level] || 0) + 1;
    return distribution;
  }
  degreeStats() {
    const degrees = [];
    for (const node of this.nodes.values()) {
      if (!node.deleted) degrees.push(node.neighbors[0]?.length || 0);
    }
    if (!degrees.length) return { min: 0, max: 0, avg: 0 };
    return {
      min: Math.min(...degrees),
      max: Math.max(...degrees),
      avg: degrees.reduce((s, v) => s + v, 0) / degrees.length,
    };
  }
  graphStats() {
    let edges = 0;
    let asymmetric = 0;
    for (const node of this.nodes.values()) {
      for (let level = 0; level < node.neighbors.length; level++) {
        edges += node.neighbors[level].length;
        for (const neighborId of node.neighbors[level]) {
          const neighbor = this.nodes.get(neighborId);
          if (!neighbor || !neighbor.neighbors[level]?.includes(node.id)) asymmetric++;
        }
      }
    }
    return { nodes: this.totalNodes, live: this.size, deleted: this.deletedCount, edges, asymmetric, maxLevel: this.maxLevel };
  }
  stats() {
    return {
      type: 'hnsw',
      dim: this.dim,
      M: this.M,
      Mmax0: this.Mmax0,
      efConstruction: this.efConstruction,
      efSearch: this.efSearch,
      metric: this.metric,
      size: this.size,
      totalNodes: this.totalNodes,
      deleted: this.deletedCount,
      maxLevel: this.maxLevel,
      entryPoint: this.entryPoint,
      levelDistribution: this.levelDistribution(),
      degree: this.degreeStats(),
      insertions: this.insertions,
      searches: this.searches,
      distanceComputations: this.distanceComputations,
    };
  }
  estimateMemoryBytes() {
    let bytes = 0;
    for (const node of this.nodes.values()) {
      bytes += node.vector.byteLength + 64;
      for (const level of node.neighbors) bytes += level.length * 16 + 24;
    }
    return bytes;
  }
  toJSON() {
    return {
      dim: this.dim,
      M: this.M,
      Mmax0: this.Mmax0,
      efConstruction: this.efConstruction,
      efSearch: this.efSearch,
      metric: this.metric,
      seed: this.seed,
      entryPoint: this.entryPoint,
      maxLevel: this.maxLevel,
      nodes: [...this.nodes.values()].map((node) => ({
        id: node.id,
        vector: Array.from(node.vector),
        level: node.level,
        neighbors: node.neighbors.map((level) => [...level]),
        deleted: node.deleted,
      })),
    };
  }
  static fromJSON(data) {
    const index = new HNSWIndex(data);
    index.dim = data.dim;
    index.entryPoint = data.entryPoint;
    index.maxLevel = data.maxLevel;
    for (const nodeData of data.nodes) {
      index.nodes.set(nodeData.id, {
        id: nodeData.id,
        vector: Float32Array.from(nodeData.vector),
        level: nodeData.level,
        neighbors: nodeData.neighbors.map((level) => [...level]),
        deleted: Boolean(nodeData.deleted),
      });
      if (nodeData.deleted) index.deletedCount++;
    }
    return index;
  }
  clone() {
    return HNSWIndex.fromJSON(JSON.parse(JSON.stringify(this.toJSON())));
  }
  clear() {
    this.nodes.clear();
    this.entryPoint = null;
    this.maxLevel = -1;
    this.deletedCount = 0;
    this.rng = mulberry32(this.seed);
    return this;
  }
}
export function buildHNSW(entries, options = {}) {
  const index = new HNSWIndex(options);
  index.addMany(entries);
  return index;
}
export function tuneEfSearch(index, queries, groundTruth, k, efValues) {
  return efValues.map((efSearch) => {
    let recallSum = 0;
    const started = performance.now();
    queries.forEach((query, i) => {
      const got = new Set(index.search(query, k, { efSearch }).map((r) => r.id));
      const truth = groundTruth[i].slice(0, k).map((r) => r.id ?? r);
      recallSum += truth.filter((id) => got.has(id)).length / Math.max(1, truth.length);
    });
    return { efSearch, recall: recallSum / Math.max(1, queries.length), avgMs: (performance.now() - started) / Math.max(1, queries.length) };
  });
}
