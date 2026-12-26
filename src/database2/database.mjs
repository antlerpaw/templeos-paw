import { BPlusTree } from "./btree.mjs";
import { MvccStore } from "./mvcc.mjs";
import { Pager } from "./pager.mjs";
import {
  containsAggregate,
  expressionToString,
  parseSql,
} from "./sql.mjs";
import {
  ByteReader,
  ByteWriter,
  ConflictError,
  ConstraintError,
  CorruptionError,
  DatabaseError,
  buildHistogram,
  compareValues,
  crc32,
  deepClone,
  encodeCompositeKey,
  estimateEqualitySelectivity,
  stableStringify,
  summarizeNumbers,
  utf8Decode,
  utf8Encode,
} from "./util.mjs";
import { WriteAheadLog, recoverFromWal } from "./wal.mjs";

export const BACKUP_MAGIC = "PAWBACK2";

export class TableIndex {
  constructor(definition, pager, order) {
    this.name = definition.name;
    this.table = definition.table;
    this.columns = [...definition.columns];
    this.unique = definition.unique ?? false;
    this.internal = definition.internal ?? false;
    this.tree = new BPlusTree({
      pager,
      order,
      rootId: definition.rootId ?? -1,
      size: definition.size,
    });
  }
  keyFor(row, pkKey) {
    const values = this.columns.map((column) => row[column] ?? null);
    return `${encodeCompositeKey(values)}\u0003${String(pkKey)}`;
  }
  prefixFor(values) {
    return `${encodeCompositeKey(values)}\u0003`;
  }
  add(row, pkKey) {
    this.tree.insert(this.keyFor(row, pkKey), pkKey);
  }
  remove(row, pkKey) {
    this.tree.delete(this.keyFor(row, pkKey));
  }
  lookupEquality(values) {
    const prefix = this.prefixFor(values);
    const results = [];
    for (const [key, pkKey] of this.tree.rangeScan({ start: prefix })) {
      if (!String(key).startsWith(prefix)) {
        break;
      }
      results.push(pkKey);
    }
    return results;
  }
  lookupRange(firstColumnLow, firstColumnHigh) {
    const results = [];
    const start =
      firstColumnLow === undefined
        ? undefined
        : encodeCompositeKey([firstColumnLow]);
    for (const [key, pkKey] of this.tree.rangeScan({ start })) {
      if (firstColumnHigh !== undefined) {
        const highPrefix = encodeCompositeKey([firstColumnHigh]);
        if (String(key) > `${highPrefix}\uffff`) {
          break;
        }
      }
      results.push(pkKey);
    }
    return results;
  }
  serialize() {
    return {
      name: this.name,
      table: this.table,
      columns: this.columns,
      unique: this.unique,
      internal: this.internal,
      rootId: this.tree.rootId,
      size: this.tree.size,
    };
  }
}

export class Table {
  constructor(definition, pager, order) {
    this.name = definition.name;
    this.columns = definition.columns.map((column) => ({ ...column }));
    this.columnMap = new Map(this.columns.map((c) => [c.name, c]));
    this.primaryKey = [...(definition.primaryKey ?? [])];
    this.uniqueSets = deepClone(definition.uniqueSets ?? []);
    this.checks = deepClone(definition.checks ?? []);
    this.nextRowid = definition.nextRowid ?? 1;
    this.nextAuto = { ...(definition.nextAuto ?? {}) };
    this.tree = new BPlusTree({
      pager,
      order,
      rootId: definition.rootId ?? -1,
      size: definition.size,
    });
    this.indexes = new Map();
    this.columnStats = definition.columnStats ?? {};
  }
  get rowCount() {
    return this.tree.size;
  }
  pkKeyFor(row) {
    if (this.primaryKey.length === 0) {
      return row.__rowid;
    }
    if (this.primaryKey.length === 1) {
      const value = row[this.primaryKey[0]];
      if (typeof value === "string" || typeof value === "number") {
        return value;
      }
      return encodeCompositeKey([value]);
    }
    return encodeCompositeKey(this.primaryKey.map((c) => row[c] ?? null));
  }
  serialize() {
    return {
      name: this.name,
      columns: this.columns,
      primaryKey: this.primaryKey,
      uniqueSets: this.uniqueSets,
      checks: this.checks,
      nextRowid: this.nextRowid,
      nextAuto: this.nextAuto,
      rootId: this.tree.rootId,
      size: this.tree.size,
      columnStats: this.columnStats,
    };
  }
}

