export function node(kind, pos, fields = {}) {
  return { kind, pos, ...fields };
}

export const DECL_KINDS = new Set([
  "FunDecl", "ClassDecl", "ObjectDecl", "InterfaceDecl", "PropertyDecl",
  "TypeAliasDecl",
]);

export const STMT_KINDS = new Set([
  "Block", "ValDecl", "VarDecl", "ExprStmt", "Return", "Break", "Continue",
  "Throw", "For", "While", "DoWhile", "Try", "DestructureDecl",
]);

export function isDeclaration(n) {
  return Boolean(n && DECL_KINDS.has(n.kind));
}

export function childNodes(n) {
  const out = [];
  if (!n || typeof n !== "object") return out;
  for (const [key, value] of Object.entries(n)) {
    if (key === "pos" || key === "typeRef" || key === "inferredType") continue;
    if (n.kind === "Program" && (key === "declarations" || key === "statements")) continue;
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item && typeof item === "object" && typeof item.kind === "string") out.push(item);
        else if (item && typeof item === "object") out.push(...childNodes(item));
      }
    } else if (value && typeof value === "object" && typeof value.kind === "string") {
      out.push(value);
    } else if (value && typeof value === "object" && key !== "modifiers") {
      out.push(...childNodes(value));
    }
  }
  return out;
}

export function walk(n, visitor, parent = null) {
  if (!n || typeof n !== "object" || typeof n.kind !== "string") return;
  const result = visitor(n, parent);
  if (result === false) return;
  for (const child of childNodes(n)) walk(child, visitor, n);
}

export function findAll(n, kind) {
  const out = [];
  walk(n, (cur) => {
    if (cur.kind === kind) out.push(cur);
  });
  return out;
}

export function containsKind(n, kinds) {
  const set = kinds instanceof Set ? kinds : new Set(kinds);
  let found = false;
  walk(n, (cur) => {
    if (set.has(cur.kind)) {
      found = true;
      return false;
    }
    return true;
  });
  return found;
}

function indent(level) {
  return "  ".repeat(level);
}

export function printAst(n, level = 0) {
  if (!n || typeof n !== "object") return String(n);
  const pad = indent(level);
  const label = describeNode(n);
  const children = childNodes(n);
  if (children.length === 0) return `${pad}${label}`;
  const lines = [`${pad}${label}`];
  for (const child of children) lines.push(printAst(child, level + 1));
  return lines.join("\n");
}

export function describeNode(n) {
  switch (n.kind) {
    case "Program": return "Program";
    case "FunDecl": return `FunDecl ${n.suspend ? "suspend " : ""}${n.receiverType ? n.receiverType.name + "." : ""}${n.name}`;
    case "ClassDecl": return `ClassDecl ${n.data ? "data " : ""}${n.name}`;
    case "ObjectDecl": return `ObjectDecl ${n.name}`;
    case "InterfaceDecl": return `InterfaceDecl ${n.name}`;
    case "ValDecl": return `ValDecl ${n.name}`;
    case "VarDecl": return `VarDecl ${n.name}`;
    case "PropertyDecl": return `PropertyDecl ${n.mutable ? "var" : "val"} ${n.name}`;
    case "Ident": return `Ident ${n.name}`;
    case "IntLit": return `IntLit ${n.value}`;
    case "DoubleLit": return `DoubleLit ${n.value}`;
    case "BoolLit": return `BoolLit ${n.value}`;
    case "NullLit": return "NullLit";
    case "StringLit": return `StringLit ${JSON.stringify(n.parts.map((p) => p.kind === "text" ? p.value : "$...").join(""))}`;
    case "Binary": return `Binary ${n.op}`;
    case "Unary": return `Unary ${n.op}`;
    case "Postfix": return `Postfix ${n.op}`;
    case "Call": return "Call";
    case "Member": return `Member .${n.name}${n.safe ? " (safe)" : ""}`;
    case "Index": return "Index";
    case "Lambda": return "Lambda";
    case "When": return "When";
    case "If": return "If";
    case "For": return `For ${n.variable}`;
    case "While": return "While";
    case "Return": return "Return";
    case "Block": return "Block";
    default: return n.kind;
  }
}

export function param(name, pos, opts = {}) {
  return {
    kind: "Param",
    pos,
    name,
    typeRef: opts.typeRef ?? null,
    defaultValue: opts.defaultValue ?? null,
    vararg: Boolean(opts.vararg),
    property: opts.property ?? null,
    modifiers: opts.modifiers ?? [],
  };
}

export function typeRef(name, pos, opts = {}) {
  return {
    kind: "TypeRef",
    pos,
    name,
    args: opts.args ?? [],
    nullable: Boolean(opts.nullable),
    function: opts.function ?? null,
  };
}

export function cloneNode(n) {
  if (!n || typeof n !== "object") return n;
  if (Array.isArray(n)) return n.map(cloneNode);
  const out = {};
  for (const [key, value] of Object.entries(n)) {
    if (key === "pos") out[key] = value;
    else if (value && typeof value === "object") out[key] = cloneNode(value);
    else out[key] = value;
  }
  return out;
}

export function collectDeclaredNames(program) {
  const names = [];
  for (const decl of program.declarations ?? []) {
    if (decl.name) names.push(decl.name);
  }
  return names;
}

export function isSuspendLambdaCandidate(n) {
  return Boolean(n && (n.kind === "Lambda" || n.kind === "AnonFun"));
}
