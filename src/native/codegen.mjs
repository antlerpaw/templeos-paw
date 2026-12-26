// IR -> x86-64 assembly instructions, System V AMD64 ABI.
//
// Frame layout (after `push rbp; mov rbp, rsp`):
//   [rbp + 16 + 8*k]   incoming stack argument k (7th argument first)
//   [rbp + 8]          return address
//   [rbp]              saved rbp
//   [rbp - 8*i]        saved callee-saved registers
//   below that         spill slots, then padding so rsp is 16-byte
//                      aligned at every call instruction.
// Allocated values live in callee-saved registers, r10/r11 (never
// across calls), or spill slots. rax/rcx/rdx are staging registers:
// no allocated value ever lives there, so staging cannot clobber one.

import { allocateFunction } from './regalloc.mjs';
import { instr, reg, immOp, mem, ripRef, labelOp, labelInstr } from './encoder.mjs';
import { peepholeOptimize } from './peephole.mjs';
import { ARG_REGISTERS, alignUp, invertCondition } from './regs.mjs';

export class CodegenError extends Error {
  constructor(message) {
    super(message);
    this.name = 'CodegenError';
  }
}

const BINOP_MNEMONICS = {
  '+': 'add', '-': 'sub', '&': 'and', '|': 'or', '^': 'xor',
};

export class FunctionCodegen {
  constructor(fn, allocation) {
    this.fn = fn;
    this.allocation = allocation;
    this.out = [];
    this.savedRegisters = allocation.usedCalleeSaved;
    this.spillBytes = allocation.spillCount * 8;
    // rsp is 16-aligned right after `push rbp` (entry rsp % 16 == 8
    // because the caller's call pushed a return address). Keep the
    // total frame displacement a multiple of 16 so rsp is aligned at
    // calls with no stack arguments.
    const rawFrame = this.savedRegisters.length * 8 + this.spillBytes;
    this.frameBytes = alignUp(rawFrame, 16);
    this.subBytes = this.frameBytes - this.savedRegisters.length * 8;
  }

  emit(op, ...args) {
    this.out.push(instr(op, ...args));
  }

  emitLabel(name) {
    this.out.push(labelInstr(name));
  }

  locationOf(vregId) {
    const loc = this.allocation.assignment.get(vregId);
    if (!loc) throw new CodegenError(`${this.fn.name}: vreg ${vregId} has no location`);
    return loc;
  }

  // Assembly operand for a vreg's home: register or spill slot.
  homeOperand(vregId) {
    const loc = this.locationOf(vregId);
    if (loc.kind === 'reg') return reg(loc.reg);
    const offset = -(this.savedRegisters.length * 8 + (loc.slot + 1) * 8);
    return mem('rbp', offset);
  }

  // Load an IR operand into a staging register.
  loadInto(targetReg, operand) {
    if (operand.kind === 'imm') {
      this.emit('mov', reg(targetReg), immOp(operand.value));
      return;
    }
    if (operand.kind === 'str') {
      this.emit('lea', reg(targetReg), ripRef(operand.label));
      return;
    }
    const home = this.homeOperand(operand.id);
    if (home.type === 'reg' && home.name === targetReg) return;
    this.emit('mov', reg(targetReg), home);
  }

  // Store rax (the staging result register) into a vreg's home.
  storeFromRax(vregId) {
    const home = this.homeOperand(vregId);
    if (home.type === 'reg' && home.name === 'rax') return;
    this.emit('mov', home, reg('rax'));
  }

  // Copy an IR operand directly to a vreg home when possible.
  copyTo(vregId, operand) {
    const home = this.homeOperand(vregId);
    if (operand.kind === 'imm') {
      if (home.type === 'reg') {
        this.emit('mov', home, immOp(operand.value));
      } else if (operand.value >= -(1n << 31n) && operand.value < (1n << 31n)) {
        this.emit('mov', home, immOp(operand.value));
      } else {
        this.loadInto('rax', operand);
        this.storeFromRax(vregId);
      }
      return;
    }
    if (operand.kind === 'str') {
      if (home.type === 'reg') {
        this.emit('lea', home, ripRef(operand.label));
      } else {
        this.loadInto('rax', operand);
        this.storeFromRax(vregId);
      }
      return;
    }
    const source = this.homeOperand(operand.id);
    if (home.type === 'reg' && source.type === 'reg' && home.name === source.name) return;
    if (home.type === 'mem' && source.type === 'mem') {
      this.emit('mov', reg('rax'), source);
      this.emit('mov', home, reg('rax'));
      return;
    }
    this.emit('mov', home, source);
  }

