import {
  BUTTON_A,
  BUTTON_B,
  BUTTON_DOWN,
  BUTTON_LEFT,
  BUTTON_NAMES,
  BUTTON_RIGHT,
  BUTTON_SELECT,
  BUTTON_START,
  BUTTON_UP,
  HH2Error,
} from "./constants.mjs";
export const KEYBOARD_MAP = Object.freeze({
  ArrowRight: BUTTON_RIGHT,
  ArrowLeft: BUTTON_LEFT,
  ArrowUp: BUTTON_UP,
  ArrowDown: BUTTON_DOWN,
  KeyX: BUTTON_A,
  KeyZ: BUTTON_B,
  ShiftRight: BUTTON_SELECT,
  Enter: BUTTON_START,
  KeyD: BUTTON_RIGHT,
  KeyA: BUTTON_LEFT,
  KeyW: BUTTON_UP,
  KeyS: BUTTON_DOWN,
  KeyK: BUTTON_A,
  KeyJ: BUTTON_B,
});
export class Joypad {
  constructor(onInterrupt = null) {
    this.buttons = new Uint8Array(8);
    this.select = 0x30;
    this.onInterrupt = onInterrupt;
    this.pressCount = 0;
    this.releaseCount = 0;
    this.lastChangeCycle = 0;
  }
  setButton(button, pressed, cycle = 0) {
    if (button < 0 || button > 7) {
      throw new HH2Error(`invalid joypad button ${button}`, "BAD_BUTTON");
    }
    const next = pressed ? 1 : 0;
    if (this.buttons[button] === next) return false;
    const before = this.readRegister();
    this.buttons[button] = next;
    this.lastChangeCycle = cycle;
    if (next === 1) this.pressCount += 1;
    else this.releaseCount += 1;
    const after = this.readRegister();
    const fellLow = (before & 0x0f) & ~(after & 0x0f);
    if (fellLow !== 0 && this.onInterrupt) this.onInterrupt();
    return true;
  }
  setButtonByName(name, pressed, cycle = 0) {
    const index = BUTTON_NAMES.indexOf(String(name).toUpperCase());
    if (index < 0) throw new HH2Error(`unknown button name ${name}`, "BAD_BUTTON");
    return this.setButton(index, pressed, cycle);
  }
  setMask(mask, cycle = 0) {
    let changed = false;
    for (let button = 0; button < 8; button += 1) {
      if (this.setButton(button, (mask >> button) & 1, cycle)) changed = true;
    }
    return changed;
  }
  getMask() {
    let mask = 0;
    for (let button = 0; button < 8; button += 1) {
      if (this.buttons[button]) mask |= 1 << button;
    }
    return mask;
  }
  isPressed(button) {
    return this.buttons[button] === 1;
  }
  pressedNames() {
    const names = [];
    for (let button = 0; button < 8; button += 1) {
      if (this.buttons[button]) names.push(BUTTON_NAMES[button]);
    }
    return names;
  }
  releaseAll(cycle = 0) {
    return this.setMask(0, cycle);
  }
  handleKey(code, pressed, cycle = 0) {
    const button = KEYBOARD_MAP[code];
    if (button === undefined) return false;
    this.setButton(button, pressed, cycle);
    return true;
  }
  writeRegister(value) {
    this.select = value & 0x30;
  }
  readRegister() {
    let low = 0x0f;
    if ((this.select & 0x10) === 0) {
      if (this.buttons[BUTTON_RIGHT]) low &= ~0x01;
      if (this.buttons[BUTTON_LEFT]) low &= ~0x02;
      if (this.buttons[BUTTON_UP]) low &= ~0x04;
      if (this.buttons[BUTTON_DOWN]) low &= ~0x08;
    }
    if ((this.select & 0x20) === 0) {
      if (this.buttons[BUTTON_A]) low &= ~0x01;
      if (this.buttons[BUTTON_B]) low &= ~0x02;
      if (this.buttons[BUTTON_SELECT]) low &= ~0x04;
      if (this.buttons[BUTTON_START]) low &= ~0x08;
    }
    return 0xc0 | this.select | low;
  }
  serialize() {
    return {
      buttons: this.getMask(),
      select: this.select,
      pressCount: this.pressCount,
      releaseCount: this.releaseCount,
    };
  }
  deserialize(state) {
    this.select = state.select & 0x30;
    for (let button = 0; button < 8; button += 1) {
      this.buttons[button] = (state.buttons >> button) & 1;
    }
    this.pressCount = state.pressCount | 0;
    this.releaseCount = state.releaseCount | 0;
  }
  reset() {
    this.buttons.fill(0);
    this.select = 0x30;
    this.pressCount = 0;
    this.releaseCount = 0;
    this.lastChangeCycle = 0;
  }
}
export class InputRecorder {
  constructor() {
    this.frames = [];
    this.recording = false;
    this.playing = false;
    this.playIndex = 0;
    this.loop = false;
  }
  startRecording() {
    this.frames = [];
    this.recording = true;
    this.playing = false;
  }
  stopRecording() {
    this.recording = false;
    return this.frames.length;
  }
  recordFrame(mask) {
    if (!this.recording) return false;
    this.frames.push(mask & 0xff);
    return true;
  }
  startPlayback(loop = false) {
    this.playing = this.frames.length > 0;
    this.playIndex = 0;
    this.loop = loop;
    this.recording = false;
    return this.playing;
  }
  stopPlayback() {
    this.playing = false;
  }
  nextPlaybackMask() {
    if (!this.playing) return null;
    if (this.playIndex >= this.frames.length) {
      if (!this.loop) {
        this.playing = false;
        return null;
      }
      this.playIndex = 0;
    }
    const mask = this.frames[this.playIndex];
    this.playIndex += 1;
    return mask;
  }
  compress() {
    const runs = [];
    for (const mask of this.frames) {
      const last = runs[runs.length - 1];
      if (last && last.mask === mask && last.count < 65535) last.count += 1;
      else runs.push({ mask, count: 1 });
    }
    return runs;
  }
  static fromRuns(runs) {
    const recorder = new InputRecorder();
    for (const run of runs) {
      for (let i = 0; i < run.count; i += 1) recorder.frames.push(run.mask & 0xff);
    }
    return recorder;
  }
  toBytes() {
    const runs = this.compress();
    const out = new Uint8Array(4 + runs.length * 3);
    out[0] = 0x48;
    out[1] = 0x48;
    out[2] = 0x49;
    out[3] = 0x52;
    runs.forEach((run, index) => {
      const offset = 4 + index * 3;
      out[offset] = run.mask;
      out[offset + 1] = run.count & 0xff;
      out[offset + 2] = (run.count >> 8) & 0xff;
    });
    return out;
  }
  static fromBytes(bytes) {
    if (bytes.length < 4 || bytes[0] !== 0x48 || bytes[3] !== 0x52) {
      throw new HH2Error("invalid input replay header", "BAD_REPLAY");
    }
    if ((bytes.length - 4) % 3 !== 0) {
      throw new HH2Error("truncated input replay", "BAD_REPLAY");
    }
    const runs = [];
    for (let offset = 4; offset < bytes.length; offset += 3) {
      runs.push({ mask: bytes[offset], count: bytes[offset + 1] | (bytes[offset + 2] << 8) });
    }
    return InputRecorder.fromRuns(runs);
  }
}
export class Autofire {
  constructor(button, periodFrames = 6, dutyFrames = 3) {
    this.button = button;
    this.periodFrames = Math.max(2, periodFrames);
    this.dutyFrames = Math.max(1, Math.min(dutyFrames, this.periodFrames - 1));
    this.enabled = false;
    this.frame = 0;
  }
  setEnabled(enabled) {
    this.enabled = Boolean(enabled);
    this.frame = 0;
  }
  apply(joypad) {
    if (!this.enabled) return false;
    const phase = this.frame % this.periodFrames;
    joypad.setButton(this.button, phase < this.dutyFrames);
    this.frame += 1;
    return true;
  }
}
