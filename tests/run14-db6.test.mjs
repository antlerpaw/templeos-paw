import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BM25Index, BinaryQuantizer, BruteForceIndex, CrossEncoderLite, HashEmbedder, HNSWIndex,
  HashRing, IVFIndex, MiniEmbeddingModel, ProductQuantizer, ReplicationGroup, ScalarQuantizer,
  ShardedVectorDatabase, TfidfEmbedder, VectorDatabase, WriteAheadLog, aggregate, benchmarkIndex,
  cosineSimilarity, createDb6, decodeSnapshot, dot, encodeSnapshot, facetCounts, generateClusteredVectors,
  generateUniformSphereVectors, hybridRank, kMeans, l2Distance, matchFilter, mulberry32,
  normalize, parseQueryDSL, randomVector, recallAtK, reciprocalRankFusion, silhouetteScore,
} from '../src/db6/index.mjs';

function clusteredDb(count = 300, dim = 24) {
  const { vectors, labels } = generateClusteredVectors({ count, dim, clusters: 6, seed: 7, spread: 0.3 });
  const db = new VectorDatabase({ dim, metric: 'cosine', M: 16, efConstruction: 200, efSearch: 80 });
  vectors.forEach((vector, i) => db.upsert(`v${i}`, vector, { metadata: { cluster: labels[i], price: i % 50, tag: i % 2 ? 'odd' : 'even' } }));
  return { db, vectors, labels };
}

test('metrics: cosine/l2/dot basics', () => {
  assert.ok(Math.abs(cosineSimilarity([1, 0], [1, 0]) - 1) < 1e-9);
  assert.ok(Math.abs(cosineSimilarity([1, 0], [0, 1])) < 1e-9);
  assert.equal(l2Distance([0, 0], [3, 4]), 5);
  assert.equal(dot([1, 2, 3], [4, 5, 6]), 32);
  assert.ok(Math.abs(Math.hypot(...normalize([3, 4])) - 1) < 1e-6);
});

test('HNSW recall > 0.9 on clustered synthetic', () => {
  const { db, vectors } = clusteredDb(400, 24);
  const queries = vectors.slice(0, 20);
  const bench = db.benchmarkRecall(queries, 10, { indexType: 'hnsw', efSearch: 100 });
  assert.ok(bench.recall > 0.9, `recall ${bench.recall}`);
});

test('HNSW recall > 0.9 on uniform sphere', () => {
  const vectors = generateUniformSphereVectors(500, 32, 3);
  const hnsw = new HNSWIndex({ dim: 32, M: 16, efConstruction: 200, efSearch: 100 });
  const brute = new BruteForceIndex({ dim: 32 });
  vectors.forEach((v, i) => { hnsw.add(i, v); brute.add(i, v); });
  const bench = benchmarkIndex(hnsw, brute, vectors.slice(0, 20), 10, { efSearch: 100 });
  assert.ok(bench.recall > 0.9, `recall ${bench.recall}`);
});

test('HNSW delete tombstone + compact', () => {
  const { db, vectors } = clusteredDb(120, 16);
  assert.equal(db.delete('v0'), true);
  assert.equal(db.has('v0'), false);
  const results = db.search(vectors[0], 10);
  assert.ok(!results.some((r) => r.id === 'v0'));
  const compacted = db.compact();
  assert.equal(compacted.tombstonesRemoved, 1);
  assert.equal(db.tombstoneCount, 0);
  assert.equal(db.size, 119);
});

test('HNSW serialize roundtrip preserves search', () => {
  const vectors = generateUniformSphereVectors(80, 16, 9);
  const hnsw = new HNSWIndex({ dim: 16 });
  vectors.forEach((v, i) => hnsw.add(`id${i}`, v));
  const restored = HNSWIndex.fromJSON(JSON.parse(JSON.stringify(hnsw.toJSON())));
  assert.deepEqual(restored.search(vectors[0], 5).map((r) => r.id), hnsw.search(vectors[0], 5).map((r) => r.id));
  assert.equal(restored.stats().size, 80);
});

