
import { INTERRUPT } from "./peripherals.mjs";

export const FLAG_Z = 0x80;
export const FLAG_N = 0x40;
export const FLAG_H = 0x20;
export const FLAG_C = 0x10;

export class CPU {
  constructor(mmu, interrupts) {
    this.mmu = mmu;
    this.interrupts = interrupts;
    this.reset();
  }

  reset() {
    this.a = 0x01;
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
    this.totalCycles = 0;
    this.instructionCount = 0;
    this.lastOpcode = 0;
    this.lastPc = this.pc;
  }

  get af() { return (this.a << 8) | (this.f & 0xf0); }
  set af(value) { this.a = (value >> 8) & 0xff; this.f = value & 0xf0; }
  get bc() { return (this.b << 8) | this.c; }
  set bc(value) { this.b = (value >> 8) & 0xff; this.c = value & 0xff; }
  get de() { return (this.d << 8) | this.e; }
  set de(value) { this.d = (value >> 8) & 0xff; this.e = value & 0xff; }
  get hl() { return (this.h << 8) | this.l; }
  set hl(value) { this.h = (value >> 8) & 0xff; this.l = value & 0xff; }

  get flagZ() { return (this.f & FLAG_Z) !== 0; }
  get flagN() { return (this.f & FLAG_N) !== 0; }
  get flagH() { return (this.f & FLAG_H) !== 0; }
  get flagC() { return (this.f & FLAG_C) !== 0; }

  setFlags(z, n, h, c) {
    this.f = (z ? FLAG_Z : 0) | (n ? FLAG_N : 0) | (h ? FLAG_H : 0) | (c ? FLAG_C : 0);
  }

  readHl() { return this.mmu.read(this.hl); }
  writeHl(value) { this.mmu.write(this.hl, value & 0xff); }

  fetch8() {
    const value = this.mmu.read(this.pc);
    this.pc = (this.pc + 1) & 0xffff;
    return value;
  }

  fetch16() {
    const low = this.fetch8();
    const high = this.fetch8();
    return low | (high << 8);
  }

  push16(value) {
    this.sp = (this.sp - 1) & 0xffff;
    this.mmu.write(this.sp, (value >> 8) & 0xff);
    this.sp = (this.sp - 1) & 0xffff;
    this.mmu.write(this.sp, value & 0xff);
  }

  pop16() {
    const low = this.mmu.read(this.sp);
    this.sp = (this.sp + 1) & 0xffff;
    const high = this.mmu.read(this.sp);
    this.sp = (this.sp + 1) & 0xffff;
    return low | (high << 8);
  }

  addA(value, carry = 0) {
    const result = this.a + value + carry;
    this.setFlags((result & 0xff) === 0, false,
      ((this.a & 0x0f) + (value & 0x0f) + carry) > 0x0f, result > 0xff);
    this.a = result & 0xff;
  }

  subA(value, carry = 0, compareOnly = false) {
    const result = this.a - value - carry;
    this.setFlags((result & 0xff) === 0, true,
      ((this.a & 0x0f) - (value & 0x0f) - carry) < 0, result < 0);
    if (!compareOnly) this.a = result & 0xff;
  }

  andA(value) {
    this.a = this.a & value;
    this.setFlags(this.a === 0, false, true, false);
  }

  xorA(value) {
    this.a = (this.a ^ value) & 0xff;
    this.setFlags(this.a === 0, false, false, false);
  }

  orA(value) {
    this.a = (this.a | value) & 0xff;
    this.setFlags(this.a === 0, false, false, false);
  }

  inc8(value) {
    const result = (value + 1) & 0xff;
    this.setFlags(result === 0, false, (value & 0x0f) === 0x0f, this.flagC);
    return result;
  }

  dec8(value) {
    const result = (value - 1) & 0xff;
    this.setFlags(result === 0, true, (value & 0x0f) === 0x00, this.flagC);
    return result;
  }

  addHl(value) {
    const result = this.hl + value;
    this.setFlags(this.flagZ, false,
      ((this.hl & 0x0fff) + (value & 0x0fff)) > 0x0fff, result > 0xffff);
    this.hl = result & 0xffff;
  }

