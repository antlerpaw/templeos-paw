// Cartridge image parsing, header construction and the three PawPocket
// memory mappers (paw1, paw2 and paw3 with a real-time clock).

import {
  CART_MAGIC,
  HEADER_OFFSET,
  HEADER_SIZE,
  MAPPER,
  MAPPER_NAMES,
  RAM_BANK_SIZE,
  RAM_SIZE_CODES,
  ROM_BANK_SIZE,
  ROM_SIZE_CODES,
  RESET_PC,
  ramSizeCodeFor,
  romSizeCodeFor,
} from './constants.mjs';
import { asciiBytes, crc32, readAscii } from './util.mjs';

export class CartridgeError extends Error {
  constructor(message) {
    super(message);
    this.name = 'CartridgeError';
  }
}

const PAW_LOGO = Object.freeze([
  0x18, 0x3c, 0x7e, 0xff, 0xff, 0x7e, 0x3c, 0x18,
  0x66, 0x99, 0x99, 0x66, 0x00, 0x3c, 0x7e, 0x00,
]);

export function headerChecksum(image) {
  let sum = 0;
  for (let i = 0; i < 0x1f; i += 1) {
    sum = (sum + image[HEADER_OFFSET + i]) & 0xff;
  }
  return (sum ^ 0x5a) & 0xff;
}

export function globalChecksum(image) {
  let sum = 0;
  for (let i = 0; i < image.length; i += 1) {
    if (i === HEADER_OFFSET + 0x3e || i === HEADER_OFFSET + 0x3f) continue;
    sum = (sum + image[i]) & 0xffff;
  }
  return sum;
}

export function writeHeader(image, options = {}) {
  const title = String(options.title ?? 'PAWPOCKET').slice(0, 16);
  const mapper = options.mapper ?? MAPPER.ROM_ONLY;
  const romSize = options.romSize ?? image.length;
  const ramSize = options.ramSize ?? 0;
  const entry = options.entry ?? RESET_PC;
  const flags =
    (options.battery ? 0x01 : 0) |
    (options.rtc || mapper === MAPPER.PAW3_RTC ? 0x02 : 0) |
    (options.color ? 0x04 : 0);
  for (let i = 0; i < CART_MAGIC.length; i += 1) {
    image[HEADER_OFFSET + i] = CART_MAGIC.charCodeAt(i);
  }
  image.set(asciiBytes(title.toUpperCase(), 16), HEADER_OFFSET + 0x08);
  image[HEADER_OFFSET + 0x18] = mapper;
  image[HEADER_OFFSET + 0x19] = romSizeCodeFor(romSize);
  image[HEADER_OFFSET + 0x1a] = ramSizeCodeFor(ramSize);
  image[HEADER_OFFSET + 0x1b] = flags;
  image[HEADER_OFFSET + 0x1c] = options.version ?? 1;
  image[HEADER_OFFSET + 0x1d] = entry & 0xff;
  image[HEADER_OFFSET + 0x1e] = (entry >> 8) & 0xff;
  image[HEADER_OFFSET + 0x1f] = headerChecksum(image);
  image.set(asciiBytes('ANTLER&PAW', 10), HEADER_OFFSET + 0x20);
  image.set(PAW_LOGO, HEADER_OFFSET + 0x2a);
  image[HEADER_OFFSET + 0x3a] = options.licensee ?? 0x50;
  image[HEADER_OFFSET + 0x3b] = 0;
  image[HEADER_OFFSET + 0x3c] = 0;
  image[HEADER_OFFSET + 0x3d] = 0;
  const global = globalChecksum(image);
  image[HEADER_OFFSET + 0x3e] = global & 0xff;
  image[HEADER_OFFSET + 0x3f] = (global >> 8) & 0xff;
  return image;
}

