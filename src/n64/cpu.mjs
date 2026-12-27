import {
  u32, s32, u64, s64, signExtend16, signExtend8,
  signExtend32To64, zeroExtend32To64, clamp,
  countLeadingZeros32, countLeadingOnes32,
  countLeadingZeros64, countLeadingOnes64,
} from "./util.mjs";
import {
  Cop0, MipsException,
  EXC_SYS, EXC_BP, EXC_RI, EXC_CPU, EXC_OV, EXC_TR,
  EXC_ADEL, EXC_ADES, EXC_INT, STATUS_FR, STATUS_CU1,
} from "./cop0.mjs";
import { Fpu } from "./fpu.mjs";
export const REG_NAMES = [
  "zero", "at", "v0", "v1", "a0", "a1", "a2", "a3",
  "t0", "t1", "t2", "t3", "t4", "t5", "t6", "t7",
  "s0", "s1", "s2", "s3", "s4", "s5", "s6", "s7",
  "t8", "t9", "k0", "k1", "gp", "sp", "fp", "ra",
];
export class Cpu {
  constructor(bus) {
    this.bus = bus;
    this.regs = new Array(32).fill(0n);
    this.hi = 0n;
    this.lo = 0n;
    this.pc = 0xbfc00000;
    this.nextPc = 0xbfc00004;
    this.inDelaySlot = false;
    this.llBit = false;
    this.cop0 = new Cop0();
    this.fpu = new Fpu();
    this.cycles = 0;
    this.instructions = 0;
    this.halted = false;
    this.lastException = null;
    this.traceEnabled = false;
    this.trace = [];
  }
  reset(entry = 0xbfc00000) {
    this.regs.fill(0n);
    this.hi = 0n;
    this.lo = 0n;
    this.pc = u32(entry);
    this.nextPc = u32(entry + 4);
    this.inDelaySlot = false;
    this.llBit = false;
    this.cop0.reset();
    this.fpu.reset();
    this.cycles = 0;
    this.instructions = 0;
    this.halted = false;
    this.lastException = null;
    this.trace.length = 0;
    this.regs[29] = 0xffffffffa4001ff0n;
  }
  getReg(index) {
    if (index === 0) {
      return 0n;
    }
    return this.regs[index & 31];
  }
  setReg(index, value) {
    if (index === 0) {
      return;
    }
    this.regs[index & 31] = u64(value);
  }
  getReg32(index) {
    return Number(this.getReg(index) & 0xffffffffn) >>> 0;
  }
  setReg32(index, value) {
    this.setReg(index, signExtend32To64(value));
  }
  setReg32Zero(index, value) {
    this.setReg(index, zeroExtend32To64(value));
  }
  translate(vaddr, write, fetch = false) {
    return this.cop0.translate(vaddr, write, fetch);
  }
  fetch32(vaddr) {
    if (vaddr & 3) {
      throw new MipsException(EXC_ADEL, vaddr);
    }
    const physical = this.translate(vaddr, false, true);
    return this.bus.read32(physical);
  }
  load8(vaddr) {
    const physical = this.translate(vaddr, false);
    return this.bus.read8(physical);
  }
  load16(vaddr) {
    if (vaddr & 1) {
      throw new MipsException(EXC_ADEL, vaddr);
    }
    const physical = this.translate(vaddr, false);
    return this.bus.read16(physical);
  }
  load32(vaddr) {
    if (vaddr & 3) {
      throw new MipsException(EXC_ADEL, vaddr);
    }
    const physical = this.translate(vaddr, false);
    return this.bus.read32(physical);
  }
  load64(vaddr) {
    if (vaddr & 7) {
      throw new MipsException(EXC_ADEL, vaddr);
    }
    const physical = this.translate(vaddr, false);
    return this.bus.read64(physical);
  }
  store8(vaddr, value) {
    const physical = this.translate(vaddr, true);
    this.bus.write8(physical, value);
  }
  store16(vaddr, value) {
    if (vaddr & 1) {
      throw new MipsException(EXC_ADES, vaddr);
    }
    const physical = this.translate(vaddr, true);
    this.bus.write16(physical, value);
  }
  store32(vaddr, value) {
    if (vaddr & 3) {
      throw new MipsException(EXC_ADES, vaddr);
    }
    const physical = this.translate(vaddr, true);
    this.bus.write32(physical, value);
  }
  store64(vaddr, value) {
    if (vaddr & 7) {
      throw new MipsException(EXC_ADES, vaddr);
    }
    const physical = this.translate(vaddr, true);
    this.bus.write64(physical, value);
  }
  branchTo(target, likely = false, taken = true) {
    if (taken) {
      this.nextPc = u32(target);
      this.branchTaken = true;
    } else if (likely) {
      this.pc = u32(this.pc + 4);
      this.nextPc = u32(this.pc + 4);
      this.skipDelaySlot = true;
    }
  }
  checkOverflow32(a, b, result) {
    const sa = s32(a);
    const sb = s32(b);
    const sr = s32(result);
    if (sa >= 0 && sb >= 0 && sr < 0) {
      throw new MipsException(EXC_OV);
    }
    if (sa < 0 && sb < 0 && sr >= 0) {
      throw new MipsException(EXC_OV);
    }
  }
  checkOverflowSub32(a, b, result) {
    const sa = s32(a);
    const sb = s32(b);
    const sr = s32(result);
    if (sa >= 0 && sb < 0 && sr < 0) {
      throw new MipsException(EXC_OV);
    }
    if (sa < 0 && sb >= 0 && sr >= 0) {
      throw new MipsException(EXC_OV);
    }
  }
  step() {
    if (this.halted) {
      return { halted: true, pc: this.pc };
    }
    const currentPc = this.pc;
    const wasDelaySlot = this.inDelaySlot;
    this.branchTaken = false;
    this.skipDelaySlot = false;
    try {
      if (this.cop0.interruptsEnabled() && this.cop0.pendingInterrupts()) {
        throw new MipsException(EXC_INT);
      }
      const instruction = this.fetch32(currentPc);
      this.pc = this.nextPc;
      this.nextPc = u32(this.pc + 4);
      this.inDelaySlot = false;
      this.execute(instruction, currentPc);
      if (this.branchTaken) {
        this.inDelaySlot = true;
      }
      this.instructions += 1;
      this.cycles += 1;
      this.cop0.tickCount(1);
      this.regs[0] = 0n;
      if (this.traceEnabled) {
        this.trace.push({ pc: currentPc, instruction });
        if (this.trace.length > 1024) {
          this.trace.shift();
        }
      }
      return { pc: currentPc, instruction, nextPc: this.pc };
    } catch (err) {
      if (err instanceof MipsException) {
        this.lastException = err;
        const vector = this.cop0.enterException(
          err.code, currentPc, wasDelaySlot, err.badVaddr, err.coprocessor,
        );
        this.pc = vector;
        this.nextPc = u32(vector + 4);
        this.inDelaySlot = false;
        this.instructions += 1;
        this.cycles += 1;
        return { pc: currentPc, exception: err.code, vector };
      }
      throw err;
    }
  }
  run(maxSteps) {
    let executed = 0;
    while (executed < maxSteps && !this.halted) {
      this.step();
      executed += 1;
    }
    return executed;
  }
  execute(instruction, pc) {
    const opcode = instruction >>> 26;
    const rs = (instruction >>> 21) & 31;
    const rt = (instruction >>> 16) & 31;
    const rd = (instruction >>> 11) & 31;
    const sa = (instruction >>> 6) & 31;
    const funct = instruction & 63;
    const imm = instruction & 0xffff;
    const simm = signExtend16(imm);
    switch (opcode) {
      case 0x00:
        this.executeSpecial(rs, rt, rd, sa, funct, pc);
        return;
      case 0x01:
        this.executeRegimm(rs, rt, simm, pc);
        return;
      case 0x02: {
        const target = (pc & 0xf0000000) | ((instruction & 0x3ffffff) << 2);
        this.branchTo(target);
        return;
      }
      case 0x03: {
        const target = (pc & 0xf0000000) | ((instruction & 0x3ffffff) << 2);
        this.setReg(31, BigInt(u32(pc + 8)));
        this.branchTo(target);
        return;
      }
      case 0x04:
        this.branchTo(pc + 4 + (simm << 2), false, this.getReg(rs) === this.getReg(rt));
        return;
      case 0x05:
        this.branchTo(pc + 4 + (simm << 2), false, this.getReg(rs) !== this.getReg(rt));
        return;
      case 0x06:
        this.branchTo(pc + 4 + (simm << 2), false, s64(this.getReg(rs)) <= 0n);
        return;
      case 0x07:
        this.branchTo(pc + 4 + (simm << 2), false, s64(this.getReg(rs)) > 0n);
        return;
      case 0x08: {
        const a = this.getReg32(rs);
        const result = u32(a + simm);
        this.checkOverflow32(a, simm, result);
        this.setReg32(rt, result);
        return;
      }
      case 0x09:
        this.setReg32(rt, u32(this.getReg32(rs) + simm));
        return;
      case 0x0a: {
        const a = s64(this.getReg(rs));
        const result = a < BigInt(simm) ? 1n : 0n;
        this.setReg(rt, result);
        return;
      }
      case 0x0b: {
        const a = this.getReg(rs);
        const b = u64(BigInt(simm));
        this.setReg(rt, a < b ? 1n : 0n);
        return;
      }
      case 0x0c:
        this.setReg(rt, this.getReg(rs) & BigInt(imm));
        return;
      case 0x0d:
        this.setReg(rt, this.getReg(rs) | BigInt(imm));
        return;
      case 0x0e:
        this.setReg(rt, this.getReg(rs) ^ BigInt(imm));
        return;
      case 0x0f:
        this.setReg32(rt, imm << 16);
        return;
      case 0x10:
        this.executeCop0(rs, rt, rd, funct);
        return;
      case 0x11:
        this.executeCop1(instruction, rs, rt, rd, sa, funct);
        return;
      case 0x12:
        throw new MipsException(EXC_CPU, 0, 2);
      case 0x13:
        throw new MipsException(EXC_CPU, 0, 3);
      case 0x14:
        this.branchTo(pc + 4 + (simm << 2), true, this.getReg(rs) === this.getReg(rt));
        return;
      case 0x15:
        this.branchTo(pc + 4 + (simm << 2), true, this.getReg(rs) !== this.getReg(rt));
        return;
      case 0x16:
        this.branchTo(pc + 4 + (simm << 2), true, s64(this.getReg(rs)) <= 0n);
        return;
      case 0x17:
        this.branchTo(pc + 4 + (simm << 2), true, s64(this.getReg(rs)) > 0n);
        return;
      case 0x18: {
        const a = this.getReg(rs);
        const result = u64(a + BigInt(simm));
        this.setReg(rt, result);
        return;
      }
      case 0x19:
        this.setReg(rt, u64(this.getReg(rs) + BigInt(simm)));
        return;
      case 0x1a: {
        const address = u32(this.getReg32(rs) + simm);
        const value = this.load64(address & ~7);
        const shift = (address & 7) * 8;
        const mask = shift === 0 ? MASK_ALL : (MASK_ALL << BigInt(shift)) & MASK_ALL;
        const kept = this.getReg(rt) & ~mask;
        const loaded = (value << BigInt(shift)) & mask;
        this.setReg(rt, kept | loaded);
        return;
      }
      case 0x1b: {
        const address = u32(this.getReg32(rs) + simm);
        const value = this.load64(address & ~7);
        const shift = (7 - (address & 7)) * 8;
        const mask = (1n << BigInt(shift + 8)) - 1n;
        const kept = this.getReg(rt) & ~mask;
        const loaded = (value >> BigInt(shift)) & mask;
        this.setReg(rt, kept | loaded);
        return;
      }
      case 0x1c:
        this.executeSpecial2(rs, rt, rd, sa, funct);
        return;
      case 0x1f:
        this.executeSpecial3(rs, rt, rd, sa, funct);
        return;
      case 0x20: {
        const address = u32(this.getReg32(rs) + simm);
        this.setReg(rt, BigInt(signExtend8(this.load8(address))));
        return;
      }
      case 0x21: {
        const address = u32(this.getReg32(rs) + simm);
        this.setReg(rt, BigInt(signExtend16(this.load16(address))));
        return;
      }
      case 0x22: {
        const address = u32(this.getReg32(rs) + simm);
        const word = this.load32(address & ~3);
        const shift = (address & 3) * 8;
        const mask = shift === 0 ? 0xffffffff : u32(0xffffffff << shift);
        const old = this.getReg32(rt);
        const merged = u32((old & ~mask) | ((word << shift) & mask));
        this.setReg32(rt, merged);
        return;
      }
      case 0x23: {
        const address = u32(this.getReg32(rs) + simm);
        this.setReg32(rt, this.load32(address));
        return;
      }
      case 0x24: {
        const address = u32(this.getReg32(rs) + simm);
        this.setReg(rt, BigInt(this.load8(address)));
        return;
      }
      case 0x25: {
        const address = u32(this.getReg32(rs) + simm);
        this.setReg(rt, BigInt(this.load16(address)));
        return;
      }
      case 0x26: {
        const address = u32(this.getReg32(rs) + simm);
        const word = this.load32(address & ~3);
        const shift = (3 - (address & 3)) * 8;
        const mask = u32(0xffffffff >>> shift);
        const old = this.getReg32(rt);
        const merged = u32((old & ~mask) | ((word >>> shift) & mask));
        this.setReg32(rt, merged);
        return;
      }
      case 0x27: {
        const address = u32(this.getReg32(rs) + simm);
        this.setReg32Zero(rt, this.load32(address));
        return;
      }
      case 0x28: {
        const address = u32(this.getReg32(rs) + simm);
        this.store8(address, Number(this.getReg(rt) & 0xffn));
        return;
      }
      case 0x29: {
        const address = u32(this.getReg32(rs) + simm);
        this.store16(address, Number(this.getReg(rt) & 0xffffn));
        return;
      }
      case 0x2a: {
        const address = u32(this.getReg32(rs) + simm);
        const word = this.load32(address & ~3);
        const shift = (address & 3) * 8;
        const mask = shift === 0 ? 0xffffffff : (1 << (32 - shift)) - 1;
        const value = this.getReg32(rt);
        const merged = u32((word & ~mask) | ((value >>> shift) & mask));
        this.store32(address & ~3, merged);
        return;
      }
      case 0x2b: {
        const address = u32(this.getReg32(rs) + simm);
        this.store32(address, this.getReg32(rt));
        return;
      }
      case 0x2c: {
        const address = u32(this.getReg32(rs) + simm);
        const value = this.load64(address & ~7);
        const shift = (address & 7) * 8;
        const mask = shift === 0 ? MASK_ALL : MASK_ALL >> BigInt(shift);
        const reg = this.getReg(rt);
        const merged = (value & ~mask) | ((reg >> BigInt(shift)) & mask);
        this.store64(address & ~7, merged);
        return;
      }
      case 0x2d: {
        const address = u32(this.getReg32(rs) + simm);
        const value = this.load64(address & ~7);
        const shift = (7 - (address & 7)) * 8;
        const mask = (1n << BigInt(shift + 8)) - 1n;
        const reg = this.getReg(rt);
        const merged = (value & ~mask) | ((reg << BigInt(shift)) & mask);
        this.store64(address & ~7, merged);
        return;
      }
      case 0x2e: {
        const address = u32(this.getReg32(rs) + simm);
        const word = this.load32(address & ~3);
        const shift = (3 - (address & 3)) * 8;
        const mask = u32(0xffffffff >>> (24 - shift));
        const value = this.getReg32(rt);
        const merged = u32((word & ~mask) | ((value << shift) & mask));
        this.store32(address & ~3, merged);
        return;
      }
      case 0x2f:
        return;
      case 0x30: {
        const address = u32(this.getReg32(rs) + simm);
        this.setReg32(rt, this.load32(address));
        this.llBit = true;
        return;
      }
      case 0x31: {
        this.requireFpu();
        const address = u32(this.getReg32(rs) + simm);
        this.fpu.setSingleBits(rt, this.load32(address));
        return;
      }
      case 0x34: {
        const address = u32(this.getReg32(rs) + simm);
        this.setReg(rt, this.load64(address));
        this.llBit = true;
        return;
      }
      case 0x35: {
        this.requireFpu();
        const address = u32(this.getReg32(rs) + simm);
        this.fpu.setDoubleBits(rt, this.load64(address));
        return;
      }
      case 0x37:
        this.setReg(rt, this.load64(u32(this.getReg32(rs) + simm)));
        return;
      case 0x38: {
        const address = u32(this.getReg32(rs) + simm);
        if (this.llBit) {
          this.store32(address, this.getReg32(rt));
          this.setReg(rt, 1n);
        } else {
          this.setReg(rt, 0n);
        }
        this.llBit = false;
        return;
      }
      case 0x39: {
        this.requireFpu();
        const address = u32(this.getReg32(rs) + simm);
        this.store32(address, this.fpu.getSingleBits(rt));
        return;
      }
      case 0x3c: {
        const address = u32(this.getReg32(rs) + simm);
        if (this.llBit) {
          this.store64(address, this.getReg(rt));
          this.setReg(rt, 1n);
        } else {
          this.setReg(rt, 0n);
        }
        this.llBit = false;
        return;
      }
      case 0x3d: {
        this.requireFpu();
        const address = u32(this.getReg32(rs) + simm);
        this.store64(address, this.fpu.getDoubleBits(rt));
        return;
      }
      case 0x3f:
        this.store64(u32(this.getReg32(rs) + simm), this.getReg(rt));
        return;
      default:
        throw new MipsException(EXC_RI);
    }
  }
  requireFpu() {
    const status = this.cop0.status();
    if ((status & STATUS_CU1) === 0) {
      throw new MipsException(EXC_CPU, 0, 1);
    }
    this.fpu.setFrMode((status & STATUS_FR) !== 0);
  }
  executeRegimm(rs, rt, simm, pc) {
    const value = s64(this.getReg(rs));
    const target = pc + 4 + (simm << 2);
    switch (rt) {
      case 0x00:
        this.branchTo(target, false, value < 0n);
        return;
      case 0x01:
        this.branchTo(target, false, value >= 0n);
        return;
      case 0x02:
        this.branchTo(target, true, value < 0n);
        return;
      case 0x03:
        this.branchTo(target, true, value >= 0n);
        return;
      case 0x08:
        if (value >= BigInt(simm)) {
          throw new MipsException(EXC_TR);
        }
        return;
      case 0x09:
        if (this.getReg(rs) >= u64(BigInt(simm))) {
          throw new MipsException(EXC_TR);
        }
        return;
      case 0x0a:
        if (value < BigInt(simm)) {
          throw new MipsException(EXC_TR);
        }
        return;
      case 0x0b:
        if (this.getReg(rs) < u64(BigInt(simm))) {
          throw new MipsException(EXC_TR);
        }
        return;
      case 0x0c:
        if (value === BigInt(simm)) {
          throw new MipsException(EXC_TR);
        }
        return;
      case 0x0e:
        if (value !== BigInt(simm)) {
          throw new MipsException(EXC_TR);
        }
        return;
      case 0x10:
        this.setReg(31, BigInt(u32(pc + 8)));
        this.branchTo(target, false, value < 0n);
        return;
      case 0x11:
        this.setReg(31, BigInt(u32(pc + 8)));
        this.branchTo(target, false, value >= 0n);
        return;
      case 0x12:
        this.setReg(31, BigInt(u32(pc + 8)));
        this.branchTo(target, true, value < 0n);
        return;
      case 0x13:
        this.setReg(31, BigInt(u32(pc + 8)));
        this.branchTo(target, true, value >= 0n);
        return;
      default:
        throw new MipsException(EXC_RI);
    }
  }
  executeSpecial(rs, rt, rd, sa, funct, pc) {
    const a = this.getReg(rs);
    const b = this.getReg(rt);
    const a32 = this.getReg32(rs);
    const b32 = this.getReg32(rt);
    switch (funct) {
      case 0x00:
        this.setReg32(rd, b32 << sa);
        return;
      case 0x02:
        if (rs === 1) {
          const amount = sa;
          const rotated = (b32 >>> amount) | (b32 << ((32 - amount) & 31));
          this.setReg32(rd, amount === 0 ? b32 : rotated);
        } else {
          this.setReg32(rd, b32 >>> sa);
        }
        return;
      case 0x03:
        this.setReg32(rd, s32(b32) >> sa);
        return;
      case 0x04:
        this.setReg32(rd, b32 << (a32 & 31));
        return;
      case 0x06:
        if (sa === 1) {
          const amount = a32 & 31;
          const rotated = (b32 >>> amount) | (b32 << ((32 - amount) & 31));
          this.setReg32(rd, amount === 0 ? b32 : rotated);
        } else {
          this.setReg32(rd, b32 >>> (a32 & 31));
        }
        return;
      case 0x07:
        this.setReg32(rd, s32(b32) >> (a32 & 31));
        return;
      case 0x08:
        this.branchTo(a32);
        return;
      case 0x09:
        this.setReg(rd, BigInt(u32(pc + 8)));
        this.branchTo(a32);
        return;
      case 0x0a:
        if (b === 0n) {
          this.setReg(rd, a);
        }
        return;
      case 0x0b:
        if (b !== 0n) {
          this.setReg(rd, a);
        }
        return;
      case 0x0c:
        throw new MipsException(EXC_SYS);
      case 0x0d:
        throw new MipsException(EXC_BP);
      case 0x0f:
        return;
      case 0x10:
        this.setReg(rd, this.hi);
        return;
      case 0x11:
        this.hi = a;
        return;
      case 0x12:
        this.setReg(rd, this.lo);
        return;
      case 0x13:
        this.lo = a;
        return;
      case 0x14:
        this.setReg(rd, b << BigInt(a32 & 63));
        return;
      case 0x16:
        this.setReg(rd, b >> BigInt(a32 & 63));
        return;
      case 0x17:
        this.setReg(rd, u64(s64(b) >> BigInt(a32 & 63)));
        return;
      case 0x18: {
        const product = BigInt(s32(a32)) * BigInt(s32(b32));
        this.lo = signExtend32To64(Number(product & 0xffffffffn));
        this.hi = signExtend32To64(Number((product >> 32n) & 0xffffffffn));
        return;
      }
      case 0x19: {
        const product = BigInt(a32) * BigInt(b32);
        this.lo = signExtend32To64(Number(product & 0xffffffffn));
        this.hi = signExtend32To64(Number((product >> 32n) & 0xffffffffn));
        return;
      }
      case 0x1a: {
        const divisor = s32(b32);
        if (divisor === 0) {
          this.lo = s32(a32) < 0 ? 1n : MASK_ALL;
          this.hi = signExtend32To64(a32);
        } else if (a32 === 0x80000000 && divisor === -1) {
          this.lo = signExtend32To64(0x80000000);
          this.hi = 0n;
        } else {
          this.lo = BigInt(Math.trunc(s32(a32) / divisor));
          this.hi = BigInt(s32(a32) % divisor);
        }
        return;
      }
      case 0x1b: {
        if (b32 === 0) {
          this.lo = MASK_ALL;
          this.hi = signExtend32To64(a32);
        } else {
          this.lo = BigInt(Math.floor(a32 / b32));
          this.hi = BigInt(a32 % b32);
        }
        return;
      }
      case 0x1c: {
        const product = s64(a) * s64(b);
        this.lo = u64(product);
        this.hi = u64(product >> 64n);
        return;
      }
      case 0x1d: {
        const product = a * b;
        this.lo = u64(product);
        this.hi = u64(product >> 64n);
        return;
      }
      case 0x1e: {
        const divisor = s64(b);
        if (divisor === 0n) {
          this.lo = s64(a) < 0n ? 1n : MASK_ALL;
          this.hi = a;
        } else {
          this.lo = u64(s64(a) / divisor);
          this.hi = u64(s64(a) % divisor);
        }
        return;
      }
      case 0x1f: {
        if (b === 0n) {
          this.lo = MASK_ALL;
          this.hi = a;
        } else {
          this.lo = a / b;
          this.hi = a % b;
        }
        return;
      }
      case 0x20: {
        const result = u32(a32 + b32);
        this.checkOverflow32(a32, b32, result);
        this.setReg32(rd, result);
        return;
      }
      case 0x21:
        this.setReg32(rd, u32(a32 + b32));
        return;
      case 0x22: {
        const result = u32(a32 - b32);
        this.checkOverflowSub32(a32, b32, result);
        this.setReg32(rd, result);
        return;
      }
      case 0x23:
        this.setReg32(rd, u32(a32 - b32));
        return;
      case 0x24:
        this.setReg(rd, a & b);
        return;
      case 0x25:
        this.setReg(rd, a | b);
        return;
      case 0x26:
        this.setReg(rd, a ^ b);
        return;
      case 0x27:
        this.setReg(rd, ~(a | b));
        return;
      case 0x2a:
        this.setReg(rd, s64(a) < s64(b) ? 1n : 0n);
        return;
      case 0x2b:
        this.setReg(rd, a < b ? 1n : 0n);
        return;
      case 0x2c:
        this.setReg(rd, u64(a + b));
        return;
      case 0x2d:
        this.setReg(rd, u64(a + b));
        return;
      case 0x2e:
        this.setReg(rd, u64(a - b));
        return;
      case 0x2f:
        this.setReg(rd, u64(a - b));
        return;
      case 0x30:
        if (s64(a) >= s64(b)) {
          throw new MipsException(EXC_TR);
        }
        return;
      case 0x31:
        if (a >= b) {
          throw new MipsException(EXC_TR);
        }
        return;
      case 0x32:
        if (s64(a) < s64(b)) {
          throw new MipsException(EXC_TR);
        }
        return;
      case 0x33:
        if (a < b) {
          throw new MipsException(EXC_TR);
        }
        return;
      case 0x34:
        if (a === b) {
          throw new MipsException(EXC_TR);
        }
        return;
      case 0x36:
        if (a !== b) {
          throw new MipsException(EXC_TR);
        }
        return;
      case 0x38:
        this.setReg(rd, b << BigInt(sa));
        return;
      case 0x3a:
        this.setReg(rd, b >> BigInt(sa));
        return;
      case 0x3b:
        this.setReg(rd, u64(s64(b) >> BigInt(sa)));
        return;
      case 0x3c:
        this.setReg(rd, b << BigInt(sa + 32));
        return;
      case 0x3e:
        this.setReg(rd, b >> BigInt(sa + 32));
        return;
      case 0x3f:
        this.setReg(rd, u64(s64(b) >> BigInt(sa + 32)));
        return;
      default:
        throw new MipsException(EXC_RI);
    }
  }
  executeSpecial2(rs, rt, rd, sa, funct) {
    const a32 = this.getReg32(rs);
    const b32 = this.getReg32(rt);
    switch (funct) {
      case 0x00: {
        const product = BigInt(s32(a32)) * BigInt(s32(b32));
        const acc = (this.hi << 32n) | (this.lo & 0xffffffffn);
        const total = s64(acc) + product;
        this.lo = signExtend32To64(Number(total & 0xffffffffn));
        this.hi = signExtend32To64(Number((total >> 32n) & 0xffffffffn));
        return;
      }
      case 0x01: {
        const product = BigInt(a32) * BigInt(b32);
        const acc = (this.hi << 32n) | (this.lo & 0xffffffffn);
        const total = acc + product;
        this.lo = signExtend32To64(Number(total & 0xffffffffn));
        this.hi = signExtend32To64(Number((total >> 32n) & 0xffffffffn));
        return;
      }
      case 0x02:
        this.setReg32(rd, Math.imul(s32(a32), s32(b32)));
        return;
      case 0x04: {
        const product = BigInt(s32(a32)) * BigInt(s32(b32));
        const acc = (this.hi << 32n) | (this.lo & 0xffffffffn);
        const total = s64(acc) - product;
        this.lo = signExtend32To64(Number(total & 0xffffffffn));
        this.hi = signExtend32To64(Number((total >> 32n) & 0xffffffffn));
        return;
      }
      case 0x05: {
        const product = BigInt(a32) * BigInt(b32);
        const acc = (this.hi << 32n) | (this.lo & 0xffffffffn);
        const total = acc - product;
        this.lo = signExtend32To64(Number(total & 0xffffffffn));
        this.hi = signExtend32To64(Number((total >> 32n) & 0xffffffffn));
        return;
      }
      case 0x20:
        this.setReg32(rd, countLeadingZeros32(a32));
        return;
      case 0x21:
        this.setReg32(rd, countLeadingOnes32(a32));
        return;
      case 0x24:
        this.setReg(rd, BigInt(countLeadingZeros64(this.getReg(rs))));
        return;
      case 0x25:
        this.setReg(rd, BigInt(countLeadingOnes64(this.getReg(rs))));
        return;
      default:
        throw new MipsException(EXC_RI);
    }
  }
  executeSpecial3(rs, rt, rd, sa, funct) {
    const a = this.getReg(rs);
    switch (funct) {
      case 0x00: {
        const pos = sa;
        const size = rd + 1;
        const mask = size >= 32 ? 0xffffffff : (1 << size) - 1;
        const extracted = (this.getReg32(rs) >>> pos) & mask;
        this.setReg32(rt, extracted);
        return;
      }
      case 0x04: {
        const pos = sa;
        const msb = rd;
        const size = msb - pos + 1;
        if (size <= 0) {
          throw new MipsException(EXC_RI);
        }
        const mask = (((1 << size) - 1) << pos) >>> 0;
        const old = this.getReg32(rt);
        const inserted = (this.getReg32(rs) << pos) & mask;
        this.setReg32(rt, u32((old & ~mask) | inserted));
        return;
      }
      case 0x20:
        if (sa === 0x10) {
          const v = this.getReg32(rt);
          const swapped = ((v & 0xff) << 8) | ((v >>> 8) & 0xff);
          const high = ((v >>> 16) & 0xff) | ((v >>> 8) & 0xff00);
          this.setReg32(rd, (high << 16) | (swapped & 0xffff));
          return;
        }
        if (sa === 0x18) {
          const v = this.getReg32(rt);
          const extended = (v & 0x80) ? v | 0xffffff00 : v & 0xff;
          this.setReg32(rd, extended);
          return;
        }
        if (sa === 0x19) {
          const v = this.getReg32(rt);
          const extended = (v & 0x8000) ? v | 0xffff0000 : v & 0xffff;
          this.setReg32(rd, extended);
          return;
        }
        throw new MipsException(EXC_RI);
      default:
        throw new MipsException(EXC_RI);
    }
  }
  executeCop0(rs, rt, rd, funct) {
    if (rs === 0x00) {
      this.setReg(rt, this.cop0.read(rd));
      return;
    }
    if (rs === 0x01) {
      const value = this.cop0.read(rd);
      this.setReg(rt, value);
      return;
    }
    if (rs === 0x04) {
      this.cop0.write(rd, this.getReg(rt));
      return;
    }
    if (rs === 0x05) {
      this.cop0.write(rd, this.getReg(rt));
      return;
    }
    if (rs === 0x0b) {
      if (funct === 0x00) {
        const old = this.cop0.read(rd);
        this.cop0.write(rd, this.getReg(rt));
        this.setReg(rt, old);
        return;
      }
      throw new MipsException(EXC_RI);
    }
    if (rs === 0x10) {
      switch (funct) {
        case 0x01:
          this.cop0.tlbRead();
          return;
        case 0x02:
          this.cop0.tlbWriteIndexed();
          return;
        case 0x06:
          this.cop0.tlbWriteRandom();
          return;
        case 0x08:
          this.cop0.tlbProbe();
          return;
        case 0x18: {
          const target = this.cop0.eret();
          this.pc = target;
          this.nextPc = u32(target + 4);
          this.branchTaken = false;
          return;
        }
        case 0x1f:
          return;
        default:
          throw new MipsException(EXC_RI);
      }
    }
    if (rs === 0x08) {
      const taken = rt === 0 ? false : true;
      const target = this.pc + 0;
      void target;
      void taken;
      return;
    }
    throw new MipsException(EXC_RI);
  }
  executeCop1(instruction, rs, rt, rd, sa, funct) {
    this.requireFpu();
    const fpu = this.fpu;
    if (rs === 0x00) {
      this.setReg32(rt, fpu.getWord(rd));
      return;
    }
    if (rs === 0x01) {
      this.setReg(rt, fpu.getLong(rd));
      return;
    }
    if (rs === 0x02) {
      this.setReg32(rt, fpu.readControl(rd));
      return;
    }
    if (rs === 0x04) {
      fpu.setWord(rd, this.getReg32(rt));
      return;
    }
    if (rs === 0x05) {
      fpu.setLong(rd, this.getReg(rt));
      return;
    }
    if (rs === 0x06) {
      fpu.writeControl(rd, this.getReg32(rt));
      return;
    }
    if (rs === 0x08) {
      const simm = signExtend16(instruction & 0xffff);
      const pc = u32(this.pc - 4);
      const target = pc + 4 + (simm << 2);
      const condition = fpu.condition();
      if (rt === 0x00) {
        this.branchTo(target, false, !condition);
        return;
      }
      if (rt === 0x01) {
        this.branchTo(target, false, condition);
        return;
      }
      if (rt === 0x02) {
        this.branchTo(target, true, !condition);
        return;
      }
      if (rt === 0x03) {
        this.branchTo(target, true, condition);
        return;
      }
      throw new MipsException(EXC_RI);
    }
    const fd = sa;
    const fs = rd;
    const ft = rt;
    if (rs === 0x10) {
      this.executeFpSingle(fd, fs, ft, funct);
      return;
    }
    if (rs === 0x11) {
      this.executeFpDouble(fd, fs, ft, funct);
      return;
    }
    if (rs === 0x14) {
      if (funct === 0x20) {
        fpu.cvtWS(fd, fs);
        return;
      }
      if (funct === 0x21) {
        fpu.cvtWD(fd, fs);
        return;
      }
      throw new MipsException(EXC_RI);
    }
    if (rs === 0x15) {
      if (funct === 0x20) {
        fpu.cvtLS(fd, fs);
        return;
      }
      if (funct === 0x21) {
        fpu.cvtLD(fd, fs);
        return;
      }
      throw new MipsException(EXC_RI);
    }
    throw new MipsException(EXC_RI);
  }
  executeFpSingle(fd, fs, ft, funct) {
    const fpu = this.fpu;
    switch (funct) {
      case 0x00: fpu.addS(fd, fs, ft); return;
      case 0x01: fpu.subS(fd, fs, ft); return;
      case 0x02: fpu.mulS(fd, fs, ft); return;
      case 0x03: fpu.divS(fd, fs, ft); return;
      case 0x04: fpu.sqrtS(fd, fs); return;
      case 0x05: fpu.absS(fd, fs); return;
      case 0x06: fpu.movS(fd, fs); return;
      case 0x07: fpu.negS(fd, fs); return;
      case 0x08: fpu.cvtSL(fd, fs); return;
      case 0x09: fpu.cvtSL(fd, fs); return;
      case 0x0a: fpu.cvtSL(fd, fs); return;
      case 0x0b: fpu.cvtSL(fd, fs); return;
      case 0x0c: fpu.roundWS(fd, fs); return;
      case 0x0d: fpu.truncWS(fd, fs); return;
      case 0x0e: fpu.ceilWS(fd, fs); return;
      case 0x0f: fpu.floorWS(fd, fs); return;
      case 0x20: fpu.movS(fd, fs); return;
      case 0x21: fpu.cvtSD(fd, fs); return;
      case 0x24: fpu.cvtSW(fd, fs); return;
      case 0x25: fpu.cvtSL(fd, fs); return;
      default:
        if (funct >= 0x30 && funct <= 0x3f) {
          fpu.compareS(fs, ft, funct & 0xf);
          return;
        }
        throw new MipsException(EXC_RI);
    }
  }
  executeFpDouble(fd, fs, ft, funct) {
    const fpu = this.fpu;
    switch (funct) {
      case 0x00: fpu.addD(fd, fs, ft); return;
      case 0x01: fpu.subD(fd, fs, ft); return;
      case 0x02: fpu.mulD(fd, fs, ft); return;
      case 0x03: fpu.divD(fd, fs, ft); return;
      case 0x04: fpu.sqrtD(fd, fs); return;
      case 0x05: fpu.absD(fd, fs); return;
      case 0x06: fpu.movD(fd, fs); return;
      case 0x07: fpu.negD(fd, fs); return;
      case 0x08: fpu.cvtDL(fd, fs); return;
      case 0x09: fpu.cvtDL(fd, fs); return;
      case 0x0a: fpu.cvtDL(fd, fs); return;
      case 0x0b: fpu.cvtDL(fd, fs); return;
      case 0x0c: fpu.roundWD(fd, fs); return;
      case 0x0d: fpu.truncWD(fd, fs); return;
      case 0x0e: fpu.ceilWD(fd, fs); return;
      case 0x0f: fpu.floorWD(fd, fs); return;
      case 0x20: fpu.cvtDS(fd, fs); return;
      case 0x21: fpu.movD(fd, fs); return;
      case 0x24: fpu.cvtDW(fd, fs); return;
      case 0x25: fpu.cvtDL(fd, fs); return;
      default:
        if (funct >= 0x30 && funct <= 0x3f) {
          fpu.compareD(fs, ft, funct & 0xf);
          return;
        }
        throw new MipsException(EXC_RI);
    }
  }
  snapshot() {
    return {
      regs: this.regs.map((v) => v.toString()),
      hi: this.hi.toString(),
      lo: this.lo.toString(),
      pc: this.pc,
      nextPc: this.nextPc,
      inDelaySlot: this.inDelaySlot,
      llBit: this.llBit,
      cycles: this.cycles,
      instructions: this.instructions,
      cop0: this.cop0.snapshot(),
      fpu: this.fpu.snapshot(),
    };
  }
  restore(data) {
    this.regs = data.regs.map((v) => BigInt(v));
    this.hi = BigInt(data.hi);
    this.lo = BigInt(data.lo);
    this.pc = u32(data.pc);
    this.nextPc = u32(data.nextPc);
    this.inDelaySlot = Boolean(data.inDelaySlot);
    this.llBit = Boolean(data.llBit);
    this.cycles = data.cycles || 0;
    this.instructions = data.instructions || 0;
    this.cop0.restore(data.cop0);
    this.fpu.restore(data.fpu);
  }
}
const MASK_ALL = (1n << 64n) - 1n;
export function decodeFields(instruction) {
  return {
    opcode: instruction >>> 26,
    rs: (instruction >>> 21) & 31,
    rt: (instruction >>> 16) & 31,
    rd: (instruction >>> 11) & 31,
    sa: (instruction >>> 6) & 31,
    funct: instruction & 63,
    imm: instruction & 0xffff,
    simm: signExtend16(instruction & 0xffff),
    target: instruction & 0x3ffffff,
  };
}
export { clamp };
