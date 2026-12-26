import { VectorError, hashSeed } from './metrics.mjs';
import { crc32, walDigest } from './wal.mjs';
export function hashKey(key) {
  return crc32(String(key));
}
export class HashRing {
  constructor(options = {}) {
    this.virtualNodes = options.virtualNodes ?? 128;
    this.ring = [];
    this.nodes = new Set();
  }
  addNode(nodeId, weight = 1) {
    const id = String(nodeId);
    if (this.nodes.has(id)) return this;
    this.nodes.add(id);
    const count = Math.max(1, Math.round(this.virtualNodes * weight));
    for (let i = 0; i < count; i++) {
      this.ring.push({ hash: hashKey(`${id}#${i}`), nodeId: id, replica: i });
    }
    this.ring.sort((a, b) => a.hash - b.hash);
    return this;
  }
  removeNode(nodeId) {
    const id = String(nodeId);
    const existed = this.nodes.delete(id);
    this.ring = this.ring.filter((entry) => entry.nodeId !== id);
    return existed;
  }
  getNode(key) {
    if (!this.ring.length) throw new VectorError('hash ring is empty', 'EMPTY_RING');
    const hash = hashKey(key);
    let lo = 0;
    let hi = this.ring.length - 1;
    let answer = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (this.ring[mid].hash >= hash) {
        answer = mid;
        hi = mid - 1;
      } else lo = mid + 1;
    }
    return this.ring[answer].nodeId;
  }
  getNodes(key, count = 3) {
    if (!this.ring.length) return [];
    const wanted = Math.min(count, this.nodes.size);
    const result = [];
    const seen = new Set();
    const hash = hashKey(key);
    let start = this.ring.findIndex((entry) => entry.hash >= hash);
    if (start < 0) start = 0;
    for (let offset = 0; offset < this.ring.length && result.length < wanted; offset++) {
      const entry = this.ring[(start + offset) % this.ring.length];
      if (!seen.has(entry.nodeId)) {
        seen.add(entry.nodeId);
        result.push(entry.nodeId);
      }
    }
    return result;
  }
  distribution(keys) {
    const counts = {};
    for (const node of this.nodes) counts[node] = 0;
    for (const key of keys) counts[this.getNode(key)]++;
    return counts;
  }
  stats(keys = []) {
    return {
      nodes: [...this.nodes],
      virtualNodesPerNode: this.virtualNodes,
      ringSize: this.ring.length,
      distribution: keys.length ? this.distribution(keys) : null,
    };
  }
}
export class ShardManager {
  constructor(options = {}) {
    this.numShards = options.numShards ?? 4;
    this.replicationFactor = options.replicationFactor ?? 2;
    this.ring = new HashRing({ virtualNodes: options.virtualNodes ?? 128 });
    this.shardIds = [];
    for (let i = 0; i < this.numShards; i++) {
      const shardId = `shard-${i}`;
      this.shardIds.push(shardId);
      this.ring.addNode(shardId);
    }
    this.counts = new Map(this.shardIds.map((id) => [id, 0]));
  }
  route(id) {
    return this.ring.getNode(id);
  }
  shardIndex(id) {
    return this.shardIds.indexOf(this.route(id));
  }
  replicas(id) {
    return this.ring.getNodes(id, this.replicationFactor);
  }
  recordWrite(id) {
    const shard = this.route(id);
    this.counts.set(shard, (this.counts.get(shard) || 0) + 1);
    return shard;
  }
  recordDelete(id) {
    const shard = this.route(id);
    this.counts.set(shard, Math.max(0, (this.counts.get(shard) || 0) - 1));
    return shard;
  }
  distribution(ids) {
    const counts = Object.fromEntries(this.shardIds.map((id) => [id, 0]));
    for (const id of ids) counts[this.route(id)]++;
    return counts;
  }
  imbalance(ids) {
    const counts = Object.values(this.distribution(ids));
    const avg = counts.reduce((s, v) => s + v, 0) / Math.max(1, counts.length);
    return avg ? Math.max(...counts) / avg : 0;
  }
  planRebalance(ids, targetNumShards) {
    const target = new ShardManager({ numShards: targetNumShards, replicationFactor: this.replicationFactor });
    const moves = [];
    for (const id of ids) {
      const from = this.route(id);
      const to = target.route(id);
      if (from !== to) moves.push({ id, from, to });
    }
    return {
      moves,
      moved: moves.length,
      total: ids.length,
      movedFraction: ids.length ? moves.length / ids.length : 0,
      targetDistribution: target.distribution(ids),
    };
  }
  stats(ids = []) {
    return {
      numShards: this.numShards,
      replicationFactor: this.replicationFactor,
      shardIds: [...this.shardIds],
      counts: Object.fromEntries(this.counts),
      distribution: ids.length ? this.distribution(ids) : null,
      imbalance: ids.length ? this.imbalance(ids) : null,
    };
  }
}
export class VersionVector {
  constructor(entries = {}) {
    this.entries = { ...entries };
  }
  increment(nodeId) {
    this.entries[nodeId] = (this.entries[nodeId] || 0) + 1;
    return this;
  }
  merge(other) {
    const merged = new VersionVector(this.entries);
    for (const [node, value] of Object.entries(other.entries || other)) {
      merged.entries[node] = Math.max(merged.entries[node] || 0, value);
    }
    return merged;
  }
  compare(other) {
    const otherEntries = other.entries || other;
    let greater = false;
    let less = false;
    const keys = new Set([...Object.keys(this.entries), ...Object.keys(otherEntries)]);
    for (const key of keys) {
      const a = this.entries[key] || 0;
      const b = otherEntries[key] || 0;
      if (a > b) greater = true;
      if (a < b) less = true;
    }
    if (greater && less) return 'concurrent';
    if (greater) return 'after';
    if (less) return 'before';
    return 'equal';
  }
  dominates(other) {
    return this.compare(other) === 'after';
  }
  toJSON() {
    return { ...this.entries };
  }
  static fromJSON(data) {
    return new VersionVector(data || {});
  }
}
export function resolveLastWriteWins(a, b) {
  if (!a) return b;
  if (!b) return a;
  if ((a.timestamp || 0) !== (b.timestamp || 0)) return (a.timestamp || 0) > (b.timestamp || 0) ? a : b;
  if ((a.seq || 0) !== (b.seq || 0)) return (a.seq || 0) > (b.seq || 0) ? a : b;
  return String(a.nodeId || '') >= String(b.nodeId || '') ? a : b;
}
export class ReplicaNode {
  constructor(id) {
    this.id = String(id);
    this.records = new Map();
    this.appliedSequence = 0;
    this.log = [];
    this.healthy = true;
  }
  apply(entry) {
    if (!this.healthy) return { applied: false, reason: 'unhealthy' };
    if (entry.seq <= this.appliedSequence && this.log.some((item) => item.seq === entry.seq)) {
      return { applied: false, reason: 'duplicate' };
    }
    if (entry.type === 'upsert') {
      const existing = this.records.get(entry.id);
      const winner = resolveLastWriteWins(existing, entry);
      if (winner === entry) this.records.set(entry.id, { ...entry });
    } else if (entry.type === 'delete') {
      const existing = this.records.get(entry.id);
      const tombstone = { ...entry, deleted: true };
      if (resolveLastWriteWins(existing, tombstone) === tombstone) this.records.set(entry.id, tombstone);
    }
    this.log.push(entry);
    this.appliedSequence = Math.max(this.appliedSequence, entry.seq || 0);
    return { applied: true };
  }
  get(id) {
    const record = this.records.get(id);
    return record && !record.deleted ? record : null;
  }
  digest() {
    const entries = [...this.records.values()].sort((a, b) => String(a.id).localeCompare(String(b.id)));
    return crc32(entries.map((entry) => `${entry.id}:${entry.seq}:${entry.deleted ? 1 : 0}`).join('|')).toString(16);
  }
  stats() {
    return {
      id: this.id,
      records: [...this.records.values()].filter((record) => !record.deleted).length,
      tombstones: [...this.records.values()].filter((record) => record.deleted).length,
      appliedSequence: this.appliedSequence,
      healthy: this.healthy,
      digest: this.digest(),
    };
  }
}
export class ReplicationGroup {
  constructor(options = {}) {
    this.nodeIds = options.nodes ?? ['node-0', 'node-1', 'node-2'];
    this.nodes = new Map(this.nodeIds.map((id) => [String(id), new ReplicaNode(id)]));
    this.primaryId = String(options.primary ?? this.nodeIds[0]);
    this.sequence = 0;
    this.log = [];
    this.writeQuorum = options.writeQuorum ?? Math.floor(this.nodeIds.length / 2) + 1;
    this.readQuorum = options.readQuorum ?? Math.floor(this.nodeIds.length / 2) + 1;
  }
  get primary() {
    return this.nodes.get(this.primaryId);
  }
  write(op, options = {}) {
    const entry = { ...op, seq: ++this.sequence, timestamp: op.timestamp ?? Date.now(), nodeId: this.primaryId };
    this.log.push(entry);
    const targets = options.async ? [this.primary] : [...this.nodes.values()];
    let acknowledgements = 0;
    for (const node of targets) {
      const result = node.apply(entry);
      if (result.applied) acknowledgements++;
    }
    return {
      entry,
      acknowledgements,
      quorumReached: acknowledgements >= this.writeQuorum,
      required: this.writeQuorum,
    };
  }
  upsert(id, vector, metadata = {}, text = '', options = {}) {
    return this.write({ type: 'upsert', id, vector: Array.from(vector), metadata, text }, options);
  }
  delete(id, options = {}) {
    return this.write({ type: 'delete', id }, options);
  }
  replicateTo(nodeId) {
    const node = this.nodes.get(String(nodeId));
    if (!node) throw new VectorError(`unknown replica ${nodeId}`);
    let applied = 0;
    for (const entry of this.log) {
      if (entry.seq > node.appliedSequence && node.apply(entry).applied) applied++;
    }
    return { nodeId: node.id, applied, appliedSequence: node.appliedSequence, digest: node.digest() };
  }
  replicateAll() {
    return [...this.nodes.keys()].map((id) => this.replicateTo(id));
  }
  read(id, options = {}) {
    const consistency = options.consistency ?? 'quorum';
    if (consistency === 'primary') return this.primary.get(id);
    const candidates = [];
    let responses = 0;
    for (const node of this.nodes.values()) {
      if (!node.healthy) continue;
      responses++;
      const record = node.records.get(id);
      if (record) candidates.push(record);
      if (consistency === 'one' && responses >= 1) break;
    }
    if (consistency === 'quorum' && responses < this.readQuorum) {
      throw new VectorError(`read quorum unavailable: ${responses}/${this.readQuorum}`, 'QUORUM');
    }
    let winner = null;
    for (const candidate of candidates) winner = resolveLastWriteWins(winner, candidate);
    if (options.readRepair && winner) {
      for (const node of this.nodes.values()) {
        const current = node.records.get(id);
        if (!current || (current.seq || 0) < (winner.seq || 0)) node.apply(winner);
      }
    }
    return winner && !winner.deleted ? winner : null;
  }
  setHealthy(nodeId, healthy) {
    const node = this.nodes.get(String(nodeId));
    if (!node) throw new VectorError(`unknown replica ${nodeId}`);
    node.healthy = Boolean(healthy);
    return node.stats();
  }
  electPrimary() {
    const candidates = [...this.nodes.values()]
      .filter((node) => node.healthy)
      .sort((a, b) => b.appliedSequence - a.appliedSequence || a.id.localeCompare(b.id));
    if (!candidates.length) throw new VectorError('no healthy replica for election', 'QUORUM');
    this.primaryId = candidates[0].id;
    return this.primaryId;
  }
  antiEntropy() {
    const before = [...this.nodes.values()].map((node) => node.digest());
    const results = this.replicateAll();
    const after = [...this.nodes.values()].map((node) => node.digest());
    return {
      before,
      after,
      converged: new Set(after).size <= 1,
      results,
      logDigest: walDigest(this.log),
    };
  }
  lag() {
    return [...this.nodes.values()].map((node) => ({
      nodeId: node.id,
      appliedSequence: node.appliedSequence,
      lag: this.sequence - node.appliedSequence,
      healthy: node.healthy,
    }));
  }
  stats() {
    return {
      primary: this.primaryId,
      sequence: this.sequence,
      writeQuorum: this.writeQuorum,
      readQuorum: this.readQuorum,
      nodes: [...this.nodes.values()].map((node) => node.stats()),
      lag: this.lag(),
    };
  }
}
export class Transaction {
  constructor(manager, id) {
    this.manager = manager;
    this.id = id;
    this.operations = [];
    this.readVersions = new Map();
    this.state = 'active';
    this.startedAt = Date.now();
  }
  assertActive() {
    if (this.state !== 'active') throw new VectorError(`transaction ${this.id} is ${this.state}`, 'TXN_STATE');
  }
  upsert(id, vector, options = {}) {
    this.assertActive();
    this.operations.push({ type: 'upsert', id, vector, metadata: options.metadata || {}, text: options.text || '' });
    return this;
  }
  delete(id) {
    this.assertActive();
    this.operations.push({ type: 'delete', id });
    return this;
  }
  expectVersion(id, version) {
    this.assertActive();
    this.readVersions.set(id, version);
    return this;
  }
  get(id) {
    this.assertActive();
    for (let i = this.operations.length - 1; i >= 0; i--) {
      const op = this.operations[i];
      if (op.id !== id) continue;
      return op.type === 'delete' ? null : { id, vector: op.vector, metadata: op.metadata, text: op.text, pending: true };
    }
    const record = this.manager.db.get(id);
    if (record) this.readVersions.set(id, record.version);
    return record;
  }
  commit() {
    this.assertActive();
    for (const [id, version] of this.readVersions) {
      const current = this.manager.db.records.get(id);
      const currentVersion = current ? current.version : 0;
      if (currentVersion !== version) {
        this.state = 'aborted';
        throw new VectorError(`optimistic concurrency conflict on ${id}: ${currentVersion} != ${version}`, 'TXN_CONFLICT');
      }
    }
    const results = [];
    for (const op of this.operations) {
      if (op.type === 'upsert') results.push(this.manager.db.upsert(op.id, op.vector, { metadata: op.metadata, text: op.text }));
      else results.push(this.manager.db.delete(op.id));
    }
    this.state = 'committed';
    this.committedAt = Date.now();
    return { id: this.id, operations: this.operations.length, results };
  }
  rollback() {
    this.assertActive();
    this.state = 'rolled-back';
    const discarded = this.operations.length;
    this.operations = [];
    return { id: this.id, discarded };
  }
}
export class TransactionManager {
  constructor(db) {
    this.db = db;
    this.counter = 0;
    this.history = [];
  }
  begin() {
    const transaction = new Transaction(this, `txn-${++this.counter}-${hashSeed(String(Date.now() + this.counter)).toString(16)}`);
    this.history.push(transaction);
    return transaction;
  }
  run(callback) {
    const transaction = this.begin();
    try {
      const value = callback(transaction);
      const commit = transaction.commit();
      return { value, commit };
    } catch (error) {
      if (transaction.state === 'active') transaction.rollback();
      throw error;
    }
  }
  stats() {
    const counts = {};
    for (const transaction of this.history) counts[transaction.state] = (counts[transaction.state] || 0) + 1;
    return { total: this.history.length, byState: counts };
  }
}
export function mergeSearchResults(shardResults, k = 10) {
  const merged = [];
  shardResults.forEach((results, shardIndex) => {
    for (const result of results) merged.push({ ...result, shard: result.shard ?? shardIndex });
  });
  merged.sort((a, b) => b.score - a.score || String(a.id).localeCompare(String(b.id)));
  const seen = new Set();
  const deduped = [];
  for (const result of merged) {
    if (seen.has(result.id)) continue;
    seen.add(result.id);
    deduped.push(result);
    if (deduped.length >= k) break;
  }
  return deduped;
}
