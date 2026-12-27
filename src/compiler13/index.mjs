// PawForth compiler13: a forth-like stack language for TempleOS-paw.
//
//   import { createPawForth } from "./index.mjs";
//   const vm = createPawForth();
//   vm.run(": SQUARE DUP * ; 7 SQUARE .");   // prints "49 "
//   vm.stack;                                 // []
//
// The interpreter has a data stack, a return stack and a separate
// floating-point stack; a dictionary with wordlists; a compiler for
// colon definitions with immediate words, locals and quotations;
// structured control flow; variables, constants, values, deferred and
// created words; strings; a virtual file system; exceptions with
// CATCH/THROW; a standard library written in PawForth itself; plus a
// decompiler, a source formatter and a REPL.
import { PawForth, createVm, instructionToString } from "./vm.mjs";
import {
  installStackWords,
  installArithmeticWords,
  installComparisonWords,
  installMemoryWords,
} from "./words-stack-arith.mjs";
import {
  installStringWords,
  installIoWords,
  installFileWords,
} from "./words-string-io.mjs";
import { installFloatWords } from "./words-float.mjs";
import { installAllCompilerWords } from "./words-compiler.mjs";
import { installStdlib, STDLIB_SOURCE, STDLIB_LINES } from "./stdlib.mjs";
import { PawForthRepl, createRepl as createReplForVm } from "./repl.mjs";
import { decompile, disassemble, disassembleText, wordInfo } from "./decompiler.mjs";
import { formatForth, minifyForth, lintForth } from "./formatter.mjs";

export const VERSION = "1.0.0";
export const NAME = "PawForth compiler13";

export function installAllWords(vm, options = {}) {
  installStackWords(vm);
  installArithmeticWords(vm);
  installComparisonWords(vm);
  installMemoryWords(vm);
  installStringWords(vm);
  installIoWords(vm);
  installFileWords(vm);
  installFloatWords(vm);
  installAllCompilerWords(vm);
  if (options.stdlib !== false) installStdlib(vm);
  return vm;
}

export function createPawForth(options = {}) {
  const vm = new PawForth(options);
  installAllWords(vm, options);
  vm.clearStacks();
  vm.clearOutput();
  return vm;
}

export function createInterpreter(options = {}) {
  return createPawForth(options);
}

export function runForth(source, options = {}) {
  const vm = options.vm ?? createPawForth(options);
  const result = vm.run(source, options);
  return { ...result, vm };
}

export function evaluateForth(source, options = {}) {
  const vm = options.vm ?? createPawForth(options);
  const output = vm.evaluate(source, options);
  return {
    output,
    stack: [...vm.dataStack],
    floatStack: [...vm.floatStack],
    vm,
  };
}

export function createRepl(options = {}) {
  const vm = options.vm ?? createPawForth(options);
  return createReplForVm(vm, options);
}

// Convenience methods on the VM itself, wired here to avoid import cycles.
PawForth.prototype.decompile = function decompileMethod(name, options) {
  return decompile(this, name, options);
};
PawForth.prototype.disassemble = function disassembleMethod(name) {
  return disassemble(this, name);
};
PawForth.prototype.disassembleText = function disassembleTextMethod(name) {
  return disassembleText(this, name);
};
PawForth.prototype.wordInfo = function wordInfoMethod(name) {
  return wordInfo(this, name);
};
PawForth.prototype.repl = function replMethod(options) {
  return createReplForVm(this, options);
};

export {
  PawForth,
  createVm,
  instructionToString,
  PawForthRepl,
  installStackWords,
  installArithmeticWords,
  installComparisonWords,
  installMemoryWords,
  installStringWords,
  installIoWords,
  installFileWords,
  installFloatWords,
  installAllCompilerWords,
  installStdlib,
  STDLIB_SOURCE,
  STDLIB_LINES,
  decompile,
  disassemble,
  disassembleText,
  wordInfo,
  formatForth,
  minifyForth,
  lintForth,
};
export { PawForthError, THROW_CODES, THROW_MESSAGES, messageForCode } from "./errors.mjs";
export {
  tokenize,
  parseNumberToken,
  isNumberToken,
  formatInteger,
  formatUnsigned,
  formatFloat,
  Token,
} from "./lexer.mjs";
export { PawMemory, createMemory } from "./memory.mjs";
export { PawDictionary, DictionaryEntry, createDictionary, isExecutionToken } from "./dictionary.mjs";
export { decompileBody, decompileAll } from "./decompiler.mjs";
export { formatTokens, countDefinitions, definitionNames } from "./formatter.mjs";
export { definitionDepth } from "./repl.mjs";
export { stdlibWordNames } from "./stdlib.mjs";
export {
  installCompilerWords,
  installDefiningWords,
  installSystemWords,
} from "./words-compiler.mjs";

export default createPawForth;
