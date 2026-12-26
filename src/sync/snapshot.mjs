import { compareStrings, deepCloneJson, stableStringify } from "./bytes.mjs";
import { ChunkStore } from "./chunks.mjs";
import { MerkleTree, leafHash } from "./merkle.mjs";
import { sha256Hex, utf8Encode } from "./sha256.mjs";
import { VectorClock } from "./vector-clock.mjs";
export function snapshotIdFor(payload) {
  return sha256Hex(utf8Encode(stableStringify(payload)));
}
export class Snapshot {
  constructor(options) {
    this.id = options.id;
    this.createdAt = options.createdAt;
    this.nodeId = options.nodeId;
    this.label = options.label || "";
    this.clock = options.clock || {};
    this.files = options.files || {};
    this.crdt = options.crdt || {};
    this.merkleRoot = options.merkleRoot || "";
    this.parentId = options.parentId || null;
    this.tags = options.tags || [];
    this.pinned = Boolean(options.pinned);
  }
  filePaths() {
    return Object.keys(this.files).sort(compareStrings);
  }
  totalBytes() {
    let total = 0;
    for (const path of this.filePaths()) {
      total += this.files[path].manifest.size || 0;
    }
    return total;
  }
  chunkIds() {
    const ids = new Set();
    for (const path of this.filePaths()) {
      for (const entry of this.files[path].manifest.chunks || []) {
        ids.add(entry.id);
      }
    }
    return [...ids].sort(compareStrings);
  }
  toJSON() {
    return {
      type: "snapshot",
      version: 1,
      id: this.id,
      createdAt: this.createdAt,
      nodeId: this.nodeId,
      label: this.label,
      clock: deepCloneJson(this.clock),
      files: deepCloneJson(this.files),
      crdt: deepCloneJson(this.crdt),
      merkleRoot: this.merkleRoot,
      parentId: this.parentId,
      tags: [...this.tags],
      pinned: this.pinned,
    };
  }
  static fromJSON(json) {
    if (!json || json.type !== "snapshot") {
      throw new TypeError("invalid snapshot JSON");
    }
    return new Snapshot(json);
  }
  verifyIntegrity() {
    const payload = {
      createdAt: this.createdAt,
      nodeId: this.nodeId,
      clock: this.clock,
      files: this.files,
      crdt: this.crdt,
      parentId: this.parentId,
    };
    const computedMerkle = computeSnapshotMerkleRoot(this.files);
    return {
      idMatches: snapshotIdFor(payload) === this.id,
      merkleMatches: computedMerkle === this.merkleRoot,
      computedMerkle,
    };
  }
}
export function computeSnapshotMerkleRoot(files) {
  const paths = Object.keys(files).sort(compareStrings);
  const leaves = paths.map((path) => leafHash(`${path}:${files[path].manifest.hash}`));
  return new MerkleTree(leaves).root();
}
export function createSnapshot(options) {
  const files = deepCloneJson(options.files || {});
  const payload = {
    createdAt: options.createdAt ?? Date.now(),
    nodeId: options.nodeId,
    clock: options.clock || {},
    files,
    crdt: options.crdt || {},
    parentId: options.parentId || null,
  };
  const snapshot = new Snapshot({
    ...payload,
    id: snapshotIdFor(payload),
    label: options.label || "",
    tags: options.tags || [],
    pinned: options.pinned || false,
    merkleRoot: computeSnapshotMerkleRoot(files),
  });
  return snapshot;
}
export class SnapshotStore {
  constructor(options = {}) {
    this.chunkStore = options.chunkStore || new ChunkStore(options);
    this.snapshots = new Map();
    this.now = options.now || (() => Date.now());
  }
  putSnapshot(snapshot) {
    const snap = snapshot instanceof Snapshot ? snapshot : Snapshot.fromJSON(snapshot);
    const integrity = snap.verifyIntegrity();
    if (!integrity.idMatches) {
      throw new Error("snapshot id mismatch");
    }
    if (!integrity.merkleMatches) {
      throw new Error("snapshot merkle root mismatch");
    }
    const existing = this.snapshots.get(snap.id);
    if (existing) {
      return { snapshot: existing, deduplicated: true };
    }
    for (const chunkId of snap.chunkIds()) {
      if (this.chunkStore.has(chunkId)) {
        this.chunkStore.retain(chunkId);
      }
    }
    this.snapshots.set(snap.id, snap);
    return { snapshot: snap, deduplicated: false };
  }
  getSnapshot(id) {
    return this.snapshots.get(id);
  }
  hasSnapshot(id) {
    return this.snapshots.has(id);
  }
  listSnapshots() {
    return [...this.snapshots.values()].sort((a, b) => a.createdAt - b.createdAt);
  }
  latest() {
    const list = this.listSnapshots();
    return list.length ? list[list.length - 1] : undefined;
  }
  deleteSnapshot(id) {
    const snap = this.snapshots.get(id);
    if (!snap) {
      return false;
    }
    for (const chunkId of snap.chunkIds()) {
      if (this.chunkStore.has(chunkId)) {
        this.chunkStore.release(chunkId);
      }
    }
    this.snapshots.delete(id);
    return true;
  }
  pin(id, pinned = true) {
    const snap = this.snapshots.get(id);
    if (!snap) {
      throw new Error(`unknown snapshot ${id}`);
    }
    snap.pinned = pinned;
    return snap;
  }
  tag(id, tag) {
    const snap = this.snapshots.get(id);
    if (!snap) {
      throw new Error(`unknown snapshot ${id}`);
    }
    if (!snap.tags.includes(tag)) {
      snap.tags.push(tag);
    }
    return snap;
  }
  findByTag(tag) {
    return this.listSnapshots().filter((snap) => snap.tags.includes(tag));
  }
  findByLabel(label) {
    return this.listSnapshots().filter((snap) => snap.label === label);
  }
  restoreFiles(snapshotId) {
    const snap = this.snapshots.get(snapshotId);
    if (!snap) {
      throw new Error(`unknown snapshot ${snapshotId}`);
    }
    const out = {};
    for (const path of snap.filePaths()) {
      out[path] = this.chunkStore.readFile(snap.files[path].manifest);
    }
    return out;
  }
  restoreFile(snapshotId, path) {
    const snap = this.snapshots.get(snapshotId);
    if (!snap) {
      throw new Error(`unknown snapshot ${snapshotId}`);
    }
    if (!snap.files[path]) {
      throw new Error(`snapshot has no file ${path}`);
    }
    return this.chunkStore.readFile(snap.files[path].manifest);
  }
  missingChunksFor(snapshotId) {
    const snap = this.snapshots.get(snapshotId);
    if (!snap) {
      throw new Error(`unknown snapshot ${snapshotId}`);
    }
    return snap.chunkIds().filter((id) => !this.chunkStore.has(id));
  }
  diffSnapshots(idA, idB) {
    const a = this.snapshots.get(idA);
    const b = this.snapshots.get(idB);
    if (!a || !b) {
      throw new Error("both snapshots must exist for diff");
    }
    return diffSnapshotObjects(a, b);
  }
  applyRetention(policy = {}) {
    const plan = planRetention(this.listSnapshots(), { ...policy, now: policy.now ?? this.now() });
    const deleted = [];
    for (const id of plan.delete) {
      if (this.deleteSnapshot(id)) {
        deleted.push(id);
      }
    }
    const gc = this.chunkStore.garbageCollect({ minAgeMs: policy.gcMinAgeMs || 0, now: policy.now ?? this.now() });
    return { kept: plan.keep, deleted, gc, plan };
  }
  stats() {
    let logical = 0;
    for (const snap of this.snapshots.values()) {
      logical += snap.totalBytes();
    }
    return {
      snapshots: this.snapshots.size,
      logicalBytes: logical,
      chunkStats: this.chunkStore.stats(),
      pinned: this.listSnapshots().filter((s) => s.pinned).length,
    };
  }
  toJSON() {
    return {
      type: "snapshot-store",
      snapshots: this.listSnapshots().map((snap) => snap.toJSON()),
      chunkStore: this.chunkStore.toJSON(),
    };
  }
  static fromJSON(json, options = {}) {
    const store = new SnapshotStore({
      chunkStore: ChunkStore.fromJSON(json.chunkStore, options),
      now: options.now,
    });
    for (const snapJson of json.snapshots || []) {
      const snap = Snapshot.fromJSON(snapJson);
      store.snapshots.set(snap.id, snap);
    }
    return store;
  }
}
export function diffSnapshotObjects(a, b) {
  const pathsA = new Set(a.filePaths());
  const pathsB = new Set(b.filePaths());
  const added = [...pathsB].filter((p) => !pathsA.has(p)).sort(compareStrings);
  const removed = [...pathsA].filter((p) => !pathsB.has(p)).sort(compareStrings);
  const modified = [];
  const unchanged = [];
  for (const path of [...pathsA].filter((p) => pathsB.has(p)).sort(compareStrings)) {
    if (a.files[path].manifest.hash !== b.files[path].manifest.hash) {
      modified.push(path);
    } else {
      unchanged.push(path);
    }
  }
  const chunksA = new Set(a.chunkIds());
  const chunksB = new Set(b.chunkIds());
  return {
    added,
    removed,
    modified,
    unchanged,
    chunksAdded: [...chunksB].filter((id) => !chunksA.has(id)).sort(compareStrings),
    chunksRemoved: [...chunksA].filter((id) => !chunksB.has(id)).sort(compareStrings),
    clockRelation: new VectorClock(a.clock).compare(new VectorClock(b.clock)),
    bytesDelta: b.totalBytes() - a.totalBytes(),
  };
}
export function planRetention(snapshots, policy = {}) {
  const now = policy.now ?? Date.now();
  const keepLast = policy.keepLast ?? 5;
  const keepDaily = policy.keepDaily ?? 7;
  const keepWeekly = policy.keepWeekly ?? 4;
  const keepMonthly = policy.keepMonthly ?? 6;
  const maxAgeMs = policy.maxAgeMs ?? null;
  const sorted = [...snapshots].sort((a, b) => b.createdAt - a.createdAt);
  const keep = new Set();
  const reasons = {};
  const mark = (snap, reason) => {
    keep.add(snap.id);
    if (!reasons[snap.id]) {
      reasons[snap.id] = [];
    }
    reasons[snap.id].push(reason);
  };
  for (const snap of sorted) {
    if (snap.pinned) {
      mark(snap, "pinned");
    }
    if ((snap.tags || []).includes("keep")) {
      mark(snap, "tag-keep");
    }
  }
  for (let i = 0; i < Math.min(keepLast, sorted.length); i++) {
    mark(sorted[i], "keep-last");
  }
  const seenDays = new Set();
  const seenWeeks = new Set();
  const seenMonths = new Set();
  for (const snap of sorted) {
    const date = new Date(snap.createdAt);
    const dayKey = `${date.getUTCFullYear()}-${date.getUTCMonth()}-${date.getUTCDate()}`;
    const weekKey = `${date.getUTCFullYear()}-w${Math.floor(dayOfYear(date) / 7)}`;
    const monthKey = `${date.getUTCFullYear()}-${date.getUTCMonth()}`;
    if (!seenDays.has(dayKey) && seenDays.size < keepDaily) {
      seenDays.add(dayKey);
      mark(snap, "daily");
    }
    if (!seenWeeks.has(weekKey) && seenWeeks.size < keepWeekly) {
      seenWeeks.add(weekKey);
      mark(snap, "weekly");
    }
    if (!seenMonths.has(monthKey) && seenMonths.size < keepMonthly) {
      seenMonths.add(monthKey);
      mark(snap, "monthly");
    }
  }
  const deleteList = [];
  for (const snap of sorted) {
    if (keep.has(snap.id)) {
      continue;
    }
    if (maxAgeMs !== null && now - snap.createdAt <= maxAgeMs) {
      mark(snap, "within-max-age");
      continue;
    }
    deleteList.push(snap.id);
  }
  return {
    keep: [...keep],
    delete: deleteList,
    reasons,
    evaluatedAt: now,
    policy: { keepLast, keepDaily, keepWeekly, keepMonthly, maxAgeMs },
  };
}
export function dayOfYear(date) {
  const start = Date.UTC(date.getUTCFullYear(), 0, 0);
  const current = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  return Math.floor((current - start) / 86400000);
}
export function retentionFromAge(snapshots, maxAgeMs, now = Date.now()) {
  return planRetention(snapshots, {
    now,
    keepLast: 0,
    keepDaily: 0,
    keepWeekly: 0,
    keepMonthly: 0,
    maxAgeMs,
  });
}
export function verifySnapshotChunks(snapshot, chunkStore) {
  const missing = [];
  const corrupt = [];
  for (const chunkId of snapshot.chunkIds()) {
    const data = chunkStore.get(chunkId);
    if (!data) {
      missing.push(chunkId);
    } else if (sha256Hex(data) !== chunkId) {
      corrupt.push(chunkId);
    }
  }
  return { ok: missing.length === 0 && corrupt.length === 0, missing, corrupt };
}
