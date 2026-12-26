import { kotlinException } from "./errors.mjs";

export class KDouble {
  constructor(value) { this.value = Number(value); }
  valueOf() { return this.value; }
  toString() { return formatDouble(this.value); }
}
export class KLong {
  constructor(value) { this.value = Math.trunc(Number(value)); }
  valueOf() { return this.value; }
  toString() { return String(this.value); }
}
export class KChar {
  constructor(value) { this.value = String(value)[0] ?? "\0"; }
  toString() { return this.value; }
  get code() { return this.value.charCodeAt(0); }
}
export class KList {
  constructor(items = [], mutable = false) {
    this.items = [...items];
    this.mutable = mutable;
  }
  get size() { return this.items.length; }
  toString() { return formatValue(this); }
}
export class KSet {
  constructor(items = [], mutable = false) {
    this.items = [];
    this.mutable = mutable;
    for (const item of items) this.addInternal(item);
  }
  addInternal(item) {
    if (!this.items.some((x) => kotlinEquals(x, item))) {
      this.items.push(item);
      return true;
    }
    return false;
  }
  get size() { return this.items.length; }
  toString() { return formatValue(this); }
}
export class KMap {
  constructor(entries = [], mutable = false) {
    this.entriesList = [];
    this.mutable = mutable;
    for (const [k, v] of entries) this.putInternal(k, v);
  }
  putInternal(key, value) {
    const idx = this.entriesList.findIndex(([k]) => kotlinEquals(k, key));
    if (idx >= 0) {
      const old = this.entriesList[idx][1];
      this.entriesList[idx] = [key, value];
      return old;
    }
    this.entriesList.push([key, value]);
    return null;
  }
  getInternal(key) {
    const found = this.entriesList.find(([k]) => kotlinEquals(k, key));
    return found ? found[1] : null;
  }
  hasInternal(key) {
    return this.entriesList.some(([k]) => kotlinEquals(k, key));
  }
  get size() { return this.entriesList.length; }
  toString() { return formatValue(this); }
}
export class KPair {
  constructor(first, second) { this.first = first; this.second = second; }
  toString() { return formatValue(this); }
}
export class KTriple {
  constructor(first, second, third) {
    this.first = first;
    this.second = second;
    this.third = third;
  }
  toString() { return formatValue(this); }
}
export class KRange {
  constructor(start, end, step = 1, inclusive = true, kind = "Int") {
    this.start = start;
    this.end = end;
    this.step = step;
    this.inclusive = inclusive;
    this.kind = kind;
  }
  toArray() {
    const out = [];
    const s = unwrapNumber(this.start);
    const e = unwrapNumber(this.end);
    const step = Math.abs(unwrapNumber(this.step)) || 1;
    if (s <= e) {
      for (let i = s; this.inclusive ? i <= e : i < e; i += step) out.push(wrapLike(i, this.start));
    } else {
      for (let i = s; this.inclusive ? i >= e : i > e; i -= step) out.push(wrapLike(i, this.start));
    }
    return out;
  }
  contains(value) {
    const v = unwrapNumber(value);
    const s = unwrapNumber(this.start);
    const e = unwrapNumber(this.end);
    const lo = Math.min(s, e);
    const hi = Math.max(s, e);
    if (this.inclusive) return v >= lo && v <= hi;
    return s <= e ? v >= lo && v < hi : v > lo && v <= hi;
  }
  toString() { return formatValue(this); }
}
export class KInstance {
  constructor(klass, fields = new Map()) {
    this.klass = klass;
    this.fields = fields;
  }
  get className() { return this.klass.name; }
  toString() { return formatValue(this); }
}
export class KLambda {
  constructor(params, body, env, opts = {}) {
    this.params = params;
    this.body = body;
    this.env = env;
    this.isBlock = Boolean(opts.isBlock);
    this.suspend = Boolean(opts.suspend);
    this.thisValue = opts.thisValue;
    this.receiverType = opts.receiverType ?? null;
    this.name = opts.name ?? null;
  }
  toString() { return "Function"; }
}
export class KBuiltin {
  constructor(name, fn, opts = {}) {
    this.name = name;
    this.fn = fn;
    this.suspend = Boolean(opts.suspend);
    this.receiver = opts.receiver;
    this.hasReceiver = Boolean(opts.hasReceiver);
  }
  toString() { return `Function ${this.name}`; }
}
export class KClassRef {
  constructor(name, klass = null) {
    this.name = name;
    this.klass = klass;
  }
  toString() { return `class ${this.name}`; }
}
export class KObject {
  constructor(name, fields = new Map(), methods = new Map()) {
    this.name = name;
    this.fields = fields;
    this.methods = methods;
    this.klass = { name, isObject: true };
  }
  toString() { return this.name; }
}
export class KExceptionValue {
  constructor(typeName, message) {
    this.typeName = typeName;
    this.message = message ?? null;
    this.klass = { name: typeName };
  }
  toString() {
    return this.message ? `${this.typeName}: ${this.message}` : this.typeName;
  }
}
export const UNIT = Object.freeze({ __unit: true, toString() { return "kotlin.Unit"; } });

