import { HH2Error, hex, signExtend8 } from "./constants.mjs";
import { lookupPattern, normalizePattern } from "./opcodes.mjs";
import { buildCartridge } from "./cartridge.mjs";
export class AssemblerError extends HH2Error {
  constructor(message, line, sourceLine = "") {
    super(`line ${line}: ${message}`, "ASSEMBLER_ERROR");
    this.line = line;
    this.sourceLine = sourceLine;
  }
}
const REGISTER_TOKENS = new Set(["A", "B", "C", "D", "E", "H", "L", "(HL)"]);
const PAIR_TOKENS = new Set(["BC", "DE", "HL", "SP", "AF"]);
const CONDITION_TOKENS = new Set(["NZ", "Z", "NC", "C"]);
function stripComment(line) {
  let inString = false;
  let quote = "";
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (inString) {
      if (char === quote && line[i - 1] !== "\\") inString = false;
      continue;
    }
    if (char === '"' || char === "'") {
      inString = true;
      quote = char;
      continue;
    }
    if (char === ";") return line.slice(0, i);
  }
  return line;
}
function splitOperands(text) {
  const operands = [];
  let depth = 0;
  let inString = false;
  let quote = "";
  let current = "";
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (inString) {
      current += char;
      if (char === quote && text[i - 1] !== "\\") inString = false;
      continue;
    }
    if (char === '"' || char === "'") {
      inString = true;
      quote = char;
      current += char;
      continue;
    }
    if (char === "(" || char === "[") depth += 1;
    if (char === ")" || char === "]") depth -= 1;
    if (char === "," && depth === 0) {
      operands.push(current.trim());
      current = "";
      continue;
    }
    current += char;
  }
  if (current.trim() !== "") operands.push(current.trim());
  return operands;
}
export class ExpressionParser {
  constructor(text, symbols, address, lineNumber, sourceLine) {
    this.text = text;
    this.position = 0;
    this.symbols = symbols;
    this.address = address;
    this.lineNumber = lineNumber;
    this.sourceLine = sourceLine;
  }
  error(message) {
    throw new AssemblerError(`${message} in expression "${this.text}"`, this.lineNumber, this.sourceLine);
  }
  peek() {
    this.skipSpaces();
    return this.text[this.position] ?? "";
  }
  skipSpaces() {
    while (this.position < this.text.length && /\s/.test(this.text[this.position])) {
      this.position += 1;
    }
  }
  consume(token) {
    this.skipSpaces();
    if (this.text.startsWith(token, this.position)) {
      this.position += token.length;
      return true;
    }
    return false;
  }
  expect(token) {
    if (!this.consume(token)) this.error(`expected "${token}"`);
  }
  parse() {
    const value = this.parseOr();
    this.skipSpaces();
    if (this.position < this.text.length) {
      this.error(`unexpected trailing text "${this.text.slice(this.position)}"`);
    }
    return value;
  }
  parseOr() {
    let value = this.parseXor();
    while (this.consume("|")) value = value | this.parseXor();
    return value;
  }
  parseXor() {
    let value = this.parseAnd();
    while (this.consume("^")) value = value ^ this.parseAnd();
    return value;
  }
  parseAnd() {
    let value = this.parseShift();
    while (true) {
      if (this.consume("&&")) {
        const rhs = this.parseShift();
        value = value !== 0 && rhs !== 0 ? 1 : 0;
      } else if (this.peek() === "&") {
        this.position += 1;
        value = value & this.parseShift();
      } else break;
    }
    return value;
  }
  parseShift() {
    let value = this.parseAddSub();
    while (true) {
      if (this.consume("<<")) value = value << this.parseAddSub();
      else if (this.consume(">>")) value = value >> this.parseAddSub();
      else break;
    }
    return value;
  }
  parseAddSub() {
    let value = this.parseMulDiv();
    while (true) {
      if (this.consume("+")) value += this.parseMulDiv();
      else if (this.consume("-")) value -= this.parseMulDiv();
      else break;
    }
    return value;
  }
  parseMulDiv() {
    let value = this.parseUnary();
    while (true) {
      if (this.consume("*")) value *= this.parseUnary();
      else if (this.consume("/")) {
        const divisor = this.parseUnary();
        if (divisor === 0) this.error("division by zero");
        value = Math.trunc(value / divisor);
      } else if (this.consume("%")) {
        const divisor = this.parseUnary();
        if (divisor === 0) this.error("modulo by zero");
        value %= divisor;
      } else break;
    }
    return value;
  }
  parseUnary() {
    if (this.consume("-")) return -this.parseUnary();
    if (this.consume("+")) return this.parseUnary();
    if (this.consume("~")) return ~this.parseUnary();
    if (this.consume("!")) return this.parseUnary() === 0 ? 1 : 0;
    if (this.consume("<")) return this.parseUnary() & 0xff;
    if (this.consume(">")) return (this.parseUnary() >> 8) & 0xff;
    return this.parsePrimary();
  }
  parsePrimary() {
    this.skipSpaces();
    const rest = this.text.slice(this.position);
    if (rest.startsWith("(")) {
      this.position += 1;
      const value = this.parseOr();
      this.expect(")");
      return value;
    }
    const functionMatch = rest.match(/^(LOW|HIGH)\s*\(/i);
    if (functionMatch) {
      this.position += functionMatch[0].length;
      const value = this.parseOr();
      this.expect(")");
      return functionMatch[1].toUpperCase() === "LOW" ? value & 0xff : (value >> 8) & 0xff;
    }
    const hexMatch = rest.match(/^(?:\$|0[xX])([0-9a-fA-F]+)/);
    if (hexMatch) {
      this.position += hexMatch[0].length;
      return parseInt(hexMatch[1], 16);
    }
    const binMatch = rest.match(/^(?:%|0[bB])([01]+)/);
    if (binMatch) {
      this.position += binMatch[0].length;
      return parseInt(binMatch[1], 2);
    }
    const octMatch = rest.match(/^0[oO]([0-7]+)/);
    if (octMatch) {
      this.position += octMatch[0].length;
      return parseInt(octMatch[1], 8);
    }
    const charMatch = rest.match(/^'(\\.|[^'])'/);
    if (charMatch) {
      this.position += charMatch[0].length;
      return decodeCharLiteral(charMatch[1]);
    }
    if (rest.startsWith("$")) {
      this.position += 1;
      return this.address;
    }
    const numberMatch = rest.match(/^[0-9]+/);
    if (numberMatch) {
      this.position += numberMatch[0].length;
      return parseInt(numberMatch[0], 10);
    }
    const symbolMatch = rest.match(/^[A-Za-z_][A-Za-z0-9_.]*/);
    if (symbolMatch) {
      const name = symbolMatch[0];
      this.position += name.length;
      const value = this.symbols.get(name) ?? this.symbols.get(name.toUpperCase());
      if (value === undefined) {
        const error = new AssemblerError(`unknown symbol "${name}"`, this.lineNumber, this.sourceLine);
        error.unknownSymbol = name;
        throw error;
      }
      return value;
    }
    this.error(`cannot parse "${rest}"`);
    return 0;
  }
}
function decodeCharLiteral(body) {
  if (!body.startsWith("\\")) return body.charCodeAt(0);
  const escapes = { n: 10, r: 13, t: 9, "0": 0, "\\": 92, "'": 39, '"': 34 };
  return escapes[body[1]] ?? body.charCodeAt(1);
}
function decodeStringLiteral(text, lineNumber, sourceLine) {
  const trimmed = text.trim();
  if (!trimmed.startsWith('"') || !trimmed.endsWith('"') || trimmed.length < 2) {
    throw new AssemblerError(`expected a quoted string, got ${text}`, lineNumber, sourceLine);
  }
  const body = trimmed.slice(1, -1);
  const bytes = [];
  for (let i = 0; i < body.length; i += 1) {
    if (body[i] === "\\" && i + 1 < body.length) {
      bytes.push(decodeCharLiteral(body.slice(i, i + 2)));
      i += 1;
    } else {
      bytes.push(body.charCodeAt(i) & 0xff);
    }
  }
  return bytes;
}
export class Assembler {
  constructor(options = {}) {
    this.origin = options.origin ?? 0x150;
    this.symbols = new Map();
    this.macros = new Map();
    this.output = new Map();
    this.listing = [];
    this.minAddress = Infinity;
    this.maxAddress = -Infinity;
  }
  evaluate(text, address, lineNumber, sourceLine, allowUnknown = false) {
    try {
      const parser = new ExpressionParser(text, this.symbols, address, lineNumber, sourceLine);
      return parser.parse();
    } catch (error) {
      if (allowUnknown && error.unknownSymbol) return 0;
      throw error;
    }
  }
  expandMacros(lines) {
    const expanded = [];
    let index = 0;
    while (index < lines.length) {
      const raw = lines[index];
      const stripped = stripComment(raw).trim();
      const macroDef = stripped.match(/^([A-Za-z_][\w.]*)\s*:\s*MACRO\b\s*(.*)$/i)
        || stripped.match(/^MACRO\s+([A-Za-z_][\w.]*)\s*(.*)$/i);
      if (macroDef) {
        const name = macroDef[1].toUpperCase();
        const params = macroDef[2] ? splitOperands(macroDef[2]).map((p) => p.trim()) : [];
        const body = [];
        index += 1;
        while (index < lines.length && !/^\s*ENDM\b/i.test(stripComment(lines[index]))) {
          body.push(lines[index]);
          index += 1;
        }
        if (index >= lines.length) {
          throw new AssemblerError(`macro ${name} is missing ENDM`, index + 1, raw);
        }
        this.macros.set(name, { params, body });
        index += 1;
        continue;
      }
      const invocation = stripped.match(/^([A-Za-z_][\w.]*)\b\s*(.*)$/);
      if (invocation && this.macros.has(invocation[1].toUpperCase())) {
        const macro = this.macros.get(invocation[1].toUpperCase());
        const args = invocation[2] ? splitOperands(invocation[2]) : [];
        for (const bodyLine of macro.body) {
          let replaced = bodyLine;
          macro.params.forEach((param, paramIndex) => {
            const pattern = new RegExp(`\\b${param}\\b`, "g");
            replaced = replaced.replace(pattern, args[paramIndex] ?? "0");
          });
          expanded.push({ text: replaced, lineNumber: index + 1, fromMacro: invocation[1] });
        }
        index += 1;
        continue;
      }
      expanded.push({ text: raw, lineNumber: index + 1, fromMacro: null });
      index += 1;
    }
    return expanded;
  }
  assemble(source) {
    const rawLines = String(source).split(/\r?\n/);
    const lines = this.expandMacros(rawLines);
    this.runPass(lines, 1);
    this.output.clear();
    this.listing = [];
    this.minAddress = Infinity;
    this.maxAddress = -Infinity;
    this.runPass(lines, 2);
    const start = this.minAddress === Infinity ? this.origin : this.minAddress;
    const end = this.maxAddress === -Infinity ? start : this.maxAddress + 1;
    const bytes = new Uint8Array(Math.max(0, end - start));
    for (const [address, byte] of this.output) {
      bytes[address - start] = byte;
    }
    return {
      bytes,
      origin: start,
      endAddress: end,
      symbols: new Map(this.symbols),
      listing: this.listing,
      size: bytes.length,
    };
  }
  runPass(lines, pass) {
    let address = this.origin;
    let currentLabel = "";
    for (const line of lines) {
      const sourceLine = line.text;
      let text = stripComment(sourceLine).trim();
      if (text === "") continue;
      let labelMatch = text.match(/^(\.?[A-Za-z_][\w.]*)\s*:\s*(.*)$/);
      while (labelMatch) {
        const label = labelMatch[1];
        const fullLabel = label.startsWith(".") ? currentLabel + label : label;
        if (!label.startsWith(".")) currentLabel = label;
        if (pass === 1) {
          if (this.symbols.has(fullLabel) && this.symbols.get(fullLabel) !== address) {
            throw new AssemblerError(`duplicate label "${fullLabel}"`, line.lineNumber, sourceLine);
          }
          this.symbols.set(fullLabel, address);
        }
        text = labelMatch[2].trim();
        if (text === "") break;
        labelMatch = text.match(/^(\.?[A-Za-z_][\w.]*)\s*:\s*(.*)$/);
      }
      if (text === "") continue;
      const equMatch = text.match(/^([A-Za-z_][\w.]*)\s+(?:EQU|=)\s+(.+)$/i);
      if (equMatch) {
        if (pass === 1 || !this.symbols.has(equMatch[1])) {
          const value = this.evaluate(equMatch[2], address, line.lineNumber, sourceLine, pass === 1);
          this.symbols.set(equMatch[1], value);
        }
        continue;
      }
      const firstSpace = text.search(/\s/);
      const mnemonic = (firstSpace < 0 ? text : text.slice(0, firstSpace)).toUpperCase();
      const operandText = firstSpace < 0 ? "" : text.slice(firstSpace).trim();
      const startAddress = address;
      address = this.processStatement(
        mnemonic,
        operandText,
        address,
        pass,
        line,
        currentLabel,
      );
      if (pass === 2 && address > startAddress) {
        const emitted = [];
        for (let addr = startAddress; addr < address; addr += 1) {
          emitted.push(hex(this.output.get(addr) ?? 0));
        }
        this.listing.push({
          address: startAddress,
          bytes: emitted.join(" "),
          source: sourceLine.trim(),
          lineNumber: line.lineNumber,
        });
      }
    }
  }
  emit(address, byte, pass) {
    if (pass === 2) {
      if (this.output.has(address)) {
        throw new AssemblerError(`address $${hex(address, 4)} written twice (ORG overlap)`, 0, "");
      }
      this.output.set(address, byte & 0xff);
      this.minAddress = Math.min(this.minAddress, address);
      this.maxAddress = Math.max(this.maxAddress, address);
    }
    return address + 1;
  }
  processStatement(mnemonic, operandText, address, pass, line, currentLabel) {
    const operands = operandText === "" ? [] : splitOperands(operandText);
    const resolve = (text) => this.resolveLocal(text, currentLabel);
    switch (mnemonic) {
      case "ORG": {
        const target = this.evaluate(resolve(operands[0]), address, line.lineNumber, line.text, pass === 1);
        return target & 0xffff;
      }
      case "DB":
      case "BYTE": {
        let cursor = address;
        for (const operand of operands) {
          if (operand.trim().startsWith('"')) {
            for (const byte of decodeStringLiteral(operand, line.lineNumber, line.text)) {
              cursor = this.emit(cursor, byte, pass);
            }
          } else {
            const value = this.evaluate(resolve(operand), cursor, line.lineNumber, line.text, pass === 1);
            cursor = this.emit(cursor, value & 0xff, pass);
          }
        }
        return cursor;
      }
      case "DW":
      case "WORD": {
        let cursor = address;
        for (const operand of operands) {
          const value = this.evaluate(resolve(operand), cursor, line.lineNumber, line.text, pass === 1);
          cursor = this.emit(cursor, value & 0xff, pass);
          cursor = this.emit(cursor, (value >> 8) & 0xff, pass);
        }
        return cursor;
      }
      case "DS":
      case "DEFS": {
        const count = this.evaluate(resolve(operands[0]), address, line.lineNumber, line.text, pass === 1);
        const fill = operands[1]
          ? this.evaluate(resolve(operands[1]), address, line.lineNumber, line.text, pass === 1)
          : 0;
        let cursor = address;
        for (let i = 0; i < count; i += 1) cursor = this.emit(cursor, fill, pass);
        return cursor;
      }
      case "ALIGN": {
        const alignment = this.evaluate(operands[0], address, line.lineNumber, line.text, pass === 1);
        if (alignment <= 0) throw new AssemblerError("ALIGN needs a positive boundary", line.lineNumber, line.text);
        const remainder = address % alignment;
        if (remainder === 0) return address;
        let cursor = address;
        for (let i = 0; i < alignment - remainder; i += 1) cursor = this.emit(cursor, 0, pass);
        return cursor;
      }
      case "INCBIN":
        throw new AssemblerError("INCBIN is not supported by the in-memory assembler", line.lineNumber, line.text);
      case "END":
        return address;
      default:
        return this.assembleInstruction(mnemonic, operands, address, pass, line, currentLabel);
    }
  }
  resolveLocal(text, currentLabel) {
    if (!currentLabel) return text;
    return String(text).replace(/(^|[^A-Za-z0-9_])(\.[A-Za-z_][\w.]*)/g, `$1${currentLabel}$2`);
  }
  classifyOperand(operand) {
    const upper = operand.trim().toUpperCase().replace(/\s+/g, "");
    if (REGISTER_TOKENS.has(upper)) return { kind: "register", token: upper };
    if (PAIR_TOKENS.has(upper)) return { kind: "pair", token: upper };
    if (CONDITION_TOKENS.has(upper) && upper !== "C") return { kind: "condition", token: upper };
    if (upper === "(BC)" || upper === "(DE)" || upper === "(HL+)" || upper === "(HL-)" || upper === "(C)") {
      return { kind: "indirect", token: upper };
    }
    if (/^SP[+-]/.test(upper)) return { kind: "sp-offset", token: "SP+e8", expression: operand.trim().slice(2) };
    if (upper.startsWith("(") && upper.endsWith(")")) {
      return { kind: "address", token: "(a16)", expression: operand.trim().slice(1, -1) };
    }
    if (upper.startsWith("[") && upper.endsWith("]")) {
      return { kind: "address", token: "(a16)", expression: operand.trim().slice(1, -1) };
    }
    return { kind: "immediate", token: null, expression: operand.trim() };
  }
  assembleInstruction(mnemonic, operands, address, pass, line, currentLabel) {
    const classified = operands.map((operand) => this.classifyOperand(operand));
    const candidates = this.candidatePatterns(mnemonic, operands, classified);
    for (const candidate of candidates) {
      if (candidate.pattern === "RST_VALUE" || candidate.pattern === "BIT_VALUE") {
        return this.emitInstruction(null, candidate, operands, address, pass, line, currentLabel);
      }
      const found = lookupPattern(candidate.pattern);
      if (!found) continue;
      return this.emitInstruction(found, candidate, operands, address, pass, line, currentLabel);
    }
    const rendered = operands.length ? `${mnemonic} ${operands.join(",")}` : mnemonic;
    throw new AssemblerError(`unknown instruction "${rendered}"`, line.lineNumber, line.text);
  }
  candidatePatterns(mnemonic, operands, classified) {
    const candidates = [];
    const tokens = classified.map((item) => item.token);
    const exact = tokens.every((token) => token !== null)
      ? normalizePattern(`${mnemonic} ${tokens.join(",")}`)
      : null;
    if (exact) {
      const exactImmediates = classified
        .map((item, index) => {
          if (item.kind === "address") return { index, placeholder: "a16" };
          if (item.kind === "sp-offset") return { index, placeholder: "e8" };
          return null;
        })
        .filter((item) => item !== null);
      candidates.push({ pattern: exact, immediateKinds: exactImmediates });
    }
    const placeholders = ["d8", "d16", "a16", "a8", "e8"];
    const immediateIndexes = classified
      .map((item, index) => (item.kind === "immediate" || item.kind === "address" || item.kind === "sp-offset" ? index : -1))
      .filter((index) => index >= 0);
    const combos = [[]];
    for (const index of immediateIndexes) {
      const next = [];
      for (const combo of combos) {
        for (const placeholder of placeholders) {
          next.push([...combo, { index, placeholder }]);
        }
      }
      combos.length = 0;
      combos.push(...next);
    }
    for (const combo of combos) {
      if (combo.length === 0) continue;
      const patternTokens = tokens.slice();
      for (const { index, placeholder } of combo) {
        const item = classified[index];
        if (item.kind === "address") patternTokens[index] = `(${placeholder})`;
        else if (item.kind === "sp-offset") patternTokens[index] = "SP+e8";
        else patternTokens[index] = placeholder;
      }
      if (patternTokens.some((token) => token === null)) continue;
      candidates.push({
        pattern: normalizePattern(`${mnemonic} ${patternTokens.join(",")}`),
        immediateKinds: combo,
      });
    }
    if (mnemonic === "LDH") {
      const rewritten = candidates.map((candidate) => ({
        ...candidate,
        pattern: candidate.pattern.replace("(A16)", "(A8)"),
        immediateKinds: candidate.immediateKinds.map((item) => ({
          ...item,
          placeholder: item.placeholder === "a16" ? "a8" : item.placeholder,
        })),
      }));
      return [...rewritten, ...candidates];
    }
    if (mnemonic === "RST" && operands.length === 1) {
      candidates.unshift({ pattern: "RST_VALUE", immediateKinds: [{ index: 0, placeholder: "rst" }] });
    }
    if ((mnemonic === "BIT" || mnemonic === "RES" || mnemonic === "SET") && operands.length === 2) {
      candidates.unshift({ pattern: "BIT_VALUE", mnemonic, immediateKinds: [{ index: 0, placeholder: "bit" }] });
    }
    return candidates;
  }
  emitInstruction(found, candidate, operands, address, pass, line, currentLabel) {
    let cursor = address;
    if (candidate.pattern === "RST_VALUE") {
      const value = this.evaluate(this.resolveLocal(operands[0], currentLabel), address, line.lineNumber, line.text, pass === 1);
      if (pass === 2 && (value % 8 !== 0 || value > 0x38)) {
        throw new AssemblerError(`RST target $${hex(value)} is not a restart vector`, line.lineNumber, line.text);
      }
      return this.emit(cursor, 0xc7 | (value & 0x38), pass);
    }
    if (candidate.pattern === "BIT_VALUE") {
      const mnemonic = candidate.mnemonic;
      const base = mnemonic === "BIT" ? 0x40 : mnemonic === "RES" ? 0x80 : 0xc0;
      const bit = this.evaluate(operands[0], address, line.lineNumber, line.text, pass === 1);
      if (pass === 2 && (bit < 0 || bit > 7)) {
        throw new AssemblerError(`bit index ${bit} out of range`, line.lineNumber, line.text);
      }
      const regToken = operands[1].trim().toUpperCase().replace(/\s+/g, "");
      const regIndex = ["B", "C", "D", "E", "H", "L", "(HL)", "A"].indexOf(regToken);
      if (regIndex < 0) {
        throw new AssemblerError(`invalid bit operand "${operands[1]}"`, line.lineNumber, line.text);
      }
      cursor = this.emit(cursor, 0xcb, pass);
      return this.emit(cursor, base | ((bit & 7) << 3) | regIndex, pass);
    }
    if (found.cb) cursor = this.emit(cursor, 0xcb, pass);
    cursor = this.emit(cursor, found.opcode, pass);
    const info = found.info;
    if (info.pattern === "STOP") return this.emit(cursor, 0x00, pass);
    const operandBytes = info.bytes - (found.cb ? 2 : 1);
    if (operandBytes === 0) return cursor;
    const immediate = candidate.immediateKinds[0];
    if (!immediate) {
      throw new AssemblerError(`missing immediate for ${info.pattern}`, line.lineNumber, line.text);
    }
    const classified = this.classifyOperand(operands[immediate.index]);
    let expression = classified.expression ?? operands[immediate.index];
    if (classified.kind === "sp-offset") {
      expression = operands[immediate.index].trim().replace(/^SP/i, "");
      if (expression.startsWith("+")) expression = expression.slice(1);
    }
    const value = this.evaluate(
      this.resolveLocal(expression, currentLabel),
      address,
      line.lineNumber,
      line.text,
      pass === 1,
    );
    if (immediate.placeholder === "e8") {
      let offset;
      const isRelativeJump = info.mnemonic === "JR";
      if (isRelativeJump) {
        offset = value - (address + info.bytes);
        if (pass === 2 && (offset < -128 || offset > 127)) {
          if (Math.abs(value) <= 127 && this.looksLikeRawOffset(expression)) {
            offset = value;
          } else {
            throw new AssemblerError(`relative jump target out of range (offset ${offset})`, line.lineNumber, line.text);
          }
        }
        if (pass === 1 && Math.abs(value) <= 127 && this.looksLikeRawOffset(expression)) {
          offset = value;
        }
      } else {
        offset = value;
        if (pass === 2 && (offset < -128 || offset > 255)) {
          throw new AssemblerError(`signed byte ${offset} out of range`, line.lineNumber, line.text);
        }
      }
      return this.emit(cursor, offset & 0xff, pass);
    }
    if (operandBytes === 1) {
      if (pass === 2 && (value < -128 || value > 255)) {
        if (!(immediate.placeholder === "a8" && value >= 0xff00 && value <= 0xffff)) {
          throw new AssemblerError(`byte value ${value} out of range`, line.lineNumber, line.text);
        }
      }
      return this.emit(cursor, value & 0xff, pass);
    }
    if (pass === 2 && (value < 0 || value > 0xffff)) {
      throw new AssemblerError(`word value ${value} out of range`, line.lineNumber, line.text);
    }
    cursor = this.emit(cursor, value & 0xff, pass);
    return this.emit(cursor, (value >> 8) & 0xff, pass);
  }
  looksLikeRawOffset(expression) {
    return /^[+-]?\d+$/.test(String(expression).trim());
  }
}
export function assemble(source, options = {}) {
  return new Assembler(options).assemble(source);
}
export function assembleToCartridge(source, options = {}) {
  const result = assemble(source, options);
  const rom = buildCartridge({
    code: result.bytes,
    loadAddress: result.origin,
    title: options.title ?? "PAW HH2",
    type: options.type,
    ramSize: options.ramSize,
    romSize: options.romSize,
    colorMode: options.colorMode ?? "color-enhanced",
    manufacturer: options.manufacturer,
    version: options.version,
    extraBanks: options.extraBanks,
  });
  return { rom, ...result };
}
export function formatListing(listing) {
  return listing
    .map((row) => `$${hex(row.address, 4)}  ${row.bytes.padEnd(11)}  ${row.source}`)
    .join("\n");
}
export { signExtend8 };
