import {
  UNIT, Env, makeList, isList, makeMapValue, makeSetValue, makeTuple, isTuple,
  makeSome, makeNone, makeLeft, makeRight, showValue, deepEqual, compareValues,
  isInstance, isFunctionValue, isHandlerValue, isModuleValue, truthy, typeNameOfValue,
} from "./values.mjs";
import { createBuiltins, callBuiltinMethod, builtinProperty, nativeFn, PRELUDE_SOURCE } from "./stdlib.mjs";
import { EffectRegistry } from "./effects.mjs";
import { PawRuntimeError } from "./diagnostics.mjs";
import { parse } from "./parser.mjs";
import { DiagnosticBag } from "./diagnostics.mjs";
class PawSignal extends Error {
  constructor(bounce) {
    super("paw-signal");
    this.bounce = bounce;
  }
}
class PromptEscape extends Error {
  constructor(value) {
    super("prompt-escape");
    this.value = value;
  }
}
let nextPromptId = 1;
function thunk(fn) {
  return { thunk: fn };
}
function promptBounce(promptId, value, rest) {
  return { promptId, value, rest };
}
export class Interpreter {
  constructor(options = {}) {
    this.output = options.output ?? [];
    this.input = options.input ?? [];
    this.classes = new Map();
    this.effects = new EffectRegistry();
    this.globalEnv = new Env();
    this.host = {
      output: this.output,
      input: this.input,
      call: (fn, args, ctx = null) => this.callSync(fn, args, ctx ?? this.rootCtx()),
    };
    const { builtins, modules } = createBuiltins(this.host);
    this.modules = modules;
    for (const [name, value] of builtins) this.globalEnv.define(name, value);
    this.preludeLoaded = false;
    if (options.prelude !== false) this.loadPrelude();
  }
  rootCtx() {
    return { handlers: [], catches: [], returnTop: null, loops: [] };
  }
  loadPrelude() {
    const bag = new DiagnosticBag(PRELUDE_SOURCE);
    const { program } = parse(PRELUDE_SOURCE, bag);
    if (bag.hasErrors()) throw new Error("prelude parse failed: " + bag.formatAll());
    const ctx = this.rootCtx();
    const promptId = nextPromptId++;
    const bounce = this.evalItems(program.items, this.globalEnv, ctx, (v) => promptBounce(promptId, v, () => ({ done: true, value: v })));
    this.drive(bounce, promptId, true);
    this.preludeLoaded = true;
  }
  drive(bounce, targetPromptId, isTop = false) {
    let current = bounce;
    for (;;) {
      try {
        while (current && current.thunk) current = current.thunk();
      } catch (err) {
        if (err instanceof PawSignal) {
          current = err.bounce;
          continue;
        }
        if (err instanceof PromptEscape && isTop) return err.value;
        throw err;
      }
      if (!current) return UNIT;
      if (current.done) return current.value;
      if (current.promptId !== undefined) {
        if (current.promptId === targetPromptId) return current.value;
        current = current.rest();
        continue;
      }
      return current.value ?? UNIT;
    }
  }
  runProgram(program, env = this.globalEnv) {
    const ctx = this.rootCtx();
    const promptId = nextPromptId++;
    const bounce = this.evalItems(program.items, env, ctx, (v) => promptBounce(promptId, v, () => ({ done: true, value: v })));
    return this.drive(bounce, promptId, true);
  }
  evalSync(node, env = this.globalEnv, ctx = null) {
    const useCtx = ctx ?? this.rootCtx();
    const promptId = nextPromptId++;
    const bounce = this.eval(node, env, useCtx, (v) => promptBounce(promptId, v, () => ({ done: true, value: v })));
    return this.drive(bounce, promptId);
  }
  callSync(fn, args, ctx = null) {
    const useCtx = ctx ?? this.rootCtx();
    const promptId = nextPromptId++;
    const bounce = this.applyValue(fn, args, useCtx, (v) => promptBounce(promptId, v, () => ({ done: true, value: v })), null);
    return this.drive(bounce, promptId);
  }
  hostFor(ctx) {
    return {
      output: this.output,
      input: this.input,
      call: (fn, args) => this.callSync(fn, args, ctx),
    };
  }
  evalItems(items, env, ctx, k) {
    return thunk(() => {
      this.hoistDeclarations(items, env, ctx);
      const step = (index) => {
        if (index >= items.length) return k(UNIT);
        if (index === items.length - 1) return this.eval(items[index], env, ctx, k);
        return this.eval(items[index], env, ctx, () => step(index + 1));
      };
      return step(0);
    });
  }
  hoistDeclarations(items, env, ctx) {
    for (const item of items) {
      if (item.kind === "DefDecl" && item.body && !env.hasOwn(item.name)) {
        env.define(item.name, this.makeFunction(item, env));
      } else if (item.kind === "ClassDecl" || item.kind === "TraitDecl") {
        this.registerClass(item, env);
      } else if (item.kind === "ObjectDecl") {
        this.registerObject(item, env, ctx);
      } else if (item.kind === "EffectDecl") {
        this.effects.declare(item.name, item.typeParams, item.ops);
      }
    }
  }
  registerClass(item, env) {
    const existing = this.classes.get(item.name);
    if (existing && existing.node === item) return existing;
    const info = {
      name: item.name,
      node: item,
      env,
      params: item.params ?? [],
      parents: item.parents.map((p) => p.name),
      typeParams: item.typeParams ?? [],
      isCase: item.isCase ?? false,
      isTrait: item.kind === "TraitDecl",
      isSealed: item.isSealed ?? false,
      members: item.members ?? [],
    };
    this.classes.set(item.name, info);
    if (!env.hasOwn(item.name)) {
      env.define(item.name, nativeFn(item.name, (args, host, namedArgs) => {
        return this.constructSync(item.name, args, namedArgs ?? {});
      }));
    }
    return info;
  }
  registerObject(item, env, ctx) {
    if (env.hasOwn(item.name) && isInstance(env.get(item.name))) return env.get(item.name);
    const info = {
      name: item.name,
      node: item,
      env,
      params: [],
      parents: item.parents.map((p) => p.name),
      typeParams: [],
      isCase: item.isCase ?? false,
      isObject: true,
      members: item.members ?? [],
    };
    this.classes.set(item.name, info);
    const instance = {
      __class: item.name,
      fields: new Map(),
      __fieldOrder: [],
      __caseClass: item.isCase ?? false,
      __object: true,
    };
    env.define(item.name, instance);
    const objEnv = env.child();
    objEnv.define("this", instance);
    for (const member of item.members) {
      if (member.kind === "DefDecl" && member.body) {
        const fn = this.makeFunction(member, objEnv, instance);
        instance.fields.set(member.name, fn);
        objEnv.define(member.name, fn);
        instance.__fieldOrder.push(member.name);
      }
    }
    for (const member of item.members) {
      if (member.kind === "ValDecl" || member.kind === "VarDecl") {
        const value = member.init ? this.evalSync(member.init, objEnv, ctx) : UNIT;
        if (member.name) {
          instance.fields.set(member.name, value);
          if (!instance.__fieldOrder.includes(member.name)) instance.__fieldOrder.push(member.name);
          objEnv.define(member.name, value, member.kind === "VarDecl");
        }
      } else if (!["DefDecl"].includes(member.kind)) {
        this.evalSync(member, objEnv, ctx);
      }
    }
    return instance;
  }
  makeFunction(decl, env, self = null) {
    return {
      __fn: true,
      name: decl.name ?? "lambda",
      params: decl.params,
      body: decl.body,
      env,
      self,
      typeParams: decl.typeParams ?? [],
    };
  }
  makeLambda(node, env) {
    return { __fn: true, name: "lambda", params: node.params, body: node.body, env, self: null };
  }
  constructSync(className, args, namedArgs = {}, ctx = null) {
    const useCtx = ctx ?? this.rootCtx();
    const promptId = nextPromptId++;
    const bounce = this.construct(className, args, namedArgs, useCtx, (v) => promptBounce(promptId, v, () => ({ done: true, value: v })), null);
    return this.drive(bounce, promptId);
  }
  construct(className, args, namedArgs, ctx, k, pos) {
    return thunk(() => {
      const info = this.classes.get(className);
      if (!info) throw new PawRuntimeError(`unknown class ${className}`, pos);
      if (info.isObject) {
        const existing = info.env.get(className);
        return k(existing);
      }
      const instance = {
        __class: className,
        fields: new Map(),
        __fieldOrder: [],
        __caseClass: info.isCase,
      };
      const instanceEnv = info.env.child();
      instanceEnv.define("this", instance);
      const params = info.params;
      const bindParams = (index) => {
        if (index >= params.length) return this.initInstance(info, instance, instanceEnv, ctx, k);
        const param = params[index];
        const finish = (value) => {
          instance.fields.set(param.name, value);
          instance.__fieldOrder.push(param.name);
          instanceEnv.define(param.name, value, param.fieldKind === "var");
          return bindParams(index + 1);
        };
        if (Object.prototype.hasOwnProperty.call(namedArgs, param.name)) return finish(namedArgs[param.name]);
        if (index < args.length) return finish(args[index]);
        if (param.defaultValue) return this.eval(param.defaultValue, info.env, ctx, finish);
        throw new PawRuntimeError(`${className} constructor missing argument ${param.name}`, pos);
      };
      return bindParams(0);
    });
  }
  initInstance(info, instance, instanceEnv, ctx, k) {
    const members = [];
    const collect = (classInfo) => {
      for (const parentName of classInfo.parents) {
        const parent = this.classes.get(parentName);
        if (parent) collect(parent);
      }
      members.push(...classInfo.members);
    };
    collect(info);
    for (const member of members) {
      if (member.kind === "DefDecl" && member.body) {
        const fn = this.makeFunction(member, instanceEnv, instance);
        instance.fields.set(member.name, fn);
        instanceEnv.define(member.name, fn);
      }
    }
    const initMembers = members.filter((m) => m.kind !== "DefDecl");
    const step = (index) => {
      if (index >= initMembers.length) return k(instance);
      const member = initMembers[index];
      if (member.kind === "ValDecl" || member.kind === "VarDecl") {
        if (!member.init) return step(index + 1);
        return this.eval(member.init, instanceEnv, ctx, (value) => {
          if (member.name) {
            instance.fields.set(member.name, value);
            if (!instance.__fieldOrder.includes(member.name)) instance.__fieldOrder.push(member.name);
            instanceEnv.define(member.name, value, member.kind === "VarDecl");
          }
          return step(index + 1);
        });
      }
      return this.eval(member, instanceEnv, ctx, () => step(index + 1));
    };
    return step(0);
  }
  lookupMethod(instance, name) {
    if (instance.fields.has(name)) {
      const value = instance.fields.get(name);
      return { found: true, value };
    }
    const info = this.classes.get(instance.__class);
    if (!info) return { found: false };
    const visited = new Set();
    const search = (classInfo) => {
      if (!classInfo || visited.has(classInfo.name)) return null;
      visited.add(classInfo.name);
      for (const member of classInfo.members) {
        if (member.kind === "DefDecl" && member.name === name && member.body) {
          const methodEnv = classInfo.env.child();
          methodEnv.define("this", instance);
          for (const [fieldName, fieldValue] of instance.fields) {
            if (!isFunctionValue(fieldValue)) methodEnv.define(fieldName, fieldValue);
          }
          return this.makeFunction(member, methodEnv, instance);
        }
      }
      for (const parentName of classInfo.parents) {
        const found = search(this.classes.get(parentName));
        if (found) return found;
      }
      return null;
    };
    const method = search(info);
    if (method) return { found: true, value: method };
    return { found: false };
  }
  isInstanceOf(value, className) {
    if (className === "Any") return true;
    if (className === "String") return typeof value === "string";
    if (className === "Int" || className === "Long") return typeof value === "number" && Number.isInteger(value);
    if (className === "Double" || className === "Float") return typeof value === "number";
    if (className === "Boolean") return typeof value === "boolean";
    if (className === "Unit") return value === UNIT;
    if (className === "List" || className === "Seq" || className === "Vector") return isList(value);
    if (className === "Option") return value?.__tag === "Some" || value?.__tag === "None";
    if (className === "Some") return value?.__tag === "Some";
    if (className === "None") return value?.__tag === "None";
    if (className === "Either") return value?.__tag === "Left" || value?.__tag === "Right";
    if (className === "Left") return value?.__tag === "Left";
    if (className === "Right") return value?.__tag === "Right";
    if (!isInstance(value)) return false;
    if (value.__class === className) return true;
    const visited = new Set();
    const stack = [value.__class];
    while (stack.length) {
      const cur = stack.pop();
      if (visited.has(cur)) continue;
      visited.add(cur);
      const info = this.classes.get(cur);
      if (!info) continue;
      for (const parent of info.parents) {
        if (parent === className) return true;
        stack.push(parent);
      }
    }
    return false;
  }
  dispatchThrow(value, ctx, k, pos = null) {
    if (ctx.catches.length) {
      const top = ctx.catches[ctx.catches.length - 1];
      return top.handle(value, k);
    }
    const message = typeof value === "string" ? value : showValue(value);
    throw new PawRuntimeError(`uncaught exception: ${message}`, pos);
  }
  applyValue(fn, args, ctx, k, pos, namedArgs = {}) {
    return thunk(() => {
      if (!fn) throw new PawRuntimeError("attempted to call a missing value", pos);
      if (fn.__native) {
        let result;
        try {
          result = fn.impl(args, this.hostFor(ctx), namedArgs);
        } catch (err) {
          if (err instanceof PawSignal) throw err;
          if (err instanceof PawRuntimeError && ctx.catches.length) {
            return this.dispatchThrow(err.pawMessage, ctx, k, pos);
          }
          throw err;
        }
        return k(result);
      }
      if (fn.__fn) {
        const callEnv = fn.env.child();
        if (fn.self) callEnv.define("this", fn.self);
        const params = fn.params;
        const bind = (index) => {
          if (index >= params.length) {
            const bodyCtx = { ...ctx, returnTop: { k, parent: ctx.returnTop ?? null } };
            return this.eval(fn.body, callEnv, bodyCtx, k);
          }
          const param = params[index];
          const finish = (value) => {
            callEnv.define(param.name, value, false);
            return bind(index + 1);
          };
          if (Object.prototype.hasOwnProperty.call(namedArgs, param.name)) return finish(namedArgs[param.name]);
          if (param.isVarargs) return finish(makeList(args.slice(index)));
          if (index < args.length) return finish(args[index]);
          if (param.defaultValue) return this.eval(param.defaultValue, fn.env, ctx, finish);
          throw new PawRuntimeError(`${fn.name} missing argument ${param.name}`, pos);
        };
        return bind(0);
      }
      if (isInstance(fn)) {
        const applyMethod = this.lookupMethod(fn, "apply");
        if (applyMethod.found) return this.applyValue(applyMethod.value, args, ctx, k, pos, namedArgs);
      }
      if (isList(fn) && args.length === 1 && typeof args[0] === "number") {
        const idx = args[0];
        if (idx < 0 || idx >= fn.items.length) throw new PawRuntimeError(`list index ${idx} out of bounds`, pos);
        return k(fn.items[idx]);
      }
      throw new PawRuntimeError(`value of type ${typeNameOfValue(fn)} is not callable: ${showValue(fn)}`, pos);
    });
  }
  evalArgs(argNodes, env, ctx, k) {
    const values = [];
    const named = {};
    const step = (index) => {
      if (index >= argNodes.length) return k(values, named);
      const arg = argNodes[index];
      return this.eval(arg.value, env, ctx, (value) => {
        if (arg.name) named[arg.name] = value;
        else values.push(value);
        return step(index + 1);
      });
    };
    return step(0);
  }
  eval(node, env, ctx, k) {
    return thunk(() => this.evalInner(node, env, ctx, k));
  }
  evalInner(node, env, ctx, k) {
    switch (node.kind) {
      case "Program": return this.evalItems(node.items, env, ctx, k);
      case "Block": return this.evalItems(node.items, env.child(), ctx, k);
      case "IntLit": case "DoubleLit": case "StringLit": case "CharLit": case "BoolLit":
        return k(node.value);
      case "UnitLit": return k(UNIT);
      case "NullLit": throw new PawRuntimeError("null is forbidden in PawScala; use None", node.pos);
      case "InterpString": return this.evalInterp(node, env, ctx, k);
      case "Ident": return this.evalIdent(node, env, ctx, k);
      case "This": {
        const self = env.get("this");
        if (self === undefined) throw new PawRuntimeError("this outside a class or object", node.pos);
        return k(self);
      }
      case "Super": {
        const self = env.get("this");
        return k(self ?? UNIT);
      }
      case "ImportDecl": return this.evalImport(node, env, ctx, k);
      case "ValDecl": case "VarDecl": return this.evalValVar(node, env, ctx, k);
      case "DefDecl": {
        if (node.body) env.define(node.name, this.makeFunction(node, env, env.get("this") ?? null));
        return k(UNIT);
      }
      case "ClassDecl": case "TraitDecl":
        this.registerClass(node, env);
        return k(UNIT);
      case "ObjectDecl":
        this.registerObject(node, env, ctx);
        return k(UNIT);
      case "EffectDecl":
        this.effects.declare(node.name, node.typeParams, node.ops);
        return k(UNIT);
      case "TypeAlias": return k(UNIT);
      case "Binary": return this.evalBinary(node, env, ctx, k);
      case "Unary": return this.evalUnary(node, env, ctx, k);
      case "Call": return this.evalCall(node, env, ctx, k);
      case "Select": return this.evalSelect(node, env, ctx, k);
      case "ApplyType": return this.eval(node.target, env, ctx, k);
      case "Lambda": return k(this.makeLambda(node, env));
      case "If":
        return this.eval(node.cond, env, ctx, (cond) => {
          if (truthy(cond)) return this.eval(node.thenBranch, env, ctx, k);
          if (node.elseBranch) return this.eval(node.elseBranch, env, ctx, k);
          return k(UNIT);
        });
      case "While": return this.evalWhile(node, env, ctx, k, false);
      case "DoWhile": return this.evalWhile(node, env, ctx, k, true);
      case "ForComp": return this.evalForComp(node, env, ctx, k);
      case "Match": return this.evalMatch(node, env, ctx, k);
      case "Try": return this.evalTry(node, env, ctx, k);
      case "Throw":
        return this.eval(node.expr, env, ctx, (value) => this.dispatchThrow(value, ctx, k, node.pos));
      case "Return": {
        const finish = (value) => {
          const top = ctx.returnTop;
          if (!top) throw new PawRuntimeError("return outside a def", node.pos);
          throw new PawSignal(top.k(value));
        };
        if (!node.expr) return finish(UNIT);
        return this.eval(node.expr, env, ctx, finish);
      }
      case "Break": {
        const top = ctx.loops[ctx.loops.length - 1];
        if (!top) throw new PawRuntimeError("break outside a loop", node.pos);
        throw new PawSignal(top.breakK(UNIT));
      }
      case "Continue": {
        const top = ctx.loops[ctx.loops.length - 1];
        if (!top) throw new PawRuntimeError("continue outside a loop", node.pos);
        throw new PawSignal(top.continueK());
      }
      case "Assign": return this.evalAssign(node, env, ctx, k);
      case "TupleLit": {
        const values = [];
        const step = (index) => {
          if (index >= node.items.length) return k(makeTuple(values));
          return this.eval(node.items[index], env, ctx, (v) => { values.push(v); return step(index + 1); });
        };
        return step(0);
      }
      case "ListLit": {
        const values = [];
        const step = (index) => {
          if (index >= node.items.length) return k(makeList(values));
          return this.eval(node.items[index], env, ctx, (v) => { values.push(v); return step(index + 1); });
        };
        return step(0);
      }
      case "New": return this.eval(node.expr, env, ctx, k);
      case "Perform": return this.evalPerform(node, env, ctx, k);
      case "Handle": return this.evalHandle(node, env, ctx, k);
      default:
        throw new PawRuntimeError(`cannot evaluate node kind ${node.kind}`, node.pos);
    }
  }
  evalInterp(node, env, ctx, k) {
    const parts = node.parts;
    const step = (index, acc) => {
      if (index >= parts.length) return k(acc);
      const part = parts[index];
      if (part.kind === "text") return step(index + 1, acc + part.value);
      return this.eval(part.expr, env, ctx, (value) => step(index + 1, acc + showValue(value)));
    };
    return step(0, "");
  }
  evalIdent(node, env, ctx, k) {
    if (env.has(node.name)) {
      const value = env.get(node.name);
      if (value && value.__lazy) return k(value.impl([], this.hostFor(ctx)));
      return k(value);
    }
    if (this.classes.has(node.name)) {
      const info = this.classes.get(node.name);
      if (info.isObject) return k(info.env.get(node.name));
      return k(nativeFn(node.name, (args, host, namedArgs) => this.constructSync(node.name, args, namedArgs ?? {}, ctx)));
    }
    throw new PawRuntimeError(`unknown name '${node.name}'`, node.pos);
  }
  evalImport(node, env, ctx, k) {
    const root = node.path[0];
    const mod = this.modules[root];
    if (!mod) throw new PawRuntimeError(`unknown module '${root}'`, node.pos);
    if (node.wildcard) {
      for (const [name, value] of mod.members) env.define(name, value);
    } else if (node.names) {
      for (const name of node.names) {
        if (!mod.members.has(name)) throw new PawRuntimeError(`module ${root} has no member ${name}`, node.pos);
        env.define(name, mod.members.get(name));
      }
    } else if (node.path.length > 1) {
      const name = node.path[node.path.length - 1];
      if (!mod.members.has(name)) throw new PawRuntimeError(`module ${root} has no member ${name}`, node.pos);
      env.define(name, mod.members.get(name));
    } else {
      env.define(root, mod);
    }
    return k(UNIT);
  }
  evalValVar(node, env, ctx, k) {
    if (!node.init) {
      if (node.name && !env.hasOwn(node.name)) env.define(node.name, UNIT, node.kind === "VarDecl");
      return k(UNIT);
    }
    if (node.isLazy) {
      let cached;
      let computed = false;
      const lazyValue = Object.assign(nativeFn(node.name ?? "lazy", () => {
        if (!computed) {
          cached = this.evalSync(node.init, env, ctx);
          computed = true;
        }
        return cached;
      }), { __lazy: true });
      if (node.name) env.define(node.name, lazyValue);
      return k(UNIT);
    }
    return this.eval(node.init, env, ctx, (value) => {
      if (node.pattern) {
        const bindings = this.matchPattern(node.pattern, value, env);
        if (!bindings) throw new PawRuntimeError(`pattern match failed in val declaration: ${showValue(value)}`, node.pos);
        for (const [name, bound] of bindings) env.define(name, bound, node.kind === "VarDecl");
      } else if (node.name) {
        env.define(node.name, value, node.kind === "VarDecl");
      }
      return k(UNIT);
    });
  }
  evalBinary(node, env, ctx, k) {
    if (node.op === "&&") {
      return this.eval(node.left, env, ctx, (left) => {
        if (!truthy(left)) return k(false);
        return this.eval(node.right, env, ctx, (right) => k(truthy(right)));
      });
    }
    if (node.op === "||") {
      return this.eval(node.left, env, ctx, (left) => {
        if (truthy(left)) return k(true);
        return this.eval(node.right, env, ctx, (right) => k(truthy(right)));
      });
    }
    if (node.op === "|>") {
      return this.eval(node.left, env, ctx, (left) =>
        this.eval(node.right, env, ctx, (fn) => this.applyValue(fn, [left], ctx, k, node.pos)));
    }
    return this.eval(node.left, env, ctx, (left) =>
      this.eval(node.right, env, ctx, (right) => {
        let result;
        try {
          result = this.applyBinary(node.op, left, right, node.pos, node.inferredType?.name);
        } catch (err) {
          if (err instanceof PawRuntimeError && ctx.catches.length) return this.dispatchThrow(err.pawMessage, ctx, k, node.pos);
          throw err;
        }
        return k(result);
      }));
  }
  applyBinary(op, left, right, pos, resultTypeName = null) {
    switch (op) {
      case "==": return deepEqual(left, right);
      case "!=": return !deepEqual(left, right);
      case "<": return compareValues(left, right) < 0;
      case ">": return compareValues(left, right) > 0;
      case "<=": return compareValues(left, right) <= 0;
      case ">=": return compareValues(left, right) >= 0;
      case "->": return makeTuple([left, right]);
      case "::":
        if (isList(right)) return makeList([left, ...right.items]);
        throw new PawRuntimeError(":: needs a List on the right", pos);
      case "++":
        if (isList(left) && isList(right)) return makeList([...left.items, ...right.items]);
        if (typeof left === "string" || typeof right === "string") return showValue(left) + showValue(right);
        if (isList(left)) return makeList([...left.items, right]);
        throw new PawRuntimeError(`++ not defined for ${typeNameOfValue(left)} and ${typeNameOfValue(right)}`, pos);
      case "+":
        if (typeof left === "string" || typeof right === "string") return showValue(left) + showValue(right);
        if (isList(left) && isList(right)) return makeList([...left.items, ...right.items]);
        return left + right;
      case "-": return left - right;
      case "*":
        if (typeof left === "string" && typeof right === "number") return left.repeat(right);
        return left * right;
      case "/":
        if (right === 0) throw new PawRuntimeError("division by zero", pos);
        if (resultTypeName === "Double" || resultTypeName === "Float") return left / right;
        if (Number.isInteger(left) && Number.isInteger(right)) return Math.trunc(left / right);
        return left / right;
      case "%":
        if (right === 0) throw new PawRuntimeError("modulo by zero", pos);
        return left % right;
      default:
        throw new PawRuntimeError(`unknown operator ${op}`, pos);
    }
  }
  evalUnary(node, env, ctx, k) {
    return this.eval(node.expr, env, ctx, (value) => {
      if (node.op === "!") return k(!truthy(value));
      if (node.op === "-") return k(-value);
      if (node.op === "+") return k(+value);
      if (node.op === "~") return k(~value);
      throw new PawRuntimeError(`unknown unary operator ${node.op}`, node.pos);
    });
  }
  evalSelect(node, env, ctx, k) {
    if (node.target.kind === "Ident" && this.classes.has(node.target.name) && !env.has(node.target.name)) {
      const info = this.classes.get(node.target.name);
      if (info.isObject) {
        const instance = info.env.get(node.target.name);
        return k(this.selectMember(instance, node.name, node.pos));
      }
    }
    if (node.target.kind === "Super") {
      const self = env.get("this");
      if (!self) throw new PawRuntimeError("super outside a class", node.pos);
      return k(this.selectMember(self, node.name, node.pos));
    }
    return this.eval(node.target, env, ctx, (target) => {
      return k(this.selectMember(target, node.name, node.pos));
    });
  }
  selectMember(target, name, pos) {
    const clean = name.endsWith("?") ? name.slice(0, -1) : name;
    if (isModuleValue(target)) {
      if (target.members.has(clean)) return target.members.get(clean);
      if (target.members.has(name)) return target.members.get(name);
      throw new PawRuntimeError(`module ${target.name} has no member ${name}`, pos);
    }
    if (isInstance(target)) {
      const found = this.lookupMethod(target, clean);
      if (found.found) return found.value;
      if (clean === "toString") return showValue(target);
      if (clean === "hashCode") return showValue(target).length;
      if (clean === "getClass") return target.__class;
      const prop = builtinProperty(target, clean);
      if (prop.found) return prop.value;
      throw new PawRuntimeError(`${target.__class} has no member ${name}`, pos);
    }
    const prop = builtinProperty(target, clean);
    if (prop.found) return prop.value;
    const host = this.hostFor(this.rootCtx());
    return nativeFn(clean, (args, callHost) => {
      const result = callBuiltinMethod(target, clean, args, callHost);
      if (!result.found) throw new PawRuntimeError(`${typeNameOfValue(target)} has no method ${name}`, pos);
      return result.value;
    });
  }
  evalCall(node, env, ctx, k) {
    if (node.callee.kind === "Select") {
      return this.eval(node.callee.target, env, ctx, (target) => {
        const name = node.callee.name;
        const clean = name.endsWith("?") ? name.slice(0, -1) : name;
        if (isInstance(target)) {
          const found = this.lookupMethod(target, clean);
          if (found.found) {
            if (clean === "copy" && target.__caseClass && !isFunctionValue(found.value)) return k(found.value);
            return this.evalArgs(node.args, env, ctx, (values, named) => {
              if (clean === "copy" && target.__caseClass && !this.classes.get(target.__class)?.members.some((m) => m.kind === "DefDecl" && m.name === "copy")) {
                return this.copyCaseClass(target, values, named, ctx, k, node.pos);
              }
              return this.applyValue(found.value, values, ctx, k, node.pos, named);
            });
          }
          if (clean === "copy" && target.__caseClass) {
            return this.evalArgs(node.args, env, ctx, (values, named) => this.copyCaseClass(target, values, named, ctx, k, node.pos));
          }
          if (clean === "toString") return k(showValue(target));
          if (clean === "equals") {
            return this.evalArgs(node.args, env, ctx, (values) => k(deepEqual(target, values[0])));
          }
        }
        if (isModuleValue(target)) {
          const member = target.members.get(clean);
          if (!member) throw new PawRuntimeError(`module ${target.name} has no member ${name}`, node.pos);
          return this.evalArgs(node.args, env, ctx, (values, named) => this.applyValue(member, values, ctx, k, node.pos, named));
        }
        return this.evalArgs(node.args, env, ctx, (values) => {
          let result;
          try {
            result = callBuiltinMethod(target, clean, values, this.hostFor(ctx));
          } catch (err) {
            if (err instanceof PawRuntimeError && ctx.catches.length) return this.dispatchThrow(err.pawMessage, ctx, k, node.pos);
            throw err;
          }
          if (!result.found) {
            if (isInstance(target)) throw new PawRuntimeError(`${target.__class} has no method ${name}`, node.pos);
            throw new PawRuntimeError(`${typeNameOfValue(target)} has no method ${name}`, node.pos);
          }
          return k(result.value);
        });
      });
    }
    if (node.callee.kind === "Ident" && this.classes.has(node.callee.name)) {
      const info = this.classes.get(node.callee.name);
      if (!info.isObject) {
        return this.evalArgs(node.args, env, ctx, (values, named) =>
          this.construct(node.callee.name, values, named, ctx, k, node.pos));
      }
    }
    return this.eval(node.callee, env, ctx, (fn) =>
      this.evalArgs(node.args, env, ctx, (values, named) => this.applyValue(fn, values, ctx, k, node.pos, named)));
  }
  copyCaseClass(instance, values, named, ctx, k, pos) {
    const info = this.classes.get(instance.__class);
    const args = info.params.map((param, i) => {
      if (Object.prototype.hasOwnProperty.call(named, param.name)) return named[param.name];
      if (i < values.length) return values[i];
      return instance.fields.get(param.name);
    });
    return this.construct(instance.__class, args, {}, ctx, k, pos);
  }
  evalWhile(node, env, ctx, k, doFirst) {
    let first = doFirst;
    const loop = () => {
      const runBody = () => {
        const bodyCtx = { ...ctx, loops: [...ctx.loops, { breakK: k, continueK: () => loop() }] };
        return this.eval(node.body, env, bodyCtx, () => loop());
      };
      if (first) {
        first = false;
        return runBody();
      }
      return this.eval(node.cond, env, ctx, (cond) => {
        if (!truthy(cond)) return k(UNIT);
        return runBody();
      });
    };
    return loop();
  }
  collectionItems(value, pos) {
    if (isList(value)) return value.items;
    if (typeof value === "string") return [...value];
    if (value?.__tag === "Some") return [value.fields[0]];
    if (value?.__tag === "None") return [];
    if (value?.__tag === "Set") return [...value.map.values()];
    if (value?.__tag === "Map") return [...value.map.values()].map((e) => makeTuple([e.key, e.value]));
    throw new PawRuntimeError(`for-comprehension needs a collection, got ${typeNameOfValue(value)}`, pos);
  }
  evalForComp(node, env, ctx, k) {
    const results = [];
    const generators = node.generators;
    const runFrom = (genIndex, currentEnv) => {
      if (genIndex >= generators.length) {
        if (node.yieldBody) {
          return this.eval(node.yieldBody, currentEnv, ctx, (value) => {
            results.push(value);
            return k(makeList(results));
          });
        }
        return this.eval(node.body, currentEnv, ctx, () => k(UNIT));
      }
      const gen = generators[genIndex];
      if (gen.kind === "guard") {
        return this.eval(gen.expr, currentEnv, ctx, (cond) => {
          if (!truthy(cond)) {
            if (node.yieldBody) return k(makeList(results));
            return k(UNIT);
          }
          return runFrom(genIndex + 1, currentEnv);
        });
      }
      if (gen.kind === "val") {
        return this.eval(gen.expr, currentEnv, ctx, (value) => {
          const bindings = this.matchPattern(gen.pattern, value, currentEnv);
          if (!bindings) return k(node.yieldBody ? makeList(results) : UNIT);
          const child = currentEnv.child();
          for (const [name, bound] of bindings) child.define(name, bound);
          return runFrom(genIndex + 1, child);
        });
      }
      return this.eval(gen.expr, currentEnv, ctx, (collection) => {
        const items = this.collectionItems(collection, gen.pos);
        const iterate = (itemIndex) => {
          if (itemIndex >= items.length) {
            return k(node.yieldBody ? makeList(results) : UNIT);
          }
          const bindings = this.matchPattern(gen.pattern, items[itemIndex], currentEnv);
          if (!bindings) return iterate(itemIndex + 1);
          const child = currentEnv.child();
          for (const [name, bound] of bindings) child.define(name, bound);
          const isLastGen = genIndex === generators.length - 1;
          if (isLastGen && node.yieldBody) {
            return this.eval(node.yieldBody, child, ctx, (value) => {
              results.push(value);
              return iterate(itemIndex + 1);
            });
          }
          if (isLastGen && node.body) {
            return this.eval(node.body, child, ctx, () => iterate(itemIndex + 1));
          }
          return this.runForNested(genIndex + 1, child, results, node, ctx, () => iterate(itemIndex + 1));
        };
        return iterate(0);
      });
    };
    return runFrom(0, env);
  }
  runForNested(genIndex, env, results, node, ctx, done) {
    const generators = node.generators;
    if (genIndex >= generators.length) {
      if (node.yieldBody) {
        return this.eval(node.yieldBody, env, ctx, (value) => {
          results.push(value);
          return done();
        });
      }
      return this.eval(node.body, env, ctx, () => done());
    }
    const gen = generators[genIndex];
    if (gen.kind === "guard") {
      return this.eval(gen.expr, env, ctx, (cond) => {
        if (!truthy(cond)) return done();
        return this.runForNested(genIndex + 1, env, results, node, ctx, done);
      });
    }
    if (gen.kind === "val") {
      return this.eval(gen.expr, env, ctx, (value) => {
        const bindings = this.matchPattern(gen.pattern, value, env);
        if (!bindings) return done();
        const child = env.child();
        for (const [name, bound] of bindings) child.define(name, bound);
        return this.runForNested(genIndex + 1, child, results, node, ctx, done);
      });
    }
    return this.eval(gen.expr, env, ctx, (collection) => {
      const items = this.collectionItems(collection, gen.pos);
      const iterate = (itemIndex) => {
        if (itemIndex >= items.length) return done();
        const bindings = this.matchPattern(gen.pattern, items[itemIndex], env);
        if (!bindings) return iterate(itemIndex + 1);
        const child = env.child();
        for (const [name, bound] of bindings) child.define(name, bound);
        return this.runForNested(genIndex + 1, child, results, node, ctx, () => iterate(itemIndex + 1));
      };
      return iterate(0);
    });
  }
  matchPattern(pattern, value, env) {
    const bindings = new Map();
    const ok = this.matchInto(pattern, value, bindings, env);
    return ok ? bindings : null;
  }
  matchInto(pattern, value, bindings, env) {
    switch (pattern.kind) {
      case "PatternWildcard": return true;
      case "PatternVar": {
        if (/^[A-Z]/.test(pattern.name)) return this.matchCtor(pattern.name, [], value, bindings, env);
        bindings.set(pattern.name, value);
        return true;
      }
      case "PatternLit":
        if (pattern.unit) return value === UNIT;
        return deepEqual(pattern.value, value);
      case "PatternTuple": {
        if (!isTuple(value) || value.items.length !== pattern.items.length) return false;
        return pattern.items.every((p, i) => this.matchInto(p, value.items[i], bindings, env));
      }
      case "PatternCons": {
        if (!isList(value) || value.items.length === 0) return false;
        return this.matchInto(pattern.head, value.items[0], bindings, env) &&
          this.matchInto(pattern.tail, makeList(value.items.slice(1)), bindings, env);
      }
      case "PatternAlt": {
        for (const option of pattern.options) {
          const trial = new Map(bindings);
          if (this.matchInto(option, value, trial, env)) {
            for (const [k2, v] of trial) bindings.set(k2, v);
            return true;
          }
        }
        return false;
      }
      case "PatternTyped": {
        if (pattern.type && !this.isInstanceOf(value, pattern.type.name ?? "Any")) return false;
        if (pattern.name) bindings.set(pattern.name, value);
        if (pattern.inner) return this.matchInto(pattern.inner, value, bindings, env);
        return true;
      }
      case "PatternCtor":
        return this.matchCtor(pattern.name, pattern.args, value, bindings, env);
      default:
        return false;
    }
  }
  matchCtor(name, args, value, bindings, env) {
    if (name === "Some") {
      return value?.__tag === "Some" && (args.length === 0 || this.matchInto(args[0], value.fields[0], bindings, env));
    }
    if (name === "None") return value?.__tag === "None";
    if (name === "Left") {
      return value?.__tag === "Left" && (args.length === 0 || this.matchInto(args[0], value.fields[0], bindings, env));
    }
    if (name === "Right") {
      return value?.__tag === "Right" && (args.length === 0 || this.matchInto(args[0], value.fields[0], bindings, env));
    }
    if (name === "Nil") return isList(value) && value.items.length === 0;
    if (name === "List") {
      if (!isList(value) || value.items.length !== args.length) return false;
      return args.every((p, i) => this.matchInto(p, value.items[i], bindings, env));
    }
    if (name === "Tuple2" || name === "Pair") {
      if (!isTuple(value) || value.items.length !== args.length) return false;
      return args.every((p, i) => this.matchInto(p, value.items[i], bindings, env));
    }
    if (isInstance(value)) {
      if (!this.isInstanceOf(value, name)) return false;
      const info = this.classes.get(value.__class);
      const fieldNames = info?.params?.length ? info.params.map((p) => p.name) : value.__fieldOrder;
      if (args.length > fieldNames.length) return false;
      return args.every((p, i) => this.matchInto(p, value.fields.get(fieldNames[i]), bindings, env));
    }
    if (env && env.has(name)) {
      return deepEqual(env.get(name), value);
    }
    return false;
  }
  evalMatch(node, env, ctx, k) {
    return this.eval(node.scrutinee, env, ctx, (value) => {
      const tryCase = (index) => {
        if (index >= node.cases.length) {
          throw new PawRuntimeError(`match error: no case matched ${showValue(value)}`, node.pos);
        }
        const clause = node.cases[index];
        const bindings = this.matchPattern(clause.pattern, value, env);
        if (!bindings) return tryCase(index + 1);
        const caseEnv = env.child();
        for (const [name, bound] of bindings) caseEnv.define(name, bound);
        if (clause.guard) {
          return this.eval(clause.guard, caseEnv, ctx, (guardValue) => {
            if (!truthy(guardValue)) return tryCase(index + 1);
            return this.eval(clause.body, caseEnv, ctx, k);
          });
        }
        return this.eval(clause.body, caseEnv, ctx, k);
      };
      return tryCase(0);
    });
  }
  evalTry(node, env, ctx, k) {
    const tryCtx = {
      ...ctx,
      catches: [...ctx.catches, {
        handle: (thrown, continuationK) => {
          const tryCase = (index) => {
            if (index >= node.catchCases.length) {
              const outerCtx = { ...ctx };
              return this.dispatchThrow(thrown, outerCtx, continuationK, node.pos);
            }
            const clause = node.catchCases[index];
            const bindings = this.matchPattern(clause.pattern, thrown, env);
            if (!bindings) return tryCase(index + 1);
            const caseEnv = env.child();
            for (const [name, bound] of bindings) caseEnv.define(name, bound);
            const runBody = () => {
              if (node.finallyBody) {
                return this.eval(clause.body, caseEnv, ctx, (value) =>
                  this.eval(node.finallyBody, env, ctx, () => continuationK(value)));
              }
              return this.eval(clause.body, caseEnv, ctx, continuationK);
            };
            if (clause.guard) {
              return this.eval(clause.guard, caseEnv, ctx, (g) => truthy(g) ? runBody() : tryCase(index + 1));
            }
            return runBody();
          };
          return tryCase(0);
        },
      }],
    };
    if (node.finallyBody) {
      return this.eval(node.body, env, tryCtx, (value) =>
        this.eval(node.finallyBody, env, ctx, () => k(value)));
    }
    return this.eval(node.body, env, tryCtx, k);
  }
  evalAssign(node, env, ctx, k) {
    return this.eval(node.value, env, ctx, (value) => {
      if (node.target.kind === "Ident") {
        const owner = env.lookupEnv(node.target.name);
        if (!owner) throw new PawRuntimeError(`unknown name '${node.target.name}' in assignment`, node.pos);
        if (!owner.mutable.has(node.target.name)) {
          throw new PawRuntimeError(`cannot reassign val ${node.target.name}`, node.pos);
        }
        owner.vars.set(node.target.name, value);
        const self = env.get("this");
        if (isInstance(self) && self.fields.has(node.target.name) && !isFunctionValue(self.fields.get(node.target.name))) {
          self.fields.set(node.target.name, value);
        }
        return k(UNIT);
      }
      if (node.target.kind === "Select") {
        return this.eval(node.target.target, env, ctx, (target) => {
          if (!isInstance(target)) throw new PawRuntimeError("field assignment needs an object", node.pos);
          target.fields.set(node.target.name, value);
          if (!target.__fieldOrder.includes(node.target.name)) target.__fieldOrder.push(node.target.name);
          return k(UNIT);
        });
      }
      throw new PawRuntimeError("invalid assignment target", node.pos);
    });
  }
  evalPerform(node, env, ctx, k) {
    return this.evalArgs(node.args, env, ctx, (values) => {
      let effect = node.effect;
      if (!effect) {
        const found = this.effects.findEffectForOp(node.op);
        if (found.length === 1) effect = found[0];
        else throw new PawRuntimeError(`perform ${node.op} needs an effect name`, node.pos);
      }
      let handlerIndex = -1;
      for (let i = ctx.handlers.length - 1; i >= 0; i--) {
        if (ctx.handlers[i].effect === effect) { handlerIndex = i; break; }
      }
      if (handlerIndex < 0) {
        throw new PawRuntimeError(`unhandled effect ${effect}.${node.op}: wrap the computation in handle ... with a ${effect} handler`, node.pos);
      }
      const handler = ctx.handlers[handlerIndex];
      const resume = (resumeValue) => this.drive(k(resumeValue), handler.promptId);
      if (handler.nativeOps) {
        const op = handler.nativeOps[node.op];
        if (!op) throw new PawRuntimeError(`handler for ${effect} has no operation ${node.op}`, node.pos);
        const result = op(values, resume, this.hostFor(handler.ctxOutside));
        return promptBounce(handler.promptId, result, () => handler.kOut(result));
      }
      const clause = handler.clauses.find((c) => !c.isReturn && c.op === node.op && (!c.effect || c.effect === effect));
      if (!clause) throw new PawRuntimeError(`handler for ${effect} has no clause for ${node.op}`, node.pos);
      const clauseEnv = handler.env.child();
      clause.params.forEach((param, i) => {
        if (param !== "_") clauseEnv.define(param, values[i] ?? UNIT);
      });
      clauseEnv.define("resume", nativeFn("resume", ([v]) => resume(v ?? UNIT)));
      const kClause = (result) => promptBounce(handler.promptId, result, () => handler.kOut(result));
      return this.eval(clause.body, clauseEnv, handler.ctxOutside, kClause);
    });
  }
  evalHandle(node, env, ctx, k) {
    const startWith = (handlerValue) => {
      const promptId = nextPromptId++;
      let effect;
      let nativeOps = null;
      let clauses = null;
      let returnClause = null;
      let nativeReturn = null;
      if (node.clauses) {
        clauses = node.clauses;
        returnClause = clauses.find((c) => c.isReturn) ?? null;
        const first = clauses.find((c) => !c.isReturn && c.effect);
        effect = first?.effect;
        if (!effect) throw new PawRuntimeError("handler clauses must name an effect, e.g. case State.get() => ...", node.pos);
      } else {
        if (!isHandlerValue(handlerValue)) {
          throw new PawRuntimeError(`handle ... with needs a handler value, got ${typeNameOfValue(handlerValue)}`, node.pos);
        }
        effect = handlerValue.effect;
        nativeOps = handlerValue.ops;
        nativeReturn = handlerValue.returnFn;
      }
      const handler = {
        effect,
        promptId,
        nativeOps,
        clauses,
        env,
        ctxOutside: ctx,
        kOut: k,
      };
      const bodyCtx = { ...ctx, handlers: [...ctx.handlers, handler] };
      const kBody = (value) => {
        if (returnClause) {
          const returnEnv = env.child();
          const bindName = returnClause.params[0];
          if (bindName && bindName !== "_") returnEnv.define(bindName, value);
          return this.eval(returnClause.body, returnEnv, ctx, (returned) =>
            promptBounce(promptId, returned, () => k(returned)));
        }
        const returned = nativeReturn ? nativeReturn(value) : value;
        return promptBounce(promptId, returned, () => k(returned));
      };
      return this.eval(node.body, env, bodyCtx, kBody);
    };
    if (node.clauses) return startWith(null);
    return this.eval(node.handlerExpr, env, ctx, (handlerValue) => startWith(handlerValue));
  }
}
export function createInterpreter(options = {}) {
  return new Interpreter(options);
}
