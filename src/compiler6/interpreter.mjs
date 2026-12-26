import {
  CancellationException, KRuntimeError, isCancellation, kotlinException,
} from "./errors.mjs";
import { parse } from "./parser.mjs";
import { checkProgram } from "./checker.mjs";
import {
  Channel, CoroutineScope, Deferred, Flow, Job, Scheduler, runBlocking,
} from "./runtime.mjs";
import {
  NOT_FOUND, callMember, createGlobalBuiltins, exceptionToError,
  exceptionValueOf, getMemberProperty, setMemberProperty, LazyValue,
} from "./stdlib.mjs";
import {
  KBuiltin, KChar, KClassRef, KDouble, KExceptionValue, KInstance,
  KLambda, KList, KLong, KMap, KObject, KPair, KRange, KSet, KTriple,
  UNIT, compareValues, formatValue, isNumericValue, iterableItems,
  kotlinEquals, kotlinHash, truthy, typeNameOf, unwrapNumber,
} from "./values.mjs";

export class ReturnSignal extends Error {
  constructor(value, label = null) {
    super("return");
    this.value = value;
    this.label = label;
    this.isReturn = true;
  }
}
export class BreakSignal extends Error {
  constructor(label = null) {
    super("break");
    this.label = label;
    this.isBreak = true;
  }
}
export class ContinueSignal extends Error {
  constructor(label = null) {
    super("continue");
    this.label = label;
    this.isContinue = true;
  }
}

export class Env {
  constructor(parent = null) {
    this.parent = parent;
    this.vars = new Map();
  }
  define(name, value, mutable = false) {
    this.vars.set(name, { value, mutable });
    return value;
  }
  lookupEntry(name) {
    let env = this;
    while (env) {
      if (env.vars.has(name)) return env.vars.get(name);
      env = env.parent;
    }
    return null;
  }
  has(name) { return this.lookupEntry(name) !== null; }
  get(name) {
    const entry = this.lookupEntry(name);
    return entry ? entry.value : undefined;
  }
  set(name, value, pos = null) {
    const entry = this.lookupEntry(name);
    if (!entry) throw kotlinException("IllegalStateException", `Unresolved reference: ${name}`, pos);
    if (!entry.mutable) throw kotlinException("IllegalStateException", `Val cannot be reassigned: ${name}`, pos);
    entry.value = value;
    return value;
  }
  child() { return new Env(this); }
}

export class ClassDef {
  constructor(decl, interp) {
    this.name = decl.name;
    this.decl = decl;
    this.data = Boolean(decl.data);
    this.isInterface = decl.kind === "InterfaceDecl";
    this.isObject = decl.kind === "ObjectDecl";
    this.primaryParams = decl.primaryParams ?? [];
    this.supertypeRefs = decl.supertypes ?? [];
    this.methods = new Map();
    this.properties = new Map();
    this.constructors = [];
    this.initBlocks = [];
    this.companion = null;
    this.nested = new Map();
    this.interp = interp;
    for (const member of decl.members ?? []) {
      if (member.kind === "FunDecl") {
        if (!this.methods.has(member.name)) this.methods.set(member.name, []);
        this.methods.get(member.name).push(member);
      } else if (member.kind === "PropertyDecl") {
        this.properties.set(member.name, member);
      } else if (member.kind === "ConstructorDecl") {
        this.constructors.push(member);
      } else if (member.kind === "InitBlock") {
        this.initBlocks.push(member);
      } else if (member.kind === "ObjectDecl" && member.companion) {
        this.companionDecl = member;
      } else if (["ClassDecl", "ObjectDecl", "InterfaceDecl"].includes(member.kind)) {
        this.nested.set(member.name, new ClassDef(member, interp));
      }
    }
    this.companionDecl = this.companionDecl ?? null;
  }
  supertypeNames() {
    return this.supertypeRefs.map((ref) => ref.name);
  }
  hierarchy() {
    const out = [];
    const seen = new Set();
    const visit = (def) => {
      if (!def || seen.has(def.name)) return;
      seen.add(def.name);
      out.push(def);
      for (const name of def.supertypeNames()) visit(this.interp.classes.get(name));
    };
    visit(this);
    return out;
  }
  findMethods(name) {
    for (const def of this.hierarchy()) {
      if (def.methods.has(name)) return { def, decls: def.methods.get(name) };
    }
    return null;
  }
  findProperty(name) {
    for (const def of this.hierarchy()) {
      if (def.properties.has(name)) return { def, decl: def.properties.get(name) };
      const param = def.primaryParams.find((p) => p.name === name && p.property);
      if (param) return { def, decl: null, param };
    }
    return null;
  }
  isSubclassOf(name) {
    return this.hierarchy().some((def) => def.name === name);
  }
}

export class Interpreter {
  constructor(options = {}) {
    this.options = options;
    this.scheduler = new Scheduler();
    this.output = { lines: [], partial: "", onLine: options.onLine ?? null };
    this.classes = new Map();
    this.functions = new Map();
    this.extensions = new Map();
    this.extensionProperties = new Map();
    this.objects = new Map();
    this.topProperties = new Map();
    this.globalEnv = new Env(null);
    for (const [name, value] of createGlobalBuiltins()) {
      this.globalEnv.define(name, value, false);
    }
    this.program = null;
  }

  registerProgram(program) {
    this.program = program;
    for (const item of program.items) {
      if (item.kind === "ClassDecl" || item.kind === "InterfaceDecl") {
        this.classes.set(item.name, new ClassDef(item, this));
      } else if (item.kind === "ObjectDecl") {
        this.classes.set(item.name, new ClassDef(item, this));
      } else if (item.kind === "FunDecl") {
        if (item.receiverType) {
          const receiverName = item.receiverType.name;
          if (!this.extensions.has(receiverName)) this.extensions.set(receiverName, new Map());
          const byName = this.extensions.get(receiverName);
          if (!byName.has(item.name)) byName.set(item.name, []);
          byName.get(item.name).push(item);
        } else {
          if (!this.functions.has(item.name)) this.functions.set(item.name, []);
          this.functions.get(item.name).push(item);
        }
      } else if (item.kind === "PropertyDecl") {
        this.topProperties.set(item.name, item);
        if (item.receiverType) {
          const receiverName = item.receiverType.name;
          if (!this.extensionProperties.has(receiverName)) this.extensionProperties.set(receiverName, new Map());
          this.extensionProperties.get(receiverName).set(item.name, item);
        }
      }
    }
  }

  async execute(program) {
    this.registerProgram(program);
    const rootScopeHolder = {};
    const result = await runBlocking(this.scheduler, async (scope, job) => {
      rootScopeHolder.scope = scope;
      const ctx = {
        scheduler: this.scheduler,
        job,
        scope,
        output: this.output,
        interp: this,
        thisValue: scope,
      };
      let lastValue = UNIT;
      for (const item of program.items) {
        if (item.kind === "PropertyDecl" && !item.receiverType) {
          await this.initTopProperty(item, ctx);
        } else if (!item.isDeclaration) {
          lastValue = await this.execStatement(item, this.globalEnv, ctx);
        }
      }
      if (this.functions.has("main")) {
        const mainDecls = this.functions.get("main");
        const main = mainDecls.find((d) => d.params.length === 0) ?? mainDecls[0];
        const args = main.params.length === 1 ? [new KList([], false)] : [];
        lastValue = await this.callFunctionDecl(main, args, new Map(), ctx, scope);
      }
      return lastValue;
    });
    if (this.output.partial.length > 0) {
      this.output.lines.push(this.output.partial);
      this.output.partial = "";
    }
    return {
      value: result,
      output: [...this.output.lines],
      virtualTime: this.scheduler.now,
      uncaught: [...this.scheduler.uncaught],
      scheduler: this.scheduler,
    };
  }

  async initTopProperty(decl, ctx) {
    let value = null;
    if (decl.delegate) {
      value = await this.evalExpr(decl.delegate, this.globalEnv, ctx);
    } else if (decl.initializer) {
      value = await this.evalExpr(decl.initializer, this.globalEnv, ctx);
    }
    this.globalEnv.define(decl.name, value, decl.mutable);
    return value;
  }

  async getObject(name, ctx) {
    if (this.objects.has(name)) return this.objects.get(name);
    const def = this.classes.get(name);
    if (!def || !def.isObject) return null;
    const instance = await this.instantiate(def, [], new Map(), ctx, def.decl.pos);
    this.objects.set(name, instance);
    return instance;
  }

