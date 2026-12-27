import {
  CART_MAGIC,
  HH2Error,
  RAM_BANK_BYTES,
  ROM_BANK_BYTES,
  decodeAscii,
  encodeAscii,
  fnv1a,
  hex,
  isPowerOfTwo,
  nextPowerOfTwo,
} from "./constants.mjs";
export const CART_TYPE_ROM_ONLY = 0x00;
export const CART_TYPE_PAW1 = 0x01;
export const CART_TYPE_PAW1_RAM = 0x02;
export const CART_TYPE_PAW1_RAM_BATTERY = 0x03;
export const CART_TYPE_PAW2 = 0x05;
export const CART_TYPE_PAW2_BATTERY = 0x06;
export const CART_TYPE_PAW3_TIMER_BATTERY = 0x0f;
export const CART_TYPE_PAW3_TIMER_RAM_BATTERY = 0x10;
export const CART_TYPE_PAW3 = 0x11;
export const CART_TYPE_PAW3_RAM = 0x12;
export const CART_TYPE_PAW3_RAM_BATTERY = 0x13;
export const CART_TYPE_PAW5 = 0x19;
export const CART_TYPE_PAW5_RAM = 0x1a;
export const CART_TYPE_PAW5_RAM_BATTERY = 0x1b;
export const CART_TYPE_PAW5_RUMBLE = 0x1c;
export const CART_TYPE_PAW5_RUMBLE_RAM_BATTERY = 0x1e;
const CART_TYPE_INFO = new Map([
  [0x00, { mbc: "none", ram: false, battery: false, rtc: false, rumble: false }],
  [0x01, { mbc: "paw1", ram: false, battery: false, rtc: false, rumble: false }],
  [0x02, { mbc: "paw1", ram: true, battery: false, rtc: false, rumble: false }],
  [0x03, { mbc: "paw1", ram: true, battery: true, rtc: false, rumble: false }],
  [0x05, { mbc: "paw2", ram: true, battery: false, rtc: false, rumble: false }],
  [0x06, { mbc: "paw2", ram: true, battery: true, rtc: false, rumble: false }],
  [0x08, { mbc: "none", ram: true, battery: false, rtc: false, rumble: false }],
  [0x09, { mbc: "none", ram: true, battery: true, rtc: false, rumble: false }],
  [0x0f, { mbc: "paw3", ram: false, battery: true, rtc: true, rumble: false }],
  [0x10, { mbc: "paw3", ram: true, battery: true, rtc: true, rumble: false }],
  [0x11, { mbc: "paw3", ram: false, battery: false, rtc: false, rumble: false }],
  [0x12, { mbc: "paw3", ram: true, battery: false, rtc: false, rumble: false }],
  [0x13, { mbc: "paw3", ram: true, battery: true, rtc: false, rumble: false }],
  [0x19, { mbc: "paw5", ram: false, battery: false, rtc: false, rumble: false }],
  [0x1a, { mbc: "paw5", ram: true, battery: false, rtc: false, rumble: false }],
  [0x1b, { mbc: "paw5", ram: true, battery: true, rtc: false, rumble: false }],
  [0x1c, { mbc: "paw5", ram: false, battery: false, rtc: false, rumble: true }],
  [0x1d, { mbc: "paw5", ram: true, battery: false, rtc: false, rumble: true }],
  [0x1e, { mbc: "paw5", ram: true, battery: true, rtc: false, rumble: true }],
]);
export function cartTypeInfo(type) {
  const info = CART_TYPE_INFO.get(type & 0xff);
  if (!info) {
    throw new HH2Error(`unsupported cartridge type $${hex(type)}`, "BAD_CART_TYPE");
  }
  return { ...info };
}
export function romSizeFromCode(code) {
  if (code >= 0 && code <= 8) return ROM_BANK_BYTES * 2 * (1 << code);
  if (code === 0x52) return ROM_BANK_BYTES * 72;
  if (code === 0x53) return ROM_BANK_BYTES * 80;
  if (code === 0x54) return ROM_BANK_BYTES * 96;
  throw new HH2Error(`unknown ROM size code ${code}`, "BAD_ROM_SIZE");
}
export function romCodeForSize(bytes) {
  for (let code = 0; code <= 8; code += 1) {
    if (romSizeFromCode(code) >= bytes) return code;
  }
  throw new HH2Error("ROM image is larger than 8 MiB", "ROM_TOO_LARGE");
}
export function ramSizeFromCode(code) {
  const sizes = [0, 2048, RAM_BANK_BYTES, RAM_BANK_BYTES * 4, RAM_BANK_BYTES * 16, RAM_BANK_BYTES * 8];
  if (code < 0 || code >= sizes.length) {
    throw new HH2Error(`unknown RAM size code ${code}`, "BAD_RAM_SIZE");
  }
  return sizes[code];
}
export function ramCodeForSize(bytes) {
  if (bytes <= 0) return 0;
  if (bytes <= 2048) return 1;
  if (bytes <= RAM_BANK_BYTES) return 2;
  if (bytes <= RAM_BANK_BYTES * 4) return 3;
  if (bytes <= RAM_BANK_BYTES * 8) return 5;
  if (bytes <= RAM_BANK_BYTES * 16) return 4;
  throw new HH2Error("cartridge RAM larger than 128 KiB is unsupported", "RAM_TOO_LARGE");
}
export function headerChecksum(rom) {
  let checksum = 0;
  for (let address = 0x134; address <= 0x14c; address += 1) {
    checksum = (checksum - rom[address] - 1) & 0xff;
  }
  return checksum;
}
export function globalChecksum(rom) {
  let sum = 0;
  for (let i = 0; i < rom.length; i += 1) {
    if (i === 0x14e || i === 0x14f) continue;
    sum = (sum + rom[i]) & 0xffff;
  }
  return sum;
}
export function parseHeader(rom) {
  if (!(rom instanceof Uint8Array)) {
    throw new HH2Error("cartridge image must be a Uint8Array", "BAD_ROM");
  }
  if (rom.length < ROM_BANK_BYTES * 2) {
    throw new HH2Error("cartridge image is smaller than 32 KiB", "ROM_TOO_SMALL");
  }
  if (!isPowerOfTwo(rom.length) && rom.length % ROM_BANK_BYTES !== 0) {
    throw new HH2Error("cartridge image is not a whole number of banks", "BAD_ROM_SIZE");
  }
  const magicOk = CART_MAGIC.every((byte, index) => rom[0x104 + index] === byte);
  const colorFlag = rom[0x143];
  const titleBytes = rom.subarray(0x134, colorFlag === 0xc0 || colorFlag === 0x80 ? 0x13f : 0x144);
  const type = rom[0x147];
  const info = cartTypeInfo(type);
  const declaredRomSize = romSizeFromCode(rom[0x148]);
  const declaredRamSize = ramSizeFromCode(rom[0x149]);
  const computedHeader = headerChecksum(rom);
  const computedGlobal = globalChecksum(rom);
  const storedGlobal = (rom[0x14e] << 8) | rom[0x14f];
  return {
    entryPoint: [rom[0x100], rom[0x101], rom[0x102], rom[0x103]],
    magicOk,
    title: decodeAscii(titleBytes).trim(),
    manufacturer: decodeAscii(rom.subarray(0x13f, 0x143)).trim(),
    colorMode: colorFlag === 0xc0 ? "color-only" : colorFlag === 0x80 ? "color-enhanced" : "mono",
    licensee: decodeAscii(rom.subarray(0x144, 0x146)),
    sgbFlag: rom[0x146],
    type,
    mbc: info.mbc,
    hasRam: info.ram,
    hasBattery: info.battery,
    hasRtc: info.rtc,
    hasRumble: info.rumble,
    romSizeCode: rom[0x148],
    ramSizeCode: rom[0x149],
    declaredRomSize,
    declaredRamSize,
    actualRomSize: rom.length,
    destination: rom[0x14a],
    oldLicensee: rom[0x14b],
    version: rom[0x14c],
    headerChecksumStored: rom[0x14d],
    headerChecksumComputed: computedHeader,
    headerChecksumOk: rom[0x14d] === computedHeader,
    globalChecksumStored: storedGlobal,
    globalChecksumComputed: computedGlobal,
    globalChecksumOk: storedGlobal === computedGlobal,
    fingerprint: fnv1a(rom),
  };
}
export class RealTimeClock {
  constructor(nowSeconds = 0) {
    this.seconds = 0;
    this.minutes = 0;
    this.hours = 0;
    this.dayLow = 0;
    this.dayHigh = 0;
    this.halted = false;
    this.carry = false;
    this.latched = null;
    this.latchArmed = false;
    this.fraction = 0;
    if (nowSeconds > 0) this.setFromUnix(nowSeconds);
  }
  setFromUnix(unixSeconds) {
    const date = new Date(unixSeconds * 1000);
    this.seconds = date.getUTCSeconds();
    this.minutes = date.getUTCMinutes();
    this.hours = date.getUTCHours();
    const start = Date.UTC(date.getUTCFullYear(), 0, 0) / 1000;
    const day = Math.floor((unixSeconds - start) / 86400);
    this.dayLow = day & 0xff;
    this.dayHigh = (day >> 8) & 1;
    this.carry = false;
  }
  tick(seconds) {
    if (this.halted || seconds <= 0) return;
    this.fraction += seconds;
    let whole = Math.floor(this.fraction);
    this.fraction -= whole;
    while (whole > 0) {
      const step = Math.min(whole, 60 - this.seconds);
      this.seconds += step;
      whole -= step;
      if (this.seconds >= 60) {
        this.seconds = 0;
        this.minutes += 1;
        if (this.minutes >= 60) {
          this.minutes = 0;
          this.hours += 1;
          if (this.hours >= 24) {
            this.hours = 0;
            this.advanceDay();
          }
        }
      }
    }
  }
  advanceDay() {
    let day = this.dayLow | ((this.dayHigh & 1) << 8);
    day += 1;
    if (day >= 512) {
      day %= 512;
      this.carry = true;
    }
    this.dayLow = day & 0xff;
    this.dayHigh = (this.dayHigh & 0xfe) | ((day >> 8) & 1);
  }
  latchWrite(value) {
    if (value === 0) {
      this.latchArmed = true;
      return;
    }
    if (value === 1 && this.latchArmed) {
      this.latched = this.snapshotRegisters();
    }
    this.latchArmed = false;
  }
  snapshotRegisters() {
    return {
      seconds: this.seconds,
      minutes: this.minutes,
      hours: this.hours,
      dayLow: this.dayLow,
      dayHigh: this.dayHigh | (this.halted ? 0x40 : 0) | (this.carry ? 0x80 : 0),
    };
  }
  readRegister(index) {
    const source = this.latched ?? this.snapshotRegisters();
    const values = [source.seconds, source.minutes, source.hours, source.dayLow, source.dayHigh];
    return values[index] ?? 0xff;
  }
  writeRegister(index, value) {
    const byte = value & 0xff;
    if (index === 0) this.seconds = byte % 60;
    else if (index === 1) this.minutes = byte % 60;
    else if (index === 2) this.hours = byte % 24;
    else if (index === 3) this.dayLow = byte;
    else if (index === 4) {
      this.dayHigh = byte & 1;
      this.halted = (byte & 0x40) !== 0;
      this.carry = (byte & 0x80) !== 0;
    }
    this.latched = null;
  }
  serialize() {
    return {
      seconds: this.seconds,
      minutes: this.minutes,
      hours: this.hours,
      dayLow: this.dayLow,
      dayHigh: this.dayHigh,
      halted: this.halted,
      carry: this.carry,
      fraction: this.fraction,
      latched: this.latched ? { ...this.latched } : null,
    };
  }
  deserialize(state) {
    this.seconds = state.seconds & 0x3f;
    this.minutes = state.minutes & 0x3f;
    this.hours = state.hours & 0x1f;
    this.dayLow = state.dayLow & 0xff;
    this.dayHigh = state.dayHigh & 1;
    this.halted = Boolean(state.halted);
    this.carry = Boolean(state.carry);
    this.fraction = Number(state.fraction) || 0;
    this.latched = state.latched ? { ...state.latched } : null;
    this.latchArmed = false;
  }
}
export class Cartridge {
  constructor(rom, options = {}) {
    this.rom = rom instanceof Uint8Array ? rom : new Uint8Array(rom);
    this.header = parseHeader(this.rom);
    if (options.strict !== false && !this.header.magicOk) {
      throw new HH2Error("cartridge magic mismatch at $0104", "BAD_MAGIC");
    }
    if (options.strict !== false && !this.header.headerChecksumOk) {
      throw new HH2Error("cartridge header checksum mismatch", "BAD_HEADER_CHECKSUM");
    }
    this.romBanks = Math.max(2, Math.floor(this.rom.length / ROM_BANK_BYTES));
    const ramSize = this.header.mbc === "paw2" ? 512 : this.header.declaredRamSize;
    this.ram = new Uint8Array(ramSize);
    if (options.ram) this.loadRam(options.ram);
    this.rtc = this.header.hasRtc ? new RealTimeClock(options.rtcSeconds ?? 0) : null;
    this.rumble = false;
    this.resetBanking();
  }
  resetBanking() {
    this.ramEnabled = false;
    this.romBankLow = 1;
    this.romBankHigh = 0;
    this.ramBank = 0;
    this.bankingMode = 0;
    this.rtcRegister = -1;
    this.rumble = false;
  }
  get romBank() {
    let bank = 1;
    if (this.header.mbc === "paw1") {
      bank = ((this.romBankHigh & 3) << 5) | (this.romBankLow & 0x1f);
      if ((bank & 0x1f) === 0) bank |= 1;
    } else if (this.header.mbc === "paw5") {
      bank = ((this.romBankHigh & 1) << 8) | this.romBankLow;
    } else {
      bank = this.romBankLow & 0x7f;
      if (bank === 0) bank = 1;
    }
    return bank % this.romBanks;
  }
  get fixedBank() {
    if (this.header.mbc === "paw1" && this.bankingMode === 1) {
      return ((this.romBankHigh & 3) << 5) % this.romBanks;
    }
    return 0;
  }
  get effectiveRamBank() {
    if (this.header.mbc === "paw1") {
      return this.bankingMode === 1 ? this.romBankHigh & 3 : 0;
    }
    if (this.header.mbc === "paw5") return this.ramBank & 0x0f;
    return this.ramBank & 3;
  }
  readRom(address) {
    if (address < 0x4000) {
      const offset = this.fixedBank * ROM_BANK_BYTES + address;
      return this.rom[offset % this.rom.length];
    }
    const offset = this.romBank * ROM_BANK_BYTES + (address - 0x4000);
    return this.rom[offset % this.rom.length];
  }
  writeRom(address, value) {
    const byte = value & 0xff;
    const mbc = this.header.mbc;
    if (mbc === "none") return;
    if (mbc === "paw2") {
      this.writePaw2(address, byte);
      return;
    }
    if (address < 0x2000) {
      this.ramEnabled = (byte & 0x0f) === 0x0a;
      return;
    }
    if (mbc === "paw1") this.writePaw1(address, byte);
    else if (mbc === "paw3") this.writePaw3(address, byte);
    else if (mbc === "paw5") this.writePaw5(address, byte);
  }
  writePaw1(address, byte) {
    if (address < 0x4000) {
      this.romBankLow = byte & 0x1f;
      if (this.romBankLow === 0) this.romBankLow = 1;
    } else if (address < 0x6000) {
      this.romBankHigh = byte & 3;
    } else {
      this.bankingMode = byte & 1;
    }
  }
  writePaw2(address, byte) {
    if (address < 0x2000) {
      if ((address & 0x0100) === 0) this.ramEnabled = (byte & 0x0f) === 0x0a;
      return;
    }
    if (address < 0x4000 && (address & 0x0100) !== 0) {
      this.romBankLow = byte & 0x0f;
      if (this.romBankLow === 0) this.romBankLow = 1;
    }
  }
  writePaw3(address, byte) {
    if (address < 0x4000) {
      this.romBankLow = byte & 0x7f;
      if (this.romBankLow === 0) this.romBankLow = 1;
    } else if (address < 0x6000) {
      if (byte <= 3) {
        this.ramBank = byte;
        this.rtcRegister = -1;
      } else if (byte >= 0x08 && byte <= 0x0c) {
        this.rtcRegister = byte - 0x08;
      }
    } else if (this.rtc) {
      this.rtc.latchWrite(byte);
    }
  }
  writePaw5(address, byte) {
    if (address < 0x3000) {
      this.romBankLow = byte;
    } else if (address < 0x4000) {
      this.romBankHigh = byte & 1;
    } else if (address < 0x6000) {
      this.ramBank = byte & 0x0f;
      if (this.header.hasRumble) {
        this.rumble = (byte & 0x08) !== 0;
        this.ramBank = byte & 0x07;
      }
    }
  }
  readRam(address) {
    if (!this.ramEnabled || this.ram.length === 0) {
      if (this.rtc && this.rtcRegister >= 0 && this.ramEnabled) {
        return this.rtc.readRegister(this.rtcRegister);
      }
      return 0xff;
    }
    if (this.rtc && this.rtcRegister >= 0) {
      return this.rtc.readRegister(this.rtcRegister);
    }
    if (this.header.mbc === "paw2") {
      return 0xf0 | (this.ram[(address - 0xa000) & 0x1ff] & 0x0f);
    }
    const offset = this.effectiveRamBank * RAM_BANK_BYTES + (address - 0xa000);
    if (offset >= this.ram.length) return 0xff;
    return this.ram[offset];
  }
  writeRam(address, value) {
    if (!this.ramEnabled) return;
    const byte = value & 0xff;
    if (this.rtc && this.rtcRegister >= 0) {
      this.rtc.writeRegister(this.rtcRegister, byte);
      return;
    }
    if (this.ram.length === 0) return;
    if (this.header.mbc === "paw2") {
      this.ram[(address - 0xa000) & 0x1ff] = byte & 0x0f;
      return;
    }
    const offset = this.effectiveRamBank * RAM_BANK_BYTES + (address - 0xa000);
    if (offset < this.ram.length) this.ram[offset] = byte;
  }
  tickRtc(seconds) {
    if (this.rtc) this.rtc.tick(seconds);
  }
  dumpRam() {
    return new Uint8Array(this.ram);
  }
  loadRam(bytes) {
    const source = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const count = Math.min(source.length, this.ram.length);
    this.ram.set(source.subarray(0, count));
    return count;
  }
  serialize() {
    return {
      ramEnabled: this.ramEnabled,
      romBankLow: this.romBankLow,
      romBankHigh: this.romBankHigh,
      ramBank: this.ramBank,
      bankingMode: this.bankingMode,
      rtcRegister: this.rtcRegister,
      rumble: this.rumble,
      ram: this.dumpRam(),
      rtc: this.rtc ? this.rtc.serialize() : null,
      fingerprint: this.header.fingerprint,
    };
  }
  deserialize(state) {
    if (state.fingerprint !== undefined && state.fingerprint !== this.header.fingerprint) {
      throw new HH2Error("savestate belongs to a different cartridge", "CART_MISMATCH");
    }
    this.ramEnabled = Boolean(state.ramEnabled);
    this.romBankLow = state.romBankLow & 0xff;
    this.romBankHigh = state.romBankHigh & 0xff;
    this.ramBank = state.ramBank & 0xff;
    this.bankingMode = state.bankingMode & 1;
    this.rtcRegister = Number.isInteger(state.rtcRegister) ? state.rtcRegister : -1;
    this.rumble = Boolean(state.rumble);
    if (state.ram) this.loadRam(state.ram);
    if (this.rtc && state.rtc) this.rtc.deserialize(state.rtc);
  }
}
export function buildCartridge(options = {}) {
  const code = options.code ?? new Uint8Array(0);
  const loadAddress = options.loadAddress ?? 0x150;
  const minimum = Math.max(ROM_BANK_BYTES * 2, loadAddress + code.length);
  const romSize = options.romSize ?? nextPowerOfTwo(minimum);
  if (romSize < minimum) {
    throw new HH2Error("requested ROM size cannot hold the program", "ROM_TOO_SMALL");
  }
  const rom = new Uint8Array(romSize);
  rom.fill(options.fillByte ?? 0x00);
  rom[0x100] = 0x00;
  rom[0x101] = 0xc3;
  rom[0x102] = loadAddress & 0xff;
  rom[0x103] = (loadAddress >> 8) & 0xff;
  for (let i = 0; i < CART_MAGIC.length; i += 1) {
    rom[0x104 + i] = CART_MAGIC[i];
  }
  const title = String(options.title ?? "PAW HH2").toUpperCase();
  rom.set(encodeAscii(title, 15), 0x134);
  rom.set(encodeAscii(String(options.manufacturer ?? "PAW1"), 4), 0x13f);
  rom[0x143] = options.colorMode === "color-only" ? 0xc0 : options.colorMode === "color-enhanced" ? 0x80 : 0x00;
  rom.set(encodeAscii(String(options.licensee ?? "HH"), 2), 0x144);
  rom[0x146] = options.sgb ? 0x03 : 0x00;
  rom[0x147] = options.type ?? CART_TYPE_ROM_ONLY;
  rom[0x148] = romCodeForSize(romSize);
  rom[0x149] = ramCodeForSize(options.ramSize ?? 0);
  rom[0x14a] = options.destination ?? 0x01;
  rom[0x14b] = 0x33;
  rom[0x14c] = options.version ?? 0;
  if (options.extraBanks) {
    for (const [bank, bankCode] of Object.entries(options.extraBanks)) {
      const bankNumber = Number(bank);
      const offset = bankNumber * ROM_BANK_BYTES;
      if (offset + bankCode.length > rom.length) {
        throw new HH2Error(`bank ${bankNumber} code overflows the ROM`, "ROM_TOO_SMALL");
      }
      rom.set(bankCode, offset);
    }
  }
  rom.set(code, loadAddress);
  rom[0x14d] = headerChecksum(rom);
  const global = globalChecksum(rom);
  rom[0x14e] = (global >> 8) & 0xff;
  rom[0x14f] = global & 0xff;
  return rom;
}
