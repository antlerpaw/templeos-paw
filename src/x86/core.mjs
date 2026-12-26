export const REG16_NAMES = ["ax", "cx", "dx", "bx", "sp", "bp", "si", "di"];
export const REG8_NAMES = ["al", "cl", "dl", "bl", "ah", "ch", "dh", "bh"];
export const SEG_NAMES = ["es", "cs", "ss", "ds"];
export const FLAG_BITS = {
  cf: 0x0001,
  pf: 0x0004,
  af: 0x0010,
  zf: 0x0040,
  sf: 0x0080,
  tf: 0x0100,
  if: 0x0200,
  df: 0x0400,
  of: 0x0800,
};
export function maskFor(size) {
  if (size === 8) {
    return 0xff;
  }
  if (size === 16) {
    return 0xffff;
  }
  throw new RangeError(`unsupported operand size ${size}`);
}
export function signBitFor(size) {
  return size === 8 ? 0x80 : 0x8000;
}
export function toSigned(value, size) {
  const masked = value & maskFor(size);
  if (masked & signBitFor(size)) {
    return masked - (maskFor(size) + 1);
  }
  return masked;
}
export function signExtend8(value) {
  const byte = value & 0xff;
  return byte & 0x80 ? byte - 0x100 : byte;
}
export function parityEven(value) {
  let byte = value & 0xff;
  let bits = 0;
  while (byte !== 0) {
    bits += byte & 1;
    byte >>= 1;
  }
  return bits % 2 === 0;
}
export class Flags {
  constructor() {
    this.reset();
  }
  reset() {
    this.cf = false;
    this.pf = false;
    this.af = false;
    this.zf = false;
    this.sf = false;
    this.tf = false;
    this.if = true;
    this.df = false;
    this.of = false;
  }
  toWord() {
    let word = 0x0002;
    for (const [name, bit] of Object.entries(FLAG_BITS)) {
      if (this[name]) {
        word |= bit;
      }
    }
    return word & 0xffff;
  }
  fromWord(word) {
    for (const [name, bit] of Object.entries(FLAG_BITS)) {
      this[name] = (word & bit) !== 0;
    }
  }
  setSZP(result, size) {
    const masked = result & maskFor(size);
    this.zf = masked === 0;
    this.sf = (masked & signBitFor(size)) !== 0;
    this.pf = parityEven(masked);
    return masked;
  }
  setLogic(result, size) {
    const masked = this.setSZP(result, size);
    this.cf = false;
    this.of = false;
    this.af = false;
    return masked;
  }
  snapshot() {
    return {
      cf: this.cf,
      pf: this.pf,
      af: this.af,
      zf: this.zf,
      sf: this.sf,
      tf: this.tf,
      if: this.if,
      df: this.df,
      of: this.of,
      word: this.toWord(),
    };
  }
  toString() {
    const parts = [];
    if (this.cf) parts.push("CF");
    if (this.pf) parts.push("PF");
    if (this.af) parts.push("AF");
    if (this.zf) parts.push("ZF");
    if (this.sf) parts.push("SF");
    if (this.tf) parts.push("TF");
    if (this.if) parts.push("IF");
    if (this.df) parts.push("DF");
    if (this.of) parts.push("OF");
    return parts.length === 0 ? "-" : parts.join(" ");
  }
}
export class Registers {
  constructor() {
    this.reset();
  }
  reset() {
    this.ax = 0;
    this.bx = 0;
    this.cx = 0;
    this.dx = 0;
    this.si = 0;
    this.di = 0;
    this.bp = 0;
    this.sp = 0;
    this.cs = 0;
    this.ds = 0;
    this.es = 0;
    this.ss = 0;
    this.ip = 0;
    this.flags = new Flags();
  }
  get16(index) {
    return this[REG16_NAMES[index & 7]] & 0xffff;
  }
  set16(index, value) {
    this[REG16_NAMES[index & 7]] = value & 0xffff;
  }
  get8(index) {
    const name = REG8_NAMES[index & 7];
    const parent = this[name[0] + "x"];
    if (name[1] === "h") {
      return (parent >> 8) & 0xff;
    }
    return parent & 0xff;
  }
  set8(index, value) {
    const name = REG8_NAMES[index & 7];
    const parentName = name[0] + "x";
    const parent = this[parentName];
    if (name[1] === "h") {
      this[parentName] = (parent & 0x00ff) | ((value & 0xff) << 8);
    } else {
      this[parentName] = (parent & 0xff00) | (value & 0xff);
    }
  }
  getSeg(index) {
    return this[SEG_NAMES[index & 3]] & 0xffff;
  }
  setSeg(index, value) {
    this[SEG_NAMES[index & 3]] = value & 0xffff;
  }
  get al() { return this.ax & 0xff; }
  set al(value) { this.ax = (this.ax & 0xff00) | (value & 0xff); }
  get ah() { return (this.ax >> 8) & 0xff; }
  set ah(value) { this.ax = (this.ax & 0x00ff) | ((value & 0xff) << 8); }
  get bl() { return this.bx & 0xff; }
  set bl(value) { this.bx = (this.bx & 0xff00) | (value & 0xff); }
  get bh() { return (this.bx >> 8) & 0xff; }
  set bh(value) { this.bx = (this.bx & 0x00ff) | ((value & 0xff) << 8); }
  get cl() { return this.cx & 0xff; }
  set cl(value) { this.cx = (this.cx & 0xff00) | (value & 0xff); }
  get ch() { return (this.cx >> 8) & 0xff; }
  set ch(value) { this.cx = (this.cx & 0x00ff) | ((value & 0xff) << 8); }
  get dl() { return this.dx & 0xff; }
  set dl(value) { this.dx = (this.dx & 0xff00) | (value & 0xff); }
  get dh() { return (this.dx >> 8) & 0xff; }
  set dh(value) { this.dx = (this.dx & 0x00ff) | ((value & 0xff) << 8); }
  snapshot() {
    return {
      ax: this.ax, bx: this.bx, cx: this.cx, dx: this.dx,
      si: this.si, di: this.di, bp: this.bp, sp: this.sp,
      cs: this.cs, ds: this.ds, es: this.es, ss: this.ss,
      ip: this.ip, flags: this.flags.snapshot(),
    };
  }
}
export function physicalAddress(segment, offset) {
  return (((segment & 0xffff) << 4) + (offset & 0xffff)) & 0xfffff;
}
export class Memory {
  constructor(size = 0x100000) {
    if (size <= 0 || size > 0x100000) {
      throw new RangeError("real-mode memory size must be within 1 MiB");
    }
    this.size = size;
    this.data = new Uint8Array(size);
  }
  clear() {
    this.data.fill(0);
  }
  wrap(physical) {
    return physical % this.size;
  }
  read8Physical(physical) {
    return this.data[this.wrap(physical & 0xfffff)];
  }
  write8Physical(physical, value) {
    this.data[this.wrap(physical & 0xfffff)] = value & 0xff;
  }
  read16Physical(physical) {
    const low = this.read8Physical(physical);
    const high = this.read8Physical((physical + 1) & 0xfffff);
    return low | (high << 8);
  }
  write16Physical(physical, value) {
    this.write8Physical(physical, value & 0xff);
    this.write8Physical((physical + 1) & 0xfffff, (value >> 8) & 0xff);
  }
  read8(segment, offset) {
    return this.read8Physical(physicalAddress(segment, offset));
  }
  write8(segment, offset, value) {
    this.write8Physical(physicalAddress(segment, offset), value);
  }
  read16(segment, offset) {
    const low = this.read8(segment, offset);
    const high = this.read8(segment, (offset + 1) & 0xffff);
    return low | (high << 8);
  }
  write16(segment, offset, value) {
    this.write8(segment, offset, value & 0xff);
    this.write8(segment, (offset + 1) & 0xffff, (value >> 8) & 0xff);
  }
  read(segment, offset, size) {
    if (size === 8) {
      return this.read8(segment, offset);
    }
    return this.read16(segment, offset);
  }
  write(segment, offset, size, value) {
    if (size === 8) {
      this.write8(segment, offset, value);
      return;
    }
    this.write16(segment, offset, value);
  }
  load(segment, offset, bytes) {
    for (let index = 0; index < bytes.length; index += 1) {
      this.write8(segment, (offset + index) & 0xffff, bytes[index]);
    }
  }
  loadPhysical(physical, bytes) {
    for (let index = 0; index < bytes.length; index += 1) {
      this.write8Physical(physical + index, bytes[index]);
    }
  }
  slice(segment, offset, length) {
    const out = new Uint8Array(length);
    for (let index = 0; index < length; index += 1) {
      out[index] = this.read8(segment, (offset + index) & 0xffff);
    }
    return out;
  }
  slicePhysical(physical, length) {
    const out = new Uint8Array(length);
    for (let index = 0; index < length; index += 1) {
      out[index] = this.read8Physical(physical + index);
    }
    return out;
  }
  fill(segment, offset, length, value) {
    for (let index = 0; index < length; index += 1) {
      this.write8(segment, (offset + index) & 0xffff, value);
    }
  }
  setInterruptVector(number, segment, offset) {
    const base = (number & 0xff) * 4;
    this.write16Physical(base, offset & 0xffff);
    this.write16Physical(base + 2, segment & 0xffff);
  }
  getInterruptVector(number) {
    const base = (number & 0xff) * 4;
    return {
      offset: this.read16Physical(base),
      segment: this.read16Physical(base + 2),
    };
  }
}
export function hex(value, width = 4) {
  return (value >>> 0).toString(16).toUpperCase().padStart(width, "0");
}
export function formatSegmentOffset(segment, offset) {
  return `${hex(segment)}:${hex(offset)}`;
}
export const CONDITION_NAMES = [
  "o", "no", "b", "ae", "e", "ne", "be", "a",
  "s", "ns", "p", "np", "l", "ge", "le", "g",
];
export function conditionHolds(code, flags) {
  switch (code & 0x0f) {
    case 0x0: return flags.of;
    case 0x1: return !flags.of;
    case 0x2: return flags.cf;
    case 0x3: return !flags.cf;
    case 0x4: return flags.zf;
    case 0x5: return !flags.zf;
    case 0x6: return flags.cf || flags.zf;
    case 0x7: return !flags.cf && !flags.zf;
    case 0x8: return flags.sf;
    case 0x9: return !flags.sf;
    case 0xa: return flags.pf;
    case 0xb: return !flags.pf;
    case 0xc: return flags.sf !== flags.of;
    case 0xd: return flags.sf === flags.of;
    case 0xe: return flags.zf || flags.sf !== flags.of;
    case 0xf: return !flags.zf && flags.sf === flags.of;
    default: return false;
  }
}
export const ALU_NAMES = ["add", "or", "adc", "sbb", "and", "sub", "xor", "cmp"];
