import {
  CPU_CLOCK_HZ,
  FRAME_CYCLES,
  HH2Error,
  SCREEN_HEIGHT,
  SCREEN_WIDTH,
} from "./constants.mjs";
import { Audio } from "./audio.mjs";
import { Cartridge } from "./cartridge.mjs";
import { Cpu } from "./cpu.mjs";
import { InterruptController } from "./devices.mjs";
import { Debugger } from "./debugger.mjs";
import { InputRecorder } from "./input.mjs";
import { MemoryBus } from "./memory.mjs";
import { decodeSavestate, encodeSavestate, inspectSavestate } from "./savestate.mjs";
import { Video } from "./video.mjs";
export class Handheld2 {
  constructor(options = {}) {
    this.interrupts = new InterruptController();
    this.video = new Video(this.interrupts);
    this.audio = new Audio(options.sampleRate);
    this.bus = new MemoryBus(this.video, this.audio);
    this.cpu = new Cpu(this.bus);
    this.cartridge = null;
    this.cycleCount = 0;
    this.frameCycleAccumulator = 0;
    this.running = false;
    this.debugger = null;
    this.inputRecorder = new InputRecorder();
    this.onFrame = options.onFrame ?? null;
    this.serialOutput = [];
    this.bus.serial.onByte = (byte) => {
      this.serialOutput.push(byte);
      if (options.onSerialByte) options.onSerialByte(byte);
    };
    this.video.onFrame = (framebuffer, frameCount) => {
      if (this.onFrame) this.onFrame(framebuffer, frameCount);
    };
    if (options.bootRom) this.bus.installBootRom(options.bootRom);
    if (options.rom) this.loadRom(options.rom, options);
    else this.reset();
  }
  loadRom(rom, options = {}) {
    const bytes = rom instanceof Uint8Array ? rom : new Uint8Array(rom);
    this.cartridge = new Cartridge(bytes, options);
    this.bus.attachCartridge(this.cartridge);
    this.video.colorMode = this.cartridge.header.colorMode !== "mono";
    this.reset();
    return this.cartridge.header;
  }
  loadCartridge(cartridge) {
    this.cartridge = cartridge;
    this.bus.attachCartridge(cartridge);
    this.video.colorMode = cartridge.header.colorMode !== "mono";
    this.reset();
    return cartridge.header;
  }
  reset() {
    this.video.reset();
    this.audio.reset();
    if (this.cartridge) {
      this.video.colorMode = this.cartridge.header.colorMode !== "mono";
      this.cartridge.resetBanking();
    }
    this.bus.reset();
    const colorMode = this.cartridge
      ? this.cartridge.header.colorMode !== "mono"
      : true;
    this.cpu.reset(colorMode);
    if (this.bus.bootRomEnabled) this.cpu.pc = 0x0000;
    this.cycleCount = 0;
    this.frameCycleAccumulator = 0;
    this.serialOutput = [];
  }
  stepInstruction() {
    const opcode = this.bus.readRaw(this.cpu.pc);
    if (opcode === 0x10 && this.bus.speedSwitchArmed) {
      const cycles = this.cpu.step();
      this.bus.trySpeedSwitch();
      this.cpu.stopped = false;
      this.advanceDevices(cycles);
      return cycles;
    }
    const cycles = this.cpu.step();
    this.advanceDevices(cycles);
    return cycles;
  }
  advanceDevices(cycles) {
    this.cycleCount += cycles;
    this.frameCycleAccumulator += cycles;
    this.bus.stepDevices(cycles);
    if (this.cartridge) {
      this.cartridge.tickRtc(cycles / CPU_CLOCK_HZ);
    }
  }
  runCycles(targetCycles) {
    let elapsed = 0;
    while (elapsed < targetCycles) {
      elapsed += this.stepInstruction();
    }
    return elapsed;
  }
  runFrame() {
    if (this.inputRecorder.recording) {
      this.inputRecorder.recordFrame(this.bus.joypad.getMask());
    }
    if (this.inputRecorder.playing) {
      const mask = this.inputRecorder.nextPlaybackMask();
      if (mask !== null) this.bus.joypad.setMask(mask, this.cycleCount);
    }
    const startFrame = this.video.frameCount;
    let elapsed = 0;
    const maxCycles = FRAME_CYCLES * 2;
    while (this.video.frameCount === startFrame && elapsed < maxCycles) {
      elapsed += this.stepInstruction();
    }
    if (this.video.frameCount === startFrame) {
      elapsed += this.runCycles(FRAME_CYCLES - (elapsed % FRAME_CYCLES || FRAME_CYCLES));
    }
    return elapsed;
  }
  runFrames(count) {
    let elapsed = 0;
    for (let i = 0; i < count; i += 1) elapsed += this.runFrame();
    return elapsed;
  }
  runSeconds(seconds) {
    return this.runCycles(Math.floor(seconds * CPU_CLOCK_HZ));
  }
  runUntil(predicate, maxCycles = CPU_CLOCK_HZ * 10) {
    let elapsed = 0;
    while (elapsed < maxCycles) {
      if (predicate(this)) return { reached: true, cycles: elapsed };
      elapsed += this.stepInstruction();
    }
    return { reached: predicate(this), cycles: elapsed };
  }
  setButton(button, pressed) {
    return this.bus.joypad.setButton(button, pressed, this.cycleCount);
  }
  setButtonByName(name, pressed) {
    return this.bus.joypad.setButtonByName(name, pressed, this.cycleCount);
  }
  setJoypadMask(mask) {
    return this.bus.joypad.setMask(mask, this.cycleCount);
  }
  pressButtons(names) {
    for (const name of names) this.setButtonByName(name, true);
  }
  releaseButtons(names) {
    for (const name of names) this.setButtonByName(name, false);
  }
  handleKey(code, pressed) {
    return this.bus.joypad.handleKey(code, pressed, this.cycleCount);
  }
  connectSerial(otherMachine) {
    this.bus.serial.connectPeer(otherMachine.bus.serial);
  }
  disconnectSerial() {
    this.bus.serial.disconnect();
  }
  serialText() {
    return this.serialOutput
      .map((byte) => (byte >= 32 && byte < 127 ? String.fromCharCode(byte) : "\n"))
      .join("");
  }
  get framebuffer() {
    return this.video.framebuffer;
  }
  framebufferRgba() {
    return this.video.framebufferRgba();
  }
  drainAudioSamples(maxFrames = Infinity) {
    return this.audio.drainSamples(maxFrames);
  }
  getDebugger() {
    if (!this.debugger) this.debugger = new Debugger(this);
    return this.debugger;
  }
  serializeState() {
    return {
      cpu: this.cpu.serialize(),
      bus: this.bus.serialize(),
      video: this.video.serialize(),
      audio: this.audio.serialize(),
      cartridge: this.cartridge ? this.cartridge.serialize() : null,
      machine: {
        cycleCount: this.cycleCount,
        frameCycleAccumulator: this.frameCycleAccumulator,
        serialOutput: [...this.serialOutput],
      },
    };
  }
  deserializeState(state) {
    if (state.cartridge && this.cartridge) {
      this.cartridge.deserialize(state.cartridge);
    }
    this.bus.deserialize(state.bus);
    this.video.deserialize(state.video);
    this.audio.deserialize(state.audio);
    this.cpu.deserialize(state.cpu);
    this.cycleCount = state.machine?.cycleCount | 0;
    this.frameCycleAccumulator = state.machine?.frameCycleAccumulator | 0;
    this.serialOutput = Array.isArray(state.machine?.serialOutput)
      ? [...state.machine.serialOutput]
      : [];
  }
  saveState() {
    if (!this.cartridge) {
      throw new HH2Error("cannot save state without a cartridge", "NO_CARTRIDGE");
    }
    return encodeSavestate(this.serializeState(), {
      fingerprint: this.cartridge.header.fingerprint,
      title: this.cartridge.header.title,
      frameCount: this.video.frameCount,
    });
  }
  loadState(bytes) {
    const state = decodeSavestate(bytes);
    if (this.cartridge && state.meta.fingerprint !== this.cartridge.header.fingerprint) {
      throw new HH2Error("savestate belongs to a different cartridge", "CART_MISMATCH");
    }
    this.deserializeState(state);
    return state.meta;
  }
  inspectState(bytes) {
    return inspectSavestate(bytes);
  }
  dumpBatteryRam() {
    if (!this.cartridge) throw new HH2Error("no cartridge loaded", "NO_CARTRIDGE");
    return this.cartridge.dumpRam();
  }
  loadBatteryRam(bytes) {
    if (!this.cartridge) throw new HH2Error("no cartridge loaded", "NO_CARTRIDGE");
    return this.cartridge.loadRam(bytes);
  }
  snapshot() {
    return {
      title: this.cartridge?.header.title ?? null,
      cycleCount: this.cycleCount,
      frameCount: this.video.frameCount,
      screen: { width: SCREEN_WIDTH, height: SCREEN_HEIGHT },
      cpu: this.cpu.snapshot(),
      video: {
        ly: this.video.ly,
        mode: this.video.mode,
        lcdc: this.video.lcdc,
        frameChecksum: this.video.frameChecksum(),
      },
      audio: {
        powered: this.audio.powered,
        bufferedFrames: this.audio.bufferedFrames(),
        status: this.audio.readStatus(),
      },
      joypad: this.bus.joypad.pressedNames(),
      cartridge: this.cartridge
        ? {
            mbc: this.cartridge.header.mbc,
            romBank: this.cartridge.romBank,
            ramBank: this.cartridge.effectiveRamBank,
            ramEnabled: this.cartridge.ramEnabled,
            rumble: this.cartridge.rumble,
          }
        : null,
    };
  }
}
export function createHandheld2(options = {}) {
  return new Handheld2(options);
}
