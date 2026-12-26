let nextVarId = 1;
export function resetTypeVars() {
  nextVarId = 1;
}
export function freshVar(options) {
  const opts = options || {};
  const id = nextVarId;
  nextVarId += 1;
  return {
    kind: "var",
    id,
    link: null,
    numeric: Boolean(opts.numeric),
    name: opts.name || null,
  };
}
export function conType(name, args) {
  return { kind: "con", name, args: args || [] };
}
export function refType(mut, inner, lifetime) {
  return { kind: "ref", mut: Boolean(mut), inner, lifetime: lifetime || null };
}
export function fnType(params, ret) {
  return { kind: "fn", params, ret };
}
export function tupleType(items) {
  return { kind: "tuple", items };
}
export function arrayType(inner) {
  return { kind: "array", inner };
}
export function sliceType(inner) {
  return { kind: "con", name: "Vec", args: [inner] };
}
export function neverType() {
  return { kind: "never" };
}
export function unitType() {
  return conType("()", []);
}
export function intType() {
  return conType("i64", []);
}
export function floatType() {
  return conType("f64", []);
}
export function boolType() {
  return conType("bool", []);
}
export function stringType() {
  return conType("String", []);
}
export function strType() {
  return conType("str", []);
}
export function charType() {
  return conType("char", []);
}
export function optionType(inner) {
  return conType("Option", [inner]);
}
export function resultType(ok, err) {
  return conType("Result", [ok, err]);
}
export const PRIMITIVES = new Set([
  "i8",
  "i16",
  "i32",
  "i64",
  "i128",
  "u8",
  "u16",
  "u32",
  "u64",
  "u128",
  "usize",
  "isize",
  "f32",
  "f64",
  "bool",
  "char",
  "str",
  "String",
]);
export const INT_TYPES = new Set([
  "i8",
  "i16",
  "i32",
  "i64",
  "i128",
  "u8",
  "u16",
  "u32",
  "u64",
  "u128",
  "usize",
  "isize",
]);
export const FLOAT_TYPES = new Set(["f32", "f64"]);
export function prune(type) {
  let current = type;
  while (current && current.kind === "var" && current.link) {
    current = current.link;
  }
  return current;
}
export function isVar(type) {
  return prune(type).kind === "var";
}
export function occursIn(variable, type) {
  const pruned = prune(type);
  if (pruned.kind === "var") {
    return pruned.id === variable.id;
  }
  if (pruned.kind === "con") {
    return pruned.args.some((arg) => occursIn(variable, arg));
  }
  if (pruned.kind === "ref") {
    return occursIn(variable, pruned.inner);
  }
  if (pruned.kind === "fn") {
    if (pruned.params.some((p) => occursIn(variable, p))) {
      return true;
    }
    return occursIn(variable, pruned.ret);
  }
  if (pruned.kind === "tuple") {
    return pruned.items.some((item) => occursIn(variable, item));
  }
  if (pruned.kind === "array") {
    return occursIn(variable, pruned.inner);
  }
  return false;
}
export class UnifyError extends Error {
  constructor(message, left, right) {
    super(message);
    this.name = "UnifyError";
    this.left = left;
    this.right = right;
  }
}
export function isIntFamily(type) {
  const p = prune(type);
  return p.kind === "con" && INT_TYPES.has(p.name);
}
export function isFloatFamily(type) {
  const p = prune(type);
  return p.kind === "con" && FLOAT_TYPES.has(p.name);
}
export function isNumericType(type) {
  const p = prune(type);
  if (p.kind === "var") {
    return p.numeric;
  }
  return isIntFamily(p) || isFloatFamily(p);
}
export function unify(a, b) {
  const left = prune(a);
  const right = prune(b);
  if (left === right) {
    return true;
  }
  if (left.kind === "never" || right.kind === "never") {
    return true;
  }
  if (left.kind === "var") {
    bindVar(left, right);
    return true;
  }
  if (right.kind === "var") {
    bindVar(right, left);
    return true;
  }
  if (left.kind !== right.kind) {
    if (left.kind === "con" && right.kind === "ref") {
      const inner = prune(right.inner);
      if ((left.name === "str" || left.name === "String") && inner.kind === "con" && (inner.name === "str" || inner.name === "String")) {
        return true;
      }
      if (left.name === "str") {
        return unify(left, right.inner);
      }
    }
    if (right.kind === "con" && left.kind === "ref") {
      const inner = prune(left.inner);
      if ((right.name === "str" || right.name === "String") && inner.kind === "con" && (inner.name === "str" || inner.name === "String")) {
        return true;
      }
      if (right.name === "str") {
        return unify(left.inner, right);
      }
    }
    throw new UnifyError(
      "mismatched types: expected `" + typeToString(left) + "`, found `" + typeToString(right) + "`",
      left,
      right,
    );
  }
  if (left.kind === "con") {
    if (isIntFamily(left) && isIntFamily(right)) {
      return true;
    }
    if (isFloatFamily(left) && isFloatFamily(right)) {
      return true;
    }
    if (left.name === "String" && right.name === "str") {
      return true;
    }
    if (left.name === "str" && right.name === "String") {
      return true;
    }
    if (left.name !== right.name) {
      throw new UnifyError(
        "mismatched types: expected `" + typeToString(left) + "`, found `" + typeToString(right) + "`",
        left,
        right,
      );
    }
    if (left.args.length !== right.args.length) {
      const min = Math.min(left.args.length, right.args.length);
      for (let i = 0; i < min; i += 1) {
        unify(left.args[i], right.args[i]);
      }
      return true;
    }
    for (let i = 0; i < left.args.length; i += 1) {
      unify(left.args[i], right.args[i]);
    }
    return true;
  }
  if (left.kind === "ref") {
    if (left.mut && !right.mut) {
      throw new UnifyError(
        "mismatched types: expected `&mut " + typeToString(left.inner) + "`, found `&" + typeToString(right.inner) + "`",
        left,
        right,
      );
    }
    unify(left.inner, right.inner);
    return true;
  }
  if (left.kind === "fn") {
    if (left.params.length !== right.params.length) {
      throw new UnifyError(
        "function arity mismatch: " + left.params.length + " vs " + right.params.length,
        left,
        right,
      );
    }
    for (let i = 0; i < left.params.length; i += 1) {
      unify(left.params[i], right.params[i]);
    }
    unify(left.ret, right.ret);
    return true;
  }
  if (left.kind === "tuple") {
    if (left.items.length !== right.items.length) {
      throw new UnifyError("tuple arity mismatch", left, right);
    }
    for (let i = 0; i < left.items.length; i += 1) {
      unify(left.items[i], right.items[i]);
    }
    return true;
  }
  if (left.kind === "array") {
    unify(left.inner, right.inner);
    return true;
  }
  return true;
}
function bindVar(variable, type) {
  const target = prune(type);
  if (target.kind === "var" && target.id === variable.id) {
    return;
  }
  if (occursIn(variable, target)) {
    throw new UnifyError(
      "infinite type: `" + typeToString(variable) + "` occurs in `" + typeToString(target) + "`",
      variable,
      target,
    );
  }
  if (variable.numeric && target.kind === "con") {
    if (!isIntFamily(target) && !isFloatFamily(target)) {
      throw new UnifyError(
        "mismatched types: expected numeric type, found `" + typeToString(target) + "`",
        variable,
        target,
      );
    }
  }
  variable.link = target;
}
export function tryUnify(a, b) {
  try {
    unify(a, b);
    return null;
  } catch (err) {
    return err;
  }
}
export function typeToString(type) {
  const p = prune(type);
  if (!p) {
    return "{unknown}";
  }
  if (p.kind === "var") {
    if (p.name) {
      return p.name;
    }
    if (p.numeric) {
      return "{integer}";
    }
    return "T" + p.id;
  }
  if (p.kind === "never") {
    return "!";
  }
  if (p.kind === "con") {
    if (p.name === "()") {
      return "()";
    }
    if (p.args.length === 0) {
      return p.name;
    }
    const args = p.args.map((arg) => typeToString(arg));
    return p.name + "<" + args.join(", ") + ">";
  }
  if (p.kind === "ref") {
    const lt = p.lifetime ? "'" + p.lifetime + " " : "";
    const mut = p.mut ? "mut " : "";
    return "&" + lt + mut + typeToString(p.inner);
  }
  if (p.kind === "fn") {
    const params = p.params.map((param) => typeToString(param));
    return "fn(" + params.join(", ") + ") -> " + typeToString(p.ret);
  }
  if (p.kind === "tuple") {
    const items = p.items.map((item) => typeToString(item));
    return "(" + items.join(", ") + ")";
  }
  if (p.kind === "array") {
    return "Vec<" + typeToString(p.inner) + ">";
  }
  return "{unknown}";
}
export function freeVars(type, out) {
  const acc = out || new Map();
  const p = prune(type);
  if (!p) {
    return acc;
  }
  if (p.kind === "var") {
    acc.set(p.id, p);
    return acc;
  }
  if (p.kind === "con") {
    for (const arg of p.args) {
      freeVars(arg, acc);
    }
    return acc;
  }
  if (p.kind === "ref") {
    return freeVars(p.inner, acc);
  }
  if (p.kind === "fn") {
    for (const param of p.params) {
      freeVars(param, acc);
    }
    return freeVars(p.ret, acc);
  }
  if (p.kind === "tuple") {
    for (const item of p.items) {
      freeVars(item, acc);
    }
    return acc;
  }
  if (p.kind === "array") {
    return freeVars(p.inner, acc);
  }
  return acc;
}
export function cloneType(type, varMap) {
  const p = prune(type);
  if (!p) {
    return freshVar();
  }
  if (p.kind === "var") {
    if (varMap && varMap.has(p.id)) {
      return varMap.get(p.id);
    }
    const copy = freshVar({ numeric: p.numeric, name: p.name });
    if (varMap) {
      varMap.set(p.id, copy);
    }
    return copy;
  }
  if (p.kind === "con") {
    const args = p.args.map((arg) => cloneType(arg, varMap));
    return conType(p.name, args);
  }
  if (p.kind === "ref") {
    return refType(p.mut, cloneType(p.inner, varMap), p.lifetime);
  }
  if (p.kind === "fn") {
    const params = p.params.map((param) => cloneType(param, varMap));
    return fnType(params, cloneType(p.ret, varMap));
  }
  if (p.kind === "tuple") {
    const items = p.items.map((item) => cloneType(item, varMap));
    return tupleType(items);
  }
  if (p.kind === "array") {
    return arrayType(cloneType(p.inner, varMap));
  }
  if (p.kind === "never") {
    return neverType();
  }
  return freshVar();
}
export class Scheme {
  constructor(quantified, type) {
    this.quantified = quantified;
    this.type = type;
  }
  instantiate() {
    const varMap = new Map();
    for (const variable of this.quantified) {
      varMap.set(variable.id, freshVar({ numeric: variable.numeric, name: variable.name }));
    }
    return cloneWithMap(this.type, varMap);
  }
}
function cloneWithMap(type, varMap) {
  const p = prune(type);
  if (!p) {
    return freshVar();
  }
  if (p.kind === "var") {
    if (varMap.has(p.id)) {
      return varMap.get(p.id);
    }
    return p;
  }
  if (p.kind === "con") {
    return conType(p.name, p.args.map((arg) => cloneWithMap(arg, varMap)));
  }
  if (p.kind === "ref") {
    return refType(p.mut, cloneWithMap(p.inner, varMap), p.lifetime);
  }
  if (p.kind === "fn") {
    const params = p.params.map((param) => cloneWithMap(param, varMap));
    return fnType(params, cloneWithMap(p.ret, varMap));
  }
  if (p.kind === "tuple") {
    return tupleType(p.items.map((item) => cloneWithMap(item, varMap)));
  }
  if (p.kind === "array") {
    return arrayType(cloneWithMap(p.inner, varMap));
  }
  return p;
}
export function generalize(type, envFreeIds) {
  const vars = freeVars(type);
  const quantified = [];
  for (const variable of vars.values()) {
    if (!envFreeIds || !envFreeIds.has(variable.id)) {
      quantified.push(variable);
    }
  }
  return new Scheme(quantified, type);
}
export function defaultNumeric(type) {
  const p = prune(type);
  if (!p) {
    return;
  }
  if (p.kind === "var") {
    if (p.numeric) {
      p.link = intType();
    }
    return;
  }
  if (p.kind === "con") {
    for (const arg of p.args) {
      defaultNumeric(arg);
    }
    return;
  }
  if (p.kind === "ref") {
    defaultNumeric(p.inner);
    return;
  }
  if (p.kind === "fn") {
    for (const param of p.params) {
      defaultNumeric(param);
    }
    defaultNumeric(p.ret);
    return;
  }
  if (p.kind === "tuple") {
    for (const item of p.items) {
      defaultNumeric(item);
    }
    return;
  }
  if (p.kind === "array") {
    defaultNumeric(p.inner);
  }
}
export function derefType(type) {
  let current = prune(type);
  while (current && current.kind === "ref") {
    current = prune(current.inner);
  }
  return current;
}
export function baseTypeName(type) {
  const p = derefType(type);
  if (!p) {
    return null;
  }
  if (p.kind === "con") {
    return p.name;
  }
  if (p.kind === "array") {
    return "Vec";
  }
  if (p.kind === "tuple") {
    return "tuple";
  }
  return null;
}
export function isCopyType(type, copyNames) {
  const p = prune(type);
  if (!p) {
    return true;
  }
  if (p.kind === "var") {
    return true;
  }
  if (p.kind === "never") {
    return true;
  }
  if (p.kind === "ref") {
    return !p.mut;
  }
  if (p.kind === "fn") {
    return true;
  }
  if (p.kind === "tuple") {
    return p.items.every((item) => isCopyType(item, copyNames));
  }
  if (p.kind === "array") {
    return false;
  }
  if (p.kind === "con") {
    if (PRIMITIVES.has(p.name)) {
      return p.name !== "String" && p.name !== "str";
    }
    if (p.name === "()") {
      return true;
    }
    if (copyNames && copyNames.has(p.name)) {
      return p.args.every((arg) => isCopyType(arg, copyNames));
    }
    return false;
  }
  return false;
}
export function substituteType(type, subst) {
  const p = prune(type);
  if (!p) {
    return freshVar();
  }
  if (p.kind === "var") {
    if (p.name && subst.has(p.name)) {
      return subst.get(p.name);
    }
    return p;
  }
  if (p.kind === "con") {
    if (subst.has(p.name) && p.args.length === 0) {
      return subst.get(p.name);
    }
    return conType(p.name, p.args.map((arg) => substituteType(arg, subst)));
  }
  if (p.kind === "ref") {
    return refType(p.mut, substituteType(p.inner, subst), p.lifetime);
  }
  if (p.kind === "fn") {
    const params = p.params.map((param) => substituteType(param, subst));
    return fnType(params, substituteType(p.ret, subst));
  }
  if (p.kind === "tuple") {
    return tupleType(p.items.map((item) => substituteType(item, subst)));
  }
  if (p.kind === "array") {
    return arrayType(substituteType(p.inner, subst));
  }
  return p;
}
