import { aggregate, interpolateAt } from './aggregates.mjs';
import { bucketStart } from './model.mjs';
import { normalizeFill } from './query-parser.mjs';
export function selectKey(item) {
  return item.agg ? `${item.agg}_${item.field}` : item.field;
}
export function executeQuery(db, ast) {
  const seriesKeys = db.index.query(ast.metric, ast.where);
  const bucketMs = ast.groupBy.bucketMs;
  const hasAgg = ast.select.some((item) => item.agg !== null);
  if (!bucketMs && !hasAgg) {
    return executeRaw(db, ast, seriesKeys);
  }
  return executeBucketed(db, ast, seriesKeys);
}
function groupFor(db, seriesKeyValue, groupTags) {
  const tags = db.index.tagsOf(seriesKeyValue) ?? {};
  const group = {};
  for (const tag of groupTags) {
    group[tag] = tags[tag] ?? null;
  }
  return group;
}
function groupId(group) {
  return Object.keys(group)
    .sort()
    .map((key) => `${key}=${group[key]}`)
    .join('\x1f');
}
function executeRaw(db, ast, seriesKeys) {
  const rows = [];
  for (const key of seriesKeys) {
    const group = groupFor(db, key, ast.groupBy.tags);
    const tags = db.index.tagsOf(key);
    const byTs = new Map();
    for (const item of ast.select) {
      const points = db.store.points(key, item.field, ast.from, ast.to);
      for (const point of points) {
        let row = byTs.get(point.ts);
        if (!row) {
          row = { time: point.ts, group, tags: { ...tags }, values: {} };
          byTs.set(point.ts, row);
        }
        row.values[item.field] = point.value;
      }
    }
    rows.push(...byTs.values());
  }
  rows.sort((a, b) => a.time - b.time);
  return applyOrderLimit(rows, ast);
}
function executeBucketed(db, ast, seriesKeys) {
  const bucketMs = ast.groupBy.bucketMs ?? inferBucket(ast);
  const groups = new Map();
  let minBucket = Infinity;
  let maxBucket = -Infinity;
  for (const key of seriesKeys) {
    const group = groupFor(db, key, ast.groupBy.tags);
    const id = groupId(group);
    let entry = groups.get(id);
    if (!entry) {
      entry = { group, buckets: new Map() };
      groups.set(id, entry);
    }
    for (const item of ast.select) {
      const field = item.field === '*' ? 'value' : item.field;
      const points = db.store.points(key, field, ast.from, ast.to);
      for (const point of points) {
        const bucket = bucketStart(point.ts, bucketMs);
        minBucket = Math.min(minBucket, bucket);
        maxBucket = Math.max(maxBucket, bucket);
        let bucketData = entry.buckets.get(bucket);
        if (!bucketData) {
          bucketData = new Map();
          entry.buckets.set(bucket, bucketData);
        }
        const name = selectKey(item);
        let values = bucketData.get(name);
        if (!values) {
          values = [];
          bucketData.set(name, values);
        }
        values.push(point.value);
      }
    }
  }
  if (groups.size === 0) {
    groups.set('', { group: {}, buckets: new Map() });
  }
  const from =
    ast.from !== null && ast.from !== undefined
      ? bucketStart(ast.from, bucketMs)
      : minBucket === Infinity
        ? null
        : minBucket;
  const to =
    ast.to !== null && ast.to !== undefined
      ? ast.to
      : maxBucket === -Infinity
        ? null
        : maxBucket + bucketMs;
  const rows = [];
  for (const entry of groups.values()) {
    rows.push(...materializeGroup(ast, entry, bucketMs, from, to));
  }
  rows.sort((a, b) => {
    if (a.time !== b.time) {
      return a.time - b.time;
    }
    return groupId(a.group).localeCompare(groupId(b.group));
  });
  return applyOrderLimit(rows, ast);
}
function inferBucket(ast) {
  if (ast.from !== null && ast.to !== null) {
    return Math.max(1, ast.to - ast.from);
  }
  return Number.MAX_SAFE_INTEGER;
}
function materializeGroup(ast, entry, bucketMs, from, to) {
  const fill = normalizeFill(ast.fill ?? 'none');
  const presentRows = [];
  const sortedBuckets = [...entry.buckets.keys()].sort((a, b) => a - b);
  for (const bucket of sortedBuckets) {
    const values = {};
    const bucketData = entry.buckets.get(bucket);
    for (const item of ast.select) {
      const name = selectKey(item);
      const raw = bucketData.get(name) ?? [];
      values[name] = item.agg ? aggregate(item.agg, raw, item.arg) : raw[raw.length - 1] ?? null;
    }
    presentRows.push({ time: bucket, group: entry.group, values });
  }
  if (from === null || to === null || fill === 'none') {
    if (fill === 'none') {
      return presentRows;
    }
    return presentRows;
  }
  const byTime = new Map(presentRows.map((row) => [row.time, row]));
  const names = ast.select.map((item) => selectKey(item));
  const previous = {};
  const rows = [];
  for (let time = from; time < to; time += bucketMs) {
    const present = byTime.get(time);
    if (present) {
      for (const name of names) {
        if (present.values[name] !== null && present.values[name] !== undefined) {
          previous[name] = present.values[name];
        }
      }
      rows.push(present);
      continue;
    }
    const values = {};
    for (const name of names) {
      values[name] = filledValue(fill, name, time, previous, presentRows);
    }
    rows.push({ time, group: entry.group, values });
  }
  return rows;
}
function filledValue(fill, name, time, previous, presentRows) {
  if (fill === 'previous') {
    return previous[name] ?? null;
  }
  if (fill === 'zero') {
    return 0;
  }
  if (fill === 'null') {
    return null;
  }
  if (fill === 'linear') {
    const flat = presentRows.map((row) => ({
      time: row.time,
      value: row.values[name],
    }));
    const known = flat.filter((row) => row.value !== null && row.value !== undefined);
    return interpolateAt(known, time, 'value');
  }
  return null;
}
function applyOrderLimit(rows, ast) {
  let out = rows;
  if (ast.order === 'desc') {
    out = [...rows].reverse();
  }
  if (ast.limit !== null && ast.limit !== undefined) {
    out = out.slice(0, ast.limit);
  }
  return out;
}
export function rowsToSeries(rows, valueKey) {
  return rows
    .filter((row) => row.values[valueKey] !== null && row.values[valueKey] !== undefined)
    .map((row) => ({ ts: row.time, value: row.values[valueKey] }));
}
