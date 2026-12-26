import { assertValidModule, moduleStats } from "./verifier.mjs";
import { runModulePasses } from "./passes.mjs";
import { inlineModule, mem2regModule, removeUnusedFunctions } from "./transform.mjs";
import { allocateRegisters, validateAllocation } from "./regalloc.mjs";
import { emitAssembly, machineStats, selectModule } from "./isel.mjs";
import { differentialCheck } from "./interpreter.mjs";

export * from "./ir.mjs";
export * from "./builder.mjs";
export * from "./analysis.mjs";
export * from "./verifier.mjs";
export * from "./interpreter.mjs";
export * from "./passes.mjs";
export * from "./transform.mjs";
export * from "./regalloc.mjs";
export * from "./isel.mjs";
export * from "./text.mjs";

export const OPTIMIZATION_LEVELS = Object.freeze({
  O0: { mem2reg: false, inline: false, passes: false, licm: false },
  O1: { mem2reg: true, inline: false, passes: true, licm: false },
  O2: { mem2reg: true, inline: true, passes: true, licm: true },
  O3: { mem2reg: true, inline: true, passes: true, licm: true, iterations: 6, inlineThreshold: 120 },
});
export function optimizeModule(module, options = {}) {
  const level = OPTIMIZATION_LEVELS[options.level ?? "O2"] ?? OPTIMIZATION_LEVELS.O2;
  const config = { ...level, ...options };
  const stats = { before: moduleStats(module) };
  if (config.verify !== false) assertValidModule(module);
  if (config.mem2reg) stats.mem2reg = mem2regModule(module);
  if (config.inline) {
    stats.inlined = inlineModule(module, {
      threshold: config.inlineThreshold ?? config.threshold,
      maxInstructions: config.maxInlineInstructions,
    });
    if (config.mem2reg) stats.mem2regAfterInline = mem2regModule(module);
  }
  if (config.passes !== false) {
    stats.passes = runModulePasses(module, {
      iterations: config.iterations ?? 3,
      licm: config.licm,
      constantFold: config.constantFold,
      dce: config.dce,
      cse: config.cse,
    });
  }
  if (config.removeUnused) stats.removedFunctions = removeUnusedFunctions(module, config.roots ?? ["main"]);
  if (config.verify !== false) assertValidModule(module);
  stats.after = moduleStats(module);
  return { module, stats };
}
export function compileModule(module, options = {}) {
  const { stats } = optimizeModule(module, options);
  const allocations = new Map();
  const allocationErrors = [];
  for (const fn of module.functions) {
    if (fn.declaration) continue;
    const allocation = allocateRegisters(fn, options);
    allocations.set(fn.name, allocation);
    const validation = validateAllocation(fn, allocation);
    if (!validation.ok) allocationErrors.push(...validation.errors);
  }
  const machineFunctions = selectModule(module, {
    ...options,
    allocation: undefined,
  });
  for (const machineFn of machineFunctions) {
    const allocation = allocations.get(machineFn.name);
    if (allocation) machineFn.allocation = allocation;
  }
  const assembly = emitAssembly(module, options);
  return {
    module,
    stats,
    allocations,
    allocationErrors,
    machineFunctions,
    machineStats: machineStats(machineFunctions),
    assembly,
    ir: module.toString(),
  };
}
export function optimizeAndCheck(module, cases = [], options = {}) {
  const before = module.clone();
  const result = optimizeModule(module, options);
  const differential = cases.length ? differentialCheck(before, module, cases, options) : { ok: true, results: [] };
  return { ...result, before, differential };
}
export function describePipeline() {
  return [
    "builder -> SSA IR (phi/alloca/load/store/call)",
    "verify (dominance, phi predecessors, shapes)",
    "mem2reg (IDF phi placement + dominator-tree renaming)",
    "inlining (cost model, block cloning, return phi)",
    "constant folding + algebraic simplification",
    "copy propagation, reassociation, CSE, strength reduction",
    "LICM (natural loops, preheader creation, parallel-safe hoist order)",
    "CFG simplification + dead code elimination",
    "liveness -> interference graph -> move coalescing -> Chaitin-Briggs coloring",
    "instruction selection (immediates, lea, shift-for-mul, cmov, cmp+branch fusion, phi parallel copies)",
    "interpreter differential check (before vs after)",
  ].join("\n");
}
