// Compiler from AST to backtracking-VM bytecode.
//
// Instruction set (each instruction is a plain object with an `op`):
//   char     { value, dir }        consume one literal code point
//   str      { value, dir }        consume a run of literals (peephole)
//   any      { dir }               dot
//   class    { cls, dir }          character class
//   split    { a, b }              try a first; push b as a backtrack point
//   jmp      { to }
//   save     { slot }              captures[slot] = pos
//   clear    { indices }           reset capture pairs to undefined
//   loopMark { slot }              remember pos at iteration start
//   loopProgress { slot }          fail if pos has not moved since mark
//   assert   { kind }              start|end|word|notWord
//   backref  { index, dir }
//   look     { dir, negate, program }  atomic lookahead / lookbehind
//   match                          accept
//   fail                           force backtracking
//   nop
//
// `dir` is "forward" for ordinary matching and "backward" inside a
// lookbehind. Compiling a lookbehind backwards (sequence reversed, every
// consuming instruction stepping left, capture save slots swapped) gives
// the ECMAScript preference order for free: a lazy quantifier inside a
// lookbehind prefers the shortest text ending at the current position,
// exactly as native RegExp does.

import { collectCaptures } from "./ast.mjs";
import { Regex2CompileError } from "./errors.mjs";

export const MAX_INSTRUCTIONS = 100000;

export class Compiler {
  constructor(options = {}) {
    this.flags = options.flags;
    this.pattern = options.pattern ?? "";
    this.loopSlotCount = 0;
    this.instructionCount = 0;
  }

  compile(ast, captureCount, groupNames) {
    const instructions = [];
    this.emitInto(instructions, ast, "forward");
    instructions.push({ op: "match" });
    const program = {
      instructions: peephole(instructions),
      captureCount,
      groupNames,
      pattern: this.pattern,
      flags: this.flags,
      loopSlots: this.loopSlotCount,
    };
    validateProgram(program);
    return program;
  }

  emit(instructions, instruction) {
    this.instructionCount += 1;
    if (this.instructionCount > MAX_INSTRUCTIONS) {
      throw new Regex2CompileError(
        `Compiled program exceeds ${MAX_INSTRUCTIONS} instructions; ` +
          "the pattern probably expands a very large bounded quantifier",
        { pattern: this.pattern },
      );
    }
    instructions.push(instruction);
    return instructions.length - 1;
  }

  emitInto(instructions, node, dir) {
    switch (node.type) {
      case "empty":
        return;
      case "char":
        this.emit(instructions, { op: "char", value: node.value, dir });
        return;
      case "any":
        this.emit(instructions, { op: "any", dir });
        return;
      case "class":
        this.emit(instructions, { op: "class", cls: node.cls, dir });
        return;
      case "seq": {
        const items = dir === "forward" ? node.items : [...node.items].reverse();
        for (const item of items) {
          this.emitInto(instructions, item, dir);
        }
        return;
      }
      case "alt":
        this.emitAlternation(instructions, node, dir);
        return;
      case "group":
        this.emitGroup(instructions, node, dir);
        return;
      case "quant":
        this.emitQuantifier(instructions, node, dir);
        return;
      case "anchor":
        this.emit(instructions, { op: "assert", kind: node.kind });
        return;
      case "backref":
        this.emit(instructions, { op: "backref", index: node.index, dir });
        return;
      case "look":
        this.emitLook(instructions, node);
        return;
      default:
        throw new Regex2CompileError(`Cannot compile node type ${node.type}`, {
          pattern: this.pattern,
          position: node.pos,
        });
    }
  }

