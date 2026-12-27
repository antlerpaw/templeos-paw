import { OPCODES, OPCODE_BY_CODE, opcodeFor, modesFor } from "./cpu.mjs";
export class AsmError extends Error {
  constructor(message, line = null) {
    super(line === null ? message : `line ${line}: ${message}`);
    this.name = "AsmError";
    this.line = line;
  }
}
export function parseNumber(token) {
  const text = String(token).trim();
  if (/^\$[0-9a-fA-F]+$/.test(text)) return Number.parseInt(text.slice(1), 16);
  if (/^%[01]+$/.test(text)) return Number.parseInt(text.slice(1), 2);
  if (/^0x[0-9a-fA-F]+$/i.test(text)) return Number.parseInt(text.slice(2), 16);
  if (/^0b[01]+$/i.test(text)) return Number.parseInt(text.slice(2), 2);
  if (/^-?\d+$/.test(text)) return Number.parseInt(text, 10);
  if (/^'(.)'$/.test(text)) return text.charCodeAt(1);
  return null;
}
export function tokenizeExpression(text) {
  const tokens = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === " " || ch === "\t") {
      i += 1;
      continue;
    }
    if ("+-*/()<>|&^~".includes(ch)) {
      tokens.push({ type: "op", value: ch });
      i += 1;
      continue;
    }
    if (ch === "$" || ch === "%") {
      let j = i + 1;
      while (j < text.length && /[0-9a-fA-F]/.test(text[j])) j += 1;
      tokens.push({ type: "number", value: parseNumber(text.slice(i, j)) });
      i = j;
      continue;
    }
    if (/[0-9]/.test(ch)) {
      let j = i;
      while (j < text.length && /[0-9a-fA-FxXbB]/.test(text[j])) j += 1;
      tokens.push({ type: "number", value: parseNumber(text.slice(i, j)) });
      i = j;
      continue;
    }
    if (/[A-Za-z_.]/.test(ch)) {
      let j = i;
      while (j < text.length && /[A-Za-z0-9_.]/.test(text[j])) j += 1;
      tokens.push({ type: "symbol", value: text.slice(i, j) });
      i = j;
      continue;
    }
    if (ch === "'") {
      const end = text.indexOf("'", i + 1);
      if (end === -1) throw new AsmError(`unterminated character literal in '${text}'`);
      tokens.push({ type: "number", value: text.charCodeAt(i + 1) });
      i = end + 1;
      continue;
    }
    throw new AsmError(`unexpected character '${ch}' in expression '${text}'`);
  }
  return tokens;
}
export class ExpressionParser {
  constructor(text, symbols, pc = 0, allowUndefined = false) {
    this.tokens = tokenizeExpression(text);
    this.position = 0;
    this.symbols = symbols;
    this.pc = pc;
    this.allowUndefined = allowUndefined;
    this.usedUndefined = false;
  }
  peek() {
    return this.tokens[this.position] ?? null;
  }
  consume() {
    const token = this.tokens[this.position];
    this.position += 1;
    return token;
  }
  expectOp(op) {
    const token = this.consume();
    if (!token || token.type !== "op" || token.value !== op) {
      throw new AsmError(`expected '${op}' in expression`);
    }
  }
  parse() {
    const value = this.parseBitwise();
    if (this.position < this.tokens.length) {
      throw new AsmError("trailing tokens in expression");
    }
    return value;
  }
  parseBitwise() {
    let value = this.parseAddSub();
    for (;;) {
      const token = this.peek();
      if (!token || token.type !== "op" || !"|&^".includes(token.value)) break;
      this.consume();
      const rhs = this.parseAddSub();
      if (token.value === "|") value = value | rhs;
      else if (token.value === "&") value = value & rhs;
      else value = value ^ rhs;
    }
    return value;
  }
  parseAddSub() {
    let value = this.parseMulDiv();
    for (;;) {
      const token = this.peek();
      if (!token || token.type !== "op" || (token.value !== "+" && token.value !== "-")) break;
      this.consume();
      const rhs = this.parseMulDiv();
      value = token.value === "+" ? value + rhs : value - rhs;
    }
    return value;
  }
  parseMulDiv() {
    let value = this.parseUnary();
    for (;;) {
      const token = this.peek();
      if (!token || token.type !== "op" || (token.value !== "*" && token.value !== "/")) break;
      this.consume();
      const rhs = this.parseUnary();
      if (token.value === "*") value = value * rhs;
      else {
        if (rhs === 0) throw new AsmError("division by zero in expression");
        value = Math.trunc(value / rhs);
      }
    }
    return value;
  }
  parseUnary() {
    const token = this.peek();
    if (token && token.type === "op") {
      if (token.value === "-") {
        this.consume();
        return -this.parseUnary();
      }
      if (token.value === "~") {
        this.consume();
        return ~this.parseUnary();
      }
      if (token.value === "<") {
        this.consume();
        return this.parseUnary() & 0xff;
      }
      if (token.value === ">") {
        this.consume();
        return (this.parseUnary() >> 8) & 0xff;
      }
      if (token.value === "+") {
        this.consume();
        return this.parseUnary();
      }
    }
    return this.parsePrimary();
  }
  parsePrimary() {
    const token = this.consume();
    if (!token) throw new AsmError("unexpected end of expression");
    if (token.type === "number") {
      if (token.value === null) throw new AsmError("bad numeric literal");
      return token.value;
    }
    if (token.type === "symbol") {
      if (token.value === "*") return this.pc;
      if (this.symbols.has(token.value)) return this.symbols.get(token.value);
      if (this.allowUndefined) {
        this.usedUndefined = true;
        return 0;
      }
      throw new AsmError(`undefined symbol: ${token.value}`);
    }
    if (token.type === "op" && token.value === "(") {
      const value = this.parseBitwise();
      this.expectOp(")");
      return value;
    }
    throw new AsmError(`unexpected token '${token.value}' in expression`);
  }
}
export function evaluateExpression(text, symbols = new Map(), pc = 0, allowUndefined = false) {
  const parser = new ExpressionParser(text, symbols, pc, allowUndefined);
  const value = parser.parse();
  return { value, usedUndefined: parser.usedUndefined };
}
function stripComment(line) {
  let inString = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"' && line[i - 1] !== "\\") inString = !inString;
    if (!inString && ch === ";") return line.slice(0, i);
  }
  return line;
}
function splitOperands(text) {
  const parts = [];
  let depth = 0;
  let inString = false;
  let current = "";
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '"' && text[i - 1] !== "\\") inString = !inString;
    if (!inString) {
      if (ch === "(") depth += 1;
      if (ch === ")") depth -= 1;
      if (ch === "," && depth === 0) {
        parts.push(current.trim());
        current = "";
        continue;
      }
    }
    current += ch;
  }
  if (current.trim() !== "" || parts.length > 0) parts.push(current.trim());
  return parts;
}
export function detectMode(mnemonic, operand, symbols, pc) {
  const available = modesFor(mnemonic);
  if (available.length === 0) throw new AsmError(`unknown mnemonic: ${mnemonic}`);
  const text = (operand ?? "").trim();
  if (text === "") {
    if (available.includes("imp")) return { mode: "imp", expression: null };
    if (available.includes("acc")) return { mode: "acc", expression: null };
    throw new AsmError(`${mnemonic} requires an operand`);
  }
  const upper = text.toUpperCase();
  if (upper === "A" && available.includes("acc")) {
    return { mode: "acc", expression: null };
  }
  if (text.startsWith("#")) {
    if (!available.includes("imm")) throw new AsmError(`${mnemonic} has no immediate mode`);
    return { mode: "imm", expression: text.slice(1).trim() };
  }
  const indirectX = /^\(\s*(.+?)\s*,\s*[Xx]\s*\)$/.exec(text);
  if (indirectX) {
    if (!available.includes("izx")) throw new AsmError(`${mnemonic} has no (zp,X) mode`);
    return { mode: "izx", expression: indirectX[1] };
  }
  const indirectY = /^\(\s*(.+?)\s*\)\s*,\s*[Yy]$/.exec(text);
  if (indirectY) {
    if (!available.includes("izy")) throw new AsmError(`${mnemonic} has no (zp),Y mode`);
    return { mode: "izy", expression: indirectY[1] };
  }
  const indirect = /^\(\s*(.+?)\s*\)$/.exec(text);
  if (indirect) {
    if (!available.includes("ind")) throw new AsmError(`${mnemonic} has no indirect mode`);
    return { mode: "ind", expression: indirect[1] };
  }
  const indexedX = /^(.+?)\s*,\s*[Xx]$/.exec(text);
  if (indexedX) {
    return chooseZeroPageOrAbsolute(mnemonic, indexedX[1], "zpx", "abx", symbols, pc);
  }
  const indexedY = /^(.+?)\s*,\s*[Yy]$/.exec(text);
  if (indexedY) {
    return chooseZeroPageOrAbsolute(mnemonic, indexedY[1], "zpy", "aby", symbols, pc);
  }
  if (available.includes("rel")) {
    return { mode: "rel", expression: text };
  }
  return chooseZeroPageOrAbsolute(mnemonic, text, "zp", "abs", symbols, pc);
}
function chooseZeroPageOrAbsolute(mnemonic, expression, zpMode, absMode, symbols, pc) {
  const available = modesFor(mnemonic);
  const forcedZp = expression.trim().startsWith("<");
  const { value, usedUndefined } = evaluateExpression(expression, symbols, pc, true);
  const fitsZp = !usedUndefined && value >= 0 && value <= 0xff;
  if (available.includes(zpMode) && (fitsZp || forcedZp)) {
    return { mode: zpMode, expression };
  }
  if (available.includes(absMode)) {
    return { mode: absMode, expression };
  }
  if (available.includes(zpMode)) {
    return { mode: zpMode, expression };
  }
  throw new AsmError(`${mnemonic} has no ${zpMode}/${absMode} mode for '${expression}'`);
}
export class Assembler {
  constructor(options = {}) {
    this.origin = options.origin ?? 0x8000;
    this.symbols = new Map();
    this.output = new Map();
    this.minAddress = Infinity;
    this.maxAddress = -Infinity;
    this.listing = [];
    this.errors = [];
  }
  emit(address, byte) {
    this.output.set(address & 0xffff, byte & 0xff);
    if (address < this.minAddress) this.minAddress = address;
    if (address > this.maxAddress) this.maxAddress = address;
  }
  assemble(source) {
    const lines = String(source).split(/\r?\n/);
    this.runPass(lines, 1);
    this.output = new Map();
    this.minAddress = Infinity;
    this.maxAddress = -Infinity;
    this.listing = [];
    this.runPass(lines, 2);
    if (this.minAddress === Infinity) {
      return {
        bytes: new Uint8Array(0),
        origin: this.origin,
        symbols: new Map(this.symbols),
        listing: this.listing,
        size: 0,
      };
    }
    const size = this.maxAddress - this.minAddress + 1;
    const bytes = new Uint8Array(size);
    for (const [address, byte] of this.output.entries()) {
      bytes[address - this.minAddress] = byte;
    }
    return {
      bytes,
      origin: this.minAddress,
      symbols: new Map(this.symbols),
      listing: this.listing,
      size,
    };
  }
  runPass(lines, pass) {
    let pc = this.origin;
    let localScope = "";
    for (let index = 0; index < lines.length; index += 1) {
      const lineNumber = index + 1;
      let text = stripComment(lines[index]).trim();
      if (text === "") continue;
      try {
        const labelMatch = /^(\.?[A-Za-z_][A-Za-z0-9_.]*)\s*:\s*(.*)$/.exec(text);
        if (labelMatch) {
          const label = labelMatch[1];
          if (!label.startsWith(".")) localScope = label;
          const fullName = label.startsWith(".") ? `${localScope}${label}` : label;
          if (pass === 1) {
            if (this.symbols.has(fullName)) {
              throw new AsmError(`duplicate label: ${fullName}`, lineNumber);
            }
            this.symbols.set(fullName, pc);
          }
          text = labelMatch[2].trim();
          if (text === "") continue;
        }
        const equateMatch = /^([A-Za-z_][A-Za-z0-9_.]*)\s*=\s*(.+)$/.exec(text);
        if (equateMatch && pass === 1) {
          const { value } = evaluateExpression(equateMatch[2], this.symbols, pc, false);
          this.symbols.set(equateMatch[1], value);
          continue;
        }
        if (equateMatch && pass === 2) continue;
        pc = this.processStatement(text, pc, pass, lineNumber, localScope);
      } catch (error) {
        if (error instanceof AsmError && error.line === null) error.line = lineNumber;
        if (error instanceof AsmError && !error.message.startsWith("line ")) {
          error.message = `line ${lineNumber}: ${error.message}`;
        }
        throw error;
      }
    }
    return pc;
  }
  resolveSymbolScope(expression, localScope) {
    if (!localScope) return expression;
    return expression.replace(/(?<![A-Za-z0-9_])\.[A-Za-z_][A-Za-z0-9_]*/g, (match) => `${localScope}${match}`);
  }
  processStatement(text, pc, pass, lineNumber, localScope) {
    const parts = /^(\S+)(?:\s+(.*))?$/.exec(text);
    const head = parts[1];
    const rest = (parts[2] ?? "").trim();
    const directive = head.toLowerCase();
    if (directive === ".org" || directive === "org") {
      const { value } = evaluateExpression(rest, this.symbols, pc, pass === 1);
      return value & 0xffff;
    }
    if (directive === ".byte" || directive === "db" || directive === ".db") {
      return this.emitBytes(rest, pc, pass, localScope);
    }
    if (directive === ".word" || directive === "dw" || directive === ".dw" || directive === ".addr") {
      return this.emitWords(rest, pc, pass, localScope);
    }
    if (directive === ".text" || directive === ".ascii" || directive === ".asciiz") {
      return this.emitText(rest, pc, pass, directive === ".asciiz");
    }
    if (directive === ".res" || directive === ".ds" || directive === "ds") {
      const operands = splitOperands(rest);
      const count = evaluateExpression(operands[0], this.symbols, pc, false).value;
      const fill = operands[1] ? evaluateExpression(operands[1], this.symbols, pc, pass === 1).value : 0;
      if (pass === 2) {
        for (let i = 0; i < count; i += 1) this.emit(pc + i, fill);
      }
      return pc + count;
    }
    if (directive === ".align") {
      const alignment = evaluateExpression(rest, this.symbols, pc, false).value;
      if (alignment <= 0 || (alignment & (alignment - 1)) !== 0) {
        throw new AsmError(".align requires a power of two", lineNumber);
      }
      const aligned = (pc + alignment - 1) & ~(alignment - 1);
      if (pass === 2) {
        for (let address = pc; address < aligned; address += 1) this.emit(address, 0);
      }
      return aligned;
    }
    if (directive === ".equ" || directive === ".set") {
      const operands = splitOperands(rest);
      if (pass === 1) {
        const value = evaluateExpression(operands[1], this.symbols, pc, false).value;
        this.symbols.set(operands[0], value);
      }
      return pc;
    }
    if (directive === ".include" || directive === ".incbin") {
      throw new AsmError(`${directive} is not supported by the in-memory assembler`, lineNumber);
    }
    const mnemonic = head.toUpperCase();
    if (modesFor(mnemonic).length === 0) {
      throw new AsmError(`unknown instruction or directive: ${head}`, lineNumber);
    }
    const operand = this.resolveSymbolScope(rest, localScope);
    const { mode, expression } = detectMode(mnemonic, operand, this.symbols, pc);
    const entry = opcodeFor(mnemonic, mode);
    if (!entry) throw new AsmError(`no opcode for ${mnemonic} ${mode}`, lineNumber);
    if (pass === 2) {
      this.emitInstruction(entry, expression, pc, lineNumber);
      this.listing.push({
        address: pc,
        bytes: Array.from({ length: entry.size }, (_, i) => this.output.get(pc + i) ?? 0),
        source: text,
        line: lineNumber,
      });
    }
    return pc + entry.size;
  }
  emitBytes(rest, pc, pass, localScope) {
    const operands = splitOperands(this.resolveSymbolScope(rest, localScope));
    let address = pc;
    for (const operand of operands) {
      if (operand.startsWith('"')) {
        const stringValue = this.parseStringLiteral(operand);
        for (const ch of stringValue) {
          if (pass === 2) this.emit(address, ch.charCodeAt(0));
          address += 1;
        }
        continue;
      }
      const { value } = evaluateExpression(operand, this.symbols, pc, pass === 1);
      if (pass === 2) {
        if (value < -128 || value > 255) throw new AsmError(`.byte value out of range: ${value}`);
        this.emit(address, value);
      }
      address += 1;
    }
    return address;
  }
  emitWords(rest, pc, pass, localScope) {
    const operands = splitOperands(this.resolveSymbolScope(rest, localScope));
    let address = pc;
    for (const operand of operands) {
      const { value } = evaluateExpression(operand, this.symbols, pc, pass === 1);
      if (pass === 2) {
        this.emit(address, value & 0xff);
        this.emit(address + 1, (value >> 8) & 0xff);
      }
      address += 2;
    }
    return address;
  }
  emitText(rest, pc, pass, nullTerminated) {
    const value = this.parseStringLiteral(rest.trim());
    let address = pc;
    for (const ch of value) {
      if (pass === 2) this.emit(address, ch.charCodeAt(0));
      address += 1;
    }
    if (nullTerminated) {
      if (pass === 2) this.emit(address, 0);
      address += 1;
    }
    return address;
  }
  parseStringLiteral(text) {
    const match = /^"((?:[^"\\]|\\.)*)"$/.exec(text);
    if (!match) throw new AsmError(`bad string literal: ${text}`);
    return match[1].replace(/\\(.)/g, (whole, ch) => {
      if (ch === "n") return "\n";
      if (ch === "t") return "\t";
      if (ch === "r") return "\r";
      if (ch === "0") return "\0";
      return ch;
    });
  }
  emitInstruction(entry, expression, pc, lineNumber) {
    this.emit(pc, entry.opcode);
    if (entry.size === 1) return;
    const { value } = evaluateExpression(expression, this.symbols, pc, false);
    if (entry.mode === "rel") {
      const offset = value - (pc + 2);
      if (offset < -128 || offset > 127) {
        throw new AsmError(`branch target out of range: offset ${offset}`, lineNumber);
      }
      this.emit(pc + 1, offset & 0xff);
      return;
    }
    if (entry.size === 2) {
      if (entry.mode === "imm") {
        if (value < -128 || value > 255) {
          throw new AsmError(`immediate value out of range: ${value}`, lineNumber);
        }
      } else if (value < 0 || value > 0xff) {
        throw new AsmError(`zero-page address out of range: ${value}`, lineNumber);
      }
      this.emit(pc + 1, value & 0xff);
      return;
    }
    this.emit(pc + 1, value & 0xff);
    this.emit(pc + 2, (value >> 8) & 0xff);
  }
}
export function assemble(source, options = {}) {
  return new Assembler(options).assemble(source);
}
export function formatHex(value, width) {
  return value.toString(16).toUpperCase().padStart(width, "0");
}
export function disassembleOne(bytes, address = 0, offset = 0) {
  const opcode = bytes[offset] ?? 0;
  const entry = OPCODE_BY_CODE.get(opcode);
  if (!entry) {
    return {
      address,
      opcode,
      mnemonic: "???",
      mode: "imp",
      size: 1,
      operand: null,
      text: `.byte $${formatHex(opcode, 2)}`,
      cycles: 0,
    };
  }
  const operandByte = bytes[offset + 1] ?? 0;
  const operandWord = operandByte | ((bytes[offset + 2] ?? 0) << 8);
  let operandText = "";
  let operand = null;
  switch (entry.mode) {
    case "imp":
      operandText = "";
      break;
    case "acc":
      operandText = "A";
      break;
    case "imm":
      operand = operandByte;
      operandText = `#$${formatHex(operandByte, 2)}`;
      break;
    case "zp":
      operand = operandByte;
      operandText = `$${formatHex(operandByte, 2)}`;
      break;
    case "zpx":
      operand = operandByte;
      operandText = `$${formatHex(operandByte, 2)},X`;
      break;
    case "zpy":
      operand = operandByte;
      operandText = `$${formatHex(operandByte, 2)},Y`;
      break;
    case "abs":
      operand = operandWord;
      operandText = `$${formatHex(operandWord, 4)}`;
      break;
    case "abx":
      operand = operandWord;
      operandText = `$${formatHex(operandWord, 4)},X`;
      break;
    case "aby":
      operand = operandWord;
      operandText = `$${formatHex(operandWord, 4)},Y`;
      break;
    case "ind":
      operand = operandWord;
      operandText = `($${formatHex(operandWord, 4)})`;
      break;
    case "izx":
      operand = operandByte;
      operandText = `($${formatHex(operandByte, 2)},X)`;
      break;
    case "izy":
      operand = operandByte;
      operandText = `($${formatHex(operandByte, 2)}),Y`;
      break;
    case "rel": {
      const signed = operandByte & 0x80 ? operandByte - 0x100 : operandByte;
      operand = (address + 2 + signed) & 0xffff;
      operandText = `$${formatHex(operand, 4)}`;
      break;
    }
    default:
      operandText = "";
      break;
  }
  return {
    address,
    opcode,
    mnemonic: entry.mnemonic,
    mode: entry.mode,
    size: entry.size,
    operand,
    cycles: entry.cycles,
    text: operandText ? `${entry.mnemonic} ${operandText}` : entry.mnemonic,
  };
}
export function disassemble(bytes, startAddress = 0, count = Infinity) {
  const instructions = [];
  let offset = 0;
  while (offset < bytes.length && instructions.length < count) {
    const instruction = disassembleOne(bytes, (startAddress + offset) & 0xffff, offset);
    instructions.push(instruction);
    offset += instruction.size;
  }
  return instructions;
}
export function formatDisassembly(instructions, bytes = null, startAddress = 0) {
  return instructions.map((instruction) => {
    let byteText = "";
    if (bytes) {
      const offset = instruction.address - startAddress;
      const parts = [];
      for (let i = 0; i < instruction.size; i += 1) {
        parts.push(formatHex(bytes[offset + i] ?? 0, 2));
      }
      byteText = parts.join(" ").padEnd(8, " ");
    }
    return `$${formatHex(instruction.address, 4)}  ${byteText}  ${instruction.text}`;
  }).join("\n");
}
export function analyzeCode(bytes, startAddress = 0) {
  const instructions = disassemble(bytes, startAddress);
  const mnemonicCounts = new Map();
  const branchTargets = new Set();
  const jumpTargets = new Set();
  let totalCycles = 0;
  for (const instruction of instructions) {
    mnemonicCounts.set(instruction.mnemonic, (mnemonicCounts.get(instruction.mnemonic) ?? 0) + 1);
    totalCycles += instruction.cycles;
    if (instruction.mode === "rel" && instruction.operand !== null) {
      branchTargets.add(instruction.operand);
    }
    if ((instruction.mnemonic === "JMP" || instruction.mnemonic === "JSR") && instruction.operand !== null) {
      jumpTargets.add(instruction.operand);
    }
  }
  return {
    instructionCount: instructions.length,
    totalCycles,
    mnemonicCounts,
    branchTargets: [...branchTargets].sort((a, b) => a - b),
    jumpTargets: [...jumpTargets].sort((a, b) => a - b),
    unknownOpcodes: instructions.filter((i) => i.mnemonic === "???").length,
  };
}
export { OPCODES };
