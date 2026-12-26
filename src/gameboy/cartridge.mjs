export const MBC = Object.freeze({
  NONE: "none",
  MBC1: "mbc1",
  MBC2: "mbc2",
  MBC3: "mbc3",
  MBC5: "mbc5",
  UNKNOWN: "unknown",
});

const CARTRIDGE_TYPES = new Map([
  [0x00, { mbc: MBC.NONE, ram: false, battery: false, timer: false, rumble: false, name: "ROM ONLY" }],
  [0x01, { mbc: MBC.MBC1, ram: false, battery: false, timer: false, rumble: false, name: "MBC1" }],
  [0x02, { mbc: MBC.MBC1, ram: true, battery: false, timer: false, rumble: false, name: "MBC1+RAM" }],
  [0x03, { mbc: MBC.MBC1, ram: true, battery: true, timer: false, rumble: false, name: "MBC1+RAM+BATTERY" }],
  [0x05, { mbc: MBC.MBC2, ram: false, battery: false, timer: false, rumble: false, name: "MBC2" }],
  [0x06, { mbc: MBC.MBC2, ram: false, battery: true, timer: false, rumble: false, name: "MBC2+BATTERY" }],
  [0x08, { mbc: MBC.NONE, ram: true, battery: false, timer: false, rumble: false, name: "ROM+RAM" }],
  [0x09, { mbc: MBC.NONE, ram: true, battery: true, timer: false, rumble: false, name: "ROM+RAM+BATTERY" }],
  [0x0f, { mbc: MBC.MBC3, ram: false, battery: true, timer: true, rumble: false, name: "MBC3+TIMER+BATTERY" }],
  [0x10, { mbc: MBC.MBC3, ram: true, battery: true, timer: true, rumble: false, name: "MBC3+TIMER+RAM+BATTERY" }],
  [0x11, { mbc: MBC.MBC3, ram: false, battery: false, timer: false, rumble: false, name: "MBC3" }],
  [0x12, { mbc: MBC.MBC3, ram: true, battery: false, timer: false, rumble: false, name: "MBC3+RAM" }],
  [0x13, { mbc: MBC.MBC3, ram: true, battery: true, timer: false, rumble: false, name: "MBC3+RAM+BATTERY" }],
  [0x19, { mbc: MBC.MBC5, ram: false, battery: false, timer: false, rumble: false, name: "MBC5" }],
  [0x1a, { mbc: MBC.MBC5, ram: true, battery: false, timer: false, rumble: false, name: "MBC5+RAM" }],
  [0x1b, { mbc: MBC.MBC5, ram: true, battery: true, timer: false, rumble: false, name: "MBC5+RAM+BATTERY" }],
  [0x1c, { mbc: MBC.MBC5, ram: false, battery: false, timer: false, rumble: true, name: "MBC5+RUMBLE" }],
  [0x1d, { mbc: MBC.MBC5, ram: true, battery: false, timer: false, rumble: true, name: "MBC5+RUMBLE+RAM" }],
  [0x1e, { mbc: MBC.MBC5, ram: true, battery: true, timer: false, rumble: true, name: "MBC5+RUMBLE+RAM+BATTERY" }],
]);

const ROM_SIZE_CODES = new Map([
  [0x00, 32 * 1024],
  [0x01, 64 * 1024],
  [0x02, 128 * 1024],
  [0x03, 256 * 1024],
  [0x04, 512 * 1024],
  [0x05, 1024 * 1024],
  [0x06, 2 * 1024 * 1024],
  [0x07, 4 * 1024 * 1024],
  [0x08, 8 * 1024 * 1024],
  [0x52, 72 * 16 * 1024],
  [0x53, 80 * 16 * 1024],
  [0x54, 96 * 16 * 1024],
]);

const RAM_SIZE_CODES = new Map([
  [0x00, 0],
  [0x01, 2 * 1024],
  [0x02, 8 * 1024],
  [0x03, 32 * 1024],
  [0x04, 128 * 1024],
  [0x05, 64 * 1024],
]);

export function romSizeForCode(code) {
  return ROM_SIZE_CODES.get(code & 0xff) ?? 32 * 1024;
}

export function ramSizeForCode(code) {
  return RAM_SIZE_CODES.get(code & 0xff) ?? 0;
}

export function cartridgeTypeInfo(code) {
  const info = CARTRIDGE_TYPES.get(code & 0xff);
  if (info) return { ...info, code: code & 0xff };
  return {
    code: code & 0xff,
    mbc: MBC.UNKNOWN,
    ram: false,
    battery: false,
    timer: false,
    rumble: false,
    name: `UNKNOWN 0x${(code & 0xff).toString(16).padStart(2, "0")}`,
  };
}