export class Database {
  constructor(options = {}) {
    this.pageSize = options.pageSize ?? 8192;
    this.cacheCapacity = options.cacheCapacity ?? 128;
    this.treeOrder = options.treeOrder ?? 24;
    this.pager = new Pager({
      pageSize: this.pageSize,
      cacheCapacity: this.cacheCapacity,
    });
    this.wal = new WriteAheadLog();
    this.mvcc = new MvccStore();
    this.tables = new Map();
    this.indexes = new Map();
    this.currentTx = null;
    this.nextSqlTxid = 1;
    this.rowVersions = new Map();
    this.commitStamp = 0;
    this.stats = {
      queries: 0,
      mutations: 0,
      rowsRead: 0,
      rowsWritten: 0,
      indexScans: 0,
      seqScans: 0,
      joins: 0,
      hashJoins: 0,
      rollbacks: 0,
      commits: 0,
    };
    this.statementCache = new Map();
    if (options.backup) {
      this.restore(options.backup);
    }
  }
  prepare(sql) {
    let statement = this.statementCache.get(sql);
    if (!statement) {
      statement = parseSql(sql);
      if (this.statementCache.size > 256) {
        this.statementCache.clear();
      }
      this.statementCache.set(sql, statement);
    }
    return statement;
  }
  execute(sql, params = []) {
    const statement = params.length > 0 ? parseSql(sql, params) : this.prepare(sql);
    return this.executeStatement(statement, sql);
  }
  query(sql, params = []) {
    const result = this.execute(sql, params);
    return result.rows ?? [];
  }
  run(sql, params = []) {
    return this.execute(sql, params);
  }
  executeStatement(statement, sqlText = "") {
    this.stats.queries++;
    let result;
    switch (statement.kind) {
      case "createTable":
        result = this.createTable(statement);
        break;
      case "createIndex":
        result = this.createIndex(statement);
        break;
      case "dropTable":
        result = this.dropTable(statement);
        break;
      case "dropIndex":
        result = this.dropIndex(statement);
        break;
      case "insert":
        result = this.insertRows(statement);
        break;
      case "select":
        result = this.selectRows(statement);
        break;
      case "update":
        result = this.updateRows(statement);
        break;
      case "delete":
        result = this.deleteRows(statement);
        break;
      case "begin":
        result = this.beginSqlTransaction();
        break;
      case "commit":
        result = this.commitSqlTransaction();
        break;
      case "rollback":
        result = this.rollbackSqlTransaction();
        break;
      case "vacuum":
        result = { changes: 0, vacuum: this.vacuum() };
        break;
      case "analyze":
        result = { changes: 0, analyze: this.analyze() };
        break;
      default:
        throw new DatabaseError(`unsupported statement ${statement.kind}`, "SQL");
    }
    if (statement.explain && statement.kind === "select") {
      result.plan = this.planSelect(statement);
    }
    result.sql = sqlText;
    return result;
  }
  requireTable(name) {
    const table = this.tables.get(name);
    if (!table) {
      throw new DatabaseError(`no such table: ${name}`, "SCHEMA");
    }
    return table;
  }
  logMutation(payload) {
    const txid = this.currentTx ? this.currentTx.txid : 0;
    this.wal.appendMutation(txid, payload);
    this.pager.setLsn(this.wal.lastLsn);
  }
  logDdl(payload) {
    this.wal.appendDdl(payload);
    this.pager.setLsn(this.wal.lastLsn);
  }
  createTable(statement, options = {}) {
    if (this.tables.has(statement.name)) {
      if (statement.ifNotExists) {
        return { changes: 0, created: false };
      }
      throw new DatabaseError(`table ${statement.name} already exists`, "SCHEMA");
    }
    const seen = new Set();
    for (const column of statement.columns) {
      if (seen.has(column.name)) {
        throw new DatabaseError(`duplicate column ${column.name}`, "SCHEMA");
      }
      seen.add(column.name);
    }
    const primaryKey = [];
    const uniqueSets = [];
    const checks = [];
    for (const column of statement.columns) {
      if (column.primaryKey) {
        primaryKey.push(column.name);
      }
      if (column.unique) {
        uniqueSets.push([column.name]);
      }
      if (column.check) {
        checks.push(column.check);
      }
    }
    for (const constraint of statement.tableConstraints ?? []) {
      if (constraint.type === "primaryKey") {
        if (primaryKey.length > 0) {
          throw new DatabaseError("multiple primary keys", "SCHEMA");
        }
        primaryKey.push(...constraint.columns);
      } else if (constraint.type === "unique") {
        uniqueSets.push([...constraint.columns]);
      } else if (constraint.type === "check") {
        checks.push(constraint.expr);
      }
    }
    for (const columnName of primaryKey) {
      if (!seen.has(columnName)) {
        throw new DatabaseError(`primary key column ${columnName} missing`, "SCHEMA");
      }
    }
    for (const set of uniqueSets) {
      for (const columnName of set) {
        if (!seen.has(columnName)) {
          throw new DatabaseError(`unique column ${columnName} missing`, "SCHEMA");
        }
      }
    }
    const columns = statement.columns.map((column) => ({
      name: column.name,
      type: column.type,
      primaryKey: primaryKey.includes(column.name),
      notNull: column.notNull || primaryKey.includes(column.name),
      unique: column.unique ?? false,
      autoincrement: column.autoincrement ?? false,
      hasDefault: column.defaultValue !== undefined,
      defaultValue: column.defaultValue ?? null,
      check: column.check ?? null,
      references: column.references ?? null,
      referencesColumn: column.referencesColumn ?? null,
    }));
    const table = new Table(
      {
        name: statement.name,
        columns,
        primaryKey,
        uniqueSets,
        checks,
      },
      this.pager,
      this.treeOrder,
    );
    this.tables.set(statement.name, table);
    let uniqueCounter = 0;
    for (const set of uniqueSets) {
      const indexName = `__uniq_${statement.name}_${uniqueCounter++}`;
      const index = new TableIndex(
        {
          name: indexName,
          table: statement.name,
          columns: set,
          unique: true,
          internal: true,
        },
        this.pager,
        this.treeOrder,
      );
      table.indexes.set(indexName, index);
      this.indexes.set(indexName, index);
    }
    if (!options.replaying) {
      this.logDdl({
        op: "createTable",
        definition: table.serialize(),
        indexes: [...table.indexes.values()].map((index) => index.serialize()),
      });
    }
    return { changes: 0, created: true, table: statement.name };
  }
  createIndex(statement, options = {}) {
    if (this.indexes.has(statement.name)) {
      if (statement.ifNotExists) {
        return { changes: 0, created: false };
      }
      throw new DatabaseError(`index ${statement.name} already exists`, "SCHEMA");
    }
    const table = this.requireTable(statement.table);
    for (const column of statement.columns) {
      if (!table.columnMap.has(column)) {
        throw new DatabaseError(`no such column ${column}`, "SCHEMA");
      }
    }
    const index = new TableIndex(
      {
        name: statement.name,
        table: statement.table,
        columns: statement.columns,
        unique: statement.unique,
      },
      this.pager,
      this.treeOrder,
    );
    const seenKeys = new Map();
    for (const [pkKey, row] of table.tree.entries()) {
      if (statement.unique) {
        const values = statement.columns.map((c) => row[c] ?? null);
        if (values.every((value) => value !== null)) {
          const encoded = encodeCompositeKey(values);
          if (seenKeys.has(encoded)) {
            index.tree.clear();
            throw new ConstraintError(
              `unique index ${statement.name} violated by existing rows`,
            );
          }
          seenKeys.set(encoded, pkKey);
        }
      }
      index.add(row, pkKey);
    }
    table.indexes.set(statement.name, index);
    this.indexes.set(statement.name, index);
    if (!options.replaying) {
      this.logDdl({
        op: "createIndex",
        definition: {
          name: statement.name,
          table: statement.table,
          columns: statement.columns,
          unique: statement.unique,
        },
      });
    }
    return { changes: 0, created: true, index: statement.name };
  }
  dropTable(statement, options = {}) {
    const table = this.tables.get(statement.name);
    if (!table) {
      if (statement.ifExists) {
        return { changes: 0, dropped: false };
      }
      throw new DatabaseError(`no such table: ${statement.name}`, "SCHEMA");
    }
    for (const index of table.indexes.values()) {
      index.tree.clear();
      this.indexes.delete(index.name);
    }
    table.tree.clear();
    this.tables.delete(statement.name);
    if (!options.replaying) {
      this.logDdl({ op: "dropTable", name: statement.name });
    }
    return { changes: 0, dropped: true };
  }
  dropIndex(statement, options = {}) {
    const index = this.indexes.get(statement.name);
    if (!index || index.internal) {
      if (statement.ifExists && !index) {
        return { changes: 0, dropped: false };
      }
      throw new DatabaseError(`no such index: ${statement.name}`, "SCHEMA");
    }
    const table = this.requireTable(index.table);
    index.tree.clear();
    table.indexes.delete(statement.name);
    this.indexes.delete(statement.name);
    if (!options.replaying) {
      this.logDdl({ op: "dropIndex", name: statement.name });
    }
    return { changes: 0, dropped: true };
  }
  coerceValue(table, column, value) {
    if (value === undefined) {
      return null;
    }
    if (value === null) {
      if (column.notNull) {
        throw new ConstraintError(
          `NOT NULL constraint failed: ${table.name}.${column.name}`,
        );
      }
      return null;
    }
    switch (column.type) {
      case "INTEGER":
        if (typeof value === "boolean" || !Number.isInteger(value)) {
          throw new ConstraintError(
            `type mismatch: ${table.name}.${column.name} expects INTEGER`,
          );
        }
        return value;
      case "REAL":
        if (typeof value !== "number" || !Number.isFinite(value)) {
          throw new ConstraintError(
            `type mismatch: ${table.name}.${column.name} expects REAL`,
          );
        }
        return value;
      case "TEXT":
        if (typeof value !== "string") {
          throw new ConstraintError(
            `type mismatch: ${table.name}.${column.name} expects TEXT`,
          );
        }
        return value;
      case "BOOLEAN":
        if (typeof value !== "boolean") {
          throw new ConstraintError(
            `type mismatch: ${table.name}.${column.name} expects BOOLEAN`,
          );
        }
        return value;
      default:
        return value;
    }
  }
  buildRow(table, supplied) {
    const row = {};
    for (const column of table.columns) {
      let value = supplied[column.name];
      if (value === undefined || (value === null && column.autoincrement)) {
        if (column.autoincrement) {
          const next = (table.nextAuto[column.name] ?? 0) + 1;
          table.nextAuto[column.name] = next;
          value = next;
        } else if (column.hasDefault) {
          value = deepClone(column.defaultValue);
        } else {
          value = null;
        }
      }
      row[column.name] = this.coerceValue(table, column, value);
      if (column.autoincrement && typeof row[column.name] === "number") {
        const current = table.nextAuto[column.name] ?? 0;
        if (row[column.name] > current) {
          table.nextAuto[column.name] = row[column.name];
        }
      }
    }
    for (const key of Object.keys(supplied)) {
      if (!table.columnMap.has(key) && key !== "__rowid") {
        throw new DatabaseError(`no such column ${key} on ${table.name}`, "SCHEMA");
      }
    }
    if (table.primaryKey.length === 0) {
      row.__rowid = supplied.__rowid ?? table.nextRowid++;
      if (row.__rowid >= table.nextRowid) {
        table.nextRowid = row.__rowid + 1;
      }
    }
    this.validateRowChecks(table, row);
    this.validateForeignKeys(table, row);
    return row;
  }
  validateRowChecks(table, row) {
    const context = { [table.name]: row };
    for (const check of table.checks) {
      const value = evaluateExpression(check, context, this);
      if (value === false || value === 0) {
        throw new ConstraintError(`CHECK constraint failed on ${table.name}`);
      }
    }
  }
  validateForeignKeys(table, row) {
    for (const column of table.columns) {
      if (!column.references) {
        continue;
      }
      const value = row[column.name];
      if (value === null) {
        continue;
      }
      const target = this.tables.get(column.references);
      if (!target) {
        throw new DatabaseError(
          `referenced table ${column.references} missing`,
          "SCHEMA",
        );
      }
      let found = false;
      for (const [, targetRow] of target.tree.entries()) {
        if (compareValues(targetRow[column.referencesColumn], value) === 0) {
          found = true;
          break;
        }
      }
      if (!found) {
        throw new ConstraintError(
          `FOREIGN KEY constraint failed: ${table.name}.${column.name}`,
        );
      }
    }
  }
  checkUnique(table, row, pkKey, excludePkKeys = new Set()) {
    for (const index of table.indexes.values()) {
      if (!index.unique) {
        continue;
      }
      const values = index.columns.map((column) => row[column] ?? null);
      if (values.some((value) => value === null)) {
        continue;
      }
      const existing = index.lookupEquality(values);
      for (const existingPk of existing) {
        if (String(existingPk) !== String(pkKey) && !excludePkKeys.has(String(existingPk))) {
          throw new ConstraintError(
            `UNIQUE constraint failed: ${table.name}(${index.columns.join(", ")})`,
          );
        }
      }
    }
  }
  putRow(table, row, options = {}) {
    const pkKey = table.pkKeyFor(row);
    const existing = table.tree.get(pkKey);
    if (existing !== undefined && !options.replace) {
      throw new ConstraintError(
        `PRIMARY KEY constraint failed: ${table.name} key ${String(pkKey)}`,
      );
    }
    this.checkUnique(table, row, pkKey, options.excludePkKeys);
    if (existing !== undefined) {
      for (const index of table.indexes.values()) {
        index.remove(existing, pkKey);
      }
    }
    table.tree.insert(pkKey, row);
    for (const index of table.indexes.values()) {
      index.add(row, pkKey);
    }
    this.commitStamp++;
    this.rowVersions.set(`${table.name}:${String(pkKey)}`, this.commitStamp);
    this.stats.rowsWritten++;
    if (!options.replaying) {
      this.logMutation({
        op: "put",
        table: table.name,
        pkKey,
        row: deepClone(row),
        nextRowid: table.nextRowid,
        nextAuto: { ...table.nextAuto },
      });
    }
    return pkKey;
  }
  deleteRowByKey(table, pkKey, options = {}) {
    const existing = table.tree.get(pkKey);
    if (existing === undefined) {
      return false;
    }
    for (const index of table.indexes.values()) {
      index.remove(existing, pkKey);
    }
    table.tree.delete(pkKey);
    this.commitStamp++;
    this.rowVersions.set(`${table.name}:${String(pkKey)}`, this.commitStamp);
    this.stats.rowsWritten++;
    if (!options.replaying) {
      this.logMutation({ op: "delete", table: table.name, pkKey });
    }
    return true;
  }
  insertRows(statement) {
    const table = this.requireTable(statement.table);
    const columnNames = statement.columns ?? table.columns.map((c) => c.name);
    for (const name of columnNames) {
      if (!table.columnMap.has(name)) {
        throw new DatabaseError(`no such column ${name}`, "SCHEMA");
      }
    }
    const builtRows = [];
    for (const valueExprs of statement.rows) {
      if (valueExprs.length !== columnNames.length) {
        throw new DatabaseError(
          `INSERT has ${valueExprs.length} values for ${columnNames.length} columns`,
          "SQL",
        );
      }
      const supplied = {};
      for (let i = 0; i < columnNames.length; i++) {
        supplied[columnNames[i]] = evaluateExpression(valueExprs[i], {}, this);
      }
      builtRows.push(this.buildRow(table, supplied));
    }
    const seenPk = new Set();
    for (const row of builtRows) {
      const pkKey = String(table.pkKeyFor(row));
      if (seenPk.has(pkKey)) {
        throw new ConstraintError("duplicate primary key within INSERT batch");
      }
      seenPk.add(pkKey);
      if (table.tree.get(table.pkKeyFor(row)) !== undefined) {
        throw new ConstraintError(
          `PRIMARY KEY constraint failed: ${table.name}`,
        );
      }
      this.checkUnique(table, row, table.pkKeyFor(row));
    }
    let lastPk = null;
    for (const row of builtRows) {
      lastPk = this.putRow(table, row);
    }
    this.stats.mutations++;
    return { changes: builtRows.length, lastInsertRowid: lastPk, rows: [] };
  }
  tableContexts(table, alias) {
    const contexts = [];
    for (const [, row] of table.tree.entries()) {
      contexts.push({ [alias]: publicRow(table, row) });
      this.stats.rowsRead++;
    }
    return contexts;
  }
  contextsForPkKeys(table, alias, pkKeys) {
    const contexts = [];
    const seen = new Set();
    for (const pkKey of pkKeys) {
      const marker = String(pkKey);
      if (seen.has(marker)) {
        continue;
      }
      seen.add(marker);
      const row = table.tree.get(pkKey);
      if (row !== undefined) {
        contexts.push({ [alias]: publicRow(table, row) });
        this.stats.rowsRead++;
      }
    }
    return contexts;
  }
  planSelect(statement) {
    const table = this.requireTable(statement.from.name);
    const rowCount = Math.max(1, table.rowCount);
    const conjuncts = flattenAnd(statement.where);
    const candidates = [];
    candidates.push({
      access: "seqscan",
      table: table.name,
      index: null,
      estimatedRows: rowCount,
      cost: rowCount,
      reason: "full table scan",
    });
    for (const conjunct of conjuncts) {
      const predicate = extractColumnPredicate(conjunct, statement.from.alias);
      if (!predicate) {
        continue;
      }
      const selectivity = this.estimateSelectivity(table, predicate);
      const estimatedRows = Math.max(1, Math.round(rowCount * selectivity));
      if (table.primaryKey.length === 1 && predicate.column === table.primaryKey[0]) {
        candidates.push({
          access: predicate.op === "=" ? "pk-lookup" : "pk-range",
          table: table.name,
          index: "PRIMARY",
          column: predicate.column,
          op: predicate.op,
          value: predicate.value,
          estimatedRows,
          cost: Math.log2(rowCount + 1) + estimatedRows,
          reason: "primary key B+tree",
        });
      }
      for (const index of table.indexes.values()) {
        if (index.columns[0] !== predicate.column) {
          continue;
        }
        candidates.push({
          access: predicate.op === "=" ? "index-lookup" : "index-range",
          table: table.name,
          index: index.name,
          column: predicate.column,
          op: predicate.op,
          value: predicate.value,
          estimatedRows,
          cost: Math.log2(rowCount + 1) + estimatedRows * 1.2,
          reason: `secondary index ${index.name}`,
        });
      }
    }
    candidates.sort((a, b) => a.cost - b.cost);
    const chosen = candidates[0];
    return {
      chosen,
      alternatives: candidates,
      joins: statement.joins.map((join) => ({
        table: join.table.name,
        type: join.joinType,
        strategy: extractHashJoinKeys(join.on) ? "hash" : "nested-loop",
        on: expressionToString(join.on),
      })),
      groupBy: statement.groupBy.map(expressionToString),
      orderBy: statement.orderBy.map((item) => ({
        expr: expressionToString(item.expr),
        direction: item.direction,
      })),
      limit: statement.limit,
      offset: statement.offset,
    };
  }
  estimateSelectivity(table, predicate) {
    if (predicate.op === "=") {
      const stats = table.columnStats[predicate.column];
      if (stats && stats.histogram) {
        return Math.max(
          0.0001,
          estimateEqualitySelectivity(stats.histogram, predicate.value),
        );
      }
      return 0.01;
    }
    if (predicate.op === ">" || predicate.op === "<") {
      return 0.33;
    }
    if (predicate.op === ">=" || predicate.op === "<=") {
      return 0.34;
    }
    return 0.5;
  }
  candidateContexts(statement, table) {
    if (statement.joins.length > 0 || !statement.where) {
      this.stats.seqScans++;
      return this.tableContexts(table, statement.from.alias);
    }
    const plan = this.planSelect(statement);
    const chosen = plan.chosen;
    if (chosen.access === "seqscan") {
      this.stats.seqScans++;
      return this.tableContexts(table, statement.from.alias);
    }
    this.stats.indexScans++;
    if (chosen.access === "pk-lookup") {
      return this.contextsForPkKeys(table, statement.from.alias, [chosen.value]);
    }
    if (chosen.access === "pk-range") {
      const options = rangeOptionsFor(chosen.op, chosen.value);
      const pkKeys = table.tree.keys(options);
      return this.contextsForPkKeys(table, statement.from.alias, pkKeys);
    }
    const index = table.indexes.get(chosen.index);
    if (chosen.access === "index-lookup") {
      const pkKeys = index.lookupEquality([chosen.value]);
      return this.contextsForPkKeys(table, statement.from.alias, pkKeys);
    }
    let low;
    let high;
    if (chosen.op === ">" || chosen.op === ">=") {
      low = chosen.value;
    } else {
      high = chosen.value;
    }
    const pkKeys = index.lookupRange(low, high);
    return this.contextsForPkKeys(table, statement.from.alias, pkKeys);
  }
  selectRows(statement) {
    const table = this.requireTable(statement.from.name);
    let contexts = this.candidateContexts(statement, table);
    const aliasTables = new Map([[statement.from.alias, table]]);
    for (const join of statement.joins) {
      const joinTable = this.requireTable(join.table.name);
      aliasTables.set(join.table.alias, joinTable);
      contexts = this.applyJoin(contexts, join, joinTable);
    }
    if (statement.where) {
      contexts = contexts.filter((context) =>
        isTruthy(evaluateExpression(statement.where, context, this)),
      );
    }
    const hasAggregates = statement.projections.some((projection) =>
      containsAggregate(projection.expr),
    );
    let projected;
    if (statement.groupBy.length > 0 || hasAggregates) {
      projected = this.projectGrouped(statement, contexts);
    } else {
      projected = contexts.map((context) => ({
        context,
        row: this.projectRow(statement, context, aliasTables),
      }));
    }
    if (statement.distinct) {
      const seen = new Set();
      projected = projected.filter((item) => {
        const key = stableStringify(item.row);
        if (seen.has(key)) {
          return false;
        }
        seen.add(key);
        return true;
      });
    }
    if (statement.orderBy.length > 0) {
      projected.sort((a, b) => {
        for (const ordering of statement.orderBy) {
          const left = this.orderValue(ordering.expr, a);
          const right = this.orderValue(ordering.expr, b);
          const cmp = compareValues(left, right);
          if (cmp !== 0) {
            return ordering.direction === "desc" ? -cmp : cmp;
          }
        }
        return 0;
      });
    }
    let rows = projected.map((item) => item.row);
    if (statement.offset > 0) {
      rows = rows.slice(statement.offset);
    }
    if (statement.limit !== null) {
      rows = rows.slice(0, statement.limit);
    }
    return { rows, changes: 0 };
  }
  orderValue(expr, item) {
    if (expr.type === "column" && !expr.table && expr.column in item.row) {
      return item.row[expr.column];
    }
    return evaluateExpression(expr, item.context, this, item.groupContexts);
  }
  applyJoin(leftContexts, join, joinTable) {
    this.stats.joins++;
    const rightContexts = this.tableContexts(joinTable, join.table.alias);
    const hashKeys = extractHashJoinKeys(join.on);
    const results = [];
    if (hashKeys && join.joinType === "inner") {
      this.stats.hashJoins++;
      const hash = new Map();
      for (const right of rightContexts) {
        const key = stableStringify(
          evaluateExpression(hashKeys.right, right, this),
        );
        if (!hash.has(key)) {
          hash.set(key, []);
        }
        hash.get(key).push(right);
      }
      for (const left of leftContexts) {
        const key = stableStringify(
          evaluateExpression(hashKeys.left, left, this),
        );
        const matches = hash.get(key) ?? [];
        for (const right of matches) {
          const merged = { ...left, ...right };
          if (isTruthy(evaluateExpression(join.on, merged, this))) {
            results.push(merged);
          }
        }
      }
      return results;
    }
    const nullRight = {
      [join.table.alias]: Object.fromEntries(
        joinTable.columns.map((column) => [column.name, null]),
      ),
    };
    for (const left of leftContexts) {
      let matched = false;
      for (const right of rightContexts) {
        const merged = { ...left, ...right };
        if (isTruthy(evaluateExpression(join.on, merged, this))) {
          results.push(merged);
          matched = true;
        }
      }
      if (!matched && join.joinType === "left") {
        results.push({ ...left, ...nullRight });
      }
    }
    return results;
  }
  projectRow(statement, context, aliasTables) {
    const row = {};
    for (const projection of statement.projections) {
      if (projection.expr.type === "star") {
        const aliases = projection.expr.table
          ? [projection.expr.table]
          : Object.keys(context);
        for (const alias of aliases) {
          const source = context[alias];
          if (!source) {
            throw new DatabaseError(`unknown table alias ${alias}`, "SQL");
          }
          for (const [column, value] of Object.entries(source)) {
            row[column] = deepClone(value);
          }
        }
        continue;
      }
      const value = evaluateExpression(projection.expr, context, this);
      const name =
        projection.alias ?? defaultProjectionName(projection.expr);
      row[name] = value;
    }
    return row;
  }
  projectGrouped(statement, contexts) {
    const groups = new Map();
    if (statement.groupBy.length === 0) {
      groups.set("__all__", contexts);
    } else {
      for (const context of contexts) {
        const keyValues = statement.groupBy.map((expr) =>
          evaluateExpression(expr, context, this),
        );
        const key = stableStringify(keyValues);
        if (!groups.has(key)) {
          groups.set(key, []);
        }
        groups.get(key).push(context);
      }
    }
    const projected = [];
    for (const groupContexts of groups.values()) {
      const representative = groupContexts[0] ?? {};
      if (statement.having) {
        const havingValue = evaluateExpression(
          statement.having,
          representative,
          this,
          groupContexts,
        );
        if (!isTruthy(havingValue)) {
          continue;
        }
      }
      const row = {};
      for (const projection of statement.projections) {
        if (projection.expr.type === "star") {
          throw new DatabaseError("SELECT * with GROUP BY is not supported", "SQL");
        }
        const value = evaluateExpression(
          projection.expr,
          representative,
          this,
          groupContexts,
        );
        const name = projection.alias ?? defaultProjectionName(projection.expr);
        row[name] = value;
      }
      projected.push({ context: representative, groupContexts, row });
    }
    return projected;
  }
  updateRows(statement) {
    const table = this.requireTable(statement.table);
    for (const assignment of statement.assignments) {
      if (!table.columnMap.has(assignment.column)) {
        throw new DatabaseError(`no such column ${assignment.column}`, "SCHEMA");
      }
    }
    const matches = [];
    for (const [pkKey, row] of table.tree.entries()) {
      const context = { [table.name]: publicRow(table, row) };
      if (
        !statement.where ||
        isTruthy(evaluateExpression(statement.where, context, this))
      ) {
        matches.push([pkKey, row]);
      }
    }
    const updated = [];
    const excluded = new Set(matches.map(([pkKey]) => String(pkKey)));
    for (const [pkKey, row] of matches) {
      const supplied = { ...row };
      const context = { [table.name]: publicRow(table, row) };
      for (const assignment of statement.assignments) {
        supplied[assignment.column] = evaluateExpression(
          assignment.expr,
          context,
          this,
        );
      }
      const newRow = this.buildRow(table, supplied);
      const newPk = table.pkKeyFor(newRow);
      if (
        String(newPk) !== String(pkKey) &&
        table.tree.get(newPk) !== undefined &&
        !excluded.has(String(newPk))
      ) {
        throw new ConstraintError("PRIMARY KEY constraint failed on UPDATE");
      }
      this.checkUnique(table, newRow, newPk, excluded);
      updated.push([pkKey, newRow]);
    }
    const newPkSet = new Set();
    for (const [, newRow] of updated) {
      const marker = String(table.pkKeyFor(newRow));
      if (newPkSet.has(marker)) {
        throw new ConstraintError("duplicate primary key within UPDATE");
      }
      newPkSet.add(marker);
    }
    for (const [pkKey] of updated) {
      this.deleteRowByKey(table, pkKey);
    }
    for (const [, newRow] of updated) {
      this.putRow(table, newRow);
    }
    this.stats.mutations++;
    return { changes: updated.length, rows: [] };
  }
  deleteRows(statement) {
    const table = this.requireTable(statement.table);
    const keys = [];
    for (const [pkKey, row] of table.tree.entries()) {
      const context = { [table.name]: publicRow(table, row) };
      if (
        !statement.where ||
        isTruthy(evaluateExpression(statement.where, context, this))
      ) {
        keys.push(pkKey);
      }
    }
    for (const pkKey of keys) {
      this.deleteRowByKey(table, pkKey);
    }
    this.stats.mutations++;
    return { changes: keys.length, rows: [] };
  }
  beginSqlTransaction() {
    if (this.currentTx) {
      throw new DatabaseError("transaction already active", "TX");
    }
    const txid = this.nextSqlTxid++;
    this.currentTx = {
      txid,
      snapshot: this.backup(),
      walLsn: this.wal.lastLsn,
      mvccTx: this.mvcc.begin(),
    };
    this.wal.appendBegin(txid);
    return { changes: 0, txid };
  }
  commitSqlTransaction() {
    if (!this.currentTx) {
      throw new DatabaseError("no active transaction", "TX");
    }
    const txid = this.currentTx.txid;
    this.wal.appendCommit(txid);
    try {
      this.currentTx.mvccTx.commit();
    } catch {
      this.currentTx = null;
      throw new ConflictError(`transaction ${txid} conflicted on commit`);
    }
    this.currentTx = null;
    this.stats.commits++;
    return { changes: 0, txid, committed: true };
  }
  rollbackSqlTransaction() {
    if (!this.currentTx) {
      throw new DatabaseError("no active transaction", "TX");
    }
    const { txid, snapshot, walLsn, mvccTx } = this.currentTx;
    this.currentTx = null;
    this.restore(snapshot, { keepWal: true });
    this.wal.truncateToLsn(walLsn);
    this.wal.appendAbort(txid);
    if (mvccTx.state === "active") {
      mvccTx.abort();
    }
    this.stats.rollbacks++;
    return { changes: 0, txid, rolledBack: true };
  }
  beginTransaction() {
    return new DatabaseTransaction(this);
  }
  transaction(callback) {
    const tx = this.beginTransaction();
    try {
      const result = callback(tx);
      tx.commit();
      return result;
    } catch (error) {
      if (tx.state === "active") {
        tx.abort();
      }
      throw error;
    }
  }
  analyze() {
    const summary = {};
    for (const table of this.tables.values()) {
      const rows = table.tree.values();
      const columnStats = {};
      for (const column of table.columns) {
        const values = rows.map((row) => row[column.name] ?? null);
        columnStats[column.name] = {
          histogram: buildHistogram(values, 16),
          numeric: summarizeNumbers(values),
          nullCount: values.filter((value) => value === null).length,
        };
      }
      table.columnStats = columnStats;
      summary[table.name] = {
        rows: table.rowCount,
        columns: Object.fromEntries(
          Object.entries(columnStats).map(([name, stats]) => [
            name,
            {
              distinct: stats.histogram.distinct,
              nulls: stats.nullCount,
              numeric: stats.numeric,
            },
          ]),
        ),
      };
    }
    return summary;
  }
  vacuum() {
    const pagesBefore = this.pager.pageCount;
    const freeBefore = this.pager.freeList.length;
    const newPager = new Pager({
      pageSize: this.pageSize,
      cacheCapacity: this.cacheCapacity,
    });
    const rebuiltTables = new Map();
    const rebuiltIndexes = new Map();
    for (const table of this.tables.values()) {
      const entries = table.tree.entries();
      const definition = table.serialize();
      delete definition.rootId;
      delete definition.size;
      const fresh = new Table(definition, newPager, this.treeOrder);
      fresh.tree.bulkLoad(entries);
      rebuiltTables.set(table.name, fresh);
    }
    for (const index of this.indexes.values()) {
      const entries = index.tree.entries();
      const definition = index.serialize();
      delete definition.rootId;
      delete definition.size;
      const fresh = new TableIndex(definition, newPager, this.treeOrder);
      fresh.tree.bulkLoad(entries);
      rebuiltIndexes.set(index.name, fresh);
      rebuiltTables.get(index.table).indexes.set(index.name, fresh);
    }
    this.pager = newPager;
    this.tables = rebuiltTables;
    this.indexes = rebuiltIndexes;
    const mvccResult = this.mvcc.vacuum();
    const checkpoint = this.wal.checkpoint();
    this.pager.flush();
    return {
      pagesBefore,
      pagesAfter: this.pager.pageCount,
      freePagesBefore: freeBefore,
      freePagesAfter: this.pager.freeList.length,
      mvccVersionsCollected: mvccResult.collected,
      walRecordsRemoved: checkpoint.removed,
    };
  }
  checkpoint() {
    this.pager.flush();
    const result = this.wal.checkpoint();
    return {
      ...result,
      pager: this.pager.snapshotStats(),
    };
  }
  backup() {
    this.pager.flush();
    const metadata = {
      version: 2,
      pageSize: this.pageSize,
      treeOrder: this.treeOrder,
      commitStamp: this.commitStamp,
      nextSqlTxid: this.nextSqlTxid,
      rowVersions: [...this.rowVersions.entries()],
      tables: [...this.tables.values()].map((table) => table.serialize()),
      indexes: [...this.indexes.values()].map((index) => index.serialize()),
      mvcc: this.mvcc.exportState(),
    };
    const metadataBytes = utf8Encode(JSON.stringify(metadata));
    const pagerImage = this.pager.exportImage();
    const walImage = this.wal.exportBytes();
    const writer = new ByteWriter(
      metadataBytes.length + pagerImage.length + walImage.length + 64,
    );
    writer.bytes(utf8Encode(BACKUP_MAGIC));
    writer.lengthPrefixed(metadataBytes);
    writer.lengthPrefixed(pagerImage);
    writer.lengthPrefixed(walImage);
    const body = writer.finish();
    const out = new Uint8Array(body.length + 4);
    out.set(body, 0);
    new DataView(out.buffer).setUint32(body.length, crc32(body), true);
    return out;
  }
  restore(backup, options = {}) {
    if (!(backup instanceof Uint8Array) || backup.length < 32) {
      throw new CorruptionError("backup too small");
    }
    const body = backup.slice(0, backup.length - 4);
    const stored = new DataView(
      backup.buffer,
      backup.byteOffset + backup.length - 4,
      4,
    ).getUint32(0, true);
    if (crc32(body) !== stored) {
      throw new CorruptionError("backup checksum mismatch");
    }
    const reader = new ByteReader(body);
    reader.expectMagic(BACKUP_MAGIC);
    const metadata = JSON.parse(utf8Decode(reader.lengthPrefixed()));
    const pagerImage = reader.lengthPrefixed();
    const walImage = reader.lengthPrefixed();
    if (metadata.version !== 2) {
      throw new CorruptionError(`unsupported backup version ${metadata.version}`);
    }
    this.pageSize = metadata.pageSize;
    this.treeOrder = metadata.treeOrder;
    this.pager = new Pager({
      pageSize: this.pageSize,
      cacheCapacity: this.cacheCapacity,
      image: pagerImage,
    });
    this.tables = new Map();
    this.indexes = new Map();
    for (const definition of metadata.tables) {
      const table = new Table(definition, this.pager, this.treeOrder);
      this.tables.set(table.name, table);
    }
    for (const definition of metadata.indexes) {
      const index = new TableIndex(definition, this.pager, this.treeOrder);
      this.indexes.set(index.name, index);
      const table = this.tables.get(index.table);
      if (!table) {
        throw new CorruptionError(`index ${index.name} references missing table`);
      }
      table.indexes.set(index.name, index);
    }
    this.commitStamp = metadata.commitStamp;
    this.nextSqlTxid = metadata.nextSqlTxid;
    this.rowVersions = new Map(metadata.rowVersions);
    this.mvcc = new MvccStore();
    this.mvcc.importState(metadata.mvcc);
    if (!options.keepWal) {
      this.wal = new WriteAheadLog({ bytes: walImage });
    }
    this.currentTx = null;
    return this;
  }
  static restore(backup, options = {}) {
    const database = new Database(options);
    database.restore(backup);
    return database;
  }
  exportWal() {
    return this.wal.exportBytes();
  }
  applyWalRecord(record) {
    const payload = record.payload;
    if (record.type === "ddl") {
      this.applyDdlPayload(payload);
      return true;
    }
    if (record.type !== "mutation") {
      return false;
    }
    this.applyMutationPayload(payload);
    return true;
  }
  applyDdlPayload(payload) {
    if (payload.op === "createTable") {
      if (this.tables.has(payload.definition.name)) {
        return;
      }
      const definition = deepClone(payload.definition);
      delete definition.rootId;
      delete definition.size;
      const table = new Table(definition, this.pager, this.treeOrder);
      this.tables.set(table.name, table);
      for (const indexDefinition of payload.indexes ?? []) {
        const clean = deepClone(indexDefinition);
        delete clean.rootId;
        delete clean.size;
        const index = new TableIndex(clean, this.pager, this.treeOrder);
        table.indexes.set(index.name, index);
        this.indexes.set(index.name, index);
      }
      return;
    }
    if (payload.op === "createIndex") {
      if (this.indexes.has(payload.definition.name)) {
        return;
      }
      this.createIndex(
        { ...payload.definition, ifNotExists: true },
        { replaying: true },
      );
      return;
    }
    if (payload.op === "dropTable") {
      this.dropTable({ name: payload.name, ifExists: true }, { replaying: true });
      return;
    }
    if (payload.op === "dropIndex") {
      this.dropIndex({ name: payload.name, ifExists: true }, { replaying: true });
      return;
    }
    throw new DatabaseError(`unknown DDL replay op ${payload.op}`, "WAL");
  }
  applyMutationPayload(payload) {
    const table = this.requireTable(payload.table);
    if (payload.op === "put") {
      const row = deepClone(payload.row);
      if (payload.nextRowid !== undefined) {
        table.nextRowid = Math.max(table.nextRowid, payload.nextRowid);
      }
      if (payload.nextAuto) {
        for (const [column, value] of Object.entries(payload.nextAuto)) {
          table.nextAuto[column] = Math.max(table.nextAuto[column] ?? 0, value);
        }
      }
      this.putRow(table, row, { replace: true, replaying: true });
      return;
    }
    if (payload.op === "delete") {
      this.deleteRowByKey(table, payload.pkKey, { replaying: true });
      return;
    }
    throw new DatabaseError(`unknown mutation replay op ${payload.op}`, "WAL");
  }
  recoverFromWalBytes(walBytes, options = {}) {
    const result = recoverFromWal(
      walBytes,
      (record) => this.applyWalRecord(record),
      options,
    );
    this.wal.stats.recoveries++;
    return result;
  }
  static recover(walBytes, options = {}) {
    const database = new Database(options);
    const result = database.recoverFromWalBytes(walBytes, options);
    return { database, result };
  }
  verify() {
    const problems = [];
    const pagerResult = this.pager.verify();
    problems.push(...pagerResult.problems);
    for (const table of this.tables.values()) {
      const treeResult = table.tree.validate();
      for (const problem of treeResult.problems) {
        problems.push(`${table.name}: ${problem}`);
      }
      for (const index of table.indexes.values()) {
        const indexResult = index.tree.validate();
        for (const problem of indexResult.problems) {
          problems.push(`${index.name}: ${problem}`);
        }
        if (index.tree.size !== table.rowCount) {
          problems.push(
            `index ${index.name} size ${index.tree.size} != table rows ${table.rowCount}`,
          );
        }
      }
    }
    return { ok: problems.length === 0, problems };
  }
  snapshotStats() {
    const tables = {};
    let totalRows = 0;
    for (const table of this.tables.values()) {
      totalRows += table.rowCount;
      tables[table.name] = {
        rows: table.rowCount,
        columns: table.columns.map((column) => column.name),
        primaryKey: table.primaryKey,
        indexes: [...table.indexes.keys()],
        tree: table.tree.snapshotStats(),
      };
    }
    return {
      ...this.stats,
      tables,
      tableCount: this.tables.size,
      indexCount: this.indexes.size,
      totalRows,
      commitStamp: this.commitStamp,
      pager: this.pager.snapshotStats(),
      wal: this.wal.snapshotStats(),
      mvcc: this.mvcc.snapshotStats(),
    };
  }
  listTables() {
    return [...this.tables.keys()].sort();
  }
  describeTable(name) {
    const table = this.requireTable(name);
    return {
      name: table.name,
      columns: deepClone(table.columns),
      primaryKey: [...table.primaryKey],
      uniqueSets: deepClone(table.uniqueSets),
      indexes: [...table.indexes.values()].map((index) => ({
        name: index.name,
        columns: index.columns,
        unique: index.unique,
        internal: index.internal,
        entries: index.tree.size,
      })),
      rows: table.rowCount,
    };
  }
}

