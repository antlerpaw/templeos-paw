import { u16 } from "./util.mjs";
export class Bus {
  constructor(options = {}) {
    this.wram = new Uint8Array(0x20000);
    this.cartridge = options.cartridge ?? null;
    this.ppu = options.ppu ?? null;
    this.apu = options.apu ?? null;
    this.dma = options.dma ?? null;
    this.controllers = options.controllers ?? null;
    this.openBus = 0;
    this.wramPortAddress = 0;
    this.nmiEnable = false;
    this.irqMode = 0;
    this.autoJoypadEnable = false;
    this.fastRomEnable = false;
    this.nmiFlag = false;
    this.irqFlag = false;
    this.hTimer = 0;
    this.vTimer = 0;
    this.multiplicand = 0;
    this.multiplyResult = 0;
    this.dividend = 0;
    this.divisor = 0;
    this.quotient = 0;
    this.remainder = 0;
    this.joypadBusy = false;
    this.cpuIoRegisters = new Uint8Array(0x20);
    this.readCount = 0;
    this.writeCount = 0;
    if (this.dma) this.dma.attachBus(this);
  }
  attach(partial) {
    Object.assign(this, partial);
    if (this.dma) this.dma.attachBus(this);
    return this;
  }
  reset() {
    this.wram.fill(0);
    this.openBus = 0;
    this.wramPortAddress = 0;
    this.nmiEnable = false;
    this.irqMode = 0;
    this.autoJoypadEnable = false;
    this.fastRomEnable = false;
    this.nmiFlag = false;
    this.irqFlag = false;
    this.hTimer = 0;
    this.vTimer = 0;
    this.multiplicand = 0;
    this.multiplyResult = 0;
    this.dividend = 0;
    this.divisor = 0;
    this.quotient = 0;
    this.remainder = 0;
    this.cpuIoRegisters.fill(0);
    this.readCount = 0;
    this.writeCount = 0;
  }
  isSystemBank(bank) {
    return bank <= 0x3f || (bank >= 0x80 && bank <= 0xbf);
  }
  read24(address24) {
    const bank = (address24 >> 16) & 0xff;
    const addr = address24 & 0xffff;
    return this.read(bank, addr);
  }
  write24(address24, value) {
    const bank = (address24 >> 16) & 0xff;
    const addr = address24 & 0xffff;
    this.write(bank, addr, value);
  }
  read(bank, addr) {
    this.readCount++;
    const b = bank & 0xff;
    const a = addr & 0xffff;
    let value;
    if (b === 0x7e || b === 0x7f) {
      value = this.wram[((b - 0x7e) << 16) | a];
    } else if (this.isSystemBank(b) && a < 0x2000) {
      value = this.wram[a];
    } else if (this.isSystemBank(b) && a >= 0x2100 && a <= 0x21ff) {
      value = this.readIoRegister(a);
    } else if (this.isSystemBank(b) && a >= 0x4000 && a <= 0x43ff) {
      value = this.readCpuRegister(a);
    } else if (this.cartridge) {
      value = this.cartridge.read(b, a);
    } else {
      value = this.openBus;
    }
    this.openBus = value & 0xff;
    return this.openBus;
  }
  write(bank, addr, value) {
    this.writeCount++;
    const b = bank & 0xff;
    const a = addr & 0xffff;
    const v = value & 0xff;
    this.openBus = v;
    if (b === 0x7e || b === 0x7f) {
      this.wram[((b - 0x7e) << 16) | a] = v;
      return;
    }
    if (this.isSystemBank(b) && a < 0x2000) {
      this.wram[a] = v;
      return;
    }
    if (this.isSystemBank(b) && a >= 0x2100 && a <= 0x21ff) {
      this.writeIoRegister(a, v);
      return;
    }
    if (this.isSystemBank(b) && a >= 0x4000 && a <= 0x43ff) {
      this.writeCpuRegister(a, v);
      return;
    }
    if (this.cartridge) this.cartridge.write(b, a, v);
  }
  read16(bank, addr) {
    const lo = this.read(bank, addr);
    const hi = this.read(bank, (addr + 1) & 0xffff);
    return lo | (hi << 8);
  }
  write16(bank, addr, value) {
    this.write(bank, addr, value & 0xff);
    this.write(bank, (addr + 1) & 0xffff, (value >> 8) & 0xff);
  }
  read24Value(address24) {
    const lo = this.read16((address24 >> 16) & 0xff, address24 & 0xffff);
    const bank = this.read(((address24 >> 16) & 0xff), (address24 + 2) & 0xffff);
    return lo | (bank << 16);
  }
  readIoRegister(addr) {
    if (addr >= 0x2100 && addr <= 0x213f) {
      return this.ppu ? this.ppu.readRegister(addr) : this.openBus;
    }
    if (addr >= 0x2140 && addr <= 0x2143) {
      return this.apu ? this.apu.readPort(addr - 0x2140) : 0;
    }
    if (addr === 0x2180) {
      const value = this.wram[this.wramPortAddress & 0x1ffff];
      this.wramPortAddress = (this.wramPortAddress + 1) & 0x1ffff;
      return value;
    }
    if (addr >= 0x2181 && addr <= 0x2183) return this.openBus;
    if (addr === 0x4016) {
      return this.controllers ? this.controllers.readPort(0) | (this.openBus & 0xfe) : 1;
    }
    if (addr === 0x4017) {
      return this.controllers ? this.controllers.readPort(1) | (this.openBus & 0xfe) : 1;
    }
    return this.openBus;
  }
  writeIoRegister(addr, value) {
    if (addr >= 0x2100 && addr <= 0x213f) {
      if (this.ppu) this.ppu.writeRegister(addr, value);
      return;
    }
    if (addr >= 0x2140 && addr <= 0x2143) {
      if (this.apu) this.apu.writePort(addr - 0x2140, value);
      return;
    }
    if (addr === 0x2180) {
      this.wram[this.wramPortAddress & 0x1ffff] = value;
      this.wramPortAddress = (this.wramPortAddress + 1) & 0x1ffff;
      return;
    }
    if (addr === 0x2181) {
      this.wramPortAddress = (this.wramPortAddress & 0x1ff00) | value;
      return;
    }
    if (addr === 0x2182) {
      this.wramPortAddress = (this.wramPortAddress & 0x100ff) | (value << 8);
      return;
    }
    if (addr === 0x2183) {
      this.wramPortAddress = (this.wramPortAddress & 0x0ffff) | ((value & 1) << 16);
      return;
    }
    if (addr === 0x4016) {
      if (this.controllers) this.controllers.writeStrobe(value);
    }
  }
  readCpuRegister(addr) {
    if (addr === 0x4016 || addr === 0x4017) return this.readIoRegister(addr);
    if (addr >= 0x4300 && addr <= 0x437f) {
      return this.dma ? this.dma.readRegister(addr) : 0;
    }
    switch (addr) {
      case 0x4210: {
        const value = (this.nmiFlag ? 0x80 : 0) | 0x02;
        this.nmiFlag = false;
        if (this.ppu) this.ppu.nmiFlag = false;
        return value;
      }
      case 0x4211: {
        const value = this.irqFlag ? 0x80 : 0;
        this.irqFlag = false;
        return value;
      }
      case 0x4212: {
        let value = 0;
        if (this.ppu && this.ppu.inVblank) value |= 0x80;
        if (this.ppu && this.ppu.inHblank) value |= 0x40;
        if (this.joypadBusy) value |= 1;
        return value;
      }
      case 0x4213:
        return this.openBus;
      case 0x4214:
        return this.quotient & 0xff;
      case 0x4215:
        return (this.quotient >> 8) & 0xff;
      case 0x4216:
        return (this.multiplyResult !== 0 ? this.multiplyResult : this.remainder) & 0xff;
      case 0x4217:
        return ((this.multiplyResult !== 0 ? this.multiplyResult : this.remainder) >> 8) & 0xff;
      default:
        if (addr >= 0x4218 && addr <= 0x421f) {
          return this.controllers ? this.controllers.readAutoRegister(addr) : 0;
        }
        return this.openBus;
    }
  }
  writeCpuRegister(addr, value) {
    if (addr === 0x4016) {
      this.writeIoRegister(addr, value);
      return;
    }
    if (addr >= 0x4300 && addr <= 0x437f) {
      if (this.dma) this.dma.writeRegister(addr, value);
      return;
    }
    if (addr >= 0x4200 && addr <= 0x421f) this.cpuIoRegisters[addr - 0x4200] = value;
    switch (addr) {
      case 0x4200:
        this.nmiEnable = (value & 0x80) !== 0;
        this.irqMode = (value >> 4) & 3;
        this.autoJoypadEnable = (value & 1) !== 0;
        if (this.controllers) this.controllers.autoJoypadEnabled = this.autoJoypadEnable;
        break;
      case 0x4201:
        this.programmableIo = value;
        break;
      case 0x4202:
        this.multiplicand = value;
        break;
      case 0x4203:
        this.multiplyResult = u16(this.multiplicand * value);
        this.remainder = this.multiplyResult;
        break;
      case 0x4204:
        this.dividend = (this.dividend & 0xff00) | value;
        break;
      case 0x4205:
        this.dividend = (this.dividend & 0x00ff) | (value << 8);
        break;
      case 0x4206:
        this.divisor = value;
        if (value === 0) {
          this.quotient = 0xffff;
          this.remainder = this.dividend;
        } else {
          this.quotient = Math.floor(this.dividend / value) & 0xffff;
          this.remainder = this.dividend % value;
        }
        this.multiplyResult = 0;
        break;
      case 0x4207:
        this.hTimer = (this.hTimer & 0x100) | value;
        break;
      case 0x4208:
        this.hTimer = (this.hTimer & 0xff) | ((value & 1) << 8);
        break;
      case 0x4209:
        this.vTimer = (this.vTimer & 0x100) | value;
        break;
      case 0x420a:
        this.vTimer = (this.vTimer & 0xff) | ((value & 1) << 8);
        break;
      case 0x420b:
        if (this.dma) this.lastDmaCycles = this.dma.startDma(value);
        break;
      case 0x420c:
        if (this.dma) this.dma.writeRegister(addr, value);
        break;
      case 0x420d:
        this.fastRomEnable = (value & 1) !== 0;
        break;
      default:
        break;
    }
  }
  triggerNmi() {
    this.nmiFlag = true;
    if (this.ppu) this.ppu.nmiFlag = true;
    return this.nmiEnable;
  }
  triggerIrq() {
    this.irqFlag = true;
    return this.irqMode !== 0;
  }
  snapshot() {
    return {
      wram: Array.from(this.wram),
      openBus: this.openBus,
      wramPortAddress: this.wramPortAddress,
      nmiEnable: this.nmiEnable,
      irqMode: this.irqMode,
      autoJoypadEnable: this.autoJoypadEnable,
      fastRomEnable: this.fastRomEnable,
      nmiFlag: this.nmiFlag,
      irqFlag: this.irqFlag,
      hTimer: this.hTimer,
      vTimer: this.vTimer,
      multiplicand: this.multiplicand,
      multiplyResult: this.multiplyResult,
      dividend: this.dividend,
      divisor: this.divisor,
      quotient: this.quotient,
      remainder: this.remainder,
    };
  }
  restore(state) {
    this.wram.set(state.wram);
    this.openBus = state.openBus;
    this.wramPortAddress = state.wramPortAddress;
    this.nmiEnable = state.nmiEnable;
    this.irqMode = state.irqMode;
    this.autoJoypadEnable = state.autoJoypadEnable;
    this.fastRomEnable = state.fastRomEnable;
    this.nmiFlag = state.nmiFlag;
    this.irqFlag = state.irqFlag;
    this.hTimer = state.hTimer;
    this.vTimer = state.vTimer;
    this.multiplicand = state.multiplicand;
    this.multiplyResult = state.multiplyResult;
    this.dividend = state.dividend;
    this.divisor = state.divisor;
    this.quotient = state.quotient;
    this.remainder = state.remainder;
  }
}
