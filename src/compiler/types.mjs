export class CompileError extends Error {
  constructor(message, line = null) {
    super(line != null ? `line ${line}: ${message}` : message);
    this.name = "CompileError";
    this.line = line;
  }
}
export const INT = "int";
export const FLOAT = "float";
export const BOOL = "bool";
export const STRING = "string";
export const VOID = "void";
export const NULLT = "null";
export const UNKNOWN = "unknown";
export function arrayOf(elem) {
  return { array: elem ?? UNKNOWN };
}
export function isArrayType(t) {
  return t !== null && typeof t === "object" && "array" in t;
}
export function isNumeric(t) {
  return t === INT || t === FLOAT;
}
export function isPointerType(t) {
  return t === STRING || isArrayType(t) || t === NULLT;
}
export function cloneType(t) {
  if (isArrayType(t)) return { array: cloneType(t.array) };
  return t;
}
export function typeToString(t) {
  if (t == null) return UNKNOWN;
  if (isArrayType(t)) return `array<${typeToString(t.array)}>`;
  return String(t);
}
export function wasmTypeOf(t) {
  return t === FLOAT ? "f64" : "i32";
}
export function elemSizeOf(t) {
  return t === FLOAT ? 8 : 4;
}
export function defaultLiteralFor(t) {
  if (t === FLOAT) return 0.0;
  if (t === BOOL) return false;
  if (t === STRING) return "";
  if (isArrayType(t)) return null;
  return 0;
}
export function typesEqual(a, b) {
  if (isArrayType(a) && isArrayType(b)) return typesEqual(a.array, b.array);
  return a === b;
}
export function unify(a, b) {
  if (a === UNKNOWN || a == null) return cloneType(b ?? UNKNOWN);
  if (b === UNKNOWN || b == null) return cloneType(a);
  if (a === NULLT && isPointerType(b)) return cloneType(b);
  if (b === NULLT && isPointerType(a)) return cloneType(a);
  if (isNumeric(a) && isNumeric(b)) return a === FLOAT || b === FLOAT ? FLOAT : INT;
  if (a === BOOL && b === BOOL) return BOOL;
  if (a === STRING && b === STRING) return STRING;
  if (a === VOID && b === VOID) return VOID;
  if (isArrayType(a) && isArrayType(b)) {
    const elem = unify(a.array, b.array);
    if (elem === null) return null;
    a.array = elem;
    b.array = cloneType(elem);
    return a;
  }
  return null;
}
export function isAssignable(from, to) {
  if (from === UNKNOWN || to === UNKNOWN) return true;
  if (from === INT && to === FLOAT) return true;
  if (from === NULLT && isPointerType(to)) return true;
  if (isArrayType(from) && isArrayType(to)) return isAssignable(from.array, to.array);
  return typesEqual(from, to);
}
export function resolveUnknown(t, fallback = INT) {
  if (t === UNKNOWN || t == null) return fallback;
  if (isArrayType(t)) return { array: resolveUnknown(t.array, fallback) };
  if (t === NULLT) return INT;
  return t;
}
export const BUILTIN_NAMES = new Set([
  "print", "beep", "len", "push", "pop", "str", "int", "float", "abs",
  "floor", "ceil", "round", "sqrt", "pow", "min", "max", "range",
  "random", "type", "chr", "ord",
]);
const ARRAY_METHODS = new Set([
  "push", "push_back", "pop", "pop_back", "includes", "contains",
  "index_of", "indexOf", "reverse", "length", "len", "join",
]);
const STRING_METHODS = new Set([
  "length", "len", "includes", "contains", "index_of", "indexOf",
  "upper", "lower", "trim",
]);
class Scope {
  constructor(parent = null) {
    this.parent = parent;
    this.vars = new Map();
  }
  define(name, entry) {
    this.vars.set(name, entry);
    return entry;
  }
  lookup(name) {
    for (let s = this; s; s = s.parent) {
      if (s.vars.has(name)) return s.vars.get(name);
    }
    return null;
  }
  hasOwn(name) {
    return this.vars.has(name);
  }
}
export class TypeChecker {
  constructor(program) {
    this.program = program;
    this.functions = new Map();
    this.diagnostics = [];
    this.loopDepth = 0;
    this.currentFunction = null;
    this.collectFunctions(program.body);
  }
  error(message, line) {
    this.diagnostics.push({ severity: "error", message, line: line ?? null });
  }
  collectFunctions(body) {
    const visit = (stmts) => {
      for (const stmt of stmts ?? []) {
        if (!stmt || typeof stmt !== "object") continue;
        if (stmt.kind === "fnDecl") {
          this.registerFunction(stmt.name, stmt.params, stmt.body, stmt.line, stmt);
          visit(stmt.body.body);
        } else if (stmt.kind === "decl") {
          for (const d of stmt.decls) {
            if (d.init?.kind === "fnExpr") {
              this.registerFunction(d.name, d.init.params, d.init.body, d.line, d.init);
              visit(d.init.body.body);
            }
          }
        } else if (stmt.kind === "block") visit(stmt.body);
        else if (stmt.kind === "if" || stmt.kind === "ifLet") {
          visit(stmt.then?.body);
          visit(stmt.els?.body);
        } else if (stmt.body?.body) visit(stmt.body.body);
      }
    };
    visit(body);
  }
  registerFunction(name, params, body, line, node) {
    if (this.functions.has(name)) {
      const prev = this.functions.get(name);
      if (prev.node !== node) this.error(`duplicate function '${name}'`, line);
      return prev;
    }
    const sig = {
      name,
      params: params.map((p) => ({ name: p.name, def: p.def ?? null, type: UNKNOWN, line: p.line })),
      returnType: UNKNOWN,
      body,
      line,
      node,
      exported: true,
    };
    this.functions.set(name, sig);
    return sig;
  }
  signatureKey() {
    const parts = [];
    for (const sig of this.functions.values()) {
      parts.push(sig.name + "(" + sig.params.map((p) => typeToString(p.type)).join(",") + ")->" + typeToString(sig.returnType));
    }
    return parts.join(";");
  }
  check() {
    let previous = "";
    for (let pass = 0; pass < 10; pass++) {
      this.diagnostics = [];
      this.checkProgram();
      const key = this.signatureKey();
      if (key === previous && pass > 0) break;
      previous = key;
    }
    for (const sig of this.functions.values()) {
      for (const p of sig.params) p.type = resolveUnknown(p.type, INT);
      sig.returnType = sig.returnType === UNKNOWN ? VOID : resolveUnknown(sig.returnType, INT);
    }
    const errors = this.diagnostics.filter((d) => d.severity === "error");
    return { functions: this.functions, diagnostics: this.diagnostics, errors };
  }
  checkProgram() {
    const global = new Scope();
    for (const sig of this.functions.values()) {
      global.define(sig.name, { type: "function", const: true, fn: sig });
    }
    this.currentFunction = null;
    this.checkStatements(this.program.body, global, true);
    for (const sig of this.functions.values()) {
      this.checkFunction(sig, global);
    }
  }
  checkFunction(sig, global) {
    const scope = new Scope(global);
    for (const p of sig.params) {
      if (p.def) {
        const defType = this.checkExpr(p.def, scope);
        const merged = p.type === UNKNOWN && defType === INT ? UNKNOWN : unify(p.type, defType);
        if (merged) p.type = merged;
      }
      scope.define(p.name, { type: p.type, const: false, param: true });
    }
    const savedFn = this.currentFunction;
    const savedLoop = this.loopDepth;
    this.currentFunction = sig;
    this.loopDepth = 0;
    this.checkStatements(sig.body.body, scope, false);
    this.currentFunction = savedFn;
    this.loopDepth = savedLoop;
    for (const p of sig.params) {
      const entry = scope.lookup(p.name);
      if (entry && entry.param) {
        const merged = unify(p.type, entry.type);
        if (merged) p.type = merged;
      }
    }
  }
  checkStatements(stmts, scope, topLevel) {
    for (const stmt of stmts ?? []) this.checkStatement(stmt, scope, topLevel);
  }
  checkBlock(block, scope) {
    if (!block) return;
    this.checkStatements(block.body, new Scope(scope), false);
  }
  checkCondition(node, scope, what) {
    const t = this.checkExpr(node, scope);
    if (t !== BOOL && t !== INT && t !== UNKNOWN && !isPointerType(t)) {
      this.error(`${what} condition must be bool or int, got ${typeToString(t)}`, node.line);
    }
    return t;
  }
  checkStatement(stmt, scope, topLevel = false) {
    switch (stmt.kind) {
      case "noop":
        return;
      case "block":
        this.checkBlock(stmt, scope);
        return;
      case "exprStmt":
        stmt.exprType = this.checkExpr(stmt.expr, scope);
        return;
      case "decl": {
        for (const d of stmt.decls) {
          if (d.init?.kind === "fnExpr") {
            scope.define(d.name, { type: "function", const: stmt.declKind === "const", fn: this.functions.get(d.name) });
            continue;
          }
          let type = UNKNOWN;
          if (d.init) type = this.checkExpr(d.init, scope);
          if (d.declaredType) {
            const merged = unify(d.declaredType, type);
            if (merged) type = merged;
            else if (type !== UNKNOWN) this.error(`variable '${d.name}' changed type from ${typeToString(d.declaredType)} to ${typeToString(type)}`, d.line);
          }
          d.declaredType = cloneType(type);
          d.resolvedType = resolveUnknown(type, INT);
          if (scope.hasOwn(d.name) && !topLevel) {
            this.error(`variable '${d.name}' is already declared in this scope`, d.line);
          }
          scope.define(d.name, { type, const: stmt.declKind === "const", declNode: d });
        }
        return;
      }
      case "fnDecl":
        return;
      case "if":
        this.checkCondition(stmt.cond, scope, "if");
        this.checkBlock(stmt.then, scope);
        if (stmt.els) this.checkBlock(stmt.els, scope);
        return;
      case "ifLet": {
        const t = this.checkExpr(stmt.cond, scope);
        const inner = new Scope(scope);
        inner.define(stmt.name, { type: t, const: false });
        stmt.resolvedType = resolveUnknown(t, INT);
        this.checkStatements(stmt.then.body, inner, false);
        if (stmt.els) this.checkBlock(stmt.els, scope);
        return;
      }
      case "while":
        this.checkCondition(stmt.cond, scope, "while");
        this.loopDepth++;
        this.checkBlock(stmt.body, scope);
        this.loopDepth--;
        return;
      case "loop":
        this.loopDepth++;
        this.checkBlock(stmt.body, scope);
        this.loopDepth--;
        return;
      case "for": {
        const inner = new Scope(scope);
        if (stmt.init) this.checkStatement(stmt.init, inner, false);
        if (stmt.cond) this.checkCondition(stmt.cond, inner, "for");
        if (stmt.step) this.checkExpr(stmt.step, inner);
        this.loopDepth++;
        this.checkStatements(stmt.body.body, inner, false);
        this.loopDepth--;
        return;
      }
      case "forIn": {
        const iterType = this.checkExpr(stmt.iterable, scope);
        let elem = UNKNOWN;
        if (isArrayType(iterType)) elem = iterType.array;
        else if (iterType === STRING) elem = STRING;
        else if (iterType !== UNKNOWN) this.error(`for-in needs an array, range or string, got ${typeToString(iterType)}`, stmt.line);
        stmt.elemType = resolveUnknown(elem, INT);
        const inner = new Scope(scope);
        inner.define(stmt.name, { type: elem, const: false });
        this.loopDepth++;
        this.checkStatements(stmt.body.body, inner, false);
        this.loopDepth--;
        return;
      }
      case "match": {
        const subjectType = this.checkExpr(stmt.subject, scope);
        stmt.subjectType = resolveUnknown(subjectType, INT);
        for (const arm of stmt.arms) {
          const inner = new Scope(scope);
          if (arm.pattern.type === "literal") {
            const patType = this.checkExpr(arm.pattern.value, scope);
            if (!isAssignable(patType, subjectType) && !isAssignable(subjectType, patType)) {
              this.error(`match pattern of type ${typeToString(patType)} cannot match ${typeToString(subjectType)}`, arm.line);
            }
          } else if (arm.pattern.type === "bind") {
            inner.define(arm.pattern.name, { type: subjectType, const: false });
          } else if (arm.pattern.type === "tag") {
            this.error(`tag match patterns are not supported by the wasm compiler`, arm.line);
          }
          this.checkStatements(arm.body.body, inner, false);
        }
        return;
      }
      case "return": {
        let type = VOID;
        if (stmt.value) type = this.checkExpr(stmt.value, scope);
        stmt.returnType = type;
        if (this.currentFunction) {
          const merged = unify(this.currentFunction.returnType, type);
          if (merged) this.currentFunction.returnType = merged;
          else this.error(`return type ${typeToString(type)} conflicts with earlier return type ${typeToString(this.currentFunction.returnType)} in '${this.currentFunction.name}'`, stmt.line);
        }
        return;
      }
      case "break":
      case "continue":
        if (this.loopDepth === 0) this.error(`'${stmt.kind}' outside of a loop`, stmt.line);
        return;
      default:
        this.error(`unsupported statement '${stmt.kind}'`, stmt.line);
    }
  }
  lookupVar(node, scope) {
    const entry = scope.lookup(node.name);
    if (!entry) {
      if (BUILTIN_NAMES.has(node.name)) return { type: "builtin", const: true };
      this.error(`undefined variable '${node.name}'`, node.line);
      return { type: UNKNOWN, const: false };
    }
    return entry;
  }
  checkExpr(node, scope) {
    const type = this.checkExprInner(node, scope);
    node.resolvedType = resolveUnknown(type, INT);
    node.inferredType = type;
    return type;
  }
  checkExprInner(node, scope) {
    switch (node.kind) {
      case "literal": {
        if (node.value === null) return NULLT;
        if (typeof node.value === "boolean") return BOOL;
        if (typeof node.value === "string") return STRING;
        if (typeof node.value === "number") return Number.isInteger(node.value) ? INT : FLOAT;
        return UNKNOWN;
      }
      case "interp": {
        for (const part of node.parts) {
          if (part.expr) this.checkExpr(part.expr, scope);
        }
        return STRING;
      }
      case "ident": {
        const entry = this.lookupVar(node, scope);
        node.entryRef = entry;
        if (entry.type === "function" || entry.type === "builtin") {
          this.error(`function '${node.name}' used as a value is not supported`, node.line);
          return UNKNOWN;
        }
        return entry.type;
      }
      case "array": {
        let elem = UNKNOWN;
        for (const el of node.elements) {
          if (el.spread) {
            const t = this.checkExpr(el.value, scope);
            if (isArrayType(t)) {
              const merged = unify(elem, t.array);
              if (merged) elem = merged;
              else this.error(`array elements have incompatible types`, node.line);
            } else this.error(`cannot spread ${typeToString(t)} into an array`, node.line);
          } else {
            const t = this.checkExpr(el.value, scope);
            const merged = unify(elem, t);
            if (merged) elem = merged;
            else this.error(`array elements have incompatible types: ${typeToString(elem)} and ${typeToString(t)}`, el.value.line);
          }
        }
        return arrayOf(elem);
      }
      case "range": {
        const l = this.checkExpr(node.left, scope);
        const r = this.checkExpr(node.right, scope);
        if (!isNumeric(l) && l !== UNKNOWN) this.error(`range start must be a number, got ${typeToString(l)}`, node.line);
        if (!isNumeric(r) && r !== UNKNOWN) this.error(`range end must be a number, got ${typeToString(r)}`, node.line);
        return arrayOf(INT);
      }
      case "object":
        this.error("object literals are not supported by the wasm compiler", node.line);
        for (const p of node.props) this.checkExpr(p.value, scope);
        return UNKNOWN;
      case "fnExpr":
        this.error("anonymous functions are only supported when bound with let/const", node.line);
        return UNKNOWN;
      case "unary":
        return this.checkUnary(node, scope);
      case "binary":
        return this.checkBinary(node, scope);
      case "ternary": {
        this.checkCondition(node.cond, scope, "ternary");
        const a = this.checkExpr(node.then, scope);
        const b = this.checkExpr(node.els, scope);
        const merged = unify(a, b);
        if (!merged) {
          this.error(`ternary branches have incompatible types ${typeToString(a)} and ${typeToString(b)}`, node.line);
          return a;
        }
        return merged;
      }
      case "index": {
        const obj = this.checkExpr(node.object, scope);
        const idx = this.checkExpr(node.index, scope);
        if (!isNumeric(idx) && idx !== UNKNOWN) this.error(`index must be a number, got ${typeToString(idx)}`, node.line);
        if (isArrayType(obj)) return obj.array;
        if (obj === STRING) return STRING;
        if (obj !== UNKNOWN) this.error(`cannot index ${typeToString(obj)}`, node.line);
        return UNKNOWN;
      }
      case "member": {
        const obj = this.checkExpr(node.object, scope);
        if ((isArrayType(obj) || obj === STRING) && (node.name === "length" || node.name === "len")) return INT;
        this.error(`member '.${node.name}' is not supported on ${typeToString(obj)}`, node.line);
        return UNKNOWN;
      }
      case "assign":
        return this.checkAssign(node, scope);
      case "call":
        return this.checkCall(node, scope);
      default:
        this.error(`unsupported expression '${node.kind}'`, node.line);
        return UNKNOWN;
    }
  }
  checkUnary(node, scope) {
    if (node.op === "++" || node.op === "--") {
      const t = this.checkExpr(node.operand, scope);
      if (node.operand.kind === "ident") {
        const entry = scope.lookup(node.operand.name);
        if (entry?.const) this.error(`cannot modify const '${node.operand.name}'`, node.line);
      }
      if (!isNumeric(t) && t !== UNKNOWN) this.error(`'${node.op}' needs a number, got ${typeToString(t)}`, node.line);
      return t === UNKNOWN ? INT : t;
    }
    const t = this.checkExpr(node.operand, scope);
    if (node.op === "!" || node.op === "not") return BOOL;
    if (node.op === "-" || node.op === "+") {
      if (isArrayType(t)) {
        if (!isNumeric(t.array) && t.array !== UNKNOWN) this.error(`unary '-' on an array needs numeric elements`, node.line);
        return t;
      }
      if (!isNumeric(t) && t !== UNKNOWN) this.error(`unary '${node.op}' needs a number, got ${typeToString(t)}`, node.line);
      return t === UNKNOWN ? INT : t;
    }
    this.error(`unknown unary operator '${node.op}'`, node.line);
    return UNKNOWN;
  }
  checkBinary(node, scope) {
    const op = node.op;
    if (op === "and" || op === "&&" || op === "or" || op === "||") {
      const l = this.checkExpr(node.left, scope);
      const r = this.checkExpr(node.right, scope);
      const merged = unify(l, r);
      if (l === BOOL && r === BOOL) return BOOL;
      return merged ?? l;
    }
    let l = this.checkExpr(node.left, scope);
    let r = this.checkExpr(node.right, scope);
    if (l === UNKNOWN && isNumeric(r)) l = this.refineUnknownOperand(node.left, r);
    if (r === UNKNOWN && isNumeric(l)) r = this.refineUnknownOperand(node.right, l);
    node.leftType = resolveUnknown(l, INT);
    node.rightType = resolveUnknown(r, INT);
    if (op === "==" || op === "!=") {
      if (isNumeric(l) && isNumeric(r)) return BOOL;
      if (l === UNKNOWN || r === UNKNOWN) return BOOL;
      if (typesEqual(l, r)) return BOOL;
      if (l === NULLT || r === NULLT) return BOOL;
      this.error(`cannot compare ${typeToString(l)} with ${typeToString(r)} using '${op}'`, node.line);
      return BOOL;
    }
    if (op === "<" || op === ">" || op === "<=" || op === ">=") {
      if ((isNumeric(l) && isNumeric(r)) || (l === STRING && r === STRING) || l === UNKNOWN || r === UNKNOWN) return BOOL;
      this.error(`cannot compare ${typeToString(l)} with ${typeToString(r)} using '${op}'`, node.line);
      return BOOL;
    }
    if (op === "in" || op === "not in") {
      if (isArrayType(r)) {
        if (!isAssignable(l, r.array) && r.array !== UNKNOWN && l !== UNKNOWN) {
          this.error(`'in' element type ${typeToString(l)} does not match ${typeToString(r)}`, node.line);
        }
        return BOOL;
      }
      if (r === STRING) return BOOL;
      if (r !== UNKNOWN) this.error(`'in' needs an array or string on the right, got ${typeToString(r)}`, node.line);
      return BOOL;
    }
    if (op === "+" && (l === STRING || r === STRING)) return STRING;
    if (op === "+" && isArrayType(l) && isArrayType(r)) {
      const merged = unify(l.array, r.array);
      if (!merged) this.error(`cannot concatenate ${typeToString(l)} and ${typeToString(r)}`, node.line);
      node.arrayPlusMode = "concat";
      return arrayOf(merged ?? l.array);
    }
    if (op === "*" && l === STRING && isNumeric(r)) return STRING;
    if (["<<", ">>", "&", "|", "^"].includes(op)) {
      if ((!isNumeric(l) && l !== UNKNOWN) || (!isNumeric(r) && r !== UNKNOWN)) {
        this.error(`'${op}' needs numbers, got ${typeToString(l)} and ${typeToString(r)}`, node.line);
      }
      return INT;
    }
    if (["+", "-", "*", "/", "%"].includes(op)) {
      if ((!isNumeric(l) && l !== UNKNOWN) || (!isNumeric(r) && r !== UNKNOWN)) {
        this.error(`'${op}' needs numbers, got ${typeToString(l)} and ${typeToString(r)}`, node.line);
        return INT;
      }
      if (op === "/") return FLOAT;
      if (l === FLOAT || r === FLOAT) return FLOAT;
      return INT;
    }
    this.error(`unknown operator '${op}'`, node.line);
    return UNKNOWN;
  }
  refineUnknownOperand(node, type) {
    if (node.kind === "ident" && node.entryRef && node.entryRef.type === UNKNOWN) {
      node.entryRef.type = type;
      if (node.entryRef.declNode) node.entryRef.declNode.declaredType = cloneType(type);
      return type;
    }
    return UNKNOWN;
  }
  checkAssign(node, scope) {
    const valueType = this.checkExpr(node.value, scope);
    const target = node.target;
    if (target.kind === "ident") {
      const entry = scope.lookup(target.name);
      if (!entry) {
        this.error(`assignment to undefined variable '${target.name}'`, node.line);
        return valueType;
      }
      if (entry.const) this.error(`cannot assign to const '${target.name}'`, node.line);
      if (node.op === "=") {
        const merged = unify(entry.type, valueType);
        if (merged) {
          entry.type = merged;
          if (entry.declNode) entry.declNode.declaredType = cloneType(merged);
          return merged;
        }
        this.error(`cannot assign ${typeToString(valueType)} to '${target.name}' of type ${typeToString(entry.type)}`, node.line);
        return entry.type;
      }
      const fake = { kind: "binary", op: node.op.slice(0, -1), left: target, right: node.value, line: node.line };
      const result = this.checkBinary(fake, scope);
      node.compoundResultType = resolveUnknown(result, INT);
      const merged = unify(entry.type, result);
      if (merged) entry.type = merged;
      return entry.type;
    }
    if (target.kind === "index") {
      const objType = this.checkExpr(target.object, scope);
      const idxType = this.checkExpr(target.index, scope);
      if (!isNumeric(idxType) && idxType !== UNKNOWN) this.error("index must be a number", node.line);
      if (isArrayType(objType)) {
        if (node.op === "=") {
          const merged = unify(objType.array, valueType);
          if (merged) objType.array = merged;
          else this.error(`cannot store ${typeToString(valueType)} in ${typeToString(objType)}`, node.line);
          return objType.array;
        }
        return objType.array;
      }
      if (objType !== UNKNOWN) this.error(`cannot index-assign ${typeToString(objType)}`, node.line);
      return valueType;
    }
    this.error("unsupported assignment target", node.line);
    return valueType;
  }
  orderedArgs(node, paramNames, scope) {
    const positional = [];
    const named = new Map();
    for (const arg of node.args) {
      if (arg.spread) {
        this.error("spread arguments are not supported by the wasm compiler", node.line);
        this.checkExpr(arg.value, scope);
      } else if (arg.name) {
        if (!paramNames.includes(arg.name)) this.error(`unknown named argument '${arg.name}'`, node.line);
        named.set(arg.name, arg.value);
      } else positional.push(arg.value);
    }
    const ordered = [];
    for (let i = 0; i < paramNames.length; i++) {
      if (named.has(paramNames[i])) ordered.push(named.get(paramNames[i]));
      else if (i < positional.length) ordered.push(positional[i]);
      else ordered.push(null);
    }
    if (positional.length > paramNames.length && paramNames.length >= 0) {
      node.extraArgs = positional.slice(paramNames.length);
    }
    return ordered;
  }
  checkCall(node, scope) {
    const callee = node.callee;
    if (callee.kind === "member") return this.checkMethodCall(node, scope);
    if (callee.kind !== "ident") {
      this.error("only direct calls to named functions are supported", node.line);
      for (const arg of node.args) this.checkExpr(arg.value, scope);
      return UNKNOWN;
    }
    const name = callee.name;
    const sig = this.functions.get(name);
    if (sig) {
      const ordered = this.orderedArgs(node, sig.params.map((p) => p.name), scope);
      node.orderedArgNodes = ordered;
      for (let i = 0; i < sig.params.length; i++) {
        const argNode = ordered[i];
        if (argNode) {
          const argType = this.checkExpr(argNode, scope);
          const merged = sig.params[i].type === UNKNOWN && argType === INT
            ? UNKNOWN
            : unify(sig.params[i].type, argType);
          if (merged) sig.params[i].type = merged;
          else this.error(`argument ${i + 1} of '${name}' has type ${typeToString(argType)}, expected ${typeToString(sig.params[i].type)}`, argNode.line);
        } else if (!sig.params[i].def) {
          this.error(`'${name}' is missing argument '${sig.params[i].name}'`, node.line);
        }
      }
      if (node.extraArgs?.length) {
        this.error(`'${name}' takes ${sig.params.length} argument(s), got more`, node.line);
        for (const extra of node.extraArgs) this.checkExpr(extra, scope);
      }
      node.calleeName = name;
      return sig.returnType;
    }
    if (BUILTIN_NAMES.has(name)) return this.checkBuiltin(node, name, scope);
    const entry = scope.lookup(name);
    if (entry) this.error(`'${name}' is not a function`, node.line);
    else this.error(`call to undefined function '${name}'`, node.line);
    for (const arg of node.args) this.checkExpr(arg.value, scope);
    return UNKNOWN;
  }
  checkMethodCall(node, scope) {
    const objType = this.checkExpr(node.callee.object, scope);
    const method = node.callee.name;
    const argTypes = node.args.map((a) => this.checkExpr(a.value, scope));
    node.methodName = method;
    node.objectType = resolveUnknown(objType, INT);
    if (isArrayType(objType)) {
      if (!ARRAY_METHODS.has(method)) {
        this.error(`array has no method '.${method}'`, node.line);
        return UNKNOWN;
      }
      if (method === "push" || method === "push_back") {
        for (const t of argTypes) {
          const merged = unify(objType.array, t);
          if (merged) objType.array = merged;
          else this.error(`cannot push ${typeToString(t)} into ${typeToString(objType)}`, node.line);
        }
        return INT;
      }
      if (method === "pop" || method === "pop_back") return objType.array;
      if (method === "includes" || method === "contains") return BOOL;
      if (method === "index_of" || method === "indexOf") return INT;
      if (method === "reverse") return objType;
      if (method === "join") return STRING;
      return INT;
    }
    if (objType === STRING) {
      if (!STRING_METHODS.has(method)) {
        this.error(`string has no method '.${method}'`, node.line);
        return UNKNOWN;
      }
      if (method === "includes" || method === "contains") return BOOL;
      if (method === "index_of" || method === "indexOf") return INT;
      if (method === "upper" || method === "lower" || method === "trim") return STRING;
      return INT;
    }
    if (objType !== UNKNOWN) this.error(`cannot call method '.${method}' on ${typeToString(objType)}`, node.line);
    return UNKNOWN;
  }
  checkBuiltin(node, name, scope) {
    node.calleeName = name;
    node.builtin = true;
    const argNodes = node.args.map((a) => a.value);
    const argTypes = argNodes.map((a) => this.checkExpr(a, scope));
    node.orderedArgNodes = argNodes;
    const need = (count) => {
      if (argTypes.length !== count) this.error(`'${name}' expects ${count} argument(s), got ${argTypes.length}`, node.line);
    };
    switch (name) {
      case "print":
        return VOID;
      case "beep":
        if (argTypes.length > 2) this.error("'beep' expects at most 2 arguments", node.line);
        for (const t of argTypes) {
          if (!isNumeric(t) && t !== UNKNOWN) this.error(`'beep' arguments must be numbers`, node.line);
        }
        return VOID;
      case "len":
        need(1);
        if (argTypes[0] && !isArrayType(argTypes[0]) && argTypes[0] !== STRING && argTypes[0] !== UNKNOWN) {
          this.error(`'len' expects a string or array, got ${typeToString(argTypes[0])}`, node.line);
        }
        return INT;
      case "push": {
        if (argTypes.length < 2) this.error("'push' expects an array and a value", node.line);
        if (isArrayType(argTypes[0])) {
          for (const t of argTypes.slice(1)) {
            const merged = unify(argTypes[0].array, t);
            if (merged) argTypes[0].array = merged;
            else this.error(`cannot push ${typeToString(t)} into ${typeToString(argTypes[0])}`, node.line);
          }
        } else if (argTypes[0] !== UNKNOWN) this.error(`'push' expects an array, got ${typeToString(argTypes[0])}`, node.line);
        return INT;
      }
      case "pop":
        need(1);
        return isArrayType(argTypes[0]) ? argTypes[0].array : UNKNOWN;
      case "str":
        need(1);
        return STRING;
      case "int":
        need(1);
        return INT;
      case "float":
        need(1);
        return FLOAT;
      case "abs":
        need(1);
        return isNumeric(argTypes[0]) ? argTypes[0] : FLOAT;
      case "floor":
      case "ceil":
      case "round":
        need(1);
        return INT;
      case "sqrt":
        need(1);
        return FLOAT;
      case "pow":
        need(2);
        return FLOAT;
      case "min":
      case "max": {
        if (argTypes.length === 0) this.error(`'${name}' expects at least 1 argument`, node.line);
        return argTypes.some((t) => t === FLOAT) ? FLOAT : INT;
      }
      case "range":
        if (argTypes.length < 1 || argTypes.length > 2) this.error("'range' expects 1 or 2 arguments", node.line);
        return arrayOf(INT);
      case "random":
        if (argTypes.length === 0) return FLOAT;
        return INT;
      case "type":
        need(1);
        return STRING;
      case "chr":
        need(1);
        return STRING;
      case "ord":
        need(1);
        return INT;
      default:
        return UNKNOWN;
    }
  }
}
export function typeCheck(program) {
  const checker = new TypeChecker(program);
  const result = checker.check();
  result.checker = checker;
  return result;
}
