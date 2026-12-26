let nextId = 1;
export function node(kind, props, pos) {
  return { kind, id: nextId++, pos: pos ?? { line: 1, col: 1 }, ...props };
}
export function resetNodeIds() {
  nextId = 1;
}
export const NodeKinds = [
  "Program", "Block", "ValDecl", "VarDecl", "DefDecl", "ClassDecl", "TraitDecl",
  "ObjectDecl", "EffectDecl", "ImportDecl", "TypeAlias", "IntLit", "DoubleLit",
  "StringLit", "BoolLit", "UnitLit", "NullLit", "CharLit", "InterpString",
  "Ident", "This", "Super", "Binary", "Unary", "Call", "Select", "ApplyType",
  "Lambda", "If", "While", "DoWhile", "ForComp", "Match", "CaseClause",
  "Try", "Throw", "Return", "Break", "Continue", "Assign", "TupleLit",
  "ListLit", "New", "Perform", "Handle", "HandlerClause", "PatternVar",
  "PatternWildcard", "PatternLit", "PatternCtor", "PatternTuple", "PatternAlt",
  "PatternCons", "PatternTyped",
];
export function isDeclaration(n) {
  return ["ValDecl", "VarDecl", "DefDecl", "ClassDecl", "TraitDecl", "ObjectDecl", "EffectDecl", "ImportDecl", "TypeAlias"].includes(n?.kind);
}
export function isExpression(n) {
  return n && !isDeclaration(n) && n.kind !== "Program";
}
export function childrenOf(n) {
  if (!n || typeof n !== "object") return [];
  const out = [];
  for (const key of Object.keys(n)) {
    if (key === "pos" || key === "id" || key === "kind") continue;
    const v = n[key];
    if (Array.isArray(v)) {
      for (const item of v) if (item && typeof item === "object" && item.kind) out.push(item);
    } else if (v && typeof v === "object" && v.kind) {
      out.push(v);
    }
  }
  return out;
}
export function walk(n, visitor, parent = null) {
  if (!n || typeof n !== "object" || !n.kind) return;
  const result = visitor(n, parent);
  if (result === false) return;
  for (const child of childrenOf(n)) walk(child, visitor, n);
}
export function mapAst(n, fn) {
  if (!n || typeof n !== "object" || !n.kind) return n;
  const copy = { ...n };
  for (const key of Object.keys(copy)) {
    if (key === "pos" || key === "id" || key === "kind") continue;
    const v = copy[key];
    if (Array.isArray(v)) {
      copy[key] = v.map((item) => (item && typeof item === "object" && item.kind ? mapAst(item, fn) : item));
    } else if (v && typeof v === "object" && v.kind) {
      copy[key] = mapAst(v, fn);
    }
  }
  return fn(copy) ?? copy;
}
export function findAll(n, kind) {
  const out = [];
  walk(n, (x) => {
    if (x.kind === kind) out.push(x);
  });
  return out;
}
export function collectIdents(n) {
  const names = new Set();
  walk(n, (x) => {
    if (x.kind === "Ident") names.add(x.name);
  });
  return names;
}
export function patternBindings(pattern) {
  const names = [];
  function visit(p) {
    if (!p) return;
    if (p.kind === "PatternVar") names.push(p.name);
    else if (p.kind === "PatternCtor") p.args.forEach(visit);
    else if (p.kind === "PatternTuple") p.items.forEach(visit);
    else if (p.kind === "PatternAlt") visit(p.options[0]);
    else if (p.kind === "PatternCons") { visit(p.head); visit(p.tail); }
    else if (p.kind === "PatternTyped") { if (p.name) names.push(p.name); }
  }
  visit(pattern);
  return names;
}
export function patternConstructorName(pattern) {
  if (!pattern) return null;
  if (pattern.kind === "PatternCtor") return pattern.name;
  if (pattern.kind === "PatternVar" && /^[A-Z]/.test(pattern.name)) return pattern.name;
  return null;
}
export function isWildcardPattern(pattern) {
  return pattern?.kind === "PatternWildcard" || (pattern?.kind === "PatternVar" && pattern.name === "_");
}
export function cloneAst(n) {
  return JSON.parse(JSON.stringify(n));
}
export function astStats(n) {
  const counts = {};
  let total = 0;
  let maxDepth = 0;
  function visit(x, depth) {
    if (!x?.kind) return;
    total++;
    counts[x.kind] = (counts[x.kind] ?? 0) + 1;
    maxDepth = Math.max(maxDepth, depth);
    for (const c of childrenOf(x)) visit(c, depth + 1);
  }
  visit(n, 0);
  return { total, counts, maxDepth };
}
export function literalValue(n) {
  if (!n) return { isLiteral: false };
  if (n.kind === "IntLit" || n.kind === "DoubleLit" || n.kind === "StringLit" || n.kind === "BoolLit" || n.kind === "CharLit") {
    return { isLiteral: true, value: n.value };
  }
  if (n.kind === "UnitLit") return { isLiteral: true, value: null, unit: true };
  if (n.kind === "Unary" && n.op === "-" && (n.expr.kind === "IntLit" || n.expr.kind === "DoubleLit")) {
    return { isLiteral: true, value: -n.expr.value };
  }
  return { isLiteral: false };
}
export function isPure(n) {
  if (!n) return true;
  let pure = true;
  walk(n, (x) => {
    if (["Call", "Perform", "Assign", "Throw", "Return", "While", "DoWhile", "New", "Handle"].includes(x.kind)) pure = false;
  });
  return pure;
}
export function makeLiteral(value, pos) {
  if (typeof value === "boolean") return node("BoolLit", { value }, pos);
  if (typeof value === "string") return node("StringLit", { value }, pos);
  if (typeof value === "number" && Number.isInteger(value)) return node("IntLit", { value }, pos);
  if (typeof value === "number") return node("DoubleLit", { value }, pos);
  if (value === null || value === undefined) return node("UnitLit", {}, pos);
  return null;
}
