export const CPU_CLOCK_HZ = 4194304;
export const FRAME_CYCLES = 70224;
export const SCREEN_WIDTH = 160;
export const SCREEN_HEIGHT = 144;
export const TILE_SIZE = 8;
export const TILE_BYTES = 16;
export const TILEMAP_WIDTH = 32;
export const TILEMAP_HEIGHT = 32;
export const MAX_SPRITES = 40;
export const SPRITES_PER_LINE = 10;
export const OAM_BYTES = MAX_SPRITES * 4;
export const VRAM_BANK_BYTES = 8192;
export const VRAM_BANKS = 2;
export const WRAM_BANK_BYTES = 4096;
export const WRAM_BANKS = 8;
export const HRAM_BYTES = 127;
export const ROM_BANK_BYTES = 16384;
export const RAM_BANK_BYTES = 8192;
export const AUDIO_SAMPLE_RATE = 44100;
export const DOTS_PER_LINE = 456;
export const LINES_PER_FRAME = 154;
export const FLAG_Z = 0x80;
export const FLAG_N = 0x40;
export const FLAG_H = 0x20;
export const FLAG_C = 0x10;
export const REG_B = 0;
export const REG_C = 1;
export const REG_D = 2;
export const REG_E = 3;
export const REG_H = 4;
export const REG_L = 5;
export const REG_HL_IND = 6;
export const REG_A = 7;
export const REG_NAMES = ["B", "C", "D", "E", "H", "L", "(HL)", "A"];
export const PAIR_NAMES = ["BC", "DE", "HL", "SP"];
export const STACK_PAIR_NAMES = ["BC", "DE", "HL", "AF"];
export const CONDITION_NAMES = ["NZ", "Z", "NC", "C"];
export const ALU_NAMES = ["ADD", "ADC", "SUB", "SBC", "AND", "XOR", "OR", "CP"];
export const CB_NAMES = ["RLC", "RRC", "RL", "RR", "SLA", "SRA", "SWAP", "SRL"];
export const INT_VBLANK = 0;
export const INT_STAT = 1;
export const INT_TIMER = 2;
export const INT_SERIAL = 3;
export const INT_JOYPAD = 4;
export const INTERRUPT_NAMES = ["VBLANK", "STAT", "TIMER", "SERIAL", "JOYPAD"];
export const INTERRUPT_VECTORS = [0x40, 0x48, 0x50, 0x58, 0x60];
export const BUTTON_RIGHT = 0;
export const BUTTON_LEFT = 1;
export const BUTTON_UP = 2;
export const BUTTON_DOWN = 3;
export const BUTTON_A = 4;
export const BUTTON_B = 5;
export const BUTTON_SELECT = 6;
export const BUTTON_START = 7;
export const BUTTON_NAMES = ["RIGHT", "LEFT", "UP", "DOWN", "A", "B", "SELECT", "START"];
export const ADDR_ROM0 = 0x0000;
export const ADDR_ROMX = 0x4000;
export const ADDR_VRAM = 0x8000;
export const ADDR_SRAM = 0xa000;
export const ADDR_WRAM0 = 0xc000;
export const ADDR_WRAMX = 0xd000;
export const ADDR_ECHO = 0xe000;
export const ADDR_OAM = 0xfe00;
export const ADDR_UNUSABLE = 0xfea0;
export const ADDR_IO = 0xff00;
export const ADDR_HRAM = 0xff80;
export const ADDR_IE = 0xffff;
export const IO_JOYPAD = 0xff00;
export const IO_SB = 0xff01;
export const IO_SC = 0xff02;
export const IO_DIV = 0xff04;
export const IO_TIMA = 0xff05;
export const IO_TMA = 0xff06;
export const IO_TAC = 0xff07;
export const IO_IF = 0xff0f;
export const IO_NR10 = 0xff10;
export const IO_NR52 = 0xff26;
export const IO_WAVE_RAM = 0xff30;
export const IO_LCDC = 0xff40;
export const IO_STAT = 0xff41;
export const IO_SCY = 0xff42;
export const IO_SCX = 0xff43;
export const IO_LY = 0xff44;
export const IO_LYC = 0xff45;
export const IO_DMA = 0xff46;
export const IO_BGP = 0xff47;
export const IO_OBP0 = 0xff48;
export const IO_OBP1 = 0xff49;
export const IO_WY = 0xff4a;
export const IO_WX = 0xff4b;
export const IO_KEY1 = 0xff4d;
export const IO_VBK = 0xff4f;
export const IO_BOOT_DISABLE = 0xff50;
export const IO_HDMA1 = 0xff51;
export const IO_HDMA2 = 0xff52;
export const IO_HDMA3 = 0xff53;
export const IO_HDMA4 = 0xff54;
export const IO_HDMA5 = 0xff55;
export const IO_BCPS = 0xff68;
export const IO_BCPD = 0xff69;
export const IO_OCPS = 0xff6a;
export const IO_OCPD = 0xff6b;
export const IO_SVBK = 0xff70;
export const LCDC_BG_ENABLE = 0x01;
export const LCDC_SPRITE_ENABLE = 0x02;
export const LCDC_SPRITE_8X16 = 0x04;
export const LCDC_BG_MAP = 0x08;
export const LCDC_TILE_DATA = 0x10;
export const LCDC_WINDOW_ENABLE = 0x20;
export const LCDC_WINDOW_MAP = 0x40;
export const LCDC_DISPLAY_ENABLE = 0x80;
export const MODE_HBLANK = 0;
export const MODE_VBLANK = 1;
export const MODE_OAM_SCAN = 2;
export const MODE_DRAWING = 3;
export const CART_MAGIC = [0x50, 0x41, 0x57, 0x48, 0x48, 0x32, 0x21, 0x00];
export const SAVESTATE_MAGIC = "HH2S";
export const SAVESTATE_VERSION = 3;
export const DEFAULT_SHADES = [0xe8f8d8, 0xa8c888, 0x508050, 0x183018];
export class HH2Error extends Error {
  constructor(message, code = "HH2_ERROR") {
    super(message);
    this.name = "HH2Error";
    this.code = code;
  }
}
export function clamp(value, min, max) {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}
export function toByte(value) {
  return value & 0xff;
}
export function toWord(value) {
  return value & 0xffff;
}
export function signExtend8(value) {
  const byte = value & 0xff;
  return byte & 0x80 ? byte - 0x100 : byte;
}
export function signExtend(value, bits) {
  const mask = (1 << bits) - 1;
  const masked = value & mask;
  const signBit = 1 << (bits - 1);
  return masked & signBit ? masked - (1 << bits) : masked;
}
export function hex(value, width = 2) {
  return (value >>> 0).toString(16).toUpperCase().padStart(width, "0");
}
export function hexByte(value) {
  return "$" + hex(value & 0xff, 2);
}
export function hexWord(value) {
  return "$" + hex(value & 0xffff, 4);
}
export function rotateLeft8(value, carryIn = 0) {
  const byte = value & 0xff;
  const carryOut = (byte >> 7) & 1;
  const result = ((byte << 1) | (carryIn & 1)) & 0xff;
  return { result, carryOut };
}
export function rotateRight8(value, carryIn = 0) {
  const byte = value & 0xff;
  const carryOut = byte & 1;
  const result = ((byte >> 1) | ((carryIn & 1) << 7)) & 0xff;
  return { result, carryOut };
}
export function bitTest(value, bit) {
  return (value >> bit) & 1;
}
export function bitSet(value, bit) {
  return (value | (1 << bit)) & 0xff;
}
export function bitClear(value, bit) {
  return (value & ~(1 << bit)) & 0xff;
}
export function parity8(value) {
  let byte = value & 0xff;
  byte ^= byte >> 4;
  byte ^= byte >> 2;
  byte ^= byte >> 1;
  return byte & 1;
}
export function popcount(value) {
  let count = 0;
  let rest = value >>> 0;
  while (rest !== 0) {
    rest &= rest - 1;
    count += 1;
  }
  return count;
}
export function fnv1a(bytes, seed = 0x811c9dc5) {
  let hash = seed >>> 0;
  for (let i = 0; i < bytes.length; i += 1) {
    hash ^= bytes[i] & 0xff;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}
const CRC32_TABLE = buildCrc32Table();
function buildCrc32Table() {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let crc = n;
    for (let k = 0; k < 8; k += 1) {
      crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
    }
    table[n] = crc >>> 0;
  }
  return table;
}
export function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
export function rgb555ToRgb888(value) {
  const red5 = value & 0x1f;
  const green5 = (value >> 5) & 0x1f;
  const blue5 = (value >> 10) & 0x1f;
  const red = (red5 << 3) | (red5 >> 2);
  const green = (green5 << 3) | (green5 >> 2);
  const blue = (blue5 << 3) | (blue5 >> 2);
  return (red << 16) | (green << 8) | blue;
}
export function rgb888ToRgb555(rgb) {
  const red = ((rgb >> 16) & 0xff) >> 3;
  const green = ((rgb >> 8) & 0xff) >> 3;
  const blue = (rgb & 0xff) >> 3;
  return red | (green << 5) | (blue << 10);
}
export function bytesToHex(bytes, separator = " ") {
  const parts = [];
  for (let i = 0; i < bytes.length; i += 1) {
    parts.push(hex(bytes[i], 2));
  }
  return parts.join(separator);
}
export function hexToBytes(text) {
  const cleaned = String(text).replace(/[^0-9a-fA-F]/g, "");
  if (cleaned.length % 2 !== 0) {
    throw new HH2Error("hex string must contain an even number of digits", "BAD_HEX");
  }
  const out = new Uint8Array(cleaned.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(cleaned.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}
export function encodeAscii(text, length) {
  const out = new Uint8Array(length);
  const limit = Math.min(text.length, length);
  for (let i = 0; i < limit; i += 1) {
    const code = text.charCodeAt(i);
    out[i] = code >= 32 && code < 127 ? code : 0x3f;
  }
  return out;
}
export function decodeAscii(bytes) {
  let text = "";
  for (let i = 0; i < bytes.length; i += 1) {
    const code = bytes[i];
    if (code === 0) break;
    text += code >= 32 && code < 127 ? String.fromCharCode(code) : ".";
  }
  return text;
}
export function isPowerOfTwo(value) {
  return value > 0 && (value & (value - 1)) === 0;
}
export function nextPowerOfTwo(value) {
  let result = 1;
  while (result < value) result <<= 1;
  return result;
}
export function wrapIndex(index, length) {
  if (length <= 0) throw new HH2Error("cannot wrap into an empty range", "BAD_RANGE");
  return ((index % length) + length) % length;
}