  async getCompanion(def, ctx) {
    if (!def.companionDecl) return null;
    if (def.companion) return def.companion;
    const companionDef = new ClassDef(def.companionDecl, this);
    companionDef.isObject = true;
    const instance = await this.instantiate(companionDef, [], new Map(), ctx, def.decl.pos);
    def.companion = instance;
    return instance;
  }

  pickOverload(decls, args, named) {
    let best = null;
    let bestScore = -1;
    for (const decl of decls) {
      const params = decl.params;
      const required = params.filter((p) => !p.defaultValue && !p.vararg).length;
      const hasVararg = params.some((p) => p.vararg);
      const namedCount = named ? named.size : 0;
      const total = args.length + namedCount;
      if (total < required) continue;
      if (!hasVararg && total > params.length) continue;
      if (named) {
        let ok = true;
        for (const key of named.keys()) {
          if (!params.some((p) => p.name === key)) { ok = false; break; }
        }
        if (!ok) continue;
      }
      let score = 100 - Math.abs(params.length - total) * 10;
      if (params.length === total) score += 5;
      if (score > bestScore) {
        bestScore = score;
        best = decl;
      }
    }
    return best ?? decls[0];
  }

  async bindParams(decl, args, named, callerEnv, ctx, thisValue) {
    const env = new Env(this.globalEnv);
    const params = decl.params;
    const usedNamed = new Set();
    let argIndex = 0;
    for (let i = 0; i < params.length; i++) {
      const p = params[i];
      let value;
      let hasValue = false;
      if (p.vararg) {
        const rest = [];
        if (named && named.has(p.name)) {
          const namedValue = named.get(p.name);
          if (namedValue instanceof KList) rest.push(...namedValue.items);
          else rest.push(namedValue);
          usedNamed.add(p.name);
        }
        while (argIndex < args.length) rest.push(args[argIndex++]);
        value = new KList(rest, false);
        hasValue = true;
      } else if (named && named.has(p.name)) {
        value = named.get(p.name);
        usedNamed.add(p.name);
        hasValue = true;
      } else if (argIndex < args.length) {
        value = args[argIndex++];
        hasValue = true;
      }
      if (!hasValue) {
        if (p.defaultValue) {
          value = await this.evalExpr(p.defaultValue, env, { ...ctx, thisValue });
        } else {
          throw kotlinException(
            "IllegalArgumentException",
            `No value passed for parameter '${p.name}' of ${decl.name ?? "function"}`,
            decl.pos,
          );
        }
      }
      env.define(p.name, value, false);
    }
    if (named) {
      for (const key of named.keys()) {
        if (!usedNamed.has(key)) {
          throw kotlinException("IllegalArgumentException", `No parameter with name '${key}'`, decl.pos);
        }
      }
    }
    return env;
  }

  async callFunctionDecl(decl, args, named, ctx, thisValue, closureEnv = null) {
    if (decl.suspend && ctx.job) ctx.job.ensureActive(decl.pos);
    const env = await this.bindParams(decl, args, named, closureEnv, ctx, thisValue);
    if (closureEnv) env.parent = closureEnv;
    const callCtx = { ...ctx, thisValue };
    try {
      if (decl.exprBody) return await this.evalExpr(decl.exprBody, env, callCtx);
      if (decl.body) {
        await this.execBlock(decl.body, env, callCtx, { newScope: false });
        return UNIT;
      }
      throw kotlinException("UnsupportedOperationException", `Function ${decl.name} has no body`, decl.pos);
    } catch (err) {
      if (err instanceof ReturnSignal && !err.label) return err.value ?? UNIT;
      throw err;
    }
  }

  async callValue(fn, args, ctx, opts = {}) {
    const named = opts.named ?? new Map();
    const node = opts.node ?? null;
    if (fn instanceof KBuiltin) {
      const receiver = opts.hasReceiver ? opts.thisValue : fn.hasReceiver ? fn.receiver : ctx.thisValue;
      return fn.fn(args, { ...ctx, thisValue: receiver }, {
        interp: this,
        node,
        named,
        thisValue: receiver,
      });
    }
    if (fn instanceof KLambda) {
      return this.callLambda(fn, args, ctx, opts);
    }
    if (fn && fn.__funDecl) {
      return this.callFunctionDecl(fn.__funDecl, args, named, ctx, opts.thisValue ?? ctx.thisValue, fn.__env ?? null);
    }
    if (fn instanceof KClassRef && fn.klass) {
      return this.instantiate(fn.klass, args, named, ctx, node?.pos);
    }
    if (typeof fn === "function") return fn(...args);
    throw kotlinException("ClassCastException", `${typeNameOf(fn)} is not callable`, node?.pos);
  }

  async callLambda(lambda, args, ctx, opts = {}) {
    const env = new Env(lambda.env);
    const params = lambda.params;
    const thisValue = opts.hasReceiver ? opts.thisValue : lambda.thisValue;
    if (params === null) {
      env.define("it", args.length > 0 ? args[0] : UNIT, false);
    } else {
      for (let i = 0; i < params.length; i++) {
        const p = params[i];
        const value = i < args.length ? args[i] : null;
        if (p.destructuring) {
          const parts = destructureValue(value, p.destructuring.length, lambda.body.pos);
          p.destructuring.forEach((name, idx) => env.define(name, parts[idx], false));
        } else {
          env.define(p.name, value, false);
        }
      }
    }
    const lambdaCtx = { ...ctx, thisValue };
    try {
      const result = await this.execBlock(lambda.body, env, lambdaCtx, { newScope: false, lambda: true });
      return result ?? UNIT;
    } catch (err) {
      if (err instanceof ReturnSignal) {
        if (opts.boundary && (!err.label || err.label === opts.label)) return err.value ?? UNIT;
        if (err.label && opts.label && err.label === opts.label) return err.value ?? UNIT;
        if (err.label && lambda.name && err.label === lambda.name) return err.value ?? UNIT;
      }
      throw err;
    }
  }

  async execBlock(block, env, ctx, opts = {}) {
    const scopeEnv = opts.newScope === false ? env : env.child();
    let lastValue = UNIT;
    for (const stmt of block.statements) {
      lastValue = await this.execStatement(stmt, scopeEnv, ctx);
    }
    return lastValue;
  }

  async execStatement(stmt, env, ctx) {
    switch (stmt.kind) {
      case "Block":
        return this.execBlock(stmt, env, ctx);
      case "ExprStmt":
        return this.evalExpr(stmt.expr, env, ctx);
      case "ValDecl":
      case "VarDecl": {
        let value = null;
        if (stmt.delegate) value = await this.evalExpr(stmt.delegate, env, ctx);
        else if (stmt.initializer) value = await this.evalExpr(stmt.initializer, env, ctx);
        env.define(stmt.name, value, stmt.mutable);
        return UNIT;
      }
      case "DestructureDecl": {
        const value = await this.evalExpr(stmt.initializer, env, ctx);
        const parts = destructureValue(value, stmt.names.length, stmt.pos);
        stmt.names.forEach((entry, i) => env.define(entry.name, parts[i], stmt.mutable));
        return UNIT;
      }
      case "FunDecl": {
        const decl = stmt;
        const closure = { __funDecl: decl, __env: env };
        env.define(decl.name, closure, false);
        return UNIT;
      }
      case "ClassDecl":
      case "InterfaceDecl":
      case "ObjectDecl": {
        this.classes.set(stmt.name, new ClassDef(stmt, this));
        return UNIT;
      }
      case "PropertyDecl": {
        let value = null;
        if (stmt.delegate) value = await this.evalExpr(stmt.delegate, env, ctx);
        else if (stmt.initializer) value = await this.evalExpr(stmt.initializer, env, ctx);
        env.define(stmt.name, value, stmt.mutable);
        return UNIT;
      }
      case "Return": {
        const value = stmt.value ? await this.evalExpr(stmt.value, env, ctx) : UNIT;
        throw new ReturnSignal(value, stmt.label);
      }
      case "Break":
        throw new BreakSignal(stmt.label);
      case "Continue":
        throw new ContinueSignal(stmt.label);
      case "Throw": {
        const value = await this.evalExpr(stmt.value, env, ctx);
        throw this.toThrowable(value, stmt.pos);
      }
      case "For":
        return this.execFor(stmt, env, ctx);
      case "While": {
        for (;;) {
          const condition = await this.evalExpr(stmt.condition, env, ctx);
          if (!truthy(condition, stmt.pos)) break;
          try {
            await this.execBlock(stmt.body, env, ctx);
          } catch (err) {
            if (err instanceof BreakSignal && (!err.label || err.label === stmt.label)) break;
            if (err instanceof ContinueSignal && (!err.label || err.label === stmt.label)) continue;
            throw err;
          }
        }
        return UNIT;
      }
      case "DoWhile": {
        for (;;) {
          try {
            await this.execBlock(stmt.body, env, ctx);
          } catch (err) {
            if (err instanceof BreakSignal && (!err.label || err.label === stmt.label)) return UNIT;
            if (!(err instanceof ContinueSignal && (!err.label || err.label === stmt.label))) throw err;
          }
          const condition = await this.evalExpr(stmt.condition, env, ctx);
          if (!truthy(condition, stmt.pos)) break;
        }
        return UNIT;
      }
      default:
        return this.evalExpr(stmt, env, ctx);
    }
  }

