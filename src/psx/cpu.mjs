// MIPS R3000A interpreter: load/branch delay slots, COP0 exceptions,
// COP2 forwarded to the GTE, overflow traps, unaligned load/store merge.
export const EXC = {
  INTERRUPT: 0,
  TLB_MOD: 1,
  TLB_LOAD: 2,
  TLB_STORE: 3,
  ADDR_LOAD: 4,
  ADDR_STORE: 5,
  BUS_INSTR: 6,
  BUS_DATA: 7,
  SYSCALL: 8,
  BREAK: 9,
  RESERVED: 10,
  COP_UNUSABLE: 11,
  OVERFLOW: 12,
};
export const REG_NAMES = [
  'zero', 'at', 'v0', 'v1', 'a0', 'a1', 'a2', 'a3',
  't0', 't1', 't2', 't3', 't4', 't5', 't6', 't7',
  's0', 's1', 's2', 's3', 's4', 's5', 's6', 's7',
  't8', 't9', 'k0', 'k1', 'gp', 'sp', 'fp', 'ra',
];
function s32(v) {
  return v | 0;
}
export class Cpu {
  constructor(bus, gte = null) {
    this.bus = bus;
    this.gte = gte;
    this.regs = new Int32Array(32);
    this.cop0 = new Int32Array(32);
    this.hi = 0;
    this.lo = 0;
    this.pc = 0xbfc00000;
    this.nextPc = 0xbfc00004;
    this.currentPc = this.pc;
    this.inDelaySlot = false;
    this.loadReg = 0;
    this.loadValue = 0;
    this.pendingLoadReg = 0;
    this.pendingLoadValue = 0;
    this.cycles = 0;
    this.instructions = 0;
    this.halted = false;
    this.onSyscall = null;
    this.onBreak = null;
    this.reset();
  }
  reset() {
    this.regs.fill(0);
    this.cop0.fill(0);
    this.hi = 0;
    this.lo = 0;
    this.pc = 0xbfc00000;
    this.nextPc = 0xbfc00004;
    this.currentPc = this.pc;
    this.inDelaySlot = false;
    this.loadReg = 0;
    this.pendingLoadReg = 0;
    this.cycles = 0;
    this.instructions = 0;
    this.halted = false;
    this.cop0[12] = 0x10900000;
    this.cop0[15] = 0x00000002;
  }
  get sr() {
    return this.cop0[12] >>> 0;
  }
  set sr(v) {
    this.cop0[12] = v | 0;
  }
  get cause() {
    return this.cop0[13] >>> 0;
  }
  set cause(v) {
    this.cop0[13] = v | 0;
  }
  get epc() {
    return this.cop0[14] >>> 0;
  }
  setReg(index, value) {
    if (index !== 0) this.regs[index & 31] = value | 0;
  }
  getReg(index) {
    return this.regs[index & 31] | 0;
  }
  interruptPending() {
    const sr = this.sr;
    if (!(sr & 1)) return false;
    const im = (sr >> 8) & 0xff;
    let ip = (this.cause >> 8) & 0xff;
    if (this.bus && this.bus.irqPending()) ip |= 0x04;
    return (im & ip) !== 0;
  }
  raiseException(code, badAddr = 0) {
    const bev = this.sr & (1 << 22);
    let handler = bev ? 0xbfc00180 : 0x80000080;
    if (code === EXC.TLB_LOAD || code === EXC.TLB_STORE) {
      handler = bev ? 0xbfc00100 : 0x80000000;
    }
    this.cop0[8] = badAddr | 0;
    let cause = (this.cause & ~0x7c) | (code << 2);
    if (this.inDelaySlot) {
      cause |= 1 << 31;
      this.cop0[14] = (this.currentPc - 4) | 0;
    } else {
      cause &= ~(1 << 31);
      this.cop0[14] = this.currentPc | 0;
    }
    this.cop0[13] = cause | 0;
    const sr = this.sr;
    const mode = sr & 0x3f;
    this.sr = (sr & ~0x3f) | ((mode << 2) & 0x3f);
    this.pc = handler >>> 0;
    this.nextPc = (handler + 4) >>> 0;
    this.inDelaySlot = false;
    this.loadReg = 0;
    this.pendingLoadReg = 0;
  }
  scheduleLoad(reg, value) {
    this.pendingLoadReg = reg & 31;
    this.pendingLoadValue = value | 0;
  }
  commitLoad() {
    if (this.loadReg !== 0) this.regs[this.loadReg] = this.loadValue | 0;
    this.loadReg = this.pendingLoadReg;
    this.loadValue = this.pendingLoadValue;
    this.pendingLoadReg = 0;
    this.regs[0] = 0;
  }
  step() {
    if (this.halted) return 0;
    if (this.interruptPending()) {
      this.currentPc = this.pc;
      this.inDelaySlot = false;
      this.raiseException(EXC.INTERRUPT);
      return 1;
    }
    this.currentPc = this.pc;
    if (this.pc & 3) {
      this.raiseException(EXC.ADDR_LOAD, this.pc);
      return 1;
    }
    const instr = this.bus.read32(this.pc) >>> 0;
    const wasDelay = this.inDelaySlot;
    this.pc = this.nextPc;
    this.nextPc = (this.nextPc + 4) >>> 0;
    this.inDelaySlot = false;
    this.commitLoad();
    this.execute(instr, wasDelay);
    this.instructions++;
    this.cycles++;
    this.regs[0] = 0;
    return 1;
  }
  run(count) {
    let done = 0;
    while (done < count && !this.halted) {
      this.step();
      done++;
    }
    return done;
  }
  branchTo(target) {
    this.nextPc = target >>> 0;
    this.inDelaySlot = true;
  }
  branchOffset(offset) {
    const target = (this.currentPc + 4 + (offset << 2)) >>> 0;
    this.branchTo(target);
  }
  checkOverflow(a, b, result) {
    const signA = a < 0;
    const signB = b < 0;
    const signR = s32(result) < 0;
    return signA === signB && signR !== signA;
  }
  execute(instr, wasDelay) {
    const op = instr >>> 26;
    const rs = (instr >> 21) & 31;
    const rt = (instr >> 16) & 31;
    const rd = (instr >> 11) & 31;
    const shamt = (instr >> 6) & 31;
    const funct = instr & 0x3f;
    const imm = instr & 0xffff;
    const simm = imm >= 0x8000 ? imm - 0x10000 : imm;
    const a = this.regs[rs];
    const b = this.regs[rt];
    switch (op) {
      case 0x00: this.executeSpecial(instr, rs, rt, rd, shamt, funct, a, b); return;
      case 0x01: this.executeRegimm(rt, a, simm); return;
      case 0x02:
        this.branchTo(((this.currentPc + 4) & 0xf0000000) | ((instr & 0x3ffffff) << 2));
        return;
      case 0x03:
        this.setReg(31, (this.currentPc + 8) | 0);
        this.branchTo(((this.currentPc + 4) & 0xf0000000) | ((instr & 0x3ffffff) << 2));
        return;
      case 0x04: if (a === b) this.branchOffset(simm); return;
      case 0x05: if (a !== b) this.branchOffset(simm); return;
      case 0x06: if (a <= 0) this.branchOffset(simm); return;
      case 0x07: if (a > 0) this.branchOffset(simm); return;
      case 0x08: {
        const r = a + simm;
        if (this.checkOverflow(a, simm, r)) {
          this.inDelaySlot = wasDelay;
          this.raiseException(EXC.OVERFLOW);
        } else this.setReg(rt, r);
        return;
      }
      case 0x09: this.setReg(rt, a + simm); return;
      case 0x0a: this.setReg(rt, a < simm ? 1 : 0); return;
      case 0x0b: this.setReg(rt, (a >>> 0) < (simm >>> 0) ? 1 : 0); return;
      case 0x0c: this.setReg(rt, a & imm); return;
      case 0x0d: this.setReg(rt, a | imm); return;
      case 0x0e: this.setReg(rt, a ^ imm); return;
      case 0x0f: this.setReg(rt, imm << 16); return;
      case 0x10: this.executeCop0(instr, rs, rt, rd); return;
      case 0x11:
        this.inDelaySlot = wasDelay;
        this.raiseException(EXC.COP_UNUSABLE);
        return;
      case 0x12: this.executeCop2(instr, rs, rt, rd); return;
      case 0x13:
        this.inDelaySlot = wasDelay;
        this.raiseException(EXC.COP_UNUSABLE);
        return;
      case 0x20: this.load(rs, rt, simm, 1, true, wasDelay); return;
      case 0x21: this.load(rs, rt, simm, 2, true, wasDelay); return;
      case 0x22: this.loadUnaligned(rs, rt, simm, true); return;
      case 0x23: this.load(rs, rt, simm, 4, false, wasDelay); return;
      case 0x24: this.load(rs, rt, simm, 1, false, wasDelay); return;
      case 0x25: this.load(rs, rt, simm, 2, false, wasDelay); return;
      case 0x26: this.loadUnaligned(rs, rt, simm, false); return;
      case 0x28: this.store(rs, rt, simm, 1, wasDelay); return;
      case 0x29: this.store(rs, rt, simm, 2, wasDelay); return;
      case 0x2a: this.storeUnaligned(rs, rt, simm, true); return;
      case 0x2b: this.store(rs, rt, simm, 4, wasDelay); return;
      case 0x2e: this.storeUnaligned(rs, rt, simm, false); return;
      case 0x30: case 0x31: case 0x33: case 0x37:
        this.inDelaySlot = wasDelay;
        this.raiseException(EXC.COP_UNUSABLE);
        return;
      case 0x32: this.loadCop2(rs, rt, simm); return;
      case 0x3a: this.storeCop2(rs, rt, simm); return;
      default:
        this.inDelaySlot = wasDelay;
        this.raiseException(EXC.RESERVED);
    }
  }
  executeRegimm(rt, a, simm) {
    const link = rt === 0x10 || rt === 0x11;
    const ge = rt === 0x01 || rt === 0x11;
    if (rt !== 0x00 && rt !== 0x01 && rt !== 0x10 && rt !== 0x11) {
      this.raiseException(EXC.RESERVED);
      return;
    }
    if (link) this.setReg(31, (this.currentPc + 8) | 0);
    const take = ge ? a >= 0 : a < 0;
    if (take) this.branchOffset(simm);
  }
  executeSpecial(instr, rs, rt, rd, shamt, funct, a, b) {
    switch (funct) {
      case 0x00: this.setReg(rd, b << shamt); return;
      case 0x02: this.setReg(rd, (b >>> 0) >>> shamt); return;
      case 0x03: this.setReg(rd, b >> shamt); return;
      case 0x04: this.setReg(rd, b << (a & 31)); return;
      case 0x06: this.setReg(rd, (b >>> 0) >>> (a & 31)); return;
      case 0x07: this.setReg(rd, b >> (a & 31)); return;
      case 0x08: this.branchTo(a >>> 0); return;
      case 0x09: {
        const target = a >>> 0;
        this.setReg(rd, (this.currentPc + 8) | 0);
        this.branchTo(target);
        return;
      }
      case 0x0c:
        if (this.onSyscall && this.onSyscall(this, (instr >> 6) & 0xfffff)) return;
        this.raiseException(EXC.SYSCALL);
        return;
      case 0x0d:
        if (this.onBreak && this.onBreak(this, (instr >> 6) & 0xfffff)) return;
        this.raiseException(EXC.BREAK);
        return;
      case 0x10: this.setReg(rd, this.hi); return;
      case 0x11: this.hi = a; return;
      case 0x12: this.setReg(rd, this.lo); return;
      case 0x13: this.lo = a; return;
      case 0x18: {
        const r = BigInt(a) * BigInt(b);
        this.lo = Number(BigInt.asIntN(32, r));
        this.hi = Number(BigInt.asIntN(32, r >> 32n));
        return;
      }
      case 0x19: {
        const r = BigInt(a >>> 0) * BigInt(b >>> 0);
        this.lo = Number(BigInt.asIntN(32, r));
        this.hi = Number(BigInt.asIntN(32, r >> 32n));
        return;
      }
      case 0x1a:
        if (b === 0) {
          this.lo = a < 0 ? 1 : -1;
          this.hi = a;
        } else if (a === -0x80000000 && b === -1) {
          this.lo = -0x80000000;
          this.hi = 0;
        } else {
          this.lo = Math.trunc(a / b) | 0;
          this.hi = (a % b) | 0;
        }
        return;
      case 0x1b:
        if ((b >>> 0) === 0) {
          this.lo = -1;
          this.hi = a;
        } else {
          this.lo = Math.floor((a >>> 0) / (b >>> 0)) | 0;
          this.hi = ((a >>> 0) % (b >>> 0)) | 0;
        }
        return;
      case 0x20: {
        const r = a + b;
        if (this.checkOverflow(a, b, r)) this.raiseException(EXC.OVERFLOW);
        else this.setReg(rd, r);
        return;
      }
      case 0x21: this.setReg(rd, a + b); return;
      case 0x22: {
        const r = a - b;
        if (this.checkOverflow(a, -b, r)) this.raiseException(EXC.OVERFLOW);
        else this.setReg(rd, r);
        return;
      }
      case 0x23: this.setReg(rd, a - b); return;
      case 0x24: this.setReg(rd, a & b); return;
      case 0x25: this.setReg(rd, a | b); return;
      case 0x26: this.setReg(rd, a ^ b); return;
      case 0x27: this.setReg(rd, ~(a | b)); return;
      case 0x2a: this.setReg(rd, a < b ? 1 : 0); return;
      case 0x2b: this.setReg(rd, (a >>> 0) < (b >>> 0) ? 1 : 0); return;
      default: this.raiseException(EXC.RESERVED);
    }
  }
  executeCop0(instr, rs, rt, rd) {
    if ((instr >>> 25) & 1) {
      const funct = instr & 0x3f;
      if (funct === 0x10) {
        const sr = this.sr;
        const mode = sr & 0x3f;
        this.sr = (sr & ~0x3f) | ((mode >> 2) & 0x0f) | (mode & 0x30);
        return;
      }
      if (funct === 0x01 || funct === 0x02 || funct === 0x06 || funct === 0x08) return;
      this.raiseException(EXC.RESERVED);
      return;
    }
    switch (rs) {
      case 0x00: this.scheduleLoad(rt, this.cop0[rd]); return;
      case 0x04: {
        let v = this.regs[rt];
        if (rd === 12) v = (v & 0x3f3f3f) | 0x10900000;
        if (rd === 13) v = (this.cop0[13] & ~0x300) | (v & 0x300);
        if (rd === 7 || rd === 15) return;
        this.cop0[rd] = v;
        return;
      }
      case 0x02: this.scheduleLoad(rt, 0); return;
      case 0x06: return;
      default: this.raiseException(EXC.RESERVED);
    }
  }
  executeCop2(instr, rs, rt, rd) {
    if (!this.gte) {
      this.raiseException(EXC.COP_UNUSABLE);
      return;
    }
    if ((instr >>> 25) & 1) {
      this.gte.execute(instr);
      return;
    }
    switch (rs) {
      case 0x00: this.scheduleLoad(rt, this.gte.readData(rd)); return;
      case 0x02: this.scheduleLoad(rt, this.gte.readCtrl(rd)); return;
      case 0x04: this.gte.writeData(rd, this.regs[rt]); return;
      case 0x06: this.gte.writeCtrl(rd, this.regs[rt]); return;
      default: this.raiseException(EXC.RESERVED);
    }
  }
  effectiveAddr(rs, simm) {
    return (this.regs[rs] + simm) >>> 0;
  }
  load(rs, rt, simm, size, signExtend, wasDelay) {
    const addr = this.effectiveAddr(rs, simm);
    if ((size === 2 && addr & 1) || (size === 4 && addr & 3)) {
      this.inDelaySlot = wasDelay;
      this.raiseException(EXC.ADDR_LOAD, addr);
      return;
    }
    let v;
    if (size === 1) v = this.bus.read8(addr);
    else if (size === 2) v = this.bus.read16(addr);
    else v = this.bus.read32(addr);
    if (signExtend && size === 1 && v & 0x80) v |= 0xffffff00;
    if (signExtend && size === 2 && v & 0x8000) v |= 0xffff0000;
    this.scheduleLoad(rt, v | 0);
  }
  store(rs, rt, simm, size, wasDelay) {
    const addr = this.effectiveAddr(rs, simm);
    if ((size === 2 && addr & 1) || (size === 4 && addr & 3)) {
      this.inDelaySlot = wasDelay;
      this.raiseException(EXC.ADDR_STORE, addr);
      return;
    }
    if (this.sr & (1 << 16)) return;
    const v = this.regs[rt] >>> 0;
    if (size === 1) this.bus.write8(addr, v);
    else if (size === 2) this.bus.write16(addr, v);
    else this.bus.write32(addr, v);
  }
  loadUnaligned(rs, rt, simm, left) {
    const addr = this.effectiveAddr(rs, simm);
    const aligned = addr & ~3;
    const word = this.bus.read32(aligned) >>> 0;
    const shift = (addr & 3) * 8;
    let current = this.regs[rt] >>> 0;
    if (this.loadReg === rt) current = this.loadValue >>> 0;
    let result;
    if (left) {
      result = ((word << (24 - shift)) | (current & ((1 << (24 - shift)) - 1))) >>> 0;
      if (shift === 24) result = word;
    } else {
      result = ((word >>> shift) | (current & (0xffffffff << (32 - shift)))) >>> 0;
      if (shift === 0) result = word;
    }
    this.scheduleLoad(rt, result | 0);
  }
  storeUnaligned(rs, rt, simm, left) {
    const addr = this.effectiveAddr(rs, simm);
    if (this.sr & (1 << 16)) return;
    const aligned = addr & ~3;
    const old = this.bus.read32(aligned) >>> 0;
    const value = this.regs[rt] >>> 0;
    const shift = (addr & 3) * 8;
    let result;
    if (left) {
      result = ((value >>> (24 - shift)) | (old & (0xffffffff << (shift + 8)))) >>> 0;
      if (shift === 24) result = value;
    } else {
      result = ((value << shift) | (old & ((1 << shift) - 1))) >>> 0;
      if (shift === 0) result = value;
    }
    this.bus.write32(aligned, result);
  }
  loadCop2(rs, rt, simm) {
    if (!this.gte) {
      this.raiseException(EXC.COP_UNUSABLE);
      return;
    }
    const addr = this.effectiveAddr(rs, simm);
    this.gte.writeData(rt, this.bus.read32(addr) | 0);
  }
  storeCop2(rs, rt, simm) {
    if (!this.gte) {
      this.raiseException(EXC.COP_UNUSABLE);
      return;
    }
    const addr = this.effectiveAddr(rs, simm);
    this.bus.write32(addr, this.gte.readData(rt) >>> 0);
  }
  snapshot() {
    return {
      regs: Array.from(this.regs),
      cop0: Array.from(this.cop0),
      hi: this.hi,
      lo: this.lo,
      pc: this.pc,
      nextPc: this.nextPc,
      cycles: this.cycles,
      instructions: this.instructions,
      loadReg: this.loadReg,
      loadValue: this.loadValue,
    };
  }
  restore(s) {
    this.regs.set(s.regs);
    this.cop0.set(s.cop0);
    this.hi = s.hi;
    this.lo = s.lo;
    this.pc = s.pc >>> 0;
    this.nextPc = s.nextPc >>> 0;
    this.cycles = s.cycles;
    this.instructions = s.instructions;
    this.loadReg = s.loadReg;
    this.loadValue = s.loadValue;
    this.pendingLoadReg = 0;
    this.inDelaySlot = false;
  }
}
