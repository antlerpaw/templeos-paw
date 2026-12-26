export class KType {
  constructor(name, args = [], nullable = false, extra = {}) {
    this.name = name;
    this.args = args;
    this.nullable = nullable;
    this.params = extra.params ?? null;
    this.returnType = extra.returnType ?? null;
    this.suspend = Boolean(extra.suspend);
    this.receiver = extra.receiver ?? null;
  }
  toString() {
    if (this.name === "Function" && this.params) {
      const ps = this.params.map((p) => p.toString()).join(", ");
      const prefix = this.suspend ? "suspend " : "";
      const recv = this.receiver ? `${this.receiver.toString()}.` : "";
      const base = `${prefix}${recv}(${ps}) -> ${this.returnType ? this.returnType.toString() : "Unit"}`;
      return this.nullable ? `(${base})?` : base;
    }
    let base = this.name;
    if (this.args.length > 0) base += `<${this.args.map((a) => a.toString()).join(", ")}>`;
    return this.nullable ? `${base}?` : base;
  }
  asNullable() {
    if (this.nullable || this.name === "Nothing") return this;
    return new KType(this.name, this.args, true, {
      params: this.params,
      returnType: this.returnType,
      suspend: this.suspend,
      receiver: this.receiver,
    });
  }
  asNonNull() {
    if (!this.nullable) return this;
    return new KType(this.name, this.args, false, {
      params: this.params,
      returnType: this.returnType,
      suspend: this.suspend,
      receiver: this.receiver,
    });
  }
  equals(other) {
    if (!other) return false;
    if (this.name !== other.name || this.nullable !== other.nullable) return false;
    if (this.args.length !== other.args.length) return false;
    for (let i = 0; i < this.args.length; i++) {
      if (!this.args[i].equals(other.args[i])) return false;
    }
    if (this.name === "Function") {
      if (this.suspend !== other.suspend) return false;
      const a = this.params ?? [];
      const b = other.params ?? [];
      if (a.length !== b.length) return false;
      for (let i = 0; i < a.length; i++) if (!a[i].equals(b[i])) return false;
      if (this.returnType && other.returnType && !this.returnType.equals(other.returnType)) return false;
    }
    return true;
  }
}

export const T = {
  Any: new KType("Any"),
  AnyNullable: new KType("Any", [], true),
  Unit: new KType("Unit"),
  Nothing: new KType("Nothing"),
  NothingNullable: new KType("Nothing", [], true),
  Int: new KType("Int"),
  Long: new KType("Long"),
  Double: new KType("Double"),
  Float: new KType("Float"),
  Boolean: new KType("Boolean"),
  String: new KType("String"),
  Char: new KType("Char"),
  Job: new KType("Job"),
  CoroutineScope: new KType("CoroutineScope"),
};

export function typeOf(name, args = [], nullable = false) {
  return new KType(name, args, nullable);
}
export function listType(elem, mutable = false, nullable = false) {
  return new KType(mutable ? "MutableList" : "List", [elem ?? T.Any], nullable);
}
export function setType(elem, mutable = false, nullable = false) {
  return new KType(mutable ? "MutableSet" : "Set", [elem ?? T.Any], nullable);
}
export function mapType(key, value, mutable = false, nullable = false) {
  return new KType(mutable ? "MutableMap" : "Map", [key ?? T.Any, value ?? T.Any], nullable);
}
export function deferredType(elem, nullable = false) {
  return new KType("Deferred", [elem ?? T.Any], nullable);
}
export function channelType(elem, nullable = false) {
  return new KType("Channel", [elem ?? T.Any], nullable);
}
export function flowType(elem, nullable = false) {
  return new KType("Flow", [elem ?? T.Any], nullable);
}
export function functionType(params, returnType, opts = {}) {
  return new KType("Function", [], Boolean(opts.nullable), {
    params,
    returnType: returnType ?? T.Unit,
    suspend: Boolean(opts.suspend),
    receiver: opts.receiver ?? null,
  });
}

export const NUMERIC = new Set(["Int", "Long", "Double", "Float", "Short", "Byte"]);
export const COLLECTIONS = new Set([
  "List", "MutableList", "Set", "MutableSet", "Map", "MutableMap",
  "Collection", "MutableCollection", "Iterable", "Array", "IntRange",
  "LongRange", "CharRange",
]);

export function isNumeric(t) {
  return Boolean(t && NUMERIC.has(t.name));
}
export function isFloating(t) {
  return Boolean(t && (t.name === "Double" || t.name === "Float"));
}
export function isIntegral(t) {
  return Boolean(t && ["Int", "Long", "Short", "Byte"].includes(t.name));
}