  generate() {
    this.emitLabel(this.fn.name);
    this.emit('push', reg('rbp'));
    this.emit('mov', reg('rbp'), reg('rsp'));
    for (const saved of this.savedRegisters) this.emit('push', reg(saved));
    if (this.subBytes > 0) this.emit('sub', reg('rsp'), immOp(this.subBytes));
    for (const instruction of this.fn.ir) {
      this.generateInstruction(instruction);
    }
    return this.out;
  }

  epilogue() {
    if (this.subBytes > 0) this.emit('add', reg('rsp'), immOp(this.subBytes));
    for (let i = this.savedRegisters.length - 1; i >= 0; i -= 1) {
      this.emit('pop', reg(this.savedRegisters[i]));
    }
    this.emit('pop', reg('rbp'));
    this.emit('ret');
  }

  generateInstruction(instruction) {
    switch (instruction.op) {
      case 'label':
        this.emitLabel(instruction.name);
        break;
      case 'param':
        this.generateParam(instruction);
        break;
      case 'copy':
        this.copyTo(instruction.dst, instruction.src);
        break;
      case 'bin':
        this.generateBinop(instruction);
        break;
      case 'un':
        this.generateUnary(instruction);
        break;
      case 'setcc':
        this.generateSetcc(instruction);
        break;
      case 'call':
        this.generateCall(instruction);
        break;
      case 'jmp':
        this.emit('jmp', labelOp(instruction.target));
        break;
      case 'cjmp':
        this.generateConditionalJump(instruction);
        break;
      case 'ret':
        this.loadInto('rax', instruction.src);
        this.epilogue();
        break;
      default:
        throw new CodegenError(`cannot generate IR op ${instruction.op}`);
    }
  }

  generateParam(instruction) {
    const { dst, index } = instruction;
    if (index < ARG_REGISTERS.length) {
      const source = ARG_REGISTERS[index];
      const home = this.homeOperand(dst);
      if (!(home.type === 'reg' && home.name === source)) {
        this.emit('mov', home, reg(source));
      }
      return;
    }
    // Stack arguments sit above the return address.
    const offset = 16 + (index - ARG_REGISTERS.length) * 8;
    const home = this.homeOperand(dst);
    if (home.type === 'mem') {
      this.emit('mov', reg('rax'), mem('rbp', offset));
      this.emit('mov', home, reg('rax'));
    } else {
      this.emit('mov', home, mem('rbp', offset));
    }
  }

  generateBinop(instruction) {
    const { dst, operator, lhs, rhs } = instruction;
    if (operator === '*' && rhs.kind === 'imm') {
      this.loadInto('rax', lhs);
      this.emit('imul', reg('rax'), reg('rax'), immOp(rhs.value));
      this.storeFromRax(dst);
      return;
    }
    if (operator === '/' || operator === '%') {
      // idiv divides rdx:rax by the operand; quotient in rax,
      // remainder in rdx. The divisor goes in rcx (never rax/rdx).
      this.loadInto('rax', lhs);
      this.loadInto('rcx', rhs);
      this.emit('cqo');
      this.emit('idiv', reg('rcx'));
      if (operator === '%') this.emit('mov', reg('rax'), reg('rdx'));
      this.storeFromRax(dst);
      return;
    }
    if (operator === '<<' || operator === '>>') {
      this.loadInto('rax', lhs);
      if (rhs.kind === 'imm') {
        const mnemonic = operator === '<<' ? 'shl' : 'sar';
        this.emit(mnemonic, reg('rax'), immOp(rhs.value & 63n));
      } else {
        this.loadInto('rcx', rhs);
        const mnemonic = operator === '<<' ? 'shl' : 'sar';
        this.emit(mnemonic, reg('rax'), reg('cl'));
      }
      this.storeFromRax(dst);
      return;
    }
    const mnemonic = operator === '*' ? 'imul' : BINOP_MNEMONICS[operator];
    if (!mnemonic) throw new CodegenError(`cannot generate binary operator ${operator}`);
    this.loadInto('rax', lhs);
    if (rhs.kind === 'imm' && mnemonic !== 'imul'
      && rhs.value >= -(1n << 31n) && rhs.value < (1n << 31n)) {
      this.emit(mnemonic, reg('rax'), immOp(rhs.value));
    } else {
      this.loadInto('rcx', rhs);
      this.emit(mnemonic, reg('rax'), reg('rcx'));
    }
    this.storeFromRax(dst);
  }

