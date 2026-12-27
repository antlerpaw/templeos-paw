import {
  u32, s32, signExtend16, signExtend8, clampS16, clamp,
  readU16BE, readU32BE, writeU16BE, writeU32BE,
} from "./util.mjs";
export const SP_STATUS_HALT = 1 << 0;
export const SP_STATUS_BROKE = 1 << 1;
export const SP_STATUS_DMA_BUSY = 1 << 2;
export const SP_STATUS_DMA_FULL = 1 << 3;
export const SP_STATUS_IO_FULL = 1 << 4;
export const SP_STATUS_SSTEP = 1 << 5;
export const SP_STATUS_INTR_BREAK = 1 << 6;
export const SP_STATUS_SIG0 = 1 << 7;
export const SP_STATUS_SIG1 = 1 << 8;
export const SP_STATUS_SIG2 = 1 << 9;
export const SP_STATUS_SIG3 = 1 << 10;
export const SP_STATUS_SIG4 = 1 << 11;
export const SP_STATUS_SIG5 = 1 << 12;
export const SP_STATUS_SIG6 = 1 << 13;
export const SP_STATUS_SIG7 = 1 << 14;
export function broadcastElement(vector, element) {
  const out = new Int16Array(8);
  if (element === 0) {
    out.set(vector);
    return out;
  }
  if (element >= 2 && element <= 3) {
    const half = element - 2;
    for (let i = 0; i < 8; i += 1) {
      out[i] = vector[half * 4 + (i & 3)];
    }
    return out;
  }
  if (element >= 4 && element <= 7) {
    const quarter = element - 4;
    for (let i = 0; i < 8; i += 1) {
      out[i] = vector[quarter * 2 + (i & 1)];
    }
    return out;
  }
  const lane = (element - 8) & 7;
  for (let i = 0; i < 8; i += 1) {
    out[i] = vector[lane];
  }
  return out;
}
export function clampAccumulator(value) {
  if (value > 32767) {
    return 32767;
  }
  if (value < -32768) {
    return -32768;
  }
  return value;
}
export function signedSaturate16(value) {
  return clampS16(value);
}
export function unsignedSaturate16(value) {
  if (value < 0) {
    return 0;
  }
  if (value > 65535) {
    return 65535;
  }
  return value;
}
export class Rsp {
  constructor(bus) {
    this.bus = bus;
    this.regs = new Int32Array(32);
    this.vregs = [];
    for (let i = 0; i < 32; i += 1) {
      this.vregs.push(new Int16Array(8));
    }
    this.accHi = new Int32Array(8);
    this.accMid = new Int32Array(8);
    this.accLo = new Int32Array(8);
    this.vco = 0;
    this.vcc = 0;
    this.vce = 0;
    this.pc = 0;
    this.nextPc = 4;
    this.status = SP_STATUS_HALT;
    this.semaphore = 0;
    this.cycles = 0;
    this.instructions = 0;
    this.divIn = 0;
    this.divOut = 0;
    this.onBreak = null;
  }
  reset() {
    this.regs.fill(0);
    for (const v of this.vregs) {
      v.fill(0);
    }
    this.accHi.fill(0);
    this.accMid.fill(0);
    this.accLo.fill(0);
    this.vco = 0;
    this.vcc = 0;
    this.vce = 0;
    this.pc = 0;
    this.nextPc = 4;
    this.status = SP_STATUS_HALT;
    this.semaphore = 0;
    this.cycles = 0;
    this.instructions = 0;
  }
  get halted() {
    return (this.status & SP_STATUS_HALT) !== 0;
  }
  start(pc = 0) {
    this.pc = pc & 0xfff;
    this.nextPc = (this.pc + 4) & 0xfff;
    this.status &= ~SP_STATUS_HALT;
    this.status &= ~SP_STATUS_BROKE;
  }
  halt() {
    this.status |= SP_STATUS_HALT;
  }
  setSignal(index, value) {
    const bit = SP_STATUS_SIG0 << (index & 7);
    if (value) {
      this.status |= bit;
    } else {
      this.status &= ~bit;
    }
  }
  getSignal(index) {
    const bit = SP_STATUS_SIG0 << (index & 7);
    return (this.status & bit) !== 0;
  }
  writeStatus(value) {
    const clearHalt = value & 1;
    const setHalt = value & 2;
    const clearBroke = value & 4;
    const clearIntr = value & 8;
    const setIntr = value & 16;
    const clearSstep = value & 32;
    const setSstep = value & 64;
    if (clearHalt) {
      this.status &= ~SP_STATUS_HALT;
    }
    if (setHalt) {
      this.status |= SP_STATUS_HALT;
    }
    if (clearBroke) {
      this.status &= ~SP_STATUS_BROKE;
    }
    if (clearIntr) {
      this.status &= ~SP_STATUS_INTR_BREAK;
    }
    if (setIntr) {
      this.status |= SP_STATUS_INTR_BREAK;
    }
    if (clearSstep) {
      this.status &= ~SP_STATUS_SSTEP;
    }
    if (setSstep) {
      this.status |= SP_STATUS_SSTEP;
    }
    for (let i = 0; i < 8; i += 1) {
      const clearBit = 1 << (7 + i * 2);
      const setBit = 1 << (8 + i * 2);
      if (value & clearBit) {
        this.setSignal(i, false);
      }
      if (value & setBit) {
        this.setSignal(i, true);
      }
    }
  }
  readSemaphore() {
    const value = this.semaphore;
    this.semaphore = 1;
    return value;
  }
  writeSemaphore(value) {
    this.semaphore = value & 1;
  }
  dmemRead8(offset) {
    return this.bus.dmem[offset & 0xfff];
  }
  dmemRead16(offset) {
    return readU16BE(this.bus.dmem, offset & 0xffe);
  }
  dmemRead32(offset) {
    return readU32BE(this.bus.dmem, offset & 0xffc);
  }
  dmemWrite8(offset, value) {
    this.bus.dmem[offset & 0xfff] = value & 0xff;
  }
  dmemWrite16(offset, value) {
    writeU16BE(this.bus.dmem, offset & 0xffe, value);
  }
  dmemWrite32(offset, value) {
    writeU32BE(this.bus.dmem, offset & 0xffc, value);
  }
  fetch() {
    return readU32BE(this.bus.imem, this.pc & 0xffc);
  }
  setVectorLane(reg, lane, value) {
    this.vregs[reg & 31][lane & 7] = clampS16(value);
  }
  getVectorLane(reg, lane) {
    return this.vregs[reg & 31][lane & 7];
  }
  setVector(reg, values) {
    for (let i = 0; i < 8; i += 1) {
      this.vregs[reg & 31][i] = clampS16(values[i] || 0);
    }
  }
  getVector(reg) {
    return Array.from(this.vregs[reg & 31]);
  }
  writeAccumulator(lane, value48) {
    const v = value48;
    this.accLo[lane] = v & 0xffff;
    this.accMid[lane] = Math.floor(v / 65536) & 0xffff;
    this.accHi[lane] = Math.floor(v / 4294967296) & 0xffff;
  }
  readAccumulator(lane) {
    let hi = this.accHi[lane] & 0xffff;
    if (hi & 0x8000) {
      hi -= 0x10000;
    }
    const mid = this.accMid[lane] & 0xffff;
    const lo = this.accLo[lane] & 0xffff;
    return hi * 4294967296 + mid * 65536 + lo;
  }
  accumulatorSlice(slice) {
    const out = new Int16Array(8);
    for (let i = 0; i < 8; i += 1) {
      if (slice === 0) {
        out[i] = this.accHi[i] << 16 >> 16;
      } else if (slice === 1) {
        out[i] = this.accMid[i] << 16 >> 16;
      } else {
        out[i] = this.accLo[i] << 16 >> 16;
      }
    }
    return out;
  }
  clampFromAccumulator(lane, unsignedResult) {
    const value = this.readAccumulator(lane);
    const mid = Math.floor(value / 65536);
    if (unsignedResult) {
      if (mid < 0) {
        return 0;
      }
      if (mid > 65535) {
        return 65535;
      }
      return mid;
    }
    return clampS16(mid);
  }
  step() {
    if (this.halted) {
      return { halted: true, pc: this.pc };
    }
    const currentPc = this.pc;
    const instruction = this.fetch();
    this.pc = this.nextPc;
    this.nextPc = (this.pc + 4) & 0xfff;
    this.branchTaken = false;
    this.execute(instruction, currentPc);
    this.instructions += 1;
    this.cycles += 1;
    this.regs[0] = 0;
    if (this.status & SP_STATUS_SSTEP) {
      this.status |= SP_STATUS_HALT;
    }
    return { pc: currentPc, instruction };
  }
  run(maxSteps) {
    let count = 0;
    while (count < maxSteps && !this.halted) {
      this.step();
      count += 1;
    }
    return count;
  }
  branchTo(target) {
    this.nextPc = target & 0xfff;
    this.branchTaken = true;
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
      case 0x02:
        this.branchTo((instruction & 0x3ffffff) << 2);
        return;
      case 0x03:
        this.regs[31] = (pc + 8) & 0xfff;
        this.branchTo((instruction & 0x3ffffff) << 2);
        return;
      case 0x04:
        if (this.regs[rs] === this.regs[rt]) {
          this.branchTo(pc + 4 + (simm << 2));
        }
        return;
      case 0x05:
        if (this.regs[rs] !== this.regs[rt]) {
          this.branchTo(pc + 4 + (simm << 2));
        }
        return;
      case 0x06:
        if (this.regs[rs] <= 0) {
          this.branchTo(pc + 4 + (simm << 2));
        }
        return;
      case 0x07:
        if (this.regs[rs] > 0) {
          this.branchTo(pc + 4 + (simm << 2));
        }
        return;
      case 0x08:
        this.regs[rt] = (this.regs[rs] + simm) | 0;
        return;
      case 0x09:
        this.regs[rt] = (this.regs[rs] + simm) | 0;
        return;
      case 0x0a:
        this.regs[rt] = this.regs[rs] < simm ? 1 : 0;
        return;
      case 0x0b:
        this.regs[rt] = (this.regs[rs] >>> 0) < (simm >>> 0) ? 1 : 0;
        return;
      case 0x0c:
        this.regs[rt] = this.regs[rs] & imm;
        return;
      case 0x0d:
        this.regs[rt] = this.regs[rs] | imm;
        return;
      case 0x0e:
        this.regs[rt] = this.regs[rs] ^ imm;
        return;
      case 0x0f:
        this.regs[rt] = (imm << 16) | 0;
        return;
      case 0x12:
        this.executeCop2(instruction, rs, rt, rd, sa, funct);
        return;
      case 0x20:
        this.regs[rt] = signExtend8(this.dmemRead8(this.regs[rs] + simm));
        return;
      case 0x21:
        this.regs[rt] = signExtend16(this.dmemRead16(this.regs[rs] + simm));
        return;
      case 0x23:
        this.regs[rt] = s32(this.dmemRead32(this.regs[rs] + simm));
        return;
      case 0x24:
        this.regs[rt] = this.dmemRead8(this.regs[rs] + simm);
        return;
      case 0x25:
        this.regs[rt] = this.dmemRead16(this.regs[rs] + simm);
        return;
      case 0x28:
        this.dmemWrite8(this.regs[rs] + simm, this.regs[rt]);
        return;
      case 0x29:
        this.dmemWrite16(this.regs[rs] + simm, this.regs[rt]);
        return;
      case 0x2b:
        this.dmemWrite32(this.regs[rs] + simm, this.regs[rt]);
        return;
      case 0x32:
        this.executeVectorLoad(instruction, rs, rt);
        return;
      case 0x3a:
        this.executeVectorStore(instruction, rs, rt);
        return;
      default:
        this.status |= SP_STATUS_BROKE | SP_STATUS_HALT;
        return;
    }
  }
  executeRegimm(rs, rt, simm, pc) {
    const value = this.regs[rs];
    const target = pc + 4 + (simm << 2);
    if (rt === 0 && value < 0) {
      this.branchTo(target);
    } else if (rt === 1 && value >= 0) {
      this.branchTo(target);
    } else if (rt === 16) {
      this.regs[31] = (pc + 8) & 0xfff;
      if (value < 0) {
        this.branchTo(target);
      }
    } else if (rt === 17) {
      this.regs[31] = (pc + 8) & 0xfff;
      if (value >= 0) {
        this.branchTo(target);
      }
    }
  }
  executeSpecial(rs, rt, rd, sa, funct, pc) {
    const a = this.regs[rs];
    const b = this.regs[rt];
    switch (funct) {
      case 0x00:
        this.regs[rd] = b << sa;
        return;
      case 0x02:
        this.regs[rd] = (b >>> sa) | 0;
        return;
      case 0x03:
        this.regs[rd] = b >> sa;
        return;
      case 0x04:
        this.regs[rd] = b << (a & 31);
        return;
      case 0x06:
        this.regs[rd] = (b >>> (a & 31)) | 0;
        return;
      case 0x07:
        this.regs[rd] = b >> (a & 31);
        return;
      case 0x08:
        this.branchTo(a);
        return;
      case 0x09:
        this.regs[rd] = (pc + 8) & 0xfff;
        this.branchTo(a);
        return;
      case 0x0d:
        this.status |= SP_STATUS_BROKE | SP_STATUS_HALT;
        if (this.onBreak) {
          this.onBreak(pc);
        }
        return;
      case 0x20:
        this.regs[rd] = (a + b) | 0;
        return;
      case 0x21:
        this.regs[rd] = (a + b) | 0;
        return;
      case 0x22:
        this.regs[rd] = (a - b) | 0;
        return;
      case 0x23:
        this.regs[rd] = (a - b) | 0;
        return;
      case 0x24:
        this.regs[rd] = a & b;
        return;
      case 0x25:
        this.regs[rd] = a | b;
        return;
      case 0x26:
        this.regs[rd] = a ^ b;
        return;
      case 0x27:
        this.regs[rd] = ~(a | b);
        return;
      case 0x2a:
        this.regs[rd] = a < b ? 1 : 0;
        return;
      case 0x2b:
        this.regs[rd] = (a >>> 0) < (b >>> 0) ? 1 : 0;
        return;
      default:
        this.status |= SP_STATUS_BROKE | SP_STATUS_HALT;
        return;
    }
  }
  executeCop2(instruction, rs, rt, rd, sa, funct) {
    if (rs === 0x00) {
      const element = (sa >>> 1) & 7;
      this.regs[rt] = this.vregs[rd][element];
      return;
    }
    if (rs === 0x02) {
      if (rd === 0) {
        this.regs[rt] = this.vco;
      } else if (rd === 1) {
        this.regs[rt] = this.vcc;
      } else if (rd === 2) {
        this.regs[rt] = this.vce;
      }
      return;
    }
    if (rs === 0x04) {
      const element = (sa >>> 1) & 7;
      this.vregs[rd][element] = clampS16(this.regs[rt]);
      return;
    }
    if (rs === 0x06) {
      if (rd === 0) {
        this.vco = this.regs[rt] & 0xffff;
      } else if (rd === 1) {
        this.vcc = this.regs[rt] & 0xffff;
      } else if (rd === 2) {
        this.vce = this.regs[rt] & 0xff;
      }
      return;
    }
    if (rs >= 0x10) {
      const element = (instruction >>> 21) & 0xf;
      const vt = rt;
      const vs = rd;
      const vd = sa;
      this.executeVectorOp(funct, vd, vs, vt, element);
      return;
    }
    this.status |= SP_STATUS_BROKE | SP_STATUS_HALT;
  }
  vectorOperands(vs, vt, element) {
    const a = new Int16Array(this.vregs[vs]);
    const b = broadcastElement(this.vregs[vt], element);
    return { a, b };
  }
  storeVectorResult(vd, values) {
    for (let i = 0; i < 8; i += 1) {
      this.vregs[vd][i] = clampS16(values[i]);
    }
  }
  executeVectorOp(funct, vd, vs, vt, element) {
    const { a, b } = this.vectorOperands(vs, vt, element);
    const out = new Int32Array(8);
    switch (funct) {
      case 0x00:
        this.vectorMultiply(vd, a, b, "signed-frac", false);
        return;
      case 0x01:
        this.vectorMultiply(vd, a, b, "unsigned-frac", false);
        return;
      case 0x02:
        this.vectorMultiply(vd, a, b, "signed-frac", true);
        return;
      case 0x04:
        this.vectorMultiply(vd, a, b, "low", false);
        return;
      case 0x05:
        this.vectorMultiply(vd, a, b, "mid-signed", false);
        return;
      case 0x06:
        this.vectorMultiply(vd, a, b, "mid-unsigned", false);
        return;
      case 0x07:
        this.vectorMultiply(vd, a, b, "high", false);
        return;
      case 0x08:
        this.vectorMultiply(vd, a, b, "low", true);
        return;
      case 0x09:
        this.vectorMultiply(vd, a, b, "mid-signed", true);
        return;
      case 0x0a:
        this.vectorMultiply(vd, a, b, "mid-unsigned", true);
        return;
      case 0x0b:
        this.vectorMultiply(vd, a, b, "high", true);
        return;
      case 0x10:
        for (let i = 0; i < 8; i += 1) {
          const carry = (this.vco >>> i) & 1;
          const result = a[i] + b[i] + carry;
          out[i] = clampS16(result);
          this.writeAccumulator(i, result * 65536);
        }
        this.storeVectorResult(vd, out);
        return;
      case 0x11:
        for (let i = 0; i < 8; i += 1) {
          const carry = (this.vco >>> i) & 1;
          const result = a[i] - b[i] - carry;
          out[i] = clampS16(result);
          this.writeAccumulator(i, result * 65536);
        }
        this.storeVectorResult(vd, out);
        return;
      case 0x13:
        for (let i = 0; i < 8; i += 1) {
          const result = a[i] - b[i];
          out[i] = result === -32768 ? 32767 : Math.abs(result);
          if (a[i] < 0) {
            out[i] = -Math.abs(b[i]);
          }
          if (a[i] === 0) {
            out[i] = 0;
          }
          this.writeAccumulator(i, out[i] * 65536);
        }
        this.storeVectorResult(vd, out);
        return;
      case 0x14:
        for (let i = 0; i < 8; i += 1) {
          const sum = (a[i] & 0xffff) + (b[i] & 0xffff);
          out[i] = sum & 0xffff;
          if (sum > 0xffff) {
            this.vco |= 1 << i;
          } else {
            this.vco &= ~(1 << i);
          }
          this.writeAccumulator(i, (out[i] << 16 >> 16) * 65536);
        }
        this.storeVectorResult(vd, out.map((v) => v << 16 >> 16));
        return;
      case 0x15:
        for (let i = 0; i < 8; i += 1) {
          const diff = (a[i] & 0xffff) - (b[i] & 0xffff);
          out[i] = diff & 0xffff;
          if (diff < 0) {
            this.vco |= 1 << i;
          } else {
            this.vco &= ~(1 << i);
          }
          this.writeAccumulator(i, (out[i] << 16 >> 16) * 65536);
        }
        this.storeVectorResult(vd, out.map((v) => v << 16 >> 16));
        return;
      case 0x28:
        for (let i = 0; i < 8; i += 1) {
          out[i] = a[i] & b[i];
          this.writeAccumulator(i, out[i] * 65536);
        }
        this.storeVectorResult(vd, out);
        return;
      case 0x29:
        for (let i = 0; i < 8; i += 1) {
          out[i] = ~(a[i] & b[i]);
          this.writeAccumulator(i, out[i] * 65536);
        }
        this.storeVectorResult(vd, out);
        return;
      case 0x2a:
        for (let i = 0; i < 8; i += 1) {
          out[i] = a[i] | b[i];
          this.writeAccumulator(i, out[i] * 65536);
        }
        this.storeVectorResult(vd, out);
        return;
      case 0x2b:
        for (let i = 0; i < 8; i += 1) {
          out[i] = ~(a[i] | b[i]);
          this.writeAccumulator(i, out[i] * 65536);
        }
        this.storeVectorResult(vd, out);
        return;
      case 0x2c:
        for (let i = 0; i < 8; i += 1) {
          out[i] = a[i] ^ b[i];
          this.writeAccumulator(i, out[i] * 65536);
        }
        this.storeVectorResult(vd, out);
        return;
      case 0x2d:
        for (let i = 0; i < 8; i += 1) {
          out[i] = ~(a[i] ^ b[i]);
          this.writeAccumulator(i, out[i] * 65536);
        }
        this.storeVectorResult(vd, out);
        return;
      case 0x20:
        this.vectorCompare(vd, a, b, "lt");
        return;
      case 0x21:
        this.vectorCompare(vd, a, b, "eq");
        return;
      case 0x22:
        this.vectorCompare(vd, a, b, "ne");
        return;
      case 0x23:
        this.vectorCompare(vd, a, b, "ge");
        return;
      case 0x24:
        this.vectorClip(vd, a, b, "ch");
        return;
      case 0x25:
        this.vectorClip(vd, a, b, "cl");
        return;
      case 0x26:
        this.vectorClip(vd, a, b, "cr");
        return;
      case 0x27:
        this.vectorClip(vd, a, b, "merge");
        return;
      case 0x33:
        for (let i = 0; i < 8; i += 1) {
          out[i] = b[i];
          this.writeAccumulator(i, out[i] * 65536);
        }
        this.storeVectorResult(vd, out);
        return;
      case 0x30:
        this.vectorReciprocal(vd, vs, vt, element, false, false);
        return;
      case 0x31:
        this.vectorReciprocal(vd, vs, vt, element, false, true);
        return;
      case 0x32:
        this.vectorReciprocal(vd, vs, vt, element, true, false);
        return;
      case 0x34:
        this.vectorReciprocalSqrt(vd, vs, vt, element, false);
        return;
      case 0x35:
        this.vectorReciprocalSqrt(vd, vs, vt, element, true);
        return;
      case 0x36:
        this.vectorReciprocalSqrt(vd, vs, vt, element, false);
        return;
      case 0x37:
        return;
      case 0x1d: {
        const slice = element & 3;
        const values = this.accumulatorSlice(slice === 3 ? 2 : slice);
        this.storeVectorResult(vd, values);
        return;
      }
      default:
        this.status |= SP_STATUS_BROKE | SP_STATUS_HALT;
        return;
    }
  }
  vectorMultiply(vd, a, b, mode, accumulate) {
    for (let i = 0; i < 8; i += 1) {
      let product;
      if (mode === "signed-frac") {
        product = a[i] * b[i] * 2;
      } else if (mode === "unsigned-frac") {
        product = (a[i] & 0xffff) * (b[i] & 0xffff) * 2;
        if (a[i] < 0) {
          product -= 65536 * (b[i] & 0xffff) * 2;
        }
      } else if (mode === "low") {
        product = (a[i] & 0xffff) * (b[i] & 0xffff);
      } else if (mode === "mid-signed") {
        product = a[i] * (b[i] & 0xffff) * 65536;
      } else if (mode === "mid-unsigned") {
        product = (a[i] & 0xffff) * b[i] * 65536;
      } else {
        product = a[i] * b[i] * 4294967296;
      }
      let total = product;
      if (accumulate) {
        total += this.readAccumulator(i);
      }
      if (mode === "signed-frac" || mode === "unsigned-frac") {
        total += 0x8000;
      }
      this.writeAccumulator(i, total);
      const unsignedResult = mode === "unsigned-frac";
      const result = this.clampFromAccumulator(i, unsignedResult);
      this.vregs[vd][i] = result << 16 >> 16;
    }
  }
  vectorCompare(vd, a, b, kind) {
    for (let i = 0; i < 8; i += 1) {
      let condition = false;
      if (kind === "lt") {
        condition = a[i] < b[i];
      } else if (kind === "eq") {
        condition = a[i] === b[i] && ((this.vco >>> (i + 8)) & 1) === 0;
      } else if (kind === "ne") {
        condition = a[i] !== b[i] || ((this.vco >>> (i + 8)) & 1) !== 0;
      } else if (kind === "ge") {
        condition = a[i] >= b[i];
      }
      if (condition) {
        this.vcc |= 1 << i;
      } else {
        this.vcc &= ~(1 << i);
      }
      const result = condition ? a[i] : b[i];
      this.vregs[vd][i] = result;
      this.writeAccumulator(i, result * 65536);
    }
    this.vco = 0;
  }
  vectorClip(vd, a, b, kind) {
    for (let i = 0; i < 8; i += 1) {
      const negative = b[i] < 0;
      const magnitude = Math.abs(b[i]);
      let result;
      if (kind === "ch") {
        const clipped = a[i] > magnitude || a[i] < -magnitude;
        if (clipped) {
          this.vcc |= 1 << i;
        } else {
          this.vcc &= ~(1 << i);
        }
        if (negative) {
          this.vco |= 1 << i;
        } else {
          this.vco &= ~(1 << i);
        }
        result = clamp(a[i], -magnitude, magnitude);
      } else if (kind === "cl") {
        const lowCarry = (this.vco >>> i) & 1;
        const sum = (a[i] & 0xffff) + (b[i] & 0xffff) + lowCarry;
        result = sum & 0xffff;
        result = result << 16 >> 16;
        if (sum > 0xffff) {
          this.vcc |= 1 << i;
        }
      } else if (kind === "cr") {
        result = clamp(a[i], -magnitude, magnitude);
        if (a[i] !== result) {
          this.vcc |= 1 << i;
        } else {
          this.vcc &= ~(1 << i);
        }
      } else {
        const useA = ((this.vcc >>> i) & 1) !== 0;
        result = useA ? a[i] : b[i];
      }
      this.vregs[vd][i] = clampS16(result);
      this.writeAccumulator(i, clampS16(result) * 65536);
    }
  }
  reciprocalValue(input) {
    if (input === 0) {
      return 32767;
    }
    const sign = input < 0 ? -1 : 1;
    const magnitude = Math.abs(input);
    const value = Math.floor(0x7fffffff / magnitude);
    const clamped = clamp(value, 0, 65535);
    return sign * (clamped & 0x7fff);
  }
  vectorReciprocal(vd, vs, vt, element, high, low) {
    const source = broadcastElement(this.vregs[vt], element);
    const lane = vs & 7;
    let input = source[lane];
    if (low) {
      input = (this.divIn << 16) | (input & 0xffff);
      input = input | 0;
    }
    if (high) {
      this.divIn = input;
      this.vregs[vd][lane] = clampS16(input);
      return;
    }
    const result = this.reciprocalValue(input);
    this.divOut = result;
    this.vregs[vd][lane] = clampS16(result);
  }
  vectorReciprocalSqrt(vd, vs, vt, element, low) {
    const source = broadcastElement(this.vregs[vt], element);
    const lane = vs & 7;
    let input = source[lane];
    if (low) {
      input = (this.divIn << 16) | (input & 0xffff);
      input = input | 0;
    }
    if (input <= 0) {
      this.divOut = 32767;
      this.vregs[vd][lane] = 32767;
      return;
    }
    const result = Math.floor(0x7fffffff / Math.sqrt(input));
    const clamped = clamp(result, 0, 32767);
    this.divOut = clamped;
    this.vregs[vd][lane] = clamped;
  }
  executeVectorLoad(instruction, base, vt) {
    const funct = (instruction >>> 11) & 31;
    const element = ((instruction >>> 7) & 15) & 7;
    const rawOffset = instruction & 0x7f;
    const offset = rawOffset & 0x40 ? rawOffset - 128 : rawOffset;
    const scaled = offset << vectorLoadShift(funct);
    const address = (this.regs[base] + scaled) & 0xfff;
    if (funct === 0x00) {
      const value = this.dmemRead8(address);
      this.setVectorByte(vt, element, value);
      return;
    }
    if (funct === 0x01) {
      const hi = this.dmemRead8(address);
      const lo = this.dmemRead8(address + 1);
      this.vregs[vt][element] = signExtend16((hi << 8) | lo);
      return;
    }
    if (funct === 0x02) {
      for (let i = 0; i < 2; i += 1) {
        const lane = (element + i) & 7;
        const hi = this.dmemRead8(address + i * 2);
        const lo = this.dmemRead8(address + i * 2 + 1);
        this.vregs[vt][lane] = signExtend16((hi << 8) | lo);
      }
      return;
    }
    if (funct === 0x03) {
      for (let i = 0; i < 4; i += 1) {
        const lane = (element + i) & 7;
        const hi = this.dmemRead8(address + i * 2);
        const lo = this.dmemRead8(address + i * 2 + 1);
        this.vregs[vt][lane] = signExtend16((hi << 8) | lo);
      }
      return;
    }
    if (funct === 0x04) {
      for (let i = 0; i < 8; i += 1) {
        const lane = (element + i) & 7;
        const hi = this.dmemRead8(address + i * 2);
        const lo = this.dmemRead8(address + i * 2 + 1);
        this.vregs[vt][lane] = signExtend16((hi << 8) | lo);
      }
      return;
    }
    if (funct === 0x05) {
      const start = address & ~15;
      for (let i = 0; i < 8; i += 1) {
        const pos = start + ((element * 2 + i * 2) & 15);
        const hi = this.dmemRead8(pos);
        const lo = this.dmemRead8(pos + 1);
        this.vregs[vt][i] = signExtend16((hi << 8) | lo);
      }
      return;
    }
    if (funct === 0x06) {
      for (let i = 0; i < 4; i += 1) {
        const byte = this.dmemRead8(address + i);
        this.vregs[vt][i * 2] = byte << 8;
        this.vregs[vt][i * 2 + 1] = 0;
      }
      return;
    }
    if (funct === 0x07) {
      for (let i = 0; i < 8; i += 1) {
        const byte = this.dmemRead8(address + i);
        this.vregs[vt][i] = byte << 8;
      }
      return;
    }
    if (funct === 0x08) {
      for (let i = 0; i < 8; i += 1) {
        const byte = this.dmemRead8(address + i * 2);
        this.vregs[vt][i] = byte << 8;
      }
      return;
    }
    if (funct === 0x09) {
      for (let i = 0; i < 4; i += 1) {
        const byte = this.dmemRead8(address + i * 4);
        this.vregs[vt][i] = byte << 8;
      }
      return;
    }
    if (funct === 0x0a) {
      const group = vt & 28;
      for (let r = 0; r < 4; r += 1) {
        for (let i = 0; i < 8; i += 1) {
          const pos = address + r * 16 + i * 2;
          const hi = this.dmemRead8(pos);
          const lo = this.dmemRead8(pos + 1);
          this.vregs[group + r][i] = signExtend16((hi << 8) | lo);
        }
      }
      return;
    }
    if (funct === 0x0b) {
      for (let i = 0; i < 8; i += 1) {
        const pos = address + i * 16;
        const hi = this.dmemRead8(pos);
        const lo = this.dmemRead8(pos + 1);
        this.vregs[vt][i] = signExtend16((hi << 8) | lo);
      }
      return;
    }
  }
  setVectorByte(reg, byteIndex, value) {
    const lane = (byteIndex >>> 1) & 7;
    const current = this.vregs[reg][lane] & 0xffff;
    let next;
    if ((byteIndex & 1) === 0) {
      next = ((value & 0xff) << 8) | (current & 0xff);
    } else {
      next = (current & 0xff00) | (value & 0xff);
    }
    this.vregs[reg][lane] = signExtend16(next);
  }
  getVectorByte(reg, byteIndex) {
    const lane = (byteIndex >>> 1) & 7;
    const current = this.vregs[reg][lane] & 0xffff;
    if ((byteIndex & 1) === 0) {
      return (current >>> 8) & 0xff;
    }
    return current & 0xff;
  }
  executeVectorStore(instruction, base, vt) {
    const funct = (instruction >>> 11) & 31;
    const element = ((instruction >>> 7) & 15) & 7;
    const rawOffset = instruction & 0x7f;
    const offset = rawOffset & 0x40 ? rawOffset - 128 : rawOffset;
    const scaled = offset << vectorLoadShift(funct);
    const address = (this.regs[base] + scaled) & 0xfff;
    if (funct === 0x00) {
      this.dmemWrite8(address, this.getVectorByte(vt, element));
      return;
    }
    if (funct === 0x01) {
      const value = this.vregs[vt][element] & 0xffff;
      this.dmemWrite8(address, value >>> 8);
      this.dmemWrite8(address + 1, value);
      return;
    }
    if (funct === 0x02) {
      for (let i = 0; i < 2; i += 1) {
        const value = this.vregs[vt][(element + i) & 7] & 0xffff;
        this.dmemWrite8(address + i * 2, value >>> 8);
        this.dmemWrite8(address + i * 2 + 1, value);
      }
      return;
    }
    if (funct === 0x03) {
      for (let i = 0; i < 4; i += 1) {
        const value = this.vregs[vt][(element + i) & 7] & 0xffff;
        this.dmemWrite8(address + i * 2, value >>> 8);
        this.dmemWrite8(address + i * 2 + 1, value);
      }
      return;
    }
    if (funct === 0x04) {
      for (let i = 0; i < 8; i += 1) {
        const value = this.vregs[vt][(element + i) & 7] & 0xffff;
        this.dmemWrite8(address + i * 2, value >>> 8);
        this.dmemWrite8(address + i * 2 + 1, value);
      }
      return;
    }
    if (funct === 0x05) {
      const start = address & ~15;
      for (let i = 0; i < 8; i += 1) {
        const pos = start + ((element * 2 + i * 2) & 15);
        const value = this.vregs[vt][i] & 0xffff;
        this.dmemWrite8(pos, value >>> 8);
        this.dmemWrite8(pos + 1, value);
      }
      return;
    }
    if (funct === 0x06) {
      for (let i = 0; i < 4; i += 1) {
        this.dmemWrite8(address + i, (this.vregs[vt][i * 2] >>> 8) & 0xff);
      }
      return;
    }
    if (funct === 0x07) {
      for (let i = 0; i < 8; i += 1) {
        this.dmemWrite8(address + i, (this.vregs[vt][i] >>> 8) & 0xff);
      }
      return;
    }
    if (funct === 0x08) {
      for (let i = 0; i < 8; i += 1) {
        this.dmemWrite8(address + i * 2, (this.vregs[vt][i] >>> 8) & 0xff);
      }
      return;
    }
    if (funct === 0x09) {
      for (let i = 0; i < 4; i += 1) {
        this.dmemWrite8(address + i * 4, (this.vregs[vt][i] >>> 8) & 0xff);
      }
      return;
    }
    if (funct === 0x0a) {
      const group = vt & 28;
      for (let r = 0; r < 4; r += 1) {
        for (let i = 0; i < 8; i += 1) {
          const pos = address + r * 16 + i * 2;
          const value = this.vregs[group + r][i] & 0xffff;
          this.dmemWrite8(pos, value >>> 8);
          this.dmemWrite8(pos + 1, value);
        }
      }
      return;
    }
    if (funct === 0x0b) {
      for (let i = 0; i < 8; i += 1) {
        const pos = address + i * 16;
        const value = this.vregs[vt][i] & 0xffff;
        this.dmemWrite8(pos, value >>> 8);
        this.dmemWrite8(pos + 1, value);
      }
      return;
    }
  }
  snapshot() {
    return {
      regs: Array.from(this.regs),
      vregs: this.vregs.map((v) => Array.from(v)),
      accHi: Array.from(this.accHi),
      accMid: Array.from(this.accMid),
      accLo: Array.from(this.accLo),
      vco: this.vco,
      vcc: this.vcc,
      vce: this.vce,
      pc: this.pc,
      nextPc: this.nextPc,
      status: this.status,
      cycles: this.cycles,
      instructions: this.instructions,
    };
  }
  restore(data) {
    this.regs.set(data.regs);
    for (let i = 0; i < 32; i += 1) {
      this.vregs[i].set(data.vregs[i]);
    }
    this.accHi.set(data.accHi);
    this.accMid.set(data.accMid);
    this.accLo.set(data.accLo);
    this.vco = data.vco;
    this.vcc = data.vcc;
    this.vce = data.vce;
    this.pc = data.pc;
    this.nextPc = data.nextPc;
    this.status = data.status;
    this.cycles = data.cycles || 0;
    this.instructions = data.instructions || 0;
  }
}
export function vectorLoadShift(funct) {
  const shifts = [0, 1, 2, 3, 4, 4, 3, 3, 4, 4, 4, 4];
  if (funct >= 0 && funct < shifts.length) {
    return shifts[funct];
  }
  return 0;
}
export const VECTOR_OP_NAMES = {
  0x00: "vmulf", 0x01: "vmulu", 0x02: "vrndp", 0x04: "vmudl",
  0x05: "vmudm", 0x06: "vmudn", 0x07: "vmudh", 0x08: "vmadl",
  0x09: "vmadm", 0x0a: "vmadn", 0x0b: "vmadh", 0x10: "vadd",
  0x11: "vsub", 0x13: "vabs", 0x14: "vaddc",
  0x15: "vsubc", 0x1d: "vsar", 0x28: "vand", 0x29: "vnand", 0x2a: "vor",
  0x2b: "vnor", 0x2c: "vxor", 0x2d: "vnxor", 0x20: "vslt",
  0x21: "veq", 0x22: "vne", 0x23: "vsge", 0x24: "vch",
  0x25: "vcl", 0x26: "vcr", 0x27: "vmrg",
  0x30: "vrcp", 0x31: "vrcpl", 0x32: "vrcph", 0x33: "vmov",
  0x34: "vrsq", 0x35: "vrsql", 0x36: "vrsqh", 0x37: "vnop",
};
export { u32, clamp };
