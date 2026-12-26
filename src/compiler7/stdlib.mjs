import {
  UNIT, makeList, isList, makeMapValue, isMapValue, makeSetValue, isSetValue,
  makeTuple, isTuple, makeSome, makeNone, makeLeft, makeRight, showValue,
  deepEqual, compareValues, mapKey, typeNameOfValue, isUnit, hashValue,
} from "./values.mjs";
import {
  stateHandler, stateHandlerWithFinal, readerHandler, writerHandler,
  exceptionHandler, optionHandler, asyncHandler, asyncHandlerWithTime,
  nondetHandler, choiceHandler, ioHandler,
} from "./effects.mjs";
import { PawRuntimeError } from "./diagnostics.mjs";
export function nativeFn(name, impl, arity = null) {
  return { __native: true, name, impl, arity };
}
function needList(v, method) {
  if (!isList(v)) throw new PawRuntimeError(`${method} needs a List, got ${typeNameOfValue(v)}`);
  return v.items;
}
function needFn(v, method) {
  if (!v || (v.__fn !== true && v.__native !== true)) throw new PawRuntimeError(`${method} needs a function`);
  return v;
}
export function listMethod(items, name, args, host) {
  const call = (f, a) => host.call(f, a);
  switch (name) {
    case "length": case "size": return items.length;
    case "isEmpty": return items.length === 0;
    case "nonEmpty": return items.length > 0;
    case "head":
      if (!items.length) throw new PawRuntimeError("head of empty list");
      return items[0];
    case "headOption": return items.length ? makeSome(items[0]) : makeNone();
    case "last":
      if (!items.length) throw new PawRuntimeError("last of empty list");
      return items[items.length - 1];
    case "lastOption": return items.length ? makeSome(items[items.length - 1]) : makeNone();
    case "tail": return makeList(items.slice(1));
    case "init": return makeList(items.slice(0, -1));
    case "reverse": return makeList([...items].reverse());
    case "map": return makeList(items.map((x) => call(needFn(args[0], name), [x])));
    case "filter": return makeList(items.filter((x) => call(needFn(args[0], name), [x]) === true));
    case "filterNot": return makeList(items.filter((x) => call(needFn(args[0], name), [x]) !== true));
    case "flatMap": {
      const out = [];
      for (const x of items) {
        const r = call(needFn(args[0], name), [x]);
        if (isList(r)) out.push(...r.items);
        else if (r?.__tag === "Some") out.push(r.fields[0]);
        else if (r?.__tag === "None") continue;
        else out.push(r);
      }
      return makeList(out);
    }
    case "foreach": items.forEach((x) => call(needFn(args[0], name), [x])); return UNIT;
    case "foldLeft": return items.reduce((acc, x) => call(needFn(args[1], name), [acc, x]), args[0]);
    case "foldRight": return [...items].reverse().reduce((acc, x) => call(needFn(args[1], name), [x, acc]), args[0]);
    case "reduce": case "reduceLeft": {
      if (!items.length) throw new PawRuntimeError("reduce of empty list");
      return items.slice(1).reduce((acc, x) => call(needFn(args[0], name), [acc, x]), items[0]);
    }
    case "sum": return items.reduce((a, x) => a + x, 0);
    case "product": return items.reduce((a, x) => a * x, 1);
    case "min": return items.reduce((a, x) => (compareValues(x, a) < 0 ? x : a), items[0]);
    case "max": return items.reduce((a, x) => (compareValues(x, a) > 0 ? x : a), items[0]);
    case "contains": return items.some((x) => deepEqual(x, args[0]));
    case "indexOf": return items.findIndex((x) => deepEqual(x, args[0]));
    case "exists": return items.some((x) => call(needFn(args[0], name), [x]) === true);
    case "forall": return items.every((x) => call(needFn(args[0], name), [x]) === true);
    case "find": {
      const found = items.find((x) => call(needFn(args[0], name), [x]) === true);
      return found === undefined ? makeNone() : makeSome(found);
    }
    case "count": return items.filter((x) => call(needFn(args[0], name), [x]) === true).length;
    case "take": return makeList(items.slice(0, Math.max(0, args[0])));
    case "drop": return makeList(items.slice(Math.max(0, args[0])));
    case "takeWhile": {
      const out = [];
      for (const x of items) { if (call(args[0], [x]) !== true) break; out.push(x); }
      return makeList(out);
    }
    case "dropWhile": {
      let idx = 0;
      while (idx < items.length && call(args[0], [items[idx]]) === true) idx++;
      return makeList(items.slice(idx));
    }
    case "zip": {
      const other = needList(args[0], name);
      const len = Math.min(items.length, other.length);
      return makeList(Array.from({ length: len }, (_, i) => makeTuple([items[i], other[i]])));
    }
    case "zipWithIndex": return makeList(items.map((x, i) => makeTuple([x, i])));
    case "sortBy": {
      const keyed = items.map((x) => ({ x, k: call(needFn(args[0], name), [x]) }));
      keyed.sort((a, b) => compareValues(a.k, b.k));
      return makeList(keyed.map((e) => e.x));
    }
    case "sorted": return makeList([...items].sort(compareValues));
    case "distinct": {
      const seen = new Set(); const out = [];
      for (const x of items) { const k = mapKey(x); if (!seen.has(k)) { seen.add(k); out.push(x); } }
      return makeList(out);
    }
    case "mkString": {
      const sep = args.length ? showValue(args[args.length - 1]) : "";
      if (args.length === 3) return showValue(args[0]) + items.map((x) => showValue(x)).join(showValue(args[1])) + showValue(args[2]);
      return items.map((x) => showValue(x)).join(sep);
    }
    case "groupBy": {
      const groups = new Map();
      for (const x of items) {
        const k = call(needFn(args[0], name), [x]);
        const mk = mapKey(k);
        if (!groups.has(mk)) groups.set(mk, { key: k, value: [] });
        groups.get(mk).value.push(x);
      }
      const entries = [...groups.values()].map((g) => [g.key, makeList(g.value)]);
      return makeMapValue(entries);
    }
    case "partition": {
      const yes = []; const no = [];
      for (const x of items) (call(args[0], [x]) === true ? yes : no).push(x);
      return makeTuple([makeList(yes), makeList(no)]);
    }
    case "span": {
      const yes = []; let idx = 0;
      while (idx < items.length && call(args[0], [items[idx]]) === true) { yes.push(items[idx]); idx++; }
      return makeTuple([makeList(yes), makeList(items.slice(idx))]);
    }
    case "collect": {
      const out = [];
      for (const x of items) {
        const r = call(needFn(args[0], name), [x]);
        if (r?.__tag === "Some") out.push(r.fields[0]);
      }
      return makeList(out);
    }
    case "scanLeft": {
      const out = [args[0]];
      let acc = args[0];
      for (const x of items) { acc = call(args[1], [acc, x]); out.push(acc); }
      return makeList(out);
    }
    case "toSet": return makeSetValue(items);
    case "toMap": {
      const entries = items.filter(isTuple).map((t) => [t.items[0], t.items[1]]);
      return makeMapValue(entries);
    }
    case "toString": return showValue(makeList(items));
    case "apply": case "get": {
      const idx = args[0];
      if (idx < 0 || idx >= items.length) throw new PawRuntimeError(`list index ${idx} out of bounds (length ${items.length})`);
      return items[idx];
    }
    case "updated": {
      const copy = [...items];
      copy[args[0]] = args[1];
      return makeList(copy);
    }
    case "appended": return makeList([...items, args[0]]);
    case "prepended": return makeList([args[0], ...items]);
    case "sliding": {
      const size = Math.max(1, args[0] ?? 2);
      const out = [];
      for (let i = 0; i + size <= items.length; i++) out.push(makeList(items.slice(i, i + size)));
      return makeList(out);
    }
    case "combinations": {
      const k = args[0] ?? 2;
      const out = [];
      function rec(start, chosen) {
        if (chosen.length === k) { out.push(makeList(chosen)); return; }
        for (let i = start; i < items.length; i++) rec(i + 1, [...chosen, items[i]]);
      }
      rec(0, []);
      return makeList(out);
    }
    case "permutations": {
      const out = [];
      function rec(rest, chosen) {
        if (!rest.length) { out.push(makeList(chosen)); return; }
        for (let i = 0; i < rest.length; i++) rec([...rest.slice(0, i), ...rest.slice(i + 1)], [...chosen, rest[i]]);
      }
      rec(items, []);
      return makeList(out);
    }
    default: return undefined;
  }
}
export function stringMethod(str, name, args, host) {
  switch (name) {
    case "length": case "size": return str.length;
    case "isEmpty": return str.length === 0;
    case "nonEmpty": return str.length > 0;
    case "toUpperCase": case "upper": return str.toUpperCase();
    case "toLowerCase": case "lower": return str.toLowerCase();
    case "trim": return str.trim();
    case "contains": return str.includes(showValue(args[0]));
    case "startsWith": return str.startsWith(showValue(args[0]));
    case "endsWith": return str.endsWith(showValue(args[0]));
    case "split": return makeList(str.split(showValue(args[0] ?? " ")).filter((s) => s.length > 0 || args[0] !== " "));
    case "substring": return args.length > 1 ? str.substring(args[0], args[1]) : str.substring(args[0]);
    case "replace": return str.split(showValue(args[0])).join(showValue(args[1] ?? ""));
    case "reverse": return [...str].reverse().join("");
    case "head": return str[0] ?? "";
    case "tail": return str.slice(1);
    case "take": return str.slice(0, args[0]);
    case "drop": return str.slice(args[0]);
    case "toInt": {
      const v = parseInt(str, 10);
      if (Number.isNaN(v)) throw new PawRuntimeError(`cannot parse '${str}' as Int`);
      return v;
    }
    case "toDouble": {
      const v = parseFloat(str);
      if (Number.isNaN(v)) throw new PawRuntimeError(`cannot parse '${str}' as Double`);
      return v;
    }
    case "toList": return makeList([...str]);
    case "repeat": return str.repeat(Math.max(0, args[0] ?? 1));
    case "indexOf": return str.indexOf(showValue(args[0]));
    case "charAt": return str[args[0]] ?? "";
    case "toString": return str;
    case "capitalize": return str ? str[0].toUpperCase() + str.slice(1) : str;
    case "lines": return makeList(str.split("\n"));
    default: return undefined;
  }
}
export function optionMethod(v, name, args, host) {
  const isSome = v.__tag === "Some";
  const value = isSome ? v.fields[0] : undefined;
  switch (name) {
    case "isDefined": case "isSome": return isSome;
    case "isEmpty": case "isNone": return !isSome;
    case "get":
      if (!isSome) throw new PawRuntimeError("get on None");
      return value;
    case "getOrElse": return isSome ? value : (args[0]?.__fn || args[0]?.__native ? host.call(args[0], []) : args[0]);
    case "map": return isSome ? makeSome(host.call(needFn(args[0], name), [value])) : makeNone();
    case "flatMap": {
      if (!isSome) return makeNone();
      const r = host.call(needFn(args[0], name), [value]);
      return r?.__tag === "Some" || r?.__tag === "None" ? r : makeSome(r);
    }
    case "filter": return isSome && host.call(args[0], [value]) === true ? v : makeNone();
    case "foreach": if (isSome) host.call(args[0], [value]); return UNIT;
    case "fold": return isSome ? host.call(args[1], [value]) : (args[0]?.__fn || args[0]?.__native ? host.call(args[0], []) : args[0]);
    case "orElse": return isSome ? v : args[0];
    case "contains": return isSome && deepEqual(value, args[0]);
    case "exists": return isSome && host.call(args[0], [value]) === true;
    case "forall": return !isSome || host.call(args[0], [value]) === true;
    case "toList": return isSome ? makeList([value]) : makeList([]);
    case "toRight": return isSome ? makeRight(value) : makeLeft(args[0]);
    case "toLeft": return isSome ? makeLeft(value) : makeRight(args[0]);
    case "toString": return showValue(v);
    default: return undefined;
  }
}
export function eitherMethod(v, name, args, host) {
  const isRight = v.__tag === "Right";
  const value = v.fields[0];
  switch (name) {
    case "isRight": return isRight;
    case "isLeft": return !isRight;
    case "map": return isRight ? makeRight(host.call(needFn(args[0], name), [value])) : v;
    case "flatMap": {
      if (!isRight) return v;
      const r = host.call(needFn(args[0], name), [value]);
      return r?.__tag === "Left" || r?.__tag === "Right" ? r : makeRight(r);
    }
    case "mapLeft": return isRight ? v : makeLeft(host.call(needFn(args[0], name), [value]));
    case "fold": return isRight ? host.call(args[1], [value]) : host.call(args[0], [value]);
    case "getOrElse": return isRight ? value : args[0];
    case "toOption": return isRight ? makeSome(value) : makeNone();
    case "swap": return isRight ? makeLeft(value) : makeRight(value);
    case "foreach": if (isRight) host.call(args[0], [value]); return UNIT;
    case "contains": return isRight && deepEqual(value, args[0]);
    case "toString": return showValue(v);
    default: return undefined;
  }
}
export function mapMethod(v, name, args, host) {
  const map = v.map;
  switch (name) {
    case "size": case "length": return map.size;
    case "isEmpty": return map.size === 0;
    case "nonEmpty": return map.size > 0;
    case "get": {
      const e = map.get(mapKey(args[0]));
      return e ? makeSome(e.value) : makeNone();
    }
    case "apply": {
      const e = map.get(mapKey(args[0]));
      if (!e) throw new PawRuntimeError(`key not found: ${showValue(args[0])}`);
      return e.value;
    }
    case "getOrElse": {
      const e = map.get(mapKey(args[0]));
      return e ? e.value : args[1];
    }
    case "contains": return map.has(mapKey(args[0]));
    case "keys": return makeList([...map.values()].map((e) => e.key));
    case "values": return makeList([...map.values()].map((e) => e.value));
    case "toList": return makeList([...map.values()].map((e) => makeTuple([e.key, e.value])));
    case "map": {
      const out = [];
      for (const e of map.values()) {
        const r = host.call(needFn(args[0], name), [makeTuple([e.key, e.value])]);
        if (isTuple(r)) out.push([r.items[0], r.items[1]]);
      }
      return makeMapValue(out);
    }
    case "filter": {
      const out = [];
      for (const e of map.values()) {
        if (host.call(args[0], [makeTuple([e.key, e.value])]) === true) out.push([e.key, e.value]);
      }
      return makeMapValue(out);
    }
    case "foreach": {
      for (const e of map.values()) host.call(args[0], [makeTuple([e.key, e.value])]);
      return UNIT;
    }
    case "updated": {
      const entries = [...map.values()].map((e) => [e.key, e.value]);
      entries.push([args[0], args[1]]);
      return makeMapValue(entries);
    }
    case "removed": {
      const entries = [...map.values()].filter((e) => mapKey(e.key) !== mapKey(args[0])).map((e) => [e.key, e.value]);
      return makeMapValue(entries);
    }
    case "foldLeft": {
      let acc = args[0];
      for (const e of map.values()) acc = host.call(args[1], [acc, makeTuple([e.key, e.value])]);
      return acc;
    }
    case "toString": return showValue(v);
    default: return undefined;
  }
}
export function setMethod(v, name, args, host) {
  const items = [...v.map.values()];
  switch (name) {
    case "size": case "length": return items.length;
    case "isEmpty": return items.length === 0;
    case "contains": return v.map.has(mapKey(args[0]));
    case "toList": return makeList(items);
    case "map": return makeSetValue(items.map((x) => host.call(args[0], [x])));
    case "filter": return makeSetValue(items.filter((x) => host.call(args[0], [x]) === true));
    case "foreach": items.forEach((x) => host.call(args[0], [x])); return UNIT;
    case "union": return makeSetValue([...items, ...(isSetValue(args[0]) ? [...args[0].map.values()] : needList(args[0], name))]);
    case "intersect": {
      const other = isSetValue(args[0]) ? args[0].map : new Map(needList(args[0], name).map((x) => [mapKey(x), x]));
      return makeSetValue(items.filter((x) => other.has(mapKey(x))));
    }
    case "diff": {
      const other = isSetValue(args[0]) ? args[0].map : new Map(needList(args[0], name).map((x) => [mapKey(x), x]));
      return makeSetValue(items.filter((x) => !other.has(mapKey(x))));
    }
    case "toString": return showValue(v);
    default: return undefined;
  }
}
export function numberMethod(v, name, args) {
  switch (name) {
    case "toInt": return Math.trunc(v);
    case "toDouble": return v;
    case "toLong": return Math.trunc(v);
    case "toString": return String(v);
    case "abs": return Math.abs(v);
    case "signum": return Math.sign(v);
    case "isNaN": return Number.isNaN(v);
    case "isInfinity": return !Number.isFinite(v);
    case "max": return Math.max(v, args[0]);
    case "min": return Math.min(v, args[0]);
    case "pow": return Math.pow(v, args[0]);
    case "sqrt": return Math.sqrt(v);
    case "floor": return Math.floor(v);
    case "ceil": return Math.ceil(v);
    case "round": return Math.round(v);
    case "until": {
      const step = args[1] ?? 1;
      const out = [];
      if (step > 0) for (let i = v; i < args[0]; i += step) out.push(i);
      else if (step < 0) for (let i = v; i > args[0]; i += step) out.push(i);
      return makeList(out);
    }
    case "to": {
      const step = args[1] ?? 1;
      const out = [];
      if (step > 0) for (let i = v; i <= args[0]; i += step) out.push(i);
      else if (step < 0) for (let i = v; i >= args[0]; i += step) out.push(i);
      return makeList(out);
    }
    default: return undefined;
  }
}
export function callBuiltinMethod(receiver, name, args, host) {
  const clean = name.endsWith("?") ? name.slice(0, -1) : name;
  if (clean === "toString" && args.length === 0) {
    if (typeof receiver === "string") return { found: true, value: receiver };
    if (typeof receiver === "number" || typeof receiver === "boolean") return { found: true, value: String(receiver) };
  }
  if (clean === "hashCode") return { found: true, value: hashValue(receiver) };
  if (clean === "getClass") return { found: true, value: typeNameOfValue(receiver) };
  let result;
  if (isList(receiver)) result = listMethod(receiver.items, clean, args, host);
  else if (typeof receiver === "string") result = stringMethod(receiver, clean, args, host);
  else if (receiver?.__tag === "Some" || receiver?.__tag === "None") result = optionMethod(receiver, clean, args, host);
  else if (receiver?.__tag === "Left" || receiver?.__tag === "Right") result = eitherMethod(receiver, clean, args, host);
  else if (isMapValue(receiver)) result = mapMethod(receiver, clean, args, host);
  else if (isSetValue(receiver)) result = setMethod(receiver, clean, args, host);
  else if (typeof receiver === "number") result = numberMethod(receiver, clean, args);
  else if (isTuple(receiver)) {
    if (/^_\d+$/.test(clean)) {
      const idx = parseInt(clean.slice(1), 10) - 1;
      result = receiver.items[idx];
    } else if (clean === "swap" && receiver.items.length === 2) {
      result = makeTuple([receiver.items[1], receiver.items[0]]);
    } else if (clean === "toString") result = showValue(receiver);
  } else if (receiver?.__tag === "Future") {
    if (clean === "value") result = receiver.value;
    else if (clean === "map") result = { __tag: "Future", value: host.call(args[0], [receiver.value]), virtualTime: receiver.virtualTime, completed: true };
    else if (clean === "toString") result = showValue(receiver);
  } else if (typeof receiver === "boolean") {
    if (clean === "toString") result = String(receiver);
  } else if (isUnit(receiver)) {
    if (clean === "toString") result = "()";
  }
  if (result === undefined) return { found: false, value: undefined };
  return { found: true, value: result };
}
export function builtinProperty(receiver, name) {
  const clean = name.endsWith("?") ? name.slice(0, -1) : name;
  if (isTuple(receiver) && /^_\d+$/.test(clean)) {
    const idx = parseInt(clean.slice(1), 10) - 1;
    if (idx >= 0 && idx < receiver.items.length) return { found: true, value: receiver.items[idx] };
    return { found: false };
  }
  const noArg = new Set(["length", "size", "isEmpty", "nonEmpty", "head", "last", "tail", "init", "reverse", "isDefined", "isSome", "isNone", "isRight", "isLeft", "keys", "values", "toList", "toSet", "toMap", "toOption", "sum", "product", "min", "max", "sorted", "distinct", "headOption", "lastOption", "zipWithIndex", "upper", "lower", "trim", "capitalize", "lines", "abs", "signum", "value"]);
  if (noArg.has(clean)) {
    try {
      const r = callBuiltinMethod(receiver, clean, [], { call: () => { throw new PawRuntimeError("needs function"); }, output: [] });
      if (r.found) return r;
    } catch {
      return { found: false };
    }
  }
  return { found: false };
}
export function makeModule(name, members) {
  return { __module: true, name, members: new Map(Object.entries(members)) };
}
export function createModules(host) {
  const math = makeModule("math", {
    pi: Math.PI, e: Math.E,
    sqrt: nativeFn("sqrt", ([x]) => Math.sqrt(x)),
    pow: nativeFn("pow", ([x, y]) => Math.pow(x, y)),
    abs: nativeFn("abs", ([x]) => Math.abs(x)),
    floor: nativeFn("floor", ([x]) => Math.floor(x)),
    ceil: nativeFn("ceil", ([x]) => Math.ceil(x)),
    round: nativeFn("round", ([x]) => Math.round(x)),
    sin: nativeFn("sin", ([x]) => Math.sin(x)),
    cos: nativeFn("cos", ([x]) => Math.cos(x)),
    tan: nativeFn("tan", ([x]) => Math.tan(x)),
    log: nativeFn("log", ([x]) => Math.log(x)),
    exp: nativeFn("exp", ([x]) => Math.exp(x)),
    min: nativeFn("min", ([x, y]) => Math.min(x, y)),
    max: nativeFn("max", ([x, y]) => Math.max(x, y)),
    gcd: nativeFn("gcd", ([a, b]) => { a = Math.abs(a); b = Math.abs(b); while (b) { [a, b] = [b, a % b]; } return a; }),
    lcm: nativeFn("lcm", ([a, b]) => (a === 0 || b === 0 ? 0 : Math.abs(a * b) / (() => { let x = Math.abs(a); let y = Math.abs(b); while (y) { [x, y] = [y, x % y]; } return x; })())),
    isPrime: nativeFn("isPrime", ([x]) => { if (x < 2) return false; for (let i = 2; i * i <= x; i++) if (x % i === 0) return false; return true; }),
    factorial: nativeFn("factorial", ([x]) => { let r = 1; for (let i = 2; i <= x; i++) r *= i; return r; }),
  });
  const string = makeModule("string", {
    join: nativeFn("join", ([xs, sep]) => needList(xs, "join").map((x) => showValue(x)).join(showValue(sep ?? ""))),
    repeat: nativeFn("repeat", ([s, n]) => showValue(s).repeat(n)),
    reverse: nativeFn("reverse", ([s]) => [...showValue(s)].reverse().join("")),
    upper: nativeFn("upper", ([s]) => showValue(s).toUpperCase()),
    lower: nativeFn("lower", ([s]) => showValue(s).toLowerCase()),
  });
  const list = makeModule("list", {
    range: nativeFn("range", ([a, b, step]) => { const out = []; const s = step ?? 1; if (s > 0) for (let i = a; i < b; i += s) out.push(i); else for (let i = a; i > b; i += s) out.push(i); return makeList(out); }),
    fill: nativeFn("fill", ([n, v]) => makeList(Array.from({ length: n }, () => v))),
    tabulate: nativeFn("tabulate", ([n, f], h) => makeList(Array.from({ length: n }, (_, i) => h.call(f, [i])))),
    empty: makeList([]),
  });
  const io = makeModule("io", {
    println: nativeFn("println", (args, h) => { h.output.push(args.map((a) => showValue(a)).join(" ")); return UNIT; }),
    print: nativeFn("print", (args, h) => { h.output.push(args.map((a) => showValue(a)).join("")); return UNIT; }),
  });
  const std = makeModule("std", {
    List: nativeFn("List", (args) => makeList(args)),
    Map: nativeFn("Map", (args) => makeMapValue(args.filter(isTuple).map((t) => [t.items[0], t.items[1]]))),
    Set: nativeFn("Set", (args) => makeSetValue(args)),
    Some: nativeFn("Some", ([x]) => makeSome(x)),
    None: makeNone(),
    Left: nativeFn("Left", ([x]) => makeLeft(x)),
    Right: nativeFn("Right", ([x]) => makeRight(x)),
  });
  return { math, string, list, io, std };
}
export function createBuiltins(host) {
  const modules = createModules(host);
  const builtins = new Map();
  const def = (name, value) => builtins.set(name, value);
  def("println", nativeFn("println", (args, h) => { h.output.push(args.map((a) => showValue(a)).join(" ")); return UNIT; }));
  def("print", nativeFn("print", (args, h) => { h.output.push(args.map((a) => showValue(a)).join("")); return UNIT; }));
  def("assert", nativeFn("assert", ([cond, msg]) => {
    if (cond !== true) throw new PawRuntimeError("assertion failed" + (msg !== undefined ? ": " + showValue(msg) : ""));
    return UNIT;
  }));
  def("require", nativeFn("require", ([cond, msg]) => {
    if (cond !== true) throw new PawRuntimeError("requirement failed" + (msg !== undefined ? ": " + showValue(msg) : ""));
    return UNIT;
  }));
  def("List", nativeFn("List", (args) => makeList(args)));
  def("Vector", nativeFn("Vector", (args) => makeList(args)));
  def("Seq", nativeFn("Seq", (args) => makeList(args)));
  def("Array", nativeFn("Array", (args) => makeList(args)));
  def("Set", nativeFn("Set", (args) => makeSetValue(args)));
  def("Map", nativeFn("Map", (args) => makeMapValue(args.filter(isTuple).map((t) => [t.items[0], t.items[1]]))));
  def("Some", nativeFn("Some", ([x]) => makeSome(x)));
  def("None", makeNone());
  def("Nil", makeList([]));
  def("Left", nativeFn("Left", ([x]) => makeLeft(x)));
  def("Right", nativeFn("Right", ([x]) => makeRight(x)));
  def("Pair", nativeFn("Pair", (args) => makeTuple(args)));
  def("Tuple2", nativeFn("Tuple2", (args) => makeTuple(args)));
  def("range", nativeFn("range", ([a, b, step]) => {
    const out = []; const s = step ?? 1;
    if (b === undefined) { for (let i = 0; i < a; i++) out.push(i); return makeList(out); }
    if (s > 0) for (let i = a; i < b; i += s) out.push(i);
    else if (s < 0) for (let i = a; i > b; i += s) out.push(i);
    return makeList(out);
  }));
  def("min", nativeFn("min", ([a, b]) => Math.min(a, b)));
  def("max", nativeFn("max", ([a, b]) => Math.max(a, b)));
  def("abs", nativeFn("abs", ([x]) => Math.abs(x)));
  def("sqrt", nativeFn("sqrt", ([x]) => Math.sqrt(x)));
  def("pow", nativeFn("pow", ([x, y]) => Math.pow(x, y)));
  def("floor", nativeFn("floor", ([x]) => Math.floor(x)));
  def("ceil", nativeFn("ceil", ([x]) => Math.ceil(x)));
  def("round", nativeFn("round", ([x]) => Math.round(x)));
  def("parseInt", nativeFn("parseInt", ([s]) => { const v = parseInt(showValue(s), 10); if (Number.isNaN(v)) throw new PawRuntimeError(`cannot parse '${showValue(s)}' as Int`); return v; }));
  def("parseDouble", nativeFn("parseDouble", ([s]) => { const v = parseFloat(showValue(s)); if (Number.isNaN(v)) throw new PawRuntimeError(`cannot parse '${showValue(s)}' as Double`); return v; }));
  def("str", nativeFn("str", (args) => args.map((a) => showValue(a)).join("")));
  def("toString", nativeFn("toString", ([x]) => showValue(x)));
  def("typeOf", nativeFn("typeOf", ([x]) => typeNameOfValue(x)));
  def("length", nativeFn("length", ([x]) => isList(x) ? x.items.length : typeof x === "string" ? x.length : 0));
  def("identity", nativeFn("identity", ([x]) => x));
  def("stateHandler", nativeFn("stateHandler", ([init]) => stateHandler(init)));
  def("stateHandlerWithFinal", nativeFn("stateHandlerWithFinal", ([init]) => stateHandlerWithFinal(init)));
  def("readerHandler", nativeFn("readerHandler", ([v]) => readerHandler(v)));
  def("writerHandler", nativeFn("writerHandler", () => writerHandler()));
  def("exceptionHandler", nativeFn("exceptionHandler", () => exceptionHandler()));
  def("optionHandler", nativeFn("optionHandler", () => optionHandler()));
  def("asyncHandler", nativeFn("asyncHandler", () => asyncHandler()));
  def("asyncHandlerWithTime", nativeFn("asyncHandlerWithTime", () => asyncHandlerWithTime()));
  def("nondetHandler", nativeFn("nondetHandler", () => nondetHandler()));
  def("choiceHandler", nativeFn("choiceHandler", () => choiceHandler()));
  def("ioHandler", nativeFn("ioHandler", (args, h) => ioHandler(h)));
  for (const [name, mod] of Object.entries(modules)) def(name, mod);
  def("Math", modules.math);
  return { builtins, modules };
}
export const PRELUDE_SOURCE = `
def twiceInt(x: Int): Int = x + x
def thriceInt(x: Int): Int = x + x + x
def isEven(x: Int): Boolean = x % 2 == 0
def isOdd(x: Int): Boolean = x % 2 != 0
def clampInt(x: Int, lo: Int, hi: Int): Int = if (x < lo) lo else if (x > hi) hi else x
def signInt(x: Int): Int = if (x > 0) 1 else if (x < 0) -1 else 0
def sumInts(xs: List[Int]): Int = xs.foldLeft(0, (acc: Int, x: Int) => acc + x)
def productInts(xs: List[Int]): Int = xs.foldLeft(1, (acc: Int, x: Int) => acc * x)
def countEven(xs: List[Int]): Int = xs.filter((x: Int) => x % 2 == 0).length
def squares(xs: List[Int]): List[Int] = xs.map((x: Int) => x * x)
def replicateInt(n: Int, x: Int): List[Int] = if (n <= 0) List() else x :: replicateInt(n - 1, x)
def rangeInts(from: Int, until: Int): List[Int] = if (from >= until) List() else from :: rangeInts(from + 1, until)
def greet(name: String): String = s"hello, $name!"
def shout(text: String): String = text.toUpperCase + "!"
def optionOrZero(opt: Option[Int]): Int = opt.getOrElse(0)
def eitherOrZero(e: Either[String, Int]): Int = e.getOrElse(0)
`;
export const BUILTIN_NAMES = [
  "println", "print", "assert", "require", "List", "Vector", "Seq", "Array", "Set", "Map",
  "Some", "None", "Nil", "Left", "Right", "Pair", "Tuple2", "range", "min", "max", "abs",
  "sqrt", "pow", "floor", "ceil", "round", "parseInt", "parseDouble", "str", "toString",
  "typeOf", "length", "identity", "stateHandler", "stateHandlerWithFinal", "readerHandler",
  "writerHandler", "exceptionHandler", "optionHandler", "asyncHandler", "asyncHandlerWithTime",
  "nondetHandler", "choiceHandler", "ioHandler", "math", "string", "list", "io", "std", "Math",
  "twiceInt", "thriceInt", "isEven", "isOdd", "clampInt", "signInt", "sumInts", "productInts",
  "countEven", "squares", "replicateInt", "rangeInts", "greet", "shout", "optionOrZero", "eitherOrZero",
];
