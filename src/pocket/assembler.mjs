// Two-pass assembler for PawPocket PP-8 machine code.
//
// Supports labels, equ/= constants, org/db/dw/ds/align/incbin/assert
// directives, arithmetic expressions with low/high-byte operators, and
// every primary, EXT and EXT2 instruction form.

import {
  ALU_NAMES,
  CONDITION_NAMES,
  EXT_NAMES,
  EXT_PREFIX,
  EXT2_PREFIX,
  PAIR_NAMES,
  REG_INDEX,
  STACK_PAIR_NAMES,
} from './opcodes.mjs';

export class AssemblerError extends Error {
  constructor(message, line) {
    super(line ? `line ${line}: ${message}` : message);
    this.name = 'AssemblerError';
    this.line = line;
  }
}

function stripComment(line) {
  let inString = false;
  let inChar = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '\\' && (inString || inChar)) {
      i += 1;
      continue;
    }
    if (ch === '"' && !inChar) inString = !inString;
    else if (ch === "'" && !inString) {
      // A quote only opens a character literal when it closes shortly.
      if (!inChar && /^'(\\.|[^'])'/.test(line.slice(i))) inChar = true;
      else if (inChar) inChar = false;
    } else if (ch === ';' && !inString && !inChar) {
      return line.slice(0, i);
    }
  }
  return line;
}

function splitOperands(text) {
  const operands = [];
  let depth = 0;
  let inString = false;
  let current = '';
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '\\' && inString) {
      current += ch + (text[i + 1] ?? '');
      i += 1;
      continue;
    }
    if (ch === '"') inString = !inString;
    if (!inString) {
      if (ch === '(' || ch === '[') depth += 1;
      if (ch === ')' || ch === ']') depth -= 1;
      if (ch === ',' && depth === 0) {
        operands.push(current.trim());
        current = '';
        continue;
      }
    }
    current += ch;
  }
  if (current.trim() !== '' || operands.length > 0) {
    operands.push(current.trim());
  }
  return operands.filter((operand) => operand !== '');
}

function decodeStringLiteral(text, line) {
  const quote = text[0];
  if ((quote !== '"' && quote !== "'") || text[text.length - 1] !== quote) {
    throw new AssemblerError(`bad string literal ${text}`, line);
  }
  const bytes = [];
  const body = text.slice(1, -1);
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    if (ch !== '\\') {
      bytes.push(ch.charCodeAt(0) & 0xff);
      continue;
    }
    const escaped = body[i + 1];
    i += 1;
    const escapes = { n: 10, r: 13, t: 9, 0: 0, '\\': 92, '"': 34, "'": 39 };
    if (!(escaped in escapes)) {
      throw new AssemblerError(`unknown escape \\${escaped}`, line);
    }
    bytes.push(escapes[escaped]);
  }
  return bytes;
}

class ExpressionParser {
  constructor(text, context) {
    this.text = text;
    this.pos = 0;
    this.context = context;
  }

  error(message) {
    throw new AssemblerError(
      `${message} in expression "${this.text}"`,
      this.context.line,
    );
  }

  skipSpace() {
    while (this.pos < this.text.length && /\s/.test(this.text[this.pos])) {
      this.pos += 1;
    }
  }

  peek() {
    this.skipSpace();
    return this.text[this.pos] ?? '';
  }

  consume(token) {
    this.skipSpace();
    if (this.text.startsWith(token, this.pos)) {
      this.pos += token.length;
      return true;
    }
    return false;
  }

  parse() {
    const value = this.parseComparison();
    this.skipSpace();
    if (this.pos < this.text.length) {
      this.error(`unexpected "${this.text.slice(this.pos)}"`);
    }
    return value;
  }

