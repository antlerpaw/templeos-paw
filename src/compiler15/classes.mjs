import {
  ArgumentError, HandlerReturnSignal, PassSignal, ResumeSignal, RetrySignal,
  STSignal, UndefinedVariableError,
} from './errors.mjs';
import {
  STBlock, STCharacter, STClass, STFraction, STObject, STSymbol,
  describeValue, hashKeyOf, internSymbol, isValidIdentifier, selectorArity,
} from './values.mjs';
export class PawSystem {
  constructor(options = {}) {
    this.classes = new Map();
    this.globals = new Map();
    this.transcript = [];
    this.iterationLimit = options.iterationLimit ?? 1000000;
    this.randomState = options.seed ?? 987654321;
    this.methodSources = [];
    this.primitiveRegistry = new Map();
    this.sendCount = 0;
    this.handlerStack = [];
    this.blockValueCount = 0;
    this.version = 'PawSmalltalk 1.0 (compiler15)';
  }
  classNamed(name) {
    return this.classes.get(name) ?? null;
  }
  requireClass(name) {
    const klass = this.classNamed(name);
    if (!klass) {
      throw new ArgumentError(`Unknown class: ${name}`);
    }
    return klass;
  }
  globalNamed(name) {
    if (this.globals.has(name)) return this.globals.get(name);
    if (this.classes.has(name)) return this.classes.get(name);
    return undefined;
  }
  setGlobal(name, value) {
    this.globals.set(name, value);
    return value;
  }
  classNames() {
    return [...this.classes.keys()].sort();
  }
  nextRandom() {
    this.randomState = (this.randomState * 1103515245 + 12345) & 0x7fffffff;
    return this.randomState / 0x80000000;
  }
  writeTranscript(text) {
    this.transcript.push(String(text));
    return this;
  }
  transcriptContents() {
    return this.transcript.join('');
  }
  clearTranscript() {
    this.transcript = [];
    return this;
  }
  stats() {
    let methodCount = 0;
    let classMethodCount = 0;
    for (const klass of this.classes.values()) {
      methodCount += klass.methodDict.size;
      if (klass.metaclass) classMethodCount += klass.metaclass.methodDict.size;
    }
    return {
      classes: this.classes.size,
      methods: methodCount,
      classMethods: classMethodCount,
      totalMethods: methodCount + classMethodCount,
      globals: this.globals.size,
      sends: this.sendCount,
      blockValues: this.blockValueCount,
    };
  }
}
export function splitNames(text) {
  if (Array.isArray(text)) return [...text];
  return String(text ?? '').split(/\s+/).filter(Boolean);
}
export function defineClass(system, name, superclassName, instVars = [], classVars = [], category = 'PawSmalltalk') {
  if (!isValidIdentifier(name)) {
    throw new ArgumentError(`Invalid class name: ${name}`);
  }
  let klass = system.classes.get(name);
  const superclass = superclassName ? system.requireClass(superclassName) : null;
  if (!klass) {
    klass = new STClass(name);
    klass.metaclass = new STClass(`${name} class`);
    klass.metaclass.isMetaclass = true;
    klass.metaclass.instanceClass = klass;
    system.classes.set(name, klass);
  }
  if (klass.superclass && klass.superclass !== superclass) {
    klass.superclass.subclasses.delete(klass);
  }
  klass.superclass = superclass;
  klass.instVarNames = splitNames(instVars);
  klass.classVarNames = splitNames(classVars);
  klass.category = category;
  for (const classVar of klass.classVarNames) {
    if (!klass.classVars.has(classVar)) {
      klass.classVars.set(classVar, null);
    }
  }
  if (superclass) {
    superclass.subclasses.add(klass);
    klass.metaclass.superclass = superclass.metaclass;
  }
  system.globals.set(name, klass);
  return klass;
}
export function fixMetaclassHierarchy(system) {
  const objectClass = system.classNamed('Object');
  const classClass = system.classNamed('Class');
  const metaclassClass = system.classNamed('Metaclass');
  if (objectClass && classClass && objectClass.metaclass) {
    objectClass.metaclass.superclass = classClass;
  }
  if (metaclassClass && classClass) {
    metaclassClass.superclass = classClass;
  }
  for (const klass of system.classes.values()) {
    if (klass !== objectClass && klass.superclass && klass.metaclass) {
      klass.metaclass.superclass = klass.superclass.metaclass;
    }
  }
}
export function classOf(system, value) {
  if (value === null || value === undefined) return system.classNamed('UndefinedObject');
  if (value === true) return system.classNamed('True');
  if (value === false) return system.classNamed('False');
  if (typeof value === 'number') {
    return system.classNamed(Number.isInteger(value) ? 'Integer' : 'Float');
  }
  if (typeof value === 'string') return system.classNamed('String');
  if (Array.isArray(value)) return system.classNamed('Array');
  if (value instanceof STSymbol) return system.classNamed('Symbol');
  if (value instanceof STCharacter) return system.classNamed('Character');
  if (value instanceof STFraction) return system.classNamed('Fraction');
  if (value instanceof STBlock) return system.classNamed('BlockClosure');
  if (value instanceof STClass) {
    if (value.isMetaclass) return system.classNamed('Metaclass');
    return value.metaclass;
  }
  if (value instanceof STObject) return value.klass;
  return system.classNamed('Object');
}
export function isKindOf(system, value, classNameOrClass) {
  const target = typeof classNameOrClass === 'string'
    ? system.classNamed(classNameOrClass)
    : classNameOrClass;
  if (!target) return false;
  const klass = classOf(system, value);
  if (!klass) return false;
  if (value instanceof STClass && !value.isMetaclass) {
    if (target === system.classNamed('Class')) return true;
    if (target === system.classNamed('Behavior')) return true;
    if (target === system.classNamed('Object')) return true;
    return value === target || value.inheritsFrom(target);
  }
  return klass === target || klass.inheritsFrom(target);
}
export function isMemberOf(system, value, classNameOrClass) {
  const target = typeof classNameOrClass === 'string'
    ? system.classNamed(classNameOrClass)
    : classNameOrClass;
  return classOf(system, value) === target;
}
export function lookupMethod(system, receiver, selector, startClass = null) {
  let current = startClass ?? classOf(system, receiver);
  while (current) {
    const method = current.methodDict.get(selector);
    if (method) {
      return { method, definingClass: current };
    }
    current = current.superclass;
  }
  return null;
}
export function canUnderstand(system, receiver, selector) {
  return lookupMethod(system, receiver, selector) !== null;
}
export function installPrimitive(system, className, selector, fn, classSide = false) {
  const klass = system.requireClass(className);
  const target = classSide ? klass.metaclass : klass;
  const method = {
    selector,
    kind: 'primitive',
    fn,
    params: Array.from({ length: selectorArity(selector) }, (_, index) => `arg${index + 1}`),
    temps: [],
    body: null,
    source: null,
    definingClass: target,
    bytecode: null,
    category: 'primitive',
  };
  target.methodDict.set(selector, method);
  return method;
}
export function installMethod(system, className, methodAst, classSide = false, category = 'as yet unclassified') {
  const klass = system.requireClass(className);
  const target = classSide ? klass.metaclass : klass;
  const method = {
    selector: methodAst.selector,
    kind: 'method',
    fn: null,
    params: [...methodAst.params],
    temps: [...methodAst.temps],
    body: methodAst.body,
    pragmas: methodAst.pragmas ?? [],
    source: methodAst.source,
    definingClass: target,
    bytecode: null,
    category,
  };
  target.methodDict.set(methodAst.selector, method);
  system.methodSources.push({
    className,
    classSide,
    selector: methodAst.selector,
    source: methodAst.source,
    category,
  });
  return method;
}
export function removeMethod(system, className, selector, classSide = false) {
  const klass = system.requireClass(className);
  const target = classSide ? klass.metaclass : klass;
  return target.methodDict.delete(selector);
}
export function newInstance(system, classNameOrClass, native = null) {
  const klass = typeof classNameOrClass === 'string'
    ? system.requireClass(classNameOrClass)
    : classNameOrClass;
  const instance = new STObject(klass, native);
  for (const name of klass.allInstVarNames()) {
    instance.slots.set(name, null);
  }
  return instance;
}
export function defaultNativeFor(system, klass) {
  const name = klass.name;
  const chain = [klass, ...klass.allSuperclasses()].map((entry) => entry.name);
  if (chain.includes('OrderedCollection') && name !== 'SortedCollection') return { items: [] };
  if (name === 'SortedCollection') return { items: [], sortBlock: null };
  if (name === 'Set' || name === 'Bag') return { map: new Map() };
  if (name === 'Dictionary') return { map: new Map() };
  if (name === 'Interval') return { start: 1, stop: 0, step: 1 };
  if (name === 'ByteArray') return { bytes: [] };
  if (name === 'ReadStream') return { collection: [], index: 0 };
  if (name === 'WriteStream') return { items: [] };
  if (name === 'Random') return { state: 123456789 };
  if (name === 'Date' || name === 'Time' || name === 'Duration') return 0;
  if (name === 'Stack' || name === 'Queue' || name === 'LinkedList') return { items: [] };
  if (name === 'Matrix') return { rows: [] };
  if (name === 'Regex') return { source: '', flags: '' };
  if (chain.includes('Exception')) return { messageText: null, tag: null };
  return null;
}
export function basicNew(system, classNameOrClass) {
  const klass = typeof classNameOrClass === 'string'
    ? system.requireClass(classNameOrClass)
    : classNameOrClass;
  return newInstance(system, klass, defaultNativeFor(system, klass));
}
export function createEnvironment(parent, selfValue, definingClass, home) {
  return {
    vars: new Map(),
    parent: parent ?? null,
    selfValue,
    definingClass: definingClass ?? null,
    home: home ?? null,
  };
}
export function envDefine(env, name, value) {
  env.vars.set(name, value);
  return value;
}
export function envLookupLocal(env, name) {
  let current = env;
  while (current) {
    if (current.vars.has(name)) {
      return { found: true, value: current.vars.get(name), env: current };
    }
    current = current.parent;
  }
  return { found: false, value: null, env: null };
}
export function selfOfEnv(env) {
  let current = env;
  while (current) {
    if (current.selfValue !== undefined) {
      return current.selfValue;
    }
    current = current.parent;
  }
  return null;
}
export function definingClassOfEnv(env) {
  let current = env;
  while (current) {
    if (current.definingClass) {
      return current.definingClass;
    }
    current = current.parent;
  }
  return null;
}
export function homeOfEnv(env) {
  let current = env;
  while (current) {
    if (current.home) {
      return current.home;
    }
    current = current.parent;
  }
  return null;
}
export function resolveVariable(system, env, name, position = null) {
  const local = envLookupLocal(env, name);
  if (local.found) {
    return local.value;
  }
  const selfValue = selfOfEnv(env);
  if (selfValue instanceof STObject && selfValue.klass) {
    if (selfValue.klass.allInstVarNames().includes(name)) {
      return selfValue.slot(name);
    }
  }
  const defining = definingClassOfEnv(env);
  const classForVars = defining && defining.isMetaclass ? defining.instanceClass : defining;
  if (classForVars) {
    let current = classForVars;
    while (current) {
      if (current.classVars.has(name)) {
        return current.classVars.get(name);
      }
      current = current.superclass;
    }
  }
  if (selfValue instanceof STClass && !selfValue.isMetaclass) {
    let current = selfValue;
    while (current) {
      if (current.classVars.has(name)) {
        return current.classVars.get(name);
      }
      current = current.superclass;
    }
  }
  const global = system.globalNamed(name);
  if (global !== undefined) {
    return global;
  }
  throw new UndefinedVariableError(name, position);
}
export function assignVariable(system, env, name, value, position = null) {
  const local = envLookupLocal(env, name);
  if (local.found) {
    local.env.vars.set(name, value);
    return value;
  }
  const selfValue = selfOfEnv(env);
  if (selfValue instanceof STObject && selfValue.klass) {
    if (selfValue.klass.allInstVarNames().includes(name)) {
      selfValue.setSlot(name, value);
      return value;
    }
  }
  const defining = definingClassOfEnv(env);
  const classForVars = defining && defining.isMetaclass ? defining.instanceClass : defining;
  if (classForVars) {
    let current = classForVars;
    while (current) {
      if (current.classVars.has(name)) {
        current.classVars.set(name, value);
        return value;
      }
      current = current.superclass;
    }
  }
  if (/^[A-Z]/.test(name)) {
    system.setGlobal(name, value);
    return value;
  }
  throw new UndefinedVariableError(name, position);
}
export function makeException(system, className, message) {
  const klass = system.classNamed(className) ?? system.classNamed('Error');
  const exception = basicNew(system, klass);
  if (exception.native && typeof exception.native === 'object') {
    exception.native.messageText = message ?? null;
  } else {
    exception.native = { messageText: message ?? null, tag: null };
  }
  if (exception.slots.has('messageText')) {
    exception.setSlot('messageText', message ?? null);
  }
  return exception;
}
export function dispatchSignal(system, exception) {
  const message = exception.native?.messageText ?? exception.klass.name;
  const stack = system.handlerStack ?? [];
  for (let index = stack.length - 1; index >= 0; index -= 1) {
    const entry = stack[index];
    const classes = Array.isArray(entry.handlerClass) ? entry.handlerClass : [entry.handlerClass];
    if (!classes.some((klass) => isKindOf(system, exception, klass))) {
      continue;
    }
    const savedStack = system.handlerStack;
    system.handlerStack = savedStack.slice(0, index);
    try {
      const handler = entry.handler;
      const args = handler.params.length >= 1 ? [exception] : [];
      const result = handler.invoke(args);
      throw new HandlerReturnSignal(exception, result ?? null);
    } catch (error) {
      if (error instanceof ResumeSignal && error.exceptionObject === exception) {
        return error.value;
      }
      if (error instanceof PassSignal) {
        continue;
      }
      throw error;
    } finally {
      system.handlerStack = savedStack;
    }
  }
  throw new STSignal(exception, message);
}
export function signalException(system, className, message) {
  const exception = makeException(system, className, message);
  return dispatchSignal(system, exception);
}
export function printValue(system, value, seen = new Set()) {
  if (value === null || value === undefined) return 'nil';
  if (value === true) return 'true';
  if (value === false) return 'false';
  if (typeof value === 'number') {
    if (Number.isNaN(value)) return 'Float nan';
    if (value === Infinity) return 'Float infinity';
    if (value === -Infinity) return 'Float negativeInfinity';
    return String(value);
  }
  if (typeof value === 'string') return `'${value.replaceAll("'", "''")}'`;
  if (value instanceof STSymbol) return `#${value.name}`;
  if (value instanceof STCharacter) return `$${value.char}`;
  if (value instanceof STFraction) return value.toString();
  if (value instanceof STBlock) return 'a BlockClosure';
  if (value instanceof STClass) return value.name;
  if (Array.isArray(value)) {
    if (seen.has(value)) return '#(...)';
    seen.add(value);
    const text = `#(${value.map((item) => printValue(system, item, seen)).join(' ')})`;
    seen.delete(value);
    return text;
  }
  if (value instanceof STObject) {
    if (seen.has(value)) return `a ${value.klass.name}(...)`;
    seen.add(value);
    const name = value.klass ? value.klass.name : 'Object';
    let text;
    if (value.native && Array.isArray(value.native.items)) {
      text = `${articleFor(name)} ${name}(${value.native.items.map((item) => printValue(system, item, seen)).join(' ')})`;
    } else if (value.native && value.native.map instanceof Map && name === 'Dictionary') {
      const entries = [...value.native.map.values()]
        .map((entry) => `${printValue(system, entry.key, seen)}->${printValue(system, entry.value, seen)}`);
      text = `a Dictionary(${entries.join(' ')})`;
    } else if (value.native && value.native.map instanceof Map) {
      const entries = [...value.native.map.values()]
        .map((entry) => printValue(system, entry && typeof entry === 'object' && 'value' in entry ? entry.value : entry, seen));
      text = `${articleFor(name)} ${name}(${entries.join(' ')})`;
    } else if (value.native && Array.isArray(value.native.bytes)) {
      text = `#[${value.native.bytes.join(' ')}]`;
    } else if (value.native && typeof value.native.start === 'number') {
      text = `(${value.native.start} to: ${value.native.stop} by: ${value.native.step})`;
    } else {
      text = `${articleFor(name)} ${name}`;
    }
    seen.delete(value);
    return text;
  }
  return describeValue(value);
}
export function articleFor(name) {
  return /^[AEIOU]/.test(name) ? 'an' : 'a';
}
export function displayValue(system, value) {
  if (typeof value === 'string') return value;
  if (value instanceof STSymbol) return value.name;
  if (value instanceof STCharacter) return value.char;
  return printValue(system, value);
}
export function valuesEqualBasic(system, left, right) {
  if (left === right) return true;
  if (left instanceof STFraction && typeof right === 'number') {
    return left.toNumber() === right;
  }
  if (right instanceof STFraction && typeof left === 'number') {
    return right.toNumber() === left;
  }
  if (left instanceof STFraction && right instanceof STFraction) {
    return left.equals(right);
  }
  if (left instanceof STCharacter && right instanceof STCharacter) {
    return left.codePoint === right.codePoint;
  }
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length
      && left.every((item, index) => valuesEqualBasic(system, item, right[index]));
  }
  return hashKeyOf(left) === hashKeyOf(right) && typeof left === typeof right;
}
export function selectorSymbol(selector) {
  return internSymbol(selector);
}
export function allSelectorsInSystem(system) {
  const selectors = new Set();
  for (const klass of system.classes.values()) {
    for (const selector of klass.methodDict.keys()) selectors.add(selector);
    if (klass.metaclass) {
      for (const selector of klass.metaclass.methodDict.keys()) selectors.add(selector);
    }
  }
  return [...selectors].sort();
}
export function implementorsOf(system, selector) {
  const result = [];
  for (const klass of system.classes.values()) {
    if (klass.methodDict.has(selector)) result.push(klass.name);
    if (klass.metaclass && klass.metaclass.methodDict.has(selector)) {
      result.push(`${klass.name} class`);
    }
  }
  return result.sort();
}
export function sendersOf(system, selector) {
  const result = [];
  for (const entry of system.methodSources) {
    if (entry.source && entry.source.includes(selector)) {
      result.push(`${entry.className}${entry.classSide ? ' class' : ''}>>${entry.selector}`);
    }
  }
  return [...new Set(result)].sort();
}
