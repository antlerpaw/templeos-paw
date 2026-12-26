import { OPCODES } from "./opcodes.mjs";

export const FLAG = Object.freeze({
  CARRY: 0x01,
  ZERO: 0x02,
  INTERRUPT: 0x04,
  DECIMAL: 0x08,
  BREAK: 0x10,
  UNUSED: 0x20,
  OVERFLOW: 0x40,
  NEGATIVE: 0x80,
});

export class IllegalOpcodeError extends Error {
  constructor(opcode, pc) {
    super(
      `illegal/unofficial opcode $${opcode.toString(16).padStart(2, "0")} at $${pc
        .toString(16)
        .padStart(4, "0")}`,
    );
    this.name = "IllegalOpcodeError";
    this.opcode = opcode;
    this.pc = pc;
  }
}

export class CPU6502 {
  constructor(bus) {
    this.bus = bus;
    this.a = 0;
    this.x = 0;
    this.y = 0;
    this.sp = 0xfd;
    this.pc = 0;
    this.p = FLAG.UNUSED | FLAG.INTERRUPT;
    this.cycles = 0;
    this.totalCycles = 0;
    this.nmiPending = false;
    this.irqLine = false;
    this.halted = false;
    this.lastOpcode = 0;
    this.lastInstructionPc = 0;
  }

  read(address) {
    return this.bus.cpuRead(address & 0xffff) & 0xff;
  }

  write(address, value) {
    this.bus.cpuWrite(address & 0xffff, value & 0xff);
  }

  read16(address) {
    const lo = this.read(address);
    const hi = this.read((address + 1) & 0xffff);
    return lo | (hi << 8);
  }

  read16ZeroPage(address) {
    const lo = this.read(address & 0xff);
    const hi = this.read((address + 1) & 0xff);
    return lo | (hi << 8);
  }

  reset() {
    this.a = 0;
    this.x = 0;
    this.y = 0;
    this.sp = (this.sp - 3) & 0xff;
    this.p = FLAG.UNUSED | FLAG.INTERRUPT;
    this.pc = this.read16(0xfffc);
    this.cycles = 7;
    this.totalCycles += 7;
    this.nmiPending = false;
    this.halted = false;
    return 7;
  }

  powerOn() {
    this.sp = 0xfd;
    this.p = FLAG.UNUSED | FLAG.INTERRUPT;
    return this.reset();
  }

  triggerNmi() {
    this.nmiPending = true;
  }

  setIrqLine(asserted) {
    this.irqLine = Boolean(asserted);
  }

  getFlag(flag) {
    return (this.p & flag) !== 0;
  }

  setFlag(flag, condition) {
    if (condition) {
      this.p |= flag;
    } else {
      this.p &= ~flag;
    }
    this.p = (this.p | FLAG.UNUSED) & 0xff;
  }

  setZN(value) {
    const v = value & 0xff;
    this.setFlag(FLAG.ZERO, v === 0);
    this.setFlag(FLAG.NEGATIVE, (v & 0x80) !== 0);
    return v;
  }

  push(value) {
    this.write(0x0100 + this.sp, value & 0xff);
    this.sp = (this.sp - 1) & 0xff;
  }

  pull() {
    this.sp = (this.sp + 1) & 0xff;
    return this.read(0x0100 + this.sp);
  }

  push16(value) {
    this.push((value >> 8) & 0xff);
    this.push(value & 0xff);
  }

  pull16() {
    const lo = this.pull();
    const hi = this.pull();
    return lo | (hi << 8);
  }

  fetch() {
    const value = this.read(this.pc);
    this.pc = (this.pc + 1) & 0xffff;
    return value;
  }

  fetch16() {
    const lo = this.fetch();
    const hi = this.fetch();
    return lo | (hi << 8);
  }

  serviceInterrupt(vector, breakFlag) {
    this.push16(this.pc);
    let status = this.p | FLAG.UNUSED;
    if (breakFlag) {
      status |= FLAG.BREAK;
    } else {
      status &= ~FLAG.BREAK;
    }
    this.push(status);
    this.setFlag(FLAG.INTERRUPT, true);
    this.pc = this.read16(vector);
    return 7;
  }

