export const CONDITION_NAMES = [
  "eq", "ne", "cs", "cc", "mi", "pl", "vs", "vc",
  "hi", "ls", "ge", "lt", "gt", "le", "al", "nv",
];
export function parseRegister(text) {
  const token = String(text).trim().toLowerCase();
  if (token === "sp") return 13;
  if (token === "lr") return 14;
  if (token === "pc") return 15;
  if (token === "sl") return 10;
  if (token === "fp") return 11;
  if (token === "ip") return 12;
  const match = token.match(/^r(\d+)$/);
  if (!match) return null;
  const value = Number(match[1]);
  if (value < 0 || value > 15) return null;
  return value;
}
export function registerName(index) {
  if (index === 13) return "sp";
  if (index === 14) return "lr";
  if (index === 15) return "pc";
  return "r" + index;
}
export function parseImmediate(text, labels = null) {
  let token = String(text).trim();
  if (token.startsWith("#")) token = token.slice(1).trim();
  if (token.startsWith("=")) token = token.slice(1).trim();
  if (labels && Object.prototype.hasOwnProperty.call(labels, token)) {
    return labels[token];
  }
  let sign = 1;
  if (token.startsWith("-")) {
    sign = -1;
    token = token.slice(1);
  } else if (token.startsWith("+")) {
    token = token.slice(1);
  }
  let value;
  if (/^0x[0-9a-fA-F]+$/.test(token)) value = parseInt(token, 16);
  else if (/^0b[01]+$/.test(token)) value = parseInt(token.slice(2), 2);
  else if (/^\d+$/.test(token)) value = parseInt(token, 10);
  else return null;
  return sign * value;
}
export function splitOperands(text) {
  const result = [];
  let current = "";
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "[" || ch === "{" || ch === "(") depth++;
    if (ch === "]" || ch === "}" || ch === ")") depth--;
    if (ch === "," && depth === 0) {
      result.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim().length > 0) result.push(current.trim());
  return result;
}
export function parseRegisterList(text) {
  let inner = String(text).trim();
  if (inner.startsWith("{")) inner = inner.slice(1);
  if (inner.endsWith("}")) inner = inner.slice(0, -1);
  if (inner.trim() === "") return [];
  const parts = inner.split(",");
  const registers = [];
  for (const part of parts) {
    const trimmed = part.trim();
    const range = trimmed.match(/^(.+)-(.+)$/);
    if (range && parseRegister(range[1]) !== null && parseRegister(range[2]) !== null) {
      const start = parseRegister(range[1]);
      const end = parseRegister(range[2]);
      for (let i = start; i <= end; i++) registers.push(i);
    } else {
      const reg = parseRegister(trimmed);
      if (reg === null) throw new Error("bad register in list: " + trimmed);
      registers.push(reg);
    }
  }
  return registers;
}
function stripComment(line) {
  let result = line;
  const semicolon = result.indexOf(";");
  if (semicolon >= 0) result = result.slice(0, semicolon);
  const slash = result.indexOf("//");
  if (slash >= 0) result = result.slice(0, slash);
  const at = result.indexOf("@");
  if (at >= 0 && !result.trim().startsWith("@")) {
    result = result.slice(0, at);
  }
  return result.trim();
}
function collectLabels(lines, baseAddress, instructionSize) {
  const labels = {};
  let address = baseAddress;
  const cleaned = [];
  for (const rawLine of lines) {
    let line = stripComment(rawLine);
    if (!line) continue;
    let labelMatch = line.match(/^([A-Za-z_][A-Za-z0-9_]*):\s*(.*)$/);
    while (labelMatch) {
      labels[labelMatch[1]] = address;
      line = labelMatch[2].trim();
      labelMatch = line.match(/^([A-Za-z_][A-Za-z0-9_]*):\s*(.*)$/);
    }
    if (!line) continue;
    cleaned.push({ line, address });
    const mnemonic = line.split(/\s+/)[0].toLowerCase();
    if (mnemonic === ".word") {
      address += 4 * splitOperands(line.slice(5)).length;
    } else if (mnemonic === ".hword" || mnemonic === ".short") {
      address += 2 * splitOperands(line.slice(mnemonic.length)).length;
    } else if (mnemonic === ".byte") {
      address += splitOperands(line.slice(5)).length;
    } else if (mnemonic === "bl" && instructionSize === 2) {
      address += 4;
    } else {
      address += instructionSize;
    }
  }
  return { labels, cleaned };
}
export function encodeThumbShift(opcode, rd, rs, amount) {
  return ((opcode << 11) | ((amount & 31) << 6) | (rs << 3) | rd) & 0xffff;
}
export function assembleThumb(source, baseAddress = 0x08000000) {
  const lines = Array.isArray(source) ? source : String(source).split(/\r?\n/);
  const collected = collectLabels(lines, baseAddress, 2);
  const labels = collected.labels;
  const output = [];
  const emit16 = (value) => {
    output.push(value & 0xff);
    output.push((value >> 8) & 0xff);
  };
  for (const item of collected.cleaned) {
    const line = item.line;
    const address = item.address;
    const spaceIndex = line.search(/\s/);
    const mnemonicRaw = spaceIndex < 0 ? line : line.slice(0, spaceIndex);
    const operandText = spaceIndex < 0 ? "" : line.slice(spaceIndex).trim();
    const mnemonic = mnemonicRaw.toLowerCase();
    const operands = operandText ? splitOperands(operandText) : [];
    if (mnemonic === ".hword" || mnemonic === ".short") {
      for (const operand of operands) emit16(parseImmediate(operand, labels) & 0xffff);
      continue;
    }
    if (mnemonic === ".byte") {
      for (const operand of operands) output.push(parseImmediate(operand, labels) & 0xff);
      continue;
    }
    if (mnemonic === ".word") {
      for (const operand of operands) {
        const value = parseImmediate(operand, labels) >>> 0;
        output.push(value & 0xff);
        output.push((value >> 8) & 0xff);
        output.push((value >> 16) & 0xff);
        output.push((value >> 24) & 0xff);
      }
      continue;
    }
    if (mnemonic === "nop") {
      emit16(0x46c0);
      continue;
    }
    if (mnemonic === "lsl" || mnemonic === "lsr" || mnemonic === "asr") {
      const rd = parseRegister(operands[0]);
      const rs = parseRegister(operands[1]);
      const third = operands[2];
      const regThird = parseRegister(third);
      if (regThird !== null && rd < 8 && rs < 8) {
        const opcodeMap = { lsl: 2, lsr: 3, asr: 4 };
        emit16(0x4000 | (opcodeMap[mnemonic] << 6) | (regThird << 3) | rd);
      } else {
        const amount = parseImmediate(third, labels) & 31;
        const opcodeMap = { lsl: 0, lsr: 1, asr: 2 };
        emit16(encodeThumbShift(opcodeMap[mnemonic], rd, rs, amount));
      }
      continue;
    }
    if (mnemonic === "mov" || mnemonic === "movs") {
      const rd = parseRegister(operands[0]);
      const sourceReg = parseRegister(operands[1]);
      if (sourceReg !== null) {
        if (rd < 8 && sourceReg < 8) {
          emit16(encodeThumbShift(0, rd, sourceReg, 0));
        } else {
          const h1 = rd >= 8 ? 1 : 0;
          const h2 = sourceReg >= 8 ? 1 : 0;
          emit16(0x4600 | (h1 << 7) | (h2 << 6) | ((sourceReg & 7) << 3) | (rd & 7));
        }
      } else {
        const imm = parseImmediate(operands[1], labels);
        if (imm < 0 || imm > 255) throw new Error("mov immediate out of range: " + line);
        emit16(0x2000 | (rd << 8) | imm);
      }
      continue;
    }
    if (mnemonic === "cmp") {
      const rd = parseRegister(operands[0]);
      const sourceReg = parseRegister(operands[1]);
      if (sourceReg !== null) {
        if (rd < 8 && sourceReg < 8) {
          emit16(0x4280 | (sourceReg << 3) | rd);
        } else {
          const h1 = rd >= 8 ? 1 : 0;
          const h2 = sourceReg >= 8 ? 1 : 0;
          emit16(0x4500 | (h1 << 7) | (h2 << 6) | ((sourceReg & 7) << 3) | (rd & 7));
        }
      } else {
        const imm = parseImmediate(operands[1], labels) & 0xff;
        emit16(0x2800 | (rd << 8) | imm);
      }
      continue;
    }
    if (mnemonic === "add" || mnemonic === "adds" || mnemonic === "sub" || mnemonic === "subs") {
      const isSub = mnemonic.startsWith("sub");
      if (operands.length === 2) {
        const rd = parseRegister(operands[0]);
        const sourceReg = parseRegister(operands[1]);
        if (sourceReg !== null && (rd >= 8 || sourceReg >= 8)) {
          if (isSub) throw new Error("hi-reg sub not encodable: " + line);
          const h1 = rd >= 8 ? 1 : 0;
          const h2 = sourceReg >= 8 ? 1 : 0;
          emit16(0x4400 | (h1 << 7) | (h2 << 6) | ((sourceReg & 7) << 3) | (rd & 7));
        } else if (sourceReg !== null) {
          emit16(0x1800 | ((isSub ? 1 : 0) << 9) | (sourceReg << 6) | (rd << 3) | rd);
        } else {
          const imm = parseImmediate(operands[1], labels);
          if (rd === 13) {
            const scaled = Math.abs(imm) / 4;
            emit16(0xb000 | ((imm < 0 ? 1 : 0) << 7) | (scaled & 0x7f));
          } else {
            emit16((isSub ? 0x3800 : 0x3000) | (rd << 8) | (imm & 0xff));
          }
        }
        continue;
      }
      const rd = parseRegister(operands[0]);
      const rs = parseRegister(operands[1]);
      const third = operands[2];
      const thirdReg = parseRegister(third);
      if (thirdReg !== null) {
        emit16(0x1800 | ((isSub ? 1 : 0) << 9) | (thirdReg << 6) | (rs << 3) | rd);
      } else {
        const imm = parseImmediate(third, labels);
        if (rs === 13 || rs === 15) {
          const opcode = rs === 13 ? 0xa800 : 0xa000;
          emit16(opcode | (rd << 8) | ((imm / 4) & 0xff));
        } else if (imm >= 0 && imm <= 7) {
          emit16(0x1c00 | ((isSub ? 1 : 0) << 9) | ((imm & 7) << 6) | (rs << 3) | rd);
        } else {
          throw new Error("add/sub immediate out of range: " + line);
        }
      }
      continue;
    }
    const aluMap = {
      and: 0, eor: 1, adc: 5, sbc: 6, tst: 8, neg: 9,
      cmn: 11, orr: 12, mul: 13, bic: 14, mvn: 15, ror: 7,
    };
    if (Object.prototype.hasOwnProperty.call(aluMap, mnemonic)) {
      const rd = parseRegister(operands[0]);
      const rs = parseRegister(operands[operands.length - 1]);
      emit16(0x4000 | (aluMap[mnemonic] << 6) | (rs << 3) | rd);
      continue;
    }
    if (mnemonic === "ldr" || mnemonic === "str" || mnemonic === "ldrb" || mnemonic === "strb" || mnemonic === "ldrh" || mnemonic === "strh") {
      emit16(encodeThumbLoadStore(mnemonic, operands, labels));
      continue;
    }
    if (mnemonic === "push") {
      const regs = parseRegisterList(operands.join(","));
      let list = 0;
      let includeLr = 0;
      for (const reg of regs) {
        if (reg === 14) includeLr = 1;
        else if (reg < 8) list |= 1 << reg;
        else throw new Error("push only r0-r7, lr: " + line);
      }
      emit16(0xb400 | (includeLr << 8) | list);
      continue;
    }
    if (mnemonic === "pop") {
      const regs = parseRegisterList(operands.join(","));
      let list = 0;
      let includePc = 0;
      for (const reg of regs) {
        if (reg === 15) includePc = 1;
        else if (reg < 8) list |= 1 << reg;
        else throw new Error("pop only r0-r7, pc: " + line);
      }
      emit16(0xbc00 | (includePc << 8) | list);
      continue;
    }
    if (mnemonic === "stmia" || mnemonic === "ldmia") {
      const rbText = operands[0].replace("!", "");
      const rb = parseRegister(rbText);
      const regs = parseRegisterList(operands.slice(1).join(","));
      let list = 0;
      for (const reg of regs) list |= 1 << reg;
      emit16((mnemonic === "ldmia" ? 0xc800 : 0xc000) | (rb << 8) | list);
      continue;
    }
    if (mnemonic === "swi" || mnemonic === "svc") {
      const imm = parseImmediate(operands[0], labels) & 0xff;
      emit16(0xdf00 | imm);
      continue;
    }
    if (mnemonic === "bkpt") {
      const imm = parseImmediate(operands[0] || "#0", labels) & 0xff;
      emit16(0xbe00 | imm);
      continue;
    }
    if (mnemonic === "bx" || mnemonic === "blx") {
      const rs = parseRegister(operands[0]);
      const h2 = rs >= 8 ? 1 : 0;
      const opcode = mnemonic === "bx" ? 0x4700 : 0x4780;
      emit16(opcode | (h2 << 6) | ((rs & 7) << 3));
      continue;
    }
    if (mnemonic === "bl") {
      const target = parseImmediate(operands[0], labels);
      const offset = target - (address + 4);
      const first = 0xf000 | ((offset >> 12) & 0x7ff);
      const second = 0xf800 | ((offset >> 1) & 0x7ff);
      emit16(first);
      emit16(second);
      continue;
    }
    if (mnemonic === "b") {
      const target = parseImmediate(operands[0], labels);
      const offset = target - (address + 4);
      if (offset >= -2048 && offset <= 2046) {
        emit16(0xe000 | ((offset >> 1) & 0x7ff));
      } else {
        throw new Error("branch out of range: " + line);
      }
      continue;
    }
    if (/^b(eq|ne|cs|cc|mi|pl|vs|vc|hi|ls|ge|lt|gt|le)$/.test(mnemonic)) {
      const condName = mnemonic.slice(1);
      const cond = CONDITION_NAMES.indexOf(condName);
      const target = parseImmediate(operands[0], labels);
      const offset = target - (address + 4);
      if (offset < -256 || offset > 254) throw new Error("conditional branch out of range: " + line);
      emit16(0xd000 | (cond << 8) | ((offset >> 1) & 0xff));
      continue;
    }
    if (mnemonic === "sxth" || mnemonic === "sxtb" || mnemonic === "uxth" || mnemonic === "uxtb") {
      const rd = parseRegister(operands[0]);
      const rs = parseRegister(operands[1]);
      const opcodeMap = { sxth: 0, sxtb: 1, uxth: 2, uxtb: 3 };
      emit16(0xb200 | (opcodeMap[mnemonic] << 6) | (rs << 3) | rd);
      continue;
    }
    throw new Error("unknown thumb mnemonic: " + line);
  }
  return { bytes: Uint8Array.from(output), labels };
}
function encodeThumbLoadStore(mnemonic, operands, labels) {
  const rd = parseRegister(operands[0]);
  const addressText = operands.slice(1).join(",").trim();
  if (addressText.startsWith("=")) {
    throw new Error("literal pool loads not supported by assembler");
  }
  const inner = addressText.replace(/^\[/, "").replace(/\]$/, "");
  const parts = splitOperands(inner);
  const rb = parseRegister(parts[0]);
  if (rb === 15 && mnemonic === "ldr") {
    const imm = parts[1] ? parseImmediate(parts[1], labels) : 0;
    return 0x4800 | (rd << 8) | ((imm / 4) & 0xff);
  }
  if (rb === 13 && (mnemonic === "ldr" || mnemonic === "str")) {
    const imm = parts[1] ? parseImmediate(parts[1], labels) : 0;
    const opcode = mnemonic === "ldr" ? 0x9800 : 0x9000;
    return opcode | (rd << 8) | ((imm / 4) & 0xff);
  }
  if (parts.length === 1) {
    if (mnemonic === "str") return 0x6000 | (rb << 3) | rd;
    if (mnemonic === "ldr") return 0x6800 | (rb << 3) | rd;
    if (mnemonic === "strb") return 0x7000 | (rb << 3) | rd;
    if (mnemonic === "ldrb") return 0x7800 | (rb << 3) | rd;
    if (mnemonic === "strh") return 0x8000 | (rb << 3) | rd;
    if (mnemonic === "ldrh") return 0x8800 | (rb << 3) | rd;
  }
  const offsetReg = parseRegister(parts[1]);
  if (offsetReg !== null) {
    const opcodeMap = { str: 0, strh: 1, strb: 2, ldr: 4, ldrh: 5, ldrb: 6 };
    return 0x5000 | (opcodeMap[mnemonic] << 9) | (offsetReg << 6) | (rb << 3) | rd;
  }
  const imm = parseImmediate(parts[1], labels);
  if (mnemonic === "str") return 0x6000 | (((imm / 4) & 31) << 6) | (rb << 3) | rd;
  if (mnemonic === "ldr") return 0x6800 | (((imm / 4) & 31) << 6) | (rb << 3) | rd;
  if (mnemonic === "strb") return 0x7000 | ((imm & 31) << 6) | (rb << 3) | rd;
  if (mnemonic === "ldrb") return 0x7800 | ((imm & 31) << 6) | (rb << 3) | rd;
  if (mnemonic === "strh") return 0x8000 | (((imm / 2) & 31) << 6) | (rb << 3) | rd;
  if (mnemonic === "ldrh") return 0x8800 | (((imm / 2) & 31) << 6) | (rb << 3) | rd;
  throw new Error("cannot encode load/store: " + mnemonic);
}
export function encodeArmImmediate(value) {
  const imm = value >>> 0;
  for (let rotate = 0; rotate < 16; rotate++) {
    const shift = rotate * 2;
    const rotated = shift === 0 ? imm : ((imm << shift) | (imm >>> (32 - shift))) >>> 0;
    if (rotated <= 0xff) {
      return { imm8: rotated, rotate };
    }
  }
  return null;
}
export function assembleArm(source, baseAddress = 0x08000000) {
  const lines = Array.isArray(source) ? source : String(source).split(/\r?\n/);
  const collected = collectLabels(lines, baseAddress, 4);
  const labels = collected.labels;
  const output = [];
  const emit32 = (value) => {
    const word = value >>> 0;
    output.push(word & 0xff);
    output.push((word >> 8) & 0xff);
    output.push((word >> 16) & 0xff);
    output.push((word >> 24) & 0xff);
  };
  for (const item of collected.cleaned) {
    const line = item.line;
    const address = item.address;
    const spaceIndex = line.search(/\s/);
    const mnemonicRaw = spaceIndex < 0 ? line : line.slice(0, spaceIndex);
    const operandText = spaceIndex < 0 ? "" : line.slice(spaceIndex).trim();
    let mnemonic = mnemonicRaw.toLowerCase();
    const operands = operandText ? splitOperands(operandText) : [];
    if (mnemonic === ".word") {
      for (const operand of operands) emit32(parseImmediate(operand, labels));
      continue;
    }
    if (mnemonic === ".hword" || mnemonic === ".short") {
      for (const operand of operands) {
        const value = parseImmediate(operand, labels);
        output.push(value & 0xff);
        output.push((value >> 8) & 0xff);
      }
      continue;
    }
    if (mnemonic === ".byte") {
      for (const operand of operands) output.push(parseImmediate(operand, labels) & 0xff);
      continue;
    }
    let cond = 14;
    for (let i = 0; i < 14; i++) {
      const suffix = CONDITION_NAMES[i];
      if (mnemonic.length > suffix.length && mnemonic.endsWith(suffix)) {
        const base = mnemonic.slice(0, -suffix.length);
        const known = ["b", "bl", "mov", "add", "sub", "cmp", "ldr", "str", "bx", "swi", "and", "orr", "eor", "mul"];
        if (known.includes(base)) {
          cond = i;
          mnemonic = base;
          break;
        }
      }
    }
    if (mnemonic === "nop") {
      emit32((cond << 28) | 0x01a00000);
      continue;
    }
    if (mnemonic === "b" || mnemonic === "bl") {
      const target = parseImmediate(operands[0], labels);
      const offset = target - (address + 8);
      const link = mnemonic === "bl" ? 1 : 0;
      emit32((cond << 28) | 0x0a000000 | (link << 24) | ((offset >> 2) & 0x00ffffff));
      continue;
    }
    if (mnemonic === "bx" || mnemonic === "blx") {
      const rm = parseRegister(operands[0]);
      const base = mnemonic === "bx" ? 0x012fff10 : 0x012fff30;
      emit32((cond << 28) | base | rm);
      continue;
    }
    if (mnemonic === "swi" || mnemonic === "svc") {
      const imm = parseImmediate(operands[0], labels) & 0xff;
      emit32((cond << 28) | 0x0f000000 | (imm << 16));
      continue;
    }
    if (mnemonic === "mrs") {
      const rd = parseRegister(operands[0]);
      const useSpsr = operands[1].toLowerCase() === "spsr" ? 1 : 0;
      emit32((cond << 28) | 0x010f0000 | (useSpsr << 22) | (rd << 12));
      continue;
    }
    if (mnemonic === "msr") {
      const dest = operands[0].toLowerCase();
      const useSpsr = dest.startsWith("spsr") ? 1 : 0;
      let fieldMask = 0x8;
      if (dest.includes("_c")) fieldMask |= 1;
      if (dest.includes("_x")) fieldMask |= 2;
      if (dest.includes("_s")) fieldMask |= 4;
      if (dest.includes("_f")) fieldMask |= 8;
      const sourceReg = parseRegister(operands[1]);
      if (sourceReg !== null) {
        emit32((cond << 28) | 0x01200000 | (useSpsr << 22) | (fieldMask << 16) | 0xf000 | sourceReg);
      } else {
        const imm = parseImmediate(operands[1], labels) >>> 0;
        const encoded = encodeArmImmediate(imm);
        if (!encoded) throw new Error("msr immediate not encodable: " + line);
        emit32((cond << 28) | 0x03200000 | (useSpsr << 22) | (fieldMask << 16) | 0xf000 | (encoded.rotate << 8) | encoded.imm8);
      }
      continue;
    }
    if (mnemonic === "mul" || mnemonic === "mla") {
      const rd = parseRegister(operands[0]);
      const rm = parseRegister(operands[1]);
      const rs = parseRegister(operands[2]);
      const rn = mnemonic === "mla" ? parseRegister(operands[3]) : 0;
      const accumulate = mnemonic === "mla" ? 1 : 0;
      emit32((cond << 28) | (accumulate << 21) | (rd << 16) | (rn << 12) | (rs << 8) | 0x90 | rm);
      continue;
    }
    if (["umull", "umlal", "smull", "smlal"].includes(mnemonic)) {
      const rdLo = parseRegister(operands[0]);
      const rdHi = parseRegister(operands[1]);
      const rm = parseRegister(operands[2]);
      const rs = parseRegister(operands[3]);
      const signed = mnemonic.startsWith("s") ? 1 : 0;
      const accumulate = mnemonic.endsWith("lal") ? 1 : 0;
      emit32((cond << 28) | 0x00800090 | (signed << 22) | (accumulate << 21) | (rdHi << 16) | (rdLo << 12) | (rs << 8) | rm);
      continue;
    }
    if (mnemonic === "swp" || mnemonic === "swpb") {
      const rd = parseRegister(operands[0]);
      const rm = parseRegister(operands[1]);
      const rn = parseRegister(operands[2].replace(/[\[\]]/g, ""));
      const isByte = mnemonic === "swpb" ? 1 : 0;
      emit32((cond << 28) | 0x01000090 | (isByte << 22) | (rn << 16) | (rd << 12) | rm);
      continue;
    }
    const dataMap = {
      and: 0, eor: 1, sub: 2, rsb: 3, add: 4, adc: 5, sbc: 6, rsc: 7,
      tst: 8, teq: 9, cmp: 10, cmn: 11, orr: 12, mov: 13, bic: 14, mvn: 15,
    };
    let setFlags = 0;
    let dataMnemonic = mnemonic;
    if (mnemonic.endsWith("s") && dataMap[mnemonic.slice(0, -1)] !== undefined) {
      dataMnemonic = mnemonic.slice(0, -1);
      setFlags = 1;
    }
    if (dataMap[dataMnemonic] !== undefined) {
      emit32(encodeArmDataProcessing(cond, dataMap[dataMnemonic], setFlags, operands, labels, line));
      continue;
    }
    if (["ldr", "str", "ldrb", "strb", "ldrh", "strh"].includes(mnemonic)) {
      emit32(encodeArmLoadStore(cond, mnemonic, operands, labels, line));
      continue;
    }
    if (/^(ldm|stm)(ia|ib|da|db|fd|ed|fa|ea)$/.test(mnemonic)) {
      emit32(encodeArmBlock(cond, mnemonic, operands, line));
      continue;
    }
    if (mnemonic === "push") {
      const regs = parseRegisterList(operands.join(","));
      let list = 0;
      for (const reg of regs) list |= 1 << reg;
      emit32((cond << 28) | 0x092d0000 | list);
      continue;
    }
    if (mnemonic === "pop") {
      const regs = parseRegisterList(operands.join(","));
      let list = 0;
      for (const reg of regs) list |= 1 << reg;
      emit32((cond << 28) | 0x08bd0000 | list);
      continue;
    }
    if (mnemonic === "clz") {
      const rd = parseRegister(operands[0]);
      const rm = parseRegister(operands[1]);
      emit32((cond << 28) | 0x016f0f10 | (rd << 12) | rm);
      continue;
    }
    throw new Error("unknown arm mnemonic: " + line);
  }
  return { bytes: Uint8Array.from(output), labels };
}
function encodeArmDataProcessing(cond, opcode, setFlags, operands, labels, line) {
  const isTest = opcode >= 8 && opcode <= 11;
  const isMove = opcode === 13 || opcode === 15;
  let rd = 0;
  let rn = 0;
  let operand2Text;
  let shiftText = null;
  if (isTest) {
    rn = parseRegister(operands[0]);
    operand2Text = operands[1];
    shiftText = operands[2] || null;
    setFlags = 1;
  } else if (isMove) {
    rd = parseRegister(operands[0]);
    operand2Text = operands[1];
    shiftText = operands[2] || null;
  } else {
    rd = parseRegister(operands[0]);
    if (operands.length === 2) {
      rn = rd;
      operand2Text = operands[1];
    } else {
      rn = parseRegister(operands[1]);
      operand2Text = operands[2];
      shiftText = operands[3] || null;
    }
  }
  const sourceReg = parseRegister(operand2Text);
  let base = (cond << 28) | (opcode << 21) | (setFlags << 20) | (rn << 16) | (rd << 12);
  if (sourceReg === null) {
    const imm = parseImmediate(operand2Text, labels) >>> 0;
    const encoded = encodeArmImmediate(imm);
    if (!encoded) throw new Error("immediate not encodable: " + line);
    base |= 1 << 25;
    base |= encoded.rotate << 8;
    base |= encoded.imm8;
    return base >>> 0;
  }
  base |= sourceReg;
  if (shiftText) {
    const shiftParts = shiftText.trim().split(/\s+/);
    const shiftName = shiftParts[0].toLowerCase();
    const shiftMap = { lsl: 0, lsr: 1, asr: 2, ror: 3 };
    const shiftType = shiftMap[shiftName];
    if (shiftType === undefined) throw new Error("bad shift: " + line);
    base |= shiftType << 5;
    const amountReg = parseRegister(shiftParts[1]);
    if (amountReg !== null) {
      base |= 1 << 4;
      base |= amountReg << 8;
    } else {
      const amount = parseImmediate(shiftParts[1], labels) & 31;
      base |= amount << 7;
    }
  }
  return base >>> 0;
}
function encodeArmLoadStore(cond, mnemonic, operands, labels, line) {
  const rd = parseRegister(operands[0]);
  const addressText = operands.slice(1).join(",").trim();
  const writeback = addressText.endsWith("!");
  const cleaned = addressText.replace(/!$/, "");
  const inner = cleaned.replace(/^\[/, "").replace(/\]$/, "");
  const parts = splitOperands(inner);
  const rn = parseRegister(parts[0]);
  const isLoad = mnemonic.startsWith("ldr");
  const isByte = mnemonic.endsWith("b");
  const isHalf = mnemonic.endsWith("h");
  let offset = 0;
  let offsetReg = null;
  let up = 1;
  if (parts[1]) {
    const trimmed = parts[1].trim();
    offsetReg = parseRegister(trimmed.replace(/^-/, ""));
    if (trimmed.startsWith("-")) up = 0;
    if (offsetReg === null) {
      offset = parseImmediate(trimmed, labels);
      if (offset < 0) {
        up = 0;
        offset = -offset;
      }
    }
  }
  if (isHalf) {
    let word = (cond << 28) | (1 << 24) | (up << 23) | (1 << 22) | ((writeback ? 1 : 0) << 21) | ((isLoad ? 1 : 0) << 20);
    word |= rn << 16;
    word |= rd << 12;
    word |= ((offset >> 4) & 15) << 8;
    word |= 0xb0;
    word |= offset & 15;
    return word >>> 0;
  }
  let word = (cond << 28) | 0x04000000 | (1 << 24) | (up << 23) | ((isByte ? 1 : 0) << 22);
  word |= (writeback ? 1 : 0) << 21;
  word |= (isLoad ? 1 : 0) << 20;
  word |= rn << 16;
  word |= rd << 12;
  if (offsetReg !== null) {
    word |= 1 << 25;
    word |= offsetReg;
    if (parts[2]) {
      const shiftParts = parts[2].trim().split(/\s+/);
      const shiftMap = { lsl: 0, lsr: 1, asr: 2, ror: 3 };
      word |= shiftMap[shiftParts[0].toLowerCase()] << 5;
      word |= (parseImmediate(shiftParts[1], labels) & 31) << 7;
    }
  } else {
    word |= offset & 0xfff;
  }
  return word >>> 0;
}
function encodeArmBlock(cond, mnemonic, operands, line) {
  const isLoad = mnemonic.startsWith("ldm");
  const mode = mnemonic.slice(3);
  const modeMap = {
    ia: [0, 1], ib: [1, 1], da: [0, 0], db: [1, 0],
    fd: isLoad ? [0, 1] : [1, 0],
    ed: isLoad ? [1, 0] : [0, 1],
    fa: isLoad ? [1, 1] : [0, 0],
    ea: isLoad ? [0, 0] : [1, 1],
  };
  const pair = modeMap[mode];
  if (!pair) throw new Error("bad block mode: " + line);
  const pre = pair[0];
  const up = pair[1];
  const rnText = operands[0];
  const writeback = rnText.includes("!") ? 1 : 0;
  const rn = parseRegister(rnText.replace("!", ""));
  const regs = parseRegisterList(operands.slice(1).join(","));
  let list = 0;
  for (const reg of regs) list |= 1 << reg;
  let word = (cond << 28) | 0x08000000 | (pre << 24) | (up << 23);
  word |= writeback << 21;
  word |= (isLoad ? 1 : 0) << 20;
  word |= rn << 16;
  word |= list;
  return word >>> 0;
}
export function disassembleThumb(instr, address = 0) {
  const top = instr >>> 12;
  if (instr === 0x46c0) return "nop";
  if (top === 0 || top === 1) {
    const opcode = (instr >>> 11) & 3;
    if (opcode === 3) {
      const isImm = (instr >>> 10) & 1;
      const isSub = (instr >>> 9) & 1;
      const rnOrImm = (instr >>> 6) & 7;
      const rs = (instr >>> 3) & 7;
      const rd = instr & 7;
      const operand = isImm ? "#" + rnOrImm : registerName(rnOrImm);
      return (isSub ? "subs " : "adds ") + registerName(rd) + ", " + registerName(rs) + ", " + operand;
    }
    const names = ["lsls", "lsrs", "asrs"];
    const amount = (instr >>> 6) & 31;
    const rs = (instr >>> 3) & 7;
    const rd = instr & 7;
    return names[opcode] + " " + registerName(rd) + ", " + registerName(rs) + ", #" + amount;
  }
  if (top === 2 || top === 3) {
    const opcode = (instr >>> 11) & 3;
    const rd = (instr >>> 8) & 7;
    const imm = instr & 0xff;
    const names = ["movs", "cmp", "adds", "subs"];
    return names[opcode] + " " + registerName(rd) + ", #" + imm;
  }
  if (top === 4) {
    const sub = (instr >>> 10) & 3;
    if (sub === 0) {
      const names = ["ands", "eors", "lsls", "lsrs", "asrs", "adcs", "sbcs", "rors", "tst", "negs", "cmp", "cmn", "orrs", "muls", "bics", "mvns"];
      const opcode = (instr >>> 6) & 15;
      const rs = (instr >>> 3) & 7;
      const rd = instr & 7;
      return names[opcode] + " " + registerName(rd) + ", " + registerName(rs);
    }
    if (sub === 1) {
      const opcode = (instr >>> 8) & 3;
      const rd = (instr & 7) | (((instr >>> 7) & 1) << 3);
      const rs = ((instr >>> 3) & 7) | (((instr >>> 6) & 1) << 3);
      if (opcode === 0) return "add " + registerName(rd) + ", " + registerName(rs);
      if (opcode === 1) return "cmp " + registerName(rd) + ", " + registerName(rs);
      if (opcode === 2) return "mov " + registerName(rd) + ", " + registerName(rs);
      return ((instr >>> 7) & 1 ? "blx " : "bx ") + registerName(rs);
    }
    const rd = (instr >>> 8) & 7;
    const imm = (instr & 0xff) * 4;
    return "ldr " + registerName(rd) + ", [pc, #" + imm + "]";
  }
  if (top === 5) {
    const names = ["str", "strh", "strb", "ldrsb", "ldr", "ldrh", "ldrb", "ldrsh"];
    const opcode = (instr >>> 9) & 7;
    const ro = (instr >>> 6) & 7;
    const rb = (instr >>> 3) & 7;
    const rd = instr & 7;
    return names[opcode] + " " + registerName(rd) + ", [" + registerName(rb) + ", " + registerName(ro) + "]";
  }
  if (top === 6 || top === 7) {
    const isLoad = (instr >>> 11) & 1;
    const isByte = (instr >>> 12) & 1;
    const offset5 = (instr >>> 6) & 31;
    const rb = (instr >>> 3) & 7;
    const rd = instr & 7;
    const offset = isByte ? offset5 : offset5 * 4;
    const name = (isLoad ? "ldr" : "str") + (isByte ? "b" : "");
    return name + " " + registerName(rd) + ", [" + registerName(rb) + ", #" + offset + "]";
  }
  if (top === 8) {
    const isLoad = (instr >>> 11) & 1;
    const offset = ((instr >>> 6) & 31) * 2;
    const rb = (instr >>> 3) & 7;
    const rd = instr & 7;
    return (isLoad ? "ldrh " : "strh ") + registerName(rd) + ", [" + registerName(rb) + ", #" + offset + "]";
  }
  if (top === 9) {
    const isLoad = (instr >>> 11) & 1;
    const rd = (instr >>> 8) & 7;
    const offset = (instr & 0xff) * 4;
    return (isLoad ? "ldr " : "str ") + registerName(rd) + ", [sp, #" + offset + "]";
  }
  if (top === 10) {
    const useSp = (instr >>> 11) & 1;
    const rd = (instr >>> 8) & 7;
    const imm = (instr & 0xff) * 4;
    return "add " + registerName(rd) + ", " + (useSp ? "sp" : "pc") + ", #" + imm;
  }
  if (top === 11) {
    if ((instr & 0xff00) === 0xb000) {
      const sign = (instr >>> 7) & 1;
      const imm = (instr & 0x7f) * 4;
      return "add sp, #" + (sign ? -imm : imm);
    }
    if ((instr & 0xfe00) === 0xb400) {
      return "push {" + formatRegisterList(instr & 0xff, (instr >>> 8) & 1 ? 14 : null) + "}";
    }
    if ((instr & 0xfe00) === 0xbc00) {
      return "pop {" + formatRegisterList(instr & 0xff, (instr >>> 8) & 1 ? 15 : null) + "}";
    }
    if ((instr & 0xff00) === 0xbe00) return "bkpt #" + (instr & 0xff);
    if ((instr & 0xff00) === 0xdf00) return "swi #" + (instr & 0xff);
    return "undefined 0x" + instr.toString(16);
  }
  if (top === 12) {
    const isLoad = (instr >>> 11) & 1;
    const rb = (instr >>> 8) & 7;
    return (isLoad ? "ldmia " : "stmia ") + registerName(rb) + "!, {" + formatRegisterList(instr & 0xff, null) + "}";
  }
  if (top === 13) {
    const cond = (instr >>> 8) & 15;
    if (cond === 15) return "swi #" + (instr & 0xff);
    if (cond === 14) return "undefined 0x" + instr.toString(16);
    const offset = signExtendLocal(instr & 0xff, 8) * 2;
    const target = (address + 4 + offset) >>> 0;
    return "b" + CONDITION_NAMES[cond] + " 0x" + target.toString(16);
  }
  if (top === 14) {
    const offset = signExtendLocal(instr & 0x7ff, 11) * 2;
    const target = (address + 4 + offset) >>> 0;
    return "b 0x" + target.toString(16);
  }
  if ((instr & 0xf800) === 0xf000) return "bl (first half)";
  if ((instr & 0xf800) === 0xf800) return "bl (second half)";
  return "undefined 0x" + instr.toString(16);
}
function signExtendLocal(value, bits) {
  const shift = 32 - bits;
  return (value << shift) >> shift;
}
export function formatRegisterList(mask, extra) {
  const names = [];
  for (let i = 0; i < 16; i++) {
    if (mask & (1 << i)) names.push(registerName(i));
  }
  if (extra !== null && extra !== undefined) names.push(registerName(extra));
  return names.join(", ");
}
export function disassembleArm(instr, address = 0) {
  const cond = instr >>> 28;
  const condSuffix = cond === 14 ? "" : CONDITION_NAMES[cond];
  if ((instr & 0x0ffffff0) === 0x012fff10) {
    return "bx" + condSuffix + " " + registerName(instr & 15);
  }
  if ((instr & 0x0ffffff0) === 0x012fff30) {
    return "blx" + condSuffix + " " + registerName(instr & 15);
  }
  const topBits = (instr >>> 25) & 7;
  if (topBits === 5) {
    const link = (instr >>> 24) & 1;
    const offset = signExtendLocal(instr & 0x00ffffff, 24) * 4;
    const target = (address + 8 + offset) >>> 0;
    return (link ? "bl" : "b") + condSuffix + " 0x" + target.toString(16);
  }
  if (topBits === 7 && ((instr >>> 24) & 1)) {
    return "swi" + condSuffix + " #" + ((instr >>> 16) & 0xff);
  }
  if (topBits === 4) {
    const pre = (instr >>> 24) & 1;
    const up = (instr >>> 23) & 1;
    const writeback = (instr >>> 21) & 1;
    const isLoad = (instr >>> 20) & 1;
    const rn = (instr >>> 16) & 15;
    const modeNames = { "01": "ia", "11": "ib", "00": "da", "10": "db" };
    const mode = modeNames[String(pre) + String(up)];
    const list = formatRegisterList(instr & 0xffff, null);
    return (isLoad ? "ldm" : "stm") + mode + condSuffix + " " + registerName(rn) + (writeback ? "!" : "") + ", {" + list + "}";
  }
  if (topBits === 2 || topBits === 3) {
    const isLoad = (instr >>> 20) & 1;
    const isByte = (instr >>> 22) & 1;
    const rn = (instr >>> 16) & 15;
    const rd = (instr >>> 12) & 15;
    const name = (isLoad ? "ldr" : "str") + (isByte ? "b" : "") + condSuffix;
    if (topBits === 3) {
      const rm = instr & 15;
      return name + " " + registerName(rd) + ", [" + registerName(rn) + ", " + registerName(rm) + "]";
    }
    const offset = instr & 0xfff;
    const up = (instr >>> 23) & 1;
    return name + " " + registerName(rd) + ", [" + registerName(rn) + ", #" + (up ? offset : -offset) + "]";
  }
  if ((instr & 0x0fc000f0) === 0x00000090) {
    const accumulate = (instr >>> 21) & 1;
    const rd = (instr >>> 16) & 15;
    const rn = (instr >>> 12) & 15;
    const rs = (instr >>> 8) & 15;
    const rm = instr & 15;
    if (accumulate) {
      return "mla" + condSuffix + " " + registerName(rd) + ", " + registerName(rm) + ", " + registerName(rs) + ", " + registerName(rn);
    }
    return "mul" + condSuffix + " " + registerName(rd) + ", " + registerName(rm) + ", " + registerName(rs);
  }
  if (topBits === 0 || topBits === 1) {
    const opcode = (instr >>> 21) & 15;
    const setFlags = (instr >>> 20) & 1;
    const rn = (instr >>> 16) & 15;
    const rd = (instr >>> 12) & 15;
    const names = ["and", "eor", "sub", "rsb", "add", "adc", "sbc", "rsc", "tst", "teq", "cmp", "cmn", "orr", "mov", "bic", "mvn"];
    let operand2;
    if (topBits === 1) {
      const imm8 = instr & 0xff;
      const rotate = ((instr >>> 8) & 15) * 2;
      const value = rotate === 0 ? imm8 : ((imm8 >>> rotate) | (imm8 << (32 - rotate))) >>> 0;
      operand2 = "#" + value;
    } else {
      operand2 = registerName(instr & 15);
      const shiftType = (instr >>> 5) & 3;
      const byRegister = (instr >>> 4) & 1;
      const shiftNames = ["lsl", "lsr", "asr", "ror"];
      if (byRegister) {
        operand2 += ", " + shiftNames[shiftType] + " " + registerName((instr >>> 8) & 15);
      } else {
        const amount = (instr >>> 7) & 31;
        if (amount !== 0 || shiftType !== 0) {
          operand2 += ", " + shiftNames[shiftType] + " #" + amount;
        }
      }
    }
    const suffix = condSuffix + (setFlags && opcode < 8 ? "s" : "");
    if (opcode >= 8 && opcode <= 11) {
      return names[opcode] + condSuffix + " " + registerName(rn) + ", " + operand2;
    }
    if (opcode === 13 || opcode === 15) {
      return names[opcode] + suffix + " " + registerName(rd) + ", " + operand2;
    }
    return names[opcode] + suffix + " " + registerName(rd) + ", " + registerName(rn) + ", " + operand2;
  }
  return "undefined 0x" + instr.toString(16);
}
