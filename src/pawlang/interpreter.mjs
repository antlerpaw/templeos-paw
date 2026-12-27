// PawLang interpreter — tree-walking, closures, host hooks, real modules.
//   runPawLang(source, host)      -> { value, output, exports }
//   const interp = createInterpreter(host);
//   interp.eval(source)           -> { value, output, exports } (keeps env)
//   interp.exports()              -> live exports object of the main module
//   interp.callValue(fn, args)    -> call a PawLang/native/JS function value
//                                    from the host (on_key / on_tick callbacks)
// Errors are PawError with a 1-based .line.
//
// Modules: host.loadModule(name) -> source string | null/undefined (sync).
// Each module runs once per interpreter (cached by name) in its own env
// holding the stdlib + host.globals; its exports are live bindings, so a
// namespace object and named imports see later assignments in the module.
// Import cycles do not hang: a module still loading hands out its partial
// exports (export names are pre-registered, export fn declarations are
// hoisted, not-yet-initialised export lets read as none until they run).
// A missing module (loadModule returns null/undefined, or a named/namespace
// import with no loadModule at all) is a PawError naming the module. The one
// legacy exception: a bare `import "oracle"` with no host.loadModule stays
// the old no-op, so pre-module .paw files keep running headless.
import { parse } from "./parser.mjs";
import { PawError } from "./lexer.mjs";
import {
  createStdlib, formatValue, truthy, deepEqual, typeName, isNative, isPawFn, native,
} from "./stdlib.mjs";

class ReturnSignal { constructor(value) { this.value = value; } }
class BreakSignal {}
class ContinueSignal {}
class ThrowSignal { constructor(value) { this.value = value; } }

class Env {
  constructor(parent = null) { this.vars = new Map(); this.parent = parent; }
  define(name, value, isConst = false) {
    this.vars.set(name, { value, isConst });
    return value;
  }
  // live binding (named imports): reads through to the exporting module,
  // and cannot be assigned to, like a const
  defineGetter(name, getter) {
    const slot = { isConst: true };
    Object.defineProperty(slot, "value", { get: getter, enumerable: true });
    this.vars.set(name, slot);
    return getter();
  }
  find(name) {
    for (let e = this; e; e = e.parent) if (e.vars.has(name)) return e;
    return null;
  }
  get(name, line) {
    const e = this.find(name);
    if (!e) throw new PawError(`undefined variable '${name}'`, line);
    return e.vars.get(name).value;
  }
  // assignment: nearest existing binding, otherwise a fresh one here
  // (pawlang/*.paw assigns undeclared locals like `doc = {...}`)
  set(name, value, line) {
    const e = this.find(name) ?? this;
    const slot = e.vars.get(name);
    if (slot?.isConst) throw new PawError(`cannot assign to const '${name}'`, line);
    e.vars.set(name, { value, isConst: false });
    return value;
  }
}

// host.globals values cross into PawLang: plain JS functions become
// callable natives (bound to their owner object for methods), plain
// objects/arrays are copied with their functions wrapped the same way.
// PawLang/native values and class instances pass through untouched.
function wrapHostValue(value, owner = null, seen = new WeakMap()) {
  if (typeof value === "function") {
    return native(value.name || "host", [], (args, named) =>
      value.apply(owner, [...args,
        ...(Object.keys(named).length ? [named] : [])]) ?? null);
  }
  if (!value || typeof value !== "object" || isNative(value) || isPawFn(value)) {
    return value ?? null;
  }
  const proto = Object.getPrototypeOf(value);
  if (!Array.isArray(value) && proto !== Object.prototype && proto !== null) return value;
  if (seen.has(value)) return seen.get(value);
  const out = Array.isArray(value) ? [] : {};
  seen.set(value, out);
  for (const [k, v] of Object.entries(value)) out[k] = wrapHostValue(v, value, seen);
  return out;
}

