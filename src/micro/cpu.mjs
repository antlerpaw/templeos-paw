import {
  FLAG_C, FLAG_H, FLAG_N, FLAG_Z, IO, IRQ_VECTORS, OPCODE_BY_CODE,
  REG8_NAMES, STACK_TOP,
} from "./constants.mjs";
import { Rng, hex, s8, swapNibbles } from "./util.mjs";

export class Cpu {
  constructor(memory, options = {}) {
    this.memory = memory;
    this.rng = options.rng ?? new Rng(0x5eed);
    this.onIoOut = options.onIoOut ?? null;
    this.onIoIn = options.onIoIn ?? null;
    this.reset();
  }
  reset() {
    this.a = 0;
    this.b = 0;
    this.c = 0;
    this.d = 0;
    this.e = 0;
    this.h = 0;
    this.l = 0;
    this.f = 0;
    this.sp = STACK_TOP;
    this.pc = 0;
    this.ix = 0;
    this.iy = 0;
    this.ime = false;
    this.imeDelay = 0;
    this.halted = false;
    this.stopped = false;
    this.cycles = 0;
    this.instructions = 0;
    this.irqFlag = 0;
    this.irqEnable = 0;
    this.timerDiv = 0;
    this.timerCount = 0;
    this.timerModulo = 0;
    this.timerCtrl = 0;
    this.timerAccum = 0;
    this.divAccum = 0;
    this.serialData = 0;
    this.serialOut = [];
    this.lastOpcode = -1;
    this.trace = [];
    this.traceEnabled = false;
    this.traceLimit = 512;
  }
  get bc() { return (this.b << 8) | this.c; }
  set bc(v) { this.b = (v >> 8) & 0xff; this.c = v & 0xff; }
  get de() { return (this.d << 8) | this.e; }
  set de(v) { this.d = (v >> 8) & 0xff; this.e = v & 0xff; }
  get hl() { return (this.h << 8) | this.l; }
  set hl(v) { this.h = (v >> 8) & 0xff; this.l = v & 0xff; }
  get af() { return (this.a << 8) | (this.f & 0xf0); }
  set af(v) { this.a = (v >> 8) & 0xff; this.f = v & 0xf0; }
  get flagZ() { return (this.f & FLAG_Z) !== 0; }
  get flagN() { return (this.f & FLAG_N) !== 0; }
  get flagH() { return (this.f & FLAG_H) !== 0; }
  get flagC() { return (this.f & FLAG_C) !== 0; }
  setFlag(flag, on) {
    this.f = on ? (this.f | flag) & 0xf0 : this.f & ~flag & 0xf0;
  }
  setFlags({ z, n, h, c }) {
    if (z !== undefined) this.setFlag(FLAG_Z, z);
    if (n !== undefined) this.setFlag(FLAG_N, n);
    if (h !== undefined) this.setFlag(FLAG_H, h);
    if (c !== undefined) this.setFlag(FLAG_C, c);
  }
  getReg(code) {
    switch (code & 7) {
      case 0: return this.a;
      case 1: return this.b;
      case 2: return this.c;
      case 3: return this.d;
      case 4: return this.e;
      case 5: return this.h;
      case 6: return this.l;
      default: return this.memory.read(this.hl);
    }
  }
  setReg(code, value) {
    const v = value & 0xff;
    switch (code & 7) {
      case 0: this.a = v; break;
      case 1: this.b = v; break;
      case 2: this.c = v; break;
      case 3: this.d = v; break;
      case 4: this.e = v; break;
      case 5: this.h = v; break;
      case 6: this.l = v; break;
      default: this.memory.write(this.hl, v); break;
    }
  }
  getPair(code) {
    switch (code) {
      case 0: return this.bc;
      case 1: return this.de;
      case 2: return this.hl;
      case 3: return this.af;
      case 4: return this.sp;
      case 5: return this.ix;
      case 6: return this.iy;
      default: throw new Error(`bad pair ${code}`);
    }
  }
  setPair(code, value) {
    const v = value & 0xffff;
    switch (code) {
      case 0: this.bc = v; break;
      case 1: this.de = v; break;
      case 2: this.hl = v; break;
      case 3: this.af = v; break;
      case 4: this.sp = v; break;
      case 5: this.ix = v; break;
      case 6: this.iy = v; break;
      default: throw new Error(`bad pair ${code}`);
    }
  }
  fetch8() {
    const value = this.memory.read(this.pc);
    this.pc = (this.pc + 1) & 0xffff;
    return value;
  }
  fetch16() {
    const lo = this.fetch8();
    const hi = this.fetch8();
    return lo | (hi << 8);
  }
  push16(value) {
    this.sp = (this.sp - 1) & 0xffff;
    this.memory.write(this.sp, (value >> 8) & 0xff);
    this.sp = (this.sp - 1) & 0xffff;
    this.memory.write(this.sp, value & 0xff);
  }
  pop16() {
    const lo = this.memory.read(this.sp);
    this.sp = (this.sp + 1) & 0xffff;
    const hi = this.memory.read(this.sp);
    this.sp = (this.sp + 1) & 0xffff;
    return lo | (hi << 8);
  }
  requestInterrupt(irq) {
    this.irqFlag |= 1 << irq;
    if (this.halted) this.halted = false;
  }
  pendingInterrupts() {
    return this.irqFlag & this.irqEnable & 0x3f;
  }
  serviceInterrupt() {
    const pending = this.pendingInterrupts();
    if (!this.ime || pending === 0) return 0;
    let irq = 0;
    while (((pending >> irq) & 1) === 0) irq++;
    this.irqFlag &= ~(1 << irq);
    this.ime = false;
    this.halted = false;
    this.push16(this.pc);
    this.pc = IRQ_VECTORS[irq];
    this.cycles += 20;
    return 20;
  }
  tickTimers(cycles) {
    this.divAccum += cycles;
    while (this.divAccum >= 256) {
      this.divAccum -= 256;
      this.timerDiv = (this.timerDiv + 1) & 0xff;
    }
    if ((this.timerCtrl & 0x04) === 0) return;
    const periods = [1024, 16, 64, 256];
    const period = periods[this.timerCtrl & 0x03];
    this.timerAccum += cycles;
    while (this.timerAccum >= period) {
      this.timerAccum -= period;
      this.timerCount = (this.timerCount + 1) & 0xff;
      if (this.timerCount === 0) {
        this.timerCount = this.timerModulo;
        this.requestInterrupt(1);
      }
    }
  }
  readIo(offset) {
    switch (offset) {
      case IO.TIMER_DIV: return this.timerDiv;
      case IO.TIMER_COUNT: return this.timerCount;
      case IO.TIMER_MODULO: return this.timerModulo;
      case IO.TIMER_CTRL: return this.timerCtrl | 0xf8;
      case IO.IRQ_FLAG: return this.irqFlag | 0xe0;
      case IO.IRQ_ENABLE: return this.irqEnable;
      case IO.SERIAL_DATA: return this.serialData;
      case IO.RANDOM: return this.rng.nextU8();
      default: return null;
    }
  }
  writeIo(offset, value) {
    switch (offset) {
      case IO.TIMER_DIV: this.timerDiv = 0; this.divAccum = 0; return true;
      case IO.TIMER_COUNT: this.timerCount = value; return true;
      case IO.TIMER_MODULO: this.timerModulo = value; return true;
      case IO.TIMER_CTRL: this.timerCtrl = value & 0x07; return true;
      case IO.IRQ_FLAG: this.irqFlag = value & 0x3f; return true;
      case IO.IRQ_ENABLE: this.irqEnable = value & 0x3f; return true;
      case IO.SERIAL_DATA: this.serialData = value; return true;
      case IO.SERIAL_CTRL:
        if (value & 0x80) {
          this.serialOut.push(this.serialData);
          this.requestInterrupt(3);
        }
        return true;
      default: return false;
    }
  }
  aluAdd(value, carryIn = 0) {
    const sum = this.a + value + carryIn;
    this.setFlags({
      z: (sum & 0xff) === 0,
      n: false,
      h: ((this.a & 0x0f) + (value & 0x0f) + carryIn) > 0x0f,
      c: sum > 0xff,
    });
    this.a = sum & 0xff;
  }
  aluSub(value, carryIn = 0, keepA = false) {
    const diff = this.a - value - carryIn;
    this.setFlags({
      z: (diff & 0xff) === 0,
      n: true,
      h: ((this.a & 0x0f) - (value & 0x0f) - carryIn) < 0,
      c: diff < 0,
    });
    if (!keepA) this.a = diff & 0xff;
  }
  aluLogic(value, op) {
    if (op === "and") this.a &= value;
    else if (op === "or") this.a |= value;
    else this.a ^= value;
    this.a &= 0xff;
    this.setFlags({ z: this.a === 0, n: false, h: op === "and", c: false });
  }
  inc8(value) {
    const result = (value + 1) & 0xff;
    this.setFlags({
      z: result === 0, n: false, h: (value & 0x0f) === 0x0f,
    });
    return result;
  }
  dec8(value) {
    const result = (value - 1) & 0xff;
    this.setFlags({
      z: result === 0, n: true, h: (value & 0x0f) === 0,
    });
    return result;
  }
  addHl(value) {
    const sum = this.hl + value;
    this.setFlags({
      n: false,
      h: ((this.hl & 0x0fff) + (value & 0x0fff)) > 0x0fff,
      c: sum > 0xffff,
    });
    this.hl = sum & 0xffff;
  }
  addSpE8(offset) {
    const e = s8(offset);
    const result = (this.sp + e) & 0xffff;
    this.setFlags({
      z: false, n: false,
      h: ((this.sp & 0x0f) + (offset & 0x0f)) > 0x0f,
      c: ((this.sp & 0xff) + offset) > 0xff,
    });
    return result;
  }
  condition(name) {
    if (name.endsWith("_NZ")) return !this.flagZ;
    if (name.endsWith("_Z")) return this.flagZ;
    if (name.endsWith("_NC")) return !this.flagC;
    if (name.endsWith("_C")) return this.flagC;
    return true;
  }
  daa() {
    let correction = 0;
    let carry = this.flagC;
    if (this.flagH || (!this.flagN && (this.a & 0x0f) > 9)) correction |= 0x06;
    if (this.flagC || (!this.flagN && this.a > 0x99)) {
      correction |= 0x60;
      carry = true;
    }
    this.a = this.flagN
      ? (this.a - correction) & 0xff
      : (this.a + correction) & 0xff;
    this.setFlags({ z: this.a === 0, h: false, c: carry });
  }
  shiftOp(name, value) {
    let result;
    let carry = false;
    if (name === "SLA_R") {
      carry = (value & 0x80) !== 0;
      result = (value << 1) & 0xff;
    } else if (name === "SRA_R") {
      carry = (value & 0x01) !== 0;
      result = (value >> 1) | (value & 0x80);
    } else if (name === "SRL_R") {
      carry = (value & 0x01) !== 0;
      result = value >> 1;
    } else if (name === "ROL_R") {
      carry = (value & 0x80) !== 0;
      result = ((value << 1) | (this.flagC ? 1 : 0)) & 0xff;
    } else if (name === "ROR_R") {
      carry = (value & 0x01) !== 0;
      result = (value >> 1) | (this.flagC ? 0x80 : 0);
    } else {
      result = swapNibbles(value);
    }
    this.setFlags({ z: result === 0, n: false, h: false, c: carry });
    return result & 0xff;
  }
  step() {
    const irqCycles = this.serviceInterrupt();
    if (irqCycles > 0) {
      this.tickTimers(irqCycles);
      return irqCycles;
    }
    if (this.stopped) {
      this.cycles += 4;
      this.tickTimers(4);
      return 4;
    }
    if (this.halted) {
      if (this.pendingInterrupts() !== 0) this.halted = false;
      else {
        this.cycles += 4;
        this.tickTimers(4);
        return 4;
      }
    }
    const startPc = this.pc;
    const code = this.fetch8();
    const op = OPCODE_BY_CODE[code];
    if (!op) throw new Error(`unknown opcode ${code} at ${startPc}`);
    this.lastOpcode = code;
    let extraCycles = 0;
    const name = op.mnemonic;
    switch (name) {
      case "NOP": case "PREFIX": break;
      case "HALT": this.halted = true; break;
      case "STOP": this.stopped = true; break;
      case "EI": this.imeDelay = 2; break;
      case "DI": this.ime = false; this.imeDelay = 0; break;
      case "RET": this.pc = this.pop16(); break;
      case "RETI": this.pc = this.pop16(); this.ime = true; break;
      case "RET_NZ": case "RET_Z": case "RET_NC": case "RET_C":
        if (this.condition(name)) { this.pc = this.pop16(); extraCycles = 12; }
        break;
      case "LD_R_N8": {
        const reg = this.fetch8();
        this.setReg(reg, this.fetch8());
        break;
      }
      case "LD_R_R": {
        const packed = this.fetch8();
        this.setReg(packed >> 4, this.getReg(packed & 7));
        break;
      }
      case "LD_R_ADDR": {
        const reg = this.fetch8();
        this.setReg(reg, this.memory.read(this.fetch16()));
        break;
      }
      case "LD_ADDR_R": {
        const reg = this.fetch8();
        const addr = this.fetch16();
        this.memory.write(addr, this.getReg(reg));
        break;
      }
      case "LD_RR_N16": {
        const pair = this.fetch8();
        this.setPair(pair, this.fetch16());
        break;
      }
      case "LD_R_HL": this.setReg(this.fetch8(), this.memory.read(this.hl)); break;
      case "LD_HL_R": this.memory.write(this.hl, this.getReg(this.fetch8())); break;
      case "LD_R_HLI": {
        const reg = this.fetch8();
        this.setReg(reg, this.memory.read(this.hl));
        this.hl = (this.hl + 1) & 0xffff;
        break;
      }
      case "LD_HLI_R": {
        const reg = this.fetch8();
        this.memory.write(this.hl, this.getReg(reg));
        this.hl = (this.hl + 1) & 0xffff;
        break;
      }
      case "LD_R_HLD": {
        const reg = this.fetch8();
        this.setReg(reg, this.memory.read(this.hl));
        this.hl = (this.hl - 1) & 0xffff;
        break;
      }
      case "LD_HLD_R": {
        const reg = this.fetch8();
        this.memory.write(this.hl, this.getReg(reg));
        this.hl = (this.hl - 1) & 0xffff;
        break;
      }
      case "LD_R_DE": this.setReg(this.fetch8(), this.memory.read(this.de)); break;
      case "LD_DE_R": this.memory.write(this.de, this.getReg(this.fetch8())); break;
      case "LD_R_BC": this.setReg(this.fetch8(), this.memory.read(this.bc)); break;
      case "LD_BC_R": this.memory.write(this.bc, this.getReg(this.fetch8())); break;
      case "LD_SP_HL": this.sp = this.hl; break;
      case "LD_ADDR_SP": this.memory.write16(this.fetch16(), this.sp); break;
      case "LD_HL_ADDR": this.hl = this.memory.read16(this.fetch16()); break;
      case "LD_ADDR_HL": this.memory.write16(this.fetch16(), this.hl); break;
      case "ADD_R": this.aluAdd(this.getReg(this.fetch8())); break;
      case "ADD_N8": this.aluAdd(this.fetch8()); break;
      case "ADC_R": this.aluAdd(this.getReg(this.fetch8()), this.flagC ? 1 : 0); break;
      case "ADC_N8": this.aluAdd(this.fetch8(), this.flagC ? 1 : 0); break;
      case "SUB_R": this.aluSub(this.getReg(this.fetch8())); break;
      case "SUB_N8": this.aluSub(this.fetch8()); break;
      case "SBC_R": this.aluSub(this.getReg(this.fetch8()), this.flagC ? 1 : 0); break;
      case "SBC_N8": this.aluSub(this.fetch8(), this.flagC ? 1 : 0); break;
      case "AND_R": this.aluLogic(this.getReg(this.fetch8()), "and"); break;
      case "AND_N8": this.aluLogic(this.fetch8(), "and"); break;
      case "XOR_R": this.aluLogic(this.getReg(this.fetch8()), "xor"); break;
      case "XOR_N8": this.aluLogic(this.fetch8(), "xor"); break;
      case "OR_R": this.aluLogic(this.getReg(this.fetch8()), "or"); break;
      case "OR_N8": this.aluLogic(this.fetch8(), "or"); break;
      case "CP_R": this.aluSub(this.getReg(this.fetch8()), 0, true); break;
      case "CP_N8": this.aluSub(this.fetch8(), 0, true); break;
      case "INC_R": {
        const reg = this.fetch8();
        this.setReg(reg, this.inc8(this.getReg(reg)));
        break;
      }
      case "DEC_R": {
        const reg = this.fetch8();
        this.setReg(reg, this.dec8(this.getReg(reg)));
        break;
      }
      case "INC_RR": {
        const pair = this.fetch8();
        this.setPair(pair, (this.getPair(pair) + 1) & 0xffff);
        break;
      }
      case "DEC_RR": {
        const pair = this.fetch8();
        this.setPair(pair, (this.getPair(pair) - 1) & 0xffff);
        break;
      }
      case "ADD_HL_RR": this.addHl(this.getPair(this.fetch8())); break;
      case "ADD_SP_E8": this.sp = this.addSpE8(this.fetch8()); break;
      case "LD_HL_SP_E8": this.hl = this.addSpE8(this.fetch8()); break;
      case "JP_ADDR": this.pc = this.fetch16(); break;
      case "JP_NZ": case "JP_Z": case "JP_NC": case "JP_C": {
        const addr = this.fetch16();
        if (this.condition(name)) { this.pc = addr; extraCycles = 4; }
        break;
      }
      case "JP_HL": this.pc = this.hl; break;
      case "JR_REL": {
        const offset = s8(this.fetch8());
        this.pc = (this.pc + offset) & 0xffff;
        break;
      }
      case "JR_NZ": case "JR_Z": case "JR_NC": case "JR_C": {
        const offset = s8(this.fetch8());
        if (this.condition(name)) {
          this.pc = (this.pc + offset) & 0xffff;
          extraCycles = 4;
        }
        break;
      }
      case "DJNZ": {
        const offset = s8(this.fetch8());
        this.b = (this.b - 1) & 0xff;
        if (this.b !== 0) {
          this.pc = (this.pc + offset) & 0xffff;
          extraCycles = 4;
        }
        break;
      }
      case "LOOP_C": {
        const offset = s8(this.fetch8());
        this.c = (this.c - 1) & 0xff;
        if (this.c !== 0) {
          this.pc = (this.pc + offset) & 0xffff;
          extraCycles = 4;
        }
        break;
      }
      case "CALL_ADDR": {
        const addr = this.fetch16();
        this.push16(this.pc);
        this.pc = addr;
        break;
      }
      case "CALL_NZ": case "CALL_Z": case "CALL_NC": case "CALL_C": {
        const addr = this.fetch16();
        if (this.condition(name)) {
          this.push16(this.pc);
          this.pc = addr;
          extraCycles = 12;
        }
        break;
      }
      case "PUSH_RR": this.push16(this.getPair(this.fetch8())); break;
      case "POP_RR": this.setPair(this.fetch8(), this.pop16()); break;
      case "RST": {
        const vector = this.fetch8() & 0x38;
        this.push16(this.pc);
        this.pc = vector;
        break;
      }
      case "SLA_R": case "SRA_R": case "SRL_R":
      case "ROL_R": case "ROR_R": case "SWAP_R": {
        const reg = this.fetch8();
        this.setReg(reg, this.shiftOp(name, this.getReg(reg)));
        break;
      }
      case "BIT_R": {
        const packed = this.fetch8();
        const bit = (packed >> 4) & 7;
        const value = this.getReg(packed & 7);
        this.setFlags({ z: ((value >> bit) & 1) === 0, n: false, h: true });
        break;
      }
      case "RES_R": {
        const packed = this.fetch8();
        const reg = packed & 7;
        this.setReg(reg, this.getReg(reg) & ~(1 << ((packed >> 4) & 7)));
        break;
      }
      case "SET_R": {
        const packed = this.fetch8();
        const reg = packed & 7;
        this.setReg(reg, this.getReg(reg) | (1 << ((packed >> 4) & 7)));
        break;
      }
      case "RLCA": {
        const carry = (this.a & 0x80) !== 0;
        this.a = ((this.a << 1) | (carry ? 1 : 0)) & 0xff;
        this.setFlags({ z: false, n: false, h: false, c: carry });
        break;
      }
      case "RRCA": {
        const carry = (this.a & 0x01) !== 0;
        this.a = (this.a >> 1) | (carry ? 0x80 : 0);
        this.setFlags({ z: false, n: false, h: false, c: carry });
        break;
      }
      case "RLA": {
        const carry = (this.a & 0x80) !== 0;
        this.a = ((this.a << 1) | (this.flagC ? 1 : 0)) & 0xff;
        this.setFlags({ z: false, n: false, h: false, c: carry });
        break;
      }
      case "RRA": {
        const carry = (this.a & 0x01) !== 0;
        this.a = (this.a >> 1) | (this.flagC ? 0x80 : 0);
        this.setFlags({ z: false, n: false, h: false, c: carry });
        break;
      }
      case "CPL": this.a ^= 0xff; this.setFlags({ n: true, h: true }); break;
      case "SCF": this.setFlags({ n: false, h: false, c: true }); break;
      case "CCF": this.setFlags({ n: false, h: false, c: !this.flagC }); break;
      case "DAA": this.daa(); break;
      case "EX_DE_HL": {
        const tmp = this.de;
        this.de = this.hl;
        this.hl = tmp;
        break;
      }
      case "SWAP_RR": {
        const tmp = this.bc;
        this.bc = this.de;
        this.de = tmp;
        break;
      }
      case "IN_A_PORT": {
        const port = this.fetch8();
        this.a = this.onIoIn ? this.onIoIn(port) & 0xff : 0xff;
        break;
      }
      case "OUT_PORT_A": {
        const port = this.fetch8();
        if (this.onIoOut) this.onIoOut(port, this.a);
        break;
      }
      case "LD_A_IO": this.a = this.memory.read(0xd000 + this.fetch8()); break;
      case "LD_IO_A": this.memory.write(0xd000 + this.fetch8(), this.a); break;
      case "MUL_R": {
        const value = this.getReg(this.fetch8());
        const product = this.a * value;
        this.hl = product & 0xffff;
        this.a = product & 0xff;
        this.setFlags({ z: product === 0, n: false, h: false, c: product > 0xff });
        break;
      }
      case "DIV_R": {
        const value = this.getReg(this.fetch8());
        if (value === 0) {
          this.setFlags({ z: true, n: false, h: false, c: true });
        } else {
          this.b = Math.floor(this.a / value);
          this.a = this.a % value;
          this.setFlags({ z: this.b === 0, n: false, h: false, c: false });
        }
        break;
      }
      case "MOD_R": {
        const value = this.getReg(this.fetch8());
        this.a = value === 0 ? this.a : this.a % value;
        this.setFlags({ z: this.a === 0, n: false, h: false, c: value === 0 });
        break;
      }
      case "NEG": {
        const old = this.a;
        this.a = (-old) & 0xff;
        this.setFlags({ z: this.a === 0, n: true, h: (old & 0x0f) !== 0, c: old !== 0 });
        break;
      }
      case "SEX_A": {
        this.hl = this.a >= 0x80 ? 0xff00 | this.a : this.a;
        this.setFlags({ z: this.a === 0, n: this.a >= 0x80 });
        break;
      }
      case "LD_A_RND": this.a = this.rng.nextU8(); break;
      case "WAIT_VBLANK": this.halted = true; break;
      case "PUSH_ALL":
        this.push16(this.af);
        this.push16(this.bc);
        this.push16(this.de);
        this.push16(this.hl);
        break;
      case "POP_ALL":
        this.hl = this.pop16();
        this.de = this.pop16();
        this.bc = this.pop16();
        this.af = this.pop16();
        break;
      case "LD_R_IXD": {
        const reg = this.fetch8();
        const disp = s8(this.fetch8());
        this.setReg(reg, this.memory.read((this.ix + disp) & 0xffff));
        break;
      }
      case "LD_IXD_R": {
        const disp = s8(this.fetch8());
        const reg = this.fetch8();
        this.memory.write((this.ix + disp) & 0xffff, this.getReg(reg));
        break;
      }
      case "LD_R_IYD": {
        const reg = this.fetch8();
        const disp = s8(this.fetch8());
        this.setReg(reg, this.memory.read((this.iy + disp) & 0xffff));
        break;
      }
      case "LD_IYD_R": {
        const disp = s8(this.fetch8());
        const reg = this.fetch8();
        this.memory.write((this.iy + disp) & 0xffff, this.getReg(reg));
        break;
      }
      case "INC_ADDR": {
        const addr = this.fetch16();
        this.memory.write(addr, this.inc8(this.memory.read(addr)));
        break;
      }
      case "DEC_ADDR": {
        const addr = this.fetch16();
        this.memory.write(addr, this.dec8(this.memory.read(addr)));
        break;
      }
      case "LD_ADDR_N8": {
        const addr = this.fetch16();
        this.memory.write(addr, this.fetch8());
        break;
      }
      default: throw new Error(`unimplemented ${name}`);
    }
    const total = op.cycles + extraCycles;
    this.cycles += total;
    this.instructions++;
    this.tickTimers(total);
    if (this.imeDelay > 0) {
      this.imeDelay--;
      if (this.imeDelay === 0) this.ime = true;
    }
    if (this.traceEnabled) {
      this.trace.push({ pc: startPc, opcode: code, mnemonic: name, cycles: total });
      if (this.trace.length > this.traceLimit) this.trace.shift();
    }
    return total;
  }
  run(maxCycles) {
    let spent = 0;
    while (spent < maxCycles) spent += this.step();
    return spent;
  }
  runInstructions(count) {
    let spent = 0;
    for (let i = 0; i < count; i++) spent += this.step();
    return spent;
  }
  snapshot() {
    return {
      a: this.a, b: this.b, c: this.c, d: this.d, e: this.e,
      h: this.h, l: this.l, f: this.f, sp: this.sp, pc: this.pc,
      ix: this.ix, iy: this.iy, ime: this.ime, halted: this.halted,
      stopped: this.stopped, cycles: this.cycles,
      instructions: this.instructions, irqFlag: this.irqFlag,
      irqEnable: this.irqEnable, timerDiv: this.timerDiv,
      timerCount: this.timerCount, timerModulo: this.timerModulo,
      timerCtrl: this.timerCtrl, rngState: this.rng.snapshot(),
    };
  }
  restore(state) {
    Object.assign(this, {
      a: state.a, b: state.b, c: state.c, d: state.d, e: state.e,
      h: state.h, l: state.l, f: state.f & 0xf0, sp: state.sp,
      pc: state.pc, ix: state.ix, iy: state.iy, ime: state.ime,
      halted: state.halted, stopped: state.stopped,
      cycles: state.cycles, instructions: state.instructions,
      irqFlag: state.irqFlag, irqEnable: state.irqEnable,
      timerDiv: state.timerDiv, timerCount: state.timerCount,
      timerModulo: state.timerModulo, timerCtrl: state.timerCtrl,
    });
    if (state.rngState !== undefined) this.rng.restore(state.rngState);
  }
  registersText() {
    const flags = `${this.flagZ ? "Z" : "-"}${this.flagN ? "N" : "-"}${this.flagH ? "H" : "-"}${this.flagC ? "C" : "-"}`;
    return [
      `A=${hex(this.a)} F=${hex(this.f)} [${flags}]`,
      `BC=${hex(this.bc, 4)} DE=${hex(this.de, 4)} HL=${hex(this.hl, 4)}`,
      `SP=${hex(this.sp, 4)} PC=${hex(this.pc, 4)} IX=${hex(this.ix, 4)} IY=${hex(this.iy, 4)}`,
      `IME=${this.ime ? 1 : 0} HALT=${this.halted ? 1 : 0} cycles=${this.cycles}`,
    ].join(" ");
  }
  regName(code) {
    return REG8_NAMES[code & 7];
  }
}