export function makeCartridgeImage(options = {}) {
  const code = options.code ?? new Uint8Array(0);
  const codeOffset = options.codeOffset ?? 0;
  const needed = Math.max(
    options.romSize ?? 0,
    codeOffset + code.length,
    HEADER_OFFSET + HEADER_SIZE,
  );
  const romSize = ROM_SIZE_CODES[romSizeCodeFor(needed)];
  const image = new Uint8Array(romSize).fill(options.fill ?? 0xfe);
  if (options.baseImage) {
    image.set(options.baseImage.subarray(0, romSize));
  }
  image.set(code, codeOffset);
  if (options.data) {
    for (const [offset, bytes] of options.data) {
      image.set(bytes, offset);
    }
  }
  writeHeader(image, { ...options, romSize });
  return image;
}

export function parseHeader(image, options = {}) {
  if (!image || image.length < HEADER_OFFSET + HEADER_SIZE) {
    throw new CartridgeError('cartridge image is too small for a header');
  }
  const magic = readAscii(image, HEADER_OFFSET, CART_MAGIC.length);
  if (magic !== CART_MAGIC) {
    throw new CartridgeError(`bad cartridge magic "${magic}"`);
  }
  const mapper = image[HEADER_OFFSET + 0x18];
  if (!(mapper in MAPPER_NAMES)) {
    throw new CartridgeError(`unknown mapper type ${mapper}`);
  }
  const romSizeCode = image[HEADER_OFFSET + 0x19];
  const ramSizeCode = image[HEADER_OFFSET + 0x1a];
  if (romSizeCode >= ROM_SIZE_CODES.length) {
    throw new CartridgeError(`invalid ROM size code ${romSizeCode}`);
  }
  if (ramSizeCode >= RAM_SIZE_CODES.length) {
    throw new CartridgeError(`invalid RAM size code ${ramSizeCode}`);
  }
  const flags = image[HEADER_OFFSET + 0x1b];
  const header = {
    title: readAscii(image, HEADER_OFFSET + 0x08, 16),
    mapper,
    mapperName: MAPPER_NAMES[mapper],
    romSize: ROM_SIZE_CODES[romSizeCode],
    romSizeCode,
    ramSize: RAM_SIZE_CODES[ramSizeCode],
    ramSizeCode,
    battery: (flags & 0x01) !== 0,
    rtc: (flags & 0x02) !== 0,
    color: (flags & 0x04) !== 0,
    version: image[HEADER_OFFSET + 0x1c],
    entry: image[HEADER_OFFSET + 0x1d] | (image[HEADER_OFFSET + 0x1e] << 8),
    headerChecksum: image[HEADER_OFFSET + 0x1f],
    manufacturer: readAscii(image, HEADER_OFFSET + 0x20, 10),
    globalChecksum:
      image[HEADER_OFFSET + 0x3e] | (image[HEADER_OFFSET + 0x3f] << 8),
  };
  if (options.strict !== false) {
    if (header.headerChecksum !== headerChecksum(image)) {
      throw new CartridgeError('header checksum mismatch');
    }
    if (header.globalChecksum !== globalChecksum(image)) {
      throw new CartridgeError('global checksum mismatch');
    }
    if (image.length < header.romSize) {
      throw new CartridgeError(
        `image truncated: ${image.length} of ${header.romSize} bytes`,
      );
    }
  }
  return header;
}

export class Cartridge {
  constructor(image, options = {}) {
    this.header = parseHeader(image, options);
    this.rom = new Uint8Array(this.header.romSize).fill(0xfe);
    this.rom.set(image.subarray(0, this.header.romSize));
    this.romCrc = crc32(this.rom);
    this.ram = new Uint8Array(this.header.ramSize);
    if (options.savedRam) this.importRam(options.savedRam);
    this.resetMapper();
    this.rtc = {
      seconds: 0,
      minutes: 0,
      hours: 0,
      days: 0,
      halted: false,
      carry: false,
      latched: null,
      latchState: 0,
      subSecondCycles: 0,
    };
    if (options.rtcTime) this.setRtcTime(options.rtcTime);
  }

