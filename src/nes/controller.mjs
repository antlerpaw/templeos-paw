export const BUTTON = Object.freeze({
  A: 0x01,
  B: 0x02,
  SELECT: 0x04,
  START: 0x08,
  UP: 0x10,
  DOWN: 0x20,
  LEFT: 0x40,
  RIGHT: 0x80,
});

const BUTTON_ORDER = [
  BUTTON.A,
  BUTTON.B,
  BUTTON.SELECT,
  BUTTON.START,
  BUTTON.UP,
  BUTTON.DOWN,
  BUTTON.LEFT,
  BUTTON.RIGHT,
];

const BUTTON_NAMES = new Map([
  ["a", BUTTON.A],
  ["b", BUTTON.B],
  ["select", BUTTON.SELECT],
  ["start", BUTTON.START],
  ["up", BUTTON.UP],
  ["down", BUTTON.DOWN],
  ["left", BUTTON.LEFT],
  ["right", BUTTON.RIGHT],
]);

export class Controller {
  constructor() {
    this.buttons = 0;
    this.shiftRegister = 0;
    this.strobe = false;
    this.readsSinceLatch = 0;
  }

  reset() {
    this.shiftRegister = 0;
    this.strobe = false;
    this.readsSinceLatch = 0;
  }

  setButtons(mask) {
    this.buttons = mask & 0xff;
    if (this.strobe) {
      this.shiftRegister = this.buttons;
    }
  }

  press(nameOrMask) {
    const mask = typeof nameOrMask === "string"
      ? BUTTON_NAMES.get(nameOrMask.toLowerCase())
      : nameOrMask;
    if (!mask) {
      throw new RangeError(`unknown controller button: ${nameOrMask}`);
    }
    this.setButtons(this.buttons | mask);
  }

  release(nameOrMask) {
    const mask = typeof nameOrMask === "string"
      ? BUTTON_NAMES.get(nameOrMask.toLowerCase())
      : nameOrMask;
    if (!mask) {
      throw new RangeError(`unknown controller button: ${nameOrMask}`);
    }
    this.setButtons(this.buttons & ~mask);
  }

  releaseAll() {
    this.setButtons(0);
  }

  isPressed(nameOrMask) {
    const mask = typeof nameOrMask === "string"
      ? BUTTON_NAMES.get(nameOrMask.toLowerCase())
      : nameOrMask;
    return (this.buttons & mask) !== 0;
  }

  write(value) {
    const nextStrobe = (value & 0x01) !== 0;
    if (nextStrobe) {
      this.shiftRegister = this.buttons;
      this.readsSinceLatch = 0;
    } else if (this.strobe) {
      this.shiftRegister = this.buttons;
      this.readsSinceLatch = 0;
    }
    this.strobe = nextStrobe;
  }

  read() {
    if (this.strobe) {
      this.shiftRegister = this.buttons;
      return (this.shiftRegister & BUTTON.A) !== 0 ? 0x41 : 0x40;
    }
    let bit;
    if (this.readsSinceLatch < 8) {
      bit = (this.shiftRegister & 0x01) !== 0 ? 1 : 0;
      this.shiftRegister = (this.shiftRegister >> 1) | 0x80;
    } else {
      bit = 1;
    }
    this.readsSinceLatch += 1;
    return 0x40 | bit;
  }

  peekButtons() {
    return BUTTON_ORDER.filter((mask) => (this.buttons & mask) !== 0);
  }

  serialize() {
    return {
      buttons: this.buttons,
      shiftRegister: this.shiftRegister,
      strobe: this.strobe,
      readsSinceLatch: this.readsSinceLatch,
    };
  }

  restore(state) {
    this.buttons = state.buttons & 0xff;
    this.shiftRegister = state.shiftRegister & 0xff;
    this.strobe = Boolean(state.strobe);
    this.readsSinceLatch = state.readsSinceLatch | 0;
  }
}
