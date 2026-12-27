import { OPCODE_BY_NAME, PAIR_CODE, REG8_CODE } from "./constants.mjs";
import { parseNumber } from "./util.mjs";

export class AssemblerError extends Error {
  constructor(message, line) {
    super(line ? `line ${line}: ${message}` : message);
    this.line = line;
  }
}
const ALU_R = {
  ADD: "ADD_R", ADC: "ADC_R", SUB: "SUB_R", SBC: "SBC_R",
  AND: "AND_R", XOR: "XOR_R", OR: "OR_R", CP: "CP_R",
  MUL: "MUL_R", DIV: "DIV_R", MOD: "MOD_R",
};
const ALU_N = {
  ADD: "ADD_N8", ADC: "ADC_N8", SUB: "SUB_N8", SBC: "SBC_N8",
  AND: "AND_N8", XOR: "XOR_N8", OR: "OR_N8", CP: "CP_N8",
};
const SHIFT_OPS = {
  SLA: "SLA_R", SRA: "SRA_R", SRL: "SRL_R",
  ROL: "ROL_R", ROR: "ROR_R", SWAP: "SWAP_R",
};
const NO_OPERAND = {
  NOP: "NOP", HALT: "HALT", EI: "EI", DI: "DI", RET: "RET",
  RETI: "RETI", RLCA: "RLCA", RRCA: "RRCA", RLA: "RLA", RRA: "RRA",
  CPL: "CPL", SCF: "SCF", CCF: "CCF", DAA: "DAA", STOP: "STOP",
  NEG: "NEG", SEX: "SEX_A", WAIT: "WAIT_VBLANK",
};
export function stripComment(line) {
  let inString = false;
  let inChar = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"' && !inChar && line[i - 1] !== "\\") inString = !inString;
    else if (ch === "'" && !inString && line[i - 1] !== "\\") inChar = !inChar;
    else if (!inString && !inChar && ch === ";") return line.slice(0, i);
    else if (!inString && !inChar && ch === "/" && line[i + 1] === "/") {
      return line.slice(0, i);
    }
  }
  return line;
}
export function splitOperands(text) {
  const parts = [];
  let current = "";
  let depth = 0;
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') inString = !inString;
    if (!inString && (ch === "[" || ch === "(")) depth++;
    if (!inString && (ch === "]" || ch === ")")) depth--;
    if (!inString && depth === 0 && ch === ",") {
      parts.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim() !== "") parts.push(current.trim());
  return parts;
}
export function evalExpression(text, symbols, line = 0, pc = 0) {
  const source = String(text).trim();
  if (source === "") throw new AssemblerError("empty expression", line);
  const tokens = tokenizeExpression(source, line);
  let pos = 0;
  function peek() { return tokens[pos]; }
  function take() { return tokens[pos++]; }
  function parseOr() {
    let value = parseXor();
    while (peek() === "|") { take(); value |= parseXor(); }
    return value;
  }
  function parseXor() {
    let value = parseAnd();
    while (peek() === "^") { take(); value ^= parseAnd(); }
    return value;
  }
  function parseAnd() {
    let value = parseShift();
    while (peek() === "&") { take(); value &= parseShift(); }
    return value;
  }
  function parseShift() {
    let value = parseAdd();
    while (peek() === "<<" || peek() === ">>") {
      const op = take();
      const rhs = parseAdd();
      value = op === "<<" ? value << rhs : value >> rhs;
    }
    return value;
  }
  function parseAdd() {
    let value = parseMul();
    while (peek() === "+" || peek() === "-") {
      const op = take();
      const rhs = parseMul();
      value = op === "+" ? value + rhs : value - rhs;
    }
    return value;
  }
  function parseMul() {
    let value = parseUnary();
    while (peek() === "*" || peek() === "/" || peek() === "%") {
      const op = take();
      const rhs = parseUnary();
      if (op === "*") value *= rhs;
      else if (op === "/") {
        if (rhs === 0) throw new AssemblerError("division by zero", line);
        value = Math.trunc(value / rhs);
      } else {
        if (rhs === 0) throw new AssemblerError("modulo by zero", line);
        value %= rhs;
      }
    }
    return value;
  }
  function parseUnary() {
    if (peek() === "-") { take(); return -parseUnary(); }
    if (peek() === "+") { take(); return parseUnary(); }
    if (peek() === "~") { take(); return ~parseUnary(); }
    if (peek() === "<") { take(); return parseUnary() & 0xff; }
    if (peek() === ">") { take(); return (parseUnary() >> 8) & 0xff; }
    return parseAtom();
  }
  function parseAtom() {
    const token = take();
    if (token === undefined) throw new AssemblerError("unexpected end", line);
    if (token === "(") {
      const value = parseOr();
      if (take() !== ")") throw new AssemblerError("missing )", line);
      return value;
    }
    if (token === "$" || token === "*") return pc;
    if (typeof token === "number") return token;
    if (symbols.has(token)) return symbols.get(token);
    if (symbols.has(token.toUpperCase())) return symbols.get(token.toUpperCase());
    throw new AssemblerError(`unknown symbol ${token}`, line);
  }
  const value = parseOr();
  if (pos < tokens.length) {
    throw new AssemblerError(`trailing token ${tokens[pos]} in ${source}`, line);
  }
  return value;
}
function tokenizeExpression(source, line) {
  const tokens = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (source.startsWith("<<", i) || source.startsWith(">>", i)) {
      tokens.push(source.slice(i, i + 2));
      i += 2;
      continue;
    }
    if ("+-*/%()&|^~<>".includes(ch)) {
      if (ch === "$" && /[0-9a-f]/i.test(source[i + 1] ?? "")) {
        let j = i + 1;
        while (j < source.length && /[0-9a-f]/i.test(source[j])) j++;
        tokens.push(parseInt(source.slice(i + 1, j), 16));
        i = j;
        continue;
      }
      tokens.push(ch);
      i++;
      continue;
    }
    if (ch === "$") {
      let j = i + 1;
      while (j < source.length && /[0-9a-f]/i.test(source[j])) j++;
      if (j > i + 1) tokens.push(parseInt(source.slice(i + 1, j), 16));
      else tokens.push("$");
      i = j;
      continue;
    }
    if (ch === "'") {
      const end = source.indexOf("'", i + 1);
      if (end < 0) throw new AssemblerError("unterminated char", line);
      tokens.push(parseNumber(source.slice(i, end + 1)));
      i = end + 1;
      continue;
    }
    if (/[0-9]/.test(ch)) {
      let j = i;
      while (j < source.length && /[0-9a-fxob]/i.test(source[j])) j++;
      tokens.push(parseNumber(source.slice(i, j)));
      i = j;
      continue;
    }
    if (/[A-Za-z_.]/.test(ch)) {
      let j = i;
      while (j < source.length && /[A-Za-z0-9_.]/.test(source[j])) j++;
      tokens.push(source.slice(i, j));
      i = j;
      continue;
    }
    throw new AssemblerError(`bad character ${ch}`, line);
  }
  return tokens;
}
function isRegister(text) {
  return Object.hasOwn(REG8_CODE, text.toUpperCase()) && text.length === 1;
}
function isPair(text) {
  return Object.hasOwn(PAIR_CODE, text.toUpperCase());
}
function isBracket(text) {
  const t = text.trim();
  return (t.startsWith("[") && t.endsWith("]")) ||
    (t.startsWith("(") && t.endsWith(")"));
}
function bracketInner(text) {
  const trimmed = text.trim();
  return isBracket(trimmed) ? trimmed.slice(1, -1).trim() : trimmed;
}
function instructionSize(mnemonic, operands, line) {
  const opName = resolveOpcodeName(mnemonic, operands, line, true);
  if (opName === null) return 0;
  return OPCODE_BY_NAME[opName].size;
}
function resolveOpcodeName(mnemonic, operands, line, sizing = false) {
  const m = mnemonic.toUpperCase();
  const ops = operands.map((o) => o.trim());
  const up = ops.map((o) => o.toUpperCase());
  if (Object.hasOwn(NO_OPERAND, m) && ops.length === 0) return NO_OPERAND[m];
  if (m === "PUSH" && up[0] === "ALL") return "PUSH_ALL";
  if (m === "POP" && up[0] === "ALL") return "POP_ALL";
  if (m === "LD" && up[0] === "A" && up[1] === "RND") return "LD_A_RND";
  if (m === "EX" && up[0] === "DE" && up[1] === "HL") return "EX_DE_HL";
  if (m === "SWAP" && ops.length === 0) return "SWAP_RR";
  if (m === "RET" && ops.length === 1) return `RET_${up[0]}`;
  if (m === "JP" && up[0] === "[HL]") return "JP_HL";
  if (m === "JP" && ops.length === 2) return `JP_${up[0]}`;
  if (m === "JP" && ops.length === 1) return "JP_ADDR";
  if (m === "JR" && ops.length === 2) return `JR_${up[0]}`;
  if (m === "JR" && ops.length === 1) return "JR_REL";
  if (m === "CALL" && ops.length === 2) return `CALL_${up[0]}`;
  if (m === "CALL" && ops.length === 1) return "CALL_ADDR";
  if (m === "DJNZ") return "DJNZ";
  if (m === "LOOP") return "LOOP_C";
  if (m === "PUSH") return "PUSH_RR";
  if (m === "POP") return "POP_RR";
  if (m === "RST") return "RST";
  if (m === "IN") return "IN_A_PORT";
  if (m === "OUT") return "OUT_PORT_A";
  if (Object.hasOwn(SHIFT_OPS, m)) return SHIFT_OPS[m];
  if (m === "BIT") return "BIT_R";
  if (m === "RES") return "RES_R";
  if (m === "SET") return "SET_R";
  if (m === "INC" || m === "DEC") {
    if (isPair(up[0])) return `${m}_RR`;
    if (isBracket(ops[0]) && bracketInner(ops[0]).toUpperCase() !== "HL") {
      return `${m}_ADDR`;
    }
    return `${m}_R`;
  }
  if (Object.hasOwn(ALU_R, m)) {
    const operand = ops.length === 2 ? ops[1] : ops[0];
    const operandUp = operand.toUpperCase();
    if (m === "ADD" && up[0] === "HL") return "ADD_HL_RR";
    if (m === "ADD" && up[0] === "SP") return "ADD_SP_E8";
    if (isRegister(operandUp) || operandUp === "[HL]") return ALU_R[m];
    if (Object.hasOwn(ALU_N, m)) return ALU_N[m];
    throw new AssemblerError(`${m} needs register operand`, line);
  }
  if (m === "LD") return resolveLoad(ops, up, line);
  if (sizing) return null;
  throw new AssemblerError(`unknown instruction ${mnemonic} ${ops.join(",")}`, line);
}
function resolveLoad(ops, up, line) {
  if (ops.length !== 2) throw new AssemblerError("LD needs two operands", line);
  const [dst, src] = ops;
  const [dstUp, srcUp] = up;
  if (dstUp === "SP" && srcUp === "HL") return "LD_SP_HL";
  if (dstUp === "HL" && /^SP[+-]/.test(srcUp)) return "LD_HL_SP_E8";
  if (isBracket(dst) && srcUp === "SP") return "LD_ADDR_SP";
  if (dstUp === "HL" && isBracket(src)) return "LD_HL_ADDR";
  if (isBracket(dst) && srcUp === "HL") return "LD_ADDR_HL";
  if (dstUp === "A" && /^\[IO\+/.test(srcUp)) return "LD_A_IO";
  if (/^\[IO\+/.test(dstUp) && srcUp === "A") return "LD_IO_A";
  const indexedDst = /^\[(IX|IY)([+-].+)?\]$/.exec(dstUp);
  const indexedSrc = /^\[(IX|IY)([+-].+)?\]$/.exec(srcUp);
  if (isRegister(dstUp) && indexedSrc) {
    return indexedSrc[1] === "IX" ? "LD_R_IXD" : "LD_R_IYD";
  }
  if (indexedDst && isRegister(srcUp)) {
    return indexedDst[1] === "IX" ? "LD_IXD_R" : "LD_IYD_R";
  }
  if (isRegister(dstUp) && srcUp === "[HL]") return "LD_R_HL";
  if (dstUp === "[HL]" && isRegister(srcUp)) return "LD_HL_R";
  if (isRegister(dstUp) && (srcUp === "[HL+]" || srcUp === "[HLI]")) return "LD_R_HLI";
  if ((dstUp === "[HL+]" || dstUp === "[HLI]") && isRegister(srcUp)) return "LD_HLI_R";
  if (isRegister(dstUp) && (srcUp === "[HL-]" || srcUp === "[HLD]")) return "LD_R_HLD";
  if ((dstUp === "[HL-]" || dstUp === "[HLD]") && isRegister(srcUp)) return "LD_HLD_R";
  if (isRegister(dstUp) && srcUp === "[DE]") return "LD_R_DE";
  if (dstUp === "[DE]" && isRegister(srcUp)) return "LD_DE_R";
  if (isRegister(dstUp) && srcUp === "[BC]") return "LD_R_BC";
  if (dstUp === "[BC]" && isRegister(srcUp)) return "LD_BC_R";
  if (isPair(dstUp) && !isBracket(src)) return "LD_RR_N16";
  if (isRegister(dstUp) && isRegister(srcUp)) return "LD_R_R";
  if (isRegister(dstUp) && isBracket(src)) return "LD_R_ADDR";
  if (isBracket(dst) && isRegister(srcUp)) return "LD_ADDR_R";
  if (isBracket(dst) && !isRegister(srcUp)) return "LD_ADDR_N8";
  if (isRegister(dstUp)) return "LD_R_N8";
  throw new AssemblerError(`bad LD ${dst},${src}`, line);
}
export class Assembler {
  constructor(options = {}) {
    this.origin = options.origin ?? 0;
    this.symbols = new Map(Object.entries(options.symbols ?? {}));
    this.listing = [];
    this.warnings = [];
  }
  assemble(source) {
    const lines = String(source).split(/\r?\n/);
    const items = this.parseLines(lines);
    this.firstPass(items);
    return this.secondPass(items);
  }
  parseLines(lines) {
    const items = [];
    let currentLabel = "";
    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i];
      let text = stripComment(raw).trim();
      if (text === "") continue;
      let label = null;
      const labelMatch = /^([A-Za-z_.][A-Za-z0-9_.]*):\s*(.*)$/.exec(text);
      if (labelMatch) {
        label = labelMatch[1];
        if (!label.startsWith(".")) currentLabel = label;
        else label = currentLabel + label;
        text = labelMatch[2].trim();
      }
      const equMatch = /^([A-Za-z_.][A-Za-z0-9_.]*)\s+(?:EQU|=)\s+(.+)$/i.exec(text);
      if (equMatch && !label) {
        items.push({
          line: i + 1, raw, label: equMatch[1],
          mnemonic: "EQU", operands: [equMatch[2]],
        });
        continue;
      }
      if (text === "") {
        items.push({ line: i + 1, raw, label, mnemonic: null, operands: [] });
        continue;
      }
      const space = text.search(/\s/);
      const mnemonic = (space < 0 ? text : text.slice(0, space)).toUpperCase();
      const rest = space < 0 ? "" : text.slice(space + 1).trim();
      const operands = rest === "" ? [] : splitOperands(rest);
      items.push({ line: i + 1, raw, label, mnemonic, operands, scope: currentLabel });
    }
    return items;
  }
  scoped(name, scope) {
    if (name.startsWith(".") && scope) return scope + name;
    return name;
  }
  firstPass(items) {
    let pc = this.origin;
    for (const item of items) {
      item.address = pc;
      if (item.label && item.mnemonic !== "EQU") {
        if (this.symbols.has(item.label)) {
          throw new AssemblerError(`duplicate label ${item.label}`, item.line);
        }
        this.symbols.set(item.label, pc);
      }
      if (!item.mnemonic) continue;
      const m = item.mnemonic;
      if (m === "EQU") {
        this.symbols.set(item.label, evalExpression(
          item.operands[0], this.symbols, item.line, pc));
      } else if (m === "ORG") {
        pc = evalExpression(item.operands[0], this.symbols, item.line, pc) & 0xffff;
        item.address = pc;
      } else if (m === "DB" || m === "BYTE") {
        pc += this.dbSize(item);
      } else if (m === "DW" || m === "WORD") {
        pc += item.operands.length * 2;
      } else if (m === "DS" || m === "FILL") {
        pc += evalExpression(item.operands[0], this.symbols, item.line, pc);
      } else if (m === "TEXT" || m === "STRING") {
        pc += this.stringOperand(item).length + 1;
      } else if (m === "ALIGN") {
        const align = evalExpression(item.operands[0], this.symbols, item.line, pc);
        pc = Math.ceil(pc / align) * align;
        item.address = pc;
      } else if (m === "INCLUDE" || m === "END") {
        continue;
      } else {
        pc += instructionSize(m, item.operands, item.line);
      }
      if (pc > 0x10000) throw new AssemblerError("program exceeds 64K", item.line);
    }
    this.endAddress = pc;
  }
  dbSize(item) {
    let size = 0;
    for (const operand of item.operands) {
      if (/^".*"$/.test(operand.trim())) size += operand.trim().length - 2;
      else size += 1;
    }
    return size;
  }
  stringOperand(item) {
    const text = item.operands.join(",").trim();
    const match = /^"((?:\\.|[^"\\])*)"$/.exec(text);
    if (!match) throw new AssemblerError("expected quoted string", item.line);
    return match[1]
      .replace(/\\n/g, "\n").replace(/\\r/g, "\r")
      .replace(/\\t/g, "\t").replace(/\\0/g, "\0")
      .replace(/\\\\/g, "\\").replace(/\\"/g, '"');
  }
  secondPass(items) {
    const output = new Map();
    let pc = this.origin;
    let minAddress = Infinity;
    let maxAddress = 0;
    const emit = (byte) => {
      output.set(pc, byte & 0xff);
      minAddress = Math.min(minAddress, pc);
      maxAddress = Math.max(maxAddress, pc + 1);
      pc = (pc + 1) & 0xffff;
    };
    const emit16 = (value) => {
      emit(value & 0xff);
      emit((value >> 8) & 0xff);
    };
    this.listing = [];
    for (const item of items) {
      if (!item.mnemonic) continue;
      const m = item.mnemonic;
      const startPc = m === "ORG" || m === "ALIGN" ? item.address : pc;
      if (m === "ORG" || m === "ALIGN") pc = item.address;
      else if (m === "EQU" || m === "END" || m === "INCLUDE") continue;
      else if (m === "DB" || m === "BYTE") {
        for (const operand of item.operands) {
          const trimmed = operand.trim();
          if (/^".*"$/.test(trimmed)) {
            for (const ch of trimmed.slice(1, -1)) emit(ch.charCodeAt(0));
          } else {
            emit(this.evalOperand(operand, item, pc));
          }
        }
      } else if (m === "DW" || m === "WORD") {
        for (const operand of item.operands) {
          emit16(this.evalOperand(operand, item, pc));
        }
      } else if (m === "DS" || m === "FILL") {
        const count = evalExpression(item.operands[0], this.symbols, item.line, pc);
        const fill = item.operands[1]
          ? this.evalOperand(item.operands[1], item, pc) : 0;
        for (let i = 0; i < count; i++) emit(fill);
      } else if (m === "TEXT" || m === "STRING") {
        for (const ch of this.stringOperand(item)) emit(ch.charCodeAt(0));
        emit(0);
      } else {
        this.encodeInstruction(item, pc, emit, emit16);
      }
      this.listing.push({
        line: item.line, address: startPc, source: item.raw.trim(),
        bytes: [...output.entries()]
          .filter(([addr]) => addr >= startPc && addr < pc)
          .sort((a, b) => a[0] - b[0]).map(([, byte]) => byte),
      });
    }
    if (minAddress === Infinity) {
      return {
        bytes: new Uint8Array(0), origin: this.origin,
        symbols: Object.fromEntries(this.symbols), listing: this.listing,
      };
    }
    const bytes = new Uint8Array(maxAddress - minAddress);
    for (const [addr, byte] of output) bytes[addr - minAddress] = byte;
    return {
      bytes, origin: minAddress, endAddress: maxAddress,
      symbols: Object.fromEntries(this.symbols), listing: this.listing,
      warnings: this.warnings,
    };
  }
  evalOperand(text, item, pc) {
    const scopedText = text.replace(
      /(^|[^A-Za-z0-9_])(\.[A-Za-z_][A-Za-z0-9_]*)/g,
      (match, prefix, local) => prefix + (item.scope ?? "") + local,
    );
    return evalExpression(scopedText, this.symbols, item.line, pc);
  }
  encodeInstruction(item, pc, emit, emit16) {
    const opName = resolveOpcodeName(item.mnemonic, item.operands, item.line);
    const op = OPCODE_BY_NAME[opName];
    if (!op) throw new AssemblerError(`no opcode for ${opName}`, item.line);
    emit(op.code);
    const ops = item.operands;
    const up = ops.map((o) => o.toUpperCase());
    const valueOf = (text) => this.evalOperand(text, item, pc);
    switch (op.operands) {
      case "": return;
      case "r": {
        const regText = ops.length === 2 && !isRegister(up[1]) && up[1] !== "[HL]"
          ? ops[0] : ops[ops.length - 1];
        emit(regText.toUpperCase() === "[HL]" ? 7 : REG8_CODE[regText.toUpperCase()]);
        return;
      }
      case "rr": {
        const pairText = up.find((o) => isPair(o)) ?? up[0];
        emit(PAIR_CODE[pairText]);
        return;
      }
      case "n8": case "port": case "e8": {
        const operand = op.operands === "port"
          ? (ops.find((o) => isBracket(o)) ?? ops[ops.length - 1])
          : ops[ops.length - 1];
        emit(valueOf(bracketInner(operand).replace(/^IO\+/i, "").replace(/^SP/, "0")) & 0xff);
        return;
      }
      case "n16": case "addr": {
        const operand = ops.find((o) => !["NZ", "Z", "NC", "C"].includes(o.toUpperCase())) ?? ops[0];
        emit16(valueOf(bracketInner(operand)) & 0xffff);
        return;
      }
      case "rel": {
        const operand = ops[ops.length - 1];
        const target = valueOf(operand);
        let offset = target - (pc + op.size);
        if (offset > 32767) offset -= 65536;
        if (offset < -32768) offset += 65536;
        if (offset < -128 || offset > 127) {
          throw new AssemblerError(`relative jump out of range ${offset}`, item.line);
        }
        emit(offset & 0xff);
        return;
      }
      case "r,n8":
        emit(REG8_CODE[up[0]]);
        emit(valueOf(ops[1]) & 0xff);
        return;
      case "r,r":
        emit((REG8_CODE[up[0]] << 4) | REG8_CODE[up[1]]);
        return;
      case "r,addr":
        emit(REG8_CODE[up[0]]);
        emit16(valueOf(bracketInner(ops[1])) & 0xffff);
        return;
      case "addr,r":
        emit(REG8_CODE[up[1]]);
        emit16(valueOf(bracketInner(ops[0])) & 0xffff);
        return;
      case "rr,n16":
        emit(PAIR_CODE[up[0]]);
        emit16(valueOf(ops[1]) & 0xffff);
        return;
      case "r,hl": case "r,hli": case "r,hld": case "r,de": case "r,bc":
        emit(REG8_CODE[up[0]]);
        return;
      case "hl,r": case "hli,r": case "hld,r": case "de,r": case "bc,r":
        emit(REG8_CODE[up[1]]);
        return;
      case "bit,r": {
        const bit = valueOf(ops[0]) & 7;
        const reg = up[1] === "[HL]" ? 7 : REG8_CODE[up[1]];
        emit((bit << 4) | reg);
        return;
      }
      case "r,d8": {
        emit(REG8_CODE[up[0]]);
        const inner = bracketInner(ops[1]);
        const disp = inner.replace(/^(IX|IY)/i, "") || "0";
        emit(valueOf(disp) & 0xff);
        return;
      }
      case "d8,r": {
        const inner = bracketInner(ops[0]);
        const disp = inner.replace(/^(IX|IY)/i, "") || "0";
        emit(valueOf(disp) & 0xff);
        emit(REG8_CODE[up[1]]);
        return;
      }
      case "addr,n8":
        emit16(valueOf(bracketInner(ops[0])) & 0xffff);
        emit(valueOf(ops[1]) & 0xff);
        return;
      default:
        throw new AssemblerError(`cannot encode ${op.operands}`, item.line);
    }
  }
}
export function assemble(source, options = {}) {
  return new Assembler(options).assemble(source);
}
export function formatListing(result) {
  return result.listing.map((entry) => {
    const bytes = entry.bytes.map((b) => b.toString(16).padStart(2, "0")).join(" ");
    return `${entry.address.toString(16).padStart(4, "0")}  ${bytes.padEnd(14)} ${entry.source}`;
  }).join("\n");
}
