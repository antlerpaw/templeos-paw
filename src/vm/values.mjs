import { PawError } from "../pawlang/lexer.mjs";
import { native, isNative } from "../pawlang/stdlib.mjs";
export { PawError, isNative };
export const MISSING = Symbol("pawlang.missing");
export function isMissing(value) {
  return value === MISSING;
}
export function isClosure(value) {
  return !!value && typeof value === "object" && value.__pawClosure === true;
}
export function isUpvalue(value) {
  return !!value && typeof value === "object" && value.__pawUpvalue === true;
}
export function isCallable(value) {
  return isClosure(value) || isNative(value);
}
export function isHeapValue(value) {
  return Array.isArray(value) || (!!value && typeof value === "object");
}
export function heapKind(value) {
  if (Array.isArray(value)) return "array";
  if (isClosure(value)) return "closure";
  if (isUpvalue(value)) return "upvalue";
  if (isNative(value)) return "native";
  if (value && typeof value === "object") return "object";
  return "value";
}
export function typeName(value) {
  if (value === null || value === undefined || value === MISSING) return "none";
  if (Array.isArray(value)) return "array";
  if (isCallable(value)) return "fn";
  return typeof value;
}
export function truthy(value) {
  if (value === false || value === null || value === undefined || value === MISSING) return false;
  if (value === 0 || value === "") return false;
  if (typeof value === "number" && Number.isNaN(value)) return false;
  return true;
}
export function formatValue(value, seen = new Set()) {
  if (value === null || value === undefined || value === MISSING) return "none";
  if (typeof value === "string") return value;
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return Object.is(value, -0) ? "0" : String(value);
  if (isClosure(value)) return `<fn ${value.proto?.name || "anonymous"}>`;
  if (isNative(value)) return `<fn ${value.name || "anonymous"}>`;
  if (isUpvalue(value)) return formatValue(upvalueGet(value), seen);
  if (Array.isArray(value)) {
    if (seen.has(value)) return "[...]";
    seen.add(value);
    const text = "[" + value.map((item) => formatValue(item, seen)).join(", ") + "]";
    seen.delete(value);
    return text;
  }
  if (typeof value === "object") {
    if (seen.has(value)) return "{...}";
    seen.add(value);
    const entries = Object.entries(value).map(([key, item]) => `${key}: ${formatValue(item, seen)}`);
    seen.delete(value);
    return "{" + entries.join(", ") + "}";
  }
  return String(value);
}
export function valueSummary(value, maxLength = 80) {
  const text = formatValue(value);
  if (text.length <= maxLength) return text;
  return text.slice(0, Math.max(0, maxLength - 3)) + "...";
}
export function deepEqual(a, b, seen = new Map()) {
  if (a === b) return true;
  if (typeof a === "number" && typeof b === "number" && Number.isNaN(a) && Number.isNaN(b)) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  if (isCallable(a) || isCallable(b) || isUpvalue(a) || isUpvalue(b)) return false;
  let partners = seen.get(a);
  if (partners && partners.has(b)) return true;
  if (!partners) {
    partners = new Set();
    seen.set(a, partners);
  }
  partners.add(b);
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((item, index) => deepEqual(item, b[index], seen));
  }
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  return keysA.every((key) => Object.prototype.hasOwnProperty.call(b, key) && deepEqual(a[key], b[key], seen));
}
export function compareValues(op, left, right, line) {
  const numeric = typeof left === "number" && typeof right === "number";
  const textual = typeof left === "string" && typeof right === "string";
  if (!numeric && !textual) {
    throw new PawError(`cannot compare ${typeName(left)} with ${typeName(right)} using '${op}'`, line);
  }
  if (op === "<") return left < right;
  if (op === ">") return left > right;
  if (op === "<=") return left <= right;
  if (op === ">=") return left >= right;
  throw new PawError(`unknown comparison '${op}'`, line);
}
export function containsValue(container, item, line) {
  if (Array.isArray(container)) return container.some((value) => deepEqual(value, item));
  if (typeof container === "string") return container.includes(String(item));
  if (container && typeof container === "object") return String(item) in container;
  throw new PawError(`'in' needs an array, string or object on the right, got ${typeName(container)}`, line);
}
function needNumbers(op, left, right, line) {
  if (typeof left !== "number" || typeof right !== "number") {
    throw new PawError(`'${op}' needs numbers, got ${typeName(left)} and ${typeName(right)}`, line);
  }
}
export function arith(op, left, right, line) {
  if (op === "+") {
    if (typeof left === "string" || typeof right === "string") {
      return formatValue(left) + formatValue(right);
    }
    if (Array.isArray(left) && Array.isArray(right)) {
      const tuple = left.length === right.length && left.length > 0
        && left.every((item) => typeof item === "number")
        && right.every((item) => typeof item === "number");
      if (tuple) return left.map((item, index) => item + right[index]);
      return [...left, ...right];
    }
  }
  if (op === "*" && typeof left === "string" && typeof right === "number") {
    return left.repeat(Math.max(0, Math.floor(right)));
  }
  if (op === "*" && typeof left === "number" && typeof right === "string") {
    return right.repeat(Math.max(0, Math.floor(left)));
  }
  needNumbers(op, left, right, line);
  switch (op) {
    case "+": return left + right;
    case "-": return left - right;
    case "*": return left * right;
    case "/":
      if (right === 0) throw new PawError("division by zero", line);
      return left / right;
    case "%":
      if (right === 0) throw new PawError("modulo by zero", line);
      return left % right;
    case "<<": return left << right;
    case ">>": return left >> right;
    case "&": return left & right;
    case "|": return left | right;
    case "^": return left ^ right;
    default: throw new PawError(`unknown operator '${op}'`, line);
  }
}
export function negateValue(value, line) {
  if (typeof value === "number") return value === 0 ? 0 : -value;
  if (Array.isArray(value) && value.every((item) => typeof item === "number")) {
    return value.map((item) => (item === 0 ? 0 : -item));
  }
  throw new PawError(`unary - needs a number, got ${typeName(value)}`, line);
}
export function rangeValues(lo, hi, inclusive, line) {
  if (typeof lo !== "number" || typeof hi !== "number") {
    throw new PawError("range bounds must be numbers", line);
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) {
    throw new PawError("range bounds must be finite", line);
  }
  const out = [];
  const end = inclusive ? hi : hi - Math.sign(hi - lo || 1);
  const direction = lo <= end ? 1 : -1;
  for (let i = lo; direction > 0 ? i <= end : i >= end; i += direction) {
    out.push(i);
    if (out.length > 1_000_000) throw new PawError("range too large", line);
  }
  return out;
}
export function toIterable(value, line) {
  if (Array.isArray(value)) return [...value];
  if (typeof value === "string") return [...value];
  if (value && typeof value === "object" && !isCallable(value)) return Object.keys(value);
  throw new PawError(`for-in needs an array, string or object, got ${typeName(value)}`, line);
}
export function lengthOf(value, line) {
  if (Array.isArray(value) || typeof value === "string") return value.length;
  if (value && typeof value === "object") return Object.keys(value).length;
  throw new PawError(`len expects a string, array or object, got ${typeName(value)}`, line);
}
export function getIndex(object, index, line) {
  if (object === null || object === undefined) throw new PawError("cannot index none", line);
  if (Array.isArray(object) || typeof object === "string") {
    if (typeof index !== "number") {
      if (index === "len" || index === "length") return object.length;
      throw new PawError(`${typeName(object)} index must be a number, got ${typeName(index)}`, line);
    }
    const at = index < 0 ? object.length + index : index;
    return at >= 0 && at < object.length ? object[at] : null;
  }
  if (typeof object === "object") return object[String(index)] ?? null;
  throw new PawError(`cannot index ${typeName(object)}`, line);
}
export function setIndex(object, index, value, line) {
  if (Array.isArray(object)) {
    if (typeof index !== "number" || index < 0 || !Number.isInteger(index)) {
      throw new PawError(`array index must be a non-negative number, got ${formatValue(index)}`, line);
    }
    while (object.length < index) object.push(null);
    object[index] = value;
    return value;
  }
  if (object && typeof object === "object" && !isCallable(object)) {
    object[String(index)] = value;
    return value;
  }
  throw new PawError(`cannot assign into ${typeName(object)}`, line);
}
export function setMember(object, name, value, line) {
  if (!object || typeof object !== "object" || isCallable(object)) {
    throw new PawError(`cannot set '.${name}' on ${typeName(object)}`, line);
  }
  if (Array.isArray(object) && (name === "len" || name === "length")) {
    if (typeof value !== "number" || value < 0) {
      throw new PawError(`array length must be a non-negative number, got ${formatValue(value)}`, line);
    }
    object.length = Math.floor(value);
    return value;
  }
  object[name] = value;
  return value;
}
function callBack(host, fn, args, line) {
  if (!host || typeof host.callValue !== "function") {
    throw new PawError("callback methods need a running VM", line);
  }
  const trimmed = isClosure(fn) ? args.slice(0, fn.proto.arity) : args;
  return host.callValue(fn, trimmed, {});
}
export function collectionMethod(object, name, line) {
  const isArray = Array.isArray(object);
  const bad = () => {
    throw new PawError(`${typeName(object)} has no method '.${name}'`, line);
  };
  switch (name) {
    case "push": case "push_back":
      if (isArray) return native(name, [], (args) => object.push(...args));
      return bad();
    case "pop": case "pop_back":
      if (isArray) return native(name, [], () => (object.length ? object.pop() : null));
      return bad();
    case "push_front": case "unshift":
      if (isArray) return native(name, [], (args) => object.unshift(...args));
      return bad();
    case "pop_front": case "shift":
      if (isArray) return native(name, [], () => (object.length ? object.shift() : null));
      return bad();
    case "join":
      if (isArray) {
        return native("join", ["sep"], ([sep]) =>
          object.map((item) => formatValue(item)).join(sep === undefined ? "" : String(sep)));
      }
      return bad();
    case "includes": case "contains":
      return native(name, ["x"], ([x]) =>
        isArray ? object.some((item) => deepEqual(item, x)) : object.includes(String(x)));
    case "index_of": case "indexOf":
      return native(name, ["x"], ([x]) =>
        isArray ? object.findIndex((item) => deepEqual(item, x)) : object.indexOf(String(x)));
    case "slice":
      return native("slice", ["a", "b"], ([a, b]) => object.slice(a, b));
    case "reverse":
      if (isArray) return native("reverse", [], () => object.reverse());
      return bad();
    case "sort":
      if (isArray) {
        return native("sort", [], () => object.sort((a, b) => {
          if (typeof a === "number" && typeof b === "number") return a - b;
          return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0;
        }));
      }
      return bad();
    case "map":
      if (isArray) return native("map", ["fn"], ([fn], named, host) =>
        object.map((item, index) => callBack(host, fn, [item, index], line)));
      return bad();
    case "filter":
      if (isArray) return native("filter", ["fn"], ([fn], named, host) =>
        object.filter((item, index) => truthy(callBack(host, fn, [item, index], line))));
      return bad();
    case "reduce":
      if (isArray) {
        return native("reduce", ["fn", "init"], (args, named, host) => {
          const fn = args[0];
          let acc = args.length > 1 ? args[1] : null;
          const start = args.length > 1 ? 0 : 1;
          if (args.length <= 1) acc = object.length ? object[0] : null;
          for (let i = start; i < object.length; i++) {
            acc = callBack(host, fn, [acc, object[i], i], line);
          }
          return acc;
        });
      }
      return bad();
    case "find":
      if (isArray) return native("find", ["fn"], ([fn], named, host) => {
        for (let i = 0; i < object.length; i++) {
          if (truthy(callBack(host, fn, [object[i], i], line))) return object[i];
        }
        return null;
      });
      return bad();
    case "some": case "any":
      if (isArray) return native(name, ["fn"], ([fn], named, host) =>
        object.some((item, index) => truthy(callBack(host, fn, [item, index], line))));
      return bad();
    case "every": case "all":
      if (isArray) return native(name, ["fn"], ([fn], named, host) =>
        object.every((item, index) => truthy(callBack(host, fn, [item, index], line))));
      return bad();
    case "for_each": case "each":
      if (isArray) return native(name, ["fn"], ([fn], named, host) => {
        object.forEach((item, index) => callBack(host, fn, [item, index], line));
        return null;
      });
      return bad();
    case "upper":
      if (!isArray) return native("upper", [], () => object.toUpperCase());
      return bad();
    case "lower":
      if (!isArray) return native("lower", [], () => object.toLowerCase());
      return bad();
    case "trim":
      if (!isArray) return native("trim", [], () => object.trim());
      return bad();
    case "split":
      if (!isArray) {
        return native("split", ["sep"], ([sep]) =>
          sep === undefined ? object.split(/\s+/).filter(Boolean) : object.split(String(sep)));
      }
      return bad();
    case "starts_with":
      if (!isArray) return native(name, ["prefix"], ([prefix]) => object.startsWith(String(prefix)));
      return bad();
    case "ends_with":
      if (!isArray) return native(name, ["suffix"], ([suffix]) => object.endsWith(String(suffix)));
      return bad();
    case "replace":
      if (!isArray) return native(name, ["from", "to"], ([from, to]) =>
        object.split(String(from)).join(String(to ?? "")));
      return bad();
    default:
      return null;
  }
}
export function getMember(object, name, line) {
  if (object === null || object === undefined) {
    throw new PawError(`cannot read '.${name}' of none`, line);
  }
  if (Array.isArray(object) || typeof object === "string") {
    if (name === "len" || name === "length") return object.length;
    if (name === "first") return object.length ? object[0] : null;
    if (name === "last") return object.length ? object[object.length - 1] : null;
    if (name === "empty" || name === "is_empty") return object.length === 0;
    const method = collectionMethod(object, name, line);
    if (method) return method;
    throw new PawError(`${typeName(object)} has no member '.${name}'`, line);
  }
  if (typeof object === "object") {
    if (name in object) return object[name] ?? null;
    if (name === "len" || name === "length") return Object.keys(object).length;
    if (name === "keys") return native("keys", [], () => Object.keys(object));
    if (name === "values") return native("values", [], () => Object.values(object));
    if (name === "has") return native("has", ["key"], ([key]) =>
      Object.prototype.hasOwnProperty.call(object, String(key)));
    return null;
  }
  throw new PawError(`${typeName(object)} has no member '.${name}'`, line);
}
export function tagOf(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  return value.cmd ?? value.type ?? value.tag;
}
export function tagPayload(value, index) {
  const payload = value && typeof value === "object" ? value.arg ?? value.value ?? value : value;
  if (Array.isArray(payload)) return payload[index] ?? null;
  return index === 0 ? payload : null;
}
export function upvalueGet(upvalue) {
  if (upvalue.isClosed) return upvalue.closedValue;
  return upvalue.stack[upvalue.stackIndex];
}
export function upvalueSet(upvalue, value) {
  if (upvalue.isClosed) upvalue.closedValue = value;
  else upvalue.stack[upvalue.stackIndex] = value;
  return value;
}
export function makeUpvalue(stack, stackIndex) {
  return { __pawUpvalue: true, stack, stackIndex, isClosed: false, closedValue: null };
}
export function closeUpvalue(upvalue) {
  if (upvalue.isClosed) return upvalue;
  upvalue.closedValue = upvalue.stack[upvalue.stackIndex];
  upvalue.isClosed = true;
  upvalue.stack = null;
  upvalue.stackIndex = -1;
  return upvalue;
}
export function makeClosure(proto, upvalues) {
  return { __pawClosure: true, proto, upvalues };
}
export function estimateBytes(value) {
  if (Array.isArray(value)) return 40 + value.length * 8;
  if (isClosure(value)) return 48 + value.upvalues.length * 8;
  if (isUpvalue(value)) return 40;
  if (isNative(value)) return 56;
  if (value && typeof value === "object") return 40 + Object.keys(value).length * 24;
  if (typeof value === "string") return 24 + value.length * 2;
  return 8;
}
export function childValues(value) {
  const out = [];
  if (Array.isArray(value)) {
    for (const item of value) out.push(item);
    return out;
  }
  if (isClosure(value)) {
    for (const upvalue of value.upvalues) out.push(upvalue);
    if (value.proto) {
      for (const constant of value.proto.constants) out.push(constant);
    }
    return out;
  }
  if (isUpvalue(value)) {
    out.push(upvalueGet(value));
    return out;
  }
  if (isNative(value)) {
    for (const [key, item] of Object.entries(value)) {
      if (key !== "fn" && key !== "params") out.push(item);
    }
    return out;
  }
  if (value && typeof value === "object") {
    for (const item of Object.values(value)) out.push(item);
    return out;
  }
  return out;
}
export function cloneForInspect(value, seen = new Map()) {
  if (!value || typeof value !== "object") return value === MISSING ? null : value;
  if (isCallable(value)) return formatValue(value);
  if (isUpvalue(value)) return cloneForInspect(upvalueGet(value), seen);
  if (seen.has(value)) return "[cycle]";
  if (Array.isArray(value)) {
    const copy = [];
    seen.set(value, copy);
    for (const item of value) copy.push(cloneForInspect(item, seen));
    return copy;
  }
  const copy = {};
  seen.set(value, copy);
  for (const [key, item] of Object.entries(value)) copy[key] = cloneForInspect(item, seen);
  return copy;
}
export function unwrapForHost(value, seen = new Map()) {
  if (!value || typeof value !== "object") return value === MISSING ? null : value;
  if (isClosure(value)) return value;
  if (isUpvalue(value)) return unwrapForHost(upvalueGet(value), seen);
  if (seen.has(value)) return seen.get(value);
  if (Array.isArray(value)) {
    const copy = [];
    seen.set(value, copy);
    for (const item of value) copy.push(unwrapForHost(item, seen));
    return copy;
  }
  if (isNative(value)) return value;
  const copy = {};
  seen.set(value, copy);
  for (const [key, item] of Object.entries(value)) copy[key] = unwrapForHost(item, seen);
  return copy;
}
