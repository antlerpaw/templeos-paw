import {
  CPU_CLOCK_HZ,
  INT_SERIAL,
  INT_TIMER,
  INTERRUPT_VECTORS,
} from "./constants.mjs";
export class InterruptController {
  constructor() {
    this.enableRegister = 0;
    this.flagRegister = 0;
  }
  request(interrupt) {
    this.flagRegister |= 1 << interrupt;
  }
  clear(interrupt) {
    this.flagRegister &= ~(1 << interrupt);
  }
  pending() {
    return this.enableRegister & this.flagRegister & 0x1f;
  }
  highestPending() {
    const pending = this.pending();
    for (let interrupt = 0; interrupt < 5; interrupt += 1) {
      if (pending & (1 << interrupt)) return interrupt;
    }
    return -1;
  }
  vectorFor(interrupt) {
    return INTERRUPT_VECTORS[interrupt];
  }
  readEnable() {
    return this.enableRegister;
  }
  writeEnable(value) {
    this.enableRegister = value & 0xff;
  }
  readFlags() {
    return 0xe0 | (this.flagRegister & 0x1f);
  }
  writeFlags(value) {
    this.flagRegister = value & 0x1f;
  }
  reset() {
    this.enableRegister = 0;
    this.flagRegister = 0;
  }
  serialize() {
    return { enable: this.enableRegister, flags: this.flagRegister };
  }
  deserialize(state) {
    this.enableRegister = state.enable & 0xff;
    this.flagRegister = state.flags & 0x1f;
  }
}
const TIMER_PERIODS = [1024, 16, 64, 256];
const TIMER_BITS = [9, 3, 5, 7];
export class Timer {
  constructor(interrupts) {
    this.interrupts = interrupts;
    this.divider = 0;
    this.counter = 0;
    this.modulo = 0;
    this.control = 0;
    this.overflowDelay = -1;
    this.totalOverflows = 0;
  }
  signal() {
    if ((this.control & 0x04) === 0) return 0;
    const bit = TIMER_BITS[this.control & 3];
    return (this.divider >> bit) & 1;
  }
  step(cycles) {
    for (let i = 0; i < cycles; i += 1) {
      const before = this.signal();
      this.divider = (this.divider + 1) & 0xffff;
      const after = this.signal();
      if (before === 1 && after === 0) this.incrementCounter();
      if (this.overflowDelay > 0) {
        this.overflowDelay -= 1;
        if (this.overflowDelay === 0) {
          this.counter = this.modulo;
          this.interrupts.request(INT_TIMER);
          this.totalOverflows += 1;
          this.overflowDelay = -1;
        }
      }
    }
  }
  incrementCounter() {
    this.counter = (this.counter + 1) & 0xff;
    if (this.counter === 0) this.overflowDelay = 4;
  }
  readDivider() {
    return (this.divider >> 8) & 0xff;
  }
  writeDivider() {
    const before = this.signal();
    this.divider = 0;
    const after = this.signal();
    if (before === 1 && after === 0) this.incrementCounter();
  }
  readCounter() {
    return this.counter;
  }
  writeCounter(value) {
    this.counter = value & 0xff;
    if (this.overflowDelay > 0) this.overflowDelay = -1;
  }
  readModulo() {
    return this.modulo;
  }
  writeModulo(value) {
    this.modulo = value & 0xff;
  }
  readControl() {
    return 0xf8 | (this.control & 7);
  }
  writeControl(value) {
    const before = this.signal();
    this.control = value & 7;
    const after = this.signal();
    if (before === 1 && after === 0) this.incrementCounter();
  }
  periodCycles() {
    return TIMER_PERIODS[this.control & 3];
  }
  frequencyHz() {
    if ((this.control & 4) === 0) return 0;
    return CPU_CLOCK_HZ / this.periodCycles();
  }
  reset() {
    this.divider = 0xabcc;
    this.counter = 0;
    this.modulo = 0;
    this.control = 0;
    this.overflowDelay = -1;
    this.totalOverflows = 0;
  }
  serialize() {
    return {
      divider: this.divider,
      counter: this.counter,
      modulo: this.modulo,
      control: this.control,
      overflowDelay: this.overflowDelay,
      totalOverflows: this.totalOverflows,
    };
  }
  deserialize(state) {
    this.divider = state.divider & 0xffff;
    this.counter = state.counter & 0xff;
    this.modulo = state.modulo & 0xff;
    this.control = state.control & 7;
    this.overflowDelay = Number.isInteger(state.overflowDelay) ? state.overflowDelay : -1;
    this.totalOverflows = state.totalOverflows | 0;
  }
}
export class SerialPort {
  constructor(interrupts) {
    this.interrupts = interrupts;
    this.data = 0;
    this.control = 0;
    this.bitsRemaining = 0;
    this.cycleAccumulator = 0;
    this.peer = null;
    this.onByte = null;
    this.transferredBytes = 0;
    this.receivedBytes = [];
    this.fastClock = false;
  }
  connectPeer(peer) {
    this.peer = peer;
    if (peer && peer.peer !== this) peer.peer = this;
  }
  disconnect() {
    if (this.peer && this.peer.peer === this) this.peer.peer = null;
    this.peer = null;
  }
  get transferring() {
    return (this.control & 0x80) !== 0;
  }
  get internalClock() {
    return (this.control & 0x01) !== 0;
  }
  cyclesPerBit() {
    if ((this.control & 0x02) !== 0 || this.fastClock) return 16;
    return 512;
  }
  readData() {
    return this.data;
  }
  writeData(value) {
    this.data = value & 0xff;
  }
  readControl() {
    return 0x7c | (this.control & 0x83);
  }
  writeControl(value) {
    const wasTransferring = this.transferring;
    this.control = value & 0x83;
    if (this.transferring && !wasTransferring) {
      this.bitsRemaining = 8;
      this.cycleAccumulator = 0;
      if (!this.internalClock && !this.peer) {
        this.bitsRemaining = 8;
      }
    }
    if (!this.transferring) this.bitsRemaining = 0;
  }
  step(cycles) {
    if (!this.transferring || !this.internalClock || this.bitsRemaining <= 0) return;
    this.cycleAccumulator += cycles;
    const perBit = this.cyclesPerBit();
    while (this.cycleAccumulator >= perBit && this.bitsRemaining > 0) {
      this.cycleAccumulator -= perBit;
      this.shiftOneBit();
    }
  }
  shiftOneBit() {
    let incoming = 1;
    if (this.peer && this.peer.transferring) {
      incoming = (this.peer.data >> 7) & 1;
      const outgoing = (this.data >> 7) & 1;
      this.peer.data = ((this.peer.data << 1) | outgoing) & 0xff;
      this.peer.bitsRemaining -= 1;
      if (this.peer.bitsRemaining <= 0) this.peer.finishTransfer();
    }
    this.data = ((this.data << 1) | incoming) & 0xff;
    this.bitsRemaining -= 1;
    if (this.bitsRemaining <= 0) this.finishTransfer();
  }
  finishTransfer() {
    this.control &= ~0x80;
    this.bitsRemaining = 0;
    this.transferredBytes += 1;
    this.receivedBytes.push(this.data);
    if (this.receivedBytes.length > 4096) this.receivedBytes.shift();
    this.interrupts.request(INT_SERIAL);
    if (this.onByte) this.onByte(this.data);
  }
  externalClockPulse() {
    if (!this.transferring || this.internalClock) return false;
    this.shiftOneBit();
    return true;
  }
  reset() {
    this.data = 0;
    this.control = 0x7e;
    this.bitsRemaining = 0;
    this.cycleAccumulator = 0;
    this.transferredBytes = 0;
    this.receivedBytes = [];
  }
  serialize() {
    return {
      data: this.data,
      control: this.control,
      bitsRemaining: this.bitsRemaining,
      cycleAccumulator: this.cycleAccumulator,
      transferredBytes: this.transferredBytes,
      receivedBytes: [...this.receivedBytes],
    };
  }
  deserialize(state) {
    this.data = state.data & 0xff;
    this.control = state.control & 0x83;
    this.bitsRemaining = state.bitsRemaining | 0;
    this.cycleAccumulator = state.cycleAccumulator | 0;
    this.transferredBytes = state.transferredBytes | 0;
    this.receivedBytes = Array.isArray(state.receivedBytes) ? [...state.receivedBytes] : [];
  }
}
export class DmaController {
  constructor() {
    this.sourceHigh = 0;
    this.active = false;
    this.index = 0;
    this.delayCycles = 0;
    this.totalTransfers = 0;
  }
  start(sourceHigh) {
    this.sourceHigh = sourceHigh & 0xff;
    this.active = true;
    this.index = 0;
    this.delayCycles = 8;
    this.totalTransfers += 1;
  }
  step(cycles, bus, oam) {
    if (!this.active) return;
    let remaining = cycles;
    if (this.delayCycles > 0) {
      const used = Math.min(remaining, this.delayCycles);
      this.delayCycles -= used;
      remaining -= used;
    }
    while (remaining >= 4 && this.index < 160) {
      const source = (this.sourceHigh << 8) + this.index;
      oam[this.index] = bus.readRaw(source);
      this.index += 1;
      remaining -= 4;
    }
    if (this.index >= 160) this.active = false;
  }
  instantCopy(bus, oam) {
    const source = this.sourceHigh << 8;
    for (let i = 0; i < 160; i += 1) {
      oam[i] = bus.readRaw(source + i);
    }
    this.active = false;
    this.index = 160;
  }
  readRegister() {
    return this.sourceHigh;
  }
  serialize() {
    return {
      sourceHigh: this.sourceHigh,
      active: this.active,
      index: this.index,
      delayCycles: this.delayCycles,
      totalTransfers: this.totalTransfers,
    };
  }
  deserialize(state) {
    this.sourceHigh = state.sourceHigh & 0xff;
    this.active = Boolean(state.active);
    this.index = state.index | 0;
    this.delayCycles = state.delayCycles | 0;
    this.totalTransfers = state.totalTransfers | 0;
  }
  reset() {
    this.sourceHigh = 0;
    this.active = false;
    this.index = 0;
    this.delayCycles = 0;
    this.totalTransfers = 0;
  }
}
export class HdmaController {
  constructor() {
    this.source = 0;
    this.destination = 0;
    this.lengthBlocks = 0;
    this.hblankMode = false;
    this.active = false;
  }
  writeSourceHigh(value) {
    this.source = ((value & 0xff) << 8) | (this.source & 0xf0);
  }
  writeSourceLow(value) {
    this.source = (this.source & 0xff00) | (value & 0xf0);
  }
  writeDestHigh(value) {
    this.destination = 0x8000 | ((value & 0x1f) << 8) | (this.destination & 0xf0);
  }
  writeDestLow(value) {
    this.destination = (this.destination & 0xff00) | (value & 0xf0);
  }
  writeControl(value, bus, video) {
    const blocks = (value & 0x7f) + 1;
    if (this.active && (value & 0x80) === 0) {
      this.active = false;
      this.lengthBlocks = blocks;
      return 0;
    }
    this.lengthBlocks = blocks;
    this.hblankMode = (value & 0x80) !== 0;
    if (!this.hblankMode) {
      return this.transferBlocks(blocks, bus, video);
    }
    this.active = true;
    return 0;
  }
  transferBlocks(blocks, bus, video) {
    const count = Math.min(blocks, this.lengthBlocks || blocks);
    for (let block = 0; block < count; block += 1) {
      for (let i = 0; i < 16; i += 1) {
        const value = bus.readRaw(this.source & 0xffff);
        video.writeVram(this.destination & 0xffff, value, true);
        this.source = (this.source + 1) & 0xffff;
        this.destination = 0x8000 | ((this.destination + 1) & 0x1fff);
      }
      this.lengthBlocks -= 1;
    }
    if (this.lengthBlocks <= 0) this.active = false;
    return count * 32;
  }
  onHblank(bus, video) {
    if (!this.active || !this.hblankMode) return 0;
    return this.transferBlocks(1, bus, video);
  }
  readControl() {
    if (!this.active) return 0xff;
    return (this.lengthBlocks - 1) & 0x7f;
  }
  serialize() {
    return {
      source: this.source,
      destination: this.destination,
      lengthBlocks: this.lengthBlocks,
      hblankMode: this.hblankMode,
      active: this.active,
    };
  }
  deserialize(state) {
    this.source = state.source & 0xffff;
    this.destination = state.destination & 0xffff;
    this.lengthBlocks = state.lengthBlocks | 0;
    this.hblankMode = Boolean(state.hblankMode);
    this.active = Boolean(state.active);
  }
  reset() {
    this.source = 0;
    this.destination = 0x8000;
    this.lengthBlocks = 0;
    this.hblankMode = false;
    this.active = false;
  }
}
