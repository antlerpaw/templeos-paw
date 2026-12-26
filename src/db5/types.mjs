export const TYPES = Object.freeze(['int', 'float', 'string', 'bool']);
export function isType(t) {
  return TYPES.includes(t);
}
export function normalizeType(t) {
  const s = String(t).toLowerCase();
  if (['int', 'integer', 'bigint', 'smallint', 'long'].includes(s)) return 'int';
  if (['float', 'double', 'real', 'decimal', 'number'].includes(s)) return 'float';
  if (['string', 'text', 'varchar', 'char'].includes(s)) return 'string';
  if (['bool', 'boolean'].includes(s)) return 'bool';
  throw new TypeError(`unknown column type: ${t}`);
}
export function validateSchema(schema) {
  if (!Array.isArray(schema) || schema.length === 0) throw new TypeError('schema must be a non-empty array');
  const seen = new Set();
  const out = [];
  for (const col of schema) {
    if (!col || typeof col.name !== 'string' || col.name.length === 0) throw new TypeError('column needs a name');
    if (seen.has(col.name)) throw new TypeError(`duplicate column: ${col.name}`);
    seen.add(col.name);
    out.push({ name: col.name, type: normalizeType(col.type), nullable: col.nullable !== false });
  }
  return out;
}
export function coerceValue(value, type, nullable = true) {
  if (value === null || value === undefined) {
    if (!nullable) throw new TypeError('null not allowed');
    return null;
  }
  if (type === 'int') {
    if (typeof value === 'boolean') throw new TypeError(`expected int, got boolean`);
    const n = Number(value);
    if (!Number.isFinite(n)) throw new TypeError(`expected int, got ${value}`);
    return Math.trunc(n);
  }
  if (type === 'float') {
    if (typeof value === 'boolean') throw new TypeError('expected float, got boolean');
    const n = Number(value);
    if (Number.isNaN(n)) throw new TypeError(`expected float, got ${value}`);
    return n;
  }
  if (type === 'string') return String(value);
  if (type === 'bool') {
    if (typeof value === 'boolean') return value;
    if (value === 0 || value === 'false' || value === 'FALSE') return false;
    if (value === 1 || value === 'true' || value === 'TRUE') return true;
    throw new TypeError(`expected bool, got ${value}`);
  }
  throw new TypeError(`unknown type ${type}`);
}
export function inferType(values) {
  let seen = null;
  for (const v of values) {
    if (v === null || v === undefined) continue;
    let t = 'string';
    if (typeof v === 'boolean') t = 'bool';
    else if (typeof v === 'number' && Number.isInteger(v)) t = 'int';
    else if (typeof v === 'number') t = 'float';
    if (seen === null) seen = t;
    else if (seen === 'int' && t === 'float') seen = 'float';
    else if (seen === 'float' && t === 'int') seen = 'float';
    else if (seen !== t) return 'string';
  }
  return seen ?? 'string';
}
export function compareValues(a, b) {
  if (a === null && b === null) return 0;
  if (a === null) return -1;
  if (b === null) return 1;
  if (typeof a === 'number' && typeof b === 'number') return a < b ? -1 : a > b ? 1 : 0;
  if (typeof a === 'boolean' && typeof b === 'boolean') return a === b ? 0 : a ? 1 : -1;
  const sa = String(a);
  const sb = String(b);
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}
export function valuesEqual(a, b) {
  if (a === null || b === null) return a === b;
  return a === b;
}
export function hashValue(v) {
  if (v === null) return 0x9e3779b9;
  if (typeof v === 'number') {
    if (Number.isInteger(v)) {
      let h = v | 0;
      h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
      h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
      return (h ^ (h >>> 16)) >>> 0;
    }
    return hashValue(String(v));
  }
  if (typeof v === 'boolean') return v ? 1231 : 1237;
  const s = String(v);
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
export function hashKey(values) {
  let h = 2166136261;
  for (const v of values) {
    h ^= hashValue(v);
    h = Math.imul(h, 16777619);
    h ^= h >>> 13;
  }
  return h >>> 0;
}
export function keyString(values) {
  return values.map((v) => (v === null ? '\0null' : `${typeof v}:${v}`)).join('\x1f');
}
export function defaultValue(type) {
  if (type === 'int' || type === 'float') return 0;
  if (type === 'bool') return false;
  return '';
}
export function typeSize(type) {
  if (type === 'int' || type === 'float') return 8;
  if (type === 'bool') return 1;
  return 16;
}
export function estimateValueBytes(v) {
  if (v === null) return 1;
  if (typeof v === 'number') return 8;
  if (typeof v === 'boolean') return 1;
  return String(v).length * 2 + 8;
}
export function rowToValues(row, schema) {
  if (Array.isArray(row)) {
    if (row.length !== schema.length) throw new TypeError(`row width ${row.length} != schema ${schema.length}`);
    return schema.map((c, i) => coerceValue(row[i], c.type, c.nullable));
  }
  if (row && typeof row === 'object') {
    return schema.map((c) => coerceValue(row[c.name], c.type, c.nullable));
  }
  throw new TypeError('row must be array or object');
}
export function valuesToRow(values, schema) {
  const row = {};
  for (let i = 0; i < schema.length; i++) row[schema[i].name] = values[i];
  return row;
}
export function schemaIndex(schema) {
  const m = new Map();
  schema.forEach((c, i) => m.set(c.name, i));
  return m;
}
export function promoteType(a, b) {
  if (a === b) return a;
  if ((a === 'int' && b === 'float') || (a === 'float' && b === 'int')) return 'float';
  return 'string';
}
export function isNumericType(t) {
  return t === 'int' || t === 'float';
}
export function formatValue(v) {
  if (v === null) return 'NULL';
  if (typeof v === 'string') return `'${v.replace(/'/g, "''")}'`;
  return String(v);
}
export class Db5Error extends Error {
  constructor(message, code = 'DB5_ERROR') {
    super(message);
    this.name = 'Db5Error';
    this.code = code;
  }
}
export function assert(condition, message) {
  if (!condition) throw new Db5Error(message, 'ASSERT');
}
