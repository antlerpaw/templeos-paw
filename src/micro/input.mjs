import {
  IO, JOY_A, JOY_B, JOY_DOWN, JOY_LEFT, JOY_NAMES, JOY_RIGHT,
  JOY_SELECT, JOY_START, JOY_UP,
} from "./constants.mjs";

export const KEY_MAP = {
  ArrowRight: JOY_RIGHT, KeyD: JOY_RIGHT,
  ArrowLeft: JOY_LEFT, KeyA: JOY_LEFT,
  ArrowUp: JOY_UP, KeyW: JOY_UP,
  ArrowDown: JOY_DOWN, KeyS: JOY_DOWN,
  KeyZ: JOY_A, KeyJ: JOY_A, Space: JOY_A,
  KeyX: JOY_B, KeyK: JOY_B,
  ShiftRight: JOY_SELECT, ShiftLeft: JOY_SELECT,
  Enter: JOY_START,
};
export const PAD_BUTTON_MAP = {
  0: JOY_A, 1: JOY_B, 2: JOY_B, 3: JOY_A,
  8: JOY_SELECT, 9: JOY_START,
  12: JOY_UP, 13: JOY_DOWN, 14: JOY_LEFT, 15: JOY_RIGHT,
};
export class Input {
  constructor(options = {}) {
    this.onChange = options.onChange ?? null;
    this.onKey = options.onKey ?? null;
    this.reset();
  }
  reset() {
    this.joypad = 0;
    this.previousJoypad = 0;
    this.selectGroup = 0x30;
    this.keyQueue = [];
    this.keyState = new Set();
    this.matrixRows = new Uint8Array(8).fill(0xff);
    this.selectedRow = 0;
    this.repeatDelay = 30;
    this.repeatRate = 6;
    this.frame = 0;
    this.heldFrames = new Map();
    this.history = [];
  }
  setButton(mask, pressed) {
    const before = this.joypad;
    if (pressed) this.joypad |= mask;
    else this.joypad &= ~mask;
    if (this.joypad !== before && this.onChange) {
      this.onChange(this.joypad, before);
    }
    return this.joypad;
  }
  press(name) {
    const entry = JOY_NAMES.find(([, label]) => label === name.toLowerCase());
    if (!entry) throw new Error(`unknown button ${name}`);
    return this.setButton(entry[0], true);
  }
  release(name) {
    const entry = JOY_NAMES.find(([, label]) => label === name.toLowerCase());
    if (!entry) throw new Error(`unknown button ${name}`);
    return this.setButton(entry[0], false);
  }
  isPressed(mask) {
    return (this.joypad & mask) !== 0;
  }
  wasPressed(mask) {
    return (this.joypad & mask) !== 0 &&
      (this.previousJoypad & mask) === 0;
  }
  wasReleased(mask) {
    return (this.joypad & mask) === 0 &&
      (this.previousJoypad & mask) !== 0;
  }
  pressedNames() {
    return JOY_NAMES.filter(([mask]) => this.isPressed(mask))
      .map(([, name]) => name);
  }
  endFrame() {
    this.previousJoypad = this.joypad;
    this.frame++;
    for (const [mask, name] of JOY_NAMES) {
      if (this.isPressed(mask)) {
        this.heldFrames.set(name, (this.heldFrames.get(name) ?? 0) + 1);
      } else {
        this.heldFrames.delete(name);
      }
    }
    this.history.push(this.joypad);
    if (this.history.length > 3600) this.history.shift();
  }
  repeating(mask) {
    const entry = JOY_NAMES.find(([m]) => m === mask);
    if (!entry) return false;
    const held = this.heldFrames.get(entry[1]) ?? 0;
    if (held === 1) return true;
    if (held <= this.repeatDelay) return false;
    return (held - this.repeatDelay) % this.repeatRate === 0;
  }
  readIo(offset) {
    if (offset === IO.JOYPAD) {
      let low = 0x0f;
      if ((this.selectGroup & 0x10) === 0) {
        low &= ~((this.joypad >> 4) & 0x0f);
      }
      if ((this.selectGroup & 0x20) === 0) {
        low &= ~(this.joypad & 0x0f);
      }
      return 0xc0 | (this.selectGroup & 0x30) | (low & 0x0f);
    }
    if (offset === IO.KEY_DATA) {
      return this.keyQueue.length > 0 ? this.keyQueue.shift() : 0;
    }
    if (offset === IO.KEY_STATUS) {
      return (this.keyQueue.length > 0 ? 0x01 : 0) |
        (Math.min(15, this.keyQueue.length) << 4);
    }
    return null;
  }
  writeIo(offset, value) {
    if (offset === IO.JOYPAD) {
      this.selectGroup = value & 0x30;
      return true;
    }
    if (offset === IO.KEY_DATA) {
      this.selectedRow = value & 7;
      return true;
    }
    return false;
  }
  matrixRead(row = this.selectedRow) {
    return this.matrixRows[row & 7];
  }
  pushKey(code) {
    const byte = typeof code === "string" ? code.charCodeAt(0) : code;
    this.keyQueue.push(byte & 0xff);
    if (this.keyQueue.length > 64) this.keyQueue.shift();
    if (this.onKey) this.onKey(byte & 0xff);
    this.updateMatrix(byte & 0xff, true);
    return this.keyQueue.length;
  }
  pushText(text) {
    for (const ch of String(text)) this.pushKey(ch);
    return this.keyQueue.length;
  }
  popKey() {
    return this.keyQueue.length > 0 ? this.keyQueue.shift() : 0;
  }
  peekKey() {
    return this.keyQueue[0] ?? 0;
  }
  clearKeys() {
    this.keyQueue.length = 0;
    this.matrixRows.fill(0xff);
  }
  updateMatrix(code, down) {
    const row = (code >> 3) & 7;
    const col = code & 7;
    if (down) this.matrixRows[row] &= ~(1 << col);
    else this.matrixRows[row] |= 1 << col;
  }
  handleDomKey(event) {
    const code = event.code ?? event.key;
    const mask = KEY_MAP[code];
    const down = event.type !== "keyup";
    if (mask !== undefined) this.setButton(mask, down);
    if (down && event.key && event.key.length === 1) this.pushKey(event.key);
    if (down && event.key === "Enter") this.pushKey(10);
    if (down && event.key === "Backspace") this.pushKey(8);
    if (down && event.key === "Escape") this.pushKey(27);
    if (down) this.keyState.add(code);
    else this.keyState.delete(code);
    return mask !== undefined;
  }
  pollGamepad(pad) {
    if (!pad) return this.joypad;
    let next = 0;
    const buttons = pad.buttons ?? [];
    for (const [index, mask] of Object.entries(PAD_BUTTON_MAP)) {
      if (buttons[Number(index)]?.pressed) next |= mask;
    }
    const axes = pad.axes ?? [];
    if ((axes[0] ?? 0) < -0.5) next |= JOY_LEFT;
    if ((axes[0] ?? 0) > 0.5) next |= JOY_RIGHT;
    if ((axes[1] ?? 0) < -0.5) next |= JOY_UP;
    if ((axes[1] ?? 0) > 0.5) next |= JOY_DOWN;
    const before = this.joypad;
    this.joypad = next;
    if (next !== before && this.onChange) this.onChange(next, before);
    return next;
  }
  applyScript(script, frame) {
    for (const event of script) {
      if (event.frame !== frame) continue;
      if (event.press) this.press(event.press);
      if (event.release) this.release(event.release);
      if (event.key) this.pushKey(event.key);
      if (event.joypad !== undefined) this.joypad = event.joypad & 0xff;
    }
  }
  snapshot() {
    return {
      joypad: this.joypad,
      previousJoypad: this.previousJoypad,
      selectGroup: this.selectGroup,
      keyQueue: [...this.keyQueue],
      matrixRows: [...this.matrixRows],
      frame: this.frame,
    };
  }
  restore(state) {
    this.joypad = state.joypad;
    this.previousJoypad = state.previousJoypad;
    this.selectGroup = state.selectGroup;
    this.keyQueue = [...state.keyQueue];
    this.matrixRows = Uint8Array.from(state.matrixRows);
    this.frame = state.frame;
  }
}
export function joypadFromNames(names) {
  let value = 0;
  for (const name of names) {
    const entry = JOY_NAMES.find(([, label]) => label === name.toLowerCase());
    if (entry) value |= entry[0];
  }
  return value;
}
export function namesFromJoypad(value) {
  return JOY_NAMES.filter(([mask]) => (value & mask) !== 0)
    .map(([, name]) => name);
}
