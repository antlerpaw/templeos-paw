import { Cartridge } from "./cartridge.mjs";

export const MEMORY_REGIONS = Object.freeze([
  { name: "ROM bank 0", start: 0x0000, end: 0x3fff },
  { name: "ROM bank N", start: 0x4000, end: 0x7fff },
  { name: "VRAM", start: 0x8000, end: 0x9fff },
  { name: "External RAM", start: 0xa000, end: 0xbfff },
  { name: "WRAM", start: 0xc000, end: 0xcfff },
  { name: "WRAM bank", start: 0xd000, end: 0xdfff },
  { name: "Echo RAM", start: 0xe000, end: 0xfdff },
  { name: "OAM", start: 0xfe00, end: 0xfe9f },
  { name: "Unusable", start: 0xfea0, end: 0xfeff },
  { name: "I/O", start: 0xff00, end: 0xff7f },
  { name: "HRAM", start: 0xff80, end: 0xfffe },
  { name: "IE", start: 0xffff, end: 0xffff },
]);

export function regionFor(address) {
  const found = MEMORY_REGIONS.find((r) => address >= r.start && address <= r.end);
  return found ? found.name : "Unknown";
}

const DMG_IO_DEFAULTS = new Map([
  [0xff00, 0xcf],
  [0xff01, 0x00],
  [0xff02, 0x7e],
  [0xff04, 0xab],
  [0xff05, 0x00],
  [0xff06, 0x00],
  [0xff07, 0xf8],
  [0xff0f, 0xe1],
  [0xff10, 0x80],
  [0xff11, 0xbf],
  [0xff12, 0xf3],
  [0xff14, 0xbf],
  [0xff16, 0x3f],
  [0xff17, 0x00],
  [0xff19, 0xbf],
  [0xff1a, 0x7f],
  [0xff1b, 0xff],
  [0xff1c, 0x9f],
  [0xff1e, 0xbf],
  [0xff20, 0xff],
  [0xff21, 0x00],
  [0xff22, 0x00],
  [0xff23, 0xbf],
  [0xff24, 0x77],
  [0xff25, 0xf3],
  [0xff26, 0xf1],
  [0xff40, 0x91],
  [0xff42, 0x00],
  [0xff43, 0x00],
  [0xff45, 0x00],
  [0xff47, 0xfc],
  [0xff48, 0xff],
  [0xff49, 0xff],
  [0xff4a, 0x00],
  [0xff4b, 0x00],
]);

export class MMU {
  constructor() {
    this.cartridge = null;
    this.vram = new Uint8Array(0x2000);
    this.wram = new Uint8Array(0x2000);
    this.oam = new Uint8Array(0x00a0);
    this.hram = new Uint8Array(0x007f);
    this.io = new Uint8Array(0x0080);
    this.ie = 0;
    this.ioRead = null;
    this.ioWrite = null;
    this.ppuMode = 0;
    this.lcdEnabled = true;
    this.dmaActive = false;
    this.dmaSource = 0;
    this.dmaIndex = 0;
    this.dmaDelay = 0;
    this.reset();
  }

  loadCartridge(bytes) {
    this.cartridge = bytes instanceof Cartridge ? bytes : new Cartridge(bytes);
    return this.cartridge;
  }

  reset() {
    this.vram.fill(0);
    this.wram.fill(0);
    this.oam.fill(0);
    this.hram.fill(0);
    this.io.fill(0xff);
    for (const [address, value] of DMG_IO_DEFAULTS) {
      this.io[address - 0xff00] = value;
    }
    this.ie = 0x00;
    this.dmaActive = false;
    this.dmaSource = 0;
    this.dmaIndex = 0;
    this.dmaDelay = 0;
    if (this.cartridge) this.cartridge.reset();
  }

  read(address) {
    address &= 0xffff;
    if (address < 0x8000) {
      return this.cartridge ? this.cartridge.readRom(address) : 0xff;
    }
    if (address < 0xa000) {
      if (this.lcdEnabled && this.ppuMode === 3) return 0xff;
      return this.vram[address - 0x8000];
    }
    if (address < 0xc000) {
      return this.cartridge ? this.cartridge.readRam(address - 0xa000) : 0xff;
    }
    if (address < 0xe000) {
      return this.wram[address - 0xc000];
    }
    if (address < 0xfe00) {
      return this.wram[address - 0xe000];
    }
    if (address < 0xfea0) {
      if (this.dmaActive) return 0xff;
      if (this.lcdEnabled && (this.ppuMode === 2 || this.ppuMode === 3)) return 0xff;
      return this.oam[address - 0xfe00];
    }
    if (address < 0xff00) {
      return 0xff;
    }
    if (address < 0xff80) {
      if (this.ioRead) {
        const value = this.ioRead(address);
        if (value !== undefined && value !== null) return value & 0xff;
      }
      return this.io[address - 0xff00];
    }
    if (address < 0xffff) {
      return this.hram[address - 0xff80];
    }
    if (this.ioRead) {
      const value = this.ioRead(address);
      if (value !== undefined && value !== null) return value & 0xff;
    }
    return this.ie;
  }

  readRaw(address) {
    address &= 0xffff;
    if (address >= 0x8000 && address < 0xa000) return this.vram[address - 0x8000];
    if (address >= 0xfe00 && address < 0xfea0) return this.oam[address - 0xfe00];
    if (address >= 0xff00 && address < 0xff80) return this.io[address - 0xff00];
    const savedMode = this.ppuMode;
    const savedDma = this.dmaActive;
    this.ppuMode = 0;
    this.dmaActive = false;
    const value = this.read(address);
    this.ppuMode = savedMode;
    this.dmaActive = savedDma;
    return value;
  }

