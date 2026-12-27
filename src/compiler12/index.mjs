import { Interpreter, createInterpreter } from "./evaluator.mjs";
import { read, readAll, parenBalance, tokenize, Reader } from "./reader.mjs";
import { printValue, displayValue, writeValue, prettyPrint, formatSource, formatLisp } from "./printer.mjs";
import { compileToBytecode, compileAllToBytecode, runBytecode, evalBytecode, compareEvalVsBytecode, disassemble, bytecodeStats, BytecodeVM, Compiler, Op } from "./bytecode.mjs";
import { createRepl, runRepl, replEvalLines, Repl } from "./repl.mjs";
import { toJS, fromJS, sym, keyword, gensym, cons, list, NIL, PawLispError } from "./values.mjs";
export function evalLisp(source, interp = null) {
  const interpreter = interp ?? createInterpreter();
  const result = interpreter.evalSource(source);
  return interpreter.primary(result);
}
export function evalLispToJS(source, interp = null) {
  return toJS(evalLisp(source, interp));
}
export function evalAllLisp(source, interp = null) {
  const interpreter = interp ?? createInterpreter();
  return interpreter.evalAllSource(source).map((value) => interpreter.primary(value));
}
export function evalForm(form, interp = null) {
  const interpreter = interp ?? createInterpreter();
  return interpreter.primary(interpreter.eval(form));
}
export function macroexpandLisp(source, interp = null) {
  const interpreter = interp ?? createInterpreter();
  const form = typeof source === "string" ? read(source) : source;
  return interpreter.macroexpand(form);
}
export function macroexpand1Lisp(source, interp = null) {
  const interpreter = interp ?? createInterpreter();
  const form = typeof source === "string" ? read(source) : source;
  return interpreter.macroexpand1(form);
}
export function formatLispSource(source) {
  return formatSource(source, readAll);
}
export function compareBytecode(source) {
  return compareEvalVsBytecode(source, () => createInterpreter());
}
export function makeInterpreter(options) {
  return createInterpreter(options);
}
export {
  Interpreter,
  createInterpreter,
  read,
  readAll,
  parenBalance,
  tokenize,
  Reader,
  printValue,
  displayValue,
  writeValue,
  prettyPrint,
  formatLisp,
  compileToBytecode,
  compileAllToBytecode,
  runBytecode,
  evalBytecode,
  compareEvalVsBytecode,
  disassemble,
  bytecodeStats,
  BytecodeVM,
  Compiler,
  Op,
  createRepl,
  runRepl,
  replEvalLines,
  Repl,
  toJS,
  fromJS,
  sym,
  keyword,
  gensym,
  cons,
  list,
  NIL,
  PawLispError,
};
export * from "./values.mjs";
export * from "./clos.mjs";
export const VERSION = "19.0-compiler12";
export const MODULE_NAME = "compiler12-pawlisp";
export default {
  evalLisp,
  evalLispToJS,
  evalAllLisp,
  createInterpreter,
  read,
  readAll,
  printValue,
  displayValue,
  prettyPrint,
  formatLisp,
  formatLispSource,
  compileToBytecode,
  evalBytecode,
  compareBytecode,
  createRepl,
  runRepl,
  toJS,
  fromJS,
  VERSION,
};