  toThrowable(value, pos) {
    if (value instanceof KExceptionValue) return exceptionToError(value, { pos });
    if (value instanceof Error) return value;
    return kotlinException("RuntimeException", formatValue(value), pos);
  }

  async execFor(stmt, env, ctx) {
    const iterable = await this.evalExpr(stmt.iterable, env, ctx);
    const runBody = async (item) => {
      const loopEnv = env.child();
      if (stmt.destructuring) {
        const parts = destructureValue(item, stmt.destructuring.length, stmt.pos);
        stmt.destructuring.forEach((name, i) => loopEnv.define(name, parts[i], false));
      } else {
        loopEnv.define(stmt.variable, item, false);
      }
      await this.execBlock(stmt.body, loopEnv, ctx, { newScope: false });
    };
    if (iterable instanceof Channel) {
      for (;;) {
        let item;
        try {
          item = await iterable.receive(ctx);
        } catch (err) {
          if (err && err.kotlinType === "ClosedReceiveChannelException") break;
          throw err;
        }
        try {
          await runBody(item);
        } catch (err) {
          if (err instanceof BreakSignal && (!err.label || err.label === stmt.label)) break;
          if (err instanceof ContinueSignal && (!err.label || err.label === stmt.label)) continue;
          throw err;
        }
      }
      return UNIT;
    }
    if (iterable instanceof Flow) {
      throw kotlinException("ClassCastException", "Flow cannot be iterated with for; use collect", stmt.pos);
    }
    const items = iterableItems(iterable, stmt.pos);
    for (const item of items) {
      try {
        await runBody(item);
      } catch (err) {
        if (err instanceof BreakSignal && (!err.label || err.label === stmt.label)) break;
        if (err instanceof ContinueSignal && (!err.label || err.label === stmt.label)) continue;
        throw err;
      }
    }
    return UNIT;
  }

  async evalExpr(expr, env, ctx) {
    switch (expr.kind) {
      case "IntLit":
        return expr.isLong ? new KLong(expr.value) : expr.value;
      case "DoubleLit":
        return new KDouble(expr.value);
      case "BoolLit":
        return expr.value;
      case "NullLit":
        return null;
      case "CharLit":
        return new KChar(expr.value);
      case "StringLit": {
        let out = "";
        for (const part of expr.parts) {
          if (part.kind === "text") out += part.value;
          else out += formatValue(await this.evalExpr(part.expr, env, ctx));
        }
        return out;
      }
      case "Ident":
        return this.evalIdent(expr, env, ctx);
      case "This":
        return ctx.thisValue ?? UNIT;
      case "Super":
        return ctx.thisValue ?? UNIT;
      case "Lambda":
        return new KLambda(expr.params, expr.body, env, { thisValue: ctx.thisValue });
      case "AnonFun":
        return new KLambda(expr.params, expr.exprBody
          ? { kind: "Block", pos: expr.pos, statements: [{ kind: "ExprStmt", pos: expr.pos, expr: expr.exprBody }] }
          : expr.body, env, { thisValue: ctx.thisValue, suspend: expr.suspend });
      case "ObjectExpr":
        return this.evalObjectExpr(expr, env, ctx);
      case "CallableRef":
        return this.evalCallableRef(expr, env, ctx);
      case "If": {
        const condition = await this.evalExpr(expr.condition, env, ctx);
        if (truthy(condition, expr.pos)) return this.evalBranch(expr.thenBranch, env, ctx);
        if (expr.elseBranch) return this.evalBranch(expr.elseBranch, env, ctx);
        return UNIT;
      }
      case "When":
        return this.evalWhen(expr, env, ctx);
      case "Try":
        return this.evalTry(expr, env, ctx);
      case "Throw": {
        const value = await this.evalExpr(expr.value, env, ctx);
        throw this.toThrowable(value, expr.pos);
      }
      case "Binary":
        return this.evalBinary(expr, env, ctx);
      case "Unary":
        return this.evalUnary(expr, env, ctx);
      case "Postfix":
        return this.evalPostfix(expr, env, ctx);
      case "NotNullAssert": {
        const value = await this.evalExpr(expr.expr, env, ctx);
        if (value === null || value === undefined) {
          throw kotlinException("NullPointerException", "null cannot be cast to non-null type", expr.pos);
        }
        return value;
      }
      case "IsCheck": {
        const value = await this.evalExpr(expr.expr, env, ctx);
        const result = this.isInstanceOf(value, expr.typeRef.name, expr.typeRef.nullable);
        return expr.negated ? !result : result;
      }
      case "Cast": {
        const value = await this.evalExpr(expr.expr, env, ctx);
        if (value === null) {
          if (expr.safe || expr.typeRef.nullable) return null;
          throw kotlinException("NullPointerException", "null cannot be cast to non-null type", expr.pos);
        }
        if (this.isInstanceOf(value, expr.typeRef.name, true)) return value;
        if (expr.safe) return null;
        throw kotlinException(
          "ClassCastException",
          `${typeNameOf(value)} cannot be cast to ${expr.typeRef.name}`,
          expr.pos,
        );
      }
      case "Assign":
        return this.evalAssign(expr, env, ctx);
      case "Member":
      case "Call":
      case "Index":
        return this.evalChain(expr, env, ctx);
      case "Block":
        return this.execBlock(expr, env, ctx);
      default:
        throw kotlinException("IllegalStateException", `Unsupported expression kind: ${expr.kind}`, expr.pos);
    }
  }

  async evalBranch(branch, env, ctx) {
    if (branch.kind === "Block") return this.execBlock(branch, env, ctx);
    return this.execStatement(branch, env, ctx);
  }

  async evalIdent(expr, env, ctx) {
    const entry = env.lookupEntry(expr.name);
    if (entry) {
      if (entry.value instanceof LazyValue && this.topProperties.has(expr.name)) {
        return entry.value.get(ctx, this);
      }
      return entry.value;
    }
    if (expr.name === "isActive" && ctx.scope) return ctx.scope.isActive;
    if (expr.name === "coroutineContext" && ctx.scope) return ctx.scope;
    const thisValue = ctx.thisValue;
    if (thisValue instanceof KInstance) {
      const found = thisValue.klass.findProperty(expr.name);
      if (found) return this.getInstanceProperty(thisValue, expr.name, ctx, expr);
      const methods = thisValue.klass.findMethods(expr.name);
      if (methods) {
        const decl = methods.decls[0];
        return { __funDecl: decl, __env: this.globalEnv, __this: thisValue };
      }
    }
    if (thisValue instanceof KObject) {
      if (thisValue.fields.has(expr.name)) return thisValue.fields.get(expr.name);
      if (thisValue.methods.has(expr.name)) {
        return { __funDecl: thisValue.methods.get(expr.name)[0], __env: this.globalEnv, __this: thisValue };
      }
    }
    if (thisValue && !(thisValue instanceof CoroutineScope)) {
      const prop = await getMemberProperty(this, thisValue, expr.name, ctx, expr);
      if (prop !== NOT_FOUND) return prop;
    }
    if (this.classes.has(expr.name)) {
      const def = this.classes.get(expr.name);
      if (def.isObject) return this.getObject(expr.name, ctx);
      return new KClassRef(expr.name, def);
    }
    if (this.functions.has(expr.name)) {
      return { __funDecl: this.functions.get(expr.name)[0], __env: this.globalEnv };
    }
    throw kotlinException("IllegalStateException", `Unresolved reference: ${expr.name}`, expr.pos);
  }

