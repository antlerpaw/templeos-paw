// Backtracking virtual machine for regex2 bytecode.
//
// Execution model: a single deterministic thread walks the instruction
// stream; every `split` pushes its fallback branch (program counter,
// input position, capture slots and loop marks) onto an explicit
// backtrack stack. Failure pops the most recent alternative. This gives
// exactly the depth-first, leftmost-first preference order of ECMAScript
// RegExp, including greedy/lazy quantifiers and ordered alternation.
//
// Lookarounds run as sub-executions that share the step counter but not
// the backtrack stack, which makes them atomic: once a lookahead has
// succeeded, later failure never re-enters it to try another way, matching
// native semantics.
//
// The step counter is the catastrophic-backtracking guard. Every
// instruction executed (in the main program or any lookaround, across all
// start positions tried) counts as one step; exceeding maxSteps throws
// Regex2LimitError instead of running exponentially long.

import {
  charsEqualFolded,
  isLineTerminatorCode,
  isWordCode,
} from "./charclass.mjs";
import { limitError } from "./errors.mjs";

export const DEFAULT_MAX_STEPS = 1000000;

export class VM {
  constructor(program, input, options = {}) {
    this.program = program;
    this.input = input;
    this.flags = program.flags;
    this.maxSteps = options.maxSteps ?? DEFAULT_MAX_STEPS;
    this.steps = 0;
    this.attempts = 0;
    this.backtracks = 0;
    this.maxStackDepth = 0;
  }

  // Search for a match at or after `start`. When `anchored` is true only
  // the exact start position is tried (sticky flag, split scanning).
  // `candidateStarts`, when provided, is an ascending list of positions
  // worth trying (from the literal-prefix optimisation); positions before
  // `start` in it are skipped.
  search(start, options = {}) {
    const anchored = options.anchored ?? false;
    const candidates = options.candidateStarts ?? null;
    if (anchored) {
      return this.attempt(start);
    }
    if (candidates !== null) {
      for (const candidate of candidates) {
        if (candidate < start) {
          continue;
        }
        if (candidate > this.input.length) {
          break;
        }
        const result = this.attempt(candidate);
        if (result !== null) {
          return result;
        }
      }
      return null;
    }
    for (let pos = start; pos <= this.input.length; pos += 1) {
      const result = this.attempt(pos);
      if (result !== null) {
        return result;
      }
    }
    return null;
  }

  attempt(start) {
    this.attempts += 1;
    const captures = new Array((this.program.captureCount + 1) * 2).fill(undefined);
    captures[0] = start;
    const result = this.execute(this.program.instructions, start, captures, false);
    if (result === null) {
      return null;
    }
    result.captures[1] = result.pos;
    return {
      index: start,
      end: result.pos,
      captures: result.captures,
      steps: this.steps,
    };
  }

