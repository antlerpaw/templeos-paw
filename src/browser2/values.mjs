import { typeError } from './errors.mjs';
export class PawObject {
  constructor(id, kind = 'object', proto = null) {
    this.id = id;
    this.kind = kind;
    this.proto = proto;
    this.props = new Map();
    this.elements = kind === 'array' ? [] : null;
    this.slots = {};
    this.marked = false;
    this.frozen = false;
    this.sealed = false;
    this.extensible = true;
  }
  get isPawObject() {
    return true;
  }
}
export function isPawObject(value) {
  return value instanceof PawObject;
}
export function isCallable(value) {
  return isPawObject(value) && value.kind === 'function';
}
export function isArrayValue(value) {
  return isPawObject(value) && value.kind === 'array';
}
export function isSymbolValue(value) {
  return isPawObject(value) && value.kind === 'symbol';
}
export function typeName(value) {
  if (value === undefined) return 'undefined';
  if (value === null) return 'object';
  if (typeof value === 'boolean') return 'boolean';
  if (typeof value === 'number') return 'number';
  if (typeof value === 'string') return 'string';
  if (isSymbolValue(value)) return 'symbol';
  if (isCallable(value)) return 'function';
  return 'object';
}
export function truthy(value) {
  if (value === undefined || value === null || value === false) return false;
  if (typeof value === 'number') return value !== 0 && !Number.isNaN(value);
  if (typeof value === 'string') return value.length > 0;
  return true;
}
export function toBoolean(value) {
  return truthy(value);
}
export function arrayIndex(key) {
  if (typeof key === 'number') {
    if (Number.isInteger(key) && key >= 0 && key < 4294967295) return key;
    return null;
  }
  if (typeof key !== 'string' || key === '') return null;
  if (!/^(0|[1-9][0-9]*)$/.test(key)) return null;
  const num = Number(key);
  if (num >= 4294967295) return null;
  return num;
}
export function normalizeKey(key, call = null) {
  if (isSymbolValue(key)) return key;
  if (typeof key === 'string') return key;
  if (typeof key === 'number') return String(key);
  if (typeof key === 'boolean') return String(key);
  if (key === null) return 'null';
  if (key === undefined) return 'undefined';
  return toStringValue(toPrimitive(key, 'string', call), call);
}
export function toPrimitive(value, hint = 'default', call = null) {
  if (!isPawObject(value)) return value;
  if (isSymbolValue(value)) return value;
  const order = hint === 'string' ? ['toString', 'valueOf'] : ['valueOf', 'toString'];
  for (const name of order) {
    const method = getProp(value, name, call, value);
    if (isCallable(method)) {
      const result = call ? call(method, value, []) : undefined;
      if (!isPawObject(result) || isSymbolValue(result)) return result;
    }
  }
  if (value.kind === 'array') return arrayJoinPrimitive(value, call);
  if (value.slots && 'primitive' in value.slots) return value.slots.primitive;
  return '[object Object]';
}
function arrayJoinPrimitive(arr, call) {
  const parts = [];
  for (let i = 0; i < arr.elements.length; i += 1) {
    const el = arr.elements[i];
    if (el === null || el === undefined) parts.push('');
    else parts.push(toStringValue(el, call));
  }
  return parts.join(',');
}
export function toNumber(value, call = null) {
  if (typeof value === 'number') return value;
  if (value === undefined) return NaN;
  if (value === null) return 0;
  if (value === true) return 1;
  if (value === false) return 0;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed === '') return 0;
    return Number(trimmed);
  }
  if (isSymbolValue(value)) throw typeError('Cannot convert a Symbol value to a number');
  return toNumber(toPrimitive(value, 'number', call), call);
}
export function toStringValue(value, call = null) {
  if (typeof value === 'string') return value;
  if (value === undefined) return 'undefined';
  if (value === null) return 'null';
  if (value === true) return 'true';
  if (value === false) return 'false';
  if (typeof value === 'number') return numberToString(value);
  if (isSymbolValue(value)) throw typeError('Cannot convert a Symbol value to a string');
  return toStringValue(toPrimitive(value, 'string', call), call);
}
export function numberToString(value) {
  if (Number.isNaN(value)) return 'NaN';
  if (value === Infinity) return 'Infinity';
  if (value === -Infinity) return '-Infinity';
  if (Object.is(value, -0)) return '0';
  return String(value);
}
export function toIntegerOrInfinity(value, call = null) {
  const num = toNumber(value, call);
  if (Number.isNaN(num)) return 0;
  if (num === Infinity || num === -Infinity) return num;
  return Math.trunc(num);
}
export function toLength(value, call = null) {
  const len = toIntegerOrInfinity(value, call);
  if (len <= 0) return 0;
  return Math.min(len, 9007199254740991);
}
export function strictEqual(a, b) {
  if (typeof a === 'number' && typeof b === 'number') {
    if (Number.isNaN(a) || Number.isNaN(b)) return false;
    return a === b;
  }
  return a === b;
}
export function sameValue(a, b) {
  if (typeof a === 'number' && typeof b === 'number') {
    if (Number.isNaN(a) && Number.isNaN(b)) return true;
    if (a === 0 && b === 0) return 1 / a === 1 / b;
  }
  return a === b;
}
export function sameValueZero(a, b) {
  if (typeof a === 'number' && typeof b === 'number' && Number.isNaN(a) && Number.isNaN(b)) return true;
  return a === b;
}
export function looseEqual(a, b, call = null) {
  if (strictEqual(a, b)) return true;
  const aNullish = a === null || a === undefined;
  const bNullish = b === null || b === undefined;
  if (aNullish || bNullish) return aNullish && bNullish;
  if (typeof a === 'boolean') return looseEqual(toNumber(a), b, call);
  if (typeof b === 'boolean') return looseEqual(a, toNumber(b), call);
  if (typeof a === 'number' && typeof b === 'string') return a === toNumber(b);
  if (typeof a === 'string' && typeof b === 'number') return toNumber(a) === b;
  if (isPawObject(a) && !isPawObject(b)) return looseEqual(toPrimitive(a, 'default', call), b, call);
  if (!isPawObject(a) && isPawObject(b)) return looseEqual(a, toPrimitive(b, 'default', call), call);
  return false;
}
export function dataDescriptor(value, enumerable = true) {
  return { value, writable: true, enumerable, configurable: true, accessor: false };
}
export function accessorDescriptor(get, set, enumerable = true) {
  return { get: get || undefined, set: set || undefined, enumerable, configurable: true, accessor: true };
}
export function getOwnDescriptor(obj, key) {
  const normalized = normalizeKey(key);
  if (obj.kind === 'array') {
    if (normalized === 'length') {
      return { value: obj.elements.length, writable: true, enumerable: false, configurable: false, accessor: false };
    }
    const index = arrayIndex(normalized);
    if (index !== null && index < obj.elements.length && index in obj.elements) {
      return dataDescriptor(obj.elements[index], true);
    }
  }
  if (obj.kind === 'string' && typeof obj.slots.primitive === 'string') {
    const text = obj.slots.primitive;
    if (normalized === 'length') return { value: text.length, writable: false, enumerable: false, configurable: false, accessor: false };
    const index = arrayIndex(normalized);
    if (index !== null && index < text.length) {
      return { value: text[index], writable: false, enumerable: true, configurable: false, accessor: false };
    }
  }
  return obj.props.get(normalized) || null;
}
export function hasOwn(obj, key) {
  return getOwnDescriptor(obj, key) !== null;
}
export function getProp(obj, key, call = null, receiver = undefined) {
  const normalized = normalizeKey(key, call);
  const recv = receiver === undefined ? obj : receiver;
  let current = obj;
  while (current) {
    const desc = getOwnDescriptor(current, normalized);
    if (desc) {
      if (desc.accessor) {
        if (!desc.get) return undefined;
        if (!call) throw typeError('getter requires a call hook');
        return call(desc.get, recv, []);
      }
      return desc.value;
    }
    current = current.proto;
  }
  return undefined;
}
export function hasProp(obj, key, call = null) {
  const normalized = normalizeKey(key, call);
  let current = obj;
  while (current) {
    if (getOwnDescriptor(current, normalized)) return true;
    current = current.proto;
  }
  return false;
}
export function findDescriptorOwner(obj, key) {
  const normalized = normalizeKey(key);
  let current = obj;
  while (current) {
    const desc = getOwnDescriptor(current, normalized);
    if (desc) return { owner: current, desc };
    current = current.proto;
  }
  return null;
}
export function setProp(obj, key, value, call = null, receiver = undefined) {
  const normalized = normalizeKey(key, call);
  const recv = receiver === undefined ? obj : receiver;
  const found = findDescriptorOwner(obj, normalized);
  if (found && found.desc.accessor) {
    if (!found.desc.set) throw typeError(`Cannot set property ${String(normalized)} of object which has only a getter`);
    if (!call) throw typeError('setter requires a call hook');
    call(found.desc.set, recv, [value]);
    return value;
  }
  if (recv.kind === 'array') {
    if (normalized === 'length') {
      const len = toLength(value, call);
      if (len !== toNumber(value, call)) throw typeError('Invalid array length');
      recv.elements.length = len;
      return value;
    }
    const index = arrayIndex(normalized);
    if (index !== null) {
      if (recv.frozen) throw typeError(`Cannot assign to read only property '${normalized}'`);
      recv.elements[index] = value;
      return value;
    }
  }
  const own = recv.props.get(normalized);
  if (own && !own.accessor) {
    if (!own.writable) throw typeError(`Cannot assign to read only property '${String(normalized)}'`);
    own.value = value;
    return value;
  }
  if (found && !found.desc.accessor && !found.desc.writable) {
    throw typeError(`Cannot assign to read only property '${String(normalized)}'`);
  }
  if (!recv.extensible || recv.frozen) {
    throw typeError(`Cannot add property ${String(normalized)}, object is not extensible`);
  }
  recv.props.set(normalized, dataDescriptor(value, true));
  return value;
}
export function defineOwn(obj, key, descriptor) {
  const normalized = normalizeKey(key);
  if (obj.kind === 'array') {
    const index = arrayIndex(normalized);
    if (index !== null && descriptor && !descriptor.accessor && 'value' in descriptor) {
      obj.elements[index] = descriptor.value;
      return obj;
    }
    if (normalized === 'length' && descriptor && 'value' in descriptor) {
      obj.elements.length = toLength(descriptor.value);
      return obj;
    }
  }
  const existing = obj.props.get(normalized);
  if (existing && !existing.configurable) {
    if (descriptor.accessor !== existing.accessor) throw typeError(`Cannot redefine property: ${String(normalized)}`);
  }
  if (!existing && !obj.extensible) throw typeError(`Cannot define property ${String(normalized)}, object is not extensible`);
  const base = existing || { enumerable: false, configurable: false, writable: false, accessor: false, value: undefined };
  const merged = { ...base, ...descriptor };
  obj.props.set(normalized, merged);
  return obj;
}
export function deleteProp(obj, key) {
  const normalized = normalizeKey(key);
  if (obj.kind === 'array') {
    const index = arrayIndex(normalized);
    if (index !== null && index < obj.elements.length) {
      delete obj.elements[index];
      return true;
    }
    if (normalized === 'length') return false;
  }
  const desc = obj.props.get(normalized);
  if (!desc) return true;
  if (!desc.configurable) return false;
  obj.props.delete(normalized);
  return true;
}
export function ownKeys(obj, enumerableOnly = false) {
  const keys = [];
  const seen = new Set();
  const push = (key, enumerable) => {
    if (seen.has(key)) return;
    if (enumerableOnly && !enumerable) return;
    seen.add(key);
    keys.push(key);
  };
  if (obj.kind === 'array') {
    for (let i = 0; i < obj.elements.length; i += 1) {
      if (i in obj.elements) push(String(i), true);
    }
  }
  if (obj.kind === 'string' && typeof obj.slots.primitive === 'string') {
    for (let i = 0; i < obj.slots.primitive.length; i += 1) push(String(i), true);
  }
  const indexKeys = [];
  const stringKeys = [];
  const symbolKeys = [];
  for (const [key, desc] of obj.props) {
    if (isSymbolValue(key)) symbolKeys.push([key, desc.enumerable]);
    else if (arrayIndex(key) !== null) indexKeys.push([key, desc.enumerable]);
    else stringKeys.push([key, desc.enumerable]);
  }
  indexKeys.sort((a, b) => Number(a[0]) - Number(b[0]));
  for (const [key, enumerable] of indexKeys) push(key, enumerable);
  for (const [key, enumerable] of stringKeys) push(key, enumerable);
  for (const [key, enumerable] of symbolKeys) push(key, enumerable);
  return keys;
}
export function enumerableKeysDeep(obj, call = null) {
  const keys = [];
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
  return keys;
}
export function isInstanceOf(value, ctor, call = null) {
  if (!isCallable(ctor)) throw typeError('Right-hand side of instanceof is not callable');
  if (!isPawObject(value)) return false;
  const targetProto = getProp(ctor, 'prototype', call, ctor);
  if (!isPawObject(targetProto)) throw typeError('Function has non-object prototype in instanceof check');
  let current = value.proto;
  while (current) {
    if (current === targetProto) return true;
    current = current.proto;
  }
  return false;
}
export function formatValue(value, depth = 0, seen = new Set()) {
  if (value === undefined) return 'undefined';
  if (value === null) return 'null';
  if (typeof value === 'string') return depth === 0 ? value : JSON.stringify(value);
  if (typeof value === 'number' || typeof value === 'boolean') return numberOrBool(value);
  if (isSymbolValue(value)) return `Symbol(${value.slots.description || ''})`;
  if (!isPawObject(value)) return String(value);
  if (seen.has(value)) return '[Circular]';
  if (value.kind === 'function') {
    const name = value.slots.name || 'anonymous';
    return value.slots.isClass ? `[class ${name}]` : `[Function: ${name}]`;
  }
  if (value.kind === 'error') {
    const name = value.slots.errorName || 'Error';
    const message = value.slots.message || '';
    return message ? `${name}: ${message}` : name;
  }
  if (value.kind === 'promise') return `Promise { <${value.slots.state || 'pending'}> }`;
  if (value.kind === 'map') return `Map(${value.slots.entries ? value.slots.entries.size : 0})`;
  if (value.kind === 'set') return `Set(${value.slots.entries ? value.slots.entries.size : 0})`;
  if (value.kind === 'date') return new Date(value.slots.time).toISOString();
  if (value.kind === 'regexp') return String(value.slots.regexp);
  if (depth > 4) return value.kind === 'array' ? '[Array]' : '[Object]';
  seen.add(value);
  let out;
  if (value.kind === 'array') {
    const parts = [];
    for (let i = 0; i < value.elements.length; i += 1) {
      parts.push(i in value.elements ? formatValue(value.elements[i], depth + 1, seen) : '<empty>');
    }
    out = parts.length ? `[ ${parts.join(', ')} ]` : '[]';
  } else {
    const parts = [];
    for (const key of ownKeys(value, true)) {
      const label = isSymbolValue(key) ? `[Symbol(${key.slots.description || ''})]` : key;
      let item;
      try {
        item = formatValue(getProp(value, key, null, value), depth + 1, seen);
      } catch {
        item = '<getter>';
      }
      parts.push(`${label}: ${item}`);
    }
    out = parts.length ? `{ ${parts.join(', ')} }` : '{}';
  }
  seen.delete(value);
  return out;
}
function numberOrBool(value) {
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  return numberToString(value);
}
export function describeValue(value) {
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';
  if (isPawObject(value)) {
    if (value.kind === 'array') return 'array';
    if (value.kind === 'function') return `function ${value.slots.name || ''}`.trim();
    return value.kind;
  }
  return typeof value;
}