export class Interpreter {
  constructor(host = {}) {
    this.host = host ?? {};
    this.output = [];
    this.maxSteps = this.host.maxSteps ?? 5_000_000;
    this.maxDepth = this.host.maxDepth ?? 250; // JS stack gives out not far past this
    this.maxModuleDepth = this.host.maxModuleDepth ?? 100;
    this.steps = 0;
    this.depth = 0;
    this.moduleDepth = 0;
    this.modules = new Map(); // name -> module record (the cache)
    // one stdlib instance shared by the main module and every imported
    // module (same rng/oracle/settings); each module env still gets its
    // own bindings, so reassigning a name inside a module stays local
    this.stdlib = createStdlib(this.host, this.output);
    this.hostGlobals = {};
    for (const [name, value] of Object.entries(this.host.globals ?? {})) {
      this.hostGlobals[name] = wrapHostValue(value);
    }
    this.globals = this.freshModuleEnv();
    this.mainModule = {
      name: "<main>", env: this.globals, exports: {}, state: "loaded",
    };
    this.currentModule = this.mainModule;
  }

  // a module's own env: stdlib + host globals, nothing from other modules
  freshModuleEnv() {
    const env = new Env();
    for (const [name, value] of Object.entries(this.stdlib)) env.define(name, value);
    for (const [name, value] of Object.entries(this.hostGlobals)) env.define(name, value);
    return env;
  }

  eval(source) {
    const program = parse(source);
    const before = this.output.length;
    this.steps = 0;
    const prevModule = this.currentModule;
    this.currentModule = this.mainModule;
    this.prepareExports(this.mainModule, program.body);
    let value = null;
    try {
      value = this.execBlock(program.body, this.globals, false);
    } catch (e) {
      if (e instanceof ReturnSignal) value = e.value;
      else if (e instanceof BreakSignal || e instanceof ContinueSignal) {
        throw new PawError(`'${e instanceof BreakSignal ? "break" : "continue"}' outside a loop`);
      } else if (e instanceof ThrowSignal) {
        throw new PawError(`uncaught throw: ${formatValue(e.value)}`);
      } else throw e;
    } finally {
      this.currentModule = prevModule;
    }
    return { value, output: this.output.slice(before), exports: this.mainModule.exports };
  }

  // live exports object of the main module ({} when it exported nothing)
  exports() { return this.mainModule.exports; }

  // Host entry point for PawLang callbacks (on_key, on_tick, ...):
  //   interp.callValue(interp.exports().on_key, ["left"])
  // Accepts a PawLang fn, a stdlib native, or a plain JS function.
  // Returns the call's value (none becomes null). A fresh step budget is
  // granted when called from outside PawLang execution, so a per-frame
  // callback never accumulates steps towards the limit.
  callValue(fnValue, args = [], named = {}) {
    if (!Array.isArray(args)) throw new PawError("callValue expects an args array");
    if (this.depth === 0) this.steps = 0;
    try {
      return this.invoke(fnValue, args, named ?? {}, fnValue?.name || "callback", null);
    } catch (e) {
      if (e instanceof ThrowSignal) {
        throw new PawError(`uncaught throw: ${formatValue(e.value)}`);
      }
      throw e;
    }
  }

  step(line) {
    if (++this.steps > this.maxSteps) {
      throw new PawError(`step limit exceeded (${this.maxSteps}) — infinite loop?`, line);
    }
  }

  // returns the value of the last expression statement (REPL flavour)
  execBlock(body, env, scoped = true) {
    const scope = scoped ? new Env(env) : env;
    let value = null;
    for (const stmt of body) value = this.exec(stmt, scope);
    return value;
  }