  async evalObjectExpr(expr, env, ctx) {
    const decl = {
      kind: "ObjectDecl",
      name: "object",
      members: expr.members,
      supertypes: expr.supertypes,
      primaryParams: [],
      pos: expr.pos,
    };
    const def = new ClassDef(decl, this);
    def.isObject = true;
    return this.instantiate(def, [], new Map(), ctx, expr.pos);
  }

  async evalCallableRef(expr, env, ctx) {
    if (expr.name === "class" && expr.receiver) {
      if (expr.receiver.kind === "Ident") return new KClassRef(expr.receiver.name, this.classes.get(expr.receiver.name) ?? null);
      const value = await this.evalExpr(expr.receiver, env, ctx);
      return new KClassRef(typeNameOf(value), this.classes.get(typeNameOf(value)) ?? null);
    }
    if (!expr.receiver) {
      if (this.functions.has(expr.name)) {
        return { __funDecl: this.functions.get(expr.name)[0], __env: env };
      }
      const entry = env.lookupEntry(expr.name);
      if (entry) return entry.value;
      throw kotlinException("IllegalStateException", `Unresolved callable reference: ::${expr.name}`, expr.pos);
    }
    if (expr.receiver.kind === "Ident" && this.classes.has(expr.receiver.name)
      && !env.has(expr.receiver.name)) {
      const def = this.classes.get(expr.receiver.name);
      const methods = def.findMethods(expr.name);
      if (methods) return { __funDecl: methods.decls[0], __env: env, __boundClass: def };
      return new KBuiltin(expr.name, async (args, callCtx, call) => {
        const receiver = args[0];
        return this.callMemberOn(receiver, expr.name, args.slice(1), new Map(), callCtx, expr);
      });
    }
    const receiver = await this.evalExpr(expr.receiver, env, ctx);
    return new KBuiltin(expr.name, async (args, callCtx, call) => {
      return this.callMemberOn(receiver, expr.name, args, call.named, callCtx, expr);
    });
  }

  async evalWhen(expr, env, ctx) {
    let subject = null;
    let whenEnv = env;
    if (expr.subjectDecl) {
      whenEnv = env.child();
      await this.execStatement(expr.subjectDecl, whenEnv, ctx);
      subject = whenEnv.get(expr.subjectDecl.name);
    } else if (expr.subject) {
      subject = await this.evalExpr(expr.subject, env, ctx);
    }
    for (const branch of expr.branches) {
      if (branch.isElse) return this.evalBranch(branch.body, whenEnv, ctx);
      let matched = false;
      for (const condition of branch.conditions) {
        if (condition.kind === "value") {
          const value = await this.evalExpr(condition.expr, whenEnv, ctx);
          if (expr.subject || expr.subjectDecl) {
            if (kotlinEquals(subject, value)) matched = true;
          } else if (truthy(value, expr.pos)) {
            matched = true;
          }
        } else if (condition.kind === "in") {
          const container = await this.evalExpr(condition.expr, whenEnv, ctx);
          const inside = this.containsValue(container, subject, expr.pos);
          if (condition.negated ? !inside : inside) matched = true;
        } else if (condition.kind === "is") {
          const result = this.isInstanceOf(subject, condition.typeRef.name, condition.typeRef.nullable);
          if (condition.negated ? !result : result) matched = true;
        }
        if (matched) break;
      }
      if (matched) return this.evalBranch(branch.body, whenEnv, ctx);
    }
    return UNIT;
  }

  containsValue(container, value, pos) {
    if (container instanceof KRange) return container.contains(value);
    if (container instanceof KList || container instanceof KSet) {
      return container.items.some((x) => kotlinEquals(x, value));
    }
    if (container instanceof KMap) return container.hasInternal(value);
    if (typeof container === "string") {
      return container.includes(value instanceof KChar ? value.value : formatValue(value));
    }
    throw kotlinException("ClassCastException", `${typeNameOf(container)} does not support 'in'`, pos);
  }

  isInstanceOf(value, typeName, nullable = false) {
    if (value === null || value === undefined) return nullable || typeName === "Nothing";
    switch (typeName) {
      case "Any": return true;
      case "Unit": return value === UNIT;
      case "Int": return typeof value === "number" && Number.isInteger(value);
      case "Long": return value instanceof KLong || (typeof value === "number" && Number.isInteger(value));
      case "Double":
      case "Float": return value instanceof KDouble || typeof value === "number";
      case "Number": return isNumericValue(value);
      case "Boolean": return typeof value === "boolean";
      case "String":
      case "CharSequence": return typeof value === "string";
      case "Char": return value instanceof KChar;
      case "List":
      case "MutableList":
      case "Collection":
      case "MutableCollection":
      case "Iterable":
      case "Array": return value instanceof KList;
      case "Set":
      case "MutableSet": return value instanceof KSet;
      case "Map":
      case "MutableMap": return value instanceof KMap;
      case "Pair": return value instanceof KPair;
      case "Triple": return value instanceof KTriple;
      case "Job": return value instanceof Job;
      case "Deferred": return value instanceof Deferred;
      case "Channel": return value instanceof Channel;
      case "Flow": return value instanceof Flow;
      case "CoroutineScope": return value instanceof CoroutineScope;
      case "IntRange":
      case "LongRange":
      case "CharRange": return value instanceof KRange;
      case "Throwable":
      case "Exception":
      case "RuntimeException": return value instanceof KExceptionValue;
      case "Function": return value instanceof KLambda || value instanceof KBuiltin || Boolean(value && value.__funDecl);
      default: {
        if (value instanceof KInstance) return value.klass.isSubclassOf(typeName);
        if (value instanceof KObject) return value.name === typeName;
        if (value instanceof KExceptionValue) return value.typeName === typeName;
        if (value && value.__kotlinType) return value.__kotlinType === typeName;
        return typeNameOf(value) === typeName;
      }
    }
  }

  async evalTry(expr, env, ctx) {
    try {
      try {
        return await this.execBlock(expr.block, env, ctx);
      } catch (err) {
        if (err instanceof ReturnSignal || err instanceof BreakSignal || err instanceof ContinueSignal) throw err;
        for (const clause of expr.catches) {
          const typeName = clause.typeRef ? clause.typeRef.name : "Throwable";
          const errType = err instanceof KExceptionValue ? err.typeName : err.kotlinType ?? "RuntimeException";
          if (this.exceptionMatches(errType, typeName)) {
            const catchEnv = env.child();
            catchEnv.define(clause.name, exceptionValueOf(err), false);
            return await this.execBlock(clause.block, catchEnv, ctx, { newScope: false });
          }
        }
        throw err;
      }
    } finally {
      if (expr.finallyBlock) await this.execBlock(expr.finallyBlock, env, ctx);
    }
  }

  exceptionMatches(actual, expected) {
    if (expected === "Throwable" || expected === "Exception" || expected === "RuntimeException") {
      return expected !== "RuntimeException" || actual !== "CancellationException" || true;
    }
    if (actual === expected) return true;
    const hierarchy = {
      TimeoutCancellationException: ["CancellationException", "IllegalStateException"],
      ClosedSendChannelException: ["IllegalStateException"],
      ClosedReceiveChannelException: ["NoSuchElementException"],
      NumberFormatException: ["IllegalArgumentException"],
      IndexOutOfBoundsException: ["RuntimeException"],
    };
    return (hierarchy[actual] ?? []).includes(expected);
  }