test('k-means recovers clusters, inertia decreases', () => {
  const { vectors, labels } = generateClusteredVectors({ count: 300, dim: 12, clusters: 3, seed: 5, spread: 0.25 });
  const result = kMeans(vectors, 3, { seed: 1 });
  assert.equal(result.centroids.length, 3);
  assert.equal(result.clusterSizes.reduce((s, v) => s + v, 0), 300);
  assert.ok(result.clusterSizes.every((s) => s > 40));
  const hist = result.inertiaHistory;
  assert.ok(hist[hist.length - 1] <= hist[0] + 1e-6);
  assert.ok(silhouetteScore(vectors, result.assignments) > 0.3);
  assert.ok(labels.length === 300);
});

test('IVF search recall with high nprobe', () => {
  const { vectors } = generateClusteredVectors({ count: 400, dim: 20, clusters: 8, seed: 11, spread: 0.3 });
  const ivf = new IVFIndex({ dim: 20, nlist: 8, nprobe: 8 });
  const brute = new BruteForceIndex({ dim: 20 });
  vectors.forEach((v, i) => { ivf.add(i, v); brute.add(i, v); });
  ivf.train(vectors);
  const bench = benchmarkIndex(ivf, brute, vectors.slice(0, 15), 10, { nprobe: 8 });
  assert.ok(bench.recall > 0.95, `ivf recall ${bench.recall}`);
  assert.equal(ivf.listSizes().reduce((s, v) => s + v, 0), 400);
});

test('PQ compression ratio and reconstruction error', () => {
  const { vectors } = generateClusteredVectors({ count: 400, dim: 32, clusters: 6, seed: 13, spread: 0.4 });
  const pq = new ProductQuantizer({ numSubquantizers: 8, numCentroids: 64, seed: 2 });
  pq.train(vectors);
  assert.equal(pq.bytesPerVector, 8);
  assert.equal(pq.compressionRatio(), 16);
  const error = pq.meanReconstructionError(vectors.slice(0, 50));
  assert.ok(error > 0 && error < 2.5, `pq error ${error}`);
  const codes = pq.encode(vectors[0]);
  assert.equal(codes.length, 8);
  assert.equal(pq.decode(codes).length, 32);
});

test('PQ ADC search approximates exact neighbours', () => {
  const { db, vectors } = clusteredDb(300, 32);
  const stats = db.trainPQ({ numSubquantizers: 8, numCentroids: 64 });
  assert.ok(stats.compressionRatio >= 8);
  const bench = db.benchmarkRecall(vectors.slice(0, 15), 10, { indexType: 'pq' });
  assert.ok(bench.recall > 0.4, `pq recall ${bench.recall}`);
});

test('scalar quantization int8 error bounded', () => {
  const { vectors } = generateClusteredVectors({ count: 200, dim: 16, clusters: 4, seed: 17 });
  const sq = new ScalarQuantizer();
  sq.train(vectors);
  assert.equal(sq.compressionRatio(), 4);
  const codes = sq.encode(vectors[0]);
  assert.equal(codes.length, 16);
  assert.ok(sq.error(vectors[0]) < 0.5);
  assert.ok(sq.meanError(vectors.slice(0, 30)) < 0.5);
  const int8 = sq.encodeInt8(vectors[0]);
  assert.ok(Math.abs(sq.decodeInt8(int8)[0] - sq.decode(codes)[0]) < 1e-6);
});

test('binary quantization hamming', () => {
  const bq = new BinaryQuantizer({ dim: 16 });
  const a = bq.encode(new Float32Array(16).fill(1));
  const b = bq.encode(new Float32Array(16).fill(-1));
  assert.equal(BinaryQuantizer.hamming(a, b), 16);
  assert.equal(BinaryQuantizer.hamming(a, a), 0);
});

test('brute force baseline exact + radius', () => {
  const brute = new BruteForceIndex({ dim: 2, metric: 'l2' });
  brute.add('near', [0.1, 0]);
  brute.add('far', [10, 10]);
  assert.equal(brute.search([0, 0], 1)[0].id, 'near');
  assert.deepEqual(brute.radiusSearch([0, 0], 1).map((r) => r.id), ['near']);
});

test('BM25 ranking', () => {
  const bm25 = new BM25Index();
  bm25.add('a', 'kot kot mleko dom');
  bm25.add('b', 'pies biega po parku');
  bm25.add('c', 'kot śpi cały dzień');
  const results = bm25.search('kot mleko', 3);
  assert.equal(results[0].id, 'a');
  assert.ok(results[0].score > results[1].score);
  assert.ok(bm25.explain('kot', 'a').terms[0].contribution > 0);
});

