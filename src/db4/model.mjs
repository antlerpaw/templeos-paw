export class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ValidationError';
  }
}
export class CardinalityError extends Error {
  constructor(message) {
    super(message);
    this.name = 'CardinalityError';
  }
}
export class LatePointError extends Error {
  constructor(message) {
    super(message);
    this.name = 'LatePointError';
  }
}
export class QueryError extends Error {
  constructor(message, position = null) {
    super(message);
    this.name = 'QueryError';
    this.position = position;
  }
}
const METRIC_RE = /^[A-Za-z_:][A-Za-z0-9_:.\/-]*$/;
const TAG_KEY_RE = /^[A-Za-z_][A-Za-z0-9_.-]*$/;
export function validateMetric(metric) {
  if (typeof metric !== 'string' || metric.length === 0) {
    throw new ValidationError('metric must be a non-empty string');
  }
  if (metric.length > 256) {
    throw new ValidationError('metric name too long');
  }
  if (!METRIC_RE.test(metric)) {
    throw new ValidationError(`invalid metric name: ${metric}`);
  }
  return metric;
}
export function normalizeTags(tags, maxTags = 32) {
  if (tags === undefined || tags === null) {
    return {};
  }
  if (typeof tags !== 'object' || Array.isArray(tags)) {
    throw new ValidationError('tags must be an object');
  }
  const entries = Object.entries(tags);
  if (entries.length > maxTags) {
    throw new ValidationError(`too many tags: ${entries.length} > ${maxTags}`);
  }
  const out = {};
  for (const [key, value] of entries) {
    if (!TAG_KEY_RE.test(key)) {
      throw new ValidationError(`invalid tag key: ${key}`);
    }
    if (value === null || value === undefined || value === '') {
      continue;
    }
    const text = String(value);
    if (text.length > 256) {
      throw new ValidationError(`tag value too long for ${key}`);
    }
    out[key] = text;
  }
  return out;
}
export function normalizeFields(point) {
  if (point.fields && typeof point.fields === 'object') {
    const out = {};
    for (const [key, value] of Object.entries(point.fields)) {
      if (!TAG_KEY_RE.test(key)) {
        throw new ValidationError(`invalid field key: ${key}`);
      }
      if (typeof value === 'number') {
        if (!Number.isFinite(value)) {
          throw new ValidationError(`field ${key} must be finite`);
        }
        out[key] = value;
      } else if (typeof value === 'boolean' || typeof value === 'string') {
        out[key] = value;
      } else {
        throw new ValidationError(`unsupported field type for ${key}`);
      }
    }
    if (Object.keys(out).length === 0) {
      throw new ValidationError('point needs at least one field');
    }
    return out;
  }
  if (typeof point.value === 'number') {
    if (!Number.isFinite(point.value)) {
      throw new ValidationError('value must be finite');
    }
    return { value: point.value };
  }
  throw new ValidationError('point needs fields or a numeric value');
}
export function normalizePoint(point, options = {}) {
  if (!point || typeof point !== 'object') {
    throw new ValidationError('point must be an object');
  }
  const metric = validateMetric(point.metric);
  const tags = normalizeTags(point.tags, options.maxTags ?? 32);
  const fields = normalizeFields(point);
  let ts = point.ts ?? point.timestamp ?? point.time;
  if (ts instanceof Date) {
    ts = ts.getTime();
  }
  if (ts === undefined || ts === null) {
    ts = options.now ? options.now() : Date.now();
  }
  if (typeof ts !== 'number' || !Number.isFinite(ts)) {
    throw new ValidationError('timestamp must be a finite number');
  }
  ts = Math.trunc(ts);
  return { metric, tags, fields, ts };
}
export function seriesKey(metric, tags) {
  const parts = [metric];
  const keys = Object.keys(tags).sort();
  for (const key of keys) {
    parts.push(`${key}=${tags[key]}`);
  }
  return parts.join('\x1f');
}
export function parseSeriesKey(key) {
  const parts = key.split('\x1f');
  const metric = parts[0];
  const tags = {};
  for (let i = 1; i < parts.length; i += 1) {
    const eq = parts[i].indexOf('=');
    tags[parts[i].slice(0, eq)] = parts[i].slice(eq + 1);
  }
  return { metric, tags };
}
export function tagSignature(tags) {
  return Object.keys(tags)
    .sort()
    .map((key) => `${key}=${tags[key]}`)
    .join(',');
}
export function tagsMatch(tags, matchers) {
  for (const matcher of matchers) {
    const actual = tags[matcher.tag];
    if (!matchOne(actual, matcher)) {
      return false;
    }
  }
  return true;
}
export function matchOne(actual, matcher) {
  const { op, value } = matcher;
  switch (op) {
    case '=':
    case '==':
      return actual === value;
    case '!=':
      return actual !== value;
    case '=~':
      return actual !== undefined && new RegExp(value).test(actual);
    case '!~':
      return actual === undefined || !new RegExp(value).test(actual);
    case 'in':
      return Array.isArray(value) && value.includes(actual);
    case 'notin':
      return !Array.isArray(value) || !value.includes(actual);
    case 'exists':
      return actual !== undefined;
    case 'notexists':
      return actual === undefined;
    default:
      throw new ValidationError(`unknown matcher op ${op}`);
  }
}
export function numericFields(fields) {
  const out = {};
  for (const [key, value] of Object.entries(fields)) {
    if (typeof value === 'number') {
      out[key] = value;
    }
  }
  return out;
}
export function comparePoints(a, b) {
  if (a.ts !== b.ts) {
    return a.ts - b.ts;
  }
  return 0;
}
export function insertSorted(points, point) {
  let lo = 0;
  let hi = points.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid].ts < point.ts) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  if (lo < points.length && points[lo].ts === point.ts) {
    points[lo] = point;
    return { index: lo, duplicate: true };
  }
  points.splice(lo, 0, point);
  return { index: lo, duplicate: false };
}
export function lowerBound(points, ts) {
  let lo = 0;
  let hi = points.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid].ts < ts) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}
