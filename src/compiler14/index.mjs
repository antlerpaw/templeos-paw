import { builtinIndicators, isBuiltin } from "./builtins.mjs";
import { Engine, Solution } from "./engine.mjs";
import { formatClause, formatSolution, formatTerm, solutionsToTable } from "./formatter.mjs";
import { parseProgram, parseQueryString, parseTermString } from "./parser.mjs";
import { PawRepl, runReplScript } from "./repl.mjs";
import { LIBRARIES, PREDICATE_DOCS, libraryNames } from "./stdlib.mjs";
import { termFromJS, termToJS } from "./terms.mjs";
import { compileEngine } from "./wam.mjs";
export class PawProlog {
  constructor(options = {}) {
    this.engine = new Engine(options);
  }
  consult(source, options = {}) {
    return this.engine.consult(source, options);
  }
  load(source, options = {}) {
    return this.consult(source, options);
  }
  query(source, options = {}) {
    return this.engine.query(source, options);
  }
  queryAll(source, options = {}) {
    return this.engine.queryAll(source, options);
  }
  queryOnce(source, options = {}) {
    return this.engine.queryOnce(source, options);
  }
  prove(source, options = {}) {
    return this.engine.prove(source, options);
  }
  solutionsAsJS(source, options = {}) {
    return this.queryAll(source, options).map((solution) => solution.toJS());
  }
  solutionStrings(source, options = {}) {
    return this.queryAll(source, options).map((solution) => solution.format());
  }
  assertz(source, options = {}) {
    return this.engine.assertClause(source, { ...options, position: "z" });
  }
  asserta(source, options = {}) {
    return this.engine.assertClause(source, { ...options, position: "a" });
  }
  retract(source, options = {}) {
    return this.engine.retractClause(source, options);
  }
  retractAll(source, options = {}) {
    const text = String(source).trim().replace(/\.$/, "");
    return this.engine.prove(`retractall(${text})`, options);
  }
  abolish(indicatorText, options = {}) {
    return this.engine.prove(`abolish(${indicatorText})`, options);
  }
  listing(moduleName = "user") {
    return this.engine.listing(moduleName);
  }
  predicates(moduleName = "user") {
    return this.engine.database.allPredicates(moduleName);
  }
  modules() {
    return this.engine.database.moduleNames();
  }
  useLibrary(library, moduleName = "user") {
    return this.engine.useLibrary(moduleName, library);
  }
  libraries() {
    return libraryNames();
  }
  builtins() {
    return builtinIndicators();
  }
  isBuiltin(name, arity) {
    return isBuiltin(name, arity);
  }
  docs() {
    return PREDICATE_DOCS.map(([indicatorText, text]) => ({ indicator: indicatorText, text }));
  }
  parseTerm(source) {
    return parseTermString(source, { operators: this.engine.operators });
  }
  parseQuery(source) {
    return parseQueryString(source, { operators: this.engine.operators });
  }
  parseProgram(source) {
    return parseProgram(source, { operators: this.engine.operators });
  }
  formatTerm(term, options = {}) {
    return formatTerm(term, { operators: this.engine.operators, ...options });
  }
  formatClause(clause, options = {}) {
    return formatClause(clause, { operators: this.engine.operators, ...options });
  }
  formatSolution(solution, options = {}) {
    return formatSolution(solution.bindings ?? solution, { operators: this.engine.operators, ...options });
  }
  solutionsTable(source, options = {}) {
    return solutionsToTable(this.queryAll(source, options), { operators: this.engine.operators });
  }
  defineOperator(prec, type, name) {
    return this.engine.defineOperator(prec, type, name);
  }
  setFlag(name, value) {
    this.engine.setFlag(name, value);
  }
  getFlag(name) {
    return this.engine.getFlag(name);
  }
  output() {
    return this.engine.takeOutput();
  }
  peekOutput() {
    return this.engine.peekOutput();
  }
  stats() {
    return this.engine.stats();
  }
  reset() {
    this.engine.reset();
  }
  repl(options = {}) {
    return new PawRepl(this.engine, options);
  }
  runReplScript(lines) {
    return runReplScript(this.engine, lines);
  }
  compileWAM() {
    return compileEngine(this.engine);
  }
  runWAM(source, options = {}) {
    return this.compileWAM().run(source, options);
  }
  runWAMAll(source, options = {}) {
    return this.compileWAM().runAll(source, options);
  }
  wamDisassembly() {
    return this.compileWAM().disassemble();
  }
  wamStats() {
    return this.compileWAM().stats();
  }
  trace(source, options = {}) {
    const wasTracing = this.engine.tracing;
    this.engine.tracing = true;
    this.engine.traceEvents = [];
    try {
      const solutions = this.queryAll(source, options);
      return { solutions, events: [...this.engine.traceEvents] };
    } finally {
      this.engine.tracing = wasTracing;
    }
  }
  termFromJS(value) {
    return termFromJS(value);
  }
  termToJS(term) {
    return termToJS(term);
  }
}
export function createPawProlog(options = {}) {
  return new PawProlog(options);
}
export { Engine, Solution, PawRepl, runReplScript, LIBRARIES };
export * from "./terms.mjs";
export * from "./errors.mjs";
export * from "./lexer.mjs";
export * from "./parser.mjs";
export * from "./unify.mjs";
export * from "./arithmetic.mjs";
export * from "./database.mjs";
export * from "./dcg.mjs";
export * from "./formatter.mjs";
export * from "./stdlib.mjs";
export * from "./builtins.mjs";
export * from "./wam.mjs";
export { Engine as PawEngine } from "./engine.mjs";
