import { PawLispError, Sym, sym } from "./values.mjs";
export class Env {
  constructor(parent = null, name = null) {
    this.parent = parent;
    this.name = name;
    this.vars = new Map();
  }
  keyOf(symbol) {
    if (symbol instanceof Sym) return symbol.id;
    return `s:${String(symbol)}`;
  }
  nameOf(symbol) {
    if (symbol instanceof Sym) return symbol.name;
    return String(symbol);
  }
  define(symbol, value) {
    this.vars.set(this.keyOf(symbol), { name: this.nameOf(symbol), value });
    return value;
  }
  defineName(name, value) {
    return this.define(sym(name), value);
  }
  hasOwn(symbol) {
    return this.vars.has(this.keyOf(symbol));
  }
  has(symbol) {
    let cur = this;
    while (cur) {
      if (cur.hasOwn(symbol)) return true;
      cur = cur.parent;
    }
    return false;
  }
  lookup(symbol) {
    const key = this.keyOf(symbol);
    let cur = this;
    while (cur) {
      const entry = cur.vars.get(key);
      if (entry !== undefined) return entry.value;
      cur = cur.parent;
    }
    throw new PawLispError(`unbound variable: ${this.nameOf(symbol)}`, { type: "unbound-variable", value: symbol });
  }
  lookupOr(symbol, fallback) {
    const key = this.keyOf(symbol);
    let cur = this;
    while (cur) {
      const entry = cur.vars.get(key);
      if (entry !== undefined) return entry.value;
      cur = cur.parent;
    }
    return fallback;
  }
  findEnv(symbol) {
    const key = this.keyOf(symbol);
    let cur = this;
    while (cur) {
      if (cur.vars.has(key)) return cur;
      cur = cur.parent;
    }
    return null;
  }
  set(symbol, value) {
    const holder = this.findEnv(symbol);
    if (!holder) {
      throw new PawLispError(`set!: unbound variable: ${this.nameOf(symbol)}`, { type: "unbound-variable", value: symbol });
    }
    holder.vars.get(this.keyOf(symbol)).value = value;
    return value;
  }
  setOrDefine(symbol, value) {
    const holder = this.findEnv(symbol);
    if (holder) {
      holder.vars.get(this.keyOf(symbol)).value = value;
      return value;
    }
    let root = this;
    while (root.parent) root = root.parent;
    root.define(symbol, value);
    return value;
  }
  extend(bindings = []) {
    const child = new Env(this);
    for (const [symbol, value] of bindings) child.define(symbol, value);
    return child;
  }
  root() {
    let cur = this;
    while (cur.parent) cur = cur.parent;
    return cur;
  }
  depth() {
    let n = 0;
    let cur = this;
    while (cur.parent) {
      n++;
      cur = cur.parent;
    }
    return n;
  }
  ownNames() {
    return [...this.vars.values()].map((e) => e.name).sort();
  }
  allNames() {
    const names = new Set();
    let cur = this;
    while (cur) {
      for (const entry of cur.vars.values()) names.add(entry.name);
      cur = cur.parent;
    }
    return [...names].sort();
  }
  snapshot() {
    const out = {};
    let cur = this;
    const chain = [];
    while (cur) {
      chain.unshift(cur);
      cur = cur.parent;
    }
    for (const env of chain) {
      for (const entry of env.vars.values()) out[entry.name] = entry.value;
    }
    return out;
  }
  describe() {
    const parts = [];
    let cur = this;
    let level = 0;
    while (cur) {
      parts.push(`[${level}] ${cur.name ?? "env"}: ${cur.ownNames().join(" ")}`);
      cur = cur.parent;
      level++;
    }
    return parts.join("\n");
  }
}
export function makeGlobalEnv() {
  const env = new Env(null, "global");
  return env;
}
export function bindParams(env, parsed, args, who, evalInit, interp) {
  const required = parsed.params;
  const optional = parsed.optional ?? [];
  const keys = parsed.keys ?? [];
  const rest = parsed.rest ?? null;
  const minArgs = required.length;
  const maxWithoutRest = required.length + optional.filter((o) => !o.aux).length + keys.length * 2;
  if (args.length < minArgs) {
    throw new PawLispError(`${who}: expected at least ${minArgs} arguments, got ${args.length}`, { type: "arity-error" });
  }
  if (!rest && keys.length === 0 && args.length > required.length + optional.filter((o) => !o.aux).length) {
    throw new PawLispError(`${who}: expected at most ${maxWithoutRest} arguments, got ${args.length}`, { type: "arity-error" });
  }
  const local = new Env(env);
  let index = 0;
  for (const param of required) {
    if (param instanceof Sym) local.define(param, args[index]);
    else if (param instanceof Object && param.kind === "pair") bindDestructuring(local, param, args[index], who);
    else throw new PawLispError(`${who}: bad parameter`, { type: "syntax-error" });
    index++;
  }
  for (const opt of optional) {
    if (opt.aux) {
      const value = opt.init === false ? false : evalInit(opt.init, local, interp);
      local.define(opt.name, value);
      continue;
    }
    if (index < args.length && keys.length === 0) {
      local.define(opt.name, args[index]);
      if (opt.supplied) local.define(opt.supplied, true);
      index++;
    } else if (index < args.length && keys.length > 0 && !(args[index] && args[index].kind === "keyword")) {
      local.define(opt.name, args[index]);
      if (opt.supplied) local.define(opt.supplied, true);
      index++;
    } else {
      const value = opt.init === false ? false : evalInit(opt.init, local, interp);
      local.define(opt.name, value);
      if (opt.supplied) local.define(opt.supplied, false);
    }
  }
  if (keys.length > 0) {
    const restArgs = args.slice(index);
    const supplied = new Map();
    for (let i = 0; i < restArgs.length; i += 2) {
      const k = restArgs[i];
      if (!k || k.kind !== "keyword") {
        throw new PawLispError(`${who}: expected keyword argument`, { type: "syntax-error", value: k });
      }
      if (i + 1 >= restArgs.length) {
        throw new PawLispError(`${who}: missing value for :${k.name}`, { type: "syntax-error" });
      }
      supplied.set(k.name, restArgs[i + 1]);
    }
    for (const keySpec of keys) {
      if (supplied.has(keySpec.keywordName)) local.define(keySpec.name, supplied.get(keySpec.keywordName));
      else {
        const value = keySpec.init === false ? false : evalInit(keySpec.init, local, interp);
        local.define(keySpec.name, value);
      }
    }
    if (rest) {
      const { listFromArray } = restListHelper();
      local.define(rest, listFromArray(restArgs));
    }
    return local;
  }
  if (rest) {
    const { listFromArray } = restListHelper();
    local.define(rest, listFromArray(args.slice(index)));
  }
  return local;
}
let cachedHelper = null;
function restListHelper() {
  if (!cachedHelper) {
    cachedHelper = { listFromArray: null };
    cachedHelper.listFromArray = (items) => {
      let result = NIL_VALUE;
      for (let i = items.length - 1; i >= 0; i--) result = new PairClass(items[i], result);
      return result;
    };
  }
  return cachedHelper;
}
import { NIL as NIL_VALUE, Pair as PairClass, listToArray } from "./values.mjs";
export function bindDestructuring(env, pattern, value, who = "destructuring") {
  if (pattern instanceof Sym) {
    env.define(pattern, value);
    return env;
  }
  if (pattern === NIL_VALUE) {
    if (value !== NIL_VALUE) throw new PawLispError(`${who}: expected ()`, { type: "type-error", value });
    return env;
  }
  if (pattern && pattern.kind === "pair") {
    let p = pattern;
    let v = value;
    while (p && p.kind === "pair") {
      const head = p.car;
      if (head instanceof Sym && head.name === "&rest") {
        const restPattern = p.cdr && p.cdr.kind === "pair" ? p.cdr.car : null;
        if (restPattern) bindDestructuring(env, restPattern, v, who);
        return env;
      }
      if (!(v && v.kind === "pair")) {
        throw new PawLispError(`${who}: cannot destructure`, { type: "type-error", value });
      }
      bindDestructuring(env, head, v.car, who);
      p = p.cdr;
      v = v.cdr;
    }
    if (p instanceof Sym) bindDestructuring(env, p, v, who);
    else if (p !== NIL_VALUE) throw new PawLispError(`${who}: bad pattern`, { type: "syntax-error" });
    return env;
  }
  throw new PawLispError(`${who}: bad pattern`, { type: "syntax-error", value: pattern });
}
export function collectPatternNames(pattern, out = []) {
  if (pattern instanceof Sym) {
    if (!pattern.name.startsWith("&")) out.push(pattern);
    return out;
  }
  if (pattern && pattern.kind === "pair") {
    collectPatternNames(pattern.car, out);
    collectPatternNames(pattern.cdr, out);
  }
  return out;
}
