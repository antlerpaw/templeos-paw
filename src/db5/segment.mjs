import { ColumnChunk, allIndices } from './column.mjs';
import { mergeStats } from './stats.mjs';
import { valuesToRow } from './types.mjs';
let nextSegmentId = 1;
export class Segment {
  constructor(schema, columns, id = null) {
    this.id = id ?? nextSegmentId++;
    if (id !== null && id >= nextSegmentId) nextSegmentId = id + 1;
    this.schema = schema;
    this.columns = columns;
    this.length = columns.length ? columns[0].length : 0;
    for (const col of columns) {
      if (col.length !== this.length) throw new Error('segment column length mismatch');
    }
    this.deleted = new Uint8Array(this.length);
    this.deletedCount = 0;
    this.sealed = true;
    this.createdAt = Date.now();
  }
  static fromRows(schema, rows, options = {}) {
    const columnValues = schema.map(() => []);
    for (const row of rows) {
      for (let i = 0; i < schema.length; i++) columnValues[i].push(row[i]);
    }
    const columns = schema.map((col, i) => new ColumnChunk(col.name, col.type, columnValues[i], options));
    return new Segment(schema, columns, options.id ?? null);
  }
  static empty(schema) {
    return Segment.fromRows(schema, []);
  }
  column(name) {
    const col = this.columns.find((c) => c.name === name);
    if (!col) throw new Error(`unknown column ${name}`);
    return col;
  }
  hasColumn(name) {
    return this.columns.some((c) => c.name === name);
  }
  liveCount() {
    return this.length - this.deletedCount;
  }
  isDeleted(index) {
    return this.deleted[index] === 1;
  }
  deleteIndices(indices) {
    let changed = 0;
    for (const i of indices) {
      if (i >= 0 && i < this.length && !this.deleted[i]) {
        this.deleted[i] = 1;
        this.deletedCount++;
        changed++;
      }
    }
    return changed;
  }
  liveIndices() {
    const out = [];
    for (let i = 0; i < this.length; i++) if (!this.deleted[i]) out.push(i);
    return Uint32Array.from(out);
  }
  zoneMap() {
    const map = {};
    for (const col of this.columns) map[col.name] = { min: col.stats.min, max: col.stats.max, nullCount: col.stats.nullCount, distinct: col.stats.distinct };
    return map;
  }
  canMatchPredicate(columnName, op, value) {
    if (this.liveCount() === 0) return false;
    return this.column(columnName).canMatch(op, value);
  }
  byteSize() {
    return this.columns.reduce((s, c) => s + c.byteSize(), 0) + this.deleted.length;
  }
  rawByteSize() {
    return this.columns.reduce((s, c) => s + c.rawByteSize(), 0);
  }
  materialize(indices, columnNames = null) {
    const names = columnNames ?? this.schema.map((c) => c.name);
    const cols = names.map((name) => ({ name, type: this.column(name).type, values: this.column(name).materialize(indices) }));
    return cols;
  }
  rowsAt(indices, columnNames = null) {
    const cols = this.materialize(indices, columnNames);
    const rows = [];
    for (let r = 0; r < indices.length; r++) {
      const row = {};
      for (const col of cols) row[col.name] = col.values[r];
      rows.push(row);
    }
    return rows;
  }
  allRows() {
    return this.rowsAt(this.liveIndices());
  }
  rowAt(index) {
    const values = this.columns.map((c) => c.get(index));
    return valuesToRow(values, this.schema);
  }
  valuesAt(index) {
    return this.columns.map((c) => c.get(index));
  }
  appendRows(rows, options = {}) {
    if (rows.length === 0) return this;
    const existing = this.allRows().map((row) => this.schema.map((c) => row[c.name]));
    return Segment.fromRows(this.schema, existing.concat(rows), { ...options, id: this.id });
  }
  compact(options = {}) {
    const rows = this.liveIndices().length === this.length ? null : this.allRows().map((row) => this.schema.map((c) => row[c.name]));
    if (!rows) return this;
    return Segment.fromRows(this.schema, rows, { ...options, id: this.id });
  }
  slice(start, end) {
    const columns = this.columns.map((c) => c.slice(start, end));
    const seg = new Segment(this.schema, columns);
    seg.deleted = this.deleted.slice(start, end);
    seg.deletedCount = seg.deleted.reduce((s, v) => s + v, 0);
    return seg;
  }
  split(maxRows) {
    const out = [];
    for (let start = 0; start < this.length; start += maxRows) out.push(this.slice(start, Math.min(this.length, start + maxRows)));
    return out.length ? out : [Segment.empty(this.schema)];
  }
  static merge(schema, segments, options = {}) {
    const rows = [];
    for (const seg of segments) {
      for (const row of seg.allRows()) rows.push(schema.map((c) => row[c.name]));
    }
    return Segment.fromRows(schema, rows, options);
  }
  statsByColumn() {
    const out = {};
    for (const col of this.columns) out[col.name] = col.stats;
    return out;
  }
  describe() {
    return {
      id: this.id,
      rows: this.length,
      liveRows: this.liveCount(),
      deletedRows: this.deletedCount,
      bytes: this.byteSize(),
      rawBytes: this.rawByteSize(),
      columns: this.columns.map((c) => c.describe()),
      zoneMap: this.zoneMap(),
    };
  }
  toJSON() {
    return {
      id: this.id,
      schema: this.schema,
      columns: this.columns.map((c) => c.toJSON()),
      deleted: Array.from(this.deleted),
    };
  }
  static fromJSON(obj) {
    const columns = obj.columns.map((c) => ColumnChunk.fromJSON(c));
    const seg = new Segment(obj.schema, columns, obj.id);
    seg.deleted = Uint8Array.from(obj.deleted ?? []);
    seg.deletedCount = seg.deleted.reduce((s, v) => s + v, 0);
    return seg;
  }
}
export function mergeSegmentStats(segments) {
  const byColumn = {};
  for (const seg of segments) {
    for (const col of seg.columns) {
      byColumn[col.name] = byColumn[col.name] ? mergeStats(byColumn[col.name], col.stats) : { ...col.stats };
    }
  }
  return byColumn;
}
export { allIndices };
