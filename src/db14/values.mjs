import { ValidationError } from "./errors.mjs";
export function typeOf(value) {
  if (value === null) {
    return "null";
  }
  if (value === undefined) {
    return "undefined";
  }
  if (Array.isArray(value)) {
    return "array";
  }
  if (value instanceof Date) {
    return "date";
  }
  if (value instanceof Set) {
    return "set";
  }
  if (value instanceof Map) {
    return "map";
  }
  return typeof value;
}
export function isScalar(value) {
  const t = typeOf(value);
  return t === "null" || t === "boolean" || t === "number" || t === "string";
}
export function isPropertyValue(value, depth = 0) {
  if (depth > 8) {
    return false;
  }
  const t = typeOf(value);
  if (t === "null" || t === "boolean" || t === "string") {
    return true;
  }
  if (t === "number") {
    return Number.isFinite(value);
  }
  if (t === "array") {
    return value.every((item) => isPropertyValue(item, depth + 1));
  }
  if (t === "object") {
    return Object.values(value).every((item) => isPropertyValue(item, depth + 1));
  }
  return false;
}
export function validatePropertyValue(key, value) {
  if (!isPropertyValue(value)) {
    throw new ValidationError(`invalid property value for ${key}`, {
      key,
      type: typeOf(value),
    });
  }
  return value;
}
export function validateProperties(props) {
  if (props === null || typeof props !== "object" || Array.isArray(props)) {
    throw new ValidationError("properties must be a plain object");
  }
  for (const [key, value] of Object.entries(props)) {
    if (typeof key !== "string" || key.length === 0) {
      throw new ValidationError("property key must be a non-empty string");
    }
    if (key.startsWith("__")) {
      throw new ValidationError(`property key ${key} is reserved`, { key });
    }
    validatePropertyValue(key, value);
  }
  return props;
}
export function cloneValue(value) {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => cloneValue(item));
  }
  if (value instanceof Date) {
    return new Date(value.getTime());
  }
  if (value instanceof Set) {
    return new Set([...value].map((item) => cloneValue(item)));
  }
  if (value instanceof Map) {
    return new Map([...value].map(([k, v]) => [k, cloneValue(v)]));
  }
  const out = {};
  for (const [key, item] of Object.entries(value)) {
    out[key] = cloneValue(item);
  }
  return out;
}
export function cloneProperties(props) {
  const out = {};
  for (const [key, value] of Object.entries(props ?? {})) {
    out[key] = cloneValue(value);
  }
  return out;
}
export function deepEqual(a, b) {
  if (Object.is(a, b)) {
    return true;
  }
  const ta = typeOf(a);
  const tb = typeOf(b);
  if (ta !== tb) {
    return false;
  }
  if (ta === "array") {
    if (a.length !== b.length) {
      return false;
    }
    return a.every((item, i) => deepEqual(item, b[i]));
  }
  if (ta === "object") {
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    if (keysA.length !== keysB.length) {
      return false;
    }
    return keysA.every((key) => Object.hasOwn(b, key) && deepEqual(a[key], b[key]));
  }
  if (ta === "date") {
    return a.getTime() === b.getTime();
  }
  return false;
}
const TYPE_RANK = {
  null: 0,
  undefined: 0,
  boolean: 1,
  number: 2,
  string: 3,
  array: 4,
  object: 5,
  date: 6,
  set: 7,
  map: 8,
  function: 9,
  symbol: 9,
  bigint: 2,
};
export function compareValues(a, b) {
  if (deepEqual(a, b)) {
    return 0;
  }
  const ta = typeOf(a);
  const tb = typeOf(b);
  if (ta !== tb) {
    return (TYPE_RANK[ta] ?? 9) - (TYPE_RANK[tb] ?? 9);
  }
  if (ta === "number" || ta === "bigint") {
    return a < b ? -1 : 1;
  }
  if (ta === "string") {
    return a < b ? -1 : 1;
  }
  if (ta === "boolean") {
    return a === false ? -1 : 1;
  }
  if (ta === "array") {
    const shared = Math.min(a.length, b.length);
    for (let i = 0; i < shared; i += 1) {
      const cmp = compareValues(a[i], b[i]);
      if (cmp !== 0) {
        return cmp;
      }
    }
    return a.length - b.length;
  }
  const sa = canonicalStringify(a);
  const sb = canonicalStringify(b);
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}
export function canonicalStringify(value) {
  const t = typeOf(value);
  if (t === "null" || t === "undefined") {
    return "null";
  }
  if (t === "number") {
    if (!Number.isFinite(value)) {
      return "null";
    }
    return String(value);
  }
  if (t === "boolean" || t === "string") {
    return JSON.stringify(value);
  }
  if (t === "array") {
    return "[" + value.map((item) => canonicalStringify(item)).join(",") + "]";
  }
  if (t === "date") {
    return JSON.stringify(value.toISOString());
  }
  if (t === "object") {
    const keys = Object.keys(value).sort();
    const parts = keys.map(
      (key) => JSON.stringify(key) + ":" + canonicalStringify(value[key]),
    );
    return "{" + parts.join(",") + "}";
  }
  return JSON.stringify(String(value));
}
export function hashValue(value) {
  const text = typeOf(value) + ":" + canonicalStringify(value);
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}
export function hashKey(parts) {
  return parts.map((part) => hashValue(part)).join("|");
}
export function valueToString(value) {
  const t = typeOf(value);
  if (t === "null" || t === "undefined") {
    return "null";
  }
  if (t === "string") {
    return value;
  }
  if (t === "array") {
    return "[" + value.map((item) => valueToString(item)).join(", ") + "]";
  }
  if (t === "object") {
    return canonicalStringify(value);
  }
  return String(value);
}
export function truthy(value) {
  if (value === null || value === undefined || value === false) {
    return false;
  }
  if (typeof value === "number" && (value === 0 || Number.isNaN(value))) {
    return false;
  }
  if (typeof value === "string" && value.length === 0) {
    return false;
  }
  return true;
}
export function toNumber(value, fallback = null) {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : fallback;
  }
  if (typeof value === "boolean") {
    return value ? 1 : 0;
  }
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  }
  return fallback;
}
export function toInteger(value, fallback = null) {
  const num = toNumber(value, null);
  if (num === null) {
    return fallback;
  }
  return Math.trunc(num);
}
export function toBoolean(value) {
  if (typeof value === "boolean") {
    return value;
  }
  if (typeof value === "string") {
    const lower = value.toLowerCase();
    if (lower === "true" || lower === "yes" || lower === "1") {
      return true;
    }
    if (lower === "false" || lower === "no" || lower === "0") {
      return false;
    }
    return null;
  }
  if (typeof value === "number") {
    return value !== 0;
  }
  return null;
}
export function addValues(a, b) {
  if (a === null || b === null || a === undefined || b === undefined) {
    return null;
  }
  if (typeof a === "string" || typeof b === "string") {
    return valueToString(a) + valueToString(b);
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    return [...a, ...b];
  }
  if (Array.isArray(a)) {
    return [...a, b];
  }
  if (typeof a === "number" && typeof b === "number") {
    return a + b;
  }
  throw new ValidationError(`cannot add ${typeOf(a)} and ${typeOf(b)}`);
}
export function subtractValues(a, b) {
  if (a === null || b === null) {
    return null;
  }
  if (typeof a === "number" && typeof b === "number") {
    return a - b;
  }
  throw new ValidationError(`cannot subtract ${typeOf(b)} from ${typeOf(a)}`);
}
export function multiplyValues(a, b) {
  if (a === null || b === null) {
    return null;
  }
  if (typeof a === "number" && typeof b === "number") {
    return a * b;
  }
  if (typeof a === "string" && Number.isInteger(b) && b >= 0) {
    return a.repeat(b);
  }
  throw new ValidationError(`cannot multiply ${typeOf(a)} and ${typeOf(b)}`);
}
export function divideValues(a, b) {
  if (a === null || b === null) {
    return null;
  }
  if (typeof a !== "number" || typeof b !== "number") {
    throw new ValidationError("division requires numbers");
  }
  if (b === 0) {
    throw new ValidationError("division by zero");
  }
  return a / b;
}
export function moduloValues(a, b) {
  if (a === null || b === null) {
    return null;
  }
  if (typeof a !== "number" || typeof b !== "number") {
    throw new ValidationError("modulo requires numbers");
  }
  if (b === 0) {
    throw new ValidationError("modulo by zero");
  }
  return a % b;
}
export function negateValue(a) {
  if (a === null || a === undefined) {
    return null;
  }
  if (typeof a !== "number") {
    throw new ValidationError("negation requires a number");
  }
  return -a;
}
export function containsValue(container, item) {
  if (typeof container === "string" && typeof item === "string") {
    return container.includes(item);
  }
  if (Array.isArray(container)) {
    return container.some((entry) => deepEqual(entry, item));
  }
  return false;
}
export function startsWithValue(value, prefix) {
  return typeof value === "string" && typeof prefix === "string" && value.startsWith(prefix);
}
export function endsWithValue(value, suffix) {
  return typeof value === "string" && typeof suffix === "string" && value.endsWith(suffix);
}
export function matchesRegex(value, pattern) {
  if (typeof value !== "string" || typeof pattern !== "string") {
    return false;
  }
  return new RegExp(pattern).test(value);
}
export function sizeOf(value) {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === "string" || Array.isArray(value)) {
    return value.length;
  }
  if (typeof value === "object") {
    return Object.keys(value).length;
  }
  return null;
}
export function keysOf(value) {
  if (value === null || typeof value !== "object") {
    return [];
  }
  return Object.keys(value);
}
export function mergeProperties(base, patch) {
  const out = cloneProperties(base);
  for (const [key, value] of Object.entries(patch ?? {})) {
    if (value === null) {
      delete out[key];
    } else {
      out[key] = cloneValue(value);
    }
  }
  return out;
}
export function pickProperties(props, keys) {
  const out = {};
  for (const key of keys) {
    if (Object.hasOwn(props, key)) {
      out[key] = cloneValue(props[key]);
    }
  }
  return out;
}
export function omitProperties(props, keys) {
  const skip = new Set(keys);
  const out = {};
  for (const [key, value] of Object.entries(props)) {
    if (!skip.has(key)) {
      out[key] = cloneValue(value);
    }
  }
  return out;
}
export function propertyKeysUnion(records) {
  const keys = new Set();
  for (const record of records) {
    for (const key of Object.keys(record.props ?? record)) {
      keys.add(key);
    }
  }
  return [...keys].sort();
}
export function serializeValue(value) {
  return JSON.parse(canonicalStringify(value));
}
export function estimateValueBytes(value) {
  return canonicalStringify(value).length * 2;
}
export function normalizeLabel(label) {
  if (typeof label !== "string" || label.trim().length === 0) {
    throw new ValidationError("label must be a non-empty string", { label });
  }
  const trimmed = label.trim();
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(trimmed)) {
    throw new ValidationError(`invalid label: ${label}`, { label });
  }
  return trimmed;
}
export function normalizeLabels(labels) {
  if (labels === null || labels === undefined) {
    return [];
  }
  const list = Array.isArray(labels) ? labels : [labels];
  const seen = new Set();
  const out = [];
  for (const label of list) {
    const normalized = normalizeLabel(label);
    if (!seen.has(normalized)) {
      seen.add(normalized);
      out.push(normalized);
    }
  }
  return out;
}
export function normalizeRelType(type) {
  if (typeof type !== "string" || type.trim().length === 0) {
    throw new ValidationError("relationship type must be a non-empty string", { type });
  }
  const trimmed = type.trim();
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(trimmed)) {
    throw new ValidationError(`invalid relationship type: ${type}`, { type });
  }
  return trimmed;
}
export function isValidIdentifier(name) {
  return typeof name === "string" && /^[A-Za-z_][A-Za-z0-9_]*$/.test(name);
}
export function sortValues(values) {
  return [...values].sort(compareValues);
}
export function uniqueValues(values) {
  const seen = new Map();
  for (const value of values) {
    const key = hashValue(value);
    if (!seen.has(key)) {
      seen.set(key, value);
    }
  }
  return [...seen.values()];
}
export function groupByValue(items, keyFn) {
  const groups = new Map();
  for (const item of items) {
    const key = keyFn(item);
    const bucket = groups.get(key);
    if (bucket) {
      bucket.push(item);
    } else {
      groups.set(key, [item]);
    }
  }
  return groups;
}
