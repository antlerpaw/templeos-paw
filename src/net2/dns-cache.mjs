import { DnsError } from './errors.mjs';
import { classToName, rcodeToNumber, typeToName } from './dns-constants.mjs';
import { normalizeName } from './dns-name.mjs';
import { cloneRecord, normalizeRecord } from './dns-record.mjs';

export function cacheKey(name, type = 'A', cls = 'IN') {
  return `${normalizeName(name)}|${typeToName(type)}|${classToName(cls)}`;
}

export class DnsCache {
  constructor(options = {}) {
    this.maxEntries = options.maxEntries ?? 1024;
    if (!Number.isInteger(this.maxEntries) || this.maxEntries < 1) {
      throw new DnsError(`maxEntries must be a positive integer, got ${this.maxEntries}`);
    }
    this.now = options.now ?? (() => Date.now());
    this.maxTtl = options.maxTtl ?? 86400;
    this.minTtl = options.minTtl ?? 0;
    this.negativeTtlCap = options.negativeTtlCap ?? 3600;
    this.entries = new Map();
    this.stats = { hits: 0, misses: 0, negativeHits: 0, evictions: 0, expirations: 0, stores: 0 };
  }

  get size() {
    return this.entries.size;
  }

  clampTtl(ttl) {
    return Math.max(this.minTtl, Math.min(ttl, this.maxTtl));
  }

  storeRecords(name, type, records, cls = 'IN') {
    const normalized = records.map((record) => normalizeRecord(record));
    if (normalized.length === 0) {
      return null;
    }
    const ttl = this.clampTtl(Math.min(...normalized.map((record) => record.ttl)));
    if (ttl <= 0) {
      return null;
    }
    const entry = {
      kind: 'positive',
      name: normalizeName(name),
      type: typeToName(type),
      class: classToName(cls),
      records: normalized,
      storedAt: this.now(),
      expiresAt: this.now() + ttl * 1000,
      ttl,
      rcode: 0,
    };
    this.insert(cacheKey(name, type, cls), entry);
    return entry;
  }

  storeNegative(name, type, rcode, soaRecord = null, cls = 'IN') {
    const rcodeNumber = rcodeToNumber(rcode);
    let ttl = this.negativeTtlCap;
    if (soaRecord) {
      const soa = normalizeRecord(soaRecord);
      if (soa.type === 'SOA') {
        ttl = Math.min(soa.ttl, soa.data.minimum);
      }
    }
    ttl = Math.min(this.clampTtl(ttl), this.negativeTtlCap);
    if (ttl <= 0) {
      return null;
    }
    const entry = {
      kind: 'negative',
      name: normalizeName(name),
      type: typeToName(type),
      class: classToName(cls),
      records: soaRecord ? [normalizeRecord(soaRecord)] : [],
      storedAt: this.now(),
      expiresAt: this.now() + ttl * 1000,
      ttl,
      rcode: rcodeNumber,
    };
    this.insert(cacheKey(name, type, cls), entry);
    return entry;
  }

  storeMessage(message) {
    const question = message.questions?.[0];
    if (!question) {
      return 0;
    }
    let stored = 0;
    const byKey = new Map();
    for (const record of message.answers ?? []) {
      const key = cacheKey(record.name, record.type, record.class);
      if (!byKey.has(key)) {
        byKey.set(key, { name: record.name, type: record.type, class: record.class, records: [] });
      }
      byKey.get(key).records.push(record);
    }
    for (const group of byKey.values()) {
      if (this.storeRecords(group.name, group.type, group.records, group.class)) {
        stored += 1;
      }
    }
    const rcode = rcodeToNumber(message.rcode ?? 0);
    const isNxdomain = rcode === 3;
    const isNodata = rcode === 0 && (message.answers ?? []).length === 0;
    if (isNxdomain || isNodata) {
      const soa = (message.authorities ?? []).find((record) => record.type === 'SOA');
      if (this.storeNegative(question.name, question.type, rcode, soa, question.class)) {
        stored += 1;
      }
    }
    return stored;
  }

  insert(key, entry) {
    if (this.entries.has(key)) {
      this.entries.delete(key);
    }
    this.entries.set(key, entry);
    this.stats.stores += 1;
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      this.entries.delete(oldest);
      this.stats.evictions += 1;
    }
  }

  lookup(name, type = 'A', cls = 'IN') {
    const key = cacheKey(name, type, cls);
    const entry = this.entries.get(key);
    if (!entry) {
      this.stats.misses += 1;
      return null;
    }
    const now = this.now();
    if (now >= entry.expiresAt) {
      this.entries.delete(key);
      this.stats.expirations += 1;
      this.stats.misses += 1;
      return null;
    }
    this.entries.delete(key);
    this.entries.set(key, entry);
    const remainingTtl = Math.max(0, Math.floor((entry.expiresAt - now) / 1000));
    if (entry.kind === 'negative') {
      this.stats.negativeHits += 1;
    } else {
      this.stats.hits += 1;
    }
    return {
      kind: entry.kind,
      name: entry.name,
      type: entry.type,
      class: entry.class,
      rcode: entry.rcode,
      ttl: remainingTtl,
      records: entry.records.map((record) => cloneRecord(record, remainingTtl)),
      expiresAt: entry.expiresAt,
    };
  }

  has(name, type = 'A', cls = 'IN') {
    const key = cacheKey(name, type, cls);
    const entry = this.entries.get(key);
    if (!entry) {
      return false;
    }
    if (this.now() >= entry.expiresAt) {
      this.entries.delete(key);
      this.stats.expirations += 1;
      return false;
    }
    return true;
  }

  invalidate(name, type = null, cls = 'IN') {
    if (type !== null) {
      return this.entries.delete(cacheKey(name, type, cls)) ? 1 : 0;
    }
    const prefix = `${normalizeName(name)}|`;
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
    for (const [key, entry] of [...this.entries.entries()]) {
      if (now >= entry.expiresAt) {
        this.entries.delete(key);
        removed += 1;
        this.stats.expirations += 1;
      }
    }
    return removed;
  }

  clear() {
    const removed = this.entries.size;
    this.entries.clear();
    return removed;
  }

  snapshot() {
    const now = this.now();
    const rows = [];
    for (const entry of this.entries.values()) {
      rows.push({
        name: entry.name,
        type: entry.type,
        class: entry.class,
        kind: entry.kind,
        rcode: entry.rcode,
        remainingTtl: Math.max(0, Math.floor((entry.expiresAt - now) / 1000)),
        recordCount: entry.records.length,
      });
    }
    rows.sort((a, b) => a.name.localeCompare(b.name) || a.type.localeCompare(b.type));
    return rows;
  }

  statsSnapshot() {
    return { ...this.stats, size: this.entries.size, maxEntries: this.maxEntries };
  }
}