  exec(node, env) {
    this.step(node.line);
    switch (node.kind) {
      case "noop": return null;
      case "block": return this.execBlock(node.body, env);
      case "exprStmt": return this.evaluate(node.expr, env);
      case "decl": {
        let value = null;
        for (const d of node.decls) {
          value = d.init ? this.evaluate(d.init, env) : null;
          env.define(d.name, value, node.declKind === "const");
        }
        return value;
      }
      case "fnDecl": {
        const fn = this.makeFn(node, env);
        env.define(node.name, fn);
        return fn;
      }
      case "if":
        if (truthy(this.evaluate(node.cond, env))) return this.execBlock(node.then.body, env);
        if (node.els) return this.execBlock(node.els.body, env);
        return null;
      case "ifLet": {
        const value = this.evaluate(node.cond, env);
        if (truthy(value)) {
          const scope = new Env(env);
          scope.define(node.name, value);
          return this.execBlock(node.then.body, scope);
        }
        if (node.els) return this.execBlock(node.els.body, env);
        return null;
      }
      case "while": {
        let value = null;
        while (truthy(this.evaluate(node.cond, env))) {
          try { value = this.execBlock(node.body.body, env); }
          catch (e) {
            if (e instanceof BreakSignal) break;
            if (e instanceof ContinueSignal) continue;
            throw e;
          }
          this.step(node.line);
        }
        return value;
      }
      case "loop": {
        let value = null;
        for (;;) {
          try { value = this.execBlock(node.body.body, env); }
          catch (e) {
            if (e instanceof BreakSignal) break;
            if (e instanceof ContinueSignal) { this.step(node.line); continue; }
            throw e;
          }
          this.step(node.line);
        }
        return value;
      }
      case "for": {
        const scope = new Env(env);
        if (node.init) this.exec(node.init, scope);
        let value = null;
        while (!node.cond || truthy(this.evaluate(node.cond, scope))) {
          try { value = this.execBlock(node.body.body, scope); }
          catch (e) {
            if (e instanceof BreakSignal) break;
            if (!(e instanceof ContinueSignal)) throw e;
          }
          if (node.step) this.evaluate(node.step, scope);
          this.step(node.line);
        }
        return value;
      }
      case "forIn": {
        const iterable = this.evaluate(node.iterable, env);
        let items;
        if (Array.isArray(iterable) || typeof iterable === "string") items = [...iterable];
        else if (iterable && typeof iterable === "object") items = Object.keys(iterable);
        else throw new PawError(`for-in needs an array, string or object, got ${typeName(iterable)}`, node.line);
        let value = null;
        for (const item of items) {
          const scope = new Env(env);
          scope.define(node.name, item);
          try { value = this.execBlock(node.body.body, scope); }
          catch (e) {
            if (e instanceof BreakSignal) break;
            if (e instanceof ContinueSignal) continue;
            throw e;
          }
          this.step(node.line);
        }
        return value;
      }
      case "import": return this.execImport(node, env);
      case "exportDecl": {
        const value = this.exec(node.decl, env);
        const record = this.currentModule;
        if (node.decl.kind === "fnDecl") {
          this.defineExport(record, node.decl.name, node.decl.name, env);
        } else {
          for (const d of node.decl.decls) this.defineExport(record, d.name, d.name, env);
        }
        return value;
      }
      case "exportList": {
        const record = this.currentModule;
        if (node.source !== null) {
          const other = this.loadModule(node.source, node.line);
          for (const { local, exported } of node.names) {
            this.checkExport(other, local, node.line);
            this.defineExportFrom(record, exported, other, local);
          }
        } else {
          for (const { local, exported } of node.names) {
            this.defineExport(record, exported, local, env);
          }
        }
        return null;
      }
      case "exportAll": {
        const record = this.currentModule;
        const other = this.loadModule(node.source, node.line);
        for (const name of Object.keys(other.exports)) {
          if (name !== "default") this.defineExportFrom(record, name, other, name);
        }
        return null;
      }
      case "exportDefault": {
        const value = this.evaluate(node.expr, env);
        const record = this.currentModule;
        record.env.define("*default*", value);
        this.defineExport(record, "default", "*default*");
        return value;
      }
      case "throw": throw new ThrowSignal(this.evaluate(node.expr, env));
      case "try": return this.execTry(node, env);
      case "match": return this.execMatch(node, env);
      case "return":
        throw new ReturnSignal(node.value ? this.evaluate(node.value, env) : null);
      case "break": throw new BreakSignal();
      case "continue": throw new ContinueSignal();
      default: throw new PawError(`unknown statement '${node.kind}'`, node.line);
    }
  }

  // ---- modules ----

  // Register a live export: exports[name] reads (and, for a let/var,
  // writes) the module's own binding, so later assignments are visible
  // to importers. Reading before the declaration ran gives none, which
  // is what makes import cycles survivable.
  defineExport(record, exported, local, env = record.env) {
    record.exportLocals ??= new Map();
    const prev = record.exportLocals.get(exported);
    if (prev && prev.env === env && prev.local === local) return;
    record.exportLocals.set(exported, { env, local });
    Object.defineProperty(record.exports, exported, {
      enumerable: true,
      configurable: true,
      get: () => env.vars.get(local)?.value ?? null,
      set: (value) => { env.set(local, value, null); },
    });
  }

