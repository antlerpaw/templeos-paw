import { cloneTerm, firstArgIndexKey, functorOf, indicator, indicatorTerm, isAtom, isCompound, makeAtom, makeCompound, makeNumber } from "./terms.mjs";
let nextClauseId = 1;
export class PredicateEntry {
  constructor(name, arity) {
    this.name = name;
    this.arity = arity;
    this.clauses = [];
    this.dynamic = false;
    this.exported = false;
    this.discontiguous = false;
    this.multifile = false;
    this.index = new Map();
    this.varHeadClauses = [];
  }
  get indicator() {
    return indicator(this.name, this.arity);
  }
  rebuildIndex() {
    this.index = new Map();
    this.varHeadClauses = [];
    for (const clause of this.clauses) {
      if (clause.retracted) continue;
      const key = clauseIndexKey(clause.head);
      if (key === null) this.varHeadClauses.push(clause);
      else {
        if (!this.index.has(key)) this.index.set(key, []);
        this.index.get(key).push(clause);
      }
    }
  }
  addClause(clause, position = "z") {
    if (position === "a") this.clauses.unshift(clause);
    else this.clauses.push(clause);
    this.rebuildIndex();
    return clause;
  }
  removeClause(clause) {
    clause.retracted = true;
    this.clauses = this.clauses.filter((entry) => entry !== clause);
    this.rebuildIndex();
  }
  liveClauses() {
    return this.clauses.filter((clause) => !clause.retracted);
  }
  matchingClauses(args, env) {
    if (this.arity === 0 || !args || args.length === 0) return this.liveClauses();
    const key = firstArgIndexKey(args[0], (term) => env.deref(term));
    if (key === null) return this.liveClauses();
    const indexed = this.index.get(key) ?? [];
    const candidates = new Set([...indexed, ...this.varHeadClauses]);
    return this.liveClauses().filter((clause) => candidates.has(clause));
  }
  clear() {
    for (const clause of this.clauses) clause.retracted = true;
    this.clauses = [];
    this.rebuildIndex();
  }
}
export function clauseIndexKey(head) {
  if (!isCompound(head) || head.args.length === 0) return null;
  return firstArgIndexKey(head.args[0]);
}
export class ModuleRecord {
  constructor(name) {
    this.name = name;
    this.predicates = new Map();
    this.imports = new Map();
    this.exports = new Set();
    this.isModuleFile = false;
  }
  entry(name, arity, create = false) {
    const key = indicator(name, arity);
    if (!this.predicates.has(key) && create) this.predicates.set(key, new PredicateEntry(name, arity));
    return this.predicates.get(key) ?? null;
  }
  predicateIndicators() {
    return [...this.predicates.values()].map((entry) => entry.indicator).sort();
  }
}
export class Database {
  constructor() {
    this.modules = new Map();
    this.ensureModule("user");
    this.ensureModule("system");
  }
  ensureModule(name) {
    const key = String(name);
    if (!this.modules.has(key)) this.modules.set(key, new ModuleRecord(key));
    return this.modules.get(key);
  }
  hasModule(name) {
    return this.modules.has(String(name));
  }
  moduleNames() {
    return [...this.modules.keys()].sort();
  }
  declareModule(name, exportsList = []) {
    const record = this.ensureModule(name);
    record.isModuleFile = true;
    for (const item of exportsList) {
      record.exports.add(item);
      const parsed = splitIndicator(item);
      if (parsed) record.entry(parsed.name, parsed.arity, true).exported = true;
    }
    return record;
  }
  importPredicate(intoModule, name, arity, fromModule) {
    const record = this.ensureModule(intoModule);
    record.imports.set(indicator(name, arity), String(fromModule));
  }
  importAllExports(intoModule, fromModule) {
    const source = this.ensureModule(fromModule);
    const imported = [];
    for (const item of source.exports) {
      const parsed = splitIndicator(item);
      if (!parsed) continue;
      this.importPredicate(intoModule, parsed.name, parsed.arity, fromModule);
      imported.push(item);
    }
    return imported;
  }
  resolve(moduleName, name, arity) {
    const record = this.ensureModule(moduleName);
    const key = indicator(name, arity);
    const own = record.predicates.get(key);
    if (own && (own.liveClauses().length > 0 || own.dynamic)) return { module: record.name, entry: own };
    const importedFrom = record.imports.get(key);
    if (importedFrom) {
      const source = this.ensureModule(importedFrom);
      const entry = source.predicates.get(key);
      if (entry) return { module: source.name, entry };
    }
    if (record.name !== "user") {
      const user = this.ensureModule("user");
      const userEntry = user.predicates.get(key);
      if (userEntry && userEntry.liveClauses().length > 0) return { module: "user", entry: userEntry };
      const userImport = user.imports.get(key);
      if (userImport) {
        const source = this.ensureModule(userImport);
        const entry = source.predicates.get(key);
        if (entry) return { module: source.name, entry };
      }
    }
    if (own) return { module: record.name, entry: own };
    return null;
  }
  resolveQualified(moduleName, name, arity) {
    const record = this.ensureModule(moduleName);
    const entry = record.predicates.get(indicator(name, arity));
    if (entry) return { module: record.name, entry };
    return null;
  }
  assertClause(moduleName, head, body, position = "z") {
    const target = splitQualifiedHead(head, moduleName);
    const record = this.ensureModule(target.module);
    const f = functorOf(target.head);
    if (!f) throw new Error("Cannot assert a clause without a callable head");
    const entry = record.entry(f.name, f.arity, true);
    const varMap = new Map();
    const clause = {
      id: nextClauseId++,
      module: record.name,
      head: cloneTerm(target.head, varMap),
      body: body.map((goal) => cloneTerm(goal, varMap)),
      retracted: false,
      assertedAt: Date.now(),
    };
    entry.addClause(clause, position);
    return clause;
  }
  setDynamic(moduleName, name, arity, value = true) {
    const record = this.ensureModule(moduleName);
    const entry = record.entry(name, arity, true);
    entry.dynamic = value;
    return entry;
  }
  isDynamic(moduleName, name, arity) {
    const resolved = this.resolve(moduleName, name, arity);
    return Boolean(resolved?.entry.dynamic);
  }
  abolish(moduleName, name, arity) {
    const record = this.ensureModule(moduleName);
    const key = indicator(name, arity);
    const entry = record.predicates.get(key);
    if (!entry) return false;
    entry.clear();
    record.predicates.delete(key);
    return true;
  }
  retractAll(moduleName, name, arity) {
    const resolved = this.resolve(moduleName, name, arity);
    if (!resolved) return 0;
    const count = resolved.entry.liveClauses().length;
    resolved.entry.clear();
    return count;
  }
  clauseById(id) {
    for (const record of this.modules.values()) {
      for (const entry of record.predicates.values()) {
        const found = entry.liveClauses().find((clause) => clause.id === id);
        if (found) return found;
      }
    }
    return null;
  }
  eraseClause(id) {
    for (const record of this.modules.values()) {
      for (const entry of record.predicates.values()) {
        const found = entry.liveClauses().find((clause) => clause.id === id);
        if (found) {
          entry.removeClause(found);
          return true;
        }
      }
    }
    return false;
  }
  allPredicates(moduleName) {
    const record = this.ensureModule(moduleName);
    const result = [];
    for (const entry of record.predicates.values()) {
      result.push({ module: record.name, name: entry.name, arity: entry.arity, indicator: entry.indicator, dynamic: entry.dynamic, clauses: entry.liveClauses().length });
    }
    for (const [key, from] of record.imports.entries()) {
      const parsed = splitIndicator(key);
      if (parsed) result.push({ module: from, name: parsed.name, arity: parsed.arity, indicator: key, dynamic: false, clauses: -1, imported: true });
    }
    return result.sort((a, b) => a.indicator.localeCompare(b.indicator));
  }
  totalClauses() {
    let total = 0;
    for (const record of this.modules.values()) {
      for (const entry of record.predicates.values()) total += entry.liveClauses().length;
    }
    return total;
  }
  clearModule(moduleName) {
    const record = this.ensureModule(moduleName);
    for (const entry of record.predicates.values()) entry.clear();
    record.predicates.clear();
    record.imports.clear();
  }
  snapshot() {
    const modules = {};
    for (const record of this.modules.values()) {
      modules[record.name] = {
        exports: [...record.exports],
        imports: Object.fromEntries(record.imports),
        predicates: record.predicateIndicators(),
      };
    }
    return { modules, totalClauses: this.totalClauses() };
  }
}
export function splitIndicator(text) {
  const match = /^(.+)\/(\d+)$/.exec(String(text));
  if (!match) return null;
  return { name: match[1], arity: Number(match[2]) };
}
export function splitQualifiedHead(head, defaultModule) {
  if (isCompound(head) && head.functor === ":" && head.args.length === 2 && isAtom(head.args[0])) {
    return { module: head.args[0].name, head: head.args[1] };
  }
  return { module: defaultModule, head };
}
export function clauseRefTerm(clause) {
  return makeCompound("$clause", [makeNumber(clause.id)]);
}
export function clauseToTerm(clause) {
  if (clause.body.length === 0) return cloneTerm(clause.head);
  let body = cloneTerm(clause.body[clause.body.length - 1]);
  for (let i = clause.body.length - 2; i >= 0; i--) body = makeCompound(",", [cloneTerm(clause.body[i]), body]);
  return makeCompound(":-", [cloneTerm(clause.head), body]);
}
export function indicatorListTerm(items) {
  let result = makeAtom("[]");
  for (let i = items.length - 1; i >= 0; i--) {
    const parsed = splitIndicator(items[i]);
    const term = parsed ? indicatorTerm(parsed.name, parsed.arity) : makeAtom(items[i]);
    result = makeCompound(".", [term, result]);
  }
  return result;
}
