export const NINTENDO_LOGO = [
  0x24, 0xff, 0xae, 0x51, 0x69, 0x9a, 0xa2, 0x21,
  0x3d, 0x84, 0x82, 0x0a, 0x84, 0xe4, 0x09, 0xad,
  0x11, 0x24, 0x8b, 0x98, 0xc0, 0x81, 0x7f, 0x21,
  0xa3, 0x52, 0xbe, 0x19, 0x93, 0x09, 0xce, 0x20,
  0x10, 0x46, 0x4a, 0x4a, 0xf8, 0x27, 0x31, 0xec,
  0x58, 0xc7, 0xe8, 0x33, 0x82, 0xe3, 0xce, 0xbf,
  0x85, 0xf4, 0xdf, 0x94, 0xce, 0x4b, 0x09, 0xc1,
  0x94, 0x56, 0x8a, 0xc0, 0x13, 0x72, 0xa7, 0xfc,
  0x9f, 0x84, 0x4d, 0x73, 0xa3, 0xca, 0x9a, 0x61,
  0x58, 0x97, 0xa3, 0x27, 0xfc, 0x03, 0x98, 0x76,
  0x23, 0x1d, 0xc7, 0x61, 0x03, 0x04, 0xae, 0x56,
  0xbf, 0x38, 0x84, 0x00, 0x40, 0xa7, 0x0e, 0xfd,
  0xff, 0x52, 0xfe, 0x03, 0x6f, 0x95, 0x30, 0xf1,
  0x97, 0xfb, 0xc0, 0x85, 0x60, 0xd6, 0x80, 0x25,
  0xa9, 0x63, 0xbe, 0x03, 0x01, 0x4e, 0x38, 0xe2,
  0xf9, 0xa2, 0x34, 0xff, 0xbb, 0x3e, 0x03, 0x44,
  0x78, 0x00, 0x90, 0xcb, 0x88, 0x11, 0x3a, 0x94,
  0x65, 0xc0, 0x7c, 0x63, 0x87, 0xf0, 0x3c, 0xaf,
  0xd6, 0x25, 0xe4, 0x8b, 0x38, 0x0a, 0xac, 0x72,
  0x21, 0xd4, 0xf8, 0x07,
];
export function computeHeaderComplement(rom) {
  let checksum = 0;
  for (let i = 0xa0; i <= 0xbc; i++) {
    checksum = (checksum - (rom[i] || 0)) & 0xff;
  }
  checksum = (checksum - 0x19) & 0xff;
  return checksum;
}
export function readAscii(rom, offset, length) {
  let text = "";
  for (let i = 0; i < length; i++) {
    const byte = rom[offset + i] || 0;
    if (byte === 0) break;
    text += String.fromCharCode(byte);
  }
  return text;
}
export function parseCartridgeHeader(rom) {
  if (!rom || rom.length < 0xc0) {
    return {
      valid: false,
      errors: ["rom too small for header"],
      title: "",
      gameCode: "",
      makerCode: "",
    };
  }
  const errors = [];
  let logoOk = true;
  for (let i = 0; i < NINTENDO_LOGO.length; i++) {
    if (rom[0x04 + i] !== NINTENDO_LOGO[i]) {
      logoOk = false;
      break;
    }
  }
  if (!logoOk) errors.push("nintendo logo mismatch");
  const fixedByte = rom[0xb2];
  if (fixedByte !== 0x96) errors.push("fixed byte 0xb2 is not 0x96");
  const complement = rom[0xbd];
  const expectedComplement = computeHeaderComplement(rom);
  if (complement !== expectedComplement) errors.push("header complement mismatch");
  const entryWord = (rom[0] | (rom[1] << 8) | (rom[2] << 16) | (rom[3] << 24)) >>> 0;
  const title = readAscii(rom, 0xa0, 12);
  const gameCode = readAscii(rom, 0xac, 4);
  const makerCode = readAscii(rom, 0xb0, 2);
  const unitCode = rom[0xb3];
  const deviceType = rom[0xb4];
  const softwareVersion = rom[0xbc];
  const entryOffset = ((entryWord & 0x00ffffff) + 2) * 4;
  return {
    valid: errors.length === 0,
    errors,
    logoOk,
    entryWord,
    entryOffset,
    title,
    gameCode,
    makerCode,
    unitCode,
    deviceType,
    softwareVersion,
    fixedByte,
    complement,
    expectedComplement,
    romSize: rom.length,
  };
}
export function detectSaveType(rom) {
  if (!rom || rom.length === 0) {
    return { type: "none", size: 0, marker: null };
  }
  const markers = [
    { text: "FLASH1M_V", type: "flash1m", size: 131072 },
    { text: "FLASH512_V", type: "flash512", size: 65536 },
    { text: "FLASH_V", type: "flash512", size: 65536 },
    { text: "EEPROM_V", type: "eeprom", size: 8192 },
    { text: "SRAM_F_V", type: "sram", size: 32768 },
    { text: "SRAM_V", type: "sram", size: 32768 },
  ];
  for (const marker of markers) {
    if (containsAscii(rom, marker.text)) {
      return { type: marker.type, size: marker.size, marker: marker.text };
    }
  }
  return { type: "sram", size: 32768, marker: null };
}
export function containsAscii(data, text) {
  const needle = [];
  for (let i = 0; i < text.length; i++) {
    needle.push(text.charCodeAt(i));
  }
  outer: for (let i = 0; i + needle.length <= data.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (data[i + j] !== needle[j]) continue outer;
    }
    return true;
  }
  return false;
}
export function makeCartridge(options = {}) {
  const size = options.size || 0x8000;
  const rom = new Uint8Array(size);
  const entryOffset = options.entryOffset === undefined ? 0xc0 : options.entryOffset;
  const branchOffset = Math.floor(entryOffset / 4) - 2;
  const entryWord = (0xea000000 | (branchOffset & 0x00ffffff)) >>> 0;
  rom[0] = entryWord & 0xff;
  rom[1] = (entryWord >> 8) & 0xff;
  rom[2] = (entryWord >> 16) & 0xff;
  rom[3] = (entryWord >> 24) & 0xff;
  for (let i = 0; i < NINTENDO_LOGO.length; i++) {
    rom[0x04 + i] = NINTENDO_LOGO[i];
  }
  const title = (options.title || "TEMPLEPAW").slice(0, 12);
  for (let i = 0; i < title.length; i++) {
    rom[0xa0 + i] = title.charCodeAt(i) & 0xff;
  }
  const gameCode = (options.gameCode || "TPWE").slice(0, 4);
  for (let i = 0; i < gameCode.length; i++) {
    rom[0xac + i] = gameCode.charCodeAt(i) & 0xff;
  }
  const makerCode = (options.makerCode || "01").slice(0, 2);
  for (let i = 0; i < makerCode.length; i++) {
    rom[0xb0 + i] = makerCode.charCodeAt(i) & 0xff;
  }
  rom[0xb2] = 0x96;
  rom[0xb3] = options.unitCode || 0;
  rom[0xb4] = options.deviceType || 0;
  rom[0xbc] = options.softwareVersion || 0;
  rom[0xbd] = computeHeaderComplement(rom);
  if (options.code) {
    rom.set(options.code.subarray ? options.code.subarray(0, size - entryOffset) : options.code, entryOffset);
  }
  if (options.saveMarker) {
    const markerOffset = options.markerOffset || 0x1000;
    for (let i = 0; i < options.saveMarker.length; i++) {
      if (markerOffset + i < rom.length) {
        rom[markerOffset + i] = options.saveMarker.charCodeAt(i);
      }
    }
  }
  return rom;
}
export class FlashMemory {
  constructor(size = 65536) {
    this.size = size;
    this.data = new Uint8Array(size);
    this.data.fill(0xff);
    this.bank = 0;
    this.state = 0;
    this.idMode = false;
    this.pendingCommand = 0;
  }
  bankOffset() {
    if (this.size <= 65536) return 0;
    return this.bank * 65536;
  }
  read(address) {
    const offset = address & 0xffff;
    if (this.idMode) {
      if (offset === 0) return this.size > 65536 ? 0x62 : 0x32;
      if (offset === 1) return this.size > 65536 ? 0x13 : 0x1b;
    }
    return this.data[this.bankOffset() + offset];
  }
  write(address, value) {
    const offset = address & 0xffff;
    const byte = value & 0xff;
    if (this.state === 0) {
      if (offset === 0x5555 && byte === 0xaa) {
        this.state = 1;
        return;
      }
      return;
    }
    if (this.state === 1) {
      if (offset === 0x2aaa && byte === 0x55) {
        this.state = 2;
        return;
      }
      this.state = 0;
      return;
    }
    if (this.state === 2) {
      if (offset === 0x5555) {
        this.handleCommand(byte);
        return;
      }
      this.state = 0;
      return;
    }
    if (this.state === 3) {
      this.data[this.bankOffset() + offset] = byte;
      this.state = 0;
      return;
    }
    if (this.state === 4) {
      if (offset === 0x0000) {
        this.bank = byte & 1;
      }
      this.state = 0;
      return;
    }
    if (this.state === 5) {
      if (offset === 0x5555 && byte === 0xaa) {
        this.state = 6;
        return;
      }
      this.state = 0;
      return;
    }
    if (this.state === 6) {
      if (offset === 0x2aaa && byte === 0x55) {
        this.state = 7;
        return;
      }
      this.state = 0;
      return;
    }
    if (this.state === 7) {
      if (byte === 0x10 && offset === 0x5555) {
        this.data.fill(0xff);
      } else if (byte === 0x30) {
        const sectorBase = this.bankOffset() + (offset & 0xf000);
        for (let i = 0; i < 0x1000; i++) {
          this.data[sectorBase + i] = 0xff;
        }
      }
      this.state = 0;
      return;
    }
  }
  handleCommand(byte) {
    if (byte === 0x90) {
      this.idMode = true;
      this.state = 0;
      return;
    }
    if (byte === 0xf0) {
      this.idMode = false;
      this.state = 0;
      return;
    }
    if (byte === 0xa0) {
      this.state = 3;
      return;
    }
    if (byte === 0xb0) {
      this.state = 4;
      return;
    }
    if (byte === 0x80) {
      this.state = 5;
      return;
    }
    this.state = 0;
  }
  snapshot() {
    return {
      size: this.size,
      data: new Uint8Array(this.data),
      bank: this.bank,
      idMode: this.idMode,
    };
  }
  restore(snapshot) {
    if (!snapshot) return false;
    if (snapshot.data) {
      this.data.fill(0xff);
      this.data.set(snapshot.data.subarray(0, this.size));
    }
    this.bank = snapshot.bank || 0;
    this.idMode = !!snapshot.idMode;
    this.state = 0;
    return true;
  }
}
export class EepromMemory {
  constructor(size = 8192) {
    this.size = size;
    this.data = new Uint8Array(size);
    this.data.fill(0xff);
    this.addressBits = size > 512 ? 14 : 6;
    this.resetState();
  }
  resetState() {
    this.state = "idle";
    this.bitBuffer = [];
    this.command = 0;
    this.address = 0;
    this.readBuffer = [];
    this.readPosition = 0;
  }
  writeBit(bit) {
    const value = bit & 1;
    if (this.state === "idle") {
      this.bitBuffer = [value];
      this.state = "command";
      return;
    }
    if (this.state === "command") {
      this.bitBuffer.push(value);
      if (this.bitBuffer.length === 2) {
        this.command = (this.bitBuffer[0] << 1) | this.bitBuffer[1];
        this.bitBuffer = [];
        this.state = "address";
      }
      return;
    }
    if (this.state === "address") {
      this.bitBuffer.push(value);
      if (this.bitBuffer.length === this.addressBits) {
        let address = 0;
        for (const b of this.bitBuffer) {
          address = (address << 1) | b;
        }
        this.address = address;
        this.bitBuffer = [];
        if (this.command === 3) {
          this.state = "readDummy";
        } else if (this.command === 2) {
          this.state = "writeData";
        } else {
          this.resetState();
        }
      }
      return;
    }
    if (this.state === "writeData") {
      this.bitBuffer.push(value);
      if (this.bitBuffer.length === 64) {
        const base = (this.address * 8) % this.size;
        for (let byteIndex = 0; byteIndex < 8; byteIndex++) {
          let byte = 0;
          for (let bitIndex = 0; bitIndex < 8; bitIndex++) {
            byte = (byte << 1) | this.bitBuffer[byteIndex * 8 + bitIndex];
          }
          this.data[(base + byteIndex) % this.size] = byte;
        }
        this.state = "writeEnd";
        this.bitBuffer = [];
      }
      return;
    }
    if (this.state === "writeEnd") {
      this.resetState();
      return;
    }
    if (this.state === "readDummy") {
      const base = (this.address * 8) % this.size;
      this.readBuffer = [0, 0, 0, 0];
      for (let byteIndex = 0; byteIndex < 8; byteIndex++) {
        const byte = this.data[(base + byteIndex) % this.size];
        for (let bitIndex = 7; bitIndex >= 0; bitIndex--) {
          this.readBuffer.push((byte >> bitIndex) & 1);
        }
      }
      this.readPosition = 0;
      this.state = "reading";
      return;
    }
  }
  readBit() {
    if (this.state !== "reading") return 1;
    if (this.readPosition >= this.readBuffer.length) {
      this.resetState();
      return 1;
    }
    const bit = this.readBuffer[this.readPosition];
    this.readPosition++;
    if (this.readPosition >= this.readBuffer.length) {
      this.resetState();
    }
    return bit;
  }
  snapshot() {
    return { size: this.size, data: new Uint8Array(this.data) };
  }
  restore(snapshot) {
    if (!snapshot) return false;
    if (snapshot.data) {
      this.data.fill(0xff);
      this.data.set(snapshot.data.subarray(0, this.size));
    }
    this.resetState();
    return true;
  }
}
export class Cartridge {
  constructor(romData) {
    this.rom = romData instanceof Uint8Array ? new Uint8Array(romData) : Uint8Array.from(romData || []);
    this.header = parseCartridgeHeader(this.rom);
    this.saveInfo = detectSaveType(this.rom);
    this.sram = new Uint8Array(65536);
    this.sram.fill(0xff);
    this.flash = null;
    this.eeprom = null;
    if (this.saveInfo.type === "flash512") {
      this.flash = new FlashMemory(65536);
    }
    if (this.saveInfo.type === "flash1m") {
      this.flash = new FlashMemory(131072);
    }
    if (this.saveInfo.type === "eeprom") {
      this.eeprom = new EepromMemory(this.saveInfo.size);
    }
  }
  isValid() {
    return this.header.valid;
  }
  title() {
    return this.header.title;
  }
  saveData() {
    if (this.flash) return new Uint8Array(this.flash.data);
    if (this.eeprom) return new Uint8Array(this.eeprom.data);
    return new Uint8Array(this.sram.subarray(0, this.saveInfo.size || 32768));
  }
  loadSaveData(data) {
    const src = data instanceof Uint8Array ? data : Uint8Array.from(data);
    if (this.flash) {
      this.flash.data.fill(0xff);
      this.flash.data.set(src.subarray(0, this.flash.size));
      return true;
    }
    if (this.eeprom) {
      this.eeprom.data.fill(0xff);
      this.eeprom.data.set(src.subarray(0, this.eeprom.size));
      return true;
    }
    this.sram.fill(0xff);
    this.sram.set(src.subarray(0, this.sram.length));
    return true;
  }
  checksumRom() {
    let hash = 0x811c9dc5;
    for (let i = 0; i < this.rom.length; i++) {
      hash ^= this.rom[i];
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash >>> 0;
  }
}
