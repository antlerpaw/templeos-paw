export function node(kind, line, col, fields = {}) {
  return { kind, line: line ?? 1, col: col ?? 1, ...fields };
}
export const STATEMENT_KINDS = new Set([
  "program",
  "block",
  "decl",
  "fnDecl",
  "classDecl",
  "if",
  "while",
  "for",
  "forOf",
  "forIn",
  "return",
  "break",
  "continue",
  "try",
  "throw",
  "import",
  "exportDecl",
  "exportList",
  "exprStmt",
  "empty",
]);
export const EXPRESSION_KINDS = new Set([
  "num",
  "str",
  "bool",
  "null",
  "ident",
  "this",
  "array",
  "object",
  "fnExpr",
  "arrow",
  "call",
  "new",
  "member",
  "index",
  "unary",
  "binary",
  "logical",
  "ternary",
  "assign",
  "update",
  "await",
  "superCall",
  "superMember",
  "interp",
  "spread",
]);
export function isStatement(value) {
  return Boolean(value) && STATEMENT_KINDS.has(value.kind);
}
export function isExpression(value) {
  return Boolean(value) && EXPRESSION_KINDS.has(value.kind);
}
export function childNodes(value) {
  const children = [];
  if (!value || typeof value !== "object") {
    return children;
  }
  for (const [key, field] of Object.entries(value)) {
    if (key === "typeAnn" || key === "returnType" || key === "typeArgs") {
      continue;
    }
    if (Array.isArray(field)) {
      for (const item of field) {
        if (item && typeof item === "object" && typeof item.kind === "string") {
          children.push(item);
        } else if (item && typeof item === "object") {
          children.push(...childNodes(item));
        }
      }
      continue;
    }
    if (field && typeof field === "object" && typeof field.kind === "string") {
      children.push(field);
    } else if (field && typeof field === "object" && key !== "pos") {
      children.push(...childNodes(field));
    }
  }
  return children;
}
export function walkAst(root, visitor, parent = null) {
  if (!root || typeof root.kind !== "string") {
    return;
  }
  const action = visitor(root, parent);
  if (action === false) {
    return;
  }
  for (const child of childNodes(root)) {
    walkAst(child, visitor, root);
  }
}
export function findNodes(root, predicate) {
  const found = [];
  walkAst(root, (current, parent) => {
    if (predicate(current, parent)) {
      found.push(current);
    }
  });
  return found;
}
export function countNodes(root) {
  let count = 0;
  walkAst(root, () => {
    count += 1;
  });
  return count;
}
export function cloneAst(value) {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => cloneAst(item));
  }
  const copy = {};
  for (const [key, field] of Object.entries(value)) {
    copy[key] = cloneAst(field);
  }
  return copy;
}
export function collectDeclaredNames(program) {
  const names = [];
  for (const statement of program.body ?? []) {
    const target =
      statement.kind === "exportDecl" ? statement.declaration : statement;
    if (target.kind === "decl") {
      for (const declarator of target.declarations) {
        names.push(declarator.name);
      }
    } else if (target.kind === "fnDecl" || target.kind === "classDecl") {
      names.push(target.name);
    }
  }
  return names;
}
export function collectExports(program) {
  const exports = [];
  for (const statement of program.body ?? []) {
    if (statement.kind === "exportDecl") {
      const declaration = statement.declaration;
      if (declaration.kind === "decl") {
        for (const declarator of declaration.declarations) {
          exports.push({ local: declarator.name, exported: declarator.name });
        }
      } else if (declaration.name) {
        exports.push({ local: declaration.name, exported: declaration.name });
      }
    } else if (statement.kind === "exportList") {
      for (const specifier of statement.specifiers) {
        exports.push({ local: specifier.local, exported: specifier.exported });
      }
    }
  }
  return exports;
}
export function collectImports(program) {
  const imports = [];
  for (const statement of program.body ?? []) {
    if (statement.kind === "import") {
      imports.push({
        source: statement.source,
        specifiers: statement.specifiers.map((specifier) => ({ ...specifier })),
        line: statement.line,
        col: statement.col,
      });
    }
  }
  return imports;
}
export function printAst(root, indent = 0) {
  const lines = [];
  const pad = "  ".repeat(indent);
  if (!root || typeof root.kind !== "string") {
    return `${pad}${String(root)}`;
  }
  let label = `${pad}${root.kind} @${root.line}:${root.col}`;
  if (root.name !== undefined) {
    label += ` ${root.name}`;
  }
  if (root.op !== undefined) {
    label += ` ${root.op}`;
  }
  if (root.value !== undefined && typeof root.value !== "object") {
    label += ` ${JSON.stringify(root.value)}`;
  }
  lines.push(label);
  for (const child of childNodes(root)) {
    lines.push(printAst(child, indent + 1));
  }
  return lines.join("\n");
}
export function astStats(program) {
  const byKind = {};
  let maxDepth = 0;
  const visit = (current, depth) => {
    byKind[current.kind] = (byKind[current.kind] ?? 0) + 1;
    maxDepth = Math.max(maxDepth, depth);
    for (const child of childNodes(current)) {
      visit(child, depth + 1);
    }
  };
  visit(program, 0);
  return {
    nodes: Object.values(byKind).reduce((sum, count) => sum + count, 0),
    maxDepth,
    byKind,
    exports: collectExports(program).map((entry) => entry.exported),
    imports: collectImports(program).map((entry) => entry.source),
  };
}
export function isPureExpression(expr) {
  if (!expr) {
    return true;
  }
  switch (expr.kind) {
    case "num":
    case "str":
    case "bool":
    case "null":
    case "ident":
    case "this":
      return true;
    case "array":
      return expr.elements.every((element) => isPureExpression(element));
    case "object":
      return expr.properties.every((property) => isPureExpression(property.value));
    case "unary":
      return expr.op !== "typeof" && isPureExpression(expr.argument);
    case "binary":
    case "logical":
      return isPureExpression(expr.left) && isPureExpression(expr.right);
    case "ternary":
      return (
        isPureExpression(expr.test) &&
        isPureExpression(expr.consequent) &&
        isPureExpression(expr.alternate)
      );
    case "member":
      return isPureExpression(expr.object);
    case "index":
      return isPureExpression(expr.object) && isPureExpression(expr.index);
    case "interp":
      return expr.parts.every(
        (part) => part.text !== undefined || isPureExpression(part.expr),
      );
    default:
      return false;
  }
}
export function expressionContainsKind(expr, kinds) {
  let found = false;
  walkAst(expr, (current) => {
    if (kinds.has(current.kind)) {
      found = true;
      return false;
    }
    return true;
  });
  return found;
}
