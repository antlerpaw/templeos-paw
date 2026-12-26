// x86-64 instruction encoder: REX prefixes, ModRM, SIB, displacements,
// immediates, RIP-relative addressing and rel32 branches with fixups.
//
// Instruction shape: { op: 'mov', args: [operand, operand] }
// Operand shapes:
//   { type: 'reg', name: 'rax' }                     size from the name
//   { type: 'imm', value: 42n }
//   { type: 'mem', base: 'rbp'|null, index: 'rcx'|null,
//     scale: 1|2|4|8, disp: -8, size: 64 }
//   { type: 'rip', label: '.Lstr0', disp: 0, size: 64 }  [rip + label]
//   { type: 'label', name: 'main' }                  branch/call target
// Pseudo-instructions: { op: 'label', name }, { op: 'align', alignment },
// { op: 'bytes', data: Uint8Array }, { op: 'quad', value }.

import {
  requireRegister, registerSize, sizedRegister, conditionCode, fitsSigned, fitsUnsigned,
} from './regs.mjs';

export const reg = (name) => ({ type: 'reg', name });
export const immOp = (value) => ({ type: 'imm', value: BigInt(value) });
export const mem = (base, disp = 0, size = 64) => ({
  type: 'mem', base, index: null, scale: 1, disp, size,
});
export const memIndexed = (base, index, scale = 1, disp = 0, size = 64) => ({
  type: 'mem', base, index, scale, disp, size,
});
export const ripRef = (label, disp = 0, size = 64) => ({
  type: 'rip', label, disp, size,
});
export const labelOp = (name) => ({ type: 'label', name });
export const labelInstr = (name) => ({ op: 'label', name });
export const instr = (op, ...args) => ({ op, args });

export class EncodeError extends Error {
  constructor(message) {
    super(message);
    this.name = 'EncodeError';
  }
}

function operandSize(operand, fallback = 64) {
  if (!operand) return fallback;
  if (operand.type === 'reg') return registerSize(operand.name);
  if (operand.type === 'mem' || operand.type === 'rip') return operand.size ?? fallback;
  return fallback;
}

function rexByte({ w = false, r = false, x = false, b = false }) {
  return 0x40 | (w ? 8 : 0) | (r ? 4 : 0) | (x ? 2 : 0) | (b ? 1 : 0);
}

function needsRexForReg(name) {
  const info = requireRegister(name);
  if (info.code >= 8) return true;
  return info.size === 8 && ['spl', 'bpl', 'sil', 'dil'].includes(info.name);
}