  defineExportFrom(record, exported, other, imported) {
    record.exportLocals ??= new Map();
    record.exportLocals.set(exported, { env: null, local: imported });
    Object.defineProperty(record.exports, exported, {
      enumerable: true,
      configurable: true,
      get: () => other.exports[imported] ?? null,
      set: (value) => { other.exports[imported] = value; },
    });
  }

  // Pre-register every top-level export name and hoist export fn
  // declarations before the module body runs, so a cyclic importer
  // already sees the names (and can call the functions).
  prepareExports(record, body) {
    for (const stmt of body) {
      if (stmt.kind === "exportDecl") {
        if (stmt.decl.kind === "fnDecl") {
          this.defineExport(record, stmt.decl.name, stmt.decl.name);
          if (!record.env.vars.has(stmt.decl.name)) {
            record.env.define(stmt.decl.name, this.makeFn(stmt.decl, record.env));
          }
        } else {
          for (const d of stmt.decl.decls) this.defineExport(record, d.name, d.name);
        }
      } else if (stmt.kind === "exportList" && stmt.source === null) {
        for (const { local, exported } of stmt.names) {
          this.defineExport(record, exported, local);
        }
      } else if (stmt.kind === "exportDefault") {
        this.defineExport(record, "default", "*default*");
      }
    }
  }

  makeFn(node, env) {
    return {
      __pawFn: true, name: node.name ?? null, params: node.params,
      body: node.body, env, module: this.currentModule,
    };
  }

  checkExport(record, name, line) {
    // a still-loading module (import cycle) may declare the export
    // further down; the live binding picks it up when it does
    if (record.state === "loaded" && !(name in record.exports)) {
      throw new PawError(`module '${record.name}' does not export '${name}'`, line);
    }
  }

  // Load (once, cached) and run a module; returns its record. A module
  // that is already loading is returned as-is with partial exports —
  // that is the cycle case, and it never recurses.
  loadModule(name, line) {
    const cached = this.modules.get(name);
    if (cached) return cached;
    if (typeof this.host.loadModule !== "function") {
      throw new PawError(
        `cannot import module '${name}': host.loadModule is not provided`, line);
    }
    if (this.moduleDepth >= this.maxModuleDepth) {
      throw new PawError(
        `module import depth limit exceeded (${this.maxModuleDepth}) at '${name}'`, line);
    }
    let source;
    try {
      source = this.host.loadModule(name);
    } catch (e) {
      throw new PawError(`failed to load module '${name}': ${e?.message ?? e}`, line);
    }
    if (source && typeof source === "object" && typeof source.source === "string") {
      source = source.source; // tolerated { source } shape
    }
    if (source === null || source === undefined) {
      throw new PawError(`module not found: '${name}'`, line);
    }
    if (typeof source !== "string") {
      throw new PawError(
        `host.loadModule('${name}') must return a source string or null, got ${typeName(source)}`,
        line);
    }
    const record = {
      name, env: this.freshModuleEnv(), exports: {}, state: "loading",
    };
    // cache before running: cycles see this record, and the module
    // body runs exactly once per interpreter however often imported
    this.modules.set(name, record);
    const prevModule = this.currentModule;
    this.currentModule = record;
    this.moduleDepth++;
    try {
      const program = parse(source);
      this.prepareExports(record, program.body);
      this.execBlock(program.body, record.env, false);
    } catch (e) {
      this.modules.delete(name); // a failed module may be retried later
      if (e instanceof ReturnSignal) {
        // top-level return simply ends the module
      } else if (e instanceof BreakSignal || e instanceof ContinueSignal) {
        throw new PawError(
          `in module '${name}': '${e instanceof BreakSignal ? "break" : "continue"}' outside a loop`);
      } else if (e instanceof ThrowSignal) {
        throw new PawError(`in module '${name}': uncaught throw: ${formatValue(e.value)}`);
      } else if (e instanceof PawError) {
        throw new PawError(`in module '${name}': ${e.message.replace(/^line \d+: /, "")}`, e.line);
      } else throw e;
    } finally {
      this.moduleDepth--;
      this.currentModule = prevModule;
    }
    record.state = "loaded";
    return record;
  }

