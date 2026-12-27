export class Atom {
  constructor(name) {
    this.name = String(name);
    Object.freeze(this);
  }
  toString() {
    return formatAtomName(this.name);
  }
  valueOf() {
    return this.name;
  }
}
const atomCache = new Map();
export function atom(name) {
  const key = String(name);
  let found = atomCache.get(key);
  if (!found) {
    found = new Atom(key);
    atomCache.set(key, found);
  }
  return found;
}
export function isAtom(value) {
  return value instanceof Atom;
}
export function formatAtomName(name) {
  if (/^[a-z][A-Za-z0-9_@]*$/.test(name)) {
    return name;
  }
  const escaped = name.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
  return "'" + escaped + "'";
}
export class Tuple {
  constructor(items) {
    this.items = Array.from(items);
    Object.freeze(this.items);
    Object.freeze(this);
  }
  get size() {
    return this.items.length;
  }
  get(index) {
    return this.items[index];
  }
  toString() {
    return formatTerm(this);
  }
  [Symbol.iterator]() {
    return this.items[Symbol.iterator]();
  }
}
export function tuple(...items) {
  return new Tuple(items);
}
export function isTuple(value) {
  return value instanceof Tuple;
}
export class ImproperList {
  constructor(head, tail) {
    this.head = head;
    this.tail = tail;
    Object.freeze(this);
  }
  toString() {
    return formatTerm(this);
  }
}
export function cons(head, tail) {
  if (Array.isArray(tail)) {
    return [head, ...tail];
  }
  return new ImproperList(head, tail);
}
export function isList(value) {
  return Array.isArray(value) || value instanceof ImproperList;
}
export function listToArray(value) {
  const out = [];
  let current = value;
  while (Array.isArray(current)) {
    for (const item of current) {
      out.push(item);
    }
    return out;
  }
  while (current instanceof ImproperList) {
    out.push(current.head);
    current = current.tail;
    if (Array.isArray(current)) {
      for (const item of current) {
        out.push(item);
      }
      return out;
    }
  }
  throw new PawError("badarg", "not a proper list");
}
export function listLength(value) {
  if (Array.isArray(value)) {
    return value.length;
  }
  let count = 0;
  let current = value;
  while (current instanceof ImproperList) {
    count += 1;
    current = current.tail;
  }
  if (Array.isArray(current)) {
    return count + current.length;
  }
  throw new PawError("badarg", "not a proper list");
}
export function listHead(value) {
  if (Array.isArray(value) && value.length > 0) {
    return value[0];
  }
  if (value instanceof ImproperList) {
    return value.head;
  }
  throw new PawError("badarg", "hd of empty list");
}
export function listTail(value) {
  if (Array.isArray(value) && value.length > 0) {
    return value.slice(1);
  }
  if (value instanceof ImproperList) {
    return value.tail;
  }
  throw new PawError("badarg", "tl of empty list");
}
export class PawMap {
  constructor(entries = []) {
    this.entries = [];
    for (const pair of entries) {
      this.putInPlace(pair[0], pair[1]);
    }
  }
  putInPlace(key, value) {
    const index = this.entries.findIndex((pair) => exactEqual(pair[0], key));
    if (index >= 0) {
      this.entries[index] = [key, value];
    } else {
      this.entries.push([key, value]);
    }
    return this;
  }
  get(key, fallback = undefined) {
    const pair = this.entries.find((entry) => exactEqual(entry[0], key));
    if (!pair) {
      return fallback;
    }
    return pair[1];
  }
  has(key) {
    return this.entries.some((entry) => exactEqual(entry[0], key));
  }
  set(key, value) {
    const copy = new PawMap(this.entries);
    copy.putInPlace(key, value);
    return copy;
  }
  update(key, value) {
    if (!this.has(key)) {
      throw new PawError("badkey", formatTerm(key));
    }
    return this.set(key, value);
  }
  remove(key) {
    return new PawMap(this.entries.filter((entry) => !exactEqual(entry[0], key)));
  }
  keys() {
    return this.entries.map((entry) => entry[0]);
  }
  values() {
    return this.entries.map((entry) => entry[1]);
  }
  get size() {
    return this.entries.length;
  }
  toObject() {
    const out = {};
    for (const pair of this.entries) {
      const key = pair[0] instanceof Atom ? pair[0].name : String(pair[0]);
      out[key] = toJS(pair[1]);
    }
    return out;
  }
  toString() {
    return formatTerm(this);
  }
  [Symbol.iterator]() {
    return this.entries[Symbol.iterator]();
  }
}
export function pawMap(entries = []) {
  return new PawMap(entries);
}
export function isPawMap(value) {
  return value instanceof PawMap;
}
export class Pid {
  constructor(id, node = "nonode@nohost") {
    this.id = id;
    this.node = node;
    Object.freeze(this);
  }
  toString() {
    return "<0." + this.id + ".0>";
  }
}
export function isPid(value) {
  return value instanceof Pid;
}
export class Reference {
  constructor(id) {
    this.id = id;
    Object.freeze(this);
  }
  toString() {
    return "#Ref<0." + this.id + ".0>";
  }
}
export function isReference(value) {
  return value instanceof Reference;
}
export class PawFunction {
  constructor(options) {
    this.moduleName = options.moduleName || null;
    this.name = options.name || null;
    this.arity = options.arity;
    this.clauses = options.clauses || null;
    this.env = options.env || null;
    this.native = options.native || null;
    this.version = options.version || 0;
  }
  toString() {
    const mod = this.moduleName ? this.moduleName + ":" : "";
    const name = this.name || "fun";
    return "#Fun<" + mod + name + "/" + this.arity + ">";
  }
}
export function isPawFunction(value) {
  return value instanceof PawFunction;
}
export class PawError extends Error {
  constructor(reason, detail = "") {
    const text = detail ? String(reason) + ": " + detail : String(reason);
    super(text);
    this.name = "PawError";
    this.reason = reason;
    this.detail = detail;
    this.erlangClass = "error";
    this.term = atom(String(reason));
  }
}
export class PawThrow extends Error {
  constructor(term) {
    super("throw: " + formatTerm(term));
    this.name = "PawThrow";
    this.term = term;
    this.erlangClass = "throw";
  }
}
export class PawExit extends Error {
  constructor(term) {
    super("exit: " + formatTerm(term));
    this.name = "PawExit";
    this.term = term;
    this.erlangClass = "exit";
  }
}
export function errorTerm(error) {
  if (error instanceof PawError) {
    if (error.detail) {
      return tuple(atom(error.reason), String(error.detail));
    }
    return atom(error.reason);
  }
  if (error && error.term !== undefined) {
    return error.term;
  }
  return tuple(atom("error"), String(error && error.message ? error.message : error));
}
export function exactEqual(a, b) {
  if (a === b) {
    return true;
  }
  if (typeof a === "number" && typeof b === "number") {
    return a === b && Number.isInteger(a) === Number.isInteger(b);
  }
  if (a instanceof Atom && b instanceof Atom) {
    return a.name === b.name;
  }
  if (a instanceof Tuple && b instanceof Tuple) {
    if (a.items.length !== b.items.length) {
      return false;
    }
    return a.items.every((item, index) => exactEqual(item, b.items[index]));
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) {
      return false;
    }
    return a.every((item, index) => exactEqual(item, b[index]));
  }
  if (a instanceof ImproperList && b instanceof ImproperList) {
    return exactEqual(a.head, b.head) && exactEqual(a.tail, b.tail);
  }
  if (a instanceof PawMap && b instanceof PawMap) {
    if (a.size !== b.size) {
      return false;
    }
    return a.entries.every((pair) => b.has(pair[0]) && exactEqual(pair[1], b.get(pair[0])));
  }
  if (a instanceof Pid && b instanceof Pid) {
    return a.id === b.id && a.node === b.node;
  }
  if (a instanceof Reference && b instanceof Reference) {
    return a.id === b.id;
  }
  if (a instanceof Uint8Array && b instanceof Uint8Array) {
    if (a.length !== b.length) {
      return false;
    }
    return a.every((byte, index) => byte === b[index]);
  }
  return false;
}
export function looseEqual(a, b) {
  if (typeof a === "number" && typeof b === "number") {
    return a === b;
  }
  if (a instanceof Tuple && b instanceof Tuple) {
    if (a.items.length !== b.items.length) {
      return false;
    }
    return a.items.every((item, index) => looseEqual(item, b.items[index]));
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) {
      return false;
    }
    return a.every((item, index) => looseEqual(item, b[index]));
  }
  if (a instanceof PawMap && b instanceof PawMap) {
    if (a.size !== b.size) {
      return false;
    }
    return a.entries.every((pair) => b.has(pair[0]) && looseEqual(pair[1], b.get(pair[0])));
  }
  return exactEqual(a, b);
}
function typeRank(value) {
  if (typeof value === "number") return 1;
  if (value instanceof Atom) return 2;
  if (value instanceof Reference) return 3;
  if (value instanceof PawFunction) return 4;
  if (value instanceof Pid) return 5;
  if (value instanceof Tuple) return 6;
  if (value instanceof PawMap) return 7;
  if (Array.isArray(value) || value instanceof ImproperList) return 8;
  if (typeof value === "string") return 9;
  if (value instanceof Uint8Array) return 10;
  return 11;
}
export function compareTerms(a, b) {
  if (exactEqual(a, b)) {
    return 0;
  }
  if (typeof a === "number" && typeof b === "number") {
    return a < b ? -1 : 1;
  }
  const rankA = typeRank(a);
  const rankB = typeRank(b);
  if (rankA !== rankB) {
    return rankA < rankB ? -1 : 1;
  }
  if (a instanceof Atom && b instanceof Atom) {
    return a.name < b.name ? -1 : 1;
  }
  if (a instanceof Pid && b instanceof Pid) {
    return a.id < b.id ? -1 : 1;
  }
  if (a instanceof Reference && b instanceof Reference) {
    return a.id < b.id ? -1 : 1;
  }
  if (a instanceof Tuple && b instanceof Tuple) {
    if (a.items.length !== b.items.length) {
      return a.items.length < b.items.length ? -1 : 1;
    }
    for (let i = 0; i < a.items.length; i += 1) {
      const cmp = compareTerms(a.items[i], b.items[i]);
      if (cmp !== 0) return cmp;
    }
    return 0;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    const shared = Math.min(a.length, b.length);
    for (let i = 0; i < shared; i += 1) {
      const cmp = compareTerms(a[i], b[i]);
      if (cmp !== 0) return cmp;
    }
    if (a.length === b.length) return 0;
    return a.length < b.length ? -1 : 1;
  }
  if (a instanceof PawMap && b instanceof PawMap) {
    if (a.size !== b.size) {
      return a.size < b.size ? -1 : 1;
    }
    const keysA = a.keys().sort(compareTerms);
    const keysB = b.keys().sort(compareTerms);
    for (let i = 0; i < keysA.length; i += 1) {
      const cmp = compareTerms(keysA[i], keysB[i]);
      if (cmp !== 0) return cmp;
      const valueCmp = compareTerms(a.get(keysA[i]), b.get(keysB[i]));
      if (valueCmp !== 0) return valueCmp;
    }
    return 0;
  }
  const textA = formatTerm(a);
  const textB = formatTerm(b);
  if (textA === textB) return 0;
  return textA < textB ? -1 : 1;
}
export function hashTerm(value, range = 4294967296) {
  const text = formatTerm(value);
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const unsigned = hash >>> 0;
  if (range > 0) {
    return unsigned % range;
  }
  return unsigned;
}
export function cloneTerm(value) {
  if (Array.isArray(value)) {
    return value.map(cloneTerm);
  }
  if (value instanceof Tuple) {
    return new Tuple(value.items.map(cloneTerm));
  }
  if (value instanceof PawMap) {
    return new PawMap(value.entries.map((pair) => [cloneTerm(pair[0]), cloneTerm(pair[1])]));
  }
  if (value instanceof ImproperList) {
    return new ImproperList(cloneTerm(value.head), cloneTerm(value.tail));
  }
  if (value instanceof Uint8Array) {
    return new Uint8Array(value);
  }
  return value;
}
export function formatTerm(value, options = {}) {
  const depth = options.depth || 0;
  if (depth > 64) {
    return "...";
  }
  const next = { depth: depth + 1 };
  if (value === undefined) {
    return "undefined";
  }
  if (value === null) {
    return "nil";
  }
  if (typeof value === "boolean") {
    return value ? "true" : "false";
  }
  if (typeof value === "number") {
    if (Number.isInteger(value)) {
      return String(value);
    }
    return String(value);
  }
  if (typeof value === "string") {
    return JSON.stringify(value);
  }
  if (value instanceof Atom) {
    return formatAtomName(value.name);
  }
  if (value instanceof Tuple) {
    const inner = value.items.map((item) => formatTerm(item, next)).join(",");
    return "{" + inner + "}";
  }
  if (Array.isArray(value)) {
    const inner = value.map((item) => formatTerm(item, next)).join(",");
    return "[" + inner + "]";
  }
  if (value instanceof ImproperList) {
    const parts = [];
    let current = value;
    while (current instanceof ImproperList) {
      parts.push(formatTerm(current.head, next));
      current = current.tail;
    }
    if (Array.isArray(current)) {
      for (const item of current) {
        parts.push(formatTerm(item, next));
      }
      return "[" + parts.join(",") + "]";
    }
    return "[" + parts.join(",") + "|" + formatTerm(current, next) + "]";
  }
  if (value instanceof PawMap) {
    const inner = value.entries
      .map((pair) => formatTerm(pair[0], next) + " => " + formatTerm(pair[1], next))
      .join(",");
    return "#{" + inner + "}";
  }
  if (value instanceof Pid) {
    return value.toString();
  }
  if (value instanceof Reference) {
    return value.toString();
  }
  if (value instanceof PawFunction) {
    return value.toString();
  }
  if (value instanceof Uint8Array) {
    const inner = Array.from(value).join(",");
    return "<<" + inner + ">>";
  }
  return String(value);
}
export function fromJS(value) {
  if (value === null || value === undefined) {
    return atom("undefined");
  }
  if (typeof value === "boolean") {
    return atom(value ? "true" : "false");
  }
  if (typeof value === "number" || typeof value === "string") {
    return value;
  }
  if (
    value instanceof Atom ||
    value instanceof Tuple ||
    value instanceof PawMap ||
    value instanceof Pid ||
    value instanceof Reference ||
    value instanceof PawFunction ||
    value instanceof ImproperList ||
    value instanceof Uint8Array
  ) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(fromJS);
  }
  if (value instanceof Map) {
    const entries = [];
    for (const pair of value.entries()) {
      entries.push([fromJS(pair[0]), fromJS(pair[1])]);
    }
    return new PawMap(entries);
  }
  if (typeof value === "object") {
    const entries = [];
    for (const key of Object.keys(value)) {
      entries.push([atom(key), fromJS(value[key])]);
    }
    return new PawMap(entries);
  }
  return String(value);
}
export function toJS(value) {
  if (value instanceof Atom) {
    if (value.name === "true") return true;
    if (value.name === "false") return false;
    if (value.name === "undefined") return undefined;
    return value;
  }
  if (value instanceof Tuple) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(toJS);
  }
  if (value instanceof PawMap) {
    return value;
  }
  return value;
}
export function truthy(value) {
  if (value instanceof Atom) {
    return value.name === "true";
  }
  if (typeof value === "boolean") {
    return value;
  }
  throw new PawError("badarg", "expected boolean, got " + formatTerm(value));
}
export function boolAtom(flag) {
  return atom(flag ? "true" : "false");
}
export function isBooleanAtom(value) {
  return value instanceof Atom && (value.name === "true" || value.name === "false");
}
export function typeName(value) {
  if (typeof value === "number") {
    return Number.isInteger(value) ? "integer" : "float";
  }
  if (typeof value === "string") return "string";
  if (value instanceof Atom) return "atom";
  if (value instanceof Tuple) return "tuple";
  if (Array.isArray(value) || value instanceof ImproperList) return "list";
  if (value instanceof PawMap) return "map";
  if (value instanceof Pid) return "pid";
  if (value instanceof Reference) return "reference";
  if (value instanceof PawFunction) return "function";
  if (value instanceof Uint8Array) return "binary";
  return "unknown";
}
export function termSize(value) {
  if (Array.isArray(value)) {
    return 1 + value.reduce((sum, item) => sum + termSize(item), 0);
  }
  if (value instanceof Tuple) {
    return 1 + value.items.reduce((sum, item) => sum + termSize(item), 0);
  }
  if (value instanceof PawMap) {
    let sum = 1;
    for (const pair of value.entries) {
      sum += termSize(pair[0]);
      sum += termSize(pair[1]);
    }
    return sum;
  }
  if (typeof value === "string") {
    return value.length;
  }
  if (value instanceof Uint8Array) {
    return value.length;
  }
  return 1;
}
export function flattenList(value) {
  const out = [];
  const walk = (item) => {
    if (Array.isArray(item)) {
      for (const child of item) {
        walk(child);
      }
    } else if (item instanceof ImproperList) {
      walk(item.head);
      walk(item.tail);
    } else {
      out.push(item);
    }
  };
  walk(value);
  return out;
}
export function deepMapTerm(value, fn) {
  if (Array.isArray(value)) {
    return fn(value.map((item) => deepMapTerm(item, fn)));
  }
  if (value instanceof Tuple) {
    return fn(new Tuple(value.items.map((item) => deepMapTerm(item, fn))));
  }
  if (value instanceof PawMap) {
    const entries = value.entries.map((pair) => [
      deepMapTerm(pair[0], fn),
      deepMapTerm(pair[1], fn),
    ]);
    return fn(new PawMap(entries));
  }
  return fn(value);
}
