export function readAscii(bytes, offset, length) {
  let out = "";
  for (let i = 0; i < length; i++) {
    const c = bytes[offset + i] ?? 0;
    out += c >= 0x20 && c < 0x7f ? String.fromCharCode(c) : " ";
  }
  return out.trim();
}
export function writeAscii(bytes, offset, length, text) {
  const padded = String(text).padEnd(length, " ").slice(0, length);
  for (let i = 0; i < length; i++) bytes[offset + i] = padded.charCodeAt(i) & 0x7f;
}
export function readU32(bytes, offset) {
  return (((bytes[offset] ?? 0) << 24) | ((bytes[offset + 1] ?? 0) << 16) |
    ((bytes[offset + 2] ?? 0) << 8) | (bytes[offset + 3] ?? 0)) >>> 0;
}
export function readU16(bytes, offset) {
  return (((bytes[offset] ?? 0) << 8) | (bytes[offset + 1] ?? 0)) & 0xffff;
}
export function writeU32(bytes, offset, value) {
  bytes[offset] = (value >>> 24) & 0xff;
  bytes[offset + 1] = (value >>> 16) & 0xff;
  bytes[offset + 2] = (value >>> 8) & 0xff;
  bytes[offset + 3] = value & 0xff;
}
export function writeU16(bytes, offset, value) {
  bytes[offset] = (value >>> 8) & 0xff;
  bytes[offset + 1] = value & 0xff;
}
export function computeChecksum(rom) {
  let sum = 0;
  for (let i = 0x200; i + 1 < rom.length; i += 2) {
    sum = (sum + ((rom[i] << 8) | rom[i + 1])) & 0xffff;
  }
  if (rom.length > 0x200 && rom.length % 2 === 1) {
    sum = (sum + (rom[rom.length - 1] << 8)) & 0xffff;
  }
  return sum;
}
export function parseRegionCodes(text) {
  const regions = [];
  const map = { J: "Japan", U: "USA", E: "Europe", A: "Asia", B: "Brazil", K: "Korea", "4": "NTSC", "8": "PAL" };
  for (const ch of text.toUpperCase()) {
    if (map[ch] && !regions.includes(map[ch])) regions.push(map[ch]);
  }
  return regions;
}
export function parseIoSupport(text) {
  const devices = [];
  const map = {
    J: "3-button pad", "6": "6-button pad", "0": "Master System pad", A: "analog joystick",
    M: "mouse", L: "light gun", "4": "Team Player", G: "Menacer", K: "keyboard",
    R: "RS-232", P: "printer", C: "CD-ROM", F: "floppy", D: "download",
  };
  for (const ch of text.toUpperCase()) {
    if (map[ch] && !devices.includes(map[ch])) devices.push(map[ch]);
  }
  return devices;
}
export class Cartridge {
  constructor(rom) {
    if (!(rom instanceof Uint8Array)) throw new TypeError("cartridge ROM must be Uint8Array");
    if (rom.length < 0x200) throw new RangeError("cartridge ROM smaller than 512-byte header area");
    this.rom = rom;
    this.sramEnabled = false;
    this.header = this.parseHeader();
    const sramSize = this.header.hasSram
      ? Math.max(0, this.header.sramEnd - this.header.sramStart + 1) : 0;
    this.sram = new Uint8Array(Math.min(sramSize, 0x10000));
    this.sramDirty = false;
  }
  parseHeader() {
    const r = this.rom;
    const sramMagic = readAscii(r, 0x1b0, 2);
    const sramType = r[0x1b2] ?? 0;
    const header = {
      systemType: readAscii(r, 0x100, 16),
      copyright: readAscii(r, 0x110, 16),
      domesticTitle: readAscii(r, 0x120, 48),
      internationalTitle: readAscii(r, 0x150, 48),
      serialNumber: readAscii(r, 0x180, 14),
      checksum: readU16(r, 0x18e),
      ioSupport: readAscii(r, 0x190, 16),
      romStart: readU32(r, 0x1a0),
      romEnd: readU32(r, 0x1a4),
      ramStart: readU32(r, 0x1a8),
      ramEnd: readU32(r, 0x1ac),
      hasSram: sramMagic === "RA",
      sramType,
      sramBatteryBacked: (sramType & 0x40) !== 0,
      sramEvenOnly: (sramType & 0x20) !== 0,
      sramStart: readU32(r, 0x1b4),
      sramEnd: readU32(r, 0x1b8),
      modemSupport: readAscii(r, 0x1bc, 12),
      memo: readAscii(r, 0x1c8, 40),
      regionCodes: readAscii(r, 0x1f0, 16),
    };
    header.regions = parseRegionCodes(header.regionCodes);
    header.devices = parseIoSupport(header.ioSupport);
    header.computedChecksum = computeChecksum(r);
    header.checksumValid = header.checksum === header.computedChecksum;
    header.isMegaDrive = /SEGA MEGA DRIVE|SEGA GENESIS/i.test(header.systemType);
    return header;
  }
  get size() { return this.rom.length; }
  read8(address) {
    const a = address & 0x3fffff;
    if (this.sramEnabled && this.header.hasSram && a >= this.header.sramStart && a <= this.header.sramEnd) {
      const index = this.header.sramEvenOnly ? (a - this.header.sramStart) >> 1 : a - this.header.sramStart;
      return this.sram[index % Math.max(1, this.sram.length)] ?? 0xff;
    }
    return a < this.rom.length ? this.rom[a] : 0xff;
  }
  read16(address) {
    return ((this.read8(address) << 8) | this.read8(address + 1)) & 0xffff;
  }
  write8(address, value) {
    const a = address & 0x3fffff;
    if (a === 0xa130f1 || (address & 0xffffff) === 0xa130f1) {
      this.sramEnabled = (value & 1) !== 0;
      return;
    }
    if (this.sramEnabled && this.header.hasSram && a >= this.header.sramStart && a <= this.header.sramEnd) {
      const index = this.header.sramEvenOnly ? (a - this.header.sramStart) >> 1 : a - this.header.sramStart;
      if (this.sram.length > 0) {
        this.sram[index % this.sram.length] = value & 0xff;
        this.sramDirty = true;
      }
    }
  }
  write16(address, value) {
    this.write8(address, (value >>> 8) & 0xff);
    this.write8(address + 1, value & 0xff);
  }
  setSramEnabled(enabled) { this.sramEnabled = Boolean(enabled); }
  loadSram(bytes) {
    const n = Math.min(bytes.length, this.sram.length);
    this.sram.set(bytes.subarray(0, n));
    this.sramDirty = false;
  }
  saveSram() {
    this.sramDirty = false;
    return this.sram.slice();
  }
  initialStackPointer() { return readU32(this.rom, 0); }
  resetVector() { return readU32(this.rom, 4); }
  exceptionVector(number) { return readU32(this.rom, (number & 0xff) * 4); }
  describe() {
    const h = this.header;
    return {
      title: h.internationalTitle || h.domesticTitle,
      systemType: h.systemType,
      serialNumber: h.serialNumber,
      sizeBytes: this.rom.length,
      checksum: h.checksum,
      checksumValid: h.checksumValid,
      regions: h.regions.slice(),
      devices: h.devices.slice(),
      hasSram: h.hasSram,
      sramBytes: this.sram.length,
      batteryBacked: h.sramBatteryBacked,
    };
  }
}
export function buildRom(options = {}) {
  const size = options.size ?? 0x8000;
  if (size < 0x200 || size % 2 !== 0) throw new RangeError("ROM size must be even and at least 512");
  const rom = new Uint8Array(size);
  writeU32(rom, 0, options.stackPointer ?? 0x00ff0000);
  writeU32(rom, 4, options.resetVector ?? 0x200);
  for (let v = 2; v < 64; v++) writeU32(rom, v * 4, options.exceptionVector ?? 0x200);
  writeAscii(rom, 0x100, 16, options.systemType ?? "SEGA MEGA DRIVE ");
  writeAscii(rom, 0x110, 16, options.copyright ?? "(C)SEGA 2026.DEC");
  writeAscii(rom, 0x120, 48, options.domesticTitle ?? "TEMPLEOS-PAW GENESIS");
  writeAscii(rom, 0x150, 48, options.internationalTitle ?? options.domesticTitle ?? "TEMPLEOS-PAW GENESIS");
  writeAscii(rom, 0x180, 14, options.serialNumber ?? "GM T-000001-00");
  writeAscii(rom, 0x190, 16, options.ioSupport ?? "J6");
  writeU32(rom, 0x1a0, 0);
  writeU32(rom, 0x1a4, size - 1);
  writeU32(rom, 0x1a8, 0xff0000);
  writeU32(rom, 0x1ac, 0xffffff);
  if (options.sramBytes) {
    writeAscii(rom, 0x1b0, 2, "RA");
    rom[0x1b2] = 0xf8;
    rom[0x1b3] = 0x20;
    writeU32(rom, 0x1b4, 0x200000);
    writeU32(rom, 0x1b8, 0x200000 + options.sramBytes * 2 - 1);
  }
  writeAscii(rom, 0x1c8, 40, options.memo ?? "");
  writeAscii(rom, 0x1f0, 16, options.regionCodes ?? "JUE");
  if (options.program) rom.set(options.program.subarray(0, size - 0x200), 0x200);
  if (options.code) {
    for (const [offset, bytes] of Object.entries(options.code)) {
      rom.set(bytes, Number(offset));
    }
  }
  writeU16(rom, 0x18e, computeChecksum(rom));
  return rom;
}
export function fixChecksum(rom) {
  const copy = rom.slice();
  writeU16(copy, 0x18e, computeChecksum(copy));
  return copy;
}
export function detectRomFormat(bytes) {
  if (bytes.length >= 0x110 && /SEGA/i.test(readAscii(bytes, 0x100, 16))) return "raw";
  if (bytes.length > 512 && bytes.length % 16384 === 512) return "smd-interleaved";
  return "unknown";
}
export function deinterleaveSmd(bytes) {
  const body = bytes.subarray(512);
  const out = new Uint8Array(body.length);
  const block = 16384;
  for (let base = 0; base < body.length; base += block) {
    const chunk = Math.min(block, body.length - base);
    const half = chunk >> 1;
    for (let i = 0; i < half; i++) {
      out[base + i * 2 + 1] = body[base + i];
      out[base + i * 2] = body[base + half + i];
    }
  }
  return out;
}
export function loadCartridge(bytes) {
  const format = detectRomFormat(bytes);
  const rom = format === "smd-interleaved" ? deinterleaveSmd(bytes) : bytes.slice();
  return new Cartridge(rom);
}
