// Timer, serial link and joypad devices.

import { BUTTON, BUTTON_NAMES, CLOCK_HZ, IO } from './constants.mjs';

const TIMER_BITS = Object.freeze([10, 4, 6, 8]);
export const TIMER_FREQUENCIES = Object.freeze(
  TIMER_BITS.map((bit) => CLOCK_HZ / (1 << (bit + 1))),
);

export class Timer {
  constructor() {
    this.onInterrupt = null;
    this.reset();
  }

  reset() {
    this.dividerCounter = 0;
    this.tima = 0;
    this.tma = 0;
    this.tac = 0;
    this.overflowDelay = -1;
  }

  get divider() {
    return (this.dividerCounter >> 8) & 0xff;
  }

  get enabled() {
    return (this.tac & 0x04) !== 0;
  }

  signal() {
    if (!this.enabled) return false;
    const bit = TIMER_BITS[this.tac & 0x03];
    return ((this.dividerCounter >> bit) & 1) !== 0;
  }

  incrementTima() {
    if (this.tima === 0xff) {
      this.tima = 0;
      this.overflowDelay = 4;
    } else {
      this.tima = (this.tima + 1) & 0xff;
    }
  }

  step(cycles) {
    for (let i = 0; i < cycles; i += 1) {
      const before = this.signal();
      this.dividerCounter = (this.dividerCounter + 1) & 0xffff;
      const after = this.signal();
      if (before && !after) this.incrementTima();
      if (this.overflowDelay > 0) {
        this.overflowDelay -= 1;
        if (this.overflowDelay === 0) {
          this.tima = this.tma;
          this.overflowDelay = -1;
          if (this.onInterrupt) this.onInterrupt();
        }
      }
    }
  }

  readRegister(address) {
    switch (address) {
      case IO.DIV: return this.divider;
      case IO.TIMA: return this.tima;
      case IO.TMA: return this.tma;
      case IO.TAC: return 0xf8 | this.tac;
      default: return 0xff;
    }
  }

  writeRegister(address, value) {
    value &= 0xff;
    switch (address) {
      case IO.DIV: {
        const before = this.signal();
        this.dividerCounter = 0;
        if (before && !this.signal()) this.incrementTima();
        break;
      }
      case IO.TIMA:
        this.tima = value;
        if (this.overflowDelay > 0) this.overflowDelay = -1;
        break;
      case IO.TMA:
        this.tma = value;
        break;
      case IO.TAC: {
        const before = this.signal();
        this.tac = value & 0x07;
        if (before && !this.signal()) this.incrementTima();
        break;
      }
      default:
        break;
    }
  }

  snapshotState() {
    return {
      dividerCounter: this.dividerCounter,
      tima: this.tima,
      tma: this.tma,
      tac: this.tac,
      overflowDelay: this.overflowDelay,
    };
  }

  restoreState(state) {
    Object.assign(this, state);
  }
}

export class SerialLink {
  constructor() {
    this.onInterrupt = null;
    this.onByteSent = null;
    this.incomingQueue = [];
    this.reset();
  }

  reset() {
    this.data = 0;
    this.control = 0;
    this.transferring = false;
    this.bitsRemaining = 0;
    this.bitTimer = 0;
    this.shiftRegister = 0;
    this.incomingByte = 0xff;
    this.bytesSent = [];
  }

  get internalClock() {
    return (this.control & 0x01) !== 0;
  }

  get fastClock() {
    return (this.control & 0x02) !== 0;
  }

  cyclesPerBit() {
    return this.fastClock ? 16 : 512;
  }

  queueIncoming(byte) {
    this.incomingQueue.push(byte & 0xff);
  }

  readRegister(address) {
    if (address === IO.SB) return this.data;
    if (address === IO.SC) return 0x7c | this.control;
    return 0xff;
  }

  writeRegister(address, value) {
    value &= 0xff;
    if (address === IO.SB) {
      this.data = value;
      return;
    }
    if (address !== IO.SC) return;
    this.control = value & 0x83;
    if ((value & 0x80) !== 0 && this.internalClock) {
      this.transferring = true;
      this.bitsRemaining = 8;
      this.bitTimer = this.cyclesPerBit();
      this.shiftRegister = this.data;
      this.incomingByte =
        this.incomingQueue.length > 0 ? this.incomingQueue.shift() : 0xff;
    } else if ((value & 0x80) === 0) {
      this.transferring = false;
    }
  }