  resolveAddress(mode) {
    let address = 0;
    let pageCrossed = false;
    let value = null;
    switch (mode) {
      case "imp":
      case "acc":
        break;
      case "imm":
        address = this.pc;
        value = this.fetch();
        break;
      case "zp":
        address = this.fetch();
        break;
      case "zpx":
        address = (this.fetch() + this.x) & 0xff;
        break;
      case "zpy":
        address = (this.fetch() + this.y) & 0xff;
        break;
      case "abs":
        address = this.fetch16();
        break;
      case "abx": {
        const base = this.fetch16();
        address = (base + this.x) & 0xffff;
        pageCrossed = (base & 0xff00) !== (address & 0xff00);
        break;
      }
      case "aby": {
        const base = this.fetch16();
        address = (base + this.y) & 0xffff;
        pageCrossed = (base & 0xff00) !== (address & 0xff00);
        break;
      }
      case "izx": {
        const zp = (this.fetch() + this.x) & 0xff;
        address = this.read16ZeroPage(zp);
        break;
      }
      case "izy": {
        const zp = this.fetch();
        const base = this.read16ZeroPage(zp);
        address = (base + this.y) & 0xffff;
        pageCrossed = (base & 0xff00) !== (address & 0xff00);
        break;
      }
      case "ind": {
        const pointer = this.fetch16();
        const lo = this.read(pointer);
        const hiAddress = (pointer & 0xff00) | ((pointer + 1) & 0x00ff);
        const hi = this.read(hiAddress);
        address = lo | (hi << 8);
        break;
      }
      case "rel": {
        const offset = this.fetch();
        const signed = offset & 0x80 ? offset - 0x100 : offset;
        address = (this.pc + signed) & 0xffff;
        pageCrossed = (this.pc & 0xff00) !== (address & 0xff00);
        break;
      }
      default:
        throw new Error(`unknown addressing mode ${mode}`);
    }
    return { address, pageCrossed, value };
  }

  operandValue(resolved, mode) {
    if (mode === "imm") {
      return resolved.value;
    }
    if (mode === "acc") {
      return this.a;
    }
    return this.read(resolved.address);
  }

  compare(register, value) {
    const result = (register - value) & 0xff;
    this.setFlag(FLAG.CARRY, register >= value);
    this.setZN(result);
  }

  adc(value) {
    const carry = this.getFlag(FLAG.CARRY) ? 1 : 0;
    const sum = this.a + value + carry;
    const result = sum & 0xff;
    this.setFlag(FLAG.CARRY, sum > 0xff);
    this.setFlag(
      FLAG.OVERFLOW,
      ((this.a ^ result) & (value ^ result) & 0x80) !== 0,
    );
    this.a = this.setZN(result);
  }

  sbc(value) {
    this.adc(value ^ 0xff);
  }

  branch(condition, resolved) {
    if (!condition) {
      return 0;
    }
    this.pc = resolved.address;
    return resolved.pageCrossed ? 2 : 1;
  }

