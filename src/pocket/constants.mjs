// PawPocket PP-8: original pocket console specification constants.
// The machine is an original design: its own opcode encoding, memory map,
// 192x144 tile/sprite video, four-channel audio and cartridge mappers.

export const CLOCK_HZ = 4096000;
export const SCREEN_WIDTH = 192;
export const SCREEN_HEIGHT = 144;
export const DOTS_PER_LINE = 456;
export const LINES_PER_FRAME = 154;
export const DOTS_PER_FRAME = DOTS_PER_LINE * LINES_PER_FRAME;
export const TILE_SIZE = 8;
export const TILEMAP_WIDTH = 32;
export const TILEMAP_HEIGHT = 32;
export const MAX_SPRITES = 40;
export const SPRITES_PER_LINE = 10;
export const OAM_BYTES = MAX_SPRITES * 4;
export const VRAM_SIZE = 0x2000;
export const WRAM_SIZE = 0x2000;
export const HRAM_SIZE = 0x7f;
export const ROM_BANK_SIZE = 0x4000;
export const RAM_BANK_SIZE = 0x2000;
export const RESET_PC = 0x0200;
export const RESET_SP = 0xfffe;
export const HEADER_OFFSET = 0x0100;
export const HEADER_SIZE = 0x40;
export const CART_MAGIC = 'PAWPOCKT';

export const ADDR = Object.freeze({
  romFixedStart: 0x0000,
  romFixedEnd: 0x3fff,
  romBankStart: 0x4000,
  romBankEnd: 0x7fff,
  vramStart: 0x8000,
  vramEnd: 0x9fff,
  cartRamStart: 0xa000,
  cartRamEnd: 0xbfff,
  wramStart: 0xc000,
  wramEnd: 0xdfff,
  echoStart: 0xe000,
  echoEnd: 0xfdff,
  oamStart: 0xfe00,
  oamEnd: 0xfe9f,
  ioStart: 0xff00,
  ioEnd: 0xff7f,
  hramStart: 0xff80,
  hramEnd: 0xfffe,
  interruptEnable: 0xffff,
});

export const IO = Object.freeze({
  JOYP: 0xff00,
  SB: 0xff01,
  SC: 0xff02,
  DIV: 0xff04,
  TIMA: 0xff05,
  TMA: 0xff06,
  TAC: 0xff07,
  IF: 0xff0f,
  CH1_SWEEP: 0xff10,
  CH1_DUTY: 0xff11,
  CH1_ENV: 0xff12,
  CH1_FREQ_LO: 0xff13,
  CH1_FREQ_HI: 0xff14,
  CH2_DUTY: 0xff16,
  CH2_ENV: 0xff17,
  CH2_FREQ_LO: 0xff18,
  CH2_FREQ_HI: 0xff19,
  CH3_DAC: 0xff1a,
  CH3_LENGTH: 0xff1b,
  CH3_VOLUME: 0xff1c,
  CH3_FREQ_LO: 0xff1d,
  CH3_FREQ_HI: 0xff1e,
  CH4_LENGTH: 0xff20,
  CH4_ENV: 0xff21,
  CH4_POLY: 0xff22,
  CH4_CTRL: 0xff23,
  MASTER_VOLUME: 0xff24,
  PANNING: 0xff25,
  AUDIO_POWER: 0xff26,
  WAVE_RAM_START: 0xff30,
  WAVE_RAM_END: 0xff3f,
  LCDC: 0xff40,
  STAT: 0xff41,
  SCY: 0xff42,
  SCX: 0xff43,
  LY: 0xff44,
  LYC: 0xff45,
  DMA: 0xff46,
  BGP: 0xff47,
  OBP0: 0xff48,
  OBP1: 0xff49,
  WY: 0xff4a,
  WX: 0xff4b,
  HDMA_SRC_HI: 0xff51,
  HDMA_SRC_LO: 0xff52,
  HDMA_DST_HI: 0xff53,
  HDMA_DST_LO: 0xff54,
  HDMA_CTRL: 0xff55,
  BOOT_DISABLE: 0xff50,
});

export const INTERRUPT = Object.freeze({
  VBLANK: 0,
  STAT: 1,
  TIMER: 2,
  SERIAL: 3,
  JOYPAD: 4,
});

export const INTERRUPT_NAMES = Object.freeze([
  'vblank',
  'stat',
  'timer',
  'serial',
  'joypad',
]);

export const INTERRUPT_VECTORS = Object.freeze([
  0x0040,
  0x0048,
  0x0050,
  0x0058,
  0x0060,
]);

export const BUTTON = Object.freeze({
  RIGHT: 0,
  LEFT: 1,
  UP: 2,
  DOWN: 3,
  A: 4,
  B: 5,
  SELECT: 6,
  START: 7,
});

export const BUTTON_NAMES = Object.freeze([
  'right',
  'left',
  'up',
  'down',
  'a',
  'b',
  'select',
  'start',
]);

export const FLAG = Object.freeze({
  Z: 0x80,
  N: 0x40,
  H: 0x20,
  C: 0x10,
});

export const LCDC = Object.freeze({
  ENABLE: 0x80,
  WINDOW_MAP: 0x40,
  WINDOW_ENABLE: 0x20,
  TILE_DATA: 0x10,
  BG_MAP: 0x08,
  SPRITE_TALL: 0x04,
  SPRITES_ENABLE: 0x02,
  BG_ENABLE: 0x01,
});

export const MAPPER = Object.freeze({
  ROM_ONLY: 0,
  PAW1: 1,
  PAW2: 2,
  PAW3_RTC: 3,
});

export const MAPPER_NAMES = Object.freeze({
  0: 'rom-only',
  1: 'paw1',
  2: 'paw2',
  3: 'paw3-rtc',
});

export const ROM_SIZE_CODES = Object.freeze([
  0x8000,
  0x10000,
  0x20000,
  0x40000,
  0x80000,
  0x100000,
  0x200000,
  0x400000,
  0x800000,
]);

export const RAM_SIZE_CODES = Object.freeze([
  0,
  0x800,
  0x2000,
  0x8000,
  0x20000,
  0x10000,
]);

export const PALETTE_THEMES = Object.freeze({
  paw: Object.freeze([
    [248, 240, 216, 255],
    [192, 208, 160, 255],
    [96, 128, 96, 255],
    [32, 48, 48, 255],
  ]),
  mono: Object.freeze([
    [255, 255, 255, 255],
    [170, 170, 170, 255],
    [85, 85, 85, 255],
    [0, 0, 0, 255],
  ]),
  berry: Object.freeze([
    [255, 230, 240, 255],
    [240, 160, 200, 255],
    [160, 80, 140, 255],
    [64, 32, 80, 255],
  ]),
  night: Object.freeze([
    [180, 220, 255, 255],
    [90, 140, 210, 255],
    [40, 70, 140, 255],
    [10, 16, 48, 255],
  ]),
});

export function romSizeCodeFor(bytes) {
  for (let code = 0; code < ROM_SIZE_CODES.length; code += 1) {
    if (ROM_SIZE_CODES[code] >= bytes) return code;
  }
  throw new RangeError(`ROM of ${bytes} bytes exceeds PawPocket maximum`);
}

export function ramSizeCodeFor(bytes) {
  for (let code = 0; code < RAM_SIZE_CODES.length; code += 1) {
    if (RAM_SIZE_CODES[code] === bytes) return code;
  }
  throw new RangeError(`unsupported cartridge RAM size ${bytes}`);
}
