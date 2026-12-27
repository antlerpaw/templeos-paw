import { signExtend, u32 } from "./memory.mjs";
export const SR_T = 0x00000001;
export const SR_S = 0x00000002;
export const SR_I_MASK = 0x000000f0;
export const SR_Q = 0x00000100;
export const SR_M = 0x00000200;
export const SR_FD = 0x00008000;
export const SR_MD = 0x40000000;
export const SR_RB = 0x20000000;
export const SR_BL = 0x10000000;
export const FPSCR_RM_MASK = 0x00000003;
export const FPSCR_FLAG_MASK = 0x0000007c;
export const FPSCR_ENABLE_MASK = 0x00000f80;
export const FPSCR_CAUSE_MASK = 0x0003f000;
export const FPSCR_DN = 0x00040000;
export const FPSCR_PR = 0x00080000;
export const FPSCR_SZ = 0x00100000;
export const FPSCR_FR = 0x00200000;
export const EXC_RESET = 0x000;
export const EXC_TLB_MISS = 0x040;
export const EXC_TLB_PROTECT = 0x0a0;
export const EXC_ADDRESS_ERROR = 0x0e0;
export const EXC_ILLEGAL = 0x180;
export const EXC_TRAPA = 0x160;
export const EXC_INTERRUPT = 0x600;
export function floatToBits(value) {
  const buf = new ArrayBuffer(4);
  const view = new DataView(buf);
  view.setFloat32(0, value, true);
  return view.getUint32(0, true);
}
export function bitsToFloat(bits) {
  const buf = new ArrayBuffer(4);
  const view = new DataView(buf);
  view.setUint32(0, bits >>> 0, true);
  return view.getFloat32(0, true);
}
export function doubleToBits(value) {
  const buf = new ArrayBuffer(8);
  const view = new DataView(buf);
  view.setFloat64(0, value, true);
  return [view.getUint32(0, true), view.getUint32(4, true)];
}
export function rotateLeft32(value, count) {
  const c = count & 31;
  if (c === 0) return value >>> 0;
  return ((value << c) | (value >>> (32 - c))) >>> 0;
}
export function rotateRight32(value, count) {
  const c = count & 31;
  if (c === 0) return value >>> 0;
  return ((value >>> c) | (value << (32 - c))) >>> 0;
}
export class SH4CPU {
  constructor(memory, options = {}) {
    this.memory = memory;
    this.r = new Uint32Array(16);
    this.rBank = new Uint32Array(8);
    this.fr = new Float32Array(16);
    this.xf = new Float32Array(16);
    this.pc = options.pc !== undefined ? options.pc >>> 0 : 0x8c010000;
    this.nextPc = (this.pc + 2) >>> 0;
    this.pr = 0;
    this.sr = SR_MD | SR_RB | SR_BL | 0xf0;
    this.gbr = 0;
    this.vbr = 0;
    this.mach = 0;
    this.macl = 0;
    this.fpul = 0;
    this.fpscr = 0;
    this.spc = 0;
    this.ssr = 0;
    this.sgr = 0;
    this.dbr = 0;
    this.delaySlotTarget = null;
    this.inDelaySlot = false;
    this.cycles = 0;
    this.instructions = 0;
    this.halted = false;
    this.sleeping = false;
    this.exception = null;
    this.interruptPending = [];
    this.trace = [];
    this.traceEnabled = options.trace === true;
    this.traceLimit = options.traceLimit || 4096;
    this.breakpoints = new Set();
    this.onTrap = options.onTrap || null;
    this.onException = options.onException || null;
    this.clockHz = options.clockHz || 200000000;
    this.lastOpcode = 0;
    this.lastPc = this.pc;
  }
  reset(pc = 0x8c010000) {
    this.r.fill(0);
    this.rBank.fill(0);
    this.fr.fill(0);
    this.xf.fill(0);
    this.pc = pc >>> 0;
    this.nextPc = (this.pc + 2) >>> 0;
    this.pr = 0;
    this.sr = SR_MD | SR_RB | SR_BL | 0xf0;
    this.gbr = 0;
    this.vbr = 0;
    this.mach = 0;
    this.macl = 0;
    this.fpul = 0;
    this.fpscr = 0;
    this.spc = 0;
    this.ssr = 0;
    this.delaySlotTarget = null;
    this.inDelaySlot = false;
    this.cycles = 0;
    this.instructions = 0;
    this.halted = false;
    this.sleeping = false;
    this.exception = null;
    this.interruptPending.length = 0;
    this.trace.length = 0;
    this.r[15] = 0x8c00f000;
  }
  get T() {
    return (this.sr & SR_T) !== 0;
  }
  set T(value) {
    if (value) this.sr |= SR_T;
    else this.sr &= ~SR_T;
    this.sr = this.sr >>> 0;
  }
  get Q() {
    return (this.sr & SR_Q) !== 0;
  }
  set Q(value) {
    if (value) this.sr |= SR_Q;
    else this.sr &= ~SR_Q;
  }
  get M() {
    return (this.sr & SR_M) !== 0;
  }
  set M(value) {
    if (value) this.sr |= SR_M;
    else this.sr &= ~SR_M;
  }
  get interruptMask() {
    return (this.sr >> 4) & 0xf;
  }
  set interruptMask(level) {
    this.sr = ((this.sr & ~SR_I_MASK) | ((level & 0xf) << 4)) >>> 0;
  }
  getReg(index) {
    return this.r[index & 15] >>> 0;
  }
  setReg(index, value) {
    this.r[index & 15] = value >>> 0;
  }
  getFReg(index) {
    return this.fr[index & 15];
  }
  setFReg(index, value) {
    this.fr[index & 15] = Math.fround(value);
  }
  swapBanks() {
    for (let i = 0; i < 8; i++) {
      const tmp = this.r[i];
      this.r[i] = this.rBank[i];
      this.rBank[i] = tmp;
    }
  }
  swapFpuBanks() {
    for (let i = 0; i < 16; i++) {
      const tmp = this.fr[i];
      this.fr[i] = this.xf[i];
      this.xf[i] = tmp;
    }
    this.fpscr ^= FPSCR_FR;
  }
  raiseException(code, pc = this.pc) {
    this.exception = { code, pc: pc >>> 0, sr: this.sr };
    this.spc = pc >>> 0;
    this.ssr = this.sr;
    this.sgr = this.r[15];
    this.sr = (this.sr | SR_MD | SR_RB | SR_BL) >>> 0;
    if (this.onException) this.onException(this.exception);
    if (this.vbr !== 0) {
      this.pc = (this.vbr + 0x100) >>> 0;
      this.nextPc = (this.pc + 2) >>> 0;
      this.delaySlotTarget = null;
    } else {
      this.halted = true;
    }
    return this.exception;
  }
  requestInterrupt(level, code = EXC_INTERRUPT) {
    this.interruptPending.push({ level, code });
    this.interruptPending.sort((a, b) => b.level - a.level);
    this.sleeping = false;
  }
  checkInterrupts() {
    if (!this.interruptPending.length) return false;
    if (this.sr & SR_BL) return false;
    const top = this.interruptPending[0];
    if (top.level <= this.interruptMask) return false;
    this.interruptPending.shift();
    this.raiseException(top.code, this.pc);
    return true;
  }
  fetch() {
    return this.memory.read16(this.pc);
  }
  branchTo(target, delaySlot = true) {
    if (delaySlot) {
      this.delaySlotTarget = target >>> 0;
    } else {
      this.pc = target >>> 0;
      this.nextPc = (this.pc + 2) >>> 0;
    }
  }
  push32(value) {
    this.r[15] = (this.r[15] - 4) >>> 0;
    this.memory.write32(this.r[15], value >>> 0);
  }
  pop32() {
    const value = this.memory.read32(this.r[15]);
    this.r[15] = (this.r[15] + 4) >>> 0;
    return value >>> 0;
  }
  step() {
    if (this.halted) return 0;
    if (this.checkInterrupts()) return 1;
    if (this.sleeping) {
      this.cycles++;
      return 1;
    }
    if (this.breakpoints.has(this.pc)) {
      this.halted = true;
      return 0;
    }
    const pc = this.pc;
    const opcode = this.fetch();
    this.lastPc = pc;
    this.lastOpcode = opcode;
    const wasDelay = this.delaySlotTarget !== null;
    const pendingTarget = this.delaySlotTarget;
    this.delaySlotTarget = null;
    this.inDelaySlot = wasDelay;
    this.pc = (pc + 2) >>> 0;
    this.nextPc = (this.pc + 2) >>> 0;
    const cycles = this.execute(opcode, pc);
    if (wasDelay && this.delaySlotTarget === null && !this.halted) {
      this.pc = pendingTarget >>> 0;
      this.nextPc = (this.pc + 2) >>> 0;
    }
    this.inDelaySlot = false;
    this.cycles += cycles;
    this.instructions++;
    if (this.traceEnabled) {
      this.trace.push({ pc, opcode, cycles });
      if (this.trace.length > this.traceLimit) this.trace.shift();
    }
    return cycles;
  }
  run(count) {
    let total = 0;
    for (let i = 0; i < count; i++) {
      if (this.halted) break;
      total += this.step();
    }
    return total;
  }
  runUntil(targetPc, maxSteps = 100000) {
    let steps = 0;
    while (this.pc !== (targetPc >>> 0) && steps < maxSteps && !this.halted) {
      this.step();
      steps++;
    }
    return steps;
  }
  execute(op, pc) {
    const n = (op >> 8) & 0xf;
    const m = (op >> 4) & 0xf;
    const imm8 = op & 0xff;
    const simm8 = signExtend(imm8, 8);
    const top = op >> 12;
    if (op === 0x0009) return 1;
    if (op === 0x0008) { this.T = false; return 1; }
    if (op === 0x0018) { this.T = true; return 1; }
    if (op === 0x0019) { this.Q = false; this.M = false; this.T = false; return 1; }
    if (op === 0x000b) { this.branchTo(this.pr, true); return 2; }
    if (op === 0x002b) {
      this.sr = this.ssr;
      this.branchTo(this.spc, true);
      this.exception = null;
      return 4;
    }
    if (op === 0x001b) { this.sleeping = true; return 1; }
    if (op === 0x003b) { return 1; }
    if (op === 0xfbfd) { this.swapFpuBanks(); return 1; }
    if ((op & 0xff00) === 0xc300) {
      const code = imm8;
      if (this.onTrap) this.onTrap(code, this);
      else this.raiseException(EXC_TRAPA, pc);
      return 4;
    }
    if ((op & 0xff00) === 0x8800) { this.T = this.r[0] === (simm8 >>> 0); return 1; }
    if ((op & 0xff00) === 0x8900) {
      if (this.T) this.branchTo(pc + 4 + simm8 * 2, false);
      return this.T ? 3 : 1;
    }
    if ((op & 0xff00) === 0x8b00) {
      if (!this.T) this.branchTo(pc + 4 + simm8 * 2, false);
      return !this.T ? 3 : 1;
    }
    if ((op & 0xff00) === 0x8d00) {
      if (this.T) this.branchTo(pc + 4 + simm8 * 2, true);
      return this.T ? 3 : 1;
    }
    if ((op & 0xff00) === 0x8f00) {
      if (!this.T) this.branchTo(pc + 4 + simm8 * 2, true);
      return !this.T ? 3 : 1;
    }
    if ((op & 0xff00) === 0x8c00) {
      const addr = (this.gbr + imm8) >>> 0;
      this.memory.write8(addr, this.r[0] & 0xff);
      return 1;
    }
    if ((op & 0xff00) === 0x8d00) return 1;
    if ((op & 0xff00) === 0x8e00) return 1;
    if ((op & 0xff00) === 0xc000) {
      this.memory.write8((this.gbr + imm8) >>> 0, this.r[0] & 0xff);
      return 1;
    }
    if ((op & 0xff00) === 0xc100) {
      this.memory.write16((this.gbr + imm8 * 2) >>> 0, this.r[0] & 0xffff);
      return 1;
    }
    if ((op & 0xff00) === 0xc200) {
      this.memory.write32((this.gbr + imm8 * 4) >>> 0, this.r[0]);
      return 1;
    }
    if ((op & 0xff00) === 0xc400) {
      this.r[0] = this.memory.readSigned8((this.gbr + imm8) >>> 0) >>> 0;
      return 1;
    }
    if ((op & 0xff00) === 0xc500) {
      this.r[0] = this.memory.readSigned16((this.gbr + imm8 * 2) >>> 0) >>> 0;
      return 1;
    }
    if ((op & 0xff00) === 0xc600) {
      this.r[0] = this.memory.read32((this.gbr + imm8 * 4) >>> 0);
      return 1;
    }
    if ((op & 0xff00) === 0xc700) {
      const disp = imm8 * 4;
      this.r[0] = ((pc + 4) & ~3) + disp;
      this.r[0] = this.r[0] >>> 0;
      return 1;
    }
    if ((op & 0xff00) === 0xc800) {
      const addr = (this.gbr + imm8) >>> 0;
      this.T = (this.memory.read8(addr) & (this.r[0] & 0xff)) === 0;
      return 1;
    }
    if ((op & 0xff00) === 0xc900) {
      const addr = (this.gbr + imm8) >>> 0;
      this.memory.write8(addr, this.memory.read8(addr) & (this.r[0] & 0xff));
      return 1;
    }
    if ((op & 0xff00) === 0xca00) {
      const addr = (this.gbr + imm8) >>> 0;
      this.memory.write8(addr, this.memory.read8(addr) ^ (this.r[0] & 0xff));
      return 1;
    }
    if ((op & 0xff00) === 0xcb00) {
      const addr = (this.gbr + imm8) >>> 0;
      this.memory.write8(addr, this.memory.read8(addr) | (this.r[0] & 0xff));
      return 1;
    }
    if (top === 0xe) { this.r[n] = simm8 >>> 0; return 1; }
    if (top === 0x7) { this.r[n] = (this.r[n] + simm8) >>> 0; return 1; }
    if (top === 0xa) {
      const disp = signExtend(op & 0x0fff, 12) * 2;
      this.branchTo(pc + 4 + disp, true);
      return 2;
    }
    if (top === 0xb) {
      const disp = signExtend(op & 0x0fff, 12) * 2;
      this.pr = (pc + 4) >>> 0;
      this.branchTo(pc + 4 + disp, true);
      return 2;
    }
    if (top === 0x9) {
      const addr = (pc + 4 + imm8 * 2) >>> 0;
      this.r[n] = this.memory.readSigned16(addr) >>> 0;
      return 1;
    }
    if (top === 0xd) {
      const addr = (((pc + 4) & ~3) + imm8 * 4) >>> 0;
      this.r[n] = this.memory.read32(addr);
      return 1;
    }
    if (top === 0x1) {
      const disp = (op & 0xf) * 4;
      const addr = (this.r[n] + disp) >>> 0;
      this.memory.write32(addr, this.r[m]);
      return 1;
    }
    if (top === 0x5) {
      const disp = (op & 0xf) * 4;
      const addr = (this.r[m] + disp) >>> 0;
      this.r[n] = this.memory.read32(addr);
      return 1;
    }
    if (top === 0x8) {
      const sub = (op >> 8) & 0xf;
      const disp = op & 0xf;
      if (sub === 0) {
        this.memory.write8((this.r[m] + disp) >>> 0, this.r[0] & 0xff);
        return 1;
      }
      if (sub === 1) {
        this.memory.write16((this.r[m] + disp * 2) >>> 0, this.r[0] & 0xffff);
        return 1;
      }
      if (sub === 4) {
        this.r[0] = this.memory.readSigned8((this.r[m] + disp) >>> 0) >>> 0;
        return 1;
      }
      if (sub === 5) {
        this.r[0] = this.memory.readSigned16((this.r[m] + disp * 2) >>> 0) >>> 0;
        return 1;
      }
    }
    if (top === 0xf) return this.executeFpu(op, n, m, pc);
    if (top === 0x0) return this.executeGroup0(op, n, m, pc);
    if (top === 0x2) return this.executeGroup2(op, n, m, pc);
    if (top === 0x3) return this.executeGroup3(op, n, m, pc);
    if (top === 0x4) return this.executeGroup4(op, n, m, pc);
    if (top === 0x6) return this.executeGroup6(op, n, m, pc);
    this.raiseException(EXC_ILLEGAL, pc);
    return 1;
  }
  executeGroup0(op, n, m, pc) {
    const low = op & 0xf;
    if (low === 0x7) {
      const product = Math.imul(this.r[n] | 0, this.r[m] | 0);
      this.macl = product >>> 0;
      return 2;
    }
    if ((op & 0x00ff) === 0x0003) {
      this.branchTo((pc + 4 + this.r[n]) >>> 0, true);
      return 2;
    }
    if ((op & 0x00ff) === 0x0023) {
      this.pr = (pc + 4) >>> 0;
      this.branchTo((pc + 4 + this.r[n]) >>> 0, true);
      return 2;
    }
    if ((op & 0x00ff) === 0x000c) {
      const addr = (this.r[0] + this.r[m]) >>> 0;
      this.r[n] = this.memory.readSigned8(addr) >>> 0;
      return 1;
    }
    if ((op & 0x00ff) === 0x000d) {
      const addr = (this.r[0] + this.r[m]) >>> 0;
      this.r[n] = this.memory.readSigned16(addr) >>> 0;
      return 1;
    }
    if ((op & 0x00ff) === 0x000e) {
      const addr = (this.r[0] + this.r[m]) >>> 0;
      this.r[n] = this.memory.read32(addr);
      return 1;
    }
    if ((op & 0x00ff) === 0x0004) {
      const addr = (this.r[0] + this.r[n]) >>> 0;
      this.memory.write8(addr, this.r[m] & 0xff);
      return 1;
    }
    if ((op & 0x00ff) === 0x0005) {
      const addr = (this.r[0] + this.r[n]) >>> 0;
      this.memory.write16(addr, this.r[m] & 0xffff);
      return 1;
    }
    if ((op & 0x00ff) === 0x0006) {
      const addr = (this.r[0] + this.r[n]) >>> 0;
      this.memory.write32(addr, this.r[m]);
      return 1;
    }
    if ((op & 0x00ff) === 0x000a) { this.r[n] = this.mach; return 1; }
    if ((op & 0x00ff) === 0x001a) { this.r[n] = this.macl; return 1; }
    if ((op & 0x00ff) === 0x002a) { this.r[n] = this.pr; return 1; }
    if ((op & 0x00ff) === 0x003a) { this.r[n] = this.spc; return 1; }
    if ((op & 0x00ff) === 0x0032) { this.r[n] = this.ssr; return 1; }
    if ((op & 0x00ff) === 0x005a) { this.r[n] = this.fpul; return 1; }
    if ((op & 0x00ff) === 0x006a) { this.r[n] = this.fpscr; return 1; }
    if ((op & 0x00ff) === 0x0002) { this.r[n] = this.sr; return 1; }
    if ((op & 0x00ff) === 0x0012) { this.r[n] = this.gbr; return 1; }
    if ((op & 0x00ff) === 0x0022) { this.r[n] = this.vbr; return 1; }
    if ((op & 0x00ff) === 0x0083) {
      const addr = this.r[n] >>> 0;
      this.memory.write8(addr, 0x80);
      this.T = true;
      return 1;
    }
    if ((op & 0x00ff) === 0x0093) {
      this.memory.prefetch(this.r[n]);
      return 1;
    }
    if ((op & 0x00ff) === 0x00a3) {
      this.memory.flushStoreQueue(this.r[n]);
      return 1;
    }
    if ((op & 0x00ff) === 0x00b3) {
      this.memory.flushStoreQueue(this.r[n]);
      return 1;
    }
    if ((op & 0x00ff) === 0x00c3) {
      const addr = this.r[n] >>> 0;
      const old = this.memory.read8(addr);
      this.T = old === 0;
      this.memory.write8(addr, this.r[0] & 0xff);
      return 1;
    }
    if (low === 0x8) {
      const a = this.r[n] | 0;
      const b = this.r[m] | 0;
      const result = a * b;
      this.macl = result >>> 0;
      this.mach = Math.floor(result / 4294967296) >>> 0;
      return 3;
    }
    if (low === 0xd) {
      const a = this.r[n] >>> 0;
      const b = this.r[m] >>> 0;
      const result = a * b;
      this.macl = result >>> 0;
      this.mach = Math.floor(result / 4294967296) >>> 0;
      return 3;
    }
    this.raiseException(EXC_ILLEGAL, pc);
    return 1;
  }
  executeGroup2(op, n, m, pc) {
    const low = op & 0xf;
    if (low === 0x0) { this.memory.write8(this.r[n], this.r[m] & 0xff); return 1; }
    if (low === 0x1) { this.memory.write16(this.r[n], this.r[m] & 0xffff); return 1; }
    if (low === 0x2) { this.memory.write32(this.r[n], this.r[m]); return 1; }
    if (low === 0x4) {
      this.r[n] = (this.r[n] - 1) >>> 0;
      this.memory.write8(this.r[n], this.r[m] & 0xff);
      return 1;
    }
    if (low === 0x5) {
      this.r[n] = (this.r[n] - 2) >>> 0;
      this.memory.write16(this.r[n], this.r[m] & 0xffff);
      return 1;
    }
    if (low === 0x6) {
      this.r[n] = (this.r[n] - 4) >>> 0;
      this.memory.write32(this.r[n], this.r[m]);
      return 1;
    }
    if (low === 0x8) { this.T = (this.r[n] & this.r[m]) === 0; return 1; }
    if (low === 0x9) { this.r[n] = (this.r[n] & this.r[m]) >>> 0; return 1; }
    if (low === 0xa) { this.r[n] = (this.r[n] ^ this.r[m]) >>> 0; return 1; }
    if (low === 0xb) { this.r[n] = (this.r[n] | this.r[m]) >>> 0; return 1; }
    if (low === 0xc) {
      const addr = (this.r[0] + this.r[m]) >>> 0;
      this.r[n] = this.memory.readSigned8(addr) >>> 0;
      return 1;
    }
    if (low === 0xd) {
      const high = this.r[m] >>> 0;
      const lowPart = this.r[n] >>> 0;
      this.r[n] = (((high << 16) >>> 0) | (lowPart >>> 16)) >>> 0;
      return 1;
    }
    if (low === 0xe) {
      const a = this.r[n] & 0xffff;
      const b = this.r[m] & 0xffff;
      this.macl = (a * b) >>> 0;
      return 2;
    }
    if (low === 0xf) {
      const a = signExtend(this.r[n] & 0xffff, 16);
      const b = signExtend(this.r[m] & 0xffff, 16);
      this.macl = (a * b) >>> 0;
      return 2;
    }
    if (low === 0x7) {
      this.Q = (this.r[n] & 0x80000000) !== 0;
      this.M = (this.r[m] & 0x80000000) !== 0;
      this.T = this.Q !== this.M;
      return 1;
    }
    this.raiseException(EXC_ILLEGAL, pc);
    return 1;
  }
  executeGroup3(op, n, m, pc) {
    const low = op & 0xf;
    const a = this.r[n] | 0;
    const b = this.r[m] | 0;
    const ua = this.r[n] >>> 0;
    const ub = this.r[m] >>> 0;
    if (low === 0x0) { this.T = ua === ub; return 1; }
    if (low === 0x2) { this.T = ua >= ub; return 1; }
    if (low === 0x3) { this.T = a >= b; return 1; }
    if (low === 0x6) { this.T = ua > ub; return 1; }
    if (low === 0x7) { this.T = a > b; return 1; }
    if (low === 0x4) {
      const oldQ = this.Q;
      const shifted = ((ua << 1) | (this.T ? 1 : 0)) >>> 0;
      const q = (ua & 0x80000000) !== 0;
      let result;
      if (oldQ === this.M) result = (shifted - ub) >>> 0;
      else result = (shifted + ub) >>> 0;
      this.Q = q;
      this.T = this.Q === this.M ? (result & 0x80000000) !== 0 : (result & 0x80000000) === 0;
      this.r[n] = result;
      return 1;
    }
    if (low === 0x5) {
      const result = (ua * ub) >>> 0;
      const high = Math.floor(ua * ub / 4294967296);
      this.macl = result;
      this.mach = high >>> 0;
      return 3;
    }
    if (low === 0x8) { this.r[n] = (ua - ub) >>> 0; return 1; }
    if (low === 0xa) {
      const carry = this.T ? 1 : 0;
      const result = ua - ub - carry;
      this.T = result < 0;
      this.r[n] = result >>> 0;
      return 1;
    }
    if (low === 0xb) {
      const result = ua - ub;
      this.T = result < 0;
      this.r[n] = result >>> 0;
      return 1;
    }
    if (low === 0xc) { this.r[n] = (ua + ub) >>> 0; return 1; }
    if (low === 0xe) {
      const carry = this.T ? 1 : 0;
      const result = ua + ub + carry;
      this.T = result > 0xffffffff;
      this.r[n] = result >>> 0;
      return 1;
    }
    if (low === 0xf) {
      const result = ua + ub;
      this.T = result > 0xffffffff;
      this.r[n] = result >>> 0;
      return 1;
    }
    if (low === 0xd) {
      const product = a * b;
      const mac = ((this.mach >>> 0) * 4294967296 + (this.macl >>> 0)) + product;
      this.macl = mac >>> 0;
      this.mach = Math.floor(mac / 4294967296) >>> 0;
      return 3;
    }
    this.raiseException(EXC_ILLEGAL, pc);
    return 1;
  }
  executeGroup4(op, n, m, pc) {
    const lowByte = op & 0xff;
    const value = this.r[n] >>> 0;
    if (lowByte === 0x00) {
      this.T = (value & 0x80000000) !== 0;
      this.r[n] = (value << 1) >>> 0;
      return 1;
    }
    if (lowByte === 0x01) {
      this.T = (value & 1) !== 0;
      this.r[n] = value >>> 1;
      return 1;
    }
    if (lowByte === 0x21) {
      this.T = (value & 1) !== 0;
      this.r[n] = ((value | 0) >> 1) >>> 0;
      return 1;
    }
    if (lowByte === 0x04) {
      this.T = (value & 0x80000000) !== 0;
      this.r[n] = rotateLeft32(value, 1);
      return 1;
    }
    if (lowByte === 0x05) {
      this.T = (value & 1) !== 0;
      this.r[n] = rotateRight32(value, 1);
      return 1;
    }
    if (lowByte === 0x24) {
      const carry = this.T ? 1 : 0;
      this.T = (value & 0x80000000) !== 0;
      this.r[n] = ((value << 1) | carry) >>> 0;
      return 1;
    }
    if (lowByte === 0x25) {
      const carry = this.T ? 0x80000000 : 0;
      this.T = (value & 1) !== 0;
      this.r[n] = ((value >>> 1) | carry) >>> 0;
      return 1;
    }
    if (lowByte === 0x08) { this.r[n] = (value << 2) >>> 0; return 1; }
    if (lowByte === 0x18) { this.r[n] = (value << 8) >>> 0; return 1; }
    if (lowByte === 0x28) { this.r[n] = (value << 16) >>> 0; return 1; }
    if (lowByte === 0x09) { this.r[n] = value >>> 2; return 1; }
    if (lowByte === 0x19) { this.r[n] = value >>> 8; return 1; }
    if (lowByte === 0x29) { this.r[n] = value >>> 16; return 1; }
    if (lowByte === 0x0b) {
      this.pr = (pc + 4) >>> 0;
      this.branchTo(value, true);
      return 2;
    }
    if (lowByte === 0x2b) { this.branchTo(value, true); return 2; }
    if (lowByte === 0x0a) { this.mach = value; return 1; }
    if (lowByte === 0x1a) { this.macl = value; return 1; }
    if (lowByte === 0x2a) { this.pr = value; return 1; }
    if (lowByte === 0x3a) { this.spc = value; return 1; }
    if (lowByte === 0x32) { this.ssr = value; return 1; }
    if (lowByte === 0x5a) { this.fpul = value; return 1; }
    if (lowByte === 0x6a) { this.fpscr = value; return 1; }
    if (lowByte === 0x0e) { this.sr = value; return 1; }
    if (lowByte === 0x1e) { this.gbr = value; return 1; }
    if (lowByte === 0x2e) { this.vbr = value; return 1; }
    if (lowByte === 0x3e) { this.dbr = value; return 1; }
    if (lowByte === 0x06) {
      this.r[n] = (value - 4) >>> 0;
      this.memory.write32(this.r[n], this.mach);
      return 1;
    }
    if (lowByte === 0x16) {
      this.r[n] = (value - 4) >>> 0;
      this.memory.write32(this.r[n], this.macl);
      return 1;
    }
    if (lowByte === 0x26) {
      this.r[n] = (value - 4) >>> 0;
      this.memory.write32(this.r[n], this.pr);
      return 1;
    }
    if (lowByte === 0x56) {
      this.r[n] = (value - 4) >>> 0;
      this.memory.write32(this.r[n], this.fpul);
      return 1;
    }
    if (lowByte === 0x66) {
      this.r[n] = (value - 4) >>> 0;
      this.memory.write32(this.r[n], this.fpscr);
      return 1;
    }
    if (lowByte === 0x07) {
      this.mach = this.memory.read32(value);
      this.r[n] = (value + 4) >>> 0;
      return 1;
    }
    if (lowByte === 0x17) {
      this.macl = this.memory.read32(value);
      this.r[n] = (value + 4) >>> 0;
      return 1;
    }
    if (lowByte === 0x27) {
      this.pr = this.memory.read32(value);
      this.r[n] = (value + 4) >>> 0;
      return 1;
    }
    if (lowByte === 0x57) {
      this.fpul = this.memory.read32(value);
      this.r[n] = (value + 4) >>> 0;
      return 1;
    }
    if (lowByte === 0x67) {
      this.fpscr = this.memory.read32(value);
      this.r[n] = (value + 4) >>> 0;
      return 1;
    }
    if (lowByte === 0x0c) {
      const count = this.r[m] & 31;
      if ((this.r[m] & 0x80000000) !== 0) {
        this.r[n] = ((value | 0) >> count) >>> 0;
      } else {
        this.r[n] = (value << count) >>> 0;
      }
      return 1;
    }
    if (lowByte === 0x0d) {
      const count = this.r[m] & 31;
      if ((this.r[m] & 0x80000000) !== 0) {
        this.r[n] = value >>> count;
      } else {
        this.r[n] = (value << count) >>> 0;
      }
      return 1;
    }
    if (lowByte === 0x11) {
      this.T = (value | 0) >= 0;
      return 1;
    }
    if (lowByte === 0x15) {
      this.T = (value | 0) > 0;
      return 1;
    }
    if (lowByte === 0x10) {
      this.r[n] = (value - 1) >>> 0;
      this.T = this.r[n] === 0;
      return 1;
    }
    if (lowByte === 0x31) {
      this.T = ((value & 0x80000000) !== 0) || value === 0;
      if ((value | 0) > 0) this.T = false;
      else this.T = true;
      return 1;
    }
    if ((op & 0x00f0) === 0x0080) {
      const bankIndex = (op >> 4) & 7;
      this.rBank[bankIndex] = value;
      return 1;
    }
    if ((op & 0x00f0) === 0x00a0) {
      const bankIndex = (op >> 4) & 7;
      this.r[n] = this.rBank[bankIndex];
      return 1;
    }
    this.raiseException(EXC_ILLEGAL, pc);
    return 1;
  }
  executeGroup6(op, n, m, pc) {
    const low = op & 0xf;
    const src = this.r[m] >>> 0;
    if (low === 0x0) { this.r[n] = this.memory.readSigned8(src) >>> 0; return 1; }
    if (low === 0x1) { this.r[n] = this.memory.readSigned16(src) >>> 0; return 1; }
    if (low === 0x2) { this.r[n] = this.memory.read32(src); return 1; }
    if (low === 0x3) { this.r[n] = src; return 1; }
    if (low === 0x4) {
      this.r[n] = this.memory.readSigned8(src) >>> 0;
      if (n !== m) this.r[m] = (src + 1) >>> 0;
      return 1;
    }
    if (low === 0x5) {
      this.r[n] = this.memory.readSigned16(src) >>> 0;
      if (n !== m) this.r[m] = (src + 2) >>> 0;
      return 1;
    }
    if (low === 0x6) {
      this.r[n] = this.memory.read32(src);
      if (n !== m) this.r[m] = (src + 4) >>> 0;
      return 1;
    }
    if (low === 0x7) { this.r[n] = (~src) >>> 0; return 1; }
    if (low === 0x8) {
      this.r[n] = ((src & 0xffff0000) | ((src >> 8) & 0xff) | ((src & 0xff) << 8)) >>> 0;
      return 1;
    }
    if (low === 0x9) {
      this.r[n] = (((src & 0xffff) << 16) | ((src >> 16) & 0xffff)) >>> 0;
      return 1;
    }
    if (low === 0xa) {
      const carry = this.T ? 1 : 0;
      const result = 0 - src - carry;
      this.T = result < 0;
      this.r[n] = result >>> 0;
      return 1;
    }
    if (low === 0xb) { this.r[n] = (-(src | 0)) >>> 0; return 1; }
    if (low === 0xc) { this.r[n] = src & 0xff; return 1; }
    if (low === 0xd) { this.r[n] = src & 0xffff; return 1; }
    if (low === 0xe) { this.r[n] = signExtend(src & 0xff, 8) >>> 0; return 1; }
    if (low === 0xf) { this.r[n] = signExtend(src & 0xffff, 16) >>> 0; return 1; }
    this.raiseException(EXC_ILLEGAL, pc);
    return 1;
  }
  executeFpu(op, n, m, pc) {
    const low = op & 0xf;
    const lowByte = op & 0xff;
    if (this.sr & SR_FD) {
      this.raiseException(EXC_ILLEGAL, pc);
      return 1;
    }
    if (lowByte === 0x0d) {
      const base = n & 0xe;
      this.fr[base] = Math.fround(1 / Math.sqrt(this.fr[base + 1] * this.fr[base + 1] + this.fr[base] * this.fr[base]));
      return 4;
    }
    if ((op & 0x00ff) === 0x00ed) {
      const a = n & 0xc;
      const b = m & 0xc;
      const dot = this.fr[a] * this.fr[b] + this.fr[a + 1] * this.fr[b + 1] + this.fr[a + 2] * this.fr[b + 2] + this.fr[a + 3] * this.fr[b + 3];
      this.fr[3] = Math.fround(dot);
      return 4;
    }
    if ((op & 0x00ff) === 0x00fd) {
      const base = n & 0xc;
      const x = this.fr[base];
      const y = this.fr[base + 1];
      const z = this.fr[base + 2];
      const w = this.fr[base + 3];
      const out = new Float32Array(4);
      for (let row = 0; row < 4; row++) {
        out[row] = this.xf[row] * x + this.xf[row + 4] * y + this.xf[row + 8] * z + this.xf[row + 12] * w;
      }
      this.fr[base] = Math.fround(out[0]);
      this.fr[base + 1] = Math.fround(out[1]);
      this.fr[base + 2] = Math.fround(out[2]);
      this.fr[base + 3] = Math.fround(out[3]);
      return 4;
    }
    if ((op & 0x000f) === 0xd) {
      const kind = (op >> 4) & 0xf;
      if (kind === 0x2) { this.fr[n] = Math.fround(this.fpul | 0); return 1; }
      if (kind === 0x3) { this.fpul = Math.trunc(this.fr[n]) >>> 0; return 1; }
      if (kind === 0x4) { this.fr[n] = Math.fround(-this.fr[n]); return 1; }
      if (kind === 0x5) { this.fr[n] = Math.fround(Math.abs(this.fr[n])); return 1; }
      if (kind === 0x6) { this.fr[n] = Math.fround(Math.sqrt(this.fr[n])); return 1; }
      if (kind === 0x7) { this.fr[n] = Math.fround(1 / Math.sqrt(this.fr[n])); return 1; }
      if (kind === 0x8) { this.fr[n] = 0; return 1; }
      if (kind === 0x9) { this.fr[n] = 1; return 1; }
      if (kind === 0xa) {
        const angle = this.fpul / 65536 * Math.PI * 2;
        this.fr[n & 0xe] = Math.fround(Math.sin(angle));
        this.fr[(n & 0xe) + 1] = Math.fround(Math.cos(angle));
        return 4;
      }
      if (kind === 0xb) { this.fr[n] = Math.fround(this.fr[n] * this.fr[n]); return 1; }
    }
    if (low === 0x0) { this.fr[n] = Math.fround(this.fr[n] + this.fr[m]); return 1; }
    if (low === 0x1) { this.fr[n] = Math.fround(this.fr[n] - this.fr[m]); return 1; }
    if (low === 0x2) { this.fr[n] = Math.fround(this.fr[n] * this.fr[m]); return 1; }
    if (low === 0x3) { this.fr[n] = Math.fround(this.fr[n] / this.fr[m]); return 1; }
    if (low === 0x4) { this.T = this.fr[n] === this.fr[m]; return 1; }
    if (low === 0x5) { this.T = this.fr[n] > this.fr[m]; return 1; }
    if (low === 0x6) {
      const addr = (this.r[0] + this.r[m]) >>> 0;
      this.fr[n] = this.memory.readFloat32(addr);
      return 1;
    }
    if (low === 0x7) {
      const addr = (this.r[0] + this.r[n]) >>> 0;
      this.memory.writeFloat32(addr, this.fr[m]);
      return 1;
    }
    if (low === 0x8) { this.fr[n] = this.memory.readFloat32(this.r[m]); return 1; }
    if (low === 0x9) {
      this.fr[n] = this.memory.readFloat32(this.r[m]);
      if (n !== m) this.r[m] = (this.r[m] + 4) >>> 0;
      return 1;
    }
    if (low === 0xa) { this.memory.writeFloat32(this.r[n], this.fr[m]); return 1; }
    if (low === 0xb) {
      this.r[n] = (this.r[n] - 4) >>> 0;
      this.memory.writeFloat32(this.r[n], this.fr[m]);
      return 1;
    }
    if (low === 0xc) { this.fr[n] = this.fr[m]; return 1; }
    if (low === 0xe) { this.fr[n] = Math.fround(this.fr[0] * this.fr[m] + this.fr[n]); return 1; }
    if (low === 0xd) return 1;
    this.raiseException(EXC_ILLEGAL, pc);
    return 1;
  }
  addBreakpoint(address) {
    this.breakpoints.add(address >>> 0);
  }
  removeBreakpoint(address) {
    return this.breakpoints.delete(address >>> 0);
  }
  clearBreakpoints() {
    this.breakpoints.clear();
  }
  snapshot() {
    return {
      r: Array.from(this.r),
      rBank: Array.from(this.rBank),
      fr: Array.from(this.fr),
      xf: Array.from(this.xf),
      pc: this.pc,
      nextPc: this.nextPc,
      pr: this.pr,
      sr: this.sr,
      gbr: this.gbr,
      vbr: this.vbr,
      mach: this.mach,
      macl: this.macl,
      fpul: this.fpul,
      fpscr: this.fpscr,
      spc: this.spc,
      ssr: this.ssr,
      sgr: this.sgr,
      dbr: this.dbr,
      delaySlotTarget: this.delaySlotTarget,
      cycles: this.cycles,
      instructions: this.instructions,
      halted: this.halted,
      sleeping: this.sleeping,
    };
  }
  restore(state) {
    if (!state) return;
    this.r.set(state.r || []);
    this.rBank.set(state.rBank || []);
    this.fr.set(state.fr || []);
    this.xf.set(state.xf || []);
    this.pc = state.pc >>> 0;
    this.nextPc = state.nextPc >>> 0;
    this.pr = state.pr >>> 0;
    this.sr = state.sr >>> 0;
    this.gbr = state.gbr >>> 0;
    this.vbr = state.vbr >>> 0;
    this.mach = state.mach >>> 0;
    this.macl = state.macl >>> 0;
    this.fpul = state.fpul >>> 0;
    this.fpscr = state.fpscr >>> 0;
    this.spc = state.spc >>> 0;
    this.ssr = state.ssr >>> 0;
    this.sgr = state.sgr >>> 0;
    this.dbr = state.dbr >>> 0;
    this.delaySlotTarget = state.delaySlotTarget;
    this.cycles = state.cycles || 0;
    this.instructions = state.instructions || 0;
    this.halted = state.halted === true;
    this.sleeping = state.sleeping === true;
  }
  dumpRegisters() {
    const lines = [];
    for (let i = 0; i < 16; i++) {
      lines.push("r" + i + "=" + (this.r[i] >>> 0).toString(16).padStart(8, "0"));
    }
    lines.push("pc=" + this.pc.toString(16).padStart(8, "0"));
    lines.push("pr=" + this.pr.toString(16).padStart(8, "0"));
    lines.push("sr=" + this.sr.toString(16).padStart(8, "0"));
    lines.push("gbr=" + this.gbr.toString(16).padStart(8, "0"));
    lines.push("vbr=" + this.vbr.toString(16).padStart(8, "0"));
    for (let i = 0; i < 16; i++) {
      lines.push("fr" + i + "=" + this.fr[i]);
    }
    return lines.join("\n");
  }
}
export function createCPU(memory, options) {
  return new SH4CPU(memory, options);
}