  step() {
    if (this.nmiPending) {
      this.nmiPending = false;
      const used = this.serviceInterrupt(0xfffa, false);
      this.cycles = used;
      this.totalCycles += used;
      return used;
    }
    if (this.irqLine && !this.getFlag(FLAG.INTERRUPT)) {
      const used = this.serviceInterrupt(0xfffe, false);
      this.cycles = used;
      this.totalCycles += used;
      return used;
    }
    const instructionPc = this.pc;
    this.lastInstructionPc = instructionPc;
    const opcode = this.fetch();
    this.lastOpcode = opcode;
    const op = OPCODES[opcode];
    if (!op) {
      throw new IllegalOpcodeError(opcode, instructionPc);
    }
    const resolved = this.resolveAddress(op.mode);
    let extra = 0;
    if (op.pageCross && resolved.pageCrossed) {
      extra += 1;
    }
    const mnemonic = op.mnemonic;
    switch (mnemonic) {
      case "ADC":
        this.adc(this.operandValue(resolved, op.mode));
        break;
      case "SBC":
        this.sbc(this.operandValue(resolved, op.mode));
        break;
      case "AND":
        this.a = this.setZN(this.a & this.operandValue(resolved, op.mode));
        break;
      case "ORA":
        this.a = this.setZN(this.a | this.operandValue(resolved, op.mode));
        break;
      case "EOR":
        this.a = this.setZN(this.a ^ this.operandValue(resolved, op.mode));
        break;
      case "ASL": {
        const value = this.operandValue(resolved, op.mode);
        this.setFlag(FLAG.CARRY, (value & 0x80) !== 0);
        const result = this.setZN((value << 1) & 0xff);
        if (op.mode === "acc") {
          this.a = result;
        } else {
          this.write(resolved.address, result);
        }
        break;
      }
      case "LSR": {
        const value = this.operandValue(resolved, op.mode);
        this.setFlag(FLAG.CARRY, (value & 0x01) !== 0);
        const result = this.setZN(value >> 1);
        if (op.mode === "acc") {
          this.a = result;
        } else {
          this.write(resolved.address, result);
        }
        break;
      }
      case "ROL": {
        const value = this.operandValue(resolved, op.mode);
        const carryIn = this.getFlag(FLAG.CARRY) ? 1 : 0;
        this.setFlag(FLAG.CARRY, (value & 0x80) !== 0);
        const result = this.setZN(((value << 1) | carryIn) & 0xff);
        if (op.mode === "acc") {
          this.a = result;
        } else {
          this.write(resolved.address, result);
        }
        break;
      }
      case "ROR": {
        const value = this.operandValue(resolved, op.mode);
        const carryIn = this.getFlag(FLAG.CARRY) ? 0x80 : 0;
        this.setFlag(FLAG.CARRY, (value & 0x01) !== 0);
        const result = this.setZN((value >> 1) | carryIn);
        if (op.mode === "acc") {
          this.a = result;
        } else {
          this.write(resolved.address, result);
        }
        break;
      }
      case "BCC":
        extra += this.branch(!this.getFlag(FLAG.CARRY), resolved);
        break;
      case "BCS":
        extra += this.branch(this.getFlag(FLAG.CARRY), resolved);
        break;
      case "BEQ":
        extra += this.branch(this.getFlag(FLAG.ZERO), resolved);
        break;
      case "BNE":
        extra += this.branch(!this.getFlag(FLAG.ZERO), resolved);
        break;
      case "BMI":
        extra += this.branch(this.getFlag(FLAG.NEGATIVE), resolved);
        break;
      case "BPL":
        extra += this.branch(!this.getFlag(FLAG.NEGATIVE), resolved);
        break;
      case "BVC":
        extra += this.branch(!this.getFlag(FLAG.OVERFLOW), resolved);
        break;
      case "BVS":
        extra += this.branch(this.getFlag(FLAG.OVERFLOW), resolved);
        break;
      case "BIT": {
        const value = this.operandValue(resolved, op.mode);
        this.setFlag(FLAG.ZERO, (this.a & value) === 0);
        this.setFlag(FLAG.OVERFLOW, (value & 0x40) !== 0);
        this.setFlag(FLAG.NEGATIVE, (value & 0x80) !== 0);
        break;
      }
      case "BRK":
        this.pc = (this.pc + 1) & 0xffff;
        this.serviceInterrupt(0xfffe, true);
        break;
      case "CLC":
        this.setFlag(FLAG.CARRY, false);
        break;
      case "CLD":
        this.setFlag(FLAG.DECIMAL, false);
        break;
      case "CLI":
        this.setFlag(FLAG.INTERRUPT, false);
        break;
      case "CLV":
        this.setFlag(FLAG.OVERFLOW, false);
        break;
      case "SEC":
        this.setFlag(FLAG.CARRY, true);
        break;
      case "SED":
        this.setFlag(FLAG.DECIMAL, true);
        break;
      case "SEI":
        this.setFlag(FLAG.INTERRUPT, true);
        break;
      case "CMP":
        this.compare(this.a, this.operandValue(resolved, op.mode));
        break;
      case "CPX":
        this.compare(this.x, this.operandValue(resolved, op.mode));
        break;
      case "CPY":
        this.compare(this.y, this.operandValue(resolved, op.mode));
        break;
      case "DEC": {
        const result = this.setZN((this.read(resolved.address) - 1) & 0xff);
        this.write(resolved.address, result);
        break;
      }
      case "INC": {
        const result = this.setZN((this.read(resolved.address) + 1) & 0xff);
        this.write(resolved.address, result);
        break;
      }
      case "DEX":
        this.x = this.setZN((this.x - 1) & 0xff);
        break;
      case "DEY":
        this.y = this.setZN((this.y - 1) & 0xff);
        break;
      case "INX":
        this.x = this.setZN((this.x + 1) & 0xff);
        break;
      case "INY":
        this.y = this.setZN((this.y + 1) & 0xff);
        break;
      case "JMP":
        this.pc = resolved.address;
        break;
      case "JSR":
        this.push16((this.pc - 1) & 0xffff);
        this.pc = resolved.address;
        break;
      case "LDA":
        this.a = this.setZN(this.operandValue(resolved, op.mode));
        break;
      case "LDX":
        this.x = this.setZN(this.operandValue(resolved, op.mode));
        break;
      case "LDY":
        this.y = this.setZN(this.operandValue(resolved, op.mode));
        break;
      case "STA":
        this.write(resolved.address, this.a);
        break;
      case "STX":
        this.write(resolved.address, this.x);
        break;
      case "STY":
        this.write(resolved.address, this.y);
        break;
      case "NOP":
        break;
      case "PHA":
        this.push(this.a);
        break;
      case "PHP":
        this.push(this.p | FLAG.BREAK | FLAG.UNUSED);
        break;
      case "PLA":
        this.a = this.setZN(this.pull());
        break;
      case "PLP":
        this.p = (this.pull() & ~FLAG.BREAK) | FLAG.UNUSED;
        break;
      case "RTI":
        this.p = (this.pull() & ~FLAG.BREAK) | FLAG.UNUSED;
        this.pc = this.pull16();
        break;
      case "RTS":
        this.pc = (this.pull16() + 1) & 0xffff;
        break;
      case "TAX":
        this.x = this.setZN(this.a);
        break;
      case "TAY":
        this.y = this.setZN(this.a);
        break;
      case "TSX":
        this.x = this.setZN(this.sp);
        break;
      case "TXA":
        this.a = this.setZN(this.x);
        break;
      case "TXS":
        this.sp = this.x;
        break;
      case "TYA":
        this.a = this.setZN(this.y);
        break;
      default:
        throw new Error(`unimplemented mnemonic ${mnemonic}`);
    }
    const used = op.cycles + extra;
    this.cycles = used;
    this.totalCycles += used;
    return used;
  }

