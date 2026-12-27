import { clamp, signExtend, encodeSparseBytes, decodeSparseBytes } from "./memory.mjs";
export const GD_SECTOR_SIZE = 2048;
export const GD_RAW_SECTOR_SIZE = 2352;
export const GD_CMD_TEST_UNIT = 0x00;
export const GD_CMD_REQ_SENSE = 0x03;
export const GD_CMD_READ = 0x30;
export const GD_CMD_SEEK = 0x31;
export const GD_CMD_PLAY = 0x20;
export const GD_CMD_PAUSE = 0x21;
export const GD_CMD_STOP = 0x22;
export const GD_CMD_GET_TOC = 0x14;
export const GD_CMD_GET_SESSION = 0x15;
export const GD_CMD_INIT = 0x70;
export const GD_STATUS_BUSY = 0x80;
export const GD_STATUS_READY = 0x40;
export const GD_STATUS_ERROR = 0x01;
export const BTN_C = 0x0001;
export const BTN_B = 0x0002;
export const BTN_A = 0x0004;
export const BTN_START = 0x0008;
export const BTN_UP = 0x0010;
export const BTN_DOWN = 0x0020;
export const BTN_LEFT = 0x0040;
export const BTN_RIGHT = 0x0080;
export const BTN_Z = 0x0100;
export const BTN_Y = 0x0200;
export const BTN_X = 0x0400;
export const BTN_D = 0x0800;
export const MAPLE_FUNC_CONTROLLER = 0x01000000;
export const MAPLE_FUNC_MEMORY = 0x02000000;
export const MAPLE_FUNC_LCD = 0x04000000;
export const MAPLE_FUNC_TIMER = 0x08000000;
export const MAPLE_FUNC_MICROPHONE = 0x10000000;
export const MAPLE_FUNC_KEYBOARD = 0x40000000;
export const MAPLE_FUNC_MOUSE = 0x20000000;
export class GDTrack {
  constructor(number, startLba, sectors, audio = false) {
    this.number = number;
    this.startLba = startLba;
    this.sectors = sectors;
    this.audio = audio;
    this.endLba = startLba + sectors - 1;
  }
  contains(lba) {
    return lba >= this.startLba && lba <= this.endLba;
  }
}
export class GDROM {
  constructor() {
    this.disc = null;
    this.tracks = [];
    this.currentLba = 0;
    this.status = GD_STATUS_READY;
    this.sectorBuffer = new Uint8Array(GD_SECTOR_SIZE);
    this.bufferPosition = 0;
    this.bufferLength = 0;
    this.playing = false;
    this.paused = false;
    this.playStart = 0;
    this.playEnd = 0;
    this.speed = 12;
    this.senseKey = 0;
    this.asc = 0;
    this.doorOpen = false;
    this.registers = new Uint32Array(64);
    this.readCount = 0;
    this.seekCount = 0;
  }
  insertDisc(data, tracks = null) {
    this.disc = data instanceof Uint8Array ? data : Uint8Array.from(data);
    this.doorOpen = false;
    this.status = GD_STATUS_READY;
    if (tracks) {
      this.tracks = tracks.map((t) => new GDTrack(t.number, t.startLba, t.sectors, t.audio));
    } else {
      const sectors = Math.floor(this.disc.length / GD_SECTOR_SIZE);
      this.tracks = [new GDTrack(1, 0, sectors, false)];
    }
    return this.tracks.length;
  }
  eject() {
    this.disc = null;
    this.tracks = [];
    this.doorOpen = true;
    this.playing = false;
    this.status = 0;
  }
  get hasDisc() {
    return this.disc !== null;
  }
  sectorCount() {
    if (!this.disc) return 0;
    return Math.floor(this.disc.length / GD_SECTOR_SIZE);
  }
  readSector(lba) {
    if (!this.disc) throw new Error("no disc");
    if (lba < 0 || lba >= this.sectorCount()) {
      this.status = GD_STATUS_ERROR;
      this.senseKey = 5;
      throw new Error("sector out of range " + lba);
    }
    const offset = lba * GD_SECTOR_SIZE;
    this.sectorBuffer.set(this.disc.subarray(offset, offset + GD_SECTOR_SIZE));
    this.currentLba = lba;
    this.bufferPosition = 0;
    this.bufferLength = GD_SECTOR_SIZE;
    this.readCount++;
    this.status = GD_STATUS_READY;
    return this.sectorBuffer.slice();
  }
  readSectors(lba, count) {
    const out = new Uint8Array(count * GD_SECTOR_SIZE);
    for (let i = 0; i < count; i++) {
      out.set(this.readSector(lba + i), i * GD_SECTOR_SIZE);
    }
    return out;
  }
  readRawSector(lba) {
    const data = this.readSector(lba);
    const raw = new Uint8Array(GD_RAW_SECTOR_SIZE);
    raw[0] = 0;
    for (let i = 1; i <= 10; i++) raw[i] = 0xff;
    raw[11] = 0;
    const msf = this.lbaToMsf(lba);
    raw[12] = this.toBcd(msf.minutes);
    raw[13] = this.toBcd(msf.seconds);
    raw[14] = this.toBcd(msf.frames);
    raw[15] = 1;
    raw.set(data, 16);
    return raw;
  }
  seek(lba) {
    if (!this.disc) throw new Error("no disc");
    this.currentLba = clamp(lba, 0, Math.max(0, this.sectorCount() - 1));
    this.seekCount++;
    this.status = GD_STATUS_READY;
    return this.currentLba;
  }
  lbaToMsf(lba) {
    const total = lba + 150;
    const frames = total % 75;
    const seconds = Math.floor(total / 75) % 60;
    const minutes = Math.floor(total / (75 * 60));
    return { minutes, seconds, frames };
  }
  msfToLba(minutes, seconds, frames) {
    return minutes * 60 * 75 + seconds * 75 + frames - 150;
  }
  toBcd(value) {
    return ((Math.floor(value / 10) % 10) << 4) | (value % 10);
  }
  fromBcd(value) {
    return ((value >> 4) & 15) * 10 + (value & 15);
  }
  getTOC() {
    const toc = new Uint8Array(408);
    toc[0] = this.tracks.length ? this.tracks[0].number : 1;
    toc[1] = this.tracks.length ? this.tracks[this.tracks.length - 1].number : 1;
    for (const track of this.tracks) {
      const offset = (track.number - 1) * 4 + 4;
      const msf = this.lbaToMsf(track.startLba);
      toc[offset] = track.audio ? 0x10 : 0x14;
      toc[offset + 1] = msf.minutes;
      toc[offset + 2] = msf.seconds;
      toc[offset + 3] = msf.frames;
    }
    const leadout = this.lbaToMsf(this.sectorCount());
    toc[400] = 0x14;
    toc[401] = leadout.minutes;
    toc[402] = leadout.seconds;
    toc[403] = leadout.frames;
    return toc;
  }
  play(startLba, endLba) {
    this.playing = true;
    this.paused = false;
    this.playStart = startLba;
    this.playEnd = endLba;
    this.currentLba = startLba;
    return true;
  }
  pause() {
    this.paused = true;
  }
  resume() {
    this.paused = false;
  }
  stop() {
    this.playing = false;
    this.paused = false;
  }
  tick(frames = 1) {
    if (!this.playing || this.paused) return this.currentLba;
    this.currentLba += frames;
    if (this.currentLba >= this.playEnd) {
      this.currentLba = this.playEnd;
      this.playing = false;
    }
    return this.currentLba;
  }
  executeCommand(command, params = []) {
    if (command === GD_CMD_TEST_UNIT) return this.hasDisc ? 0 : 1;
    if (command === GD_CMD_INIT) {
      this.status = GD_STATUS_READY;
      this.currentLba = 0;
      return 0;
    }
    if (command === GD_CMD_READ) {
      const lba = params[0] || 0;
      const count = params[1] || 1;
      return this.readSectors(lba, count);
    }
    if (command === GD_CMD_SEEK) return this.seek(params[0] || 0);
    if (command === GD_CMD_GET_TOC) return this.getTOC();
    if (command === GD_CMD_PLAY) return this.play(params[0] || 0, params[1] || this.sectorCount());
    if (command === GD_CMD_PAUSE) { this.pause(); return 0; }
    if (command === GD_CMD_STOP) { this.stop(); return 0; }
    if (command === GD_CMD_REQ_SENSE) {
      return new Uint8Array([0x70, 0, this.senseKey, 0, 0, 0, 0, 10, 0, 0, 0, 0, this.asc, 0]);
    }
    if (command === GD_CMD_GET_SESSION) {
      return new Uint8Array([0, 1, 0, 0, 0, 0]);
    }
    this.status = GD_STATUS_ERROR;
    this.senseKey = 5;
    throw new Error("unknown GD command " + command);
  }
  writeRegister(offset, value) {
    this.registers[(offset >> 2) & 63] = value >>> 0;
    if (offset === 0x18) this.executeCommand(value & 0xff, []);
  }
  readRegister(offset) {
    if (offset === 0x18) return this.status;
    if (offset === 0x1c) return this.currentLba;
    return this.registers[(offset >> 2) & 63] >>> 0;
  }
  snapshot() {
    return {
      currentLba: this.currentLba,
      status: this.status,
      playing: this.playing,
      paused: this.paused,
      playStart: this.playStart,
      playEnd: this.playEnd,
      readCount: this.readCount,
      seekCount: this.seekCount,
      disc: this.disc ? encodeSparseBytes(this.disc) : null,
      tracks: this.tracks.map((t) => ({ number: t.number, startLba: t.startLba, sectors: t.sectors, audio: t.audio })),
    };
  }
  restore(state) {
    if (!state) return;
    this.currentLba = state.currentLba;
    this.status = state.status;
    this.playing = state.playing;
    this.paused = state.paused;
    this.playStart = state.playStart;
    this.playEnd = state.playEnd;
    this.readCount = state.readCount || 0;
    this.seekCount = state.seekCount || 0;
    if (state.disc) this.insertDisc(decodeSparseBytes(state.disc), state.tracks);
  }
}
export class DMAChannel {
  constructor(index) {
    this.index = index;
    this.source = 0;
    this.destination = 0;
    this.count = 0;
    this.control = 0;
    this.enabled = false;
    this.completed = false;
    this.transferred = 0;
  }
  get transferSize() {
    const code = (this.control >> 10) & 3;
    if (code === 0) return 1;
    if (code === 1) return 2;
    if (code === 2) return 4;
    return 32;
  }
  get sourceIncrement() {
    const mode = (this.control >> 14) & 3;
    if (mode === 0) return this.transferSize;
    if (mode === 1) return -this.transferSize;
    return 0;
  }
  get destIncrement() {
    const mode = (this.control >> 12) & 3;
    if (mode === 0) return this.transferSize;
    if (mode === 1) return -this.transferSize;
    return 0;
  }
}
export class DMAC {
  constructor(memory) {
    this.memory = memory;
    this.channels = [new DMAChannel(0), new DMAChannel(1), new DMAChannel(2), new DMAChannel(3)];
    this.operation = 0;
    this.onComplete = null;
  }
  configure(index, source, destination, count, control = 0) {
    const ch = this.channels[index & 3];
    ch.source = source >>> 0;
    ch.destination = destination >>> 0;
    ch.count = count;
    ch.control = control;
    ch.completed = false;
    ch.transferred = 0;
    return ch;
  }
  start(index) {
    const ch = this.channels[index & 3];
    ch.enabled = true;
    return this.transfer(index);
  }
  transfer(index) {
    const ch = this.channels[index & 3];
    let bytes = 0;
    const size = ch.transferSize;
    let count = ch.count;
    if (count === 0) count = 0x1000000;
    for (let i = 0; i < count; i++) {
      if (size === 1) {
        this.memory.write8(ch.destination, this.memory.read8(ch.source));
      } else if (size === 2) {
        this.memory.write16(ch.destination, this.memory.read16(ch.source));
      } else if (size === 4) {
        this.memory.write32(ch.destination, this.memory.read32(ch.source));
      } else {
        for (let b = 0; b < 32; b++) {
          this.memory.write8((ch.destination + b) >>> 0, this.memory.read8((ch.source + b) >>> 0));
        }
      }
      ch.source = (ch.source + ch.sourceIncrement) >>> 0;
      ch.destination = (ch.destination + ch.destIncrement) >>> 0;
      bytes += size;
      ch.transferred += size;
    }
    ch.count = 0;
    ch.enabled = false;
    ch.completed = true;
    if (this.onComplete) this.onComplete(index, bytes);
    return bytes;
  }
  transferBytes(source, destination, length) {
    this.configure(0, source, destination, length, 0);
    this.channels[0].control = 0;
    return this.transfer(0);
  }
  snapshot() {
    return this.channels.map((ch) => ({ ...ch }));
  }
  restore(state) {
    if (!state) return;
    for (let i = 0; i < 4; i++) Object.assign(this.channels[i], state[i] || {});
  }
}
export class TMUChannel {
  constructor(index) {
    this.index = index;
    this.counter = 0xffffffff;
    this.constant = 0xffffffff;
    this.control = 0;
    this.enabled = false;
    this.underflow = false;
    this.prescaleCounter = 0;
  }
  get prescale() {
    const code = this.control & 7;
    const table = [4, 16, 64, 256, 1024, 1, 1, 1];
    return table[code];
  }
  get interruptEnabled() {
    return (this.control & 0x20) !== 0;
  }
  tick(cycles = 1) {
    if (!this.enabled) return false;
    this.prescaleCounter += cycles;
    let fired = false;
    while (this.prescaleCounter >= this.prescale) {
      this.prescaleCounter -= this.prescale;
      if (this.counter === 0) {
        this.counter = this.constant;
        this.underflow = true;
        fired = true;
      } else {
        this.counter = (this.counter - 1) >>> 0;
        if (this.counter === 0xffffffff) {
          this.underflow = true;
          fired = true;
          this.counter = this.constant;
        }
      }
    }
    return fired;
  }
}
export class Timers {
  constructor() {
    this.channels = [new TMUChannel(0), new TMUChannel(1), new TMUChannel(2)];
    this.startRegister = 0;
    this.onInterrupt = null;
    this.rtc = { seconds: 0, minutes: 0, hours: 0, day: 1, month: 1, year: 1999 };
    this.rtcAccumulator = 0;
    this.watchdogCounter = 0;
    this.watchdogEnabled = false;
  }
  start(index, constant, control = 0) {
    const ch = this.channels[index];
    ch.constant = constant >>> 0;
    ch.counter = constant >>> 0;
    ch.control = control;
    ch.enabled = true;
    ch.underflow = false;
    this.startRegister |= 1 << index;
    return ch;
  }
  stop(index) {
    this.channels[index].enabled = false;
    this.startRegister &= ~(1 << index);
  }
  tick(cycles = 1) {
    const fired = [];
    for (let i = 0; i < 3; i++) {
      if (this.channels[i].tick(cycles)) {
        fired.push(i);
        if (this.channels[i].interruptEnabled && this.onInterrupt) this.onInterrupt(i);
      }
    }
    this.rtcAccumulator += cycles;
    if (this.rtcAccumulator >= 200000000) {
      this.rtcAccumulator -= 200000000;
      this.tickRtcSecond();
    }
    if (this.watchdogEnabled) this.watchdogCounter += cycles;
    return fired;
  }
  tickRtcSecond() {
    this.rtc.seconds++;
    if (this.rtc.seconds >= 60) { this.rtc.seconds = 0; this.rtc.minutes++; }
    if (this.rtc.minutes >= 60) { this.rtc.minutes = 0; this.rtc.hours++; }
    if (this.rtc.hours >= 24) { this.rtc.hours = 0; this.rtc.day++; }
    if (this.rtc.day > 31) { this.rtc.day = 1; this.rtc.month++; }
    if (this.rtc.month > 12) { this.rtc.month = 1; this.rtc.year++; }
  }
  setRtc(date) {
    this.rtc = { ...this.rtc, ...date };
  }
  snapshot() {
    return {
      channels: this.channels.map((c) => ({ ...c })),
      startRegister: this.startRegister,
      rtc: { ...this.rtc },
    };
  }
  restore(state) {
    if (!state) return;
    for (let i = 0; i < 3; i++) Object.assign(this.channels[i], state.channels[i] || {});
    this.startRegister = state.startRegister || 0;
    this.rtc = { ...state.rtc };
  }
}
export class MapleDevice {
  constructor(type = "controller") {
    this.type = type;
    this.connected = true;
    this.functions = MAPLE_FUNC_CONTROLLER;
    if (type === "vmu") this.functions = MAPLE_FUNC_MEMORY | MAPLE_FUNC_LCD | MAPLE_FUNC_TIMER;
    if (type === "keyboard") this.functions = MAPLE_FUNC_KEYBOARD;
    if (type === "mouse") this.functions = MAPLE_FUNC_MOUSE;
    if (type === "microphone") this.functions = MAPLE_FUNC_MICROPHONE;
    this.buttons = 0xffff;
    this.analogX = 128;
    this.analogY = 128;
    this.triggerLeft = 0;
    this.triggerRight = 0;
    this.secondAnalogX = 128;
    this.secondAnalogY = 128;
    this.memory = new Uint8Array(128 * 1024);
    this.lcd = new Uint8Array(48 * 32 / 8);
    this.keys = new Set();
    this.mouseX = 0;
    this.mouseY = 0;
    this.mouseButtons = 0;
    this.rumble = 0;
    this.name = "Dreamcast Controller";
    if (type === "vmu") this.name = "Visual Memory";
    if (type === "keyboard") this.name = "Dreamcast Keyboard";
    if (type === "mouse") this.name = "Dreamcast Mouse";
  }
  press(button) {
    this.buttons &= ~button;
    this.buttons &= 0xffff;
  }
  release(button) {
    this.buttons |= button;
    this.buttons &= 0xffff;
  }
  isPressed(button) {
    return (this.buttons & button) === 0;
  }
  setAnalog(x, y) {
    this.analogX = clamp(Math.round(x), 0, 255);
    this.analogY = clamp(Math.round(y), 0, 255);
  }
  setTriggers(left, right) {
    this.triggerLeft = clamp(Math.round(left), 0, 255);
    this.triggerRight = clamp(Math.round(right), 0, 255);
  }
  getCondition() {
    return {
      functions: this.functions,
      buttons: this.buttons,
      analogX: this.analogX,
      analogY: this.analogY,
      triggerLeft: this.triggerLeft,
      triggerRight: this.triggerRight,
      secondAnalogX: this.secondAnalogX,
      secondAnalogY: this.secondAnalogY,
    };
  }
  conditionWords() {
    const word0 = this.functions;
    const word1 = (this.buttons & 0xffff) | (this.triggerRight << 16) | (this.triggerLeft << 24);
    const word2 = this.analogX | (this.analogY << 8) | (this.secondAnalogX << 16) | (this.secondAnalogY << 24);
    return [word0 >>> 0, word1 >>> 0, word2 >>> 0];
  }
  writeMemory(offset, data) {
    this.memory.set(data.subarray ? data.subarray(0, this.memory.length - offset) : data, offset);
    return data.length;
  }
  readMemory(offset, length) {
    return this.memory.slice(offset, offset + length);
  }
  drawLcdPixel(x, y, on = true) {
    if (x < 0 || x >= 48 || y < 0 || y >= 32) return;
    const index = y * 6 + Math.floor(x / 8);
    const bit = 7 - (x % 8);
    if (on) this.lcd[index] |= 1 << bit;
    else this.lcd[index] &= ~(1 << bit);
  }
  pressKey(code) {
    this.keys.add(code);
  }
  releaseKey(code) {
    this.keys.delete(code);
  }
  moveMouse(dx, dy, buttons = this.mouseButtons) {
    this.mouseX += dx;
    this.mouseY += dy;
    this.mouseButtons = buttons;
  }
  snapshot() {
    return {
      type: this.type,
      connected: this.connected,
      buttons: this.buttons,
      analogX: this.analogX,
      analogY: this.analogY,
      triggerLeft: this.triggerLeft,
      triggerRight: this.triggerRight,
      memory: encodeSparseBytes(this.memory),
      lcd: Array.from(this.lcd),
    };
  }
  restore(state) {
    if (!state) return;
    this.type = state.type;
    this.connected = state.connected;
    this.buttons = state.buttons;
    this.analogX = state.analogX;
    this.analogY = state.analogY;
    this.triggerLeft = state.triggerLeft;
    this.triggerRight = state.triggerRight;
    if (state.memory) decodeSparseBytes(state.memory, this.memory);
    if (state.lcd) this.lcd.set(state.lcd);
  }
}
export class MapleBus {
  constructor() {
    this.ports = [[], [], [], []];
    for (let i = 0; i < 4; i++) {
      this.ports[i].push(new MapleDevice("controller"));
    }
    this.registers = new Uint32Array(64);
    this.dmaAddress = 0;
    this.busy = false;
    this.onInterrupt = null;
  }
  connect(port, device, slot = 0) {
    if (!this.ports[port]) this.ports[port] = [];
    this.ports[port][slot] = device;
    return device;
  }
  disconnect(port, slot = 0) {
    if (this.ports[port]) this.ports[port][slot] = null;
  }
  getDevice(port, slot = 0) {
    return this.ports[port] ? this.ports[port][slot] || null : null;
  }
  getController(port) {
    return this.getDevice(port, 0);
  }
  sendCommand(port, slot, command, data = []) {
    const device = this.getDevice(port, slot);
    if (!device || !device.connected) return { response: 0xff, data: [] };
    if (command === 1) {
      return { response: 5, data: [device.functions, 0, 0] };
    }
    if (command === 9) {
      return { response: 8, data: device.conditionWords() };
    }
    if (command === 11) {
      const offset = data[0] || 0;
      const bytes = device.readMemory(offset, 512);
      const words = [];
      for (let i = 0; i < bytes.length; i += 4) {
        words.push((bytes[i] | (bytes[i + 1] << 8) | (bytes[i + 2] << 16) | (bytes[i + 3] << 24)) >>> 0);
      }
      return { response: 8, data: words };
    }
    if (command === 12) {
      const offset = data[0] || 0;
      const bytes = new Uint8Array((data.length - 1) * 4);
      for (let i = 1; i < data.length; i++) {
        bytes[(i - 1) * 4] = data[i] & 0xff;
        bytes[(i - 1) * 4 + 1] = (data[i] >> 8) & 0xff;
        bytes[(i - 1) * 4 + 2] = (data[i] >> 16) & 0xff;
        bytes[(i - 1) * 4 + 3] = (data[i] >> 24) & 0xff;
      }
      device.writeMemory(offset, bytes);
      return { response: 7, data: [] };
    }
    if (command === 14) {
      device.rumble = data[0] || 0;
      return { response: 7, data: [] };
    }
    return { response: 0xfe, data: [] };
  }
  pollAll() {
    const result = [];
    for (let port = 0; port < 4; port++) {
      const device = this.getController(port);
      result.push(device ? device.getCondition() : null);
    }
    return result;
  }
  writeRegister(offset, value) {
    this.registers[(offset >> 2) & 63] = value >>> 0;
    if (offset === 0x04) this.dmaAddress = value >>> 0;
    if (offset === 0x14 && (value & 1)) {
      this.busy = false;
      if (this.onInterrupt) this.onInterrupt();
    }
  }
  readRegister(offset) {
    if (offset === 0x18) return this.busy ? 1 : 0;
    return this.registers[(offset >> 2) & 63] >>> 0;
  }
  snapshot() {
    return {
      ports: this.ports.map((slots) => slots.map((d) => d ? d.snapshot() : null)),
      dmaAddress: this.dmaAddress,
    };
  }
  restore(state) {
    if (!state) return;
    for (let port = 0; port < 4; port++) {
      const slots = state.ports[port] || [];
      this.ports[port] = slots.map((s) => {
        if (!s) return null;
        const device = new MapleDevice(s.type);
        device.restore(s);
        return device;
      });
    }
    this.dmaAddress = state.dmaAddress || 0;
  }
}
export class InterruptController {
  constructor() {
    this.pending = 0;
    this.mask = 0;
    this.priorities = new Uint8Array(32);
    this.handlers = new Map();
  }
  raise(bit) {
    this.pending |= 1 << bit;
  }
  clear(bit) {
    this.pending &= ~(1 << bit);
  }
  setMask(mask) {
    this.mask = mask >>> 0;
  }
  setPriority(bit, priority) {
    this.priorities[bit & 31] = priority & 15;
  }
  highestPending() {
    let best = -1;
    let bestPriority = -1;
    for (let bit = 0; bit < 32; bit++) {
      if (!(this.pending & (1 << bit))) continue;
      if (this.mask & (1 << bit)) continue;
      if (this.priorities[bit] > bestPriority) {
        bestPriority = this.priorities[bit];
        best = bit;
      }
    }
    return best;
  }
  acknowledge() {
    const bit = this.highestPending();
    if (bit >= 0) this.clear(bit);
    return bit;
  }
  snapshot() {
    return { pending: this.pending, mask: this.mask, priorities: Array.from(this.priorities) };
  }
  restore(state) {
    if (!state) return;
    this.pending = state.pending;
    this.mask = state.mask;
    this.priorities.set(state.priorities || []);
  }
}
export function createGDROM() { return new GDROM(); }
export function createDMAC(memory) { return new DMAC(memory); }
export function createTimers() { return new Timers(); }
export function createMapleBus() { return new MapleBus(); }
