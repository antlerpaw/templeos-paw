import { VectorError, mean, percentile, stddev } from './metrics.mjs';
export function getPath(object, path) {
  if (!path) return object;
  let current = object;
  for (const part of String(path).split('.')) {
    if (current === null || current === undefined) return undefined;
    current = current[part];
  }
  return current;
}
export function setPath(object, path, value) {
  const parts = String(path).split('.');
  let current = object;
  for (let i = 0; i < parts.length - 1; i++) {
    if (!current[parts[i]] || typeof current[parts[i]] !== 'object') current[parts[i]] = {};
    current = current[parts[i]];
  }
  current[parts[parts.length - 1]] = value;
  return object;
}
function valuesEqual(a, b) {
  if (Array.isArray(a)) return a.some((item) => valuesEqual(item, b));
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  return a === b;
}
function compareValues(actual, expected, operator) {
  if (Array.isArray(actual)) return actual.some((item) => compareValues(item, expected, operator));
  switch (operator) {
    case '$gt': return actual > expected;
    case '$gte': return actual >= expected;
    case '$lt': return actual < expected;
    case '$lte': return actual <= expected;
    case '$eq': return valuesEqual(actual, expected);
    case '$ne': return !valuesEqual(actual, expected);
    default: throw new VectorError(`unknown comparison ${operator}`);
  }
}
export const FILTER_OPERATORS = Object.freeze([
  '$eq', '$ne', '$gt', '$gte', '$lt', '$lte', '$in', '$nin', '$exists', '$contains', '$regex', '$between', '$size', '$type',
]);
export function matchCondition(actual, condition) {
  if (condition === null || typeof condition !== 'object' || Array.isArray(condition) || condition instanceof Date) {
    return valuesEqual(actual, condition);
  }
  const keys = Object.keys(condition);
  if (!keys.some((key) => key.startsWith('$'))) return valuesEqual(actual, condition);
  for (const [operator, expected] of Object.entries(condition)) {
    if (['$gt', '$gte', '$lt', '$lte', '$eq', '$ne'].includes(operator)) {
      if (!compareValues(actual, expected, operator)) return false;
    } else if (operator === '$in') {
      if (!expected.some((value) => valuesEqual(actual, value))) return false;
    } else if (operator === '$nin') {
      if (expected.some((value) => valuesEqual(actual, value))) return false;
    } else if (operator === '$exists') {
      if ((actual !== undefined) !== Boolean(expected)) return false;
    } else if (operator === '$contains') {
      if (Array.isArray(actual)) {
        if (!actual.some((item) => valuesEqual(item, expected))) return false;
      } else if (typeof actual === 'string') {
        if (!actual.toLowerCase().includes(String(expected).toLowerCase())) return false;
      } else return false;
    } else if (operator === '$regex') {
      const regex = expected instanceof RegExp ? expected : new RegExp(expected, condition.$options || 'i');
      if (!regex.test(String(actual ?? ''))) return false;
    } else if (operator === '$options') {
      continue;
    } else if (operator === '$between') {
      if (!(actual >= expected[0] && actual <= expected[1])) return false;
    } else if (operator === '$size') {
      if (!Array.isArray(actual) || actual.length !== expected) return false;
    } else if (operator === '$type') {
      const actualType = Array.isArray(actual) ? 'array' : actual === null ? 'null' : typeof actual;
      if (actualType !== expected) return false;
    } else if (operator === '$not') {
      if (matchCondition(actual, expected)) return false;
    } else {
      throw new VectorError(`unknown filter operator ${operator}`, 'BAD_FILTER');
    }
  }
  return true;
}
export function matchFilter(metadata, filter) {
  if (!filter || !Object.keys(filter).length) return true;
  for (const [key, condition] of Object.entries(filter)) {
    if (key === '$and') {
      if (!condition.every((sub) => matchFilter(metadata, sub))) return false;
    } else if (key === '$or') {
      if (!condition.some((sub) => matchFilter(metadata, sub))) return false;
    } else if (key === '$nor') {
      if (condition.some((sub) => matchFilter(metadata, sub))) return false;
    } else if (key === '$not') {
      if (matchFilter(metadata, condition)) return false;
    } else if (!matchCondition(getPath(metadata, key), condition)) {
      return false;
    }
  }
  return true;
}
export function compileFilter(filter) {
  validateFilter(filter);
  return (metadata) => matchFilter(metadata || {}, filter);
}
export function validateFilter(filter) {
  if (!filter) return true;
  if (typeof filter !== 'object' || Array.isArray(filter)) throw new VectorError('filter must be object', 'BAD_FILTER');
  for (const [key, condition] of Object.entries(filter)) {
    if (['$and', '$or', '$nor'].includes(key)) {
      if (!Array.isArray(condition)) throw new VectorError(`${key} needs array`, 'BAD_FILTER');
      condition.forEach(validateFilter);
    } else if (key === '$not') {
      validateFilter(condition);
    } else if (condition && typeof condition === 'object' && !Array.isArray(condition)) {
      for (const operator of Object.keys(condition)) {
        if (operator.startsWith('$') && ![...FILTER_OPERATORS, '$options', '$not'].includes(operator)) {
          throw new VectorError(`unknown filter operator ${operator}`, 'BAD_FILTER');
        }
      }
    }
  }
  return true;
}
export function filterRecords(records, filter) {
  const predicate = compileFilter(filter);
  return records.filter((record) => predicate(record.metadata || record));
}
export function estimateSelectivity(records, filter) {
  if (!records.length) return 0;
  return filterRecords(records, filter).length / records.length;
}
export class MetadataIndex {
  constructor(fields = []) {
    this.fields = fields;
    this.inverted = new Map();
    this.records = new Map();
  }
  indexRecord(id, metadata) {
    this.removeRecord(id);
    this.records.set(id, metadata);
    for (const field of this.fields) {
      const value = getPath(metadata, field);
      const values = Array.isArray(value) ? value : [value];
      for (const item of values) {
        if (item === undefined || typeof item === 'object') continue;
        const key = `${field}\u0000${String(item)}`;
        if (!this.inverted.has(key)) this.inverted.set(key, new Set());
        this.inverted.get(key).add(id);
      }
    }
    return this;
  }
  removeRecord(id) {
    if (!this.records.has(id)) return false;
    for (const ids of this.inverted.values()) ids.delete(id);
    this.records.delete(id);
    return true;
  }
  lookupEq(field, value) {
    return new Set(this.inverted.get(`${field}\u0000${String(value)}`) || []);
  }
  candidateIds(filter) {
    if (!filter) return null;
    for (const [field, condition] of Object.entries(filter)) {
      if (!this.fields.includes(field)) continue;
      if (condition === null || typeof condition !== 'object') return this.lookupEq(field, condition);
      if (condition.$eq !== undefined) return this.lookupEq(field, condition.$eq);
      if (Array.isArray(condition.$in)) {
        const union = new Set();
        for (const value of condition.$in) for (const id of this.lookupEq(field, value)) union.add(id);
        return union;
      }
    }
    return null;
  }
  stats() {
    return { fields: [...this.fields], keys: this.inverted.size, records: this.records.size };
  }
}
export function facetCounts(records, field, { limit = 20, minCount = 1 } = {}) {
  const counts = new Map();
  for (const record of records) {
    const metadata = record.metadata || record;
    const value = getPath(metadata, field);
    const values = Array.isArray(value) ? value : [value];
    for (const item of values) {
      if (item === undefined || item === null) continue;
      const key = String(item);
      counts.set(key, (counts.get(key) || 0) + 1);
    }
  }
  return [...counts.entries()]
    .map(([value, count]) => ({ value, count }))
    .filter((entry) => entry.count >= minCount)
    .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value))
    .slice(0, limit);
}
export function facets(records, fields, options = {}) {
  const out = {};
  for (const field of fields) out[field] = facetCounts(records, field, options);
  return out;
}
export function histogram(records, field, bucketCount = 10) {
  const values = records
    .map((record) => getPath(record.metadata || record, field))
    .filter((value) => typeof value === 'number' && Number.isFinite(value));
  if (!values.length) return [];
  const min = Math.min(...values);
  const max = Math.max(...values);
  const width = (max - min) / bucketCount || 1;
  const buckets = Array.from({ length: bucketCount }, (_, i) => ({
    min: min + i * width,
    max: i === bucketCount - 1 ? max : min + (i + 1) * width,
    count: 0,
  }));
  for (const value of values) {
    const index = Math.min(bucketCount - 1, Math.floor((value - min) / width));
    buckets[index].count++;
  }
  return buckets;
}
export function aggregate(records, spec = {}) {
  const groupBy = spec.groupBy ?? null;
  const metrics = spec.metrics ?? [{ op: 'count', as: 'count' }];
  const groups = new Map();
  for (const record of records) {
    const metadata = record.metadata || record;
    const key = groupBy ? String(getPath(metadata, groupBy) ?? '(missing)') : 'all';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(record);
  }
  const rows = [];
  for (const [key, groupRecords] of groups) {
    const row = { group: key, count: groupRecords.length };
    for (const metric of metrics) {
      const name = metric.as || `${metric.op}_${metric.field || 'count'}`;
      if (metric.op === 'count') {
        row[name] = groupRecords.length;
        continue;
      }
      const values = groupRecords
        .map((record) => getPath(record.metadata || record, metric.field))
        .filter((value) => typeof value === 'number' && Number.isFinite(value));
      if (metric.op === 'sum') row[name] = values.reduce((s, v) => s + v, 0);
      else if (metric.op === 'avg' || metric.op === 'mean') row[name] = mean(values);
      else if (metric.op === 'min') row[name] = values.length ? Math.min(...values) : null;
      else if (metric.op === 'max') row[name] = values.length ? Math.max(...values) : null;
      else if (metric.op === 'stddev') row[name] = stddev(values);
      else if (metric.op === 'p50') row[name] = percentile(values, 0.5);
      else if (metric.op === 'p95') row[name] = percentile(values, 0.95);
      else if (metric.op === 'distinct') {
        row[name] = new Set(groupRecords.map((record) => String(getPath(record.metadata || record, metric.field)))).size;
      } else throw new VectorError(`unknown aggregate op ${metric.op}`);
    }
    rows.push(row);
  }
  rows.sort((a, b) => b.count - a.count || a.group.localeCompare(b.group));
  const result = { groups: spec.limit ? rows.slice(0, spec.limit) : rows, total: records.length };
  if (spec.facets) result.facets = facets(records, spec.facets, spec.facetOptions || {});
  if (spec.histogram) result.histogram = histogram(records, spec.histogram.field, spec.histogram.buckets ?? 10);
  return result;
}
function parseDslValue(raw) {
  const value = raw.trim();
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    return value.slice(1, -1);
  }
  if (value === 'true') return true;
  if (value === 'false') return false;
  if (value === 'null') return null;
  if (/^-?\d+(\.\d+)?$/.test(value)) return Number(value);
  if (value.startsWith('[') && value.endsWith(']')) {
    return value.slice(1, -1).split(',').map((item) => parseDslValue(item.trim())).filter((item) => item !== '');
  }
  return value;
}
function tokenizeDsl(input) {
  const tokens = [];
  let i = 0;
  while (i < input.length) {
    if (/\s/.test(input[i])) {
      i++;
      continue;
    }
    const start = i;
    let token = '';
    let quote = null;
    let depth = 0;
    while (i < input.length) {
      const ch = input[i];
      if (quote) {
        token += ch;
        if (ch === quote) quote = null;
        i++;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        token += ch;
        i++;
        continue;
      }
      if (ch === '[') depth++;
      if (ch === ']') depth--;
      if (/\s/.test(ch) && depth === 0) break;
      token += ch;
      i++;
    }
    tokens.push({ token, position: start });
  }
  return tokens;
}
export function parseQueryDSL(input) {
  if (input && typeof input === 'object') return validateQueryObject(input);
  const text = String(input ?? '').trim();
  if (!text) throw new VectorError('empty DSL query', 'BAD_DSL');
  const query = { text: null, vector: null, k: 10, filter: {}, metric: null, hybridAlpha: null, mode: 'hybrid', options: {} };
  const freeText = [];
  for (const { token, position } of tokenizeDsl(text)) {
    const comparison = token.match(/^([A-Za-z_][\w.]*)(>=|<=|!=|=|>|<)(.+)$/);
    const colon = token.match(/^([A-Za-z_][\w.]*):(.+)$/);
    if (colon && ['text', 'q', 'vector', 'filter', 'facet', 'groupby'].includes(colon[1].toLowerCase())) {
      const key = colon[1].toLowerCase();
      const value = parseDslValue(colon[2]);
      if (key === 'text' || key === 'q') query.text = String(value);
      else if (key === 'vector') query.vector = Array.isArray(value) ? value.map(Number) : String(value).split(',').map(Number);
      else if (key === 'facet') (query.options.facets ||= []).push(String(value));
      else if (key === 'groupby') query.options.groupBy = String(value);
      else if (key === 'filter') {
        const inner = parseQueryDSL(String(value));
        Object.assign(query.filter, inner.filter);
      }
      continue;
    }
    if (comparison) {
      const [, field, operator, rawValue] = comparison;
      const value = parseDslValue(rawValue);
      const lowerField = field.toLowerCase();
      if (['k', 'limit', 'topk'].includes(lowerField)) query.k = Number(value);
      else if (lowerField === 'metric') query.metric = String(value);
      else if (['alpha', 'hybrid', 'hybridalpha'].includes(lowerField)) query.hybridAlpha = Number(value);
      else if (lowerField === 'mode') query.mode = String(value);
      else if (lowerField === 'efsearch') query.options.efSearch = Number(value);
      else if (lowerField === 'nprobe') query.options.nprobe = Number(value);
      else if (lowerField === 'rerank') query.options.rerank = Boolean(value);
      else if (operator === '=') query.filter[field] = value;
      else if (operator === '!=') query.filter[field] = { $ne: value };
      else if (operator === '>') query.filter[field] = { $gt: value };
      else if (operator === '>=') query.filter[field] = { $gte: value };
      else if (operator === '<') query.filter[field] = { $lt: value };
      else if (operator === '<=') query.filter[field] = { $lte: value };
      continue;
    }
    if (token.includes('=') || token.includes(':')) {
      throw new VectorError(`bad DSL token "${token}" at ${position}`, 'BAD_DSL');
    }
    freeText.push(token);
  }
  if (freeText.length && !query.text) query.text = freeText.join(' ');
  if (query.vector && query.vector.some((value) => !Number.isFinite(value))) {
    throw new VectorError('DSL vector contains non-numeric values', 'BAD_DSL');
  }
  if (!Number.isInteger(query.k) || query.k < 1) throw new VectorError('DSL k must be positive integer', 'BAD_DSL');
  validateFilter(query.filter);
  return query;
}
export function validateQueryObject(input) {
  const query = {
    text: input.text ?? input.q ?? null,
    vector: input.vector ?? null,
    k: input.k ?? input.limit ?? 10,
    filter: input.filter ?? {},
    metric: input.metric ?? null,
    hybridAlpha: input.hybridAlpha ?? input.alpha ?? null,
    mode: input.mode ?? 'hybrid',
    options: input.options ?? {},
  };
  validateFilter(query.filter);
  return query;
}
export function formatQueryDSL(query) {
  const parts = [];
  if (query.text) parts.push(`text:"${String(query.text).replace(/"/g, '')}"`);
  if (query.vector) parts.push(`vector:[${query.vector.join(',')}]`);
  parts.push(`k=${query.k ?? 10}`);
  if (query.metric) parts.push(`metric=${query.metric}`);
  if (query.hybridAlpha !== null && query.hybridAlpha !== undefined) parts.push(`alpha=${query.hybridAlpha}`);
  for (const [field, condition] of Object.entries(query.filter || {})) {
    if (condition && typeof condition === 'object' && !Array.isArray(condition)) {
      for (const [operator, value] of Object.entries(condition)) {
        const symbol = { $gt: '>', $gte: '>=', $lt: '<', $lte: '<=', $ne: '!=' }[operator];
        if (symbol) parts.push(`${field}${symbol}${value}`);
      }
    } else parts.push(`${field}=${condition}`);
  }
  return parts.join(' ');
}
export function sortRecords(records, sort) {
  if (!sort) return records;
  const specs = Array.isArray(sort) ? sort : [sort];
  return [...records].sort((a, b) => {
    for (const spec of specs) {
      const field = typeof spec === 'string' ? spec.replace(/^-/, '') : spec.field;
      const direction = typeof spec === 'string' ? (spec.startsWith('-') ? -1 : 1) : (spec.direction === 'desc' ? -1 : 1);
      const av = getPath(a.metadata || a, field);
      const bv = getPath(b.metadata || b, field);
      if (av < bv) return -direction;
      if (av > bv) return direction;
    }
    return 0;
  });
}
export function paginate(items, { offset = 0, limit = 10 } = {}) {
  return {
    items: items.slice(offset, offset + limit),
    total: items.length,
    offset,
    limit,
    hasMore: offset + limit < items.length,
    nextOffset: offset + limit < items.length ? offset + limit : null,
  };
}