// Encode ModRM (+SIB +displacement) for a reg field and an r/m operand
// (register, memory, or RIP-relative). Returns the bytes plus the REX
// extension bits the caller must fold into the prefix, and a fixup
// description when the displacement names a symbol.
function encodeModRM(regField, rmOperand, ctx) {
  const regExt = regField >= 8;
  const modrmReg = (regField & 7) << 3;
  if (rmOperand.type === 'reg') {
    const info = requireRegister(rmOperand.name);
    return {
      bytes: [0xc0 | modrmReg | (info.code & 7)],
      rexR: regExt, rexX: false, rexB: info.code >= 8,
      fixup: null,
    };
  }
  if (rmOperand.type === 'rip') {
    // mod=00, r/m=101: RIP + disp32.
    const target = ctx.symbols.get(rmOperand.label);
    let disp = 0;
    let fixup = null;
    if (target !== undefined) {
      disp = target + (rmOperand.disp ?? 0) - (ctx.address + ctx.instructionLength);
    } else {
      fixup = {
        type: 'R_X86_64_PC32', symbol: rmOperand.label,
        addend: (rmOperand.disp ?? 0) - 4, dispOffsetFromEnd: 4,
      };
      disp = rmOperand.disp ?? 0;
    }
    return {
      bytes: [modrmReg | 0x05, ...int32Bytes(disp)],
      rexR: regExt, rexX: false, rexB: false, fixup,
    };
  }
  if (rmOperand.type !== 'mem') {
    throw new EncodeError(`cannot encode ${rmOperand.type} as r/m operand`);
  }
  const { base, index, scale = 1, disp = 0 } = rmOperand;
  if (![1, 2, 4, 8].includes(scale)) throw new EncodeError(`invalid SIB scale ${scale}`);
  const scaleBits = { 1: 0, 2: 1, 4: 2, 8: 3 }[scale];
  const baseInfo = base ? requireRegister(base) : null;
  const indexInfo = index ? requireRegister(index) : null;
  if (indexInfo && indexInfo.base === 'rsp') {
    throw new EncodeError('rsp cannot be an index register');
  }
  const rexB = baseInfo ? baseInfo.code >= 8 : false;
  const rexX = indexInfo ? indexInfo.code >= 8 : false;

  // No base: mod=00 with SIB base=101 and a disp32 (absolute, or
  // index*scale + disp32). Also used for [index*scale] alone.
  if (!baseInfo) {
    const sib = (scaleBits << 6) | ((indexInfo ? indexInfo.code & 7 : 4) << 3) | 5;
    return {
      bytes: [modrmReg | 0x04, sib, ...int32Bytes(disp)],
      rexR: regExt, rexX, rexB: false, fixup: null,
    };
  }
  const baseLow = baseInfo.code & 7;
  // rsp/r12 always need a SIB byte; an index register forces one too.
  const needsSib = indexInfo !== null || baseLow === 4;
  let mod;
  let dispBytes;
  if (disp === 0 && baseLow !== 5) {
    // rbp/r13 with mod=00 means RIP-relative, so they need disp8=0.
    mod = 0;
    dispBytes = [];
  } else if (fitsSigned(disp, 8)) {
    mod = 1;
    dispBytes = [disp & 0xff];
  } else {
    mod = 2;
    dispBytes = int32Bytes(disp);
  }
  if (!needsSib) {
    return {
      bytes: [(mod << 6) | modrmReg | baseLow, ...dispBytes],
      rexR: regExt, rexX: false, rexB, fixup: null,
    };
  }
  const indexLow = indexInfo ? indexInfo.code & 7 : 4; // 100 = no index
  const sib = (scaleBits << 6) | (indexLow << 3) | baseLow;
  return {
    bytes: [(mod << 6) | modrmReg | 0x04, sib, ...dispBytes],
    rexR: regExt, rexX, rexB, fixup: null,
  };
}

export function int8Bytes(value) {
  return [Number(BigInt(value) & 0xffn)];
}

export function int16Bytes(value) {
  const v = BigInt(value) & 0xffffn;
  return [Number(v & 0xffn), Number((v >> 8n) & 0xffn)];
}

export function int32Bytes(value) {
  const v = BigInt(value) & 0xffffffffn;
  return [0, 8, 16, 24].map((shift) => Number((v >> BigInt(shift)) & 0xffn));
}

export function int64Bytes(value) {
  const v = BigInt(value) & 0xffffffffffffffffn;
  const bytes = [];
  for (let shift = 0n; shift < 64n; shift += 8n) {
    bytes.push(Number((v >> shift) & 0xffn));
  }
  return bytes;
}

