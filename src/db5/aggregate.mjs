import { evalVectorFast } from './vector.mjs';
import { Batch } from './vector.mjs';
import { keyString, compareValues } from './types.mjs';
import { HyperLogLog } from './stats.mjs';
export class Aggregator {
  constructor(name, distinct = false) {
    this.name = name;
    this.distinct = distinct;
    this.count = 0;
    this.sum = 0;
    this.min = null;
    this.max = null;
    this.sumSq = 0;
    this.seen = distinct ? new Set() : null;
    this.hll = name === 'approx_count_distinct' ? new HyperLogLog(12) : null;
    this.values = name === 'median' || name === 'percentile' ? [] : null;
    this.first = null;
    this.last = null;
    this.hasFirst = false;
  }
  add(value) {
    if (this.name === 'count_star') {
      this.count++;
      return;
    }
    if (value === null || value === undefined) return;
    if (this.distinct) {
      const key = `${typeof value}:${value}`;
      if (this.seen.has(key)) return;
      this.seen.add(key);
    }
    if (this.hll) this.hll.add(value);
    if (!this.hasFirst) {
      this.first = value;
      this.hasFirst = true;
    }
    this.last = value;
    this.count++;
    if (typeof value === 'number') {
      this.sum += value;
      this.sumSq += value * value;
      if (this.values) this.values.push(value);
    }
    if (this.min === null || compareValues(value, this.min) < 0) this.min = value;
    if (this.max === null || compareValues(value, this.max) > 0) this.max = value;
  }
  merge(other) {
    this.count += other.count;
    this.sum += other.sum;
    this.sumSq += other.sumSq;
    if (other.min !== null && (this.min === null || compareValues(other.min, this.min) < 0)) this.min = other.min;
    if (other.max !== null && (this.max === null || compareValues(other.max, this.max) > 0)) this.max = other.max;
    if (this.values && other.values) this.values.push(...other.values);
    if (this.hll && other.hll) this.hll.merge(other.hll);
    if (this.seen && other.seen) for (const v of other.seen) this.seen.add(v);
    return this;
  }
  result() {
    switch (this.name) {
      case 'count':
      case 'count_star':
        return this.distinct ? this.seen.size : this.count;
      case 'sum':
        return this.count === 0 ? null : this.sum;
      case 'avg':
        return this.count === 0 ? null : this.sum / this.count;
      case 'min':
        return this.min;
      case 'max':
        return this.max;
      case 'variance': {
        if (this.count === 0) return null;
        const mean = this.sum / this.count;
        return Math.max(0, this.sumSq / this.count - mean * mean);
      }
      case 'stddev': {
        const v = this.resultVariance();
        return v === null ? null : Math.sqrt(v);
      }
      case 'count_distinct':
        return this.seen ? this.seen.size : this.count;
      case 'approx_count_distinct':
        return Math.round(this.hll.estimate());
      case 'median': {
        if (!this.values || this.values.length === 0) return null;
        const sorted = this.values.slice().sort((a, b) => a - b);
        const mid = Math.floor(sorted.length / 2);
        return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
      }
      case 'first':
        return this.first;
      case 'last':
        return this.last;
      case 'bool_and':
        return this.count === 0 ? null : this.min === true || this.min === 1;
      case 'bool_or':
        return this.count === 0 ? null : this.max === true || this.max === 1;
      default:
        throw new Error(`unknown aggregate ${this.name}`);
    }
  }
  resultVariance() {
    if (this.count === 0) return null;
    const mean = this.sum / this.count;
    return Math.max(0, this.sumSq / this.count - mean * mean);
  }
}
export const AGGREGATE_NAMES = new Set([
  'count', 'sum', 'avg', 'min', 'max', 'variance', 'stddev',
  'count_distinct', 'approx_count_distinct', 'median', 'first', 'last', 'bool_and', 'bool_or',
]);
export function hashAggregate(batch, groupExprs, aggregates) {
  const groupValues = groupExprs.map((g) => evalVectorFast(g.expr, batch));
  const aggInputValues = aggregates.map((a) => (a.arg ? evalVectorFast(a.arg, batch) : null));
  const groups = new Map();
  const ensureGroup = (key, keyValues) => {
    let group = groups.get(key);
    if (!group) {
      group = {
        keyValues,
        aggregators: aggregates.map((a) => new Aggregator(a.name === 'count' && !a.arg ? 'count_star' : a.name, a.distinct || a.name === 'count_distinct')),
      };
      groups.set(key, group);
    }
    return group;
  };
  if (groupExprs.length === 0) ensureGroup('', []);
  for (let row = 0; row < batch.length; row++) {
    const keyValues = groupValues.map((col) => col[row]);
    const key = keyString(keyValues);
    const group = ensureGroup(key, keyValues);
    for (let a = 0; a < aggregates.length; a++) {
      const input = aggInputValues[a];
      group.aggregators[a].add(input ? input[row] : 1);
    }
  }
  const columns = [];
  groupExprs.forEach((g, i) => {
    columns.push({ name: g.alias, type: g.type ?? 'string', values: [...groups.values()].map((grp) => grp.keyValues[i]) });
  });
  aggregates.forEach((a, i) => {
    columns.push({ name: a.alias, type: 'float', values: [...groups.values()].map((grp) => grp.aggregators[i].result()) });
  });
  if (columns.length === 0) columns.push({ name: '_empty', type: 'int', values: [] });
  return new Batch(columns);
}
export function sortAggregate(batch, groupExprs, aggregates) {
  const groupValues = groupExprs.map((g) => evalVectorFast(g.expr, batch));
  const order = Array.from({ length: batch.length }, (_, i) => i);
  order.sort((a, b) => {
    for (const col of groupValues) {
      const c = compareValues(col[a], col[b]);
      if (c !== 0) return c;
    }
    return 0;
  });
  const aggInputValues = aggregates.map((a) => (a.arg ? evalVectorFast(a.arg, batch) : null));
  const groupRows = [];
  let current = null;
  let currentKey = null;
  const flushCurrent = () => {
    if (current) groupRows.push(current);
  };
  for (const row of order) {
    const keyValues = groupValues.map((col) => col[row]);
    const key = keyString(keyValues);
    if (key !== currentKey) {
      flushCurrent();
      currentKey = key;
      current = {
        keyValues,
        aggregators: aggregates.map((a) => new Aggregator(a.name === 'count' && !a.arg ? 'count_star' : a.name, a.distinct)),
      };
    }
    aggregates.forEach((a, i) => current.aggregators[i].add(aggInputValues[i] ? aggInputValues[i][row] : 1));
  }
  flushCurrent();
  if (groupExprs.length === 0 && groupRows.length === 0) {
    groupRows.push({ keyValues: [], aggregators: aggregates.map((a) => new Aggregator(a.name === 'count' && !a.arg ? 'count_star' : a.name, a.distinct)) });
  }
  const columns = [];
  groupExprs.forEach((g, i) => columns.push({ name: g.alias, type: g.type ?? 'string', values: groupRows.map((r) => r.keyValues[i]) }));
  aggregates.forEach((a, i) => columns.push({ name: a.alias, type: 'float', values: groupRows.map((r) => r.aggregators[i].result()) }));
  return new Batch(columns);
}
export function aggregateValues(values, name) {
  const aggregator = new Aggregator(name, name === 'count_distinct');
  for (const v of values) aggregator.add(v);
  return aggregator.result();
}
export function windowRank(rows, orderKey, descending = false) {
  const sorted = rows.slice().sort((a, b) => {
    const c = compareValues(a[orderKey], b[orderKey]);
    return descending ? -c : c;
  });
  let rank = 0;
  let prev = Symbol('none');
  return sorted.map((row, i) => {
    if (row[orderKey] !== prev) {
      rank = i + 1;
      prev = row[orderKey];
    }
    return { ...row, rank, row_number: i + 1 };
  });
}