  addSpE8(offset) {
    const signed = offset < 128 ? offset : offset - 256;
    const result = (this.sp + signed) & 0xffff;
    this.setFlags(false, false,
      ((this.sp & 0x0f) + (offset & 0x0f)) > 0x0f,
      ((this.sp & 0xff) + offset) > 0xff);
    return result;
  }

  daa() {
    let correction = 0;
    let carry = this.flagC;
    if (!this.flagN) {
      if (this.flagC || this.a > 0x99) { correction |= 0x60; carry = true; }
      if (this.flagH || (this.a & 0x0f) > 0x09) correction |= 0x06;
      this.a = (this.a + correction) & 0xff;
    } else {
      if (this.flagC) correction |= 0x60;
      if (this.flagH) correction |= 0x06;
      this.a = (this.a - correction) & 0xff;
    }
    this.setFlags(this.a === 0, this.flagN, false, carry);
  }

  rotateLeftCircular(value, throughCarry = false) {
    const carryOut = (value >> 7) & 1;
    const carryIn = throughCarry ? (this.flagC ? 1 : 0) : carryOut;
    const result = ((value << 1) | carryIn) & 0xff;
    this.setFlags(result === 0, false, false, carryOut === 1);
    return result;
  }

  rotateRightCircular(value, throughCarry = false) {
    const carryOut = value & 1;
    const carryIn = throughCarry ? (this.flagC ? 1 : 0) : carryOut;
    const result = (value >> 1) | (carryIn << 7);
    this.setFlags(result === 0, false, false, carryOut === 1);
    return result;
  }

  shiftLeft(value) {
    const carryOut = (value >> 7) & 1;
    const result = (value << 1) & 0xff;
    this.setFlags(result === 0, false, false, carryOut === 1);
    return result;
  }

  shiftRightArithmetic(value) {
    const carryOut = value & 1;
    const result = (value >> 1) | (value & 0x80);
    this.setFlags(result === 0, false, false, carryOut === 1);
    return result;
  }

  shiftRightLogical(value) {
    const carryOut = value & 1;
    const result = value >> 1;
    this.setFlags(result === 0, false, false, carryOut === 1);
    return result;
  }

  swap(value) {
    const result = ((value & 0x0f) << 4) | ((value >> 4) & 0x0f);
    this.setFlags(result === 0, false, false, false);
    return result;
  }

  testBit(bit, value) {
    this.setFlags(((value >> bit) & 1) === 0, false, true, this.flagC);
  }

  condition(index) {
    if (index === 0) return !this.flagZ;
    if (index === 1) return this.flagZ;
    if (index === 2) return !this.flagC;
    return this.flagC;
  }

  serviceInterrupt() {
    const bit = this.interrupts.highestPending();
    if (bit === 0) return 0;
    if (!this.ime && !this.halted) return 0;
    this.halted = false;
    if (!this.ime) return 0;
    this.ime = false;
    this.imeDelay = 0;
    this.interrupts.clear(bit);
    this.push16(this.pc);
    this.pc = this.interrupts.vectorFor(bit);
    this.totalCycles += 20;
    return 20;
  }

  step() {
    const interruptCycles = this.serviceInterrupt();
    if (interruptCycles > 0) return interruptCycles;
    if (this.halted || this.stopped) {
      this.totalCycles += 4;
      this.applyImeDelay();
      return 4;
    }
    this.lastPc = this.pc;
    const opcode = this.fetch8();
    this.lastOpcode = opcode;
    this.instructionCount += 1;
    const cycles = this.execute(opcode);
    this.totalCycles += cycles;
    this.applyImeDelay();
    return cycles;
  }

  applyImeDelay() {
    if (this.imeDelay > 0) {
      this.imeDelay -= 1;
      if (this.imeDelay === 0) this.ime = true;
    }
  }

  executeCb() {
    const opcode = this.fetch8();
    const regIndex = opcode & 0x07;
    const bit = (opcode >> 3) & 0x07;
    const group = opcode >> 6;
    const isHl = regIndex === 6;
    let value = this.readRegister(regIndex);
    if (group === 0) {
      value = this.executeCbRotate(bit, value);
      this.writeRegister(regIndex, value);
      return isHl ? 16 : 8;
    }
    if (group === 1) {
      this.testBit(bit, value);
      return isHl ? 12 : 8;
    }
    if (group === 2) {
      value = value & ~(1 << bit);
      this.writeRegister(regIndex, value & 0xff);
      return isHl ? 16 : 8;
    }
    value = value | (1 << bit);
    this.writeRegister(regIndex, value & 0xff);
    return isHl ? 16 : 8;
  }

