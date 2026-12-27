// PawPocket machine facade wiring CPU, bus, video, audio, timer, serial,
// joypad and cartridge together with frame/cycle execution helpers.

import { Audio } from './audio.mjs';
import { Bus } from './bus.mjs';
import { Cartridge } from './cartridge.mjs';
import {
  CLOCK_HZ,
  DOTS_PER_FRAME,
  INTERRUPT,
  SCREEN_HEIGHT,
  SCREEN_WIDTH,
} from './constants.mjs';
import { Cpu } from './cpu.mjs';
import { Joypad, SerialLink, Timer } from './io.mjs';
import { Video } from './video.mjs';

export class Pocket {
  constructor(options = {}) {
    this.clockHz = options.clockHz ?? CLOCK_HZ;
    this.video = new Video();
    this.audio = new Audio({
      sampleRate: options.sampleRate ?? 44100,
      clockHz: this.clockHz,
    });
    this.timer = new Timer();
    this.serial = new SerialLink();
    this.joypad = new Joypad();
    this.cartridge = null;
    this.bus = new Bus({
      cartridge: null,
      video: this.video,
      audio: this.audio,
      timer: this.timer,
      serial: this.serial,
      joypad: this.joypad,
    });
    this.cpu = new Cpu(this.bus);
    this.totalCycles = 0;
    this.seed = options.seed;
    this.wireInterrupts();
    if (options.rom) {
      this.loadRom(options.rom, options);
    } else {
      this.reset();
    }
  }

  wireInterrupts() {
    this.video.onVblank = () => {
      this.bus.requestInterrupt(INTERRUPT.VBLANK);
    };
    this.video.onStatInterrupt = () => {
      this.bus.requestInterrupt(INTERRUPT.STAT);
    };
    this.video.onHblank = () => {
      this.bus.onHblank();
    };
    this.timer.onInterrupt = () => {
      this.bus.requestInterrupt(INTERRUPT.TIMER);
    };
    this.serial.onInterrupt = () => {
      this.bus.requestInterrupt(INTERRUPT.SERIAL);
    };
    this.joypad.onInterrupt = () => {
      this.bus.requestInterrupt(INTERRUPT.JOYPAD);
      this.cpu.wakeFromStop();
    };
  }

  loadRom(image, options = {}) {
    this.cartridge =
      image instanceof Cartridge ? image : new Cartridge(image, options);
    this.bus.cartridge = this.cartridge;
    this.reset(options);
    return this.cartridge.header;
  }

  reset(options = {}) {
    this.video.reset();
    this.audio.reset();
    this.timer.reset();
    this.serial.reset();
    this.joypad.reset();
    this.bus.reset({ seed: options.seed ?? this.seed });
    if (this.cartridge) this.cartridge.resetMapper();
    const entry =
      options.entry ?? this.cartridge?.header.entry ?? 0x0200;
    this.cpu.reset(entry);
    this.totalCycles = 0;
    this.wireInterrupts();
  }

  get header() {
    return this.cartridge ? this.cartridge.header : null;
  }

  get framebuffer() {
    return this.video.framebuffer;
  }

  get width() {
    return SCREEN_WIDTH;
  }

  get height() {
    return SCREEN_HEIGHT;
  }

  tickPeripherals(cycles) {
    if (cycles <= 0) return;
    this.timer.step(cycles);
    this.serial.step(cycles);
    this.video.step(cycles);
    this.audio.step(cycles);
    if (this.cartridge) {
      this.cartridge.tickRtc(cycles, this.clockHz);
    }
    this.totalCycles += cycles;
  }

