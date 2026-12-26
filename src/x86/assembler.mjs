import { CONDITION_NAMES, REG16_NAMES, REG8_NAMES, SEG_NAMES } from "./core.mjs";

export class AssemblerError extends Error {
  constructor(message, line) {
    super(line ? `line ${line}: ${message}` : message);
    this.name = "AssemblerError";
    this.line = line ?? null;
  }
}
const ALU_OPCODES = {
  add: 0, or: 1, adc: 2, sbb: 3, and: 4, sub: 5, xor: 6, cmp: 7,
};
const SHIFT_OPCODES = {
  rol: 0, ror: 1, rcl: 2, rcr: 3, shl: 4, sal: 4, shr: 5, sar: 7,
};
const CONDITION_ALIASES = {
  jo: 0, jno: 1, jb: 2, jc: 2, jnae: 2, jae: 3, jnc: 3, jnb: 3,
  je: 4, jz: 4, jne: 5, jnz: 5, jbe: 6, jna: 6, ja: 7, jnbe: 7,
  js: 8, jns: 9, jp: 10, jpe: 10, jnp: 11, jpo: 11,
  jl: 12, jnge: 12, jge: 13, jnl: 13, jle: 14, jng: 14, jg: 15, jnle: 15,
};
const SINGLE_BYTE = {
  nop: 0x90, hlt: 0xf4, cli: 0xfa, sti: 0xfb, cld: 0xfc, std: 0xfd,
  clc: 0xf8, stc: 0xf9, cmc: 0xf5, ret: 0xc3, retf: 0xcb, iret: 0xcf,
  pushf: 0x9c, popf: 0x9d, lahf: 0x9f, sahf: 0x9e, cbw: 0x98, cwd: 0x99,
  xlat: 0xd7, wait: 0x9b, int3: 0xcc, into: 0xce, pusha: 0x60, popa: 0x61,
  leave: 0xc9, daa: 0x27, das: 0x2f, aaa: 0x37, aas: 0x3f,
};
const STRING_OPS = {
  movsb: 0xa4, movsw: 0xa5, cmpsb: 0xa6, cmpsw: 0xa7,
  stosb: 0xaa, stosw: 0xab, lodsb: 0xac, lodsw: 0xad,
  scasb: 0xae, scasw: 0xaf,
};
const SEG_PREFIX = { es: 0x26, cs: 0x2e, ss: 0x36, ds: 0x3e };
const RM_ENCODING = {
  "": null, "bx+si": 0, "si+bx": 0, "bx+di": 1, "di+bx": 1,
  "bp+si": 2, "si+bp": 2, "bp+di": 3, "di+bp": 3,
  si: 4, di: 5, bp: 6, bx: 7,
};
export function stripComment(line) {
  let quote = null;
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    if (quote !== null) {
      if (character === "\\" && quote === '"') {
        index += 1;
      } else if (character === quote) {
        quote = null;
      }
      continue;
    }
    if (character === '"' || character === "'") {
      quote = character;
    } else if (character === ";") {
      return line.slice(0, index);
    }
  }
  return line;
}
export function splitOperands(text) {
  const parts = [];
  let depth = 0;
  let quote = null;
  let current = "";
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (quote !== null) {
      current += character;
      if (character === "\\" && quote === '"') {
        current += text[index + 1] ?? "";
        index += 1;
      } else if (character === quote) {
        quote = null;
      }
      continue;
    }
    if (character === '"' || character === "'") {
      quote = character;
      current += character;
    } else if (character === "[" || character === "(") {
      depth += 1;
      current += character;
    } else if (character === "]" || character === ")") {
      depth -= 1;
      current += character;
    } else if (character === "," && depth === 0) {
      parts.push(current.trim());
      current = "";
    } else {
      current += character;
    }
  }
  if (current.trim() !== "" || parts.length > 0) {
    parts.push(current.trim());
  }
  return parts.filter((part) => part !== "");
}
export function parseNumberToken(token) {
  const text = token.trim().toLowerCase();
  if (/^0x[0-9a-f]+$/u.test(text)) return parseInt(text.slice(2), 16);
  if (/^0b[01]+$/u.test(text)) return parseInt(text.slice(2), 2);
  if (/^0o[0-7]+$/u.test(text)) return parseInt(text.slice(2), 8);
  if (/^[0-9][0-9a-f]*h$/u.test(text)) return parseInt(text.slice(0, -1), 16);
  if (/^[01]+b$/u.test(text)) return parseInt(text.slice(0, -1), 2);
  if (/^[0-9]+o$/u.test(text)) return parseInt(text.slice(0, -1), 8);
  if (/^[0-9]+$/u.test(text)) return parseInt(text, 10);
  if (/^\$[0-9a-f]+$/u.test(text)) return parseInt(text.slice(1), 16);
  return null;
}
function tokenizeExpression(text, line) {
  const tokens = [];
  let index = 0;
  while (index < text.length) {
    const character = text[index];
    if (/\s/u.test(character)) {
      index += 1;
      continue;
    }
    if (text.startsWith("$$", index)) {
      tokens.push({ type: "origin" });
      index += 2;
      continue;
    }
    if (character === "$") {
      tokens.push({ type: "pc" });
      index += 1;
      continue;
    }
    if (character === "'") {
      const end = text.indexOf("'", index + 1);
      if (end < 0) {
        throw new AssemblerError("unterminated character literal", line);
      }
      const inside = text.slice(index + 1, end);
      if (inside.length !== 1) {
        throw new AssemblerError("character literal must hold one character", line);
      }
      tokens.push({ type: "number", value: inside.charCodeAt(0) });
      index = end + 1;
      continue;
    }
    const two = text.slice(index, index + 2);
    if (["<<", ">>"].includes(two)) {
      tokens.push({ type: "operator", value: two });
      index += 2;
      continue;
    }
    if ("+-*/%()&|^~".includes(character)) {
      tokens.push({ type: "operator", value: character });
      index += 1;
      continue;
    }
    const rest = text.slice(index);
    const numberMatch = rest.match(/^(0x[0-9a-fA-F]+|0b[01]+|0o[0-7]+|[0-9][0-9a-fA-F]*[hH]|[01]+[bB]|[0-9]+[oO]|[0-9]+)/u);
    if (numberMatch && /^[0-9]/u.test(rest)) {
      tokens.push({ type: "number", value: parseNumberToken(numberMatch[1]) });
      index += numberMatch[1].length;
      continue;
    }
    const identMatch = rest.match(/^\.?[A-Za-z_][A-Za-z0-9_.]*/u);
    if (identMatch) {
      tokens.push({ type: "identifier", value: identMatch[0] });
      index += identMatch[0].length;
      continue;
    }
    throw new AssemblerError(`unexpected character '${character}' in expression`, line);
  }
  return tokens;
}
export class ExpressionEvaluator {
  constructor(context) {
    this.context = context;
    this.tokens = tokenizeExpression(context.text, context.line);
    this.position = 0;
    this.unknown = false;
  }
  peek() {
    return this.tokens[this.position] ?? null;
  }
  consume(value = null) {
    const token = this.peek();
    if (token && (value === null || token.value === value)) {
      this.position += 1;
      return token;
    }
    return null;
  }
  evaluate() {
    const value = this.parseBitwise();
    if (this.position !== this.tokens.length) {
      throw new AssemblerError(`trailing tokens in expression '${this.context.text}'`, this.context.line);
    }
    return value;
  }
  parseBitwise() {
    let value = this.parseShift();
    while (this.peek() && ["&", "|", "^"].includes(this.peek().value)) {
      const operator = this.consume().value;
      const right = this.parseShift();
      if (operator === "&") value &= right;
      if (operator === "|") value |= right;
      if (operator === "^") value ^= right;
    }
    return value;
  }
  parseShift() {
    let value = this.parseAdditive();
    while (this.peek() && ["<<", ">>"].includes(this.peek().value)) {
      const operator = this.consume().value;
      const right = this.parseAdditive();
      value = operator === "<<" ? value << right : value >> right;
    }
    return value;
  }
  parseAdditive() {
    let value = this.parseMultiplicative();
    while (this.peek() && ["+", "-"].includes(this.peek().value)) {
      const operator = this.consume().value;
      const right = this.parseMultiplicative();
      value = operator === "+" ? value + right : value - right;
    }
    return value;
  }
  parseMultiplicative() {
    let value = this.parseUnary();
    while (this.peek() && ["*", "/", "%"].includes(this.peek().value)) {
      const operator = this.consume().value;
      const right = this.parseUnary();
      if ((operator === "/" || operator === "%") && right === 0) {
        if (this.unknown) {
          value = 0;
        } else {
          throw new AssemblerError("division by zero in expression", this.context.line);
        }
      } else if (operator === "*") {
        value *= right;
      } else if (operator === "/") {
        value = Math.trunc(value / right);
      } else {
        value %= right;
      }
    }
    return value;
  }
  parseUnary() {
    if (this.consume("-")) return -this.parseUnary();
    if (this.consume("+")) return this.parseUnary();
    if (this.consume("~")) return ~this.parseUnary();
    return this.parsePrimary();
  }
  parsePrimary() {
    const token = this.peek();
    if (!token) {
      throw new AssemblerError("unexpected end of expression", this.context.line);
    }
    if (token.value === "(") {
      this.consume("(");
      const value = this.parseBitwise();
      if (!this.consume(")")) {
        throw new AssemblerError("missing closing parenthesis", this.context.line);
      }
      return value;
    }
    this.position += 1;
    if (token.type === "number") return token.value;
    if (token.type === "pc") return this.context.pc;
    if (token.type === "origin") return this.context.origin;
    if (token.type === "identifier") {
      const name = this.context.resolveName(token.value);
      if (Object.hasOwn(this.context.constants, name)) {
        return this.context.constants[name];
      }
      if (Object.hasOwn(this.context.labels, name)) {
        return this.context.labels[name];
      }
      if (this.context.allowUnknown) {
        this.unknown = true;
        return 0;
      }
      throw new AssemblerError(`undefined label '${token.value}'`, this.context.line);
    }
    throw new AssemblerError("unexpected token in expression", this.context.line);
  }
}
export function expressionHasIdentifier(text) {
  const withoutChars = text.replace(/'[^']*'/gu, "0");
  return /[A-Za-z_]/u.test(withoutChars.replace(/0x[0-9a-fA-F]+/gu, "0")
    .replace(/[0-9][0-9a-fA-F]*h\b/giu, "0"));
}
export function parseOperand(rawText, line) {
  let text = rawText.trim();
  let sizeHint = null;
  const sizeMatch = text.match(/^(byte|word)\s+(?:ptr\s+)?/iu);
  if (sizeMatch) {
    sizeHint = sizeMatch[1].toLowerCase() === "byte" ? 8 : 16;
    text = text.slice(sizeMatch[0].length).trim();
  }
  const lower = text.toLowerCase();
  const reg16 = REG16_NAMES.indexOf(lower);
  if (reg16 >= 0) return { type: "reg16", index: reg16, name: lower, size: 16, raw: rawText };
  const reg8 = REG8_NAMES.indexOf(lower);
  if (reg8 >= 0) return { type: "reg8", index: reg8, name: lower, size: 8, raw: rawText };
  const seg = SEG_NAMES.indexOf(lower);
  if (seg >= 0) return { type: "seg", index: seg, name: lower, size: 16, raw: rawText };
  let segmentOverride = null;
  const segPrefix = text.match(/^(es|cs|ss|ds)\s*:\s*(?=\[)/iu);
  if (segPrefix) {
    segmentOverride = segPrefix[1].toLowerCase();
    text = text.slice(segPrefix[0].length).trim();
  }
  if (text.startsWith("[") && text.endsWith("]")) {
    let inside = text.slice(1, -1).trim();
    const innerSeg = inside.match(/^(es|cs|ss|ds)\s*:\s*/iu);
    if (innerSeg) {
      segmentOverride = innerSeg[1].toLowerCase();
      inside = inside.slice(innerSeg[0].length).trim();
    }
    return parseMemoryOperand(inside, sizeHint, segmentOverride, rawText, line);
  }
  if (sizeHint !== null) {
    return parseMemoryOperand(text, sizeHint, segmentOverride, rawText, line);
  }
  return { type: "imm", expr: text, size: sizeHint, raw: rawText };
}
function parseMemoryOperand(inside, sizeHint, segmentOverride, raw, line) {
  const terms = [];
  let current = "";
  let depth = 0;
  let sign = "+";
  const flush = () => {
    if (current.trim() !== "") {
      terms.push({ sign, text: current.trim() });
    }
    current = "";
  };
  for (const character of inside) {
    if (character === "(") depth += 1;
    if (character === ")") depth -= 1;
    if ((character === "+" || character === "-") && depth === 0 && current.trim() !== "") {
      flush();
      sign = character;
    } else {
      current += character;
    }
  }
  flush();
  const baseRegs = [];
  const dispParts = [];
  for (const term of terms) {
    const lower = term.text.toLowerCase();
    if (term.sign === "+" && ["bx", "bp", "si", "di"].includes(lower)) {
      baseRegs.push(lower);
    } else if (["ax", "cx", "dx", "sp"].includes(lower)) {
      throw new AssemblerError(`register ${lower} cannot be used in 16-bit addressing`, line);
    } else {
      dispParts.push(`${term.sign}${term.text}`);
    }
  }
  const key = baseRegs.join("+");
  if (!(key in RM_ENCODING)) {
    throw new AssemblerError(`invalid addressing mode [${inside}]`, line);
  }
  let dispExpr = dispParts.join("");
  if (dispExpr.startsWith("+")) dispExpr = dispExpr.slice(1);
  return {
    type: "mem", baseRegs, dispExpr: dispExpr === "" ? null : dispExpr,
    size: sizeHint, segmentOverride, raw,
  };
}
export class Assembler {
  constructor(options = {}) {
    this.origin = options.org ?? 0;
    this.labels = {};
    this.constants = {};
    this.currentGlobalLabel = null;
  }
  resolveName(name) {
    if (name.startsWith(".")) {
      if (!this.currentGlobalLabel) return name;
      return this.currentGlobalLabel + name;
    }
    return name;
  }
  evaluate(text, pc, line, allowUnknown) {
    const evaluator = new ExpressionEvaluator({
      text, pc, line, allowUnknown,
      origin: this.origin, labels: this.labels, constants: this.constants,
      resolveName: (name) => this.resolveName(name),
    });
    return evaluator.evaluate();
  }
  assemble(source) {
    const lines = source.split(/\r?\n/u);
    let finalBytes = null;
    let listing = [];
    for (let pass = 1; pass <= 2; pass += 1) {
      const result = this.runPass(lines, pass);
      if (pass === 2) {
        finalBytes = result.bytes;
        listing = result.listing;
      }
    }
    return {
      bytes: Uint8Array.from(finalBytes),
      origin: this.origin,
      labels: { ...this.labels },
      constants: { ...this.constants },
      listing,
    };
  }
  runPass(lines, pass) {
    let pc = this.origin;
    const bytes = [];
    const listing = [];
    this.currentGlobalLabel = null;
    const emit = (chunk, lineNumber, text) => {
      listing.push({ address: pc, bytes: [...chunk], line: lineNumber, text });
      for (const byte of chunk) bytes.push(byte & 0xff);
      pc += chunk.length;
    };
    for (let index = 0; index < lines.length; index += 1) {
      const lineNumber = index + 1;
      let text = stripComment(lines[index]).trim();
      if (text === "") continue;
      text = this.consumeLabels(text, pc, pass, lineNumber);
      if (text === "") continue;
      const equMatch = text.match(/^([A-Za-z_][\w.]*)\s+equ\s+(.+)$/iu);
      if (equMatch) {
        const value = this.evaluate(equMatch[2], pc, lineNumber, pass === 1);
        this.constants[equMatch[1]] = value;
        continue;
      }
      const namedData = text.match(/^([A-Za-z_][\w.]*)\s+(db|dw|dd|times)\b\s*(.*)$/iu);
      if (namedData) {
        this.defineLabel(namedData[1], pc, pass, lineNumber);
        text = `${namedData[2]} ${namedData[3]}`.trim();
      }
      const orgMatch = text.match(/^org\s+(.+)$/iu);
      if (orgMatch) {
        const value = this.evaluate(orgMatch[1], pc, lineNumber, false);
        if (pass === 1 && bytes.length === 0) {
          this.origin = value;
        }
        if (bytes.length === 0) {
          pc = value;
        } else {
          throw new AssemblerError("org is only supported before any emitted bytes", lineNumber);
        }
        continue;
      }
      if (/^(bits\s+16|section\s+\S+|global\s+\S+)$/iu.test(text)) {
        continue;
      }
      const chunk = this.encodeStatement(text, pc, lineNumber, pass === 1);
      emit(chunk, lineNumber, text);
    }
    return { bytes, listing };
  }
  consumeLabels(text, pc, pass, lineNumber) {
    let rest = text;
    for (;;) {
      const match = rest.match(/^(\.?[A-Za-z_][\w.]*)\s*:\s*/u);
      if (!match) break;
      this.defineLabel(match[1], pc, pass, lineNumber);
      rest = rest.slice(match[0].length).trim();
      if (rest === "") break;
    }
    return rest;
  }
  defineLabel(name, pc, pass, lineNumber) {
    const resolved = name.startsWith(".") && this.currentGlobalLabel
      ? this.currentGlobalLabel + name : name;
    if (!name.startsWith(".")) {
      this.currentGlobalLabel = name;
    }
    if (pass === 1) {
      if (Object.hasOwn(this.labels, resolved)) {
        throw new AssemblerError(`duplicate label '${name}'`, lineNumber);
      }
      this.labels[resolved] = pc;
    }
  }
  encodeStatement(text, pc, line, allowUnknown) {
    let rest = text.trim();
    const prefixBytes = [];
    for (;;) {
      const prefixMatch = rest.match(/^(rep|repe|repz|repne|repnz|lock)\s+/iu);
      if (!prefixMatch) break;
      const prefix = prefixMatch[1].toLowerCase();
      if (prefix === "lock") prefixBytes.push(0xf0);
      else if (prefix.startsWith("repne") || prefix === "repnz") prefixBytes.push(0xf2);
      else prefixBytes.push(0xf3);
      rest = rest.slice(prefixMatch[0].length).trim();
    }
    const spaceAt = rest.search(/\s/u);
    const mnemonic = (spaceAt < 0 ? rest : rest.slice(0, spaceAt)).toLowerCase();
    const operandText = spaceAt < 0 ? "" : rest.slice(spaceAt).trim();
    if (mnemonic === "db" || mnemonic === "dw" || mnemonic === "dd") {
      return [...prefixBytes, ...this.encodeData(mnemonic, operandText, pc, line, allowUnknown)];
    }
    if (mnemonic === "times") {
      return [...prefixBytes, ...this.encodeTimes(operandText, pc, line, allowUnknown)];
    }
    const operands = operandText === "" ? [] :
      splitOperands(operandText).map((part) => parseOperand(part, line));
    const encoded = this.encodeInstruction(mnemonic, operands, operandText, pc, line, allowUnknown);
    return [...prefixBytes, ...encoded];
  }
  encodeTimes(text, pc, line, allowUnknown) {
    const match = text.match(/^(.+?)\s+(db|dw|dd)\b\s*(.*)$/iu);
    if (!match) {
      throw new AssemblerError("times requires a count and db/dw/dd", line);
    }
    const count = this.evaluate(match[1], pc, line, allowUnknown);
    if (count < 0) {
      throw new AssemblerError("times count cannot be negative", line);
    }
    const unit = this.encodeData(match[2].toLowerCase(), match[3], pc, line, allowUnknown);
    const out = [];
    for (let index = 0; index < count; index += 1) {
      out.push(...unit);
    }
    return out;
  }
  encodeData(kind, text, pc, line, allowUnknown) {
    const items = splitOperands(text);
    if (items.length === 0) {
      throw new AssemblerError(`${kind} requires at least one value`, line);
    }
    const out = [];
    for (const item of items) {
      const stringMatch = item.match(/^"((?:\\.|[^"\\])*)"$/u) ??
        item.match(/^'([^']*)'$/u);
      if (stringMatch && kind === "db" && stringMatch[1].length !== 1) {
        for (const byte of this.decodeString(stringMatch[1], item.startsWith('"'))) {
          out.push(byte);
        }
        continue;
      }
      if (stringMatch && kind === "db" && item.startsWith('"')) {
        for (const byte of this.decodeString(stringMatch[1], true)) {
          out.push(byte);
        }
        continue;
      }
      const value = this.evaluate(item, pc + out.length, line, allowUnknown);
      if (kind === "db") {
        out.push(value & 0xff);
      } else if (kind === "dw") {
        out.push(value & 0xff, (value >> 8) & 0xff);
      } else {
        out.push(value & 0xff, (value >> 8) & 0xff,
          (value >> 16) & 0xff, (value >> 24) & 0xff);
      }
    }
    return out;
  }
  decodeString(text, escapes) {
    const out = [];
    for (let index = 0; index < text.length; index += 1) {
      const character = text[index];
      if (escapes && character === "\\" && index + 1 < text.length) {
        const next = text[index + 1];
        const simple = { n: 10, r: 13, t: 9, 0: 0, "\\": 92, '"': 34, "'": 39 };
        if (next === "x") {
          out.push(parseInt(text.slice(index + 2, index + 4), 16) & 0xff);
          index += 3;
        } else if (Object.hasOwn(simple, next)) {
          out.push(simple[next]);
          index += 1;
        } else {
          out.push(next.charCodeAt(0));
          index += 1;
        }
      } else {
        out.push(character.charCodeAt(0) & 0xff);
      }
    }
    return out;
  }
  modRmBytes(regField, operand, pc, line, allowUnknown) {
    if (operand.type === "reg16" || operand.type === "reg8") {
      return { prefix: [], bytes: [0xc0 | ((regField & 7) << 3) | operand.index] };
    }
    if (operand.type !== "mem") {
      throw new AssemblerError("expected register or memory operand", line);
    }
    const prefix = operand.segmentOverride ? [SEG_PREFIX[operand.segmentOverride]] : [];
    const rm = RM_ENCODING[operand.baseRegs.join("+")];
    if (operand.baseRegs.length === 0) {
      const displacement = operand.dispExpr === null ? 0 :
        this.evaluate(operand.dispExpr, pc, line, allowUnknown);
      return {
        prefix,
        bytes: [((regField & 7) << 3) | 6,
          displacement & 0xff, (displacement >> 8) & 0xff],
      };
    }
    if (operand.dispExpr === null) {
      if (operand.baseRegs.length === 1 && operand.baseRegs[0] === "bp") {
        return { prefix, bytes: [0x40 | ((regField & 7) << 3) | rm, 0] };
      }
      return { prefix, bytes: [((regField & 7) << 3) | rm] };
    }
    const hasIdentifier = expressionHasIdentifier(operand.dispExpr);
    const displacement = this.evaluate(operand.dispExpr, pc, line, allowUnknown);
    if (!hasIdentifier && displacement === 0 &&
        !(operand.baseRegs.length === 1 && operand.baseRegs[0] === "bp")) {
      return { prefix, bytes: [((regField & 7) << 3) | rm] };
    }
    if (!hasIdentifier && displacement >= -128 && displacement <= 127) {
      return { prefix, bytes: [0x40 | ((regField & 7) << 3) | rm, displacement & 0xff] };
    }
    return {
      prefix,
      bytes: [0x80 | ((regField & 7) << 3) | rm,
        displacement & 0xff, (displacement >> 8) & 0xff],
    };
  }
  withModRm(opcode, regField, operand, pc, line, allowUnknown, immediate = []) {
    const encoded = this.modRmBytes(regField, operand, pc, line, allowUnknown);
    return [...encoded.prefix, opcode, ...encoded.bytes, ...immediate];
  }
  immediateBytes(operand, size, pc, line, allowUnknown) {
    const value = this.evaluate(operand.expr, pc, line, allowUnknown);
    if (size === 8) {
      if (!allowUnknown && (value < -128 || value > 255)) {
        throw new AssemblerError(`immediate ${value} does not fit in a byte`, line);
      }
      return [value & 0xff];
    }
    return [value & 0xff, (value >> 8) & 0xff];
  }
  operandSize(first, second, fallback = 16) {
    if (first && first.size) return first.size;
    if (second && second.size) return second.size;
    return fallback;
  }
  encodeInstruction(mnemonic, operands, operandText, pc, line, allowUnknown) {
    if (mnemonic in SINGLE_BYTE) {
      if (mnemonic === "ret" || mnemonic === "retf") {
        if (operands.length === 1) {
          const imm = this.immediateBytes(operands[0], 16, pc, line, allowUnknown);
          return [mnemonic === "ret" ? 0xc2 : 0xca, ...imm];
        }
      }
      if (operands.length !== 0) {
        throw new AssemblerError(`${mnemonic} takes no operands`, line);
      }
      return [SINGLE_BYTE[mnemonic]];
    }
    if (mnemonic in STRING_OPS) {
      if (operands.length !== 0) {
        throw new AssemblerError(`${mnemonic} takes no operands`, line);
      }
      return [STRING_OPS[mnemonic]];
    }
    if (mnemonic === "mov") return this.encodeMov(operands, pc, line, allowUnknown);
    if (mnemonic === "lea" || mnemonic === "les" || mnemonic === "lds") {
      if (operands.length !== 2 || operands[0].type !== "reg16" || operands[1].type !== "mem") {
        throw new AssemblerError(`${mnemonic} requires reg16, memory`, line);
      }
      const opcode = mnemonic === "lea" ? 0x8d : mnemonic === "les" ? 0xc4 : 0xc5;
      return this.withModRm(opcode, operands[0].index, operands[1], pc, line, allowUnknown);
    }
    if (mnemonic in ALU_OPCODES || mnemonic === "test" || mnemonic === "xchg") {
      return this.encodeAluLike(mnemonic, operands, pc, line, allowUnknown);
    }
    if (["inc", "dec", "neg", "not", "mul", "imul", "div", "idiv"].includes(mnemonic)) {
      return this.encodeUnary(mnemonic, operands, pc, line, allowUnknown);
    }
    if (mnemonic in SHIFT_OPCODES) {
      return this.encodeShift(mnemonic, operands, pc, line, allowUnknown);
    }
    if (mnemonic === "push" || mnemonic === "pop") {
      return this.encodePushPop(mnemonic, operands, pc, line, allowUnknown);
    }
    if (mnemonic === "jmp" || mnemonic === "call") {
      return this.encodeJumpCall(mnemonic, operands, operandText, pc, line, allowUnknown);
    }
    if (mnemonic in CONDITION_ALIASES) {
      return this.encodeConditional(mnemonic, operands, pc, line, allowUnknown);
    }
    if (["loop", "loope", "loopz", "loopne", "loopnz", "jcxz"].includes(mnemonic)) {
      const opcodes = { loop: 0xe2, loope: 0xe1, loopz: 0xe1, loopne: 0xe0, loopnz: 0xe0, jcxz: 0xe3 };
      return this.encodeRel8(opcodes[mnemonic], operands, pc, line, allowUnknown, mnemonic);
    }
    if (mnemonic === "int") {
      if (operands.length !== 1) throw new AssemblerError("int requires one operand", line);
      return [0xcd, ...this.immediateBytes(operands[0], 8, pc, line, allowUnknown)];
    }
    if (mnemonic === "in" || mnemonic === "out") {
      return this.encodeInOut(mnemonic, operands, pc, line, allowUnknown);
    }
    if (mnemonic === "enter") {
      if (operands.length !== 2) throw new AssemblerError("enter requires size, level", line);
      return [0xc8, ...this.immediateBytes(operands[0], 16, pc, line, allowUnknown),
        ...this.immediateBytes(operands[1], 8, pc, line, allowUnknown)];
    }
    if (mnemonic === "aam" || mnemonic === "aad") {
      const base = operands.length === 0 ? [10] :
        this.immediateBytes(operands[0], 8, pc, line, allowUnknown);
      return [mnemonic === "aam" ? 0xd4 : 0xd5, ...base];
    }
    throw new AssemblerError(`unknown mnemonic '${mnemonic}'`, line);
  }
  encodeMov(operands, pc, line, allowUnknown) {
    if (operands.length !== 2) throw new AssemblerError("mov requires two operands", line);
    const [dest, source] = operands;
    if (dest.type === "seg") {
      if (source.type === "imm") {
        throw new AssemblerError("cannot move an immediate into a segment register", line);
      }
      return this.withModRm(0x8e, dest.index, source, pc, line, allowUnknown);
    }
    if (source.type === "seg") {
      return this.withModRm(0x8c, source.index, dest, pc, line, allowUnknown);
    }
    if (source.type === "imm") {
      const size = this.operandSize(dest, null, 16);
      if (dest.type === "reg8") {
        return [0xb0 + dest.index, ...this.immediateBytes(source, 8, pc, line, allowUnknown)];
      }
      if (dest.type === "reg16") {
        return [0xb8 + dest.index, ...this.immediateBytes(source, 16, pc, line, allowUnknown)];
      }
      if (dest.type === "mem") {
        const imm = this.immediateBytes(source, size, pc, line, allowUnknown);
        return this.withModRm(size === 8 ? 0xc6 : 0xc7, 0, dest, pc, line, allowUnknown, imm);
      }
      throw new AssemblerError("invalid mov destination", line);
    }
    const size = this.operandSize(dest, source);
    if ((dest.type === "reg8" || dest.type === "reg16") &&
        (source.type === "mem" || source.type === source.type)) {
      if (source.type === "reg8" || source.type === "reg16" || source.type === "mem") {
        return this.withModRm(size === 8 ? 0x8a : 0x8b, dest.index, source, pc, line, allowUnknown);
      }
    }
    if (dest.type === "mem" && (source.type === "reg8" || source.type === "reg16")) {
      return this.withModRm(size === 8 ? 0x88 : 0x89, source.index, dest, pc, line, allowUnknown);
    }
    throw new AssemblerError("unsupported mov operand combination", line);
  }
  encodeAluLike(mnemonic, operands, pc, line, allowUnknown) {
    if (operands.length !== 2) {
      throw new AssemblerError(`${mnemonic} requires two operands`, line);
    }
    const [dest, source] = operands;
    const size = this.operandSize(dest, source);
    if (source.type === "imm") {
      if (mnemonic === "xchg") {
        throw new AssemblerError("xchg cannot take an immediate", line);
      }
      const imm = this.immediateBytes(source, size, pc, line, allowUnknown);
      if (mnemonic === "test") {
        return this.withModRm(size === 8 ? 0xf6 : 0xf7, 0, dest, pc, line, allowUnknown, imm);
      }
      return this.withModRm(size === 8 ? 0x80 : 0x81, ALU_OPCODES[mnemonic],
        dest, pc, line, allowUnknown, imm);
    }
    if (mnemonic === "xchg") {
      if (dest.type === "reg8" || dest.type === "reg16") {
        return this.withModRm(size === 8 ? 0x86 : 0x87, dest.index, source, pc, line, allowUnknown);
      }
      if (source.type === "reg8" || source.type === "reg16") {
        return this.withModRm(size === 8 ? 0x86 : 0x87, source.index, dest, pc, line, allowUnknown);
      }
      throw new AssemblerError("xchg requires a register operand", line);
    }
    if (mnemonic === "test") {
      if (source.type === "reg8" || source.type === "reg16") {
        return this.withModRm(size === 8 ? 0x84 : 0x85, source.index, dest, pc, line, allowUnknown);
      }
      if (dest.type === "reg8" || dest.type === "reg16") {
        return this.withModRm(size === 8 ? 0x84 : 0x85, dest.index, source, pc, line, allowUnknown);
      }
      throw new AssemblerError("test requires a register operand", line);
    }
    const base = ALU_OPCODES[mnemonic] << 3;
    if ((dest.type === "reg8" || dest.type === "reg16") &&
        (source.type === "mem" || source.type === "reg8" || source.type === "reg16")) {
      return this.withModRm(base | (size === 8 ? 2 : 3), dest.index, source, pc, line, allowUnknown);
    }
    if (dest.type === "mem" && (source.type === "reg8" || source.type === "reg16")) {
      return this.withModRm(base | (size === 8 ? 0 : 1), source.index, dest, pc, line, allowUnknown);
    }
    throw new AssemblerError(`unsupported ${mnemonic} operand combination`, line);
  }
  encodeUnary(mnemonic, operands, pc, line, allowUnknown) {
    if (mnemonic === "imul" && operands.length >= 2) {
      const dest = operands[0];
      if (dest.type !== "reg16") {
        throw new AssemblerError("imul destination must be reg16", line);
      }
      if (operands.length === 2 && operands[1].type === "imm") {
        const imm = this.immediateBytes(operands[1], 16, pc, line, allowUnknown);
        return this.withModRm(0x69, dest.index, dest, pc, line, allowUnknown, imm);
      }
      if (operands.length === 3 && operands[2].type === "imm") {
        const imm = this.immediateBytes(operands[2], 16, pc, line, allowUnknown);
        return this.withModRm(0x69, dest.index, operands[1], pc, line, allowUnknown, imm);
      }
      throw new AssemblerError("unsupported imul form", line);
    }
    if (operands.length !== 1) {
      throw new AssemblerError(`${mnemonic} requires one operand`, line);
    }
    const operand = operands[0];
    const size = this.operandSize(operand, null, 16);
    if (mnemonic === "inc" || mnemonic === "dec") {
      if (operand.type === "reg16") {
        return [(mnemonic === "inc" ? 0x40 : 0x48) + operand.index];
      }
      if (size === 8) {
        return this.withModRm(0xfe, mnemonic === "inc" ? 0 : 1, operand, pc, line, allowUnknown);
      }
      return this.withModRm(0xff, mnemonic === "inc" ? 0 : 1, operand, pc, line, allowUnknown);
    }
    const group = { not: 2, neg: 3, mul: 4, imul: 5, div: 6, idiv: 7 }[mnemonic];
    return this.withModRm(size === 8 ? 0xf6 : 0xf7, group, operand, pc, line, allowUnknown);
  }
  encodeShift(mnemonic, operands, pc, line, allowUnknown) {
    if (operands.length !== 2) {
      throw new AssemblerError(`${mnemonic} requires operand, count`, line);
    }
    const [dest, count] = operands;
    const size = this.operandSize(dest, null, 16);
    const group = SHIFT_OPCODES[mnemonic];
    if (count.type === "reg8" && count.name === "cl") {
      return this.withModRm(size === 8 ? 0xd2 : 0xd3, group, dest, pc, line, allowUnknown);
    }
    if (count.type !== "imm") {
      throw new AssemblerError("shift count must be cl or an immediate", line);
    }
    const value = this.evaluate(count.expr, pc, line, allowUnknown);
    if (value === 1 && !expressionHasIdentifier(count.expr)) {
      return this.withModRm(size === 8 ? 0xd0 : 0xd1, group, dest, pc, line, allowUnknown);
    }
    return this.withModRm(size === 8 ? 0xc0 : 0xc1, group, dest, pc, line,
      allowUnknown, [value & 0xff]);
  }
  encodePushPop(mnemonic, operands, pc, line, allowUnknown) {
    if (operands.length !== 1) {
      throw new AssemblerError(`${mnemonic} requires one operand`, line);
    }
    const operand = operands[0];
    if (operand.type === "seg") {
      if (mnemonic === "push") {
        return [[0x06, 0x0e, 0x16, 0x1e][operand.index]];
      }
      if (operand.name === "cs") {
        throw new AssemblerError("pop cs is not encodable", line);
      }
      return [[0x07, null, 0x17, 0x1f][operand.index]];
    }
    if (mnemonic === "push") {
      if (operand.type === "reg16") return [0x50 + operand.index];
      if (operand.type === "imm") {
        return [0x68, ...this.immediateBytes(operand, 16, pc, line, allowUnknown)];
      }
      if (operand.type === "mem") {
        return this.withModRm(0xff, 6, operand, pc, line, allowUnknown);
      }
    } else {
      if (operand.type === "reg16") return [0x58 + operand.index];
      if (operand.type === "mem") {
        return this.withModRm(0x8f, 0, operand, pc, line, allowUnknown);
      }
    }
    throw new AssemblerError(`unsupported ${mnemonic} operand`, line);
  }
  encodeRel8(opcode, operands, pc, line, allowUnknown, mnemonic) {
    if (operands.length !== 1 || operands[0].type !== "imm") {
      throw new AssemblerError(`${mnemonic} requires a label`, line);
    }
    const target = this.evaluate(operands[0].expr, pc, line, allowUnknown);
    const displacement = target - (pc + 2);
    if (!allowUnknown && (displacement < -128 || displacement > 127)) {
      throw new AssemblerError(`${mnemonic} target out of rel8 range`, line);
    }
    return [opcode, displacement & 0xff];
  }
  encodeConditional(mnemonic, operands, pc, line, allowUnknown) {
    const code = CONDITION_ALIASES[mnemonic];
    return this.encodeRel8(0x70 + code, operands, pc, line, allowUnknown, mnemonic);
  }
  encodeJumpCall(mnemonic, operands, operandText, pc, line, allowUnknown) {
    let text = operandText.trim();
    let short = false;
    let far = false;
    const modifier = text.match(/^(short|near|far)\s+/iu);
    if (modifier) {
      short = modifier[1].toLowerCase() === "short";
      far = modifier[1].toLowerCase() === "far";
      text = text.slice(modifier[0].length).trim();
      operands = [parseOperand(text, line)];
    }
    if (operands.length !== 1) {
      throw new AssemblerError(`${mnemonic} requires one operand`, line);
    }
    const operand = operands[0];
    if (operand.type === "mem") {
      const group = mnemonic === "call" ? (far ? 3 : 2) : (far ? 5 : 4);
      return this.withModRm(0xff, group, operand, pc, line, allowUnknown);
    }
    if (operand.type === "reg16") {
      if (far) throw new AssemblerError(`far ${mnemonic} cannot use a register`, line);
      return this.withModRm(0xff, mnemonic === "call" ? 2 : 4, operand, pc, line, allowUnknown);
    }
    if (operand.type !== "imm") {
      throw new AssemblerError(`unsupported ${mnemonic} operand`, line);
    }
    const farDirect = operand.expr.match(/^(.+?)\s*:\s*(.+)$/u);
    if (farDirect && !operand.expr.includes("[")) {
      const segment = this.evaluate(farDirect[1], pc, line, allowUnknown);
      const offset = this.evaluate(farDirect[2], pc, line, allowUnknown);
      return [mnemonic === "call" ? 0x9a : 0xea,
        offset & 0xff, (offset >> 8) & 0xff,
        segment & 0xff, (segment >> 8) & 0xff];
    }
    if (short) {
      if (mnemonic === "call") throw new AssemblerError("call short is not encodable", line);
      return this.encodeRel8(0xeb, operands, pc, line, allowUnknown, mnemonic);
    }
    const target = this.evaluate(operand.expr, pc, line, allowUnknown);
    const displacement = target - (pc + 3);
    return [mnemonic === "call" ? 0xe8 : 0xe9,
      displacement & 0xff, (displacement >> 8) & 0xff];
  }
  encodeInOut(mnemonic, operands, pc, line, allowUnknown) {
    if (operands.length !== 2) {
      throw new AssemblerError(`${mnemonic} requires two operands`, line);
    }
    const accumulator = mnemonic === "in" ? operands[0] : operands[1];
    const port = mnemonic === "in" ? operands[1] : operands[0];
    if (accumulator.name !== "al" && accumulator.name !== "ax") {
      throw new AssemblerError(`${mnemonic} uses al or ax`, line);
    }
    const word = accumulator.name === "ax";
    if (port.type === "reg16" && port.name === "dx") {
      if (mnemonic === "in") return [word ? 0xed : 0xec];
      return [word ? 0xef : 0xee];
    }
    if (port.type === "imm") {
      const imm = this.immediateBytes(port, 8, pc, line, allowUnknown);
      if (mnemonic === "in") return [word ? 0xe5 : 0xe4, ...imm];
      return [word ? 0xe7 : 0xe6, ...imm];
    }
    throw new AssemblerError(`${mnemonic} port must be dx or imm8`, line);
  }
}
export function assemble(source, options = {}) {
  return new Assembler(options).assemble(source);
}
export { CONDITION_NAMES };