export function numericResult(a, b) {
  if (isFloating(a) || isFloating(b)) return T.Double;
  if (a && a.name === "Long" || b && b.name === "Long") return T.Long;
  return T.Int;
}

const SUBTYPES = new Map([
  ["MutableList", ["List", "Collection", "MutableCollection", "Iterable", "Any"]],
  ["List", ["Collection", "Iterable", "Any"]],
  ["MutableSet", ["Set", "Collection", "MutableCollection", "Iterable", "Any"]],
  ["Set", ["Collection", "Iterable", "Any"]],
  ["MutableMap", ["Map", "Any"]],
  ["Map", ["Any"]],
  ["Deferred", ["Job", "Any"]],
  ["Job", ["Any"]],
  ["Channel", ["Any"]],
  ["Flow", ["Any"]],
  ["StateFlow", ["Flow", "Any"]],
  ["MutableStateFlow", ["StateFlow", "Flow", "Any"]],
  ["Int", ["Number", "Comparable", "Any"]],
  ["Long", ["Number", "Comparable", "Any"]],
  ["Double", ["Number", "Comparable", "Any"]],
  ["Float", ["Number", "Comparable", "Any"]],
  ["String", ["CharSequence", "Comparable", "Any"]],
  ["Char", ["Comparable", "Any"]],
  ["Boolean", ["Comparable", "Any"]],
  ["IntRange", ["Iterable", "Any"]],
  ["LongRange", ["Iterable", "Any"]],
  ["CoroutineScope", ["Any"]],
  ["Mutex", ["Any"]],
  ["IllegalArgumentException", ["RuntimeException", "Exception", "Throwable", "Any"]],
  ["IllegalStateException", ["RuntimeException", "Exception", "Throwable", "Any"]],
  ["NullPointerException", ["RuntimeException", "Exception", "Throwable", "Any"]],
  ["IndexOutOfBoundsException", ["RuntimeException", "Exception", "Throwable", "Any"]],
  ["NoSuchElementException", ["RuntimeException", "Exception", "Throwable", "Any"]],
  ["ArithmeticException", ["RuntimeException", "Exception", "Throwable", "Any"]],
  ["ClassCastException", ["RuntimeException", "Exception", "Throwable", "Any"]],
  ["UnsupportedOperationException", ["RuntimeException", "Exception", "Throwable", "Any"]],
  ["NumberFormatException", ["IllegalArgumentException", "RuntimeException", "Exception", "Throwable", "Any"]],
  ["CancellationException", ["IllegalStateException", "RuntimeException", "Exception", "Throwable", "Any"]],
  ["RuntimeException", ["Exception", "Throwable", "Any"]],
  ["Exception", ["Throwable", "Any"]],
  ["Throwable", ["Any"]],
  ["Semaphore", ["Any"]],
]);

export function registerSubtype(child, parents) {
  const existing = SUBTYPES.get(child) ?? [];
  SUBTYPES.set(child, [...new Set([...parents, ...existing, "Any"])]);
}

export function isSubtypeOfName(child, parent) {
  if (child === parent) return true;
  if (parent === "Any") return true;
  const seen = new Set();
  const queue = [child];
  while (queue.length > 0) {
    const cur = queue.shift();
    if (seen.has(cur)) continue;
    seen.add(cur);
    for (const p of SUBTYPES.get(cur) ?? []) {
      if (p === parent) return true;
      queue.push(p);
    }
  }
  return false;
}

export function isAssignable(source, target) {
  if (!source || !target) return true;
  if (target.name === "Any" && target.nullable) return true;
  if (source.name === "Nothing" && !source.nullable) return true;
  if (source.name === "Nothing" && source.nullable) return target.nullable || target.name === "Any";
  if (source.nullable && !target.nullable) return false;
  if (target.name === "Any") return true;
  if (source.name === "Any") return true;
  if (isNumeric(source) && isNumeric(target)) {
    if (source.name === target.name) return true;
    if (target.name === "Double" && isIntegral(source)) return true;
    if (target.name === "Long" && source.name === "Int") return true;
    if (target.name === "Number") return true;
    return false;
  }
  if (!isSubtypeOfName(source.name, target.name)) {
    if (source.name.length === 1 && source.name === source.name.toUpperCase()) return true;
    if (target.name.length === 1 && target.name === target.name.toUpperCase()) return true;
    return false;
  }
  if (target.args.length > 0 && source.args.length > 0) {
    const n = Math.min(target.args.length, source.args.length);
    for (let i = 0; i < n; i++) {
      const s = source.args[i];
      const t = target.args[i];
      if (t.name === "Any" || s.name === "Any") continue;
      if (!isAssignable(s, t) && !isAssignable(t, s)) return false;
    }
  }
  if (target.name === "Function" && source.name === "Function") {
    return true;
  }
  return true;
}

