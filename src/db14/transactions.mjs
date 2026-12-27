import { TransactionConflictError, TransactionError } from "./errors.mjs";
import { executeQuery } from "./query-executor.mjs";
import { diffGraphs, diffToWalEntries } from "./wal-snapshot.mjs";
let nextTxNumber = 1;
export function allocateTxId() {
  const id = `tx${nextTxNumber}`;
  nextTxNumber += 1;
  return id;
}
export class Transaction {
  constructor(manager, options = {}) {
    this.manager = manager;
    this.id = options.id ?? allocateTxId();
    this.readOnly = options.readOnly ?? false;
    this.baseVersion = manager.graph.version;
    this.baseSnapshot = manager.graph.clone();
    this.graph = manager.graph.clone();
    this.state = "active";
    this.startedAt = Date.now();
    this.finishedAt = null;
    this.savepoints = new Map();
    this.savepointOrder = [];
    this.operations = [];
    if (manager.wal) {
      manager.wal.append("tx-begin", { readOnly: this.readOnly }, this.id);
    }
  }
  assertActive(action) {
    if (this.state !== "active") {
      throw new TransactionError(
        `cannot ${action} transaction ${this.id} in state ${this.state}`,
        { txId: this.id, state: this.state },
      );
    }
  }
  assertWritable(action) {
    this.assertActive(action);
    if (this.readOnly) {
      throw new TransactionError(`transaction ${this.id} is read-only`, {
        txId: this.id,
      });
    }
  }
  record(operation) {
    this.operations.push({ ...operation, at: Date.now() });
    return operation;
  }
  createNode(labels, props, id = null) {
    this.assertWritable("create node in");
    const node = this.graph.createNode(labels, props, id);
    this.record({ kind: "node-created", id: node.id });
    return node;
  }
  createEdge(from, to, type, props, id = null) {
    this.assertWritable("create edge in");
    const edge = this.graph.createEdge(from, to, type, props, id);
    this.record({ kind: "edge-created", id: edge.id });
    return edge;
  }
  deleteNode(id, options = {}) {
    this.assertWritable("delete node in");
    const node = this.graph.deleteNode(id, options);
    this.record({ kind: "node-deleted", id: node.id });
    return node;
  }
  deleteEdge(id) {
    this.assertWritable("delete edge in");
    const edge = this.graph.deleteEdge(id);
    this.record({ kind: "edge-deleted", id: edge.id });
    return edge;
  }
  setNodeProperty(id, key, value) {
    this.assertWritable("update node in");
    const node = this.graph.setNodeProperty(id, key, value);
    this.record({ kind: "node-upsert", id: node.id, key });
    return node;
  }
  setEdgeProperty(id, key, value) {
    this.assertWritable("update edge in");
    const edge = this.graph.setEdgeProperty(id, key, value);
    this.record({ kind: "edge-upsert", id: edge.id, key });
    return edge;
  }
  getNode(id) {
    this.assertActive("read from");
    return this.graph.getNode(id);
  }
  findNode(id) {
    this.assertActive("read from");
    return this.graph.findNode(id);
  }
  query(source, params = {}) {
    this.assertActive("query in");
    const result = executeQuery(this.graph, source, params);
    if (this.readOnly && result.stats.nodesCreated + result.stats.edgesCreated > 0) {
      throw new TransactionError("read-only transaction attempted a write query");
    }
    this.record({ kind: "query", rows: result.rows.length });
    return result;
  }
  savepoint(name) {
    this.assertActive("create savepoint in");
    if (!name || typeof name !== "string") {
      throw new TransactionError("savepoint needs a name");
    }
    if (!this.savepoints.has(name)) {
      this.savepointOrder.push(name);
    }
    this.savepoints.set(name, {
      graph: this.graph.clone(),
      operations: [...this.operations],
      at: Date.now(),
    });
    this.record({ kind: "savepoint", name });
    return name;
  }
  rollbackToSavepoint(name) {
    this.assertActive("roll back to savepoint in");
    const savepoint = this.savepoints.get(name);
    if (!savepoint) {
      throw new TransactionError(`unknown savepoint: ${name}`, { name });
    }
    this.graph = savepoint.graph.clone();
    this.operations = [...savepoint.operations];
    const index = this.savepointOrder.indexOf(name);
    const dropped = this.savepointOrder.slice(index + 1);
    for (const droppedName of dropped) {
      this.savepoints.delete(droppedName);
    }
    this.savepointOrder = this.savepointOrder.slice(0, index + 1);
    this.record({ kind: "rollback-to-savepoint", name });
    return name;
  }
  releaseSavepoint(name) {
    this.assertActive("release savepoint in");
    if (!this.savepoints.delete(name)) {
      throw new TransactionError(`unknown savepoint: ${name}`, { name });
    }
    this.savepointOrder = this.savepointOrder.filter((item) => item !== name);
    this.record({ kind: "release-savepoint", name });
    return name;
  }
  listSavepoints() {
    return [...this.savepointOrder];
  }
  diff() {
    return diffGraphs(this.baseSnapshot, this.graph);
  }
  isDirty() {
    return !this.diff().empty;
  }
  commit() {
    this.assertActive("commit");
    const manager = this.manager;
    if (!this.readOnly && manager.graph.version !== this.baseVersion) {
      this.state = "aborted";
      this.finishedAt = Date.now();
      manager.unregister(this);
      if (manager.wal) {
        manager.wal.append("tx-rollback", { reason: "conflict" }, this.id);
      }
      throw new TransactionConflictError(
        this.id,
        this.baseVersion,
        manager.graph.version,
      );
    }
    const diff = this.diff();
    if (!this.readOnly && !diff.empty) {
      if (manager.beforeCommit) {
        manager.beforeCommit(this, diff);
      }
      manager.graph.replaceWith(this.graph);
      if (manager.wal) {
        for (const entry of diffToWalEntries(diff)) {
          manager.wal.append(entry.op, entry.payload, this.id);
        }
      }
      if (manager.afterCommit) {
        manager.afterCommit(this, diff);
      }
    }
    if (manager.wal) {
      manager.wal.append("tx-commit", { operations: this.operations.length }, this.id);
    }
    this.state = "committed";
    this.finishedAt = Date.now();
    manager.unregister(this);
    return {
      txId: this.id,
      state: this.state,
      diff: {
        addedNodes: diff.addedNodes.length,
        removedNodes: diff.removedNodes.length,
        changedNodes: diff.changedNodes.length,
        addedEdges: diff.addedEdges.length,
        removedEdges: diff.removedEdges.length,
        changedEdges: diff.changedEdges.length,
      },
      durationMs: this.finishedAt - this.startedAt,
    };
  }
  rollback(reason = "explicit") {
    this.assertActive("roll back");
    this.state = "rolled-back";
    this.finishedAt = Date.now();
    if (this.manager.wal) {
      this.manager.wal.append("tx-rollback", { reason }, this.id);
    }
    this.manager.unregister(this);
    return {
      txId: this.id,
      state: this.state,
      reason,
      durationMs: this.finishedAt - this.startedAt,
    };
  }
  stats() {
    return {
      id: this.id,
      state: this.state,
      readOnly: this.readOnly,
      baseVersion: this.baseVersion,
      operations: this.operations.length,
      savepoints: this.listSavepoints(),
      startedAt: this.startedAt,
      finishedAt: this.finishedAt,
    };
  }
}
export class TransactionManager {
  constructor(graph, options = {}) {
    this.graph = graph;
    this.wal = options.wal ?? null;
    this.beforeCommit = options.beforeCommit ?? null;
    this.afterCommit = options.afterCommit ?? null;
    this.active = new Map();
    this.history = [];
    this.maxHistory = options.maxHistory ?? 100;
  }
  begin(options = {}) {
    const tx = new Transaction(this, options);
    this.active.set(tx.id, tx);
    return tx;
  }
  unregister(tx) {
    this.active.delete(tx.id);
    this.history.push(tx.stats());
    if (this.history.length > this.maxHistory) {
      this.history = this.history.slice(this.history.length - this.maxHistory);
    }
  }
  activeCount() {
    return this.active.size;
  }
  activeIds() {
    return [...this.active.keys()];
  }
  getActive(id) {
    return this.active.get(id) ?? null;
  }
  run(fn, options = {}) {
    const tx = this.begin(options);
    try {
      const value = fn(tx);
      const commit = tx.commit();
      return { value, commit };
    } catch (error) {
      if (tx.state === "active") {
        tx.rollback("error");
      }
      throw error;
    }
  }
  async runAsync(fn, options = {}) {
    const tx = this.begin(options);
    try {
      const value = await fn(tx);
      const commit = tx.commit();
      return { value, commit };
    } catch (error) {
      if (tx.state === "active") {
        tx.rollback("error");
      }
      throw error;
    }
  }
  rollbackAll(reason = "shutdown") {
    const results = [];
    for (const tx of [...this.active.values()]) {
      results.push(tx.rollback(reason));
    }
    return results;
  }
  stats() {
    const byState = {};
    for (const entry of this.history) {
      byState[entry.state] = (byState[entry.state] ?? 0) + 1;
    }
    return {
      active: this.active.size,
      activeIds: this.activeIds(),
      finished: this.history.length,
      byState,
    };
  }
}
export function withTransaction(manager, fn, options = {}) {
  return manager.run(fn, options);
}
export async function withTransactionAsync(manager, fn, options = {}) {
  return manager.runAsync(fn, options);
}