// Assemble prefix + opcode + ModRM... + immediate, computing the total
// length first because RIP-relative displacements depend on it. The
// ModRM encoding length does not depend on the displacement value, so
// a trial encode with a guessed length converges immediately.
function assemble(ctx, { size, opcode, regField = null, rm = null, immediate = null, rexW = null }) {
  const prefix = [];
  if (size === 16) prefix.push(0x66);
  const immBytes = immediate ? immediate.bytes : [];
  let totalLength = 0;
  let encoded = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const trialCtx = { ...ctx, instructionLength: totalLength };
    encoded = rm !== null ? encodeModRM(regField ?? 0, rm, trialCtx) : null;
    const modrmLength = encoded ? encoded.bytes.length : 0;
    const wantW = rexW ?? size === 64;
    const regNeedsRex = regField !== null && regField >= 8;
    const rmNeedsRex = rm?.type === 'reg' && needsRexForReg(rm.name);
    const hasRex = wantW || regNeedsRex || rmNeedsRex
      || (encoded && (encoded.rexR || encoded.rexX || encoded.rexB));
    const length = prefix.length + (hasRex ? 1 : 0) + opcode.length + modrmLength + immBytes.length;
    if (length === totalLength) {
      const bytes = [...prefix];
      if (hasRex) {
        bytes.push(rexByte({
          w: wantW,
          // With no ModRM, the register is embedded in the opcode
          // (B8+rd), so its extension bit is REX.B, not REX.R.
          r: encoded ? encoded.rexR : false,
          x: encoded ? encoded.rexX : false,
          b: encoded ? encoded.rexB : regNeedsRex,
        }));
      }
      bytes.push(...opcode);
      if (encoded) bytes.push(...encoded.bytes);
      bytes.push(...immBytes);
      const fixups = [];
      if (encoded?.fixup) {
        fixups.push({
          ...encoded.fixup,
          offset: ctx.offset + bytes.length - immBytes.length - encoded.fixup.dispOffsetFromEnd,
        });
        delete fixups[0].dispOffsetFromEnd;
      }
      return { bytes: Uint8Array.from(bytes), fixups };
    }
    totalLength = length;
  }
  throw new EncodeError('instruction length did not converge');
}

const ALU_OPS = {
  add: { rmReg: 0x01, regRm: 0x03, group: 0 },
  or: { rmReg: 0x09, regRm: 0x0b, group: 1 },
  and: { rmReg: 0x21, regRm: 0x23, group: 4 },
  sub: { rmReg: 0x29, regRm: 0x2b, group: 5 },
  xor: { rmReg: 0x31, regRm: 0x33, group: 6 },
  cmp: { rmReg: 0x39, regRm: 0x3b, group: 7 },
};

const SHIFT_OPS = { shl: 4, shr: 5, sar: 7, rol: 0, ror: 1 };
const GROUP3_OPS = { not: 2, neg: 3, mul: 4, imul1: 5, div: 6, idiv: 7 };

function encodeAlu(op, dst, src, ctx) {
  const table = ALU_OPS[op];
  const size = operandSize(dst.type === 'imm' ? src : dst);
  if (src.type === 'imm') {
    // 83 /digit ib when the immediate sign-extends from 8 bits.
    if (size !== 8 && fitsSigned(src.value, 8)) {
      return assemble(ctx, {
        size, opcode: [0x83], regField: table.group, rm: dst,
        immediate: { bytes: int8Bytes(src.value) },
      });
    }
    const immBytes = size === 8 ? int8Bytes(src.value)
      : size === 16 ? int16Bytes(src.value) : int32Bytes(src.value);
    if (size === 64 && !fitsSigned(src.value, 32)) {
      throw new EncodeError(`${op} immediate ${src.value} does not fit in signed 32 bits`);
    }
    return assemble(ctx, {
      size, opcode: [size === 8 ? 0x80 : 0x81], regField: table.group, rm: dst,
      immediate: { bytes: immBytes },
    });
  }
  if (dst.type === 'reg' && src.type !== 'reg') {
    // reg, r/m form
    return assemble(ctx, {
      size, opcode: [size === 8 ? table.regRm - 1 : table.regRm],
      regField: requireRegister(dst.name).code, rm: src,
    });
  }
  if (src.type === 'reg') {
    return assemble(ctx, {
      size, opcode: [size === 8 ? table.rmReg - 1 : table.rmReg],
      regField: requireRegister(src.name).code, rm: dst,
    });
  }
  throw new EncodeError(`${op} needs a register or immediate source`);
}

