import {
  IO, IO_BASE, IO_SIZE, OAM_BASE, RAM_BANK_SIZE, ROM_BANK_SIZE,
  VRAM_BASE, VRAM_SIZE, WRAM_BASE,
} from "./constants.mjs";
import { clamp, crc32, hexAddr } from "./util.mjs";

export class Memory {
  constructor(options = {}) {
    this.romBanks = Math.max(1, options.romBanks ?? 4);
    this.ramBanks = Math.max(1, options.ramBanks ?? 4);
    this.vramBanks = Math.max(1, options.vramBanks ?? 2);
    this.rom = new Uint8Array(this.romBanks * ROM_BANK_SIZE);
    this.ram = new Uint8Array(this.ramBanks * RAM_BANK_SIZE);
    this.vram = new Uint8Array(this.vramBanks * VRAM_SIZE);
    this.oam = new Uint8Array(0x1000);
    this.ioStorage = new Uint8Array(IO_SIZE);
    this.romBank = 1;
    this.ramBank = 0;
    this.vramBank = 0;
    this.ramEnabled = true;
    this.ioReadHandlers = new Map();
    this.ioWriteHandlers = new Map();
    this.watchpoints = new Map();
    this.nextWatchId = 1;
    this.accessLog = [];
    this.logAccess = false;
    this.logLimit = 4096;
    this.readCount = 0;
    this.writeCount = 0;
    this.dmaActive = false;
    this.dmaSource = 0;
    this.dmaPosition = 0;
    this.dmaLength = 0;
    this.onDmaComplete = null;
  }
  reset() {
    this.ram.fill(0);
    this.vram.fill(0);
    this.oam.fill(0);
    this.ioStorage.fill(0);
    this.romBank = 1;
    this.ramBank = 0;
    this.vramBank = 0;
    this.readCount = 0;
    this.writeCount = 0;
    this.accessLog.length = 0;
    this.dmaActive = false;
  }
  loadRom(bytes, offset = 0) {
    const data = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes);
    if (offset + data.length > this.rom.length) {
      const needed = Math.ceil((offset + data.length) / ROM_BANK_SIZE);
      const grown = new Uint8Array(needed * ROM_BANK_SIZE);
      grown.set(this.rom);
      this.rom = grown;
      this.romBanks = needed;
    }
    this.rom.set(data, offset);
    return data.length;
  }
  loadRam(bytes, offset = 0) {
    const data = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes);
    this.ram.set(data.subarray(0, this.ram.length - offset), offset);
  }
  registerIo(offset, readHandler, writeHandler) {
    if (readHandler) this.ioReadHandlers.set(offset & 0xff, readHandler);
    if (writeHandler) this.ioWriteHandlers.set(offset & 0xff, writeHandler);
  }
  regionOf(address) {
    const a = address & 0xffff;
    if (a < 0x4000) return "rom0";
    if (a < 0x8000) return "rom-bank";
    if (a < 0xa000) return "wram";
    if (a < 0xc000) return "vram";
    if (a < 0xd000) return "oam";
    if (a < 0xd100) return "io";
    if (a < 0xe000) return "ram-bank";
    return "wram-mirror";
  }
  isWritable(address) {
    const region = this.regionOf(address);
    return region !== "rom0" && region !== "rom-bank";
  }
  romOffset(address) {
    const a = address & 0xffff;
    if (a < 0x4000) return a;
    const bank = this.romBank % this.romBanks;
    return bank * ROM_BANK_SIZE + (a - 0x4000);
  }
  ramOffset(address) {
    const a = address & 0xffff;
    if (a >= WRAM_BASE && a < 0xa000) return a - WRAM_BASE;
    if (a >= 0xe000) return (a - 0xe000) & 0x1fff;
    if (a >= 0xd100 && a < 0xe000) {
      const bank = this.ramBank % this.ramBanks;
      return bank * RAM_BANK_SIZE + (a - 0xd100) % RAM_BANK_SIZE;
    }
    return a & 0x1fff;
  }
  vramOffset(address) {
    const bank = this.vramBank % this.vramBanks;
    return bank * VRAM_SIZE + ((address - VRAM_BASE) & 0x1fff) +
      (((address - VRAM_BASE) & 0x2000) ? 0x2000 : 0);
  }
  read(address) {
    const a = address & 0xffff;
    this.readCount++;
    let value;
    if (a < 0x8000) {
      value = this.rom[this.romOffset(a)];
    } else if (a < 0xa000) {
      value = this.ram[a - WRAM_BASE];
    } else if (a < 0xc000) {
      value = this.vram[this.vramOffset(a) % this.vram.length];
    } else if (a < IO_BASE) {
      value = this.oam[a - OAM_BASE];
    } else if (a < IO_BASE + IO_SIZE) {
      value = this.readIo(a - IO_BASE);
    } else if (a < 0xe000) {
      value = this.ramEnabled ? this.ram[this.ramOffset(a)] : 0xff;
    } else {
      value = this.ram[(a - 0xe000) & 0x1fff];
    }
    this.noteAccess("read", a, value);
    this.checkWatchpoints("read", a, value);
    return value & 0xff;
  }
  write(address, value) {
    const a = address & 0xffff;
    const v = value & 0xff;
    this.writeCount++;
    if (a < 0x8000) {
      this.writeMapper(a, v);
    } else if (a < 0xa000) {
      this.ram[a - WRAM_BASE] = v;
    } else if (a < 0xc000) {
      this.vram[this.vramOffset(a) % this.vram.length] = v;
    } else if (a < IO_BASE) {
      this.oam[a - OAM_BASE] = v;
    } else if (a < IO_BASE + IO_SIZE) {
      this.writeIo(a - IO_BASE, v);
    } else if (a < 0xe000) {
      if (this.ramEnabled) this.ram[this.ramOffset(a)] = v;
    } else {
      this.ram[(a - 0xe000) & 0x1fff] = v;
    }
    this.noteAccess("write", a, v);
    this.checkWatchpoints("write", a, v);
  }
  writeMapper(address, value) {
    if (address < 0x2000) {
      this.ramEnabled = (value & 0x0f) === 0x0a;
    } else if (address < 0x4000) {
      this.romBank = Math.max(1, value & 0x3f) % Math.max(1, this.romBanks);
      if (this.romBank === 0) this.romBank = 1 % this.romBanks;
    } else if (address < 0x6000) {
      this.ramBank = value & 0x03;
    } else {
      this.vramBank = value & 0x01;
    }
  }
  readIo(offset) {
    const handler = this.ioReadHandlers.get(offset);
    if (handler) return handler(offset) & 0xff;
    if (offset === IO.BANK_ROM) return this.romBank;
    if (offset === IO.BANK_RAM) return this.ramBank;
    if (offset === IO.BANK_VRAM) return this.vramBank;
    return this.ioStorage[offset];
  }
  writeIo(offset, value) {
    this.ioStorage[offset] = value & 0xff;
    if (offset === IO.BANK_ROM) {
      this.romBank = clamp(value, 0, this.romBanks - 1);
      return;
    }
    if (offset === IO.BANK_RAM) {
      this.ramBank = clamp(value, 0, this.ramBanks - 1);
      return;
    }
    if (offset === IO.BANK_VRAM) {
      this.vramBank = clamp(value, 0, this.vramBanks - 1);
      return;
    }
    const handler = this.ioWriteHandlers.get(offset);
    if (handler) handler(offset, value & 0xff);
  }
  read16(address) {
    const lo = this.read(address);
    const hi = this.read((address + 1) & 0xffff);
    return lo | (hi << 8);
  }
  write16(address, value) {
    this.write(address, value & 0xff);
    this.write((address + 1) & 0xffff, (value >> 8) & 0xff);
  }
  readBlock(address, length) {
    const out = new Uint8Array(length);
    for (let i = 0; i < length; i++) out[i] = this.read(address + i);
    return out;
  }
  writeBlock(address, bytes) {
    for (let i = 0; i < bytes.length; i++) this.write(address + i, bytes[i]);
  }
  copyBlock(source, dest, length) {
    const data = this.readBlock(source, length);
    this.writeBlock(dest, data);
    return length;
  }
  fillBlock(address, length, value) {
    for (let i = 0; i < length; i++) this.write(address + i, value);
  }
  peek(address) {
    const savedReads = this.readCount;
    const value = this.read(address);
    this.readCount = savedReads;
    return value;
  }
  poke(address, value) {
    const a = address & 0xffff;
    if (a < 0x8000) {
      this.rom[this.romOffset(a)] = value & 0xff;
      return;
    }
    this.write(a, value);
  }
  addWatchpoint(address, kind = "write", callback = null) {
    const id = this.nextWatchId++;
    this.watchpoints.set(id, { id, address: address & 0xffff, kind, callback, hits: 0 });
    return id;
  }
  removeWatchpoint(id) {
    return this.watchpoints.delete(id);
  }
  clearWatchpoints() {
    this.watchpoints.clear();
  }
  checkWatchpoints(kind, address, value) {
    for (const watch of this.watchpoints.values()) {
      if (watch.address !== address) continue;
      if (watch.kind !== "access" && watch.kind !== kind) continue;
      watch.hits++;
      watch.lastValue = value;
      if (watch.callback) watch.callback({ ...watch, kind, value });
    }
  }
  noteAccess(kind, address, value) {
    if (!this.logAccess) return;
    this.accessLog.push({ kind, address, value });
    if (this.accessLog.length > this.logLimit) this.accessLog.shift();
  }
  startDma(source, dest, length) {
    this.dmaSource = source & 0xffff;
    this.dmaDest = dest & 0xffff;
    this.dmaLength = length;
    this.dmaPosition = 0;
    this.dmaActive = length > 0;
    return this.dmaActive;
  }
  stepDma(bytesPerStep = 16) {
    if (!this.dmaActive) return 0;
    let moved = 0;
    while (moved < bytesPerStep && this.dmaPosition < this.dmaLength) {
      const value = this.read(this.dmaSource + this.dmaPosition);
      this.write(this.dmaDest + this.dmaPosition, value);
      this.dmaPosition++;
      moved++;
    }
    if (this.dmaPosition >= this.dmaLength) {
      this.dmaActive = false;
      if (this.onDmaComplete) this.onDmaComplete();
    }
    return moved;
  }
  runDmaToCompletion() {
    let total = 0;
    while (this.dmaActive) total += this.stepDma(256);
    return total;
  }
  snapshot() {
    return {
      romBank: this.romBank,
      ramBank: this.ramBank,
      vramBank: this.vramBank,
      ramEnabled: this.ramEnabled,
      ram: this.ram.slice(),
      vram: this.vram.slice(),
      oam: this.oam.slice(),
      ioStorage: this.ioStorage.slice(),
    };
  }
  restore(state) {
    this.romBank = state.romBank;
    this.ramBank = state.ramBank;
    this.vramBank = state.vramBank;
    this.ramEnabled = state.ramEnabled;
    this.ram.set(state.ram.subarray(0, this.ram.length));
    this.vram.set(state.vram.subarray(0, this.vram.length));
    this.oam.set(state.oam.subarray(0, this.oam.length));
    this.ioStorage.set(state.ioStorage.subarray(0, this.ioStorage.length));
  }
  checksumRam() {
    return crc32(this.ram);
  }
  checksumVram() {
    return crc32(this.vram);
  }
  describe(address) {
    const a = address & 0xffff;
    return `${hexAddr(a)} ${this.regionOf(a)} = $${this.peek(a).toString(16).padStart(2, "0")}`;
  }
  stats() {
    return {
      romBanks: this.romBanks,
      ramBanks: this.ramBanks,
      vramBanks: this.vramBanks,
      romBank: this.romBank,
      ramBank: this.ramBank,
      vramBank: this.vramBank,
      reads: this.readCount,
      writes: this.writeCount,
      watchpoints: this.watchpoints.size,
      dmaActive: this.dmaActive,
    };
  }
}
export function createMemory(options) {
  return new Memory(options);
}
