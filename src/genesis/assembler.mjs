import { CONDITION_NAMES, signExtend } from "./cpu68k.mjs";
export function parseNumber(text, symbols = {}) {
  const trimmed = String(text).trim();
  if (trimmed in symbols) return symbols[trimmed];
  if (/^\$[0-9a-fA-F]+$/.test(trimmed)) return parseInt(trimmed.slice(1), 16);
  if (/^0x[0-9a-fA-F]+$/i.test(trimmed)) return parseInt(trimmed, 16);
  if (/^%[01]+$/.test(trimmed)) return parseInt(trimmed.slice(1), 2);
  if (/^-?\d+$/.test(trimmed)) return parseInt(trimmed, 10);
  if (/^'(.)'$/.test(trimmed)) return trimmed.charCodeAt(1);
  const sum = trimmed.split("+");
  if (sum.length > 1) return sum.reduce((acc, part) => acc + parseNumber(part, symbols), 0);
  const diff = trimmed.match(/^(.+)-([^-]+)$/);
  if (diff && !/^-/.test(trimmed)) {
    return parseNumber(diff[1], symbols) - parseNumber(diff[2], symbols);
  }
  throw new Error(`cannot parse number or symbol: ${text}`);
}
export function splitOperands(text) {
  const operands = [];
  let depth = 0;
  let current = "";
  for (const ch of text) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) {
      operands.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim()) operands.push(current.trim());
  return operands;
}
export function parseEA(text, symbols = {}, pc = 0) {
  const operand = String(text).trim();
  const lower = operand.toLowerCase();
  let match = lower.match(/^d([0-7])$/);
  if (match) return { mode: 0, reg: Number(match[1]), kind: "d", extension: [] };
  match = lower.match(/^a([0-7])$/);
  if (match) return { mode: 1, reg: Number(match[1]), kind: "a", extension: [] };
  if (lower === "sp") return { mode: 1, reg: 7, kind: "a", extension: [] };
  match = lower.match(/^\(a([0-7])\)$/);
  if (match) return { mode: 2, reg: Number(match[1]), kind: "mem", extension: [] };
  if (lower === "(sp)") return { mode: 2, reg: 7, kind: "mem", extension: [] };
  match = lower.match(/^\(a([0-7])\)\+$/);
  if (match) return { mode: 3, reg: Number(match[1]), kind: "mem", extension: [] };
  match = lower.match(/^-\(a([0-7])\)$/);
  if (match) return { mode: 4, reg: Number(match[1]), kind: "mem", extension: [] };
  if (lower === "-(sp)") return { mode: 4, reg: 7, kind: "mem", extension: [] };
  if (lower === "(sp)+") return { mode: 3, reg: 7, kind: "mem", extension: [] };
  match = operand.match(/^(.+)\(a([0-7])\)$/i);
  if (match && !match[1].includes(",")) {
    const displacement = parseNumber(match[1], symbols);
    return {
      mode: 5, reg: Number(match[2]), kind: "mem",
      extension: [displacement & 0xffff], displacement,
    };
  }
  match = operand.match(/^(-?\d+|\$[0-9a-fA-F]+)\(a([0-7]),([da])([0-7])(\.[wl])?\)$/i);
  if (match) {
    const displacement = parseNumber(match[1], symbols);
    const indexReg = Number(match[4]);
    const extension = ((match[3].toLowerCase() === "a" ? 0x8000 : 0) |
      (indexReg << 12) | ((match[5]?.toLowerCase() === ".l") ? 0x0800 : 0) |
      (displacement & 0xff)) & 0xffff;
    return { mode: 6, reg: Number(match[2]), kind: "mem", extension: [extension] };
  }
  match = operand.match(/^(.+)\(pc\)$/i);
  if (match) {
    const target = parseNumber(match[1], symbols);
    const displacement = target - (pc + 2);
    return { mode: 7, reg: 2, kind: "mem", extension: [displacement & 0xffff] };
  }
  if (operand.startsWith("#")) {
    return { mode: 7, reg: 4, kind: "imm", immediate: parseNumber(operand.slice(1), symbols), extension: [] };
  }
  if (operand.endsWith(".w")) {
    const address = parseNumber(operand.slice(0, -2), symbols);
    return { mode: 7, reg: 0, kind: "mem", extension: [address & 0xffff], address };
  }
  const address = parseNumber(operand, symbols);
  return {
    mode: 7, reg: 1, kind: "mem", address,
    extension: [(address >>> 16) & 0xffff, address & 0xffff],
  };
}
function immediateExtension(ea, size) {
  if (ea.kind !== "imm") return ea.extension;
  if (size === 0 || size === 1) return [ea.immediate & 0xffff];
  return [(ea.immediate >>> 16) & 0xffff, ea.immediate & 0xffff];
}
function eaExtension(ea, size) {
  return ea.kind === "imm" ? immediateExtension(ea, size) : ea.extension;
}
const SIZE_SUFFIX = { b: 0, w: 1, l: 2, s: 0 };
function splitMnemonic(text) {
  const match = text.toLowerCase().match(/^([a-z]+)(?:\.([bwl s]))?$/);
  if (!match) throw new Error(`bad mnemonic ${text}`);
  return { name: match[1], size: match[2] ? SIZE_SUFFIX[match[2].trim()] : null };
}
export class Assembler68k {
  constructor(options = {}) {
    this.origin = options.origin ?? 0x200;
    this.symbols = { ...(options.symbols ?? {}) };
  }
  assemble(source) {
    const lines = source.split(/\r?\n/);
    const items = [];
    let pc = this.origin;
    for (const rawLine of lines) {
      let line = rawLine.replace(/;.*$/, "").trim();
      if (!line) continue;
      const labelMatch = line.match(/^([A-Za-z_][\w]*):\s*(.*)$/);
      if (labelMatch) {
        this.symbols[labelMatch[1]] = pc;
        line = labelMatch[2].trim();
        if (!line) continue;
      }
      const equMatch = line.match(/^([A-Za-z_][\w]*)\s+equ\s+(.+)$/i);
      if (equMatch) {
        this.symbols[equMatch[1]] = parseNumber(equMatch[2], this.symbols);
        continue;
      }
      const orgMatch = line.match(/^org\s+(.+)$/i);
      if (orgMatch) {
        pc = parseNumber(orgMatch[1], this.symbols);
        items.push({ type: "org", address: pc });
        continue;
      }
      const words = this.estimateWords(line);
      items.push({ type: "code", address: pc, text: line });
      pc += words * 2;
    }
    const output = [];
    let outputBase = this.origin;
    let current = this.origin;
    const emit = (address, bytes) => {
      if (output.length === 0) outputBase = address;
      const offset = address - outputBase;
      while (output.length < offset) output.push(0);
      bytes.forEach((byte, i) => { output[offset + i] = byte; });
    };
    for (const item of items) {
      if (item.type === "org") {
        current = item.address;
        continue;
      }
      const bytes = this.encodeLine(item.text, item.address);
      emit(item.address, bytes);
      current = item.address + bytes.length;
    }
    void current;
    return {
      bytes: Uint8Array.from(output),
      origin: outputBase,
      symbols: { ...this.symbols },
      endAddress: outputBase + output.length,
    };
  }
  estimateWords(line) {
    try {
      return this.encodeLine(line, this.origin, true).length / 2;
    } catch {
      return 4;
    }
  }
  encodeLine(line, pc, estimating = false) {
    const spaceIndex = line.search(/\s/);
    const mnemonicText = spaceIndex === -1 ? line : line.slice(0, spaceIndex);
    const operandText = spaceIndex === -1 ? "" : line.slice(spaceIndex + 1).trim();
    const { name, size: explicitSize } = splitMnemonic(mnemonicText);
    const size = explicitSize ?? 1;
    const operands = operandText ? splitOperands(operandText) : [];
    const symbols = estimating
      ? new Proxy(this.symbols, { get: (target, key) => target[key] ?? 0, has: () => true })
      : this.symbols;
    const wordsToBytes = (words) => {
      const bytes = [];
      for (const word of words) bytes.push((word >> 8) & 0xff, word & 0xff);
      return bytes;
    };
    if (name === "dc") {
      const values = operands.map((operand) => parseNumber(operand, symbols));
      if (size === 0) {
        const bytes = values.map((value) => value & 0xff);
        if (bytes.length % 2) bytes.push(0);
        return bytes;
      }
      if (size === 1) return wordsToBytes(values.map((value) => value & 0xffff));
      const words = [];
      for (const value of values) words.push((value >>> 16) & 0xffff, value & 0xffff);
      return wordsToBytes(words);
    }
    if (name === "ds") {
      const count = parseNumber(operands[0], symbols);
      const byteCount = count * [1, 2, 4][size];
      return new Array(byteCount + (byteCount % 2)).fill(0);
    }
    if (name === "nop") return wordsToBytes([0x4e71]);
    if (name === "rts") return wordsToBytes([0x4e75]);
    if (name === "rte") return wordsToBytes([0x4e73]);
    if (name === "rtr") return wordsToBytes([0x4e77]);
    if (name === "reset") return wordsToBytes([0x4e70]);
    if (name === "illegal") return wordsToBytes([0x4afc]);
    if (name === "stop") {
      return wordsToBytes([0x4e72, parseNumber(operands[0].replace(/^#/, ""), symbols) & 0xffff]);
    }
    if (name === "trap") {
      return wordsToBytes([0x4e40 | (parseNumber(operands[0].replace(/^#/, ""), symbols) & 0x0f)]);
    }
    if (name === "moveq") {
      const immediate = parseNumber(operands[0].replace(/^#/, ""), symbols);
      const dest = parseEA(operands[1], symbols, pc);
      return wordsToBytes([0x7000 | (dest.reg << 9) | (immediate & 0xff)]);
    }
    if (name === "move" || name === "movea") {
      const source = parseEA(operands[0], symbols, pc);
      const dest = parseEA(operands[1], symbols, pc);
      const top = size === 0 ? 0x1000 : size === 1 ? 0x3000 : 0x2000;
      const opcode = top | (dest.reg << 9) | (dest.mode << 6) | (source.mode << 3) | source.reg;
      return wordsToBytes([opcode, ...eaExtension(source, size), ...eaExtension(dest, size)]);
    }
    const immediateOps = { ori: 0x0000, andi: 0x0200, subi: 0x0400, addi: 0x0600, eori: 0x0a00, cmpi: 0x0c00 };
    if (name in immediateOps) {
      const source = parseEA(operands[0], symbols, pc);
      const dest = parseEA(operands[1], symbols, pc);
      const opcode = immediateOps[name] | size << 6 | (dest.mode << 3) | dest.reg;
      return wordsToBytes([opcode, ...immediateExtension(source, size), ...eaExtension(dest, size)]);
    }
    if (name === "addq" || name === "subq") {
      const amount = parseNumber(operands[0].replace(/^#/, ""), symbols);
      const dest = parseEA(operands[1], symbols, pc);
      const opcode = 0x5000 | ((amount & 7) << 9) | (name === "subq" ? 0x0100 : 0) |
        (size << 6) | (dest.mode << 3) | dest.reg;
      return wordsToBytes([opcode, ...eaExtension(dest, size)]);
    }
    if (name.startsWith("b") && name.length >= 2 && name !== "btst" && name !== "bset" &&
        name !== "bclr" && name !== "bchg") {
      const conditionName = name === "bra" ? "T" : name === "bsr" ? "F" : name.slice(1).toUpperCase();
      const condition = CONDITION_NAMES.indexOf(conditionName);
      if (condition >= 0) {
        const target = parseNumber(operands[0], symbols);
        const displacement = target - (pc + 2);
        if (explicitSize === 0 && displacement >= -128 && displacement <= 127 && displacement !== 0) {
          return wordsToBytes([0x6000 | (condition << 8) | (displacement & 0xff)]);
        }
        return wordsToBytes([0x6000 | (condition << 8), displacement & 0xffff]);
      }
    }
    if (name.startsWith("db") && name.length >= 3) {
      const condText = name.slice(2).toUpperCase();
      const condition = condText === "RA" ? 1 : CONDITION_NAMES.indexOf(condText);
      const reg = parseEA(operands[0], symbols, pc);
      const target = parseNumber(operands[1], symbols);
      const displacement = target - (pc + 2);
      return wordsToBytes([0x50c8 | (condition << 8) | reg.reg, displacement & 0xffff]);
    }
    if (name.startsWith("s") && name.length >= 2 && CONDITION_NAMES.includes(name.slice(1).toUpperCase())) {
      const condition = CONDITION_NAMES.indexOf(name.slice(1).toUpperCase());
      const dest = parseEA(operands[0], symbols, pc);
      return wordsToBytes([0x50c0 | (condition << 8) | (dest.mode << 3) | dest.reg,
        ...eaExtension(dest, 0)]);
    }
    if (name === "lea") {
      const source = parseEA(operands[0], symbols, pc);
      const dest = parseEA(operands[1], symbols, pc);
      return wordsToBytes([0x41c0 | (dest.reg << 9) | (source.mode << 3) | source.reg,
        ...eaExtension(source, 2)]);
    }
    if (name === "pea") {
      const source = parseEA(operands[0], symbols, pc);
      return wordsToBytes([0x4840 | (source.mode << 3) | source.reg, ...eaExtension(source, 2)]);
    }
    if (name === "jmp" || name === "jsr") {
      const source = parseEA(operands[0], symbols, pc);
      const base = name === "jmp" ? 0x4ec0 : 0x4e80;
      return wordsToBytes([base | (source.mode << 3) | source.reg, ...eaExtension(source, 2)]);
    }
    const unaryOps = { negx: 0x4000, clr: 0x4200, neg: 0x4400, not: 0x4600, tst: 0x4a00 };
    if (name in unaryOps) {
      const dest = parseEA(operands[0], symbols, pc);
      return wordsToBytes([unaryOps[name] | (size << 6) | (dest.mode << 3) | dest.reg,
        ...eaExtension(dest, size)]);
    }
    if (name === "tas") {
      const dest = parseEA(operands[0], symbols, pc);
      return wordsToBytes([0x4ac0 | (dest.mode << 3) | dest.reg, ...eaExtension(dest, 0)]);
    }
    if (name === "swap") {
      const reg = parseEA(operands[0], symbols, pc);
      return wordsToBytes([0x4840 | reg.reg]);
    }
    if (name === "ext") {
      const reg = parseEA(operands[0], symbols, pc);
      return wordsToBytes([(size === 1 ? 0x4880 : 0x48c0) | reg.reg]);
    }
    if (name === "link") {
      const reg = parseEA(operands[0], symbols, pc);
      const displacement = parseNumber(operands[1].replace(/^#/, ""), symbols);
      return wordsToBytes([0x4e50 | reg.reg, displacement & 0xffff]);
    }
    if (name === "unlk") {
      const reg = parseEA(operands[0], symbols, pc);
      return wordsToBytes([0x4e58 | reg.reg]);
    }
    if (name === "chk") {
      const source = parseEA(operands[0], symbols, pc);
      const dest = parseEA(operands[1], symbols, pc);
      return wordsToBytes([0x4180 | (dest.reg << 9) | (source.mode << 3) | source.reg,
        ...eaExtension(source, 1)]);
    }
    if (["btst", "bchg", "bclr", "bset"].includes(name)) {
      const type = ["btst", "bchg", "bclr", "bset"].indexOf(name);
      const dest = parseEA(operands[1], symbols, pc);
      if (operands[0].trim().startsWith("#")) {
        const bit = parseNumber(operands[0].slice(1), symbols);
        return wordsToBytes([0x0800 | (type << 6) | (dest.mode << 3) | dest.reg,
          bit & 0xff, ...eaExtension(dest, 0)]);
      }
      const source = parseEA(operands[0], symbols, pc);
      return wordsToBytes([(source.reg << 9) | 0x0100 | (type << 6) | (dest.mode << 3) | dest.reg,
        ...eaExtension(dest, 0)]);
    }
    if (name === "movem") {
      const toMemory = operands[1].includes("(") || operands[1].includes("$") || operands[1].includes("0x");
      const listText = toMemory ? operands[0] : operands[1];
      const eaText = toMemory ? operands[1] : operands[0];
      const ea = parseEA(eaText, symbols, pc);
      let mask = parseRegisterList(listText);
      if (toMemory && ea.mode === 4) mask = reverseBits16(mask);
      const opcode = 0x4880 | (toMemory ? 0 : 0x0400) | (size === 2 ? 0x0040 : 0) |
        (ea.mode << 3) | ea.reg;
      return wordsToBytes([opcode, mask, ...eaExtension(ea, size)]);
    }
    if (name === "exg") {
      const left = parseEA(operands[0], symbols, pc);
      const right = parseEA(operands[1], symbols, pc);
      let type = 0x08;
      if (left.kind === "a" && right.kind === "a") type = 0x09;
      if (left.kind === "d" && right.kind === "a") type = 0x11;
      return wordsToBytes([0xc100 | (left.reg << 9) | (type << 3) | right.reg]);
    }
    const shiftOps = { asr: 0, asl: 0, lsr: 1, lsl: 1, roxr: 2, roxl: 2, ror: 3, rol: 3 };
    if (name in shiftOps) {
      const direction = name.endsWith("l") ? 1 : 0;
      const type = shiftOps[name];
      if (operands.length === 1) {
        const dest = parseEA(operands[0], symbols, pc);
        return wordsToBytes([0xe0c0 | (type << 9) | (direction << 8) | (dest.mode << 3) | dest.reg,
          ...eaExtension(dest, 1)]);
      }
      const dest = parseEA(operands[1], symbols, pc);
      if (operands[0].trim().startsWith("#")) {
        const count = parseNumber(operands[0].slice(1), symbols);
        return wordsToBytes([0xe000 | ((count & 7) << 9) | (direction << 8) |
          (size << 6) | (type << 3) | dest.reg]);
      }
      const source = parseEA(operands[0], symbols, pc);
      return wordsToBytes([0xe020 | (source.reg << 9) | (direction << 8) |
        (size << 6) | (type << 3) | dest.reg]);
    }
    if (name === "addx" || name === "subx") {
      const source = parseEA(operands[0], symbols, pc);
      const dest = parseEA(operands[1], symbols, pc);
      const base = name === "addx" ? 0xd100 : 0x9100;
      const registerMode = source.kind === "d" ? 0 : 8;
      return wordsToBytes([base | (dest.reg << 9) | (size << 6) | registerMode | source.reg]);
    }
    if (name === "abcd" || name === "sbcd") {
      const source = parseEA(operands[0], symbols, pc);
      const dest = parseEA(operands[1], symbols, pc);
      const base = name === "abcd" ? 0xc100 : 0x8100;
      const registerMode = source.kind === "d" ? 0 : 8;
      return wordsToBytes([base | (dest.reg << 9) | registerMode | source.reg]);
    }
    const arithmetic = {
      or: 0x8000, sub: 0x9000, cmp: 0xb000, and: 0xc000, add: 0xd000, eor: 0xb100,
    };
    if (name in arithmetic || name === "adda" || name === "suba" || name === "cmpa" ||
        name === "mulu" || name === "muls" || name === "divu" || name === "divs") {
      const source = parseEA(operands[0], symbols, pc);
      const dest = parseEA(operands[1], symbols, pc);
      if (name === "mulu" || name === "muls") {
        const opmode = name === "mulu" ? 3 : 7;
        return wordsToBytes([0xc000 | (dest.reg << 9) | (opmode << 6) |
          (source.mode << 3) | source.reg, ...eaExtension(source, 1)]);
      }
      if (name === "divu" || name === "divs") {
        const opmode = name === "divu" ? 3 : 7;
        return wordsToBytes([0x8000 | (dest.reg << 9) | (opmode << 6) |
          (source.mode << 3) | source.reg, ...eaExtension(source, 1)]);
      }
      if (name === "adda" || name === "suba" || name === "cmpa") {
        const base = name === "adda" ? 0xd000 : name === "suba" ? 0x9000 : 0xb000;
        const opmode = size === 2 ? 7 : 3;
        return wordsToBytes([base | (dest.reg << 9) | (opmode << 6) |
          (source.mode << 3) | source.reg, ...eaExtension(source, size === 2 ? 2 : 1)]);
      }
      if (name === "eor") {
        return wordsToBytes([0xb100 | (source.reg << 9) | (size << 6) |
          (dest.mode << 3) | dest.reg, ...eaExtension(dest, size)]);
      }
      if (dest.kind === "d") {
        const opmode = size;
        return wordsToBytes([arithmetic[name] | (dest.reg << 9) | (opmode << 6) |
          (source.mode << 3) | source.reg, ...eaExtension(source, size)]);
      }
      const opmode = size + 4;
      return wordsToBytes([arithmetic[name] | (source.reg << 9) | (opmode << 6) |
        (dest.mode << 3) | dest.reg, ...eaExtension(dest, size)]);
    }
    throw new Error(`unsupported instruction: ${line}`);
  }
}
export function parseRegisterList(text) {
  let mask = 0;
  for (const part of text.split("/")) {
    const range = part.trim().toLowerCase().match(/^([da])([0-7])-([da])([0-7])$/);
    if (range) {
      const start = (range[1] === "a" ? 8 : 0) + Number(range[2]);
      const end = (range[3] === "a" ? 8 : 0) + Number(range[4]);
      for (let i = start; i <= end; i++) mask |= 1 << i;
      continue;
    }
    const single = part.trim().toLowerCase().match(/^([da])([0-7])$/);
    if (!single) throw new Error(`bad register list ${text}`);
    mask |= 1 << ((single[1] === "a" ? 8 : 0) + Number(single[2]));
  }
  return mask;
}
export function reverseBits16(value) {
  let result = 0;
  for (let i = 0; i < 16; i++) if (value & (1 << i)) result |= 1 << (15 - i);
  return result;
}
export function assemble(source, options = {}) {
  return new Assembler68k(options).assemble(source);
}
function formatEA(mode, reg, bytes, offset, size) {
  let length = 0;
  const readWord = () => {
    const value = (bytes[offset + length] << 8) | bytes[offset + length + 1];
    length += 2;
    return value;
  };
  let text;
  if (mode === 0) text = `d${reg}`;
  else if (mode === 1) text = `a${reg}`;
  else if (mode === 2) text = `(a${reg})`;
  else if (mode === 3) text = `(a${reg})+`;
  else if (mode === 4) text = `-(a${reg})`;
  else if (mode === 5) text = `${signExtend(readWord(), 1)}(a${reg})`;
  else if (mode === 6) {
    const extension = readWord();
    const index = `${extension & 0x8000 ? "a" : "d"}${(extension >> 12) & 7}`;
    text = `${signExtend(extension & 0xff, 0)}(a${reg},${index}.${extension & 0x0800 ? "l" : "w"})`;
  } else if (reg === 0) text = `$${signExtend(readWord(), 1).toString(16)}.w`;
  else if (reg === 1) {
    const high = readWord();
    const low = readWord();
    text = `$${(((high << 16) | low) >>> 0).toString(16)}`;
  } else if (reg === 2) text = `${signExtend(readWord(), 1)}(pc)`;
  else if (reg === 3) {
    const extension = readWord();
    text = `${signExtend(extension & 0xff, 0)}(pc,d${(extension >> 12) & 7}.w)`;
  } else if (reg === 4) {
    if (size === 2) {
      const high = readWord();
      const low = readWord();
      text = `#$${(((high << 16) | low) >>> 0).toString(16)}`;
    } else {
      text = `#$${readWord().toString(16)}`;
    }
  } else text = `?${mode}/${reg}`;
  return { text, length };
}
export function disassembleOne(bytes, offset = 0, address = 0) {
  const opcode = (bytes[offset] << 8) | bytes[offset + 1];
  const top = opcode >> 12;
  const sizeNames = ["b", "w", "l"];
  let text = `dc.w $${opcode.toString(16).padStart(4, "0")}`;
  let length = 2;
  if (opcode === 0x4e71) text = "nop";
  else if (opcode === 0x4e75) text = "rts";
  else if (opcode === 0x4e73) text = "rte";
  else if ((opcode & 0xfff0) === 0x4e40) text = `trap #${opcode & 0x0f}`;
  else if (top === 7 && !(opcode & 0x0100)) {
    text = `moveq #${signExtend(opcode & 0xff, 0)},d${(opcode >> 9) & 7}`;
  } else if (top === 1 || top === 2 || top === 3) {
    const size = top === 1 ? 0 : top === 3 ? 1 : 2;
    const source = formatEA((opcode >> 3) & 7, opcode & 7, bytes, offset + 2, size);
    const dest = formatEA((opcode >> 6) & 7, (opcode >> 9) & 7, bytes,
      offset + 2 + source.length, size);
    const mnemonic = ((opcode >> 6) & 7) === 1 ? "movea" : "move";
    text = `${mnemonic}.${sizeNames[size]} ${source.text},${dest.text}`;
    length = 2 + source.length + dest.length;
  } else if (top === 6) {
    const condition = (opcode >> 8) & 0x0f;
    let displacement = opcode & 0xff;
    if (displacement === 0) {
      displacement = signExtend((bytes[offset + 2] << 8) | bytes[offset + 3], 1);
      length = 4;
    } else {
      displacement = signExtend(displacement, 0);
    }
    const name = condition === 0 ? "bra" : condition === 1 ? "bsr" :
      `b${CONDITION_NAMES[condition].toLowerCase()}`;
    text = `${name} $${(address + 2 + displacement).toString(16)}`;
  } else if (top === 5 && ((opcode >> 6) & 3) !== 3) {
    const size = (opcode >> 6) & 3;
    const amount = ((opcode >> 9) & 7) || 8;
    const dest = formatEA((opcode >> 3) & 7, opcode & 7, bytes, offset + 2, size);
    text = `${opcode & 0x0100 ? "subq" : "addq"}.${sizeNames[size]} #${amount},${dest.text}`;
    length = 2 + dest.length;
  } else if (top === 5 && ((opcode >> 3) & 7) === 1) {
    const condition = (opcode >> 8) & 0x0f;
    const displacement = signExtend((bytes[offset + 2] << 8) | bytes[offset + 3], 1);
    text = `db${CONDITION_NAMES[condition].toLowerCase()} d${opcode & 7},$${(address + 2 + displacement).toString(16)}`;
    length = 4;
  } else if ((opcode & 0xf1c0) === 0x41c0) {
    const source = formatEA((opcode >> 3) & 7, opcode & 7, bytes, offset + 2, 2);
    text = `lea ${source.text},a${(opcode >> 9) & 7}`;
    length = 2 + source.length;
  } else if ((opcode & 0xffc0) === 0x4e80 || (opcode & 0xffc0) === 0x4ec0) {
    const source = formatEA((opcode >> 3) & 7, opcode & 7, bytes, offset + 2, 2);
    text = `${(opcode & 0xffc0) === 0x4e80 ? "jsr" : "jmp"} ${source.text}`;
    length = 2 + source.length;
  } else if (top === 0 && [0x0000, 0x0200, 0x0400, 0x0600, 0x0a00, 0x0c00].includes(opcode & 0xff00)) {
    const names = { 0: "ori", 0x0200: "andi", 0x0400: "subi", 0x0600: "addi", 0x0a00: "eori", 0x0c00: "cmpi" };
    const size = (opcode >> 6) & 3;
    const immediate = formatEA(7, 4, bytes, offset + 2, size);
    const dest = formatEA((opcode >> 3) & 7, opcode & 7, bytes,
      offset + 2 + immediate.length, size);
    text = `${names[opcode & 0xff00]}.${sizeNames[size]} ${immediate.text},${dest.text}`;
    length = 2 + immediate.length + dest.length;
  } else if (top === 4 && [0x40, 0x42, 0x44, 0x46, 0x4a].includes((opcode >> 8) & 0xff)) {
    const names = { 0x40: "negx", 0x42: "clr", 0x44: "neg", 0x46: "not", 0x4a: "tst" };
    const size = (opcode >> 6) & 3;
    if (size !== 3) {
      const dest = formatEA((opcode >> 3) & 7, opcode & 7, bytes, offset + 2, size);
      text = `${names[(opcode >> 8) & 0xff]}.${sizeNames[size]} ${dest.text}`;
      length = 2 + dest.length;
    }
  } else if ([0x8, 0x9, 0xb, 0xc, 0xd].includes(top)) {
    const opmode = (opcode >> 6) & 7;
    const reg = (opcode >> 9) & 7;
    const names = { 8: "or", 9: "sub", 11: "cmp", 12: "and", 13: "add" };
    if ((top === 8 || top === 12) && (opmode === 3 || opmode === 7)) {
      const source = formatEA((opcode >> 3) & 7, opcode & 7, bytes, offset + 2, 1);
      const name = top === 8 ? (opmode === 3 ? "divu" : "divs") : (opmode === 3 ? "mulu" : "muls");
      text = `${name} ${source.text},d${reg}`;
      length = 2 + source.length;
    } else if (opmode === 3 || opmode === 7) {
      const size = opmode === 3 ? 1 : 2;
      const source = formatEA((opcode >> 3) & 7, opcode & 7, bytes, offset + 2, size);
      const name = top === 9 ? "suba" : top === 13 ? "adda" : "cmpa";
      text = `${name}.${sizeNames[size]} ${source.text},a${reg}`;
      length = 2 + source.length;
    } else {
      const size = opmode & 3;
      const ea = formatEA((opcode >> 3) & 7, opcode & 7, bytes, offset + 2, size);
      const name = top === 11 && opmode >= 4 ? "eor" : names[top];
      text = opmode >= 4
        ? `${name}.${sizeNames[size]} d${reg},${ea.text}`
        : `${name}.${sizeNames[size]} ${ea.text},d${reg}`;
      length = 2 + ea.length;
    }
  } else if (top === 0xe) {
    const size = (opcode >> 6) & 3;
    const direction = (opcode >> 8) & 1;
    if (size === 3) {
      const type = (opcode >> 9) & 3;
      const names = [["asr", "asl"], ["lsr", "lsl"], ["roxr", "roxl"], ["ror", "rol"]];
      const dest = formatEA((opcode >> 3) & 7, opcode & 7, bytes, offset + 2, 1);
      text = `${names[type][direction]} ${dest.text}`;
      length = 2 + dest.length;
    } else {
      const type = (opcode >> 3) & 3;
      const names = [["asr", "asl"], ["lsr", "lsl"], ["roxr", "roxl"], ["ror", "rol"]];
      const count = opcode & 0x0020 ? `d${(opcode >> 9) & 7}` : `#${((opcode >> 9) & 7) || 8}`;
      text = `${names[type][direction]}.${sizeNames[size]} ${count},d${opcode & 7}`;
    }
  } else if ((opcode & 0xfff8) === 0x4840) {
    text = `swap d${opcode & 7}`;
  } else if ((opcode & 0xfff8) === 0x4880) {
    text = `ext.w d${opcode & 7}`;
  } else if ((opcode & 0xfff8) === 0x48c0) {
    text = `ext.l d${opcode & 7}`;
  }
  return { address, opcode, text, length, bytes: bytes.slice(offset, offset + length) };
}
export function disassemble(bytes, address = 0, maxInstructions = 1000) {
  const result = [];
  let offset = 0;
  while (offset + 1 < bytes.length && result.length < maxInstructions) {
    const instruction = disassembleOne(bytes, offset, address + offset);
    result.push(instruction);
    offset += Math.max(2, instruction.length);
  }
  return result;
}
export function formatDisassembly(bytes, address = 0) {
  return disassemble(bytes, address)
    .map((item) => `${item.address.toString(16).padStart(6, "0")}: ${item.text}`)
    .join("\n");
}
