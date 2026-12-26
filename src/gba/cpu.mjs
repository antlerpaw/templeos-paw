import { execThumb, signExtend, thumbShift, addWithCarry } from "./thumb.mjs";
export const CPU_MODE = {
  USR: 0x10,
  FIQ: 0x11,
  IRQ: 0x12,
  SVC: 0x13,
  ABT: 0x17,
  UND: 0x1b,
  SYS: 0x1f,
};
export const FLAG_BIT = {
  N: 31,
  Z: 30,
  C: 29,
  V: 28,
  Q: 27,
  I: 7,
  F: 6,
  T: 5,
};
export function rotateRight(value, amount) {
  const amt = amount & 31;
  const input = value >>> 0;
  if (amt === 0) return input;
  return ((input >>> amt) | (input << (32 - amt))) >>> 0;
}
export function countLeadingZeros(value) {
  const input = value >>> 0;
  if (input === 0) return 32;
  let count = 0;
  let mask = 0x80000000;
  while ((input & mask) === 0) {
    count++;
    mask >>>= 1;
  }
  return count;
}
export class Cpu {
  constructor(bus) {
    this.bus = bus;
    this.regs = new Uint32Array(16);
    this.cpsr = 0x0000001f;
    this.spsr = 0;
    this.banked = new Map();
    this.onSwi = null;
    this.onBreakpoint = null;
    this.onUndefined = null;
    this.halted = false;
    this.stopped = false;
    this.cycles = 0;
    this.instructions = 0;
    this.undefinedCount = 0;
    this.lastBreakpoint = null;
    this.irqLine = false;
    this.fiqLine = false;
    this.reset();
  }
  reset() {
    this.regs.fill(0);
    this.banked.clear();
    for (const mode of [0x10, 0x11, 0x12, 0x13, 0x17, 0x1b, 0x1f]) {
      this.banked.set(mode, {
        r8: 0,
        r9: 0,
        r10: 0,
        r11: 0,
        r12: 0,
        sp: 0,
        lr: 0,
        spsr: 0,
      });
    }
    this.cpsr = 0x000000d3;
    this.spsr = 0;
    this.regs[13] = 0x03007f00;
    this.regs[14] = 0;
    this.regs[15] = 0x08000000;
    this.halted = false;
    this.stopped = false;
    this.cycles = 0;
    this.instructions = 0;
    this.undefinedCount = 0;
    this.syncBankFromRegs();
  }
  mode() {
    return this.cpsr & 0x1f;
  }
  flag(name) {
    const bit = FLAG_BIT[name];
    return (this.cpsr >>> bit) & 1;
  }
  setFlag(name, value) {
    const bit = FLAG_BIT[name];
    if (value) {
      this.cpsr = (this.cpsr | (1 << bit)) >>> 0;
    } else {
      this.cpsr = (this.cpsr & ~(1 << bit)) >>> 0;
    }
  }
  isThumb() {
    return this.flag("T") === 1;
  }
  setNZ(value) {
    const result = value >>> 0;
    this.setFlag("N", (result >>> 31) & 1);
    this.setFlag("Z", result === 0 ? 1 : 0);
  }
  setNZC(value, carry) {
    this.setNZ(value);
    this.setFlag("C", carry);
  }
  conditionPassed(cond) {
    const n = this.flag("N");
    const z = this.flag("Z");
    const c = this.flag("C");
    const v = this.flag("V");
    if (cond === 0) return z === 1;
    if (cond === 1) return z === 0;
    if (cond === 2) return c === 1;
    if (cond === 3) return c === 0;
    if (cond === 4) return n === 1;
    if (cond === 5) return n === 0;
    if (cond === 6) return v === 1;
    if (cond === 7) return v === 0;
    if (cond === 8) return c === 1 && z === 0;
    if (cond === 9) return c === 0 || z === 1;
    if (cond === 10) return n === v;
    if (cond === 11) return n !== v;
    if (cond === 12) return z === 0 && n === v;
    if (cond === 13) return z === 1 || n !== v;
    if (cond === 14) return true;
    return false;
  }
  syncBankFromRegs() {
    const bank = this.banked.get(this.mode());
    if (!bank) return;
    bank.r8 = this.regs[8];
    bank.r9 = this.regs[9];
    bank.r10 = this.regs[10];
    bank.r11 = this.regs[11];
    bank.r12 = this.regs[12];
    bank.sp = this.regs[13];
    bank.lr = this.regs[14];
    bank.spsr = this.spsr;
  }
  loadBankToRegs(mode) {
    const bank = this.banked.get(mode);
    if (!bank) return;
    if (mode === CPU_MODE.FIQ || this.mode() === CPU_MODE.FIQ) {
      this.regs[8] = bank.r8;
      this.regs[9] = bank.r9;
      this.regs[10] = bank.r10;
      this.regs[11] = bank.r11;
      this.regs[12] = bank.r12;
    }
    this.regs[13] = bank.sp;
    this.regs[14] = bank.lr;
    this.spsr = bank.spsr;
  }
  switchMode(newMode) {
    const oldMode = this.mode();
    const target = newMode & 0x1f;
    if (oldMode === target) return;
    const oldBank = this.banked.get(oldMode);
    if (oldBank) {
      oldBank.r8 = this.regs[8];
      oldBank.r9 = this.regs[9];
      oldBank.r10 = this.regs[10];
      oldBank.r11 = this.regs[11];
      oldBank.r12 = this.regs[12];
      oldBank.sp = this.regs[13];
      oldBank.lr = this.regs[14];
      oldBank.spsr = this.spsr;
    }
    if (oldMode === CPU_MODE.USR || oldMode === CPU_MODE.SYS) {
      const shared = oldMode === CPU_MODE.USR ? CPU_MODE.SYS : CPU_MODE.USR;
      const sharedBank = this.banked.get(shared);
      if (sharedBank && oldBank) {
        sharedBank.sp = oldBank.sp;
        sharedBank.lr = oldBank.lr;
      }
    }
    this.cpsr = ((this.cpsr & ~0x1f) | target) >>> 0;
    const newBank = this.banked.get(target);
    if (!newBank) return;
    if (target === CPU_MODE.FIQ || oldMode === CPU_MODE.FIQ) {
      this.regs[8] = newBank.r8;
      this.regs[9] = newBank.r9;
      this.regs[10] = newBank.r10;
      this.regs[11] = newBank.r11;
      this.regs[12] = newBank.r12;
    }
    this.regs[13] = newBank.sp;
    this.regs[14] = newBank.lr;
    this.spsr = newBank.spsr;
  }
  setCpsr(value, mask = 0xffffffff) {
    const oldMode = this.mode();
    const next = ((this.cpsr & ~mask) | (value & mask)) >>> 0;
    const newMode = next & 0x1f;
    if (newMode !== oldMode && (mask & 0x1f) !== 0) {
      this.switchMode(newMode);
      this.cpsr = ((next & ~0x1f) | newMode) >>> 0;
    } else {
      this.cpsr = next;
    }
  }
  branchTo(address, thumb = null) {
    const target = address >>> 0;
    if (thumb !== null) {
      this.setFlag("T", thumb ? 1 : 0);
    }
    if (this.isThumb()) {
      this.regs[15] = target & ~1;
    } else {
      this.regs[15] = target & ~3;
    }
  }
  readPcForOperand() {
    if (this.isThumb()) return (this.regs[15] + 2) >>> 0;
    return (this.regs[15] + 4) >>> 0;
  }
  regValue(index) {
    if (index === 15) return this.readPcForOperand();
    return this.regs[index] >>> 0;
  }
  writeReg(index, value) {
    if (index === 15) {
      const thumb = (value & 1) !== 0;
      if (this.isThumb() || thumb) {
        this.setFlag("T", thumb ? 1 : 0);
      }
      this.branchTo(value & ~1, this.isThumb());
      return;
    }
    this.regs[index] = value >>> 0;
  }
  enterException(mode, vector, returnAddress, maskIrq = true, maskFiq = false) {
    const savedCpsr = this.cpsr;
    this.switchMode(mode);
    this.spsr = savedCpsr;
    const bank = this.banked.get(mode);
    if (bank) bank.spsr = savedCpsr;
    this.setFlag("T", 0);
    if (maskIrq) this.setFlag("I", 1);
    if (maskFiq) this.setFlag("F", 1);
    this.regs[14] = returnAddress >>> 0;
    this.regs[15] = vector >>> 0;
    this.halted = false;
  }
  raiseIrq() {
    if (this.flag("I")) return false;
    const returnAddress = this.isThumb() ? this.regs[15] : this.regs[15];
    this.enterException(CPU_MODE.IRQ, 0x00000018, returnAddress + (this.isThumb() ? 0 : 0), true, false);
    this.regs[14] = (returnAddress + 4) >>> 0;
    return true;
  }
  raiseFiq() {
    if (this.flag("F")) return false;
    const returnAddress = this.regs[15];
    this.enterException(CPU_MODE.FIQ, 0x0000001c, returnAddress + 4, true, true);
    return true;
  }
  handleSwi(number, pc) {
    if (this.onSwi) {
      const handled = this.onSwi(number, this, pc);
      if (handled) return true;
    }
    const returnAddress = this.isThumb() ? (pc + 2) >>> 0 : (pc + 4) >>> 0;
    this.enterException(CPU_MODE.SVC, 0x00000008, returnAddress, true, false);
    return false;
  }
  barrelShift(value, type, amount, isRegisterShift) {
    if (isRegisterShift) {
      const amt = amount & 0xff;
      if (amt === 0) return { result: value >>> 0, carry: this.flag("C") };
      return thumbShift(this, type, value, amt);
    }
    if (type === 0) {
      if (amount === 0) return { result: value >>> 0, carry: this.flag("C") };
      return thumbShift(this, 0, value, amount);
    }
    if (type === 1) {
      const amt = amount === 0 ? 32 : amount;
      return thumbShift(this, 1, value, amt);
    }
    if (type === 2) {
      const amt = amount === 0 ? 32 : amount;
      return thumbShift(this, 2, value, amt);
    }
    if (amount === 0) {
      return thumbShift(this, 3, value, 0);
    }
    return thumbShift(this, 3, value, amount);
  }
  step() {
    if (this.stopped) {
      this.cycles += 1;
      return 1;
    }
    if (this.halted) {
      this.cycles += 1;
      return 1;
    }
    let cycles;
    if (this.isThumb()) {
      const pc = this.regs[15] >>> 0;
      const instr = this.bus.read16(pc);
      this.bus.openBusValue = instr | (instr << 16);
      cycles = execThumb(this, instr);
    } else {
      cycles = this.execArm();
    }
    this.cycles += cycles;
    this.instructions++;
    return cycles;
  }
  execArm() {
    const pc = this.regs[15] >>> 0;
    const instr = this.bus.read32(pc) >>> 0;
    this.bus.openBusValue = instr;
    this.regs[15] = (pc + 4) >>> 0;
    const cond = instr >>> 28;
    if (cond === 15) {
      return this.execArmUnconditional(instr, pc);
    }
    if (!this.conditionPassed(cond)) {
      return 1;
    }
    if ((instr & 0x0ffffff0) === 0x012fff10) {
      const rm = instr & 15;
      const target = this.regValue(rm);
      const thumb = (target & 1) !== 0;
      this.setFlag("T", thumb ? 1 : 0);
      this.branchTo(target & ~1, thumb);
      return 3;
    }
    if ((instr & 0x0ffffff0) === 0x012fff30) {
      const rm = instr & 15;
      const target = this.regValue(rm);
      this.regs[14] = (pc + 4) >>> 0;
      const thumb = (target & 1) !== 0;
      this.setFlag("T", thumb ? 1 : 0);
      this.branchTo(target & ~1, thumb);
      return 3;
    }
    if ((instr & 0x0ff000f0) === 0x01600010) {
      const rd = (instr >>> 12) & 15;
      const rm = instr & 15;
      const result = countLeadingZeros(this.regValue(rm));
      if (rd === 15) {
        this.branchTo(result, false);
      } else {
        this.regs[rd] = result;
      }
      return 1;
    }
    if ((instr & 0x0ff000f0) === 0x01200070) {
      const imm = ((instr >>> 4) & 0xfff0) | (instr & 15);
      this.lastBreakpoint = imm;
      if (this.onBreakpoint) this.onBreakpoint(imm, pc);
      return 1;
    }
    const topBits = (instr >>> 25) & 7;
    if (topBits === 5) {
      return this.execArmBranch(instr, pc);
    }
    if (topBits === 7) {
      if ((instr >>> 24) & 1) {
        const number = (instr >>> 16) & 0xff;
        this.handleSwi(number, pc);
        return 3;
      }
      this.undefinedCount++;
      if (this.onUndefined) this.onUndefined(instr, pc);
      this.enterException(CPU_MODE.UND, 0x00000004, pc + 4, true, false);
      return 3;
    }
    if (topBits === 4) {
      return this.execArmBlockTransfer(instr, pc);
    }
    if (topBits === 2 || topBits === 3) {
      if (topBits === 3 && ((instr >>> 4) & 1)) {
        this.undefinedCount++;
        return 1;
      }
      return this.execArmLoadStore(instr, pc);
    }
    if ((instr & 0x0f900000) === 0x01000000 && ((instr >>> 16) & 0x3f) === 0x0f) {
      return this.execArmMrs(instr);
    }
    if ((instr & 0x0db00000) === 0x01200000 && ((instr & 0x00000ff0) === 0)) {
      return this.execArmMsr(instr);
    }
    if ((instr & 0x0db00000) === 0x03200000) {
      return this.execArmMsr(instr);
    }
    if ((instr & 0x0fc000f0) === 0x00000090) {
      return this.execArmMultiply(instr);
    }
    if ((instr & 0x0f8000f0) === 0x00800090) {
      return this.execArmMultiplyLong(instr);
    }
    if ((instr & 0x0fb000f0) === 0x01000090) {
      return this.execArmSwap(instr);
    }
    if ((instr & 0x0e000090) === 0x00000090 && ((instr >>> 5) & 3) !== 0) {
      return this.execArmHalfwordTransfer(instr, pc);
    }
    if (topBits === 0 || topBits === 1) {
      return this.execArmDataProcessing(instr, pc);
    }
    this.undefinedCount++;
    return 1;
  }
  execArmUnconditional(instr, pc) {
    if ((instr & 0x0e000000) === 0x0a000000) {
      const link = (instr >>> 24) & 1;
      const hBit = (instr >>> 24) & 1;
      const offset = signExtend(instr & 0x00ffffff, 24) * 4;
      if (link) this.regs[14] = (pc + 4) >>> 0;
      const target = (pc + 8 + offset + (hBit ? 2 : 0)) >>> 0;
      this.setFlag("T", 1);
      this.branchTo(target & ~1, true);
      return 3;
    }
    this.undefinedCount++;
    return 1;
  }
  execArmBranch(instr, pc) {
    const link = (instr >>> 24) & 1;
    const offset = signExtend(instr & 0x00ffffff, 24) * 4;
    if (link) {
      this.regs[14] = (pc + 4) >>> 0;
    }
    const target = (pc + 8 + offset) >>> 0;
    this.branchTo(target, false);
    return 3;
  }
  execArmMrs(instr) {
    const useSpsr = (instr >>> 22) & 1;
    const rd = (instr >>> 12) & 15;
    const value = useSpsr ? this.spsr : this.cpsr;
    if (rd === 15) {
      this.branchTo(value, false);
    } else {
      this.regs[rd] = value >>> 0;
    }
    return 1;
  }
  execArmMsr(instr) {
    const useSpsr = (instr >>> 22) & 1;
    const isImm = (instr >>> 25) & 1;
    const fieldMask = (instr >>> 16) & 15;
    let operand;
    if (isImm) {
      const imm8 = instr & 0xff;
      const rotate = ((instr >>> 8) & 15) * 2;
      operand = rotateRight(imm8, rotate);
    } else {
      operand = this.regValue(instr & 15);
    }
    let mask = 0;
    if (fieldMask & 1) mask |= 0x000000ff;
    if (fieldMask & 2) mask |= 0x0000ff00;
    if (fieldMask & 4) mask |= 0x00ff0000;
    if (fieldMask & 8) mask |= 0xff000000;
    if (this.mode() === CPU_MODE.USR) {
      mask &= 0xff000000;
    }
    if (useSpsr) {
      this.spsr = ((this.spsr & ~mask) | (operand & mask)) >>> 0;
    } else {
      this.setCpsr(operand, mask);
    }
    return 1;
  }
  operand2(instr) {
    const isImm = (instr >>> 25) & 1;
    if (isImm) {
      const imm8 = instr & 0xff;
      const rotate = ((instr >>> 8) & 15) * 2;
      const result = rotateRight(imm8, rotate);
      const carry = rotate === 0 ? this.flag("C") : (result >>> 31) & 1;
      return { result, carry, extraCycles: 0 };
    }
    const rm = instr & 15;
    const shiftType = (instr >>> 5) & 3;
    const byRegister = (instr >>> 4) & 1;
    let amount;
    let extraCycles = 0;
    if (byRegister) {
      const rs = (instr >>> 8) & 15;
      amount = this.regValue(rs) & 0xff;
      extraCycles = 1;
    } else {
      amount = (instr >>> 7) & 31;
    }
    const value = this.regValue(rm);
    const shifted = this.barrelShift(value, shiftType, amount, byRegister === 1);
    return { result: shifted.result, carry: shifted.carry, extraCycles };
  }
  execArmDataProcessing(instr, pc) {
    const opcode = (instr >>> 21) & 15;
    const setFlags = (instr >>> 20) & 1;
    const rn = (instr >>> 16) & 15;
    const rd = (instr >>> 12) & 15;
    const a = this.regValue(rn);
    const op2 = this.operand2(instr);
    const b = op2.result;
    let result = 0;
    let carry = op2.carry;
    let overflow = this.flag("V");
    let writeResult = true;
    if (opcode === 0) result = (a & b) >>> 0;
    if (opcode === 1) result = (a ^ b) >>> 0;
    if (opcode === 2) {
      const info = addWithCarry(this, a, ~b, 1);
      result = info.result;
      carry = info.carry;
      overflow = info.overflow;
    }
    if (opcode === 3) {
      const info = addWithCarry(this, b, ~a, 1);
      result = info.result;
      carry = info.carry;
      overflow = info.overflow;
    }
    if (opcode === 4) {
      const info = addWithCarry(this, a, b, 0);
      result = info.result;
      carry = info.carry;
      overflow = info.overflow;
    }
    if (opcode === 5) {
      const info = addWithCarry(this, a, b, this.flag("C"));
      result = info.result;
      carry = info.carry;
      overflow = info.overflow;
    }
    if (opcode === 6) {
      const info = addWithCarry(this, a, ~b, this.flag("C"));
      result = info.result;
      carry = info.carry;
      overflow = info.overflow;
    }
    if (opcode === 7) {
      const info = addWithCarry(this, b, ~a, this.flag("C"));
      result = info.result;
      carry = info.carry;
      overflow = info.overflow;
    }
    if (opcode === 8) {
      result = (a & b) >>> 0;
      writeResult = false;
    }
    if (opcode === 9) {
      result = (a ^ b) >>> 0;
      writeResult = false;
    }
    if (opcode === 10) {
      const info = addWithCarry(this, a, ~b, 1);
      result = info.result;
      carry = info.carry;
      overflow = info.overflow;
      writeResult = false;
    }
    if (opcode === 11) {
      const info = addWithCarry(this, a, b, 0);
      result = info.result;
      carry = info.carry;
      overflow = info.overflow;
      writeResult = false;
    }
    if (opcode === 12) result = (a | b) >>> 0;
    if (opcode === 13) result = b >>> 0;
    if (opcode === 14) result = (a & ~b) >>> 0;
    if (opcode === 15) result = (~b) >>> 0;
    const isTestOpcode = opcode >= 8 && opcode <= 11;
    if ((setFlags || isTestOpcode) && rd !== 15) {
      this.setNZ(result);
      this.setFlag("C", carry);
      if (opcode >= 2 && opcode <= 7) this.setFlag("V", overflow);
      if (opcode === 10 || opcode === 11) this.setFlag("V", overflow);
    }
    if (writeResult) {
      if (rd === 15) {
        if (setFlags) {
          const restored = this.spsr;
          this.setCpsr(restored, 0xffffffff);
          this.branchTo(result & ~1, this.isThumb());
        } else {
          this.branchTo(result & ~3, false);
        }
        return 3 + op2.extraCycles;
      }
      this.regs[rd] = result >>> 0;
    }
    return 1 + op2.extraCycles;
  }
  execArmMultiply(instr) {
    const accumulate = (instr >>> 21) & 1;
    const setFlags = (instr >>> 20) & 1;
    const rd = (instr >>> 16) & 15;
    const rn = (instr >>> 12) & 15;
    const rs = (instr >>> 8) & 15;
    const rm = instr & 15;
    let result = Math.imul(this.regValue(rm) | 0, this.regValue(rs) | 0) >>> 0;
    if (accumulate) {
      result = (result + this.regValue(rn)) >>> 0;
    }
    this.regs[rd] = result;
    if (setFlags) {
      this.setNZ(result);
    }
    return 2;
  }
  execArmMultiplyLong(instr) {
    const signed = (instr >>> 22) & 1;
    const accumulate = (instr >>> 21) & 1;
    const setFlags = (instr >>> 20) & 1;
    const rdHi = (instr >>> 16) & 15;
    const rdLo = (instr >>> 12) & 15;
    const rs = (instr >>> 8) & 15;
    const rm = instr & 15;
    let a;
    let b;
    if (signed) {
      a = BigInt(this.regValue(rm) | 0);
      b = BigInt(this.regValue(rs) | 0);
    } else {
      a = BigInt(this.regValue(rm) >>> 0);
      b = BigInt(this.regValue(rs) >>> 0);
    }
    let product = a * b;
    if (accumulate) {
      const existing = (BigInt(this.regs[rdHi] >>> 0) << 32n) | BigInt(this.regs[rdLo] >>> 0);
      const existingSigned = signed && (this.regs[rdHi] & 0x80000000) ? existing - (1n << 64n) : existing;
      product += existingSigned;
    }
    const masked = product & ((1n << 64n) - 1n);
    this.regs[rdLo] = Number(masked & 0xffffffffn) >>> 0;
    this.regs[rdHi] = Number((masked >> 32n) & 0xffffffffn) >>> 0;
    if (setFlags) {
      this.setFlag("N", (this.regs[rdHi] >>> 31) & 1);
      this.setFlag("Z", masked === 0n ? 1 : 0);
    }
    return 3;
  }
  execArmSwap(instr) {
    const isByte = (instr >>> 22) & 1;
    const rn = (instr >>> 16) & 15;
    const rd = (instr >>> 12) & 15;
    const rm = instr & 15;
    const address = this.regValue(rn);
    const storeValue = this.regValue(rm);
    if (isByte) {
      const old = this.bus.read8(address);
      this.bus.write8(address, storeValue & 0xff);
      this.regs[rd] = old;
    } else {
      const aligned = address & ~3;
      let old = this.bus.read32(aligned);
      const rotate = (address & 3) * 8;
      if (rotate) old = rotateRight(old, rotate);
      this.bus.write32(aligned, storeValue);
      this.regs[rd] = old >>> 0;
    }
    return 3;
  }
  loadWordRotated(address) {
    const aligned = address & ~3;
    let value = this.bus.read32(aligned);
    const rotate = (address & 3) * 8;
    if (rotate) value = rotateRight(value, rotate);
    return value >>> 0;
  }
  execArmLoadStore(instr, pc) {
    const isRegOffset = (instr >>> 25) & 1;
    const pre = (instr >>> 24) & 1;
    const up = (instr >>> 23) & 1;
    const isByte = (instr >>> 22) & 1;
    const writebackBit = (instr >>> 21) & 1;
    const isLoad = (instr >>> 20) & 1;
    const rn = (instr >>> 16) & 15;
    const rd = (instr >>> 12) & 15;
    let offset;
    if (isRegOffset) {
      const rm = instr & 15;
      const shiftType = (instr >>> 5) & 3;
      const amount = (instr >>> 7) & 31;
      const shifted = this.barrelShift(this.regValue(rm), shiftType, amount, false);
      offset = shifted.result;
    } else {
      offset = instr & 0xfff;
    }
    const base = this.regValue(rn);
    const signedOffset = up ? offset : -offset;
    const address = pre ? (base + signedOffset) >>> 0 : base >>> 0;
    const writebackAddress = (base + signedOffset) >>> 0;
    const doWriteback = !pre || writebackBit;
    if (isLoad) {
      let value;
      if (isByte) {
        value = this.bus.read8(address);
      } else {
        value = this.loadWordRotated(address);
      }
      if (doWriteback && rn !== rd) {
        this.regs[rn] = writebackAddress;
      }
      if (rd === 15) {
        const thumb = (value & 1) !== 0;
        this.setFlag("T", thumb ? 1 : 0);
        this.branchTo(value & ~1, thumb);
        return 5;
      }
      this.regs[rd] = value >>> 0;
      return 3;
    }
    let storeValue = rd === 15 ? (pc + 12) >>> 0 : this.regs[rd];
    if (isByte) {
      this.bus.write8(address, storeValue & 0xff);
    } else {
      this.bus.write32(address & ~3, storeValue);
    }
    if (doWriteback) {
      this.regs[rn] = writebackAddress;
    }
    return 2;
  }
  execArmHalfwordTransfer(instr, pc) {
    const pre = (instr >>> 24) & 1;
    const up = (instr >>> 23) & 1;
    const immOffset = (instr >>> 22) & 1;
    const writebackBit = (instr >>> 21) & 1;
    const isLoad = (instr >>> 20) & 1;
    const rn = (instr >>> 16) & 15;
    const rd = (instr >>> 12) & 15;
    const type = (instr >>> 5) & 3;
    let offset;
    if (immOffset) {
      offset = ((instr >>> 4) & 0xf0) | (instr & 15);
    } else {
      offset = this.regValue(instr & 15);
    }
    const base = this.regValue(rn);
    const signedOffset = up ? offset : -offset;
    const address = pre ? (base + signedOffset) >>> 0 : base >>> 0;
    const writebackAddress = (base + signedOffset) >>> 0;
    const doWriteback = !pre || writebackBit;
    if (type === 0) {
      this.undefinedCount++;
      return 1;
    }
    if (!isLoad && type === 2) {
      const lo = this.regs[rd];
      const hi = rd + 1 <= 15 ? this.regs[rd + 1] : 0;
      this.bus.write32(address & ~3, lo);
      this.bus.write32((address & ~3) + 4, hi);
      if (doWriteback) this.regs[rn] = writebackAddress;
      return 2;
    }
    if (!isLoad && type === 3) {
      this.bus.write32(address & ~3, this.regs[rd]);
      this.bus.write32((address & ~3) + 4, rd + 1 <= 15 ? this.regs[rd + 1] : 0);
      if (doWriteback) this.regs[rn] = writebackAddress;
      return 2;
    }
    if (!isLoad) {
      this.bus.write16(address & ~1, this.regs[rd] & 0xffff);
      if (doWriteback) this.regs[rn] = writebackAddress;
      return 2;
    }
    let value = 0;
    if (type === 1) {
      const half = this.bus.read16(address & ~1);
      value = address & 1 ? rotateRight(half, 8) : half;
    }
    if (type === 2) {
      const byte = this.bus.read8(address);
      value = signExtend(byte, 8) >>> 0;
    }
    if (type === 3) {
      if (address & 1) {
        const byte = this.bus.read8(address);
        value = signExtend(byte, 8) >>> 0;
      } else {
        const half = this.bus.read16(address);
        value = signExtend(half, 16) >>> 0;
      }
    }
    if (doWriteback && rn !== rd) this.regs[rn] = writebackAddress;
    if (rd === 15) {
      this.branchTo(value & ~1, (value & 1) !== 0);
      return 5;
    }
    this.regs[rd] = value >>> 0;
    return 3;
  }
  execArmBlockTransfer(instr, pc) {
    const pre = (instr >>> 24) & 1;
    const up = (instr >>> 23) & 1;
    const psrBit = (instr >>> 22) & 1;
    const writebackBit = (instr >>> 21) & 1;
    const isLoad = (instr >>> 20) & 1;
    const rn = (instr >>> 16) & 15;
    const list = instr & 0xffff;
    const base = this.regValue(rn);
    let count = 0;
    for (let i = 0; i < 16; i++) {
      if (list & (1 << i)) count++;
    }
    let effectiveList = list;
    let effectiveCount = count;
    if (list === 0) {
      effectiveList = 1 << 15;
      effectiveCount = 1;
    }
    let start;
    if (up) {
      start = pre ? (base + 4) >>> 0 : base >>> 0;
    } else {
      start = pre ? (base - effectiveCount * 4) >>> 0 : (base - (effectiveCount - 1) * 4) >>> 0;
    }
    let address = start;
    const useUserBank = psrBit && !(isLoad && (list & 0x8000));
    const savedMode = this.mode();
    if (useUserBank && savedMode !== CPU_MODE.USR && savedMode !== CPU_MODE.SYS) {
      this.syncBankFromRegs();
      const userBank = this.banked.get(CPU_MODE.USR);
      const currentSp = this.regs[13];
      const currentLr = this.regs[14];
      if (userBank) {
        this.regs[13] = userBank.sp;
        this.regs[14] = userBank.lr;
      }
      for (let i = 0; i < 16; i++) {
        if (!(effectiveList & (1 << i))) continue;
        if (isLoad) {
          this.regs[i] = this.bus.read32(address);
        } else {
          this.bus.write32(address, i === 15 ? (pc + 12) >>> 0 : this.regs[i]);
        }
        address = (address + 4) >>> 0;
      }
      if (userBank) {
        userBank.sp = this.regs[13];
        userBank.lr = this.regs[14];
      }
      this.regs[13] = currentSp;
      this.regs[14] = currentLr;
    } else {
      for (let i = 0; i < 16; i++) {
        if (!(effectiveList & (1 << i))) continue;
        if (isLoad) {
          const value = this.bus.read32(address);
          if (i === 15) {
            if (psrBit) {
              const restored = this.spsr;
              this.setCpsr(restored, 0xffffffff);
            }
            const thumb = (value & 1) !== 0;
            this.setFlag("T", thumb ? 1 : 0);
            this.branchTo(value & ~1, thumb);
          } else {
            this.regs[i] = value;
          }
        } else {
          const value = i === 15 ? (pc + 12) >>> 0 : this.regs[i];
          this.bus.write32(address, value);
        }
        address = (address + 4) >>> 0;
      }
    }
    if (writebackBit) {
      const writebackValue = up ? (base + effectiveCount * 4) >>> 0 : (base - effectiveCount * 4) >>> 0;
      if (!isLoad || !(effectiveList & (1 << rn))) {
        this.regs[rn] = writebackValue;
      }
    }
    return 1 + effectiveCount + (isLoad ? 1 : 0);
  }
  snapshot() {
    this.syncBankFromRegs();
    const banks = {};
    for (const [mode, bank] of this.banked.entries()) {
      banks[mode] = { ...bank };
    }
    return {
      regs: Array.from(this.regs),
      cpsr: this.cpsr,
      spsr: this.spsr,
      banks,
      cycles: this.cycles,
      instructions: this.instructions,
      halted: this.halted,
      stopped: this.stopped,
    };
  }
  restore(snapshot) {
    if (!snapshot) return false;
    this.regs.set(snapshot.regs.slice(0, 16));
    this.cpsr = snapshot.cpsr >>> 0;
    this.spsr = snapshot.spsr >>> 0;
    this.cycles = snapshot.cycles || 0;
    this.instructions = snapshot.instructions || 0;
    this.halted = !!snapshot.halted;
    this.stopped = !!snapshot.stopped;
    if (snapshot.banks) {
      for (const key of Object.keys(snapshot.banks)) {
        this.banked.set(Number(key), { ...snapshot.banks[key] });
      }
    }
    return true;
  }
  describe() {
    const names = ["r0", "r1", "r2", "r3", "r4", "r5", "r6", "r7", "r8", "r9", "r10", "r11", "r12", "sp", "lr", "pc"];
    const parts = [];
    for (let i = 0; i < 16; i++) {
      parts.push(names[i] + "=0x" + this.regs[i].toString(16).padStart(8, "0"));
    }
    parts.push("cpsr=0x" + this.cpsr.toString(16).padStart(8, "0"));
    return parts.join(" ");
  }
}
