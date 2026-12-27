export {
  Atom,
  ImproperList,
  PawError,
  PawExit,
  PawFunction,
  PawMap,
  PawThrow,
  Pid,
  Reference,
  Tuple,
  atom,
  boolAtom,
  cloneTerm,
  compareTerms,
  cons,
  deepMapTerm,
  exactEqual,
  flattenList,
  formatAtomName,
  formatTerm,
  fromJS,
  hashTerm,
  isAtom,
  isList,
  isPawFunction,
  isPawMap,
  isPid,
  isReference,
  isTuple,
  listHead,
  listLength,
  listTail,
  listToArray,
  looseEqual,
  pawMap,
  termSize,
  toJS,
  tuple,
  typeName,
} from "./values.mjs";
export { KEYWORDS, Lexer, Token, describeToken, tokenStats, tokenize } from "./lexer.mjs";
export {
  ParseError,
  Parser,
  astStats,
  collectVariables,
  expressionToPattern,
  parseExpression,
  parseExpressions,
  parseModule,
} from "./parser.mjs";
export {
  Env,
  describePattern,
  isWildcard,
  matchOrThrow,
  matchPattern,
  patternVariables,
  tryMatch,
  unzipBindings,
} from "./pattern.mjs";
export { Evaluator, NOT_FOUND, applyOperator, isGenerator } from "./interpreter.mjs";
export { Mailbox, PawProcess, Scheduler, isNormalReason } from "./process.mjs";
export {
  createStdlib,
  deserializeTerm,
  formatIo,
  serializeTerm,
  stdlibFunctions,
  stdlibModuleNames,
} from "./stdlib.mjs";
export {
  childSpecToTerm,
  genServerLoop,
  parseChildSpec,
  parseSupervisorFlags,
  supervisorChildrenTerm,
  supervisorCountTerm,
  supervisorLoop,
  terminateAllChildren,
} from "./supervisor.mjs";
export { PawErlang, createVM } from "./runtime.mjs";
export { Formatter, formatLiteral, formatModule, formatSource, isFormatted } from "./formatter.mjs";
export { Repl, createRepl, runRepl } from "./repl.mjs";
import { PawErlang } from "./runtime.mjs";
import { formatSource } from "./formatter.mjs";
import { createRepl } from "./repl.mjs";
export const VERSION = "1.0.0";
export const LANGUAGE = "PawErlang";
export function createPawErlang(options = {}) {
  return new PawErlang(options);
}
export function evaluate(source, options = {}) {
  const vm = options.vm || new PawErlang();
  if (options.modules) {
    vm.loadModules(options.modules);
  }
  return vm.eval(source, options);
}
export function runModule(source, moduleName, functionName, args = []) {
  const vm = new PawErlang();
  vm.loadModule(source);
  return vm.call(moduleName, functionName, args);
}
export function describe() {
  return {
    language: LANGUAGE,
    version: VERSION,
    features: [
      "lexer",
      "parser",
      "interpreter",
      "pattern-matching",
      "atoms-tuples-lists-maps",
      "lightweight-processes",
      "mailbox-selective-receive",
      "links-and-monitors",
      "gen-server",
      "supervisor",
      "hot-code-loading-lite",
      "stdlib",
      "formatter",
      "repl",
      "virtual-time-scheduler",
    ],
  };
}
export { formatSource as format, createRepl as repl };
export default PawErlang;
