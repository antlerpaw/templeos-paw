import { CountMinSketch, RadixTrie, estimateValueSize, cloneValue, encodingOf } from "./structures.mjs";
import { globMatch, defaultRng, clamp } from "./util.mjs";
export const EVICTION_POLICIES = [
  "noeviction", "allkeys-lru", "volatile-lru", "allkeys-lfu", "volatile-lfu",
  "allkeys-random", "volatile-random", "volatile-ttl", "allkeys-tinylfu", "volatile-tinylfu",
];
export class KeyEntry {
  constructor(type, value, now = Date.now()) {
    this.type = type;
    this.value = value;
    this.expireAt = null;
    this.createdAt = now;
    this.lastAccess = now;
    this.accessCount = 0;
    this.lfuCounter = 5;
    this.lfuTime = Math.floor(now / 60000);
    this.version = 1;
    this.dirty = true;
  }
  isExpired(now) { return this.expireAt !== null && this.expireAt <= now; }
  ttlMs(now) { return this.expireAt === null ? -1 : Math.max(0, this.expireAt - now); }
  clone(now = Date.now()) {
    const e = new KeyEntry(this.type, cloneValue(this.type, this.value), now);
    e.expireAt = this.expireAt;
    e.createdAt = this.createdAt;
    e.lfuCounter = this.lfuCounter;
    return e;
  }
  sizeBytes(key) { return 48 + Buffer.byteLength(String(key)) + estimateValueSize(this.type, this.value); }
  encoding() { return encodingOf(this.type, this.value); }
}
export class Database {
  constructor(index, config = {}, hooks = {}) {
    this.index = index;
    this.map = new Map();
    this.expires = new Map();
    this.trie = new RadixTrie();
    this.versions = new Map();
    this.flushVersion = 0;
    this.config = config;
    this.hooks = hooks;
    this.stats = {
      hits: 0, misses: 0, expired: 0, evicted: 0, writes: 0, reads: 0, deletes: 0,
    };
    this.tinyLfu = new CountMinSketch(config.tinyLfuWidth ?? 2048, 4);
    this.memoryBytes = 0;
    this.dirty = 0;
  }
  get size() { return this.map.size; }
  bumpVersion(key) {
    this.versions.set(key, (this.versions.get(key) || 0) + 1);
  }
  versionOf(key) { return this.versions.get(key) || 0; }
  notify(event, key) {
    if (this.hooks.onKeyspace) this.hooks.onKeyspace(this.index, event, key);
  }
  touch(entry, now) {
    entry.lastAccess = now;
    entry.accessCount++;
    const policy = this.config.maxmemoryPolicy || "noeviction";
    if (policy.includes("lfu") && !policy.includes("tinylfu")) this.lfuTouch(entry, now);
    if (policy.includes("lru")) {
      const key = entry._key;
      if (key !== undefined && this.map.get(key) === entry) {
        this.map.delete(key);
        this.map.set(key, entry);
      }
    }
  }
  lfuTouch(entry, now) {
    const minutes = Math.floor(now / 60000);
    const decayTime = this.config.lfuDecayTime ?? 1;
    if (decayTime > 0 && minutes > entry.lfuTime) {
      const periods = Math.floor((minutes - entry.lfuTime) / decayTime);
      entry.lfuCounter = Math.max(0, entry.lfuCounter - periods);
      entry.lfuTime = minutes;
    }
    const logFactor = this.config.lfuLogFactor ?? 10;
    const counter = entry.lfuCounter;
    if (counter < 255) {
      const baseVal = counter - 5;
      const p = 1 / ((baseVal * logFactor) + 1);
      if (baseVal < 0 || defaultRng.nextFloat() < p) entry.lfuCounter++;
    }
  }
  recordAccess(key) { this.tinyLfu.add(String(key)); }
  lookup(key, options = {}) {
    const now = options.now ?? Date.now();
    const entry = this.map.get(key);
    if (!entry) {
      if (!options.silent) { this.stats.misses++; this.stats.reads++; }
      return null;
    }
    if (entry.isExpired(now)) {
      this.deleteRaw(key, "expired");
      this.stats.expired++;
      if (!options.silent) { this.stats.misses++; this.stats.reads++; }
      this.notify("expired", key);
      return null;
    }
    if (!options.silent) { this.stats.hits++; this.stats.reads++; }
    if (options.touch !== false) this.touch(entry, now);
    this.recordAccess(key);
    return entry;
  }
  peek(key, now = Date.now()) { return this.lookup(key, { now, silent: true, touch: false }); }
  set(key, type, value, options = {}) {
    const now = options.now ?? Date.now();
    const existing = this.peek(key, now);
    if (existing) this.memoryBytes -= existing.sizeBytes(key);
    const entry = new KeyEntry(type, value, now);
    entry._key = key;
    if (options.expireAt !== undefined) entry.expireAt = options.expireAt;
    else if (options.keepTtl && existing) entry.expireAt = existing.expireAt;
    this.map.delete(key);
    this.map.set(key, entry);
    if (!existing) this.trie.insert(key);
    if (entry.expireAt !== null) this.expires.set(key, entry.expireAt);
    else this.expires.delete(key);
    this.memoryBytes += entry.sizeBytes(key);
    this.bumpVersion(key);
    this.stats.writes++;
    this.dirty++;
    this.recordAccess(key);
    this.notify(options.event || "set", key);
    this.evictIfNeeded(key, now);
    return entry;
  }
  updateInPlace(key, entry, event = "set") {
    const now = Date.now();
    entry.version++;
    entry.lastAccess = now;
    entry.accessCount++;
    this.bumpVersion(key);
    this.stats.writes++;
    this.dirty++;
    this.recomputeMemory(key, entry);
    this.notify(event, key);
    this.evictIfNeeded(key, now);
  }
  recomputeMemory(key, entry) {
    let total = 0;
    for (const [k, e] of this.map) total += e.sizeBytes(k);
    this.memoryBytes = total;
    void key; void entry;
  }
  deleteRaw(key, reason = "del") {
    const entry = this.map.get(key);
    if (!entry) return false;
    this.memoryBytes -= entry.sizeBytes(key);
    this.map.delete(key);
    this.expires.delete(key);
    this.trie.delete(key);
    this.bumpVersion(key);
    this.stats.deletes++;
    this.dirty++;
    if (reason !== "expired") this.notify("del", key);
    return true;
  }
  delete(key, now = Date.now()) {
    if (!this.peek(key, now)) return false;
    return this.deleteRaw(key);
  }
  exists(key, now = Date.now()) { return this.peek(key, now) !== null; }
  typeOf(key, now = Date.now()) {
    const e = this.peek(key, now);
    return e ? e.type : "none";
  }
  setExpire(key, expireAt, options = {}) {
    const now = options.now ?? Date.now();
    const entry = this.peek(key, now);
    if (!entry) return 0;
    const current = entry.expireAt;
    if (options.nx && current !== null) return 0;
    if (options.xx && current === null) return 0;
    if (options.gt && (current === null || expireAt <= current)) return 0;
    if (options.lt && current !== null && expireAt >= current) return 0;
    if (expireAt <= now) {
      this.deleteRaw(key, "expired");
      this.stats.expired++;
      this.notify("expired", key);
      return 1;
    }
    entry.expireAt = expireAt;
    this.expires.set(key, expireAt);
    this.bumpVersion(key);
    this.dirty++;
    this.notify("expire", key);
    return 1;
  }
  persist(key, now = Date.now()) {
    const entry = this.peek(key, now);
    if (!entry || entry.expireAt === null) return 0;
    entry.expireAt = null;
    this.expires.delete(key);
    this.bumpVersion(key);
    this.dirty++;
    this.notify("persist", key);
    return 1;
  }
  ttl(key, now = Date.now(), ms = false) {
    const entry = this.peek(key, now);
    if (!entry) return -2;
    if (entry.expireAt === null) return -1;
    const remain = entry.expireAt - now;
    return ms ? remain : Math.floor((remain + 500) / 1000);
  }
  expireTime(key, now = Date.now(), ms = false) {
    const entry = this.peek(key, now);
    if (!entry) return -2;
    if (entry.expireAt === null) return -1;
    return ms ? entry.expireAt : Math.floor(entry.expireAt / 1000);
  }
  flush() {
    const n = this.map.size;
    this.map.clear();
    this.expires.clear();
    this.trie.clear();
    this.memoryBytes = 0;
    this.flushVersion++;
    this.dirty++;
    this.notify("flushdb", null);
    return n;
  }
  keys(pattern = "*", now = Date.now()) {
    const out = [];
    for (const key of [...this.map.keys()]) {
      if (!this.peek(key, now)) continue;
      if (globMatch(pattern, key)) out.push(key);
    }
    return out;
  }
  keysWithPrefix(prefix, limit = -1, now = Date.now()) {
    return this.trie.keysWithPrefix(prefix, limit * 2 > 0 ? limit * 2 : -1)
      .filter((k) => this.peek(k, now))
      .slice(0, limit >= 0 ? limit : undefined);
  }
  scan(cursor, options = {}) {
    const now = options.now ?? Date.now();
    const count = clamp(options.count ?? 10, 1, 100000);
    const pattern = options.match ?? "*";
    const type = options.type ?? null;
    const allKeys = [...this.map.keys()];
    let idx = Number(cursor) || 0;
    if (idx < 0) idx = 0;
    const out = [];
    let scanned = 0;
    while (idx < allKeys.length && scanned < count) {
      const key = allKeys[idx++];
      scanned++;
      const entry = this.peek(key, now);
      if (!entry) continue;
      if (!globMatch(pattern, key)) continue;
      if (type && entry.type !== type) continue;
      out.push(key);
    }
    const nextCursor = idx >= allKeys.length ? 0 : idx;
    return { cursor: nextCursor, keys: out };
  }
  randomKey(now = Date.now()) {
    const keys = [...this.map.keys()].filter((k) => this.peek(k, now));
    if (keys.length === 0) return null;
    return defaultRng.pick(keys);
  }
  rename(from, to, nx = false, now = Date.now()) {
    const entry = this.peek(from, now);
    if (!entry) return null;
    if (from === to) return true;
    if (nx && this.peek(to, now)) return false;
    this.deleteRaw(to);
    this.map.delete(from);
    this.expires.delete(from);
    this.trie.delete(from);
    entry._key = to;
    this.map.set(to, entry);
    this.trie.insert(to);
    if (entry.expireAt !== null) this.expires.set(to, entry.expireAt);
    this.bumpVersion(from);
    this.bumpVersion(to);
    this.dirty++;
    this.notify("rename_from", from);
    this.notify("rename_to", to);
    return true;
  }
  copyKey(from, to, targetDb = this, replace = false, now = Date.now()) {
    const entry = this.peek(from, now);
    if (!entry) return 0;
    if (targetDb.peek(to, now) && !replace) return 0;
    const cloned = entry.clone(now);
    cloned._key = to;
    targetDb.set(to, cloned.type, cloned.value, { now, expireAt: cloned.expireAt, event: "copy_to" });
    return 1;
  }
  moveKey(key, targetDb, now = Date.now()) {
    const entry = this.peek(key, now);
    if (!entry) return 0;
    if (targetDb.peek(key, now)) return 0;
    const cloned = entry.clone(now);
    targetDb.set(key, cloned.type, cloned.value, { now, expireAt: cloned.expireAt });
    this.deleteRaw(key);
    return 1;
  }
  activeExpireCycle(now = Date.now(), sampleSize = 20, maxRounds = 16) {
    let expiredTotal = 0;
    for (let round = 0; round < maxRounds; round++) {
      if (this.expires.size === 0) break;
      const keys = [...this.expires.keys()];
      const sample = defaultRng.sample(keys, Math.min(sampleSize, keys.length));
      let expired = 0;
      for (const key of sample) {
        const entry = this.map.get(key);
        if (entry && entry.isExpired(now)) {
          this.deleteRaw(key, "expired");
          this.stats.expired++;
          expired++;
          this.notify("expired", key);
        } else if (!entry) {
          this.expires.delete(key);
        }
      }
      expiredTotal += expired;
      if (sample.length === 0 || expired / sample.length <= 0.25) break;
    }
    return expiredTotal;
  }
  overLimit() {
    const maxmemory = this.config.maxmemory ?? 0;
    const maxKeys = this.config.maxKeys ?? 0;
    if (maxKeys > 0 && this.map.size > maxKeys) return true;
    if (maxmemory > 0 && this.memoryBytes > maxmemory) return true;
    return false;
  }
  evictIfNeeded(protectedKey = null, now = Date.now()) {
    const policy = this.config.maxmemoryPolicy || "noeviction";
    if (policy === "noeviction") return 0;
    let evicted = 0;
    let guard = 0;
    while (this.overLimit() && guard++ < 100000) {
      const victim = this.pickVictim(policy, protectedKey, now);
      if (victim === null) break;
      this.deleteRaw(victim, "evicted");
      this.stats.evicted++;
      evicted++;
      this.notify("evicted", victim);
    }
    return evicted;
  }
  candidateKeys(policy, now) {
    const volatileOnly = policy.startsWith("volatile");
    const keys = [];
    for (const [key, entry] of this.map) {
      if (entry.isExpired(now)) continue;
      if (volatileOnly && entry.expireAt === null) continue;
      keys.push(key);
    }
    return keys;
  }
  pickVictim(policy, protectedKey, now) {
    const candidates = this.candidateKeys(policy, now).filter((k) => k !== protectedKey);
    if (candidates.length === 0) return null;
    const sampleSize = clamp(this.config.maxmemorySamples ?? 5, 1, 64);
    const sample = defaultRng.sample(candidates, Math.min(sampleSize, candidates.length));
    if (policy.endsWith("random")) return defaultRng.pick(candidates);
    if (policy === "volatile-ttl") {
      let best = sample[0];
      let bestTtl = Infinity;
      for (const key of sample) {
        const ttl = this.map.get(key).expireAt ?? Infinity;
        if (ttl < bestTtl) { bestTtl = ttl; best = key; }
      }
      return best;
    }
    if (policy.endsWith("lru")) {
      if (sampleSize >= candidates.length) return candidates[0];
      let best = sample[0];
      let bestIdle = -1;
      for (const key of sample) {
        const idle = now - this.map.get(key).lastAccess;
        if (idle > bestIdle) { bestIdle = idle; best = key; }
      }
      return best;
    }
    if (policy.endsWith("tinylfu")) {
      let best = sample[0];
      let bestFreq = Infinity;
      let bestIdle = -1;
      for (const key of sample) {
        const freq = this.tinyLfu.estimate(key);
        const idle = now - this.map.get(key).lastAccess;
        if (freq < bestFreq || (freq === bestFreq && idle > bestIdle)) {
          best = key; bestFreq = freq; bestIdle = idle;
        }
      }
      return best;
    }
    let best = sample[0];
    let bestCounter = Infinity;
    let bestIdle = -1;
    for (const key of sample) {
      const entry = this.map.get(key);
      const idle = now - entry.lastAccess;
      if (entry.lfuCounter < bestCounter || (entry.lfuCounter === bestCounter && idle > bestIdle)) {
        best = key; bestCounter = entry.lfuCounter; bestIdle = idle;
      }
    }
    return best;
  }
  admissionCheck(newKey, victimKey) {
    const newFreq = this.tinyLfu.estimate(newKey);
    const victimFreq = this.tinyLfu.estimate(victimKey);
    return newFreq > victimFreq;
  }
  memoryUsage(key, now = Date.now()) {
    const entry = this.peek(key, now);
    if (!entry) return null;
    return entry.sizeBytes(key);
  }
  objectInfo(key, now = Date.now()) {
    const entry = this.peek(key, now);
    if (!entry) return null;
    return {
      encoding: entry.encoding(),
      refcount: 1,
      idletime: Math.max(0, Math.floor((now - entry.lastAccess) / 1000)),
      freq: entry.lfuCounter,
      accessCount: entry.accessCount,
      createdAt: entry.createdAt,
      type: entry.type,
    };
  }
  keyspaceInfo(now = Date.now()) {
    let expires = 0;
    let totalTtl = 0;
    for (const entry of this.map.values()) {
      if (entry.expireAt !== null && entry.expireAt > now) {
        expires++;
        totalTtl += entry.expireAt - now;
      }
    }
    return {
      keys: this.size,
      expires,
      avgTtl: expires ? Math.floor(totalTtl / expires) : 0,
      memoryBytes: this.memoryBytes,
    };
  }
  typeCounts(now = Date.now()) {
    const counts = {};
    for (const [key, entry] of this.map) {
      if (entry.isExpired(now)) continue;
      void key;
      counts[entry.type] = (counts[entry.type] || 0) + 1;
    }
    return counts;
  }
  biggestKeys(limit = 10, now = Date.now()) {
    const rows = [];
    for (const [key, entry] of this.map) {
      if (entry.isExpired(now)) continue;
      rows.push({ key, type: entry.type, bytes: entry.sizeBytes(key) });
    }
    rows.sort((a, b) => b.bytes - a.bytes);
    return rows.slice(0, limit);
  }
  exportEntries(now = Date.now()) {
    const out = [];
    for (const [key, entry] of this.map) {
      if (entry.isExpired(now)) continue;
      out.push({ key, type: entry.type, value: entry.value, expireAt: entry.expireAt });
    }
    return out;
  }
  importEntries(entries, now = Date.now()) {
    let n = 0;
    for (const item of entries) {
      if (item.expireAt !== null && item.expireAt !== undefined && item.expireAt <= now) continue;
      this.set(item.key, item.type, item.value, { now, expireAt: item.expireAt ?? null });
      n++;
    }
    return n;
  }
}
export class Keyspace {
  constructor(dbCount = 16, config = {}, hooks = {}) {
    this.dbCount = dbCount;
    this.config = config;
    this.dbs = Array.from({ length: dbCount }, (_, i) => new Database(i, config, hooks));
  }
  db(index) {
    if (!Number.isInteger(index) || index < 0 || index >= this.dbCount) return null;
    return this.dbs[index];
  }
  totalKeys() { return this.dbs.reduce((sum, d) => sum + d.size, 0); }
  totalMemory() { return this.dbs.reduce((sum, d) => sum + d.memoryBytes, 0); }
  flushAll() {
    let n = 0;
    for (const d of this.dbs) n += d.flush();
    return n;
  }
  activeExpireAll(now = Date.now()) {
    let n = 0;
    for (const d of this.dbs) n += d.activeExpireCycle(now);
    return n;
  }
  aggregateStats() {
    const total = { hits: 0, misses: 0, expired: 0, evicted: 0, writes: 0, reads: 0, deletes: 0 };
    for (const d of this.dbs) for (const k of Object.keys(total)) total[k] += d.stats[k];
    return total;
  }
  findKey(key, now = Date.now()) {
    for (const d of this.dbs) if (d.exists(key, now)) return d.index;
    return -1;
  }
  updateConfig(patch) {
    Object.assign(this.config, patch);
    for (const d of this.dbs) d.config = this.config;
  }
}
