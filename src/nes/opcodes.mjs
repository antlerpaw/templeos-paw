export const ADDRESSING_MODES = Object.freeze([
  "imp",
  "acc",
  "imm",
  "zp",
  "zpx",
  "zpy",
  "rel",
  "izx",
  "izy",
  "abs",
  "abx",
  "aby",
  "ind",
]);

export const MODE_SIZE = Object.freeze({
  imp: 1,
  acc: 1,
  imm: 2,
  zp: 2,
  zpx: 2,
  zpy: 2,
  rel: 2,
  izx: 2,
  izy: 2,
  abs: 3,
  abx: 3,
  aby: 3,
  ind: 3,
});

function entry(opcode, mnemonic, mode, cycles, pageCross) {
  return Object.freeze({ opcode, mnemonic, mode, cycles, pageCross, size: MODE_SIZE[mode] });
}

export const OPCODES = new Array(256).fill(null);
OPCODES[0x00] = entry(0x00, "BRK", "imp", 7, false);
OPCODES[0x01] = entry(0x01, "ORA", "izx", 6, false);
OPCODES[0x05] = entry(0x05, "ORA", "zp", 3, false);
OPCODES[0x06] = entry(0x06, "ASL", "zp", 5, false);
OPCODES[0x08] = entry(0x08, "PHP", "imp", 3, false);
OPCODES[0x09] = entry(0x09, "ORA", "imm", 2, false);
OPCODES[0x0a] = entry(0x0a, "ASL", "acc", 2, false);
OPCODES[0x0d] = entry(0x0d, "ORA", "abs", 4, false);
OPCODES[0x0e] = entry(0x0e, "ASL", "abs", 6, false);
OPCODES[0x10] = entry(0x10, "BPL", "rel", 2, false);
OPCODES[0x11] = entry(0x11, "ORA", "izy", 5, true);
OPCODES[0x15] = entry(0x15, "ORA", "zpx", 4, false);
OPCODES[0x16] = entry(0x16, "ASL", "zpx", 6, false);
OPCODES[0x18] = entry(0x18, "CLC", "imp", 2, false);
OPCODES[0x19] = entry(0x19, "ORA", "aby", 4, true);
OPCODES[0x1d] = entry(0x1d, "ORA", "abx", 4, true);
OPCODES[0x1e] = entry(0x1e, "ASL", "abx", 7, false);
OPCODES[0x20] = entry(0x20, "JSR", "abs", 6, false);
OPCODES[0x21] = entry(0x21, "AND", "izx", 6, false);
OPCODES[0x24] = entry(0x24, "BIT", "zp", 3, false);
OPCODES[0x25] = entry(0x25, "AND", "zp", 3, false);
OPCODES[0x26] = entry(0x26, "ROL", "zp", 5, false);
OPCODES[0x28] = entry(0x28, "PLP", "imp", 4, false);
OPCODES[0x29] = entry(0x29, "AND", "imm", 2, false);
OPCODES[0x2a] = entry(0x2a, "ROL", "acc", 2, false);
OPCODES[0x2c] = entry(0x2c, "BIT", "abs", 4, false);
OPCODES[0x2d] = entry(0x2d, "AND", "abs", 4, false);
OPCODES[0x2e] = entry(0x2e, "ROL", "abs", 6, false);
OPCODES[0x30] = entry(0x30, "BMI", "rel", 2, false);
OPCODES[0x31] = entry(0x31, "AND", "izy", 5, true);
OPCODES[0x35] = entry(0x35, "AND", "zpx", 4, false);
OPCODES[0x36] = entry(0x36, "ROL", "zpx", 6, false);
OPCODES[0x38] = entry(0x38, "SEC", "imp", 2, false);
OPCODES[0x39] = entry(0x39, "AND", "aby", 4, true);
OPCODES[0x3d] = entry(0x3d, "AND", "abx", 4, true);
OPCODES[0x3e] = entry(0x3e, "ROL", "abx", 7, false);
OPCODES[0x40] = entry(0x40, "RTI", "imp", 6, false);
OPCODES[0x41] = entry(0x41, "EOR", "izx", 6, false);
OPCODES[0x45] = entry(0x45, "EOR", "zp", 3, false);
OPCODES[0x46] = entry(0x46, "LSR", "zp", 5, false);
OPCODES[0x48] = entry(0x48, "PHA", "imp", 3, false);
OPCODES[0x49] = entry(0x49, "EOR", "imm", 2, false);
OPCODES[0x4a] = entry(0x4a, "LSR", "acc", 2, false);
OPCODES[0x4c] = entry(0x4c, "JMP", "abs", 3, false);
OPCODES[0x4d] = entry(0x4d, "EOR", "abs", 4, false);
OPCODES[0x4e] = entry(0x4e, "LSR", "abs", 6, false);
OPCODES[0x50] = entry(0x50, "BVC", "rel", 2, false);
OPCODES[0x51] = entry(0x51, "EOR", "izy", 5, true);
OPCODES[0x55] = entry(0x55, "EOR", "zpx", 4, false);
OPCODES[0x56] = entry(0x56, "LSR", "zpx", 6, false);
OPCODES[0x58] = entry(0x58, "CLI", "imp", 2, false);
OPCODES[0x59] = entry(0x59, "EOR", "aby", 4, true);
OPCODES[0x5d] = entry(0x5d, "EOR", "abx", 4, true);
OPCODES[0x5e] = entry(0x5e, "LSR", "abx", 7, false);
OPCODES[0x60] = entry(0x60, "RTS", "imp", 6, false);
OPCODES[0x61] = entry(0x61, "ADC", "izx", 6, false);
OPCODES[0x65] = entry(0x65, "ADC", "zp", 3, false);
OPCODES[0x66] = entry(0x66, "ROR", "zp", 5, false);
OPCODES[0x68] = entry(0x68, "PLA", "imp", 4, false);
OPCODES[0x69] = entry(0x69, "ADC", "imm", 2, false);
OPCODES[0x6a] = entry(0x6a, "ROR", "acc", 2, false);
OPCODES[0x6c] = entry(0x6c, "JMP", "ind", 5, false);
OPCODES[0x6d] = entry(0x6d, "ADC", "abs", 4, false);
OPCODES[0x6e] = entry(0x6e, "ROR", "abs", 6, false);
OPCODES[0x70] = entry(0x70, "BVS", "rel", 2, false);
OPCODES[0x71] = entry(0x71, "ADC", "izy", 5, true);
OPCODES[0x75] = entry(0x75, "ADC", "zpx", 4, false);
OPCODES[0x76] = entry(0x76, "ROR", "zpx", 6, false);
OPCODES[0x78] = entry(0x78, "SEI", "imp", 2, false);
OPCODES[0x79] = entry(0x79, "ADC", "aby", 4, true);
OPCODES[0x7d] = entry(0x7d, "ADC", "abx", 4, true);
OPCODES[0x7e] = entry(0x7e, "ROR", "abx", 7, false);
OPCODES[0x81] = entry(0x81, "STA", "izx", 6, false);
OPCODES[0x84] = entry(0x84, "STY", "zp", 3, false);
OPCODES[0x85] = entry(0x85, "STA", "zp", 3, false);
OPCODES[0x86] = entry(0x86, "STX", "zp", 3, false);
OPCODES[0x88] = entry(0x88, "DEY", "imp", 2, false);
OPCODES[0x8a] = entry(0x8a, "TXA", "imp", 2, false);
OPCODES[0x8c] = entry(0x8c, "STY", "abs", 4, false);
OPCODES[0x8d] = entry(0x8d, "STA", "abs", 4, false);
OPCODES[0x8e] = entry(0x8e, "STX", "abs", 4, false);
OPCODES[0x90] = entry(0x90, "BCC", "rel", 2, false);
OPCODES[0x91] = entry(0x91, "STA", "izy", 6, false);
OPCODES[0x94] = entry(0x94, "STY", "zpx", 4, false);
OPCODES[0x95] = entry(0x95, "STA", "zpx", 4, false);
OPCODES[0x96] = entry(0x96, "STX", "zpy", 4, false);
OPCODES[0x98] = entry(0x98, "TYA", "imp", 2, false);
OPCODES[0x99] = entry(0x99, "STA", "aby", 5, false);
OPCODES[0x9a] = entry(0x9a, "TXS", "imp", 2, false);
OPCODES[0x9d] = entry(0x9d, "STA", "abx", 5, false);
OPCODES[0xa0] = entry(0xa0, "LDY", "imm", 2, false);
OPCODES[0xa1] = entry(0xa1, "LDA", "izx", 6, false);
OPCODES[0xa2] = entry(0xa2, "LDX", "imm", 2, false);
OPCODES[0xa4] = entry(0xa4, "LDY", "zp", 3, false);
OPCODES[0xa5] = entry(0xa5, "LDA", "zp", 3, false);
OPCODES[0xa6] = entry(0xa6, "LDX", "zp", 3, false);
OPCODES[0xa8] = entry(0xa8, "TAY", "imp", 2, false);
OPCODES[0xa9] = entry(0xa9, "LDA", "imm", 2, false);
OPCODES[0xaa] = entry(0xaa, "TAX", "imp", 2, false);
OPCODES[0xac] = entry(0xac, "LDY", "abs", 4, false);
OPCODES[0xad] = entry(0xad, "LDA", "abs", 4, false);
OPCODES[0xae] = entry(0xae, "LDX", "abs", 4, false);
OPCODES[0xb0] = entry(0xb0, "BCS", "rel", 2, false);
OPCODES[0xb1] = entry(0xb1, "LDA", "izy", 5, true);
OPCODES[0xb4] = entry(0xb4, "LDY", "zpx", 4, false);
OPCODES[0xb5] = entry(0xb5, "LDA", "zpx", 4, false);
OPCODES[0xb6] = entry(0xb6, "LDX", "zpy", 4, false);
OPCODES[0xb8] = entry(0xb8, "CLV", "imp", 2, false);
OPCODES[0xb9] = entry(0xb9, "LDA", "aby", 4, true);
OPCODES[0xba] = entry(0xba, "TSX", "imp", 2, false);
OPCODES[0xbc] = entry(0xbc, "LDY", "abx", 4, true);
OPCODES[0xbd] = entry(0xbd, "LDA", "abx", 4, true);
OPCODES[0xbe] = entry(0xbe, "LDX", "aby", 4, true);
OPCODES[0xc0] = entry(0xc0, "CPY", "imm", 2, false);
OPCODES[0xc1] = entry(0xc1, "CMP", "izx", 6, false);
OPCODES[0xc4] = entry(0xc4, "CPY", "zp", 3, false);
OPCODES[0xc5] = entry(0xc5, "CMP", "zp", 3, false);
OPCODES[0xc6] = entry(0xc6, "DEC", "zp", 5, false);
OPCODES[0xc8] = entry(0xc8, "INY", "imp", 2, false);
OPCODES[0xc9] = entry(0xc9, "CMP", "imm", 2, false);
OPCODES[0xca] = entry(0xca, "DEX", "imp", 2, false);
OPCODES[0xcc] = entry(0xcc, "CPY", "abs", 4, false);
OPCODES[0xcd] = entry(0xcd, "CMP", "abs", 4, false);
OPCODES[0xce] = entry(0xce, "DEC", "abs", 6, false);
OPCODES[0xd0] = entry(0xd0, "BNE", "rel", 2, false);
OPCODES[0xd1] = entry(0xd1, "CMP", "izy", 5, true);
OPCODES[0xd5] = entry(0xd5, "CMP", "zpx", 4, false);
OPCODES[0xd6] = entry(0xd6, "DEC", "zpx", 6, false);
OPCODES[0xd8] = entry(0xd8, "CLD", "imp", 2, false);
OPCODES[0xd9] = entry(0xd9, "CMP", "aby", 4, true);
OPCODES[0xdd] = entry(0xdd, "CMP", "abx", 4, true);
OPCODES[0xde] = entry(0xde, "DEC", "abx", 7, false);
OPCODES[0xe0] = entry(0xe0, "CPX", "imm", 2, false);
OPCODES[0xe1] = entry(0xe1, "SBC", "izx", 6, false);
OPCODES[0xe4] = entry(0xe4, "CPX", "zp", 3, false);
OPCODES[0xe5] = entry(0xe5, "SBC", "zp", 3, false);
OPCODES[0xe6] = entry(0xe6, "INC", "zp", 5, false);
OPCODES[0xe8] = entry(0xe8, "INX", "imp", 2, false);
OPCODES[0xe9] = entry(0xe9, "SBC", "imm", 2, false);
OPCODES[0xea] = entry(0xea, "NOP", "imp", 2, false);
OPCODES[0xec] = entry(0xec, "CPX", "abs", 4, false);
OPCODES[0xed] = entry(0xed, "SBC", "abs", 4, false);
OPCODES[0xee] = entry(0xee, "INC", "abs", 6, false);
OPCODES[0xf0] = entry(0xf0, "BEQ", "rel", 2, false);
OPCODES[0xf1] = entry(0xf1, "SBC", "izy", 5, true);
OPCODES[0xf5] = entry(0xf5, "SBC", "zpx", 4, false);
OPCODES[0xf6] = entry(0xf6, "INC", "zpx", 6, false);
OPCODES[0xf8] = entry(0xf8, "SED", "imp", 2, false);
OPCODES[0xf9] = entry(0xf9, "SBC", "aby", 4, true);
OPCODES[0xfd] = entry(0xfd, "SBC", "abx", 4, true);
OPCODES[0xfe] = entry(0xfe, "INC", "abx", 7, false);

export const OFFICIAL_OPCODE_COUNT = OPCODES.filter(Boolean).length;

export const MNEMONICS = Object.freeze(
  [...new Set(OPCODES.filter(Boolean).map((op) => op.mnemonic))].sort(),
);

const BY_MNEMONIC_MODE = new Map();
for (const op of OPCODES) {
  if (op) {
    BY_MNEMONIC_MODE.set(`${op.mnemonic}:${op.mode}`, op);
  }
}

export function opcodeFor(mnemonic, mode) {
  return BY_MNEMONIC_MODE.get(`${mnemonic.toUpperCase()}:${mode}`) ?? null;
}

export function modesFor(mnemonic) {
  const wanted = mnemonic.toUpperCase();
  const modes = [];
  for (const op of OPCODES) {
    if (op && op.mnemonic === wanted) {
      modes.push(op.mode);
    }
  }
  return modes;
}

export function isOfficialOpcode(opcode) {
  return OPCODES[opcode & 0xff] !== null;
}