  executeCbRotate(kind, value) {
    if (kind === 0) return this.rotateLeftCircular(value, false);
    if (kind === 1) return this.rotateRightCircular(value, false);
    if (kind === 2) return this.rotateLeftCircular(value, true);
    if (kind === 3) return this.rotateRightCircular(value, true);
    if (kind === 4) return this.shiftLeft(value);
    if (kind === 5) return this.shiftRightArithmetic(value);
    if (kind === 6) return this.swap(value);
    return this.shiftRightLogical(value);
  }

  readRegister(index) {
    if (index === 0) return this.b;
    if (index === 1) return this.c;
    if (index === 2) return this.d;
    if (index === 3) return this.e;
    if (index === 4) return this.h;
    if (index === 5) return this.l;
    if (index === 6) return this.readHl();
    return this.a;
  }

  writeRegister(index, value) {
    value &= 0xff;
    if (index === 0) { this.b = value; return; }
    if (index === 1) { this.c = value; return; }
    if (index === 2) { this.d = value; return; }
    if (index === 3) { this.e = value; return; }
    if (index === 4) { this.h = value; return; }
    if (index === 5) { this.l = value; return; }
    if (index === 6) { this.writeHl(value); return; }
    this.a = value;
  }

  execute(opcode) {
    switch (opcode) {

      case 0x00: {  return 4; }
      case 0x01: { this.bc = this.fetch16(); return 12; }
      case 0x02: { this.mmu.write(this.bc, this.a); return 8; }
      case 0x03: { this.bc = (this.bc + 1) & 0xffff; return 8; }
      case 0x07: { this.a = this.rotateLeftCircular(this.a, false); this.setFlags(false, false, false, this.flagC); return 4; }
      case 0x08: { const address = this.fetch16(); this.mmu.write16(address, this.sp); return 20; }
      case 0x09: { this.addHl(this.bc); return 8; }
      case 0x0a: { this.a = this.mmu.read(this.bc); return 8; }
      case 0x0b: { this.bc = (this.bc - 1) & 0xffff; return 8; }
      case 0x0f: { this.a = this.rotateRightCircular(this.a, false); this.setFlags(false, false, false, this.flagC); return 4; }
      case 0x10: { this.fetch8(); this.stopped = true; return 4; }
      case 0x11: { this.de = this.fetch16(); return 12; }
      case 0x12: { this.mmu.write(this.de, this.a); return 8; }
      case 0x13: { this.de = (this.de + 1) & 0xffff; return 8; }
      case 0x17: { this.a = this.rotateLeftCircular(this.a, true); this.setFlags(false, false, false, this.flagC); return 4; }
      case 0x18: { const offset = this.fetch8(); const signed = offset < 128 ? offset : offset - 256; this.pc = (this.pc + signed) & 0xffff; return 12; }
      case 0x19: { this.addHl(this.de); return 8; }
      case 0x1a: { this.a = this.mmu.read(this.de); return 8; }
      case 0x1b: { this.de = (this.de - 1) & 0xffff; return 8; }
      case 0x1f: { this.a = this.rotateRightCircular(this.a, true); this.setFlags(false, false, false, this.flagC); return 4; }
      case 0x21: { this.hl = this.fetch16(); return 12; }
      case 0x22: { this.mmu.write(this.hl, this.a); this.hl = (this.hl + 1) & 0xffff; return 8; }
      case 0x23: { this.hl = (this.hl + 1) & 0xffff; return 8; }
      case 0x27: { this.daa(); return 4; }
      case 0x29: { this.addHl(this.hl); return 8; }
      case 0x2a: { this.a = this.mmu.read(this.hl); this.hl = (this.hl + 1) & 0xffff; return 8; }
      case 0x2b: { this.hl = (this.hl - 1) & 0xffff; return 8; }
      case 0x2f: { this.a = (~this.a) & 0xff; this.setFlags(this.flagZ, true, true, this.flagC); return 4; }
      case 0x31: { this.sp = this.fetch16(); return 12; }
      case 0x32: { this.mmu.write(this.hl, this.a); this.hl = (this.hl - 1) & 0xffff; return 8; }
      case 0x33: { this.sp = (this.sp + 1) & 0xffff; return 8; }
      case 0x37: { this.setFlags(this.flagZ, false, false, true); return 4; }
      case 0x39: { this.addHl(this.sp); return 8; }
      case 0x3a: { this.a = this.mmu.read(this.hl); this.hl = (this.hl - 1) & 0xffff; return 8; }
      case 0x3b: { this.sp = (this.sp - 1) & 0xffff; return 8; }
      case 0x3f: { this.setFlags(this.flagZ, false, false, !this.flagC); return 4; }
      case 0xc1: { this.bc = this.pop16(); return 12; }
      case 0xc3: { this.pc = this.fetch16(); return 16; }
      case 0xc5: { this.push16(this.bc); return 16; }
      case 0xc6: { this.addA(this.fetch8(), 0); return 8; }
      case 0xc9: { this.pc = this.pop16(); return 16; }
      case 0xcb: return this.executeCb();
      case 0xcd: { const target = this.fetch16(); this.push16(this.pc); this.pc = target; return 24; }
      case 0xce: { this.addA(this.fetch8(), this.flagC ? 1 : 0); return 8; }
      case 0xd1: { this.de = this.pop16(); return 12; }
      case 0xd5: { this.push16(this.de); return 16; }
      case 0xd6: { this.subA(this.fetch8(), 0, false); return 8; }
      case 0xd9: { this.pc = this.pop16(); this.ime = true; return 16; }
      case 0xde: { this.subA(this.fetch8(), this.flagC ? 1 : 0, false); return 8; }
      case 0xe0: { const offset = this.fetch8(); this.mmu.write(0xff00 + offset, this.a); return 12; }
      case 0xe1: { this.hl = this.pop16(); return 12; }
      case 0xe2: { this.mmu.write(0xff00 + this.c, this.a); return 8; }
      case 0xe5: { this.push16(this.hl); return 16; }
      case 0xe6: { this.andA(this.fetch8()); return 8; }
      case 0xe8: { const offset = this.fetch8(); this.sp = this.addSpE8(offset); return 16; }
      case 0xe9: { this.pc = this.hl; return 4; }
      case 0xea: { const address = this.fetch16(); this.mmu.write(address, this.a); return 16; }
      case 0xee: { this.xorA(this.fetch8()); return 8; }
      case 0xf0: { const offset = this.fetch8(); this.a = this.mmu.read(0xff00 + offset); return 12; }
      case 0xf1: { this.af = this.pop16(); return 12; }
      case 0xf2: { this.a = this.mmu.read(0xff00 + this.c); return 8; }
      case 0xf3: { this.ime = false; this.imeDelay = 0; return 4; }
      case 0xf5: { this.push16(this.af); return 16; }
      case 0xf6: { this.orA(this.fetch8()); return 8; }
      case 0xf8: { const offset = this.fetch8(); this.hl = this.addSpE8(offset); return 12; }
      case 0xf9: { this.sp = this.hl; return 8; }
      case 0xfa: { const address = this.fetch16(); this.a = this.mmu.read(address); return 16; }
      case 0xfb: { this.imeDelay = 2; return 4; }
      case 0xfe: { this.subA(this.fetch8(), 0, true); return 8; }
      case 0x20: { const offset = this.fetch8(); if (!this.condition(0)) return 8; const signed = offset < 128 ? offset : offset - 256; this.pc = (this.pc + signed) & 0xffff; return 12; }
      case 0x28: { const offset = this.fetch8(); if (!this.condition(1)) return 8; const signed = offset < 128 ? offset : offset - 256; this.pc = (this.pc + signed) & 0xffff; return 12; }
      case 0x30: { const offset = this.fetch8(); if (!this.condition(2)) return 8; const signed = offset < 128 ? offset : offset - 256; this.pc = (this.pc + signed) & 0xffff; return 12; }
      case 0x38: { const offset = this.fetch8(); if (!this.condition(3)) return 8; const signed = offset < 128 ? offset : offset - 256; this.pc = (this.pc + signed) & 0xffff; return 12; }
      case 0xc0: { if (!this.condition(0)) return 8; this.pc = this.pop16(); return 20; }
      case 0xc8: { if (!this.condition(1)) return 8; this.pc = this.pop16(); return 20; }
      case 0xd0: { if (!this.condition(2)) return 8; this.pc = this.pop16(); return 20; }
      case 0xd8: { if (!this.condition(3)) return 8; this.pc = this.pop16(); return 20; }
      case 0xc2: { const target = this.fetch16(); if (this.condition(0)) this.pc = target; return 16; }
      case 0xca: { const target = this.fetch16(); if (this.condition(1)) this.pc = target; return 16; }
      case 0xd2: { const target = this.fetch16(); if (this.condition(2)) this.pc = target; return 16; }
      case 0xda: { const target = this.fetch16(); if (this.condition(3)) this.pc = target; return 16; }
      case 0xc4: { const target = this.fetch16(); if (!this.condition(0)) return 12; this.push16(this.pc); this.pc = target; return 24; }
      case 0xcc: { const target = this.fetch16(); if (!this.condition(1)) return 12; this.push16(this.pc); this.pc = target; return 24; }
      case 0xd4: { const target = this.fetch16(); if (!this.condition(2)) return 12; this.push16(this.pc); this.pc = target; return 24; }
      case 0xdc: { const target = this.fetch16(); if (!this.condition(3)) return 12; this.push16(this.pc); this.pc = target; return 24; }
      case 0xc7: { this.push16(this.pc); this.pc = 0x0000; return 16; }
      case 0xcf: { this.push16(this.pc); this.pc = 0x0008; return 16; }
      case 0xd7: { this.push16(this.pc); this.pc = 0x0010; return 16; }
      case 0xdf: { this.push16(this.pc); this.pc = 0x0018; return 16; }
      case 0xe7: { this.push16(this.pc); this.pc = 0x0020; return 16; }
      case 0xef: { this.push16(this.pc); this.pc = 0x0028; return 16; }
      case 0xf7: { this.push16(this.pc); this.pc = 0x0030; return 16; }
      case 0xff: { this.push16(this.pc); this.pc = 0x0038; return 16; }
      case 0x04: { this.b = (this.inc8(this.b)) & 0xff; return 4; }
      case 0x05: { this.b = (this.dec8(this.b)) & 0xff; return 4; }
      case 0x06: { const value = this.fetch8(); this.b = (value) & 0xff; return 8; }
      case 0x0c: { this.c = (this.inc8(this.c)) & 0xff; return 4; }
      case 0x0d: { this.c = (this.dec8(this.c)) & 0xff; return 4; }
      case 0x0e: { const value = this.fetch8(); this.c = (value) & 0xff; return 8; }
      case 0x14: { this.d = (this.inc8(this.d)) & 0xff; return 4; }
      case 0x15: { this.d = (this.dec8(this.d)) & 0xff; return 4; }
      case 0x16: { const value = this.fetch8(); this.d = (value) & 0xff; return 8; }
      case 0x1c: { this.e = (this.inc8(this.e)) & 0xff; return 4; }
      case 0x1d: { this.e = (this.dec8(this.e)) & 0xff; return 4; }
      case 0x1e: { const value = this.fetch8(); this.e = (value) & 0xff; return 8; }
      case 0x24: { this.h = (this.inc8(this.h)) & 0xff; return 4; }
      case 0x25: { this.h = (this.dec8(this.h)) & 0xff; return 4; }
      case 0x26: { const value = this.fetch8(); this.h = (value) & 0xff; return 8; }
      case 0x2c: { this.l = (this.inc8(this.l)) & 0xff; return 4; }
      case 0x2d: { this.l = (this.dec8(this.l)) & 0xff; return 4; }
      case 0x2e: { const value = this.fetch8(); this.l = (value) & 0xff; return 8; }
      case 0x34: { this.writeHl(this.inc8(this.readHl())); return 12; }
      case 0x35: { this.writeHl(this.dec8(this.readHl())); return 12; }
      case 0x36: { const value = this.fetch8(); this.writeHl(value); return 12; }
      case 0x3c: { this.a = (this.inc8(this.a)) & 0xff; return 4; }
      case 0x3d: { this.a = (this.dec8(this.a)) & 0xff; return 4; }
      case 0x3e: { const value = this.fetch8(); this.a = (value) & 0xff; return 8; }
      case 0x40: { this.b = (this.b) & 0xff; return 4; }
      case 0x41: { this.b = (this.c) & 0xff; return 4; }
      case 0x42: { this.b = (this.d) & 0xff; return 4; }
      case 0x43: { this.b = (this.e) & 0xff; return 4; }
      case 0x44: { this.b = (this.h) & 0xff; return 4; }
      case 0x45: { this.b = (this.l) & 0xff; return 4; }
      case 0x46: { this.b = (this.readHl()) & 0xff; return 8; }
      case 0x47: { this.b = (this.a) & 0xff; return 4; }
      case 0x48: { this.c = (this.b) & 0xff; return 4; }
      case 0x49: { this.c = (this.c) & 0xff; return 4; }
      case 0x4a: { this.c = (this.d) & 0xff; return 4; }
      case 0x4b: { this.c = (this.e) & 0xff; return 4; }
      case 0x4c: { this.c = (this.h) & 0xff; return 4; }
      case 0x4d: { this.c = (this.l) & 0xff; return 4; }
      case 0x4e: { this.c = (this.readHl()) & 0xff; return 8; }
      case 0x4f: { this.c = (this.a) & 0xff; return 4; }
      case 0x50: { this.d = (this.b) & 0xff; return 4; }
      case 0x51: { this.d = (this.c) & 0xff; return 4; }
      case 0x52: { this.d = (this.d) & 0xff; return 4; }
      case 0x53: { this.d = (this.e) & 0xff; return 4; }
      case 0x54: { this.d = (this.h) & 0xff; return 4; }
      case 0x55: { this.d = (this.l) & 0xff; return 4; }
      case 0x56: { this.d = (this.readHl()) & 0xff; return 8; }
      case 0x57: { this.d = (this.a) & 0xff; return 4; }
      case 0x58: { this.e = (this.b) & 0xff; return 4; }
      case 0x59: { this.e = (this.c) & 0xff; return 4; }
      case 0x5a: { this.e = (this.d) & 0xff; return 4; }
      case 0x5b: { this.e = (this.e) & 0xff; return 4; }
      case 0x5c: { this.e = (this.h) & 0xff; return 4; }
      case 0x5d: { this.e = (this.l) & 0xff; return 4; }
      case 0x5e: { this.e = (this.readHl()) & 0xff; return 8; }
      case 0x5f: { this.e = (this.a) & 0xff; return 4; }
      case 0x60: { this.h = (this.b) & 0xff; return 4; }
      case 0x61: { this.h = (this.c) & 0xff; return 4; }
      case 0x62: { this.h = (this.d) & 0xff; return 4; }
      case 0x63: { this.h = (this.e) & 0xff; return 4; }
      case 0x64: { this.h = (this.h) & 0xff; return 4; }
      case 0x65: { this.h = (this.l) & 0xff; return 4; }
      case 0x66: { this.h = (this.readHl()) & 0xff; return 8; }
      case 0x67: { this.h = (this.a) & 0xff; return 4; }
      case 0x68: { this.l = (this.b) & 0xff; return 4; }
      case 0x69: { this.l = (this.c) & 0xff; return 4; }
      case 0x6a: { this.l = (this.d) & 0xff; return 4; }
      case 0x6b: { this.l = (this.e) & 0xff; return 4; }
      case 0x6c: { this.l = (this.h) & 0xff; return 4; }
      case 0x6d: { this.l = (this.l) & 0xff; return 4; }
      case 0x6e: { this.l = (this.readHl()) & 0xff; return 8; }
      case 0x6f: { this.l = (this.a) & 0xff; return 4; }
      case 0x70: { this.writeHl(this.b); return 8; }
      case 0x71: { this.writeHl(this.c); return 8; }
      case 0x72: { this.writeHl(this.d); return 8; }
      case 0x73: { this.writeHl(this.e); return 8; }
      case 0x74: { this.writeHl(this.h); return 8; }
      case 0x75: { this.writeHl(this.l); return 8; }
      case 0x76: { this.halted = true; return 4; }
      case 0x77: { this.writeHl(this.a); return 8; }
      case 0x78: { this.a = (this.b) & 0xff; return 4; }
      case 0x79: { this.a = (this.c) & 0xff; return 4; }
      case 0x7a: { this.a = (this.d) & 0xff; return 4; }
      case 0x7b: { this.a = (this.e) & 0xff; return 4; }
      case 0x7c: { this.a = (this.h) & 0xff; return 4; }
      case 0x7d: { this.a = (this.l) & 0xff; return 4; }
      case 0x7e: { this.a = (this.readHl()) & 0xff; return 8; }
      case 0x7f: { this.a = (this.a) & 0xff; return 4; }
      case 0x80: { this.addA(this.b, 0); return 4; }
      case 0x81: { this.addA(this.c, 0); return 4; }
      case 0x82: { this.addA(this.d, 0); return 4; }
      case 0x83: { this.addA(this.e, 0); return 4; }
      case 0x84: { this.addA(this.h, 0); return 4; }
      case 0x85: { this.addA(this.l, 0); return 4; }
      case 0x86: { this.addA(this.readHl(), 0); return 8; }
      case 0x87: { this.addA(this.a, 0); return 4; }
      case 0x88: { this.addA(this.b, this.flagC ? 1 : 0); return 4; }
      case 0x89: { this.addA(this.c, this.flagC ? 1 : 0); return 4; }
      case 0x8a: { this.addA(this.d, this.flagC ? 1 : 0); return 4; }
      case 0x8b: { this.addA(this.e, this.flagC ? 1 : 0); return 4; }
      case 0x8c: { this.addA(this.h, this.flagC ? 1 : 0); return 4; }
      case 0x8d: { this.addA(this.l, this.flagC ? 1 : 0); return 4; }
      case 0x8e: { this.addA(this.readHl(), this.flagC ? 1 : 0); return 8; }
      case 0x8f: { this.addA(this.a, this.flagC ? 1 : 0); return 4; }
      case 0x90: { this.subA(this.b, 0, false); return 4; }
      case 0x91: { this.subA(this.c, 0, false); return 4; }
      case 0x92: { this.subA(this.d, 0, false); return 4; }
      case 0x93: { this.subA(this.e, 0, false); return 4; }
      case 0x94: { this.subA(this.h, 0, false); return 4; }
      case 0x95: { this.subA(this.l, 0, false); return 4; }
      case 0x96: { this.subA(this.readHl(), 0, false); return 8; }
      case 0x97: { this.subA(this.a, 0, false); return 4; }
      case 0x98: { this.subA(this.b, this.flagC ? 1 : 0, false); return 4; }
      case 0x99: { this.subA(this.c, this.flagC ? 1 : 0, false); return 4; }
      case 0x9a: { this.subA(this.d, this.flagC ? 1 : 0, false); return 4; }
      case 0x9b: { this.subA(this.e, this.flagC ? 1 : 0, false); return 4; }
      case 0x9c: { this.subA(this.h, this.flagC ? 1 : 0, false); return 4; }
      case 0x9d: { this.subA(this.l, this.flagC ? 1 : 0, false); return 4; }
      case 0x9e: { this.subA(this.readHl(), this.flagC ? 1 : 0, false); return 8; }
      case 0x9f: { this.subA(this.a, this.flagC ? 1 : 0, false); return 4; }
      case 0xa0: { this.andA(this.b); return 4; }
      case 0xa1: { this.andA(this.c); return 4; }
      case 0xa2: { this.andA(this.d); return 4; }
      case 0xa3: { this.andA(this.e); return 4; }
      case 0xa4: { this.andA(this.h); return 4; }
      case 0xa5: { this.andA(this.l); return 4; }
      case 0xa6: { this.andA(this.readHl()); return 8; }
      case 0xa7: { this.andA(this.a); return 4; }
      case 0xa8: { this.xorA(this.b); return 4; }
      case 0xa9: { this.xorA(this.c); return 4; }
      case 0xaa: { this.xorA(this.d); return 4; }
      case 0xab: { this.xorA(this.e); return 4; }
      case 0xac: { this.xorA(this.h); return 4; }
      case 0xad: { this.xorA(this.l); return 4; }
      case 0xae: { this.xorA(this.readHl()); return 8; }
      case 0xaf: { this.xorA(this.a); return 4; }
      case 0xb0: { this.orA(this.b); return 4; }
      case 0xb1: { this.orA(this.c); return 4; }
      case 0xb2: { this.orA(this.d); return 4; }
      case 0xb3: { this.orA(this.e); return 4; }
      case 0xb4: { this.orA(this.h); return 4; }
      case 0xb5: { this.orA(this.l); return 4; }
      case 0xb6: { this.orA(this.readHl()); return 8; }
      case 0xb7: { this.orA(this.a); return 4; }
      case 0xb8: { this.subA(this.b, 0, true); return 4; }
      case 0xb9: { this.subA(this.c, 0, true); return 4; }
      case 0xba: { this.subA(this.d, 0, true); return 4; }
      case 0xbb: { this.subA(this.e, 0, true); return 4; }
      case 0xbc: { this.subA(this.h, 0, true); return 4; }
      case 0xbd: { this.subA(this.l, 0, true); return 4; }
      case 0xbe: { this.subA(this.readHl(), 0, true); return 8; }
      case 0xbf: { this.subA(this.a, 0, true); return 4; }
      case 0xd3: { throw new Error(`illegal opcode 0xd3 at 0x${this.lastPc.toString(16)}`); return 4; }
      case 0xdb: { throw new Error(`illegal opcode 0xdb at 0x${this.lastPc.toString(16)}`); return 4; }
      case 0xdd: { throw new Error(`illegal opcode 0xdd at 0x${this.lastPc.toString(16)}`); return 4; }
      case 0xe3: { throw new Error(`illegal opcode 0xe3 at 0x${this.lastPc.toString(16)}`); return 4; }
      case 0xe4: { throw new Error(`illegal opcode 0xe4 at 0x${this.lastPc.toString(16)}`); return 4; }
      case 0xeb: { throw new Error(`illegal opcode 0xeb at 0x${this.lastPc.toString(16)}`); return 4; }
      case 0xec: { throw new Error(`illegal opcode 0xec at 0x${this.lastPc.toString(16)}`); return 4; }
      case 0xed: { throw new Error(`illegal opcode 0xed at 0x${this.lastPc.toString(16)}`); return 4; }
      case 0xf4: { throw new Error(`illegal opcode 0xf4 at 0x${this.lastPc.toString(16)}`); return 4; }
      case 0xfc: { throw new Error(`illegal opcode 0xfc at 0x${this.lastPc.toString(16)}`); return 4; }
      case 0xfd: { throw new Error(`illegal opcode 0xfd at 0x${this.lastPc.toString(16)}`); return 4; }

      default: throw new Error(`unimplemented opcode 0x${opcode.toString(16)}`);
    }
  }

