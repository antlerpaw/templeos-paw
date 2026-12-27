import { ValidationError } from "./errors.mjs";
import { deepEqual } from "./util.mjs";
export function getPath(object, path) {
  if (!path) return object;
  let current = object;
  for (const part of String(path).split('.')) {
    if (current === null || current === undefined) return undefined;
    current = current[part];
  }
  return current;
}
export function opEq(a, b) {
  return a===b;
}
export function opNe(a, b) {
  return a!==b;
}
export function opGt(a, b) {
  return a>b;
}
export function opGte(a, b) {
  return a>=b;
}
export function opLt(a, b) {
  return a<b;
}
export function opLte(a, b) {
  return a<=b;
}
export function opContains(a, b) {
  return typeof a==='string' && typeof b==='string' && a.includes(b);
}
export function opStartsWith(a, b) {
  return typeof a==='string' && typeof b==='string' && a.startsWith(b);
}
export function opEndsWith(a, b) {
  return typeof a==='string' && typeof b==='string' && a.endsWith(b);
}
export function opIn(a, b) {
  return Array.isArray(b) && b.includes(a);
}
export function opNotIn(a, b) {
  return Array.isArray(b) && !b.includes(a);
}
export function opExists(a, b) {
  return a!==undefined && a!==null;
}
export function opMissing(a, b) {
  return a===undefined || a===null;
}
export function opMatches(a, b) {
  return typeof a==='string' && new RegExp(b).test(a);
}
export function opBetween(a, b) {
  return Array.isArray(b) && a>=b[0] && a<=b[1];
}
export function opLengthGt(a, b) {
  return (typeof a==='string'||Array.isArray(a)) && a.length>b;
}
export function opLengthEq(a, b) {
  return (typeof a==='string'||Array.isArray(a)) && a.length===b;
}
export const OPERATORS = Object.freeze({
  eq: opEq,
  ne: opNe,
  gt: opGt,
  gte: opGte,
  lt: opLt,
  lte: opLte,
  contains: opContains,
  startswith: opStartsWith,
  endswith: opEndsWith,
  in: opIn,
  notin: opNotIn,
  exists: opExists,
  missing: opMissing,
  matches: opMatches,
  between: opBetween,
  lengthgt: opLengthGt,
  lengtheq: opLengthEq,
  deepEq: (a, b) => deepEqual(a, b),
});

export function matchCondition(record, condition) {
  if (!condition || typeof condition !== "object") throw new ValidationError("condition must be an object");
  if (Array.isArray(condition.all)) return condition.all.every((c) => matchCondition(record, c));
  if (Array.isArray(condition.any)) return condition.any.some((c) => matchCondition(record, c));
  if (condition.not) return !matchCondition(record, condition.not);
  const opName = String(condition.op ?? "eq").toLowerCase();
  const fn = OPERATORS[opName] ?? OPERATORS[condition.op];
  if (!fn) throw new ValidationError(`unknown operator: ${condition.op}`);
  const actual = condition.field ? getPath(record, condition.field) : record;
  return fn(actual, condition.value);
}
export function filterRecords(records, condition) {
  if (!condition) return [...records];
  return records.filter((record) => matchCondition(record, condition));
}
export function aggregateRecords(records, spec = {}) {
  const groupField = spec.groupBy ?? null;
  const valueField = spec.valueField ?? null;
  const groups = new Map();
  for (const record of records) {
    const key = groupField ? String(getPath(record, groupField) ?? "null") : "all";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(record);
  }
  const out = [];
  for (const [key, items] of groups.entries()) {
    const values = valueField ? items.map((r) => Number(getPath(r, valueField))).filter((v) => Number.isFinite(v)) : [];
    const total = values.reduce((s, v) => s + v, 0);
    out.push({
      key,
      count: items.length,
      sum: total,
      avg: values.length ? total / values.length : 0,
      min: values.length ? Math.min(...values) : 0,
      max: values.length ? Math.max(...values) : 0,
      firstOffset: items[0]?.offset ?? null,
      lastOffset: items[items.length - 1]?.offset ?? null,
    });
  }
  return out.sort((a, b) => b.count - a.count);
}
export function windowedCounts(records, windowMs, timestampField = "timestamp") {
  if (!Number.isFinite(windowMs) || windowMs <= 0) throw new ValidationError("windowMs must be positive");
  const windows = new Map();
  for (const record of records) {
    const ts = Number(getPath(record, timestampField) ?? 0);
    const start = Math.floor(ts / windowMs) * windowMs;
    windows.set(start, (windows.get(start) ?? 0) + 1);
  }
  return [...windows.entries()].sort((a, b) => a[0] - b[0]).map(([start, count]) => ({ start, end: start + windowMs, count }));
}
export function topKeys(records, limit = 10) {
  const counts = new Map();
  for (const record of records) {
    const key = record.key === null || record.key === undefined ? "null" : String(record.key);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()].map(([key, count]) => ({ key, count })).sort((a, b) => b.count - a.count).slice(0, limit);
}
export function distinctValues(records, field) {
  const seen = new Set();
  const out = [];
  for (const record of records) {
    const value = getPath(record, field);
    const marker = JSON.stringify(value);
    if (!seen.has(marker)) {
      seen.add(marker);
      out.push(value);
    }
  }
  return out;
}
export function projectRecords(records, fields) {
  return records.map((record) => {
    const out = {};
    for (const field of fields) out[field] = getPath(record, field);
    return out;
  });
}
export function sortRecords(records, field, direction = "asc") {
  const sign = direction === "desc" ? -1 : 1;
  return [...records].sort((a, b) => {
    const va = getPath(a, field);
    const vb = getPath(b, field);
    if (va < vb) return -1 * sign;
    if (va > vb) return 1 * sign;
    return (a.offset ?? 0) - (b.offset ?? 0);
  });
}
export function paginateRecords(records, page = 1, pageSize = 100) {
  if (!Number.isInteger(page) || page < 1) throw new ValidationError("page must be >= 1");
  if (!Number.isInteger(pageSize) || pageSize < 1) throw new ValidationError("pageSize must be >= 1");
  const total = records.length;
  const start = (page - 1) * pageSize;
  return { page, pageSize, total, totalPages: Math.ceil(total / pageSize), items: records.slice(start, start + pageSize) };
}

