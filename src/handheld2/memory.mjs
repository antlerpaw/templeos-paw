import {
  HRAM_BYTES,
  IO_BOOT_DISABLE,
  IO_DMA,
  IO_HDMA1,
  IO_HDMA2,
  IO_HDMA3,
  IO_HDMA4,
  IO_HDMA5,
  IO_IF,
  IO_JOYPAD,
  IO_SVBK,
  WRAM_BANK_BYTES,
  WRAM_BANKS,
} from "./constants.mjs";
import { DmaController, HdmaController, InterruptController, SerialPort, Timer } from "./devices.mjs";
import { Joypad } from "./input.mjs";
export class MemoryBus {
  constructor(video, audio) {
    this.video = video;
    this.audio = audio;
    this.cartridge = null;
    this.wram = new Uint8Array(WRAM_BANK_BYTES * WRAM_BANKS);
    this.hram = new Uint8Array(HRAM_BYTES);
    this.ioStorage = new Uint8Array(0x80);
    this.wramBank = 1;
    this.bootRom = null;
    this.bootRomEnabled = false;
    this.interrupts = video.interrupts;
    this.timer = new Timer(this.interrupts);
    this.serial = new SerialPort(this.interrupts);
    this.joypad = new Joypad(() => this.interrupts.request(4));
    this.dma = new DmaController();
    this.hdma = new HdmaController();
    this.readHooks = [];
    this.writeHooks = [];
    this.doubleSpeed = false;
    this.speedSwitchArmed = false;
    video.onHblank = () => {
      this.hdma.onHblank(this, this.video);
    };
  }
  attachCartridge(cartridge) {
    this.cartridge = cartridge;
  }
  installBootRom(bytes) {
    this.bootRom = bytes ? new Uint8Array(bytes.subarray(0, 256)) : null;
    this.bootRomEnabled = Boolean(this.bootRom);
  }
  reset() {
    this.wram.fill(0);
    this.hram.fill(0);
    this.ioStorage.fill(0);
    this.wramBank = 1;
    this.bootRomEnabled = Boolean(this.bootRom);
    this.interrupts.reset();
    this.timer.reset();
    this.serial.reset();
    this.joypad.reset();
    this.dma.reset();
    this.hdma.reset();
    this.doubleSpeed = false;
    this.speedSwitchArmed = false;
    this.applyPostBootIo();
  }
  applyPostBootIo() {
    const values = new Map([
      [0xff05, 0x00],
      [0xff06, 0x00],
      [0xff07, 0x00],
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
      [0xffff, 0x00],
    ]);
    for (const [address, value] of values) {
      this.write(address, value, true);
    }
    this.interrupts.writeFlags(0xe1);
  }
  addReadHook(hook) {
    this.readHooks.push(hook);
    return () => {
      const index = this.readHooks.indexOf(hook);
      if (index >= 0) this.readHooks.splice(index, 1);
    };
  }
  addWriteHook(hook) {
    this.writeHooks.push(hook);
    return () => {
      const index = this.writeHooks.indexOf(hook);
      if (index >= 0) this.writeHooks.splice(index, 1);
    };
  }
  notifyRead(address, value) {
    for (const hook of this.readHooks) hook(address, value);
  }
  notifyWrite(address, value, oldValue) {
    for (const hook of this.writeHooks) hook(address, value, oldValue);
  }
  read(address) {
    const addr = address & 0xffff;
    const value = this.readRaw(addr);
    if (this.readHooks.length > 0) this.notifyRead(addr, value);
    return value;
  }
  write(address, value, force = false) {
    const addr = address & 0xffff;
    const byte = value & 0xff;
    let oldValue = 0;
    if (this.writeHooks.length > 0) oldValue = this.readRaw(addr);
    this.writeRaw(addr, byte, force);
    if (this.writeHooks.length > 0) this.notifyWrite(addr, byte, oldValue);
  }
  readRaw(address) {
    const addr = address & 0xffff;
    if (addr < 0x0100 && this.bootRomEnabled && this.bootRom) {
      return this.bootRom[addr];
    }
    if (addr < 0x8000) {
      return this.cartridge ? this.cartridge.readRom(addr) : 0xff;
    }
    if (addr < 0xa000) return this.video.readVram(addr);
    if (addr < 0xc000) {
      return this.cartridge ? this.cartridge.readRam(addr) : 0xff;
    }
    if (addr < 0xd000) return this.wram[addr - 0xc000];
    if (addr < 0xe000) {
      return this.wram[this.wramBank * WRAM_BANK_BYTES + (addr - 0xd000)];
    }
    if (addr < 0xf000) return this.wram[addr - 0xe000];
    if (addr < 0xfe00) {
      return this.wram[this.wramBank * WRAM_BANK_BYTES + (addr - 0xf000)];
    }
    if (addr < 0xfea0) return this.video.readOam(addr);
    if (addr < 0xff00) return 0xff;
    if (addr < 0xff80) return this.readIo(addr);
    if (addr < 0xffff) return this.hram[addr - 0xff80];
    return this.interrupts.readEnable();
  }
  writeRaw(address, value, force = false) {
    const addr = address & 0xffff;
    const byte = value & 0xff;
    if (addr < 0x8000) {
      if (this.cartridge) this.cartridge.writeRom(addr, byte);
      return;
    }
    if (addr < 0xa000) {
      this.video.writeVram(addr, byte, force);
      return;
    }
    if (addr < 0xc000) {
      if (this.cartridge) this.cartridge.writeRam(addr, byte);
      return;
    }
    if (addr < 0xd000) {
      this.wram[addr - 0xc000] = byte;
      return;
    }
    if (addr < 0xe000) {
      this.wram[this.wramBank * WRAM_BANK_BYTES + (addr - 0xd000)] = byte;
      return;
    }
    if (addr < 0xf000) {
      this.wram[addr - 0xe000] = byte;
      return;
    }
    if (addr < 0xfe00) {
      this.wram[this.wramBank * WRAM_BANK_BYTES + (addr - 0xf000)] = byte;
      return;
    }
    if (addr < 0xfea0) {
      this.video.writeOam(addr, byte, force);
      return;
    }
    if (addr < 0xff00) return;
    if (addr < 0xff80) {
      this.writeIo(addr, byte);
      return;
    }
    if (addr < 0xffff) {
      this.hram[addr - 0xff80] = byte;
      return;
    }
    this.interrupts.writeEnable(byte);
  }
  readIo(address) {
    switch (address) {
      case IO_JOYPAD: return this.joypad.readRegister();
      case 0xff01: return this.serial.readData();
      case 0xff02: return this.serial.readControl();
      case 0xff04: return this.timer.readDivider();
      case 0xff05: return this.timer.readCounter();
      case 0xff06: return this.timer.readModulo();
      case 0xff07: return this.timer.readControl();
      case IO_IF: return this.interrupts.readFlags();
      case IO_DMA: return this.dma.readRegister();
      case 0xff4d: return (this.doubleSpeed ? 0x80 : 0) | (this.speedSwitchArmed ? 1 : 0) | 0x7e;
      case IO_HDMA5: return this.hdma.readControl();
      case IO_SVBK: return 0xf8 | this.wramBank;
      default: break;
    }
    if (address >= 0xff10 && address <= 0xff3f) {
      return this.audio.readRegister(address);
    }
    if ((address >= 0xff40 && address <= 0xff4b)
      || address === 0xff4f
      || (address >= 0xff68 && address <= 0xff6b)) {
      return this.video.readRegister(address);
    }
    return this.ioStorage[address - 0xff00];
  }
  writeIo(address, value) {
    const byte = value & 0xff;
    switch (address) {
      case IO_JOYPAD: this.joypad.writeRegister(byte); return;
      case 0xff01: this.serial.writeData(byte); return;
      case 0xff02: this.serial.writeControl(byte); return;
      case 0xff04: this.timer.writeDivider(); return;
      case 0xff05: this.timer.writeCounter(byte); return;
      case 0xff06: this.timer.writeModulo(byte); return;
      case 0xff07: this.timer.writeControl(byte); return;
      case IO_IF: this.interrupts.writeFlags(byte); return;
      case IO_DMA:
        this.dma.start(byte);
        this.dma.instantCopy(this, this.video.oam);
        return;
      case 0xff4d: this.speedSwitchArmed = (byte & 1) !== 0; return;
      case IO_BOOT_DISABLE:
        if (byte !== 0) this.bootRomEnabled = false;
        return;
      case IO_HDMA1: this.hdma.writeSourceHigh(byte); return;
      case IO_HDMA2: this.hdma.writeSourceLow(byte); return;
      case IO_HDMA3: this.hdma.writeDestHigh(byte); return;
      case IO_HDMA4: this.hdma.writeDestLow(byte); return;
      case IO_HDMA5: this.hdma.writeControl(byte, this, this.video); return;
      case IO_SVBK:
        this.wramBank = (byte & 7) === 0 ? 1 : byte & 7;
        return;
      default: break;
    }
    if (address >= 0xff10 && address <= 0xff3f) {
      this.audio.writeRegister(address, byte);
      return;
    }
    if ((address >= 0xff40 && address <= 0xff4b)
      || address === 0xff4f
      || (address >= 0xff68 && address <= 0xff6b)) {
      this.video.writeRegister(address, byte);
      return;
    }
    this.ioStorage[address - 0xff00] = byte;
  }
  stepDevices(cycles) {
    const deviceCycles = this.doubleSpeed ? Math.ceil(cycles / 2) : cycles;
    this.timer.step(cycles);
    this.serial.step(cycles);
    this.video.step(deviceCycles);
    this.audio.step(deviceCycles);
    if (this.dma.active) this.dma.step(cycles, this, this.video.oam);
  }
  trySpeedSwitch() {
    if (!this.speedSwitchArmed) return false;
    this.doubleSpeed = !this.doubleSpeed;
    this.speedSwitchArmed = false;
    this.timer.writeDivider();
    return true;
  }
  readWord(address) {
    return this.read(address) | (this.read((address + 1) & 0xffff) << 8);
  }
  writeWord(address, value) {
    this.write(address, value & 0xff);
    this.write((address + 1) & 0xffff, (value >> 8) & 0xff);
  }
  readBlock(address, length) {
    const out = new Uint8Array(length);
    for (let i = 0; i < length; i += 1) {
      out[i] = this.readRaw((address + i) & 0xffff);
    }
    return out;
  }
  writeBlock(address, bytes) {
    for (let i = 0; i < bytes.length; i += 1) {
      this.write((address + i) & 0xffff, bytes[i], true);
    }
  }
  fill(address, length, value) {
    for (let i = 0; i < length; i += 1) {
      this.write((address + i) & 0xffff, value, true);
    }
  }
  regionName(address) {
    const addr = address & 0xffff;
    if (addr < 0x4000) return "ROM0";
    if (addr < 0x8000) return "ROMX";
    if (addr < 0xa000) return "VRAM";
    if (addr < 0xc000) return "SRAM";
    if (addr < 0xd000) return "WRAM0";
    if (addr < 0xe000) return "WRAMX";
    if (addr < 0xfe00) return "ECHO";
    if (addr < 0xfea0) return "OAM";
    if (addr < 0xff00) return "UNUSABLE";
    if (addr < 0xff80) return "IO";
    if (addr < 0xffff) return "HRAM";
    return "IE";
  }
  serialize() {
    return {
      wram: new Uint8Array(this.wram),
      hram: new Uint8Array(this.hram),
      ioStorage: new Uint8Array(this.ioStorage),
      wramBank: this.wramBank,
      bootRomEnabled: this.bootRomEnabled,
      doubleSpeed: this.doubleSpeed,
      speedSwitchArmed: this.speedSwitchArmed,
      interrupts: this.interrupts.serialize(),
      timer: this.timer.serialize(),
      serial: this.serial.serialize(),
      joypad: this.joypad.serialize(),
      dma: this.dma.serialize(),
      hdma: this.hdma.serialize(),
    };
  }
  deserialize(state) {
    this.wram.set(state.wram.subarray(0, this.wram.length));
    this.hram.set(state.hram.subarray(0, this.hram.length));
    this.ioStorage.set(state.ioStorage.subarray(0, this.ioStorage.length));
    this.wramBank = state.wramBank & 7 || 1;
    this.bootRomEnabled = Boolean(state.bootRomEnabled);
    this.doubleSpeed = Boolean(state.doubleSpeed);
    this.speedSwitchArmed = Boolean(state.speedSwitchArmed);
    this.interrupts.deserialize(state.interrupts);
    this.timer.deserialize(state.timer);
    this.serial.deserialize(state.serial);
    this.joypad.deserialize(state.joypad);
    this.dma.deserialize(state.dma);
    this.hdma.deserialize(state.hdma);
  }
}
export { InterruptController };
