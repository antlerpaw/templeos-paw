export const INTERRUPT = Object.freeze({
  VBLANK: 0x01,
  LCD_STAT: 0x02,
  TIMER: 0x04,
  SERIAL: 0x08,
  JOYPAD: 0x10,
});

export const INTERRUPT_VECTORS = Object.freeze({
  [INTERRUPT.VBLANK]: 0x0040,
  [INTERRUPT.LCD_STAT]: 0x0048,
  [INTERRUPT.TIMER]: 0x0050,
  [INTERRUPT.SERIAL]: 0x0058,
  [INTERRUPT.JOYPAD]: 0x0060,
});

export const BUTTON = Object.freeze({
  RIGHT: "right",
  LEFT: "left",
  UP: "up",
  DOWN: "down",
  A: "a",
  B: "b",
  SELECT: "select",
  START: "start",
});

const DPAD_BITS = new Map([
  [BUTTON.RIGHT, 0x01],
  [BUTTON.LEFT, 0x02],
  [BUTTON.UP, 0x04],
  [BUTTON.DOWN, 0x08],
]);

const ACTION_BITS = new Map([
  [BUTTON.A, 0x01],
  [BUTTON.B, 0x02],
  [BUTTON.SELECT, 0x04],
  [BUTTON.START, 0x08],
]);

export class InterruptController {
  constructor() {
    this.reset();
  }

  reset() {
    this.ie = 0x00;
    this.if = 0xe0;
  }

  request(bit) {
    this.if = (this.if | bit) & 0xff;
  }

  clear(bit) {
    this.if = (this.if & ~bit) & 0xff;
  }

  pending() {
    return this.ie & this.if & 0x1f;
  }

  highestPending() {
    const pending = this.pending();
    if (pending === 0) return 0;
    if (pending & INTERRUPT.VBLANK) return INTERRUPT.VBLANK;
    if (pending & INTERRUPT.LCD_STAT) return INTERRUPT.LCD_STAT;
    if (pending & INTERRUPT.TIMER) return INTERRUPT.TIMER;
    if (pending & INTERRUPT.SERIAL) return INTERRUPT.SERIAL;
    if (pending & INTERRUPT.JOYPAD) return INTERRUPT.JOYPAD;
    return 0;
  }

  vectorFor(bit) {
    return INTERRUPT_VECTORS[bit] ?? 0x0040;
  }

  readIe() {
    return this.ie;
  }

  writeIe(value) {
    this.ie = value & 0xff;
  }

  readIf() {
    return this.if | 0xe0;
  }

  writeIf(value) {
    this.if = (value & 0x1f) | 0xe0;
  }

  serialize() {
    return { ie: this.ie, if: this.if };
  }

  deserialize(state) {
    if (!state) return;
    this.ie = state.ie ?? 0;
    this.if = (state.if ?? 0xe0) | 0xe0;
  }
}

const TIMER_PERIODS = [1024, 16, 64, 256];

export class Timer {
  constructor(interrupts) {
    this.interrupts = interrupts;
    this.reset();
  }

  reset() {
    this.dividerCounter = 0xabcc;
    this.tima = 0x00;
    this.tma = 0x00;
    this.tac = 0xf8;
    this.overflowDelay = -1;
    this.previousSignal = false;
  }

  get div() {
    return (this.dividerCounter >> 8) & 0xff;
  }

  period() {
    return TIMER_PERIODS[this.tac & 0x03];
  }

  signal() {
    if ((this.tac & 0x04) === 0) return false;
    const bit = { 1024: 9, 16: 3, 64: 5, 256: 7 }[this.period()];
    return ((this.dividerCounter >> bit) & 1) === 1;
  }

  incrementTima() {
    this.tima = (this.tima + 1) & 0xff;
    if (this.tima === 0) {
      this.overflowDelay = 4;
    }
  }

  step(cycles) {
    for (let i = 0; i < cycles; i++) {
      if (this.overflowDelay > 0) {
        this.overflowDelay -= 1;
        if (this.overflowDelay === 0) {
          this.tima = this.tma;
          this.interrupts.request(INTERRUPT.TIMER);
          this.overflowDelay = -1;
        }
      }
      this.dividerCounter = (this.dividerCounter + 1) & 0xffff;
      const current = this.signal();
      if (this.previousSignal && !current) {
        this.incrementTima();
      }
      this.previousSignal = current;
    }
  }

  read(address) {
    if (address === 0xff04) return this.div;
    if (address === 0xff05) return this.tima;
    if (address === 0xff06) return this.tma;
    if (address === 0xff07) return this.tac | 0xf8;
    return 0xff;
  }

  write(address, value) {
    value &= 0xff;
    if (address === 0xff04) {
      const wasHigh = this.signal();
      this.dividerCounter = 0;
      if (wasHigh && !this.signal()) this.incrementTima();
      this.previousSignal = this.signal();
      return;
    }
    if (address === 0xff05) {
      this.tima = value;
      if (this.overflowDelay > 0) this.overflowDelay = -1;
      return;
    }
    if (address === 0xff06) {
      this.tma = value;
      return;
    }
    if (address === 0xff07) {
      const wasHigh = this.signal();
      this.tac = value & 0x07;
      if (wasHigh && !this.signal()) this.incrementTima();
      this.previousSignal = this.signal();
    }
  }

  serialize() {
    return {
      dividerCounter: this.dividerCounter,
      tima: this.tima,
      tma: this.tma,
      tac: this.tac,
      overflowDelay: this.overflowDelay,
      previousSignal: this.previousSignal,
    };
  }