  async evalBinary(expr, env, ctx) {
    const op = expr.op;
    if (op === "&&") {
      const left = await this.evalExpr(expr.left, env, ctx);
      if (!truthy(left, expr.pos)) return false;
      return truthy(await this.evalExpr(expr.right, env, ctx), expr.pos);
    }
    if (op === "||") {
      const left = await this.evalExpr(expr.left, env, ctx);
      if (truthy(left, expr.pos)) return true;
      return truthy(await this.evalExpr(expr.right, env, ctx), expr.pos);
    }
    if (op === "?:") {
      const left = await this.evalExpr(expr.left, env, ctx);
      if (left !== null && left !== undefined) return left;
      return this.evalExpr(expr.right, env, ctx);
    }
    const left = await this.evalExpr(expr.left, env, ctx);
    const right = await this.evalExpr(expr.right, env, ctx);
    switch (op) {
      case "==": return kotlinEquals(left, right);
      case "!=": return !kotlinEquals(left, right);
      case "===": return left === right;
      case "!==": return left !== right;
      case "<": return compareValues(left, right, expr.pos) < 0;
      case ">": return compareValues(left, right, expr.pos) > 0;
      case "<=": return compareValues(left, right, expr.pos) <= 0;
      case ">=": return compareValues(left, right, expr.pos) >= 0;
      case "in": return this.containsValue(right, left, expr.pos);
      case "!in": return !this.containsValue(right, left, expr.pos);
      case "..": return makeRange(left, right, true);
      case "..<": return makeRange(left, right, false);
      case "downTo": return makeRange(left, right, true);
      case "until": return makeRange(left, right, false);
      case "step": {
        if (!(left instanceof KRange)) throw kotlinException("ClassCastException", "step requires a range", expr.pos);
        return new KRange(left.start, left.end, Math.trunc(unwrapNumber(right)), left.inclusive, left.kind);
      }
      case "to": return new KPair(left, right);
      case "union":
      case "intersect":
      case "subtract": {
        const result = await callMember(this, left instanceof KSet ? left : new KSet(iterableItems(left, expr.pos), false),
          op, [right], ctx, { node: expr, named: new Map() });
        if (result === NOT_FOUND) throw kotlinException("IllegalStateException", `Unresolved infix: ${op}`, expr.pos);
        return result;
      }
      case "shl": return Math.trunc(unwrapNumber(left)) << Math.trunc(unwrapNumber(right));
      case "shr": return Math.trunc(unwrapNumber(left)) >> Math.trunc(unwrapNumber(right));
      case "ushr": return Math.trunc(unwrapNumber(left)) >>> Math.trunc(unwrapNumber(right));
      case "and":
        if (typeof left === "boolean") return left && Boolean(right);
        return Math.trunc(unwrapNumber(left)) & Math.trunc(unwrapNumber(right));
      case "or":
        if (typeof left === "boolean") return left || Boolean(right);
        return Math.trunc(unwrapNumber(left)) | Math.trunc(unwrapNumber(right));
      case "xor":
        if (typeof left === "boolean") return left !== Boolean(right);
        return Math.trunc(unwrapNumber(left)) ^ Math.trunc(unwrapNumber(right));
      case "+":
      case "-":
      case "*":
      case "/":
      case "%":
        return this.arithmetic(op, left, right, expr, env, ctx);
      default:
        throw kotlinException("IllegalStateException", `Unsupported operator: ${op}`, expr.pos);
    }
  }

  async arithmetic(op, left, right, expr, env, ctx) {
    if (op === "+" && (typeof left === "string" || typeof right === "string")) {
      if (typeof left === "string") return left + formatValue(right);
      const method = await this.tryOperatorMethod(left, "plus", [right], ctx, expr);
      if (method !== NOT_FOUND) return method;
      throw kotlinException("ClassCastException", `Cannot add ${typeNameOf(left)} and String`, expr.pos);
    }
    if (left instanceof KList && op === "+") {
      const extra = right instanceof KList || right instanceof KSet ? iterableItems(right, expr.pos) : [right];
      return new KList([...left.items, ...extra], false);
    }
    if (left instanceof KList && op === "-") {
      const remove = right instanceof KList || right instanceof KSet ? iterableItems(right, expr.pos) : [right];
      return new KList(left.items.filter((x) => !remove.some((y) => kotlinEquals(x, y))), false);
    }
    if (left instanceof KSet && (op === "+" || op === "-")) {
      const result = await callMember(this, left, op === "+" ? "plus" : "minus", [right], ctx, { node: expr, named: new Map() });
      return result;
    }
    if (left instanceof KMap && op === "+") {
      const result = await callMember(this, left, "plus", [right], ctx, { node: expr, named: new Map() });
      return result;
    }
    if (left instanceof KChar && op === "+") {
      if (typeof right === "string") return left.value + right;
      return new KChar(String.fromCharCode(left.code + Math.trunc(unwrapNumber(right))));
    }
    if (left instanceof KChar && op === "-") {
      if (right instanceof KChar) return left.code - right.code;
      return new KChar(String.fromCharCode(left.code - Math.trunc(unwrapNumber(right))));
    }
    if (isNumericValue(left) && isNumericValue(right)) {
      const x = unwrapNumber(left);
      const y = unwrapNumber(right);
      let result;
      if (op === "+") result = x + y;
      else if (op === "-") result = x - y;
      else if (op === "*") result = x * y;
      else if (op === "/") {
        if (y === 0 && !(left instanceof KDouble) && !(right instanceof KDouble)) {
          throw kotlinException("ArithmeticException", "/ by zero", expr.pos);
        }
        result = x / y;
        if (!(left instanceof KDouble) && !(right instanceof KDouble)) result = Math.trunc(result);
      } else {
        if (y === 0 && !(left instanceof KDouble) && !(right instanceof KDouble)) {
          throw kotlinException("ArithmeticException", "/ by zero", expr.pos);
        }
        result = x % y;
      }
      if (left instanceof KDouble || right instanceof KDouble) return new KDouble(result);
      if (left instanceof KLong || right instanceof KLong) return new KLong(result);
      return result;
    }
    const methodName = { "+": "plus", "-": "minus", "*": "times", "/": "div", "%": "rem" }[op];
    const method = await this.tryOperatorMethod(left, methodName, [right], ctx, expr);
    if (method !== NOT_FOUND) return method;
    throw kotlinException(
      "ClassCastException",
      `Operator ${op} cannot be applied to ${typeNameOf(left)} and ${typeNameOf(right)}`,
      expr.pos,
    );
  }

  async tryOperatorMethod(receiver, name, args, ctx, node) {
    if (receiver instanceof KInstance) {
      const found = receiver.klass.findMethods(name);
      if (found) {
        const decl = this.pickOverload(found.decls, args, new Map());
        return this.callFunctionDecl(decl, args, new Map(), ctx, receiver);
      }
    }
    const extension = this.findExtension(receiver, name);
    if (extension) {
      const decl = this.pickOverload(extension, args, new Map());
      return this.callFunctionDecl(decl, args, new Map(), ctx, receiver);
    }
    return NOT_FOUND;
  }

  findExtension(receiver, name) {
    const typeName = typeNameOf(receiver);
    const candidates = [typeName, "Any"];
    if (receiver instanceof KList) candidates.push("List", "Collection", "Iterable");
    if (receiver instanceof KSet) candidates.push("Set", "Collection", "Iterable");
    if (receiver instanceof KMap) candidates.push("Map");
    if (receiver instanceof Flow) candidates.push("Flow");
    if (receiver instanceof Channel) candidates.push("Channel");
    if (receiver instanceof KInstance) {
      for (const def of receiver.klass.hierarchy()) candidates.push(def.name);
    }
    for (const candidate of candidates) {
      const byName = this.extensions.get(candidate);
      if (byName && byName.has(name)) return byName.get(name);
    }
    return null;
  }

  findExtensionProperty(receiver, name) {
    const typeName = typeNameOf(receiver);
    const candidates = [typeName, "Any"];
    if (receiver instanceof KList) candidates.push("List", "Collection", "Iterable");
    if (receiver instanceof KInstance) {
      for (const def of receiver.klass.hierarchy()) candidates.push(def.name);
    }
    for (const candidate of candidates) {
      const byName = this.extensionProperties.get(candidate);
      if (byName && byName.has(name)) return byName.get(name);
    }
    return null;
  }

  async evalUnary(expr, env, ctx) {
    if (expr.op === "++" || expr.op === "--") {
      const current = await this.readTarget(expr.operand, env, ctx);
      const next = bumpValue(current, expr.op === "++" ? 1 : -1, expr.pos);
      await this.writeTarget(expr.operand, next, env, ctx);
      return next;
    }
    const value = await this.evalExpr(expr.operand, env, ctx);
    switch (expr.op) {
      case "-": {
        if (value instanceof KDouble) return new KDouble(-value.value);
        if (value instanceof KLong) return new KLong(-value.value);
        if (typeof value === "number") return -value;
        const method = await this.tryOperatorMethod(value, "unaryMinus", [], ctx, expr);
        if (method !== NOT_FOUND) return method;
        throw kotlinException("ClassCastException", `Unary minus cannot be applied to ${typeNameOf(value)}`, expr.pos);
      }
      case "+":
        return value;
      case "!":
        if (typeof value !== "boolean") {
          throw kotlinException("ClassCastException", `! cannot be applied to ${typeNameOf(value)}`, expr.pos);
        }
        return !value;
      default:
        throw kotlinException("IllegalStateException", `Unsupported unary operator: ${expr.op}`, expr.pos);
    }
  }

