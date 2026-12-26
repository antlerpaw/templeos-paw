import { parse } from "./parser.mjs";
import { checkProgram, TypeChecker } from "./checker.mjs";
import { Interpreter, runProgram } from "./interpreter.mjs";
import { tokenize } from "./lexer.mjs";
import { printAst } from "./ast.mjs";
import { formatErrorWithSource } from "./errors.mjs";

export { parse, Parser } from "./parser.mjs";
export { tokenize, Lexer, KEYWORDS } from "./lexer.mjs";
export { checkProgram, TypeChecker } from "./checker.mjs";
export { Interpreter, Env, ClassDef, runProgram } from "./interpreter.mjs";
export {
  Scheduler, Job, Deferred, Channel, Flow, MutableStateFlow, Mutex,
  Semaphore, CoroutineScope, Dispatchers, runBlocking, coroutineScope,
  withTimeout, withTimeoutOrNull,
} from "./runtime.mjs";
export {
  CompileError, LexError, ParseError, TypeCheckError, KRuntimeError,
  CancellationException, TimeoutCancellationException, DeadlockError,
  SourcePos, formatErrorWithSource,
} from "./errors.mjs";
export { KType, T } from "./types.mjs";
export {
  KList, KSet, KMap, KPair, KTriple, KRange, KDouble, KLong, KChar,
  KInstance, UNIT, formatValue, kotlinEquals, kotlinHash, typeNameOf,
} from "./values.mjs";
export { printAst, walk, findAll } from "./ast.mjs";

export function compile(source, options = {}) {
  const program = parse(source, options.file ?? "<input>");
  const errors = checkProgram(program, { ...options, collect: true });
  return {
    program,
    errors,
    ok: errors.length === 0,
    astText: printAst(program),
  };
}

export async function run(source, options = {}) {
  return runProgram(source, options);
}

export async function runAndCapture(source, options = {}) {
  try {
    const result = await runProgram(source, options);
    return { ok: true, ...result, text: result.output.join("\n") };
  } catch (err) {
    return {
      ok: false,
      error: err,
      message: formatErrorWithSource(err, typeof source === "string" ? source : null),
      output: [],
      text: "",
      virtualTime: 0,
    };
  }
}

export function check(source, options = {}) {
  const program = typeof source === "string" ? parse(source, options.file ?? "<input>") : source;
  return checkProgram(program, { ...options, collect: true });
}

export const VERSION = "compiler6-1.0.0";
export const FEATURES = Object.freeze([
  "fun/val/var/class/data-class/object/interface",
  "when/for/while/do-while/try-catch-finally",
  "lambda/trailing-lambda/destructuring",
  "null-safety-safe-call-elvis-not-null-assert",
  "nullable-type-checker-with-smart-casts",
  "suspend-functions",
  "launch/async/await/delay-virtual-time",
  "structured-concurrency/supervisorScope",
  "cancellation/withTimeout",
  "channels-rendezvous-buffered-unlimited",
  "flow-cold-operators/state-flow",
  "mutex/semaphore",
  "stdlib-collections-strings-numbers",
]);
