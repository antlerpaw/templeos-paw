export class PawLispError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = "PawLispError";
    this.type = details.type ?? "error";
    this.value = details.value ?? null;
    this.line = details.line ?? null;
    this.column = details.column ?? null;
    this.source = details.source ?? null;
    this.causeValue = details.cause ?? null;
  }
  toString() {
    const where = this.line != null ? ` at ${this.line}:${this.column}` : "";
    return `${this.name}(${this.type})${where}: ${this.message}`;
  }
}
export class ThrowSignal extends Error {
  constructor(tag, value) {
    super("throw");
    this.name = "ThrowSignal";
    this.tag = tag;
    this.value = value;
  }
}
export class ReturnSignal extends Error {
  constructor(tag, value) {
    super("return-from");
    this.name = "ReturnSignal";
    this.tag = tag;
    this.value = value;
  }
}
let symbolCounter = 0;
const interned = new Map();
export class Sym {
  constructor(name, internedFlag = true) {
    this.kind = "symbol";
    this.name = String(name);
    this.id = internedFlag ? `s:${this.name}` : `g:${++symbolCounter}:${this.name}`;
    this.interned = internedFlag;
  }
  toString() {
    return this.name;
  }
}
export function sym(name) {
  const key = String(name);
  let found = interned.get(key);
  if (!found) {
    found = new Sym(key, true);
    interned.set(key, found);
  }
  return found;
}
export function gensym(prefix = "g") {
  const clean = String(prefix).replace(/[^A-Za-z0-9_-]/g, "") || "g";
  return new Sym(`${clean}${++symbolCounter}`, false);
}
export function isSymbol(v) {
  return v instanceof Sym;
}
export class Keyword {
  constructor(name) {
    this.kind = "keyword";
    this.name = String(name);
  }
  toString() {
    return `:${this.name}`;
  }
}
const keywords = new Map();
export function keyword(name) {
  const key = String(name);
  let found = keywords.get(key);
  if (!found) {
    found = new Keyword(key);
    keywords.set(key, found);
  }
  return found;
}
export function isKeyword(v) {
  return v instanceof Keyword;
}
export class LispChar {
  constructor(ch) {
    this.kind = "char";
    this.ch = String(ch);
  }
  toString() {
    return this.ch;
  }
}
export function charOf(ch) {
  return new LispChar(ch);
}
export function isChar(v) {
  return v instanceof LispChar;
}
export class Pair {
  constructor(car, cdr) {
    this.kind = "pair";
    this.car = car;
    this.cdr = cdr;
  }
}
export function cons(car, cdr) {
  return new Pair(car, cdr);
}
export function isPair(v) {
  return v instanceof Pair;
}
export const NIL = Object.freeze({ kind: "nil", toString() { return "()"; } });
export function isNil(v) {
  return v === NIL;
}
export function list(...items) {
  let result = NIL;
  for (let i = items.length - 1; i >= 0; i--) {
    result = new Pair(items[i], result);
  }
  return result;
}
export function listFromArray(items, tail = NIL) {
  let result = tail;
  for (let i = items.length - 1; i >= 0; i--) {
    result = new Pair(items[i], result);
  }
  return result;
}
export function isProperList(v) {
  let cur = v;
  const seen = new Set();
  while (cur instanceof Pair) {
    if (seen.has(cur)) return false;
    seen.add(cur);
    cur = cur.cdr;
  }
  return cur === NIL;
}
export function listToArray(v, who = "list") {
  const out = [];
  let cur = v;
  const seen = new Set();
  while (cur instanceof Pair) {
    if (seen.has(cur)) throw new PawLispError(`${who}: circular list`, { type: "type-error" });
    seen.add(cur);
    out.push(cur.car);
    cur = cur.cdr;
  }
  if (cur !== NIL) throw new PawLispError(`${who}: expected proper list`, { type: "type-error", value: v });
  return out;
}
export function listLength(v) {
  let n = 0;
  let cur = v;
  const seen = new Set();
  while (cur instanceof Pair) {
    if (seen.has(cur)) return Infinity;
    seen.add(cur);
    n++;
    cur = cur.cdr;
  }
  return cur === NIL ? n : -1;
}
export function dottedToArray(v) {
  const out = [];
  let cur = v;
  while (cur instanceof Pair) {
    out.push(cur.car);
    cur = cur.cdr;
  }
  return { items: out, tail: cur };
}
export function nthPair(v, n) {
  let cur = v;
  for (let i = 0; i < n; i++) {
    if (!(cur instanceof Pair)) return NIL;
    cur = cur.cdr;
  }
  return cur;
}
function gcdNum(a, b) {
  a = Math.abs(Math.trunc(a));
  b = Math.abs(Math.trunc(b));
  while (b !== 0) {
    const t = a % b;
    a = b;
    b = t;
  }
  return a || 1;
}
export class Rational {
  constructor(num, den) {
    if (!Number.isInteger(num) || !Number.isInteger(den)) {
      throw new PawLispError("rational parts must be integers", { type: "type-error" });
    }
    if (den === 0) throw new PawLispError("division by zero", { type: "arithmetic-error" });
    if (den < 0) {
      num = -num;
      den = -den;
    }
    const g = gcdNum(num, den);
    this.kind = "rational";
    this.num = num / g;
    this.den = den / g;
  }
  toNumber() {
    return this.num / this.den;
  }
  toString() {
    return this.den === 1 ? String(this.num) : `${this.num}/${this.den}`;
  }
}
export function rational(num, den) {
  const r = new Rational(num, den);
  return r.den === 1 ? r.num : r;
}
export function isRational(v) {
  return v instanceof Rational || Number.isInteger(v);
}
export function isNumber(v) {
  return typeof v === "number" || v instanceof Rational;
}
export function toNumber(v, who = "number") {
  if (typeof v === "number") return v;
  if (v instanceof Rational) return v.toNumber();
  throw new PawLispError(`${who}: expected number`, { type: "type-error", value: v });
}
export function asRationalParts(v) {
  if (Number.isInteger(v)) return { num: v, den: 1 };
  if (v instanceof Rational) return { num: v.num, den: v.den };
  return null;
}
export function numericAdd(a, b) {
  const ra = asRationalParts(a);
  const rb = asRationalParts(b);
  if (ra && rb) return rational(ra.num * rb.den + rb.num * ra.den, ra.den * rb.den);
  return toNumber(a) + toNumber(b);
}
export function numericSub(a, b) {
  const ra = asRationalParts(a);
  const rb = asRationalParts(b);
  if (ra && rb) return rational(ra.num * rb.den - rb.num * ra.den, ra.den * rb.den);
  return toNumber(a) - toNumber(b);
}
export function numericMul(a, b) {
  const ra = asRationalParts(a);
  const rb = asRationalParts(b);
  if (ra && rb) return rational(ra.num * rb.num, ra.den * rb.den);
  return toNumber(a) * toNumber(b);
}
export function numericDiv(a, b) {
  const rb = asRationalParts(b);
  if (rb && rb.num === 0) throw new PawLispError("division by zero", { type: "arithmetic-error" });
  const ra = asRationalParts(a);
  if (ra && rb) return rational(ra.num * rb.den, ra.den * rb.num);
  const divisor = toNumber(b);
  if (divisor === 0) throw new PawLispError("division by zero", { type: "arithmetic-error" });
  return toNumber(a) / divisor;
}
export function numericNeg(a) {
  if (a instanceof Rational) return rational(-a.num, a.den);
  return -toNumber(a);
}
export class LispVector {
  constructor(items = []) {
    this.kind = "vector";
    this.items = [...items];
  }
  get length() {
    return this.items.length;
  }
}
export function vectorOf(items) {
  return new LispVector(items);
}
export function isVector(v) {
  return v instanceof LispVector;
}
export function hashKeyOf(v) {
  if (v === NIL) return "nil:";
  if (v === true) return "bool:true";
  if (v === false) return "bool:false";
  if (typeof v === "number") return `num:${v}`;
  if (typeof v === "string") return `str:${v}`;
  if (v instanceof Sym) return `sym:${v.id}`;
  if (v instanceof Keyword) return `kw:${v.name}`;
  if (v instanceof LispChar) return `char:${v.ch}`;
  if (v instanceof Rational) return `rat:${v.num}/${v.den}`;
  if (v && typeof v === "object" && v.__hashId) return `obj:${v.__hashId}`;
  return null;
}
let objectHashCounter = 0;
export function ensureHashId(v) {
  if (v && typeof v === "object" && !v.__hashId) {
    Object.defineProperty(v, "__hashId", { value: ++objectHashCounter, enumerable: false });
  }
  return v;
}
export class HashTable {
  constructor(test = "equal") {
    this.kind = "hash-table";
    this.test = test;
    this.map = new Map();
    ensureHashId(this);
  }
  keyFor(k) {
    if (this.test === "eq") {
      const simple = hashKeyOf(k);
      if (simple && (typeof k !== "object" || k instanceof Sym || k instanceof Keyword)) return simple;
      ensureHashId(k);
      return `obj:${k.__hashId}`;
    }
    const simple = hashKeyOf(k);
    if (simple) return simple;
    return `equal:${stableStringify(k)}`;
  }
  get(k, fallback = false) {
    const entry = this.map.get(this.keyFor(k));
    return entry ? entry.value : fallback;
  }
  has(k) {
    return this.map.has(this.keyFor(k));
  }
  set(k, value) {
    this.map.set(this.keyFor(k), { key: k, value });
    return value;
  }
  delete(k) {
    return this.map.delete(this.keyFor(k));
  }
  clear() {
    this.map.clear();
  }
  get size() {
    return this.map.size;
  }
  entries() {
    return [...this.map.values()];
  }
  keys() {
    return this.entries().map((e) => e.key);
  }
  values() {
    return this.entries().map((e) => e.value);
  }
}
export function stableStringify(v, seen = new Set()) {
  if (v === NIL) return "()";
  if (typeof v === "string") return JSON.stringify(v);
  if (v instanceof Sym) return v.name;
  if (v instanceof Keyword) return `:${v.name}`;
  if (v instanceof Rational) return v.toString();
  if (v instanceof Pair) {
    if (seen.has(v)) return "#<circular>";
    seen.add(v);
    const parts = [];
    let cur = v;
    while (cur instanceof Pair) {
      parts.push(stableStringify(cur.car, seen));
      cur = cur.cdr;
    }
    if (cur !== NIL) parts.push(".", stableStringify(cur, seen));
    seen.delete(v);
    return `(${parts.join(" ")})`;
  }
  if (v instanceof LispVector) return `#(${v.items.map((x) => stableStringify(x, seen)).join(" ")})`;
  return String(v);
}
export class Builtin {
  constructor(name, fn, min = 0, max = Infinity) {
    this.kind = "builtin";
    this.name = name;
    this.fn = fn;
    this.min = min;
    this.max = max;
    ensureHashId(this);
  }
  checkArity(args) {
    if (args.length < this.min || args.length > this.max) {
      const want = this.max === Infinity ? `at least ${this.min}` : this.min === this.max ? `${this.min}` : `${this.min}..${this.max}`;
      throw new PawLispError(`${this.name}: expected ${want} arguments, got ${args.length}`, { type: "arity-error" });
    }
  }
}
export class Procedure {
  constructor(params, rest, body, env, name = null) {
    this.kind = "procedure";
    this.params = params;
    this.rest = rest;
    this.body = body;
    this.env = env;
    this.name = name;
    ensureHashId(this);
  }
}
export class Macro {
  constructor(params, rest, body, env, name = null) {
    this.kind = "macro";
    this.params = params;
    this.rest = rest;
    this.body = body;
    this.env = env;
    this.name = name;
    ensureHashId(this);
  }
}
export class Values {
  constructor(items) {
    this.kind = "values";
    this.items = items;
  }
}
export function isTruthy(v) {
  return v !== false && v !== NIL && v !== null && v !== undefined;
}
export function eqValues(a, b) {
  if (a === b) return true;
  if (a instanceof Sym && b instanceof Sym) return a.id === b.id;
  if (a instanceof Keyword && b instanceof Keyword) return a.name === b.name;
  if (a instanceof Rational && b instanceof Rational) return a.num === b.num && a.den === b.den;
  if (a instanceof Rational && typeof b === "number") return a.den === 1 && a.num === b;
  if (typeof a === "number" && b instanceof Rational) return b.den === 1 && a === b.num;
  return false;
}
export function equalValues(a, b, seen = new Map()) {
  if (eqValues(a, b)) return true;
  if (typeof a === "number" && typeof b === "number") return a === b;
  if (typeof a === "string" && typeof b === "string") return a === b;
  if (a instanceof LispChar && b instanceof LispChar) return a.ch === b.ch;
  if (a instanceof Pair && b instanceof Pair) {
    if (seen.get(a) === b) return true;
    seen.set(a, b);
    return equalValues(a.car, b.car, seen) && equalValues(a.cdr, b.cdr, seen);
  }
  if (a instanceof LispVector && b instanceof LispVector) {
    if (a.items.length !== b.items.length) return false;
    return a.items.every((x, i) => equalValues(x, b.items[i], seen));
  }
  if (a instanceof HashTable && b instanceof HashTable) {
    if (a.size !== b.size) return false;
    for (const e of a.entries()) {
      if (!b.has(e.key)) return false;
      if (!equalValues(e.value, b.get(e.key), seen)) return false;
    }
    return true;
  }
  return false;
}
export function typeNameOf(v) {
  if (v === NIL) return "null";
  if (v === true || v === false) return "boolean";
  if (typeof v === "number") return Number.isInteger(v) ? "integer" : "float";
  if (v instanceof Rational) return "rational";
  if (typeof v === "string") return "string";
  if (v instanceof Sym) return "symbol";
  if (v instanceof Keyword) return "keyword";
  if (v instanceof LispChar) return "character";
  if (v instanceof Pair) return "pair";
  if (v instanceof LispVector) return "vector";
  if (v instanceof HashTable) return "hash-table";
  if (v instanceof Procedure) return "procedure";
  if (v instanceof Builtin) return "procedure";
  if (v instanceof Macro) return "macro";
  if (v && v.kind === "instance") return v.cls.name;
  if (v && v.kind === "class") return "class";
  if (v && v.kind === "generic") return "generic-function";
  if (v instanceof Values) return "values";
  return typeof v;
}
export function toJS(v, seen = new Set()) {
  if (v === NIL) return [];
  if (v === true || v === false || v === null || v === undefined) return v ?? null;
  if (typeof v === "number" || typeof v === "string") return v;
  if (v instanceof Rational) return v.den === 1 ? v.num : v.toNumber();
  if (v instanceof Sym) return v.name;
  if (v instanceof Keyword) return `:${v.name}`;
  if (v instanceof LispChar) return v.ch;
  if (v instanceof Pair) {
    if (seen.has(v)) return "[circular]";
    seen.add(v);
    const out = [];
    let cur = v;
    while (cur instanceof Pair) {
      out.push(toJS(cur.car, seen));
      cur = cur.cdr;
    }
    seen.delete(v);
    if (cur !== NIL) out.push(".", toJS(cur, seen));
    return out;
  }
  if (v instanceof LispVector) return v.items.map((x) => toJS(x, seen));
  if (v instanceof HashTable) {
    const obj = {};
    for (const e of v.entries()) obj[String(toJS(e.key, seen))] = toJS(e.value, seen);
    return obj;
  }
  if (v instanceof Values) return v.items.map((x) => toJS(x, seen));
  if (v && v.kind === "instance") {
    const obj = { __class: v.cls.name };
    for (const [k, val] of v.slots.entries()) obj[k] = toJS(val, seen);
    return obj;
  }
  if (v instanceof Procedure) return `[procedure ${v.name ?? "lambda"}]`;
  if (v instanceof Builtin) return `[builtin ${v.name}]`;
  if (v instanceof Macro) return `[macro ${v.name ?? ""}]`;
  if (v && v.kind === "class") return `[class ${v.name}]`;
  if (v && v.kind === "generic") return `[generic ${v.name}]`;
  return v;
}
export function fromJS(v) {
  if (v === null || v === undefined) return NIL;
  if (typeof v === "boolean" || typeof v === "number" || typeof v === "string") return v;
  if (Array.isArray(v)) return listFromArray(v.map(fromJS));
  if (v instanceof Sym || v instanceof Pair || v instanceof Rational || v instanceof Keyword) return v;
  if (v instanceof LispVector || v instanceof HashTable) return v;
  if (typeof v === "object") {
    const ht = new HashTable("equal");
    for (const [k, val] of Object.entries(v)) ht.set(sym(k), fromJS(val));
    return ht;
  }
  if (typeof v === "function") return new Builtin(v.name || "js-function", (args) => fromJS(v(...args.map((a) => toJS(a)))));
  return String(v);
}
export function deepCopy(v, seen = new Map()) {
  if (v instanceof Pair) {
    if (seen.has(v)) return seen.get(v);
    const copy = new Pair(NIL, NIL);
    seen.set(v, copy);
    copy.car = deepCopy(v.car, seen);
    copy.cdr = deepCopy(v.cdr, seen);
    return copy;
  }
  if (v instanceof LispVector) return new LispVector(v.items.map((x) => deepCopy(x, seen)));
  if (v instanceof HashTable) {
    const ht = new HashTable(v.test);
    for (const e of v.entries()) ht.set(deepCopy(e.key, seen), deepCopy(e.value, seen));
    return ht;
  }
  return v;
}
export function parseLambdaList(form, who = "lambda") {
  const params = [];
  let rest = null;
  let optional = [];
  let keys = [];
  let mode = "required";
  let cur = form;
  if (cur instanceof Sym) {
    return { params: [], rest: cur, optional: [], keys: [] };
  }
  while (cur instanceof Pair) {
    const item = cur.car;
    if (item instanceof Sym && item.name === "&rest") {
      mode = "rest";
      cur = cur.cdr;
      continue;
    }
    if (item instanceof Sym && item.name === "&optional") {
      mode = "optional";
      cur = cur.cdr;
      continue;
    }
    if (item instanceof Sym && item.name === "&key") {
      mode = "key";
      cur = cur.cdr;
      continue;
    }
    if (item instanceof Sym && item.name === "&aux") {
      mode = "aux";
      cur = cur.cdr;
      continue;
    }
    if (mode === "rest") {
      if (!(item instanceof Sym)) throw new PawLispError(`${who}: &rest needs symbol`, { type: "syntax-error" });
      rest = item;
      mode = "after-rest";
    } else if (mode === "optional") {
      if (item instanceof Sym) optional.push({ name: item, init: false, supplied: null });
      else if (item instanceof Pair) {
        const parts = listToArray(item, who);
        optional.push({ name: parts[0], init: parts[1] ?? false, supplied: parts[2] ?? null });
      } else throw new PawLispError(`${who}: bad &optional`, { type: "syntax-error" });
    } else if (mode === "key") {
      if (item instanceof Sym) keys.push({ name: item, init: false, keywordName: item.name });
      else if (item instanceof Pair) {
        const parts = listToArray(item, who);
        const head = parts[0];
        if (head instanceof Pair) {
          const hp = listToArray(head, who);
          keys.push({ name: hp[1], init: parts[1] ?? false, keywordName: hp[0] instanceof Keyword ? hp[0].name : hp[0].name });
        } else keys.push({ name: head, init: parts[1] ?? false, keywordName: head.name });
      } else throw new PawLispError(`${who}: bad &key`, { type: "syntax-error" });
    } else if (mode === "aux") {
      if (item instanceof Sym) optional.push({ name: item, init: false, supplied: null, aux: true });
      else if (item instanceof Pair) {
        const parts = listToArray(item, who);
        optional.push({ name: parts[0], init: parts[1] ?? false, supplied: null, aux: true });
      }
    } else {
      params.push(item);
    }
    cur = cur.cdr;
  }
  if (cur instanceof Sym) rest = cur;
  else if (cur !== NIL) throw new PawLispError(`${who}: bad parameter list`, { type: "syntax-error" });
  return { params, rest, optional, keys };
}
