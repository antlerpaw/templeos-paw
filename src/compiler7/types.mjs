export function tName(name, args = []) {
  return { kind: "named", name, args };
}
export function tVar(name) {
  return { kind: "var", name };
}
export function tFun(params, result, effects = emptyRow()) {
  return { kind: "fun", params, result, effects };
}
export function tTuple(items) {
  return { kind: "tuple", items };
}
export function tNullable(inner) {
  return { kind: "nullable", inner };
}
export const TInt = tName("Int");
export const TDouble = tName("Double");
export const TString = tName("String");
export const TBool = tName("Boolean");
export const TUnit = tName("Unit");
export const TAny = tName("Any");
export const TNothing = tName("Nothing");
export const TChar = tName("Char");
export const TLong = tName("Long");
export const TFloat = tName("Float");
export function tOption(inner) {
  return tName("Option", [inner]);
}
export function tList(inner) {
  return tName("List", [inner]);
}
export function tEither(left, right) {
  return tName("Either", [left, right]);
}
export function tMap(key, value) {
  return tName("Map", [key, value]);
}
export function tSet(inner) {
  return tName("Set", [inner]);
}
export function emptyRow() {
  return { effects: new Set(), rowVar: null };
}
export function rowOf(effects, rowVar = null) {
  return { effects: new Set(effects), rowVar };
}
export function rowUnion(a, b) {
  const effects = new Set([...(a?.effects ?? []), ...(b?.effects ?? [])]);
  return { effects, rowVar: a?.rowVar ?? b?.rowVar ?? null };
}
export function rowWithout(row, effect) {
  const effects = new Set(row?.effects ?? []);
  effects.delete(effect);
  return { effects, rowVar: row?.rowVar ?? null };
}
export function rowContains(row, effect) {
  return Boolean(row?.effects?.has(effect) || row?.rowVar);
}
export function rowIsSubset(sub, sup) {
  if (sup?.rowVar) return true;
  for (const e of sub?.effects ?? []) if (!sup?.effects?.has(e)) return false;
  return true;
}
export function showRow(row) {
  if (!row || (row.effects.size === 0 && !row.rowVar)) return "";
  const parts = [...row.effects].sort();
  if (row.rowVar) parts.push(".." + row.rowVar);
  return " ! {" + parts.join(", ") + "}";
}
export function showType(t) {
  if (!t) return "Any";
  if (t.kind === "var") return t.name;
  if (t.kind === "nullable") return showType(t.inner) + "?";
  if (t.kind === "tuple") return "(" + t.items.map(showType).join(", ") + ")";
  if (t.kind === "fun") {
    const params = t.params.length === 1 ? showType(t.params[0]) : "(" + t.params.map(showType).join(", ") + ")";
    return `${params} => ${showType(t.result)}${showRow(t.effects)}`;
  }
  if (t.kind === "named") {
    if (!t.args.length) return t.name;
    return `${t.name}[${t.args.map(showType).join(", ")}]`;
  }
  return "Any";
}
export function isAny(t) {
  return !t || (t.kind === "named" && t.name === "Any") || t.kind === "var";
}
export function isNothing(t) {
  return t?.kind === "named" && t.name === "Nothing";
}
export function typeEquals(a, b) {
  if (!a || !b) return true;
  if (a.kind !== b.kind) return false;
  if (a.kind === "var") return a.name === b.name;
  if (a.kind === "nullable") return typeEquals(a.inner, b.inner);
  if (a.kind === "tuple") return a.items.length === b.items.length && a.items.every((x, i) => typeEquals(x, b.items[i]));
  if (a.kind === "fun") {
    return a.params.length === b.params.length && a.params.every((x, i) => typeEquals(x, b.params[i])) && typeEquals(a.result, b.result);
  }
  return a.name === b.name && a.args.length === b.args.length && a.args.every((x, i) => typeEquals(x, b.args[i]));
}
const NUMERIC_RANK = { Byte: 0, Short: 1, Int: 2, Long: 3, Float: 4, Double: 5 };
export function isNumeric(t) {
  return t?.kind === "named" && t.name in NUMERIC_RANK;
}
export function numericJoin(a, b) {
  if (!isNumeric(a) || !isNumeric(b)) return TAny;
  return NUMERIC_RANK[a.name] >= NUMERIC_RANK[b.name] ? a : b;
}
export class TypeEnv {
  constructor() {
    this.parents = new Map();
    this.aliases = new Map();
    this.classes = new Map();
    this.registerBuiltinHierarchy();
  }
  registerBuiltinHierarchy() {
    const edges = [
      ["Int", "AnyVal"], ["Double", "AnyVal"], ["Boolean", "AnyVal"], ["Unit", "AnyVal"],
      ["Char", "AnyVal"], ["Long", "AnyVal"], ["Float", "AnyVal"], ["Byte", "AnyVal"],
      ["Short", "AnyVal"], ["String", "AnyRef"], ["List", "AnyRef"], ["Map", "AnyRef"],
      ["Set", "AnyRef"], ["Option", "AnyRef"], ["Either", "AnyRef"], ["Future", "AnyRef"],
      ["AnyVal", "Any"], ["AnyRef", "Any"], ["Some", "Option"], ["None", "Option"],
      ["Left", "Either"], ["Right", "Either"], ["Nil", "List"],
    ];
    for (const [child, parent] of edges) this.addParent(child, parent);
  }
  addParent(child, parent) {
    if (!this.parents.has(child)) this.parents.set(child, new Set());
    this.parents.get(child).add(parent);
  }
  registerClass(name, parents, typeParams = [], fields = [], methods = new Map()) {
    this.classes.set(name, { name, parents, typeParams, fields, methods });
    for (const p of parents) this.addParent(name, p);
  }
  ancestors(name) {
    const seen = new Set();
    const stack = [name];
    while (stack.length) {
      const cur = stack.pop();
      for (const p of this.parents.get(cur) ?? []) {
        if (!seen.has(p)) {
          seen.add(p);
          stack.push(p);
        }
      }
    }
    return seen;
  }
  isSubtypeName(sub, sup) {
    if (sub === sup) return true;
    if (sup === "Any") return true;
    if (sub === "Nothing") return true;
    return this.ancestors(sub).has(sup);
  }
  isSubtype(sub, sup) {
    if (!sub || !sup) return true;
    if (isAny(sup)) return true;
    if (isNothing(sub)) return true;
    if (sub.kind === "var" || sup.kind === "var") return true;
    if (sub.kind === "nullable" || sup.kind === "nullable") return false;
    if (typeEquals(sub, sup)) return true;
    if (isNumeric(sub) && isNumeric(sup)) return NUMERIC_RANK[sub.name] <= NUMERIC_RANK[sup.name];
    if (sub.kind === "tuple" && sup.kind === "tuple") {
      return sub.items.length === sup.items.length && sub.items.every((x, i) => this.isSubtype(x, sup.items[i]));
    }
    if (sub.kind === "fun" && sup.kind === "fun") {
      if (sub.params.length !== sup.params.length) return false;
      const paramsOk = sub.params.every((x, i) => this.isSubtype(sup.params[i], x));
      return paramsOk && this.isSubtype(sub.result, sup.result) && rowIsSubset(sub.effects, sup.effects);
    }
    if (sub.kind === "named" && sup.kind === "named") {
      if (sub.name === "Some" && sup.name === "Option") return this.isSubtype(sub.args[0] ?? TAny, sup.args[0] ?? TAny);
      if (sub.name === "None" && sup.name === "Option") return true;
      if (sub.name === "Left" && sup.name === "Either") return this.isSubtype(sub.args[0] ?? TAny, sup.args[0] ?? TAny);
      if (sub.name === "Right" && sup.name === "Either") return this.isSubtype(sub.args[0] ?? TAny, sup.args[1] ?? TAny);
      if (!this.isSubtypeName(sub.name, sup.name)) return false;
      if (sub.name === sup.name) {
        const covariant = new Set(["List", "Option", "Set", "Either", "Future", "Seq", "Vector"]);
        if (covariant.has(sub.name)) {
          return sub.args.every((x, i) => isAny(x) || isAny(sup.args[i]) || this.isSubtype(x, sup.args[i] ?? TAny));
        }
        if (sub.name === "Map") {
          return (isAny(sub.args[0]) || typeEquals(sub.args[0], sup.args[0])) && (isAny(sub.args[1]) || this.isSubtype(sub.args[1] ?? TAny, sup.args[1] ?? TAny));
        }
        return sub.args.every((x, i) => isAny(x) || isAny(sup.args[i]) || typeEquals(x, sup.args[i]));
      }
      return true;
    }
    return false;
  }
  join(a, b) {
    if (!a) return b ?? TAny;
    if (!b) return a;
    if (typeEquals(a, b)) return a;
    if (isNothing(a)) return b;
    if (isNothing(b)) return a;
    if (isAny(a) || isAny(b)) return TAny;
    if (isNumeric(a) && isNumeric(b)) return numericJoin(a, b);
    if (this.isSubtype(a, b)) return b;
    if (this.isSubtype(b, a)) return a;
    if (a.kind === "named" && b.kind === "named") {
      const ancA = this.ancestors(a.name);
      for (const p of this.ancestors(b.name)) {
        if (ancA.has(p)) return tName(p, a.args.length && a.name === p ? a.args : []);
      }
      if (a.name === "Some" && b.name === "None") return tOption(a.args[0] ?? TAny);
      if (a.name === "None" && b.name === "Some") return tOption(b.args[0] ?? TAny);
      if (a.name === "Left" && b.name === "Right") return tEither(a.args[0] ?? TAny, b.args[0] ?? TAny);
      if (a.name === "Right" && b.name === "Left") return tEither(b.args[0] ?? TAny, a.args[0] ?? TAny);
    }
    return TAny;
  }
  resolveAlias(t, depth = 0) {
    if (!t || depth > 10) return t;
    if (t.kind === "named" && this.aliases.has(t.name) && t.args.length === 0) {
      return this.resolveAlias(this.aliases.get(t.name), depth + 1);
    }
    return t;
  }
}
export function substitute(t, subst) {
  if (!t) return t;
  if (t.kind === "var") return subst.get(t.name) ?? t;
  if (t.kind === "named") {
    if (subst.has(t.name) && t.args.length === 0 && /^[A-Z]$/.test(t.name)) return subst.get(t.name);
    return tName(t.name, t.args.map((a) => substitute(a, subst)));
  }
  if (t.kind === "tuple") return tTuple(t.items.map((a) => substitute(a, subst)));
  if (t.kind === "nullable") return tNullable(substitute(t.inner, subst));
  if (t.kind === "fun") return tFun(t.params.map((a) => substitute(a, subst)), substitute(t.result, subst), t.effects);
  return t;
}
export function unify(pattern, actual, subst, typeEnv) {
  if (!pattern || !actual) return true;
  if (pattern.kind === "var") {
    if (!subst.has(pattern.name)) subst.set(pattern.name, actual);
    return true;
  }
  if (pattern.kind === "named" && /^[A-Z]$/.test(pattern.name) && pattern.args.length === 0) {
    if (!subst.has(pattern.name)) subst.set(pattern.name, actual);
    return true;
  }
  if (pattern.kind === "named" && actual.kind === "named") {
    if (pattern.name !== actual.name) {
      if (typeEnv && !typeEnv.isSubtype(actual, pattern)) return false;
      return true;
    }
    return pattern.args.every((a, i) => unify(a, actual.args[i] ?? TAny, subst, typeEnv));
  }
  if (pattern.kind === "tuple" && actual.kind === "tuple") {
    return pattern.items.every((a, i) => unify(a, actual.items[i] ?? TAny, subst, typeEnv));
  }
  if (pattern.kind === "fun" && actual.kind === "fun") {
    const paramsOk = pattern.params.every((a, i) => unify(a, actual.params[i] ?? TAny, subst, typeEnv));
    return paramsOk && unify(pattern.result, actual.result, subst, typeEnv);
  }
  return true;
}
export function freeTypeVars(t, out = new Set()) {
  if (!t) return out;
  if (t.kind === "var") out.add(t.name);
  if (t.kind === "named") {
    if (/^[A-Z]$/.test(t.name) && t.args.length === 0) out.add(t.name);
    t.args.forEach((a) => freeTypeVars(a, out));
  }
  if (t.kind === "tuple") t.items.forEach((a) => freeTypeVars(a, out));
  if (t.kind === "fun") {
    t.params.forEach((a) => freeTypeVars(a, out));
    freeTypeVars(t.result, out);
  }
  if (t.kind === "nullable") freeTypeVars(t.inner, out);
  return out;
}
export function parseTypeName(name) {
  const builtins = {
    Int: TInt, Double: TDouble, String: TString, Boolean: TBool, Bool: TBool,
    Unit: TUnit, Any: TAny, Nothing: TNothing, Char: TChar, Long: TLong, Float: TFloat,
  };
  if (builtins[name]) return builtins[name];
  if (/^[A-Z]$/.test(name)) return tVar(name);
  return tName(name);
}
