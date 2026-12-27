import {
  FLAG_C,
  FLAG_H,
  FLAG_N,
  FLAG_Z,
  HH2Error,
  hex,
  signExtend8,
} from "./constants.mjs";
import { OPCODES, CB_OPCODES } from "./opcodes.mjs";
export class Cpu {
  constructor(bus) {
    this.bus = bus;
    this.a = 0;
    this.f = 0;
    this.b = 0;
    this.c = 0;
    this.d = 0;
    this.e = 0;
    this.h = 0;
    this.l = 0;
    this.sp = 0xfffe;
    this.pc = 0x0100;
    this.ime = false;
    this.imeDelay = 0;
    this.halted = false;
    this.stopped = false;
    this.haltBug = false;
    this.totalCycles = 0;
    this.instructionsExecuted = 0;
    this.lastOpcode = 0;
    this.lastPc = 0;
    this.strictIllegal = true;
  }
  reset(colorMode = true) {
    this.a = colorMode ? 0x11 : 0x01;
    this.f = 0xb0;
    this.b = 0x00;
    this.c = 0x13;
    this.d = 0x00;
    this.e = 0xd8;
    this.h = 0x01;
    this.l = 0x4d;
    this.sp = 0xfffe;
    this.pc = 0x0100;
    this.ime = false;
    this.imeDelay = 0;
    this.halted = false;
    this.stopped = false;
    this.haltBug = false;
    this.totalCycles = 0;
    this.instructionsExecuted = 0;
    this.lastOpcode = 0;
    this.lastPc = this.pc;
  }
  get af() {
    return (this.a << 8) | (this.f & 0xf0);
  }
  set af(value) {
    this.a = (value >> 8) & 0xff;
    this.f = value & 0xf0;
  }
  get bc() {
    return (this.b << 8) | this.c;
  }
  set bc(value) {
    this.b = (value >> 8) & 0xff;
    this.c = value & 0xff;
  }
  get de() {
    return (this.d << 8) | this.e;
  }
  set de(value) {
    this.d = (value >> 8) & 0xff;
    this.e = value & 0xff;
  }
  get hl() {
    return (this.h << 8) | this.l;
  }
  set hl(value) {
    this.h = (value >> 8) & 0xff;
    this.l = value & 0xff;
  }
  get flagZ() {
    return (this.f & FLAG_Z) !== 0;
  }
  get flagN() {
    return (this.f & FLAG_N) !== 0;
  }
  get flagH() {
    return (this.f & FLAG_H) !== 0;
  }
  get flagC() {
    return (this.f & FLAG_C) !== 0;
  }
  setFlags(z, n, h, c) {
    let flags = 0;
    if (z) flags |= FLAG_Z;
    if (n) flags |= FLAG_N;
    if (h) flags |= FLAG_H;
    if (c) flags |= FLAG_C;
    this.f = flags;
  }
  readRegister(index) {
    switch (index) {
      case 0: return this.b;
      case 1: return this.c;
      case 2: return this.d;
      case 3: return this.e;
      case 4: return this.h;
      case 5: return this.l;
      case 6: return this.bus.read(this.hl);
      case 7: return this.a;
      default: throw new HH2Error(`invalid register index ${index}`, "BAD_REGISTER");
    }
  }
  writeRegister(index, value) {
    const byte = value & 0xff;
    switch (index) {
      case 0: this.b = byte; break;
      case 1: this.c = byte; break;
      case 2: this.d = byte; break;
      case 3: this.e = byte; break;
      case 4: this.h = byte; break;
      case 5: this.l = byte; break;
      case 6: this.bus.write(this.hl, byte); break;
      case 7: this.a = byte; break;
      default: throw new HH2Error(`invalid register index ${index}`, "BAD_REGISTER");
    }
  }
  readPair(index) {
    switch (index) {
      case 0: return this.bc;
      case 1: return this.de;
      case 2: return this.hl;
      case 3: return this.sp;
      default: throw new HH2Error(`invalid pair index ${index}`, "BAD_REGISTER");
    }
  }
  writePair(index, value) {
    const word = value & 0xffff;
    switch (index) {
      case 0: this.bc = word; break;
      case 1: this.de = word; break;
      case 2: this.hl = word; break;
      case 3: this.sp = word; break;
      default: throw new HH2Error(`invalid pair index ${index}`, "BAD_REGISTER");
    }
  }
  readStackPair(index) {
    return index === 3 ? this.af : this.readPair(index);
  }
  writeStackPair(index, value) {
    if (index === 3) this.af = value;
    else this.writePair(index, value);
  }
  fetchByte() {
    const value = this.bus.read(this.pc);
    if (this.haltBug) {
      this.haltBug = false;
    } else {
      this.pc = (this.pc + 1) & 0xffff;
    }
    return value;
  }
  fetchWord() {
    const low = this.fetchByte();
    const high = this.fetchByte();
    return low | (high << 8);
  }
  pushWord(value) {
    this.sp = (this.sp - 1) & 0xffff;
    this.bus.write(this.sp, (value >> 8) & 0xff);
    this.sp = (this.sp - 1) & 0xffff;
    this.bus.write(this.sp, value & 0xff);
  }
  popWord() {
    const low = this.bus.read(this.sp);
    this.sp = (this.sp + 1) & 0xffff;
    const high = this.bus.read(this.sp);
    this.sp = (this.sp + 1) & 0xffff;
    return low | (high << 8);
  }
  conditionMet(condition) {
    switch (condition) {
      case 0: return !this.flagZ;
      case 1: return this.flagZ;
      case 2: return !this.flagC;
      case 3: return this.flagC;
      default: return false;
    }
  }
  addToA(value, carryIn = 0) {
    const sum = this.a + value + carryIn;
    const half = (this.a & 0x0f) + (value & 0x0f) + carryIn > 0x0f;
    this.a = sum & 0xff;
    this.setFlags(this.a === 0, false, half, sum > 0xff);
  }
  subtractFromA(value, carryIn = 0, keepResult = true) {
    const difference = this.a - value - carryIn;
    const half = (this.a & 0x0f) - (value & 0x0f) - carryIn < 0;
    const result = difference & 0xff;
    this.setFlags(result === 0, true, half, difference < 0);
    if (keepResult) this.a = result;
  }
  aluOperation(operation, value) {
    switch (operation) {
      case 0: this.addToA(value, 0); break;
      case 1: this.addToA(value, this.flagC ? 1 : 0); break;
      case 2: this.subtractFromA(value, 0, true); break;
      case 3: this.subtractFromA(value, this.flagC ? 1 : 0, true); break;
      case 4:
        this.a = this.a & value;
        this.setFlags(this.a === 0, false, true, false);
        break;
      case 5:
        this.a = this.a ^ value;
        this.setFlags(this.a === 0, false, false, false);
        break;
      case 6:
        this.a = this.a | value;
        this.setFlags(this.a === 0, false, false, false);
        break;
      case 7: this.subtractFromA(value, 0, false); break;
      default: throw new HH2Error(`invalid ALU operation ${operation}`, "BAD_ALU");
    }
  }
  increment8(value) {
    const result = (value + 1) & 0xff;
    const half = (value & 0x0f) === 0x0f;
    this.setFlags(result === 0, false, half, this.flagC);
    return result;
  }
  decrement8(value) {
    const result = (value - 1) & 0xff;
    const half = (value & 0x0f) === 0x00;
    this.setFlags(result === 0, true, half, this.flagC);
    return result;
  }
  addHl(value) {
    const sum = this.hl + value;
    const half = (this.hl & 0x0fff) + (value & 0x0fff) > 0x0fff;
    this.hl = sum & 0xffff;
    this.setFlags(this.flagZ, false, half, sum > 0xffff);
  }
  addSpOffset(offset) {
    const signed = signExtend8(offset);
    const result = (this.sp + signed) & 0xffff;
    const half = (this.sp & 0x0f) + (offset & 0x0f) > 0x0f;
    const carry = (this.sp & 0xff) + (offset & 0xff) > 0xff;
    this.setFlags(false, false, half, carry);
    return result;
  }
  decimalAdjust() {
    let correction = 0;
    let carry = this.flagC;
    if (this.flagH || (!this.flagN && (this.a & 0x0f) > 9)) correction |= 0x06;
    if (carry || (!this.flagN && this.a > 0x99)) {
      correction |= 0x60;
      carry = true;
    }
    if (this.flagN) this.a = (this.a - correction) & 0xff;
    else this.a = (this.a + correction) & 0xff;
    this.setFlags(this.a === 0, this.flagN, false, carry);
  }
  rotateAccumulatorLeftThroughCarry() {
    const carryOut = (this.a >> 7) & 1;
    this.a = ((this.a << 1) | (this.flagC ? 1 : 0)) & 0xff;
    this.setFlags(false, false, false, carryOut === 1);
  }
  rotateAccumulatorRightThroughCarry() {
    const carryOut = this.a & 1;
    this.a = ((this.a >> 1) | (this.flagC ? 0x80 : 0)) & 0xff;
    this.setFlags(false, false, false, carryOut === 1);
  }
  serviceInterrupt(interrupt, vector) {
    this.ime = false;
    this.imeDelay = 0;
    this.halted = false;
    this.bus.interrupts.clear(interrupt);
    this.pushWord(this.pc);
    this.pc = vector;
    this.totalCycles += 20;
    return 20;
  }
  step() {
    const pending = this.bus.interrupts.pending();
    if (this.halted && pending !== 0) {
      this.halted = false;
    }
    if (this.stopped) {
      const joypadPending = pending & 0x10;
      if (!joypadPending) {
        this.totalCycles += 4;
        return 4;
      }
      this.stopped = false;
    }
    if (this.ime && pending !== 0) {
      const interrupt = this.bus.interrupts.highestPending();
      return this.serviceInterrupt(interrupt, this.bus.interrupts.vectorFor(interrupt));
    }
    if (this.halted) {
      this.totalCycles += 4;
      this.tickImeDelay();
      return 4;
    }
    const cycles = this.executeInstruction();
    this.tickImeDelay();
    return cycles;
  }
  tickImeDelay() {
    if (this.imeDelay > 0) {
      this.imeDelay -= 1;
      if (this.imeDelay === 0) this.ime = true;
    }
  }
  executeInstruction() {
    this.lastPc = this.pc;
    const opcode = this.fetchByte();
    this.lastOpcode = opcode;
    this.instructionsExecuted += 1;
    const info = OPCODES[opcode];
    let cycles = info.cycles;
    if (opcode === 0xcb) {
      cycles = this.executeCbInstruction();
      this.totalCycles += cycles;
      return cycles;
    }
    if (info.kind === "illegal") {
      if (this.strictIllegal) {
        throw new HH2Error(
          `illegal opcode $${hex(opcode)} at $${hex(this.lastPc, 4)}`,
          "ILLEGAL_OPCODE",
        );
      }
      this.totalCycles += cycles;
      return cycles;
    }
    if (opcode >= 0x40 && opcode <= 0x7f) {
      if (opcode === 0x76) {
        this.executeHalt();
      } else {
        const dst = (opcode >> 3) & 7;
        const src = opcode & 7;
        this.writeRegister(dst, this.readRegister(src));
      }
      this.totalCycles += cycles;
      return cycles;
    }
    if (opcode >= 0x80 && opcode <= 0xbf) {
      const operation = (opcode >> 3) & 7;
      const src = opcode & 7;
      this.aluOperation(operation, this.readRegister(src));
      this.totalCycles += cycles;
      return cycles;
    }
    cycles = this.executeMiscInstruction(opcode, info);
    this.totalCycles += cycles;
    return cycles;
  }
  executeHalt() {
    const pending = this.bus.interrupts.pending();
    if (pending !== 0 && !this.ime) {
      this.haltBug = true;
      return;
    }
    this.halted = true;
  }
  executeMiscInstruction(opcode, info) {
    let cycles = info.cycles;
    const takenCycles = info.cyclesTaken;
    switch (opcode) {
      case 0x00: break;
      case 0x10: this.fetchByte(); this.stopped = true; break;
      case 0x07: {
        const carry = (this.a >> 7) & 1;
        this.a = ((this.a << 1) | carry) & 0xff;
        this.setFlags(false, false, false, carry === 1);
        break;
      }
      case 0x0f: {
        const carry = this.a & 1;
        this.a = ((this.a >> 1) | (carry << 7)) & 0xff;
        this.setFlags(false, false, false, carry === 1);
        break;
      }
      case 0x17: this.rotateAccumulatorLeftThroughCarry(); break;
      case 0x1f: this.rotateAccumulatorRightThroughCarry(); break;
      case 0x27: this.decimalAdjust(); break;
      case 0x2f:
        this.a = (~this.a) & 0xff;
        this.setFlags(this.flagZ, true, true, this.flagC);
        break;
      case 0x37: this.setFlags(this.flagZ, false, false, true); break;
      case 0x3f: this.setFlags(this.flagZ, false, false, !this.flagC); break;
      case 0x02: this.bus.write(this.bc, this.a); break;
      case 0x12: this.bus.write(this.de, this.a); break;
      case 0x22: this.bus.write(this.hl, this.a); this.hl = (this.hl + 1) & 0xffff; break;
      case 0x32: this.bus.write(this.hl, this.a); this.hl = (this.hl - 1) & 0xffff; break;
      case 0x0a: this.a = this.bus.read(this.bc); break;
      case 0x1a: this.a = this.bus.read(this.de); break;
      case 0x2a: this.a = this.bus.read(this.hl); this.hl = (this.hl + 1) & 0xffff; break;
      case 0x3a: this.a = this.bus.read(this.hl); this.hl = (this.hl - 1) & 0xffff; break;
      case 0x08: {
        const address = this.fetchWord();
        this.bus.write(address, this.sp & 0xff);
        this.bus.write((address + 1) & 0xffff, (this.sp >> 8) & 0xff);
        break;
      }
      case 0x18: {
        const offset = signExtend8(this.fetchByte());
        this.pc = (this.pc + offset) & 0xffff;
        break;
      }
      case 0xc3: this.pc = this.fetchWord(); break;
      case 0xe9: this.pc = this.hl; break;
      case 0xc9: this.pc = this.popWord(); break;
      case 0xd9: this.pc = this.popWord(); this.ime = true; break;
      case 0xcd: {
        const target = this.fetchWord();
        this.pushWord(this.pc);
        this.pc = target;
        break;
      }
      case 0xe0: this.bus.write(0xff00 + this.fetchByte(), this.a); break;
      case 0xf0: this.a = this.bus.read(0xff00 + this.fetchByte()); break;
      case 0xe2: this.bus.write(0xff00 + this.c, this.a); break;
      case 0xf2: this.a = this.bus.read(0xff00 + this.c); break;
      case 0xea: this.bus.write(this.fetchWord(), this.a); break;
      case 0xfa: this.a = this.bus.read(this.fetchWord()); break;
      case 0xe8: this.sp = this.addSpOffset(this.fetchByte()); break;
      case 0xf8: this.hl = this.addSpOffset(this.fetchByte()); break;
      case 0xf9: this.sp = this.hl; break;
      case 0xf3: this.ime = false; this.imeDelay = 0; break;
      case 0xfb: this.imeDelay = 2; break;
      default: cycles = this.executePatternInstruction(opcode, info, takenCycles); break;
    }
    return cycles;
  }
  executePatternInstruction(opcode, info, takenCycles) {
    if ((opcode & 0xcf) === 0x01) {
      this.writePair((opcode >> 4) & 3, this.fetchWord());
      return info.cycles;
    }
    if ((opcode & 0xcf) === 0x03) {
      const pair = (opcode >> 4) & 3;
      this.writePair(pair, (this.readPair(pair) + 1) & 0xffff);
      return info.cycles;
    }
    if ((opcode & 0xcf) === 0x0b) {
      const pair = (opcode >> 4) & 3;
      this.writePair(pair, (this.readPair(pair) - 1) & 0xffff);
      return info.cycles;
    }
    if ((opcode & 0xcf) === 0x09) {
      this.addHl(this.readPair((opcode >> 4) & 3));
      return info.cycles;
    }
    if ((opcode & 0xc7) === 0x04) {
      const reg = (opcode >> 3) & 7;
      this.writeRegister(reg, this.increment8(this.readRegister(reg)));
      return info.cycles;
    }
    if ((opcode & 0xc7) === 0x05) {
      const reg = (opcode >> 3) & 7;
      this.writeRegister(reg, this.decrement8(this.readRegister(reg)));
      return info.cycles;
    }
    if ((opcode & 0xc7) === 0x06) {
      const reg = (opcode >> 3) & 7;
      this.writeRegister(reg, this.fetchByte());
      return info.cycles;
    }
    if ((opcode & 0xe7) === 0x20) {
      const condition = (opcode >> 3) & 3;
      const offset = signExtend8(this.fetchByte());
      if (this.conditionMet(condition)) {
        this.pc = (this.pc + offset) & 0xffff;
        return takenCycles;
      }
      return info.cycles;
    }
    if ((opcode & 0xe7) === 0xc0) {
      const condition = (opcode >> 3) & 3;
      if (this.conditionMet(condition)) {
        this.pc = this.popWord();
        return takenCycles;
      }
      return info.cycles;
    }
    if ((opcode & 0xe7) === 0xc2) {
      const condition = (opcode >> 3) & 3;
      const target = this.fetchWord();
      if (this.conditionMet(condition)) {
        this.pc = target;
        return takenCycles;
      }
      return info.cycles;
    }
    if ((opcode & 0xe7) === 0xc4) {
      const condition = (opcode >> 3) & 3;
      const target = this.fetchWord();
      if (this.conditionMet(condition)) {
        this.pushWord(this.pc);
        this.pc = target;
        return takenCycles;
      }
      return info.cycles;
    }
    if ((opcode & 0xcf) === 0xc1) {
      this.writeStackPair((opcode >> 4) & 3, this.popWord());
      return info.cycles;
    }
    if ((opcode & 0xcf) === 0xc5) {
      this.pushWord(this.readStackPair((opcode >> 4) & 3));
      return info.cycles;
    }
    if ((opcode & 0xc7) === 0xc6) {
      const operation = (opcode >> 3) & 7;
      this.aluOperation(operation, this.fetchByte());
      return info.cycles;
    }
    if ((opcode & 0xc7) === 0xc7) {
      this.pushWord(this.pc);
      this.pc = opcode & 0x38;
      return info.cycles;
    }
    throw new HH2Error(`unimplemented opcode $${hex(opcode)}`, "UNIMPLEMENTED_OPCODE");
  }
  executeCbInstruction() {
    const opcode = this.fetchByte();
    const info = CB_OPCODES[opcode];
    const reg = opcode & 7;
    if (opcode < 0x40) {
      const operation = (opcode >> 3) & 7;
      const value = this.readRegister(reg);
      const result = this.cbShiftOperation(operation, value);
      this.writeRegister(reg, result);
      return info.cycles;
    }
    const bit = (opcode >> 3) & 7;
    if (opcode < 0x80) {
      const value = this.readRegister(reg);
      const set = ((value >> bit) & 1) === 1;
      this.setFlags(!set, false, true, this.flagC);
      return info.cycles;
    }
    const value = this.readRegister(reg);
    if (opcode < 0xc0) {
      this.writeRegister(reg, value & ~(1 << bit));
    } else {
      this.writeRegister(reg, value | (1 << bit));
    }
    return info.cycles;
  }
  cbShiftOperation(operation, value) {
    let result = value & 0xff;
    let carry = false;
    switch (operation) {
      case 0:
        carry = (value & 0x80) !== 0;
        result = ((value << 1) | (carry ? 1 : 0)) & 0xff;
        break;
      case 1:
        carry = (value & 1) !== 0;
        result = ((value >> 1) | (carry ? 0x80 : 0)) & 0xff;
        break;
      case 2:
        carry = (value & 0x80) !== 0;
        result = ((value << 1) | (this.flagC ? 1 : 0)) & 0xff;
        break;
      case 3:
        carry = (value & 1) !== 0;
        result = ((value >> 1) | (this.flagC ? 0x80 : 0)) & 0xff;
        break;
      case 4:
        carry = (value & 0x80) !== 0;
        result = (value << 1) & 0xff;
        break;
      case 5:
        carry = (value & 1) !== 0;
        result = ((value >> 1) | (value & 0x80)) & 0xff;
        break;
      case 6:
        result = ((value & 0x0f) << 4) | ((value >> 4) & 0x0f);
        carry = false;
        break;
      case 7:
        carry = (value & 1) !== 0;
        result = (value >> 1) & 0x7f;
        break;
      default:
        throw new HH2Error(`invalid CB operation ${operation}`, "BAD_CB");
    }
    this.setFlags(result === 0, false, false, carry);
    return result;
  }
  snapshot() {
    return {
      a: this.a,
      f: this.f,
      b: this.b,
      c: this.c,
      d: this.d,
      e: this.e,
      h: this.h,
      l: this.l,
      af: this.af,
      bc: this.bc,
      de: this.de,
      hl: this.hl,
      sp: this.sp,
      pc: this.pc,
      ime: this.ime,
      halted: this.halted,
      stopped: this.stopped,
      flags: { z: this.flagZ, n: this.flagN, h: this.flagH, c: this.flagC },
      totalCycles: this.totalCycles,
      instructionsExecuted: this.instructionsExecuted,
    };
  }
  serialize() {
    return {
      a: this.a,
      f: this.f,
      b: this.b,
      c: this.c,
      d: this.d,
      e: this.e,
      h: this.h,
      l: this.l,
      sp: this.sp,
      pc: this.pc,
      ime: this.ime,
      imeDelay: this.imeDelay,
      halted: this.halted,
      stopped: this.stopped,
      haltBug: this.haltBug,
      totalCycles: this.totalCycles,
      instructionsExecuted: this.instructionsExecuted,
    };
  }
  deserialize(state) {
    this.a = state.a & 0xff;
    this.f = state.f & 0xf0;
    this.b = state.b & 0xff;
    this.c = state.c & 0xff;
    this.d = state.d & 0xff;
    this.e = state.e & 0xff;
    this.h = state.h & 0xff;
    this.l = state.l & 0xff;
    this.sp = state.sp & 0xffff;
    this.pc = state.pc & 0xffff;
    this.ime = Boolean(state.ime);
    this.imeDelay = state.imeDelay | 0;
    this.halted = Boolean(state.halted);
    this.stopped = Boolean(state.stopped);
    this.haltBug = Boolean(state.haltBug);
    this.totalCycles = state.totalCycles | 0;
    this.instructionsExecuted = state.instructionsExecuted | 0;
  }
  formatState() {
    const flags = `${this.flagZ ? "Z" : "-"}${this.flagN ? "N" : "-"}${this.flagH ? "H" : "-"}${this.flagC ? "C" : "-"}`;
    return [
      `AF=${hex(this.af, 4)} BC=${hex(this.bc, 4)} DE=${hex(this.de, 4)} HL=${hex(this.hl, 4)}`,
      `SP=${hex(this.sp, 4)} PC=${hex(this.pc, 4)} FLAGS=${flags}`,
      `IME=${this.ime ? 1 : 0} HALT=${this.halted ? 1 : 0} STOP=${this.stopped ? 1 : 0}`,
    ].join(" ");
  }
}