  parseComparison() {
    const left = this.parseOr();
    const operators = ['==', '!=', '>=', '<=', '>', '<'];
    for (const operator of operators) {
      if (this.consume(operator)) {
        const right = this.parseOr();
        switch (operator) {
          case '==': return left === right ? 1 : 0;
          case '!=': return left !== right ? 1 : 0;
          case '>=': return left >= right ? 1 : 0;
          case '<=': return left <= right ? 1 : 0;
          case '>': return left > right ? 1 : 0;
          case '<': return left < right ? 1 : 0;
          default: return 0;
        }
      }
    }
    return left;
  }

  parseOr() {
    let value = this.parseXor();
    while (this.consume('|')) value = value | this.parseXor();
    return value;
  }

  parseXor() {
    let value = this.parseAnd();
    while (this.consume('^')) value = value ^ this.parseAnd();
    return value;
  }

  parseAnd() {
    let value = this.parseShift();
    while (true) {
      this.skipSpace();
      if (this.text[this.pos] === '&' && this.text[this.pos + 1] !== '&') {
        this.pos += 1;
        value = value & this.parseShift();
      } else break;
    }
    return value;
  }

  parseShift() {
    let value = this.parseAdd();
    while (true) {
      if (this.consume('<<')) value = value << this.parseAdd();
      else if (this.consume('>>')) value = value >> this.parseAdd();
      else break;
    }
    return value;
  }

  parseAdd() {
    let value = this.parseMul();
    while (true) {
      if (this.consume('+')) value = value + this.parseMul();
      else if (this.consume('-')) value = value - this.parseMul();
      else break;
    }
    return value;
  }

  parseMul() {
    let value = this.parseUnary();
    while (true) {
      if (this.consume('*')) value = value * this.parseUnary();
      else if (this.consume('/')) {
        const divisor = this.parseUnary();
        if (divisor === 0) this.error('division by zero');
        value = Math.trunc(value / divisor);
      } else if (this.consume('%')) {
        const divisor = this.parseUnary();
        if (divisor === 0) this.error('modulo by zero');
        value = value % divisor;
      } else break;
    }
    return value;
  }

  parseUnary() {
    if (this.consume('-')) return -this.parseUnary();
    if (this.consume('+')) return this.parseUnary();
    if (this.consume('~')) return ~this.parseUnary();
    if (this.consume('<')) return this.parseUnary() & 0xff;
    if (this.consume('>')) return (this.parseUnary() >> 8) & 0xff;
    return this.parsePrimary();
  }

  parsePrimary() {
    this.skipSpace();
    const rest = this.text.slice(this.pos);
    if (rest.startsWith('(')) {
      this.pos += 1;
      const value = this.parseComparison();
      if (!this.consume(')')) this.error('missing closing parenthesis');
      return value;
    }
    let match = rest.match(/^\$([0-9a-fA-F]+)/);
    if (match) {
      this.pos += match[0].length;
      return parseInt(match[1], 16);
    }
    if (rest.startsWith('$')) {
      this.pos += 1;
      return this.context.pc;
    }
    match = rest.match(/^0[xX]([0-9a-fA-F]+)/);
    if (match) {
      this.pos += match[0].length;
      return parseInt(match[1], 16);
    }
    match = rest.match(/^%([01]+)/);
    if (match) {
      this.pos += match[0].length;
      return parseInt(match[1], 2);
    }
    match = rest.match(/^0[bB]([01]+)/);
    if (match) {
      this.pos += match[0].length;
      return parseInt(match[1], 2);
    }
    match = rest.match(/^'((?:\\.)|[^'])'/);
    if (match) {
      this.pos += match[0].length;
      return decodeStringLiteral(match[0], this.context.line)[0];
    }
    match = rest.match(/^[0-9]+/);
    if (match) {
      this.pos += match[0].length;
      return parseInt(match[0], 10);
    }
    match = rest.match(/^[A-Za-z_][A-Za-z0-9_.]*/);
    if (match) {
      this.pos += match[0].length;
      return this.context.resolveSymbol(match[0]);
    }
    this.error(`unexpected character "${rest[0] ?? ''}"`);
    return 0;
  }
}

