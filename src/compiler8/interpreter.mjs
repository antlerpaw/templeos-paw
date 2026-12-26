import {
  Env, Cell, PawSlice, PawMap, PawStruct, PawError, PawFunc, PawBuiltin,
  PawPackage, PawPointer, formatValue, goString, pawEqual, pawCompare,
  typeNameOf, zeroValue, lengthOf, capacityOf, cloneValue,
} from "./values.mjs";
import { PawChan, makeChan } from "./channel.mjs";
import { PawPanic } from "./scheduler.mjs";
import { getPackage, tuple, isTuple, typeValue } from "./stdlib.mjs";
import { makeBoundMethod, hasBoundMethod, hasField, fieldValue, setFieldValue } from "./methods.mjs";
import { zeroSyncValue, isSyncTypeName } from "./sync.mjs";
import { TypeEnv, typeToString, deref } from "./types.mjs";
import { cellLocation, fieldLocation, indexLocation, mapLocation } from "./race.mjs";
export class ReturnSignal {
  constructor(values) {
    this.values = values;
    this.isReturn = true;
  }
}
export class BreakSignal {
  constructor(label = null) {
    this.label = label;
    this.isBreak = true;
  }
}
export class ContinueSignal {
  constructor(label = null) {
    this.label = label;
    this.isContinue = true;
  }
}
export class FallthroughSignal {
  constructor() {
    this.isFallthrough = true;
  }
}
export class Frame {
  constructor(name, results = []) {
    this.name = name;
    this.results = results;
    this.defers = [];
    this.panicking = undefined;
    this.recovered = false;
    this.resultCells = [];
    this.env = null;
  }
}
export class Interpreter {
  constructor(file, runtime, options = {}) {
    this.file = file;
    this.runtime = runtime;
    this.options = options;
    this.race = runtime.race;
    this.typeEnv = options.typeEnv ?? new TypeEnv();
    this.globals = new Env(null);
    this.methods = new Map();
    this.functions = new Map();
    this.packages = new Map();
    this.deferringFrames = [];
    this.lastConstValues = null;
    this.iotaValue = 0;
    this.initialized = false;
    this.collectTypes();
    this.registerPackages();
    this.registerBuiltins();
    this.registerFuncs();
  }
  collectTypes() {
    for (const decl of this.file.decls) {
      if (decl.kind === "TypeDecl") this.typeEnv.define(decl.name, decl.type);
    }
    if (!this.runtime.typeEnv) this.runtime.typeEnv = this.typeEnv;
  }
  registerPackages() {
    for (const imp of this.file.imports) {
      const alias = imp.alias ?? imp.path.split("/").at(-1);
      const pkg = getPackage(imp.path);
      if (!pkg) throw new PawPanic(`unknown import ${JSON.stringify(imp.path)}`);
      this.packages.set(alias, pkg);
      if (alias !== "_" && alias !== ".") {
        const cell = this.globals.define(alias, pkg);
        cell.isConst = true;
        cell.raceTrack = false;
      }
      if (alias === ".") {
        for (const name of pkg.memberNames()) {
          const cell = this.globals.define(name, pkg.members[name]);
          cell.isConst = true;
          cell.raceTrack = false;
        }
      }
    }
  }
  defineGlobalConst(name, value) {
    const cell = this.globals.define(name, value);
    cell.isConst = true;
    cell.raceTrack = false;
    return cell;
  }
  registerFuncs() {
    for (const decl of this.file.decls) {
      if (decl.kind === "FuncDecl") {
        const fn = new PawFunc({
          name: decl.name, params: decl.params, results: decl.results,
          body: decl.body, closure: this.globals, decl,
        });
        this.functions.set(decl.name, fn);
        this.defineGlobalConst(decl.name, fn);
      } else if (decl.kind === "MethodDecl") {
        const recvType = deref(decl.receiver.type);
        const typeName = recvType.name ?? typeToString(recvType);
        if (!this.methods.has(typeName)) this.methods.set(typeName, new Map());
        const fn = new PawFunc({
          name: decl.name, params: decl.params, results: decl.results,
          body: decl.body, closure: this.globals, decl,
        });
        fn.receiverName = decl.receiver.name;
        fn.receiverType = decl.receiver.type;
        this.methods.get(typeName).set(decl.name, fn);
      }
    }
  }
  registerBuiltins() {
    const interp = this;
    const def = (name, fn) => this.defineGlobalConst(name, new PawBuiltin(name, fn));
    def("len", function* (ctx, args) {
      return lengthOf(args[0]);
    });
    def("cap", function* (ctx, args) {
      return capacityOf(args[0]);
    });
    def("append", function* (ctx, args) {
      const slice = args[0];
      if (slice === null || slice === undefined) {
        return new PawSlice(args.slice(1));
      }
      if (!(slice instanceof PawSlice)) throw new PawPanic(`append to non-slice ${typeNameOf(slice)}`);
      const out = new PawSlice([...slice.elems], slice.elemType);
      for (const arg of args.slice(1)) {
        if (arg instanceof PawSlice && ctx.spread) out.elems.push(...arg.elems);
        else if (typeof arg === "string" && ctx.spread) out.elems.push(...[...arg].map((c) => c.charCodeAt(0)));
        else out.elems.push(arg);
      }
      return out;
    });
    def("make", function* (ctx, args) {
      const typeArg = args[0];
      const type = typeArg && typeArg.type ? typeArg.type : null;
      if (!type) throw new PawPanic("make requires a type");
      const resolved = interp.typeEnv.resolve(type);
      if (resolved.kind === "chan") return makeChan(resolved.elem, args[1] ?? 0);
      if (resolved.kind === "slice" || resolved.kind === "array") {
        const length = Math.max(0, Math.trunc(args[1] ?? 0));
        const elems = [];
        for (let i = 0; i < length; i++) elems.push(interp.zeroForType(resolved.elem));
        return new PawSlice(elems, resolved.elem);
      }
      if (resolved.kind === "map") return new PawMap(resolved.key, resolved.value);
      throw new PawPanic(`cannot make ${typeToString(type)}`);
    });
    def("new", function* (ctx, args) {
      const typeArg = args[0];
      const type = typeArg && typeArg.type ? typeArg.type : null;
      const cell = new Cell(type ? interp.zeroForType(type) : null, "new");
      cell.raceTrack = true;
      return new PawPointer(cell, type ? typeToString(type) : "");
    });
    def("close", function* (ctx, args) {
      if (!(args[0] instanceof PawChan)) throw new PawPanic("close of non-channel");
      ctx.runtime.closeChan(args[0]);
      return null;
    });
    def("delete", function* (ctx, args) {
      if (args[0] instanceof PawMap) args[0].delete(args[1]);
      return null;
    });
    def("clear", function* (ctx, args) {
      if (args[0] instanceof PawMap) args[0].entries.clear();
      if (args[0] instanceof PawSlice) {
        for (let i = 0; i < args[0].elems.length; i++) args[0].elems[i] = interp.zeroForType(args[0].elemType);
      }
      return null;
    });
    def("copy", function* (ctx, args) {
      const dst = args[0];
      const src = args[1];
      if (dst instanceof PawSlice && src instanceof PawSlice) {
        const n = Math.min(dst.elems.length, src.elems.length);
        for (let i = 0; i < n; i++) dst.elems[i] = src.elems[i];
        return n;
      }
      if (dst instanceof PawSlice && typeof src === "string") {
        const bytes = [...src].map((c) => c.charCodeAt(0));
        const n = Math.min(dst.elems.length, bytes.length);
        for (let i = 0; i < n; i++) dst.elems[i] = bytes[i];
        return n;
      }
      throw new PawPanic("copy requires slices");
    });
    def("print", function* (ctx, args) {
      ctx.runtime.print(args.map((a) => formatValue(a)).join(" "));
      return null;
    });
    def("println", function* (ctx, args) {
      ctx.runtime.print(`${args.map((a) => formatValue(a)).join(" ")}\n`);
      return null;
    });
    def("panic", function* (ctx, args) {
      throw new PawPanic(args[0] ?? "panic");
    });
    def("recover", function* (ctx) {
      const frame = interp.deferringFrames.at(-1);
      if (frame && frame.panicking !== undefined) {
        const value = frame.panicking;
        frame.panicking = undefined;
        frame.recovered = true;
        return value;
      }
      return null;
    });
    def("min", function* (ctx, args) {
      return args.reduce((a, b) => (pawCompare(a, b) <= 0 ? a : b));
    });
    def("max", function* (ctx, args) {
      return args.reduce((a, b) => (pawCompare(a, b) >= 0 ? a : b));
    });
    def("real", function* (ctx, args) {
      return typeof args[0] === "number" ? args[0] : 0;
    });
    def("imag", function* () {
      return 0;
    });
    def("complex", function* (ctx, args) {
      return args[0] ?? 0;
    });
    const iotaCell = this.globals.define("iota", 0);
    iotaCell.isConst = true;
    iotaCell.raceTrack = false;
    this.iotaCell = iotaCell;
  }
  zeroForType(type) {
    if (!type) return null;
    if (type.kind === "named") {
      const syncZero = zeroSyncValue(type.name);
      if (syncZero) return syncZero;
      const resolved = this.typeEnv.resolve(type);
      if (resolved.kind === "struct") {
        const fields = {};
        for (const field of resolved.fields) fields[field.name] = this.zeroForType(field.type);
        return new PawStruct(type.name, fields);
      }
      if (resolved.kind === "basic") return zeroValue(resolved, this.typeEnv);
      if (resolved.kind === "slice" || resolved.kind === "map" || resolved.kind === "chan") return null;
      if (resolved.kind === "array") return zeroValue(resolved, this.typeEnv);
      return null;
    }
    const resolved = this.typeEnv.resolve(type);
    if (resolved.kind === "struct") {
      const fields = {};
      for (const field of resolved.fields) fields[field.name] = this.zeroForType(field.type);
      return new PawStruct(resolved.name ?? "", fields);
    }
    if (resolved.kind === "array") {
      const elems = [];
      for (let i = 0; i < (resolved.length ?? 0); i++) elems.push(this.zeroForType(resolved.elem));
      return new PawSlice(elems, resolved.elem);
    }
    return zeroValue(type, this.typeEnv);
  }
  *initializeGlobals(frame) {
    if (this.initialized) return;
    this.initialized = true;
    for (const decl of this.file.decls) {
      if (decl.kind === "VarDecl" || decl.kind === "ConstDecl") {
        yield* this.execVarDecl(decl, this.globals, frame, true);
      }
    }
    for (const decl of this.file.decls) {
      if (decl.kind === "FuncDecl" && decl.name === "init") {
        yield* this.callValue(this.functions.get("init"), [], frame);
      }
    }
  }
  *runMain() {
    const frame = new Frame("<init>");
    yield* this.initializeGlobals(frame);
    const main = this.functions.get("main");
    if (!main) throw new PawPanic("function main is undeclared in the main package");
    const result = yield* this.callValue(main, [], frame);
    return result;
  }
  *runFunction(name, args = []) {
    const frame = new Frame("<init>");
    yield* this.initializeGlobals(frame);
    const fn = this.functions.get(name);
    if (!fn) throw new PawPanic(`undefined function ${name}`);
    return yield* this.callValue(fn, args, frame);
  }
  ctxFor(frame, spread = false) {
    const interp = this;
    return {
      runtime: this.runtime,
      interp: this,
      frame,
      spread,
      callValue: (value, args) => interp.callValue(value, args, frame),
    };
  }
  *callValue(value, args, callerFrame = null, spread = false) {
    const target = value && value.tag === "ptr" ? value.value : value;
    if (target instanceof PawBuiltin) {
      const result = yield* target.fn(this.ctxFor(callerFrame, spread), args);
      return result;
    }
    if (target instanceof PawFunc) {
      let callArgs = args;
      if (spread && args.length && args.at(-1) instanceof PawSlice) {
        callArgs = [...args.slice(0, -1), ...args.at(-1).elems];
      }
      return yield* this.callPawFunc(target, callArgs);
    }
    if (target && target.tag === "typeValue") {
      return this.convertToTypeName(target.name, args[0]);
    }
    throw new PawPanic(`cannot call ${typeNameOf(value)} as function`);
  }
  *callPawFunc(fn, args) {
    const env = new Env(fn.closure ?? this.globals);
    const frame = new Frame(fn.name || "func", fn.results);
    frame.env = env;
    const decl = fn.decl;
    if (fn.receiver !== null && fn.receiver !== undefined) {
      const receiverName = fn.receiverName ?? decl?.receiver?.name ?? "";
      if (receiverName) {
        const cell = env.define(receiverName, fn.receiver);
        cell.raceTrack = false;
      }
    }
    const params = fn.params;
    params.forEach((param, i) => {
      if (!param.name) return;
      let value;
      if (param.variadic) {
        value = new PawSlice(args.slice(i), param.type);
      } else {
        value = i < args.length ? args[i] : this.zeroForType(param.type);
      }
      const cell = env.define(param.name, value, param.type);
      cell.raceTrack = false;
    });
    for (const result of fn.results) {
      if (result.name) {
        const cell = env.define(result.name, this.zeroForType(result.type), result.type);
        cell.raceTrack = true;
        frame.resultCells.push(cell);
      } else {
        frame.resultCells.push(null);
      }
    }
    let returnValues = null;
    let panicValue = undefined;
    let hasPanic = false;
    try {
      if (fn.body) yield* this.execBlock(fn.body, env, frame, false);
    } catch (err) {
      if (err && err.isReturn) {
        returnValues = err.values;
      } else if (err && err.isPawPanic) {
        hasPanic = true;
        panicValue = err.value;
      } else if (err instanceof Error && !(err.isBreak || err.isContinue)) {
        hasPanic = true;
        panicValue = err.message;
        frame.originalError = err;
      } else {
        throw err;
      }
    }
    if (hasPanic) frame.panicking = panicValue;
    if (frame.defers.length) {
      this.deferringFrames.push(frame);
      try {
        while (frame.defers.length) {
          const deferred = frame.defers.pop();
          try {
            yield* this.callValue(deferred.fn, deferred.args, frame, deferred.spread);
          } catch (err) {
            if (err && err.isPawPanic) {
              frame.panicking = err.value;
              hasPanic = true;
            } else if (err && err.isReturn) {
              continue;
            } else {
              frame.panicking = err instanceof Error ? err.message : err;
              hasPanic = true;
            }
          }
        }
      } finally {
        this.deferringFrames.pop();
      }
    }
    if (frame.panicking !== undefined) {
      const err = new PawPanic(frame.panicking);
      if (frame.originalError) err.cause = frame.originalError;
      throw err;
    }
    if (returnValues !== null) {
      return this.packageResults(fn, returnValues, frame);
    }
    const named = frame.resultCells.map((cell, i) => (cell ? cell.value : this.zeroForType(fn.results[i].type)));
    return this.packageResults(fn, named, frame);
  }
  packageResults(fn, values, frame) {
    const results = fn.results;
    if (!results.length) return null;
    const filled = results.map((result, i) => {
      if (i < values.length && values[i] !== undefined) return values[i];
      const cell = frame.resultCells[i];
      return cell ? cell.value : this.zeroForType(result.type);
    });
    if (filled.length === 1) return filled[0];
    return tuple(filled);
  }
  recordRead(location, label) {
    if (this.race) this.race.read(location, this.runtime.currentId(), label);
  }
  recordWrite(location, label) {
    if (this.race) this.race.write(location, this.runtime.currentId(), label);
  }
  *execBlock(block, env, frame, scoped = true) {
    const inner = scoped ? env.child() : env;
    for (const stmt of block.stmts) {
      yield* this.execStmt(stmt, inner, frame);
    }
  }
  *execVarDecl(decl, env, frame, isGlobal = false) {
    let values = decl.values;
    if (decl.kind === "ConstDecl") {
      if (values.length) this.lastConstValues = values;
      else if (this.lastConstValues) values = this.lastConstValues;
      this.iotaCell.value = decl.iotaIndex ?? 0;
      this.iotaValue = decl.iotaIndex ?? 0;
    }
    let evaluated = [];
    if (values.length) {
      evaluated = yield* this.evalValueList(values, decl.names.length, env, frame);
    }
    decl.names.forEach((name, i) => {
      if (name === "_") return;
      let value;
      if (i < evaluated.length) value = evaluated[i];
      else if (decl.type) value = this.zeroForType(decl.type);
      else value = null;
      if (decl.type && value !== null && value !== undefined) {
        value = this.coerceForType(decl.type, value);
      }
      const existing = isGlobal ? env.vars.get(name) : null;
      if (existing) {
        existing.value = value;
        existing.type = decl.type;
        existing.raceTrack = decl.kind !== "ConstDecl";
        existing.isConst = decl.kind === "ConstDecl";
      } else {
        const cell = env.define(name, value, decl.type, decl.kind === "ConstDecl");
        cell.raceTrack = decl.kind !== "ConstDecl";
      }
    });
  }
  coerceForType(type, value) {
    if (!type || value === null || value === undefined) return value;
    const resolved = this.typeEnv.resolve(type);
    if (type.kind === "named" && value instanceof PawStruct && !value.typeName) {
      value.typeName = type.name;
      return value;
    }
    if (resolved.kind === "basic" && resolved.name === "float64" && typeof value === "number") return value;
    if (resolved.kind === "basic" && resolved.name === "int" && typeof value === "number") return Math.trunc(value);
    return value;
  }
  *execStmt(stmt, env, frame) {
    if (!stmt) return;
    switch (stmt.kind) {
      case "Block":
        yield* this.execBlock(stmt, env, frame, true);
        return;
      case "Empty":
        return;
      case "ExprStmt":
        yield* this.evalExpr(stmt.expr, env, frame);
        return;
      case "VarDecl":
      case "ConstDecl":
        yield* this.execVarDecl(stmt, env, frame, false);
        return;
      case "TypeDecl":
        this.typeEnv.define(stmt.name, stmt.type);
        return;
      case "ShortDecl": {
        const values = yield* this.evalValueList(stmt.values, stmt.names.length, env, frame);
        stmt.names.forEach((name, i) => {
          if (name === "_") return;
          const value = i < values.length ? values[i] : null;
          if (env.hasLocal(name)) {
            const cell = env.vars.get(name);
            if (cell.raceTrack) this.recordWrite(cellLocation(cell), name);
            cell.value = value;
          } else {
            const cell = env.define(name, value);
            cell.raceTrack = true;
          }
        });
        return;
      }
      case "Assign": {
        yield* this.execAssign(stmt, env, frame);
        return;
      }
      case "IncDec": {
        const ref = yield* this.evalRef(stmt.target, env, frame);
        const current = ref.get();
        if (typeof current !== "number") throw new PawPanic(`${stmt.op} on non-numeric value`);
        ref.set(current + (stmt.op === "++" ? 1 : -1));
        return;
      }
      case "Send": {
        const chan = yield* this.evalExpr(stmt.chan, env, frame);
        const value = yield* this.evalExpr(stmt.value, env, frame);
        if (chan !== null && !(chan instanceof PawChan)) throw new PawPanic("send on non-channel");
        yield { type: "send", chan, value };
        return;
      }
      case "If": {
        const inner = env.child();
        if (stmt.init) yield* this.execStmt(stmt.init, inner, frame);
        const cond = yield* this.evalExpr(stmt.cond, inner, frame);
        if (cond === true) yield* this.execBlock(stmt.then, inner, frame, true);
        else if (stmt.else) yield* this.execStmt(stmt.else, inner, frame);
        return;
      }
      case "For":
        yield* this.execFor(stmt, env, frame);
        return;
      case "Range":
        yield* this.execRange(stmt, env, frame);
        return;
      case "Switch":
        yield* this.execSwitch(stmt, env, frame);
        return;
      case "TypeSwitch":
        yield* this.execTypeSwitch(stmt, env, frame);
        return;
      case "Select":
        yield* this.execSelect(stmt, env, frame);
        return;
      case "Return": {
        let values = [];
        if (stmt.values.length) {
          values = yield* this.evalValueList(stmt.values, frame.results.length || stmt.values.length, env, frame);
          values.forEach((value, i) => {
            const cell = frame.resultCells[i];
            if (cell) cell.value = value;
          });
        } else {
          values = frame.resultCells.map((cell, i) => (cell ? cell.value : this.zeroForType(frame.results[i]?.type)));
        }
        throw new ReturnSignal(values);
      }
      case "Break":
        throw new BreakSignal(stmt.label);
      case "Continue":
        throw new ContinueSignal(stmt.label);
      case "Fallthrough":
        throw new FallthroughSignal();
      case "Go": {
        const prepared = yield* this.prepareCall(stmt.call, env, frame);
        const interp = this;
        const gen = (function* () {
          return yield* interp.callValue(prepared.fn, prepared.args, frame, prepared.spread);
        })();
        const name = prepared.fn && prepared.fn.name ? prepared.fn.name : "goroutine";
        this.runtime.spawn(gen, name, this.runtime.currentId());
        return;
      }
      case "Defer": {
        const prepared = yield* this.prepareCall(stmt.call, env, frame);
        frame.defers.push(prepared);
        return;
      }
      case "Labeled": {
        try {
          yield* this.execStmt(stmt.stmt, env, frame);
        } catch (err) {
          if (err && err.isBreak && err.label === stmt.label) return;
          throw err;
        }
        return;
      }
      case "Goto":
        throw new PawPanic(`goto ${stmt.label} is not supported`);
      default:
        throw new PawPanic(`unsupported statement ${stmt.kind}`);
    }
  }
  *execAssign(stmt, env, frame) {
    if (stmt.op !== "=") {
      if (stmt.targets.length !== 1 || stmt.values.length !== 1) {
        throw new PawPanic("compound assignment requires one target and one value");
      }
      const ref = yield* this.evalRef(stmt.targets[0], env, frame);
      const rhs = yield* this.evalExpr(stmt.values[0], env, frame);
      const current = ref.get();
      const baseOp = stmt.op.slice(0, -1);
      ref.set(this.applyBinary(baseOp, current, rhs));
      return;
    }
    const values = yield* this.evalValueList(stmt.values, stmt.targets.length, env, frame);
    const refs = [];
    for (const target of stmt.targets) {
      if (target.kind === "Ident" && target.name === "_") refs.push(null);
      else refs.push(yield* this.evalRef(target, env, frame));
    }
    refs.forEach((ref, i) => {
      if (ref) ref.set(i < values.length ? values[i] : null);
    });
  }
  *execFor(stmt, env, frame, label = null) {
    const inner = env.child();
    if (stmt.init) yield* this.execStmt(stmt.init, inner, frame);
    const loopVars = stmt.init && stmt.init.kind === "ShortDecl" ? stmt.init.names : [];
    for (;;) {
      yield { type: "tick" };
      if (stmt.cond) {
        const cond = yield* this.evalExpr(stmt.cond, inner, frame);
        if (cond !== true) break;
      }
      const iterEnv = inner.child();
      for (const name of loopVars) {
        if (name === "_") continue;
        const cell = iterEnv.define(name, inner.vars.get(name)?.value);
        cell.raceTrack = true;
      }
      let action = "next";
      try {
        yield* this.execBlock(stmt.body, iterEnv, frame, true);
      } catch (err) {
        if (err && err.isBreak && (!err.label || err.label === label)) action = "break";
        else if (err && err.isContinue && (!err.label || err.label === label)) action = "next";
        else throw err;
      }
      for (const name of loopVars) {
        if (name === "_") continue;
        const original = inner.vars.get(name);
        const copy = iterEnv.vars.get(name);
        if (original && copy) original.value = copy.value;
      }
      if (action === "break") break;
      if (stmt.post) yield* this.execStmt(stmt.post, inner, frame);
    }
  }
  *execRange(stmt, env, frame) {
    const iterable = yield* this.evalExpr(stmt.expr, env, frame);
    const inner = env.child();
    let iterEnv = inner;
    const bindIteration = (key, value) => {
      iterEnv = inner.child();
      const bind = (name, expr, val) => {
        if (!name && !expr) return;
        if (name === "_") return;
        if (stmt.isDecl) {
          if (name) {
            const cell = iterEnv.define(name, val);
            cell.raceTrack = true;
          }
        }
      };
      bind(stmt.key, stmt.keyExpr, key);
      bind(stmt.value, stmt.valueExpr, value);
      return { key, value };
    };
    const assignExisting = function* (interp, key, value) {
      if (!stmt.isDecl) {
        if (stmt.keyExpr && !(stmt.keyExpr.kind === "Ident" && stmt.keyExpr.name === "_")) {
          const ref = yield* interp.evalRef(stmt.keyExpr, env, frame);
          ref.set(key);
        }
        if (stmt.valueExpr && !(stmt.valueExpr.kind === "Ident" && stmt.valueExpr.name === "_")) {
          const ref = yield* interp.evalRef(stmt.valueExpr, env, frame);
          ref.set(value);
        }
      }
    };
    const runBody = function* (interp) {
      try {
        yield* interp.execBlock(stmt.body, iterEnv, frame, true);
        return "next";
      } catch (err) {
        if (err && err.isBreak && !err.label) return "break";
        if (err && err.isContinue && !err.label) return "next";
        throw err;
      }
    };
    if (iterable instanceof PawChan) {
      for (;;) {
        yield { type: "tick" };
        const result = yield { type: "recv", chan: iterable };
        if (!result.ok) break;
        bindIteration(result.value, null);
        yield* assignExisting(this, result.value, null);
        const action = yield* runBody(this);
        if (action === "break") break;
      }
      return;
    }
    let entries = [];
    if (iterable instanceof PawSlice) {
      entries = iterable.elems.map((value, index) => [index, value]);
    } else if (iterable instanceof PawMap) {
      entries = iterable.sortedKeys().map((key) => [key, iterable.get(key)]);
    } else if (typeof iterable === "string") {
      entries = [...iterable].map((ch, index) => [index, ch.codePointAt(0)]);
    } else if (typeof iterable === "number") {
      entries = Array.from({ length: Math.max(0, Math.trunc(iterable)) }, (_, i) => [i, null]);
    } else if (iterable === null || iterable === undefined) {
      entries = [];
    } else {
      throw new PawPanic(`cannot range over ${typeNameOf(iterable)}`);
    }
    for (const [key, value] of entries) {
      yield { type: "tick" };
      bindIteration(key, value);
      yield* assignExisting(this, key, value);
      const action = yield* runBody(this);
      if (action === "break") break;
    }
  }
  *execSwitch(stmt, env, frame) {
    const inner = env.child();
    if (stmt.init) yield* this.execStmt(stmt.init, inner, frame);
    const tag = stmt.tag ? yield* this.evalExpr(stmt.tag, inner, frame) : true;
    let matchedIndex = -1;
    let defaultIndex = -1;
    for (let i = 0; i < stmt.cases.length; i++) {
      const clause = stmt.cases[i];
      if (clause.values === null) {
        defaultIndex = i;
        continue;
      }
      for (const valueExpr of clause.values) {
        const value = yield* this.evalExpr(valueExpr, inner, frame);
        if (pawEqual(tag, value)) {
          matchedIndex = i;
          break;
        }
      }
      if (matchedIndex >= 0) break;
    }
    if (matchedIndex < 0) matchedIndex = defaultIndex;
    if (matchedIndex < 0) return;
    for (let i = matchedIndex; i < stmt.cases.length; i++) {
      const clause = stmt.cases[i];
      try {
        const caseEnv = inner.child();
        for (const innerStmt of clause.body) yield* this.execStmt(innerStmt, caseEnv, frame);
        return;
      } catch (err) {
        if (err && err.isFallthrough) continue;
        if (err && err.isBreak && !err.label) return;
        throw err;
      }
    }
  }
  *execTypeSwitch(stmt, env, frame) {
    const inner = env.child();
    if (stmt.init) yield* this.execStmt(stmt.init, inner, frame);
    const value = yield* this.evalExpr(stmt.expr, inner, frame);
    let matched = null;
    let defaultClause = null;
    for (const clause of stmt.cases) {
      if (!clause.types) {
        defaultClause = clause;
        continue;
      }
      for (const type of clause.types) {
        if (type === null) {
          if (value === null || value === undefined) matched = clause;
        } else if (this.matchesType(value, type)) {
          matched = clause;
        }
        if (matched) break;
      }
      if (matched) break;
    }
    const clause = matched ?? defaultClause;
    if (!clause) return;
    const caseEnv = inner.child();
    if (stmt.assignName && stmt.assignName !== "_") {
      const cell = caseEnv.define(stmt.assignName, value);
      cell.raceTrack = true;
    }
    try {
      for (const innerStmt of clause.body) yield* this.execStmt(innerStmt, caseEnv, frame);
    } catch (err) {
      if (err && err.isBreak && !err.label) return;
      throw err;
    }
  }
  *execSelect(stmt, env, frame) {
    const prepared = [];
    let defaultClause = null;
    for (const clause of stmt.cases) {
      if (!clause.comm) {
        defaultClause = clause;
        prepared.push(null);
        continue;
      }
      prepared.push(yield* this.prepareSelectCase(clause.comm, env, frame));
    }
    const cases = [];
    const caseIndexes = [];
    prepared.forEach((entry, i) => {
      if (entry) {
        cases.push(entry.schedulerCase);
        caseIndexes.push(i);
      }
    });
    const result = yield { type: "select", cases, hasDefault: defaultClause !== null };
    if (result.index === -1) {
      if (defaultClause) yield* this.execCaseBody(defaultClause.body, env, frame);
      return;
    }
    const clauseIndex = caseIndexes[result.index];
    const entry = prepared[clauseIndex];
    const clause = stmt.cases[clauseIndex];
    const caseEnv = env.child();
    if (entry.kind === "recv" && entry.targets.length) {
      const values = entry.targets.length >= 2 ? [result.value, result.ok] : [result.value];
      for (let i = 0; i < entry.targets.length; i++) {
        const target = entry.targets[i];
        if (target === "_") continue;
        if (entry.isDecl) {
          const cell = caseEnv.define(target, values[i]);
          cell.raceTrack = true;
        } else {
          const ref = yield* this.evalRef(target, env, frame);
          ref.set(values[i]);
        }
      }
    }
    yield* this.execCaseBody(clause.body, caseEnv, frame);
  }
  *execCaseBody(body, env, frame) {
    try {
      for (const stmt of body) yield* this.execStmt(stmt, env, frame);
    } catch (err) {
      if (err && err.isBreak && !err.label) return;
      throw err;
    }
  }
  *prepareSelectCase(comm, env, frame) {
    if (comm.kind === "Send") {
      const chan = yield* this.evalExpr(comm.chan, env, frame);
      const value = yield* this.evalExpr(comm.value, env, frame);
      if (chan !== null && !(chan instanceof PawChan)) throw new PawPanic("select send on non-channel");
      return { kind: "send", targets: [], isDecl: false, schedulerCase: { kind: "send", chan, value } };
    }
    if (comm.kind === "ExprStmt" && comm.expr.kind === "Unary" && comm.expr.op === "<-") {
      const chan = yield* this.evalExpr(comm.expr.expr, env, frame);
      if (chan !== null && !(chan instanceof PawChan)) throw new PawPanic("select receive from non-channel");
      return { kind: "recv", targets: [], isDecl: false, schedulerCase: { kind: "recv", chan } };
    }
    if (comm.kind === "ShortDecl" || comm.kind === "Assign") {
      const valueExpr = comm.values[0];
      if (!valueExpr || valueExpr.kind !== "Unary" || valueExpr.op !== "<-") {
        throw new PawPanic("select case must be a channel operation");
      }
      const chan = yield* this.evalExpr(valueExpr.expr, env, frame);
      if (chan !== null && !(chan instanceof PawChan)) throw new PawPanic("select receive from non-channel");
      const targets = comm.kind === "ShortDecl" ? comm.names : comm.targets;
      return {
        kind: "recv",
        targets,
        isDecl: comm.kind === "ShortDecl",
        schedulerCase: { kind: "recv", chan },
      };
    }
    throw new PawPanic("select case must be a channel operation");
  }
  *prepareCall(call, env, frame) {
    if (!call || call.kind !== "Call") throw new PawPanic("expected function call");
    const fn = yield* this.evalCallee(call.func, env, frame);
    const args = [];
    for (const arg of call.args) {
      if (arg.kind === "TypeExpr") args.push({ tag: "typeValue", type: arg.type, name: typeToString(arg.type) });
      else args.push(yield* this.evalExpr(arg, env, frame));
    }
    return { fn, args, spread: call.spread === true };
  }
  *evalCallee(callee, env, frame) {
    if (callee.kind === "TypeExpr") {
      return { tag: "typeValue", type: callee.type, name: typeToString(callee.type) };
    }
    if (callee.kind === "Ident" && this.typeEnv.has(callee.name) && !env.lookupCell(callee.name)) {
      return { tag: "typeValue", type: { kind: "named", name: callee.name }, name: callee.name };
    }
    if (callee.kind === "Selector" && callee.object.kind === "Ident" && this.packages.has(callee.object.name)) {
      const pkg = this.packages.get(callee.object.name);
      const member = pkg.members[callee.name];
      if (member && member.tag === "typeValue") return member;
    }
    return yield* this.evalExpr(callee, env, frame);
  }
  *evalValueList(values, expectedCount, env, frame) {
    if (!values.length) return [];
    if (values.length === 1) {
      const multi = yield* this.evalMulti(values[0], env, frame, expectedCount);
      if (multi !== null) {
        if (expectedCount === 1 && multi.length > 1) return [multi[0]];
        return multi;
      }
      return [yield* this.evalExpr(values[0], env, frame)];
    }
    const out = [];
    for (const value of values) out.push(yield* this.evalExpr(value, env, frame));
    return out;
  }
  *evalMulti(expr, env, frame, expectedCount = 2) {
    if (!expr) return null;
    if (expr.kind === "Paren") return yield* this.evalMulti(expr.expr, env, frame, expectedCount);
    if (expr.kind === "Call") {
      const result = yield* this.evalExpr(expr, env, frame);
      if (isTuple(result)) return result.values;
      return [result];
    }
    if (expectedCount <= 1 && expr.kind !== "Call") return null;
    if (expr.kind === "Unary" && expr.op === "<-") {
      const chan = yield* this.evalExpr(expr.expr, env, frame);
      if (chan !== null && !(chan instanceof PawChan)) throw new PawPanic("receive from non-channel");
      const result = yield { type: "recv", chan };
      return [result.value, result.ok];
    }
    if (expr.kind === "TypeAssert") {
      const value = yield* this.evalExpr(expr.object, env, frame);
      if (expr.type && this.matchesType(value, expr.type)) return [value, true];
      return [expr.type ? this.zeroForType(expr.type) : null, false];
    }
    if (expr.kind === "Index") {
      const object = yield* this.evalExpr(expr.object, env, frame);
      const target = object && object.tag === "ptr" ? object.value : object;
      if (target instanceof PawMap) {
        const key = yield* this.evalExpr(expr.index, env, frame);
        this.recordRead(mapLocation(target, key), "map access");
        if (target.has(key)) return [target.get(key), true];
        return [this.zeroForType(target.valueType), false];
      }
      return null;
    }
    return null;
  }
  *evalExpr(expr, env, frame, expectedType = null) {
    if (!expr) return null;
    switch (expr.kind) {
      case "IntLit": return expr.value;
      case "FloatLit": return expr.value;
      case "StringLit": return expr.value;
      case "BoolLit": return expr.value;
      case "NilLit": return null;
      case "Paren": return yield* this.evalExpr(expr.expr, env, frame, expectedType);
      case "Ident": {
        if (expr.name === "_") throw new PawPanic("cannot use _ as value");
        const cell = env.lookupCell(expr.name);
        if (!cell) {
          if (this.typeEnv.has(expr.name)) return { tag: "typeValue", type: { kind: "named", name: expr.name }, name: expr.name };
          throw new PawPanic(`undefined: ${expr.name}`);
        }
        if (cell.raceTrack) this.recordRead(cellLocation(cell), expr.name);
        return cell.value;
      }
      case "TypeExpr":
        return { tag: "typeValue", type: expr.type, name: typeToString(expr.type) };
      case "FuncLit":
        return new PawFunc({
          name: "", params: expr.params, results: expr.results,
          body: expr.body, closure: env, decl: expr,
        });
      case "CompositeLit":
        return yield* this.evalComposite(expr, env, frame, expectedType);
      case "Unary":
        return yield* this.evalUnary(expr, env, frame);
      case "Binary":
        return yield* this.evalBinary(expr, env, frame);
      case "Selector":
        return yield* this.evalSelector(expr, env, frame);
      case "Index": {
        const object = yield* this.evalExpr(expr.object, env, frame);
        const index = yield* this.evalExpr(expr.index, env, frame);
        return this.indexValue(object, index);
      }
      case "SliceExpr": {
        const object = yield* this.evalExpr(expr.object, env, frame);
        const low = expr.low ? yield* this.evalExpr(expr.low, env, frame) : 0;
        const high = expr.high ? yield* this.evalExpr(expr.high, env, frame) : null;
        return this.sliceValue(object, low, high);
      }
      case "TypeAssert": {
        const value = yield* this.evalExpr(expr.object, env, frame);
        if (!expr.type) return value;
        if (this.matchesType(value, expr.type)) return value;
        throw new PawPanic(`interface conversion: ${typeNameOf(value)} is not ${typeToString(expr.type)}`);
      }
      case "Call": {
        const prepared = yield* this.prepareCall(expr, env, frame);
        if (prepared.fn && prepared.fn.tag === "typeValue" && prepared.fn.type) {
          return this.convertToType(prepared.fn.type, prepared.args[0]);
        }
        return yield* this.callValue(prepared.fn, prepared.args, frame, prepared.spread);
      }
      default:
        throw new PawPanic(`unsupported expression ${expr.kind}`);
    }
  }
  indexValue(object, index) {
    const target = object && object.tag === "ptr" ? object.value : object;
    if (target instanceof PawSlice) {
      const i = Math.trunc(index);
      if (i < 0 || i >= target.elems.length) throw new PawPanic(`index out of range [${i}] with length ${target.elems.length}`);
      this.recordRead(indexLocation(target, i), "slice element");
      return target.elems[i];
    }
    if (target instanceof PawMap) {
      this.recordRead(mapLocation(target, index), "map access");
      if (target.has(index)) return target.get(index);
      return this.zeroForType(target.valueType);
    }
    if (typeof target === "string") {
      const chars = [...target];
      const i = Math.trunc(index);
      if (i < 0 || i >= chars.length) throw new PawPanic(`index out of range [${i}] with length ${chars.length}`);
      return chars[i].codePointAt(0);
    }
    throw new PawPanic(`cannot index ${typeNameOf(object)}`);
  }
  sliceValue(object, low, high) {
    const target = object && object.tag === "ptr" ? object.value : object;
    if (target instanceof PawSlice) {
      const lo = Math.trunc(low ?? 0);
      const hi = high === null || high === undefined ? target.elems.length : Math.trunc(high);
      if (lo < 0 || hi < lo || hi > target.elems.length) {
        throw new PawPanic(`slice bounds out of range [${lo}:${hi}] with length ${target.elems.length}`);
      }
      return target.slice(lo, hi);
    }
    if (typeof target === "string") {
      const chars = [...target];
      const lo = Math.trunc(low ?? 0);
      const hi = high === null || high === undefined ? chars.length : Math.trunc(high);
      if (lo < 0 || hi < lo || hi > chars.length) throw new PawPanic("slice bounds out of range");
      return chars.slice(lo, hi).join("");
    }
    throw new PawPanic(`cannot slice ${typeNameOf(object)}`);
  }
  *evalUnary(expr, env, frame) {
    if (expr.op === "<-") {
      const chan = yield* this.evalExpr(expr.expr, env, frame);
      if (chan !== null && !(chan instanceof PawChan)) throw new PawPanic("receive from non-channel");
      const result = yield { type: "recv", chan };
      return result.value;
    }
    if (expr.op === "&") {
      if (expr.expr.kind === "CompositeLit") {
        const value = yield* this.evalExpr(expr.expr, env, frame);
        const cell = new Cell(value, "composite");
        cell.raceTrack = true;
        return new PawPointer(cell, typeNameOf(value));
      }
      const ref = yield* this.evalRef(expr.expr, env, frame);
      const cell = {
        id: ref.id ?? 0,
        get: () => ref.get(),
        set: (v) => ref.set(v),
      };
      return new PawPointer(cell, ref.label ?? "");
    }
    const value = yield* this.evalExpr(expr.expr, env, frame);
    switch (expr.op) {
      case "-":
        if (typeof value !== "number") throw new PawPanic("unary - on non-number");
        return -value;
      case "+":
        return value;
      case "!":
        return value !== true;
      case "^":
        if (typeof value !== "number") throw new PawPanic("unary ^ on non-number");
        return ~Math.trunc(value);
      case "*":
        if (value && value.tag === "ptr") return value.value;
        if (value === null || value === undefined) throw new PawPanic("nil pointer dereference");
        return value;
      default:
        throw new PawPanic(`unsupported unary operator ${expr.op}`);
    }
  }
  *evalBinary(expr, env, frame) {
    if (expr.op === "&&") {
      const left = yield* this.evalExpr(expr.left, env, frame);
      if (left !== true) return false;
      const right = yield* this.evalExpr(expr.right, env, frame);
      return right === true;
    }
    if (expr.op === "||") {
      const left = yield* this.evalExpr(expr.left, env, frame);
      if (left === true) return true;
      const right = yield* this.evalExpr(expr.right, env, frame);
      return right === true;
    }
    const left = yield* this.evalExpr(expr.left, env, frame);
    const right = yield* this.evalExpr(expr.right, env, frame);
    if ((expr.op === "/" || expr.op === "%") && typeof left === "number" && typeof right === "number") {
      if (this.exprIsFloat(expr.left, env) || this.exprIsFloat(expr.right, env)) {
        if (expr.op === "/") return left / right;
        return left % right;
      }
    }
    return this.applyBinary(expr.op, left, right);
  }
  applyBinary(op, left, right) {
    switch (op) {
      case "+":
        if (typeof left === "string" || typeof right === "string") return goString(left) + goString(right);
        return this.numeric(left, op) + this.numeric(right, op);
      case "-": return this.numeric(left, op) - this.numeric(right, op);
      case "*": return this.numeric(left, op) * this.numeric(right, op);
      case "/": {
        const a = this.numeric(left, op);
        const b = this.numeric(right, op);
        if (b === 0) {
          if (Number.isInteger(a)) throw new PawPanic("runtime error: integer divide by zero");
          return a / b;
        }
        if (Number.isInteger(a) && Number.isInteger(b)) return Math.trunc(a / b);
        return a / b;
      }
      case "%": {
        const a = this.numeric(left, op);
        const b = this.numeric(right, op);
        if (b === 0) throw new PawPanic("runtime error: integer divide by zero");
        return a % b;
      }
      case "==": return pawEqual(left, right);
      case "!=": return !pawEqual(left, right);
      case "<": return pawCompare(left, right) < 0;
      case "<=": return pawCompare(left, right) <= 0;
      case ">": return pawCompare(left, right) > 0;
      case ">=": return pawCompare(left, right) >= 0;
      case "&": return Math.trunc(left) & Math.trunc(right);
      case "|": return Math.trunc(left) | Math.trunc(right);
      case "^": return Math.trunc(left) ^ Math.trunc(right);
      case "&^": return Math.trunc(left) & ~Math.trunc(right);
      case "<<": return Math.trunc(left) << Math.trunc(right);
      case ">>": return Math.trunc(left) >> Math.trunc(right);
      default: throw new PawPanic(`unsupported binary operator ${op}`);
    }
  }
  exprIsFloat(expr, env) {
    if (!expr) return false;
    switch (expr.kind) {
      case "FloatLit": return true;
      case "Paren": return this.exprIsFloat(expr.expr, env);
      case "Unary": return this.exprIsFloat(expr.expr, env);
      case "Binary": return this.exprIsFloat(expr.left, env) || this.exprIsFloat(expr.right, env);
      case "Ident": {
        const cell = env ? env.lookupCell(expr.name) : null;
        return Boolean(cell && cell.type && this.typeEnv.resolve(cell.type).name === "float64");
      }
      case "Call": {
        const callee = expr.func;
        if (callee.kind === "TypeExpr") return this.typeEnv.resolve(callee.type).name === "float64";
        if (callee.kind === "Ident") {
          const resolved = this.typeEnv.lookup(callee.name);
          return Boolean(resolved && this.typeEnv.resolve(resolved).name === "float64");
        }
        if (callee.kind === "Selector" && callee.object.kind === "Ident" && callee.object.name === "math") return true;
        return false;
      }
      default: return false;
    }
  }
  numeric(value, op) {
    if (typeof value !== "number") throw new PawPanic(`invalid operation: ${op} on ${typeNameOf(value)}`);
    return value;
  }
  *evalSelector(expr, env, frame) {
    if (expr.object.kind === "Ident" && this.packages.has(expr.object.name)) {
      const pkg = this.packages.get(expr.object.name);
      if (!Object.hasOwn(pkg.members, expr.name)) {
        throw new PawPanic(`undefined: ${expr.object.name}.${expr.name}`);
      }
      return pkg.members[expr.name];
    }
    const object = yield* this.evalExpr(expr.object, env, frame);
    return this.selectorValue(object, expr.name);
  }
  selectorValue(object, name) {
    const target = object && object.tag === "ptr" ? object.value : object;
    if (target === null || target === undefined) {
      throw new PawPanic(`nil pointer dereference accessing .${name}`);
    }
    if (target instanceof PawPackage) {
      if (Object.hasOwn(target.members, name)) return target.members[name];
      throw new PawPanic(`undefined: ${target.name}.${name}`);
    }
    if (hasField(target, name)) {
      if (target instanceof PawStruct) this.recordRead(fieldLocation(target, name), `.${name}`);
      return fieldValue(target, name);
    }
    if (target instanceof PawStruct) {
      const promoted = this.findPromotedField(target, name);
      if (promoted) {
        this.recordRead(fieldLocation(promoted.owner, name), `.${name}`);
        return promoted.value;
      }
      const method = this.findMethod(target, name);
      if (method) return method;
      throw new PawPanic(`${target.typeName || "struct"} has no field or method ${name}`);
    }
    if (hasBoundMethod(target, name)) return makeBoundMethod(object, name);
    if (target instanceof PawError && name === "Error") return makeBoundMethod(target, name);
    throw new PawPanic(`${typeNameOf(object)} has no field or method ${name}`);
  }
  findPromotedField(structValue, name, depth = 0) {
    if (depth > 8) return null;
    for (const fieldName of structValue.fieldNames()) {
      const fieldVal = structValue.fields[fieldName];
      const target = fieldVal && fieldVal.tag === "ptr" ? fieldVal.value : fieldVal;
      if (target instanceof PawStruct) {
        if (Object.hasOwn(target.fields, name)) return { owner: target, value: target.fields[name] };
        const nested = this.findPromotedField(target, name, depth + 1);
        if (nested) return nested;
      }
    }
    return null;
  }
  findMethod(structValue, name) {
    const table = this.methods.get(structValue.typeName);
    if (table && table.has(name)) return table.get(name).bind(structValue);
    for (const fieldName of structValue.fieldNames()) {
      const fieldVal = structValue.fields[fieldName];
      const target = fieldVal && fieldVal.tag === "ptr" ? fieldVal.value : fieldVal;
      if (target instanceof PawStruct) {
        const promoted = this.findMethod(target, name);
        if (promoted) return promoted;
      }
    }
    if (name === "Error" && structValue.fields.message !== undefined) {
      return new PawBuiltin("Error", function* () {
        return String(structValue.fields.message);
      });
    }
    return null;
  }
  *evalRef(target, env, frame) {
    const interp = this;
    if (target.kind === "Paren") return yield* this.evalRef(target.expr, env, frame);
    if (target.kind === "Ident") {
      const cell = env.lookupCell(target.name);
      if (!cell) throw new PawPanic(`undefined: ${target.name}`);
      if (cell.isConst) throw new PawPanic(`cannot assign to ${target.name} (constant)`);
      return {
        id: cell.id,
        label: target.name,
        get() {
          if (cell.raceTrack) interp.recordRead(cellLocation(cell), target.name);
          return cell.value;
        },
        set(value) {
          if (cell.raceTrack) interp.recordWrite(cellLocation(cell), target.name);
          cell.value = value;
        },
      };
    }
    if (target.kind === "Selector") {
      const object = yield* this.evalExpr(target.object, env, frame);
      const obj = object && object.tag === "ptr" ? object.value : object;
      if (obj instanceof PawStruct && !hasField(obj, target.name)) {
        const promoted = this.findPromotedField(obj, target.name);
        if (promoted) {
          const owner = promoted.owner;
          return {
            id: owner.id,
            label: target.name,
            get() {
              interp.recordRead(fieldLocation(owner, target.name), `.${target.name}`);
              return owner.fields[target.name];
            },
            set(value) {
              interp.recordWrite(fieldLocation(owner, target.name), `.${target.name}`);
              owner.fields[target.name] = value;
            },
          };
        }
      }
      return {
        id: obj && obj.id ? obj.id : 0,
        label: target.name,
        get() {
          return interp.selectorValue(object, target.name);
        },
        set(value) {
          const current = object && object.tag === "ptr" ? object.value : object;
          if (current instanceof PawStruct) interp.recordWrite(fieldLocation(current, target.name), `.${target.name}`);
          if (!setFieldValue(object, target.name, value)) {
            throw new PawPanic(`cannot assign to .${target.name}`);
          }
        },
      };
    }
    if (target.kind === "Index") {
      const object = yield* this.evalExpr(target.object, env, frame);
      const index = yield* this.evalExpr(target.index, env, frame);
      const obj = object && object.tag === "ptr" ? object.value : object;
      return {
        id: obj && obj.id ? obj.id : 0,
        label: "index",
        get() {
          return interp.indexValue(object, index);
        },
        set(value) {
          if (obj instanceof PawSlice) {
            const i = Math.trunc(index);
            if (i < 0 || i >= obj.elems.length) throw new PawPanic(`index out of range [${i}] with length ${obj.elems.length}`);
            interp.recordWrite(indexLocation(obj, i), "slice element");
            obj.elems[i] = value;
            return;
          }
          if (obj instanceof PawMap) {
            interp.recordWrite(mapLocation(obj, index), "map access");
            obj.set(index, value);
            return;
          }
          throw new PawPanic(`cannot assign to index of ${typeNameOf(object)}`);
        },
      };
    }
    if (target.kind === "Unary" && target.op === "*") {
      const pointer = yield* this.evalExpr(target.expr, env, frame);
      if (!pointer || pointer.tag !== "ptr") throw new PawPanic("invalid indirect assignment");
      return {
        id: pointer.id,
        label: "*ptr",
        get() {
          return pointer.value;
        },
        set(value) {
          pointer.value = value;
        },
      };
    }
    throw new PawPanic("cannot assign to this expression");
  }
  *evalComposite(expr, env, frame, expectedType = null) {
    const type = expr.type ?? expectedType;
    if (!type) {
      const elems = [];
      for (const element of expr.elements) {
        if (element.kind === "KeyValue") elems.push(yield* this.evalExpr(element.value, env, frame));
        else elems.push(yield* this.evalExpr(element, env, frame));
      }
      return new PawSlice(elems);
    }
    if (type.kind === "named" && isSyncTypeName(type.name)) {
      const value = zeroSyncValue(type.name);
      for (const element of expr.elements) {
        if (element.kind === "KeyValue" && element.keyName) {
          const fieldVal = yield* this.evalExpr(element.value, env, frame);
          setFieldValue(value, element.keyName, fieldVal);
        }
      }
      return value;
    }
    const resolved = this.typeEnv.resolve(type);
    if (resolved.kind === "slice" || resolved.kind === "array") {
      const elems = [];
      for (const element of expr.elements) {
        if (element.kind === "KeyValue") {
          const key = element.key ? yield* this.evalExpr(element.key, env, frame) : null;
          const value = yield* this.evalExpr(element.value, env, frame, resolved.elem);
          const index = typeof key === "number" ? Math.trunc(key) : elems.length;
          while (elems.length <= index) elems.push(this.zeroForType(resolved.elem));
          elems[index] = value;
        } else {
          elems.push(yield* this.evalExpr(element, env, frame, resolved.elem));
        }
      }
      if (resolved.kind === "array" && resolved.length !== null) {
        while (elems.length < resolved.length) elems.push(this.zeroForType(resolved.elem));
      }
      return new PawSlice(elems, resolved.elem);
    }
    if (resolved.kind === "map") {
      const map = new PawMap(resolved.key, resolved.value);
      for (const element of expr.elements) {
        if (element.kind !== "KeyValue") throw new PawPanic("map literal requires key: value elements");
        const key = element.keyName !== null && element.keyName !== undefined
          ? element.keyName
          : yield* this.evalExpr(element.key, env, frame, resolved.key);
        const value = yield* this.evalExpr(element.value, env, frame, resolved.value);
        map.set(key, value);
      }
      return map;
    }
    if (resolved.kind === "struct") {
      const typeName = type.kind === "named" ? type.name : (resolved.name ?? "");
      const fields = {};
      for (const field of resolved.fields) fields[field.name] = this.zeroForType(field.type);
      let positional = 0;
      for (const element of expr.elements) {
        if (element.kind === "KeyValue") {
          const fieldName = element.keyName;
          if (!fieldName || !Object.hasOwn(fields, fieldName)) {
            throw new PawPanic(`unknown field ${fieldName} in struct literal`);
          }
          const fieldDef = resolved.fields.find((f) => f.name === fieldName);
          fields[fieldName] = yield* this.evalExpr(element.value, env, frame, fieldDef.type);
        } else {
          const fieldDef = resolved.fields[positional++];
          if (!fieldDef) throw new PawPanic("too many values in struct literal");
          fields[fieldDef.name] = yield* this.evalExpr(element, env, frame, fieldDef.type);
        }
      }
      return new PawStruct(typeName, fields);
    }
    if (resolved.kind === "basic") {
      if (expr.elements.length === 1) return yield* this.evalExpr(expr.elements[0], env, frame);
      return this.zeroForType(type);
    }
    throw new PawPanic(`unsupported composite literal type ${typeToString(type)}`);
  }
  convertToTypeName(name, value) {
    if (isSyncTypeName(name)) return zeroSyncValue(name);
    return this.convertToType({ kind: "named", name }, value);
  }
  convertToType(type, value) {
    if (!type) return value;
    const resolved = this.typeEnv.resolve(type);
    if (resolved.kind === "basic") {
      switch (resolved.name) {
        case "int": case "byte": case "rune":
          if (typeof value === "number") return Math.trunc(value);
          if (typeof value === "string" && value.length) return value.codePointAt(0);
          if (typeof value === "boolean") return value ? 1 : 0;
          return 0;
        case "float64":
          return typeof value === "number" ? value : Number(value) || 0;
        case "string":
          if (typeof value === "number") return String.fromCodePoint(Math.trunc(value));
          if (value instanceof PawSlice) return value.elems.map((c) => String.fromCharCode(c)).join("");
          return goString(value);
        case "bool":
          return value === true;
        case "error":
          return value instanceof PawError ? value : new PawError(goString(value));
        case "any":
          return value;
        default:
          return value;
      }
    }
    if (resolved.kind === "slice") {
      if (typeof value === "string") {
        const elemName = resolved.elem.name ?? "";
        if (elemName === "rune") return new PawSlice([...value].map((c) => c.codePointAt(0)), resolved.elem);
        return new PawSlice([...value].map((c) => c.charCodeAt(0)), resolved.elem);
      }
      if (value instanceof PawSlice) return new PawSlice([...value.elems], resolved.elem);
      if (value === null) return null;
      return value;
    }
    if (resolved.kind === "struct" && value instanceof PawStruct) {
      const copy = cloneValue(value);
      if (type.kind === "named") copy.typeName = type.name;
      return copy;
    }
    if (type.kind === "named") {
      const underlying = resolved;
      if (underlying.kind === "basic") return this.convertToType(underlying, value);
      if (value instanceof PawStruct) {
        const copy = cloneValue(value);
        copy.typeName = type.name;
        return copy;
      }
      return value;
    }
    return value;
  }
  matchesType(value, type) {
    if (!type) return true;
    const resolved = this.typeEnv.resolve(type);
    if (value === null || value === undefined) {
      return ["slice", "map", "chan", "ptr", "interface", "func"].includes(resolved.kind) ||
        resolved.name === "error" || resolved.name === "any";
    }
    switch (resolved.kind) {
      case "basic":
        if (resolved.name === "any") return true;
        if (resolved.name === "int" || resolved.name === "byte" || resolved.name === "rune") {
          return typeof value === "number" && Number.isInteger(value);
        }
        if (resolved.name === "float64") return typeof value === "number";
        if (resolved.name === "string") return typeof value === "string";
        if (resolved.name === "bool") return typeof value === "boolean";
        if (resolved.name === "error") {
          return value instanceof PawError ||
            (value instanceof PawStruct && this.findMethod(value, "Error") !== null);
        }
        return true;
      case "named":
        if (value instanceof PawStruct) return value.typeName === type.name;
        return this.matchesType(value, resolved);
      case "slice": case "array":
        return value instanceof PawSlice;
      case "map":
        return value instanceof PawMap;
      case "chan":
        return value instanceof PawChan;
      case "ptr":
        return Boolean(value) && value.tag === "ptr";
      case "struct":
        return value instanceof PawStruct;
      case "func":
        return value instanceof PawFunc || value instanceof PawBuiltin;
      case "interface": {
        if (!resolved.methods.length) return true;
        return resolved.methods.every((method) => {
          if (method.embedded) return true;
          if (value instanceof PawStruct) return this.findMethod(value, method.name) !== null;
          return hasBoundMethod(value, method.name);
        });
      }
      default:
        return true;
    }
  }
}