export function upperBound(points, ts) {
  let lo = 0;
  let hi = points.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid].ts <= ts) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}
export function sliceRange(points, from, to) {
  const start = from === null || from === undefined ? 0 : lowerBound(points, from);
  const end = to === null || to === undefined ? points.length : lowerBound(points, to);
  return points.slice(start, Math.max(start, end));
}
export const DURATION_UNITS = {
  ms: 1,
  s: 1000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
  w: 604_800_000,
  y: 31_536_000_000,
};
export function parseDuration(text) {
  if (typeof text === 'number') {
    return text;
  }
  const match = /^(\d+(?:\.\d+)?)(ms|s|m|h|d|w|y)$/.exec(String(text).trim());
  if (!match) {
    throw new ValidationError(`invalid duration: ${text}`);
  }
  return Math.round(Number(match[1]) * DURATION_UNITS[match[2]]);
}
export function formatDuration(ms) {
  if (ms % DURATION_UNITS.d === 0 && ms >= DURATION_UNITS.d) {
    return `${ms / DURATION_UNITS.d}d`;
  }
  if (ms % DURATION_UNITS.h === 0 && ms >= DURATION_UNITS.h) {
    return `${ms / DURATION_UNITS.h}h`;
  }
  if (ms % DURATION_UNITS.m === 0 && ms >= DURATION_UNITS.m) {
    return `${ms / DURATION_UNITS.m}m`;
  }
  if (ms % 1000 === 0 && ms >= 1000) {
    return `${ms / 1000}s`;
  }
  return `${ms}ms`;
}
export function bucketStart(ts, bucketMs, origin = 0) {
  if (!bucketMs || bucketMs <= 0) {
    throw new ValidationError('bucket size must be positive');
  }
  return origin + Math.floor((ts - origin) / bucketMs) * bucketMs;
}
export function estimatePointBytes(point) {
  let bytes = 16 + point.metric.length;
  for (const [key, value] of Object.entries(point.tags)) {
    bytes += key.length + String(value).length + 2;
  }
  for (const [key, value] of Object.entries(point.fields)) {
    bytes += key.length + (typeof value === 'number' ? 8 : String(value).length);
  }
  return bytes;
}
export function clonePoint(point) {
  return {
    metric: point.metric,
    tags: { ...point.tags },
    fields: { ...point.fields },
    ts: point.ts,
  };
}
export function pointToLine(point) {
  const tags = Object.keys(point.tags)
    .sort()
    .map((key) => `${key}=${point.tags[key]}`)
    .join(',');
  const fields = Object.entries(point.fields)
    .map(([key, value]) => `${key}=${value}`)
    .join(',');
  const head = tags ? `${point.metric},${tags}` : point.metric;
  return `${head} ${fields} ${point.ts}`;
}
export function parseLine(line) {
  const trimmed = String(line).trim();
  if (!trimmed || trimmed.startsWith('#')) {
    return null;
  }
  const parts = trimmed.split(/\s+/);
  if (parts.length < 2) {
    throw new ValidationError(`invalid line: ${line}`);
  }
  const head = parts[0].split(',');
  const metric = head[0];
  const tags = {};
  for (let i = 1; i < head.length; i += 1) {
    const eq = head[i].indexOf('=');
    if (eq <= 0) {
      throw new ValidationError(`invalid tag in line: ${head[i]}`);
    }
    tags[head[i].slice(0, eq)] = head[i].slice(eq + 1);
  }
  const fields = {};
  for (const pair of parts[1].split(',')) {
    const eq = pair.indexOf('=');
    const key = pair.slice(0, eq);
    const raw = pair.slice(eq + 1);
    if (raw === 'true' || raw === 'false') {
      fields[key] = raw === 'true';
    } else if (!Number.isNaN(Number(raw))) {
      fields[key] = Number(raw);
    } else {
      fields[key] = raw.replace(/^"|"$/g, '');
    }
  }
  const ts = parts[2] ? Number(parts[2]) : Date.now();
  return normalizePoint({ metric, tags, fields, ts });
}
