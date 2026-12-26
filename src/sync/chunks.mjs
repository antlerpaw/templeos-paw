import { base64Decode, base64Encode, compareStrings, splitBytes, toBytes } from "./bytes.mjs";
import { bytesToHex, fnv1a32, isHexDigest, sha256, sha256Hex, utf8Encode } from "./sha256.mjs";
export const DEFAULT_CHUNK_SIZE = 16384;
export const MIN_CHUNK_SIZE = 64;
export const MAX_CHUNK_SIZE = 1048576;
export function assertChunkSize(size) {
  if (!Number.isInteger(size) || size < MIN_CHUNK_SIZE || size > MAX_CHUNK_SIZE) {
    throw new RangeError(`chunk size must be ${MIN_CHUNK_SIZE}..${MAX_CHUNK_SIZE}`);
  }
  return size;
}
export function chunkIdFor(bytes) {
  return sha256Hex(bytes);
}
export function verifyChunk(id, bytes) {
  if (!isHexDigest(id)) {
    return false;
  }
  return sha256Hex(bytes) === id;
}
export function rollingBoundary(bytes, minSize, maxSize, mask) {
  const limit = Math.min(bytes.length, maxSize);
  let hash = 0;
  for (let i = 0; i < limit; i++) {
    hash = ((hash << 1) + bytes[i] + 1) >>> 0;
    if (i + 1 >= minSize && (hash & mask) === mask) {
      return i + 1;
    }
  }
  return limit;
}
export function contentDefinedChunks(bytes, options = {}) {
  const data = toBytes(bytes);
  const minSize = options.minSize || 256;
  const maxSize = options.maxSize || 4096;
  const mask = options.mask || 0x3ff;
  if (minSize < 16 || maxSize < minSize) {
    throw new RangeError("invalid CDC sizes");
  }
  if (data.length === 0) {
    return [new Uint8Array(0)];
  }
  const out = [];
  let offset = 0;
  while (offset < data.length) {
    const rest = data.subarray(offset);
    const size = rest.length <= maxSize && rest.length <= minSize
      ? rest.length
      : rollingBoundary(rest, minSize, maxSize, mask);
    out.push(Uint8Array.from(rest.subarray(0, size)));
    offset += size;
  }
  return out;
}
export class ChunkStore {
  constructor(options = {}) {
    this.chunkSize = assertChunkSize(options.chunkSize || DEFAULT_CHUNK_SIZE);
    this.chunks = new Map();
    this.refCounts = new Map();
    this.createdAt = new Map();
    this.lastAccess = new Map();
    this.logicalBytes = 0;
    this.putCalls = 0;
    this.dedupHits = 0;
    this.now = options.now || (() => Date.now());
  }
  put(bytes) {
    const data = toBytes(bytes);
    this.putCalls++;
    const id = chunkIdFor(data);
    const existing = this.chunks.get(id);
    if (existing) {
      if (!verifyChunk(id, existing)) {
        throw new Error(`stored chunk ${id} corrupt`);
      }
      this.dedupHits++;
      this.lastAccess.set(id, this.now());
      return { id, size: data.length, deduplicated: true };
    }
    this.chunks.set(id, Uint8Array.from(data));
    this.createdAt.set(id, this.now());
    this.lastAccess.set(id, this.now());
    if (!this.refCounts.has(id)) {
      this.refCounts.set(id, 0);
    }
    return { id, size: data.length, deduplicated: false };
  }
  putWithId(id, bytes) {
    const data = toBytes(bytes);
    if (!verifyChunk(id, data)) {
      throw new Error(`chunk id mismatch for ${id}`);
    }
    return this.put(data);
  }
  get(id) {
    const data = this.chunks.get(id);
    if (!data) {
      return undefined;
    }
    this.lastAccess.set(id, this.now());
    return Uint8Array.from(data);
  }
  has(id) {
    return this.chunks.has(id);
  }
  delete(id) {
    const existed = this.chunks.delete(id);
    this.refCounts.delete(id);
    this.createdAt.delete(id);
    this.lastAccess.delete(id);
    return existed;
  }
  retain(id, amount = 1) {
    if (!this.chunks.has(id)) {
      throw new Error(`cannot retain missing chunk ${id}`);
    }
    const next = (this.refCounts.get(id) || 0) + amount;
    this.refCounts.set(id, next);
    return next;
  }
  release(id, amount = 1) {
    const next = Math.max(0, (this.refCounts.get(id) || 0) - amount);
    this.refCounts.set(id, next);
    return next;
  }
  refCount(id) {
    return this.refCounts.get(id) || 0;
  }
  ids() {
    return [...this.chunks.keys()].sort(compareStrings);
  }
  count() {
    return this.chunks.size;
  }
  storedBytes() {
    let total = 0;
    for (const data of this.chunks.values()) {
      total += data.length;
    }
    return total;
  }
  stats() {
    const stored = this.storedBytes();
    return {
      chunks: this.count(),
      storedBytes: stored,
      logicalBytes: this.logicalBytes,
      putCalls: this.putCalls,
      dedupHits: this.dedupHits,
      dedupRatio: this.putCalls === 0 ? 0 : this.dedupHits / this.putCalls,
      savingsBytes: Math.max(0, this.logicalBytes - stored),
      chunkSize: this.chunkSize,
    };
  }
  storeFile(data, options = {}) {
    const bytes = toBytes(data);
    const mode = options.mode || "fixed";
    let pieces;
    if (mode === "cdc") {
      pieces = contentDefinedChunks(bytes, options);
    } else if (mode === "fixed") {
      pieces = splitBytes(bytes, options.chunkSize || this.chunkSize);
    } else {
      throw new RangeError(`unknown chunk mode ${mode}`);
    }
    const manifestChunks = [];
    let deduplicated = 0;
    for (const piece of pieces) {
      const result = this.put(piece);
      if (result.deduplicated) {
        deduplicated++;
      }
      this.retain(result.id);
      manifestChunks.push({ id: result.id, size: result.size });
    }
    this.logicalBytes += bytes.length;
    const manifest = {
      type: "file-manifest",
      version: 1,
      size: bytes.length,
      chunkSize: options.chunkSize || this.chunkSize,
      mode,
      chunks: manifestChunks,
      hash: sha256Hex(bytes),
    };
    manifest.id = sha256Hex(utf8Encode(JSON.stringify(manifest.chunks.map((c) => c.id))));
    return { manifest, deduplicated, chunkCount: pieces.length };
  }
  readFile(manifest) {
    if (!manifest || !Array.isArray(manifest.chunks)) {
      throw new TypeError("manifest missing chunks");
    }
    const parts = [];
    let total = 0;
    for (const entry of manifest.chunks) {
      const data = this.get(entry.id);
      if (!data) {
        throw new Error(`missing chunk ${entry.id}`);
      }
      if (data.length !== entry.size) {
        throw new Error(`chunk ${entry.id} size mismatch`);
      }
      if (!verifyChunk(entry.id, data)) {
        throw new Error(`chunk ${entry.id} hash mismatch`);
      }
      parts.push(data);
      total += data.length;
    }
    const out = new Uint8Array(total);
    let offset = 0;
    for (const part of parts) {
      out.set(part, offset);
      offset += part.length;
    }
    if (manifest.size !== undefined && out.length !== manifest.size) {
      throw new Error("file size mismatch after reassembly");
    }
    if (manifest.hash && sha256Hex(out) !== manifest.hash) {
      throw new Error("file hash mismatch after reassembly");
    }
    return out;
  }
  missingChunks(manifest) {
    const missing = [];
    for (const entry of manifest.chunks || []) {
      if (!this.has(entry.id)) {
        missing.push(entry.id);
      }
    }
    return missing;
  }
  releaseManifest(manifest) {
    let released = 0;
    for (const entry of manifest.chunks || []) {
      this.release(entry.id);
      released++;
    }
    return released;
  }
  retainManifest(manifest) {
    let retained = 0;
    for (const entry of manifest.chunks || []) {
      this.retain(entry.id);
      retained++;
    }
    return retained;
  }
  garbageCollect(options = {}) {
    const minAgeMs = options.minAgeMs || 0;
    const now = options.now ?? this.now();
    const removed = [];
    let freedBytes = 0;
    for (const id of this.ids()) {
      if (this.refCount(id) > 0) {
        continue;
      }
      const created = this.createdAt.get(id) || 0;
      if (now - created < minAgeMs) {
        continue;
      }
      freedBytes += this.chunks.get(id).length;
      this.delete(id);
      removed.push(id);
    }
    return { removed, freedBytes, remaining: this.count() };
  }
  verifyAll() {
    const corrupt = [];
    for (const [id, data] of this.chunks) {
      if (!verifyChunk(id, data)) {
        corrupt.push(id);
      }
    }
    return { ok: corrupt.length === 0, corrupt, checked: this.count() };
  }
  exportChunks(ids = null) {
    const wanted = ids || this.ids();
    const out = [];
    for (const id of wanted) {
      const data = this.get(id);
      if (!data) {
        throw new Error(`missing chunk ${id}`);
      }
      out.push({ id, size: data.length, data: base64Encode(data, true) });
    }
    return out;
  }
  importChunks(records) {
    let imported = 0;
    let deduplicated = 0;
    for (const record of records) {
      const data = base64Decode(record.data);
      const result = this.putWithId(record.id, data);
      if (result.deduplicated) {
        deduplicated++;
      } else {
        imported++;
      }
    }
    return { imported, deduplicated };
  }
  diffIds(remoteIds) {
    const remote = new Set(remoteIds);
    const local = new Set(this.ids());
    const onlyLocal = [...local].filter((id) => !remote.has(id)).sort(compareStrings);
    const onlyRemote = [...remote].filter((id) => !local.has(id)).sort(compareStrings);
    const common = [...local].filter((id) => remote.has(id)).sort(compareStrings);
    return { onlyLocal, onlyRemote, common };
  }
  toJSON() {
    return {
      type: "chunk-store",
      chunkSize: this.chunkSize,
      logicalBytes: this.logicalBytes,
      putCalls: this.putCalls,
      dedupHits: this.dedupHits,
      chunks: this.exportChunks(),
      refCounts: Object.fromEntries([...this.refCounts].sort()),
      createdAt: Object.fromEntries([...this.createdAt].sort()),
    };
  }
  static fromJSON(json, options = {}) {
    const store = new ChunkStore({ chunkSize: json.chunkSize, now: options.now });
    store.logicalBytes = json.logicalBytes || 0;
    store.putCalls = json.putCalls || 0;
    store.dedupHits = json.dedupHits || 0;
    store.importChunks(json.chunks || []);
    for (const id of Object.keys(json.refCounts || {})) {
      store.refCounts.set(id, json.refCounts[id]);
    }
    for (const id of Object.keys(json.createdAt || {})) {
      store.createdAt.set(id, json.createdAt[id]);
    }
    return store;
  }
  clone() {
    return ChunkStore.fromJSON(this.toJSON(), { now: this.now });
  }
}
export function manifestForBytes(bytes, chunkSize = DEFAULT_CHUNK_SIZE) {
  const data = toBytes(bytes);
  const pieces = splitBytes(data, assertChunkSize(chunkSize));
  const chunks = pieces.map((piece) => ({ id: chunkIdFor(piece), size: piece.length }));
  return {
    type: "file-manifest",
    version: 1,
    size: data.length,
    chunkSize,
    mode: "fixed",
    chunks,
    hash: sha256Hex(data),
    id: sha256Hex(utf8Encode(JSON.stringify(chunks.map((c) => c.id)))),
  };
}
export function diffManifests(a, b) {
  const idsA = new Set((a.chunks || []).map((c) => c.id));
  const idsB = new Set((b.chunks || []).map((c) => c.id));
  const added = [...idsB].filter((id) => !idsA.has(id)).sort(compareStrings);
  const removed = [...idsA].filter((id) => !idsB.has(id)).sort(compareStrings);
  const common = [...idsA].filter((id) => idsB.has(id)).sort(compareStrings);
  let commonBytes = 0;
  for (const entry of b.chunks || []) {
    if (idsA.has(entry.id)) {
      commonBytes += entry.size;
    }
  }
  return { added, removed, common, commonBytes, identical: added.length === 0 && removed.length === 0 && a.hash === b.hash };
}
export function chunkFingerprint(bytes) {
  const data = toBytes(bytes);
  return {
    sha256: sha256Hex(data),
    fnv1a32: fnv1a32(data).toString(16).padStart(8, "0"),
    size: data.length,
    firstBytes: bytesToHex(data.subarray(0, Math.min(8, data.length))),
  };
}
export function estimateDedupSavings(manifests) {
  const seen = new Map();
  let logical = 0;
  for (const manifest of manifests) {
    logical += manifest.size || 0;
    for (const entry of manifest.chunks || []) {
      if (!seen.has(entry.id)) {
        seen.set(entry.id, entry.size);
      }
    }
  }
  let stored = 0;
  for (const size of seen.values()) {
    stored += size;
  }
  return {
    logicalBytes: logical,
    storedBytes: stored,
    savingsBytes: logical - stored,
    uniqueChunks: seen.size,
    ratio: logical === 0 ? 0 : stored / logical,
  };
}
export function sha256DigestBytes(bytes) {
  return sha256(toBytes(bytes));
}
