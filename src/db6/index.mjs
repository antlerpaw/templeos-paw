export * from './metrics.mjs';
export * from './kmeans.mjs';
export * from './hnsw.mjs';
export * from './brute.mjs';
export * from './ivf.mjs';
export * from './pq.mjs';
export * from './bm25.mjs';
export * from './embeddings.mjs';
export * from './wal.mjs';
export * from './query.mjs';
export * from './shard.mjs';
export * from './db.mjs';
import { VectorDatabase, ShardedVectorDatabase, createVectorDatabase } from './db.mjs';
import { HNSWIndex } from './hnsw.mjs';
import { IVFIndex } from './ivf.mjs';
import { BruteForceIndex } from './brute.mjs';
import { BM25Index } from './bm25.mjs';
import { ProductQuantizer, ScalarQuantizer } from './pq.mjs';
export const DB6_VERSION = '14.6.0';
export const DB6_FEATURES = Object.freeze([
  'hnsw',
  'ivf-kmeans',
  'product-quantization-adc',
  'scalar-quantization-int8',
  'brute-force-baseline',
  'cosine-l2-dot-metrics',
  'bm25-hybrid-rrf',
  'metadata-filters-pre-post',
  'sharding-replication-lite',
  'wal-binary-snapshot',
  'tfidf-hash-mini-embeddings',
  'cross-encoder-lite-reranker',
  'query-dsl',
  'aggregations-facets',
  'transactions-tombstones-compaction',
  'recall-benchmark',
]);
export function createDb6(options = {}) {
  return createVectorDatabase(options);
}
export default {
  VectorDatabase,
  ShardedVectorDatabase,
  createVectorDatabase,
  createDb6,
  HNSWIndex,
  IVFIndex,
  BruteForceIndex,
  BM25Index,
  ProductQuantizer,
  ScalarQuantizer,
  version: DB6_VERSION,
  features: DB6_FEATURES,
};
