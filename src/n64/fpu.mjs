import { u32, u64, clamp } from "./util.mjs";
export const FCSR_CAUSE_INEXACT = 1 << 2;
export const FCSR_CAUSE_UNDERFLOW = 1 << 3;
export const FCSR_CAUSE_OVERFLOW = 1 << 4;
export const FCSR_CAUSE_DIVZERO = 1 << 5;
export const FCSR_CAUSE_INVALID = 1 << 6;
export const FCSR_CAUSE_UNIMPLEMENTED = 1 << 7;
export const FCSR_FLAG_INEXACT = 1 << 12;
export const FCSR_FLAG_UNDERFLOW = 1 << 13;
export const FCSR_FLAG_OVERFLOW = 1 << 14;
export const FCSR_FLAG_DIVZERO = 1 << 15;
export const FCSR_FLAG_INVALID = 1 << 16;
export const FCSR_ENABLE_INEXACT = 1 << 7 + 0;
export const FCSR_CONDITION = 1 << 23;
export const ROUND_NEAREST = 0;
export const ROUND_ZERO = 1;
export const ROUND_UP = 2;
export const ROUND_DOWN = 3;
const scratch = new DataView(new ArrayBuffer(8));
export function float32ToBits(value) {
  scratch.setFloat32(0, value, false);
  return scratch.getUint32(0, false);
}
export function bitsToFloat32(bits) {
  scratch.setUint32(0, u32(bits), false);
  return scratch.getFloat32(0, false);
}
export function float64ToBits(value) {
  scratch.setFloat64(0, value, false);
  return scratch.getBigUint64(0, false);
}
export function bitsToFloat64(bits) {
  scratch.setBigUint64(0, u64(bits), false);
  return scratch.getFloat64(0, false);
}
export class Fpu {
  constructor() {
    this.buffer = new ArrayBuffer(32 * 8);
    this.view = new DataView(this.buffer);
    this.fcr0 = 0x00000a00;
    this.fcsr = 0;
    this.frMode = true;
    this.enabled = true;
  }
  reset() {
    new Uint8Array(this.buffer).fill(0);
    this.fcsr = 0;
    this.frMode = true;
  }
  setFrMode(fr) {
    this.frMode = Boolean(fr);
  }
  singleIndex(reg) {
    return reg & 31;
  }
  doubleIndex(reg) {
    if (this.frMode) {
      return reg & 31;
    }
    return reg & 30;
  }
  getSingle(reg) {
    const idx = this.singleIndex(reg);
    return this.view.getFloat32(idx * 8, false);
  }
  setSingle(reg, value) {
    const idx = this.singleIndex(reg);
    this.view.setFloat32(idx * 8, Math.fround(value), false);
  }
  getSingleBits(reg) {
    const idx = this.singleIndex(reg);
    return this.view.getUint32(idx * 8, false);
  }
  setSingleBits(reg, bits) {
    const idx = this.singleIndex(reg);
    this.view.setUint32(idx * 8, u32(bits), false);
  }
  getDouble(reg) {
    const idx = this.doubleIndex(reg);
    return this.view.getFloat64(idx * 8, false);
  }
  setDouble(reg, value) {
    const idx = this.doubleIndex(reg);
    this.view.setFloat64(idx * 8, value, false);
  }
  getDoubleBits(reg) {
    const idx = this.doubleIndex(reg);
    return this.view.getBigUint64(idx * 8, false);
  }
  setDoubleBits(reg, bits) {
    const idx = this.doubleIndex(reg);
    this.view.setBigUint64(idx * 8, u64(bits), false);
  }
  getWord(reg) {
    return this.getSingleBits(reg);
  }
  setWord(reg, bits) {
    this.setSingleBits(reg, bits);
  }
  getLong(reg) {
    return this.getDoubleBits(reg);
  }
  setLong(reg, bits) {
    this.setDoubleBits(reg, bits);
  }
  condition() {
    return (this.fcsr & FCSR_CONDITION) !== 0;
  }
  setCondition(value) {
    if (value) {
      this.fcsr = u32(this.fcsr | FCSR_CONDITION);
    } else {
      this.fcsr = u32(this.fcsr & ~FCSR_CONDITION);
    }
  }
  roundingMode() {
    return this.fcsr & 3;
  }
  setRoundingMode(mode) {
    this.fcsr = u32((this.fcsr & ~3) | (mode & 3));
  }
  raiseFlags(causeBits) {
    let flags = 0;
    if (causeBits & FCSR_CAUSE_INEXACT) {
      flags |= FCSR_FLAG_INEXACT;
    }
    if (causeBits & FCSR_CAUSE_UNDERFLOW) {
      flags |= FCSR_FLAG_UNDERFLOW;
    }
    if (causeBits & FCSR_CAUSE_OVERFLOW) {
      flags |= FCSR_FLAG_OVERFLOW;
    }
    if (causeBits & FCSR_CAUSE_DIVZERO) {
      flags |= FCSR_FLAG_DIVZERO;
    }
    if (causeBits & FCSR_CAUSE_INVALID) {
      flags |= FCSR_FLAG_INVALID;
    }
    this.fcsr = u32(this.fcsr | causeBits | flags);
  }
  clearCauses() {
    const causeMask = 0x3f << 2;
    this.fcsr = u32(this.fcsr & ~causeMask);
  }
  checkOperands(a, b) {
    if (Number.isNaN(a) || Number.isNaN(b)) {
      this.raiseFlags(FCSR_CAUSE_INVALID);
    }
  }
  checkResult(result, a, b) {
    if (Number.isNaN(result) && !Number.isNaN(a) && !Number.isNaN(b)) {
      this.raiseFlags(FCSR_CAUSE_INVALID);
    }
    if (!Number.isFinite(result) && Number.isFinite(a) && Number.isFinite(b)) {
      if (b === 0) {
        this.raiseFlags(FCSR_CAUSE_DIVZERO);
      } else {
        this.raiseFlags(FCSR_CAUSE_OVERFLOW);
      }
    }
    if (result !== 0 && Math.abs(result) < 1e-38) {
      this.raiseFlags(FCSR_CAUSE_UNDERFLOW | FCSR_CAUSE_INEXACT);
    }
  }
  addS(fd, fs, ft) {
    const a = this.getSingle(fs);
    const b = this.getSingle(ft);
    this.checkOperands(a, b);
    const result = Math.fround(a + b);
    this.checkResult(result, a, b);
    this.setSingle(fd, result);
    return result;
  }
  subS(fd, fs, ft) {
    const a = this.getSingle(fs);
    const b = this.getSingle(ft);
    this.checkOperands(a, b);
    const result = Math.fround(a - b);
    this.checkResult(result, a, b);
    this.setSingle(fd, result);
    return result;
  }
  mulS(fd, fs, ft) {
    const a = this.getSingle(fs);
    const b = this.getSingle(ft);
    this.checkOperands(a, b);
    const result = Math.fround(a * b);
    this.checkResult(result, a, b);
    this.setSingle(fd, result);
    return result;
  }
  divS(fd, fs, ft) {
    const a = this.getSingle(fs);
    const b = this.getSingle(ft);
    this.checkOperands(a, b);
    if (b === 0 && a !== 0 && Number.isFinite(a)) {
      this.raiseFlags(FCSR_CAUSE_DIVZERO);
    }
    const result = Math.fround(a / b);
    this.setSingle(fd, result);
    return result;
  }
  sqrtS(fd, fs) {
    const a = this.getSingle(fs);
    if (a < 0) {
      this.raiseFlags(FCSR_CAUSE_INVALID);
    }
    const result = Math.fround(Math.sqrt(a));
    this.setSingle(fd, result);
    return result;
  }
  absS(fd, fs) {
    const result = Math.abs(this.getSingle(fs));
    this.setSingle(fd, result);
    return result;
  }
  movS(fd, fs) {
    const result = this.getSingle(fs);
    this.setSingle(fd, result);
    return result;
  }
  negS(fd, fs) {
    const result = -this.getSingle(fs);
    this.setSingle(fd, result);
    return result;
  }
  addD(fd, fs, ft) {
    const a = this.getDouble(fs);
    const b = this.getDouble(ft);
    this.checkOperands(a, b);
    const result = a + b;
    this.checkResult(result, a, b);
    this.setDouble(fd, result);
    return result;
  }
  subD(fd, fs, ft) {
    const a = this.getDouble(fs);
    const b = this.getDouble(ft);
    this.checkOperands(a, b);
    const result = a - b;
    this.checkResult(result, a, b);
    this.setDouble(fd, result);
    return result;
  }
  mulD(fd, fs, ft) {
    const a = this.getDouble(fs);
    const b = this.getDouble(ft);
    this.checkOperands(a, b);
    const result = a * b;
    this.checkResult(result, a, b);
    this.setDouble(fd, result);
    return result;
  }
  divD(fd, fs, ft) {
    const a = this.getDouble(fs);
    const b = this.getDouble(ft);
    this.checkOperands(a, b);
    if (b === 0 && a !== 0 && Number.isFinite(a)) {
      this.raiseFlags(FCSR_CAUSE_DIVZERO);
    }
    const result = a / b;
    this.setDouble(fd, result);
    return result;
  }
  sqrtD(fd, fs) {
    const a = this.getDouble(fs);
    if (a < 0) {
      this.raiseFlags(FCSR_CAUSE_INVALID);
    }
    const result = Math.sqrt(a);
    this.setDouble(fd, result);
    return result;
  }
  absD(fd, fs) {
    const result = Math.abs(this.getDouble(fs));
    this.setDouble(fd, result);
    return result;
  }
  movD(fd, fs) {
    const result = this.getDouble(fs);
    this.setDouble(fd, result);
    return result;
  }
  negD(fd, fs) {
    const result = -this.getDouble(fs);
    this.setDouble(fd, result);
    return result;
  }
  roundWithMode(value) {
    const mode = this.roundingMode();
    if (mode === ROUND_ZERO) {
      return Math.trunc(value);
    }
    if (mode === ROUND_UP) {
      return Math.ceil(value);
    }
    if (mode === ROUND_DOWN) {
      return Math.floor(value);
    }
    return Math.round(value);
  }
  cvtSW(fd, fs) {
    const a = this.getSingle(fs);
    let result = this.roundWithMode(a);
    if (Number.isNaN(a)) {
      result = 0x7fffffff;
      this.raiseFlags(FCSR_CAUSE_INVALID);
    }
    result = clamp(result, -2147483648, 2147483647);
    this.setWord(fd, u32(result));
    return result;
  }
  cvtDW(fd, fs) {
    const a = this.getDouble(fs);
    let result = this.roundWithMode(a);
    if (Number.isNaN(a)) {
      result = 0x7fffffff;
      this.raiseFlags(FCSR_CAUSE_INVALID);
    }
    result = clamp(result, -2147483648, 2147483647);
    this.setWord(fd, u32(result));
    return result;
  }
  cvtSL(fd, fs) {
    const a = this.getSingle(fs);
    if (Number.isNaN(a)) {
      this.raiseFlags(FCSR_CAUSE_INVALID);
      this.setLong(fd, 0x7fffffffffffffffn);
      return 0x7fffffffffffffffn;
    }
    const result = BigInt(this.roundWithMode(a));
    this.setLong(fd, result);
    return result;
  }
  cvtDL(fd, fs) {
    const a = this.getDouble(fs);
    if (Number.isNaN(a)) {
      this.raiseFlags(FCSR_CAUSE_INVALID);
      this.setLong(fd, 0x7fffffffffffffffn);
      return 0x7fffffffffffffffn;
    }
    const result = BigInt(this.roundWithMode(a));
    this.setLong(fd, result);
    return result;
  }
  cvtWS(fd, fs) {
    const word = this.getWord(fs) | 0;
    const result = Math.fround(word);
    this.setSingle(fd, result);
    return result;
  }
  cvtWD(fd, fs) {
    const word = this.getWord(fs) | 0;
    this.setDouble(fd, word);
    return word;
  }
  cvtLS(fd, fs) {
    const value = this.getLong(fs);
    const signed = value >= (1n << 63n) ? value - (1n << 64n) : value;
    const result = Math.fround(Number(signed));
    this.setSingle(fd, result);
    return result;
  }
  cvtLD(fd, fs) {
    const value = this.getLong(fs);
    const signed = value >= (1n << 63n) ? value - (1n << 64n) : value;
    const result = Number(signed);
    this.setDouble(fd, result);
    return result;
  }
  cvtDS(fd, fs) {
    const result = Math.fround(this.getDouble(fs));
    this.setSingle(fd, result);
    return result;
  }
  cvtSD(fd, fs) {
    const result = this.getSingle(fs);
    this.setDouble(fd, result);
    return result;
  }
  truncWS(fd, fs) {
    const a = this.getSingle(fs);
    const result = clamp(Math.trunc(a), -2147483648, 2147483647);
    this.setWord(fd, u32(result));
    return result;
  }
  truncWD(fd, fs) {
    const a = this.getDouble(fs);
    const result = clamp(Math.trunc(a), -2147483648, 2147483647);
    this.setWord(fd, u32(result));
    return result;
  }
  ceilWS(fd, fs) {
    const result = clamp(Math.ceil(this.getSingle(fs)), -2147483648, 2147483647);
    this.setWord(fd, u32(result));
    return result;
  }
  ceilWD(fd, fs) {
    const result = clamp(Math.ceil(this.getDouble(fs)), -2147483648, 2147483647);
    this.setWord(fd, u32(result));
    return result;
  }
  floorWS(fd, fs) {
    const result = clamp(Math.floor(this.getSingle(fs)), -2147483648, 2147483647);
    this.setWord(fd, u32(result));
    return result;
  }
  floorWD(fd, fs) {
    const result = clamp(Math.floor(this.getDouble(fs)), -2147483648, 2147483647);
    this.setWord(fd, u32(result));
    return result;
  }
  roundWS(fd, fs) {
    const result = clamp(Math.round(this.getSingle(fs)), -2147483648, 2147483647);
    this.setWord(fd, u32(result));
    return result;
  }
  roundWD(fd, fs) {
    const result = clamp(Math.round(this.getDouble(fs)), -2147483648, 2147483647);
    this.setWord(fd, u32(result));
    return result;
  }
  compareS(fs, ft, cond) {
    const a = this.getSingle(fs);
    const b = this.getSingle(ft);
    return this.compareValues(a, b, cond);
  }
  compareD(fs, ft, cond) {
    const a = this.getDouble(fs);
    const b = this.getDouble(ft);
    return this.compareValues(a, b, cond);
  }
  compareValues(a, b, cond) {
    const unordered = Number.isNaN(a) || Number.isNaN(b);
    const equal = !unordered && a === b;
    const less = !unordered && a < b;
    if (unordered && (cond & 8)) {
      this.raiseFlags(FCSR_CAUSE_INVALID);
    }
    let result = false;
    if (cond & 1) {
      result = result || unordered;
    }
    if (cond & 2) {
      result = result || equal;
    }
    if (cond & 4) {
      result = result || less;
    }
    this.setCondition(result);
    return result;
  }
  readControl(reg) {
    if (reg === 0) {
      return this.fcr0;
    }
    if (reg === 31) {
      return this.fcsr;
    }
    return 0;
  }
  writeControl(reg, value) {
    if (reg === 31) {
      this.fcsr = u32(value & 0x0183ffff);
    }
  }
  snapshot() {
    return {
      regs: Array.from(new Uint8Array(this.buffer)),
      fcsr: this.fcsr,
      frMode: this.frMode,
    };
  }
  restore(data) {
    new Uint8Array(this.buffer).set(data.regs);
    this.fcsr = u32(data.fcsr);
    this.frMode = Boolean(data.frMode);
  }
}
export const FP_CONDITION_NAMES = [
  "f", "un", "eq", "ueq", "olt", "ult", "ole", "ule",
  "sf", "ngle", "seq", "ngl", "lt", "nge", "le", "ngt",
];
