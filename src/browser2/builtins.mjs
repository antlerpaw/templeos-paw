import {
  isPawObject, isCallable, isArrayValue, isSymbolValue, typeName, truthy,
  toNumber, toStringValue, toPrimitive, toLength, toIntegerOrInfinity,
  strictEqual, sameValue, sameValueZero, getProp, setProp, hasProp, hasOwn,
  deleteProp, ownKeys, defineOwn, dataDescriptor, accessorDescriptor,
  normalizeKey, formatValue, arrayIndex,
} from './values.mjs';
import { typeError, rangeError, hostError, ThrowSignal } from './errors.mjs';
export function callHook(runtime) {
  return (fn, thisArg, args) => runtime.call(fn, thisArg, args, null);
}
export function defProp(obj, key, value, enumerable = false) {
  obj.props.set(normalizeKey(key), { value, writable: true, enumerable, configurable: true, accessor: false });
  return value;
}
export function defGetter(obj, key, getter, setter = null, enumerable = false) {
  obj.props.set(normalizeKey(key), { get: getter || undefined, set: setter || undefined, enumerable, configurable: true, accessor: true });
}
export function makeNative(runtime, name, arity, impl, options = {}) {
  const fn = runtime.heap.alloc('function', runtime.protos.function || null);
  fn.slots.name = name;
  fn.slots.native = impl;
  fn.slots.isArrow = false;
  fn.slots.isClass = false;
  fn.slots.constructNative = options.construct || null;
  fn.slots.instanceKind = options.instanceKind || 'object';
  fn.slots.env = null;
  defProp(fn, 'length', arity, false);
  defProp(fn, 'name', name, false);
  if (options.construct) {
    const proto = runtime.heap.alloc('object', options.protoParent || runtime.protos.object || null);
    defProp(proto, 'constructor', fn, false);
    defProp(fn, 'prototype', proto, false);
    fn.slots.instanceProto = proto;
  }
  return fn;
}
export function makeObject(runtime, proto) {
  return runtime.heap.alloc('object', proto === undefined ? runtime.protos.object : proto);
}
export function makeArray(runtime, elements = []) {
  const arr = runtime.heap.alloc('array', runtime.protos.array);
  arr.elements = elements.slice();
  return arr;
}
export function makeError(runtime, errorName, message, cause = undefined) {
  const ctor = runtime.errorCtors[errorName] || runtime.errorCtors.Error;
  const proto = ctor ? ctor.slots.instanceProto : runtime.protos.error;
  const err = runtime.heap.alloc('error', proto);
  err.slots.errorName = errorName;
  err.slots.message = message === undefined ? '' : String(message);
  if (cause !== undefined) err.slots.cause = cause;
  defProp(err, 'message', err.slots.message, false);
  if (cause !== undefined) defProp(err, 'cause', cause, false);
  return err;
}
export function makeIterator(runtime, nextFn) {
  const iter = makeObject(runtime, runtime.protos.iterator || runtime.protos.object);
  defProp(iter, 'next', makeNative(runtime, 'next', 0, (rt, thisArg, args) => {
    const result = nextFn();
    const obj = makeObject(rt, rt.protos.object);
    defProp(obj, 'value', result.value, true);
    defProp(obj, 'done', Boolean(result.done), true);
    return obj;
  }), false);
  if (runtime.symbols && runtime.symbols.iterator) {
    defProp(iter, runtime.symbols.iterator, makeNative(runtime, '[Symbol.iterator]', 0, (rt, thisArg) => thisArg), false);
  }
  return iter;
}
export function getIterator(runtime, value, node = null) {
  if (typeof value === 'string') {
    const chars = [...value];
    let index = 0;
    return makeIterator(runtime, () => {
      if (index >= chars.length) return { value: undefined, done: true };
      const current = chars[index];
      index += 1;
      return { value: current, done: false };
    });
  }
  if (isArrayValue(value)) {
    let index = 0;
    return makeIterator(runtime, () => {
      if (index >= value.elements.length) return { value: undefined, done: true };
      const current = value.elements[index];
      index += 1;
      return { value: current, done: false };
    });
  }
  if (isPawObject(value)) {
    const method = runtime.symbols ? getProp(value, runtime.symbols.iterator, callHook(runtime), value) : undefined;
    if (isCallable(method)) {
      const iter = runtime.call(method, value, [], node);
      if (isPawObject(iter) && isCallable(getProp(iter, 'next', callHook(runtime), iter))) return iter;
      throw typeError('Iterator result is not an object with a next method', node);
    }
    if (isCallable(getProp(value, 'next', callHook(runtime), value))) return value;
  }
  throw typeError(`${formatValue(value)} is not iterable`, node);
}
export function iteratorNext(runtime, iter, node = null) {
  const next = getProp(iter, 'next', callHook(runtime), iter);
  if (!isCallable(next)) throw typeError('Iterator has no next method', node);
  const result = runtime.call(next, iter, [], node);
  if (!isPawObject(result)) throw typeError('Iterator result is not an object', node);
  const done = truthy(getProp(result, 'done', callHook(runtime), result));
  const value = getProp(result, 'value', callHook(runtime), result);
  return { value, done };
}
export function iteratorToArray(runtime, value, node = null) {
  if (isArrayValue(value)) return value.elements.slice();
  if (typeof value === 'string') return [...value];
  const iter = getIterator(runtime, value, node);
  const out = [];
  for (;;) {
    const step = iteratorNext(runtime, iter, node);
    if (step.done) break;
    out.push(step.value);
    if (out.length > 1000000) throw rangeError('Iterable is too large', node);
  }
  return out;
}
export function enqueueMicrotask(runtime, job) {
  runtime.microtasks.push(job);
}
export function drainMicrotasks(runtime, limit = 100000) {
  const errors = [];
  let count = 0;
  while (runtime.microtasks.length > 0) {
    if (count >= limit) {
      errors.push(hostError('RangeError', 'Microtask queue limit exceeded'));
      runtime.microtasks.length = 0;
      break;
    }
    const job = runtime.microtasks.shift();
    count += 1;
    try {
      job();
    } catch (err) {
      errors.push(err);
    }
  }
  return errors;
}
export function scheduleTimer(runtime, fn, delay, args, interval) {
  runtime.timerSeq += 1;
  const id = runtime.timerSeq;
  const wait = Math.max(0, Number(delay) || 0);
  runtime.timers.push({ id, fn, args, due: runtime.clock + wait, interval: interval ? Math.max(1, wait) : null });
  return id;
}
export function clearTimer(runtime, id) {
  const index = runtime.timers.findIndex((timer) => timer.id === id);
  if (index >= 0) runtime.timers.splice(index, 1);
  return index >= 0;
}
export function runTimers(runtime, maxSteps = 10000) {
  const errors = [];
  let steps = 0;
  while (runtime.timers.length > 0 && steps < maxSteps) {
    runtime.timers.sort((a, b) => a.due - b.due || a.id - b.id);
    const timer = runtime.timers[0];
    runtime.clock = Math.max(runtime.clock, timer.due);
    if (timer.interval) timer.due = runtime.clock + timer.interval;
    else runtime.timers.shift();
    steps += 1;
    try {
      runtime.call(timer.fn, undefined, timer.args, null);
    } catch (err) {
      errors.push(err);
    }
    errors.push(...drainMicrotasks(runtime));
  }
  return { steps, errors, clock: runtime.clock, pending: runtime.timers.length };
}
function requireObject(value, what = 'value') {
  if (!isPawObject(value)) throw typeError(`${what} is not an object`);
  return value;
}
function arrayLikeLength(runtime, obj) {
  if (isArrayValue(obj)) return obj.elements.length;
  return toLength(getProp(obj, 'length', callHook(runtime), obj), callHook(runtime));
}
function arrayLikeGet(runtime, obj, index) {
  if (isArrayValue(obj)) return obj.elements[index];
  return getProp(obj, String(index), callHook(runtime), obj);
}
function arrayLikeSet(runtime, obj, index, value) {
  if (isArrayValue(obj)) {
    obj.elements[index] = value;
    return;
  }
  setProp(obj, String(index), value, callHook(runtime), obj);
}
function requireCallable(value, what = 'callback') {
  if (!isCallable(value)) throw typeError(`${what} is not a function`);
  return value;
}
function stringThis(runtime, thisArg, method) {
  if (thisArg === undefined || thisArg === null) {
    throw typeError(`String.prototype.${method} called on null or undefined`);
  }
  if (isPawObject(thisArg) && typeof thisArg.slots.primitive === 'string') return thisArg.slots.primitive;
  return toStringValue(thisArg, callHook(runtime));
}
function numberThis(runtime, thisArg, method) {
  if (typeof thisArg === 'number') return thisArg;
  if (isPawObject(thisArg) && typeof thisArg.slots.primitive === 'number') return thisArg.slots.primitive;
  throw typeError(`Number.prototype.${method} requires that 'this' be a Number`);
}
export function createPrototypes(runtime) {
  const heap = runtime.heap;
  const objectProto = heap.alloc('object', null);
  const functionProto = heap.alloc('function', objectProto);
  functionProto.slots.name = '';
  functionProto.slots.native = () => undefined;
  const arrayProto = heap.alloc('array', objectProto);
  arrayProto.elements = [];
  const stringProto = heap.alloc('object', objectProto);
  stringProto.slots.primitive = '';
  const numberProto = heap.alloc('object', objectProto);
  numberProto.slots.primitive = 0;
  const booleanProto = heap.alloc('object', objectProto);
  booleanProto.slots.primitive = false;
  const symbolProto = heap.alloc('object', objectProto);
  const errorProto = heap.alloc('error', objectProto);
  errorProto.slots.errorName = 'Error';
  errorProto.slots.message = '';
  const iteratorProto = heap.alloc('object', objectProto);
  runtime.protos = {
    object: objectProto, function: functionProto, array: arrayProto,
    string: stringProto, number: numberProto, boolean: booleanProto,
    symbol: symbolProto, error: errorProto, iterator: iteratorProto,
  };
  runtime.symbols = {};
  runtime.symbolRegistry = new Map();
  const makeSymbol = (description) => {
    const sym = heap.alloc('symbol', symbolProto);
    sym.slots.description = description;
    return sym;
  };
  runtime.makeSymbol = makeSymbol;
  runtime.symbols.iterator = makeSymbol('Symbol.iterator');
  runtime.symbols.toStringTag = makeSymbol('Symbol.toStringTag');
  runtime.symbols.toPrimitive = makeSymbol('Symbol.toPrimitive');
  runtime.symbols.hasInstance = makeSymbol('Symbol.hasInstance');
  defProp(iteratorProto, runtime.symbols.iterator, makeNative(runtime, '[Symbol.iterator]', 0, (rt, thisArg) => thisArg), false);
  return runtime.protos;
}
function installObjectPrototype(runtime) {
  const proto = runtime.protos.object;
  defProp(proto, 'toString', makeNative(runtime, 'toString', 0, (rt, thisArg) => {
    if (thisArg === undefined) return '[object Undefined]';
    if (thisArg === null) return '[object Null]';
    if (typeof thisArg === 'string') return '[object String]';
    if (typeof thisArg === 'number') return '[object Number]';
    if (typeof thisArg === 'boolean') return '[object Boolean]';
    if (isSymbolValue(thisArg)) return '[object Symbol]';
    if (isPawObject(thisArg)) {
      const tag = getProp(thisArg, rt.symbols.toStringTag, callHook(rt), thisArg);
      if (typeof tag === 'string') return `[object ${tag}]`;
      const tags = { array: 'Array', function: 'Function', error: 'Error', map: 'Map', set: 'Set', promise: 'Promise', date: 'Date', regexp: 'RegExp', symbol: 'Symbol' };
      return `[object ${tags[thisArg.kind] || 'Object'}]`;
    }
    return '[object Object]';
  }));
  defProp(proto, 'valueOf', makeNative(runtime, 'valueOf', 0, (rt, thisArg) => {
    if (isPawObject(thisArg) && 'primitive' in thisArg.slots) return thisArg.slots.primitive;
    return thisArg;
  }));
  defProp(proto, 'hasOwnProperty', makeNative(runtime, 'hasOwnProperty', 1, (rt, thisArg, args) => {
    if (thisArg === null || thisArg === undefined) throw typeError('Cannot convert undefined or null to object');
    if (typeof thisArg === 'string') {
      const key = normalizeKey(args[0], callHook(rt));
      if (key === 'length') return true;
      const index = arrayIndex(key);
      return index !== null && index < thisArg.length;
    }
    if (!isPawObject(thisArg)) return false;
    return hasOwn(thisArg, normalizeKey(args[0], callHook(rt)));
  }));
  defProp(proto, 'isPrototypeOf', makeNative(runtime, 'isPrototypeOf', 1, (rt, thisArg, args) => {
    if (!isPawObject(thisArg) || !isPawObject(args[0])) return false;
    let current = args[0].proto;
    while (current) {
      if (current === thisArg) return true;
      current = current.proto;
    }
    return false;
  }));
  defProp(proto, 'propertyIsEnumerable', makeNative(runtime, 'propertyIsEnumerable', 1, (rt, thisArg, args) => {
    if (!isPawObject(thisArg)) return false;
    const desc = thisArg.props.get(normalizeKey(args[0], callHook(rt)));
    if (desc) return Boolean(desc.enumerable);
    if (isArrayValue(thisArg)) {
      const index = arrayIndex(normalizeKey(args[0], callHook(rt)));
      return index !== null && index in thisArg.elements;
    }
    return false;
  }));
  defProp(proto, '__proto__', undefined, false);
  const protoDesc = proto.props.get('__proto__');
  proto.props.delete('__proto__');
  void protoDesc;
  defGetter(proto, '__proto__', makeNative(runtime, 'get __proto__', 0, (rt, thisArg) => {
    if (!isPawObject(thisArg)) return undefined;
    return thisArg.proto === null ? null : thisArg.proto;
  }), makeNative(runtime, 'set __proto__', 1, (rt, thisArg, args) => {
    if (isPawObject(thisArg) && (isPawObject(args[0]) || args[0] === null)) thisArg.proto = args[0];
    return undefined;
  }), false);
}
function installFunctionPrototype(runtime) {
  const proto = runtime.protos.function;
  defProp(proto, 'call', makeNative(runtime, 'call', 1, (rt, thisArg, args) => {
    requireCallable(thisArg, 'Function.prototype.call target');
    return rt.call(thisArg, args[0], args.slice(1), null);
  }));
  defProp(proto, 'apply', makeNative(runtime, 'apply', 2, (rt, thisArg, args) => {
    requireCallable(thisArg, 'Function.prototype.apply target');
    const list = args[1];
    let callArgs = [];
    if (list !== undefined && list !== null) {
      if (isArrayValue(list)) callArgs = list.elements.slice();
      else if (isPawObject(list)) {
        const len = arrayLikeLength(rt, list);
        for (let i = 0; i < len; i += 1) callArgs.push(arrayLikeGet(rt, list, i));
      } else throw typeError('CreateListFromArrayLike called on non-object');
    }
    return rt.call(thisArg, args[0], callArgs, null);
  }));
  defProp(proto, 'bind', makeNative(runtime, 'bind', 1, (rt, thisArg, args) => {
    requireCallable(thisArg, 'Function.prototype.bind target');
    const bound = rt.heap.alloc('function', rt.protos.function);
    bound.slots.name = `bound ${thisArg.slots.name || ''}`;
    bound.slots.boundTarget = thisArg;
    bound.slots.boundThis = args[0];
    bound.slots.boundArgs = args.slice(1);
    bound.slots.isArrow = false;
    bound.slots.isClass = false;
    defProp(bound, 'length', Math.max(0, (getProp(thisArg, 'length', callHook(rt), thisArg) || 0) - (args.length - 1)), false);
    defProp(bound, 'name', bound.slots.name, false);
    return bound;
  }));
  defProp(proto, 'toString', makeNative(runtime, 'toString', 0, (rt, thisArg) => {
    if (!isCallable(thisArg)) throw typeError('Function.prototype.toString requires a function');
    if (thisArg.slots.sourceText) return thisArg.slots.sourceText;
    const name = thisArg.slots.name || 'anonymous';
    return thisArg.slots.native ? `function ${name}() { [native code] }` : `function ${name}() { [paw code] }`;
  }));
}
function installArray(runtime, globals) {
  const proto = runtime.protos.array;
  const ctor = makeNative(runtime, 'Array', 1, (rt, thisArg, args) => arrayFromArgs(rt, args), {
    instanceKind: 'array',
    construct: (rt, thisObj, args) => {
      thisObj.elements = arrayFromArgs(rt, args).elements;
      return thisObj;
    },
  });
  ctor.slots.instanceProto = proto;
  defProp(ctor, 'prototype', proto, false);
  defProp(proto, 'constructor', ctor, false);
  defProp(ctor, 'isArray', makeNative(runtime, 'isArray', 1, (rt, thisArg, args) => isArrayValue(args[0])));
  defProp(ctor, 'of', makeNative(runtime, 'of', 0, (rt, thisArg, args) => makeArray(rt, args)));
  defProp(ctor, 'from', makeNative(runtime, 'from', 1, (rt, thisArg, args) => {
    let items;
    if (isPawObject(args[0]) && !isArrayValue(args[0]) && !hasProp(args[0], rt.symbols.iterator, callHook(rt))) {
      const len = arrayLikeLength(rt, args[0]);
      items = [];
      for (let i = 0; i < len; i += 1) items.push(arrayLikeGet(rt, args[0], i));
    } else {
      items = iteratorToArray(rt, args[0]);
    }
    if (args[1] !== undefined) {
      const mapFn = requireCallable(args[1], 'Array.from map function');
      items = items.map((item, index) => rt.call(mapFn, args[2], [item, index], null));
    }
    return makeArray(rt, items);
  }));
  const methods = {
    push(rt, thisArg, args) {
      const len = arrayLikeLength(rt, thisArg);
      for (let i = 0; i < args.length; i += 1) arrayLikeSet(rt, thisArg, len + i, args[i]);
      if (isArrayValue(thisArg)) return thisArg.elements.length;
      setProp(thisArg, 'length', len + args.length, callHook(rt), thisArg);
      return len + args.length;
    },
    pop(rt, thisArg) {
      const len = arrayLikeLength(rt, thisArg);
      if (len === 0) return undefined;
      const value = arrayLikeGet(rt, thisArg, len - 1);
      if (isArrayValue(thisArg)) thisArg.elements.length = len - 1;
      else {
        deleteProp(thisArg, String(len - 1));
        setProp(thisArg, 'length', len - 1, callHook(rt), thisArg);
      }
      return value;
    },
    shift(rt, thisArg) {
      if (isArrayValue(thisArg)) return thisArg.elements.shift();
      const len = arrayLikeLength(rt, thisArg);
      if (len === 0) return undefined;
      const value = arrayLikeGet(rt, thisArg, 0);
      for (let i = 1; i < len; i += 1) arrayLikeSet(rt, thisArg, i - 1, arrayLikeGet(rt, thisArg, i));
      deleteProp(thisArg, String(len - 1));
      setProp(thisArg, 'length', len - 1, callHook(rt), thisArg);
      return value;
    },
    unshift(rt, thisArg, args) {
      if (isArrayValue(thisArg)) return thisArg.elements.unshift(...args);
      const len = arrayLikeLength(rt, thisArg);
      for (let i = len - 1; i >= 0; i -= 1) arrayLikeSet(rt, thisArg, i + args.length, arrayLikeGet(rt, thisArg, i));
      for (let i = 0; i < args.length; i += 1) arrayLikeSet(rt, thisArg, i, args[i]);
      setProp(thisArg, 'length', len + args.length, callHook(rt), thisArg);
      return len + args.length;
    },
    join(rt, thisArg, args) {
      const separator = args[0] === undefined ? ',' : toStringValue(args[0], callHook(rt));
      const len = arrayLikeLength(rt, thisArg);
      const parts = [];
      for (let i = 0; i < len; i += 1) {
        const value = arrayLikeGet(rt, thisArg, i);
        parts.push(value === null || value === undefined ? '' : toStringValue(value, callHook(rt)));
      }
      return parts.join(separator);
    },
    slice(rt, thisArg, args) {
      const len = arrayLikeLength(rt, thisArg);
      let start = toIntegerOrInfinity(args[0], callHook(rt));
      let end = args[1] === undefined ? len : toIntegerOrInfinity(args[1], callHook(rt));
      start = start < 0 ? Math.max(len + start, 0) : Math.min(start, len);
      end = end < 0 ? Math.max(len + end, 0) : Math.min(end, len);
      const out = [];
      for (let i = start; i < end; i += 1) out.push(arrayLikeGet(rt, thisArg, i));
      return makeArray(rt, out);
    },
    splice(rt, thisArg, args) {
      const len = arrayLikeLength(rt, thisArg);
      let start = toIntegerOrInfinity(args[0], callHook(rt));
      start = start < 0 ? Math.max(len + start, 0) : Math.min(start, len);
      let deleteCount;
      if (args.length === 0) deleteCount = 0;
      else if (args.length === 1) deleteCount = len - start;
      else deleteCount = Math.min(Math.max(toIntegerOrInfinity(args[1], callHook(rt)), 0), len - start);
      const removed = [];
      for (let i = 0; i < deleteCount; i += 1) removed.push(arrayLikeGet(rt, thisArg, start + i));
      const inserts = args.slice(2);
      if (isArrayValue(thisArg)) {
        thisArg.elements.splice(start, deleteCount, ...inserts);
      } else {
        const tail = [];
        for (let i = start + deleteCount; i < len; i += 1) tail.push(arrayLikeGet(rt, thisArg, i));
        const next = [];
        for (let i = 0; i < start; i += 1) next.push(arrayLikeGet(rt, thisArg, i));
        next.push(...inserts, ...tail);
        for (let i = 0; i < next.length; i += 1) arrayLikeSet(rt, thisArg, i, next[i]);
        for (let i = next.length; i < len; i += 1) deleteProp(thisArg, String(i));
        setProp(thisArg, 'length', next.length, callHook(rt), thisArg);
      }
      return makeArray(rt, removed);
    },
    concat(rt, thisArg, args) {
      const out = [];
      const spreadInto = (value) => {
        if (isArrayValue(value)) out.push(...value.elements);
        else out.push(value);
      };
      spreadInto(thisArg);
      for (const arg of args) spreadInto(arg);
      return makeArray(rt, out);
    },
    indexOf(rt, thisArg, args) {
      const len = arrayLikeLength(rt, thisArg);
      let from = toIntegerOrInfinity(args[1], callHook(rt));
      if (from < 0) from = Math.max(len + from, 0);
      for (let i = from; i < len; i += 1) {
        if (strictEqual(arrayLikeGet(rt, thisArg, i), args[0])) return i;
      }
      return -1;
    },
    lastIndexOf(rt, thisArg, args) {
      const len = arrayLikeLength(rt, thisArg);
      let from = args[1] === undefined ? len - 1 : toIntegerOrInfinity(args[1], callHook(rt));
      if (from < 0) from = len + from;
      from = Math.min(from, len - 1);
      for (let i = from; i >= 0; i -= 1) {
        if (strictEqual(arrayLikeGet(rt, thisArg, i), args[0])) return i;
      }
      return -1;
    },
    includes(rt, thisArg, args) {
      const len = arrayLikeLength(rt, thisArg);
      let from = toIntegerOrInfinity(args[1], callHook(rt));
      if (from < 0) from = Math.max(len + from, 0);
      for (let i = from; i < len; i += 1) {
        if (sameValueZero(arrayLikeGet(rt, thisArg, i), args[0])) return true;
      }
      return false;
    },
    reverse(rt, thisArg) {
      const len = arrayLikeLength(rt, thisArg);
      for (let i = 0; i < Math.floor(len / 2); i += 1) {
        const other = len - 1 - i;
        const tmp = arrayLikeGet(rt, thisArg, i);
        arrayLikeSet(rt, thisArg, i, arrayLikeGet(rt, thisArg, other));
        arrayLikeSet(rt, thisArg, other, tmp);
      }
      return thisArg;
    },
    fill(rt, thisArg, args) {
      const len = arrayLikeLength(rt, thisArg);
      let start = toIntegerOrInfinity(args[1], callHook(rt));
      let end = args[2] === undefined ? len : toIntegerOrInfinity(args[2], callHook(rt));
      start = start < 0 ? Math.max(len + start, 0) : Math.min(start, len);
      end = end < 0 ? Math.max(len + end, 0) : Math.min(end, len);
      for (let i = start; i < end; i += 1) arrayLikeSet(rt, thisArg, i, args[0]);
      return thisArg;
    },
    at(rt, thisArg, args) {
      const len = arrayLikeLength(rt, thisArg);
      let index = toIntegerOrInfinity(args[0], callHook(rt));
      if (index < 0) index += len;
      if (index < 0 || index >= len) return undefined;
      return arrayLikeGet(rt, thisArg, index);
    },
    flat(rt, thisArg, args) {
      const depth = args[0] === undefined ? 1 : toIntegerOrInfinity(args[0], callHook(rt));
      const out = [];
      const visit = (value, level) => {
        const len = arrayLikeLength(rt, value);
        for (let i = 0; i < len; i += 1) {
          const item = arrayLikeGet(rt, value, i);
          if (isArrayValue(item) && level > 0) visit(item, level - 1);
          else out.push(item);
        }
      };
      visit(thisArg, depth);
      return makeArray(rt, out);
    },
    toString(rt, thisArg) {
      const len = arrayLikeLength(rt, thisArg);
      const parts = [];
      for (let i = 0; i < len; i += 1) {
        const value = arrayLikeGet(rt, thisArg, i);
        parts.push(value === null || value === undefined ? '' : toStringValue(value, callHook(rt)));
      }
      return parts.join(',');
    },
  };
  for (const [name, impl] of Object.entries(methods)) {
    defProp(proto, name, makeNative(runtime, name, impl.length, impl));
  }
  const callbackMethods = {
    forEach(rt, thisArg, args) {
      const fn = requireCallable(args[0]);
      const len = arrayLikeLength(rt, thisArg);
      for (let i = 0; i < len; i += 1) rt.call(fn, args[1], [arrayLikeGet(rt, thisArg, i), i, thisArg], null);
      return undefined;
    },
    map(rt, thisArg, args) {
      const fn = requireCallable(args[0]);
      const len = arrayLikeLength(rt, thisArg);
      const out = [];
      for (let i = 0; i < len; i += 1) out.push(rt.call(fn, args[1], [arrayLikeGet(rt, thisArg, i), i, thisArg], null));
      return makeArray(rt, out);
    },
    filter(rt, thisArg, args) {
      const fn = requireCallable(args[0]);
      const len = arrayLikeLength(rt, thisArg);
      const out = [];
      for (let i = 0; i < len; i += 1) {
        const value = arrayLikeGet(rt, thisArg, i);
        if (truthy(rt.call(fn, args[1], [value, i, thisArg], null))) out.push(value);
      }
      return makeArray(rt, out);
    },
    reduce(rt, thisArg, args) {
      const fn = requireCallable(args[0]);
      const len = arrayLikeLength(rt, thisArg);
      let index = 0;
      let acc;
      if (args.length >= 2) acc = args[1];
      else {
        if (len === 0) throw typeError('Reduce of empty array with no initial value');
        acc = arrayLikeGet(rt, thisArg, 0);
        index = 1;
      }
      for (; index < len; index += 1) {
        acc = rt.call(fn, undefined, [acc, arrayLikeGet(rt, thisArg, index), index, thisArg], null);
      }
      return acc;
    },
    reduceRight(rt, thisArg, args) {
      const fn = requireCallable(args[0]);
      const len = arrayLikeLength(rt, thisArg);
      let index = len - 1;
      let acc;
      if (args.length >= 2) acc = args[1];
      else {
        if (len === 0) throw typeError('Reduce of empty array with no initial value');
        acc = arrayLikeGet(rt, thisArg, index);
        index -= 1;
      }
      for (; index >= 0; index -= 1) {
        acc = rt.call(fn, undefined, [acc, arrayLikeGet(rt, thisArg, index), index, thisArg], null);
      }
      return acc;
    },
    find(rt, thisArg, args) {
      const fn = requireCallable(args[0]);
      const len = arrayLikeLength(rt, thisArg);
      for (let i = 0; i < len; i += 1) {
        const value = arrayLikeGet(rt, thisArg, i);
        if (truthy(rt.call(fn, args[1], [value, i, thisArg], null))) return value;
      }
      return undefined;
    },
    findIndex(rt, thisArg, args) {
      const fn = requireCallable(args[0]);
      const len = arrayLikeLength(rt, thisArg);
      for (let i = 0; i < len; i += 1) {
        if (truthy(rt.call(fn, args[1], [arrayLikeGet(rt, thisArg, i), i, thisArg], null))) return i;
      }
      return -1;
    },
    findLast(rt, thisArg, args) {
      const fn = requireCallable(args[0]);
      for (let i = arrayLikeLength(rt, thisArg) - 1; i >= 0; i -= 1) {
        const value = arrayLikeGet(rt, thisArg, i);
        if (truthy(rt.call(fn, args[1], [value, i, thisArg], null))) return value;
      }
      return undefined;
    },
    some(rt, thisArg, args) {
      const fn = requireCallable(args[0]);
      const len = arrayLikeLength(rt, thisArg);
      for (let i = 0; i < len; i += 1) {
        if (truthy(rt.call(fn, args[1], [arrayLikeGet(rt, thisArg, i), i, thisArg], null))) return true;
      }
      return false;
    },
    every(rt, thisArg, args) {
      const fn = requireCallable(args[0]);
      const len = arrayLikeLength(rt, thisArg);
      for (let i = 0; i < len; i += 1) {
        if (!truthy(rt.call(fn, args[1], [arrayLikeGet(rt, thisArg, i), i, thisArg], null))) return false;
      }
      return true;
    },
    flatMap(rt, thisArg, args) {
      const fn = requireCallable(args[0]);
      const len = arrayLikeLength(rt, thisArg);
      const out = [];
      for (let i = 0; i < len; i += 1) {
        const mapped = rt.call(fn, args[1], [arrayLikeGet(rt, thisArg, i), i, thisArg], null);
        if (isArrayValue(mapped)) out.push(...mapped.elements);
        else out.push(mapped);
      }
      return makeArray(rt, out);
    },
    sort(rt, thisArg, args) {
      const compare = args[0] === undefined ? null : requireCallable(args[0], 'sort comparator');
      const len = arrayLikeLength(rt, thisArg);
      const items = [];
      const undefineds = [];
      for (let i = 0; i < len; i += 1) {
        const value = arrayLikeGet(rt, thisArg, i);
        if (value === undefined) undefineds.push(value);
        else items.push(value);
      }
      items.sort((a, b) => {
        if (compare) return toNumber(rt.call(compare, undefined, [a, b], null), callHook(rt));
        const sa = toStringValue(a, callHook(rt));
        const sb = toStringValue(b, callHook(rt));
        if (sa < sb) return -1;
        if (sa > sb) return 1;
        return 0;
      });
      const all = items.concat(undefineds);
      for (let i = 0; i < all.length; i += 1) arrayLikeSet(rt, thisArg, i, all[i]);
      return thisArg;
    },
  };
  for (const [name, impl] of Object.entries(callbackMethods)) {
    defProp(proto, name, makeNative(runtime, name, 1, impl));
  }
  defProp(proto, 'keys', makeNative(runtime, 'keys', 0, (rt, thisArg) => {
    const len = arrayLikeLength(rt, thisArg);
    let index = 0;
    return makeIterator(rt, () => (index < len ? { value: index++, done: false } : { value: undefined, done: true }));
  }));
  defProp(proto, 'values', makeNative(runtime, 'values', 0, (rt, thisArg) => {
    let index = 0;
    return makeIterator(rt, () => {
      if (index >= arrayLikeLength(rt, thisArg)) return { value: undefined, done: true };
      const value = arrayLikeGet(rt, thisArg, index);
      index += 1;
      return { value, done: false };
    });
  }));
  defProp(proto, 'entries', makeNative(runtime, 'entries', 0, (rt, thisArg) => {
    let index = 0;
    return makeIterator(rt, () => {
      if (index >= arrayLikeLength(rt, thisArg)) return { value: undefined, done: true };
      const value = makeArray(rt, [index, arrayLikeGet(rt, thisArg, index)]);
      index += 1;
      return { value, done: false };
    });
  }));
  defProp(proto, runtime.symbols.iterator, getProp(proto, 'values', null, proto), false);
  globals.set('Array', ctor);
  return ctor;
}
function arrayFromArgs(runtime, args) {
  if (args.length === 1 && typeof args[0] === 'number') {
    const len = args[0];
    if (!Number.isInteger(len) || len < 0 || len >= 4294967296) throw rangeError('Invalid array length');
    const arr = makeArray(runtime, []);
    arr.elements.length = len;
    return arr;
  }
  return makeArray(runtime, args);
}
function descriptorToObject(runtime, desc) {
  if (!desc) return undefined;
  const obj = makeObject(runtime, runtime.protos.object);
  if (desc.accessor) {
    defProp(obj, 'get', desc.get, true);
    defProp(obj, 'set', desc.set, true);
  } else {
    defProp(obj, 'value', desc.value, true);
    defProp(obj, 'writable', Boolean(desc.writable), true);
  }
  defProp(obj, 'enumerable', Boolean(desc.enumerable), true);
  defProp(obj, 'configurable', Boolean(desc.configurable), true);
  return obj;
}
function descriptorFromObject(runtime, obj) {
  requireObject(obj, 'Property description');
  const call = callHook(runtime);
  const has = (key) => hasProp(obj, key, call);
  const get = (key) => getProp(obj, key, call, obj);
  const desc = {};
  if (has('enumerable')) desc.enumerable = truthy(get('enumerable'));
  if (has('configurable')) desc.configurable = truthy(get('configurable'));
  if (has('get') || has('set')) {
    desc.accessor = true;
    desc.get = has('get') ? get('get') : undefined;
    desc.set = has('set') ? get('set') : undefined;
    if (desc.get !== undefined && !isCallable(desc.get)) throw typeError('Getter must be a function');
    if (desc.set !== undefined && !isCallable(desc.set)) throw typeError('Setter must be a function');
  } else {
    desc.accessor = false;
    if (has('value')) desc.value = get('value');
    if (has('writable')) desc.writable = truthy(get('writable'));
  }
  return desc;
}
function installObject(runtime, globals) {
  const proto = runtime.protos.object;
  const ctor = makeNative(runtime, 'Object', 1, (rt, thisArg, args) => toObjectValue(rt, args[0]), {
    construct: (rt, thisObj, args) => {
      if (isPawObject(args[0])) return args[0];
      if (args[0] === undefined || args[0] === null) return thisObj;
      return toObjectValue(rt, args[0]);
    },
  });
  ctor.slots.instanceProto = proto;
  defProp(ctor, 'prototype', proto, false);
  defProp(proto, 'constructor', ctor, false);
  const statics = {
    keys(rt, thisArg, args) {
      const obj = toObjectValue(rt, args[0]);
      return makeArray(rt, ownKeys(obj, true).filter((key) => typeof key === 'string'));
    },
    values(rt, thisArg, args) {
      const obj = toObjectValue(rt, args[0]);
      const call = callHook(rt);
      return makeArray(rt, ownKeys(obj, true).filter((key) => typeof key === 'string').map((key) => getProp(obj, key, call, obj)));
    },
    entries(rt, thisArg, args) {
      const obj = toObjectValue(rt, args[0]);
      const call = callHook(rt);
      const out = ownKeys(obj, true)
        .filter((key) => typeof key === 'string')
        .map((key) => makeArray(rt, [key, getProp(obj, key, call, obj)]));
      return makeArray(rt, out);
    },
    assign(rt, thisArg, args) {
      if (args[0] === null || args[0] === undefined) throw typeError('Cannot convert undefined or null to object');
      const target = toObjectValue(rt, args[0]);
      const call = callHook(rt);
      for (let i = 1; i < args.length; i += 1) {
        if (args[i] === null || args[i] === undefined) continue;
        const source = toObjectValue(rt, args[i]);
        for (const key of ownKeys(source, true)) {
          setProp(target, key, getProp(source, key, call, source), call, target);
        }
      }
      return target;
    },
    create(rt, thisArg, args) {
      if (!isPawObject(args[0]) && args[0] !== null) throw typeError('Object prototype may only be an Object or null');
      const obj = rt.heap.alloc('object', args[0]);
      if (args[1] !== undefined) {
        const propsObj = requireObject(args[1], 'Properties');
        for (const key of ownKeys(propsObj, true)) {
          const descObj = getProp(propsObj, key, callHook(rt), propsObj);
          defineOwn(obj, key, descriptorFromObject(rt, descObj));
        }
      }
      return obj;
    },
    getPrototypeOf(rt, thisArg, args) {
      const obj = toObjectValue(rt, args[0]);
      return obj.proto === null ? null : obj.proto;
    },
    setPrototypeOf(rt, thisArg, args) {
      requireObject(args[0], 'Object.setPrototypeOf target');
      if (!isPawObject(args[1]) && args[1] !== null) throw typeError('Object prototype may only be an Object or null');
      args[0].proto = args[1];
      return args[0];
    },
    defineProperty(rt, thisArg, args) {
      const obj = requireObject(args[0], 'Object.defineProperty target');
      defineOwn(obj, normalizeKey(args[1], callHook(rt)), descriptorFromObject(rt, args[2]));
      return obj;
    },
    defineProperties(rt, thisArg, args) {
      const obj = requireObject(args[0], 'Object.defineProperties target');
      const propsObj = requireObject(args[1], 'Properties');
      for (const key of ownKeys(propsObj, true)) {
        const descObj = getProp(propsObj, key, callHook(rt), propsObj);
        defineOwn(obj, key, descriptorFromObject(rt, descObj));
      }
      return obj;
    },
    getOwnPropertyDescriptor(rt, thisArg, args) {
      const obj = toObjectValue(rt, args[0]);
      const key = normalizeKey(args[1], callHook(rt));
      const desc = obj.props.get(key) || (isArrayValue(obj) ? arrayOwnDescriptor(obj, key) : null);
      return descriptorToObject(rt, desc);
    },
    getOwnPropertyNames(rt, thisArg, args) {
      const obj = toObjectValue(rt, args[0]);
      return makeArray(rt, ownKeys(obj, false).filter((key) => typeof key === 'string'));
    },
    getOwnPropertySymbols(rt, thisArg, args) {
      const obj = toObjectValue(rt, args[0]);
      return makeArray(rt, ownKeys(obj, false).filter((key) => isSymbolValue(key)));
    },
    freeze(rt, thisArg, args) {
      if (!isPawObject(args[0])) return args[0];
      args[0].frozen = true;
      args[0].sealed = true;
      args[0].extensible = false;
      for (const desc of args[0].props.values()) {
        desc.configurable = false;
        if (!desc.accessor) desc.writable = false;
      }
      return args[0];
    },
    seal(rt, thisArg, args) {
      if (!isPawObject(args[0])) return args[0];
      args[0].sealed = true;
      args[0].extensible = false;
      for (const desc of args[0].props.values()) desc.configurable = false;
      return args[0];
    },
    preventExtensions(rt, thisArg, args) {
      if (isPawObject(args[0])) args[0].extensible = false;
      return args[0];
    },
    isFrozen(rt, thisArg, args) {
      return isPawObject(args[0]) ? Boolean(args[0].frozen) : true;
    },
    isSealed(rt, thisArg, args) {
      return isPawObject(args[0]) ? Boolean(args[0].sealed) : true;
    },
    isExtensible(rt, thisArg, args) {
      return isPawObject(args[0]) ? Boolean(args[0].extensible) : false;
    },
    is(rt, thisArg, args) {
      return sameValue(args[0], args[1]);
    },
    hasOwn(rt, thisArg, args) {
      const obj = toObjectValue(rt, args[0]);
      return hasOwn(obj, normalizeKey(args[1], callHook(rt)));
    },
    fromEntries(rt, thisArg, args) {
      const obj = makeObject(rt, rt.protos.object);
      const entries = iteratorToArray(rt, args[0]);
      for (const entry of entries) {
        if (!isPawObject(entry)) throw typeError('Iterator value is not an entry object');
        const key = getProp(entry, '0', callHook(rt), entry);
        const value = getProp(entry, '1', callHook(rt), entry);
        setProp(obj, normalizeKey(key, callHook(rt)), value, callHook(rt), obj);
      }
      return obj;
    },
  };
  for (const [name, impl] of Object.entries(statics)) {
    defProp(ctor, name, makeNative(runtime, name, impl.length, impl));
  }
  globals.set('Object', ctor);
  return ctor;
}
function arrayOwnDescriptor(arr, key) {
  if (key === 'length') return { value: arr.elements.length, writable: true, enumerable: false, configurable: false, accessor: false };
  const index = arrayIndex(key);
  if (index !== null && index in arr.elements) return dataDescriptor(arr.elements[index], true);
  return null;
}
export function toObjectValue(runtime, value) {
  if (value === null || value === undefined) throw typeError('Cannot convert undefined or null to object');
  if (isPawObject(value)) return value;
  if (typeof value === 'string') {
    const obj = runtime.heap.alloc('string', runtime.protos.string);
    obj.slots.primitive = value;
    return obj;
  }
  if (typeof value === 'number') {
    const obj = runtime.heap.alloc('number', runtime.protos.number);
    obj.slots.primitive = value;
    return obj;
  }
  if (typeof value === 'boolean') {
    const obj = runtime.heap.alloc('boolean', runtime.protos.boolean);
    obj.slots.primitive = value;
    return obj;
  }
  if (isSymbolValue(value)) {
    const obj = runtime.heap.alloc('object', runtime.protos.symbol);
    obj.slots.primitive = value;
    return obj;
  }
  return makeObject(runtime, runtime.protos.object);
}
function installString(runtime, globals) {
  const proto = runtime.protos.string;
  const ctor = makeNative(runtime, 'String', 1, (rt, thisArg, args) => {
    if (args.length === 0) return '';
    if (isSymbolValue(args[0])) return `Symbol(${args[0].slots.description || ''})`;
    return toStringValue(args[0], callHook(rt));
  }, {
    instanceKind: 'string',
    construct: (rt, thisObj, args) => {
      thisObj.slots.primitive = args.length === 0 ? '' : toStringValue(args[0], callHook(rt));
      return thisObj;
    },
  });
  ctor.slots.instanceProto = proto;
  defProp(ctor, 'prototype', proto, false);
  defProp(proto, 'constructor', ctor, false);
  defProp(ctor, 'fromCharCode', makeNative(runtime, 'fromCharCode', 1, (rt, thisArg, args) => {
    return String.fromCharCode(...args.map((arg) => toNumber(arg, callHook(rt))));
  }));
  defProp(ctor, 'fromCodePoint', makeNative(runtime, 'fromCodePoint', 1, (rt, thisArg, args) => {
    return String.fromCodePoint(...args.map((arg) => toNumber(arg, callHook(rt))));
  }));
  defProp(ctor, 'raw', makeNative(runtime, 'raw', 1, (rt, thisArg, args) => {
    const template = requireObject(args[0], 'String.raw template');
    const raw = getProp(template, 'raw', callHook(rt), template);
    const rawObj = toObjectValue(rt, raw);
    const len = arrayLikeLength(rt, rawObj);
    let out = '';
    for (let i = 0; i < len; i += 1) {
      out += toStringValue(arrayLikeGet(rt, rawObj, i), callHook(rt));
      if (i + 1 < len && i + 1 < args.length) out += toStringValue(args[i + 1], callHook(rt));
    }
    return out;
  }));
  const methods = {
    charAt(rt, thisArg, args) {
      const text = stringThis(rt, thisArg, 'charAt');
      const index = toIntegerOrInfinity(args[0], callHook(rt));
      return index >= 0 && index < text.length ? text[index] : '';
    },
    charCodeAt(rt, thisArg, args) {
      const text = stringThis(rt, thisArg, 'charCodeAt');
      const index = toIntegerOrInfinity(args[0], callHook(rt));
      return index >= 0 && index < text.length ? text.charCodeAt(index) : NaN;
    },
    codePointAt(rt, thisArg, args) {
      const text = stringThis(rt, thisArg, 'codePointAt');
      const index = toIntegerOrInfinity(args[0], callHook(rt));
      return index >= 0 && index < text.length ? text.codePointAt(index) : undefined;
    },
    at(rt, thisArg, args) {
      const text = stringThis(rt, thisArg, 'at');
      let index = toIntegerOrInfinity(args[0], callHook(rt));
      if (index < 0) index += text.length;
      return index >= 0 && index < text.length ? text[index] : undefined;
    },
    indexOf(rt, thisArg, args) {
      const text = stringThis(rt, thisArg, 'indexOf');
      const search = toStringValue(args[0], callHook(rt));
      const from = Math.min(Math.max(toIntegerOrInfinity(args[1], callHook(rt)), 0), text.length);
      return text.indexOf(search, from);
    },
    lastIndexOf(rt, thisArg, args) {
      const text = stringThis(rt, thisArg, 'lastIndexOf');
      const search = toStringValue(args[0], callHook(rt));
      const from = args[1] === undefined ? text.length : toIntegerOrInfinity(args[1], callHook(rt));
      return text.lastIndexOf(search, from);
    },
    includes(rt, thisArg, args) {
      const text = stringThis(rt, thisArg, 'includes');
      if (isPawObject(args[0]) && args[0].kind === 'regexp') throw typeError('First argument to String.prototype.includes must not be a regular expression');
      const from = Math.min(Math.max(toIntegerOrInfinity(args[1], callHook(rt)), 0), text.length);
      return text.includes(toStringValue(args[0], callHook(rt)), from);
    },
    startsWith(rt, thisArg, args) {
      const text = stringThis(rt, thisArg, 'startsWith');
      const from = Math.min(Math.max(toIntegerOrInfinity(args[1], callHook(rt)), 0), text.length);
      return text.startsWith(toStringValue(args[0], callHook(rt)), from);
    },
    endsWith(rt, thisArg, args) {
      const text = stringThis(rt, thisArg, 'endsWith');
      const end = args[1] === undefined ? text.length : Math.min(Math.max(toIntegerOrInfinity(args[1], callHook(rt)), 0), text.length);
      return text.slice(0, end).endsWith(toStringValue(args[0], callHook(rt)));
    },
    slice(rt, thisArg, args) {
      const text = stringThis(rt, thisArg, 'slice');
      let start = toIntegerOrInfinity(args[0], callHook(rt));
      let end = args[1] === undefined ? text.length : toIntegerOrInfinity(args[1], callHook(rt));
      start = start < 0 ? Math.max(text.length + start, 0) : Math.min(start, text.length);
      end = end < 0 ? Math.max(text.length + end, 0) : Math.min(end, text.length);
      return start >= end ? '' : text.slice(start, end);
    },
    substring(rt, thisArg, args) {
      const text = stringThis(rt, thisArg, 'substring');
      let start = Math.min(Math.max(toIntegerOrInfinity(args[0], callHook(rt)), 0), text.length);
      let end = args[1] === undefined ? text.length : Math.min(Math.max(toIntegerOrInfinity(args[1], callHook(rt)), 0), text.length);
      if (start > end) [start, end] = [end, start];
      return text.slice(start, end);
    },
    repeat(rt, thisArg, args) {
      const text = stringThis(rt, thisArg, 'repeat');
      const count = toIntegerOrInfinity(args[0], callHook(rt));
      if (count < 0 || count === Infinity) throw rangeError('Invalid count value');
      return text.repeat(count);
    },
    padStart(rt, thisArg, args) {
      const text = stringThis(rt, thisArg, 'padStart');
      const target = toLength(args[0], callHook(rt));
      const pad = args[1] === undefined ? ' ' : toStringValue(args[1], callHook(rt));
      if (text.length >= target || pad === '') return text;
      let filler = '';
      while (filler.length < target - text.length) filler += pad;
      return filler.slice(0, target - text.length) + text;
    },
    padEnd(rt, thisArg, args) {
      const text = stringThis(rt, thisArg, 'padEnd');
      const target = toLength(args[0], callHook(rt));
      const pad = args[1] === undefined ? ' ' : toStringValue(args[1], callHook(rt));
      if (text.length >= target || pad === '') return text;
      let filler = '';
      while (filler.length < target - text.length) filler += pad;
      return text + filler.slice(0, target - text.length);
    },
    trim(rt, thisArg) {
      return stringThis(rt, thisArg, 'trim').trim();
    },
    trimStart(rt, thisArg) {
      return stringThis(rt, thisArg, 'trimStart').trimStart();
    },
    trimEnd(rt, thisArg) {
      return stringThis(rt, thisArg, 'trimEnd').trimEnd();
    },
    toUpperCase(rt, thisArg) {
      return stringThis(rt, thisArg, 'toUpperCase').toUpperCase();
    },
    toLowerCase(rt, thisArg) {
      return stringThis(rt, thisArg, 'toLowerCase').toLowerCase();
    },
    concat(rt, thisArg, args) {
      let text = stringThis(rt, thisArg, 'concat');
      for (const arg of args) text += toStringValue(arg, callHook(rt));
      return text;
    },
    split(rt, thisArg, args) {
      const text = stringThis(rt, thisArg, 'split');
      const limit = args[1] === undefined ? 4294967295 : toLength(args[1], callHook(rt)) >>> 0;
      if (args[0] === undefined) return makeArray(rt, limit === 0 ? [] : [text]);
      if (isPawObject(args[0]) && args[0].kind === 'regexp') {
        return makeArray(rt, text.split(args[0].slots.regexp, limit));
      }
      const separator = toStringValue(args[0], callHook(rt));
      if (separator === '') return makeArray(rt, [...text].slice(0, limit));
      return makeArray(rt, text.split(separator, limit));
    },
    replace(rt, thisArg, args) {
      const text = stringThis(rt, thisArg, 'replace');
      return replaceInString(rt, text, args[0], args[1], false);
    },
    replaceAll(rt, thisArg, args) {
      const text = stringThis(rt, thisArg, 'replaceAll');
      if (isPawObject(args[0]) && args[0].kind === 'regexp' && !args[0].slots.regexp.global) {
        throw typeError('String.prototype.replaceAll called with a non-global RegExp argument');
      }
      return replaceInString(rt, text, args[0], args[1], true);
    },
    match(rt, thisArg, args) {
      const text = stringThis(rt, thisArg, 'match');
      const regexp = toRegExp(rt, args[0]);
      const result = text.match(regexp);
      if (result === null) return null;
      const arr = makeArray(rt, [...result]);
      if (result.index !== undefined) defProp(arr, 'index', result.index, true);
      defProp(arr, 'input', text, true);
      return arr;
    },
    search(rt, thisArg, args) {
      const text = stringThis(rt, thisArg, 'search');
      return text.search(toRegExp(rt, args[0]));
    },
    toString(rt, thisArg) {
      return stringThis(rt, thisArg, 'toString');
    },
    valueOf(rt, thisArg) {
      return stringThis(rt, thisArg, 'valueOf');
    },
  };
  for (const [name, impl] of Object.entries(methods)) {
    defProp(proto, name, makeNative(runtime, name, impl.length, impl));
  }
  defProp(proto, runtime.symbols.iterator, makeNative(runtime, '[Symbol.iterator]', 0, (rt, thisArg) => {
    const text = stringThis(rt, thisArg, '[Symbol.iterator]');
    const chars = [...text];
    let index = 0;
    return makeIterator(rt, () => (index < chars.length ? { value: chars[index++], done: false } : { value: undefined, done: true }));
  }), false);
  globals.set('String', ctor);
  return ctor;
}
function toRegExp(runtime, value) {
  if (isPawObject(value) && value.kind === 'regexp') return value.slots.regexp;
  if (value === undefined) return new RegExp('');
  return new RegExp(toStringValue(value, callHook(runtime)));
}
function expandReplacement(template, match, captures, offset, text) {
  let out = '';
  for (let i = 0; i < template.length; i += 1) {
    const ch = template[i];
    if (ch !== '$' || i + 1 >= template.length) {
      out += ch;
      continue;
    }
    const next = template[i + 1];
    if (next === '$') {
      out += '$';
      i += 1;
    } else if (next === '&') {
      out += match;
      i += 1;
    } else if (next === '`') {
      out += text.slice(0, offset);
      i += 1;
    } else if (next === "'") {
      out += text.slice(offset + match.length);
      i += 1;
    } else if (next >= '1' && next <= '9') {
      const group = captures[Number(next) - 1];
      out += group === undefined ? '' : group;
      i += 1;
    } else {
      out += ch;
    }
  }
  return out;
}
function replaceInString(runtime, text, search, replacement, all) {
  const call = callHook(runtime);
  const replacementFor = (match, captures, offset) => {
    if (isCallable(replacement)) {
      const result = runtime.call(replacement, undefined, [match, ...captures, offset, text], null);
      return toStringValue(result, call);
    }
    return expandReplacement(toStringValue(replacement, call), match, captures, offset, text);
  };
  if (isPawObject(search) && search.kind === 'regexp') {
    const regexp = search.slots.regexp;
    const flags = all && !regexp.global ? `${regexp.flags}g` : regexp.flags;
    const pattern = new RegExp(regexp.source, flags);
    if (!pattern.global) {
      const match = pattern.exec(text);
      if (!match) return text;
      const inserted = replacementFor(match[0], match.slice(1), match.index);
      return text.slice(0, match.index) + inserted + text.slice(match.index + match[0].length);
    }
    let out = '';
    let last = 0;
    let match = pattern.exec(text);
    while (match) {
      out += text.slice(last, match.index);
      out += replacementFor(match[0], match.slice(1), match.index);
      last = match.index + match[0].length;
      if (match[0] === '') pattern.lastIndex += 1;
      match = pattern.exec(text);
    }
    out += text.slice(last);
    return out;
  }
  const needle = toStringValue(search, call);
  if (!all) {
    const index = text.indexOf(needle);
    if (index < 0) return text;
    return text.slice(0, index) + replacementFor(needle, [], index) + text.slice(index + needle.length);
  }
  if (needle === '') {
    let out = replacementFor('', [], 0);
    for (let i = 0; i < text.length; i += 1) {
      out += text[i] + replacementFor('', [], i + 1);
    }
    return out;
  }
  let out = '';
  let index = 0;
  for (;;) {
    const found = text.indexOf(needle, index);
    if (found < 0) {
      out += text.slice(index);
      break;
    }
    out += text.slice(index, found);
    out += replacementFor(needle, [], found);
    index = found + needle.length;
  }
  return out;
}
function installNumber(runtime, globals) {
  const proto = runtime.protos.number;
  const ctor = makeNative(runtime, 'Number', 1, (rt, thisArg, args) => {
    if (args.length === 0) return 0;
    return toNumber(args[0], callHook(rt));
  }, {
    instanceKind: 'number',
    construct: (rt, thisObj, args) => {
      thisObj.slots.primitive = args.length === 0 ? 0 : toNumber(args[0], callHook(rt));
      return thisObj;
    },
  });
  ctor.slots.instanceProto = proto;
  defProp(ctor, 'prototype', proto, false);
  defProp(proto, 'constructor', ctor, false);
  const constants = {
    MAX_VALUE: Number.MAX_VALUE, MIN_VALUE: Number.MIN_VALUE,
    MAX_SAFE_INTEGER: Number.MAX_SAFE_INTEGER, MIN_SAFE_INTEGER: Number.MIN_SAFE_INTEGER,
    POSITIVE_INFINITY: Infinity, NEGATIVE_INFINITY: -Infinity, NaN, EPSILON: Number.EPSILON,
  };
  for (const [name, value] of Object.entries(constants)) {
    ctor.props.set(name, { value, writable: false, enumerable: false, configurable: false, accessor: false });
  }
  const statics = {
    isNaN(rt, thisArg, args) {
      return typeof args[0] === 'number' && Number.isNaN(args[0]);
    },
    isFinite(rt, thisArg, args) {
      return typeof args[0] === 'number' && Number.isFinite(args[0]);
    },
    isInteger(rt, thisArg, args) {
      return typeof args[0] === 'number' && Number.isInteger(args[0]);
    },
    isSafeInteger(rt, thisArg, args) {
      return typeof args[0] === 'number' && Number.isSafeInteger(args[0]);
    },
    parseInt(rt, thisArg, args) {
      return parseIntValue(rt, args[0], args[1]);
    },
    parseFloat(rt, thisArg, args) {
      return parseFloatValue(rt, args[0]);
    },
  };
  for (const [name, impl] of Object.entries(statics)) {
    defProp(ctor, name, makeNative(runtime, name, 1, impl));
  }
  const methods = {
    toString(rt, thisArg, args) {
      const value = numberThis(rt, thisArg, 'toString');
      const radix = args[0] === undefined ? 10 : toIntegerOrInfinity(args[0], callHook(rt));
      if (radix < 2 || radix > 36) throw rangeError('toString() radix argument must be between 2 and 36');
      return value.toString(radix);
    },
    toFixed(rt, thisArg, args) {
      const value = numberThis(rt, thisArg, 'toFixed');
      const digits = toIntegerOrInfinity(args[0], callHook(rt));
      if (digits < 0 || digits > 100) throw rangeError('toFixed() digits argument must be between 0 and 100');
      return value.toFixed(digits);
    },
    toPrecision(rt, thisArg, args) {
      const value = numberThis(rt, thisArg, 'toPrecision');
      if (args[0] === undefined) return value.toString();
      return value.toPrecision(toIntegerOrInfinity(args[0], callHook(rt)));
    },
    toExponential(rt, thisArg, args) {
      const value = numberThis(rt, thisArg, 'toExponential');
      if (args[0] === undefined) return value.toExponential();
      return value.toExponential(toIntegerOrInfinity(args[0], callHook(rt)));
    },
    valueOf(rt, thisArg) {
      return numberThis(rt, thisArg, 'valueOf');
    },
  };
  for (const [name, impl] of Object.entries(methods)) {
    defProp(proto, name, makeNative(runtime, name, impl.length, impl));
  }
  globals.set('Number', ctor);
  return ctor;
}
export function parseIntValue(runtime, value, radixArg) {
  const text = toStringValue(value, callHook(runtime)).trimStart();
  let radix = radixArg === undefined ? 0 : toIntegerOrInfinity(radixArg, callHook(runtime));
  let sign = 1;
  let rest = text;
  if (rest.startsWith('-')) {
    sign = -1;
    rest = rest.slice(1);
  } else if (rest.startsWith('+')) {
    rest = rest.slice(1);
  }
  if (radix === 0) {
    if (/^0[xX]/.test(rest)) radix = 16;
    else radix = 10;
  }
  if (radix === 16 && /^0[xX]/.test(rest)) rest = rest.slice(2);
  if (radix < 2 || radix > 36) return NaN;
  const digitValue = (ch) => {
    if (ch >= '0' && ch <= '9') return ch.charCodeAt(0) - 48;
    if (ch >= 'a' && ch <= 'z') return ch.charCodeAt(0) - 87;
    if (ch >= 'A' && ch <= 'Z') return ch.charCodeAt(0) - 55;
    return -1;
  };
  let result = 0;
  let digits = 0;
  for (const ch of rest) {
    const digit = digitValue(ch);
    if (digit < 0 || digit >= radix) break;
    result = result * radix + digit;
    digits += 1;
  }
  if (digits === 0) return NaN;
  return sign * result;
}
export function parseFloatValue(runtime, value) {
  const text = toStringValue(value, callHook(runtime)).trimStart();
  const match = /^[+-]?(Infinity|([0-9]+(\.[0-9]*)?|\.[0-9]+)([eE][+-]?[0-9]+)?)/.exec(text);
  if (!match) return NaN;
  return Number(match[0]);
}
function installBoolean(runtime, globals) {
  const proto = runtime.protos.boolean;
  const ctor = makeNative(runtime, 'Boolean', 1, (rt, thisArg, args) => truthy(args[0]), {
    instanceKind: 'boolean',
    construct: (rt, thisObj, args) => {
      thisObj.slots.primitive = truthy(args[0]);
      return thisObj;
    },
  });
  ctor.slots.instanceProto = proto;
  defProp(ctor, 'prototype', proto, false);
  defProp(proto, 'constructor', ctor, false);
  defProp(proto, 'toString', makeNative(runtime, 'toString', 0, (rt, thisArg) => {
    if (typeof thisArg === 'boolean') return thisArg ? 'true' : 'false';
    if (isPawObject(thisArg) && typeof thisArg.slots.primitive === 'boolean') return thisArg.slots.primitive ? 'true' : 'false';
    throw typeError('Boolean.prototype.toString requires a boolean');
  }));
  defProp(proto, 'valueOf', makeNative(runtime, 'valueOf', 0, (rt, thisArg) => {
    if (typeof thisArg === 'boolean') return thisArg;
    if (isPawObject(thisArg) && typeof thisArg.slots.primitive === 'boolean') return thisArg.slots.primitive;
    throw typeError('Boolean.prototype.valueOf requires a boolean');
  }));
  globals.set('Boolean', ctor);
  return ctor;
}
function installSymbol(runtime, globals) {
  const proto = runtime.protos.symbol;
  const ctor = makeNative(runtime, 'Symbol', 0, (rt, thisArg, args) => {
    const description = args[0] === undefined ? '' : toStringValue(args[0], callHook(rt));
    return rt.makeSymbol(description);
  });
  defProp(ctor, 'prototype', proto, false);
  defProp(proto, 'constructor', ctor, false);
  defProp(ctor, 'iterator', runtime.symbols.iterator, false);
  defProp(ctor, 'toStringTag', runtime.symbols.toStringTag, false);
  defProp(ctor, 'toPrimitive', runtime.symbols.toPrimitive, false);
  defProp(ctor, 'hasInstance', runtime.symbols.hasInstance, false);
  defProp(ctor, 'for', makeNative(runtime, 'for', 1, (rt, thisArg, args) => {
    const key = toStringValue(args[0], callHook(rt));
    if (!rt.symbolRegistry.has(key)) rt.symbolRegistry.set(key, rt.makeSymbol(key));
    return rt.symbolRegistry.get(key);
  }));
  defProp(ctor, 'keyFor', makeNative(runtime, 'keyFor', 1, (rt, thisArg, args) => {
    if (!isSymbolValue(args[0])) throw typeError('Symbol.keyFor requires a symbol');
    for (const [key, sym] of rt.symbolRegistry) {
      if (sym === args[0]) return key;
    }
    return undefined;
  }));
  defProp(proto, 'toString', makeNative(runtime, 'toString', 0, (rt, thisArg) => {
    const sym = isSymbolValue(thisArg) ? thisArg : isPawObject(thisArg) ? thisArg.slots.primitive : null;
    if (!isSymbolValue(sym)) throw typeError('Symbol.prototype.toString requires a symbol');
    return `Symbol(${sym.slots.description || ''})`;
  }));
  defProp(proto, 'valueOf', makeNative(runtime, 'valueOf', 0, (rt, thisArg) => {
    if (isSymbolValue(thisArg)) return thisArg;
    if (isPawObject(thisArg) && isSymbolValue(thisArg.slots.primitive)) return thisArg.slots.primitive;
    throw typeError('Symbol.prototype.valueOf requires a symbol');
  }));
  defGetter(proto, 'description', makeNative(runtime, 'get description', 0, (rt, thisArg) => {
    const sym = isSymbolValue(thisArg) ? thisArg : isPawObject(thisArg) ? thisArg.slots.primitive : null;
    if (!isSymbolValue(sym)) throw typeError('Symbol description requires a symbol');
    return sym.slots.description;
  }), null, false);
  globals.set('Symbol', ctor);
  return ctor;
}
function installMath(runtime, globals) {
  const math = makeObject(runtime, runtime.protos.object);
  defProp(math, runtime.symbols.toStringTag, 'Math', false);
  const constants = { PI: Math.PI, E: Math.E, LN2: Math.LN2, LN10: Math.LN10, LOG2E: Math.LOG2E, LOG10E: Math.LOG10E, SQRT2: Math.SQRT2, SQRT1_2: Math.SQRT1_2 };
  for (const [name, value] of Object.entries(constants)) {
    math.props.set(name, { value, writable: false, enumerable: false, configurable: false, accessor: false });
  }
  const unary = ['abs', 'ceil', 'floor', 'round', 'trunc', 'sign', 'sqrt', 'cbrt', 'exp', 'expm1', 'log', 'log2', 'log10', 'log1p', 'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'sinh', 'cosh', 'tanh', 'asinh', 'acosh', 'atanh'];
  for (const name of unary) {
    defProp(math, name, makeNative(runtime, name, 1, (rt, thisArg, args) => Math[name](toNumber(args[0], callHook(rt)))));
  }
  const binary = ['pow', 'atan2', 'imul'];
  for (const name of binary) {
    defProp(math, name, makeNative(runtime, name, 2, (rt, thisArg, args) => Math[name](toNumber(args[0], callHook(rt)), toNumber(args[1], callHook(rt)))));
  }
  defProp(math, 'max', makeNative(runtime, 'max', 2, (rt, thisArg, args) => Math.max(...args.map((arg) => toNumber(arg, callHook(rt))))));
  defProp(math, 'min', makeNative(runtime, 'min', 2, (rt, thisArg, args) => Math.min(...args.map((arg) => toNumber(arg, callHook(rt))))));
  defProp(math, 'hypot', makeNative(runtime, 'hypot', 2, (rt, thisArg, args) => Math.hypot(...args.map((arg) => toNumber(arg, callHook(rt))))));
  defProp(math, 'random', makeNative(runtime, 'random', 0, () => Math.random()));
  defProp(math, 'clz32', makeNative(runtime, 'clz32', 1, (rt, thisArg, args) => Math.clz32(toNumber(args[0], callHook(rt)) >>> 0)));
  defProp(math, 'fround', makeNative(runtime, 'fround', 1, (rt, thisArg, args) => Math.fround(toNumber(args[0], callHook(rt)))));
  globals.set('Math', math);
  return math;
}
export function parseJsonText(text) {
  let pos = 0;
  const fail = (message) => {
    throw hostError('SyntaxError', `${message} in JSON at position ${pos}`);
  };
  const skipWs = () => {
    while (pos < text.length && ' \t\n\r'.includes(text[pos])) pos += 1;
  };
  const parseValue = () => {
    skipWs();
    const ch = text[pos];
    if (ch === '{') return parseObject();
    if (ch === '[') return parseArray();
    if (ch === '"') return parseString();
    if (text.startsWith('true', pos)) {
      pos += 4;
      return true;
    }
    if (text.startsWith('false', pos)) {
      pos += 5;
      return false;
    }
    if (text.startsWith('null', pos)) {
      pos += 4;
      return null;
    }
    return parseNumber();
  };
  const parseObject = () => {
    const entries = [];
    pos += 1;
    skipWs();
    if (text[pos] === '}') {
      pos += 1;
      return { entries };
    }
    for (;;) {
      skipWs();
      if (text[pos] !== '"') fail('Expected string key');
      const key = parseString();
      skipWs();
      if (text[pos] !== ':') fail('Expected colon');
      pos += 1;
      const value = parseValue();
      entries.push([key, value]);
      skipWs();
      if (text[pos] === ',') {
        pos += 1;
        continue;
      }
      if (text[pos] === '}') {
        pos += 1;
        break;
      }
      fail('Expected comma or closing brace');
    }
    return { entries };
  };
  const parseArray = () => {
    const items = [];
    pos += 1;
    skipWs();
    if (text[pos] === ']') {
      pos += 1;
      return items;
    }
    for (;;) {
      items.push(parseValue());
      skipWs();
      if (text[pos] === ',') {
        pos += 1;
        continue;
      }
      if (text[pos] === ']') {
        pos += 1;
        break;
      }
      fail('Expected comma or closing bracket');
    }
    return items;
  };
  const parseString = () => {
    let out = '';
    pos += 1;
    for (;;) {
      if (pos >= text.length) fail('Unterminated string');
      const ch = text[pos];
      pos += 1;
      if (ch === '"') break;
      if (ch === '\\') {
        const esc = text[pos];
        pos += 1;
        if (esc === 'n') out += '\n';
        else if (esc === 't') out += '\t';
        else if (esc === 'r') out += '\r';
        else if (esc === 'b') out += '\b';
        else if (esc === 'f') out += '\f';
        else if (esc === '/') out += '/';
        else if (esc === '\\') out += '\\';
        else if (esc === '"') out += '"';
        else if (esc === 'u') {
          const hex = text.slice(pos, pos + 4);
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) fail('Invalid unicode escape');
          out += String.fromCharCode(parseInt(hex, 16));
          pos += 4;
        } else fail('Invalid escape');
      } else {
        if (ch < ' ') fail('Control character in string');
        out += ch;
      }
    }
    return out;
  };
  const parseNumber = () => {
    const match = /^-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]+)?/.exec(text.slice(pos));
    if (!match) fail('Unexpected token');
    pos += match[0].length;
    return Number(match[0]);
  };
  const value = parseValue();
  skipWs();
  if (pos !== text.length) fail('Unexpected trailing characters');
  return value;
}
function jsonToGuest(runtime, value) {
  if (Array.isArray(value)) return makeArray(runtime, value.map((item) => jsonToGuest(runtime, item)));
  if (value && typeof value === 'object' && Array.isArray(value.entries)) {
    const obj = makeObject(runtime, runtime.protos.object);
    for (const [key, item] of value.entries) defProp(obj, key, jsonToGuest(runtime, item), true);
    return obj;
  }
  return value;
}
export function stringifyJson(runtime, value, replacer, space) {
  const call = callHook(runtime);
  let gap = '';
  if (typeof space === 'number') gap = ' '.repeat(Math.min(10, Math.max(0, Math.floor(space))));
  else if (typeof space === 'string') gap = space.slice(0, 10);
  else if (isPawObject(space) && 'primitive' in space.slots) {
    return stringifyJson(runtime, value, replacer, space.slots.primitive);
  }
  let propertyList = null;
  let replacerFn = null;
  if (isCallable(replacer)) replacerFn = replacer;
  else if (isArrayValue(replacer)) {
    propertyList = [];
    for (const item of replacer.elements) {
      if (typeof item === 'string') propertyList.push(item);
      else if (typeof item === 'number') propertyList.push(String(item));
    }
  }
  const seen = new Set();
  const serialize = (key, holder, indent) => {
    let current = isPawObject(holder) ? getProp(holder, key, call, holder) : holder;
    if (isPawObject(current)) {
      const toJson = getProp(current, 'toJSON', call, current);
      if (isCallable(toJson)) current = runtime.call(toJson, current, [key], null);
    }
    if (replacerFn) current = runtime.call(replacerFn, holder, [key, current], null);
    if (isPawObject(current) && 'primitive' in current.slots && current.kind !== 'symbol') {
      current = current.slots.primitive;
    }
    if (current === null) return 'null';
    if (current === true) return 'true';
    if (current === false) return 'false';
    if (typeof current === 'number') return Number.isFinite(current) ? String(current) : 'null';
    if (typeof current === 'string') return JSON.stringify(current);
    if (current === undefined || isCallable(current) || isSymbolValue(current)) return undefined;
    if (isPawObject(current)) {
      if (seen.has(current)) throw typeError('Converting circular structure to JSON');
      seen.add(current);
      const nextIndent = indent + gap;
      let out;
      if (isArrayValue(current)) {
        const parts = [];
        for (let i = 0; i < current.elements.length; i += 1) {
          const item = serialize(String(i), current, nextIndent);
          parts.push(item === undefined ? 'null' : item);
        }
        out = gap && parts.length ? `[\n${nextIndent}${parts.join(`,\n${nextIndent}`)}\n${indent}]` : `[${parts.join(',')}]`;
      } else {
        const keys = propertyList || ownKeys(current, true).filter((item) => typeof item === 'string');
        const parts = [];
        for (const itemKey of keys) {
          const item = serialize(itemKey, current, nextIndent);
          if (item !== undefined) parts.push(`${JSON.stringify(itemKey)}${gap ? ': ' : ':'}${item}`);
        }
        out = gap && parts.length ? `{\n${nextIndent}${parts.join(`,\n${nextIndent}`)}\n${indent}}` : `{${parts.join(',')}}`;
      }
      seen.delete(current);
      return out;
    }
    return undefined;
  };
  const rootHolder = makeObject(runtime, runtime.protos.object);
  defProp(rootHolder, '', value, true);
  return serialize('', rootHolder, '');
}
function installJson(runtime, globals) {
  const json = makeObject(runtime, runtime.protos.object);
  defProp(json, runtime.symbols.toStringTag, 'JSON', false);
  defProp(json, 'parse', makeNative(runtime, 'parse', 2, (rt, thisArg, args) => {
    const text = toStringValue(args[0], callHook(rt));
    const parsed = jsonToGuest(rt, parseJsonText(text));
    if (isCallable(args[1])) {
      const revive = (holder, key) => {
        let current = getProp(holder, key, callHook(rt), holder);
        if (isPawObject(current)) {
          if (isArrayValue(current)) {
            for (let i = 0; i < current.elements.length; i += 1) {
              const revived = revive(current, String(i));
              if (revived === undefined) delete current.elements[i];
              else current.elements[i] = revived;
            }
          } else {
            for (const itemKey of ownKeys(current, true).filter((item) => typeof item === 'string')) {
              const revived = revive(current, itemKey);
              if (revived === undefined) deleteProp(current, itemKey);
              else setProp(current, itemKey, revived, callHook(rt), current);
            }
          }
        }
        return rt.call(args[1], holder, [key, current], null);
      };
      const holder = makeObject(rt, rt.protos.object);
      defProp(holder, '', parsed, true);
      return revive(holder, '');
    }
    return parsed;
  }));
  defProp(json, 'stringify', makeNative(runtime, 'stringify', 3, (rt, thisArg, args) => {
    return stringifyJson(rt, args[0], args[1], args[2]);
  }));
  globals.set('JSON', json);
  return json;
}
function normalizeMapKey(key) {
  return typeof key === 'number' && key === 0 ? 0 : key;
}
function installMap(runtime, globals) {
  const proto = runtime.heap.alloc('object', runtime.protos.object);
  runtime.protos.map = proto;
  defProp(proto, runtime.symbols.toStringTag, 'Map', false);
  const ctor = makeNative(runtime, 'Map', 0, () => {
    throw typeError("Constructor Map requires 'new'");
  }, {
    instanceKind: 'map',
    construct: (rt, thisObj, args) => {
      thisObj.proto = proto;
      thisObj.slots.entries = new Map();
      if (args[0] !== undefined && args[0] !== null) {
        for (const entry of iteratorToArray(rt, args[0])) {
          if (!isPawObject(entry)) throw typeError('Iterator value is not an entry object');
          const key = normalizeMapKey(getProp(entry, '0', callHook(rt), entry));
          const value = getProp(entry, '1', callHook(rt), entry);
          thisObj.slots.entries.set(key, value);
        }
      }
      return thisObj;
    },
  });
  ctor.slots.instanceProto = proto;
  defProp(ctor, 'prototype', proto, false);
  defProp(proto, 'constructor', ctor, false);
  const requireMap = (thisArg) => {
    if (!isPawObject(thisArg) || thisArg.kind !== 'map' || !(thisArg.slots.entries instanceof Map)) {
      throw typeError('Method called on incompatible receiver');
    }
    return thisArg;
  };
  defGetter(proto, 'size', makeNative(runtime, 'get size', 0, (rt, thisArg) => requireMap(thisArg).slots.entries.size), null, false);
  const methods = {
    get(rt, thisArg, args) {
      return requireMap(thisArg).slots.entries.get(normalizeMapKey(args[0]));
    },
    set(rt, thisArg, args) {
      const map = requireMap(thisArg);
      map.slots.entries.set(normalizeMapKey(args[0]), args[1]);
      return map;
    },
    has(rt, thisArg, args) {
      return requireMap(thisArg).slots.entries.has(normalizeMapKey(args[0]));
    },
    delete(rt, thisArg, args) {
      return requireMap(thisArg).slots.entries.delete(normalizeMapKey(args[0]));
    },
    clear(rt, thisArg) {
      requireMap(thisArg).slots.entries.clear();
      return undefined;
    },
    forEach(rt, thisArg, args) {
      const map = requireMap(thisArg);
      const fn = requireCallable(args[0]);
      for (const [key, value] of [...map.slots.entries]) {
        rt.call(fn, args[1], [value, key, map], null);
      }
      return undefined;
    },
  };
  for (const [name, impl] of Object.entries(methods)) {
    defProp(proto, name, makeNative(runtime, name, impl.length, impl));
  }
  defProp(proto, 'keys', makeNative(runtime, 'keys', 0, (rt, thisArg) => {
    const keys = [...requireMap(thisArg).slots.entries.keys()];
    let index = 0;
    return makeIterator(rt, () => (index < keys.length ? { value: keys[index++], done: false } : { value: undefined, done: true }));
  }));
  defProp(proto, 'values', makeNative(runtime, 'values', 0, (rt, thisArg) => {
    const values = [...requireMap(thisArg).slots.entries.values()];
    let index = 0;
    return makeIterator(rt, () => (index < values.length ? { value: values[index++], done: false } : { value: undefined, done: true }));
  }));
  defProp(proto, 'entries', makeNative(runtime, 'entries', 0, (rt, thisArg) => {
    const entries = [...requireMap(thisArg).slots.entries];
    let index = 0;
    return makeIterator(rt, () => {
      if (index >= entries.length) return { value: undefined, done: true };
      const entry = entries[index];
      index += 1;
      return { value: makeArray(rt, [entry[0], entry[1]]), done: false };
    });
  }));
  defProp(proto, runtime.symbols.iterator, getProp(proto, 'entries', null, proto), false);
  globals.set('Map', ctor);
  return ctor;
}
function installSet(runtime, globals) {
  const proto = runtime.heap.alloc('object', runtime.protos.object);
  runtime.protos.set = proto;
  defProp(proto, runtime.symbols.toStringTag, 'Set', false);
  const ctor = makeNative(runtime, 'Set', 0, () => {
    throw typeError("Constructor Set requires 'new'");
  }, {
    instanceKind: 'set',
    construct: (rt, thisObj, args) => {
      thisObj.proto = proto;
      thisObj.slots.entries = new Set();
      if (args[0] !== undefined && args[0] !== null) {
        for (const value of iteratorToArray(rt, args[0])) thisObj.slots.entries.add(normalizeMapKey(value));
      }
      return thisObj;
    },
  });
  ctor.slots.instanceProto = proto;
  defProp(ctor, 'prototype', proto, false);
  defProp(proto, 'constructor', ctor, false);
  const requireSet = (thisArg) => {
    if (!isPawObject(thisArg) || thisArg.kind !== 'set' || !(thisArg.slots.entries instanceof Set)) {
      throw typeError('Method called on incompatible receiver');
    }
    return thisArg;
  };
  defGetter(proto, 'size', makeNative(runtime, 'get size', 0, (rt, thisArg) => requireSet(thisArg).slots.entries.size), null, false);
  const methods = {
    add(rt, thisArg, args) {
      const set = requireSet(thisArg);
      set.slots.entries.add(normalizeMapKey(args[0]));
      return set;
    },
    has(rt, thisArg, args) {
      return requireSet(thisArg).slots.entries.has(normalizeMapKey(args[0]));
    },
    delete(rt, thisArg, args) {
      return requireSet(thisArg).slots.entries.delete(normalizeMapKey(args[0]));
    },
    clear(rt, thisArg) {
      requireSet(thisArg).slots.entries.clear();
      return undefined;
    },
    forEach(rt, thisArg, args) {
      const set = requireSet(thisArg);
      const fn = requireCallable(args[0]);
      for (const value of [...set.slots.entries]) rt.call(fn, args[1], [value, value, set], null);
      return undefined;
    },
  };
  for (const [name, impl] of Object.entries(methods)) {
    defProp(proto, name, makeNative(runtime, name, impl.length, impl));
  }
  defProp(proto, 'values', makeNative(runtime, 'values', 0, (rt, thisArg) => {
    const values = [...requireSet(thisArg).slots.entries];
    let index = 0;
    return makeIterator(rt, () => (index < values.length ? { value: values[index++], done: false } : { value: undefined, done: true }));
  }));
  defProp(proto, 'keys', getProp(proto, 'values', null, proto), false);
  defProp(proto, 'entries', makeNative(runtime, 'entries', 0, (rt, thisArg) => {
    const values = [...requireSet(thisArg).slots.entries];
    let index = 0;
    return makeIterator(rt, () => {
      if (index >= values.length) return { value: undefined, done: true };
      const value = values[index];
      index += 1;
      return { value: makeArray(rt, [value, value]), done: false };
    });
  }));
  defProp(proto, runtime.symbols.iterator, getProp(proto, 'values', null, proto), false);
  globals.set('Set', ctor);
  return ctor;
}
function installWeakCollections(runtime, globals) {
  const weakMapProto = runtime.heap.alloc('object', runtime.protos.object);
  defProp(weakMapProto, runtime.symbols.toStringTag, 'WeakMap', false);
  const weakMapCtor = makeNative(runtime, 'WeakMap', 0, () => {
    throw typeError("Constructor WeakMap requires 'new'");
  }, {
    instanceKind: 'weakmap',
    construct: (rt, thisObj, args) => {
      thisObj.proto = weakMapProto;
      thisObj.slots.weak = new WeakMap();
      if (args[0] !== undefined && args[0] !== null) {
        for (const entry of iteratorToArray(rt, args[0])) {
          const key = getProp(entry, '0', callHook(rt), entry);
          if (!isPawObject(key)) throw typeError('Invalid value used as weak map key');
          thisObj.slots.weak.set(key, getProp(entry, '1', callHook(rt), entry));
        }
      }
      return thisObj;
    },
  });
  weakMapCtor.slots.instanceProto = weakMapProto;
  defProp(weakMapCtor, 'prototype', weakMapProto, false);
  defProp(weakMapProto, 'constructor', weakMapCtor, false);
  const requireWeakMap = (thisArg) => {
    if (!isPawObject(thisArg) || !(thisArg.slots.weak instanceof WeakMap)) throw typeError('Method called on incompatible receiver');
    return thisArg;
  };
  defProp(weakMapProto, 'get', makeNative(runtime, 'get', 1, (rt, thisArg, args) => {
    const map = requireWeakMap(thisArg);
    return isPawObject(args[0]) ? map.slots.weak.get(args[0]) : undefined;
  }));
  defProp(weakMapProto, 'set', makeNative(runtime, 'set', 2, (rt, thisArg, args) => {
    const map = requireWeakMap(thisArg);
    if (!isPawObject(args[0])) throw typeError('Invalid value used as weak map key');
    map.slots.weak.set(args[0], args[1]);
    return map;
  }));
  defProp(weakMapProto, 'has', makeNative(runtime, 'has', 1, (rt, thisArg, args) => {
    const map = requireWeakMap(thisArg);
    return isPawObject(args[0]) ? map.slots.weak.has(args[0]) : false;
  }));
  defProp(weakMapProto, 'delete', makeNative(runtime, 'delete', 1, (rt, thisArg, args) => {
    const map = requireWeakMap(thisArg);
    return isPawObject(args[0]) ? map.slots.weak.delete(args[0]) : false;
  }));
  globals.set('WeakMap', weakMapCtor);
  const weakSetProto = runtime.heap.alloc('object', runtime.protos.object);
  defProp(weakSetProto, runtime.symbols.toStringTag, 'WeakSet', false);
  const weakSetCtor = makeNative(runtime, 'WeakSet', 0, () => {
    throw typeError("Constructor WeakSet requires 'new'");
  }, {
    instanceKind: 'weakset',
    construct: (rt, thisObj, args) => {
      thisObj.proto = weakSetProto;
      thisObj.slots.weak = new WeakSet();
      if (args[0] !== undefined && args[0] !== null) {
        for (const value of iteratorToArray(rt, args[0])) {
          if (!isPawObject(value)) throw typeError('Invalid value used in weak set');
          thisObj.slots.weak.add(value);
        }
      }
      return thisObj;
    },
  });
  weakSetCtor.slots.instanceProto = weakSetProto;
  defProp(weakSetCtor, 'prototype', weakSetProto, false);
  defProp(weakSetProto, 'constructor', weakSetCtor, false);
  const requireWeakSet = (thisArg) => {
    if (!isPawObject(thisArg) || !(thisArg.slots.weak instanceof WeakSet)) throw typeError('Method called on incompatible receiver');
    return thisArg;
  };
  defProp(weakSetProto, 'add', makeNative(runtime, 'add', 1, (rt, thisArg, args) => {
    const set = requireWeakSet(thisArg);
    if (!isPawObject(args[0])) throw typeError('Invalid value used in weak set');
    set.slots.weak.add(args[0]);
    return set;
  }));
  defProp(weakSetProto, 'has', makeNative(runtime, 'has', 1, (rt, thisArg, args) => {
    const set = requireWeakSet(thisArg);
    return isPawObject(args[0]) ? set.slots.weak.has(args[0]) : false;
  }));
  defProp(weakSetProto, 'delete', makeNative(runtime, 'delete', 1, (rt, thisArg, args) => {
    const set = requireWeakSet(thisArg);
    return isPawObject(args[0]) ? set.slots.weak.delete(args[0]) : false;
  }));
  globals.set('WeakSet', weakSetCtor);
}
export function makePromise(runtime) {
  const promise = runtime.heap.alloc('promise', runtime.protos.promise);
  promise.slots.state = 'pending';
  promise.slots.value = undefined;
  promise.slots.reactions = [];
  return promise;
}
export function settlePromise(runtime, promise, state, value) {
  if (promise.slots.state !== 'pending') return false;
  promise.slots.state = state;
  promise.slots.value = value;
  const reactions = promise.slots.reactions;
  promise.slots.reactions = [];
  for (const reaction of reactions) enqueueReaction(runtime, promise, reaction);
  return true;
}
export function resolvePromise(runtime, promise, value) {
  if (promise.slots.state !== 'pending') return;
  if (value === promise) {
    settlePromise(runtime, promise, 'rejected', makeError(runtime, 'TypeError', 'Chaining cycle detected for promise'));
    return;
  }
  if (isPawObject(value)) {
    let then;
    try {
      then = getProp(value, 'then', callHook(runtime), value);
    } catch (err) {
      settlePromise(runtime, promise, 'rejected', thrownValue(runtime, err));
      return;
    }
    if (isCallable(then)) {
      enqueueMicrotask(runtime, () => {
        let called = false;
        const resolve = makeNative(runtime, 'resolve', 1, (rt, thisArg, args) => {
          if (called) return undefined;
          called = true;
          resolvePromise(rt, promise, args[0]);
          return undefined;
        });
        const reject = makeNative(runtime, 'reject', 1, (rt, thisArg, args) => {
          if (called) return undefined;
          called = true;
          settlePromise(rt, promise, 'rejected', args[0]);
          return undefined;
        });
        try {
          runtime.call(then, value, [resolve, reject], null);
        } catch (err) {
          if (!called) settlePromise(runtime, promise, 'rejected', thrownValue(runtime, err));
        }
      });
      return;
    }
  }
  settlePromise(runtime, promise, 'fulfilled', value);
}
export function thrownValue(runtime, err) {
  if (err instanceof ThrowSignal) return err.value;
  if (runtime.convertError) return runtime.convertError(err);
  return makeError(runtime, err && err.errorName ? err.errorName : 'Error', err && err.message ? err.message : String(err));
}
function enqueueReaction(runtime, promise, reaction) {
  enqueueMicrotask(runtime, () => {
    const handler = promise.slots.state === 'fulfilled' ? reaction.onFulfilled : reaction.onRejected;
    if (!isCallable(handler)) {
      if (promise.slots.state === 'fulfilled') resolvePromise(runtime, reaction.child, promise.slots.value);
      else settlePromise(runtime, reaction.child, 'rejected', promise.slots.value);
      return;
    }
    try {
      const result = runtime.call(handler, undefined, [promise.slots.value], null);
      resolvePromise(runtime, reaction.child, result);
    } catch (err) {
      settlePromise(runtime, reaction.child, 'rejected', thrownValue(runtime, err));
    }
  });
}
export function promiseThen(runtime, promise, onFulfilled, onRejected) {
  const child = makePromise(runtime);
  const reaction = { onFulfilled, onRejected, child, resolve: null, reject: null };
  if (promise.slots.state === 'pending') promise.slots.reactions.push(reaction);
  else enqueueReaction(runtime, promise, reaction);
  return child;
}
function installPromise(runtime, globals) {
  const proto = runtime.heap.alloc('object', runtime.protos.object);
  runtime.protos.promise = proto;
  defProp(proto, runtime.symbols.toStringTag, 'Promise', false);
  const ctor = makeNative(runtime, 'Promise', 1, () => {
    throw typeError("Constructor Promise requires 'new'");
  }, {
    instanceKind: 'promise',
    construct: (rt, thisObj, args) => {
      const executor = requireCallable(args[0], 'Promise executor');
      const promise = makePromise(rt);
      let called = false;
      const resolve = makeNative(rt, 'resolve', 1, (innerRt, thisArg, innerArgs) => {
        if (called) return undefined;
        called = true;
        resolvePromise(innerRt, promise, innerArgs[0]);
        return undefined;
      });
      const reject = makeNative(rt, 'reject', 1, (innerRt, thisArg, innerArgs) => {
        if (called) return undefined;
        called = true;
        settlePromise(innerRt, promise, 'rejected', innerArgs[0]);
        return undefined;
      });
      try {
        rt.call(executor, undefined, [resolve, reject], null);
      } catch (err) {
        if (!called) settlePromise(rt, promise, 'rejected', thrownValue(rt, err));
      }
      return promise;
    },
  });
  ctor.slots.instanceProto = proto;
  defProp(ctor, 'prototype', proto, false);
  defProp(proto, 'constructor', ctor, false);
  defProp(proto, 'then', makeNative(runtime, 'then', 2, (rt, thisArg, args) => {
    if (!isPawObject(thisArg) || thisArg.kind !== 'promise') throw typeError('Method Promise.prototype.then called on incompatible receiver');
    return promiseThen(rt, thisArg, args[0], args[1]);
  }));
  defProp(proto, 'catch', makeNative(runtime, 'catch', 1, (rt, thisArg, args) => {
    if (!isPawObject(thisArg) || thisArg.kind !== 'promise') throw typeError('Method Promise.prototype.catch called on incompatible receiver');
    return promiseThen(rt, thisArg, undefined, args[0]);
  }));
  defProp(proto, 'finally', makeNative(runtime, 'finally', 1, (rt, thisArg, args) => {
    if (!isPawObject(thisArg) || thisArg.kind !== 'promise') throw typeError('Method Promise.prototype.finally called on incompatible receiver');
    const callback = args[0];
    if (!isCallable(callback)) return promiseThen(rt, thisArg, undefined, undefined);
    const onFulfilled = makeNative(rt, 'finallyFulfilled', 1, (innerRt, innerThis, innerArgs) => {
      const waited = promiseResolveValue(innerRt, innerRt.call(callback, undefined, [], null));
      return promiseThen(innerRt, waited, makeNative(innerRt, 'finallyValue', 0, () => innerArgs[0]), undefined);
    });
    const onRejected = makeNative(rt, 'finallyRejected', 1, (innerRt, innerThis, innerArgs) => {
      const waited = promiseResolveValue(innerRt, innerRt.call(callback, undefined, [], null));
      return promiseThen(innerRt, waited, makeNative(innerRt, 'finallyThrow', 0, () => {
        throw new ThrowSignal(innerArgs[0]);
      }), undefined);
    });
    return promiseThen(rt, thisArg, onFulfilled, onRejected);
  }));
  defProp(ctor, 'resolve', makeNative(runtime, 'resolve', 1, (rt, thisArg, args) => promiseResolveValue(rt, args[0])));
  defProp(ctor, 'reject', makeNative(runtime, 'reject', 1, (rt, thisArg, args) => {
    const promise = makePromise(rt);
    settlePromise(rt, promise, 'rejected', args[0]);
    return promise;
  }));
  defProp(ctor, 'all', makeNative(runtime, 'all', 1, (rt, thisArg, args) => promiseAll(rt, args[0], 'all')));
  defProp(ctor, 'race', makeNative(runtime, 'race', 1, (rt, thisArg, args) => promiseRace(rt, args[0])));
  defProp(ctor, 'allSettled', makeNative(runtime, 'allSettled', 1, (rt, thisArg, args) => promiseAll(rt, args[0], 'allSettled')));
  defProp(ctor, 'any', makeNative(runtime, 'any', 1, (rt, thisArg, args) => promiseAny(rt, args[0])));
  globals.set('Promise', ctor);
  return ctor;
}
export function promiseResolveValue(runtime, value) {
  if (isPawObject(value) && value.kind === 'promise') return value;
  const promise = makePromise(runtime);
  resolvePromise(runtime, promise, value);
  return promise;
}
function promiseAll(runtime, iterable, mode) {
  const items = iteratorToArray(runtime, iterable);
  const result = makePromise(runtime);
  if (items.length === 0) {
    settlePromise(runtime, result, 'fulfilled', makeArray(runtime, []));
    return result;
  }
  const values = new Array(items.length);
  let remaining = items.length;
  items.forEach((item, index) => {
    const promise = promiseResolveValue(runtime, item);
    const onFulfilled = makeNative(runtime, 'allFulfilled', 1, (rt, thisArg, args) => {
      if (mode === 'allSettled') {
        const entry = makeObject(rt, rt.protos.object);
        defProp(entry, 'status', 'fulfilled', true);
        defProp(entry, 'value', args[0], true);
        values[index] = entry;
      } else {
        values[index] = args[0];
      }
      remaining -= 1;
      if (remaining === 0) settlePromise(rt, result, 'fulfilled', makeArray(rt, values));
      return undefined;
    });
    const onRejected = makeNative(runtime, 'allRejected', 1, (rt, thisArg, args) => {
      if (mode === 'allSettled') {
        const entry = makeObject(rt, rt.protos.object);
        defProp(entry, 'status', 'rejected', true);
        defProp(entry, 'reason', args[0], true);
        values[index] = entry;
        remaining -= 1;
        if (remaining === 0) settlePromise(rt, result, 'fulfilled', makeArray(rt, values));
      } else {
        settlePromise(rt, result, 'rejected', args[0]);
      }
      return undefined;
    });
    promiseThen(runtime, promise, onFulfilled, onRejected);
  });
  return result;
}
function promiseRace(runtime, iterable) {
  const items = iteratorToArray(runtime, iterable);
  const result = makePromise(runtime);
  for (const item of items) {
    const promise = promiseResolveValue(runtime, item);
    const onFulfilled = makeNative(runtime, 'raceFulfilled', 1, (rt, thisArg, args) => {
      resolvePromise(rt, result, args[0]);
      return undefined;
    });
    const onRejected = makeNative(runtime, 'raceRejected', 1, (rt, thisArg, args) => {
      settlePromise(rt, result, 'rejected', args[0]);
      return undefined;
    });
    promiseThen(runtime, promise, onFulfilled, onRejected);
  }
  return result;
}
function promiseAny(runtime, iterable) {
  const items = iteratorToArray(runtime, iterable);
  const result = makePromise(runtime);
  if (items.length === 0) {
    settlePromise(runtime, result, 'rejected', makeError(runtime, 'AggregateError', 'All promises were rejected'));
    return result;
  }
  const errors = new Array(items.length);
  let remaining = items.length;
  items.forEach((item, index) => {
    const promise = promiseResolveValue(runtime, item);
    const onFulfilled = makeNative(runtime, 'anyFulfilled', 1, (rt, thisArg, args) => {
      resolvePromise(rt, result, args[0]);
      return undefined;
    });
    const onRejected = makeNative(runtime, 'anyRejected', 1, (rt, thisArg, args) => {
      errors[index] = args[0];
      remaining -= 1;
      if (remaining === 0) {
        const aggregate = makeError(rt, 'AggregateError', 'All promises were rejected');
        defProp(aggregate, 'errors', makeArray(rt, errors), false);
        settlePromise(rt, result, 'rejected', aggregate);
      }
      return undefined;
    });
    promiseThen(runtime, promise, onFulfilled, onRejected);
  });
  return result;
}
function installErrors(runtime, globals) {
  runtime.errorCtors = {};
  const names = ['Error', 'TypeError', 'ReferenceError', 'SyntaxError', 'RangeError', 'EvalError', 'URIError', 'AggregateError'];
  for (const name of names) {
    const proto = name === 'Error' ? runtime.protos.error : runtime.heap.alloc('error', runtime.protos.error);
    proto.slots.errorName = name;
    proto.slots.message = '';
    defProp(proto, 'name', name, false);
    defProp(proto, 'message', '', false);
    const ctor = makeNative(runtime, name, 1, (rt, thisArg, args) => {
      return makeError(rt, name, args[0] === undefined ? '' : toStringValue(args[0], callHook(rt)), errorCause(rt, args[1]));
    }, {
      instanceKind: 'error',
      construct: (rt, thisObj, args) => {
        const err = makeError(rt, name, args[0] === undefined ? '' : toStringValue(args[0], callHook(rt)), errorCause(rt, args[1]));
        return err;
      },
    });
    ctor.slots.instanceProto = proto;
    defProp(ctor, 'prototype', proto, false);
    defProp(proto, 'constructor', ctor, false);
    if (name !== 'Error') ctor.proto = runtime.errorCtors.Error || runtime.protos.function;
    runtime.errorCtors[name] = ctor;
    globals.set(name, ctor);
  }
  defProp(runtime.protos.error, 'toString', makeNative(runtime, 'toString', 0, (rt, thisArg) => {
    if (!isPawObject(thisArg)) throw typeError('Error.prototype.toString called on incompatible receiver');
    const name = getProp(thisArg, 'name', callHook(rt), thisArg);
    const message = getProp(thisArg, 'message', callHook(rt), thisArg);
    const nameText = name === undefined ? 'Error' : toStringValue(name, callHook(rt));
    const messageText = message === undefined ? '' : toStringValue(message, callHook(rt));
    if (!nameText) return messageText;
    if (!messageText) return nameText;
    return `${nameText}: ${messageText}`;
  }));
}
function errorCause(runtime, options) {
  if (isPawObject(options) && hasProp(options, 'cause', callHook(runtime))) {
    return getProp(options, 'cause', callHook(runtime), options);
  }
  return undefined;
}
function installRegExp(runtime, globals) {
  const proto = runtime.heap.alloc('object', runtime.protos.object);
  runtime.protos.regexp = proto;
  const ctor = makeNative(runtime, 'RegExp', 2, (rt, thisArg, args) => makeRegExp(rt, args[0], args[1]), {
    instanceKind: 'regexp',
    construct: (rt, thisObj, args) => makeRegExp(rt, args[0], args[1]),
  });
  ctor.slots.instanceProto = proto;
  defProp(ctor, 'prototype', proto, false);
  defProp(proto, 'constructor', ctor, false);
  const flagGetters = {
    source: (regexp) => regexp.source,
    flags: (regexp) => regexp.flags,
    global: (regexp) => regexp.global,
    ignoreCase: (regexp) => regexp.ignoreCase,
    multiline: (regexp) => regexp.multiline,
    sticky: (regexp) => regexp.sticky,
    unicode: (regexp) => regexp.unicode,
    dotAll: (regexp) => regexp.dotAll,
  };
  for (const [name, getter] of Object.entries(flagGetters)) {
    defGetter(proto, name, makeNative(runtime, `get ${name}`, 0, (rt, thisArg) => {
      if (!isPawObject(thisArg) || thisArg.kind !== 'regexp') throw typeError('RegExp getter called on incompatible receiver');
      return getter(thisArg.slots.regexp);
    }), null, false);
  }
  defProp(proto, 'exec', makeNative(runtime, 'exec', 1, (rt, thisArg, args) => {
    if (!isPawObject(thisArg) || thisArg.kind !== 'regexp') throw typeError('RegExp.prototype.exec called on incompatible receiver');
    const regexp = thisArg.slots.regexp;
    const text = toStringValue(args[0], callHook(rt));
    regexp.lastIndex = toLength(getProp(thisArg, 'lastIndex', callHook(rt), thisArg), callHook(rt));
    const match = regexp.exec(text);
    setProp(thisArg, 'lastIndex', regexp.lastIndex, callHook(rt), thisArg);
    if (!match) return null;
    const arr = makeArray(rt, [...match]);
    defProp(arr, 'index', match.index, true);
    defProp(arr, 'input', text, true);
    return arr;
  }));
  defProp(proto, 'test', makeNative(runtime, 'test', 1, (rt, thisArg, args) => {
    if (!isPawObject(thisArg) || thisArg.kind !== 'regexp') throw typeError('RegExp.prototype.test called on incompatible receiver');
    const regexp = thisArg.slots.regexp;
    const text = toStringValue(args[0], callHook(rt));
    regexp.lastIndex = toLength(getProp(thisArg, 'lastIndex', callHook(rt), thisArg), callHook(rt));
    const result = regexp.test(text);
    setProp(thisArg, 'lastIndex', regexp.lastIndex, callHook(rt), thisArg);
    return result;
  }));
  defProp(proto, 'toString', makeNative(runtime, 'toString', 0, (rt, thisArg) => {
    if (!isPawObject(thisArg) || thisArg.kind !== 'regexp') throw typeError('RegExp.prototype.toString called on incompatible receiver');
    return String(thisArg.slots.regexp);
  }));
  globals.set('RegExp', ctor);
  return ctor;
}
function makeRegExp(runtime, pattern, flagsArg) {
  let source;
  let flags;
  if (isPawObject(pattern) && pattern.kind === 'regexp') {
    source = pattern.slots.regexp.source;
    flags = flagsArg === undefined ? pattern.slots.regexp.flags : toStringValue(flagsArg, callHook(runtime));
  } else {
    source = pattern === undefined ? '(?:)' : toStringValue(pattern, callHook(runtime));
    flags = flagsArg === undefined ? '' : toStringValue(flagsArg, callHook(runtime));
  }
  let regexp;
  try {
    regexp = new RegExp(source, flags);
  } catch (err) {
    throw hostError('SyntaxError', err.message);
  }
  const obj = runtime.heap.alloc('regexp', runtime.protos.regexp);
  obj.slots.regexp = regexp;
  defProp(obj, 'lastIndex', 0, false);
  obj.props.get('lastIndex').writable = true;
  return obj;
}
function installDate(runtime, globals) {
  const proto = runtime.heap.alloc('object', runtime.protos.object);
  runtime.protos.date = proto;
  defProp(proto, runtime.symbols.toStringTag, 'Date', false);
  const ctor = makeNative(runtime, 'Date', 7, (rt, thisArg, args) => new Date().toString(), {
    instanceKind: 'date',
    construct: (rt, thisObj, args) => {
      thisObj.proto = proto;
      thisObj.slots.time = dateTimeFromArgs(rt, args);
      return thisObj;
    },
  });
  ctor.slots.instanceProto = proto;
  defProp(ctor, 'prototype', proto, false);
  defProp(proto, 'constructor', ctor, false);
  defProp(ctor, 'now', makeNative(runtime, 'now', 0, () => Date.now()));
  defProp(ctor, 'parse', makeNative(runtime, 'parse', 1, (rt, thisArg, args) => Date.parse(toStringValue(args[0], callHook(rt)))));
  defProp(ctor, 'UTC', makeNative(runtime, 'UTC', 7, (rt, thisArg, args) => {
    const nums = args.map((arg) => toNumber(arg, callHook(rt)));
    return Date.UTC(nums[0], nums[1] || 0, nums[2] === undefined ? 1 : nums[2], nums[3] || 0, nums[4] || 0, nums[5] || 0, nums[6] || 0);
  }));
  const requireDate = (thisArg) => {
    if (!isPawObject(thisArg) || thisArg.kind !== 'date') throw typeError('Date method called on incompatible receiver');
    return new Date(thisArg.slots.time);
  };
  const getters = ['getTime', 'valueOf', 'getFullYear', 'getMonth', 'getDate', 'getDay', 'getHours', 'getMinutes', 'getSeconds', 'getMilliseconds', 'getUTCFullYear', 'getUTCMonth', 'getUTCDate', 'getUTCDay', 'getUTCHours', 'getUTCMinutes', 'getUTCSeconds', 'getTimezoneOffset'];
  for (const name of getters) {
    defProp(proto, name, makeNative(runtime, name, 0, (rt, thisArg) => requireDate(thisArg)[name]()));
  }
  const formatters = ['toISOString', 'toString', 'toDateString', 'toTimeString', 'toUTCString', 'toLocaleString', 'toLocaleDateString', 'toLocaleTimeString'];
  for (const name of formatters) {
    defProp(proto, name, makeNative(runtime, name, 0, (rt, thisArg) => {
      const date = requireDate(thisArg);
      if (Number.isNaN(date.getTime()) && name === 'toISOString') throw rangeError('Invalid time value');
      return date[name]();
    }));
  }
  defProp(proto, 'setTime', makeNative(runtime, 'setTime', 1, (rt, thisArg, args) => {
    if (!isPawObject(thisArg) || thisArg.kind !== 'date') throw typeError('Date method called on incompatible receiver');
    thisArg.slots.time = toNumber(args[0], callHook(rt));
    return thisArg.slots.time;
  }));
  defProp(proto, 'toJSON', makeNative(runtime, 'toJSON', 0, (rt, thisArg) => {
    const date = requireDate(thisArg);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }));
  globals.set('Date', ctor);
  return ctor;
}
function dateTimeFromArgs(runtime, args) {
  if (args.length === 0) return Date.now();
  if (args.length === 1) {
    if (isPawObject(args[0]) && args[0].kind === 'date') return args[0].slots.time;
    if (typeof args[0] === 'string') return Date.parse(args[0]);
    return toNumber(args[0], callHook(runtime));
  }
  const nums = args.map((arg) => toNumber(arg, callHook(runtime)));
  return new Date(nums[0], nums[1] || 0, nums[2] === undefined ? 1 : nums[2], nums[3] || 0, nums[4] || 0, nums[5] || 0, nums[6] || 0).getTime();
}
function installReflect(runtime, globals) {
  const reflect = makeObject(runtime, runtime.protos.object);
  defProp(reflect, runtime.symbols.toStringTag, 'Reflect', false);
  const methods = {
    get(rt, thisArg, args) {
      const target = requireObject(args[0], 'Reflect.get target');
      return getProp(target, normalizeKey(args[1], callHook(rt)), callHook(rt), args[2] === undefined ? target : args[2]);
    },
    set(rt, thisArg, args) {
      const target = requireObject(args[0], 'Reflect.set target');
      try {
        setProp(target, normalizeKey(args[1], callHook(rt)), args[2], callHook(rt), args[3] === undefined ? target : args[3]);
        return true;
      } catch {
        return false;
      }
    },
    has(rt, thisArg, args) {
      const target = requireObject(args[0], 'Reflect.has target');
      return hasProp(target, normalizeKey(args[1], callHook(rt)), callHook(rt));
    },
    deleteProperty(rt, thisArg, args) {
      const target = requireObject(args[0], 'Reflect.deleteProperty target');
      return deleteProp(target, normalizeKey(args[1], callHook(rt)));
    },
    ownKeys(rt, thisArg, args) {
      const target = requireObject(args[0], 'Reflect.ownKeys target');
      return makeArray(rt, ownKeys(target, false));
    },
    apply(rt, thisArg, args) {
      const target = requireCallable(args[0], 'Reflect.apply target');
      return rt.call(target, args[1], iteratorToArray(rt, args[2]), null);
    },
    construct(rt, thisArg, args) {
      const target = requireCallable(args[0], 'Reflect.construct target');
      return rt.construct(target, iteratorToArray(rt, args[1]), null);
    },
    getPrototypeOf(rt, thisArg, args) {
      const target = requireObject(args[0], 'Reflect.getPrototypeOf target');
      return target.proto === null ? null : target.proto;
    },
    setPrototypeOf(rt, thisArg, args) {
      const target = requireObject(args[0], 'Reflect.setPrototypeOf target');
      if (!isPawObject(args[1]) && args[1] !== null) throw typeError('Object prototype may only be an Object or null');
      target.proto = args[1];
      return true;
    },
    defineProperty(rt, thisArg, args) {
      const target = requireObject(args[0], 'Reflect.defineProperty target');
      try {
        defineOwn(target, normalizeKey(args[1], callHook(rt)), descriptorFromObject(rt, args[2]));
        return true;
      } catch {
        return false;
      }
    },
    isExtensible(rt, thisArg, args) {
      return requireObject(args[0], 'Reflect.isExtensible target').extensible;
    },
    preventExtensions(rt, thisArg, args) {
      requireObject(args[0], 'Reflect.preventExtensions target').extensible = false;
      return true;
    },
  };
  for (const [name, impl] of Object.entries(methods)) {
    defProp(reflect, name, makeNative(runtime, name, impl.length, impl));
  }
  globals.set('Reflect', reflect);
  return reflect;
}
function installConsole(runtime, globals) {
  const consoleObj = makeObject(runtime, runtime.protos.object);
  const write = (level) => makeNative(runtime, level, 0, (rt, thisArg, args) => {
    const text = args.map((arg) => formatValue(arg)).join(' ');
    rt.output.push(text);
    if (typeof rt.onOutput === 'function') rt.onOutput(text, level);
    return undefined;
  });
  for (const level of ['log', 'info', 'warn', 'error', 'debug']) {
    defProp(consoleObj, level, write(level), true);
  }
  defProp(consoleObj, 'assert', makeNative(runtime, 'assert', 1, (rt, thisArg, args) => {
    if (!truthy(args[0])) {
      const text = args.length > 1 ? args.slice(1).map((arg) => formatValue(arg)).join(' ') : 'Assertion failed';
      rt.output.push(`Assertion failed: ${text}`);
      if (typeof rt.onOutput === 'function') rt.onOutput(`Assertion failed: ${text}`, 'error');
    }
    return undefined;
  }), true);
  defProp(consoleObj, 'dir', makeNative(runtime, 'dir', 1, (rt, thisArg, args) => {
    const text = formatValue(args[0]);
    rt.output.push(text);
    if (typeof rt.onOutput === 'function') rt.onOutput(text, 'log');
    return undefined;
  }), true);
  const counters = new Map();
  defProp(consoleObj, 'count', makeNative(runtime, 'count', 0, (rt, thisArg, args) => {
    const label = args[0] === undefined ? 'default' : toStringValue(args[0], callHook(rt));
    const next = (counters.get(label) || 0) + 1;
    counters.set(label, next);
    rt.output.push(`${label}: ${next}`);
    return undefined;
  }), true);
  globals.set('console', consoleObj);
  return consoleObj;
}
export function createGlobals(runtime) {
  createPrototypes(runtime);
  runtime.makeObject = (proto) => makeObject(runtime, proto);
  runtime.makeArray = (elements) => makeArray(runtime, elements);
  runtime.makeError = (name, message, cause) => makeError(runtime, name, message, cause);
  runtime.makeIterator = (nextFn) => makeIterator(runtime, nextFn);
  runtime.enqueueMicrotask = (job) => enqueueMicrotask(runtime, job);
  const globals = new Map();
  installObjectPrototype(runtime);
  installFunctionPrototype(runtime);
  installErrors(runtime, globals);
  installObject(runtime, globals);
  installArray(runtime, globals);
  installString(runtime, globals);
  installNumber(runtime, globals);
  installBoolean(runtime, globals);
  installSymbol(runtime, globals);
  installMath(runtime, globals);
  installJson(runtime, globals);
  installMap(runtime, globals);
  installSet(runtime, globals);
  installWeakCollections(runtime, globals);
  installPromise(runtime, globals);
  installRegExp(runtime, globals);
  installDate(runtime, globals);
  installReflect(runtime, globals);
  installConsole(runtime, globals);
  const functionCtor = makeNative(runtime, 'Function', 1, (rt, thisArg, args) => {
    if (typeof rt.createFunctionFromSource !== 'function') {
      throw hostError('SyntaxError', 'Function constructor is not available in this engine mode');
    }
    const params = args.slice(0, -1).map((arg) => toStringValue(arg, callHook(rt))).join(',');
    const body = args.length ? toStringValue(args[args.length - 1], callHook(rt)) : '';
    return rt.createFunctionFromSource(params, body);
  }, {
    construct: (rt, thisObj, args) => {
      if (typeof rt.createFunctionFromSource !== 'function') {
        throw hostError('SyntaxError', 'Function constructor is not available in this engine mode');
      }
      const params = args.slice(0, -1).map((arg) => toStringValue(arg, callHook(rt))).join(',');
      const body = args.length ? toStringValue(args[args.length - 1], callHook(rt)) : '';
      return rt.createFunctionFromSource(params, body);
    },
  });
  functionCtor.slots.instanceProto = runtime.protos.function;
  defProp(functionCtor, 'prototype', runtime.protos.function, false);
  defProp(runtime.protos.function, 'constructor', functionCtor, false);
  globals.set('Function', functionCtor);
  globals.set('undefined', undefined);
  globals.set('NaN', NaN);
  globals.set('Infinity', Infinity);
  globals.set('parseInt', makeNative(runtime, 'parseInt', 2, (rt, thisArg, args) => parseIntValue(rt, args[0], args[1])));
  globals.set('parseFloat', makeNative(runtime, 'parseFloat', 1, (rt, thisArg, args) => parseFloatValue(rt, args[0])));
  globals.set('isNaN', makeNative(runtime, 'isNaN', 1, (rt, thisArg, args) => Number.isNaN(toNumber(args[0], callHook(rt)))));
  globals.set('isFinite', makeNative(runtime, 'isFinite', 1, (rt, thisArg, args) => Number.isFinite(toNumber(args[0], callHook(rt)))));
  globals.set('encodeURIComponent', makeNative(runtime, 'encodeURIComponent', 1, (rt, thisArg, args) => {
    try {
      return encodeURIComponent(toStringValue(args[0], callHook(rt)));
    } catch (err) {
      throw hostError('URIError', err.message);
    }
  }));
  globals.set('decodeURIComponent', makeNative(runtime, 'decodeURIComponent', 1, (rt, thisArg, args) => {
    try {
      return decodeURIComponent(toStringValue(args[0], callHook(rt)));
    } catch (err) {
      throw hostError('URIError', err.message);
    }
  }));
  globals.set('encodeURI', makeNative(runtime, 'encodeURI', 1, (rt, thisArg, args) => encodeURI(toStringValue(args[0], callHook(rt)))));
  globals.set('decodeURI', makeNative(runtime, 'decodeURI', 1, (rt, thisArg, args) => decodeURI(toStringValue(args[0], callHook(rt)))));
  globals.set('queueMicrotask', makeNative(runtime, 'queueMicrotask', 1, (rt, thisArg, args) => {
    const fn = requireCallable(args[0], 'queueMicrotask callback');
    enqueueMicrotask(rt, () => rt.call(fn, undefined, [], null));
    return undefined;
  }));
  globals.set('setTimeout', makeNative(runtime, 'setTimeout', 2, (rt, thisArg, args) => {
    const fn = requireCallable(args[0], 'setTimeout callback');
    return scheduleTimer(rt, fn, toNumber(args[1], callHook(rt)), args.slice(2), false);
  }));
  globals.set('clearTimeout', makeNative(runtime, 'clearTimeout', 1, (rt, thisArg, args) => {
    clearTimer(rt, args[0]);
    return undefined;
  }));
  globals.set('setInterval', makeNative(runtime, 'setInterval', 2, (rt, thisArg, args) => {
    const fn = requireCallable(args[0], 'setInterval callback');
    return scheduleTimer(rt, fn, toNumber(args[1], callHook(rt)), args.slice(2), true);
  }));
  globals.set('clearInterval', makeNative(runtime, 'clearInterval', 1, (rt, thisArg, args) => {
    clearTimer(rt, args[0]);
    return undefined;
  }));
  globals.set('print', makeNative(runtime, 'print', 0, (rt, thisArg, args) => {
    const text = args.map((arg) => formatValue(arg)).join(' ');
    rt.output.push(text);
    if (typeof rt.onOutput === 'function') rt.onOutput(text, 'log');
    return undefined;
  }));
  globals.set('eval', makeNative(runtime, 'eval', 1, (rt, thisArg, args) => {
    if (typeof args[0] !== 'string') return args[0];
    if (typeof rt.evalSource !== 'function') throw hostError('SyntaxError', 'eval is not available in this engine mode');
    return rt.evalSource(args[0]);
  }));
  const globalThisObj = makeObject(runtime, runtime.protos.object);
  runtime.globalThisObject = globalThisObj;
  globals.set('globalThis', globalThisObj);
  for (const [name, value] of globals) defProp(globalThisObj, name, value, true);
  return globals;
}
export { typeName };
