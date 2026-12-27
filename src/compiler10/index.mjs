import { Interpreter } from "./interpreter.mjs";
import { parse } from "./parser.mjs";
import { tokenize } from "./lexer.mjs";
import { formatPawRuby, Formatter } from "./formatter.mjs";
import { createRepl, PawRubyRepl, analyzeCompleteness } from "./repl.mjs";
import { PawRubyError, PawSyntaxError, PawRuntimeError } from "./errors.mjs";
import {
  PawArray, PawClass, PawFloat, PawHash, PawObject, PawProc, PawRange, PawRegexp,
  PawString, PawSymbol, internSymbol, inspectBasic, toJSValue, fromJSValue,
} from "./values.mjs";
export const PAWRUBY_VERSION = "1.0.0";
export const PAWRUBY_ENGINE = "pawruby-compiler10";
export function createInterpreter(host = {}) {
  return new Interpreter(host);
}
export function runPawRuby(source, host = {}) {
  const interpreter = host && host.interpreter instanceof Interpreter
    ? host.interpreter
    : new Interpreter(host || {});
  const filename = host && host.filename ? host.filename : "(pawruby)";
  const outputBefore = interpreter.runtime.outputChunks.length;
  try {
    const result = interpreter.run(String(source), filename);
    const output = interpreter.runtime.outputChunks.slice(outputBefore).join("");
    return {
      ok: true,
      value: interpreter.runtime.toJS(result),
      result,
      inspected: interpreter.runtime.inspect(result),
      output,
      stdout: output,
      interpreter,
      runtime: interpreter.runtime,
      error: null,
    };
  } catch (error) {
    const output = interpreter.runtime.outputChunks.slice(outputBefore).join("");
    if (error instanceof PawRubyError && error.output === null) {
      error.output = output;
    }
    throw error;
  }
}
export function tryRunPawRuby(source, host = {}) {
  try {
    return runPawRuby(source, host);
  } catch (error) {
    const output = error instanceof PawRubyError && error.output ? error.output : "";
    return {
      ok: false,
      value: null,
      result: null,
      inspected: null,
      output,
      stdout: output,
      interpreter: null,
      runtime: null,
      error,
      errorMessage: error instanceof PawRubyError ? error.format() : String(error && error.message ? error.message : error),
    };
  }
}
export function evalPawRuby(source, host = {}) {
  return runPawRuby(source, host).value;
}
export function parsePawRuby(source, filename = "(pawruby)") {
  return parse(String(source), filename);
}
export function tokenizePawRuby(source, filename = "(pawruby)") {
  return tokenize(String(source), filename);
}
export { formatPawRuby, Formatter, createRepl, PawRubyRepl, analyzeCompleteness };
export { Interpreter, PawRubyError, PawSyntaxError, PawRuntimeError };
export {
  PawArray, PawClass, PawFloat, PawHash, PawObject, PawProc, PawRange, PawRegexp,
  PawString, PawSymbol, internSymbol, inspectBasic, toJSValue, fromJSValue,
};
export function inspectValue(value) {
  return inspectBasic(value);
}
export default {
  PAWRUBY_VERSION,
  PAWRUBY_ENGINE,
  createInterpreter,
  runPawRuby,
  tryRunPawRuby,
  evalPawRuby,
  parsePawRuby,
  tokenizePawRuby,
  formatPawRuby,
  createRepl,
  inspectValue,
};
