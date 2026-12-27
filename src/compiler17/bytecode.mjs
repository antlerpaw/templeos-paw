// Bytecode compiler for a subset of PawScheme: literals, quote, if, begin,
// lambda (fixed/rest), let/let*/letrec/named-let, define (top level and
// internal), set!, derived forms via the shared expander, quasiquote and
// applications with proper tail calls. Locals are flattened into one
// environment vector of boxes; closures capture the whole vector, which
// keeps set! on captured variables correct. Includes a small optimizer
// (constant folding, dead branches) and a disassembler.
import {
  intern, isSym, isPair, NIL, isNil, list, arrayToList, listToArray,
  listParts, SchemeError, writeDatum, isNumberVal, Vector, isVector, UNDEFINED, VOID,
} from "./values.mjs";
import { formHead, expandDerived, quasiquoteExpand, scanInternalDefines } from "./expand.mjs";
import { numAdd, numSub, numMul, numDiv, numCompare, numEqual } from "./numbers.mjs";
export const Op = {
  CONST: "CONST",
  LOAD: "LOAD",
  STORE: "STORE",
  GLOAD: "GLOAD",
  GDEFINE: "GDEFINE",
  GSTORE: "GSTORE",
  POP: "POP",
  JUMP: "JUMP",
  JUMP_IF_FALSE: "JUMP_IF_FALSE",
  CALL: "CALL",
  TAIL_CALL: "TAIL_CALL",
  RETURN: "RETURN",
  CLOSURE: "CLOSURE",
  LIST: "LIST",
  VECTOR: "VECTOR",
};
export class Code {
  constructor(name = "lambda") {
    this.name = name;
    this.params = 0;
    this.rest = false;
    this.consts = [];
    this.instrs = [];
  }
  addConst(value) {
    const existing = this.consts.indexOf(value);
    if (existing >= 0 && (typeof value !== "object" || value === NIL)) {
      return existing;
    }
    this.consts.push(value);
    return this.consts.length - 1;
  }
  emit(op, arg = null) {
    this.instrs.push({ op, arg });
    return this.instrs.length - 1;
  }
  patch(index, arg) {
    this.instrs[index].arg = arg;
  }
}
export class CompileError extends SchemeError {
  constructor(message, expr) {
    super(`compile: ${message}`, [expr]);
    this.kind = "compile";
  }
}
const FOLDABLE = new Map([
  ["+", (a, b) => numAdd(a, b)],
  ["-", (a, b) => numSub(a, b)],
  ["*", (a, b) => numMul(a, b)],
  ["/", (a, b) => numDiv(a, b)],
]);
export function optimizeDatum(expr, stats = { folded: 0, branches: 0 }) {
  if (!isPair(expr)) {
    return expr;
  }
  const head = formHead(expr);
  const parts = listParts(expr).items;
  if (head === "quote") {
    return expr;
  }
  if (head === "if" && parts.length >= 3) {
    const test = optimizeDatum(parts[1], stats);
    if (test === false) {
      stats.branches++;
      return parts.length === 4 ? optimizeDatum(parts[3], stats) : list(intern("void"));
    }
    if (test !== null && typeof test !== "object" && isSym(test) === false &&
        (typeof test === "number" || typeof test === "boolean")) {
      if (test !== false) {
        stats.branches++;
        return optimizeDatum(parts[2], stats);
      }
    }
    return arrayToList([parts[0], test,
      optimizeDatum(parts[2], stats),
      ...(parts.length === 4 ? [optimizeDatum(parts[3], stats)] : [])]);
  }
  if (head !== null && FOLDABLE.has(head)) {
    const args = parts.slice(1).map((a) => optimizeDatum(a, stats));
    if (args.length >= 2 && args.every((a) => isNumberVal(a))) {
      try {
        let result = args[0];
        for (const a of args.slice(1)) {
          result = FOLDABLE.get(head)(result, a);
        }
        stats.folded++;
        return result;
      } catch {
        return arrayToList([parts[0], ...args]);
      }
    }
    if (args.length === 1 && head === "-" && isNumberVal(args[0])) {
      stats.folded++;
      return numSub(0, args[0]);
    }
    return arrayToList([parts[0], ...args]);
  }
  if ((head === "<" || head === ">" || head === "=" || head === "<=" || head === ">=") &&
      parts.length === 3) {
    const a = optimizeDatum(parts[1], stats);
    const b = optimizeDatum(parts[2], stats);
    if (isNumberVal(a) && isNumberVal(b)) {
      stats.folded++;
      if (head === "=") return numEqual(a, b);
      const c = numCompare(a, b);
      if (head === "<") return c < 0;
      if (head === ">") return c > 0;
      if (head === "<=") return c <= 0;
      return c >= 0;
    }
    return arrayToList([parts[0], a, b]);
  }
  if (head === "begin") {
    const forms = parts.slice(1).map((f) => optimizeDatum(f, stats));
    if (forms.length === 1) return forms[0];
    return arrayToList([parts[0], ...forms]);
  }
  if (head === "not" && parts.length === 2) {
    const arg = optimizeDatum(parts[1], stats);
    if (arg === false) { stats.folded++; return true; }
    if (arg === true) { stats.folded++; return false; }
    return list(parts[0], arg);
  }
  return arrayToList(parts.map((p) => optimizeDatum(p, stats)));
}
export class Compiler {
  constructor(opts = {}) {
    this.optimize = opts.optimize !== false;
    this.stats = { folded: 0, branches: 0, closures: 0, tailCalls: 0 };
  }
  compileProgram(forms) {
    const code = new Code("top-level");
    code.params = 0;
    this.compileSequence(code, forms, [], true, true);
    code.emit(Op.RETURN);
    return code;
  }
  compileExpr(expr) {
    const code = new Code("top-level");
    this.compile(code, this.prepare(expr), [], true, true);
    code.emit(Op.RETURN);
    return code;
  }
  prepare(expr) {
    return this.optimize ? optimizeDatum(expr, this.stats) : expr;
  }
  compileSequence(code, forms, locals, tail, topLevel = false) {
    if (forms.length === 0) {
      code.emit(Op.CONST, code.addConst(undefinedMarker()));
      return;
    }
    forms.forEach((form, index) => {
      const isLast = index === forms.length - 1;
      this.compile(code, this.prepare(form), locals, tail && isLast, topLevel);
      if (!isLast) {
        code.emit(Op.POP);
      }
    });
  }
  compileBody(code, body, locals, tail) {
    const scanned = scanInternalDefines(body);
    const forms = scanned === null ? body : scanned;
    this.compileSequence(code, forms, locals, tail, false);
  }
  lookupLocal(locals, sym) {
    for (let i = locals.length - 1; i >= 0; i--) {
      if (locals[i] === sym) {
        return i;
      }
    }
    return -1;
  }
  compile(code, expr, locals, tail, topLevel = false) {
    if (isSym(expr)) {
      const index = this.lookupLocal(locals, expr);
      if (index >= 0) {
        code.emit(Op.LOAD, index);
      } else {
        code.emit(Op.GLOAD, expr.name);
      }
      return;
    }
    if (!isPair(expr)) {
      code.emit(Op.CONST, code.addConst(expr));
      return;
    }
    const derived = expandDerived(expr);
    if (derived !== null) {
      this.compile(code, this.prepare(derived), locals, tail, topLevel);
      return;
    }
    const head = formHead(expr);
    const parts = listParts(expr).items;
    switch (head) {
      case "quote":
        code.emit(Op.CONST, code.addConst(parts[1]));
        return;
      case "quasiquote":
        this.compile(code, quasiquoteExpand(parts[1]), locals, tail, topLevel);
        return;
      case "if": {
        this.compile(code, this.prepare(parts[1]), locals, false);
        const jumpFalse = code.emit(Op.JUMP_IF_FALSE, null);
        this.compile(code, this.prepare(parts[2]), locals, tail, topLevel);
        const jumpEnd = code.emit(Op.JUMP, null);
        code.patch(jumpFalse, code.instrs.length);
        if (parts.length === 4) {
          this.compile(code, this.prepare(parts[3]), locals, tail, topLevel);
        } else {
          code.emit(Op.CONST, code.addConst(VOID));
        }
        code.patch(jumpEnd, code.instrs.length);
        return;
      }
      case "begin":
        this.compileBody(code, parts.slice(1), locals, tail);
        return;
      case "lambda":
        this.compileLambda(code, parts, locals, null);
        return;
      case "define": {
        if (!topLevel && locals.length === 0) {
          throw new CompileError("define only at top level or in a body", expr);
        }
        if (isPair(parts[1])) {
          const sig = listParts(parts[1]);
          const lambdaParts = [intern("lambda"),
            arrayToList(sig.items.slice(1), sig.tail), ...parts.slice(2)];
          this.compileLambda(code, lambdaParts, locals, sig.items[0].name);
          code.emit(Op.GDEFINE, sig.items[0].name);
          return;
        }
        if (parts.length === 2) {
          code.emit(Op.CONST, code.addConst(undefinedMarker()));
        } else {
          this.compile(code, this.prepare(parts[2]), locals, false);
        }
        code.emit(Op.GDEFINE, parts[1].name);
        return;
      }
      case "set!": {
        this.compile(code, this.prepare(parts[2]), locals, false);
        const index = this.lookupLocal(locals, parts[1]);
        if (index >= 0) {
          code.emit(Op.STORE, index);
        } else {
          code.emit(Op.GSTORE, parts[1].name);
        }
        code.emit(Op.CONST, code.addConst(undefinedMarker()));
        return;
      }
      case "let":
        this.compileLet(code, parts, locals, tail);
        return;
      case "letrec":
      case "letrec*":
        this.compileLetrec(code, parts, locals, tail);
        return;
      case "let-values":
      case "let*-values": {
        const bindings = listToArray(parts[1], "let-values");
        if (bindings.length !== 1) {
          throw new CompileError("let-values with several bindings not in VM subset", expr);
        }
        const binding = listToArray(bindings[0], "let-values binding");
        const lambda = arrayToList([intern("lambda"), binding[0], ...parts.slice(2)]);
        const call = list(intern("call-with-values"),
          list(intern("lambda"), NIL, binding[1]), lambda);
        this.compile(code, call, locals, tail, topLevel);
        return;
      }
      case "case-lambda":
      case "parameterize":
      case "guard":
      case "define-syntax":
      case "let-syntax":
      case "letrec-syntax":
      case "define-record-type":
      case "define-values":
        throw new CompileError(`${head} is outside the VM subset`, expr);
      default:
        break;
    }
    if (!isNil(listParts(expr).tail)) {
      throw new CompileError("improper application", expr);
    }
    this.compile(code, parts[0], locals, false);
    for (const operand of parts.slice(1)) {
      this.compile(code, this.prepare(operand), locals, false);
    }
    if (tail) {
      this.stats.tailCalls++;
      code.emit(Op.TAIL_CALL, parts.length - 1);
    } else {
      code.emit(Op.CALL, parts.length - 1);
    }
  }
  compileLambda(code, parts, locals, name) {
    const paramsDatum = parts[1];
    let params;
    let rest = false;
    if (isSym(paramsDatum)) {
      params = [paramsDatum];
      rest = true;
    } else {
      const parsed = listParts(paramsDatum);
      params = parsed.items.slice();
      if (isSym(parsed.tail)) {
        params.push(parsed.tail);
        rest = true;
      }
    }
    const inner = new Code(name || "lambda");
    inner.params = rest ? params.length - 1 : params.length;
    inner.rest = rest;
    const innerLocals = [...locals, ...params];
    this.compileBody(inner, parts.slice(2), innerLocals, true);
    inner.emit(Op.RETURN);
    this.stats.closures++;
    code.emit(Op.CLOSURE, code.addConst(inner));
  }
  compileLet(code, parts, locals, tail) {
    let index = 1;
    let loopName = null;
    if (isSym(parts[1])) {
      loopName = parts[1];
      index = 2;
    }
    const bindings = listToArray(parts[index], "let bindings")
      .map((b) => listToArray(b, "let binding"));
    const vars = bindings.map((b) => b[0]);
    const body = parts.slice(index + 1);
    if (loopName !== null) {
      const lambda = arrayToList([intern("lambda"), arrayToList(vars), ...body]);
      const letrecForm = list(intern("letrec"), list(list(loopName, lambda)),
        arrayToList([loopName, ...bindings.map((b) => b[1])]));
      this.compile(code, letrecForm, locals, tail);
      return;
    }
    const lambdaParts = [intern("lambda"), arrayToList(vars), ...body];
    this.compileLambda(code, lambdaParts, locals, null);
    for (const binding of bindings) {
      this.compile(code, this.prepare(binding[1]), locals, false);
    }
    if (tail) {
      this.stats.tailCalls++;
      code.emit(Op.TAIL_CALL, bindings.length);
    } else {
      code.emit(Op.CALL, bindings.length);
    }
  }
  compileLetrec(code, parts, locals, tail) {
    const bindings = listToArray(parts[1], "letrec bindings")
      .map((b) => listToArray(b, "letrec binding"));
    const vars = bindings.map((b) => b[0]);
    const assignments = bindings.map((b) => list(intern("set!"), b[0], b[1]));
    const letForm = arrayToList([
      intern("let"),
      arrayToList(vars.map((v) => list(v, list(intern("void"))))),
      ...assignments,
      ...parts.slice(2),
    ]);
    this.compile(code, letForm, locals, tail);
  }
}
function undefinedMarker() {
  return UNDEFINED;
}
export function compileProgram(forms, opts = {}) {
  const compiler = new Compiler(opts);
  const code = compiler.compileProgram(forms);
  return { code, stats: compiler.stats };
}
export function compileExpr(expr, opts = {}) {
  const compiler = new Compiler(opts);
  const code = compiler.compileExpr(expr);
  return { code, stats: compiler.stats };
}
export function disassemble(code, indent = "") {
  const lines = [];
  lines.push(`${indent}== ${code.name} (params ${code.params}${code.rest ? "+" : ""}) ==`);
  code.consts.forEach((constant, i) => {
    if (constant instanceof Code) {
      lines.push(`${indent}  const ${i}: <code ${constant.name}>`);
    } else {
      lines.push(`${indent}  const ${i}: ${writeDatum(constant)}`);
    }
  });
  code.instrs.forEach((instr, i) => {
    const arg = instr.arg === null ? "" : ` ${instr.arg}`;
    lines.push(`${indent}  ${String(i).padStart(4, "0")} ${instr.op}${arg}`);
  });
  for (const constant of code.consts) {
    if (constant instanceof Code) {
      lines.push(disassemble(constant, indent + "  "));
    }
  }
  return lines.join("\n");
}
export function codeStats(code) {
  let instrs = code.instrs.length;
  let closures = 0;
  let tailCalls = code.instrs.filter((i) => i.op === Op.TAIL_CALL).length;
  for (const constant of code.consts) {
    if (constant instanceof Code) {
      const sub = codeStats(constant);
      instrs += sub.instrs;
      closures += 1 + sub.closures;
      tailCalls += sub.tailCalls;
    }
  }
  return { instrs, closures, tailCalls, consts: code.consts.length };
}
export function serializeCode(code) {
  return {
    name: code.name,
    params: code.params,
    rest: code.rest,
    consts: code.consts.map((c) =>
      c instanceof Code ? { code: serializeCode(c) } : { datum: writeDatum(c) }),
    instrs: code.instrs.map((i) => [i.op, i.arg]),
  };
}
export { Vector };
