import { s8, signExtend } from "./util.mjs";
export class AssemblerError extends Error {
  constructor(message, line) {
    super(line ? `line ${line}: ${message}` : message);
    this.line = line;
  }
}
export function parseNumber(text, labels = {}, pc = 0) {
  const raw = String(text).trim();
  if (raw === "$") return pc;
  if (/^-?0x[0-9a-f]+$/i.test(raw)) return parseInt(raw, 16);
  if (/^-?\$[0-9a-f]+$/i.test(raw)) {
    const sign = raw.startsWith("-") ? -1 : 1;
    return sign * parseInt(raw.replace("-", "").slice(1), 16);
  }
  if (/^-?0b[01]+$/i.test(raw)) return parseInt(raw.replace("0b", ""), 2) * (raw.startsWith("-") ? -1 : 1);
  if (/^-?\d+$/.test(raw)) return parseInt(raw, 10);
  if (Object.hasOwn(labels, raw)) return labels[raw];
  const expr = raw.match(/^([A-Za-z_][\w]*)\s*([+-])\s*(.+)$/);
  if (expr && Object.hasOwn(labels, expr[1])) {
    const delta = parseNumber(expr[3], labels, pc);
    return expr[2] === "+" ? labels[expr[1]] + delta : labels[expr[1]] - delta;
  }
  throw new AssemblerError(`unknown value '${text}'`);
}
function parseRegister(text) {
  const match = String(text).trim().toLowerCase().match(/^r(1[0-5]|[0-9])$/);
  if (!match) return null;
  return Number(match[1]);
}
function splitOperands(text) {
  const out = [];
  let depth = 0;
  let current = "";
  for (const ch of text) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) {
      out.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim()) out.push(current.trim());
  return out;
}
function needReg(text, line) {
  const reg = parseRegister(text);
  if (reg === null) throw new AssemblerError(`expected register, got '${text}'`, line);
  return reg;
}
function immValue(text, labels, pc, line) {
  const cleaned = text.trim().replace(/^#/, "");
  try {
    return parseNumber(cleaned, labels, pc);
  } catch (error) {
    throw new AssemblerError(error.message, line);
  }
}
function checkImm8(value, line) {
  if (value < -128 || value > 255) throw new AssemblerError(`immediate out of range ${value}`, line);
  return value & 0xff;
}
function encodeRegReg(base, n, m, low) {
  return (base | (n << 8) | (m << 4) | low) & 0xffff;
}
const REG_REG = {
  "mov": [0x6000, 0x3],
  "add": [0x3000, 0xc],
  "addc": [0x3000, 0xe],
  "addv": [0x3000, 0xf],
  "sub": [0x3000, 0x8],
  "subc": [0x3000, 0xa],
  "subv": [0x3000, 0xb],
  "cmp/eq": [0x3000, 0x0],
  "cmp/hs": [0x3000, 0x2],
  "cmp/ge": [0x3000, 0x3],
  "cmp/hi": [0x3000, 0x6],
  "cmp/gt": [0x3000, 0x7],
  "tst": [0x2000, 0x8],
  "and": [0x2000, 0x9],
  "xor": [0x2000, 0xa],
  "or": [0x2000, 0xb],
  "cmp/str": [0x2000, 0xc],
  "xtrct": [0x2000, 0xd],
  "mulu.w": [0x2000, 0xe],
  "muls.w": [0x2000, 0xf],
  "div1": [0x3000, 0x4],
  "dmulu.l": [0x3000, 0x5],
  "dmuls.l": [0x3000, 0xd],
  "div0s": [0x2000, 0x7],
  "mul.l": [0x0000, 0x7],
  "not": [0x6000, 0x7],
  "neg": [0x6000, 0xb],
  "negc": [0x6000, 0xa],
  "extu.b": [0x6000, 0xc],
  "extu.w": [0x6000, 0xd],
  "exts.b": [0x6000, 0xe],
  "exts.w": [0x6000, 0xf],
  "swap.b": [0x6000, 0x8],
  "swap.w": [0x6000, 0x9],
  "shld": [0x4000, 0xd],
  "shad": [0x4000, 0xc],
};
const SINGLE_REG = {
  "shll": 0x4000,
  "shlr": 0x4001,
  "shal": 0x4020,
  "shar": 0x4021,
  "rotl": 0x4004,
  "rotr": 0x4005,
  "rotcl": 0x4024,
  "rotcr": 0x4025,
  "shll2": 0x4008,
  "shlr2": 0x4009,
  "shll8": 0x4018,
  "shlr8": 0x4019,
  "shll16": 0x4028,
  "shlr16": 0x4029,
  "dt": 0x4010,
  "cmp/pz": 0x4011,
  "cmp/pl": 0x4015,
  "tas.b": 0x401b,
  "jmp": 0x402b,
  "jsr": 0x400b,
  "braf": 0x0023,
  "bsrf": 0x0003,
  "movt": 0x0029,
};
const NO_OPERAND = {
  "nop": 0x0009,
  "rts": 0x000b,
  "rte": 0x002b,
  "sleep": 0x001b,
  "clrt": 0x0008,
  "sett": 0x0018,
  "clrmac": 0x0028,
  "div0u": 0x0019,
};
function parseIndirect(text) {
  const cleaned = text.trim().toLowerCase();
  let match = cleaned.match(/^@-(r\d+)$/);
  if (match) return { mode: "predec", reg: parseRegister(match[1]) };
  match = cleaned.match(/^@(r\d+)\+$/);
  if (match) return { mode: "postinc", reg: parseRegister(match[1]) };
  match = cleaned.match(/^@\(r0,(r\d+)\)$/);
  if (match) return { mode: "r0index", reg: parseRegister(match[1]) };
  match = cleaned.match(/^@\(([^,]+),(r\d+)\)$/);
  if (match) return { mode: "disp", dispText: match[1], reg: parseRegister(match[2]) };
  match = cleaned.match(/^@\(([^,]+),gbr\)$/);
  if (match) return { mode: "gbrdisp", dispText: match[1] };
  match = cleaned.match(/^@\(([^,]+),pc\)$/);
  if (match) return { mode: "pcdisp", dispText: match[1] };
  match = cleaned.match(/^@(r\d+)$/);
  if (match) return { mode: "indirect", reg: parseRegister(match[1]) };
  return null;
}
function encodeMov(mnemonic, operands, labels, pc, line) {
  const sizeSuffix = mnemonic.includes(".") ? mnemonic.split(".")[1] : "";
  const sizeCode = sizeSuffix === "b" ? 0 : sizeSuffix === "w" ? 1 : sizeSuffix === "l" ? 2 : -1;
  const [src, dst] = operands;
  if (operands.length !== 2) throw new AssemblerError("mov needs two operands", line);
  if (src.trim().startsWith("#")) {
    const value = immValue(src, labels, pc, line);
    const rn = needReg(dst, line);
    if (mnemonic !== "mov") throw new AssemblerError("only mov takes immediate", line);
    return 0xe000 | (rn << 8) | checkImm8(value, line);
  }
  const srcInd = parseIndirect(src);
  const dstInd = parseIndirect(dst);
  const srcReg = parseRegister(src);
  const dstReg = parseRegister(dst);
  if (srcReg !== null && dstReg !== null) {
    if (mnemonic !== "mov") throw new AssemblerError("register mov has no size suffix", line);
    return encodeRegReg(0x6000, dstReg, srcReg, 3);
  }
  if (srcReg !== null && dstInd) {
    if (sizeCode < 0) throw new AssemblerError("store needs .b/.w/.l", line);
    if (dstInd.mode === "indirect") return encodeRegReg(0x2000, dstInd.reg, srcReg, sizeCode);
    if (dstInd.mode === "predec") return encodeRegReg(0x2000, dstInd.reg, srcReg, 4 + sizeCode);
    if (dstInd.mode === "r0index") return encodeRegReg(0x0000, dstInd.reg, srcReg, 4 + sizeCode);
    if (dstInd.mode === "disp") {
      const disp = parseNumber(dstInd.dispText, labels, pc);
      if (mnemonic === "mov.l") {
        if (disp % 4 || disp < 0 || disp > 60) throw new AssemblerError("mov.l disp range", line);
        return 0x1000 | (dstInd.reg << 8) | (srcReg << 4) | (disp / 4);
      }
      if (srcReg !== 0) throw new AssemblerError("disp byte/word store uses r0", line);
      if (mnemonic === "mov.b") {
        if (disp < 0 || disp > 15) throw new AssemblerError("mov.b disp range", line);
        return 0x8000 | (dstInd.reg << 4) | disp;
      }
      if (disp % 2 || disp < 0 || disp > 30) throw new AssemblerError("mov.w disp range", line);
      return 0x8100 | (dstInd.reg << 4) | (disp / 2);
    }
    if (dstInd.mode === "gbrdisp") {
      if (srcReg !== 0) throw new AssemblerError("gbr store uses r0", line);
      const disp = parseNumber(dstInd.dispText, labels, pc);
      const unit = sizeCode === 0 ? 1 : sizeCode === 1 ? 2 : 4;
      if (disp % unit || disp < 0 || disp / unit > 255) throw new AssemblerError("gbr disp range", line);
      return 0xc000 | (sizeCode << 8) | (disp / unit);
    }
  }
  if (srcInd && dstReg !== null) {
    if (srcInd.mode === "pcdisp") {
      const target = parseNumber(srcInd.dispText, labels, pc);
      if (mnemonic === "mov.w") {
        const disp = target - (pc + 4);
        if (disp % 2 || disp < 0 || disp > 510) throw new AssemblerError("mov.w pc disp range", line);
        return 0x9000 | (dstReg << 8) | (disp / 2);
      }
      if (mnemonic === "mov.l") {
        const disp = target - ((pc + 4) & ~3);
        if (disp % 4 || disp < 0 || disp > 1020) throw new AssemblerError("mov.l pc disp range", line);
        return 0xd000 | (dstReg << 8) | (disp / 4);
      }
      throw new AssemblerError("pc-relative load needs .w/.l", line);
    }
    if (sizeCode < 0) throw new AssemblerError("load needs .b/.w/.l", line);
    if (srcInd.mode === "indirect") return encodeRegReg(0x6000, dstReg, srcInd.reg, sizeCode);
    if (srcInd.mode === "postinc") return encodeRegReg(0x6000, dstReg, srcInd.reg, 4 + sizeCode);
    if (srcInd.mode === "r0index") return encodeRegReg(0x0000, dstReg, srcInd.reg, 0xc + sizeCode);
    if (srcInd.mode === "disp") {
      const disp = parseNumber(srcInd.dispText, labels, pc);
      if (mnemonic === "mov.l") {
        if (disp % 4 || disp < 0 || disp > 60) throw new AssemblerError("mov.l disp range", line);
        return 0x5000 | (dstReg << 8) | (srcInd.reg << 4) | (disp / 4);
      }
      if (dstReg !== 0) throw new AssemblerError("disp byte/word load uses r0", line);
      if (mnemonic === "mov.b") {
        if (disp < 0 || disp > 15) throw new AssemblerError("mov.b disp range", line);
        return 0x8400 | (srcInd.reg << 4) | disp;
      }
      if (disp % 2 || disp < 0 || disp > 30) throw new AssemblerError("mov.w disp range", line);
      return 0x8500 | (srcInd.reg << 4) | (disp / 2);
    }
    if (srcInd.mode === "gbrdisp") {
      if (dstReg !== 0) throw new AssemblerError("gbr load uses r0", line);
      const disp = parseNumber(srcInd.dispText, labels, pc);
      const unit = sizeCode === 0 ? 1 : sizeCode === 1 ? 2 : 4;
      if (disp % unit || disp < 0 || disp / unit > 255) throw new AssemblerError("gbr disp range", line);
      return 0xc400 | (sizeCode << 8) | (disp / unit);
    }
  }
  throw new AssemblerError(`unsupported mov form '${src}, ${dst}'`, line);
}
function encodeControl(mnemonic, operands, line) {
  const controlRegs = { sr: 0, gbr: 1, vbr: 2, ssr: 3, spc: 4 };
  const systemRegs = { mach: 0, macl: 1, pr: 2 };
  if (mnemonic === "ldc" || mnemonic === "ldc.l") {
    const [src, dst] = operands;
    const which = controlRegs[dst.trim().toLowerCase()];
    if (which === undefined) throw new AssemblerError(`bad control register ${dst}`, line);
    if (mnemonic === "ldc") return 0x400e | (needReg(src, line) << 8) | (which << 4);
    const ind = parseIndirect(src);
    if (!ind || ind.mode !== "postinc") throw new AssemblerError("ldc.l needs @rn+", line);
    return 0x4007 | (ind.reg << 8) | (which << 4);
  }
  if (mnemonic === "stc" || mnemonic === "stc.l") {
    const [src, dst] = operands;
    const which = controlRegs[src.trim().toLowerCase()];
    if (which === undefined) throw new AssemblerError(`bad control register ${src}`, line);
    if (mnemonic === "stc") return 0x0002 | (needReg(dst, line) << 8) | (which << 4);
    const ind = parseIndirect(dst);
    if (!ind || ind.mode !== "predec") throw new AssemblerError("stc.l needs @-rn", line);
    return 0x4003 | (ind.reg << 8) | (which << 4);
  }
  if (mnemonic === "lds" || mnemonic === "lds.l") {
    const [src, dst] = operands;
    const which = systemRegs[dst.trim().toLowerCase()];
    if (which === undefined) throw new AssemblerError(`bad system register ${dst}`, line);
    if (mnemonic === "lds") return 0x400a | (needReg(src, line) << 8) | (which << 4);
    const ind = parseIndirect(src);
    if (!ind || ind.mode !== "postinc") throw new AssemblerError("lds.l needs @rn+", line);
    return 0x4006 | (ind.reg << 8) | (which << 4);
  }
  if (mnemonic === "sts" || mnemonic === "sts.l") {
    const [src, dst] = operands;
    const which = systemRegs[src.trim().toLowerCase()];
    if (which === undefined) throw new AssemblerError(`bad system register ${src}`, line);
    if (mnemonic === "sts") return 0x000a | (needReg(dst, line) << 8) | (which << 4);
    const ind = parseIndirect(dst);
    if (!ind || ind.mode !== "predec") throw new AssemblerError("sts.l needs @-rn", line);
    return 0x4002 | (ind.reg << 8) | (which << 4);
  }
  return null;
}
export function encodeInstruction(mnemonicRaw, operands, labels, pc, line = 0) {
  const mnemonic = mnemonicRaw.toLowerCase();
  if (NO_OPERAND[mnemonic] !== undefined) {
    if (operands.length) throw new AssemblerError(`${mnemonic} takes no operands`, line);
    return NO_OPERAND[mnemonic];
  }
  if (mnemonic === "mov" || mnemonic.startsWith("mov.")) {
    return encodeMov(mnemonic, operands, labels, pc, line);
  }
  const control = encodeControl(mnemonic, operands, line);
  if (control !== null) return control;
  if (REG_REG[mnemonic] && !(operands[0] && operands[0].trim().startsWith("#"))) {
    if (operands.length !== 2) throw new AssemblerError(`${mnemonic} needs two registers`, line);
    const [base, low] = REG_REG[mnemonic];
    const src = needReg(operands[0], line);
    const dst = needReg(operands[1], line);
    return encodeRegReg(base, dst, src, low);
  }
  if (SINGLE_REG[mnemonic] !== undefined) {
    let operand = operands[0] ?? "";
    operand = operand.replace(/^@/, "");
    const reg = needReg(operand, line);
    return SINGLE_REG[mnemonic] | (reg << 8);
  }
  if (mnemonic === "add" && operands[0].trim().startsWith("#")) {
    return 0x7000 | (needReg(operands[1], line) << 8) | checkImm8(immValue(operands[0], labels, pc, line), line);
  }
  if (mnemonic === "cmp/eq" && operands[0].trim().startsWith("#")) {
    if (needReg(operands[1], line) !== 0) throw new AssemblerError("cmp/eq immediate uses r0", line);
    return 0x8800 | checkImm8(immValue(operands[0], labels, pc, line), line);
  }
  if (["tst", "and", "xor", "or"].includes(mnemonic) && operands[0].trim().startsWith("#")) {
    const codes = { tst: 0xc800, and: 0xc900, xor: 0xca00, or: 0xcb00 };
    const byteCodes = { tst: 0xcc00, and: 0xcd00, xor: 0xce00, or: 0xcf00 };
    const value = checkImm8(immValue(operands[0], labels, pc, line), line);
    if (operands[1].trim().toLowerCase() === "@(r0,gbr)") return byteCodes[mnemonic] | value;
    if (needReg(operands[1], line) !== 0) throw new AssemblerError(`${mnemonic} immediate uses r0`, line);
    return codes[mnemonic] | value;
  }
  if (mnemonic === "bra" || mnemonic === "bsr") {
    const target = parseNumber(operands[0], labels, pc);
    const disp = target - (pc + 4);
    if (disp % 2 || disp < -4096 || disp > 4094) throw new AssemblerError("branch out of range", line);
    return (mnemonic === "bra" ? 0xa000 : 0xb000) | ((disp / 2) & 0x0fff);
  }
  if (["bt", "bf", "bt/s", "bf/s"].includes(mnemonic)) {
    const target = parseNumber(operands[0], labels, pc);
    const disp = target - (pc + 4);
    if (disp % 2 || disp < -256 || disp > 254) throw new AssemblerError("conditional branch out of range", line);
    const codes = { bt: 0x8900, bf: 0x8b00, "bt/s": 0x8d00, "bf/s": 0x8f00 };
    return codes[mnemonic] | ((disp / 2) & 0xff);
  }
  if (mnemonic === "trapa") {
    return 0xc300 | checkImm8(immValue(operands[0], labels, pc, line), line);
  }
  if (mnemonic === "mova") {
    const target = parseNumber(operands[0].replace(/^@\(/, "").replace(/,pc\)$/, ""), labels, pc);
    const disp = target - ((pc + 4) & ~3);
    if (disp % 4) throw new AssemblerError("mova alignment", line);
    return 0xc700 | ((disp / 4) & 0xff);
  }
  if (mnemonic === "mac.w" || mnemonic === "mac.l") {
    const src = parseIndirect(operands[0]);
    const dst = parseIndirect(operands[1]);
    if (!src || !dst || src.mode !== "postinc" || dst.mode !== "postinc") {
      throw new AssemblerError("mac needs @rm+, @rn+", line);
    }
    return encodeRegReg(0x0000, dst.reg, src.reg, mnemonic === "mac.w" ? 0xf : 0x0);
  }
  if (mnemonic === "pref" || mnemonic === "ocbi" || mnemonic === "ocbp" || mnemonic === "ocbwb") {
    const ind = parseIndirect(operands[0]);
    if (!ind || ind.mode !== "indirect") throw new AssemblerError(`${mnemonic} needs @rn`, line);
    const codes = { pref: 0x0083, ocbi: 0x0093, ocbp: 0x00a3, ocbwb: 0x00b3 };
    return codes[mnemonic] | (ind.reg << 8);
  }
  throw new AssemblerError(`unknown instruction '${mnemonic}'`, line);
}
function stripComment(line) {
  let inString = false;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') inString = !inString;
    if (!inString && line[i] === ";") return line.slice(0, i);
    if (!inString && line[i] === "/" && line[i + 1] === "/") return line.slice(0, i);
  }
  return line;
}
export function assemble(source, origin = 0) {
  const lines = String(source).split(/\r?\n/);
  const labels = {};
  const items = [];
  let pc = origin >>> 0;
  let maxPc = pc;
  for (let index = 0; index < lines.length; index++) {
    const lineNo = index + 1;
    let text = stripComment(lines[index]).trim();
    if (!text) continue;
    let labelMatch = text.match(/^([A-Za-z_][\w]*):\s*(.*)$/);
    while (labelMatch) {
      const name = labelMatch[1];
      if (Object.hasOwn(labels, name)) throw new AssemblerError(`duplicate label ${name}`, lineNo);
      labels[name] = pc;
      text = labelMatch[2].trim();
      labelMatch = text.match(/^([A-Za-z_][\w]*):\s*(.*)$/);
    }
    if (!text) continue;
    const space = text.search(/\s/);
    const mnemonic = (space < 0 ? text : text.slice(0, space)).toLowerCase();
    const rest = space < 0 ? "" : text.slice(space + 1).trim();
    if (mnemonic === ".org") {
      pc = parseNumber(rest, labels, pc) >>> 0;
      if (pc > maxPc) maxPc = pc;
      items.push({ kind: "org", pc, line: lineNo });
      continue;
    }
    if (mnemonic === ".align") {
      const alignment = parseNumber(rest, labels, pc);
      if (alignment <= 0 || (alignment & (alignment - 1)) !== 0) throw new AssemblerError("align power of two", lineNo);
      const aligned = Math.ceil(pc / alignment) * alignment;
      items.push({ kind: "fill", pc, count: aligned - pc, value: 0, line: lineNo });
      pc = aligned;
      maxPc = Math.max(maxPc, pc);
      continue;
    }
    if (mnemonic === ".byte" || mnemonic === ".word" || mnemonic === ".long" || mnemonic === ".short") {
      const values = splitOperands(rest);
      const size = mnemonic === ".byte" ? 1 : mnemonic === ".long" ? 4 : 2;
      items.push({ kind: "data", pc, values, size, line: lineNo });
      pc += values.length * size;
      maxPc = Math.max(maxPc, pc);
      continue;
    }
    if (mnemonic === ".fill") {
      const parts = splitOperands(rest);
      const count = parseNumber(parts[0], labels, pc);
      const value = parts[1] ? parseNumber(parts[1], labels, pc) : 0;
      items.push({ kind: "fill", pc, count, value, line: lineNo });
      pc += count;
      maxPc = Math.max(maxPc, pc);
      continue;
    }
    if (mnemonic === ".ascii" || mnemonic === ".asciz") {
      const match = rest.match(/^"((?:[^"\\]|\\.)*)"$/);
      if (!match) throw new AssemblerError("ascii needs quoted string", lineNo);
      const decoded = match[1].replace(/\\n/g, "\n").replace(/\\r/g, "\r").replace(/\\t/g, "\t").replace(/\\0/g, "\0").replace(/\\"/g, '"').replace(/\\\\/g, "\\");
      const bytes = [...new TextEncoder().encode(decoded)];
      if (mnemonic === ".asciz") bytes.push(0);
      items.push({ kind: "bytes", pc, bytes, line: lineNo });
      pc += bytes.length;
      maxPc = Math.max(maxPc, pc);
      continue;
    }
    if (mnemonic === ".equ" || mnemonic === ".set") {
      const parts = splitOperands(rest);
      labels[parts[0]] = parseNumber(parts[1], labels, pc);
      continue;
    }
    const operands = rest ? splitOperands(rest) : [];
    items.push({ kind: "instruction", pc, mnemonic, operands, line: lineNo });
    pc += 2;
    maxPc = Math.max(maxPc, pc);
  }
  const size = Math.max(0, maxPc - origin);
  const bytes = new Uint8Array(size);
  const listing = [];
  for (const item of items) {
    const offset = item.pc - origin;
    if (item.kind === "instruction") {
      const opcode = encodeInstruction(item.mnemonic, item.operands, labels, item.pc, item.line);
      bytes[offset] = (opcode >>> 8) & 0xff;
      bytes[offset + 1] = opcode & 0xff;
      listing.push({ address: item.pc, opcode, text: `${item.mnemonic} ${item.operands.join(", ")}`.trim() });
    } else if (item.kind === "data") {
      item.values.forEach((text, i) => {
        const value = parseNumber(text, labels, item.pc + i * item.size);
        const at = offset + i * item.size;
        if (item.size === 1) bytes[at] = value & 0xff;
        else if (item.size === 2) {
          bytes[at] = (value >>> 8) & 0xff;
          bytes[at + 1] = value & 0xff;
        } else {
          bytes[at] = (value >>> 24) & 0xff;
          bytes[at + 1] = (value >>> 16) & 0xff;
          bytes[at + 2] = (value >>> 8) & 0xff;
          bytes[at + 3] = value & 0xff;
        }
      });
    } else if (item.kind === "fill") {
      bytes.fill(item.value & 0xff, offset, offset + item.count);
    } else if (item.kind === "bytes") {
      bytes.set(item.bytes, offset);
    }
  }
  return { bytes, origin, labels, listing, endAddress: maxPc };
}
const SIZE_NAMES = ["b", "w", "l"];
export function disassemble(opcode, pc = 0) {
  const op = opcode & 0xffff;
  const n = (op >>> 8) & 15;
  const m = (op >>> 4) & 15;
  const imm = op & 0xff;
  const top = op >>> 12;
  const exact = {
    0x0009: "nop",
    0x000b: "rts",
    0x002b: "rte",
    0x001b: "sleep",
    0x0008: "clrt",
    0x0018: "sett",
    0x0028: "clrmac",
    0x0019: "div0u",
  };
  if (exact[op]) return exact[op];
  if (top === 0xe) return `mov #${s8(imm)}, r${n}`;
  if (top === 0x7) return `add #${s8(imm)}, r${n}`;
  if (top === 0x9) return `mov.w @(${pc + 4 + imm * 2},pc), r${n}`;
  if (top === 0xd) return `mov.l @(${((pc + 4) & ~3) + imm * 4},pc), r${n}`;
  if (top === 0xa) return `bra ${pc + 4 + signExtend(op & 0xfff, 12) * 2}`;
  if (top === 0xb) return `bsr ${pc + 4 + signExtend(op & 0xfff, 12) * 2}`;
  if (top === 0x1) return `mov.l r${m}, @(${((op & 15) * 4)},r${n})`;
  if (top === 0x5) return `mov.l @(${((op & 15) * 4)},r${m}), r${n}`;
  if (top === 0x8) {
    const kind = n;
    const rn = m;
    if (kind === 0) return `mov.b r0, @(${op & 15},r${rn})`;
    if (kind === 1) return `mov.w r0, @(${(op & 15) * 2},r${rn})`;
    if (kind === 4) return `mov.b @(${op & 15},r${rn}), r0`;
    if (kind === 5) return `mov.w @(${(op & 15) * 2},r${rn}), r0`;
    if (kind === 8) return `cmp/eq #${s8(imm)}, r0`;
    if (kind === 9) return `bt ${pc + 4 + s8(imm) * 2}`;
    if (kind === 0xb) return `bf ${pc + 4 + s8(imm) * 2}`;
    if (kind === 0xd) return `bt/s ${pc + 4 + s8(imm) * 2}`;
    if (kind === 0xf) return `bf/s ${pc + 4 + s8(imm) * 2}`;
  }
  if (top === 0xc) {
    const kind = n;
    if (kind <= 2) return `mov.${SIZE_NAMES[kind]} r0, @(${imm * (1 << kind)},gbr)`;
    if (kind === 3) return `trapa #${imm}`;
    if (kind >= 4 && kind <= 6) return `mov.${SIZE_NAMES[kind - 4]} @(${imm * (1 << (kind - 4))},gbr), r0`;
    if (kind === 7) return `mova @(${((pc + 4) & ~3) + s8(imm) * 4},pc), r0`;
    if (kind === 8) return `tst #${imm}, r0`;
    if (kind === 9) return `and #${imm}, r0`;
    if (kind === 0xa) return `xor #${imm}, r0`;
    if (kind === 0xb) return `or #${imm}, r0`;
    if (kind >= 0xc) return `${["tst.b", "and.b", "xor.b", "or.b"][kind - 12]} #${imm}, @(r0,gbr)`;
  }
  if (top === 0x2) {
    const low = op & 15;
    if (low <= 2) return `mov.${SIZE_NAMES[low]} r${m}, @r${n}`;
    if (low >= 4 && low <= 6) return `mov.${SIZE_NAMES[low - 4]} r${m}, @-r${n}`;
    const names = { 7: "div0s", 8: "tst", 9: "and", 10: "xor", 11: "or", 12: "cmp/str", 13: "xtrct", 14: "mulu.w", 15: "muls.w" };
    if (names[low]) return `${names[low]} r${m}, r${n}`;
  }
  if (top === 0x3) {
    const names = { 0: "cmp/eq", 2: "cmp/hs", 3: "cmp/ge", 4: "div1", 5: "dmulu.l", 6: "cmp/hi", 7: "cmp/gt", 8: "sub", 10: "subc", 11: "subv", 12: "add", 13: "dmuls.l", 14: "addc", 15: "addv" };
    const name = names[op & 15];
    if (name) return `${name} r${m}, r${n}`;
  }
  if (top === 0x6) {
    const low = op & 15;
    if (low <= 2) return `mov.${SIZE_NAMES[low]} @r${m}, r${n}`;
    if (low === 3) return `mov r${m}, r${n}`;
    if (low >= 4 && low <= 6) return `mov.${SIZE_NAMES[low - 4]} @r${m}+, r${n}`;
    const names = { 7: "not", 8: "swap.b", 9: "swap.w", 10: "negc", 11: "neg", 12: "extu.b", 13: "extu.w", 14: "exts.b", 15: "exts.w" };
    if (names[low]) return `${names[low]} r${m}, r${n}`;
  }
  if (top === 0x4) {
    const low = op & 0xff;
    const singles = {
      0x00: "shll", 0x01: "shlr", 0x20: "shal", 0x21: "shar", 0x04: "rotl", 0x05: "rotr",
      0x24: "rotcl", 0x25: "rotcr", 0x08: "shll2", 0x09: "shlr2", 0x18: "shll8", 0x19: "shlr8",
      0x28: "shll16", 0x29: "shlr16", 0x10: "dt", 0x11: "cmp/pz", 0x15: "cmp/pl", 0x1b: "tas.b",
    };
    if (singles[low]) return `${singles[low]} r${n}`;
    if (low === 0x0b) return `jsr @r${n}`;
    if (low === 0x2b) return `jmp @r${n}`;
    if ((op & 15) === 0xc) return `shad r${m}, r${n}`;
    if ((op & 15) === 0xd) return `shld r${m}, r${n}`;
    const control = ["sr", "gbr", "vbr", "ssr", "spc"];
    const system = ["mach", "macl", "pr"];
    if ((op & 15) === 0xe && control[m]) return `ldc r${n}, ${control[m]}`;
    if ((op & 15) === 0x7 && control[m]) return `ldc.l @r${n}+, ${control[m]}`;
    if ((op & 15) === 0x3 && control[m]) return `stc.l ${control[m]}, @-r${n}`;
    if ((op & 15) === 0xa && system[m]) return `lds r${n}, ${system[m]}`;
    if ((op & 15) === 0x6 && system[m]) return `lds.l @r${n}+, ${system[m]}`;
    if ((op & 15) === 0x2 && system[m]) return `sts.l ${system[m]}, @-r${n}`;
  }
  if (top === 0x0) {
    const low = op & 15;
    if ((op & 0xf0ff) === 0x0003) return `bsrf r${n}`;
    if ((op & 0xf0ff) === 0x0023) return `braf r${n}`;
    if ((op & 0xf0ff) === 0x0029) return `movt r${n}`;
    const control = ["sr", "gbr", "vbr", "ssr", "spc"];
    const system = ["mach", "macl", "pr"];
    if (low === 2 && control[m]) return `stc ${control[m]}, r${n}`;
    if (low === 0xa && system[m]) return `sts ${system[m]}, r${n}`;
    if (low === 0) return `mac.l @r${m}+, @r${n}+`;
    if (low === 0xf) return `mac.w @r${m}+, @r${n}+`;
    if (low === 7) return `mul.l r${m}, r${n}`;
    if (low >= 4 && low <= 6) return `mov.${SIZE_NAMES[low - 4]} r${m}, @(r0,r${n})`;
    if (low >= 0xc && low <= 0xe) return `mov.${SIZE_NAMES[low - 12]} @(r0,r${m}), r${n}`;
    const cache = { 0x83: "pref", 0x93: "ocbi", 0xa3: "ocbp", 0xb3: "ocbwb", 0xc3: "movca.l r0," };
    if (cache[op & 0xff]) return `${cache[op & 0xff]} @r${n}`;
  }
  return `.word 0x${op.toString(16).padStart(4, "0")}`;
}
export function disassembleBytes(bytes, origin = 0, count = null) {
  const total = count ?? Math.floor(bytes.length / 2);
  const out = [];
  for (let i = 0; i < total; i++) {
    const offset = i * 2;
    if (offset + 1 >= bytes.length) break;
    const opcode = (bytes[offset] << 8) | bytes[offset + 1];
    const address = origin + offset;
    out.push({ address, opcode, text: disassemble(opcode, address) });
  }
  return out;
}
export function formatListing(entries) {
  return entries.map((entry) => {
    const addr = entry.address.toString(16).padStart(8, "0");
    const op = entry.opcode.toString(16).padStart(4, "0");
    return `${addr}: ${op}  ${entry.text}`;
  }).join("\n");
}
