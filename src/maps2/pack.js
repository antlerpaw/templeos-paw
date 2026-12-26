// pack.js — offline tile packs: manifests, content hashing, delta
// computation between pack versions, resumable download planning and
// quota eviction. Pure data logic; fetching/storing bytes is the
// caller's job. No dependencies.

import {
  tilesForBBox, countTilesForBBox, tileKey, parseTileKey, bboxUnion, tileToBBox,
} from './geo.js';

export const MANIFEST_VERSION = 1;
export { tileKey, parseTileKey };

// ------------------------------------------------------------------- hashing

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function toBytes(data) {
  if (typeof data === 'string') return new TextEncoder().encode(data);
  if (data instanceof Uint8Array) return data;
  if (Array.isArray(data)) return Uint8Array.from(data);
  throw new TypeError('expected string, Uint8Array or number[]');
}

export function crc32(data) {
  const bytes = toBytes(data);
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function fnv1a(data) {
  const bytes = toBytes(data);
  let hash = 0x811c9dc5;
  for (const byte of bytes) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/**
 * Content hash for a tile blob: two independent 32-bit hashes plus the
 * length, hex-encoded. Fast and dependency-free; collision risk is
 * acceptable for delta detection (not a security primitive).
 */
export function hashBytes(data) {
  const bytes = toBytes(data);
  const a = fnv1a(bytes).toString(16).padStart(8, '0');
  const b = crc32(bytes).toString(16).padStart(8, '0');
  return `${a}${b}-${bytes.length.toString(16)}`;
}

export function verifyBytes(data, expectedHash) {
  return hashBytes(data) === expectedHash;
}

// ------------------------------------------------------------------ manifest

function normalizeTileEntry(tile) {
  const { z, x, y } = tile;
  if (![z, x, y].every(Number.isInteger)) {
    throw new TypeError(`tile needs integer z/x/y: ${JSON.stringify(tile)}`);
  }
  const entry = {
    key: tileKey(z, x, y),
    z, x, y,
    size: tile.bytes ? toBytes(tile.bytes).length : (tile.size ?? 0),
    hash: tile.bytes ? hashBytes(tile.bytes) : (tile.hash ?? null),
  };
  if (tile.layer) entry.layer = tile.layer;
  if (tile.updatedAt) entry.updatedAt = tile.updatedAt;
  return entry;
}

function manifestChecksum(entries) {
  const lines = entries
    .map((e) => `${e.key}:${e.hash ?? ''}:${e.size}`)
    .sort()
    .join('\n');
  return hashBytes(lines);
}

/**
 * Build a manifest from tile descriptors. Tiles may carry `bytes`
 * (Uint8Array) from which size+hash are derived, or explicit
 * size/hash. Duplicate keys keep the last entry.
 */
export function createManifest({
  id,
  name = id,
  tiles = [],
  styleId = null,
  createdAt = new Date().toISOString(),
  minZoom = null,
  maxZoom = null,
  bbox = null,
} = {}) {
  if (!id) throw new TypeError('createManifest: id is required');
  const byKey = new Map();
  for (const tile of tiles) {
    const entry = normalizeTileEntry(tile);
    byKey.set(entry.key, entry);
  }
  const entries = [...byKey.values()].sort((a, b) => (
    a.z - b.z || a.x - b.x || a.y - b.y
  ));
  let computedBBox = bbox;
  if (!computedBBox && entries.length) {
    computedBBox = entries
      .map((e) => tileToBBox(e.z, e.x, e.y))
      .reduce((acc, b) => (acc ? bboxUnion(acc, b) : b), null);
  }
  const zooms = entries.map((e) => e.z);
  return {
    version: MANIFEST_VERSION,
    id,
    name,
    styleId,
    createdAt,
    minZoom: minZoom ?? (zooms.length ? Math.min(...zooms) : null),
    maxZoom: maxZoom ?? (zooms.length ? Math.max(...zooms) : null),
    bbox: computedBBox,
    tileCount: entries.length,
    totalSize: entries.reduce((sum, e) => sum + e.size, 0),
    checksum: manifestChecksum(entries),
    tiles: entries,
  };
}

export function validateManifest(manifest) {
  const errors = [];
  if (!manifest || typeof manifest !== 'object') return ['manifest must be an object'];
  if (manifest.version !== MANIFEST_VERSION) {
    errors.push(`unsupported manifest version ${manifest.version}`);
  }
  if (!manifest.id) errors.push('missing id');
  if (!Array.isArray(manifest.tiles)) {
    errors.push('tiles must be an array');
    return errors;
  }
  const seen = new Set();
  let totalSize = 0;
  for (const tile of manifest.tiles) {
    try {
      const parsed = parseTileKey(tile.key ?? tileKey(tile.z, tile.x, tile.y));
      if (parsed.z !== tile.z || parsed.x !== tile.x || parsed.y !== tile.y) {
        errors.push(`tile key/coords mismatch: ${tile.key}`);
      }
    } catch {
      errors.push(`invalid tile entry: ${JSON.stringify(tile)}`);
    }
    if (seen.has(tile.key)) errors.push(`duplicate tile ${tile.key}`);
    seen.add(tile.key);
    if (!(tile.size >= 0)) errors.push(`tile ${tile.key}: bad size`);
    totalSize += tile.size ?? 0;
  }
  if (manifest.tileCount !== undefined
    && manifest.tileCount !== manifest.tiles.length) {
    errors.push('tileCount does not match tiles length');
  }
  if (manifest.totalSize !== undefined && manifest.totalSize !== totalSize) {
    errors.push('totalSize does not match sum of tile sizes');
  }
  if (manifest.checksum !== undefined
    && manifest.checksum !== manifestChecksum(manifest.tiles)) {
    errors.push('checksum mismatch');
  }
  return errors;
}

export function serializeManifest(manifest) {
  return JSON.stringify(manifest);
}

export function deserializeManifest(text) {
  const manifest = typeof text === 'string' ? JSON.parse(text) : text;
  const errors = validateManifest(manifest);
  if (errors.length) {
    throw new TypeError(`invalid manifest: ${errors.join('; ')}`);
  }
  return manifest;
}

export function manifestTileMap(manifest) {
  return new Map((manifest.tiles ?? []).map((t) => [t.key, t]));
}

export function manifestHasTile(manifest, z, x, y) {
  return manifestTileMap(manifest).has(tileKey(z, x, y));
}

// --------------------------------------------------------------------- delta

/**
 * Delta from `oldManifest` to `newManifest`: what to download
 * (added+changed), what to delete (removed), and byte totals. A tile
 * counts as changed when its hash differs; hashless tiles fall back
 * to size comparison.
 */
export function diffManifests(oldManifest, newManifest) {
  const oldMap = manifestTileMap(oldManifest ?? { tiles: [] });
  const newMap = manifestTileMap(newManifest);
  const added = [];
  const changed = [];
  const removed = [];
  const unchanged = [];
  for (const [key, tile] of newMap) {
    const before = oldMap.get(key);
    if (!before) added.push(tile);
    else if ((before.hash ?? null) !== (tile.hash ?? null)
      || (before.hash == null && before.size !== tile.size)) {
      changed.push({ key, from: before, to: tile });
    } else {
      unchanged.push(tile);
    }
  }
  for (const [key, tile] of oldMap) {
    if (!newMap.has(key)) removed.push(tile);
  }
  const downloadBytes = added.reduce((s, t) => s + t.size, 0)
    + changed.reduce((s, c) => s + c.to.size, 0);
  const deleteBytes = removed.reduce((s, t) => s + t.size, 0)
    + changed.reduce((s, c) => s + c.from.size, 0);
  return {
    fromId: oldManifest?.id ?? null,
    toId: newManifest.id,
    added,
    changed,
    removed,
    unchanged,
    downloadBytes,
    deleteBytes,
    downloadCount: added.length + changed.length,
    fullSize: newManifest.totalSize,
    deltaRatio: newManifest.totalSize
      ? downloadBytes / newManifest.totalSize
      : 0,
    isEmpty: added.length === 0 && changed.length === 0 && removed.length === 0,
  };
}

/**
 * Apply a delta to the stored manifest after the caller fetched the
 * new tile bytes. `fetched` maps tile key -> bytes (or {size, hash}).
 * Throws when a required tile is missing or its hash mismatches, so a
 * half-applied pack never replaces a good one.
 */
export function applyDelta(oldManifest, delta, fetched, {
  id, createdAt = new Date().toISOString(),
} = {}) {
  const getFetched = (key) => (fetched instanceof Map ? fetched.get(key) : fetched[key]);
  const tiles = new Map(manifestTileMap(oldManifest ?? { tiles: [] }));
  for (const tile of delta.removed) tiles.delete(tile.key);
  const needed = [
    ...delta.added,
    ...delta.changed.map((c) => c.to),
  ];
  for (const tile of needed) {
    const data = getFetched(tile.key);
    if (data === undefined || data === null) {
      throw new Error(`applyDelta: missing fetched tile ${tile.key}`);
    }
    let entry;
    if (data instanceof Uint8Array || typeof data === 'string'
      || Array.isArray(data)) {
      entry = normalizeTileEntry({ ...tile, bytes: toBytes(data) });
      if (tile.hash && entry.hash !== tile.hash) {
        throw new Error(`applyDelta: hash mismatch for ${tile.key}`);
      }
    } else {
      entry = normalizeTileEntry({ ...tile, size: data.size, hash: data.hash });
      if (tile.hash && data.hash && data.hash !== tile.hash) {
        throw new Error(`applyDelta: hash mismatch for ${tile.key}`);
      }
    }
    tiles.set(tile.key, entry);
  }
  return createManifest({
    id: id ?? delta.toId,
    name: oldManifest?.name ?? delta.toId,
    styleId: oldManifest?.styleId ?? null,
    createdAt,
    tiles: [...tiles.values()],
  });
}

// ------------------------------------------------------------- download plan

/**
 * Split a download (manifest or delta) into resumable chunks.
 * Tiles already present (`alreadyHave`: Set/array of keys) are skipped,
 * which is what makes an interrupted download resumable. Chunks are
 * packed greedily up to maxChunkBytes and ordered low-zoom first so a
 * usable overview lands before detail tiles.
 */
export function planDownload(source, {
  maxChunkBytes = 5 * 1024 * 1024,
  alreadyHave = [],
  maxTilesPerChunk = Infinity,
} = {}) {
  const have = new Set(alreadyHave);
  let tiles;
  if (Array.isArray(source?.tiles)) tiles = source.tiles;
  else if (source?.added || source?.changed) {
    tiles = [...source.added, ...source.changed.map((c) => c.to)];
  } else if (Array.isArray(source)) tiles = source;
  else throw new TypeError('planDownload: expected manifest, delta or tile array');
  const pending = tiles
    .filter((tile) => !have.has(tile.key))
    .sort((a, b) => a.z - b.z || a.x - b.x || a.y - b.y);
  const chunks = [];
  let current = null;
  for (const tile of pending) {
    const fits = current
      && current.bytes + tile.size <= maxChunkBytes
      && current.tiles.length < maxTilesPerChunk;
    if (!fits) {
      current = { id: chunks.length, tiles: [], bytes: 0 };
      chunks.push(current);
    }
    current.tiles.push(tile);
    current.bytes += tile.size;
  }
  return {
    chunks,
    tileCount: pending.length,
    totalBytes: pending.reduce((s, t) => s + t.size, 0),
    skipped: tiles.length - pending.length,
  };
}

/** Progress accounting for a download plan. */
export function downloadProgress(plan, completedKeys) {
  const done = new Set(completedKeys);
  let doneTiles = 0;
  let doneBytes = 0;
  for (const chunk of plan.chunks) {
    for (const tile of chunk.tiles) {
      if (done.has(tile.key)) {
        doneTiles++;
        doneBytes += tile.size;
      }
    }
  }
  return {
    doneTiles,
    totalTiles: plan.tileCount,
    doneBytes,
    totalBytes: plan.totalBytes,
    fraction: plan.totalBytes ? doneBytes / plan.totalBytes : 1,
    complete: doneTiles >= plan.tileCount,
  };
}

// --------------------------------------------------------------- pack sizing

export function tilesForRegion(bbox, minZoom, maxZoom, options) {
  return tilesForBBox(bbox, minZoom, maxZoom, options);
}

export function estimatePackSize(bbox, minZoom, maxZoom, {
  averageTileBytes = 30 * 1024,
  bytesByZoom = null,
} = {}) {
  let tileCount = 0;
  let estimatedBytes = 0;
  const perZoom = [];
  for (let z = minZoom; z <= maxZoom; z++) {
    const count = countTilesForBBox(bbox, z, z);
    const avg = bytesByZoom?.[z] ?? averageTileBytes;
    perZoom.push({ z, tileCount: count, estimatedBytes: count * avg });
    tileCount += count;
    estimatedBytes += count * avg;
  }
  return { tileCount, estimatedBytes, perZoom };
}

/**
 * Which packs to evict to fit `quotaBytes`, least-recently-used first.
 * Pinned packs are never evicted; if pinned packs alone exceed the
 * quota that is reported via `overQuotaBy` instead of evicting them.
 */
export function evictionPlan(packs, quotaBytes, { now = Date.now() } = {}) {
  const totalSize = packs.reduce((s, p) => s + (p.totalSize ?? p.size ?? 0), 0);
  if (totalSize <= quotaBytes) {
    return { evict: [], keep: [...packs], freedBytes: 0, overQuotaBy: 0 };
  }
  const candidates = packs
    .filter((p) => !p.pinned)
    .sort((a, b) => (a.lastUsedAt ?? 0) - (b.lastUsedAt ?? 0));
  const evict = [];
  let remaining = totalSize;
  for (const pack of candidates) {
    if (remaining <= quotaBytes) break;
    evict.push(pack);
    remaining -= pack.totalSize ?? pack.size ?? 0;
  }
  const evictIds = new Set(evict.map((p) => p.id));
  return {
    evict,
    keep: packs.filter((p) => !evictIds.has(p.id)),
    freedBytes: totalSize - remaining,
    overQuotaBy: Math.max(0, remaining - quotaBytes),
    plannedAt: now,
  };
}

/** Tiles present in a pack but outside a (shrunk) region/zoom range. */
export function pruneManifest(manifest, { bbox = null, minZoom = null, maxZoom = null } = {}) {
  const kept = (manifest.tiles ?? []).filter((tile) => {
    if (minZoom !== null && tile.z < minZoom) return false;
    if (maxZoom !== null && tile.z > maxZoom) return false;
    if (bbox) {
      const tileBox = tileToBBox(tile.z, tile.x, tile.y);
      const overlaps = tileBox.west <= bbox.east && tileBox.east >= bbox.west
        && tileBox.south <= bbox.north && tileBox.north >= bbox.south;
      if (!overlaps) return false;
    }
    return true;
  });
  return createManifest({
    id: manifest.id,
    name: manifest.name,
    styleId: manifest.styleId,
    createdAt: manifest.createdAt,
    tiles: kept,
  });
}

export function mergeManifests(a, b, { id = a.id } = {}) {
  // Later manifest wins on conflicting tile keys.
  return createManifest({
    id,
    name: a.name,
    styleId: a.styleId ?? b.styleId,
    tiles: [...(a.tiles ?? []), ...(b.tiles ?? [])],
  });
}

export function packSummary(manifest) {
  const byZoom = {};
  for (const tile of manifest.tiles ?? []) {
    byZoom[tile.z] = byZoom[tile.z] ?? { tileCount: 0, bytes: 0 };
    byZoom[tile.z].tileCount++;
    byZoom[tile.z].bytes += tile.size;
  }
  return {
    id: manifest.id,
    tileCount: manifest.tileCount,
    totalSize: manifest.totalSize,
    minZoom: manifest.minZoom,
    maxZoom: manifest.maxZoom,
    byZoom,
  };
}
