import { Segment, mergeSegmentStats } from './segment.mjs';
import { validateSchema, rowToValues } from './types.mjs';
import { Batch, SelectionVector } from './vector.mjs';
import { splitConjuncts, simplePredicate, collectColumns } from './expr.mjs';
import { intersectIndices } from './column.mjs';
import { selectivityForPredicate } from './stats.mjs';
export class Table {
  constructor(name, schema, options = {}) {
    this.name = name;
    this.schema = validateSchema(schema);
    this.segmentSize = options.segmentSize ?? 4096;
    this.encoding = options.encoding ?? null;
    this.segments = [];
    this.pendingRows = [];
    this.createdAt = Date.now();
    this.version = 0;
  }
  columnNames() {
    return this.schema.map((c) => c.name);
  }
  hasColumn(name) {
    return this.schema.some((c) => c.name === name);
  }
  columnType(name) {
    const col = this.schema.find((c) => c.name === name);
    if (!col) throw new Error(`unknown column ${name} on ${this.name}`);
    return col.type;
  }
  insert(row) {
    this.insertBatch([row]);
    return 1;
  }
  insertBatch(rows) {
    const values = rows.map((r) => rowToValues(r, this.schema));
    for (const v of values) this.pendingRows.push(v);
    this.version++;
    if (this.pendingRows.length >= this.segmentSize) this.flush();
    return values.length;
  }
  insertColumns(columnValues) {
    const names = this.columnNames();
    const length = columnValues[names[0]]?.length ?? 0;
    const rows = [];
    for (let i = 0; i < length; i++) rows.push(names.map((n) => columnValues[n][i]));
    return this.insertBatch(rows);
  }
  flush() {
    if (this.pendingRows.length === 0) return 0;
    let flushed = 0;
    while (this.pendingRows.length > 0) {
      const chunk = this.pendingRows.splice(0, this.segmentSize);
      this.segments.push(Segment.fromRows(this.schema, chunk, { encoding: this.encoding }));
      flushed += chunk.length;
    }
    return flushed;
  }
  rowCount() {
    return this.segments.reduce((s, seg) => s + seg.liveCount(), 0) + this.pendingRows.length;
  }
  totalRowsIncludingDeleted() {
    return this.segments.reduce((s, seg) => s + seg.length, 0) + this.pendingRows.length;
  }
  byteSize() {
    this.flush();
    return this.segments.reduce((s, seg) => s + seg.byteSize(), 0);
  }
  rawByteSize() {
    this.flush();
    return this.segments.reduce((s, seg) => s + seg.rawByteSize(), 0);
  }
  stats() {
    this.flush();
    return mergeSegmentStats(this.segments);
  }
  describe() {
    this.flush();
    return {
      name: this.name,
      schema: this.schema,
      rows: this.rowCount(),
      segments: this.segments.length,
      bytes: this.byteSize(),
      rawBytes: this.rawByteSize(),
      compressionRatio: this.rawByteSize() ? this.byteSize() / this.rawByteSize() : 1,
      segmentDetails: this.segments.map((s) => s.describe()),
      columnStats: this.stats(),
    };
  }
  scanBatches(columnNames = null) {
    this.flush();
    const names = columnNames ?? this.columnNames();
    const batches = [];
    for (const seg of this.segments) {
      const live = seg.liveIndices();
      if (live.length === 0) continue;
      const cols = seg.materialize(allLiveIndices(seg), names);
      batches.push(new Batch(cols, new SelectionVector(live)));
    }
    return batches;
  }
  scan(columnNames = null) {
    const batches = this.scanBatches(columnNames);
    if (batches.length === 0) {
      const names = columnNames ?? this.columnNames();
      return Batch.empty(names.map((n) => ({ name: n, type: this.columnType(n) })));
    }
    return Batch.concat(batches);
  }
  allRows() {
    return this.scan().toRows();
  }
  scanLateMaterialized(predicate, neededColumns) {
    this.flush();
    const conjuncts = predicate ? splitConjuncts(predicate) : [];
    const simple = conjuncts.map(simplePredicate).filter(Boolean);
    const predicateColumns = predicate ? [...collectColumns(predicate)] : [];
    const stats = {
      segmentsTotal: this.segments.length,
      segmentsPruned: 0,
      rowsScanned: 0,
      rowsAfterFilter: 0,
      columnsMaterialized: 0,
      valuesMaterialized: 0,
      predicateColumns,
      neededColumns: neededColumns.slice(),
      lateMaterialization: true,
    };
    const batches = [];
    for (const seg of this.segments) {
      stats.rowsScanned += seg.liveCount();
      let candidates = seg.liveIndices();
      let pruned = false;
      for (const p of simple) {
        if (!seg.hasColumn(p.column)) continue;
        if (!seg.canMatchPredicate(p.column, p.op, p.value)) {
          pruned = true;
          break;
        }
        const matched = seg.column(p.column).filterIndices(p.op, p.value, candidates);
        candidates = intersectIndices(candidates, matched);
        if (candidates.length === 0) break;
      }
      if (pruned) {
        stats.segmentsPruned++;
        continue;
      }
      if (candidates.length === 0) continue;
      const materializeNames = [...new Set([...neededColumns, ...predicateColumns])].filter((n) => seg.hasColumn(n));
      const cols = materializeNames.map((name) => ({
        name,
        type: seg.column(name).type,
        values: seg.column(name).materialize(candidates),
      }));
      stats.columnsMaterialized += materializeNames.length;
      stats.valuesMaterialized += materializeNames.length * candidates.length;
      stats.rowsAfterFilter += candidates.length;
      batches.push(new Batch(cols));
    }
    const batch = batches.length ? Batch.concat(batches) : Batch.empty(neededColumns.map((n) => ({ name: n, type: this.columnType(n) })));
    return { batch, stats };
  }
  estimateSelectivity(predicate) {
    const stats = this.stats();
    const conjuncts = splitConjuncts(predicate);
    let selectivity = 1;
    for (const conjunct of conjuncts) {
      const simple = simplePredicate(conjunct);
      if (simple && stats[simple.column]) selectivity *= selectivityForPredicate(stats[simple.column], simple.op, simple.value);
      else selectivity *= 0.33;
    }
    return selectivity;
  }
  deleteWhere(predicateFn) {
    this.flush();
    let deleted = 0;
    for (const seg of this.segments) {
      const toDelete = [];
      for (const i of seg.liveIndices()) {
        if (predicateFn(seg.rowAt(i))) toDelete.push(i);
      }
      deleted += seg.deleteIndices(toDelete);
    }
    this.version++;
    return deleted;
  }
  updateWhere(predicateFn, updates) {
    this.flush();
    const newRows = [];
    let updated = 0;
    for (const seg of this.segments) {
      const toDelete = [];
      for (const i of seg.liveIndices()) {
        const row = seg.rowAt(i);
        if (predicateFn(row)) {
          toDelete.push(i);
          const merged = typeof updates === 'function' ? { ...row, ...updates(row) } : { ...row, ...updates };
          newRows.push(merged);
          updated++;
        }
      }
      seg.deleteIndices(toDelete);
    }
    if (newRows.length) this.insertBatch(newRows);
    this.flush();
    this.version++;
    return updated;
  }
  vacuum() {
    this.flush();
    const before = this.segments.length;
    const merged = Segment.merge(this.schema, this.segments, { encoding: this.encoding });
    this.segments = merged.split(this.segmentSize).filter((s) => s.length > 0);
    this.version++;
    return { segmentsBefore: before, segmentsAfter: this.segments.length, rows: this.rowCount() };
  }
  compactSegments() {
    this.flush();
    this.segments = this.segments.map((s) => s.compact({ encoding: this.encoding })).filter((s) => s.length > 0);
    return this.segments.length;
  }
  addColumn(name, type, defaultVal = null) {
    this.flush();
    const rows = this.allRows().map((r) => ({ ...r, [name]: defaultVal }));
    this.schema = validateSchema([...this.schema, { name, type }]);
    this.segments = [];
    this.pendingRows = [];
    this.insertBatch(rows);
    this.flush();
    this.version++;
  }
  dropColumn(name) {
    this.flush();
    const rows = this.allRows();
    this.schema = validateSchema(this.schema.filter((c) => c.name !== name));
    this.segments = [];
    this.pendingRows = [];
    this.insertBatch(rows);
    this.flush();
    this.version++;
  }
  truncate() {
    this.segments = [];
    this.pendingRows = [];
    this.version++;
  }
  toJSON() {
    this.flush();
    return {
      name: this.name,
      schema: this.schema,
      segmentSize: this.segmentSize,
      encoding: this.encoding,
      version: this.version,
      segments: this.segments.map((s) => s.toJSON()),
    };
  }
  static fromJSON(obj) {
    const table = new Table(obj.name, obj.schema, { segmentSize: obj.segmentSize, encoding: obj.encoding });
    table.segments = obj.segments.map((s) => Segment.fromJSON(s));
    table.version = obj.version ?? 0;
    return table;
  }
}
function allLiveIndices(seg) {
  return Array.from({ length: seg.length }, (_, i) => i);
}
