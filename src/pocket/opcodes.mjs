// PawPocket PP-8 instruction encoding.
//
// The encoding is structured and original to this design:
//   00 ddd sss   LD r,r'            (0x00-0x3F, 0x3F is HALT)
//   01 ooo sss   ALU A,r            (0x40-0x7F)
//   10 xxxxxx    register/pair ops  (0x80-0xBF)
//   11 xxxxxx    control/immediate  (0xC0-0xFF)
// Register order is A B C D E H L (HL); ALU order and condition order are
// likewise specific to PawPocket. 0x9F is the EXT prefix (bit/rotate ops)
// and 0xFF is the EXT2 prefix (16-bit multiply/divide and block ops).

export const REG_NAMES = Object.freeze(['a', 'b', 'c', 'd', 'e', 'h', 'l', '(hl)']);
export const REG_INDEX = Object.freeze({
  a: 0,
  b: 1,
  c: 2,
  d: 3,
  e: 4,
  h: 5,
  l: 6,
  '(hl)': 7,
});
export const PAIR_NAMES = Object.freeze(['bc', 'de', 'hl', 'sp']);
export const STACK_PAIR_NAMES = Object.freeze(['bc', 'de', 'hl', 'af']);
export const ALU_NAMES = Object.freeze([
  'add',
  'sub',
  'and',
  'or',
  'xor',
  'cp',
  'adc',
  'sbc',
]);
export const CONDITION_NAMES = Object.freeze(['z', 'nz', 'c', 'nc']);
export const EXT_NAMES = Object.freeze([
  'rlc',
  'rrc',
  'rl',
  'rr',
  'sla',
  'sra',
  'swap',
  'srl',
]);

export const EXT_PREFIX = 0x9f;
export const EXT2_PREFIX = 0xff;

export const EXT2_OPS = Object.freeze({
  0x00: { mnemonic: 'mul', operand: 'pair', cycles: 24 },
  0x01: { mnemonic: 'mul', operand: 'pair', cycles: 24 },
  0x02: { mnemonic: 'mul', operand: 'pair', cycles: 24 },
  0x03: { mnemonic: 'mul', operand: 'pair', cycles: 24 },
  0x04: { mnemonic: 'div', operand: 'pair', cycles: 32 },
  0x05: { mnemonic: 'div', operand: 'pair', cycles: 32 },
  0x06: { mnemonic: 'div', operand: 'pair', cycles: 32 },
  0x07: { mnemonic: 'div', operand: 'pair', cycles: 32 },
  0x08: { mnemonic: 'mod', operand: 'pair', cycles: 32 },
  0x09: { mnemonic: 'mod', operand: 'pair', cycles: 32 },
  0x0a: { mnemonic: 'mod', operand: 'pair', cycles: 32 },
  0x0b: { mnemonic: 'mod', operand: 'pair', cycles: 32 },
  0x0c: { mnemonic: 'sla', operand: 'hl16', cycles: 8 },
  0x0d: { mnemonic: 'sra', operand: 'hl16', cycles: 8 },
  0x0e: { mnemonic: 'srl', operand: 'hl16', cycles: 8 },
  0x0f: { mnemonic: 'swap', operand: 'hl16', cycles: 8 },
  0x10: { mnemonic: 'ldir', operand: 'none', cycles: 16 },
  0x11: { mnemonic: 'lddr', operand: 'none', cycles: 16 },
  0x12: { mnemonic: 'fill', operand: 'none', cycles: 16 },
  0x13: { mnemonic: 'memcmp', operand: 'none', cycles: 16 },
  0x14: { mnemonic: 'push', operand: 'imm16', cycles: 16 },
  0x15: { mnemonic: 'sext', operand: 'a', cycles: 4 },
  0x16: { mnemonic: 'in', operand: 'port', cycles: 12 },
  0x17: { mnemonic: 'out', operand: 'port', cycles: 12 },
  0x18: { mnemonic: 'neg', operand: 'a', cycles: 4 },
  0x19: { mnemonic: 'tst', operand: 'a', cycles: 4 },
  0x1a: { mnemonic: 'inc', operand: 'a16', cycles: 8 },
  0x1b: { mnemonic: 'dec', operand: 'a16', cycles: 8 },
  0x1c: { mnemonic: 'ld', operand: 'a-hl-plus-imm', cycles: 12 },
  0x1d: { mnemonic: 'ld', operand: 'hl-plus-imm-a', cycles: 12 },
  0x1e: { mnemonic: 'add', operand: 'hl-imm8', cycles: 12 },
  0x1f: { mnemonic: 'sub', operand: 'hl-imm8', cycles: 12 },
});

