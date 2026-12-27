import { normalizeName } from './names.mjs';
import { cloneRecord, normalizeRecord } from './records.mjs';
export class DnsCache {
  constructor(options = {}) {
    this.maxEntries = options.maxEntries ?? 10000;
    this.maxTtl = options.maxTtl ?? 86400;
    this.minTtl = options.minTtl ?? 0;
    this.negativeMaxTtl = options.negativeMaxTtl ?? 3600;
    this.serveStaleSeconds = options.serveStaleSeconds ?? 0;
    this.now = options.now ?? (() => Date.now());
    this.entries = new Map();
    this.stats = {
      hits: 0,
      misses: 0,
      negativeHits: 0,
      staleHits: 0,
      stores: 0,
      evictions: 0,
      expirations: 0,
    };
  }
  key(name, type, cls = 'IN') {
    return `${normalizeName(name).toLowerCase()}|${String(cls).toUpperCase()}|${String(type).toUpperCase()}`;
  }
  clampTtl(ttl, negative = false) {
    const cap = negative ? this.negativeMaxTtl : this.maxTtl;
    return Math.max(this.minTtl, Math.min(cap, Math.floor(ttl ?? 0)));
  }
  storeRecords(records, options = {}) {
    const grouped = new Map();
    for (const record of records) {
      const normalized = normalizeRecord(record);
      if (normalized.type === 'OPT') continue;
      const key = this.key(normalized.name, normalized.type, normalized.class);
      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key).push(normalized);
    }
    let stored = 0;
    for (const [key, rrset] of grouped) {
      const ttl = this.clampTtl(Math.min(...rrset.map((record) => record.ttl ?? 0)));
      if (ttl <= 0 && !options.allowZeroTtl) continue;
      this.setEntry(key, {
        kind: 'positive',
        records: rrset.map(cloneRecord),
        storedAt: this.now(),
        ttl,
        expiresAt: this.now() + ttl * 1000,
      });
      stored += rrset.length;
    }
    return stored;
  }
  storeMessage(message) {
    let stored = 0;
    stored += this.storeRecords(message.answers ?? []);
    stored += this.storeRecords(message.authorities ?? []);
    stored += this.storeRecords(message.additionals ?? []);
    const question = message.questions?.[0];
    if (question && (message.rcode === 3 || this.isNodata(message))) {
      const soa = (message.authorities ?? []).find((record) => record.type === 'SOA');
      const negativeTtl = soa
        ? Math.min(soa.ttl ?? 3600, soa.rdata.minimum ?? 3600)
        : 300;
      this.storeNegative(question.name, question.type, {
        rcode: message.rcode ?? 0,
        ttl: negativeTtl,
        soa: soa ? cloneRecord(soa) : null,
        class: question.class,
      });
    }
    return stored;
  }
  isNodata(message) {
    return message.rcode === 0
      && (message.answers ?? []).length === 0
      && (message.authorities ?? []).some((record) => record.type === 'SOA');
  }
  storeNegative(name, type, options = {}) {
    const ttl = this.clampTtl(options.ttl ?? 300, true);
    if (ttl <= 0) return false;
    const key = this.key(name, type, options.class ?? 'IN');
    this.setEntry(key, {
      kind: 'negative',
      rcode: options.rcode ?? 3,
      soa: options.soa ?? null,
      records: [],
      storedAt: this.now(),
      ttl,
      expiresAt: this.now() + ttl * 1000,
    });
    return true;
  }
  setEntry(key, entry) {
    if (this.entries.has(key)) this.entries.delete(key);
    this.entries.set(key, entry);
    this.stats.stores += 1;
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      this.entries.delete(oldest);
      this.stats.evictions += 1;
    }
  }
  lookup(name, type, cls = 'IN') {
    const key = this.key(name, type, cls);
    const entry = this.entries.get(key);
    if (!entry) {
      this.stats.misses += 1;
      return null;
    }
    const now = this.now();
    const ageSeconds = Math.floor((now - entry.storedAt) / 1000);
    const remaining = entry.ttl - ageSeconds;
    if (remaining <= 0) {
      const staleUntil = entry.expiresAt + this.serveStaleSeconds * 1000;
      if (this.serveStaleSeconds > 0 && now <= staleUntil && entry.kind === 'positive') {
        this.stats.staleHits += 1;
        this.touch(key, entry);
        return {
          kind: 'positive',
          stale: true,
          ttl: 0,
          age: ageSeconds,
          records: entry.records.map((record) => ({ ...cloneRecord(record), ttl: 0 })),
        };
      }
      this.entries.delete(key);
      this.stats.expirations += 1;
      this.stats.misses += 1;
      return null;
    }
    this.touch(key, entry);
    if (entry.kind === 'negative') {
      this.stats.negativeHits += 1;
      return {
        kind: 'negative',
        stale: false,
        rcode: entry.rcode,
        ttl: remaining,
        age: ageSeconds,
        soa: entry.soa ? { ...cloneRecord(entry.soa), ttl: remaining } : null,
        records: [],
      };
    }
    this.stats.hits += 1;
    return {
      kind: 'positive',
      stale: false,
      ttl: remaining,
      age: ageSeconds,
      records: entry.records.map((record) => ({ ...cloneRecord(record), ttl: remaining })),
    };
  }
  touch(key, entry) {
    this.entries.delete(key);
    this.entries.set(key, entry);
  }
  has(name, type, cls = 'IN') {
    return this.lookup(name, type, cls) !== null;
  }
  delete(name, type, cls = 'IN') {
    return this.entries.delete(this.key(name, type, cls));
  }
  flush() {
    const count = this.entries.size;
    this.entries.clear();
    return count;
  }
  flushName(name) {
    const prefix = `${normalizeName(name).toLowerCase()}|`;
    let removed = 0;
    for (const key of [...this.entries.keys()]) {
      if (key.startsWith(prefix)) {
        this.entries.delete(key);
        removed += 1;
      }
    }
    return removed;
  }
  prune() {
    const now = this.now();
    let removed = 0;
    for (const [key, entry] of [...this.entries]) {
      const staleUntil = entry.expiresAt + this.serveStaleSeconds * 1000;
      if (now > staleUntil) {
        this.entries.delete(key);
        removed += 1;
      }
    }
    this.stats.expirations += removed;
    return removed;
  }
  size() {
    return this.entries.size;
  }
  dump() {
    const now = this.now();
    return [...this.entries.entries()].map(([key, entry]) => ({
      key,
      kind: entry.kind,
      ttl: Math.max(0, entry.ttl - Math.floor((now - entry.storedAt) / 1000)),
      records: entry.records.map(cloneRecord),
      rcode: entry.rcode ?? 0,
    }));
  }
  snapshotStats() {
    const lookups = this.stats.hits + this.stats.misses + this.stats.negativeHits + this.stats.staleHits;
    return {
      ...this.stats,
      size: this.entries.size,
      hitRate: lookups === 0 ? 0 : (this.stats.hits + this.stats.negativeHits) / lookups,
    };
  }
}
export class PrefetchCache extends DnsCache {
  constructor(options = {}) {
    super(options);
    this.prefetchThreshold = options.prefetchThreshold ?? 0.1;
    this.popularity = new Map();
  }
  lookup(name, type, cls = 'IN') {
    const key = this.key(name, type, cls);
    this.popularity.set(key, (this.popularity.get(key) ?? 0) + 1);
    const result = super.lookup(name, type, cls);
    if (result && result.kind === 'positive' && !result.stale) {
      const entry = this.entries.get(key);
      if (entry && result.ttl <= entry.ttl * this.prefetchThreshold) {
        result.shouldPrefetch = true;
      }
    }
    return result;
  }
  popular(limit = 10) {
    return [...this.popularity.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, limit)
      .map(([key, count]) => ({ key, count }));
  }
}
export function cacheKeyForQuestion(question) {
  return `${normalizeName(question.name).toLowerCase()}|${question.class}|${question.type}`;
}