  emitAlternation(instructions, node, dir) {
    const jumpToEnd = [];
    node.branches.forEach((branch, index) => {
      const isLast = index === node.branches.length - 1;
      if (isLast) {
        this.emitInto(instructions, branch, dir);
        return;
      }
      const splitAt = this.emit(instructions, { op: "split", a: 0, b: 0 });
      instructions[splitAt].a = instructions.length;
      this.emitInto(instructions, branch, dir);
      jumpToEnd.push(this.emit(instructions, { op: "jmp", to: 0 }));
      instructions[splitAt].b = instructions.length;
    });
    const end = instructions.length;
    for (const at of jumpToEnd) {
      instructions[at].to = end;
    }
  }

  emitGroup(instructions, node, dir) {
    if (node.index === null) {
      this.emitInto(instructions, node.child, dir);
      return;
    }
    const startSlot = node.index * 2;
    const endSlot = node.index * 2 + 1;
    // Backwards, the first position encountered is the capture's end.
    const first = dir === "forward" ? startSlot : endSlot;
    const second = dir === "forward" ? endSlot : startSlot;
    this.emit(instructions, { op: "save", slot: first });
    this.emitInto(instructions, node.child, dir);
    this.emit(instructions, { op: "save", slot: second });
  }

  emitLook(instructions, node) {
    const subInstructions = [];
    const subDir = node.dir === "ahead" ? "forward" : "backward";
    this.emitInto(subInstructions, node.child, subDir);
    subInstructions.push({ op: "match" });
    const subProgram = {
      instructions: peephole(subInstructions),
      pattern: this.pattern,
      flags: this.flags,
    };
    validateInstructions(subProgram.instructions, this.pattern);
    this.emit(instructions, {
      op: "look",
      dir: node.dir,
      negate: node.negate,
      program: subProgram,
    });
  }

  emitClear(instructions, node) {
    const indices = [...collectCaptures(node)].sort((a, b) => a - b);
    if (indices.length > 0) {
      this.emit(instructions, { op: "clear", indices });
    }
  }

  // Bounded quantifiers are expanded: {n,m} becomes n mandatory copies
  // followed by (m-n) nested optionals, or a star when m is unbounded.
  // Nesting the optionals (a (a (a)?)?)? rather than chaining them
  // (a)? (a)? (a)? preserves the preference order: giving up the last
  // copy is tried before giving up an earlier one.
  emitQuantifier(instructions, node, dir) {
    const { child, min, max, greedy } = node;
    if (max === 0) {
      return;
    }
    for (let i = 0; i < min; i += 1) {
      this.emitClear(instructions, child);
      this.emitInto(instructions, child, dir);
    }
    if (max === Infinity) {
      if (min === 0) {
        this.emitStar(instructions, child, greedy, dir);
      } else {
        // One mandatory copy was already emitted above when min >= 1, but
        // the star must still be able to add further copies. For min > 1
        // the extra mandatory copies are already in place.
        this.emitStar(instructions, child, greedy, dir);
      }
      return;
    }
    const optionalCopies = max - min;
    this.emitOptionals(instructions, child, optionalCopies, greedy, dir);
  }

  emitOptionals(instructions, child, count, greedy, dir) {
    if (count <= 0) {
      return;
    }
    const splitAt = this.emit(instructions, { op: "split", a: 0, b: 0 });
    const bodyStart = instructions.length;
    this.emitClear(instructions, child);
    this.emitInto(instructions, child, dir);
    this.emitOptionals(instructions, child, count - 1, greedy, dir);
    const end = instructions.length;
    if (greedy) {
      instructions[splitAt].a = bodyStart;
      instructions[splitAt].b = end;
    } else {
      instructions[splitAt].a = end;
      instructions[splitAt].b = bodyStart;
    }
  }

