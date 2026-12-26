import { applyBinop, applyUnop } from "./runtime.mjs";
import { constOperand, varOperand, countInstrs } from "./ir.mjs";
const PURE_OPS = new Set([
  "copy",
  "const",
  "bin",
  "un",
  "field",
  "index",
  "tupleGet",
  "payload",
  "isVariant",
  "makeStruct",
  "makeStructRest",
  "makeEnum",
  "makeArray",
  "makeTuple",
  "arrayRepeat",
  "range",
  "cast",
  "deref",
  "fnRef",
  "closure",
  "makeRefValue",
]);
export function cloneIR(ir) {
  return {
    functions: structuredClone(ir.functions),
    consts: ir.consts,
    structs: ir.structs,
    enums: ir.enums,
  };
}
export function optimizeIR(input, options) {
  const opts = options || {};
  const level = opts.level === undefined ? 1 : opts.level;
  const ir = cloneIR(input);
  const stats = {
    before: countInstrs(ir),
    after: 0,
    folded: 0,
    propagated: 0,
    removed: 0,
    inlined: 0,
    branchesSimplified: 0,
    rounds: 0,
  };
  if (level === 0) {
    stats.after = stats.before;
    return { ir, stats };
  }
  for (let round = 0; round < 4; round += 1) {
    stats.rounds += 1;
    let changed = 0;
    changed += constantFold(ir, stats);
    changed += copyPropagate(ir, stats);
    changed += simplifyBranches(ir, stats);
    if (level >= 2) {
      changed += inlineSmallFunctions(ir, stats);
    }
    changed += deadCodeElimination(ir, stats);
    changed += removeEmptyBlocks(ir, stats);
    if (changed === 0) {
      break;
    }
  }
  stats.after = countInstrs(ir);
  return { ir, stats };
}
function operandValue(operand) {
  if (operand && operand.kind === "const") {
    return { isConst: true, value: operand.value };
  }
  return { isConst: false, value: undefined };
}
export function constantFold(ir, stats) {
  let changed = 0;
  for (const fn of ir.functions) {
    for (const block of fn.blocks) {
      for (const instr of block.instrs) {
        if (instr.op === "bin") {
          const left = operandValue(instr.left);
          const right = operandValue(instr.right);
          if (left.isConst && right.isConst) {
            try {
              const value = applyBinop(instr.operator, left.value, right.value);
              replaceWithConst(instr, value);
              changed += 1;
              if (stats) {
                stats.folded += 1;
              }
            } catch (err) {
              void err;
            }
          } else if (instr.operator === "+" && right.isConst && right.value === 0) {
            replaceWithCopy(instr, instr.left);
            changed += 1;
          } else if (instr.operator === "+" && left.isConst && left.value === 0) {
            replaceWithCopy(instr, instr.right);
            changed += 1;
          } else if (instr.operator === "*" && right.isConst && right.value === 1) {
            replaceWithCopy(instr, instr.left);
            changed += 1;
          } else if (instr.operator === "*" && left.isConst && left.value === 1) {
            replaceWithCopy(instr, instr.right);
            changed += 1;
          } else if (instr.operator === "*" && right.isConst && right.value === 0) {
            replaceWithConst(instr, 0);
            changed += 1;
          } else if (instr.operator === "*" && left.isConst && left.value === 0) {
            replaceWithConst(instr, 0);
            changed += 1;
          } else if (instr.operator === "-" && right.isConst && right.value === 0) {
            replaceWithCopy(instr, instr.left);
            changed += 1;
          } else if (instr.operator === "&&" && left.isConst && left.value === true) {
            replaceWithCopy(instr, instr.right);
            changed += 1;
          } else if (instr.operator === "||" && left.isConst && left.value === false) {
            replaceWithCopy(instr, instr.right);
            changed += 1;
          }
        } else if (instr.op === "un") {
          const inner = operandValue(instr.operand);
          if (inner.isConst) {
            try {
              const value = applyUnop(instr.operator, inner.value);
              replaceWithConst(instr, value);
              changed += 1;
              if (stats) {
                stats.folded += 1;
              }
            } catch (err) {
              void err;
            }
          }
        } else if (instr.op === "cast") {
          const inner = operandValue(instr.operand);
          if (inner.isConst && typeof inner.value === "number") {
            if (instr.target && instr.target.startsWith("i")) {
              replaceWithConst(instr, Math.trunc(inner.value));
              changed += 1;
            } else if (instr.target && instr.target.startsWith("u")) {
              replaceWithConst(instr, Math.trunc(inner.value) >>> 0);
              changed += 1;
            }
          }
        }
      }
    }
  }
  return changed;
}
function replaceWithConst(instr, value) {
  const dst = instr.dst;
  for (const key of Object.keys(instr)) {
    delete instr[key];
  }
  instr.op = "copy";
  instr.dst = dst;
  instr.src = constOperand(value);
}
function replaceWithCopy(instr, src) {
  const dst = instr.dst;
  for (const key of Object.keys(instr)) {
    delete instr[key];
  }
  instr.op = "copy";
  instr.dst = dst;
  instr.src = src;
}
function substituteOperand(operand, constMap, stats) {
  if (operand && operand.kind === "var" && constMap.has(operand.name)) {
    if (stats) {
      stats.propagated += 1;
    }
    return constOperand(constMap.get(operand.name));
  }
  return operand;
}
function substituteInstr(instr, constMap, stats) {
  let changed = 0;
  const fields = ["left", "right", "operand", "obj", "index", "value", "ref", "src", "item", "count", "start", "end", "rest", "callee"];
  for (const field of fields) {
    if (instr[field] && typeof instr[field] === "object" && instr[field].kind) {
      const next = substituteOperand(instr[field], constMap, stats);
      if (next !== instr[field]) {
        instr[field] = next;
        changed += 1;
      }
    }
  }
  if (Array.isArray(instr.args)) {
    for (let i = 0; i < instr.args.length; i += 1) {
      const next = substituteOperand(instr.args[i], constMap, stats);
      if (next !== instr.args[i]) {
        instr.args[i] = next;
        changed += 1;
      }
    }
  }
  if (Array.isArray(instr.items)) {
    for (let i = 0; i < instr.items.length; i += 1) {
      const next = substituteOperand(instr.items[i], constMap, stats);
      if (next !== instr.items[i]) {
        instr.items[i] = next;
        changed += 1;
      }
    }
  }
  if (Array.isArray(instr.captures)) {
    for (let i = 0; i < instr.captures.length; i += 1) {
      const next = substituteOperand(instr.captures[i], constMap, stats);
      if (next !== instr.captures[i]) {
        instr.captures[i] = next;
        changed += 1;
      }
    }
  }
  if (instr.fields && typeof instr.fields === "object") {
    for (const key of Object.keys(instr.fields)) {
      const next = substituteOperand(instr.fields[key], constMap, stats);
      if (next !== instr.fields[key]) {
        instr.fields[key] = next;
        changed += 1;
      }
    }
  }
  return changed;
}
export function copyPropagate(ir, stats) {
  let changed = 0;
  for (const fn of ir.functions) {
    for (const block of fn.blocks) {
      const constMap = new Map();
      for (const instr of block.instrs) {
        changed += substituteInstr(instr, constMap, stats);
        if (instr.dst) {
          if (instr.op === "copy" && instr.src && instr.src.kind === "const") {
            constMap.set(instr.dst, instr.src.value);
          } else {
            constMap.delete(instr.dst);
          }
        }
        if (instr.op === "storeDeref") {
          constMap.clear();
        }
      }
      if (block.term && block.term.op === "branch") {
        const next = substituteOperand(block.term.cond, constMap, stats);
        if (next !== block.term.cond) {
          block.term.cond = next;
          changed += 1;
        }
      }
      if (block.term && block.term.op === "return") {
        const next = substituteOperand(block.term.value, constMap, stats);
        if (next !== block.term.value) {
          block.term.value = next;
          changed += 1;
        }
      }
    }
  }
  return changed;
}
export function simplifyBranches(ir, stats) {
  let changed = 0;
  for (const fn of ir.functions) {
    for (const block of fn.blocks) {
      if (!block.term || block.term.op !== "branch") {
        continue;
      }
      const cond = operandValue(block.term.cond);
      if (cond.isConst) {
        const target = cond.value === true ? block.term.then : block.term.else;
        block.term = { op: "jump", target };
        changed += 1;
        if (stats) {
          stats.branchesSimplified += 1;
        }
      } else if (block.term.then === block.term.else) {
        block.term = { op: "jump", target: block.term.then };
        changed += 1;
        if (stats) {
          stats.branchesSimplified += 1;
        }
      }
    }
  }
  return changed;
}
function collectUsedVars(fn) {
  const used = new Set();
  const visitOperand = (operand) => {
    if (operand && operand.kind === "var") {
      used.add(operand.name);
    }
  };
  for (const block of fn.blocks) {
    for (const instr of block.instrs) {
      visitInstrOperands(instr, visitOperand);
      if (instr.op === "makeRef" && instr.targetVar) {
        used.add(instr.targetVar);
      }
    }
    if (block.term) {
      visitOperand(block.term.cond);
      visitOperand(block.term.value);
    }
  }
  return used;
}
function visitInstrOperands(instr, visit) {
  const fields = ["left", "right", "operand", "obj", "index", "value", "ref", "src", "item", "count", "start", "end", "rest"];
  for (const field of fields) {
    if (instr[field] && typeof instr[field] === "object") {
      visit(instr[field]);
    }
  }
  if (instr.callee && typeof instr.callee === "object") {
    visit(instr.callee);
  }
  if (Array.isArray(instr.args)) {
    for (const arg of instr.args) {
      visit(arg);
    }
  }
  if (Array.isArray(instr.items)) {
    for (const item of instr.items) {
      visit(item);
    }
  }
  if (Array.isArray(instr.captures)) {
    for (const capture of instr.captures) {
      visit(capture);
    }
  }
  if (instr.fields && typeof instr.fields === "object") {
    for (const key of Object.keys(instr.fields)) {
      visit(instr.fields[key]);
    }
  }
}
export function deadCodeElimination(ir, stats) {
  let totalChanged = 0;
  for (const fn of ir.functions) {
    let changed = true;
    while (changed) {
      changed = false;
      const used = collectUsedVars(fn);
      for (const block of fn.blocks) {
        const kept = [];
        for (const instr of block.instrs) {
          if (instr.dst && PURE_OPS.has(instr.op) && !used.has(instr.dst)) {
            changed = true;
            totalChanged += 1;
            if (stats) {
              stats.removed += 1;
            }
            continue;
          }
          kept.push(instr);
        }
        block.instrs = kept;
      }
    }
  }
  return totalChanged;
}
export function removeEmptyBlocks(ir, stats) {
  let changed = 0;
  for (const fn of ir.functions) {
    const jumpTargets = new Map();
    for (const block of fn.blocks) {
      if (block.instrs.length === 0 && block.term && block.term.op === "jump") {
        if (block.label !== fn.entry && block.term.target !== block.label) {
          jumpTargets.set(block.label, block.term.target);
        }
      }
    }
    if (jumpTargets.size === 0) {
      continue;
    }
    const resolve = (label) => {
      let current = label;
      const seen = new Set();
      while (jumpTargets.has(current) && !seen.has(current)) {
        seen.add(current);
        current = jumpTargets.get(current);
      }
      return current;
    };
    for (const block of fn.blocks) {
      if (!block.term) {
        continue;
      }
      if (block.term.op === "jump") {
        const next = resolve(block.term.target);
        if (next !== block.term.target) {
          block.term.target = next;
          changed += 1;
        }
      }
      if (block.term.op === "branch") {
        const nextThen = resolve(block.term.then);
        const nextElse = resolve(block.term.else);
        if (nextThen !== block.term.then || nextElse !== block.term.else) {
          block.term.then = nextThen;
          block.term.else = nextElse;
          changed += 1;
        }
      }
    }
    void stats;
  }
  return changed;
}
function isRecursive(fn, name) {
  for (const block of fn.blocks) {
    for (const instr of block.instrs) {
      if (instr.op === "call" && instr.callee === name) {
        return true;
      }
    }
  }
  return false;
}
function instrCount(fn) {
  let total = 0;
  for (const block of fn.blocks) {
    total += block.instrs.length;
  }
  return total;
}
export function inlineSmallFunctions(ir, stats) {
  let changed = 0;
  const byName = new Map();
  for (const fn of ir.functions) {
    byName.set(fn.name, fn);
  }
  let inlineCounter = 0;
  for (const caller of ir.functions) {
    for (const block of caller.blocks) {
      const expanded = [];
      for (const instr of block.instrs) {
        if (instr.op !== "call" || typeof instr.callee !== "string") {
          expanded.push(instr);
          continue;
        }
        const callee = byName.get(instr.callee);
        if (!callee || callee === caller) {
          expanded.push(instr);
          continue;
        }
        if (callee.blocks.length !== 1) {
          expanded.push(instr);
          continue;
        }
        if (instrCount(callee) > 10) {
          expanded.push(instr);
          continue;
        }
        if (isRecursive(callee, callee.name)) {
          expanded.push(instr);
          continue;
        }
        const calleeBlock = callee.blocks[0];
        if (!calleeBlock.term || calleeBlock.term.op !== "return") {
          expanded.push(instr);
          continue;
        }
        const hasSideEffectCall = calleeBlock.instrs.some((i) => i.op === "call" || i.op === "callValue");
        if (hasSideEffectCall) {
          expanded.push(instr);
          continue;
        }
        inlineCounter += 1;
        const prefix = "__inl" + inlineCounter + "_";
        const rename = new Map();
        const renameVar = (name) => {
          if (!rename.has(name)) {
            rename.set(name, prefix + name.replace(/[^A-Za-z0-9_]/g, "_"));
          }
          return rename.get(name);
        };
        const renameOperand = (operand) => {
          if (operand && operand.kind === "var") {
            return varOperand(renameVar(operand.name));
          }
          return operand;
        };
        for (let i = 0; i < callee.params.length; i += 1) {
          expanded.push({
            op: "copy",
            dst: renameVar(callee.params[i]),
            src: instr.args[i] || constOperand(null),
          });
        }
        for (const calleeInstr of calleeBlock.instrs) {
          const copy = structuredClone(calleeInstr);
          if (copy.dst) {
            copy.dst = renameVar(copy.dst);
          }
          if (copy.targetVar) {
            copy.targetVar = renameVar(copy.targetVar);
          }
          renameInstrOperands(copy, renameOperand);
          expanded.push(copy);
        }
        expanded.push({
          op: "copy",
          dst: instr.dst,
          src: renameOperand(calleeBlock.term.value),
        });
        changed += 1;
        if (stats) {
          stats.inlined += 1;
        }
      }
      block.instrs = expanded;
    }
  }
  return changed;
}
function renameInstrOperands(instr, renameOperand) {
  const fields = ["left", "right", "operand", "obj", "index", "value", "ref", "src", "item", "count", "start", "end", "rest"];
  for (const field of fields) {
    if (instr[field] && typeof instr[field] === "object" && instr[field].kind) {
      instr[field] = renameOperand(instr[field]);
    }
  }
  if (instr.callee && typeof instr.callee === "object") {
    instr.callee = renameOperand(instr.callee);
  }
  if (Array.isArray(instr.args)) {
    instr.args = instr.args.map(renameOperand);
  }
  if (Array.isArray(instr.items)) {
    instr.items = instr.items.map(renameOperand);
  }
  if (Array.isArray(instr.captures)) {
    instr.captures = instr.captures.map(renameOperand);
  }
  if (instr.fields && typeof instr.fields === "object") {
    for (const key of Object.keys(instr.fields)) {
      instr.fields[key] = renameOperand(instr.fields[key]);
    }
  }
}
export function reachableFunctions(ir, entryName) {
  const byName = new Map();
  for (const fn of ir.functions) {
    byName.set(fn.name, fn);
  }
  const seen = new Set();
  const stack = [entryName || "main"];
  while (stack.length > 0) {
    const name = stack.pop();
    if (seen.has(name)) {
      continue;
    }
    seen.add(name);
    const fn = byName.get(name);
    if (!fn) {
      continue;
    }
    for (const block of fn.blocks) {
      for (const instr of block.instrs) {
        if (instr.op === "call" && typeof instr.callee === "string") {
          stack.push(instr.callee);
        }
        if (instr.op === "closure" && instr.funcName) {
          stack.push(instr.funcName);
        }
        if (instr.op === "fnRef" && instr.name) {
          stack.push(instr.name);
        }
      }
    }
  }
  return seen;
}
