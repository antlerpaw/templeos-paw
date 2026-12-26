import { parse, parseExpression, Parser } from "./parser.mjs";
import { checkFile, formatDiagnostics } from "./checker.mjs";
import { Interpreter } from "./interpreter.mjs";
import { Runtime, PawPanic, DeadlockError } from "./scheduler.mjs";
import { RaceDetector } from "./race.mjs";
import { formatFile } from "./formatter.mjs";
import { unwrapValue } from "./values.mjs";
import { isTuple } from "./stdlib.mjs";
export { lex, Lexer, PawSyntaxError } from "./lexer.mjs";
export { parse, parseExpression, parseStatement, Parser } from "./parser.mjs";
export { checkFile, Checker, formatDiagnostics } from "./checker.mjs";
export { Interpreter, Frame } from "./interpreter.mjs";
export { Runtime, PawPanic, DeadlockError, createRuntime } from "./scheduler.mjs";
export { RaceDetector } from "./race.mjs";
export { formatFile, Formatter, formatExpr, formatStmt } from "./formatter.mjs";
export { PawChan, makeChan } from "./channel.mjs";
export {
  PawSlice, PawMap, PawStruct, PawError, PawFunc, PawBuiltin, PawPackage,
  formatValue, unwrapValue, wrapValue, typeNameOf,
} from "./values.mjs";
export { getPackage, knownPackages, sprintf } from "./stdlib.mjs";
export { typeToString } from "./types.mjs";
export * as ast from "./ast.mjs";
export class PawCompileError extends Error {
  constructor(diagnostics) {
    super(`compile failed:\n${formatDiagnostics(diagnostics)}`);
    this.name = "PawCompileError";
    this.diagnostics = diagnostics;
    this.errors = diagnostics.errors;
  }
}
export function compile(source, options = {}) {
  const file = parse(source);
  const diagnostics = checkFile(file, options);
  if (diagnostics.errors.length && options.strict !== false) {
    throw new PawCompileError(diagnostics);
  }
  return {
    file,
    diagnostics,
    ok: diagnostics.ok,
    format: () => formatFile(file),
    run: (runOptions = {}) => runFile(file, diagnostics, { ...options, ...runOptions }),
  };
}
export function check(source, options = {}) {
  const file = parse(source);
  return checkFile(file, options);
}
export function format(source, options = {}) {
  const file = typeof source === "string" ? parse(source) : source;
  return formatFile(file, options);
}
function unwrapResult(value) {
  if (isTuple(value)) return value.values.map(unwrapValue);
  return unwrapValue(value);
}
export function runFile(file, diagnostics, options = {}) {
  const race = new RaceDetector(options.race !== false);
  const runtime = new Runtime({
    race,
    seed: options.seed,
    maxSteps: options.maxSteps,
    onOutput: options.onOutput,
    typeEnv: diagnostics ? diagnostics.typeEnv : null,
  });
  const interp = new Interpreter(file, runtime, {
    typeEnv: diagnostics ? diagnostics.typeEnv : undefined,
  });
  const entry = options.entry ?? "main";
  try {
    const gen = entry === "main" ? interp.runMain() : interp.runFunction(entry, options.args ?? []);
    const stats = runtime.run(gen, entry);
    return {
      ok: true,
      output: stats.output,
      value: unwrapResult(stats.result),
      rawValue: stats.result,
      virtualTime: stats.virtualTime,
      goroutines: stats.goroutines,
      completed: stats.completed,
      steps: stats.steps,
      blocked: stats.blocked,
      races: race.races,
      raceReport: race.report(),
      stats: runtime.stats(),
      runtime,
      interpreter: interp,
    };
  } catch (err) {
    err.output = runtime.outputText();
    err.virtualTime = runtime.virtualTime;
    err.races = race.races;
    err.stats = runtime.stats();
    if (options.catchErrors) {
      return {
        ok: false,
        error: err,
        output: err.output,
        value: null,
        virtualTime: err.virtualTime,
        goroutines: runtime.spawnCount,
        races: race.races,
        raceReport: race.report(),
        deadlock: err instanceof DeadlockError ? err.blocked : null,
        stats: runtime.stats(),
        runtime,
        interpreter: interp,
      };
    }
    throw err;
  }
}
export function run(source, options = {}) {
  const compiled = compile(source, options);
  return compiled.run(options);
}
export const DEFAULT_IMPORTS = [
  "fmt", "strings", "math", "sort", "time", "sync", "context",
  "errors", "strconv", "rand",
];
function wrapSource(body, decls = "", imports = DEFAULT_IMPORTS) {
  const importBlock = imports.length
    ? `import (${imports.map((p) => JSON.stringify(p === "rand" ? "math/rand" : p)).join(" ")})`
    : "";
  return `package main\n${importBlock}\n${decls}\nfunc __paw_eval() any {\n${body}\n}\n`;
}
export function evaluate(source, options = {}) {
  const result = evaluateWithOutput(source, options);
  return result.value;
}
export function evaluateWithOutput(source, options = {}) {
  const text = String(source).trim();
  if (/^package\s/.test(text)) {
    const result = run(text, options);
    return { value: result.value, output: result.output, races: result.races, virtualTime: result.virtualTime };
  }
  let isExpression = false;
  try {
    parseExpression(text);
    isExpression = true;
  } catch {
    isExpression = false;
  }
  const body = isExpression ? `return (${text})` : `${text}\nreturn nil`;
  const wrapped = wrapSource(body, options.decls ?? "", options.imports ?? DEFAULT_IMPORTS);
  const file = parse(wrapped);
  const diagnostics = checkFile(file, { ...options, strict: false });
  const result = runFile(file, diagnostics, { ...options, entry: "__paw_eval" });
  return {
    value: result.value,
    output: result.output,
    races: result.races,
    virtualTime: result.virtualTime,
    diagnostics,
  };
}
export class Repl {
  constructor(options = {}) {
    this.options = options;
    this.decls = [];
    this.imports = [...DEFAULT_IMPORTS];
    this.history = [];
    this.lastOutput = "";
  }
  addImport(path) {
    const alias = path.split("/").at(-1);
    if (!this.imports.includes(alias)) this.imports.push(alias);
  }
  eval(input) {
    const text = String(input).trim();
    if (!text) return { value: null, output: "" };
    this.history.push(text);
    if (/^import\s/.test(text)) {
      const match = /"([^"]+)"/.exec(text);
      if (match) this.addImport(match[1]);
      return { value: null, output: "" };
    }
    if (/^package\s/.test(text)) return { value: null, output: "" };
    if (/^(func|type)\s/.test(text) || /^(var|const)\s/.test(text)) {
      this.decls.push(text);
      try {
        const wrapped = wrapSource("return nil", this.decls.join("\n"), this.imports);
        const file = parse(wrapped);
        const diagnostics = checkFile(file, { strict: false });
        if (diagnostics.errors.length) throw new PawCompileError(diagnostics);
      } catch (err) {
        this.decls.pop();
        throw err;
      }
      return { value: null, output: "" };
    }
    const shortDecl = /^([A-Za-z_][A-Za-z0-9_]*(?:\s*,\s*[A-Za-z_][A-Za-z0-9_]*)*)\s*:=/.exec(text);
    if (shortDecl && !text.includes("\n")) {
      const asVar = text.replace(":=", "=");
      const decl = `var ${asVar}`;
      const trialDecls = [...this.decls, decl];
      const wrapped = wrapSource("return nil", trialDecls.join("\n"), this.imports);
      const file = parse(wrapped);
      const diagnostics = checkFile(file, { strict: false });
      const result = runFile(file, diagnostics, { ...this.options, entry: "__paw_eval" });
      this.decls = trialDecls;
      this.lastOutput = result.output;
      return { value: null, output: result.output, races: result.races };
    }
    const result = evaluateWithOutput(text, {
      ...this.options,
      decls: this.decls.join("\n"),
      imports: this.imports,
    });
    this.lastOutput = result.output;
    return result;
  }
  evalToString(input) {
    const result = this.eval(input);
    if (result.output) return result.output;
    if (result.value === null || result.value === undefined) return "";
    return `${JSON.stringify(result.value)}\n`;
  }
  reset() {
    this.decls = [];
    this.history = [];
    this.lastOutput = "";
  }
  source() {
    return wrapSource("return nil", this.decls.join("\n"), this.imports);
  }
}
export function createRepl(options = {}) {
  return new Repl(options);
}
export function runWithRaceReport(source, options = {}) {
  const result = run(source, { ...options, race: true });
  return { ...result, hasRaces: result.races.length > 0 };
}
export function detectDeadlock(source, options = {}) {
  const result = run(source, { ...options, catchErrors: true });
  return {
    deadlock: Boolean(result.deadlock),
    blocked: result.deadlock ?? [],
    output: result.output,
    error: result.error ?? null,
  };
}
export const VERSION = "pawgo-1.0.0";
export function version() {
  return VERSION;
}
export { Parser as PawParser };
