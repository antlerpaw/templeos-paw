import {
  BINOPS, Instruction, Terminator, constValue, evaluateBinop, evaluateCast,
  evaluateUnop, hasSideEffects, isCommutative, isConst, isVar, mayTrap, varValue,
} from "./ir.mjs";
import { findLoops, predecessorMap, reachableBlocks } from "./analysis.mjs";

export function replaceUsesAndRemove(fn, instruction, replacement) {
  if (instruction.dest) fn.replaceAllUses(instruction.dest, replacement);
  for (const block of fn.blocks) {
    const index = block.instructions.indexOf(instruction);
    if (index >= 0) block.instructions.splice(index, 1);
  }
}
function isConstValue(value, expected) {
  return isConst(value) && value.value === expected;
}
export function foldInstruction(instruction) {
  const args = instruction.args;
  if (BINOPS.has(instruction.op) && args.length === 2 && isConst(args[0]) && isConst(args[1])) {
    if ((instruction.op === "div" || instruction.op === "mod") && args[1].value === 0) return null;
    const operandType = args[0].type ?? instruction.type;
    return constValue(evaluateBinop(instruction.op, args[0].value, args[1].value, operandType), instruction.type);
  }
  if (["neg", "not", "fneg"].includes(instruction.op) && isConst(args[0])) {
    return constValue(evaluateUnop(instruction.op, args[0].value, instruction.type), instruction.type);
  }
  if (["zext", "sext", "trunc", "sitofp", "fptosi"].includes(instruction.op) && isConst(args[0])) {
    return constValue(evaluateCast(instruction.op, args[0].value, args[0].type, instruction.type), instruction.type);
  }
  if (instruction.op === "select") {
    if (isConst(args[0])) return args[0].value ? args[1] : args[2];
    if (isVar(args[1]) && isVar(args[2]) && args[1].name === args[2].name) return args[1];
    if (isConst(args[1]) && isConst(args[2]) && args[1].value === args[2].value) return args[1];
  }
  if (instruction.op === "phi" && instruction.incoming?.length) {
    const distinct = [];
    for (const entry of instruction.incoming) {
      if (isVar(entry.value) && entry.value.name === instruction.dest) continue;
      if (!distinct.some((v) => (isConst(v) && isConst(entry.value) && v.value === entry.value.value)
        || (isVar(v) && isVar(entry.value) && v.name === entry.value.name))) {
        distinct.push(entry.value);
      }
    }
    if (distinct.length === 1) return distinct[0];
  }
  if (instruction.op === "copy") return args[0];
  return null;
}
export function algebraicSimplify(instruction) {
  if (!BINOPS.has(instruction.op)) return null;
  const [a, b] = instruction.args;
  const sameVar = isVar(a) && isVar(b) && a.name === b.name;
  const zero = constValue(0, instruction.type);
  const one = constValue(1, instruction.type);
  switch (instruction.op) {
    case "add":
    case "fadd":
      if (isConstValue(b, 0)) return a;
      if (isConstValue(a, 0)) return b;
      break;
    case "sub":
    case "fsub":
      if (isConstValue(b, 0)) return a;
      if (sameVar) return zero;
      if (isConstValue(a, 0)) return null;
      break;
    case "mul":
    case "fmul":
      if (isConstValue(a, 0) || isConstValue(b, 0)) return zero;
      if (isConstValue(b, 1)) return a;
      if (isConstValue(a, 1)) return b;
      if (isConstValue(b, -1) || isConstValue(a, -1)) return null;
      break;
    case "div":
      if (isConstValue(b, 1)) return a;
      if (isConstValue(a, 0)) return zero;
      if (sameVar) return one;
      break;
    case "mod":
      if (isConstValue(b, 1) || isConstValue(b, -1)) return zero;
      if (sameVar) return zero;
      break;
    case "and":
      if (isConstValue(a, 0) || isConstValue(b, 0)) return zero;
      if (sameVar) return a;
      if (isConstValue(b, -1)) return a;
      if (isConstValue(a, -1)) return b;
      break;
    case "or":
      if (isConstValue(b, 0)) return a;
      if (isConstValue(a, 0)) return b;
      if (sameVar) return a;
      if (isConstValue(a, -1) || isConstValue(b, -1)) return constValue(-1, instruction.type);
      break;
    case "xor":
      if (isConstValue(b, 0)) return a;
      if (isConstValue(a, 0)) return b;
      if (sameVar) return zero;
      break;
    case "shl":
    case "shr":
    case "sar":
      if (isConstValue(b, 0)) return a;
      if (isConstValue(a, 0)) return zero;
      break;
    case "eq":
      if (sameVar) return constValue(1, "i1");
      break;
    case "ne":
      if (sameVar) return constValue(0, "i1");
      break;
    case "lt":
    case "gt":
      if (sameVar) return constValue(0, "i1");
      break;
    case "le":
    case "ge":
      if (sameVar) return constValue(1, "i1");
      break;
    default:
      break;
  }
  return null;
}
export function constantFoldFunction(fn) {
  let changed = 0;
  let rounds = 0;
  while (rounds++ < 100) {
    let roundChanged = 0;
    for (const block of [...fn.blocks]) {
      for (const instruction of [...block.instructions]) {
        if (!instruction.dest) continue;
        const replacement = foldInstruction(instruction) ?? algebraicSimplify(instruction);
        if (replacement && !(isVar(replacement) && replacement.name === instruction.dest)) {
          replaceUsesAndRemove(fn, instruction, replacement);
          roundChanged++;
        }
      }
      if (block.terminator?.op === "condbr" && isConst(block.terminator.cond)) {
        const target = block.terminator.cond.value ? block.terminator.trueTarget : block.terminator.falseTarget;
        block.setTerminator(Terminator.br(target));
        roundChanged++;
      }
      if (block.terminator?.op === "switch" && isConst(block.terminator.cond)) {
        const match = block.terminator.cases.find((c) => c.value === block.terminator.cond.value);
        block.setTerminator(Terminator.br(match ? match.target : block.terminator.defaultTarget));
        roundChanged++;
      }
    }
    changed += roundChanged;
    if (!roundChanged) break;
  }
  return changed;
}
export function copyPropagateFunction(fn) {
  let changed = 0;
  for (const { instruction } of [...fn.allInstructions()]) {
    if (instruction.op === "copy" && instruction.dest) {
      changed += fn.replaceAllUses(instruction.dest, instruction.args[0]);
    }
  }
  return changed;
}
export function deadCodeEliminateFunction(fn, module = null) {
  let removed = 0;
  let rounds = 0;
  while (rounds++ < 100) {
    const reachable = reachableBlocks(fn);
    for (const block of [...fn.blocks]) {
      if (!reachable.has(block.label) && block !== fn.entry) {
        fn.removeBlock(block.label);
        removed++;
      }
    }
    repairPhiIncoming(fn);
    const defs = fn.definitions();
    const live = new Set();
    const worklist = [];
    const markValue = (value) => {
      if (isVar(value) && !live.has(value.name)) {
        live.add(value.name);
        worklist.push(value.name);
      }
    };
    for (const block of fn.blocks) {
      if (block.terminator) for (const value of block.terminator.operands()) markValue(value);
      for (const instruction of block.instructions) {
        if (hasSideEffects(instruction, module)) {
          if (instruction.dest) markValue(varValue(instruction.dest, instruction.type));
          for (const value of instruction.operands()) markValue(value);
        }
      }
    }
    while (worklist.length) {
      const name = worklist.pop();
      const def = defs.get(name);
      if (def?.instruction) {
        for (const value of def.instruction.operands()) markValue(value);
      }
    }
    let roundRemoved = 0;
    for (const block of fn.blocks) {
      const before = block.instructions.length;
      block.instructions = block.instructions.filter((instruction) => {
        if (!instruction.dest) return true;
        if (hasSideEffects(instruction, module)) return true;
        return live.has(instruction.dest);
      });
      roundRemoved += before - block.instructions.length;
    }
    removed += roundRemoved;
    if (!roundRemoved) break;
  }
  return removed;
}
export function repairPhiIncoming(fn) {
  const preds = predecessorMap(fn);
  let changed = 0;
  for (const block of fn.blocks) {
    const expected = new Set(preds.get(block.label) ?? []);
    for (const phi of block.phis()) {
      const before = phi.incoming.length;
      phi.incoming = phi.incoming.filter((entry) => expected.has(entry.block));
      changed += before - phi.incoming.length;
    }
  }
  return changed;
}
export function simplifyCFGFunction(fn) {
  let changed = 0;
  let rounds = 0;
  while (rounds++ < 50) {
    let round = 0;
    round += constantFoldFunction(fn);
    const reachable = reachableBlocks(fn);
    for (const block of [...fn.blocks]) {
      if (!reachable.has(block.label) && block !== fn.entry) {
        fn.removeBlock(block.label);
        round++;
      }
    }
    repairPhiIncoming(fn);
    for (const block of [...fn.blocks]) {
      if (block === fn.entry) continue;
      if (block.instructions.length === 0 && block.terminator?.op === "br") {
        const target = block.terminator.target;
        if (target === block.label) continue;
        const preds = predecessorMap(fn).get(block.label) ?? [];
        if (!preds.length) continue;
        const targetBlock = fn.blockByLabel(target);
        if (targetBlock?.phis().length && preds.length > 1) continue;
        for (const predLabel of preds) {
          const pred = fn.blockByLabel(predLabel);
          pred.terminator.remapTargets((label) => (label === block.label ? target : label));
        }
        if (targetBlock) {
          for (const phi of targetBlock.phis()) {
            const entry = phi.incoming.find((e) => e.block === block.label);
            if (entry && preds.length === 1) entry.block = preds[0];
          }
        }
        fn.removeBlock(block.label);
        round++;
      }
    }
    for (const block of fn.blocks) {
      if (block.terminator?.op === "condbr" && block.terminator.trueTarget === block.terminator.falseTarget) {
        block.setTerminator(Terminator.br(block.terminator.trueTarget));
        round++;
      }
    }
    repairPhiIncoming(fn);
    changed += round;
    if (!round) break;
  }
  return changed;
}
function valueKey(value) {
  return isConst(value) ? `c:${value.type}:${value.value}` : `%${value.name}`;
}
export function commonSubexpressionFunction(fn) {
  let removed = 0;
  const available = new Map();
  for (const block of fn.blocks) {
    const local = new Map(available);
    for (const instruction of [...block.instructions]) {
      if (!instruction.dest || instruction.op === "phi" || instruction.op === "alloca"
        || instruction.op === "load" || instruction.op === "call") continue;
      let operands = instruction.args.map(valueKey);
      if (isCommutative(instruction.op)) operands = [...operands].sort();
      const key = `${instruction.op}:${instruction.type}:${operands.join(",")}`;
      if (local.has(key)) {
        replaceUsesAndRemove(fn, instruction, varValue(local.get(key), instruction.type));
        removed++;
      } else {
        local.set(key, instruction.dest);
      }
    }
    if (block.successors().length === 1) {
      const succ = fn.blockByLabel(block.successors()[0]);
      const preds = predecessorMap(fn).get(block.successors()[0]) ?? [];
      if (succ && preds.length === 1) {
        for (const [key, value] of local) available.set(key, value);
      }
    }
  }
  return removed;
}
export function strengthReduceFunction(fn) {
  let changed = 0;
  for (const block of fn.blocks) {
    for (const instruction of block.instructions) {
      if (instruction.op !== "mul") continue;
      const [a, b] = instruction.args;
      const constSide = isConst(b) ? b : isConst(a) ? a : null;
      const varSide = isConst(b) ? a : b;
      if (!constSide || constSide.value <= 0) continue;
      const power = Math.log2(constSide.value);
      if (Number.isInteger(power) && power > 0) {
        instruction.op = "shl";
        instruction.args = [varSide, constValue(power)];
        changed++;
      }
    }
    for (const instruction of block.instructions) {
      if (instruction.op === "div" && isConst(instruction.args[1])) {
        const divisor = instruction.args[1].value;
        const power = Math.log2(divisor);
        if (divisor > 0 && Number.isInteger(power) && power > 0) {
          instruction.meta.strengthReducedFrom = "div";
        }
      }
    }
  }
  return changed;
}
export function ensurePreheader(fn, loop) {
  const preds = predecessorMap(fn).get(loop.header) ?? [];
  const outside = preds.filter((label) => !loop.blocks.has(label));
  if (outside.length === 1) {
    const candidate = fn.blockByLabel(outside[0]);
    if (candidate.terminator?.op === "br" && candidate.terminator.target === loop.header) {
      loop.preheader = outside[0];
      return candidate;
    }
  }
  const preheaderLabel = fn.freshLabel(`${loop.header}.preheader`);
  const preheader = fn.addBlock(preheaderLabel);
  preheader.setTerminator(Terminator.br(loop.header));
  for (const label of outside) {
    const pred = fn.blockByLabel(label);
    pred.terminator.remapTargets((target) => (target === loop.header ? preheaderLabel : target));
  }
  const header = fn.blockByLabel(loop.header);
  for (const phi of header.phis()) {
    const outsideEntries = phi.incoming.filter((entry) => !loop.blocks.has(entry.block));
    if (outsideEntries.length === 1) {
      outsideEntries[0].block = preheaderLabel;
    } else if (outsideEntries.length > 1) {
      const first = outsideEntries[0].value;
      phi.incoming = phi.incoming.filter((entry) => loop.blocks.has(entry.block));
      phi.incoming.push({ value: first, block: preheaderLabel });
    }
  }
  const entryIndex = fn.blocks.indexOf(fn.entry);
  fn.blocks.splice(fn.blocks.indexOf(preheader), 1);
  const headerIndex = fn.blocks.indexOf(header);
  fn.blocks.splice(Math.max(entryIndex + 1, headerIndex), 0, preheader);
  loop.preheader = preheaderLabel;
  return preheader;
}
export function loopInvariantCodeMotionFunction(fn) {
  let hoistedTotal = 0;
  const loops = findLoops(fn);
  for (const loop of loops) {
    const definedInLoop = new Set();
    for (const label of loop.blocks) {
      for (const instruction of fn.blockByLabel(label).instructions) {
        if (instruction.dest) definedInLoop.add(instruction.dest);
      }
    }
    const invariant = new Set();
    const invariantInstructions = [];
    let changed = true;
    while (changed) {
      changed = false;
      for (const label of loop.blocks) {
        const block = fn.blockByLabel(label);
        for (const instruction of block.instructions) {
          if (!instruction.dest || invariant.has(instruction.dest)) continue;
          if (instruction.op === "phi" || instruction.op === "alloca" || instruction.op === "load"
            || instruction.op === "call" || instruction.op === "store" || mayTrap(instruction)) continue;
          const operandsInvariant = instruction.operands().every((value) => {
            if (!isVar(value)) return true;
            return !definedInLoop.has(value.name) || invariant.has(value.name);
          });
          if (operandsInvariant) {
            invariant.add(instruction.dest);
            invariantInstructions.push({ block, instruction });
            changed = true;
          }
        }
      }
    }
    if (!invariantInstructions.length) continue;
    const preheader = ensurePreheader(fn, loop);
    invariantInstructions.sort((a, b) => {
      const aUsesB = a.instruction.usedVarNames().includes(b.instruction.dest) ? 1 : 0;
      const bUsesA = b.instruction.usedVarNames().includes(a.instruction.dest) ? -1 : 0;
      return aUsesB + bUsesA;
    });
    const ordered = [];
    const placed = new Set();
    const visit = (item) => {
      if (placed.has(item.instruction.dest)) return;
      for (const dep of invariantInstructions) {
        if (item.instruction.usedVarNames().includes(dep.instruction.dest)) visit(dep);
      }
      placed.add(item.instruction.dest);
      ordered.push(item);
    };
    for (const item of invariantInstructions) visit(item);
    for (const { block, instruction } of ordered) {
      const index = block.instructions.indexOf(instruction);
      if (index < 0) continue;
      block.instructions.splice(index, 1);
      instruction.meta.hoistedFrom = block.label;
      preheader.instructions.push(instruction);
      hoistedTotal++;
    }
  }
  return hoistedTotal;
}
export function reassociateFunction(fn) {
  let changed = 0;
  const defs = fn.definitions();
  for (const { instruction } of fn.allInstructions()) {
    if (!["add", "mul", "and", "or", "xor"].includes(instruction.op)) continue;
    const [a, b] = instruction.args;
    if (isConst(a) && isVar(b)) {
      instruction.args = [b, a];
      changed++;
    }
    if (isVar(instruction.args[0]) && isConst(instruction.args[1])) {
      const def = defs.get(instruction.args[0].name)?.instruction;
      if (def && def.op === instruction.op && isConst(def.args[1]) && isVar(def.args[0])) {
        const combined = evaluateBinop(instruction.op, def.args[1].value, instruction.args[1].value, instruction.type);
        instruction.args = [def.args[0], constValue(combined, instruction.type)];
        changed++;
      }
    }
  }
  return changed;
}
export function runFunctionPasses(fn, module = null, options = {}) {
  const stats = {};
  const record = (name, value) => { stats[name] = (stats[name] ?? 0) + value; };
  const iterations = options.iterations ?? 3;
  for (let iteration = 0; iteration < iterations; iteration++) {
    let total = 0;
    const step = (name, value) => { record(name, value); total += value; };
    if (options.constantFold !== false) step("constantFold", constantFoldFunction(fn));
    if (options.copyPropagate !== false) step("copyPropagate", copyPropagateFunction(fn));
    if (options.reassociate !== false) step("reassociate", reassociateFunction(fn));
    if (options.cse !== false) step("cse", commonSubexpressionFunction(fn));
    if (options.strengthReduce !== false) step("strengthReduce", strengthReduceFunction(fn));
    if (options.licm !== false) step("licm", loopInvariantCodeMotionFunction(fn));
    if (options.simplifyCFG !== false) step("simplifyCFG", simplifyCFGFunction(fn));
    if (options.dce !== false) step("dce", deadCodeEliminateFunction(fn, module));
    if (!total) break;
  }
  return stats;
}
export function runModulePasses(module, options = {}) {
  const aggregate = {};
  for (const fn of module.functions) {
    if (fn.declaration) continue;
    const stats = runFunctionPasses(fn, module, options);
    for (const [key, value] of Object.entries(stats)) aggregate[key] = (aggregate[key] ?? 0) + value;
  }
  return aggregate;
}
