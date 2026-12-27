import { rotateLeft32, rotateRight32, s8, s16, signExtend, swapBytes16 } from "./util.mjs";
export const SR_T = 0x00000001;
export const SR_S = 0x00000002;
export const SR_I_MASK = 0x000000f0;
export const SR_Q = 0x00000100;
export const SR_M = 0x00000200;
export const SR_MD = 0x40000000;
export const SR_BL = 0x10000000;
export const SR_RB = 0x20000000;
export const EXCEPTION = Object.freeze({
  reset: 0,
  manualReset: 2,
  illegalInstruction: 4,
  illegalSlot: 6,
  cpuAddressError: 9,
  dmaAddressError: 10,
  nmi: 11,
  userBreak: 12,
  trapBase: 32,
  interruptBase: 64,
});
export class CpuException extends Error {
  constructor(kind, vector, pc, detail = "") {
    super(`${kind} at 0x${(pc >>> 0).toString(16)} ${detail}`.trim());
    this.kind = kind;
    this.vector = vector;
    this.pc = pc >>> 0;
  }
}
export class SH2 {
  constructor(bus, options = {}) {
    this.bus = bus;
    this.name = options.name ?? "master";
    this.interrupts = options.interrupts ?? null;
    this.regs = new Uint32Array(16);
    this.bankedRegs = new Uint32Array(8);
    this.pc = 0;
    this.pr = 0;
    this.gbr = 0;
    this.vbr = 0;
    this.mach = 0;
    this.macl = 0;
    this.sr = SR_MD | SR_BL | 0xf0;
    this.spc = 0;
    this.ssr = 0;
    this.sgr = 0;
    this.dbr = 0;
    this.cycles = 0;
    this.instructions = 0;
    this.halted = false;
    this.sleeping = false;
    this.delayTarget = null;
    this.inDelaySlot = false;
    this.lastOpcode = 0;
    this.lastPc = 0;
    this.exceptionCount = 0;
    this.lastException = null;
    this.traceCallback = null;
    this.divideStepState = 0;
  }
  get t() {
    return this.sr & SR_T ? 1 : 0;
  }
  set t(value) {
    if (value) this.sr |= SR_T;
    else this.sr &= ~SR_T;
    this.sr = this.sr >>> 0;
  }
  get q() {
    return this.sr & SR_Q ? 1 : 0;
  }
  set q(value) {
    if (value) this.sr |= SR_Q;
    else this.sr &= ~SR_Q;
    this.sr = this.sr >>> 0;
  }
  get m() {
    return this.sr & SR_M ? 1 : 0;
  }
  set m(value) {
    if (value) this.sr |= SR_M;
    else this.sr &= ~SR_M;
    this.sr = this.sr >>> 0;
  }
  get interruptMask() {
    return (this.sr & SR_I_MASK) >> 4;
  }
  set interruptMask(level) {
    this.sr = ((this.sr & ~SR_I_MASK) | ((level & 15) << 4)) >>> 0;
  }
  reset(pc = null, sp = null) {
    this.regs.fill(0);
    this.bankedRegs.fill(0);
    this.pr = 0;
    this.gbr = 0;
    this.vbr = 0;
    this.mach = 0;
    this.macl = 0;
    this.sr = (SR_MD | SR_BL | 0xf0) >>> 0;
    this.halted = false;
    this.sleeping = false;
    this.delayTarget = null;
    this.inDelaySlot = false;
    this.cycles = 0;
    this.instructions = 0;
    if (pc !== null) this.pc = pc >>> 0;
    else this.pc = this.bus.read32(0) >>> 0;
    if (sp !== null) this.regs[15] = sp >>> 0;
    else this.regs[15] = this.bus.read32(4) >>> 0;
    return this.pc;
  }
  setRegister(index, value) {
    if (index < 0 || index > 15) throw new RangeError(`register r${index}`);
    this.regs[index] = value >>> 0;
  }
  getRegister(index) {
    if (index < 0 || index > 15) throw new RangeError(`register r${index}`);
    return this.regs[index] >>> 0;
  }
  push32(value) {
    this.regs[15] = (this.regs[15] - 4) >>> 0;
    this.bus.write32(this.regs[15], value >>> 0);
  }
  pop32() {
    const value = this.bus.read32(this.regs[15]);
    this.regs[15] = (this.regs[15] + 4) >>> 0;
    return value >>> 0;
  }
  checkAlignment(address, size, pc) {
    if (size === 2 && address & 1) {
      throw new CpuException("cpu-address-error", EXCEPTION.cpuAddressError, pc, `word ${address}`);
    }
    if (size === 4 && address & 3) {
      throw new CpuException("cpu-address-error", EXCEPTION.cpuAddressError, pc, `long ${address}`);
    }
  }
  readMem(address, size, pc) {
    this.checkAlignment(address, size, pc);
    if (size === 1) return this.bus.read8(address);
    if (size === 2) return this.bus.read16(address);
    return this.bus.read32(address);
  }
  writeMem(address, size, value, pc) {
    this.checkAlignment(address, size, pc);
    if (size === 1) return this.bus.write8(address, value);
    if (size === 2) return this.bus.write16(address, value);
    return this.bus.write32(address, value);
  }
  enterException(vector, returnPc, kind = "exception") {
    this.exceptionCount++;
    this.lastException = { vector, pc: returnPc >>> 0, kind };
    this.spc = returnPc >>> 0;
    this.ssr = this.sr >>> 0;
    this.sgr = this.regs[15] >>> 0;
    this.sr = (this.sr | SR_MD | SR_BL) >>> 0;
    this.delayTarget = null;
    this.inDelaySlot = false;
    this.sleeping = false;
    const handlerAddress = (this.vbr + vector * 4) >>> 0;
    const handler = this.bus.read32(handlerAddress) >>> 0;
    this.pc = handler;
    return handler;
  }
  raiseTrap(imm, pc) {
    return this.enterException(EXCEPTION.trapBase + (imm & 0xff), (pc + 2) >>> 0, "trapa");
  }
  serviceInterrupt() {
    if (!this.interrupts) return null;
    if (this.sr & SR_BL) return null;
    const entry = this.interrupts.acknowledge(this.interruptMask);
    if (!entry) return null;
    const returnPc = this.inDelaySlot && this.delayTarget !== null ? this.delayTarget : this.pc;
    this.enterException(entry.vector, returnPc, `interrupt:${entry.source}`);
    this.interruptMask = Math.min(15, entry.level);
    this.sr &= ~SR_BL;
    this.sr = this.sr >>> 0;
    return entry;
  }
  wake() {
    this.sleeping = false;
    this.halted = false;
  }
  step() {
    const interrupt = this.serviceInterrupt();
    if (interrupt) {
      this.cycles += 6;
      return { type: "interrupt", vector: interrupt.vector, cycles: 6 };
    }
    if (this.halted || this.sleeping) {
      this.cycles += 1;
      return { type: "halted", cycles: 1 };
    }
    const pc = this.pc >>> 0;
    const wasDelaySlot = this.inDelaySlot;
    const pendingTarget = this.delayTarget;
    this.inDelaySlot = false;
    this.delayTarget = null;
    if (pc & 1) {
      this.enterException(EXCEPTION.cpuAddressError, pc, "fetch-address-error");
      return { type: "exception", cycles: 4 };
    }
    const opcode = this.bus.read16(pc) & 0xffff;
    this.lastOpcode = opcode;
    this.lastPc = pc;
    this.pc = (pc + 2) >>> 0;
    let cycles = 1;
    try {
      cycles = this.execute(opcode, pc, wasDelaySlot);
    } catch (error) {
      if (error instanceof CpuException) {
        this.enterException(error.vector, pc, error.kind);
        this.cycles += 4;
        this.instructions++;
        return { type: "exception", kind: error.kind, vector: error.vector, cycles: 4, pc, opcode };
      }
      throw error;
    }
    if (wasDelaySlot && pendingTarget !== null && this.delayTarget === null) {
      if (!(this.sr & SR_BL) || this.pc === (pc + 2) >>> 0) {
        this.pc = pendingTarget >>> 0;
      }
    }
    this.cycles += cycles;
    this.instructions++;
    if (this.traceCallback) {
      this.traceCallback({ cpu: this.name, pc, opcode, nextPc: this.pc, cycles });
    }
    return { type: "instruction", pc, opcode, nextPc: this.pc, cycles };
  }
  run(maxInstructions = 1000) {
    let executed = 0;
    while (executed < maxInstructions && !this.halted) {
      this.step();
      executed++;
    }
    return executed;
  }
  runCycles(cycleBudget) {
    const start = this.cycles;
    let executed = 0;
    while (this.cycles - start < cycleBudget && !this.halted) {
      this.step();
      executed++;
      if (executed > cycleBudget * 4 + 1024) break;
    }
    return { instructions: executed, cycles: this.cycles - start };
  }
  branchDelay(target, pc, wasDelaySlot) {
    if (wasDelaySlot) {
      throw new CpuException("illegal-slot", EXCEPTION.illegalSlot, pc);
    }
    this.delayTarget = target >>> 0;
    this.inDelaySlot = true;
    this.pc = (pc + 2) >>> 0;
    return 2;
  }
  execute(op, pc, wasDelaySlot) {
    const n = (op >>> 8) & 15;
    const m = (op >>> 4) & 15;
    const imm8 = op & 0xff;
    const simm8 = s8(imm8);
    const top = op >>> 12;
    if (top === 0x0) return this.executeZero(op, n, m, pc, wasDelaySlot);
    if (top === 0x1) {
      const disp = (op & 15) * 4;
      const address = (this.regs[n] + disp) >>> 0;
      this.writeMem(address, 4, this.regs[m], pc);
      return 1;
    }
    if (top === 0x2) return this.executeTwo(op, n, m, pc);
    if (top === 0x3) return this.executeThree(op, n, m, pc);
    if (top === 0x4) return this.executeFour(op, n, m, pc, wasDelaySlot);
    if (top === 0x5) {
      const disp = (op & 15) * 4;
      const address = (this.regs[m] + disp) >>> 0;
      this.regs[n] = this.readMem(address, 4, pc) >>> 0;
      return 1;
    }
    if (top === 0x6) return this.executeSix(op, n, m, pc);
    if (top === 0x7) {
      this.regs[n] = (this.regs[n] + simm8) >>> 0;
      return 1;
    }
    if (top === 0x8) return this.executeEight(op, n, m, pc, wasDelaySlot);
    if (top === 0x9) {
      const disp = imm8 * 2;
      const address = ((pc + 4) + disp) >>> 0;
      this.regs[n] = s16(this.readMem(address, 2, pc)) >>> 0;
      return 1;
    }
    if (top === 0xa) {
      const disp = signExtend(op & 0x0fff, 12) * 2;
      return this.branchDelay((pc + 4 + disp) >>> 0, pc, wasDelaySlot);
    }
    if (top === 0xb) {
      const disp = signExtend(op & 0x0fff, 12) * 2;
      this.pr = (pc + 4) >>> 0;
      return this.branchDelay((pc + 4 + disp) >>> 0, pc, wasDelaySlot);
    }
    if (top === 0xc) return this.executeTwelve(op, imm8, pc);
    if (top === 0xd) {
      const disp = imm8 * 4;
      const address = (((pc + 4) & ~3) + disp) >>> 0;
      this.regs[n] = this.readMem(address, 4, pc) >>> 0;
      return 1;
    }
    if (top === 0xe) {
      this.regs[n] = simm8 >>> 0;
      return 1;
    }
    throw new CpuException("illegal-instruction", EXCEPTION.illegalInstruction, pc, op.toString(16));
  }
  executeZero(op, n, m, pc, wasDelaySlot) {
    const low = op & 0xff;
    if (op === 0x0009) return 1;
    if (op === 0x000b) return this.branchDelay(this.pr, pc, wasDelaySlot);
    if (op === 0x002b) {
      this.sr = this.ssr >>> 0;
      return this.branchDelay(this.spc, pc, wasDelaySlot);
    }
    if (op === 0x001b) {
      this.sleeping = true;
      return 1;
    }
    if (op === 0x0008) {
      this.t = 0;
      return 1;
    }
    if (op === 0x0018) {
      this.t = 1;
      return 1;
    }
    if (op === 0x0028) {
      this.mach = 0;
      this.macl = 0;
      return 1;
    }
    if (op === 0x0019) {
      this.q = 0;
      this.m = 0;
      this.t = 0;
      return 1;
    }
    if ((op & 0xf0ff) === 0x0003) {
      this.pr = (pc + 4) >>> 0;
      return this.branchDelay((pc + 4 + this.regs[n]) >>> 0, pc, wasDelaySlot);
    }
    if ((op & 0xf0ff) === 0x0023) {
      return this.branchDelay((pc + 4 + this.regs[n]) >>> 0, pc, wasDelaySlot);
    }
    if ((op & 0xf0ff) === 0x0029) {
      this.regs[n] = this.t;
      return 1;
    }
    if ((op & 0xf00f) === 0x0002) {
      const which = (op >>> 4) & 15;
      if (which === 0) this.regs[n] = this.sr >>> 0;
      else if (which === 1) this.regs[n] = this.gbr >>> 0;
      else if (which === 2) this.regs[n] = this.vbr >>> 0;
      else if (which === 3) this.regs[n] = this.ssr >>> 0;
      else if (which === 4) this.regs[n] = this.spc >>> 0;
      else throw new CpuException("illegal-instruction", EXCEPTION.illegalInstruction, pc);
      return 1;
    }
    if ((op & 0xf00f) === 0x000a) {
      const which = (op >>> 4) & 15;
      if (which === 0) this.regs[n] = this.mach >>> 0;
      else if (which === 1) this.regs[n] = this.macl >>> 0;
      else if (which === 2) this.regs[n] = this.pr >>> 0;
      else throw new CpuException("illegal-instruction", EXCEPTION.illegalInstruction, pc);
      return 1;
    }
    const lowNibble = op & 15;
    if (lowNibble === 0x0) {
      const a = this.regs[n] | 0;
      const b = this.regs[m] | 0;
      const product = BigInt(a) * BigInt(b);
      this.macl = Number(product & 0xffffffffn) >>> 0;
      this.mach = Number((product >> 32n) & 0xffffffffn) >>> 0;
      this.regs[n] = (this.regs[n] + 4) >>> 0;
      this.regs[m] = (this.regs[m] + 4) >>> 0;
      return 3;
    }
    if (lowNibble === 0x3) {
      const which = (op >>> 4) & 15;
      if (which === 0x8) return 1;
      if (which === 0x9 || which === 0xa || which === 0xb || which === 0xc) return 1;
      throw new CpuException("illegal-instruction", EXCEPTION.illegalInstruction, pc);
    }
    if (lowNibble === 0x4 || lowNibble === 0x5 || lowNibble === 0x6) {
      const size = lowNibble === 4 ? 1 : lowNibble === 5 ? 2 : 4;
      const address = (this.regs[n] + this.regs[0]) >>> 0;
      this.writeMem(address, size, this.regs[m], pc);
      return 1;
    }
    if (lowNibble === 0x7) {
      const product = Math.imul(this.regs[n] | 0, this.regs[m] | 0);
      this.macl = product >>> 0;
      return 2;
    }
    if (lowNibble === 0xc || lowNibble === 0xd || lowNibble === 0xe) {
      const size = lowNibble === 0xc ? 1 : lowNibble === 0xd ? 2 : 4;
      const address = (this.regs[m] + this.regs[0]) >>> 0;
      let value = this.readMem(address, size, pc);
      if (size === 1) value = s8(value);
      if (size === 2) value = s16(value);
      this.regs[n] = value >>> 0;
      return 1;
    }
    if (lowNibble === 0xf) {
      const a = s16(this.readMem(this.regs[n], 2, pc));
      const b = s16(this.readMem(this.regs[m], 2, pc));
      const product = a * b;
      let acc = ((this.mach << 16) | (this.macl >>> 16)) | 0;
      acc = (acc + product) | 0;
      if (this.sr & SR_S) {
        if (acc > 0x7fffffff) acc = 0x7fffffff;
        if (acc < -0x80000000) acc = -0x80000000;
      }
      const full = (BigInt(this.mach >>> 0) << 32n) | BigInt(this.macl >>> 0);
      const sum = full + BigInt(product);
      this.macl = Number(sum & 0xffffffffn) >>> 0;
      this.mach = Number((sum >> 32n) & 0xffffffffn) >>> 0;
      this.regs[n] = (this.regs[n] + 2) >>> 0;
      this.regs[m] = (this.regs[m] + 2) >>> 0;
      return 3;
    }
    if (low === 0x93) return 1;
    throw new CpuException("illegal-instruction", EXCEPTION.illegalInstruction, pc, op.toString(16));
  }
  executeTwo(op, n, m, pc) {
    const low = op & 15;
    if (low <= 2) {
      const size = low === 0 ? 1 : low === 1 ? 2 : 4;
      this.writeMem(this.regs[n], size, this.regs[m], pc);
      return 1;
    }
    if (low >= 4 && low <= 6) {
      const size = low === 4 ? 1 : low === 5 ? 2 : 4;
      this.regs[n] = (this.regs[n] - size) >>> 0;
      this.writeMem(this.regs[n], size, this.regs[m], pc);
      return 1;
    }
    if (low === 7) {
      this.m = (this.regs[n] >>> 31) & 1;
      this.q = (this.regs[m] >>> 31) & 1;
      this.t = this.m ^ this.q;
      return 1;
    }
    if (low === 8) {
      this.t = (this.regs[n] & this.regs[m]) === 0 ? 1 : 0;
      return 1;
    }
    if (low === 9) {
      this.regs[n] = (this.regs[n] & this.regs[m]) >>> 0;
      return 1;
    }
    if (low === 0xa) {
      this.regs[n] = (this.regs[n] ^ this.regs[m]) >>> 0;
      return 1;
    }
    if (low === 0xb) {
      this.regs[n] = (this.regs[n] | this.regs[m]) >>> 0;
      return 1;
    }
    if (low === 0xc) {
      const a = this.regs[n];
      const b = this.regs[m];
      this.t = 0;
      for (let i = 0; i < 4; i++) {
        if (((a >>> (i * 8)) & 0xff) === ((b >>> (i * 8)) & 0xff)) this.t = 1;
      }
      return 1;
    }
    if (low === 0xd) {
      this.regs[n] = (((this.regs[m] & 0xffff) << 16) | (this.regs[n] >>> 16)) >>> 0;
      return 1;
    }
    if (low === 0xe) {
      this.macl = ((this.regs[n] & 0xffff) * (this.regs[m] & 0xffff)) >>> 0;
      return 2;
    }
    if (low === 0xf) {
      this.macl = Math.imul(s16(this.regs[n]), s16(this.regs[m])) >>> 0;
      return 2;
    }
    throw new CpuException("illegal-instruction", EXCEPTION.illegalInstruction, pc);
  }
  executeThree(op, n, m, pc) {
    const low = op & 15;
    const rn = this.regs[n] | 0;
    const rm = this.regs[m] | 0;
    if (low === 0) {
      this.t = rn === rm ? 1 : 0;
      return 1;
    }
    if (low === 2) {
      this.t = (this.regs[n] >>> 0) >= (this.regs[m] >>> 0) ? 1 : 0;
      return 1;
    }
    if (low === 3) {
      this.t = rn >= rm ? 1 : 0;
      return 1;
    }
    if (low === 4) return this.divideStep(n, m);
    if (low === 5) {
      const product = BigInt(this.regs[n] >>> 0) * BigInt(this.regs[m] >>> 0);
      this.macl = Number(product & 0xffffffffn) >>> 0;
      this.mach = Number((product >> 32n) & 0xffffffffn) >>> 0;
      return 3;
    }
    if (low === 6) {
      this.t = (this.regs[n] >>> 0) > (this.regs[m] >>> 0) ? 1 : 0;
      return 1;
    }
    if (low === 7) {
      this.t = rn > rm ? 1 : 0;
      return 1;
    }
    if (low === 8) {
      this.regs[n] = (rn - rm) >>> 0;
      return 1;
    }
    if (low === 0xa) {
      const result = rn - rm - this.t;
      this.t = (this.regs[n] >>> 0) < ((this.regs[m] >>> 0) + this.t) ? 1 : 0;
      this.regs[n] = result >>> 0;
      return 1;
    }
    if (low === 0xb) {
      const result = (rn - rm) | 0;
      const overflow = ((rn ^ rm) & (rn ^ result)) < 0;
      this.t = overflow ? 1 : 0;
      this.regs[n] = result >>> 0;
      return 1;
    }
    if (low === 0xc) {
      this.regs[n] = (rn + rm) >>> 0;
      return 1;
    }
    if (low === 0xd) {
      const product = BigInt(rn) * BigInt(rm);
      this.macl = Number(product & 0xffffffffn) >>> 0;
      this.mach = Number((product >> 32n) & 0xffffffffn) >>> 0;
      return 3;
    }
    if (low === 0xe) {
      const carry = this.t;
      const sum = (this.regs[n] >>> 0) + (this.regs[m] >>> 0) + carry;
      this.t = sum > 0xffffffff ? 1 : 0;
      this.regs[n] = sum >>> 0;
      return 1;
    }
    if (low === 0xf) {
      const result = (rn + rm) | 0;
      const overflow = ((~(rn ^ rm)) & (rn ^ result)) < 0;
      this.t = overflow ? 1 : 0;
      this.regs[n] = result >>> 0;
      return 1;
    }
    throw new CpuException("illegal-instruction", EXCEPTION.illegalInstruction, pc);
  }
  divideStep(n, m) {
    const oldQ = this.q;
    const oldT = this.t;
    let rn = this.regs[n] >>> 0;
    const rm = this.regs[m] >>> 0;
    const newQ = (rn >>> 31) & 1;
    rn = ((rn << 1) | oldT) >>> 0;
    let tmp;
    if (oldQ === 0) {
      if (this.m === 0) tmp = (rn - rm) >>> 0;
      else tmp = (rn + rm) >>> 0;
    } else if (this.m === 0) {
      tmp = (rn + rm) >>> 0;
    } else {
      tmp = (rn - rm) >>> 0;
    }
    const newQ2 = newQ;
    this.q = newQ2;
    const quotientBit = newQ2 === this.m ? ((tmp >>> 31) & 1) ^ 1 : (tmp >>> 31) & 1;
    this.t = quotientBit;
    this.regs[n] = tmp >>> 0;
    return 1;
  }
  executeFour(op, n, m, pc, wasDelaySlot) {
    const low = op & 0xff;
    const mid = (op >>> 4) & 15;
    const lowNibble = op & 15;
    if (lowNibble === 0xc || lowNibble === 0xd) {
      const shift = this.regs[m] | 0;
      const value = this.regs[n] | 0;
      if (lowNibble === 0xc) {
        if (shift >= 0) this.regs[n] = shift >= 32 ? 0 : (value >> shift) >>> 0;
        else this.regs[n] = shift <= -32 ? 0 : (value << -shift) >>> 0;
      } else if (shift >= 0) {
        this.regs[n] = shift >= 32 ? 0 : (value >>> shift) >>> 0;
      } else {
        this.regs[n] = shift <= -32 ? 0 : (value << -shift) >>> 0;
      }
      return 1;
    }
    if (low === 0x0b) {
      this.pr = (pc + 4) >>> 0;
      return this.branchDelay(this.regs[n], pc, wasDelaySlot);
    }
    if (low === 0x2b) {
      return this.branchDelay(this.regs[n], pc, wasDelaySlot);
    }
    if (low === 0x00) {
      this.t = (this.regs[n] >>> 31) & 1;
      this.regs[n] = (this.regs[n] << 1) >>> 0;
      return 1;
    }
    if (low === 0x01) {
      this.t = this.regs[n] & 1;
      this.regs[n] = this.regs[n] >>> 1;
      return 1;
    }
    if (low === 0x20) {
      this.t = (this.regs[n] >>> 31) & 1;
      this.regs[n] = (this.regs[n] << 1) >>> 0;
      return 1;
    }
    if (low === 0x21) {
      this.t = this.regs[n] & 1;
      this.regs[n] = (this.regs[n] | 0) >> 1 >>> 0;
      return 1;
    }
    if (low === 0x04) {
      this.t = (this.regs[n] >>> 31) & 1;
      this.regs[n] = rotateLeft32(this.regs[n], 1);
      return 1;
    }
    if (low === 0x05) {
      this.t = this.regs[n] & 1;
      this.regs[n] = rotateRight32(this.regs[n], 1);
      return 1;
    }
    if (low === 0x24) {
      const carry = this.t;
      this.t = (this.regs[n] >>> 31) & 1;
      this.regs[n] = ((this.regs[n] << 1) | carry) >>> 0;
      return 1;
    }
    if (low === 0x25) {
      const carry = this.t;
      this.t = this.regs[n] & 1;
      this.regs[n] = ((this.regs[n] >>> 1) | (carry << 31)) >>> 0;
      return 1;
    }
    if (low === 0x08) {
      this.regs[n] = (this.regs[n] << 2) >>> 0;
      return 1;
    }
    if (low === 0x09) {
      this.regs[n] = this.regs[n] >>> 2;
      return 1;
    }
    if (low === 0x18) {
      this.regs[n] = (this.regs[n] << 8) >>> 0;
      return 1;
    }
    if (low === 0x19) {
      this.regs[n] = this.regs[n] >>> 8;
      return 1;
    }
    if (low === 0x28) {
      this.regs[n] = (this.regs[n] << 16) >>> 0;
      return 1;
    }
    if (low === 0x29) {
      this.regs[n] = this.regs[n] >>> 16;
      return 1;
    }
    if (low === 0x10) {
      this.regs[n] = (this.regs[n] - 1) >>> 0;
      this.t = this.regs[n] === 0 ? 1 : 0;
      return 1;
    }
    if (low === 0x11) {
      this.t = (this.regs[n] | 0) >= 0 ? 1 : 0;
      return 1;
    }
    if (low === 0x15) {
      this.t = (this.regs[n] | 0) > 0 ? 1 : 0;
      return 1;
    }
    if (low === 0x1b) {
      const address = this.regs[n];
      const value = this.readMem(address, 1, pc);
      this.t = value === 0 ? 1 : 0;
      this.writeMem(address, 1, value | 0x80, pc);
      return 4;
    }
    if (lowNibble === 0xa) {
      const value = this.regs[n];
      if (mid === 0) this.mach = value >>> 0;
      else if (mid === 1) this.macl = value >>> 0;
      else if (mid === 2) this.pr = value >>> 0;
      else throw new CpuException("illegal-instruction", EXCEPTION.illegalInstruction, pc);
      return 1;
    }
    if (lowNibble === 0xe) {
      const value = this.regs[n];
      if (mid === 0) this.sr = value >>> 0;
      else if (mid === 1) this.gbr = value >>> 0;
      else if (mid === 2) this.vbr = value >>> 0;
      else if (mid === 3) this.ssr = value >>> 0;
      else if (mid === 4) this.spc = value >>> 0;
      else if (mid === 8) this.bankedRegs[0] = value >>> 0;
      else throw new CpuException("illegal-instruction", EXCEPTION.illegalInstruction, pc);
      return 1;
    }
    if (lowNibble === 0x6) {
      const value = this.readMem(this.regs[n], 4, pc);
      this.regs[n] = (this.regs[n] + 4) >>> 0;
      if (mid === 0) this.mach = value >>> 0;
      else if (mid === 1) this.macl = value >>> 0;
      else if (mid === 2) this.pr = value >>> 0;
      else throw new CpuException("illegal-instruction", EXCEPTION.illegalInstruction, pc);
      return 2;
    }
    if (lowNibble === 0x7) {
      const value = this.readMem(this.regs[n], 4, pc);
      this.regs[n] = (this.regs[n] + 4) >>> 0;
      if (mid === 0) this.sr = value >>> 0;
      else if (mid === 1) this.gbr = value >>> 0;
      else if (mid === 2) this.vbr = value >>> 0;
      else if (mid === 3) this.ssr = value >>> 0;
      else if (mid === 4) this.spc = value >>> 0;
      else throw new CpuException("illegal-instruction", EXCEPTION.illegalInstruction, pc);
      return 2;
    }
    if (lowNibble === 0x2) {
      let value;
      if (mid === 0) value = this.mach;
      else if (mid === 1) value = this.macl;
      else if (mid === 2) value = this.pr;
      else throw new CpuException("illegal-instruction", EXCEPTION.illegalInstruction, pc);
      this.regs[n] = (this.regs[n] - 4) >>> 0;
      this.writeMem(this.regs[n], 4, value, pc);
      return 1;
    }
    if (lowNibble === 0x3) {
      let value;
      if (mid === 0) value = this.sr;
      else if (mid === 1) value = this.gbr;
      else if (mid === 2) value = this.vbr;
      else if (mid === 3) value = this.ssr;
      else if (mid === 4) value = this.spc;
      else throw new CpuException("illegal-instruction", EXCEPTION.illegalInstruction, pc);
      this.regs[n] = (this.regs[n] - 4) >>> 0;
      this.writeMem(this.regs[n], 4, value, pc);
      return 1;
    }
    throw new CpuException("illegal-instruction", EXCEPTION.illegalInstruction, pc, op.toString(16));
  }
  executeSix(op, n, m, pc) {
    const low = op & 15;
    if (low <= 2) {
      const size = low === 0 ? 1 : low === 1 ? 2 : 4;
      let value = this.readMem(this.regs[m], size, pc);
      if (size === 1) value = s8(value);
      if (size === 2) value = s16(value);
      this.regs[n] = value >>> 0;
      return 1;
    }
    if (low === 3) {
      this.regs[n] = this.regs[m] >>> 0;
      return 1;
    }
    if (low >= 4 && low <= 6) {
      const size = low === 4 ? 1 : low === 5 ? 2 : 4;
      let value = this.readMem(this.regs[m], size, pc);
      if (n !== m) this.regs[m] = (this.regs[m] + size) >>> 0;
      if (size === 1) value = s8(value);
      if (size === 2) value = s16(value);
      this.regs[n] = value >>> 0;
      if (n === m) this.regs[n] = value >>> 0;
      return 1;
    }
    if (low === 7) {
      this.regs[n] = (~this.regs[m]) >>> 0;
      return 1;
    }
    if (low === 8) {
      this.regs[n] = swapBytes16(this.regs[m]) | (this.regs[m] & 0xffff0000);
      this.regs[n] = this.regs[n] >>> 0;
      return 1;
    }
    if (low === 9) {
      this.regs[n] = (((this.regs[m] & 0xffff) << 16) | (this.regs[m] >>> 16)) >>> 0;
      return 1;
    }
    if (low === 0xa) {
      const result = (0 - (this.regs[m] | 0) - this.t) | 0;
      this.t = (this.regs[m] >>> 0) + this.t > 0 ? 1 : 0;
      this.regs[n] = result >>> 0;
      return 1;
    }
    if (low === 0xb) {
      this.regs[n] = (-(this.regs[m] | 0)) >>> 0;
      return 1;
    }
    if (low === 0xc) {
      this.regs[n] = (this.regs[m] & 0xff) >>> 0;
      return 1;
    }
    if (low === 0xd) {
      this.regs[n] = (this.regs[m] & 0xffff) >>> 0;
      return 1;
    }
    if (low === 0xe) {
      this.regs[n] = s8(this.regs[m]) >>> 0;
      return 1;
    }
    if (low === 0xf) {
      this.regs[n] = s16(this.regs[m]) >>> 0;
      return 1;
    }
    throw new CpuException("illegal-instruction", EXCEPTION.illegalInstruction, pc);
  }
  executeEight(op, n, m, pc, wasDelaySlot) {
    const kind = (op >>> 8) & 15;
    const imm8 = op & 0xff;
    if (kind === 0x0) {
      const disp = op & 15;
      const rn = (op >>> 4) & 15;
      this.writeMem((this.regs[rn] + disp) >>> 0, 1, this.regs[0], pc);
      return 1;
    }
    if (kind === 0x1) {
      const disp = (op & 15) * 2;
      const rn = (op >>> 4) & 15;
      this.writeMem((this.regs[rn] + disp) >>> 0, 2, this.regs[0], pc);
      return 1;
    }
    if (kind === 0x4) {
      const disp = op & 15;
      const rm = (op >>> 4) & 15;
      this.regs[0] = s8(this.readMem((this.regs[rm] + disp) >>> 0, 1, pc)) >>> 0;
      return 1;
    }
    if (kind === 0x5) {
      const disp = (op & 15) * 2;
      const rm = (op >>> 4) & 15;
      this.regs[0] = s16(this.readMem((this.regs[rm] + disp) >>> 0, 2, pc)) >>> 0;
      return 1;
    }
    if (kind === 0x8) {
      this.t = (this.regs[0] | 0) === s8(imm8) ? 1 : 0;
      return 1;
    }
    if (kind === 0x9) {
      if (this.t) {
        if (wasDelaySlot) throw new CpuException("illegal-slot", EXCEPTION.illegalSlot, pc);
        this.pc = (pc + 4 + s8(imm8) * 2) >>> 0;
        return 3;
      }
      return 1;
    }
    if (kind === 0xb) {
      if (!this.t) {
        if (wasDelaySlot) throw new CpuException("illegal-slot", EXCEPTION.illegalSlot, pc);
        this.pc = (pc + 4 + s8(imm8) * 2) >>> 0;
        return 3;
      }
      return 1;
    }
    if (kind === 0xd) {
      if (this.t) return this.branchDelay((pc + 4 + s8(imm8) * 2) >>> 0, pc, wasDelaySlot);
      return 1;
    }
    if (kind === 0xf) {
      if (!this.t) return this.branchDelay((pc + 4 + s8(imm8) * 2) >>> 0, pc, wasDelaySlot);
      return 1;
    }
    throw new CpuException("illegal-instruction", EXCEPTION.illegalInstruction, pc);
  }
  executeTwelve(op, imm8, pc) {
    const kind = (op >>> 8) & 15;
    const gbrAddress = (this.gbr + imm8) >>> 0;
    if (kind === 0x0) {
      this.writeMem(gbrAddress, 1, this.regs[0], pc);
      return 1;
    }
    if (kind === 0x1) {
      this.writeMem((this.gbr + imm8 * 2) >>> 0, 2, this.regs[0], pc);
      return 1;
    }
    if (kind === 0x2) {
      this.writeMem((this.gbr + imm8 * 4) >>> 0, 4, this.regs[0], pc);
      return 1;
    }
    if (kind === 0x3) {
      this.raiseTrap(imm8, pc);
      return 4;
    }
    if (kind === 0x4) {
      this.regs[0] = s8(this.readMem(gbrAddress, 1, pc)) >>> 0;
      return 1;
    }
    if (kind === 0x5) {
      this.regs[0] = s16(this.readMem((this.gbr + imm8 * 2) >>> 0, 2, pc)) >>> 0;
      return 1;
    }
    if (kind === 0x6) {
      this.regs[0] = this.readMem((this.gbr + imm8 * 4) >>> 0, 4, pc) >>> 0;
      return 1;
    }
    if (kind === 0x7) {
      const disp = s8(imm8) * 4;
      const address = (((pc + 4) & ~3) + disp) >>> 0;
      this.regs[0] = address;
      return 1;
    }
    if (kind === 0x8) {
      this.t = (this.regs[0] & imm8) === 0 ? 1 : 0;
      return 1;
    }
    if (kind === 0x9) {
      this.regs[0] = (this.regs[0] & imm8) >>> 0;
      return 1;
    }
    if (kind === 0xa) {
      this.regs[0] = (this.regs[0] ^ imm8) >>> 0;
      return 1;
    }
    if (kind === 0xb) {
      this.regs[0] = (this.regs[0] | imm8) >>> 0;
      return 1;
    }
    if (kind === 0xc || kind === 0xd || kind === 0xe || kind === 0xf) {
      const address = (this.gbr + this.regs[0]) >>> 0;
      let value = this.readMem(address, 1, pc);
      if (kind === 0xc) this.t = (value & imm8) === 0 ? 1 : 0;
      else if (kind === 0xd) value &= imm8;
      else if (kind === 0xe) value ^= imm8;
      else value |= imm8;
      if (kind !== 0xc) this.writeMem(address, 1, value, pc);
      return 3;
    }
    throw new CpuException("illegal-instruction", EXCEPTION.illegalInstruction, pc);
  }
  snapshotRegisters() {
    return {
      name: this.name,
      regs: [...this.regs],
      pc: this.pc >>> 0,
      pr: this.pr >>> 0,
      gbr: this.gbr >>> 0,
      vbr: this.vbr >>> 0,
      mach: this.mach >>> 0,
      macl: this.macl >>> 0,
      sr: this.sr >>> 0,
      spc: this.spc >>> 0,
      ssr: this.ssr >>> 0,
      t: this.t,
      q: this.q,
      m: this.m,
      cycles: this.cycles,
      instructions: this.instructions,
      halted: this.halted,
      sleeping: this.sleeping,
    };
  }
  serialize() {
    return {
      ...this.snapshotRegisters(),
      bankedRegs: [...this.bankedRegs],
      sgr: this.sgr,
      dbr: this.dbr,
      delayTarget: this.delayTarget,
      inDelaySlot: this.inDelaySlot,
      exceptionCount: this.exceptionCount,
      lastException: this.lastException,
    };
  }
  deserialize(state) {
    this.regs.set(state.regs);
    this.bankedRegs.set(state.bankedRegs ?? []);
    this.pc = state.pc >>> 0;
    this.pr = state.pr >>> 0;
    this.gbr = state.gbr >>> 0;
    this.vbr = state.vbr >>> 0;
    this.mach = state.mach >>> 0;
    this.macl = state.macl >>> 0;
    this.sr = state.sr >>> 0;
    this.spc = state.spc >>> 0;
    this.ssr = state.ssr >>> 0;
    this.sgr = state.sgr ?? 0;
    this.dbr = state.dbr ?? 0;
    this.cycles = state.cycles ?? 0;
    this.instructions = state.instructions ?? 0;
    this.halted = Boolean(state.halted);
    this.sleeping = Boolean(state.sleeping);
    this.delayTarget = state.delayTarget ?? null;
    this.inDelaySlot = Boolean(state.inDelaySlot);
    this.exceptionCount = state.exceptionCount ?? 0;
    this.lastException = state.lastException ?? null;
  }
}
export class DualSH2 {
  constructor(bus, interrupts) {
    this.master = new SH2(bus, { name: "master", interrupts });
    this.slave = new SH2(bus, { name: "slave", interrupts });
    this.slaveEnabled = false;
    this.slave.halted = true;
    this.sharedCycles = 0;
    this.contentionCycles = 0;
  }
  enableSlave(pc, sp) {
    this.slaveEnabled = true;
    this.slave.halted = false;
    if (pc !== undefined) this.slave.pc = pc >>> 0;
    if (sp !== undefined) this.slave.regs[15] = sp >>> 0;
  }
  disableSlave() {
    this.slaveEnabled = false;
    this.slave.halted = true;
  }
  stepBoth() {
    const masterResult = this.master.step();
    let slaveResult = null;
    if (this.slaveEnabled && !this.slave.halted) {
      slaveResult = this.slave.step();
      if (this.master.lastPc === this.slave.lastPc) this.contentionCycles++;
    }
    this.sharedCycles += Math.max(masterResult.cycles ?? 1, slaveResult?.cycles ?? 0);
    return { master: masterResult, slave: slaveResult };
  }
  runCycles(cycleBudget) {
    const start = this.sharedCycles;
    let steps = 0;
    while (this.sharedCycles - start < cycleBudget) {
      this.stepBoth();
      steps++;
      if (steps > cycleBudget * 4 + 4096) break;
    }
    return { steps, cycles: this.sharedCycles - start };
  }
  reset(masterPc, masterSp, slavePc, slaveSp) {
    this.master.reset(masterPc, masterSp);
    this.slave.reset(slavePc ?? masterPc, slaveSp ?? masterSp);
    this.slave.halted = !this.slaveEnabled;
    this.sharedCycles = 0;
    this.contentionCycles = 0;
  }
  serialize() {
    return {
      master: this.master.serialize(),
      slave: this.slave.serialize(),
      slaveEnabled: this.slaveEnabled,
      sharedCycles: this.sharedCycles,
      contentionCycles: this.contentionCycles,
    };
  }
  deserialize(state) {
    this.master.deserialize(state.master);
    this.slave.deserialize(state.slave);
    this.slaveEnabled = Boolean(state.slaveEnabled);
    this.sharedCycles = state.sharedCycles ?? 0;
    this.contentionCycles = state.contentionCycles ?? 0;
  }
}