  async evalPostfix(expr, env, ctx) {
    const current = await this.readTarget(expr.operand, env, ctx);
    const next = bumpValue(current, expr.op === "++" ? 1 : -1, expr.pos);
    await this.writeTarget(expr.operand, next, env, ctx);
    return current;
  }

  async readTarget(target, env, ctx) {
    return this.evalExpr(target, env, ctx);
  }

  async writeTarget(target, value, env, ctx) {
    if (target.kind === "Ident") {
      const entry = env.lookupEntry(target.name);
      if (entry) {
        env.set(target.name, value, target.pos);
        return value;
      }
      const thisValue = ctx.thisValue;
      if (thisValue instanceof KInstance && thisValue.klass.findProperty(target.name)) {
        return this.setInstanceProperty(thisValue, target.name, value, ctx, target);
      }
      if (thisValue instanceof KObject && thisValue.fields.has(target.name)) {
        thisValue.fields.set(target.name, value);
        return value;
      }
      throw kotlinException("IllegalStateException", `Unresolved reference: ${target.name}`, target.pos);
    }
    if (target.kind === "Member") {
      const receiver = await this.evalExpr(target.object, env, ctx);
      if (receiver === null && target.safe) return null;
      return this.setMember(receiver, target.name, value, ctx, target);
    }
    if (target.kind === "Index") {
      const receiver = await this.evalExpr(target.object, env, ctx);
      const indices = [];
      for (const indexExpr of target.indices) indices.push(await this.evalExpr(indexExpr, env, ctx));
      return this.setIndex(receiver, indices, value, ctx, target);
    }
    throw kotlinException("IllegalStateException", "Invalid assignment target", target.pos);
  }

  async evalAssign(expr, env, ctx) {
    if (expr.op === "=") {
      const value = await this.evalExpr(expr.value, env, ctx);
      await this.writeTarget(expr.target, value, env, ctx);
      return UNIT;
    }
    const current = await this.readTarget(expr.target, env, ctx);
    const right = await this.evalExpr(expr.value, env, ctx);
    if (expr.op === "+=" && current instanceof KList && current.mutable) {
      if (right instanceof KList || right instanceof KSet) current.items.push(...iterableItems(right, expr.pos));
      else current.items.push(right);
      return UNIT;
    }
    if (expr.op === "-=" && current instanceof KList && current.mutable) {
      const remove = right instanceof KList || right instanceof KSet ? iterableItems(right, expr.pos) : [right];
      current.items = current.items.filter((x) => !remove.some((y) => kotlinEquals(x, y)));
      return UNIT;
    }
    if (expr.op === "+=" && current instanceof KSet && current.mutable) {
      if (right instanceof KList || right instanceof KSet) {
        for (const item of iterableItems(right, expr.pos)) current.addInternal(item);
      } else current.addInternal(right);
      return UNIT;
    }
    if (expr.op === "+=" && current instanceof KMap && current.mutable && right instanceof KPair) {
      current.putInternal(right.first, right.second);
      return UNIT;
    }
    const binaryOp = expr.op[0];
    const next = await this.arithmetic(binaryOp, current, right, expr, env, ctx);
    await this.writeTarget(expr.target, next, env, ctx);
    return UNIT;
  }

  async setIndex(receiver, indices, value, ctx, node) {
    if (receiver instanceof KList) {
      if (!receiver.mutable) throw kotlinException("UnsupportedOperationException", "List is read-only", node.pos);
      const index = Math.trunc(unwrapNumber(indices[0]));
      if (index < 0 || index >= receiver.size) {
        throw kotlinException("IndexOutOfBoundsException", `Index ${index} out of bounds for length ${receiver.size}`, node.pos);
      }
      receiver.items[index] = value;
      return value;
    }
    if (receiver instanceof KMap) {
      if (!receiver.mutable) throw kotlinException("UnsupportedOperationException", "Map is read-only", node.pos);
      receiver.putInternal(indices[0], value);
      return value;
    }
    if (receiver instanceof KInstance) {
      const found = receiver.klass.findMethods("set");
      if (found) {
        const decl = this.pickOverload(found.decls, [...indices, value], new Map());
        return this.callFunctionDecl(decl, [...indices, value], new Map(), ctx, receiver);
      }
    }
    throw kotlinException("ClassCastException", `${typeNameOf(receiver)} does not support index assignment`, node.pos);
  }

  async getIndex(receiver, indices, ctx, node) {
    if (receiver instanceof KList) {
      const index = Math.trunc(unwrapNumber(indices[0]));
      if (index < 0 || index >= receiver.size) {
        throw kotlinException("IndexOutOfBoundsException", `Index ${index} out of bounds for length ${receiver.size}`, node.pos);
      }
      return receiver.items[index];
    }
    if (receiver instanceof KMap) {
      return receiver.hasInternal(indices[0]) ? receiver.getInternal(indices[0]) : null;
    }
    if (typeof receiver === "string") {
      const index = Math.trunc(unwrapNumber(indices[0]));
      if (index < 0 || index >= receiver.length) {
        throw kotlinException("IndexOutOfBoundsException", `Index ${index} out of bounds for length ${receiver.length}`, node.pos);
      }
      return new KChar(receiver[index]);
    }
    if (receiver instanceof KInstance) {
      const found = receiver.klass.findMethods("get");
      if (found) {
        const decl = this.pickOverload(found.decls, indices, new Map());
        return this.callFunctionDecl(decl, indices, new Map(), ctx, receiver);
      }
    }
    throw kotlinException("ClassCastException", `${typeNameOf(receiver)} does not support indexing`, node.pos);
  }

  flattenChain(expr) {
    const steps = [];
    let current = expr;
    while (current.kind === "Member" || current.kind === "Call" || current.kind === "Index") {
      steps.unshift(current);
      current = current.kind === "Call" ? current.callee : current.object;
      if (current.kind === "Member" && steps[0].kind === "Call") {
        /* member step stays in chain as property-or-method marker */
      }
    }
    return { base: current, steps };
  }

  async evalChain(expr, env, ctx) {
    const { base, steps } = this.flattenChain(expr);
    if (steps.length === 1 && steps[0].kind === "Call" && base.kind === "Ident") {
      return this.evalIdentCall(base, steps[0], env, ctx);
    }
    let value = await this.evalExpr(base, env, ctx);
    let i = 0;
    while (i < steps.length) {
      const step = steps[i];
      if (step.kind === "Member") {
        if (value === null || value === undefined) {
          if (step.safe) return null;
          throw kotlinException("NullPointerException", `Cannot access '${step.name}' on null`, step.pos);
        }
        const next = steps[i + 1];
        if (next && next.kind === "Call") {
          const { args, named } = await this.evalArgs(next, env, ctx);
          value = await this.callMemberOn(value, step.name, args, named, ctx, next);
          i += 2;
          continue;
        }
        value = await this.getMember(value, step.name, ctx, step);
        i++;
        continue;
      }
      if (step.kind === "Index") {
        if (value === null || value === undefined) {
          throw kotlinException("NullPointerException", "Cannot index null", step.pos);
        }
        const indices = [];
        for (const indexExpr of step.indices) indices.push(await this.evalExpr(indexExpr, env, ctx));
        value = await this.getIndex(value, indices, ctx, step);
        i++;
        continue;
      }
      if (step.kind === "Call") {
        if (value === null || value === undefined) {
          throw kotlinException("NullPointerException", "Cannot call null", step.pos);
        }
        const { args, named } = await this.evalArgs(step, env, ctx);
        value = await this.callValue(value, args, ctx, { named, node: step });
        i++;
        continue;
      }
      i++;
    }
    return value;
  }

  async evalArgs(callNode, env, ctx) {
    const args = [];
    const named = new Map();
    for (const arg of callNode.args) {
      const value = await this.evalExpr(arg.value, env, ctx);
      if (arg.spread) {
        const items = iterableItems(value, callNode.pos);
        if (arg.name) named.set(arg.name, new KList(items, false));
        else args.push(...items);
      } else if (arg.name) {
        named.set(arg.name, value);
      } else {
        args.push(value);
      }
    }
    return { args, named };
  }

