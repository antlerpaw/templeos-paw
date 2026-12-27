// Disassembler for the full PawPocket instruction set, including the
// EXT and EXT2 prefixed instruction spaces.

import {
  EXT2_OPS,
  EXT_OPCODE_TABLE,
  EXT_PREFIX,
  EXT2_PREFIX,
  OPCODE_TABLE,
  PAIR_NAMES,
  instructionLength,
} from './opcodes.mjs';
import { hex, hexAddr, hexByte, sign8 } from './util.mjs';

function formatOperands(info, bytes, pc) {
  const imm8 = bytes[1] ?? 0;
  const imm16 = (bytes[1] ?? 0) | ((bytes[2] ?? 0) << 8);
  const relTarget = (pc + info.bytes + sign8(imm8)) & 0xffff;
  let operands = info.operands;
  operands = operands.replace('imm16', hexAddr(imm16));
  operands = operands.replace('imm8', hexByte(imm8));
  operands = operands.replace('rel8', hexAddr(relTarget));
  if (info.kind === 'rst') {
    operands = hexAddr(Number(info.operands));
  }
  if (info.kind === 'trap') {
    operands = hexByte(imm8);
  }
  if (info.kind === 'ldh-imm-a') {
    operands = `(${hexAddr(0xff00 + imm8)}),a`;
  }
  if (info.kind === 'ldh-a-imm') {
    operands = `a,(${hexAddr(0xff00 + imm8)})`;
  }
  if (info.kind === 'ld-addr-a') operands = `(${hexAddr(imm16)}),a`;
  if (info.kind === 'ld-a-addr') operands = `a,(${hexAddr(imm16)})`;
  if (info.kind === 'ld-addr-sp') operands = `(${hexAddr(imm16)}),sp`;
  if (info.kind === 'jp' || info.kind === 'call') {
    operands = hexAddr(imm16);
  }
  if (info.kind === 'jp-cc' || info.kind === 'call-cc') {
    const cond = info.operands.split(',')[0];
    operands = `${cond},${hexAddr(imm16)}`;
  }
  return operands;
}

function disassembleExt2(bytes, pc) {
  const opcode = bytes[1] ?? 0;
  const info = EXT2_OPS[opcode];
  if (!info) {
    return {
      pc,
      bytes: bytes.slice(0, 2),
      length: 2,
      mnemonic: 'illegal',
      operands: `ext2 ${hexByte(opcode)}`,
      text: `illegal ext2 ${hexByte(opcode)}`,
      cycles: 4,
      cyclesTaken: 4,
      kind: 'illegal',
    };
  }
  const length = instructionLength(EXT2_PREFIX, opcode);
  let operands = '';
  if (info.operand === 'pair') {
    operands = `hl,${PAIR_NAMES[opcode & 3]}`;
  } else if (info.operand === 'hl16') {
    operands = 'hl';
  } else if (info.operand === 'imm16') {
    operands = hexAddr((bytes[2] ?? 0) | ((bytes[3] ?? 0) << 8));
  } else if (info.operand === 'port') {
    operands =
      info.mnemonic === 'in'
        ? `a,(${hexByte(bytes[2] ?? 0)})`
        : `(${hexByte(bytes[2] ?? 0)}),a`;
  } else if (info.operand === 'a' || info.operand === 'a16') {
    operands = 'a';
  } else if (info.operand === 'a-hl-plus-imm') {
    const offset = sign8(bytes[2] ?? 0);
    operands = `a,(hl${offset >= 0 ? '+' : ''}${offset})`;
  } else if (info.operand === 'hl-plus-imm-a') {
    const offset = sign8(bytes[2] ?? 0);
    operands = `(hl${offset >= 0 ? '+' : ''}${offset}),a`;
  } else if (info.operand === 'hl-imm8') {
    operands = `hl,${hexByte(bytes[2] ?? 0)}`;
  }
  const text = operands ? `${info.mnemonic} ${operands}` : info.mnemonic;
  return {
    pc,
    bytes: bytes.slice(0, length),
    length,
    mnemonic: info.mnemonic,
    operands,
    text,
    cycles: info.cycles,
    cyclesTaken: info.cycles,
    kind: `ext2-${info.mnemonic}`,
  };
}

export function disassembleOne(readByte, pc) {
  const bytes = [];
  for (let i = 0; i < 4; i += 1) {
    bytes.push(readByte((pc + i) & 0xffff) & 0xff);
  }
  const opcode = bytes[0];
  if (opcode === EXT2_PREFIX) return disassembleExt2(bytes, pc);
  if (opcode === EXT_PREFIX) {
    const info = EXT_OPCODE_TABLE[bytes[1]];
    const text = `${info.mnemonic} ${info.operands}`;
    return {
      pc,
      bytes: bytes.slice(0, 2),
      length: 2,
      mnemonic: info.mnemonic,
      operands: info.operands,
      text,
      cycles: info.cycles,
      cyclesTaken: info.cyclesTaken,
      kind: info.kind,
    };
  }
  const info = OPCODE_TABLE[opcode];
  const operands = formatOperands(info, bytes, pc);
  const text = operands ? `${info.mnemonic} ${operands}` : info.mnemonic;
  return {
    pc,
    bytes: bytes.slice(0, info.bytes),
    length: info.bytes,
    mnemonic: info.mnemonic,
    operands,
    text,
    cycles: info.cycles,
    cyclesTaken: info.cyclesTaken,
    kind: info.kind,
  };
}

export function disassembleBytes(bytes, startPc = 0, count = Infinity) {
  const results = [];
  let offset = 0;
  while (offset < bytes.length && results.length < count) {
    const pc = (startPc + offset) & 0xffff;
    const readByte = (address) => {
      const index = (address - startPc) & 0xffff;
      return index < bytes.length ? bytes[index] : 0;
    };
    const decoded = disassembleOne(readByte, pc);
    results.push(decoded);
    offset += Math.max(1, decoded.length);
  }
  return results;
}

export function formatDisassembly(decoded, options = {}) {
  const address = hexAddr(decoded.pc);
  const byteText = decoded.bytes
    .map((byte) => hex(byte, 2))
    .join(' ')
    .padEnd(11, ' ');
  const cycles =
    decoded.cyclesTaken !== decoded.cycles
      ? `${decoded.cycles}/${decoded.cyclesTaken}`
      : `${decoded.cycles}`;
  const suffix = options.showCycles === false ? '' : `  ; ${cycles} cycles`;
  return `${address}: ${byteText} ${decoded.text}${suffix}`;
}

export function disassembleRange(readByte, startPc, instructionCount) {
  const results = [];
  let pc = startPc & 0xffff;
  for (let i = 0; i < instructionCount; i += 1) {
    const decoded = disassembleOne(readByte, pc);
    results.push(decoded);
    pc = (pc + decoded.length) & 0xffff;
  }
  return results;
}
