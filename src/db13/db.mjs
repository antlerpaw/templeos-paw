import { BTreeIndex } from "./btree.mjs";
import { HashIndex } from "./hashindex.mjs";
import { WriteAheadLog, analyzeRecovery, base64ToBytes, scanWal } from "./wal.mjs";
import { LockManager, rowLockResource, tableLockResource } from "./locks.mjs";
import { Snapshot, TableStats, VersionChain, makeVersion, normalizeIsolation, oldestActiveSnapshot, vacuumTable, versionVisible } from "./mvcc.mjs";
import { parseSql, exprContainsAggregate, exprToString } from "./sql.mjs";
import { evalAggregatedExpr, evalExpr, extractEqualityKeys, filterRows, groupRows, hashJoin, nestedLoopJoin, sortRows, distinctRows } from "./executor.mjs";
import { planJoin, planSelect, planTableAccess, formatExplain } from "./planner.mjs";
import { CheckpointManager } from "./checkpoint.mjs";
import { ReplicationPrimary } from "./replication.mjs";
import { ConstraintError, DbError, SerializationError, cloneRow, coerceValue, encodeComposite, encodeKey, normalizeType, truthy, valuesEqual } from "./types.mjs";
export class Table {
  constructor(name, columns, opts = {}) {
    this.name = name;
    this.columns = columns.map((c) => ({ name: c.name, type: normalizeType(c.type || "ANY"), primaryKey: !!c.primaryKey, unique: !!c.unique, notNull: !!c.notNull || !!c.primaryKey, default: c.default, references: c.references || null, check: c.check || null }));
    this.columnMap = new Map(this.columns.map((c) => [c.name, c]));
    const pkCols = this.columns.filter((c) => c.primaryKey).map((c) => c.name);
    this.primaryKey = opts.primaryKey && opts.primaryKey.length ? opts.primaryKey : pkCols.length ? pkCols : null;
    if (this.primaryKey) for (const col of this.primaryKey) { const c = this.columnMap.get(col); if (c) { c.primaryKey = true; c.notNull = true; } }
    this.uniqueSets = opts.uniqueSets || this.columns.filter((c) => c.unique).map((c) => [c.name]);
    this.checks = opts.checks || [];
    this.chains = new Map();
    this.indexes = new Map();
    this.stats = new TableStats();
    this.nextRowId = 1;
    this.liveCountHint = 0;
  }
  pkKeyFor(row) {
    if (this.primaryKey) return encodeComposite(this.primaryKey.map((c) => row[c] ?? null));
    return "rowid:" + row._rowid;
  }
  schemaJSON() {
    return { name: this.name, columns: this.columns.map((c) => ({ name: c.name, type: c.type, primaryKey: c.primaryKey, unique: c.unique, notNull: c.notNull, default: c.default && c.default.kind === "literal" ? c.default : undefined, references: c.references, check: c.check })), primaryKey: this.primaryKey, uniqueSets: this.uniqueSets, checks: this.checks, nextRowId: this.nextRowId, indexes: [...this.indexes.values()].map((i) => ({ name: i.name, column: i.column, kind: i instanceof HashIndex ? "hash" : "btree", unique: i.unique })) };
  }
}
export class Transaction {
  constructor(db, id, opts = {}) {
    this.db = db;
    this.id = id;
    this.isolation = normalizeIsolation(opts.isolation);
    this.state = "active";
    this.snapshot = this.isolation === "REPEATABLE_READ" || this.isolation === "SERIALIZABLE" ? Snapshot.latest(db) : null;
    this.writeSet = [];
    this.undoStack = [];
    this.readSet = new Set();
    this.predicateReads = [];
    this.savepoints = new Map();
    this.startedAt = Date.now();
    this.statementCount = 0;
    this.firstLsn = null;
    this.lastLsn = null;
  }
  assertActive() { if (this.state !== "active") throw new DbError(`transaction ${this.id} is ${this.state}`, "TXN_NOT_ACTIVE"); }
  statementSnapshot() {
    if (this.isolation === "READ_COMMITTED" || this.isolation === "READ_UNCOMMITTED") return Snapshot.latest(this.db);
    return this.snapshot;
  }
  insert(table, row) { return this.db._insert(this, table, row); }
  update(table, patch, predicate) { return this.db._updateWhere(this, table, patch, predicate); }
  delete(table, predicate) { return this.db._deleteWhere(this, table, predicate); }
  get(table, pkValue) { return this.db._getByPk(this, table, pkValue); }
  scan(table, predicate) { return this.db._scanTable(this, table, predicate); }
  query(sql, params = []) { return this.db._executeInTxn(this, sql, params); }
  savepoint(name) {
    this.assertActive();
    this.savepoints.set(name, { undoLength: this.undoStack.length, writeLength: this.writeSet.length });
    this.db._wal(this, "SAVEPOINT", { name });
    return name;
  }
  rollbackTo(name) {
    this.assertActive();
    const sp = this.savepoints.get(name);
    if (!sp) throw new DbError(`unknown savepoint ${name}`, "UNKNOWN_SAVEPOINT");
    this.db._rollbackUndo(this, sp.undoLength);
    this.writeSet.length = sp.writeLength;
    this.db._wal(this, "ROLLBACK_TO", { name });
    for (const key of [...this.savepoints.keys()]) if (key !== name && this.savepoints.get(key).undoLength > sp.undoLength) this.savepoints.delete(key);
  }
  releaseSavepoint(name) {
    this.assertActive();
    if (!this.savepoints.delete(name)) throw new DbError(`unknown savepoint ${name}`, "UNKNOWN_SAVEPOINT");
  }
  commit() { return this.db._commit(this); }
  abort() { return this.db._abort(this); }
  rollback() { return this.abort(); }
}
export class Database {
  constructor(opts = {}) {
    this.tables = new Map();
    this.wal = new WriteAheadLog({ segmentSize: opts.walSegmentSize });
    this.locks = new LockManager({ timeoutMs: opts.lockTimeoutMs });
    this.activeTxns = new Map();
    this.nextTxnId = 1;
    this.commitCounter = 0;
    this.currentTxn = null;
    this.role = opts.role || "primary";
    this.defaultIsolation = normalizeIsolation(opts.isolation);
    this.committedWriteLog = [];
    this.checkpoints = new CheckpointManager(this);
    this.replication = new ReplicationPrimary(this);
    this.pendingReplicaTxns = new Map();
    this.queryCount = 0;
    this.abortedTxns = 0;
    this.committedTxns = 0;
    this.createdAt = Date.now();
  }
  _wal(txn, type, payload) {
    const record = this.wal.append(type, txn ? txn.id : 0, payload);
    if (txn) { if (txn.firstLsn === null) txn.firstLsn = record.lsn; txn.lastLsn = record.lsn; }
    return record;
  }
  begin(opts = {}) {
    const txn = new Transaction(this, this.nextTxnId++, { isolation: opts.isolation || this.defaultIsolation });
    this.activeTxns.set(txn.id, txn);
    this._wal(txn, "BEGIN", { isolation: txn.isolation });
    return txn;
  }
  _table(name) {
    const table = this.tables.get(name);
    if (!table) throw new DbError(`unknown table ${name}`, "UNKNOWN_TABLE");
    return table;
  }
  createTable(name, columns, opts = {}) {
    if (!opts.skipWal) this._assertWritable();
    if (this.tables.has(name)) {
      if (opts.ifNotExists) return this.tables.get(name);
      throw new DbError(`table ${name} already exists`, "TABLE_EXISTS");
    }
    const seen = new Set();
    for (const c of columns) {
      if (seen.has(c.name)) throw new DbError(`duplicate column ${c.name}`);
      seen.add(c.name);
    }
    const table = new Table(name, columns, opts);
    this.tables.set(name, table);
    for (const col of table.columns) {
      if (col.unique && !(table.primaryKey && table.primaryKey.length === 1 && table.primaryKey[0] === col.name)) {
        this._createIndexInternal(table, `${name}_${col.name}_unique`, col.name, "btree", true);
      }
    }
    if (!opts.skipWal) this._wal(opts.txn || null, "DDL", { op: "createTable", schema: table.schemaJSON() });
    return table;
  }
  dropTable(name, opts = {}) {
    if (!this.tables.has(name)) {
      if (opts.ifExists) return false;
      throw new DbError(`unknown table ${name}`, "UNKNOWN_TABLE");
    }
    for (const other of this.tables.values()) {
      if (other.name === name) continue;
      for (const col of other.columns) if (col.references && col.references.table === name) throw new ConstraintError(`cannot drop ${name}: referenced by ${other.name}.${col.name}`);
    }
    this.tables.delete(name);
    if (!opts.skipWal) this._wal(opts.txn || null, "DDL", { op: "dropTable", name });
    return true;
  }
  _createIndexInternal(table, name, column, kind, unique) {
    if (!table.columnMap.has(column)) throw new DbError(`unknown column ${table.name}.${column}`, "UNKNOWN_COLUMN");
    for (const t of this.tables.values()) if (t.indexes.has(name)) throw new DbError(`index ${name} already exists`, "INDEX_EXISTS");
    const index = kind === "hash" ? new HashIndex(name, column, { unique }) : new BTreeIndex(name, column, { unique });
    for (const [pkKey, chain] of table.chains) {
      for (const v of chain.versions) if (!v.abortedCreate) index.insert(v.row[column] ?? null, pkKey);
    }
    table.indexes.set(name, index);
    if (unique && !table.uniqueSets.some((cols) => cols.length === 1 && cols[0] === column)) table.uniqueSets.push([column]);
    return index;
  }
  createIndex(name, tableName, column, opts = {}) {
    const table = this._table(tableName);
    const index = this._createIndexInternal(table, name, column, opts.kind || "btree", !!opts.unique);
    if (opts.unique) this._validateUniqueIndex(table, index);
    if (!opts.skipWal) this._wal(opts.txn || null, "DDL", { op: "createIndex", name, table: tableName, column, kind: opts.kind || "btree", unique: !!opts.unique });
    return index;
  }
  _validateUniqueIndex(table, index) {
    const seen = new Map();
    for (const chain of table.chains.values()) {
      const v = chain.head();
      if (!v || v.commitTs === null || v.deleteCommitTs !== null) continue;
      const val = v.row[index.column];
      if (val === null || val === undefined) continue;
      const k = encodeKey(val);
      if (seen.has(k)) { table.indexes.delete(index.name); throw new ConstraintError(`unique index ${index.name} violated by duplicate ${index.column}=${val}`); }
      seen.set(k, true);
    }
  }
  dropIndex(name, opts = {}) {
    for (const table of this.tables.values()) {
      const idx = table.indexes.get(name);
      if (idx && table.indexes.delete(name)) {
        if (idx.unique && !table.columnMap.get(idx.column)?.unique) table.uniqueSets = table.uniqueSets.filter((cols) => !(cols.length === 1 && cols[0] === idx.column));
        if (!opts.skipWal) this._wal(opts.txn || null, "DDL", { op: "dropIndex", name });
        return true;
      }
    }
    if (opts.ifExists) return false;
    throw new DbError(`unknown index ${name}`, "UNKNOWN_INDEX");
  }
  _prepareRow(table, input, txn, excludePkKey = null) {
    const row = {};
    for (const key of Object.keys(input)) {
      if (key !== "_rowid" && !table.columnMap.has(key)) throw new DbError(`unknown column ${table.name}.${key}`, "UNKNOWN_COLUMN");
    }
    for (const col of table.columns) {
      let value = input[col.name];
      if (value === undefined && col.default !== undefined) value = col.default && col.default.kind === "literal" ? col.default.value : col.default;
      value = coerceValue(value === undefined ? null : value, col.type, col.name);
      if (value === null && col.notNull) throw new ConstraintError(`column ${table.name}.${col.name} must not be NULL`);
      row[col.name] = value;
    }
    row._rowid = input._rowid !== undefined ? input._rowid : table.nextRowId++;
    if (row._rowid >= table.nextRowId) table.nextRowId = row._rowid + 1;
    this._checkRowConstraints(table, row, txn, excludePkKey);
    return row;
  }
  _checkRowConstraints(table, row, txn, excludePkKey) {
    for (const col of table.columns) {
      if (col.check) {
        const r = evalExpr(col.check, row, {});
        if (r === false) throw new ConstraintError(`CHECK constraint failed on ${table.name}.${col.name}`);
      }
      if (col.references && row[col.name] !== null && row[col.name] !== undefined) {
        const parent = this._table(col.references.table);
        let found = false;
        for (const chain of parent.chains.values()) {
          const v = chain.visible(txn, txn ? txn.statementSnapshot() : Snapshot.latest(this));
          if (v && valuesEqual(v.row[col.references.column], row[col.name])) { found = true; break; }
        }
        if (!found) throw new ConstraintError(`foreign key violation: ${table.name}.${col.name}=${row[col.name]} not in ${col.references.table}(${col.references.column})`);
      }
    }
    for (const check of table.checks) {
      const r = evalExpr(check, row, {});
      if (r === false) throw new ConstraintError(`CHECK constraint failed on ${table.name}`);
    }
    for (const uniqueCols of table.uniqueSets) {
      if (uniqueCols.some((c) => row[c] === null || row[c] === undefined)) continue;
      for (const [pkKey, chain] of table.chains) {
        if (pkKey === excludePkKey) continue;
        for (const v of chain.versions) {
          if (v.abortedCreate) continue;
          if (v.deleteCommitTs !== null && v.deleteCommitTs !== undefined) continue;
          if (v.deletedBy !== null && v.deletedBy === (txn ? txn.id : -1)) continue;
          if (uniqueCols.every((c) => valuesEqual(v.row[c], row[c]))) {
            if (v.createdBy === (txn ? txn.id : -1) || v.commitTs !== null || true) {
              throw new ConstraintError(`unique constraint violated on ${table.name}(${uniqueCols.join(",")})`);
            }
          }
        }
      }
    }
  }
  _indexAdd(table, pkKey, row) { for (const index of table.indexes.values()) index.insert(row[index.column] ?? null, pkKey); }
  _indexRemove(table, pkKey, row) { for (const index of table.indexes.values()) index.delete(row[index.column] ?? null, pkKey); }
  _assertWritable() { if (this.role === 'replica') throw new DbError('replica is read-only; promote before writing', 'READ_ONLY_REPLICA'); }
  _insert(txn, tableName, input) {
    this._assertWritable();
    txn.assertActive();
    const table = this._table(tableName);
    this.locks.tryAcquire(txn.id, tableLockResource(tableName), "IX");
    const row = this._prepareRow(table, input, txn);
    const pkKey = table.pkKeyFor(row);
    const existing = table.chains.get(pkKey);
    if (existing) {
      for (const v of existing.versions) {
        if (v.abortedCreate) continue;
        const deletedCommitted = v.deleteCommitTs !== null && v.deleteCommitTs !== undefined;
        const deletedByMe = v.deletedBy === txn.id;
        if (!deletedCommitted && !deletedByMe && table.primaryKey) {
          throw new ConstraintError(`duplicate primary key on ${tableName}: ${table.primaryKey.map((c) => row[c]).join(",")}`);
        }
      }
    }
    this.locks.tryAcquire(txn.id, rowLockResource(tableName, pkKey), "X");
    const version = makeVersion({ row, createdBy: txn.id });
    if (!table.chains.has(pkKey)) table.chains.set(pkKey, new VersionChain(pkKey));
    table.chains.get(pkKey).append(version);
    this._indexAdd(table, pkKey, row);
    table.liveCountHint++;
    table.stats.inserts++;
    txn.writeSet.push({ table: tableName, pkKey, kind: "insert", version, after: cloneRow(row) });
    txn.undoStack.push({ kind: "insert", table: tableName, pkKey, version });
    this._wal(txn, "INSERT", { table: tableName, pkKey, row: cloneRow(row) });
    return this._publicRow(table, row);
  }
  _visibleEntries(txn, table, snapshot) {
    const out = [];
    for (const [pkKey, chain] of table.chains) {
      const v = chain.visible(txn, snapshot);
      if (v) out.push({ pkKey, version: v, row: v.row });
    }
    return out;
  }
  _scanTable(txn, tableName, predicate) {
    const table = this._table(tableName);
    const snapshot = txn ? txn.statementSnapshot() : Snapshot.latest(this);
    table.stats.seqScans++;
    if (txn) txn.predicateReads.push({ table: tableName, predicateFn: predicate || null, whereExpr: null });
    const rows = this._visibleEntries(txn, table, snapshot).map((e) => this._publicRow(table, e.row));
    if (txn) for (const e of this._visibleEntries(txn, table, snapshot)) txn.readSet.add(`${tableName}:${e.pkKey}`);
    return predicate ? rows.filter(predicate) : rows;
  }
  _getByPk(txn, tableName, pkValue) {
    const table = this._table(tableName);
    if (!table.primaryKey) throw new DbError(`table ${tableName} has no primary key`);
    const values = Array.isArray(pkValue) ? pkValue : [pkValue];
    const pkKey = encodeComposite(values);
    const chain = table.chains.get(pkKey);
    if (txn) txn.readSet.add(`${tableName}:${pkKey}`);
    if (!chain) return null;
    const v = chain.visible(txn, txn ? txn.statementSnapshot() : Snapshot.latest(this));
    return v ? this._publicRow(table, v.row) : null;
  }
  _publicRow(table, row) {
    const out = {};
    for (const col of table.columns) out[col.name] = row[col.name] instanceof Uint8Array ? Uint8Array.from(row[col.name]) : row[col.name] ?? null;
    return out;
  }
  _checkWriteConflict(txn, table, pkKey, chain) {
    for (const v of chain.versions) {
      if (v.createdBy !== txn.id && v.commitTs === null && !v.abortedCreate) throw new SerializationError(`write-write conflict on ${table.name}:${pkKey} with uncommitted txn ${v.createdBy}`);
      if (v.deletedBy !== null && v.deletedBy !== txn.id && v.deleteCommitTs === null && !v.abortedDelete) throw new SerializationError(`write-write conflict on ${table.name}:${pkKey} with uncommitted txn ${v.deletedBy}`);
      if ((txn.isolation === "REPEATABLE_READ" || txn.isolation === "SERIALIZABLE") && txn.snapshot) {
        if (v.createdBy !== txn.id && v.commitTs !== null && v.commitTs > txn.snapshot.commitTs) throw new SerializationError(`concurrent update on ${table.name}:${pkKey} after snapshot (first-updater-wins)`);
        if (v.deletedBy !== null && v.deletedBy !== txn.id && v.deleteCommitTs !== null && v.deleteCommitTs > txn.snapshot.commitTs) throw new SerializationError(`concurrent delete on ${table.name}:${pkKey} after snapshot (first-updater-wins)`);
      }
    }
  }
  _updateWhere(txn, tableName, patch, predicate, whereExpr = null) {
    this._assertWritable();
    txn.assertActive();
    const table = this._table(tableName);
    this.locks.tryAcquire(txn.id, tableLockResource(tableName), "IX");
    const snapshot = txn.statementSnapshot();
    let count = 0;
    for (const entry of this._visibleEntries(txn, table, snapshot)) {
      const publicRow = this._publicRow(table, entry.row);
      const match = whereExpr ? truthy(evalExpr(whereExpr, publicRow, {})) : predicate ? predicate(publicRow) : true;
      if (!match) continue;
      count += this._updateOne(txn, table, entry, patch, whereExpr);
    }
    return count;
  }
  _updateOne(txn, table, entry, patch, whereExpr) {
    const chain = table.chains.get(entry.pkKey);
    this._checkWriteConflict(txn, table, entry.pkKey, chain);
    this.locks.tryAcquire(txn.id, rowLockResource(table.name, entry.pkKey), "X");
    const patchValues = {};
    for (const [key, value] of Object.entries(patch)) {
      patchValues[key] = value && typeof value === "object" && value.kind ? evalExpr(value, this._publicRow(table, entry.row), {}) : value;
    }
    const merged = { ...this._publicRow(table, entry.row), ...patchValues, _rowid: entry.row._rowid };
    const newRow = this._prepareRow(table, merged, txn, entry.pkKey);
    newRow._rowid = entry.row._rowid;
    const newPkKey = table.pkKeyFor(newRow);
    if (newPkKey !== entry.pkKey) {
      const clash = table.chains.get(newPkKey);
      if (clash && clash.versions.some((v) => !v.abortedCreate && v.deleteCommitTs === null)) throw new ConstraintError(`duplicate primary key on ${table.name}`);
      this._checkReferencingChildren(table, entry.row);
      this.locks.tryAcquire(txn.id, rowLockResource(table.name, newPkKey), "X");
    }
    const before = cloneRow(entry.row);
    entry.version.deletedBy = txn.id;
    entry.version.abortedDelete = false;
    const version = makeVersion({ row: newRow, createdBy: txn.id, prevPkKey: entry.pkKey });
    if (!table.chains.has(newPkKey)) table.chains.set(newPkKey, new VersionChain(newPkKey));
    table.chains.get(newPkKey).append(version);
    this._indexAdd(table, newPkKey, newRow);
    table.stats.updates++;
    txn.writeSet.push({ table: table.name, pkKey: newPkKey, prevPkKey: entry.pkKey, kind: "update", version, before, after: cloneRow(newRow) });
    txn.undoStack.push({ kind: "update", table: table.name, pkKey: entry.pkKey, newPkKey, oldVersion: entry.version, newVersion: version });
    this._wal(txn, "UPDATE", { table: table.name, pkKey: entry.pkKey, newPkKey, before, after: cloneRow(newRow) });
    return 1;
  }
  _checkReferencingChildren(table, row) {
    for (const other of this.tables.values()) {
      for (const col of other.columns) {
        if (!col.references || col.references.table !== table.name) continue;
        const refVal = row[col.references.column];
        for (const chain of other.chains.values()) {
          const v = chain.head();
          if (v && v.commitTs !== null && v.deleteCommitTs === null && valuesEqual(v.row[col.name], refVal)) {
            throw new ConstraintError(`foreign key restrict: ${other.name}.${col.name} references ${table.name}(${col.references.column})=${refVal}`);
          }
        }
      }
    }
  }
  _deleteWhere(txn, tableName, predicate, whereExpr = null) {
    this._assertWritable();
    txn.assertActive();
    const table = this._table(tableName);
    this.locks.tryAcquire(txn.id, tableLockResource(tableName), "IX");
    const snapshot = txn.statementSnapshot();
    let count = 0;
    for (const entry of this._visibleEntries(txn, table, snapshot)) {
      const publicRow = this._publicRow(table, entry.row);
      const match = whereExpr ? truthy(evalExpr(whereExpr, publicRow, {})) : predicate ? predicate(publicRow) : true;
      if (!match) continue;
      const chain = table.chains.get(entry.pkKey);
      this._checkWriteConflict(txn, table, entry.pkKey, chain);
      this.locks.tryAcquire(txn.id, rowLockResource(tableName, entry.pkKey), "X");
      this._checkReferencingChildren(table, entry.row);
      entry.version.deletedBy = txn.id;
      entry.version.abortedDelete = false;
      table.liveCountHint = Math.max(0, table.liveCountHint - 1);
      table.stats.deletes++;
      txn.writeSet.push({ table: tableName, pkKey: entry.pkKey, kind: "delete", version: entry.version, before: cloneRow(entry.row) });
      txn.undoStack.push({ kind: "delete", table: tableName, pkKey: entry.pkKey, version: entry.version });
      this._wal(txn, "DELETE", { table: tableName, pkKey: entry.pkKey, before: cloneRow(entry.row) });
      count++;
    }
    return count;
  }
  _rollbackUndo(txn, targetLength) {
    while (txn.undoStack.length > targetLength) {
      const undo = txn.undoStack.pop();
      const table = this.tables.get(undo.table);
      if (!table) continue;
      if (undo.kind === "insert") {
        undo.version.abortedCreate = true;
        const chain = table.chains.get(undo.pkKey);
        if (chain) { chain.versions = chain.versions.filter((v) => v !== undo.version); if (chain.isEmpty()) table.chains.delete(undo.pkKey); }
        this._indexRemove(table, undo.pkKey, undo.version.row);
        table.liveCountHint = Math.max(0, table.liveCountHint - 1);
      } else if (undo.kind === "delete") {
        undo.version.deletedBy = null;
        undo.version.abortedDelete = true;
        table.liveCountHint++;
      } else if (undo.kind === "update") {
        undo.oldVersion.deletedBy = null;
        undo.oldVersion.abortedDelete = true;
        undo.newVersion.abortedCreate = true;
        const chain = table.chains.get(undo.newPkKey);
        if (chain) { chain.versions = chain.versions.filter((v) => v !== undo.newVersion); if (chain.isEmpty()) table.chains.delete(undo.newPkKey); }
        this._indexRemove(table, undo.newPkKey, undo.newVersion.row);
      }
    }
  }
  _validateSerializable(txn) {
    if (txn.isolation !== "SERIALIZABLE" || !txn.snapshot) return;
    for (const entry of this.committedWriteLog) {
      if (entry.commitTs <= txn.snapshot.commitTs || entry.txnId === txn.id) continue;
      for (const write of entry.writes) {
        if (txn.readSet.has(`${write.table}:${write.pkKey}`)) throw new SerializationError(`serializable conflict: txn ${entry.txnId} wrote ${write.table}:${write.pkKey} read by txn ${txn.id}`);
        if (write.prevPkKey && txn.readSet.has(`${write.table}:${write.prevPkKey}`)) throw new SerializationError(`serializable conflict on ${write.table}:${write.prevPkKey}`);
        for (const pred of txn.predicateReads) {
          if (pred.table !== write.table) continue;
          for (const image of [write.before, write.after]) {
            if (!image) continue;
            const table = this.tables.get(write.table);
            const publicRow = table ? this._publicRow(table, image) : image;
            let matches = false;
            try { matches = pred.whereExpr ? truthy(evalExpr(pred.whereExpr, publicRow, {})) : pred.predicateFn ? !!pred.predicateFn(publicRow) : true; } catch { matches = false; }
            if (matches) throw new SerializationError(`serializable predicate conflict: txn ${entry.txnId} wrote row matching predicate read on ${write.table}`);
          }
        }
      }
    }
  }
  _commit(txn) {
    txn.assertActive();
    try { this._validateSerializable(txn); }
    catch (e) { this._abort(txn); throw e; }
    const commitTs = ++this.commitCounter;
    for (const write of txn.writeSet) {
      if (write.kind === "insert") write.version.commitTs = commitTs;
      else if (write.kind === "delete") write.version.deleteCommitTs = commitTs;
      else if (write.kind === "update") {
        write.version.commitTs = commitTs;
        const table = this.tables.get(write.table);
        const oldChain = table ? table.chains.get(write.prevPkKey) : null;
        if (oldChain) for (const v of oldChain.versions) if (v.deletedBy === txn.id && v.deleteCommitTs === null) v.deleteCommitTs = commitTs;
      }
    }
    const record = this._wal(txn, "COMMIT", { commitTs, writes: txn.writeSet.length });
    this.wal.flush();
    txn.state = "committed";
    txn.commitTs = commitTs;
    this.activeTxns.delete(txn.id);
    this.locks.releaseAll(txn.id);
    this.committedTxns++;
    if (txn.writeSet.length) {
      this.committedWriteLog.push({ txnId: txn.id, commitTs, writes: txn.writeSet.map((w) => ({ table: w.table, pkKey: w.pkKey, prevPkKey: w.prevPkKey, before: w.before, after: w.after })) });
      if (this.committedWriteLog.length > 1000) this.committedWriteLog.splice(0, this.committedWriteLog.length - 1000);
    }
    if (this.currentTxn === txn) this.currentTxn = null;
    return { txnId: txn.id, commitTs, lsn: record.lsn, writes: txn.writeSet.length };
  }
  _abort(txn) {
    if (txn.state !== "active") return { txnId: txn.id, state: txn.state };
    this._rollbackUndo(txn, 0);
    if (txn.writeSet.length) this._wal(txn, "ABORT", { writes: txn.writeSet.length });
    txn.state = "aborted";
    this.activeTxns.delete(txn.id);
    this.locks.releaseAll(txn.id);
    this.abortedTxns++;
    if (this.currentTxn === txn) this.currentTxn = null;
    return { txnId: txn.id, state: "aborted" };
  }
  transaction(fn, opts = {}) {
    const txn = this.begin(opts);
    try {
      const result = fn(txn);
      if (result && typeof result.then === "function") {
        return result.then((r) => { txn.commit(); return r; }, (e) => { txn.abort(); throw e; });
      }
      txn.commit();
      return result;
    } catch (e) {
      if (txn.state === "active") txn.abort();
      throw e;
    }
  }
  insert(table, row) { return this.transaction((txn) => txn.insert(table, row)); }
  get(table, pk) { const txn = this.begin(); try { const r = txn.get(table, pk); txn.commit(); return r; } catch (e) { txn.abort(); throw e; } }
  scan(table, predicate) { const txn = this.begin(); try { const r = txn.scan(table, predicate); txn.commit(); return r; } catch (e) { txn.abort(); throw e; } }
  update(table, patch, predicate) { return this.transaction((txn) => txn.update(table, patch, predicate)); }
  delete(table, predicate) { return this.transaction((txn) => txn.delete(table, predicate)); }
  execute(sql, params = []) {
    this.queryCount++;
    const stmt = parseSql(sql, params);
    if (stmt.kind === "begin") {
      if (this.currentTxn) throw new DbError("transaction already active");
      this.currentTxn = this.begin();
      return { kind: "begin", txnId: this.currentTxn.id };
    }
    if (stmt.kind === "commit") {
      if (!this.currentTxn) throw new DbError("no active transaction");
      return { kind: "commit", ...this.currentTxn.commit() };
    }
    if (stmt.kind === "rollback") {
      if (!this.currentTxn) throw new DbError("no active transaction");
      return { kind: "rollback", ...this.currentTxn.abort() };
    }
    if (stmt.kind === "savepoint" || stmt.kind === "rollbackTo" || stmt.kind === "releaseSavepoint") {
      if (!this.currentTxn) throw new DbError("savepoint outside transaction");
      if (stmt.kind === "savepoint") this.currentTxn.savepoint(stmt.name);
      else if (stmt.kind === "rollbackTo") this.currentTxn.rollbackTo(stmt.name);
      else this.currentTxn.releaseSavepoint(stmt.name);
      return { kind: stmt.kind, name: stmt.name };
    }
    if (this.currentTxn) return this._executeStatement(this.currentTxn, stmt);
    if (["createTable", "dropTable", "createIndex", "dropIndex", "checkpoint", "vacuum", "analyze", "explain"].includes(stmt.kind)) {
      return this._executeStatement(null, stmt);
    }
    const txn = this.begin();
    try {
      const result = this._executeStatement(txn, stmt);
      txn.commit();
      return result;
    } catch (e) {
      if (txn.state === "active") txn.abort();
      throw e;
    }
  }
  _executeInTxn(txn, sql, params = []) {
    const stmt = parseSql(sql, params);
    if (["begin", "commit", "rollback"].includes(stmt.kind)) throw new DbError(`use txn methods instead of ${stmt.kind.toUpperCase()} inside transaction`);
    return this._executeStatement(txn, stmt);
  }
  _executeStatement(txn, stmt) {
    switch (stmt.kind) {
      case "createTable": {
        const table = this.createTable(stmt.name, stmt.columns, { ifNotExists: stmt.ifNotExists, primaryKey: (stmt.tableConstraints.find((c) => c.kind === "primaryKey") || {}).columns, uniqueSets: [...stmt.columns.filter((c) => c.unique).map((c) => [c.name]), ...stmt.tableConstraints.filter((c) => c.kind === "unique").map((c) => c.columns)], checks: stmt.tableConstraints.filter((c) => c.kind === "check").map((c) => c.expr), txn });
        return { kind: "createTable", table: table.name };
      }
      case "dropTable": return { kind: "dropTable", dropped: this.dropTable(stmt.name, { ifExists: stmt.ifExists, txn }) };
      case "createIndex": { const idx = this.createIndex(stmt.name, stmt.table, stmt.column, { kind: stmt.indexKind, unique: stmt.unique, txn }); return { kind: "createIndex", index: idx.name }; }
      case "dropIndex": return { kind: "dropIndex", dropped: this.dropIndex(stmt.name, { ifExists: stmt.ifExists, txn }) };
      case "insert": {
        const table = this._table(stmt.table);
        const columns = stmt.columns || table.columns.map((c) => c.name);
        let inserted = 0;
        for (const valueExprs of stmt.rows) {
          if (valueExprs.length !== columns.length) throw new DbError(`INSERT has ${valueExprs.length} values for ${columns.length} columns`);
          const row = {};
          columns.forEach((col, i) => { row[col] = evalExpr(valueExprs[i], {}, {}); });
          txn.insert(stmt.table, row);
          inserted++;
        }
        return { kind: "insert", rowsAffected: inserted };
      }
      case "update": {
        const patch = {};
        for (const a of stmt.assignments) patch[a.column] = a.expr;
        return { kind: "update", rowsAffected: this._updateWhere(txn, stmt.table, patch, null, stmt.where) };
      }
      case "delete": return { kind: "delete", rowsAffected: this._deleteWhere(txn, stmt.table, null, stmt.where) };
      case "select": return this._executeSelect(txn, stmt);
      case "explain": {
        const inner = stmt.statement;
        if (inner.kind !== "select") return { kind: "explain", plan: `${inner.kind} statement`, steps: [] };
        const plan = planSelect(inner, (name) => this._table(name));
        return { kind: "explain", plan: formatExplain(plan), steps: plan.steps, totalCost: plan.totalCost, estimatedRows: plan.estimatedRows };
      }
      case "checkpoint": { const cp = this.checkpoints.take(); return { kind: "checkpoint", lsn: cp.lsn, fuzzy: cp.fuzzy, bytes: cp.bytes, text: cp.text }; }
      case "vacuum": return { kind: "vacuum", ...this.vacuum(stmt.table) };
      case "analyze": return { kind: "analyze", tables: this.analyze(stmt.table) };
      default: throw new DbError(`unsupported statement ${stmt.kind}`);
    }
  }
  _qualifiedRow(table, alias, row) {
    const out = {};
    for (const col of table.columns) out[`${alias}.${col.name}`] = row[col.name] ?? null;
    return out;
  }
  _fetchBaseRows(txn, stmt) {
    const table = this._table(stmt.from.name);
    const alias = stmt.from.alias;
    const snapshot = txn ? txn.statementSnapshot() : Snapshot.latest(this);
    const access = planTableAccess(table, alias, stmt.joins.length ? null : stmt.where);
    let entries;
    if (access.access === "index" && access.index) {
      table.stats.indexScans++;
      let pkKeys = [];
      const range = access.range || {};
      if ("eq" in range) pkKeys = access.index.get(range.eq);
      else if (range.in) for (const v of range.in) pkKeys.push(...access.index.get(v));
      else if (access.index.range) pkKeys = access.index.range(range.lo ?? null, range.hi ?? null, { loInclusive: range.loInclusive, hiInclusive: range.hiInclusive });
      else pkKeys = access.index.entries().map(([, pk]) => pk);
      const seen = new Set();
      entries = [];
      for (const pkKey of pkKeys) {
        if (seen.has(pkKey)) continue;
        seen.add(pkKey);
        const chain = table.chains.get(pkKey);
        if (!chain) continue;
        const v = chain.visible(txn, snapshot);
        if (v) entries.push({ pkKey, version: v, row: v.row });
      }
    } else if (access.access === "pk") {
      table.stats.indexScans++;
      const pkKey = encodeComposite([access.range.eq]);
      const chain = table.chains.get(pkKey);
      const v = chain ? chain.visible(txn, snapshot) : null;
      entries = v ? [{ pkKey, version: v, row: v.row }] : [];
    } else {
      table.stats.seqScans++;
      entries = this._visibleEntries(txn, table, snapshot);
    }
    if (txn) {
      for (const e of entries) txn.readSet.add(`${table.name}:${e.pkKey}`);
      txn.predicateReads.push({ table: table.name, whereExpr: stmt.where, predicateFn: null });
    }
    return { table, alias, access, rows: entries.map((e) => this._qualifiedRow(table, alias, e.row)) };
  }
  _executeSelect(txn, stmt) {
    const base = this._fetchBaseRows(txn, stmt);
    let rows = base.rows;
    const tableRefs = [{ table: base.table, alias: base.alias }];
    for (const join of stmt.joins) {
      const joinTable = this._table(join.table.name);
      const snapshot = txn ? txn.statementSnapshot() : Snapshot.latest(this);
      const rightRows = this._visibleEntries(txn, joinTable, snapshot).map((e) => this._qualifiedRow(joinTable, join.table.alias, e.row));
      if (txn) txn.predicateReads.push({ table: joinTable.name, whereExpr: null, predicateFn: null });
      const rightColumns = joinTable.columns.map((c) => `${join.table.alias}.${c.name}`);
      const eqPairs = extractEqualityKeys(join.on);
      const leftAliases = new Set(tableRefs.map((t) => t.alias));
      let usable = null;
      for (const [a, b] of eqPairs) {
        if (leftAliases.has(a.table) && b.table === join.table.alias) usable = [a, b];
        else if (leftAliases.has(b.table) && a.table === join.table.alias) usable = [b, a];
      }
      const jp = planJoin(Math.max(rows.length, 1), Math.max(rightRows.length, 1), !!usable);
      if (usable && jp.method === "hash" && join.joinType !== "right") {
        rows = hashJoin(rows, rightRows, usable[0], usable[1], {}, join.joinType, rightColumns);
        if (join.on.kind !== "compare") rows = filterRows(rows, join.on, {});
      } else {
        rows = nestedLoopJoin(rows, rightRows, join.on, {}, join.joinType, rightColumns);
      }
      tableRefs.push({ table: joinTable, alias: join.table.alias });
    }
    if (stmt.where) rows = filterRows(rows, stmt.where, {});
    const hasAgg = stmt.projections.some((p) => p.kind === "expr" && exprContainsAggregate(p.expr)) || (stmt.having && exprContainsAggregate(stmt.having));
    let items;
    if (stmt.groupBy.length || hasAgg) {
      const groups = groupRows(rows, stmt.groupBy, {});
      items = [];
      for (const group of groups) {
        const representative = group.rows[0] || Object.fromEntries(tableRefs.flatMap(({ table, alias }) => table.columns.map((c) => [`${alias}.${c.name}`, null])));
        const aggStates = new Map();
        if (stmt.having && !truthy(evalAggregatedExpr(stmt.having, group.rows, representative, {}, aggStates))) continue;
        const output = this._project(stmt, representative, tableRefs, (expr) => evalAggregatedExpr(expr, group.rows, representative, {}, aggStates));
        items.push({ source: representative, output, groupRows: group.rows, aggStates });
      }
    } else {
      items = rows.map((row) => ({ source: row, output: this._project(stmt, row, tableRefs, (expr) => evalExpr(expr, row, {})) }));
    }
    if (stmt.distinct) {
      const cols = items.length ? Object.keys(items[0].output) : [];
      const seen = new Set();
      items = items.filter((item) => {
        const key = encodeComposite(cols.map((c) => item.output[c] ?? null));
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    }
    if (stmt.orderBy.length) {
      const evalOrder = (expr, item) => {
        if (expr.kind === "column" && !expr.table && expr.name in item.output) return item.output[expr.name];
        if (item.groupRows) return evalAggregatedExpr(expr, item.groupRows, item.source, {}, item.aggStates);
        return evalExpr(expr, item.source, {});
      };
      const decorated = items.map((item, idx) => ({ item, idx, keys: stmt.orderBy.map((o) => evalOrder(o.expr, item)) }));
      decorated.sort((a, b) => {
        for (let i = 0; i < stmt.orderBy.length; i++) {
          const av = a.keys[i];
          const bv = b.keys[i];
          let c = 0;
          if (av === null && bv !== null) c = -1;
          else if (av !== null && bv === null) c = 1;
          else if (av !== null && bv !== null) c = av < bv ? -1 : av > bv ? 1 : 0;
          if (c !== 0) return stmt.orderBy[i].dir === "desc" ? -c : c;
        }
        return a.idx - b.idx;
      });
      items = decorated.map((d) => d.item);
    }
    const total = items.length;
    if (stmt.offset) items = items.slice(stmt.offset);
    if (stmt.limit !== null) items = items.slice(0, stmt.limit);
    const resultRows = items.map((i) => i.output);
    const columns = resultRows.length ? Object.keys(resultRows[0]) : this._projectionColumns(stmt, tableRefs);
    return { kind: "select", columns, rows: resultRows, rowCount: resultRows.length, totalBeforeLimit: total, access: base.access.access, index: base.access.index ? base.access.index.name : null };
  }
  _projectionColumns(stmt, tableRefs) {
    const cols = [];
    for (const p of stmt.projections) {
      if (p.kind === "star") for (const { table } of tableRefs) for (const c of table.columns) cols.push(c.name);
      else if (p.expr && p.expr.kind === "qualifiedStar") { const ref = tableRefs.find((t) => t.alias === p.expr.table); if (ref) for (const c of ref.table.columns) cols.push(c.name); }
      else cols.push(p.alias || (p.expr.kind === "column" ? p.expr.name : exprToString(p.expr)));
    }
    return cols;
  }
  _project(stmt, row, tableRefs, evalFn) {
    const out = {};
    for (const p of stmt.projections) {
      if (p.kind === "star") {
        for (const { table, alias } of tableRefs) for (const c of table.columns) out[c.name] = row[`${alias}.${c.name}`] ?? null;
        continue;
      }
      if (p.expr.kind === "qualifiedStar") {
        const ref = tableRefs.find((t) => t.alias === p.expr.table);
        if (!ref) throw new DbError(`unknown table alias ${p.expr.table}`);
        for (const c of ref.table.columns) out[c.name] = row[`${ref.alias}.${c.name}`] ?? null;
        continue;
      }
      const name = p.alias || (p.expr.kind === "column" ? p.expr.name : exprToString(p.expr));
      out[name] = evalFn(p.expr);
    }
    return out;
  }
  analyze(tableName = null) {
    const names = tableName ? [tableName] : [...this.tables.keys()];
    for (const name of names) {
      const table = this._table(name);
      const rows = this._visibleEntries(null, table, Snapshot.latest(this)).map((e) => this._publicRow(table, e.row));
      table.stats.analyze(rows, table.columns);
      table.stats.totalVersions = [...table.chains.values()].reduce((n, c) => n + c.versions.length, 0);
      table.liveCountHint = rows.length;
    }
    return names;
  }
  vacuum(tableName = null) {
    const horizon = oldestActiveSnapshot(this.activeTxns, this.commitCounter);
    const activeIds = new Set(this.activeTxns.keys());
    const names = tableName ? [tableName] : [...this.tables.keys()];
    let removedVersions = 0;
    let removedChains = 0;
    for (const name of names) {
      const table = this._table(name);
      const before = new Map();
      for (const [pkKey, chain] of table.chains) before.set(pkKey, [...chain.versions]);
      const result = vacuumTable(table, horizon, activeIds);
      removedVersions += result.removedVersions;
      removedChains += result.removedChains;
      for (const [pkKey, versions] of before) {
        const chain = table.chains.get(pkKey);
        const kept = chain ? new Set(chain.versions) : new Set();
        for (const v of versions) if (!kept.has(v)) this._indexRemove(table, pkKey, v.row);
      }
      table.stats.deadVersions = 0;
      table.stats.totalVersions = [...table.chains.values()].reduce((n, c) => n + c.versions.length, 0);
    }
    return { removedVersions, removedChains, horizon };
  }
  exportState() {
    const tables = {};
    for (const table of this.tables.values()) {
      const rows = [];
      for (const chain of table.chains.values()) {
        const v = chain.visible(null, Snapshot.latest(this));
        if (v) rows.push(cloneRow(v.row));
      }
      tables[table.name] = { schema: table.schemaJSON(), rows };
    }
    return { tables, nextTxnId: this.nextTxnId, commitCounter: this.commitCounter, walLastLsn: this.wal.lastLsn };
  }
  importState(state) {
    this.tables.clear();
    this.activeTxns.clear();
    this.currentTxn = null;
    for (const entry of Object.values(state.tables || {})) {
      const schema = entry.schema;
      const table = this.createTable(schema.name, schema.columns, { primaryKey: schema.primaryKey, uniqueSets: schema.uniqueSets, checks: schema.checks, skipWal: true });
      table.nextRowId = schema.nextRowId || 1;
      for (const idx of schema.indexes || []) {
        if (!table.indexes.has(idx.name)) this._createIndexInternal(table, idx.name, idx.column, idx.kind, idx.unique);
      }
      for (const row of entry.rows) this._applyInsertDirect(table, row);
      table.liveCountHint = entry.rows.length;
      table.stats.rowCount = entry.rows.length;
    }
    this.nextTxnId = state.nextTxnId || this.nextTxnId;
    if (state.walLastLsn && state.walLastLsn >= this.wal.nextLsn) { this.wal.nextLsn = state.walLastLsn + 1; this.wal.lastLsn = state.walLastLsn; }
    this.commitCounter = state.commitCounter || 0;
  }
  _applyInsertDirect(table, row) {
    const pkKey = table.pkKeyFor(row);
    const existing = table.chains.get(pkKey);
    if (existing) for (const v of existing.versions) if (v.deleteCommitTs === null) v.deleteCommitTs = this.commitCounter;
    const version = makeVersion({ row, createdBy: 0, commitTs: this.commitCounter });
    if (!table.chains.has(pkKey)) table.chains.set(pkKey, new VersionChain(pkKey));
    table.chains.get(pkKey).append(version);
    this._indexAdd(table, pkKey, row);
    if (row._rowid >= table.nextRowId) table.nextRowId = row._rowid + 1;
    return pkKey;
  }
  applyWalRecord(record) {
    const { type, txnId, payload } = record;
    if (type === "BEGIN") { this.pendingReplicaTxns.set(txnId, []); return; }
    if (type === "INSERT" || type === "UPDATE" || type === "DELETE" || (type === "DDL" && txnId)) {
      if (!this.pendingReplicaTxns.has(txnId)) this.pendingReplicaTxns.set(txnId, []);
      this.pendingReplicaTxns.get(txnId).push(record);
      return;
    }
    if (type === "COMMIT") {
      const ops = this.pendingReplicaTxns.get(txnId) || [];
      this.commitCounter = Math.max(this.commitCounter + 1, payload.commitTs || 0);
      for (const op of ops) this._applyOpDirect(op);
      this.pendingReplicaTxns.delete(txnId);
      if (txnId >= this.nextTxnId) this.nextTxnId = txnId + 1;
      return;
    }
    if (type === "ABORT") { this.pendingReplicaTxns.delete(txnId); return; }
    if (type === "DDL") this._applyDdlDirect(payload);
  }
  _applyDdlDirect(payload) {
    if (payload.op === "createTable") {
      if (!this.tables.has(payload.schema.name)) {
        const table = this.createTable(payload.schema.name, payload.schema.columns, { primaryKey: payload.schema.primaryKey, uniqueSets: payload.schema.uniqueSets, checks: payload.schema.checks, skipWal: true });
        for (const idx of payload.schema.indexes || []) if (!table.indexes.has(idx.name)) this._createIndexInternal(table, idx.name, idx.column, idx.kind, idx.unique);
      }
    } else if (payload.op === "dropTable") {
      this.tables.delete(payload.name);
    } else if (payload.op === "createIndex") {
      const table = this.tables.get(payload.table);
      if (table && !table.indexes.has(payload.name)) this._createIndexInternal(table, payload.name, payload.column, payload.kind, payload.unique);
    } else if (payload.op === "dropIndex") {
      for (const table of this.tables.values()) table.indexes.delete(payload.name);
    }
  }
  _applyOpDirect(record) {
    const { type, payload } = record;
    if (type === "DDL") { this._applyDdlDirect(payload); return; }
    const table = this.tables.get(payload.table);
    if (!table) throw new DbError(`recovery: unknown table ${payload.table}`);
    if (type === "INSERT") {
      this._applyInsertDirect(table, payload.row);
      table.liveCountHint++;
    } else if (type === "UPDATE") {
      const oldChain = table.chains.get(payload.pkKey);
      if (oldChain) for (const v of oldChain.versions) if (v.deleteCommitTs === null) v.deleteCommitTs = this.commitCounter;
      this._applyInsertDirect(table, payload.after);
    } else if (type === "DELETE") {
      const chain = table.chains.get(payload.pkKey);
      if (chain) for (const v of chain.versions) if (v.deleteCommitTs === null) v.deleteCommitTs = this.commitCounter;
      table.liveCountHint = Math.max(0, table.liveCountHint - 1);
    }
  }
  static recover(walBytes, opts = {}) {
    const db = new Database(opts);
    let checkpointInfo = null;
    if (opts.checkpointText) checkpointInfo = db.checkpoints.restore(opts.checkpointText);
    const bytes = typeof walBytes === "string" ? base64ToBytes(walBytes) : walBytes;
    const scan = scanWal(bytes);
    const analysis = analyzeRecovery(scan.records);
    const checkpointLsn = checkpointInfo ? checkpointInfo.checkpointLsn : 0;
    let replayed = 0;
    for (const record of scan.records) {
      if (record.lsn <= checkpointLsn && checkpointInfo) continue;
      db.applyWalRecord(record);
      replayed++;
    }
    db.wal = WriteAheadLog.fromBytes(bytes.slice(0, scan.validBytes)).wal;
    if (analysis.maxTxnId >= db.nextTxnId) db.nextTxnId = analysis.maxTxnId + 1;
    for (const table of db.tables.values()) {
      table.liveCountHint = db._visibleEntries(null, table, Snapshot.latest(db)).length;
      table.stats.rowCount = table.liveCountHint;
    }
    const report = { recordsScanned: scan.records.length, replayed, validBytes: scan.validBytes, totalBytes: scan.totalBytes, corruptTail: scan.error, committedTxns: analysis.committed.length, abortedTxns: analysis.aborted.length, loserTxns: analysis.loser.map((t) => t.txnId), undoOps: analysis.undoOps.length, redoOps: analysis.redoOps.length, lastCheckpointLsn: analysis.lastCheckpointLsn };
    return { db, report };
  }
  tableInfo(name) {
    const table = this._table(name);
    const live = this._visibleEntries(null, table, Snapshot.latest(this)).length;
    const totalVersions = [...table.chains.values()].reduce((n, c) => n + c.versions.length, 0);
    return { name, columns: table.columns.map((c) => ({ name: c.name, type: c.type, primaryKey: c.primaryKey, unique: c.unique, notNull: c.notNull })), primaryKey: table.primaryKey, liveRows: live, chains: table.chains.size, totalVersions, deadVersions: totalVersions - live, indexes: [...table.indexes.values()].map((i) => i.stats()), stats: table.stats.toJSON() };
  }
  stats() {
    return { role: this.role, tables: [...this.tables.keys()], activeTxns: this.activeTxns.size, committedTxns: this.committedTxns, abortedTxns: this.abortedTxns, commitCounter: this.commitCounter, nextTxnId: this.nextTxnId, queryCount: this.queryCount, wal: this.wal.stats(), locks: this.locks.stats(), checkpoints: this.checkpoints.stats(), replication: this.replication.stats() };
  }
  validateIndexes() {
    const results = [];
    for (const table of this.tables.values()) for (const index of table.indexes.values()) results.push({ table: table.name, ...index.validate(), index: index.name });
    return { ok: results.every((r) => r.ok), results };
  }
}
