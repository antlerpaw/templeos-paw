// Text assembler for the same x86-64 subset the encoder produces.
//
//   main:
//       push rbp
//       mov rbp, rsp
//       mov rax, [rbp - 8]
//       lea rdi, [rip + msg]
//       call helper
//       add rsp, 16
//       pop rbp
//       ret
//
// Directives: .globl name, .align n, .byte b, ..., .quad value|label,
// .ascii "..." / .asciz "...". Semicolons and # start comments when
// they appear outside a string.

import {
  encodeProgram, instr, reg, immOp, mem, ripRef, labelOp, labelInstr,
} from './encoder.mjs';
import { isRegister } from './regs.mjs';

export class AsmError extends Error {
  constructor(message, line) {
    super(`line ${line}: ${message}`);
    this.name = 'AsmError';
    this.line = line;
  }
}

const MNEMONICS = new Set([
  'mov', 'lea', 'add', 'sub', 'and', 'or', 'xor', 'cmp', 'test',
  'imul', 'idiv', 'div', 'mul', 'neg', 'not', 'inc', 'dec',
  'shl', 'shr', 'sar', 'rol', 'ror', 'push', 'pop', 'call', 'jmp',
  'ret', 'leave', 'nop', 'syscall', 'int3', 'hlt', 'cld', 'cqo', 'cdq',
  'xchg', 'movzx', 'movsx',
]);

function isMnemonic(word) {
  if (MNEMONICS.has(word)) return true;
  if (/^j[a-z]+$/.test(word)) return true;
  if (/^set[a-z]+$/.test(word)) return true;
  if (/^cmov[a-z]+$/.test(word)) return true;
  return false;
}

function stripComment(line) {
  let inString = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inString) {
      if (ch === '\\') i += 1;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === ';' || ch === '#') return line.slice(0, i);
    else if (ch === '/' && line[i + 1] === '/') return line.slice(0, i);
  }
  return line;
}

