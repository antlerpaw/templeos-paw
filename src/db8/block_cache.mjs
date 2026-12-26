export class BlockCache {
  #capacityBytes;
  #entries = new Map();
  #bytes = 0;
  #hits = 0;
  #misses = 0;
  #evictions = 0;
  #insertions = 0;
  #rejected = 0;
  constructor(capacityBytes = 8 * 1024 * 1024) {
    if (!Number.isFinite(capacityBytes) || capacityBytes < 0) {
      throw new RangeError("cache capacity must be a non-negative number");
    }
    this.#capacityBytes = capacityBytes;
  }
  get capacityBytes() {
    return this.#capacityBytes;
  }
  get bytesUsed() {
    return this.#bytes;
  }
  get size() {
    return this.#entries.size;
  }
  get enabled() {
    return this.#capacityBytes > 0;
  }
  get(key) {
    const entry = this.#entries.get(key);
    if (entry === undefined) {
      this.#misses++;
      return undefined;
    }
    this.#hits++;
    entry.accesses++;
    entry.lastAccess = Date.now();
    this.#entries.delete(key);
    this.#entries.set(key, entry);
    return entry.value;
  }
  peek(key) {
    return this.#entries.get(key)?.value;
  }
  has(key) {
    return this.#entries.has(key);
  }
  put(key, value, chargeBytes) {
    const charge = chargeBytes ?? estimateCharge(value);
    if (!this.enabled || charge > this.#capacityBytes) {
      this.#rejected++;
      return false;
    }
    const existing = this.#entries.get(key);
    if (existing !== undefined) {
      this.#bytes -= existing.charge;
      this.#entries.delete(key);
    }
    while (this.#bytes + charge > this.#capacityBytes && this.#entries.size > 0) {
      this.#evictOldest();
    }
    this.#entries.set(key, {
      value,
      charge,
      accesses: 0,
      insertedAt: Date.now(),
      lastAccess: Date.now(),
    });
    this.#bytes += charge;
    this.#insertions++;
    return true;
  }
  #evictOldest() {
    const oldestKey = this.#entries.keys().next().value;
    if (oldestKey === undefined) return false;
    const entry = this.#entries.get(oldestKey);
    this.#entries.delete(oldestKey);
    this.#bytes -= entry.charge;
    this.#evictions++;
    return true;
  }
  erase(key) {
    const entry = this.#entries.get(key);
    if (entry === undefined) return false;
    this.#entries.delete(key);
    this.#bytes -= entry.charge;
    return true;
  }
  erasePrefix(prefix) {
    let removed = 0;
    for (const key of [...this.#entries.keys()]) {
      if (key.startsWith(prefix) && this.erase(key)) removed++;
    }
    return removed;
  }
  clear() {
    this.#entries.clear();
    this.#bytes = 0;
  }
  prune(targetBytes) {
    let evicted = 0;
    while (this.#bytes > targetBytes && this.#evictOldest()) {
      evicted++;
    }
    return evicted;
  }
  keysOldestFirst() {
    return [...this.#entries.keys()];
  }
  stats() {
    const lookups = this.#hits + this.#misses;
    return {
      capacityBytes: this.#capacityBytes,
      bytesUsed: this.#bytes,
      entries: this.#entries.size,
      hits: this.#hits,
      misses: this.#misses,
      hitRate: lookups === 0 ? 0 : this.#hits / lookups,
      evictions: this.#evictions,
      insertions: this.#insertions,
      rejected: this.#rejected,
    };
  }
  resetStats() {
    this.#hits = 0;
    this.#misses = 0;
    this.#evictions = 0;
    this.#insertions = 0;
    this.#rejected = 0;
  }
}
function estimateCharge(value) {
  if (Buffer.isBuffer(value)) return value.length;
  if (value && typeof value === "object" && Number.isFinite(value.byteLength)) {
    return value.byteLength;
  }
  return 64;
}
export class ShardedBlockCache {
  #shards;
  constructor(capacityBytes, shardCount = 8) {
    this.#shards = Array.from(
      { length: shardCount },
      () => new BlockCache(Math.floor(capacityBytes / shardCount)),
    );
  }
  #shardFor(key) {
    let hash = 0;
    for (let i = 0; i < key.length; i++) {
      hash = (Math.imul(hash, 31) + key.charCodeAt(i)) >>> 0;
    }
    return this.#shards[hash % this.#shards.length];
  }
  get(key) {
    return this.#shardFor(key).get(key);
  }
  put(key, value, chargeBytes) {
    return this.#shardFor(key).put(key, value, chargeBytes);
  }
  erase(key) {
    return this.#shardFor(key).erase(key);
  }
  erasePrefix(prefix) {
    return this.#shards.reduce((sum, shard) => sum + shard.erasePrefix(prefix), 0);
  }
  clear() {
    for (const shard of this.#shards) shard.clear();
  }
  stats() {
    const parts = this.#shards.map((shard) => shard.stats());
    const hits = parts.reduce((sum, part) => sum + part.hits, 0);
    const misses = parts.reduce((sum, part) => sum + part.misses, 0);
    return {
      capacityBytes: parts.reduce((sum, part) => sum + part.capacityBytes, 0),
      bytesUsed: parts.reduce((sum, part) => sum + part.bytesUsed, 0),
      entries: parts.reduce((sum, part) => sum + part.entries, 0),
      hits,
      misses,
      hitRate: hits + misses === 0 ? 0 : hits / (hits + misses),
      evictions: parts.reduce((sum, part) => sum + part.evictions, 0),
      insertions: parts.reduce((sum, part) => sum + part.insertions, 0),
      rejected: parts.reduce((sum, part) => sum + part.rejected, 0),
      shards: parts.length,
    };
  }
}