  resetMapper() {
    this.ramEnabled = this.header.mapper === MAPPER.ROM_ONLY;
    this.romBank = 1;
    this.romBankHigh = 0;
    this.ramBank = 0;
    this.bankingMode = 0;
    this.rtcRegister = -1;
  }

  get romBankCount() {
    return Math.max(2, this.rom.length / ROM_BANK_SIZE);
  }

  get ramBankCount() {
    return Math.max(1, Math.ceil(this.ram.length / RAM_BANK_SIZE));
  }

  effectiveRomBank() {
    let bank = this.romBank;
    if (this.header.mapper === MAPPER.PAW1 && this.bankingMode === 0) {
      bank |= this.romBankHigh << 5;
    }
    bank %= this.romBankCount;
    if (bank === 0) bank = 1 % this.romBankCount;
    return bank;
  }

  effectiveRamBank() {
    if (this.header.mapper === MAPPER.PAW1 && this.bankingMode === 0) {
      return 0;
    }
    return this.ramBank % this.ramBankCount;
  }

  readRom(address) {
    if (address < ROM_BANK_SIZE) {
      let bank = 0;
      if (
        this.header.mapper === MAPPER.PAW1 &&
        this.bankingMode === 1
      ) {
        bank = (this.romBankHigh << 5) % this.romBankCount;
      }
      return this.rom[bank * ROM_BANK_SIZE + address];
    }
    const bank = this.effectiveRomBank();
    return this.rom[bank * ROM_BANK_SIZE + (address - ROM_BANK_SIZE)];
  }

  writeMapper(address, value) {
    const mapper = this.header.mapper;
    if (mapper === MAPPER.ROM_ONLY) return;
    if (address < 0x2000) {
      this.ramEnabled = (value & 0x0f) === 0x0a;
      return;
    }
    if (address < 0x4000) {
      if (mapper === MAPPER.PAW1) {
        this.romBank = value & 0x1f;
        if (this.romBank === 0) this.romBank = 1;
      } else {
        this.romBank = value & 0x7f;
        if (this.romBank === 0) this.romBank = 1;
      }
      return;
    }
    if (address < 0x6000) {
      if (mapper === MAPPER.PAW1) {
        this.romBankHigh = value & 0x03;
        this.ramBank = value & 0x03;
      } else if (mapper === MAPPER.PAW3_RTC && value >= 0x08 && value <= 0x0c) {
        this.rtcRegister = value - 0x08;
      } else {
        this.ramBank = value & 0x0f;
        this.rtcRegister = -1;
      }
      return;
    }
    if (mapper === MAPPER.PAW1) {
      this.bankingMode = value & 0x01;
    } else if (mapper === MAPPER.PAW3_RTC) {
      if (this.rtc.latchState === 0 && value === 0) {
        this.rtc.latchState = 1;
      } else if (this.rtc.latchState === 1 && value === 1) {
        this.rtc.latched = this.rtcSnapshot();
        this.rtc.latchState = 0;
      } else {
        this.rtc.latchState = value === 0 ? 1 : 0;
      }
    }
  }

  readRam(address) {
    if (!this.ramEnabled) return 0xff;
    if (this.header.mapper === MAPPER.PAW3_RTC && this.rtcRegister >= 0) {
      const regs = this.rtc.latched ?? this.rtcSnapshot();
      return regs[this.rtcRegister] & 0xff;
    }
    if (this.ram.length === 0) return 0xff;
    const offset =
      this.effectiveRamBank() * RAM_BANK_SIZE + (address - 0xa000);
    if (offset >= this.ram.length) return 0xff;
    return this.ram[offset];
  }

  writeRam(address, value) {
    if (!this.ramEnabled) return;
    if (this.header.mapper === MAPPER.PAW3_RTC && this.rtcRegister >= 0) {
      this.writeRtcRegister(this.rtcRegister, value);
      return;
    }
    if (this.ram.length === 0) return;
    const offset =
      this.effectiveRamBank() * RAM_BANK_SIZE + (address - 0xa000);
    if (offset >= this.ram.length) return;
    this.ram[offset] = value & 0xff;
  }

