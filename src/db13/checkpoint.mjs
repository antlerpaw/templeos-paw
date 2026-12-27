import { crc32, crc32Hex } from "./crc32.mjs";
import { DbError } from "./types.mjs";
export const CHECKPOINT_FORMAT = "templeos-paw-db13-checkpoint";
export const CHECKPOINT_VERSION = 1;
export function serializeCheckpoint(state) {
  const body = JSON.stringify(state);
  return JSON.stringify({ format: CHECKPOINT_FORMAT, version: CHECKPOINT_VERSION, createdAt: new Date().toISOString(), crc: crc32Hex(body), body });
}
export function parseCheckpoint(text) {
  let outer;
  try { outer = JSON.parse(text); } catch { throw new DbError("checkpoint is not valid JSON", "CHECKPOINT_CORRUPT"); }
  if (outer.format !== CHECKPOINT_FORMAT) throw new DbError("not a db13 checkpoint", "CHECKPOINT_CORRUPT");
  if (outer.version !== CHECKPOINT_VERSION) throw new DbError(`unsupported checkpoint version ${outer.version}`, "CHECKPOINT_VERSION");
  if (crc32Hex(outer.body) !== outer.crc) throw new DbError("checkpoint CRC mismatch", "CHECKPOINT_CORRUPT");
  return { state: JSON.parse(outer.body), createdAt: outer.createdAt, crc: outer.crc };
}
export class CheckpointManager {
  constructor(db) {
    this.db = db;
    this.lastCheckpointLsn = 0;
    this.lastCheckpointAt = null;
    this.checkpointsTaken = 0;
    this.history = [];
  }
  take(opts = {}) {
    const db = this.db;
    const activeTxns = [...db.activeTxns.values()].map((t) => ({ id: t.id, isolation: t.isolation, snapshotTs: t.snapshot ? t.snapshot.commitTs : null, writeCount: t.writeSet.length }));
    const state = db.exportState();
    const fuzzy = activeTxns.length > 0;
    const record = db.wal.append("CHECKPOINT", 0, { fuzzy, activeTxns: activeTxns.map((t) => t.id), tables: [...db.tables.keys()] });
    db.wal.flush();
    const text = serializeCheckpoint({ ...state, checkpointLsn: record.lsn, fuzzy, activeTxns });
    this.lastCheckpointLsn = record.lsn;
    this.lastCheckpointAt = Date.now();
    this.checkpointsTaken++;
    const info = { lsn: record.lsn, fuzzy, activeTxns, bytes: text.length, crc: crc32(text).toString(16), at: this.lastCheckpointAt };
    this.history.push(info);
    if (opts.truncateWal) db.wal.truncateBefore(record.lsn);
    return { text, ...info };
  }
  restore(text) {
    const { state, createdAt } = parseCheckpoint(text);
    this.db.importState(state);
    this.lastCheckpointLsn = state.checkpointLsn || 0;
    return { restoredAt: Date.now(), checkpointCreatedAt: createdAt, checkpointLsn: this.lastCheckpointLsn, tables: Object.keys(state.tables || {}).length };
  }
  stats() {
    return { checkpointsTaken: this.checkpointsTaken, lastCheckpointLsn: this.lastCheckpointLsn, lastCheckpointAt: this.lastCheckpointAt, history: this.history.slice(-10) };
  }
}
export function estimateCheckpointSize(db) {
  let rows = 0;
  let bytes = 0;
  for (const table of db.tables.values()) {
    for (const chain of table.chains.values()) {
      const v = chain.head();
      if (v && v.commitTs !== null && v.deleteCommitTs === null) { rows++; bytes += JSON.stringify(v.row).length + 32; }
    }
  }
  return { rows, estimatedBytes: bytes };
}