export class DatabaseTransaction {
  constructor(database) {
    this.database = database;
    this.mvccTx = database.mvcc.begin();
    this.txid = this.mvccTx.txid;
    this.state = "active";
    this.snapshotStamp = database.commitStamp;
    this.snapshot = new Map();
    for (const table of database.tables.values()) {
      const rows = new Map();
      for (const [pkKey, row] of table.tree.entries()) {
        rows.set(String(pkKey), { pkKey, row: deepClone(row) });
      }
      this.snapshot.set(table.name, rows);
    }
    this.writes = new Map();
  }
  assertActive() {
    if (this.state !== "active") {
      throw new DatabaseError(`transaction is ${this.state}`, "TX");
    }
  }
  tableSnapshot(name) {
    const rows = this.snapshot.get(name);
    if (!rows) {
      throw new DatabaseError(`no such table: ${name}`, "SCHEMA");
    }
    return rows;
  }
  get(tableName, pkKey) {
    this.assertActive();
    const writeKey = `${tableName}:${String(pkKey)}`;
    if (this.writes.has(writeKey)) {
      const pending = this.writes.get(writeKey);
      return pending.deleted ? undefined : deepClone(pending.row);
    }
    const entry = this.tableSnapshot(tableName).get(String(pkKey));
    return entry ? deepClone(entry.row) : undefined;
  }
  scan(tableName) {
    this.assertActive();
    const merged = new Map();
    for (const [marker, entry] of this.tableSnapshot(tableName).entries()) {
      merged.set(marker, deepClone(entry.row));
    }
    for (const pending of this.writes.values()) {
      if (pending.table !== tableName) {
        continue;
      }
      const marker = String(pending.pkKey);
      if (pending.deleted) {
        merged.delete(marker);
      } else {
        merged.set(marker, deepClone(pending.row));
      }
    }
    return [...merged.values()];
  }
  put(tableName, row) {
    this.assertActive();
    const table = this.database.requireTable(tableName);
    const built = this.database.buildRow(table, deepClone(row));
    const pkKey = table.pkKeyFor(built);
    this.writes.set(`${tableName}:${String(pkKey)}`, {
      table: tableName,
      pkKey,
      row: built,
      deleted: false,
    });
    try {
      this.mvccTx.put(`${tableName}:${String(pkKey)}`, built);
    } catch (error) {
      this.deferredConflict = error;
    }
    return pkKey;
  }
  delete(tableName, pkKey) {
    this.assertActive();
    this.tableSnapshot(tableName);
    this.writes.set(`${tableName}:${String(pkKey)}`, {
      table: tableName,
      pkKey,
      row: null,
      deleted: true,
    });
    try {
      this.mvccTx.delete(`${tableName}:${String(pkKey)}`);
    } catch (error) {
      this.deferredConflict = error;
    }
  }
  commit() {
    this.assertActive();
    if (this.deferredConflict) {
      this.state = "aborted";
      if (this.mvccTx.state === "active") {
        this.mvccTx.abort();
      }
      throw this.deferredConflict;
    }
    for (const writeKey of this.writes.keys()) {
      const version = this.database.rowVersions.get(writeKey) ?? 0;
      if (version > this.snapshotStamp) {
        this.state = "aborted";
        if (this.mvccTx.state === "active") {
          this.mvccTx.abort();
        }
        throw new ConflictError(
          `snapshot isolation conflict on ${writeKey}: changed after snapshot`,
        );
      }
    }
    const walTxid = this.database.nextSqlTxid++;
    this.database.wal.appendBegin(walTxid);
    const previousTx = this.database.currentTx;
    this.database.currentTx = { txid: walTxid };
    try {
      for (const pending of this.writes.values()) {
        const table = this.database.requireTable(pending.table);
        if (pending.deleted) {
          this.database.deleteRowByKey(table, pending.pkKey);
        } else {
          this.database.putRow(table, pending.row, { replace: true });
        }
      }
    } finally {
      this.database.currentTx = previousTx;
    }
    this.database.wal.appendCommit(walTxid);
    this.mvccTx.commit();
    this.state = "committed";
    this.database.stats.commits++;
    return walTxid;
  }
  abort() {
    this.assertActive();
    this.state = "aborted";
    this.writes.clear();
    if (this.mvccTx.state === "active") {
      this.mvccTx.abort();
    }
    this.database.stats.rollbacks++;
  }
  rollback() {
    this.abort();
  }
}

