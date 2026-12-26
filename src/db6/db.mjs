import { BM25Index, hybridRank } from './bm25.mjs';
import { BruteForceIndex, benchmarkIndex } from './brute.mjs';
import { CrossEncoderLite, HashEmbedder } from './embeddings.mjs';
import { HNSWIndex } from './hnsw.mjs';
import { IVFIndex, suggestNlist } from './ivf.mjs';
import { VectorError, assertMetric, normalize, toFloat32 } from './metrics.mjs';
import { PQIndex, ProductQuantizer, ScalarQuantizer } from './pq.mjs';
import { aggregate, compileFilter, facetCounts, facets, matchFilter, parseQueryDSL } from './query.mjs';
import { ShardManager, TransactionManager, mergeSearchResults } from './shard.mjs';
import { WriteAheadLog, compactRecords, decodeSnapshot, encodeSnapshot } from './wal.mjs';
export class VectorDatabase {
  constructor(options = {}) {
    this.name = options.name ?? 'db6';
    this.dim = options.dim ?? 128;
    this.metric = assertMetric(options.metric ?? 'cosine');
    this.indexType = options.indexType ?? 'hnsw';
    this.normalizeVectors = options.normalize ?? (this.metric === 'cosine');
    this.embedder = options.embedder || new HashEmbedder({ dim: this.dim, charNgrams: true });
    if (this.embedder.dim && this.embedder.dim !== this.dim) {
      throw new VectorError(`embedder dim ${this.embedder.dim} != db dim ${this.dim}`, 'DIM_MISMATCH');
    }
    this.records = new Map();
    this.sequence = 0;
    this.hnsw = new HNSWIndex({
      dim: this.dim,
      metric: this.metric,
      M: options.M ?? 16,
      efConstruction: options.efConstruction ?? 200,
      efSearch: options.efSearch ?? 64,
      seed: options.seed ?? 42,
    });
    this.ivf = new IVFIndex({
      dim: this.dim,
      metric: this.metric,
      nlist: options.nlist ?? 16,
      nprobe: options.nprobe ?? 4,
      seed: options.seed ?? 42,
    });
    this.brute = new BruteForceIndex({ dim: this.dim, metric: this.metric });
    this.bm25 = new BM25Index(options.bm25 || {});
    this.pqOptions = {
      numSubquantizers: options.pqSubquantizers ?? Math.max(1, Math.min(16, Math.floor(this.dim / 4) || 1)),
      numCentroids: options.pqCentroids ?? 64,
      seed: options.seed ?? 42,
    };
    this.pqIndex = null;
    this.scalarQuantizer = null;
    this.scalarCodes = new Map();
    this.wal = options.wal === true ? new WriteAheadLog() : (options.wal || null);
    this.reranker = options.reranker || new CrossEncoderLite({ dim: this.dim });
    this.transactions = new TransactionManager(this);
    this.metadataFields = options.metadataFields ?? [];
    this.createdAt = Date.now();
    this.statsCounters = { upserts: 0, deletes: 0, searches: 0, hybridSearches: 0, compactions: 0 };
  }
  get size() {
    let count = 0;
    for (const record of this.records.values()) if (!record.deleted) count++;
    return count;
  }
  get tombstoneCount() {
    let count = 0;
    for (const record of this.records.values()) if (record.deleted) count++;
    return count;
  }
  prepareVector(vector) {
    const vec = toFloat32(vector, this.dim);
    return this.normalizeVectors ? normalize(vec) : vec;
  }
  resolveVector(input, options = {}) {
    if (input && typeof input === 'object' && !Array.isArray(input) && !ArrayBuffer.isView(input)) {
      return {
        vector: input.vector ? this.prepareVector(input.vector) : this.embedder.embed(input.text || options.text || ''),
        metadata: input.metadata || options.metadata || {},
        text: input.text ?? options.text ?? '',
      };
    }
    if (typeof input === 'string') {
      return { vector: this.embedder.embed(input), metadata: options.metadata || {}, text: options.text ?? input };
    }
    return { vector: this.prepareVector(input), metadata: options.metadata || {}, text: options.text ?? '' };
  }
  upsert(id, input, options = {}) {
    if (id === undefined || id === null || id === '') throw new VectorError('id is required', 'BAD_ID');
    const key = String(id);
    const resolved = this.resolveVector(input, options);
    const existing = this.records.get(key);
    if (options.expectedVersion !== undefined) {
      const currentVersion = existing ? existing.version : 0;
      if (currentVersion !== options.expectedVersion) {
        throw new VectorError(`version conflict on ${key}: ${currentVersion} != ${options.expectedVersion}`, 'VERSION_CONFLICT');
      }
    }
    const now = Date.now();
    const record = {
      id: key,
      vector: resolved.vector,
      metadata: { ...resolved.metadata },
      text: resolved.text || '',
      version: existing ? existing.version + 1 : 1,
      seq: ++this.sequence,
      deleted: false,
      createdAt: existing ? existing.createdAt : now,
      updatedAt: now,
    };
    this.records.set(key, record);
    this.hnsw.add(key, record.vector);
    this.ivf.add(key, record.vector);
    this.brute.add(key, record.vector);
    if (record.text) this.bm25.add(key, record.text);
    else this.bm25.remove(key);
    if (this.pqIndex?.quantizer.trained) this.pqIndex.add(key, record.vector);
    if (this.scalarQuantizer?.trained) this.scalarCodes.set(key, this.scalarQuantizer.encode(record.vector));
    if (this.wal && !options.skipWal) this.wal.appendUpsert(key, record.vector, record.metadata, record.text);
    this.statsCounters.upserts++;
    return this.publicRecord(record);
  }
  upsertMany(items) {
    const results = [];
    for (const item of items) {
      if (Array.isArray(item)) results.push(this.upsert(item[0], item[1], item[2] || {}));
      else results.push(this.upsert(item.id, item, item));
    }
    return results;
  }
  insertText(id, text, metadata = {}) {
    return this.upsert(id, text, { metadata, text });
  }
  insertTexts(documents) {
    return documents.map((doc) => this.insertText(doc.id, doc.text ?? doc.content ?? '', doc.metadata || {}));
  }
  get(id, options = {}) {
    const record = this.records.get(String(id));
    if (!record || (record.deleted && !options.includeDeleted)) return null;
    return this.publicRecord(record, options.includeVector);
  }
  has(id) {
    const record = this.records.get(String(id));
    return Boolean(record && !record.deleted);
  }
  publicRecord(record, includeVector = false) {
    const out = {
      id: record.id,
      metadata: { ...record.metadata },
      text: record.text,
      version: record.version,
      seq: record.seq,
      deleted: record.deleted,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    };
    if (includeVector) out.vector = Float32Array.from(record.vector);
    return out;
  }
  delete(id, options = {}) {
    const key = String(id);
    const record = this.records.get(key);
    if (!record || record.deleted) return false;
    record.deleted = true;
    record.version++;
    record.seq = ++this.sequence;
    record.updatedAt = Date.now();
    this.hnsw.delete(key);
    this.ivf.delete(key);
    this.brute.delete(key);
    this.bm25.remove(key);
    if (this.pqIndex) this.pqIndex.delete(key);
    this.scalarCodes.delete(key);
    if (this.wal && !options.skipWal) this.wal.appendDelete(key);
    this.statsCounters.deletes++;
    if (options.autoCompact && this.tombstoneCount > Math.max(10, this.size)) this.compact();
    return true;
  }
  deleteMany(ids) {
    return ids.map((id) => ({ id: String(id), deleted: this.delete(id) }));
  }
  liveRecords() {
    return [...this.records.values()].filter((record) => !record.deleted);
  }
  allRecords() {
    return [...this.records.values()];
  }
  ids() {
    return this.liveRecords().map((record) => record.id);
  }
  enrich(results, options = {}) {
    return results.map((result) => {
      const record = this.records.get(String(result.id));
      const enriched = { ...result };
      if (options.includeMetadata !== false && record) enriched.metadata = { ...record.metadata };
      if (options.includeText && record) enriched.text = record.text;
      if (options.includeVector && record) enriched.vector = Float32Array.from(record.vector);
      return enriched;
    });
  }
  filteredIds(filter) {
    if (!filter) return null;
    const predicate = compileFilter(filter);
    const ids = new Set();
    for (const record of this.liveRecords()) {
      if (predicate(record.metadata)) ids.add(record.id);
    }
    return ids;
  }
  search(query, k = 10, options = {}) {
    const vector = typeof query === 'string' ? this.embedder.embed(query) : this.prepareVector(query);
    return this.searchVector(vector, k, options);
  }
  searchVector(queryVector, k = 10, options = {}) {
    this.statsCounters.searches++;
    const vector = this.prepareVector(queryVector);
    const filter = options.filter ?? null;
    const filterMode = options.filterMode ?? (filter ? 'pre' : 'none');
    const indexType = options.indexType ?? this.indexType;
    let results;
    if (filter && filterMode === 'pre') {
      const allowed = this.filteredIds(filter);
      results = this.brute.search(vector, k, { filter: (id) => allowed.has(id) });
    } else if (indexType === 'brute') {
      results = this.brute.search(vector, k);
    } else if (indexType === 'ivf') {
      if (!this.ivf.trained && this.size) this.trainIvf();
      results = this.ivf.search(vector, filter ? Math.max(k * (options.overfetchFactor ?? 5), k) : k, {
        nprobe: options.nprobe,
      });
    } else if (indexType === 'pq') {
      if (!this.pqIndex?.quantizer.trained) this.trainPQ();
      results = this.pqIndex.search(vector, filter ? Math.max(k * (options.overfetchFactor ?? 5), k) : k);
      if (options.rerankExact) {
        const exact = new Map(this.liveRecords().map((record) => [record.id, record.vector]));
        results = this.pqIndex.searchWithRerank(vector, filter ? k * 5 : k, exact, options.candidateFactor ?? 10);
      }
    } else if (indexType === 'scalar') {
      if (!this.scalarQuantizer?.trained) this.trainScalarQuantizer();
      const entries = [...this.scalarCodes].map(([id, codes]) => ({ id, codes }));
      results = this.scalarQuantizer.search(vector, entries, filter ? k * 5 : k);
    } else {
      results = this.hnsw.search(vector, filter ? Math.max(k * (options.overfetchFactor ?? 5), k) : k, {
        efSearch: options.efSearch,
      });
    }
    if (filter && filterMode !== 'pre') {
      results = results.filter((result) => {
        const record = this.records.get(String(result.id));
        return record && !record.deleted && matchFilter(record.metadata, filter);
      });
    }
    if (options.exclude) {
      const excluded = new Set([...options.exclude].map(String));
      results = results.filter((result) => !excluded.has(String(result.id)));
    }
    if (options.minScore !== undefined) results = results.filter((result) => result.score >= options.minScore);
    return this.enrich(results.slice(0, k), options);
  }
  searchText(text, k = 10, options = {}) {
    const vector = this.embedder.embed(text);
    return this.searchVector(vector, k, options);
  }
  bruteSearch(query, k = 10, options = {}) {
    const vector = typeof query === 'string' ? this.embedder.embed(query) : this.prepareVector(query);
    const allowed = options.filter ? this.filteredIds(options.filter) : null;
    const results = this.brute.search(vector, k, { filter: allowed ? (id) => allowed.has(id) : null });
    return this.enrich(results, options);
  }
  hybridSearch(input, k = 10, options = {}) {
    this.statsCounters.hybridSearches++;
    const text = typeof input === 'string' ? input : (input.text ?? '');
    const queryVector = typeof input === 'object' && input.vector
      ? this.prepareVector(input.vector)
      : (options.vector ? this.prepareVector(options.vector) : this.embedder.embed(text));
    const candidateK = options.candidateK ?? Math.max(k * 5, 50);
    const vectorResults = this.searchVector(queryVector, candidateK, { ...options, includeMetadata: false });
    const allowed = options.filter ? this.filteredIds(options.filter) : null;
    const textResults = text
      ? this.bm25.search(text, candidateK, { filter: allowed ? (id) => allowed.has(id) : null })
      : [];
    let fused = hybridRank(vectorResults, textResults, {
      k: candidateK,
      alpha: options.alpha ?? 0.5,
      rrfK: options.rrfK ?? 60,
      method: options.fusion ?? 'rrf',
    });
    const vectorScores = new Map(vectorResults.map((result) => [result.id, result.score]));
    const textScores = new Map(textResults.map((result) => [result.id, result.score]));
    fused = fused.map((result) => ({
      ...result,
      vectorScore: vectorScores.get(result.id) ?? null,
      textScore: textScores.get(result.id) ?? null,
    }));
    if (options.rerank && text) {
      const docs = new Map(this.liveRecords().map((record) => [record.id, record.text]));
      fused = this.reranker.rerank(text, fused.slice(0, options.rerankCandidates ?? candidateK), docs, {
        topK: k,
        blend: options.rerankBlend ?? 0.75,
      });
    }
    return this.enrich(fused.slice(0, k), options);
  }
  queryDSL(input, options = {}) {
    const parsed = parseQueryDSL(input);
    const k = options.k ?? parsed.k;
    const filter = { ...parsed.filter, ...(options.filter || {}) };
    const searchOptions = { ...parsed.options, ...options, filter: Object.keys(filter).length ? filter : null };
    if (parsed.text && parsed.mode !== 'vector') {
      return this.hybridSearch(
        { text: parsed.text, vector: parsed.vector },
        k,
        { ...searchOptions, alpha: parsed.hybridAlpha ?? options.alpha ?? 0.5 },
      );
    }
    if (parsed.vector) return this.searchVector(parsed.vector, k, searchOptions);
    if (parsed.text) return this.searchText(parsed.text, k, searchOptions);
    return this.list({ limit: k, filter: searchOptions.filter });
  }
  list(options = {}) {
    let records = this.liveRecords();
    if (options.filter) {
      const predicate = compileFilter(options.filter);
      records = records.filter((record) => predicate(record.metadata));
    }
    records.sort((a, b) => a.seq - b.seq);
    const offset = options.offset ?? 0;
    const limit = options.limit ?? records.length;
    return records.slice(offset, offset + limit).map((record) => this.publicRecord(record, options.includeVector));
  }
  trainIvf(options = {}) {
    const vectors = this.liveRecords().map((record) => record.vector);
    if (!vectors.length) throw new VectorError('cannot train IVF on empty database');
    if (options.nlist) this.ivf.nlist = options.nlist;
    else if (!this.ivf.trained) this.ivf.nlist = Math.min(this.ivf.nlist, suggestNlist(vectors.length));
    this.ivf.trained = false;
    this.ivf.centroids = [];
    this.ivf.lists = [];
    this.ivf.train(vectors);
    return this.ivf.stats();
  }
  trainPQ(options = {}) {
    const vectors = this.liveRecords().map((record) => record.vector);
    if (!vectors.length) throw new VectorError('cannot train PQ on empty database');
    const quantizer = new ProductQuantizer({ ...this.pqOptions, ...options });
    quantizer.train(vectors);
    this.pqIndex = new PQIndex({ quantizer });
    for (const record of this.liveRecords()) this.pqIndex.add(record.id, record.vector);
    return this.pqIndex.stats();
  }
  trainScalarQuantizer(options = {}) {
    const vectors = this.liveRecords().map((record) => record.vector);
    if (!vectors.length) throw new VectorError('cannot train scalar quantizer on empty database');
    this.scalarQuantizer = new ScalarQuantizer(options);
    this.scalarQuantizer.train(vectors);
    this.scalarCodes.clear();
    for (const record of this.liveRecords()) this.scalarCodes.set(record.id, this.scalarQuantizer.encode(record.vector));
    return this.scalarQuantizer.stats();
  }
  rebuildIndexes() {
    const live = this.liveRecords();
    this.hnsw.clear();
    this.brute.clear();
    this.bm25.clear();
    this.ivf = new IVFIndex({ dim: this.dim, metric: this.metric, nlist: this.ivf.nlist, nprobe: this.ivf.nprobe, seed: 42 });
    for (const record of live) {
      this.hnsw.add(record.id, record.vector);
      this.brute.add(record.id, record.vector);
      this.ivf.add(record.id, record.vector);
      if (record.text) this.bm25.add(record.id, record.text);
    }
    if (live.length >= this.ivf.nlist) this.trainIvf();
    if (this.pqIndex?.quantizer.trained) {
      this.pqIndex.codes.clear();
      for (const record of live) this.pqIndex.add(record.id, record.vector);
    }
    return this.stats();
  }
  compact() {
    const before = this.records.size;
    const result = compactRecords(this.allRecords());
    this.records = new Map(result.records.map((record) => [record.id, record]));
    this.rebuildIndexes();
    this.statsCounters.compactions++;
    return {
      before,
      after: this.records.size,
      tombstonesRemoved: result.tombstonesRemoved,
      superseded: result.superseded,
    };
  }
  benchmarkRecall(queries, k = 10, options = {}) {
    const vectors = queries.map((query) => (typeof query === 'string' ? this.embedder.embed(query) : this.prepareVector(query)));
    const indexType = options.indexType ?? this.indexType;
    let index = this.hnsw;
    let searchOptions = { efSearch: options.efSearch };
    if (indexType === 'ivf') {
      if (!this.ivf.trained && this.size) this.trainIvf();
      index = this.ivf;
      searchOptions = { nprobe: options.nprobe };
    } else if (indexType === 'pq') {
      if (!this.pqIndex?.quantizer.trained) this.trainPQ();
      index = this.pqIndex;
      searchOptions = {};
    } else if (indexType === 'brute') {
      index = this.brute;
      searchOptions = {};
    }
    const benchmark = benchmarkIndex(index, this.brute, vectors, k, searchOptions);
    return { indexType, ...benchmark };
  }
  aggregate(spec = {}) {
    let records = this.liveRecords();
    if (spec.filter) records = records.filter((record) => matchFilter(record.metadata, spec.filter));
    return aggregate(records, spec);
  }
  facets(fields, options = {}) {
    let records = this.liveRecords();
    if (options.filter) records = records.filter((record) => matchFilter(record.metadata, options.filter));
    return facets(records, fields, options);
  }
  facet(field, options = {}) {
    return facetCounts(this.liveRecords(), field, options);
  }
  transaction(callback) {
    if (callback) return this.transactions.run(callback);
    return this.transactions.begin();
  }
  snapshot() {
    return encodeSnapshot({
      dim: this.dim,
      metric: this.metric,
      sequence: this.sequence,
      records: this.allRecords(),
    });
  }
  restore(bytes, options = {}) {
    const decoded = decodeSnapshot(bytes);
    if (decoded.dim !== this.dim) throw new VectorError(`snapshot dim ${decoded.dim} != ${this.dim}`, 'DIM_MISMATCH');
    this.records.clear();
    this.sequence = decoded.sequence;
    for (const record of decoded.records) {
      this.records.set(record.id, { ...record, vector: Float32Array.from(record.vector) });
    }
    this.rebuildIndexes();
    if (options.replayWal && this.wal) this.replayWal({ fromSequence: decoded.sequence });
    return { restored: decoded.records.length, live: this.size, sequence: this.sequence };
  }
  static fromSnapshot(bytes, options = {}) {
    const decoded = decodeSnapshot(bytes);
    const db = new VectorDatabase({ ...options, dim: decoded.dim, metric: decoded.metric });
    db.restore(bytes);
    return db;
  }
  replayWal(options = {}) {
    if (!this.wal) throw new VectorError('WAL not enabled', 'NO_WAL');
    const wal = options.wal || this.wal;
    return wal.replay((entry) => {
      if (entry.type === 'upsert') {
        this.upsert(entry.id, entry.vector, { metadata: entry.metadata, text: entry.text, skipWal: true });
      } else if (entry.type === 'delete') {
        this.delete(entry.id, { skipWal: true });
      }
    }, { fromSequence: options.fromSequence ?? 0 });
  }
  recoverFromWal(wal) {
    this.wal = wal;
    return this.replayWal({ wal });
  }
  checkpoint() {
    if (this.wal) this.wal.checkpoint();
    return { sequence: this.sequence, snapshotBytes: this.snapshot().length };
  }
  exportJSON() {
    return {
      name: this.name,
      dim: this.dim,
      metric: this.metric,
      indexType: this.indexType,
      sequence: this.sequence,
      records: this.allRecords().map((record) => ({
        ...this.publicRecord(record),
        vector: Array.from(record.vector),
      })),
    };
  }
  importJSON(data) {
    if (data.dim !== this.dim) throw new VectorError('import dim mismatch', 'DIM_MISMATCH');
    for (const record of data.records || []) {
      this.records.set(record.id, {
        ...record,
        vector: Float32Array.from(record.vector),
        metadata: record.metadata || {},
        text: record.text || '',
      });
    }
    this.sequence = data.sequence || this.sequence;
    this.rebuildIndexes();
    return { imported: (data.records || []).length, live: this.size };
  }
  stats() {
    return {
      name: this.name,
      dim: this.dim,
      metric: this.metric,
      indexType: this.indexType,
      size: this.size,
      tombstones: this.tombstoneCount,
      sequence: this.sequence,
      counters: { ...this.statsCounters },
      hnsw: this.hnsw.stats(),
      ivf: this.ivf.stats(),
      brute: this.brute.stats(),
      bm25: this.bm25.stats(),
      pq: this.pqIndex ? this.pqIndex.stats() : null,
      scalar: this.scalarQuantizer ? this.scalarQuantizer.stats() : null,
      wal: this.wal ? this.wal.stats() : null,
      transactions: this.transactions.stats(),
      memoryEstimateBytes: this.hnsw.estimateMemoryBytes() + this.brute.stats().memoryBytes,
    };
  }
  clear() {
    this.records.clear();
    this.sequence = 0;
    this.hnsw.clear();
    this.brute.clear();
    this.bm25.clear();
    this.ivf.clear();
    this.scalarCodes.clear();
    if (this.pqIndex) this.pqIndex.codes.clear();
    return this;
  }
}
export class ShardedVectorDatabase {
  constructor(options = {}) {
    this.dim = options.dim ?? 128;
    this.metric = options.metric ?? 'cosine';
    this.numShards = options.numShards ?? 4;
    this.replicationFactor = options.replicationFactor ?? 2;
    this.shardManager = new ShardManager({ numShards: this.numShards, replicationFactor: this.replicationFactor });
    this.embedder = options.embedder || new HashEmbedder({ dim: this.dim, charNgrams: true });
    this.shards = this.shardManager.shardIds.map((shardId, index) => new VectorDatabase({
      ...options,
      name: shardId,
      dim: this.dim,
      metric: this.metric,
      embedder: this.embedder,
      seed: (options.seed ?? 42) + index,
      wal: options.wal ? true : false,
    }));
    this.replicas = new Map();
  }
  shardFor(id) {
    return this.shards[this.shardManager.shardIndex(id)];
  }
  replicaIndexesFor(id) {
    return this.shardManager.replicas(id).map((shardId) => this.shardManager.shardIds.indexOf(shardId));
  }
  upsert(id, input, options = {}) {
    const primary = this.shardFor(id);
    const result = primary.upsert(id, input, options);
    const replicaIds = [];
    if (options.replicate !== false) {
      const record = primary.get(id, { includeVector: true });
      for (const index of this.replicaIndexesFor(id)) {
        const shard = this.shards[index];
        if (shard === primary) continue;
        shard.upsert(id, record.vector, { metadata: record.metadata, text: record.text });
        replicaIds.push(shard.name);
      }
    }
    this.replicas.set(String(id), replicaIds);
    return { ...result, shard: primary.name, replicas: replicaIds };
  }
  upsertMany(items) {
    return items.map((item) => {
      if (Array.isArray(item)) return this.upsert(item[0], item[1], item[2] || {});
      return this.upsert(item.id, item, item);
    });
  }
  insertText(id, text, metadata = {}) {
    return this.upsert(id, text, { metadata, text });
  }
  insertTexts(documents) {
    return documents.map((doc) => this.insertText(doc.id, doc.text ?? doc.content ?? '', doc.metadata || {}));
  }
  get(id) {
    const primary = this.shardFor(id);
    const record = primary.get(id);
    if (record) return { ...record, shard: primary.name };
    for (const shard of this.shards) {
      const found = shard.get(id);
      if (found) return { ...found, shard: shard.name, fromReplica: true };
    }
    return null;
  }
  delete(id) {
    let deleted = false;
    for (const shard of this.shards) {
      if (shard.delete(id)) deleted = true;
    }
    this.replicas.delete(String(id));
    return deleted;
  }
  search(query, k = 10, options = {}) {
    const perShard = this.shards.map((shard, index) => shard.search(query, k, options).map((result) => ({ ...result, shard: shard.name, shardIndex: index })));
    return mergeSearchResults(perShard, k);
  }
  hybridSearch(input, k = 10, options = {}) {
    const perShard = this.shards.map((shard) => shard.hybridSearch(input, k, options).map((result) => ({ ...result, shard: shard.name })));
    return mergeSearchResults(perShard, k);
  }
  get size() {
    const ids = new Set();
    for (const shard of this.shards) for (const id of shard.ids()) ids.add(id);
    return ids.size;
  }
  ids() {
    const ids = new Set();
    for (const shard of this.shards) for (const id of shard.ids()) ids.add(id);
    return [...ids];
  }
  distribution() {
    return this.shardManager.distribution(this.ids());
  }
  compact() {
    return this.shards.map((shard) => ({ shard: shard.name, ...shard.compact() }));
  }
  stats() {
    return {
      dim: this.dim,
      metric: this.metric,
      numShards: this.numShards,
      replicationFactor: this.replicationFactor,
      size: this.size,
      distribution: this.distribution(),
      shards: this.shards.map((shard) => shard.stats()),
    };
  }
}
export function createVectorDatabase(options = {}) {
  if (options.sharded || (options.numShards && options.numShards > 1)) return new ShardedVectorDatabase(options);
  return new VectorDatabase(options);
}
