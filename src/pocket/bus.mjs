// Memory bus: cartridge, VRAM, cartridge RAM, WRAM (+echo), OAM, I/O,
// HRAM and the interrupt-enable register, plus OAM DMA and VRAM HDMA.

import {
  ADDR,
  HRAM_SIZE,
  INTERRUPT,
  IO,
  OAM_BYTES,
  WRAM_SIZE,
} from './constants.mjs';
import { SeededRandom } from './util.mjs';

export class Bus {
  constructor(devices) {
    this.cartridge = devices.cartridge;
    this.video = devices.video;
    this.audio = devices.audio;
    this.timer = devices.timer;
    this.serial = devices.serial;
    this.joypad = devices.joypad;
    this.wram = new Uint8Array(WRAM_SIZE);
    this.hram = new Uint8Array(HRAM_SIZE);
    this.onRead = null;
    this.onWrite = null;
    this.reset();
  }

  reset(options = {}) {
    if (options.seed !== undefined) {
      const random = new SeededRandom(options.seed);
      random.fill(this.wram);
      random.fill(this.hram);
    } else {
      this.wram.fill(0);
      this.hram.fill(0);
    }
    this.interruptFlags = 0;
    this.interruptEnable = 0;
    this.bootDisabled = false;
    this.dmaSource = 0;
    this.dmaIndex = OAM_BYTES;
    this.dmaActive = false;
    this.dmaRegister = 0xff;
    this.hdmaSource = 0;
    this.hdmaDestination = 0;
    this.hdmaBlocksRemaining = 0;
    this.hdmaHblankMode = false;
    this.hdmaStallCycles = 0;
    this.ioStorage = new Uint8Array(0x80);
  }

  requestInterrupt(interrupt) {
    this.interruptFlags |= 1 << interrupt;
  }

  clearInterrupt(interrupt) {
    this.interruptFlags &= ~(1 << interrupt);
  }

  pendingInterrupts() {
    return this.interruptFlags & this.interruptEnable & 0x1f;
  }

  read(address) {
    address &= 0xffff;
    const value = this.readRaw(address);
    if (this.onRead) this.onRead(address, value);
    return value;
  }

  readRaw(address) {
    if (address <= ADDR.romBankEnd) {
      return this.cartridge ? this.cartridge.readRom(address) : 0xff;
    }
    if (address <= ADDR.vramEnd) return this.video.readVram(address);
    if (address <= ADDR.cartRamEnd) {
      return this.cartridge ? this.cartridge.readRam(address) : 0xff;
    }
    if (address <= ADDR.wramEnd) return this.wram[address - 0xc000];
    if (address <= ADDR.echoEnd) {
      return this.wram[address - 0xe000];
    }
    if (address <= ADDR.oamEnd) return this.video.readOam(address);
    if (address < ADDR.ioStart) return 0xff;
    if (address <= ADDR.ioEnd) return this.readIo(address);
    if (address <= ADDR.hramEnd) return this.hram[address - 0xff80];
    return this.interruptEnable;
  }

  write(address, value) {
    address &= 0xffff;
    value &= 0xff;
    if (this.onWrite) this.onWrite(address, value);
    this.writeRaw(address, value);
  }

  writeRaw(address, value) {
    if (address <= ADDR.romBankEnd) {
      if (this.cartridge) this.cartridge.writeMapper(address, value);
      return;
    }
    if (address <= ADDR.vramEnd) {
      this.video.writeVram(address, value);
      return;
    }
    if (address <= ADDR.cartRamEnd) {
      if (this.cartridge) this.cartridge.writeRam(address, value);
      return;
    }
    if (address <= ADDR.wramEnd) {
      this.wram[address - 0xc000] = value;
      return;
    }
    if (address <= ADDR.echoEnd) {
      this.wram[address - 0xe000] = value;
      return;
    }
    if (address <= ADDR.oamEnd) {
      this.video.writeOam(address, value);
      return;
    }
    if (address < ADDR.ioStart) return;
    if (address <= ADDR.ioEnd) {
      this.writeIo(address, value);
      return;
    }
    if (address <= ADDR.hramEnd) {
      this.hram[address - 0xff80] = value;
      return;
    }
    this.interruptEnable = value & 0x1f;
  }

