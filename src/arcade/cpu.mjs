export const FLAG_C = 0x01;
export const FLAG_Z = 0x02;
export const FLAG_I = 0x04;
export const FLAG_D = 0x08;
export const FLAG_B = 0x10;
export const FLAG_U = 0x20;
export const FLAG_V = 0x40;
export const FLAG_N = 0x80;
export const VECTOR_NMI = 0xfffa;
export const VECTOR_RESET = 0xfffc;
export const VECTOR_IRQ = 0xfffe;
export const MODE = Object.freeze({
  IMP: "imp",
  ACC: "acc",
  IMM: "imm",
  ZP: "zp",
  ZPX: "zpx",
  ZPY: "zpy",
  ABS: "abs",
  ABX: "abx",
  ABY: "aby",
  IND: "ind",
  IZX: "izx",
  IZY: "izy",
  REL: "rel",
});
export const MODE_SIZE = Object.freeze({
  imp: 1,
  acc: 1,
  imm: 2,
  zp: 2,
  zpx: 2,
  zpy: 2,
  abs: 3,
  abx: 3,
  aby: 3,
  ind: 3,
  izx: 2,
  izy: 2,
  rel: 2,
});
const T = (opcode, mnemonic, mode, cycles, pageCross = false) => ({
  opcode,
  mnemonic,
  mode,
  cycles,
  pageCross,
  size: MODE_SIZE[mode],
});
export const OPCODES = Object.freeze([
  T(0x00, "BRK", "imp", 7),
  T(0x01, "ORA", "izx", 6),
  T(0x05, "ORA", "zp", 3),
  T(0x06, "ASL", "zp", 5),
  T(0x08, "PHP", "imp", 3),
  T(0x09, "ORA", "imm", 2),
  T(0x0a, "ASL", "acc", 2),
  T(0x0d, "ORA", "abs", 4),
  T(0x0e, "ASL", "abs", 6),
  T(0x10, "BPL", "rel", 2),
  T(0x11, "ORA", "izy", 5, true),
  T(0x15, "ORA", "zpx", 4),
  T(0x16, "ASL", "zpx", 6),
  T(0x18, "CLC", "imp", 2),
  T(0x19, "ORA", "aby", 4, true),
  T(0x1d, "ORA", "abx", 4, true),
  T(0x1e, "ASL", "abx", 7),
  T(0x20, "JSR", "abs", 6),
  T(0x21, "AND", "izx", 6),
  T(0x24, "BIT", "zp", 3),
  T(0x25, "AND", "zp", 3),
  T(0x26, "ROL", "zp", 5),
  T(0x28, "PLP", "imp", 4),
  T(0x29, "AND", "imm", 2),
  T(0x2a, "ROL", "acc", 2),
  T(0x2c, "BIT", "abs", 4),
  T(0x2d, "AND", "abs", 4),
  T(0x2e, "ROL", "abs", 6),
  T(0x30, "BMI", "rel", 2),
  T(0x31, "AND", "izy", 5, true),
  T(0x35, "AND", "zpx", 4),
  T(0x36, "ROL", "zpx", 6),
  T(0x38, "SEC", "imp", 2),
  T(0x39, "AND", "aby", 4, true),
  T(0x3d, "AND", "abx", 4, true),
  T(0x3e, "ROL", "abx", 7),
  T(0x40, "RTI", "imp", 6),
  T(0x41, "EOR", "izx", 6),
  T(0x45, "EOR", "zp", 3),
  T(0x46, "LSR", "zp", 5),
  T(0x48, "PHA", "imp", 3),
  T(0x49, "EOR", "imm", 2),
  T(0x4a, "LSR", "acc", 2),
  T(0x4c, "JMP", "abs", 3),
  T(0x4d, "EOR", "abs", 4),
  T(0x4e, "LSR", "abs", 6),
  T(0x50, "BVC", "rel", 2),
  T(0x51, "EOR", "izy", 5, true),
  T(0x55, "EOR", "zpx", 4),
  T(0x56, "LSR", "zpx", 6),
  T(0x58, "CLI", "imp", 2),
  T(0x59, "EOR", "aby", 4, true),
  T(0x5d, "EOR", "abx", 4, true),
  T(0x5e, "LSR", "abx", 7),
  T(0x60, "RTS", "imp", 6),
  T(0x61, "ADC", "izx", 6),
  T(0x65, "ADC", "zp", 3),
  T(0x66, "ROR", "zp", 5),
  T(0x68, "PLA", "imp", 4),
  T(0x69, "ADC", "imm", 2),
  T(0x6a, "ROR", "acc", 2),
  T(0x6c, "JMP", "ind", 5),
  T(0x6d, "ADC", "abs", 4),
  T(0x6e, "ROR", "abs", 6),
  T(0x70, "BVS", "rel", 2),
  T(0x71, "ADC", "izy", 5, true),
  T(0x75, "ADC", "zpx", 4),
  T(0x76, "ROR", "zpx", 6),
  T(0x78, "SEI", "imp", 2),
  T(0x79, "ADC", "aby", 4, true),
  T(0x7d, "ADC", "abx", 4, true),
  T(0x7e, "ROR", "abx", 7),
  T(0x81, "STA", "izx", 6),
  T(0x84, "STY", "zp", 3),
  T(0x85, "STA", "zp", 3),
  T(0x86, "STX", "zp", 3),
  T(0x88, "DEY", "imp", 2),
  T(0x8a, "TXA", "imp", 2),
  T(0x8c, "STY", "abs", 4),
  T(0x8d, "STA", "abs", 4),
  T(0x8e, "STX", "abs", 4),
  T(0x90, "BCC", "rel", 2),
  T(0x91, "STA", "izy", 6),
  T(0x94, "STY", "zpx", 4),
  T(0x95, "STA", "zpx", 4),
  T(0x96, "STX", "zpy", 4),
  T(0x98, "TYA", "imp", 2),
  T(0x99, "STA", "aby", 5),
  T(0x9a, "TXS", "imp", 2),
  T(0x9d, "STA", "abx", 5),
  T(0xa0, "LDY", "imm", 2),
  T(0xa1, "LDA", "izx", 6),
  T(0xa2, "LDX", "imm", 2),
  T(0xa4, "LDY", "zp", 3),
  T(0xa5, "LDA", "zp", 3),
  T(0xa6, "LDX", "zp", 3),
  T(0xa8, "TAY", "imp", 2),
  T(0xa9, "LDA", "imm", 2),
  T(0xaa, "TAX", "imp", 2),
  T(0xac, "LDY", "abs", 4),
  T(0xad, "LDA", "abs", 4),
  T(0xae, "LDX", "abs", 4),
  T(0xb0, "BCS", "rel", 2),
  T(0xb1, "LDA", "izy", 5, true),
  T(0xb4, "LDY", "zpx", 4),
  T(0xb5, "LDA", "zpx", 4),
  T(0xb6, "LDX", "zpy", 4),
  T(0xb8, "CLV", "imp", 2),
  T(0xb9, "LDA", "aby", 4, true),
  T(0xba, "TSX", "imp", 2),
  T(0xbc, "LDY", "abx", 4, true),
  T(0xbd, "LDA", "abx", 4, true),
  T(0xbe, "LDX", "aby", 4, true),
  T(0xc0, "CPY", "imm", 2),
  T(0xc1, "CMP", "izx", 6),
  T(0xc4, "CPY", "zp", 3),
  T(0xc5, "CMP", "zp", 3),
  T(0xc6, "DEC", "zp", 5),
  T(0xc8, "INY", "imp", 2),
  T(0xc9, "CMP", "imm", 2),
  T(0xca, "DEX", "imp", 2),
  T(0xcc, "CPY", "abs", 4),
  T(0xcd, "CMP", "abs", 4),
  T(0xce, "DEC", "abs", 6),
  T(0xd0, "BNE", "rel", 2),
  T(0xd1, "CMP", "izy", 5, true),
  T(0xd5, "CMP", "zpx", 4),
  T(0xd6, "DEC", "zpx", 6),
  T(0xd8, "CLD", "imp", 2),
  T(0xd9, "CMP", "aby", 4, true),
  T(0xdd, "CMP", "abx", 4, true),
  T(0xde, "DEC", "abx", 7),
  T(0xe0, "CPX", "imm", 2),
  T(0xe1, "SBC", "izx", 6),
  T(0xe4, "CPX", "zp", 3),
  T(0xe5, "SBC", "zp", 3),
  T(0xe6, "INC", "zp", 5),
  T(0xe8, "INX", "imp", 2),
  T(0xe9, "SBC", "imm", 2),
  T(0xea, "NOP", "imp", 2),
  T(0xec, "CPX", "abs", 4),
  T(0xed, "SBC", "abs", 4),
  T(0xee, "INC", "abs", 6),
  T(0xf0, "BEQ", "rel", 2),
  T(0xf1, "SBC", "izy", 5, true),
  T(0xf5, "SBC", "zpx", 4),
  T(0xf6, "INC", "zpx", 6),
  T(0xf8, "SED", "imp", 2),
  T(0xf9, "SBC", "aby", 4, true),
  T(0xfd, "SBC", "abx", 4, true),
  T(0xfe, "INC", "abx", 7),
]);
export const OPCODE_BY_CODE = new Map(OPCODES.map((entry) => [entry.opcode, entry]));
export const MNEMONICS = Object.freeze([...new Set(OPCODES.map((entry) => entry.mnemonic))].sort());
export function opcodeFor(mnemonic, mode) {
  const wanted = String(mnemonic).toUpperCase();
  return OPCODES.find((entry) => entry.mnemonic === wanted && entry.mode === mode) ?? null;
}
export function modesFor(mnemonic) {
  const wanted = String(mnemonic).toUpperCase();
  return OPCODES.filter((entry) => entry.mnemonic === wanted).map((entry) => entry.mode);
}
export class CpuError extends Error {
  constructor(message, pc, opcode) {
    super(message);
    this.name = "CpuError";
    this.pc = pc;
    this.opcode = opcode;
  }
}
export class FlatMemory {
  constructor(size = 0x10000) {
    if (!Number.isInteger(size) || size <= 0 || size > 0x10000) {
      throw new RangeError(`memory size out of range: ${size}`);
    }
    this.data = new Uint8Array(size);
    this.size = size;
  }
  read(address) {
    return this.data[address & 0xffff] ?? 0;
  }
  write(address, value) {
    const index = address & 0xffff;
    if (index < this.size) this.data[index] = value & 0xff;
  }
  load(address, bytes) {
    for (let i = 0; i < bytes.length; i += 1) {
      this.write((address + i) & 0xffff, bytes[i]);
    }
    return bytes.length;
  }
  readWord(address) {
    const lo = this.read(address);
    const hi = this.read((address + 1) & 0xffff);
    return lo | (hi << 8);
  }
  writeWord(address, value) {
    this.write(address, value & 0xff);
    this.write((address + 1) & 0xffff, (value >> 8) & 0xff);
  }
  fill(start, length, value) {
    for (let i = 0; i < length; i += 1) this.write(start + i, value);
  }
  slice(start, length) {
    const out = new Uint8Array(length);
    for (let i = 0; i < length; i += 1) out[i] = this.read(start + i);
    return out;
  }
  checksum(start = 0, length = this.size) {
    let hash = 0x811c9dc5;
    for (let i = 0; i < length; i += 1) {
      hash ^= this.read(start + i);
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash >>> 0;
  }
}
function signExtend8(value) {
  return value & 0x80 ? value - 0x100 : value;
}
function pageCrossed(base, effective) {
  return (base & 0xff00) !== (effective & 0xff00);
}
export class Cpu6502 {
  constructor(bus) {
    if (!bus || typeof bus.read !== "function" || typeof bus.write !== "function") {
      throw new TypeError("Cpu6502 requires a bus with read(address) and write(address, value)");
    }
    this.bus = bus;
    this.a = 0;
    this.x = 0;
    this.y = 0;
    this.sp = 0xfd;
    this.pc = 0;
    this.p = FLAG_U | FLAG_I;
    this.cycles = 0;
    this.instructions = 0;
    this.halted = false;
    this.nmiPending = false;
    this.irqLine = false;
    this.lastOpcode = null;
    this.lastPc = 0;
    this.onExecute = null;
  }
  get flagC() { return (this.p & FLAG_C) !== 0; }
  get flagZ() { return (this.p & FLAG_Z) !== 0; }
  get flagI() { return (this.p & FLAG_I) !== 0; }
  get flagD() { return (this.p & FLAG_D) !== 0; }
  get flagV() { return (this.p & FLAG_V) !== 0; }
  get flagN() { return (this.p & FLAG_N) !== 0; }
  setFlag(flag, on) {
    if (on) this.p |= flag;
    else this.p &= ~flag;
    this.p = (this.p | FLAG_U) & 0xff;
  }
  setZN(value) {
    const v = value & 0xff;
    this.setFlag(FLAG_Z, v === 0);
    this.setFlag(FLAG_N, (v & 0x80) !== 0);
    return v;
  }
  read(address) {
    return this.bus.read(address & 0xffff) & 0xff;
  }
  write(address, value) {
    this.bus.write(address & 0xffff, value & 0xff);
  }
  readWord(address) {
    return this.read(address) | (this.read(address + 1) << 8);
  }
  readWordBug(address) {
    const lo = this.read(address);
    const hiAddress = (address & 0xff00) | ((address + 1) & 0xff);
    return lo | (this.read(hiAddress) << 8);
  }
  push(value) {
    this.write(0x0100 | this.sp, value);
    this.sp = (this.sp - 1) & 0xff;
  }
  pull() {
    this.sp = (this.sp + 1) & 0xff;
    return this.read(0x0100 | this.sp);
  }
  pushWord(value) {
    this.push((value >> 8) & 0xff);
    this.push(value & 0xff);
  }
  pullWord() {
    const lo = this.pull();
    const hi = this.pull();
    return lo | (hi << 8);
  }
  reset() {
    this.a = 0;
    this.x = 0;
    this.y = 0;
    this.sp = 0xfd;
    this.p = FLAG_U | FLAG_I;
    this.pc = this.readWord(VECTOR_RESET);
    this.halted = false;
    this.nmiPending = false;
    this.irqLine = false;
    this.cycles += 7;
    return this.pc;
  }
  setResetVector(address) {
    this.write(VECTOR_RESET, address & 0xff);
    this.write(VECTOR_RESET + 1, (address >> 8) & 0xff);
  }
  triggerNmi() {
    this.nmiPending = true;
  }
  setIrqLine(on) {
    this.irqLine = Boolean(on);
  }
  serviceInterrupt(vector, breakFlag) {
    this.pushWord(this.pc);
    const status = (this.p | FLAG_U) & (breakFlag ? 0xff : ~FLAG_B);
    this.push(status);
    this.setFlag(FLAG_I, true);
    this.pc = this.readWord(vector);
    this.cycles += 7;
    return 7;
  }
  fetchByte() {
    const value = this.read(this.pc);
    this.pc = (this.pc + 1) & 0xffff;
    return value;
  }
  fetchWord() {
    const lo = this.fetchByte();
    const hi = this.fetchByte();
    return lo | (hi << 8);
  }
  resolveAddress(entry) {
    switch (entry.mode) {
      case "imm": {
        const address = this.pc;
        this.pc = (this.pc + 1) & 0xffff;
        return { address, crossed: false };
      }
      case "zp":
        return { address: this.fetchByte(), crossed: false };
      case "zpx":
        return { address: (this.fetchByte() + this.x) & 0xff, crossed: false };
      case "zpy":
        return { address: (this.fetchByte() + this.y) & 0xff, crossed: false };
      case "abs":
        return { address: this.fetchWord(), crossed: false };
      case "abx": {
        const base = this.fetchWord();
        const address = (base + this.x) & 0xffff;
        return { address, crossed: pageCrossed(base, address) };
      }
      case "aby": {
        const base = this.fetchWord();
        const address = (base + this.y) & 0xffff;
        return { address, crossed: pageCrossed(base, address) };
      }
      case "izx": {
        const pointer = (this.fetchByte() + this.x) & 0xff;
        const address = this.read(pointer) | (this.read((pointer + 1) & 0xff) << 8);
        return { address, crossed: false };
      }
      case "izy": {
        const pointer = this.fetchByte();
        const base = this.read(pointer) | (this.read((pointer + 1) & 0xff) << 8);
        const address = (base + this.y) & 0xffff;
        return { address, crossed: pageCrossed(base, address) };
      }
      case "ind": {
        const pointer = this.fetchWord();
        return { address: this.readWordBug(pointer), crossed: false };
      }
      case "rel": {
        const offset = signExtend8(this.fetchByte());
        const address = (this.pc + offset) & 0xffff;
        return { address, crossed: pageCrossed(this.pc, address) };
      }
      default:
        return { address: 0, crossed: false };
    }
  }
  adc(value) {
    const carry = this.flagC ? 1 : 0;
    if (this.flagD) {
      let lo = (this.a & 0x0f) + (value & 0x0f) + carry;
      let hi = (this.a >> 4) + (value >> 4);
      if (lo > 9) {
        lo += 6;
        hi += 1;
      }
      const binary = this.a + value + carry;
      this.setFlag(FLAG_V, (~(this.a ^ value) & (this.a ^ binary) & 0x80) !== 0);
      this.setFlag(FLAG_Z, (binary & 0xff) === 0);
      if (hi > 9) hi += 6;
      this.setFlag(FLAG_C, hi > 0x0f);
      this.a = ((hi << 4) | (lo & 0x0f)) & 0xff;
      this.setFlag(FLAG_N, (this.a & 0x80) !== 0);
      return this.a;
    }
    const sum = this.a + value + carry;
    this.setFlag(FLAG_C, sum > 0xff);
    this.setFlag(FLAG_V, (~(this.a ^ value) & (this.a ^ sum) & 0x80) !== 0);
    this.a = this.setZN(sum);
    return this.a;
  }
  sbc(value) {
    const carry = this.flagC ? 1 : 0;
    if (this.flagD) {
      let lo = (this.a & 0x0f) - (value & 0x0f) - (1 - carry);
      let hi = (this.a >> 4) - (value >> 4);
      if (lo < 0) {
        lo -= 6;
        hi -= 1;
      }
      if (hi < 0) hi -= 6;
      const binary = this.a - value - (1 - carry);
      this.setFlag(FLAG_C, binary >= 0);
      this.setFlag(FLAG_V, ((this.a ^ value) & (this.a ^ binary) & 0x80) !== 0);
      this.a = ((hi << 4) | (lo & 0x0f)) & 0xff;
      this.setFlag(FLAG_Z, (binary & 0xff) === 0);
      this.setFlag(FLAG_N, (this.a & 0x80) !== 0);
      return this.a;
    }
    return this.adcBinarySbc(value, carry);
  }
  adcBinarySbc(value, carry) {
    const diff = this.a - value - (1 - carry);
    this.setFlag(FLAG_C, diff >= 0);
    this.setFlag(FLAG_V, ((this.a ^ value) & (this.a ^ diff) & 0x80) !== 0);
    this.a = this.setZN(diff);
    return this.a;
  }
  compare(register, value) {
    const diff = (register - value) & 0xff;
    this.setFlag(FLAG_C, register >= value);
    this.setZN(diff);
    return diff;
  }
  branch(condition, target, crossed) {
    if (!condition) return 0;
    this.pc = target;
    return crossed ? 2 : 1;
  }
  step() {
    if (this.halted) return 0;
    if (this.nmiPending) {
      this.nmiPending = false;
      this.instructions += 1;
      return this.serviceInterrupt(VECTOR_NMI, false);
    }
    if (this.irqLine && !this.flagI) {
      this.instructions += 1;
      return this.serviceInterrupt(VECTOR_IRQ, false);
    }
    const instructionPc = this.pc;
    const opcode = this.fetchByte();
    const entry = OPCODE_BY_CODE.get(opcode);
    if (!entry) {
      this.pc = instructionPc;
      throw new CpuError(`illegal opcode $${opcode.toString(16).padStart(2, "0")} at $${instructionPc.toString(16).padStart(4, "0")}`, instructionPc, opcode);
    }
    this.lastPc = instructionPc;
    this.lastOpcode = entry;
    if (this.onExecute) this.onExecute(instructionPc, entry, this);
    let cycles = entry.cycles;
    const { address, crossed } = this.resolveAddress(entry);
    if (entry.pageCross && crossed) cycles += 1;
    const readOperand = () => this.read(address);
    switch (entry.mnemonic) {
      case "LDA": this.a = this.setZN(readOperand()); break;
      case "LDX": this.x = this.setZN(readOperand()); break;
      case "LDY": this.y = this.setZN(readOperand()); break;
      case "STA": this.write(address, this.a); break;
      case "STX": this.write(address, this.x); break;
      case "STY": this.write(address, this.y); break;
      case "TAX": this.x = this.setZN(this.a); break;
      case "TAY": this.y = this.setZN(this.a); break;
      case "TXA": this.a = this.setZN(this.x); break;
      case "TYA": this.a = this.setZN(this.y); break;
      case "TSX": this.x = this.setZN(this.sp); break;
      case "TXS": this.sp = this.x & 0xff; break;
      case "PHA": this.push(this.a); break;
      case "PHP": this.push(this.p | FLAG_B | FLAG_U); break;
      case "PLA": this.a = this.setZN(this.pull()); break;
      case "PLP": this.p = (this.pull() & ~FLAG_B) | FLAG_U; break;
      case "AND": this.a = this.setZN(this.a & readOperand()); break;
      case "ORA": this.a = this.setZN(this.a | readOperand()); break;
      case "EOR": this.a = this.setZN(this.a ^ readOperand()); break;
      case "ADC": this.adc(readOperand()); break;
      case "SBC": this.sbc(readOperand()); break;
      case "CMP": this.compare(this.a, readOperand()); break;
      case "CPX": this.compare(this.x, readOperand()); break;
      case "CPY": this.compare(this.y, readOperand()); break;
      case "BIT": {
        const value = readOperand();
        this.setFlag(FLAG_Z, (this.a & value) === 0);
        this.setFlag(FLAG_N, (value & 0x80) !== 0);
        this.setFlag(FLAG_V, (value & 0x40) !== 0);
        break;
      }
      case "ASL": cycles += this.shiftLeft(entry, address); break;
      case "LSR": cycles += this.shiftRight(entry, address); break;
      case "ROL": cycles += this.rotateLeft(entry, address); break;
      case "ROR": cycles += this.rotateRight(entry, address); break;
      case "INC": this.write(address, this.setZN(readOperand() + 1)); break;
      case "DEC": this.write(address, this.setZN(readOperand() - 1)); break;
      case "INX": this.x = this.setZN(this.x + 1); break;
      case "INY": this.y = this.setZN(this.y + 1); break;
      case "DEX": this.x = this.setZN(this.x - 1); break;
      case "DEY": this.y = this.setZN(this.y - 1); break;
      case "CLC": this.setFlag(FLAG_C, false); break;
      case "SEC": this.setFlag(FLAG_C, true); break;
      case "CLI": this.setFlag(FLAG_I, false); break;
      case "SEI": this.setFlag(FLAG_I, true); break;
      case "CLD": this.setFlag(FLAG_D, false); break;
      case "SED": this.setFlag(FLAG_D, true); break;
      case "CLV": this.setFlag(FLAG_V, false); break;
      case "JMP": this.pc = address; break;
      case "JSR": {
        const returnAddress = (this.pc - 1) & 0xffff;
        this.pushWord(returnAddress);
        this.pc = address;
        break;
      }
      case "RTS": this.pc = (this.pullWord() + 1) & 0xffff; break;
      case "RTI": {
        this.p = (this.pull() & ~FLAG_B) | FLAG_U;
        this.pc = this.pullWord();
        break;
      }
      case "BRK": {
        this.pc = (this.pc + 1) & 0xffff;
        this.pushWord(this.pc);
        this.push(this.p | FLAG_B | FLAG_U);
        this.setFlag(FLAG_I, true);
        this.pc = this.readWord(VECTOR_IRQ);
        break;
      }
      case "BPL": cycles += this.branch(!this.flagN, address, crossed); break;
      case "BMI": cycles += this.branch(this.flagN, address, crossed); break;
      case "BVC": cycles += this.branch(!this.flagV, address, crossed); break;
      case "BVS": cycles += this.branch(this.flagV, address, crossed); break;
      case "BCC": cycles += this.branch(!this.flagC, address, crossed); break;
      case "BCS": cycles += this.branch(this.flagC, address, crossed); break;
      case "BNE": cycles += this.branch(!this.flagZ, address, crossed); break;
      case "BEQ": cycles += this.branch(this.flagZ, address, crossed); break;
      case "NOP": break;
      default:
        throw new CpuError(`unimplemented mnemonic ${entry.mnemonic}`, instructionPc, opcode);
    }
    this.cycles += cycles;
    this.instructions += 1;
    return cycles;
  }
  shiftLeft(entry, address) {
    if (entry.mode === "acc") {
      this.setFlag(FLAG_C, (this.a & 0x80) !== 0);
      this.a = this.setZN(this.a << 1);
    } else {
      const value = this.read(address);
      this.setFlag(FLAG_C, (value & 0x80) !== 0);
      this.write(address, this.setZN(value << 1));
    }
    return 0;
  }
  shiftRight(entry, address) {
    if (entry.mode === "acc") {
      this.setFlag(FLAG_C, (this.a & 0x01) !== 0);
      this.a = this.setZN(this.a >> 1);
    } else {
      const value = this.read(address);
      this.setFlag(FLAG_C, (value & 0x01) !== 0);
      this.write(address, this.setZN(value >> 1));
    }
    return 0;
  }
  rotateLeft(entry, address) {
    const carryIn = this.flagC ? 1 : 0;
    if (entry.mode === "acc") {
      this.setFlag(FLAG_C, (this.a & 0x80) !== 0);
      this.a = this.setZN((this.a << 1) | carryIn);
    } else {
      const value = this.read(address);
      this.setFlag(FLAG_C, (value & 0x80) !== 0);
      this.write(address, this.setZN((value << 1) | carryIn));
    }
    return 0;
  }
  rotateRight(entry, address) {
    const carryIn = this.flagC ? 0x80 : 0;
    if (entry.mode === "acc") {
      this.setFlag(FLAG_C, (this.a & 0x01) !== 0);
      this.a = this.setZN((this.a >> 1) | carryIn);
    } else {
      const value = this.read(address);
      this.setFlag(FLAG_C, (value & 0x01) !== 0);
      this.write(address, this.setZN((value >> 1) | carryIn));
    }
    return 0;
  }
  runCycles(budget) {
    let spent = 0;
    while (spent < budget && !this.halted) spent += this.step();
    return spent;
  }
  runUntil(predicate, maxInstructions = 1000000) {
    let count = 0;
    while (count < maxInstructions && !predicate(this)) {
      this.step();
      count += 1;
    }
    return count;
  }
  snapshot() {
    return {
      a: this.a,
      x: this.x,
      y: this.y,
      sp: this.sp,
      pc: this.pc,
      p: this.p,
      cycles: this.cycles,
      instructions: this.instructions,
      halted: this.halted,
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
    this.p = (state.p | FLAG_U) & 0xff;
    this.cycles = state.cycles ?? 0;
    this.instructions = state.instructions ?? 0;
    this.halted = Boolean(state.halted);
    this.nmiPending = Boolean(state.nmiPending);
    this.irqLine = Boolean(state.irqLine);
  }
  registersToString() {
    const hex = (v, w) => v.toString(16).toUpperCase().padStart(w, "0");
    const flags = [
      this.flagN ? "N" : "-",
      this.flagV ? "V" : "-",
      "U",
      "-",
      this.flagD ? "D" : "-",
      this.flagI ? "I" : "-",
      this.flagZ ? "Z" : "-",
      this.flagC ? "C" : "-",
    ].join("");
    return `PC=$${hex(this.pc, 4)} A=$${hex(this.a, 2)} X=$${hex(this.x, 2)} Y=$${hex(this.y, 2)} SP=$${hex(this.sp, 2)} P=$${hex(this.p, 2)} [${flags}] cyc=${this.cycles}`;
  }
}