export function publicRow(table, row) {
  const out = {};
  for (const column of table.columns) {
    out[column.name] = deepClone(row[column.name] ?? null);
  }
  return out;
}
export function flattenAnd(expr) {
  if (!expr) {
    return [];
  }
  if (expr.type === "binary" && expr.op === "AND") {
    return [...flattenAnd(expr.left), ...flattenAnd(expr.right)];
  }
  return [expr];
}
const FLIPPED_OPS = { "<": ">", ">": "<", "<=": ">=", ">=": "<=", "=": "=" };
export function extractColumnPredicate(expr, alias) {
  if (!expr || expr.type !== "binary") {
    return null;
  }
  if (!["=", "<", "<=", ">", ">="].includes(expr.op)) {
    return null;
  }
  if (
    expr.left.type === "column" &&
    expr.right.type === "literal" &&
    (!expr.left.table || expr.left.table === alias)
  ) {
    return { column: expr.left.column, op: expr.op, value: expr.right.value };
  }
  if (
    expr.right.type === "column" &&
    expr.left.type === "literal" &&
    (!expr.right.table || expr.right.table === alias)
  ) {
    return {
      column: expr.right.column,
      op: FLIPPED_OPS[expr.op],
      value: expr.left.value,
    };
  }
  return null;
}
export function rangeOptionsFor(op, value) {
  switch (op) {
    case ">":
      return { start: value, startInclusive: false };
    case ">=":
      return { start: value, startInclusive: true };
    case "<":
      return { end: value, endInclusive: false };
    case "<=":
      return { end: value, endInclusive: true };
    default:
      return { start: value, end: value };
  }
}
export function extractHashJoinKeys(onExpr) {
  if (!onExpr || onExpr.type !== "binary" || onExpr.op !== "=") {
    return null;
  }
  if (onExpr.left.type !== "column" || onExpr.right.type !== "column") {
    return null;
  }
  if (!onExpr.left.table || !onExpr.right.table) {
    return null;
  }
  if (onExpr.left.table === onExpr.right.table) {
    return null;
  }
  return { left: onExpr.left, right: onExpr.right };
}
export function defaultProjectionName(expr) {
  if (expr.type === "column") {
    return expr.column;
  }
  if (expr.type === "aggregate") {
    return `${expr.name.toLowerCase()}(${expressionToString(expr.argument)})`;
  }
  return expressionToString(expr);
}
export function isTruthy(value) {
  if (value === null || value === undefined || value === false) {
    return false;
  }
  if (typeof value === "number") {
    return value !== 0;
  }
  return Boolean(value);
}
export function lookupColumn(context, table, column) {
  if (table) {
    const row = context[table];
    if (!row) {
      throw new DatabaseError(`unknown table alias ${table}`, "SQL");
    }
    if (!(column in row)) {
      throw new DatabaseError(`no such column ${table}.${column}`, "SQL");
    }
    return row[column];
  }
  let found = false;
  let value = null;
  for (const row of Object.values(context)) {
    if (row && typeof row === "object" && column in row) {
      if (found) {
        throw new DatabaseError(`ambiguous column ${column}`, "SQL");
      }
      found = true;
      value = row[column];
    }
  }
  if (!found) {
    throw new DatabaseError(`no such column ${column}`, "SQL");
  }
  return value;
}
export function likeToRegExp(pattern) {
  let source = "^";
  for (const ch of String(pattern)) {
    if (ch === "%") {
      source += ".*";
    } else if (ch === "_") {
      source += ".";
    } else {
      source += ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }
  }
  source += "$";
  return new RegExp(source, "is");
}
export function evaluateAggregate(expr, groupContexts, database) {
  const contexts = groupContexts ?? [];
  if (expr.name === "COUNT" && expr.argument.type === "star") {
    return contexts.length;
  }
  const values = [];
  for (const context of contexts) {
    const value = evaluateExpression(expr.argument, context, database);
    if (value !== null && value !== undefined) {
      values.push(value);
    }
  }
  switch (expr.name) {
    case "COUNT":
      return values.length;
    case "SUM": {
      if (values.length === 0) {
        return null;
      }
      return values.reduce((sum, value) => sum + Number(value), 0);
    }
    case "AVG": {
      if (values.length === 0) {
        return null;
      }
      const sum = values.reduce((total, value) => total + Number(value), 0);
      return sum / values.length;
    }
    case "MIN": {
      if (values.length === 0) {
        return null;
      }
      return values.reduce((best, value) =>
        compareValues(value, best) < 0 ? value : best,
      );
    }
    case "MAX": {
      if (values.length === 0) {
        return null;
      }
      return values.reduce((best, value) =>
        compareValues(value, best) > 0 ? value : best,
      );
    }
    default:
      throw new DatabaseError(`unknown aggregate ${expr.name}`, "SQL");
  }
}
export function evaluateFunction(name, args) {
  switch (name) {
    case "upper":
      return args[0] === null ? null : String(args[0]).toUpperCase();
    case "lower":
      return args[0] === null ? null : String(args[0]).toLowerCase();
    case "length":
      return args[0] === null ? null : String(args[0]).length;
    case "abs":
      return args[0] === null ? null : Math.abs(Number(args[0]));
    case "round": {
      if (args[0] === null) {
        return null;
      }
      const digits = args[1] ?? 0;
      const factor = 10 ** digits;
      return Math.round(Number(args[0]) * factor) / factor;
    }
    case "coalesce": {
      for (const arg of args) {
        if (arg !== null && arg !== undefined) {
          return arg;
        }
      }
      return null;
    }
    case "substr": {
      if (args[0] === null) {
        return null;
      }
      const text = String(args[0]);
      const start = Math.max(0, Number(args[1] ?? 1) - 1);
      if (args[2] === undefined) {
        return text.slice(start);
      }
      return text.slice(start, start + Number(args[2]));
    }
    case "trim":
      return args[0] === null ? null : String(args[0]).trim();
    case "typeof":
      return args[0] === null ? "null" : typeof args[0];
    default:
      throw new DatabaseError(`unknown function ${name}`, "SQL");
  }
}
export function evaluateExpression(expr, context, database, groupContexts) {
  switch (expr.type) {
    case "literal":
      return deepClone(expr.value);
    case "column":
      return lookupColumn(context, expr.table, expr.column);
    case "aggregate":
      return evaluateAggregate(expr, groupContexts, database);
    case "call": {
      const args = expr.args.map((arg) =>
        evaluateExpression(arg, context, database, groupContexts),
      );
      return evaluateFunction(expr.name, args);
    }
    case "unary": {
      const operand = evaluateExpression(expr.operand, context, database, groupContexts);
      if (expr.op === "NOT") {
        if (operand === null) {
          return null;
        }
        return !isTruthy(operand);
      }
      if (operand === null) {
        return null;
      }
      return -Number(operand);
    }
    case "isNull": {
      const operand = evaluateExpression(expr.operand, context, database, groupContexts);
      const result = operand === null || operand === undefined;
      return expr.negated ? !result : result;
    }
    case "in": {
      const operand = evaluateExpression(expr.operand, context, database, groupContexts);
      if (operand === null) {
        return null;
      }
      let found = false;
      for (const valueExpr of expr.values) {
        const value = evaluateExpression(valueExpr, context, database, groupContexts);
        if (compareValues(operand, value) === 0) {
          found = true;
          break;
        }
      }
      return expr.negated ? !found : found;
    }
    case "like": {
      const operand = evaluateExpression(expr.operand, context, database, groupContexts);
      const pattern = evaluateExpression(expr.pattern, context, database, groupContexts);
      if (operand === null || pattern === null) {
        return null;
      }
      const matched = likeToRegExp(pattern).test(String(operand));
      return expr.negated ? !matched : matched;
    }
    case "between": {
      const operand = evaluateExpression(expr.operand, context, database, groupContexts);
      const low = evaluateExpression(expr.low, context, database, groupContexts);
      const high = evaluateExpression(expr.high, context, database, groupContexts);
      if (operand === null || low === null || high === null) {
        return null;
      }
      const inside =
        compareValues(operand, low) >= 0 && compareValues(operand, high) <= 0;
      return expr.negated ? !inside : inside;
    }
    case "binary":
      return evaluateBinary(expr, context, database, groupContexts);
    default:
      throw new DatabaseError(`cannot evaluate expression ${expr.type}`, "SQL");
  }
}
export function evaluateBinary(expr, context, database, groupContexts) {
  if (expr.op === "AND") {
    const left = evaluateExpression(expr.left, context, database, groupContexts);
    if (!isTruthy(left)) {
      return left === null ? null : false;
    }
    const right = evaluateExpression(expr.right, context, database, groupContexts);
    if (right === null) {
      return null;
    }
    return isTruthy(right);
  }
  if (expr.op === "OR") {
    const left = evaluateExpression(expr.left, context, database, groupContexts);
    if (isTruthy(left)) {
      return true;
    }
    const right = evaluateExpression(expr.right, context, database, groupContexts);
    if (isTruthy(right)) {
      return true;
    }
    if (left === null || right === null) {
      return null;
    }
    return false;
  }
  const left = evaluateExpression(expr.left, context, database, groupContexts);
  const right = evaluateExpression(expr.right, context, database, groupContexts);
  if (["=", "!=", "<>", "<", "<=", ">", ">="].includes(expr.op)) {
    if (left === null || right === null) {
      return null;
    }
    const cmp = compareValues(left, right);
    switch (expr.op) {
      case "=":
        return cmp === 0;
      case "!=":
      case "<>":
        return cmp !== 0;
      case "<":
        return cmp < 0;
      case "<=":
        return cmp <= 0;
      case ">":
        return cmp > 0;
      case ">=":
        return cmp >= 0;
      default:
        return false;
    }
  }
  if (left === null || right === null) {
    return null;
  }
  switch (expr.op) {
    case "+":
      return Number(left) + Number(right);
    case "-":
      return Number(left) - Number(right);
    case "*":
      return Number(left) * Number(right);
    case "/":
      return Number(right) === 0 ? null : Number(left) / Number(right);
    case "%":
      return Number(right) === 0 ? null : Number(left) % Number(right);
    case "||":
      return String(left) + String(right);
    default:
      throw new DatabaseError(`unknown operator ${expr.op}`, "SQL");
  }
}
