import { INT, FLOAT, BOOL, STRING, VOID, isArrayType } from "./types.mjs";
import { cloneIR, constNode, freshId, walkIR } from "./ir.mjs";
export const DEFAULT_OPTIMIZE_OPTIONS = {
  constFold: true,
  algebraic: true,
  deadCode: true,
  inline: true,
  inlineMaxNodes: 24,
  constProp: true,
  removeUnusedFunctions: false,
  maxRounds: 6,
};
const PURE_BUILTINS = new Set(["len", "str", "int", "float", "abs", "floor", "ceil", "round", "sqrt", "min", "max", "type", "chr", "ord"]);
export function isPure(node) {
  if (!node) return true;
  switch (node.kind) {
    case "const":
    case "var":
      return true;
    case "binary":
    case "logical":
      return isPure(node.left) && isPure(node.right);
    case "unary":
      return isPure(node.operand);
    case "ternary":
      return isPure(node.cond) && isPure(node.then) && isPure(node.els);
    case "convert":
    case "toString":
      return isPure(node.expr);
    case "length":
      return isPure(node.object);
    case "index":
      return false;
    case "arrayLit":
      return node.elements.every((e) => isPure(e.value));
    case "range":
      return isPure(node.left) && isPure(node.right);
    case "builtin":
      return PURE_BUILTINS.has(node.name) && node.args.every(isPure);
    default:
      return false;
  }
}
export function isConst(node, type = null) {
  return node?.kind === "const" && (type === null || node.type === type);
}
function wrapInt(value) {
  return value | 0;
}
export function foldBinary(node) {
  const { op, left, right } = node;
  if (!isConst(left) || !isConst(right)) return null;
  const l = left.value;
  const r = right.value;
  if (op === "+" && (left.type === STRING || right.type === STRING)) {
    return constNode(String(l) + String(r), STRING, node.line);
  }
  if (op === "*" && left.type === STRING && typeof r === "number") {
    return constNode(l.repeat(Math.max(0, Math.floor(r))), STRING, node.line);
  }
  if (["==", "!=", "<", ">", "<=", ">="].includes(op)) {
    let result;
    if (op === "==") result = l === r;
    else if (op === "!=") result = l !== r;
    else if (op === "<") result = l < r;
    else if (op === ">") result = l > r;
    else if (op === "<=") result = l <= r;
    else result = l >= r;
    return constNode(result, BOOL, node.line);
  }
  if (typeof l !== "number" && typeof l !== "boolean") return null;
  if (typeof r !== "number" && typeof r !== "boolean") return null;
  const ln = Number(l);
  const rn = Number(r);
  const floatResult = node.type === FLOAT;
  switch (op) {
    case "+": return constNode(floatResult ? ln + rn : wrapInt(ln + rn), node.type, node.line);
    case "-": return constNode(floatResult ? ln - rn : wrapInt(ln - rn), node.type, node.line);
    case "*": return constNode(floatResult ? ln * rn : wrapInt(Math.imul(ln, rn)), node.type, node.line);
    case "/":
      if (rn === 0 && !floatResult) return null;
      return constNode(ln / rn, FLOAT, node.line);
    case "%":
      if (rn === 0) return null;
      return constNode(floatResult ? ln % rn : wrapInt(ln % rn), node.type, node.line);
    case "<<": return constNode(wrapInt(ln << rn), INT, node.line);
    case ">>": return constNode(wrapInt(ln >> rn), INT, node.line);
    case "&": return constNode(wrapInt(ln & rn), INT, node.line);
    case "|": return constNode(wrapInt(ln | rn), INT, node.line);
    case "^": return constNode(wrapInt(ln ^ rn), INT, node.line);
    default: return null;
  }
}
export function foldUnary(node) {
  if (!isConst(node.operand)) return null;
  const v = node.operand.value;
  if (node.op === "!" || node.op === "not") return constNode(!v, BOOL, node.line);
  if (node.op === "-" && typeof v === "number") {
    return constNode(node.type === FLOAT ? -v : wrapInt(-v), node.type, node.line);
  }
  if (node.op === "+" && typeof v === "number") return constNode(v, node.type, node.line);
  return null;
}
export function foldBuiltin(node) {
  if (!node.args.every((a) => isConst(a))) return null;
  const vals = node.args.map((a) => a.value);
  switch (node.name) {
    case "len":
      if (typeof vals[0] === "string") return constNode([...vals[0]].length === vals[0].length ? vals[0].length : new TextEncoder().encode(vals[0]).length, INT, node.line);
      return null;
    case "str":
      return constNode(typeof vals[0] === "boolean" ? String(vals[0]) : String(vals[0]), STRING, node.line);
    case "int":
      return constNode(Math.trunc(Number(vals[0])) | 0, INT, node.line);
    case "float":
      return constNode(Number(vals[0]), FLOAT, node.line);
    case "abs":
      return constNode(Math.abs(vals[0]), node.type, node.line);
    case "floor":
      return constNode(Math.floor(vals[0]), INT, node.line);
    case "ceil":
      return constNode(Math.ceil(vals[0]), INT, node.line);
    case "round":
      return constNode(Math.round(vals[0]), INT, node.line);
    case "sqrt":
      return constNode(Math.sqrt(vals[0]), FLOAT, node.line);
    case "pow":
      return constNode(Math.pow(vals[0], vals[1]), FLOAT, node.line);
    case "min":
      return constNode(Math.min(...vals), node.type, node.line);
    case "max":
      return constNode(Math.max(...vals), node.type, node.line);
    case "chr":
      return constNode(String.fromCodePoint(vals[0] & 0xff), STRING, node.line);
    case "ord":
      return constNode(String(vals[0]).codePointAt(0) ?? 0, INT, node.line);
    default:
      return null;
  }
}
function sameVar(a, b) {
  return a?.kind === "var" && b?.kind === "var" && a.name === b.name && a.global === b.global;
}
export function algebraicSimplify(node, stats) {
  const { op, left, right } = node;
  const zero = (n) => isConst(n) && n.value === 0;
  const one = (n) => isConst(n) && n.value === 1;
  const emptyStr = (n) => isConst(n, STRING) && n.value === "";
  const hit = (replacement) => {
    stats.algebraic++;
    return replacement;
  };
  if (op === "+" && node.type !== STRING && !isArrayType(node.type)) {
    if (zero(right)) return hit(left);
    if (zero(left)) return hit(right);
  }
  if (op === "+" && node.type === STRING) {
    if (emptyStr(right)) return hit(left);
    if (emptyStr(left)) return hit(right);
  }
  if (op === "-" && zero(right) && !isArrayType(node.type)) return hit(left);
  if (op === "-" && sameVar(left, right) && isPure(left)) {
    return hit(constNode(node.type === FLOAT ? 0 : 0, node.type, node.line));
  }
  if (op === "*") {
    if (one(right)) return hit(left);
    if (one(left)) return hit(right);
    if (zero(right) && isPure(left) && node.type !== STRING) return hit(constNode(0, node.type, node.line));
    if (zero(left) && isPure(right) && node.type !== STRING) return hit(constNode(0, node.type, node.line));
    if (node.type === INT && isConst(right) && [2, 4, 8, 16, 32].includes(right.value)) {
      stats.strengthReduced++;
      return {
        kind: "binary", op: "<<", left,
        right: constNode(Math.log2(right.value), INT, node.line),
        type: INT, leftType: INT, rightType: INT, line: node.line,
      };
    }
  }
  if (op === "/" && one(right)) {
    if (left.type === FLOAT) return hit(left);
    return hit({ kind: "convert", expr: left, type: FLOAT, fromType: left.type, line: node.line });
  }
  if (op === "%" && one(right) && isPure(left)) return hit(constNode(0, node.type, node.line));
  if (["<<", ">>"].includes(op) && zero(right)) return hit(left);
  if (op === "&" && zero(right) && isPure(left)) return hit(constNode(0, INT, node.line));
  if (op === "|" && zero(right)) return hit(left);
  if (op === "^" && zero(right)) return hit(left);
  if (op === "&" && sameVar(left, right)) return hit(left);
  if (op === "|" && sameVar(left, right)) return hit(left);
  if (op === "^" && sameVar(left, right) && isPure(left)) return hit(constNode(0, INT, node.line));
  if (op === "==" && sameVar(left, right)) return hit(constNode(true, BOOL, node.line));
  if (op === "!=" && sameVar(left, right) && isPure(left)) return hit(constNode(false, BOOL, node.line));
  if ((op === "<" || op === ">") && sameVar(left, right) && isPure(left)) return hit(constNode(false, BOOL, node.line));
  if ((op === "<=" || op === ">=") && sameVar(left, right)) return hit(constNode(true, BOOL, node.line));
  return null;
}
export class Optimizer {
  constructor(module, options = {}) {
    this.module = module;
    this.options = { ...DEFAULT_OPTIMIZE_OPTIONS, ...options };
    this.stats = {
      constFolded: 0, algebraic: 0, strengthReduced: 0, branchesRemoved: 0,
      deadStatements: 0, deadDecls: 0, inlined: 0, constPropagated: 0,
      functionsRemoved: 0, rounds: 0,
    };
    this.functionsByName = new Map(module.functions.map((f) => [f.name, f]));
  }
  optimize() {
    for (let round = 0; round < this.options.maxRounds; round++) {
      this.stats.rounds++;
      const before = JSON.stringify(this.module.functions);
      for (const fn of this.module.functions) {
        fn.body = this.optimizeStatements(fn.body, fn);
        if (this.options.constProp) fn.body = this.propagateConstants(fn);
        if (this.options.deadCode) fn.body = this.removeDeadDecls(fn);
      }
      if (this.options.inline) this.inlinePass();
      if (JSON.stringify(this.module.functions) === before) break;
    }
    if (this.options.removeUnusedFunctions) this.removeUnusedFunctions();
    return { module: this.module, stats: this.stats };
  }
  optimizeStatements(stmts, fn) {
    const out = [];
    for (const stmt of stmts ?? []) {
      const optimized = this.optimizeStatement(stmt, fn);
      if (optimized === null) {
        this.stats.deadStatements++;
        continue;
      }
      if (Array.isArray(optimized)) out.push(...optimized);
      else out.push(optimized);
      const last = out[out.length - 1];
      if (last && ["return", "break", "continue"].includes(last.kind)) {
        const rest = stmts.slice(stmts.indexOf(stmt) + 1);
        if (rest.length) this.stats.deadStatements += rest.length;
        break;
      }
    }
    return out;
  }
  optimizeStatement(stmt, fn) {
    switch (stmt.kind) {
      case "decl":
        stmt.init = this.optimizeExpr(stmt.init, fn);
        return stmt;
      case "assign":
        stmt.value = this.optimizeExpr(stmt.value, fn);
        if (stmt.target.kind === "index") {
          stmt.target.object = this.optimizeExpr(stmt.target.object, fn);
          stmt.target.index = this.optimizeExpr(stmt.target.index, fn);
        }
        return stmt;
      case "exprStmt": {
        stmt.expr = this.optimizeExpr(stmt.expr, fn);
        if (this.options.deadCode && isPure(stmt.expr)) return null;
        return stmt;
      }
      case "if": {
        stmt.cond = this.optimizeExpr(stmt.cond, fn);
        stmt.then = this.optimizeStatements(stmt.then, fn);
        if (stmt.els) stmt.els = this.optimizeStatements(stmt.els, fn);
        if (this.options.deadCode && isConst(stmt.cond)) {
          this.stats.branchesRemoved++;
          return stmt.cond.value ? stmt.then : (stmt.els ?? []);
        }
        if (stmt.then.length === 0 && !stmt.els && isPure(stmt.cond)) return null;
        return stmt;
      }
      case "while": {
        stmt.cond = this.optimizeExpr(stmt.cond, fn);
        stmt.body = this.optimizeStatements(stmt.body, fn);
        if (this.options.deadCode && isConst(stmt.cond) && !stmt.cond.value) {
          this.stats.branchesRemoved++;
          return null;
        }
        if (isConst(stmt.cond) && stmt.cond.value) {
          return { kind: "loop", body: stmt.body, line: stmt.line };
        }
        return stmt;
      }
      case "loop":
        stmt.body = this.optimizeStatements(stmt.body, fn);
        return stmt;
      case "for":
        stmt.init = this.optimizeStatements(stmt.init, fn);
        if (stmt.cond) stmt.cond = this.optimizeExpr(stmt.cond, fn);
        if (stmt.step) stmt.step = this.optimizeExpr(stmt.step, fn);
        stmt.body = this.optimizeStatements(stmt.body, fn);
        if (this.options.deadCode && stmt.cond && isConst(stmt.cond) && !stmt.cond.value) {
          this.stats.branchesRemoved++;
          return stmt.init;
        }
        return stmt;
      case "forIn":
        stmt.iterable = this.optimizeExpr(stmt.iterable, fn);
        stmt.body = this.optimizeStatements(stmt.body, fn);
        if (this.options.deadCode && stmt.iterable.kind === "arrayLit" && stmt.iterable.elements.length === 0) {
          this.stats.branchesRemoved++;
          return null;
        }
        return stmt;
      case "return":
        if (stmt.value) stmt.value = this.optimizeExpr(stmt.value, fn);
        return stmt;
      case "block":
        stmt.body = this.optimizeStatements(stmt.body, fn);
        return stmt.body.length ? stmt : null;
      default:
        return stmt;
    }
  }
  optimizeExpr(node, fn) {
    if (!node) return node;
    switch (node.kind) {
      case "binary": {
        node.left = this.optimizeExpr(node.left, fn);
        node.right = this.optimizeExpr(node.right, fn);
        node.leftType = node.left.type;
        node.rightType = node.right.type;
        if (this.options.constFold) {
          const folded = foldBinary(node);
          if (folded) {
            this.stats.constFolded++;
            return folded;
          }
        }
        if (this.options.algebraic) {
          const simplified = algebraicSimplify(node, this.stats);
          if (simplified) return this.optimizeExpr(simplified, fn);
        }
        return node;
      }
      case "logical": {
        node.left = this.optimizeExpr(node.left, fn);
        node.right = this.optimizeExpr(node.right, fn);
        const isAnd = node.op === "and" || node.op === "&&";
        if (isConst(node.left)) {
          const truthy = Boolean(node.left.value);
          if (isAnd && !truthy) {
            this.stats.branchesRemoved++;
            return node.type === BOOL ? constNode(false, BOOL, node.line) : node.left;
          }
          if (!isAnd && truthy) {
            this.stats.branchesRemoved++;
            return node.type === BOOL ? constNode(true, BOOL, node.line) : node.left;
          }
          this.stats.branchesRemoved++;
          return node.right;
        }
        return node;
      }
      case "unary": {
        node.operand = this.optimizeExpr(node.operand, fn);
        if (this.options.constFold) {
          const folded = foldUnary(node);
          if (folded) {
            this.stats.constFolded++;
            return folded;
          }
        }
        if ((node.op === "!" || node.op === "not") && node.operand.kind === "unary"
            && (node.operand.op === "!" || node.operand.op === "not")) {
          this.stats.algebraic++;
          const inner = node.operand.operand;
          return inner.type === BOOL ? inner : {
            kind: "binary", op: "!=", left: inner,
            right: constNode(0, INT, node.line), type: BOOL,
            leftType: inner.type, rightType: INT, line: node.line,
          };
        }
        if (node.op === "-" && node.operand.kind === "unary" && node.operand.op === "-") {
          this.stats.algebraic++;
          return node.operand.operand;
        }
        return node;
      }
      case "ternary": {
        node.cond = this.optimizeExpr(node.cond, fn);
        node.then = this.optimizeExpr(node.then, fn);
        node.els = this.optimizeExpr(node.els, fn);
        if (isConst(node.cond)) {
          this.stats.branchesRemoved++;
          return node.cond.value ? node.then : node.els;
        }
        return node;
      }
      case "convert": {
        node.expr = this.optimizeExpr(node.expr, fn);
        if (node.expr.type === node.type) return node.expr;
        if (isConst(node.expr) && typeof node.expr.value === "number") {
          this.stats.constFolded++;
          if (node.type === INT) return constNode(Math.trunc(node.expr.value) | 0, INT, node.line);
          if (node.type === FLOAT) return constNode(Number(node.expr.value), FLOAT, node.line);
          if (node.type === BOOL) return constNode(Boolean(node.expr.value), BOOL, node.line);
        }
        if (node.expr.kind === "convert" && node.expr.fromType === node.type) {
          this.stats.algebraic++;
          return node.expr.expr;
        }
        return node;
      }
      case "toString": {
        node.expr = this.optimizeExpr(node.expr, fn);
        if (isConst(node.expr)) {
          this.stats.constFolded++;
          return constNode(String(node.expr.value), STRING, node.line);
        }
        return node;
      }
      case "call":
        node.args = node.args.map((a) => (a ? this.optimizeExpr(a, fn) : a));
        return node;
      case "builtin": {
        node.args = node.args.map((a) => this.optimizeExpr(a, fn));
        if (this.options.constFold) {
          const folded = foldBuiltin(node);
          if (folded) {
            this.stats.constFolded++;
            return folded;
          }
        }
        return node;
      }
      case "method":
        node.object = this.optimizeExpr(node.object, fn);
        node.args = node.args.map((a) => this.optimizeExpr(a, fn));
        return node;
      case "index":
        node.object = this.optimizeExpr(node.object, fn);
        node.index = this.optimizeExpr(node.index, fn);
        if (node.object.kind === "arrayLit" && isConst(node.index, INT)) {
          const el = node.object.elements[node.index.value];
          if (el && !el.spread && node.object.elements.every((e) => !e.spread && isPure(e.value))) {
            this.stats.constFolded++;
            return el.value;
          }
        }
        return node;
      case "length":
        node.object = this.optimizeExpr(node.object, fn);
        if (isConst(node.object, STRING)) {
          this.stats.constFolded++;
          return constNode(new TextEncoder().encode(node.object.value).length, INT, node.line);
        }
        if (node.object.kind === "arrayLit" && node.object.elements.every((e) => !e.spread)) {
          this.stats.constFolded++;
          return constNode(node.object.elements.length, INT, node.line);
        }
        return node;
      case "arrayLit":
        for (const el of node.elements) el.value = this.optimizeExpr(el.value, fn);
        return node;
      case "range":
        node.left = this.optimizeExpr(node.left, fn);
        node.right = this.optimizeExpr(node.right, fn);
        return node;
      case "assignExpr":
        node.value = this.optimizeExpr(node.value, fn);
        if (node.target.kind === "index") {
          node.target.object = this.optimizeExpr(node.target.object, fn);
          node.target.index = this.optimizeExpr(node.target.index, fn);
        }
        return node;
      case "incDec":
        if (node.target.kind === "index") {
          node.target.object = this.optimizeExpr(node.target.object, fn);
          node.target.index = this.optimizeExpr(node.target.index, fn);
        }
        return node;
      default:
        return node;
    }
  }
  assignedNames(fn) {
    const assigned = new Set();
    walkIR(fn.body, (node) => {
      if (node.kind === "assign" && node.target.kind === "var") assigned.add(node.target.name);
      if (node.kind === "assignExpr" && node.target.kind === "var") assigned.add(node.target.name);
      if (node.kind === "incDec" && node.target.kind === "var") assigned.add(node.target.name);
      if (node.kind === "forIn") assigned.add(node.name);
    });
    return assigned;
  }
  propagateConstants(fn) {
    const assigned = this.assignedNames(fn);
    const substitute = (node, env) => {
      if (!node || typeof node !== "object") return node;
      if (node.kind === "var" && !node.global && env.has(node.name)) {
        this.stats.constPropagated++;
        return cloneIR(env.get(node.name));
      }
      for (const key of Object.keys(node)) {
        const value = node[key];
        if (Array.isArray(value)) {
          node[key] = value.map((item) => {
            if (item && typeof item === "object" && item.kind) return substitute(item, env);
            if (item && typeof item === "object" && item.value?.kind) item.value = substitute(item.value, env);
            return item;
          });
        } else if (value && typeof value === "object" && value.kind) {
          if (key === "target" && node.kind !== "incDec") continue;
          node[key] = substitute(value, env);
        }
      }
      return node;
    };
    const processList = (stmts, env) => {
      const localEnv = new Map(env);
      for (const stmt of stmts) {
        if (stmt.kind === "decl") {
          stmt.init = substitute(stmt.init, localEnv);
          if (isConst(stmt.init) && !assigned.has(stmt.name)) {
            localEnv.set(stmt.name, stmt.init);
          } else if (stmt.init.kind === "var" && !assigned.has(stmt.name) && !assigned.has(stmt.init.name)) {
            localEnv.set(stmt.name, stmt.init);
          }
        } else if (["if", "while", "loop", "for", "forIn", "block"].includes(stmt.kind)) {
          if (stmt.cond) stmt.cond = substitute(stmt.cond, localEnv);
          if (stmt.iterable) stmt.iterable = substitute(stmt.iterable, localEnv);
          if (stmt.init) processList(stmt.init, localEnv);
          if (stmt.then) processList(stmt.then, localEnv);
          if (stmt.els) processList(stmt.els, localEnv);
          if (stmt.body) processList(stmt.body, localEnv);
          if (stmt.step) stmt.step = substitute(stmt.step, localEnv);
        } else {
          substitute(stmt, localEnv);
        }
      }
      return stmts;
    };
    return processList(fn.body, new Map());
  }
  removeDeadDecls(fn) {
    let changed = true;
    let guard = 0;
    while (changed && guard++ < 8) {
      changed = false;
      const uses = new Map();
      walkIR(fn.body, (node) => {
        if (node.kind === "var" && !node.global) uses.set(node.name, (uses.get(node.name) ?? 0) + 1);
      });
      const filterList = (stmts) => {
        const out = [];
        for (const stmt of stmts) {
          if (stmt.kind === "decl" && (uses.get(stmt.name) ?? 0) === 0 && isPure(stmt.init)) {
            this.stats.deadDecls++;
            changed = true;
            continue;
          }
          for (const key of ["then", "els", "body", "init"]) {
            if (Array.isArray(stmt[key])) stmt[key] = filterList(stmt[key]);
          }
          out.push(stmt);
        }
        return out;
      };
      fn.body = filterList(fn.body);
    }
    return fn.body;
  }
  isRecursive(name, seen = new Set()) {
    if (seen.has(name)) return true;
    seen.add(name);
    const fn = this.functionsByName.get(name);
    if (!fn) return false;
    let recursive = false;
    walkIR(fn.body, (node) => {
      if (node.kind === "call" && node.name === name) recursive = true;
    });
    return recursive;
  }
  inlineCandidate(fn) {
    if (!fn || fn.isMain || fn.returnType === VOID) return null;
    if (this.isRecursive(fn.name)) return null;
    const meaningful = fn.body.filter((s) => !(s.kind === "return" && s.value?.kind === "const"));
    let nodeCount = 0;
    walkIR(fn.body, () => nodeCount++);
    if (nodeCount > this.options.inlineMaxNodes) return null;
    if (meaningful.length === 1 && meaningful[0].kind === "return" && meaningful[0].value) {
      return meaningful[0].value;
    }
    if (fn.body.length === 1 && fn.body[0].kind === "return" && fn.body[0].value) {
      return fn.body[0].value;
    }
    const decls = meaningful.slice(0, -1);
    const last = meaningful[meaningful.length - 1];
    if (last?.kind === "return" && decls.every((s) => s.kind === "decl" && isPure(s.init))) {
      return { decls, value: last.value };
    }
    return null;
  }
  inlinePass() {
    for (const fn of this.module.functions) {
      const transform = (node) => {
        if (!node || typeof node !== "object") return node;
        if (Array.isArray(node)) return node.map(transform);
        for (const key of Object.keys(node)) {
          const value = node[key];
          if (value && typeof value === "object") node[key] = transform(value);
        }
        if (node.kind !== "call" || node.name === fn.name) return node;
        const callee = this.functionsByName.get(node.name);
        const candidate = this.inlineCandidate(callee);
        if (!candidate) return node;
        const args = callee.params.map((param, i) => node.args[i] ?? (param.def ? cloneIR(param.def) : null));
        if (args.some((a) => a === null)) return node;
        const paramUses = new Map(callee.params.map((p) => [p.name, 0]));
        walkIR(candidate, (n) => {
          if (n.kind === "var" && paramUses.has(n.name)) paramUses.set(n.name, paramUses.get(n.name) + 1);
        });
        for (let i = 0; i < args.length; i++) {
          const uses = paramUses.get(callee.params[i].name) ?? 0;
          if (uses > 1 && !isPure(args[i])) return node;
          if (uses === 0 && !isPure(args[i])) return node;
        }
        let body = cloneIR(candidate);
        const rename = new Map();
        walkIR(body, (n) => {
          if (n.kind === "decl" && !rename.has(n.name)) rename.set(n.name, freshId(n.orig ?? "inl"));
        });
        const substitutions = new Map();
        callee.params.forEach((param, i) => substitutions.set(param.name, args[i]));
        const rewrite = (n) => {
          if (!n || typeof n !== "object") return n;
          if (n.kind === "var" && substitutions.has(n.name) && !n.global) {
            return cloneIR(substitutions.get(n.name));
          }
          if (n.kind === "decl" && rename.has(n.name)) n.name = rename.get(n.name);
          if (n.kind === "var" && rename.has(n.name)) n.name = rename.get(n.name);
          for (const key of Object.keys(n)) {
            const value = n[key];
            if (Array.isArray(value)) n[key] = value.map(rewrite);
            else if (value && typeof value === "object" && value.kind) n[key] = rewrite(value);
            else if (value && typeof value === "object" && value.value?.kind) value.value = rewrite(value.value);
          }
          return n;
        };
        if (body.decls) {
          const declExprs = body.decls.map((d) => rewrite(d.init));
          let value = rewrite(body.value);
          for (let i = body.decls.length - 1; i >= 0; i--) {
            const name = rename.get(body.decls[i].name) ?? body.decls[i].name;
            const replaceVar = (n) => {
              if (!n || typeof n !== "object") return n;
              if (n.kind === "var" && n.name === name) return cloneIR(declExprs[i]);
              for (const key of Object.keys(n)) {
                const v = n[key];
                if (Array.isArray(v)) n[key] = v.map(replaceVar);
                else if (v && typeof v === "object" && v.kind) n[key] = replaceVar(v);
              }
              return n;
            };
            value = replaceVar(value);
          }
          body = value;
        } else {
          body = rewrite(body);
        }
        this.stats.inlined++;
        return body;
      };
      fn.body = transform(fn.body);
    }
  }
  removeUnusedFunctions() {
    const reachable = new Set(["main"]);
    const queue = ["main"];
    while (queue.length) {
      const name = queue.pop();
      const fn = this.functionsByName.get(name);
      if (!fn) continue;
      walkIR(fn.body, (node) => {
        if (node.kind === "call" && !reachable.has(node.name)) {
          reachable.add(node.name);
          queue.push(node.name);
        }
      });
    }
    const before = this.module.functions.length;
    this.module.functions = this.module.functions.filter((f) => reachable.has(f.name));
    this.stats.functionsRemoved += before - this.module.functions.length;
  }
}
export function optimize(module, options = {}) {
  return new Optimizer(module, options).optimize();
}
