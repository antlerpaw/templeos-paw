// PawPHP value model: PHP values, ordered associative arrays, references,
// loose typing / comparison rules, casting and printing.
export class Ref {
  constructor(value = null) {
    this.value = value;
    this.isRef = true;
  }
  get() {
    return this.value;
  }
  set(value) {
    this.value = value;
    return value;
  }
}
export function isRef(v) {
  return v instanceof Ref;
}
export function deref(v) {
  let cur = v;
  while (cur instanceof Ref) {
    cur = cur.value;
  }
  return cur;
}
export class PhpArray {
  constructor() {
    this.map = new Map();
    this.nextIndex = 0;
  }
  static fromEntries(entries) {
    const arr = new PhpArray();
    for (const [k, v] of entries) {
      if (k === null || k === undefined) arr.append(v);
      else arr.set(k, v);
    }
    return arr;
  }
  static fromList(list) {
    const arr = new PhpArray();
    for (const v of list) arr.append(v);
    return arr;
  }
  normalizeKey(key) {
    return normalizeArrayKey(key);
  }
  append(value) {
    const key = this.nextIndex;
    this.map.set(key, value);
    this.nextIndex = key + 1;
    return key;
  }
  set(key, value) {
    const k = normalizeArrayKey(key);
    this.map.set(k, value);
    if (typeof k === "number" && k >= this.nextIndex) {
      this.nextIndex = k + 1;
    }
    return value;
  }
  get(key) {
    const k = normalizeArrayKey(key);
    if (!this.map.has(k)) return null;
    return deref(this.map.get(k));
  }
  getRaw(key) {
    const k = normalizeArrayKey(key);
    return this.map.get(k);
  }
  has(key) {
    return this.map.has(normalizeArrayKey(key));
  }
  isset(key) {
    const k = normalizeArrayKey(key);
    return this.map.has(k) && deref(this.map.get(k)) !== null;
  }
  delete(key) {
    return this.map.delete(normalizeArrayKey(key));
  }
  clear() {
    this.map.clear();
    this.nextIndex = 0;
  }
  count() {
    return this.map.size;
  }
  get size() {
    return this.map.size;
  }
  keys() {
    return [...this.map.keys()];
  }
  values() {
    return [...this.map.values()].map((v) => deref(v));
  }
  entries() {
    return [...this.map.entries()].map(([k, v]) => [k, deref(v)]);
  }
  rawEntries() {
    return [...this.map.entries()];
  }
  firstKey() {
    for (const k of this.map.keys()) return k;
    return null;
  }
  lastKey() {
    let last = null;
    for (const k of this.map.keys()) last = k;
    return last;
  }
  clone() {
    const copy = new PhpArray();
    copy.nextIndex = this.nextIndex;
    for (const [k, v] of this.map) {
      if (v instanceof Ref) {
        copy.map.set(k, v);
      } else {
        copy.map.set(k, cloneValue(v));
      }
    }
    return copy;
  }
  isList() {
    let expected = 0;
    for (const k of this.map.keys()) {
      if (k !== expected) return false;
      expected += 1;
    }
    return true;
  }
  reindex() {
    const vals = this.values();
    this.clear();
    for (const v of vals) this.append(v);
    return this;
  }
  sortBy(compare, preserveKeys) {
    const entries = this.entries();
    entries.sort((a, b) => compare(a[1], b[1], a[0], b[0]));
    this.clear();
    for (const [k, v] of entries) {
      if (preserveKeys) this.set(k, v);
      else this.append(v);
    }
    return this;
  }
  sortKeys(compare) {
    const entries = this.entries();
    entries.sort((a, b) => compare(a[0], b[0]));
    this.clear();
    for (const [k, v] of entries) this.set(k, v);
    return this;
  }
  [Symbol.iterator]() {
    return this.entries()[Symbol.iterator]();
  }
}
export class PhpObject {
  constructor(className, classDef = null) {
    this.className = className;
    this.classDef = classDef;
    this.props = new Map();
    this.id = PhpObject.nextId++;
  }
  getProp(name) {
    if (!this.props.has(name)) return null;
    return deref(this.props.get(name));
  }
  hasProp(name) {
    return this.props.has(name);
  }
  setProp(name, value) {
    this.props.set(name, value);
    return value;
  }
  deleteProp(name) {
    return this.props.delete(name);
  }
  propEntries() {
    return [...this.props.entries()].map(([k, v]) => [k, deref(v)]);
  }
  cloneShallow() {
    const copy = new PhpObject(this.className, this.classDef);
    for (const [k, v] of this.props) {
      copy.props.set(k, v instanceof Ref ? v : cloneValue(v));
    }
    return copy;
  }
}
PhpObject.nextId = 1;
export class PhpClosure {
  constructor(opts) {
    this.params = opts.params || [];
    this.body = opts.body || null;
    this.exprBody = opts.exprBody || null;
    this.captured = opts.captured || new Map();
    this.thisObj = opts.thisObj || null;
    this.classScope = opts.classScope || null;
    this.isStatic = Boolean(opts.isStatic);
    this.returnType = opts.returnType || null;
    this.name = opts.name || "{closure}";
    this.declLine = opts.line || 0;
  }
}
export class PhpGenerator {
  constructor(iterator) {
    this.iterator = iterator;
    this.started = false;
    this.finished = false;
    this.currentValue = null;
    this.currentKey = null;
    this.returnValue = null;
    this.autoKey = 0;
    this.sentValue = undefined;
    this.hasSent = false;
  }
  advance(sendValue, hasSend) {
    if (this.finished) return false;
    let step;
    if (hasSend && this.started) {
      step = this.iterator.next(sendValue);
    } else {
      step = this.iterator.next();
    }
    this.started = true;
    if (step.done) {
      this.finished = true;
      this.returnValue = step.value === undefined ? null : step.value;
      this.currentValue = null;
      this.currentKey = null;
      return false;
    }
    const yielded = step.value;
    if (yielded && yielded.__pawYield === true) {
      this.currentValue = yielded.value;
      if (yielded.key === undefined || yielded.key === null) {
        if (yielded.hasKey) {
          this.currentKey = yielded.key;
        } else {
          this.currentKey = this.autoKey;
          this.autoKey += 1;
        }
      } else {
        this.currentKey = yielded.key;
        if (typeof yielded.key === "number" && yielded.key >= this.autoKey) {
          this.autoKey = yielded.key + 1;
        }
      }
    } else {
      this.currentValue = yielded;
      this.currentKey = this.autoKey;
      this.autoKey += 1;
    }
    return true;
  }
  valid() {
    if (this.finished) return false;
    if (!this.started) return this.advance(undefined, false);
    return true;
  }
  current() {
    if (!this.started) this.advance(undefined, false);
    return this.finished ? null : this.currentValue;
  }
  key() {
    if (!this.started) this.advance(undefined, false);
    return this.finished ? null : this.currentKey;
  }
  next() {
    return this.advance(undefined, false);
  }
  send(value) {
    if (!this.started) {
      this.advance(undefined, false);
      if (this.finished) return null;
    }
    const ok = this.advance(value, true);
    return ok ? this.currentValue : null;
  }
  getReturn() {
    while (!this.finished) this.advance(undefined, false);
    return this.returnValue;
  }
  rewind() {
    if (!this.started) this.advance(undefined, false);
  }
}
export function normalizeArrayKey(key) {
  const k = deref(key);
  if (typeof k === "number") {
    return Math.trunc(k);
  }
  if (typeof k === "boolean") {
    return k ? 1 : 0;
  }
  if (k === null) {
    return "";
  }
  if (typeof k === "string") {
    if (/^-?(0|[1-9][0-9]*)$/.test(k)) {
      const n = Number(k);
      if (Number.isSafeInteger(n)) return n;
    }
    return k;
  }
  throw new Error("Illegal offset type");
}
export function cloneValue(v) {
  const value = deref(v);
  if (value instanceof PhpArray) return value.clone();
  return value;
}
export function copyForAssignment(v) {
  return cloneValue(v);
}
export function phpType(v) {
  const value = deref(v);
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "boolean") return "boolean";
  if (typeof value === "number") {
    return Number.isInteger(value) ? "integer" : "double";
  }
  if (typeof value === "string") return "string";
  if (value instanceof PhpArray) return "array";
  if (value instanceof PhpObject) return "object";
  if (value instanceof PhpClosure) return "object";
  if (value instanceof PhpGenerator) return "object";
  return typeof value;
}
export function typeNameForError(v) {
  const value = deref(v);
  if (value === null || value === undefined) return "null";
  if (typeof value === "boolean") return "bool";
  if (typeof value === "number") return Number.isInteger(value) ? "int" : "float";
  if (typeof value === "string") return "string";
  if (value instanceof PhpArray) return "array";
  if (value instanceof PhpObject) return value.className;
  if (value instanceof PhpClosure) return "Closure";
  if (value instanceof PhpGenerator) return "Generator";
  return typeof value;
}
export function isTruthy(v) {
  const value = deref(v);
  if (value === null || value === undefined) return false;
  if (value === false) return false;
  if (value === 0) return false;
  if (value === "") return false;
  if (value === "0") return false;
  if (value instanceof PhpArray && value.count() === 0) return false;
  return true;
}
export function isEmptyValue(v) {
  return !isTruthy(v);
}
export function isNumericString(s) {
  if (typeof s !== "string") return false;
  return /^[ \t\r\n]*[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?[ \t\r\n]*$/.test(s);
}
export function leadingNumeric(s) {
  const m = /^[ \t\r\n]*[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(String(s));
  if (!m) return null;
  return Number(m[0]);
}
export function toNumber(v) {
  const value = deref(v);
  if (typeof value === "number") return value;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (value === null || value === undefined) return 0;
  if (typeof value === "string") {
    if (isNumericString(value)) return Number(value.trim());
    const lead = leadingNumeric(value);
    return lead === null ? 0 : lead;
  }
  if (value instanceof PhpArray) return value.count() > 0 ? 1 : 0;
  if (value instanceof PhpObject) return 1;
  return 0;
}
export function toInt(v) {
  const n = toNumber(v);
  if (Number.isNaN(n)) return 0;
  if (!Number.isFinite(n)) return n > 0 ? Number.MAX_SAFE_INTEGER : -Number.MAX_SAFE_INTEGER;
  return Math.trunc(n);
}
export function formatFloat(n) {
  if (Number.isNaN(n)) return "NAN";
  if (n === Infinity) return "INF";
  if (n === -Infinity) return "-INF";
  if (Object.is(n, -0)) return "-0";
  if (Number.isInteger(n) && Math.abs(n) < 1e15) {
    return String(n);
  }
  let s = String(n);
  return s;
}
export function toPhpString(v, interp = null) {
  const value = deref(v);
  if (value === null || value === undefined) return "";
  if (value === true) return "1";
  if (value === false) return "";
  if (typeof value === "number") return formatFloat(value);
  if (typeof value === "string") return value;
  if (value instanceof PhpArray) {
    if (interp) interp.warn("Array to string conversion");
    return "Array";
  }
  if (value instanceof PhpObject) {
    if (interp) {
      const s = interp.tryToString(value);
      if (s !== null) return s;
    }
    throw new Error(`Object of class ${value.className} could not be converted to string`);
  }
  if (value instanceof PhpClosure) return "Closure";
  if (value instanceof PhpGenerator) return "Generator";
  return String(value);
}
export function toBool(v) {
  return isTruthy(v);
}
export function castValue(v, type, interp = null) {
  const value = deref(v);
  switch (type) {
    case "int":
    case "integer":
      return toInt(value);
    case "float":
    case "double":
    case "real":
      return toNumber(value);
    case "string":
      return toPhpString(value, interp);
    case "bool":
    case "boolean":
      return isTruthy(value);
    case "array": {
      if (value instanceof PhpArray) return value.clone();
      const arr = new PhpArray();
      if (value === null || value === undefined) return arr;
      if (value instanceof PhpObject) {
        for (const [k, val] of value.propEntries()) arr.set(k, val);
        return arr;
      }
      arr.append(value);
      return arr;
    }
    case "object": {
      if (value instanceof PhpObject) return value;
      const obj = new PhpObject("stdClass");
      if (value instanceof PhpArray) {
        for (const [k, val] of value.entries()) obj.setProp(String(k), val);
      } else if (value !== null && value !== undefined) {
        obj.setProp("scalar", value);
      }
      return obj;
    }
    case "unset":
      return null;
    default:
      return value;
  }
}
export function strictEqual(a, b) {
  const x = deref(a);
  const y = deref(b);
  if (x instanceof PhpArray && y instanceof PhpArray) {
    const xe = x.entries();
    const ye = y.entries();
    if (xe.length !== ye.length) return false;
    for (let i = 0; i < xe.length; i++) {
      if (xe[i][0] !== ye[i][0]) return false;
      if (!strictEqual(xe[i][1], ye[i][1])) return false;
    }
    return true;
  }
  if (x instanceof PhpObject || y instanceof PhpObject) return x === y;
  if (typeof x !== typeof y) {
    if (x === null || y === null) return false;
    return false;
  }
  return x === y;
}
export function looseEqual(a, b) {
  return compareLoose(a, b) === 0;
}
export function compareLoose(a, b) {
  const x = deref(a);
  const y = deref(b);
  if (x === null || x === undefined) {
    if (y === null || y === undefined) return 0;
    if (typeof y === "boolean") return compareLoose(false, y);
    if (typeof y === "number") return compareLoose(0, y);
    if (typeof y === "string") return compareLoose("", y);
    if (y instanceof PhpArray) return y.count() === 0 ? 0 : -1;
    return -1;
  }
  if (y === null || y === undefined) {
    return -compareLoose(y, x);
  }
  if (typeof x === "boolean" || typeof y === "boolean") {
    const xb = isTruthy(x);
    const yb = isTruthy(y);
    if (xb === yb) return 0;
    return xb ? 1 : -1;
  }
  if (x instanceof PhpArray && y instanceof PhpArray) {
    if (x.count() !== y.count()) return x.count() < y.count() ? -1 : 1;
    for (const [k, v] of x.entries()) {
      if (!y.has(k)) return 1;
      const c = compareLoose(v, y.get(k));
      if (c !== 0) return c;
    }
    return 0;
  }
  if (x instanceof PhpArray) return 1;
  if (y instanceof PhpArray) return -1;
  if (x instanceof PhpObject && y instanceof PhpObject) {
    if (x === y) return 0;
    if (x.className !== y.className) return x.className < y.className ? -1 : 1;
    const xe = x.propEntries();
    const ye = y.propEntries();
    if (xe.length !== ye.length) return xe.length < ye.length ? -1 : 1;
    for (const [k, v] of xe) {
      if (!y.hasProp(k)) return 1;
      const c = compareLoose(v, y.getProp(k));
      if (c !== 0) return c;
    }
    return 0;
  }
  if (x instanceof PhpObject) return 1;
  if (y instanceof PhpObject) return -1;
  if (typeof x === "number" && typeof y === "string") {
    if (isNumericString(y)) return compareNumbers(x, Number(y.trim()));
    return compareStrings(formatFloat(x), y);
  }
  if (typeof x === "string" && typeof y === "number") {
    return -compareLoose(y, x);
  }
  if (typeof x === "string" && typeof y === "string") {
    if (isNumericString(x) && isNumericString(y)) {
      return compareNumbers(Number(x.trim()), Number(y.trim()));
    }
    return compareStrings(x, y);
  }
  if (typeof x === "number" && typeof y === "number") {
    return compareNumbers(x, y);
  }
  return compareStrings(String(x), String(y));
}
export function compareNumbers(a, b) {
  if (Number.isNaN(a) || Number.isNaN(b)) return 1;
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}
export function compareStrings(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}
export function spaceship(a, b) {
  const x = deref(a);
  const y = deref(b);
  if (typeof x === "number" && typeof y === "number") {
    if (Number.isNaN(x) || Number.isNaN(y)) return 1;
  }
  return compareLoose(x, y);
}
export function phpAdd(a, b, interp = null) {
  const x = deref(a);
  const y = deref(b);
  if (x instanceof PhpArray && y instanceof PhpArray) {
    const result = x.clone();
    for (const [k, v] of y.entries()) {
      if (!result.has(k)) result.set(k, cloneValue(v));
    }
    return result;
  }
  return toNumber(x) + toNumber(y);
}
export function phpConcat(a, b, interp = null) {
  return toPhpString(a, interp) + toPhpString(b, interp);
}
export function incrementValue(v) {
  const value = deref(v);
  if (typeof value === "number") return value + 1;
  if (value === null || value === undefined) return 1;
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    if (isNumericString(value)) return Number(value.trim()) + 1;
    return incrementString(value);
  }
  return value;
}
export function decrementValue(v) {
  const value = deref(v);
  if (typeof value === "number") return value - 1;
  if (value === null || value === undefined) return null;
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    if (isNumericString(value)) return Number(value.trim()) - 1;
    return value;
  }
  return value;
}
export function incrementString(s) {
  if (s === "") return "1";
  const chars = [...s];
  let i = chars.length - 1;
  let carry = true;
  while (i >= 0 && carry) {
    const c = chars[i];
    if (c >= "0" && c <= "8") {
      chars[i] = String(Number(c) + 1);
      carry = false;
    } else if (c === "9") {
      chars[i] = "0";
      i -= 1;
    } else if (c >= "a" && c <= "y") {
      chars[i] = String.fromCharCode(c.charCodeAt(0) + 1);
      carry = false;
    } else if (c === "z") {
      chars[i] = "a";
      i -= 1;
    } else if (c >= "A" && c <= "Y") {
      chars[i] = String.fromCharCode(c.charCodeAt(0) + 1);
      carry = false;
    } else if (c === "Z") {
      chars[i] = "A";
      i -= 1;
    } else {
      carry = false;
    }
  }
  if (carry) {
    const first = s[0];
    if (first >= "0" && first <= "9") return "1" + chars.join("");
    if (first >= "a" && first <= "z") return "a" + chars.join("");
    if (first >= "A" && first <= "Z") return "A" + chars.join("");
  }
  return chars.join("");
}
export function varDump(v, indent = 0, seen = new Set()) {
  const value = deref(v);
  const pad = "  ".repeat(indent);
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "boolean") return `bool(${value ? "true" : "false"})`;
  if (typeof value === "number") {
    if (Number.isInteger(value)) return `int(${value})`;
    return `float(${formatFloat(value)})`;
  }
  if (typeof value === "string") {
    return `string(${[...value].length}) "${value}"`;
  }
  if (value instanceof PhpArray) {
    if (seen.has(value)) return "*RECURSION*";
    seen.add(value);
    const lines = [`array(${value.count()}) {`];
    for (const [k, val] of value.entries()) {
      const keyStr = typeof k === "number" ? `[${k}]` : `["${k}"]`;
      lines.push(`${pad}  ${keyStr}=>`);
      lines.push(`${pad}  ${varDump(val, indent + 1, seen)}`);
    }
    lines.push(`${pad}}`);
    seen.delete(value);
    return lines.join("\n");
  }
  if (value instanceof PhpObject) {
    if (seen.has(value)) return "*RECURSION*";
    seen.add(value);
    const entries = value.propEntries();
    const lines = [`object(${value.className})#${value.id} (${entries.length}) {`];
    for (const [k, val] of entries) {
      lines.push(`${pad}  ["${k}"]=>`);
      lines.push(`${pad}  ${varDump(val, indent + 1, seen)}`);
    }
    lines.push(`${pad}}`);
    seen.delete(value);
    return lines.join("\n");
  }
  if (value instanceof PhpClosure) return "object(Closure)#0 (0) {\n}";
  if (value instanceof PhpGenerator) return "object(Generator)#0 (0) {\n}";
  return String(value);
}
export function printR(v, indent = 0, seen = new Set()) {
  const value = deref(v);
  const pad = "    ".repeat(indent);
  if (value === null || value === undefined) return "";
  if (value === true) return "1";
  if (value === false) return "";
  if (typeof value === "number") return formatFloat(value);
  if (typeof value === "string") return value;
  if (value instanceof PhpArray) {
    if (seen.has(value)) return "Array\n *RECURSION*";
    seen.add(value);
    const lines = ["Array", `${pad}(`];
    for (const [k, val] of value.entries()) {
      const inner = printR(val, indent + 2, seen);
      if (val instanceof PhpArray || val instanceof PhpObject) {
        lines.push(`${pad}    [${k}] => ${inner.split("\n").join("\n" + pad + "    ")}`);
      } else {
        lines.push(`${pad}    [${k}] => ${inner}`);
      }
    }
    lines.push(`${pad})`);
    seen.delete(value);
    return lines.join("\n");
  }
  if (value instanceof PhpObject) {
    if (seen.has(value)) return `${value.className} Object\n *RECURSION*`;
    seen.add(value);
    const lines = [`${value.className} Object`, `${pad}(`];
    for (const [k, val] of value.propEntries()) {
      lines.push(`${pad}    [${k}] => ${printR(val, indent + 2, seen)}`);
    }
    lines.push(`${pad})`);
    seen.delete(value);
    return lines.join("\n");
  }
  return toPhpString(value);
}
export function varExport(v, indent = 0) {
  const value = deref(v);
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return formatFloat(value);
  if (typeof value === "string") {
    return "'" + value.replace(/\\/g, "\\\\").replace(/'/g, "\\'") + "'";
  }
  if (value instanceof PhpArray) {
    if (value.count() === 0) return "array (\n)";
    const pad = "  ".repeat(indent + 1);
    const lines = ["array ("];
    for (const [k, val] of value.entries()) {
      const keyStr = typeof k === "number" ? String(k) : varExport(k);
      lines.push(`${pad}${keyStr} => ${varExport(val, indent + 1)},`);
    }
    lines.push(`${"  ".repeat(indent)})`);
    return lines.join("\n");
  }
  if (value instanceof PhpObject) {
    return `${value.className}::__set_state(array())`;
  }
  return "NULL";
}
export function serializeValue(v, seen = new Map()) {
  const value = deref(v);
  if (value === null || value === undefined) return "N;";
  if (typeof value === "boolean") return `b:${value ? 1 : 0};`;
  if (typeof value === "number") {
    if (Number.isInteger(value)) return `i:${value};`;
    return `d:${formatFloat(value)};`;
  }
  if (typeof value === "string") {
    const bytes = new TextEncoder().encode(value).length;
    return `s:${bytes}:"${value}";`;
  }
  if (value instanceof PhpArray) {
    let out = `a:${value.count()}:{`;
    for (const [k, val] of value.entries()) {
      out += serializeValue(k, seen);
      out += serializeValue(val, seen);
    }
    out += "}";
    return out;
  }
  if (value instanceof PhpObject) {
    const entries = value.propEntries();
    let out = `O:${value.className.length}:"${value.className}":${entries.length}:{`;
    for (const [k, val] of entries) {
      out += serializeValue(k, seen);
      out += serializeValue(val, seen);
    }
    out += "}";
    return out;
  }
  return "N;";
}
export function unserializeValue(text) {
  let pos = 0;
  const src = String(text);
  function expect(ch) {
    if (src[pos] !== ch) throw new Error(`unserialize: expected ${ch} at ${pos}`);
    pos += 1;
  }
  function readUntil(ch) {
    const idx = src.indexOf(ch, pos);
    if (idx < 0) throw new Error("unserialize: unexpected end");
    const out = src.slice(pos, idx);
    pos = idx + 1;
    return out;
  }
  function parse() {
    const kind = src[pos];
    pos += 1;
    if (kind === "N") {
      expect(";");
      return null;
    }
    expect(":");
    if (kind === "b") {
      const v = readUntil(";");
      return v === "1";
    }
    if (kind === "i") {
      return parseInt(readUntil(";"), 10);
    }
    if (kind === "d") {
      const v = readUntil(";");
      if (v === "INF") return Infinity;
      if (v === "-INF") return -Infinity;
      if (v === "NAN") return NaN;
      return Number(v);
    }
    if (kind === "s") {
      const len = parseInt(readUntil(":"), 10);
      expect('"');
      let bytes = 0;
      let out = "";
      const encoder = new TextEncoder();
      while (bytes < len && pos < src.length) {
        const ch = src[pos];
        bytes += encoder.encode(ch).length;
        out += ch;
        pos += 1;
      }
      expect('"');
      expect(";");
      return out;
    }
    if (kind === "a") {
      const count = parseInt(readUntil(":"), 10);
      expect("{");
      const arr = new PhpArray();
      for (let i = 0; i < count; i++) {
        const k = parse();
        const val = parse();
        arr.set(k, val);
      }
      expect("}");
      return arr;
    }
    if (kind === "O") {
      const nameLen = parseInt(readUntil(":"), 10);
      expect('"');
      const className = src.slice(pos, pos + nameLen);
      pos += nameLen;
      expect('"');
      expect(":");
      const count = parseInt(readUntil(":"), 10);
      expect("{");
      const obj = new PhpObject(className);
      for (let i = 0; i < count; i++) {
        const k = parse();
        const val = parse();
        obj.setProp(String(k).replace(/^\0.*\0/, ""), val);
      }
      expect("}");
      return obj;
    }
    throw new Error(`unserialize: unknown type ${kind}`);
  }
  const result = parse();
  return result;
}
export function phpToJs(v) {
  const value = deref(v);
  if (value instanceof PhpArray) {
    if (value.isList()) return value.values().map(phpToJs);
    const obj = {};
    for (const [k, val] of value.entries()) obj[String(k)] = phpToJs(val);
    return obj;
  }
  if (value instanceof PhpObject) {
    const obj = {};
    for (const [k, val] of value.propEntries()) obj[k] = phpToJs(val);
    return obj;
  }
  return value === undefined ? null : value;
}
export function jsToPhp(v) {
  if (v === null || v === undefined) return null;
  if (Array.isArray(v)) {
    const arr = new PhpArray();
    for (const item of v) arr.append(jsToPhp(item));
    return arr;
  }
  if (typeof v === "object") {
    if (v instanceof PhpArray || v instanceof PhpObject) return v;
    const arr = new PhpArray();
    for (const [k, val] of Object.entries(v)) arr.set(k, jsToPhp(val));
    return arr;
  }
  return v;
}
export function jsonEncodeValue(v, pretty = false) {
  const js = phpToJs(v);
  if (pretty) return JSON.stringify(js, null, 4);
  const out = JSON.stringify(js);
  return out === undefined ? "null" : out;
}
