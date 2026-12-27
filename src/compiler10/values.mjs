let nextObjectId = 1000;
export function allocObjectId() {
  nextObjectId += 2;
  return nextObjectId;
}
export class PawSymbol {
  constructor(name) {
    this.name = String(name);
    this.objectId = allocObjectId();
    this.frozen = true;
    this.ivars = new Map();
    this.singletonClass = null;
    this.klass = null;
  }
  toString() {
    return this.name;
  }
}
const symbolTable = new Map();
export function internSymbol(name) {
  const key = String(name);
  let found = symbolTable.get(key);
  if (!found) {
    found = new PawSymbol(key);
    symbolTable.set(key, found);
  }
  return found;
}
export function allSymbols() {
  return Array.from(symbolTable.values());
}
export class PawFloat {
  constructor(value = 0) {
    this.value = Number(value);
    this.objectId = allocObjectId();
    this.frozen = true;
    this.ivars = new Map();
    this.singletonClass = null;
    this.klass = null;
  }
  toString() {
    return String(this.value);
  }
  valueOf() {
    return this.value;
  }
}
export function isFloatObject(value) {
  return value instanceof PawFloat;
}
export function unwrapNumber(value) {
  if (value instanceof PawFloat) return value.value;
  if (typeof value === "number") return value;
  return null;
}
export function wrapFloat(value) {
  return new PawFloat(value);
}
export class PawString {
  constructor(value = "") {
    this.value = String(value);
    this.objectId = allocObjectId();
    this.frozen = false;
    this.ivars = new Map();
    this.singletonClass = null;
    this.klass = null;
  }
  toString() {
    return this.value;
  }
}
export class PawArray {
  constructor(items = []) {
    this.items = items;
    this.objectId = allocObjectId();
    this.frozen = false;
    this.ivars = new Map();
    this.singletonClass = null;
    this.klass = null;
  }
}
export class PawHash {
  constructor() {
    this.entries = new Map();
    this.defaultValue = null;
    this.defaultProc = null;
    this.compareByIdentity = false;
    this.objectId = allocObjectId();
    this.frozen = false;
    this.ivars = new Map();
    this.singletonClass = null;
    this.klass = null;
  }
  set(key, value) {
    const encoded = this.compareByIdentity ? identityKey(key) : hashKey(key);
    const existing = this.entries.get(encoded);
    if (existing) {
      existing.value = value;
    } else {
      this.entries.set(encoded, { key, value });
    }
    return value;
  }
  getEntry(key) {
    const encoded = this.compareByIdentity ? identityKey(key) : hashKey(key);
    return this.entries.get(encoded) || null;
  }
  has(key) {
    return this.getEntry(key) !== null;
  }
  delete(key) {
    const encoded = this.compareByIdentity ? identityKey(key) : hashKey(key);
    const entry = this.entries.get(encoded);
    if (!entry) {
      return null;
    }
    this.entries.delete(encoded);
    return entry;
  }
  keys() {
    return Array.from(this.entries.values(), (entry) => entry.key);
  }
  values() {
    return Array.from(this.entries.values(), (entry) => entry.value);
  }
  pairs() {
    return Array.from(this.entries.values(), (entry) => [entry.key, entry.value]);
  }
  get size() {
    return this.entries.size;
  }
}
export class PawRange {
  constructor(begin, end, excludeEnd = false) {
    this.begin = begin;
    this.end = end;
    this.excludeEnd = Boolean(excludeEnd);
    this.objectId = allocObjectId();
    this.frozen = false;
    this.ivars = new Map();
    this.singletonClass = null;
    this.klass = null;
  }
}
export class PawRegexp {
  constructor(source, flags = "") {
    this.source = String(source);
    this.flags = String(flags);
    this.js = compileRegexp(this.source, this.flags);
    this.objectId = allocObjectId();
    this.frozen = false;
    this.ivars = new Map();
    this.singletonClass = null;
    this.klass = null;
  }
}
export function translateRegexpSource(source, flags = "") {
  let text = String(source);
  if (flags.includes("x")) {
    text = stripExtendedRegexp(text);
  }
  text = text.replace(/\[\[:alpha:\]\]/g, "A-Za-z");
  text = text.replace(/\[\[:digit:\]\]/g, "0-9");
  text = text.replace(/\[\[:alnum:\]\]/g, "A-Za-z0-9");
  text = text.replace(/\[\[:space:\]\]/g, "\\s");
  text = text.replace(/\[\[:upper:\]\]/g, "A-Z");
  text = text.replace(/\[\[:lower:\]\]/g, "a-z");
  text = text.replace(/\[\[:word:\]\]/g, "\\w");
  text = text.replace(/\[\[:punct:\]\]/g, "!-/:-@\\[-`{-~");
  text = text.replace(/\\A/g, "^");
  text = text.replace(/\\z/g, "$");
  text = text.replace(/\\Z/g, "(?:\\n)?$");
  text = text.replace(/\(\?P<([A-Za-z_]\w*)>/g, "(?<$1>");
  text = text.replace(/\(\?'([A-Za-z_]\w*)'/g, "(?<$1>");
  text = text.replace(/\(\?#(?:[^)]*)\)/g, "");
  return text;
}
export function stripExtendedRegexp(source) {
  let out = "";
  let inClass = false;
  let escaped = false;
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (escaped) {
      out += ch;
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      out += ch;
      escaped = true;
      continue;
    }
    if (ch === "[") {
      inClass = true;
    }
    if (ch === "]") {
      inClass = false;
    }
    if (!inClass && ch === "#") {
      while (i < source.length && source[i] !== "\n") {
        i += 1;
      }
      continue;
    }
    if (!inClass && /\s/.test(ch)) {
      continue;
    }
    out += ch;
  }
  return out;
}
export function compileRegexp(source, flags = "") {
  let jsFlags = "d";
  if (flags.includes("i")) {
    jsFlags += "i";
  }
  if (flags.includes("m")) {
    jsFlags += "s";
  }
  if (flags.includes("o")) {
    jsFlags += "";
  }
  const translated = translateRegexpSource(source, flags);
  return new RegExp(translated, jsFlags);
}
export class PawMatch {
  constructor(regexp, stringValue, jsMatch) {
    this.regexp = regexp;
    this.stringValue = stringValue;
    this.jsMatch = jsMatch;
    this.objectId = allocObjectId();
    this.frozen = false;
    this.ivars = new Map();
    this.singletonClass = null;
    this.klass = null;
  }
  captures() {
    return this.jsMatch.slice(1).map((part) => (part === undefined ? null : new PawString(part)));
  }
  toArray() {
    return this.jsMatch.map((part) => (part === undefined ? null : new PawString(part)));
  }
  group(index) {
    const part = this.jsMatch[index];
    if (part === undefined) {
      return null;
    }
    return new PawString(part);
  }
  named(name) {
    if (!this.jsMatch.groups) {
      return null;
    }
    const part = this.jsMatch.groups[name];
    if (part === undefined) {
      return null;
    }
    return new PawString(part);
  }
  names() {
    if (!this.jsMatch.groups) {
      return [];
    }
    return Object.keys(this.jsMatch.groups);
  }
  preMatch() {
    return this.stringValue.slice(0, this.jsMatch.index);
  }
  postMatch() {
    return this.stringValue.slice(this.jsMatch.index + this.jsMatch[0].length);
  }
}
export class PawProc {
  constructor(options = {}) {
    this.params = options.params || emptyParams();
    this.body = options.body || [];
    this.env = options.env || null;
    this.selfValue = options.selfValue ?? null;
    this.cref = options.cref || null;
    this.crefStack = options.crefStack || [];
    this.isLambda = Boolean(options.isLambda);
    this.builtin = options.builtin || null;
    this.boundMethod = options.boundMethod || null;
    this.sourceLocation = options.sourceLocation || null;
    this.objectId = allocObjectId();
    this.frozen = false;
    this.ivars = new Map();
    this.singletonClass = null;
    this.klass = null;
  }
  arity() {
    if (this.builtin) {
      return this.builtin.length >= 3 ? -1 : this.builtin.length;
    }
    const required = this.params.required.length + this.params.post.length;
    const optional = this.params.optional.length;
    const rest = this.params.rest ? 1 : 0;
    if (optional === 0 && rest === 0) {
      return required;
    }
    return -(required + 1);
  }
}
export function emptyParams() {
  return {
    required: [],
    optional: [],
    rest: null,
    post: [],
    keywords: [],
    keywordRest: null,
    block: null,
    noKeywords: false,
    forwardAll: false,
  };
}
export class PawObject {
  constructor(klass = null) {
    this.klass = klass;
    this.objectId = allocObjectId();
    this.frozen = false;
    this.ivars = new Map();
    this.singletonClass = null;
    this.data = undefined;
  }
}
export class PawClass extends PawObject {
  constructor(name, superclass = null, isModule = false) {
    super(null);
    this.name = name || null;
    this.superclass = superclass;
    this.isModule = Boolean(isModule);
    this.methods = new Map();
    this.constants = new Map();
    this.classVars = new Map();
    this.includedModules = [];
    this.prependedModules = [];
    this.defaultVisibility = "public";
    this.singletonOf = null;
    this.ancestorsCache = null;
  }
}
export class MethodEntry {
  constructor(options) {
    this.name = options.name;
    this.visibility = options.visibility || "public";
    this.kind = options.kind;
    this.fn = options.fn || null;
    this.params = options.params || null;
    this.body = options.body || null;
    this.env = options.env || null;
    this.cref = options.cref || null;
    this.crefStack = options.crefStack || [];
    this.owner = options.owner || null;
    this.originalName = options.originalName || options.name;
    this.sourceLocation = options.sourceLocation || null;
  }
  cloneWith(name, visibility) {
    return new MethodEntry({
      name,
      visibility: visibility || this.visibility,
      kind: this.kind,
      fn: this.fn,
      params: this.params,
      body: this.body,
      env: this.env,
      cref: this.cref,
      crefStack: this.crefStack,
      owner: this.owner,
      originalName: this.originalName,
      sourceLocation: this.sourceLocation,
    });
  }
}
export class ReturnSignal {
  constructor(value, target) {
    this.value = value;
    this.target = target;
  }
}
export class BreakSignal {
  constructor(value) {
    this.value = value;
  }
}
export class NextSignal {
  constructor(value) {
    this.value = value;
  }
}
export class RetrySignal {}
export class RedoSignal {}
export class PawThrow {
  constructor(exceptionObject, node = null) {
    this.exceptionObject = exceptionObject;
    this.node = node;
  }
}
export function isTruthy(value) {
  return value !== null && value !== false && value !== undefined;
}
export function isIntegerValue(value) {
  return typeof value === "number" && Number.isInteger(value);
}
export function isFloatValue(value) {
  return value instanceof PawFloat;
}
export function isNumberValue(value) {
  return typeof value === "number" || value instanceof PawFloat;
}
export function identityKey(value) {
  if (value === null || value === undefined) {
    return "nil";
  }
  if (value === true) {
    return "true";
  }
  if (value === false) {
    return "false";
  }
  if (typeof value === "number") {
    return `num:${value}`;
  }
  if (value instanceof PawFloat) {
    return `float:${value.value}`;
  }
  if (value.objectId !== undefined) {
    return `obj:${value.objectId}`;
  }
  return `js:${String(value)}`;
}
export function hashKey(value) {
  if (value === null || value === undefined) {
    return "nil";
  }
  if (value === true) {
    return "true";
  }
  if (value === false) {
    return "false";
  }
  if (typeof value === "number") {
    return `num:${value}`;
  }
  if (value instanceof PawFloat) {
    return `float:${value.value}`;
  }
  if (value instanceof PawSymbol) {
    return `sym:${value.name}`;
  }
  if (value instanceof PawString) {
    return `str:${value.value}`;
  }
  if (value instanceof PawArray) {
    const parts = value.items.map((item) => hashKey(item));
    return `arr:[${parts.join(",")}]`;
  }
  if (value instanceof PawHash) {
    const parts = value.pairs().map(([k, v]) => `${hashKey(k)}=>${hashKey(v)}`);
    parts.sort();
    return `hash:{${parts.join(",")}}`;
  }
  if (value instanceof PawRange) {
    return `range:${hashKey(value.begin)}..${hashKey(value.end)}:${value.excludeEnd}`;
  }
  if (value.objectId !== undefined) {
    return `obj:${value.objectId}`;
  }
  return `js:${String(value)}`;
}
export function structuralEqual(a, b) {
  if (a === b) {
    return true;
  }
  if (typeof a === "number" && typeof b === "number") {
    return a === b;
  }
  const aNumber = unwrapNumber(a);
  const bNumber = unwrapNumber(b);
  if (aNumber !== null && bNumber !== null) {
    return aNumber === bNumber;
  }
  if (a instanceof PawString && b instanceof PawString) {
    return a.value === b.value;
  }
  if (a instanceof PawSymbol && b instanceof PawSymbol) {
    return a.name === b.name;
  }
  if (a instanceof PawArray && b instanceof PawArray) {
    if (a.items.length !== b.items.length) {
      return false;
    }
    return a.items.every((item, index) => structuralEqual(item, b.items[index]));
  }
  if (a instanceof PawHash && b instanceof PawHash) {
    if (a.size !== b.size) {
      return false;
    }
    for (const [key, value] of a.pairs()) {
      const other = b.getEntry(key);
      if (!other) {
        return false;
      }
      if (!structuralEqual(value, other.value)) {
        return false;
      }
    }
    return true;
  }
  if (a instanceof PawRange && b instanceof PawRange) {
    return structuralEqual(a.begin, b.begin) && structuralEqual(a.end, b.end) && a.excludeEnd === b.excludeEnd;
  }
  if (a instanceof PawRegexp && b instanceof PawRegexp) {
    return a.source === b.source && a.flags === b.flags;
  }
  return false;
}
export function eqlValue(a, b) {
  if (typeof a === "number" && typeof b === "number") {
    return a === b;
  }
  if (a instanceof PawFloat && b instanceof PawFloat) {
    return a.value === b.value;
  }
  if (isNumberValue(a) || isNumberValue(b)) {
    return false;
  }
  return structuralEqual(a, b);
}
export function compareValues(a, b) {
  const aNumber = unwrapNumber(a);
  const bNumber = unwrapNumber(b);
  if (aNumber !== null && bNumber !== null) {
    if (aNumber < bNumber) return -1;
    if (aNumber > bNumber) return 1;
    return 0;
  }
  if (a instanceof PawString && b instanceof PawString) {
    if (a.value < b.value) return -1;
    if (a.value > b.value) return 1;
    return 0;
  }
  if (a instanceof PawSymbol && b instanceof PawSymbol) {
    if (a.name < b.name) return -1;
    if (a.name > b.name) return 1;
    return 0;
  }
  if (a instanceof PawArray && b instanceof PawArray) {
    const shared = Math.min(a.items.length, b.items.length);
    for (let i = 0; i < shared; i += 1) {
      const part = compareValues(a.items[i], b.items[i]);
      if (part === null) {
        return null;
      }
      if (part !== 0) {
        return part;
      }
    }
    if (a.items.length < b.items.length) return -1;
    if (a.items.length > b.items.length) return 1;
    return 0;
  }
  if (a === b) {
    return 0;
  }
  return null;
}
export function escapeStringLiteral(text) {
  let out = "";
  for (const ch of String(text)) {
    if (ch === '"') out += '\\"';
    else if (ch === "\\") out += "\\\\";
    else if (ch === "\n") out += "\\n";
    else if (ch === "\r") out += "\\r";
    else if (ch === "\t") out += "\\t";
    else if (ch === "\0") out += "\\0";
    else if (ch === "#") out += "#";
    else out += ch;
  }
  return out;
}
export function inspectBasic(value, seen = new Set()) {
  if (value === null || value === undefined) {
    return "nil";
  }
  if (value === true) {
    return "true";
  }
  if (value === false) {
    return "false";
  }
  if (typeof value === "number") {
    if (Number.isNaN(value)) return "NaN";
    if (value === Infinity) return "Infinity";
    if (value === -Infinity) return "-Infinity";
    return String(value);
  }
  if (value instanceof PawFloat) {
    if (Number.isNaN(value.value)) return "NaN";
    if (value.value === Infinity) return "Infinity";
    if (value.value === -Infinity) return "-Infinity";
    let text = String(value.value);
    if (!text.includes(".") && !text.includes("e") && !text.includes("E")) text += ".0";
    return text;
  }
  if (value instanceof PawSymbol) {
    if (/^[A-Za-z_]\w*[?!=]?$/.test(value.name)) {
      return `:${value.name}`;
    }
    return `:"${escapeStringLiteral(value.name)}"`;
  }
  if (value instanceof PawString) {
    return `"${escapeStringLiteral(value.value)}"`;
  }
  if (value instanceof PawArray) {
    if (seen.has(value)) {
      return "[...]";
    }
    seen.add(value);
    const parts = value.items.map((item) => inspectBasic(item, seen));
    seen.delete(value);
    return `[${parts.join(", ")}]`;
  }
  if (value instanceof PawHash) {
    if (seen.has(value)) {
      return "{...}";
    }
    seen.add(value);
    const parts = value.pairs().map(([key, item]) => {
      if (key instanceof PawSymbol && /^[A-Za-z_]\w*$/.test(key.name)) {
        return `${key.name}: ${inspectBasic(item, seen)}`;
      }
      return `${inspectBasic(key, seen)}=>${inspectBasic(item, seen)}`;
    });
    seen.delete(value);
    return `{${parts.join(", ")}}`;
  }
  if (value instanceof PawRange) {
    const left = value.begin === null ? "" : inspectBasic(value.begin, seen);
    const right = value.end === null ? "" : inspectBasic(value.end, seen);
    const dots = value.excludeEnd ? "..." : "..";
    return `${left}${dots}${right}`;
  }
  if (value instanceof PawRegexp) {
    return `/${value.source}/${value.flags}`;
  }
  if (value instanceof PawMatch) {
    return `#<MatchData ${inspectBasic(value.group(0))}>`;
  }
  if (value instanceof PawProc) {
    const kind = value.isLambda ? "lambda" : "proc";
    return `#<Proc:0x${value.objectId.toString(16)} (${kind})>`;
  }
  if (value instanceof PawClass) {
    if (value.name) {
      return value.name;
    }
    if (value.singletonOf) {
      return `#<Class:${inspectBasic(value.singletonOf, seen)}>`;
    }
    const kind = value.isModule ? "Module" : "Class";
    return `#<${kind}:0x${value.objectId.toString(16)}>`;
  }
  if (value instanceof PawObject) {
    const className = value.klass && value.klass.name ? value.klass.name : "Object";
    if (seen.has(value)) {
      return `#<${className}:0x${value.objectId.toString(16)} ...>`;
    }
    seen.add(value);
    const parts = [];
    for (const [name, item] of value.ivars.entries()) {
      parts.push(`${name}=${inspectBasic(item, seen)}`);
    }
    seen.delete(value);
    if (parts.length === 0) {
      return `#<${className}:0x${value.objectId.toString(16)}>`;
    }
    return `#<${className}:0x${value.objectId.toString(16)} ${parts.join(", ")}>`;
  }
  return String(value);
}
export function toJSValue(value, seen = new Map()) {
  if (value === null || value === undefined) {
    return null;
  }
  if (value === true || value === false) {
    return value;
  }
  if (typeof value === "number") {
    return value;
  }
  if (value instanceof PawFloat) {
    return value.value;
  }
  if (value instanceof PawSymbol) {
    return value.name;
  }
  if (value instanceof PawString) {
    return value.value;
  }
  if (seen.has(value)) {
    return seen.get(value);
  }
  if (value instanceof PawArray) {
    const out = [];
    seen.set(value, out);
    for (const item of value.items) {
      out.push(toJSValue(item, seen));
    }
    return out;
  }
  if (value instanceof PawHash) {
    const out = {};
    seen.set(value, out);
    for (const [key, item] of value.pairs()) {
      const jsKey = key instanceof PawSymbol ? key.name : String(toJSValue(key, seen));
      out[jsKey] = toJSValue(item, seen);
    }
    return out;
  }
  if (value instanceof PawRange) {
    return {
      begin: toJSValue(value.begin, seen),
      end: toJSValue(value.end, seen),
      excludeEnd: value.excludeEnd,
    };
  }
  if (value instanceof PawRegexp) {
    return new RegExp(value.js.source, value.js.flags.replace("d", ""));
  }
  if (value instanceof PawClass) {
    return value.name || inspectBasic(value);
  }
  if (value instanceof PawObject) {
    const out = {};
    seen.set(value, out);
    out.__class = value.klass && value.klass.name ? value.klass.name : "Object";
    for (const [name, item] of value.ivars.entries()) {
      out[name.replace(/^@/, "")] = toJSValue(item, seen);
    }
    return out;
  }
  return value;
}
export function fromJSValue(value) {
  if (value === null || value === undefined) {
    return null;
  }
  if (value === true || value === false) {
    return value;
  }
  if (typeof value === "number") {
    return Number.isInteger(value) ? value : new PawFloat(value);
  }
  if (typeof value === "string") {
    return new PawString(value);
  }
  if (typeof value === "symbol") {
    return internSymbol(value.description || "");
  }
  if (Array.isArray(value)) {
    return new PawArray(value.map((item) => fromJSValue(item)));
  }
  if (value instanceof PawString || value instanceof PawArray || value instanceof PawHash) {
    return value;
  }
  if (value instanceof PawObject || value instanceof PawSymbol || value instanceof PawProc || value instanceof PawFloat) {
    return value;
  }
  if (value instanceof RegExp) {
    let flags = "";
    if (value.flags.includes("i")) flags += "i";
    if (value.flags.includes("s")) flags += "m";
    return new PawRegexp(value.source, flags);
  }
  if (typeof value === "object") {
    const hash = new PawHash();
    for (const [key, item] of Object.entries(value)) {
      hash.set(internSymbol(key), fromJSValue(item));
    }
    return hash;
  }
  return new PawString(String(value));
}
export function wrapString(text) {
  return new PawString(text);
}
export function unwrapString(value) {
  if (value instanceof PawString) {
    return value.value;
  }
  if (value instanceof PawSymbol) {
    return value.name;
  }
  return null;
}