  execute(instructions, startPos, initialCaptures, isSubProgram) {
    const stack = [];
    let pc = 0;
    let pos = startPos;
    let captures = initialCaptures;
    let loopMarks = new Map();

    const fail = () => {
      const alternative = stack.pop();
      if (alternative === undefined) {
        return false;
      }
      this.backtracks += 1;
      pc = alternative.pc;
      pos = alternative.pos;
      captures = alternative.captures;
      loopMarks = alternative.loopMarks;
      return true;
    };

    while (true) {
      this.steps += 1;
      if (this.steps > this.maxSteps) {
        throw limitError(
          this.program.pattern,
          this.steps,
          this.maxSteps,
          this.input.length,
        );
      }
      const instruction = instructions[pc];
      if (instruction === undefined) {
        // Falling off the end is treated as failure; compiled programs
        // always end in `match`, so this only guards hand-built bytecode.
        if (!fail()) {
          return null;
        }
        continue;
      }

      switch (instruction.op) {
        case "nop": {
          pc += 1;
          break;
        }
        case "match": {
          return { pos, captures };
        }
        case "fail": {
          if (!fail()) {
            return null;
          }
          break;
        }
        case "jmp": {
          pc = instruction.to;
          break;
        }
        case "split": {
          stack.push({
            pc: instruction.b,
            pos,
            captures: captures.slice(),
            loopMarks: new Map(loopMarks),
          });
          if (stack.length > this.maxStackDepth) {
            this.maxStackDepth = stack.length;
          }
          pc = instruction.a;
          break;
        }
        case "save": {
          captures[instruction.slot] = pos;
          pc += 1;
          break;
        }
        case "clear": {
          for (const index of instruction.indices) {
            captures[index * 2] = undefined;
            captures[index * 2 + 1] = undefined;
          }
          pc += 1;
          break;
        }
        case "loopMark": {
          loopMarks.set(instruction.slot, pos);
          pc += 1;
          break;
        }
        case "loopProgress": {
          if (loopMarks.get(instruction.slot) === pos) {
            if (!fail()) {
              return null;
            }
          } else {
            pc += 1;
          }
          break;
        }
        case "char": {
          const next = this.matchLiteral(instruction.value, pos, instruction.dir);
          if (next === null) {
            if (!fail()) {
              return null;
            }
          } else {
            pos = next;
            pc += 1;
          }
          break;
        }
        case "str": {
          const next = this.matchLiteral(instruction.value, pos, instruction.dir);
          if (next === null) {
            if (!fail()) {
              return null;
            }
          } else {
            pos = next;
            pc += 1;
          }
          break;
        }
        case "any": {
          const next = this.matchAny(pos, instruction.dir);
          if (next === null) {
            if (!fail()) {
              return null;
            }
          } else {
            pos = next;
            pc += 1;
          }
          break;
        }
        case "class": {
          const next = this.matchClass(instruction.cls, pos, instruction.dir);
          if (next === null) {
            if (!fail()) {
              return null;
            }
          } else {
            pos = next;
            pc += 1;
          }
          break;
        }
        case "assert": {
          if (this.checkAssertion(instruction.kind, pos)) {
            pc += 1;
          } else if (!fail()) {
            return null;
          }
          break;
        }
        case "backref": {
          const next = this.matchBackref(instruction.index, pos, instruction.dir, captures);
          if (next === null) {
            if (!fail()) {
              return null;
            }
          } else {
            pos = next;
            pc += 1;
          }
          break;
        }
        case "look": {
          const subCaptures = captures.slice();
          const subResult = this.execute(
            instruction.program.instructions,
            pos,
            subCaptures,
            true,
          );
          if (instruction.negate) {
            if (subResult !== null) {
              if (!fail()) {
                return null;
              }
            } else {
              pc += 1;
            }
          } else if (subResult === null) {
            if (!fail()) {
              return null;
            }
          } else {
            // Adopt captures set inside the positive lookaround. Slot 0/1
            // (the whole match) belong to the outer program and are kept.
            const outerStart = captures[0];
            const outerEnd = captures[1];
            captures = subResult.captures;
            captures[0] = outerStart;
            captures[1] = outerEnd;
            pc += 1;
          }
          break;
        }
        default: {
          throw new Error(`VM: unknown opcode ${instruction.op}`);
        }
      }
      void isSubProgram;
    }
  }

  matchLiteral(value, pos, dir) {
    if (dir === "forward") {
      const slice = this.input.slice(pos, pos + value.length);
      if (slice.length !== value.length) {
        return null;
      }
      if (this.flags.ignoreCase) {
        return charsEqualFolded(slice, value) ? pos + value.length : null;
      }
      return slice === value ? pos + value.length : null;
    }
    const start = pos - value.length;
    if (start < 0) {
      return null;
    }
    const slice = this.input.slice(start, pos);
    if (this.flags.ignoreCase) {
      return charsEqualFolded(slice, value) ? start : null;
    }
    return slice === value ? start : null;
  }

  matchAny(pos, dir) {
    if (dir === "forward") {
      if (pos >= this.input.length) {
        return null;
      }
      const code = this.input.charCodeAt(pos);
      if (!this.flags.dotAll && isLineTerminatorCode(code)) {
        return null;
      }
      return pos + this.codeUnitLengthAt(pos);
    }
    if (pos <= 0) {
      return null;
    }
    const start = pos - this.codeUnitLengthEndingAt(pos);
    const code = this.input.charCodeAt(start);
    if (!this.flags.dotAll && isLineTerminatorCode(code)) {
      return null;
    }
    return start;
  }

