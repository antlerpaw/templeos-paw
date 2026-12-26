import {
  Instruction, Terminator, constValue, isVar, varValue,
} from "./ir.mjs";
import {
  computeDominators, dominatorTree, iteratedDominanceFrontier,
  isRecursive, predecessorMap,
} from "./analysis.mjs";
import { repairPhiIncoming } from "./passes.mjs";

export function promotableAllocas(fn) {
  const result = [];
  for (const { block, instruction } of fn.allInstructions()) {
    if (instruction.op !== "alloca") continue;
    if ((instruction.allocSize ?? 1) !== 1) continue;
    let promotable = true;
    let hasStore = false;
    for (const { instruction: use } of fn.allInstructions()) {
      if (use === instruction) continue;
      const usesPointer = use.args.some((arg) => isVar(arg) && arg.name === instruction.dest);
      const phiUses = use.op === "phi" && use.incoming?.some((e) => isVar(e.value) && e.value.name === instruction.dest);
      if (phiUses) promotable = false;
      if (!usesPointer) continue;
      if (use.op === "load" && isVar(use.args[0]) && use.args[0].name === instruction.dest) continue;
      if (use.op === "store" && isVar(use.args[0]) && use.args[0].name === instruction.dest) {
        hasStore = true;
        continue;
      }
      promotable = false;
    }
    for (const candidate of fn.blocks) {
      if (candidate.terminator?.usedVarNames().includes(instruction.dest)) promotable = false;
    }
    if (promotable) result.push({ block, instruction, hasStore });
  }
  return result;
}
export function mem2regFunction(fn) {
  const promotable = promotableAllocas(fn);
  if (!promotable.length) return 0;
  let promoted = 0;
  for (const { instruction: alloca } of promotable) {
    if (promoteOneAlloca(fn, alloca)) promoted++;
  }
  repairPhiIncoming(fn);
  return promoted;
}
function promoteOneAlloca(fn, alloca) {
  const pointerName = alloca.dest;
  const allocType = alloca.allocType ?? "i32";
  const storeBlocks = new Set();
  for (const { block, instruction } of fn.allInstructions()) {
    if (instruction.op === "store" && isVar(instruction.args[0]) && instruction.args[0].name === pointerName) {
      storeBlocks.add(block.label);
    }
  }
  const phiBlocks = storeBlocks.size ? iteratedDominanceFrontier(fn, storeBlocks) : new Set();
  const phiByBlock = new Map();
  for (const label of phiBlocks) {
    const block = fn.blockByLabel(label);
    if (!block) continue;
    const phiName = fn.freshName(`${pointerName}.phi`);
    const phi = new Instruction("phi", phiName, [], { type: allocType, incoming: [] });
    block.prependPhi(phi);
    phiByBlock.set(label, phi);
  }
  const { children } = dominatorTree(fn);
  const preds = predecessorMap(fn);
  const initial = constValue(0, allocType);
  const rename = (label, currentValue) => {
    const block = fn.blockByLabel(label);
    let value = currentValue;
    const phi = phiByBlock.get(label);
    if (phi) value = varValue(phi.dest, allocType);
    const kept = [];
    for (const instruction of block.instructions) {
      if (instruction === alloca) continue;
      if (instruction.op === "load" && isVar(instruction.args[0]) && instruction.args[0].name === pointerName) {
        fn.replaceAllUses(instruction.dest, value);
        continue;
      }
      if (instruction.op === "store" && isVar(instruction.args[0]) && instruction.args[0].name === pointerName) {
        value = instruction.args[1];
        continue;
      }
      kept.push(instruction);
    }
    block.instructions = kept;
    for (const succLabel of block.successors()) {
      const succPhi = phiByBlock.get(succLabel);
      if (succPhi) {
        const existing = succPhi.incoming.find((entry) => entry.block === label);
        if (existing) existing.value = value;
        else succPhi.incoming.push({ value, block: label });
      }
    }
    for (const child of children.get(label) ?? []) rename(child, value);
  };
  if (fn.entry) rename(fn.entry.label, initial);
  for (const block of fn.blocks) {
    for (const phi of block.phis()) {
      if (!phiByBlock.has(block.label) || phiByBlock.get(block.label) !== phi) continue;
      for (const pred of preds.get(block.label) ?? []) {
        if (!phi.incoming.some((entry) => entry.block === pred)) {
          phi.incoming.push({ value: initial, block: pred });
        }
      }
    }
  }
  for (const block of fn.blocks) {
    block.instructions = block.instructions.filter((instruction) => instruction !== alloca);
  }
  return true;
}
export function mem2regModule(module) {
  let total = 0;
  for (const fn of module.functions) {
    if (!fn.declaration) total += mem2regFunction(fn);
  }
  return total;
}
export function inlineCost(fn) {
  let cost = 0;
  for (const { instruction } of fn.allInstructions()) {
    if (instruction.op === "call") cost += 15;
    else if (instruction.op === "alloca") cost += 2;
    else if (instruction.op === "phi") cost += 1;
    else cost += 3;
  }
  cost += fn.blocks.length * 2;
  return cost;
}
export function shouldInline(module, caller, callee, options = {}) {
  if (!callee || callee.declaration) return false;
  if (callee.noInline) return false;
  if (caller.name === callee.name) return false;
  if (isRecursive(module, callee.name)) return false;
  if (callee.alwaysInline) return true;
  const threshold = options.threshold ?? 60;
  const maxInstructions = options.maxInstructions ?? 40;
  if (callee.instructionCount() > maxInstructions) return false;
  return inlineCost(callee) <= threshold;
}
export function inlineCallSite(module, caller, callBlock, callInstruction, options = {}) {
  const callee = module.functionByName(callInstruction.callee);
  if (!shouldInline(module, caller, callee, options)) return false;
  const callIndex = callBlock.instructions.indexOf(callInstruction);
  if (callIndex < 0) return false;
  const prefix = `${callee.name}.inl${options.siteId ?? Math.floor(Math.random() * 1e9)}`;
  const renameValue = new Map();
  callee.params.forEach((param, index) => {
    renameValue.set(param.name, callInstruction.args[index]);
  });
  const rename = (name) => {
    const mapped = renameValue.get(name);
    if (mapped && isVar(mapped)) return mapped.name;
    return `${prefix}.${name}`;
  };
  const renameBlock = (label) => `${prefix}.${label}`;
  const continuationLabel = caller.freshLabel(`${callBlock.label}.cont`);
  const continuation = caller.addBlock(continuationLabel);
  const afterCall = callBlock.instructions.slice(callIndex + 1);
  const oldTerminator = callBlock.terminator;
  callBlock.instructions = callBlock.instructions.slice(0, callIndex);
  continuation.instructions = afterCall;
  continuation.terminator = oldTerminator;
  for (const block of caller.blocks) {
    for (const phi of block.phis()) {
      for (const entry of phi.incoming ?? []) {
        if (entry.block === callBlock.label && block !== continuation) entry.block = continuationLabel;
      }
    }
  }
  const clonedBlocks = callee.blocks.map((block) => {
    const cloned = block.clone(rename, renameBlock);
    for (const instruction of cloned.instructions) {
      for (const [paramName, argValue] of renameValue) {
        if (argValue && !isVar(argValue)) instruction.replaceUse(`${prefix}.${paramName}`, argValue);
        else if (argValue && isVar(argValue)) instruction.replaceUse(`${prefix}.${paramName}`, argValue);
      }
      instruction.meta.inlinedFrom = callee.name;
    }
    if (cloned.terminator) {
      for (const [paramName, argValue] of renameValue) {
        if (argValue) cloned.terminator.replaceUse(`${prefix}.${paramName}`, argValue);
      }
    }
    return cloned;
  });
  const returns = [];
  for (const cloned of clonedBlocks) {
    if (cloned.terminator?.op === "ret") {
      returns.push({ block: cloned.label, value: cloned.terminator.value });
      cloned.setTerminator(Terminator.br(continuationLabel));
    }
  }
  const insertAt = caller.blocks.indexOf(callBlock) + 1;
  caller.blocks.splice(insertAt, 0, ...clonedBlocks);
  const entryClone = clonedBlocks[0];
  callBlock.setTerminator(Terminator.br(entryClone.label));
  if (callInstruction.dest && callee.returnType !== "void") {
    if (returns.length === 1 && returns[0].value) {
      caller.replaceAllUses(callInstruction.dest, returns[0].value);
    } else if (returns.length > 1) {
      const phi = new Instruction("phi", callInstruction.dest, [], {
        type: callInstruction.type,
        incoming: returns.map((entry) => ({
          value: entry.value ?? constValue(0, callInstruction.type),
          block: entry.block,
        })),
      });
      continuation.prependPhi(phi);
    } else {
      caller.replaceAllUses(callInstruction.dest, constValue(0, callInstruction.type));
    }
  }
  repairPhiIncoming(caller);
  return true;
}
export function inlineModule(module, options = {}) {
  let inlined = 0;
  let rounds = 0;
  const maxRounds = options.rounds ?? 8;
  while (rounds++ < maxRounds) {
    let roundInlined = 0;
    let siteId = 0;
    for (const caller of module.functions) {
      if (caller.declaration) continue;
      let searching = true;
      while (searching) {
        searching = false;
        for (const block of [...caller.blocks]) {
          const call = block.instructions.find((instruction) => {
            if (instruction.op !== "call") return false;
            const callee = module.functionByName(instruction.callee);
            return shouldInline(module, caller, callee, options);
          });
          if (call) {
            if (inlineCallSite(module, caller, block, call, { ...options, siteId: siteId++ })) {
              roundInlined++;
              searching = true;
            }
            break;
          }
        }
      }
    }
    inlined += roundInlined;
    if (!roundInlined) break;
  }
  return inlined;
}
export function removeUnusedFunctions(module, roots = ["main"]) {
  const keep = new Set();
  const stack = [...roots];
  while (stack.length) {
    const name = stack.pop();
    if (keep.has(name)) continue;
    const fn = module.functionByName(name);
    if (!fn) continue;
    keep.add(name);
    for (const { instruction } of fn.allInstructions()) {
      if (instruction.op === "call") stack.push(instruction.callee);
    }
  }
  const before = module.functions.length;
  module.functions = module.functions.filter((fn) => keep.has(fn.name) || fn.declaration);
  return before - module.functions.length;
}
export function cloneFunctionWithPrefix(fn, prefix) {
  const rename = (name) => `${prefix}.${name}`;
  const renameBlock = (label) => `${prefix}.${label}`;
  const cloned = fn.clone(`${prefix}.${fn.name}`);
  cloned.params = fn.params.map((p) => ({ name: rename(p.name), type: p.type }));
  cloned.blocks = fn.blocks.map((block) => block.clone(rename, renameBlock));
  return cloned;
}
