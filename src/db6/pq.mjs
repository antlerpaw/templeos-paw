import { kMeans } from './kmeans.mjs';
import { BoundedTopK, VectorError, applyMatrixRows, distance, l2Distance, mulberry32, randomOrthogonalMatrix, toFloat32 } from './metrics.mjs';
export class ProductQuantizer {
  constructor(options = {}) {
    this.dim = options.dim ?? null;
    this.numSubquantizers = options.numSubquantizers ?? options.M ?? 8;
    this.numCentroids = options.numCentroids ?? options.Ks ?? 256;
    this.seed = options.seed ?? 17;
    this.codebooks = [];
    this.trained = false;
    if (this.numCentroids > 256) throw new VectorError('PQ codes are bytes: numCentroids must be <= 256');
    if (this.numSubquantizers < 1) throw new VectorError('numSubquantizers must be >= 1');
  }
  get subDim() {
    if (!this.dim) return 0;
    return Math.ceil(this.dim / this.numSubquantizers);
  }
  get bytesPerVector() { return this.numSubquantizers; }
  get originalBytesPerVector() { return (this.dim || 0) * 4; }
  compressionRatio() {
    return this.bytesPerVector ? this.originalBytesPerVector / this.bytesPerVector : 0;
  }
  subVector(vector, m) {
    const start = m * this.subDim;
    const end = Math.min(start + this.subDim, this.dim);
    const out = new Float32Array(this.subDim);
    for (let i = start; i < end; i++) out[i - start] = vector[i];
    return out;
  }
  train(vectors) {
    if (!vectors.length) throw new VectorError('cannot train PQ on empty set');
    this.dim = vectors[0].length;
    const prepared = vectors.map((v) => toFloat32(v, this.dim));
    this.codebooks = [];
    for (let m = 0; m < this.numSubquantizers; m++) {
      const subVectors = prepared.map((v) => this.subVector(v, m));
      const ks = Math.min(this.numCentroids, subVectors.length);
      const result = kMeans(subVectors, ks, { seed: this.seed + m * 131, iterations: 60 });
      const codebook = result.centroids;
      while (codebook.length < this.numCentroids) codebook.push(Float32Array.from(codebook[codebook.length % ks]));
      this.codebooks.push(codebook);
    }
    this.trained = true;
    this.trainingError = this.meanReconstructionError(prepared.slice(0, Math.min(500, prepared.length)));
    return this;
  }
  assertTrained() {
    if (!this.trained) throw new VectorError('PQ not trained', 'NOT_TRAINED');
  }
  encode(vector) {
    this.assertTrained();
    const vec = toFloat32(vector, this.dim);
    const codes = new Uint8Array(this.numSubquantizers);
    for (let m = 0; m < this.numSubquantizers; m++) {
      const sub = this.subVector(vec, m);
      let best = 0;
      let bestDist = Infinity;
      for (let c = 0; c < this.numCentroids; c++) {
        const d = l2Distance(sub, this.codebooks[m][c]);
        if (d < bestDist) {
          bestDist = d;
          best = c;
        }
      }
      codes[m] = best;
    }
    return codes;
  }
  decode(codes) {
    this.assertTrained();
    const out = new Float32Array(this.dim);
    for (let m = 0; m < this.numSubquantizers; m++) {
      const centroid = this.codebooks[m][codes[m]];
      const start = m * this.subDim;
      for (let i = 0; i < this.subDim && start + i < this.dim; i++) out[start + i] = centroid[i];
    }
    return out;
  }
  reconstructionError(vector) {
    const codes = this.encode(vector);
    return l2Distance(toFloat32(vector, this.dim), this.decode(codes));
  }
  meanReconstructionError(vectors) {
    if (!vectors.length) return 0;
    return vectors.reduce((s, v) => s + this.reconstructionError(v), 0) / vectors.length;
  }
  adcTable(query) {
    this.assertTrained();
    const vec = toFloat32(query, this.dim);
    const table = new Float32Array(this.numSubquantizers * this.numCentroids);
    for (let m = 0; m < this.numSubquantizers; m++) {
      const sub = this.subVector(vec, m);
      for (let c = 0; c < this.numCentroids; c++) {
        const centroid = this.codebooks[m][c];
        let sum = 0;
        for (let i = 0; i < this.subDim; i++) sum += (sub[i] - centroid[i]) ** 2;
        table[m * this.numCentroids + c] = sum;
      }
    }
    return table;
  }
  adcDistanceSquared(table, codes) {
    let sum = 0;
    for (let m = 0; m < this.numSubquantizers; m++) sum += table[m * this.numCentroids + codes[m]];
    return sum;
  }
  adcDistance(table, codes) {
    return Math.sqrt(this.adcDistanceSquared(table, codes));
  }
  sdcDistance(codesA, codesB) {
    return l2Distance(this.decode(codesA), this.decode(codesB));
  }
  searchADC(query, codedEntries, k = 10) {
    const table = this.adcTable(query);
    const top = new BoundedTopK(k, (r) => r.score);
    for (const entry of codedEntries) {
      const id = Array.isArray(entry) ? entry[0] : entry.id;
      const codes = Array.isArray(entry) ? entry[1] : entry.codes;
      const dist = this.adcDistance(table, codes);
      top.offer({ id, distance: dist, score: -dist });
    }
    return top.results();
  }
  encodeMany(entries) {
    return entries.map((entry) => {
      const id = Array.isArray(entry) ? entry[0] : entry.id;
      const vector = Array.isArray(entry) ? entry[1] : entry.vector;
      return { id, codes: this.encode(vector) };
    });
  }
  stats() {
    return {
      type: 'pq',
      dim: this.dim,
      numSubquantizers: this.numSubquantizers,
      numCentroids: this.numCentroids,
      subDim: this.subDim,
      bytesPerVector: this.bytesPerVector,
      originalBytesPerVector: this.originalBytesPerVector,
      compressionRatio: this.compressionRatio(),
      trained: this.trained,
      trainingError: this.trainingError ?? null,
    };
  }
  toJSON() {
    return {
      dim: this.dim,
      numSubquantizers: this.numSubquantizers,
      numCentroids: this.numCentroids,
      seed: this.seed,
      trained: this.trained,
      codebooks: this.codebooks.map((book) => book.map((c) => Array.from(c))),
    };
  }
  static fromJSON(data) {
    const pq = new ProductQuantizer(data);
    pq.dim = data.dim;
    pq.codebooks = (data.codebooks || []).map((book) => book.map((c) => Float32Array.from(c)));
    pq.trained = Boolean(data.trained && pq.codebooks.length);
    return pq;
  }
}
export class PQIndex {
  constructor(options = {}) {
    this.quantizer = options.quantizer || new ProductQuantizer(options);
    this.codes = new Map();
    this.deleted = new Set();
    this.searches = 0;
  }
  get size() { return this.codes.size; }
  train(vectors) {
    this.quantizer.train(vectors);
    return this;
  }
  add(id, vector) {
    if (!this.quantizer.trained) throw new VectorError('train PQIndex before adding', 'NOT_TRAINED');
    this.codes.set(id, this.quantizer.encode(vector));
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
    const existed = this.codes.delete(id);
    if (existed) this.deleted.add(id);
    return existed;
  }
  getCodes(id) {
    const codes = this.codes.get(id);
    return codes ? Uint8Array.from(codes) : null;
  }
  reconstruct(id) {
    const codes = this.codes.get(id);
    return codes ? this.quantizer.decode(codes) : null;
  }
  search(query, k = 10, options = {}) {
    this.searches++;
    const filter = options.filter ?? null;
    const entries = [...this.codes].filter(([id]) => !filter || filter(id)).map(([id, codes]) => ({ id, codes }));
    return this.quantizer.searchADC(query, entries, k);
  }
  searchWithRerank(query, k, exactVectors, candidateFactor = 10) {
    const candidates = this.search(query, Math.min(this.size, k * candidateFactor));
    const reranked = candidates.map((candidate) => {
      const exact = exactVectors instanceof Map ? exactVectors.get(candidate.id) : exactVectors[candidate.id];
      const dist = exact ? l2Distance(query, exact) : candidate.distance;
      return { id: candidate.id, distance: dist, score: -dist, approxDistance: candidate.distance };
    });
    return reranked.sort((a, b) => a.distance - b.distance).slice(0, k);
  }
  memoryBytes() {
    return this.size * this.quantizer.bytesPerVector;
  }
  stats() {
    return { ...this.quantizer.stats(), type: 'pq-index', size: this.size, deleted: this.deleted.size, searches: this.searches, memoryBytes: this.memoryBytes() };
  }
}
export class ScalarQuantizer {
  constructor(options = {}) {
    this.dim = options.dim ?? null;
    this.mode = options.mode ?? 'per-dim';
    this.min = null;
    this.max = null;
    this.trained = false;
    this.clipPercentile = options.clipPercentile ?? 0;
  }
  train(vectors) {
    if (!vectors.length) throw new VectorError('cannot train scalar quantizer on empty set');
    this.dim = vectors[0].length;
    const prepared = vectors.map((v) => toFloat32(v, this.dim));
    this.min = new Float32Array(this.dim).fill(Infinity);
    this.max = new Float32Array(this.dim).fill(-Infinity);
    for (const vector of prepared) {
      for (let i = 0; i < this.dim; i++) {
        if (vector[i] < this.min[i]) this.min[i] = vector[i];
        if (vector[i] > this.max[i]) this.max[i] = vector[i];
      }
    }
    if (this.mode === 'global') {
      const globalMin = Math.min(...this.min);
      const globalMax = Math.max(...this.max);
      this.min.fill(globalMin);
      this.max.fill(globalMax);
    }
    for (let i = 0; i < this.dim; i++) {
      if (this.max[i] === this.min[i]) this.max[i] = this.min[i] + 1;
    }
    this.trained = true;
    this.trainingError = this.meanError(prepared.slice(0, Math.min(500, prepared.length)));
    return this;
  }
  assertTrained() {
    if (!this.trained) throw new VectorError('scalar quantizer not trained', 'NOT_TRAINED');
  }
  encode(vector) {
    this.assertTrained();
    const vec = toFloat32(vector, this.dim);
    const codes = new Uint8Array(this.dim);
    for (let i = 0; i < this.dim; i++) {
      const scaled = ((vec[i] - this.min[i]) / (this.max[i] - this.min[i])) * 255;
      codes[i] = Math.max(0, Math.min(255, Math.round(scaled)));
    }
    return codes;
  }
  encodeInt8(vector) {
    const codes = this.encode(vector);
    return Int8Array.from(codes, (c) => c - 128);
  }
  decode(codes) {
    this.assertTrained();
    const out = new Float32Array(this.dim);
    for (let i = 0; i < this.dim; i++) out[i] = this.min[i] + (codes[i] / 255) * (this.max[i] - this.min[i]);
    return out;
  }
  decodeInt8(codes) {
    return this.decode(Uint8Array.from(codes, (c) => c + 128));
  }
  error(vector) {
    return l2Distance(toFloat32(vector, this.dim), this.decode(this.encode(vector)));
  }
  meanError(vectors) {
    return vectors.length ? vectors.reduce((s, v) => s + this.error(v), 0) / vectors.length : 0;
  }
  approxDistance(query, codes) {
    return l2Distance(toFloat32(query, this.dim), this.decode(codes));
  }
  search(query, codedEntries, k = 10) {
    const top = new BoundedTopK(k, (r) => r.score);
    for (const entry of codedEntries) {
      const id = Array.isArray(entry) ? entry[0] : entry.id;
      const codes = Array.isArray(entry) ? entry[1] : entry.codes;
      const dist = this.approxDistance(query, codes);
      top.offer({ id, distance: dist, score: -dist });
    }
    return top.results();
  }
  compressionRatio() {
    return 4;
  }
  stats() {
    return { type: 'scalar-int8', dim: this.dim, mode: this.mode, trained: this.trained, bytesPerVector: this.dim, compressionRatio: 4, trainingError: this.trainingError ?? null };
  }
  toJSON() {
    return { dim: this.dim, mode: this.mode, trained: this.trained, min: this.min ? Array.from(this.min) : null, max: this.max ? Array.from(this.max) : null };
  }
  static fromJSON(data) {
    const quantizer = new ScalarQuantizer(data);
    quantizer.dim = data.dim;
    quantizer.min = data.min ? Float32Array.from(data.min) : null;
    quantizer.max = data.max ? Float32Array.from(data.max) : null;
    quantizer.trained = Boolean(data.trained);
    return quantizer;
  }
}
export class BinaryQuantizer {
  constructor(options = {}) {
    this.dim = options.dim ?? null;
    this.threshold = options.threshold ?? 0;
  }
  encode(vector) {
    const vec = toFloat32(vector, this.dim);
    if (this.dim === null) this.dim = vec.length;
    const bytes = new Uint8Array(Math.ceil(this.dim / 8));
    for (let i = 0; i < this.dim; i++) {
      if (vec[i] > this.threshold) bytes[i >> 3] |= 1 << (i & 7);
    }
    return bytes;
  }
  decode(bytes) {
    const out = new Float32Array(this.dim);
    for (let i = 0; i < this.dim; i++) out[i] = (bytes[i >> 3] >> (i & 7)) & 1 ? 1 : -1;
    return out;
  }
  static hamming(a, b) {
    let total = 0;
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
      let x = a[i] ^ b[i];
      while (x) {
        total += x & 1;
        x >>= 1;
      }
    }
    return total;
  }
  search(query, codedEntries, k = 10) {
    const queryCodes = this.encode(query);
    const top = new BoundedTopK(k, (r) => r.score);
    for (const entry of codedEntries) {
      const id = Array.isArray(entry) ? entry[0] : entry.id;
      const codes = Array.isArray(entry) ? entry[1] : entry.codes;
      const dist = BinaryQuantizer.hamming(queryCodes, codes);
      top.offer({ id, distance: dist, score: -dist });
    }
    return top.results();
  }
  compressionRatio() {
    return 32;
  }
}
export class RotatedPQ {
  constructor(options = {}) {
    this.dim = options.dim ?? null;
    this.seed = options.seed ?? 23;
    this.pq = new ProductQuantizer(options);
    this.rotation = null;
  }
  train(vectors) {
    this.dim = vectors[0].length;
    const rng = mulberry32(this.seed);
    this.rotation = randomOrthogonalMatrix(this.dim, rng);
    const rotated = vectors.map((v) => applyMatrixRows(this.rotation, toFloat32(v, this.dim)));
    this.pq.train(rotated);
    return this;
  }
  encode(vector) {
    return this.pq.encode(applyMatrixRows(this.rotation, toFloat32(vector, this.dim)));
  }
  decode(codes) {
    const rotated = this.pq.decode(codes);
    const out = new Float32Array(this.dim);
    for (let i = 0; i < this.dim; i++) {
      let sum = 0;
      for (let r = 0; r < this.dim; r++) sum += this.rotation[r][i] * rotated[r];
      out[i] = sum;
    }
    return out;
  }
  error(vector) {
    return l2Distance(toFloat32(vector, this.dim), this.decode(this.encode(vector)));
  }
  searchADC(query, codedEntries, k = 10) {
    const rotatedQuery = applyMatrixRows(this.rotation, toFloat32(query, this.dim));
    return this.pq.searchADC(rotatedQuery, codedEntries, k);
  }
  stats() {
    return { ...this.pq.stats(), type: 'rotated-pq' };
  }
}
export function quantizationReport(quantizer, vectors) {
  const errors = vectors.map((v) => quantizer.reconstructionError ? quantizer.reconstructionError(v) : quantizer.error(v));
  const avg = errors.reduce((s, v) => s + v, 0) / Math.max(1, errors.length);
  return {
    vectors: vectors.length,
    meanError: avg,
    maxError: errors.length ? Math.max(...errors) : 0,
    bytesPerVector: quantizer.bytesPerVector ?? quantizer.dim,
    compressionRatio: quantizer.compressionRatio(),
  };
}
export function approxDistanceCheck(query, vector, codes, pq) {
  const exact = distance(query, vector, 'l2');
  const approx = pq.adcDistance(pq.adcTable(query), codes);
  return { exact, approx, absoluteError: Math.abs(exact - approx), relativeError: exact ? Math.abs(exact - approx) / exact : 0 };
}
