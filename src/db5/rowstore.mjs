import { validateSchema, rowToValues, valuesToRow, estimateValueBytes, compareValues } from './types.mjs';
import { evalScalar, truthy } from './expr.mjs';
export class RowTable {
  constructor(name, schema) {
    this.name = name;
    this.schema = validateSchema(schema);
    this.rows = [];
  }
  insert(row) {
    this.rows.push(valuesToRow(rowToValues(row, this.schema), this.schema));
    return 1;
  }
  insertBatch(rows) {
    for (const row of rows) this.insert(row);
    return rows.length;
  }
  rowCount() {
    return this.rows.length;
  }
  byteSize() {
    let total = 0;
    for (const row of this.rows) {
      total += 56;
      for (const col of this.schema) total += estimateValueBytes(row[col.name]) + col.name.length * 2;
    }
    return total;
  }
  scanWhere(predicateExpr) {
    if (!predicateExpr) return this.rows.slice();
    return this.rows.filter((row) => truthy(evalScalar(predicateExpr, (name) => row[name.split('.').pop()] ?? null)));
  }
  aggregateWhere(predicateExpr, groupColumn, aggColumn, aggName = 'sum') {
    const groups = new Map();
    for (const row of this.scanWhere(predicateExpr)) {
      const key = groupColumn ? row[groupColumn] : null;
      let group = groups.get(key);
      if (!group) {
        group = { key, count: 0, sum: 0, min: null, max: null };
        groups.set(key, group);
      }
      group.count++;
      const value = aggColumn ? row[aggColumn] : 1;
      if (typeof value === 'number') group.sum += value;
      if (group.min === null || compareValues(value, group.min) < 0) group.min = value;
      if (group.max === null || compareValues(value, group.max) > 0) group.max = value;
    }
    return [...groups.values()].map((g) => ({
      [groupColumn ?? 'group']: g.key,
      value: aggName === 'count' ? g.count : aggName === 'avg' ? g.sum / g.count : aggName === 'min' ? g.min : aggName === 'max' ? g.max : g.sum,
      count: g.count,
    }));
  }
  deleteWhere(fn) {
    const before = this.rows.length;
    this.rows = this.rows.filter((row) => !fn(row));
    return before - this.rows.length;
  }
}
export function benchmarkCompare(columnarFn, rowFn, iterations = 3) {
  const run = (fn) => {
    let best = Infinity;
    let total = 0;
    let result = null;
    for (let i = 0; i < iterations; i++) {
      const start = performance.now();
      result = fn();
      const elapsed = performance.now() - start;
      total += elapsed;
      if (elapsed < best) best = elapsed;
    }
    return { bestMs: best, avgMs: total / iterations, result };
  };
  const columnar = run(columnarFn);
  const row = run(rowFn);
  return {
    columnar,
    row,
    speedupBest: row.bestMs / Math.max(columnar.bestMs, 0.001),
    speedupAvg: row.avgMs / Math.max(columnar.avgMs, 0.001),
  };
}
