import { U8, U16, s8, rotateLeft8, rotateRight8, parity8, swapNibbles, hex16 } from "./util.mjs";
import { STACK_PAGE, RESET_VECTOR, IRQ_VECTOR, NMI_VECTOR } from "./memory.mjs";
export const FLAG_C = 0x01;
export const FLAG_Z = 0x02;
export const FLAG_I = 0x04;
export const FLAG_D = 0x08;
export const FLAG_B = 0x10;
export const FLAG_U = 0x20;
export const FLAG_V = 0x40;
export const FLAG_N = 0x80;
export const MODE_SIZE = {
  imp: 1,
  acc: 1,
  imm8: 2,
  zp: 2,
  zpx: 2,
  zpy: 2,
  rel: 2,
  port: 2,
  imm16: 3,
  abs: 3,
  absx: 3,
  absy: 3,
  ind: 3,
  indx: 2,
  indy: 2,
};
function def(opcode, mnemonic, mode, cycles) {
  return Object.freeze({ opcode, mnemonic, mode, cycles, size: MODE_SIZE[mode] });
}
export const OPCODES = [
  def(0x00, "BRK", "imp", 7),
  def(0x01, "NOP", "imp", 2),
  def(0x02, "HALT", "imp", 2),
  def(0x03, "WAIT", "imp", 3),
  def(0x10, "LDA", "imm8", 2),
  def(0x11, "LDA", "zp", 3),
  def(0x12, "LDA", "abs", 4),
  def(0x13, "LDA", "absx", 4),
  def(0x14, "LDA", "absy", 4),
  def(0x15, "LDA", "indx", 6),
  def(0x16, "LDA", "indy", 5),
  def(0x17, "LDA", "zpx", 4),
  def(0x18, "LDB", "imm8", 2),
  def(0x19, "LDB", "zp", 3),
  def(0x1a, "LDB", "abs", 4),
  def(0x1b, "LDB", "absx", 4),
  def(0x1c, "LDC", "imm8", 2),
  def(0x1d, "LDC", "zp", 3),
  def(0x1e, "LDC", "abs", 4),
  def(0x1f, "LDD", "imm8", 2),
  def(0x20, "LDD", "zp", 3),
  def(0x21, "LDD", "abs", 4),
  def(0x22, "STA", "zp", 3),
  def(0x23, "STA", "abs", 4),
  def(0x24, "STA", "absx", 5),
  def(0x25, "STA", "absy", 5),
  def(0x26, "STA", "indx", 6),
  def(0x27, "STA", "indy", 6),
  def(0x28, "STB", "zp", 3),
  def(0x29, "STB", "abs", 4),
  def(0x2a, "STC", "zp", 3),
  def(0x2b, "STC", "abs", 4),
  def(0x2c, "STD", "zp", 3),
  def(0x2d, "STD", "abs", 4),
  def(0x30, "LDX", "imm16", 3),
  def(0x31, "LDX", "abs", 5),
  def(0x32, "LDY", "imm16", 3),
  def(0x33, "LDY", "abs", 5),
  def(0x34, "STX", "abs", 5),
  def(0x35, "STY", "abs", 5),
  def(0x36, "LDSP", "imm16", 3),
  def(0x37, "LDSP", "abs", 5),
  def(0x38, "TAX", "imp", 2),
  def(0x39, "TAY", "imp", 2),
  def(0x3a, "TXA", "imp", 2),
  def(0x3b, "TYA", "imp", 2),
  def(0x3c, "TAB", "imp", 2),
  def(0x3d, "TBA", "imp", 2),
  def(0x3e, "TAC", "imp", 2),
  def(0x3f, "TCA", "imp", 2),
  def(0x40, "INX", "imp", 2),
  def(0x41, "INY", "imp", 2),
  def(0x42, "DEX", "imp", 2),
  def(0x43, "DEY", "imp", 2),
  def(0x44, "INA", "imp", 2),
  def(0x45, "DEA", "imp", 2),
  def(0x46, "INB", "imp", 2),
  def(0x47, "DEB", "imp", 2),
  def(0x50, "ADD", "imm8", 2),
  def(0x51, "ADD", "zp", 3),
  def(0x52, "ADD", "abs", 4),
  def(0x53, "ADC", "imm8", 2),
  def(0x54, "ADC", "zp", 3),
  def(0x55, "SUB", "imm8", 2),
  def(0x56, "SUB", "zp", 3),
  def(0x57, "SUB", "abs", 4),
  def(0x58, "SBC", "imm8", 2),
  def(0x59, "SBC", "zp", 3),
  def(0x5a, "AND", "imm8", 2),
  def(0x5b, "AND", "zp", 3),
  def(0x5c, "AND", "abs", 4),
  def(0x5d, "ORA", "imm8", 2),
  def(0x5e, "ORA", "zp", 3),
  def(0x5f, "ORA", "abs", 4),
  def(0x60, "XOR", "imm8", 2),
  def(0x61, "XOR", "zp", 3),
  def(0x62, "XOR", "abs", 4),
  def(0x63, "CMP", "imm8", 2),
  def(0x64, "CMP", "zp", 3),
  def(0x65, "CMP", "abs", 4),
  def(0x66, "CPB", "imm8", 2),
  def(0x67, "CPX", "imm16", 3),
  def(0x68, "CPY", "imm16", 3),
  def(0x69, "BIT", "zp", 3),
  def(0x6a, "BIT", "abs", 4),
  def(0x6b, "MUL", "imm8", 8),
  def(0x6c, "MULB", "imp", 8),
  def(0x6d, "DIV", "imm8", 12),
  def(0x6e, "MOD", "imm8", 12),
  def(0x6f, "NEG", "acc", 2),
  def(0x70, "NOT", "acc", 2),
  def(0x71, "SWAP", "acc", 2),
  def(0x72, "ASL", "acc", 2),
  def(0x73, "ASL", "zp", 5),
  def(0x74, "ASL", "abs", 6),
  def(0x75, "LSR", "acc", 2),
  def(0x76, "LSR", "zp", 5),
  def(0x77, "LSR", "abs", 6),
  def(0x78, "ROL", "acc", 2),
  def(0x79, "ROL", "zp", 5),
  def(0x7a, "ROR", "acc", 2),
  def(0x7b, "ROR", "zp", 5),
  def(0x7c, "INC", "zp", 5),
  def(0x7d, "INC", "abs", 6),
  def(0x7e, "DEC", "zp", 5),
  def(0x7f, "DEC", "abs", 6),
  def(0x80, "JMP", "abs", 3),
  def(0x81, "JMP", "ind", 5),
  def(0x82, "JSR", "abs", 6),
  def(0x83, "RTS", "imp", 6),
  def(0x84, "RTI", "imp", 6),
  def(0x90, "BEQ", "rel", 2),
  def(0x91, "BNE", "rel", 2),
  def(0x92, "BCS", "rel", 2),
  def(0x93, "BCC", "rel", 2),
  def(0x94, "BMI", "rel", 2),
  def(0x95, "BPL", "rel", 2),
  def(0x96, "BVS", "rel", 2),
  def(0x97, "BVC", "rel", 2),
  def(0x98, "BRA", "rel", 3),
  def(0xa0, "PHA", "imp", 3),
  def(0xa1, "PLA", "imp", 4),
  def(0xa2, "PHB", "imp", 3),
  def(0xa3, "PLB", "imp", 4),
  def(0xa4, "PHP", "imp", 3),
  def(0xa5, "PLP", "imp", 4),
  def(0xa6, "PHX", "imp", 4),
  def(0xa7, "PLX", "imp", 5),
  def(0xa8, "PHY", "imp", 4),
  def(0xa9, "PLY", "imp", 5),
  def(0xb0, "SEC", "imp", 2),
  def(0xb1, "CLC", "imp", 2),
  def(0xb2, "SEI", "imp", 2),
  def(0xb3, "CLI", "imp", 2),
  def(0xb4, "SED", "imp", 2),
  def(0xb5, "CLD", "imp", 2),
  def(0xb6, "CLV", "imp", 2),
  def(0xc0, "INP", "port", 4),
  def(0xc1, "OUT", "port", 4),
  def(0xc2, "XCHG", "imp", 3),
  def(0xc3, "DAA", "acc", 2),
  def(0xc4, "ADDX", "imm16", 4),
  def(0xc5, "ADDY", "imm16", 4),
  def(0xc6, "SUBX", "imm16", 4),
  def(0xc7, "LDA16", "abs", 5),
  def(0xc8, "STA16", "abs", 5),
  def(0xc9, "SWAPXY", "imp", 2),
  def(0xca, "TXY", "imp", 2),
  def(0xcb, "TYX", "imp", 2),
  def(0xcc, "TXS", "imp", 2),
  def(0xcd, "TSX", "imp", 2),
];
export const OPCODE_BY_CODE = new Map(OPCODES.map((entry) => [entry.opcode, entry]));
export const OPCODE_BY_KEY = new Map(OPCODES.map((entry) => [`${entry.mnemonic}:${entry.mode}`, entry]));
export function lookupOpcode(mnemonic, mode) {
  return OPCODE_BY_KEY.get(`${String(mnemonic).toUpperCase()}:${mode}`) || null;
}
export function modesForMnemonic(mnemonic) {
  const upper = String(mnemonic).toUpperCase();
  return OPCODES.filter((entry) => entry.mnemonic === upper).map((entry) => entry.mode);
}
export class Cpu {
  constructor(bus) {
    this.bus = bus;
    this.a = 0;
    this.b = 0;
    this.c = 0;
    this.d = 0;
    this.x = 0;
    this.y = 0;
    this.sp = 0xfd;
    this.pc = 0;
    this.status = FLAG_U | FLAG_I;
    this.cycles = 0;
    this.instructions = 0;
    this.halted = false;
    this.waiting = false;
    this.irqLine = false;
    this.nmiPending = false;
    this.lastOpcode = null;
    this.lastAddress = 0;
    this.pageCrossed = false;
    this.ports = new Map();
    this.portLog = [];
  }
  reset() {
    this.a = 0;
    this.b = 0;
    this.c = 0;
    this.d = 0;
    this.x = 0;
    this.y = 0;
    this.sp = 0xfd;
    this.status = FLAG_U | FLAG_I;
    this.halted = false;
    this.waiting = false;
    this.irqLine = false;
    this.nmiPending = false;
    this.cycles = 0;
    this.instructions = 0;
    this.pc = this.bus.peek16(RESET_VECTOR);
    if (this.pc === 0) this.pc = 0xd000;
    return this.pc;
  }
  get flagC() { return (this.status & FLAG_C) !== 0; }
  get flagZ() { return (this.status & FLAG_Z) !== 0; }
  get flagI() { return (this.status & FLAG_I) !== 0; }
  get flagD() { return (this.status & FLAG_D) !== 0; }
  get flagV() { return (this.status & FLAG_V) !== 0; }
  get flagN() { return (this.status & FLAG_N) !== 0; }
  setFlag(flag, on) {
    if (on) this.status |= flag;
    else this.status &= ~flag;
    this.status |= FLAG_U;
    this.status &= U8;
  }
  setZN(value) {
    const v = value & U8;
    this.setFlag(FLAG_Z, v === 0);
    this.setFlag(FLAG_N, (v & 0x80) !== 0);
    return v;
  }
  setZN16(value) {
    const v = value & U16;
    this.setFlag(FLAG_Z, v === 0);
    this.setFlag(FLAG_N, (v & 0x8000) !== 0);
    return v;
  }
  fetch() {
    const value = this.bus.read(this.pc);
    this.pc = (this.pc + 1) & U16;
    return value;
  }
  fetch16() {
    const lo = this.fetch();
    const hi = this.fetch();
    return lo | (hi << 8);
  }
  push(value) {
    this.bus.write(STACK_PAGE + this.sp, value & U8);
    this.sp = (this.sp - 1) & U8;
  }
  pull() {
    this.sp = (this.sp + 1) & U8;
    return this.bus.read(STACK_PAGE + this.sp);
  }
  push16(value) {
    this.push((value >> 8) & U8);
    this.push(value & U8);
  }
  pull16() {
    const lo = this.pull();
    const hi = this.pull();
    return lo | (hi << 8);
  }
  registerPort(port, readFn, writeFn) {
    this.ports.set(port & U8, { readFn, writeFn });
  }
  requestIrq() {
    this.irqLine = true;
  }
  clearIrq() {
    this.irqLine = false;
  }
  requestNmi() {
    this.nmiPending = true;
    this.waiting = false;
  }
  serviceInterrupt(vector, isBrk = false) {
    this.push16(this.pc);
    let pushed = this.status | FLAG_U;
    if (isBrk) pushed |= FLAG_B;
    else pushed &= ~FLAG_B;
    this.push(pushed);
    this.setFlag(FLAG_I, true);
    this.pc = this.bus.peek16(vector);
    this.waiting = false;
    this.cycles += 7;
    return 7;
  }
  resolveAddress(mode, operandBytes) {
    this.pageCrossed = false;
    if (mode === "zp") return operandBytes[0];
    if (mode === "zpx") return (operandBytes[0] + (this.x & U8)) & U8;
    if (mode === "zpy") return (operandBytes[0] + (this.y & U8)) & U8;
    if (mode === "abs") return operandBytes[0] | (operandBytes[1] << 8);
    if (mode === "absx") {
      const base = operandBytes[0] | (operandBytes[1] << 8);
      const addr = (base + this.x) & U16;
      this.pageCrossed = (base & 0xff00) !== (addr & 0xff00);
      return addr;
    }
    if (mode === "absy") {
      const base = operandBytes[0] | (operandBytes[1] << 8);
      const addr = (base + this.y) & U16;
      this.pageCrossed = (base & 0xff00) !== (addr & 0xff00);
      return addr;
    }
    if (mode === "ind") {
      const pointer = operandBytes[0] | (operandBytes[1] << 8);
      const lo = this.bus.read(pointer);
      const hiAddr = (pointer & 0xff00) | ((pointer + 1) & U8);
      const hi = this.bus.read(hiAddr);
      return lo | (hi << 8);
    }
    if (mode === "indx") {
      const zp = (operandBytes[0] + (this.x & U8)) & U8;
      const lo = this.bus.read(zp);
      const hi = this.bus.read((zp + 1) & U8);
      return lo | (hi << 8);
    }
    if (mode === "indy") {
      const zp = operandBytes[0];
      const lo = this.bus.read(zp);
      const hi = this.bus.read((zp + 1) & U8);
      const base = lo | (hi << 8);
      const addr = (base + this.y) & U16;
      this.pageCrossed = (base & 0xff00) !== (addr & 0xff00);
      return addr;
    }
    return 0;
  }
  operandValue(entry, operandBytes) {
    if (entry.mode === "imm8" || entry.mode === "port") return operandBytes[0];
    if (entry.mode === "imm16") return operandBytes[0] | (operandBytes[1] << 8);
    if (entry.mode === "acc") return this.a;
    const address = this.resolveAddress(entry.mode, operandBytes);
    this.lastAddress = address;
    return this.bus.read(address);
  }
  addWithCarry(value, carryIn) {
    const a = this.a;
    const sum = a + value + (carryIn ? 1 : 0);
    const result = sum & U8;
    this.setFlag(FLAG_C, sum > U8);
    this.setFlag(FLAG_V, ((a ^ result) & (value ^ result) & 0x80) !== 0);
    this.a = this.setZN(result);
    return this.a;
  }
  subtractWithCarry(value, carryIn) {
    const a = this.a;
    const diff = a - value - (carryIn ? 0 : 1);
    const result = diff & U8;
    this.setFlag(FLAG_C, diff >= 0);
    this.setFlag(FLAG_V, ((a ^ value) & (a ^ result) & 0x80) !== 0);
    this.a = this.setZN(result);
    return this.a;
  }
  compareRegister(registerValue, value) {
    const diff = (registerValue - value) & U8;
    this.setFlag(FLAG_C, registerValue >= value);
    this.setZN(diff);
    return diff;
  }
  compare16(registerValue, value) {
    const diff = (registerValue - value) & U16;
    this.setFlag(FLAG_C, registerValue >= value);
    this.setZN16(diff);
    return diff;
  }
  branch(condition, offsetByte) {
    if (!condition) return 0;
    const before = this.pc;
    this.pc = (this.pc + s8(offsetByte)) & U16;
    const crossed = (before & 0xff00) !== (this.pc & 0xff00);
    return crossed ? 2 : 1;
  }
  step() {
    if (this.halted) return 0;
    if (this.nmiPending) {
      this.nmiPending = false;
      return this.serviceInterrupt(NMI_VECTOR, false);
    }
    if (this.irqLine && !this.flagI) {
      this.irqLine = false;
      return this.serviceInterrupt(IRQ_VECTOR, false);
    }
    if (this.waiting) {
      this.cycles += 1;
      return 1;
    }
    const instructionPc = this.pc;
    const opcode = this.fetch();
    const entry = OPCODE_BY_CODE.get(opcode);
    if (!entry) {
      throw new Error(`illegal opcode $${opcode.toString(16)} at $${hex16(instructionPc)}`);
    }
    this.lastOpcode = entry;
    const operandBytes = [];
    for (let i = 1; i < entry.size; i += 1) operandBytes.push(this.fetch());
    let cycles = entry.cycles;
    const mnemonic = entry.mnemonic;
    const mode = entry.mode;
    const needsAddress = ["zp", "zpx", "zpy", "abs", "absx", "absy", "indx", "indy"].includes(mode);
    let address = 0;
    if (needsAddress) {
      address = this.resolveAddress(mode, operandBytes);
      this.lastAddress = address;
      if (this.pageCrossed && !mnemonic.startsWith("ST")) cycles += 1;
    }
    const readOperand = () => {
      if (mode === "imm8" || mode === "port") return operandBytes[0];
      if (mode === "imm16") return operandBytes[0] | (operandBytes[1] << 8);
      if (mode === "acc") return this.a;
      return this.bus.read(address);
    };
    switch (mnemonic) {
      case "NOP": break;
      case "HALT": this.halted = true; break;
      case "WAIT": this.waiting = true; break;
      case "BRK":
        this.pc = (this.pc + 1) & U16;
        cycles += this.serviceInterrupt(IRQ_VECTOR, true) - entry.cycles;
        break;
      case "LDA": this.a = this.setZN(readOperand()); break;
      case "LDB": this.b = this.setZN(readOperand()); break;
      case "LDC": this.c = this.setZN(readOperand()); break;
      case "LDD": this.d = this.setZN(readOperand()); break;
      case "STA": this.bus.write(address, this.a); break;
      case "STB": this.bus.write(address, this.b); break;
      case "STC": this.bus.write(address, this.c); break;
      case "STD": this.bus.write(address, this.d); break;
      case "LDX":
        this.x = mode === "imm16" ? readOperand() : this.bus.read16(address);
        this.setZN16(this.x);
        break;
      case "LDY":
        this.y = mode === "imm16" ? readOperand() : this.bus.read16(address);
        this.setZN16(this.y);
        break;
      case "STX": this.bus.write16(address, this.x); break;
      case "STY": this.bus.write16(address, this.y); break;
      case "LDSP":
        this.sp = (mode === "imm16" ? readOperand() : this.bus.read16(address)) & U8;
        break;
      case "TAX": this.x = this.setZN16(this.a); break;
      case "TAY": this.y = this.setZN16(this.a); break;
      case "TXA": this.a = this.setZN(this.x & U8); break;
      case "TYA": this.a = this.setZN(this.y & U8); break;
      case "TAB": this.b = this.setZN(this.a); break;
      case "TBA": this.a = this.setZN(this.b); break;
      case "TAC": this.c = this.setZN(this.a); break;
      case "TCA": this.a = this.setZN(this.c); break;
      case "INX": this.x = this.setZN16((this.x + 1) & U16); break;
      case "INY": this.y = this.setZN16((this.y + 1) & U16); break;
      case "DEX": this.x = this.setZN16((this.x - 1) & U16); break;
      case "DEY": this.y = this.setZN16((this.y - 1) & U16); break;
      case "INA": this.a = this.setZN((this.a + 1) & U8); break;
      case "DEA": this.a = this.setZN((this.a - 1) & U8); break;
      case "INB": this.b = this.setZN((this.b + 1) & U8); break;
      case "DEB": this.b = this.setZN((this.b - 1) & U8); break;
      case "ADD": this.addWithCarry(readOperand(), false); break;
      case "ADC": this.addWithCarry(readOperand(), this.flagC); break;
      case "SUB": this.subtractWithCarry(readOperand(), true); break;
      case "SBC": this.subtractWithCarry(readOperand(), this.flagC); break;
      case "AND": this.a = this.setZN(this.a & readOperand()); break;
      case "ORA": this.a = this.setZN(this.a | readOperand()); break;
      case "XOR": this.a = this.setZN(this.a ^ readOperand()); break;
      case "CMP": this.compareRegister(this.a, readOperand()); break;
      case "CPB": this.compareRegister(this.b, readOperand()); break;
      case "CPX": this.compare16(this.x, readOperand()); break;
      case "CPY": this.compare16(this.y, readOperand()); break;
      case "BIT": {
        const value = readOperand();
        this.setFlag(FLAG_Z, (this.a & value) === 0);
        this.setFlag(FLAG_N, (value & 0x80) !== 0);
        this.setFlag(FLAG_V, (value & 0x40) !== 0);
        break;
      }
      case "MUL": {
        const product = this.a * readOperand();
        this.a = product & U8;
        this.b = (product >> 8) & U8;
        this.setFlag(FLAG_C, product > U8);
        this.setZN(this.a);
        break;
      }
      case "MULB": {
        const product = this.a * this.b;
        this.a = product & U8;
        this.b = (product >> 8) & U8;
        this.setFlag(FLAG_C, product > U8);
        this.setZN(this.a);
        break;
      }
      case "DIV": {
        const divisor = readOperand();
        if (divisor === 0) {
          this.setFlag(FLAG_C, true);
          this.b = this.a;
          this.a = 0xff;
          this.setZN(this.a);
        } else {
          this.b = this.a % divisor;
          this.a = Math.floor(this.a / divisor);
          this.setFlag(FLAG_C, false);
          this.setZN(this.a);
        }
        break;
      }
      case "MOD": {
        const divisor = readOperand();
        this.a = divisor === 0 ? this.a : this.a % divisor;
        this.setFlag(FLAG_C, divisor === 0);
        this.setZN(this.a);
        break;
      }
      case "NEG": this.a = this.setZN((-this.a) & U8); break;
      case "NOT": this.a = this.setZN((~this.a) & U8); break;
      case "SWAP": this.a = this.setZN(swapNibbles(this.a)); break;
      case "ASL": {
        const value = mode === "acc" ? this.a : this.bus.read(address);
        this.setFlag(FLAG_C, (value & 0x80) !== 0);
        const result = this.setZN((value << 1) & U8);
        if (mode === "acc") this.a = result;
        else this.bus.write(address, result);
        break;
      }
      case "LSR": {
        const value = mode === "acc" ? this.a : this.bus.read(address);
        this.setFlag(FLAG_C, (value & 1) !== 0);
        const result = this.setZN((value >> 1) & U8);
        if (mode === "acc") this.a = result;
        else this.bus.write(address, result);
        break;
      }
      case "ROL": {
        const value = mode === "acc" ? this.a : this.bus.read(address);
        const rotated = rotateLeft8(value, this.flagC);
        this.setFlag(FLAG_C, rotated.carryOut === 1);
        const result = this.setZN(rotated.result);
        if (mode === "acc") this.a = result;
        else this.bus.write(address, result);
        break;
      }
      case "ROR": {
        const value = mode === "acc" ? this.a : this.bus.read(address);
        const rotated = rotateRight8(value, this.flagC);
        this.setFlag(FLAG_C, rotated.carryOut === 1);
        const result = this.setZN(rotated.result);
        if (mode === "acc") this.a = result;
        else this.bus.write(address, result);
        break;
      }
      case "INC": {
        const result = this.setZN((this.bus.read(address) + 1) & U8);
        this.bus.write(address, result);
        break;
      }
      case "DEC": {
        const result = this.setZN((this.bus.read(address) - 1) & U8);
        this.bus.write(address, result);
        break;
      }
      case "JMP":
        this.pc = mode === "ind" ? this.resolveAddress("ind", operandBytes) : address;
        break;
      case "JSR":
        this.push16((this.pc - 1) & U16);
        this.pc = address;
        break;
      case "RTS":
        this.pc = (this.pull16() + 1) & U16;
        break;
      case "RTI":
        this.status = (this.pull() & ~FLAG_B) | FLAG_U;
        this.pc = this.pull16();
        break;
      case "BEQ": cycles += this.branch(this.flagZ, operandBytes[0]); break;
      case "BNE": cycles += this.branch(!this.flagZ, operandBytes[0]); break;
      case "BCS": cycles += this.branch(this.flagC, operandBytes[0]); break;
      case "BCC": cycles += this.branch(!this.flagC, operandBytes[0]); break;
      case "BMI": cycles += this.branch(this.flagN, operandBytes[0]); break;
      case "BPL": cycles += this.branch(!this.flagN, operandBytes[0]); break;
      case "BVS": cycles += this.branch(this.flagV, operandBytes[0]); break;
      case "BVC": cycles += this.branch(!this.flagV, operandBytes[0]); break;
      case "BRA": cycles += this.branch(true, operandBytes[0]); break;
      case "PHA": this.push(this.a); break;
      case "PLA": this.a = this.setZN(this.pull()); break;
      case "PHB": this.push(this.b); break;
      case "PLB": this.b = this.setZN(this.pull()); break;
      case "PHP": this.push(this.status | FLAG_B | FLAG_U); break;
      case "PLP": this.status = (this.pull() & ~FLAG_B) | FLAG_U; break;
      case "PHX": this.push16(this.x); break;
      case "PLX": this.x = this.setZN16(this.pull16()); break;
      case "PHY": this.push16(this.y); break;
      case "PLY": this.y = this.setZN16(this.pull16()); break;
      case "SEC": this.setFlag(FLAG_C, true); break;
      case "CLC": this.setFlag(FLAG_C, false); break;
      case "SEI": this.setFlag(FLAG_I, true); break;
      case "CLI": this.setFlag(FLAG_I, false); break;
      case "SED": this.setFlag(FLAG_D, true); break;
      case "CLD": this.setFlag(FLAG_D, false); break;
      case "CLV": this.setFlag(FLAG_V, false); break;
      case "INP": {
        const port = operandBytes[0];
        const handler = this.ports.get(port);
        this.a = this.setZN(handler && handler.readFn ? handler.readFn(port) : 0);
        this.portLog.push({ kind: "in", port, value: this.a, pc: instructionPc });
        break;
      }
      case "OUT": {
        const port = operandBytes[0];
        const handler = this.ports.get(port);
        if (handler && handler.writeFn) handler.writeFn(port, this.a);
        this.portLog.push({ kind: "out", port, value: this.a, pc: instructionPc });
        break;
      }
      case "XCHG": {
        const tmp = this.a;
        this.a = this.setZN(this.b);
        this.b = tmp;
        break;
      }
      case "DAA": {
        let value = this.a;
        if ((value & 0x0f) > 9 || this.flagC) value += 0x06;
        if (value > 0x9f) value += 0x60;
        this.setFlag(FLAG_C, value > U8);
        this.a = this.setZN(value & U8);
        break;
      }
      case "ADDX": this.x = this.setZN16((this.x + readOperand()) & U16); break;
      case "ADDY": this.y = this.setZN16((this.y + readOperand()) & U16); break;
      case "SUBX": this.x = this.setZN16((this.x - readOperand()) & U16); break;
      case "LDA16": {
        const value = this.bus.read16(address);
        this.a = value & U8;
        this.b = (value >> 8) & U8;
        this.setZN16(value);
        break;
      }
      case "STA16":
        this.bus.write16(address, this.a | (this.b << 8));
        break;
      case "SWAPXY": {
        const tmp = this.x;
        this.x = this.y;
        this.y = tmp;
        break;
      }
      case "TXY": this.y = this.setZN16(this.x); break;
      case "TYX": this.x = this.setZN16(this.y); break;
      case "TXS": this.sp = this.x & U8; break;
      case "TSX": this.x = this.setZN16(STACK_PAGE + this.sp); break;
      default:
        throw new Error(`unimplemented mnemonic ${mnemonic}`);
    }
    this.cycles += cycles;
    this.instructions += 1;
    const stall = this.bus.consumeDmaStall ? this.bus.consumeDmaStall() : 0;
    if (stall > 0) {
      this.cycles += stall;
      cycles += stall;
    }
    return cycles;
  }
  run(cycleBudget) {
    let spent = 0;
    while (spent < cycleBudget && !this.halted) {
      const used = this.step();
      if (used === 0) break;
      spent += used;
    }
    return spent;
  }
  runUntilPc(targetPc, maxInstructions = 100000) {
    let count = 0;
    while (this.pc !== targetPc && count < maxInstructions && !this.halted) {
      this.step();
      count += 1;
    }
    return count;
  }
  flagsString() {
    const names = [
      [FLAG_N, "N"],
      [FLAG_V, "V"],
      [FLAG_U, "-"],
      [FLAG_B, "B"],
      [FLAG_D, "D"],
      [FLAG_I, "I"],
      [FLAG_Z, "Z"],
      [FLAG_C, "C"],
    ];
    return names.map(([flag, ch]) => ((this.status & flag) ? ch : ch.toLowerCase())).join("");
  }
  describe() {
    return `PC=$${hex16(this.pc)} A=${this.a} B=${this.b} C=${this.c} D=${this.d} X=$${hex16(this.x)} Y=$${hex16(this.y)} SP=$${this.sp.toString(16)} ${this.flagsString()} cyc=${this.cycles}`;
  }
  parityOfA() {
    return parity8(this.a);
  }
  snapshot() {
    return {
      a: this.a, b: this.b, c: this.c, d: this.d,
      x: this.x, y: this.y, sp: this.sp, pc: this.pc,
      status: this.status, cycles: this.cycles,
      instructions: this.instructions, halted: this.halted,
      waiting: this.waiting, irqLine: this.irqLine, nmiPending: this.nmiPending,
    };
  }
  restore(state) {
    this.a = state.a & U8;
    this.b = state.b & U8;
    this.c = state.c & U8;
    this.d = state.d & U8;
    this.x = state.x & U16;
    this.y = state.y & U16;
    this.sp = state.sp & U8;
    this.pc = state.pc & U16;
    this.status = (state.status | FLAG_U) & U8;
    this.cycles = state.cycles;
    this.instructions = state.instructions;
    this.halted = Boolean(state.halted);
    this.waiting = Boolean(state.waiting);
    this.irqLine = Boolean(state.irqLine);
    this.nmiPending = Boolean(state.nmiPending);
  }
}