  deserialize(state) {
    if (!state) return;
    this.dividerCounter = state.dividerCounter ?? 0;
    this.tima = state.tima ?? 0;
    this.tma = state.tma ?? 0;
    this.tac = state.tac ?? 0xf8;
    this.overflowDelay = state.overflowDelay ?? -1;
    this.previousSignal = Boolean(state.previousSignal);
  }
}

export class Joypad {
  constructor(interrupts) {
    this.interrupts = interrupts;
    this.reset();
  }

  reset() {
    this.select = 0x30;
    this.pressed = new Set();
    this.previousLines = 0x0f;
  }

  press(button) {
    const name = String(button).toLowerCase();
    if (!DPAD_BITS.has(name) && !ACTION_BITS.has(name)) {
      throw new RangeError(`unknown joypad button: ${button}`);
    }
    this.pressed.add(name);
    this.updateInterruptLine();
  }

  release(button) {
    const name = String(button).toLowerCase();
    this.pressed.delete(name);
    this.updateInterruptLine();
  }

  releaseAll() {
    this.pressed.clear();
    this.updateInterruptLine();
  }

  isPressed(button) {
    return this.pressed.has(String(button).toLowerCase());
  }

  lines() {
    let result = 0x0f;
    if ((this.select & 0x10) === 0) {
      for (const [button, bit] of DPAD_BITS) {
        if (this.pressed.has(button)) result &= ~bit;
      }
    }
    if ((this.select & 0x20) === 0) {
      for (const [button, bit] of ACTION_BITS) {
        if (this.pressed.has(button)) result &= ~bit;
      }
    }
    return result & 0x0f;
  }

  updateInterruptLine() {
    const current = this.lines();
    const falling = this.previousLines & ~current;
    if (falling !== 0) {
      this.interrupts.request(INTERRUPT.JOYPAD);
    }
    this.previousLines = current;
  }

  read() {
    return 0xc0 | this.select | this.lines();
  }

  write(value) {
    this.select = value & 0x30;
    this.updateInterruptLine();
  }

  serialize() {
    return { select: this.select, pressed: [...this.pressed] };
  }

  deserialize(state) {
    if (!state) return;
    this.select = state.select ?? 0x30;
    this.pressed = new Set(state.pressed ?? []);
    this.previousLines = this.lines();
  }
}

export class SerialPort {
  constructor(interrupts) {
    this.interrupts = interrupts;
    this.reset();
    this.onByte = null;
    this.loopback = true;
    this.output = [];
  }

  reset() {
    this.sb = 0x00;
    this.sc = 0x7e;
    this.transferCycles = -1;
    this.bitsRemaining = 0;
    this.outgoing = 0;
    this.incoming = 0xff;
  }

  get transferring() {
    return this.transferCycles >= 0;
  }

  read(address) {
    if (address === 0xff01) return this.sb;
    if (address === 0xff02) return this.sc | 0x7e;
    return 0xff;
  }

  write(address, value) {
    value &= 0xff;
    if (address === 0xff01) {
      this.sb = value;
      return;
    }
    if (address === 0xff02) {
      this.sc = value & 0x81;
      if ((value & 0x80) !== 0 && (value & 0x01) !== 0) {
        this.beginTransfer();
      } else if ((value & 0x80) === 0) {
        this.transferCycles = -1;
        this.bitsRemaining = 0;
      }
    }
  }

  beginTransfer() {
    this.sentByteSnapshot = this.sb;
    this.outgoing = this.sb;
    this.bitsRemaining = 8;
    this.transferCycles = 512;
  }

  step(cycles) {
    let remaining = cycles;
    while (remaining > 0 && this.transferCycles >= 0) {
      const used = Math.min(remaining, this.transferCycles);
      this.transferCycles -= used;
      remaining -= used;
      if (this.transferCycles === 0) {
        this.shiftOneBit();
        if (this.bitsRemaining > 0) {
          this.transferCycles = 512;
        }
      }
    }
  }

  shiftOneBit() {
    const outBit = (this.outgoing >> 7) & 1;
    this.outgoing = (this.outgoing << 1) & 0xff;
    const inBit = this.loopback ? 1 : (this.incoming >> 7) & 1;
    this.incoming = (this.incoming << 1) & 0xff;
    this.sb = ((this.sb << 1) | inBit) & 0xff;
    this.bitsRemaining -= 1;
    if (this.bitsRemaining === 0) {
      this.transferCycles = -1;
      this.sc &= 0x7f;
      const sent = this.loopback ? this.reconstructSentByte(outBit) : null;
      if (sent !== null) this.output.push(sent);
      if (this.onByte) this.onByte(sent);
      this.interrupts.request(INTERRUPT.SERIAL);
    }
  }

  reconstructSentByte(lastBit) {
    void lastBit;
    return this.sentByteSnapshot ?? 0xff;
  }

  queueIncoming(byte) {
    this.incoming = byte & 0xff;
    this.loopback = false;
  }

  serialize() {
    return {
      sb: this.sb,
      sc: this.sc,
      transferCycles: this.transferCycles,
      bitsRemaining: this.bitsRemaining,
      outgoing: this.outgoing,
      incoming: this.incoming,
      output: [...this.output],
    };
  }

  deserialize(state) {
    if (!state) return;
    this.sb = state.sb ?? 0;
    this.sc = state.sc ?? 0x7e;
    this.transferCycles = state.transferCycles ?? -1;
    this.bitsRemaining = state.bitsRemaining ?? 0;
    this.outgoing = state.outgoing ?? 0;
    this.incoming = state.incoming ?? 0xff;
    this.output = [...(state.output ?? [])];
  }
}