export function headerChecksum(bytes) {
  let checksum = 0;
  for (let address = 0x0134; address <= 0x014c; address++) {
    checksum = (checksum - (bytes[address] ?? 0) - 1) & 0xff;
  }
  return checksum;
}

export function globalChecksum(bytes) {
  let checksum = 0;
  for (let i = 0; i < bytes.length; i++) {
    if (i === 0x014e || i === 0x014f) continue;
    checksum = (checksum + bytes[i]) & 0xffff;
  }
  return checksum;
}

function readAscii(bytes, start, length) {
  let text = "";
  for (let i = 0; i < length; i++) {
    const byte = bytes[start + i] ?? 0;
    if (byte === 0) break;
    text += String.fromCharCode(byte);
  }
  return text.trimEnd();
}

export function parseCartridgeHeader(bytes) {
  if (!(bytes instanceof Uint8Array)) {
    throw new TypeError("cartridge image must be a Uint8Array");
  }
  if (bytes.length < 0x0150) {
    throw new RangeError(`cartridge image too small: ${bytes.length} bytes, need at least 336`);
  }
  const entryPoint = [bytes[0x0100], bytes[0x0101], bytes[0x0102], bytes[0x0103]];
  const title = readAscii(bytes, 0x0134, 16);
  const manufacturerCode = readAscii(bytes, 0x013f, 4);
  const cgbFlag = bytes[0x0143];
  const newLicenseeCode = readAscii(bytes, 0x0144, 2);
  const sgbFlag = bytes[0x0146];
  const typeCode = bytes[0x0147];
  const type = cartridgeTypeInfo(typeCode);
  const romSizeCode = bytes[0x0148];
  const ramSizeCode = bytes[0x0149];
  const destinationCode = bytes[0x014a];
  const oldLicenseeCode = bytes[0x014b];
  const version = bytes[0x014c];
  const storedHeaderChecksum = bytes[0x014d];
  const computedHeaderChecksum = headerChecksum(bytes);
  const storedGlobalChecksum = (bytes[0x014e] << 8) | bytes[0x014f];
  const computedGlobalChecksum = globalChecksum(bytes);
  const declaredRomSize = romSizeForCode(romSizeCode);
  const declaredRamSize = ramSizeForCode(ramSizeCode);
  return Object.freeze({
    entryPoint,
    title,
    manufacturerCode,
    cgbFlag,
    cgbEnhanced: cgbFlag === 0x80,
    cgbOnly: cgbFlag === 0xc0,
    newLicenseeCode,
    sgbFlag,
    sgbSupported: sgbFlag === 0x03,
    typeCode,
    type,
    mbc: type.mbc,
    romSizeCode,
    ramSizeCode,
    declaredRomSize,
    declaredRamSize,
    actualRomSize: bytes.length,
    romBankCount: Math.max(2, Math.ceil(bytes.length / 0x4000)),
    ramBankCount: Math.max(0, Math.ceil(declaredRamSize / 0x2000)),
    destinationCode,
    japaneseDestination: destinationCode === 0x00,
    oldLicenseeCode,
    version,
    storedHeaderChecksum,
    computedHeaderChecksum,
    headerChecksumValid: storedHeaderChecksum === computedHeaderChecksum,
    storedGlobalChecksum,
    computedGlobalChecksum,
    globalChecksumValid: storedGlobalChecksum === computedGlobalChecksum,
    sizeMatchesDeclaration: bytes.length >= declaredRomSize,
  });
}

export class Cartridge {
  constructor(bytes) {
    this.header = parseCartridgeHeader(bytes);
    this.rom = new Uint8Array(bytes);
    const ramSize = this.header.mbc === MBC.MBC2 ? 512 : this.header.declaredRamSize;
    this.ram = new Uint8Array(ramSize);
    this.reset();
  }

  reset() {
    this.ramEnabled = false;
    this.romBankLow = 1;
    this.bankHigh = 0;
    this.bankingMode = 0;
    this.romBank = 1;
    this.ramBank = 0;
    this.rtcSelect = null;
    this.rtcLatchValue = 0xff;
    this.rtc = new Uint8Array(5);
    this.rtcLatched = new Uint8Array(5);
    this.rumbleOn = false;
  }

  get mbc() {
    return this.header.mbc;
  }

  get romBankCount() {
    return this.header.romBankCount;
  }

  maskRomBank(bank) {
    const count = this.romBankCount;
    if ((count & (count - 1)) === 0) return bank & (count - 1);
    return bank % count;
  }

  currentRomBank() {
    if (this.mbc === MBC.MBC1) {
      const low = this.romBankLow === 0 ? 1 : this.romBankLow;
      return this.maskRomBank((this.bankHigh << 5) | low);
    }
    if (this.mbc === MBC.MBC3) {
      return this.maskRomBank(this.romBank === 0 ? 1 : this.romBank & 0x7f);
    }
    if (this.mbc === MBC.MBC5) {
      return this.maskRomBank(this.romBank & 0x1ff);
    }
    if (this.mbc === MBC.MBC2) {
      return this.maskRomBank(this.romBank === 0 ? 1 : this.romBank & 0x0f);
    }
    return 1;
  }

