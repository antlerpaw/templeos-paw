const REGISTERS = new Map([
  ["b", 0], ["c", 1], ["d", 2], ["e", 3],
  ["h", 4], ["l", 5], ["[hl]", 6], ["a", 7],
]);

const REGISTER_PAIRS = new Map([
  ["bc", 0], ["de", 1], ["hl", 2], ["sp", 3],
]);

const STACK_PAIRS = new Map([
  ["bc", 0], ["de", 1], ["hl", 2], ["af", 3],
]);

const CONDITIONS = new Map([
  ["nz", 0], ["z", 1], ["nc", 2], ["c", 3],
]);

const ALU_OPS = new Map([
  ["add", 0], ["adc", 1], ["sub", 2], ["sbc", 3],
  ["and", 4], ["xor", 5], ["or", 6], ["cp", 7],
]);

const CB_ROTATES = new Map([
  ["rlc", 0], ["rrc", 1], ["rl", 2], ["rr", 3],
  ["sla", 4], ["sra", 5], ["swap", 6], ["srl", 7],
]);

const NO_OPERAND = new Map([
  ["nop", 0x00], ["rlca", 0x07], ["rrca", 0x0f],
  ["rla", 0x17], ["rra", 0x1f], ["daa", 0x27],
  ["cpl", 0x2f], ["scf", 0x37], ["ccf", 0x3f],
  ["halt", 0x76], ["ret", 0xc9], ["reti", 0xd9],
  ["di", 0xf3], ["ei", 0xfb],
]);

export class AssemblerError extends Error {
  constructor(message, line) {
    super(line ? `line ${line}: ${message}` : message);
    this.name = "AssemblerError";
    this.line = line;
  }
}

export function parseNumber(token, labels, line) {
  const text = String(token).trim().toLowerCase();
  if (labels && labels.has(text)) return labels.get(text);
  if (/^-?0x[0-9a-f]+$/.test(text)) return parseInt(text, 16);
  if (/^\$[0-9a-f]+$/.test(text)) return parseInt(text.slice(1), 16);
  if (/^-?0b[01]+$/.test(text)) return parseInt(text.replace("-0b", "-"), 2);
  if (/^-?\d+$/.test(text)) return parseInt(text, 10);
  if (/^'.'$/.test(text)) return text.charCodeAt(1);
  if (labels && /^[a-z_][a-z0-9_]*$/.test(text)) return 0;
  throw new AssemblerError(`cannot parse value '${token}'`, line);
}

function splitOperands(text) {
  if (!text.trim()) return [];
  const operands = [];
  let depth = 0;
  let current = "";
  for (const char of text) {
    if (char === "[" || char === "(") depth += 1;
    if (char === "]" || char === ")") depth -= 1;
    if (char === "," && depth === 0) {
      operands.push(current.trim().toLowerCase());
      current = "";
    } else {
      current += char;
    }
  }
  if (current.trim()) operands.push(current.trim().toLowerCase());
  return operands;
}

function normalizeOperand(operand) {
  return operand.replace(/\(/g, "[").replace(/\)/g, "]").replace(/\s+/g, "");
}

function isRegister(operand) {
  return REGISTERS.has(normalizeOperand(operand));
}

function registerCode(operand) {
  return REGISTERS.get(normalizeOperand(operand));
}

function isImmediate(operand) {
  const text = normalizeOperand(operand);
  return !REGISTERS.has(text)
    && !REGISTER_PAIRS.has(text)
    && !text.startsWith("[");
}

function stripComment(line) {
  let inString = false;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') inString = !inString;
    if (line[i] === ";" && !inString) return line.slice(0, i);
  }
  return line;
}

export class Assembler {
  constructor({ origin = 0x0100 } = {}) {
    this.origin = origin;
    this.labels = new Map();
    this.bytes = [];
    this.address = origin;
    this.fixups = [];
  }

  assemble(source) {
    const lines = String(source).split(/\r?\n/);
    this.firstPass(lines);
    this.secondPass(lines);
    return {
      bytes: Uint8Array.from(this.bytes),
      origin: this.origin,
      labels: new Map(this.labels),
      size: this.bytes.length,
    };
  }

