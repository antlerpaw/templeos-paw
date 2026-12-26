import { evalScalar, truthy } from './expr.mjs';
import { compareValues } from './types.mjs';
export class SelectionVector {
  constructor(indices = null, length = 0) {
    this.indices = indices ? Uint32Array.from(indices) : null;
    this.length = indices ? indices.length : length;
  }
  static all(length) {
    return new SelectionVector(null, length);
  }
  static from(indices) {
    return new SelectionVector(indices);
  }
  get(i) {
    return this.indices ? this.indices[i] : i;
  }
  toArray() {
    if (this.indices) return Array.from(this.indices);
    return Array.from({ length: this.length }, (_, i) => i);
  }
  filter(mask) {
    const out = [];
    for (let i = 0; i < this.length; i++) if (mask[i]) out.push(this.get(i));
    return new SelectionVector(out);
  }
  slice(start, end) {
    return new SelectionVector(this.toArray().slice(start, end));
  }
  isIdentity() {
    return this.indices === null;
  }
  density(baseLength) {
    return baseLength === 0 ? 0 : this.length / baseLength;
  }
}
export class Batch {
  constructor(columns, selection = null) {
    this.columns = columns;
    this.baseLength = columns.length ? columns[0].values.length : 0;
    for (const c of columns) {
      if (c.values.length !== this.baseLength) throw new Error('batch column length mismatch');
    }
    this.selection = selection ?? SelectionVector.all(this.baseLength);
  }
  get length() {
    return this.selection.length;
  }
  columnNames() {
    return this.columns.map((c) => c.name);
  }
  column(name) {
    const c = this.columns.find((x) => x.name === name);
    if (!c) throw new Error(`unknown batch column ${name}; have ${this.columnNames().join(',')}`);
    return c;
  }
  hasColumn(name) {
    return this.columns.some((c) => c.name === name);
  }
  valueAt(row, name) {
    return this.column(name).values[this.selection.get(row)];
  }
  valuesOf(name) {
    const values = this.column(name).values;
    if (this.selection.isIdentity()) return values.slice();
    const out = new Array(this.length);
    for (let i = 0; i < this.length; i++) out[i] = values[this.selection.get(i)];
    return out;
  }
  rowAt(row) {
    const idx = this.selection.get(row);
    const obj = {};
    for (const c of this.columns) obj[c.name] = c.values[idx];
    return obj;
  }
  toRows() {
    const rows = [];
    for (let i = 0; i < this.length; i++) rows.push(this.rowAt(i));
    return rows;
  }
  materialize() {
    if (this.selection.isIdentity()) return this;
    const columns = this.columns.map((c) => ({ name: c.name, type: c.type, values: this.valuesOf(c.name) }));
    return new Batch(columns);
  }
  withSelection(selection) {
    return new Batch(this.columns, selection);
  }
  slice(start, end) {
    return new Batch(this.columns, this.selection.slice(start, end));
  }
  static fromRows(rows, schema = null) {
    const names = schema ? schema.map((c) => c.name) : rows.length ? Object.keys(rows[0]) : [];
    const columns = names.map((name) => ({
      name,
      type: schema?.find((c) => c.name === name)?.type ?? 'string',
      values: rows.map((r) => r[name] ?? null),
    }));
    return new Batch(columns);
  }
  static empty(schema = []) {
    return new Batch(schema.map((c) => ({ name: c.name, type: c.type, values: [] })));
  }
  static concat(batches) {
    const nonEmpty = batches.filter((b) => b.columns.length > 0);
    if (nonEmpty.length === 0) return new Batch([]);
    const names = nonEmpty[0].columnNames();
    const columns = names.map((name) => ({
      name,
      type: nonEmpty[0].column(name).type,
      values: nonEmpty.flatMap((b) => b.valuesOf(name)),
    }));
    return new Batch(columns);
  }
}
export function evalVector(expr, batch) {
  const out = new Array(batch.length);
  const columnCache = new Map();
  const getForRow = (row) => (name) => {
    if (!columnCache.has(name)) columnCache.set(name, batch.column(name).values);
    return columnCache.get(name)[batch.selection.get(row)];
  };
  for (let i = 0; i < batch.length; i++) out[i] = evalScalar(expr, getForRow(i));
  return out;
}
export function evalVectorFast(expr, batch) {
  if (expr.kind === 'col') return batch.selection.isIdentity() ? batch.column(expr.name).values : batch.valuesOf(expr.name);
  if (expr.kind === 'lit') return new Array(batch.length).fill(expr.value);
  if (expr.kind === 'bin' && ['+', '-', '*', '/', '=', '<', '>', '<=', '>=', '<>', '!='].includes(expr.op)) {
    const left = evalVectorFast(expr.left, batch);
    const right = evalVectorFast(expr.right, batch);
    const out = new Array(batch.length);
    for (let i = 0; i < batch.length; i++) {
      const l = left[i];
      const r = right[i];
      if (l === null || r === null) {
        out[i] = null;
        continue;
      }
      switch (expr.op) {
        case '+': out[i] = l + r; break;
        case '-': out[i] = l - r; break;
        case '*': out[i] = l * r; break;
        case '/': out[i] = r === 0 ? null : l / r; break;
        case '=': out[i] = l === r; break;
        case '<>':
        case '!=': out[i] = l !== r; break;
        case '<': out[i] = compareValues(l, r) < 0; break;
        case '<=': out[i] = compareValues(l, r) <= 0; break;
        case '>': out[i] = compareValues(l, r) > 0; break;
        case '>=': out[i] = compareValues(l, r) >= 0; break;
      }
    }
    return out;
  }
  if (expr.kind === 'bin' && (expr.op === 'AND' || expr.op === 'OR')) {
    const left = evalVectorFast(expr.left, batch);
    const right = evalVectorFast(expr.right, batch);
    const out = new Array(batch.length);
    for (let i = 0; i < batch.length; i++) {
      if (expr.op === 'AND') {
        if ((left[i] !== null && !truthy(left[i])) || (right[i] !== null && !truthy(right[i]))) out[i] = false;
        else if (left[i] === null || right[i] === null) out[i] = null;
        else out[i] = true;
      } else {
        if (truthy(left[i]) || truthy(right[i])) out[i] = true;
        else if (left[i] === null || right[i] === null) out[i] = null;
        else out[i] = false;
      }
    }
    return out;
  }
  return evalVector(expr, batch);
}
export function filterBatch(batch, predicate) {
  const maskValues = evalVectorFast(predicate, batch);
  const kept = [];
  for (let i = 0; i < batch.length; i++) if (truthy(maskValues[i])) kept.push(batch.selection.get(i));
  return new Batch(batch.columns, new SelectionVector(kept));
}
export function projectBatch(batch, projections) {
  const materialized = batch.materialize();
  const columns = projections.map((p) => ({
    name: p.alias,
    type: p.type ?? 'string',
    values: evalVectorFast(p.expr, materialized),
  }));
  return new Batch(columns);
}
export function sortBatch(batch, orderBy) {
  const materialized = batch.materialize();
  const keyColumns = orderBy.map((o) => ({ values: evalVectorFast(o.expr, materialized), descending: o.descending, nullsFirst: o.nullsFirst }));
  const indices = Array.from({ length: materialized.length }, (_, i) => i);
  indices.sort((a, b) => {
    for (const key of keyColumns) {
      const va = key.values[a];
      const vb = key.values[b];
      if (va === null && vb === null) continue;
      if (va === null) return key.nullsFirst ? -1 : 1;
      if (vb === null) return key.nullsFirst ? 1 : -1;
      const c = compareValues(va, vb);
      if (c !== 0) return key.descending ? -c : c;
    }
    return a - b;
  });
  return new Batch(materialized.columns, new SelectionVector(indices));
}
export function limitBatch(batch, limit, offset = 0) {
  const start = Math.min(offset, batch.length);
  const end = limit === null || limit === undefined ? batch.length : Math.min(batch.length, start + limit);
  return batch.slice(start, end);
}
export function distinctBatch(batch) {
  const materialized = batch.materialize();
  const seen = new Set();
  const kept = [];
  for (let i = 0; i < materialized.length; i++) {
    const key = materialized.columns.map((c) => `${typeof c.values[i]}:${c.values[i]}`).join('\x1f');
    if (!seen.has(key)) {
      seen.add(key);
      kept.push(i);
    }
  }
  return new Batch(materialized.columns, new SelectionVector(kept));
}
export function topKBatch(batch, orderBy, k) {
  if (k >= batch.length) return sortBatch(batch, orderBy);
  const sorted = sortBatch(batch, orderBy);
  return limitBatch(sorted, k);
}
export function renameBatch(batch, mapping) {
  const columns = batch.columns.map((c) => ({ ...c, name: mapping[c.name] ?? c.name }));
  return new Batch(columns, batch.selection);
}
export function addColumn(batch, name, type, values) {
  const materialized = batch.materialize();
  if (values.length !== materialized.length) throw new Error('addColumn length mismatch');
  return new Batch([...materialized.columns, { name, type, values }]);
}