  matchClass(cls, pos, dir) {
    if (dir === "forward") {
      if (pos >= this.input.length) {
        return null;
      }
      const { code, length } = this.decodeAt(pos);
      if (!cls.test(code, this.flags.ignoreCase)) {
        return null;
      }
      return pos + length;
    }
    if (pos <= 0) {
      return null;
    }
    const { code, start } = this.decodeEndingAt(pos);
    if (!cls.test(code, this.flags.ignoreCase)) {
      return null;
    }
    return start;
  }

  matchBackref(index, pos, dir, captures) {
    const start = captures[index * 2];
    const end = captures[index * 2 + 1];
    if (start === undefined || end === undefined) {
      // A backreference to a group that did not participate matches empty.
      return pos;
    }
    const text = this.input.slice(start, end);
    if (text.length === 0) {
      return pos;
    }
    return this.matchLiteral(text, pos, dir);
  }

  checkAssertion(kind, pos) {
    switch (kind) {
      case "start": {
        if (pos === 0) {
          return true;
        }
        if (!this.flags.multiline) {
          return false;
        }
        return isLineTerminatorCode(this.input.charCodeAt(pos - 1));
      }
      case "end": {
        if (pos === this.input.length) {
          return true;
        }
        if (!this.flags.multiline) {
          return false;
        }
        return isLineTerminatorCode(this.input.charCodeAt(pos));
      }
      case "word":
        return this.isWordBoundary(pos);
      case "notWord":
        return !this.isWordBoundary(pos);
      default:
        return false;
    }
  }

  isWordBoundary(pos) {
    const before = pos > 0 && isWordCode(this.input.charCodeAt(pos - 1));
    const after = pos < this.input.length && isWordCode(this.input.charCodeAt(pos));
    return before !== after;
  }

  // Length in code units of the character at pos: 2 for a surrogate pair
  // in unicode mode, otherwise 1 (matching native behaviour without u).
  codeUnitLengthAt(pos) {
    if (!this.flags.unicode) {
      return 1;
    }
    const code = this.input.codePointAt(pos);
    return code > 0xffff ? 2 : 1;
  }

  codeUnitLengthEndingAt(pos) {
    if (!this.flags.unicode || pos < 2) {
      return 1;
    }
    const low = this.input.charCodeAt(pos - 1);
    const high = this.input.charCodeAt(pos - 2);
    if (low >= 0xdc00 && low <= 0xdfff && high >= 0xd800 && high <= 0xdbff) {
      return 2;
    }
    return 1;
  }

  decodeAt(pos) {
    if (this.flags.unicode) {
      const code = this.input.codePointAt(pos);
      return { code, length: code > 0xffff ? 2 : 1 };
    }
    return { code: this.input.charCodeAt(pos), length: 1 };
  }

  decodeEndingAt(pos) {
    const length = this.codeUnitLengthEndingAt(pos);
    const start = pos - length;
    if (this.flags.unicode) {
      return { code: this.input.codePointAt(start), start };
    }
    return { code: this.input.charCodeAt(start), start };
  }

  stats() {
    return {
      steps: this.steps,
      attempts: this.attempts,
      backtracks: this.backtracks,
      maxStackDepth: this.maxStackDepth,
      maxSteps: this.maxSteps,
    };
  }
}

export function runProgram(program, input, start, options = {}) {
  const vm = new VM(program, input, options);
  const result = vm.search(start, options);
  return { result, vm };
}

// All positions at which `prefix` occurs in `input`, ascending. Used by
// the literal-prefix optimisation in the public API layer.
export function findPrefixCandidates(input, prefix, from = 0) {
  const candidates = [];
  if (prefix.length === 0) {
    return candidates;
  }
  let at = input.indexOf(prefix, from);
  while (at !== -1) {
    candidates.push(at);
    at = input.indexOf(prefix, at + 1);
  }
  return candidates;
}

export function advanceStringIndex(input, index, unicode) {
  if (!unicode || index + 1 >= input.length) {
    return index + 1;
  }
  const code = input.codePointAt(index);
  return index + (code > 0xffff ? 2 : 1);
}