  run(cycles) {
    let elapsed = 0;
    while (elapsed < cycles) {
      elapsed += this.step();
    }
    return elapsed;
  }

  registers() {
    return {
      a: this.a, f: this.f, b: this.b, c: this.c,
      d: this.d, e: this.e, h: this.h, l: this.l,
      af: this.af, bc: this.bc, de: this.de, hl: this.hl,
      sp: this.sp, pc: this.pc,
      ime: this.ime, halted: this.halted, stopped: this.stopped,
      flags: { z: this.flagZ, n: this.flagN, h: this.flagH, c: this.flagC },
    };
  }

  serialize() {
    return {
      a: this.a, f: this.f, b: this.b, c: this.c,
      d: this.d, e: this.e, h: this.h, l: this.l,
      sp: this.sp, pc: this.pc,
      ime: this.ime, imeDelay: this.imeDelay,
      halted: this.halted, stopped: this.stopped,
      totalCycles: this.totalCycles,
      instructionCount: this.instructionCount,
    };
  }

  deserialize(state) {
    if (!state) return;
    this.a = state.a ?? 0x01;
    this.f = (state.f ?? 0xb0) & 0xf0;
    this.b = state.b ?? 0;
    this.c = state.c ?? 0;
    this.d = state.d ?? 0;
    this.e = state.e ?? 0;
    this.h = state.h ?? 0;
    this.l = state.l ?? 0;
    this.sp = state.sp ?? 0xfffe;
    this.pc = state.pc ?? 0x0100;
    this.ime = Boolean(state.ime);
    this.imeDelay = state.imeDelay ?? 0;
    this.halted = Boolean(state.halted);
    this.stopped = Boolean(state.stopped);
    this.totalCycles = state.totalCycles ?? 0;
    this.instructionCount = state.instructionCount ?? 0;
  }
}

export { INTERRUPT };

