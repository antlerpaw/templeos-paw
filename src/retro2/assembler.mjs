import { U8, U16, parseNumber } from "./util.mjs";
import { OPCODES, lookupOpcode, modesForMnemonic } from "./cpu.mjs";
export class AssemblerError extends Error {
  constructor(message, line) {
    super(line ? `line ${line}: ${message}` : message);
    this.name = "AssemblerError";
    this.line = line;
  }
}
export function stripComment(line) {
  let inString = false;
  let inChar = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"' && !inChar) inString = !inString;
    else if (ch === "'" && !inString) inChar = !inChar;
    else if (ch === ";" && !inString && !inChar) return line.slice(0, i);
  }
  return line;
}
export function splitOperands(text) {
  const parts = [];
  let depth = 0;
  let inString = false;
  let current = "";
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '"') inString = !inString;
    if (!inString && (ch === "(" || ch === "[")) depth += 1;
    if (!inString && (ch === ")" || ch === "]")) depth -= 1;
    if (ch === "," && depth === 0 && !inString) {
      parts.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim() !== "") parts.push(current.trim());
  return parts;
}
const TOKEN_PATTERN = /\s*(?:(\$[0-9a-fA-F]+)|(%[01]+)|(0x[0-9a-fA-F]+)|(0b[01]+)|('(?:\\.|[^'])')|([A-Za-z_][A-Za-z0-9_.]*)|([0-9]+)|(\*\*)|(<<|>>|<=|>=|==|!=|&&|\|\|)|(.))/g;
export function tokenizeExpression(text) {
  const tokens = [];
  let match;
  TOKEN_PATTERN.lastIndex = 0;
  while ((match = TOKEN_PATTERN.exec(text)) !== null) {
    if (match[0].trim() === "") break;
    if (match[1] || match[2] || match[3] || match[4] || match[7]) {
      tokens.push({ kind: "number", value: parseNumber(match[0].trim()) });
    } else if (match[5]) {
      const inner = match[5].slice(1, -1);
      const value = inner.startsWith("\\") ? escapeValue(inner) : inner.codePointAt(0);
      tokens.push({ kind: "number", value });
    } else if (match[6]) {
      tokens.push({ kind: "symbol", value: match[6] });
    } else if (match[8] || match[9]) {
      tokens.push({ kind: "op", value: match[8] || match[9] });
    } else if (match[10] && match[10].trim() !== "") {
      tokens.push({ kind: "op", value: match[10] });
    }
    if (TOKEN_PATTERN.lastIndex >= text.length) break;
  }
  return tokens;
}
function escapeValue(inner) {
  const map = { n: 10, r: 13, t: 9, 0: 0, "\\": 92, "'": 39, '"': 34 };
  return map[inner[1]] !== undefined ? map[inner[1]] : inner.charCodeAt(1);
}
export class ExpressionParser {
  constructor(tokens, symbols, pc, line) {
    this.tokens = tokens;
    this.pos = 0;
    this.symbols = symbols;
    this.pc = pc;
    this.line = line;
  }
  peek() {
    return this.tokens[this.pos] || null;
  }
  next() {
    const token = this.tokens[this.pos];
    this.pos += 1;
    return token;
  }
  expectOp(op) {
    const token = this.next();
    if (!token || token.value !== op) {
      throw new AssemblerError(`expected ${op}`, this.line);
    }
  }
  parse() {
    const value = this.parseOr();
    if (this.pos < this.tokens.length) {
      throw new AssemblerError(`trailing tokens in expression`, this.line);
    }
    return value;
  }
  parseOr() {
    let left = this.parseAnd();
    while (this.peek() && this.peek().value === "||") {
      this.next();
      const right = this.parseAnd();
      left = left || right ? 1 : 0;
    }
    return left;
  }
  parseAnd() {
    let left = this.parseComparison();
    while (this.peek() && this.peek().value === "&&") {
      this.next();
      const right = this.parseComparison();
      left = left && right ? 1 : 0;
    }
    return left;
  }
  parseComparison() {
    let left = this.parseBitOr();
    while (this.peek() && ["==", "!=", "<=", ">="].includes(this.peek().value)) {
      const op = this.next().value;
      const right = this.parseBitOr();
      if (op === "==") left = left === right ? 1 : 0;
      else if (op === "!=") left = left !== right ? 1 : 0;
      else if (op === "<=") left = left <= right ? 1 : 0;
      else left = left >= right ? 1 : 0;
    }
    return left;
  }
  parseBitOr() {
    let left = this.parseBitXor();
    while (this.peek() && this.peek().value === "|") {
      this.next();
      left = left | this.parseBitXor();
    }
    return left;
  }
  parseBitXor() {
    let left = this.parseBitAnd();
    while (this.peek() && this.peek().value === "^") {
      this.next();
      left = left ^ this.parseBitAnd();
    }
    return left;
  }
  parseBitAnd() {
    let left = this.parseShift();
    while (this.peek() && this.peek().value === "&") {
      this.next();
      left = left & this.parseShift();
    }
    return left;
  }
  parseShift() {
    let left = this.parseAdd();
    while (this.peek() && (this.peek().value === "<<" || this.peek().value === ">>")) {
      const op = this.next().value;
      const right = this.parseAdd();
      left = op === "<<" ? left << right : left >> right;
    }
    return left;
  }
  parseAdd() {
    let left = this.parseMul();
    while (this.peek() && (this.peek().value === "+" || this.peek().value === "-")) {
      const op = this.next().value;
      const right = this.parseMul();
      left = op === "+" ? left + right : left - right;
    }
    return left;
  }
  parseMul() {
    let left = this.parseUnary();
    while (this.peek() && ["*", "/", "%"].includes(this.peek().value)) {
      const op = this.next().value;
      const right = this.parseUnary();
      if (op === "*") left = left * right;
      else if (op === "/") {
        if (right === 0) throw new AssemblerError("division by zero", this.line);
        left = Math.trunc(left / right);
      } else {
        if (right === 0) throw new AssemblerError("modulo by zero", this.line);
        left = left % right;
      }
    }
    return left;
  }
  parseUnary() {
    const token = this.peek();
    if (!token) throw new AssemblerError("unexpected end of expression", this.line);
    if (token.value === "-") {
      this.next();
      return -this.parseUnary();
    }
    if (token.value === "+") {
      this.next();
      return this.parseUnary();
    }
    if (token.value === "~") {
      this.next();
      return ~this.parseUnary();
    }
    if (token.value === "!") {
      this.next();
      return this.parseUnary() ? 0 : 1;
    }
    if (token.value === "<") {
      this.next();
      return this.parseUnary() & U8;
    }
    if (token.value === ">") {
      this.next();
      return (this.parseUnary() >> 8) & U8;
    }
    return this.parsePrimary();
  }
  parsePrimary() {
    const token = this.next();
    if (!token) throw new AssemblerError("missing value", this.line);
    if (token.kind === "number") return token.value;
    if (token.value === "(") {
      const value = this.parseOr();
      this.expectOp(")");
      return value;
    }
    if (token.value === "*") return this.pc;
    if (token.kind === "symbol") {
      if (this.symbols.has(token.value)) return this.symbols.get(token.value);
      throw new AssemblerError(`undefined symbol ${token.value}`, this.line);
    }
    throw new AssemblerError(`unexpected token ${token.value}`, this.line);
  }
}
export function evaluateExpression(text, symbols, pc = 0, line = 0) {
  const tokens = tokenizeExpression(String(text).trim());
  if (tokens.length === 0) throw new AssemblerError("empty expression", line);
  return new ExpressionParser(tokens, symbols, pc, line).parse();
}
function tryEvaluate(text, symbols, pc, line) {
  try {
    return { ok: true, value: evaluateExpression(text, symbols, pc, line) };
  } catch (error) {
    if (error instanceof AssemblerError && /undefined symbol/.test(error.message)) {
      return { ok: false, value: 0 };
    }
    throw error;
  }
}
export function classifyOperand(operandText, mnemonic) {
  const text = operandText.trim();
  const modes = modesForMnemonic(mnemonic);
  if (text === "") {
    if (modes.includes("imp")) return { mode: "imp", expr: null };
    if (modes.includes("acc")) return { mode: "acc", expr: null };
    return null;
  }
  if (/^a$/i.test(text) && modes.includes("acc")) return { mode: "acc", expr: null };
  if (text.startsWith("#")) {
    if (modes.includes("imm8")) return { mode: "imm8", expr: text.slice(1) };
    if (modes.includes("imm16")) return { mode: "imm16", expr: text.slice(1) };
    return null;
  }
  const indX = text.match(/^\(\s*(.+?)\s*,\s*[xX]\s*\)$/);
  if (indX && modes.includes("indx")) return { mode: "indx", expr: indX[1] };
  const indY = text.match(/^\(\s*(.+?)\s*\)\s*,\s*[yY]$/);
  if (indY && modes.includes("indy")) return { mode: "indy", expr: indY[1] };
  const indirect = text.match(/^\(\s*(.+?)\s*\)$/);
  if (indirect && modes.includes("ind")) return { mode: "ind", expr: indirect[1] };
  const absX = text.match(/^(.+?)\s*,\s*[xX]$/);
  if (absX) {
    if (modes.includes("absx")) return { mode: "absx", expr: absX[1] };
    if (modes.includes("zpx")) return { mode: "zpx", expr: absX[1] };
    return null;
  }
  const absY = text.match(/^(.+?)\s*,\s*[yY]$/);
  if (absY) {
    if (modes.includes("absy")) return { mode: "absy", expr: absY[1] };
    if (modes.includes("zpy")) return { mode: "zpy", expr: absY[1] };
    return null;
  }
  if (modes.includes("rel")) return { mode: "rel", expr: text };
  if (modes.includes("port")) return { mode: "port", expr: text };
  if (modes.includes("imm16") && !modes.includes("abs")) return { mode: "imm16", expr: text };
  return { mode: "address", expr: text };
}
export class Assembler {
  constructor(options = {}) {
    this.origin = options.origin !== undefined ? options.origin : 0xd000;
    this.symbols = new Map();
    this.macros = new Map();
    this.listing = [];
    this.warnings = [];
    this.segments = [];
  }
  assemble(source) {
    this.symbols.clear();
    this.macros.clear();
    this.listing = [];
    this.warnings = [];
    const rawLines = String(source).split(/\r?\n/);
    const expanded = this.expandMacros(rawLines);
    const statements = this.parseStatements(expanded);
    this.firstPass(statements);
    const output = this.secondPass(statements);
    return {
      bytes: output.bytes,
      origin: this.origin,
      symbols: new Map(this.symbols),
      listing: this.listing,
      warnings: this.warnings,
      size: output.bytes.length,
      endAddress: output.endAddress,
    };
  }
  expandMacros(rawLines) {
    const out = [];
    let i = 0;
    while (i < rawLines.length) {
      const clean = stripComment(rawLines[i]).trim();
      const macroDef = clean.match(/^\.macro\s+([A-Za-z_][A-Za-z0-9_]*)\s*(.*)$/i);
      if (macroDef) {
        const name = macroDef[1].toUpperCase();
        const params = macroDef[2] ? splitOperands(macroDef[2]) : [];
        const body = [];
        i += 1;
        while (i < rawLines.length && !/^\s*\.endm\b/i.test(stripComment(rawLines[i]))) {
          body.push(rawLines[i]);
          i += 1;
        }
        if (i >= rawLines.length) throw new AssemblerError(`unterminated macro ${name}`);
        i += 1;
        this.macros.set(name, { params, body });
        continue;
      }
      const invocation = clean.match(/^([A-Za-z_][A-Za-z0-9_]*)\b\s*(.*)$/);
      if (invocation && this.macros.has(invocation[1].toUpperCase())) {
        const macro = this.macros.get(invocation[1].toUpperCase());
        const args = invocation[2] ? splitOperands(invocation[2]) : [];
        if (args.length !== macro.params.length) {
          throw new AssemblerError(`macro ${invocation[1]} expects ${macro.params.length} args`, i + 1);
        }
        for (const bodyLine of macro.body) {
          let expandedLine = bodyLine;
          for (let p = 0; p < macro.params.length; p += 1) {
            const pattern = new RegExp(`\\\\${macro.params[p]}\\b|\\b${macro.params[p]}\\b`, "g");
            expandedLine = expandedLine.replace(pattern, args[p]);
          }
          out.push({ text: expandedLine, line: i + 1 });
        }
        i += 1;
        continue;
      }
      out.push({ text: rawLines[i], line: i + 1 });
      i += 1;
    }
    return out;
  }
  parseStatements(expanded) {
    const statements = [];
    let currentLabel = null;
    for (const entry of expanded) {
      let text = stripComment(entry.text).trim();
      if (text === "") continue;
      let label = null;
      const labelMatch = text.match(/^([A-Za-z_][A-Za-z0-9_.]*)\s*:\s*(.*)$/);
      if (labelMatch) {
        label = labelMatch[1];
        currentLabel = label;
        text = labelMatch[2].trim();
        if (text === "") {
          statements.push({ kind: "label", label, line: entry.line, raw: entry.text });
          continue;
        }
      }
      const equMatch = text.match(/^([A-Za-z_][A-Za-z0-9_.]*)\s*=\s*(.+)$/);
      if (equMatch && !label) {
        statements.push({ kind: "equ", label: equMatch[1], expr: equMatch[2], line: entry.line, raw: entry.text });
        continue;
      }
      if (text.startsWith(".")) {
        const space = text.search(/\s/);
        const directive = (space === -1 ? text : text.slice(0, space)).toLowerCase();
        const rest = space === -1 ? "" : text.slice(space + 1).trim();
        statements.push({ kind: "directive", directive, rest, label, line: entry.line, raw: entry.text, scope: currentLabel });
        continue;
      }
      const space = text.search(/\s/);
      const mnemonic = (space === -1 ? text : text.slice(0, space)).toUpperCase();
      const operand = space === -1 ? "" : text.slice(space + 1).trim();
      statements.push({ kind: "instruction", mnemonic, operand, label, line: entry.line, raw: entry.text, scope: currentLabel });
    }
    return statements;
  }
  resolveLocalLabel(name, scope) {
    if (name.startsWith(".") && scope) return `${scope}${name}`;
    return name;
  }
  statementSize(statement, pc) {
    if (statement.kind === "label" || statement.kind === "equ") return 0;
    if (statement.kind === "directive") {
      return this.directiveSize(statement, pc);
    }
    const classified = classifyOperand(statement.operand, statement.mnemonic);
    if (!classified) throw new AssemblerError(`bad operand for ${statement.mnemonic}`, statement.line);
    statement.classified = classified;
    if (classified.mode === "address") {
      const modes = modesForMnemonic(statement.mnemonic);
      const evaluated = tryEvaluate(classified.expr, this.symbols, pc, statement.line);
      if (modes.includes("zp") && modes.includes("abs")) {
        if (evaluated.ok && evaluated.value >= 0 && evaluated.value <= 0xff) {
          statement.resolvedMode = "zp";
          return 2;
        }
        statement.resolvedMode = "abs";
        return 3;
      }
      if (modes.includes("zp")) {
        statement.resolvedMode = "zp";
        return 2;
      }
      if (modes.includes("abs")) {
        statement.resolvedMode = "abs";
        return 3;
      }
      throw new AssemblerError(`no addressing mode for ${statement.mnemonic}`, statement.line);
    }
    const entry = lookupOpcode(statement.mnemonic, classified.mode);
    if (!entry) throw new AssemblerError(`unknown instruction ${statement.mnemonic} ${classified.mode}`, statement.line);
    statement.resolvedMode = classified.mode;
    return entry.size;
  }
  directiveSize(statement, pc) {
    const { directive, rest } = statement;
    if (directive === ".org" || directive === ".equ" || directive === ".global") return 0;
    if (directive === ".byte" || directive === ".db") return splitOperands(rest).length;
    if (directive === ".word" || directive === ".dw") return splitOperands(rest).length * 2;
    if (directive === ".text" || directive === ".ascii") {
      return this.parseStringLiteral(rest, statement.line).length;
    }
    if (directive === ".asciiz") return this.parseStringLiteral(rest, statement.line).length + 1;
    if (directive === ".fill" || directive === ".ds") {
      const parts = splitOperands(rest);
      const count = evaluateExpression(parts[0], this.symbols, pc, statement.line);
      statement.fillCount = count;
      return count;
    }
    if (directive === ".align") {
      const alignment = evaluateExpression(rest, this.symbols, pc, statement.line);
      const remainder = pc % alignment;
      statement.fillCount = remainder === 0 ? 0 : alignment - remainder;
      return statement.fillCount;
    }
    if (directive === ".incbin") {
      throw new AssemblerError(".incbin needs host-provided data; use .byte", statement.line);
    }
    throw new AssemblerError(`unknown directive ${directive}`, statement.line);
  }
  parseStringLiteral(text, line) {
    const trimmed = text.trim();
    const match = trimmed.match(/^"((?:\\.|[^"\\])*)"$/);
    if (!match) throw new AssemblerError("expected quoted string", line);
    const inner = match[1];
    let out = "";
    for (let i = 0; i < inner.length; i += 1) {
      if (inner[i] === "\\" && i + 1 < inner.length) {
        out += String.fromCharCode(escapeValue(inner.slice(i, i + 2)));
        i += 1;
      } else {
        out += inner[i];
      }
    }
    return out;
  }
  firstPass(statements) {
    let pc = this.origin;
    for (const statement of statements) {
      statement.address = pc;
      if (statement.label && statement.kind !== "equ") {
        const name = this.resolveLocalLabel(statement.label, statement.scope);
        if (this.symbols.has(name)) throw new AssemblerError(`duplicate label ${name}`, statement.line);
        this.symbols.set(name, pc);
      }
      if (statement.kind === "equ") {
        const value = evaluateExpression(statement.expr, this.symbols, pc, statement.line);
        this.symbols.set(statement.label, value);
        continue;
      }
      if (statement.kind === "directive" && statement.directive === ".org") {
        pc = evaluateExpression(statement.rest, this.symbols, pc, statement.line) & U16;
        statement.address = pc;
        continue;
      }
      if (statement.kind === "directive" && statement.directive === ".equ") {
        const parts = splitOperands(statement.rest);
        if (parts.length !== 2) throw new AssemblerError(".equ name, value", statement.line);
        this.symbols.set(parts[0], evaluateExpression(parts[1], this.symbols, pc, statement.line));
        continue;
      }
      pc = (pc + this.statementSize(statement, pc)) & 0x1ffff;
    }
    this.endPc = pc;
  }
  secondPass(statements) {
    const chunks = new Map();
    let pc = this.origin;
    let minAddress = this.origin;
    let maxAddress = this.origin;
    const emit = (address, byte) => {
      chunks.set(address, byte & U8);
      if (address < minAddress) minAddress = address;
      if (address >= maxAddress) maxAddress = address + 1;
    };
    for (const statement of statements) {
      if (statement.kind === "label" || statement.kind === "equ") continue;
      if (statement.kind === "directive" && statement.directive === ".org") {
        pc = evaluateExpression(statement.rest, this.symbols, pc, statement.line) & U16;
        continue;
      }
      if (statement.kind === "directive" && (statement.directive === ".equ" || statement.directive === ".global")) {
        continue;
      }
      const startPc = pc;
      const bytes = this.encodeStatement(statement, pc);
      for (let i = 0; i < bytes.length; i += 1) emit(pc + i, bytes[i]);
      pc += bytes.length;
      this.listing.push({
        address: startPc,
        bytes: Array.from(bytes),
        line: statement.line,
        source: statement.raw.trim(),
      });
    }
    const length = Math.max(0, maxAddress - minAddress);
    const bytes = new Uint8Array(length);
    for (const [address, byte] of chunks.entries()) {
      bytes[address - minAddress] = byte;
    }
    this.origin = minAddress;
    return { bytes, endAddress: maxAddress };
  }
  encodeStatement(statement, pc) {
    if (statement.kind === "directive") return this.encodeDirective(statement, pc);
    const mode = statement.resolvedMode;
    const entry = lookupOpcode(statement.mnemonic, mode);
    if (!entry) throw new AssemblerError(`cannot encode ${statement.mnemonic}`, statement.line);
    const out = [entry.opcode];
    const expr = statement.classified.expr;
    if (mode === "imp" || mode === "acc") return Uint8Array.from(out);
    const value = evaluateExpression(this.rewriteLocalLabels(expr, statement.scope), this.symbols, pc, statement.line);
    if (mode === "imm8" || mode === "zp" || mode === "zpx" || mode === "zpy" || mode === "indx" || mode === "indy" || mode === "port") {
      if (mode !== "imm8" && (value < 0 || value > 0xff)) {
        this.warnings.push(`line ${statement.line}: value ${value} truncated to byte`);
      }
      out.push(value & U8);
    } else if (mode === "rel") {
      const offset = value - (pc + 2);
      if (offset < -128 || offset > 127) {
        throw new AssemblerError(`branch out of range (${offset})`, statement.line);
      }
      out.push(offset & U8);
    } else {
      out.push(value & U8);
      out.push((value >> 8) & U8);
    }
    return Uint8Array.from(out);
  }
  rewriteLocalLabels(expr, scope) {
    if (!expr || !scope) return expr;
    return expr.replace(/(^|[^A-Za-z0-9_])\.([A-Za-z_][A-Za-z0-9_]*)/g, `$1${scope}.$2`);
  }
  encodeDirective(statement, pc) {
    const { directive, rest } = statement;
    if (directive === ".byte" || directive === ".db") {
      return Uint8Array.from(splitOperands(rest).map((part) => {
        if (part.trim().startsWith('"')) {
          throw new AssemblerError("use .text for strings", statement.line);
        }
        return evaluateExpression(part, this.symbols, pc, statement.line) & U8;
      }));
    }
    if (directive === ".word" || directive === ".dw") {
      const out = [];
      for (const part of splitOperands(rest)) {
        const value = evaluateExpression(part, this.symbols, pc, statement.line) & U16;
        out.push(value & U8);
        out.push((value >> 8) & U8);
      }
      return Uint8Array.from(out);
    }
    if (directive === ".text" || directive === ".ascii") {
      const text = this.parseStringLiteral(rest, statement.line);
      return Uint8Array.from(Array.from(text).map((ch) => ch.charCodeAt(0) & U8));
    }
    if (directive === ".asciiz") {
      const text = this.parseStringLiteral(rest, statement.line);
      const bytes = Array.from(text).map((ch) => ch.charCodeAt(0) & U8);
      bytes.push(0);
      return Uint8Array.from(bytes);
    }
    if (directive === ".fill" || directive === ".ds") {
      const parts = splitOperands(rest);
      const count = evaluateExpression(parts[0], this.symbols, pc, statement.line);
      const value = parts[1] ? evaluateExpression(parts[1], this.symbols, pc, statement.line) & U8 : 0;
      return new Uint8Array(count).fill(value);
    }
    if (directive === ".align") {
      return new Uint8Array(statement.fillCount || 0).fill(0x01);
    }
    throw new AssemblerError(`cannot encode directive ${directive}`, statement.line);
  }
}
export function assemble(source, options) {
  return new Assembler(options).assemble(source);
}
export function formatListing(listing) {
  return listing.map((entry) => {
    const hexPart = entry.bytes.map((b) => b.toString(16).toUpperCase().padStart(2, "0")).join(" ");
    return `${entry.address.toString(16).toUpperCase().padStart(4, "0")}  ${hexPart.padEnd(12)} ${entry.source}`;
  }).join("\n");
}
export function knownMnemonics() {
  return Array.from(new Set(OPCODES.map((entry) => entry.mnemonic))).sort();
}
