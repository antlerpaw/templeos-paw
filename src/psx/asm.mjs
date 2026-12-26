// MIPS assembler (two-pass, labels, directives, pseudo-instructions)
// and disassembler for the R3000A instruction set including COP0/COP2.
import { REG_NAMES } from './cpu.mjs';
const REG_INDEX = new Map();
REG_NAMES.forEach((name, i) => REG_INDEX.set(name, i));
REG_INDEX.set('s8', 30);
for (let i = 0; i < 32; i++) REG_INDEX.set(String(i), i);
const R_TYPE = {
  sll: 0x00, srl: 0x02, sra: 0x03, sllv: 0x04, srlv: 0x06, srav: 0x07,
  jr: 0x08, jalr: 0x09, syscall: 0x0c, break: 0x0d,
  mfhi: 0x10, mthi: 0x11, mflo: 0x12, mtlo: 0x13,
  mult: 0x18, multu: 0x19, div: 0x1a, divu: 0x1b,
  add: 0x20, addu: 0x21, sub: 0x22, subu: 0x23, and: 0x24, or: 0x25,
  xor: 0x26, nor: 0x27, slt: 0x2a, sltu: 0x2b,
};
const I_TYPE = {
  addi: 0x08, addiu: 0x09, slti: 0x0a, sltiu: 0x0b,
  andi: 0x0c, ori: 0x0d, xori: 0x0e, lui: 0x0f,
};
const LOAD_STORE = {
  lb: 0x20, lh: 0x21, lwl: 0x22, lw: 0x23, lbu: 0x24, lhu: 0x25, lwr: 0x26,
  sb: 0x28, sh: 0x29, swl: 0x2a, sw: 0x2b, swr: 0x2e,
  lwc2: 0x32, swc2: 0x3a,
};
const BRANCH2 = { beq: 0x04, bne: 0x05 };
const BRANCH1 = { blez: 0x06, bgtz: 0x07 };
const REGIMM = { bltz: 0x00, bgez: 0x01, bltzal: 0x10, bgezal: 0x11 };
const GTE_OPS = {
  rtps: 0x01, nclip: 0x06, op: 0x0c, dpcs: 0x10, intpl: 0x11, mvmva: 0x12,
  ncds: 0x13, cdp: 0x14, ncdt: 0x16, nccs: 0x1b, cc: 0x1c, ncs: 0x1e,
  nct: 0x20, sqr: 0x28, dcpl: 0x29, dpct: 0x2a, avsz3: 0x2d, avsz4: 0x2e,
  rtpt: 0x30, gpf: 0x3d, gpl: 0x3e, ncct: 0x3f,
};
export function parseRegister(token) {
  const name = token.trim().replace(/^\$/, '').toLowerCase();
  if (!REG_INDEX.has(name)) throw new Error(`unknown register: ${token}`);
  return REG_INDEX.get(name);
}
export function parseNumber(token, labels, pc) {
  const text = token.trim();
  if (labels && labels.has(text)) return labels.get(text);
  if (/^-?0x[0-9a-fA-F]+$/.test(text)) return parseInt(text, 16);
  if (/^-?\d+$/.test(text)) return parseInt(text, 10);
  if (/^'.'$/.test(text)) return text.charCodeAt(1);
  const hiMatch = text.match(/^%hi\((.+)\)$/);
  if (hiMatch) {
    const v = parseNumber(hiMatch[1], labels, pc);
    return ((v + 0x8000) >> 16) & 0xffff;
  }
  const loMatch = text.match(/^%lo\((.+)\)$/);
  if (loMatch) {
    const v = parseNumber(loMatch[1], labels, pc);
    return v & 0xffff;
  }
  throw new Error(`unknown value: ${token}`);
}
function splitOperands(text) {
  if (!text.trim()) return [];
  const parts = [];
  let depth = 0;
  let current = '';
  for (const ch of text) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) {
      parts.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}
