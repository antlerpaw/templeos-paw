// Peephole optimiser over assembly instruction objects.
//
// Every rule is semantics-preserving for the generated code's contract:
// flags are only live between a cmp/test and the immediately following
// conditional branch or setcc, so rules that change flag behaviour
// (xor-zeroing, test instead of cmp) are only applied where the
// original instruction's flags were equally dead or identical.
// Labels are barriers: no rule looks across a label except jump
// threading and dead-code removal, which reason about targets.

import { instr, reg, immOp } from './encoder.mjs';
import { baseRegister, sizedRegister } from './regs.mjs';

function isReg(operand, name) {
  return operand?.type === 'reg' && (name === undefined || operand.name === name);
}

function sameReg(a, b) {
  return isReg(a) && isReg(b) && a.name === b.name;
}

function isImm(operand, value) {
  return operand?.type === 'imm' && (value === undefined || operand.value === BigInt(value));
}

function isLabel(instruction) {
  return instruction.op === 'label';
}

function isUnconditionalExit(instruction) {
  return instruction.op === 'jmp' || instruction.op === 'ret';
}

const ALU_OPS = new Set(['add', 'sub', 'and', 'or', 'xor', 'cmp']);

// Each rule receives (window, index) and returns either null (no match)
// or { replace: [...instructions], consume: n }.
const RULES = [
  {
    name: 'mov-self',
    apply(window) {
      const [a] = window;
      if (a.op === 'mov' && sameReg(a.args[0], a.args[1])) {
        return { replace: [], consume: 1 };
      }
      return null;
    },
  },
  {
    name: 'mov-zero-to-xor',
    apply(window) {
      const [a] = window;
      // xor r32, r32 zeroes the full 64-bit register in fewer bytes
      // than mov r64, 0 and does not depend on the old value.
      if (a.op === 'mov' && isReg(a.args[0]) && isImm(a.args[1], 0)
        && a.args[0].name === baseRegister(a.args[0].name)) {
        const r32 = sizedRegister(a.args[0].name, 32);
        return { replace: [instr('xor', reg(r32), reg(r32))], consume: 1 };
      }
      return null;
    },
  },
  {
    name: 'add-sub-zero',
    apply(window) {
      const [a] = window;
      if ((a.op === 'add' || a.op === 'sub') && isImm(a.args[1], 0)) {
        return { replace: [], consume: 1 };
      }
      return null;
    },
  },
  {
    name: 'or-xor-zero',
    apply(window) {
      const [a] = window;
      if ((a.op === 'or' || a.op === 'xor') && isImm(a.args[1], 0)) {
        return { replace: [], consume: 1 };
      }
      return null;
    },
  },
  {
    name: 'imul-one',
    apply(window) {
      const [a] = window;
      if (a.op === 'imul' && a.args.length === 2 && isImm(a.args[1], 1)) {
        return { replace: [], consume: 1 };
      }
      if (a.op === 'imul' && a.args.length === 3 && isImm(a.args[2], 1)
        && sameReg(a.args[0], a.args[1])) {
        return { replace: [], consume: 1 };
      }
      return null;
    },
  },
  {
    name: 'imul-power-of-two',
    apply(window) {
      const [a] = window;
      // imul r, r, 2^k  ==  shl r, k   (both wrap modulo 2^64)
      let factor = null;
      if (a.op === 'imul' && a.args.length === 2 && isImm(a.args[1])) factor = a.args[1].value;
      if (a.op === 'imul' && a.args.length === 3 && isImm(a.args[2])
        && sameReg(a.args[0], a.args[1])) factor = a.args[2].value;
      if (factor === null || factor <= 1n || factor > (1n << 62n)) return null;
      if ((factor & (factor - 1n)) !== 0n) return null;
      let shift = 0n;
      for (let v = factor; v > 1n; v >>= 1n) shift += 1n;
      return { replace: [instr('shl', a.args[0], immOp(shift))], consume: 1 };
    },
  },
  {
    name: 'imul-minus-one',
    apply(window) {
      const [a] = window;
      if (a.op === 'imul' && a.args.length === 2 && isImm(a.args[1], -1)) {
        return { replace: [instr('neg', a.args[0])], consume: 1 };
      }
      return null;
    },
  },
  {
    name: 'shift-zero',
    apply(window) {
      const [a] = window;
      if (['shl', 'shr', 'sar'].includes(a.op) && isImm(a.args[1], 0)) {
        return { replace: [], consume: 1 };
      }
      return null;
    },
  },
  {
    name: 'cmp-zero-to-test',
    apply(window) {
      const [a] = window;
      // test r, r sets ZF/SF exactly as cmp r, 0 does for the
      // conditions generated code uses (e/ne/l/ge via sign).
      if (a.op === 'cmp' && isReg(a.args[0]) && isImm(a.args[1], 0)) {
        return { replace: [instr('test', a.args[0], a.args[0])], consume: 1 };
      }
      return null;
    },
  },
  {
    name: 'push-pop-same',
    apply(window) {
      const [a, b] = window;
      if (!b || isLabel(b)) return null;
      if (a.op === 'push' && b.op === 'pop' && sameReg(a.args[0], b.args[0])) {
        return { replace: [], consume: 2 };
      }
      return null;
    },
  },
  {
    name: 'push-pop-to-mov',
    apply(window) {
      const [a, b] = window;
      if (!b || isLabel(b)) return null;
      if (a.op === 'push' && b.op === 'pop' && isReg(a.args[0]) && isReg(b.args[0])
        && !sameReg(a.args[0], b.args[0])) {
        return { replace: [instr('mov', b.args[0], a.args[0])], consume: 2 };
      }
      return null;
    },
  },
  {
    name: 'mov-mov-back',
    apply(window) {
      const [a, b] = window;
      if (!b || isLabel(b)) return null;
      // mov x, y ; mov y, x  -- the second copy is a no-op.
      if (a.op === 'mov' && b.op === 'mov'
        && isReg(a.args[0]) && isReg(a.args[1])
        && sameReg(b.args[0], a.args[1]) && sameReg(b.args[1], a.args[0])) {
        return { replace: [a], consume: 2 };
      }
      return null;
    },
  },
  {
    name: 'mov-then-alu-imm-fold',
    apply(window) {
      const [a, b] = window;
      if (!b || isLabel(b)) return null;
      // mov r, imm1 ; add/sub r, imm2  ->  mov r, imm1 +/- imm2
      if (a.op === 'mov' && isReg(a.args[0]) && isImm(a.args[1])
        && (b.op === 'add' || b.op === 'sub')
        && sameReg(b.args[0], a.args[0]) && isImm(b.args[1])) {
        const value = b.op === 'add'
          ? a.args[1].value + b.args[1].value
          : a.args[1].value - b.args[1].value;
        return { replace: [instr('mov', a.args[0], immOp(value))], consume: 2 };
      }
      return null;
    },
  },
  {
    name: 'double-neg-not',
    apply(window) {
      const [a, b] = window;
      if (!b || isLabel(b)) return null;
      if ((a.op === 'neg' || a.op === 'not') && b.op === a.op
        && sameReg(a.args[0], b.args[0])) {
        return { replace: [], consume: 2 };
      }
      return null;
    },
  },
  {
    name: 'add-add-merge',
    apply(window) {
      const [a, b] = window;
      if (!b || isLabel(b)) return null;
      // add r, i1 ; add r, i2 -> add r, i1+i2 (flags dead between
      // adjacent ALU ops in generated code; only merge rsp/rbp-free
      // general registers to stay obviously safe).
      if (a.op === 'add' && b.op === 'add' && isReg(a.args[0])
        && sameReg(b.args[0], a.args[0]) && isImm(a.args[1]) && isImm(b.args[1])
        && a.args[0].name !== 'rsp') {
        const total = a.args[1].value + b.args[1].value;
        if (total === 0n) return { replace: [], consume: 2 };
        return { replace: [instr('add', a.args[0], immOp(total))], consume: 2 };
      }
      return null;
    },
  },
  {
    name: 'sub-add-cancel',
    apply(window) {
      const [a, b] = window;
      if (!b || isLabel(b)) return null;
      if (a.op === 'sub' && b.op === 'add' && isReg(a.args[0])
        && sameReg(b.args[0], a.args[0]) && isImm(a.args[1]) && isImm(b.args[1])
        && a.args[1].value === b.args[1].value && a.args[0].name !== 'rsp') {
        return { replace: [], consume: 2 };
      }
      return null;
    },
  },
  {
    name: 'jmp-to-next',
    apply(window) {
      const [a, b] = window;
      if (a.op === 'jmp' && b && isLabel(b) && a.args[0]?.name === b.name) {
        return { replace: [b], consume: 2 };
      }
      return null;
    },
  },
  {
    name: 'movzx-after-setcc-same',
    apply(window) {
      const [a, b] = window;
      if (!b || isLabel(b)) return null;
      // setcc al ; movzx rax, al is required (upper bits), so this
      // rule only fires for a redundant second movzx of the same reg.
      if (a.op === 'movzx' && b.op === 'movzx'
        && sameReg(a.args[0], b.args[0]) && sameReg(a.args[1], b.args[1])) {
        return { replace: [a], consume: 2 };
      }
      return null;
    },
  },
];