  execImport(node, env) {
    const bare = node.names.length === 0 && !node.namespace && !node.defaultLocal;
    if (bare && typeof this.host.loadModule !== "function") {
      return null; // legacy no-op: pre-module .paw files, headless host
    }
    const record = this.loadModule(node.source, node.line);
    for (const { imported, local } of node.names) {
      this.checkExport(record, imported, node.line);
      env.defineGetter(local, () => record.exports[imported] ?? null);
    }
    if (node.namespace) env.define(node.namespace, record.exports, true);
    if (node.defaultLocal) {
      // `import oracle from "mod"`: the default export when the module
      // has one, otherwise the namespace object itself
      env.defineGetter(node.defaultLocal, () =>
        ("default" in record.exports ? record.exports.default : record.exports));
    }
    return record.exports;
  }

  execTry(node, env) {
    let value = null;
    try {
      value = this.execBlock(node.body.body, env);
    } catch (e) {
      // return/break/continue are control flow, never catchable
      if (e instanceof ReturnSignal || e instanceof BreakSignal
          || e instanceof ContinueSignal) throw e;
      if (!node.catchBody) throw e;
      const caught = e instanceof ThrowSignal ? e.value
        : { name: e?.name ?? "Error",
            message: String(e?.message ?? e).replace(/^line \d+: /, ""),
            line: e instanceof PawError ? e.line : null };
      const scope = new Env(env);
      if (node.catchName) scope.define(node.catchName, caught);
      value = this.execBlock(node.catchBody.body, scope);
    } finally {
      if (node.finallyBody) this.execBlock(node.finallyBody.body, env);
    }
    return value;
  }

  execMatch(node, env) {
    const subject = this.evaluate(node.subject, env);
    for (const arm of node.arms) {
      const scope = new Env(env);
      const p = arm.pattern;
      let matched = false;
      if (p.type === "wildcard") matched = true;
      else if (p.type === "bind") { scope.define(p.name, subject); matched = true; }
      else if (p.type === "literal") {
        matched = deepEqual(subject, this.evaluate(p.value, env));
      } else if (p.type === "tag") {
        const tag = subject && typeof subject === "object"
          ? subject.cmd ?? subject.type ?? subject.tag : undefined;
        if (tag === p.tag) {
          matched = true;
          const payload = subject.arg ?? subject.value ?? subject;
          p.binds.forEach((name, i) => {
            scope.define(name, Array.isArray(payload) ? payload[i] ?? null : payload);
          });
        }
      }
      if (matched) return this.execBlock(arm.body.body, scope);
    }
    return null;
  }

  evaluate(node, env) {
    this.step(node.line);
    switch (node.kind) {
      case "literal": return node.value;
      case "interp":
        return node.parts.map((p) =>
          p.text !== undefined ? p.text : formatValue(this.evaluate(p.expr, env))).join("");
      case "ident": return env.get(node.name, node.line);
      case "array": {
        const out = [];
        for (const el of node.elements) {
          const v = this.evaluate(el.value, env);
          if (el.spread) {
            if (!Array.isArray(v) && typeof v !== "string") {
              throw new PawError(`cannot spread ${typeName(v)} into an array`, node.line);
            }
            out.push(...v);
          } else out.push(v);
        }
        return out;
      }
      case "object": {
        const out = {};
        for (const prop of node.props) out[prop.key] = this.evaluate(prop.value, env);
        return out;
      }
      case "range": {
        const lo = this.evaluate(node.left, env);
        const hi = this.evaluate(node.right, env);
        if (typeof lo !== "number" || typeof hi !== "number") {
          throw new PawError("range bounds must be numbers", node.line);
        }
        const out = [];
        const end = node.inclusive ? hi : hi - Math.sign(hi - lo || 1);
        const dir = lo <= end ? 1 : -1;
        for (let i = lo; dir > 0 ? i <= end : i >= end; i += dir) {
          out.push(i);
          if (out.length > 1_000_000) throw new PawError("range too large", node.line);
        }
        return out;
      }
      case "fnExpr": {
        let fnEnv = env;
        const fn = this.makeFn(node, fnEnv);
        if (node.name) { // named fn expression can call itself
          fnEnv = new Env(env);
          fn.env = fnEnv;
          fnEnv.define(node.name, fn);
        }
        return fn;
      }
      case "member": return this.getMember(this.evaluate(node.object, env), node.name, node.line);
      case "index": {
        const obj = this.evaluate(node.object, env);
        const idx = this.evaluate(node.index, env);
        return this.getIndex(obj, idx, node.line);
      }
      case "call": return this.call(node, env);
      case "unary": return this.unary(node, env);
      case "binary": return this.binary(node, env);
      case "ternary":
        return truthy(this.evaluate(node.cond, env))
          ? this.evaluate(node.then, env) : this.evaluate(node.els, env);
      case "assign": return this.assign(node, env);
      default: throw new PawError(`unknown expression '${node.kind}'`, node.line);
    }
  }

