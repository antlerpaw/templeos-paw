import { Heap } from './heap.mjs';
import { Environment } from './environment.mjs';
import { parse } from './parser.mjs';
import { compile, Op } from './bytecode.mjs';
import {
  createGlobals, drainMicrotasks, runTimers, getIterator, iteratorNext,
  iteratorToArray, defProp,
} from './builtins.mjs';
import {
  isPawObject, isCallable, isSymbolValue, typeName, truthy, toNumber,
  toStringValue, toPrimitive, strictEqual, looseEqual, getProp, setProp,
  hasProp, deleteProp, ownKeys, normalizeKey, isInstanceOf, formatValue,
  dataDescriptor, accessorDescriptor,
} from './values.mjs';
import {
  ThrowSignal, PawRuntimeError, PawSyntaxError, typeError, rangeError,
  formatGuestStack, cloneFrames,
} from './errors.mjs';
export class VMGuestThrowError extends Error {
  constructor(value) {
    super(isPawObject(value) && value.kind === 'error'
      ? `${value.slots.errorName || 'Error'}: ${value.slots.message || ''}`
      : formatValue(value));
    this.name = 'GuestThrowError';
    this.value = value;
  }
}
class Frame {
  constructor(chunk, env, thisValue, args, name) {
    this.chunk = chunk;
    this.ip = 0;
    this.stack = [];
    this.env = env;
    this.thisValue = thisValue;
    this.args = args;
    this.handlers = [];
    this.completion = undefined;
    this.name = name || chunk.name;
  }
}
export class VM {
  constructor(options = {}) {
    this.heap = options.heap || new Heap();
    this.output = options.output || [];
    this.callStack = [];
    this.maxSteps = options.maxSteps || 10000000;
    this.instructionsExecuted = 0;
    this.traceEnabled = Boolean(options.trace);
    this.trace = [];
    this.sourceName = options.sourceName || '<anonymous>';
    this.runtime = {
      heap: this.heap,
      output: this.output,
      onOutput: options.onOutput || null,
      microtasks: [],
      timers: [],
      timerSeq: 0,
      clock: 0,
      protos: {},
      symbols: {},
      errorCtors: {},
      call: (fn, thisArg, args, node) => this.callValue(fn, thisArg, args, node),
      construct: (fn, args, node) => this.constructValue(fn, args, node),
      convertError: (err) => this.convertError(err),
    };
    const globals = createGlobals(this.runtime);
    this.globalEnv = new Environment('global', null);
    this.globalEnv.hasThis = true;
    this.globalEnv.thisValue = this.runtime.globalThisObject;
    this.globalEnv.sourceName = this.sourceName;
    for (const [name, value] of globals) {
      const kind = name === 'undefined' || name === 'NaN' || name === 'Infinity' ? 'const' : 'var';
      this.globalEnv.define(name, value, kind);
    }
    this.callHook = (fn, thisArg, args) => this.callValue(fn, thisArg, args, null);
  }
  defineGlobal(name, value) {
    this.globalEnv.define(name, value, 'var');
    defProp(this.runtime.globalThisObject, name, value, true);
    return value;
  }
  run(source, options = {}) {
    const ast = parse(source, { sourceName: options.sourceName || this.sourceName });
    const chunk = compile(ast, options);
    return this.runChunk(chunk, options);
  }
  compileSource(source, options = {}) {
    const ast = parse(source, { sourceName: options.sourceName || this.sourceName });
    return compile(ast, options);
  }
  runChunk(chunk, options = {}) {
    try {
      const frame = new Frame(chunk, this.globalEnv, this.runtime.globalThisObject, [], '<main>');
      const result = this.executeFrame(frame);
      const errors = drainMicrotasks(this.runtime);
      if (errors.length > 0) throw errors[0];
      return result;
    } catch (err) {
      throw this.wrapUncaught(err);
    }
  }
  wrapUncaught(err) {
    if (err instanceof VMGuestThrowError) return err;
    if (err instanceof ThrowSignal) return new VMGuestThrowError(this.attachStack(err.value));
    if (err instanceof PawSyntaxError) return err;
    if (err instanceof PawRuntimeError) return new VMGuestThrowError(this.convertError(err));
    return err;
  }
  pump(maxTimerSteps = 10000) {
    try {
      let errors = drainMicrotasks(this.runtime);
      if (errors.length > 0) throw errors[0];
      const result = runTimers(this.runtime, maxTimerSteps);
      if (result.errors.length > 0) throw result.errors[0];
      errors = drainMicrotasks(this.runtime);
      if (errors.length > 0) throw errors[0];
      return result;
    } catch (err) {
      throw this.wrapUncaught(err);
    }
  }
  gc() {
    return this.heap.collect([this.globalEnv, this.runtime.globalThisObject]);
  }
  stats() {
    return {
      heap: this.heap.stats(),
      instructionsExecuted: this.instructionsExecuted,
      microtasks: this.runtime.microtasks.length,
      timers: this.runtime.timers.length,
      clock: this.runtime.clock,
      callDepth: this.callStack.length,
      outputLines: this.output.length,
    };
  }
  attachStack(value) {
    if (isPawObject(value) && value.kind === 'error' && !hasProp(value, 'stack', this.callHook)) {
      const stack = formatGuestStack(value.slots.errorName || 'Error', value.slots.message || '', cloneFrames(this.callStack));
      defProp(value, 'stack', stack, false);
    }
    return value;
  }
  convertError(err) {
    if (err instanceof ThrowSignal) return this.attachStack(err.value);
    if (err instanceof PawSyntaxError) {
      const guest = this.runtime.makeError('SyntaxError', err.message);
      defProp(guest, 'stack', err.format(), false);
      return guest;
    }
    if (err instanceof PawRuntimeError) {
      const guest = this.runtime.makeError(err.errorName, err.message);
      const frames = cloneFrames(this.callStack);
      if (err.line) frames.push({ name: '<current>', line: err.line, col: err.col, sourceName: this.sourceName });
      defProp(guest, 'stack', formatGuestStack(err.errorName, err.message, frames), false);
      return guest;
    }
    if (err instanceof Error) {
      const guest = this.runtime.makeError('Error', err.message);
      defProp(guest, 'stack', formatGuestStack('Error', err.message, cloneFrames(this.callStack)), false);
      return guest;
    }
    return err;
  }
  boxPrimitive(value) {
    if (typeof value === 'string') {
      const obj = this.heap.alloc('string', this.runtime.protos.string);
      obj.slots.primitive = value;
      return obj;
    }
    if (typeof value === 'number') {
      const obj = this.heap.alloc('number', this.runtime.protos.number);
      obj.slots.primitive = value;
      return obj;
    }
    if (typeof value === 'boolean') {
      const obj = this.heap.alloc('boolean', this.runtime.protos.boolean);
      obj.slots.primitive = value;
      return obj;
    }
    if (isSymbolValue(value)) {
      const obj = this.heap.alloc('object', this.runtime.protos.symbol);
      obj.slots.primitive = value;
      return obj;
    }
    return value;
  }
  getMember(object, key, node = null) {
    if (object === null || object === undefined) {
      throw typeError(`Cannot read properties of ${object} (reading '${String(key)}')`, node);
    }
    const normalized = normalizeKey(key, this.callHook);
    if (typeof object === 'string') {
      if (normalized === 'length') return object.length;
      const index = typeof normalized === 'string' && /^(0|[1-9][0-9]*)$/.test(normalized) ? Number(normalized) : null;
      if (index !== null && index < object.length) return object[index];
      return getProp(this.runtime.protos.string, normalized, this.callHook, object);
    }
    if (typeof object === 'number') return getProp(this.runtime.protos.number, normalized, this.callHook, object);
    if (typeof object === 'boolean') return getProp(this.runtime.protos.boolean, normalized, this.callHook, object);
    if (isSymbolValue(object)) return getProp(this.runtime.protos.symbol, normalized, this.callHook, object);
    return getProp(object, normalized, this.callHook, object);
  }
  setMember(object, key, value, node = null) {
    if (object === null || object === undefined) {
      throw typeError(`Cannot set properties of ${object} (setting '${String(key)}')`, node);
    }
    if (!isPawObject(object)) return value;
    return setProp(object, normalizeKey(key, this.callHook), value, this.callHook, object);
  }
  makeFunction(chunk, env) {
    const fn = this.heap.alloc('function', this.runtime.protos.function);
    fn.slots.name = chunk.name === '<anonymous>' ? '' : chunk.name;
    fn.slots.chunk = chunk;
    fn.slots.params = chunk.params;
    fn.slots.env = env;
    fn.slots.isArrow = chunk.isArrow;
    fn.slots.isClass = false;
    fn.slots.native = null;
    fn.slots.homeObject = null;
    let arity = 0;
    for (const param of chunk.params) {
      if (param.type === 'RestElement' || param.type === 'AssignmentPattern') break;
      arity += 1;
    }
    defProp(fn, 'length', arity, false);
    defProp(fn, 'name', fn.slots.name, false);
    if (!chunk.isArrow) {
      const proto = this.heap.alloc('object', this.runtime.protos.object);
      defProp(proto, 'constructor', fn, false);
      defProp(fn, 'prototype', proto, false);
    }
    return fn;
  }
  callValue(fn, thisArg, args, node = null) {
    if (!isCallable(fn)) throw typeError(`${formatValue(fn)} is not a function`, node);
    if (fn.slots.boundTarget) {
      return this.callValue(fn.slots.boundTarget, fn.slots.boundThis, [...fn.slots.boundArgs, ...args], node);
    }
    if (fn.slots.isClass) throw typeError(`Class constructor ${fn.slots.name || ''} cannot be invoked without 'new'`, node);
    if (this.callStack.length > 1000) throw rangeError('Maximum call stack size exceeded', node);
    const frameInfo = {
      name: fn.slots.name || '<anonymous>',
      line: node ? node.line || 0 : 0,
      col: node ? node.col || 0 : 0,
      sourceName: this.sourceName,
    };
    this.callStack.push(frameInfo);
    try {
      if (fn.slots.native) return fn.slots.native(this.runtime, thisArg, args, node);
      if (fn.slots.chunk) {
        const env = new Environment('function', fn.slots.env);
        env.functionName = fn.slots.name || '<anonymous>';
        env.homeObject = fn.slots.homeObject || null;
        const effectiveThis = fn.slots.isArrow ? fn.slots.env.resolveThis() : thisArg;
        if (!fn.slots.isArrow) {
          env.hasThis = true;
          env.thisValue = thisArg;
        }
        const frame = new Frame(fn.slots.chunk, env, effectiveThis, args, fn.slots.name);
        return this.executeFrame(frame);
      }
      throw typeError(`${formatValue(fn)} is not callable in the VM`, node);
    } finally {
      this.callStack.pop();
    }
  }
  constructValue(fn, args, node = null) {
    if (!isCallable(fn)) throw typeError(`${formatValue(fn)} is not a constructor`, node);
    if (fn.slots.boundTarget) return this.constructValue(fn.slots.boundTarget, [...fn.slots.boundArgs, ...args], node);
    if (fn.slots.native) {
      if (!fn.slots.constructNative) throw typeError(`${fn.slots.name || 'value'} is not a constructor`, node);
      const proto = getProp(fn, 'prototype', this.callHook, fn);
      const obj = this.heap.alloc(fn.slots.instanceKind || 'object', isPawObject(proto) ? proto : this.runtime.protos.object);
      if (obj.kind === 'array') obj.elements = [];
      const result = fn.slots.constructNative(this.runtime, obj, args, node);
      return isPawObject(result) ? result : obj;
    }
    if (fn.slots.isArrow) throw typeError(`${fn.slots.name || 'arrow function'} is not a constructor`, node);
    if (fn.slots.chunk) {
      const proto = getProp(fn, 'prototype', this.callHook, fn);
      const obj = this.heap.alloc('object', isPawObject(proto) ? proto : this.runtime.protos.object);
      const result = this.callValue(fn, obj, args, node);
      return isPawObject(result) ? result : obj;
    }
    throw typeError(`${formatValue(fn)} is not a constructor in the VM`, node);
  }
  executeFrame(frame) {
    const chunk = frame.chunk;
    for (;;) {
      if (frame.ip >= chunk.code.length) return undefined;
      const instruction = chunk.code[frame.ip];
      frame.ip += 1;
      this.instructionsExecuted += 1;
      if (this.instructionsExecuted > this.maxSteps) {
        throw rangeError('VM instruction limit exceeded', instruction);
      }
      if (this.traceEnabled) {
        this.trace.push({ fn: frame.name, ip: frame.ip - 1, op: instruction.op, stackDepth: frame.stack.length });
      }
      try {
        const result = this.dispatch(frame, instruction);
        if (result && result.returned) return result.value;
      } catch (err) {
        if (frame.handlers.length === 0) throw err;
        const handler = frame.handlers.pop();
        frame.stack.length = handler.stackDepth;
        frame.env = handler.env;
        frame.stack.push(this.convertError(err));
        frame.ip = handler.catchIp;
      }
    }
  }
  dispatch(frame, instruction) {
    const stack = frame.stack;
    const constants = frame.chunk.constants;
    const node = instruction;
    switch (instruction.op) {
      case Op.CONST: stack.push(constants[instruction.a]); return null;
      case Op.UNDEFINED: stack.push(undefined); return null;
      case Op.NULL: stack.push(null); return null;
      case Op.TRUE: stack.push(true); return null;
      case Op.FALSE: stack.push(false); return null;
      case Op.POP: stack.pop(); return null;
      case Op.DUP: stack.push(stack[stack.length - 1]); return null;
      case Op.SWAP: {
        const top = stack.pop();
        const next = stack.pop();
        stack.push(top);
        stack.push(next);
        return null;
      }
      case Op.LOAD: {
        const name = constants[instruction.a];
        if (frame.env.has(name)) stack.push(frame.env.get(name, node));
        else if (hasProp(this.runtime.globalThisObject, name, this.callHook)) {
          stack.push(getProp(this.runtime.globalThisObject, name, this.callHook, this.runtime.globalThisObject));
        } else stack.push(frame.env.get(name, node));
        return null;
      }
      case Op.STORE: frame.env.set(constants[instruction.a], stack.pop(), node); return null;
      case Op.DECLARE: {
        const name = constants[instruction.a];
        const kind = instruction.b;
        if (kind === 'var' || kind === 'function') {
          if (!frame.env.hasOwn(name)) frame.env.declare(name, kind, node);
        } else {
          frame.env.bindings.delete(name);
          frame.env.declare(name, kind, node);
        }
        return null;
      }
      case Op.INIT: frame.env.initializeHere(constants[instruction.a], stack.pop()); return null;
      case Op.INIT_VAR: {
        const name = constants[instruction.a];
        const value = stack.pop();
        const binding = frame.env.bindings.get(name);
        if (!binding) frame.env.define(name, value, 'var');
        else if (!binding.initialized) binding.initialize(value);
        return null;
      }
      case Op.TYPEOF_NAME: {
        const result = frame.env.tryGet(constants[instruction.a]);
        stack.push(result.found ? typeName(result.value) : 'undefined');
        return null;
      }
      case Op.ENTER_SCOPE: frame.env = frame.env.child('block'); return null;
      case Op.EXIT_SCOPE: if (frame.env.parent) frame.env = frame.env.parent; return null;
      case Op.COPY_SCOPE: {
        const names = constants[instruction.a];
        const copy = new Environment('block', frame.env.parent);
        for (const name of names) {
          const binding = frame.env.bindings.get(name);
          if (binding) copy.define(name, binding.read(), binding.kind);
        }
        frame.env = copy;
        return null;
      }
      case Op.ADD: case Op.SUB: case Op.MUL: case Op.DIV: case Op.MOD: case Op.POW:
      case Op.EQ: case Op.NE: case Op.SEQ: case Op.SNE:
      case Op.LT: case Op.GT: case Op.LE: case Op.GE:
      case Op.BITAND: case Op.BITOR: case Op.BITXOR:
      case Op.SHL: case Op.SHR: case Op.USHR: {
        const right = stack.pop();
        const left = stack.pop();
        stack.push(this.applyBinary(instruction.op, left, right, node));
        return null;
      }
      case Op.IN: {
        const object = stack.pop();
        const key = stack.pop();
        if (!isPawObject(object)) throw typeError(`Cannot use 'in' operator to search for '${String(key)}' in ${formatValue(object)}`, node);
        stack.push(hasProp(object, normalizeKey(key, this.callHook), this.callHook));
        return null;
      }
      case Op.INSTANCEOF: {
        const ctor = stack.pop();
        const value = stack.pop();
        stack.push(isInstanceOf(value, ctor, this.callHook));
        return null;
      }
      case Op.NOT: stack.push(!truthy(stack.pop())); return null;
      case Op.NEG: stack.push(-toNumber(stack.pop(), this.callHook)); return null;
      case Op.POS: stack.push(toNumber(stack.pop(), this.callHook)); return null;
      case Op.BITNOT: stack.push(~toNumber(stack.pop(), this.callHook)); return null;
      case Op.TYPEOF: stack.push(typeName(stack.pop())); return null;
      case Op.VOID: stack.pop(); stack.push(undefined); return null;
      case Op.IS_UNDEFINED: stack.push(stack.pop() === undefined); return null;
      case Op.JUMP: frame.ip = instruction.a; return null;
      case Op.JUMP_IF_FALSE: if (!truthy(stack.pop())) frame.ip = instruction.a; return null;
      case Op.JUMP_IF_TRUE: if (truthy(stack.pop())) frame.ip = instruction.a; return null;
      case Op.JUMP_IF_FALSE_KEEP: if (!truthy(stack[stack.length - 1])) frame.ip = instruction.a; return null;
      case Op.JUMP_IF_TRUE_KEEP: if (truthy(stack[stack.length - 1])) frame.ip = instruction.a; return null;
      case Op.JUMP_IF_NULLISH_KEEP: {
        const top = stack[stack.length - 1];
        if (top === null || top === undefined) frame.ip = instruction.a;
        return null;
      }
      case Op.JUMP_IF_NOT_NULLISH_KEEP: {
        const top = stack[stack.length - 1];
        if (top !== null && top !== undefined) frame.ip = instruction.a;
        return null;
      }
      case Op.CALL: {
        const args = stack.splice(stack.length - instruction.a, instruction.a);
        const thisArg = stack.pop();
        const fn = stack.pop();
        stack.push(this.callValue(fn, thisArg, args, node));
        return null;
      }
      case Op.CALL_SPREAD: {
        const argsArray = stack.pop();
        const thisArg = stack.pop();
        const fn = stack.pop();
        stack.push(this.callValue(fn, thisArg, iteratorToArray(this.runtime, argsArray, node), node));
        return null;
      }
      case Op.NEW: {
        const args = stack.splice(stack.length - instruction.a, instruction.a);
        const fn = stack.pop();
        stack.push(this.constructValue(fn, args, node));
        return null;
      }
      case Op.NEW_SPREAD: {
        const argsArray = stack.pop();
        const fn = stack.pop();
        stack.push(this.constructValue(fn, iteratorToArray(this.runtime, argsArray, node), node));
        return null;
      }
      case Op.RETURN: return { returned: true, value: stack.pop() };
      case Op.THROW: throw new ThrowSignal(this.attachStack(stack.pop()));
      case Op.PUSH_HANDLER:
        frame.handlers.push({ catchIp: instruction.a, stackDepth: stack.length, env: frame.env });
        return null;
      case Op.POP_HANDLER: frame.handlers.pop(); return null;
      case Op.MAKE_FUNCTION:
        stack.push(this.makeFunction(frame.chunk.functions[instruction.a], frame.env));
        return null;
      case Op.SET_FUNCTION_NAME: {
        const fn = stack[stack.length - 1];
        if (isCallable(fn) && !fn.slots.name) {
          fn.slots.name = constants[instruction.a];
          defProp(fn, 'name', fn.slots.name, false);
        }
        return null;
      }
      case Op.MAKE_ARRAY: {
        const arr = this.heap.alloc('array', this.runtime.protos.array);
        arr.elements = [];
        stack.push(arr);
        return null;
      }
      case Op.APPEND: {
        const value = stack.pop();
        const arr = stack[stack.length - 1];
        arr.elements.push(value);
        return null;
      }
      case Op.APPEND_HOLE: {
        const arr = stack[stack.length - 1];
        arr.elements.length += 1;
        return null;
      }
      case Op.ARRAY_SPREAD: {
        const iterable = stack.pop();
        const arr = stack[stack.length - 1];
        arr.elements.push(...iteratorToArray(this.runtime, iterable, node));
        return null;
      }
      case Op.ITER_TO_ARRAY: {
        const value = stack.pop();
        const arr = this.heap.alloc('array', this.runtime.protos.array);
        arr.elements = iteratorToArray(this.runtime, value, node);
        stack.push(arr);
        return null;
      }
      case Op.ARRAY_SLICE_FROM: {
        const index = stack.pop();
        const arr = stack.pop();
        const slice = this.heap.alloc('array', this.runtime.protos.array);
        slice.elements = arr.elements.slice(index);
        stack.push(slice);
        return null;
      }
      case Op.MAKE_OBJECT: stack.push(this.heap.alloc('object', this.runtime.protos.object)); return null;
      case Op.MERGE_OBJECT: {
        const source = stack.pop();
        const target = stack[stack.length - 1];
        if (source !== null && source !== undefined) {
          const sourceObj = isPawObject(source) ? source : this.boxPrimitive(source);
          for (const key of ownKeys(sourceObj, true)) {
            setProp(target, key, this.getMember(source, key, node), this.callHook, target);
          }
        }
        return null;
      }
      case Op.OBJECT_REST: {
        const picked = new Set(constants[instruction.a]);
        const source = stack.pop();
        const rest = this.heap.alloc('object', this.runtime.protos.object);
        const sourceObj = isPawObject(source) ? source : this.boxPrimitive(source);
        for (const key of ownKeys(sourceObj, true)) {
          if (picked.has(key)) continue;
          setProp(rest, key, this.getMember(source, key, node), this.callHook, rest);
        }
        stack.push(rest);
        return null;
      }
      case Op.CHECK_DESTRUCTURABLE: {
        const top = stack[stack.length - 1];
        if (top === null || top === undefined) throw typeError(`Cannot destructure '${formatValue(top)}' as it is ${top}.`, node);
        return null;
      }
      case Op.GET_PROP: {
        const object = stack.pop();
        stack.push(this.getMember(object, constants[instruction.a], node));
        return null;
      }
      case Op.GET_INDEX: {
        const key = stack.pop();
        const object = stack.pop();
        stack.push(this.getMember(object, key, node));
        return null;
      }
      case Op.SET_PROP: {
        const value = stack.pop();
        const object = stack.pop();
        stack.push(this.setMember(object, constants[instruction.a], value, node));
        return null;
      }
      case Op.SET_INDEX: {
        const value = stack.pop();
        const key = stack.pop();
        const object = stack.pop();
        stack.push(this.setMember(object, key, value, node));
        return null;
      }
      case Op.SET_PROTO: {
        const value = stack.pop();
        const object = stack.pop();
        if (isPawObject(object) && (isPawObject(value) || value === null)) object.proto = value;
        stack.push(value);
        return null;
      }
      case Op.DEFINE_METHOD: {
        const fn = stack.pop();
        const object = stack[stack.length - 1];
        this.defineMethod(object, constants[instruction.a], fn, instruction.b);
        return null;
      }
      case Op.DEFINE_METHOD_COMPUTED: {
        const fn = stack.pop();
        const key = stack.pop();
        const object = stack[stack.length - 1];
        this.defineMethod(object, normalizeKey(key, this.callHook), fn, instruction.b);
        return null;
      }
      case Op.DELETE_INDEX: {
        const key = stack.pop();
        const object = stack.pop();
        stack.push(isPawObject(object) ? deleteProp(object, normalizeKey(key, this.callHook)) : true);
        return null;
      }
      case Op.GET_THIS: stack.push(frame.thisValue); return null;
      case Op.GET_ITERATOR: stack.push(getIterator(this.runtime, stack.pop(), node)); return null;
      case Op.ITER_NEXT: {
        const iter = stack.pop();
        const step = iteratorNext(this.runtime, iter, node);
        const result = this.heap.alloc('object', this.runtime.protos.object);
        defProp(result, 'value', step.value, true);
        defProp(result, 'done', step.done, true);
        stack.push(result);
        return null;
      }
      case Op.FOR_IN_KEYS: {
        const target = stack.pop();
        const keys = [];
        if (target !== null && target !== undefined) {
          const obj = isPawObject(target) ? target : this.boxPrimitive(target);
          const seen = new Set();
          let current = obj;
          while (current) {
            for (const key of ownKeys(current, true)) {
              if (typeof key !== 'string' || seen.has(key)) continue;
              seen.add(key);
              keys.push(key);
            }
            for (const key of ownKeys(current, false)) {
              if (typeof key === 'string') seen.add(key);
            }
            current = current.proto;
          }
        }
        const arr = this.heap.alloc('array', this.runtime.protos.array);
        arr.elements = keys;
        stack.push(arr);
        return null;
      }
      case Op.BUILD_TEMPLATE: {
        const quasis = constants[instruction.a];
        const values = stack.splice(stack.length - instruction.b, instruction.b);
        let out = quasis[0];
        for (let i = 0; i < values.length; i += 1) {
          out += toStringValue(values[i], this.callHook);
          out += quasis[i + 1];
        }
        stack.push(out);
        return null;
      }
      case Op.MAKE_TEMPLATE_STRINGS: {
        const spec = constants[instruction.a];
        const strings = this.heap.alloc('array', this.runtime.protos.array);
        strings.elements = spec.quasis.slice();
        const raw = this.heap.alloc('array', this.runtime.protos.array);
        raw.elements = spec.raw.slice();
        raw.frozen = true;
        defProp(strings, 'raw', raw, false);
        strings.frozen = true;
        stack.push(strings);
        return null;
      }
      case Op.SET_COMPLETION: frame.completion = stack.pop(); return null;
      case Op.RETURN_COMPLETION: return { returned: true, value: frame.completion };
      case Op.LOAD_ARG: stack.push(frame.args[instruction.a]); return null;
      case Op.LOAD_REST_ARG: {
        const rest = this.heap.alloc('array', this.runtime.protos.array);
        rest.elements = frame.args.slice(instruction.a);
        stack.push(rest);
        return null;
      }
      case Op.MAKE_ARGUMENTS: {
        if (!frame.env.hasOwn('arguments')) {
          const argumentsObj = this.heap.alloc('array', this.runtime.protos.array);
          argumentsObj.elements = frame.args.slice();
          frame.env.define('arguments', argumentsObj, 'var');
        }
        return null;
      }
      default:
        throw typeError(`Unknown opcode ${instruction.op}`, node);
    }
  }
  defineMethod(object, key, fn, kind) {
    if (isCallable(fn)) fn.slots.homeObject = object;
    if (kind === 'get' || kind === 'set') {
      const existing = object.props.get(key);
      const getter = kind === 'get' ? fn : existing && existing.accessor ? existing.get : undefined;
      const setter = kind === 'set' ? fn : existing && existing.accessor ? existing.set : undefined;
      object.props.set(key, accessorDescriptor(getter, setter, true));
    } else {
      object.props.set(key, dataDescriptor(fn, true));
    }
  }
  applyBinary(op, left, right, node = null) {
    const call = this.callHook;
    switch (op) {
      case Op.ADD: {
        const lPrim = toPrimitive(left, 'default', call);
        const rPrim = toPrimitive(right, 'default', call);
        if (typeof lPrim === 'string' || typeof rPrim === 'string') return toStringValue(lPrim, call) + toStringValue(rPrim, call);
        return toNumber(lPrim, call) + toNumber(rPrim, call);
      }
      case Op.SUB: return toNumber(left, call) - toNumber(right, call);
      case Op.MUL: return toNumber(left, call) * toNumber(right, call);
      case Op.DIV: return toNumber(left, call) / toNumber(right, call);
      case Op.MOD: return toNumber(left, call) % toNumber(right, call);
      case Op.POW: return toNumber(left, call) ** toNumber(right, call);
      case Op.EQ: return looseEqual(left, right, call);
      case Op.NE: return !looseEqual(left, right, call);
      case Op.SEQ: return strictEqual(left, right);
      case Op.SNE: return !strictEqual(left, right);
      case Op.LT: case Op.GT: case Op.LE: case Op.GE: {
        const lPrim = toPrimitive(left, 'number', call);
        const rPrim = toPrimitive(right, 'number', call);
        if (typeof lPrim === 'string' && typeof rPrim === 'string') {
          if (op === Op.LT) return lPrim < rPrim;
          if (op === Op.GT) return lPrim > rPrim;
          if (op === Op.LE) return lPrim <= rPrim;
          return lPrim >= rPrim;
        }
        const lNum = toNumber(lPrim, call);
        const rNum = toNumber(rPrim, call);
        if (op === Op.LT) return lNum < rNum;
        if (op === Op.GT) return lNum > rNum;
        if (op === Op.LE) return lNum <= rNum;
        return lNum >= rNum;
      }
      case Op.BITAND: return toNumber(left, call) & toNumber(right, call);
      case Op.BITOR: return toNumber(left, call) | toNumber(right, call);
      case Op.BITXOR: return toNumber(left, call) ^ toNumber(right, call);
      case Op.SHL: return toNumber(left, call) << toNumber(right, call);
      case Op.SHR: return toNumber(left, call) >> toNumber(right, call);
      case Op.USHR: return toNumber(left, call) >>> toNumber(right, call);
      default: throw typeError(`Unknown binary opcode ${op}`, node);
    }
  }
}
export function createVM(options = {}) {
  return new VM(options);
}