function encodeMov(dst, src, ctx) {
  const size = operandSize(dst.type === 'imm' ? src : dst, operandSize(src));
  if (src.type === 'imm') {
    if (dst.type === 'reg') {
      const info = requireRegister(dst.name);
      if (size === 64 && fitsSigned(src.value, 32)) {
        // C7 /0 id: sign-extended imm32, shorter than B8+ imm64.
        return assemble(ctx, {
          size, opcode: [0xc7], regField: 0, rm: dst,
          immediate: { bytes: int32Bytes(src.value) },
        });
      }
      if (size === 32 && fitsUnsigned(src.value, 32)) {
        // B8+rd id zero-extends into the full 64-bit register.
        return assemble(ctx, {
          size: 32, opcode: [0xb8 | (info.code & 7)], regField: info.code,
          immediate: { bytes: int32Bytes(src.value) }, rexW: false,
        });
      }
      const opcodeBase = size === 8 ? 0xb0 : 0xb8;
      const immBytes = size === 8 ? int8Bytes(src.value)
        : size === 16 ? int16Bytes(src.value)
          : size === 32 ? int32Bytes(src.value) : int64Bytes(src.value);
      return assemble(ctx, {
        size, opcode: [opcodeBase | (info.code & 7)], regField: info.code,
        immediate: { bytes: immBytes },
      });
    }
    if (size === 64 && !fitsSigned(src.value, 32)) {
      throw new EncodeError(`mov to memory immediate ${src.value} does not fit in signed 32 bits`);
    }
    const immBytes = size === 8 ? int8Bytes(src.value)
      : size === 16 ? int16Bytes(src.value) : int32Bytes(src.value);
    return assemble(ctx, {
      size, opcode: [size === 8 ? 0xc6 : 0xc7], regField: 0, rm: dst,
      immediate: { bytes: immBytes },
    });
  }
  if (dst.type === 'reg' && src.type !== 'reg') {
    return assemble(ctx, {
      size, opcode: [size === 8 ? 0x8a : 0x8b],
      regField: requireRegister(dst.name).code, rm: src,
    });
  }
  if (src.type === 'reg') {
    return assemble(ctx, {
      size, opcode: [size === 8 ? 0x88 : 0x89],
      regField: requireRegister(src.name).code, rm: dst,
    });
  }
  throw new EncodeError('mov needs a register or immediate source');
}

function encodeBranch(op, target, ctx) {
  if (target.type === 'reg' || target.type === 'mem') {
    const digit = op === 'call' ? 2 : 4;
    if (op !== 'call' && op !== 'jmp') throw new EncodeError(`${op} to register is not encodable`);
    return assemble(ctx, { size: 64, opcode: [0xff], regField: digit, rm: target, rexW: false });
  }
  if (target.type !== 'label') throw new EncodeError(`${op} needs a label target`);
  let opcode;
  let relocType;
  if (op === 'call') {
    opcode = [0xe8];
    relocType = 'R_X86_64_PLT32';
  } else if (op === 'jmp') {
    opcode = [0xe9];
    relocType = 'R_X86_64_PC32';
  } else if (op.startsWith('j')) {
    opcode = [0x0f, 0x80 | conditionCode(op.slice(1))];
    relocType = 'R_X86_64_PC32';
  } else {
    throw new EncodeError(`unknown branch ${op}`);
  }
  const destination = ctx.symbols.get(target.name);
  let disp = 0;
  const fixups = [];
  if (destination !== undefined) {
    disp = destination - (ctx.address + opcode.length + 4);
  } else {
    fixups.push({
      type: relocType, symbol: target.name, addend: -4,
      offset: ctx.offset + opcode.length,
    });
  }
  return {
    bytes: Uint8Array.from([...opcode, ...int32Bytes(disp)]),
    fixups,
  };
}

