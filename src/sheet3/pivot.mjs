import { isError, compareValues, matchesCriteria } from './values.mjs';
export const AGGREGATORS = {
  sum: (values) => nums(values).reduce((a, b) => a + b, 0),
  count: (values) => values.filter((v) => v !== null && v !== undefined && v !== '').length,
  countNums: (values) => nums(values).length,
  countUnique: (values) => new Set(values.filter((v) => v !== null && v !== '').map(String)).size,
  average: (values) => {
    const list = nums(values);
    return list.length ? list.reduce((a, b) => a + b, 0) / list.length : null;
  },
  min: (values) => {
    const list = nums(values);
    return list.length ? Math.min(...list) : null;
  },
  max: (values) => {
    const list = nums(values);
    return list.length ? Math.max(...list) : null;
  },
  product: (values) => {
    const list = nums(values);
    return list.length ? list.reduce((a, b) => a * b, 1) : null;
  },
  median: (values) => {
    const list = nums(values).sort((a, b) => a - b);
    if (!list.length) return null;
    const mid = Math.floor(list.length / 2);
    return list.length % 2 ? list[mid] : (list[mid - 1] + list[mid]) / 2;
  },
  stddev: (values) => {
    const list = nums(values);
    if (list.length < 2) return null;
    const mean = list.reduce((a, b) => a + b, 0) / list.length;
    return Math.sqrt(list.reduce((a, b) => a + (b - mean) ** 2, 0) / (list.length - 1));
  },
  stddevp: (values) => {
    const list = nums(values);
    if (!list.length) return null;
    const mean = list.reduce((a, b) => a + b, 0) / list.length;
    return Math.sqrt(list.reduce((a, b) => a + (b - mean) ** 2, 0) / list.length);
  },
  variance: (values) => {
    const list = nums(values);
    if (list.length < 2) return null;
    const mean = list.reduce((a, b) => a + b, 0) / list.length;
    return list.reduce((a, b) => a + (b - mean) ** 2, 0) / (list.length - 1);
  },
  first: (values) => (values.length ? values[0] : null),
  last: (values) => (values.length ? values[values.length - 1] : null),
};
function nums(values) {
  return values.filter((v) => typeof v === 'number' && !isError(v));
}
export function aggregate(values, agg = 'sum') {
  const fn = typeof agg === 'function' ? agg : AGGREGATORS[agg];
  if (!fn) throw new Error(`Unknown aggregator ${agg}`);
  return fn(values);
}
export function pivotTable(data, spec = {}) {
  if (!Array.isArray(data) || !data.length) {
    return { headers: [], rows: [], rowKeys: [], colKeys: [], grandTotals: [], spec };
  }
  const headers = data[0].map((h) => String(h));
  const records = data.slice(1).map((row) => {
    const rec = {};
    headers.forEach((h, i) => { rec[h] = row[i] === undefined ? null : row[i]; });
    return rec;
  });
  return pivotRecords(records, spec, headers);
}
export function pivotRecords(records, spec = {}, fields = null) {
  const rowFields = normalizeFields(spec.rows);
  const colFields = normalizeFields(spec.cols);
  const valueSpecs = normalizeValueSpecs(spec.values, fields || collectFields(records));
  const filtered = records.filter((rec) => passesFilters(rec, spec.filters));
  const rowGroups = groupBy(filtered, rowFields, spec);
  const colGroups = groupBy(filtered, colFields, spec);
  const rowKeys = [...rowGroups.keys()].map((k) => JSON.parse(k));
  const colKeys = colFields.length ? [...colGroups.keys()].map((k) => JSON.parse(k)) : [[]];
  sortKeys(rowKeys, spec.sortRows);
  sortKeys(colKeys, spec.sortCols);
  const headerRow = buildHeaders(rowFields, colKeys, valueSpecs, spec);
  const rows = [];
  for (const rowKey of rowKeys) {
    const out = rowKey.slice();
    for (const colKey of colKeys) {
      const subset = filtered.filter((rec) => keyMatches(rec, rowFields, rowKey)
        && keyMatches(rec, colFields, colKey));
      for (const vs of valueSpecs) {
        out.push(aggregate(subset.map((rec) => rec[vs.field]), vs.agg));
      }
    }
    if (spec.rowGrandTotals && colFields.length) {
      const subset = filtered.filter((rec) => keyMatches(rec, rowFields, rowKey));
      for (const vs of valueSpecs) out.push(aggregate(subset.map((rec) => rec[vs.field]), vs.agg));
    }
    rows.push(out);
  }
  let grandTotals = null;
  if (spec.grandTotals !== false) {
    grandTotals = rowFields.map(() => null);
    grandTotals[0] = spec.grandTotalLabel || 'Grand Total';
    for (const colKey of colKeys) {
      const subset = filtered.filter((rec) => keyMatches(rec, colFields, colKey));
      for (const vs of valueSpecs) grandTotals.push(aggregate(subset.map((rec) => rec[vs.field]), vs.agg));
    }
    if (spec.rowGrandTotals && colFields.length) {
      for (const vs of valueSpecs) grandTotals.push(aggregate(filtered.map((rec) => rec[vs.field]), vs.agg));
    }
    rows.push(grandTotals);
  }
  return {
    headers: headerRow,
    rows,
    rowKeys,
    colKeys,
    valueSpecs,
    rowFields,
    colFields,
    grandTotals,
    recordCount: filtered.length,
    spec,
    toGrid() { return [headerRow, ...rows]; },
  };
}
function normalizeFields(fields) {
  if (!fields) return [];
  return (Array.isArray(fields) ? fields : [fields]).map((f) => (typeof f === 'string' ? f : f.field));
}
function normalizeValueSpecs(values, fields) {
  if (!values || !values.length) {
    const numericGuess = fields.find((f) => !/id$/i.test(f)) || fields[0];
    return [{ field: numericGuess, agg: 'sum', label: `Sum of ${numericGuess}` }];
  }
  return values.map((v) => {
    if (typeof v === 'string') return { field: v, agg: 'sum', label: `Sum of ${v}` };
    const agg = v.agg || v.aggregate || 'sum';
    return {
      field: v.field,
      agg,
      label: v.label || `${capitalize(agg)} of ${v.field}`,
      format: v.format || null,
      showAs: v.showAs || null,
    };
  });
}
function capitalize(s) { return String(s).charAt(0).toUpperCase() + String(s).slice(1); }
function collectFields(records) {
  return records.length ? Object.keys(records[0]) : [];
}
function passesFilters(rec, filters) {
  if (!filters) return true;
  const entries = Array.isArray(filters)
    ? filters.map((f) => [f.field, f])
    : Object.entries(filters).map(([field, value]) => [field, { field, value }]);
  for (const [field, filter] of entries) {
    const value = rec[field];
    if (filter.values) {
      if (!filter.values.some((v) => String(v) === String(value))) return false;
    } else if (filter.criteria !== undefined) {
      if (!matchesCriteria(value, filter.criteria)) return false;
    } else if (filter.value !== undefined) {
      if (String(value) !== String(filter.value)) return false;
    } else if (typeof filter === 'function') {
      if (!filter(value, rec)) return false;
    }
  }
  return true;
}
function groupBy(records, fields, spec) {
  const groups = new Map();
  for (const rec of records) {
    const key = fields.map((f) => bucketValue(rec[f], spec.grouping && spec.grouping[f]));
    const id = JSON.stringify(key);
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(rec);
  }
  if (!fields.length) groups.set('[]', records.slice());
  return groups;
}
function bucketValue(value, grouping) {
  if (!grouping) return value === undefined ? null : value;
  if (grouping.type === 'number' && typeof value === 'number') {
    const step = grouping.step || 10;
    const start = grouping.start || 0;
    const bucket = Math.floor((value - start) / step) * step + start;
    return `${bucket}-${bucket + step - 1}`;
  }
  if (typeof value === 'number' && grouping.type === 'date') {
    return bucketDate(value, grouping.by || 'month');
  }
  return value;
}
function bucketDate(serial, by) {
  const epoch = Date.UTC(1899, 11, 30);
  const date = new Date(epoch + Math.floor(serial) * 86400000);
  const y = date.getUTCFullYear();
  const m = date.getUTCMonth() + 1;
  switch (by) {
    case 'year': return String(y);
    case 'quarter': return `${y} Q${Math.floor((m - 1) / 3) + 1}`;
    case 'month': return `${y}-${String(m).padStart(2, '0')}`;
    case 'day': return `${y}-${String(m).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
    default: return `${y}-${String(m).padStart(2, '0')}`;
  }
}
function keyMatches(rec, fields, key) {
  return fields.every((field, i) => String(rec[field] ?? '') === String(key[i] ?? '')
    || rec[field] === key[i]);
}
function sortKeys(keys, order) {
  keys.sort((a, b) => {
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      const cmp = compareValues(a[i], b[i]);
      if (!isError(cmp) && cmp !== 0) return order === 'desc' ? -cmp : cmp;
    }
    return 0;
  });
}
function buildHeaders(rowFields, colKeys, valueSpecs, spec) {
  const headers = rowFields.slice();
  for (const colKey of colKeys) {
    for (const vs of valueSpecs) {
      const colLabel = colKey.filter((v) => v !== null && v !== '').join(' / ');
      headers.push(colLabel ? `${colLabel} - ${vs.label}` : vs.label);
    }
  }
  if (spec.rowGrandTotals && spec.cols && spec.cols.length) {
    for (const vs of valueSpecs) headers.push(`Grand Total - ${vs.label}`);
  }
  return headers;
}
export function pivotToGrid(pivot) {
  return [pivot.headers, ...pivot.rows];
}
export function crosstab(data, rowField, colField, valueField, agg = 'sum') {
  return pivotTable(data, {
    rows: [rowField],
    cols: [colField],
    values: [{ field: valueField, agg }],
    rowGrandTotals: true,
  });
}
export function groupSummary(records, groupField, valueField, agg = 'sum') {
  const groups = new Map();
  for (const rec of records) {
    const key = rec[groupField];
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(rec[valueField]);
  }
  return [...groups.entries()]
    .map(([key, values]) => ({ key, value: aggregate(values, agg), count: values.length }))
    .sort((a, b) => {
      const cmp = compareValues(a.key, b.key);
      return isError(cmp) ? 0 : cmp;
    });
}