// Split an operand list on commas that are not inside brackets.
function splitOperands(text, line) {
  const parts = [];
  let depth = 0;
  let current = '';
  for (const ch of text) {
    if (ch === '[') depth += 1;
    if (ch === ']') depth -= 1;
    if (ch === ',' && depth === 0) {
      parts.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  if (depth !== 0) throw new AsmError('unbalanced brackets in operands', line);
  if (current.trim() !== '') parts.push(current.trim());
  return parts;
}

const SIZE_KEYWORDS = {
  'byte ptr': 8, 'word ptr': 16, 'dword ptr': 32, 'qword ptr': 64,
  byte: 8, word: 16, dword: 32, qword: 64,
};

function parseInteger(text) {
  const cleaned = text.replace(/_/g, '').trim();
  if (/^[+-]?0x[0-9a-fA-F]+$/.test(cleaned)) {
    const sign = cleaned.startsWith('-') ? -1n : 1n;
    return sign * BigInt(cleaned.replace(/^[+-]/, ''));
  }
  if (/^[+-]?0b[01]+$/.test(cleaned)) {
    const sign = cleaned.startsWith('-') ? -1n : 1n;
    return sign * BigInt(cleaned.replace(/^[+-]/, ''));
  }
  if (/^[+-]?\d+$/.test(cleaned)) return BigInt(cleaned);
  return null;
}

// Parse the inside of [...] into a mem/rip operand. Terms are joined
// by + or -; each term is a register, register*scale, an integer, or
// a label (only meaningful with rip).
function parseMemory(inner, size, line) {
  const terms = [];
  let current = '';
  let sign = 1;
  const flush = () => {
    if (current.trim() !== '') terms.push({ sign, text: current.trim() });
    current = '';
  };
  for (const ch of inner) {
    if (ch === '+' || ch === '-') {
      flush();
      sign = ch === '+' ? 1 : -1;
    } else {
      current += ch;
    }
  }
  flush();
  let base = null;
  let index = null;
  let scale = 1;
  let disp = 0;
  let ripLabel = null;
  let sawRip = false;
  for (const term of terms) {
    const scaled = term.text.match(/^([a-z][a-z0-9]*)\s*\*\s*(\d+)$/i);
    if (scaled && isRegister(scaled[1])) {
      if (term.sign < 0) throw new AsmError('index register cannot be subtracted', line);
      if (index) throw new AsmError('two index registers in memory operand', line);
      index = scaled[1].toLowerCase();
      scale = Number(scaled[2]);
      if (![1, 2, 4, 8].includes(scale)) {
        throw new AsmError(`scale must be 1, 2, 4 or 8, got ${scale}`, line);
      }
      continue;
    }
    if (term.text.toLowerCase() === 'rip') {
      if (term.sign < 0) throw new AsmError('rip cannot be subtracted', line);
      sawRip = true;
      continue;
    }
    if (isRegister(term.text)) {
      if (term.sign < 0) throw new AsmError('base register cannot be subtracted', line);
      if (!base) base = term.text.toLowerCase();
      else if (!index) {
        index = term.text.toLowerCase();
        scale = 1;
      } else {
        throw new AsmError('too many registers in memory operand', line);
      }
      continue;
    }
    const value = parseInteger(term.text);
    if (value !== null) {
      disp += term.sign * Number(value);
      continue;
    }
    if (/^[._a-zA-Z][._a-zA-Z0-9]*$/.test(term.text)) {
      if (ripLabel) throw new AsmError('two labels in memory operand', line);
      ripLabel = term.text;
      if (term.sign < 0) throw new AsmError('label cannot be subtracted', line);
      continue;
    }
    throw new AsmError(`cannot parse memory term '${term.text}'`, line);
  }
  if (sawRip) {
    if (base || index) throw new AsmError('rip-relative addressing takes no base/index', line);
    if (!ripLabel) {
      // [rip + disp] with a numeric displacement: encode via a
      // synthetic absolute form is not possible, so reject clearly.
      throw new AsmError('[rip + number] is not supported; use a label', line);
    }
    return ripRef(ripLabel, disp, size);
  }
  if (ripLabel) {
    throw new AsmError('a label in a memory operand needs rip, e.g. [rip + label]', line);
  }
  return { type: 'mem', base, index, scale, disp, size };
}

function parseOperand(text, line) {
  let size = 64;
  let rest = text.trim();
  for (const [keyword, keywordSize] of Object.entries(SIZE_KEYWORDS)) {
    if (rest.toLowerCase().startsWith(`${keyword} `)) {
      size = keywordSize;
      rest = rest.slice(keyword.length).trim();
      break;
    }
  }
  if (rest.startsWith('[') && rest.endsWith(']')) {
    return parseMemory(rest.slice(1, -1), size, line);
  }
  if (isRegister(rest)) return reg(rest.toLowerCase());
  const value = parseInteger(rest);
  if (value !== null) return immOp(value);
  if (rest.startsWith('$')) {
    const imm = parseInteger(rest.slice(1));
    if (imm !== null) return immOp(imm);
  }
  if (/^[._a-zA-Z][._a-zA-Z0-9]*$/.test(rest)) return labelOp(rest);
  throw new AsmError(`cannot parse operand '${text}'`, line);
}

function parseStringLiteral(text, line) {
  const trimmed = text.trim();
  if (!trimmed.startsWith('"')) throw new AsmError('expected a string literal', line);
  let value = '';
  let i = 1;
  const escapes = { n: '\n', t: '\t', r: '\r', '0': '\0', '\\': '\\', '"': '"' };
  while (i < trimmed.length && trimmed[i] !== '"') {
    if (trimmed[i] === '\\') {
      const next = trimmed[i + 1];
      if (!(next in escapes)) throw new AsmError(`unknown escape \\${next}`, line);
      value += escapes[next];
      i += 2;
    } else {
      value += trimmed[i];
      i += 1;
    }
  }
  if (trimmed[i] !== '"') throw new AsmError('unterminated string literal', line);
  return value;
}

export function parseAssembly(source) {
  const instructions = [];
  const globals = new Set();
  const lines = source.split('\n');
  lines.forEach((rawLine, index) => {
    const lineNumber = index + 1;
    let line = stripComment(rawLine).trim();
    if (line === '') return;
    // A line may carry one or more labels before an instruction.
    for (;;) {
      const labelMatch = line.match(/^([._a-zA-Z][._a-zA-Z0-9]*):\s*/);
      if (!labelMatch) break;
      instructions.push(labelInstr(labelMatch[1]));
      line = line.slice(labelMatch[0].length).trim();
      if (line === '') return;
    }
    if (line.startsWith('.')) {
      const spaceAt = line.search(/\s/);
      const directive = (spaceAt === -1 ? line : line.slice(0, spaceAt)).toLowerCase();
      const rest = spaceAt === -1 ? '' : line.slice(spaceAt).trim();
      switch (directive) {
        case '.globl':
        case '.global':
          for (const name of splitOperands(rest, lineNumber)) globals.add(name);
          return;
        case '.text':
        case '.section':
          return;
        case '.align': {
          const alignment = Number(parseInteger(rest));
          if (!Number.isInteger(alignment) || alignment <= 0
            || (alignment & (alignment - 1)) !== 0) {
            throw new AsmError(`.align needs a power of two, got '${rest}'`, lineNumber);
          }
          instructions.push({ op: 'align', alignment });
          return;
        }
        case '.byte': {
          const data = splitOperands(rest, lineNumber).map((part) => {
            const value = parseInteger(part);
            if (value === null || value < -128n || value > 255n) {
              throw new AsmError(`.byte value out of range: '${part}'`, lineNumber);
            }
            return Number(value & 0xffn);
          });
          instructions.push({ op: 'bytes', data: Uint8Array.from(data) });
          return;
        }
        case '.quad': {
          const value = parseInteger(rest);
          instructions.push({ op: 'quad', value: value ?? rest });
          return;
        }
        case '.ascii':
        case '.asciz': {
          const text = parseStringLiteral(rest, lineNumber);
          const bytes = [...new TextEncoder().encode(text)];
          if (directive === '.asciz') bytes.push(0);
          instructions.push({ op: 'bytes', data: Uint8Array.from(bytes) });
          return;
        }
        default:
          throw new AsmError(`unknown directive ${directive}`, lineNumber);
      }
    }
    const spaceAt = line.search(/\s/);
    const mnemonic = (spaceAt === -1 ? line : line.slice(0, spaceAt)).toLowerCase();
    const operandText = spaceAt === -1 ? '' : line.slice(spaceAt).trim();
    if (!isMnemonic(mnemonic)) {
      throw new AsmError(`unknown mnemonic '${mnemonic}'`, lineNumber);
    }
    const operands = operandText === ''
      ? []
      : splitOperands(operandText, lineNumber).map((part) => parseOperand(part, lineNumber));
    instructions.push(instr(mnemonic, ...operands));
  });
  return { instructions, globals };
}

export function assemble(source, options = {}) {
  const { instructions, globals } = parseAssembly(source);
  const encoded = encodeProgram(instructions, {
    baseAddress: options.baseAddress ?? 0,
    symbols: options.symbols ?? new Map(),
  });
  return {
    bytes: encoded.bytes,
    symbols: encoded.symbols,
    relocations: encoded.relocations,
    instructions,
    globals,
    listing: encoded.listing,
  };
}

// Symbols referenced but not defined: these become relocations and,
// in a relocatable object, undefined symbol-table entries.
export function undefinedSymbols(assembled) {
  return [...new Set(assembled.relocations.map((reloc) => reloc.symbol))];
}

export { mem };