export function encodeInstruction(instruction, ctx = {}) {
  const context = {
    address: ctx.address ?? 0,
    offset: ctx.offset ?? 0,
    symbols: ctx.symbols ?? new Map(),
    instructionLength: 0,
  };
  const { op, args = [] } = instruction;
  const [a, b, c] = args;
  switch (op) {
    case 'label':
      return { bytes: new Uint8Array(0), fixups: [] };
    case 'nop':
      return { bytes: Uint8Array.from([0x90]), fixups: [] };
    case 'ret':
      if (a?.type === 'imm') {
        return { bytes: Uint8Array.from([0xc2, ...int16Bytes(a.value)]), fixups: [] };
      }
      return { bytes: Uint8Array.from([0xc3]), fixups: [] };
    case 'leave':
      return { bytes: Uint8Array.from([0xc9]), fixups: [] };
    case 'syscall':
      return { bytes: Uint8Array.from([0x0f, 0x05]), fixups: [] };
    case 'int3':
      return { bytes: Uint8Array.from([0xcc]), fixups: [] };
    case 'hlt':
      return { bytes: Uint8Array.from([0xf4]), fixups: [] };
    case 'cld':
      return { bytes: Uint8Array.from([0xfc]), fixups: [] };
    case 'cqo':
      return { bytes: Uint8Array.from([0x48, 0x99]), fixups: [] };
    case 'cdq':
      return { bytes: Uint8Array.from([0x99]), fixups: [] };
    case 'mov':
      return encodeMov(a, b, context);
    case 'lea': {
      if (a.type !== 'reg') throw new EncodeError('lea destination must be a register');
      if (b.type === 'reg' || b.type === 'imm') throw new EncodeError('lea source must be memory');
      return assemble(context, {
        size: operandSize(a), opcode: [0x8d],
        regField: requireRegister(a.name).code, rm: b,
      });
    }
    case 'add': case 'sub': case 'and': case 'or': case 'xor': case 'cmp':
      return encodeAlu(op, a, b, context);
    case 'test': {
      if (b.type === 'imm') {
        const size = operandSize(a);
        const immBytes = size === 8 ? int8Bytes(b.value)
          : size === 16 ? int16Bytes(b.value) : int32Bytes(b.value);
        return assemble(context, {
          size, opcode: [size === 8 ? 0xf6 : 0xf7], regField: 0, rm: a,
          immediate: { bytes: immBytes },
        });
      }
      if (b.type !== 'reg') throw new EncodeError('test source must be register or immediate');
      const size = operandSize(a, operandSize(b));
      return assemble(context, {
        size, opcode: [size === 8 ? 0x84 : 0x85],
        regField: requireRegister(b.name).code, rm: a,
      });
    }
    case 'imul': {
      if (c?.type === 'imm') {
        // Three-operand form: imul reg, r/m, imm.
        if (fitsSigned(c.value, 8)) {
          return assemble(context, {
            size: operandSize(a), opcode: [0x6b],
            regField: requireRegister(a.name).code, rm: b,
            immediate: { bytes: int8Bytes(c.value) },
          });
        }
        return assemble(context, {
          size: operandSize(a), opcode: [0x69],
          regField: requireRegister(a.name).code, rm: b,
          immediate: { bytes: int32Bytes(c.value) },
        });
      }
      if (b === undefined) {
        // One-operand form: rdx:rax = rax * r/m.
        const size = operandSize(a);
        return assemble(context, {
          size, opcode: [size === 8 ? 0xf6 : 0xf7], regField: GROUP3_OPS.imul1, rm: a,
        });
      }
      if (b.type === 'imm') {
        return encodeInstruction(instr('imul', a, a, b), context);
      }
      return assemble(context, {
        size: operandSize(a), opcode: [0x0f, 0xaf],
        regField: requireRegister(a.name).code, rm: b,
      });
    }
    case 'idiv': case 'div': case 'mul': case 'neg': case 'not': {
      const size = operandSize(a);
      return assemble(context, {
        size, opcode: [size === 8 ? 0xf6 : 0xf7], regField: GROUP3_OPS[op], rm: a,
      });
    }
    case 'inc': case 'dec': {
      const size = operandSize(a);
      return assemble(context, {
        size, opcode: [size === 8 ? 0xfe : 0xff], regField: op === 'inc' ? 0 : 1, rm: a,
      });
    }
    case 'shl': case 'shr': case 'sar': case 'rol': case 'ror': {
      const size = operandSize(a);
      if (b.type === 'reg') {
        if (b.name !== 'cl') throw new EncodeError('shift count register must be cl');
        return assemble(context, {
          size, opcode: [size === 8 ? 0xd2 : 0xd3], regField: SHIFT_OPS[op], rm: a,
        });
      }
      if (b.type !== 'imm') throw new EncodeError('shift count must be cl or immediate');
      if (b.value === 1n) {
        return assemble(context, {
          size, opcode: [size === 8 ? 0xd0 : 0xd1], regField: SHIFT_OPS[op], rm: a,
        });
      }
      return assemble(context, {
        size, opcode: [size === 8 ? 0xc0 : 0xc1], regField: SHIFT_OPS[op], rm: a,
        immediate: { bytes: int8Bytes(b.value) },
      });
    }
    case 'push': {
      if (a.type === 'reg') {
        const info = requireRegister(a.name);
        const bytes = [];
        if (info.code >= 8) bytes.push(rexByte({ b: true }));
        bytes.push(0x50 | (info.code & 7));
        return { bytes: Uint8Array.from(bytes), fixups: [] };
      }
      if (a.type === 'imm') {
        if (fitsSigned(a.value, 8)) {
          return { bytes: Uint8Array.from([0x6a, ...int8Bytes(a.value)]), fixups: [] };
        }
        return { bytes: Uint8Array.from([0x68, ...int32Bytes(a.value)]), fixups: [] };
      }
      return assemble(context, { size: 64, opcode: [0xff], regField: 6, rm: a, rexW: false });
    }
    case 'pop': {
      if (a.type === 'reg') {
        const info = requireRegister(a.name);
        const bytes = [];
        if (info.code >= 8) bytes.push(rexByte({ b: true }));
        bytes.push(0x58 | (info.code & 7));
        return { bytes: Uint8Array.from(bytes), fixups: [] };
      }
      return assemble(context, { size: 64, opcode: [0x8f], regField: 0, rm: a, rexW: false });
    }
    case 'call': case 'jmp':
      return encodeBranch(op, a, context);
    case 'xchg': {
      const size = operandSize(a, operandSize(b));
      const regOperand = a.type === 'reg' ? a : b;
      const rmOperand = a.type === 'reg' ? b : a;
      return assemble(context, {
        size, opcode: [size === 8 ? 0x86 : 0x87],
        regField: requireRegister(regOperand.name).code, rm: rmOperand,
      });
    }
    case 'movzx': case 'movsx': {
      if (a.type !== 'reg') throw new EncodeError(`${op} destination must be a register`);
      const srcSize = operandSize(b, 8);
      const baseOpcode = op === 'movzx'
        ? (srcSize === 8 ? 0xb6 : 0xb7)
        : (srcSize === 8 ? 0xbe : 0xbf);
      return assemble(context, {
        size: operandSize(a), opcode: [0x0f, baseOpcode],
        regField: requireRegister(a.name).code, rm: b,
      });
    }
    case 'bytes':
      return { bytes: Uint8Array.from(instruction.data), fixups: [] };
    case 'quad': {
      const value = instruction.value;
      const fixups = [];
      if (typeof value === 'string') {
        const target = context.symbols.get(value);
        if (target === undefined) {
          fixups.push({
            type: 'R_X86_64_64', symbol: value, addend: 0, offset: context.offset,
          });
          return { bytes: new Uint8Array(8), fixups };
        }
        return { bytes: Uint8Array.from(int64Bytes(target)), fixups };
      }
      return { bytes: Uint8Array.from(int64Bytes(value)), fixups };
    }
    default: {
      if (op.startsWith('j') && op.length > 1) return encodeBranch(op, a, context);
      if (op.startsWith('set') && op.length > 3) {
        const cond = conditionCode(op.slice(3));
        return assemble(context, {
          size: 8, opcode: [0x0f, 0x90 | cond], regField: 0, rm: a, rexW: false,
        });
      }
      if (op.startsWith('cmov') && op.length > 4) {
        const cond = conditionCode(op.slice(4));
        return assemble(context, {
          size: operandSize(a), opcode: [0x0f, 0x40 | cond],
          regField: requireRegister(a.name).code, rm: b,
        });
      }
      throw new EncodeError(`unknown mnemonic: ${op}`);
    }
  }
}

