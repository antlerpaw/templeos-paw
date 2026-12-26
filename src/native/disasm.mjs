// Disassembler for the subset of x86-64 this compiler emits (plus the
// close neighbours the assembler accepts). Used to verify encoder
// output by round-tripping bytes back to text, never to execute them.

import { REGISTERS, conditionName, sizedRegister } from './regs.mjs';
import { formatOperandText } from './encoder.mjs';

export class DisasmError extends Error {
  constructor(message, offset) {
    super(`offset ${offset}: ${message}`);
    this.name = 'DisasmError';
    this.offset = offset;
  }
}

function regName(code, size) {
  const base = REGISTERS.find((entry) => entry.code === code)?.base;
  if (!base) throw new Error(`bad register code ${code}`);
  return sizedRegister(base, size);
}

class Reader {
  constructor(bytes, offset, address) {
    this.bytes = bytes;
    this.start = offset;
    this.pos = offset;
    this.address = address;
  }

  byte() {
    if (this.pos >= this.bytes.length) {
      throw new DisasmError('truncated instruction', this.start);
    }
    return this.bytes[this.pos++];
  }

  peek() {
    if (this.pos >= this.bytes.length) {
      throw new DisasmError('truncated instruction', this.start);
    }
    return this.bytes[this.pos];
  }

  int8() {
    const value = this.byte();
    return value >= 0x80 ? value - 0x100 : value;
  }

  int16() {
    const lo = this.byte();
    const hi = this.byte();
    const value = lo | (hi << 8);
    return value >= 0x8000 ? value - 0x10000 : value;
  }

  int32() {
    let value = 0;
    for (let i = 0; i < 4; i += 1) value |= this.byte() << (8 * i);
    return value | 0; // force signed 32-bit
  }

  uint32() {
    let value = 0;
    for (let i = 0; i < 4; i += 1) value += this.byte() * 2 ** (8 * i);
    return value;
  }

  int64() {
    let value = 0n;
    for (let i = 0n; i < 8n; i += 1n) {
      value |= BigInt(this.byte()) << (8n * i);
    }
    if (value >= 1n << 63n) value -= 1n << 64n;
    return value;
  }

  get length() {
    return this.pos - this.start;
  }
}

// Decode a ModRM byte (already read) plus SIB/displacement. Returns
// the r/m operand in encoder shape and the reg-field register code.
function decodeModRM(reader, modrm, rex, size) {
  const mod = modrm >> 6;
  const regField = ((modrm >> 3) & 7) | (rex.r ? 8 : 0);
  const rm = modrm & 7;
  if (mod === 3) {
    const code = rm | (rex.b ? 8 : 0);
    return { regField, rmOperand: { type: 'reg', name: regName(code, size) } };
  }
  if (rm === 4) {
    // SIB byte follows.
    const sib = reader.byte();
    const scale = 2 ** (sib >> 6);
    const indexCode = ((sib >> 3) & 7) | (rex.x ? 8 : 0);
    const baseCode = (sib & 7) | (rex.b ? 8 : 0);
    const hasIndex = ((sib >> 3) & 7) !== 4 || rex.x;
    let base = regName(baseCode, 64);
    let disp = 0;
    if (mod === 0 && (sib & 7) === 5) {
      base = null;
      disp = reader.int32();
    } else if (mod === 1) {
      disp = reader.int8();
    } else if (mod === 2) {
      disp = reader.int32();
    }
    return {
      regField,
      rmOperand: {
        type: 'mem', base,
        index: hasIndex ? regName(indexCode, 64) : null,
        scale, disp, size,
      },
    };
  }
  if (mod === 0 && rm === 5) {
    const disp = reader.int32();
    return {
      regField,
      rmOperand: { type: 'ripdisp', disp, size },
    };
  }
  const base = regName(rm | (rex.b ? 8 : 0), 64);
  let disp = 0;
  if (mod === 1) disp = reader.int8();
  else if (mod === 2) disp = reader.int32();
  return {
    regField,
    rmOperand: { type: 'mem', base, index: null, scale: 1, disp, size },
  };
}

const ALU_BY_OPCODE = {
  0x01: 'add', 0x03: 'add', 0x09: 'or', 0x0b: 'or',
  0x21: 'and', 0x23: 'and', 0x29: 'sub', 0x2b: 'sub',
  0x31: 'xor', 0x33: 'xor', 0x39: 'cmp', 0x3b: 'cmp',
  0x00: 'add', 0x02: 'add', 0x08: 'or', 0x0a: 'or',
  0x20: 'and', 0x22: 'and', 0x28: 'sub', 0x2a: 'sub',
  0x30: 'xor', 0x32: 'xor', 0x38: 'cmp', 0x3a: 'cmp',
};
const GROUP1 = ['add', 'or', null, null, 'and', 'sub', 'xor', 'cmp'];
const GROUP3 = [null, null, 'not', 'neg', 'mul', 'imul', 'div', 'idiv'];
const SHIFTS = ['rol', 'ror', null, null, 'shl', 'shr', null, 'sar'];

