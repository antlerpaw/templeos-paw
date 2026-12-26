import { Table } from './table.mjs';
import { parseSql } from './parser.mjs';
import { executeSelect, explainSelect, planCost } from './planner.mjs';
import { Wal, snapshotDatabase, restoreSnapshot, replayWal, checkpoint } from './wal.mjs';
import { evalScalar, truthy } from './expr.mjs';
export class Database {
  constructor(name = 'db5') {
    this.name = name;
    this.tables = new Map();
    this.wal = new Wal();
    this.queryCount = 0;
    this.totalQueryMs = 0;
  }
  createTable(name, schema, options = {}, internal = {}) {
    if (this.tables.has(name)) throw new Error(`table ${name} already exists`);
    const table = new Table(name, schema, options);
    this.tables.set(name, table);
    if (internal.log !== false) this.wal.append('createTable', name, { schema: table.schema, options });
    return table;
  }
  dropTable(name) {
    if (!this.tables.delete(name)) throw new Error(`unknown table ${name}`);
    this.wal.append('dropTable', name, {});
    return true;
  }
  getTable(name) {
    const table = this.tables.get(name);
    if (!table) throw new Error(`unknown table ${name}; have ${[...this.tables.keys()].join(',')}`);
    return table;
  }
  hasTable(name) {
    return this.tables.has(name);
  }
  listTables() {
    return [...this.tables.values()].map((t) => ({ name: t.name, rows: t.rowCount(), columns: t.columnNames(), segments: t.segments.length }));
  }
  insert(tableName, row) {
    return this.insertBatch(tableName, [row]);
  }
  insertBatch(tableName, rows, options = {}) {
    const table = this.getTable(tableName);
    const inserted = table.insertBatch(rows);
    if (options.log !== false) {
      const normalized = rows.map((r) => (Array.isArray(r) ? Object.fromEntries(table.schema.map((c, i) => [c.name, r[i]])) : r));
      this.wal.append('insert', tableName, { rows: normalized });
    }
    if (options.flush) table.flush();
    return inserted;
  }
  query(sql, options = {}) {
    const stmt = parseSql(sql);
    return this.execute(stmt, options);
  }
  execute(stmt, options = {}) {
    const start = performance.now();
    let result;
    switch (stmt.kind) {
      case 'select':
        result = executeSelect(this, stmt, options);
        break;
      case 'createTable': {
        const table = this.createTable(stmt.name, stmt.columns);
        result = { rows: [], columns: [], created: table.name, explain: [`CreateTable ${stmt.name}`] };
        break;
      }
      case 'dropTable':
        this.dropTable(stmt.name);
        result = { rows: [], columns: [], dropped: stmt.name, explain: [`DropTable ${stmt.name}`] };
        break;
      case 'insert': {
        const table = this.getTable(stmt.table);
        const rows = stmt.rows.map((exprRow) => {
          const values = exprRow.map((expr) => evalScalar(expr, () => null));
          if (stmt.columns) {
            const obj = {};
            stmt.columns.forEach((colName, i) => {
              obj[colName] = values[i];
            });
            return obj;
          }
          return values;
        });
        const inserted = this.insertBatch(stmt.table, rows, { flush: true });
        result = { rows: [], columns: [], inserted, explain: [`Insert ${stmt.table} rows=${inserted}`] };
        break;
      }
      case 'insertSelect': {
        const selected = executeSelect(this, stmt.query, options);
        const inserted = this.insertBatch(stmt.table, selected.rows, { flush: true });
        result = { rows: [], columns: [], inserted, explain: [...selected.explain, `InsertSelect ${stmt.table} rows=${inserted}`] };
        break;
      }
      case 'delete': {
        const table = this.getTable(stmt.table);
        const deleted = stmt.where
          ? table.deleteWhere((row) => truthy(evalScalar(stmt.where, (name) => row[name.split('.').pop()] ?? null)))
          : table.deleteWhere(() => true);
        result = { rows: [], columns: [], deleted, explain: [`Delete ${stmt.table} rows=${deleted}`] };
        break;
      }
      case 'update': {
        const table = this.getTable(stmt.table);
        const updated = table.updateWhere(
          (row) => (stmt.where ? truthy(evalScalar(stmt.where, (name) => row[name.split('.').pop()] ?? null)) : true),
          (row) => {
            const changes = {};
            for (const assignment of stmt.assignments) {
              changes[assignment.column] = evalScalar(assignment.expr, (name) => row[name.split('.').pop()] ?? null);
            }
            return changes;
          },
        );
        result = { rows: [], columns: [], updated, explain: [`Update ${stmt.table} rows=${updated}`] };
        break;
      }
      default:
        throw new Error(`unsupported statement ${stmt.kind}`);
    }
    this.queryCount++;
    this.totalQueryMs += performance.now() - start;
    return result;
  }
  explain(sql) {
    const stmt = parseSql(sql);
    if (stmt.kind !== 'select') return [`${stmt.kind}`];
    return explainSelect(this, stmt);
  }
  cost(sql) {
    const stmt = parseSql(sql);
    if (stmt.kind !== 'select') return { cost: 1 };
    return planCost(this, stmt);
  }
  snapshot() {
    for (const table of this.tables.values()) table.flush();
    return snapshotDatabase(this);
  }
  restore(bytesOrBase64) {
    return restoreSnapshot(this, bytesOrBase64);
  }
  checkpoint() {
    for (const table of this.tables.values()) table.flush();
    return checkpoint(this);
  }
  replay(wal, fromLsn = 0) {
    return replayWal(this, wal, fromLsn);
  }
  vacuumAll() {
    const out = {};
    for (const table of this.tables.values()) out[table.name] = table.vacuum();
    return out;
  }
  stats() {
    const tables = [...this.tables.values()].map((t) => t.describe());
    return {
      name: this.name,
      tables: tables.length,
      rows: tables.reduce((s, t) => s + t.rows, 0),
      bytes: tables.reduce((s, t) => s + t.bytes, 0),
      rawBytes: tables.reduce((s, t) => s + t.rawBytes, 0),
      walEntries: this.wal.entries.length,
      queryCount: this.queryCount,
      avgQueryMs: this.queryCount ? this.totalQueryMs / this.queryCount : 0,
      tableDetails: tables,
    };
  }
}
export function createDatabase(name) {
  return new Database(name);
}
