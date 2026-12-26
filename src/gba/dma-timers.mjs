import { IO_REG } from "./memory.mjs";
export const IRQ = {
  VBLANK: 0,
  HBLANK: 1,
  VCOUNT: 2,
  TIMER0: 3,
  TIMER1: 4,
  TIMER2: 5,
  TIMER3: 6,
  SERIAL: 7,
  DMA0: 8,
  DMA1: 9,
  DMA2: 10,
  DMA3: 11,
  KEYPAD: 12,
  GAMEPAK: 13,
};
export const KEY = {
  A: 0,
  B: 1,
  SELECT: 2,
  START: 3,
  RIGHT: 4,
  LEFT: 5,
  UP: 6,
  DOWN: 7,
  R: 8,
  L: 9,
};
export class InterruptController {
  constructor(memory) {
    this.memory = memory;
  }
  ie() {
    return this.memory.readIo16(IO_REG.IE) & 0x3fff;
  }
  ifFlags() {
    return this.memory.readIo16(IO_REG.IF) & 0x3fff;
  }
  ime() {
    return this.memory.readIo16(IO_REG.IME) & 1;
  }
  request(bit) {
    const current = this.memory.readIo16(IO_REG.IF);
    this.memory.writeIo16Raw(IO_REG.IF, current | (1 << bit));
  }
  requestMask(mask) {
    const current = this.memory.readIo16(IO_REG.IF);
    this.memory.writeIo16Raw(IO_REG.IF, current | (mask & 0x3fff));
  }
  acknowledge(mask) {
    const current = this.memory.readIo16(IO_REG.IF);
    this.memory.writeIo16Raw(IO_REG.IF, current & ~(mask & 0x3fff));
  }
  pending() {
    if (!this.ime()) return 0;
    return this.ie() & this.ifFlags();
  }
  hasPending() {
    return this.pending() !== 0;
  }
  highestPending() {
    const pending = this.pending();
    if (pending === 0) return -1;
    for (let i = 0; i < 14; i++) {
      if (pending & (1 << i)) return i;
    }
    return -1;
  }
  setEnabled(bit, enabled) {
    let ie = this.memory.readIo16(IO_REG.IE);
    if (enabled) ie |= 1 << bit;
    else ie &= ~(1 << bit);
    this.memory.writeIo16Raw(IO_REG.IE, ie);
  }
  setMasterEnabled(enabled) {
    this.memory.writeIo16Raw(IO_REG.IME, enabled ? 1 : 0);
  }
}
export class Keypad {
  constructor(memory, interrupts) {
    this.memory = memory;
    this.interrupts = interrupts;
    this.state = 0x03ff;
    this.sync();
  }
  sync() {
    this.memory.writeIo16Raw(IO_REG.KEYINPUT, this.state & 0x03ff);
  }
  setKey(bit, pressed) {
    if (pressed) {
      this.state &= ~(1 << bit);
    } else {
      this.state |= 1 << bit;
    }
    this.state &= 0x03ff;
    this.sync();
    this.checkInterrupt();
  }
  setKeys(pressedMask) {
    this.state = (~pressedMask) & 0x03ff;
    this.sync();
    this.checkInterrupt();
  }
  pressedMask() {
    return (~this.state) & 0x03ff;
  }
  isPressed(bit) {
    return ((this.state >> bit) & 1) === 0;
  }
  checkInterrupt() {
    const cnt = this.memory.readIo16(IO_REG.KEYCNT);
    const irqEnable = ((cnt >> 14) & 1) === 1;
    if (!irqEnable) return false;
    const conditionAnd = ((cnt >> 15) & 1) === 1;
    const selected = cnt & 0x03ff;
    const pressed = this.pressedMask() & selected;
    let fire = false;
    if (conditionAnd) {
      fire = selected !== 0 && pressed === selected;
    } else {
      fire = pressed !== 0;
    }
    if (fire && this.interrupts) {
      this.interrupts.request(IRQ.KEYPAD);
    }
    return fire;
  }
  snapshot() {
    return { state: this.state };
  }
  restore(snapshot) {
    if (!snapshot) return false;
    this.state = snapshot.state & 0x03ff;
    this.sync();
    return true;
  }
}
export class Timer {
  constructor(index, memory, interrupts) {
    this.index = index;
    this.memory = memory;
    this.interrupts = interrupts;
    this.counter = 0;
    this.reload = 0;
    this.control = 0;
    this.prescalerCounter = 0;
    this.onOverflow = null;
  }
  prescaler() {
    const table = [1, 64, 256, 1024];
    return table[this.control & 3];
  }
  cascade() {
    return ((this.control >> 2) & 1) === 1;
  }
  irqEnabled() {
    return ((this.control >> 6) & 1) === 1;
  }
  enabled() {
    return ((this.control >> 7) & 1) === 1;
  }
  writeReload(value) {
    this.reload = value & 0xffff;
    const address = IO_REG.TM0CNT_L + this.index * 4;
    this.memory.writeIo16Raw(address, this.reload);
  }
  writeControl(value) {
    const wasEnabled = this.enabled();
    this.control = value & 0xff;
    const address = IO_REG.TM0CNT_H + this.index * 4;
    this.memory.writeIo16Raw(address, this.control);
    if (!wasEnabled && this.enabled()) {
      this.counter = this.reload;
      this.prescalerCounter = 0;
    }
  }
  readCounter() {
    return this.counter & 0xffff;
  }
  tickOnce() {
    this.counter = (this.counter + 1) & 0xffff;
    if (this.counter === 0) {
      this.counter = this.reload;
      if (this.irqEnabled() && this.interrupts) {
        this.interrupts.request(IRQ.TIMER0 + this.index);
      }
      if (this.onOverflow) this.onOverflow(this.index);
      return true;
    }
    return false;
  }
  step(cycles) {
    if (!this.enabled()) return false;
    if (this.cascade()) return false;
    const divider = this.prescaler();
    this.prescalerCounter += cycles;
    let overflowed = false;
    while (this.prescalerCounter >= divider) {
      this.prescalerCounter -= divider;
      if (this.tickOnce()) overflowed = true;
    }
    return overflowed;
  }
  cascadeTick() {
    if (!this.enabled()) return false;
    if (!this.cascade()) return false;
    return this.tickOnce();
  }
  snapshot() {
    return {
      counter: this.counter,
      reload: this.reload,
      control: this.control,
      prescalerCounter: this.prescalerCounter,
    };
  }
  restore(snapshot) {
    if (!snapshot) return false;
    this.counter = snapshot.counter & 0xffff;
    this.reload = snapshot.reload & 0xffff;
    this.control = snapshot.control & 0xff;
    this.prescalerCounter = snapshot.prescalerCounter || 0;
    return true;
  }
}
export class Timers {
  constructor(memory, interrupts) {
    this.timers = [];
    for (let i = 0; i < 4; i++) {
      this.timers.push(new Timer(i, memory, interrupts));
    }
    this.onOverflow = null;
    for (const timer of this.timers) {
      timer.onOverflow = (index) => this.handleOverflow(index);
    }
  }
  handleOverflow(index) {
    if (this.onOverflow) this.onOverflow(index);
    if (index + 1 < 4) {
      const next = this.timers[index + 1];
      if (next.cascade() && next.enabled()) {
        next.cascadeTick();
      }
    }
  }
  step(cycles) {
    const overflowed = [];
    for (let i = 0; i < 4; i++) {
      const before = this.timers[i].counter;
      const didOverflow = this.timers[i].step(cycles);
      if (didOverflow) overflowed.push(i);
      void before;
    }
    return overflowed;
  }
  writeRegister(address, value) {
    const offset = address - IO_REG.TM0CNT_L;
    if (offset < 0 || offset >= 16) return false;
    const index = Math.floor(offset / 4);
    const isControl = offset % 4 === 2;
    if (isControl) {
      this.timers[index].writeControl(value);
    } else if (offset % 4 === 0) {
      this.timers[index].writeReload(value);
    }
    return true;
  }
  readRegister(address) {
    const offset = address - IO_REG.TM0CNT_L;
    if (offset < 0 || offset >= 16) return null;
    const index = Math.floor(offset / 4);
    if (offset % 4 === 0) return this.timers[index].readCounter();
    if (offset % 4 === 2) return this.timers[index].control;
    return null;
  }
  snapshot() {
    return this.timers.map((timer) => timer.snapshot());
  }
  restore(snapshot) {
    if (!Array.isArray(snapshot)) return false;
    for (let i = 0; i < 4; i++) {
      this.timers[i].restore(snapshot[i]);
    }
    return true;
  }
}
export class DmaChannel {
  constructor(index, memory, interrupts) {
    this.index = index;
    this.memory = memory;
    this.interrupts = interrupts;
    this.source = 0;
    this.dest = 0;
    this.count = 0;
    this.control = 0;
    this.internalSource = 0;
    this.internalDest = 0;
    this.internalCount = 0;
    this.active = false;
    this.onFifoRefill = null;
  }
  destControl() {
    return (this.control >> 5) & 3;
  }
  sourceControl() {
    return (this.control >> 7) & 3;
  }
  repeat() {
    return ((this.control >> 9) & 1) === 1;
  }
  wordSize() {
    return ((this.control >> 10) & 1) === 1 ? 32 : 16;
  }
  gamePakDrq() {
    return ((this.control >> 11) & 1) === 1;
  }
  startTiming() {
    return (this.control >> 12) & 3;
  }
  irqEnabled() {
    return ((this.control >> 14) & 1) === 1;
  }
  enabled() {
    return ((this.control >> 15) & 1) === 1;
  }
  latchFromRegisters() {
    const base = IO_REG.DMA0SAD + this.index * 12;
    this.source = this.memory.readIo32(base) >>> 0;
    this.dest = this.memory.readIo32(base + 4) >>> 0;
    this.count = this.memory.readIo16(base + 8);
    this.control = this.memory.readIo16(base + 10);
    this.internalSource = this.source;
    this.internalDest = this.dest;
    this.internalCount = this.effectiveCount();
  }
  effectiveCount() {
    if (this.count !== 0) return this.count;
    if (this.index === 3) return 0x10000;
    return 0x4000;
  }
  writeControl(value) {
    const wasEnabled = this.enabled();
    this.control = value & 0xffff;
    const base = IO_REG.DMA0SAD + this.index * 12;
    this.memory.writeIo16Raw(base + 10, this.control);
    if (!wasEnabled && this.enabled()) {
      this.latchFromRegisters();
      this.control = value & 0xffff;
      if (this.startTiming() === 0) {
        this.transfer();
      }
    }
    if (!this.enabled()) {
      this.active = false;
    }
  }
  shouldTrigger(timing) {
    if (!this.enabled()) return false;
    return this.startTiming() === timing;
  }
  trigger(timing) {
    if (!this.shouldTrigger(timing)) return 0;
    return this.transfer();
  }
  advanceAddress(address, control, sizeBytes) {
    if (control === 0) return (address + sizeBytes) >>> 0;
    if (control === 1) return (address - sizeBytes) >>> 0;
    if (control === 2) return address >>> 0;
    return (address + sizeBytes) >>> 0;
  }
  transfer() {
    const size = this.wordSize();
    const sizeBytes = size / 8;
    let count = this.internalCount || this.effectiveCount();
    const isFifo = this.startTiming() === 3 && (this.index === 1 || this.index === 2);
    if (isFifo) {
      count = 4;
    }
    let source = this.internalSource >>> 0;
    let dest = this.internalDest >>> 0;
    this.active = true;
    for (let i = 0; i < count; i++) {
      const value = this.memory.dmaRead(source, size);
      this.memory.dmaWrite(dest, value, size);
      source = this.advanceAddress(source, this.sourceControl(), sizeBytes);
      dest = this.advanceAddress(dest, this.destControl(), sizeBytes);
    }
    this.internalSource = source;
    if (this.destControl() === 3) {
      this.internalDest = this.dest;
    } else {
      this.internalDest = dest;
    }
    this.active = false;
    if (this.irqEnabled() && this.interrupts) {
      this.interrupts.request(IRQ.DMA0 + this.index);
    }
    if (this.repeat() && this.startTiming() !== 0) {
      this.internalCount = this.effectiveCount();
      if (this.destControl() === 3) {
        this.internalDest = this.dest;
      }
    } else {
      this.control = this.control & ~0x8000;
      const base = IO_REG.DMA0SAD + this.index * 12;
      this.memory.writeIo16Raw(base + 10, this.control);
    }
    return count * (size === 32 ? 2 : 1);
  }
  snapshot() {
    return {
      source: this.source,
      dest: this.dest,
      count: this.count,
      control: this.control,
      internalSource: this.internalSource,
      internalDest: this.internalDest,
      internalCount: this.internalCount,
    };
  }
  restore(snapshot) {
    if (!snapshot) return false;
    this.source = snapshot.source >>> 0;
    this.dest = snapshot.dest >>> 0;
    this.count = snapshot.count & 0xffff;
    this.control = snapshot.control & 0xffff;
    this.internalSource = snapshot.internalSource >>> 0;
    this.internalDest = snapshot.internalDest >>> 0;
    this.internalCount = snapshot.internalCount || 0;
    return true;
  }
}
export class DmaController {
  constructor(memory, interrupts) {
    this.channels = [];
    for (let i = 0; i < 4; i++) {
      this.channels.push(new DmaChannel(i, memory, interrupts));
    }
    this.memory = memory;
  }
  writeRegister(address, value, size = 16) {
    const offset = address - IO_REG.DMA0SAD;
    if (offset < 0 || offset >= 48) return false;
    const index = Math.floor(offset / 12);
    const within = offset % 12;
    const channel = this.channels[index];
    if (within === 10) {
      channel.writeControl(value);
      return true;
    }
    if (size === 32 && within === 8) {
      const count = value & 0xffff;
      const control = (value >>> 16) & 0xffff;
      const base = IO_REG.DMA0SAD + index * 12;
      this.memory.writeIo16Raw(base + 8, count);
      channel.count = count;
      channel.writeControl(control);
      return true;
    }
    return true;
  }
  triggerVBlank() {
    let cycles = 0;
    for (const channel of this.channels) {
      cycles += channel.trigger(1);
    }
    return cycles;
  }
  triggerHBlank() {
    let cycles = 0;
    for (const channel of this.channels) {
      cycles += channel.trigger(2);
    }
    return cycles;
  }
  triggerSpecial() {
    let cycles = 0;
    for (const channel of this.channels) {
      cycles += channel.trigger(3);
    }
    return cycles;
  }
  triggerFifo(destAddress) {
    let cycles = 0;
    for (const channel of this.channels) {
      if (!channel.enabled()) continue;
      if (channel.startTiming() !== 3) continue;
      if (channel.dest !== destAddress && channel.internalDest !== destAddress) continue;
      cycles += channel.transfer();
    }
    return cycles;
  }
  snapshot() {
    return this.channels.map((channel) => channel.snapshot());
  }
  restore(snapshot) {
    if (!Array.isArray(snapshot)) return false;
    for (let i = 0; i < 4; i++) {
      this.channels[i].restore(snapshot[i]);
    }
    return true;
  }
}
