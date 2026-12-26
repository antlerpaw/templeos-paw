import { CacheError } from "./errors.js";
import { computeIntegrity, verifyIntegrity, assertIntegrity } from "./integrity.js";

export function cacheKey(name, version) { return `${name}@${version}`; }

export class PackageCache {
  constructor(options = {}) {
    this.maxEntries = options.maxEntries ?? 512;
    this.maxBytes = options.maxBytes ?? 256 * 1024 * 1024;
    this.ttlMs = options.ttlMs ?? null;
    this.clock = options.clock ?? (() => Date.now());
    this.entries = new Map();
    this.totalBytes = 0;
    this.counters = { hits: 0, misses: 0, puts: 0, evictions: 0, expirations: 0, integrityFailures: 0 };
  }

  put(name, version, data, options = {}) {
    const buffer = toBuffer(data);
    const integrity = options.integrity ?? computeIntegrity(buffer, options.algorithm ?? "sha512");
    if (options.integrity && !verifyIntegrity(buffer, integrity)) {
      this.counters.integrityFailures += 1;
      throw new CacheError(`Refusing to cache ${name}@${version}: integrity mismatch`, { name, version });
    }
    const key = cacheKey(name, version);
    const existing = this.entries.get(key);
    if (existing) {
      this.totalBytes -= existing.size;
      this.entries.delete(key);
    }
    if (buffer.length > this.maxBytes) {
      throw new CacheError(
        `${name}@${version} is ${buffer.length} bytes, larger than the whole cache (${this.maxBytes})`,
        { name, version, size: buffer.length },
      );
    }
    const now = this.clock();
    const entry = {
      name,
      version: String(version),
      data: buffer,
      integrity,
      size: buffer.length,
      storedAt: now,
      lastAccessAt: now,
      accessCount: 0,
      expiresAt: this.ttlMs ? now + this.ttlMs : null,
      metadata: structuredClone(options.metadata ?? {}),
    };
    this.entries.set(key, entry);
    this.totalBytes += entry.size;
    this.counters.puts += 1;
    this.#evictIfNeeded(key);
    return this.#publicEntry(entry);
  }

  get(name, version, options = {}) {
    const key = cacheKey(name, version);
    const entry = this.entries.get(key);
    if (!entry) {
      this.counters.misses += 1;
      return null;
    }
    if (this.#expired(entry)) {
      this.#remove(key);
      this.counters.expirations += 1;
      this.counters.misses += 1;
      return null;
    }
    if (options.verify !== false) {
      try {
        assertIntegrity(entry.data, entry.integrity, key);
      } catch (error) {
        this.counters.integrityFailures += 1;
        this.#remove(key);
        if (options.throwOnCorrupt) throw error;
        this.counters.misses += 1;
        return null;
      }
    }
    entry.lastAccessAt = this.clock();
    entry.accessCount += 1;
    this.entries.delete(key);
    this.entries.set(key, entry);
    this.counters.hits += 1;
    return options.asBuffer ? Buffer.from(entry.data) : entry.data.toString("utf8");
  }

  has(name, version) {
    const entry = this.entries.get(cacheKey(name, version));
    if (!entry) return false;
    if (this.#expired(entry)) {
      this.#remove(cacheKey(name, version));
      this.counters.expirations += 1;
      return false;
    }
    return true;
  }

