import {
  ConflictError,
  DatabaseError,
  compareValues,
  deepClone,
} from "./util.mjs";

export const TX_STATES = Object.freeze({
  active: "active",
  committed: "committed",
  aborted: "aborted",
});

export class MvccStore {
  constructor() {
    this.chains = new Map();
    this.nextTxid = 1;
    this.commitCounter = 0;
    this.transactions = new Map();
    this.stats = {
      begun: 0,
      committed: 0,
      aborted: 0,
      conflicts: 0,
      reads: 0,
      writes: 0,
      versionsCreated: 0,
      versionsCollected: 0,
    };
  }
  begin(options = {}) {
    const txid = this.nextTxid++;
    const snapshot = {
      commitCounter: this.commitCounter,
      activeTxids: new Set(
        [...this.transactions.values()]
          .filter((tx) => tx.state === TX_STATES.active)
          .map((tx) => tx.txid),
      ),
    };
    const tx = {
      txid,
      state: TX_STATES.active,
      snapshot,
      readOnly: options.readOnly ?? false,
      writeSet: new Map(),
      readSet: new Set(),
      savepoints: [],
      startedAtCommit: this.commitCounter,
      commitStamp: null,
    };
    this.transactions.set(txid, tx);
    this.stats.begun++;
    return new MvccTransaction(this, tx);
  }
  getTransaction(txid) {
    const tx = this.transactions.get(txid);
    if (!tx) {
      throw new DatabaseError(`unknown transaction ${txid}`, "TX");
    }
    return tx;
  }
  chainFor(key) {
    let chain = this.chains.get(key);
    if (!chain) {
      chain = [];
      this.chains.set(key, chain);
    }
    return chain;
  }
  visibleVersion(tx, key) {
    const chain = this.chains.get(key);
    if (!chain || chain.length === 0) {
      return undefined;
    }
    for (let i = chain.length - 1; i >= 0; i--) {
      const version = chain[i];
      if (version.xmin === tx.txid) {
        return version;
      }
      const creator = this.transactions.get(version.xmin);
      if (!creator || creator.state !== TX_STATES.committed) {
        continue;
      }
      if (creator.commitStamp > tx.snapshot.commitCounter) {
        continue;
      }
      if (version.xmax !== null) {
        if (version.xmax === tx.txid) {
          return undefined;
        }
        const deleter = this.transactions.get(version.xmax);
        if (
          deleter &&
          deleter.state === TX_STATES.committed &&
          deleter.commitStamp <= tx.snapshot.commitCounter
        ) {
          return undefined;
        }
      }
      return version;
    }
    return undefined;
  }
  latestCommittedVersion(key) {
    const chain = this.chains.get(key);
    if (!chain) {
      return undefined;
    }
    for (let i = chain.length - 1; i >= 0; i--) {
      const version = chain[i];
      const creator = this.transactions.get(version.xmin);
      if (creator && creator.state === TX_STATES.committed) {
        if (version.deleted) {
          return undefined;
        }
        return version;
      }
    }
    return undefined;
  }
  read(tx, key) {
    this.assertActive(tx);
    this.stats.reads++;
    tx.readSet.add(key);
    if (tx.writeSet.has(key)) {
      const pending = tx.writeSet.get(key);
      if (pending.deleted) {
        return undefined;
      }
      return deepClone(pending.value);
    }
    const version = this.visibleVersion(tx, key);
    if (!version || version.deleted) {
      return undefined;
    }
    return deepClone(version.value);
  }
  write(tx, key, value) {
    this.assertActive(tx);
    if (tx.readOnly) {
      throw new DatabaseError("read-only transaction cannot write", "TX");
    }
    this.checkWriteConflict(tx, key);
    tx.writeSet.set(key, { value: deepClone(value), deleted: false });
    this.stats.writes++;
  }
  delete(tx, key) {
    this.assertActive(tx);
    if (tx.readOnly) {
      throw new DatabaseError("read-only transaction cannot delete", "TX");
    }
    this.checkWriteConflict(tx, key);
    tx.writeSet.set(key, { value: null, deleted: true });
    this.stats.writes++;
  }
  checkWriteConflict(tx, key) {
    const chain = this.chains.get(key);
    if (!chain) {
      return;
    }
    for (let i = chain.length - 1; i >= 0; i--) {
      const version = chain[i];
      if (version.xmin === tx.txid) {
        continue;
      }
      const creator = this.transactions.get(version.xmin);
      if (!creator) {
        continue;
      }
      if (
        creator.state === TX_STATES.committed &&
        creator.commitStamp > tx.snapshot.commitCounter
      ) {
        this.stats.conflicts++;
        throw new ConflictError(
          `write-write conflict on ${String(key)}: tx ${creator.txid} committed after snapshot of tx ${tx.txid}`,
        );
      }
      if (creator.state === TX_STATES.active) {
        const other = this.transactions.get(version.xmin);
        if (other && other.writeSet.has(key)) {
          this.stats.conflicts++;
          throw new ConflictError(
            `write-write conflict on ${String(key)} with active tx ${version.xmin}`,
          );
        }
      }
      break;
    }
    for (const other of this.transactions.values()) {
      if (other.txid === tx.txid || other.state !== TX_STATES.active) {
        continue;
      }
      if (other.writeSet.has(key)) {
        this.stats.conflicts++;
        throw new ConflictError(
          `write-write conflict on ${String(key)} with active tx ${other.txid}`,
        );
      }
    }
  }
  validateCommit(tx) {
    for (const key of tx.writeSet.keys()) {
      const chain = this.chains.get(key);
      if (!chain) {
        continue;
      }
      for (const version of chain) {
        if (version.xmin === tx.txid) {
          continue;
        }
        const creator = this.transactions.get(version.xmin);
        if (
          creator &&
          creator.state === TX_STATES.committed &&
          creator.commitStamp > tx.snapshot.commitCounter &&
          creator.txid !== tx.txid
        ) {
          const mine = tx.writeSet.get(key);
          const theirs = version;
          if (mine && theirs) {
            this.stats.conflicts++;
            throw new ConflictError(
              `commit conflict on ${String(key)} with tx ${creator.txid}`,
            );
          }
        }
      }
    }
  }
  commit(tx) {
    this.assertActive(tx);
    try {
      this.validateCommit(tx);
    } catch (error) {
      this.abortInternal(tx);
      throw error;
    }
    this.commitCounter++;
    tx.commitStamp = this.commitCounter;
    for (const [key, pending] of tx.writeSet.entries()) {
      const chain = this.chainFor(key);
      for (const version of chain) {
        if (version.xmax === null) {
          const creator = this.transactions.get(version.xmin);
          if (creator && creator.state === TX_STATES.committed) {
            version.xmax = tx.txid;
          }
        }
      }
      chain.push({
        xmin: tx.txid,
        xmax: null,
        value: deepClone(pending.value),
        deleted: pending.deleted,
        commitStamp: tx.commitStamp,
      });
      this.stats.versionsCreated++;
    }
    tx.state = TX_STATES.committed;
    tx.writeSet.clear();
    this.stats.committed++;
    return tx.commitStamp;
  }
  abortInternal(tx) {
    tx.state = TX_STATES.aborted;
    tx.writeSet.clear();
    tx.savepoints = [];
    this.stats.aborted++;
  }
  abort(tx) {
    this.assertActive(tx);
    this.abortInternal(tx);
  }
  assertActive(tx) {
    if (tx.state !== TX_STATES.active) {
      throw new DatabaseError(
        `transaction ${tx.txid} is ${tx.state}, not active`,
        "TX",
      );
    }
  }
  scan(tx, options = {}) {
    this.assertActive(tx);
    const prefix = options.prefix;
    const results = new Map();
    for (const key of this.chains.keys()) {
      if (prefix !== undefined && !String(key).startsWith(prefix)) {
        continue;
      }
      const value = this.read(tx, key);
      if (value !== undefined) {
        results.set(key, value);
      }
    }
    for (const [key, pending] of tx.writeSet.entries()) {
      if (prefix !== undefined && !String(key).startsWith(prefix)) {
        continue;
      }
      if (pending.deleted) {
        results.delete(key);
      } else {
        results.set(key, deepClone(pending.value));
      }
    }
    const entries = [...results.entries()];
    entries.sort((a, b) => compareValues(String(a[0]), String(b[0])));
    if (options.limit !== undefined) {
      return entries.slice(0, options.limit);
    }
    return entries;
  }
  oldestActiveSnapshot() {
    let oldest = this.commitCounter;
    for (const tx of this.transactions.values()) {
      if (tx.state === TX_STATES.active) {
        oldest = Math.min(oldest, tx.snapshot.commitCounter);
      }
    }
    return oldest;
  }
  vacuum() {
    const horizon = this.oldestActiveSnapshot();
    let collected = 0;
    for (const [key, chain] of [...this.chains.entries()]) {
      const kept = [];
      for (let i = 0; i < chain.length; i++) {
        const version = chain[i];
        const creator = this.transactions.get(version.xmin);
        const isLatest = i === chain.length - 1;
        if (creator && creator.state === TX_STATES.aborted) {
          collected++;
          continue;
        }
        if (!isLatest && version.commitStamp <= horizon) {
          const next = chain[i + 1];
          if (next.commitStamp <= horizon) {
            collected++;
            continue;
          }
        }
        if (
          isLatest &&
          version.deleted &&
          version.commitStamp <= horizon &&
          horizon === this.commitCounter
        ) {
          collected++;
          continue;
        }
        kept.push(version);
      }
      if (kept.length === 0) {
        this.chains.delete(key);
      } else {
        this.chains.set(key, kept);
      }
    }
    this.stats.versionsCollected += collected;
    return { collected, horizon, remainingKeys: this.chains.size };
  }
  versionChainLength(key) {
    const chain = this.chains.get(key);
    return chain ? chain.length : 0;
  }
  totalVersions() {
    let total = 0;
    for (const chain of this.chains.values()) {
      total += chain.length;
    }
    return total;
  }
  activeCount() {
    let count = 0;
    for (const tx of this.transactions.values()) {
      if (tx.state === TX_STATES.active) {
        count++;
      }
    }
    return count;
  }
  snapshotStats() {
    return {
      ...this.stats,
      keys: this.chains.size,
      totalVersions: this.totalVersions(),
      activeTransactions: this.activeCount(),
      commitCounter: this.commitCounter,
      nextTxid: this.nextTxid,
      oldestActiveSnapshot: this.oldestActiveSnapshot(),
    };
  }
  exportState() {
    const chains = {};
    for (const [key, chain] of this.chains.entries()) {
      chains[String(key)] = deepClone(chain);
    }
    const transactions = [];
    for (const tx of this.transactions.values()) {
      transactions.push({
        txid: tx.txid,
        state: tx.state,
        commitStamp: tx.commitStamp,
        snapshotCommit: tx.snapshot.commitCounter,
      });
    }
    return {
      chains,
      transactions,
      nextTxid: this.nextTxid,
      commitCounter: this.commitCounter,
    };
  }
  importState(state) {
    this.chains.clear();
    for (const [key, chain] of Object.entries(state.chains)) {
      this.chains.set(key, deepClone(chain));
    }
    this.transactions.clear();
    for (const saved of state.transactions) {
      this.transactions.set(saved.txid, {
        txid: saved.txid,
        state: saved.state === TX_STATES.active ? TX_STATES.aborted : saved.state,
        commitStamp: saved.commitStamp,
        snapshot: {
          commitCounter: saved.snapshotCommit,
          activeTxids: new Set(),
        },
        readOnly: false,
        writeSet: new Map(),
        readSet: new Set(),
        savepoints: [],
        startedAtCommit: saved.snapshotCommit,
      });
    }
    this.nextTxid = state.nextTxid;
    this.commitCounter = state.commitCounter;
  }
}

