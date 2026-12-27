// CPS evaluator with a trampoline: proper tail calls, first-class
// continuations (call/cc), dynamic-wind, multiple values, exception
// handlers, parameters and hygienic-lite macros. Every evaluation step
// returns a thunk; the trampoline runs thunks in a flat loop, so neither
// tail nor non-tail Scheme recursion grows the JS stack per Scheme frame
// beyond a constant.
import {
  Sym, intern, isSym, isPair, NIL, isNil, Pair, list, arrayToList,
  listToArray, listParts, Closure, Primitive, ContinuationProc, Macro,
  Parameter, Values, VOID, UNDEFINED, SchemeError, isTrue, singleValue,
  valuesToArray, writeDatum, Vector, isVector,
} from "./values.mjs";
import { Env, makeGlobalEnv } from "./env.mjs";
import {
  formHead, expandDerived, expandSyntaxRules, parseSyntaxRules,
  scanInternalDefines, quasiquoteExpand, makeRename, makeCompare,
} from "./expand.mjs";
import { parseAll } from "./reader.mjs";
import { parseDefineRecordType, installRecordType } from "./records.mjs";
export class ExitException extends Error {
  constructor(value) {
    super("exit");
    this.value = value;
  }
}
export class Interpreter {
  constructor(opts = {}) {
    this.globalEnv = makeGlobalEnv();
    this.winders = [];
    this.handlers = [];
    this.virtualFS = new Map(Object.entries(opts.files || {}));
    this.features = new Set(opts.features || [
      "paw-scheme", "r7rs", "exact-closed", "ieee-float", "full-unicode",
    ]);
    this.maxSteps = opts.maxSteps || 0;
    this.steps = 0;
    this.commandLine = opts.commandLine || ["pawscheme"];
    this.environmentVars = new Map(Object.entries(opts.env || {}));
    this.randomState = (opts.seed === undefined ? 0x9e3779b9 : opts.seed) >>> 0;
    this.currentInput = null;
    this.currentOutput = null;
    this.currentError = null;
    this.makeEnvironment = null;
    this.startTime = Date.now();
    this.trace = opts.trace === true;
    this.traceLog = [];
  }
  nextRandom() {
    let x = this.randomState || 0x1234567;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.randomState = x >>> 0;
    return this.randomState / 4294967296;
  }
  run(source) {
    const results = this.runAll(source);
    return results.length === 0 ? VOID : results[results.length - 1];
  }
  runAll(source) {
    const datums = parseAll(source);
    return datums.map((datum) => this.evalDatum(datum));
  }
  evalString(source) {
    return this.run(source);
  }
  evalDatum(expr, env = this.globalEnv) {
    return trampoline(this, evalC(this, expr, env, identityK));
  }
  applySync(proc, args) {
    return trampoline(this, applyProc(this, proc, args, identityK));
  }
}
const identityK = (value) => () => ({ done: true, value });
export function trampoline(interp, thunk) {
  let current = thunk;
  while (typeof current === "function") {
    if (interp.maxSteps > 0) {
      interp.steps++;
      if (interp.steps > interp.maxSteps) {
        throw new SchemeError(`step limit exceeded (${interp.maxSteps})`, []);
      }
    }
    current = current();
  }
  return current.value;
}
function bounce(fn) {
  return fn;
}
export function applyProc(interp, proc, args, k) {
  if (proc instanceof Closure) {
    const params = proc.params;
    if (proc.rest === null && args.length !== params.length) {
      throw new SchemeError(
        `${proc.name || "procedure"}: expected ${params.length} arguments, got ${args.length}`,
        args,
      );
    }
    if (proc.rest !== null && args.length < params.length) {
      throw new SchemeError(
        `${proc.name || "procedure"}: expected at least ${params.length} arguments, got ${args.length}`,
        args,
      );
    }
    const frameArgs = args.slice(0, params.length);
    if (proc.rest !== null) {
      frameArgs.push(arrayToList(args.slice(params.length)));
    }
    const frame = proc.env.extend(params, frameArgs, proc.rest, proc.name || "lambda");
    if (interp.trace) {
      interp.traceLog.push(`call ${proc.name || "lambda"} ${args.map((a) => writeDatum(a)).join(" ")}`);
    }
    return bounce(() => evalBody(interp, proc.body, frame, k));
  }
  if (proc instanceof Primitive) {
    if (args.length < proc.min || args.length > proc.max) {
      const want = proc.min === proc.max ? `${proc.min}` : `${proc.min}..${proc.max === Infinity ? "n" : proc.max}`;
      throw new SchemeError(`${proc.name}: expected ${want} arguments, got ${args.length}`, args);
    }
    return bounce(() => proc.fn(args, interp, k));
  }
  if (proc instanceof ContinuationProc) {
    const value = args.length === 0 ? VOID
      : args.length === 1 ? args[0] : new Values(args);
    return bounce(() => travelWinders(interp, proc.winders, () => proc.k(value)));
  }
  if (proc instanceof Parameter) {
    if (args.length === 0) {
      return bounce(() => k(proc.value));
    }
    if (args.length === 1) {
      if (proc.converter !== null) {
        return applyProc(interp, proc.converter, [args[0]], (converted) => () => {
          proc.value = singleValue(converted, "parameter converter");
          return k(VOID);
        });
      }
      proc.value = args[0];
      return bounce(() => k(VOID));
    }
    throw new SchemeError("parameter: expected 0 or 1 arguments", args);
  }
  if (proc !== null && typeof proc === "object" && proc.tag === "vm-closure") {
    throw new SchemeError("bytecode closure called from evaluator; use the VM", [proc]);
  }
  throw new SchemeError(`not a procedure: ${writeDatum(proc)}`, [proc]);
}
export function travelWinders(interp, target, finalThunk) {
  const current = interp.winders;
  let common = 0;
  while (common < current.length && common < target.length &&
         current[common] === target[common]) {
    common++;
  }
  const exits = current.slice(common).reverse();
  const entries = target.slice(common);
  const runExits = (index) => () => {
    if (index >= exits.length) {
      return runEntries(0)();
    }
    interp.winders = interp.winders.slice(0, interp.winders.length - 1);
    return applyProc(interp, exits[index].after, [], () => runExits(index + 1));
  };
  const runEntries = (index) => () => {
    if (index >= entries.length) {
      interp.winders = target.slice();
      return finalThunk();
    }
    interp.winders = [...interp.winders, entries[index]];
    return applyProc(interp, entries[index].before, [], () => runEntries(index + 1));
  };
  return runExits(0);
}
export function raiseScheme(interp, obj, continuable, k) {
  if (interp.handlers.length === 0) {
    const err = obj instanceof SchemeError
      ? obj
      : new SchemeError(`uncaught exception: ${writeDatum(obj)}`, [obj]);
    err.schemeObject = obj;
    throw err;
  }
  const handler = interp.handlers[interp.handlers.length - 1];
  const savedHandlers = interp.handlers;
  interp.handlers = interp.handlers.slice(0, -1);
  const restoreK = (value) => () => {
    interp.handlers = savedHandlers;
    if (!continuable) {
      throw new SchemeError("raise: handler returned", [obj]);
    }
    return k(value);
  };
  return applyProc(interp, handler, [obj], restoreK);
}
function evalBody(interp, body, env, k) {
  if (body.length === 0) {
    return bounce(() => k(VOID));
  }
  const scanned = scanInternalDefines(body);
  const forms = scanned === null ? body : scanned;
  return evalSequence(interp, forms, env, k);
}
function evalSequence(interp, forms, env, k) {
  if (forms.length === 0) {
    return bounce(() => k(VOID));
  }
  if (forms.length === 1) {
    return evalC(interp, forms[0], env, k);
  }
  return evalC(interp, forms[0], env,
    () => bounce(() => evalSequence(interp, forms.slice(1), env, k)));
}
function parseParams(paramsDatum, who = "lambda") {
  if (isSym(paramsDatum)) {
    return { params: [], rest: paramsDatum };
  }
  const { items, tail } = listParts(paramsDatum);
  for (const p of items) {
    if (!isSym(p)) {
      throw new SchemeError(`${who}: parameter is not a symbol`, [p]);
    }
  }
  if (!isNil(tail) && !isSym(tail)) {
    throw new SchemeError(`${who}: bad rest parameter`, [tail]);
  }
  const names = items.map((p) => p.name);
  if (new Set(names).size !== names.length) {
    throw new SchemeError(`${who}: duplicate parameter`, [paramsDatum]);
  }
  return { params: items, rest: isSym(tail) ? tail : null };
}
export function makeClosure(paramsDatum, body, env, name = null) {
  const { params, rest } = parseParams(paramsDatum);
  return new Closure(params, rest, body, env, name);
}
function evalOperands(interp, operands, env, k) {
  const evaluated = new Array(operands.length);
  const step = (index) => () => {
    if (index >= operands.length) {
      return k(evaluated);
    }
    return evalC(interp, operands[index], env, (value) => () => {
      evaluated[index] = singleValue(value, "argument");
      return step(index + 1)();
    });
  };
  return step(0);
}
export function evalC(interp, expr, env, k) {
  if (isSym(expr)) {
    return bounce(() => k(env.get(expr)));
  }
  if (!isPair(expr)) {
    if (isVector(expr)) {
      return bounce(() => k(new Vector(expr.items.slice())));
    }
    if (expr !== null && typeof expr === "object" && expr.bytes instanceof Uint8Array) {
      return bounce(() => k(new expr.constructor(expr.bytes.slice())));
    }
    return bounce(() => k(expr));
  }
  const head = expr.car;
  if (isSym(head)) {
    const macro = env.getOr(head, null);
    if (macro instanceof Macro) {
      return bounce(() => {
        const expanded = expandMacro(interp, macro, expr);
        return evalC(interp, expanded, env, k);
      });
    }
    const derived = expandDerived(expr);
    if (derived !== null) {
      return bounce(() => evalC(interp, derived, env, k));
    }
    switch (head.name) {
      case "quote": {
        const parts = listToArray(expr, "quote");
        if (parts.length !== 2) throw new SchemeError("quote: expected one datum", [expr]);
        return bounce(() => k(parts[1]));
      }
      case "quasiquote": {
        const parts = listToArray(expr, "quasiquote");
        return bounce(() => evalC(interp, quasiquoteExpand(parts[1]), env, k));
      }
      case "if": {
        const parts = listToArray(expr, "if");
        if (parts.length < 3 || parts.length > 4) {
          throw new SchemeError("if: expected (if test then [else])", [expr]);
        }
        return evalC(interp, parts[1], env, (test) => () => {
          if (isTrue(singleValue(test, "if test"))) {
            return evalC(interp, parts[2], env, k);
          }
          if (parts.length === 4) {
            return evalC(interp, parts[3], env, k);
          }
          return k(VOID);
        });
      }
      case "begin": {
        const parts = listToArray(expr, "begin");
        return evalBody(interp, parts.slice(1), env, k);
      }
      case "lambda": {
        const parts = listToArray(expr, "lambda");
        if (parts.length < 3) throw new SchemeError("lambda: missing body", [expr]);
        return bounce(() => k(makeClosure(parts[1], parts.slice(2), env)));
      }
      case "case-lambda": {
        const parts = listToArray(expr, "case-lambda");
        const clauses = parts.slice(1).map((clause) => {
          const clauseParts = listToArray(clause, "case-lambda clause");
          return makeClosure(clauseParts[0], clauseParts.slice(1), env);
        });
        const dispatch = new Primitive("case-lambda", 0, Infinity, (args, i2, k2) => {
          const match = clauses.find((c) =>
            c.rest === null ? args.length === c.params.length : args.length >= c.params.length);
          if (match === undefined) {
            throw new SchemeError(`case-lambda: no clause for ${args.length} arguments`, args);
          }
          return applyProc(i2, match, args, k2);
        }, true);
        return bounce(() => k(dispatch));
      }
      case "define":
        return evalDefine(interp, expr, env, k);
      case "define-values":
        return evalDefineValues(interp, expr, env, k);
      case "define-record-type": {
        const spec = parseDefineRecordType(expr);
        const type = installRecordType(env, spec);
        return bounce(() => k(type));
      }
      case "define-syntax": {
        const parts = listToArray(expr, "define-syntax");
        const macro = makeMacro(interp, parts[1].name, parts[2], env);
        env.define(parts[1], macro);
        return bounce(() => k(macro));
      }
      case "let-syntax":
      case "letrec-syntax":
        return evalLetSyntax(interp, expr, env, k, head.name === "letrec-syntax");
      case "set!": {
        const parts = listToArray(expr, "set!");
        if (!isSym(parts[1])) throw new SchemeError("set!: target must be a symbol", [expr]);
        return evalC(interp, parts[2], env, (value) => () => {
          env.set(parts[1], singleValue(value, "set!"));
          return k(VOID);
        });
      }
      case "let":
        return evalLet(interp, expr, env, k);
      case "letrec":
      case "letrec*":
        return evalLetrec(interp, expr, env, k);
      case "let-values":
      case "let*-values":
        return evalLetValues(interp, expr, env, k, head.name === "let*-values");
      case "parameterize":
        return evalParameterize(interp, expr, env, k);
      case "guard":
        return evalGuard(interp, expr, env, k);
      case "cond-expand":
        return evalCondExpand(interp, expr, env, k);
      case "import":
      case "export":
        return bounce(() => k(VOID));
      case "define-library": {
        const parts = listToArray(expr, "define-library");
        const forms = [];
        for (const decl of parts.slice(2)) {
          if (formHead(decl) === "begin") {
            forms.push(...listToArray(decl, "begin").slice(1));
          } else if (formHead(decl) === "include") {
            forms.push(...includeForms(interp, decl));
          }
        }
        return evalSequence(interp, forms, env, k);
      }
      case "include": {
        return evalSequence(interp, includeForms(interp, expr), env, k);
      }
      case "syntax-error": {
        const parts = listToArray(expr, "syntax-error");
        const message = parts[1] && parts[1].toString ? parts[1].toString() : "syntax error";
        throw new SchemeError(message, parts.slice(2));
      }
      default:
        break;
    }
  }
  const operands = listParts(expr).items.slice(1);
  if (!isNil(listParts(expr).tail)) {
    throw new SchemeError("improper application form", [expr]);
  }
  return evalC(interp, head, env, (procValue) => () => {
    const proc = singleValue(procValue, "operator");
    return evalOperands(interp, operands, env, (args) =>
      applyProc(interp, proc, args, k))();
  });
}
function includeForms(interp, expr) {
  const parts = listToArray(expr, "include");
  const forms = [];
  for (const file of parts.slice(1)) {
    const path = file.toString();
    if (!interp.virtualFS.has(path)) {
      const err = new SchemeError(`include: no such file: ${path}`, [file]);
      err.kind = "file";
      throw err;
    }
    forms.push(...parseAll(interp.virtualFS.get(path)));
  }
  return forms;
}
function evalDefine(interp, expr, env, k) {
  const parts = listToArray(expr, "define");
  if (isPair(parts[1])) {
    const sig = listParts(parts[1]);
    const name = sig.items[0];
    const params = arrayToList(sig.items.slice(1), sig.tail);
    const closure = makeClosure(params, parts.slice(2), env, name.name);
    env.define(name, closure);
    return bounce(() => k(closure));
  }
  if (!isSym(parts[1])) {
    throw new SchemeError("define: bad target", [expr]);
  }
  if (parts.length === 2) {
    env.define(parts[1], UNDEFINED);
    return bounce(() => k(VOID));
  }
  return evalC(interp, parts[2], env, (value) => () => {
    const stored = singleValue(value, "define");
    if (stored instanceof Closure && stored.name === null) {
      stored.name = parts[1].name;
    }
    env.define(parts[1], stored);
    return k(stored);
  });
}
function bindFormals(formals, values, who) {
  const { params, rest } = parseParams(formals, who);
  if (rest === null && values.length !== params.length) {
    throw new SchemeError(`${who}: expected ${params.length} values, got ${values.length}`, values);
  }
  if (rest !== null && values.length < params.length) {
    throw new SchemeError(`${who}: expected at least ${params.length} values, got ${values.length}`, values);
  }
  const pairs = params.map((p, i) => [p, values[i]]);
  if (rest !== null) {
    pairs.push([rest, arrayToList(values.slice(params.length))]);
  }
  return pairs;
}
function evalDefineValues(interp, expr, env, k) {
  const parts = listToArray(expr, "define-values");
  return evalC(interp, parts[2], env, (value) => () => {
    const pairs = bindFormals(parts[1], valuesToArray(value), "define-values");
    for (const [sym, v] of pairs) {
      env.define(sym, v);
    }
    return k(VOID);
  });
}
function evalLet(interp, expr, env, k) {
  const parts = listToArray(expr, "let");
  let index = 1;
  let loopName = null;
  if (isSym(parts[1])) {
    loopName = parts[1];
    index = 2;
  }
  const bindings = listToArray(parts[index], "let bindings").map((b) => listToArray(b, "let binding"));
  const vars = bindings.map((b) => b[0]);
  const inits = bindings.map((b) => b[1]);
  const body = parts.slice(index + 1);
  if (loopName !== null) {
    const frame = env.child(loopName.name);
    const closure = new Closure(vars, null, body, frame, loopName.name);
    frame.define(loopName, closure);
    return evalOperands(interp, inits, env, (args) =>
      applyProc(interp, closure, args, k));
  }
  return evalOperands(interp, inits, env, (args) => {
    const frame = env.extend(vars, args, null, "let");
    return evalBody(interp, body, frame, k);
  });
}
function evalLetrec(interp, expr, env, k) {
  const parts = listToArray(expr, "letrec");
  const bindings = listToArray(parts[1], "letrec bindings").map((b) => listToArray(b, "letrec binding"));
  const frame = env.child("letrec");
  for (const [name] of bindings) {
    frame.defineUndefined(name);
  }
  const step = (index) => () => {
    if (index >= bindings.length) {
      return evalBody(interp, parts.slice(2), frame, k);
    }
    const [name, init] = bindings[index];
    return evalC(interp, init, frame, (value) => () => {
      frame.set(name, singleValue(value, "letrec init"));
      return step(index + 1)();
    });
  };
  return step(0);
}
function evalLetValues(interp, expr, env, k, sequential) {
  const parts = listToArray(expr, "let-values");
  const bindings = listToArray(parts[1], "let-values bindings").map((b) => listToArray(b, "let-values binding"));
  const step = (index, currentEnv) => () => {
    if (index >= bindings.length) {
      return evalBody(interp, parts.slice(2), currentEnv, k);
    }
    const [formals, init] = bindings[index];
    const initEnv = sequential ? currentEnv : env;
    return evalC(interp, init, initEnv, (value) => () => {
      const pairs = bindFormals(formals, valuesToArray(value), "let-values");
      const nextEnv = currentEnv.extendPairs(pairs, "let-values");
      return step(index + 1, nextEnv)();
    });
  };
  return step(0, env);
}
function evalParameterize(interp, expr, env, k) {
  const parts = listToArray(expr, "parameterize");
  const bindings = listToArray(parts[1], "parameterize bindings").map((b) => listToArray(b, "parameterize binding"));
  const step = (index, collected) => () => {
    if (index >= bindings.length) {
      const saved = collected.map(([param]) => param.value);
      const winder = {
        before: new Primitive("parameterize-before", 0, 0, (args, i2, k2) => {
          collected.forEach(([param, value]) => { param.value = value; });
          return k2(VOID);
        }),
        after: new Primitive("parameterize-after", 0, 0, (args, i2, k2) => {
          collected.forEach(([param], i) => { param.value = saved[i]; });
          return k2(VOID);
        }),
      };
      return applyDynamicWind(interp, winder,
        (kk) => evalBody(interp, parts.slice(2), env, kk), k);
    }
    const [paramExpr, valueExpr] = bindings[index];
    return evalC(interp, paramExpr, env, (paramValue) => () => {
      const param = singleValue(paramValue, "parameterize");
      if (!(param instanceof Parameter)) {
        throw new SchemeError("parameterize: not a parameter", [param]);
      }
      return evalC(interp, valueExpr, env, (value) => () => {
        const raw = singleValue(value, "parameterize value");
        if (param.converter !== null) {
          return applyProc(interp, param.converter, [raw], (converted) => () =>
            step(index + 1, [...collected, [param, singleValue(converted, "converter")]])());
        }
        return step(index + 1, [...collected, [param, raw]])();
      });
    });
  };
  return step(0, []);
}
export function applyDynamicWind(interp, winder, thunkFn, k) {
  return bounce(() => applyProc(interp, winder.before, [], () => () => {
    interp.winders = [...interp.winders, winder];
    return thunkFn((value) => () => {
      interp.winders = interp.winders.filter((w) => w !== winder);
      return applyProc(interp, winder.after, [], () => () => k(value));
    });
  }));
}
function evalGuard(interp, expr, env, k) {
  const parts = listToArray(expr, "guard");
  const spec = listToArray(parts[1], "guard spec");
  const varName = spec[0];
  const clauses = spec.slice(1);
  const escapeWinders = interp.winders.slice();
  const handler = new Primitive("guard-handler", 1, 1, (args, i2, raiseK) => {
    const frame = env.extend([varName], [args[0]], null, "guard");
    const condForm = arrayToList([intern("cond"), ...clauses,
      list(intern("else"), list(intern("raise-continuable"), varName))]);
    return travelWinders(i2, escapeWinders, () => evalC(i2, condForm, frame, k));
  }, true);
  const savedHandlers = interp.handlers;
  interp.handlers = [...savedHandlers, handler];
  return evalBody(interp, parts.slice(2), env, (value) => () => {
    interp.handlers = savedHandlers;
    return k(value);
  });
}
function evalCondExpand(interp, expr, env, k) {
  const parts = listToArray(expr, "cond-expand");
  for (const clauseDatum of parts.slice(1)) {
    const clause = listToArray(clauseDatum, "cond-expand clause");
    const requirement = clause[0];
    if (checkFeatureRequirement(interp, requirement)) {
      return evalSequence(interp, clause.slice(1), env, k);
    }
  }
  throw new SchemeError("cond-expand: no clause matched", [expr]);
}
function checkFeatureRequirement(interp, req) {
  if (isSym(req)) {
    return req.name === "else" || interp.features.has(req.name);
  }
  if (isPair(req)) {
    const parts = listToArray(req, "feature requirement");
    const head = isSym(parts[0]) ? parts[0].name : "";
    if (head === "and") return parts.slice(1).every((r) => checkFeatureRequirement(interp, r));
    if (head === "or") return parts.slice(1).some((r) => checkFeatureRequirement(interp, r));
    if (head === "not") return !checkFeatureRequirement(interp, parts[1]);
    if (head === "library") return true;
  }
  return false;
}
export function makeMacro(interp, name, transformerExpr, env) {
  if (formHead(transformerExpr) === "syntax-rules") {
    return new Macro(name, { kind: "syntax-rules", rules: parseSyntaxRules(transformerExpr) }, env);
  }
  if (formHead(transformerExpr) === "er-macro-transformer") {
    const parts = listToArray(transformerExpr, "er-macro-transformer");
    const proc = interp.evalDatum(parts[1], env);
    return new Macro(name, { kind: "er", proc }, env);
  }
  const value = interp.evalDatum(transformerExpr, env);
  if (value instanceof Macro) {
    return value;
  }
  throw new SchemeError("define-syntax: bad transformer", [transformerExpr]);
}
function evalLetSyntax(interp, expr, env, k, recursive) {
  const parts = listToArray(expr, "let-syntax");
  const bindings = listToArray(parts[1], "let-syntax bindings").map((b) => listToArray(b, "let-syntax binding"));
  const frame = env.child("let-syntax");
  for (const [name, transformer] of bindings) {
    const macro = makeMacro(interp, name.name, transformer, recursive ? frame : env);
    frame.define(name, macro);
  }
  return evalBody(interp, parts.slice(2), frame, k);
}
export function expandMacro(interp, macro, expr) {
  const transformer = macro.transformer;
  if (transformer.kind === "syntax-rules") {
    return expandSyntaxRules(transformer.rules, expr);
  }
  if (transformer.kind === "er") {
    const rename = makeRename();
    const compare = makeCompare();
    const renameProc = new Primitive("rename", 1, 1, (args, i2, k2) => k2(rename(args[0])));
    const compareProc = new Primitive("compare", 2, 2,
      (args, i2, k2) => k2(compare(args[0], args[1])));
    return interp.applySync(transformer.proc, [expr, renameProc, compareProc]);
  }
  throw new SchemeError("unknown macro transformer", [macro]);
}
export function expandOnce(interp, expr, env = interp.globalEnv) {
  if (isPair(expr) && isSym(expr.car)) {
    const macro = env.getOr(expr.car, null);
    if (macro instanceof Macro) {
      return expandMacro(interp, macro, expr);
    }
    const derived = expandDerived(expr);
    if (derived !== null) {
      return derived;
    }
  }
  return expr;
}
export { Env };
