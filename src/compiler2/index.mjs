import { parse } from "./parser.mjs";
import { checkTypes as checkProgramTypes } from "./checker.mjs";
import { optimize } from "./optimizer.mjs";
import { compileProgram } from "./compiler.mjs";
import {
  bytecodeStats,
  disassembleChunk,
  serializeSourceMap,
  validateChunk,
} from "./bytecode.mjs";
import { IncrementalCompiler, hashSource } from "./incremental.mjs";
import { VM } from "./vm.mjs";
import { Scheduler } from "./runtime.mjs";
import { PawRuntimeError, PawTypeError } from "./errors.mjs";
export { tokenize, Lexer, KEYWORDS } from "./lexer.mjs";
export { parse, Parser } from "./parser.mjs";
export { TypeChecker } from "./checker.mjs";
export { Optimizer, optimize } from "./optimizer.mjs";
export { Compiler, compileProgram } from "./compiler.mjs";
export { Op, Chunk, disassembleChunk, bytecodeStats } from "./bytecode.mjs";
export { VM, Frame } from "./vm.mjs";
export {
  Scheduler,
  PawTask,
  PawClass,
  PawInstance,
  PawFunction,
  PawBoundMethod,
} from "./runtime.mjs";
export { IncrementalCompiler, hashSource } from "./incremental.mjs";
export {
  PawSyntaxError,
  PawTypeError,
  PawRuntimeError,
  PawThrown,
} from "./errors.mjs";
export function compile(source, options = {}) {
  const sourceName = options.sourceName ?? options.filename ?? null;
  const program = parse(source, sourceName);
  const typeResult = checkProgramTypes(program, { sourceName });
  if (options.strictTypes && !typeResult.ok) {
    throw typeResult.errors[0] ?? new PawTypeError("type check failed");
  }
  const optimized = optimize(program, options.optimizer ?? {});
  const compiled = compileProgram(optimized.program, { sourceName });
  const problems = validateChunk(compiled.chunk);
  if (problems.length > 0) {
    throw new PawRuntimeError(
      `bytecode validation failed: ${problems.join("; ")}`,
    );
  }
  return {
    chunk: compiled.chunk,
    program: optimized.program,
    originalProgram: program,
    exports: compiled.exports,
    imports: compiled.imports,
    typeErrors: typeResult.errors,
    typeCheck: typeResult,
    optimizerStats: optimized.stats,
    bytecodeStats: bytecodeStats(compiled.chunk),
    sourceMap: serializeSourceMap(compiled.chunk),
    hash: hashSource(source),
    sourceName,
    disassemble() {
      return disassembleChunk(compiled.chunk);
    },
  };
}
export function checkTypes(sourceOrProgram, options = {}) {
  const program =
    typeof sourceOrProgram === "string"
      ? parse(sourceOrProgram, options.sourceName ?? null)
      : sourceOrProgram;
  return checkProgramTypes(program, options);
}
export function execute(compiled, options = {}) {
  const scheduler = options.scheduler ?? new Scheduler();
  const output = options.output ?? [];
  const vm = new VM({
    scheduler,
    output,
    onPrint: options.onPrint,
    globals: options.globals,
    maxFrames: options.maxFrames,
    maxInstructions: options.maxInstructions,
  });
  const imports = resolveImports(compiled, options, vm, scheduler, output);
  const task = vm.executeModule(compiled.chunk, {
    imports,
    extraGlobals: options.extraGlobals,
  });
  scheduler.runUntil(task, { drainAll: options.drainAll ?? true });
  if (task.state === "rejected") {
    throw task.error;
  }
  const hasExports = Object.keys(task.exports ?? {}).length > 0;
  const value = hasExports && !options.returnValue ? task.exports : task.value;
  if (options.withDetails) {
    return {
      value,
      exports: task.exports,
      output,
      scheduler: scheduler.stats(),
      vm,
      task,
    };
  }
  return value;
}
export function run(source, options = {}) {
  const compiled = compile(source, options);
  return execute(compiled, options);
}
export function runWithDetails(source, options = {}) {
  const compiled = compile(source, options);
  const result = execute(compiled, { ...options, withDetails: true });
  return { ...result, compiled };
}
function resolveImports(compiled, options, vm, scheduler, output) {
  const imports = new Map();
  if (options.imports instanceof Map) {
    for (const [name, exportsObject] of options.imports) {
      imports.set(name, exportsObject);
    }
  } else if (options.imports && typeof options.imports === "object") {
    for (const [name, exportsObject] of Object.entries(options.imports)) {
      imports.set(name, exportsObject);
    }
  }
  const moduleSources = options.modules ?? {};
  const needed = compiled.imports.map((entry) => entry.source);
  for (const name of needed) {
    if (imports.has(name)) {
      continue;
    }
    const source =
      moduleSources instanceof Map ? moduleSources.get(name) : moduleSources[name];
    if (source === undefined) {
      throw new PawRuntimeError(`module '${name}' was not provided`);
    }
    const dependency = compile(source, { sourceName: name });
    const dependencyImports = resolveImports(
      dependency,
      options,
      vm,
      scheduler,
      output,
    );
    const task = vm.executeModule(dependency.chunk, {
      imports: dependencyImports,
    });
    scheduler.runUntil(task, { drainAll: false });
    if (task.state === "rejected") {
      throw task.error;
    }
    imports.set(name, task.exports);
  }
  return imports;
}
export function buildAndRun(incremental, entry, options = {}) {
  const build = incremental.build(entry);
  const scheduler = options.scheduler ?? new Scheduler();
  const output = options.output ?? [];
  const vm = new VM({
    scheduler,
    output,
    onPrint: options.onPrint,
    globals: options.globals,
  });
  const executedExports = new Map();
  for (const name of build.order) {
    const module = build.modules.get(name);
    const imports = new Map();
    for (const dependency of module.dependencies) {
      imports.set(dependency, executedExports.get(dependency));
    }
    const task = vm.executeModule(module.chunk, { imports });
    scheduler.runUntil(task, { drainAll: false });
    if (task.state === "rejected") {
      throw task.error;
    }
    executedExports.set(name, task.exports);
    module.lastExports = task.exports;
    module.lastValue = task.value;
  }
  scheduler.runUntil(null, { drainAll: true });
  const entryModule = build.modules.get(entry);
  const hasExports = Object.keys(entryModule.lastExports ?? {}).length > 0;
  return {
    value: hasExports ? entryModule.lastExports : entryModule.lastValue,
    exports: entryModule.lastExports,
    output,
    stats: build.stats,
    modules: build.modules,
    scheduler: scheduler.stats(),
  };
}
IncrementalCompiler.prototype.buildAndRun = function buildAndRunMethod(
  entry,
  options = {},
) {
  return buildAndRun(this, entry, options);
};
export default {
  compile,
  run,
  runWithDetails,
  execute,
  checkTypes,
  IncrementalCompiler,
};
