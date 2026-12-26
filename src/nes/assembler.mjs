import { opcodeFor, modesFor } from "./opcodes.mjs";

export class AssemblerError extends Error {
  constructor(message, lineNumber) {
    super(lineNumber ? `line ${lineNumber}: ${message}` : message);
    this.name = "AssemblerError";
    this.lineNumber = lineNumber;
  }
}

function stripComment(line) {
  let inString = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      inString = !inString;
    }
    if (!inString && ch === ";") {
      return line.slice(0, i);
    }
  }
  return line;
}

function splitOperands(text) {
  const parts = [];
  let current = "";
  let depth = 0;
  let inString = false;
  for (const ch of text) {
    if (ch === '"') {
      inString = !inString;
    }
    if (!inString && ch === "(") {
      depth += 1;
    }
    if (!inString && ch === ")") {
      depth -= 1;
    }
    if (!inString && depth === 0 && ch === ",") {
      parts.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim() !== "" || parts.length > 0) {
    parts.push(current.trim());
  }
  return parts;
}

export class Assembler {
  constructor(origin = 0x8000) {
    this.origin = origin & 0xffff;
    this.labels = new Map();
    this.constants = new Map();
  }

  evaluate(expression, lineNumber, pass, pc = 0) {
    let text = expression.trim();
    if (text === "*") {
      return pc;
    }
    let prefix = null;
    if (text.startsWith("<") || text.startsWith(">")) {
      prefix = text[0];
      text = text.slice(1).trim();
    }
    let value = this.evaluateSum(text, lineNumber, pass, pc);
    if (prefix === "<") {
      value &= 0xff;
    } else if (prefix === ">") {
      value = (value >> 8) & 0xff;
    }
    return value;
  }

  evaluateSum(text, lineNumber, pass, pc) {
    const tokens = [];
    let current = "";
    for (let i = 0; i < text.length; i += 1) {
      const ch = text[i];
      if ((ch === "+" || ch === "-") && i > 0) {
        tokens.push(current.trim());
        tokens.push(ch);
        current = "";
      } else {
        current += ch;
      }
    }
    tokens.push(current.trim());
    let result = this.evaluateTerm(tokens[0], lineNumber, pass, pc);
    for (let i = 1; i < tokens.length; i += 2) {
      const operator = tokens[i];
      const term = this.evaluateTerm(tokens[i + 1], lineNumber, pass, pc);
      if (operator === "+") {
        result += term;
      } else {
        result -= term;
      }
    }
    return result;
  }

  evaluateTerm(term, lineNumber, pass, pc) {
    const text = term.trim();
    if (text === "") {
      throw new AssemblerError("empty expression term", lineNumber);
    }
    if (text === "*") {
      return pc;
    }
    if (text.startsWith("$")) {
      const value = Number.parseInt(text.slice(1), 16);
      if (Number.isNaN(value)) {
        throw new AssemblerError(`bad hex number ${text}`, lineNumber);
      }
      return value;
    }
    if (text.startsWith("%")) {
      const value = Number.parseInt(text.slice(1), 2);
      if (Number.isNaN(value)) {
        throw new AssemblerError(`bad binary number ${text}`, lineNumber);
      }
      return value;
    }
    if (text.startsWith("0x") || text.startsWith("0X")) {
      return Number.parseInt(text.slice(2), 16);
    }
    if (/^-?\d+$/.test(text)) {
      return Number.parseInt(text, 10);
    }
    if (/^'.'$/.test(text)) {
      return text.charCodeAt(1);
    }
    if (this.constants.has(text)) {
      return this.constants.get(text);
    }
    if (this.labels.has(text)) {
      return this.labels.get(text);
    }
    if (pass === 1) {
      return 0x8000;
    }
    throw new AssemblerError(`undefined symbol ${text}`, lineNumber);
  }

  isKnownSmall(expression) {
    const text = expression.trim();
    if (/^\$[0-9a-fA-F]{1,2}$/.test(text)) {
      return true;
    }
    if (/^%[01]{1,8}$/.test(text)) {
      return true;
    }
    if (/^\d+$/.test(text) && Number.parseInt(text, 10) < 256) {
      return true;
    }
    if (this.constants.has(text) && this.constants.get(text) < 256) {
      return true;
    }
    return false;
  }

  chooseMode(mnemonic, operand, lineNumber) {
    const modes = modesFor(mnemonic);
    if (modes.length === 0) {
      throw new AssemblerError(`unknown mnemonic ${mnemonic}`, lineNumber);
    }
    const text = operand.trim();
    if (text === "") {
      if (modes.includes("imp")) {
        return { mode: "imp", expression: null };
      }
      if (modes.includes("acc")) {
        return { mode: "acc", expression: null };
      }
      throw new AssemblerError(`${mnemonic} requires an operand`, lineNumber);
    }
    if (text.toUpperCase() === "A" && modes.includes("acc")) {
      return { mode: "acc", expression: null };
    }
    if (text.startsWith("#")) {
      return { mode: "imm", expression: text.slice(1).trim() };
    }
    let match = text.match(/^\(\s*(.+?)\s*,\s*[Xx]\s*\)$/);
    if (match) {
      return { mode: "izx", expression: match[1].trim() };
    }
    match = text.match(/^\(\s*(.+?)\s*\)\s*,\s*[Yy]$/);
    if (match) {
      return { mode: "izy", expression: match[1].trim() };
    }
    match = text.match(/^\(\s*(.+?)\s*\)$/);
    if (match) {
      return { mode: "ind", expression: match[1].trim() };
    }
    match = text.match(/^(.+?)\s*,\s*([XxYy])$/);
    if (match) {
      const expression = match[1].trim();
      const register = match[2].toUpperCase();
      const forceZeroPage = expression.startsWith("<");
      const small = forceZeroPage || this.isKnownSmall(expression);
      if (register === "X") {
        if (small && modes.includes("zpx")) {
          return { mode: "zpx", expression };
        }
        return { mode: "abx", expression };
      }
      if (small && modes.includes("zpy")) {
        return { mode: "zpy", expression };
      }
      return { mode: "aby", expression };
    }
    if (modes.includes("rel")) {
      return { mode: "rel", expression: text };
    }
    const forceZeroPage = text.startsWith("<");
    const small = forceZeroPage || this.isKnownSmall(text);
    if (small && modes.includes("zp")) {
      return { mode: "zp", expression: text };
    }
    if (modes.includes("abs")) {
      return { mode: "abs", expression: text };
    }
    if (modes.includes("zp")) {
      return { mode: "zp", expression: text };
    }
    throw new AssemblerError(`no addressing mode for ${mnemonic} ${text}`, lineNumber);
  }

  assemble(source) {
    const lines = source.split(/\r?\n/);
    this.labels.clear();
    this.constants.clear();
    let output = new Map();
    let minAddress = null;
    let maxAddress = null;
    for (let pass = 1; pass <= 2; pass += 1) {
      let pc = this.origin;
      output = new Map();
      minAddress = null;
      maxAddress = null;
      const emit = (byte) => {
        if (pass === 2) {
          output.set(pc, byte & 0xff);
          if (minAddress === null || pc < minAddress) {
            minAddress = pc;
          }
          if (maxAddress === null || pc > maxAddress) {
            maxAddress = pc;
          }
        }
        pc = (pc + 1) & 0xffff;
      };
      for (let index = 0; index < lines.length; index += 1) {
        const lineNumber = index + 1;
        let line = stripComment(lines[index]).trim();
        if (line === "") {
          continue;
        }
        const labelMatch = line.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*:\s*(.*)$/);
        if (labelMatch) {
          if (pass === 1) {
            if (this.labels.has(labelMatch[1])) {
              throw new AssemblerError(`duplicate label ${labelMatch[1]}`, lineNumber);
            }
            this.labels.set(labelMatch[1], pc);
          }
          line = labelMatch[2].trim();
          if (line === "") {
            continue;
          }
        }
        const assignMatch = line.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+)$/);
        if (assignMatch && !line.startsWith(".")) {
          const value = this.evaluate(assignMatch[2], lineNumber, pass, pc);
          this.constants.set(assignMatch[1], value);
          continue;
        }
        if (line.startsWith(".")) {
          const directiveMatch = line.match(/^\.([A-Za-z]+)\s*(.*)$/);
          const directive = directiveMatch[1].toLowerCase();
          const argument = directiveMatch[2].trim();
          if (directive === "org") {
            pc = this.evaluate(argument, lineNumber, pass, pc) & 0xffff;
          } else if (directive === "byte" || directive === "db") {
            for (const part of splitOperands(argument)) {
              if (part.startsWith('"') && part.endsWith('"')) {
                for (const ch of part.slice(1, -1)) {
                  emit(ch.charCodeAt(0));
                }
              } else {
                emit(this.evaluate(part, lineNumber, pass, pc));
              }
            }
          } else if (directive === "word" || directive === "dw") {
            for (const part of splitOperands(argument)) {
              const value = this.evaluate(part, lineNumber, pass, pc);
              emit(value & 0xff);
              emit((value >> 8) & 0xff);
            }
          } else if (directive === "res" || directive === "ds") {
            const parts = splitOperands(argument);
            const count = this.evaluate(parts[0], lineNumber, pass, pc);
            const fill = parts[1] ? this.evaluate(parts[1], lineNumber, pass, pc) : 0;
            for (let i = 0; i < count; i += 1) {
              emit(fill);
            }
          } else if (directive === "text") {
            const stringMatch = argument.match(/^"(.*)"$/);
            if (!stringMatch) {
              throw new AssemblerError(".text requires a quoted string", lineNumber);
            }
            for (const ch of stringMatch[1]) {
              emit(ch.charCodeAt(0));
            }
          } else {
            throw new AssemblerError(`unknown directive .${directive}`, lineNumber);
          }
          continue;
        }
        const instructionMatch = line.match(/^([A-Za-z]{3})\b\s*(.*)$/);
        if (!instructionMatch) {
          throw new AssemblerError(`cannot parse: ${line}`, lineNumber);
        }
        const mnemonic = instructionMatch[1].toUpperCase();
        const operand = instructionMatch[2].trim();
        const chosen = this.chooseMode(mnemonic, operand, lineNumber);
        const op = opcodeFor(mnemonic, chosen.mode);
        if (!op) {
          throw new AssemblerError(
            `${mnemonic} does not support ${chosen.mode} addressing`,
            lineNumber,
          );
        }
        const instructionPc = pc;
        emit(op.opcode);
        if (chosen.mode === "imm" || chosen.mode === "zp" || chosen.mode === "zpx" ||
            chosen.mode === "zpy" || chosen.mode === "izx" || chosen.mode === "izy") {
          emit(this.evaluate(chosen.expression, lineNumber, pass, instructionPc));
        } else if (chosen.mode === "abs" || chosen.mode === "abx" ||
                   chosen.mode === "aby" || chosen.mode === "ind") {
          const value = this.evaluate(chosen.expression, lineNumber, pass, instructionPc);
          emit(value & 0xff);
          emit((value >> 8) & 0xff);
        } else if (chosen.mode === "rel") {
          const target = this.evaluate(chosen.expression, lineNumber, pass, instructionPc);
          const offset = target - (instructionPc + 2);
          if (pass === 2 && (offset < -128 || offset > 127)) {
            throw new AssemblerError(`branch target out of range (${offset})`, lineNumber);
          }
          emit(offset & 0xff);
        }
      }
    }
    if (minAddress === null) {
      return {
        bytes: new Uint8Array(0),
        origin: this.origin,
        labels: new Map(this.labels),
        size: 0,
      };
    }
    const size = maxAddress - minAddress + 1;
    const bytes = new Uint8Array(size);
    for (const [address, byte] of output) {
      bytes[address - minAddress] = byte;
    }
    return {
      bytes,
      origin: minAddress,
      labels: new Map(this.labels),
      constants: new Map(this.constants),
      size,
    };
  }
}

export function assemble(source, origin = 0x8000) {
  return new Assembler(origin).assemble(source);
}

export function assembleToPrg(source, options = {}) {
  const origin = options.origin ?? 0x8000;
  const prgSize = options.prgSize ?? 0x4000;
  const resetVector = options.resetVector ?? origin;
  const nmiVector = options.nmiVector ?? resetVector;
  const irqVector = options.irqVector ?? resetVector;
  const result = assemble(source, origin);
  const prg = new Uint8Array(prgSize);
  const offset = (result.origin - 0x8000) % prgSize;
  const normalizedOffset = offset < 0 ? offset + prgSize : offset;
  prg.set(result.bytes.subarray(0, prgSize - normalizedOffset), normalizedOffset);
  const vectorBase = prgSize - 6;
  prg[vectorBase] = nmiVector & 0xff;
  prg[vectorBase + 1] = (nmiVector >> 8) & 0xff;
  prg[vectorBase + 2] = resetVector & 0xff;
  prg[vectorBase + 3] = (resetVector >> 8) & 0xff;
  prg[vectorBase + 4] = irqVector & 0xff;
  prg[vectorBase + 5] = (irqVector >> 8) & 0xff;
  return { prg, ...result };
}