  getMember(obj, name, line) {
    if (obj === null || obj === undefined) {
      throw new PawError(`cannot read '.${name}' of none`, line);
    }
    if (Array.isArray(obj) || typeof obj === "string") {
      if (name === "len" || name === "length") return obj.length;
      if (name === "first") return obj.length ? obj[0] : null;
      if (name === "last") return obj.length ? obj[obj.length - 1] : null;
      const method = this.collectionMethod(obj, name);
      if (method) return method;
      throw new PawError(`${typeName(obj)} has no member '.${name}'`, line);
    }
    if (typeof obj === "object") {
      if (name in obj) return obj[name] ?? null;
      if (name === "len" || name === "length") return Object.keys(obj).length;
      return null; // missing key reads as none (forgiving temple)
    }
    throw new PawError(`${typeName(obj)} has no member '.${name}'`, line);
  }

  collectionMethod(obj, name) {
    const arr = Array.isArray(obj);
    const bad = (m) => { throw new PawError(m); };
    switch (name) {
      case "push": case "push_back":
        if (arr) return native(name, [], (args) => obj.push(...args)); break;
      case "pop": case "pop_back":
        if (arr) return native(name, [], () => (obj.length ? obj.pop() : null)); break;
      case "push_front": case "unshift":
        if (arr) return native(name, [], (args) => obj.unshift(...args)); break;
      case "pop_front": case "shift":
        if (arr) return native(name, [], () => (obj.length ? obj.shift() : null)); break;
      case "join": if (arr) return native("join", ["sep"], ([sep]) =>
        obj.map(formatValue).join(sep === undefined ? "" : String(sep))); break;
      case "includes": case "contains":
        return native(name, ["x"], ([x]) =>
          arr ? obj.some((v) => deepEqual(v, x)) : obj.includes(String(x)));
      case "index_of": case "indexOf":
        return native(name, ["x"], ([x]) =>
          arr ? obj.findIndex((v) => deepEqual(v, x)) : obj.indexOf(String(x)));
      case "slice": return native("slice", ["a", "b"], ([a, b]) => obj.slice(a, b));
      case "reverse": if (arr) return native("reverse", [], () => obj.reverse()); break;
      case "sort": if (arr) return native("sort", [], () =>
        obj.sort((a, b) => (typeof a === "number" && typeof b === "number" ? a - b
          : String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0))); break;
      case "upper": if (!arr) return native("upper", [], () => obj.toUpperCase()); break;
      case "lower": if (!arr) return native("lower", [], () => obj.toLowerCase()); break;
      case "trim": if (!arr) return native("trim", [], () => obj.trim()); break;
      case "split": if (!arr) return native("split", ["sep"], ([sep]) =>
        sep === undefined ? obj.split(/\s+/).filter(Boolean) : obj.split(String(sep))); break;
      default: return null;
    }
    bad(`${typeName(obj)} has no method '.${name}'`);
  }

  getIndex(obj, idx, line) {
    if (obj === null || obj === undefined) throw new PawError("cannot index none", line);
    if (Array.isArray(obj) || typeof obj === "string") {
      if (typeof idx !== "number") {
        if (typeof idx === "string" && (idx === "len" || idx === "length")) return obj.length;
        throw new PawError(`${typeName(obj)} index must be a number, got ${typeName(idx)}`, line);
      }
      const i = idx < 0 ? obj.length + idx : idx;
      return i >= 0 && i < obj.length ? obj[i] : null; // out of bounds reads as none
    }
    if (typeof obj === "object") return obj[String(idx)] ?? null;
    throw new PawError(`cannot index ${typeName(obj)}`, line);
  }

