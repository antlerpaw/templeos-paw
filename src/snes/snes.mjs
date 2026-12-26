import { Apu } from "./apu.mjs";
import { Bus } from "./bus.mjs";
import { Cartridge, buildSyntheticRom } from "./cartridge.mjs";
import { ControllerPorts } from "./controller.mjs";
import { Cpu65816 } from "./cpu.mjs";
import { DmaController } from "./dma.mjs";
import { Ppu, SCREEN_HEIGHT, SCREEN_WIDTH, TOTAL_SCANLINES } from "./ppu.mjs";
import { SaveStateManager, deserializeState, serializeState } from "./savestate.mjs";
export const MASTER_CLOCK = 21477272;
export const CPU_CLOCK_SLOW = 2680000;
export const CPU_CLOCK_FAST = 3580000;
export const CYCLES_PER_SCANLINE = 1364;
export const CYCLES_PER_FRAME = CYCLES_PER_SCANLINE * TOTAL_SCANLINES;
export class Snes {
  constructor(options = {}) {
    this.ppu = new Ppu();
    this.apu = new Apu();
    this.controllers = new ControllerPorts();
    this.dma = new DmaController();
    this.cartridge = null;
    this.bus = new Bus({
      ppu: this.ppu,
      apu: this.apu,
      dma: this.dma,
      controllers: this.controllers,
    });
    this.cpu = new Cpu65816(this.bus);
    this.frame = 0;
    this.totalCycles = 0;
    this.scanlineCycleAccumulator = 0;
    this.audioSamples = [];
    this.saveStates = new SaveStateManager(this);
    if (options.rom) this.loadRom(options.rom, options);
    else if (options.program) this.loadProgram(options.program, options);
  }
  loadRom(bytes, options = {}) {
    this.cartridge = bytes instanceof Cartridge ? bytes : new Cartridge(bytes, options);
    this.bus.cartridge = this.cartridge;
    this.reset();
    return this.cartridge.describe();
  }
  loadProgram(program, options = {}) {
    const rom = buildSyntheticRom({ ...options, program });
    return this.loadRom(rom, options);
  }
  reset() {
    this.bus.reset();
    this.ppu.reset();
    this.apu.reset();
    this.dma.reset();
    this.frame = 0;
    this.totalCycles = 0;
    this.scanlineCycleAccumulator = 0;
    this.audioSamples = [];
    this.cpu.reset();
    return this.cpu.pc;
  }
  setButtons(port, mask) {
    this.controllers.setButtons(port, mask);
  }
  pressButton(port, name) {
    this.controllers.press(port, name);
  }
  releaseButton(port, name) {
    this.controllers.release(port, name);
  }
  stepInstruction() {
    const cycles = this.cpu.step();
    this.totalCycles += cycles;
    this.advanceTiming(cycles);
    return cycles;
  }
  advanceTiming(cpuCycles) {
    const masterCycles = cpuCycles * 8;
    this.scanlineCycleAccumulator += masterCycles;
    while (this.scanlineCycleAccumulator >= CYCLES_PER_SCANLINE) {
      this.scanlineCycleAccumulator -= CYCLES_PER_SCANLINE;
      this.advanceScanline();
    }
  }
  advanceScanline() {
    const previousScanline = this.ppu.scanline;
    if (previousScanline < SCREEN_HEIGHT) {
      this.ppu.renderScanline(previousScanline);
    }
    if (this.bus.autoJoypadEnable && previousScanline === SCREEN_HEIGHT) {
      this.controllers.latchAutoJoypad();
    }
    if (this.dma.hdmaEnableMask !== 0 && previousScanline < SCREEN_HEIGHT) {
      this.dma.runHdmaScanline();
    }
    const events = this.ppu.advanceDots(341);
    if (events.includes("vblank")) {
      if (this.bus.triggerNmi()) this.cpu.requestNmi();
      if (this.bus.autoJoypadEnable) this.controllers.latchAutoJoypad();
    }
    if (this.bus.irqMode !== 0 && this.ppu.scanline === this.bus.vTimer) {
      if (this.bus.triggerIrq()) this.cpu.requestIrq();
    }
    if (events.includes("frame")) {
      this.frame++;
      if (this.dma.hdmaEnableMask !== 0) this.dma.initHdma();
    }
    return events;
  }
  runFrame(maxInstructions = 200000) {
    const startFrame = this.frame;
    let instructions = 0;
    let cycles = 0;
    while (this.frame === startFrame && instructions < maxInstructions && !this.cpu.stopped) {
      cycles += this.stepInstruction();
      instructions++;
    }
    const audio = this.apu.renderSamples(534);
    this.audioSamples.push(audio);
    if (this.audioSamples.length > 10) this.audioSamples.shift();
    return { frame: this.frame, instructions, cycles, audio };
  }
  runFrames(count, maxInstructionsPerFrame = 200000) {
    const results = [];
    for (let i = 0; i < count; i++) results.push(this.runFrame(maxInstructionsPerFrame));
    return results;
  }
  runInstructions(count) {
    let cycles = 0;
    for (let i = 0; i < count; i++) cycles += this.stepInstruction();
    return cycles;
  }
  runUntilPc(pc, maxInstructions = 100000) {
    let executed = 0;
    while (this.cpu.pc !== pc && executed < maxInstructions && !this.cpu.stopped) {
      this.stepInstruction();
      executed++;
    }
    return executed;
  }
  getFramebuffer() {
    return this.ppu.framebuffer;
  }
  getPixel(x, y) {
    return this.ppu.getPixel(x, y);
  }
  framebufferToRgba() {
    const out = new Uint8ClampedArray(SCREEN_WIDTH * SCREEN_HEIGHT * 4);
    for (let i = 0; i < this.ppu.framebuffer.length; i++) {
      const pixel = this.ppu.framebuffer[i];
      out[i * 4] = pixel & 0xff;
      out[i * 4 + 1] = (pixel >> 8) & 0xff;
      out[i * 4 + 2] = (pixel >> 16) & 0xff;
      out[i * 4 + 3] = (pixel >> 24) & 0xff;
    }
    return out;
  }
  snapshot() {
    return {
      cpu: this.cpu.snapshot(),
      bus: this.bus.snapshot(),
      ppu: this.ppu.snapshot(),
      apu: this.apu.snapshot(),
      dma: this.dma.snapshot(),
      controllers: this.controllers.snapshot(),
      cartridge: this.cartridge ? this.cartridge.snapshot() : null,
      frame: this.frame,
      totalCycles: this.totalCycles,
      scanlineCycleAccumulator: this.scanlineCycleAccumulator,
    };
  }
  restore(state) {
    this.cpu.restore(state.cpu);
    this.bus.restore(state.bus);
    this.ppu.restore(state.ppu);
    this.apu.restore(state.apu);
    this.dma.restore(state.dma);
    this.controllers.restore(state.controllers);
    if (state.cartridge && this.cartridge) this.cartridge.restore(state.cartridge);
    this.frame = state.frame;
    this.totalCycles = state.totalCycles;
    this.scanlineCycleAccumulator = state.scanlineCycleAccumulator ?? 0;
    this.ppu.renderFrame();
  }
  saveState() {
    return serializeState(this.snapshot());
  }
  loadState(input) {
    const state = deserializeState(input);
    this.restore(state);
    return true;
  }
  describe() {
    return {
      cartridge: this.cartridge ? this.cartridge.describe() : null,
      frame: this.frame,
      totalCycles: this.totalCycles,
      cpu: this.cpu.statusString(),
      scanline: this.ppu.scanline,
      inVblank: this.ppu.inVblank,
      activeVoices: this.apu.activeVoiceCount(),
      dmaBytes: this.dma.totalBytesTransferred,
    };
  }
}
export function createSnes(options = {}) {
  return new Snes(options);
}
export function createSnesWithProgram(program, options = {}) {
  const system = new Snes();
  system.loadProgram(program, options);
  return system;
}
