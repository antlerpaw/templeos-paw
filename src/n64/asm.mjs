import { u32, signExtend16, parseInteger, hex32 } from "./util.mjs";
import { REG_NAMES } from "./cpu.mjs";
export const REGISTER_ALIASES = buildRegisterAliases();
function buildRegisterAliases() {
  const map = new Map();
  for (let i = 0; i < 32; i += 1) {
    map.set(REG_NAMES[i], i);
    map.set("r" + i, i);
    map.set("$" + i, i);
    map.set("$" + REG_NAMES[i], i);
  }
  map.set("s8", 30);
  map.set("$s8", 30);
  return map;
}
export function parseRegister(text) {
  const key = String(text).trim().toLowerCase();
  if (REGISTER_ALIASES.has(key)) {
    return REGISTER_ALIASES.get(key);
  }
  throw new Error("unknown register: " + text);
}
export function parseFpRegister(text) {
  const key = String(text).trim().toLowerCase().replace(/^\$/, "");
  const match = /^f([0-9]+)$/.exec(key);
  if (!match) {
    throw new Error("unknown FP register: " + text);
  }
  const index = Number(match[1]);
  if (index < 0 || index > 31) {
    throw new Error("FP register out of range: " + text);
  }
  return index;
}
const R_TYPE = {
  sll: 0x00, srl: 0x02, sra: 0x03, sllv: 0x04, srlv: 0x06,
  srav: 0x07, jr: 0x08, jalr: 0x09, movz: 0x0a, movn: 0x0b,
  syscall: 0x0c, break: 0x0d, sync: 0x0f, mfhi: 0x10, mthi: 0x11,
  mflo: 0x12, mtlo: 0x13, dsllv: 0x14, dsrlv: 0x16, dsrav: 0x17,
  mult: 0x18, multu: 0x19, div: 0x1a, divu: 0x1b, dmult: 0x1c,
  dmultu: 0x1d, ddiv: 0x1e, ddivu: 0x1f, add: 0x20, addu: 0x21,
  sub: 0x22, subu: 0x23, and: 0x24, or: 0x25, xor: 0x26, nor: 0x27,
  slt: 0x2a, sltu: 0x2b, dadd: 0x2c, daddu: 0x2d, dsub: 0x2e,
  dsubu: 0x2f, tge: 0x30, tgeu: 0x31, tlt: 0x32, tltu: 0x33,
  teq: 0x34, tne: 0x36, dsll: 0x38, dsrl: 0x3a, dsra: 0x3b,
  dsll32: 0x3c, dsrl32: 0x3e, dsra32: 0x3f,
};
const R_FUNCT_NAMES = invertMap(R_TYPE);
function invertMap(map) {
  const out = {};
  for (const key of Object.keys(map)) {
    out[map[key]] = key;
  }
  return out;
}
const I_TYPE = {
  addi: 0x08, addiu: 0x09, slti: 0x0a, sltiu: 0x0b, andi: 0x0c,
  ori: 0x0d, xori: 0x0e, lui: 0x0f, beql: 0x14, bnel: 0x15,
  blezl: 0x16, bgtzl: 0x17, daddi: 0x18, daddiu: 0x19,
  lb: 0x20, lh: 0x21, lwl: 0x22, lw: 0x23, lbu: 0x24, lhu: 0x25,
  lwr: 0x26, lwu: 0x27, sb: 0x28, sh: 0x29, swl: 0x2a, sw: 0x2b,
  sdl: 0x2c, sdr: 0x2d, swr: 0x2e, cache: 0x2f, ll: 0x30,
  lwc1: 0x31, lld: 0x34, ldc1: 0x35, ld: 0x37, sc: 0x38,
  swc1: 0x39, scd: 0x3c, sdc1: 0x3d, sd: 0x3f,
  ldl: 0x1a, ldr: 0x1b,
};
const I_OPCODE_NAMES = invertMap(I_TYPE);
const LOAD_STORE = new Set([
  "lb", "lh", "lwl", "lw", "lbu", "lhu", "lwr", "lwu",
  "sb", "sh", "swl", "sw", "sdl", "sdr", "swr", "cache",
  "ll", "lwc1", "lld", "ldc1", "ld", "sc", "swc1", "scd",
  "sdc1", "sd", "ldl", "ldr",
]);
const SHIFT_IMM = new Set([
  "sll", "srl", "sra", "dsll", "dsrl", "dsra",
  "dsll32", "dsrl32", "dsra32",
]);
const SHIFT_VAR = new Set(["sllv", "srlv", "srav", "dsllv", "dsrlv", "dsrav"]);
const THREE_REG = new Set([
  "add", "addu", "sub", "subu", "and", "or", "xor", "nor",
  "slt", "sltu", "dadd", "daddu", "dsub", "dsubu", "movz", "movn",
]);
const TWO_REG = new Set([
  "mult", "multu", "div", "divu", "dmult", "dmultu",
  "ddiv", "ddivu", "tge", "tgeu", "tlt", "tltu", "teq", "tne",
]);
const FP_ARITH_S = {
  "add.s": 0x00, "sub.s": 0x01, "mul.s": 0x02, "div.s": 0x03,
  "sqrt.s": 0x04, "abs.s": 0x05, "mov.s": 0x06, "neg.s": 0x07,
};
const FP_ARITH_D = {
  "add.d": 0x00, "sub.d": 0x01, "mul.d": 0x02, "div.d": 0x03,
  "sqrt.d": 0x04, "abs.d": 0x05, "mov.d": 0x06, "neg.d": 0x07,
};
const FP_CVT = {
  "cvt.s.d": [0x11, 0x20], "cvt.d.s": [0x10, 0x21],
  "cvt.w.s": [0x10, 0x24], "cvt.w.d": [0x11, 0x24],
  "cvt.l.s": [0x10, 0x25], "cvt.l.d": [0x11, 0x25],
  "cvt.s.w": [0x14, 0x20], "cvt.d.w": [0x14, 0x21],
  "cvt.s.l": [0x15, 0x20], "cvt.d.l": [0x15, 0x21],
  "round.w.s": [0x10, 0x0c], "round.w.d": [0x11, 0x0c],
  "trunc.w.s": [0x10, 0x0d], "trunc.w.d": [0x11, 0x0d],
  "ceil.w.s": [0x10, 0x0e], "ceil.w.d": [0x11, 0x0e],
  "floor.w.s": [0x10, 0x0f], "floor.w.d": [0x11, 0x0f],
  "round.l.s": [0x10, 0x08], "trunc.l.s": [0x10, 0x09],
  "ceil.l.s": [0x10, 0x0a], "floor.l.s": [0x10, 0x0b],
};
export function encodeR(rs, rt, rd, sa, funct) {
  return u32((rs << 21) | (rt << 16) | (rd << 11) | (sa << 6) | funct);
}
export function encodeI(opcode, rs, rt, imm) {
  return u32((opcode << 26) | (rs << 21) | (rt << 16) | (imm & 0xffff));
}
export function encodeJ(opcode, target) {
  return u32((opcode << 26) | ((target >>> 2) & 0x3ffffff));
}
export function encodeCop1(fmt, ft, fs, fd, funct) {
  return u32(
    (0x11 << 26) | (fmt << 21) | (ft << 16) | (fs << 11) |
      (fd << 6) | funct,
  );
}
function splitOperands(text) {
  if (!text || !text.trim()) {
    return [];
  }
  return text.split(",").map((part) => part.trim()).filter(Boolean);
}
function parseOffsetBase(text) {
  const match = /^(-?(?:0x[0-9a-fA-F]+|[0-9]+))?\s*\(\s*([^)]+)\)$/.exec(text.trim());
  if (!match) {
    throw new Error("bad offset(base): " + text);
  }
  const offset = match[1] ? parseInteger(match[1]) : 0;
  const base = parseRegister(match[2]);
  return { offset, base };
}
export class Assembler {
  constructor(baseAddress = 0x80000000) {
    this.baseAddress = u32(baseAddress);
    this.labels = new Map();
  }
  assemble(source) {
    const lines = String(source).split("\n");
    const items = [];
    let address = this.baseAddress;
    this.labels.clear();
    for (let lineNo = 0; lineNo < lines.length; lineNo += 1) {
      let line = stripComment(lines[lineNo]).trim();
      if (!line) {
        continue;
      }
      while (true) {
        const labelMatch = /^([A-Za-z_][A-Za-z0-9_]*):\s*/.exec(line);
        if (!labelMatch) {
          break;
        }
        this.labels.set(labelMatch[1], address);
        line = line.slice(labelMatch[0].length).trim();
        if (!line) {
          break;
        }
      }
      if (!line) {
        continue;
      }
      const size = this.itemSize(line);
      items.push({ line, address, lineNo: lineNo + 1 });
      address = u32(address + size);
    }
    const words = [];
    const bytes = [];
    for (const item of items) {
      const encoded = this.encodeItem(item.line, item.address);
      for (const byte of encoded) {
        bytes.push(byte);
      }
      for (let i = 0; i + 4 <= encoded.length; i += 4) {
        const word = u32(
          (encoded[i] << 24) | (encoded[i + 1] << 16) |
            (encoded[i + 2] << 8) | encoded[i + 3],
        );
        words.push(word);
      }
    }
    return {
      bytes: Uint8Array.from(bytes),
      words: Uint32Array.from(words),
      labels: new Map(this.labels),
      baseAddress: this.baseAddress,
      endAddress: address,
    };
  }
  itemSize(line) {
    const mnemonic = firstToken(line).toLowerCase();
    if (mnemonic === ".word") {
      return splitOperands(restOfLine(line)).length * 4;
    }
    if (mnemonic === ".half") {
      return splitOperands(restOfLine(line)).length * 2;
    }
    if (mnemonic === ".byte") {
      return splitOperands(restOfLine(line)).length;
    }
    if (mnemonic === ".ascii" || mnemonic === ".asciiz") {
      const text = parseStringLiteral(restOfLine(line));
      return text.length + (mnemonic === ".asciiz" ? 1 : 0);
    }
    if (mnemonic === ".space") {
      return parseInteger(restOfLine(line));
    }
    if (mnemonic === "li") {
      const ops = splitOperands(restOfLine(line));
      const value = this.resolveValue(ops[1], true);
      if (value >= -32768 && value <= 32767) {
        return 4;
      }
      if (value >= 0 && value <= 0xffff) {
        return 4;
      }
      return 8;
    }
    if (mnemonic === "la") {
      return 8;
    }
    return 4;
  }
  resolveValue(text, lenient = false) {
    const trimmed = String(text).trim();
    if (this.labels.has(trimmed)) {
      return this.labels.get(trimmed);
    }
    try {
      return parseInteger(trimmed);
    } catch (err) {
      if (lenient) {
        return 0x10000;
      }
      throw err;
    }
  }
  encodeItem(line, address) {
    const mnemonic = firstToken(line).toLowerCase();
    const rest = restOfLine(line);
    if (mnemonic.startsWith(".")) {
      return this.encodeDirective(mnemonic, rest);
    }
    const words = this.encodeInstruction(mnemonic, rest, address);
    const bytes = [];
    for (const word of words) {
      bytes.push((word >>> 24) & 0xff);
      bytes.push((word >>> 16) & 0xff);
      bytes.push((word >>> 8) & 0xff);
      bytes.push(word & 0xff);
    }
    return bytes;
  }
  encodeDirective(mnemonic, rest) {
    const bytes = [];
    if (mnemonic === ".word") {
      for (const op of splitOperands(rest)) {
        const value = u32(this.resolveValue(op));
        bytes.push((value >>> 24) & 0xff, (value >>> 16) & 0xff);
        bytes.push((value >>> 8) & 0xff, value & 0xff);
      }
      return bytes;
    }
    if (mnemonic === ".half") {
      for (const op of splitOperands(rest)) {
        const value = this.resolveValue(op) & 0xffff;
        bytes.push((value >>> 8) & 0xff, value & 0xff);
      }
      return bytes;
    }
    if (mnemonic === ".byte") {
      for (const op of splitOperands(rest)) {
        bytes.push(this.resolveValue(op) & 0xff);
      }
      return bytes;
    }
    if (mnemonic === ".ascii" || mnemonic === ".asciiz") {
      const text = parseStringLiteral(rest);
      for (let i = 0; i < text.length; i += 1) {
        bytes.push(text.charCodeAt(i) & 0xff);
      }
      if (mnemonic === ".asciiz") {
        bytes.push(0);
      }
      return bytes;
    }
    if (mnemonic === ".space") {
      const count = parseInteger(rest);
      for (let i = 0; i < count; i += 1) {
        bytes.push(0);
      }
      return bytes;
    }
    if (mnemonic === ".align") {
      return bytes;
    }
    throw new Error("unknown directive: " + mnemonic);
  }
  encodeInstruction(mnemonic, rest, address) {
    const ops = splitOperands(rest);
    if (mnemonic === "nop") {
      return [0];
    }
    if (mnemonic === "move") {
      const rd = parseRegister(ops[0]);
      const rs = parseRegister(ops[1]);
      return [encodeR(rs, 0, rd, 0, R_TYPE.or)];
    }
    if (mnemonic === "li") {
      const rt = parseRegister(ops[0]);
      const value = this.resolveValue(ops[1]);
      if (value >= -32768 && value <= 32767) {
        return [encodeI(0x09, 0, rt, value)];
      }
      if (value >= 0 && value <= 0xffff) {
        return [encodeI(0x0d, 0, rt, value)];
      }
      const hi = (value >>> 16) & 0xffff;
      const lo = value & 0xffff;
      return [encodeI(0x0f, 0, rt, hi), encodeI(0x0d, rt, rt, lo)];
    }
    if (mnemonic === "la") {
      const rt = parseRegister(ops[0]);
      const value = u32(this.resolveValue(ops[1]));
      const hi = (value >>> 16) & 0xffff;
      const lo = value & 0xffff;
      return [encodeI(0x0f, 0, rt, hi), encodeI(0x0d, rt, rt, lo)];
    }
    if (mnemonic === "b") {
      const target = this.resolveValue(ops[0]);
      const offset = (target - (address + 4)) >> 2;
      return [encodeI(0x04, 0, 0, offset)];
    }
    if (mnemonic === "bal") {
      const target = this.resolveValue(ops[0]);
      const offset = (target - (address + 4)) >> 2;
      return [encodeI(0x01, 0, 0x11, offset)];
    }
    if (mnemonic === "j" || mnemonic === "jal") {
      const target = u32(this.resolveValue(ops[0]));
      return [encodeJ(mnemonic === "j" ? 0x02 : 0x03, target)];
    }
    if (["beq", "bne", "beql", "bnel"].includes(mnemonic)) {
      const rs = parseRegister(ops[0]);
      const rt = parseRegister(ops[1]);
      const target = this.resolveValue(ops[2]);
      const offset = (target - (address + 4)) >> 2;
      const opcode = { beq: 0x04, bne: 0x05, beql: 0x14, bnel: 0x15 }[mnemonic];
      return [encodeI(opcode, rs, rt, offset)];
    }
    if (["blez", "bgtz", "blezl", "bgtzl"].includes(mnemonic)) {
      const rs = parseRegister(ops[0]);
      const target = this.resolveValue(ops[1]);
      const offset = (target - (address + 4)) >> 2;
      const opcode = { blez: 0x06, bgtz: 0x07, blezl: 0x16, bgtzl: 0x17 }[mnemonic];
      return [encodeI(opcode, rs, 0, offset)];
    }
    if (["bltz", "bgez", "bltzl", "bgezl", "bltzal", "bgezal"].includes(mnemonic)) {
      const rs = parseRegister(ops[0]);
      const target = this.resolveValue(ops[1]);
      const offset = (target - (address + 4)) >> 2;
      const rtCode = {
        bltz: 0, bgez: 1, bltzl: 2, bgezl: 3, bltzal: 16, bgezal: 17,
      }[mnemonic];
      return [encodeI(0x01, rs, rtCode, offset)];
    }
    if (mnemonic === "eret") {
      return [u32((0x10 << 26) | (0x10 << 21) | 0x18)];
    }
    if (mnemonic === "tlbr" || mnemonic === "tlbwi" ||
        mnemonic === "tlbwr" || mnemonic === "tlbp") {
      const funct = { tlbr: 1, tlbwi: 2, tlbwr: 6, tlbp: 8 }[mnemonic];
      return [u32((0x10 << 26) | (0x10 << 21) | funct)];
    }
    if (mnemonic === "mfc0" || mnemonic === "mtc0" ||
        mnemonic === "dmfc0" || mnemonic === "dmtc0") {
      const rt = parseRegister(ops[0]);
      const rd = parseInteger(ops[1].replace(/^\$/, ""));
      const rsCode = { mfc0: 0, dmfc0: 1, mtc0: 4, dmtc0: 5 }[mnemonic];
      return [u32((0x10 << 26) | (rsCode << 21) | (rt << 16) | (rd << 11))];
    }
    if (mnemonic === "mfc1" || mnemonic === "mtc1" ||
        mnemonic === "dmfc1" || mnemonic === "dmtc1" ||
        mnemonic === "cfc1" || mnemonic === "ctc1") {
      const rt = parseRegister(ops[0]);
      const fs = parseFpRegister(ops[1]);
      const rsCode = {
        mfc1: 0, dmfc1: 1, cfc1: 2, mtc1: 4, dmtc1: 5, ctc1: 6,
      }[mnemonic];
      return [encodeCop1(rsCode, rt, fs, 0, 0)];
    }
    if (mnemonic.startsWith("bc1")) {
      const target = this.resolveValue(ops[0]);
      const offset = (target - (address + 4)) >> 2;
      const rtCode = { bc1f: 0, bc1t: 1, bc1fl: 2, bc1tl: 3 }[mnemonic];
      if (rtCode === undefined) {
        throw new Error("unknown branch: " + mnemonic);
      }
      return [encodeCop1(0x08, rtCode, 0, 0, 0) | (offset & 0xffff)];
    }
    if (mnemonic.startsWith("c.") && mnemonic.endsWith(".s")) {
      const condName = mnemonic.slice(2, -2);
      const cond = fpConditionCode(condName);
      const fs = parseFpRegister(ops[0]);
      const ft = parseFpRegister(ops[1]);
      return [encodeCop1(0x10, ft, fs, 0, 0x30 | cond)];
    }
    if (mnemonic.startsWith("c.") && mnemonic.endsWith(".d")) {
      const condName = mnemonic.slice(2, -2);
      const cond = fpConditionCode(condName);
      const fs = parseFpRegister(ops[0]);
      const ft = parseFpRegister(ops[1]);
      return [encodeCop1(0x11, ft, fs, 0, 0x30 | cond)];
    }
    if (FP_ARITH_S[mnemonic] !== undefined) {
      return [this.encodeFpArith(0x10, FP_ARITH_S[mnemonic], ops)];
    }
    if (FP_ARITH_D[mnemonic] !== undefined) {
      return [this.encodeFpArith(0x11, FP_ARITH_D[mnemonic], ops)];
    }
    if (FP_CVT[mnemonic]) {
      const [fmt, funct] = FP_CVT[mnemonic];
      const fd = parseFpRegister(ops[0]);
      const fs = parseFpRegister(ops[1]);
      return [encodeCop1(fmt, 0, fs, fd, funct)];
    }
    if (SHIFT_IMM.has(mnemonic)) {
      const rd = parseRegister(ops[0]);
      const rt = parseRegister(ops[1]);
      let sa = parseInteger(ops[2]);
      let name = mnemonic;
      if (sa >= 32 && ["dsll", "dsrl", "dsra"].includes(mnemonic)) {
        name = mnemonic + "32";
        sa -= 32;
      }
      return [encodeR(0, rt, rd, sa & 31, R_TYPE[name])];
    }
    if (SHIFT_VAR.has(mnemonic)) {
      const rd = parseRegister(ops[0]);
      const rt = parseRegister(ops[1]);
      const rs = parseRegister(ops[2]);
      return [encodeR(rs, rt, rd, 0, R_TYPE[mnemonic])];
    }
    if (THREE_REG.has(mnemonic)) {
      const rd = parseRegister(ops[0]);
      const rs = parseRegister(ops[1]);
      const rt = parseRegister(ops[2]);
      return [encodeR(rs, rt, rd, 0, R_TYPE[mnemonic])];
    }
    if (TWO_REG.has(mnemonic)) {
      const rs = parseRegister(ops[0]);
      const rt = parseRegister(ops[1]);
      return [encodeR(rs, rt, 0, 0, R_TYPE[mnemonic])];
    }
    if (mnemonic === "jr") {
      return [encodeR(parseRegister(ops[0]), 0, 0, 0, R_TYPE.jr)];
    }
    if (mnemonic === "jalr") {
      if (ops.length === 1) {
        return [encodeR(parseRegister(ops[0]), 0, 31, 0, R_TYPE.jalr)];
      }
      const rd = parseRegister(ops[0]);
      const rs = parseRegister(ops[1]);
      return [encodeR(rs, 0, rd, 0, R_TYPE.jalr)];
    }
    if (mnemonic === "mfhi" || mnemonic === "mflo") {
      const rd = parseRegister(ops[0]);
      return [encodeR(0, 0, rd, 0, R_TYPE[mnemonic])];
    }
    if (mnemonic === "mthi" || mnemonic === "mtlo") {
      const rs = parseRegister(ops[0]);
      return [encodeR(rs, 0, 0, 0, R_TYPE[mnemonic])];
    }
    if (mnemonic === "syscall" || mnemonic === "break" || mnemonic === "sync") {
      return [encodeR(0, 0, 0, 0, R_TYPE[mnemonic])];
    }
    if (mnemonic === "lui") {
      const rt = parseRegister(ops[0]);
      const imm = this.resolveValue(ops[1]) & 0xffff;
      return [encodeI(0x0f, 0, rt, imm)];
    }
    if (LOAD_STORE.has(mnemonic)) {
      const isFp = mnemonic.includes("c1");
      const rt = isFp ? parseFpRegister(ops[0]) : parseRegister(ops[0]);
      const { offset, base } = parseOffsetBase(ops[1]);
      return [encodeI(I_TYPE[mnemonic], base, rt, offset)];
    }
    if (I_TYPE[mnemonic] !== undefined) {
      const rt = parseRegister(ops[0]);
      const rs = parseRegister(ops[1]);
      const imm = this.resolveValue(ops[2]);
      return [encodeI(I_TYPE[mnemonic], rs, rt, imm)];
    }
    throw new Error("unknown mnemonic: " + mnemonic);
  }
  encodeFpArith(fmt, funct, ops) {
    const fd = parseFpRegister(ops[0]);
    const fs = parseFpRegister(ops[1]);
    let ft = 0;
    if (ops.length >= 3) {
      ft = parseFpRegister(ops[2]);
    }
    return encodeCop1(fmt, ft, fs, fd, funct);
  }
}
function stripComment(line) {
  const hash = line.indexOf("#");
  const semi = line.indexOf(";");
  let cut = line.length;
  if (hash >= 0) {
    cut = Math.min(cut, hash);
  }
  if (semi >= 0) {
    cut = Math.min(cut, semi);
  }
  return line.slice(0, cut);
}
function firstToken(line) {
  const match = /^\S+/.exec(line.trim());
  return match ? match[0] : "";
}
function restOfLine(line) {
  const trimmed = line.trim();
  const token = firstToken(trimmed);
  return trimmed.slice(token.length).trim();
}
function parseStringLiteral(text) {
  const match = /"((?:[^"\\]|\\.)*)"/.exec(text);
  if (!match) {
    throw new Error("bad string literal: " + text);
  }
  return match[1]
    .replace(/\\n/g, "\n")
    .replace(/\\t/g, "\t")
    .replace(/\\r/g, "\r")
    .replace(/\\0/g, "\0")
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, "\\");
}
export function fpConditionCode(name) {
  const names = [
    "f", "un", "eq", "ueq", "olt", "ult", "ole", "ule",
    "sf", "ngle", "seq", "ngl", "lt", "nge", "le", "ngt",
  ];
  const index = names.indexOf(name);
  if (index < 0) {
    throw new Error("unknown FP condition: " + name);
  }
  return index;
}
export function assemble(source, baseAddress = 0x80000000) {
  return new Assembler(baseAddress).assemble(source);
}
export function disassemble(instruction, address = 0) {
  const opcode = instruction >>> 26;
  const rs = (instruction >>> 21) & 31;
  const rt = (instruction >>> 16) & 31;
  const rd = (instruction >>> 11) & 31;
  const sa = (instruction >>> 6) & 31;
  const funct = instruction & 63;
  const imm = instruction & 0xffff;
  const simm = signExtend16(imm);
  const rn = (index) => "$" + REG_NAMES[index];
  if (instruction === 0) {
    return "nop";
  }
  if (opcode === 0x00) {
    const name = R_FUNCT_NAMES[funct];
    if (!name) {
      return ".word " + hex32(instruction);
    }
    if (SHIFT_IMM.has(name)) {
      return name + " " + rn(rd) + ", " + rn(rt) + ", " + sa;
    }
    if (SHIFT_VAR.has(name)) {
      return name + " " + rn(rd) + ", " + rn(rt) + ", " + rn(rs);
    }
    if (THREE_REG.has(name)) {
      return name + " " + rn(rd) + ", " + rn(rs) + ", " + rn(rt);
    }
    if (TWO_REG.has(name)) {
      return name + " " + rn(rs) + ", " + rn(rt);
    }
    if (name === "jr") {
      return "jr " + rn(rs);
    }
    if (name === "jalr") {
      return "jalr " + rn(rd) + ", " + rn(rs);
    }
    if (name === "mfhi" || name === "mflo") {
      return name + " " + rn(rd);
    }
    if (name === "mthi" || name === "mtlo") {
      return name + " " + rn(rs);
    }
    return name;
  }
  if (opcode === 0x01) {
    const names = {
      0: "bltz", 1: "bgez", 2: "bltzl", 3: "bgezl",
      16: "bltzal", 17: "bgezal",
    };
    const target = u32(address + 4 + (simm << 2));
    if (names[rt]) {
      return names[rt] + " " + rn(rs) + ", " + hex32(target);
    }
    return ".word " + hex32(instruction);
  }
  if (opcode === 0x02 || opcode === 0x03) {
    const target = (address & 0xf0000000) | ((instruction & 0x3ffffff) << 2);
    return (opcode === 0x02 ? "j " : "jal ") + hex32(target);
  }
  if (opcode === 0x04 || opcode === 0x05 || opcode === 0x14 || opcode === 0x15) {
    const names = { 0x04: "beq", 0x05: "bne", 0x14: "beql", 0x15: "bnel" };
    const target = u32(address + 4 + (simm << 2));
    return names[opcode] + " " + rn(rs) + ", " + rn(rt) + ", " + hex32(target);
  }
  if (opcode === 0x06 || opcode === 0x07 || opcode === 0x16 || opcode === 0x17) {
    const names = { 0x06: "blez", 0x07: "bgtz", 0x16: "blezl", 0x17: "bgtzl" };
    const target = u32(address + 4 + (simm << 2));
    return names[opcode] + " " + rn(rs) + ", " + hex32(target);
  }
  if (opcode === 0x10) {
    return disassembleCop0(rs, rt, rd, funct);
  }
  if (opcode === 0x11) {
    return disassembleCop1(rs, rt, rd, sa, funct, imm, address);
  }
  const name = I_OPCODE_NAMES[opcode];
  if (!name) {
    return ".word " + hex32(instruction);
  }
  if (name === "lui") {
    return "lui " + rn(rt) + ", " + hex32(imm);
  }
  if (LOAD_STORE.has(name)) {
    const reg = name.includes("c1") ? "$f" + rt : rn(rt);
    return name + " " + reg + ", " + simm + "(" + rn(rs) + ")";
  }
  return name + " " + rn(rt) + ", " + rn(rs) + ", " + simm;
}
function disassembleCop0(rs, rt, rd, funct) {
  const rn = (index) => "$" + REG_NAMES[index];
  if (rs === 0) {
    return "mfc0 " + rn(rt) + ", $" + rd;
  }
  if (rs === 1) {
    return "dmfc0 " + rn(rt) + ", $" + rd;
  }
  if (rs === 4) {
    return "mtc0 " + rn(rt) + ", $" + rd;
  }
  if (rs === 5) {
    return "dmtc0 " + rn(rt) + ", $" + rd;
  }
  if (rs === 0x10) {
    const names = { 1: "tlbr", 2: "tlbwi", 6: "tlbwr", 8: "tlbp", 0x18: "eret" };
    return names[funct] || ".word cop0";
  }
  return ".word cop0";
}
function disassembleCop1(fmt, ft, fs, fd, funct, imm, address) {
  const rn = (index) => "$" + REG_NAMES[index];
  if (fmt === 0) {
    return "mfc1 " + rn(ft) + ", $f" + fs;
  }
  if (fmt === 1) {
    return "dmfc1 " + rn(ft) + ", $f" + fs;
  }
  if (fmt === 2) {
    return "cfc1 " + rn(ft) + ", $f" + fs;
  }
  if (fmt === 4) {
    return "mtc1 " + rn(ft) + ", $f" + fs;
  }
  if (fmt === 5) {
    return "dmtc1 " + rn(ft) + ", $f" + fs;
  }
  if (fmt === 6) {
    return "ctc1 " + rn(ft) + ", $f" + fs;
  }
  if (fmt === 8) {
    const names = ["bc1f", "bc1t", "bc1fl", "bc1tl"];
    const target = u32(address + 4 + (signExtend16(imm) << 2));
    return names[ft] + " " + hex32(target);
  }
  const suffix = fmt === 0x10 ? ".s" : fmt === 0x11 ? ".d" : "";
  const arith = ["add", "sub", "mul", "div", "sqrt", "abs", "mov", "neg"];
  if (suffix && funct < arith.length) {
    if (funct >= 4) {
      return arith[funct] + suffix + " $f" + fd + ", $f" + fs;
    }
    return arith[funct] + suffix + " $f" + fd + ", $f" + fs + ", $f" + ft;
  }
  if (suffix && funct >= 0x30) {
    const condNames = [
      "f", "un", "eq", "ueq", "olt", "ult", "ole", "ule",
      "sf", "ngle", "seq", "ngl", "lt", "nge", "le", "ngt",
    ];
    return "c." + condNames[funct & 0xf] + suffix + " $f" + fs + ", $f" + ft;
  }
  return ".word cop1";
}
export function disassembleBlock(words, baseAddress = 0) {
  const lines = [];
  for (let i = 0; i < words.length; i += 1) {
    const address = u32(baseAddress + i * 4);
    const text = disassemble(words[i], address);
    lines.push(hex32(address) + ": " + hex32(words[i]) + "  " + text);
  }
  return lines;
}