export class MvccTransaction {
  constructor(store, tx) {
    this.store = store;
    this.tx = tx;
  }
  get txid() {
    return this.tx.txid;
  }
  get state() {
    return this.tx.state;
  }
  get(key) {
    return this.store.read(this.tx, key);
  }
  put(key, value) {
    this.store.write(this.tx, key, value);
    return this;
  }
  delete(key) {
    this.store.delete(this.tx, key);
    return this;
  }
  scan(options = {}) {
    return this.store.scan(this.tx, options);
  }
  savepoint(name) {
    this.store.assertActive(this.tx);
    const existing = this.tx.savepoints.findIndex((sp) => sp.name === name);
    const snapshot = {
      name,
      writeSet: new Map(
        [...this.tx.writeSet.entries()].map(([k, v]) => [k, deepClone(v)]),
      ),
    };
    if (existing >= 0) {
      this.tx.savepoints[existing] = snapshot;
    } else {
      this.tx.savepoints.push(snapshot);
    }
    return name;
  }
  rollbackToSavepoint(name) {
    this.store.assertActive(this.tx);
    const index = this.tx.savepoints.findIndex((sp) => sp.name === name);
    if (index < 0) {
      throw new DatabaseError(`unknown savepoint ${name}`, "TX");
    }
    const snapshot = this.tx.savepoints[index];
    this.tx.writeSet = new Map(
      [...snapshot.writeSet.entries()].map(([k, v]) => [k, deepClone(v)]),
    );
    this.tx.savepoints = this.tx.savepoints.slice(0, index + 1);
  }
  releaseSavepoint(name) {
    this.store.assertActive(this.tx);
    const index = this.tx.savepoints.findIndex((sp) => sp.name === name);
    if (index < 0) {
      throw new DatabaseError(`unknown savepoint ${name}`, "TX");
    }
    this.tx.savepoints.splice(index, 1);
  }
  commit() {
    return this.store.commit(this.tx);
  }
  abort() {
    this.store.abort(this.tx);
  }
  rollback() {
    this.abort();
  }
}
