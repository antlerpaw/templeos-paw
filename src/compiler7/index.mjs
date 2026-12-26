import { parse } from "./parser.mjs";
import { check } from "./checker.mjs";
import { Interpreter } from "./interpreter.mjs";
import { optimize } from "./optimizer.mjs";
import { prettyPrint } from "./pretty.mjs";
import { DiagnosticBag, PawCompileError } from "./diagnostics.mjs";
import { showValue, toJS } from "./values.mjs";
import { showType } from "./types.mjs";
export { parse } from "./parser.mjs";
export { tokenize } from "./lexer.mjs";
export { check, Checker } from "./checker.mjs";
export { Interpreter, createInterpreter } from "./interpreter.mjs";
export { optimize, Optimizer } from "./optimizer.mjs";
export { prettyPrint, PrettyPrinter } from "./pretty.mjs";
export { PawDiagnostic, PawCompileError, PawRuntimeError, DiagnosticBag } from "./diagnostics.mjs";
export { showValue, toJS, deepEqual } from "./values.mjs";
export { showType } from "./types.mjs";
export {
  stateHandler, stateHandlerWithFinal, readerHandler, writerHandler,
  exceptionHandler, optionHandler, asyncHandler, nondetHandler, choiceHandler,
} from "./effects.mjs";
export function compile(source, options = {}) {
  const bag = new DiagnosticBag(source);
  const { program } = parse(source, bag);
  let checked = null;
  if (options.check !== false && !bag.hasErrors()) {
    checked = check(program, source, bag);
  }
  let finalProgram = program;
  let optimizerStats = null;
  if (options.optimize) {
    const result = optimize(program, options.optimize === true ? {} : options.optimize);
    finalProgram = result.program;
    optimizerStats = result.stats;
  }
  return {
    program: finalProgram,
    originalProgram: program,
    diagnostics: bag.items,
    type: checked?.type ?? null,
    typeString: checked?.type ? showType(checked.type) : null,
    effects: checked?.effects ?? null,
    optimizerStats,
    hasErrors: bag.hasErrors(),
  };
}
export function runPawScala(source, options = {}) {
  const compiled = compile(source, options);
  if (compiled.hasErrors) {
    throw new PawCompileError(compiled.diagnostics, source);
  }
  const output = options.output ?? [];
  const interpreter = options.interpreter ?? new Interpreter({ output, input: options.input ?? [] });
  const value = interpreter.runProgram(compiled.program);
  return {
    value,
    jsValue: toJS(value),
    shown: showValue(value),
    output,
    diagnostics: compiled.diagnostics,
    type: compiled.type,
    typeString: compiled.typeString,
    effects: compiled.effects,
    optimizerStats: compiled.optimizerStats,
    program: compiled.program,
    interpreter,
  };
}
export function evalPawScala(source, options = {}) {
  return runPawScala(source, options).value;
}
export function checkSource(source) {
  const compiled = compile(source);
  return {
    ok: !compiled.hasErrors,
    diagnostics: compiled.diagnostics,
    type: compiled.type,
    typeString: compiled.typeString,
    effects: compiled.effects,
  };
}
export function formatSource(source) {
  const bag = new DiagnosticBag(source);
  const { program } = parse(source, bag);
  if (bag.hasErrors()) throw new PawCompileError(bag.items, source);
  return prettyPrint(program);
}
export class Repl {
  constructor(options = {}) {
    this.output = [];
    this.interpreter = new Interpreter({ output: this.output, input: options.input ?? [] });
    this.history = [];
    this.checkTypes = options.check !== false;
    this.optimizeCode = options.optimize ?? false;
    this.lastValue = null;
    this.lastType = null;
    this.knownNames = new Map();
  }
  eval(source) {
    const outputBefore = this.output.length;
    const bag = new DiagnosticBag(source);
    const { program } = parse(source, bag);
    let type = null;
    if (this.checkTypes && !bag.hasErrors()) {
      const checked = check(program, source, bag, { known: this.knownNames });
      type = checked.type;
    }
    if (bag.hasErrors()) {
      const entry = { source, ok: false, diagnostics: bag.items, output: [], value: null, shown: null, type: null };
      this.history.push(entry);
      return entry;
    }
    let finalProgram = program;
    if (this.optimizeCode) finalProgram = optimize(program).program;
    try {
      const value = this.interpreter.runProgram(finalProgram);
      const entry = {
        source,
        ok: true,
        value,
        jsValue: toJS(value),
        shown: showValue(value),
        output: this.output.slice(outputBefore),
        diagnostics: bag.items,
        type,
        typeString: type ? showType(type) : null,
      };
      this.history.push(entry);
      for (const item of program.items) {
        if (item.name && ["ValDecl", "VarDecl", "DefDecl", "ClassDecl", "TraitDecl", "ObjectDecl"].includes(item.kind)) {
          this.knownNames.set(item.name, item.type ?? item.returnType ?? null);
        }
      }
      this.lastValue = value;
      this.lastType = type;
      return entry;
    } catch (err) {
      const entry = {
        source,
        ok: false,
        error: err,
        message: err.message,
        output: this.output.slice(outputBefore),
        diagnostics: bag.items,
        value: null,
        shown: null,
        type,
      };
      this.history.push(entry);
      return entry;
    }
  }
  evalOrThrow(source) {
    const entry = this.eval(source);
    if (!entry.ok) {
      if (entry.diagnostics?.some((d) => d.severity === "error")) {
        throw new PawCompileError(entry.diagnostics, source);
      }
      throw entry.error ?? new Error(entry.message ?? "repl evaluation failed");
    }
    return entry.value;
  }
  define(name, value) {
    this.interpreter.globalEnv.define(name, value);
    return this;
  }
  get(name) {
    return this.interpreter.globalEnv.get(name);
  }
  names() {
    return this.interpreter.globalEnv.names();
  }
  reset() {
    this.output = [];
    this.interpreter = new Interpreter({ output: this.output });
    this.history = [];
    this.lastValue = null;
    this.lastType = null;
    this.knownNames = new Map();
    return this;
  }
  banner() {
    return "PawScala REPL (TempleOS-paw compiler7) - algebraic effects, sealed classes, pattern matching";
  }
}
export function createRepl(options = {}) {
  return new Repl(options);
}
export const VERSION = "run14-compiler7-1.0.0";
export const LANGUAGE_NAME = "PawScala";
