import { NIL, Pair, Sym, Keyword, LispChar, Rational, LispVector, HashTable, Builtin, Procedure, Macro, Values, PawLispError, ThrowSignal, ReturnSignal, sym, gensym, list, listFromArray, listToArray, isTruthy, parseLambdaList, typeNameOf } from "./values.mjs";
import { Env, makeGlobalEnv, bindParams, bindDestructuring } from "./env.mjs";
import { read, readAll } from "./reader.mjs";
import { printValue, displayValue, prettyPrint, formatLisp } from "./printer.mjs";
import { LispClass, Instance, GenericFunction, Method, Condition, parseSlotDef, parseMethodParams, typeMatches, describeClass, describeGeneric } from "./clos.mjs";
import { installStdlib, PRELUDE_SOURCE } from "./stdlib.mjs";
export class Bounce {
  constructor(expr, env) {
    this.__bounce = true;
    this.expr = expr;
    this.env = env;
  }
}
export class SymbolMacro {
  constructor(expansion) {
    this.kind = "symbol-macro";
    this.expansion = expansion;
  }
}
const SPECIAL_FORMS = new Set([
  "quote", "quasiquote", "unquote", "unquote-splicing", "if", "cond", "case", "ecase", "typecase",
  "when", "unless", "and", "or", "begin", "progn", "prog1", "prog2", "let", "let*", "letrec",
  "lambda", "fn", "function", "define", "defun", "defmacro", "defvar", "defparameter", "defconstant",
  "setq", "set!", "while", "until", "do", "dotimes", "dolist", "loop", "for",
  "block", "return-from", "return", "catch", "throw", "unwind-protect", "handler-case", "try",
  "defclass", "defgeneric", "defmethod", "setf", "incf", "decf", "push", "pop", "rotatef",
  "destructuring-bind", "multiple-value-bind", "multiple-value-call", "flet", "labels", "macrolet",
  "symbol-macrolet", "declare", "the", "locally", "eval-when", "with-output-to-string",
  "time", "assert", "check-type", "in-package", "export", "require", "provide", "compiler-let",
  "values", "nth-value", "restart-case", "handler-bind", "ignore-errors", "with-slots", "with-accessors",
]);
export class Interpreter {
  constructor(options = {}) {
    this.global = makeGlobalEnv();
    this.classes = new Map();
    this.outputChunks = [];
    this.onOutput = options.onOutput ?? null;
    this.evalCount = 0;
    this.macroExpandCount = 0;
    this.callCount = 0;
    this.maxSteps = options.maxSteps ?? Infinity;
    this.steps = 0;
    this.lastTimingMs = null;
    this.features = new Set(options.features ?? ["pawlisp", "clos-lite", "tco"]);
    this.dynamicHandlers = [];
    this.restarts = [];
    this.gensymCounter = 0;
    this.currentPackage = "pawlisp-user";
    this.traceDepth = 0;
    this.traced = new Set();
    if (options.installStdlib !== false) installStdlib(this);
    if (options.prelude !== false && options.installStdlib !== false) {
      this.evalSource(PRELUDE_SOURCE);
    }
  }
  writeString(text) {
    const s = String(text);
    this.outputChunks.push(s);
    if (this.onOutput) this.onOutput(s);
    return s;
  }
  outputText() {
    return this.outputChunks.join("");
  }
  clearOutput() {
    this.outputChunks = [];
  }
  defineGlobal(name, value) {
    this.global.define(sym(name), value);
    return value;
  }
  lookupGlobal(name, fallback = undefined) {
    return this.global.lookupOr(sym(name), fallback);
  }
  registerClass(cls) {
    this.classes.set(cls.name, cls);
    this.global.define(sym(cls.name), cls);
    return cls;
  }
  findClass(name) {
    if (name instanceof LispClass) return name;
    const key = name instanceof Sym ? name.name : String(name);
    return this.classes.get(key) ?? null;
  }
  ensureGeneric(name) {
    const existing = this.global.lookupOr(sym(name), null);
    if (existing instanceof GenericFunction) return existing;
    const generic = new GenericFunction(name);
    this.global.define(sym(name), generic);
    return generic;
  }
  evalSource(source, env = this.global) {
    const forms = readAll(source);
    let result = NIL;
    for (const form of forms) result = this.eval(form, env);
    return result;
  }
  evalString(source, env = this.global) {
    return this.evalSource(source, env);
  }
  evalAllSource(source, env = this.global) {
    return readAll(source).map((form) => this.eval(form, env));
  }
  primary(value) {
    if (value instanceof Values) return value.items.length ? value.items[0] : NIL;
    return value;
  }
  eval(form, env = this.global) {
    let result = this.evalStep(form, env, true);
    while (result instanceof Bounce) {
      this.tick();
      result = this.evalStep(result.expr, result.env, true);
    }
    return result;
  }
  tick() {
    this.steps++;
    if (this.steps > this.maxSteps) {
      throw new PawLispError("step limit exceeded", { type: "step-limit" });
    }
  }
  evalBody(forms, env, tail = false) {
    if (!forms || forms.length === 0) return NIL;
    for (let i = 0; i < forms.length - 1; i++) {
      this.primary(this.eval(forms[i], env));
    }
    const last = forms[forms.length - 1];
    if (tail) return new Bounce(last, env);
    return this.eval(last, env);
  }
  evalArgs(forms, env) {
    const args = [];
    for (const form of forms) args.push(this.primary(this.eval(form, env)));
    return args;
  }
  parsedParams(proc) {
    if (!proc.parsed) proc.parsed = parseLambdaList(proc.params, proc.name ?? "lambda");
    return proc.parsed;
  }
  bindProcedure(proc, args) {
    const parsed = this.parsedParams(proc);
    return bindParams(proc.env, parsed, args, proc.name ?? "lambda", (form, local) => this.primary(this.eval(form, local)), this);
  }
  applyValue(proc, args) {
    this.callCount++;
    if (proc instanceof Builtin) {
      proc.checkArity(args);
      return proc.fn(args, this.makeContext());
    }
    if (proc instanceof Procedure) {
      const local = this.bindProcedure(proc, args);
      let result = this.evalBody(proc.body, local, true);
      while (result instanceof Bounce) {
        this.tick();
        result = this.evalStep(result.expr, result.env, true);
      }
      return result;
    }
    if (proc instanceof GenericFunction) {
      return this.dispatchGeneric(proc, args);
    }
    if (proc instanceof Macro) {
      throw new PawLispError("cannot apply macro as function", { type: "type-error" });
    }
    if (proc instanceof LispClass) {
      return this.makeInstance(proc, args);
    }
    if (typeof proc === "function") {
      return proc(...args);
    }
    if (proc instanceof Sym) {
      const resolved = this.global.lookup(proc);
      return this.applyValue(resolved, args);
    }
    throw new PawLispError(`not callable: ${printValue(proc)}`, { type: "type-error", value: proc });
  }
  makeContext(env = this.global) {
    return {
      interp: this,
      env,
      apply: (proc, args) => this.applyValue(proc, args),
      eval: (form, e = env) => this.eval(form, e),
      evalSource: (src, e = env) => this.evalSource(src, e),
      print: (v) => printValue(v),
      display: (v) => displayValue(v),
      writeString: (s) => this.writeString(s),
      format: (fmt, args) => formatLisp(fmt, args),
    };
  }
  makeInstance(cls, args) {
    const initargs = new Map();
    for (let i = 0; i < args.length; i += 2) {
      const key = args[i];
      if (!(key instanceof Keyword)) throw new PawLispError("make-instance: expected keyword initarg", { type: "syntax-error", value: key });
      if (i + 1 >= args.length) throw new PawLispError(`make-instance: missing value for :${key.name}`, { type: "syntax-error" });
      initargs.set(key.name, args[i + 1]);
    }
    const instance = new Instance(cls, initargs, (form) => this.primary(this.eval(form, this.global)));
    const initialize = this.global.lookupOr(sym("initialize-instance"), null);
    if (initialize instanceof GenericFunction && initialize.methods.length > 0) {
      const applicable = initialize.applicableMethods([instance]);
      const hasSpecific = applicable.some((m) => m.specializers[0] instanceof LispClass);
      if (hasSpecific) this.applyValue(initialize, [instance]);
    }
    return instance;
  }
  dispatchGeneric(generic, args) {
    const applicable = generic.applicableMethods(args);
    const befores = applicable.filter((m) => m.qualifier === "before");
    const afters = applicable.filter((m) => m.qualifier === "after").reverse();
    const arounds = applicable.filter((m) => m.qualifier === "around");
    const primaries = applicable.filter((m) => !m.qualifier);
    if (primaries.length === 0 && arounds.length === 0) {
      throw new PawLispError(`no applicable method for ${generic.name} with args ${args.map((a) => printValue(a)).join(" ")}`, { type: "no-applicable-method", value: listFromArray(args) });
    }
    const chain = [...arounds, ...primaries];
    const invokeAt = (index, enteredPrimary) => {
      if (index >= chain.length) {
        throw new PawLispError(`call-next-method: no next method for ${generic.name}`, { type: "no-next-method" });
      }
      const method = chain[index];
      const isFirstPrimary = index === arounds.length && !enteredPrimary;
      const runMethod = (callArgs) => {
        const local = this.bindMethod(method, callArgs);
        local.define(sym("call-next-method"), new Builtin("call-next-method", (nextArgs) => {
          return invokeAt(index + 1, enteredPrimary || index >= arounds.length, nextArgs.length ? nextArgs : args);
        }));
        local.define(sym("next-method-p"), new Builtin("next-method-p", () => index + 1 < chain.length));
        let result = this.evalBody(method.body, local, true);
        while (result instanceof Bounce) {
          this.tick();
          result = this.evalStep(result.expr, result.env, true);
        }
        return result;
      };
      if (isFirstPrimary) {
        for (const before of befores) this.invokeMethodPlain(before, args, generic);
        const result = runMethod(args);
        for (const after of afters) this.invokeMethodPlain(after, args, generic);
        return result;
      }
      return runMethod(args);
    };
    const invokeWithArgs = (index, entered, callArgs) => {
      void callArgs;
      return invokeAt(index, entered);
    };
    void invokeWithArgs;
    return invokeAt(0, false);
  }
  invokeMethodPlain(method, args, generic) {
    const local = this.bindMethod(method, args);
    local.define(sym("call-next-method"), new Builtin("call-next-method", () => {
      throw new PawLispError(`call-next-method not available in ${method.qualifier} method of ${generic.name}`, { type: "no-next-method" });
    }));
    let result = this.evalBody(method.body, local, true);
    while (result instanceof Bounce) result = this.evalStep(result.expr, result.env, true);
    return result;
  }
  bindMethod(method, args) {
    const local = new Env(method.env);
    const params = method.params;
    if (args.length < params.length) {
      throw new PawLispError(`${method.genericName}: expected at least ${params.length} arguments, got ${args.length}`, { type: "arity-error" });
    }
    if (!method.rest && args.length !== params.length) {
      throw new PawLispError(`${method.genericName}: expected ${params.length} arguments, got ${args.length}`, { type: "arity-error" });
    }
    params.forEach((param, i) => local.define(param.name, args[i]));
    if (method.rest) local.define(method.rest, listFromArray(args.slice(params.length)));
    return local;
  }
  expandMacroOnce(form, env = this.global) {
    if (!(form instanceof Pair) || !(form.car instanceof Sym)) return { expanded: form, didExpand: false };
    const macro = env.lookupOr(form.car, null);
    if (!(macro instanceof Macro)) return { expanded: form, didExpand: false };
    this.macroExpandCount++;
    const argForms = dottedArgForms(form.cdr);
    const local = bindParams(macro.env, this.parsedParams(macro), argForms, macro.name ?? "macro", (f, e) => this.primary(this.eval(f, e)), this);
    let result = this.evalBody(macro.body, local, true);
    while (result instanceof Bounce) result = this.evalStep(result.expr, result.env, true);
    return { expanded: result, didExpand: true };
  }
  macroexpand1(form, env = this.global) {
    return this.expandMacroOnce(form, env).expanded;
  }
  macroexpand(form, env = this.global) {
    let current = form;
    for (let guard = 0; guard < 1000; guard++) {
      const { expanded, didExpand } = this.expandMacroOnce(current, env);
      current = expanded;
      if (!didExpand) break;
    }
    if (current instanceof Pair) {
      if (current.car instanceof Sym && current.car.name === "quote") return current;
      const items = [];
      let cur = current;
      while (cur instanceof Pair) {
        items.push(this.macroexpand(cur.car, env));
        cur = cur.cdr;
      }
      return listFromArray(items, cur === NIL ? NIL : this.macroexpand(cur, env));
    }
    return current;
  }
  quasiquote(form, env, depth = 1) {
    if (form instanceof Pair) {
      const head = form.car;
      if (head instanceof Sym && head.name === "unquote") {
        const arg = form.cdr instanceof Pair ? form.cdr.car : NIL;
        if (depth === 1) return this.primary(this.eval(arg, env));
        return list(sym("unquote"), this.quasiquote(arg, env, depth - 1));
      }
      if (head instanceof Sym && head.name === "quasiquote") {
        const arg = form.cdr instanceof Pair ? form.cdr.car : NIL;
        return list(sym("quasiquote"), this.quasiquote(arg, env, depth + 1));
      }
      const out = [];
      let cur = form;
      while (cur instanceof Pair) {
        const item = cur.car;
        if (item instanceof Pair && item.car instanceof Sym && item.car.name === "unquote-splicing" && depth === 1) {
          const spliced = this.primary(this.eval(item.cdr.car, env));
          if (spliced === NIL) {
            // splice nothing
          } else if (spliced instanceof Pair) {
            for (const x of listToArray(spliced, "unquote-splicing")) out.push(x);
          } else if (spliced instanceof LispVector) {
            out.push(...spliced.items);
          } else throw new PawLispError("unquote-splicing: expected list", { type: "type-error", value: spliced });
        } else {
          out.push(this.quasiquote(item, env, depth));
        }
        cur = cur.cdr;
      }
      const tail = cur === NIL ? NIL : this.quasiquote(cur, env, depth);
      return listFromArray(out, tail);
    }
    if (form instanceof LispVector) {
      return new LispVector(form.items.map((x) => this.quasiquote(x, env, depth)));
    }
    return form;
  }
  evalStep(form, env, tail) {
    this.evalCount++;
    this.tick();
    if (form === NIL || form === true || form === false) return form;
    if (typeof form === "number" || typeof form === "string") return form;
    if (form instanceof Keyword || form instanceof LispChar || form instanceof Rational) return form;
    if (form instanceof LispVector || form instanceof HashTable) return form;
    if (form instanceof Procedure || form instanceof Builtin || form instanceof GenericFunction || form instanceof LispClass || form instanceof Instance) return form;
    if (form instanceof Sym) {
      const value = env.lookup(form);
      if (value instanceof SymbolMacro) return tail ? new Bounce(value.expansion, env) : this.eval(value.expansion, env);
      return value;
    }
    if (!(form instanceof Pair)) return form;
    const head = form.car;
    if (head instanceof Sym) {
      const name = head.name;
      if (SPECIAL_FORMS.has(name)) {
        const shadowed = env.findEnv(head);
        const isGlobalSpecial = !shadowed || shadowed === this.global;
        const bound = env.lookupOr(head, null);
        if (isGlobalSpecial && !(bound instanceof Procedure) && !(bound instanceof Builtin)) {
          return this.evalSpecial(name, form, env, tail);
        }
        if (!shadowed) return this.evalSpecial(name, form, env, tail);
      }
      const maybeMacro = env.lookupOr(head, null);
      if (maybeMacro instanceof Macro) {
        const { expanded } = this.expandMacroOnce(form, env);
        return tail ? new Bounce(expanded, env) : this.eval(expanded, env);
      }
    }
    const proc = this.primary(this.eval(head, env));
    const argForms = dottedArgForms(form.cdr);
    if (proc instanceof Builtin && proc.name === "apply" && tail && argForms.length >= 2) {
      const fn = this.primary(this.eval(argForms[0], env));
      const middle = argForms.slice(1, -1).map((f) => this.primary(this.eval(f, env)));
      const lastList = this.primary(this.eval(argForms[argForms.length - 1], env));
      const spread = lastList === NIL ? [] : listToArray(lastList, "apply");
      return this.applyTail(fn, [...middle, ...spread], env);
    }
    const args = this.evalArgs(argForms, env);
    if (tail) return this.applyTail(proc, args, env);
    return this.applyValue(proc, args);
  }
  applyTail(proc, args, env) {
    void env;
    if (proc instanceof Procedure) {
      const local = this.bindProcedure(proc, args);
      return this.evalBody(proc.body, local, true);
    }
    if (proc instanceof GenericFunction) {
      const applicable = proc.applicableMethods(args);
      const hasAround = applicable.some((m) => m.qualifier === "around");
      const hasBeforeAfter = applicable.some((m) => m.qualifier === "before" || m.qualifier === "after");
      const primaries = applicable.filter((m) => !m.qualifier);
      if (!hasAround && !hasBeforeAfter && primaries.length > 0) {
        const method = primaries[0];
        const local = this.bindMethod(method, args);
        const nextMethods = primaries.slice(1);
        local.define(sym("call-next-method"), new Builtin("call-next-method", (nextArgs) => {
          if (nextMethods.length === 0) throw new PawLispError("call-next-method: no next method", { type: "no-next-method" });
          const fake = new GenericFunction(proc.name);
          fake.methods = nextMethods;
          return this.dispatchGeneric(fake, nextArgs.length ? nextArgs : args);
        }));
        local.define(sym("next-method-p"), new Builtin("next-method-p", () => nextMethods.length > 0));
        return this.evalBody(method.body, local, true);
      }
      return this.dispatchGeneric(proc, args);
    }
    return this.applyValue(proc, args);
  }
  evalSpecial(name, form, env, tail) {
    const args = dottedArgForms(form.cdr);
    switch (name) {
      case "quote": return args.length ? args[0] : NIL;
      case "quasiquote": return this.quasiquote(args[0] ?? NIL, env, 1);
      case "unquote": throw new PawLispError("unquote outside quasiquote", { type: "syntax-error" });
      case "unquote-splicing": throw new PawLispError("unquote-splicing outside quasiquote", { type: "syntax-error" });
      case "if": {
        const test = this.primary(this.eval(args[0] ?? false, env));
        if (isTruthy(test)) return tail ? new Bounce(args[1] ?? NIL, env) : this.eval(args[1] ?? NIL, env);
        if (args.length > 2) return tail ? new Bounce(args[2], env) : this.eval(args[2], env);
        return NIL;
      }
      case "when": {
        const test = this.primary(this.eval(args[0], env));
        if (!isTruthy(test)) return NIL;
        return this.evalBody(args.slice(1), env, tail);
      }
      case "unless": {
        const test = this.primary(this.eval(args[0], env));
        if (isTruthy(test)) return NIL;
        return this.evalBody(args.slice(1), env, tail);
      }
      case "and": {
        if (args.length === 0) return true;
        for (let i = 0; i < args.length - 1; i++) {
          const value = this.primary(this.eval(args[i], env));
          if (!isTruthy(value)) return value;
        }
        return tail ? new Bounce(args[args.length - 1], env) : this.eval(args[args.length - 1], env);
      }
      case "or": {
        for (let i = 0; i < args.length - 1; i++) {
          const value = this.primary(this.eval(args[i], env));
          if (isTruthy(value)) return value;
        }
        if (args.length === 0) return false;
        return tail ? new Bounce(args[args.length - 1], env) : this.eval(args[args.length - 1], env);
      }
      case "begin":
      case "progn":
      case "locally":
      case "eval-when": {
        const body = name === "eval-when" && args.length && args[0] instanceof Pair ? args.slice(1) : args;
        const filtered = body.filter((f) => !(f instanceof Pair && f.car instanceof Sym && f.car.name === "declare"));
        return this.evalBody(filtered, env, tail);
      }
      case "prog1": {
        const first = this.eval(args[0] ?? NIL, env);
        for (const extra of args.slice(1)) this.eval(extra, env);
        return first;
      }
      case "prog2": {
        this.eval(args[0] ?? NIL, env);
        const second = this.eval(args[1] ?? NIL, env);
        for (const extra of args.slice(2)) this.eval(extra, env);
        return second;
      }
      case "cond": return this.evalCond(args, env, tail);
      case "case":
      case "ecase": return this.evalCase(args, env, tail, name === "ecase");
      case "typecase": return this.evalTypecase(args, env, tail);
      case "let": return this.evalLet(args, env, tail, "let");
      case "let*": return this.evalLet(args, env, tail, "let*");
      case "letrec": return this.evalLet(args, env, tail, "letrec");
      case "lambda":
      case "fn": {
        const params = args[0] ?? NIL;
        const body = stripDeclarations(args.slice(1));
        return new Procedure(params, null, body, env, null);
      }
      case "function": {
        const target = args[0];
        if (target instanceof Sym) return env.lookup(target);
        return this.eval(target, env);
      }
      case "define": return this.evalDefine(args, env);
      case "defun": return this.evalDefun(args, env, false);
      case "defmacro": return this.evalDefun(args, env, true);
      case "defvar": {
        const varName = args[0];
        if (env.lookupOr(varName, undefined) === undefined && args.length > 1) {
          env.define(varName, this.primary(this.eval(args[1], env)));
        } else if (env.lookupOr(varName, undefined) === undefined) env.define(varName, NIL);
        return varName;
      }
      case "defparameter":
      case "defconstant": {
        const varName = args[0];
        env.define(varName, args.length > 1 ? this.primary(this.eval(args[1], env)) : NIL);
        return varName;
      }
      case "setq": {
        let result = NIL;
        for (let i = 0; i < args.length; i += 2) {
          const varName = args[i];
          result = this.primary(this.eval(args[i + 1] ?? NIL, env));
          env.setOrDefine(varName, result);
        }
        return result;
      }
      case "set!": {
        const value = this.primary(this.eval(args[1] ?? NIL, env));
        env.set(args[0], value);
        return value;
      }
      case "while": {
        let result = NIL;
        while (isTruthy(this.primary(this.eval(args[0], env)))) {
          result = NIL;
          for (const bodyForm of args.slice(1)) result = this.eval(bodyForm, env);
          this.tick();
        }
        return result;
      }
      case "until": {
        let result = NIL;
        while (!isTruthy(this.primary(this.eval(args[0], env)))) {
          result = NIL;
          for (const bodyForm of args.slice(1)) result = this.eval(bodyForm, env);
          this.tick();
        }
        return result;
      }
      case "dotimes": {
        const spec = listToArray(args[0], "dotimes");
        const varName = spec[0];
        const count = Math.trunc(Number(this.primary(this.eval(spec[1], env))));
        const local = new Env(env);
        let result = NIL;
        for (let i = 0; i < count; i++) {
          local.define(varName, i);
          for (const bodyForm of args.slice(1)) result = this.eval(bodyForm, local);
        }
        if (spec[2] !== undefined) {
          local.define(varName, count);
          result = this.eval(spec[2], local);
        }
        return result;
      }
      case "dolist": {
        const spec = listToArray(args[0], "dolist");
        const varName = spec[0];
        const collection = this.primary(this.eval(spec[1], env));
        const items = collection === NIL ? [] : collection instanceof Pair ? listToArray(collection, "dolist") : collection instanceof LispVector ? collection.items : [...String(collection)];
        const local = new Env(env);
        let result = NIL;
        for (const item of items) {
          local.define(varName, item);
          for (const bodyForm of args.slice(1)) result = this.eval(bodyForm, local);
        }
        if (spec[2] !== undefined) {
          local.define(varName, NIL);
          result = this.eval(spec[2], local);
        }
        return result;
      }
      case "do": return this.evalDo(args, env);
      case "loop": return this.evalLoop(args, env);
      case "for": return this.evalFor(args, env);
      case "block": {
        const tag = args[0] instanceof Sym ? args[0].name : String(args[0]);
        try {
          return this.evalBody(args.slice(1), env, false);
        } catch (err) {
          if (err instanceof ReturnSignal && err.tag === tag) return err.value;
          throw err;
        }
      }
      case "return-from": {
        const tag = args[0] instanceof Sym ? args[0].name : String(args[0]);
        const value = args.length > 1 ? this.eval(args[1], env) : NIL;
        throw new ReturnSignal(tag, value);
      }
      case "return": {
        const value = args.length ? this.eval(args[0], env) : NIL;
        throw new ReturnSignal(null, value);
      }
      case "catch": {
        const tag = this.primary(this.eval(args[0], env));
        try {
          return this.evalBody(args.slice(1), env, false);
        } catch (err) {
          if (err instanceof ThrowSignal && err.tag === tag) return err.value;
          if (err instanceof ThrowSignal && tag instanceof Sym && err.tag instanceof Sym && err.tag.name === tag.name) return err.value;
          throw err;
        }
      }
      case "throw": {
        const tag = this.primary(this.eval(args[0], env));
        const value = args.length > 1 ? this.eval(args[1], env) : NIL;
        throw new ThrowSignal(tag, value);
      }
      case "unwind-protect": {
        try {
          return this.eval(args[0], env);
        } finally {
          for (const cleanup of args.slice(1)) this.eval(cleanup, env);
        }
      }
      case "handler-case":
      case "try": return this.evalHandlerCase(args, env, tail);
      case "ignore-errors": {
        try {
          return this.evalBody(args, env, false);
        } catch (err) {
          if (err instanceof ThrowSignal || err instanceof ReturnSignal) throw err;
          return new Values([NIL, this.conditionFromError(err)]);
        }
      }
      case "handler-bind": {
        return this.evalBody(args.slice(1), env, tail);
      }
      case "restart-case": {
        return this.eval(args[0], env);
      }
      case "defclass": return this.evalDefclass(args, env);
      case "defgeneric": return this.evalDefgeneric(args, env);
      case "defmethod": return this.evalDefmethod(args, env);
      case "setf": return this.evalSetf(args, env);
      case "incf":
      case "decf": {
        const place = args[0];
        const delta = args.length > 1 ? this.primary(this.eval(args[1], env)) : 1;
        const current = this.readPlace(place, env);
        const next = name === "incf" ? numericAddValue(current, delta) : numericSubValue(current, delta);
        this.writePlace(place, next, env);
        return next;
      }
      case "push": {
        const value = this.primary(this.eval(args[0], env));
        const place = args[1];
        const current = this.readPlace(place, env);
        const next = new Pair(value, current === false ? NIL : current);
        this.writePlace(place, next, env);
        return next;
      }
      case "pop": {
        const place = args[0];
        const current = this.readPlace(place, env);
        if (!(current instanceof Pair)) throw new PawLispError("pop: not a pair", { type: "type-error", value: current });
        this.writePlace(place, current.cdr, env);
        return current.car;
      }
      case "rotatef": {
        const values = args.map((place) => this.readPlace(place, env));
        for (let i = 0; i < args.length; i++) {
          this.writePlace(args[i], values[(i + 1) % values.length], env);
        }
        return NIL;
      }
      case "destructuring-bind": {
        const pattern = args[0];
        const value = this.primary(this.eval(args[1], env));
        const local = new Env(env);
        bindDestructuring(local, pattern, value, "destructuring-bind");
        return this.evalBody(args.slice(2), local, tail);
      }
      case "multiple-value-bind": {
        const vars = listToArray(args[0], "multiple-value-bind");
        const value = this.eval(args[1], env);
        const items = value instanceof Values ? value.items : [value];
        const local = new Env(env);
        vars.forEach((v, i) => local.define(v, items[i] ?? NIL));
        return this.evalBody(args.slice(2), local, tail);
      }
      case "multiple-value-call": {
        const fn = this.primary(this.eval(args[0], env));
        const all = [];
        for (const form of args.slice(1)) {
          const value = this.eval(form, env);
          if (value instanceof Values) all.push(...value.items);
          else all.push(value);
        }
        return tail ? this.applyTail(fn, all, env) : this.applyValue(fn, all);
      }
      case "values": {
        return new Values(this.evalArgs(args, env));
      }
      case "nth-value": {
        const index = Math.trunc(Number(this.primary(this.eval(args[0], env))));
        const value = this.eval(args[1], env);
        if (value instanceof Values) return value.items[index] ?? NIL;
        return index === 0 ? value : NIL;
      }
      case "flet":
      case "labels": return this.evalFlet(args, env, tail, name === "labels");
      case "macrolet": return this.evalMacrolet(args, env, tail);
      case "symbol-macrolet": {
        const bindings = listToArray(args[0], "symbol-macrolet");
        const local = new Env(env);
        for (const binding of bindings) {
          const parts = listToArray(binding, "symbol-macrolet");
          local.define(parts[0], new SymbolMacro(parts[1]));
        }
        return this.evalBody(args.slice(1), local, tail);
      }
      case "declare": return NIL;
      case "the": return tail ? new Bounce(args[1] ?? NIL, env) : this.eval(args[1] ?? NIL, env);
      case "with-output-to-string": {
        const saved = this.outputChunks;
        const savedCallback = this.onOutput;
        this.outputChunks = [];
        this.onOutput = null;
        try {
          const body = args.length && args[0] instanceof Pair && !(args[0].car instanceof Sym) ? args.slice(1) : args;
          this.evalBody(body, env, false);
          return this.outputChunks.join("");
        } finally {
          this.outputChunks = saved;
          this.onOutput = savedCallback;
        }
      }
      case "with-slots": return this.evalWithSlots(args, env, tail, false);
      case "with-accessors": return this.evalWithSlots(args, env, tail, true);
      case "time": {
        const start = performance.now();
        const result = this.eval(args[0], env);
        this.lastTimingMs = performance.now() - start;
        this.writeString(`; time: ${this.lastTimingMs.toFixed(3)} ms\n`);
        return result;
      }
      case "assert": {
        const test = this.primary(this.eval(args[0], env));
        if (!isTruthy(test)) {
          const message = args.length > 1 ? displayValue(this.primary(this.eval(args[args.length - 1], env))) : "assertion failed";
          throw new PawLispError(message, { type: "assertion-error" });
        }
        return true;
      }
      case "check-type": {
        const place = args[0];
        const typeForm = args[1];
        const value = this.readPlace(place, env);
        const typeName = typeForm instanceof Sym ? typeForm.name : printValue(typeForm);
        if (!typeMatches(typeName, value) && !(value && value.kind === "instance" && this.findClass(typeName) && value.cls.isSubclassOf(this.findClass(typeName)))) {
          throw new PawLispError(`check-type: ${printValue(value)} is not ${typeName}`, { type: "type-error", value });
        }
        return NIL;
      }
      case "in-package": {
        this.currentPackage = args[0] instanceof Sym ? args[0].name : String(args[0] ?? "pawlisp-user");
        return sym(this.currentPackage);
      }
      case "export":
      case "require":
      case "provide":
      case "compiler-let": {
        if (name === "compiler-let") return this.evalBody(args.slice(1), env, tail);
        return true;
      }
      default:
        throw new PawLispError(`unknown special form ${name}`, { type: "syntax-error" });
    }
  }
  conditionFromError(err) {
    if (err && err.condition) return err.condition;
    if (err instanceof PawLispError) {
      if (err.value && err.value.kind === "condition") return err.value;
      return new Condition(err.type ?? "error", err.message, { value: err.value ?? NIL });
    }
    return new Condition("error", String(err && err.message ? err.message : err), {});
  }
  evalCond(clauses, env, tail) {
    for (const clause of clauses) {
      if (!(clause instanceof Pair)) throw new PawLispError("cond: clause must be list", { type: "syntax-error" });
      const parts = dottedArgForms(clause);
      const testForm = parts[0];
      const isElse = testForm instanceof Sym && (testForm.name === "else" || testForm.name === "t");
      const test = isElse ? true : this.primary(this.eval(testForm, env));
      if (isTruthy(test)) {
        if (parts.length === 1) return test;
        if (parts[1] instanceof Sym && parts[1].name === "=>") {
          const fn = this.primary(this.eval(parts[2], env));
          return tail ? this.applyTail(fn, [test], env) : this.applyValue(fn, [test]);
        }
        return this.evalBody(parts.slice(1), env, tail);
      }
    }
    return false;
  }
  evalCase(args, env, tail, exhaustive) {
    const key = this.primary(this.eval(args[0], env));
    for (const clause of args.slice(1)) {
      const parts = dottedArgForms(clause);
      const keysForm = parts[0];
      const isElse = keysForm instanceof Sym && (keysForm.name === "else" || keysForm.name === "t" || keysForm.name === "otherwise");
      if (isElse) return this.evalBody(parts.slice(1), env, tail);
      const keys = keysForm instanceof Pair || keysForm === NIL ? listToArray(keysForm, "case") : [keysForm];
      const matched = keys.some((candidate) => candidate === key || (candidate instanceof Sym && key instanceof Sym && candidate.name === key.name) || (candidate instanceof Keyword && key instanceof Keyword && candidate.name === key.name) || String(candidate) === String(key) && typeof candidate === typeof key);
      if (matched) return this.evalBody(parts.slice(1), env, tail);
    }
    if (exhaustive) throw new PawLispError(`ecase: no clause for ${printValue(key)}`, { type: "case-error", value: key });
    return false;
  }
  evalTypecase(args, env, tail) {
    const value = this.primary(this.eval(args[0], env));
    for (const clause of args.slice(1)) {
      const parts = dottedArgForms(clause);
      const typeForm = parts[0];
      if (typeForm instanceof Sym && (typeForm.name === "t" || typeForm.name === "otherwise" || typeForm.name === "else")) {
        return this.evalBody(parts.slice(1), env, tail);
      }
      const typeName = typeForm instanceof Sym ? typeForm.name : null;
      if (!typeName) continue;
      const cls = this.findClass(typeName);
      const matched = cls && value && value.kind === "instance" ? value.cls.isSubclassOf(cls) : typeMatches(typeName, value);
      if (matched) return this.evalBody(parts.slice(1), env, tail);
    }
    return false;
  }
  evalLet(args, env, tail, mode) {
    if (mode === "let" && args[0] instanceof Sym) {
      const name = args[0];
      const bindings = parseBindings(args[1]);
      const body = args.slice(2);
      const local = new Env(env);
      const params = listFromArray(bindings.map((b) => b.name));
      const proc = new Procedure(params, null, body, local, name.name);
      local.define(name, proc);
      const values = bindings.map((b) => this.primary(this.eval(b.init, env)));
      return tail ? this.applyTail(proc, values, env) : this.applyValue(proc, values);
    }
    const bindings = parseBindings(args[0]);
    const body = stripDeclarations(args.slice(1));
    if (mode === "let") {
      const values = bindings.map((b) => this.primary(this.eval(b.init, env)));
      const local = new Env(env);
      bindings.forEach((b, i) => {
        if (b.name instanceof Sym) local.define(b.name, values[i]);
        else bindDestructuring(local, b.name, values[i], "let");
      });
      return this.evalBody(body, local, tail);
    }
    if (mode === "let*") {
      const local = new Env(env);
      for (const binding of bindings) {
        const value = this.primary(this.eval(binding.init, local));
        if (binding.name instanceof Sym) local.define(binding.name, value);
        else bindDestructuring(local, binding.name, value, "let*");
      }
      return this.evalBody(body, local, tail);
    }
    const local = new Env(env);
    for (const binding of bindings) {
      if (binding.name instanceof Sym) local.define(binding.name, NIL);
    }
    for (const binding of bindings) {
      const value = this.primary(this.eval(binding.init, local));
      if (binding.name instanceof Sym) local.define(binding.name, value);
      else bindDestructuring(local, binding.name, value, "letrec");
    }
    return this.evalBody(body, local, tail);
  }
  evalDefine(args, env) {
    const target = args[0];
    if (target instanceof Pair) {
      const name = target.car;
      const params = target.cdr;
      const body = stripDeclarations(args.slice(1));
      const proc = new Procedure(params, null, body, env, name.name);
      env.define(name, proc);
      return name;
    }
    if (target instanceof Sym) {
      const value = args.length > 1 ? this.primary(this.eval(args[1], env)) : NIL;
      if (value instanceof Procedure && !value.name) value.name = target.name;
      env.define(target, value);
      return target;
    }
    throw new PawLispError("define: bad target", { type: "syntax-error" });
  }
  evalDefun(args, env, isMacro) {
    const name = args[0];
    if (!(name instanceof Sym)) throw new PawLispError("defun: name must be symbol", { type: "syntax-error" });
    let params = args[1] ?? NIL;
    let body = args.slice(2);
    if (body.length && typeof body[0] === "string" && body.length > 1) body = body.slice(1);
    body = stripDeclarations(body);
    const proc = isMacro ? new Macro(params, null, body, env, name.name) : new Procedure(params, null, body, env, name.name);
    env.define(name, proc);
    return name;
  }
  evalDo(args, env) {
    const varSpecs = args[0] === NIL ? [] : listToArray(args[0], "do");
    const endSpec = listToArray(args[1], "do end");
    const local = new Env(env);
    const steps = [];
    for (const spec of varSpecs) {
      if (spec instanceof Sym) {
        local.define(spec, NIL);
      } else {
        const parts = listToArray(spec, "do var");
        local.define(parts[0], parts.length > 1 ? this.primary(this.eval(parts[1], env)) : NIL);
        if (parts.length > 2) steps.push({ name: parts[0], form: parts[2] });
      }
    }
    for (;;) {
      const done = this.primary(this.eval(endSpec[0], local));
      if (isTruthy(done)) {
        if (endSpec.length > 1) return this.evalBody(endSpec.slice(1), local, false);
        return NIL;
      }
      for (const bodyForm of args.slice(2)) this.eval(bodyForm, local);
      const newValues = steps.map((s) => this.primary(this.eval(s.form, local)));
      steps.forEach((s, i) => local.define(s.name, newValues[i]));
      this.tick();
    }
  }
  evalLoop(args, env) {
    if (args.length && args[0] instanceof Sym && ["for", "repeat", "while", "until", "collect", "sum", "do"].includes(args[0].name)) {
      return this.evalSimpleLoop(args, env);
    }
    try {
      for (;;) {
        for (const form of args) this.eval(form, env);
        this.tick();
      }
    } catch (err) {
      if (err instanceof ReturnSignal && err.tag === null) return err.value;
      throw err;
    }
  }
  evalSimpleLoop(args, env) {
    const local = new Env(env);
    let index = 0;
    let varName = null;
    let from = 0;
    let to = null;
    let below = null;
    let repeat = null;
    let collectForm = null;
    let sumForm = null;
    let doForms = [];
    let inForm = null;
    while (index < args.length) {
      const token = args[index];
      const word = token instanceof Sym ? token.name : null;
      if (word === "for") {
        varName = args[index + 1];
        index += 2;
        while (index < args.length && args[index] instanceof Sym && ["from", "to", "below", "above", "in", "on", "by"].includes(args[index].name)) {
          const key = args[index].name;
          const valueForm = args[index + 1];
          if (key === "from") from = Number(this.primary(this.eval(valueForm, env)));
          else if (key === "to") to = Number(this.primary(this.eval(valueForm, env)));
          else if (key === "below") below = Number(this.primary(this.eval(valueForm, env)));
          else if (key === "in" || key === "on") inForm = valueForm;
          index += 2;
        }
      } else if (word === "repeat") {
        repeat = Number(this.primary(this.eval(args[index + 1], env)));
        index += 2;
      } else if (word === "collect") {
        collectForm = args[index + 1];
        index += 2;
      } else if (word === "sum") {
        sumForm = args[index + 1];
        index += 2;
      } else if (word === "do") {
        doForms.push(args[index + 1]);
        index += 2;
      } else if (word === "while" || word === "until") {
        index += 2;
      } else {
        doForms.push(token);
        index++;
      }
    }
    const collected = [];
    let sum = 0;
    const runIteration = () => {
      for (const form of doForms) this.eval(form, local);
      if (collectForm) collected.push(this.primary(this.eval(collectForm, local)));
      if (sumForm) sum += Number(this.primary(this.eval(sumForm, local)));
    };
    if (inForm) {
      const collection = this.primary(this.eval(inForm, env));
      const items = collection === NIL ? [] : listToArray(collection, "loop in");
      for (const item of items) {
        if (varName) local.define(varName, item);
        runIteration();
      }
    } else if (repeat !== null) {
      for (let i = 0; i < repeat; i++) {
        if (varName) local.define(varName, i);
        runIteration();
      }
    } else {
      const end = below !== null ? below - 1 : to !== null ? to : from;
      for (let i = from; i <= end; i++) {
        if (varName) local.define(varName, i);
        runIteration();
      }
    }
    if (collectForm) return listFromArray(collected);
    if (sumForm) return sum;
    return NIL;
  }
  evalFor(args, env) {
    const spec = listToArray(args[0], "for");
    const varName = spec[0];
    const local = new Env(env);
    if (spec.length >= 3 && spec[1] instanceof Sym && spec[1].name === "in") {
      const collection = this.primary(this.eval(spec[2], env));
      const items = collection === NIL ? [] : collection instanceof Pair ? listToArray(collection, "for") : collection instanceof LispVector ? collection.items : [];
      let result = NIL;
      for (const item of items) {
        local.define(varName, item);
        for (const form of args.slice(1)) result = this.eval(form, local);
      }
      return result;
    }
    const start = Number(this.primary(this.eval(spec[1], env)));
    const end = Number(this.primary(this.eval(spec[2], env)));
    const step = spec.length > 3 ? Number(this.primary(this.eval(spec[3], env))) : 1;
    let result = NIL;
    if (step > 0) {
      for (let i = start; i < end; i += step) {
        local.define(varName, i);
        for (const form of args.slice(1)) result = this.eval(form, local);
      }
    } else if (step < 0) {
      for (let i = start; i > end; i += step) {
        local.define(varName, i);
        for (const form of args.slice(1)) result = this.eval(form, local);
      }
    }
    return result;
  }
  evalHandlerCase(args, env, tail) {
    const protectedForm = args[0];
    const clauses = args.slice(1);
    try {
      return this.eval(protectedForm, env);
    } catch (err) {
      if (err instanceof ThrowSignal || err instanceof ReturnSignal) throw err;
      const condition = this.conditionFromError(err);
      for (const clause of clauses) {
        const parts = dottedArgForms(clause);
        let typeName = null;
        let varName = null;
        let body = [];
        if (parts[0] instanceof Sym && (parts[0].name === "catch" || parts[0].name === "error" || parts[0].name === "t")) {
          if (parts[0].name === "catch") {
            varName = parts[1] instanceof Sym ? parts[1] : null;
            body = parts.slice(varName ? 2 : 1);
            typeName = "error";
          } else {
            typeName = parts[0].name;
            const binding = parts[1];
            if (binding instanceof Pair || binding === NIL) {
              const vars = binding === NIL ? [] : listToArray(binding, "handler-case");
              varName = vars[0] ?? null;
              body = parts.slice(2);
            } else if (binding instanceof Sym) {
              varName = binding;
              body = parts.slice(2);
            } else body = parts.slice(1);
          }
        } else if (parts[0] instanceof Sym) {
          typeName = parts[0].name;
          const binding = parts[1];
          if (binding instanceof Pair || binding === NIL) {
            const vars = binding === NIL ? [] : listToArray(binding, "handler-case");
            varName = vars[0] ?? null;
            body = parts.slice(2);
          } else body = parts.slice(1);
        } else continue;
        const matches = typeName === "error" || typeName === "t" || condition.type === typeName || condition.type.endsWith(typeName);
        if (matches) {
          const local = new Env(env);
          if (varName) local.define(varName, condition);
          return this.evalBody(body, local, tail);
        }
      }
      throw err;
    }
  }
  evalDefclass(args, env) {
    const name = args[0];
    if (!(name instanceof Sym)) throw new PawLispError("defclass: name must be symbol", { type: "syntax-error" });
    const supersForm = args[1] ?? NIL;
    const superNames = supersForm === NIL ? [] : listToArray(supersForm, "defclass supers");
    const supers = superNames.map((superName) => {
      const cls = this.findClass(superName);
      if (!cls) throw new PawLispError(`defclass: unknown superclass ${superName.name ?? superName}`, { type: "class-error" });
      return cls;
    });
    const slotsForm = args[2] ?? NIL;
    const slotForms = slotsForm === NIL ? [] : listToArray(slotsForm, "defclass slots");
    const slotDefs = slotForms.map((form) => parseSlotDef(form));
    const cls = new LispClass(name.name, supers, slotDefs);
    this.registerClass(cls);
    for (const slot of slotDefs) {
      if (slot.accessor) this.installAccessor(slot.accessor, cls, slot.name, true);
      if (slot.reader) this.installAccessor(slot.reader, cls, slot.name, false);
      if (slot.writer) this.installWriter(slot.writer, cls, slot.name);
    }
    void env;
    return cls;
  }
  installAccessor(accessorName, cls, slotName, writable) {
    const generic = this.ensureGeneric(accessorName);
    const param = sym("obj");
    const body = [list(sym("slot-value"), param, list(sym("quote"), sym(slotName)))];
    const method = new Method(accessorName, null, [{ name: param, specializer: cls }], [cls], body, this.global);
    generic.addMethod(method);
    if (writable) {
      const setterName = `set-${accessorName}!`;
      const setter = this.ensureGeneric(setterName);
      const valueParam = sym("value");
      const setterBody = [list(sym("set-slot-value!"), param, list(sym("quote"), sym(slotName)), valueParam)];
      setter.addMethod(new Method(setterName, null, [{ name: param, specializer: cls }, { name: valueParam, specializer: null }], [cls, null], setterBody, this.global));
    }
  }
  installWriter(writerName, cls, slotName) {
    const generic = this.ensureGeneric(writerName);
    const valueParam = sym("value");
    const objParam = sym("obj");
    const body = [list(sym("set-slot-value!"), objParam, list(sym("quote"), sym(slotName)), valueParam)];
    generic.addMethod(new Method(writerName, null, [{ name: valueParam, specializer: null }, { name: objParam, specializer: cls }], [null, cls], body, this.global));
  }
  evalDefgeneric(args, env) {
    const name = args[0];
    if (!(name instanceof Sym)) throw new PawLispError("defgeneric: name must be symbol", { type: "syntax-error" });
    const generic = this.ensureGeneric(name.name);
    generic.lambdaList = args[1] ?? NIL;
    for (const option of args.slice(2)) {
      if (option instanceof Pair && option.car instanceof Keyword && option.car.name === "documentation") {
        generic.documentation = option.cdr instanceof Pair ? option.cdr.car : null;
      }
      if (option instanceof Pair && option.car instanceof Keyword && option.car.name === "method") {
        const methodParts = dottedArgForms(option.cdr);
        this.addMethodFromParts(name.name, methodParts, env);
      }
    }
    return generic;
  }
  evalDefmethod(args, env) {
    const name = args[0];
    if (!(name instanceof Sym)) throw new PawLispError("defmethod: name must be symbol", { type: "syntax-error" });
    return this.addMethodFromParts(name.name, args.slice(1), env);
  }
  addMethodFromParts(genericName, parts, env) {
    let qualifier = null;
    let index = 0;
    if (parts[0] instanceof Keyword) {
      qualifier = parts[0].name;
      index = 1;
    } else if (parts[0] instanceof Sym && ["before", "after", "around"].includes(parts[0].name)) {
      qualifier = parts[0].name;
      index = 1;
    }
    const paramsForm = parts[index];
    let body = parts.slice(index + 1);
    if (body.length && typeof body[0] === "string" && body.length > 1) body = body.slice(1);
    body = stripDeclarations(body);
    const parsed = parseMethodParams(paramsForm, env, (className) => this.findClass(className));
    const generic = this.ensureGeneric(genericName);
    const method = new Method(genericName, qualifier, parsed.params, parsed.params.map((p) => p.specializer), body, env);
    method.rest = parsed.rest;
    generic.addMethod(method);
    return method;
  }
  readPlace(place, env) {
    if (place instanceof Sym) return env.lookup(place);
    if (place instanceof Pair) {
      const head = place.car instanceof Sym ? place.car.name : null;
      const args = dottedArgForms(place.cdr);
      if (head === "car" || head === "first") {
        const pair = this.primary(this.eval(args[0], env));
        return pair instanceof Pair ? pair.car : NIL;
      }
      if (head === "cdr" || head === "rest") {
        const pair = this.primary(this.eval(args[0], env));
        return pair instanceof Pair ? pair.cdr : NIL;
      }
      if (head && /^c[ad]+r$/.test(head)) return this.eval(place, env);
      if (head === "slot-value") {
        const obj = this.primary(this.eval(args[0], env));
        const slot = this.primary(this.eval(args[1], env));
        return obj.getSlot(slot instanceof Sym ? slot.name : String(slot));
      }
      if (head === "gethash" || head === "hash-ref") {
        const key = this.primary(this.eval(args[0], env));
        const table = this.primary(this.eval(args[1], env));
        return table.get(key, args.length > 2 ? this.primary(this.eval(args[2], env)) : false);
      }
      if (head === "nth" || head === "elt" || head === "aref" || head === "vector-ref" || head === "list-ref") {
        return this.eval(place, env);
      }
      return this.eval(place, env);
    }
    return this.eval(place, env);
  }
  writePlace(place, value, env) {
    if (place instanceof Sym) {
      env.setOrDefine(place, value);
      return value;
    }
    if (place instanceof Pair) {
      const head = place.car instanceof Sym ? place.car.name : null;
      const args = dottedArgForms(place.cdr);
      if (head === "car" || head === "first") {
        const pair = this.primary(this.eval(args[0], env));
        if (!(pair instanceof Pair)) throw new PawLispError("setf car: not a pair", { type: "type-error" });
        pair.car = value;
        return value;
      }
      if (head === "cdr" || head === "rest") {
        const pair = this.primary(this.eval(args[0], env));
        if (!(pair instanceof Pair)) throw new PawLispError("setf cdr: not a pair", { type: "type-error" });
        pair.cdr = value;
        return value;
      }
      if (head === "slot-value") {
        const obj = this.primary(this.eval(args[0], env));
        const slot = this.primary(this.eval(args[1], env));
        obj.setSlot(slot instanceof Sym ? slot.name : String(slot), value);
        return value;
      }
      if (head === "gethash" || head === "hash-ref") {
        const key = this.primary(this.eval(args[0], env));
        const table = this.primary(this.eval(args[1], env));
        table.set(key, value);
        return value;
      }
      if (head === "nth") {
        const index = Math.trunc(Number(this.primary(this.eval(args[0], env))));
        let pair = this.primary(this.eval(args[1], env));
        for (let i = 0; i < index; i++) pair = pair.cdr;
        if (!(pair instanceof Pair)) throw new PawLispError("setf nth: out of range", { type: "type-error" });
        pair.car = value;
        return value;
      }
      if (head === "aref" || head === "vector-ref" || head === "elt") {
        const seq = this.primary(this.eval(args[0], env));
        const index = Math.trunc(Number(this.primary(this.eval(args[1], env))));
        if (seq instanceof LispVector) seq.items[index] = value;
        else throw new PawLispError("setf aref: not a vector", { type: "type-error" });
        return value;
      }
      if (head && head.startsWith("c") && head.endsWith("r")) {
        throw new PawLispError(`setf ${head}: unsupported place`, { type: "syntax-error" });
      }
      const accessor = env.lookupOr(sym(`set-${head}!`), null);
      if (accessor) {
        const obj = this.primary(this.eval(args[0], env));
        this.applyValue(accessor, [obj, value]);
        return value;
      }
      throw new PawLispError(`setf: unsupported place ${printValue(place)}`, { type: "syntax-error" });
    }
    throw new PawLispError("setf: bad place", { type: "syntax-error" });
  }
  evalSetf(args, env) {
    let result = NIL;
    for (let i = 0; i < args.length; i += 2) {
      result = this.primary(this.eval(args[i + 1] ?? NIL, env));
      this.writePlace(args[i], result, env);
    }
    return result;
  }
  evalFlet(args, env, tail, recursive) {
    const definitions = args[0] === NIL ? [] : listToArray(args[0], recursive ? "labels" : "flet");
    const local = new Env(env);
    for (const definition of definitions) {
      const parts = dottedArgForms(definition);
      const name = parts[0];
      const params = parts[1];
      const body = stripDeclarations(parts.slice(2));
      const proc = new Procedure(params, null, body, recursive ? local : env, name.name);
      local.define(name, proc);
    }
    return this.evalBody(args.slice(1), local, tail);
  }
  evalMacrolet(args, env, tail) {
    const definitions = args[0] === NIL ? [] : listToArray(args[0], "macrolet");
    const local = new Env(env);
    for (const definition of definitions) {
      const parts = dottedArgForms(definition);
      const name = parts[0];
      const params = parts[1];
      const body = stripDeclarations(parts.slice(2));
      local.define(name, new Macro(params, null, body, local, name.name));
    }
    return this.evalBody(args.slice(1), local, tail);
  }
  evalWithSlots(args, env, tail, accessors) {
    const slotSpecs = args[0] === NIL ? [] : listToArray(args[0], "with-slots");
    const instance = this.primary(this.eval(args[1], env));
    const local = new Env(env);
    for (const spec of slotSpecs) {
      if (spec instanceof Sym) {
        if (accessors) {
          const accessor = env.lookup(spec);
          local.define(spec, this.applyValue(accessor, [instance]));
        } else local.define(spec, instance.getSlot(spec.name));
      } else if (spec instanceof Pair) {
        const parts = listToArray(spec, "with-slots");
        const varName = parts[0];
        const slotName = parts[1] instanceof Sym ? parts[1].name : String(parts[1]);
        if (accessors) {
          const accessor = env.lookup(parts[1]);
          local.define(varName, this.applyValue(accessor, [instance]));
        } else local.define(varName, instance.getSlot(slotName));
      }
    }
    const result = this.evalBody(args.slice(2), local, false);
    if (!accessors && instance && instance.kind === "instance") {
      for (const spec of slotSpecs) {
        const varName = spec instanceof Sym ? spec : listToArray(spec, "with-slots")[0];
        const slotName = spec instanceof Sym ? spec.name : listToArray(spec, "with-slots")[1].name;
        if (instance.cls.findSlot(slotName)) instance.setSlot(slotName, local.lookup(varName));
      }
    }
    void tail;
    return result;
  }
  describe() {
    return {
      classes: [...this.classes.keys()].sort(),
      globals: this.global.ownNames().length,
      evalCount: this.evalCount,
      macroExpandCount: this.macroExpandCount,
      callCount: this.callCount,
      package: this.currentPackage,
    };
  }
}
export function dottedArgForms(form) {
  const out = [];
  let cur = form;
  while (cur instanceof Pair) {
    out.push(cur.car);
    cur = cur.cdr;
  }
  if (cur !== NIL) out.push(cur);
  return out;
}
export function parseBindings(form) {
  if (form === NIL) return [];
  const items = listToArray(form, "bindings");
  return items.map((item) => {
    if (item instanceof Sym) return { name: item, init: false };
    if (item instanceof Pair) {
      const parts = dottedArgForms(item);
      return { name: parts[0], init: parts.length > 1 ? parts[1] : false };
    }
    throw new PawLispError("bindings: bad binding", { type: "syntax-error", value: item });
  });
}
export function stripDeclarations(forms) {
  return forms.filter((form) => !(form instanceof Pair && form.car instanceof Sym && form.car.name === "declare"));
}
function numericAddValue(a, b) {
  if (a instanceof Rational || b instanceof Rational) {
    const { numericAdd } = numericHelpers();
    return numericAdd(a, b);
  }
  return Number(a) + Number(b);
}
function numericSubValue(a, b) {
  if (a instanceof Rational || b instanceof Rational) {
    const { numericSub } = numericHelpers();
    return numericSub(a, b);
  }
  return Number(a) - Number(b);
}
let cachedNumeric = null;
function numericHelpers() {
  if (!cachedNumeric) {
    cachedNumeric = {
      numericAdd: (a, b) => {
        const ra = a instanceof Rational ? a : { num: a, den: 1 };
        const rb = b instanceof Rational ? b : { num: b, den: 1 };
        const num = ra.num * rb.den + rb.num * ra.den;
        const den = ra.den * rb.den;
        const r = new Rational(num, den);
        return r.den === 1 ? r.num : r;
      },
      numericSub: (a, b) => {
        const ra = a instanceof Rational ? a : { num: a, den: 1 };
        const rb = b instanceof Rational ? b : { num: b, den: 1 };
        const num = ra.num * rb.den - rb.num * ra.den;
        const den = ra.den * rb.den;
        const r = new Rational(num, den);
        return r.den === 1 ? r.num : r;
      },
    };
  }
  return cachedNumeric;
}
export function createInterpreter(options) {
  return new Interpreter(options);
}
export { read, readAll, printValue, displayValue, prettyPrint, formatLisp, describeClass, describeGeneric, gensym, typeNameOf };