  async evalIdentCall(ident, callNode, env, ctx) {
    const name = ident.name;
    const entry = env.lookupEntry(name);
    const { args, named } = await this.evalArgs(callNode, env, ctx);
    if (entry && !(entry.value instanceof KBuiltin && this.functions.has(name))) {
      return this.callValue(entry.value, args, ctx, { named, node: callNode });
    }
    const thisValue = ctx.thisValue;
    if (thisValue instanceof KInstance) {
      const found = thisValue.klass.findMethods(name);
      if (found) {
        const decl = this.pickOverload(found.decls, args, named);
        return this.callFunctionDecl(decl, args, named, ctx, thisValue);
      }
    }
    if (thisValue instanceof KObject && thisValue.methods.has(name)) {
      const decl = this.pickOverload(thisValue.methods.get(name), args, named);
      return this.callFunctionDecl(decl, args, named, ctx, thisValue);
    }
    if (thisValue && !(thisValue instanceof CoroutineScope)) {
      const result = await callMember(this, thisValue, name, args, ctx, { node: callNode, named });
      if (result !== NOT_FOUND) return result;
      const extension = this.findExtension(thisValue, name);
      if (extension) {
        const decl = this.pickOverload(extension, args, named);
        return this.callFunctionDecl(decl, args, named, ctx, thisValue);
      }
    }
    if (this.classes.has(name)) {
      const def = this.classes.get(name);
      if (def.isObject) throw kotlinException("ClassCastException", `Object ${name} cannot be constructed`, ident.pos);
      if (def.isInterface) throw kotlinException("ClassCastException", `Interface ${name} cannot be constructed`, ident.pos);
      return this.instantiate(def, args, named, ctx, ident.pos);
    }
    if (this.functions.has(name)) {
      const decl = this.pickOverload(this.functions.get(name), args, named);
      return this.callFunctionDecl(decl, args, named, ctx, ctx.thisValue);
    }
    if (entry) return this.callValue(entry.value, args, ctx, { named, node: callNode });
    throw kotlinException("IllegalStateException", `Unresolved reference: ${name}`, ident.pos);
  }

  async getMember(receiver, name, ctx, node) {
    if (receiver instanceof KInstance) {
      const found = receiver.klass.findProperty(name);
      if (found) return this.getInstanceProperty(receiver, name, ctx, node);
      const methods = receiver.klass.findMethods(name);
      if (methods) {
        return { __funDecl: methods.decls[0], __env: this.globalEnv, __this: receiver };
      }
      if (name === "javaClass" || name === "kotlinClass") {
        return new KClassRef(receiver.className, receiver.klass);
      }
    }
    if (receiver instanceof KObject) {
      if (receiver.fields.has(name)) {
        const value = receiver.fields.get(name);
        if (value instanceof LazyValue) return value.get(ctx, this);
        return value;
      }
      if (receiver.methods.has(name)) {
        return { __funDecl: receiver.methods.get(name)[0], __env: this.globalEnv, __this: receiver };
      }
      const def = this.classes.get(receiver.name);
      if (def) {
        const found = def.findProperty(name);
        if (found && found.decl && found.decl.getter) {
          return this.callAccessor(found.decl.getter, receiver, [], ctx, node);
        }
      }
    }
    if (receiver instanceof KClassRef) {
      if (name === "class") return receiver;
      if (receiver.klass) {
        const companion = await this.getCompanion(receiver.klass, ctx);
        if (companion) return this.getMember(companion, name, ctx, node);
        const nested = receiver.klass.nested.get(name);
        if (nested) return new KClassRef(name, nested);
      }
    }
    const extensionProp = this.findExtensionProperty(receiver, name);
    if (extensionProp && extensionProp.getter) {
      return this.callAccessor(extensionProp.getter, receiver, [], ctx, node);
    }
    const prop = await getMemberProperty(this, receiver, name, ctx, node);
    if (prop !== NOT_FOUND) return prop;
    throw kotlinException(
      "IllegalStateException",
      `Unresolved reference: ${name} on ${typeNameOf(receiver)}`,
      node.pos,
    );
  }

  async setMember(receiver, name, value, ctx, node) {
    if (receiver instanceof KInstance) {
      const found = receiver.klass.findProperty(name);
      if (found) return this.setInstanceProperty(receiver, name, value, ctx, node);
    }
    if (receiver instanceof KObject) {
      if (receiver.fields.has(name)) {
        receiver.fields.set(name, value);
        return value;
      }
      const def = this.classes.get(receiver.name);
      if (def) {
        const found = def.findProperty(name);
        if (found && found.decl && found.decl.setter) {
          return this.callAccessor(found.decl.setter, receiver, [value], ctx, node);
        }
      }
    }
    const extensionProp = this.findExtensionProperty(receiver, name);
    if (extensionProp && extensionProp.setter) {
      return this.callAccessor(extensionProp.setter, receiver, [value], ctx, node);
    }
    if (await setMemberProperty(this, receiver, name, value, ctx, node)) return value;
    throw kotlinException(
      "IllegalStateException",
      `Unresolved reference: ${name} on ${typeNameOf(receiver)}`,
      node.pos,
    );
  }

  async callAccessor(accessor, receiver, args, ctx, node) {
    const env = new Env(this.globalEnv);
    if (accessor.params && accessor.params.length > 0) {
      env.define(accessor.params[0].name, args[0], false);
    }
    if (receiver instanceof KInstance && receiver.fields.has(accessor.__propertyName)) {
      env.define("field", receiver.fields.get(accessor.__propertyName), true);
    }
    const accessorCtx = { ...ctx, thisValue: receiver };
    try {
      if (accessor.exprBody) return await this.evalExpr(accessor.exprBody, env, accessorCtx);
      if (accessor.body) {
        const result = await this.execBlock(accessor.body, env, accessorCtx, { newScope: false });
        const fieldEntry = env.lookupEntry("field");
        if (accessor.kind === "set" && fieldEntry && receiver instanceof KInstance && accessor.__propertyName) {
          receiver.fields.set(accessor.__propertyName, fieldEntry.value);
        }
        return accessor.kind === "get" ? result : UNIT;
      }
    } catch (err) {
      if (err instanceof ReturnSignal && !err.label) return err.value ?? UNIT;
      throw err;
    }
    return UNIT;
  }

  async getInstanceProperty(instance, name, ctx, node) {
    const found = instance.klass.findProperty(name);
    if (found && found.decl && found.decl.getter) {
      found.decl.getter.__propertyName = name;
      return this.callAccessor(found.decl.getter, instance, [], ctx, node);
    }
    if (found && found.decl && found.decl.delegate) {
      const delegate = instance.fields.get(name);
      if (delegate instanceof LazyValue) return delegate.get(ctx, this);
      if (delegate && typeof delegate === "object") {
        const result = await this.callMemberOn(delegate, "getValue", [instance, new KClassRef(name, null)], new Map(), ctx, node);
        return result;
      }
    }
    if (instance.fields.has(name)) {
      const value = instance.fields.get(name);
      if (value instanceof LazyValue && found && found.decl && found.decl.delegate) {
        return value.get(ctx, this);
      }
      return value;
    }
    if (found && found.decl && found.decl.lateinit) {
      throw kotlinException(
        "IllegalStateException",
        `lateinit property ${name} has not been initialized`,
        node.pos,
      );
    }
    return null;
  }

  async setInstanceProperty(instance, name, value, ctx, node) {
    const found = instance.klass.findProperty(name);
    if (found && found.param && found.param.property === "val") {
      throw kotlinException("IllegalStateException", `Val cannot be reassigned: ${name}`, node.pos);
    }
    if (found && found.decl && !found.decl.mutable && !found.decl.setter) {
      throw kotlinException("IllegalStateException", `Val cannot be reassigned: ${name}`, node.pos);
    }
    if (found && found.decl && found.decl.setter) {
      found.decl.setter.__propertyName = name;
      instance.fields.set(name, instance.fields.get(name) ?? null);
      await this.callAccessor(found.decl.setter, instance, [value], ctx, node);
      return value;
    }
    instance.fields.set(name, value);
    return value;
  }