  fixedRomBank() {
    if (this.mbc === MBC.MBC1 && this.bankingMode === 1) {
      return this.maskRomBank(this.bankHigh << 5);
    }
    return 0;
  }

  currentRamBank() {
    if (this.mbc === MBC.MBC1) {
      return this.bankingMode === 1 ? this.bankHigh & 0x03 : 0;
    }
    if (this.mbc === MBC.MBC3 || this.mbc === MBC.MBC5) {
      return this.ramBank & 0x0f;
    }
    return 0;
  }

  readRom(address) {
    address &= 0xffff;
    if (address < 0x4000) {
      const offset = this.fixedRomBank() * 0x4000 + address;
      return this.rom[offset % this.rom.length] ?? 0xff;
    }
    if (address < 0x8000) {
      const offset = this.currentRomBank() * 0x4000 + (address - 0x4000);
      return this.rom[offset % this.rom.length] ?? 0xff;
    }
    return 0xff;
  }

  writeRom(address, value) {
    address &= 0xffff;
    value &= 0xff;
    if (this.mbc === MBC.NONE || this.mbc === MBC.UNKNOWN) return;
    if (address < 0x2000) {
      if (this.mbc === MBC.MBC2) {
        if ((address & 0x0100) === 0) this.ramEnabled = (value & 0x0f) === 0x0a;
      } else {
        this.ramEnabled = (value & 0x0f) === 0x0a;
      }
      return;
    }
    if (address < 0x4000) {
      this.writeRomBankRegister(address, value);
      return;
    }
    if (address < 0x6000) {
      this.writeRamBankRegister(value);
      return;
    }
    if (address < 0x8000) {
      this.writeModeOrLatchRegister(value);
    }
  }

  writeRomBankRegister(address, value) {
    if (this.mbc === MBC.MBC1) {
      this.romBankLow = value & 0x1f;
      return;
    }
    if (this.mbc === MBC.MBC2) {
      if ((address & 0x0100) !== 0) this.romBank = value & 0x0f;
      return;
    }
    if (this.mbc === MBC.MBC3) {
      this.romBank = value & 0x7f;
      return;
    }
    if (this.mbc === MBC.MBC5) {
      if (address < 0x3000) {
        this.romBank = (this.romBank & 0x100) | value;
      } else {
        this.romBank = (this.romBank & 0xff) | ((value & 0x01) << 8);
      }
    }
  }

  writeRamBankRegister(value) {
    if (this.mbc === MBC.MBC1) {
      this.bankHigh = value & 0x03;
      return;
    }
    if (this.mbc === MBC.MBC3) {
      if (value <= 0x03) {
        this.ramBank = value;
        this.rtcSelect = null;
      } else if (value >= 0x08 && value <= 0x0c) {
        this.rtcSelect = value - 0x08;
      }
      return;
    }
    if (this.mbc === MBC.MBC5) {
      this.ramBank = value & 0x0f;
      if (this.header.type.rumble) {
        this.rumbleOn = (value & 0x08) !== 0;
        this.ramBank = value & 0x07;
      }
    }
  }

  writeModeOrLatchRegister(value) {
    if (this.mbc === MBC.MBC1) {
      this.bankingMode = value & 0x01;
      return;
    }
    if (this.mbc === MBC.MBC3) {
      if (this.rtcLatchValue === 0x00 && value === 0x01) {
        this.rtcLatched.set(this.rtc);
      }
      this.rtcLatchValue = value & 0xff;
    }
  }

  readRam(address) {
    address &= 0x1fff;
    if (!this.ramEnabled && this.mbc !== MBC.NONE) return 0xff;
    if (this.mbc === MBC.MBC3 && this.rtcSelect !== null) {
      return this.rtcLatched[this.rtcSelect] ?? 0xff;
    }
    if (this.ram.length === 0) return 0xff;
    if (this.mbc === MBC.MBC2) {
      return 0xf0 | (this.ram[address & 0x01ff] & 0x0f);
    }
    if (this.ram.length <= 0x2000) {
      return this.ram[address % this.ram.length];
    }
    const offset = this.currentRamBank() * 0x2000 + address;
    return this.ram[offset % this.ram.length];
  }

  writeRam(address, value) {
    address &= 0x1fff;
    value &= 0xff;
    if (!this.ramEnabled && this.mbc !== MBC.NONE) return;
    if (this.mbc === MBC.MBC3 && this.rtcSelect !== null) {
      this.rtc[this.rtcSelect] = value;
      return;
    }
    if (this.ram.length === 0) return;
    if (this.mbc === MBC.MBC2) {
      this.ram[address & 0x01ff] = value & 0x0f;
      return;
    }
    if (this.ram.length <= 0x2000) {
      this.ram[address % this.ram.length] = value;
      return;
    }
    const offset = this.currentRamBank() * 0x2000 + address;
    this.ram[offset % this.ram.length] = value;
  }