  write(address, value) {
    address &= 0xffff;
    value &= 0xff;
    if (address < 0x8000) {
      if (this.cartridge) this.cartridge.writeRom(address, value);
      return;
    }
    if (address < 0xa000) {
      if (this.lcdEnabled && this.ppuMode === 3) return;
      this.vram[address - 0x8000] = value;
      return;
    }
    if (address < 0xc000) {
      if (this.cartridge) this.cartridge.writeRam(address - 0xa000, value);
      return;
    }
    if (address < 0xe000) {
      this.wram[address - 0xc000] = value;
      return;
    }
    if (address < 0xfe00) {
      this.wram[address - 0xe000] = value;
      return;
    }
    if (address < 0xfea0) {
      if (this.dmaActive) return;
      if (this.lcdEnabled && (this.ppuMode === 2 || this.ppuMode === 3)) return;
      this.oam[address - 0xfe00] = value;
      return;
    }
    if (address < 0xff00) {
      return;
    }
    if (address < 0xff80) {
      this.io[address - 0xff00] = value;
      if (address === 0xff46) this.startDma(value);
      if (this.ioWrite) this.ioWrite(address, value);
      return;
    }
    if (address < 0xffff) {
      this.hram[address - 0xff80] = value;
      return;
    }
    this.ie = value;
    if (this.ioWrite) this.ioWrite(address, value);
  }

  writeRaw(address, value) {
    address &= 0xffff;
    value &= 0xff;
    if (address >= 0x8000 && address < 0xa000) {
      this.vram[address - 0x8000] = value;
      return;
    }
    if (address >= 0xfe00 && address < 0xfea0) {
      this.oam[address - 0xfe00] = value;
      return;
    }
    const savedMode = this.ppuMode;
    const savedDma = this.dmaActive;
    this.ppuMode = 0;
    this.dmaActive = false;
    this.write(address, value);
    this.ppuMode = savedMode;
    this.dmaActive = savedDma;
  }

  read16(address) {
    const low = this.read(address & 0xffff);
    const high = this.read((address + 1) & 0xffff);
    return low | (high << 8);
  }

  write16(address, value) {
    this.write(address & 0xffff, value & 0xff);
    this.write((address + 1) & 0xffff, (value >> 8) & 0xff);
  }

  startDma(value) {
    this.dmaSource = (value & 0xff) << 8;
    this.dmaIndex = 0;
    this.dmaDelay = 8;
    this.dmaActive = true;
  }

  stepDma(cycles) {
    let remaining = cycles;
    if (!this.dmaActive) return;
    if (this.dmaDelay > 0) {
      const used = Math.min(remaining, this.dmaDelay);
      this.dmaDelay -= used;
      remaining -= used;
      if (this.dmaDelay > 0) return;
    }
    while (remaining >= 4 && this.dmaIndex < 160) {
      const source = (this.dmaSource + this.dmaIndex) & 0xffff;
      this.oam[this.dmaIndex] = this.readDmaSource(source);
      this.dmaIndex += 1;
      remaining -= 4;
    }
    if (this.dmaIndex >= 160) {
      this.dmaActive = false;
    }
  }

  readDmaSource(address) {
    if (address >= 0xfe00) address -= 0x2000;
    if (address < 0x8000) return this.cartridge ? this.cartridge.readRom(address) : 0xff;
    if (address < 0xa000) return this.vram[address - 0x8000];
    if (address < 0xc000) return this.cartridge ? this.cartridge.readRam(address - 0xa000) : 0xff;
    if (address < 0xe000) return this.wram[address - 0xc000];
    if (address < 0xfe00) return this.wram[address - 0xe000];
    return 0xff;
  }

  dmaTransferInstant(value) {
    const source = (value & 0xff) << 8;
    for (let i = 0; i < 160; i++) {
      this.oam[i] = this.readDmaSource((source + i) & 0xffff);
    }
    this.io[0x46] = value & 0xff;
  }

  peekRange(start, length) {
    const out = new Uint8Array(length);
    for (let i = 0; i < length; i++) {
      out[i] = this.readRaw((start + i) & 0xffff);
    }
    return out;
  }

  serialize() {
    return {
      vram: Array.from(this.vram),
      wram: Array.from(this.wram),
      oam: Array.from(this.oam),
      hram: Array.from(this.hram),
      io: Array.from(this.io),
      ie: this.ie,
      dmaActive: this.dmaActive,
      dmaSource: this.dmaSource,
      dmaIndex: this.dmaIndex,
      dmaDelay: this.dmaDelay,
      cartridge: this.cartridge ? this.cartridge.serialize() : null,
    };
  }

  deserialize(state) {
    if (!state) return;
    if (Array.isArray(state.vram)) this.vram.set(state.vram);
    if (Array.isArray(state.wram)) this.wram.set(state.wram);
    if (Array.isArray(state.oam)) this.oam.set(state.oam);
    if (Array.isArray(state.hram)) this.hram.set(state.hram);
    if (Array.isArray(state.io)) this.io.set(state.io);
    this.ie = state.ie ?? 0;
    this.dmaActive = Boolean(state.dmaActive);
    this.dmaSource = state.dmaSource ?? 0;
    this.dmaIndex = state.dmaIndex ?? 0;
    this.dmaDelay = state.dmaDelay ?? 0;
    if (this.cartridge && state.cartridge) this.cartridge.deserialize(state.cartridge);
  }
}
