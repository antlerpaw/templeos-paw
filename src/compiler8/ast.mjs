let nextNodeId = 1;
export function node(kind, props = {}, tok = null) {
  return {
    kind,
    id: nextNodeId++,
    line: tok ? tok.line : (props.line ?? 0),
    col: tok ? tok.col : (props.col ?? 0),
    ...props,
  };
}
export function resetNodeIds() {
  nextNodeId = 1;
}
export const NODE_KINDS = [
  "File", "Import", "FuncDecl", "MethodDecl", "VarDecl", "ConstDecl",
  "TypeDecl", "Block", "ExprStmt", "Assign", "ShortDecl", "If", "For",
  "Range", "Switch", "TypeSwitch", "CaseClause", "Select", "CommClause",
  "Return", "Break", "Continue", "Fallthrough", "Go", "Defer", "Send",
  "IncDec", "Labeled", "Empty", "Ident", "IntLit", "FloatLit", "StringLit",
  "BoolLit", "NilLit", "Binary", "Unary", "Call", "Index", "SliceExpr",
  "Selector", "CompositeLit", "KeyValue", "FuncLit", "TypeAssert",
  "Paren", "Star", "TypeExpr",
];
export function isDecl(n) {
  return ["FuncDecl", "MethodDecl", "VarDecl", "ConstDecl", "TypeDecl"].includes(n.kind);
}
export function isStmt(n) {
  return [
    "Block", "ExprStmt", "Assign", "ShortDecl", "If", "For", "Range",
    "Switch", "TypeSwitch", "Select", "Return", "Break", "Continue",
    "Fallthrough", "Go", "Defer", "Send", "IncDec", "Labeled", "Empty",
    "VarDecl", "ConstDecl", "TypeDecl",
  ].includes(n.kind);
}
export function isExpr(n) {
  return [
    "Ident", "IntLit", "FloatLit", "StringLit", "BoolLit", "NilLit",
    "Binary", "Unary", "Call", "Index", "SliceExpr", "Selector",
    "CompositeLit", "FuncLit", "TypeAssert", "Paren", "Star",
  ].includes(n.kind);
}
export function childNodes(n) {
  const out = [];
  for (const value of Object.values(n)) {
    if (Array.isArray(value)) {
      for (const item of value) if (item && typeof item === "object" && item.kind) out.push(item);
    } else if (value && typeof value === "object" && value.kind) {
      out.push(value);
    }
  }
  return out;
}
export function walk(n, visitor, parent = null) {
  if (!n || typeof n !== "object" || !n.kind) return;
  const descend = visitor(n, parent);
  if (descend === false) return;
  for (const child of childNodes(n)) walk(child, visitor, n);
}
export function findAll(n, kind) {
  const out = [];
  walk(n, (cur) => {
    if (cur.kind === kind) out.push(cur);
  });
  return out;
}
export function findFirst(n, predicate) {
  let found = null;
  walk(n, (cur) => {
    if (found) return false;
    if (predicate(cur)) {
      found = cur;
      return false;
    }
    return true;
  });
  return found;
}
export function countNodes(n) {
  let count = 0;
  walk(n, () => {
    count++;
  });
  return count;
}
export function nodeKindsUsed(n) {
  const seen = new Set();
  walk(n, (cur) => seen.add(cur.kind));
  return [...seen].sort();
}
export function funcDecls(file) {
  return file.decls.filter((d) => d.kind === "FuncDecl" || d.kind === "MethodDecl");
}
export function mainFunc(file) {
  return file.decls.find((d) => d.kind === "FuncDecl" && d.name === "main") ?? null;
}
export function initFuncs(file) {
  return file.decls.filter((d) => d.kind === "FuncDecl" && d.name === "init");
}
export function typeDecls(file) {
  return file.decls.filter((d) => d.kind === "TypeDecl");
}
export function globalVars(file) {
  return file.decls.filter((d) => d.kind === "VarDecl" || d.kind === "ConstDecl");
}
export function importedPackages(file) {
  return file.imports.map((i) => i.alias ?? i.path.split("/").at(-1));
}
export function cloneNode(n) {
  return JSON.parse(JSON.stringify(n));
}
export function describeNode(n) {
  if (!n) return "<null>";
  const extra = n.name ?? n.value ?? n.op ?? "";
  return `${n.kind}${extra !== "" ? `(${extra})` : ""}@${n.line}:${n.col}`;
}
export function treeToString(n, indent = 0) {
  const pad = "  ".repeat(indent);
  let out = `${pad}${describeNode(n)}\n`;
  for (const child of childNodes(n)) out += treeToString(child, indent + 1);
  return out;
}
export function collectIdents(n) {
  return findAll(n, "Ident").map((i) => i.name);
}
export function collectCalls(n) {
  return findAll(n, "Call");
}
export function usesGoroutines(n) {
  return findAll(n, "Go").length > 0;
}
export function usesChannels(n) {
  if (findAll(n, "Send").length > 0) return true;
  return findAll(n, "Unary").some((u) => u.op === "<-");
}
export function usesSelect(n) {
  return findAll(n, "Select").length > 0;
}
export function maxDepth(n, depth = 0) {
  let best = depth;
  for (const child of childNodes(n)) best = Math.max(best, maxDepth(child, depth + 1));
  return best;
}
export function sourceSpan(n) {
  return { line: n.line, col: n.col };
}