export function isUnit(v) { return v === UNIT; }

export function unwrapNumber(v) {
  if (v instanceof KDouble) return v.value;
  if (v instanceof KLong) return v.value;
  if (v instanceof KChar) return v.code;
  if (typeof v === "number") return v;
  if (typeof v === "boolean") return v ? 1 : 0;
  return Number(v);
}
export function isDoubleValue(v) { return v instanceof KDouble; }
export function isIntegralValue(v) {
  return (typeof v === "number" && Number.isInteger(v)) || v instanceof KLong;
}
export function wrapLike(n, sample) {
  if (sample instanceof KChar) return new KChar(String.fromCharCode(n));
  if (sample instanceof KLong) return new KLong(n);
  if (sample instanceof KDouble) return new KDouble(n);
  return n;
}
export function formatDouble(n) {
  if (Number.isNaN(n)) return "NaN";
  if (n === Infinity) return "Infinity";
  if (n === -Infinity) return "-Infinity";
  if (Number.isInteger(n) && Math.abs(n) < 1e16) return `${n}.0`;
  return String(n);
}

export function typeNameOf(v) {
  if (v === null || v === undefined) return "Nothing?";
  if (v === UNIT) return "Unit";
  if (typeof v === "boolean") return "Boolean";
  if (typeof v === "string") return "String";
  if (v instanceof KDouble) return "Double";
  if (v instanceof KLong) return "Long";
  if (v instanceof KChar) return "Char";
  if (typeof v === "number") return "Int";
  if (v instanceof KList) return v.mutable ? "MutableList" : "List";
  if (v instanceof KSet) return v.mutable ? "MutableSet" : "Set";
  if (v instanceof KMap) return v.mutable ? "MutableMap" : "Map";
  if (v instanceof KPair) return "Pair";
  if (v instanceof KTriple) return "Triple";
  if (v instanceof KRange) return `${v.kind}Range`;
  if (v instanceof KInstance) return v.className;
  if (v instanceof KObject) return v.name;
  if (v instanceof KExceptionValue) return v.typeName;
  if (v instanceof KLambda || v instanceof KBuiltin) return "Function";
  if (v && v.__kotlinType) return v.__kotlinType;
  if (v && v.constructor && v.constructor.name) return v.constructor.name;
  return "Any";
}

export function formatValue(v, seen = new Set()) {
  if (v === null || v === undefined) return "null";
  if (v === UNIT) return "kotlin.Unit";
  if (typeof v === "string") return v;
  if (typeof v === "boolean") return v ? "true" : "false";
  if (v instanceof KDouble) return formatDouble(v.value);
  if (v instanceof KLong) return String(v.value);
  if (v instanceof KChar) return v.value;
  if (typeof v === "number") return String(v);
  if (seen.has(v)) return "[...]";
  if (v instanceof KList) {
    seen.add(v);
    const inner = v.items.map((x) => formatValue(x, seen)).join(", ");
    seen.delete(v);
    return `[${inner}]`;
  }
  if (v instanceof KSet) {
    seen.add(v);
    const inner = v.items.map((x) => formatValue(x, seen)).join(", ");
    seen.delete(v);
    return `[${inner}]`;
  }
  if (v instanceof KMap) {
    seen.add(v);
    const inner = v.entriesList.map(([k, val]) => `${formatValue(k, seen)}=${formatValue(val, seen)}`).join(", ");
    seen.delete(v);
    return `{${inner}}`;
  }
  if (v instanceof KPair) return `(${formatValue(v.first, seen)}, ${formatValue(v.second, seen)})`;
  if (v instanceof KTriple) {
    return `(${formatValue(v.first, seen)}, ${formatValue(v.second, seen)}, ${formatValue(v.third, seen)})`;
  }
  if (v instanceof KRange) {
    const arrow = unwrapNumber(v.start) <= unwrapNumber(v.end) ? ".." : " downTo ";
    const base = `${formatValue(v.start)}${arrow}${formatValue(v.end)}`;
    return Math.abs(unwrapNumber(v.step)) !== 1 ? `${base} step ${formatValue(v.step)}` : base;
  }
  if (v instanceof KInstance) {
    if (v.klass.data) {
      seen.add(v);
      const parts = [];
      for (const p of v.klass.primaryParams ?? []) {
        if (p.property) parts.push(`${p.name}=${formatValue(v.fields.get(p.name), seen)}`);
      }
      seen.delete(v);
      return `${v.className}(${parts.join(", ")})`;
    }
    return `${v.className}@${kotlinHash(v).toString(16)}`;
  }
  if (v instanceof KExceptionValue) return v.toString();
  if (v instanceof KObject) return v.name;
  if (v && typeof v.kotlinToString === "function") return v.kotlinToString();
  if (v && typeof v.toString === "function" && v.toString !== Object.prototype.toString) return v.toString();
  return String(v);
}

