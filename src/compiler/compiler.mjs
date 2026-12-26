import { parse } from "../pawlang/parser.mjs";
import { typeCheck, CompileError, typeToString } from "./types.mjs";
import { lowerToIR, printIR, countNodes } from "./ir.mjs";
import { optimize } from "./optimizer.mjs";
import { generateWasm } from "./codegen.mjs";
import { parseModuleHeader, SECTION } from "./wasm-encoder.mjs";
export const SECTION_NAMES = Object.fromEntries(
  Object.entries(SECTION).map(([name, id]) => [id, name]),
);
export function compile(source, options = {}) {
  if (typeof source !== "string") throw new CompileError("source must be a string");
  const started = performance.now();
  const ast = parse(source);
  const checked = typeCheck(ast);
  if (checked.errors.length && options.throwOnError !== false) {
    const first = checked.errors[0];
    const error = new CompileError(first.message, first.line);
    error.diagnostics = checked.diagnostics;
    throw error;
  }
  const irModule = lowerToIR(ast, checked);
  const nodesBefore = countNodes(irModule);
  let stats = null;
  if (options.optimize !== false) {
    const result = optimize(irModule, options.optimizer ?? {});
    stats = result.stats;
  }
  const generated = generateWasm(irModule, options.codegen ?? {});
  const signatures = {};
  for (const sig of checked.functions.values()) {
    signatures[sig.name] = {
      params: sig.params.map((p) => ({ name: p.name, type: typeToString(p.type) })),
      returnType: typeToString(sig.returnType),
    };
  }
  const globals = irModule.globals.map((g) => ({ name: g.name, type: typeToString(g.type) }));
  return {
    wasm: generated.bytes,
    ast,
    ir: irModule,
    irText: printIR(irModule),
    diagnostics: checked.diagnostics,
    signatures,
    globals,
    exports: generated.exports,
    imports: generated.imports,
    heapStart: generated.heapStart,
    stringCount: generated.stringCount,
    optimizerStats: stats,
    irNodesBefore: nodesBefore,
    irNodesAfter: countNodes(irModule),
    compileMs: performance.now() - started,
  };
}
export function compileToWasm(source, options = {}) {
  return compile(source, options).wasm;
}
export function checkSource(source) {
  const ast = parse(source);
  const checked = typeCheck(ast);
  const signatures = {};
  for (const sig of checked.functions.values()) {
    signatures[sig.name] = {
      params: sig.params.map((p) => ({ name: p.name, type: typeToString(p.type) })),
      returnType: typeToString(sig.returnType),
    };
  }
  return { ast, diagnostics: checked.diagnostics, errors: checked.errors, signatures };
}
export function moduleInfo(wasm) {
  const header = parseModuleHeader(wasm);
  return {
    version: header.version,
    size: wasm.length,
    sections: header.sections.map((section) => ({
      id: section.id,
      name: SECTION_NAMES[section.id] ?? `section-${section.id}`,
      size: section.size,
      offset: section.offset,
    })),
    valid: WebAssembly.validate(wasm),
  };
}
export function validateWasm(wasm) {
  return WebAssembly.validate(wasm);
}