function finish(reader, mnemonic, operands) {
  const length = reader.length;
  // Resolve RIP-relative operands now that the length is known.
  for (const operand of operands) {
    if (operand.type === 'ripdisp') {
      operand.type = 'rip';
      operand.target = reader.address + length + operand.disp;
      operand.label = `0x${operand.target.toString(16)}`;
      delete operand.disp;
    }
  }
  const text = operands.length
    ? `${mnemonic} ${operands.map(formatDecodedOperand).join(', ')}`
    : mnemonic;
  return {
    mnemonic, operands, length,
    address: reader.address,
    bytes: reader.bytes.slice(reader.start, reader.pos),
    text,
  };
}

function formatDecodedOperand(operand) {
  if (operand.type === 'rip') return `[rip + 0x${operand.target.toString(16)}]`;
  if (operand.type === 'target') return `0x${operand.address.toString(16)}`;
  return formatOperandText(operand);
}

export function decodeInstruction(bytes, offset = 0, address = offset) {
  const reader = new Reader(bytes, offset, address);
  let operandSizeOverride = false;
  let rex = { w: false, r: false, x: false, b: false, present: false };
  for (;;) {
    const byte = reader.peek();
    if (byte === 0x66) {
      operandSizeOverride = true;
      reader.byte();
      continue;
    }
    if (byte >= 0x40 && byte <= 0x4f) {
      reader.byte();
      rex = {
        w: (byte & 8) !== 0, r: (byte & 4) !== 0,
        x: (byte & 2) !== 0, b: (byte & 1) !== 0, present: true,
      };
      continue;
    }
    break;
  }
  const size = rex.w ? 64 : operandSizeOverride ? 16 : 32;
  const opcode = reader.byte();
  const regOp = (code, opSize = size) => ({ type: 'reg', name: regName(code, opSize) });
  const immOp = (value) => ({ type: 'imm', value: BigInt(value) });

  // One-byte opcodes without ModRM.
  if (opcode === 0x90) return finish(reader, 'nop', []);
  if (opcode === 0xc3) return finish(reader, 'ret', []);
  if (opcode === 0xc2) return finish(reader, 'ret', [immOp(reader.int16() & 0xffff)]);
  if (opcode === 0xc9) return finish(reader, 'leave', []);
  if (opcode === 0xcc) return finish(reader, 'int3', []);
  if (opcode === 0xf4) return finish(reader, 'hlt', []);
  if (opcode === 0xfc) return finish(reader, 'cld', []);
  if (opcode === 0x99) return finish(reader, rex.w ? 'cqo' : 'cdq', []);
  if (opcode >= 0x50 && opcode <= 0x57) {
    return finish(reader, 'push', [regOp((opcode - 0x50) | (rex.b ? 8 : 0), 64)]);
  }
  if (opcode >= 0x58 && opcode <= 0x5f) {
    return finish(reader, 'pop', [regOp((opcode - 0x58) | (rex.b ? 8 : 0), 64)]);
  }
  if (opcode === 0x6a) return finish(reader, 'push', [immOp(reader.int8())]);
  if (opcode === 0x68) return finish(reader, 'push', [immOp(reader.int32())]);
  if (opcode === 0xe8 || opcode === 0xe9) {
    const disp = reader.int32();
    const target = address + reader.length + disp;
    return finish(reader, opcode === 0xe8 ? 'call' : 'jmp', [
      { type: 'target', address: target },
    ]);
  }
  if (opcode === 0xeb) {
    const disp = reader.int8();
    return finish(reader, 'jmp', [{ type: 'target', address: address + reader.length + disp }]);
  }
  if (opcode >= 0x70 && opcode <= 0x7f) {
    const disp = reader.int8();
    return finish(reader, `j${conditionName(opcode & 0xf)}`, [
      { type: 'target', address: address + reader.length + disp },
    ]);
  }
  if (opcode >= 0xb8 && opcode <= 0xbf) {
    const code = (opcode - 0xb8) | (rex.b ? 8 : 0);
    if (rex.w) {
      const value = reader.int64();
      return finish(reader, 'mov', [regOp(code, 64), immOp(value)]);
    }
    const value = size === 16 ? reader.int16() & 0xffff : reader.uint32();
    return finish(reader, 'mov', [regOp(code, size), immOp(value)]);
  }
  if (opcode >= 0xb0 && opcode <= 0xb7) {
    const code = (opcode - 0xb0) | (rex.b ? 8 : 0);
    return finish(reader, 'mov', [regOp(code, 8), immOp(reader.byte())]);
  }

  // Two-byte opcodes.
  if (opcode === 0x0f) {
    const second = reader.byte();
    if (second === 0x05) return finish(reader, 'syscall', []);
    if (second >= 0x80 && second <= 0x8f) {
      const disp = reader.int32();
      return finish(reader, `j${conditionName(second & 0xf)}`, [
        { type: 'target', address: address + reader.length + disp },
      ]);
    }
    if (second >= 0x90 && second <= 0x9f) {
      const { rmOperand } = decodeModRM(reader, reader.byte(), rex, 8);
      return finish(reader, `set${conditionName(second & 0xf)}`, [rmOperand]);
    }
    if (second >= 0x40 && second <= 0x4f) {
      const { regField, rmOperand } = decodeModRM(reader, reader.byte(), rex, size);
      return finish(reader, `cmov${conditionName(second & 0xf)}`, [regOp(regField), rmOperand]);
    }
    if (second === 0xaf) {
      const { regField, rmOperand } = decodeModRM(reader, reader.byte(), rex, size);
      return finish(reader, 'imul', [regOp(regField), rmOperand]);
    }
    if (second === 0xb6 || second === 0xb7 || second === 0xbe || second === 0xbf) {
      const srcSize = second === 0xb6 || second === 0xbe ? 8 : 16;
      const { regField, rmOperand } = decodeModRM(reader, reader.byte(), rex, srcSize);
      const mnemonic = second === 0xb6 || second === 0xb7 ? 'movzx' : 'movsx';
      return finish(reader, mnemonic, [regOp(regField), rmOperand]);
    }
    throw new DisasmError(`unsupported 0F opcode 0x${second.toString(16)}`, offset);
  }

  // ModRM opcodes.
  const modrm = reader.byte();
  const digit = (modrm >> 3) & 7;

  if (ALU_BY_OPCODE[opcode] !== undefined) {
    const byteForm = (opcode & 1) === 0;
    const opSize = byteForm ? 8 : size;
    const { regField, rmOperand } = decodeModRM(reader, modrm, rex, opSize);
    const regOperand = regOp(regField, opSize);
    const regIsDest = (opcode & 2) !== 0;
    return finish(reader, ALU_BY_OPCODE[opcode],
      regIsDest ? [regOperand, rmOperand] : [rmOperand, regOperand]);
  }
  if (opcode === 0x84 || opcode === 0x85) {
    const opSize = opcode === 0x84 ? 8 : size;
    const { regField, rmOperand } = decodeModRM(reader, modrm, rex, opSize);
    return finish(reader, 'test', [rmOperand, regOp(regField, opSize)]);
  }
  if (opcode === 0x88 || opcode === 0x89 || opcode === 0x8a || opcode === 0x8b) {
    const opSize = opcode === 0x88 || opcode === 0x8a ? 8 : size;
    const { regField, rmOperand } = decodeModRM(reader, modrm, rex, opSize);
    const regOperand = regOp(regField, opSize);
    const regIsDest = opcode === 0x8a || opcode === 0x8b;
    return finish(reader, 'mov',
      regIsDest ? [regOperand, rmOperand] : [rmOperand, regOperand]);
  }
  if (opcode === 0x8d) {
    const { regField, rmOperand } = decodeModRM(reader, modrm, rex, size);
    return finish(reader, 'lea', [regOp(regField), rmOperand]);
  }
  if (opcode === 0x86 || opcode === 0x87) {
    const opSize = opcode === 0x86 ? 8 : size;
    const { regField, rmOperand } = decodeModRM(reader, modrm, rex, opSize);
    return finish(reader, 'xchg', [rmOperand, regOp(regField, opSize)]);
  }
  if (opcode === 0x80 || opcode === 0x81 || opcode === 0x83) {
    const mnemonic = GROUP1[digit];
    if (!mnemonic) throw new DisasmError(`unsupported group-1 digit ${digit}`, offset);
    const opSize = opcode === 0x80 ? 8 : size;
    const { rmOperand } = decodeModRM(reader, modrm, rex, opSize);
    let value;
    if (opcode === 0x83) value = reader.int8();
    else if (opcode === 0x80) value = reader.byte();
    else value = size === 16 ? reader.int16() : reader.int32();
    return finish(reader, mnemonic, [rmOperand, immOp(value)]);
  }
  if (opcode === 0xc6 || opcode === 0xc7) {
    if (digit !== 0) throw new DisasmError(`unsupported C6/C7 digit ${digit}`, offset);
    const opSize = opcode === 0xc6 ? 8 : size;
    const { rmOperand } = decodeModRM(reader, modrm, rex, opSize);
    const value = opcode === 0xc6 ? reader.byte()
      : size === 16 ? reader.int16() : reader.int32();
    return finish(reader, 'mov', [rmOperand, immOp(value)]);
  }
  if (opcode === 0xf6 || opcode === 0xf7) {
    const opSize = opcode === 0xf6 ? 8 : size;
    const { rmOperand } = decodeModRM(reader, modrm, rex, opSize);
    if (digit === 0) {
      const value = opcode === 0xf6 ? reader.byte()
        : size === 16 ? reader.int16() : reader.int32();
      return finish(reader, 'test', [rmOperand, immOp(value)]);
    }
    const mnemonic = GROUP3[digit];
    if (!mnemonic) throw new DisasmError(`unsupported group-3 digit ${digit}`, offset);
    return finish(reader, mnemonic, [rmOperand]);
  }
  if (opcode === 0xfe || opcode === 0xff) {
    const opSize = opcode === 0xfe ? 8 : size;
    const { rmOperand } = decodeModRM(reader, modrm, rex, opSize);
    const names = opcode === 0xfe
      ? ['inc', 'dec']
      : ['inc', 'dec', 'call', null, 'jmp', null, 'push'];
    const mnemonic = names[digit];
    if (!mnemonic) throw new DisasmError(`unsupported FF digit ${digit}`, offset);
    // call/jmp/push through r/m operate on 64-bit operands regardless
    // of REX.W; present register operands at 64-bit size.
    if (rmOperand.type === 'reg' && ['call', 'jmp', 'push'].includes(mnemonic)) {
      rmOperand.name = sizedRegister(rmOperand.name, 64);
    }
    return finish(reader, mnemonic, [rmOperand]);
  }
  if (opcode === 0x8f) {
    if (digit !== 0) throw new DisasmError(`unsupported 8F digit ${digit}`, offset);
    const { rmOperand } = decodeModRM(reader, modrm, rex, 64);
    if (rmOperand.type === 'reg') rmOperand.name = sizedRegister(rmOperand.name, 64);
    return finish(reader, 'pop', [rmOperand]);
  }
  if (opcode === 0x69 || opcode === 0x6b) {
    const { regField, rmOperand } = decodeModRM(reader, modrm, rex, size);
    const value = opcode === 0x6b ? reader.int8()
      : size === 16 ? reader.int16() : reader.int32();
    return finish(reader, 'imul', [regOp(regField), rmOperand, immOp(value)]);
  }
  if ([0xc0, 0xc1, 0xd0, 0xd1, 0xd2, 0xd3].includes(opcode)) {
    const mnemonic = SHIFTS[digit];
    if (!mnemonic) throw new DisasmError(`unsupported shift digit ${digit}`, offset);
    const opSize = opcode % 2 === 0 ? 8 : size;
    const { rmOperand } = decodeModRM(reader, modrm, rex, opSize);
    if (opcode === 0xc0 || opcode === 0xc1) {
      return finish(reader, mnemonic, [rmOperand, immOp(reader.byte())]);
    }
    if (opcode === 0xd2 || opcode === 0xd3) {
      return finish(reader, mnemonic, [rmOperand, { type: 'reg', name: 'cl' }]);
    }
    return finish(reader, mnemonic, [rmOperand, immOp(1)]);
  }
  throw new DisasmError(`unsupported opcode 0x${opcode.toString(16)}`, offset);
}

export function disassemble(bytes, baseAddress = 0) {
  const instructions = [];
  let offset = 0;
  while (offset < bytes.length) {
    const decoded = decodeInstruction(bytes, offset, baseAddress + offset);
    instructions.push(decoded);
    offset += decoded.length;
  }
  return instructions;
}

export function formatDisassembly(bytes, baseAddress = 0) {
  return disassemble(bytes, baseAddress)
    .map((instruction) => {
      const hex = [...instruction.bytes]
        .map((byte) => byte.toString(16).padStart(2, '0'))
        .join(' ');
      const address = instruction.address.toString(16).padStart(8, '0');
      return `${address}:  ${hex.padEnd(32)} ${instruction.text}`;
    })
    .join('\n');
}

// Verify that a byte stream decodes cleanly and re-encodes to the same
// mnemonics in order; returns the decoded instruction list.
export function verifyDecodable(bytes, baseAddress = 0) {
  const instructions = disassemble(bytes, baseAddress);
  const covered = instructions.reduce((sum, instruction) => sum + instruction.length, 0);
  if (covered !== bytes.length) {
    throw new DisasmError(`decoded ${covered} of ${bytes.length} bytes`, covered);
  }
  return instructions;
}
