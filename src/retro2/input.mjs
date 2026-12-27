import { U8 } from "./util.mjs";
export const BUTTON_A = 0x01;
export const BUTTON_B = 0x02;
export const BUTTON_SELECT = 0x04;
export const BUTTON_START = 0x08;
export const BUTTON_UP = 0x10;
export const BUTTON_DOWN = 0x20;
export const BUTTON_LEFT = 0x40;
export const BUTTON_RIGHT = 0x80;
export const BUTTON_NAMES = {
  a: BUTTON_A,
  b: BUTTON_B,
  select: BUTTON_SELECT,
  start: BUTTON_START,
  up: BUTTON_UP,
  down: BUTTON_DOWN,
  left: BUTTON_LEFT,
  right: BUTTON_RIGHT,
};
export const BUTTON_ORDER = [
  BUTTON_A, BUTTON_B, BUTTON_SELECT, BUTTON_START,
  BUTTON_UP, BUTTON_DOWN, BUTTON_LEFT, BUTTON_RIGHT,
];
export const KEYBOARD_MAP = {
  KeyZ: BUTTON_B,
  KeyX: BUTTON_A,
  ShiftRight: BUTTON_SELECT,
  Enter: BUTTON_START,
  ArrowUp: BUTTON_UP,
  ArrowDown: BUTTON_DOWN,
  ArrowLeft: BUTTON_LEFT,
  ArrowRight: BUTTON_RIGHT,
  KeyW: BUTTON_UP,
  KeyS: BUTTON_DOWN,
  KeyA: BUTTON_LEFT,
  KeyD: BUTTON_RIGHT,
  KeyK: BUTTON_B,
  KeyL: BUTTON_A,
};
export function buttonsFromNames(names) {
  let mask = 0;
  for (const name of names) {
    const bit = BUTTON_NAMES[String(name).toLowerCase()];
    if (bit === undefined) throw new RangeError(`unknown button ${name}`);
    mask |= bit;
  }
  return mask;
}
export function namesFromButtons(mask) {
  const names = [];
  for (const [name, bit] of Object.entries(BUTTON_NAMES)) {
    if ((mask & bit) !== 0) names.push(name);
  }
  return names;
}
export class Joypad {
  constructor() {
    this.state = 0;
    this.shiftRegister = 0;
    this.strobe = false;
    this.previousState = 0;
    this.pressedEdge = 0;
    this.releasedEdge = 0;
    this.turboMask = 0;
    this.turboCounter = 0;
    this.turboPeriod = 4;
  }
  setButtons(mask) {
    this.previousState = this.state;
    this.state = mask & U8;
    this.pressedEdge = this.state & ~this.previousState;
    this.releasedEdge = this.previousState & ~this.state;
    if (this.strobe) this.shiftRegister = this.state;
  }
  press(button) {
    this.setButtons(this.state | button);
  }
  release(button) {
    this.setButtons(this.state & ~button);
  }
  pressByName(name) {
    this.press(buttonsFromNames([name]));
  }
  releaseByName(name) {
    this.release(buttonsFromNames([name]));
  }
  isPressed(button) {
    return (this.effectiveState() & button) !== 0;
  }
  justPressed(button) {
    return (this.pressedEdge & button) !== 0;
  }
  justReleased(button) {
    return (this.releasedEdge & button) !== 0;
  }
  effectiveState() {
    let state = this.state;
    if (this.turboMask !== 0) {
      const turboOn = Math.floor(this.turboCounter / this.turboPeriod) % 2 === 0;
      if (!turboOn) state &= ~this.turboMask;
    }
    if ((state & BUTTON_LEFT) !== 0 && (state & BUTTON_RIGHT) !== 0) {
      state &= ~(BUTTON_LEFT | BUTTON_RIGHT);
    }
    if ((state & BUTTON_UP) !== 0 && (state & BUTTON_DOWN) !== 0) {
      state &= ~(BUTTON_UP | BUTTON_DOWN);
    }
    return state;
  }
  writeStrobe(value) {
    this.strobe = (value & 1) !== 0;
    if (this.strobe) this.shiftRegister = this.effectiveState();
  }
  read() {
    if (this.strobe) return this.effectiveState() & BUTTON_A ? 1 : 0;
    const bit = this.shiftRegister & 1;
    this.shiftRegister = (this.shiftRegister >> 1) | 0x80;
    return bit;
  }
  readByte() {
    return this.effectiveState();
  }
  tickFrame() {
    this.turboCounter += 1;
    this.pressedEdge = 0;
    this.releasedEdge = 0;
    this.previousState = this.state;
  }
  setTurbo(mask, period = 4) {
    this.turboMask = mask & U8;
    this.turboPeriod = Math.max(1, period);
  }
  snapshot() {
    return {
      state: this.state,
      shiftRegister: this.shiftRegister,
      strobe: this.strobe,
      turboMask: this.turboMask,
      turboCounter: this.turboCounter,
    };
  }
  restore(state) {
    this.state = state.state & U8;
    this.shiftRegister = state.shiftRegister & U8;
    this.strobe = Boolean(state.strobe);
    this.turboMask = state.turboMask || 0;
    this.turboCounter = state.turboCounter || 0;
    this.previousState = this.state;
    this.pressedEdge = 0;
    this.releasedEdge = 0;
  }
}
export class InputSystem {
  constructor() {
    this.pads = [new Joypad(), new Joypad()];
    this.recording = false;
    this.playing = false;
    this.recordedFrames = [];
    this.playbackIndex = 0;
    this.frame = 0;
    this.comboBuffer = [];
    this.comboWindow = 30;
    this.combos = [];
  }
  pad(index) {
    return this.pads[index & 1];
  }
  setButtons(padIndex, mask) {
    this.pad(padIndex).setButtons(mask);
  }
  handleKey(code, isDown, padIndex = 0) {
    const button = KEYBOARD_MAP[code];
    if (button === undefined) return false;
    if (isDown) this.pad(padIndex).press(button);
    else this.pad(padIndex).release(button);
    return true;
  }
  writeRegister(offset, value) {
    if (offset === 0) {
      this.pads[0].writeStrobe(value);
      this.pads[1].writeStrobe(value);
    }
  }
  readRegister(offset) {
    if (offset === 0) return this.pads[0].read();
    if (offset === 1) return this.pads[1].read();
    if (offset === 2) return this.pads[0].readByte();
    if (offset === 3) return this.pads[1].readByte();
    return 0;
  }
  startRecording() {
    this.recording = true;
    this.recordedFrames = [];
  }
  stopRecording() {
    this.recording = false;
    return this.recordedFrames;
  }
  startPlayback(frames) {
    if (frames) this.recordedFrames = frames;
    this.playing = true;
    this.playbackIndex = 0;
  }
  stopPlayback() {
    this.playing = false;
  }
  tickFrame() {
    if (this.playing) {
      if (this.playbackIndex < this.recordedFrames.length) {
        const frame = this.recordedFrames[this.playbackIndex];
        this.pads[0].setButtons(frame[0]);
        this.pads[1].setButtons(frame[1] || 0);
        this.playbackIndex += 1;
      } else {
        this.playing = false;
      }
    }
    if (this.recording) {
      this.recordedFrames.push([this.pads[0].state, this.pads[1].state]);
    }
    this.updateCombos();
    this.pads[0].tickFrame();
    this.pads[1].tickFrame();
    this.frame += 1;
  }
  registerCombo(name, sequence) {
    const masks = sequence.map((item) => {
      if (typeof item === "number") return item;
      if (Array.isArray(item)) return buttonsFromNames(item);
      return buttonsFromNames([item]);
    });
    this.combos.push({ name, sequence: masks, progress: 0, lastFrame: -1000 });
    return name;
  }
  updateCombos() {
    const pressed = this.pads[0].pressedEdge;
    if (pressed !== 0) {
      this.comboBuffer.push({ mask: pressed, frame: this.frame });
    }
    this.comboBuffer = this.comboBuffer.filter((entry) => this.frame - entry.frame <= this.comboWindow);
    for (const combo of this.combos) {
      if (this.frame - combo.lastFrame > this.comboWindow) combo.progress = 0;
      if (pressed !== 0 && (pressed & combo.sequence[combo.progress]) === combo.sequence[combo.progress]) {
        combo.progress += 1;
        combo.lastFrame = this.frame;
        if (combo.progress >= combo.sequence.length) {
          combo.progress = 0;
          combo.triggeredAt = this.frame;
          combo.triggerCount = (combo.triggerCount || 0) + 1;
        }
      }
    }
  }
  comboTriggered(name) {
    const combo = this.combos.find((item) => item.name === name);
    return combo ? combo.triggeredAt === this.frame : false;
  }
  snapshot() {
    return {
      pads: this.pads.map((pad) => pad.snapshot()),
      frame: this.frame,
      recording: this.recording,
      playing: this.playing,
      playbackIndex: this.playbackIndex,
    };
  }
  restore(state) {
    this.pads[0].restore(state.pads[0]);
    this.pads[1].restore(state.pads[1]);
    this.frame = state.frame;
    this.recording = state.recording;
    this.playing = state.playing;
    this.playbackIndex = state.playbackIndex;
  }
  reset() {
    this.pads = [new Joypad(), new Joypad()];
    this.frame = 0;
    this.comboBuffer = [];
    this.playing = false;
    this.recording = false;
  }
}
export function encodeInputMovie(frames) {
  const out = [];
  let i = 0;
  while (i < frames.length) {
    const first = frames[i][0];
    const second = frames[i][1] || 0;
    let run = 1;
    while (i + run < frames.length && frames[i + run][0] === first && (frames[i + run][1] || 0) === second && run < 255) {
      run += 1;
    }
    out.push(run, first, second);
    i += run;
  }
  return Uint8Array.from(out);
}
export function decodeInputMovie(bytes) {
  if (bytes.length % 3 !== 0) throw new RangeError("input movie length must be multiple of 3");
  const frames = [];
  for (let i = 0; i < bytes.length; i += 3) {
    const run = bytes[i];
    for (let j = 0; j < run; j += 1) frames.push([bytes[i + 1], bytes[i + 2]]);
  }
  return frames;
}
export function scriptedInput(script) {
  const frames = [];
  for (const step of script) {
    const mask = Array.isArray(step.buttons) ? buttonsFromNames(step.buttons) : step.buttons || 0;
    const duration = step.frames || 1;
    for (let i = 0; i < duration; i += 1) frames.push([mask, step.pad2 || 0]);
  }
  return frames;
}