  setTarget(target, value, env) {
    if (target.kind === "ident") return env.set(target.name, value, target.line);
    const obj = this.evaluate(target.object, env);
    if (target.kind === "member") {
      if (!obj || typeof obj !== "object") {
        throw new PawError(`cannot set '.${target.name}' on ${typeName(obj)}`, target.line);
      }
      if (Array.isArray(obj) && (target.name === "len" || target.name === "length")) {
        obj.length = value;
        return value;
      }
      obj[target.name] = value;
      return value;
    }
    // index
    const idx = this.evaluate(target.index, env);
    if (Array.isArray(obj)) {
      if (typeof idx !== "number" || idx < 0) {
        throw new PawError(`array index must be a non-negative number, got ${formatValue(idx)}`, target.line);
      }
      while (obj.length < idx) obj.push(null);
      obj[idx] = value;
      return value;
    }
    if (obj && typeof obj === "object") { obj[String(idx)] = value; return value; }
    throw new PawError(`cannot assign into ${typeName(obj)}`, target.line);
  }

  getTarget(target, env) {
    if (target.kind === "ident") return env.get(target.name, target.line);
    const obj = this.evaluate(target.object, env);
    return target.kind === "member"
      ? this.getMember(obj, target.name, target.line)
      : this.getIndex(obj, this.evaluate(target.index, env), target.line);
  }

  assign(node, env) {
    let value = this.evaluate(node.value, env);
    if (node.op !== "=") {
      const current = this.getTarget(node.target, env);
      value = this.arith(node.op.slice(0, -1), current, value, node.line);
    }
    return this.setTarget(node.target, value, env);
  }

  unary(node, env) {
    if (node.op === "++" || node.op === "--") {
      const current = this.getTarget(node.operand, env);
      if (typeof current !== "number") {
        throw new PawError(`'${node.op}' needs a number, got ${typeName(current)}`, node.line);
      }
      const next = current + (node.op === "++" ? 1 : -1);
      this.setTarget(node.operand, next, env);
      return node.prefix ? next : current;
    }
    const v = this.evaluate(node.operand, env);
    switch (node.op) {
      case "!": case "not": return !truthy(v);
      case "+":
        if (typeof v !== "number") throw new PawError(`unary + needs a number, got ${typeName(v)}`, node.line);
        return v;
      case "-":
        if (typeof v === "number") return v === 0 ? 0 : -v;
        if (Array.isArray(v) && v.every((x) => typeof x === "number")) {
          return v.map((x) => (x === 0 ? 0 : -x));
        }
        throw new PawError(`unary - needs a number, got ${typeName(v)}`, node.line);
      default: throw new PawError(`unknown operator '${node.op}'`, node.line);
    }
  }

  binary(node, env) {
    const { op, line } = node;
    if (op === "and" || op === "&&") {
      const l = this.evaluate(node.left, env);
      return truthy(l) ? this.evaluate(node.right, env) : l;
    }
    if (op === "or" || op === "||") {
      const l = this.evaluate(node.left, env);
      return truthy(l) ? l : this.evaluate(node.right, env);
    }
    const l = this.evaluate(node.left, env);
    const r = this.evaluate(node.right, env);
    switch (op) {
      case "==": return deepEqual(l, r);
      case "!=": return !deepEqual(l, r);
      case "<": case ">": case "<=": case ">=": {
        const ok = (typeof l === "number" && typeof r === "number")
          || (typeof l === "string" && typeof r === "string");
        if (!ok) throw new PawError(`cannot compare ${typeName(l)} with ${typeName(r)} using '${op}'`, line);
        return op === "<" ? l < r : op === ">" ? l > r : op === "<=" ? l <= r : l >= r;
      }
      case "in": case "not in": {
        let found;
        if (Array.isArray(r)) found = r.some((v) => deepEqual(v, l));
        else if (typeof r === "string") found = r.includes(String(l));
        else if (r && typeof r === "object") found = String(l) in r;
        else throw new PawError(`'in' needs an array, string or object on the right, got ${typeName(r)}`, line);
        return op === "in" ? found : !found;
      }
      default: return this.arith(op, l, r, line);
    }
  }

