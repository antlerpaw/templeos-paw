import { CheckpointError, ValidationError } from "./errors.mjs";
import { checksum, clone, stableStringify } from "./util.mjs";

export class WriteAheadLog {
  constructor(options = {}) {
    this.maxEntries = options.maxEntries ?? Infinity;
    this.entries = [];
    this.nextLsn = 1;
    this.committedLsn = 0;
    this.checkpointLsn = 0;
    this.segments = [];
    this.segmentSize = options.segmentSize ?? 1000;
    this._currentSegment = { id: 1, fromLsn: 1, toLsn: 0, entries: 0 };
    this.segments.push(this._currentSegment);
  }
  append(type, payload, options = {}) {
    const entry = {
      lsn: this.nextLsn++,
      type,
      payload: clone(payload),
      time: Date.now(),
      txId: options.txId ?? null,
    };
    entry.checksum = checksum(stableStringify({ lsn: entry.lsn, type, payload: entry.payload, txId: entry.txId }));
    this.entries.push(entry);
    this._currentSegment.toLsn = entry.lsn;
    this._currentSegment.entries++;
    if (this._currentSegment.entries >= this.segmentSize) this._rotateSegment();
    if (this.entries.length > this.maxEntries) {
      const drop = this.entries.length - this.maxEntries;
      this.entries.splice(0, drop);
    }
    return entry.lsn;
  }
  _rotateSegment() {
    const next = { id: this._currentSegment.id + 1, fromLsn: this.nextLsn, toLsn: this.nextLsn - 1, entries: 0 };
    this.segments.push(next);
    this._currentSegment = next;
  }
  read(fromLsn = 1, limit = Infinity) {
    const out = [];
    for (const entry of this.entries) {
      if (entry.lsn < fromLsn) continue;
      out.push(clone(entry));
      if (out.length >= limit) break;
    }
    return out;
  }
  readRange(fromLsn, toLsn) {
    return this.entries.filter((e) => e.lsn >= fromLsn && e.lsn <= toLsn).map((e) => clone(e));
  }
  verify(entry) {
    const expected = checksum(stableStringify({ lsn: entry.lsn, type: entry.type, payload: entry.payload, txId: entry.txId ?? null }));
    return expected === entry.checksum;
  }
  verifyAll() {
    const corrupt = [];
    for (const entry of this.entries) if (!this.verify(entry)) corrupt.push(entry.lsn);
    return { ok: corrupt.length === 0, corrupt, checked: this.entries.length };
  }
  markCommitted(lsn) {
    if (lsn > this.committedLsn) this.committedLsn = lsn;
    return this.committedLsn;
  }
  truncateBefore(lsn) {
    const before = this.entries.length;
    this.entries = this.entries.filter((e) => e.lsn >= lsn);
    this.segments = this.segments.filter((s) => s.toLsn >= lsn || s === this._currentSegment);
    return before - this.entries.length;
  }
  get length() { return this.entries.length; }
  get lastLsn() { return this.nextLsn - 1; }
  serialize() {
    const lines = this.entries.map((entry) => JSON.stringify(entry));
    return lines.join("\n") + (lines.length ? "\n" : "");
  }
  static deserialize(text, options = {}) {
    const wal = new WriteAheadLog(options);
    const lines = String(text).split("\n").filter((line) => line.trim().length > 0);
    for (const line of lines) {
      let entry;
      try {
        entry = JSON.parse(line);
      } catch {
        throw new CheckpointError("corrupt WAL line", { line: line.slice(0, 120) });
      }
      if (!wal.verify(entry)) throw new CheckpointError(`WAL checksum mismatch at lsn ${entry.lsn}`);
      wal.entries.push(entry);
      if (entry.lsn >= wal.nextLsn) wal.nextLsn = entry.lsn + 1;
    }
    if (wal.entries.length) {
      wal._currentSegment.toLsn = wal.entries[wal.entries.length - 1].lsn;
      wal._currentSegment.entries = wal.entries.length;
    }
    return wal;
  }
  snapshotMeta() {
    return {
      nextLsn: this.nextLsn,
      committedLsn: this.committedLsn,
      checkpointLsn: this.checkpointLsn,
      entries: this.entries.length,
      segments: clone(this.segments),
    };
  }
}
export class TransactionLog {
  constructor(wal) {
    this.wal = wal ?? new WriteAheadLog();
    this.openTransactions = new Map();
    this.nextTxId = 1;
    this.committed = new Set();
    this.aborted = new Set();
  }
  begin() {
    const txId = this.nextTxId++;
    this.openTransactions.set(txId, { txId, startedAt: Date.now(), operations: [] });
    this.wal.append("tx-begin", { txId }, { txId });
    return txId;
  }
  record(txId, operation) {
    const tx = this.openTransactions.get(txId);
    if (!tx) throw new CheckpointError(`unknown transaction ${txId}`);
    tx.operations.push(clone(operation));
    return this.wal.append("tx-op", operation, { txId });
  }
  commit(txId) {
    const tx = this.openTransactions.get(txId);
    if (!tx) throw new CheckpointError(`unknown transaction ${txId}`);
    const lsn = this.wal.append("tx-commit", { txId, operations: tx.operations.length }, { txId });
    this.openTransactions.delete(txId);
    this.committed.add(txId);
    this.wal.markCommitted(lsn);
    return lsn;
  }
  abort(txId) {
    const tx = this.openTransactions.get(txId);
    if (!tx) throw new CheckpointError(`unknown transaction ${txId}`);
    const lsn = this.wal.append("tx-abort", { txId }, { txId });
    this.openTransactions.delete(txId);
    this.aborted.add(txId);
    return lsn;
  }
  recoverableOperations() {
    const committedTx = new Set();
    const abortedTx = new Set();
    for (const entry of this.wal.entries) {
      if (entry.type === "tx-commit") committedTx.add(entry.txId);
      if (entry.type === "tx-abort") abortedTx.add(entry.txId);
    }
    const ops = [];
    for (const entry of this.wal.entries) {
      if (entry.type !== "tx-op") continue;
      if (committedTx.has(entry.txId) && !abortedTx.has(entry.txId)) ops.push(clone(entry));
    }
    return ops;
  }
  isCommitted(txId) { return this.committed.has(txId); }
  isAborted(txId) { return this.aborted.has(txId); }
}
export class SnapshotManager {
  constructor(options = {}) {
    this.keep = options.keep ?? 3;
    this.snapshots = [];
    this.nextId = 1;
  }
  create(state, meta = {}) {
    const body = clone(state);
    const snapshot = {
      id: this.nextId++,
      createdAt: Date.now(),
      meta: clone(meta),
      state: body,
      checksum: checksum(stableStringify(body)),
      bytes: stableStringify(body).length,
    };
    this.snapshots.push(snapshot);
    while (this.snapshots.length > this.keep) this.snapshots.shift();
    return clone(snapshot);
  }
  latest() {
    if (this.snapshots.length === 0) return null;
    return clone(this.snapshots[this.snapshots.length - 1]);
  }
  get(id) {
    const found = this.snapshots.find((s) => s.id === id);
    return found ? clone(found) : null;
  }
  verify(snapshot) {
    return snapshot.checksum === checksum(stableStringify(snapshot.state));
  }
  restore(id) {
    const snapshot = id === undefined ? this.latest() : this.get(id);
    if (!snapshot) throw new CheckpointError("no snapshot available to restore");
    if (!this.verify(snapshot)) throw new CheckpointError(`snapshot ${snapshot.id} checksum mismatch`);
    return clone(snapshot.state);
  }
  list() {
    return this.snapshots.map((s) => ({ id: s.id, createdAt: s.createdAt, bytes: s.bytes, meta: clone(s.meta) }));
  }
  serialize(snapshot) {
    return JSON.stringify(snapshot);
  }
  static deserialize(text) {
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new CheckpointError("snapshot is not valid JSON");
    }
    if (parsed.checksum !== checksum(stableStringify(parsed.state))) {
      throw new CheckpointError("snapshot checksum mismatch on load");
    }
    return parsed;
  }
  prune(keep = this.keep) {
    const removed = Math.max(0, this.snapshots.length - keep);
    if (removed > 0) this.snapshots.splice(0, removed);
    return removed;
  }
}
export class CheckpointCoordinator {
  constructor(options = {}) {
    this.wal = options.wal ?? new WriteAheadLog();
    this.snapshots = options.snapshots ?? new SnapshotManager(options);
    this.checkpointIntervalMs = options.checkpointIntervalMs ?? null;
    this.lastCheckpointAt = null;
    this.lastCheckpointLsn = 0;
    this.checkpointCount = 0;
    this.barriers = new Map();
    this.nextBarrierId = 1;
  }
  shouldCheckpoint(now = Date.now()) {
    if (this.checkpointIntervalMs === null) return false;
    if (this.lastCheckpointAt === null) return true;
    return now - this.lastCheckpointAt >= this.checkpointIntervalMs;
  }
  checkpoint(state, meta = {}) {
    const barrierId = this.nextBarrierId++;
    this.barriers.set(barrierId, { startedAt: Date.now(), lsn: this.wal.lastLsn });
    const snapshot = this.snapshots.create(state, { ...meta, walLsn: this.wal.lastLsn, barrierId });
    this.wal.checkpointLsn = this.wal.lastLsn;
    this.lastCheckpointLsn = this.wal.lastLsn;
    this.lastCheckpointAt = Date.now();
    this.checkpointCount++;
    this.barriers.delete(barrierId);
    return snapshot;
  }
  recover() {
    const snapshot = this.snapshots.latest();
    if (!snapshot) return { state: null, replayFromLsn: 1, snapshotId: null };
    const walLsn = snapshot.meta.walLsn ?? 0;
    const replay = this.wal.read(walLsn + 1);
    return { state: clone(snapshot.state), replayFromLsn: walLsn + 1, replayEntries: replay, snapshotId: snapshot.id };
  }
  stats() {
    return {
      checkpointCount: this.checkpointCount,
      lastCheckpointAt: this.lastCheckpointAt,
      lastCheckpointLsn: this.lastCheckpointLsn,
      wal: this.wal.snapshotMeta(),
      snapshots: this.snapshots.list(),
    };
  }
}
export function encodeRecord(record) {
  const body = JSON.stringify(record);
  const sum = checksum(body).toString(16).padStart(8, "0");
  return `${sum}:${body.length}:${body}`;
}
export function decodeRecord(line) {
  const firstColon = line.indexOf(":");
  const secondColon = line.indexOf(":", firstColon + 1);
  if (firstColon === -1 || secondColon === -1) throw new CheckpointError("malformed encoded record");
  const expected = line.slice(0, firstColon);
  const length = Number(line.slice(firstColon + 1, secondColon));
  const body = line.slice(secondColon + 1);
  if (body.length !== length) throw new CheckpointError("record length mismatch");
  const actual = checksum(body).toString(16).padStart(8, "0");
  if (actual !== expected) throw new CheckpointError("record checksum mismatch");
  return JSON.parse(body);
}
export function validateSnapshotShape(snapshot) {
  if (!snapshot || typeof snapshot !== "object") throw new ValidationError("snapshot must be an object");
  if (typeof snapshot.id !== "number") throw new ValidationError("snapshot.id must be a number");
  if (!("state" in snapshot)) throw new ValidationError("snapshot.state is required");
  return true;
}
