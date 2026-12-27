import {
  Atom,
  ImproperList,
  PawError,
  PawMap,
  Tuple,
  atom,
  exactEqual,
  formatTerm,
  listHead,
  listTail,
} from "./values.mjs";
export class Env {
  constructor(parent = null) {
    this.vars = new Map();
    this.parent = parent;
  }
  has(name) {
    if (this.vars.has(name)) return true;
    if (this.parent) return this.parent.has(name);
    return false;
  }
  get(name) {
    if (this.vars.has(name)) {
      return this.vars.get(name);
    }
    if (this.parent) {
      return this.parent.get(name);
    }
    throw new PawError("unbound_var", name);
  }
  lookup(name) {
    if (this.vars.has(name)) {
      return { found: true, value: this.vars.get(name) };
    }
    if (this.parent) {
      return this.parent.lookup(name);
    }
    return { found: false, value: undefined };
  }
  set(name, value) {
    this.vars.set(name, value);
    return value;
  }
  clone() {
    const copy = new Env(null);
    const chain = [];
    let current = this;
    while (current) {
      chain.unshift(current);
      current = current.parent;
    }
    for (const env of chain) {
      for (const pair of env.vars.entries()) {
        copy.vars.set(pair[0], pair[1]);
      }
    }
    return copy;
  }
  child() {
    return new Env(this);
  }
  names() {
    const out = new Set();
    let current = this;
    while (current) {
      for (const name of current.vars.keys()) {
        out.add(name);
      }
      current = current.parent;
    }
    return Array.from(out).sort();
  }
  toObject() {
    const out = {};
    const chain = [];
    let current = this;
    while (current) {
      chain.unshift(current);
      current = current.parent;
    }
    for (const env of chain) {
      for (const pair of env.vars.entries()) {
        out[pair[0]] = pair[1];
      }
    }
    return out;
  }
  mergeFrom(other) {
    for (const pair of other.vars.entries()) {
      this.vars.set(pair[0], pair[1]);
    }
    return this;
  }
}
export function matchPattern(pattern, value, env, context = {}) {
  const bindings = new Map();
  const ok = matchInto(pattern, value, env, bindings, context);
  if (!ok) {
    return null;
  }
  for (const pair of bindings.entries()) {
    env.set(pair[0], pair[1]);
  }
  return bindings;
}
export function tryMatch(pattern, value, env, context = {}) {
  const bindings = new Map();
  const ok = matchInto(pattern, value, env, bindings, context);
  if (!ok) {
    return null;
  }
  return bindings;
}
function boundValue(name, env, bindings) {
  if (bindings.has(name)) {
    return { found: true, value: bindings.get(name) };
  }
  return env.lookup(name);
}
function matchInto(pattern, value, env, bindings, context) {
  switch (pattern.kind) {
    case "variable": {
      if (pattern.name === "_" || pattern.name.startsWith("_")) {
        if (pattern.name === "_") {
          return true;
        }
        const existing = boundValue(pattern.name, env, bindings);
        if (existing.found) {
          return exactEqual(existing.value, value);
        }
        bindings.set(pattern.name, value);
        return true;
      }
      const existing = boundValue(pattern.name, env, bindings);
      if (existing.found) {
        return exactEqual(existing.value, value);
      }
      bindings.set(pattern.name, value);
      return true;
    }
    case "pin": {
      const existing = boundValue(pattern.name, env, bindings);
      if (!existing.found) {
        throw new PawError("unbound_var", pattern.name);
      }
      return exactEqual(existing.value, value);
    }
    case "atom":
      return value instanceof Atom && value.name === pattern.value;
    case "literal":
      return exactEqual(pattern.value, value);
    case "tuplePattern": {
      if (!(value instanceof Tuple)) return false;
      if (value.items.length !== pattern.items.length) return false;
      for (let i = 0; i < pattern.items.length; i += 1) {
        if (!matchInto(pattern.items[i], value.items[i], env, bindings, context)) {
          return false;
        }
      }
      return true;
    }
    case "listPattern": {
      let current = value;
      for (const itemPattern of pattern.items) {
        let head;
        let tail;
        try {
          head = listHead(current);
          tail = listTail(current);
        } catch (error) {
          return false;
        }
        if (!matchInto(itemPattern, head, env, bindings, context)) {
          return false;
        }
        current = tail;
      }
      if (pattern.tail) {
        return matchInto(pattern.tail, current, env, bindings, context);
      }
      return Array.isArray(current) && current.length === 0;
    }
    case "mapPattern": {
      if (!(value instanceof PawMap)) return false;
      for (const entry of pattern.entries) {
        const key = context.evalKey ? context.evalKey(entry.key, env, bindings) : literalKey(entry.key);
        if (!value.has(key)) return false;
        if (!matchInto(entry.value, value.get(key), env, bindings, context)) {
          return false;
        }
      }
      return true;
    }
    case "patternAlias": {
      if (!matchInto(pattern.left, value, env, bindings, context)) return false;
      return matchInto(pattern.right, value, env, bindings, context);
    }
    case "recordPattern": {
      const record = context.records ? context.records[pattern.record] : null;
      if (!record) {
        throw new PawError("unknown_record", pattern.record);
      }
      if (!(value instanceof Tuple)) return false;
      if (value.items.length !== record.fields.length + 1) return false;
      const tag = value.items[0];
      if (!(tag instanceof Atom) || tag.name !== pattern.record) return false;
      for (const field of pattern.fields) {
        const index = record.fields.findIndex((item) => item.name === field.name);
        if (index < 0) {
          throw new PawError("unknown_record_field", field.name);
        }
        if (!matchInto(field.pattern, value.items[index + 1], env, bindings, context)) {
          return false;
        }
      }
      return true;
    }
    case "binaryPattern": {
      return matchBinary(pattern.segments, value, env, bindings, context);
    }
    default:
      throw new PawError("bad_pattern", pattern.kind);
  }
}
function literalKey(node) {
  if (node.kind === "atom") return atom(node.value);
  if (node.kind === "literal") return node.value;
  throw new PawError("bad_map_key", node.kind);
}
function matchBinary(segments, value, env, bindings, context) {
  let bytes;
  if (value instanceof Uint8Array) {
    bytes = value;
  } else if (typeof value === "string") {
    bytes = new TextEncoder().encode(value);
  } else {
    return false;
  }
  let offset = 0;
  for (let i = 0; i < segments.length; i += 1) {
    const segment = segments[i];
    const isLast = i === segments.length - 1;
    let size = null;
    if (segment.size) {
      size = context.evalKey ? context.evalKey(segment.size, env, bindings) : null;
    }
    const type = segment.type || "";
    if (type.includes("binary") || type.includes("bytes")) {
      const take = size === null ? bytes.length - offset : size;
      if (offset + take > bytes.length) return false;
      const chunk = bytes.slice(offset, offset + take);
      if (!matchInto(segment.pattern, chunk, env, bindings, context)) return false;
      offset += take;
      continue;
    }
    if (type.includes("utf8") && isLast && size === null) {
      const text = new TextDecoder().decode(bytes.slice(offset));
      if (!matchInto(segment.pattern, text, env, bindings, context)) return false;
      offset = bytes.length;
      continue;
    }
    const byteCount = size === null ? 1 : Math.ceil(size / 8);
    if (offset + byteCount > bytes.length) return false;
    let number = 0;
    for (let n = 0; n < byteCount; n += 1) {
      number = number * 256 + bytes[offset + n];
    }
    if (size !== null && size % 8 !== 0) {
      const excess = byteCount * 8 - size;
      number = Math.floor(number / Math.pow(2, excess));
    }
    if (!matchInto(segment.pattern, number, env, bindings, context)) return false;
    offset += byteCount;
  }
  return offset === bytes.length;
}
export function patternVariables(pattern, out = new Set()) {
  if (!pattern || typeof pattern !== "object") {
    return out;
  }
  if (pattern.kind === "variable" && pattern.name !== "_") {
    out.add(pattern.name);
  }
  for (const value of Object.values(pattern)) {
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item && typeof item === "object") {
          patternVariables(item, out);
        }
      }
    } else if (value && typeof value === "object") {
      patternVariables(value, out);
    }
  }
  return out;
}
export function isWildcard(pattern) {
  return pattern.kind === "variable" && pattern.name === "_";
}
export function describePattern(pattern) {
  switch (pattern.kind) {
    case "variable":
      return pattern.name;
    case "atom":
      return pattern.value;
    case "literal":
      return formatTerm(pattern.value);
    case "tuplePattern":
      return "{" + pattern.items.map(describePattern).join(",") + "}";
    case "listPattern": {
      const inner = pattern.items.map(describePattern).join(",");
      const tail = pattern.tail ? "|" + describePattern(pattern.tail) : "";
      return "[" + inner + tail + "]";
    }
    case "mapPattern": {
      const inner = pattern.entries
        .map((entry) => describePattern(entry.value))
        .join(",");
      return "#{" + inner + "}";
    }
    case "patternAlias":
      return describePattern(pattern.left) + " = " + describePattern(pattern.right);
    default:
      return pattern.kind;
  }
}
export function matchOrThrow(pattern, value, env, context = {}) {
  const result = matchPattern(pattern, value, env, context);
  if (result === null) {
    throw new PawError("badmatch", formatTerm(value));
  }
  return value;
}
export function unzipBindings(bindings) {
  const out = {};
  for (const pair of bindings.entries()) {
    out[pair[0]] = pair[1];
  }
  return out;
}
export { ImproperList };