  run(cycleBudget) {
    let elapsed = 0;
    while (elapsed < cycleBudget) {
      elapsed += this.step();
    }
    return elapsed;
  }

  serialize() {
    return {
      a: this.a,
      x: this.x,
      y: this.y,
      sp: this.sp,
      pc: this.pc,
      p: this.p,
      totalCycles: this.totalCycles,
      nmiPending: this.nmiPending,
      irqLine: this.irqLine,
    };
  }

  restore(state) {
    this.a = state.a & 0xff;
    this.x = state.x & 0xff;
    this.y = state.y & 0xff;
    this.sp = state.sp & 0xff;
    this.pc = state.pc & 0xffff;
    this.p = (state.p | FLAG.UNUSED) & 0xff;
    this.totalCycles = state.totalCycles;
    this.nmiPending = Boolean(state.nmiPending);
    this.irqLine = Boolean(state.irqLine);
  }

  registersToString() {
    const hex = (value, width) => value.toString(16).padStart(width, "0").toUpperCase();
    return (
      `A:${hex(this.a, 2)} X:${hex(this.x, 2)} Y:${hex(this.y, 2)} ` +
      `P:${hex(this.p, 2)} SP:${hex(this.sp, 2)} PC:${hex(this.pc, 4)} ` +
      `CYC:${this.totalCycles}`
    );
  }
}
