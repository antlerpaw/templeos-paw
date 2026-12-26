export const BUTTON = Object.freeze({
  B: 0x8000,
  Y: 0x4000,
  SELECT: 0x2000,
  START: 0x1000,
  UP: 0x0800,
  DOWN: 0x0400,
  LEFT: 0x0200,
  RIGHT: 0x0100,
  A: 0x0080,
  X: 0x0040,
  L: 0x0020,
  R: 0x0010,
});
export const BUTTON_ORDER = Object.freeze([
  "B", "Y", "SELECT", "START", "UP", "DOWN", "LEFT", "RIGHT",
  "A", "X", "L", "R", null, null, null, null,
]);
export const BUTTON_NAMES = Object.freeze(Object.keys(BUTTON));
export function buttonsFromNames(names) {
  let mask = 0;
  for (const name of names) {
    const key = String(name).toUpperCase();
    if (!(key in BUTTON)) throw new Error(`unknown SNES button: ${name}`);
    mask |= BUTTON[key];
  }
  return mask;
}
export function namesFromButtons(mask) {
  return BUTTON_NAMES.filter((name) => (mask & BUTTON[name]) !== 0);
}
export class Controller {
  constructor() {
    this.buttons = 0;
    this.latched = 0;
    this.shiftIndex = 0;
    this.strobe = false;
    this.connected = true;
  }
  setButtons(mask) {
    this.buttons = mask & 0xfff0;
    if (this.strobe) this.latched = this.buttons;
  }
  press(name) {
    this.setButtons(this.buttons | buttonsFromNames([name]));
  }
  release(name) {
    this.setButtons(this.buttons & ~buttonsFromNames([name]));
  }
  pressAll(names) {
    this.setButtons(this.buttons | buttonsFromNames(names));
  }
  releaseAll() {
    this.setButtons(0);
  }
  isPressed(name) {
    return (this.buttons & buttonsFromNames([name])) !== 0;
  }
  setStrobe(value) {
    const next = Boolean(value);
    if (next) {
      this.latched = this.buttons;
      this.shiftIndex = 0;
    } else if (this.strobe && !next) {
      this.shiftIndex = 0;
    }
    this.strobe = next;
  }
  readSerial() {
    if (!this.connected) return 1;
    if (this.strobe) return this.buttons & BUTTON.B ? 1 : 0;
    if (this.shiftIndex >= 16) return 1;
    const name = BUTTON_ORDER[this.shiftIndex++];
    if (name === null) return 0;
    return this.latched & BUTTON[name] ? 1 : 0;
  }
  autoJoypadWord() {
    return this.connected ? this.buttons & 0xfff0 : 0;
  }
  snapshot() {
    return {
      buttons: this.buttons,
      latched: this.latched,
      shiftIndex: this.shiftIndex,
      strobe: this.strobe,
      connected: this.connected,
    };
  }
  restore(state) {
    this.buttons = state.buttons & 0xfff0;
    this.latched = state.latched & 0xfff0;
    this.shiftIndex = state.shiftIndex;
    this.strobe = Boolean(state.strobe);
    this.connected = state.connected !== false;
  }
}
export class ControllerPorts {
  constructor() {
    this.controllers = [new Controller(), new Controller()];
    this.strobe = false;
    this.autoJoypadEnabled = false;
    this.autoWords = [0, 0, 0, 0];
  }
  setButtons(port, mask) {
    this.checkPort(port);
    this.controllers[port].setButtons(mask);
  }
  press(port, name) {
    this.checkPort(port);
    this.controllers[port].press(name);
  }
  release(port, name) {
    this.checkPort(port);
    this.controllers[port].release(name);
  }
  checkPort(port) {
    if (port !== 0 && port !== 1) throw new RangeError("controller port must be 0 or 1");
  }
  writeStrobe(value) {
    this.strobe = (value & 1) !== 0;
    for (const controller of this.controllers) controller.setStrobe(this.strobe);
  }
  readPort(port) {
    this.checkPort(port);
    return this.controllers[port].readSerial();
  }
  latchAutoJoypad() {
    this.autoWords[0] = this.controllers[0].autoJoypadWord();
    this.autoWords[1] = this.controllers[1].autoJoypadWord();
    this.autoWords[2] = 0;
    this.autoWords[3] = 0;
    return [...this.autoWords];
  }
  readAutoRegister(addr) {
    const index = (addr - 0x4218) >> 1;
    if (index < 0 || index > 3) return 0;
    const word = this.autoWords[index];
    return addr & 1 ? (word >> 8) & 0xff : word & 0xff;
  }
  snapshot() {
    return {
      controllers: this.controllers.map((c) => c.snapshot()),
      strobe: this.strobe,
      autoJoypadEnabled: this.autoJoypadEnabled,
      autoWords: [...this.autoWords],
    };
  }
  restore(state) {
    state.controllers.forEach((saved, i) => this.controllers[i].restore(saved));
    this.strobe = Boolean(state.strobe);
    this.autoJoypadEnabled = Boolean(state.autoJoypadEnabled);
    this.autoWords = [...state.autoWords];
  }
}
export function oppositeDirectionMask(mask) {
  let out = mask;
  if (mask & BUTTON.UP) out &= ~BUTTON.DOWN;
  if (mask & BUTTON.DOWN) out &= ~BUTTON.UP;
  if (mask & BUTTON.LEFT) out &= ~BUTTON.RIGHT;
  if (mask & BUTTON.RIGHT) out &= ~BUTTON.LEFT;
  return out;
}
export function dpadVector(mask) {
  let x = 0;
  let y = 0;
  if (mask & BUTTON.LEFT) x -= 1;
  if (mask & BUTTON.RIGHT) x += 1;
  if (mask & BUTTON.UP) y -= 1;
  if (mask & BUTTON.DOWN) y += 1;
  return { x, y };
}