  tickRtc(seconds = 1) {
    if (this.mbc !== MBC.MBC3) return;
    for (let i = 0; i < seconds; i++) {
      if ((this.rtc[4] & 0x40) !== 0) return;
      this.rtc[0] = (this.rtc[0] + 1) & 0xff;
      if (this.rtc[0] < 60) continue;
      this.rtc[0] = 0;
      this.rtc[1] = (this.rtc[1] + 1) & 0xff;
      if (this.rtc[1] < 60) continue;
      this.rtc[1] = 0;
      this.rtc[2] = (this.rtc[2] + 1) & 0xff;
      if (this.rtc[2] < 24) continue;
      this.rtc[2] = 0;
      let day = this.rtc[3] | ((this.rtc[4] & 0x01) << 8);
      day += 1;
      if (day > 511) {
        day = 0;
        this.rtc[4] |= 0x80;
      }
      this.rtc[3] = day & 0xff;
      this.rtc[4] = (this.rtc[4] & 0xfe) | ((day >> 8) & 0x01);
    }
  }

  setRtcFromDate(date) {
    this.rtc[0] = date.getSeconds();
    this.rtc[1] = date.getMinutes();
    this.rtc[2] = date.getHours();
    const start = new Date(date.getFullYear(), 0, 0);
    const day = Math.floor((date - start) / 86400000) - 1;
    this.rtc[3] = day & 0xff;
    this.rtc[4] = (this.rtc[4] & 0xc0) | ((day >> 8) & 0x01);
    this.rtcLatched.set(this.rtc);
  }

  serialize() {
    return {
      ram: Array.from(this.ram),
      ramEnabled: this.ramEnabled,
      romBankLow: this.romBankLow,
      bankHigh: this.bankHigh,
      bankingMode: this.bankingMode,
      romBank: this.romBank,
      ramBank: this.ramBank,
      rtcSelect: this.rtcSelect,
      rtcLatchValue: this.rtcLatchValue,
      rtc: Array.from(this.rtc),
      rtcLatched: Array.from(this.rtcLatched),
      rumbleOn: this.rumbleOn,
    };
  }

  deserialize(state) {
    if (!state) return;
    if (Array.isArray(state.ram)) this.ram.set(state.ram.slice(0, this.ram.length));
    this.ramEnabled = Boolean(state.ramEnabled);
    this.romBankLow = state.romBankLow ?? 1;
    this.bankHigh = state.bankHigh ?? 0;
    this.bankingMode = state.bankingMode ?? 0;
    this.romBank = state.romBank ?? 1;
    this.ramBank = state.ramBank ?? 0;
    this.rtcSelect = state.rtcSelect ?? null;
    this.rtcLatchValue = state.rtcLatchValue ?? 0xff;
    if (Array.isArray(state.rtc)) this.rtc.set(state.rtc);
    if (Array.isArray(state.rtcLatched)) this.rtcLatched.set(state.rtcLatched);
    this.rumbleOn = Boolean(state.rumbleOn);
  }
}

export function makeBlankRom({ size = 32 * 1024, typeCode = 0x00, ramSizeCode = 0x00, title = "PAW TEST" } = {}) {
  const rom = new Uint8Array(size);
  rom[0x0100] = 0x00;
  rom[0x0101] = 0xc3;
  rom[0x0102] = 0x50;
  rom[0x0103] = 0x01;
  const cleanTitle = String(title).toUpperCase().slice(0, 16);
  for (let i = 0; i < cleanTitle.length; i++) {
    rom[0x0134 + i] = cleanTitle.charCodeAt(i) & 0x7f;
  }
  rom[0x0147] = typeCode & 0xff;
  const romCode = [...ROM_SIZE_CODES.entries()].find(([, bytes]) => bytes === size);
  rom[0x0148] = romCode ? romCode[0] : 0x00;
  rom[0x0149] = ramSizeCode & 0xff;
  rom[0x014a] = 0x01;
  rom[0x014b] = 0x33;
  rom[0x0144] = 0x30;
  rom[0x0145] = 0x30;
  rom[0x014d] = headerChecksum(rom);
  const global = globalChecksum(rom);
  rom[0x014e] = (global >> 8) & 0xff;
  rom[0x014f] = global & 0xff;
  return rom;
}

export function fixChecksums(rom) {
  rom[0x014d] = headerChecksum(rom);
  const global = globalChecksum(rom);
  rom[0x014e] = (global >> 8) & 0xff;
  rom[0x014f] = global & 0xff;
  return rom;
}
