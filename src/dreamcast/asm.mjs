import { signExtend } from "./memory.mjs";
export function parseNumber(text) {
  const t = String(text).trim();
  if (/^-?0x[0-9a-fA-F]+$/.test(t)) return parseInt(t, 16);
  if (/^-?0b[01]+$/.test(t)) {
    const sign = t.startsWith("-") ? -1 : 1;
    return sign * parseInt(t.replace("-0b", "").replace("0b", ""), 2);
  }
  if (/^-?\d+$/.test(t)) return parseInt(t, 10);
  if (/^'.'$/.test(t)) return t.charCodeAt(1);
  throw new Error("bad number " + text);
}
export function parseRegister(text) {
  const t = String(text).trim().toLowerCase();
  const match = /^r(\d+)$/.exec(t);
  if (!match) throw new Error("bad register " + text);
  const value = parseInt(match[1], 10);
  if (value < 0 || value > 15) throw new Error("register out of range " + text);
  return value;
}
export function parseFRegister(text) {
  const t = String(text).trim().toLowerCase();
  const match = /^(?:fr|dr|fv|xd)(\d+)$/.exec(t);
  if (!match) throw new Error("bad float register " + text);
  const value = parseInt(match[1], 10);
  if (value < 0 || value > 15) throw new Error("float register out of range " + text);
  return value;
}
export function isRegister(text) {
  return /^r\d+$/i.test(String(text).trim());
}
export function isFRegister(text) {
  return /^(fr|dr|fv)\d+$/i.test(String(text).trim());
}
export function formatHex(value, width = 4) {
  return "0x" + (value >>> 0).toString(16).padStart(width, "0");
}
export class Assembler {
  constructor(options = {}) {
    this.origin = options.origin || 0x8c010000;
    this.labels = new Map();
    this.equates = new Map();
  }
  assemble(source, origin = this.origin) {
    const lines = String(source).split("\n");
    this.labels.clear();
    let address = origin;
    const parsed = [];
    for (let lineNo = 0; lineNo < lines.length; lineNo++) {
      let line = lines[lineNo].split(";")[0].trim();
      if (!line) continue;
      let labelMatch = /^([A-Za-z_.$][\w.$]*):\s*(.*)$/.exec(line);
      if (labelMatch) {
        this.labels.set(labelMatch[1], address);
        line = labelMatch[2].trim();
        if (!line) continue;
      }
      const equMatch = /^([A-Za-z_.$][\w.$]*)\s+\.equ\s+(.+)$/i.exec(line);
      if (equMatch) {
        this.equates.set(equMatch[1], this.evalExpr(equMatch[2], address));
        continue;
      }
      if (/^\.org\b/i.test(line)) {
        address = this.evalExpr(line.replace(/^\.org\s+/i, ""), address);
        parsed.push({ kind: "org", address, lineNo });
        continue;
      }
      if (/^\.align\b/i.test(line)) {
        const alignment = this.evalExpr(line.replace(/^\.align\s+/i, ""), address);
        const aligned = Math.ceil(address / alignment) * alignment;
        parsed.push({ kind: "fill", address, count: aligned - address, value: 0, lineNo });
        address = aligned;
        continue;
      }
      if (/^\.(byte|word|long|int)\b/i.test(line)) {
        const directive = /^\.(\w+)\s+(.*)$/.exec(line);
        const kind = directive[1].toLowerCase();
        const values = this.splitOperands(directive[2]);
        const size = kind === "byte" ? 1 : kind === "word" ? 2 : 4;
        parsed.push({ kind: "data", dataKind: kind, values, address, lineNo });
        address += values.length * size;
        continue;
      }
      if (/^\.ascii/i.test(line)) {
        const match = /"([^"]*)"/.exec(line);
        const text = match ? match[1] : "";
        parsed.push({ kind: "ascii", text, address, lineNo });
        address += text.length + (/\.asciiz/i.test(line) ? 1 : 0);
        continue;
      }
      if (/^\.fill\b/i.test(line)) {
        const parts = this.splitOperands(line.replace(/^\.fill\s+/i, ""));
        const count = this.evalExpr(parts[0], address);
        const value = parts[1] ? this.evalExpr(parts[1], address) : 0;
        parsed.push({ kind: "fill", address, count, value, lineNo });
        address += count;
        continue;
      }
      parsed.push({ kind: "instruction", text: line, address, lineNo });
      address += 2;
    }
    const bytes = [];
    let current = origin;
    const emitByte = (value) => { bytes.push(value & 0xff); current++; };
    const emitWord = (value) => {
      bytes.push(value & 0xff);
      bytes.push((value >> 8) & 0xff);
      current += 2;
    };
    const emitLong = (value) => {
      bytes.push(value & 0xff);
      bytes.push((value >> 8) & 0xff);
      bytes.push((value >> 16) & 0xff);
      bytes.push((value >> 24) & 0xff);
      current += 4;
    };
    for (const item of parsed) {
      if (item.kind === "org") {
        while (current < item.address) emitByte(0);
        continue;
      }
      while (current < item.address) emitByte(0);
      if (item.kind === "fill") {
        for (let i = 0; i < item.count; i++) emitByte(item.value);
      } else if (item.kind === "ascii") {
        for (let i = 0; i < item.text.length; i++) emitByte(item.text.charCodeAt(i));
        if (bytes.length && item.text.length >= 0) {
          const needsZero = false;
          if (needsZero) emitByte(0);
        }
      } else if (item.kind === "data") {
        for (const valueText of item.values) {
          const value = this.evalExpr(valueText, item.address);
          if (item.dataKind === "byte") emitByte(value);
          else if (item.dataKind === "word") emitWord(value);
          else emitLong(value);
        }
      } else if (item.kind === "instruction") {
        const opcode = this.encode(item.text, item.address);
        emitWord(opcode);
      }
    }
    return {
      bytes: Uint8Array.from(bytes),
      origin,
      labels: new Map(this.labels),
      size: bytes.length,
      endAddress: origin + bytes.length,
    };
  }
  splitOperands(text) {
    const parts = [];
    let depth = 0;
    let current = "";
    for (const ch of String(text)) {
      if (ch === "(") depth++;
      if (ch === ")") depth--;
      if (ch === "," && depth === 0) {
        parts.push(current.trim());
        current = "";
      } else {
        current += ch;
      }
    }
    if (current.trim()) parts.push(current.trim());
    return parts;
  }
  evalExpr(text, address = 0) {
    let t = String(text).trim();
    if (this.labels.has(t)) return this.labels.get(t);
    if (this.equates.has(t)) return this.equates.get(t);
    if (t === "$" || t === ".") return address;
    const binary = /^(.+?)\s*([+\-])\s*(.+)$/.exec(t);
    if (binary && !/^-/.test(t)) {
      try {
        const left = this.evalExpr(binary[1], address);
        const right = this.evalExpr(binary[3], address);
        return binary[2] === "+" ? left + right : left - right;
      } catch (e) {
        if (!/bad number/.test(e.message)) throw e;
      }
    }
    return parseNumber(t);
  }
  encode(text, address) {
    const match = /^([A-Za-z][\w./]*)\s*(.*)$/.exec(text.trim());
    if (!match) throw new Error("bad instruction " + text);
    const mnemonic = match[1].toLowerCase();
    const operands = match[2] ? this.splitOperands(match[2]) : [];
    const reg = (i) => parseRegister(operands[i]);
    const freg = (i) => parseFRegister(operands[i]);
    const imm = (i) => {
      const raw = operands[i].replace(/^#/, "");
      return this.evalExpr(raw, address);
    };
    const memReg = (operand) => {
      const m = /^@(-?r\d+)\+?$/.exec(operand.trim().toLowerCase());
      if (!m) throw new Error("bad memory operand " + operand);
      return parseRegister(m[1].replace("-", ""));
    };
    if (mnemonic === "nop") return 0x0009;
    if (mnemonic === "rts") return 0x000b;
    if (mnemonic === "rte") return 0x002b;
    if (mnemonic === "clrt") return 0x0008;
    if (mnemonic === "sett") return 0x0018;
    if (mnemonic === "sleep") return 0x001b;
    if (mnemonic === "div0u") return 0x0019;
    if (mnemonic === "trapa") return 0xc300 | (imm(0) & 0xff);
    if (mnemonic === "mov") return this.encodeMov(operands, address);
    if (mnemonic === "mova") {
      const target = this.memTarget(operands[0], address);
      const disp = (target - ((address + 4) & ~3)) / 4;
      return 0xc700 | (disp & 0xff);
    }
    if (mnemonic === "add") {
      if (operands[0].startsWith("#")) return 0x7000 | (reg(1) << 8) | (imm(0) & 0xff);
      return 0x300c | (reg(1) << 8) | (reg(0) << 4);
    }
    if (mnemonic === "addc") return 0x300e | (reg(1) << 8) | (reg(0) << 4);
    if (mnemonic === "addv") return 0x300f | (reg(1) << 8) | (reg(0) << 4);
    if (mnemonic === "sub") return 0x3008 | (reg(1) << 8) | (reg(0) << 4);
    if (mnemonic === "subc") return 0x300a | (reg(1) << 8) | (reg(0) << 4);
    if (mnemonic === "subv") return 0x300b | (reg(1) << 8) | (reg(0) << 4);
    if (mnemonic === "and") {
      if (operands[0].startsWith("#")) return 0xc900;
      return 0x2009 | (reg(1) << 8) | (reg(0) << 4);
    }
    if (mnemonic === "or") return 0x200b | (reg(1) << 8) | (reg(0) << 4);
    if (mnemonic === "xor") return 0x200a | (reg(1) << 8) | (reg(0) << 4);
    if (mnemonic === "not") return 0x6007 | (reg(1) << 8) | (reg(0) << 4);
    if (mnemonic === "neg") return 0x600b | (reg(1) << 8) | (reg(0) << 4);
    if (mnemonic === "negc") return 0x600a | (reg(1) << 8) | (reg(0) << 4);
    if (mnemonic === "tst") return 0x2008 | (reg(1) << 8) | (reg(0) << 4);
    if (mnemonic === "cmp/eq") {
      if (operands[0].startsWith("#")) return 0x8800 | (imm(0) & 0xff);
      return 0x3000 | (reg(1) << 8) | (reg(0) << 4);
    }
    if (mnemonic === "cmp/hs") return 0x3002 | (reg(1) << 8) | (reg(0) << 4);
    if (mnemonic === "cmp/ge") return 0x3003 | (reg(1) << 8) | (reg(0) << 4);
    if (mnemonic === "cmp/hi") return 0x3006 | (reg(1) << 8) | (reg(0) << 4);
    if (mnemonic === "cmp/gt") return 0x3007 | (reg(1) << 8) | (reg(0) << 4);
    if (mnemonic === "cmp/pz") return 0x4011 | (reg(0) << 8);
    if (mnemonic === "cmp/pl") return 0x4015 | (reg(0) << 8);
    if (mnemonic === "shll") return 0x4000 | (reg(0) << 8);
    if (mnemonic === "shlr") return 0x4001 | (reg(0) << 8);
    if (mnemonic === "shar") return 0x4021 | (reg(0) << 8);
    if (mnemonic === "shll2") return 0x4008 | (reg(0) << 8);
    if (mnemonic === "shll8") return 0x4018 | (reg(0) << 8);
    if (mnemonic === "shll16") return 0x4028 | (reg(0) << 8);
    if (mnemonic === "shlr2") return 0x4009 | (reg(0) << 8);
    if (mnemonic === "shlr8") return 0x4019 | (reg(0) << 8);
    if (mnemonic === "shlr16") return 0x4029 | (reg(0) << 8);
    if (mnemonic === "rotl") return 0x4004 | (reg(0) << 8);
    if (mnemonic === "rotr") return 0x4005 | (reg(0) << 8);
    if (mnemonic === "rotcl") return 0x4024 | (reg(0) << 8);
    if (mnemonic === "rotcr") return 0x4025 | (reg(0) << 8);
    if (mnemonic === "shad") return 0x400c | (reg(1) << 8) | (reg(0) << 4);
    if (mnemonic === "shld") return 0x400d | (reg(1) << 8) | (reg(0) << 4);
    if (mnemonic === "dt") return 0x4010 | (reg(0) << 8);
    if (mnemonic === "bra") {
      const target = this.evalExpr(operands[0], address);
      const disp = (target - (address + 4)) / 2;
      return 0xa000 | (disp & 0x0fff);
    }
    if (mnemonic === "bsr") {
      const target = this.evalExpr(operands[0], address);
      const disp = (target - (address + 4)) / 2;
      return 0xb000 | (disp & 0x0fff);
    }
    if (mnemonic === "bt" || mnemonic === "bf" || mnemonic === "bt/s" || mnemonic === "bf/s") {
      const target = this.evalExpr(operands[0], address);
      const disp = (target - (address + 4)) / 2;
      const base = mnemonic === "bt" ? 0x8900 : mnemonic === "bf" ? 0x8b00 : mnemonic === "bt/s" ? 0x8d00 : 0x8f00;
      return base | (disp & 0xff);
    }
    if (mnemonic === "jmp") return 0x402b | (memReg(operands[0]) << 8);
    if (mnemonic === "jsr") return 0x400b | (memReg(operands[0]) << 8);
    if (mnemonic === "braf") return 0x0023 | (reg(0) << 8);
    if (mnemonic === "bsrf") return 0x0003 | (reg(0) << 8);
    if (mnemonic === "mul.l") return 0x0007 | (reg(1) << 8) | (reg(0) << 4);
    if (mnemonic === "mulu.w") return 0x200e | (reg(1) << 8) | (reg(0) << 4);
    if (mnemonic === "muls.w") return 0x200f | (reg(1) << 8) | (reg(0) << 4);
    if (mnemonic === "dmulu.l") return 0x3005 | (reg(1) << 8) | (reg(0) << 4);
    if (mnemonic === "dmuls.l") return 0x300d | (reg(1) << 8) | (reg(0) << 4);
    if (mnemonic === "div0s") return 0x2007 | (reg(1) << 8) | (reg(0) << 4);
    if (mnemonic === "div1") return 0x3004 | (reg(1) << 8) | (reg(0) << 4);
    if (mnemonic === "extu.b") return 0x600c | (reg(1) << 8) | (reg(0) << 4);
    if (mnemonic === "extu.w") return 0x600d | (reg(1) << 8) | (reg(0) << 4);
    if (mnemonic === "exts.b") return 0x600e | (reg(1) << 8) | (reg(0) << 4);
    if (mnemonic === "exts.w") return 0x600f | (reg(1) << 8) | (reg(0) << 4);
    if (mnemonic === "swap.b") return 0x6008 | (reg(1) << 8) | (reg(0) << 4);
    if (mnemonic === "swap.w") return 0x6009 | (reg(1) << 8) | (reg(0) << 4);
    if (mnemonic === "xtrct") return 0x200d | (reg(1) << 8) | (reg(0) << 4);
    if (mnemonic === "lds") return this.encodeLds(operands);
    if (mnemonic === "sts") return this.encodeSts(operands);
    if (mnemonic === "ldc") return this.encodeLdc(operands);
    if (mnemonic === "stc") return this.encodeStc(operands);
    if (mnemonic.startsWith("mov.")) return this.encodeMovSized(mnemonic, operands, address);
    if (mnemonic.startsWith("f")) return this.encodeFpu(mnemonic, operands);
    if (mnemonic === "pref") return 0x0093 | (memReg(operands[0]) << 8);
    if (mnemonic === "ocbi") return 0x0093 | (memReg(operands[0]) << 8);
    if (mnemonic === "ocbp") return 0x00a3 | (memReg(operands[0]) << 8);
    if (mnemonic === "ocbwb") return 0x00b3 | (memReg(operands[0]) << 8);
    if (mnemonic === "tas.b") return 0x00c3 | (memReg(operands[0]) << 8);
    if (mnemonic === "clrmac") return 0x0028;
    if (mnemonic === "ldtlb") return 0x0038;
    throw new Error("unknown mnemonic " + mnemonic + " in " + text);
  }
  memTarget(operand, address) {
    const match = /@\((.+),\s*pc\)/i.exec(operand.trim());
    if (match) return this.evalExpr(match[1], address);
    return this.evalExpr(operand.replace(/^@\(|\)$/g, ""), address);
  }
  encodeMov(operands, address) {
    const src = operands[0].trim();
    const dst = operands[1].trim();
    if (src.startsWith("#")) {
      return 0xe000 | (parseRegister(dst) << 8) | (this.evalExpr(src.slice(1), address) & 0xff);
    }
    if (isRegister(src) && isRegister(dst)) {
      return 0x6003 | (parseRegister(dst) << 8) | (parseRegister(src) << 4);
    }
    throw new Error("unsupported mov " + operands.join(","));
  }
  encodeMovSized(mnemonic, operands, address) {
    const size = mnemonic.split(".")[1];
    const src = operands[0].trim();
    const dst = operands[1].trim();
    const sizeCode = size === "b" ? 0 : size === "w" ? 1 : 2;
    const pcLoad = /^@\((.+),\s*pc\)$/i.exec(src);
    if (pcLoad && isRegister(dst)) {
      const target = this.evalExpr(pcLoad[1], address);
      if (size === "w") {
        const disp = (target - (address + 4)) / 2;
        return 0x9000 | (parseRegister(dst) << 8) | (disp & 0xff);
      }
      const disp = (target - ((address + 4) & ~3)) / 4;
      return 0xd000 | (parseRegister(dst) << 8) | (disp & 0xff);
    }
    const dispMem = /^@\((.+),\s*(r\d+)\)$/i.exec(src);
    const dispMemDst = /^@\((.+),\s*(r\d+)\)$/i.exec(dst);
    if (dispMem && isRegister(dst)) {
      const disp = this.evalExpr(dispMem[1], address);
      const base = parseRegister(dispMem[2]);
      if (size === "l") return 0x5000 | (parseRegister(dst) << 8) | (base << 4) | ((disp / 4) & 0xf);
      if (size === "w") return 0x8500 | (base << 4) | ((disp / 2) & 0xf);
      return 0x8400 | (base << 4) | (disp & 0xf);
    }
    if (dispMemDst && isRegister(src)) {
      const disp = this.evalExpr(dispMemDst[1], address);
      const base = parseRegister(dispMemDst[2]);
      if (size === "l") return 0x1000 | (base << 8) | (parseRegister(src) << 4) | ((disp / 4) & 0xf);
      if (size === "w") return 0x8100 | (base << 4) | ((disp / 2) & 0xf);
      return 0x8000 | (base << 4) | (disp & 0xf);
    }
    const postInc = /^@(r\d+)\+$/i.exec(src);
    if (postInc && isRegister(dst)) {
      return 0x6004 + sizeCode | (parseRegister(dst) << 8) | (parseRegister(postInc[1]) << 4);
    }
    const preDec = /^@-(r\d+)$/i.exec(dst);
    if (preDec && isRegister(src)) {
      return 0x2004 + sizeCode | (parseRegister(preDec[1]) << 8) | (parseRegister(src) << 4);
    }
    const indexedSrc = /^@\(r0,\s*(r\d+)\)$/i.exec(src);
    if (indexedSrc && isRegister(dst)) {
      return 0x000c + sizeCode | (parseRegister(dst) << 8) | (parseRegister(indexedSrc[1]) << 4);
    }
    const indexedDst = /^@\(r0,\s*(r\d+)\)$/i.exec(dst);
    if (indexedDst && isRegister(src)) {
      return (0x0004 + sizeCode) | (parseRegister(indexedDst[1]) << 8) | (parseRegister(src) << 4);
    }
    const srcMem = /^@(r\d+)$/i.exec(src);
    if (srcMem && isRegister(dst)) {
      return 0x6000 + sizeCode | (parseRegister(dst) << 8) | (parseRegister(srcMem[1]) << 4);
    }
    const dstMem = /^@(r\d+)$/i.exec(dst);
    if (dstMem && isRegister(src)) {
      return 0x2000 + sizeCode | (parseRegister(dstMem[1]) << 8) | (parseRegister(src) << 4);
    }
    const gbrSrc = /^@\((.+),\s*gbr\)$/i.exec(src);
    if (gbrSrc) {
      const disp = this.evalExpr(gbrSrc[1], address);
      if (size === "b") return 0xc400 | (disp & 0xff);
      if (size === "w") return 0xc500 | ((disp / 2) & 0xff);
      return 0xc600 | ((disp / 4) & 0xff);
    }
    const gbrDst = /^@\((.+),\s*gbr\)$/i.exec(dst);
    if (gbrDst) {
      const disp = this.evalExpr(gbrDst[1], address);
      if (size === "b") return 0xc000 | (disp & 0xff);
      if (size === "w") return 0xc100 | ((disp / 2) & 0xff);
      return 0xc200 | ((disp / 4) & 0xff);
    }
    throw new Error("unsupported " + mnemonic + " " + operands.join(","));
  }
  encodeLds(operands) {
    const src = operands[0].trim().toLowerCase();
    const dst = operands[1].trim().toLowerCase();
    const postInc = /^@(r\d+)\+$/.exec(src);
    const codes = { mach: 0x400a, macl: 0x401a, pr: 0x402a, fpul: 0x405a, fpscr: 0x406a };
    const loadCodes = { mach: 0x4007, macl: 0x4017, pr: 0x4027, fpul: 0x4057, fpscr: 0x4067 };
    if (postInc && loadCodes[dst] !== undefined) {
      return loadCodes[dst] | (parseRegister(postInc[1]) << 8);
    }
    if (codes[dst] === undefined) throw new Error("bad lds target " + dst);
    return codes[dst] | (parseRegister(src) << 8);
  }
  encodeSts(operands) {
    const src = operands[0].trim().toLowerCase();
    const dst = operands[1].trim().toLowerCase();
    const preDec = /^@-(r\d+)$/.exec(dst);
    const codes = { mach: 0x000a, macl: 0x001a, pr: 0x002a, fpul: 0x005a, fpscr: 0x006a };
    const storeCodes = { mach: 0x4006, macl: 0x4016, pr: 0x4026, fpul: 0x4056, fpscr: 0x4066 };
    if (preDec && storeCodes[src] !== undefined) {
      return storeCodes[src] | (parseRegister(preDec[1]) << 8);
    }
    if (codes[src] === undefined) throw new Error("bad sts source " + src);
    return codes[src] | (parseRegister(dst) << 8);
  }
  encodeLdc(operands) {
    const src = parseRegister(operands[0]);
    const dst = operands[1].trim().toLowerCase();
    const codes = { sr: 0x400e, gbr: 0x401e, vbr: 0x402e, dbr: 0x403e };
    if (codes[dst] === undefined) throw new Error("bad ldc target " + dst);
    return codes[dst] | (src << 8);
  }
  encodeStc(operands) {
    const src = operands[0].trim().toLowerCase();
    const dst = parseRegister(operands[1]);
    const codes = { sr: 0x0002, gbr: 0x0012, vbr: 0x0022, spc: 0x003a, ssr: 0x0032 };
    if (codes[src] === undefined) throw new Error("bad stc source " + src);
    return codes[src] | (dst << 8);
  }
  encodeFpu(mnemonic, operands) {
    const freg = (i) => parseFRegister(operands[i]);
    const reg = (i) => parseRegister(operands[i]);
    if (mnemonic === "fadd") return 0xf000 | (freg(1) << 8) | (freg(0) << 4);
    if (mnemonic === "fsub") return 0xf001 | (freg(1) << 8) | (freg(0) << 4);
    if (mnemonic === "fmul") return 0xf002 | (freg(1) << 8) | (freg(0) << 4);
    if (mnemonic === "fdiv") return 0xf003 | (freg(1) << 8) | (freg(0) << 4);
    if (mnemonic === "fcmp/eq") return 0xf004 | (freg(1) << 8) | (freg(0) << 4);
    if (mnemonic === "fcmp/gt") return 0xf005 | (freg(1) << 8) | (freg(0) << 4);
    if (mnemonic === "fmov") {
      const src = operands[0].trim();
      const dst = operands[1].trim();
      if (isFRegister(src) && isFRegister(dst)) {
        return 0xf00c | (parseFRegister(dst) << 8) | (parseFRegister(src) << 4);
      }
      throw new Error("unsupported fmov " + operands.join(","));
    }
    if (mnemonic === "fmov.s") {
      const src = operands[0].trim();
      const dst = operands[1].trim();
      const srcMem = /^@(r\d+)$/i.exec(src);
      const srcPost = /^@(r\d+)\+$/i.exec(src);
      const dstMem = /^@(r\d+)$/i.exec(dst);
      const dstPre = /^@-(r\d+)$/i.exec(dst);
      const srcIdx = /^@\(r0,\s*(r\d+)\)$/i.exec(src);
      const dstIdx = /^@\(r0,\s*(r\d+)\)$/i.exec(dst);
      if (srcMem && isFRegister(dst)) return 0xf008 | (parseFRegister(dst) << 8) | (parseRegister(srcMem[1]) << 4);
      if (srcPost && isFRegister(dst)) return 0xf009 | (parseFRegister(dst) << 8) | (parseRegister(srcPost[1]) << 4);
      if (dstMem && isFRegister(src)) return 0xf00a | (parseRegister(dstMem[1]) << 8) | (parseFRegister(src) << 4);
      if (dstPre && isFRegister(src)) return 0xf00b | (parseRegister(dstPre[1]) << 8) | (parseFRegister(src) << 4);
      if (srcIdx && isFRegister(dst)) return 0xf006 | (parseFRegister(dst) << 8) | (parseRegister(srcIdx[1]) << 4);
      if (dstIdx && isFRegister(src)) return 0xf007 | (parseRegister(dstIdx[1]) << 8) | (parseFRegister(src) << 4);
      throw new Error("unsupported fmov.s " + operands.join(","));
    }
    if (mnemonic === "float") return 0xf02d | (freg(1) << 8);
    if (mnemonic === "ftrc") return 0xf03d | (freg(0) << 8);
    if (mnemonic === "fneg") return 0xf04d | ((operands.length > 1 ? freg(1) : freg(0)) << 8);
    if (mnemonic === "fabs") return 0xf05d | ((operands.length > 1 ? freg(1) : freg(0)) << 8);
    if (mnemonic === "fsqrt") return 0xf06d | ((operands.length > 1 ? freg(1) : freg(0)) << 8);
    if (mnemonic === "fsrra") return 0xf07d | ((operands.length > 1 ? freg(1) : freg(0)) << 8);
    if (mnemonic === "fldi0") return 0xf08d | (freg(0) << 8);
    if (mnemonic === "fldi1") return 0xf09d | (freg(0) << 8);
    if (mnemonic === "fsca") return 0xf0ad | (freg(1) << 8);
    if (mnemonic === "fmac") return 0xf00e | (freg(2) << 8) | (freg(1) << 4);
    if (mnemonic === "fipr") return 0xf0ed | (freg(1) << 8) | (freg(0) << 4);
    if (mnemonic === "ftrv") return 0xf0fd | (freg(1) << 8);
    if (mnemonic === "fschg") return 0xf3fd;
    if (mnemonic === "frchg") return 0xfbfd;
    throw new Error("unknown FPU mnemonic " + mnemonic);
  }
}
export function assemble(source, origin) {
  return new Assembler({ origin }).assemble(source, origin);
}
export function disassemble(opcode, address = 0) {
  const op = opcode & 0xffff;
  const n = (op >> 8) & 0xf;
  const m = (op >> 4) & 0xf;
  const imm = op & 0xff;
  const simm = signExtend(imm, 8);
  const top = op >> 12;
  if (op === 0x0009) return "nop";
  if (op === 0x0008) return "clrt";
  if (op === 0x0018) return "sett";
  if (op === 0x000b) return "rts";
  if (op === 0x002b) return "rte";
  if (op === 0x001b) return "sleep";
  if (op === 0x0019) return "div0u";
  if (op === 0xfbfd) return "frchg";
  if ((op & 0xff00) === 0xc300) return "trapa #" + imm;
  if ((op & 0xff00) === 0x8800) return "cmp/eq #" + simm + ", r0";
  if ((op & 0xff00) === 0x8900) return "bt " + formatHex(address + 4 + simm * 2, 8);
  if ((op & 0xff00) === 0x8b00) return "bf " + formatHex(address + 4 + simm * 2, 8);
  if ((op & 0xff00) === 0x8d00) return "bt/s " + formatHex(address + 4 + simm * 2, 8);
  if ((op & 0xff00) === 0x8f00) return "bf/s " + formatHex(address + 4 + simm * 2, 8);
  if ((op & 0xff00) === 0xc700) return "mova @(" + formatHex(((address + 4) & ~3) + imm * 4, 8) + ", pc), r0";
  if (top === 0xe) return "mov #" + simm + ", r" + n;
  if (top === 0x7) return "add #" + simm + ", r" + n;
  if (top === 0xa) return "bra " + formatHex(address + 4 + signExtend(op & 0xfff, 12) * 2, 8);
  if (top === 0xb) return "bsr " + formatHex(address + 4 + signExtend(op & 0xfff, 12) * 2, 8);
  if (top === 0x9) return "mov.w @(" + formatHex(address + 4 + imm * 2, 8) + ", pc), r" + n;
  if (top === 0xd) return "mov.l @(" + formatHex(((address + 4) & ~3) + imm * 4, 8) + ", pc), r" + n;
  if (top === 0x1) return "mov.l r" + m + ", @(" + ((op & 0xf) * 4) + ", r" + n + ")";
  if (top === 0x5) return "mov.l @(" + ((op & 0xf) * 4) + ", r" + m + "), r" + n;
  if (top === 0xf) return disassembleFpu(op, n, m);
  if (top === 0x6) {
    const names = [
      "mov.b @r" + m + ", r" + n,
      "mov.w @r" + m + ", r" + n,
      "mov.l @r" + m + ", r" + n,
      "mov r" + m + ", r" + n,
      "mov.b @r" + m + "+, r" + n,
      "mov.w @r" + m + "+, r" + n,
      "mov.l @r" + m + "+, r" + n,
      "not r" + m + ", r" + n,
      "swap.b r" + m + ", r" + n,
      "swap.w r" + m + ", r" + n,
      "negc r" + m + ", r" + n,
      "neg r" + m + ", r" + n,
      "extu.b r" + m + ", r" + n,
      "extu.w r" + m + ", r" + n,
      "exts.b r" + m + ", r" + n,
      "exts.w r" + m + ", r" + n,
    ];
    return names[op & 0xf];
  }
  if (top === 0x2) {
    const low = op & 0xf;
    if (low === 0) return "mov.b r" + m + ", @r" + n;
    if (low === 1) return "mov.w r" + m + ", @r" + n;
    if (low === 2) return "mov.l r" + m + ", @r" + n;
    if (low === 4) return "mov.b r" + m + ", @-r" + n;
    if (low === 5) return "mov.w r" + m + ", @-r" + n;
    if (low === 6) return "mov.l r" + m + ", @-r" + n;
    if (low === 8) return "tst r" + m + ", r" + n;
    if (low === 9) return "and r" + m + ", r" + n;
    if (low === 10) return "xor r" + m + ", r" + n;
    if (low === 11) return "or r" + m + ", r" + n;
    if (low === 14) return "mulu.w r" + m + ", r" + n;
    if (low === 15) return "muls.w r" + m + ", r" + n;
  }
  if (top === 0x3) {
    const low = op & 0xf;
    const names = {
      0: "cmp/eq", 2: "cmp/hs", 3: "cmp/ge", 6: "cmp/hi", 7: "cmp/gt",
      8: "sub", 10: "subc", 11: "subv", 12: "add", 14: "addc", 15: "addv",
      4: "div1", 5: "dmulu.l", 13: "dmuls.l",
    };
    if (names[low]) return names[low] + " r" + m + ", r" + n;
  }
  if (top === 0x4) {
    const lowByte = op & 0xff;
    const single = {
      0x00: "shll", 0x01: "shlr", 0x21: "shar", 0x04: "rotl", 0x05: "rotr",
      0x24: "rotcl", 0x25: "rotcr", 0x08: "shll2", 0x18: "shll8", 0x28: "shll16",
      0x09: "shlr2", 0x19: "shlr8", 0x29: "shlr16", 0x10: "dt",
      0x11: "cmp/pz", 0x15: "cmp/pl",
    };
    if (single[lowByte]) return single[lowByte] + " r" + n;
    if (lowByte === 0x0b) return "jsr @r" + n;
    if (lowByte === 0x2b) return "jmp @r" + n;
    if (lowByte === 0x0a) return "lds r" + n + ", mach";
    if (lowByte === 0x1a) return "lds r" + n + ", macl";
    if (lowByte === 0x2a) return "lds r" + n + ", pr";
    if (lowByte === 0x5a) return "lds r" + n + ", fpul";
    if (lowByte === 0x6a) return "lds r" + n + ", fpscr";
    if (lowByte === 0x0c) return "shad r" + m + ", r" + n;
    if (lowByte === 0x0d) return "shld r" + m + ", r" + n;
  }
  if (top === 0x0) {
    const lowByte = op & 0xff;
    if ((op & 0xf) === 7) return "mul.l r" + m + ", r" + n;
    if (lowByte === 0x0a) return "sts mach, r" + n;
    if (lowByte === 0x1a) return "sts macl, r" + n;
    if (lowByte === 0x2a) return "sts pr, r" + n;
    if (lowByte === 0x5a) return "sts fpul, r" + n;
    if (lowByte === 0x6a) return "sts fpscr, r" + n;
    if (lowByte === 0x02) return "stc sr, r" + n;
    if (lowByte === 0x12) return "stc gbr, r" + n;
    if (lowByte === 0x22) return "stc vbr, r" + n;
  }
  if (top === 0x8) {
    const sub = (op >> 8) & 0xf;
    const disp = op & 0xf;
    if (sub === 0) return "mov.b r0, @(" + disp + ", r" + m + ")";
    if (sub === 1) return "mov.w r0, @(" + disp * 2 + ", r" + m + ")";
    if (sub === 4) return "mov.b @(" + disp + ", r" + m + "), r0";
    if (sub === 5) return "mov.w @(" + disp * 2 + ", r" + m + "), r0";
  }
  if (top === 0xc) {
    if ((op & 0xff00) === 0xc000) return "mov.b r0, @(" + imm + ", gbr)";
    if ((op & 0xff00) === 0xc100) return "mov.w r0, @(" + imm * 2 + ", gbr)";
    if ((op & 0xff00) === 0xc200) return "mov.l r0, @(" + imm * 4 + ", gbr)";
    if ((op & 0xff00) === 0xc400) return "mov.b @(" + imm + ", gbr), r0";
    if ((op & 0xff00) === 0xc500) return "mov.w @(" + imm * 2 + ", gbr), r0";
    if ((op & 0xff00) === 0xc600) return "mov.l @(" + imm * 4 + ", gbr), r0";
  }
  return ".word " + formatHex(op);
}
function disassembleFpu(op, n, m) {
  const low = op & 0xf;
  if ((op & 0xff) === 0xed) return "fipr fv" + m + ", fv" + n;
  if ((op & 0xff) === 0xfd) return "ftrv xmtrx, fv" + n;
  if (low === 0xd) {
    const kind = (op >> 4) & 0xf;
    if (kind === 2) return "float fpul, fr" + n;
    if (kind === 3) return "ftrc fr" + n + ", fpul";
    if (kind === 4) return "fneg fr" + n;
    if (kind === 5) return "fabs fr" + n;
    if (kind === 6) return "fsqrt fr" + n;
    if (kind === 7) return "fsrra fr" + n;
    if (kind === 8) return "fldi0 fr" + n;
    if (kind === 9) return "fldi1 fr" + n;
    if (kind === 10) return "fsca fpul, dr" + n;
  }
  if (low === 0) return "fadd fr" + m + ", fr" + n;
  if (low === 1) return "fsub fr" + m + ", fr" + n;
  if (low === 2) return "fmul fr" + m + ", fr" + n;
  if (low === 3) return "fdiv fr" + m + ", fr" + n;
  if (low === 4) return "fcmp/eq fr" + m + ", fr" + n;
  if (low === 5) return "fcmp/gt fr" + m + ", fr" + n;
  if (low === 6) return "fmov.s @(r0, r" + m + "), fr" + n;
  if (low === 7) return "fmov.s fr" + m + ", @(r0, r" + n + ")";
  if (low === 8) return "fmov.s @r" + m + ", fr" + n;
  if (low === 9) return "fmov.s @r" + m + "+, fr" + n;
  if (low === 10) return "fmov.s fr" + m + ", @r" + n;
  if (low === 11) return "fmov.s fr" + m + ", @-r" + n;
  if (low === 12) return "fmov fr" + m + ", fr" + n;
  if (low === 14) return "fmac fr0, fr" + m + ", fr" + n;
  return ".word " + formatHex(op);
}
export function disassembleBytes(bytes, address = 0, count = null) {
  const lines = [];
  const total = count === null ? Math.floor(bytes.length / 2) : count;
  for (let i = 0; i < total; i++) {
    const opcode = bytes[i * 2] | (bytes[i * 2 + 1] << 8);
    const addr = address + i * 2;
    lines.push(formatHex(addr, 8) + ": " + formatHex(opcode) + "  " + disassemble(opcode, addr));
  }
  return lines.join("\n");
}
export class Disassembler {
  constructor(memory) {
    this.memory = memory;
  }
  at(address, count = 16) {
    const lines = [];
    for (let i = 0; i < count; i++) {
      const addr = (address + i * 2) >>> 0;
      const opcode = this.memory.read16(addr);
      lines.push({
        address: addr,
        opcode,
        text: disassemble(opcode, addr),
        formatted: formatHex(addr, 8) + ": " + formatHex(opcode) + "  " + disassemble(opcode, addr),
      });
    }
    return lines;
  }
  format(address, count = 16) {
    return this.at(address, count).map((l) => l.formatted).join("\n");
  }
}