function entry(opcode, mnemonic, operands, bytes, cycles, extra = {}) {
  return Object.freeze({
    opcode,
    mnemonic,
    operands,
    bytes,
    cycles,
    cyclesTaken: extra.cyclesTaken ?? cycles,
    kind: extra.kind ?? mnemonic,
    illegal: extra.illegal ?? false,
  });
}

function buildPrimaryTable() {
  const table = new Array(256).fill(null);
  for (let opcode = 0; opcode < 0x40; opcode += 1) {
    const dst = (opcode >> 3) & 7;
    const src = opcode & 7;
    if (opcode === 0x3f) {
      table[opcode] = entry(opcode, 'halt', '', 1, 4, { kind: 'halt' });
    } else {
      const cycles = dst === 7 || src === 7 ? 8 : 4;
      table[opcode] = entry(
        opcode,
        'ld',
        `${REG_NAMES[dst]},${REG_NAMES[src]}`,
        1,
        cycles,
        { kind: 'ld-r-r' },
      );
    }
  }
  for (let opcode = 0x40; opcode < 0x80; opcode += 1) {
    const op = (opcode >> 3) & 7;
    const src = opcode & 7;
    const cycles = src === 7 ? 8 : 4;
    table[opcode] = entry(
      opcode,
      ALU_NAMES[op],
      `a,${REG_NAMES[src]}`,
      1,
      cycles,
      { kind: 'alu-r' },
    );
  }
  for (let i = 0; i < 8; i += 1) {
    table[0x80 + i] = entry(0x80 + i, 'inc', REG_NAMES[i], 1, i === 7 ? 12 : 4, {
      kind: 'inc-r',
    });
    table[0x88 + i] = entry(0x88 + i, 'dec', REG_NAMES[i], 1, i === 7 ? 12 : 4, {
      kind: 'dec-r',
    });
    table[0x90 + i] = entry(
      0x90 + i,
      'ld',
      `${REG_NAMES[i]},imm8`,
      2,
      i === 7 ? 12 : 8,
      { kind: 'ld-r-imm8' },
    );
  }
  const accumulatorOps = [
    ['rol', 'a', 'rol-a'],
    ['ror', 'a', 'ror-a'],
    ['rl', 'a', 'rl-a'],
    ['rr', 'a', 'rr-a'],
    ['daa', '', 'daa'],
    ['cpl', '', 'cpl'],
    ['scf', '', 'scf'],
    ['ext', '', 'ext-prefix'],
  ];
  accumulatorOps.forEach(([mnemonic, operands, kind], i) => {
    const bytes = kind === 'ext-prefix' ? 2 : 1;
    table[0x98 + i] = entry(0x98 + i, mnemonic, operands, bytes, 4, { kind });
  });
  for (let pair = 0; pair < 4; pair += 1) {
    table[0xa0 + pair] = entry(
      0xa0 + pair,
      'ld',
      `${PAIR_NAMES[pair]},imm16`,
      3,
      12,
      { kind: 'ld-pair-imm16' },
    );
    table[0xa4 + pair] = entry(0xa4 + pair, 'inc', PAIR_NAMES[pair], 1, 8, {
      kind: 'inc-pair',
    });
    table[0xa8 + pair] = entry(0xa8 + pair, 'dec', PAIR_NAMES[pair], 1, 8, {
      kind: 'dec-pair',
    });
    table[0xac + pair] = entry(
      0xac + pair,
      'add',
      `hl,${PAIR_NAMES[pair]}`,
      1,
      8,
      { kind: 'add-hl-pair' },
    );
    table[0xb0 + pair] = entry(
      0xb0 + pair,
      'push',
      STACK_PAIR_NAMES[pair],
      1,
      16,
      { kind: 'push' },
    );
    table[0xb4 + pair] = entry(
      0xb4 + pair,
      'pop',
      STACK_PAIR_NAMES[pair],
      1,
      12,
      { kind: 'pop' },
    );
  }
  const indirect = [
    ['ld', '(bc),a', 'ld-indirect-a'],
    ['ld', '(de),a', 'ld-indirect-a'],
    ['ld', '(hl+),a', 'ld-indirect-a'],
    ['ld', '(hl-),a', 'ld-indirect-a'],
    ['ld', 'a,(bc)', 'ld-a-indirect'],
    ['ld', 'a,(de)', 'ld-a-indirect'],
    ['ld', 'a,(hl+)', 'ld-a-indirect'],
    ['ld', 'a,(hl-)', 'ld-a-indirect'],
  ];
  indirect.forEach(([mnemonic, operands, kind], i) => {
    table[0xb8 + i] = entry(0xb8 + i, mnemonic, operands, 1, 8, { kind });
  });
  table[0xc0] = entry(0xc0, 'jp', 'imm16', 3, 16, { kind: 'jp' });
  table[0xc1] = entry(0xc1, 'call', 'imm16', 3, 24, { kind: 'call' });
  table[0xc2] = entry(0xc2, 'ret', '', 1, 16, { kind: 'ret' });
  table[0xc3] = entry(0xc3, 'reti', '', 1, 16, { kind: 'reti' });
  for (let cc = 0; cc < 4; cc += 1) {
    const cond = CONDITION_NAMES[cc];
    table[0xc4 + cc] = entry(0xc4 + cc, 'jp', `${cond},imm16`, 3, 12, {
      kind: 'jp-cc',
      cyclesTaken: 16,
    });
    table[0xc8 + cc] = entry(0xc8 + cc, 'call', `${cond},imm16`, 3, 12, {
      kind: 'call-cc',
      cyclesTaken: 24,
    });
    table[0xcc + cc] = entry(0xcc + cc, 'ret', cond, 1, 8, {
      kind: 'ret-cc',
      cyclesTaken: 20,
    });
  }
  table[0xd0] = entry(0xd0, 'jr', 'rel8', 2, 12, { kind: 'jr' });
  for (let cc = 0; cc < 4; cc += 1) {
    table[0xd1 + cc] = entry(
      0xd1 + cc,
      'jr',
      `${CONDITION_NAMES[cc]},rel8`,
      2,
      8,
      { kind: 'jr-cc', cyclesTaken: 12 },
    );
  }
  const control = [
    [0xd5, 'jp', '(hl)', 1, 4, 'jp-hl'],
    [0xd6, 'ld', '(imm16),a', 3, 16, 'ld-addr-a'],
    [0xd7, 'ld', 'a,(imm16)', 3, 16, 'ld-a-addr'],
    [0xd8, 'ld', '(imm16),sp', 3, 20, 'ld-addr-sp'],
    [0xd9, 'ld', 'sp,hl', 1, 8, 'ld-sp-hl'],
    [0xda, 'add', 'sp,rel8', 2, 16, 'add-sp-rel8'],
    [0xdb, 'ld', 'hl,sp+rel8', 2, 12, 'ld-hl-sp-rel8'],
    [0xdc, 'ldh', '(imm8),a', 2, 12, 'ldh-imm-a'],
    [0xdd, 'ldh', 'a,(imm8)', 2, 12, 'ldh-a-imm'],
    [0xde, 'ldh', '(c),a', 1, 8, 'ldh-c-a'],
    [0xdf, 'ldh', 'a,(c)', 1, 8, 'ldh-a-c'],
  ];
  for (const [opcode, mnemonic, operands, bytes, cycles, kind] of control) {
    table[opcode] = entry(opcode, mnemonic, operands, bytes, cycles, { kind });
  }
  for (let op = 0; op < 8; op += 1) {
    table[0xe0 + op] = entry(
      0xe0 + op,
      ALU_NAMES[op],
      'a,imm8',
      2,
      8,
      { kind: 'alu-imm8' },
    );
    table[0xe8 + op] = entry(0xe8 + op, 'rst', `${op * 8}`, 1, 16, {
      kind: 'rst',
    });
  }
  const misc = [
    [0xf0, 'nop', '', 1, 4, 'nop'],
    [0xf1, 'halt', '', 1, 4, 'halt'],
    [0xf2, 'stop', '', 1, 4, 'stop'],
    [0xf3, 'di', '', 1, 4, 'di'],
    [0xf4, 'ei', '', 1, 4, 'ei'],
    [0xf5, 'sec', '', 1, 4, 'sec'],
    [0xf6, 'clc', '', 1, 4, 'clc'],
    [0xf7, 'swap', 'a', 1, 4, 'swap-a'],
    [0xf8, 'xchg', 'hl,de', 1, 4, 'xchg-hl-de'],
    [0xf9, 'xchg', 'af,af\'', 1, 4, 'xchg-af'],
    [0xfa, 'exx', '', 1, 4, 'exx'],
    [0xfb, 'ld', 'a,iv', 1, 8, 'ld-a-iv'],
    [0xfc, 'trap', 'imm8', 2, 16, 'trap'],
    [0xfd, 'brk', '', 1, 4, 'brk'],
    [0xfe, 'illegal', '', 1, 4, 'illegal'],
    [0xff, 'ext2', '', 2, 4, 'ext2-prefix'],
  ];
  for (const [opcode, mnemonic, operands, bytes, cycles, kind] of misc) {
    table[opcode] = entry(opcode, mnemonic, operands, bytes, cycles, {
      kind,
      illegal: kind === 'illegal',
    });
  }
  return Object.freeze(table);
}