export function commonType(a, b) {
  if (!a) return b ?? T.Any;
  if (!b) return a;
  if (a.equals(b)) return a;
  if (a.name === "Nothing" && !a.nullable) return b;
  if (b.name === "Nothing" && !b.nullable) return a;
  if (a.name === "Nothing" && a.nullable) return b.asNullable();
  if (b.name === "Nothing" && b.nullable) return a.asNullable();
  if (isNumeric(a) && isNumeric(b)) {
    const r = numericResult(a, b);
    return a.nullable || b.nullable ? r.asNullable() : r;
  }
  if (a.name === b.name) {
    const args = a.args.map((arg, i) => commonType(arg, b.args[i] ?? T.Any));
    return new KType(a.name, args, a.nullable || b.nullable);
  }
  if (isSubtypeOfName(a.name, b.name)) return a.nullable && !b.nullable ? b.asNullable() : b;
  if (isSubtypeOfName(b.name, a.name)) return b.nullable && !a.nullable ? a.asNullable() : a;
  return a.nullable || b.nullable ? T.AnyNullable : T.Any;
}

export function commonOf(types) {
  let result = null;
  for (const t of types) result = result === null ? t : commonType(result, t);
  return result ?? T.Unit;
}

export function fromTypeRef(ref, aliases = new Map()) {
  if (!ref) return T.Any;
  if (ref.function) {
    const params = ref.function.params.map((p) => fromTypeRef(p, aliases));
    const ret = fromTypeRef(ref.function.returnType, aliases);
    const recv = ref.function.receiver ? fromTypeRef(ref.function.receiver, aliases) : null;
    return functionType(params, ret, {
      nullable: ref.nullable,
      suspend: ref.function.suspend,
      receiver: recv,
    });
  }
  let name = ref.name;
  if (aliases.has(name) && ref.args.length === 0) {
    const aliased = aliases.get(name);
    return ref.nullable ? aliased.asNullable() : aliased;
  }
  const args = (ref.args ?? []).map((a) => a ? fromTypeRef(a, aliases) : T.AnyNullable);
  return new KType(name, args, Boolean(ref.nullable));
}

export function elementType(t) {
  if (!t) return T.Any;
  if (t.name === "String") return T.Char;
  if (["List", "MutableList", "Set", "MutableSet", "Collection", "Iterable", "Array", "Flow", "StateFlow", "MutableStateFlow", "Channel"].includes(t.name)) {
    return t.args[0] ?? T.Any;
  }
  if (t.name === "Map" || t.name === "MutableMap") {
    return new KType("MapEntry", [t.args[0] ?? T.Any, t.args[1] ?? T.Any]);
  }
  if (t.name === "IntRange") return T.Int;
  if (t.name === "LongRange") return T.Long;
  if (t.name === "CharRange") return T.Char;
  return T.Any;
}

export function isKnownTypeName(name, classes) {
  const builtin = new Set([
    "Int", "Long", "Double", "Float", "Boolean", "String", "Char", "Any",
    "Unit", "Nothing", "Number", "List", "MutableList", "Set", "MutableSet",
    "Map", "MutableMap", "Collection", "MutableCollection", "Iterable",
    "Array", "Pair", "Triple", "Job", "Deferred", "Channel", "Flow",
    "StateFlow", "MutableStateFlow", "CoroutineScope", "Mutex", "Semaphore",
    "IntRange", "LongRange", "CharRange", "Comparable", "CharSequence",
    "Throwable", "Exception", "RuntimeException", "CancellationException",
    "IllegalArgumentException", "IllegalStateException", "NullPointerException",
    "IndexOutOfBoundsException", "NoSuchElementException", "ArithmeticException",
    "ClassCastException", "NumberFormatException", "MapEntry", "Regex",
    "StringBuilder", "CoroutineDispatcher", "Dispatchers",
  ]);
  if (builtin.has(name)) return true;
  if (name.length === 1 && name === name.toUpperCase()) return true;
  return Boolean(classes && classes.has(name));
}
