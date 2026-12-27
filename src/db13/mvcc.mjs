import { cloneRow, encodeKey } from "./types.mjs";
export const ISOLATION_LEVELS = ["READ_UNCOMMITTED", "READ_COMMITTED", "REPEATABLE_READ", "SERIALIZABLE"];
export function normalizeIsolation(level) {
  if (!level) return "READ_COMMITTED";
  const u = String(level).toUpperCase().replace(/[\s-]+/g, "_");
  if (!ISOLATION_LEVELS.includes(u)) throw new Error(`unknown isolation level ${level}`);
  return u;
}
export class Snapshot {
  constructor(commitTs, activeTxns = []) {
    this.commitTs = commitTs;
    this.activeTxns = new Set(activeTxns);
    this.takenAt = Date.now();
  }
  static latest(db) { return new Snapshot(db.commitCounter, [...db.activeTxns.keys()]); }
}
export function versionVisible(version, txn, snapshot) {
  const isolation = txn ? txn.isolation : "READ_COMMITTED";
  const own = txn ? txn.id : -1;
  if (version.createdBy === own) {
    if (version.deletedBy === own) return false;
    return true;
  }
  if (isolation === "READ_UNCOMMITTED") {
    if (version.deletedBy !== null && version.deletedBy !== own && version.deleteCommitTs === null && version.abortedDelete !== true) return false;
    if (version.abortedCreate) return false;
    return true;
  }
  if (version.commitTs === null || version.commitTs === undefined) return false;
  if (snapshot && version.commitTs > snapshot.commitTs) return false;
  if (version.deletedBy === own) return false;
  if (version.deleteCommitTs !== null && version.deleteCommitTs !== undefined) {
    if (!snapshot || version.deleteCommitTs <= snapshot.commitTs) return false;
  }
  return true;
}
export function latestVisibleVersion(chain, txn, snapshot) {
  for (let i = chain.length - 1; i >= 0; i--) {
    if (versionVisible(chain[i], txn, snapshot)) return chain[i];
  }
  return null;
}
export function hasWriteWriteConflict(chain, txn, snapshot) {
  for (const v of chain) {
    if (v.createdBy !== txn.id && v.commitTs !== null && snapshot && v.commitTs > snapshot.commitTs && v.createdBy !== txn.id) {
      if (v.baseCommitTs !== undefined && txn.snapshot && v.commitTs > txn.snapshot.commitTs) return v;
    }
    if (v.deletedBy !== null && v.deletedBy !== txn.id && v.deleteCommitTs !== null && txn.snapshot && v.deleteCommitTs > txn.snapshot.commitTs) return v;
    if (v.createdBy !== txn.id && v.commitTs === null && !v.abortedCreate) return v;
    if (v.deletedBy !== null && v.deletedBy !== txn.id && v.deleteCommitTs === null && !v.abortedDelete) return v;
  }
  return null;
}
export class VersionChain {
  constructor(pkKey) { this.pkKey = pkKey; this.versions = []; }
  head() { return this.versions[this.versions.length - 1] || null; }
  append(version) { this.versions.push(version); return version; }
  visible(txn, snapshot) { return latestVisibleVersion(this.versions, txn, snapshot); }
  prune(oldestActiveCommitTs, activeTxnIds) {
    let removed = 0;
    const keep = [];
    for (let i = 0; i < this.versions.length; i++) {
      const v = this.versions[i];
      const isHead = i === this.versions.length - 1;
      const superseded = !isHead;
      const deadBeforeHorizon = v.deleteCommitTs !== null && v.deleteCommitTs !== undefined && v.deleteCommitTs <= oldestActiveCommitTs;
      const aborted = v.abortedCreate || (v.deletedBy !== null && v.abortedDelete && superseded);
      const creatorActive = activeTxnIds.has(v.createdBy);
      const deleterActive = v.deletedBy !== null && activeTxnIds.has(v.deletedBy);
      if ((deadBeforeHorizon && superseded) || (aborted && !creatorActive && !deleterActive && !isHead)) removed++;
      else if (deadBeforeHorizon && isHead && !creatorActive && !deleterActive) removed++;
      else keep.push(v);
    }
    this.versions = keep;
    return removed;
  }
  isEmpty() { return this.versions.length === 0; }
}
export function makeVersion({ row, createdBy, commitTs = null, prevPkKey = null }) {
  return { row: cloneRow(row), createdBy, commitTs, deletedBy: null, deleteCommitTs: null, abortedCreate: false, abortedDelete: false, prevPkKey, createdAt: Date.now() };
}
export class TableStats {
  constructor() {
    this.rowCount = 0;
    this.deadVersions = 0;
    this.totalVersions = 0;
    this.columns = new Map();
    this.lastAnalyzed = null;
    this.inserts = 0;
    this.updates = 0;
    this.deletes = 0;
    this.seqScans = 0;
    this.indexScans = 0;
  }
  analyze(rows, columns) {
    this.rowCount = rows.length;
    this.columns.clear();
    for (const col of columns) {
      const distinct = new Set();
      let nulls = 0;
      let min = null;
      let max = null;
      let sum = 0;
      let numeric = 0;
      const freq = new Map();
      for (const row of rows) {
        const v = row[col.name];
        if (v === null || v === undefined) { nulls++; continue; }
        const k = encodeKey(v);
        distinct.add(k);
        freq.set(k, (freq.get(k) || 0) + 1);
        if (typeof v === "number") { sum += v; numeric++; if (min === null || v < min) min = v; if (max === null || v > max) max = v; }
        else if (typeof v === "string") { if (min === null || v < min) min = v; if (max === null || v > max) max = v; }
      }
      let mostCommon = null;
      let mostCommonFreq = 0;
      for (const [k, f] of freq) if (f > mostCommonFreq) { mostCommonFreq = f; mostCommon = k; }
      this.columns.set(col.name, { distinct: distinct.size, nulls, nullFraction: rows.length ? nulls / rows.length : 0, min, max, avg: numeric ? sum / numeric : null, mostCommon, mostCommonFreq });
    }
    this.lastAnalyzed = Date.now();
    return this;
  }
  columnStats(name) { return this.columns.get(name) || null; }
  estimateEquality(column) {
    const s = this.columns.get(column);
    if (!s || s.distinct === 0) return Math.max(1, Math.round(this.rowCount * 0.1));
    return Math.max(1, Math.round((this.rowCount - s.nulls) / s.distinct));
  }
  estimateRange(column, lo, hi) {
    const s = this.columns.get(column);
    if (!s) return Math.max(1, Math.round(this.rowCount * 0.25));
    if (typeof s.min === "number" && typeof s.max === "number" && s.max > s.min) {
      const a = lo === null || lo === undefined ? s.min : Math.max(s.min, lo);
      const b = hi === null || hi === undefined ? s.max : Math.min(s.max, hi);
      const frac = Math.max(0, Math.min(1, (b - a) / (s.max - s.min)));
      return Math.max(1, Math.round(this.rowCount * frac));
    }
    return Math.max(1, Math.round(this.rowCount * 0.25));
  }
  toJSON() {
    return { rowCount: this.rowCount, deadVersions: this.deadVersions, totalVersions: this.totalVersions, inserts: this.inserts, updates: this.updates, deletes: this.deletes, seqScans: this.seqScans, indexScans: this.indexScans, lastAnalyzed: this.lastAnalyzed, columns: Object.fromEntries(this.columns) };
  }
}
export function vacuumTable(table, oldestActiveCommitTs, activeTxnIds) {
  let removedVersions = 0;
  let removedChains = 0;
  for (const [pkKey, chain] of table.chains) {
    removedVersions += chain.prune(oldestActiveCommitTs, activeTxnIds);
    if (chain.isEmpty()) { table.chains.delete(pkKey); removedChains++; }
  }
  return { removedVersions, removedChains };
}
export function oldestActiveSnapshot(activeTxns, currentCommitTs) {
  let oldest = currentCommitTs;
  for (const txn of activeTxns.values()) {
    if (txn.snapshot && txn.snapshot.commitTs < oldest) oldest = txn.snapshot.commitTs;
  }
  return oldest;
}