// Length of an instruction in isolation; branch lengths are fixed
// (rel32 forms only) so layout never depends on label distances.
export function instructionLength(instruction, address = 0) {
  if (instruction.op === 'align') {
    const alignment = instruction.alignment;
    const padding = (alignment - (address % alignment)) % alignment;
    return padding;
  }
  return encodeInstruction(instruction, { address }).bytes.length;
}

export function encodeProgram(instructions, options = {}) {
  const baseAddress = options.baseAddress ?? 0;
  const externalSymbols = options.symbols ?? new Map();
  // Pass 1: offsets and label addresses.
  const offsets = [];
  const symbols = new Map(externalSymbols);
  let offset = 0;
  for (const instruction of instructions) {
    offsets.push(offset);
    if (instruction.op === 'label') {
      if (symbols.has(instruction.name) && !externalSymbols.has(instruction.name)) {
        throw new EncodeError(`duplicate label ${instruction.name}`);
      }
      symbols.set(instruction.name, baseAddress + offset);
    } else if (instruction.op === 'align') {
      offset += instructionLength(instruction, baseAddress + offset);
    } else {
      offset += encodeInstruction(instruction, { address: baseAddress + offset, offset }).bytes.length;
    }
  }
  // Pass 2: encode with resolved symbols, collecting relocations for
  // anything still undefined (extern calls, rodata in another section).
  const chunks = [];
  const relocations = [];
  const listing = [];
  instructions.forEach((instruction, index) => {
    const instructionOffset = offsets[index];
    let bytes;
    if (instruction.op === 'align') {
      const padding = instructionLength(instruction, baseAddress + instructionOffset);
      bytes = new Uint8Array(padding).fill(0x90);
    } else {
      const encoded = encodeInstruction(instruction, {
        address: baseAddress + instructionOffset,
        offset: instructionOffset,
        symbols,
      });
      bytes = encoded.bytes;
      relocations.push(...encoded.fixups);
    }
    chunks.push(bytes);
    listing.push({
      instruction, offset: instructionOffset,
      address: baseAddress + instructionOffset, bytes,
    });
  });
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const bytes = new Uint8Array(total);
  let cursor = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, cursor);
    cursor += chunk.length;
  }
  const definedSymbols = new Map(
    [...symbols.entries()].filter(([name]) => !externalSymbols.has(name)),
  );
  return { bytes, symbols: definedSymbols, allSymbols: symbols, relocations, listing };
}