  peek(name, version) {
    const entry = this.entries.get(cacheKey(name, version));
    if (!entry || this.#expired(entry)) return null;
    return this.#publicEntry(entry);
  }

  delete(name, version) { return this.#remove(cacheKey(name, version)); }

  invalidate(name, version) {
    if (version !== undefined) return this.delete(name, version) ? 1 : 0;
    let removed = 0;
    for (const key of [...this.entries.keys()]) {
      if (this.entries.get(key).name === name) {
        this.#remove(key);
        removed += 1;
      }
    }
    return removed;
  }

  clear() {
    const count = this.entries.size;
    this.entries.clear();
    this.totalBytes = 0;
    return count;
  }

  prune(options = {}) {
    const now = this.clock();
    const maxAge = options.maxAgeMs ?? this.ttlMs;
    let removed = 0;
    let freed = 0;
    for (const [key, entry] of [...this.entries]) {
      const tooOld = maxAge !== null && maxAge !== undefined && now - entry.storedAt > maxAge;
      const idleTooLong = options.maxIdleMs !== undefined && now - entry.lastAccessAt > options.maxIdleMs;
      if (tooOld || idleTooLong || this.#expired(entry)) {
        freed += entry.size;
        this.#remove(key);
        removed += 1;
      }
    }
    if (options.maxBytes !== undefined) {
      while (this.totalBytes > options.maxBytes && this.entries.size) {
        const oldestKey = this.entries.keys().next().value;
        freed += this.entries.get(oldestKey).size;
        this.#remove(oldestKey);
        removed += 1;
        this.counters.evictions += 1;
      }
    }
    return { removed, freedBytes: freed, remaining: this.entries.size };
  }

  verifyAll() {
    const corrupt = [];
    for (const [key, entry] of this.entries) {
      if (!verifyIntegrity(entry.data, entry.integrity)) corrupt.push(key);
    }
    return { ok: corrupt.length === 0, corrupt, checked: this.entries.size };
  }

  keys() { return [...this.entries.keys()]; }

  list() {
    return [...this.entries.values()]
      .map((entry) => this.#publicEntry(entry))
      .sort((a, b) => `${a.name}@${a.version}`.localeCompare(`${b.name}@${b.version}`));
  }

  stats() {
    const lookups = this.counters.hits + this.counters.misses;
    return {
      entries: this.entries.size,
      totalBytes: this.totalBytes,
      maxEntries: this.maxEntries,
      maxBytes: this.maxBytes,
      utilization: this.maxBytes ? this.totalBytes / this.maxBytes : 0,
      hitRate: lookups ? this.counters.hits / lookups : 0,
      ...this.counters,
    };
  }

  serialize() {
    return {
      format: "templeos-paw-cache",
      version: 1,
      entries: [...this.entries.values()].map((entry) => ({
        name: entry.name,
        version: entry.version,
        integrity: entry.integrity,
        size: entry.size,
        storedAt: entry.storedAt,
        dataBase64: entry.data.toString("base64"),
        metadata: entry.metadata,
      })),
    };
  }

  static deserialize(json, options = {}) {
    if (!json || json.format !== "templeos-paw-cache") {
      throw new CacheError("Invalid cache serialization format");
    }
    const cache = new PackageCache(options);
    for (const entry of json.entries ?? []) {
      cache.put(entry.name, entry.version, Buffer.from(entry.dataBase64, "base64"), {
        integrity: entry.integrity,
        metadata: entry.metadata,
      });
    }
    return cache;
  }

  async fetchThrough(name, version, fetcher, options = {}) {
    const cached = this.get(name, version, { asBuffer: true });
    if (cached) return { data: cached, fromCache: true };
    const fetched = await fetcher(name, version);
    const data = fetched?.data ?? fetched;
    const integrity = fetched?.integrity ?? options.integrity;
    this.put(name, version, data, { integrity, metadata: options.metadata });
    return { data: toBuffer(data), fromCache: false };
  }

  #expired(entry) {
    return entry.expiresAt !== null && this.clock() > entry.expiresAt;
  }

  #remove(key) {
    const entry = this.entries.get(key);
    if (!entry) return false;
    this.totalBytes -= entry.size;
    this.entries.delete(key);
    return true;
  }

  #evictIfNeeded(protectedKey) {
    while (this.entries.size > this.maxEntries || this.totalBytes > this.maxBytes) {
      let victimKey = null;
      for (const key of this.entries.keys()) {
        if (key !== protectedKey) { victimKey = key; break; }
      }
      if (!victimKey) break;
      this.#remove(victimKey);
      this.counters.evictions += 1;
    }
  }

  #publicEntry(entry) {
    return {
      name: entry.name,
      version: entry.version,
      integrity: entry.integrity,
      size: entry.size,
      storedAt: entry.storedAt,
      lastAccessAt: entry.lastAccessAt,
      accessCount: entry.accessCount,
      metadata: structuredClone(entry.metadata),
    };
  }
}

function toBuffer(data) {
  if (Buffer.isBuffer(data)) return Buffer.from(data);
  if (data instanceof Uint8Array) return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  if (typeof data === "string") return Buffer.from(data, "utf8");
  if (data === null || data === undefined) return Buffer.alloc(0);
  return Buffer.from(JSON.stringify(data), "utf8");
}

export function contentAddress(data, algorithm = "sha512") {
  return computeIntegrity(data, algorithm);
}