test('hybrid RRF fusion ranking', () => {
  const fused = reciprocalRankFusion([
    [{ id: 'x', score: 0.9 }, { id: 'y', score: 0.8 }],
    [{ id: 'y', score: 5 }, { id: 'z', score: 4 }],
  ]);
  assert.equal(fused[0].id, 'y');
  const hybrid = hybridRank([{ id: 'a', score: 1 }], [{ id: 'b', score: 1 }], { alpha: 0.9 });
  assert.equal(hybrid[0].id, 'a');
});

test('hybrid search in db ranks text+vector match first', () => {
  const db = new VectorDatabase({ dim: 64 });
  db.insertText('kot', 'kot pije mleko i śpi', { cat: 'animal' });
  db.insertText('pies', 'pies biega szybko po parku', { cat: 'animal' });
  db.insertText('auto', 'samochód jedzie autostradą', { cat: 'machine' });
  const results = db.hybridSearch('kot mleko', 3);
  assert.equal(results[0].id, 'kot');
  assert.ok(results[0].textScore > 0);
  const reranked = db.hybridSearch('kot mleko', 2, { rerank: true });
  assert.equal(reranked[0].id, 'kot');
});

test('metadata filters operators', () => {
  assert.ok(matchFilter({ price: 10, cat: 'book', tags: ['a', 'b'] }, { price: { $gte: 5, $lt: 20 }, cat: 'book' }));
  assert.ok(!matchFilter({ price: 10 }, { price: { $gt: 20 } }));
  assert.ok(matchFilter({ tags: ['x'] }, { tags: { $contains: 'x' } }));
  assert.ok(matchFilter({ a: 1 }, { $or: [{ a: 2 }, { a: 1 }] }));
  assert.ok(matchFilter({ a: { b: 3 } }, { 'a.b': { $in: [3, 4] } }));
});

test('pre-filter and post-filter search', () => {
  const { db, vectors } = clusteredDb(200, 16);
  const pre = db.search(vectors[0], 10, { filter: { tag: 'even' }, filterMode: 'pre' });
  assert.ok(pre.every((r) => r.metadata.tag === 'even'));
  assert.equal(pre.length, 10);
  const post = db.search(vectors[0], 5, { filter: { price: { $lt: 10 } }, filterMode: 'post', overfetchFactor: 20 });
  assert.ok(post.every((r) => r.metadata.price < 10));
});

test('WAL append, serialize, recovery', () => {
  const db = new VectorDatabase({ dim: 16, wal: true });
  db.insertText('a', 'ala ma kota', { n: 1 });
  db.insertText('b', 'ola ma psa', { n: 2 });
  db.delete('b');
  const text = db.wal.serialize();
  const recoveredWal = WriteAheadLog.parse(text);
  assert.equal(recoveredWal.entries.length, 3);
  const fresh = new VectorDatabase({ dim: 16 });
  const result = fresh.recoverFromWal(recoveredWal);
  assert.equal(result.applied, 3);
  assert.ok(fresh.has('a'));
  assert.ok(!fresh.has('b'));
});

test('WAL corrupt tail stops replay', () => {
  const wal = new WriteAheadLog();
  wal.appendUpsert('a', new Float32Array(4).fill(0.5), {}, 'x');
  const corrupted = `${wal.serialize()}\n{"seq":2,"type":"upsert","id":"bad","checksum":123}`;
  const parsed = WriteAheadLog.parse(corrupted);
  assert.equal(parsed.entries.length, 1);
  assert.equal(parsed.corruptTail, 1);
});

test('binary snapshot roundtrip + checksum guard', () => {
  const db = new VectorDatabase({ dim: 32 });
  db.insertText('a', 'sata andagi są pyszne', { sweet: true });
  db.insertText('b', 'chmura płynie powoli', { sweet: false });
  db.delete('b');
  const bytes = db.snapshot();
  const decoded = decodeSnapshot(bytes);
  assert.equal(decoded.records.length, 2);
  const restored = VectorDatabase.fromSnapshot(bytes);
  assert.equal(restored.size, 1);
  assert.equal(restored.get('a').metadata.sweet, true);
  const tampered = Uint8Array.from(bytes);
  tampered[20] ^= 0xff;
  assert.throws(() => decodeSnapshot(tampered), /checksum/);
  const direct = encodeSnapshot({ dim: 2, records: [{ id: 'x', vector: new Float32Array([1, 2]), metadata: {}, text: '' }] });
  assert.equal(decodeSnapshot(direct).records[0].id, 'x');
});

