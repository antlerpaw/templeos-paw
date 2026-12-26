import { childNodes } from "./ast.mjs";
export const BUILTINS = new Map([
  ["print", "fn print(value) — write a value to output"],
  ["len", "fn len(value) — length of string, array or object"],
  ["push", "fn push(array, value) — append and return array"],
  ["pop", "fn pop(array) — remove and return last element"],
  ["str", "fn str(value) — convert to string"],
  ["num", "fn num(value) — convert to number"],
  ["int", "fn int(value) — truncate to integer"],
  ["abs", "fn abs(value) — absolute value"],
  ["min", "fn min(a, b) — smaller value"],
  ["max", "fn max(a, b) — larger value"],
  ["floor", "fn floor(value) — round down"],
  ["ceil", "fn ceil(value) — round up"],
  ["sqrt", "fn sqrt(value) — square root"],
  ["keys", "fn keys(object) — array of keys"],
  ["values", "fn values(object) — array of values"],
  ["type", "fn type(value) — type name as string"],
  ["range", "fn range(end) — array 0..end"],
  ["assert", "fn assert(cond, message) — throw when false"],
]);
export class Scope {
  constructor(kind, parent, node) {
    this.kind = kind;
    this.parent = parent;
    this.node = node;
    this.declarations = new Map();
    this.children = [];
    if (parent) {
      parent.children.push(this);
    }
  }
  declare(decl) {
    const existing = this.declarations.get(decl.name);
    if (existing) {
      existing.redeclarations.push(decl);
      return existing;
    }
    decl.scope = this;
    decl.references = [];
    decl.redeclarations = [];
    this.declarations.set(decl.name, decl);
    return decl;
  }
  lookup(name) {
    let scope = this;
    while (scope) {
      if (scope.declarations.has(name)) {
        return scope.declarations.get(name);
      }
      scope = scope.parent;
    }
    return null;
  }
  lookupOwn(name) {
    return this.declarations.get(name) ?? null;
  }
  visibleNames() {
    const names = new Map();
    let scope = this;
    while (scope) {
      for (const [name, decl] of scope.declarations) {
        if (!names.has(name)) {
          names.set(name, decl);
        }
      }
      scope = scope.parent;
    }
    return names;
  }
  depth() {
    let depth = 0;
    let scope = this.parent;
    while (scope) {
      depth += 1;
      scope = scope.parent;
    }
    return depth;
  }
}
export function analyze(program) {
  const rootScope = new Scope("module", null, program);
  const declarations = [];
  const references = [];
  const scopes = [rootScope];
  const nodeScope = new Map();
  function newScope(kind, parent, node) {
    const scope = new Scope(kind, parent, node);
    scopes.push(scope);
    return scope;
  }
  function declare(scope, name, kind, nameLoc, node, extra = {}) {
    const decl = scope.declare({
      name,
      kind,
      nameLoc,
      node,
      ...extra,
    });
    if (!declarations.includes(decl)) {
      declarations.push(decl);
    }
    return decl;
  }
  function addReference(scope, name, nameLoc, node, access) {
    const target = scope.lookup(name);
    const reference = {
      name,
      nameLoc,
      node,
      scope,
      target,
      access,
      builtin: !target && BUILTINS.has(name),
    };
    references.push(reference);
    if (target) {
      target.references.push(reference);
    }
    return reference;
  }
  function visitPattern(pattern, scope) {
    if (!pattern) {
      return;
    }
    if (pattern.type === "bind") {
      declare(scope, pattern.name, "pattern", pattern.nameLoc, pattern);
      return;
    }
    if (pattern.type === "tag") {
      for (const bind of pattern.binds) {
        visitPattern(bind, scope);
      }
      return;
    }
    if (pattern.type === "array") {
      for (const element of pattern.elements) {
        visitPattern(element, scope);
      }
      return;
    }
    if (pattern.type === "literal") {
      visit(pattern.value, scope);
    }
  }
  function visitFunction(node, scope) {
    const fnScope = newScope("function", scope, node);
    nodeScope.set(node, fnScope);
    if (node.kind === "fnExpr" && node.name) {
      declare(fnScope, node.name, "function", node.nameLoc, node);
    }
    for (const param of node.params) {
      if (param.def) {
        visit(param.def, fnScope);
      }
      declare(fnScope, param.name, "param", param.nameLoc, node, {
        rest: param.rest,
        hasDefault: Boolean(param.def),
      });
    }
    visitBlockBody(node.body, fnScope);
  }
  function visitBlockBody(block, scope) {
    if (!block) {
      return;
    }
    nodeScope.set(block, scope);
    for (const stmt of block.body) {
      visit(stmt, scope);
    }
  }
  function visit(node, scope) {
    if (!node || typeof node.kind !== "string") {
      return;
    }
    nodeScope.set(node, scope);
    switch (node.kind) {
      case "program":
      case "block": {
        const inner = node.kind === "block" && !node.implicit ? newScope("block", scope, node) : scope;
        nodeScope.set(node, inner);
        hoist(node.body, inner);
        for (const stmt of node.body) {
          visit(stmt, inner);
        }
        return;
      }
      case "decl": {
        for (const decl of node.decls) {
          if (decl.init) {
            visit(decl.init, scope);
          }
          declare(scope, decl.name, node.declKind, decl.nameLoc, node, {
            hasInit: Boolean(decl.init),
            exported: Boolean(node.exported),
          });
        }
        return;
      }
      case "fnDecl": {
        if (!scope.lookupOwn(node.name)) {
          declare(scope, node.name, "function", node.nameLoc, node, {
            params: node.params.map((param) => param.name),
            exported: Boolean(node.exported),
          });
        }
        visitFunction(node, scope);
        return;
      }
      case "fnExpr": {
        visitFunction(node, scope);
        return;
      }
      case "struct": {
        if (!scope.lookupOwn(node.name)) {
          declare(scope, node.name, "struct", node.nameLoc, node, {
            fields: node.fields.map((field) => field.name),
            exported: Boolean(node.exported),
          });
        } else {
          const existing = scope.lookupOwn(node.name);
          existing.fields = node.fields.map((field) => field.name);
        }
        for (const field of node.fields) {
          if (field.def) {
            visit(field.def, scope);
          }
        }
        return;
      }
      case "enum": {
        if (!scope.lookupOwn(node.name)) {
          declare(scope, node.name, "enum", node.nameLoc, node, {
            variants: node.variants.map((variant) => variant.name),
            exported: Boolean(node.exported),
          });
        } else {
          const existing = scope.lookupOwn(node.name);
          existing.variants = node.variants.map((variant) => variant.name);
        }
        for (const variant of node.variants) {
          declare(scope, variant.name, "variant", variant.nameLoc, node);
          if (variant.value) {
            visit(variant.value, scope);
          }
        }
        return;
      }
      case "import": {
        for (const name of node.names) {
          declare(scope, name.alias, "import", name.aliasLoc, node, {
            source: node.source,
            importedName: name.name,
          });
        }
        return;
      }
      case "export": {
        if (node.declaration) {
          visit(node.declaration, scope);
        }
        for (const name of node.names) {
          addReference(scope, name.name, name.nameLoc, node, "read");
        }
        return;
      }
      case "forIn": {
        visit(node.iterable, scope);
        const inner = newScope("for", scope, node);
        declare(inner, node.name, "forVar", node.nameLoc, node);
        visitBlockBody(node.body, inner);
        return;
      }
      case "for": {
        const inner = newScope("for", scope, node);
        if (node.init) {
          visit(node.init, inner);
        }
        if (node.cond) {
          visit(node.cond, inner);
        }
        if (node.step) {
          visit(node.step, inner);
        }
        visitBlockBody(node.body, inner);
        return;
      }
      case "ifLet": {
        visit(node.cond, scope);
        const inner = newScope("block", scope, node);
        declare(inner, node.name, "let", node.nameLoc, node);
        visitBlockBody(node.then, inner);
        if (node.els) {
          visit(node.els, scope);
        }
        return;
      }
      case "match": {
        visit(node.subject, scope);
        for (const arm of node.arms) {
          const inner = newScope("match", scope, arm.body);
          visitPattern(arm.pattern, inner);
          if (arm.guard) {
            visit(arm.guard, inner);
          }
          visitBlockBody(arm.body, inner);
        }
        return;
      }
      case "try": {
        visit(node.body, scope);
        if (node.catchBody) {
          const inner = newScope("catch", scope, node.catchBody);
          if (node.catchParam) {
            declare(inner, node.catchParam.name, "catch", node.catchParam.nameLoc, node);
          }
          visitBlockBody(node.catchBody, inner);
        }
        if (node.finallyBody) {
          visit(node.finallyBody, scope);
        }
        return;
      }
      case "ident": {
        addReference(scope, node.name, node.nameLoc ?? node.loc, node, "read");
        return;
      }
      case "assign": {
        if (node.target.kind === "ident") {
          addReference(scope, node.target.name, node.target.nameLoc ?? node.target.loc, node.target, node.op === "=" ? "write" : "readwrite");
        } else {
          visit(node.target, scope);
        }
        visit(node.value, scope);
        return;
      }
      case "unary": {
        if ((node.op === "++" || node.op === "--") && node.operand.kind === "ident") {
          addReference(scope, node.operand.name, node.operand.nameLoc ?? node.operand.loc, node.operand, "readwrite");
          return;
        }
        visit(node.operand, scope);
        return;
      }
      case "object": {
        for (const prop of node.props) {
          if (prop.shorthand) {
            addReference(scope, prop.key, prop.keyLoc, prop.value, "read");
          } else {
            visit(prop.value, scope);
          }
        }
        return;
      }
      default: {
        for (const child of childNodes(node)) {
          visit(child, scope);
        }
      }
    }
  }
  function hoist(body, scope) {
    for (const stmt of body) {
      if (stmt.kind === "fnDecl") {
        declare(scope, stmt.name, "function", stmt.nameLoc, stmt, {
          params: stmt.params.map((param) => param.name),
          exported: Boolean(stmt.exported),
        });
      }
      if (stmt.kind === "struct" || stmt.kind === "enum") {
        declare(scope, stmt.name, stmt.kind, stmt.nameLoc, stmt, {
          exported: Boolean(stmt.exported),
        });
      }
    }
  }
  hoist(program.body, rootScope);
  for (const stmt of program.body) {
    visit(stmt, rootScope);
  }
  return {
    program,
    rootScope,
    scopes,
    declarations,
    references,
    nodeScope,
    undefinedReferences: references.filter((ref) => !ref.target && !ref.builtin),
    unusedDeclarations: declarations.filter((decl) => decl.references.length === 0),
  };
}
export function declarationAt(analysis, line, col) {
  for (const decl of analysis.declarations) {
    const loc = decl.nameLoc;
    if (loc && loc.line === line && col >= loc.col && col < loc.endCol) {
      return decl;
    }
  }
  for (const ref of analysis.references) {
    const loc = ref.nameLoc;
    if (loc && loc.line === line && col >= loc.col && col < loc.endCol) {
      return ref.target;
    }
  }
  return null;
}
export function referenceAt(analysis, line, col) {
  for (const ref of analysis.references) {
    const loc = ref.nameLoc;
    if (loc && loc.line === line && col >= loc.col && col < loc.endCol) {
      return ref;
    }
  }
  return null;
}
export function scopeAt(analysis, line, col) {
  let best = analysis.rootScope;
  let bestSize = Number.POSITIVE_INFINITY;
  for (const scope of analysis.scopes) {
    const loc = scope.node ? scope.node.loc : null;
    if (!loc) {
      continue;
    }
    const inside =
      (line > loc.line || (line === loc.line && col >= loc.col)) &&
      (line < loc.endLine || (line === loc.endLine && col <= loc.endCol));
    if (inside && loc.endOffset - loc.offset < bestSize) {
      best = scope;
      bestSize = loc.endOffset - loc.offset;
    }
  }
  return best;
}
export function describeDeclaration(decl) {
  if (!decl) {
    return null;
  }
  if (decl.kind === "function") {
    const params = (decl.params ?? []).join(", ");
    return `fn ${decl.name}(${params})`;
  }
  if (decl.kind === "struct") {
    return `struct ${decl.name} { ${(decl.fields ?? []).join(", ")} }`;
  }
  if (decl.kind === "enum") {
    return `enum ${decl.name} { ${(decl.variants ?? []).join(", ")} }`;
  }
  if (decl.kind === "import") {
    return `import ${decl.name} from ${JSON.stringify(decl.source)}`;
  }
  if (decl.kind === "param") {
    return `param ${decl.name}`;
  }
  return `${decl.kind} ${decl.name}`;
}
export function cyclomaticComplexity(fnNode) {
  let complexity = 1;
  const visit = (node) => {
    if (!node || typeof node.kind !== "string") {
      return;
    }
    if (node !== fnNode && (node.kind === "fnDecl" || node.kind === "fnExpr")) {
      return;
    }
    if (["if", "ifLet", "while", "doWhile", "for", "forIn", "ternary"].includes(node.kind)) {
      complexity += 1;
    }
    if (node.kind === "binary" && ["and", "or", "&&", "||"].includes(node.op)) {
      complexity += 1;
    }
    if (node.kind === "match") {
      complexity += Math.max(0, node.arms.length - 1);
    }
    if (node.kind === "try" && node.catchBody) {
      complexity += 1;
    }
    for (const child of childNodes(node)) {
      visit(child);
    }
    if (node.kind === "decl") {
      for (const decl of node.decls) {
        visit(decl.init);
      }
    }
  };
  visit(fnNode.body ?? fnNode);
  return complexity;
}
export function nestingDepth(node, depth = 0) {
  if (!node || typeof node.kind !== "string") {
    return depth;
  }
  const nesting = ["if", "ifLet", "while", "doWhile", "for", "forIn", "loop", "match", "try"].includes(node.kind);
  const own = nesting ? depth + 1 : depth;
  let deepest = own;
  for (const child of childNodes(node)) {
    if (child.kind === "fnDecl" || child.kind === "fnExpr") {
      continue;
    }
    deepest = Math.max(deepest, nestingDepth(child, own));
  }
  return deepest;
}
