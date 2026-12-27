export const MACHINE_NAME = "PawMicro-16";
export const MACHINE_VERSION = 1;
export const CPU_HZ = 4194304;
export const FRAME_HZ = 60;
export const CYCLES_PER_FRAME = Math.floor(CPU_HZ / FRAME_HZ);
export const SCREEN_W = 160;
export const SCREEN_H = 144;
export const TILE_W = 8;
export const TILE_H = 8;
export const TILES_X = SCREEN_W / TILE_W;
export const TILES_Y = SCREEN_H / TILE_H;
export const MAX_SPRITES = 64;
export const SPRITES_PER_LINE = 12;
export const PALETTE_SIZE = 16;
export const RAM_SIZE = 0x8000;
export const ROM_BANK_SIZE = 0x4000;
export const RAM_BANK_SIZE = 0x2000;
export const VRAM_SIZE = 0x4000;
export const WRAM_BASE = 0x8000;
export const VRAM_BASE = 0xa000;
export const OAM_BASE = 0xc000;
export const IO_BASE = 0xd000;
export const IO_SIZE = 0x0100;
export const STACK_TOP = 0xfffe;
export const RESET_PC = 0x0000;
export const IRQ_VBLANK = 0;
export const IRQ_TIMER = 1;
export const IRQ_KEY = 2;
export const IRQ_SERIAL = 3;
export const IRQ_AUDIO = 4;
export const IRQ_DMA = 5;
export const IRQ_COUNT = 6;
export const IRQ_VECTORS = [0x0040, 0x0048, 0x0050, 0x0058, 0x0060, 0x0068];
export const FLAG_Z = 0x80;
export const FLAG_N = 0x40;
export const FLAG_H = 0x20;
export const FLAG_C = 0x10;
export const REG8_NAMES = ["A", "B", "C", "D", "E", "H", "L", "M"];
export const REG8_CODE = { A: 0, B: 1, C: 2, D: 3, E: 4, H: 5, L: 6, M: 7 };
export const PAIR_NAMES = ["BC", "DE", "HL", "AF", "SP", "IX", "IY"];
export const PAIR_CODE = { BC: 0, DE: 1, HL: 2, AF: 3, SP: 4, IX: 5, IY: 6 };
export const COND_NAMES = ["NZ", "Z", "NC", "C"];
export const IO = {
  JOYPAD: 0x00,
  KEY_DATA: 0x01,
  KEY_STATUS: 0x02,
  TIMER_DIV: 0x04,
  TIMER_COUNT: 0x05,
  TIMER_MODULO: 0x06,
  TIMER_CTRL: 0x07,
  IRQ_FLAG: 0x0f,
  IRQ_ENABLE: 0x10,
  LCD_CTRL: 0x20,
  LCD_STATUS: 0x21,
  SCROLL_X: 0x22,
  SCROLL_Y: 0x23,
  SCANLINE: 0x24,
  SCANLINE_CMP: 0x25,
  BG_PALETTE: 0x26,
  SPRITE_PALETTE: 0x27,
  WINDOW_X: 0x28,
  WINDOW_Y: 0x29,
  DMA_SRC_HI: 0x2a,
  DMA_CTRL: 0x2b,
  BANK_ROM: 0x30,
  BANK_RAM: 0x31,
  BANK_VRAM: 0x32,
  AUDIO_CTRL: 0x40,
  CH0_FREQ_LO: 0x41,
  CH0_FREQ_HI: 0x42,
  CH0_DUTY_VOL: 0x43,
  CH0_ENV: 0x44,
  CH1_FREQ_LO: 0x45,
  CH1_FREQ_HI: 0x46,
  CH1_DUTY_VOL: 0x47,
  CH1_ENV: 0x48,
  CH2_FREQ_LO: 0x49,
  CH2_FREQ_HI: 0x4a,
  CH2_DUTY_VOL: 0x4b,
  CH2_ENV: 0x4c,
  NOISE_CTRL: 0x4d,
  NOISE_ENV: 0x4e,
  BEEPER: 0x4f,
  SERIAL_DATA: 0x50,
  SERIAL_CTRL: 0x51,
  RANDOM: 0x52,
  CART_CTRL: 0x60,
  DISK_SECTOR_LO: 0x61,
  DISK_SECTOR_HI: 0x62,
  DISK_CTRL: 0x63,
  DISK_STATUS: 0x64,
};
export const IO_NAMES = Object.fromEntries(
  Object.entries(IO).map(([name, offset]) => [offset, name]),
);
export const LCD_BG_ENABLE = 0x01;
export const LCD_SPRITE_ENABLE = 0x02;
export const LCD_WINDOW_ENABLE = 0x04;
export const LCD_TILEMAP_SELECT = 0x08;
export const LCD_TILEDATA_SELECT = 0x10;
export const LCD_SPRITE_8X16 = 0x20;
export const LCD_DISPLAY_ENABLE = 0x80;
export const JOY_RIGHT = 0x01;
export const JOY_LEFT = 0x02;
export const JOY_UP = 0x04;
export const JOY_DOWN = 0x08;
export const JOY_A = 0x10;
export const JOY_B = 0x20;
export const JOY_SELECT = 0x40;
export const JOY_START = 0x80;
export const JOY_NAMES = [
  [JOY_RIGHT, "right"],
  [JOY_LEFT, "left"],
  [JOY_UP, "up"],
  [JOY_DOWN, "down"],
  [JOY_A, "a"],
  [JOY_B, "b"],
  [JOY_SELECT, "select"],
  [JOY_START, "start"],
];
export const PALETTE_RGB = [
  [0x0f, 0x12, 0x2a],
  [0x27, 0x3a, 0x6b],
  [0x3d, 0x6e, 0xa8],
  [0x7f, 0xc8, 0xe8],
  [0x1d, 0x5c, 0x3a],
  [0x35, 0xa8, 0x5c],
  [0x9b, 0xe8, 0x7a],
  [0xf4, 0xf1, 0xd6],
  [0x6b, 0x27, 0x3a],
  [0xc8, 0x3d, 0x5c],
  [0xff, 0x7a, 0x9b],
  [0xff, 0xc2, 0xd6],
  [0x5c, 0x3a, 0x1d],
  [0xa8, 0x6e, 0x35],
  [0xe8, 0xb8, 0x4a],
  [0xff, 0xff, 0xff],
];
export const PALETTE_NAMES = [
  "ink", "deep-blue", "sky-blue", "pale-sky",
  "forest", "leaf", "sprout", "cream",
  "wine", "rose-red", "pink", "blossom",
  "bark", "amber-brown", "honey", "white",
];
export const NOTE_NAMES = [
  "C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B",
];
export function noteFrequency(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}
export function noteName(midi) {
  const name = NOTE_NAMES[((midi % 12) + 12) % 12];
  const octave = Math.floor(midi / 12) - 1;
  return `${name}${octave}`;
}
const OP_DEFS = [
  ["NOP", "", 4], ["HALT", "", 4], ["EI", "", 4], ["DI", "", 4],
  ["RET", "", 16], ["RETI", "", 16], ["LD_R_N8", "r,n8", 8],
  ["LD_R_R", "r,r", 4], ["LD_R_ADDR", "r,addr", 16],
  ["LD_ADDR_R", "addr,r", 16], ["LD_RR_N16", "rr,n16", 12],
  ["LD_R_HL", "r,hl", 8], ["LD_HL_R", "hl,r", 8],
  ["LD_R_HLI", "r,hli", 8], ["LD_HLI_R", "hli,r", 8],
  ["LD_R_HLD", "r,hld", 8], ["LD_HLD_R", "hld,r", 8],
  ["LD_SP_HL", "", 8], ["LD_ADDR_SP", "addr", 20],
  ["LD_HL_ADDR", "addr", 16], ["LD_ADDR_HL", "addr", 16],
  ["ADD_R", "r", 4], ["ADD_N8", "n8", 8], ["ADC_R", "r", 4],
  ["ADC_N8", "n8", 8], ["SUB_R", "r", 4], ["SUB_N8", "n8", 8],
  ["SBC_R", "r", 4], ["SBC_N8", "n8", 8], ["AND_R", "r", 4],
  ["AND_N8", "n8", 8], ["XOR_R", "r", 4], ["XOR_N8", "n8", 8],
  ["OR_R", "r", 4], ["OR_N8", "n8", 8], ["CP_R", "r", 4],
  ["CP_N8", "n8", 8], ["INC_R", "r", 4], ["DEC_R", "r", 4],
  ["INC_RR", "rr", 8], ["DEC_RR", "rr", 8],
  ["ADD_HL_RR", "rr", 8], ["ADD_SP_E8", "e8", 16],
  ["JP_ADDR", "addr", 16], ["JP_NZ", "addr", 12], ["JP_Z", "addr", 12],
  ["JP_NC", "addr", 12], ["JP_C", "addr", 12], ["JP_HL", "", 4],
  ["JR_REL", "rel", 12], ["JR_NZ", "rel", 8], ["JR_Z", "rel", 8],
  ["JR_NC", "rel", 8], ["JR_C", "rel", 8],
  ["CALL_ADDR", "addr", 24], ["CALL_NZ", "addr", 12],
  ["CALL_Z", "addr", 12], ["CALL_NC", "addr", 12],
  ["CALL_C", "addr", 12], ["RET_NZ", "", 8], ["RET_Z", "", 8],
  ["RET_NC", "", 8], ["RET_C", "", 8],
  ["PUSH_RR", "rr", 16], ["POP_RR", "rr", 12], ["RST", "n8", 16],
  ["SLA_R", "r", 8], ["SRA_R", "r", 8], ["SRL_R", "r", 8],
  ["ROL_R", "r", 8], ["ROR_R", "r", 8], ["SWAP_R", "r", 8],
  ["BIT_R", "bit,r", 8], ["RES_R", "bit,r", 8], ["SET_R", "bit,r", 8],
  ["RLCA", "", 4], ["RRCA", "", 4], ["RLA", "", 4], ["RRA", "", 4],
  ["CPL", "", 4], ["SCF", "", 4], ["CCF", "", 4], ["DAA", "", 4],
  ["EX_DE_HL", "", 4], ["IN_A_PORT", "port", 12],
  ["OUT_PORT_A", "port", 12], ["LD_A_IO", "n8", 12],
  ["LD_IO_A", "n8", 12], ["STOP", "", 4], ["PREFIX", "", 4],
  ["MUL_R", "r", 12], ["DIV_R", "r", 16], ["MOD_R", "r", 16],
  ["NEG", "", 4], ["LD_HL_SP_E8", "e8", 12],
  ["PUSH_ALL", "", 32], ["POP_ALL", "", 32],
  ["LD_R_IXD", "r,d8", 16], ["LD_IXD_R", "d8,r", 16],
  ["LD_R_IYD", "r,d8", 16], ["LD_IYD_R", "d8,r", 16],
  ["INC_ADDR", "addr", 16], ["DEC_ADDR", "addr", 16],
  ["LD_ADDR_N8", "addr,n8", 20], ["DJNZ", "rel", 12],
  ["LOOP_C", "rel", 12], ["SWAP_RR", "", 8], ["SEX_A", "", 4],
  ["LD_A_RND", "", 8], ["WAIT_VBLANK", "", 4],
  ["LD_R_DE", "r,de", 8], ["LD_DE_R", "de,r", 8],
  ["LD_R_BC", "r,bc", 8], ["LD_BC_R", "bc,r", 8],
];
export const OPCODES = OP_DEFS.map(([mnemonic, operands, cycles], code) => ({
  code,
  mnemonic,
  operands,
  cycles,
  size: operandSize(operands),
}));
export function operandSize(operands) {
  if (operands === "") return 1;
  const parts = operands.split(",");
  let size = 1;
  for (const part of parts) {
    if (part === "n16" || part === "addr") size += 2;
    else if (part === "hl" || part === "hli" || part === "hld") size += 0;
    else size += 1;
  }
  if (operands === "r,r") size = 2;
  if (operands === "bit,r") size = 2;
  if (operands === "r,hl" || operands === "hl,r") size = 2;
  if (operands === "r,hli" || operands === "hli,r") size = 2;
  if (operands === "r,hld" || operands === "hld,r") size = 2;
  if (["r,de","de,r","r,bc","bc,r"].includes(operands)) size = 2;
  return size;
}
export const OPCODE_BY_NAME = Object.fromEntries(
  OPCODES.map((op) => [op.mnemonic, op]),
);
export const OPCODE_BY_CODE = Object.fromEntries(
  OPCODES.map((op) => [op.code, op]),
);
export const CART_MAGIC = [0x50, 0x41, 0x57, 0x4d];
export const CART_HEADER_SIZE = 64;
export const DISK_MAGIC = [0x50, 0x41, 0x57, 0x44];
export const DISK_SECTOR_SIZE = 512;
export const DISK_SECTORS = 720;
export const SAVE_MAGIC = [0x50, 0x41, 0x57, 0x53];
export const SAVE_VERSION = 1;
export function ioAddress(offset) {
  return IO_BASE + (offset & 0xff);
}
export function isIoAddress(address) {
  return address >= IO_BASE && address < IO_BASE + IO_SIZE;
}
export function bankOffset(bank, bankSize) {
  return (bank >>> 0) * bankSize;
}
