import { fnv1a, SeededRandom } from './util.mjs';

export const EvictionPolicy = Object.freeze({
  NoEviction: 'noeviction',
  AllKeysLru: 'allkeys-lru',
  VolatileLru: 'volatile-lru',
  AllKeysLfu: 'allkeys-lfu',
  VolatileLfu: 'volatile-lfu',
  AllKeysRandom: 'allkeys-random',
  VolatileRandom: 'volatile-random',
  VolatileTtl: 'volatile-ttl',
  AllKeysTinyLfu: 'allkeys-tinylfu',
  AllKeysS4Lru: 'allkeys-s4lru',
});
export function normalizePolicy(name) {
  const text = String(name || 'noeviction').toLowerCase();
  const known = Object.values(EvictionPolicy);
  if (!known.includes(text)) throw new Error(`unknown eviction policy: ${name}`);
  return text;
}
export function policyNeedsTtl(policy) {
  return policy.startsWith('volatile-');
}
export class LruList {
  constructor() {
    this.nodes = new Map();
    this.head = null;
    this.tail = null;
  }
  get size() { return this.nodes.size; }
  has(key) { return this.nodes.has(key); }
  touch(key) {
    const node = this.nodes.get(key);
    if (!node) { this.add(key); return; }
    this.detach(node);
    this.attachHead(node);
  }
  add(key) {
    if (this.nodes.has(key)) { this.touch(key); return; }
    const node = { key, prev: null, next: null };
    this.nodes.set(key, node);
    this.attachHead(node);
  }
  remove(key) {
    const node = this.nodes.get(key);
    if (!node) return false;
    this.detach(node);
    this.nodes.delete(key);
    return true;
  }
  detach(node) {
    if (node.prev) node.prev.next = node.next; else this.head = node.next;
    if (node.next) node.next.prev = node.prev; else this.tail = node.prev;
    node.prev = null;
    node.next = null;
  }
  attachHead(node) {
    node.next = this.head;
    node.prev = null;
    if (this.head) this.head.prev = node;
    this.head = node;
    if (!this.tail) this.tail = node;
  }
  evictOldest() {
    if (!this.tail) return null;
    const key = this.tail.key;
    this.remove(key);
    return key;
  }
  peekOldest() { return this.tail ? this.tail.key : null; }
  peekNewest() { return this.head ? this.head.key : null; }
  keysOldestFirst() {
    const out = [];
    let node = this.tail;
    while (node) { out.push(node.key); node = node.prev; }
    return out;
  }
  keysNewestFirst() {
    const out = [];
    let node = this.head;
    while (node) { out.push(node.key); node = node.next; }
    return out;
  }
  clear() {
    this.nodes.clear();
    this.head = null;
    this.tail = null;
  }
}
export class CountMinSketch {
  constructor({ width = 4096, depth = 4, sampleSize = 10 * 4096 } = {}) {
    this.width = width;
    this.depth = depth;
    this.sampleSize = sampleSize;
    this.counters = new Uint8Array(width * depth);
    this.total = 0;
    this.resets = 0;
  }
  hashFor(key, row) {
    return fnv1a(`${row}:${key}`, 0x811c9dc5 ^ (row * 0x9e3779b9)) % this.width;
  }
  increment(key, amount = 1) {
    for (let row = 0; row < this.depth; row += 1) {
      const idx = row * this.width + this.hashFor(key, row);
      this.counters[idx] = Math.min(15, this.counters[idx] + amount);
    }
    this.total += amount;
    if (this.total >= this.sampleSize) this.halve();
  }
  estimate(key) {
    let min = Infinity;
    for (let row = 0; row < this.depth; row += 1) {
      const idx = row * this.width + this.hashFor(key, row);
      if (this.counters[idx] < min) min = this.counters[idx];
    }
    return min === Infinity ? 0 : min;
  }
  halve() {
    for (let i = 0; i < this.counters.length; i += 1) {
      this.counters[i] = this.counters[i] >> 1;
    }
    this.total = Math.floor(this.total / 2);
    this.resets += 1;
  }
  clear() {
    this.counters.fill(0);
    this.total = 0;
  }
  merge(other) {
    if (other.width !== this.width || other.depth !== this.depth) {
      throw new Error('cannot merge sketches with different dimensions');
    }
    for (let i = 0; i < this.counters.length; i += 1) {
      this.counters[i] = Math.min(15, this.counters[i] + other.counters[i]);
    }
    this.total += other.total;
  }
}
export class TinyLfuAdmission {
  constructor({ sketch = new CountMinSketch(), windowRatio = 0.01 } = {}) {
    this.sketch = sketch;
    this.windowRatio = windowRatio;
    this.admitted = 0;
    this.rejected = 0;
    this.random = new SeededRandom(424242);
  }
  recordAccess(key) { this.sketch.increment(key); }
  estimate(key) { return this.sketch.estimate(key); }
  admit(candidateKey, victimKey) {
    if (victimKey === null || victimKey === undefined) {
      this.admitted += 1;
      return true;
    }
    const candidateFreq = this.estimate(candidateKey);
    const victimFreq = this.estimate(victimKey);
    if (candidateFreq > victimFreq) {
      this.admitted += 1;
      return true;
    }
    if (candidateFreq === victimFreq && this.random.float() < 0.5) {
      this.admitted += 1;
      return true;
    }
    this.rejected += 1;
    return false;
  }
  stats() {
    return {
      admitted: this.admitted,
      rejected: this.rejected,
      sketchResets: this.sketch.resets,
      sketchTotal: this.sketch.total,
    };
  }
}
export class S4Lru {
  constructor({ levels = 4, capacityPerLevel = 1024 } = {}) {
    this.levels = [];
    this.capacityPerLevel = capacityPerLevel;
    for (let i = 0; i < levels; i += 1) this.levels.push(new LruList());
    this.location = new Map();
    this.promotions = 0;
    this.demotions = 0;
    this.evictions = 0;
  }
  get size() { return this.location.size; }
  levelOf(key) {
    return this.location.has(key) ? this.location.get(key) : -1;
  }
  access(key) {
    const level = this.levelOf(key);
    if (level === -1) {
      this.insertAt(0, key);
      return this.enforceCapacity();
    }
    if (level === this.levels.length - 1) {
      this.levels[level].touch(key);
      return [];
    }
    this.levels[level].remove(key);
    this.insertAt(level + 1, key);
    this.promotions += 1;
    return this.enforceCapacity();
  }
  insertAt(level, key) {
    this.levels[level].add(key);
    this.location.set(key, level);
  }
  remove(key) {
    const level = this.levelOf(key);
    if (level === -1) return false;
    this.levels[level].remove(key);
    this.location.delete(key);
    return true;
  }
  enforceCapacity() {
    const evicted = [];
    for (let level = this.levels.length - 1; level > 0; level -= 1) {
      while (this.levels[level].size > this.capacityPerLevel) {
        const demoted = this.levels[level].evictOldest();
        if (demoted === null) break;
        this.location.delete(demoted);
        this.insertAt(level - 1, demoted);
        this.demotions += 1;
      }
    }
    while (this.levels[0].size > this.capacityPerLevel) {
      const victim = this.levels[0].evictOldest();
      if (victim === null) break;
      this.location.delete(victim);
      this.evictions += 1;
      evicted.push(victim);
    }
    return evicted;
  }
  peekVictim() {
    return this.levels[0].peekOldest();
  }
  levelSizes() {
    return this.levels.map((level) => level.size);
  }
  clear() {
    for (const level of this.levels) level.clear();
    this.location.clear();
  }
  stats() {
    return {
      size: this.size,
      levelSizes: this.levelSizes(),
      promotions: this.promotions,
      demotions: this.demotions,
      evictions: this.evictions,
    };
  }
}
export class LfuTracker {
  constructor({ decayMs = 60000, counterMax = 255 } = {}) {
    this.entries = new Map();
    this.decayMs = decayMs;
    this.counterMax = counterMax;
    this.random = new SeededRandom(987654);
  }
  touch(key, now) {
    let entry = this.entries.get(key);
    if (!entry) {
      entry = { counter: 5, lastDecay: now, lastAccess: now };
      this.entries.set(key, entry);
      return entry.counter;
    }
    this.applyDecay(entry, now);
    const probability = 1 / ((entry.counter - 5) * 10 + 1);
    if (entry.counter < this.counterMax && this.random.float() < Math.max(probability, 0.01)) {
      entry.counter += 1;
    }
    entry.lastAccess = now;
    return entry.counter;
  }
  applyDecay(entry, now) {
    if (this.decayMs <= 0) return;
    const periods = Math.floor((now - entry.lastDecay) / this.decayMs);
    if (periods > 0) {
      entry.counter = Math.max(0, entry.counter - periods);
      entry.lastDecay = now;
    }
  }
  frequency(key, now) {
    const entry = this.entries.get(key);
    if (!entry) return 0;
    this.applyDecay(entry, now);
    return entry.counter;
  }
  remove(key) { return this.entries.delete(key); }
  clear() { this.entries.clear(); }
  coldest(keys, now) {
    let victim = null;
    let victimFreq = Infinity;
    let victimAccess = Infinity;
    for (const key of keys) {
      const freq = this.frequency(key, now);
      const entry = this.entries.get(key);
      const access = entry ? entry.lastAccess : 0;
      if (freq < victimFreq || (freq === victimFreq && access < victimAccess)) {
        victim = key;
        victimFreq = freq;
        victimAccess = access;
      }
    }
    return victim;
  }
}
export class EvictionEngine {
  constructor({ policy = 'noeviction', maxMemory = 0, sampleSize = 5, seed = 13579 } = {}) {
    this.policy = normalizePolicy(policy);
    this.maxMemory = maxMemory;
    this.sampleSize = Math.max(1, sampleSize);
    this.random = new SeededRandom(seed);
    this.lru = new LruList();
    this.lfu = new LfuTracker();
    this.tinyLfu = new TinyLfuAdmission();
    this.s4lru = new S4Lru({ capacityPerLevel: 100000 });
    this.evictedKeys = 0;
    this.evictionAttempts = 0;
    this.lastEvicted = [];
  }
  configure({ policy, maxMemory, sampleSize } = {}) {
    if (policy !== undefined) this.policy = normalizePolicy(policy);
    if (maxMemory !== undefined) this.maxMemory = Math.max(0, Math.floor(maxMemory));
    if (sampleSize !== undefined) this.sampleSize = Math.max(1, Math.floor(sampleSize));
    return this.describe();
  }
  describe() {
    return {
      policy: this.policy,
      maxMemory: this.maxMemory,
      sampleSize: this.sampleSize,
      evictedKeys: this.evictedKeys,
      tinyLfu: this.tinyLfu.stats(),
      s4lru: this.s4lru.stats(),
    };
  }
  onInsert(key, now) {
    this.lru.add(key);
    this.lfu.touch(key, now);
    this.tinyLfu.recordAccess(key);
    this.s4lru.access(key);
  }
  onAccess(key, now) {
    this.lru.touch(key);
    this.lfu.touch(key, now);
    this.tinyLfu.recordAccess(key);
    this.s4lru.access(key);
  }
  onRemove(key) {
    this.lru.remove(key);
    this.lfu.remove(key);
    this.s4lru.remove(key);
  }
  onClear() {
    this.lru.clear();
    this.lfu.clear();
    this.s4lru.clear();
    this.tinyLfu.sketch.clear();
  }
  needsEviction(usedMemory) {
    return this.maxMemory > 0 && usedMemory > this.maxMemory && this.policy !== 'noeviction';
  }
  isOverLimit(usedMemory) {
    return this.maxMemory > 0 && usedMemory > this.maxMemory;
  }
  candidateKeys(entries, { excludeKey = null } = {}) {
    const needsTtl = policyNeedsTtl(this.policy);
    const keys = [];
    for (const [key, entry] of entries) {
      if (key === excludeKey) continue;
      if (needsTtl && entry.expireAt === null) continue;
      keys.push(key);
    }
    return keys;
  }
  sampleCandidates(entries, excludeKey) {
    const keys = this.candidateKeys(entries, { excludeKey });
    if (keys.length <= this.sampleSize) return keys;
    return this.random.sample(keys, this.sampleSize);
  }
  pickVictim(entries, now, { excludeKey = null } = {}) {
    this.evictionAttempts += 1;
    const policy = this.policy;
    if (policy === 'noeviction') return null;
    if (policy === 'allkeys-s4lru') {
      let victim = this.s4lru.peekVictim();
      if (victim === excludeKey) {
        const oldest = this.s4lru.levels[0].keysOldestFirst();
        victim = oldest.find((key) => key !== excludeKey) ?? null;
      }
      if (victim !== null && entries.has(victim)) return victim;
    }
    const sampled = this.sampleCandidates(entries, excludeKey);
    if (sampled.length === 0) return null;
    if (policy.endsWith('-random')) return this.random.pick(sampled);
    if (policy === 'volatile-ttl') {
      let victim = null;
      let soonest = Infinity;
      for (const key of sampled) {
        const expireAt = entries.get(key).expireAt;
        if (expireAt !== null && expireAt < soonest) {
          soonest = expireAt;
          victim = key;
        }
      }
      return victim;
    }
    if (policy.endsWith('-lfu') || policy === 'allkeys-tinylfu') {
      if (policy === 'allkeys-tinylfu') {
        let victim = null;
        let lowest = Infinity;
        for (const key of sampled) {
          const freq = this.tinyLfu.estimate(key);
          if (freq < lowest) { lowest = freq; victim = key; }
        }
        return victim;
      }
      return this.lfu.coldest(sampled, now);
    }
    let victim = null;
    let oldestAccess = Infinity;
    let longestIdle = -1;
    for (const key of sampled) {
      const entry = entries.get(key);
      const idle = now - entry.lastAccessAt;
      if (idle > longestIdle || (idle === longestIdle && entry.lastAccessAt < oldestAccess)) {
        longestIdle = idle;
        oldestAccess = entry.lastAccessAt;
        victim = key;
      }
    }
    return victim;
  }
  admitNewKey(candidateKey, entries, now) {
    if (this.policy !== 'allkeys-tinylfu') return true;
    const victim = this.pickVictim(entries, now, { excludeKey: candidateKey });
    return this.tinyLfu.admit(candidateKey, victim);
  }
  noteEvicted(key) {
    this.evictedKeys += 1;
    this.lastEvicted.push(key);
    if (this.lastEvicted.length > 64) this.lastEvicted.shift();
    this.onRemove(key);
  }
  idleTimeMs(entry, now) {
    return Math.max(0, now - entry.lastAccessAt);
  }
  frequencyOf(key, now) {
    if (this.policy === 'allkeys-tinylfu') return this.tinyLfu.estimate(key);
    return this.lfu.frequency(key, now);
  }
}
