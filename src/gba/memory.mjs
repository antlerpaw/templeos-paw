export const MEM = {
  BIOS_START: 0x00000000,
  BIOS_SIZE: 0x00004000,
  EWRAM_START: 0x02000000,
  EWRAM_SIZE: 0x00040000,
  IWRAM_START: 0x03000000,
  IWRAM_SIZE: 0x00008000,
  IO_START: 0x04000000,
  IO_SIZE: 0x00000400,
  PALETTE_START: 0x05000000,
  PALETTE_SIZE: 0x00000400,
  VRAM_START: 0x06000000,
  VRAM_SIZE: 0x00018000,
  OAM_START: 0x07000000,
  OAM_SIZE: 0x00000400,
  ROM_START: 0x08000000,
  ROM_MAX: 0x02000000,
  SRAM_START: 0x0e000000,
  SRAM_SIZE: 0x00010000,
};
export const IO_REG = {
  DISPCNT: 0x04000000,
  GREENSWAP: 0x04000002,
  DISPSTAT: 0x04000004,
  VCOUNT: 0x04000006,
  BG0CNT: 0x04000008,
  BG1CNT: 0x0400000a,
  BG2CNT: 0x0400000c,
  BG3CNT: 0x0400000e,
  BG0HOFS: 0x04000010,
  BG0VOFS: 0x04000012,
  BG1HOFS: 0x04000014,
  BG1VOFS: 0x04000016,
  BG2HOFS: 0x04000018,
  BG2VOFS: 0x0400001a,
  BG3HOFS: 0x0400001c,
  BG3VOFS: 0x0400001e,
  BG2PA: 0x04000020,
  BG2PB: 0x04000022,
  BG2PC: 0x04000024,
  BG2PD: 0x04000026,
  BG2X: 0x04000028,
  BG2Y: 0x0400002c,
  BG3PA: 0x04000030,
  BG3PB: 0x04000032,
  BG3PC: 0x04000034,
  BG3PD: 0x04000036,
  BG3X: 0x04000038,
  BG3Y: 0x0400003c,
  WIN0H: 0x04000040,
  WIN1H: 0x04000042,
  WIN0V: 0x04000044,
  WIN1V: 0x04000046,
  WININ: 0x04000048,
  WINOUT: 0x0400004a,
  MOSAIC: 0x0400004c,
  BLDCNT: 0x04000050,
  BLDALPHA: 0x04000052,
  BLDY: 0x04000054,
  SOUND1CNT_L: 0x04000060,
  SOUND1CNT_H: 0x04000062,
  SOUND1CNT_X: 0x04000064,
  SOUND2CNT_L: 0x04000068,
  SOUND2CNT_H: 0x0400006c,
  SOUND3CNT_L: 0x04000070,
  SOUND3CNT_H: 0x04000072,
  SOUND3CNT_X: 0x04000074,
  SOUND4CNT_L: 0x04000078,
  SOUND4CNT_H: 0x0400007c,
  SOUNDCNT_L: 0x04000080,
  SOUNDCNT_H: 0x04000082,
  SOUNDCNT_X: 0x04000084,
  SOUNDBIAS: 0x04000088,
  WAVE_RAM: 0x04000090,
  FIFO_A: 0x040000a0,
  FIFO_B: 0x040000a4,
  DMA0SAD: 0x040000b0,
  DMA0DAD: 0x040000b4,
  DMA0CNT_L: 0x040000b8,
  DMA0CNT_H: 0x040000ba,
  DMA1SAD: 0x040000bc,
  DMA1DAD: 0x040000c0,
  DMA1CNT_L: 0x040000c4,
  DMA1CNT_H: 0x040000c6,
  DMA2SAD: 0x040000c8,
  DMA2DAD: 0x040000cc,
  DMA2CNT_L: 0x040000d0,
  DMA2CNT_H: 0x040000d2,
  DMA3SAD: 0x040000d4,
  DMA3DAD: 0x040000d8,
  DMA3CNT_L: 0x040000dc,
  DMA3CNT_H: 0x040000de,
  TM0CNT_L: 0x04000100,
  TM0CNT_H: 0x04000102,
  TM1CNT_L: 0x04000104,
  TM1CNT_H: 0x04000106,
  TM2CNT_L: 0x04000108,
  TM2CNT_H: 0x0400010a,
  TM3CNT_L: 0x0400010c,
  TM3CNT_H: 0x0400010e,
  KEYINPUT: 0x04000130,
  KEYCNT: 0x04000132,
  RCNT: 0x04000134,
  IE: 0x04000200,
  IF: 0x04000202,
  WAITCNT: 0x04000204,
  IME: 0x04000208,
  POSTFLG: 0x04000300,
  HALTCNT: 0x04000301,
};
export function regionOf(address) {
  const addr = address >>> 0;
  const top = addr >>> 24;
  if (top === 0x00) return "bios";
  if (top === 0x02) return "ewram";
  if (top === 0x03) return "iwram";
  if (top === 0x04) return "io";
  if (top === 0x05) return "palette";
  if (top === 0x06) return "vram";
  if (top === 0x07) return "oam";
  if (top >= 0x08 && top <= 0x0d) return "rom";
  if (top === 0x0e || top === 0x0f) return "sram";
  return "open";
}
export function waitCycles(address, size, sequential = false, waitcnt = 0) {
  const region = regionOf(address);
  if (region === "bios") return 1;
  if (region === "iwram") return 1;
  if (region === "io") return 1;
  if (region === "oam") return 1;
  if (region === "ewram") return size === 32 ? 6 : 3;
  if (region === "palette") return size === 32 ? 2 : 1;
  if (region === "vram") return size === 32 ? 2 : 1;
  if (region === "sram") {
    const table = [4, 3, 2, 8];
    return table[waitcnt & 3];
  }
  if (region === "rom") {
    const bank = ((address >>> 24) - 0x08) >> 1;
    const nonSeqTable = [4, 3, 2, 8];
    const seqTables = [[2, 1], [4, 1], [8, 1]];
    const nonSeqSel = (waitcnt >> (2 + bank * 2)) & 3;
    const seqSel = (waitcnt >> (4 + bank * 2)) & 1;
    const base = sequential ? seqTables[bank][seqSel] : nonSeqTable[nonSeqSel];
    return size === 32 ? base * 2 + 1 : base + 1;
  }
  return 1;
}
export class Memory {
  constructor() {
    this.bios = new Uint8Array(MEM.BIOS_SIZE);
    this.ewram = new Uint8Array(MEM.EWRAM_SIZE);
    this.iwram = new Uint8Array(MEM.IWRAM_SIZE);
    this.io = new Uint8Array(MEM.IO_SIZE);
    this.palette = new Uint8Array(MEM.PALETTE_SIZE);
    this.vram = new Uint8Array(MEM.VRAM_SIZE);
    this.oam = new Uint8Array(MEM.OAM_SIZE);
    this.rom = new Uint8Array(0);
    this.sram = new Uint8Array(MEM.SRAM_SIZE);
    this.sram.fill(0xff);
    this.onIoWrite = null;
    this.onIoRead = null;
    this.onWrite = null;
    this.openBusValue = 0;
    this.biosReadable = true;
    this.eepromHandler = null;
    this.flashHandler = null;
    this.saveType = "sram";
  }
  reset() {
    this.ewram.fill(0);
    this.iwram.fill(0);
    this.io.fill(0);
    this.palette.fill(0);
    this.vram.fill(0);
    this.oam.fill(0);
    this.openBusValue = 0;
  }
  loadRom(data) {
    if (data instanceof Uint8Array) {
      this.rom = new Uint8Array(data);
    } else if (data instanceof ArrayBuffer) {
      this.rom = new Uint8Array(data.slice(0));
    } else if (Array.isArray(data)) {
      this.rom = Uint8Array.from(data);
    } else {
      throw new TypeError("ROM must be Uint8Array, ArrayBuffer or array");
    }
    if (this.rom.length > MEM.ROM_MAX) {
      this.rom = this.rom.slice(0, MEM.ROM_MAX);
    }
    return this.rom.length;
  }
  loadBios(data) {
    const src = data instanceof Uint8Array ? data : Uint8Array.from(data);
    this.bios.fill(0);
    this.bios.set(src.subarray(0, MEM.BIOS_SIZE));
    return Math.min(src.length, MEM.BIOS_SIZE);
  }
  romOffset(address) {
    if (this.rom.length === 0) return -1;
    const raw = address & 0x01ffffff;
    if (raw < this.rom.length) return raw;
    const isPow2 = (this.rom.length & (this.rom.length - 1)) === 0;
    if (isPow2) return raw & (this.rom.length - 1);
    return -1;
  }
  vramOffset(address) {
    let offset = address & 0x0001ffff;
    if (offset >= 0x00018000) offset -= 0x00008000;
    return offset;
  }
  backingFor(address) {
    const region = regionOf(address);
    if (region === "bios") return { data: this.bios, offset: address & 0x3fff, writable: false };
    if (region === "ewram") return { data: this.ewram, offset: address & 0x3ffff, writable: true };
    if (region === "iwram") return { data: this.iwram, offset: address & 0x7fff, writable: true };
    if (region === "io") return { data: this.io, offset: address & 0x3ff, writable: true };
    if (region === "palette") return { data: this.palette, offset: address & 0x3ff, writable: true };
    if (region === "vram") return { data: this.vram, offset: this.vramOffset(address), writable: true };
    if (region === "oam") return { data: this.oam, offset: address & 0x3ff, writable: true };
    if (region === "sram") return { data: this.sram, offset: address & 0xffff, writable: true };
    return null;
  }
  read8(address) {
    const addr = address >>> 0;
    const region = regionOf(addr);
    if (region === "rom") {
      const offset = this.romOffset(addr);
      if (offset < 0) return (addr >> 1) & 0xff;
      return this.rom[offset];
    }
    if (region === "sram" && this.flashHandler) {
      return this.flashHandler.read(addr & 0xffff);
    }
    if (region === "io" && this.onIoRead) {
      const hooked = this.onIoRead(addr, 8);
      if (hooked !== undefined && hooked !== null) return hooked & 0xff;
    }
    const backing = this.backingFor(addr);
    if (!backing) return this.openBusValue & 0xff;
    if (region === "bios" && !this.biosReadable) return this.openBusValue & 0xff;
    return backing.data[backing.offset];
  }
  read16(address) {
    const addr = (address >>> 0) & ~1;
    const region = regionOf(addr);
    if (region === "rom") {
      const offset = this.romOffset(addr);
      if (offset < 0) return (addr >> 1) & 0xffff;
      const lo = this.rom[offset];
      const hiOffset = this.romOffset(addr + 1);
      const hi = hiOffset < 0 ? 0 : this.rom[hiOffset];
      return lo | (hi << 8);
    }
    if (region === "sram") {
      const byte = this.read8(addr);
      return byte | (byte << 8);
    }
    if (region === "io" && this.onIoRead) {
      const hooked = this.onIoRead(addr, 16);
      if (hooked !== undefined && hooked !== null) return hooked & 0xffff;
    }
    const backing = this.backingFor(addr);
    if (!backing) return this.openBusValue & 0xffff;
    if (region === "bios" && !this.biosReadable) return this.openBusValue & 0xffff;
    const data = backing.data;
    const offset = backing.offset;
    return data[offset] | (data[offset + 1] << 8);
  }
  read32(address) {
    const addr = (address >>> 0) & ~3;
    const region = regionOf(addr);
    if (region === "sram") {
      const byte = this.read8(addr);
      return (byte | (byte << 8) | (byte << 16) | (byte << 24)) >>> 0;
    }
    if (region === "io" && this.onIoRead) {
      const hooked = this.onIoRead(addr, 32);
      if (hooked !== undefined && hooked !== null) return hooked >>> 0;
    }
    const lo = this.read16(addr);
    const hi = this.read16(addr + 2);
    return (lo | (hi << 16)) >>> 0;
  }
  write8(address, value) {
    const addr = address >>> 0;
    const byte = value & 0xff;
    const region = regionOf(addr);
    if (region === "rom") {
      if (this.eepromHandler && addr >= 0x0d000000) {
        this.eepromHandler.writeBit(byte & 1);
      }
      return;
    }
    if (region === "sram" && this.flashHandler) {
      this.flashHandler.write(addr & 0xffff, byte);
      return;
    }
    if (region === "palette" || region === "vram" || region === "oam") {
      const aligned = addr & ~1;
      const existing = this.read16(aligned);
      const merged = (addr & 1) ? (existing & 0x00ff) | (byte << 8) : (existing & 0xff00) | (byte | (byte << 8));
      this.write16(aligned, (addr & 1) ? merged : (byte | (byte << 8)));
      return;
    }
    const backing = this.backingFor(addr);
    if (!backing || !backing.writable) return;
    backing.data[backing.offset] = byte;
    if (region === "io" && this.onIoWrite) this.onIoWrite(addr, byte, 8);
    if (this.onWrite) this.onWrite(addr, byte, 8);
  }
  write16(address, value) {
    const addr = (address >>> 0) & ~1;
    const half = value & 0xffff;
    const region = regionOf(addr);
    if (region === "rom") {
      if (this.eepromHandler && addr >= 0x0d000000) {
        this.eepromHandler.writeBit(half & 1);
      }
      return;
    }
    if (region === "sram") {
      this.write8(addr, half & 0xff);
      return;
    }
    const backing = this.backingFor(addr);
    if (!backing || !backing.writable) return;
    backing.data[backing.offset] = half & 0xff;
    backing.data[backing.offset + 1] = (half >> 8) & 0xff;
    if (region === "io" && this.onIoWrite) this.onIoWrite(addr, half, 16);
    if (this.onWrite) this.onWrite(addr, half, 16);
  }
  write32(address, value) {
    const addr = (address >>> 0) & ~3;
    const word = value >>> 0;
    const region = regionOf(addr);
    if (region === "sram") {
      this.write8(addr, word & 0xff);
      return;
    }
    if (region === "rom") return;
    const backing = this.backingFor(addr);
    if (!backing || !backing.writable) return;
    backing.data[backing.offset] = word & 0xff;
    backing.data[backing.offset + 1] = (word >> 8) & 0xff;
    backing.data[backing.offset + 2] = (word >> 16) & 0xff;
    backing.data[backing.offset + 3] = (word >> 24) & 0xff;
    if (region === "io" && this.onIoWrite) this.onIoWrite(addr, word, 32);
    if (this.onWrite) this.onWrite(addr, word, 32);
  }
  readIo16(address) {
    const offset = address & 0x3ff;
    return this.io[offset] | (this.io[offset + 1] << 8);
  }
  writeIo16Raw(address, value) {
    const offset = address & 0x3ff;
    this.io[offset] = value & 0xff;
    this.io[offset + 1] = (value >> 8) & 0xff;
  }
  readIo32(address) {
    const lo = this.readIo16(address);
    const hi = this.readIo16(address + 2);
    return (lo | (hi << 16)) >>> 0;
  }
  writeIo32Raw(address, value) {
    this.writeIo16Raw(address, value & 0xffff);
    this.writeIo16Raw(address + 2, (value >>> 16) & 0xffff);
  }
  dmaRead(address, size) {
    if (size === 32) return this.read32(address);
    return this.read16(address);
  }
  dmaWrite(address, value, size) {
    if (size === 32) {
      this.write32(address, value);
      return;
    }
    this.write16(address, value);
  }
  copyBytes(source, dest, length) {
    for (let i = 0; i < length; i++) {
      this.write8(dest + i, this.read8(source + i));
    }
    return length;
  }
  fillBytes(dest, value, length) {
    for (let i = 0; i < length; i++) {
      this.write8(dest + i, value);
    }
    return length;
  }
  checksum(regionName) {
    const backing = this.backingForRegion(regionName);
    if (!backing) return 0;
    let hash = 0x811c9dc5;
    for (let i = 0; i < backing.length; i++) {
      hash ^= backing[i];
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash >>> 0;
  }
  backingForRegion(regionName) {
    if (regionName === "bios") return this.bios;
    if (regionName === "ewram") return this.ewram;
    if (regionName === "iwram") return this.iwram;
    if (regionName === "io") return this.io;
    if (regionName === "palette") return this.palette;
    if (regionName === "vram") return this.vram;
    if (regionName === "oam") return this.oam;
    if (regionName === "rom") return this.rom;
    if (regionName === "sram") return this.sram;
    return null;
  }
  snapshotRegions() {
    return {
      ewram: new Uint8Array(this.ewram),
      iwram: new Uint8Array(this.iwram),
      io: new Uint8Array(this.io),
      palette: new Uint8Array(this.palette),
      vram: new Uint8Array(this.vram),
      oam: new Uint8Array(this.oam),
      sram: new Uint8Array(this.sram),
    };
  }
  restoreRegions(snapshot) {
    if (!snapshot) return false;
    const names = ["ewram", "iwram", "io", "palette", "vram", "oam", "sram"];
    for (const name of names) {
      const src = snapshot[name];
      if (!src) continue;
      const dst = this.backingForRegion(name);
      dst.fill(0);
      dst.set(src.subarray ? src.subarray(0, dst.length) : src.slice(0, dst.length));
    }
    return true;
  }
  describeAddress(address) {
    const region = regionOf(address);
    const hex = "0x" + (address >>> 0).toString(16).padStart(8, "0");
    return region + "@" + hex;
  }
}