  generateUnary(instruction) {
    const { dst, operator, src } = instruction;
    this.loadInto('rax', src);
    if (operator === '-') {
      this.emit('neg', reg('rax'));
    } else if (operator === '~') {
      this.emit('not', reg('rax'));
    } else if (operator === '!') {
      this.emit('cmp', reg('rax'), immOp(0));
      this.emit('sete', reg('al'));
      this.emit('movzx', reg('rax'), reg('al'));
    } else {
      throw new CodegenError(`cannot generate unary operator ${operator}`);
    }
    this.storeFromRax(dst);
  }

  // Compare lhs with rhs, leaving flags for a following setcc/jcc.
  emitCompare(lhs, rhs) {
    this.loadInto('rax', lhs);
    if (rhs.kind === 'imm'
      && rhs.value >= -(1n << 31n) && rhs.value < (1n << 31n)) {
      this.emit('cmp', reg('rax'), immOp(rhs.value));
    } else {
      this.loadInto('rcx', rhs);
      this.emit('cmp', reg('rax'), reg('rcx'));
    }
  }

  generateSetcc(instruction) {
    this.emitCompare(instruction.lhs, instruction.rhs);
    this.emit(`set${instruction.cond}`, reg('al'));
    this.emit('movzx', reg('rax'), reg('al'));
    this.storeFromRax(instruction.dst);
  }

  generateConditionalJump(instruction) {
    this.emitCompare(instruction.lhs, instruction.rhs);
    this.emit(`j${instruction.cond}`, labelOp(instruction.target));
  }

  generateCall(instruction) {
    const args = instruction.args;
    const registerArgs = args.slice(0, ARG_REGISTERS.length);
    const stackArgs = args.slice(ARG_REGISTERS.length);
    // rsp is 16-aligned here. Stack arguments plus optional padding
    // must keep it aligned at the call.
    const stackBytes = stackArgs.length * 8;
    const padding = stackBytes % 16 === 0 ? 0 : 8;
    if (padding > 0) this.emit('sub', reg('rsp'), immOp(padding));
    // Push stack arguments right to left so the first stack argument
    // ends up at the lowest address, per the ABI.
    for (let i = stackArgs.length - 1; i >= 0; i -= 1) {
      const home = this.homeOperand(stackArgs[i].id);
      this.emit('push', home);
    }
    // Argument registers are staging registers; allocated values never
    // live in them, so these moves cannot clobber a later argument.
    registerArgs.forEach((arg, index) => {
      this.loadInto(ARG_REGISTERS[index], arg);
    });
    this.emit('call', labelOp(instruction.name));
    const cleanup = stackBytes + padding;
    if (cleanup > 0) this.emit('add', reg('rsp'), immOp(cleanup));
    this.storeFromRax(instruction.dst);
  }
}

export function generateFunction(fn, allocation = allocateFunction(fn)) {
  return new FunctionCodegen(fn, allocation).generate();
}

// Process entry point: call main, then exit(60) with its return value
// as the exit status. At _start the kernel guarantees rsp is 16-byte
// aligned and rbp is undefined, so we zero rbp for clean backtraces.
export function generateStart(mainName = 'main') {
  return [
    labelInstr('_start'),
    instr('xor', reg('ebp'), reg('ebp')),
    instr('call', labelOp(mainName)),
    instr('mov', reg('rdi'), reg('rax')),
    instr('mov', reg('eax'), immOp(60)),
    instr('syscall'),
  ];
}

export function generateProgram(program, options = {}) {
  const allocations = new Map();
  let instructions = [];
  if (options.emitStart) {
    const hasMain = program.functions.some((fn) => fn.name === 'main');
    if (!hasMain) throw new CodegenError('cannot emit _start: no main function');
    instructions.push(...generateStart('main'));
  }
  for (const fn of program.functions) {
    const allocation = allocateFunction(fn, options.allocation);
    allocations.set(fn.name, allocation);
    instructions.push(...generateFunction(fn, allocation));
  }
  let peepholeStats = {};
  if (options.optimize !== false) {
    const result = peepholeOptimize(instructions);
    instructions = result.instructions;
    peepholeStats = result.stats;
  }
  return { instructions, allocations, peepholeStats };
}

// Re-exported for callers that invert a branch condition when they
// swap a compare's operands.
export { invertCondition };