  // Execute one instruction (or one DMA/HDMA stall slice / halted slice).
  step() {
    if (this.bus.dmaActive) {
      const cycles = Math.min(4, 160 - this.bus.dmaIndex);
      this.bus.stepDma(cycles);
      this.tickPeripherals(cycles);
      return cycles;
    }
    if (this.bus.hdmaStallCycles > 0) {
      const cycles = Math.min(4, this.bus.hdmaStallCycles);
      this.bus.hdmaStallCycles -= cycles;
      this.tickPeripherals(cycles);
      return cycles;
    }
    if (this.cpu.stopped) {
      // In STOP the oscillators halt; only a joypad press wakes the CPU.
      return 0;
    }
    const cycles = this.cpu.step();
    this.tickPeripherals(cycles);
    return cycles;
  }

  runCycles(cycleBudget) {
    let executed = 0;
    let guard = 0;
    while (executed < cycleBudget) {
      const cycles = this.step();
      if (cycles === 0) break;
      executed += cycles;
      guard += 1;
      if (guard > cycleBudget + 100000) break;
    }
    return executed;
  }

  runInstructions(count) {
    let cycles = 0;
    for (let i = 0; i < count; i += 1) {
      const stepCycles = this.step();
      if (stepCycles === 0) break;
      cycles += stepCycles;
    }
    return cycles;
  }

  runFrame() {
    const startFrame = this.video.frameCount;
    let cycles = 0;
    const maxCycles = DOTS_PER_FRAME * 2;
    while (this.video.frameCount === startFrame && cycles < maxCycles) {
      const stepCycles = this.step();
      if (stepCycles === 0) {
        // STOP with the LCD running still needs video time to pass in a
        // host-driven frame loop; advance one line worth of dots.
        this.tickPeripherals(456);
        cycles += 456;
        continue;
      }
      cycles += stepCycles;
    }
    this.video.frameReady = false;
    return cycles;
  }

  runFrames(count) {
    let cycles = 0;
    for (let i = 0; i < count; i += 1) {
      cycles += this.runFrame();
    }
    return cycles;
  }

  runUntil(condition, maxCycles = CLOCK_HZ) {
    let cycles = 0;
    while (cycles < maxCycles) {
      if (condition(this)) return { cycles, reached: true };
      const stepCycles = this.step();
      if (stepCycles === 0) break;
      cycles += stepCycles;
    }
    return { cycles, reached: condition(this) };
  }

  setButton(button, pressed) {
    this.joypad.setButton(button, pressed);
  }

  pressButton(button) {
    this.joypad.press(button);
  }

  releaseButton(button) {
    this.joypad.release(button);
  }

  readMemory(address) {
    return this.bus.read(address);
  }

  writeMemory(address, value) {
    this.bus.write(address, value);
  }

  peekMemory(address) {
    return this.bus.readRaw(address & 0xffff);
  }

  drainAudioSamples() {
    return this.audio.drainSamples();
  }

  framebufferRGBA(theme = 'paw') {
    return this.video.toRGBA(theme);
  }

  exportBatteryRam() {
    return this.cartridge ? this.cartridge.exportRam() : new Uint8Array(0);
  }

  importBatteryRam(bytes) {
    if (!this.cartridge) throw new Error('no cartridge loaded');
    this.cartridge.importRam(bytes);
  }

  advanceRtcSeconds(seconds) {
    if (this.cartridge) this.cartridge.advanceRtcSeconds(seconds);
  }

  stateSummary() {
    return {
      pc: this.cpu.pc,
      sp: this.cpu.sp,
      cycles: this.totalCycles,
      instructions: this.cpu.instructions,
      frame: this.video.frameCount,
      ly: this.video.ly,
      mode: this.video.mode,
      halted: this.cpu.halted,
      stopped: this.cpu.stopped,
      title: this.header?.title ?? null,
      mapper: this.header?.mapperName ?? null,
      romBank: this.cartridge ? this.cartridge.effectiveRomBank() : null,
      pressedButtons: this.joypad.pressedNames(),
      audioChannels: this.audio.channelStatus(),
    };
  }
}

export function createPocket(options = {}) {
  return new Pocket(options);
}