  firstPass(lines) {
    let address = this.origin;
    for (let i = 0; i < lines.length; i++) {
      const parsed = this.parseLine(lines[i], i + 1);
      if (parsed.label) {
        if (this.labels.has(parsed.label)) {
          throw new AssemblerError(`duplicate label '${parsed.label}'`, i + 1);
        }
        this.labels.set(parsed.label, address);
      }
      if (!parsed.mnemonic) continue;
      if (parsed.mnemonic === "org") {
        address = parseNumber(parsed.operands[0], this.labels, i + 1);
        continue;
      }
      address += this.instructionSize(parsed, i + 1);
    }
  }

  secondPass(lines) {
    this.bytes = [];
    this.address = this.origin;
    for (let i = 0; i < lines.length; i++) {
      const parsed = this.parseLine(lines[i], i + 1);
      if (!parsed.mnemonic) continue;
      if (parsed.mnemonic === "org") {
        const target = parseNumber(parsed.operands[0], this.labels, i + 1);
        if (target < this.address) {
          throw new AssemblerError("org cannot move backwards in this mini assembler", i + 1);
        }
        while (this.address < target) this.emit(0x00);
        continue;
      }
      this.encode(parsed, i + 1);
    }
  }

  parseLine(rawLine, lineNumber) {
    void lineNumber;
    let text = stripComment(rawLine).trim();
    let label = null;
    const labelMatch = text.match(/^([A-Za-z_][A-Za-z0-9_]*):\s*(.*)$/);
    if (labelMatch) {
      label = labelMatch[1].toLowerCase();
      text = labelMatch[2].trim();
    }
    if (!text) return { label, mnemonic: null, operands: [] };
    const space = text.search(/\s/);
    const mnemonic = (space === -1 ? text : text.slice(0, space)).toLowerCase();
    const operandText = space === -1 ? "" : text.slice(space + 1).trim();
    const operands = splitOperands(operandText);
    return { label, mnemonic, operands };
  }

  instructionSize(parsed, line) {
    const { mnemonic, operands } = parsed;
    if (mnemonic === "db") return this.dbSize(operands);
    if (mnemonic === "dw") return operands.length * 2;
    if (mnemonic === "ds") return parseNumber(operands[0], this.labels, line);
    if (NO_OPERAND.has(mnemonic)) return 1;
    if (mnemonic === "stop") return 2;
    if (CB_ROTATES.has(mnemonic)) return 2;
    if (mnemonic === "bit" || mnemonic === "res" || mnemonic === "set") return 2;
    if (mnemonic === "ld") return this.ldSize(operands, line);
    if (mnemonic === "ldh") return this.ldhSize(operands);
    if (mnemonic === "inc" || mnemonic === "dec") return 1;
    if (ALU_OPS.has(mnemonic)) return this.aluSize(operands);
    if (mnemonic === "jp") return this.jpSize(operands);
    if (mnemonic === "jr") return 2;
    if (mnemonic === "call") return 3;
    if (mnemonic === "ret") return 1;
    if (mnemonic === "rst") return 1;
    if (mnemonic === "push" || mnemonic === "pop") return 1;
    if (mnemonic === "add") return this.addSize(operands);
    throw new AssemblerError(`unknown mnemonic '${mnemonic}'`, line);
  }

  dbSize(operands) {
    let size = 0;
    for (const operand of operands) {
      const text = operand.trim();
      if (text.startsWith('"') && text.endsWith('"')) size += text.length - 2;
      else size += 1;
    }
    return size;
  }

  ldSize(operands, line) {
    void line;
    const [dstRaw, srcRaw] = operands;
    const dst = normalizeOperand(dstRaw ?? "");
    const src = normalizeOperand(srcRaw ?? "");
    if (dst === "[hl+]" || dst === "[hl-]" || src === "[hl+]" || src === "[hl-]") return 1;
    if (dst === "[bc]" || dst === "[de]" || src === "[bc]" || src === "[de]") return 1;
    if (dst === "sp" && src === "hl") return 1;
    if (dst === "hl" && src.startsWith("sp+")) return 2;
    if (dst === "hl" && src.startsWith("sp-")) return 2;
    if (isRegister(dst) && isRegister(src)) return 1;
    if (REGISTER_PAIRS.has(dst) && isImmediate(src)) return 3;
    if (dst.startsWith("[") && src === "sp") return 3;
    if (dst.startsWith("[") && src === "a") return 3;
    if (dst === "a" && src.startsWith("[")) return 3;
    if (isRegister(dst) && isRegister(src)) return 1;
    if (isRegister(dst) && isImmediate(src)) return 2;
    return 2;
  }

  ldhSize(operands) {
    const [dstRaw, srcRaw] = operands;
    const dst = normalizeOperand(dstRaw ?? "");
    const src = normalizeOperand(srcRaw ?? "");
    if (dst === "[c]" || src === "[c]") return 1;
    return 2;
  }