  // Star loop with empty-iteration protection: each iteration records the
  // position it started at and fails if it consumed nothing. Without this,
  // (a*)* or (?:)* would loop forever. Failing the empty iteration makes
  // the VM backtrack to the split's exit branch, which restores the
  // captures from before the empty iteration.
  emitStar(instructions, child, greedy, dir) {
    const slot = this.loopSlotCount;
    this.loopSlotCount += 1;
    const splitAt = this.emit(instructions, { op: "split", a: 0, b: 0 });
    const bodyStart = instructions.length;
    this.emit(instructions, { op: "loopMark", slot });
    this.emitClear(instructions, child);
    this.emitInto(instructions, child, dir);
    this.emit(instructions, { op: "loopProgress", slot });
    this.emit(instructions, { op: "jmp", to: splitAt });
    const end = instructions.length;
    if (greedy) {
      instructions[splitAt].a = bodyStart;
      instructions[splitAt].b = end;
    } else {
      instructions[splitAt].a = end;
      instructions[splitAt].b = bodyStart;
    }
  }
}

// Peephole pass: merge runs of literal characters into a single str
// instruction and thread jumps that land on another jump. Merging is safe
// because there is no backtrack point between consecutive literals; if the
// run fails part-way, the whole attempt fails either way. Split targets
// are remapped through the compaction.
export function peephole(instructions) {
  const merged = [];
  const targets = jumpTargets(instructions);
  const oldToNew = new Array(instructions.length + 1);
  let i = 0;
  while (i < instructions.length) {
    oldToNew[i] = merged.length;
    const instruction = instructions[i];
    if (instruction.op === "char") {
      let value = instruction.value;
      let j = i + 1;
      while (
        j < instructions.length &&
        instructions[j].op === "char" &&
        instructions[j].dir === instruction.dir &&
        !targets.has(j)
      ) {
        // Backwards, later instructions consume earlier text, so the
        // merged string is built by prepending.
        value =
          instruction.dir === "forward"
            ? value + instructions[j].value
            : instructions[j].value + value;
        oldToNew[j] = merged.length;
        j += 1;
      }
      if (j - i > 1) {
        merged.push({ op: "str", value, dir: instruction.dir });
      } else {
        merged.push(instruction);
      }
      i = j;
      continue;
    }
    if (instruction.op === "nop") {
      i += 1;
      continue;
    }
    merged.push(instruction);
    i += 1;
  }
  oldToNew[instructions.length] = merged.length;
  for (const instruction of merged) {
    if (instruction.op === "split") {
      instruction.a = oldToNew[instruction.a];
      instruction.b = oldToNew[instruction.b];
    } else if (instruction.op === "jmp") {
      instruction.to = oldToNew[instruction.to];
    }
  }
  threadJumps(merged);
  return merged;
}

function jumpTargets(instructions) {
  const targets = new Set();
  for (const instruction of instructions) {
    if (instruction.op === "split") {
      targets.add(instruction.a);
      targets.add(instruction.b);
    } else if (instruction.op === "jmp") {
      targets.add(instruction.to);
    }
  }
  return targets;
}

function threadJumps(instructions) {
  for (const instruction of instructions) {
    if (instruction.op === "jmp") {
      instruction.to = followJumps(instructions, instruction.to);
    } else if (instruction.op === "split") {
      instruction.a = followJumps(instructions, instruction.a);
      instruction.b = followJumps(instructions, instruction.b);
    }
  }
}

function followJumps(instructions, target) {
  const seen = new Set();
  let current = target;
  while (
    current < instructions.length &&
    instructions[current].op === "jmp" &&
    !seen.has(current)
  ) {
    seen.add(current);
    current = instructions[current].to;
  }
  return current;
}

export function validateProgram(program) {
  validateInstructions(program.instructions, program.pattern);
  if (!Number.isInteger(program.captureCount) || program.captureCount < 0) {
    throw new Regex2CompileError("Program has an invalid capture count", {
      pattern: program.pattern,
    });
  }
  return true;
}

