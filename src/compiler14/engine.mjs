import { BUILTINS, getBuiltin, isBuiltin } from "./builtins.mjs";
import { Database, splitIndicator } from "./database.mjs";
import { expandDCG } from "./dcg.mjs";
import { InferenceLimitError, PawError, PrologThrow, existenceError, instantiationError, typeError } from "./errors.mjs";
import { formatClause, formatSolution, formatTerm } from "./formatter.mjs";
import { OperatorTable, Parser, flattenConjunction, parseProgram, parseQueryString, parseTermString } from "./parser.mjs";
import { LIBRARIES, STDLIB_EXPORTS, STDLIB_SOURCE } from "./stdlib.mjs";
import { cloneTerm, functorOf, indicator, indicatorTerm, isAtom, isCompound, isNumber, isString, isVar, makeAtom, makeCompound, properListToArray, termToJS } from "./terms.mjs";
import { Env, unify } from "./unify.mjs";
export class Solution {
  constructor(bindings, env) {
    this.bindings = bindings;
    this.env = env;
  }
  get(name) {
    return this.bindings.get(name);
  }
  has(name) {
    return this.bindings.has(name);
  }
  names() {
    return [...this.bindings.keys()];
  }
  format(options = {}) {
    return formatSolution(this.bindings, options);
  }
  toJS() {
    const out = {};
    for (const [name, term] of this.bindings.entries()) out[name] = termToJS(term);
    return out;
  }
  toString() {
    return this.format();
  }
}
export class Engine {
  constructor(options = {}) {
    this.database = new Database();
    this.operators = new OperatorTable();
    this.output = [];
    this.onOutput = options.onOutput ?? null;
    this.tracing = Boolean(options.trace);
    this.traceHandler = options.traceHandler ?? null;
    this.traceEvents = [];
    this.spyPoints = new Set();
    this.halted = false;
    this.steps = 0;
    this.inferenceLimit = options.inferenceLimit ?? 1000000;
    this.maxDepth = options.maxDepth ?? 5000;
    this.flags = new Map([
      ["unknown", options.unknown ?? "error"],
      ["occurs_check", "false"],
      ["version", "PawProlog 1.0"],
      ["bounded", "false"],
      ["max_integer", 9007199254740991],
      ["min_integer", -9007199254740991],
      ["dialect", "paw"],
      ["encoding", "utf8"],
    ]);
    if (options.loadStdlib !== false) this.loadStdlib();
  }
  loadStdlib() {
    this.database.declareModule("paw_stdlib", STDLIB_EXPORTS);
    this.consultInto(STDLIB_SOURCE, "paw_stdlib", { skipInitialization: true });
    this.database.importAllExports("user", "paw_stdlib");
  }
  reset() {
    this.database = new Database();
    this.operators = new OperatorTable();
    this.output = [];
    this.steps = 0;
    this.halted = false;
    this.traceEvents = [];
    this.spyPoints.clear();
    this.loadStdlib();
  }
  useLibrary(moduleName, library) {
    const info = LIBRARIES.get(library);
    if (!info) existenceError("library", makeAtom(library));
    for (const item of info.exports) {
      const parsed = splitIndicator(item);
      if (parsed) this.database.importPredicate(moduleName, parsed.name, parsed.arity, "paw_stdlib");
    }
    return info.exports.length;
  }
  consult(source, options = {}) {
    return this.consultInto(source, options.module ?? "user", options);
  }
  consultInto(source, moduleName, options = {}) {
    const parser = new Parser(source, { operators: this.operators });
    let currentModule = moduleName;
    let clauseCount = 0;
    let directiveCount = 0;
    let queryCount = 0;
    const initializations = [];
    for (;;) {
      const item = parser.parseNextItem();
      if (!item) break;
      if (item.kind === "directive") {
        directiveCount++;
        const result = this.handleDirective(item.goal, currentModule, initializations);
        if (result?.module) currentModule = result.module;
      } else if (item.kind === "clause") {
        this.database.assertClause(currentModule, item.head, item.body, "z");
        clauseCount++;
      } else if (item.kind === "dcg") {
        const expanded = expandDCG(item.head, item.bodyTerm);
        this.database.assertClause(currentModule, expanded.head, expanded.body, "z");
        clauseCount++;
      } else if (item.kind === "query") {
        queryCount++;
        this.runGoalsOnce(item.goals, currentModule);
      }
    }
    if (!options.skipInitialization) {
      for (const goal of initializations) this.runGoalsOnce([goal], currentModule);
    }
    return { clauses: clauseCount, directives: directiveCount, queries: queryCount, module: currentModule };
  }
  handleDirective(goal, moduleName, initializations) {
    const term = goal;
    if (isCompound(term) && term.functor === "module" && term.args.length >= 1) {
      const name = atomName(term.args[0]);
      const exportsList = term.args.length > 1 ? exportListFromTerm(term.args[1]) : [];
      this.database.declareModule(name, exportsList);
      this.database.importAllExports(name, "paw_stdlib");
      return { module: name };
    }
    if (isCompound(term) && ["dynamic", "discontiguous", "multifile", "volatile", "thread_local", "public"].includes(term.functor) && term.args.length === 1) {
      for (const target of indicatorTargets(term.args[0])) {
        const entry = this.database.ensureModule(target.module ?? moduleName).entry(target.name, target.arity, true);
        if (term.functor === "dynamic" || term.functor === "volatile" || term.functor === "thread_local") entry.dynamic = true;
        if (term.functor === "discontiguous") entry.discontiguous = true;
        if (term.functor === "multifile") entry.multifile = true;
        if (term.functor === "public") entry.exported = true;
      }
      return null;
    }
    if (isCompound(term) && term.functor === "use_module" && term.args.length === 1) {
      const arg = term.args[0];
      if (isCompound(arg) && arg.functor === "library" && arg.args.length === 1) {
        this.useLibrary(moduleName, atomName(arg.args[0]));
        return null;
      }
      if (isAtom(arg)) {
        this.database.importAllExports(moduleName, arg.name);
        return null;
      }
    }
    if (isCompound(term) && term.functor === "initialization" && term.args.length >= 1) {
      initializations.push(term.args[0]);
      return null;
    }
    if (isCompound(term) && ["meta_predicate", "style_check", "ensure_loaded", "autoload", "set_prolog_flag"].includes(term.functor)) {
      if (term.functor === "set_prolog_flag") this.runGoalsOnce([term], moduleName);
      return null;
    }
    if (isCompound(term) && term.functor === "op" && term.args.length === 3) {
      this.runGoalsOnce([term], moduleName);
      return null;
    }
    this.runGoalsOnce(flattenConjunction(term), moduleName);
    return null;
  }
  runGoalsOnce(goals, moduleName) {
    const env = new Env();
    const context = { env, module: moduleName, cutToken: { cut: false }, depth: 0 };
    const iterator = this.solveGoals(goals, context);
    const first = iterator.next();
    return !first.done;
  }
  makeBuiltinContext(context) {
    return {
      engine: this,
      env: context.env,
      module: context.module,
      cutToken: context.cutToken,
      depth: context.depth,
      solveTerm: (term, module, cutToken, depth) => this.solveTerm(term, { env: context.env, module, cutToken, depth }),
      solveGoals: (goals, module, cutToken, depth) => this.solveGoals(goals, { env: context.env, module, cutToken, depth }),
    };
  }
  *solveGoals(goals, context) {
    if (goals.length === 0) {
      yield true;
      return;
    }
    const [first, ...rest] = goals;
    for (const _ of this.solveTerm(first, context)) {
      yield* this.solveGoals(rest, context);
      if (context.cutToken.cut) break;
    }
  }
  *solveTerm(term, context) {
    this.steps++;
    if (this.steps > this.inferenceLimit) throw new InferenceLimitError(this.inferenceLimit);
    if (context.depth > this.maxDepth) throw new PawError(`Maximum goal depth ${this.maxDepth} exceeded`);
    const shouldTrace = this.shouldTrace(term, context);
    if (shouldTrace) this.emitTrace("call", term, context);
    let yielded = false;
    for (const _ of this.solveTermInner(term, context)) {
      yielded = true;
      if (shouldTrace) this.emitTrace("exit", term, context);
      yield true;
      if (shouldTrace) this.emitTrace("redo", term, context);
    }
    if (!yielded && shouldTrace) this.emitTrace("fail", term, context);
  }
  shouldTrace(term, context) {
    if (!this.tracing && this.spyPoints.size === 0) return false;
    const resolved = context.env.deref(term);
    const f = functorOf(resolved);
    if (!f) return false;
    if (this.spyPoints.size > 0 && !this.spyPoints.has(indicator(f.name, f.arity))) return false;
    return true;
  }
  emitTrace(port, term, context) {
    const event = {
      port,
      goal: formatTerm(context.env.instantiate(term)),
      depth: context.depth,
      module: context.module,
      step: this.steps,
    };
    this.traceEvents.push(event);
    if (typeof this.traceHandler === "function") this.traceHandler(event);
  }
  *solveTermInner(term, context) {
    const resolved = context.env.deref(term);
    if (isVar(resolved)) instantiationError();
    if (isNumber(resolved) || isString(resolved)) typeError("callable", resolved);
    if (isCompound(resolved) && resolved.functor === "," && resolved.args.length === 2) {
      yield* this.solveGoals(flattenConjunction(resolved), context);
      return;
    }
    if (isCompound(resolved) && resolved.functor === ";" && resolved.args.length === 2) {
      yield* this.solveDisjunction(resolved.args[0], resolved.args[1], context);
      return;
    }
    if (isCompound(resolved) && resolved.functor === "->" && resolved.args.length === 2) {
      yield* this.solveIfThenElse(resolved.args[0], resolved.args[1], null, context, false);
      return;
    }
    if (isCompound(resolved) && resolved.functor === "*->" && resolved.args.length === 2) {
      yield* this.solveIfThenElse(resolved.args[0], resolved.args[1], null, context, true);
      return;
    }
    if (isCompound(resolved) && resolved.functor === ":" && resolved.args.length === 2) {
      const moduleTerm = context.env.deref(resolved.args[0]);
      if (!isAtom(moduleTerm)) typeError("atom", moduleTerm);
      yield* this.solveTerm(resolved.args[1], { ...context, module: moduleTerm.name, depth: context.depth + 1 });
      return;
    }
    if (isCompound(resolved) && resolved.functor === "{}" && resolved.args.length === 1) {
      yield* this.solveTerm(resolved.args[0], context);
      return;
    }
    const f = functorOf(resolved);
    if (!f) typeError("callable", resolved);
    const builtin = getBuiltin(f.name, f.arity);
    if (builtin) {
      const args = isCompound(resolved) ? resolved.args : [];
      yield* builtin(this.makeBuiltinContext(context), args);
      return;
    }
    yield* this.solveUserPredicate(resolved, f, context);
  }
  *solveDisjunction(left, right, context) {
    const leftTerm = context.env.deref(left);
    if (isCompound(leftTerm) && leftTerm.functor === "->" && leftTerm.args.length === 2) {
      yield* this.solveIfThenElse(leftTerm.args[0], leftTerm.args[1], right, context, false);
      return;
    }
    if (isCompound(leftTerm) && leftTerm.functor === "*->" && leftTerm.args.length === 2) {
      yield* this.solveIfThenElse(leftTerm.args[0], leftTerm.args[1], right, context, true);
      return;
    }
    for (const _ of this.solveTerm(left, context)) {
      yield true;
      if (context.cutToken.cut) return;
    }
    if (context.cutToken.cut) return;
    yield* this.solveTerm(right, context);
  }
  *solveIfThenElse(condition, thenGoal, elseGoal, context, soft) {
    const mark = context.env.mark();
    const iterator = this.solveTerm(condition, { ...context, cutToken: { cut: false }, depth: context.depth + 1 });
    if (soft) {
      let any = false;
      for (const _ of iterator) {
        any = true;
        yield* this.solveTerm(thenGoal, context);
        if (context.cutToken.cut) break;
      }
      context.env.undo(mark);
      if (!any && elseGoal) yield* this.solveTerm(elseGoal, context);
      return;
    }
    const first = iterator.next();
    if (first.done) {
      context.env.undo(mark);
      if (elseGoal) yield* this.solveTerm(elseGoal, context);
      return;
    }
    yield* this.solveTerm(thenGoal, context);
    context.env.undo(mark);
  }
  *solveUserPredicate(callTerm, f, context) {
    const resolved = this.database.resolve(context.module, f.name, f.arity);
    if (!resolved) {
      if (this.flags.get("unknown") === "fail") return;
      existenceError("procedure", indicatorTerm(f.name, f.arity));
    }
    if (resolved.entry.liveClauses().length === 0) return;
    const args = isCompound(callTerm) ? callTerm.args : [];
    const candidates = resolved.entry.matchingClauses(args, context.env);
    for (const clause of candidates) {
      if (clause.retracted) continue;
      const mark = context.env.mark();
      const varMap = new Map();
      const freshHead = cloneTerm(clause.head, varMap);
      const freshBody = clause.body.map((goal) => cloneTerm(goal, varMap));
      if (unify(callTerm, freshHead, context.env, { occursCheck: this.flags.get("occurs_check") === "true" })) {
        const clauseToken = { cut: false };
        const bodyContext = { env: context.env, module: resolved.module, cutToken: clauseToken, depth: context.depth + 1 };
        yield* this.solveGoals(freshBody, bodyContext);
        context.env.undo(mark);
        if (clauseToken.cut) break;
      } else {
        context.env.undo(mark);
      }
    }
  }
  *query(source, options = {}) {
    const parsed = typeof source === "string" ? parseQueryString(source, { operators: this.operators }) : { goals: flattenConjunction(source), vars: options.vars ?? [] };
    const env = new Env();
    const context = { env, module: options.module ?? "user", cutToken: { cut: false }, depth: 0 };
    this.steps = 0;
    for (const _ of this.solveGoals(parsed.goals, context)) {
      yield new Solution(env.solutionFor(parsed.vars), env);
      if (this.halted) break;
    }
  }
  queryAll(source, options = {}) {
    const limit = options.limit ?? 1000;
    const results = [];
    for (const solution of this.query(source, options)) {
      results.push(solution);
      if (results.length >= limit) break;
    }
    return results;
  }
  queryOnce(source, options = {}) {
    for (const solution of this.query(source, options)) return solution;
    return null;
  }
  prove(source, options = {}) {
    return this.queryOnce(source, options) !== null;
  }
  assertClause(source, options = {}) {
    const items = parseProgram(source.endsWith(".") ? source : `${source}.`, { operators: this.operators });
    if (items.length !== 1 || (items[0].kind !== "clause" && items[0].kind !== "dcg")) throw new PawError("assertClause expects one clause");
    if (items[0].kind === "dcg") {
      const expanded = expandDCG(items[0].head, items[0].bodyTerm);
      return this.database.assertClause(options.module ?? "user", expanded.head, expanded.body, options.position ?? "z");
    }
    return this.database.assertClause(options.module ?? "user", items[0].head, items[0].body, options.position ?? "z");
  }
  retractClause(source, options = {}) {
    const goal = `retract(${stripFinalDot(source)})`;
    return this.prove(goal, options);
  }
  listing(moduleName = "user", target = null) {
    const record = this.database.ensureModule(moduleName);
    const lines = [];
    const entries = [...record.predicates.values()].sort((a, b) => a.indicator.localeCompare(b.indicator));
    for (const entry of entries) {
      if (target && (entry.name !== target.name || entry.arity !== target.arity)) continue;
      if (entry.dynamic) lines.push(`:- dynamic ${entry.indicator}.`);
      for (const clause of entry.liveClauses()) lines.push(formatClause(clause, { operators: this.operators }));
    }
    return lines.join("\n");
  }
  takeOutput() {
    const text = this.output.join("");
    this.output = [];
    return text;
  }
  peekOutput() {
    return this.output.join("");
  }
  setFlag(name, value) {
    this.flags.set(name, value);
  }
  getFlag(name) {
    return this.flags.get(name);
  }
  defineOperator(prec, type, name) {
    return this.operators.define(prec, type, name);
  }
  parseTerm(source) {
    return parseTermString(source, { operators: this.operators });
  }
  stats() {
    return {
      steps: this.steps,
      clauses: this.database.totalClauses(),
      modules: this.database.moduleNames().length,
      predicates: this.database.allPredicates("user").length,
      builtins: BUILTINS.size,
      output_length: this.output.join("").length,
      trace_events: this.traceEvents.length,
    };
  }
  isBuiltinPredicate(name, arity) {
    return isBuiltin(name, arity);
  }
  describeThrown(error) {
    if (error instanceof PrologThrow) return formatTerm(error.term, { operators: this.operators });
    return error?.message ?? String(error);
  }
}
function atomName(term) {
  if (isAtom(term)) return term.name;
  if (isString(term)) return term.value;
  typeError("atom", term);
}
function exportListFromTerm(term) {
  const items = properListToArray(term);
  if (!items) return [];
  const exportsList = [];
  for (const item of items) {
    if (isCompound(item) && item.functor === "/" && item.args.length === 2 && isAtom(item.args[0]) && isNumber(item.args[1])) {
      exportsList.push(indicator(item.args[0].name, item.args[1].value));
    } else if (isCompound(item) && item.functor === "op") {
      continue;
    } else if (isAtom(item)) {
      exportsList.push(indicator(item.name, 0));
    }
  }
  return exportsList;
}
function indicatorTargets(term) {
  const items = properListToArray(term);
  const list = items ?? [term];
  const targets = [];
  for (const item of list) {
    if (isCompound(item) && item.functor === ":" && item.args.length === 2) {
      const inner = indicatorTargets(item.args[1]);
      for (const target of inner) targets.push({ ...target, module: atomName(item.args[0]) });
    } else if (isCompound(item) && item.functor === "/" && item.args.length === 2) {
      targets.push({ name: atomName(item.args[0]), arity: item.args[1].value });
    } else if (isCompound(item) && item.functor === "," && item.args.length === 2) {
      targets.push(...indicatorTargets(item.args[0]), ...indicatorTargets(item.args[1]));
    }
  }
  return targets;
}
function stripFinalDot(source) {
  const text = String(source).trim();
  return text.endsWith(".") ? text.slice(0, -1) : text;
}
export { makeAtom, makeCompound };
