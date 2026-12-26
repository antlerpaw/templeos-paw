export const Z80_FLAG = Object.freeze({
  S: 0x80, Z: 0x40, Y: 0x20, H: 0x10, X: 0x08, PV: 0x04, N: 0x02, C: 0x01,
});
const PARITY = Array.from({ length: 256 }, (_, i) => {
  let bits = 0;
  for (let b = 0; b < 8; b++) bits += (i >> b) & 1;
  return bits % 2 === 0;
});
export class Z80 {
  constructor(options = {}) {
    this.memory = options.memory ?? new Uint8Array(0x10000);
    this.read8 = options.read8 ?? ((addr) => this.memory[addr & 0xffff]);
    this.write8 = options.write8 ?? ((addr, value) => { this.memory[addr & 0xffff] = value & 0xff; });
    this.ioRead = options.ioRead ?? (() => 0xff);
    this.ioWrite = options.ioWrite ?? (() => {});
    this.reset();
  }
  reset() {
    this.a = 0;
    this.f = 0;
    this.b = 0;
    this.c = 0;
    this.d = 0;
    this.e = 0;
    this.h = 0;
    this.l = 0;
    this.aShadow = 0;
    this.fShadow = 0;
    this.bShadow = 0;
    this.cShadow = 0;
    this.dShadow = 0;
    this.eShadow = 0;
    this.hShadow = 0;
    this.lShadow = 0;
    this.ix = 0;
    this.iy = 0;
    this.sp = 0xffff;
    this.pc = 0;
    this.i = 0;
    this.r = 0;
    this.im = 0;
    this.iff1 = false;
    this.iff2 = false;
    this.halted = false;
    this.cycles = 0;
    this.interruptPending = false;
  }
  get af() { return (this.a << 8) | this.f; }
  set af(value) { this.a = (value >> 8) & 0xff; this.f = value & 0xd7; }
  get bc() { return (this.b << 8) | this.c; }
  set bc(value) { this.b = (value >> 8) & 0xff; this.c = value & 0xff; }
  get de() { return (this.d << 8) | this.e; }
  set de(value) { this.d = (value >> 8) & 0xff; this.e = value & 0xff; }
  get hl() { return (this.h << 8) | this.l; }
  set hl(value) { this.h = (value >> 8) & 0xff; this.l = value & 0xff; }
  getRegister(index) {
    return [this.b, this.c, this.d, this.e, this.h, this.l, this.read8(this.hl), this.a][index & 7];
  }
  setRegister(index, value) {
    value &= 0xff;
    const names = ["b", "c", "d", "e", "h", "l", null, "a"];
    if (index === 6) this.write8(this.hl, value);
    else this[names[index & 7]] = value;
  }
  getPair(index) {
    return [this.bc, this.de, this.hl, this.sp][index & 3];
  }
  setPair(index, value) {
    value &= 0xffff;
    if (index === 0) this.bc = value;
    else if (index === 1) this.de = value;
    else if (index === 2) this.hl = value;
    else this.sp = value;
  }
  getPairStack(index) {
    return [this.bc, this.de, this.hl, this.af][index & 3];
  }
  setPairStack(index, value) {
    if (index === 3) this.af = value;
    else this.setPair(index, value);
  }
  fetch8() {
    const value = this.read8(this.pc) & 0xff;
    this.pc = (this.pc + 1) & 0xffff;
    this.r = (this.r & 0x80) | ((this.r + 1) & 0x7f);
    return value;
  }
  fetch16() {
    const low = this.fetch8();
    const high = this.fetch8();
    return (high << 8) | low;
  }
  push16(value) {
    this.sp = (this.sp - 1) & 0xffff;
    this.write8(this.sp, (value >> 8) & 0xff);
    this.sp = (this.sp - 1) & 0xffff;
    this.write8(this.sp, value & 0xff);
  }
  pop16() {
    const low = this.read8(this.sp);
    this.sp = (this.sp + 1) & 0xffff;
    const high = this.read8(this.sp);
    this.sp = (this.sp + 1) & 0xffff;
    return (high << 8) | low;
  }
  setFlag(flag, condition) {
    this.f = condition ? this.f | flag : this.f & ~flag;
    this.f &= 0xd7;
  }
  getFlag(flag) { return (this.f & flag) !== 0; }
  setSZP(value) {
    value &= 0xff;
    this.setFlag(Z80_FLAG.S, (value & 0x80) !== 0);
    this.setFlag(Z80_FLAG.Z, value === 0);
    this.setFlag(Z80_FLAG.PV, PARITY[value]);
  }
  condition(index) {
    switch (index & 7) {
      case 0: return !this.getFlag(Z80_FLAG.Z);
      case 1: return this.getFlag(Z80_FLAG.Z);
      case 2: return !this.getFlag(Z80_FLAG.C);
      case 3: return this.getFlag(Z80_FLAG.C);
      case 4: return !this.getFlag(Z80_FLAG.PV);
      case 5: return this.getFlag(Z80_FLAG.PV);
      case 6: return !this.getFlag(Z80_FLAG.S);
      default: return this.getFlag(Z80_FLAG.S);
    }
  }
  add8(value, carry = 0) {
    const result = this.a + value + carry;
    this.setFlag(Z80_FLAG.H, ((this.a & 0x0f) + (value & 0x0f) + carry) > 0x0f);
    this.setFlag(Z80_FLAG.PV, ((~(this.a ^ value) & (this.a ^ result)) & 0x80) !== 0);
    this.setFlag(Z80_FLAG.N, false);
    this.setFlag(Z80_FLAG.C, result > 0xff);
    this.a = result & 0xff;
    this.setFlag(Z80_FLAG.S, (this.a & 0x80) !== 0);
    this.setFlag(Z80_FLAG.Z, this.a === 0);
  }
  sub8(value, carry = 0, compareOnly = false) {
    const result = this.a - value - carry;
    const resultByte = result & 0xff;
    this.setFlag(Z80_FLAG.H, ((this.a & 0x0f) - (value & 0x0f) - carry) < 0);
    this.setFlag(Z80_FLAG.PV, (((this.a ^ value) & (this.a ^ result)) & 0x80) !== 0);
    this.setFlag(Z80_FLAG.N, true);
    this.setFlag(Z80_FLAG.C, result < 0);
    this.setFlag(Z80_FLAG.S, (resultByte & 0x80) !== 0);
    this.setFlag(Z80_FLAG.Z, resultByte === 0);
    if (!compareOnly) this.a = resultByte;
  }
  logic8(operation, value) {
    if (operation === 0) this.a &= value;
    else if (operation === 1) this.a ^= value;
    else this.a |= value;
    this.a &= 0xff;
    this.setSZP(this.a);
    this.setFlag(Z80_FLAG.H, operation === 0);
    this.setFlag(Z80_FLAG.N, false);
    this.setFlag(Z80_FLAG.C, false);
  }
  inc8(value) {
    const result = (value + 1) & 0xff;
    this.setFlag(Z80_FLAG.H, (value & 0x0f) === 0x0f);
    this.setFlag(Z80_FLAG.PV, value === 0x7f);
    this.setFlag(Z80_FLAG.N, false);
    this.setFlag(Z80_FLAG.S, (result & 0x80) !== 0);
    this.setFlag(Z80_FLAG.Z, result === 0);
    return result;
  }
  dec8(value) {
    const result = (value - 1) & 0xff;
    this.setFlag(Z80_FLAG.H, (value & 0x0f) === 0);
    this.setFlag(Z80_FLAG.PV, value === 0x80);
    this.setFlag(Z80_FLAG.N, true);
    this.setFlag(Z80_FLAG.S, (result & 0x80) !== 0);
    this.setFlag(Z80_FLAG.Z, result === 0);
    return result;
  }
  add16(left, right, carry = null) {
    const result = left + right + (carry ?? 0);
    this.setFlag(Z80_FLAG.H, ((left & 0x0fff) + (right & 0x0fff) + (carry ?? 0)) > 0x0fff);
    this.setFlag(Z80_FLAG.N, false);
    this.setFlag(Z80_FLAG.C, result > 0xffff);
    if (carry !== null) {
      const resultWord = result & 0xffff;
      this.setFlag(Z80_FLAG.S, (resultWord & 0x8000) !== 0);
      this.setFlag(Z80_FLAG.Z, resultWord === 0);
      this.setFlag(Z80_FLAG.PV, ((~(left ^ right) & (left ^ result)) & 0x8000) !== 0);
    }
    return result & 0xffff;
  }
  sbc16(left, right) {
    const carry = this.getFlag(Z80_FLAG.C) ? 1 : 0;
    const result = left - right - carry;
    const resultWord = result & 0xffff;
    this.setFlag(Z80_FLAG.H, ((left & 0x0fff) - (right & 0x0fff) - carry) < 0);
    this.setFlag(Z80_FLAG.PV, (((left ^ right) & (left ^ result)) & 0x8000) !== 0);
    this.setFlag(Z80_FLAG.N, true);
    this.setFlag(Z80_FLAG.C, result < 0);
    this.setFlag(Z80_FLAG.S, (resultWord & 0x8000) !== 0);
    this.setFlag(Z80_FLAG.Z, resultWord === 0);
    return resultWord;
  }
  alu(operation, value) {
    switch (operation & 7) {
      case 0: this.add8(value, 0); break;
      case 1: this.add8(value, this.getFlag(Z80_FLAG.C) ? 1 : 0); break;
      case 2: this.sub8(value, 0); break;
      case 3: this.sub8(value, this.getFlag(Z80_FLAG.C) ? 1 : 0); break;
      case 4: this.logic8(0, value); break;
      case 5: this.logic8(1, value); break;
      case 6: this.logic8(2, value); break;
      default: this.sub8(value, 0, true); break;
    }
  }
  rotateAccumulator(operation) {
    const carryIn = this.getFlag(Z80_FLAG.C) ? 1 : 0;
    let carryOut = 0;
    if (operation === 0) {
      carryOut = (this.a >> 7) & 1;
      this.a = ((this.a << 1) | carryOut) & 0xff;
    } else if (operation === 1) {
      carryOut = this.a & 1;
      this.a = ((this.a >> 1) | (carryOut << 7)) & 0xff;
    } else if (operation === 2) {
      carryOut = (this.a >> 7) & 1;
      this.a = ((this.a << 1) | carryIn) & 0xff;
    } else {
      carryOut = this.a & 1;
      this.a = ((this.a >> 1) | (carryIn << 7)) & 0xff;
    }
    this.setFlag(Z80_FLAG.H, false);
    this.setFlag(Z80_FLAG.N, false);
    this.setFlag(Z80_FLAG.C, carryOut !== 0);
  }
  daa() {
    let correction = 0;
    let carry = this.getFlag(Z80_FLAG.C);
    if (this.getFlag(Z80_FLAG.H) || (!this.getFlag(Z80_FLAG.N) && (this.a & 0x0f) > 9)) {
      correction |= 0x06;
    }
    if (carry || (!this.getFlag(Z80_FLAG.N) && this.a > 0x99)) {
      correction |= 0x60;
      carry = true;
    }
    if (this.getFlag(Z80_FLAG.N)) this.a = (this.a - correction) & 0xff;
    else this.a = (this.a + correction) & 0xff;
    this.setSZP(this.a);
    this.setFlag(Z80_FLAG.H, false);
    this.setFlag(Z80_FLAG.C, carry);
  }
  requestInterrupt() { this.interruptPending = true; }
  serviceInterrupt() {
    if (!this.interruptPending || !this.iff1) return false;
    this.interruptPending = false;
    this.halted = false;
    this.iff1 = false;
    this.iff2 = false;
    this.push16(this.pc);
    if (this.im === 2) {
      const vector = (this.i << 8) | 0xff;
      this.pc = this.read8(vector) | (this.read8((vector + 1) & 0xffff) << 8);
    } else {
      this.pc = 0x0038;
    }
    this.cycles += 13;
    return true;
  }
  step() {
    if (this.serviceInterrupt()) return 13;
    if (this.halted) {
      this.cycles += 4;
      return 4;
    }
    const opcode = this.fetch8();
    const cycles = this.execute(opcode);
    this.cycles += cycles;
    return cycles;
  }
  run(maxCycles) {
    let used = 0;
    while (used < maxCycles) used += this.step();
    return used;
  }
  execute(opcode) {
    if (opcode === 0xcb) return this.executeCB(this.fetch8());
    if (opcode === 0xed) return this.executeED(this.fetch8());
    if (opcode === 0xdd || opcode === 0xfd) return this.executeIndex(opcode === 0xdd ? "ix" : "iy");
    if (opcode >= 0x40 && opcode <= 0x7f) {
      if (opcode === 0x76) {
        this.halted = true;
        return 4;
      }
      const dest = (opcode >> 3) & 7;
      const source = opcode & 7;
      this.setRegister(dest, this.getRegister(source));
      return dest === 6 || source === 6 ? 7 : 4;
    }
    if (opcode >= 0x80 && opcode <= 0xbf) {
      const operation = (opcode >> 3) & 7;
      const source = opcode & 7;
      this.alu(operation, this.getRegister(source));
      return source === 6 ? 7 : 4;
    }
    if ((opcode & 0xc7) === 0x06) {
      const dest = (opcode >> 3) & 7;
      this.setRegister(dest, this.fetch8());
      return dest === 6 ? 10 : 7;
    }
    if ((opcode & 0xc7) === 0x04) {
      const dest = (opcode >> 3) & 7;
      this.setRegister(dest, this.inc8(this.getRegister(dest)));
      return dest === 6 ? 11 : 4;
    }
    if ((opcode & 0xc7) === 0x05) {
      const dest = (opcode >> 3) & 7;
      this.setRegister(dest, this.dec8(this.getRegister(dest)));
      return dest === 6 ? 11 : 4;
    }
    if ((opcode & 0xcf) === 0x01) {
      this.setPair((opcode >> 4) & 3, this.fetch16());
      return 10;
    }
    if ((opcode & 0xcf) === 0x03) {
      const pair = (opcode >> 4) & 3;
      this.setPair(pair, (this.getPair(pair) + 1) & 0xffff);
      return 6;
    }
    if ((opcode & 0xcf) === 0x0b) {
      const pair = (opcode >> 4) & 3;
      this.setPair(pair, (this.getPair(pair) - 1) & 0xffff);
      return 6;
    }
    if ((opcode & 0xcf) === 0x09) {
      this.hl = this.add16(this.hl, this.getPair((opcode >> 4) & 3));
      return 11;
    }
    if ((opcode & 0xc7) === 0xc6) {
      this.alu((opcode >> 3) & 7, this.fetch8());
      return 7;
    }
    if ((opcode & 0xc7) === 0xc0) {
      if (this.condition((opcode >> 3) & 7)) {
        this.pc = this.pop16();
        return 11;
      }
      return 5;
    }
    if ((opcode & 0xc7) === 0xc2) {
      const address = this.fetch16();
      if (this.condition((opcode >> 3) & 7)) this.pc = address;
      return 10;
    }
    if ((opcode & 0xc7) === 0xc4) {
      const address = this.fetch16();
      if (this.condition((opcode >> 3) & 7)) {
        this.push16(this.pc);
        this.pc = address;
        return 17;
      }
      return 10;
    }
    if ((opcode & 0xcf) === 0xc1) {
      this.setPairStack((opcode >> 4) & 3, this.pop16());
      return 10;
    }
    if ((opcode & 0xcf) === 0xc5) {
      this.push16(this.getPairStack((opcode >> 4) & 3));
      return 11;
    }
    if ((opcode & 0xc7) === 0xc7) {
      this.push16(this.pc);
      this.pc = opcode & 0x38;
      return 11;
    }
    if ((opcode & 0xe7) === 0x20) {
      const offset = this.fetch8();
      const signed = offset < 128 ? offset : offset - 256;
      const condIndex = ((opcode >> 3) & 3) + 0;
      const conditions = [
        !this.getFlag(Z80_FLAG.Z), this.getFlag(Z80_FLAG.Z),
        !this.getFlag(Z80_FLAG.C), this.getFlag(Z80_FLAG.C),
      ];
      if (conditions[condIndex]) {
        this.pc = (this.pc + signed) & 0xffff;
        return 12;
      }
      return 7;
    }
    switch (opcode) {
      case 0x00: return 4;
      case 0x02: this.write8(this.bc, this.a); return 7;
      case 0x12: this.write8(this.de, this.a); return 7;
      case 0x0a: this.a = this.read8(this.bc); return 7;
      case 0x1a: this.a = this.read8(this.de); return 7;
      case 0x22: {
        const address = this.fetch16();
        this.write8(address, this.l);
        this.write8((address + 1) & 0xffff, this.h);
        return 16;
      }
      case 0x2a: {
        const address = this.fetch16();
        this.l = this.read8(address);
        this.h = this.read8((address + 1) & 0xffff);
        return 16;
      }
      case 0x32: this.write8(this.fetch16(), this.a); return 13;
      case 0x3a: this.a = this.read8(this.fetch16()); return 13;
      case 0x07: this.rotateAccumulator(0); return 4;
      case 0x0f: this.rotateAccumulator(1); return 4;
      case 0x17: this.rotateAccumulator(2); return 4;
      case 0x1f: this.rotateAccumulator(3); return 4;
      case 0x08: {
        [this.a, this.aShadow] = [this.aShadow, this.a];
        [this.f, this.fShadow] = [this.fShadow, this.f];
        return 4;
      }
      case 0x10: {
        const offset = this.fetch8();
        const signed = offset < 128 ? offset : offset - 256;
        this.b = (this.b - 1) & 0xff;
        if (this.b !== 0) {
          this.pc = (this.pc + signed) & 0xffff;
          return 13;
        }
        return 8;
      }
      case 0x18: {
        const offset = this.fetch8();
        this.pc = (this.pc + (offset < 128 ? offset : offset - 256)) & 0xffff;
        return 12;
      }
      case 0x27: this.daa(); return 4;
      case 0x2f:
        this.a = (~this.a) & 0xff;
        this.setFlag(Z80_FLAG.H, true);
        this.setFlag(Z80_FLAG.N, true);
        return 4;
      case 0x37:
        this.setFlag(Z80_FLAG.H, false);
        this.setFlag(Z80_FLAG.N, false);
        this.setFlag(Z80_FLAG.C, true);
        return 4;
      case 0x3f: {
        const carry = this.getFlag(Z80_FLAG.C);
        this.setFlag(Z80_FLAG.H, carry);
        this.setFlag(Z80_FLAG.N, false);
        this.setFlag(Z80_FLAG.C, !carry);
        return 4;
      }
      case 0xc3: this.pc = this.fetch16(); return 10;
      case 0xc9: this.pc = this.pop16(); return 10;
      case 0xcd: {
        const address = this.fetch16();
        this.push16(this.pc);
        this.pc = address;
        return 17;
      }
      case 0xd3: this.ioWrite(this.fetch8() | (this.a << 8), this.a); return 11;
      case 0xdb: this.a = this.ioRead(this.fetch8() | (this.a << 8)) & 0xff; return 11;
      case 0xd9: {
        [this.b, this.bShadow] = [this.bShadow, this.b];
        [this.c, this.cShadow] = [this.cShadow, this.c];
        [this.d, this.dShadow] = [this.dShadow, this.d];
        [this.e, this.eShadow] = [this.eShadow, this.e];
        [this.h, this.hShadow] = [this.hShadow, this.h];
        [this.l, this.lShadow] = [this.lShadow, this.l];
        return 4;
      }
      case 0xe3: {
        const low = this.read8(this.sp);
        const high = this.read8((this.sp + 1) & 0xffff);
        this.write8(this.sp, this.l);
        this.write8((this.sp + 1) & 0xffff, this.h);
        this.l = low;
        this.h = high;
        return 19;
      }
      case 0xe9: this.pc = this.hl; return 4;
      case 0xeb: {
        const de = this.de;
        this.de = this.hl;
        this.hl = de;
        return 4;
      }
      case 0xf3: this.iff1 = false; this.iff2 = false; return 4;
      case 0xfb: this.iff1 = true; this.iff2 = true; return 4;
      case 0xf9: this.sp = this.hl; return 6;
      default: return 4;
    }
  }
  executeCB(opcode) {
    const reg = opcode & 7;
    const operation = (opcode >> 3) & 7;
    const group = opcode >> 6;
    let value = this.getRegister(reg);
    if (group === 0) {
      const carryIn = this.getFlag(Z80_FLAG.C) ? 1 : 0;
      let carryOut = 0;
      if (operation === 0) { carryOut = value >> 7; value = ((value << 1) | carryOut) & 0xff; }
      else if (operation === 1) { carryOut = value & 1; value = ((value >> 1) | (carryOut << 7)) & 0xff; }
      else if (operation === 2) { carryOut = value >> 7; value = ((value << 1) | carryIn) & 0xff; }
      else if (operation === 3) { carryOut = value & 1; value = ((value >> 1) | (carryIn << 7)) & 0xff; }
      else if (operation === 4) { carryOut = value >> 7; value = (value << 1) & 0xff; }
      else if (operation === 5) { carryOut = value & 1; value = ((value >> 1) | (value & 0x80)) & 0xff; }
      else if (operation === 6) { carryOut = value >> 7; value = ((value << 1) | 1) & 0xff; }
      else { carryOut = value & 1; value = (value >> 1) & 0xff; }
      this.setRegister(reg, value);
      this.setSZP(value);
      this.setFlag(Z80_FLAG.H, false);
      this.setFlag(Z80_FLAG.N, false);
      this.setFlag(Z80_FLAG.C, carryOut !== 0);
      return reg === 6 ? 15 : 8;
    }
    if (group === 1) {
      const bitSet = (value & (1 << operation)) !== 0;
      this.setFlag(Z80_FLAG.Z, !bitSet);
      this.setFlag(Z80_FLAG.PV, !bitSet);
      this.setFlag(Z80_FLAG.S, operation === 7 && bitSet);
      this.setFlag(Z80_FLAG.H, true);
      this.setFlag(Z80_FLAG.N, false);
      return reg === 6 ? 12 : 8;
    }
    if (group === 2) value &= ~(1 << operation);
    else value |= 1 << operation;
    this.setRegister(reg, value & 0xff);
    return reg === 6 ? 15 : 8;
  }
  executeED(opcode) {
    if ((opcode & 0xc7) === 0x40) {
      const dest = (opcode >> 3) & 7;
      const value = this.ioRead(this.bc) & 0xff;
      if (dest !== 6) this.setRegister(dest, value);
      this.setSZP(value);
      this.setFlag(Z80_FLAG.H, false);
      this.setFlag(Z80_FLAG.N, false);
      return 12;
    }
    if ((opcode & 0xc7) === 0x41) {
      const source = (opcode >> 3) & 7;
      this.ioWrite(this.bc, source === 6 ? 0 : this.getRegister(source));
      return 12;
    }
    if ((opcode & 0xcf) === 0x42) {
      this.hl = this.sbc16(this.hl, this.getPair((opcode >> 4) & 3));
      return 15;
    }
    if ((opcode & 0xcf) === 0x4a) {
      const carry = this.getFlag(Z80_FLAG.C) ? 1 : 0;
      this.hl = this.add16(this.hl, this.getPair((opcode >> 4) & 3), carry);
      return 15;
    }
    if ((opcode & 0xcf) === 0x43) {
      const address = this.fetch16();
      const value = this.getPair((opcode >> 4) & 3);
      this.write8(address, value & 0xff);
      this.write8((address + 1) & 0xffff, value >> 8);
      return 20;
    }
    if ((opcode & 0xcf) === 0x4b) {
      const address = this.fetch16();
      const value = this.read8(address) | (this.read8((address + 1) & 0xffff) << 8);
      this.setPair((opcode >> 4) & 3, value);
      return 20;
    }
    switch (opcode) {
      case 0x44: case 0x54: case 0x64: case 0x74: {
        const value = this.a;
        this.a = 0;
        this.sub8(value, 0);
        return 8;
      }
      case 0x45: case 0x55: case 0x65: case 0x75:
        this.pc = this.pop16();
        this.iff1 = this.iff2;
        return 14;
      case 0x4d: this.pc = this.pop16(); return 14;
      case 0x46: case 0x4e: this.im = 0; return 8;
      case 0x56: case 0x76: this.im = 1; return 8;
      case 0x5e: case 0x7e: this.im = 2; return 8;
      case 0x47: this.i = this.a; return 9;
      case 0x4f: this.r = this.a; return 9;
      case 0x57:
        this.a = this.i;
        this.setSZP(this.a);
        this.setFlag(Z80_FLAG.PV, this.iff2);
        this.setFlag(Z80_FLAG.H, false);
        this.setFlag(Z80_FLAG.N, false);
        return 9;
      case 0x5f:
        this.a = this.r;
        this.setSZP(this.a);
        this.setFlag(Z80_FLAG.PV, this.iff2);
        this.setFlag(Z80_FLAG.H, false);
        this.setFlag(Z80_FLAG.N, false);
        return 9;
      case 0x67: {
        const mem = this.read8(this.hl);
        this.write8(this.hl, ((this.a & 0x0f) << 4) | (mem >> 4));
        this.a = (this.a & 0xf0) | (mem & 0x0f);
        this.setSZP(this.a);
        this.setFlag(Z80_FLAG.H, false);
        this.setFlag(Z80_FLAG.N, false);
        return 18;
      }
      case 0x6f: {
        const mem = this.read8(this.hl);
        this.write8(this.hl, ((mem & 0x0f) << 4) | (this.a & 0x0f));
        this.a = (this.a & 0xf0) | (mem >> 4);
        this.setSZP(this.a);
        this.setFlag(Z80_FLAG.H, false);
        this.setFlag(Z80_FLAG.N, false);
        return 18;
      }
      case 0xa0: case 0xa8: case 0xb0: case 0xb8: {
        const direction = opcode === 0xa8 || opcode === 0xb8 ? -1 : 1;
        const repeat = opcode === 0xb0 || opcode === 0xb8;
        do {
          this.write8(this.de, this.read8(this.hl));
          this.hl = (this.hl + direction) & 0xffff;
          this.de = (this.de + direction) & 0xffff;
          this.bc = (this.bc - 1) & 0xffff;
        } while (repeat && this.bc !== 0);
        this.setFlag(Z80_FLAG.H, false);
        this.setFlag(Z80_FLAG.N, false);
        this.setFlag(Z80_FLAG.PV, this.bc !== 0);
        return repeat ? 21 : 16;
      }
      case 0xa1: case 0xa9: case 0xb1: case 0xb9: {
        const direction = opcode === 0xa9 || opcode === 0xb9 ? -1 : 1;
        const repeat = opcode === 0xb1 || opcode === 0xb9;
        let diff = 0;
        do {
          diff = this.a - this.read8(this.hl);
          this.hl = (this.hl + direction) & 0xffff;
          this.bc = (this.bc - 1) & 0xffff;
        } while (repeat && this.bc !== 0 && (diff & 0xff) !== 0);
        this.setFlag(Z80_FLAG.S, (diff & 0x80) !== 0);
        this.setFlag(Z80_FLAG.Z, (diff & 0xff) === 0);
        this.setFlag(Z80_FLAG.N, true);
        this.setFlag(Z80_FLAG.PV, this.bc !== 0);
        return repeat ? 21 : 16;
      }
      case 0xa2: case 0xaa: case 0xb2: case 0xba: {
        const direction = opcode === 0xaa || opcode === 0xba ? -1 : 1;
        const repeat = opcode === 0xb2 || opcode === 0xba;
        do {
          this.write8(this.hl, this.ioRead(this.bc));
          this.hl = (this.hl + direction) & 0xffff;
          this.b = (this.b - 1) & 0xff;
        } while (repeat && this.b !== 0);
        this.setFlag(Z80_FLAG.Z, this.b === 0);
        this.setFlag(Z80_FLAG.N, true);
        return repeat ? 21 : 16;
      }
      case 0xa3: case 0xab: case 0xb3: case 0xbb: {
        const direction = opcode === 0xab || opcode === 0xbb ? -1 : 1;
        const repeat = opcode === 0xb3 || opcode === 0xbb;
        do {
          this.ioWrite(this.bc, this.read8(this.hl));
          this.hl = (this.hl + direction) & 0xffff;
          this.b = (this.b - 1) & 0xff;
        } while (repeat && this.b !== 0);
        this.setFlag(Z80_FLAG.Z, this.b === 0);
        this.setFlag(Z80_FLAG.N, true);
        return repeat ? 21 : 16;
      }
      default: return 8;
    }
  }
  executeIndex(registerName) {
    const opcode = this.fetch8();
    const getIndex = () => this[registerName];
    const setIndex = (value) => { this[registerName] = value & 0xffff; };
    if (opcode === 0x21) { setIndex(this.fetch16()); return 14; }
    if (opcode === 0x22) {
      const address = this.fetch16();
      this.write8(address, getIndex() & 0xff);
      this.write8((address + 1) & 0xffff, getIndex() >> 8);
      return 20;
    }
    if (opcode === 0x2a) {
      const address = this.fetch16();
      setIndex(this.read8(address) | (this.read8((address + 1) & 0xffff) << 8));
      return 20;
    }
    if (opcode === 0x23) { setIndex(getIndex() + 1); return 10; }
    if (opcode === 0x2b) { setIndex(getIndex() - 1); return 10; }
    if ((opcode & 0xcf) === 0x09) {
      const pair = (opcode >> 4) & 3;
      const value = pair === 2 ? getIndex() : this.getPair(pair);
      setIndex(this.add16(getIndex(), value));
      return 15;
    }
    if (opcode === 0xe1) { setIndex(this.pop16()); return 14; }
    if (opcode === 0xe5) { this.push16(getIndex()); return 15; }
    if (opcode === 0xe9) { this.pc = getIndex(); return 8; }
    if (opcode === 0xf9) { this.sp = getIndex(); return 10; }
    if (opcode === 0xe3) {
      const low = this.read8(this.sp);
      const high = this.read8((this.sp + 1) & 0xffff);
      this.write8(this.sp, getIndex() & 0xff);
      this.write8((this.sp + 1) & 0xffff, getIndex() >> 8);
      setIndex((high << 8) | low);
      return 23;
    }
    if (opcode === 0xcb) {
      const displacement = this.fetch8();
      const signed = displacement < 128 ? displacement : displacement - 256;
      const address = (getIndex() + signed) & 0xffff;
      const cbOpcode = this.fetch8();
      const operation = (cbOpcode >> 3) & 7;
      const group = cbOpcode >> 6;
      let value = this.read8(address);
      if (group === 1) {
        const bitSet = (value & (1 << operation)) !== 0;
        this.setFlag(Z80_FLAG.Z, !bitSet);
        this.setFlag(Z80_FLAG.PV, !bitSet);
        this.setFlag(Z80_FLAG.H, true);
        this.setFlag(Z80_FLAG.N, false);
        return 20;
      }
      if (group === 2) value &= ~(1 << operation);
      else if (group === 3) value |= 1 << operation;
      else {
        const carryIn = this.getFlag(Z80_FLAG.C) ? 1 : 0;
        let carryOut = 0;
        if (operation === 0) { carryOut = value >> 7; value = ((value << 1) | carryOut) & 0xff; }
        else if (operation === 4) { carryOut = value >> 7; value = (value << 1) & 0xff; }
        else if (operation === 7) { carryOut = value & 1; value = (value >> 1) & 0xff; }
        else if (operation === 2) { carryOut = value >> 7; value = ((value << 1) | carryIn) & 0xff; }
        else { carryOut = value & 1; value = (value >> 1) & 0xff; }
        this.setSZP(value);
        this.setFlag(Z80_FLAG.C, carryOut !== 0);
        this.setFlag(Z80_FLAG.H, false);
        this.setFlag(Z80_FLAG.N, false);
      }
      this.write8(address, value & 0xff);
      const reg = cbOpcode & 7;
      if (reg !== 6) this.setRegister(reg, value & 0xff);
      return 23;
    }
    const needsDisplacement =
      (opcode >= 0x40 && opcode <= 0x7f && ((opcode & 7) === 6 || ((opcode >> 3) & 7) === 6)) ||
      (opcode >= 0x80 && opcode <= 0xbf && (opcode & 7) === 6) ||
      opcode === 0x34 || opcode === 0x35 || opcode === 0x36;
    if (needsDisplacement) {
      const displacement = this.fetch8();
      const signed = displacement < 128 ? displacement : displacement - 256;
      const address = (getIndex() + signed) & 0xffff;
      if (opcode === 0x36) {
        this.write8(address, this.fetch8());
        return 19;
      }
      if (opcode === 0x34) {
        this.write8(address, this.inc8(this.read8(address)));
        return 23;
      }
      if (opcode === 0x35) {
        this.write8(address, this.dec8(this.read8(address)));
        return 23;
      }
      if (opcode >= 0x40 && opcode <= 0x7f) {
        const dest = (opcode >> 3) & 7;
        const source = opcode & 7;
        if (dest === 6) this.write8(address, this.getRegister(source));
        else this.setRegister(dest, this.read8(address));
        return 19;
      }
      this.alu((opcode >> 3) & 7, this.read8(address));
      return 19;
    }
    if (opcode === 0x24 || opcode === 0x25 || opcode === 0x2c || opcode === 0x2d ||
        opcode === 0x26 || opcode === 0x2e ||
        (opcode >= 0x40 && opcode <= 0x7f) || (opcode >= 0x80 && opcode <= 0xbf)) {
      const high = registerName === "ix" ? "ixh" : "iyh";
      const low = registerName === "ix" ? "ixl" : "iyl";
      const getHalf = (which) => which === 4
        ? (getIndex() >> 8) & 0xff : getIndex() & 0xff;
      const setHalf = (which, value) => {
        if (which === 4) setIndex((value << 8) | (getIndex() & 0xff));
        else setIndex((getIndex() & 0xff00) | value);
      };
      void high;
      void low;
      if (opcode === 0x24) { setHalf(4, this.inc8(getHalf(4))); return 8; }
      if (opcode === 0x25) { setHalf(4, this.dec8(getHalf(4))); return 8; }
      if (opcode === 0x2c) { setHalf(5, this.inc8(getHalf(5))); return 8; }
      if (opcode === 0x2d) { setHalf(5, this.dec8(getHalf(5))); return 8; }
      if (opcode === 0x26) { setHalf(4, this.fetch8()); return 11; }
      if (opcode === 0x2e) { setHalf(5, this.fetch8()); return 11; }
      if (opcode >= 0x40 && opcode <= 0x7f) {
        const dest = (opcode >> 3) & 7;
        const source = opcode & 7;
        const readReg = (index) => index === 4 || index === 5 ? getHalf(index) : this.getRegister(index);
        const value = readReg(source);
        if (dest === 4 || dest === 5) setHalf(dest, value);
        else this.setRegister(dest, value);
        return 8;
      }
      const source = opcode & 7;
      const value = source === 4 || source === 5 ? getHalf(source) : this.getRegister(source);
      this.alu((opcode >> 3) & 7, value);
      return 8;
    }
    return 8;
  }
  loadProgram(bytes, address = 0) {
    bytes.forEach((byte, i) => this.write8((address + i) & 0xffff, byte));
    this.pc = address & 0xffff;
  }
  serialize() {
    return {
      a: this.a, f: this.f, b: this.b, c: this.c, d: this.d, e: this.e,
      h: this.h, l: this.l, ix: this.ix, iy: this.iy, sp: this.sp, pc: this.pc,
      i: this.i, r: this.r, im: this.im, iff1: this.iff1, iff2: this.iff2,
      halted: this.halted, cycles: this.cycles,
      shadow: [this.aShadow, this.fShadow, this.bShadow, this.cShadow,
        this.dShadow, this.eShadow, this.hShadow, this.lShadow],
    };
  }
  deserialize(state) {
    Object.assign(this, {
      a: state.a, f: state.f, b: state.b, c: state.c, d: state.d, e: state.e,
      h: state.h, l: state.l, ix: state.ix, iy: state.iy, sp: state.sp, pc: state.pc,
      i: state.i, r: state.r, im: state.im, iff1: state.iff1, iff2: state.iff2,
      halted: state.halted, cycles: state.cycles,
    });
    [this.aShadow, this.fShadow, this.bShadow, this.cShadow,
      this.dShadow, this.eShadow, this.hShadow, this.lShadow] = state.shadow;
  }
}
