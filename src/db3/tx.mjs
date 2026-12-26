import { TransactionError } from "./errors.mjs";
import { deepClone } from "./util.mjs";
export class TransactionManager {
  constructor(store, wal = null) {
    this.store = store;
    this.wal = wal;
    this.active = null;
    this.nextTxId = 1;
    this.history = [];
  }
  get inTransaction() {
    return this.active !== null;
  }
  begin(options = {}) {
    if (this.active) {
      throw new TransactionError("transaction already active", { txId: this.active.id });
    }
    const tx = {
      id: this.nextTxId++,
      snapshot: this.store.snapshot(),
      walLength: this.wal ? this.wal.length : 0,
      walNextSeq: this.wal ? this.wal.nextSeq : null,
      savepoints: new Map(),
      startedAt: Date.now(),
      readOnly: Boolean(options.readOnly),
      label: options.label || null,
    };
    this.active = tx;
    return { id: tx.id, startedAt: tx.startedAt, readOnly: tx.readOnly };
  }
  requireActive() {
    if (!this.active) {
      throw new TransactionError("no active transaction");
    }
    return this.active;
  }
  commit() {
    const tx = this.requireActive();
    if (tx.readOnly) {
      const current = JSON.stringify(this.store.snapshot().nodes);
      const before = JSON.stringify(tx.snapshot.nodes);
      const currentEdges = JSON.stringify(this.store.snapshot().edges);
      const beforeEdges = JSON.stringify(tx.snapshot.edges);
      if (current !== before || currentEdges !== beforeEdges) {
        this.rollbackInternal(tx, "read-only violation");
        throw new TransactionError("read-only transaction attempted a write");
      }
    }
    this.active = null;
    const record = {
      id: tx.id,
      outcome: "committed",
      durationMs: Date.now() - tx.startedAt,
      walEntries: this.wal ? this.wal.length - tx.walLength : 0,
    };
    this.history.push(record);
    if (this.wal) {
      this.wal.append("txCommit", { txId: tx.id });
    }
    return record;
  }
  rollbackInternal(tx, reason = null) {
    this.store.restore(deepClone(tx.snapshot));
    if (this.wal) {
      this.wal.entries.length = tx.walLength;
      if (tx.walNextSeq !== null) {
        this.wal.nextSeq = tx.walNextSeq;
      }
    }
    this.active = null;
    const record = {
      id: tx.id,
      outcome: "rolled-back",
      reason,
      durationMs: Date.now() - tx.startedAt,
    };
    this.history.push(record);
    return record;
  }
  rollback(reason = null) {
    const tx = this.requireActive();
    return this.rollbackInternal(tx, reason);
  }
  savepoint(name) {
    const tx = this.requireActive();
    if (!name || typeof name !== "string") {
      throw new TransactionError("savepoint needs a name");
    }
    tx.savepoints.set(name, {
      snapshot: this.store.snapshot(),
      walLength: this.wal ? this.wal.length : 0,
      walNextSeq: this.wal ? this.wal.nextSeq : null,
    });
    return { txId: tx.id, savepoint: name };
  }
  rollbackToSavepoint(name) {
    const tx = this.requireActive();
    const point = tx.savepoints.get(name);
    if (!point) {
      throw new TransactionError(`savepoint not found: ${name}`);
    }
    this.store.restore(deepClone(point.snapshot));
    if (this.wal) {
      this.wal.entries.length = point.walLength;
      if (point.walNextSeq !== null) {
        this.wal.nextSeq = point.walNextSeq;
      }
    }
    for (const key of [...tx.savepoints.keys()]) {
      if (key !== name) {
        const other = tx.savepoints.get(key);
        if (other.walLength > point.walLength) {
          tx.savepoints.delete(key);
        }
      }
    }
    return { txId: tx.id, savepoint: name, outcome: "rolled-back-to-savepoint" };
  }
  releaseSavepoint(name) {
    const tx = this.requireActive();
    return tx.savepoints.delete(name);
  }
  run(fn, options = {}) {
    this.begin(options);
    try {
      const result = fn(this.store);
      if (result && typeof result.then === "function") {
        return result.then(
          (value) => {
            this.commit();
            return value;
          },
          (error) => {
            if (this.active) {
              this.rollback(error.message);
            }
            throw error;
          },
        );
      }
      this.commit();
      return result;
    } catch (error) {
      if (this.active) {
        this.rollback(error.message);
      }
      throw error;
    }
  }
  status() {
    if (!this.active) {
      return { active: false, history: this.history.length };
    }
    return {
      active: true,
      id: this.active.id,
      startedAt: this.active.startedAt,
      readOnly: this.active.readOnly,
      savepoints: [...this.active.savepoints.keys()],
      history: this.history.length,
    };
  }
}
