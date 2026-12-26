import { EventBus } from "./ecs.mjs";
import { hashString } from "./math.mjs";
export const AssetTypes = {
  IMAGE: "image",
  AUDIO: "audio",
  JSON: "json",
  TEXT: "text",
  TILEMAP: "tilemap",
  ATLAS: "atlas",
  FONT: "font",
  BINARY: "binary",
};
export function inferAssetType(url) {
  const lower = url.split("?")[0].toLowerCase();
  if (/\.(png|jpg|jpeg|gif|webp|bmp|svg)$/.test(lower)) return AssetTypes.IMAGE;
  if (/\.(mp3|ogg|wav|flac|m4a)$/.test(lower)) return AssetTypes.AUDIO;
  if (/\.json$/.test(lower)) return AssetTypes.JSON;
  if (/\.(txt|md|csv)$/.test(lower)) return AssetTypes.TEXT;
  if (/\.(tmj|tmx)$/.test(lower)) return AssetTypes.TILEMAP;
  if (/\.(ttf|otf|woff|woff2)$/.test(lower)) return AssetTypes.FONT;
  return AssetTypes.BINARY;
}
export class AssetManifest {
  constructor(entries = []) {
    this.entries = new Map();
    for (const entry of entries) this.add(entry);
  }
  add(entry) {
    if (!entry.key) throw new Error("asset entry needs key");
    if (!entry.url) throw new Error(`asset ${entry.key} needs url`);
    if (this.entries.has(entry.key)) throw new Error(`duplicate asset key: ${entry.key}`);
    const normalized = {
      key: entry.key,
      url: entry.url,
      type: entry.type ?? inferAssetType(entry.url),
      size: entry.size ?? null,
      hash: entry.hash ?? null,
      group: entry.group ?? "default",
      dependencies: [...(entry.dependencies ?? [])],
      meta: { ...(entry.meta ?? {}) },
    };
    this.entries.set(entry.key, normalized);
    return normalized;
  }
  get(key) { return this.entries.get(key) ?? null; }
  has(key) { return this.entries.has(key); }
  keys() { return [...this.entries.keys()]; }
  byGroup(group) {
    return [...this.entries.values()].filter((e) => e.group === group);
  }
  byType(type) {
    return [...this.entries.values()].filter((e) => e.type === type);
  }
  totalSize() {
    let total = 0;
    let unknown = 0;
    for (const entry of this.entries.values()) {
      if (entry.size === null) unknown += 1;
      else total += entry.size;
    }
    return { total, unknown };
  }
  resolveOrder(keys = null) {
    const wanted = keys ?? this.keys();
    const visited = new Set();
    const visiting = new Set();
    const order = [];
    const visit = (key) => {
      if (visited.has(key)) return;
      if (visiting.has(key)) throw new Error(`asset dependency cycle at ${key}`);
      const entry = this.entries.get(key);
      if (!entry) throw new Error(`unknown asset: ${key}`);
      visiting.add(key);
      for (const dep of entry.dependencies) visit(dep);
      visiting.delete(key);
      visited.add(key);
      order.push(entry);
    };
    for (const key of wanted) visit(key);
    return order;
  }
  validate() {
    const errors = [];
    for (const entry of this.entries.values()) {
      for (const dep of entry.dependencies) {
        if (!this.entries.has(dep)) errors.push(`${entry.key} depends on missing ${dep}`);
      }
      if (entry.size !== null && entry.size < 0) errors.push(`${entry.key} has negative size`);
    }
    try {
      this.resolveOrder();
    } catch (err) {
      errors.push(err.message);
    }
    return errors;
  }
  serialize() {
    return { entries: [...this.entries.values()].map((e) => ({ ...e, dependencies: [...e.dependencies] })) };
  }
  static deserialize(data) {
    return new AssetManifest(data.entries ?? []);
  }
  static fromObject(obj) {
    const entries = Object.entries(obj).map(([key, value]) => (
      typeof value === "string" ? { key, url: value } : { key, ...value }
    ));
    return new AssetManifest(entries);
  }
}
export class AssetCache {
  constructor(options = {}) {
    this.maxEntries = options.maxEntries ?? 256;
    this.maxBytes = options.maxBytes ?? Infinity;
    this.entries = new Map();
    this.totalBytes = 0;
    this.hits = 0;
    this.misses = 0;
  }
  estimateSize(value, declaredSize = null) {
    if (declaredSize !== null) return declaredSize;
    if (typeof value === "string") return value.length * 2;
    if (value instanceof ArrayBuffer) return value.byteLength;
    if (ArrayBuffer.isView(value)) return value.byteLength;
    try {
      return JSON.stringify(value)?.length ?? 0;
    } catch {
      return 0;
    }
  }
  get(key) {
    const entry = this.entries.get(key);
    if (!entry) {
      this.misses += 1;
      return undefined;
    }
    this.hits += 1;
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }
  has(key) { return this.entries.has(key); }
  set(key, value, declaredSize = null) {
    if (this.entries.has(key)) {
      this.totalBytes -= this.entries.get(key).size;
      this.entries.delete(key);
    }
    const size = this.estimateSize(value, declaredSize);
    this.entries.set(key, { value, size });
    this.totalBytes += size;
    this.evict();
    return value;
  }
  evict() {
    while (this.entries.size > this.maxEntries || this.totalBytes > this.maxBytes) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      this.totalBytes -= this.entries.get(oldestKey).size;
      this.entries.delete(oldestKey);
    }
  }
  delete(key) {
    const entry = this.entries.get(key);
    if (!entry) return false;
    this.totalBytes -= entry.size;
    this.entries.delete(key);
    return true;
  }
  clear() {
    this.entries.clear();
    this.totalBytes = 0;
  }
  stats() {
    return {
      entries: this.entries.size,
      totalBytes: this.totalBytes,
      hits: this.hits,
      misses: this.misses,
      hitRate: this.hits + this.misses === 0 ? 0 : this.hits / (this.hits + this.misses),
    };
  }
}
export class AssetLoader {
  constructor(options = {}) {
    this.manifest = options.manifest ?? new AssetManifest();
    this.cache = options.cache ?? new AssetCache();
    this.fetchers = new Map();
    this.events = new EventBus();
    this.concurrency = options.concurrency ?? 4;
    this.retries = options.retries ?? 2;
    this.retryDelayMs = options.retryDelayMs ?? 0;
    this.inFlight = new Map();
    this.loaded = new Set();
    this.failed = new Map();
    this.registerDefaultFetchers();
  }
  registerDefaultFetchers() {
    this.registerFetcher(AssetTypes.JSON, async (entry, fetchImpl) => {
      const res = await fetchImpl(entry.url);
      if (typeof res === "string") return JSON.parse(res);
      if (res && typeof res.json === "function") return res.json();
      return res;
    });
    this.registerFetcher(AssetTypes.TEXT, async (entry, fetchImpl) => {
      const res = await fetchImpl(entry.url);
      if (typeof res === "string") return res;
      if (res && typeof res.text === "function") return res.text();
      return String(res);
    });
    const passthrough = async (entry, fetchImpl) => fetchImpl(entry.url);
    this.registerFetcher(AssetTypes.IMAGE, passthrough);
    this.registerFetcher(AssetTypes.AUDIO, passthrough);
    this.registerFetcher(AssetTypes.BINARY, passthrough);
    this.registerFetcher(AssetTypes.FONT, passthrough);
    this.registerFetcher(AssetTypes.TILEMAP, this.fetchers.get(AssetTypes.JSON));
    this.registerFetcher(AssetTypes.ATLAS, this.fetchers.get(AssetTypes.JSON));
  }
  registerFetcher(type, fn) {
    this.fetchers.set(type, fn);
  }
  async loadOne(key, fetchImpl) {
    if (this.cache.has(key)) return this.cache.get(key);
    if (this.inFlight.has(key)) return this.inFlight.get(key);
    const entry = this.manifest.get(key);
    if (!entry) throw new Error(`unknown asset: ${key}`);
    const fetcher = this.fetchers.get(entry.type);
    if (!fetcher) throw new Error(`no fetcher for asset type: ${entry.type}`);
    const promise = (async () => {
      for (const dep of entry.dependencies) await this.loadOne(dep, fetchImpl);
      let lastError = null;
      for (let attempt = 0; attempt <= this.retries; attempt++) {
        try {
          const value = await fetcher(entry, fetchImpl, this);
          if (entry.hash && typeof value === "string") {
            const actual = hashString(value).toString(16);
            if (actual !== entry.hash) throw new Error(`hash mismatch for ${key}`);
          }
          this.cache.set(key, value, entry.size);
          this.loaded.add(key);
          this.failed.delete(key);
          this.events.emit("asset:loaded", { key, entry });
          return value;
        } catch (err) {
          lastError = err;
          if (attempt < this.retries && this.retryDelayMs > 0) {
            await new Promise((resolve) => setTimeout(resolve, this.retryDelayMs * (attempt + 1)));
          }
        }
      }
      this.failed.set(key, lastError);
      this.events.emit("asset:failed", { key, entry, error: lastError });
      throw lastError;
    })();
    this.inFlight.set(key, promise);
    try {
      return await promise;
    } finally {
      this.inFlight.delete(key);
    }
  }
  async load(keys, fetchImpl, onProgress = null) {
    const order = this.manifest.resolveOrder(keys);
    const total = order.length;
    let done = 0;
    const results = new Map();
    const queue = [...order];
    const workers = [];
    const worker = async () => {
      while (queue.length > 0) {
        const entry = queue.shift();
        const value = await this.loadOne(entry.key, fetchImpl);
        results.set(entry.key, value);
        done += 1;
        if (onProgress) onProgress({ done, total, ratio: total === 0 ? 1 : done / total, key: entry.key });
        this.events.emit("asset:progress", { done, total, key: entry.key });
      }
    };
    const workerCount = Math.max(1, Math.min(this.concurrency, total || 1));
    for (let i = 0; i < workerCount; i++) workers.push(worker());
    await Promise.all(workers);
    return results;
  }
  async loadGroup(group, fetchImpl, onProgress = null) {
    const keys = this.manifest.byGroup(group).map((e) => e.key);
    return this.load(keys, fetchImpl, onProgress);
  }
  async loadAll(fetchImpl, onProgress = null) {
    return this.load(null, fetchImpl, onProgress);
  }
  get(key) {
    if (!this.cache.has(key)) throw new Error(`asset not loaded: ${key}`);
    return this.cache.get(key);
  }
  getOrNull(key) {
    return this.cache.has(key) ? this.cache.get(key) : null;
  }
  isLoaded(key) { return this.cache.has(key); }
  progress(keys = null) {
    const wanted = keys ?? this.manifest.keys();
    if (wanted.length === 0) return 1;
    let done = 0;
    for (const key of wanted) if (this.cache.has(key)) done += 1;
    return done / wanted.length;
  }
  unload(key) {
    this.loaded.delete(key);
    return this.cache.delete(key);
  }
  unloadGroup(group) {
    let count = 0;
    for (const entry of this.manifest.byGroup(group)) {
      if (this.unload(entry.key)) count += 1;
    }
    return count;
  }
}
export function makeMemoryFetcher(files) {
  const map = files instanceof Map ? files : new Map(Object.entries(files));
  return async (url) => {
    if (!map.has(url)) throw new Error(`memory fetcher missing: ${url}`);
    return map.get(url);
  };
}
export class ResourceHandle {
  constructor(loader, key) {
    this.loader = loader;
    this.key = key;
    this.refCount = 0;
  }
  acquire() {
    this.refCount += 1;
    return this.loader.get(this.key);
  }
  release() {
    this.refCount = Math.max(0, this.refCount - 1);
    if (this.refCount === 0) this.loader.unload(this.key);
    return this.refCount;
  }
  get value() { return this.loader.getOrNull(this.key); }
  get loaded() { return this.loader.isLoaded(this.key); }
}
