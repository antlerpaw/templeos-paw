import { Interpreter, GuestThrowError, guestErrorMessage } from './interpreter.mjs';
import { VM, VMGuestThrowError } from './vm.mjs';
import { ModuleSystem } from './modules.mjs';
import { Debugger, createDebugger } from './debugger.mjs';
import { parse, parseExpressionSource } from './parser.mjs';
import { tokenize } from './lexer.mjs';
import { compile, disassemble, chunkStats, foldConstants } from './bytecode.mjs';
import { isPawObject, isCallable, isArrayValue, formatValue, ownKeys, getProp } from './values.mjs';
import { printAst, summarizeAst } from './ast.mjs';
export const VERSION = 'run10-browser2-1.0.0';
export class Engine {
  constructor(options = {}) {
    this.mode = options.mode || 'interpreter';
    this.output = options.output || [];
    this.debugger = options.debugger || null;
    if (this.mode === 'vm') {
      this.vm = new VM({ output: this.output, onOutput: options.onOutput, maxSteps: options.maxSteps });
      this.interpreter = null;
      this.modules = null;
    } else if (this.mode === 'interpreter') {
      this.interpreter = new Interpreter({ output: this.output, onOutput: options.onOutput, debugger: this.debugger });
      this.vm = null;
      this.modules = new ModuleSystem({
        heap: this.interpreter.heap,
        runtime: this.interpreter.runtime,
        globalEnv: this.interpreter.globalEnv,
        executeModule: (record) => this.interpreter.execModuleBody(record),
      });
      this.interpreter.modules = this.modules;
    } else {
      throw new Error(`Unknown engine mode '${this.mode}' (expected 'interpreter' or 'vm')`);
    }
  }
  get backend() {
    return this.interpreter || this.vm;
  }
  get heap() {
    return this.backend.heap;
  }
  run(source, options = {}) {
    return this.backend.run(source, options);
  }
  eval(source) {
    if (this.interpreter) return this.interpreter.evalExpression(source);
    return this.vm.run(source);
  }
  runModuleSource(source, name = '<module>') {
    if (!this.modules) throw new Error('Modules require the interpreter engine mode');
    this.modules.register(name, source);
    return this.modules.import(name);
  }
  addModule(name, source) {
    if (!this.modules) throw new Error('Modules require the interpreter engine mode');
    return this.modules.register(name, source);
  }
  importModule(name) {
    if (!this.modules) throw new Error('Modules require the interpreter engine mode');
    return this.modules.import(name);
  }
  defineGlobal(name, value) {
    return this.backend.defineGlobal(name, this.fromHost(value));
  }
  getGlobal(name) {
    if (this.interpreter) return this.interpreter.getGlobal(name);
    return this.vm.globalEnv.get(name);
  }
  compile(source, options = {}) {
    const ast = parse(source, { sourceName: options.sourceName || '<anonymous>' });
    return compile(ast, options);
  }
  disassemble(source, options = {}) {
    return disassemble(this.compile(source, options));
  }
  pump(maxTimerSteps) {
    return this.backend.pump(maxTimerSteps);
  }
  gc() {
    return this.backend.gc();
  }
  stats() {
    const base = this.backend.stats();
    return { mode: this.mode, version: VERSION, ...base, modules: this.modules ? this.modules.stats() : null };
  }
  toHost(value) {
    return toHostValue(value, this.backend.callHook);
  }
  fromHost(value) {
    return fromHostValue(value, this.backend);
  }
  format(value) {
    return formatValue(value);
  }
}
export function createEngine(options = {}) {
  return new Engine(options);
}
export function runSource(source, options = {}) {
  const engine = new Engine(options);
  const value = engine.run(source, options);
  return { value, output: engine.output, engine };
}
export function differential(source, options = {}) {
  const interpOutput = [];
  const vmOutput = [];
  const interpEngine = new Engine({ mode: 'interpreter', output: interpOutput });
  const vmEngine = new Engine({ mode: 'vm', output: vmOutput, maxSteps: options.maxSteps });
  const runSide = (engine, output) => {
    try {
      const value = engine.run(source, options);
      return { ok: true, value, formatted: formatValue(value), output: output.slice(), error: null };
    } catch (err) {
      return { ok: false, value: undefined, formatted: undefined, output: output.slice(), error: errorText(err) };
    }
  };
  const interpreter = runSide(interpEngine, interpOutput);
  const vm = runSide(vmEngine, vmOutput);
  const equal = interpreter.ok === vm.ok
    && interpreter.formatted === vm.formatted
    && interpreter.error === vm.error
    && JSON.stringify(interpreter.output) === JSON.stringify(vm.output);
  return { equal, interpreter, vm, source };
}
export function errorText(err) {
  if (err instanceof GuestThrowError || err instanceof VMGuestThrowError) return guestErrorMessage(err.value);
  if (err && err.name === 'SyntaxError' && typeof err.format === 'function') return err.format();
  return err && err.message ? `${err.name || 'Error'}: ${err.message}` : String(err);
}
export function toHostValue(value, call = null, seen = new Map()) {
  if (value === null || value === undefined) return value;
  if (typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean') return value;
  if (!isPawObject(value)) return value;
  if (seen.has(value)) return seen.get(value);
  if (value.kind === 'symbol') return Symbol(value.slots.description || '');
  if (value.kind === 'function') {
    const fn = (...args) => {
      throw new Error('Guest functions cannot be called from the host without an engine reference');
    };
    fn.guestFunction = value;
    fn.guestName = value.slots.name || '';
    return fn;
  }
  if (value.kind === 'error') {
    const err = new Error(value.slots.message || '');
    err.name = value.slots.errorName || 'Error';
    const stack = getProp(value, 'stack', call, value);
    if (typeof stack === 'string') err.stack = stack;
    seen.set(value, err);
    return err;
  }
  if (value.kind === 'date') return new Date(value.slots.time);
  if (value.kind === 'regexp') return new RegExp(value.slots.regexp.source, value.slots.regexp.flags);
  if (value.kind === 'promise') {
    return { state: value.slots.state, value: toHostValue(value.slots.value, call, seen) };
  }
  if (value.kind === 'map') {
    const map = new Map();
    seen.set(value, map);
    for (const [key, item] of value.slots.entries) {
      map.set(toHostValue(key, call, seen), toHostValue(item, call, seen));
    }
    return map;
  }
  if (value.kind === 'set') {
    const set = new Set();
    seen.set(value, set);
    for (const item of value.slots.entries) set.add(toHostValue(item, call, seen));
    return set;
  }
  if ('primitive' in value.slots && value.kind !== 'object') return value.slots.primitive;
  if (isArrayValue(value)) {
    const arr = [];
    seen.set(value, arr);
    for (let i = 0; i < value.elements.length; i += 1) {
      arr[i] = i in value.elements ? toHostValue(value.elements[i], call, seen) : undefined;
    }
    for (const key of ownKeys(value, true)) {
      if (typeof key !== 'string') continue;
      if (/^(0|[1-9][0-9]*)$/.test(key)) continue;
      arr[key] = toHostValue(getProp(value, key, call, value), call, seen);
    }
    return arr;
  }
  const obj = {};
  seen.set(value, obj);
  for (const key of ownKeys(value, true)) {
    if (typeof key !== 'string') continue;
    obj[key] = toHostValue(getProp(value, key, call, value), call, seen);
  }
  return obj;
}
export function fromHostValue(value, backend, seen = new Map()) {
  if (value === null || value === undefined) return value;
  if (isPawObject(value)) return value;
  if (typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'function') {
    throw new Error('Host functions must be wrapped with wrapHostFunction(engine, fn)');
  }
  if (seen.has(value)) return seen.get(value);
  const heap = backend.heap;
  const runtime = backend.runtime;
  if (Array.isArray(value)) {
    const arr = heap.alloc('array', runtime.protos.array);
    arr.elements = [];
    seen.set(value, arr);
    for (const item of value) arr.elements.push(fromHostValue(item, backend, seen));
    return arr;
  }
  if (value instanceof Date) {
    const date = heap.alloc('date', runtime.protos.date);
    date.slots.time = value.getTime();
    return date;
  }
  if (value instanceof Map) {
    const map = heap.alloc('map', runtime.protos.map);
    map.slots.entries = new Map();
    seen.set(value, map);
    for (const [key, item] of value) {
      map.slots.entries.set(fromHostValue(key, backend, seen), fromHostValue(item, backend, seen));
    }
    return map;
  }
  if (value instanceof Set) {
    const set = heap.alloc('set', runtime.protos.set);
    set.slots.entries = new Set();
    seen.set(value, set);
    for (const item of value) set.slots.entries.add(fromHostValue(item, backend, seen));
    return set;
  }
  if (typeof value === 'object') {
    const obj = heap.alloc('object', runtime.protos.object);
    seen.set(value, obj);
    for (const key of Object.keys(value)) {
      obj.props.set(key, {
        value: fromHostValue(value[key], backend, seen),
        writable: true,
        enumerable: true,
        configurable: true,
        accessor: false,
      });
    }
    return obj;
  }
  return value;
}
export function wrapHostFunction(engine, hostFn, name = hostFn.name || 'hostFunction') {
  const backend = engine.backend;
  const fn = backend.heap.alloc('function', backend.runtime.protos.function);
  fn.slots.name = name;
  fn.slots.isArrow = false;
  fn.slots.isClass = false;
  fn.slots.native = (runtime, thisArg, args) => {
    const hostArgs = args.map((arg) => toHostValue(arg, backend.callHook));
    const result = hostFn(...hostArgs);
    return fromHostValue(result, backend);
  };
  fn.props.set('length', { value: hostFn.length, writable: false, enumerable: false, configurable: true, accessor: false });
  fn.props.set('name', { value: name, writable: false, enumerable: false, configurable: true, accessor: false });
  return fn;
}
export function callGuest(engine, fn, thisArg, args = []) {
  const backend = engine.backend;
  const guestArgs = args.map((arg) => (isPawObject(arg) ? arg : fromHostValue(arg, backend)));
  const guestThis = isPawObject(thisArg) || thisArg === undefined || thisArg === null ? thisArg : fromHostValue(thisArg, backend);
  return backend.callValue(fn, guestThis, guestArgs, null);
}
export { parse, parseExpressionSource, tokenize, compile, disassemble, chunkStats, foldConstants };
export { printAst, summarizeAst };
export { Debugger, createDebugger };
export { Interpreter, GuestThrowError, VM, VMGuestThrowError, ModuleSystem };
export { formatValue, isPawObject, isCallable };