function normalizeOperand(operand) {
  return operand.trim().toLowerCase().replace(/\s+/g, '');
}

export class Assembler {
  constructor(options = {}) {
    this.options = options;
    this.symbols = new Map();
    this.statements = [];
  }

  assemble(source) {
    this.symbols = new Map();
    this.statements = this.parseSource(source);
    this.runPass(1);
    const output = this.runPass(2);
    const symbols = {};
    for (const [name, symbol] of this.symbols) {
      symbols[name] =
        symbol.type === 'label'
          ? symbol.value
          : this.evaluate(symbol.expr, 0, symbol.line, new Set());
    }
    return {
      bytes: output.bytes,
      baseAddress: output.baseAddress,
      endAddress: output.endAddress,
      symbols,
      listing: output.listing,
    };
  }

  parseSource(source) {
    const statements = [];
    const lines = String(source).split(/\r?\n/);
    lines.forEach((rawLine, index) => {
      const line = index + 1;
      let text = stripComment(rawLine).trim();
      if (text === '') return;
      let label = null;
      const equMatch = text.match(
        /^([A-Za-z_][A-Za-z0-9_.]*)\s+(equ)\s+(.+)$/i,
      );
      const assignMatch = text.match(
        /^([A-Za-z_][A-Za-z0-9_.]*)\s*=\s*(.+)$/,
      );
      if (equMatch || assignMatch) {
        const match = equMatch ?? assignMatch;
        statements.push({
          line,
          raw: rawLine,
          label: null,
          mnemonic: 'equ',
          operandsText: match[match.length - 1],
          equName: match[1],
        });
        return;
      }
      const labelMatch = text.match(/^([A-Za-z_][A-Za-z0-9_.]*):\s*(.*)$/);
      if (labelMatch) {
        label = labelMatch[1];
        text = labelMatch[2].trim();
        if (text === '') {
          statements.push({
            line,
            raw: rawLine,
            label,
            mnemonic: null,
            operandsText: '',
          });
          return;
        }
      }
      const parts = text.match(/^(\.?[A-Za-z][A-Za-z0-9]*)\s*(.*)$/);
      if (!parts) {
        throw new AssemblerError(`cannot parse "${text}"`, line);
      }
      statements.push({
        line,
        raw: rawLine,
        label,
        mnemonic: parts[1].toLowerCase().replace(/^\./, ''),
        operandsText: parts[2].trim(),
      });
    });
    return statements;
  }

  evaluate(text, pc, line, resolving = new Set(), pass = 2) {
    const parser = new ExpressionParser(text, {
      pc,
      line,
      resolveSymbol: (name) => {
        const symbol = this.symbols.get(name);
        if (!symbol) {
          if (pass === 1) return 0;
          throw new AssemblerError(`undefined symbol "${name}"`, line);
        }
        if (symbol.type === 'label') return symbol.value;
        if (resolving.has(name)) {
          throw new AssemblerError(`circular equ definition "${name}"`, line);
        }
        resolving.add(name);
        const value = this.evaluate(symbol.expr, pc, symbol.line, resolving, pass);
        resolving.delete(name);
        return value;
      },
    });
    return parser.parse();
  }

