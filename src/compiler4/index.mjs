import { DiagnosticBag, summarize } from "./diagnostics.mjs";
import { parse } from "./parser.mjs";
import { tokenize } from "./lexer.mjs";
import { typeCheck } from "./typecheck.mjs";
import { borrowCheck } from "./borrow.mjs";
import { lowerToIR, printIR } from "./ir.mjs";
import { optimizeIR } from "./optimizer.mjs";
import { VM, runIR } from "./vm.mjs";
import { generateJS, runGeneratedJS } from "./codegen.mjs";
import { resetTypeVars } from "./types.mjs";
export { DiagnosticBag, Diagnostic, Codes } from "./diagnostics.mjs";
export { Lexer, tokenize, KEYWORDS } from "./lexer.mjs";
export { Parser, parse, walkAst, collectIdents } from "./parser.mjs";
export { TypeChecker, typeCheck } from "./typecheck.mjs";
export { BorrowChecker, borrowCheck } from "./borrow.mjs";
export { lowerToIR, printIR, countInstrs } from "./ir.mjs";
export { optimizeIR } from "./optimizer.mjs";
export { VM, runIR, applyBuiltin, applyBuiltinMethod } from "./vm.mjs";
export { generateJS, runGeneratedJS } from "./codegen.mjs";
export {
  displayValue,
  deepEqual,
  makeStruct,
  makeEnum,
  makeSome,
  makeNone,
  makeOk,
  makeErr,
  PanicError,
} from "./runtime.mjs";
export { typeToString, unify, freshVar } from "./types.mjs";
export class CompileError extends Error {
  constructor(diagnostics, source) {
    const summary = summarize(diagnostics);
    super(
      "compilation failed with " + summary.errors + " error" + (summary.errors === 1 ? "" : "s") +
        "\n" + diagnostics.formatAll(source),
    );
    this.name = "CompileError";
    this.diagnostics = diagnostics;
    this.source = source;
  }
}
export function compile(source, options) {
  const opts = options || {};
  const bag = new DiagnosticBag();
  resetTypeVars();
  const parsed = parse(source, bag);
  const ast = parsed.ast;
  let checker = null;
  let typeResult = null;
  if (!bag.hasErrors() || opts.continueOnError) {
    typeResult = typeCheck(ast, bag);
    checker = typeResult.checker;
  }
  if (checker && (!bag.hasErrors() || opts.continueOnError)) {
    borrowCheck(ast, checker, bag);
  }
  bag.dedupe();
  const ok = !bag.hasErrors();
  let ir = null;
  let optimized = null;
  let stats = null;
  let js = null;
  if (ok || opts.emitOnError) {
    if (checker) {
      ir = lowerToIR(ast, checker);
      const level = opts.optLevel === undefined ? 1 : opts.optLevel;
      const result = optimizeIR(ir, { level });
      optimized = result.ir;
      stats = result.stats;
      js = generateJS(optimized, opts.entry || "main");
    }
  }
  return {
    ok,
    source: String(source),
    ast,
    tokens: parsed.tokens,
    diagnostics: bag,
    checker,
    typeResult,
    ir,
    optimizedIR: optimized,
    optStats: stats,
    js,
    formatDiagnostics() {
      return bag.formatAll(source);
    },
  };
}
export function check(source) {
  const result = compile(source, { optLevel: 0 });
  return {
    ok: result.ok,
    diagnostics: result.diagnostics,
    errors: result.diagnostics.errors(),
    warnings: result.diagnostics.warnings(),
    format() {
      return result.diagnostics.formatAll(source);
    },
  };
}
export function run(source, options) {
  const opts = options || {};
  const compiled = compile(source, opts);
  if (!compiled.ok) {
    throw new CompileError(compiled.diagnostics, source);
  }
  const entry = opts.entry || "main";
  const args = opts.args || [];
  if (opts.backend === "js") {
    const result = runGeneratedJS(compiled.optimizedIR, entry, args);
    return {
      value: result.value,
      output: result.output,
      compiled,
      backend: "js",
    };
  }
  const vm = new VM(compiled.optimizedIR, {
    stepLimit: opts.stepLimit,
    maxDepth: opts.maxDepth,
  });
  const result = vm.run(entry, args);
  return {
    value: result.value,
    output: result.output,
    compiled,
    backend: "vm",
  };
}
export function runJS(source, options) {
  const opts = { ...(options || {}), backend: "js" };
  return run(source, opts);
}
export function evalMain(source, options) {
  return run(source, options).value;
}
export function compileToJS(source, options) {
  const compiled = compile(source, options);
  if (!compiled.ok) {
    throw new CompileError(compiled.diagnostics, source);
  }
  return compiled.js;
}
export function compileToIRText(source, options) {
  const compiled = compile(source, options);
  if (!compiled.ok) {
    throw new CompileError(compiled.diagnostics, source);
  }
  return printIR(compiled.optimizedIR);
}
export function lex(source) {
  const bag = new DiagnosticBag();
  const result = tokenize(source, bag);
  return { tokens: result.tokens, diagnostics: bag };
}
export const VERSION = "compiler4-1.0.0";
export const FEATURES = [
  "lexer with spans and lifetimes",
  "parser for fn/struct/enum/impl/trait and generics",
  "Hindley-Milner type inference with generalization",
  "borrow checker: move/copy, shared and mutable borrows, NLL expiry, lifetime elision",
  "diagnostics with codes, labels and source snippets",
  "IR with basic blocks",
  "optimizer: constant folding, copy propagation, DCE, branch simplification, inlining",
  "bytecode-style VM executing IR",
  "JavaScript code generation from IR",
  "pattern matching with exhaustiveness checking",
  "Option and Result with the ? operator",
  "closures with captures",
];
