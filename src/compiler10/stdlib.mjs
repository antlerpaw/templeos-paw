import {
  PawArray, PawClass, PawFloat, PawHash, PawMatch, PawObject, PawProc, PawRange,
  PawRegexp, PawString, PawSymbol, PawThrow, BreakSignal, NextSignal,
  internSymbol, isTruthy, structuralEqual, eqlValue, hashKey, inspectBasic, unwrapNumber,
  emptyParams,
} from "./values.mjs";
import { installCollections } from "./stdlib_collections.mjs";
import { installExtra } from "./stdlib_extra.mjs";
export function def(runtime, owner, name, fn, visibility = "public") {
  return runtime.defineBuiltin(owner, name, fn, visibility);
}
export function defAll(runtime, owner, table, visibility = "public") {
  for (const [name, fn] of Object.entries(table)) {
    runtime.defineBuiltin(owner, name, fn, visibility);
  }
}
export class ThrowSignal {
  constructor(tag, value) {
    this.tag = tag;
    this.value = value;
  }
}
export function makeHelpers(runtime, interpreter) {
  return {
    runtime,
    interpreter,
    def: (owner, name, fn, visibility) => def(runtime, owner, name, fn, visibility),
    defClass: (owner, name, fn, visibility) => {
      const singleton = runtime.singletonClassOf(owner);
      return def(runtime, singleton, name, fn, visibility);
    },
    defAll: (owner, table, visibility) => defAll(runtime, owner, table, visibility),
    str: (text) => runtime.makeString(text),
    arr: (items = []) => runtime.makeArray(items),
    hash: (pairs = []) => runtime.makeHash(pairs),
    sym: (name) => runtime.symbol(name),
    cls: (name) => runtime.classes.get(name),
    truthy: isTruthy,
    eachArgs(ctx, receiver, callback) {
      const proc = runtime.makeProc({
        isLambda: false,
        builtin: (innerCtx, args) => callback(args),
      });
      return ctx.call(receiver, "each", [], new Map(), proc);
    },
    collectEach(ctx, receiver) {
      const out = [];
      this.eachArgs(ctx, receiver, (args) => {
        out.push(args);
        return null;
      });
      return out;
    },
    enumOrBlock(ctx, receiver, block, produce) {
      if (block) {
        return null;
      }
      return makeEnumerator(runtime, produce, receiver);
    },
    requireBlock(ctx, block, name) {
      if (!block) {
        return makeEnumerator(runtime, () => {
          const items = [];
          const proc = runtime.makeProc({
            builtin: (innerCtx, args) => {
              const result = ctx.call(receiverForEnum(ctx), name, args, new Map(), null);
              items.push(result);
              return result;
            },
          });
          void proc;
          return items;
        }, ctx.receiver);
      }
      return null;
    },
  };
}
function receiverForEnum(ctx) {
  return ctx.receiver;
}
export function makeEnumerator(runtime, produce, source = null, description = "each", transform = null) {
  const klass = runtime.classes.get("Enumerator");
  const object = new PawObject(klass);
  object.data = { produce, source, description, index: 0, cache: null, transform };
  return object;
}
export function makeLazyEnumerator(runtime, generatorFactory, source = null) {
  const klass = runtime.classes.get("Enumerator::Lazy") || runtime.classes.get("Enumerator");
  const object = new PawObject(klass);
  object.data = { lazy: true, generatorFactory, source, description: "lazy" };
  return object;
}
export function installStdlib(runtime, interpreter) {
  const basicObject = new PawClass("BasicObject", null, false);
  const objectClass = new PawClass("Object", basicObject, false);
  const moduleClass = new PawClass("Module", objectClass, false);
  const classClass = new PawClass("Class", moduleClass, false);
  basicObject.klass = classClass;
  objectClass.klass = classClass;
  moduleClass.klass = classClass;
  classClass.klass = classClass;
  runtime.topLevel = objectClass;
  runtime.classes.set("BasicObject", basicObject);
  runtime.classes.set("Object", objectClass);
  runtime.classes.set("Module", moduleClass);
  runtime.classes.set("Class", classClass);
  objectClass.constants.set("BasicObject", basicObject);
  objectClass.constants.set("Object", objectClass);
  objectClass.constants.set("Module", moduleClass);
  objectClass.constants.set("Class", classClass);
  const kernel = new PawClass("Kernel", null, true);
  kernel.klass = moduleClass;
  runtime.classes.set("Kernel", kernel);
  objectClass.constants.set("Kernel", kernel);
  objectClass.includedModules.push(kernel);
  const comparable = runtime.makeClass("Comparable", null, true);
  const enumerable = runtime.makeClass("Enumerable", null, true);
  void comparable;
  void enumerable;
  const numeric = runtime.makeClass("Numeric", objectClass);
  runtime.makeClass("Integer", numeric);
  runtime.makeClass("Float", numeric);
  runtime.makeClass("String", objectClass);
  runtime.makeClass("Array", objectClass);
  runtime.makeClass("Hash", objectClass);
  runtime.makeClass("Symbol", objectClass);
  runtime.makeClass("Range", objectClass);
  runtime.makeClass("Regexp", objectClass);
  runtime.makeClass("MatchData", objectClass);
  runtime.makeClass("Proc", objectClass);
  runtime.makeClass("Method", objectClass);
  runtime.makeClass("UnboundMethod", objectClass);
  runtime.makeClass("NilClass", objectClass);
  runtime.makeClass("TrueClass", objectClass);
  runtime.makeClass("FalseClass", objectClass);
  runtime.makeClass("Time", objectClass);
  runtime.makeClass("Random", objectClass);
  runtime.makeClass("Struct", objectClass);
  runtime.makeClass("Set", objectClass);
  runtime.makeClass("Enumerator", objectClass);
  const lazyClass = new PawClass("Enumerator::Lazy", runtime.classes.get("Enumerator"), false);
  lazyClass.klass = classClass;
  runtime.classes.set("Enumerator::Lazy", lazyClass);
  runtime.classes.get("Enumerator").constants.set("Lazy", lazyClass);
  runtime.makeClass("Binding", objectClass);
  runtime.makeClass("IO", objectClass);
  runtime.makeClass("File", runtime.classes.get("IO"));
  runtime.makeClass("Dir", objectClass);
  runtime.makeClass("StringIO", objectClass);
  runtime.makeClass("Encoding", objectClass);
  runtime.makeClass("Rational", numeric);
  runtime.makeClass("Complex", numeric);
  installExceptionHierarchy(runtime);
  const mainObject = new PawObject(objectClass);
  mainObject.data = { main: true };
  runtime.mainObject = mainObject;
  const helpers = makeHelpers(runtime, interpreter);
  installBasicObject(runtime, helpers);
  installObject(runtime, helpers);
  installKernel(runtime, helpers, interpreter);
  installClassModule(runtime, helpers, interpreter);
  installExceptionMethods(runtime, helpers);
  installComparable(runtime, helpers);
  installCollections(runtime, helpers, interpreter);
  installExtra(runtime, helpers, interpreter);
  installGlobals(runtime, helpers);
  return runtime;
}
function installExceptionHierarchy(runtime) {
  const objectClass = runtime.classes.get("Object");
  const exception = runtime.makeClass("Exception", objectClass);
  runtime.makeClass("NoMemoryError", exception);
  const scriptError = runtime.makeClass("ScriptError", exception);
  runtime.makeClass("SyntaxError", scriptError);
  runtime.makeClass("LoadError", scriptError);
  runtime.makeClass("NotImplementedError", scriptError);
  runtime.makeClass("SecurityError", exception);
  const signalException = runtime.makeClass("SignalException", exception);
  runtime.makeClass("Interrupt", signalException);
  runtime.makeClass("SystemExit", exception);
  runtime.makeClass("SystemStackError", exception);
  const standardError = runtime.makeClass("StandardError", exception);
  runtime.makeClass("ArgumentError", standardError);
  runtime.makeClass("EncodingError", standardError);
  runtime.makeClass("FiberError", standardError);
  const ioError = runtime.makeClass("IOError", standardError);
  runtime.makeClass("EOFError", ioError);
  const indexError = runtime.makeClass("IndexError", standardError);
  runtime.makeClass("KeyError", indexError);
  runtime.makeClass("StopIteration", indexError);
  runtime.makeClass("LocalJumpError", standardError);
  const nameError = runtime.makeClass("NameError", standardError);
  runtime.makeClass("NoMethodError", nameError);
  const rangeError = runtime.makeClass("RangeError", standardError);
  runtime.makeClass("FloatDomainError", rangeError);
  runtime.makeClass("RegexpError", standardError);
  const runtimeError = runtime.makeClass("RuntimeError", standardError);
  runtime.makeClass("FrozenError", runtimeError);
  runtime.makeClass("SystemCallError", standardError);
  runtime.makeClass("ThreadError", standardError);
  runtime.makeClass("TypeError", standardError);
  runtime.makeClass("ZeroDivisionError", standardError);
  runtime.makeClass("MathDomainError", standardError);
  runtime.makeClass("NoMatchingPatternError", standardError);
}
function installBasicObject(runtime, h) {
  const basic = h.cls("BasicObject");
  h.defAll(basic, {
    "==": (ctx, self, args) => self === args[0],
    "equal?": (ctx, self, args) => self === args[0],
    "!": (ctx, self) => !isTruthy(self),
    "!=": (ctx, self, args) => !isTruthy(ctx.call(self, "==", args)),
    "__id__": (ctx, self) => objectIdOf(runtime, self),
    object_id: (ctx, self) => objectIdOf(runtime, self),
    __send__: (ctx, self, args, kwargs, block) => sendImpl(runtime, ctx, self, args, kwargs, block, true),
    send: (ctx, self, args, kwargs, block) => sendImpl(runtime, ctx, self, args, kwargs, block, true),
    instance_eval: (ctx, self, args, kwargs, block) => instanceEvalImpl(runtime, ctx, self, args, block, false),
    instance_exec: (ctx, self, args, kwargs, block) => instanceExecImpl(runtime, ctx, self, args, kwargs, block),
    method_missing: (ctx, self, args) => {
      const name = args[0] instanceof PawSymbol ? args[0].name : String(args[0]);
      runtime.raise("NoMethodError", `undefined method '${name}' for ${runtime.inspect(self)}:${runtime.typeName(self)}`);
      return null;
    },
    singleton_method_added: () => null,
    singleton_method_removed: () => null,
    singleton_method_undefined: () => null,
  });
}
export function objectIdOf(runtime, value) {
  if (value === null || value === undefined) return 8;
  if (value === false) return 0;
  if (value === true) return 20;
  if (typeof value === "number") {
    return value * 2 + 1;
  }
  if (value instanceof PawFloat) {
    return value.objectId;
  }
  if (value.objectId !== undefined) return value.objectId;
  return 42;
}
export function sendImpl(runtime, ctx, self, args, kwargs, block, bypassVisibility) {
  if (args.length === 0) {
    runtime.raise("ArgumentError", "no method name given");
  }
  const nameValue = args[0];
  const name = nameValue instanceof PawSymbol ? nameValue.name
    : nameValue instanceof PawString ? nameValue.value
    : null;
  if (name === null) {
    runtime.raise("TypeError", `${runtime.inspect(nameValue)} is not a symbol nor a string`);
  }
  return runtime.callMethod(self, name, args.slice(1), kwargs, block, {
    frame: ctx.frame,
    node: ctx.node,
    bypassVisibility,
    explicitReceiver: !bypassVisibility,
  });
}
export function instanceEvalImpl(runtime, ctx, self, args, block, isClassEval) {
  if (block) {
    const proc = cloneProcWithSelf(runtime, block, self, isClassEval ? self : null);
    return runtime.callProc(proc, [self], new Map(), null, ctx.frame);
  }
  if (args.length >= 1 && args[0] instanceof PawString) {
    const frame = ctx.frame.derive({
      selfValue: self,
      cref: isClassEval && self instanceof PawClass ? self : runtime.singletonClassOf(self) || ctx.frame.cref,
      crefStack: isClassEval && self instanceof PawClass
        ? [self, ...ctx.frame.crefStack]
        : ctx.frame.crefStack,
      singletonContext: !isClassEval,
    });
    const filename = args[1] instanceof PawString ? args[1].value : "(eval)";
    return runtime.evalSource(args[0].value, frame, filename);
  }
  runtime.raise("ArgumentError", "wrong number of arguments (given 0, expected 1)");
  return null;
}
export function instanceExecImpl(runtime, ctx, self, args, kwargs, block) {
  if (!block) {
    runtime.raise("LocalJumpError", "no block given");
  }
  const proc = cloneProcWithSelf(runtime, block, self, null);
  return runtime.callProc(proc, args, kwargs, null, ctx.frame);
}
export function cloneProcWithSelf(runtime, proc, self, crefOverride) {
  const copy = runtime.makeProc({
    params: proc.params,
    body: proc.body,
    env: proc.env,
    selfValue: self,
    cref: crefOverride || proc.cref,
    crefStack: crefOverride ? [crefOverride, ...(proc.crefStack || [])] : proc.crefStack,
    isLambda: proc.isLambda,
    builtin: proc.builtin,
    boundMethod: proc.boundMethod,
    sourceLocation: proc.sourceLocation,
  });
  copy.returnTarget = proc.returnTarget;
  copy.capturedBlock = proc.capturedBlock;
  copy.capturedMethodName = proc.capturedMethodName;
  copy.capturedDefinedClass = proc.capturedDefinedClass;
  return copy;
}
function installObject(runtime, h) {
  const objectClass = h.cls("Object");
  h.defAll(objectClass, {
    class: (ctx, self) => runtime.classOf(self),
    singleton_class: (ctx, self) => {
      const singleton = runtime.singletonClassOf(self);
      if (!singleton) {
        runtime.raise("TypeError", `can't define singleton for ${runtime.typeName(self)}`);
      }
      return singleton;
    },
    freeze: (ctx, self) => {
      if (self && typeof self === "object") self.frozen = true;
      return self;
    },
    "frozen?": (ctx, self) => Boolean(self && typeof self === "object" && self.frozen),
    itself: (ctx, self) => self,
    tap: (ctx, self, args, kwargs, block) => {
      if (!block) return makeEnumerator(runtime, () => [[self]], self, "tap");
      ctx.callProc(block, [self]);
      return self;
    },
    then: (ctx, self, args, kwargs, block) => {
      if (!block) return makeEnumerator(runtime, () => [[self]], self, "then");
      return ctx.callProc(block, [self]);
    },
    yield_self: (ctx, self, args, kwargs, block) => {
      if (!block) return makeEnumerator(runtime, () => [[self]], self, "yield_self");
      return ctx.callProc(block, [self]);
    },
    "is_a?": (ctx, self, args) => {
      if (!(args[0] instanceof PawClass)) {
        runtime.raise("TypeError", "class or module required");
      }
      return runtime.isKindOf(self, args[0]);
    },
    "kind_of?": (ctx, self, args) => ctx.call(self, "is_a?", args),
    "instance_of?": (ctx, self, args) => runtime.isInstanceOf(self, args[0]),
    "nil?": (ctx, self) => self === null,
    "respond_to?": (ctx, self, args) => {
      const name = methodNameArg(runtime, args[0]);
      const includePrivate = isTruthy(args[1]);
      if (runtime.hasMethod(self, name, includePrivate)) {
        return true;
      }
      const found = runtime.lookupMethod(self, "respond_to_missing?");
      if (found && !(found.owner && found.owner.name === "Object" && found.entry.kind === "builtin")) {
        const result = ctx.call(self, "respond_to_missing?", [runtime.symbol(name), includePrivate]);
        return isTruthy(result);
      }
      return false;
    },
    "respond_to_missing?": () => false,
    method: (ctx, self, args) => makeMethodObject(runtime, self, methodNameArg(runtime, args[0]), false),
    public_method: (ctx, self, args) => makeMethodObject(runtime, self, methodNameArg(runtime, args[0]), true),
    singleton_method: (ctx, self, args) => {
      const name = methodNameArg(runtime, args[0]);
      const singleton = runtime.singletonClassOf(self, false);
      if (!singleton || !singleton.methods.has(name)) {
        runtime.raise("NameError", `undefined singleton method '${name}' for ${runtime.inspect(self)}`);
      }
      return makeMethodObject(runtime, self, name, false);
    },
    methods: (ctx, self, args) => methodNames(runtime, self, ["public", "protected"], args[0] !== false),
    public_methods: (ctx, self, args) => methodNames(runtime, self, ["public"], args[0] !== false),
    private_methods: (ctx, self, args) => methodNames(runtime, self, ["private"], args[0] !== false),
    protected_methods: (ctx, self, args) => methodNames(runtime, self, ["protected"], args[0] !== false),
    singleton_methods: (ctx, self, args) => {
      const singleton = runtime.singletonClassOf(self, false);
      if (!singleton) return runtime.makeArray([]);
      const names = [];
      const chain = args[0] === false ? [singleton] : runtime.ancestorsOf(singleton);
      for (const owner of chain) {
        if (owner === runtime.classOf(self)) break;
        for (const [name, entry] of owner.methods.entries()) {
          if (entry.visibility !== "private" && !names.includes(name)) names.push(name);
        }
      }
      return runtime.makeArray(names.sort().map((name) => runtime.symbol(name)));
    },
    instance_variables: (ctx, self) => {
      if (!self || typeof self !== "object" || !self.ivars) return runtime.makeArray([]);
      return runtime.makeArray(Array.from(self.ivars.keys()).map((name) => runtime.symbol(name)));
    },
    instance_variable_get: (ctx, self, args) => {
      const name = ivarNameArg(runtime, args[0]);
      if (self && typeof self === "object" && self.ivars && self.ivars.has(name)) {
        return self.ivars.get(name);
      }
      return null;
    },
    instance_variable_set: (ctx, self, args) => {
      const name = ivarNameArg(runtime, args[0]);
      runtime.checkFrozen(self);
      if (!self || typeof self !== "object" || !self.ivars) {
        runtime.raise("FrozenError", `can't modify frozen ${runtime.typeName(self)}`);
      }
      self.ivars.set(name, args[1]);
      return args[1];
    },
    "instance_variable_defined?": (ctx, self, args) => {
      const name = ivarNameArg(runtime, args[0]);
      return Boolean(self && typeof self === "object" && self.ivars && self.ivars.has(name));
    },
    remove_instance_variable: (ctx, self, args) => {
      const name = ivarNameArg(runtime, args[0]);
      if (!self || !self.ivars || !self.ivars.has(name)) {
        runtime.raise("NameError", `instance variable ${name} not defined`);
      }
      const value = self.ivars.get(name);
      self.ivars.delete(name);
      return value;
    },
    public_send: (ctx, self, args, kwargs, block) => sendImpl(runtime, ctx, self, args, kwargs, block, false),
    extend: (ctx, self, args) => {
      for (const mod of args) {
        runtime.extendObject(self, mod);
      }
      if (ctx.frame && ctx.frame.block) {
        ctx.callProc(ctx.frame.block, [self]);
      }
      return self;
    },
    display: (ctx, self, args) => {
      const text = runtime.toString(self);
      if (args[0]) {
        ctx.call(args[0], "write", [runtime.makeString(text)]);
      } else {
        runtime.writeOutput(text);
      }
      return null;
    },
    hash: (ctx, self) => hashCodeOf(runtime, self),
    "eql?": (ctx, self, args) => eqlValue(self, args[0]),
    "==": (ctx, self, args) => structuralEqual(self, args[0]),
    "===": (ctx, self, args) => runtime.equals(self, args[0]),
    inspect: (ctx, self) => runtime.makeString(inspectObject(runtime, self)),
    to_s: (ctx, self) => runtime.makeString(toStringObject(runtime, self)),
    to_str: null,
    define_singleton_method: (ctx, self, args, kwargs, block) => {
      const name = methodNameArg(runtime, args[0]);
      const proc = args[1] instanceof PawProc ? args[1] : block;
      if (!proc) {
        runtime.raise("ArgumentError", "tried to create Proc object without a block");
      }
      const singleton = runtime.singletonClassOf(self);
      if (!singleton) {
        runtime.raise("TypeError", `can't define singleton method for ${runtime.typeName(self)}`);
      }
      defineMethodFromProc(runtime, singleton, name, proc, "public");
      return runtime.symbol(name);
    },
    enum_for: (ctx, self, args, kwargs, block) => {
      const name = args.length > 0 ? methodNameArg(runtime, args[0]) : "each";
      const extra = args.slice(1);
      return makeEnumerator(runtime, () => {
        const out = [];
        const proc = runtime.makeProc({
          builtin: (innerCtx, callArgs) => {
            out.push(callArgs);
            return null;
          },
        });
        ctx.call(self, name, extra, kwargs, proc);
        return out;
      }, self, name);
    },
    to_enum: (ctx, self, args, kwargs, block) => ctx.call(self, "enum_for", args, kwargs, block),
    dup: (ctx, self, args, kwargs) => dupObject(runtime, ctx, self, false, kwargs),
    clone: (ctx, self, args, kwargs) => dupObject(runtime, ctx, self, true, kwargs),
    initialize_dup: (ctx, self, args) => self,
    initialize_clone: (ctx, self, args) => ctx.call(self, "initialize_dup", args),
    initialize_copy: (ctx, self, args) => self,
    "tainted?": () => false,
    taint: (ctx, self) => self,
    untaint: (ctx, self) => self,
    "trust?": () => true,
    trust: (ctx, self) => self,
    untrust: (ctx, self) => self,
  });
  delete objectClass.methods.get("to_str");
  objectClass.methods.delete("to_str");
}
export function methodNameArg(runtime, value) {
  if (value instanceof PawSymbol) return value.name;
  if (value instanceof PawString) return value.value;
  runtime.raise("TypeError", `${runtime.inspect(value)} is not a symbol nor a string`);
  return "";
}
export function ivarNameArg(runtime, value) {
  const name = methodNameArg(runtime, value);
  if (!/^@[A-Za-z_]\w*$/.test(name)) {
    runtime.raise("NameError", `'${name}' is not allowed as an instance variable name`);
  }
  return name;
}
export function methodNames(runtime, self, visibilities, includeAncestors) {
  const names = new Set();
  const chain = includeAncestors ? runtime.receiverChain(self) : [runtime.classOf(self)];
  for (const owner of chain) {
    if (!owner) continue;
    for (const [name, entry] of owner.methods.entries()) {
      if (visibilities.includes(entry.visibility)) {
        names.add(name);
      }
    }
  }
  if (self && typeof self === "object" && self.singletonClass && !includeAncestors) {
    for (const [name, entry] of self.singletonClass.methods.entries()) {
      if (visibilities.includes(entry.visibility)) names.add(name);
    }
  }
  return runtime.makeArray(Array.from(names).sort().map((name) => runtime.symbol(name)));
}
export function hashCodeOf(runtime, value) {
  const key = hashKey(value);
  let hash = 5381;
  for (let i = 0; i < key.length; i += 1) {
    hash = ((hash << 5) + hash + key.charCodeAt(i)) | 0;
  }
  return Math.abs(hash);
}
export function inspectObject(runtime, self) {
  if (self && self.data && self.data.main) {
    return "main";
  }
  if (self && self.data && self.data.inspectText) {
    return self.data.inspectText;
  }
  return inspectBasic(self);
}
export function toStringObject(runtime, self) {
  if (self && self.data && self.data.main) {
    return "main";
  }
  if (self instanceof PawClass) {
    return self.name || inspectBasic(self);
  }
  const className = runtime.typeName(self);
  return `#<${className}:0x${objectIdOf(runtime, self).toString(16)}>`;
}
export function makeMethodObject(runtime, receiver, name, publicOnly) {
  const found = runtime.lookupMethod(receiver, name);
  if (!found) {
    const respond = runtime.lookupMethod(receiver, "respond_to_missing?");
    if (!respond || (respond.owner && respond.owner.name === "Object" && respond.entry.kind === "builtin")) {
      runtime.raise("NameError", `undefined method '${name}' for ${runtime.inspect(receiver)}`);
    }
  }
  if (publicOnly && found && found.entry.visibility !== "public") {
    runtime.raise("NameError", `undefined method '${name}' for ${runtime.inspect(receiver)}`);
  }
  const object = new PawObject(runtime.classes.get("Method"));
  object.data = {
    receiver,
    name,
    entry: found ? found.entry : null,
    owner: found ? found.owner : null,
  };
  return object;
}
export function defineMethodFromProc(runtime, owner, name, proc, visibility = "public") {
  if (proc.builtin) {
    const builtin = proc.builtin;
    return runtime.defineBuiltin(owner, name, (ctx, self, args, kwargs, block) => {
      return builtin(ctx, args, kwargs, block, self);
    }, visibility);
  }
  if (proc.boundMethod) {
    const bound = proc.boundMethod;
    return runtime.defineBuiltin(owner, name, (ctx, self, args, kwargs, block) => {
      return runtime.callMethod(bound.receiver, bound.name, args, kwargs, block, {
        frame: ctx.frame,
        bypassVisibility: true,
      });
    }, visibility);
  }
  return runtime.defineRubyMethod(
    owner,
    name,
    proc.params,
    proc.body,
    proc.env,
    proc.cref || owner,
    proc.crefStack,
    visibility,
    null,
  );
}
export function dupObject(runtime, ctx, self, isClone, kwargs) {
  let copy;
  if (self instanceof PawString) {
    copy = runtime.makeString(self.value);
    copy.klass = self.klass;
  } else if (self instanceof PawArray) {
    copy = runtime.makeArray([...self.items]);
    copy.klass = self.klass;
  } else if (self instanceof PawHash) {
    copy = runtime.makeHash();
    copy.klass = self.klass;
    for (const [key, value] of self.pairs()) copy.set(key, value);
    copy.defaultValue = self.defaultValue;
    copy.defaultProc = self.defaultProc;
    copy.compareByIdentity = self.compareByIdentity;
  } else if (self instanceof PawObject && !(self instanceof PawClass)) {
    copy = new PawObject(self.klass);
    if (self.data && typeof self.data === "object") {
      copy.data = { ...self.data };
      if (Array.isArray(copy.data.items)) copy.data.items = [...copy.data.items];
      if (copy.data.table instanceof PawHash) {
        const table = runtime.makeHash();
        for (const [key, value] of copy.data.table.pairs()) table.set(key, value);
        copy.data.table = table;
      }
    }
  } else if (self instanceof PawClass) {
    runtime.raise("TypeError", "can't dup Class");
    return null;
  } else {
    runtime.raise("TypeError", `can't dup ${runtime.typeName(self)}`);
    return null;
  }
  if (self.ivars) {
    for (const [name, value] of self.ivars.entries()) {
      copy.ivars.set(name, value);
    }
  }
  if (isClone && self.singletonClass) {
    const singleton = runtime.singletonClassOf(copy);
    for (const [name, entry] of self.singletonClass.methods.entries()) {
      singleton.methods.set(name, entry.cloneWith(name));
    }
    singleton.includedModules.push(...self.singletonClass.includedModules);
    singleton.prependedModules.push(...self.singletonClass.prependedModules);
  }
  const freezeOption = kwargs ? kwargs.get("freeze") : undefined;
  if (isClone) {
    copy.frozen = freezeOption === undefined ? Boolean(self.frozen) : isTruthy(freezeOption);
  } else {
    copy.frozen = false;
  }
  const hook = isClone ? "initialize_clone" : "initialize_dup";
  const found = runtime.lookupMethod(copy, hook);
  if (found && !(found.owner && found.owner.name === "Object" && found.entry.kind === "builtin")) {
    ctx.call(copy, hook, [self]);
  }
  return copy;
}
function installKernel(runtime, h, interpreter) {
  const kernel = h.cls("Kernel");
  h.defAll(kernel, {
    puts: (ctx, self, args) => {
      if (args.length === 0) {
        runtime.writeOutput("\n");
        return null;
      }
      for (const arg of args) {
        writePutsValue(runtime, arg, new Set());
      }
      return null;
    },
    print: (ctx, self, args) => {
      if (args.length === 0) {
        const last = runtime.globals.get("$_");
        runtime.writeOutput(last ? runtime.toString(last) : "");
        return null;
      }
      for (const arg of args) {
        runtime.writeOutput(runtime.toString(arg));
      }
      return null;
    },
    p: (ctx, self, args) => {
      for (const arg of args) {
        runtime.writeOutput(`${runtime.inspect(arg)}\n`);
      }
      if (args.length === 0) return null;
      if (args.length === 1) return args[0];
      return runtime.makeArray(args);
    },
    pp: (ctx, self, args) => {
      for (const arg of args) {
        runtime.writeOutput(`${prettyInspect(runtime, arg, 0, new Set())}\n`);
      }
      if (args.length === 1) return args[0];
      return runtime.makeArray(args);
    },
    printf: (ctx, self, args) => {
      const formatted = formatString(runtime, ctx, args);
      runtime.writeOutput(formatted);
      return null;
    },
    sprintf: (ctx, self, args) => runtime.makeString(formatString(runtime, ctx, args)),
    format: (ctx, self, args) => runtime.makeString(formatString(runtime, ctx, args)),
    gets: (ctx, self, args) => {
      const line = runtime.readLine();
      if (line === null) return null;
      const text = line.endsWith("\n") ? line : `${line}\n`;
      const value = runtime.makeString(text);
      runtime.globals.set("$_", value);
      return value;
    },
    readline: (ctx, self, args) => {
      const value = ctx.call(self, "gets", args);
      if (value === null) runtime.raise("EOFError", "end of file reached");
      return value;
    },
    readlines: (ctx, self) => {
      const lines = [];
      while (true) {
        const line = runtime.readLine();
        if (line === null) break;
        lines.push(runtime.makeString(line.endsWith("\n") ? line : `${line}\n`));
      }
      return runtime.makeArray(lines);
    },
    rand: (ctx, self, args) => {
      if (args.length === 0 || args[0] === null) {
        return runtime.makeFloat(runtime.nextRandom());
      }
      const limit = args[0];
      if (limit instanceof PawRange) {
        const begin = unwrapNumber(limit.begin);
        const end = unwrapNumber(limit.end);
        if (begin !== null && end !== null) {
          if (Number.isInteger(begin) && Number.isInteger(end)) {
            const size = end - begin + (limit.excludeEnd ? 0 : 1);
            if (size <= 0) runtime.raise("ArgumentError", "invalid range");
            return begin + Math.floor(runtime.nextRandom() * size);
          }
          return runtime.makeFloat(begin + runtime.nextRandom() * (end - begin));
        }
        runtime.raise("TypeError", "bad value for range");
      }
      const max = runtime.expectInteger(limit);
      if (max <= 0) return runtime.makeFloat(runtime.nextRandom());
      return Math.floor(runtime.nextRandom() * max);
    },
    srand: (ctx, self, args) => {
      const previous = runtime.randomState;
      const seed = args.length > 0 ? runtime.expectInteger(args[0]) : Math.floor(Math.random() * 2 ** 31);
      runtime.randomState = seed >>> 0 || 1;
      return previous;
    },
    loop: (ctx, self, args, kwargs, block) => {
      if (!block) {
        return makeEnumerator(runtime, () => {
          const out = [];
          while (true) out.push([]);
          return out;
        }, self, "loop");
      }
      while (true) {
        try {
          ctx.callProc(block, []);
        } catch (error) {
          if (error instanceof BreakSignal) return error.value;
          if (error instanceof NextSignal) continue;
          if (error instanceof PawThrow && runtime.isKindOf(error.exceptionObject, h.cls("StopIteration"))) {
            return error.exceptionObject;
          }
          throw error;
        }
      }
    },
    raise: (ctx, self, args, kwargs) => raiseImpl(runtime, ctx, args, kwargs),
    fail: (ctx, self, args, kwargs) => raiseImpl(runtime, ctx, args, kwargs),
    lambda: (ctx, self, args, kwargs, block) => {
      if (!block) runtime.raise("ArgumentError", "tried to create Proc object without a block");
      const copy = cloneProcWithSelf(runtime, block, block.selfValue, null);
      copy.isLambda = true;
      return copy;
    },
    proc: (ctx, self, args, kwargs, block) => {
      if (!block) runtime.raise("ArgumentError", "tried to create Proc object without a block");
      const copy = cloneProcWithSelf(runtime, block, block.selfValue, null);
      copy.isLambda = false;
      return copy;
    },
    "block_given?": (ctx) => Boolean(ctx.frame && ctx.frame.block),
    "iterator?": (ctx) => Boolean(ctx.frame && ctx.frame.block),
    caller: (ctx, self, args) => {
      const frames = callerStrings(runtime, ctx);
      const start = args.length > 0 ? runtime.expectInteger(args[0]) : 1;
      const length = args.length > 1 ? runtime.expectInteger(args[1]) : frames.length;
      return runtime.makeArray(frames.slice(start, start + length).map((text) => runtime.makeString(text)));
    },
    caller_locations: (ctx, self, args) => ctx.call(self, "caller", args),
    "__method__": (ctx) => (ctx.frame && ctx.frame.methodName ? runtime.symbol(ctx.frame.methodName) : null),
    "__callee__": (ctx) => (ctx.frame && ctx.frame.methodName ? runtime.symbol(ctx.frame.methodName) : null),
    eval: (ctx, self, args) => {
      if (!(args[0] instanceof PawString)) {
        runtime.raise("TypeError", "no implicit conversion into String");
      }
      let frame = ctx.frame;
      if (args[1] instanceof PawObject && args[1].data && args[1].data.frame) {
        frame = args[1].data.frame;
      }
      const filename = args[2] instanceof PawString ? args[2].value : "(eval)";
      return runtime.evalSource(args[0].value, frame, filename);
    },
    binding: (ctx) => {
      const object = new PawObject(h.cls("Binding"));
      object.data = { frame: ctx.frame };
      return object;
    },
    local_variables: (ctx) => {
      const names = ctx.frame ? ctx.frame.env.names() : [];
      return runtime.makeArray(names.map((name) => runtime.symbol(name)));
    },
    global_variables: () => {
      const names = Array.from(runtime.globals.keys());
      return runtime.makeArray(names.map((name) => runtime.symbol(name)));
    },
    at_exit: (ctx, self, args, kwargs, block) => {
      if (!block) runtime.raise("ArgumentError", "called without a block");
      runtime.atExitHooks.push(block);
      return block;
    },
    exit: (ctx, self, args) => {
      const status = args.length === 0 ? true : args[0];
      const code = status === true ? 0 : status === false ? 1 : runtime.expectInteger(status);
      const object = runtime.makeException("SystemExit", "exit");
      object.data.status = code;
      object.ivars.set("@status", code);
      throw new PawThrow(object, ctx.node);
    },
    "exit!": (ctx, self, args) => ctx.call(self, "exit", args),
    abort: (ctx, self, args) => {
      if (args[0]) runtime.writeOutput(`${runtime.toString(args[0])}\n`);
      return ctx.call(self, "exit", [false]);
    },
    sleep: (ctx, self, args) => {
      if (args.length === 0) return 0;
      const seconds = runtime.expectNumber(args[0]);
      return Math.floor(seconds);
    },
    warn: (ctx, self, args) => {
      for (const arg of args) {
        runtime.writeOutput(`${runtime.toString(arg)}\n`);
      }
      return null;
    },
    require: (ctx, self, args) => requireImpl(runtime, args[0]),
    require_relative: (ctx, self, args) => requireImpl(runtime, args[0]),
    load: (ctx, self, args) => {
      const name = runtime.expectString(args[0]);
      const files = runtime.host.files || {};
      if (Object.prototype.hasOwnProperty.call(files, name)) {
        runtime.evalSource(String(files[name]), interpreter.topFrame(), name);
        return true;
      }
      runtime.raise("LoadError", `cannot load such file -- ${name}`);
      return false;
    },
    catch: (ctx, self, args, kwargs, block) => {
      if (!block) runtime.raise("LocalJumpError", "no block given");
      const tag = args.length > 0 ? args[0] : runtime.symbol(`catch-${Math.floor(runtime.nextRandom() * 1e9)}`);
      try {
        return ctx.callProc(block, [tag]);
      } catch (error) {
        if (error instanceof ThrowSignal && structuralEqual(error.tag, tag)) {
          return error.value;
        }
        throw error;
      }
    },
    throw: (ctx, self, args) => {
      if (args.length === 0) runtime.raise("ArgumentError", "wrong number of arguments (given 0, expected 1..2)");
      throw new ThrowSignal(args[0], args.length > 1 ? args[1] : null);
    },
    Integer: (ctx, self, args, kwargs) => kernelInteger(runtime, args, kwargs),
    Float: (ctx, self, args) => kernelFloat(runtime, args),
    String: (ctx, self, args) => runtime.makeString(runtime.toString(args[0])),
    Array: (ctx, self, args) => kernelArray(runtime, ctx, args[0]),
    Hash: (ctx, self, args) => {
      if (args.length === 0 || args[0] === null) return runtime.makeHash();
      if (args[0] instanceof PawArray) {
        const hash = runtime.makeHash();
        for (const pair of args[0].items) {
          if (pair instanceof PawArray && pair.items.length >= 2) {
            hash.set(pair.items[0], pair.items[1]);
          }
        }
        return hash;
      }
      const converted = runtime.tryConvert(args[0], "to_hash");
      if (converted instanceof PawHash) return converted;
      runtime.raise("TypeError", `can't convert ${runtime.typeName(args[0])} into Hash`);
      return null;
    },
    Rational: (ctx, self, args) => makeRational(runtime, args),
    Complex: (ctx, self, args) => makeComplex(runtime, args),
    system: (ctx, self, args) => {
      if (typeof runtime.host.shell === "function") {
        const command = args.map((arg) => runtime.toString(arg)).join(" ");
        const result = runtime.host.shell(command);
        return result === undefined ? true : Boolean(result);
      }
      return null;
    },
    "`": (ctx, self, args) => {
      if (typeof runtime.host.shell === "function") {
        return runtime.makeString(String(runtime.host.shell(runtime.toString(args[0])) ?? ""));
      }
      runtime.raise("NotImplementedError", "backtick execution needs a host.shell function");
      return null;
    },
    trap: (ctx, self, args, kwargs, block) => null,
    test: (ctx, self, args) => {
      const flag = args[0] instanceof PawString ? args[0].value : "";
      const name = args[1] ? runtime.expectString(args[1]) : "";
      const files = runtime.host.files || {};
      if (flag === "e" || flag === "f") return Object.prototype.hasOwnProperty.call(files, name);
      if (flag === "d") return false;
      if (flag === "z") return name.length === 0;
      return false;
    },
    select: () => null,
    chomp: (ctx, self, args) => {
      const last = runtime.globals.get("$_");
      if (last instanceof PawString) {
        return ctx.call(last, "chomp", args);
      }
      return null;
    },
    chop: (ctx, self) => {
      const last = runtime.globals.get("$_");
      if (last instanceof PawString) return ctx.call(last, "chop", []);
      return null;
    },
    gsub: (ctx, self, args, kwargs, block) => {
      const last = runtime.globals.get("$_");
      if (last instanceof PawString) return ctx.call(last, "gsub", args, kwargs, block);
      return null;
    },
    sub: (ctx, self, args, kwargs, block) => {
      const last = runtime.globals.get("$_");
      if (last instanceof PawString) return ctx.call(last, "sub", args, kwargs, block);
      return null;
    },
    split: (ctx, self, args) => {
      const last = runtime.globals.get("$_");
      if (last instanceof PawString) return ctx.call(last, "split", args);
      return runtime.makeArray([]);
    },
    "class?": () => false,
    frozen_string_literal: () => runtime.frozenStringLiteral,
  });
  void interpreter;
}
export function writePutsValue(runtime, value, seen) {
  if (value instanceof PawArray) {
    if (value.items.length === 0) {
      runtime.writeOutput("\n");
      return;
    }
    if (seen.has(value)) {
      runtime.writeOutput("[...]\n");
      return;
    }
    seen.add(value);
    for (const item of value.items) {
      writePutsValue(runtime, item, seen);
    }
    seen.delete(value);
    return;
  }
  const text = runtime.toString(value);
  if (text.endsWith("\n")) {
    runtime.writeOutput(text);
  } else {
    runtime.writeOutput(`${text}\n`);
  }
}
export function prettyInspect(runtime, value, depth, seen) {
  if (value instanceof PawArray) {
    if (value.items.length === 0) return "[]";
    if (seen.has(value)) return "[...]";
    seen.add(value);
    const indent = " ".repeat((depth + 1) * 2);
    const closing = " ".repeat(depth * 2);
    const parts = value.items.map((item) => `${indent}${prettyInspect(runtime, item, depth + 1, seen)}`);
    seen.delete(value);
    return `[\n${parts.join(",\n")}\n${closing}]`;
  }
  if (value instanceof PawHash) {
    if (value.size === 0) return "{}";
    if (seen.has(value)) return "{...}";
    seen.add(value);
    const indent = " ".repeat((depth + 1) * 2);
    const closing = " ".repeat(depth * 2);
    const parts = value.pairs().map(([key, item]) => {
      const keyText = key instanceof PawSymbol ? `${key.name}:` : `${runtime.inspect(key)}=>`;
      return `${indent}${keyText} ${prettyInspect(runtime, item, depth + 1, seen)}`;
    });
    seen.delete(value);
    return `{\n${parts.join(",\n")}\n${closing}}`;
  }
  return runtime.inspect(value);
}
export function formatString(runtime, ctx, args) {
  if (args.length === 0) {
    runtime.raise("ArgumentError", "wrong number of arguments (given 0, expected 1+)");
  }
  let format = runtime.expectString(args[0]);
  let values = args.slice(1);
  if (values.length === 1 && values[0] instanceof PawArray) {
    values = [...values[0].items];
  }
  let hashValues = null;
  if (values.length === 1 && values[0] instanceof PawHash) {
    hashValues = values[0];
  }
  let index = 0;
  let out = "";
  let i = 0;
  while (i < format.length) {
    const ch = format[i];
    if (ch !== "%") {
      out += ch;
      i += 1;
      continue;
    }
    if (format[i + 1] === "%") {
      out += "%";
      i += 2;
      continue;
    }
    let cursor = i + 1;
    let named = null;
    if (format[cursor] === "<") {
      const close = format.indexOf(">", cursor);
      if (close !== -1) {
        named = format.slice(cursor + 1, close);
        cursor = close + 1;
      }
    } else if (format[cursor] === "{") {
      const close = format.indexOf("}", cursor);
      if (close !== -1) {
        named = format.slice(cursor + 1, close);
        cursor = close + 1;
        const value = hashValues ? hashValues.getEntry(runtime.symbol(named)) : null;
        out += value ? runtime.toString(value.value) : "";
        i = cursor;
        continue;
      }
    }
    let flags = "";
    while (cursor < format.length && "-+ #0".includes(format[cursor])) {
      flags += format[cursor];
      cursor += 1;
    }
    let width = "";
    while (cursor < format.length && /[0-9]/.test(format[cursor])) {
      width += format[cursor];
      cursor += 1;
    }
    let precision = null;
    if (format[cursor] === ".") {
      cursor += 1;
      let digits = "";
      while (cursor < format.length && /[0-9]/.test(format[cursor])) {
        digits += format[cursor];
        cursor += 1;
      }
      precision = digits === "" ? 0 : Number(digits);
    }
    const spec = format[cursor];
    cursor += 1;
    let value;
    if (named !== null) {
      const entry = hashValues ? hashValues.getEntry(runtime.symbol(named)) : null;
      value = entry ? entry.value : null;
    } else {
      value = values[index];
      index += 1;
    }
    out += formatOne(runtime, ctx, spec, value, flags, width, precision);
    i = cursor;
  }
  void format;
  return out;
}
function formatOne(runtime, ctx, spec, value, flags, width, precision) {
  let text;
  const leftAlign = flags.includes("-");
  const zeroPad = flags.includes("0") && !leftAlign;
  const plus = flags.includes("+");
  const space = flags.includes(" ");
  switch (spec) {
    case "s":
      text = runtime.toString(value);
      if (precision !== null) text = text.slice(0, precision);
      break;
    case "p":
      text = runtime.inspect(value);
      break;
    case "d":
    case "i":
    case "u": {
      const number = Math.trunc(runtime.expectNumber(value));
      text = String(Math.abs(number));
      if (precision !== null) text = text.padStart(precision, "0");
      const sign = number < 0 ? "-" : plus ? "+" : space ? " " : "";
      text = sign + text;
      break;
    }
    case "f":
    case "F": {
      const number = runtime.expectNumber(value);
      text = number.toFixed(precision === null ? 6 : precision);
      if (number >= 0 && plus) text = `+${text}`;
      if (number >= 0 && space && !plus) text = ` ${text}`;
      break;
    }
    case "e":
    case "E": {
      const number = runtime.expectNumber(value);
      text = number.toExponential(precision === null ? 6 : precision);
      if (spec === "E") text = text.toUpperCase();
      break;
    }
    case "g":
    case "G": {
      const number = runtime.expectNumber(value);
      text = String(Number(number.toPrecision(precision === null ? 6 : precision)));
      if (spec === "G") text = text.toUpperCase();
      break;
    }
    case "x":
    case "X": {
      const number = Math.trunc(runtime.expectNumber(value));
      text = (number >>> 0).toString(16);
      if (precision !== null) text = text.padStart(precision, "0");
      if (flags.includes("#")) text = `0x${text}`;
      if (spec === "X") text = text.toUpperCase();
      break;
    }
    case "o": {
      const number = Math.trunc(runtime.expectNumber(value));
      text = (number >>> 0).toString(8);
      if (flags.includes("#") && !text.startsWith("0")) text = `0${text}`;
      break;
    }
    case "b": {
      const number = Math.trunc(runtime.expectNumber(value));
      text = (number >>> 0).toString(2);
      if (flags.includes("#")) text = `0b${text}`;
      break;
    }
    case "c": {
      if (typeof value === "number") text = String.fromCodePoint(value);
      else text = runtime.toString(value).charAt(0);
      break;
    }
    default:
      runtime.raise("ArgumentError", `malformed format string - %${spec}`);
      text = "";
  }
  const targetWidth = width === "" ? 0 : Number(width);
  if (text.length < targetWidth) {
    if (leftAlign) {
      text = text.padEnd(targetWidth, " ");
    } else if (zeroPad && /^-?\d/.test(text)) {
      const sign = text.startsWith("-") || text.startsWith("+") || text.startsWith(" ") ? text[0] : "";
      const rest = sign ? text.slice(1) : text;
      text = sign + rest.padStart(targetWidth - sign.length, "0");
    } else {
      text = text.padStart(targetWidth, " ");
    }
  }
  void ctx;
  return text;
}
export function raiseImpl(runtime, ctx, args, kwargs) {
  let exceptionObject = null;
  let message = null;
  let cause = kwargs && kwargs.has("cause") ? kwargs.get("cause") : null;
  if (args.length === 0) {
    const current = runtime.globals.get("$!");
    if (current) {
      throw new PawThrow(current, ctx.node);
    }
    exceptionObject = runtime.makeException("RuntimeError", "");
    exceptionObject.ivars.set("@message", runtime.makeString(""));
  } else if (args[0] instanceof PawString) {
    message = args[0].value;
    exceptionObject = runtime.makeException("RuntimeError", message);
  } else if (args[0] instanceof PawClass) {
    const klass = args[0];
    message = args[1] !== undefined ? runtime.toString(args[1]) : klass.name;
    const found = runtime.lookupMethod(klass, "exception");
    if (found && !(found.owner && found.owner.name === "Exception" && found.entry.kind === "builtin")) {
      exceptionObject = ctx.call(klass, "exception", args.slice(1));
    } else {
      exceptionObject = new PawObject(klass);
      exceptionObject.ivars.set("@message", runtime.makeString(message));
      exceptionObject.data = { exceptionMessage: message };
    }
  } else if (args[0] instanceof PawObject) {
    exceptionObject = args[0];
    if (args[1] !== undefined) {
      message = runtime.toString(args[1]);
      exceptionObject.ivars.set("@message", runtime.makeString(message));
      if (!exceptionObject.data) exceptionObject.data = {};
      exceptionObject.data.exceptionMessage = message;
    }
  } else {
    runtime.raise("TypeError", "exception class/object expected");
  }
  if (!cause) {
    const current = runtime.globals.get("$!");
    if (current && current !== exceptionObject) {
      cause = current;
    }
  }
  if (cause) {
    exceptionObject.ivars.set("@cause", cause);
  }
  if (exceptionObject.data && !exceptionObject.data.backtrace) {
    exceptionObject.data.backtrace = callerStrings(runtime, ctx);
  }
  throw new PawThrow(exceptionObject, ctx.node);
}
export function callerStrings(runtime, ctx) {
  const out = [];
  const stack = [...runtime.callStack].reverse();
  for (const entry of stack) {
    const node = entry.node;
    const where = node ? `(pawruby):${node.line}` : "(pawruby)";
    out.push(`${where}:in '${entry.name || "block"}'`);
  }
  if (ctx && ctx.node) {
    out.unshift(`(pawruby):${ctx.node.line}:in '${ctx.methodName || "<main>"}'`);
  }
  return out;
}
const KNOWN_LIBRARIES = new Set([
  "json", "set", "date", "ostruct", "stringio", "base64", "digest",
  "digest/sha2", "securerandom", "time", "uri", "cgi", "erb", "yaml",
  "csv", "benchmark", "pp", "English", "forwardable", "delegate",
]);
export function requireImpl(runtime, value) {
  const name = runtime.expectString(value);
  const normalized = name.replace(/\.rb$/, "");
  if (runtime.loadedFeatures.has(normalized)) {
    return false;
  }
  const files = runtime.host.files || {};
  if (Object.prototype.hasOwnProperty.call(files, name) || Object.prototype.hasOwnProperty.call(files, `${normalized}.rb`)) {
    const source = files[name] ?? files[`${normalized}.rb`];
    runtime.loadedFeatures.add(normalized);
    runtime.evalSource(String(source), null, name);
    return true;
  }
  if (KNOWN_LIBRARIES.has(normalized)) {
    runtime.loadedFeatures.add(normalized);
    return true;
  }
  runtime.raise("LoadError", `cannot load such file -- ${name}`);
  return false;
}
export function kernelInteger(runtime, args, kwargs) {
  const value = args[0];
  const base = args.length > 1 ? runtime.expectInteger(args[1]) : 0;
  const exceptionFlag = kwargs && kwargs.has("exception") ? isTruthy(kwargs.get("exception")) : true;
  try {
    if (unwrapNumber(value) !== null) return Math.trunc(unwrapNumber(value));
    if (value === true || value === false || value === null) {
      runtime.raise("TypeError", `can't convert ${runtime.typeName(value)} into Integer`);
    }
    if (value instanceof PawString) {
      const text = value.value.trim().replace(/_/g, "");
      if (base === 0) {
        if (/^[+-]?0x[0-9a-fA-F]+$/.test(text)) return parseInt(text, 16);
        if (/^[+-]?0b[01]+$/.test(text)) return parseInt(text.replace(/0b/i, ""), 2) * (text.startsWith("-") ? -1 : 1);
        if (/^[+-]?0o[0-7]+$/.test(text)) return parseInt(text.replace(/0o/i, ""), 8) * (text.startsWith("-") ? -1 : 1);
      }
      const parsed = parseInt(text, base === 0 ? 10 : base);
      const valid = base === 0
        ? /^[+-]?\d+$/.test(text)
        : new RegExp(`^[+-]?[0-9a-zA-Z]+$`).test(text);
      if (!valid || Number.isNaN(parsed)) {
        runtime.raise("ArgumentError", `invalid value for Integer(): ${runtime.inspect(value)}`);
      }
      return parsed;
    }
    const converted = runtime.tryConvert(value, "to_int");
    if (unwrapNumber(converted) !== null) return Math.trunc(unwrapNumber(converted));
    runtime.raise("TypeError", `can't convert ${runtime.typeName(value)} into Integer`);
    return 0;
  } catch (error) {
    if (!exceptionFlag && error instanceof PawThrow) return null;
    throw error;
  }
}
export function kernelFloat(runtime, args) {
  const value = args[0];
  if (unwrapNumber(value) !== null) return runtime.makeFloat(unwrapNumber(value));
  if (value instanceof PawString) {
    const text = value.value.trim().replace(/_/g, "");
    if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(text)) {
      runtime.raise("ArgumentError", `invalid value for Float(): ${runtime.inspect(value)}`);
    }
    return runtime.makeFloat(parseFloat(text));
  }
  const converted = runtime.tryConvert(value, "to_f");
  if (unwrapNumber(converted) !== null) return runtime.makeFloat(unwrapNumber(converted));
  runtime.raise("TypeError", `can't convert ${runtime.typeName(value)} into Float`);
  return 0;
}
export function kernelArray(runtime, ctx, value) {
  if (value === null || value === undefined) return runtime.makeArray([]);
  if (value instanceof PawArray) return value;
  const converted = runtime.tryConvert(value, "to_ary");
  if (converted instanceof PawArray) return converted;
  const toA = runtime.lookupMethod(value, "to_a");
  if (toA && !(toA.owner && toA.owner.name === "Object")) {
    const result = ctx.call(value, "to_a", []);
    if (result instanceof PawArray) return result;
  }
  return runtime.makeArray([value]);
}
export function makeRational(runtime, args) {
  let numerator;
  let denominator;
  if (args.length === 1 && args[0] instanceof PawString) {
    const parts = args[0].value.split("/");
    numerator = parseInt(parts[0], 10);
    denominator = parts.length > 1 ? parseInt(parts[1], 10) : 1;
  } else {
    numerator = runtime.expectInteger(args[0]);
    denominator = args.length > 1 ? runtime.expectInteger(args[1]) : 1;
  }
  if (denominator === 0) runtime.raise("ZeroDivisionError", "divided by 0");
  const divisor = gcd(Math.abs(numerator), Math.abs(denominator));
  numerator /= divisor;
  denominator /= divisor;
  if (denominator < 0) {
    numerator = -numerator;
    denominator = -denominator;
  }
  const object = new PawObject(runtime.classes.get("Rational"));
  object.data = { numerator, denominator };
  object.frozen = true;
  return object;
}
export function makeComplex(runtime, args) {
  const real = args.length > 0 ? runtime.expectNumber(args[0]) : 0;
  const imaginary = args.length > 1 ? runtime.expectNumber(args[1]) : 0;
  const object = new PawObject(runtime.classes.get("Complex"));
  object.data = { real, imaginary };
  object.frozen = true;
  return object;
}
export function gcd(a, b) {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y !== 0) {
    const next = x % y;
    x = y;
    y = next;
  }
  return x;
}
function installClassModule(runtime, h, interpreter) {
  const moduleClass = h.cls("Module");
  const classClass = h.cls("Class");
  h.defAll(moduleClass, {
    new: (ctx, self, args, kwargs, block) => {
      if (self === classClass) {
        const superclass = args.length > 0 ? args[0] : h.cls("Object");
        if (!(superclass instanceof PawClass) || superclass.isModule) {
          runtime.raise("TypeError", `superclass must be a Class (${runtime.typeName(superclass)} given)`);
        }
        const klass = new PawClass(null, superclass, false);
        klass.klass = classClass;
        if (block) {
          const proc = cloneProcWithSelf(runtime, block, klass, klass);
          runtime.callProc(proc, [klass], new Map(), null, ctx.frame);
        }
        const inherited = runtime.lookupMethod(superclass, "inherited");
        if (inherited && !(inherited.owner && inherited.owner.name === "Class" && inherited.entry.kind === "builtin")) {
          ctx.call(superclass, "inherited", [klass]);
        }
        return klass;
      }
      if (self === moduleClass) {
        const mod = new PawClass(null, null, true);
        mod.klass = moduleClass;
        if (block) {
          const proc = cloneProcWithSelf(runtime, block, mod, mod);
          runtime.callProc(proc, [mod], new Map(), null, ctx.frame);
        }
        return mod;
      }
      return instantiate(runtime, ctx, self, args, kwargs, block);
    },
    allocate: (ctx, self) => allocateInstance(runtime, self),
    name: (ctx, self) => (self.name ? runtime.makeString(self.name) : null),
    to_s: (ctx, self) => runtime.makeString(self.name || inspectBasic(self)),
    inspect: (ctx, self) => runtime.makeString(self.name || inspectBasic(self)),
    superclass: (ctx, self) => {
      if (self.isModule) return null;
      return self.superclass || null;
    },
    ancestors: (ctx, self) => runtime.makeArray(runtime.ancestorsOf(self)),
    included_modules: (ctx, self) => {
      const modules = runtime.ancestorsOf(self).filter((item) => item.isModule);
      return runtime.makeArray(modules);
    },
    include: (ctx, self, args) => {
      for (const mod of args) runtime.includeModule(self, mod, false);
      return self;
    },
    prepend: (ctx, self, args) => {
      for (const mod of args) runtime.includeModule(self, mod, true);
      return self;
    },
    extend: (ctx, self, args, kwargs, block) => {
      for (const mod of args) runtime.extendObject(self, mod);
      if (block) ctx.callProc(block, [self]);
      return self;
    },
    attr_reader: (ctx, self, args) => defineAttr(runtime, self, args, true, false),
    attr_writer: (ctx, self, args) => defineAttr(runtime, self, args, false, true),
    attr_accessor: (ctx, self, args) => defineAttr(runtime, self, args, true, true),
    attr: (ctx, self, args) => {
      const writable = isTruthy(args[1]);
      return defineAttr(runtime, self, [args[0]], true, writable);
    },
    define_method: (ctx, self, args, kwargs, block) => {
      const name = methodNameArg(runtime, args[0]);
      const proc = args[1] instanceof PawProc ? args[1] : block;
      if (!proc) runtime.raise("ArgumentError", "tried to create Proc object without a block");
      defineMethodFromProc(runtime, self, name, proc, self.defaultVisibility || "public");
      return runtime.symbol(name);
    },
    alias_method: (ctx, self, args) => {
      const newName = methodNameArg(runtime, args[0]);
      const oldName = methodNameArg(runtime, args[1]);
      const found = runtime.ancestorsOf(self)
        .map((owner) => owner.methods.get(oldName))
        .find((entry) => entry);
      if (!found) {
        runtime.raise("NameError", `undefined method '${oldName}' for ${runtime.inspect(self)}`);
      }
      self.methods.set(newName, found.cloneWith(newName));
      return runtime.symbol(newName);
    },
    remove_method: (ctx, self, args) => {
      for (const arg of args) {
        const name = methodNameArg(runtime, arg);
        if (!self.methods.has(name)) {
          runtime.raise("NameError", `method '${name}' not defined in ${runtime.inspect(self)}`);
        }
        self.methods.delete(name);
      }
      return self;
    },
    undef_method: (ctx, self, args) => {
      for (const arg of args) {
        const name = methodNameArg(runtime, arg);
        self.methods.delete(name);
      }
      return self;
    },
    instance_method: (ctx, self, args) => {
      const name = methodNameArg(runtime, args[0]);
      const found = runtime.ancestorsOf(self)
        .map((owner) => ({ owner, entry: owner.methods.get(name) }))
        .find((item) => item.entry);
      if (!found) {
        runtime.raise("NameError", `undefined method '${name}' for ${runtime.inspect(self)}`);
      }
      const object = new PawObject(h.cls("UnboundMethod"));
      object.data = { ownerClass: self, name, entry: found.entry, owner: found.owner };
      return object;
    },
    public_instance_method: (ctx, self, args) => ctx.call(self, "instance_method", args),
    instance_methods: (ctx, self, args) => moduleMethodNames(runtime, self, ["public", "protected"], args[0] !== false),
    public_instance_methods: (ctx, self, args) => moduleMethodNames(runtime, self, ["public"], args[0] !== false),
    private_instance_methods: (ctx, self, args) => moduleMethodNames(runtime, self, ["private"], args[0] !== false),
    protected_instance_methods: (ctx, self, args) => moduleMethodNames(runtime, self, ["protected"], args[0] !== false),
    "method_defined?": (ctx, self, args) => {
      const name = methodNameArg(runtime, args[0]);
      return runtime.ancestorsOf(self).some((owner) => {
        const entry = owner.methods.get(name);
        return entry && entry.visibility !== "private";
      });
    },
    "public_method_defined?": (ctx, self, args) => {
      const name = methodNameArg(runtime, args[0]);
      return runtime.ancestorsOf(self).some((owner) => {
        const entry = owner.methods.get(name);
        return entry && entry.visibility === "public";
      });
    },
    "private_method_defined?": (ctx, self, args) => {
      const name = methodNameArg(runtime, args[0]);
      return runtime.ancestorsOf(self).some((owner) => {
        const entry = owner.methods.get(name);
        return entry && entry.visibility === "private";
      });
    },
    "protected_method_defined?": (ctx, self, args) => {
      const name = methodNameArg(runtime, args[0]);
      return runtime.ancestorsOf(self).some((owner) => {
        const entry = owner.methods.get(name);
        return entry && entry.visibility === "protected";
      });
    },
    constants: (ctx, self, args) => {
      const names = new Set();
      const chain = args[0] === false ? [self] : runtime.ancestorsOf(self);
      for (const owner of chain) {
        for (const name of owner.constants.keys()) names.add(name);
      }
      if (self === h.cls("Object")) {
        for (const name of runtime.classes.keys()) {
          if (!name.includes("::")) names.add(name);
        }
      }
      return runtime.makeArray(Array.from(names).sort().map((name) => runtime.symbol(name)));
    },
    const_get: (ctx, self, args) => {
      const name = methodNameArg(runtime, args[0]);
      const inherit = args.length > 1 ? isTruthy(args[1]) : true;
      if (name.includes("::")) {
        let current = self;
        for (const part of name.split("::").filter(Boolean)) {
          const found = runtime.constantInClass(current, part, inherit);
          if (!found.found) runtime.raise("NameError", `uninitialized constant ${part}`);
          current = found.value;
        }
        return current;
      }
      const found = runtime.constantInClass(self, name, inherit);
      if (found.found) return found.value;
      if (self === runtime.topLevel) {
        const top = runtime.constantLookup(name, [self], null);
        if (top.found) return top.value;
      }
      const missing = runtime.lookupMethod(self, "const_missing");
      if (missing && !(missing.owner && missing.owner.name === "Module" && missing.entry.kind === "builtin")) {
        return ctx.call(self, "const_missing", [runtime.symbol(name)]);
      }
      runtime.raise("NameError", `uninitialized constant ${self.name ? `${self.name}::` : ""}${name}`);
      return null;
    },
    const_set: (ctx, self, args) => {
      const name = methodNameArg(runtime, args[0]);
      if (!/^[A-Z]\w*$/.test(name)) {
        runtime.raise("NameError", `wrong constant name ${name}`);
      }
      return runtime.setConstant(self, name, args[1]);
    },
    "const_defined?": (ctx, self, args) => {
      const name = methodNameArg(runtime, args[0]);
      const inherit = args.length > 1 ? isTruthy(args[1]) : true;
      if (runtime.constantInClass(self, name, inherit).found) return true;
      if (self === runtime.topLevel) {
        return runtime.constantLookup(name, [self], null).found;
      }
      return false;
    },
    remove_const: (ctx, self, args) => {
      const name = methodNameArg(runtime, args[0]);
      if (!self.constants.has(name)) {
        runtime.raise("NameError", `constant ${name} not defined`);
      }
      const value = self.constants.get(name);
      self.constants.delete(name);
      return value;
    },
    const_missing: (ctx, self, args) => {
      const name = methodNameArg(runtime, args[0]);
      runtime.raise("NameError", `uninitialized constant ${self.name ? `${self.name}::` : ""}${name}`);
      return null;
    },
    class_variables: (ctx, self) => {
      const names = new Set();
      let current = self;
      while (current) {
        for (const name of current.classVars.keys()) names.add(name);
        current = current.superclass;
      }
      return runtime.makeArray(Array.from(names).map((name) => runtime.symbol(name)));
    },
    class_variable_get: (ctx, self, args) => {
      const name = methodNameArg(runtime, args[0]);
      return runtime.getClassVariable(self, name);
    },
    class_variable_set: (ctx, self, args) => {
      const name = methodNameArg(runtime, args[0]);
      return runtime.setClassVariable(self, name, args[1]);
    },
    "class_variable_defined?": (ctx, self, args) => {
      const name = methodNameArg(runtime, args[0]);
      return runtime.classVariableOwner(self, name) !== null;
    },
    remove_class_variable: (ctx, self, args) => {
      const name = methodNameArg(runtime, args[0]);
      const owner = runtime.classVariableOwner(self, name);
      if (!owner) runtime.raise("NameError", `class variable ${name} not defined`);
      const value = owner.classVars.get(name);
      owner.classVars.delete(name);
      return value;
    },
    class_eval: (ctx, self, args, kwargs, block) => instanceEvalImpl(runtime, ctx, self, args, block, true),
    module_eval: (ctx, self, args, kwargs, block) => instanceEvalImpl(runtime, ctx, self, args, block, true),
    class_exec: (ctx, self, args, kwargs, block) => {
      if (!block) runtime.raise("LocalJumpError", "no block given");
      const proc = cloneProcWithSelf(runtime, block, self, self);
      return runtime.callProc(proc, args, kwargs, null, ctx.frame);
    },
    module_exec: (ctx, self, args, kwargs, block) => ctx.call(self, "class_exec", args, kwargs, block),
    private: (ctx, self, args) => setVisibility(runtime, ctx, self, args, "private"),
    protected: (ctx, self, args) => setVisibility(runtime, ctx, self, args, "protected"),
    public: (ctx, self, args) => setVisibility(runtime, ctx, self, args, "public"),
    module_function: (ctx, self, args) => {
      if (args.length === 0) {
        self.defaultVisibility = "private";
        return null;
      }
      for (const arg of args) {
        const name = methodNameArg(runtime, arg);
        const entry = self.methods.get(name);
        if (entry) {
          entry.visibility = "private";
          const singleton = runtime.singletonClassOf(self);
          singleton.methods.set(name, entry.cloneWith(name, "public"));
        }
      }
      return args.length === 1 ? args[0] : runtime.makeArray(args);
    },
    private_class_method: (ctx, self, args) => setSingletonVisibility(runtime, self, args, "private"),
    public_class_method: (ctx, self, args) => setSingletonVisibility(runtime, self, args, "public"),
    method_added: () => null,
    method_removed: () => null,
    method_undefined: () => null,
    included: () => null,
    extended: () => null,
    prepended: () => null,
    "<": (ctx, self, args) => {
      if (!(args[0] instanceof PawClass)) return null;
      if (self === args[0]) return false;
      return runtime.ancestorsOf(self).includes(args[0]) ? true : null;
    },
    "<=": (ctx, self, args) => {
      if (!(args[0] instanceof PawClass)) return null;
      return runtime.ancestorsOf(self).includes(args[0]);
    },
    ">": (ctx, self, args) => {
      if (!(args[0] instanceof PawClass)) return null;
      if (self === args[0]) return false;
      return runtime.ancestorsOf(args[0]).includes(self) ? true : null;
    },
    ">=": (ctx, self, args) => {
      if (!(args[0] instanceof PawClass)) return null;
      return runtime.ancestorsOf(args[0]).includes(self);
    },
    "<=>": (ctx, self, args) => {
      if (!(args[0] instanceof PawClass)) return null;
      if (self === args[0]) return 0;
      if (runtime.ancestorsOf(self).includes(args[0])) return -1;
      if (runtime.ancestorsOf(args[0]).includes(self)) return 1;
      return null;
    },
    "===": (ctx, self, args) => runtime.isKindOf(args[0], self),
    "~": (ctx, self) => runtime.makeArray(runtime.ancestorsOf(self)),
  });
  h.def(classClass, "inherited", () => null);
  h.defClass(moduleClass, "nesting", (ctx) => {
    const stack = ctx.frame ? ctx.frame.crefStack : [runtime.topLevel];
    return runtime.makeArray(stack.filter((item) => item && item !== runtime.topLevel));
  });
  h.def(moduleClass, "constants", (ctx, self, args) => {
    if (self === moduleClass && args.length === 0) {
      return ctx.call(runtime.topLevel, "constants", []);
    }
    const names = new Set();
    for (const owner of runtime.ancestorsOf(self)) {
      for (const name of owner.constants.keys()) names.add(name);
    }
    return runtime.makeArray(Array.from(names).sort().map((name) => runtime.symbol(name)));
  });
  void interpreter;
}
export function instantiate(runtime, ctx, klass, args, kwargs, block) {
  if (klass.isModule) {
    runtime.raise("NoMethodError", `undefined method 'new' for ${runtime.inspect(klass)}`);
  }
  const object = allocateInstance(runtime, klass);
  const initialize = runtime.lookupMethod(object, "initialize");
  if (initialize) {
    runtime.callMethod(object, "initialize", args, kwargs, block, {
      frame: ctx.frame,
      node: ctx.node,
      bypassVisibility: true,
    });
  } else if (args.length > 0) {
    runtime.raise("ArgumentError", `wrong number of arguments (given ${args.length}, expected 0)`);
  }
  return object;
}
export function allocateInstance(runtime, klass) {
  const name = klass.name;
  if (name === "String") {
    const value = runtime.makeString("");
    value.klass = klass;
    return value;
  }
  if (name === "Array") {
    const value = runtime.makeArray([]);
    value.klass = klass;
    return value;
  }
  if (name === "Hash") {
    const value = runtime.makeHash();
    value.klass = klass;
    return value;
  }
  if (name === "Symbol" || name === "Integer" || name === "Float" || name === "NilClass") {
    runtime.raise("TypeError", `allocator undefined for ${name}`);
  }
  const object = new PawObject(klass);
  return object;
}
export function defineAttr(runtime, owner, args, reader, writer) {
  const names = [];
  for (const arg of args) {
    const name = methodNameArg(runtime, arg);
    if (!/^[A-Za-z_]\w*$/.test(name)) {
      runtime.raise("NameError", `invalid attribute name '${name}'`);
    }
    const ivar = `@${name}`;
    if (reader) {
      runtime.defineBuiltin(owner, name, (ctx, self) => {
        if (self && self.ivars && self.ivars.has(ivar)) return self.ivars.get(ivar);
        return null;
      }, owner.defaultVisibility || "public");
      names.push(runtime.symbol(name));
    }
    if (writer) {
      runtime.defineBuiltin(owner, `${name}=`, (ctx, self, callArgs) => {
        runtime.checkFrozen(self);
        self.ivars.set(ivar, callArgs[0]);
        return callArgs[0];
      }, owner.defaultVisibility || "public");
      names.push(runtime.symbol(`${name}=`));
    }
  }
  return runtime.makeArray(names);
}
export function moduleMethodNames(runtime, self, visibilities, includeAncestors) {
  const names = new Set();
  const chain = includeAncestors ? runtime.ancestorsOf(self) : [self];
  for (const owner of chain) {
    for (const [name, entry] of owner.methods.entries()) {
      if (visibilities.includes(entry.visibility)) names.add(name);
    }
  }
  return runtime.makeArray(Array.from(names).sort().map((name) => runtime.symbol(name)));
}
export function setVisibility(runtime, ctx, self, args, visibility) {
  if (args.length === 0) {
    self.defaultVisibility = visibility;
    if (ctx.frame) ctx.frame.defaultVisibility = visibility;
    return null;
  }
  const changed = [];
  const flatArgs = [];
  for (const arg of args) {
    if (arg instanceof PawArray) flatArgs.push(...arg.items);
    else flatArgs.push(arg);
  }
  for (const arg of flatArgs) {
    const name = methodNameArg(runtime, arg);
    let entry = self.methods.get(name);
    if (!entry) {
      const found = runtime.ancestorsOf(self)
        .map((owner) => owner.methods.get(name))
        .find((item) => item);
      if (!found) {
        runtime.raise("NameError", `undefined method '${name}' for ${runtime.inspect(self)}`);
      }
      entry = found.cloneWith(name, visibility);
      self.methods.set(name, entry);
    } else {
      entry.visibility = visibility;
    }
    changed.push(runtime.symbol(name));
  }
  return changed.length === 1 ? changed[0] : runtime.makeArray(changed);
}
export function setSingletonVisibility(runtime, self, args, visibility) {
  const singleton = runtime.singletonClassOf(self);
  const changed = [];
  for (const arg of args) {
    const name = methodNameArg(runtime, arg);
    const entry = singleton.methods.get(name);
    if (!entry) {
      runtime.raise("NameError", `undefined method '${name}' for ${runtime.inspect(self)}`);
    }
    entry.visibility = visibility;
    changed.push(runtime.symbol(name));
  }
  return changed.length === 1 ? changed[0] : runtime.makeArray(changed);
}
function installExceptionMethods(runtime, h) {
  const exception = h.cls("Exception");
  h.defAll(exception, {
    initialize: (ctx, self, args) => {
      const message = args.length > 0 && args[0] !== null ? runtime.toString(args[0]) : runtime.typeName(self);
      self.ivars.set("@message", runtime.makeString(message));
      if (!self.data) self.data = {};
      self.data.exceptionMessage = message;
      return self;
    },
    message: (ctx, self) => runtime.makeString(runtime.exceptionMessage(self)),
    to_s: (ctx, self) => runtime.makeString(runtime.exceptionMessage(self)),
    inspect: (ctx, self) => {
      const message = runtime.exceptionMessage(self);
      const className = runtime.exceptionClassName(self);
      if (message === className) return runtime.makeString(className);
      return runtime.makeString(`#<${className}: ${message}>`);
    },
    full_message: (ctx, self) => {
      const className = runtime.exceptionClassName(self);
      const message = runtime.exceptionMessage(self);
      const backtrace = self.data && self.data.backtrace ? self.data.backtrace : [];
      const head = backtrace.length > 0 ? `${backtrace[0]}: ${message} (${className})` : `${message} (${className})`;
      const rest = backtrace.slice(1).map((line) => `\tfrom ${line}`).join("\n");
      return runtime.makeString(rest ? `${head}\n${rest}\n` : `${head}\n`);
    },
    detailed_message: (ctx, self) => ctx.call(self, "full_message", []),
    backtrace: (ctx, self) => {
      if (!self.data || !self.data.backtrace) return null;
      return runtime.makeArray(self.data.backtrace.map((line) => runtime.makeString(line)));
    },
    set_backtrace: (ctx, self, args) => {
      if (!self.data) self.data = {};
      if (args[0] instanceof PawArray) {
        self.data.backtrace = args[0].items.map((item) => runtime.toString(item));
      } else if (args[0] instanceof PawString) {
        self.data.backtrace = [args[0].value];
      }
      return args[0];
    },
    cause: (ctx, self) => (self.ivars.has("@cause") ? self.ivars.get("@cause") : null),
    exception: (ctx, self, args) => {
      if (args.length === 0) return self;
      const copy = new PawObject(runtime.classOf(self));
      const message = runtime.toString(args[0]);
      copy.ivars.set("@message", runtime.makeString(message));
      copy.data = { exceptionMessage: message };
      return copy;
    },
    "==": (ctx, self, args) => {
      if (!(args[0] instanceof PawObject)) return false;
      return runtime.classOf(self) === runtime.classOf(args[0])
        && runtime.exceptionMessage(self) === runtime.exceptionMessage(args[0]);
    },
  });
  h.defClass(exception, "exception", (ctx, self, args) => {
    const object = new PawObject(self);
    const message = args.length > 0 ? runtime.toString(args[0]) : self.name;
    object.ivars.set("@message", runtime.makeString(message));
    object.data = { exceptionMessage: message };
    return object;
  });
  const systemExit = h.cls("SystemExit");
  h.defAll(systemExit, {
    initialize: (ctx, self, args) => {
      let status = 0;
      let message = "exit";
      if (args.length === 1 && typeof args[0] === "number") status = args[0];
      if (args.length === 1 && args[0] instanceof PawString) message = args[0].value;
      if (args.length >= 2) {
        status = runtime.expectInteger(args[0]);
        message = runtime.toString(args[1]);
      }
      self.ivars.set("@message", runtime.makeString(message));
      self.ivars.set("@status", status);
      self.data = { exceptionMessage: message, status };
      return self;
    },
    status: (ctx, self) => (self.data && self.data.status !== undefined ? self.data.status : 0),
    "success?": (ctx, self) => (self.data && self.data.status === 0),
  });
  const nameError = h.cls("NameError");
  h.def(nameError, "name", (ctx, self) => {
    if (self.ivars.has("@name")) return self.ivars.get("@name");
    return null;
  });
  const keyError = h.cls("KeyError");
  h.defAll(keyError, {
    key: (ctx, self) => (self.ivars.has("@key") ? self.ivars.get("@key") : null),
    receiver: (ctx, self) => (self.ivars.has("@receiver") ? self.ivars.get("@receiver") : null),
  });
  const stopIteration = h.cls("StopIteration");
  h.def(stopIteration, "result", (ctx, self) => (self.ivars.has("@result") ? self.ivars.get("@result") : null));
}
function installComparable(runtime, h) {
  const comparable = h.cls("Comparable");
  const compareOrRaise = (ctx, self, other) => {
    const result = ctx.call(self, "<=>", [other]);
    if (typeof result !== "number") {
      runtime.raise("ArgumentError", `comparison of ${runtime.typeName(self)} with ${runtime.typeName(other)} failed`);
    }
    return result;
  };
  h.defAll(comparable, {
    "<": (ctx, self, args) => compareOrRaise(ctx, self, args[0]) < 0,
    "<=": (ctx, self, args) => compareOrRaise(ctx, self, args[0]) <= 0,
    "==": (ctx, self, args) => {
      const result = ctx.call(self, "<=>", [args[0]]);
      return typeof result === "number" && result === 0;
    },
    ">": (ctx, self, args) => compareOrRaise(ctx, self, args[0]) > 0,
    ">=": (ctx, self, args) => compareOrRaise(ctx, self, args[0]) >= 0,
    "between?": (ctx, self, args) => {
      const low = compareOrRaise(ctx, self, args[0]);
      const high = compareOrRaise(ctx, self, args[1]);
      if (isTruthy(args[2])) return low >= 0 && high < 0;
      return low >= 0 && high <= 0;
    },
    clamp: (ctx, self, args) => {
      let min;
      let max;
      if (args.length === 1 && args[0] instanceof PawRange) {
        min = args[0].begin;
        max = args[0].end;
      } else {
        min = args[0];
        max = args[1];
      }
      if (min !== null && min !== undefined && compareOrRaise(ctx, self, min) < 0) return min;
      if (max !== null && max !== undefined && compareOrRaise(ctx, self, max) > 0) return max;
      return self;
    },
  });
}
function installGlobals(runtime, h) {
  const stdout = makeIOObject(runtime, "stdout");
  const stderr = makeIOObject(runtime, "stderr");
  const stdin = makeIOObject(runtime, "stdin");
  runtime.topLevel.constants.set("STDOUT", stdout);
  runtime.topLevel.constants.set("STDERR", stderr);
  runtime.topLevel.constants.set("STDIN", stdin);
  runtime.globals.set("$stdout", stdout);
  runtime.globals.set("$stderr", stderr);
  runtime.globals.set("$stdin", stdin);
  runtime.globals.set("$LOAD_PATH", runtime.makeArray([runtime.makeString(".")]));
  runtime.globals.set("$-I", runtime.globals.get("$LOAD_PATH"));
  runtime.globals.set("$DEBUG", false);
  runtime.globals.set("$VERBOSE", null);
  runtime.globals.set("$/", runtime.makeString("\n"));
  runtime.globals.set("$\\", null);
  runtime.globals.set("$,", null);
  runtime.globals.set("$;", null);
  runtime.globals.set("$0", runtime.makeString(runtime.host.programName || "pawruby"));
  runtime.globals.set("$PROGRAM_NAME", runtime.globals.get("$0"));
  runtime.globals.set("$$", 1);
  runtime.globals.set("$?", null);
  runtime.globals.set("$!", null);
  runtime.globals.set("$@", null);
  runtime.globals.set("$_", null);
  const argv = Array.isArray(runtime.host.argv) ? runtime.host.argv : [];
  runtime.topLevel.constants.set("ARGV", runtime.makeArray(argv.map((item) => runtime.makeString(String(item)))));
  const envObject = new PawObject(h.cls("Object"));
  const envData = runtime.host.env || {};
  envObject.data = { env: { ...envData }, inspectText: null };
  const singleton = runtime.singletonClassOf(envObject);
  const envTable = {
    "[]": (ctx, self, args) => {
      const key = runtime.expectString(args[0]);
      return key in self.data.env ? runtime.makeString(String(self.data.env[key])) : null;
    },
    "[]=": (ctx, self, args) => {
      const key = runtime.expectString(args[0]);
      if (args[1] === null) delete self.data.env[key];
      else self.data.env[key] = runtime.expectString(args[1]);
      return args[1];
    },
    fetch: (ctx, self, args, kwargs, block) => {
      const key = runtime.expectString(args[0]);
      if (key in self.data.env) return runtime.makeString(String(self.data.env[key]));
      if (block) return ctx.callProc(block, [runtime.makeString(key)]);
      if (args.length > 1) return args[1];
      runtime.raise("KeyError", `key not found: "${key}"`);
      return null;
    },
    "key?": (ctx, self, args) => runtime.expectString(args[0]) in self.data.env,
    "has_key?": (ctx, self, args) => ctx.call(self, "key?", args),
    "include?": (ctx, self, args) => ctx.call(self, "key?", args),
    keys: (ctx, self) => runtime.makeArray(Object.keys(self.data.env).map((key) => runtime.makeString(key))),
    values: (ctx, self) => runtime.makeArray(Object.values(self.data.env).map((value) => runtime.makeString(String(value)))),
    to_h: (ctx, self) => {
      const hash = runtime.makeHash();
      for (const [key, value] of Object.entries(self.data.env)) {
        hash.set(runtime.makeString(key), runtime.makeString(String(value)));
      }
      return hash;
    },
    each: (ctx, self, args, kwargs, block) => {
      if (!block) return makeEnumerator(runtime, () => Object.entries(self.data.env).map(([k, v]) => [runtime.makeArray([runtime.makeString(k), runtime.makeString(String(v))])]), self);
      for (const [key, value] of Object.entries(self.data.env)) {
        ctx.callProc(block, [runtime.makeString(key), runtime.makeString(String(value))]);
      }
      return self;
    },
    inspect: (ctx, self) => runtime.makeString(runtime.inspect(ctx.call(self, "to_h", []))),
    length: (ctx, self) => Object.keys(self.data.env).length,
    size: (ctx, self) => Object.keys(self.data.env).length,
    "empty?": (ctx, self) => Object.keys(self.data.env).length === 0,
    delete: (ctx, self, args) => {
      const key = runtime.expectString(args[0]);
      if (!(key in self.data.env)) return null;
      const value = self.data.env[key];
      delete self.data.env[key];
      return runtime.makeString(String(value));
    },
  };
  for (const [name, fn] of Object.entries(envTable)) {
    runtime.defineBuiltin(singleton, name, fn);
  }
  runtime.topLevel.constants.set("ENV", envObject);
  const rubyVersion = runtime.makeString("3.3.0-pawruby");
  rubyVersion.frozen = true;
  runtime.topLevel.constants.set("RUBY_VERSION", rubyVersion);
  runtime.topLevel.constants.set("RUBY_ENGINE", runtime.makeString("pawruby"));
  runtime.topLevel.constants.set("RUBY_PLATFORM", runtime.makeString("paw"));
  runtime.topLevel.constants.set("RUBY_DESCRIPTION", runtime.makeString("pawruby 3.3.0 (TempleOS-paw compiler10)"));
  void h;
}
export function makeIOObject(runtime, kind) {
  const object = new PawObject(runtime.classes.get("IO"));
  object.data = { ioKind: kind, closed: false };
  const singleton = runtime.singletonClassOf(object);
  const table = {
    write: (ctx, self, args) => {
      let total = 0;
      for (const arg of args) {
        const text = runtime.toString(arg);
        runtime.writeOutput(text);
        total += text.length;
      }
      return total;
    },
    puts: (ctx, self, args) => {
      if (args.length === 0) runtime.writeOutput("\n");
      for (const arg of args) writePutsValue(runtime, arg, new Set());
      return null;
    },
    print: (ctx, self, args) => {
      for (const arg of args) runtime.writeOutput(runtime.toString(arg));
      return null;
    },
    p: (ctx, self, args) => {
      for (const arg of args) runtime.writeOutput(`${runtime.inspect(arg)}\n`);
      return args.length === 1 ? args[0] : runtime.makeArray(args);
    },
    printf: (ctx, self, args) => {
      runtime.writeOutput(formatString(runtime, ctx, args));
      return null;
    },
    flush: (ctx, self) => self,
    "tty?": () => false,
    "isatty": () => false,
    "closed?": (ctx, self) => Boolean(self.data.closed),
    close: (ctx, self) => {
      self.data.closed = true;
      return null;
    },
    gets: () => {
      const line = runtime.readLine();
      if (line === null) return null;
      return runtime.makeString(line.endsWith("\n") ? line : `${line}\n`);
    },
    read: () => {
      const lines = [];
      while (true) {
        const line = runtime.readLine();
        if (line === null) break;
        lines.push(line);
      }
      return runtime.makeString(lines.join("\n"));
    },
    readlines: () => {
      const lines = [];
      while (true) {
        const line = runtime.readLine();
        if (line === null) break;
        lines.push(runtime.makeString(line.endsWith("\n") ? line : `${line}\n`));
      }
      return runtime.makeArray(lines);
    },
    inspect: (ctx, self) => runtime.makeString(`#<IO:${self.data.ioKind}>`),
    to_s: (ctx, self) => runtime.makeString(self.data.ioKind),
    fileno: (ctx, self) => (self.data.ioKind === "stdin" ? 0 : self.data.ioKind === "stderr" ? 2 : 1),
    sync: () => true,
    "sync=": (ctx, self, args) => args[0],
  };
  for (const [name, fn] of Object.entries(table)) {
    runtime.defineBuiltin(singleton, name, fn);
  }
  return object;
}
