// Root counters (timers) and SIO0 controller / memory-card serial port.
export class Timer {
  constructor(index) {
    this.index = index;
    this.reset();
  }
  reset() {
    this.counter = 0;
    this.mode = 0;
    this.target = 0;
    this.irqFired = false;
    this.fraction = 0;
  }
  get syncEnable() {
    return this.mode & 1;
  }
  get syncMode() {
    return (this.mode >> 1) & 3;
  }
  get resetOnTarget() {
    return (this.mode >> 3) & 1;
  }
  get irqOnTarget() {
    return (this.mode >> 4) & 1;
  }
  get irqOnOverflow() {
    return (this.mode >> 5) & 1;
  }
  get irqRepeat() {
    return (this.mode >> 6) & 1;
  }
  get irqPulse() {
    return (this.mode >> 7) & 1;
  }
  get clockSource() {
    return (this.mode >> 8) & 3;
  }
  get irqFlag() {
    return (this.mode >> 10) & 1;
  }
  get reachedTarget() {
    return (this.mode >> 11) & 1;
  }
  get reachedOverflow() {
    return (this.mode >> 12) & 1;
  }
  writeMode(value) {
    this.mode = (value & 0x3ff) | (1 << 10);
    this.counter = 0;
    this.irqFired = false;
    this.fraction = 0;
  }
  divisor() {
    if (this.index === 2) {
      return this.clockSource >= 2 ? 8 : 1;
    }
    if (this.index === 0) return this.clockSource === 1 ? 1 : 1;
    if (this.index === 1) return this.clockSource === 1 ? 1 : 1;
    return 1;
  }
  tick(cycles, events, onIrq) {
    let ticks = 0;
    if (this.index === 0) {
      ticks = this.clockSource & 1 ? events.dotclocks : cycles;
    } else if (this.index === 1) {
      ticks = this.clockSource & 1 ? events.hblanks : cycles;
    } else {
      ticks = this.clockSource >= 2 ? Math.floor(cycles / 8) : cycles;
    }
    if (this.syncEnable) {
      if (this.index === 0 && this.syncMode === 0 && events.inHblank) return;
      if (this.index === 0 && this.syncMode === 3 && !events.inHblank) return;
      if (this.index === 1 && this.syncMode === 0 && events.inVblank) return;
      if (this.index === 1 && this.syncMode === 3 && !events.inVblank) return;
      if (this.index === 2 && this.syncMode === 0) return;
    }
    for (let i = 0; i < ticks; i++) {
      this.counter++;
      if (this.counter === this.target && this.target !== 0) {
        this.mode |= 1 << 11;
        if (this.irqOnTarget) this.fireIrq(onIrq);
        if (this.resetOnTarget) this.counter = 0;
      }
      if (this.counter > 0xffff) {
        this.counter &= 0xffff;
        this.mode |= 1 << 12;
        if (this.irqOnOverflow) this.fireIrq(onIrq);
      }
    }
  }
  fireIrq(onIrq) {
    if (this.irqFired && !this.irqRepeat) return;
    this.irqFired = true;
    this.mode &= ~(1 << 10);
    if (onIrq) onIrq(this.index);
    if (this.irqPulse) this.mode |= 1 << 10;
  }
  readReg(reg) {
    if (reg === 0) {
      const v = this.counter & 0xffff;
      return v;
    }
    if (reg === 4) {
      const v = this.mode & 0x1fff;
      this.mode &= ~((1 << 11) | (1 << 12));
      return v;
    }
    if (reg === 8) return this.target & 0xffff;
    return 0;
  }
  writeReg(reg, value) {
    if (reg === 0) this.counter = value & 0xffff;
    else if (reg === 4) this.writeMode(value);
    else if (reg === 8) this.target = value & 0xffff;
  }
}
export class Timers {
  constructor() {
    this.timers = [new Timer(0), new Timer(1), new Timer(2)];
    this.onIrq = null;
    this.dotclockAccum = 0;
    this.hblankAccum = 0;
    this.inHblank = false;
    this.inVblank = false;
  }
  reset() {
    for (const t of this.timers) t.reset();
  }
  tick(cycles) {
    this.dotclockAccum += cycles * 11 / 7;
    const dotclocks = Math.floor(this.dotclockAccum);
    this.dotclockAccum -= dotclocks;
    this.hblankAccum += cycles;
    let hblanks = 0;
    const cyclesPerLine = 3413;
    while (this.hblankAccum >= cyclesPerLine) {
      this.hblankAccum -= cyclesPerLine;
      hblanks++;
    }
    this.inHblank = this.hblankAccum > cyclesPerLine - 480;
    const events = {
      dotclocks,
      hblanks,
      inHblank: this.inHblank,
      inVblank: this.inVblank,
    };
    for (const timer of this.timers) {
      timer.tick(cycles, events, (index) => {
        if (this.onIrq) this.onIrq(index);
      });
    }
  }
  setVblank(active) {
    this.inVblank = active;
  }
  read(offset, size) {
    const index = Math.floor(offset / 16);
    if (index > 2) return 0;
    return this.timers[index].readReg(offset % 16);
  }
  write(offset, size, value) {
    const index = Math.floor(offset / 16);
    if (index > 2) return;
    this.timers[index].writeReg(offset % 16, value & 0xffff);
  }
  snapshot() {
    return this.timers.map((t) => ({
      counter: t.counter,
      mode: t.mode,
      target: t.target,
    }));
  }
  restore(s) {
    s.forEach((saved, i) => Object.assign(this.timers[i], saved));
  }
}
export const PAD_BUTTONS = {
  SELECT: 0x0001,
  L3: 0x0002,
  R3: 0x0004,
  START: 0x0008,
  UP: 0x0010,
  RIGHT: 0x0020,
  DOWN: 0x0040,
  LEFT: 0x0080,
  L2: 0x0100,
  R2: 0x0200,
  L1: 0x0400,
  R1: 0x0800,
  TRIANGLE: 0x1000,
  CIRCLE: 0x2000,
  CROSS: 0x4000,
  SQUARE: 0x8000,
};
export class Gamepad {
  constructor() {
    this.buttons = 0xffff;
    this.rightX = 0x80;
    this.rightY = 0x80;
    this.leftX = 0x80;
    this.leftY = 0x80;
    this.analog = false;
    this.configMode = false;
    this.rumble = [0, 0];
    this.motorMap = [0xff, 0xff, 0xff, 0xff, 0xff, 0xff];
  }
  press(button) {
    this.buttons &= ~button;
  }
  release(button) {
    this.buttons |= button;
  }
  setButtons(mask) {
    this.buttons = (~mask) & 0xffff;
  }
  idByte() {
    if (this.configMode) return 0xf3;
    return this.analog ? 0x73 : 0x41;
  }
  responseLength() {
    if (this.configMode) return 8;
    return this.analog ? 8 : 4;
  }
}
export class MemoryCard {
  constructor() {
    this.data = new Uint8Array(128 * 1024);
    this.format();
    this.flag = 0x08;
  }
  format() {
    this.data.fill(0);
    this.data[0] = 0x4d;
    this.data[1] = 0x43;
    for (let frame = 1; frame < 64; frame++) {
      const base = frame * 128;
      this.data[base] = 0xa0;
      this.data[base + 127] = this.checksum(base, 127);
    }
    for (let block = 1; block < 16; block++) {
      const base = block * 8192;
      for (let frame = 0; frame < 64; frame++) {
        this.data[base + frame * 128 + 127] = 0;
      }
    }
  }
  checksum(base, length) {
    let sum = 0;
    for (let i = 0; i < length; i++) sum ^= this.data[base + i];
    return sum;
  }
  readFrame(frame) {
    const base = (frame & 0x3ff) * 128;
    return this.data.subarray(base, base + 128);
  }
  writeFrame(frame, bytes) {
    const base = (frame & 0x3ff) * 128;
    this.data.set(bytes.subarray(0, 128), base);
    this.flag = 0;
  }
}
export class Sio0 {
  constructor() {
    this.pad = new Gamepad();
    this.card = new MemoryCard();
    this.onIrq = null;
    this.reset();
  }
  reset() {
    this.dataReg = 0xff;
    this.status = 0x0005;
    this.mode = 0;
    this.control = 0;
    this.baud = 0x88;
    this.rxFifo = [];
    this.txPending = null;
    this.selected = null;
    this.step = 0;
    this.command = 0;
    this.cardFrame = 0;
    this.cardBuffer = [];
    this.cardChecksum = 0;
    this.ackPending = false;
  }
  get port() {
    return (this.control >> 13) & 1;
  }
  read(offset, size) {
    switch (offset) {
      case 0: {
        const v = this.rxFifo.length ? this.rxFifo.shift() : 0xff;
        if (this.rxFifo.length === 0) this.status &= ~2;
        return v;
      }
      case 4: {
        let s = 0x0005;
        if (this.rxFifo.length) s |= 2;
        if (this.ackPending) s |= 0x80;
        if (this.control & 0x1000) s |= 0x200;
        return s;
      }
      case 8: return this.mode;
      case 10: return this.control;
      case 14: return this.baud;
      default: return 0;
    }
  }
  write(offset, size, value) {
    switch (offset) {
      case 0:
        this.transfer(value & 0xff);
        return;
      case 8:
        this.mode = value & 0xffff;
        return;
      case 10:
        this.control = value & 0xffff;
        if (value & 0x40) {
          this.selected = null;
          this.step = 0;
          this.rxFifo = [];
          this.ackPending = false;
        }
        if (value & 0x10) this.ackPending = false;
        if (!(value & 2)) {
          this.selected = null;
          this.step = 0;
        }
        return;
      case 14:
        this.baud = value & 0xffff;
        return;
      default:
        return;
    }
  }
  pushRx(byte, ack) {
    this.rxFifo.push(byte & 0xff);
    this.status |= 2;
    if (ack && this.control & 0x1000) {
      this.ackPending = true;
      if (this.onIrq) this.onIrq();
    }
  }
  transfer(byte) {
    if (!(this.control & 2)) {
      this.pushRx(0xff, false);
      return;
    }
    if (this.step === 0) {
      if (byte === 0x01) {
        this.selected = 'pad';
        this.step = 1;
        this.pushRx(0xff, true);
      } else if (byte === 0x81) {
        this.selected = 'card';
        this.step = 1;
        this.pushRx(0xff, true);
      } else {
        this.selected = null;
        this.pushRx(0xff, false);
      }
      return;
    }
    if (this.selected === 'pad') this.padTransfer(byte);
    else if (this.selected === 'card') this.cardTransfer(byte);
    else this.pushRx(0xff, false);
  }
  padTransfer(byte) {
    const pad = this.pad;
    if (this.step === 1) {
      this.command = byte;
      this.step = 2;
      this.pushRx(pad.idByte(), true);
      return;
    }
    if (this.step === 2) {
      this.step = 3;
      this.pushRx(0x5a, true);
      return;
    }
    const index = this.step - 3;
    if (this.command === 0x42) {
      const reply = [
        pad.buttons & 0xff,
        (pad.buttons >> 8) & 0xff,
        pad.rightX, pad.rightY, pad.leftX, pad.leftY,
      ];
      const length = pad.analog ? 6 : 2;
      if (index === 0) pad.rumble[0] = byte;
      if (index === 1) pad.rumble[1] = byte;
      this.pushRx(index < length ? reply[index] : 0xff, index < length - 1);
      this.step++;
      return;
    }
    if (this.command === 0x43) {
      if (index === 0) pad.configMode = byte === 1;
      const reply = [
        pad.buttons & 0xff, (pad.buttons >> 8) & 0xff,
        pad.rightX, pad.rightY, pad.leftX, pad.leftY,
      ];
      this.pushRx(reply[index] !== undefined ? reply[index] : 0xff, index < 5);
      this.step++;
      return;
    }
    if (this.command === 0x44) {
      if (index === 0) pad.analog = byte === 1;
      this.pushRx(0x00, index < 5);
      this.step++;
      return;
    }
    if (this.command === 0x45) {
      const reply = [0x01, 0x02, pad.analog ? 1 : 0, 0x02, 0x01, 0x00];
      this.pushRx(reply[index] !== undefined ? reply[index] : 0xff, index < 5);
      this.step++;
      return;
    }
    if (this.command === 0x46) {
      const reply = index === 0 ? [0x00, 0x00, 0x01, 0x02, 0x00, 0x0a] : [0x00, 0x00, 0x01, 0x01, 0x01, 0x14];
      this.pushRx(reply[index] !== undefined ? reply[index] : 0xff, index < 5);
      this.step++;
      return;
    }
    if (this.command === 0x47) {
      const reply = [0x00, 0x00, 0x02, 0x00, 0x01, 0x00];
      this.pushRx(reply[index] !== undefined ? reply[index] : 0xff, index < 5);
      this.step++;
      return;
    }
    if (this.command === 0x4c) {
      const reply = index === 0 ? [0x00, 0x00, 0x00, 0x04, 0x00, 0x00] : [0x00, 0x00, 0x00, 0x07, 0x00, 0x00];
      this.pushRx(reply[index] !== undefined ? reply[index] : 0xff, index < 5);
      this.step++;
      return;
    }
    if (this.command === 0x4d) {
      if (index < 6) pad.motorMap[index] = byte;
      this.pushRx(0xff, index < 5);
      this.step++;
      return;
    }
    if (this.command === 0x4e) {
      this.pushRx(0x00, index < 5);
      this.step++;
      return;
    }
    if (this.command === 0x4f) {
      this.pushRx(0x00, index < 5);
      this.step++;
      return;
    }
    this.pushRx(0xff, false);
    this.step++;
  }
  cardTransfer(byte) {
    if (this.step === 1) {
      this.command = byte;
      this.step = 2;
      this.pushRx(this.card.flag, true);
      return;
    }
    if (this.step === 2) {
      this.step = 3;
      this.pushRx(0x5a, true);
      return;
    }
    const index = this.step - 3;
    if (this.command === 0x52) {
      this.cardReadStep(byte, index);
      this.step++;
      return;
    }
    if (this.command === 0x57) {
      this.cardWriteStep(byte, index);
      this.step++;
      return;
    }
    if (this.command === 0x53) {
      const reply = [0x5d, 0x00, 0x00, 0x00, 0x47];
      this.pushRx(reply[index] !== undefined ? reply[index] : 0xff, index < 4);
      this.step++;
      return;
    }
    this.pushRx(0xff, false);
    this.step++;
  }
  cardReadStep(byte, index) {
    if (index === 0) {
      this.cardFrame = byte << 8;
      this.pushRx(0x00, true);
      return;
    }
    if (index === 1) {
      this.cardFrame |= byte;
      this.cardChecksum = (this.cardFrame >> 8) ^ (this.cardFrame & 0xff);
      this.pushRx(0x00, true);
      return;
    }
    if (index === 2) {
      this.pushRx(0x5c, true);
      return;
    }
    if (index === 3) {
      this.pushRx(0x5d, true);
      return;
    }
    if (index === 4) {
      this.pushRx((this.cardFrame >> 8) & 0xff, true);
      return;
    }
    if (index === 5) {
      this.pushRx(this.cardFrame & 0xff, true);
      return;
    }
    const dataIndex = index - 6;
    const frame = this.card.readFrame(this.cardFrame);
    if (dataIndex < 128) {
      const value = frame[dataIndex];
      this.cardChecksum ^= value;
      this.pushRx(value, true);
      return;
    }
    if (dataIndex === 128) {
      this.pushRx(this.cardChecksum, true);
      return;
    }
    this.pushRx(0x47, false);
  }
  cardWriteStep(byte, index) {
    if (index === 0) {
      this.cardFrame = byte << 8;
      this.cardBuffer = [];
      this.pushRx(0x00, true);
      return;
    }
    if (index === 1) {
      this.cardFrame |= byte;
      this.cardChecksum = (this.cardFrame >> 8) ^ (this.cardFrame & 0xff);
      this.pushRx(0x00, true);
      return;
    }
    if (index >= 2 && index < 130) {
      this.cardBuffer.push(byte);
      this.cardChecksum ^= byte;
      this.pushRx(0x00, true);
      return;
    }
    if (index === 130) {
      this.receivedChecksum = byte;
      this.pushRx(0x5c, true);
      return;
    }
    if (index === 131) {
      this.pushRx(0x5d, true);
      return;
    }
    const ok = this.receivedChecksum === this.cardChecksum;
    if (ok) this.card.writeFrame(this.cardFrame, new Uint8Array(this.cardBuffer));
    this.pushRx(ok ? 0x47 : 0x4e, false);
  }
  snapshot() {
    return {
      buttons: this.pad.buttons,
      analog: this.pad.analog,
      card: new Uint8Array(this.card.data),
      cardFlag: this.card.flag,
    };
  }
  restore(s) {
    this.pad.buttons = s.buttons;
    this.pad.analog = s.analog;
    this.card.data.set(s.card);
    this.card.flag = s.cardFlag;
  }
}
export class Sio1 {
  constructor() {
    this.reset();
  }
  reset() {
    this.data = 0;
    this.status = 0x0005;
    this.mode = 0;
    this.control = 0;
    this.baud = 0;
    this.rxFifo = [];
  }
  read(offset, size) {
    if (offset === 0) return this.rxFifo.length ? this.rxFifo.shift() : 0xff;
    if (offset === 4) return this.status | (this.rxFifo.length ? 2 : 0);
    if (offset === 8) return this.mode;
    if (offset === 10) return this.control;
    if (offset === 14) return this.baud;
    return 0;
  }
  write(offset, size, value) {
    if (offset === 0) {
      this.data = value & 0xff;
      return;
    }
    if (offset === 8) this.mode = value & 0xffff;
    if (offset === 10) this.control = value & 0xffff;
    if (offset === 14) this.baud = value & 0xffff;
  }
}