  readIo(address) {
    if (address === IO.JOYP) return this.joypad.readRegister();
    if (address === IO.SB || address === IO.SC) {
      return this.serial.readRegister(address);
    }
    if (address >= IO.DIV && address <= IO.TAC) {
      return this.timer.readRegister(address);
    }
    if (address === IO.IF) return 0xe0 | this.interruptFlags;
    if (address >= IO.CH1_SWEEP && address <= IO.WAVE_RAM_END) {
      return this.audio.readRegister(address);
    }
    if (address === IO.DMA) return this.dmaRegister;
    if (
      address === IO.LCDC ||
      address === IO.STAT ||
      address === IO.SCY ||
      address === IO.SCX ||
      address === IO.LY ||
      address === IO.LYC ||
      address === IO.BGP ||
      address === IO.OBP0 ||
      address === IO.OBP1 ||
      address === IO.WY ||
      address === IO.WX
    ) {
      return this.video.readRegister(address);
    }
    if (address >= IO.HDMA_SRC_HI && address <= IO.HDMA_CTRL) {
      return this.readHdma(address);
    }
    if (address === IO.BOOT_DISABLE) return this.bootDisabled ? 0xff : 0x00;
    return this.ioStorage[address - 0xff00];
  }

  writeIo(address, value) {
    if (address === IO.JOYP) {
      this.joypad.writeRegister(value);
      return;
    }
    if (address === IO.SB || address === IO.SC) {
      this.serial.writeRegister(address, value);
      return;
    }
    if (address >= IO.DIV && address <= IO.TAC) {
      this.timer.writeRegister(address, value);
      return;
    }
    if (address === IO.IF) {
      this.interruptFlags = value & 0x1f;
      return;
    }
    if (address >= IO.CH1_SWEEP && address <= IO.WAVE_RAM_END) {
      this.audio.writeRegister(address, value);
      return;
    }
    if (address === IO.DMA) {
      this.startDma(value);
      return;
    }
    if (
      address === IO.LCDC ||
      address === IO.STAT ||
      address === IO.SCY ||
      address === IO.SCX ||
      address === IO.LY ||
      address === IO.LYC ||
      address === IO.BGP ||
      address === IO.OBP0 ||
      address === IO.OBP1 ||
      address === IO.WY ||
      address === IO.WX
    ) {
      this.video.writeRegister(address, value);
      return;
    }
    if (address >= IO.HDMA_SRC_HI && address <= IO.HDMA_CTRL) {
      this.writeHdma(address, value);
      return;
    }
    if (address === IO.BOOT_DISABLE) {
      if (value !== 0) this.bootDisabled = true;
      return;
    }
    this.ioStorage[address - 0xff00] = value;
  }

  startDma(value) {
    this.dmaRegister = value & 0xff;
    this.dmaSource = (value & 0xff) << 8;
    this.dmaIndex = 0;
    this.dmaActive = true;
  }

  // OAM DMA copies one byte per cycle and stalls the CPU while active.
  stepDma(cycles) {
    let remaining = cycles;
    while (this.dmaActive && remaining > 0) {
      const byte = this.readRaw((this.dmaSource + this.dmaIndex) & 0xffff);
      this.video.dmaWriteOam(this.dmaIndex, byte);
      this.dmaIndex += 1;
      remaining -= 1;
      if (this.dmaIndex >= OAM_BYTES) {
        this.dmaActive = false;
      }
    }
    return cycles - remaining;
  }

  readHdma(address) {
    switch (address) {
      case IO.HDMA_SRC_HI: return (this.hdmaSource >> 8) & 0xff;
      case IO.HDMA_SRC_LO: return this.hdmaSource & 0xf0;
      case IO.HDMA_DST_HI: return (this.hdmaDestination >> 8) & 0x1f;
      case IO.HDMA_DST_LO: return this.hdmaDestination & 0xf0;
      case IO.HDMA_CTRL:
        if (this.hdmaBlocksRemaining === 0) return 0xff;
        return (this.hdmaBlocksRemaining - 1) & 0x7f;
      default: return 0xff;
    }
  }

