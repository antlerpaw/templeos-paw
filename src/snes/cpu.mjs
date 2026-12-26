import { opcodeInfo, operandSize } from "./opcodes.mjs";
import { bcdToBinary, binaryToBcd, hex, s8, s16, u16 } from "./util.mjs";
export const FLAG = Object.freeze({
  C: 0x01,
  Z: 0x02,
  I: 0x04,
  D: 0x08,
  X: 0x10,
  M: 0x20,
  V: 0x40,
  N: 0x80,
});
export class Cpu65816 {
  constructor(bus) {
    if (!bus) throw new Error("Cpu65816 requires a bus");
    this.bus = bus;
    this.a = 0;
    this.x = 0;
    this.y = 0;
    this.s = 0x01ff;
    this.d = 0;
    this.dbr = 0;
    this.pbr = 0;
    this.pc = 0x8000;
    this.p = FLAG.M | FLAG.X | FLAG.I;
    this.emulation = true;
    this.cycles = 0;
    this.instructions = 0;
    this.waiting = false;
    this.stopped = false;
    this.nmiPending = false;
    this.irqPending = false;
    this.lastInstruction = null;
    this.traceEnabled = false;
    this.trace = [];
  }
  get flagC() { return (this.p & FLAG.C) !== 0; }
  get flagZ() { return (this.p & FLAG.Z) !== 0; }
  get flagI() { return (this.p & FLAG.I) !== 0; }
  get flagD() { return (this.p & FLAG.D) !== 0; }
  get flagX() { return this.emulation || (this.p & FLAG.X) !== 0; }
  get flagM() { return this.emulation || (this.p & FLAG.M) !== 0; }
  get flagV() { return (this.p & FLAG.V) !== 0; }
  get flagN() { return (this.p & FLAG.N) !== 0; }
  setFlag(flag, on) {
    this.p = on ? this.p | flag : this.p & ~flag;
    if (this.emulation) this.p |= FLAG.M | FLAG.X;
    this.p &= 0xff;
  }
  setNZ(value, size) {
    const mask = size === 1 ? 0xff : 0xffff;
    const sign = size === 1 ? 0x80 : 0x8000;
    const v = value & mask;
    this.setFlag(FLAG.Z, v === 0);
    this.setFlag(FLAG.N, (v & sign) !== 0);
    return v;
  }
  accumulatorSize() {
    return this.flagM ? 1 : 2;
  }
  indexSize() {
    return this.flagX ? 1 : 2;
  }
  getA() {
    return this.flagM ? this.a & 0xff : this.a & 0xffff;
  }
  setA(value) {
    if (this.flagM) this.a = (this.a & 0xff00) | (value & 0xff);
    else this.a = value & 0xffff;
    return this.getA();
  }
  setX(value) {
    this.x = this.flagX ? value & 0xff : value & 0xffff;
    return this.x;
  }
  setY(value) {
    this.y = this.flagX ? value & 0xff : value & 0xffff;
    return this.y;
  }
  reset() {
    this.emulation = true;
    this.p = FLAG.M | FLAG.X | FLAG.I;
    this.a = 0;
    this.x = 0;
    this.y = 0;
    this.s = 0x01ff;
    this.d = 0;
    this.dbr = 0;
    this.pbr = 0;
    this.pc = this.read16Bank0(0xfffc);
    this.cycles = 0;
    this.instructions = 0;
    this.waiting = false;
    this.stopped = false;
    this.nmiPending = false;
    this.irqPending = false;
    return this.pc;
  }
  read8(bank, addr) {
    return this.bus.read(bank & 0xff, addr & 0xffff);
  }
  write8(bank, addr, value) {
    this.bus.write(bank & 0xff, addr & 0xffff, value & 0xff);
  }
  read16Bank0(addr) {
    return this.read8(0, addr) | (this.read8(0, (addr + 1) & 0xffff) << 8);
  }
  readMem(address24, size) {
    const bank = (address24 >> 16) & 0xff;
    const addr = address24 & 0xffff;
    const lo = this.read8(bank, addr);
    if (size === 1) return lo;
    const hi = this.read8(bank, (addr + 1) & 0xffff);
    return lo | (hi << 8);
  }
  writeMem(address24, value, size) {
    const bank = (address24 >> 16) & 0xff;
    const addr = address24 & 0xffff;
    this.write8(bank, addr, value & 0xff);
    if (size === 2) this.write8(bank, (addr + 1) & 0xffff, (value >> 8) & 0xff);
  }
  fetch8() {
    const value = this.read8(this.pbr, this.pc);
    this.pc = (this.pc + 1) & 0xffff;
    return value;
  }
  push8(value) {
    this.write8(0, this.s, value);
    if (this.emulation) this.s = 0x0100 | ((this.s - 1) & 0xff);
    else this.s = (this.s - 1) & 0xffff;
  }
  pull8() {
    if (this.emulation) this.s = 0x0100 | ((this.s + 1) & 0xff);
    else this.s = (this.s + 1) & 0xffff;
    return this.read8(0, this.s);
  }
  push16(value) {
    this.push8((value >> 8) & 0xff);
    this.push8(value & 0xff);
  }
  pull16() {
    const lo = this.pull8();
    const hi = this.pull8();
    return lo | (hi << 8);
  }
  requestNmi() {
    this.nmiPending = true;
    this.waiting = false;
  }
  requestIrq() {
    this.irqPending = true;
    this.waiting = false;
  }
  interrupt(vectorNative, vectorEmulation, isBreak = false) {
    if (!this.emulation) this.push8(this.pbr);
    this.push16(this.pc);
    let status = this.p;
    if (this.emulation && isBreak) status |= 0x10;
    if (this.emulation && !isBreak) status &= ~0x10;
    this.push8(status);
    this.setFlag(FLAG.I, true);
    this.setFlag(FLAG.D, false);
    this.pbr = 0;
    this.pc = this.read16Bank0(this.emulation ? vectorEmulation : vectorNative);
    this.waiting = false;
    return 7;
  }
  serviceInterrupts() {
    if (this.nmiPending) {
      this.nmiPending = false;
      return this.interrupt(0xffea, 0xfffa);
    }
    if (this.irqPending && !this.flagI) {
      this.irqPending = false;
      return this.interrupt(0xffee, 0xfffe);
    }
    return 0;
  }
  resolveAddress(entry, operand) {
    const mode = entry.mode;
    const b0 = operand[0] ?? 0;
    const word = b0 | ((operand[1] ?? 0) << 8);
    const long = word | ((operand[2] ?? 0) << 16);
    let extraCycles = 0;
    const pageCross = (base, indexed) => ((base & 0xff00) !== (indexed & 0xff00) ? 1 : 0);
    switch (mode) {
      case "dp":
        if ((this.d & 0xff) !== 0) extraCycles += 1;
        return { address: (this.d + b0) & 0xffff, extraCycles };
      case "dpx":
        if ((this.d & 0xff) !== 0) extraCycles += 1;
        return { address: (this.d + b0 + this.x) & 0xffff, extraCycles };
      case "dpy":
        if ((this.d & 0xff) !== 0) extraCycles += 1;
        return { address: (this.d + b0 + this.y) & 0xffff, extraCycles };
      case "dpInd": {
        const pointer = (this.d + b0) & 0xffff;
        return { address: (this.dbr << 16) | this.read16Bank0(pointer), extraCycles };
      }
      case "dpIndX": {
        const pointer = (this.d + b0 + this.x) & 0xffff;
        return { address: (this.dbr << 16) | this.read16Bank0(pointer), extraCycles };
      }
      case "dpIndY": {
        const pointer = (this.d + b0) & 0xffff;
        const base = this.read16Bank0(pointer);
        const indexed = (base + this.y) & 0xffff;
        return { address: (this.dbr << 16) | indexed, extraCycles: pageCross(base, indexed) };
      }
      case "dpIndLong": {
        const pointer = (this.d + b0) & 0xffff;
        const lo = this.read16Bank0(pointer);
        const bank = this.read8(0, (pointer + 2) & 0xffff);
        return { address: (bank << 16) | lo, extraCycles };
      }
      case "dpIndLongY": {
        const pointer = (this.d + b0) & 0xffff;
        const lo = this.read16Bank0(pointer);
        const bank = this.read8(0, (pointer + 2) & 0xffff);
        const address = (((bank << 16) | lo) + this.y) & 0xffffff;
        return { address, extraCycles };
      }
      case "sr":
        return { address: (this.s + b0) & 0xffff, extraCycles };
      case "srIndY": {
        const pointer = (this.s + b0) & 0xffff;
        const base = this.read16Bank0(pointer);
        const indexed = (base + this.y) & 0xffff;
        return { address: (this.dbr << 16) | indexed, extraCycles };
      }
      case "abs": {
        const bank = ["JMP", "JSR"].includes(entry.mnemonic) ? this.pbr : this.dbr;
        return { address: (bank << 16) | word, extraCycles };
      }
      case "absx": {
        const indexed = (word + this.x) & 0xffff;
        return { address: (this.dbr << 16) | indexed, extraCycles: pageCross(word, indexed) };
      }
      case "absy": {
        const indexed = (word + this.y) & 0xffff;
        return { address: (this.dbr << 16) | indexed, extraCycles: pageCross(word, indexed) };
      }
      case "long":
        return { address: long & 0xffffff, extraCycles };
      case "longx":
        return { address: (long + this.x) & 0xffffff, extraCycles };
      case "absInd":
        return { address: this.read16Bank0(word), extraCycles };
      case "absIndX": {
        const pointer = (word + this.x) & 0xffff;
        const target = this.read8(this.pbr, pointer) | (this.read8(this.pbr, (pointer + 1) & 0xffff) << 8);
        return { address: (this.pbr << 16) | target, extraCycles };
      }
      case "longInd": {
        const lo = this.read16Bank0(word);
        const bank = this.read8(0, (word + 2) & 0xffff);
        return { address: (bank << 16) | lo, extraCycles };
      }
      default:
        return { address: 0, extraCycles };
    }
  }
  operandValue(entry, operand, address) {
    if (entry.mode === "imm8") return operand[0] ?? 0;
    if (entry.mode === "imm16") return (operand[0] ?? 0) | ((operand[1] ?? 0) << 8);
    if (entry.mode === "immM") {
      return this.flagM ? operand[0] : (operand[0] | (operand[1] << 8));
    }
    if (entry.mode === "immX") {
      return this.flagX ? operand[0] : (operand[0] | (operand[1] << 8));
    }
    return null;
  }
  valueSizeFor(entry) {
    const m = entry.mnemonic;
    if (["LDX", "LDY", "CPX", "CPY", "STX", "STY"].includes(m)) return this.indexSize();
    if (["INX", "INY", "DEX", "DEY"].includes(m)) return this.indexSize();
    return this.accumulatorSize();
  }
  compare(register, value, size) {
    const mask = size === 1 ? 0xff : 0xffff;
    const result = (register - value) & mask;
    this.setFlag(FLAG.C, (register & mask) >= (value & mask));
    this.setNZ(result, size);
    return result;
  }
  adc(value, size) {
    const a = this.getA();
    const carry = this.flagC ? 1 : 0;
    if (this.flagD) return this.adcDecimal(a, value, carry, size);
    const mask = size === 1 ? 0xff : 0xffff;
    const sign = size === 1 ? 0x80 : 0x8000;
    const sum = a + value + carry;
    const result = sum & mask;
    this.setFlag(FLAG.C, sum > mask);
    this.setFlag(FLAG.V, ((a ^ result) & (value ^ result) & sign) !== 0);
    this.setA(result);
    this.setNZ(result, size);
    return result;
  }
  adcDecimal(a, value, carry, size) {
    if (size === 2) {
      const lo = this.adcDecimalByte(a & 0xff, value & 0xff, carry);
      const hi = this.adcDecimalByte((a >> 8) & 0xff, (value >> 8) & 0xff, lo.carry);
      const result = lo.result | (hi.result << 8);
      this.setFlag(FLAG.C, hi.carry !== 0);
      this.setFlag(FLAG.V, false);
      this.setA(result);
      this.setNZ(result, 2);
      return result;
    }
    const computed = this.adcDecimalByte(a, value, carry);
    this.setFlag(FLAG.C, computed.carry !== 0);
    this.setFlag(FLAG.V, false);
    this.setA(computed.result);
    this.setNZ(computed.result, 1);
    return computed.result;
  }
  adcDecimalByte(a, value, carry) {
    let sum = bcdToBinary(a) + bcdToBinary(value) + carry;
    let carryOut = 0;
    if (sum > 99) {
      sum -= 100;
      carryOut = 1;
    }
    return { result: binaryToBcd(sum), carry: carryOut };
  }
  sbc(value, size) {
    const a = this.getA();
    const borrow = this.flagC ? 0 : 1;
    if (this.flagD) return this.sbcDecimal(a, value, borrow, size);
    const mask = size === 1 ? 0xff : 0xffff;
    const sign = size === 1 ? 0x80 : 0x8000;
    const diff = a - value - borrow;
    const result = diff & mask;
    this.setFlag(FLAG.C, diff >= 0);
    this.setFlag(FLAG.V, ((a ^ value) & (a ^ result) & sign) !== 0);
    this.setA(result);
    this.setNZ(result, size);
    return result;
  }
  sbcDecimal(a, value, borrow, size) {
    if (size === 2) {
      const lo = this.sbcDecimalByte(a & 0xff, value & 0xff, borrow);
      const hi = this.sbcDecimalByte((a >> 8) & 0xff, (value >> 8) & 0xff, lo.borrow);
      const result = lo.result | (hi.result << 8);
      this.setFlag(FLAG.C, hi.borrow === 0);
      this.setFlag(FLAG.V, false);
      this.setA(result);
      this.setNZ(result, 2);
      return result;
    }
    const computed = this.sbcDecimalByte(a, value, borrow);
    this.setFlag(FLAG.C, computed.borrow === 0);
    this.setFlag(FLAG.V, false);
    this.setA(computed.result);
    this.setNZ(computed.result, 1);
    return computed.result;
  }
  sbcDecimalByte(a, value, borrow) {
    let diff = bcdToBinary(a) - bcdToBinary(value) - borrow;
    let borrowOut = 0;
    if (diff < 0) {
      diff += 100;
      borrowOut = 1;
    }
    return { result: binaryToBcd(diff), borrow: borrowOut };
  }
  shiftValue(mnemonic, value, size) {
    const mask = size === 1 ? 0xff : 0xffff;
    const sign = size === 1 ? 0x80 : 0x8000;
    let result;
    if (mnemonic === "ASL") {
      this.setFlag(FLAG.C, (value & sign) !== 0);
      result = (value << 1) & mask;
    } else if (mnemonic === "LSR") {
      this.setFlag(FLAG.C, (value & 1) !== 0);
      result = (value >> 1) & mask;
    } else if (mnemonic === "ROL") {
      const oldCarry = this.flagC ? 1 : 0;
      this.setFlag(FLAG.C, (value & sign) !== 0);
      result = ((value << 1) | oldCarry) & mask;
    } else {
      const oldCarry = this.flagC ? sign : 0;
      this.setFlag(FLAG.C, (value & 1) !== 0);
      result = ((value >> 1) | oldCarry) & mask;
    }
    this.setNZ(result, size);
    return result;
  }
  branchCondition(mnemonic) {
    switch (mnemonic) {
      case "BPL": return !this.flagN;
      case "BMI": return this.flagN;
      case "BVC": return !this.flagV;
      case "BVS": return this.flagV;
      case "BCC": return !this.flagC;
      case "BCS": return this.flagC;
      case "BNE": return !this.flagZ;
      case "BEQ": return this.flagZ;
      case "BRA": return true;
      case "BRL": return true;
      default: return false;
    }
  }
  applyStatus(value) {
    this.p = value & 0xff;
    if (this.emulation) this.p |= FLAG.M | FLAG.X;
    if (this.flagX) {
      this.x &= 0xff;
      this.y &= 0xff;
    }
  }
  step() {
    if (this.stopped) return 0;
    const interruptCycles = this.serviceInterrupts();
    if (interruptCycles > 0) {
      this.cycles += interruptCycles;
      return interruptCycles;
    }
    if (this.waiting) {
      this.cycles += 1;
      return 1;
    }
    const instructionPc = this.pc;
    const instructionBank = this.pbr;
    const opcode = this.fetch8();
    const entry = opcodeInfo(opcode);
    const size = operandSize(entry.mode, { m: this.flagM, x: this.flagX });
    const operand = [];
    for (let i = 0; i < size; i++) operand.push(this.fetch8());
    const resolved = this.resolveAddress(entry, operand);
    const address = resolved.address;
    let cycles = entry.cycles + resolved.extraCycles;
    const valueSize = this.valueSizeFor(entry);
    const immediate = this.operandValue(entry, operand, address);
    const readValue = () => immediate !== null ? immediate : this.readMem(address, valueSize);
    const mnemonic = entry.mnemonic;
    if (!this.flagM && ["LDA", "ADC", "SBC", "AND", "ORA", "EOR", "CMP", "BIT"].includes(mnemonic)) cycles += 1;
    if (!this.flagX && ["LDX", "LDY", "CPX", "CPY"].includes(mnemonic)) cycles += 1;
    switch (mnemonic) {
      case "LDA":
        this.setA(readValue());
        this.setNZ(this.getA(), valueSize);
        break;
      case "LDX":
        this.setX(readValue());
        this.setNZ(this.x, valueSize);
        break;
      case "LDY":
        this.setY(readValue());
        this.setNZ(this.y, valueSize);
        break;
      case "STA":
        this.writeMem(address, this.getA(), valueSize);
        break;
      case "STX":
        this.writeMem(address, this.x, valueSize);
        break;
      case "STY":
        this.writeMem(address, this.y, valueSize);
        break;
      case "STZ":
        this.writeMem(address, 0, valueSize);
        break;
      case "TAX":
        this.setX(this.flagX ? this.a & 0xff : this.a);
        this.setNZ(this.x, this.indexSize());
        break;
      case "TAY":
        this.setY(this.flagX ? this.a & 0xff : this.a);
        this.setNZ(this.y, this.indexSize());
        break;
      case "TXA":
        this.setA(this.x);
        this.setNZ(this.getA(), this.accumulatorSize());
        break;
      case "TYA":
        this.setA(this.y);
        this.setNZ(this.getA(), this.accumulatorSize());
        break;
      case "TSX":
        this.setX(this.s);
        this.setNZ(this.x, this.indexSize());
        break;
      case "TXS":
        this.s = this.emulation ? 0x0100 | (this.x & 0xff) : this.x & 0xffff;
        break;
      case "TXY":
        this.setY(this.x);
        this.setNZ(this.y, this.indexSize());
        break;
      case "TYX":
        this.setX(this.y);
        this.setNZ(this.x, this.indexSize());
        break;
      case "TCD":
        this.d = this.a & 0xffff;
        this.setNZ(this.d, 2);
        break;
      case "TDC":
        this.a = this.d & 0xffff;
        this.setNZ(this.flagM ? this.a & 0xff : this.a, this.accumulatorSize());
        break;
      case "TCS":
        this.s = this.emulation ? 0x0100 | (this.a & 0xff) : this.a & 0xffff;
        break;
      case "TSC":
        this.a = this.s & 0xffff;
        this.setNZ(this.flagM ? this.a & 0xff : this.a, this.accumulatorSize());
        break;
      case "XBA":
        this.a = ((this.a & 0xff) << 8) | ((this.a >> 8) & 0xff);
        this.setNZ(this.a & 0xff, 1);
        break;
      case "AND":
        this.setA(this.getA() & readValue());
        this.setNZ(this.getA(), valueSize);
        break;
      case "ORA":
        this.setA(this.getA() | readValue());
        this.setNZ(this.getA(), valueSize);
        break;
      case "EOR":
        this.setA(this.getA() ^ readValue());
        this.setNZ(this.getA(), valueSize);
        break;
      case "ADC":
        this.adc(readValue(), valueSize);
        break;
      case "SBC":
        this.sbc(readValue(), valueSize);
        break;
      case "CMP":
        this.compare(this.getA(), readValue(), valueSize);
        break;
      case "CPX":
        this.compare(this.x, readValue(), valueSize);
        break;
      case "CPY":
        this.compare(this.y, readValue(), valueSize);
        break;
      case "BIT": {
        const value = readValue();
        this.setFlag(FLAG.Z, (this.getA() & value) === 0);
        if (entry.mode !== "immM") {
          const sign = valueSize === 1 ? 0x80 : 0x8000;
          const overflowBit = valueSize === 1 ? 0x40 : 0x4000;
          this.setFlag(FLAG.N, (value & sign) !== 0);
          this.setFlag(FLAG.V, (value & overflowBit) !== 0);
        }
        break;
      }
      case "INC":
        if (entry.mode === "acc") {
          this.setA(this.getA() + 1);
          this.setNZ(this.getA(), valueSize);
        } else {
          const result = (readValue() + 1) & (valueSize === 1 ? 0xff : 0xffff);
          this.writeMem(address, result, valueSize);
          this.setNZ(result, valueSize);
        }
        break;
      case "DEC":
        if (entry.mode === "acc") {
          this.setA(this.getA() - 1);
          this.setNZ(this.getA(), valueSize);
        } else {
          const result = (readValue() - 1) & (valueSize === 1 ? 0xff : 0xffff);
          this.writeMem(address, result, valueSize);
          this.setNZ(result, valueSize);
        }
        break;
      case "INX":
        this.setX(this.x + 1);
        this.setNZ(this.x, valueSize);
        break;
      case "INY":
        this.setY(this.y + 1);
        this.setNZ(this.y, valueSize);
        break;
      case "DEX":
        this.setX(this.x - 1);
        this.setNZ(this.x, valueSize);
        break;
      case "DEY":
        this.setY(this.y - 1);
        this.setNZ(this.y, valueSize);
        break;
      case "ASL":
      case "LSR":
      case "ROL":
      case "ROR":
        if (entry.mode === "acc") {
          const result = this.shiftValue(mnemonic, this.getA(), valueSize);
          this.setA(result);
        } else {
          const result = this.shiftValue(mnemonic, readValue(), valueSize);
          this.writeMem(address, result, valueSize);
        }
        break;
      case "TSB": {
        const value = readValue();
        this.setFlag(FLAG.Z, (this.getA() & value) === 0);
        this.writeMem(address, value | this.getA(), valueSize);
        break;
      }
      case "TRB": {
        const value = readValue();
        this.setFlag(FLAG.Z, (this.getA() & value) === 0);
        this.writeMem(address, value & ~this.getA(), valueSize);
        break;
      }
      case "BPL":
      case "BMI":
      case "BVC":
      case "BVS":
      case "BCC":
      case "BCS":
      case "BNE":
      case "BEQ":
      case "BRA": {
        if (this.branchCondition(mnemonic)) {
          const oldPc = this.pc;
          this.pc = (this.pc + s8(operand[0])) & 0xffff;
          cycles += 1;
          if ((oldPc & 0xff00) !== (this.pc & 0xff00)) cycles += 1;
        }
        break;
      }
      case "BRL":
        this.pc = (this.pc + s16(operand[0] | (operand[1] << 8))) & 0xffff;
        break;
      case "JMP":
        this.pbr = (address >> 16) & 0xff;
        this.pc = address & 0xffff;
        break;
      case "JSR":
        this.push16((this.pc - 1) & 0xffff);
        this.pc = address & 0xffff;
        break;
      case "JSL":
        this.push8(this.pbr);
        this.push16((this.pc - 1) & 0xffff);
        this.pbr = (address >> 16) & 0xff;
        this.pc = address & 0xffff;
        break;
      case "RTS":
        this.pc = (this.pull16() + 1) & 0xffff;
        break;
      case "RTL":
        this.pc = (this.pull16() + 1) & 0xffff;
        this.pbr = this.pull8();
        break;
      case "RTI":
        this.applyStatus(this.pull8());
        this.pc = this.pull16();
        if (!this.emulation) this.pbr = this.pull8();
        break;
      case "BRK":
        cycles += this.interrupt(0xffe6, 0xfffe, true) - 7;
        break;
      case "COP":
        cycles += this.interrupt(0xffe4, 0xfff4, true) - 7;
        break;
      case "PHA":
        if (this.flagM) this.push8(this.a & 0xff);
        else this.push16(this.a);
        break;
      case "PHX":
        if (this.flagX) this.push8(this.x & 0xff);
        else this.push16(this.x);
        break;
      case "PHY":
        if (this.flagX) this.push8(this.y & 0xff);
        else this.push16(this.y);
        break;
      case "PLA": {
        const value = this.flagM ? this.pull8() : this.pull16();
        this.setA(value);
        this.setNZ(this.getA(), this.accumulatorSize());
        break;
      }
      case "PLX": {
        const value = this.flagX ? this.pull8() : this.pull16();
        this.setX(value);
        this.setNZ(this.x, this.indexSize());
        break;
      }
      case "PLY": {
        const value = this.flagX ? this.pull8() : this.pull16();
        this.setY(value);
        this.setNZ(this.y, this.indexSize());
        break;
      }
      case "PHP":
        this.push8(this.emulation ? this.p | 0x30 : this.p);
        break;
      case "PLP":
        this.applyStatus(this.pull8());
        break;
      case "PHB":
        this.push8(this.dbr);
        break;
      case "PLB":
        this.dbr = this.pull8();
        this.setNZ(this.dbr, 1);
        break;
      case "PHD":
        this.push16(this.d);
        break;
      case "PLD":
        this.d = this.pull16();
        this.setNZ(this.d, 2);
        break;
      case "PHK":
        this.push8(this.pbr);
        break;
      case "PEA":
        this.push16(immediate);
        break;
      case "PEI": {
        const pointer = (this.d + operand[0]) & 0xffff;
        this.push16(this.read16Bank0(pointer));
        break;
      }
      case "PER": {
        const target = (this.pc + s16(operand[0] | (operand[1] << 8))) & 0xffff;
        this.push16(target);
        break;
      }
      case "CLC":
        this.setFlag(FLAG.C, false);
        break;
      case "SEC":
        this.setFlag(FLAG.C, true);
        break;
      case "CLI":
        this.setFlag(FLAG.I, false);
        break;
      case "SEI":
        this.setFlag(FLAG.I, true);
        break;
      case "CLD":
        this.setFlag(FLAG.D, false);
        break;
      case "SED":
        this.setFlag(FLAG.D, true);
        break;
      case "CLV":
        this.setFlag(FLAG.V, false);
        break;
      case "REP":
        this.applyStatus(this.p & ~operand[0]);
        break;
      case "SEP":
        this.applyStatus(this.p | operand[0]);
        break;
      case "XCE": {
        const oldCarry = this.flagC;
        this.setFlag(FLAG.C, this.emulation);
        this.emulation = oldCarry;
        if (this.emulation) {
          this.p |= FLAG.M | FLAG.X;
          this.s = 0x0100 | (this.s & 0xff);
          this.x &= 0xff;
          this.y &= 0xff;
        }
        break;
      }
      case "MVN":
      case "MVP": {
        const destBank = operand[0];
        const srcBank = operand[1];
        this.dbr = destBank;
        let count = (this.a & 0xffff) + 1;
        const direction = mnemonic === "MVN" ? 1 : -1;
        cycles = 7 * count;
        while (count > 0) {
          const value = this.read8(srcBank, this.x);
          this.write8(destBank, this.y, value);
          this.x = (this.x + direction) & 0xffff;
          this.y = (this.y + direction) & 0xffff;
          this.a = (this.a - 1) & 0xffff;
          count--;
        }
        if (this.flagX) {
          this.x &= 0xff;
          this.y &= 0xff;
        }
        break;
      }
      case "WAI":
        this.waiting = true;
        break;
      case "STP":
        this.stopped = true;
        break;
      case "NOP":
      case "WDM":
        break;
      default:
        throw new Error(`unimplemented mnemonic ${mnemonic}`);
    }
    this.cycles += cycles;
    this.instructions++;
    this.lastInstruction = {
      bank: instructionBank,
      pc: instructionPc,
      opcode,
      mnemonic,
      mode: entry.mode,
      operand: [...operand],
      cycles,
      address,
    };
    if (this.traceEnabled) {
      this.trace.push({ ...this.lastInstruction, a: this.a, x: this.x, y: this.y, s: this.s, p: this.p });
      if (this.trace.length > 10000) this.trace.shift();
    }
    return cycles;
  }
  runInstructions(count) {
    let total = 0;
    for (let i = 0; i < count; i++) {
      const used = this.step();
      total += used;
      if (this.stopped) break;
    }
    return total;
  }
  runCycles(maxCycles) {
    let total = 0;
    while (total < maxCycles && !this.stopped) total += this.step();
    return total;
  }
  runUntilPc(targetPc, maxInstructions = 100000) {
    let executed = 0;
    while (this.pc !== targetPc && executed < maxInstructions && !this.stopped) {
      this.step();
      executed++;
    }
    return executed;
  }
  statusString() {
    const flags = [
      this.flagN ? "N" : "n",
      this.flagV ? "V" : "v",
      this.flagM ? "M" : "m",
      this.flagX ? "X" : "x",
      this.flagD ? "D" : "d",
      this.flagI ? "I" : "i",
      this.flagZ ? "Z" : "z",
      this.flagC ? "C" : "c",
    ].join("");
    return `A=${hex(this.a, 4)} X=${hex(this.x, 4)} Y=${hex(this.y, 4)} S=${hex(this.s, 4)} D=${hex(this.d, 4)} DBR=${hex(this.dbr)} PBR=${hex(this.pbr)} PC=${hex(this.pc, 4)} P=${flags} E=${this.emulation ? 1 : 0}`;
  }
  snapshot() {
    return {
      a: this.a,
      x: this.x,
      y: this.y,
      s: this.s,
      d: this.d,
      dbr: this.dbr,
      pbr: this.pbr,
      pc: this.pc,
      p: this.p,
      emulation: this.emulation,
      cycles: this.cycles,
      instructions: this.instructions,
      waiting: this.waiting,
      stopped: this.stopped,
      nmiPending: this.nmiPending,
      irqPending: this.irqPending,
    };
  }
  restore(state) {
    this.a = state.a & 0xffff;
    this.x = state.x & 0xffff;
    this.y = state.y & 0xffff;
    this.s = state.s & 0xffff;
    this.d = state.d & 0xffff;
    this.dbr = state.dbr & 0xff;
    this.pbr = state.pbr & 0xff;
    this.pc = state.pc & 0xffff;
    this.p = state.p & 0xff;
    this.emulation = Boolean(state.emulation);
    this.cycles = state.cycles;
    this.instructions = state.instructions;
    this.waiting = Boolean(state.waiting);
    this.stopped = Boolean(state.stopped);
    this.nmiPending = Boolean(state.nmiPending);
    this.irqPending = Boolean(state.irqPending);
  }
}
export { u16 };
