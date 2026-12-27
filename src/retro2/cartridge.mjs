import { U8, crc32, asciiToBytes, readU16LE, writeU16LE, writeU32LE, readU32LE } from "./util.mjs";
export const CART_MAGIC = "PAW2";
export const HEADER_SIZE = 16;
export const PRG_BANK_SIZE = 0x4000;
export const CHR_BANK_SIZE = 0x2000;
export const MAPPER_NAMES = {
  0: "NROM-Paw",
  1: "MMC1-Paw",
  2: "UxROM-Paw",
  3: "CNROM-Paw",
  4: "MMC3-Paw",
  5: "AxROM-Paw",
  7: "ColorDreams-Paw",
  9: "PawBank16",
};
export class CartridgeError extends Error {
  constructor(message) {
    super(message);
    this.name = "CartridgeError";
  }
}
export function buildCartridgeImage(options) {
  const prg = options.prg;
  const chr = options.chr || new Uint8Array(0);
  const mapper = options.mapper || 0;
  const mirroring = options.mirroring || 0;
  const battery = options.battery ? 1 : 0;
  const title = options.title || "";
  const prgBanks = Math.max(1, Math.ceil(prg.length / PRG_BANK_SIZE));
  const chrBanks = Math.ceil(chr.length / CHR_BANK_SIZE);
  const header = new Uint8Array(HEADER_SIZE);
  header.set(asciiToBytes(CART_MAGIC), 0);
  header[4] = prgBanks;
  header[5] = chrBanks;
  header[6] = ((mapper & 0x0f) << 4) | (battery << 1) | (mirroring & 1);
  header[7] = mapper & 0xf0;
  header[8] = options.prgRamBanks || 1;
  header[9] = options.region || 0;
  writeU32LE(header, 10, crc32(prg));
  header[14] = Math.min(title.length, 255);
  header[15] = 2;
  const paddedPrg = new Uint8Array(prgBanks * PRG_BANK_SIZE);
  paddedPrg.set(prg.subarray(0, paddedPrg.length));
  const paddedChr = new Uint8Array(chrBanks * CHR_BANK_SIZE);
  paddedChr.set(chr.subarray(0, paddedChr.length));
  const titleBytes = asciiToBytes(title.slice(0, 255));
  const image = new Uint8Array(HEADER_SIZE + titleBytes.length + paddedPrg.length + paddedChr.length);
  image.set(header, 0);
  image.set(titleBytes, HEADER_SIZE);
  image.set(paddedPrg, HEADER_SIZE + titleBytes.length);
  image.set(paddedChr, HEADER_SIZE + titleBytes.length + paddedPrg.length);
  return image;
}
export function parseHeader(image) {
  if (image.length < HEADER_SIZE) throw new CartridgeError("image too small for header");
  const magic = String.fromCharCode(image[0], image[1], image[2], image[3]);
  if (magic !== CART_MAGIC) throw new CartridgeError(`bad magic ${magic}, expected ${CART_MAGIC}`);
  const prgBanks = image[4];
  const chrBanks = image[5];
  const mapper = (image[6] >> 4) | (image[7] & 0xf0);
  const mirroring = image[6] & 1;
  const battery = (image[6] & 2) !== 0;
  const prgRamBanks = image[8] || 1;
  const region = image[9];
  const prgCrc = readU32LE(image, 10);
  const titleLength = image[14];
  const version = image[15];
  if (prgBanks === 0) throw new CartridgeError("cartridge has no PRG banks");
  const expected = HEADER_SIZE + titleLength + prgBanks * PRG_BANK_SIZE + chrBanks * CHR_BANK_SIZE;
  if (image.length < expected) {
    throw new CartridgeError(`truncated image: ${image.length} < ${expected}`);
  }
  let title = "";
  for (let i = 0; i < titleLength; i += 1) title += String.fromCharCode(image[HEADER_SIZE + i]);
  return { magic, prgBanks, chrBanks, mapper, mirroring, battery, prgRamBanks, region, prgCrc, titleLength, version, title };
}
class BaseMapper {
  constructor(cartridge) {
    this.cart = cartridge;
  }
  reset() {}
  read(offset, address) {
    return this.cart.readPrg(offset % this.cart.prg.length);
  }
  peek(offset, address) {
    return this.read(offset, address);
  }
  write(offset, value, address) {}
  chrRead(offset) {
    if (this.cart.chr.length === 0) return this.cart.chrRam[offset % this.cart.chrRam.length];
    return this.cart.chr[offset % this.cart.chr.length];
  }
  chrWrite(offset, value) {
    if (this.cart.chr.length === 0) this.cart.chrRam[offset % this.cart.chrRam.length] = value & U8;
  }
  snapshot() {
    return {};
  }
  restore(state) {}
  irqPending() {
    return false;
  }
  scanline() {}
}
class NromMapper extends BaseMapper {
  read(offset) {
    if (this.cart.prg.length <= PRG_BANK_SIZE) {
      return this.cart.prg[offset % PRG_BANK_SIZE];
    }
    return this.cart.prg[offset % this.cart.prg.length];
  }
}
class UxromMapper extends BaseMapper {
  constructor(cartridge) {
    super(cartridge);
    this.bank = 0;
  }
  reset() {
    this.bank = 0;
  }
  read(offset, address) {
    const bankCount = Math.floor(this.cart.prg.length / PRG_BANK_SIZE);
    if (address < 0xf000) {
      const bank = this.bank % bankCount;
      return this.cart.prg[bank * PRG_BANK_SIZE + (offset % PRG_BANK_SIZE)];
    }
    const lastBank = bankCount - 1;
    return this.cart.prg[lastBank * PRG_BANK_SIZE + (offset % PRG_BANK_SIZE)];
  }
  write(offset, value) {
    this.bank = value & 0x0f;
  }
  snapshot() {
    return { bank: this.bank };
  }
  restore(state) {
    this.bank = state.bank || 0;
  }
}
class CnromMapper extends BaseMapper {
  constructor(cartridge) {
    super(cartridge);
    this.chrBank = 0;
  }
  reset() {
    this.chrBank = 0;
  }
  write(offset, value) {
    this.chrBank = value & 3;
  }
  chrRead(offset) {
    if (this.cart.chr.length === 0) return super.chrRead(offset);
    const bankCount = Math.max(1, Math.floor(this.cart.chr.length / CHR_BANK_SIZE));
    const bank = this.chrBank % bankCount;
    return this.cart.chr[bank * CHR_BANK_SIZE + (offset % CHR_BANK_SIZE)];
  }
  snapshot() {
    return { chrBank: this.chrBank };
  }
  restore(state) {
    this.chrBank = state.chrBank || 0;
  }
}
class Mmc1Mapper extends BaseMapper {
  constructor(cartridge) {
    super(cartridge);
    this.shiftRegister = 0x10;
    this.control = 0x0c;
    this.chrBank0 = 0;
    this.chrBank1 = 0;
    this.prgBank = 0;
  }
  reset() {
    this.shiftRegister = 0x10;
    this.control = 0x0c;
    this.chrBank0 = 0;
    this.chrBank1 = 0;
    this.prgBank = 0;
  }
  write(offset, value, address) {
    if ((value & 0x80) !== 0) {
      this.shiftRegister = 0x10;
      this.control |= 0x0c;
      return;
    }
    const complete = (this.shiftRegister & 1) !== 0;
    this.shiftRegister = (this.shiftRegister >> 1) | ((value & 1) << 4);
    if (!complete) return;
    const data = this.shiftRegister & 0x1f;
    this.shiftRegister = 0x10;
    if (address < 0xe000) this.control = data;
    else if (address < 0xf000) this.chrBank0 = data;
    else if (address < 0xf800) this.chrBank1 = data;
    else this.prgBank = data & 0x0f;
  }
  prgMode() {
    return (this.control >> 2) & 3;
  }
  read(offset, address) {
    const bankCount = Math.floor(this.cart.prg.length / PRG_BANK_SIZE);
    const mode = this.prgMode();
    let bank;
    if (mode <= 1) {
      const bank32 = (this.prgBank & 0x0e) % bankCount;
      bank = bank32 + (address >= 0xf000 ? 1 : 0);
      bank = bank % bankCount;
    } else if (mode === 2) {
      bank = address < 0xf000 ? 0 : this.prgBank % bankCount;
    } else {
      bank = address < 0xf000 ? this.prgBank % bankCount : bankCount - 1;
    }
    return this.cart.prg[bank * PRG_BANK_SIZE + (offset % PRG_BANK_SIZE)];
  }
  chrRead(offset) {
    if (this.cart.chr.length === 0) return super.chrRead(offset);
    const chrMode = (this.control >> 4) & 1;
    const half = CHR_BANK_SIZE / 2;
    let bank;
    if (chrMode === 0) {
      bank = (this.chrBank0 & 0x1e) + (offset >= half ? 1 : 0);
    } else {
      bank = offset < half ? this.chrBank0 : this.chrBank1;
    }
    const bankCount = Math.max(1, Math.floor(this.cart.chr.length / half));
    return this.cart.chr[(bank % bankCount) * half + (offset % half)];
  }
  snapshot() {
    return {
      shiftRegister: this.shiftRegister, control: this.control,
      chrBank0: this.chrBank0, chrBank1: this.chrBank1, prgBank: this.prgBank,
    };
  }
  restore(state) {
    Object.assign(this, state);
  }
}
class Mmc3Mapper extends BaseMapper {
  constructor(cartridge) {
    super(cartridge);
    this.bankSelect = 0;
    this.registers = new Uint8Array(8);
    this.mirroring = 0;
    this.prgRamProtect = 0;
    this.irqLatch = 0;
    this.irqCounter = 0;
    this.irqEnabled = false;
    this.irqReload = false;
    this.irqFlag = false;
  }
  reset() {
    this.bankSelect = 0;
    this.registers.fill(0);
    this.irqCounter = 0;
    this.irqEnabled = false;
    this.irqFlag = false;
  }
  write(offset, value, address) {
    if (address >= 0xd000 && address < 0xe000) {
      if ((address & 1) === 0) this.bankSelect = value;
      else this.registers[this.bankSelect & 7] = value;
    } else if (address >= 0xe000 && address < 0xf000) {
      if ((address & 1) === 0) this.mirroring = value & 1;
      else this.prgRamProtect = value;
    } else if (address >= 0xf000 && address < 0xf800) {
      if ((address & 1) === 0) this.irqLatch = value;
      else this.irqReload = true;
    } else if (address >= 0xf800) {
      if ((address & 1) === 0) {
        this.irqEnabled = false;
        this.irqFlag = false;
      } else {
        this.irqEnabled = true;
      }
    }
  }
  read(offset, address) {
    const bank8Count = Math.floor(this.cart.prg.length / 0x2000);
    const prgMode = (this.bankSelect >> 6) & 1;
    let bank8;
    if (address < 0xe000) bank8 = prgMode ? bank8Count - 2 : this.registers[6];
    else if (address < 0xf000) bank8 = this.registers[7];
    else if (address < 0xf800) bank8 = prgMode ? this.registers[6] : bank8Count - 2;
    else bank8 = bank8Count - 1;
    bank8 = ((bank8 % bank8Count) + bank8Count) % bank8Count;
    return this.cart.prg[bank8 * 0x2000 + (offset % 0x2000)];
  }
  chrRead(offset) {
    if (this.cart.chr.length === 0) return super.chrRead(offset);
    const chrMode = (this.bankSelect >> 7) & 1;
    const bank1kCount = Math.max(1, Math.floor(this.cart.chr.length / 0x400));
    const slot = Math.floor(offset / 0x400);
    let bank;
    if (chrMode === 0) {
      if (slot < 2) bank = (this.registers[0] & 0xfe) + slot;
      else if (slot < 4) bank = (this.registers[1] & 0xfe) + (slot - 2);
      else bank = this.registers[slot - 2];
    } else {
      if (slot < 4) bank = this.registers[slot + 2];
      else if (slot < 6) bank = (this.registers[0] & 0xfe) + (slot - 4);
      else bank = (this.registers[1] & 0xfe) + (slot - 6);
    }
    bank = ((bank % bank1kCount) + bank1kCount) % bank1kCount;
    return this.cart.chr[bank * 0x400 + (offset % 0x400)];
  }
  scanline() {
    if (this.irqCounter === 0 || this.irqReload) {
      this.irqCounter = this.irqLatch;
      this.irqReload = false;
    } else {
      this.irqCounter -= 1;
    }
    if (this.irqCounter === 0 && this.irqEnabled) this.irqFlag = true;
  }
  irqPending() {
    return this.irqFlag;
  }
  snapshot() {
    return {
      bankSelect: this.bankSelect, registers: Array.from(this.registers),
      mirroring: this.mirroring, irqLatch: this.irqLatch, irqCounter: this.irqCounter,
      irqEnabled: this.irqEnabled, irqReload: this.irqReload, irqFlag: this.irqFlag,
    };
  }
  restore(state) {
    this.bankSelect = state.bankSelect;
    this.registers.set(state.registers);
    this.mirroring = state.mirroring;
    this.irqLatch = state.irqLatch;
    this.irqCounter = state.irqCounter;
    this.irqEnabled = state.irqEnabled;
    this.irqReload = state.irqReload;
    this.irqFlag = state.irqFlag;
  }
}
class AxromMapper extends BaseMapper {
  constructor(cartridge) {
    super(cartridge);
    this.bank = 0;
    this.screen = 0;
  }
  reset() {
    this.bank = 0;
    this.screen = 0;
  }
  write(offset, value) {
    this.bank = value & 7;
    this.screen = (value >> 4) & 1;
  }
  read(offset) {
    const bank32Count = Math.max(1, Math.floor(this.cart.prg.length / 0x8000));
    const bank = this.bank % bank32Count;
    return this.cart.prg[bank * 0x8000 + (offset % 0x8000)];
  }
  snapshot() {
    return { bank: this.bank, screen: this.screen };
  }
  restore(state) {
    this.bank = state.bank || 0;
    this.screen = state.screen || 0;
  }
}
class PawBank16Mapper extends BaseMapper {
  constructor(cartridge) {
    super(cartridge);
    this.banks = [0, 1, 2, 3];
    this.chrBanks = [0, 1];
  }
  reset() {
    this.banks = [0, 1, 2, 3];
    this.chrBanks = [0, 1];
  }
  write(offset, value, address) {
    if (address >= 0xd000 && address < 0xd010) {
      const slot = address & 3;
      this.banks[slot] = value;
    } else if (address >= 0xd010 && address < 0xd020) {
      this.chrBanks[address & 1] = value;
    }
  }
  read(offset, address) {
    const slot = Math.min(3, Math.floor((address - 0xd000) / 0x1000));
    const bankCount = Math.max(1, Math.floor(this.cart.prg.length / 0x1000));
    const bank = this.banks[slot] % bankCount;
    return this.cart.prg[bank * 0x1000 + (offset % 0x1000)];
  }
  chrRead(offset) {
    if (this.cart.chr.length === 0) return super.chrRead(offset);
    const slot = offset < 0x1000 ? 0 : 1;
    const bankCount = Math.max(1, Math.floor(this.cart.chr.length / 0x1000));
    const bank = this.chrBanks[slot] % bankCount;
    return this.cart.chr[bank * 0x1000 + (offset % 0x1000)];
  }
  snapshot() {
    return { banks: [...this.banks], chrBanks: [...this.chrBanks] };
  }
  restore(state) {
    this.banks = [...state.banks];
    this.chrBanks = [...state.chrBanks];
  }
}
const MAPPER_CLASSES = {
  0: NromMapper,
  1: Mmc1Mapper,
  2: UxromMapper,
  3: CnromMapper,
  4: Mmc3Mapper,
  5: AxromMapper,
  7: UxromMapper,
  9: PawBank16Mapper,
};
export class Cartridge {
  constructor(image) {
    const header = parseHeader(image);
    this.header = header;
    this.mapperId = header.mapper;
    this.title = header.title;
    this.battery = header.battery;
    this.mirroring = header.mirroring;
    const prgStart = HEADER_SIZE + header.titleLength;
    const prgLength = header.prgBanks * PRG_BANK_SIZE;
    const chrStart = prgStart + prgLength;
    const chrLength = header.chrBanks * CHR_BANK_SIZE;
    this.prg = Uint8Array.from(image.subarray(prgStart, prgStart + prgLength));
    this.chr = Uint8Array.from(image.subarray(chrStart, chrStart + chrLength));
    this.chrRam = new Uint8Array(CHR_BANK_SIZE);
    this.prgRam = new Uint8Array(header.prgRamBanks * 0x2000);
    const MapperClass = MAPPER_CLASSES[this.mapperId];
    if (!MapperClass) throw new CartridgeError(`unsupported mapper ${this.mapperId}`);
    this.mapper = new MapperClass(this);
    this.resetVector = this.peekVector(0xfffc);
  }
  static fromImage(image) {
    return new Cartridge(image);
  }
  static build(options) {
    return new Cartridge(buildCartridgeImage(options));
  }
  reset() {
    this.mapper.reset();
  }
  readPrg(offset) {
    return this.prg[((offset % this.prg.length) + this.prg.length) % this.prg.length];
  }
  read(offset, address) {
    return this.mapper.read(offset, address);
  }
  peek(offset, address) {
    return this.mapper.peek(offset, address);
  }
  write(offset, value, address) {
    this.mapper.write(offset, value, address);
  }
  chrRead(offset) {
    return this.mapper.chrRead(offset);
  }
  chrWrite(offset, value) {
    this.mapper.chrWrite(offset, value);
  }
  peekVector(address) {
    const lo = this.peek(address - 0xd000, address);
    const hi = this.peek(address + 1 - 0xd000, address + 1);
    return lo | (hi << 8);
  }
  scanline() {
    this.mapper.scanline();
  }
  irqPending() {
    return this.mapper.irqPending();
  }
  verifyCrc() {
    return crc32(this.prg) === this.header.prgCrc;
  }
  describe() {
    return {
      title: this.title,
      mapper: this.mapperId,
      mapperName: MAPPER_NAMES[this.mapperId] || `mapper-${this.mapperId}`,
      prgBanks: this.header.prgBanks,
      chrBanks: this.header.chrBanks,
      prgBytes: this.prg.length,
      chrBytes: this.chr.length,
      battery: this.battery,
      mirroring: this.mirroring === 0 ? "horizontal" : "vertical",
      region: this.header.region === 0 ? "NTSC" : "PAL",
      resetVector: this.resetVector,
      crcOk: this.verifyCrc(),
    };
  }
  saveBattery() {
    return Uint8Array.from(this.prgRam);
  }
  loadBattery(bytes) {
    this.prgRam.set(bytes.subarray(0, this.prgRam.length));
  }
  snapshot() {
    return {
      mapper: this.mapper.snapshot(),
      chrRam: Uint8Array.from(this.chrRam),
      prgRam: Uint8Array.from(this.prgRam),
    };
  }
  restore(state) {
    this.mapper.restore(state.mapper || {});
    if (state.chrRam) this.chrRam.set(state.chrRam);
    if (state.prgRam) this.prgRam.set(state.prgRam);
  }
}
export function makeBlankPrg(banks = 2, fill = 0x01) {
  const prg = new Uint8Array(banks * PRG_BANK_SIZE);
  prg.fill(fill);
  const vectorOffset = prg.length - 4;
  writeU16LE(prg, vectorOffset, 0xd000);
  writeU16LE(prg, vectorOffset + 2, 0xd000);
  return prg;
}
