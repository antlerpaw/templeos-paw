export const BUTTONS = Object.freeze([
  "up", "down", "left", "right", "a", "b", "c", "start", "x", "y", "z", "mode",
]);
export class GenesisController {
  constructor(options = {}) {
    this.sixButton = options.sixButton !== false;
    this.buttons = {};
    for (const name of BUTTONS) this.buttons[name] = false;
    this.th = 1;
    this.thCount = 0;
    this.lastThCycle = 0;
    this.cycle = 0;
    this.ctrl = 0;
  }
  setButton(name, pressed) {
    if (!BUTTONS.includes(name)) throw new RangeError(`unknown button ${name}`);
    this.buttons[name] = Boolean(pressed);
  }
  setButtons(state) {
    for (const [name, pressed] of Object.entries(state)) this.setButton(name, pressed);
  }
  releaseAll() {
    for (const name of BUTTONS) this.buttons[name] = false;
  }
  press(names) {
    for (const name of names) this.setButton(name, true);
  }
  isPressed(name) { return Boolean(this.buttons[name]); }
  pressedNames() { return BUTTONS.filter((name) => this.buttons[name]); }
  advanceCycles(cycles) {
    this.cycle += cycles;
    if (this.cycle - this.lastThCycle > 8192) this.thCount = 0;
  }
  writeData(value) {
    const nextTh = (value >> 6) & 1;
    if (nextTh !== this.th) {
      this.th = nextTh;
      this.thCount++;
      this.lastThCycle = this.cycle;
      if (this.thCount > 8) this.thCount = 8;
    }
  }
  writeCtrl(value) { this.ctrl = value & 0xff; }
  readData() {
    const b = this.buttons;
    const bit = (pressed) => (pressed ? 0 : 1);
    if (this.sixButton && this.thCount >= 7) {
      if (this.th === 1) {
        return 0x40 | (bit(b.mode) << 3) | (bit(b.x) << 2) | (bit(b.y) << 1) | bit(b.z);
      }
      return 0x0f;
    }
    if (this.th === 1) {
      return 0x40 | (bit(b.c) << 5) | (bit(b.b) << 4) | (bit(b.right) << 3) |
        (bit(b.left) << 2) | (bit(b.down) << 1) | bit(b.up);
    }
    return (bit(b.start) << 5) | (bit(b.a) << 4) | (bit(b.down) << 1) | bit(b.up);
  }
  readCtrl() { return this.ctrl; }
  serialize() {
    return {
      sixButton: this.sixButton,
      buttons: { ...this.buttons },
      th: this.th,
      thCount: this.thCount,
      cycle: this.cycle,
      ctrl: this.ctrl,
    };
  }
  deserialize(state) {
    this.sixButton = Boolean(state.sixButton);
    this.releaseAll();
    this.setButtons(state.buttons ?? {});
    this.th = state.th & 1;
    this.thCount = state.thCount | 0;
    this.cycle = state.cycle | 0;
    this.ctrl = state.ctrl & 0xff;
    this.lastThCycle = this.cycle;
  }
  reset() {
    this.th = 1;
    this.thCount = 0;
    this.cycle = 0;
    this.ctrl = 0;
  }
}
export class ControllerPorts {
  constructor(options = {}) {
    this.ports = [
      new GenesisController(options.port1 ?? {}),
      new GenesisController(options.port2 ?? {}),
    ];
    this.extCtrl = 0;
    this.extData = 0x7f;
    this.version = options.pal ? 0xa1 : 0x81;
  }
  port(index) {
    if (index !== 0 && index !== 1) throw new RangeError("controller port must be 0 or 1");
    return this.ports[index];
  }
  read(address) {
    const offset = address & 0x1e;
    if (offset === 0x00) return this.version;
    if (offset === 0x02) return this.ports[0].readData();
    if (offset === 0x04) return this.ports[1].readData();
    if (offset === 0x06) return this.extData;
    if (offset === 0x08) return this.ports[0].readCtrl();
    if (offset === 0x0a) return this.ports[1].readCtrl();
    if (offset === 0x0c) return this.extCtrl;
    return 0xff;
  }
  write(address, value) {
    const offset = address & 0x1e;
    const v = value & 0xff;
    if (offset === 0x02) this.ports[0].writeData(v);
    else if (offset === 0x04) this.ports[1].writeData(v);
    else if (offset === 0x06) this.extData = v;
    else if (offset === 0x08) this.ports[0].writeCtrl(v);
    else if (offset === 0x0a) this.ports[1].writeCtrl(v);
    else if (offset === 0x0c) this.extCtrl = v;
  }
  advanceCycles(cycles) {
    for (const pad of this.ports) pad.advanceCycles(cycles);
  }
  serialize() {
    return {
      ports: this.ports.map((pad) => pad.serialize()),
      extCtrl: this.extCtrl,
      extData: this.extData,
      version: this.version,
    };
  }
  deserialize(state) {
    state.ports.forEach((padState, i) => this.ports[i].deserialize(padState));
    this.extCtrl = state.extCtrl & 0xff;
    this.extData = state.extData & 0xff;
    this.version = state.version & 0xff;
  }
  reset() {
    for (const pad of this.ports) pad.reset();
    this.extCtrl = 0;
    this.extData = 0x7f;
  }
}
export function mapKeyboardEvent(code, pressed, controller) {
  const map = {
    ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right",
    KeyZ: "a", KeyX: "b", KeyC: "c", Enter: "start",
    KeyA: "x", KeyS: "y", KeyD: "z", ShiftRight: "mode",
  };
  const button = map[code];
  if (!button) return false;
  controller.setButton(button, pressed);
  return true;
}
