export const CHILD_KEYS = {
  program: ["body"],
  block: ["body"],
  decl: [],
  fnDecl: ["body"],
  fnExpr: ["body"],
  if: ["cond", "then", "els"],
  ifLet: ["cond", "then", "els"],
  while: ["cond", "body"],
  doWhile: ["cond", "body"],
  loop: ["body"],
  forIn: ["iterable", "body"],
  for: ["init", "cond", "step", "body"],
  return: ["value"],
  throw: ["value"],
  exprStmt: ["expr"],
  match: ["subject"],
  try: ["body", "catchBody", "finallyBody"],
  export: ["declaration"],
  struct: [],
  enum: [],
  import: [],
  break: [],
  continue: [],
  literal: [],
  ident: [],
  interp: [],
  array: ["elements"],
  object: [],
  spread: ["value"],
  call: ["callee", "args"],
  index: ["object", "index"],
  member: ["object"],
  unary: ["operand"],
  binary: ["left", "right"],
  range: ["left", "right"],
  ternary: ["cond", "then", "els"],
  assign: ["target", "value"],
};
export function childNodes(node) {
  if (!node || typeof node !== "object") {
    return [];
  }
  const out = [];
  const push = (value) => {
    if (Array.isArray(value)) {
      for (const item of value) {
        push(item);
      }
      return;
    }
    if (value && typeof value === "object" && typeof value.kind === "string") {
      out.push(value);
    }
  };
  for (const key of CHILD_KEYS[node.kind] ?? []) {
    push(node[key]);
  }
  if (node.kind === "decl") {
    for (const decl of node.decls) {
      push(decl.init);
    }
  }
  if (node.kind === "fnDecl" || node.kind === "fnExpr") {
    for (const param of node.params) {
      push(param.def);
    }
  }
  if (node.kind === "object") {
    for (const prop of node.props) {
      push(prop.value);
    }
  }
  if (node.kind === "interp") {
    for (const part of node.parts) {
      push(part.expr);
    }
  }
  if (node.kind === "match") {
    for (const arm of node.arms) {
      push(arm.guard);
      push(arm.body);
      if (arm.pattern && arm.pattern.type === "literal") {
        push(arm.pattern.value);
      }
    }
  }
  if (node.kind === "struct") {
    for (const field of node.fields) {
      push(field.def);
    }
  }
  if (node.kind === "enum") {
    for (const variant of node.variants) {
      push(variant.value);
    }
  }
  return out;
}
export function walk(node, visitor, parent = null, depth = 0) {
  if (!node || typeof node.kind !== "string") {
    return;
  }
  const action = visitor(node, parent, depth);
  if (action === false) {
    return;
  }
  for (const child of childNodes(node)) {
    walk(child, visitor, node, depth + 1);
  }
  if (typeof visitor.exit === "function") {
    visitor.exit(node, parent, depth);
  }
}
export function findAll(node, predicate) {
  const out = [];
  walk(node, (current, parent, depth) => {
    if (predicate(current, parent, depth)) {
      out.push(current);
    }
  });
  return out;
}
export function findFirst(node, predicate) {
  let found = null;
  walk(node, (current, parent, depth) => {
    if (found) {
      return false;
    }
    if (predicate(current, parent, depth)) {
      found = current;
      return false;
    }
    return undefined;
  });
  return found;
}
export function countNodes(node) {
  let count = 0;
  walk(node, () => {
    count += 1;
  });
  return count;
}
export function maxDepth(node) {
  let deepest = 0;
  walk(node, (current, parent, depth) => {
    if (depth > deepest) {
      deepest = depth;
    }
  });
  return deepest;
}
export function cloneAst(node) {
  if (node === null || typeof node !== "object") {
    return node;
  }
  if (Array.isArray(node)) {
    return node.map((item) => cloneAst(item));
  }
  const out = {};
  for (const [key, value] of Object.entries(node)) {
    out[key] = cloneAst(value);
  }
  return out;
}
export function stripLoc(node) {
  if (node === null || typeof node !== "object") {
    return node;
  }
  if (Array.isArray(node)) {
    return node.map((item) => stripLoc(item));
  }
  const out = {};
  for (const [key, value] of Object.entries(node)) {
    if (key === "loc" || key.endsWith("Loc") || key === "leadingComments") {
      continue;
    }
    out[key] = stripLoc(value);
  }
  return out;
}
export function astEquals(a, b) {
  return JSON.stringify(stripLoc(a)) === JSON.stringify(stripLoc(b));
}
export function locContains(loc, line, col) {
  if (!loc) {
    return false;
  }
  if (line < loc.line || line > loc.endLine) {
    return false;
  }
  if (line === loc.line && col < loc.col) {
    return false;
  }
  if (line === loc.endLine && col > loc.endCol) {
    return false;
  }
  return true;
}
export function locSize(loc) {
  if (!loc) {
    return Number.POSITIVE_INFINITY;
  }
  return loc.endOffset - loc.offset;
}
export function nodeAtPosition(root, line, col) {
  let best = null;
  walk(root, (node) => {
    if (!locContains(node.loc, line, col)) {
      return false;
    }
    if (!best || locSize(node.loc) <= locSize(best.loc)) {
      best = node;
    }
    return undefined;
  });
  return best;
}
export function pathToPosition(root, line, col) {
  const path = [];
  const visit = (node) => {
    if (!locContains(node.loc, line, col)) {
      return false;
    }
    path.push(node);
    for (const child of childNodes(node)) {
      if (visit(child)) {
        return true;
      }
    }
    return true;
  };
  visit(root);
  return path;
}
export function parentMap(root) {
  const map = new Map();
  walk(root, (node, parent) => {
    if (parent) {
      map.set(node, parent);
    }
  });
  return map;
}
export function ancestorsOf(root, target) {
  const map = parentMap(root);
  const out = [];
  let current = map.get(target);
  while (current) {
    out.push(current);
    current = map.get(current);
  }
  return out;
}
export function printAst(node, indent = 0) {
  const pad = "  ".repeat(indent);
  if (!node || typeof node.kind !== "string") {
    return `${pad}<none>`;
  }
  let label = node.kind;
  if (node.name) {
    label += ` ${node.name}`;
  }
  if (node.kind === "literal") {
    label += ` ${JSON.stringify(node.value)}`;
  }
  if (node.op) {
    label += ` ${node.op}`;
  }
  if (node.loc) {
    label += ` @${node.loc.line}:${node.loc.col}`;
  }
  const lines = [pad + label];
  if (node.kind === "decl") {
    for (const decl of node.decls) {
      lines.push(`${pad}  ${node.declKind} ${decl.name}`);
      if (decl.init) {
        lines.push(printAst(decl.init, indent + 2));
      }
    }
  }
  for (const child of childNodes(node)) {
    if (node.kind === "decl") {
      continue;
    }
    lines.push(printAst(child, indent + 1));
  }
  return lines.join("\n");
}
export function collectIdents(node) {
  return findAll(node, (current) => current.kind === "ident");
}
export function collectCalls(node) {
  return findAll(node, (current) => current.kind === "call");
}
export function functionNodes(node) {
  return findAll(node, (current) => current.kind === "fnDecl" || current.kind === "fnExpr");
}
export function isStatementKind(kind) {
  return [
    "decl",
    "fnDecl",
    "if",
    "ifLet",
    "while",
    "doWhile",
    "loop",
    "for",
    "forIn",
    "return",
    "break",
    "continue",
    "match",
    "try",
    "throw",
    "import",
    "export",
    "struct",
    "enum",
    "exprStmt",
    "block",
  ].includes(kind);
}
export function replaceNode(root, target, replacement) {
  let replaced = false;
  const visit = (value) => {
    if (replaced) {
      return value;
    }
    if (value === target) {
      replaced = true;
      return replacement;
    }
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i += 1) {
        value[i] = visit(value[i]);
      }
      return value;
    }
    if (value && typeof value === "object") {
      for (const key of Object.keys(value)) {
        if (key === "loc" || key.endsWith("Loc")) {
          continue;
        }
        value[key] = visit(value[key]);
      }
    }
    return value;
  };
  const result = visit(root);
  return {
    root: result,
    replaced,
  };
}
export function renameIdentNodes(root, oldName, newName) {
  let count = 0;
  walk(root, (node) => {
    if (node.kind === "ident" && node.name === oldName) {
      node.name = newName;
      count += 1;
    }
  });
  return count;
}
export function summarizeAst(root) {
  const byKind = {};
  let literals = 0;
  let calls = 0;
  walk(root, (node) => {
    byKind[node.kind] = (byKind[node.kind] ?? 0) + 1;
    if (node.kind === "literal") {
      literals += 1;
    }
    if (node.kind === "call") {
      calls += 1;
    }
  });
  return {
    nodes: countNodes(root),
    maxDepth: maxDepth(root),
    byKind,
    literals,
    calls,
    functions: functionNodes(root).length,
  };
}