export function validateInstructions(instructions, pattern = "") {
  if (instructions.length === 0) {
    throw new Regex2CompileError("Program is empty", { pattern });
  }
  instructions.forEach((instruction, index) => {
    const checkTarget = (target, what) => {
      if (!Number.isInteger(target) || target < 0 || target > instructions.length) {
        throw new Regex2CompileError(
          `Instruction ${index} (${instruction.op}) has invalid ${what} target ${target}`,
          { pattern },
        );
      }
    };
    switch (instruction.op) {
      case "split":
        checkTarget(instruction.a, "preferred");
        checkTarget(instruction.b, "fallback");
        break;
      case "jmp":
        checkTarget(instruction.to, "jump");
        break;
      case "save":
        if (!Number.isInteger(instruction.slot) || instruction.slot < 0) {
          throw new Regex2CompileError(`Instruction ${index} has invalid save slot`, {
            pattern,
          });
        }
        break;
      case "look":
        validateInstructions(instruction.program.instructions, pattern);
        break;
      case "char":
      case "str":
      case "any":
      case "class":
      case "clear":
      case "loopMark":
      case "loopProgress":
      case "assert":
      case "backref":
      case "match":
      case "fail":
      case "nop":
        break;
      default:
        throw new Regex2CompileError(
          `Instruction ${index} has unknown op ${instruction.op}`,
          { pattern },
        );
    }
  });
  return true;
}

export function disassemble(program) {
  const lines = [];
  disassembleInto(program.instructions, lines, "");
  return lines.join("\n");
}

function disassembleInto(instructions, lines, indent) {
  instructions.forEach((instruction, index) => {
    const label = `${indent}${String(index).padStart(4, "0")}  `;
    switch (instruction.op) {
      case "char":
        lines.push(`${label}char ${JSON.stringify(instruction.value)} ${arrow(instruction.dir)}`);
        break;
      case "str":
        lines.push(`${label}str ${JSON.stringify(instruction.value)} ${arrow(instruction.dir)}`);
        break;
      case "any":
        lines.push(`${label}any ${arrow(instruction.dir)}`);
        break;
      case "class":
        lines.push(`${label}class ${instruction.cls.toString()} ${arrow(instruction.dir)}`);
        break;
      case "split":
        lines.push(`${label}split prefer=${instruction.a} fallback=${instruction.b}`);
        break;
      case "jmp":
        lines.push(`${label}jmp ${instruction.to}`);
        break;
      case "save":
        lines.push(`${label}save slot=${instruction.slot} (group ${instruction.slot >> 1} ${instruction.slot % 2 === 0 ? "start" : "end"})`);
        break;
      case "clear":
        lines.push(`${label}clear groups=[${instruction.indices.join(", ")}]`);
        break;
      case "loopMark":
        lines.push(`${label}loopMark slot=${instruction.slot}`);
        break;
      case "loopProgress":
        lines.push(`${label}loopProgress slot=${instruction.slot}`);
        break;
      case "assert":
        lines.push(`${label}assert ${instruction.kind}`);
        break;
      case "backref":
        lines.push(`${label}backref \\${instruction.index} ${arrow(instruction.dir)}`);
        break;
      case "look": {
        const kind = `${instruction.negate ? "negative" : "positive"} look${instruction.dir}`;
        lines.push(`${label}look ${kind} {`);
        disassembleInto(instruction.program.instructions, lines, `${indent}  `);
        lines.push(`${indent}     }`);
        break;
      }
      case "match":
        lines.push(`${label}match`);
        break;
      case "fail":
        lines.push(`${label}fail`);
        break;
      case "nop":
        lines.push(`${label}nop`);
        break;
      default:
        lines.push(`${label}${instruction.op}`);
        break;
    }
  });
}

function arrow(dir) {
  return dir === "forward" ? "->" : "<-";
}

export function countInstructions(program) {
  let total = program.instructions.length;
  for (const instruction of program.instructions) {
    if (instruction.op === "look") {
      total += countInstructions(instruction.program);
    }
  }
  return total;
}

export function compilePattern(ast, captureCount, groupNames, flags, pattern) {
  const compiler = new Compiler({ flags, pattern });
  return compiler.compile(ast, captureCount, groupNames);
}