test('compaction after many deletes keeps search correct', () => {
  const { db, vectors } = clusteredDb(200, 16);
  for (let i = 0; i < 100; i++) db.delete(`v${i}`);
  assert.equal(db.tombstoneCount, 100);
  const result = db.compact();
  assert.equal(result.tombstonesRemoved, 100);
  assert.equal(db.size, 100);
  const results = db.search(vectors[150], 5);
  assert.ok(results.every((r) => Number(r.id.slice(1)) >= 100));
});

test('transactions commit and rollback', () => {
  const db = new VectorDatabase({ dim: 16 });
  db.insertText('a', 'pierwszy dokument');
  const txn = db.transaction();
  txn.upsert('b', db.embedder.embed('drugi dokument'), { text: 'drugi dokument' });
  assert.ok(txn.get('b').pending);
  txn.rollback();
  assert.ok(!db.has('b'));
  db.transaction((t) => {
    t.upsert('c', db.embedder.embed('trzeci dokument'), { text: 'trzeci dokument' });
  });
  assert.ok(db.has('c'));
});

test('transaction optimistic concurrency conflict', () => {
  const db = new VectorDatabase({ dim: 16 });
  db.insertText('a', 'wersja jeden');
  const txn = db.transaction();
  txn.expectVersion('a', 1);
  db.insertText('a', 'wersja dwa');
  txn.upsert('b', db.embedder.embed('inny'), { text: 'inny' });
  assert.throws(() => txn.commit(), /conflict/);
  assert.ok(!db.has('b'));
});

test('hash + tfidf embeddings similarity', () => {
  const hash = new HashEmbedder({ dim: 128, charNgrams: true });
  assert.ok(hash.similarity('kot pije mleko', 'kot pije mleko') > 0.99);
  assert.ok(hash.similarity('kot mleko', 'kot śpi') > hash.similarity('kot mleko', 'samochód autostrada'));
  const tfidf = new TfidfEmbedder();
  tfidf.fit(['kot mleko dom', 'pies park bieg', 'kot dom śpi']);
  assert.ok(tfidf.dim >= 5);
  assert.ok(cosineSimilarity(tfidf.embed('kot dom'), tfidf.embed('kot śpi')) > 0);
  assert.ok(tfidf.topTerms('kot mleko')[0].weight > 0);
});

test('mini embedding model trains, loss finite', () => {
  const corpus = [];
  for (let i = 0; i < 12; i++) corpus.push('kot pije mleko i śpi w domu');
  for (let i = 0; i < 12; i++) corpus.push('pies biega szybko po parku');
  const model = new MiniEmbeddingModel({ dim: 24, window: 2, negativeSamples: 3 });
  model.train(corpus, { epochs: 12 });
  assert.ok(model.trained);
  assert.ok(model.lossHistory.every((v) => Number.isFinite(v)));
  assert.equal(model.embed('kot mleko').length, 24);
  assert.ok(model.mostSimilarWords('kot', 3).length > 0);
});

test('cross-encoder reranker prefers relevant doc', () => {
  const reranker = new CrossEncoderLite({ dim: 64 });
  const results = [{ id: 'bad', score: 0.9 }, { id: 'good', score: 0.8 }];
  const docs = new Map([['good', 'kot pije mleko'], ['bad', 'samochód na autostradzie']]);
  const reranked = reranker.rerank('kot mleko', results, docs);
  assert.equal(reranked[0].id, 'good');
  const fit = reranker.fit([
    { query: 'kot mleko', document: 'kot pije mleko', label: 1 },
    { query: 'kot mleko', document: 'auto jedzie', label: 0 },
  ], { epochs: 50 });
  assert.ok(fit.losses[fit.losses.length - 1] <= fit.losses[0] + 0.5);
});

