let nextObjectId = 1;
export function allocId() {
  return nextObjectId++;
}
export class PawSlice {
  constructor(elems = [], elemType = null) {
    this.tag = "slice";
    this.id = allocId();
    this.elems = elems;
    this.elemType = elemType;
  }
  get length() {
    return this.elems.length;
  }
  push(v) {
    this.elems.push(v);
  }
  slice(low = 0, high = this.elems.length) {
    const out = new PawSlice(this.elems.slice(low, high), this.elemType);
    out.backing = this;
    out.offset = low;
    return out;
  }
}
export class PawMap {
  constructor(keyType = null, valueType = null) {
    this.tag = "map";
    this.id = allocId();
    this.entries = new Map();
    this.keyType = keyType;
    this.valueType = valueType;
  }
  get size() {
    return this.entries.size;
  }
  keyOf(k) {
    if (k === null) return "nil:";
    return `${typeof k}:${String(k)}`;
  }
  get(k) {
    const entry = this.entries.get(this.keyOf(k));
    return entry ? entry.value : undefined;
  }
  has(k) {
    return this.entries.has(this.keyOf(k));
  }
  set(k, v) {
    this.entries.set(this.keyOf(k), { key: k, value: v });
  }
  delete(k) {
    return this.entries.delete(this.keyOf(k));
  }
  keys() {
    return [...this.entries.values()].map((e) => e.key);
  }
  sortedKeys() {
    const keys = this.keys();
    keys.sort((a, b) => {
      if (typeof a === "number" && typeof b === "number") return a - b;
      return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0;
    });
    return keys;
  }
}
export class PawStruct {
  constructor(typeName, fields = {}) {
    this.tag = "struct";
    this.id = allocId();
    this.typeName = typeName;
    this.fields = { ...fields };
  }
  get(name) {
    return this.fields[name];
  }
  set(name, value) {
    this.fields[name] = value;
  }
  has(name) {
    return Object.hasOwn(this.fields, name);
  }
  fieldNames() {
    return Object.keys(this.fields);
  }
  clone() {
    return new PawStruct(this.typeName, { ...this.fields });
  }
}
export class PawError {
  constructor(message) {
    this.tag = "error";
    this.id = allocId();
    this.message = String(message);
  }
  toString() {
    return this.message;
  }
}
export class PawFunc {
  constructor({ name = "", params = [], results = [], body = null, closure = null, receiver = null, decl = null }) {
    this.tag = "func";
    this.id = allocId();
    this.name = name;
    this.params = params;
    this.results = results;
    this.body = body;
    this.closure = closure;
    this.receiver = receiver;
    this.decl = decl;
  }
  bind(receiver) {
    return new PawFunc({
      name: this.name, params: this.params, results: this.results,
      body: this.body, closure: this.closure, receiver, decl: this.decl,
    });
  }
}
export class PawBuiltin {
  constructor(name, fn, arity = null) {
    this.tag = "builtin";
    this.id = allocId();
    this.name = name;
    this.fn = fn;
    this.arity = arity;
  }
}
export class PawPackage {
  constructor(name, members = {}) {
    this.tag = "package";
    this.id = allocId();
    this.name = name;
    this.members = members;
  }
  get(name) {
    return this.members[name];
  }
  has(name) {
    return Object.hasOwn(this.members, name);
  }
  memberNames() {
    return Object.keys(this.members);
  }
}
export class PawPointer {
  constructor(cell, describe = "") {
    this.tag = "ptr";
    this.id = allocId();
    this.cell = cell;
    this.describe = describe;
  }
  get value() {
    return this.cell.get();
  }
  set value(v) {
    this.cell.set(v);
  }
}
export class Cell {
  constructor(value, name = "", type = null) {
    this.id = allocId();
    this.value = value;
    this.name = name;
    this.type = type;
    this.isConst = false;
  }
  get() {
    return this.value;
  }
  set(v) {
    this.value = v;
  }
}
export class Env {
  constructor(parent = null) {
    this.parent = parent;
    this.vars = new Map();
  }
  define(name, value, type = null, isConst = false) {
    const cell = new Cell(value, name, type);
    cell.isConst = isConst;
    this.vars.set(name, cell);
    return cell;
  }
  defineCell(name, cell) {
    this.vars.set(name, cell);
    return cell;
  }
  lookupCell(name) {
    let env = this;
    while (env) {
      if (env.vars.has(name)) return env.vars.get(name);
      env = env.parent;
    }
    return null;
  }
  has(name) {
    return this.lookupCell(name) !== null;
  }
  hasLocal(name) {
    return this.vars.has(name);
  }
  get(name) {
    const cell = this.lookupCell(name);
    return cell ? cell.value : undefined;
  }
  set(name, value) {
    const cell = this.lookupCell(name);
    if (!cell) return false;
    cell.value = value;
    return true;
  }
  child() {
    return new Env(this);
  }
  names() {
    const out = new Set();
    let env = this;
    while (env) {
      for (const name of env.vars.keys()) out.add(name);
      env = env.parent;
    }
    return [...out];
  }
  localNames() {
    return [...this.vars.keys()];
  }
  snapshot() {
    const out = {};
    for (const [name, cell] of this.vars) out[name] = cell.value;
    return out;
  }
}
export function isSliceValue(v) {
  return v instanceof PawSlice;
}
export function isMapValue(v) {
  return v instanceof PawMap;
}
export function isStructValue(v) {
  return v instanceof PawStruct;
}
export function isErrorValue(v) {
  return v instanceof PawError;
}
export function isFuncValue(v) {
  return v instanceof PawFunc || v instanceof PawBuiltin;
}
export function isChanValue(v) {
  return Boolean(v) && typeof v === "object" && v.tag === "chan";
}
export function isSyncValue(v) {
  return Boolean(v) && typeof v === "object" && typeof v.tag === "string" && v.tag.startsWith("sync.");
}
export function typeNameOf(v) {
  if (v === null || v === undefined) return "nil";
  if (typeof v === "number") return Number.isInteger(v) ? "int" : "float64";
  if (typeof v === "string") return "string";
  if (typeof v === "boolean") return "bool";
  if (v instanceof PawSlice) return "slice";
  if (v instanceof PawMap) return "map";
  if (v instanceof PawStruct) return v.typeName || "struct";
  if (v instanceof PawError) return "error";
  if (v instanceof PawFunc || v instanceof PawBuiltin) return "func";
  if (v instanceof PawPackage) return "package";
  if (v instanceof PawPointer) return "ptr";
  if (typeof v === "object" && v.tag) return v.tag;
  return typeof v;
}
export function truthy(v) {
  return v === true;
}
export function pawEqual(a, b) {
  if (a === b) return true;
  if (a === null || b === null || a === undefined || b === undefined) return false;
  if (a instanceof PawStruct && b instanceof PawStruct) {
    if (a.typeName !== b.typeName) return false;
    const keys = a.fieldNames();
    if (keys.length !== b.fieldNames().length) return false;
    return keys.every((k) => pawEqual(a.fields[k], b.fields[k]));
  }
  if (a instanceof PawError && b instanceof PawError) return a.message === b.message;
  if (a instanceof PawPointer && b instanceof PawPointer) return a.cell === b.cell;
  return false;
}
export function pawCompare(a, b) {
  if (typeof a === "number" && typeof b === "number") return a < b ? -1 : a > b ? 1 : 0;
  if (typeof a === "string" && typeof b === "string") return a < b ? -1 : a > b ? 1 : 0;
  if (typeof a === "boolean" && typeof b === "boolean") return a === b ? 0 : a ? 1 : -1;
  throw new Error(`cannot compare ${typeNameOf(a)} and ${typeNameOf(b)}`);
}
export function formatValue(v, depth = 0) {
  if (v === null || v === undefined) return "<nil>";
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "number") {
    if (Number.isInteger(v)) return String(v);
    return String(Math.round(v * 1e10) / 1e10);
  }
  if (typeof v === "string") return v;
  if (v instanceof PawError) return v.message;
  if (depth > 6) return "...";
  if (v instanceof PawSlice) {
    return `[${v.elems.map((e) => formatValue(e, depth + 1)).join(" ")}]`;
  }
  if (v instanceof PawMap) {
    const parts = v.sortedKeys().map((k) => `${formatValue(k, depth + 1)}:${formatValue(v.get(k), depth + 1)}`);
    return `map[${parts.join(" ")}]`;
  }
  if (v instanceof PawStruct) {
    const parts = v.fieldNames().map((k) => formatValue(v.fields[k], depth + 1));
    return `{${parts.join(" ")}}`;
  }
  if (v instanceof PawPointer) return `&${formatValue(v.value, depth + 1)}`;
  if (v instanceof PawFunc) return `func ${v.name || "literal"}`;
  if (v instanceof PawBuiltin) return `builtin ${v.name}`;
  if (typeof v === "object" && v.tag === "chan") return `chan(cap=${v.capacity},len=${v.length})`;
  if (typeof v === "object" && v.tag) return `<${v.tag}>`;
  return String(v);
}
export function formatValueQuoted(v) {
  if (typeof v === "string") return JSON.stringify(v);
  if (v instanceof PawSlice) return `[${v.elems.map(formatValueQuoted).join(" ")}]`;
  if (v instanceof PawStruct) {
    const parts = v.fieldNames().map((k) => `${k}:${formatValueQuoted(v.fields[k])}`);
    return `&{${parts.join(" ")}}`.replace("&", v.typeName ? `${v.typeName}` : "");
  }
  if (v instanceof PawMap) {
    const parts = v.sortedKeys().map((k) => `${formatValueQuoted(k)}:${formatValueQuoted(v.get(k))}`);
    return `map[${parts.join(" ")}]`;
  }
  return formatValue(v);
}
export function goString(v) {
  if (typeof v === "string") return v;
  if (v instanceof PawError) return v.message;
  if (v instanceof PawStruct && typeof v.fields.String === "function") return v.fields.String();
  return formatValue(v);
}
export function unwrapValue(v) {
  if (v === undefined) return null;
  if (v instanceof PawSlice) return v.elems.map(unwrapValue);
  if (v instanceof PawMap) {
    const out = {};
    for (const k of v.keys()) out[String(k)] = unwrapValue(v.get(k));
    return out;
  }
  if (v instanceof PawStruct) {
    const out = {};
    for (const k of v.fieldNames()) out[k] = unwrapValue(v.fields[k]);
    return out;
  }
  if (v instanceof PawError) return v.message;
  if (v instanceof PawPointer) return unwrapValue(v.value);
  if (typeof v === "object" && v !== null && v.tag) return `<${v.tag}>`;
  return v;
}
export function wrapValue(v) {
  if (Array.isArray(v)) return new PawSlice(v.map(wrapValue));
  if (v && typeof v === "object") {
    const map = new PawMap();
    for (const [k, val] of Object.entries(v)) map.set(k, wrapValue(val));
    return map;
  }
  return v;
}
export function cloneValue(v) {
  if (v instanceof PawSlice) return new PawSlice(v.elems.map(cloneValue), v.elemType);
  if (v instanceof PawMap) {
    const out = new PawMap(v.keyType, v.valueType);
    for (const k of v.keys()) out.set(k, cloneValue(v.get(k)));
    return out;
  }
  if (v instanceof PawStruct) {
    const fields = {};
    for (const k of v.fieldNames()) fields[k] = cloneValue(v.fields[k]);
    return new PawStruct(v.typeName, fields);
  }
  return v;
}
export function lengthOf(v) {
  if (typeof v === "string") return [...v].length;
  if (v instanceof PawSlice) return v.length;
  if (v instanceof PawMap) return v.size;
  if (isChanValue(v)) return v.length;
  throw new Error(`len of ${typeNameOf(v)}`);
}
export function capacityOf(v) {
  if (v instanceof PawSlice) return v.length;
  if (isChanValue(v)) return v.capacity;
  throw new Error(`cap of ${typeNameOf(v)}`);
}
export function zeroValue(type, typeEnv = null) {
  if (!type) return null;
  const t = typeEnv ? typeEnv.resolve(type) : type;
  switch (t.kind) {
    case "basic":
      if (["int", "float64", "byte", "rune"].includes(t.name)) return 0;
      if (t.name === "string") return "";
      if (t.name === "bool") return false;
      return null;
    case "struct": {
      const fields = {};
      for (const f of t.fields) fields[f.name] = zeroValue(f.type, typeEnv);
      return new PawStruct(t.name ?? "", fields);
    }
    case "slice": return null;
    case "map": return null;
    case "chan": return null;
    case "array": {
      const elems = [];
      for (let i = 0; i < (t.length ?? 0); i++) elems.push(zeroValue(t.elem, typeEnv));
      return new PawSlice(elems, t.elem);
    }
    default: return null;
  }
}
export function isZeroValue(v) {
  return v === null || v === 0 || v === "" || v === false;
}