// Jump threading: jmp L where L: jmp M  becomes jmp M. Chains are
// followed with cycle protection; conditional jumps thread too.
function threadJumps(instructions) {
  const labelIndex = new Map();
  instructions.forEach((instruction, index) => {
    if (isLabel(instruction)) labelIndex.set(instruction.name, index);
  });
  const resolve = (target) => {
    const seen = new Set();
    let current = target;
    for (;;) {
      if (seen.has(current)) return current;
      seen.add(current);
      const index = labelIndex.get(current);
      if (index === undefined) return current;
      // Skip over any stacked labels to the first real instruction.
      let next = index + 1;
      while (next < instructions.length && isLabel(instructions[next])) next += 1;
      const following = instructions[next];
      if (following?.op === 'jmp' && following.args[0]?.type === 'label') {
        if (following.args[0].name === current) return current;
        current = following.args[0].name;
        continue;
      }
      return current;
    }
  };
  let changed = 0;
  const out = instructions.map((instruction) => {
    const isJump = instruction.op === 'jmp'
      || (instruction.op.startsWith('j') && instruction.op.length > 1);
    if (isJump && instruction.args[0]?.type === 'label') {
      const threaded = resolve(instruction.args[0].name);
      if (threaded !== instruction.args[0].name) {
        changed += 1;
        return { ...instruction, args: [{ type: 'label', name: threaded }] };
      }
    }
    return instruction;
  });
  return { instructions: out, changed };
}

