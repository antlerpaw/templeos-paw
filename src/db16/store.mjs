import { EvictionEngine } from './eviction.mjs';
import { Deque, GeoIndex, HyperLogLog, SortedSet, estimateHashBytes, estimateSetTypeBytes } from './types.mjs';
import { StreamData } from './stream.mjs';
import { MinHeap, SeededRandom, estimateStringBytes, globMatch } from './util.mjs';
import { OomError, WrongTypeError } from './errors.mjs';

export const ValueType = Object.freeze({
  String: 'string', Hash: 'hash', List: 'list', Set: 'set', ZSet: 'zset',
  Stream: 'stream', Hll: 'hll', Geo: 'geo', None: 'none',
});
export function emptyValueFor(type) {
  switch (type) {
    case ValueType.String: return '';
    case ValueType.Hash: return new Map();
    case ValueType.List: return new Deque();
    case ValueType.Set: return new Set();
    case ValueType.ZSet: return new SortedSet();
    case ValueType.Stream: return new StreamData();
    case ValueType.Hll: return new HyperLogLog();
    case ValueType.Geo: return new GeoIndex();
    default: throw new Error(`unknown value type ${type}`);
  }
}
export function cloneValue(type, value) {
  switch (type) {
    case ValueType.String: return value;
    case ValueType.Hash: return new Map(value);
    case ValueType.List: return value.clone();
    case ValueType.Set: return new Set(value);
    case ValueType.ZSet: return value.clone();
    case ValueType.Stream: return value.clone();
    case ValueType.Hll: return value.clone();
    case ValueType.Geo: return value.clone();
    default: throw new Error(`cannot clone type ${type}`);
  }
}
export function valueSize(type, value) {
  switch (type) {
    case ValueType.String: return value.length;
    case ValueType.Hash: return value.size;
    case ValueType.List: return value.length;
    case ValueType.Set: return value.size;
    case ValueType.ZSet: return value.size;
    case ValueType.Stream: return value.length;
    case ValueType.Hll: return value.estimate();
    case ValueType.Geo: return value.size;
    default: return 0;
  }
}
export function estimateValueBytes(type, value) {
  switch (type) {
    case ValueType.String: return estimateStringBytes(value);
    case ValueType.Hash: return estimateHashBytes(value);
    case ValueType.List: return value.estimateBytes();
    case ValueType.Set: return estimateSetTypeBytes(value);
    case ValueType.ZSet: return value.estimateBytes();
    case ValueType.Stream: return value.estimateBytes();
    case ValueType.Hll: return value.estimateBytes();
    case ValueType.Geo: return value.estimateBytes();
    default: return 0;
  }
}
export function encodingFor(type, value) {
  switch (type) {
    case ValueType.String: {
      if (/^[+-]?[0-9]+$/.test(value) && value.length <= 20) return 'int';
      return value.length <= 44 ? 'embstr' : 'raw';
    }
    case ValueType.Hash: return value.size <= 128 ? 'listpack' : 'hashtable';
    case ValueType.List: return value.length <= 128 ? 'listpack' : 'quicklist';
    case ValueType.Set: {
      if (value.size <= 128 && [...value].every((m) => /^[+-]?[0-9]+$/.test(m))) return 'intset';
      return value.size <= 128 ? 'listpack' : 'hashtable';
    }
    case ValueType.ZSet: return value.size <= 128 ? 'listpack' : 'skiplist';
    case ValueType.Stream: return 'stream';
    case ValueType.Hll: return 'sparse';
    case ValueType.Geo: return value.size <= 128 ? 'listpack' : 'skiplist';
    default: return 'unknown';
  }
}
let globalVersion = 1;
export class CacheStore {
  constructor({
    clock = () => Date.now(),
    maxMemory = 0,
    evictionPolicy = 'noeviction',
    evictionSampleSize = 5,
    seed = 20261227,
    databases = 16,
  } = {}) {
    this.clock = clock;
    this.databases = [];
    for (let i = 0; i < databases; i += 1) {
      this.databases.push({ entries: new Map(), expiryHeap: new MinHeap((a, b) => a.expireAt - b.expireAt) });
    }
    this.eviction = new EvictionEngine({
      policy: evictionPolicy, maxMemory, sampleSize: evictionSampleSize, seed,
    });
    this.random = new SeededRandom(seed);
    this.stats = {
      keyspaceHits: 0, keyspaceMisses: 0, expiredKeys: 0, evictedKeys: 0,
      totalWrites: 0, totalReads: 0, totalDeletes: 0,
    };
    this.listeners = new Set();
    this.dirtyCounter = 0;
    this.startedAt = this.clock();
    this.usedMemoryCache = 0;
    this.memoryDirty = true;
  }
  now() { return this.clock(); }
  db(index = 0) {
    if (index < 0 || index >= this.databases.length) throw new Error(`DB index is out of range: ${index}`);
    return this.databases[index];
  }
  onChange(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  emitChange(event) {
    this.dirtyCounter += 1;
    this.memoryDirty = true;
    for (const listener of this.listeners) listener(event);
  }
  isExpired(entry, now = this.now()) {
    return entry.expireAt !== null && entry.expireAt <= now;
  }
  lookup(dbIndex, key, { touch = true, countStats = true } = {}) {
    const db = this.db(dbIndex);
    const entry = db.entries.get(key);
    if (!entry) {
      if (countStats) { this.stats.keyspaceMisses += 1; this.stats.totalReads += 1; }
      return null;
    }
    const now = this.now();
    if (this.isExpired(entry, now)) {
      this.deleteEntry(dbIndex, key, 'expired');
      if (countStats) { this.stats.keyspaceMisses += 1; this.stats.totalReads += 1; }
      return null;
    }
    if (countStats) { this.stats.keyspaceHits += 1; this.stats.totalReads += 1; }
    if (touch) {
      entry.lastAccessAt = now;
      entry.accessCount += 1;
      this.eviction.onAccess(`${dbIndex}:${key}`, now);
    }
    return entry;
  }
  peek(dbIndex, key) {
    const entry = this.db(dbIndex).entries.get(key);
    if (!entry) return null;
    if (this.isExpired(entry)) {
      this.deleteEntry(dbIndex, key, 'expired');
      return null;
    }
    return entry;
  }
  requireType(dbIndex, key, expected, options = {}) {
    const entry = this.lookup(dbIndex, key, options);
    if (!entry) return null;
    if (entry.type !== expected) throw new WrongTypeError(entry.type);
    return entry;
  }
  ensureType(dbIndex, key, type, { create = true } = {}) {
    const existing = this.lookup(dbIndex, key, { countStats: false });
    if (existing) {
      if (existing.type !== type) throw new WrongTypeError(existing.type);
      return { entry: existing, created: false };
    }
    if (!create) return { entry: null, created: false };
    const entry = this.createEntry(dbIndex, key, type, emptyValueFor(type));
    return { entry, created: true };
  }
  createEntry(dbIndex, key, type, value, expireAt = null) {
    this.enforceMemoryBeforeWrite(dbIndex, key);
    const now = this.now();
    const entry = {
      key, type, value, expireAt,
      createdAt: now, lastAccessAt: now, accessCount: 1,
      version: globalVersion++,
    };
    const db = this.db(dbIndex);
    db.entries.set(key, entry);
    if (expireAt !== null) db.expiryHeap.push({ key, expireAt, version: entry.version });
    this.eviction.onInsert(`${dbIndex}:${key}`, now);
    this.stats.totalWrites += 1;
    this.emitChange({ kind: 'set', db: dbIndex, key, type, entry });
    return entry;
  }
  replaceEntry(dbIndex, key, type, value, expireAt = null) {
    const existing = this.peek(dbIndex, key);
    if (!existing) return this.createEntry(dbIndex, key, type, value, expireAt);
    const now = this.now();
    existing.type = type;
    existing.value = value;
    existing.expireAt = expireAt;
    existing.lastAccessAt = now;
    existing.accessCount += 1;
    existing.version = globalVersion++;
    if (expireAt !== null) {
      this.db(dbIndex).expiryHeap.push({ key, expireAt, version: existing.version });
    }
    this.eviction.onAccess(`${dbIndex}:${key}`, now);
    this.stats.totalWrites += 1;
    this.emitChange({ kind: 'set', db: dbIndex, key, type, entry: existing });
    return existing;
  }
  markDirty(dbIndex, key, kind = 'write') {
    const entry = this.peek(dbIndex, key);
    if (!entry) return;
    entry.version = globalVersion++;
    entry.lastAccessAt = this.now();
    this.stats.totalWrites += 1;
    this.emitChange({ kind, db: dbIndex, key, type: entry.type, entry });
    this.maybeEvict(dbIndex, key);
  }
  deleteEntry(dbIndex, key, reason = 'deleted') {
    const db = this.db(dbIndex);
    const entry = db.entries.get(key);
    if (!entry) return false;
    db.entries.delete(key);
    this.eviction.onRemove(`${dbIndex}:${key}`);
    if (reason === 'expired') this.stats.expiredKeys += 1;
    if (reason === 'evicted') {
      this.stats.evictedKeys += 1;
      this.eviction.noteEvicted(`${dbIndex}:${key}`);
    }
    this.stats.totalDeletes += 1;
    this.emitChange({ kind: reason, db: dbIndex, key, type: entry.type, entry: null });
    return true;
  }
  deleteIfEmpty(dbIndex, key) {
    const entry = this.peek(dbIndex, key);
    if (!entry) return false;
    if (entry.type === ValueType.String || entry.type === ValueType.Hll) return false;
    if (entry.type === ValueType.Stream) return false;
    if (valueSize(entry.type, entry.value) === 0) {
      this.deleteEntry(dbIndex, key, 'deleted');
      return true;
    }
    return false;
  }
  setExpire(dbIndex, key, expireAt) {
    const entry = this.peek(dbIndex, key);
    if (!entry) return false;
    if (expireAt <= this.now()) {
      this.deleteEntry(dbIndex, key, 'expired');
      return true;
    }
    entry.expireAt = expireAt;
    entry.version = globalVersion++;
    this.db(dbIndex).expiryHeap.push({ key, expireAt, version: entry.version });
    this.emitChange({ kind: 'expire', db: dbIndex, key, type: entry.type, entry });
    return true;
  }
  clearExpire(dbIndex, key) {
    const entry = this.peek(dbIndex, key);
    if (!entry || entry.expireAt === null) return false;
    entry.expireAt = null;
    entry.version = globalVersion++;
    this.emitChange({ kind: 'persist', db: dbIndex, key, type: entry.type, entry });
    return true;
  }
  ttlMs(dbIndex, key) {
    const entry = this.peek(dbIndex, key);
    if (!entry) return -2;
    if (entry.expireAt === null) return -1;
    return Math.max(0, entry.expireAt - this.now());
  }
  versionOf(dbIndex, key) {
    const entry = this.peek(dbIndex, key);
    return entry ? entry.version : 0;
  }
  usedMemory() {
    if (!this.memoryDirty) return this.usedMemoryCache;
    let total = 1024;
    for (const db of this.databases) {
      for (const [key, entry] of db.entries) {
        total += 64 + estimateStringBytes(key) + estimateValueBytes(entry.type, entry.value);
        if (entry.expireAt !== null) total += 16;
      }
    }
    this.usedMemoryCache = total;
    this.memoryDirty = false;
    return total;
  }
  entryMemory(dbIndex, key) {
    const entry = this.peek(dbIndex, key);
    if (!entry) return null;
    return 64 + estimateStringBytes(key) + estimateValueBytes(entry.type, entry.value)
      + (entry.expireAt !== null ? 16 : 0);
  }
  enforceMemoryBeforeWrite(dbIndex, key) {
    const used = this.usedMemory();
    if (!this.eviction.isOverLimit(used)) return;
    if (this.eviction.policy === 'noeviction') throw new OomError();
    this.maybeEvict(dbIndex, key);
    if (this.eviction.isOverLimit(this.usedMemory())) {
      const candidates = this.eviction.candidateKeys(this.db(dbIndex).entries, { excludeKey: key });
      if (candidates.length === 0) throw new OomError();
    }
  }
  maybeEvict(dbIndex, excludeKey = null) {
    let evicted = 0;
    let guard = 0;
    while (this.eviction.needsEviction(this.usedMemory()) && guard < 100000) {
      guard += 1;
      const db = this.db(dbIndex);
      const victim = this.eviction.pickVictim(db.entries, this.now(), { excludeKey });
      if (victim === null) break;
      if (!this.deleteEntry(dbIndex, victim, 'evicted')) break;
      evicted += 1;
      this.memoryDirty = true;
    }
    return evicted;
  }
  activeExpireCycle({ maxChecks = 20, dbIndex = null } = {}) {
    const now = this.now();
    let checked = 0;
    let expired = 0;
    const indexes = dbIndex === null ? this.databases.map((_, i) => i) : [dbIndex];
    for (const index of indexes) {
      const db = this.db(index);
      while (db.expiryHeap.size > 0 && checked < maxChecks * indexes.length) {
        const top = db.expiryHeap.peek();
        if (top.expireAt > now) break;
        db.expiryHeap.pop();
        checked += 1;
        const entry = db.entries.get(top.key);
        if (!entry || entry.expireAt !== top.expireAt) continue;
        if (this.deleteEntry(index, top.key, 'expired')) expired += 1;
      }
      const withTtl = [...db.entries.values()].filter((entry) => entry.expireAt !== null);
      if (withTtl.length > 0 && expired === 0) {
        const sample = this.random.sample(withTtl, Math.min(maxChecks, withTtl.length));
        for (const entry of sample) {
          checked += 1;
          if (this.isExpired(entry, now) && this.deleteEntry(index, entry.key, 'expired')) {
            expired += 1;
          }
        }
      }
    }
    return { checked, expired };
  }
  keysMatching(dbIndex, pattern = '*', type = null) {
    const now = this.now();
    const out = [];
    for (const [key, entry] of this.db(dbIndex).entries) {
      if (this.isExpired(entry, now)) continue;
      if (type !== null && entry.type !== type) continue;
      if (globMatch(pattern, key)) out.push(key);
    }
    return out;
  }
  scan(dbIndex, cursor, { pattern = '*', count = 10, type = null } = {}) {
    const allKeys = [...this.db(dbIndex).entries.keys()];
    const start = allKeys.length === 0 ? 0 : cursor % (allKeys.length + 1);
    const now = this.now();
    const matched = [];
    let idx = start;
    let examined = 0;
    const examineLimit = Math.max(1, count) * 10;
    while (idx < allKeys.length && examined < examineLimit) {
      const key = allKeys[idx];
      idx += 1;
      examined += 1;
      const entry = this.db(dbIndex).entries.get(key);
      if (!entry || this.isExpired(entry, now)) continue;
      if (type !== null && entry.type !== type) continue;
      if (globMatch(pattern, key)) matched.push(key);
      if (count > 0 && matched.length >= count) break;
    }
    const nextCursor = idx >= allKeys.length ? 0 : idx;
    return { cursor: nextCursor, keys: matched };
  }
  randomKey(dbIndex) {
    const keys = this.keysMatching(dbIndex, '*');
    if (keys.length === 0) return null;
    return this.random.pick(keys);
  }
  flushDb(dbIndex) {
    const db = this.db(dbIndex);
    const count = db.entries.size;
    for (const key of db.entries.keys()) this.eviction.onRemove(`${dbIndex}:${key}`);
    db.entries.clear();
    db.expiryHeap.clear();
    this.emitChange({ kind: 'flushdb', db: dbIndex, key: null, type: null, entry: null });
    return count;
  }
  flushAll() {
    let total = 0;
    for (let i = 0; i < this.databases.length; i += 1) total += this.flushDb(i);
    this.eviction.onClear();
    return total;
  }
  dbSize(dbIndex) {
    this.activeExpireCycle({ dbIndex, maxChecks: 100 });
    return this.db(dbIndex).entries.size;
  }
  keyspaceStats() {
    const now = this.now();
    return this.databases.map((db, index) => {
      let expires = 0;
      let totalTtl = 0;
      for (const entry of db.entries.values()) {
        if (entry.expireAt !== null) {
          expires += 1;
          totalTtl += Math.max(0, entry.expireAt - now);
        }
      }
      return {
        db: index,
        keys: db.entries.size,
        expires,
        avgTtlMs: expires > 0 ? Math.round(totalTtl / expires) : 0,
      };
    }).filter((row) => row.keys > 0);
  }
  typeCounts(dbIndex = 0) {
    const counts = {};
    for (const entry of this.db(dbIndex).entries.values()) {
      counts[entry.type] = (counts[entry.type] || 0) + 1;
    }
    return counts;
  }
  hitRatio() {
    const total = this.stats.keyspaceHits + this.stats.keyspaceMisses;
    return total === 0 ? 1 : this.stats.keyspaceHits / total;
  }
  snapshotEntries() {
    const now = this.now();
    const out = [];
    this.databases.forEach((db, dbIndex) => {
      for (const [key, entry] of db.entries) {
        if (this.isExpired(entry, now)) continue;
        out.push({
          db: dbIndex, key, type: entry.type,
          value: cloneValue(entry.type, entry.value),
          expireAt: entry.expireAt,
        });
      }
    });
    return out;
  }
  restoreEntries(records, { flush = true } = {}) {
    if (flush) this.flushAll();
    let restored = 0;
    for (const record of records) {
      if (record.expireAt !== null && record.expireAt <= this.now()) continue;
      this.createEntry(record.db, record.key, record.type, cloneValue(record.type, record.value), record.expireAt);
      restored += 1;
    }
    return restored;
  }
  objectInfo(dbIndex, key) {
    const entry = this.peek(dbIndex, key);
    if (!entry) return null;
    const now = this.now();
    return {
      encoding: encodingFor(entry.type, entry.value),
      refcount: 1,
      idleTimeSeconds: Math.floor(Math.max(0, now - entry.lastAccessAt) / 1000),
      freq: this.eviction.frequencyOf(`${dbIndex}:${key}`, now),
      type: entry.type,
      size: valueSize(entry.type, entry.value),
      memoryBytes: this.entryMemory(dbIndex, key),
      version: entry.version,
      accessCount: entry.accessCount,
    };
  }
}