export const OPCODE_TABLE = buildPrimaryTable();

function buildExtTable() {
  const table = new Array(256).fill(null);
  for (let opcode = 0; opcode < 256; opcode += 1) {
    const reg = REG_NAMES[opcode & 7];
    if (opcode < 0x40) {
      const op = (opcode >> 3) & 7;
      table[opcode] = entry(
        opcode,
        EXT_NAMES[op],
        reg,
        2,
        (opcode & 7) === 7 ? 16 : 8,
        { kind: 'ext-rotate' },
      );
    } else if (opcode < 0x80) {
      const bit = (opcode >> 3) & 7;
      table[opcode] = entry(opcode, 'bit', `${bit},${reg}`, 2, (opcode & 7) === 7 ? 12 : 8, {
        kind: 'ext-bit',
      });
    } else if (opcode < 0xc0) {
      const bit = (opcode >> 3) & 7;
      table[opcode] = entry(opcode, 'res', `${bit},${reg}`, 2, (opcode & 7) === 7 ? 16 : 8, {
        kind: 'ext-res',
      });
    } else {
      const bit = (opcode >> 3) & 7;
      table[opcode] = entry(opcode, 'set', `${bit},${reg}`, 2, (opcode & 7) === 7 ? 16 : 8, {
        kind: 'ext-set',
      });
    }
  }
  return Object.freeze(table);
}

export const EXT_OPCODE_TABLE = buildExtTable();

export function instructionLength(opcode, secondByte = 0) {
  if (opcode === EXT_PREFIX) return 2;
  if (opcode === EXT2_PREFIX) {
    const info = EXT2_OPS[secondByte];
    if (!info) return 2;
    if (info.operand === 'imm16') return 4;
    if (info.operand === 'port') return 3;
    if (info.operand === 'a-hl-plus-imm') return 3;
    if (info.operand === 'hl-plus-imm-a') return 3;
    if (info.operand === 'hl-imm8') return 3;
    return 2;
  }
  return OPCODE_TABLE[opcode & 0xff].bytes;
}

export function conditionMet(cc, flags) {
  const zero = (flags & 0x80) !== 0;
  const carry = (flags & 0x10) !== 0;
  if (cc === 0) return zero;
  if (cc === 1) return !zero;
  if (cc === 2) return carry;
  return !carry;
}