  // External-clock transfer driven by a linked peer, one bit at a time.
  externalClockPulse(incomingBit) {
    if ((this.control & 0x80) === 0 || this.internalClock) return 1;
    if (!this.transferring) {
      this.transferring = true;
      this.bitsRemaining = 8;
      this.shiftRegister = this.data;
    }
    const outgoingBit = (this.shiftRegister >> 7) & 1;
    this.shiftRegister =
      ((this.shiftRegister << 1) & 0xff) | (incomingBit & 1);
    this.bitsRemaining -= 1;
    if (this.bitsRemaining === 0) {
      this.finishTransfer(this.shiftRegister);
    }
    return outgoingBit;
  }

  finishTransfer(received) {
    const sent = this.data;
    this.data = received & 0xff;
    this.control &= 0x7f;
    this.transferring = false;
    this.bytesSent.push(sent);
    if (this.onByteSent) this.onByteSent(sent);
    if (this.onInterrupt) this.onInterrupt();
  }

  step(cycles) {
    if (!this.transferring || !this.internalClock) return;
    let remaining = cycles;
    while (remaining > 0 && this.transferring) {
      const advance = Math.min(remaining, this.bitTimer);
      this.bitTimer -= advance;
      remaining -= advance;
      if (this.bitTimer > 0) break;
      this.bitTimer = this.cyclesPerBit();
      const incomingBit =
        (this.incomingByte >> (this.bitsRemaining - 1)) & 1;
      this.shiftRegister =
        ((this.shiftRegister << 1) & 0xff) | incomingBit;
      this.bitsRemaining -= 1;
      if (this.bitsRemaining === 0) {
        this.finishTransfer(this.shiftRegister);
      }
    }
  }

  snapshotState() {
    return {
      data: this.data,
      control: this.control,
      transferring: this.transferring,
      bitsRemaining: this.bitsRemaining,
      bitTimer: this.bitTimer,
      shiftRegister: this.shiftRegister,
      incomingByte: this.incomingByte,
      incomingQueue: [...this.incomingQueue],
      bytesSent: [...this.bytesSent],
    };
  }

  restoreState(state) {
    this.data = state.data;
    this.control = state.control;
    this.transferring = state.transferring;
    this.bitsRemaining = state.bitsRemaining;
    this.bitTimer = state.bitTimer;
    this.shiftRegister = state.shiftRegister;
    this.incomingByte = state.incomingByte;
    this.incomingQueue = [...state.incomingQueue];
    this.bytesSent = [...state.bytesSent];
  }
}

export class Joypad {
  constructor() {
    this.onInterrupt = null;
    this.state = 0;
  }

  reset() {
    this.state = 0;
  }

  buttonIndex(button) {
    if (typeof button === 'number') {
      if (button < 0 || button > 7) throw new RangeError('button out of range');
      return button;
    }
    const index = BUTTON_NAMES.indexOf(String(button).toLowerCase());
    if (index < 0) throw new RangeError(`unknown button ${button}`);
    return index;
  }

  setButton(button, pressed) {
    const index = this.buttonIndex(button);
    const mask = 1 << index;
    const wasPressed = (this.state & mask) !== 0;
    if (pressed) this.state |= mask;
    else this.state &= ~mask;
    if (pressed && !wasPressed && this.onInterrupt) {
      this.onInterrupt(index);
    }
  }

  press(button) {
    this.setButton(button, true);
  }

  release(button) {
    this.setButton(button, false);
  }

  releaseAll() {
    this.state = 0;
  }

  isPressed(button) {
    return (this.state & (1 << this.buttonIndex(button))) !== 0;
  }

  setState(mask) {
    const newlyPressed = mask & ~this.state & 0xff;
    this.state = mask & 0xff;
    if (newlyPressed !== 0 && this.onInterrupt) {
      this.onInterrupt(BUTTON.A);
    }
  }

  readRegister() {
    return this.state;
  }

  writeRegister(value) {
    if ((value & 0x80) !== 0) this.releaseAll();
  }

  pressedNames() {
    return BUTTON_NAMES.filter((_, i) => (this.state & (1 << i)) !== 0);
  }

  snapshotState() {
    return { state: this.state };
  }

  restoreState(state) {
    this.state = state.state & 0xff;
  }
}