test('DSL parsing and execution', () => {
  const parsed = parseQueryDSL('text:"kot mleko" k=5 cat=animal price<20 alpha=0.7 rerank=true');
  assert.equal(parsed.text, 'kot mleko');
  assert.equal(parsed.k, 5);
  assert.equal(parsed.filter.cat, 'animal');
  assert.deepEqual(parsed.filter.price, { $lt: 20 });
  assert.equal(parsed.hybridAlpha, 0.7);
  const db = new VectorDatabase({ dim: 64 });
  db.insertText('a', 'kot pije mleko', { cat: 'animal', price: 10 });
  db.insertText('b', 'kot drogi bardzo', { cat: 'animal', price: 99 });
  const results = db.queryDSL('text:"kot mleko" k=5 cat=animal price<20');
  assert.deepEqual(results.map((r) => r.id), ['a']);
});

test('aggregations and facets', () => {
  const db = new VectorDatabase({ dim: 16 });
  db.insertText('a', 'jeden', { cat: 'x', price: 10 });
  db.insertText('b', 'dwa', { cat: 'x', price: 30 });
  db.insertText('c', 'trzy', { cat: 'y', price: 20 });
  const agg = db.aggregate({ groupBy: 'cat', metrics: [{ op: 'count', as: 'count' }, { op: 'avg', field: 'price', as: 'avgPrice' }], facets: ['cat'] });
  const x = agg.groups.find((g) => g.group === 'x');
  assert.equal(x.count, 2);
  assert.equal(x.avgPrice, 20);
  assert.equal(agg.facets.cat[0].value, 'x');
  assert.equal(facetCounts(db.liveRecords(), 'cat')[0].count, 2);
  assert.equal(aggregate(db.liveRecords(), { histogram: { field: 'price', buckets: 2 } }).histogram.reduce((s, b) => s + b.count, 0), 3);
});

test('sharding scatter-gather + replication-lite', () => {
  const db = new ShardedVectorDatabase({ dim: 32, numShards: 4, replicationFactor: 2 });
  for (let i = 0; i < 40; i++) db.insertText(`d${i}`, `dokument numer ${i} kot`);
  assert.equal(db.size, 40);
  const results = db.search('kot dokument', 5);
  assert.equal(results.length, 5);
  assert.ok(results.every((r) => r.shard));
  const distribution = db.distribution();
  assert.equal(Object.values(distribution).reduce((s, v) => s + v, 0), 40);
  assert.equal(db.delete('d0'), true);
  assert.ok(!db.get('d0'));
});

test('hash ring + replication group quorum and anti-entropy', () => {
  const ring = new HashRing({ virtualNodes: 64 });
  ring.addNode('n1').addNode('n2').addNode('n3');
  assert.equal(ring.getNodes('key-1', 2).length, 2);
  const group = new ReplicationGroup({ nodes: ['a', 'b', 'c'] });
  const write = group.upsert('x', [1, 0, 0], { v: 1 }, 'tekst', { async: true });
  assert.equal(write.acknowledgements, 1);
  const sync = group.antiEntropy();
  assert.ok(sync.converged);
  assert.equal(group.read('x').metadata.v, 1);
  group.setHealthy('a', false);
  assert.equal(group.electPrimary() !== 'a', true);
});

test('recallAtK + upsert update semantics', () => {
  assert.equal(recallAtK([{ id: 1 }, { id: 2 }], [{ id: 1 }, { id: 3 }], 2), 0.5);
  const db = createDb6({ dim: 16 });
  db.insertText('a', 'stary tekst o kocie');
  const v1 = db.get('a').version;
  db.insertText('a', 'nowy tekst o psie');
  assert.equal(db.get('a').version, v1 + 1);
  assert.equal(db.size, 1);
  assert.equal(db.hybridSearch('psie', 1)[0].id, 'a');
});

test('random vectors deterministic with seeded rng', () => {
  const a = randomVector(8, mulberry32(42));
  const b = randomVector(8, mulberry32(42));
  assert.deepEqual(Array.from(a), Array.from(b));
});

test('db stats expose all subsystems', () => {
  const { db } = clusteredDb(80, 16);
  db.trainIvf();
  db.trainPQ({ numSubquantizers: 4, numCentroids: 32 });
  db.trainScalarQuantizer();
  const stats = db.stats();
  assert.equal(stats.size, 80);
  assert.ok(stats.hnsw.size === 80);
  assert.ok(stats.ivf.trained);
  assert.ok(stats.pq.compressionRatio > 1);
  assert.ok(stats.scalar.trained);
  assert.ok(stats.bm25.documents >= 0);
});
