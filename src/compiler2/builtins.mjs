import { PawRuntimeError } from "./errors.mjs";
import {
  PawClass,
  PawInstance,
  PawTask,
  objectKeysOf,
  pawToString,
  pawTypeOf,
  rejectedTask,
  resolvedTask,
  taskAll,
  taskAllSettled,
  taskRace,
} from "./runtime.mjs";
export function createBuiltins(context) {
  const { scheduler, output, errorClasses, callValue } = context;
  const globals = new Map();
  const define = (name, value) => {
    globals.set(name, value);
  };
  define("print", (...args) => {
    const line = args.map((arg) => pawToString(arg, callValue)).join(" ");
    output.push(line);
    if (context.onPrint) {
      context.onPrint(line);
    }
    return null;
  });
  define("len", (value) => {
    if (typeof value === "string" || Array.isArray(value)) {
      return value.length;
    }
    if (value instanceof PawInstance) {
      return value.fields.size;
    }
    if (value && typeof value === "object") {
      return Object.keys(value).length;
    }
    throw new PawRuntimeError(`len() of ${pawTypeOf(value)}`);
  });
  define("str", (value) => pawToString(value, callValue));
  define("num", (value) => {
    const converted = Number(value);
    if (Number.isNaN(converted)) {
      throw new PawRuntimeError(`cannot convert ${pawToString(value)} to number`);
    }
    return converted;
  });
  define("int", (value) => Math.trunc(Number(value)));
  define("typeOf", (value) => pawTypeOf(value));
  define("assert", (condition, message) => {
    if (!condition) {
      throw new PawRuntimeError(message ?? "assertion failed");
    }
    return null;
  });
  define("range", (start, end, step = 1) => {
    let from = start;
    let to = end;
    if (to === undefined || to === null) {
      to = from;
      from = 0;
    }
    const result = [];
    if (step === 0) {
      throw new PawRuntimeError("range step cannot be zero");
    }
    if (step > 0) {
      for (let value = from; value < to; value += step) {
        result.push(value);
      }
    } else {
      for (let value = from; value > to; value += step) {
        result.push(value);
      }
    }
    return result;
  });
  define("keys", (value) => objectKeysOf(value));
  define("values", (value) => {
    if (value instanceof PawInstance) {
      return [...value.fields.values()];
    }
    return Object.values(value ?? {});
  });
  define("entries", (value) => {
    if (value instanceof PawInstance) {
      return [...value.fields.entries()].map(([key, entryValue]) => [key, entryValue]);
    }
    return Object.entries(value ?? {}).map(([key, entryValue]) => [key, entryValue]);
  });
  define("delay", (milliseconds) => scheduler.delay(milliseconds, "delay"));
  define("sleep", (milliseconds) => scheduler.delay(milliseconds, "sleep"));
  define("now", () => scheduler.virtualNow);
  define("clock", () => scheduler.virtualNow);
  define("Math", createMathObject());
  define("JSON", createJsonObject(callValue));
  define("Promise", createPromiseObject(scheduler));
  define("Task", createPromiseObject(scheduler));
  define("Error", errorClasses.Error);
  define("TypeError", errorClasses.TypeError);
  define("RangeError", errorClasses.RangeError);
  define("ReferenceError", errorClasses.ReferenceError);
  define("isArray", (value) => Array.isArray(value));
  define("isTask", (value) => value instanceof PawTask);
  define("isClass", (value) => value instanceof PawClass);
  define("classOf", (value) => {
    if (value instanceof PawInstance) {
      return value.klass;
    }
    return null;
  });
  define("parseInt", (value, radix = 10) => parseInt(String(value), radix));
  define("parseFloat", (value) => parseFloat(String(value)));
  return globals;
}
export function createMathObject() {
  const math = {};
  const unary = [
    "abs",
    "floor",
    "ceil",
    "round",
    "sqrt",
    "sin",
    "cos",
    "tan",
    "asin",
    "acos",
    "atan",
    "exp",
    "log",
    "log2",
    "log10",
    "sign",
    "trunc",
  ];
  for (const name of unary) {
    math[name] = (value) => Math[name](Number(value));
  }
  math.min = (...args) => Math.min(...args.map(Number));
  math.max = (...args) => Math.max(...args.map(Number));
  math.pow = (base, exponent) => Math.pow(Number(base), Number(exponent));
  math.atan2 = (y, x) => Math.atan2(Number(y), Number(x));
  math.random = () => Math.random();
  math.PI = Math.PI;
  math.E = Math.E;
  math.TAU = Math.PI * 2;
  math.INF = Number.POSITIVE_INFINITY;
  math.NAN = Number.NaN;
  return math;
}
export function createJsonObject(callValue) {
  return {
    stringify: (value) => JSON.stringify(toPlainValue(value, callValue)),
    parse: (text) => JSON.parse(String(text)),
  };
}
export function toPlainValue(value, callValue = null) {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === "number" || typeof value === "string" || typeof value === "boolean") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => toPlainValue(item, callValue));
  }
  if (value instanceof PawInstance) {
    const plain = {};
    for (const [key, fieldValue] of value.fields) {
      plain[key] = toPlainValue(fieldValue, callValue);
    }
    return plain;
  }
  if (typeof value === "object") {
    const plain = {};
    for (const [key, fieldValue] of Object.entries(value)) {
      if (typeof fieldValue !== "function") {
        plain[key] = toPlainValue(fieldValue, callValue);
      }
    }
    return plain;
  }
  return pawToString(value, callValue);
}
export function createPromiseObject(scheduler) {
  return {
    all: (items) => taskAll(scheduler, requireArray(items, "Promise.all")),
    race: (items) => taskRace(scheduler, requireArray(items, "Promise.race")),
    allSettled: (items) =>
      taskAllSettled(scheduler, requireArray(items, "Promise.allSettled")),
    resolve: (value) =>
      value instanceof PawTask ? value : resolvedTask(scheduler, value ?? null),
    reject: (error) => rejectedTask(scheduler, error),
    delay: (milliseconds) => scheduler.delay(milliseconds, "Promise.delay"),
    sleep: (milliseconds) => scheduler.delay(milliseconds, "Promise.sleep"),
  };
}
export function requireArray(value, context) {
  if (!Array.isArray(value)) {
    throw new PawRuntimeError(`${context} expects an array`);
  }
  return value;
}
export function arrayMethod(array, property, callValue) {
  switch (property) {
    case "length":
      return array.length;
    case "push":
      return (...items) => array.push(...items);
    case "pop":
      return () => array.pop() ?? null;
    case "shift":
      return () => array.shift() ?? null;
    case "unshift":
      return (...items) => array.unshift(...items);
    case "map":
      return (callback) =>
        array.map((item, index) => callValue(callback, [item, index, array]));
    case "filter":
      return (callback) =>
        array.filter((item, index) => callValue(callback, [item, index, array]));
    case "forEach":
      return (callback) => {
        array.forEach((item, index) => {
          callValue(callback, [item, index, array]);
        });
        return null;
      };
    case "reduce":
      return (callback, initial) => {
        let accumulator = initial ?? null;
        let startIndex = 0;
        if (initial === undefined) {
          accumulator = array[0] ?? null;
          startIndex = 1;
        }
        for (let index = startIndex; index < array.length; index += 1) {
          accumulator = callValue(callback, [accumulator, array[index], index, array]);
        }
        return accumulator;
      };
    case "find":
      return (callback) => {
        const found = array.find((item, index) =>
          callValue(callback, [item, index, array]),
        );
        return found ?? null;
      };
    case "some":
      return (callback) =>
        array.some((item, index) => callValue(callback, [item, index, array]));
    case "every":
      return (callback) =>
        array.every((item, index) => callValue(callback, [item, index, array]));
    case "join":
      return (separator = ",") =>
        array.map((item) => pawToString(item, callValue)).join(separator);
    case "slice":
      return (start, end) => array.slice(start, end);
    case "includes":
    case "contains":
      return (item) => array.includes(item);
    case "indexOf":
      return (item) => array.indexOf(item);
    case "concat":
      return (...others) => array.concat(...others);
    case "reverse":
      return () => [...array].reverse();
    case "sort":
      return (compare) => {
        const copy = [...array];
        if (compare) {
          copy.sort((a, b) => callValue(compare, [a, b]));
        } else {
          copy.sort();
        }
        return copy;
      };
    case "first":
      return array[0] ?? null;
    case "last":
      return array[array.length - 1] ?? null;
    case "isEmpty":
      return array.length === 0;
    default:
      return undefined;
  }
}
export function stringMethod(text, property, callValue) {
  switch (property) {
    case "length":
      return text.length;
    case "upper":
    case "toUpperCase":
      return () => text.toUpperCase();
    case "lower":
    case "toLowerCase":
      return () => text.toLowerCase();
    case "trim":
      return () => text.trim();
    case "split":
      return (separator = "") => text.split(separator);
    case "includes":
    case "contains":
      return (part) => text.includes(String(part));
    case "startsWith":
      return (part) => text.startsWith(String(part));
    case "endsWith":
      return (part) => text.endsWith(String(part));
    case "slice":
    case "substring":
      return (start, end) => text.slice(start, end);
    case "replace":
      return (from, to) => text.replace(String(from), String(to));
    case "replaceAll":
      return (from, to) => text.split(String(from)).join(String(to));
    case "indexOf":
      return (part) => text.indexOf(String(part));
    case "charAt":
      return (index) => text.charAt(index);
    case "repeat":
      return (count) => text.repeat(Math.max(0, Math.trunc(count)));
    case "padStart":
      return (length, pad = " ") => text.padStart(length, String(pad));
    case "padEnd":
      return (length, pad = " ") => text.padEnd(length, String(pad));
    case "chars":
      return () => [...text];
    case "toString":
      return () => text;
    default:
      return undefined;
  }
}
export function numberMethod(number, property) {
  switch (property) {
    case "toString":
      return () => String(number);
    case "abs":
      return () => Math.abs(number);
    case "floor":
      return () => Math.floor(number);
    case "ceil":
      return () => Math.ceil(number);
    case "round":
      return () => Math.round(number);
    case "isInt":
    case "isInteger":
      return Number.isInteger(number);
    default:
      return undefined;
  }
}
export function taskMethod(task, property, callValue, scheduler) {
  switch (property) {
    case "state":
      return task.state;
    case "isPending":
      return task.isPending;
    case "then":
      return (onFulfilled, onRejected) =>
        task.then(
          onFulfilled
            ? (value) => callValue(onFulfilled, [value])
            : null,
          onRejected ? (error) => callValue(onRejected, [errorValue(error)]) : null,
        );
    case "catch":
      return (onRejected) =>
        task.catch((error) => callValue(onRejected, [errorValue(error)]));
    case "finally":
      return (callback) => task.finally(() => callValue(callback, []));
    default:
      return undefined;
  }
}
export function errorValue(error) {
  if (error && typeof error === "object" && "value" in error && error.value !== null) {
    return error.value;
  }
  return error;
}
