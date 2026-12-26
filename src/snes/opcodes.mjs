import { hex, s8, s16 } from "./util.mjs";
export const MODE_OPERAND_BYTES = Object.freeze({
  imp: 0,
  acc: 0,
  imm8: 1,
  immM: 1,
  immX: 1,
  imm16: 2,
  dp: 1,
  dpx: 1,
  dpy: 1,
  dpInd: 1,
  dpIndX: 1,
  dpIndY: 1,
  dpIndLong: 1,
  dpIndLongY: 1,
  sr: 1,
  srIndY: 1,
  rel: 1,
  abs: 2,
  absx: 2,
  absy: 2,
  absInd: 2,
  absIndX: 2,
  longInd: 2,
  relLong: 2,
  long: 3,
  longx: 3,
  block: 2,
});
export const ADDRESSING_MODES = Object.freeze(Object.keys(MODE_OPERAND_BYTES));
export function operandSize(mode, flags = {}) {
  if (mode === "immM") return flags.m ? 1 : 2;
  if (mode === "immX") return flags.x ? 1 : 2;
  const size = MODE_OPERAND_BYTES[mode];
  if (size === undefined) throw new Error(`unknown addressing mode: ${mode}`);
  return size;
}
export function instructionSize(opcode, flags = {}) {
  return 1 + operandSize(opcode.mode, flags);
}
export const OPCODES = Object.freeze([
  { opcode: 0x00, mnemonic: "BRK", mode: "imm8", cycles: 7 },
  { opcode: 0x01, mnemonic: "ORA", mode: "dpIndX", cycles: 6 },
  { opcode: 0x02, mnemonic: "COP", mode: "imm8", cycles: 7 },
  { opcode: 0x03, mnemonic: "ORA", mode: "sr", cycles: 4 },
  { opcode: 0x04, mnemonic: "TSB", mode: "dp", cycles: 5 },
  { opcode: 0x05, mnemonic: "ORA", mode: "dp", cycles: 3 },
  { opcode: 0x06, mnemonic: "ASL", mode: "dp", cycles: 5 },
  { opcode: 0x07, mnemonic: "ORA", mode: "dpIndLong", cycles: 6 },
  { opcode: 0x08, mnemonic: "PHP", mode: "imp", cycles: 3 },
  { opcode: 0x09, mnemonic: "ORA", mode: "immM", cycles: 2 },
  { opcode: 0x0a, mnemonic: "ASL", mode: "acc", cycles: 2 },
  { opcode: 0x0b, mnemonic: "PHD", mode: "imp", cycles: 4 },
  { opcode: 0x0c, mnemonic: "TSB", mode: "abs", cycles: 6 },
  { opcode: 0x0d, mnemonic: "ORA", mode: "abs", cycles: 4 },
  { opcode: 0x0e, mnemonic: "ASL", mode: "abs", cycles: 6 },
  { opcode: 0x0f, mnemonic: "ORA", mode: "long", cycles: 5 },
  { opcode: 0x10, mnemonic: "BPL", mode: "rel", cycles: 2 },
  { opcode: 0x11, mnemonic: "ORA", mode: "dpIndY", cycles: 5 },
  { opcode: 0x12, mnemonic: "ORA", mode: "dpInd", cycles: 5 },
  { opcode: 0x13, mnemonic: "ORA", mode: "srIndY", cycles: 7 },
  { opcode: 0x14, mnemonic: "TRB", mode: "dp", cycles: 5 },
  { opcode: 0x15, mnemonic: "ORA", mode: "dpx", cycles: 4 },
  { opcode: 0x16, mnemonic: "ASL", mode: "dpx", cycles: 6 },
  { opcode: 0x17, mnemonic: "ORA", mode: "dpIndLongY", cycles: 6 },
  { opcode: 0x18, mnemonic: "CLC", mode: "imp", cycles: 2 },
  { opcode: 0x19, mnemonic: "ORA", mode: "absy", cycles: 4 },
  { opcode: 0x1a, mnemonic: "INC", mode: "acc", cycles: 2 },
  { opcode: 0x1b, mnemonic: "TCS", mode: "imp", cycles: 2 },
  { opcode: 0x1c, mnemonic: "TRB", mode: "abs", cycles: 6 },
  { opcode: 0x1d, mnemonic: "ORA", mode: "absx", cycles: 4 },
  { opcode: 0x1e, mnemonic: "ASL", mode: "absx", cycles: 7 },
  { opcode: 0x1f, mnemonic: "ORA", mode: "longx", cycles: 5 },
  { opcode: 0x20, mnemonic: "JSR", mode: "abs", cycles: 6 },
  { opcode: 0x21, mnemonic: "AND", mode: "dpIndX", cycles: 6 },
  { opcode: 0x22, mnemonic: "JSL", mode: "long", cycles: 8 },
  { opcode: 0x23, mnemonic: "AND", mode: "sr", cycles: 4 },
  { opcode: 0x24, mnemonic: "BIT", mode: "dp", cycles: 3 },
  { opcode: 0x25, mnemonic: "AND", mode: "dp", cycles: 3 },
  { opcode: 0x26, mnemonic: "ROL", mode: "dp", cycles: 5 },
  { opcode: 0x27, mnemonic: "AND", mode: "dpIndLong", cycles: 6 },
  { opcode: 0x28, mnemonic: "PLP", mode: "imp", cycles: 4 },
  { opcode: 0x29, mnemonic: "AND", mode: "immM", cycles: 2 },
  { opcode: 0x2a, mnemonic: "ROL", mode: "acc", cycles: 2 },
  { opcode: 0x2b, mnemonic: "PLD", mode: "imp", cycles: 5 },
  { opcode: 0x2c, mnemonic: "BIT", mode: "abs", cycles: 4 },
  { opcode: 0x2d, mnemonic: "AND", mode: "abs", cycles: 4 },
  { opcode: 0x2e, mnemonic: "ROL", mode: "abs", cycles: 6 },
  { opcode: 0x2f, mnemonic: "AND", mode: "long", cycles: 5 },
  { opcode: 0x30, mnemonic: "BMI", mode: "rel", cycles: 2 },
  { opcode: 0x31, mnemonic: "AND", mode: "dpIndY", cycles: 5 },
  { opcode: 0x32, mnemonic: "AND", mode: "dpInd", cycles: 5 },
  { opcode: 0x33, mnemonic: "AND", mode: "srIndY", cycles: 7 },
  { opcode: 0x34, mnemonic: "BIT", mode: "dpx", cycles: 4 },
  { opcode: 0x35, mnemonic: "AND", mode: "dpx", cycles: 4 },
  { opcode: 0x36, mnemonic: "ROL", mode: "dpx", cycles: 6 },
  { opcode: 0x37, mnemonic: "AND", mode: "dpIndLongY", cycles: 6 },
  { opcode: 0x38, mnemonic: "SEC", mode: "imp", cycles: 2 },
  { opcode: 0x39, mnemonic: "AND", mode: "absy", cycles: 4 },
  { opcode: 0x3a, mnemonic: "DEC", mode: "acc", cycles: 2 },
  { opcode: 0x3b, mnemonic: "TSC", mode: "imp", cycles: 2 },
  { opcode: 0x3c, mnemonic: "BIT", mode: "absx", cycles: 4 },
  { opcode: 0x3d, mnemonic: "AND", mode: "absx", cycles: 4 },
  { opcode: 0x3e, mnemonic: "ROL", mode: "absx", cycles: 7 },
  { opcode: 0x3f, mnemonic: "AND", mode: "longx", cycles: 5 },
  { opcode: 0x40, mnemonic: "RTI", mode: "imp", cycles: 6 },
  { opcode: 0x41, mnemonic: "EOR", mode: "dpIndX", cycles: 6 },
  { opcode: 0x42, mnemonic: "WDM", mode: "imm8", cycles: 2 },
  { opcode: 0x43, mnemonic: "EOR", mode: "sr", cycles: 4 },
  { opcode: 0x44, mnemonic: "MVP", mode: "block", cycles: 7 },
  { opcode: 0x45, mnemonic: "EOR", mode: "dp", cycles: 3 },
  { opcode: 0x46, mnemonic: "LSR", mode: "dp", cycles: 5 },
  { opcode: 0x47, mnemonic: "EOR", mode: "dpIndLong", cycles: 6 },
  { opcode: 0x48, mnemonic: "PHA", mode: "imp", cycles: 3 },
  { opcode: 0x49, mnemonic: "EOR", mode: "immM", cycles: 2 },
  { opcode: 0x4a, mnemonic: "LSR", mode: "acc", cycles: 2 },
  { opcode: 0x4b, mnemonic: "PHK", mode: "imp", cycles: 3 },
  { opcode: 0x4c, mnemonic: "JMP", mode: "abs", cycles: 3 },
  { opcode: 0x4d, mnemonic: "EOR", mode: "abs", cycles: 4 },
  { opcode: 0x4e, mnemonic: "LSR", mode: "abs", cycles: 6 },
  { opcode: 0x4f, mnemonic: "EOR", mode: "long", cycles: 5 },
  { opcode: 0x50, mnemonic: "BVC", mode: "rel", cycles: 2 },
  { opcode: 0x51, mnemonic: "EOR", mode: "dpIndY", cycles: 5 },
  { opcode: 0x52, mnemonic: "EOR", mode: "dpInd", cycles: 5 },
  { opcode: 0x53, mnemonic: "EOR", mode: "srIndY", cycles: 7 },
  { opcode: 0x54, mnemonic: "MVN", mode: "block", cycles: 7 },
  { opcode: 0x55, mnemonic: "EOR", mode: "dpx", cycles: 4 },
  { opcode: 0x56, mnemonic: "LSR", mode: "dpx", cycles: 6 },
  { opcode: 0x57, mnemonic: "EOR", mode: "dpIndLongY", cycles: 6 },
  { opcode: 0x58, mnemonic: "CLI", mode: "imp", cycles: 2 },
  { opcode: 0x59, mnemonic: "EOR", mode: "absy", cycles: 4 },
  { opcode: 0x5a, mnemonic: "PHY", mode: "imp", cycles: 3 },
  { opcode: 0x5b, mnemonic: "TCD", mode: "imp", cycles: 2 },
  { opcode: 0x5c, mnemonic: "JMP", mode: "long", cycles: 4 },
  { opcode: 0x5d, mnemonic: "EOR", mode: "absx", cycles: 4 },
  { opcode: 0x5e, mnemonic: "LSR", mode: "absx", cycles: 7 },
  { opcode: 0x5f, mnemonic: "EOR", mode: "longx", cycles: 5 },
  { opcode: 0x60, mnemonic: "RTS", mode: "imp", cycles: 6 },
  { opcode: 0x61, mnemonic: "ADC", mode: "dpIndX", cycles: 6 },
  { opcode: 0x62, mnemonic: "PER", mode: "relLong", cycles: 6 },
  { opcode: 0x63, mnemonic: "ADC", mode: "sr", cycles: 4 },
  { opcode: 0x64, mnemonic: "STZ", mode: "dp", cycles: 3 },
  { opcode: 0x65, mnemonic: "ADC", mode: "dp", cycles: 3 },
  { opcode: 0x66, mnemonic: "ROR", mode: "dp", cycles: 5 },
  { opcode: 0x67, mnemonic: "ADC", mode: "dpIndLong", cycles: 6 },
  { opcode: 0x68, mnemonic: "PLA", mode: "imp", cycles: 4 },
  { opcode: 0x69, mnemonic: "ADC", mode: "immM", cycles: 2 },
  { opcode: 0x6a, mnemonic: "ROR", mode: "acc", cycles: 2 },
  { opcode: 0x6b, mnemonic: "RTL", mode: "imp", cycles: 6 },
  { opcode: 0x6c, mnemonic: "JMP", mode: "absInd", cycles: 5 },
  { opcode: 0x6d, mnemonic: "ADC", mode: "abs", cycles: 4 },
  { opcode: 0x6e, mnemonic: "ROR", mode: "abs", cycles: 6 },
  { opcode: 0x6f, mnemonic: "ADC", mode: "long", cycles: 5 },
  { opcode: 0x70, mnemonic: "BVS", mode: "rel", cycles: 2 },
  { opcode: 0x71, mnemonic: "ADC", mode: "dpIndY", cycles: 5 },
  { opcode: 0x72, mnemonic: "ADC", mode: "dpInd", cycles: 5 },
  { opcode: 0x73, mnemonic: "ADC", mode: "srIndY", cycles: 7 },
  { opcode: 0x74, mnemonic: "STZ", mode: "dpx", cycles: 4 },
  { opcode: 0x75, mnemonic: "ADC", mode: "dpx", cycles: 4 },
  { opcode: 0x76, mnemonic: "ROR", mode: "dpx", cycles: 6 },
  { opcode: 0x77, mnemonic: "ADC", mode: "dpIndLongY", cycles: 6 },
  { opcode: 0x78, mnemonic: "SEI", mode: "imp", cycles: 2 },
  { opcode: 0x79, mnemonic: "ADC", mode: "absy", cycles: 4 },
  { opcode: 0x7a, mnemonic: "PLY", mode: "imp", cycles: 4 },
  { opcode: 0x7b, mnemonic: "TDC", mode: "imp", cycles: 2 },
  { opcode: 0x7c, mnemonic: "JMP", mode: "absIndX", cycles: 6 },
  { opcode: 0x7d, mnemonic: "ADC", mode: "absx", cycles: 4 },
  { opcode: 0x7e, mnemonic: "ROR", mode: "absx", cycles: 7 },
  { opcode: 0x7f, mnemonic: "ADC", mode: "longx", cycles: 5 },
  { opcode: 0x80, mnemonic: "BRA", mode: "rel", cycles: 3 },
  { opcode: 0x81, mnemonic: "STA", mode: "dpIndX", cycles: 6 },
  { opcode: 0x82, mnemonic: "BRL", mode: "relLong", cycles: 4 },
  { opcode: 0x83, mnemonic: "STA", mode: "sr", cycles: 4 },
  { opcode: 0x84, mnemonic: "STY", mode: "dp", cycles: 3 },
  { opcode: 0x85, mnemonic: "STA", mode: "dp", cycles: 3 },
  { opcode: 0x86, mnemonic: "STX", mode: "dp", cycles: 3 },
  { opcode: 0x87, mnemonic: "STA", mode: "dpIndLong", cycles: 6 },
  { opcode: 0x88, mnemonic: "DEY", mode: "imp", cycles: 2 },
  { opcode: 0x89, mnemonic: "BIT", mode: "immM", cycles: 2 },
  { opcode: 0x8a, mnemonic: "TXA", mode: "imp", cycles: 2 },
  { opcode: 0x8b, mnemonic: "PHB", mode: "imp", cycles: 3 },
  { opcode: 0x8c, mnemonic: "STY", mode: "abs", cycles: 4 },
  { opcode: 0x8d, mnemonic: "STA", mode: "abs", cycles: 4 },
  { opcode: 0x8e, mnemonic: "STX", mode: "abs", cycles: 4 },
  { opcode: 0x8f, mnemonic: "STA", mode: "long", cycles: 5 },
  { opcode: 0x90, mnemonic: "BCC", mode: "rel", cycles: 2 },
  { opcode: 0x91, mnemonic: "STA", mode: "dpIndY", cycles: 6 },
  { opcode: 0x92, mnemonic: "STA", mode: "dpInd", cycles: 5 },
  { opcode: 0x93, mnemonic: "STA", mode: "srIndY", cycles: 7 },
  { opcode: 0x94, mnemonic: "STY", mode: "dpx", cycles: 4 },
  { opcode: 0x95, mnemonic: "STA", mode: "dpx", cycles: 4 },
  { opcode: 0x96, mnemonic: "STX", mode: "dpy", cycles: 4 },
  { opcode: 0x97, mnemonic: "STA", mode: "dpIndLongY", cycles: 6 },
  { opcode: 0x98, mnemonic: "TYA", mode: "imp", cycles: 2 },
  { opcode: 0x99, mnemonic: "STA", mode: "absy", cycles: 5 },
  { opcode: 0x9a, mnemonic: "TXS", mode: "imp", cycles: 2 },
  { opcode: 0x9b, mnemonic: "TXY", mode: "imp", cycles: 2 },
  { opcode: 0x9c, mnemonic: "STZ", mode: "abs", cycles: 4 },
  { opcode: 0x9d, mnemonic: "STA", mode: "absx", cycles: 5 },
  { opcode: 0x9e, mnemonic: "STZ", mode: "absx", cycles: 5 },
  { opcode: 0x9f, mnemonic: "STA", mode: "longx", cycles: 5 },
  { opcode: 0xa0, mnemonic: "LDY", mode: "immX", cycles: 2 },
  { opcode: 0xa1, mnemonic: "LDA", mode: "dpIndX", cycles: 6 },
  { opcode: 0xa2, mnemonic: "LDX", mode: "immX", cycles: 2 },
  { opcode: 0xa3, mnemonic: "LDA", mode: "sr", cycles: 4 },
  { opcode: 0xa4, mnemonic: "LDY", mode: "dp", cycles: 3 },
  { opcode: 0xa5, mnemonic: "LDA", mode: "dp", cycles: 3 },
  { opcode: 0xa6, mnemonic: "LDX", mode: "dp", cycles: 3 },
  { opcode: 0xa7, mnemonic: "LDA", mode: "dpIndLong", cycles: 6 },
  { opcode: 0xa8, mnemonic: "TAY", mode: "imp", cycles: 2 },
  { opcode: 0xa9, mnemonic: "LDA", mode: "immM", cycles: 2 },
  { opcode: 0xaa, mnemonic: "TAX", mode: "imp", cycles: 2 },
  { opcode: 0xab, mnemonic: "PLB", mode: "imp", cycles: 4 },
  { opcode: 0xac, mnemonic: "LDY", mode: "abs", cycles: 4 },
  { opcode: 0xad, mnemonic: "LDA", mode: "abs", cycles: 4 },
  { opcode: 0xae, mnemonic: "LDX", mode: "abs", cycles: 4 },
  { opcode: 0xaf, mnemonic: "LDA", mode: "long", cycles: 5 },
  { opcode: 0xb0, mnemonic: "BCS", mode: "rel", cycles: 2 },
  { opcode: 0xb1, mnemonic: "LDA", mode: "dpIndY", cycles: 5 },
  { opcode: 0xb2, mnemonic: "LDA", mode: "dpInd", cycles: 5 },
  { opcode: 0xb3, mnemonic: "LDA", mode: "srIndY", cycles: 7 },
  { opcode: 0xb4, mnemonic: "LDY", mode: "dpx", cycles: 4 },
  { opcode: 0xb5, mnemonic: "LDA", mode: "dpx", cycles: 4 },
  { opcode: 0xb6, mnemonic: "LDX", mode: "dpy", cycles: 4 },
  { opcode: 0xb7, mnemonic: "LDA", mode: "dpIndLongY", cycles: 6 },
  { opcode: 0xb8, mnemonic: "CLV", mode: "imp", cycles: 2 },
  { opcode: 0xb9, mnemonic: "LDA", mode: "absy", cycles: 4 },
  { opcode: 0xba, mnemonic: "TSX", mode: "imp", cycles: 2 },
  { opcode: 0xbb, mnemonic: "TYX", mode: "imp", cycles: 2 },
  { opcode: 0xbc, mnemonic: "LDY", mode: "absx", cycles: 4 },
  { opcode: 0xbd, mnemonic: "LDA", mode: "absx", cycles: 4 },
  { opcode: 0xbe, mnemonic: "LDX", mode: "absy", cycles: 4 },
  { opcode: 0xbf, mnemonic: "LDA", mode: "longx", cycles: 5 },
  { opcode: 0xc0, mnemonic: "CPY", mode: "immX", cycles: 2 },
  { opcode: 0xc1, mnemonic: "CMP", mode: "dpIndX", cycles: 6 },
  { opcode: 0xc2, mnemonic: "REP", mode: "imm8", cycles: 3 },
  { opcode: 0xc3, mnemonic: "CMP", mode: "sr", cycles: 4 },
  { opcode: 0xc4, mnemonic: "CPY", mode: "dp", cycles: 3 },
  { opcode: 0xc5, mnemonic: "CMP", mode: "dp", cycles: 3 },
  { opcode: 0xc6, mnemonic: "DEC", mode: "dp", cycles: 5 },
  { opcode: 0xc7, mnemonic: "CMP", mode: "dpIndLong", cycles: 6 },
  { opcode: 0xc8, mnemonic: "INY", mode: "imp", cycles: 2 },
  { opcode: 0xc9, mnemonic: "CMP", mode: "immM", cycles: 2 },
  { opcode: 0xca, mnemonic: "DEX", mode: "imp", cycles: 2 },
  { opcode: 0xcb, mnemonic: "WAI", mode: "imp", cycles: 3 },
  { opcode: 0xcc, mnemonic: "CPY", mode: "abs", cycles: 4 },
  { opcode: 0xcd, mnemonic: "CMP", mode: "abs", cycles: 4 },
  { opcode: 0xce, mnemonic: "DEC", mode: "abs", cycles: 6 },
  { opcode: 0xcf, mnemonic: "CMP", mode: "long", cycles: 5 },
  { opcode: 0xd0, mnemonic: "BNE", mode: "rel", cycles: 2 },
  { opcode: 0xd1, mnemonic: "CMP", mode: "dpIndY", cycles: 5 },
  { opcode: 0xd2, mnemonic: "CMP", mode: "dpInd", cycles: 5 },
  { opcode: 0xd3, mnemonic: "CMP", mode: "srIndY", cycles: 7 },
  { opcode: 0xd4, mnemonic: "PEI", mode: "dp", cycles: 6 },
  { opcode: 0xd5, mnemonic: "CMP", mode: "dpx", cycles: 4 },
  { opcode: 0xd6, mnemonic: "DEC", mode: "dpx", cycles: 6 },
  { opcode: 0xd7, mnemonic: "CMP", mode: "dpIndLongY", cycles: 6 },
  { opcode: 0xd8, mnemonic: "CLD", mode: "imp", cycles: 2 },
  { opcode: 0xd9, mnemonic: "CMP", mode: "absy", cycles: 4 },
  { opcode: 0xda, mnemonic: "PHX", mode: "imp", cycles: 3 },
  { opcode: 0xdb, mnemonic: "STP", mode: "imp", cycles: 3 },
  { opcode: 0xdc, mnemonic: "JMP", mode: "longInd", cycles: 6 },
  { opcode: 0xdd, mnemonic: "CMP", mode: "absx", cycles: 4 },
  { opcode: 0xde, mnemonic: "DEC", mode: "absx", cycles: 7 },
  { opcode: 0xdf, mnemonic: "CMP", mode: "longx", cycles: 5 },
  { opcode: 0xe0, mnemonic: "CPX", mode: "immX", cycles: 2 },
  { opcode: 0xe1, mnemonic: "SBC", mode: "dpIndX", cycles: 6 },
  { opcode: 0xe2, mnemonic: "SEP", mode: "imm8", cycles: 3 },
  { opcode: 0xe3, mnemonic: "SBC", mode: "sr", cycles: 4 },
  { opcode: 0xe4, mnemonic: "CPX", mode: "dp", cycles: 3 },
  { opcode: 0xe5, mnemonic: "SBC", mode: "dp", cycles: 3 },
  { opcode: 0xe6, mnemonic: "INC", mode: "dp", cycles: 5 },
  { opcode: 0xe7, mnemonic: "SBC", mode: "dpIndLong", cycles: 6 },
  { opcode: 0xe8, mnemonic: "INX", mode: "imp", cycles: 2 },
  { opcode: 0xe9, mnemonic: "SBC", mode: "immM", cycles: 2 },
  { opcode: 0xea, mnemonic: "NOP", mode: "imp", cycles: 2 },
  { opcode: 0xeb, mnemonic: "XBA", mode: "imp", cycles: 3 },
  { opcode: 0xec, mnemonic: "CPX", mode: "abs", cycles: 4 },
  { opcode: 0xed, mnemonic: "SBC", mode: "abs", cycles: 4 },
  { opcode: 0xee, mnemonic: "INC", mode: "abs", cycles: 6 },
  { opcode: 0xef, mnemonic: "SBC", mode: "long", cycles: 5 },
  { opcode: 0xf0, mnemonic: "BEQ", mode: "rel", cycles: 2 },
  { opcode: 0xf1, mnemonic: "SBC", mode: "dpIndY", cycles: 5 },
  { opcode: 0xf2, mnemonic: "SBC", mode: "dpInd", cycles: 5 },
  { opcode: 0xf3, mnemonic: "SBC", mode: "srIndY", cycles: 7 },
  { opcode: 0xf4, mnemonic: "PEA", mode: "imm16", cycles: 5 },
  { opcode: 0xf5, mnemonic: "SBC", mode: "dpx", cycles: 4 },
  { opcode: 0xf6, mnemonic: "INC", mode: "dpx", cycles: 6 },
  { opcode: 0xf7, mnemonic: "SBC", mode: "dpIndLongY", cycles: 6 },
  { opcode: 0xf8, mnemonic: "SED", mode: "imp", cycles: 2 },
  { opcode: 0xf9, mnemonic: "SBC", mode: "absy", cycles: 4 },
  { opcode: 0xfa, mnemonic: "PLX", mode: "imp", cycles: 4 },
  { opcode: 0xfb, mnemonic: "XCE", mode: "imp", cycles: 2 },
  { opcode: 0xfc, mnemonic: "JSR", mode: "absIndX", cycles: 8 },
  { opcode: 0xfd, mnemonic: "SBC", mode: "absx", cycles: 4 },
  { opcode: 0xfe, mnemonic: "INC", mode: "absx", cycles: 7 },
  { opcode: 0xff, mnemonic: "SBC", mode: "longx", cycles: 5 },
]);
export const OPCODE_BY_MNEMONIC = (() => {
  const map = new Map();
  for (const entry of OPCODES) {
    if (!map.has(entry.mnemonic)) map.set(entry.mnemonic, []);
    map.get(entry.mnemonic).push(entry);
  }
  return map;
})();
export const MNEMONICS = Object.freeze([...OPCODE_BY_MNEMONIC.keys()].sort());
export function opcodeInfo(opcode) {
  return OPCODES[opcode & 0xff];
}
export function findOpcode(mnemonic, mode) {
  const list = OPCODE_BY_MNEMONIC.get(String(mnemonic).toUpperCase()) ?? [];
  return list.find((entry) => entry.mode === mode) ?? null;
}
export function isBranchMnemonic(mnemonic) {
  return ["BPL", "BMI", "BVC", "BVS", "BCC", "BCS", "BNE", "BEQ", "BRA", "BRL"].includes(mnemonic);
}
export function isStoreMnemonic(mnemonic) {
  return ["STA", "STX", "STY", "STZ"].includes(mnemonic);
}
export function isReadModifyWrite(mnemonic) {
  return ["ASL", "LSR", "ROL", "ROR", "INC", "DEC", "TSB", "TRB"].includes(mnemonic);
}
export function formatOperand(entry, operandBytes, pc = 0, flags = {}) {
  const mode = entry.mode;
  const b0 = operandBytes[0] ?? 0;
  const b1 = operandBytes[1] ?? 0;
  const b2 = operandBytes[2] ?? 0;
  const word = b0 | (b1 << 8);
  const long = word | (b2 << 16);
  switch (mode) {
    case "imp": return "";
    case "acc": return "A";
    case "imm8": return `#$${hex(b0)}`;
    case "imm16": return `#$${hex(word, 4)}`;
    case "immM": return flags.m ? `#$${hex(b0)}` : `#$${hex(word, 4)}`;
    case "immX": return flags.x ? `#$${hex(b0)}` : `#$${hex(word, 4)}`;
    case "dp": return `$${hex(b0)}`;
    case "dpx": return `$${hex(b0)},X`;
    case "dpy": return `$${hex(b0)},Y`;
    case "dpInd": return `($${hex(b0)})`;
    case "dpIndX": return `($${hex(b0)},X)`;
    case "dpIndY": return `($${hex(b0)}),Y`;
    case "dpIndLong": return `[$${hex(b0)}]`;
    case "dpIndLongY": return `[$${hex(b0)}],Y`;
    case "sr": return `$${hex(b0)},S`;
    case "srIndY": return `($${hex(b0)},S),Y`;
    case "abs": return `$${hex(word, 4)}`;
    case "absx": return `$${hex(word, 4)},X`;
    case "absy": return `$${hex(word, 4)},Y`;
    case "absInd": return `($${hex(word, 4)})`;
    case "absIndX": return `($${hex(word, 4)},X)`;
    case "longInd": return `[$${hex(word, 4)}]`;
    case "long": return `$${hex(long, 6)}`;
    case "longx": return `$${hex(long, 6)},X`;
    case "rel": return `$${hex((pc + 2 + s8(b0)) & 0xffff, 4)}`;
    case "relLong": return `$${hex((pc + 3 + s16(word)) & 0xffff, 4)}`;
    case "block": return `$${hex(b0)},$${hex(b1)}`;
    default: return `$${hex(b0)}`;
  }
}
export function disassembleOne(bytes, offset = 0, pc = 0, flags = {}) {
  if (offset >= bytes.length) throw new RangeError("disassemble offset past end");
  const entry = opcodeInfo(bytes[offset]);
  const size = instructionSize(entry, flags);
  const operandBytes = [];
  for (let i = 1; i < size; i++) operandBytes.push(bytes[offset + i] ?? 0);
  const operandText = formatOperand(entry, operandBytes, pc, flags);
  const raw = [];
  for (let i = 0; i < size; i++) raw.push(hex(bytes[offset + i] ?? 0));
  return {
    address: pc,
    opcode: entry.opcode,
    mnemonic: entry.mnemonic,
    mode: entry.mode,
    cycles: entry.cycles,
    size,
    bytes: raw,
    operand: operandText,
    text: operandText ? `${entry.mnemonic} ${operandText}` : entry.mnemonic,
  };
}
export function disassemble(bytes, options = {}) {
  const startPc = options.pc ?? 0x8000;
  const flags = options.flags ?? { m: true, x: true };
  const limit = options.limit ?? Infinity;
  const out = [];
  let offset = options.offset ?? 0;
  let pc = startPc;
  while (offset < bytes.length && out.length < limit) {
    const decoded = disassembleOne(bytes, offset, pc, flags);
    out.push(decoded);
    offset += decoded.size;
    pc = (pc + decoded.size) & 0xffff;
    if (decoded.mnemonic === "REP" && (bytes[offset - decoded.size + 1] & 0x20)) flags.m = false;
    if (decoded.mnemonic === "SEP" && (bytes[offset - decoded.size + 1] & 0x20)) flags.m = true;
    if (decoded.mnemonic === "REP" && (bytes[offset - decoded.size + 1] & 0x10)) flags.x = false;
    if (decoded.mnemonic === "SEP" && (bytes[offset - decoded.size + 1] & 0x10)) flags.x = true;
  }
  return out;
}