  writeHdma(address, value) {
    switch (address) {
      case IO.HDMA_SRC_HI:
        this.hdmaSource = (value << 8) | (this.hdmaSource & 0x00f0);
        break;
      case IO.HDMA_SRC_LO:
        this.hdmaSource = (this.hdmaSource & 0xff00) | (value & 0xf0);
        break;
      case IO.HDMA_DST_HI:
        this.hdmaDestination =
          ((value & 0x1f) << 8) | (this.hdmaDestination & 0x00f0);
        break;
      case IO.HDMA_DST_LO:
        this.hdmaDestination =
          (this.hdmaDestination & 0x1f00) | (value & 0xf0);
        break;
      case IO.HDMA_CTRL: {
        const blocks = (value & 0x7f) + 1;
        if ((value & 0x80) === 0 && this.hdmaHblankMode &&
            this.hdmaBlocksRemaining > 0) {
          this.hdmaBlocksRemaining = 0;
          this.hdmaHblankMode = false;
          break;
        }
        this.hdmaBlocksRemaining = blocks;
        this.hdmaHblankMode = (value & 0x80) !== 0;
        if (!this.hdmaHblankMode) {
          this.transferHdmaBlocks(blocks);
          this.hdmaStallCycles += blocks * 32;
        }
        break;
      }
      default:
        break;
    }
  }

  transferHdmaBlocks(blocks) {
    for (let block = 0; block < blocks; block += 1) {
      for (let i = 0; i < 16; i += 1) {
        const byte = this.readRaw((this.hdmaSource + i) & 0xffff);
        this.video.dmaWriteVram(this.hdmaDestination + i, byte);
      }
      this.hdmaSource = (this.hdmaSource + 16) & 0xfff0;
      this.hdmaDestination = (this.hdmaDestination + 16) & 0x1ff0;
      this.hdmaBlocksRemaining -= 1;
    }
    if (this.hdmaBlocksRemaining <= 0) {
      this.hdmaBlocksRemaining = 0;
      this.hdmaHblankMode = false;
    }
  }

  onHblank() {
    if (this.hdmaHblankMode && this.hdmaBlocksRemaining > 0) {
      this.transferHdmaBlocks(1);
      this.hdmaStallCycles += 32;
    }
  }

  readWord(address) {
    const low = this.read(address);
    const high = this.read((address + 1) & 0xffff);
    return low | (high << 8);
  }

  writeWord(address, value) {
    this.write(address, value & 0xff);
    this.write((address + 1) & 0xffff, (value >> 8) & 0xff);
  }

  peekRange(start, length) {
    const out = new Uint8Array(length);
    for (let i = 0; i < length; i += 1) {
      out[i] = this.readRaw((start + i) & 0xffff);
    }
    return out;
  }

  snapshotState() {
    return {
      wram: new Uint8Array(this.wram),
      hram: new Uint8Array(this.hram),
      ioStorage: new Uint8Array(this.ioStorage),
      interruptFlags: this.interruptFlags,
      interruptEnable: this.interruptEnable,
      bootDisabled: this.bootDisabled,
      dmaSource: this.dmaSource,
      dmaIndex: this.dmaIndex,
      dmaActive: this.dmaActive,
      dmaRegister: this.dmaRegister,
      hdmaSource: this.hdmaSource,
      hdmaDestination: this.hdmaDestination,
      hdmaBlocksRemaining: this.hdmaBlocksRemaining,
      hdmaHblankMode: this.hdmaHblankMode,
      hdmaStallCycles: this.hdmaStallCycles,
    };
  }

  restoreState(state) {
    this.wram.set(state.wram);
    this.hram.set(state.hram);
    this.ioStorage.set(state.ioStorage);
    this.interruptFlags = state.interruptFlags;
    this.interruptEnable = state.interruptEnable;
    this.bootDisabled = state.bootDisabled;
    this.dmaSource = state.dmaSource;
    this.dmaIndex = state.dmaIndex;
    this.dmaActive = state.dmaActive;
    this.dmaRegister = state.dmaRegister;
    this.hdmaSource = state.hdmaSource;
    this.hdmaDestination = state.hdmaDestination;
    this.hdmaBlocksRemaining = state.hdmaBlocksRemaining;
    this.hdmaHblankMode = state.hdmaHblankMode;
    this.hdmaStallCycles = state.hdmaStallCycles;
  }
}

export { INTERRUPT };