  runPass(pass) {
    let pc = 0;
    let baseAddress = null;
    let endAddress = 0;
    const written = new Map();
    const listing = [];
    const emit = (address, bytes, statement) => {
      if (pass === 2) {
        bytes.forEach((byte, i) => {
          const at = address + i;
          if (written.has(at)) {
            throw new AssemblerError(
              `address $${at.toString(16)} written twice`,
              statement.line,
            );
          }
          written.set(at, byte & 0xff);
        });
        listing.push({
          line: statement.line,
          address,
          bytes: [...bytes],
          source: statement.raw.trim(),
        });
      }
      if (baseAddress === null || address < baseAddress) {
        baseAddress = address;
      }
      endAddress = Math.max(endAddress, address + bytes.length);
    };

    for (const statement of this.statements) {
      if (statement.label) {
        if (pass === 1) {
          if (this.symbols.has(statement.label)) {
            throw new AssemblerError(
              `duplicate label "${statement.label}"`,
              statement.line,
            );
          }
          this.symbols.set(statement.label, { type: 'label', value: pc });
        }
      }
      if (!statement.mnemonic) continue;
      const mnemonic = statement.mnemonic;
      if (mnemonic === 'equ') {
        if (pass === 1) {
          if (this.symbols.has(statement.equName)) {
            throw new AssemblerError(
              `duplicate symbol "${statement.equName}"`,
              statement.line,
            );
          }
          this.symbols.set(statement.equName, {
            type: 'equ',
            expr: statement.operandsText,
            line: statement.line,
          });
        }
        continue;
      }
      if (mnemonic === 'org') {
        pc = this.evaluate(statement.operandsText, pc, statement.line, new Set(), pass);
        if (pc < 0 || pc > 0xffff) {
          throw new AssemblerError(`org address ${pc} out of range`, statement.line);
        }
        continue;
      }
      if (mnemonic === 'db' || mnemonic === 'byte') {
        const bytes = [];
        for (const operand of splitOperands(statement.operandsText)) {
          const trimmed = operand.trim();
          if (
            (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
            (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length > 3)
          ) {
            bytes.push(...decodeStringLiteral(trimmed, statement.line));
          } else {
            const value = this.evaluate(trimmed, pc + bytes.length, statement.line, new Set(), pass);
            this.checkByte(value, statement.line);
            bytes.push(value & 0xff);
          }
        }
        emit(pc, bytes, statement);
        pc += bytes.length;
        continue;
      }
      if (mnemonic === 'dw' || mnemonic === 'word') {
        const bytes = [];
        for (const operand of splitOperands(statement.operandsText)) {
          const value = this.evaluate(operand, pc + bytes.length, statement.line, new Set(), pass);
          this.checkWord(value, statement.line);
          bytes.push(value & 0xff, (value >> 8) & 0xff);
        }
        emit(pc, bytes, statement);
        pc += bytes.length;
        continue;
      }
      if (mnemonic === 'ds') {
        const operands = splitOperands(statement.operandsText);
        const count = this.evaluate(operands[0], pc, statement.line, new Set(), 2);
        const fill = operands[1]
          ? this.evaluate(operands[1], pc, statement.line, new Set(), pass)
          : (this.options.fillByte ?? 0);
        if (count < 0 || pc + count > 0x10000) {
          throw new AssemblerError(`ds count ${count} out of range`, statement.line);
        }
        emit(pc, new Array(count).fill(fill & 0xff), statement);
        pc += count;
        continue;
      }
      if (mnemonic === 'align') {
        const operands = splitOperands(statement.operandsText);
        const boundary = this.evaluate(operands[0], pc, statement.line, new Set(), 2);
        if (boundary <= 0 || (boundary & (boundary - 1)) !== 0) {
          throw new AssemblerError('align boundary must be a power of two', statement.line);
        }
        const padding = (boundary - (pc % boundary)) % boundary;
        const fill = operands[1]
          ? this.evaluate(operands[1], pc, statement.line, new Set(), pass)
          : (this.options.fillByte ?? 0);
        emit(pc, new Array(padding).fill(fill & 0xff), statement);
        pc += padding;
        continue;
      }
      if (mnemonic === 'incbin') {
        const operands = splitOperands(statement.operandsText);
        const name = operands[0].replace(/^["']|["']$/g, '');
        const includes = this.options.includes ?? {};
        const data = includes[name] ?? includes.get?.(name);
        if (!data) {
          throw new AssemblerError(`incbin data "${name}" not provided`, statement.line);
        }
        const offset = operands[1]
          ? this.evaluate(operands[1], pc, statement.line, new Set(), 2)
          : 0;
        const length = operands[2]
          ? this.evaluate(operands[2], pc, statement.line, new Set(), 2)
          : data.length - offset;
        const bytes = [...data.slice(offset, offset + length)];
        emit(pc, bytes, statement);
        pc += bytes.length;
        continue;
      }
      if (mnemonic === 'assert') {
        if (pass === 2) {
          const operands = splitOperands(statement.operandsText);
          const value = this.evaluate(operands[0], pc, statement.line);
          if (!value) {
            throw new AssemblerError(
              `assertion failed: ${operands[1] ?? operands[0]}`,
              statement.line,
            );
          }
        }
        continue;
      }
      const bytes = this.encodeInstruction(statement, pc, pass);
      emit(pc, bytes, statement);
      pc += bytes.length;
      if (pc > 0x10000) {
        throw new AssemblerError('assembly exceeds 64K address space', statement.line);
      }
    }

    if (pass === 1) return null;
    if (baseAddress === null) {
      return { bytes: new Uint8Array(0), baseAddress: 0, endAddress: 0, listing };
    }
    const bytes = new Uint8Array(endAddress - baseAddress);
    bytes.fill(this.options.fillByte ?? 0);
    for (const [address, byte] of written) {
      bytes[address - baseAddress] = byte;
    }
    return { bytes, baseAddress, endAddress, listing };
  }

  checkByte(value, line) {
    if (value < -128 || value > 255) {
      throw new AssemblerError(`byte value ${value} out of range`, line);
    }
  }

  checkWord(value, line) {
    if (value < -32768 || value > 65535) {
      throw new AssemblerError(`word value ${value} out of range`, line);
    }
  }

  encodeInstruction(statement, pc, pass) {
    const mnemonic = statement.mnemonic;
    const rawOperands = splitOperands(statement.operandsText);
    const operands = rawOperands.map(normalizeOperand);
    const line = statement.line;
    const value = (text) =>
      this.evaluate(text, pc, line, new Set(), pass);
    const byteOperand = (text) => {
      const result = value(text);
      if (pass === 2) this.checkByte(result, line);
      return result & 0xff;
    };
    const wordOperand = (text) => {
      const result = value(text);
      if (pass === 2) this.checkWord(result, line);
      return [result & 0xff, (result >> 8) & 0xff];
    };
    const relativeOperand = (text, instructionLength) => {
      const target = value(text);
      const offset = target - (pc + instructionLength);
      if (pass === 2 && (offset < -128 || offset > 127)) {
        throw new AssemblerError(
          `relative jump to $${target.toString(16)} out of range`,
          line,
        );
      }
      return offset & 0xff;
    };
    const fail = (message) => {
      throw new AssemblerError(message, line);
    };

    const noOperand = {
      nop: 0xf0,
      halt: 0xf1,
      stop: 0xf2,
      di: 0xf3,
      ei: 0xf4,
      sec: 0xf5,
      clc: 0xf6,
      daa: 0x9c,
      cpl: 0x9d,
      scf: 0x9e,
      exx: 0xfa,
      brk: 0xfd,
      ldir: null,
      lddr: null,
      fill: null,
      memcmp: null,
      reti: 0xc3,
    };
    if (mnemonic in noOperand) {
      if (operands.length !== 0) fail(`${mnemonic} takes no operands`);
      if (mnemonic === 'ldir') return [EXT2_PREFIX, 0x10];
      if (mnemonic === 'lddr') return [EXT2_PREFIX, 0x11];
      if (mnemonic === 'fill') return [EXT2_PREFIX, 0x12];
      if (mnemonic === 'memcmp') return [EXT2_PREFIX, 0x13];
      return [noOperand[mnemonic]];
    }
    if (mnemonic === 'ret') {
      if (operands.length === 0) return [0xc2];
      const cc = CONDITION_NAMES.indexOf(operands[0]);
      if (cc < 0) fail(`bad condition ${operands[0]}`);
      return [0xcc + cc];
    }
    if (mnemonic === 'jp' || mnemonic === 'call' || mnemonic === 'jr') {
      if (mnemonic === 'jp' && (operands[0] === '(hl)' || operands[0] === 'hl')) {
        return [0xd5];
      }
      let cc = -1;
      let targetText = rawOperands[0];
      if (operands.length === 2) {
        cc = CONDITION_NAMES.indexOf(operands[0]);
        if (cc < 0) fail(`bad condition ${operands[0]}`);
        targetText = rawOperands[1];
      } else if (operands.length !== 1) {
        fail(`${mnemonic} needs a target`);
      }
      if (mnemonic === 'jr') {
        const opcode = cc < 0 ? 0xd0 : 0xd1 + cc;
        return [opcode, relativeOperand(targetText, 2)];
      }
      const base = mnemonic === 'jp' ? (cc < 0 ? 0xc0 : 0xc4 + cc) : (cc < 0 ? 0xc1 : 0xc8 + cc);
      return [base, ...wordOperand(targetText)];
    }
    if (mnemonic === 'rst') {
      const target = value(rawOperands[0]);
      if (pass === 2 && (target < 0 || target > 56 || target % 8 !== 0)) {
        fail(`rst target ${target} must be 0,8,...,56`);
      }
      return [0xe8 + ((target >> 3) & 7)];
    }
    if (mnemonic === 'trap') {
      return [0xfc, byteOperand(rawOperands[0])];
    }
    if (mnemonic === 'push' || mnemonic === 'pop') {
      if (mnemonic === 'push' && !(operands[0] in STACK_PAIR_NAMES || STACK_PAIR_NAMES.includes(operands[0]))) {
        return [EXT2_PREFIX, 0x14, ...wordOperand(rawOperands[0])];
      }
      const pair = STACK_PAIR_NAMES.indexOf(operands[0]);
      if (pair < 0) fail(`bad stack pair ${operands[0]}`);
      return [(mnemonic === 'push' ? 0xb0 : 0xb4) + pair];
    }
    if (mnemonic === 'inc' || mnemonic === 'dec') {
      if (operands[0] in REG_INDEX) {
        const base = mnemonic === 'inc' ? 0x80 : 0x88;
        return [base + REG_INDEX[operands[0]]];
      }
      const pair = PAIR_NAMES.indexOf(operands[0]);
      if (pair >= 0) {
        return [(mnemonic === 'inc' ? 0xa4 : 0xa8) + pair];
      }
      fail(`bad ${mnemonic} operand ${operands[0]}`);
    }
    if (mnemonic === 'xchg') {
      if (operands[0] === 'hl' && operands[1] === 'de') return [0xf8];
      if (operands[0] === 'af') return [0xf9];
      fail('xchg supports hl,de and af,af\'');
    }
    if (['rol', 'ror'].includes(mnemonic)) {
      if (operands[0] !== 'a') fail(`${mnemonic} only applies to a`);
      return [mnemonic === 'rol' ? 0x98 : 0x99];
    }
    if (mnemonic === 'rlca') return [0x98];
    if (mnemonic === 'rrca') return [0x99];
    if (mnemonic === 'rla') return [0x9a];
    if (mnemonic === 'rra') return [0x9b];
    if (['bit', 'res', 'set'].includes(mnemonic)) {
      const bit = value(rawOperands[0]);
      if (pass === 2 && (bit < 0 || bit > 7)) fail(`bit ${bit} out of range`);
      if (!(operands[1] in REG_INDEX)) fail(`bad register ${operands[1]}`);
      const base = mnemonic === 'bit' ? 0x40 : mnemonic === 'res' ? 0x80 : 0xc0;
      return [EXT_PREFIX, base + (bit << 3) + REG_INDEX[operands[1]]];
    }
    if (EXT_NAMES.includes(mnemonic)) {
      const operation = EXT_NAMES.indexOf(mnemonic);
      if (mnemonic === 'swap' && operands[0] === 'a') return [0xf7];
      if (operands[0] === 'hl' && ['sla', 'sra', 'srl', 'swap'].includes(mnemonic)) {
        const codes = { sla: 0x0c, sra: 0x0d, srl: 0x0e, swap: 0x0f };
        return [EXT2_PREFIX, codes[mnemonic]];
      }
      if (mnemonic === 'rl' && operands[0] === 'a' && operands.length === 1) {
        // Ambiguous with EXT rl a; prefer the accumulator form.
        return [0x9a];
      }
      if (mnemonic === 'rr' && operands[0] === 'a' && operands.length === 1) {
        return [0x9b];
      }
      if (!(operands[0] in REG_INDEX)) fail(`bad register ${operands[0]}`);
      return [EXT_PREFIX, (operation << 3) + REG_INDEX[operands[0]]];
    }
    if (['mul', 'div', 'mod'].includes(mnemonic)) {
      const pairName = operands.length === 2 ? operands[1] : operands[0];
      const pair = PAIR_NAMES.indexOf(pairName);
      if (pair < 0) fail(`bad pair ${pairName}`);
      const base = mnemonic === 'mul' ? 0x00 : mnemonic === 'div' ? 0x04 : 0x08;
      return [EXT2_PREFIX, base + pair];
    }
    if (mnemonic === 'sext') return [EXT2_PREFIX, 0x15];
    if (mnemonic === 'neg') return [EXT2_PREFIX, 0x18];
    if (mnemonic === 'tst') return [EXT2_PREFIX, 0x19];
    if (mnemonic === 'in') {
      const portText = rawOperands[1].replace(/^\(|\)$/g, '');
      return [EXT2_PREFIX, 0x16, byteOperand(portText)];
    }
    if (mnemonic === 'out') {
      const portText = rawOperands[0].replace(/^\(|\)$/g, '');
      return [EXT2_PREFIX, 0x17, byteOperand(portText)];
    }
    if (ALU_NAMES.includes(mnemonic)) {
      return this.encodeAlu(mnemonic, operands, rawOperands, {
        byteOperand,
        fail,
      });
    }
    if (mnemonic === 'ldh') {
      return this.encodeLdh(operands, rawOperands, { byteOperand, value, fail, pass });
    }
    if (mnemonic === 'ld') {
      return this.encodeLd(operands, rawOperands, {
        byteOperand,
        wordOperand,
        value,
        fail,
        pc,
        pass,
      });
    }
    fail(`unknown mnemonic "${mnemonic}"`);
    return [];
  }

  encodeAlu(mnemonic, operands, rawOperands, helpers) {
    const operation = ALU_NAMES.indexOf(mnemonic);
    if (mnemonic === 'add' && operands[0] === 'hl') {
      const pair = PAIR_NAMES.indexOf(operands[1]);
      if (pair >= 0) return [0xac + pair];
      return [EXT2_PREFIX, 0x1e, helpers.byteOperand(rawOperands[1])];
    }
    if (mnemonic === 'sub' && operands[0] === 'hl') {
      return [EXT2_PREFIX, 0x1f, helpers.byteOperand(rawOperands[1])];
    }
    if (mnemonic === 'add' && operands[0] === 'sp') {
      const offset = helpers.byteOperand(rawOperands[1]);
      return [0xda, offset];
    }
    let source = operands[0];
    let sourceRaw = rawOperands[0];
    if (operands.length === 2) {
      if (operands[0] !== 'a') helpers.fail(`${mnemonic} destination must be a`);
      source = operands[1];
      sourceRaw = rawOperands[1];
    }
    if (source in REG_INDEX) {
      return [0x40 + (operation << 3) + REG_INDEX[source]];
    }
    return [0xe0 + operation, helpers.byteOperand(sourceRaw)];
  }

  encodeLdh(operands, rawOperands, helpers) {
    const portValue = (text) => {
      let result = helpers.value(text);
      if (result >= 0xff00) result -= 0xff00;
      if (helpers.pass === 2 && (result < 0 || result > 255)) {
        helpers.fail(`ldh offset ${result} out of range`);
      }
      return result & 0xff;
    };
    if (operands[0] === '(c)' && operands[1] === 'a') return [0xde];
    if (operands[0] === 'a' && operands[1] === '(c)') return [0xdf];
    if (operands[1] === 'a' && operands[0].startsWith('(')) {
      return [0xdc, portValue(rawOperands[0].slice(1, -1))];
    }
    if (operands[0] === 'a' && operands[1].startsWith('(')) {
      return [0xdd, portValue(rawOperands[1].slice(1, -1))];
    }
    helpers.fail('bad ldh operands');
    return [];
  }

  encodeLd(operands, rawOperands, helpers) {
    const [dst, src] = operands;
    const indirectStore = { '(bc)': 0xb8, '(de)': 0xb9, '(hl+)': 0xba, '(hl-)': 0xbb };
    const indirectLoad = { '(bc)': 0xbc, '(de)': 0xbd, '(hl+)': 0xbe, '(hl-)': 0xbf };
    if (dst in indirectStore && src === 'a') return [indirectStore[dst]];
    if (dst === 'a' && src in indirectLoad) return [indirectLoad[src]];
    if (dst === 'sp' && src === 'hl') return [0xd9];
    if (dst === 'a' && src === 'iv') return [0xfb];
    if (dst === 'hl' && src.startsWith('sp')) {
      const rest = rawOperands[1].trim().replace(/^sp/i, '').trim();
      if (rest === '') helpers.fail('ld hl,sp needs an offset; use sp+0');
      const offset = helpers.value(rest);
      if (helpers.pass === 2 && (offset < -128 || offset > 127)) {
        helpers.fail(`sp offset ${offset} out of range`);
      }
      return [0xdb, offset & 0xff];
    }
    const hlOffset = (text) => {
      const match = text.match(/^\(hl([+-].+)\)$/);
      return match ? match[1] : null;
    };
    if (dst === 'a' && hlOffset(src) !== null) {
      return [EXT2_PREFIX, 0x1c, helpers.byteOperand(hlOffset(src))];
    }
    if (src === 'a' && hlOffset(dst) !== null) {
      return [EXT2_PREFIX, 0x1d, helpers.byteOperand(hlOffset(dst))];
    }
    if (dst in REG_INDEX && src in REG_INDEX) {
      if (dst === '(hl)' && src === '(hl)') {
        helpers.fail('ld (hl),(hl) encodes halt; write halt instead');
      }
      return [(REG_INDEX[dst] << 3) + REG_INDEX[src]];
    }
    if (dst in REG_INDEX) {
      if (src.startsWith('(') && dst === 'a') {
        return [0xd7, ...helpers.wordOperand(rawOperands[1].slice(1, -1))];
      }
      return [0x90 + REG_INDEX[dst], helpers.byteOperand(rawOperands[1])];
    }
    const pair = PAIR_NAMES.indexOf(dst);
    if (pair >= 0) {
      return [0xa0 + pair, ...helpers.wordOperand(rawOperands[1])];
    }
    if (dst.startsWith('(') && src === 'a') {
      return [0xd6, ...helpers.wordOperand(rawOperands[0].slice(1, -1))];
    }
    if (dst.startsWith('(') && src === 'sp') {
      return [0xd8, ...helpers.wordOperand(rawOperands[0].slice(1, -1))];
    }
    helpers.fail(`bad ld operands ${dst},${src}`);
    return [];
  }
}

export function assemble(source, options = {}) {
  return new Assembler(options).assemble(source);
}