  aluSize(operands) {
    const operandsNorm = operands.map(normalizeOperand);
    const valueOperand = operandsNorm.length === 2 ? operandsNorm[1] : operandsNorm[0];
    if (valueOperand === "hl" || valueOperand === "sp"
      || REGISTER_PAIRS.has(valueOperand)) return 1;
    if (isRegister(valueOperand)) return 1;
    return 2;
  }

  jpSize(operands) {
    const last = normalizeOperand(operands[operands.length - 1] ?? "");
    if (last === "[hl]" || last === "hl") return 1;
    return 3;
  }

  addSize(operands) {
    const [dstRaw, srcRaw] = operands;
    const dst = normalizeOperand(dstRaw ?? "");
    const src = normalizeOperand(srcRaw ?? "");
    if (dst === "hl" && REGISTER_PAIRS.has(src)) return 1;
    if (dst === "sp") return 2;
    if (dst === "a" && isRegister(src)) return 1;
    if (dst === "a") return 2;
    return this.aluSize(operands);
  }

  emit(byte) {
    this.bytes.push(byte & 0xff);
    this.address += 1;
  }

  emit16(value) {
    this.emit(value & 0xff);
    this.emit((value >> 8) & 0xff);
  }

  value(operand, line) {
    return parseNumber(operand, this.labels, line);
  }

  encode(parsed, line) {
    const { mnemonic, operands } = parsed;
    if (mnemonic === "db") return this.encodeDb(operands, line);
    if (mnemonic === "dw") return this.encodeDw(operands, line);
    if (mnemonic === "ds") return this.encodeDs(operands, line);
    if (NO_OPERAND.has(mnemonic) && operands.length === 0) {
      this.emit(NO_OPERAND.get(mnemonic));
      return;
    }
    if (mnemonic === "stop") {
      this.emit(0x10);
      this.emit(0x00);
      return;
    }
    if (mnemonic === "ld") return this.encodeLd(operands, line);
    if (mnemonic === "ldh") return this.encodeLdh(operands, line);
    if (mnemonic === "inc") return this.encodeIncDec(operands, line, true);
    if (mnemonic === "dec") return this.encodeIncDec(operands, line, false);
    if (mnemonic === "add") return this.encodeAdd(operands, line);
    if (ALU_OPS.has(mnemonic)) return this.encodeAlu(mnemonic, operands, line);
    if (CB_ROTATES.has(mnemonic)) return this.encodeCbRotate(mnemonic, operands, line);
    if (mnemonic === "bit" || mnemonic === "res" || mnemonic === "set") {
      return this.encodeCbBit(mnemonic, operands, line);
    }
    if (mnemonic === "jp") return this.encodeJp(operands, line);
    if (mnemonic === "jr") return this.encodeJr(operands, line);
    if (mnemonic === "call") return this.encodeCall(operands, line);
    if (mnemonic === "ret") return this.encodeRet(operands, line);
    if (mnemonic === "rst") return this.encodeRst(operands, line);
    if (mnemonic === "push") return this.encodePushPop(operands, line, true);
    if (mnemonic === "pop") return this.encodePushPop(operands, line, false);
    throw new AssemblerError(`cannot encode '${mnemonic}'`, line);
  }

  encodeDb(operands, line) {
    for (const operand of operands) {
      const text = operand.trim();
      if (text.startsWith('"') && text.endsWith('"')) {
        for (let i = 1; i < text.length - 1; i++) {
          this.emit(text.charCodeAt(i));
        }
      } else {
        this.emit(this.value(text, line));
      }
    }
  }

  encodeDw(operands, line) {
    for (const operand of operands) {
      this.emit16(this.value(operand, line));
    }
  }

  encodeDs(operands, line) {
    const count = this.value(operands[0], line);
    const fill = operands.length > 1 ? this.value(operands[1], line) : 0;
    for (let i = 0; i < count; i++) this.emit(fill);
  }

