export function basicType(name) {
  return { kind: "basic", name };
}
export function namedType(name) {
  return { kind: "named", name };
}
export function sliceType(elem) {
  return { kind: "slice", elem };
}
export function arrayType(elem, length) {
  return { kind: "array", elem, length };
}
export function mapType(key, value) {
  return { kind: "map", key, value };
}
export function chanType(elem, dir = "both") {
  return { kind: "chan", elem, dir };
}
export function ptrType(elem) {
  return { kind: "ptr", elem };
}
export function structType(fields, name = null) {
  return { kind: "struct", fields, name };
}
export function interfaceType(methods, name = null) {
  return { kind: "interface", methods, name };
}
export function funcType(params, results) {
  return { kind: "func", params, results };
}
export function tupleType(elems) {
  return { kind: "tuple", elems };
}
export const T_INT = basicType("int");
export const T_FLOAT = basicType("float64");
export const T_STRING = basicType("string");
export const T_BOOL = basicType("bool");
export const T_ERROR = basicType("error");
export const T_ANY = basicType("any");
export const T_NIL = basicType("nil");
export const T_VOID = basicType("void");
export const T_BYTE = basicType("byte");
export const T_RUNE = basicType("rune");
export const BASIC_TYPES = new Map([
  ["int", T_INT], ["int8", T_INT], ["int16", T_INT], ["int32", T_INT],
  ["int64", T_INT], ["uint", T_INT], ["uint8", T_BYTE], ["uint16", T_INT],
  ["uint32", T_INT], ["uint64", T_INT], ["byte", T_BYTE], ["rune", T_RUNE],
  ["float64", T_FLOAT], ["float32", T_FLOAT], ["float", T_FLOAT],
  ["string", T_STRING], ["bool", T_BOOL], ["error", T_ERROR],
  ["any", T_ANY], ["interface{}", T_ANY], ["void", T_VOID],
  ["Duration", T_INT], ["time.Duration", T_INT],
]);
export function isBasic(t, name = null) {
  if (!t || t.kind !== "basic") return false;
  return name === null || t.name === name;
}
export function isNumeric(t) {
  return isBasic(t, "int") || isBasic(t, "float64") || isBasic(t, "byte") || isBasic(t, "rune");
}
export function isInteger(t) {
  return isBasic(t, "int") || isBasic(t, "byte") || isBasic(t, "rune");
}
export function isFloat(t) {
  return isBasic(t, "float64");
}
export function isString(t) {
  return isBasic(t, "string");
}
export function isBool(t) {
  return isBasic(t, "bool");
}
export function isAny(t) {
  return isBasic(t, "any");
}
export function isNilType(t) {
  return isBasic(t, "nil");
}
export function isVoid(t) {
  return isBasic(t, "void");
}
export function isError(t) {
  return isBasic(t, "error");
}
export function isSlice(t) {
  return t && (t.kind === "slice" || t.kind === "array");
}
export function isMap(t) {
  return t && t.kind === "map";
}
export function isChan(t) {
  return t && t.kind === "chan";
}
export function isStruct(t) {
  return t && t.kind === "struct";
}
export function isInterface(t) {
  return t && t.kind === "interface";
}
export function isFunc(t) {
  return t && t.kind === "func";
}
export function isPtr(t) {
  return t && t.kind === "ptr";
}
export function isTuple(t) {
  return t && t.kind === "tuple";
}
export function deref(t) {
  return isPtr(t) ? t.elem : t;
}
export function typeToString(t) {
  if (!t) return "<unknown>";
  switch (t.kind) {
    case "basic": return t.name;
    case "named": return t.name;
    case "slice": return `[]${typeToString(t.elem)}`;
    case "array": return `[${t.length ?? ""}]${typeToString(t.elem)}`;
    case "map": return `map[${typeToString(t.key)}]${typeToString(t.value)}`;
    case "chan":
      if (t.dir === "recv") return `<-chan ${typeToString(t.elem)}`;
      if (t.dir === "send") return `chan<- ${typeToString(t.elem)}`;
      return `chan ${typeToString(t.elem)}`;
    case "ptr": return `*${typeToString(t.elem)}`;
    case "struct": {
      if (t.name) return t.name;
      const inner = t.fields.map((f) => `${f.name} ${typeToString(f.type)}`).join("; ");
      return `struct { ${inner} }`;
    }
    case "interface": {
      if (t.name) return t.name;
      if (!t.methods.length) return "interface{}";
      const inner = t.methods.map((m) => `${m.name}(${m.params.map(typeToString).join(", ")})`).join("; ");
      return `interface { ${inner} }`;
    }
    case "func": {
      const params = t.params.map(typeToString).join(", ");
      if (!t.results.length) return `func(${params})`;
      if (t.results.length === 1) return `func(${params}) ${typeToString(t.results[0])}`;
      return `func(${params}) (${t.results.map(typeToString).join(", ")})`;
    }
    case "tuple": return `(${t.elems.map(typeToString).join(", ")})`;
    default: return `<${t.kind}>`;
  }
}
export function typesEqual(a, b) {
  if (!a || !b) return false;
  if (a.kind !== b.kind) return false;
  switch (a.kind) {
    case "basic": return a.name === b.name || (isNumeric(a) && isNumeric(b) && a.name === b.name);
    case "named": return a.name === b.name;
    case "slice": case "array": case "ptr": return typesEqual(a.elem, b.elem);
    case "map": return typesEqual(a.key, b.key) && typesEqual(a.value, b.value);
    case "chan": return typesEqual(a.elem, b.elem);
    case "struct":
      if (a.name || b.name) return a.name === b.name;
      if (a.fields.length !== b.fields.length) return false;
      return a.fields.every((f, i) => f.name === b.fields[i].name && typesEqual(f.type, b.fields[i].type));
    case "interface": return a.name === b.name;
    case "func":
      return a.params.length === b.params.length && a.results.length === b.results.length &&
        a.params.every((p, i) => typesEqual(p, b.params[i])) &&
        a.results.every((r, i) => typesEqual(r, b.results[i]));
    case "tuple":
      return a.elems.length === b.elems.length && a.elems.every((e, i) => typesEqual(e, b.elems[i]));
    default: return false;
  }
}
export function isAssignable(dst, src, resolveNamed = (t) => t) {
  if (!dst || !src) return true;
  if (isAny(dst) || isAny(src)) return true;
  if (isNilType(src)) {
    const d = resolveNamed(dst);
    return ["slice", "array", "map", "chan", "ptr", "interface", "func"].includes(d.kind) ||
      isError(d) || isAny(d) || dst.kind === "named";
  }
  if (typesEqual(dst, src)) return true;
  if (isFloat(dst) && isInteger(src)) return true;
  if (isInteger(dst) && (isBasic(src, "byte") || isBasic(src, "rune"))) return true;
  if ((isBasic(dst, "byte") || isBasic(dst, "rune")) && isInteger(src)) return true;
  const rd = resolveNamed(dst);
  const rs = resolveNamed(src);
  if (rd !== dst || rs !== src) {
    if (typesEqual(rd, rs)) return true;
    if (isAssignable(rd, rs, resolveNamed)) return true;
  }
  if (isInterface(rd)) return true;
  if (isError(dst) && isError(src)) return true;
  if (isChan(dst) && isChan(src) && typesEqual(dst.elem, src.elem)) return true;
  if (isPtr(dst) && typesEqual(dst.elem, src)) return true;
  if (isPtr(src) && typesEqual(dst, src.elem)) return true;
  return false;
}
export function commonNumericType(a, b) {
  if (isFloat(a) || isFloat(b)) return T_FLOAT;
  return T_INT;
}
export function zeroValueForType(t, resolveNamed = (x) => x) {
  if (!t) return null;
  const r = resolveNamed(t);
  if (r !== t && r.kind !== "named") return zeroValueForType(r, resolveNamed);
  switch (r.kind) {
    case "basic":
      if (isNumeric(r)) return 0;
      if (isString(r)) return "";
      if (isBool(r)) return false;
      return null;
    case "slice": case "array": case "map": case "chan":
    case "ptr": case "interface": case "func":
      return null;
    case "struct": return null;
    default: return null;
  }
}
export function isComparable(t) {
  if (!t) return true;
  if (isSlice(t) || isMap(t) || isFunc(t)) return false;
  return true;
}
export function isOrdered(t) {
  return isNumeric(t) || isString(t);
}
export function elemType(t) {
  if (!t) return T_ANY;
  if (isSlice(t) || isChan(t) || isPtr(t)) return t.elem;
  if (isMap(t)) return t.value;
  if (isString(t)) return T_BYTE;
  return T_ANY;
}
export function keyType(t) {
  if (isMap(t)) return t.key;
  if (isSlice(t) || isString(t)) return T_INT;
  return T_ANY;
}
export class TypeEnv {
  constructor() {
    this.named = new Map();
    for (const [name, t] of BASIC_TYPES) this.named.set(name, t);
  }
  define(name, type) {
    this.named.set(name, type);
  }
  lookup(name) {
    return this.named.get(name) ?? null;
  }
  has(name) {
    return this.named.has(name);
  }
  resolve(t, depth = 0) {
    if (!t || depth > 32) return t;
    if (t.kind === "named") {
      const found = this.lookup(t.name);
      if (!found) return t;
      if (found.kind === "struct" && !found.name) return { ...found, name: t.name };
      if (found.kind === "interface" && !found.name) return { ...found, name: t.name };
      return this.resolve(found, depth + 1);
    }
    return t;
  }
  names() {
    return [...this.named.keys()];
  }
}
export function parseBasicTypeName(name) {
  return BASIC_TYPES.get(name) ?? namedType(name);
}
export function signatureToString(name, params, results) {
  const p = params.map((x) => (x.name ? `${x.name} ${typeToString(x.type)}` : typeToString(x.type))).join(", ");
  if (!results.length) return `func ${name}(${p})`;
  if (results.length === 1) return `func ${name}(${p}) ${typeToString(results[0].type ?? results[0])}`;
  return `func ${name}(${p}) (${results.map((r) => typeToString(r.type ?? r)).join(", ")})`;
}
