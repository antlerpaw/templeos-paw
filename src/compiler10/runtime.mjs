import {
  PawArray, PawClass, PawHash, PawMatch, PawObject, PawProc, PawRange,
  PawRegexp, PawString, PawSymbol, PawFloat, MethodEntry, PawThrow, internSymbol, unwrapNumber,
  inspectBasic, isTruthy, structuralEqual, toJSValue, fromJSValue,
} from "./values.mjs";
import { PawRubyError } from "./errors.mjs";
export class Env {
  constructor(parent = null) {
    this.parent = parent;
    this.vars = new Map();
  }
  define(name, value) {
    this.vars.set(name, value);
    return value;
  }
  lookup(name) {
    let env = this;
    while (env) {
      if (env.vars.has(name)) {
        return { found: true, value: env.vars.get(name), env };
      }
      env = env.parent;
    }
    return { found: false, value: null, env: null };
  }
  assign(name, value) {
    let env = this;
    while (env) {
      if (env.vars.has(name)) {
        env.vars.set(name, value);
        return value;
      }
      env = env.parent;
    }
    this.vars.set(name, value);
    return value;
  }
  defined(name) {
    return this.lookup(name).found;
  }
  names() {
    const out = new Set();
    let env = this;
    while (env) {
      for (const name of env.vars.keys()) {
        out.add(name);
      }
      env = env.parent;
    }
    return Array.from(out);
  }
  snapshot() {
    const out = {};
    let env = this;
    const chain = [];
    while (env) {
      chain.unshift(env);
      env = env.parent;
    }
    for (const item of chain) {
      for (const [name, value] of item.vars.entries()) {
        out[name] = value;
      }
    }
    return out;
  }
}
export class Frame {
  constructor(options = {}) {
    this.selfValue = options.selfValue ?? null;
    this.cref = options.cref || null;
    this.crefStack = options.crefStack || (this.cref ? [this.cref] : []);
    this.env = options.env || new Env();
    this.block = options.block || null;
    this.methodName = options.methodName || null;
    this.definedClass = options.definedClass || null;
    this.args = options.args || [];
    this.kwargs = options.kwargs || new Map();
    this.returnTarget = options.returnTarget || null;
    this.matchData = options.matchData || null;
    this.defaultVisibility = options.defaultVisibility || "public";
    this.singletonContext = Boolean(options.singletonContext);
    this.node = options.node || null;
    this.numberedArgs = options.numberedArgs || null;
    this.forwardArgs = options.forwardArgs || null;
  }
  derive(options = {}) {
    return new Frame({
      selfValue: options.selfValue !== undefined ? options.selfValue : this.selfValue,
      cref: options.cref !== undefined ? options.cref : this.cref,
      crefStack: options.crefStack || this.crefStack,
      env: options.env || this.env,
      block: options.block !== undefined ? options.block : this.block,
      methodName: options.methodName !== undefined ? options.methodName : this.methodName,
      definedClass: options.definedClass !== undefined ? options.definedClass : this.definedClass,
      args: options.args || this.args,
      kwargs: options.kwargs || this.kwargs,
      returnTarget: options.returnTarget !== undefined ? options.returnTarget : this.returnTarget,
      matchData: this.matchData,
      defaultVisibility: options.defaultVisibility || this.defaultVisibility,
      singletonContext: options.singletonContext !== undefined ? options.singletonContext : this.singletonContext,
      node: options.node || this.node,
      numberedArgs: options.numberedArgs !== undefined ? options.numberedArgs : this.numberedArgs,
      forwardArgs: options.forwardArgs !== undefined ? options.forwardArgs : this.forwardArgs,
    });
  }
}
export class Runtime {
  constructor(host = {}) {
    this.host = host || {};
    this.outputChunks = [];
    this.inputLines = Array.isArray(this.host.input) ? [...this.host.input] : [];
    this.inputIndex = 0;
    this.classes = new Map();
    this.globals = new Map();
    this.topLevel = null;
    this.mainObject = null;
    this.invokeRubyMethod = null;
    this.invokeProcBody = null;
    this.evalSource = null;
    this.evalNode = null;
    this.callStack = [];
    this.randomState = (this.host.seed ?? 123456789) >>> 0;
    this.startTime = Date.now();
    this.loadedFeatures = new Set();
    this.atExitHooks = [];
    this.warnings = [];
    this.frozenStringLiteral = Boolean(this.host.frozenStringLiteral);
  }
  writeOutput(text) {
    const chunk = String(text);
    this.outputChunks.push(chunk);
    if (typeof this.host.output === "function") {
      this.host.output(chunk);
    } else if (typeof this.host.write === "function") {
      this.host.write(chunk);
    } else if (typeof this.host.print === "function") {
      this.host.print(chunk);
    }
    return chunk.length;
  }
  outputText() {
    return this.outputChunks.join("");
  }
  readLine() {
    if (typeof this.host.input === "function") {
      const value = this.host.input();
      if (value === null || value === undefined) {
        return null;
      }
      return String(value);
    }
    if (this.inputIndex >= this.inputLines.length) {
      return null;
    }
    const value = this.inputLines[this.inputIndex];
    this.inputIndex += 1;
    return String(value);
  }
  nextRandom() {
    let state = (this.randomState + 0x9e3779b9) >>> 0;
    this.randomState = state;
    let z = state;
    z = Math.imul(z ^ (z >>> 16), 0x85ebca6b);
    z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35);
    z = (z ^ (z >>> 16)) >>> 0;
    return z / 4294967296;
  }
  registerClass(name, klass) {
    this.classes.set(name, klass);
    if (this.topLevel && name && !name.includes("::")) {
      this.topLevel.constants.set(name, klass);
    }
    return klass;
  }
  makeClass(name, superclass, isModule = false) {
    const klass = new PawClass(name, superclass, isModule);
    klass.klass = isModule ? this.classes.get("Module") : this.classes.get("Class");
    if (name && !name.includes("::")) {
      this.registerClass(name, klass);
    } else if (name) {
      this.classes.set(name, klass);
    }
    return klass;
  }
  classOf(value) {
    if (value === null || value === undefined) {
      return this.classes.get("NilClass");
    }
    if (value === true) {
      return this.classes.get("TrueClass");
    }
    if (value === false) {
      return this.classes.get("FalseClass");
    }
    if (typeof value === "number") {
      return this.classes.get("Integer");
    }
    if (value instanceof PawFloat) {
      return this.classes.get("Float");
    }
    if (value instanceof PawString) {
      return value.klass || this.classes.get("String");
    }
    if (value instanceof PawArray) {
      return value.klass || this.classes.get("Array");
    }
    if (value instanceof PawHash) {
      return value.klass || this.classes.get("Hash");
    }
    if (value instanceof PawSymbol) {
      return this.classes.get("Symbol");
    }
    if (value instanceof PawRange) {
      return this.classes.get("Range");
    }
    if (value instanceof PawRegexp) {
      return this.classes.get("Regexp");
    }
    if (value instanceof PawMatch) {
      return this.classes.get("MatchData");
    }
    if (value instanceof PawProc) {
      return value.klass || this.classes.get("Proc");
    }
    if (value instanceof PawClass) {
      return value.klass || (value.isModule ? this.classes.get("Module") : this.classes.get("Class"));
    }
    if (value instanceof PawObject) {
      return value.klass || this.classes.get("Object");
    }
    return this.classes.get("Object");
  }
  singletonClassOf(value, create = true) {
    if (value === null || typeof value === "number" || value instanceof PawFloat || value === true || value === false) {
      return null;
    }
    if (value.singletonClass) {
      return value.singletonClass;
    }
    if (!create) {
      return null;
    }
    const singleton = new PawClass(null, this.classOf(value), false);
    singleton.singletonOf = value;
    singleton.klass = this.classes.get("Class");
    value.singletonClass = singleton;
    return singleton;
  }
  ancestorsOf(klass, seen = new Set()) {
    if (!klass) {
      return [];
    }
    if (seen.has(klass)) {
      return [];
    }
    seen.add(klass);
    const out = [];
    for (const mod of [...klass.prependedModules].reverse()) {
      out.push(...this.ancestorsOf(mod, seen));
    }
    out.push(klass);
    for (const mod of [...klass.includedModules].reverse()) {
      out.push(...this.ancestorsOf(mod, seen));
    }
    if (klass.superclass) {
      out.push(...this.ancestorsOf(klass.superclass, seen));
    }
    return out;
  }
  receiverChain(value) {
    const chain = [];
    const seen = new Set();
    const pushAll = (items) => {
      for (const item of items) {
        if (item && !seen.has(item)) {
          seen.add(item);
          chain.push(item);
        }
      }
    };
    if (value instanceof PawClass) {
      let current = value;
      while (current) {
        const singleton = current.singletonClass;
        if (singleton) {
          pushAll(this.ancestorsOf(singleton));
        }
        current = current.superclass;
      }
      pushAll(this.ancestorsOf(this.classOf(value)));
      return chain;
    }
    if (value && typeof value === "object" && value.singletonClass) {
      pushAll(this.ancestorsOf(value.singletonClass));
    }
    pushAll(this.ancestorsOf(this.classOf(value)));
    return chain;
  }
  lookupMethod(value, name, afterClass = null) {
    const chain = this.receiverChain(value);
    let skipping = afterClass !== null;
    for (const owner of chain) {
      if (skipping) {
        if (owner === afterClass) {
          skipping = false;
        }
        continue;
      }
      const entry = owner.methods.get(name);
      if (entry) {
        return { entry, owner };
      }
    }
    return null;
  }
  hasMethod(value, name, includePrivate = false) {
    const found = this.lookupMethod(value, name);
    if (!found) {
      return false;
    }
    if (includePrivate) {
      return true;
    }
    return found.entry.visibility === "public";
  }
  defineBuiltin(owner, name, fn, visibility = "public") {
    const entry = new MethodEntry({ name, kind: "builtin", fn, visibility, owner });
    owner.methods.set(name, entry);
    return entry;
  }
  defineRubyMethod(owner, name, params, body, env, cref, crefStack, visibility, node) {
    const entry = new MethodEntry({
      name,
      kind: "ruby",
      params,
      body,
      env,
      cref,
      crefStack,
      visibility,
      owner,
      sourceLocation: node ? [node.line, node.column] : null,
    });
    owner.methods.set(name, entry);
    return entry;
  }
  invalidateAncestors() {
    for (const klass of this.classes.values()) {
      klass.ancestorsCache = null;
    }
  }
  includeModule(target, mod, prepend = false) {
    if (!(mod instanceof PawClass) || !mod.isModule) {
      this.raise("TypeError", `wrong argument type ${this.typeName(mod)} (expected Module)`);
    }
    const list = prepend ? target.prependedModules : target.includedModules;
    if (!list.includes(mod)) {
      list.push(mod);
    }
    this.invalidateAncestors();
    const hookName = prepend ? "prepended" : "included";
    if (this.hasMethod(mod, hookName, true)) {
      this.callMethod(mod, hookName, [target], new Map(), null, {});
    }
    return target;
  }
  extendObject(value, mod) {
    const singleton = this.singletonClassOf(value);
    if (!singleton) {
      this.raise("TypeError", `can't define singleton for ${this.typeName(value)}`);
    }
    if (!singleton.includedModules.includes(mod)) {
      singleton.includedModules.push(mod);
    }
    if (this.hasMethod(mod, "extended", true)) {
      this.callMethod(mod, "extended", [value], new Map(), null, {});
    }
    return value;
  }
  typeName(value) {
    const klass = this.classOf(value);
    if (klass && klass.name) {
      return klass.name;
    }
    return "Object";
  }
  inspect(value) {
    if (value instanceof PawString || value instanceof PawArray || value instanceof PawHash) {
      const found = this.lookupMethod(value, "inspect");
      if (found && found.entry.kind === "ruby") {
        const result = this.callMethod(value, "inspect", [], new Map(), null, { bypassVisibility: true });
        if (result instanceof PawString) {
          return result.value;
        }
      }
      return this.inspectStructural(value, new Set());
    }
    if (value instanceof PawObject && !(value instanceof PawClass)) {
      const found = this.lookupMethod(value, "inspect");
      if (found && found.entry.kind === "ruby") {
        const result = this.callMethod(value, "inspect", [], new Map(), null, { bypassVisibility: true });
        if (result instanceof PawString) {
          return result.value;
        }
      }
      if (value.data !== undefined && value.data && value.data.inspectText) {
        return value.data.inspectText;
      }
    }
    return inspectBasic(value);
  }
  inspectStructural(value, seen) {
    if (value instanceof PawArray) {
      if (seen.has(value)) return "[...]";
      seen.add(value);
      const parts = value.items.map((item) => this.inspectNested(item, seen));
      seen.delete(value);
      return `[${parts.join(", ")}]`;
    }
    if (value instanceof PawHash) {
      if (seen.has(value)) return "{...}";
      seen.add(value);
      const parts = value.pairs().map(([key, item]) => {
        if (key instanceof PawSymbol && /^[A-Za-z_]\w*$/.test(key.name)) {
          return `${key.name}: ${this.inspectNested(item, seen)}`;
        }
        return `${this.inspectNested(key, seen)}=>${this.inspectNested(item, seen)}`;
      });
      seen.delete(value);
      return `{${parts.join(", ")}}`;
    }
    return inspectBasic(value);
  }
  inspectNested(value, seen) {
    if (value instanceof PawArray || value instanceof PawHash) {
      return this.inspectStructural(value, seen);
    }
    if (value instanceof PawObject && !(value instanceof PawClass)) {
      const found = this.lookupMethod(value, "inspect");
      if (found && found.entry.kind === "ruby") {
        const result = this.callMethod(value, "inspect", [], new Map(), null, { bypassVisibility: true });
        if (result instanceof PawString) {
          return result.value;
        }
      }
      if (value.data && value.data.inspectText) {
        return value.data.inspectText;
      }
    }
    return inspectBasic(value);
  }
  toString(value) {
    if (value instanceof PawString) {
      return value.value;
    }
    if (value === null || value === undefined) {
      return "";
    }
    const found = this.lookupMethod(value, "to_s");
    if (found) {
      const result = this.callMethod(value, "to_s", [], new Map(), null, { bypassVisibility: true });
      if (result instanceof PawString) {
        return result.value;
      }
      if (typeof result === "string") {
        return result;
      }
    }
    return inspectBasic(value);
  }
  toDisplayString(value) {
    if (value instanceof PawString) {
      return value.value;
    }
    return this.toString(value);
  }
  truthy(value) {
    return isTruthy(value);
  }
  equals(a, b) {
    if (a === b) {
      return true;
    }
    if (a === null || b === null || a === undefined || b === undefined) {
      return false;
    }
    const found = this.lookupMethod(a, "==");
    if (found && found.entry.kind === "ruby") {
      const result = this.callMethod(a, "==", [b], new Map(), null, { bypassVisibility: true });
      return isTruthy(result);
    }
    return structuralEqual(a, b);
  }
  caseEquals(a, b) {
    const found = this.lookupMethod(a, "===");
    if (found && found.entry.kind === "ruby") {
      const result = this.callMethod(a, "===", [b], new Map(), null, { bypassVisibility: true });
      return isTruthy(result);
    }
    if (a instanceof PawClass) {
      return this.isKindOf(b, a);
    }
    if (a instanceof PawRange) {
      return this.rangeInclude(a, b, true);
    }
    if (a instanceof PawRegexp) {
      const text = b instanceof PawString ? b.value : null;
      return text !== null && a.js.test(text);
    }
    if (a instanceof PawProc) {
      return isTruthy(this.callProc(a, [b], new Map()));
    }
    return this.equals(a, b);
  }
  rangeInclude(range, value, cover = false) {
    const begin = range.begin;
    const end = range.end;
    if (begin !== null && begin !== undefined) {
      const cmp = this.compare(begin, value);
      if (cmp === null || cmp > 0) {
        return false;
      }
    }
    if (end !== null && end !== undefined) {
      const cmp = this.compare(value, end);
      if (cmp === null) {
        return false;
      }
      if (range.excludeEnd ? cmp >= 0 : cmp > 0) {
        return false;
      }
    }
    void cover;
    return true;
  }
  compare(a, b) {
    const aNumber = unwrapNumber(a);
    const bNumber = unwrapNumber(b);
    if (aNumber !== null && bNumber !== null) {
      if (aNumber < bNumber) return -1;
      if (aNumber > bNumber) return 1;
      return 0;
    }
    if (a instanceof PawString && b instanceof PawString) {
      if (a.value < b.value) return -1;
      if (a.value > b.value) return 1;
      return 0;
    }
    if (a instanceof PawSymbol && b instanceof PawSymbol) {
      if (a.name < b.name) return -1;
      if (a.name > b.name) return 1;
      return 0;
    }
    const found = this.lookupMethod(a, "<=>");
    if (found) {
      const result = this.callMethod(a, "<=>", [b], new Map(), null, { bypassVisibility: true });
      if (typeof result === "number") {
        return result;
      }
      return null;
    }
    if (a === b) {
      return 0;
    }
    return null;
  }
  isKindOf(value, klass) {
    if (!(klass instanceof PawClass)) {
      return false;
    }
    const chain = this.receiverChain(value);
    return chain.includes(klass);
  }
  isInstanceOf(value, klass) {
    return this.classOf(value) === klass;
  }
  makeException(className, message, cause = null) {
    const klass = this.classes.get(className) || this.classes.get("RuntimeError");
    const object = new PawObject(klass);
    object.ivars.set("@message", new PawString(message));
    if (cause) {
      object.ivars.set("@cause", cause);
    }
    object.data = { exceptionMessage: String(message) };
    return object;
  }
  raise(className, message, node = null) {
    const object = this.makeException(className, message);
    throw new PawThrow(object, node);
  }
  raiseObject(object, node = null) {
    throw new PawThrow(object, node);
  }
  exceptionMessage(object) {
    if (object instanceof PawObject) {
      const stored = object.ivars.get("@message");
      if (stored instanceof PawString) {
        return stored.value;
      }
      if (object.data && object.data.exceptionMessage) {
        return object.data.exceptionMessage;
      }
      const klass = this.classOf(object);
      return klass && klass.name ? klass.name : "exception";
    }
    return String(object);
  }
  exceptionClassName(object) {
    const klass = this.classOf(object);
    return klass && klass.name ? klass.name : "Exception";
  }
  checkFrozen(value) {
    if (value && typeof value === "object" && value.frozen) {
      this.raise("FrozenError", `can't modify frozen ${this.typeName(value)}: ${this.inspect(value)}`);
    }
  }
  checkArity(name, args, min, max = min) {
    if (args.length < min || (max !== Infinity && args.length > max)) {
      const expected = min === max ? String(min) : `${min}..${max === Infinity ? "" : max}`;
      this.raise("ArgumentError", `wrong number of arguments (given ${args.length}, expected ${expected}) for ${name}`);
    }
  }
  expectInteger(value, context = "Integer") {
    if (typeof value === "number" && Number.isInteger(value)) {
      return value;
    }
    if (value instanceof PawFloat) {
      this.raise("TypeError", `no implicit conversion from Float to ${context}`);
    }
    const converted = this.tryConvert(value, "to_int");
    if (typeof converted === "number" && Number.isInteger(converted)) {
      return converted;
    }
    this.raise("TypeError", `no implicit conversion of ${this.typeName(value)} into ${context}`);
    return 0;
  }
  expectNumber(value) {
    const unwrapped = unwrapNumber(value);
    if (unwrapped !== null) {
      return unwrapped;
    }
    const converted = this.tryConvert(value, "to_f");
    const convertedNumber = unwrapNumber(converted);
    if (convertedNumber !== null) {
      return convertedNumber;
    }
    this.raise("TypeError", `${this.typeName(value)} can't be coerced into Float`);
    return 0;
  }
  expectString(value) {
    if (value instanceof PawString) {
      return value.value;
    }
    const converted = this.tryConvert(value, "to_str");
    if (converted instanceof PawString) {
      return converted.value;
    }
    this.raise("TypeError", `no implicit conversion of ${this.typeName(value)} into String`);
    return "";
  }
  expectArray(value) {
    if (value instanceof PawArray) {
      return value.items;
    }
    const converted = this.tryConvert(value, "to_ary");
    if (converted instanceof PawArray) {
      return converted.items;
    }
    this.raise("TypeError", `no implicit conversion of ${this.typeName(value)} into Array`);
    return [];
  }
  tryConvert(value, methodName) {
    if (value === null || value === undefined) {
      return null;
    }
    const found = this.lookupMethod(value, methodName);
    if (!found) {
      return null;
    }
    if (found.entry.kind === "builtin" && found.owner && found.owner.name === "Object") {
      return null;
    }
    return this.callMethod(value, methodName, [], new Map(), null, { bypassVisibility: true });
  }
  coerceNumericPair(a, b) {
    if (unwrapNumber(a) !== null && unwrapNumber(b) !== null) {
      return [a, b];
    }
    if (unwrapNumber(a) !== null) {
      const found = this.lookupMethod(b, "coerce");
      if (found) {
        const pair = this.callMethod(b, "coerce", [a], new Map(), null, { bypassVisibility: true });
        if (pair instanceof PawArray && pair.items.length === 2) {
          return [pair.items[0], pair.items[1]];
        }
      }
    }
    return null;
  }
  makeFloat(value) {
    const result = new PawFloat(value);
    result.klass = this.classes.get("Float");
    return result;
  }
  makeString(text) {
    const value = new PawString(text);
    value.klass = this.classes.get("String");
    if (this.frozenStringLiteral) {
      value.frozen = true;
    }
    return value;
  }
  makeArray(items = []) {
    const value = new PawArray(items);
    value.klass = this.classes.get("Array");
    return value;
  }
  makeHash(pairs = []) {
    const value = new PawHash();
    value.klass = this.classes.get("Hash");
    for (const [key, item] of pairs) {
      value.set(key, item);
    }
    return value;
  }
  makeRange(begin, end, excludeEnd) {
    const value = new PawRange(begin, end, excludeEnd);
    value.klass = this.classes.get("Range");
    return value;
  }
  makeRegexp(source, flags) {
    try {
      const value = new PawRegexp(source, flags);
      value.klass = this.classes.get("Regexp");
      return value;
    } catch (error) {
      this.raise("RegexpError", error.message);
      return null;
    }
  }
  makeProc(options) {
    const value = new PawProc(options);
    value.klass = this.classes.get("Proc");
    return value;
  }
  symbol(name) {
    const value = internSymbol(name);
    value.klass = this.classes.get("Symbol");
    return value;
  }
  toJS(value) {
    return toJSValue(value);
  }
  fromJS(value) {
    const converted = fromJSValue(value);
    this.tagValue(converted);
    return converted;
  }
  tagValue(value) {
    if (value instanceof PawString) value.klass = this.classes.get("String");
    if (value instanceof PawArray) {
      value.klass = this.classes.get("Array");
      for (const item of value.items) this.tagValue(item);
    }
    if (value instanceof PawHash) {
      value.klass = this.classes.get("Hash");
      for (const [key, item] of value.pairs()) {
        this.tagValue(key);
        this.tagValue(item);
      }
    }
    if (value instanceof PawSymbol) value.klass = this.classes.get("Symbol");
    if (value instanceof PawFloat) value.klass = this.classes.get("Float");
    return value;
  }
  callMethod(receiver, name, args = [], kwargs = new Map(), block = null, options = {}) {
    const frame = options.frame || null;
    const found = this.lookupMethod(receiver, name, options.afterClass || null);
    if (!found) {
      return this.callMethodMissing(receiver, name, args, kwargs, block, options);
    }
    const { entry, owner } = found;
    if (!options.bypassVisibility && options.explicitReceiver) {
      if (entry.visibility === "private") {
        const selfValue = frame ? frame.selfValue : null;
        if (receiver !== selfValue) {
          this.raise("NoMethodError", `private method '${name}' called for ${this.inspect(receiver)}`);
        }
      }
      if (entry.visibility === "protected") {
        const selfValue = frame ? frame.selfValue : null;
        const selfClass = selfValue !== null && selfValue !== undefined ? this.classOf(selfValue) : null;
        const receiverClass = this.classOf(receiver);
        const related = selfClass && receiverClass
          && (this.ancestorsOf(selfClass).includes(receiverClass)
            || this.ancestorsOf(receiverClass).includes(selfClass));
        if (receiver !== selfValue && !related) {
          this.raise("NoMethodError", `protected method '${name}' called for ${this.inspect(receiver)}`);
        }
      }
    }
    const ctx = this.makeContext(frame, receiver, name, owner, options.node || null);
    this.callStack.push({ receiver, name, owner, node: options.node || null });
    try {
      if (entry.kind === "builtin") {
        return entry.fn(ctx, receiver, args, kwargs, block);
      }
      if (!this.invokeRubyMethod) {
        throw new PawRubyError("interpreter not attached to runtime");
      }
      return this.invokeRubyMethod(entry, receiver, args, kwargs, block, options);
    } finally {
      this.callStack.pop();
    }
  }
  callMethodMissing(receiver, name, args, kwargs, block, options = {}) {
    if (name !== "method_missing") {
      const found = this.lookupMethod(receiver, "method_missing");
      if (found && !(found.owner && found.owner.name === "BasicObject" && found.entry.kind === "builtin")) {
        const missingArgs = [this.symbol(name), ...args];
        return this.callMethod(receiver, "method_missing", missingArgs, kwargs, block, {
          ...options,
          bypassVisibility: true,
          explicitReceiver: false,
        });
      }
    }
    const hint = this.suggestMethod(receiver, name);
    const suffix = hint ? ` Did you mean?  ${hint}` : "";
    this.raise(
      "NoMethodError",
      `undefined method '${name}' for ${this.inspect(receiver)}:${this.typeName(receiver)}.${suffix}`,
      options.node || null,
    );
    return null;
  }
  suggestMethod(receiver, name) {
    const names = new Set();
    for (const owner of this.receiverChain(receiver)) {
      for (const key of owner.methods.keys()) {
        names.add(key);
      }
    }
    let best = null;
    let bestDistance = Infinity;
    for (const candidate of names) {
      const distance = editDistance(name, candidate);
      if (distance < bestDistance && distance <= 2) {
        bestDistance = distance;
        best = candidate;
      }
    }
    return best;
  }
  makeContext(frame, receiver, methodName, owner, node) {
    const runtime = this;
    return {
      runtime,
      frame,
      receiver,
      methodName,
      owner,
      node,
      call(target, name, args = [], kwargs = new Map(), block = null, options = {}) {
        return runtime.callMethod(target, name, args, kwargs, block, {
          frame,
          node,
          bypassVisibility: options.bypassVisibility ?? true,
          explicitReceiver: options.explicitReceiver ?? false,
          afterClass: options.afterClass || null,
        });
      },
      callProc(proc, args = [], kwargs = new Map(), block = null) {
        return runtime.callProc(proc, args, kwargs, block, frame);
      },
      yieldTo(block, args = [], kwargs = new Map()) {
        if (!block) {
          runtime.raise("LocalJumpError", "no block given (yield)");
        }
        return runtime.callProc(block, args, kwargs, null, frame);
      },
      raise(className, message) {
        runtime.raise(className, message, node);
      },
      str(text) {
        return runtime.makeString(text);
      },
      arr(items = []) {
        return runtime.makeArray(items);
      },
      hash(pairs = []) {
        return runtime.makeHash(pairs);
      },
      sym(name) {
        return runtime.symbol(name);
      },
      inspect(value) {
        return runtime.inspect(value);
      },
      toS(value) {
        return runtime.toString(value);
      },
    };
  }
  callProc(proc, args = [], kwargs = new Map(), block = null, callerFrame = null) {
    if (proc instanceof PawSymbol) {
      if (args.length === 0) {
        this.raise("ArgumentError", "no receiver given for symbol to proc");
      }
      const [receiver, ...rest] = args;
      return this.callMethod(receiver, proc.name, rest, kwargs, block, {
        frame: callerFrame,
        bypassVisibility: true,
      });
    }
    if (!(proc instanceof PawProc)) {
      const converted = this.tryConvert(proc, "to_proc");
      if (converted instanceof PawProc) {
        return this.callProc(converted, args, kwargs, block, callerFrame);
      }
      this.raise("TypeError", `wrong argument type ${this.typeName(proc)} (expected Proc)`);
    }
    if (proc.boundMethod) {
      const bound = proc.boundMethod;
      return this.callMethod(bound.receiver, bound.name, args, kwargs, block, {
        frame: callerFrame,
        bypassVisibility: true,
        afterClass: bound.afterClass || null,
      });
    }
    if (proc.builtin) {
      const ctx = this.makeContext(callerFrame, proc.selfValue, null, null, null);
      return proc.builtin(ctx, args, kwargs, block);
    }
    if (!this.invokeProcBody) {
      throw new PawRubyError("interpreter not attached to runtime");
    }
    return this.invokeProcBody(proc, args, kwargs, block, callerFrame);
  }
  procFromBlock(block, fallback) {
    if (block) {
      return block;
    }
    return fallback || null;
  }
  blockGiven(frame) {
    return Boolean(frame && frame.block);
  }
  constantLookup(name, crefStack, scope = null) {
    if (scope instanceof PawClass) {
      const found = this.constantInClass(scope, name, true);
      if (found.found) {
        return found;
      }
      return { found: false, value: null, owner: null };
    }
    if (scope === "top") {
      if (this.topLevel && this.topLevel.constants.has(name)) {
        return { found: true, value: this.topLevel.constants.get(name), owner: this.topLevel };
      }
      return { found: false, value: null, owner: null };
    }
    const stack = crefStack && crefStack.length > 0 ? crefStack : [this.topLevel];
    for (const cref of stack) {
      if (cref && cref.constants.has(name)) {
        return { found: true, value: cref.constants.get(name), owner: cref };
      }
    }
    for (const cref of stack) {
      if (!cref) {
        continue;
      }
      const found = this.constantInClass(cref, name, true);
      if (found.found) {
        return found;
      }
    }
    if (this.topLevel && this.topLevel.constants.has(name)) {
      return { found: true, value: this.topLevel.constants.get(name), owner: this.topLevel };
    }
    return { found: false, value: null, owner: null };
  }
  constantInClass(klass, name, includeAncestors = true) {
    const chain = includeAncestors ? this.ancestorsOf(klass) : [klass];
    for (const owner of chain) {
      if (owner.constants.has(name)) {
        return { found: true, value: owner.constants.get(name), owner };
      }
    }
    return { found: false, value: null, owner: null };
  }
  setConstant(scope, name, value) {
    const target = scope instanceof PawClass ? scope : this.topLevel;
    if (target.constants.has(name)) {
      this.warnings.push(`already initialized constant ${name}`);
    }
    target.constants.set(name, value);
    if (value instanceof PawClass && !value.name) {
      const prefix = target === this.topLevel || !target.name ? "" : `${target.name}::`;
      value.name = `${prefix}${name}`;
      this.classes.set(value.name, value);
    }
    return value;
  }
  classVariableOwner(klass, name) {
    let current = klass;
    while (current) {
      if (current.classVars.has(name)) {
        return current;
      }
      current = current.superclass;
    }
    return null;
  }
  getClassVariable(klass, name) {
    const owner = this.classVariableOwner(klass, name);
    if (!owner) {
      this.raise("NameError", `uninitialized class variable ${name} in ${klass && klass.name ? klass.name : "Object"}`);
    }
    return owner.classVars.get(name);
  }
  setClassVariable(klass, name, value) {
    const owner = this.classVariableOwner(klass, name) || klass;
    owner.classVars.set(name, value);
    return value;
  }
  runAtExitHooks() {
    const hooks = [...this.atExitHooks].reverse();
    this.atExitHooks = [];
    for (const hook of hooks) {
      this.callProc(hook, [], new Map());
    }
  }
}
export function editDistance(a, b) {
  const rows = a.length + 1;
  const cols = b.length + 1;
  const table = Array.from({ length: rows }, () => new Array(cols).fill(0));
  for (let i = 0; i < rows; i += 1) table[i][0] = i;
  for (let j = 0; j < cols; j += 1) table[0][j] = j;
  for (let i = 1; i < rows; i += 1) {
    for (let j = 1; j < cols; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      table[i][j] = Math.min(
        table[i - 1][j] + 1,
        table[i][j - 1] + 1,
        table[i - 1][j - 1] + cost,
      );
    }
  }
  return table[a.length][b.length];
}
