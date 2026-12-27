// Lexical environments: a chain of frames mapping symbols (by identity,
// so hygienically renamed symbols stay distinct) to mutable boxes.
import { SchemeError, UNDEFINED, writeDatum } from "./values.mjs";
export class Env {
  constructor(parent = null, name = "") {
    this.tag = "environment";
    this.parent = parent;
    this.name = name;
    this.vars = new Map();
  }
  child(name = "") {
    return new Env(this, name);
  }
  root() {
    let cur = this;
    while (cur.parent !== null) {
      cur = cur.parent;
    }
    return cur;
  }
  depth() {
    let n = 0;
    let cur = this;
    while (cur.parent !== null) {
      n++;
      cur = cur.parent;
    }
    return n;
  }
  lookupBox(sym) {
    let cur = this;
    while (cur !== null) {
      const box = cur.vars.get(sym);
      if (box !== undefined) {
        return box;
      }
      cur = cur.parent;
    }
    return null;
  }
  lookupFrame(sym) {
    let cur = this;
    while (cur !== null) {
      if (cur.vars.has(sym)) {
        return cur;
      }
      cur = cur.parent;
    }
    return null;
  }
  isBound(sym) {
    return this.lookupBox(sym) !== null;
  }
  get(sym) {
    const box = this.lookupBox(sym);
    if (box === null) {
      throw new SchemeError(`unbound variable: ${sym.name}`, [sym]);
    }
    return box.value;
  }
  getOr(sym, fallback) {
    const box = this.lookupBox(sym);
    return box === null ? fallback : box.value;
  }
  define(sym, value) {
    const existing = this.vars.get(sym);
    if (existing !== undefined) {
      existing.value = value;
      return existing;
    }
    const box = { value };
    this.vars.set(sym, box);
    return box;
  }
  defineUndefined(sym) {
    return this.define(sym, UNDEFINED);
  }
  set(sym, value) {
    const box = this.lookupBox(sym);
    if (box === null) {
      throw new SchemeError(`set!: unbound variable: ${sym.name}`, [sym]);
    }
    box.value = value;
    return box;
  }
  extend(params, args, rest = null, name = "") {
    const frame = new Env(this, name);
    for (let i = 0; i < params.length; i++) {
      frame.vars.set(params[i], { value: args[i] });
    }
    if (rest !== null) {
      frame.vars.set(rest, { value: args[params.length] });
    }
    return frame;
  }
  extendPairs(pairs, name = "") {
    const frame = new Env(this, name);
    for (const [sym, value] of pairs) {
      frame.vars.set(sym, { value });
    }
    return frame;
  }
  ownNames() {
    return Array.from(this.vars.keys()).map((s) => s.name).sort();
  }
  allNames() {
    const names = new Set();
    let cur = this;
    while (cur !== null) {
      for (const sym of cur.vars.keys()) {
        names.add(sym.name);
      }
      cur = cur.parent;
    }
    return Array.from(names).sort();
  }
  describe(limit = 40) {
    const names = this.allNames();
    const shown = names.slice(0, limit).join(" ");
    const extra = names.length > limit ? ` ... (${names.length} bindings)` : "";
    return `#<environment ${shown}${extra}>`;
  }
  snapshot() {
    const out = new Map();
    let cur = this;
    while (cur !== null) {
      for (const [sym, box] of cur.vars) {
        if (!out.has(sym.name)) {
          out.set(sym.name, writeDatum(box.value));
        }
      }
      cur = cur.parent;
    }
    return out;
  }
}
export function makeGlobalEnv() {
  return new Env(null, "global");
}