  arith(op, l, r, line) {
    if (op === "+") {
      if (typeof l === "string" || typeof r === "string") return formatValue(l) + formatValue(r);
      if (Array.isArray(l) && Array.isArray(r)) {
        // tuple + tuple is elementwise (snake.paw: head + dir), else concat
        if (l.length === r.length && l.length > 0
            && l.every((x) => typeof x === "number") && r.every((x) => typeof x === "number")) {
          return l.map((x, i) => x + r[i]);
        }
        return [...l, ...r];
      }
    }
    if (op === "*" && typeof l === "string" && typeof r === "number") return l.repeat(Math.max(0, Math.floor(r)));
    if (typeof l !== "number" || typeof r !== "number") {
      throw new PawError(`'${op}' needs numbers, got ${typeName(l)} and ${typeName(r)}`, line);
    }
    switch (op) {
      case "+": return l + r;
      case "-": return l - r;
      case "*": return l * r;
      case "/":
        if (r === 0) throw new PawError("division by zero", line);
        return l / r;
      case "%":
        if (r === 0) throw new PawError("modulo by zero", line);
        return l % r;
      case "<<": return l << r;
      case ">>": return l >> r;
      case "&": return l & r;
      case "|": return l | r;
      case "^": return l ^ r;
      default: throw new PawError(`unknown operator '${op}'`, line);
    }
  }

  call(node, env) {
    const callee = this.evaluate(node.callee, env);
    const args = [];
    const named = {};
    for (const arg of node.args) {
      const v = this.evaluate(arg.value, env);
      if (arg.spread) {
        if (!Array.isArray(v)) throw new PawError(`cannot spread ${typeName(v)} in a call`, node.line);
        args.push(...v);
      } else if (arg.name) named[arg.name] = v;
      else args.push(v);
    }
    const label = node.callee.kind === "ident" ? node.callee.name
      : node.callee.kind === "member" ? node.callee.name : "value";
    return this.invoke(callee, args, named, label, node.line);
  }

  // shared by PawLang calls and host callValue()
  invoke(callee, args, named, label, line) {
    if (isNative(callee)) {
      try {
        return callee.fn(args, named, this) ?? null;
      } catch (e) {
        if (e instanceof PawError && e.line == null && line != null) {
          throw new PawError(e.message.replace(/^line \d+: /, ""), line);
        }
        throw e;
      }
    }
    if (typeof callee === "function") {
      // a plain JS function handed in by the host (globals, object
      // methods); named args arrive as one trailing object
      return callee(...args,
        ...(Object.keys(named).length ? [named] : [])) ?? null;
    }
    if (!isPawFn(callee)) {
      throw new PawError(`'${label}' is not a function (got ${typeName(callee)})`, line);
    }
    if (args.length > callee.params.length) {
      throw new PawError(`'${callee.name || label}' takes ${callee.params.length} argument(s), got ${args.length}`, line);
    }
    if (++this.depth > this.maxDepth) {
      this.depth--;
      throw new PawError(`call depth limit exceeded (${this.maxDepth}) — infinite recursion?`, line);
    }
    const prevModule = this.currentModule;
    if (callee.module) this.currentModule = callee.module;
    try {
      const scope = new Env(callee.env);
      for (const key of Object.keys(named)) {
        if (!callee.params.some((p) => p.name === key)) {
          throw new PawError(`'${callee.name || label}' has no parameter '${key}'`, line);
        }
      }
      callee.params.forEach((param, i) => {
        let value;
        if (i < args.length) value = args[i];
        else if (param.name in named) value = named[param.name];
        else if (param.def) value = this.evaluate(param.def, scope);
        else throw new PawError(`missing argument '${param.name}' for '${callee.name || label}'`, line);
        scope.define(param.name, value);
      });
      try {
        this.execBlock(callee.body.body, scope);
        return null;
      } catch (e) {
        if (e instanceof ReturnSignal) return e.value;
        if (e instanceof BreakSignal || e instanceof ContinueSignal) {
          throw new PawError(`'${e instanceof BreakSignal ? "break" : "continue"}' outside a loop`, line);
        }
        throw e;
      }
    } finally {
      this.currentModule = prevModule;
      this.depth--;
    }
  }
}

export function createInterpreter(host = {}) {
  return new Interpreter(host);
}

export function runPawLang(source, host = {}) {
  return new Interpreter(host).eval(source);
}
