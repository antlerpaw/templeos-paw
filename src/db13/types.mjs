export const TYPES = new Set(["INT", "FLOAT", "TEXT", "BOOL", "BLOB", "ANY"]);
export class DbError extends Error {
  constructor(message, code = "DB_ERROR") { super(message); this.name = "DbError"; this.code = code; }
}
export class ConstraintError extends DbError {
  constructor(message) { super(message, "CONSTRAINT"); this.name = "ConstraintError"; }
}
export class TypeErrorDb extends DbError {
  constructor(message) { super(message, "TYPE_ERROR"); this.name = "TypeErrorDb"; }
}
export class DeadlockError extends DbError {
  constructor(message, cycle = []) { super(message, "DEADLOCK"); this.name = "DeadlockError"; this.cycle = cycle; }
}
export class SerializationError extends DbError {
  constructor(message) { super(message, "SERIALIZATION"); this.name = "SerializationError"; }
}
export class LockConflictError extends DbError {
  constructor(message, holder = null) { super(message, "LOCK_CONFLICT"); this.name = "LockConflictError"; this.holder = holder; }
}
export class ParseError extends DbError {
  constructor(message, pos = -1) { super(message, "PARSE_ERROR"); this.name = "ParseError"; this.pos = pos; }
}
export function normalizeType(t) {
  const u = String(t || "ANY").toUpperCase();
  if (u === "INTEGER" || u === "BIGINT" || u === "SMALLINT") return "INT";
  if (u === "REAL" || u === "DOUBLE" || u === "NUMERIC" || u === "DECIMAL") return "FLOAT";
  if (u === "VARCHAR" || u === "CHAR" || u === "STRING") return "TEXT";
  if (u === "BOOLEAN") return "BOOL";
  if (!TYPES.has(u)) throw new DbError(`unknown type ${t}`, "UNKNOWN_TYPE");
  return u;
}
export function typeOfValue(v) {
  if (v === null || v === undefined) return "NULL";
  if (typeof v === "boolean") return "BOOL";
  if (typeof v === "number") return Number.isInteger(v) ? "INT" : "FLOAT";
  if (typeof v === "string") return "TEXT";
  if (v instanceof Uint8Array) return "BLOB";
  return "ANY";
}
export function coerceValue(v, type, columnName = "?") {
  if (v === undefined) return null;
  if (v === null) return null;
  const t = normalizeType(type);
  if (t === "ANY") return v;
  if (t === "INT") {
    if (typeof v === "boolean") throw new TypeErrorDb(`column ${columnName}: BOOL is not INT`);
    const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
    if (typeof n !== "number" || !Number.isFinite(n)) throw new TypeErrorDb(`column ${columnName}: expected INT, got ${typeOfValue(v)}`);
    if (!Number.isInteger(n)) throw new TypeErrorDb(`column ${columnName}: expected INT, got ${n}`);
    if (!Number.isSafeInteger(n)) throw new TypeErrorDb(`column ${columnName}: INT out of safe range`);
    return n;
  }
  if (t === "FLOAT") {
    if (typeof v === "boolean") throw new TypeErrorDb(`column ${columnName}: BOOL is not FLOAT`);
    const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
    if (typeof n !== "number" || Number.isNaN(n)) throw new TypeErrorDb(`column ${columnName}: expected FLOAT`);
    return n;
  }
  if (t === "TEXT") {
    if (typeof v !== "string") throw new TypeErrorDb(`column ${columnName}: expected TEXT, got ${typeOfValue(v)}`);
    return v;
  }
  if (t === "BOOL") {
    if (typeof v === "boolean") return v;
    if (v === 0 || v === 1) return v === 1;
    if (v === "true" || v === "false") return v === "true";
    throw new TypeErrorDb(`column ${columnName}: expected BOOL`);
  }
  if (t === "BLOB") {
    if (v instanceof Uint8Array) return v;
    if (Array.isArray(v)) return Uint8Array.from(v);
    throw new TypeErrorDb(`column ${columnName}: expected BLOB`);
  }
  return v;
}
export function compareValues(a, b) {
  if (a === null || a === undefined) return b === null || b === undefined ? 0 : -1;
  if (b === null || b === undefined) return 1;
  if (typeof a === "number" && typeof b === "number") return a < b ? -1 : a > b ? 1 : 0;
  if (typeof a === "boolean" && typeof b === "boolean") return a === b ? 0 : a ? 1 : -1;
  if (a instanceof Uint8Array && b instanceof Uint8Array) {
    const n = Math.min(a.length, b.length);
    for (let i = 0; i < n; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
    return a.length - b.length;
  }
  const sa = String(a);
  const sb = String(b);
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}
export function valuesEqual(a, b) {
  if (a === null || a === undefined || b === null || b === undefined) return (a ?? null) === (b ?? null);
  if (a instanceof Uint8Array && b instanceof Uint8Array) return compareValues(a, b) === 0;
  return a === b;
}
export function encodeKey(v) {
  if (v === null || v === undefined) return "N:";
  if (typeof v === "number") return "D:" + (Object.is(v, -0) ? "0" : String(v));
  if (typeof v === "boolean") return "B:" + (v ? "1" : "0");
  if (typeof v === "string") return "S:" + v;
  if (v instanceof Uint8Array) return "X:" + [...v].map((b) => b.toString(16).padStart(2, "0")).join("");
  return "J:" + JSON.stringify(v);
}
export function encodeComposite(values) { return values.map((v) => encodeKey(v).length + "#" + encodeKey(v)).join("|"); }
export function decodeKey(k) {
  const tag = k.slice(0, 2);
  const rest = k.slice(2);
  if (tag === "N:") return null;
  if (tag === "D:") return Number(rest);
  if (tag === "B:") return rest === "1";
  if (tag === "S:") return rest;
  if (tag === "X:") { const out = new Uint8Array(rest.length / 2); for (let i = 0; i < out.length; i++) out[i] = parseInt(rest.slice(i * 2, i * 2 + 2), 16); return out; }
  return JSON.parse(rest);
}
export function hashValue(v) {
  const s = encodeKey(v);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  return h >>> 0;
}
export function cloneRow(row) {
  if (row === null || row === undefined) return row;
  const out = {};
  for (const k of Object.keys(row)) out[k] = row[k] instanceof Uint8Array ? Uint8Array.from(row[k]) : row[k];
  return out;
}
export function rowSize(row) {
  let n = 16;
  for (const v of Object.values(row)) {
    if (v === null || v === undefined) n += 1;
    else if (typeof v === "string") n += v.length + 4;
    else if (v instanceof Uint8Array) n += v.length + 4;
    else n += 8;
  }
  return n;
}
export function likeMatch(value, pattern, escape = "\\") {
  if (value === null || pattern === null) return null;
  let re = "^";
  const p = String(pattern);
  for (let i = 0; i < p.length; i++) {
    const ch = p[i];
    if (ch === escape && i + 1 < p.length) { re += escapeRe(p[++i]); continue; }
    if (ch === "%") { re += ".*"; continue; }
    if (ch === "_") { re += "."; continue; }
    re += escapeRe(ch);
  }
  re += "$";
  return new RegExp(re, "s").test(String(value));
}
function escapeRe(ch) { return /[.*+?^${}()|[\]\\]/.test(ch) ? "\\" + ch : ch; }
export function truthy(v) { return v === true || (typeof v === "number" && v !== 0); }
export function sqlAnd(a, b) {
  if (a === false || b === false) return false;
  if (a === null || b === null) return null;
  return truthy(a) && truthy(b);
}
export function sqlOr(a, b) {
  if (truthy(a) || truthy(b)) return true;
  if (a === null || b === null) return null;
  return false;
}
export function sqlNot(a) { return a === null ? null : !truthy(a); }
export function arithmetic(op, a, b) {
  if (a === null || b === null || a === undefined || b === undefined) return null;
  if (typeof a !== "number" || typeof b !== "number") throw new TypeErrorDb(`arithmetic ${op} on non-number`);
  switch (op) {
    case "+": return a + b;
    case "-": return a - b;
    case "*": return a * b;
    case "/": return b === 0 ? null : a / b;
    case "%": return b === 0 ? null : a % b;
    default: throw new DbError(`unknown operator ${op}`);
  }
}
export function compareOp(op, a, b) {
  if (a === null || a === undefined || b === null || b === undefined) return null;
  const c = compareValues(a, b);
  switch (op) {
    case "=": case "==": return c === 0;
    case "!=": case "<>": return c !== 0;
    case "<": return c < 0;
    case "<=": return c <= 0;
    case ">": return c > 0;
    case ">=": return c >= 0;
    default: throw new DbError(`unknown comparison ${op}`);
  }
}
