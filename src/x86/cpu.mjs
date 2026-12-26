import {
  ALU_NAMES, Memory, Registers, conditionHolds, hex, maskFor,
  physicalAddress, signBitFor, signExtend8, toSigned,
} from "./core.mjs";

export class CpuError extends Error {
  constructor(message, cs, ip, opcode) {
    super(message);
    this.name = "CpuError";
    this.cs = cs;
    this.ip = ip;
    this.opcode = opcode;
  }
}
export class DivideError extends CpuError {
  constructor(cs, ip) {
    super("divide error", cs, ip, null);
    this.name = "DivideError";
  }
}
const RM_BASES = [
  ["bx", "si"], ["bx", "di"], ["bp", "si"], ["bp", "di"],
  ["si"], ["di"], ["bp"], ["bx"],
];
export class Cpu {
  constructor(memory = new Memory(), hooks = {}) {
    this.memory = memory;
    this.regs = new Registers();
    this.hooks = hooks;
    this.halted = false;
    this.instructionsExecuted = 0;
    this.lastInstruction = null;
    this.prefixes = null;
  }
  reset() {
    this.regs.reset();
    this.halted = false;
    this.instructionsExecuted = 0;
    this.lastInstruction = null;
  }
  get flags() {
    return this.regs.flags;
  }
  physical(segment, offset) {
    return physicalAddress(segment, offset);
  }
  fetch8() {
    const value = this.memory.read8(this.regs.cs, this.regs.ip);
    this.regs.ip = (this.regs.ip + 1) & 0xffff;
    return value;
  }
  fetch16() {
    const low = this.fetch8();
    const high = this.fetch8();
    return low | (high << 8);
  }
  peek8(offset = 0) {
    return this.memory.read8(this.regs.cs, (this.regs.ip + offset) & 0xffff);
  }
  push16(value) {
    this.regs.sp = (this.regs.sp - 2) & 0xffff;
    this.memory.write16(this.regs.ss, this.regs.sp, value & 0xffff);
  }
  pop16() {
    const value = this.memory.read16(this.regs.ss, this.regs.sp);
    this.regs.sp = (this.regs.sp + 2) & 0xffff;
    return value;
  }
  decodeModRm() {
    const byte = this.fetch8();
    const mod = (byte >> 6) & 3;
    const reg = (byte >> 3) & 7;
    const rm = byte & 7;
    const decoded = { byte, mod, reg, rm, isMemory: mod !== 3, segment: null, offset: 0 };
    if (mod === 3) {
      return decoded;
    }
    let offset = 0;
    let usesBp = false;
    if (mod === 0 && rm === 6) {
      offset = this.fetch16();
    } else {
      for (const name of RM_BASES[rm]) {
        offset = (offset + this.regs[name]) & 0xffff;
        if (name === "bp") {
          usesBp = true;
        }
      }
      if (mod === 1) {
        offset = (offset + signExtend8(this.fetch8())) & 0xffff;
      } else if (mod === 2) {
        offset = (offset + this.fetch16()) & 0xffff;
      }
    }
    decoded.offset = offset & 0xffff;
    const override = this.prefixes ? this.prefixes.segmentOverride : null;
    if (override !== null && override !== undefined) {
      decoded.segment = this.regs.getSeg(override);
      decoded.segmentIndex = override;
    } else if (usesBp) {
      decoded.segment = this.regs.ss;
      decoded.segmentIndex = 2;
    } else {
      decoded.segment = this.regs.ds;
      decoded.segmentIndex = 3;
    }
    return decoded;
  }
  readRm(decoded, size) {
    if (!decoded.isMemory) {
      return size === 8 ? this.regs.get8(decoded.rm) : this.regs.get16(decoded.rm);
    }
    return this.memory.read(decoded.segment, decoded.offset, size);
  }
  writeRm(decoded, size, value) {
    if (!decoded.isMemory) {
      if (size === 8) {
        this.regs.set8(decoded.rm, value);
      } else {
        this.regs.set16(decoded.rm, value);
      }
      return;
    }
    this.memory.write(decoded.segment, decoded.offset, size, value);
  }
  readReg(decoded, size) {
    return size === 8 ? this.regs.get8(decoded.reg) : this.regs.get16(decoded.reg);
  }
  writeReg(decoded, size, value) {
    if (size === 8) {
      this.regs.set8(decoded.reg, value);
    } else {
      this.regs.set16(decoded.reg, value);
    }
  }
  alu(operation, left, right, size, storeResult = true) {
    const mask = maskFor(size);
    const sign = signBitFor(size);
    const a = left & mask;
    const b = right & mask;
    let result = 0;
    const name = typeof operation === "number" ? ALU_NAMES[operation] : operation;
    if (name === "add" || name === "adc") {
      const carry = name === "adc" && this.flags.cf ? 1 : 0;
      const full = a + b + carry;
      result = full & mask;
      this.flags.cf = full > mask;
      this.flags.af = ((a & 0x0f) + (b & 0x0f) + carry) > 0x0f;
      this.flags.of = ((a ^ result) & (b ^ result) & sign) !== 0;
      this.flags.setSZP(result, size);
    } else if (name === "sub" || name === "sbb" || name === "cmp") {
      const borrow = name === "sbb" && this.flags.cf ? 1 : 0;
      const full = a - b - borrow;
      result = full & mask;
      this.flags.cf = full < 0;
      this.flags.af = (a & 0x0f) < ((b & 0x0f) + borrow);
      this.flags.of = ((a ^ b) & (a ^ result) & sign) !== 0;
      this.flags.setSZP(result, size);
    } else if (name === "or") {
      result = this.flags.setLogic(a | b, size);
    } else if (name === "and" || name === "test") {
      result = this.flags.setLogic(a & b, size);
    } else if (name === "xor") {
      result = this.flags.setLogic(a ^ b, size);
    } else {
      throw new Error(`unknown ALU operation ${name}`);
    }
    return storeResult ? result : a;
  }
  incDec(value, size, increment) {
    const mask = maskFor(size);
    const sign = signBitFor(size);
    const oldCf = this.flags.cf;
    const result = (value + (increment ? 1 : -1)) & mask;
    if (increment) {
      this.flags.of = result === sign;
      this.flags.af = (value & 0x0f) === 0x0f;
    } else {
      this.flags.of = result === sign - 1;
      this.flags.af = (value & 0x0f) === 0x00;
    }
    this.flags.setSZP(result, size);
    this.flags.cf = oldCf;
    return result;
  }
  shift(kind, value, size, count) {
    const mask = maskFor(size);
    const bits = size;
    let result = value & mask;
    const maskedCount = count & 0x1f;
    if (maskedCount === 0) {
      return result;
    }
    for (let step = 0; step < maskedCount; step += 1) {
      if (kind === 0) {
        const carry = (result & signBitFor(size)) !== 0;
        result = ((result << 1) | (carry ? 1 : 0)) & mask;
        this.flags.cf = carry;
      } else if (kind === 1) {
        const carry = (result & 1) !== 0;
        result = (result >> 1) | (carry ? signBitFor(size) : 0);
        this.flags.cf = carry;
      } else if (kind === 2) {
        const carry = (result & signBitFor(size)) !== 0;
        result = ((result << 1) | (this.flags.cf ? 1 : 0)) & mask;
        this.flags.cf = carry;
      } else if (kind === 3) {
        const carry = (result & 1) !== 0;
        result = (result >> 1) | (this.flags.cf ? signBitFor(size) : 0);
        this.flags.cf = carry;
      } else if (kind === 4 || kind === 6) {
        this.flags.cf = (result & signBitFor(size)) !== 0;
        result = (result << 1) & mask;
      } else if (kind === 5) {
        this.flags.cf = (result & 1) !== 0;
        result = (result >> 1) & mask;
      } else if (kind === 7) {
        this.flags.cf = (result & 1) !== 0;
        result = ((result >> 1) | (result & signBitFor(size))) & mask;
      }
    }
    if (kind >= 4) {
      this.flags.setSZP(result, size);
      this.flags.af = false;
    }
    if (maskedCount === 1) {
      if (kind === 0 || kind === 2 || kind === 4 || kind === 6) {
        this.flags.of = ((result & signBitFor(size)) !== 0) !== this.flags.cf;
      } else if (kind === 5) {
        this.flags.of = (value & signBitFor(size)) !== 0;
      } else if (kind === 7) {
        this.flags.of = false;
      } else if (kind === 1 || kind === 3) {
        const top = (result & signBitFor(size)) !== 0;
        const next = (result & (signBitFor(size) >> 1)) !== 0;
        this.flags.of = top !== next;
      }
    }
    void bits;
    return result & mask;
  }
  multiply(kind, operand, size) {
    if (size === 8) {
      if (kind === "mul") {
        const full = this.regs.al * (operand & 0xff);
        this.regs.ax = full & 0xffff;
        this.flags.cf = this.regs.ah !== 0;
        this.flags.of = this.flags.cf;
      } else {
        const full = toSigned(this.regs.al, 8) * toSigned(operand, 8);
        this.regs.ax = full & 0xffff;
        const signExtended = toSigned(this.regs.al, 8) & 0xff;
        this.flags.cf = this.regs.ah !== signExtended;
        this.flags.of = this.flags.cf;
      }
      this.flags.setSZP(this.regs.al, 8);
      return;
    }
    if (kind === "mul") {
      const full = this.regs.ax * (operand & 0xffff);
      this.regs.ax = full & 0xffff;
      this.regs.dx = Math.floor(full / 0x10000) & 0xffff;
      this.flags.cf = this.regs.dx !== 0;
      this.flags.of = this.flags.cf;
    } else {
      const full = toSigned(this.regs.ax, 16) * toSigned(operand, 16);
      const wrapped = full >>> 0;
      this.regs.ax = wrapped & 0xffff;
      this.regs.dx = (wrapped >>> 16) & 0xffff;
      const signExtended = toSigned(this.regs.ax, 16) < 0 ? 0xffff : 0;
      this.flags.cf = this.regs.dx !== signExtended;
      this.flags.of = this.flags.cf;
    }
    this.flags.setSZP(this.regs.ax, 16);
  }
  divide(kind, operand, size, startCs, startIp) {
    if (size === 8) {
      const divisor = operand & 0xff;
      if (divisor === 0) {
        throw new DivideError(startCs, startIp);
      }
      if (kind === "div") {
        const quotient = Math.floor(this.regs.ax / divisor);
        if (quotient > 0xff) {
          throw new DivideError(startCs, startIp);
        }
        const remainder = this.regs.ax % divisor;
        this.regs.al = quotient;
        this.regs.ah = remainder;
      } else {
        const dividend = toSigned(this.regs.ax, 16);
        const signedDivisor = toSigned(divisor, 8);
        const quotient = Math.trunc(dividend / signedDivisor);
        if (quotient < -128 || quotient > 127) {
          throw new DivideError(startCs, startIp);
        }
        this.regs.al = quotient & 0xff;
        this.regs.ah = (dividend - quotient * signedDivisor) & 0xff;
      }
      return;
    }
    const divisor = operand & 0xffff;
    if (divisor === 0) {
      throw new DivideError(startCs, startIp);
    }
    if (kind === "div") {
      const dividend = this.regs.dx * 0x10000 + this.regs.ax;
      const quotient = Math.floor(dividend / divisor);
      if (quotient > 0xffff) {
        throw new DivideError(startCs, startIp);
      }
      this.regs.ax = quotient;
      this.regs.dx = dividend % divisor;
    } else {
      let dividend = this.regs.dx * 0x10000 + this.regs.ax;
      if (dividend >= 0x80000000) {
        dividend -= 0x100000000;
      }
      const signedDivisor = toSigned(divisor, 16);
      const quotient = Math.trunc(dividend / signedDivisor);
      if (quotient < -32768 || quotient > 32767) {
        throw new DivideError(startCs, startIp);
      }
      this.regs.ax = quotient & 0xffff;
      this.regs.dx = (dividend - quotient * signedDivisor) & 0xffff;
    }
  }
  raiseInterrupt(number, returnCs, returnIp) {
    if (this.hooks.onInterrupt) {
      const handled = this.hooks.onInterrupt(number, this);
      if (handled) {
        return;
      }
    }
    const vector = this.memory.getInterruptVector(number);
    if (vector.segment === 0 && vector.offset === 0) {
      throw new CpuError(`unhandled interrupt ${hex(number, 2)}h`, returnCs, returnIp, 0xcd);
    }
    this.push16(this.flags.toWord());
    this.flags.if = false;
    this.flags.tf = false;
    this.push16(returnCs);
    this.push16(returnIp);
    this.regs.cs = vector.segment;
    this.regs.ip = vector.offset;
  }
  stringStep(size, operation) {
    const step = (size === 8 ? 1 : 2) * (this.flags.df ? -1 : 1);
    const sourceSegment = this.prefixes.segmentOverride !== null &&
      this.prefixes.segmentOverride !== undefined
      ? this.regs.getSeg(this.prefixes.segmentOverride)
      : this.regs.ds;
    if (operation === "movs") {
      const value = this.memory.read(sourceSegment, this.regs.si, size);
      this.memory.write(this.regs.es, this.regs.di, size, value);
      this.regs.si = (this.regs.si + step) & 0xffff;
      this.regs.di = (this.regs.di + step) & 0xffff;
    } else if (operation === "stos") {
      const value = size === 8 ? this.regs.al : this.regs.ax;
      this.memory.write(this.regs.es, this.regs.di, size, value);
      this.regs.di = (this.regs.di + step) & 0xffff;
    } else if (operation === "lods") {
      const value = this.memory.read(sourceSegment, this.regs.si, size);
      if (size === 8) {
        this.regs.al = value;
      } else {
        this.regs.ax = value;
      }
      this.regs.si = (this.regs.si + step) & 0xffff;
    } else if (operation === "cmps") {
      const left = this.memory.read(sourceSegment, this.regs.si, size);
      const right = this.memory.read(this.regs.es, this.regs.di, size);
      this.alu("cmp", left, right, size, false);
      this.regs.si = (this.regs.si + step) & 0xffff;
      this.regs.di = (this.regs.di + step) & 0xffff;
    } else if (operation === "scas") {
      const accumulator = size === 8 ? this.regs.al : this.regs.ax;
      const value = this.memory.read(this.regs.es, this.regs.di, size);
      this.alu("cmp", accumulator, value, size, false);
      this.regs.di = (this.regs.di + step) & 0xffff;
    }
  }
  executeString(size, operation) {
    const repeat = this.prefixes.repeat;
    if (!repeat) {
      this.stringStep(size, operation);
      return;
    }
    let guard = 0;
    while (this.regs.cx !== 0) {
      this.regs.cx = (this.regs.cx - 1) & 0xffff;
      this.stringStep(size, operation);
      guard += 1;
      if (guard > 0x10000) {
        break;
      }
      if (operation === "cmps" || operation === "scas") {
        if (repeat === "rep" && !this.flags.zf) {
          break;
        }
        if (repeat === "repne" && this.flags.zf) {
          break;
        }
      }
    }
  }
  step() {
    if (this.halted) {
      return { halted: true, executed: false };
    }
    const startCs = this.regs.cs;
    const startIp = this.regs.ip;
    this.prefixes = { repeat: null, segmentOverride: null, lock: false };
    let opcode = this.fetch8();
    let prefixCount = 0;
    while ([0xf0, 0xf2, 0xf3, 0x26, 0x2e, 0x36, 0x3e].includes(opcode)) {
      prefixCount += 1;
      if (prefixCount > 8) {
        throw new CpuError("too many instruction prefixes", startCs, startIp, opcode);
      }
      if (opcode === 0xf3) this.prefixes.repeat = "rep";
      if (opcode === 0xf2) this.prefixes.repeat = "repne";
      if (opcode === 0xf0) this.prefixes.lock = true;
      if (opcode === 0x26) this.prefixes.segmentOverride = 0;
      if (opcode === 0x2e) this.prefixes.segmentOverride = 1;
      if (opcode === 0x36) this.prefixes.segmentOverride = 2;
      if (opcode === 0x3e) this.prefixes.segmentOverride = 3;
      opcode = this.fetch8();
    }
    this.executeOpcode(opcode, startCs, startIp);
    this.instructionsExecuted += 1;
    this.lastInstruction = {
      cs: startCs, ip: startIp, opcode,
      nextCs: this.regs.cs, nextIp: this.regs.ip, halted: this.halted,
    };
    if (this.hooks.onInstruction) {
      this.hooks.onInstruction(this.lastInstruction, this);
    }
    return { halted: this.halted, executed: true, ...this.lastInstruction };
  }
  run(maxInstructions = 100000) {
    let executed = 0;
    while (!this.halted && executed < maxInstructions) {
      this.step();
      executed += 1;
    }
    return { executed, halted: this.halted, limitReached: !this.halted };
  }
  executeOpcode(opcode, startCs, startIp) {
    const regs = this.regs;
    const flags = this.flags;
    if (opcode <= 0x3d && (opcode & 7) <= 5 && ((opcode >> 3) & 7) <= 7) {
      const forms = opcode & 7;
      if (!(opcode === 0x06 || opcode === 0x07)) {
        const operation = (opcode >> 3) & 7;
        if (forms <= 3) {
          const size = forms % 2 === 0 ? 8 : 16;
          const decoded = this.decodeModRm();
          if (forms <= 1) {
            const result = this.alu(operation, this.readRm(decoded, size),
              this.readReg(decoded, size), size);
            if (ALU_NAMES[operation] !== "cmp") {
              this.writeRm(decoded, size, result);
            }
          } else {
            const result = this.alu(operation, this.readReg(decoded, size),
              this.readRm(decoded, size), size);
            if (ALU_NAMES[operation] !== "cmp") {
              this.writeReg(decoded, size, result);
            }
          }
          return;
        }
        if (forms === 4) {
          const immediate = this.fetch8();
          const result = this.alu(operation, regs.al, immediate, 8);
          if (ALU_NAMES[operation] !== "cmp") regs.al = result;
          return;
        }
        if (forms === 5) {
          const immediate = this.fetch16();
          const result = this.alu(operation, regs.ax, immediate, 16);
          if (ALU_NAMES[operation] !== "cmp") regs.ax = result;
          return;
        }
      }
    }
    switch (opcode) {
      case 0x06: this.push16(regs.es); return;
      case 0x07: regs.es = this.pop16(); return;
      case 0x0e: this.push16(regs.cs); return;
      case 0x16: this.push16(regs.ss); return;
      case 0x17: regs.ss = this.pop16(); return;
      case 0x1e: this.push16(regs.ds); return;
      case 0x1f: regs.ds = this.pop16(); return;
      case 0x27: this.decimalAdjustAfterAdd(); return;
      case 0x2f: this.decimalAdjustAfterSub(); return;
      case 0x37: this.asciiAdjustAfterAdd(); return;
      case 0x3f: this.asciiAdjustAfterSub(); return;
      case 0x40: case 0x41: case 0x42: case 0x43:
      case 0x44: case 0x45: case 0x46: case 0x47: {
        const index = opcode - 0x40;
        regs.set16(index, this.incDec(regs.get16(index), 16, true));
        return;
      }
      case 0x48: case 0x49: case 0x4a: case 0x4b:
      case 0x4c: case 0x4d: case 0x4e: case 0x4f: {
        const index = opcode - 0x48;
        regs.set16(index, this.incDec(regs.get16(index), 16, false));
        return;
      }
      case 0x50: case 0x51: case 0x52: case 0x53:
      case 0x54: case 0x55: case 0x56: case 0x57:
        this.push16(regs.get16(opcode - 0x50));
        return;
      case 0x58: case 0x59: case 0x5a: case 0x5b:
      case 0x5c: case 0x5d: case 0x5e: case 0x5f:
        regs.set16(opcode - 0x58, this.pop16());
        return;
      case 0x60: {
        const originalSp = regs.sp;
        this.push16(regs.ax); this.push16(regs.cx);
        this.push16(regs.dx); this.push16(regs.bx);
        this.push16(originalSp); this.push16(regs.bp);
        this.push16(regs.si); this.push16(regs.di);
        return;
      }
      case 0x61:
        regs.di = this.pop16(); regs.si = this.pop16();
        regs.bp = this.pop16(); this.pop16();
        regs.bx = this.pop16(); regs.dx = this.pop16();
        regs.cx = this.pop16(); regs.ax = this.pop16();
        return;
      case 0x68: this.push16(this.fetch16()); return;
      case 0x69: case 0x6b: {
        const decoded = this.decodeModRm();
        const source = this.readRm(decoded, 16);
        const immediate = opcode === 0x69 ? this.fetch16() : signExtend8(this.fetch8()) & 0xffff;
        const full = toSigned(source, 16) * toSigned(immediate, 16);
        const result = full & 0xffff;
        this.writeReg(decoded, 16, result);
        flags.cf = full !== toSigned(result, 16);
        flags.of = flags.cf;
        flags.setSZP(result, 16);
        return;
      }
      case 0x6a: this.push16(signExtend8(this.fetch8()) & 0xffff); return;
      case 0x70: case 0x71: case 0x72: case 0x73:
      case 0x74: case 0x75: case 0x76: case 0x77:
      case 0x78: case 0x79: case 0x7a: case 0x7b:
      case 0x7c: case 0x7d: case 0x7e: case 0x7f: {
        const displacement = signExtend8(this.fetch8());
        if (conditionHolds(opcode & 0x0f, flags)) {
          regs.ip = (regs.ip + displacement) & 0xffff;
        }
        return;
      }
      case 0x80: case 0x81: case 0x82: case 0x83: {
        const size = opcode === 0x81 || opcode === 0x83 ? 16 : 8;
        const decoded = this.decodeModRm();
        let immediate;
        if (opcode === 0x81) immediate = this.fetch16();
        else if (opcode === 0x83) immediate = signExtend8(this.fetch8()) & 0xffff;
        else immediate = this.fetch8();
        const result = this.alu(decoded.reg, this.readRm(decoded, size), immediate, size);
        if (ALU_NAMES[decoded.reg] !== "cmp") {
          this.writeRm(decoded, size, result);
        }
        return;
      }
      case 0x84: case 0x85: {
        const size = opcode === 0x84 ? 8 : 16;
        const decoded = this.decodeModRm();
        this.alu("test", this.readRm(decoded, size), this.readReg(decoded, size), size, false);
        return;
      }
      case 0x86: case 0x87: {
        const size = opcode === 0x86 ? 8 : 16;
        const decoded = this.decodeModRm();
        const rmValue = this.readRm(decoded, size);
        const regValue = this.readReg(decoded, size);
        this.writeRm(decoded, size, regValue);
        this.writeReg(decoded, size, rmValue);
        return;
      }
      case 0x88: case 0x89: case 0x8a: case 0x8b: {
        const size = opcode === 0x88 || opcode === 0x8a ? 8 : 16;
        const decoded = this.decodeModRm();
        if (opcode === 0x88 || opcode === 0x89) {
          this.writeRm(decoded, size, this.readReg(decoded, size));
        } else {
          this.writeReg(decoded, size, this.readRm(decoded, size));
        }
        return;
      }
      case 0x8c: {
        const decoded = this.decodeModRm();
        this.writeRm(decoded, 16, regs.getSeg(decoded.reg & 3));
        return;
      }
      case 0x8d: {
        const decoded = this.decodeModRm();
        if (!decoded.isMemory) {
          throw new CpuError("LEA requires a memory operand", startCs, startIp, opcode);
        }
        this.writeReg(decoded, 16, decoded.offset);
        return;
      }
      case 0x8e: {
        const decoded = this.decodeModRm();
        regs.setSeg(decoded.reg & 3, this.readRm(decoded, 16));
        return;
      }
      case 0x8f: {
        const decoded = this.decodeModRm();
        if (decoded.reg !== 0) break;
        const value = this.pop16();
        this.writeRm(decoded, 16, value);
        return;
      }
      case 0x90: return;
      case 0x91: case 0x92: case 0x93: case 0x94:
      case 0x95: case 0x96: case 0x97: {
        const index = opcode - 0x90;
        const other = regs.get16(index);
        regs.set16(index, regs.ax);
        regs.ax = other;
        return;
      }
      case 0x98:
        regs.ah = regs.al & 0x80 ? 0xff : 0x00;
        return;
      case 0x99:
        regs.dx = regs.ax & 0x8000 ? 0xffff : 0x0000;
        return;
      case 0x9a: {
        const offset = this.fetch16();
        const segment = this.fetch16();
        this.push16(regs.cs);
        this.push16(regs.ip);
        regs.cs = segment;
        regs.ip = offset;
        return;
      }
      case 0x9b: return;
      case 0x9c: this.push16(flags.toWord()); return;
      case 0x9d: flags.fromWord(this.pop16()); return;
      case 0x9e: {
        const value = regs.ah;
        flags.sf = (value & 0x80) !== 0;
        flags.zf = (value & 0x40) !== 0;
        flags.af = (value & 0x10) !== 0;
        flags.pf = (value & 0x04) !== 0;
        flags.cf = (value & 0x01) !== 0;
        return;
      }
      case 0x9f: {
        let value = 0x02;
        if (flags.sf) value |= 0x80;
        if (flags.zf) value |= 0x40;
        if (flags.af) value |= 0x10;
        if (flags.pf) value |= 0x04;
        if (flags.cf) value |= 0x01;
        regs.ah = value;
        return;
      }
      case 0xa0: case 0xa1: case 0xa2: case 0xa3: {
        const offset = this.fetch16();
        const segment = this.prefixes.segmentOverride !== null
          ? regs.getSeg(this.prefixes.segmentOverride) : regs.ds;
        if (opcode === 0xa0) regs.al = this.memory.read8(segment, offset);
        if (opcode === 0xa1) regs.ax = this.memory.read16(segment, offset);
        if (opcode === 0xa2) this.memory.write8(segment, offset, regs.al);
        if (opcode === 0xa3) this.memory.write16(segment, offset, regs.ax);
        return;
      }
      case 0xa4: this.executeString(8, "movs"); return;
      case 0xa5: this.executeString(16, "movs"); return;
      case 0xa6: this.executeString(8, "cmps"); return;
      case 0xa7: this.executeString(16, "cmps"); return;
      case 0xa8: this.alu("test", regs.al, this.fetch8(), 8, false); return;
      case 0xa9: this.alu("test", regs.ax, this.fetch16(), 16, false); return;
      case 0xaa: this.executeString(8, "stos"); return;
      case 0xab: this.executeString(16, "stos"); return;
      case 0xac: this.executeString(8, "lods"); return;
      case 0xad: this.executeString(16, "lods"); return;
      case 0xae: this.executeString(8, "scas"); return;
      case 0xaf: this.executeString(16, "scas"); return;
      case 0xb0: case 0xb1: case 0xb2: case 0xb3:
      case 0xb4: case 0xb5: case 0xb6: case 0xb7:
        regs.set8(opcode - 0xb0, this.fetch8());
        return;
      case 0xb8: case 0xb9: case 0xba: case 0xbb:
      case 0xbc: case 0xbd: case 0xbe: case 0xbf:
        regs.set16(opcode - 0xb8, this.fetch16());
        return;
      case 0xc0: case 0xc1: {
        const size = opcode === 0xc0 ? 8 : 16;
        const decoded = this.decodeModRm();
        const count = this.fetch8();
        this.writeRm(decoded, size,
          this.shift(decoded.reg, this.readRm(decoded, size), size, count));
        return;
      }
      case 0xc2: {
        const extra = this.fetch16();
        regs.ip = this.pop16();
        regs.sp = (regs.sp + extra) & 0xffff;
        return;
      }
      case 0xc3: regs.ip = this.pop16(); return;
      case 0xc4: case 0xc5: {
        const decoded = this.decodeModRm();
        if (!decoded.isMemory) break;
        const offset = this.memory.read16(decoded.segment, decoded.offset);
        const segment = this.memory.read16(decoded.segment, (decoded.offset + 2) & 0xffff);
        this.writeReg(decoded, 16, offset);
        if (opcode === 0xc4) regs.es = segment;
        else regs.ds = segment;
        return;
      }
      case 0xc6: case 0xc7: {
        const size = opcode === 0xc6 ? 8 : 16;
        const decoded = this.decodeModRm();
        if (decoded.reg !== 0) break;
        const immediate = size === 8 ? this.fetch8() : this.fetch16();
        this.writeRm(decoded, size, immediate);
        return;
      }
      case 0xc8: {
        const frameSize = this.fetch16();
        const level = this.fetch8() & 0x1f;
        this.push16(regs.bp);
        const framePointer = regs.sp;
        for (let index = 1; index < level; index += 1) {
          regs.bp = (regs.bp - 2) & 0xffff;
          this.push16(this.memory.read16(regs.ss, regs.bp));
        }
        if (level > 0) this.push16(framePointer);
        regs.bp = framePointer;
        regs.sp = (regs.sp - frameSize) & 0xffff;
        return;
      }
      case 0xc9:
        regs.sp = regs.bp;
        regs.bp = this.pop16();
        return;
      case 0xca: {
        const extra = this.fetch16();
        regs.ip = this.pop16();
        regs.cs = this.pop16();
        regs.sp = (regs.sp + extra) & 0xffff;
        return;
      }
      case 0xcb:
        regs.ip = this.pop16();
        regs.cs = this.pop16();
        return;
      case 0xcc: this.raiseInterrupt(3, startCs, regs.ip); return;
      case 0xcd: {
        const number = this.fetch8();
        this.raiseInterrupt(number, startCs, regs.ip);
        return;
      }
      case 0xce:
        if (flags.of) this.raiseInterrupt(4, startCs, regs.ip);
        return;
      case 0xcf:
        regs.ip = this.pop16();
        regs.cs = this.pop16();
        flags.fromWord(this.pop16());
        return;
      case 0xd0: case 0xd1: case 0xd2: case 0xd3: {
        const size = opcode === 0xd0 || opcode === 0xd2 ? 8 : 16;
        const count = opcode <= 0xd1 ? 1 : regs.cl;
        const decoded = this.decodeModRm();
        this.writeRm(decoded, size,
          this.shift(decoded.reg, this.readRm(decoded, size), size, count));
        return;
      }
      case 0xd4: {
        const base = this.fetch8();
        if (base === 0) throw new DivideError(startCs, startIp);
        regs.ah = Math.floor(regs.al / base);
        regs.al = regs.al % base;
        flags.setSZP(regs.al, 8);
        return;
      }
      case 0xd5: {
        const base = this.fetch8();
        regs.al = (regs.ah * base + regs.al) & 0xff;
        regs.ah = 0;
        flags.setSZP(regs.al, 8);
        return;
      }
      case 0xd7: {
        const segment = this.prefixes.segmentOverride !== null
          ? regs.getSeg(this.prefixes.segmentOverride) : regs.ds;
        regs.al = this.memory.read8(segment, (regs.bx + regs.al) & 0xffff);
        return;
      }
      case 0xe0: case 0xe1: case 0xe2: case 0xe3: {
        const displacement = signExtend8(this.fetch8());
        let take = false;
        if (opcode === 0xe3) {
          take = regs.cx === 0;
        } else {
          regs.cx = (regs.cx - 1) & 0xffff;
          if (opcode === 0xe2) take = regs.cx !== 0;
          if (opcode === 0xe1) take = regs.cx !== 0 && flags.zf;
          if (opcode === 0xe0) take = regs.cx !== 0 && !flags.zf;
        }
        if (take) regs.ip = (regs.ip + displacement) & 0xffff;
        return;
      }
      case 0xe4: regs.al = this.portIn(this.fetch8(), 8); return;
      case 0xe5: regs.ax = this.portIn(this.fetch8(), 16); return;
      case 0xe6: this.portOut(this.fetch8(), 8, regs.al); return;
      case 0xe7: this.portOut(this.fetch8(), 16, regs.ax); return;
      case 0xe8: {
        const displacement = toSigned(this.fetch16(), 16);
        this.push16(regs.ip);
        regs.ip = (regs.ip + displacement) & 0xffff;
        return;
      }
      case 0xe9: {
        const displacement = toSigned(this.fetch16(), 16);
        regs.ip = (regs.ip + displacement) & 0xffff;
        return;
      }
      case 0xea: {
        const offset = this.fetch16();
        const segment = this.fetch16();
        regs.ip = offset;
        regs.cs = segment;
        return;
      }
      case 0xeb: {
        const displacement = signExtend8(this.fetch8());
        regs.ip = (regs.ip + displacement) & 0xffff;
        return;
      }
      case 0xec: regs.al = this.portIn(regs.dx, 8); return;
      case 0xed: regs.ax = this.portIn(regs.dx, 16); return;
      case 0xee: this.portOut(regs.dx, 8, regs.al); return;
      case 0xef: this.portOut(regs.dx, 16, regs.ax); return;
      case 0xf4: this.halted = true; return;
      case 0xf5: flags.cf = !flags.cf; return;
      case 0xf6: case 0xf7: {
        const size = opcode === 0xf6 ? 8 : 16;
        const decoded = this.decodeModRm();
        this.executeGroupF6(decoded, size, startCs, startIp);
        return;
      }
      case 0xf8: flags.cf = false; return;
      case 0xf9: flags.cf = true; return;
      case 0xfa: flags.if = false; return;
      case 0xfb: flags.if = true; return;
      case 0xfc: flags.df = false; return;
      case 0xfd: flags.df = true; return;
      case 0xfe: {
        const decoded = this.decodeModRm();
        if (decoded.reg === 0) {
          this.writeRm(decoded, 8, this.incDec(this.readRm(decoded, 8), 8, true));
          return;
        }
        if (decoded.reg === 1) {
          this.writeRm(decoded, 8, this.incDec(this.readRm(decoded, 8), 8, false));
          return;
        }
        break;
      }
      case 0xff: {
        const decoded = this.decodeModRm();
        this.executeGroupFf(decoded, startCs, startIp);
        return;
      }
      default:
        break;
    }
    throw new CpuError(
      `unsupported opcode ${hex(opcode, 2)}h at ${hex(startCs)}:${hex(startIp)}`,
      startCs, startIp, opcode);
  }
  executeGroupF6(decoded, size, startCs, startIp) {
    const regs = this.regs;
    if (decoded.reg === 0 || decoded.reg === 1) {
      const immediate = size === 8 ? this.fetch8() : this.fetch16();
      this.alu("test", this.readRm(decoded, size), immediate, size, false);
      return;
    }
    const value = this.readRm(decoded, size);
    if (decoded.reg === 2) {
      this.writeRm(decoded, size, (~value) & maskFor(size));
      return;
    }
    if (decoded.reg === 3) {
      const result = this.alu("sub", 0, value, size);
      this.writeRm(decoded, size, result);
      this.flags.cf = value !== 0;
      return;
    }
    if (decoded.reg === 4) {
      this.multiply("mul", value, size);
      return;
    }
    if (decoded.reg === 5) {
      this.multiply("imul", value, size);
      return;
    }
    if (decoded.reg === 6) {
      this.divide("div", value, size, startCs, startIp);
      return;
    }
    if (decoded.reg === 7) {
      this.divide("idiv", value, size, startCs, startIp);
      return;
    }
    void regs;
  }
  executeGroupFf(decoded, startCs, startIp) {
    const regs = this.regs;
    if (decoded.reg === 0) {
      this.writeRm(decoded, 16, this.incDec(this.readRm(decoded, 16), 16, true));
      return;
    }
    if (decoded.reg === 1) {
      this.writeRm(decoded, 16, this.incDec(this.readRm(decoded, 16), 16, false));
      return;
    }
    if (decoded.reg === 2) {
      const target = this.readRm(decoded, 16);
      this.push16(regs.ip);
      regs.ip = target;
      return;
    }
    if (decoded.reg === 3) {
      if (!decoded.isMemory) {
        throw new CpuError("far call requires memory", startCs, startIp, 0xff);
      }
      const offset = this.memory.read16(decoded.segment, decoded.offset);
      const segment = this.memory.read16(decoded.segment, (decoded.offset + 2) & 0xffff);
      this.push16(regs.cs);
      this.push16(regs.ip);
      regs.cs = segment;
      regs.ip = offset;
      return;
    }
    if (decoded.reg === 4) {
      regs.ip = this.readRm(decoded, 16);
      return;
    }
    if (decoded.reg === 5) {
      if (!decoded.isMemory) {
        throw new CpuError("far jump requires memory", startCs, startIp, 0xff);
      }
      const offset = this.memory.read16(decoded.segment, decoded.offset);
      const segment = this.memory.read16(decoded.segment, (decoded.offset + 2) & 0xffff);
      regs.ip = offset;
      regs.cs = segment;
      return;
    }
    if (decoded.reg === 6) {
      this.push16(this.readRm(decoded, 16));
      return;
    }
    throw new CpuError("unsupported FF group operation", startCs, startIp, 0xff);
  }
  decimalAdjustAfterAdd() {
    const regs = this.regs;
    const oldAl = regs.al;
    const oldCf = this.flags.cf;
    this.flags.cf = false;
    if ((regs.al & 0x0f) > 9 || this.flags.af) {
      regs.al = (regs.al + 6) & 0xff;
      this.flags.af = true;
    } else {
      this.flags.af = false;
    }
    if (oldAl > 0x99 || oldCf) {
      regs.al = (regs.al + 0x60) & 0xff;
      this.flags.cf = true;
    }
    this.flags.setSZP(regs.al, 8);
  }
  decimalAdjustAfterSub() {
    const regs = this.regs;
    const oldAl = regs.al;
    const oldCf = this.flags.cf;
    this.flags.cf = false;
    if ((regs.al & 0x0f) > 9 || this.flags.af) {
      regs.al = (regs.al - 6) & 0xff;
      this.flags.af = true;
    } else {
      this.flags.af = false;
    }
    if (oldAl > 0x99 || oldCf) {
      regs.al = (regs.al - 0x60) & 0xff;
      this.flags.cf = true;
    }
    this.flags.setSZP(regs.al, 8);
  }
  asciiAdjustAfterAdd() {
    const regs = this.regs;
    if ((regs.al & 0x0f) > 9 || this.flags.af) {
      regs.al = (regs.al + 6) & 0xff;
      regs.ah = (regs.ah + 1) & 0xff;
      this.flags.af = true;
      this.flags.cf = true;
    } else {
      this.flags.af = false;
      this.flags.cf = false;
    }
    regs.al &= 0x0f;
  }
  asciiAdjustAfterSub() {
    const regs = this.regs;
    if ((regs.al & 0x0f) > 9 || this.flags.af) {
      regs.al = (regs.al - 6) & 0xff;
      regs.ah = (regs.ah - 1) & 0xff;
      this.flags.af = true;
      this.flags.cf = true;
    } else {
      this.flags.af = false;
      this.flags.cf = false;
    }
    regs.al &= 0x0f;
  }
  portIn(port, size) {
    if (this.hooks.onPortIn) {
      return this.hooks.onPortIn(port & 0xffff, size, this) &
        (size === 8 ? 0xff : 0xffff);
    }
    return size === 8 ? 0xff : 0xffff;
  }
  portOut(port, size, value) {
    if (this.hooks.onPortOut) {
      this.hooks.onPortOut(port & 0xffff, size, value, this);
    }
  }
}
