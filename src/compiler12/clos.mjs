import { NIL, Pair, Sym, Keyword, PawLispError, listToArray, typeNameOf, ensureHashId, sym } from "./values.mjs";
export class LispClass {
  constructor(name, supers, slotDefs) {
    this.kind = "class";
    this.name = name;
    this.supers = supers;
    this.ownSlots = slotDefs;
    this.slots = mergeSlots(supers, slotDefs);
    this.precedence = computePrecedence(this);
    ensureHashId(this);
  }
  slotNames() {
    return this.slots.map((s) => s.name);
  }
  findSlot(name) {
    return this.slots.find((s) => s.name === name) ?? null;
  }
  isSubclassOf(other) {
    return this.precedence.includes(other);
  }
}
function mergeSlots(supers, own) {
  const byName = new Map();
  for (const sup of supers) {
    for (const slot of sup.slots) byName.set(slot.name, { ...slot });
  }
  for (const slot of own) {
    const existing = byName.get(slot.name);
    byName.set(slot.name, existing ? { ...existing, ...slot } : { ...slot });
  }
  return [...byName.values()];
}
function computePrecedence(cls) {
  const result = [];
  const visit = (current) => {
    if (result.includes(current)) return;
    result.push(current);
    for (const sup of current.supers) visit(sup);
  };
  visit(cls);
  return result;
}
export class Instance {
  constructor(cls, initargs, evalInit) {
    this.kind = "instance";
    this.cls = cls;
    this.slots = new Map();
    ensureHashId(this);
    for (const slot of cls.slots) {
      let value = NIL;
      let supplied = false;
      if (slot.initarg && initargs.has(slot.initarg)) {
        value = initargs.get(slot.initarg);
        supplied = true;
      }
      if (!supplied && slot.initform !== undefined && slot.initform !== null) {
        value = evalInit ? evalInit(slot.initform) : slot.initform;
        supplied = true;
      }
      if (!supplied && slot.defaultValue !== undefined) value = slot.defaultValue;
      this.slots.set(slot.name, value);
    }
    for (const key of initargs.keys()) {
      const known = cls.slots.some((s) => s.initarg === key);
      if (!known) throw new PawLispError(`make-instance ${cls.name}: unknown initarg :${key}`, { type: "initarg-error" });
    }
  }
  getSlot(name) {
    if (!this.slots.has(name)) throw new PawLispError(`slot-value: ${this.cls.name} has no slot ${name}`, { type: "slot-error" });
    return this.slots.get(name);
  }
  setSlot(name, value) {
    if (!this.cls.findSlot(name)) throw new PawLispError(`set-slot-value!: ${this.cls.name} has no slot ${name}`, { type: "slot-error" });
    this.slots.set(name, value);
    return value;
  }
  slotBoundP(name) {
    return this.slots.has(name) && this.slots.get(name) !== NIL;
  }
}
export class GenericFunction {
  constructor(name) {
    this.kind = "generic";
    this.name = name;
    this.methods = [];
    ensureHashId(this);
  }
  addMethod(method) {
    const key = method.specializers.map((s) => specializerKey(s)).join("|") + "#" + method.qualifier;
    const existing = this.methods.findIndex((m) => m.key === key);
    method.key = key;
    if (existing >= 0) this.methods[existing] = method;
    else this.methods.push(method);
    return method;
  }
  applicableMethods(args) {
    const applicable = [];
    for (const method of this.methods) {
      if (method.specializers.length > args.length) continue;
      let ok = true;
      let score = 0;
      for (let i = 0; i < method.specializers.length; i++) {
        const spec = method.specializers[i];
        const distance = specializerDistance(spec, args[i]);
        if (distance === Infinity) {
          ok = false;
          break;
        }
        score += distance * (100 - i);
      }
      if (ok) applicable.push({ method, score });
    }
    applicable.sort((a, b) => a.score - b.score);
    return applicable.map((x) => x.method);
  }
}
export class Method {
  constructor(genericName, qualifier, params, specializers, body, env) {
    this.kind = "method";
    this.genericName = genericName;
    this.qualifier = qualifier;
    this.params = params;
    this.specializers = specializers;
    this.body = body;
    this.env = env;
    this.key = "";
  }
}
function specializerKey(spec) {
  if (spec === null) return "t";
  if (spec instanceof LispClass) return `class:${spec.name}`;
  if (typeof spec === "string") return `type:${spec}`;
  if (spec && spec.kind === "eql") return `eql:${String(spec.value)}`;
  return String(spec);
}
export function specializerDistance(spec, value) {
  if (spec === null || spec === "t" || spec === "object") return 1000;
  if (spec instanceof LispClass) {
    if (!value || value.kind !== "instance") return Infinity;
    const idx = value.cls.precedence.indexOf(spec);
    return idx === -1 ? Infinity : idx;
  }
  if (typeof spec === "string") {
    return typeMatches(spec, value) ? typeSpecificity(spec) : Infinity;
  }
  if (spec && spec.kind === "eql") return value === spec.value ? 0 : Infinity;
  return Infinity;
}
function typeSpecificity(name) {
  const table = { integer: 10, rational: 20, float: 20, number: 30, string: 10, symbol: 10, keyword: 10, character: 10, pair: 10, list: 20, null: 5, boolean: 10, vector: 10, "hash-table": 10, procedure: 10, sequence: 40 };
  return table[name] ?? 50;
}
export function typeMatches(name, value) {
  switch (name) {
    case "t": return true;
    case "object": return true;
    case "number": return typeof value === "number" || (value && value.kind === "rational");
    case "integer": return Number.isInteger(value);
    case "rational": return Number.isInteger(value) || (value && value.kind === "rational");
    case "float": return typeof value === "number" && !Number.isInteger(value);
    case "string": return typeof value === "string";
    case "symbol": return value instanceof Sym;
    case "keyword": return value instanceof Keyword;
    case "character": return Boolean(value && value.kind === "char");
    case "pair": return value instanceof Pair;
    case "cons": return value instanceof Pair;
    case "list": return value === NIL || value instanceof Pair;
    case "null": return value === NIL;
    case "boolean": return value === true || value === false;
    case "vector": return Boolean(value && value.kind === "vector");
    case "hash-table": return Boolean(value && value.kind === "hash-table");
    case "procedure": return Boolean(value && (value.kind === "procedure" || value.kind === "builtin" || value.kind === "generic"));
    case "function": return Boolean(value && (value.kind === "procedure" || value.kind === "builtin" || value.kind === "generic"));
    case "sequence": return typeof value === "string" || value === NIL || value instanceof Pair || Boolean(value && value.kind === "vector");
    case "instance": return Boolean(value && value.kind === "instance");
    case "class": return Boolean(value && value.kind === "class");
    default:
      if (value && value.kind === "instance") return value.cls.precedence.some((c) => c.name === name);
      return typeNameOf(value) === name;
  }
}
export function parseSlotDef(form) {
  if (form instanceof Sym) {
    return { name: form.name, initarg: form.name, initform: null, accessor: null, reader: null, writer: null, type: null, documentation: null };
  }
  if (form instanceof Pair) {
    const parts = listToArray(form, "defclass slot");
    const nameSym = parts[0];
    if (!(nameSym instanceof Sym)) throw new PawLispError("defclass: slot name must be symbol", { type: "syntax-error" });
    const slot = { name: nameSym.name, initarg: nameSym.name, initform: null, accessor: null, reader: null, writer: null, type: null, documentation: null };
    for (let i = 1; i < parts.length; i += 2) {
      const key = parts[i];
      const value = parts[i + 1];
      if (!(key instanceof Keyword)) throw new PawLispError("defclass: slot option must be keyword", { type: "syntax-error" });
      if (key.name === "initarg") slot.initarg = value instanceof Keyword ? value.name : value instanceof Sym ? value.name : String(value);
      else if (key.name === "initform") slot.initform = value;
      else if (key.name === "accessor") slot.accessor = value instanceof Sym ? value.name : String(value);
      else if (key.name === "reader") slot.reader = value instanceof Sym ? value.name : String(value);
      else if (key.name === "writer") slot.writer = value instanceof Sym ? value.name : String(value);
      else if (key.name === "type") slot.type = value instanceof Sym ? value.name : String(value);
      else if (key.name === "documentation") slot.documentation = value;
      else throw new PawLispError(`defclass: unknown slot option :${key.name}`, { type: "syntax-error" });
    }
    return slot;
  }
  throw new PawLispError("defclass: bad slot definition", { type: "syntax-error" });
}
export function parseMethodParams(form, env, lookupClass) {
  const items = [];
  let cur = form;
  let rest = null;
  while (cur instanceof Pair) {
    const item = cur.car;
    if (item instanceof Sym && item.name === "&rest") {
      const next = cur.cdr instanceof Pair ? cur.cdr.car : null;
      rest = next;
      break;
    }
    if (item instanceof Sym) {
      items.push({ name: item, specializer: null });
    } else if (item instanceof Pair) {
      const parts = listToArray(item, "defmethod");
      const name = parts[0];
      const specForm = parts[1];
      let specializer = null;
      if (specForm instanceof Sym) {
        const cls = lookupClass ? lookupClass(specForm.name) : null;
        specializer = cls ?? specForm.name;
      } else if (specForm instanceof Pair) {
        const specParts = listToArray(specForm, "defmethod specializer");
        if (specParts[0] instanceof Sym && specParts[0].name === "eql") {
          specializer = { kind: "eql", value: specParts[1] };
        } else throw new PawLispError("defmethod: bad specializer", { type: "syntax-error" });
      } else if (specForm !== undefined) {
        specializer = { kind: "eql", value: specForm };
      }
      items.push({ name, specializer });
    } else throw new PawLispError("defmethod: bad parameter", { type: "syntax-error" });
    cur = cur.cdr;
  }
  if (cur instanceof Sym) rest = cur;
  return { params: items, rest };
}
export class Condition {
  constructor(type, message, slots = {}) {
    this.kind = "condition";
    this.type = type;
    this.message = message;
    this.slots = new Map(Object.entries(slots));
    ensureHashId(this);
  }
  get(name) {
    return this.slots.get(name) ?? NIL;
  }
}
export function makeCondition(type, message, slots) {
  return new Condition(type, message, slots);
}
export function classOfValue(value, registry) {
  if (value && value.kind === "instance") return value.cls;
  const name = typeNameOf(value);
  if (registry && registry.has(name)) return registry.get(name);
  return null;
}
export function describeClass(cls) {
  const supers = cls.supers.map((s) => s.name).join(" ");
  const slots = cls.slots.map((s) => `${s.name} :initarg :${s.initarg}`).join("\n  ");
  const precedence = cls.precedence.map((c) => c.name).join(" -> ");
  return `class ${cls.name} (${supers})\n  precedence: ${precedence}\n  slots:\n  ${slots}`;
}
export function describeGeneric(generic) {
  const lines = [`generic ${generic.name}: ${generic.methods.length} method(s)`];
  for (const method of generic.methods) {
    const specs = method.specializers.map((s) => specializerKey(s)).join(", ");
    lines.push(`  method (${specs})${method.qualifier ? " :" + method.qualifier : ""}`);
  }
  return lines.join("\n");
}
export { sym };