  encodeLd(operands, line) {
    const dst = normalizeOperand(operands[0] ?? "");
    const src = normalizeOperand(operands[1] ?? "");
    if (dst === "[bc]" && src === "a") { this.emit(0x02); return; }
    if (dst === "[de]" && src === "a") { this.emit(0x12); return; }
    if (dst === "[hl+]" && src === "a") { this.emit(0x22); return; }
    if (dst === "[hl-]" && src === "a") { this.emit(0x32); return; }
    if (dst === "a" && src === "[bc]") { this.emit(0x0a); return; }
    if (dst === "a" && src === "[de]") { this.emit(0x1a); return; }
    if (dst === "a" && src === "[hl+]") { this.emit(0x2a); return; }
    if (dst === "a" && src === "[hl-]") { this.emit(0x3a); return; }
    if (isRegister(dst) && isRegister(src)) {
      if (dst === "[hl]" && src === "[hl]") {
        throw new AssemblerError("ld [hl],[hl] is HALT encoding, use halt", line);
      }
      this.emit(0x40 + registerCode(dst) * 8 + registerCode(src));
      return;
    }
    if (dst === "sp" && src === "hl") { this.emit(0xf9); return; }
    if (dst === "hl" && (src.startsWith("sp+") || src.startsWith("sp-"))) {
      const sign = src[2] === "-" ? -1 : 1;
      const amount = this.value(src.slice(3), line);
      this.emit(0xf8);
      this.emit((sign * amount) & 0xff);
      return;
    }
    if (REGISTER_PAIRS.has(dst) && isImmediate(src)) {
      this.emit(0x01 + REGISTER_PAIRS.get(dst) * 0x10);
      this.emit16(this.value(src, line));
      return;
    }
    if (dst.startsWith("[") && dst.endsWith("]") && src === "sp") {
      this.emit(0x08);
      this.emit16(this.value(dst.slice(1, -1), line));
      return;
    }
    if (dst.startsWith("[") && dst.endsWith("]") && src === "a") {
      this.emit(0xea);
      this.emit16(this.value(dst.slice(1, -1), line));
      return;
    }
    if (dst === "a" && src.startsWith("[") && src.endsWith("]")) {
      this.emit(0xfa);
      this.emit16(this.value(src.slice(1, -1), line));
      return;
    }
    if (isRegister(dst) && isRegister(src)) {
      if (dst === "[hl]" && src === "[hl]") {
        throw new AssemblerError("ld [hl],[hl] is HALT encoding, use halt", line);
      }
      this.emit(0x40 + registerCode(dst) * 8 + registerCode(src));
      return;
    }
    if (isRegister(dst) && isImmediate(src)) {
      this.emit(0x06 + registerCode(dst) * 8);
      this.emit(this.value(src, line));
      return;
    }
    throw new AssemblerError(`unsupported ld operands '${operands.join(",")}'`, line);
  }

  encodeLdh(operands, line) {
    const dst = normalizeOperand(operands[0] ?? "");
    const src = normalizeOperand(operands[1] ?? "");
    if (dst === "[c]" && src === "a") { this.emit(0xe2); return; }
    if (dst === "a" && src === "[c]") { this.emit(0xf2); return; }
    if (dst.startsWith("[") && src === "a") {
      this.emit(0xe0);
      this.emit(this.value(dst.slice(1, -1), line) & 0xff);
      return;
    }
    if (dst === "a" && src.startsWith("[")) {
      this.emit(0xf0);
      this.emit(this.value(src.slice(1, -1), line) & 0xff);
      return;
    }
    throw new AssemblerError(`unsupported ldh operands '${operands.join(",")}'`, line);
  }

  encodeIncDec(operands, line, increment) {
    const operand = normalizeOperand(operands[0] ?? "");
    if (REGISTER_PAIRS.has(operand)) {
      const base = increment ? 0x03 : 0x0b;
      this.emit(base + REGISTER_PAIRS.get(operand) * 0x10);
      return;
    }
    if (isRegister(operand)) {
      const base = increment ? 0x04 : 0x05;
      this.emit(base + registerCode(operand) * 8);
      return;
    }
    throw new AssemblerError(`unsupported ${increment ? "inc" : "dec"} operand`, line);
  }

  encodeAdd(operands, line) {
    const dst = normalizeOperand(operands[0] ?? "");
    const src = normalizeOperand(operands[1] ?? "");
    if (dst === "hl" && REGISTER_PAIRS.has(src)) {
      this.emit(0x09 + REGISTER_PAIRS.get(src) * 0x10);
      return;
    }
    if (dst === "sp") {
      this.emit(0xe8);
      this.emit(this.value(src, line) & 0xff);
      return;
    }
    this.encodeAlu("add", operands, line);
  }