  async callMemberOn(receiver, name, args, named, ctx, node) {
    if (receiver instanceof KInstance) {
      const found = receiver.klass.findMethods(name);
      if (found) {
        const decl = this.pickOverload(found.decls, args, named);
        if (!decl.body && !decl.exprBody) {
          throw kotlinException("UnsupportedOperationException", `Abstract method ${name} is not implemented`, node.pos);
        }
        return this.callFunctionDecl(decl, args, named, ctx, receiver);
      }
      const generated = await this.callGeneratedMember(receiver, name, args, named, ctx, node);
      if (generated !== NOT_FOUND) return generated;
      if (receiver.fields.has(name)) {
        const fieldValue = await this.getInstanceProperty(receiver, name, ctx, node);
        return this.callValue(fieldValue, args, ctx, { named, node });
      }
    }
    if (receiver instanceof KObject) {
      if (receiver.methods.has(name)) {
        const decl = this.pickOverload(receiver.methods.get(name), args, named);
        return this.callFunctionDecl(decl, args, named, ctx, receiver);
      }
      if (receiver.fields.has(name)) {
        const fieldValue = receiver.fields.get(name);
        return this.callValue(fieldValue, args, ctx, { named, node });
      }
      const def = this.classes.get(receiver.name);
      if (def) {
        const found = def.findMethods(name);
        if (found) {
          const decl = this.pickOverload(found.decls, args, named);
          return this.callFunctionDecl(decl, args, named, ctx, receiver);
        }
      }
    }
    if (receiver instanceof KClassRef && receiver.klass) {
      const companion = await this.getCompanion(receiver.klass, ctx);
      if (companion) return this.callMemberOn(companion, name, args, named, ctx, node);
    }
    const extension = this.findExtension(receiver, name);
    if (extension) {
      const decl = this.pickOverload(extension, args, named);
      return this.callFunctionDecl(decl, args, named, ctx, receiver);
    }
    const result = await callMember(this, receiver, name, args, ctx, { node, named });
    if (result !== NOT_FOUND) return result;
    throw kotlinException(
      "IllegalStateException",
      `Unresolved reference: ${name} on ${typeNameOf(receiver)}`,
      node.pos,
    );
  }

  async callGeneratedMember(instance, name, args, named, ctx, node) {
    const def = instance.klass;
    if (name === "toString" && args.length === 0) return formatValue(instance);
    if (name === "hashCode" && args.length === 0) return kotlinHash(instance);
    if (name === "equals" && args.length === 1) return kotlinEquals(instance, args[0]);
    if (!def.data) return NOT_FOUND;
    if (name === "copy") {
      const copyArgs = [];
      const copyNamed = new Map(named);
      for (const p of def.primaryParams) {
        if (!p.property) continue;
        if (copyNamed.has(p.name)) {
          copyArgs.push(copyNamed.get(p.name));
          copyNamed.delete(p.name);
        } else {
          copyArgs.push(instance.fields.get(p.name));
        }
      }
      for (let i = 0; i < args.length; i++) copyArgs[i] = args[i];
      return this.instantiate(def, copyArgs, new Map(), ctx, node.pos);
    }
    const componentMatch = /^component([1-9][0-9]*)$/.exec(name);
    if (componentMatch) {
      const index = parseInt(componentMatch[1], 10) - 1;
      const props = def.primaryParams.filter((p) => p.property);
      if (index < props.length) return instance.fields.get(props[index].name);
    }
    return NOT_FOUND;
  }

  async instantiate(def, args, named, ctx, pos) {
    const secondary = def.constructors.find((ctor) => {
      const required = ctor.params.filter((p) => !p.defaultValue && !p.vararg).length;
      return args.length + (named ? named.size : 0) >= required
        && args.length + (named ? named.size : 0) <= ctor.params.length
        && def.primaryParams.length !== ctor.params.length;
    });
    if (secondary && def.primaryParams.length === 0 && args.length > 0) {
      const instance = new KInstance(def, new Map());
      const env = await this.bindParams(secondary, args, named, null, ctx, instance);
      if (secondary.delegation && secondary.delegation.kind === "this") {
        const delegationArgs = [];
        for (const arg of secondary.delegation.args) {
          delegationArgs.push(await this.evalExpr(arg.value, env, { ...ctx, thisValue: instance }));
        }
        await this.initializeInstance(instance, def, delegationArgs, new Map(), ctx, pos);
      } else {
        await this.initializeInstance(instance, def, [], new Map(), ctx, pos);
      }
      if (secondary.body) {
        await this.execBlock(secondary.body, env, { ...ctx, thisValue: instance }, { newScope: false });
      }
      return instance;
    }
    if (def.isObject) {
      const instance = new KObject(def.name, new Map(), new Map());
      for (const [methodName, decls] of def.methods) instance.methods.set(methodName, decls);
      await this.initializeObject(instance, def, ctx, pos);
      return instance;
    }
    const instance = new KInstance(def, new Map());
    await this.initializeInstance(instance, def, args, named, ctx, pos);
    return instance;
  }

  async initializeObject(instance, def, ctx, pos) {
    const objectCtx = { ...ctx, thisValue: instance };
    for (const member of def.decl.members ?? []) {
      if (member.kind === "PropertyDecl") {
        let value = null;
        if (member.delegate) value = await this.evalExpr(member.delegate, this.globalEnv, objectCtx);
        else if (member.initializer) value = await this.evalExpr(member.initializer, this.globalEnv, objectCtx);
        instance.fields.set(member.name, value);
      } else if (member.kind === "InitBlock") {
        await this.execBlock(member.body, this.globalEnv, objectCtx);
      }
    }
  }

  async initializeInstance(instance, def, args, named, ctx, pos) {
    const primaryDecl = { name: def.name, params: def.primaryParams, pos: def.decl.pos };
    const env = await this.bindParams(primaryDecl, args, named, null, ctx, instance);
    for (const p of def.primaryParams) {
      if (p.property) instance.fields.set(p.name, env.get(p.name));
    }
    const instanceCtx = { ...ctx, thisValue: instance };
    for (const ref of def.supertypeRefs) {
      const superDef = this.classes.get(ref.name);
      if (!superDef || superDef.isInterface) continue;
      const superArgs = [];
      const superNamed = new Map();
      for (const arg of ref.callArgs ?? []) {
        const value = await this.evalExpr(arg.value, env, instanceCtx);
        if (arg.name) superNamed.set(arg.name, value);
        else superArgs.push(value);
      }
      const superInstance = new KInstance(superDef, instance.fields);
      await this.initializeInstance(superInstance, superDef, superArgs, superNamed, ctx, pos);
    }
    for (const member of def.decl.members ?? []) {
      if (member.kind === "PropertyDecl") {
        if (member.getter && !member.initializer && !member.delegate) continue;
        let value = null;
        if (member.delegate) value = await this.evalExpr(member.delegate, env, instanceCtx);
        else if (member.initializer) value = await this.evalExpr(member.initializer, env, instanceCtx);
        else if (member.lateinit) continue;
        instance.fields.set(member.name, value);
      } else if (member.kind === "InitBlock") {
        await this.execBlock(member.body, env, instanceCtx, { newScope: false });
      }
    }
    return instance;
  }
}

export function destructureValue(value, count, pos) {
  if (value instanceof KPair) return [value.first, value.second].slice(0, count);
  if (value instanceof KTriple) return [value.first, value.second, value.third].slice(0, count);
  if (value instanceof KList) return value.items.slice(0, count);
  if (value instanceof KInstance && value.klass.data) {
    const props = value.klass.primaryParams.filter((p) => p.property);
    return props.slice(0, count).map((p) => value.fields.get(p.name));
  }
  if (value instanceof KMap) {
    return value.entriesList.slice(0, count).map(([k, v]) => new KPair(k, v));
  }
  throw kotlinException("ClassCastException", `${typeNameOf(value)} cannot be destructured`, pos);
}

export function makeRange(left, right, inclusive) {
  const kind = left instanceof KChar ? "Char" : left instanceof KLong ? "Long" : "Int";
  return new KRange(left, right, 1, inclusive, kind);
}

export function bumpValue(value, delta, pos) {
  if (value instanceof KDouble) return new KDouble(value.value + delta);
  if (value instanceof KLong) return new KLong(value.value + delta);
  if (typeof value === "number") return value + delta;
  if (value instanceof KChar) return new KChar(String.fromCharCode(value.code + delta));
  throw kotlinException("ClassCastException", `++/-- cannot be applied to ${typeNameOf(value)}`, pos);
}

export async function runProgram(source, options = {}) {
  const program = typeof source === "string" ? parse(source, options.file ?? "<input>") : source;
  if (options.check !== false) checkProgram(program, options);
  const interp = new Interpreter(options);
  return interp.execute(program);
}
