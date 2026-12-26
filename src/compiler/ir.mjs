import {
  INT, FLOAT, BOOL, STRING, VOID, UNKNOWN, arrayOf, cloneType,
  resolveUnknown, typeToString, isArrayType, CompileError,
} from "./types.mjs";
let nextId = 1;
export function freshId(prefix) {
  return `${prefix}$${nextId++}`;
}
export function resetIds() {
  nextId = 1;
}
export function constNode(value, type, line = null) {
  return { kind: "const", value, type, line };
}
export function varNode(name, type, isGlobal = false, line = null) {
  return { kind: "var", name, type, global: isGlobal, line };
}
export function binaryNode(op, left, right, type, line = null) {
  return { kind: "binary", op, left, right, type, leftType: left.type, rightType: right.type, line };
}
export function convertNode(expr, toType) {
  if (expr.type === toType) return expr;
  return { kind: "convert", expr, type: toType, fromType: expr.type, line: expr.line };
}
export function cloneIR(node) {
  return structuredClone(node);
}
class RenameScope {
  constructor(parent = null) {
    this.parent = parent;
    this.names = new Map();
  }
  define(orig, renamed, type, isGlobal = false, isConst = false) {
    const entry = { orig, renamed, type, global: isGlobal, const: isConst };
    this.names.set(orig, entry);
    return entry;
  }
  lookup(orig) {
    for (let s = this; s; s = s.parent) {
      if (s.names.has(orig)) return s.names.get(orig);
    }
    return null;
  }
}
export class IRLowering {
  constructor(program, checkResult) {
    this.program = program;
    this.functions = checkResult.functions;
    this.globals = [];
    this.globalScope = new RenameScope();
    this.irFunctions = [];
    this.stringLiterals = new Map();
  }
  lower() {
    resetIds();
    this.declareGlobals();
    const mainBody = this.lowerMainBody();
    for (const sig of this.functions.values()) {
      this.irFunctions.push(this.lowerFunction(sig));
    }
    const mainReturn = this.mainReturnType(mainBody);
    const main = {
      name: "main",
      params: [],
      returnType: mainReturn,
      body: mainBody,
      line: 1,
      isMain: true,
      exported: true,
    };
    return {
      functions: [main, ...this.irFunctions],
      globals: this.globals,
      main,
    };
  }
  declareGlobals() {
    for (const stmt of this.program.body) {
      if (stmt.kind !== "decl") continue;
      for (const d of stmt.decls) {
        if (d.init?.kind === "fnExpr") continue;
        const type = resolveUnknown(d.declaredType ?? d.resolvedType ?? UNKNOWN, INT);
        const entry = this.globalScope.define(d.name, d.name, type, true, stmt.declKind === "const");
        this.globals.push({ name: d.name, type, const: stmt.declKind === "const", line: d.line, entry });
      }
    }
  }
  mainReturnType(body) {
    for (const stmt of body) {
      if (stmt.kind === "return" && stmt.value) return stmt.value.type;
    }
    const last = body[body.length - 1];
    if (last?.kind === "exprStmt" && last.expr.type !== VOID) {
      last.kind = "return";
      last.value = last.expr;
      delete last.expr;
      return last.value.type;
    }
    body.push({ kind: "return", value: constNode(0, INT), line: null });
    return INT;
  }
  lowerMainBody() {
    const body = [];
    for (const stmt of this.program.body) {
      if (stmt.kind === "fnDecl") continue;
      if (stmt.kind === "decl" && stmt.decls.every((d) => d.init?.kind === "fnExpr")) continue;
      body.push(...this.lowerStatement(stmt, this.globalScope, true));
    }
    return body;
  }
  lowerFunction(sig) {
    const scope = new RenameScope(this.globalScope);
    const params = sig.params.map((p) => {
      const renamed = freshId(p.name);
      scope.define(p.name, renamed, p.type);
      return { name: renamed, orig: p.name, type: p.type, defNode: p.def, def: null };
    });
    for (const param of params) {
      if (param.defNode) {
        param.def = convertNode(this.lowerExpr(param.defNode, scope), param.type);
      }
      delete param.defNode;
    }
    const body = [];
    for (const stmt of sig.body.body) {
      body.push(...this.lowerStatement(stmt, scope, false));
    }
    if (sig.returnType !== VOID) {
      body.push({ kind: "return", value: this.defaultExpr(sig.returnType), line: sig.line });
    } else {
      body.push({ kind: "return", value: null, line: sig.line });
    }
    return {
      name: sig.name,
      params,
      returnType: sig.returnType,
      body,
      line: sig.line,
      exported: true,
    };
  }
  defaultExpr(type) {
    if (type === FLOAT) return constNode(0, FLOAT);
    if (type === BOOL) return constNode(false, BOOL);
    if (type === STRING) return constNode("", STRING);
    if (isArrayType(type)) return { kind: "arrayLit", elements: [], elemType: type.array, type, line: null };
    return constNode(0, INT);
  }
  lowerBlock(block, scope) {
    const inner = new RenameScope(scope);
    const out = [];
    for (const stmt of block?.body ?? []) out.push(...this.lowerStatement(stmt, inner, false));
    return out;
  }
  lowerStatement(stmt, scope, topLevel) {
    switch (stmt.kind) {
      case "noop":
      case "fnDecl":
        return [];
      case "block":
        return [{ kind: "block", body: this.lowerBlock(stmt, scope), line: stmt.line }];
      case "exprStmt":
        return [{ kind: "exprStmt", expr: this.lowerExpr(stmt.expr, scope), line: stmt.line }];
      case "decl": {
        const out = [];
        for (const d of stmt.decls) {
          if (d.init?.kind === "fnExpr") continue;
          const type = resolveUnknown(d.declaredType ?? UNKNOWN, INT);
          if (topLevel) {
            const init = d.init ? convertNode(this.lowerExpr(d.init, scope), type) : this.defaultExpr(type);
            out.push({ kind: "assign", target: { kind: "var", name: d.name, type, global: true }, value: init, op: "=", type, line: d.line });
          } else {
            const renamed = freshId(d.name);
            const init = d.init ? convertNode(this.lowerExpr(d.init, scope), type) : this.defaultExpr(type);
            scope.define(d.name, renamed, type, false, stmt.declKind === "const");
            out.push({ kind: "decl", name: renamed, orig: d.name, type, init, const: stmt.declKind === "const", line: d.line });
          }
        }
        return out;
      }
      case "if":
        return [{
          kind: "if",
          cond: this.lowerExpr(stmt.cond, scope),
          then: this.lowerBlock(stmt.then, scope),
          els: stmt.els ? this.lowerBlock(stmt.els, scope) : null,
          line: stmt.line,
        }];
      case "ifLet": {
        const type = stmt.resolvedType ?? INT;
        const renamed = freshId(stmt.name);
        const inner = new RenameScope(scope);
        inner.define(stmt.name, renamed, type);
        const thenBody = [];
        for (const s of stmt.then.body) thenBody.push(...this.lowerStatement(s, inner, false));
        return [{
          kind: "block",
          body: [
            { kind: "decl", name: renamed, orig: stmt.name, type, init: convertNode(this.lowerExpr(stmt.cond, scope), type), line: stmt.line },
            {
              kind: "if",
              cond: varNode(renamed, type, false, stmt.line),
              then: thenBody,
              els: stmt.els ? this.lowerBlock(stmt.els, scope) : null,
              line: stmt.line,
            },
          ],
          line: stmt.line,
        }];
      }
      case "while":
        return [{
          kind: "while",
          cond: this.lowerExpr(stmt.cond, scope),
          body: this.lowerBlock(stmt.body, scope),
          line: stmt.line,
        }];
      case "loop":
        return [{ kind: "loop", body: this.lowerBlock(stmt.body, scope), line: stmt.line }];
      case "for": {
        const inner = new RenameScope(scope);
        const init = stmt.init ? this.lowerStatement(stmt.init, inner, false) : [];
        const body = [];
        for (const s of stmt.body.body) body.push(...this.lowerStatement(s, inner, false));
        return [{
          kind: "for",
          init,
          cond: stmt.cond ? this.lowerExpr(stmt.cond, inner) : null,
          step: stmt.step ? this.lowerExpr(stmt.step, inner) : null,
          body,
          line: stmt.line,
        }];
      }
      case "forIn": {
        const iterable = this.lowerExpr(stmt.iterable, scope);
        const elemType = stmt.elemType ?? (isArrayType(iterable.type) ? iterable.type.array : STRING);
        const inner = new RenameScope(scope);
        const renamed = freshId(stmt.name);
        inner.define(stmt.name, renamed, elemType);
        const body = [];
        for (const s of stmt.body.body) body.push(...this.lowerStatement(s, inner, false));
        return [{
          kind: "forIn",
          name: renamed,
          orig: stmt.name,
          elemType,
          iterable,
          body,
          line: stmt.line,
        }];
      }
      case "match":
        return [this.lowerMatch(stmt, scope)];
      case "return": {
        let value = stmt.value ? this.lowerExpr(stmt.value, scope) : null;
        return [{ kind: "return", value, line: stmt.line }];
      }
      case "break":
        return [{ kind: "break", line: stmt.line }];
      case "continue":
        return [{ kind: "continue", line: stmt.line }];
      default:
        throw new CompileError(`cannot lower statement '${stmt.kind}'`, stmt.line);
    }
  }
  lowerMatch(stmt, scope) {
    const subjectType = stmt.subjectType ?? INT;
    const temp = freshId("match");
    const decl = {
      kind: "decl", name: temp, orig: "match", type: subjectType,
      init: convertNode(this.lowerExpr(stmt.subject, scope), subjectType), line: stmt.line,
    };
    let chain = null;
    for (let i = stmt.arms.length - 1; i >= 0; i--) {
      const arm = stmt.arms[i];
      const inner = new RenameScope(scope);
      let cond = null;
      const prelude = [];
      if (arm.pattern.type === "literal") {
        const pat = this.lowerExpr(arm.pattern.value, scope);
        cond = binaryNode("==", varNode(temp, subjectType), convertNode(pat, subjectType), BOOL, arm.line);
      } else if (arm.pattern.type === "bind") {
        const renamed = freshId(arm.pattern.name);
        inner.define(arm.pattern.name, renamed, subjectType);
        prelude.push({
          kind: "decl", name: renamed, orig: arm.pattern.name, type: subjectType,
          init: varNode(temp, subjectType), line: arm.line,
        });
      }
      const armBody = [...prelude];
      for (const s of arm.body.body) armBody.push(...this.lowerStatement(s, inner, false));
      if (cond === null) {
        chain = { kind: "block", body: armBody, line: arm.line };
      } else {
        chain = {
          kind: "if", cond, then: armBody,
          els: chain ? [chain] : null, line: arm.line,
        };
      }
    }
    return { kind: "block", body: chain ? [decl, chain] : [decl], line: stmt.line };
  }
  lowerExpr(node, scope) {
    switch (node.kind) {
      case "literal": {
        if (node.value === null) return constNode(0, INT, node.line);
        if (typeof node.value === "boolean") return constNode(node.value, BOOL, node.line);
        if (typeof node.value === "string") return constNode(node.value, STRING, node.line);
        if (Number.isInteger(node.value)) return constNode(node.value | 0, INT, node.line);
        return constNode(node.value, FLOAT, node.line);
      }
      case "interp": {
        let acc = constNode("", STRING, node.line);
        for (const part of node.parts) {
          let piece;
          if (part.text !== undefined) piece = constNode(part.text, STRING, node.line);
          else {
            const expr = this.lowerExpr(part.expr, scope);
            piece = expr.type === STRING ? expr : { kind: "toString", expr, type: STRING, line: node.line };
          }
          acc = binaryNode("+", acc, piece, STRING, node.line);
        }
        return acc;
      }
      case "ident": {
        const entry = scope.lookup(node.name);
        if (!entry) throw new CompileError(`undefined variable '${node.name}'`, node.line);
        return varNode(entry.renamed, resolveUnknown(entry.type, INT), entry.global, node.line);
      }
      case "array": {
        const type = resolveUnknown(node.resolvedType, INT);
        const elemType = isArrayType(type) ? type.array : INT;
        const elements = [];
        for (const el of node.elements) {
          if (el.spread) {
            elements.push({ spread: true, value: this.lowerExpr(el.value, scope) });
          } else {
            elements.push({ spread: false, value: convertNode(this.lowerExpr(el.value, scope), elemType) });
          }
        }
        return { kind: "arrayLit", elements, elemType, type: arrayOf(elemType), line: node.line };
      }
      case "range":
        return {
          kind: "range",
          left: convertNode(this.lowerExpr(node.left, scope), INT),
          right: convertNode(this.lowerExpr(node.right, scope), INT),
          inclusive: node.inclusive,
          type: arrayOf(INT),
          line: node.line,
        };
      case "unary": {
        if (node.op === "++" || node.op === "--") {
          return {
            kind: "incDec",
            op: node.op,
            prefix: node.prefix,
            target: this.lowerTarget(node.operand, scope),
            type: resolveUnknown(node.resolvedType, INT),
            line: node.line,
          };
        }
        const operand = this.lowerExpr(node.operand, scope);
        const type = node.op === "!" || node.op === "not" ? BOOL : operand.type;
        return { kind: "unary", op: node.op, operand, type, line: node.line };
      }
      case "binary": {
        if (["and", "&&", "or", "||"].includes(node.op)) {
          const left = this.lowerExpr(node.left, scope);
          const right = this.lowerExpr(node.right, scope);
          return {
            kind: "logical", op: node.op, left, right,
            type: resolveUnknown(node.resolvedType, INT), line: node.line,
          };
        }
        const left = this.lowerExpr(node.left, scope);
        const right = this.lowerExpr(node.right, scope);
        return {
          kind: "binary", op: node.op, left, right,
          type: resolveUnknown(node.resolvedType, INT),
          leftType: left.type, rightType: right.type, line: node.line,
        };
      }
      case "ternary": {
        const type = resolveUnknown(node.resolvedType, INT);
        return {
          kind: "ternary",
          cond: this.lowerExpr(node.cond, scope),
          then: convertNode(this.lowerExpr(node.then, scope), type),
          els: convertNode(this.lowerExpr(node.els, scope), type),
          type,
          line: node.line,
        };
      }
      case "index": {
        const object = this.lowerExpr(node.object, scope);
        const index = convertNode(this.lowerExpr(node.index, scope), INT);
        return {
          kind: "index", object, index,
          type: resolveUnknown(node.resolvedType, INT),
          objectType: object.type, line: node.line,
        };
      }
      case "member": {
        const object = this.lowerExpr(node.object, scope);
        return { kind: "length", object, type: INT, objectType: object.type, line: node.line };
      }
      case "assign": {
        const target = this.lowerTarget(node.target, scope);
        const value = this.lowerExpr(node.value, scope);
        return {
          kind: "assignExpr", op: node.op, target, value,
          type: target.type, line: node.line,
        };
      }
      case "call":
        return this.lowerCall(node, scope);
      default:
        throw new CompileError(`cannot lower expression '${node.kind}'`, node.line);
    }
  }
  lowerTarget(node, scope) {
    if (node.kind === "ident") {
      const entry = scope.lookup(node.name);
      if (!entry) throw new CompileError(`undefined variable '${node.name}'`, node.line);
      return varNode(entry.renamed, resolveUnknown(entry.type, INT), entry.global, node.line);
    }
    if (node.kind === "index") {
      const object = this.lowerExpr(node.object, scope);
      const index = convertNode(this.lowerExpr(node.index, scope), INT);
      const elemType = isArrayType(object.type) ? object.type.array : INT;
      return { kind: "index", object, index, type: elemType, objectType: object.type, line: node.line };
    }
    throw new CompileError("unsupported assignment target", node.line);
  }
  lowerCall(node, scope) {
    if (node.callee.kind === "member") {
      const object = this.lowerExpr(node.callee.object, scope);
      const args = node.args.map((a) => this.lowerExpr(a.value, scope));
      return {
        kind: "method", object, method: node.callee.name, args,
        type: resolveUnknown(node.resolvedType, INT),
        objectType: object.type, line: node.line,
      };
    }
    const name = node.callee.name;
    const sig = this.functions.get(name);
    if (sig) {
      const ordered = node.orderedArgNodes ?? node.args.map((a) => a.value);
      const args = sig.params.map((param, i) => {
        const argNode = ordered[i];
        if (argNode) return convertNode(this.lowerExpr(argNode, scope), param.type);
        return null;
      });
      return {
        kind: "call", name, args,
        type: sig.returnType === VOID ? VOID : resolveUnknown(sig.returnType, INT),
        line: node.line,
      };
    }
    const args = node.args.map((a) => this.lowerExpr(a.value, scope));
    return {
      kind: "builtin", name, args,
      type: resolveUnknown(node.resolvedType, VOID),
      line: node.line,
    };
  }
}
export function lowerToIR(program, checkResult) {
  return new IRLowering(program, checkResult).lower();
}
export function walkIR(node, visit) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) walkIR(item, visit);
    return;
  }
  if (node.kind) visit(node);
  for (const value of Object.values(node)) {
    if (value && typeof value === "object") walkIR(value, visit);
  }
}
export function collectLocals(fn) {
  const locals = new Map();
  for (const param of fn.params) locals.set(param.name, param.type);
  walkIR(fn.body, (node) => {
    if (node.kind === "decl") locals.set(node.name, node.type);
  });
  return locals;
}
export function printExpr(node) {
  if (!node) return "_";
  switch (node.kind) {
    case "const":
      return node.type === STRING ? JSON.stringify(node.value) : String(node.value);
    case "var":
      return node.name;
    case "binary":
    case "logical":
      return `(${printExpr(node.left)} ${node.op} ${printExpr(node.right)})`;
    case "unary":
      return `(${node.op}${printExpr(node.operand)})`;
    case "call":
    case "builtin":
      return `${node.name}(${node.args.map((a) => (a ? printExpr(a) : "_")).join(", ")})`;
    case "method":
      return `${printExpr(node.object)}.${node.method}(${node.args.map(printExpr).join(", ")})`;
    case "index":
      return `${printExpr(node.object)}[${printExpr(node.index)}]`;
    case "arrayLit":
      return `[${node.elements.map((e) => (e.spread ? "..." : "") + printExpr(e.value)).join(", ")}]`;
    case "range":
      return `(${printExpr(node.left)}${node.inclusive ? ".." : "..<"}${printExpr(node.right)})`;
    case "ternary":
      return `(${printExpr(node.cond)} ? ${printExpr(node.then)} : ${printExpr(node.els)})`;
    case "convert":
      return `${typeToString(node.type)}(${printExpr(node.expr)})`;
    case "toString":
      return `str(${printExpr(node.expr)})`;
    case "length":
      return `len(${printExpr(node.object)})`;
    case "assignExpr":
      return `(${printExpr(node.target)} ${node.op} ${printExpr(node.value)})`;
    case "incDec":
      return node.prefix ? `${node.op}${printExpr(node.target)}` : `${printExpr(node.target)}${node.op}`;
    default:
      return `<${node.kind}>`;
  }
}
export function printStatements(stmts, indent, lines) {
  const pad = "  ".repeat(indent);
  for (const stmt of stmts ?? []) {
    switch (stmt.kind) {
      case "decl":
        lines.push(`${pad}let ${stmt.name}: ${typeToString(stmt.type)} = ${printExpr(stmt.init)}`);
        break;
      case "assign":
        lines.push(`${pad}${printExpr(stmt.target)} ${stmt.op} ${printExpr(stmt.value)}`);
        break;
      case "exprStmt":
        lines.push(`${pad}${printExpr(stmt.expr)}`);
        break;
      case "if":
        lines.push(`${pad}if ${printExpr(stmt.cond)} {`);
        printStatements(stmt.then, indent + 1, lines);
        if (stmt.els) {
          lines.push(`${pad}} else {`);
          printStatements(stmt.els, indent + 1, lines);
        }
        lines.push(`${pad}}`);
        break;
      case "while":
        lines.push(`${pad}while ${printExpr(stmt.cond)} {`);
        printStatements(stmt.body, indent + 1, lines);
        lines.push(`${pad}}`);
        break;
      case "loop":
        lines.push(`${pad}loop {`);
        printStatements(stmt.body, indent + 1, lines);
        lines.push(`${pad}}`);
        break;
      case "for":
        lines.push(`${pad}for ${stmt.cond ? printExpr(stmt.cond) : ""} {`);
        printStatements(stmt.init, indent + 1, lines);
        printStatements(stmt.body, indent + 1, lines);
        lines.push(`${pad}}`);
        break;
      case "forIn":
        lines.push(`${pad}for ${stmt.name} in ${printExpr(stmt.iterable)} {`);
        printStatements(stmt.body, indent + 1, lines);
        lines.push(`${pad}}`);
        break;
      case "return":
        lines.push(`${pad}return${stmt.value ? " " + printExpr(stmt.value) : ""}`);
        break;
      case "break":
      case "continue":
        lines.push(`${pad}${stmt.kind}`);
        break;
      case "block":
        printStatements(stmt.body, indent, lines);
        break;
      default:
        lines.push(`${pad}<${stmt.kind}>`);
    }
  }
}
export function printIR(module) {
  const lines = [];
  for (const g of module.globals) lines.push(`global ${g.name}: ${typeToString(g.type)}`);
  for (const fn of module.functions) {
    const params = fn.params.map((p) => `${p.name}: ${typeToString(p.type)}`).join(", ");
    lines.push(`fn ${fn.name}(${params}) -> ${typeToString(fn.returnType)} {`);
    printStatements(fn.body, 1, lines);
    lines.push("}");
  }
  return lines.join("\n");
}
export function countNodes(module) {
  let count = 0;
  walkIR(module.functions, () => count++);
  return count;
}
export function findCalls(module) {
  const calls = [];
  walkIR(module.functions, (node) => {
    if (node.kind === "call") calls.push(node.name);
  });
  return calls;
}