function encodeR(rs, rt, rd, shamt, funct) {
  return ((rs << 21) | (rt << 16) | (rd << 11) | ((shamt & 31) << 6) | funct) >>> 0;
}
function encodeI(op, rs, rt, imm) {
  return ((op << 26) | (rs << 21) | (rt << 16) | (imm & 0xffff)) >>> 0;
}
function encodeJ(op, target) {
  return ((op << 26) | ((target >> 2) & 0x3ffffff)) >>> 0;
}
export function instructionSize(mnemonic, operands) {
  if (mnemonic === 'li') {
    return 2;
  }
  if (mnemonic === 'la') return 2;
  if (mnemonic === 'blt' || mnemonic === 'bgt' || mnemonic === 'ble' || mnemonic === 'bge') return 2;
  return 1;
}
export function assembleInstruction(line, pc, labels) {
  const match = line.trim().match(/^([a-z0-9_.]+)\s*(.*)$/i);
  if (!match) throw new Error(`cannot parse: ${line}`);
  const mnemonic = match[1].toLowerCase();
  const operands = splitOperands(match[2] || '');
  const words = [];
  const reg = (i) => parseRegister(operands[i]);
  const num = (i) => parseNumber(operands[i], labels, pc);
  if (mnemonic === 'nop') {
    words.push(0);
    return words;
  }
  if (mnemonic === 'move') {
    words.push(encodeR(reg(1), 0, reg(0), 0, R_TYPE.or));
    return words;
  }
  if (mnemonic === 'li' || mnemonic === 'la') {
    const value = num(1) >>> 0;
    const rd = reg(0);
    words.push(encodeI(I_TYPE.lui, 0, rd, (value >> 16) & 0xffff));
    words.push(encodeI(I_TYPE.ori, rd, rd, value & 0xffff));
    return words;
  }
  if (mnemonic === 'b') {
    const target = num(0);
    words.push(encodeI(BRANCH2.beq, 0, 0, (target - (pc + 4)) >> 2));
    return words;
  }
  if (mnemonic === 'beqz' || mnemonic === 'bnez') {
    const op = mnemonic === 'beqz' ? BRANCH2.beq : BRANCH2.bne;
    const target = num(1);
    words.push(encodeI(op, reg(0), 0, (target - (pc + 4)) >> 2));
    return words;
  }
  if (mnemonic === 'blt' || mnemonic === 'bgt' || mnemonic === 'ble' || mnemonic === 'bge') {
    const first = mnemonic === 'blt' || mnemonic === 'bge' ? reg(0) : reg(1);
    const second = mnemonic === 'blt' || mnemonic === 'bge' ? reg(1) : reg(0);
    words.push(encodeR(first, second, 1, 0, R_TYPE.slt));
    const target = num(2);
    const op = mnemonic === 'blt' || mnemonic === 'bgt' ? BRANCH2.bne : BRANCH2.beq;
    words.push(encodeI(op, 1, 0, (target - (pc + 8)) >> 2));
    return words;
  }
  if (mnemonic === 'neg') {
    words.push(encodeR(0, reg(1), reg(0), 0, R_TYPE.subu));
    return words;
  }
  if (mnemonic === 'not') {
    words.push(encodeR(reg(1), 0, reg(0), 0, R_TYPE.nor));
    return words;
  }
  if (R_TYPE[mnemonic] !== undefined) {
    const funct = R_TYPE[mnemonic];
    if (mnemonic === 'sll' || mnemonic === 'srl' || mnemonic === 'sra') {
      words.push(encodeR(0, reg(1), reg(0), num(2), funct));
    } else if (mnemonic === 'sllv' || mnemonic === 'srlv' || mnemonic === 'srav') {
      words.push(encodeR(reg(2), reg(1), reg(0), 0, funct));
    } else if (mnemonic === 'jr') {
      words.push(encodeR(reg(0), 0, 0, 0, funct));
    } else if (mnemonic === 'jalr') {
      const rd = operands.length > 1 ? reg(0) : 31;
      const rs = operands.length > 1 ? reg(1) : reg(0);
      words.push(encodeR(rs, 0, rd, 0, funct));
    } else if (mnemonic === 'syscall' || mnemonic === 'break') {
      const code = operands.length ? num(0) : 0;
      words.push(((code & 0xfffff) << 6) | funct);
    } else if (mnemonic === 'mfhi' || mnemonic === 'mflo') {
      words.push(encodeR(0, 0, reg(0), 0, funct));
    } else if (mnemonic === 'mthi' || mnemonic === 'mtlo') {
      words.push(encodeR(reg(0), 0, 0, 0, funct));
    } else if (mnemonic === 'mult' || mnemonic === 'multu' ||
      mnemonic === 'div' || mnemonic === 'divu') {
      words.push(encodeR(reg(0), reg(1), 0, 0, funct));
    } else {
      words.push(encodeR(reg(1), reg(2), reg(0), 0, funct));
    }
    return words;
  }
  if (I_TYPE[mnemonic] !== undefined) {
    if (mnemonic === 'lui') {
      words.push(encodeI(I_TYPE.lui, 0, reg(0), num(1)));
    } else {
      words.push(encodeI(I_TYPE[mnemonic], reg(1), reg(0), num(2)));
    }
    return words;
  }
  if (LOAD_STORE[mnemonic] !== undefined) {
    const mem = operands[1].match(/^(.*?)\((.+)\)$/);
    if (!mem) throw new Error(`bad memory operand: ${operands[1]}`);
    const offset = mem[1].trim() === '' ? 0 : parseNumber(mem[1], labels, pc);
    const base = parseRegister(mem[2]);
    words.push(encodeI(LOAD_STORE[mnemonic], base, reg(0), offset));
    return words;
  }
  if (BRANCH2[mnemonic] !== undefined) {
    const target = num(2);
    words.push(encodeI(BRANCH2[mnemonic], reg(0), reg(1), (target - (pc + 4)) >> 2));
    return words;
  }
  if (BRANCH1[mnemonic] !== undefined) {
    const target = num(1);
    words.push(encodeI(BRANCH1[mnemonic], reg(0), 0, (target - (pc + 4)) >> 2));
    return words;
  }
  if (REGIMM[mnemonic] !== undefined) {
    const target = num(1);
    words.push(encodeI(0x01, reg(0), REGIMM[mnemonic], (target - (pc + 4)) >> 2));
    return words;
  }
  if (mnemonic === 'j' || mnemonic === 'jal') {
    words.push(encodeJ(mnemonic === 'j' ? 0x02 : 0x03, num(0)));
    return words;
  }
  if (mnemonic === 'mfc0' || mnemonic === 'mtc0' || mnemonic === 'mfc2' ||
    mnemonic === 'mtc2' || mnemonic === 'cfc2' || mnemonic === 'ctc2') {
    const cop = mnemonic.endsWith('0') ? 0x10 : 0x12;
    const rsMap = { mfc0: 0, mtc0: 4, mfc2: 0, mtc2: 4, cfc2: 2, ctc2: 6 };
    const rd = parseNumber(operands[1].replace(/^\$/, ''), labels, pc);
    words.push(encodeI(cop, rsMap[mnemonic], reg(0), rd << 11 >> 16));
    words[0] = ((cop << 26) | (rsMap[mnemonic] << 21) | (reg(0) << 16) | (rd << 11)) >>> 0;
    return words;
  }
  if (mnemonic === 'rfe') {
    words.push(0x42000010);
    return words;
  }
  if (GTE_OPS[mnemonic] !== undefined) {
    let sf = 1;
    let lm = 0;
    let extra = 0;
    for (const operand of operands) {
      const text = operand.toLowerCase();
      if (text === 'sf0') sf = 0;
      else if (text === 'sf1') sf = 1;
      else if (text === 'lm') lm = 1;
      else extra = parseNumber(operand, labels, pc);
    }
    words.push((0x4a000000 | (sf << 19) | (lm << 10) | (extra & 0x7e000) | GTE_OPS[mnemonic]) >>> 0);
    return words;
  }
  throw new Error(`unknown mnemonic: ${mnemonic}`);
}
function stripComment(line) {
  let inString = false;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"' && line[i - 1] !== '\\') inString = !inString;
    if (!inString && (line[i] === '#' || line[i] === ';')) return line.slice(0, i);
    if (!inString && line[i] === '/' && line[i + 1] === '/') return line.slice(0, i);
  }
  return line;
}
export function assemble(source, origin = 0x80010000) {
  const lines = source.split('\n');
  const labels = new Map();
  const items = [];
  let pc = origin >>> 0;
  for (let lineNo = 0; lineNo < lines.length; lineNo++) {
    let line = stripComment(lines[lineNo]).trim();
    if (!line) continue;
    let labelMatch = line.match(/^([A-Za-z_.$][\w.$]*):\s*(.*)$/);
    while (labelMatch) {
      labels.set(labelMatch[1], pc);
      line = labelMatch[2].trim();
      labelMatch = line.match(/^([A-Za-z_.$][\w.$]*):\s*(.*)$/);
    }
    if (!line) continue;
    if (line.startsWith('.')) {
      const size = directiveSize(line, pc, labels);
      items.push({ line, pc, lineNo: lineNo + 1, directive: true });
      if (line.toLowerCase().startsWith('.org')) {
        pc = parseNumber(line.split(/\s+/)[1], labels, pc) >>> 0;
      } else {
        pc = (pc + size) >>> 0;
      }
      continue;
    }
    const mnemonic = line.split(/\s+/)[0].toLowerCase();
    const operands = splitOperands(line.slice(mnemonic.length));
    const size = instructionSize(mnemonic, operands) * 4;
    items.push({ line, pc, lineNo: lineNo + 1, directive: false });
    pc = (pc + size) >>> 0;
  }
  const bytes = [];
  const base = origin >>> 0;
  let maxEnd = base;
  const emit = (addr, data) => {
    const offset = addr - base;
    while (bytes.length < offset + data.length) bytes.push(0);
    for (let i = 0; i < data.length; i++) bytes[offset + i] = data[i];
    if (addr + data.length > maxEnd) maxEnd = addr + data.length;
  };
  for (const item of items) {
    try {
      if (item.directive) {
        emitDirective(item.line, item.pc, labels, emit);
      } else {
        const words = assembleInstruction(item.line, item.pc, labels);
        words.forEach((word, i) => {
          emit(item.pc + i * 4, [
            word & 0xff, (word >> 8) & 0xff, (word >> 16) & 0xff, (word >> 24) & 0xff,
          ]);
        });
      }
    } catch (err) {
      throw new Error(`line ${item.lineNo}: ${err.message}`);
    }
  }
  return {
    origin: base,
    bytes: new Uint8Array(bytes.slice(0, maxEnd - base)),
    labels,
    entry: labels.has('main') ? labels.get('main') : base,
  };
}
function directiveSize(line, pc, labels) {
  const parts = line.trim().split(/\s+/);
  const name = parts[0].toLowerCase();
  const rest = line.trim().slice(parts[0].length).trim();
  if (name === '.org') return 0;
  if (name === '.align') {
    const n = parseNumber(rest, labels, pc);
    const boundary = 1 << n;
    const aligned = (pc + boundary - 1) & ~(boundary - 1);
    return aligned - pc;
  }
  if (name === '.word') return splitOperands(rest).length * 4;
  if (name === '.half') return splitOperands(rest).length * 2;
  if (name === '.byte') return splitOperands(rest).length;
  if (name === '.space') return parseNumber(rest, labels, pc);
  if (name === '.ascii' || name === '.asciiz') {
    const text = parseStringLiteral(rest);
    return text.length + (name === '.asciiz' ? 1 : 0);
  }
  if (name === '.text' || name === '.data' || name === '.globl' || name === '.global') return 0;
  throw new Error(`unknown directive: ${name}`);
}
function parseStringLiteral(text) {
  const match = text.trim().match(/^"((?:[^"\\]|\\.)*)"$/);
  if (!match) throw new Error(`bad string: ${text}`);
  const raw = match[1];
  const out = [];
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === '\\' && i + 1 < raw.length) {
      const esc = raw[++i];
      if (esc === 'n') out.push(10);
      else if (esc === 't') out.push(9);
      else if (esc === 'r') out.push(13);
      else if (esc === '0') out.push(0);
      else if (esc === '\\') out.push(92);
      else if (esc === '"') out.push(34);
      else out.push(esc.charCodeAt(0));
    } else {
      out.push(raw.charCodeAt(i) & 0xff);
    }
  }
  return out;
}
function emitDirective(line, pc, labels, emit) {
  const parts = line.trim().split(/\s+/);
  const name = parts[0].toLowerCase();
  const rest = line.trim().slice(parts[0].length).trim();
  if (name === '.org' || name === '.text' || name === '.data' ||
    name === '.globl' || name === '.global' || name === '.align') return;
  if (name === '.word') {
    splitOperands(rest).forEach((token, i) => {
      const v = parseNumber(token, labels, pc) >>> 0;
      emit(pc + i * 4, [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >> 24) & 0xff]);
    });
    return;
  }
  if (name === '.half') {
    splitOperands(rest).forEach((token, i) => {
      const v = parseNumber(token, labels, pc) & 0xffff;
      emit(pc + i * 2, [v & 0xff, (v >> 8) & 0xff]);
    });
    return;
  }
  if (name === '.byte') {
    const data = splitOperands(rest).map((token) => parseNumber(token, labels, pc) & 0xff);
    emit(pc, data);
    return;
  }
  if (name === '.space') {
    const n = parseNumber(rest, labels, pc);
    emit(pc, new Array(n).fill(0));
    return;
  }
  if (name === '.ascii' || name === '.asciiz') {
    const data = parseStringLiteral(rest);
    if (name === '.asciiz') data.push(0);
    emit(pc, data);
  }
}
const R_NAMES = {};
for (const [name, funct] of Object.entries(R_TYPE)) R_NAMES[funct] = name;
const I_NAMES = {};
for (const [name, op] of Object.entries(I_TYPE)) I_NAMES[op] = name;
const LS_NAMES = {};
for (const [name, op] of Object.entries(LOAD_STORE)) LS_NAMES[op] = name;
function hex(v, width = 8) {
  return '0x' + (v >>> 0).toString(16).padStart(width, '0');
}
export function disassemble(word, pc = 0) {
  word = word >>> 0;
  const op = word >>> 26;
  const rs = (word >> 21) & 31;
  const rt = (word >> 16) & 31;
  const rd = (word >> 11) & 31;
  const shamt = (word >> 6) & 31;
  const funct = word & 0x3f;
  const imm = word & 0xffff;
  const simm = imm >= 0x8000 ? imm - 0x10000 : imm;
  const R = (i) => '$' + REG_NAMES[i];
  if (word === 0) return 'nop';
  if (op === 0) {
    const name = R_NAMES[funct];
    if (!name) return `.word ${hex(word)}`;
    if (name === 'sll' || name === 'srl' || name === 'sra') {
      return `${name} ${R(rd)}, ${R(rt)}, ${shamt}`;
    }
    if (name === 'sllv' || name === 'srlv' || name === 'srav') {
      return `${name} ${R(rd)}, ${R(rt)}, ${R(rs)}`;
    }
    if (name === 'jr') return `jr ${R(rs)}`;
    if (name === 'jalr') return `jalr ${R(rd)}, ${R(rs)}`;
    if (name === 'syscall' || name === 'break') return `${name} ${(word >> 6) & 0xfffff}`;
    if (name === 'mfhi' || name === 'mflo') return `${name} ${R(rd)}`;
    if (name === 'mthi' || name === 'mtlo') return `${name} ${R(rs)}`;
    if (name === 'mult' || name === 'multu' || name === 'div' || name === 'divu') {
      return `${name} ${R(rs)}, ${R(rt)}`;
    }
    return `${name} ${R(rd)}, ${R(rs)}, ${R(rt)}`;
  }
  if (op === 1) {
    const names = { 0: 'bltz', 1: 'bgez', 16: 'bltzal', 17: 'bgezal' };
    const target = (pc + 4 + (simm << 2)) >>> 0;
    return `${names[rt] || 'regimm'} ${R(rs)}, ${hex(target)}`;
  }
  if (op === 2 || op === 3) {
    const target = (((pc + 4) & 0xf0000000) | ((word & 0x3ffffff) << 2)) >>> 0;
    return `${op === 2 ? 'j' : 'jal'} ${hex(target)}`;
  }
  if (op === 4 || op === 5) {
    const target = (pc + 4 + (simm << 2)) >>> 0;
    return `${op === 4 ? 'beq' : 'bne'} ${R(rs)}, ${R(rt)}, ${hex(target)}`;
  }
  if (op === 6 || op === 7) {
    const target = (pc + 4 + (simm << 2)) >>> 0;
    return `${op === 6 ? 'blez' : 'bgtz'} ${R(rs)}, ${hex(target)}`;
  }
  if (I_NAMES[op]) {
    if (op === 0x0f) return `lui ${R(rt)}, ${hex(imm, 4)}`;
    const logical = op >= 0x0c;
    return `${I_NAMES[op]} ${R(rt)}, ${R(rs)}, ${logical ? hex(imm, 4) : simm}`;
  }
  if (LS_NAMES[op]) {
    return `${LS_NAMES[op]} ${R(rt)}, ${simm}(${R(rs)})`;
  }
  if (op === 0x10 || op === 0x12) {
    const cop = op === 0x10 ? 0 : 2;
    if ((word >>> 25) & 1) {
      if (cop === 0) return (word & 0x3f) === 0x10 ? 'rfe' : `cop0 ${hex(word)}`;
      const cmd = word & 0x3f;
      const name = Object.keys(GTE_OPS).find((k) => GTE_OPS[k] === cmd);
      return name ? `${name}` : `gte ${hex(cmd, 2)}`;
    }
    const names = { 0: 'mfc', 2: 'cfc', 4: 'mtc', 6: 'ctc' };
    return `${names[rs] || 'cop'}${cop} ${R(rt)}, $${rd}`;
  }
  return `.word ${hex(word)}`;
}
export function disassembleRange(bytes, origin = 0x80010000, count = null) {
  const lines = [];
  const total = count === null ? Math.floor(bytes.length / 4) : count;
  for (let i = 0; i < total; i++) {
    const word = (bytes[i * 4] | (bytes[i * 4 + 1] << 8) |
      (bytes[i * 4 + 2] << 16) | (bytes[i * 4 + 3] << 24)) >>> 0;
    const pc = (origin + i * 4) >>> 0;
    lines.push(`${hex(pc)}: ${hex(word)}  ${disassemble(word, pc)}`);
  }
  return lines;
}