  encodeAlu(mnemonic, operands, line) {
    const normalized = operands.map(normalizeOperand);
    let valueOperand = normalized[0];
    if (normalized.length === 2) {
      if (normalized[0] !== "a") {
        throw new AssemblerError(`${mnemonic} destination must be a`, line);
      }
      valueOperand = normalized[1];
    }
    const group = ALU_OPS.get(mnemonic);
    if (isRegister(valueOperand)) {
      this.emit(0x80 + group * 8 + registerCode(valueOperand));
      return;
    }
    const immediateOpcodes = [0xc6, 0xce, 0xd6, 0xde, 0xe6, 0xee, 0xf6, 0xfe];
    this.emit(immediateOpcodes[group]);
    this.emit(this.value(valueOperand, line));
  }

  encodeCbRotate(mnemonic, operands, line) {
    const operand = normalizeOperand(operands[0] ?? "");
    if (!isRegister(operand)) {
      throw new AssemblerError(`${mnemonic} needs a register`, line);
    }
    this.emit(0xcb);
    this.emit(CB_ROTATES.get(mnemonic) * 8 + registerCode(operand));
  }

  encodeCbBit(mnemonic, operands, line) {
    const bit = this.value(operands[0], line);
    const operand = normalizeOperand(operands[1] ?? "");
    if (bit < 0 || bit > 7) throw new AssemblerError("bit index out of range", line);
    if (!isRegister(operand)) throw new AssemblerError(`${mnemonic} needs a register`, line);
    const base = mnemonic === "bit" ? 0x40 : mnemonic === "res" ? 0x80 : 0xc0;
    this.emit(0xcb);
    this.emit(base + bit * 8 + registerCode(operand));
  }

  encodeJp(operands, line) {
    const normalized = operands.map(normalizeOperand);
    const last = normalized[normalized.length - 1];
    if (last === "[hl]" || last === "hl") {
      this.emit(0xe9);
      return;
    }
    if (normalized.length === 2 && CONDITIONS.has(normalized[0])) {
      this.emit(0xc2 + CONDITIONS.get(normalized[0]) * 8);
      this.emit16(this.value(normalized[1], line));
      return;
    }
    this.emit(0xc3);
    this.emit16(this.value(normalized[0], line));
  }

  encodeJr(operands, line) {
    const normalized = operands.map(normalizeOperand);
    let targetOperand = normalized[0];
    let opcode = 0x18;
    if (normalized.length === 2 && CONDITIONS.has(normalized[0])) {
      opcode = 0x20 + CONDITIONS.get(normalized[0]) * 8;
      targetOperand = normalized[1];
    }
    const target = this.value(targetOperand, line);
    const offset = target - (this.address + 2);
    if (offset < -128 || offset > 127) {
      throw new AssemblerError(`jr target out of range (${offset})`, line);
    }
    this.emit(opcode);
    this.emit(offset & 0xff);
  }

  encodeCall(operands, line) {
    const normalized = operands.map(normalizeOperand);
    if (normalized.length === 2 && CONDITIONS.has(normalized[0])) {
      this.emit(0xc4 + CONDITIONS.get(normalized[0]) * 8);
      this.emit16(this.value(normalized[1], line));
      return;
    }
    this.emit(0xcd);
    this.emit16(this.value(normalized[0], line));
  }

  encodeRet(operands, line) {
    const normalized = operands.map(normalizeOperand);
    if (normalized.length === 0) {
      this.emit(0xc9);
      return;
    }
    if (CONDITIONS.has(normalized[0])) {
      this.emit(0xc0 + CONDITIONS.get(normalized[0]) * 8);
      return;
    }
    throw new AssemblerError("unsupported ret condition", line);
  }

  encodeRst(operands, line) {
    const vector = this.value(operands[0], line);
    if (vector < 0 || vector > 0x38 || (vector & 0x07) !== 0) {
      throw new AssemblerError(`invalid rst vector ${vector}`, line);
    }
    this.emit(0xc7 + vector);
  }

  encodePushPop(operands, line, push) {
    const operand = normalizeOperand(operands[0] ?? "");
    if (!STACK_PAIRS.has(operand)) {
      throw new AssemblerError(`${push ? "push" : "pop"} needs bc/de/hl/af`, line);
    }
    this.emit((push ? 0xc5 : 0xc1) + STACK_PAIRS.get(operand) * 0x10);
  }
}

export function assemble(source, options = {}) {
  return new Assembler(options).assemble(source);
}

export function assembleToRom(source, rom, offset = 0x0150) {
  const result = assemble(source, { origin: offset });
  rom.set(result.bytes, offset);
  return result;
}
