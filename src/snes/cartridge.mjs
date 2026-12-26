import { checksum16, mirrorAddress, u16 } from "./util.mjs";
export const MAPPER_LOROM = "LoROM";
export const MAPPER_HIROM = "HiROM";
export const MAPPER_EXHIROM = "ExHiROM";
const MAP_MODE_NAMES = new Map([
  [0x20, MAPPER_LOROM],
  [0x21, MAPPER_HIROM],
  [0x22, "LoROM+SA1"],
  [0x23, "LoROM+SA1"],
  [0x25, MAPPER_EXHIROM],
  [0x30, MAPPER_LOROM],
  [0x31, MAPPER_HIROM],
  [0x35, MAPPER_EXHIROM],
]);
const DESTINATION_NAMES = new Map([
  [0, "Japan"],
  [1, "USA"],
  [2, "Europe"],
  [3, "Sweden"],
  [4, "Finland"],
  [5, "Denmark"],
  [6, "France"],
  [7, "Netherlands"],
  [8, "Spain"],
  [9, "Germany"],
  [10, "Italy"],
  [11, "China"],
  [12, "Indonesia"],
  [13, "Korea"],
  [15, "Canada"],
  [16, "Brazil"],
  [17, "Australia"],
]);
export function stripCopierHeader(bytes) {
  const input = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes);
  if (input.length % 1024 === 512) return { rom: input.slice(512), hadHeader: true };
  return { rom: input.slice(), hadHeader: false };
}
export function scoreHeader(rom, offset) {
  if (offset + 64 > rom.length) return -Infinity;
  let score = 0;
  const title = rom.subarray(offset, offset + 21);
  for (const byte of title) {
    if (byte >= 0x20 && byte < 0x7f) score += 2;
    else if (byte === 0) score -= 1;
    else score -= 4;
  }
  const mapMode = rom[offset + 0x15];
  if (MAP_MODE_NAMES.has(mapMode)) score += 24;
  const romSize = rom[offset + 0x17];
  if (romSize >= 5 && romSize <= 13) score += 8;
  const sramSize = rom[offset + 0x18];
  if (sramSize <= 8) score += 4;
  const checksum = rom[offset + 0x1e] | (rom[offset + 0x1f] << 8);
  const complement = rom[offset + 0x1c] | (rom[offset + 0x1d] << 8);
  if ((checksum ^ complement) === 0xffff) score += 32;
  const resetVector = rom[offset + 0x3c] | (rom[offset + 0x3d] << 8);
  if (resetVector >= 0x8000) score += 16;
  const irqVector = rom[offset + 0x3e] | (rom[offset + 0x3f] << 8);
  if (irqVector >= 0x8000) score += 4;
  const nmiVector = rom[offset + 0x3a] | (rom[offset + 0x3b] << 8);
  if (nmiVector >= 0x8000) score += 4;
  return score;
}
export function parseHeader(rom, offset, mapper) {
  const titleBytes = rom.subarray(offset, offset + 21);
  const title = [...titleBytes].map((b) => (b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : " ")).join("").trimEnd();
  const mapMode = rom[offset + 0x15];
  const cartridgeType = rom[offset + 0x16];
  const romSizeCode = rom[offset + 0x17];
  const sramSizeCode = rom[offset + 0x18];
  const destinationCode = rom[offset + 0x19];
  const licensee = rom[offset + 0x1a];
  const version = rom[offset + 0x1b];
  const checksumComplement = rom[offset + 0x1c] | (rom[offset + 0x1d] << 8);
  const checksum = rom[offset + 0x1e] | (rom[offset + 0x1f] << 8);
  const vectors = {};
  const vectorNames = ["cop", "brk", "abort", "nmi", "resetNative", "irq"];
  for (let i = 0; i < vectorNames.length; i++) {
    const at = offset + 0x24 + i * 2;
    vectors[vectorNames[i]] = rom[at] | (rom[at + 1] << 8);
  }
  const emulationVectors = {};
  const emuNames = ["cop", "unused", "abort", "nmi", "reset", "irqBrk"];
  for (let i = 0; i < emuNames.length; i++) {
    const at = offset + 0x34 + i * 2;
    emulationVectors[emuNames[i]] = rom[at] | (rom[at + 1] << 8);
  }
  return {
    title,
    mapper,
    headerOffset: offset,
    mapMode,
    fastRom: (mapMode & 0x10) !== 0,
    cartridgeType,
    hasSram: cartridgeType === 2 || cartridgeType === 5 || sramSizeCode > 0,
    hasBattery: cartridgeType === 2 || cartridgeType === 5 || cartridgeType === 6,
    hasDsp: [3, 4, 5, 6].includes(cartridgeType),
    romSizeCode,
    declaredRomBytes: romSizeCode ? 1024 << romSizeCode : 0,
    sramSizeCode,
    sramBytes: sramSizeCode ? 1024 << sramSizeCode : 0,
    destinationCode,
    destination: DESTINATION_NAMES.get(destinationCode) ?? `unknown-${destinationCode}`,
    licensee,
    version,
    checksum,
    checksumComplement,
    checksumPairValid: (checksum ^ checksumComplement) === 0xffff,
    vectors,
    emulationVectors,
  };
}
export function detectMapper(rom) {
  const candidates = [
    { mapper: MAPPER_LOROM, offset: 0x7fc0, score: scoreHeader(rom, 0x7fc0) },
    { mapper: MAPPER_HIROM, offset: 0xffc0, score: scoreHeader(rom, 0xffc0) },
    { mapper: MAPPER_EXHIROM, offset: 0x40ffc0, score: scoreHeader(rom, 0x40ffc0) },
  ];
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0];
}
export class Cartridge {
  constructor(bytes, options = {}) {
    const { rom, hadHeader } = stripCopierHeader(bytes);
    if (rom.length < 0x8000) throw new Error("ROM image too small for SNES cartridge");
    this.rom = rom;
    this.hadCopierHeader = hadHeader;
    const detected = options.mapper
      ? { mapper: options.mapper, offset: options.mapper === MAPPER_LOROM ? 0x7fc0 : 0xffc0, score: 0 }
      : detectMapper(rom);
    this.mapper = detected.mapper;
    this.headerScore = detected.score;
    this.header = parseHeader(rom, detected.offset, detected.mapper);
    const sramBytes = options.sramBytes ?? this.header.sramBytes;
    this.sram = new Uint8Array(Math.max(0, sramBytes));
    if (options.sram) this.sram.set(options.sram.subarray(0, this.sram.length));
    this.sramDirty = false;
  }
  get title() {
    return this.header.title;
  }
  get resetVector() {
    return this.header.emulationVectors.reset || 0x8000;
  }
  get nmiVector() {
    return this.header.vectors.nmi || this.header.emulationVectors.nmi;
  }
  get irqVector() {
    return this.header.vectors.irq || this.header.emulationVectors.irqBrk;
  }
  computedChecksum() {
    return checksum16(this.rom);
  }
  checksumMatches() {
    return this.computedChecksum() === this.header.checksum;
  }
  romOffset(bank, addr) {
    const b = bank & 0x7f;
    if (this.mapper === MAPPER_LOROM) {
      if (addr < 0x8000) return -1;
      const offset = (b << 15) | (addr & 0x7fff);
      return mirrorAddress(offset, this.rom.length);
    }
    if (this.mapper === MAPPER_EXHIROM) {
      const highBank = (bank & 0x80) !== 0;
      const base = highBank ? 0x400000 : 0;
      if (!highBank && addr < 0x8000) return -1;
      const offset = base + ((b & 0x3f) << 16) + addr;
      return mirrorAddress(offset, this.rom.length);
    }
    if ((bank & 0x40) !== 0 || addr >= 0x8000) {
      const offset = ((b & 0x3f) << 16) | addr;
      return mirrorAddress(offset, this.rom.length);
    }
    return -1;
  }
  isRomAddress(bank, addr) {
    return this.romOffset(bank, addr) >= 0;
  }
  readRom(bank, addr) {
    const offset = this.romOffset(bank, addr);
    if (offset < 0) return 0xff;
    return this.rom[offset];
  }
  sramOffset(bank, addr) {
    if (this.sram.length === 0) return -1;
    const b = bank & 0xff;
    if (this.mapper === MAPPER_LOROM) {
      if (b >= 0x70 && b <= 0x7d && addr < 0x8000) {
        return mirrorAddress(((b - 0x70) << 15) | addr, this.sram.length);
      }
      if (b >= 0xf0 && b <= 0xfd && addr < 0x8000) {
        return mirrorAddress(((b - 0xf0) << 15) | addr, this.sram.length);
      }
      return -1;
    }
    if (((b >= 0x20 && b <= 0x3f) || (b >= 0xa0 && b <= 0xbf)) && addr >= 0x6000 && addr < 0x8000) {
      return mirrorAddress((((b & 0x1f)) << 13) | (addr - 0x6000), this.sram.length);
    }
    return -1;
  }
  readSram(bank, addr) {
    const offset = this.sramOffset(bank, addr);
    return offset < 0 ? null : this.sram[offset];
  }
  writeSram(bank, addr, value) {
    const offset = this.sramOffset(bank, addr);
    if (offset < 0) return false;
    this.sram[offset] = value & 0xff;
    this.sramDirty = true;
    return true;
  }
  read(bank, addr) {
    const sramValue = this.readSram(bank, addr);
    if (sramValue !== null) return sramValue;
    return this.readRom(bank, addr);
  }
  write(bank, addr, value) {
    return this.writeSram(bank, addr, value);
  }
  describe() {
    return {
      title: this.title,
      mapper: this.mapper,
      romBytes: this.rom.length,
      sramBytes: this.sram.length,
      fastRom: this.header.fastRom,
      destination: this.header.destination,
      version: this.header.version,
      checksum: this.header.checksum,
      computedChecksum: this.computedChecksum(),
      checksumPairValid: this.header.checksumPairValid,
      hadCopierHeader: this.hadCopierHeader,
      resetVector: this.resetVector,
    };
  }
  snapshot() {
    return { mapper: this.mapper, sram: Array.from(this.sram), sramDirty: this.sramDirty };
  }
  restore(state) {
    if (state.mapper !== this.mapper) throw new Error("cartridge mapper mismatch in savestate");
    this.sram.set(state.sram.slice(0, this.sram.length));
    this.sramDirty = Boolean(state.sramDirty);
  }
}
export function buildSyntheticRom(options = {}) {
  const mapper = options.mapper ?? MAPPER_LOROM;
  const size = options.size ?? (mapper === MAPPER_LOROM ? 0x8000 : 0x10000);
  const rom = new Uint8Array(size);
  rom.fill(options.fill ?? 0xea);
  const headerOffset = mapper === MAPPER_LOROM ? 0x7fc0 : 0xffc0;
  const title = (options.title ?? "TEMPLEOS-PAW SNES").padEnd(21, " ").slice(0, 21);
  for (let i = 0; i < 21; i++) rom[headerOffset + i] = title.charCodeAt(i) & 0x7f;
  rom[headerOffset + 0x15] = mapper === MAPPER_LOROM ? 0x20 : 0x21;
  rom[headerOffset + 0x16] = options.sramBytes ? 2 : 0;
  rom[headerOffset + 0x17] = Math.max(5, Math.round(Math.log2(size / 1024)));
  rom[headerOffset + 0x18] = options.sramBytes ? Math.round(Math.log2(options.sramBytes / 1024)) : 0;
  rom[headerOffset + 0x19] = options.destination ?? 1;
  rom[headerOffset + 0x1a] = 0x01;
  rom[headerOffset + 0x1b] = options.version ?? 0;
  const reset = options.resetVector ?? 0x8000;
  const nmi = options.nmiVector ?? 0x8100;
  const irq = options.irqVector ?? 0x8200;
  const putVector = (at, value) => {
    rom[at] = value & 0xff;
    rom[at + 1] = (value >> 8) & 0xff;
  };
  putVector(headerOffset + 0x24, irq);
  putVector(headerOffset + 0x26, irq);
  putVector(headerOffset + 0x28, irq);
  putVector(headerOffset + 0x2a, nmi);
  putVector(headerOffset + 0x2c, reset);
  putVector(headerOffset + 0x2e, irq);
  putVector(headerOffset + 0x34, irq);
  putVector(headerOffset + 0x36, 0);
  putVector(headerOffset + 0x38, irq);
  putVector(headerOffset + 0x3a, nmi);
  putVector(headerOffset + 0x3c, reset);
  putVector(headerOffset + 0x3e, irq);
  if (options.program) {
    const programOffset = mapper === MAPPER_LOROM ? (reset & 0x7fff) : reset;
    rom.set(options.program.subarray(0, Math.max(0, size - programOffset)), programOffset);
  }
  rom[headerOffset + 0x1c] = 0;
  rom[headerOffset + 0x1d] = 0;
  rom[headerOffset + 0x1e] = 0;
  rom[headerOffset + 0x1f] = 0;
  const sum = (checksum16(rom) + 510) & 0xffff;
  const complement = u16(~sum);
  rom[headerOffset + 0x1c] = complement & 0xff;
  rom[headerOffset + 0x1d] = (complement >> 8) & 0xff;
  rom[headerOffset + 0x1e] = sum & 0xff;
  rom[headerOffset + 0x1f] = (sum >> 8) & 0xff;
  return rom;
}
