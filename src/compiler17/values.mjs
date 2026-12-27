// PawScheme value representations: every Scheme datum is a JS value of one
// of the shapes defined here. Numbers are JS numbers (inexact, or exact
// safe integers), Rational (exact, BigInt backed) or Complex.
let nextSymId = 1;
const interned = new Map();
export class Sym {
  constructor(name, internedFlag) {
    this.name = name;
    this.id = nextSymId++;
    this.interned = internedFlag;
  }
  toString() {
    return this.name;
  }
}
export function intern(name) {
  let s = interned.get(name);
  if (s === undefined) {
    s = new Sym(name, true);
    interned.set(name, s);
  }
  return s;
}
export function gensymSym(name = "g") {
  return new Sym(name, false);
}
export function isSym(v) {
  return v instanceof Sym;
}
export class Pair {
  constructor(car, cdr) {
    this.car = car;
    this.cdr = cdr;
  }
}
export const NIL = Object.freeze({ tag: "nil" });
export function isNil(v) {
  return v === NIL;
}
export function isPair(v) {
  return v instanceof Pair;
}
export function cons(a, d) {
  return new Pair(a, d);
}
export function car(p) {
  expectPair(p, "car");
  return p.car;
}
export function cdr(p) {
  expectPair(p, "cdr");
  return p.cdr;
}
export function list(...items) {
  let out = NIL;
  for (let i = items.length - 1; i >= 0; i--) {
    out = new Pair(items[i], out);
  }
  return out;
}
export function arrayToList(items, tail = NIL) {
  let out = tail;
  for (let i = items.length - 1; i >= 0; i--) {
    out = new Pair(items[i], out);
  }
  return out;
}
export function listToArray(v, who = "list") {
  const out = [];
  let cur = v;
  const seen = new Set();
  while (isPair(cur)) {
    if (seen.has(cur)) {
      throw new SchemeError(`${who}: circular list`, [v]);
    }
    seen.add(cur);
    out.push(cur.car);
    cur = cur.cdr;
  }
  if (!isNil(cur)) {
    throw new SchemeError(`${who}: improper list`, [v]);
  }
  return out;
}
export function listParts(v) {
  const items = [];
  let cur = v;
  const seen = new Set();
  while (isPair(cur)) {
    if (seen.has(cur)) {
      break;
    }
    seen.add(cur);
    items.push(cur.car);
    cur = cur.cdr;
  }
  return { items, tail: cur, circular: isPair(cur) };
}
export function isProperList(v) {
  let cur = v;
  const seen = new Set();
  while (isPair(cur)) {
    if (seen.has(cur)) {
      return false;
    }
    seen.add(cur);
    cur = cur.cdr;
  }
  return isNil(cur);
}
export function listLength(v) {
  let n = 0;
  let cur = v;
  const seen = new Set();
  while (isPair(cur)) {
    if (seen.has(cur)) {
      return -1;
    }
    seen.add(cur);
    n++;
    cur = cur.cdr;
  }
  return isNil(cur) ? n : -1;
}
export class SchemeString {
  constructor(text = "") {
    this.chars = Array.from(text);
  }
  static fromChars(chars) {
    const s = new SchemeString("");
    s.chars = chars.slice();
    return s;
  }
  get length() {
    return this.chars.length;
  }
  ref(i) {
    return this.chars[i];
  }
  set(i, ch) {
    this.chars[i] = ch;
  }
  toString() {
    return this.chars.join("");
  }
  slice(start, end) {
    return SchemeString.fromChars(this.chars.slice(start, end));
  }
  copy() {
    return SchemeString.fromChars(this.chars);
  }
}
export function str(text) {
  return new SchemeString(text);
}
export function isString(v) {
  return v instanceof SchemeString;
}
export class SchemeChar {
  constructor(ch) {
    this.ch = ch;
  }
}
const charCache = new Map();
export function charOf(ch) {
  let c = charCache.get(ch);
  if (c === undefined) {
    c = new SchemeChar(ch);
    charCache.set(ch, c);
  }
  return c;
}
export function isChar(v) {
  return v instanceof SchemeChar;
}
export class Vector {
  constructor(items = []) {
    this.items = items;
  }
}
export function isVector(v) {
  return v instanceof Vector;
}
export class Bytevector {
  constructor(bytes = []) {
    this.bytes = Uint8Array.from(bytes);
  }
}
export function isBytevector(v) {
  return v instanceof Bytevector;
}
export class Values {
  constructor(vals) {
    this.vals = vals;
  }
}
export const VOID = Object.freeze({ tag: "void" });
export const UNDEFINED = Object.freeze({ tag: "undefined" });
export const EOF_OBJ = Object.freeze({ tag: "eof" });
export function isTrue(v) {
  return v !== false;
}
export class Rational {
  constructor(num, den) {
    this.num = num;
    this.den = den;
  }
}
export function bigintGcd(a, b) {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x;
}
export function makeRational(num, den = 1n) {
  if (den === 0n) {
    throw new SchemeError("rational with zero denominator", []);
  }
  let n = num;
  let d = den;
  if (d < 0n) {
    n = -n;
    d = -d;
  }
  const g = bigintGcd(n, d) || 1n;
  n /= g;
  d /= g;
  if (d === 1n && n <= BigInt(Number.MAX_SAFE_INTEGER) && n >= BigInt(Number.MIN_SAFE_INTEGER)) {
    return Number(n);
  }
  return new Rational(n, d);
}
export class Complex {
  constructor(re, im) {
    this.re = re;
    this.im = im;
  }
}
export function makeComplex(re, im) {
  if ((typeof im === "number" && im === 0) || (im instanceof Rational && im.num === 0n)) {
    return re;
  }
  return new Complex(re, im);
}
export function isNumberVal(v) {
  return typeof v === "number" || v instanceof Rational || v instanceof Complex;
}
export class Closure {
  constructor(params, rest, body, env, name = null) {
    this.params = params;
    this.rest = rest;
    this.body = body;
    this.env = env;
    this.name = name;
  }
}
export class Primitive {
  constructor(name, min, max, fn, control = false) {
    this.name = name;
    this.min = min;
    this.max = max;
    this.fn = fn;
    this.control = control;
  }
}
export class ContinuationProc {
  constructor(k, winders) {
    this.k = k;
    this.winders = winders;
  }
}
export class Macro {
  constructor(name, transformer, defEnv) {
    this.name = name;
    this.transformer = transformer;
    this.defEnv = defEnv;
  }
}
export class Parameter {
  constructor(value, converter = null) {
    this.value = value;
    this.converter = converter;
  }
}
export class Promise {
  constructor(thunk, lazy = false) {
    this.thunk = thunk;
    this.lazy = lazy;
    this.done = false;
    this.value = UNDEFINED;
    this.forcing = false;
  }
  static resolved(value) {
    const p = new Promise(null);
    p.done = true;
    p.value = value;
    return p;
  }
}
let nextRecordUid = 1;
export class RecordType {
  constructor(name, fields) {
    this.name = name;
    this.fields = fields;
    this.uid = nextRecordUid++;
  }
}
export class Record {
  constructor(type, fields) {
    this.type = type;
    this.fields = fields;
  }
}
export class HashTable {
  constructor(equiv = "equal") {
    this.equiv = equiv;
    this.map = new Map();
  }
}
export class Port {
  constructor(kind, name = "") {
    this.kind = kind;
    this.name = name;
    this.open = true;
  }
  close() {
    this.open = false;
  }
}
export class SchemeError extends Error {
  constructor(message, irritants = [], kind = "error") {
    super(message);
    this.irritants = irritants;
    this.kind = kind;
    this.schemeObject = null;
  }
}
export function typeName(v) {
  if (v === NIL) return "null";
  if (v === VOID) return "void";
  if (v === UNDEFINED) return "undefined";
  if (v === EOF_OBJ) return "eof-object";
  if (typeof v === "boolean") return "boolean";
  if (isNumberVal(v)) return "number";
  if (isSym(v)) return "symbol";
  if (isPair(v)) return "pair";
  if (isString(v)) return "string";
  if (isChar(v)) return "character";
  if (isVector(v)) return "vector";
  if (isBytevector(v)) return "bytevector";
  if (v instanceof Closure || v instanceof Primitive || v instanceof ContinuationProc) return "procedure";
  if (v instanceof Macro) return "macro";
  if (v instanceof Parameter) return "parameter";
  if (v instanceof Promise) return "promise";
  if (v instanceof Record) return v.type.name;
  if (v instanceof RecordType) return "record-type";
  if (v instanceof HashTable) return "hash-table";
  if (v instanceof Port) return v.kind === "input" ? "input-port" : "output-port";
  if (v instanceof Values) return "values";
  if (v && typeof v === "object" && v.tag === "environment") return "environment";
  if (v && typeof v === "object" && v.tag === "vm-closure") return "procedure";
  return typeof v;
}
export function isProcedure(v) {
  return v instanceof Closure || v instanceof Primitive || v instanceof ContinuationProc ||
    v instanceof Parameter || (v !== null && typeof v === "object" && v.tag === "vm-closure");
}
export function expectPair(v, who) {
  if (!isPair(v)) {
    throw new SchemeError(`${who}: not a pair`, [v]);
  }
  return v;
}
export function expectString(v, who) {
  if (!isString(v)) {
    throw new SchemeError(`${who}: not a string`, [v]);
  }
  return v;
}
export function expectSymbol(v, who) {
  if (!isSym(v)) {
    throw new SchemeError(`${who}: not a symbol`, [v]);
  }
  return v;
}
export function expectNumber(v, who) {
  if (!isNumberVal(v)) {
    throw new SchemeError(`${who}: not a number`, [v]);
  }
  return v;
}
export function expectVector(v, who) {
  if (!isVector(v)) {
    throw new SchemeError(`${who}: not a vector`, [v]);
  }
  return v;
}
export function expectIndex(v, length, who, allowEnd = false) {
  const i = typeof v === "number" ? v : NaN;
  const limit = allowEnd ? length : length - 1;
  if (!Number.isInteger(i) || i < 0 || i > limit) {
    throw new SchemeError(`${who}: index out of range`, [v]);
  }
  return i;
}
export function eq(a, b) {
  return a === b;
}
export function eqv(a, b) {
  if (a === b) {
    return true;
  }
  if (a instanceof Rational && b instanceof Rational) {
    return a.num === b.num && a.den === b.den;
  }
  if (a instanceof Complex && b instanceof Complex) {
    return eqv(a.re, b.re) && eqv(a.im, b.im);
  }
  if (typeof a === "number" && typeof b === "number") {
    return Number.isNaN(a) && Number.isNaN(b);
  }
  if (isChar(a) && isChar(b)) {
    return a.ch === b.ch;
  }
  return false;
}
export function equal(a, b, seen = new Map()) {
  if (eqv(a, b)) {
    return true;
  }
  if (isPair(a) && isPair(b)) {
    let partners = seen.get(a);
    if (partners !== undefined && partners.has(b)) {
      return true;
    }
    if (partners === undefined) {
      partners = new Set();
      seen.set(a, partners);
    }
    partners.add(b);
    return equal(a.car, b.car, seen) && equal(a.cdr, b.cdr, seen);
  }
  if (isString(a) && isString(b)) {
    return a.toString() === b.toString();
  }
  if (isVector(a) && isVector(b)) {
    if (a.items.length !== b.items.length) return false;
    return a.items.every((x, i) => equal(x, b.items[i], seen));
  }
  if (isBytevector(a) && isBytevector(b)) {
    if (a.bytes.length !== b.bytes.length) return false;
    return a.bytes.every((x, i) => x === b.bytes[i]);
  }
  if (a instanceof Record && b instanceof Record) {
    if (a.type !== b.type) return false;
    return a.fields.every((x, i) => equal(x, b.fields[i], seen));
  }
  return false;
}
export function hashDatum(v, equiv = "equal") {
  if (equiv === "eq" || equiv === "eqv") {
    if (isSym(v)) return `sym:${v.id}`;
    if (typeof v === "number") return `num:${v}`;
    if (isChar(v)) return `char:${v.ch}`;
    if (typeof v === "boolean") return `bool:${v}`;
    if (v === NIL) return "nil";
    return `obj:${objectId(v)}`;
  }
  return `datum:${writeDatum(v)}`;
}
const objectIds = new WeakMap();
let nextObjectId = 1;
export function objectId(v) {
  let id = objectIds.get(v);
  if (id === undefined) {
    id = nextObjectId++;
    objectIds.set(v, id);
  }
  return id;
}
const CHAR_NAMES = new Map([
  [" ", "space"], ["\n", "newline"], ["\t", "tab"], ["\r", "return"],
  ["\x07", "alarm"], ["\b", "backspace"], ["\x7f", "delete"],
  ["\x1b", "escape"], ["\0", "null"],
]);
export function charLiteral(ch) {
  const name = CHAR_NAMES.get(ch);
  if (name !== undefined) {
    return `#\\${name}`;
  }
  const cp = ch.codePointAt(0);
  if (cp < 32 || cp === 127) {
    return `#\\x${cp.toString(16)}`;
  }
  return `#\\${ch}`;
}
export function escapeString(text) {
  let out = "";
  for (const ch of text) {
    if (ch === '"') out += '\\"';
    else if (ch === "\\") out += "\\\\";
    else if (ch === "\n") out += "\\n";
    else if (ch === "\t") out += "\\t";
    else if (ch === "\r") out += "\\r";
    else if (ch === "\x07") out += "\\a";
    else if (ch === "\b") out += "\\b";
    else if (ch.codePointAt(0) < 32) out += `\\x${ch.codePointAt(0).toString(16)};`;
    else out += ch;
  }
  return out;
}
const SYMBOL_SAFE = /^[A-Za-z!$%&*+\-./:<=>?@^_~][A-Za-z0-9!$%&*+\-./:<=>?@^_~]*$/;
export function symbolLiteral(name) {
  if (name === "+" || name === "-" || name === "...") {
    return name;
  }
  if (SYMBOL_SAFE.test(name) && !/^[+-]?(\d|\.\d)/.test(name)) {
    return name;
  }
  let out = "|";
  for (const ch of name) {
    if (ch === "|") out += "\\|";
    else if (ch === "\\") out += "\\\\";
    else if (ch.codePointAt(0) < 32) out += `\\x${ch.codePointAt(0).toString(16)};`;
    else out += ch;
  }
  return out + "|";
}
export function numberLiteral(v) {
  if (typeof v === "number") {
    if (Number.isNaN(v)) return "+nan.0";
    if (v === Infinity) return "+inf.0";
    if (v === -Infinity) return "-inf.0";
    return String(v);
  }
  if (v instanceof Rational) {
    return v.den === 1n ? v.num.toString() : `${v.num}/${v.den}`;
  }
  if (v instanceof Complex) {
    const im = numberLiteral(v.im);
    const sign = im.startsWith("-") || im.startsWith("+") ? "" : "+";
    return `${numberLiteral(v.re)}${sign}${im}i`;
  }
  throw new SchemeError("not a number", [v]);
}
function collectShared(v, counts, seen) {
  if (!isPair(v) && !isVector(v) && !(v instanceof Record)) {
    return;
  }
  counts.set(v, (counts.get(v) || 0) + 1);
  if (seen.has(v)) {
    return;
  }
  seen.add(v);
  if (isPair(v)) {
    collectShared(v.car, counts, seen);
    collectShared(v.cdr, counts, seen);
  } else if (isVector(v)) {
    for (const x of v.items) collectShared(x, counts, seen);
  } else {
    for (const x of v.fields) collectShared(x, counts, seen);
  }
}
export function writeDatum(v, opts = {}) {
  const display = opts.display === true;
  const labels = new Map();
  const written = new Set();
  if (opts.shared === true) {
    const counts = new Map();
    collectShared(v, counts, new Set());
    let n = 0;
    for (const [obj, count] of counts) {
      if (count > 1) {
        labels.set(obj, n++);
      }
    }
  }
  const write = (x) => {
    if (labels.has(x)) {
      const label = labels.get(x);
      if (written.has(x)) {
        return `#${label}#`;
      }
      written.add(x);
      return `#${label}=${writePlain(x)}`;
    }
    return writePlain(x);
  };
  const writePlain = (x) => {
    if (x === NIL) return "()";
    if (x === VOID) return "#<void>";
    if (x === UNDEFINED) return "#<undefined>";
    if (x === EOF_OBJ) return "#<eof>";
    if (x === true) return "#t";
    if (x === false) return "#f";
    if (isNumberVal(x)) return numberLiteral(x);
    if (isSym(x)) return symbolLiteral(x.name);
    if (isChar(x)) return display ? x.ch : charLiteral(x.ch);
    if (isString(x)) return display ? x.toString() : `"${escapeString(x.toString())}"`;
    if (isPair(x)) {
      const parts = [];
      let cur = x;
      const localSeen = new Set();
      while (isPair(cur)) {
        if (cur !== x && labels.has(cur)) {
          parts.push(".", write(cur));
          return `(${parts.join(" ")})`;
        }
        if (localSeen.has(cur)) {
          parts.push(".", "#<circular>");
          return `(${parts.join(" ")})`;
        }
        localSeen.add(cur);
        parts.push(write(cur.car));
        cur = cur.cdr;
      }
      if (!isNil(cur)) {
        parts.push(".", write(cur));
      }
      return `(${parts.join(" ")})`;
    }
    if (isVector(x)) {
      return `#(${x.items.map(write).join(" ")})`;
    }
    if (isBytevector(x)) {
      return `#u8(${Array.from(x.bytes).join(" ")})`;
    }
    if (x instanceof Values) {
      return x.vals.map(write).join("\n");
    }
    if (x instanceof Record) {
      const inner = x.fields.map(write).join(" ");
      return inner === "" ? `#<${x.type.name}>` : `#<${x.type.name} ${inner}>`;
    }
    if (x instanceof Closure) return `#<procedure ${x.name || "lambda"}>`;
    if (x instanceof Primitive) return `#<procedure ${x.name}>`;
    if (x instanceof ContinuationProc) return "#<continuation>";
    if (x instanceof Macro) return `#<macro ${x.name}>`;
    if (x instanceof Parameter) return "#<parameter>";
    if (x instanceof Promise) return x.done ? `#<promise ${write(x.value)}>` : "#<promise pending>";
    if (x instanceof HashTable) return `#<hash-table ${x.map.size}>`;
    if (x instanceof Port) return `#<${x.kind}-port ${x.name || ""}>`.replace(" >", ">");
    if (x instanceof RecordType) return `#<record-type ${x.name}>`;
    if (x && typeof x === "object" && x.tag === "vm-closure") return `#<procedure ${x.code.name || "lambda"}>`;
    if (x && typeof x === "object" && x.tag === "environment") return "#<environment>";
    return `#<${typeName(x)}>`;
  };
  return write(v);
}
export function datumToString(v) {
  return writeDatum(v);
}
export function displayToString(v) {
  return writeDatum(v, { display: true });
}
export function singleValue(v, who = "context") {
  if (v instanceof Values) {
    if (v.vals.length === 1) return v.vals[0];
    if (v.vals.length === 0) return VOID;
    throw new SchemeError(`${who}: expected one value, got ${v.vals.length}`, v.vals);
  }
  return v;
}
export function valuesToArray(v) {
  return v instanceof Values ? v.vals.slice() : [v];
}
