import { BINOPS, UNOPS, isVar, isNumericType } from "./ir.mjs";
import { computeDominators, dominates, predecessorMap, reachableBlocks } from "./analysis.mjs";

export class VerificationError extends Error {
  constructor(errors) {
    super(`IR verification failed:\n${errors.map((e) => `  - ${e}`).join("\n")}`);
    this.name = "VerificationError";
    this.errors = errors;
  }
}
export function verifyFunction(fn, module = null) {
  const errors = [];
  const warnings = [];
  if (fn.declaration) return { ok: true, errors, warnings };
  if (!fn.blocks.length) errors.push(`@${fn.name} has no blocks`);
  const labels = new Set();
  for (const block of fn.blocks) {
    if (labels.has(block.label)) errors.push(`duplicate block ${block.label}`);
    labels.add(block.label);
    if (!block.terminator) errors.push(`block ${block.label} has no terminator`);
    let seenNonPhi = false;
    for (const instruction of block.instructions) {
      if (instruction.op === "phi" && seenNonPhi) errors.push(`phi %${instruction.dest} after non-phi in ${block.label}`);
      if (instruction.op !== "phi") seenNonPhi = true;
    }
  }
  const defs = new Map();
  for (const param of fn.params) {
    if (defs.has(param.name)) errors.push(`duplicate parameter %${param.name}`);
    defs.set(param.name, { block: fn.entry, instruction: null, index: -1 });
  }
  for (const block of fn.blocks) {
    block.instructions.forEach((instruction, index) => {
      if (!instruction.dest) return;
      if (defs.has(instruction.dest)) errors.push(`duplicate definition %${instruction.dest} in ${block.label}`);
      defs.set(instruction.dest, { block, instruction, index });
    });
  }
  const preds = predecessorMap(fn);
  const reachable = reachableBlocks(fn);
  const { idom } = computeDominators(fn);
  for (const block of fn.blocks) {
    if (!reachable.has(block.label)) warnings.push(`unreachable block ${block.label}`);
    for (const succ of block.successors()) {
      if (!labels.has(succ)) errors.push(`block ${block.label} branches to missing ${succ}`);
    }
    for (const phi of block.phis()) {
      const incomingBlocks = (phi.incoming ?? []).map((e) => e.block);
      const expected = preds.get(block.label) ?? [];
      for (const pred of expected) {
        if (!incomingBlocks.includes(pred)) errors.push(`phi %${phi.dest} in ${block.label} missing incoming from ${pred}`);
      }
      for (const incoming of incomingBlocks) {
        if (!expected.includes(incoming)) errors.push(`phi %${phi.dest} in ${block.label} has incoming from non-predecessor ${incoming}`);
      }
      if (new Set(incomingBlocks).size !== incomingBlocks.length) {
        errors.push(`phi %${phi.dest} in ${block.label} has duplicate incoming blocks`);
      }
    }
    block.instructions.forEach((instruction, index) => {
      checkInstructionShape(fn, block, instruction, errors, module);
      for (const operand of instruction.operands()) {
        if (!isVar(operand)) continue;
        const def = defs.get(operand.name);
        if (!def) {
          errors.push(`use of undefined %${operand.name} in ${block.label}: ${instruction}`);
          continue;
        }
        if (instruction.op === "phi") {
          const entry = instruction.incoming.find((e) => isVar(e.value) && e.value.name === operand.name);
          if (entry && reachable.has(entry.block) && def.block && !dominates(idom, def.block.label, entry.block)) {
            const sameBlockEarlier = def.block.label === entry.block && def.index < 9999;
            if (!sameBlockEarlier) errors.push(`phi operand %${operand.name} does not dominate predecessor ${entry.block}`);
          }
        } else if (def.block && reachable.has(block.label)) {
          if (def.block.label === block.label) {
            if (def.index >= index && def.instruction) {
              errors.push(`use of %${operand.name} before definition in ${block.label}`);
            }
          } else if (!dominates(idom, def.block.label, block.label)) {
            errors.push(`use of %${operand.name} in ${block.label} not dominated by definition in ${def.block.label}`);
          }
        }
      }
    });
    if (block.terminator) {
      checkTerminator(fn, block, errors);
      for (const name of block.terminator.usedVarNames()) {
        if (!defs.has(name)) errors.push(`terminator in ${block.label} uses undefined %${name}`);
      }
    }
  }
  return { ok: errors.length === 0, errors, warnings };
}
function checkInstructionShape(fn, block, instruction, errors, module) {
  const where = `${block.label}: ${instruction}`;
  if (BINOPS.has(instruction.op) && instruction.args.length !== 2) errors.push(`binop needs 2 args: ${where}`);
  if (UNOPS.has(instruction.op) && instruction.args.length !== 1) errors.push(`unop needs 1 arg: ${where}`);
  if (instruction.op === "load") {
    if (instruction.args.length !== 1) errors.push(`load needs pointer: ${where}`);
    if (!instruction.dest) errors.push(`load needs dest: ${where}`);
  }
  if (instruction.op === "store") {
    if (instruction.args.length !== 2) errors.push(`store needs pointer and value: ${where}`);
    if (instruction.dest) errors.push(`store must not have dest: ${where}`);
  }
  if (instruction.op === "alloca" && !instruction.allocType) errors.push(`alloca needs allocType: ${where}`);
  if (instruction.op === "select" && instruction.args.length !== 3) errors.push(`select needs 3 args: ${where}`);
  if (instruction.op === "phi" && (!instruction.incoming || instruction.incoming.length === 0)) {
    errors.push(`phi needs incoming values: ${where}`);
  }
  if (instruction.op === "call") {
    if (!instruction.callee) errors.push(`call needs callee: ${where}`);
    if (module && instruction.callee && !module.functionByName(instruction.callee)) {
      errors.push(`call to unknown @${instruction.callee}: ${where}`);
    }
    if (module && instruction.callee) {
      const callee = module.functionByName(instruction.callee);
      if (callee && callee.params.length !== instruction.args.length) {
        errors.push(`call @${instruction.callee} expects ${callee.params.length} args, got ${instruction.args.length}: ${where}`);
      }
    }
  }
  if (instruction.dest && instruction.type === "void") errors.push(`void instruction has dest: ${where}`);
  if (instruction.op === "const" && instruction.args[0]?.kind !== "const") errors.push(`const needs constant arg: ${where}`);
}
function checkTerminator(fn, block, errors) {
  const terminator = block.terminator;
  if (terminator.op === "ret") {
    if (fn.returnType === "void" && terminator.value) errors.push(`void function @${fn.name} returns a value in ${block.label}`);
    if (fn.returnType !== "void" && !terminator.value) errors.push(`@${fn.name} must return ${fn.returnType} in ${block.label}`);
  }
  if (terminator.op === "condbr") {
    if (!terminator.cond) errors.push(`condbr without condition in ${block.label}`);
    if (!terminator.trueTarget || !terminator.falseTarget) errors.push(`condbr missing target in ${block.label}`);
  }
  if (terminator.op === "switch" && !terminator.defaultTarget) errors.push(`switch missing default in ${block.label}`);
}
export function verifyModule(module) {
  const errors = [];
  const warnings = [];
  const names = new Set();
  for (const fn of module.functions) {
    if (names.has(fn.name)) errors.push(`duplicate function @${fn.name}`);
    names.add(fn.name);
    const result = verifyFunction(fn, module);
    errors.push(...result.errors.map((e) => `@${fn.name}: ${e}`));
    warnings.push(...result.warnings.map((w) => `@${fn.name}: ${w}`));
  }
  return { ok: errors.length === 0, errors, warnings };
}
export function assertValidModule(module) {
  const result = verifyModule(module);
  if (!result.ok) throw new VerificationError(result.errors);
  return result;
}
export function assertValidFunction(fn, module = null) {
  const result = verifyFunction(fn, module);
  if (!result.ok) throw new VerificationError(result.errors);
  return result;
}
export function isSSA(fn) {
  const seen = new Set(fn.params.map((p) => p.name));
  for (const { instruction } of fn.allInstructions()) {
    if (instruction.dest) {
      if (seen.has(instruction.dest)) return false;
      seen.add(instruction.dest);
    }
  }
  return true;
}
export function hasAllocas(fn) {
  return fn.allInstructions().some(({ instruction }) => instruction.op === "alloca");
}
export function countOps(fn) {
  const counts = {};
  for (const { instruction } of fn.allInstructions()) counts[instruction.op] = (counts[instruction.op] ?? 0) + 1;
  return counts;
}
export function moduleStats(module) {
  const stats = { functions: module.functions.length, blocks: 0, instructions: 0, phis: 0, allocas: 0, calls: 0, loads: 0, stores: 0 };
  for (const fn of module.functions) {
    stats.blocks += fn.blocks.length;
    for (const { instruction } of fn.allInstructions()) {
      stats.instructions++;
      if (instruction.op === "phi") stats.phis++;
      if (instruction.op === "alloca") stats.allocas++;
      if (instruction.op === "call") stats.calls++;
      if (instruction.op === "load") stats.loads++;
      if (instruction.op === "store") stats.stores++;
    }
  }
  return stats;
}