export function formatOperandText(operand) {
  switch (operand.type) {
    case 'reg':
      return operand.name;
    case 'imm':
      return operand.value.toString();
    case 'label':
      return operand.name;
    case 'rip':
      return operand.disp
        ? `[rip + ${operand.label} ${operand.disp >= 0 ? '+' : '-'} ${Math.abs(operand.disp)}]`
        : `[rip + ${operand.label}]`;
    case 'mem': {
      const parts = [];
      if (operand.base) parts.push(operand.base);
      if (operand.index) {
        parts.push(operand.scale && operand.scale !== 1
          ? `${operand.index}*${operand.scale}` : operand.index);
      }
      let text = parts.join(' + ');
      const disp = operand.disp ?? 0;
      if (disp !== 0 || !text) {
        text += text ? (disp >= 0 ? ` + ${disp}` : ` - ${-disp}`) : `${disp}`;
      }
      return `[${text}]`;
    }
    default:
      return `<${operand.type}>`;
  }
}

export function formatInstruction(instruction) {
  if (instruction.op === 'label') return `${instruction.name}:`;
  if (instruction.op === 'align') return `    .align ${instruction.alignment}`;
  if (instruction.op === 'bytes') {
    return `    .byte ${[...instruction.data].join(', ')}`;
  }
  if (instruction.op === 'quad') return `    .quad ${instruction.value}`;
  const args = (instruction.args ?? []).map(formatOperandText).join(', ');
  return `    ${instruction.op}${args ? ` ${args}` : ''}`;
}

export function formatAssembly(instructions) {
  return instructions.map(formatInstruction).join('\n');
}

// Convenience for tests and the assembler: encode one instruction and
// return its bytes as a plain array.
export function encodeToArray(op, ...args) {
  return [...encodeInstruction(instr(op, ...args)).bytes];
}

export { sizedRegister };
