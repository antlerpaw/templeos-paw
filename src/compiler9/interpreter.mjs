// PawPHP interpreter: environments, references, classes/traits/interfaces,
// magic methods, exceptions, generators (via JS generators), closures.
import { parse, parseFragment } from "./parser.mjs";
import {
  Ref, PhpArray, PhpObject, PhpClosure, PhpGenerator, deref, cloneValue,
  isTruthy, toNumber, toInt, toPhpString, castValue, strictEqual,
  looseEqual, compareLoose, spaceship, phpAdd, incrementValue,
  decrementValue, normalizeArrayKey, typeNameForError, phpType,
} from "./values.mjs";
import { registerStdlib } from "./stdlib.mjs";
export class PhpThrow extends Error {
  constructor(object) {
    super("php throw");
    this.object = object;
  }
}
export class ReturnSignal {
  constructor(value) {
    this.value = value;
  }
}
export class BreakSignal {
  constructor(level = 1) {
    this.level = level;
  }
}
export class ContinueSignal {
  constructor(level = 1) {
    this.level = level;
  }
}
export class Env {
  constructor(interp, options = {}) {
    this.interp = interp;
    this.vars = options.vars || new Map();
    this.thisObj = options.thisObj || null;
    this.classScope = options.classScope || null;
    this.functionName = options.functionName || null;
    this.staticVars = options.staticVars || new Map();
    this.isGlobal = Boolean(options.isGlobal);
    this.args = options.args || [];
  }
  getCell(name) {
    if (!this.vars.has(name)) {
      this.vars.set(name, new Ref(null));
    }
    return this.vars.get(name);
  }
  hasVar(name) {
    return this.vars.has(name);
  }
  getVar(name) {
    if (name === "this") return this.thisObj;
    if (name === "GLOBALS") return this.interp.globalsArray();
    const cell = this.vars.get(name);
    if (!cell) return undefined;
    return deref(cell);
  }
  setVar(name, value) {
    const cell = this.getCell(name);
    cell.set(value);
    return value;
  }
  defineRef(name, ref) {
    this.vars.set(name, ref);
  }
}
export class ClassDef {
  constructor(name) {
    this.name = name;
    this.parent = null;
    this.interfaces = [];
    this.methods = new Map();
    this.properties = new Map();
    this.consts = new Map();
    this.staticProps = new Map();
    this.abstract = false;
    this.final = false;
    this.isInterface = false;
    this.isTrait = false;
    this.isEnum = false;
    this.enumCases = [];
    this.nativeFactory = null;
    this.traitsUsed = [];
  }
  methodKey(name) {
    return name.toLowerCase();
  }
  addMethod(method) {
    this.methods.set(this.methodKey(method.name), method);
  }
  findMethod(interp, name) {
    const key = this.methodKey(name);
    let def = this;
    while (def) {
      if (def.methods.has(key)) {
        return { method: def.methods.get(key), owner: def };
      }
      def = def.parent ? interp.classes.get(def.parent.toLowerCase()) : null;
    }
    return null;
  }
  findProperty(interp, name) {
    let def = this;
    while (def) {
      if (def.properties.has(name)) {
        return { prop: def.properties.get(name), owner: def };
      }
      def = def.parent ? interp.classes.get(def.parent.toLowerCase()) : null;
    }
    return null;
  }
  findConst(interp, name) {
    let def = this;
    while (def) {
      if (def.consts.has(name)) {
        return { entry: def.consts.get(name), owner: def };
      }
      for (const iface of def.interfaces) {
        const idef = interp.classes.get(iface.toLowerCase());
        if (idef && idef.consts.has(name)) {
          return { entry: idef.consts.get(name), owner: idef };
        }
      }
      def = def.parent ? interp.classes.get(def.parent.toLowerCase()) : null;
    }
    return null;
  }
  ancestors(interp) {
    const list = [];
    let def = this;
    while (def) {
      list.push(def);
      def = def.parent ? interp.classes.get(def.parent.toLowerCase()) : null;
    }
    return list;
  }
  allInterfaces(interp) {
    const result = [];
    const seen = new Set();
    const visit = (def) => {
      if (!def) return;
      for (const name of def.interfaces) {
        const key = name.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        result.push(name);
        visit(interp.classes.get(key));
      }
      if (def.parent) visit(interp.classes.get(def.parent.toLowerCase()));
    };
    visit(this);
    return result;
  }
  isSubclassOf(interp, otherName) {
    const target = otherName.toLowerCase();
    for (const def of this.ancestors(interp)) {
      if (def.name.toLowerCase() === target) return true;
    }
    for (const iface of this.allInterfaces(interp)) {
      if (iface.toLowerCase() === target) return true;
    }
    return false;
  }
}
const SUPERGLOBALS = [
  "GLOBALS", "_GET", "_POST", "_FILES", "_COOKIE", "_SESSION",
  "_SERVER", "_ENV", "_REQUEST",
];
export class Interpreter {
  constructor(options = {}) {
    this.output = "";
    this.warnings = [];
    this.functions = new Map();
    this.classes = new Map();
    this.constants = new Map();
    this.nativeFunctions = new Map();
    this.includedFiles = new Set();
    this.fileProvider = options.fileProvider || null;
    this.fileWriter = options.fileWriter || null;
    this.shellProvider = options.shellProvider || null;
    this.maxSteps = options.maxSteps || 5000000;
    this.steps = 0;
    this.suppressWarnings = 0;
    this.requestContext = null;
    this.seedState = options.seed ?? 123456789;
    this.globalEnv = new Env(this, { isGlobal: true });
    this.currentEnv = this.globalEnv;
    this.defineBuiltinConstants();
    this.defineBuiltinClasses();
    registerStdlib(this);
    for (const name of SUPERGLOBALS) {
      if (name !== "GLOBALS") this.globalEnv.setVar(name, new PhpArray());
    }
    if (options.globals) {
      for (const [k, v] of Object.entries(options.globals)) {
        this.globalEnv.setVar(k, v);
      }
    }
  }
  defineBuiltinConstants() {
    const defs = {
      PHP_EOL: "\n",
      PHP_VERSION: "8.3.0-paw",
      PHP_MAJOR_VERSION: 8,
      PHP_MINOR_VERSION: 3,
      PHP_INT_MAX: Number.MAX_SAFE_INTEGER,
      PHP_INT_MIN: -Number.MAX_SAFE_INTEGER,
      PHP_FLOAT_MAX: Number.MAX_VALUE,
      PHP_FLOAT_EPSILON: Number.EPSILON,
      DIRECTORY_SEPARATOR: "/",
      PATH_SEPARATOR: ":",
      M_PI: Math.PI,
      M_E: Math.E,
      INF: Infinity,
      NAN: NaN,
      JSON_PRETTY_PRINT: 128,
      JSON_UNESCAPED_SLASHES: 64,
      JSON_UNESCAPED_UNICODE: 256,
      JSON_THROW_ON_ERROR: 4194304,
      JSON_ERROR_NONE: 0,
      SORT_REGULAR: 0,
      SORT_NUMERIC: 1,
      SORT_STRING: 2,
      SORT_NATURAL: 6,
      SORT_FLAG_CASE: 8,
      ARRAY_FILTER_USE_KEY: 2,
      ARRAY_FILTER_USE_BOTH: 1,
      EXTR_OVERWRITE: 0,
      EXTR_SKIP: 1,
      STR_PAD_LEFT: 0,
      STR_PAD_RIGHT: 1,
      STR_PAD_BOTH: 2,
      ENT_QUOTES: 3,
      ENT_NOQUOTES: 0,
      E_ERROR: 1,
      E_WARNING: 2,
      E_NOTICE: 8,
      E_ALL: 32767,
      DATE_ATOM: "Y-m-d\\TH:i:sP",
      DATE_RFC2822: "D, d M Y H:i:s O",
      COUNT_NORMAL: 0,
      COUNT_RECURSIVE: 1,
    };
    for (const [k, v] of Object.entries(defs)) {
      this.constants.set(k, v);
    }
  }
  defineBuiltinClasses() {
    const mk = (name, parent, interfaces = []) => {
      const def = new ClassDef(name);
      def.parent = parent;
      def.interfaces = interfaces;
      this.classes.set(name.toLowerCase(), def);
      return def;
    };
    mk("stdClass", null);
    const throwable = mk("Throwable", null);
    throwable.isInterface = true;
    for (const m of ["getMessage", "getCode", "getFile", "getLine", "getTrace", "getTraceAsString", "getPrevious", "__toString"]) {
      throwable.addMethod({
        name: m, params: [], body: null, visibility: "public",
        static: false, abstract: true, native: null, ownerName: "Throwable",
      });
    }
    const exception = mk("Exception", null, ["Throwable"]);
    exception.properties.set("message", { name: "message", visibility: "protected", static: false, init: null });
    exception.properties.set("code", { name: "code", visibility: "protected", static: false, init: null });
    exception.properties.set("previous", { name: "previous", visibility: "private", static: false, init: null });
    this.addNativeMethod(exception, "__construct", function* (interp, self, args) {
      self.setProp("message", args[0] !== undefined ? toPhpString(args[0], interp) : "");
      self.setProp("code", args[1] !== undefined ? toInt(args[1]) : 0);
      self.setProp("previous", args[2] !== undefined ? args[2] : null);
      return null;
    });
    this.addNativeMethod(exception, "getMessage", function* (interp, self) {
      return self.getProp("message") ?? "";
    });
    this.addNativeMethod(exception, "getCode", function* (interp, self) {
      return self.getProp("code") ?? 0;
    });
    this.addNativeMethod(exception, "getPrevious", function* (interp, self) {
      return self.getProp("previous");
    });
    this.addNativeMethod(exception, "getFile", function* () {
      return "pawphp";
    });
    this.addNativeMethod(exception, "getLine", function* () {
      return 0;
    });
    this.addNativeMethod(exception, "getTrace", function* () {
      return new PhpArray();
    });
    this.addNativeMethod(exception, "getTraceAsString", function* () {
      return "#0 {main}";
    });
    this.addNativeMethod(exception, "__toString", function* (interp, self) {
      return `${self.className}: ${self.getProp("message") ?? ""}`;
    });
    const error = mk("Error", null, ["Throwable"]);
    error.properties.set("message", { name: "message", visibility: "protected", static: false, init: null });
    error.properties.set("code", { name: "code", visibility: "protected", static: false, init: null });
    for (const m of ["__construct", "getMessage", "getCode", "getPrevious", "getFile", "getLine", "getTrace", "getTraceAsString", "__toString"]) {
      const found = exception.findMethod(this, m);
      if (found) error.addMethod({ ...found.method });
    }
    for (const name of [
      "RuntimeException", "LogicException", "InvalidArgumentException",
      "OutOfRangeException", "OutOfBoundsException", "LengthException",
      "DomainException", "RangeException", "UnexpectedValueException",
      "BadMethodCallException", "BadFunctionCallException",
    ]) {
      const parent = ["RuntimeException", "LogicException"].includes(name)
        ? "Exception"
        : (["InvalidArgumentException", "LengthException", "DomainException", "BadMethodCallException", "BadFunctionCallException"].includes(name)
          ? "LogicException" : "RuntimeException");
      mk(name, parent);
    }
    for (const name of [
      "TypeError", "ValueError", "ArgumentCountError", "DivisionByZeroError",
      "ArithmeticError", "ParseError", "ErrorException",
    ]) {
      mk(name, name === "ErrorException" ? "Exception" : "Error");
    }
    const arrayAccess = mk("ArrayAccess", null);
    arrayAccess.isInterface = true;
    for (const m of ["offsetExists", "offsetGet", "offsetSet", "offsetUnset"]) {
      arrayAccess.addMethod({
        name: m, params: [{ name: "offset" }], body: null,
        visibility: "public", static: false, abstract: true, ownerName: "ArrayAccess",
      });
    }
    const countable = mk("Countable", null);
    countable.isInterface = true;
    countable.addMethod({
      name: "count", params: [], body: null, visibility: "public",
      static: false, abstract: true, ownerName: "Countable",
    });
    const iterator = mk("Iterator", null);
    iterator.isInterface = true;
    for (const m of ["current", "next", "key", "valid", "rewind"]) {
      iterator.addMethod({
        name: m, params: [], body: null, visibility: "public",
        static: false, abstract: true, ownerName: "Iterator",
      });
    }
    const stringable = mk("Stringable", null);
    stringable.isInterface = true;
    stringable.addMethod({
      name: "__toString", params: [], body: null, visibility: "public",
      static: false, abstract: true, ownerName: "Stringable",
    });
    const traversable = mk("Traversable", null);
    traversable.isInterface = true;
    const arrayObject = mk("ArrayObject", null, ["ArrayAccess", "Countable", "Iterator"]);
    arrayObject.properties.set("__data", { name: "__data", visibility: "private", static: false, init: null });
    this.addNativeMethod(arrayObject, "__construct", function* (interp, self, args) {
      const data = args[0] instanceof PhpArray ? args[0].clone() : new PhpArray();
      self.setProp("__data", data);
      self.setProp("__pos", 0);
      return null;
    });
    this.addNativeMethod(arrayObject, "offsetExists", function* (interp, self, args) {
      return self.getProp("__data").isset(args[0]);
    });
    this.addNativeMethod(arrayObject, "offsetGet", function* (interp, self, args) {
      return self.getProp("__data").get(args[0]);
    });
    this.addNativeMethod(arrayObject, "offsetSet", function* (interp, self, args) {
      const data = self.getProp("__data");
      if (args[0] === null || args[0] === undefined) data.append(args[1]);
      else data.set(args[0], args[1]);
      return null;
    });
    this.addNativeMethod(arrayObject, "offsetUnset", function* (interp, self, args) {
      self.getProp("__data").delete(args[0]);
      return null;
    });
    this.addNativeMethod(arrayObject, "count", function* (interp, self) {
      return self.getProp("__data").count();
    });
    this.addNativeMethod(arrayObject, "getArrayCopy", function* (interp, self) {
      return self.getProp("__data").clone();
    });
    this.addNativeMethod(arrayObject, "append", function* (interp, self, args) {
      self.getProp("__data").append(args[0]);
      return null;
    });
    this.addNativeMethod(arrayObject, "exchangeArray", function* (interp, self, args) {
      const old = self.getProp("__data");
      self.setProp("__data", args[0] instanceof PhpArray ? args[0].clone() : new PhpArray());
      return old;
    });
    for (const m of ["rewind", "valid", "current", "key", "next"]) {
      this.addNativeMethod(arrayObject, m, function* (interp, self) {
        const entries = self.getProp("__data").entries();
        let pos = self.getProp("__pos") || 0;
        if (m === "rewind") {
          self.setProp("__pos", 0);
          return null;
        }
        if (m === "valid") return pos < entries.length;
        if (m === "current") return pos < entries.length ? entries[pos][1] : null;
        if (m === "key") return pos < entries.length ? entries[pos][0] : null;
        if (m === "next") {
          self.setProp("__pos", pos + 1);
          return null;
        }
        return null;
      });
    }
    const closureDef = mk("Closure", null);
    closureDef.final = true;
    const generatorDef = mk("Generator", null, ["Iterator"]);
    generatorDef.final = true;
    const dateTime = mk("DateTime", null);
    dateTime.properties.set("__ts", { name: "__ts", visibility: "private", static: false, init: null });
    this.addNativeMethod(dateTime, "__construct", function* (interp, self, args) {
      let ts = Math.floor(Date.now() / 1000);
      if (args[0] !== undefined && args[0] !== null) {
        const parsed = Date.parse(toPhpString(args[0], interp));
        if (!Number.isNaN(parsed)) ts = Math.floor(parsed / 1000);
      }
      self.setProp("__ts", ts);
      return null;
    });
    this.addNativeMethod(dateTime, "format", function* (interp, self, args) {
      return interp.formatDate(toPhpString(args[0], interp), self.getProp("__ts"));
    });
    this.addNativeMethod(dateTime, "getTimestamp", function* (interp, self) {
      return self.getProp("__ts");
    });
    this.addNativeMethod(dateTime, "setTimestamp", function* (interp, self, args) {
      self.setProp("__ts", toInt(args[0]));
      return self;
    });
    this.addNativeMethod(dateTime, "modify", function* (interp, self, args) {
      const text = toPhpString(args[0], interp);
      const m = /^([+-]\d+)\s*(second|minute|hour|day|week|month|year)s?$/.exec(text.trim());
      if (m) {
        const units = { second: 1, minute: 60, hour: 3600, day: 86400, week: 604800, month: 2592000, year: 31536000 };
        self.setProp("__ts", self.getProp("__ts") + parseInt(m[1], 10) * units[m[2]]);
      }
      return self;
    });
  }
  addNativeMethod(def, name, fn) {
    def.addMethod({
      name, params: [], body: null, visibility: "public", static: false,
      abstract: false, native: fn, ownerName: def.name,
    });
  }
  addNativeStaticMethod(def, name, fn) {
    def.addMethod({
      name, params: [], body: null, visibility: "public", static: true,
      abstract: false, native: fn, ownerName: def.name,
    });
  }
  registerNative(name, fn, options = {}) {
    this.nativeFunctions.set(name.toLowerCase(), {
      name: name.toLowerCase(),
      fn,
      refParams: options.refParams || [],
    });
  }
  warn(message) {
    if (this.suppressWarnings > 0) return;
    this.warnings.push(message);
  }
  emit(text) {
    this.output += text;
    if (this.requestContext && this.requestContext.onOutput) {
      this.requestContext.onOutput(text);
    }
  }
  tick() {
    this.steps += 1;
    if (this.steps > this.maxSteps) {
      throw this.makeError("Error", "Maximum execution steps exceeded in PawPHP");
    }
  }
  makeError(className, message) {
    const obj = this.instantiateBare(className);
    obj.setProp("message", message);
    obj.setProp("code", 0);
    obj.setProp("previous", null);
    return new PhpThrow(obj);
  }
  instantiateBare(className) {
    const def = this.classes.get(className.toLowerCase());
    const obj = new PhpObject(def ? def.name : className, def || null);
    return obj;
  }
  globalsArray() {
    const arr = new PhpArray();
    for (const [name, cell] of this.globalEnv.vars) {
      arr.map.set(name, cell);
    }
    arr.map.set("GLOBALS", new Ref(arr));
    return arr;
  }
  run(source, options = {}) {
    const ast = typeof source === "string" ? parse(source, options) : source;
    const gen = this.execProgram(ast, this.globalEnv);
    this.drive(gen);
    return { output: this.output, warnings: this.warnings.slice() };
  }
  runFragment(source, env = null) {
    const ast = parseFragment(source);
    const gen = this.execStatements(ast.body, env || this.globalEnv);
    return this.drive(gen);
  }
  drive(gen) {
    let step = gen.next();
    while (!step.done) {
      step = gen.next(null);
    }
    return step.value;
  }
  driveCollecting(gen) {
    const yielded = [];
    let step = gen.next();
    while (!step.done) {
      yielded.push(step.value);
      step = gen.next(null);
    }
    return { yielded, value: step.value };
  }
  *execProgram(ast, env) {
    try {
      yield* this.execStatements(ast.body, env);
    } catch (err) {
      if (err instanceof ReturnSignal) return err.value;
      throw err;
    }
    return null;
  }
  *execStatements(statements, env) {
    let result = null;
    for (const stmt of statements) {
      result = yield* this.execStatement(stmt, env);
    }
    return result;
  }
  *execStatement(stmt, env) {
    this.tick();
    switch (stmt.kind) {
      case "html":
        this.emit(stmt.value);
        return null;
      case "empty":
      case "label":
      case "use_import":
        return null;
      case "namespace":
        if (stmt.body) yield* this.execStatements(stmt.body, env);
        return null;
      case "block":
        yield* this.execStatements(stmt.body, env);
        return null;
      case "echo": {
        for (const expr of stmt.exprs) {
          const value = yield* this.evalExpr(expr, env);
          this.emit(toPhpString(value, this));
        }
        return null;
      }
      case "expr_stmt": {
        return yield* this.evalExpr(stmt.expr, env);
      }
      case "if": {
        for (const branch of stmt.branches) {
          const cond = yield* this.evalExpr(branch.cond, env);
          if (isTruthy(cond)) {
            yield* this.execStatements(branch.body, env);
            return null;
          }
        }
        if (stmt.elseBody) yield* this.execStatements(stmt.elseBody, env);
        return null;
      }
      case "while": {
        for (;;) {
          const cond = yield* this.evalExpr(stmt.cond, env);
          if (!isTruthy(cond)) break;
          try {
            yield* this.execStatements(stmt.body, env);
          } catch (err) {
            if (err instanceof BreakSignal) {
              if (err.level > 1) throw new BreakSignal(err.level - 1);
              break;
            }
            if (err instanceof ContinueSignal) {
              if (err.level > 1) throw new ContinueSignal(err.level - 1);
              continue;
            }
            throw err;
          }
        }
        return null;
      }
      case "do_while": {
        for (;;) {
          try {
            yield* this.execStatements(stmt.body, env);
          } catch (err) {
            if (err instanceof BreakSignal) {
              if (err.level > 1) throw new BreakSignal(err.level - 1);
              return null;
            }
            if (!(err instanceof ContinueSignal)) throw err;
            if (err.level > 1) throw new ContinueSignal(err.level - 1);
          }
          const cond = yield* this.evalExpr(stmt.cond, env);
          if (!isTruthy(cond)) break;
        }
        return null;
      }
      case "for": {
        for (const expr of stmt.init) yield* this.evalExpr(expr, env);
        for (;;) {
          let ok = true;
          for (const expr of stmt.cond) {
            const value = yield* this.evalExpr(expr, env);
            ok = isTruthy(value);
          }
          if (!ok) break;
          try {
            yield* this.execStatements(stmt.body, env);
          } catch (err) {
            if (err instanceof BreakSignal) {
              if (err.level > 1) throw new BreakSignal(err.level - 1);
              break;
            }
            if (err instanceof ContinueSignal && err.level > 1) {
              throw new ContinueSignal(err.level - 1);
            }
            if (!(err instanceof ContinueSignal)) throw err;
          }
          for (const expr of stmt.loop) yield* this.evalExpr(expr, env);
        }
        return null;
      }
      case "foreach":
        yield* this.execForeach(stmt, env);
        return null;
      case "switch":
        yield* this.execSwitch(stmt, env);
        return null;
      case "try":
        yield* this.execTry(stmt, env);
        return null;
      case "throw": {
        const value = yield* this.evalExpr(stmt.expr, env);
        throw this.toThrow(value);
      }
      case "return": {
        const value = stmt.expr ? yield* this.evalExpr(stmt.expr, env) : null;
        throw new ReturnSignal(cloneValue(value));
      }
      case "break":
        throw new BreakSignal(stmt.level || 1);
      case "continue":
        throw new ContinueSignal(stmt.level || 1);
      case "function_decl":
        this.declareFunction(stmt, env);
        return null;
      case "class_decl":
        yield* this.declareClass(stmt, env);
        return null;
      case "interface_decl":
        yield* this.declareInterface(stmt, env);
        return null;
      case "trait_decl":
        yield* this.declareTrait(stmt, env);
        return null;
      case "enum_decl":
        yield* this.declareEnum(stmt, env);
        return null;
      case "global": {
        for (const name of stmt.vars) {
          const cell = this.globalEnv.getCell(name);
          env.defineRef(name, cell);
        }
        return null;
      }
      case "static_var": {
        for (const decl of stmt.decls) {
          if (!env.staticVars.has(decl.name)) {
            const init = decl.init ? yield* this.evalExpr(decl.init, env) : null;
            env.staticVars.set(decl.name, new Ref(cloneValue(init)));
          }
          env.defineRef(decl.name, env.staticVars.get(decl.name));
        }
        return null;
      }
      case "unset": {
        for (const target of stmt.targets) {
          yield* this.unsetTarget(target, env);
        }
        return null;
      }
      case "goto":
        this.warn("goto is not supported in PawPHP");
        return null;
      default:
        this.warn(`Unknown statement ${stmt.kind}`);
        return null;
    }
  }
  toThrow(value) {
    const v = deref(value);
    if (v instanceof PhpObject) {
      const def = this.classes.get(v.className.toLowerCase());
      if (def && def.isSubclassOf(this, "Throwable")) {
        return new PhpThrow(v);
      }
      if (v.className === "Exception" || v.hasProp("message")) {
        return new PhpThrow(v);
      }
    }
    return this.makeError("Error", "Can only throw objects implementing Throwable");
  }
  *execForeach(stmt, env) {
    const source = yield* this.evalExpr(stmt.source, env);
    const entries = yield* this.iterableEntries(source, env);
    if (entries === null) {
      this.warn(`foreach argument must be of type array|object, ${typeNameForError(source)} given`);
      return;
    }
    for (const [key, value, valueRef] of entries) {
      if (stmt.keyTarget) {
        yield* this.assignToTarget(stmt.keyTarget, key, env, false);
      }
      if (stmt.byRef && valueRef) {
        const ref = yield* this.refForTarget(stmt.valueTarget, env);
        this.bindRef(stmt.valueTarget, valueRef, env, ref);
      } else {
        yield* this.assignToTarget(stmt.valueTarget, cloneValue(value), env, false);
      }
      try {
        yield* this.execStatements(stmt.body, env);
      } catch (err) {
        if (err instanceof BreakSignal) {
          if (err.level > 1) throw new BreakSignal(err.level - 1);
          break;
        }
        if (err instanceof ContinueSignal) {
          if (err.level > 1) throw new ContinueSignal(err.level - 1);
          continue;
        }
        throw err;
      }
    }
    if (stmt.byRef && stmt.valueTarget.kind === "var") {
      const ref = yield* this.refForTarget(stmt.valueTarget, env);
      const current = deref(ref.get());
      env.defineRef(stmt.valueTarget.name, new Ref(current));
    }
  }
  bindRef(target, sourceRef, env, existingRef) {
    if (target.kind === "var") {
      env.defineRef(target.name, sourceRef);
      return;
    }
    if (existingRef) existingRef.set(sourceRef);
  }
  *iterableEntries(source, env) {
    const value = deref(source);
    if (value instanceof PhpArray) {
      const out = [];
      for (const [k, raw] of value.rawEntries()) {
        if (raw instanceof Ref) {
          out.push([k, deref(raw), raw]);
        } else {
          const ref = {
            get: () => value.get(k),
            set: (v) => value.set(k, v),
          };
          const box = new Ref(raw);
          Object.defineProperty(box, "value", {
            get: () => value.get(k),
            set: (v) => value.set(k, v),
          });
          void ref;
          out.push([k, deref(raw), box]);
        }
      }
      return out;
    }
    if (value instanceof PhpGenerator) {
      const out = [];
      value.rewind();
      while (value.valid()) {
        out.push([value.key(), value.current(), null]);
        value.next();
      }
      return out;
    }
    if (value instanceof PhpObject) {
      const def = this.classes.get(value.className.toLowerCase());
      if (def && def.isSubclassOf(this, "Iterator")) {
        const out = [];
        yield* this.callMethod(value, "rewind", [], env);
        for (;;) {
          const valid = yield* this.callMethod(value, "valid", [], env);
          if (!isTruthy(valid)) break;
          const key = yield* this.callMethod(value, "key", [], env);
          const current = yield* this.callMethod(value, "current", [], env);
          out.push([key, current, null]);
          yield* this.callMethod(value, "next", [], env);
        }
        return out;
      }
      if (value.className === "ArrayObject") {
        const data = value.getProp("__data");
        if (data instanceof PhpArray) return yield* this.iterableEntries(data, env);
      }
      const out = [];
      for (const [k, v] of value.propEntries()) {
        if (k.startsWith("__")) continue;
        const propDef = def ? def.findProperty(this, k) : null;
        if (propDef && propDef.prop.visibility !== "public") {
          const scope = env.classScope;
          if (!scope || scope.toLowerCase() !== propDef.owner.name.toLowerCase()) {
            continue;
          }
        }
        out.push([k, v, null]);
      }
      return out;
    }
    return null;
  }
  *execSwitch(stmt, env) {
    const subject = yield* this.evalExpr(stmt.subject, env);
    let startIndex = -1;
    let defaultIndex = -1;
    for (let i = 0; i < stmt.cases.length; i++) {
      const c = stmt.cases[i];
      if (c.value === null) {
        if (defaultIndex < 0) defaultIndex = i;
        continue;
      }
      const caseValue = yield* this.evalExpr(c.value, env);
      if (looseEqual(subject, caseValue)) {
        startIndex = i;
        break;
      }
    }
    if (startIndex < 0) startIndex = defaultIndex;
    if (startIndex < 0) return;
    try {
      for (let i = startIndex; i < stmt.cases.length; i++) {
        yield* this.execStatements(stmt.cases[i].body, env);
      }
    } catch (err) {
      if (err instanceof BreakSignal) {
        if (err.level > 1) throw new BreakSignal(err.level - 1);
        return;
      }
      if (err instanceof ContinueSignal) {
        if (err.level > 1) throw new ContinueSignal(err.level - 1);
        throw new BreakSignal(1);
      }
      throw err;
    }
  }
  *execTry(stmt, env) {
    let pending = null;
    try {
      yield* this.execStatements(stmt.body, env);
    } catch (err) {
      if (err instanceof PhpThrow) {
        const obj = err.object;
        let handled = false;
        for (const catchClause of stmt.catches) {
          const matches = catchClause.types.some((typeName) => {
            const clean = typeName.replace(/^\\/, "");
            const def = this.classes.get(obj.className.toLowerCase());
            if (def) return def.isSubclassOf(this, clean);
            return obj.className.toLowerCase() === clean.toLowerCase();
          });
          if (matches) {
            if (catchClause.varName) env.setVar(catchClause.varName, obj);
            try {
              yield* this.execStatements(catchClause.body, env);
            } catch (inner) {
              pending = inner;
            }
            handled = true;
            break;
          }
        }
        if (!handled) pending = err;
      } else {
        pending = err;
      }
    }
    if (stmt.finallyBody) {
      yield* this.execStatements(stmt.finallyBody, env);
    }
    if (pending) throw pending;
  }
  declareFunction(stmt, env) {
    const key = stmt.name.toLowerCase();
    if (this.functions.has(key) || this.nativeFunctions.has(key)) {
      throw this.makeError("Error", `Cannot redeclare ${stmt.name}()`);
    }
    this.functions.set(key, {
      name: stmt.name,
      params: stmt.params,
      body: stmt.body,
      returnType: stmt.returnType,
      staticVars: new Map(),
      line: stmt.line,
    });
    void env;
  }
  *declareClass(stmt, env) {
    const def = new ClassDef(stmt.name);
    def.parent = stmt.parent ? stmt.parent.replace(/^\\/, "") : null;
    def.interfaces = stmt.interfaces.map((i) => i.replace(/^\\/, ""));
    def.abstract = stmt.abstract;
    def.final = stmt.final;
    if (def.parent) {
      const parentDef = this.classes.get(def.parent.toLowerCase());
      if (parentDef && parentDef.final) {
        throw this.makeError("Error", `Class ${stmt.name} cannot extend final class ${def.parent}`);
      }
    }
    this.classes.set(stmt.name.toLowerCase(), def);
    yield* this.applyClassMembers(def, stmt.members, env);
    this.checkAbstractImplementation(def);
  }
  *declareInterface(stmt, env) {
    const def = new ClassDef(stmt.name);
    def.isInterface = true;
    def.interfaces = stmt.parents.map((p) => p.replace(/^\\/, ""));
    def.abstract = true;
    this.classes.set(stmt.name.toLowerCase(), def);
    yield* this.applyClassMembers(def, stmt.members, env);
  }
  *declareTrait(stmt, env) {
    const def = new ClassDef(stmt.name);
    def.isTrait = true;
    this.classes.set(stmt.name.toLowerCase(), def);
    yield* this.applyClassMembers(def, stmt.members, env);
  }
  *declareEnum(stmt, env) {
    const def = new ClassDef(stmt.name);
    def.isEnum = true;
    def.final = true;
    def.interfaces = stmt.interfaces.map((i) => i.replace(/^\\/, ""));
    def.enumCases = stmt.cases;
    this.classes.set(stmt.name.toLowerCase(), def);
    yield* this.applyClassMembers(def, stmt.members, env);
    for (const enumCase of stmt.cases) {
      const obj = new PhpObject(stmt.name, def);
      obj.setProp("name", enumCase.name);
      if (enumCase.value) {
        const value = yield* this.evalExpr(enumCase.value, env);
        obj.setProp("value", value);
      }
      def.consts.set(enumCase.name, { value: obj, visibility: "public" });
    }
    this.addNativeStaticMethod(def, "cases", function* (interp) {
      const arr = new PhpArray();
      for (const c of def.enumCases) {
        arr.append(def.consts.get(c.name).value);
      }
      return arr;
    });
    this.addNativeStaticMethod(def, "from", function* (interp, self, args) {
      for (const c of def.enumCases) {
        const obj = def.consts.get(c.name).value;
        if (strictEqual(obj.getProp("value"), args[0])) return obj;
      }
      throw interp.makeError("ValueError", "Enum case not found");
    });
    this.addNativeStaticMethod(def, "tryFrom", function* (interp, self, args) {
      for (const c of def.enumCases) {
        const obj = def.consts.get(c.name).value;
        if (strictEqual(obj.getProp("value"), args[0])) return obj;
      }
      return null;
    });
  }
  checkAbstractImplementation(def) {
    if (def.abstract || def.isInterface || def.isTrait) return;
    const required = new Map();
    for (const ancestor of def.ancestors(this)) {
      for (const [key, method] of ancestor.methods) {
        if (method.abstract && !required.has(key)) required.set(key, method);
      }
    }
    for (const ifaceName of def.allInterfaces(this)) {
      const idef = this.classes.get(ifaceName.toLowerCase());
      if (!idef) continue;
      for (const [key, method] of idef.methods) {
        if (!required.has(key)) required.set(key, method);
      }
    }
    for (const [key, method] of required) {
      const found = def.findMethod(this, method.name);
      if (!found || found.method.abstract) {
        throw this.makeError(
          "Error",
          `Class ${def.name} contains abstract method ${method.name} and must be declared abstract`,
        );
      }
      void key;
    }
  }
  *applyClassMembers(def, members, env) {
    for (const member of members) {
      if (member.kind === "trait_use") {
        yield* this.applyTraitUse(def, member, env);
      } else if (member.kind === "method") {
        def.addMethod({
          name: member.name,
          params: member.params,
          body: member.body,
          returnType: member.returnType,
          visibility: member.visibility,
          static: member.static,
          abstract: member.abstract,
          final: member.final,
          native: null,
          ownerName: def.name,
          staticVars: new Map(),
          line: member.line,
        });
      } else if (member.kind === "property") {
        for (const prop of member.props) {
          def.properties.set(prop.name, {
            name: prop.name,
            visibility: member.visibility,
            static: member.static,
            readonly: member.readonly,
            type: member.type,
            init: prop.init,
          });
          if (member.static) {
            const init = prop.init ? yield* this.evalExpr(prop.init, env) : null;
            def.staticProps.set(prop.name, new Ref(cloneValue(init)));
          }
        }
      } else if (member.kind === "class_const") {
        for (const c of member.consts) {
          const constEnv = new Env(this, { classScope: def.name });
          const value = yield* this.evalExpr(c.value, constEnv);
          def.consts.set(c.name, { value: cloneValue(value), visibility: member.visibility });
        }
      }
    }
  }
  *applyTraitUse(def, member, env) {
    const traitDefs = member.traits.map((name) => {
      const clean = name.replace(/^\\/, "");
      const traitDef = this.classes.get(clean.toLowerCase());
      if (!traitDef) {
        throw this.makeError("Error", `Trait "${clean}" not found`);
      }
      def.traitsUsed.push(clean);
      return traitDef;
    });
    const insteadof = member.adaptations.filter((a) => a.kind === "insteadof");
    const aliases = member.adaptations.filter((a) => a.kind === "alias");
    const methodOwners = new Map();
    for (const traitDef of traitDefs) {
      for (const [key, method] of traitDef.methods) {
        if (!methodOwners.has(key)) methodOwners.set(key, []);
        methodOwners.get(key).push({ traitDef, method });
      }
    }
    for (const [key, owners] of methodOwners) {
      let chosen = owners[0];
      if (owners.length > 1) {
        const rule = insteadof.find((a) => a.method.toLowerCase() === key);
        if (rule) {
          const winner = owners.find(
            (o) => o.traitDef.name.toLowerCase() === rule.trait.replace(/^\\/, "").toLowerCase(),
          );
          if (winner) chosen = winner;
        } else if (!def.methods.has(key)) {
          throw this.makeError(
            "Error",
            `Trait method ${owners[0].method.name} has not been applied because of collision`,
          );
        }
      }
      if (!def.methods.has(key)) {
        def.addMethod({ ...chosen.method, ownerName: def.name, staticVars: new Map() });
      }
    }
    for (const alias of aliases) {
      const methodKey = alias.method.toLowerCase();
      let source = null;
      if (alias.trait) {
        const traitDef = this.classes.get(alias.trait.replace(/^\\/, "").toLowerCase());
        if (traitDef) source = traitDef.methods.get(methodKey);
      } else {
        for (const traitDef of traitDefs) {
          if (traitDef.methods.has(methodKey)) {
            source = traitDef.methods.get(methodKey);
            break;
          }
        }
      }
      if (!source) continue;
      if (alias.alias) {
        def.addMethod({
          ...source,
          name: alias.alias,
          visibility: alias.visibility || source.visibility,
          ownerName: def.name,
          staticVars: new Map(),
        });
      } else if (alias.visibility && def.methods.has(methodKey)) {
        const existing = def.methods.get(methodKey);
        def.methods.set(methodKey, { ...existing, visibility: alias.visibility });
      }
    }
    for (const traitDef of traitDefs) {
      for (const [name, prop] of traitDef.properties) {
        if (!def.properties.has(name)) {
          def.properties.set(name, { ...prop });
          if (prop.static) {
            const init = prop.init ? yield* this.evalExpr(prop.init, env) : null;
            def.staticProps.set(name, new Ref(cloneValue(init)));
          }
        }
      }
      for (const [name, entry] of traitDef.consts) {
        if (!def.consts.has(name)) def.consts.set(name, entry);
      }
    }
  }
  resolveClassName(name, env) {
    let clean = String(name).replace(/^\\/, "");
    const lower = clean.toLowerCase();
    if (lower === "self" || lower === "static") {
      return env && env.classScope ? env.classScope : clean;
    }
    if (lower === "parent") {
      if (env && env.classScope) {
        const def = this.classes.get(env.classScope.toLowerCase());
        if (def && def.parent) return def.parent;
      }
      return clean;
    }
    const def = this.classes.get(lower);
    return def ? def.name : clean;
  }
  checkVisibility(memberVisibility, ownerName, env, what) {
    if (memberVisibility === "public") return;
    const scope = env ? env.classScope : null;
    if (memberVisibility === "private") {
      if (scope && scope.toLowerCase() === ownerName.toLowerCase()) return;
      throw this.makeError("Error", `Cannot access private ${what} ${ownerName}`);
    }
    if (memberVisibility === "protected") {
      if (!scope) {
        throw this.makeError("Error", `Cannot access protected ${what} ${ownerName}`);
      }
      const scopeDef = this.classes.get(scope.toLowerCase());
      const ownerDef = this.classes.get(ownerName.toLowerCase());
      if (scopeDef && ownerDef) {
        if (scopeDef.isSubclassOf(this, ownerName)) return;
        if (ownerDef.isSubclassOf(this, scope)) return;
      }
      if (scope.toLowerCase() === ownerName.toLowerCase()) return;
      throw this.makeError("Error", `Cannot access protected ${what} ${ownerName}`);
    }
  }
  *evalExpr(node, env) {
    this.tick();
    switch (node.kind) {
      case "number":
        return node.value;
      case "string":
        return node.value;
      case "bool":
        return node.value;
      case "null":
        return null;
      case "literal_key":
        return node.value;
      case "interp": {
        let out = "";
        for (const part of node.parts) {
          if (part.kind === "lit") out += part.value;
          else {
            this.suppressWarnings += 1;
            try {
              const value = yield* this.evalExpr(part.expr, env);
              out += toPhpString(value, this);
            } finally {
              this.suppressWarnings -= 1;
            }
          }
        }
        return out;
      }
      case "backtick": {
        let command = "";
        for (const part of node.parts) {
          if (part.kind === "lit") command += part.value;
          else {
            const value = yield* this.evalExpr(part.expr, env);
            command += toPhpString(value, this);
          }
        }
        if (this.shellProvider) return this.shellProvider(command);
        this.warn("Backtick execution is disabled in PawPHP");
        return null;
      }
      case "var": {
        let name = node.name;
        if (node.dollars && node.dollars > 1) {
          for (let i = 1; i < node.dollars; i++) {
            const inner = env.getVar(name);
            name = toPhpString(inner === undefined ? null : inner, this);
          }
        }
        if (name === "this") {
          if (!env.thisObj) {
            throw this.makeError("Error", "Using $this when not in object context");
          }
          return env.thisObj;
        }
        if (name === "GLOBALS") return this.globalsArray();
        if (SUPERGLOBALS.includes(name) && !env.hasVar(name)) {
          return this.globalEnv.getVar(name) ?? new PhpArray();
        }
        const value = env.getVar(name);
        if (value === undefined) {
          this.warn(`Undefined variable $${name}`);
          return null;
        }
        return value;
      }
      case "var_expr": {
        const nameValue = yield* this.evalExpr(node.expr, env);
        const name = toPhpString(nameValue, this);
        const value = env.getVar(name);
        if (value === undefined) {
          this.warn(`Undefined variable $${name}`);
          return null;
        }
        return value;
      }
      case "const": {
        return yield* this.evalConst(node.name, env, node);
      }
      case "array": {
        const arr = new PhpArray();
        for (const item of node.items) {
          if (item.spread) {
            const spreadValue = yield* this.evalExpr(item.value, env);
            const spreadArr = deref(spreadValue);
            if (spreadArr instanceof PhpArray) {
              for (const [k, v] of spreadArr.entries()) {
                if (typeof k === "number") arr.append(cloneValue(v));
                else arr.set(k, cloneValue(v));
              }
            } else if (spreadArr instanceof PhpObject) {
              const entries = yield* this.iterableEntries(spreadArr, env);
              for (const [k, v] of entries || []) arr.set(k, cloneValue(v));
            }
            continue;
          }
          if (item.byRef) {
            const ref = yield* this.refForTarget(item.value, env);
            if (item.key) {
              const key = yield* this.evalExpr(item.key, env);
              arr.map.set(normalizeArrayKey(key), ref);
              const nk = normalizeArrayKey(key);
              if (typeof nk === "number" && nk >= arr.nextIndex) arr.nextIndex = nk + 1;
            } else {
              const key = arr.nextIndex;
              arr.map.set(key, ref);
              arr.nextIndex = key + 1;
            }
            continue;
          }
          const value = yield* this.evalExpr(item.value, env);
          if (item.key) {
            const key = yield* this.evalExpr(item.key, env);
            arr.set(key, cloneValue(value));
          } else {
            arr.append(cloneValue(value));
          }
        }
        return arr;
      }
      case "assign":
        return yield* this.evalAssign(node, env);
      case "binary":
        return yield* this.evalBinary(node, env);
      case "unary":
        return yield* this.evalUnary(node, env);
      case "cast": {
        const value = yield* this.evalExpr(node.expr, env);
        return castValue(value, node.castType, this);
      }
      case "ternary": {
        const cond = yield* this.evalExpr(node.cond, env);
        if (isTruthy(cond)) {
          if (node.thenExpr) return yield* this.evalExpr(node.thenExpr, env);
          return cond;
        }
        return yield* this.evalExpr(node.elseExpr, env);
      }
      case "coalesce": {
        const isset = yield* this.issetExpr(node.left, env);
        if (!isset) return yield* this.evalExpr(node.right, env);
        const value = yield* this.evalExpr(node.left, env);
        if (value === null || value === undefined) {
          return yield* this.evalExpr(node.right, env);
        }
        return value;
      }
      case "isset": {
        for (const arg of node.args) {
          const ok = yield* this.issetExpr(arg, env);
          if (!ok) return false;
        }
        return true;
      }
      case "empty": {
        const arg = node.args[0];
        const isset = yield* this.issetExpr(arg, env);
        if (!isset) return true;
        this.suppressWarnings += 1;
        try {
          const value = yield* this.evalExpr(arg, env);
          return !isTruthy(value);
        } finally {
          this.suppressWarnings -= 1;
        }
      }
      case "print_expr": {
        const value = yield* this.evalExpr(node.expr, env);
        this.emit(toPhpString(value, this));
        return 1;
      }
      case "index":
        return yield* this.evalIndex(node, env);
      case "prop":
        return yield* this.evalProp(node, env);
      case "method_call":
        return yield* this.evalMethodCall(node, env);
      case "func_call":
        return yield* this.evalFuncCall(node, env);
      case "call":
        return yield* this.evalCall(node, env);
      case "static_call":
        return yield* this.evalStaticCall(node, env);
      case "static_prop": {
        const ref = yield* this.refForTarget(node, env);
        return deref(ref.get());
      }
      case "class_const_access":
        return yield* this.evalClassConst(node, env);
      case "new":
      case "new_dynamic":
        return yield* this.evalNew(node, env);
      case "new_anon":
        return yield* this.evalNewAnon(node, env);
      case "clone": {
        const value = yield* this.evalExpr(node.expr, env);
        const obj = deref(value);
        if (!(obj instanceof PhpObject)) {
          throw this.makeError("Error", "__clone method called on non-object");
        }
        const copy = obj.cloneShallow();
        const def = this.classes.get(copy.className.toLowerCase());
        if (def && def.findMethod(this, "__clone")) {
          yield* this.callMethod(copy, "__clone", [], env);
        }
        return copy;
      }
      case "instanceof": {
        const value = yield* this.evalExpr(node.expr, env);
        const obj = deref(value);
        if (!(obj instanceof PhpObject) && !(obj instanceof PhpClosure) && !(obj instanceof PhpGenerator)) {
          return false;
        }
        let className;
        if (node.classExpr.kind === "const") {
          className = node.classExpr.name;
        } else {
          const cv = yield* this.evalExpr(node.classExpr, env);
          className = cv instanceof PhpObject ? cv.className : toPhpString(cv, this);
        }
        const resolved = this.resolveClassName(className, env);
        const objClass = obj instanceof PhpClosure ? "Closure"
          : obj instanceof PhpGenerator ? "Generator" : obj.className;
        const def = this.classes.get(objClass.toLowerCase());
        if (!def) return objClass.toLowerCase() === resolved.toLowerCase();
        return def.isSubclassOf(this, resolved);
      }
      case "closure": {
        const captured = new Map();
        for (const useVar of node.useVars) {
          if (useVar.byRef) {
            captured.set(useVar.name, env.getCell(useVar.name));
          } else {
            const value = env.getVar(useVar.name);
            if (value === undefined) this.warn(`Undefined variable $${useVar.name}`);
            captured.set(useVar.name, new Ref(cloneValue(value ?? null)));
          }
        }
        return new PhpClosure({
          params: node.params,
          body: node.body,
          captured,
          thisObj: node.isStatic ? null : env.thisObj,
          classScope: env.classScope,
          isStatic: node.isStatic,
          returnType: node.returnType,
          line: node.line,
        });
      }
      case "arrow": {
        const captured = new Map();
        for (const [name, cell] of env.vars) {
          captured.set(name, new Ref(cloneValue(deref(cell))));
        }
        return new PhpClosure({
          params: node.params,
          exprBody: node.expr,
          captured,
          thisObj: node.isStatic ? null : env.thisObj,
          classScope: env.classScope,
          isStatic: node.isStatic,
          returnType: node.returnType,
          line: node.line,
        });
      }
      case "match": {
        const subject = yield* this.evalExpr(node.subject, env);
        for (const arm of node.arms) {
          if (arm.conds === null) {
            return yield* this.evalExpr(arm.value, env);
          }
          for (const condExpr of arm.conds) {
            const condValue = yield* this.evalExpr(condExpr, env);
            if (strictEqual(subject, condValue)) {
              return yield* this.evalExpr(arm.value, env);
            }
          }
        }
        throw this.makeError("UnhandledMatchError", "Unhandled match case");
      }
      case "yield": {
        const value = node.value ? yield* this.evalExpr(node.value, env) : null;
        const key = node.key ? yield* this.evalExpr(node.key, env) : null;
        const sent = yield { __pawYield: true, value: cloneValue(value), key, hasKey: Boolean(node.key) };
        return sent === undefined ? null : sent;
      }
      case "yield_from": {
        const source = yield* this.evalExpr(node.expr, env);
        const entries = yield* this.iterableEntries(source, env);
        if (!entries) {
          throw this.makeError("Error", "Can use yield from only with arrays and Traversables");
        }
        let last = null;
        for (const [k, v] of entries) {
          last = yield { __pawYield: true, value: cloneValue(v), key: k, hasKey: true };
        }
        if (deref(source) instanceof PhpGenerator) {
          return deref(source).getReturn();
        }
        return last === undefined ? null : last;
      }
      case "throw_expr": {
        const value = yield* this.evalExpr(node.expr, env);
        throw this.toThrow(value);
      }
      case "eval": {
        const code = yield* this.evalExpr(node.expr, env);
        const ast = parseFragment(toPhpString(code, this));
        try {
          const result = yield* this.execStatements(ast.body, env);
          return result === undefined ? null : result;
        } catch (err) {
          if (err instanceof ReturnSignal) return err.value;
          throw err;
        }
      }
      case "include": {
        const pathValue = yield* this.evalExpr(node.expr, env);
        const path = toPhpString(pathValue, this);
        if ((node.mode === "include_once" || node.mode === "require_once") &&
          this.includedFiles.has(path)) {
          return true;
        }
        let source = null;
        if (this.fileProvider) source = this.fileProvider(path);
        if (source === null || source === undefined) {
          if (node.mode.startsWith("require")) {
            throw this.makeError("Error", `Failed opening required '${path}'`);
          }
          this.warn(`include(${path}): Failed to open stream`);
          return false;
        }
        this.includedFiles.add(path);
        const ast = parse(String(source));
        try {
          const result = yield* this.execStatements(ast.body, env);
          return result === undefined || result === null ? 1 : result;
        } catch (err) {
          if (err instanceof ReturnSignal) return err.value;
          throw err;
        }
      }
      case "pre_incdec": {
        const ref = yield* this.refForTarget(node.expr, env);
        const next = node.op === "++"
          ? incrementValue(ref.get())
          : decrementValue(ref.get());
        ref.set(next);
        return next;
      }
      case "post_incdec": {
        const ref = yield* this.refForTarget(node.expr, env);
        const old = deref(ref.get());
        const next = node.op === "++"
          ? incrementValue(old)
          : decrementValue(old);
        ref.set(next);
        return old;
      }
      default:
        throw this.makeError("Error", `Unknown expression ${node.kind}`);
    }
  }
  *evalConst(name, env, node) {
    const clean = name.replace(/^\\/, "");
    const lower = clean.toLowerCase();
    if (lower === "self" || lower === "static" || lower === "parent") {
      return this.resolveClassName(clean, env);
    }
    if (this.constants.has(clean)) return cloneValue(this.constants.get(clean));
    if (this.constants.has(lower)) return cloneValue(this.constants.get(lower));
    for (const [key, value] of this.constants) {
      if (key.toLowerCase() === lower) return cloneValue(value);
    }
    if (clean === "__LINE__") return node ? node.line || 0 : 0;
    if (clean === "__FILE__") return "pawphp";
    if (clean === "__DIR__") return ".";
    if (clean === "__CLASS__") return env.classScope || "";
    if (clean === "__METHOD__") {
      return env.classScope && env.functionName
        ? `${env.classScope}::${env.functionName}` : (env.functionName || "");
    }
    if (clean === "__FUNCTION__") return env.functionName || "";
    if (clean === "__NAMESPACE__") return "";
    throw this.makeError("Error", `Undefined constant "${clean}"`);
  }
  *issetExpr(node, env) {
    if (node.kind === "var") {
      if (node.name === "this") return Boolean(env.thisObj);
      if (SUPERGLOBALS.includes(node.name)) {
        const v = this.globalEnv.getVar(node.name);
        return v !== undefined && v !== null;
      }
      const value = env.getVar(node.name);
      return value !== undefined && value !== null;
    }
    if (node.kind === "index") {
      const targetOk = yield* this.issetExpr(node.target, env);
      if (!targetOk && node.target.kind !== "var") {
        this.suppressWarnings += 1;
        try {
          const t = yield* this.evalExpr(node.target, env);
          if (t === null || t === undefined) return false;
        } finally {
          this.suppressWarnings -= 1;
        }
      }
      this.suppressWarnings += 1;
      try {
        const target = yield* this.evalExpr(node.target, env);
        const key = node.index ? yield* this.evalExpr(node.index, env) : null;
        const t = deref(target);
        if (t instanceof PhpArray) return t.isset(key);
        if (typeof t === "string" && typeof key === "number") {
          return key >= 0 && key < [...t].length;
        }
        if (t instanceof PhpObject) {
          const def = this.classes.get(t.className.toLowerCase());
          if (def && def.findMethod(this, "offsetExists")) {
            const result = yield* this.callMethod(t, "offsetExists", [key], env);
            return isTruthy(result);
          }
        }
        return false;
      } finally {
        this.suppressWarnings -= 1;
      }
    }
    if (node.kind === "prop") {
      this.suppressWarnings += 1;
      try {
        const target = yield* this.evalExpr(node.target, env);
        const obj = deref(target);
        if (!(obj instanceof PhpObject)) return false;
        const name = node.dynamic
          ? toPhpString(yield* this.evalExpr(node.name, env), this)
          : node.name;
        if (obj.hasProp(name)) return obj.getProp(name) !== null;
        const def = this.classes.get(obj.className.toLowerCase());
        if (def && def.findMethod(this, "__isset")) {
          const result = yield* this.callMethod(obj, "__isset", [name], env);
          return isTruthy(result);
        }
        return false;
      } finally {
        this.suppressWarnings -= 1;
      }
    }
    this.suppressWarnings += 1;
    try {
      const value = yield* this.evalExpr(node, env);
      return value !== null && value !== undefined;
    } finally {
      this.suppressWarnings -= 1;
    }
  }
  *evalAssign(node, env) {
    if (node.op === "=" && node.byRef) {
      const sourceRef = yield* this.refForTarget(node.value, env);
      if (node.target.kind === "var") {
        env.defineRef(node.target.name, sourceRef);
        return deref(sourceRef.get());
      }
      const targetRef = yield* this.refForTarget(node.target, env);
      targetRef.set(sourceRef);
      return deref(sourceRef.get());
    }
    if (node.target.kind === "array") {
      const value = yield* this.evalExpr(node.value, env);
      yield* this.assignDestructuring(node.target, value, env);
      return value;
    }
    if (node.op === "??=") {
      const isset = yield* this.issetExpr(node.target, env);
      if (isset) {
        const current = yield* this.evalExpr(node.target, env);
        if (current !== null && current !== undefined) return current;
      }
      const value = yield* this.evalExpr(node.value, env);
      yield* this.assignToTarget(node.target, cloneValue(value), env, true);
      return value;
    }
    if (node.op === "=") {
      const value = yield* this.evalExpr(node.value, env);
      yield* this.assignToTarget(node.target, cloneValue(value), env, true);
      return deref(value);
    }
    const current = yield* this.evalExpr(node.target, env);
    const rhs = yield* this.evalExpr(node.value, env);
    const baseOp = node.op.slice(0, -1);
    const result = this.applyBinary(baseOp, current, rhs, env);
    yield* this.assignToTarget(node.target, result, env, true);
    return result;
  }
  *assignDestructuring(arrayNode, value, env) {
    const source = deref(value);
    let entries = [];
    if (source instanceof PhpArray) entries = source.entries();
    else if (source instanceof PhpObject) {
      entries = yield* this.iterableEntries(source, env) || [];
    }
    const byKey = new Map(entries.map(([k, v]) => [k, v]));
    let position = 0;
    for (const item of arrayNode.items) {
      let itemValue;
      if (item.key) {
        const key = yield* this.evalExpr(item.key, env);
        itemValue = byKey.has(normalizeArrayKey(key)) ? byKey.get(normalizeArrayKey(key)) : null;
      } else {
        itemValue = byKey.has(position) ? byKey.get(position) : null;
        position += 1;
      }
      if (item.value.kind === "array") {
        yield* this.assignDestructuring(item.value, itemValue, env);
      } else {
        yield* this.assignToTarget(item.value, cloneValue(itemValue), env, true);
      }
    }
  }
  *assignToTarget(target, value, env, createPath) {
    if (target.kind === "var") {
      let name = target.name;
      if (target.dollars && target.dollars > 1) {
        for (let i = 1; i < target.dollars; i++) {
          name = toPhpString(env.getVar(name) ?? null, this);
        }
      }
      if (name === "this") {
        throw this.makeError("Error", "Cannot re-assign $this");
      }
      if (SUPERGLOBALS.includes(name) && env !== this.globalEnv && !env.hasVar(name)) {
        this.globalEnv.setVar(name, value);
        return value;
      }
      env.setVar(name, value);
      return value;
    }
    if (target.kind === "var_expr") {
      const name = toPhpString(yield* this.evalExpr(target.expr, env), this);
      env.setVar(name, value);
      return value;
    }
    if (target.kind === "array") {
      yield* this.assignDestructuring(target, value, env);
      return value;
    }
    const ref = yield* this.refForTarget(target, env, createPath);
    ref.set(value);
    return value;
  }
  *refForTarget(target, env, createPath = true) {
    if (target.kind === "var") {
      let name = target.name;
      if (target.dollars && target.dollars > 1) {
        for (let i = 1; i < target.dollars; i++) {
          name = toPhpString(env.getVar(name) ?? null, this);
        }
      }
      if (SUPERGLOBALS.includes(name) && !env.hasVar(name)) {
        return this.globalEnv.getCell(name);
      }
      return env.getCell(name);
    }
    if (target.kind === "var_expr") {
      const name = toPhpString(yield* this.evalExpr(target.expr, env), this);
      return env.getCell(name);
    }
    if (target.kind === "index") {
      return yield* this.indexRef(target, env, createPath);
    }
    if (target.kind === "prop") {
      return yield* this.propRef(target, env);
    }
    if (target.kind === "static_prop") {
      const className = yield* this.classNameOfTarget(target.target, env);
      const resolved = this.resolveClassName(className, env);
      const def = this.classes.get(resolved.toLowerCase());
      if (!def) throw this.makeError("Error", `Class "${resolved}" not found`);
      const found = def.findProperty(this, target.name);
      if (!found) {
        throw this.makeError("Error", `Access to undeclared static property ${resolved}::$${target.name}`);
      }
      this.checkVisibility(found.prop.visibility, found.owner.name, env, "property");
      const owner = found.owner;
      if (!owner.staticProps.has(target.name)) {
        owner.staticProps.set(target.name, new Ref(null));
      }
      return owner.staticProps.get(target.name);
    }
    if (target.kind === "func_call" || target.kind === "method_call" ||
      target.kind === "static_call" || target.kind === "call") {
      const value = yield* this.evalExpr(target, env);
      return new Ref(value);
    }
    throw this.makeError("Error", "Cannot use temporary expression in write context");
  }
  *indexRef(node, env, createPath) {
    if (node.target.kind === "var" || node.target.kind === "index" ||
      node.target.kind === "prop" || node.target.kind === "static_prop") {
      const parentRef = yield* this.refForTarget(node.target, env, createPath);
      let container = deref(parentRef.get());
      if (container === null || container === undefined || container === false) {
        if (!createPath) return new Ref(null);
        container = new PhpArray();
        parentRef.set(container);
      }
      if (typeof container === "string") {
        const key = node.index ? yield* this.evalExpr(node.index, env) : null;
        const idx = toInt(key);
        const interp = this;
        const box = new Ref(container[idx] || "");
        Object.defineProperty(box, "value", {
          get() {
            const s = deref(parentRef.get());
            return typeof s === "string" ? (s[idx] || "") : "";
          },
          set(v) {
            const s = String(deref(parentRef.get()) || "");
            const chars = [...s];
            while (chars.length <= idx) chars.push(" ");
            chars[idx] = toPhpString(v, interp)[0] || "";
            parentRef.set(chars.join(""));
          },
        });
        return box;
      }
      if (container instanceof PhpObject) {
        const key = node.index ? yield* this.evalExpr(node.index, env) : null;
        const box = new Ref(null);
        const interp = this;
        const gen = function* () {
          return yield* interp.callMethod(container, "offsetGet", [key], env);
        };
        void gen;
        box.set(yield* this.callMethod(container, "offsetGet", [key], env));
        const originalSet = box.set.bind(box);
        box.set = (v) => {
          originalSet(v);
          const g = interp.callMethod(container, "offsetSet", [key, v], env);
          interp.drive(g);
          return v;
        };
        return box;
      }
      if (!(container instanceof PhpArray)) {
        throw this.makeError("Error", `Cannot use ${typeNameForError(container)} as array`);
      }
      const key = node.index ? yield* this.evalExpr(node.index, env) : null;
      if (key === null || key === undefined) {
        const newKey = container.append(null);
        const box = new Ref(null);
        container.map.set(newKey, box);
        return box;
      }
      const normalized = normalizeArrayKey(key);
      const existing = container.map.get(normalized);
      if (existing instanceof Ref) return existing;
      const box = new Ref(existing === undefined ? null : existing);
      container.map.set(normalized, box);
      if (typeof normalized === "number" && normalized >= container.nextIndex) {
        container.nextIndex = normalized + 1;
      }
      return box;
    }
    const targetValue = yield* this.evalExpr(node.target, env);
    const container = deref(targetValue);
    const key = node.index ? yield* this.evalExpr(node.index, env) : null;
    if (container instanceof PhpArray) {
      if (key === null) {
        const newKey = container.append(null);
        const box = new Ref(null);
        container.map.set(newKey, box);
        return box;
      }
      const normalized = normalizeArrayKey(key);
      const existing = container.map.get(normalized);
      if (existing instanceof Ref) return existing;
      const box = new Ref(existing === undefined ? null : existing);
      container.map.set(normalized, box);
      return box;
    }
    if (container instanceof PhpObject) {
      const box = new Ref(yield* this.callMethod(container, "offsetGet", [key], env));
      const interp = this;
      box.set = (v) => {
        const g = interp.callMethod(container, "offsetSet", [key, v], env);
        interp.drive(g);
        return v;
      };
      return box;
    }
    return new Ref(null);
  }
  *propRef(node, env) {
    const targetValue = yield* this.evalExpr(node.target, env);
    const obj = deref(targetValue);
    if (obj === null || obj === undefined) {
      if (node.nullsafe) return new Ref(null);
      throw this.makeError("Error", "Attempt to assign property on null");
    }
    if (!(obj instanceof PhpObject)) {
      throw this.makeError("Error", `Attempt to assign property on ${typeNameForError(obj)}`);
    }
    const name = node.dynamic
      ? toPhpString(yield* this.evalExpr(node.name, env), this)
      : node.name;
    const def = this.classes.get(obj.className.toLowerCase());
    const found = def ? def.findProperty(this, name) : null;
    if (found) {
      try {
        this.checkVisibility(found.prop.visibility, found.owner.name, env, "property");
      } catch (err) {
        if (def && def.findMethod(this, "__set")) {
          const box = new Ref(null);
          const interp = this;
          box.set = (v) => {
            const g = interp.callMethod(obj, "__set", [name, v], env);
            interp.drive(g);
            return v;
          };
          return box;
        }
        throw err;
      }
      if (found.prop.readonly && obj.hasProp(name) &&
        !(env.classScope && env.classScope.toLowerCase() === found.owner.name.toLowerCase() &&
          env.functionName === "__construct")) {
        const inConstructor = env.functionName === "__construct" &&
          env.classScope && env.classScope.toLowerCase() === found.owner.name.toLowerCase();
        if (!inConstructor) {
          throw this.makeError("Error", `Cannot modify readonly property ${obj.className}::$${name}`);
        }
      }
    } else if (def && def.findMethod(this, "__set")) {
      const box = new Ref(obj.getProp(name));
      const interp = this;
      box.set = (v) => {
        const g = interp.callMethod(obj, "__set", [name, v], env);
        interp.drive(g);
        return v;
      };
      return box;
    }
    const existing = obj.props.get(name);
    if (existing instanceof Ref) return existing;
    const box = new Ref(existing === undefined ? null : existing);
    obj.props.set(name, box);
    return box;
  }
  *unsetTarget(target, env) {
    if (target.kind === "var") {
      env.vars.delete(target.name);
      return;
    }
    if (target.kind === "index") {
      const container = yield* this.evalExpr(target.target, env);
      const key = target.index ? yield* this.evalExpr(target.index, env) : null;
      const c = deref(container);
      if (c instanceof PhpArray) c.delete(key);
      else if (c instanceof PhpObject) {
        yield* this.callMethod(c, "offsetUnset", [key], env);
      }
      return;
    }
    if (target.kind === "prop") {
      const container = yield* this.evalExpr(target.target, env);
      const obj = deref(container);
      if (obj instanceof PhpObject) {
        const name = target.dynamic
          ? toPhpString(yield* this.evalExpr(target.name, env), this)
          : target.name;
        const def = this.classes.get(obj.className.toLowerCase());
        if (def && def.findMethod(this, "__unset") && !obj.hasProp(name)) {
          yield* this.callMethod(obj, "__unset", [name], env);
        } else {
          obj.deleteProp(name);
        }
      }
    }
  }
  *evalIndex(node, env) {
    const target = yield* this.evalExpr(node.target, env);
    const container = deref(target);
    const key = node.index ? yield* this.evalExpr(node.index, env) : null;
    if (container === null || container === undefined) {
      this.warn("Trying to access array offset on value of type null");
      return null;
    }
    if (container instanceof PhpArray) {
      if (key === null) {
        this.warn("Cannot use [] for reading");
        return null;
      }
      if (!container.has(key)) {
        this.warn(`Undefined array key ${JSON.stringify(key)}`);
        return null;
      }
      return container.get(key);
    }
    if (typeof container === "string") {
      const idx = toInt(key);
      const chars = [...container];
      if (idx < 0) {
        const fromEnd = chars.length + idx;
        return fromEnd >= 0 ? chars[fromEnd] : "";
      }
      if (idx >= chars.length) {
        this.warn(`Uninitialized string offset ${idx}`);
        return "";
      }
      return chars[idx];
    }
    if (container instanceof PhpObject) {
      const def = this.classes.get(container.className.toLowerCase());
      if (def && def.findMethod(this, "offsetGet")) {
        return yield* this.callMethod(container, "offsetGet", [key], env);
      }
      throw this.makeError("Error", `Cannot use object of type ${container.className} as array`);
    }
    this.warn(`Trying to access array offset on value of type ${typeNameForError(container)}`);
    return null;
  }
  *evalProp(node, env) {
    const target = yield* this.evalExpr(node.target, env);
    const obj = deref(target);
    if (obj === null || obj === undefined) {
      if (node.nullsafe) return null;
      this.warn("Attempt to read property on null");
      return null;
    }
    const name = node.dynamic
      ? toPhpString(yield* this.evalExpr(node.name, env), this)
      : node.name;
    if (obj instanceof PhpArray) {
      this.warn(`Attempt to read property "${name}" on array`);
      return null;
    }
    if (!(obj instanceof PhpObject)) {
      this.warn(`Attempt to read property "${name}" on ${typeNameForError(obj)}`);
      return null;
    }
    const def = this.classes.get(obj.className.toLowerCase());
    const found = def ? def.findProperty(this, name) : null;
    if (found) {
      try {
        this.checkVisibility(found.prop.visibility, found.owner.name, env, "property");
      } catch (err) {
        if (def.findMethod(this, "__get")) {
          return yield* this.callMethod(obj, "__get", [name], env);
        }
        throw err;
      }
      if (obj.hasProp(name)) return obj.getProp(name);
      this.warn(`Undefined property ${obj.className}::$${name}`);
      return null;
    }
    if (obj.hasProp(name)) return obj.getProp(name);
    if (def && def.findMethod(this, "__get")) {
      return yield* this.callMethod(obj, "__get", [name], env);
    }
    this.warn(`Undefined property ${obj.className}::$${name}`);
    return null;
  }
  *evalBinary(node, env) {
    const op = node.op;
    if (op === "&&" || op === "and") {
      const left = yield* this.evalExpr(node.left, env);
      if (!isTruthy(left)) return false;
      const right = yield* this.evalExpr(node.right, env);
      return isTruthy(right);
    }
    if (op === "||" || op === "or") {
      const left = yield* this.evalExpr(node.left, env);
      if (isTruthy(left)) return true;
      const right = yield* this.evalExpr(node.right, env);
      return isTruthy(right);
    }
    if (op === "xor") {
      const left = yield* this.evalExpr(node.left, env);
      const right = yield* this.evalExpr(node.right, env);
      return isTruthy(left) !== isTruthy(right);
    }
    const left = yield* this.evalExpr(node.left, env);
    const right = yield* this.evalExpr(node.right, env);
    return this.applyBinary(op, left, right, env);
  }
  applyBinary(op, left, right, env) {
    void env;
    switch (op) {
      case "+":
        return phpAdd(left, right, this);
      case "-":
        return toNumber(left) - toNumber(right);
      case "*":
        return toNumber(left) * toNumber(right);
      case "/": {
        const divisor = toNumber(right);
        if (divisor === 0) throw this.makeError("DivisionByZeroError", "Division by zero");
        const result = toNumber(left) / divisor;
        return result;
      }
      case "%": {
        const divisor = toInt(right);
        if (divisor === 0) throw this.makeError("DivisionByZeroError", "Modulo by zero");
        return toInt(left) % divisor;
      }
      case "**":
        return Math.pow(toNumber(left), toNumber(right));
      case ".":
        return toPhpString(left, this) + toPhpString(right, this);
      case "==":
        return looseEqual(left, right);
      case "!=":
      case "<>":
        return !looseEqual(left, right);
      case "===":
        return strictEqual(left, right);
      case "!==":
        return !strictEqual(left, right);
      case "<":
        return compareLoose(left, right) < 0;
      case ">":
        return compareLoose(left, right) > 0;
      case "<=":
        return compareLoose(left, right) <= 0;
      case ">=":
        return compareLoose(left, right) >= 0;
      case "<=>":
        return spaceship(left, right);
      case "&": {
        const l = deref(left);
        const r = deref(right);
        if (typeof l === "string" && typeof r === "string") {
          let out = "";
          const len = Math.min(l.length, r.length);
          for (let i = 0; i < len; i++) {
            out += String.fromCharCode(l.charCodeAt(i) & r.charCodeAt(i));
          }
          return out;
        }
        return toInt(l) & toInt(r);
      }
      case "|": {
        const l = deref(left);
        const r = deref(right);
        if (typeof l === "string" && typeof r === "string") {
          let out = "";
          const len = Math.max(l.length, r.length);
          for (let i = 0; i < len; i++) {
            out += String.fromCharCode((l.charCodeAt(i) || 0) | (r.charCodeAt(i) || 0));
          }
          return out;
        }
        return toInt(l) | toInt(r);
      }
      case "^": {
        const l = deref(left);
        const r = deref(right);
        if (typeof l === "string" && typeof r === "string") {
          let out = "";
          const len = Math.min(l.length, r.length);
          for (let i = 0; i < len; i++) {
            out += String.fromCharCode(l.charCodeAt(i) ^ r.charCodeAt(i));
          }
          return out;
        }
        return toInt(l) ^ toInt(r);
      }
      case "<<":
        return toInt(left) << toInt(right);
      case ">>":
        return toInt(left) >> toInt(right);
      default:
        throw this.makeError("Error", `Unknown operator ${op}`);
    }
  }
  *evalUnary(node, env) {
    if (node.op === "@") {
      this.suppressWarnings += 1;
      try {
        return yield* this.evalExpr(node.expr, env);
      } finally {
        this.suppressWarnings -= 1;
      }
    }
    const value = yield* this.evalExpr(node.expr, env);
    switch (node.op) {
      case "!":
        return !isTruthy(value);
      case "-":
        return -toNumber(value);
      case "+":
        return toNumber(value);
      case "~": {
        const v = deref(value);
        if (typeof v === "string") {
          let out = "";
          for (let i = 0; i < v.length; i++) {
            out += String.fromCharCode(~v.charCodeAt(i) & 0xff);
          }
          return out;
        }
        return ~toInt(v);
      }
      default:
        return value;
    }
  }
  *evalArgs(argNodes, env, paramDefs = null) {
    const values = [];
    const refs = [];
    const named = new Map();
    for (const arg of argNodes) {
      if (arg.spread) {
        const spreadValue = yield* this.evalExpr(arg.expr, env);
        const arr = deref(spreadValue);
        if (arr instanceof PhpArray) {
          for (const [k, v] of arr.entries()) {
            if (typeof k === "string") named.set(k, v);
            else {
              values.push(cloneValue(v));
              refs.push(null);
            }
          }
        } else if (arr instanceof PhpObject) {
          const entries = yield* this.iterableEntries(arr, env);
          for (const [k, v] of entries || []) {
            if (typeof k === "string") named.set(k, v);
            else {
              values.push(cloneValue(v));
              refs.push(null);
            }
          }
        }
        continue;
      }
      const paramIndex = values.length;
      const wantsRef = paramDefs && paramDefs[paramIndex] && paramDefs[paramIndex].byRef;
      let ref = null;
      if (wantsRef || (paramDefs === null && arg.expr.kind === "var")) {
        try {
          ref = yield* this.refForTarget(arg.expr, env);
        } catch {
          ref = null;
        }
      }
      const value = ref ? deref(ref.get()) : yield* this.evalExpr(arg.expr, env);
      if (arg.named) {
        named.set(arg.named, value);
        if (ref) named.set(`__ref_${arg.named}`, ref);
      } else {
        values.push(value);
        refs.push(ref);
      }
    }
    return { values, refs, named };
  }
  isRefTarget(node) {
    return ["var", "index", "prop", "static_prop", "var_expr"].includes(node.kind);
  }
  bindParams(params, argData, env, thisObj, classScope, functionName, staticVars) {
    const callEnv = new Env(this, {
      thisObj: thisObj || null,
      classScope: classScope || null,
      functionName: functionName || null,
      staticVars: staticVars || new Map(),
      args: argData.values.slice(),
    });
    const usedNamed = new Set();
    let position = 0;
    for (const param of params) {
      if (param.variadic) {
        const rest = new PhpArray();
        for (let i = position; i < argData.values.length; i++) {
          rest.append(cloneValue(argData.values[i]));
        }
        for (const [name, value] of argData.named) {
          if (name.startsWith("__ref_")) continue;
          if (!usedNamed.has(name)) rest.set(name, cloneValue(value));
        }
        callEnv.setVar(param.name, rest);
        position = argData.values.length;
        continue;
      }
      let value;
      let hasValue = false;
      let ref = null;
      if (argData.named.has(param.name)) {
        value = argData.named.get(param.name);
        ref = argData.named.get(`__ref_${param.name}`) || null;
        hasValue = true;
        usedNamed.add(param.name);
      } else if (position < argData.values.length) {
        value = argData.values[position];
        ref = argData.refs[position] || null;
        hasValue = true;
        position += 1;
      }
      if (!hasValue) {
        if (param.defaultValue) {
          value = this.drive(this.evalExpr(param.defaultValue, callEnv));
          hasValue = true;
        } else {
          throw this.makeError(
            "ArgumentCountError",
            `Too few arguments to function ${functionName || "closure"}(), missing $${param.name}`,
          );
        }
      }
      this.checkTypeHint(param.type, value, param.name, functionName);
      if (param.byRef && ref) {
        callEnv.defineRef(param.name, ref);
      } else {
        callEnv.setVar(param.name, cloneValue(value));
      }
      if (param.modifiers && param.modifiers.length > 0 && thisObj) {
        const visibility = param.modifiers.find((m) =>
          ["public", "private", "protected"].includes(m)) || "public";
        const def = this.classes.get(thisObj.className.toLowerCase());
        if (def && !def.properties.has(param.name)) {
          def.properties.set(param.name, {
            name: param.name, visibility, static: false,
            readonly: param.modifiers.includes("readonly"), type: param.type, init: null,
          });
        }
        thisObj.setProp(param.name, cloneValue(value));
      }
    }
    return callEnv;
  }
  checkTypeHint(type, value, paramName, functionName) {
    if (!type) return;
    const clean = type.replace(/^\?/, "");
    if (type.startsWith("?") && (value === null || value === undefined)) return;
    const alternatives = clean.split("|").map((s) => s.trim()).filter(Boolean);
    if (alternatives.includes("mixed")) return;
    for (const alt of alternatives) {
      if (this.typeMatches(alt, value)) return;
    }
    throw this.makeError(
      "TypeError",
      `${functionName || "function"}(): Argument $${paramName} must be of type ${type}, ${typeNameForError(value)} given`,
    );
  }
  typeMatches(type, value) {
    const v = deref(value);
    const lower = type.toLowerCase().replace(/^\\/, "");
    switch (lower) {
      case "int":
      case "integer":
        return typeof v === "number" && Number.isInteger(v);
      case "float":
      case "double":
        return typeof v === "number";
      case "string":
        return typeof v === "string";
      case "bool":
      case "boolean":
        return typeof v === "boolean";
      case "array":
        return v instanceof PhpArray;
      case "object":
        return v instanceof PhpObject || v instanceof PhpClosure;
      case "null":
        return v === null || v === undefined;
      case "false":
        return v === false;
      case "true":
        return v === true;
      case "callable":
        return v instanceof PhpClosure || typeof v === "string" || v instanceof PhpArray;
      case "iterable":
        return v instanceof PhpArray || v instanceof PhpGenerator ||
          (v instanceof PhpObject && this.classes.get(v.className.toLowerCase())?.isSubclassOf(this, "Traversable"));
      case "mixed":
        return true;
      case "void":
      case "never":
        return true;
      default: {
        if (v instanceof PhpClosure && lower === "closure") return true;
        if (v instanceof PhpGenerator && lower === "generator") return true;
        if (!(v instanceof PhpObject)) return false;
        const def = this.classes.get(v.className.toLowerCase());
        if (!def) return v.className.toLowerCase() === lower;
        return def.isSubclassOf(this, lower);
      }
    }
  }
  coerceReturn(value, returnType, functionName) {
    if (!returnType) return value;
    const lower = returnType.toLowerCase();
    if (lower === "void") return null;
    if (lower === "never") {
      throw this.makeError("Error", `${functionName}(): never-returning function must not return`);
    }
    this.checkTypeHint(returnType, value, "return", functionName);
    return value;
  }
  containsYield(statements) {
    const visit = (node) => {
      if (!node || typeof node !== "object") return false;
      if (Array.isArray(node)) return node.some(visit);
      if (node.kind === "yield" || node.kind === "yield_from") return true;
      if (node.kind === "closure" || node.kind === "arrow" ||
        node.kind === "function_decl") return false;
      if (node.kind === "method") return false;
      return Object.values(node).some(visit);
    };
    return visit(statements);
  }
  *callUserFunction(fnDef, argData, env, thisObj = null, classScope = null) {
    const callEnv = this.bindParams(
      fnDef.params, argData, env, thisObj,
      classScope || fnDef.ownerName || null,
      fnDef.name, fnDef.staticVars,
    );
    if (this.containsYield(fnDef.body)) {
      const interp = this;
      const gen = (function* () {
        try {
          yield* interp.execStatements(fnDef.body, callEnv);
          return null;
        } catch (err) {
          if (err instanceof ReturnSignal) return err.value;
          throw err;
        }
      })();
      return new PhpGenerator(gen);
    }
    try {
      yield* this.execStatements(fnDef.body, callEnv);
      return this.coerceReturn(null, fnDef.returnType, fnDef.name);
    } catch (err) {
      if (err instanceof ReturnSignal) {
        return this.coerceReturn(err.value, fnDef.returnType, fnDef.name);
      }
      throw err;
    }
  }
  *callClosure(closure, argData, env) {
    const callEnv = this.bindParams(
      closure.params, argData, env,
      closure.isStatic ? null : closure.thisObj,
      closure.classScope, "{closure}", new Map(),
    );
    for (const [name, cell] of closure.captured) {
      if (!callEnv.hasVar(name)) {
        callEnv.defineRef(name, cell);
      }
    }
    if (closure.exprBody) {
      const value = yield* this.evalExpr(closure.exprBody, callEnv);
      return this.coerceReturn(cloneValue(value), closure.returnType, "{closure}");
    }
    if (this.containsYield(closure.body)) {
      const interp = this;
      const gen = (function* () {
        try {
          yield* interp.execStatements(closure.body, callEnv);
          return null;
        } catch (err) {
          if (err instanceof ReturnSignal) return err.value;
          throw err;
        }
      })();
      return new PhpGenerator(gen);
    }
    try {
      yield* this.execStatements(closure.body, callEnv);
      return this.coerceReturn(null, closure.returnType, "{closure}");
    } catch (err) {
      if (err instanceof ReturnSignal) {
        return this.coerceReturn(err.value, closure.returnType, "{closure}");
      }
      throw err;
    }
  }
  *callCallable(callable, argData, env) {
    const value = deref(callable);
    if (value instanceof PhpClosure) {
      return yield* this.callClosure(value, argData, env);
    }
    if (typeof value === "string") {
      if (value.includes("::")) {
        const [className, methodName] = value.split("::");
        return yield* this.callStaticMethod(className, methodName, argData, env);
      }
      return yield* this.callFunctionByName(value, argData, env);
    }
    if (value instanceof PhpArray) {
      const target = value.get(0);
      const method = toPhpString(value.get(1), this);
      if (target instanceof PhpObject) {
        return yield* this.callMethod(target, method, argData.values, env, argData);
      }
      return yield* this.callStaticMethod(toPhpString(target, this), method, argData, env);
    }
    if (value instanceof PhpObject) {
      const def = this.classes.get(value.className.toLowerCase());
      if (def && def.findMethod(this, "__invoke")) {
        return yield* this.callMethod(value, "__invoke", argData.values, env, argData);
      }
    }
    throw this.makeError("Error", "Value is not callable");
  }
  *callFunctionByName(name, argData, env) {
    const clean = name.replace(/^\\/, "");
    const key = clean.toLowerCase();
    if (this.functions.has(key)) {
      return yield* this.callUserFunction(this.functions.get(key), argData, env);
    }
    if (this.nativeFunctions.has(key)) {
      const native = this.nativeFunctions.get(key);
      const result = native.fn(this, argData.values, argData.refs, env, argData);
      if (result && typeof result.next === "function") {
        return yield* result;
      }
      return result === undefined ? null : result;
    }
    throw this.makeError("Error", `Call to undefined function ${clean}()`);
  }
  *evalFuncCall(node, env) {
    const clean = node.name.replace(/^\\/, "");
    const key = clean.toLowerCase();
    const fnDef = this.functions.get(key);
    const native = this.nativeFunctions.get(key);
    let paramDefs = null;
    if (fnDef) paramDefs = fnDef.params;
    else if (native && native.refParams.length > 0) {
      paramDefs = [];
      for (const idx of native.refParams) {
        paramDefs[idx] = { byRef: true, name: `arg${idx}` };
      }
    }
    const argData = yield* this.evalArgs(node.args, env, paramDefs);
    return yield* this.callFunctionByName(clean, argData, env);
  }
  *evalCall(node, env) {
    const callee = yield* this.evalExpr(node.callee, env);
    const argData = yield* this.evalArgs(node.args, env, null);
    return yield* this.callCallable(callee, argData, env);
  }
  *classNameOfTarget(target, env) {
    if (target.kind === "const") return target.name;
    if (target.kind === "var") {
      const value = yield* this.evalExpr(target, env);
      if (value instanceof PhpObject) return value.className;
      return toPhpString(value, this);
    }
    const value = yield* this.evalExpr(target, env);
    if (value instanceof PhpObject) return value.className;
    return toPhpString(value, this);
  }
  *evalClassConst(node, env) {
    const className = yield* this.classNameOfTarget(node.target, env);
    const resolved = this.resolveClassName(className, env);
    const name = node.dynamic
      ? toPhpString(yield* this.evalExpr(node.name, env), this)
      : node.name;
    if (name.toLowerCase() === "class") return resolved;
    const def = this.classes.get(resolved.toLowerCase());
    if (!def) throw this.makeError("Error", `Class "${resolved}" not found`);
    const found = def.findConst(this, name);
    if (!found) {
      throw this.makeError("Error", `Undefined constant ${resolved}::${name}`);
    }
    this.checkVisibility(found.entry.visibility || "public", found.owner.name, env, "constant");
    return cloneValue(found.entry.value);
  }
  *evalStaticCall(node, env) {
    const className = yield* this.classNameOfTarget(node.target, env);
    const methodName = node.dynamic
      ? toPhpString(yield* this.evalExpr(node.name, env), this)
      : node.name;
    const resolved = this.resolveClassName(className, env);
    const def = this.classes.get(resolved.toLowerCase());
    const found = def ? def.findMethod(this, methodName) : null;
    const argData = yield* this.evalArgs(
      node.args, env, found ? found.method.params : null,
    );
    return yield* this.callStaticMethod(resolved, methodName, argData, env);
  }
  *callStaticMethod(className, methodName, argData, env) {
    const resolved = this.resolveClassName(className, env);
    const def = this.classes.get(resolved.toLowerCase());
    if (!def) throw this.makeError("Error", `Class "${resolved}" not found`);
    const found = def.findMethod(this, methodName);
    if (!found) {
      const magic = def.findMethod(this, "__callStatic");
      if (magic) {
        const argsArray = PhpArray.fromList(argData.values.map(cloneValue));
        return yield* this.invokeMethod(
          null, magic.method, magic.owner,
          { values: [methodName, argsArray], refs: [null, null], named: new Map() },
          env, resolved,
        );
      }
      throw this.makeError("Error", `Call to undefined method ${resolved}::${methodName}()`);
    }
    this.checkVisibility(found.method.visibility, found.owner.name, env, "method");
    if (!found.method.static && !env.thisObj) {
      this.warn(`Non-static method ${resolved}::${methodName}() should not be called statically`);
    }
    const thisObj = found.method.static ? null : env.thisObj;
    return yield* this.invokeMethod(thisObj, found.method, found.owner, argData, env, resolved);
  }
  *evalMethodCall(node, env) {
    const target = yield* this.evalExpr(node.target, env);
    const obj = deref(target);
    if ((obj === null || obj === undefined) && node.nullsafe) return null;
    const methodName = node.dynamic
      ? toPhpString(yield* this.evalExpr(node.name, env), this)
      : node.name;
    if (!(obj instanceof PhpObject) && !(obj instanceof PhpClosure) && !(obj instanceof PhpGenerator)) {
      throw this.makeError(
        "Error",
        `Call to a member function ${methodName}() on ${typeNameForError(obj)}`,
      );
    }
    let paramDefs = null;
    if (obj instanceof PhpObject) {
      const def = this.classes.get(obj.className.toLowerCase());
      const found = def ? def.findMethod(this, methodName) : null;
      if (found) paramDefs = found.method.params;
    }
    const argData = yield* this.evalArgs(node.args, env, paramDefs);
    return yield* this.callMethod(obj, methodName, argData.values, env, argData);
  }
  *callMethod(obj, methodName, args, env, argData = null) {
    const data = argData || {
      values: args, refs: args.map(() => null), named: new Map(),
    };
    if (obj instanceof PhpGenerator) {
      return this.callGeneratorMethod(obj, methodName, data.values);
    }
    if (obj instanceof PhpClosure) {
      return yield* this.callClosureMethod(obj, methodName, data, env);
    }
    const def = this.classes.get(obj.className.toLowerCase());
    const found = def ? def.findMethod(this, methodName) : null;
    if (!found) {
      const magic = def ? def.findMethod(this, "__call") : null;
      if (magic) {
        const argsArray = PhpArray.fromList(data.values.map(cloneValue));
        return yield* this.invokeMethod(
          obj, magic.method, magic.owner,
          { values: [methodName, argsArray], refs: [null, null], named: new Map() },
          env, obj.className,
        );
      }
      throw this.makeError(
        "Error",
        `Call to undefined method ${obj.className}::${methodName}()`,
      );
    }
    this.checkVisibility(found.method.visibility, found.owner.name, env, "method");
    return yield* this.invokeMethod(obj, found.method, found.owner, data, env, obj.className);
  }
  callGeneratorMethod(gen, methodName, args) {
    switch (methodName.toLowerCase()) {
      case "current":
        return gen.current();
      case "key":
        return gen.key();
      case "valid":
        return gen.valid();
      case "next":
        gen.next();
        return null;
      case "rewind":
        gen.rewind();
        return null;
      case "send":
        return gen.send(args[0] === undefined ? null : args[0]);
      case "getreturn":
        return gen.getReturn();
      case "throw":
        throw this.makeError("Error", "Generator::throw is not supported in PawPHP");
      default:
        throw this.makeError("Error", `Call to undefined method Generator::${methodName}()`);
    }
  }
  *callClosureMethod(closure, methodName, argData, env) {
    const lower = methodName.toLowerCase();
    if (lower === "call") {
      const boundThis = argData.values[0];
      const rest = {
        values: argData.values.slice(1),
        refs: argData.refs.slice(1),
        named: new Map(),
      };
      const copy = new PhpClosure({
        params: closure.params, body: closure.body, exprBody: closure.exprBody,
        captured: closure.captured,
        thisObj: boundThis instanceof PhpObject ? boundThis : null,
        classScope: boundThis instanceof PhpObject ? boundThis.className : closure.classScope,
        isStatic: false, returnType: closure.returnType,
      });
      return yield* this.callClosure(copy, rest, env);
    }
    if (lower === "bindto" || lower === "bind") {
      const boundThis = argData.values[0];
      const scope = argData.values[1];
      return new PhpClosure({
        params: closure.params, body: closure.body, exprBody: closure.exprBody,
        captured: closure.captured,
        thisObj: boundThis instanceof PhpObject ? boundThis : null,
        classScope: scope ? toPhpString(scope, this)
          : (boundThis instanceof PhpObject ? boundThis.className : closure.classScope),
        isStatic: boundThis === null,
        returnType: closure.returnType,
      });
    }
    throw this.makeError("Error", `Call to undefined method Closure::${methodName}()`);
  }
  *invokeMethod(thisObj, method, owner, argData, env, calledClass) {
    if (method.native) {
      const result = method.native(this, thisObj, argData.values, argData.refs, env, calledClass);
      if (result && typeof result.next === "function") {
        return yield* result;
      }
      return result === undefined ? null : result;
    }
    if (method.abstract || !method.body) {
      throw this.makeError("Error", `Cannot call abstract method ${owner.name}::${method.name}()`);
    }
    const fnDef = {
      name: method.name,
      params: method.params,
      body: method.body,
      returnType: method.returnType,
      staticVars: method.staticVars || new Map(),
      ownerName: owner.name,
    };
    return yield* this.callUserFunction(fnDef, argData, env, thisObj, owner.name);
  }
  *evalNew(node, env) {
    let className;
    if (node.classExpr.kind === "const") {
      className = node.classExpr.name;
    } else {
      const value = yield* this.evalExpr(node.classExpr, env);
      className = value instanceof PhpObject ? value.className : toPhpString(value, this);
    }
    const resolved = this.resolveClassName(className, env);
    const def = this.classes.get(resolved.toLowerCase());
    if (!def) throw this.makeError("Error", `Class "${resolved}" not found`);
    if (def.isInterface) {
      throw this.makeError("Error", `Cannot instantiate interface ${resolved}`);
    }
    if (def.isTrait) {
      throw this.makeError("Error", `Cannot instantiate trait ${resolved}`);
    }
    if (def.abstract) {
      throw this.makeError("Error", `Cannot instantiate abstract class ${resolved}`);
    }
    if (def.isEnum) {
      throw this.makeError("Error", `Cannot instantiate enum ${resolved}`);
    }
    const ctor = def.findMethod(this, "__construct");
    const argData = yield* this.evalArgs(
      node.args, env, ctor ? ctor.method.params : null,
    );
    return yield* this.instantiate(resolved, argData, env);
  }
  *evalNewAnon(node, env) {
    const name = `class@anonymous${Math.floor(Math.random() * 1e9)}`;
    const stmt = {
      kind: "class_decl", name, parent: node.parent,
      interfaces: node.interfaces, members: node.members,
      abstract: false, final: false,
    };
    yield* this.declareClass(stmt, env);
    const def = this.classes.get(name.toLowerCase());
    const ctor = def.findMethod(this, "__construct");
    const argData = yield* this.evalArgs(
      node.args, env, ctor ? ctor.method.params : null,
    );
    return yield* this.instantiate(name, argData, env);
  }
  *instantiate(className, argData, env) {
    const def = this.classes.get(className.toLowerCase());
    const obj = new PhpObject(def.name, def);
    const ancestors = def.ancestors(this).slice().reverse();
    for (const ancestor of ancestors) {
      for (const [propName, prop] of ancestor.properties) {
        if (prop.static) continue;
        if (!obj.hasProp(propName)) {
          let initValue = null;
          if (prop.init) {
            const initEnv = new Env(this, { classScope: ancestor.name });
            initValue = yield* this.evalExpr(prop.init, initEnv);
          }
          obj.setProp(propName, cloneValue(initValue));
        }
      }
    }
    const ctor = def.findMethod(this, "__construct");
    if (ctor) {
      this.checkVisibility(ctor.method.visibility, ctor.owner.name, env, "method");
      yield* this.invokeMethod(obj, ctor.method, ctor.owner, argData, env, def.name);
    } else if (argData.values.length > 0 && def.name !== "stdClass") {
      this.warn(`${def.name}::__construct() expects 0 arguments`);
    }
    return obj;
  }
  tryToString(obj) {
    const def = this.classes.get(obj.className.toLowerCase());
    if (!def) return null;
    const found = def.findMethod(this, "__toString");
    if (!found) return null;
    const gen = this.invokeMethod(
      obj, found.method, found.owner,
      { values: [], refs: [], named: new Map() },
      this.globalEnv, obj.className,
    );
    const result = this.drive(gen);
    return typeof result === "string" ? result : toPhpString(result, this);
  }
  formatDate(format, timestamp) {
    const date = new Date(timestamp * 1000);
    const pad = (n, len = 2) => String(n).padStart(len, "0");
    const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    const daysShort = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    const monthsShort = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    let out = "";
    for (let i = 0; i < format.length; i++) {
      const ch = format[i];
      if (ch === "\\" && i + 1 < format.length) {
        out += format[i + 1];
        i += 1;
        continue;
      }
      switch (ch) {
        case "Y": out += String(date.getUTCFullYear()); break;
        case "y": out += pad(date.getUTCFullYear() % 100); break;
        case "m": out += pad(date.getUTCMonth() + 1); break;
        case "n": out += String(date.getUTCMonth() + 1); break;
        case "d": out += pad(date.getUTCDate()); break;
        case "j": out += String(date.getUTCDate()); break;
        case "H": out += pad(date.getUTCHours()); break;
        case "G": out += String(date.getUTCHours()); break;
        case "h": out += pad(((date.getUTCHours() + 11) % 12) + 1); break;
        case "g": out += String(((date.getUTCHours() + 11) % 12) + 1); break;
        case "i": out += pad(date.getUTCMinutes()); break;
        case "s": out += pad(date.getUTCSeconds()); break;
        case "a": out += date.getUTCHours() < 12 ? "am" : "pm"; break;
        case "A": out += date.getUTCHours() < 12 ? "AM" : "PM"; break;
        case "D": out += daysShort[date.getUTCDay()]; break;
        case "l": out += days[date.getUTCDay()]; break;
        case "M": out += monthsShort[date.getUTCMonth()]; break;
        case "F": out += months[date.getUTCMonth()]; break;
        case "N": out += String(date.getUTCDay() === 0 ? 7 : date.getUTCDay()); break;
        case "w": out += String(date.getUTCDay()); break;
        case "U": out += String(timestamp); break;
        case "t": {
          const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0));
          out += String(last.getUTCDate());
          break;
        }
        case "L": {
          const year = date.getUTCFullYear();
          out += (year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)) ? "1" : "0";
          break;
        }
        case "z": {
          const start = Date.UTC(date.getUTCFullYear(), 0, 0);
          out += String(Math.floor((date.getTime() - start) / 86400000) - 1);
          break;
        }
        case "c":
          out += this.formatDate("Y-m-d\\TH:i:s+00:00", timestamp);
          break;
        case "r":
          out += this.formatDate("D, d M Y H:i:s +0000", timestamp);
          break;
        case "P":
          out += "+00:00";
          break;
        case "O":
          out += "+0000";
          break;
        case "e":
          out += "UTC";
          break;
        default:
          out += ch;
      }
    }
    return out;
  }
  nextRandom() {
    let x = this.seedState >>> 0;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.seedState = x >>> 0;
    return this.seedState;
  }
  randomInt(min, max) {
    if (max < min) {
      throw this.makeError("ValueError", "mt_rand(): Argument #2 must be greater than or equal to argument #1");
    }
    const range = max - min + 1;
    return min + (this.nextRandom() % range);
  }
}
export function runPhp(source, options = {}) {
  const interp = new Interpreter(options);
  const result = interp.run(source, options);
  return { ...result, interpreter: interp };
}
export { phpType };
