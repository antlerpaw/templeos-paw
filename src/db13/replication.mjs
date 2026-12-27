import { DbError } from "./types.mjs";
import { verifyChain } from "./wal.mjs";
export class Replica {
  constructor(name, db) {
    this.name = name;
    this.db = db;
    this.appliedLsn = 0;
    this.receivedLsn = 0;
    this.buffer = new Map();
    this.state = "streaming";
    this.appliedRecords = 0;
    this.skippedDuplicates = 0;
    this.lastApplyAt = null;
    this.errors = [];
    this.waiters = [];
  }
  receive(record) {
    if (record.lsn <= this.appliedLsn) { this.skippedDuplicates++; return { applied: false, duplicate: true }; }
    this.receivedLsn = Math.max(this.receivedLsn, record.lsn);
    this.buffer.set(record.lsn, record);
    return this._drain();
  }
  receiveBatch(records) {
    let applied = 0;
    for (const r of records) {
      const res = this.receive(r);
      if (res.applied) applied += res.count || 1;
    }
    return { applied, appliedLsn: this.appliedLsn, buffered: this.buffer.size };
  }
  _drain() {
    let count = 0;
    while (this.buffer.has(this.appliedLsn + 1)) {
      const record = this.buffer.get(this.appliedLsn + 1);
      this.buffer.delete(record.lsn);
      try {
        this.db.applyWalRecord(record);
      } catch (e) {
        this.state = "error";
        this.errors.push({ lsn: record.lsn, message: e.message, at: Date.now() });
        throw e;
      }
      this.appliedLsn = record.lsn;
      this.appliedRecords++;
      count++;
      this.lastApplyAt = Date.now();
    }
    if (count) this._notifyWaiters();
    return { applied: count > 0, count, appliedLsn: this.appliedLsn, buffered: this.buffer.size };
  }
  lag(primaryLsn) { return Math.max(0, primaryLsn - this.appliedLsn); }
  waitForLsn(lsn, timeoutMs = 5000) {
    if (this.appliedLsn >= lsn) return Promise.resolve(this.appliedLsn);
    return new Promise((resolve, reject) => {
      const waiter = { lsn, resolve, reject, timer: null };
      if (timeoutMs > 0 && timeoutMs !== Infinity) {
        waiter.timer = setTimeout(() => {
          const i = this.waiters.indexOf(waiter);
          if (i >= 0) this.waiters.splice(i, 1);
          reject(new DbError(`replica ${this.name} did not reach LSN ${lsn} in ${timeoutMs}ms (at ${this.appliedLsn})`, "REPLICATION_TIMEOUT"));
        }, timeoutMs);
        if (waiter.timer.unref) waiter.timer.unref();
      }
      this.waiters.push(waiter);
    });
  }
  _notifyWaiters() {
    for (let i = this.waiters.length - 1; i >= 0; i--) {
      if (this.appliedLsn >= this.waiters[i].lsn) {
        const [w] = this.waiters.splice(i, 1);
        if (w.timer) clearTimeout(w.timer);
        w.resolve(this.appliedLsn);
      }
    }
  }
  stats(primaryLsn = null) {
    return { name: this.name, state: this.state, appliedLsn: this.appliedLsn, receivedLsn: this.receivedLsn, lag: primaryLsn === null ? null : this.lag(primaryLsn), buffered: this.buffer.size, appliedRecords: this.appliedRecords, skippedDuplicates: this.skippedDuplicates, errors: this.errors.slice(-5), lastApplyAt: this.lastApplyAt };
  }
}
export class ReplicationPrimary {
  constructor(db) {
    this.db = db;
    this.replicas = new Map();
    this.mode = "async";
    this.unsubscribe = null;
    this.shippedRecords = 0;
  }
  attach(replica, opts = {}) {
    this.replicas.set(replica.name, replica);
    if (opts.catchUp !== false) {
      const backlog = this.db.wal.recordsSince(replica.appliedLsn);
      replica.receiveBatch(backlog);
    }
    if (!this.unsubscribe) {
      this.unsubscribe = this.db.wal.onAppend((record) => this._ship(record));
    }
    return replica;
  }
  detach(name) {
    const removed = this.replicas.delete(name);
    if (this.replicas.size === 0 && this.unsubscribe) { this.unsubscribe(); this.unsubscribe = null; }
    return removed;
  }
  _ship(record) {
    for (const replica of this.replicas.values()) {
      if (replica.state === "streaming") {
        replica.receive(record);
        this.shippedRecords++;
      }
    }
  }
  async commitBarrier(lsn, opts = {}) {
    const quorum = opts.quorum ?? this.replicas.size;
    if (quorum === 0) return { acknowledged: 0, lsn };
    const results = await Promise.allSettled([...this.replicas.values()].map((r) => r.waitForLsn(lsn, opts.timeoutMs ?? 5000)));
    const acknowledged = results.filter((r) => r.status === "fulfilled").length;
    if (acknowledged < quorum) throw new DbError(`replication quorum not met: ${acknowledged}/${quorum} replicas at LSN ${lsn}`, "REPLICATION_QUORUM");
    return { acknowledged, lsn };
  }
  promote(replicaName) {
    const replica = this.replicas.get(replicaName);
    if (!replica) throw new DbError(`unknown replica ${replicaName}`);
    const primaryLsn = this.db.wal.lastLsn;
    if (replica.appliedLsn < primaryLsn) throw new DbError(`replica ${replicaName} is behind: applied ${replica.appliedLsn} < primary ${primaryLsn}; promotion would lose data`, "REPLICATION_LAG");
    this.detach(replicaName);
    replica.state = "promoted";
    replica.db.role = "primary";
    return { promoted: replicaName, atLsn: replica.appliedLsn };
  }
  verify() {
    const records = this.db.wal.recordsSince(0);
    return verifyChain(records);
  }
  stats() {
    return { mode: this.mode, shippedRecords: this.shippedRecords, primaryLsn: this.db.wal.lastLsn, replicas: [...this.replicas.values()].map((r) => r.stats(this.db.wal.lastLsn)) };
  }
}
export function createReplicaPair(DatabaseClass, name = "replica-1") {
  const replicaDb = new DatabaseClass({ role: "replica" });
  return new Replica(name, replicaDb);
}
