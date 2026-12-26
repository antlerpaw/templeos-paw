export class Bus {
  constructor({ ppu, apu, mapper, controller1, controller2 }) {
    this.ram = new Uint8Array(0x800);
    this.ppu = ppu;
    this.apu = apu;
    this.mapper = mapper;
    this.controller1 = controller1;
    this.controller2 = controller2;
    this.dmaStallCycles = 0;
    this.openBus = 0;
    this.totalDmaTransfers = 0;
  }

  reset() {
    this.dmaStallCycles = 0;
    this.openBus = 0;
  }

  cpuRead(address) {
    const addr = address & 0xffff;
    let value;
    if (addr < 0x2000) {
      value = this.ram[addr & 0x07ff];
    } else if (addr < 0x4000) {
      value = this.ppu.cpuRead(addr & 0x07);
    } else if (addr === 0x4015) {
      value = this.apu.readStatus();
    } else if (addr === 0x4016) {
      value = this.controller1.read();
    } else if (addr === 0x4017) {
      value = this.controller2.read();
    } else if (addr >= 0x4000 && addr < 0x4020) {
      value = this.openBus;
    } else {
      value = this.mapper.cpuRead(addr);
    }
    this.openBus = value & 0xff;
    return this.openBus;
  }

  cpuPeek(address) {
    const addr = address & 0xffff;
    if (addr < 0x2000) {
      return this.ram[addr & 0x07ff];
    }
    if (addr >= 0x6000) {
      return this.mapper.cpuRead(addr) & 0xff;
    }
    return this.openBus;
  }

  cpuWrite(address, value) {
    const addr = address & 0xffff;
    const byte = value & 0xff;
    this.openBus = byte;
    if (addr < 0x2000) {
      this.ram[addr & 0x07ff] = byte;
      return;
    }
    if (addr < 0x4000) {
      this.ppu.cpuWrite(addr & 0x07, byte);
      return;
    }
    if (addr === 0x4014) {
      this.performOamDma(byte);
      return;
    }
    if (addr === 0x4016) {
      this.controller1.write(byte);
      this.controller2.write(byte);
      return;
    }
    if (addr >= 0x4000 && addr < 0x4020) {
      this.apu.write(addr, byte);
      return;
    }
    this.mapper.cpuWrite(addr, byte);
  }

  performOamDma(page) {
    const base = (page & 0xff) << 8;
    for (let i = 0; i < 256; i += 1) {
      const value = this.cpuRead(base + i);
      this.ppu.oam[(this.ppu.oamAddr + i) & 0xff] = value;
    }
    this.totalDmaTransfers += 1;
    this.dmaStallCycles += 513;
  }

  takeDmaStallCycles(cpuTotalCycles) {
    if (this.dmaStallCycles === 0) {
      return 0;
    }
    let stall = this.dmaStallCycles;
    this.dmaStallCycles = 0;
    if ((cpuTotalCycles & 1) !== 0) {
      stall += 1;
    }
    return stall;
  }

  irqAsserted() {
    return this.apu.irqAsserted() || this.mapper.irqAsserted();
  }

  serialize() {
    return {
      ram: Array.from(this.ram),
      openBus: this.openBus,
      totalDmaTransfers: this.totalDmaTransfers,
    };
  }

  restore(state) {
    this.ram.set(state.ram);
    this.openBus = state.openBus & 0xff;
    this.totalDmaTransfers = state.totalDmaTransfers;
    this.dmaStallCycles = 0;
  }
}
