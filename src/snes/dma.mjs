export const DMA_TRANSFER_PATTERNS = Object.freeze([
  Object.freeze([0]),
  Object.freeze([0, 1]),
  Object.freeze([0, 0]),
  Object.freeze([0, 0, 1, 1]),
  Object.freeze([0, 1, 2, 3]),
  Object.freeze([0, 1, 0, 1]),
  Object.freeze([0, 0]),
  Object.freeze([0, 0, 1, 1]),
]);
export class DmaChannel {
  constructor(index) {
    this.index = index;
    this.reset();
  }
  reset() {
    this.control = 0;
    this.destination = 0;
    this.sourceAddress = 0;
    this.sourceBank = 0;
    this.transferSize = 0;
    this.indirectAddress = 0;
    this.indirectBank = 0;
    this.hdmaLineCounter = 0;
    this.hdmaTableAddress = 0;
    this.hdmaRepeat = false;
    this.hdmaActive = false;
    this.hdmaFinished = false;
  }
  get directionToCpu() {
    return (this.control & 0x80) !== 0;
  }
  get indirect() {
    return (this.control & 0x40) !== 0;
  }
  get decrement() {
    return (this.control & 0x10) !== 0;
  }
  get fixedSource() {
    return (this.control & 0x08) !== 0;
  }
  get transferMode() {
    return this.control & 7;
  }
  get pattern() {
    return DMA_TRANSFER_PATTERNS[this.transferMode];
  }
  writeRegister(reg, value) {
    const v = value & 0xff;
    switch (reg & 0x0f) {
      case 0x0:
        this.control = v;
        break;
      case 0x1:
        this.destination = v;
        break;
      case 0x2:
        this.sourceAddress = (this.sourceAddress & 0xff00) | v;
        break;
      case 0x3:
        this.sourceAddress = (this.sourceAddress & 0x00ff) | (v << 8);
        break;
      case 0x4:
        this.sourceBank = v;
        break;
      case 0x5:
        this.transferSize = (this.transferSize & 0xff00) | v;
        this.indirectAddress = (this.indirectAddress & 0xff00) | v;
        break;
      case 0x6:
        this.transferSize = (this.transferSize & 0x00ff) | (v << 8);
        this.indirectAddress = (this.indirectAddress & 0x00ff) | (v << 8);
        break;
      case 0x7:
        this.indirectBank = v;
        break;
      case 0x8:
        this.hdmaTableAddress = (this.hdmaTableAddress & 0xff00) | v;
        break;
      case 0x9:
        this.hdmaTableAddress = (this.hdmaTableAddress & 0x00ff) | (v << 8);
        break;
      case 0xa:
        this.hdmaLineCounter = v;
        break;
      default:
        break;
    }
  }
  readRegister(reg) {
    switch (reg & 0x0f) {
      case 0x0: return this.control;
      case 0x1: return this.destination;
      case 0x2: return this.sourceAddress & 0xff;
      case 0x3: return (this.sourceAddress >> 8) & 0xff;
      case 0x4: return this.sourceBank;
      case 0x5: return this.transferSize & 0xff;
      case 0x6: return (this.transferSize >> 8) & 0xff;
      case 0x7: return this.indirectBank;
      case 0x8: return this.hdmaTableAddress & 0xff;
      case 0x9: return (this.hdmaTableAddress >> 8) & 0xff;
      case 0xa: return this.hdmaLineCounter;
      default: return 0;
    }
  }
  snapshot() {
    return {
      control: this.control,
      destination: this.destination,
      sourceAddress: this.sourceAddress,
      sourceBank: this.sourceBank,
      transferSize: this.transferSize,
      indirectAddress: this.indirectAddress,
      indirectBank: this.indirectBank,
      hdmaLineCounter: this.hdmaLineCounter,
      hdmaTableAddress: this.hdmaTableAddress,
      hdmaRepeat: this.hdmaRepeat,
      hdmaActive: this.hdmaActive,
      hdmaFinished: this.hdmaFinished,
    };
  }
  restore(state) {
    Object.assign(this, state);
  }
}
export class DmaController {
  constructor(bus = null) {
    this.bus = bus;
    this.channels = Array.from({ length: 8 }, (_, i) => new DmaChannel(i));
    this.hdmaEnableMask = 0;
    this.totalBytesTransferred = 0;
    this.totalTransfers = 0;
  }
  attachBus(bus) {
    this.bus = bus;
  }
  reset() {
    for (const channel of this.channels) channel.reset();
    this.hdmaEnableMask = 0;
    this.totalBytesTransferred = 0;
    this.totalTransfers = 0;
  }
  writeRegister(addr, value) {
    if (addr === 0x420b) return this.startDma(value);
    if (addr === 0x420c) {
      this.hdmaEnableMask = value & 0xff;
      this.initHdma();
      return 0;
    }
    if (addr >= 0x4300 && addr <= 0x437f) {
      const channel = this.channels[(addr >> 4) & 7];
      channel.writeRegister(addr & 0x0f, value);
    }
    return 0;
  }
  readRegister(addr) {
    if (addr >= 0x4300 && addr <= 0x437f) {
      const channel = this.channels[(addr >> 4) & 7];
      return channel.readRegister(addr & 0x0f);
    }
    if (addr === 0x420c) return this.hdmaEnableMask;
    return 0;
  }
  bBusAddress(channel, patternOffset) {
    return 0x2100 + ((channel.destination + patternOffset) & 0xff);
  }
  transferByte(channel, patternOffset) {
    if (!this.bus) throw new Error("DMA controller has no bus attached");
    const bAddr = this.bBusAddress(channel, patternOffset);
    if (channel.directionToCpu) {
      const value = this.bus.read24(bAddr);
      const target = (channel.sourceBank << 16) | channel.sourceAddress;
      this.bus.write24(target, value);
    } else {
      const source = (channel.sourceBank << 16) | channel.sourceAddress;
      const value = this.bus.read24(source);
      this.bus.write24(bAddr, value);
    }
    if (!channel.fixedSource) {
      const delta = channel.decrement ? -1 : 1;
      channel.sourceAddress = (channel.sourceAddress + delta) & 0xffff;
    }
    this.totalBytesTransferred++;
  }
  runChannel(channel) {
    let remaining = channel.transferSize === 0 ? 0x10000 : channel.transferSize;
    const pattern = channel.pattern;
    let patternIndex = 0;
    let cycles = 8;
    while (remaining > 0) {
      this.transferByte(channel, pattern[patternIndex % pattern.length]);
      patternIndex++;
      remaining--;
      cycles += 8;
    }
    channel.transferSize = 0;
    this.totalTransfers++;
    return cycles;
  }
  startDma(mask) {
    let cycles = 0;
    for (let i = 0; i < 8; i++) {
      if (mask & (1 << i)) cycles += this.runChannel(this.channels[i]);
    }
    return cycles;
  }
  initHdma() {
    for (let i = 0; i < 8; i++) {
      const channel = this.channels[i];
      if (this.hdmaEnableMask & (1 << i)) {
        channel.hdmaTableAddress = channel.sourceAddress;
        channel.hdmaActive = true;
        channel.hdmaFinished = false;
        channel.hdmaLineCounter = 0;
        this.loadHdmaEntry(channel);
      } else {
        channel.hdmaActive = false;
      }
    }
  }
  readTableByte(channel) {
    const addr = (channel.sourceBank << 16) | channel.hdmaTableAddress;
    const value = this.bus.read24(addr);
    channel.hdmaTableAddress = (channel.hdmaTableAddress + 1) & 0xffff;
    return value;
  }
  loadHdmaEntry(channel) {
    const countByte = this.readTableByte(channel);
    if (countByte === 0) {
      channel.hdmaFinished = true;
      channel.hdmaActive = false;
      channel.hdmaLineCounter = 0;
      return false;
    }
    channel.hdmaRepeat = (countByte & 0x80) !== 0;
    channel.hdmaLineCounter = countByte & 0x7f;
    if (channel.indirect) {
      const lo = this.readTableByte(channel);
      const hi = this.readTableByte(channel);
      channel.indirectAddress = lo | (hi << 8);
    }
    return true;
  }
  hdmaTransferOnce(channel) {
    const pattern = channel.pattern;
    for (let i = 0; i < pattern.length; i++) {
      const bAddr = this.bBusAddress(channel, pattern[i]);
      let value;
      if (channel.indirect) {
        const source = (channel.indirectBank << 16) | channel.indirectAddress;
        value = this.bus.read24(source);
        channel.indirectAddress = (channel.indirectAddress + 1) & 0xffff;
      } else {
        value = this.readTableByte(channel);
      }
      if (channel.directionToCpu) {
        const target = (channel.sourceBank << 16) | channel.hdmaTableAddress;
        this.bus.write24(target, value);
      } else {
        this.bus.write24(bAddr, value);
      }
      this.totalBytesTransferred++;
    }
  }
  runHdmaScanline() {
    let cycles = 0;
    for (let i = 0; i < 8; i++) {
      if (!(this.hdmaEnableMask & (1 << i))) continue;
      const channel = this.channels[i];
      if (!channel.hdmaActive || channel.hdmaFinished) continue;
      if (channel.hdmaRepeat || channel.hdmaLineCounter === (this.dspLineCounter ?? -1)) {
        this.hdmaTransferOnce(channel);
        cycles += 8 + channel.pattern.length * 8;
      } else if (!this.hdmaTransferredThisEntry(channel)) {
        this.hdmaTransferOnce(channel);
        channel.hdmaTransferred = true;
        cycles += 8 + channel.pattern.length * 8;
      }
      channel.hdmaLineCounter--;
      if (channel.hdmaLineCounter <= 0) {
        channel.hdmaTransferred = false;
        this.loadHdmaEntry(channel);
      }
    }
    return cycles;
  }
  hdmaTransferredThisEntry(channel) {
    return Boolean(channel.hdmaTransferred);
  }
  snapshot() {
    return {
      channels: this.channels.map((channel) => channel.snapshot()),
      hdmaEnableMask: this.hdmaEnableMask,
      totalBytesTransferred: this.totalBytesTransferred,
      totalTransfers: this.totalTransfers,
    };
  }
  restore(state) {
    state.channels.forEach((saved, i) => this.channels[i].restore(saved));
    this.hdmaEnableMask = state.hdmaEnableMask;
    this.totalBytesTransferred = state.totalBytesTransferred;
    this.totalTransfers = state.totalTransfers;
  }
}
