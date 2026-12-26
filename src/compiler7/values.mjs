export const UNIT = Object.freeze({ __tag: "Unit" });
export function isUnit(v) {
  return v === UNIT || (v !== null && typeof v === "object" && v.__tag === "Unit" && !v.__class);
}
export function makeList(items) {
  return { __tag: "List", items: [...items] };
}
export function isList(v) {
  return v !== null && typeof v === "object" && v.__tag === "List" && Array.isArray(v.items);
}
export function makeMapValue(entries) {
  const map = new Map();
  for (const [k, val] of entries) map.set(mapKey(k), { key: k, value: val });
  return { __tag: "Map", map };
}
export function isMapValue(v) {
  return v !== null && typeof v === "object" && v.__tag === "Map" && v.map instanceof Map;
}
export function mapKey(k) {
  if (k === null) return "null:";
  if (typeof k === "object") return "obj:" + showValue(k);
  return typeof k + ":" + String(k);
}
export function makeSetValue(items) {
  const map = new Map();
  for (const item of items) map.set(mapKey(item), item);
  return { __tag: "Set", map };
}
export function isSetValue(v) {
  return v !== null && typeof v === "object" && v.__tag === "Set" && v.map instanceof Map;
}
export function makeTuple(items) {
  return { __tag: "Tuple", items: [...items] };
}
export function isTuple(v) {
  return v !== null && typeof v === "object" && v.__tag === "Tuple" && Array.isArray(v.items);
}
export function makeSome(value) {
  return { __tag: "Some", fields: [value], __case: "Some" };
}
export function makeNone() {
  return { __tag: "None", fields: [], __case: "None" };
}
export function isOption(v) {
  return v !== null && typeof v === "object" && (v.__tag === "Some" || v.__tag === "None");
}
export function makeLeft(value) {
  return { __tag: "Left", fields: [value], __case: "Left" };
}
export function makeRight(value) {
  return { __tag: "Right", fields: [value], __case: "Right" };
}
export function isEither(v) {
  return v !== null && typeof v === "object" && (v.__tag === "Left" || v.__tag === "Right");
}
export function makeFuture(value, virtualTime = 0) {
  return { __tag: "Future", value, virtualTime, completed: true };
}
export function isFuture(v) {
  return v !== null && typeof v === "object" && v.__tag === "Future";
}
export function isInstance(v) {
  return v !== null && typeof v === "object" && typeof v.__class === "string" && v.fields instanceof Map;
}
export function isFunctionValue(v) {
  return v !== null && typeof v === "object" && (v.__fn === true || v.__native === true);
}
export function isHandlerValue(v) {
  return v !== null && typeof v === "object" && v.__handler === true;
}
export function isModuleValue(v) {
  return v !== null && typeof v === "object" && v.__module === true;
}
export function truthy(v) {
  if (typeof v === "boolean") return v;
  if (isUnit(v)) return false;
  if (v === null || v === undefined) return false;
  if (typeof v === "number") return v !== 0 && !Number.isNaN(v);
  if (typeof v === "string") return v.length > 0;
  return true;
}
export function typeNameOfValue(v) {
  if (isUnit(v)) return "Unit";
  if (typeof v === "boolean") return "Boolean";
  if (typeof v === "number") return Number.isInteger(v) ? "Int" : "Double";
  if (typeof v === "string") return "String";
  if (isList(v)) return "List";
  if (isMapValue(v)) return "Map";
  if (isSetValue(v)) return "Set";
  if (isTuple(v)) return `Tuple${v.items.length}`;
  if (isOption(v)) return "Option";
  if (isEither(v)) return "Either";
  if (isFuture(v)) return "Future";
  if (isInstance(v)) return v.__class;
  if (isFunctionValue(v)) return "Function";
  if (isHandlerValue(v)) return `Handler[${v.effect}]`;
  if (isModuleValue(v)) return `Module[${v.name}]`;
  if (v === null) return "Null";
  return typeof v;
}
export function showValue(v, depth = 0) {
  if (depth > 6) return "...";
  if (isUnit(v)) return "()";
  if (v === null) return "null";
  if (v === undefined) return "undefined";
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "number") {
    if (Number.isNaN(v)) return "NaN";
    if (v === Infinity) return "Infinity";
    if (v === -Infinity) return "-Infinity";
    return String(v);
  }
  if (typeof v === "string") return v;
  if (isList(v)) return "List(" + v.items.map((x) => showValue(x, depth + 1)).join(", ") + ")";
  if (isSetValue(v)) return "Set(" + [...v.map.values()].map((x) => showValue(x, depth + 1)).join(", ") + ")";
  if (isMapValue(v)) {
    const parts = [...v.map.values()].map((e) => `${showValue(e.key, depth + 1)} -> ${showValue(e.value, depth + 1)}`);
    return "Map(" + parts.join(", ") + ")";
  }
  if (isTuple(v)) return "(" + v.items.map((x) => showValue(x, depth + 1)).join(", ") + ")";
  if (v.__tag === "Some") return `Some(${showValue(v.fields[0], depth + 1)})`;
  if (v.__tag === "None") return "None";
  if (v.__tag === "Left") return `Left(${showValue(v.fields[0], depth + 1)})`;
  if (v.__tag === "Right") return `Right(${showValue(v.fields[0], depth + 1)})`;
  if (isFuture(v)) return `Future(${showValue(v.value, depth + 1)})`;
  if (isInstance(v)) {
    if (v.__caseClass) {
      const vals = v.__fieldOrder.map((name) => showValue(v.fields.get(name), depth + 1));
      return `${v.__class}(${vals.join(", ")})`;
    }
    const vals = [...v.fields.entries()].filter(([k]) => !k.startsWith("__")).map(([k, val]) => `${k}=${showValue(val, depth + 1)}`);
    return `${v.__class}(${vals.join(", ")})`;
  }
  if (isFunctionValue(v)) return `<function ${v.name ?? "lambda"}>`;
  if (isHandlerValue(v)) return `<handler ${v.effect}>`;
  if (isModuleValue(v)) return `<module ${v.name}>`;
  if (v.__tag && Array.isArray(v.fields)) return `${v.__tag}(${v.fields.map((x) => showValue(x, depth + 1)).join(", ")})`;
  return String(v);
}
export function quotedShow(v) {
  if (typeof v === "string") return JSON.stringify(v);
  return showValue(v);
}
export function deepEqual(a, b) {
  if (a === b) return true;
  if (typeof a === "number" && typeof b === "number") return Number.isNaN(a) && Number.isNaN(b);
  if (isUnit(a) && isUnit(b)) return true;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;
  if (isList(a) && isList(b)) {
    return a.items.length === b.items.length && a.items.every((x, i) => deepEqual(x, b.items[i]));
  }
  if (isTuple(a) && isTuple(b)) {
    return a.items.length === b.items.length && a.items.every((x, i) => deepEqual(x, b.items[i]));
  }
  if (isSetValue(a) && isSetValue(b)) {
    if (a.map.size !== b.map.size) return false;
    for (const k of a.map.keys()) if (!b.map.has(k)) return false;
    return true;
  }
  if (isMapValue(a) && isMapValue(b)) {
    if (a.map.size !== b.map.size) return false;
    for (const [k, e] of a.map) {
      if (!b.map.has(k)) return false;
      if (!deepEqual(e.value, b.map.get(k).value)) return false;
    }
    return true;
  }
  if (isInstance(a) && isInstance(b)) {
    if (a.__class !== b.__class) return false;
    if (!a.__caseClass && !b.__caseClass) return a === b;
    const keys = a.__fieldOrder ?? [...a.fields.keys()];
    return keys.every((k) => deepEqual(a.fields.get(k), b.fields.get(k)));
  }
  if (a.__tag && a.__tag === b.__tag && Array.isArray(a.fields) && Array.isArray(b.fields)) {
    return a.fields.length === b.fields.length && a.fields.every((x, i) => deepEqual(x, b.fields[i]));
  }
  return false;
}
export function compareValues(a, b) {
  if (typeof a === "number" && typeof b === "number") return a < b ? -1 : a > b ? 1 : 0;
  if (typeof a === "string" && typeof b === "string") return a < b ? -1 : a > b ? 1 : 0;
  if (typeof a === "boolean" && typeof b === "boolean") return a === b ? 0 : a ? 1 : -1;
  const sa = showValue(a);
  const sb = showValue(b);
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}
export function hashValue(v) {
  const s = mapKey(v);
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0;
  return h;
}
export function toJS(v) {
  if (isUnit(v)) return null;
  if (typeof v !== "object" || v === null) return v;
  if (isList(v)) return v.items.map(toJS);
  if (isTuple(v)) return v.items.map(toJS);
  if (isSetValue(v)) return [...v.map.values()].map(toJS);
  if (isMapValue(v)) {
    const obj = {};
    for (const e of v.map.values()) obj[String(toJS(e.key))] = toJS(e.value);
    return obj;
  }
  if (v.__tag === "Some") return toJS(v.fields[0]);
  if (v.__tag === "None") return null;
  if (v.__tag === "Left") return { left: toJS(v.fields[0]) };
  if (v.__tag === "Right") return { right: toJS(v.fields[0]) };
  if (isFuture(v)) return toJS(v.value);
  if (isInstance(v)) {
    const obj = { __class: v.__class };
    for (const [k, val] of v.fields) if (!k.startsWith("__")) obj[k] = toJS(val);
    return obj;
  }
  return v;
}
export class Env {
  constructor(parent = null) {
    this.parent = parent;
    this.vars = new Map();
    this.mutable = new Set();
  }
  define(name, value, mutable = false) {
    this.vars.set(name, value);
    if (mutable) this.mutable.add(name);
    else this.mutable.delete(name);
    return value;
  }
  hasOwn(name) {
    return this.vars.has(name);
  }
  lookupEnv(name) {
    let env = this;
    while (env) {
      if (env.vars.has(name)) return env;
      env = env.parent;
    }
    return null;
  }
  has(name) {
    return this.lookupEnv(name) !== null;
  }
  get(name) {
    const env = this.lookupEnv(name);
    return env ? env.vars.get(name) : undefined;
  }
  set(name, value) {
    const env = this.lookupEnv(name);
    if (!env) return false;
    if (!env.mutable.has(name)) return false;
    env.vars.set(name, value);
    return true;
  }
  isMutable(name) {
    const env = this.lookupEnv(name);
    return env ? env.mutable.has(name) : false;
  }
  child() {
    return new Env(this);
  }
  names() {
    const out = new Set();
    let env = this;
    while (env) {
      for (const k of env.vars.keys()) out.add(k);
      env = env.parent;
    }
    return [...out];
  }
  snapshot() {
    const out = {};
    for (const name of this.names()) out[name] = this.get(name);
    return out;
  }
}