  rtcSnapshot() {
    const dayHigh =
      (this.rtc.days >> 8) & 0x01 |
      (this.rtc.halted ? 0x40 : 0) |
      (this.rtc.carry ? 0x80 : 0);
    return [
      this.rtc.seconds & 0x3f,
      this.rtc.minutes & 0x3f,
      this.rtc.hours & 0x1f,
      this.rtc.days & 0xff,
      dayHigh,
    ];
  }

  writeRtcRegister(index, value) {
    if (index === 0) this.rtc.seconds = value % 60;
    else if (index === 1) this.rtc.minutes = value % 60;
    else if (index === 2) this.rtc.hours = value % 24;
    else if (index === 3) {
      this.rtc.days = (this.rtc.days & 0x100) | (value & 0xff);
    } else if (index === 4) {
      this.rtc.days = (this.rtc.days & 0xff) | ((value & 0x01) << 8);
      this.rtc.halted = (value & 0x40) !== 0;
      this.rtc.carry = (value & 0x80) !== 0;
    }
    this.rtc.latched = null;
  }

  setRtcTime(time) {
    this.rtc.seconds = (time.seconds ?? 0) % 60;
    this.rtc.minutes = (time.minutes ?? 0) % 60;
    this.rtc.hours = (time.hours ?? 0) % 24;
    this.rtc.days = (time.days ?? 0) & 0x1ff;
    this.rtc.halted = Boolean(time.halted);
    this.rtc.carry = Boolean(time.carry);
  }

  advanceRtcSeconds(seconds) {
    if (this.rtc.halted || seconds <= 0) return;
    let total =
      this.rtc.days * 86400 +
      this.rtc.hours * 3600 +
      this.rtc.minutes * 60 +
      this.rtc.seconds +
      Math.floor(seconds);
    const maxTotal = 512 * 86400;
    if (total >= maxTotal) {
      this.rtc.carry = true;
      total %= maxTotal;
    }
    this.rtc.days = Math.floor(total / 86400);
    total %= 86400;
    this.rtc.hours = Math.floor(total / 3600);
    total %= 3600;
    this.rtc.minutes = Math.floor(total / 60);
    this.rtc.seconds = total % 60;
  }

  tickRtc(cycles, clockHz) {
    if (this.header.mapper !== MAPPER.PAW3_RTC || this.rtc.halted) return;
    this.rtc.subSecondCycles += cycles;
    while (this.rtc.subSecondCycles >= clockHz) {
      this.rtc.subSecondCycles -= clockHz;
      this.advanceRtcSeconds(1);
    }
  }

  exportRam() {
    return new Uint8Array(this.ram);
  }

  importRam(bytes) {
    if (bytes.length !== this.ram.length) {
      throw new CartridgeError(
        `saved RAM size ${bytes.length} does not match ${this.ram.length}`,
      );
    }
    this.ram.set(bytes);
  }

  snapshotState() {
    return {
      ramEnabled: this.ramEnabled,
      romBank: this.romBank,
      romBankHigh: this.romBankHigh,
      ramBank: this.ramBank,
      bankingMode: this.bankingMode,
      rtcRegister: this.rtcRegister,
      ram: new Uint8Array(this.ram),
      rtc: {
        ...this.rtc,
        latched: this.rtc.latched ? [...this.rtc.latched] : null,
      },
    };
  }

  restoreState(state) {
    this.ramEnabled = state.ramEnabled;
    this.romBank = state.romBank;
    this.romBankHigh = state.romBankHigh;
    this.ramBank = state.ramBank;
    this.bankingMode = state.bankingMode;
    this.rtcRegister = state.rtcRegister;
    if (state.ram.length === this.ram.length) this.ram.set(state.ram);
    this.rtc = {
      ...state.rtc,
      latched: state.rtc.latched ? [...state.rtc.latched] : null,
    };
  }
}