export function kotlinEquals(a, b) {
  if (a === b) return true;
  if (a === null || a === undefined || b === null || b === undefined) return false;
  if (a instanceof KDouble || b instanceof KDouble) {
    return isNumericValue(a) && isNumericValue(b) && unwrapNumber(a) === unwrapNumber(b);
  }
  if (a instanceof KLong || b instanceof KLong) {
    return isNumericValue(a) && isNumericValue(b) && unwrapNumber(a) === unwrapNumber(b);
  }
  if (a instanceof KChar || b instanceof KChar) {
    return a instanceof KChar && b instanceof KChar && a.value === b.value;
  }
  if (a instanceof KList && b instanceof KList) {
    return a.items.length === b.items.length && a.items.every((x, i) => kotlinEquals(x, b.items[i]));
  }
  if (a instanceof KSet && b instanceof KSet) {
    return a.items.length === b.items.length && a.items.every((x) => b.items.some((y) => kotlinEquals(x, y)));
  }
  if (a instanceof KMap && b instanceof KMap) {
    if (a.size !== b.size) return false;
    return a.entriesList.every(([k, v]) => b.hasInternal(k) && kotlinEquals(v, b.getInternal(k)));
  }
  if (a instanceof KPair && b instanceof KPair) {
    return kotlinEquals(a.first, b.first) && kotlinEquals(a.second, b.second);
  }
  if (a instanceof KTriple && b instanceof KTriple) {
    return kotlinEquals(a.first, b.first) && kotlinEquals(a.second, b.second) && kotlinEquals(a.third, b.third);
  }
  if (a instanceof KRange && b instanceof KRange) {
    return kotlinEquals(a.start, b.start) && kotlinEquals(a.end, b.end) && a.inclusive === b.inclusive;
  }
  if (a instanceof KInstance && b instanceof KInstance) {
    if (a.klass !== b.klass) return false;
    if (!a.klass.data) return false;
    for (const p of a.klass.primaryParams ?? []) {
      if (p.property && !kotlinEquals(a.fields.get(p.name), b.fields.get(p.name))) return false;
    }
    return true;
  }
  return false;
}

export function isNumericValue(v) {
  return typeof v === "number" || v instanceof KDouble || v instanceof KLong;
}

export function kotlinHash(v) {
  if (v === null || v === undefined) return 0;
  if (typeof v === "boolean") return v ? 1231 : 1237;
  if (typeof v === "number") return Math.trunc(v) | 0;
  if (v instanceof KDouble) return Math.trunc(v.value) | 0;
  if (v instanceof KLong) return v.value | 0;
  if (v instanceof KChar) return v.code;
  if (typeof v === "string") {
    let h = 0;
    for (let i = 0; i < v.length; i++) h = (Math.imul(31, h) + v.charCodeAt(i)) | 0;
    return h;
  }
  if (v instanceof KList) {
    let h = 1;
    for (const x of v.items) h = (Math.imul(31, h) + kotlinHash(x)) | 0;
    return h;
  }
  if (v instanceof KSet) {
    let h = 0;
    for (const x of v.items) h = (h + kotlinHash(x)) | 0;
    return h;
  }
  if (v instanceof KMap) {
    let h = 0;
    for (const [k, val] of v.entriesList) h = (h + (kotlinHash(k) ^ kotlinHash(val))) | 0;
    return h;
  }
  if (v instanceof KPair) return (Math.imul(31, kotlinHash(v.first)) + kotlinHash(v.second)) | 0;
  if (v instanceof KInstance && v.klass.data) {
    let h = 0;
    for (const p of v.klass.primaryParams ?? []) {
      if (p.property) h = (Math.imul(31, h) + kotlinHash(v.fields.get(p.name))) | 0;
    }
    return h;
  }
  let h = 0;
  const s = formatValue(v);
  for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0;
  return h;
}

export function compareValues(a, b, pos = null) {
  if (a instanceof KChar && b instanceof KChar) return a.code - b.code;
  if (isNumericValue(a) && isNumericValue(b)) {
    const d = unwrapNumber(a) - unwrapNumber(b);
    return d < 0 ? -1 : d > 0 ? 1 : 0;
  }
  if (typeof a === "string" && typeof b === "string") return a < b ? -1 : a > b ? 1 : 0;
  if (typeof a === "boolean" && typeof b === "boolean") return (a ? 1 : 0) - (b ? 1 : 0);
  throw kotlinException("ClassCastException", `Cannot compare ${typeNameOf(a)} with ${typeNameOf(b)}`, pos);
}

export function truthy(v, pos = null) {
  if (typeof v === "boolean") return v;
  throw kotlinException("ClassCastException", `Condition must be Boolean, got ${typeNameOf(v)}`, pos);
}

export function iterableItems(v, pos = null) {
  if (v instanceof KList) return [...v.items];
  if (v instanceof KSet) return [...v.items];
  if (v instanceof KMap) return v.entriesList.map(([k, val]) => new KPair(k, val));
  if (v instanceof KRange) return v.toArray();
  if (typeof v === "string") return [...v].map((c) => new KChar(c));
  if (v && Array.isArray(v.__items)) return [...v.__items];
  throw kotlinException("ClassCastException", `${typeNameOf(v)} is not iterable`, pos);
}

export function isIterableValue(v) {
  return v instanceof KList || v instanceof KSet || v instanceof KMap ||
    v instanceof KRange || typeof v === "string";
}