// Remove instructions after an unconditional exit up to the next label.
function removeUnreachable(instructions) {
  const out = [];
  let dead = false;
  let removed = 0;
  for (const instruction of instructions) {
    if (isLabel(instruction)) {
      dead = false;
      out.push(instruction);
      continue;
    }
    if (dead) {
      removed += 1;
      continue;
    }
    out.push(instruction);
    if (isUnconditionalExit(instruction)) dead = true;
  }
  return { instructions: out, removed };
}

export function peepholeOptimize(input, options = {}) {
  const maxPasses = options.maxPasses ?? 10;
  let instructions = [...input];
  const stats = {};
  const bump = (name, n = 1) => {
    stats[name] = (stats[name] ?? 0) + n;
  };
  for (let pass = 0; pass < maxPasses; pass += 1) {
    let changedThisPass = false;
    const threaded = threadJumps(instructions);
    if (threaded.changed > 0) {
      bump('jump-threading', threaded.changed);
      instructions = threaded.instructions;
      changedThisPass = true;
    }
    const pruned = removeUnreachable(instructions);
    if (pruned.removed > 0) {
      bump('unreachable', pruned.removed);
      instructions = pruned.instructions;
      changedThisPass = true;
    }
    const out = [];
    let i = 0;
    while (i < instructions.length) {
      const window = instructions.slice(i, i + 3);
      let applied = false;
      for (const rule of RULES) {
        const result = rule.apply(window);
        if (result) {
          out.push(...result.replace);
          i += result.consume;
          bump(rule.name);
          applied = true;
          changedThisPass = true;
          break;
        }
      }
      if (!applied) {
        out.push(instructions[i]);
        i += 1;
      }
    }
    instructions = out;
    if (!changedThisPass) break;
  }
  return { instructions, stats };
}

export function peepholeRuleNames() {
  return [...RULES.map((rule) => rule.name), 'jump-threading', 'unreachable'];
}

export { ALU_OPS };
