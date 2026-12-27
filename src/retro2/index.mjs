import { MemoryBus } from "./memory.mjs";
import { Cpu } from "./cpu.mjs";
import { Video, SCREEN_W, SCREEN_H } from "./video.mjs";
import { Audio, SAMPLE_RATE } from "./audio.mjs";
import { Cartridge } from "./cartridge.mjs";
import { InputSystem } from "./input.mjs";
import { Debugger } from "./debugger.mjs";
import { serializeState, deserializeState, SavestateSlots, RewindBuffer, migrateState } from "./savestate.mjs";
import { buildDemoRom } from "./demo.mjs";
export const CYCLES_PER_SCANLINE = 114;
export const SCANLINES_PER_FRAME = 262;
export const CYCLES_PER_FRAME = CYCLES_PER_SCANLINE * SCANLINES_PER_FRAME;
export const FPS_NTSC = 60.0988;
export const FPS_PAL = 50.007;
export class RetroConsole {
  constructor(options = {}) {
    this.bus = new MemoryBus();
    this.cpu = new Cpu(this.bus);
    this.video = new Video();
    this.audio = new Audio((address) => this.bus.peek(address));
    this.input = new InputSystem();
    this.cartridge = null;
    this.debugger = new Debugger(this);
    this.slots = new SavestateSlots(10);
    this.rewind = new RewindBuffer(options.rewindCapacity || 300);
    this.rewindEnabled = Boolean(options.rewind);
    this.frameCount = 0;
    this.totalCycles = 0;
    this.region = options.region || "NTSC";
    this.nmiEnabled = true;
    this.audioBuffer = [];
    this.powered = false;
    this.wireIo();
  }
  wireIo() {
    this.bus.registerIo(0xc000, 0x100,
      (offset) => this.video.readRegister(offset),
      (offset, value) => this.video.writeRegister(offset, value),
      "video");
    this.bus.registerIo(0xc100, 0x100,
      (offset) => this.audio.readRegister(offset),
      (offset, value) => this.audio.writeRegister(offset, value),
      "audio");
    this.bus.registerIo(0xc200, 0x100,
      (offset) => this.input.readRegister(offset),
      (offset, value) => this.input.writeRegister(offset, value),
      "input");
  }
  loadCartridge(imageOrCartridge) {
    if (imageOrCartridge instanceof Cartridge) {
      this.cartridge = imageOrCartridge;
    } else {
      this.cartridge = new Cartridge(imageOrCartridge);
    }
    this.bus.attachCartridge(this.cartridge);
    this.loadChrToVideo();
    this.reset();
    return this.cartridge.describe();
  }
  loadDemo() {
    const demo = buildDemoRom();
    return this.loadCartridge(demo.image);
  }
  loadChrToVideo() {
    if (!this.cartridge) return 0;
    if (this.cartridge.chr.length > 0) {
      return this.video.loadTiles(0, this.cartridge.chr);
    }
    return 0;
  }
  ejectCartridge() {
    const old = this.cartridge;
    this.cartridge = null;
    this.bus.detachCartridge();
    this.powered = false;
    return old;
  }
  reset() {
    this.bus.reset(true);
    this.video.reset();
    this.audio.reset();
    this.input.reset();
    this.debugger.reset();
    this.frameCount = 0;
    this.totalCycles = 0;
    this.audioBuffer = [];
    if (this.cartridge) {
      this.cartridge.reset();
      this.loadChrToVideo();
    }
    this.cpu.reset();
    this.powered = true;
    return this.cpu.pc;
  }
  powerCycle() {
    this.rewind.clear();
    return this.reset();
  }
  stepInstruction() {
    const cycles = this.cpu.step();
    this.advanceDevices(cycles);
    return cycles;
  }
  advanceDevices(cycles) {
    this.totalCycles += cycles;
    this.bus.tick(cycles);
    this.audio.tick(cycles);
    if (this.bus.timer.irqPending && !this.cpu.flagI) {
      this.cpu.requestIrq();
      this.bus.timer.irqPending = false;
    }
    if (this.audio.frameIrqPending && !this.cpu.flagI) {
      this.cpu.requestIrq();
    }
    if (this.cartridge && this.cartridge.irqPending() && !this.cpu.flagI) {
      this.cpu.requestIrq();
    }
  }
  runScanline() {
    let spent = 0;
    while (spent < CYCLES_PER_SCANLINE && !this.cpu.halted) {
      const cycles = this.cpu.step();
      if (cycles === 0) break;
      spent += cycles;
      this.advanceDevices(cycles);
    }
    const scanlineBefore = this.video.scanline;
    this.video.stepScanline();
    if (this.cartridge) this.cartridge.scanline();
    if (scanlineBefore === SCREEN_H - 1 && this.nmiEnabled) {
      this.cpu.requestNmi();
    }
    return spent;
  }
  runFrame(options = {}) {
    if (this.rewindEnabled) {
      this.rewind.push(this.saveState());
    }
    this.video.beginFrame();
    let cycles = 0;
    for (let line = 0; line < SCANLINES_PER_FRAME; line += 1) {
      cycles += this.runScanline();
      if (this.cpu.halted && !options.ignoreHalt) break;
    }
    this.input.tickFrame();
    this.frameCount += 1;
    const samplesPerFrame = Math.round(SAMPLE_RATE / (this.region === "PAL" ? FPS_PAL : FPS_NTSC));
    const samples = this.audio.generateSamples(samplesPerFrame, 0);
    this.audioBuffer.push(samples);
    if (this.audioBuffer.length > 10) this.audioBuffer.shift();
    return {
      frame: this.frameCount,
      cycles,
      halted: this.cpu.halted,
      pc: this.cpu.pc,
      samples,
    };
  }
  runFrames(count, options = {}) {
    const results = [];
    for (let i = 0; i < count; i += 1) {
      results.push(this.runFrame(options));
      if (this.cpu.halted && !options.ignoreHalt) break;
    }
    return results;
  }
  runCycles(budget) {
    let spent = 0;
    while (spent < budget && !this.cpu.halted) {
      spent += this.stepInstruction();
    }
    return spent;
  }
  runUntilHalt(maxCycles = 10000000) {
    let spent = 0;
    while (!this.cpu.halted && spent < maxCycles) {
      spent += this.stepInstruction();
    }
    return { halted: this.cpu.halted, cycles: spent, pc: this.cpu.pc };
  }
  setButtons(padIndex, mask) {
    this.input.setButtons(padIndex, mask);
  }
  pressButton(padIndex, button) {
    this.input.pad(padIndex).press(button);
  }
  releaseButton(padIndex, button) {
    this.input.pad(padIndex).release(button);
  }
  collectState() {
    return {
      cpu: this.cpu.snapshot(),
      ram: Uint8Array.from(this.bus.ram),
      video: this.video.snapshot(),
      audio: this.audio.snapshot(),
      cartridge: this.cartridge ? this.cartridge.snapshot() : null,
      input: this.input.snapshot(),
      bus: {
        timer: { ...this.bus.timer },
        cycle: this.bus.cycle,
        openBus: this.bus.openBus,
      },
      frameCount: this.frameCount,
      totalCycles: this.totalCycles,
    };
  }
  applyState(state) {
    const migrated = migrateState(state);
    if (migrated.cpu) this.cpu.restore(migrated.cpu);
    if (migrated.ram) this.bus.ram.set(migrated.ram.subarray(0, this.bus.ram.length));
    if (migrated.video) this.video.restore(migrated.video);
    if (migrated.audio) this.audio.restore(migrated.audio);
    if (migrated.cartridge && this.cartridge) this.cartridge.restore(migrated.cartridge);
    if (migrated.input) this.input.restore(migrated.input);
    if (migrated.frameCount !== undefined) this.frameCount = migrated.frameCount;
    if (migrated.totalCycles !== undefined) this.totalCycles = migrated.totalCycles;
    const savedFrame = this.video.frame;
    const savedVblank = this.video.vblank;
    this.video.renderFrame();
    this.video.frame = savedFrame;
    this.video.vblank = savedVblank;
  }
  saveState(options = {}) {
    const state = this.collectState();
    return serializeState(state, {
      title: this.cartridge ? this.cartridge.title : "",
      note: options.note || "",
      createdAt: options.createdAt || null,
    });
  }
  loadState(bytes) {
    const state = deserializeState(bytes);
    this.applyState(state);
    return state.meta || {};
  }
  saveToSlot(slot, note = "") {
    return this.slots.save(slot, this.saveState({ note }), note);
  }
  loadFromSlot(slot) {
    return this.loadState(this.slots.load(slot));
  }
  rewindFrames(frames = 1) {
    let target = null;
    for (let i = 0; i < frames; i += 1) {
      const popped = this.rewind.pop();
      if (popped) target = popped;
    }
    if (!target) return false;
    this.loadState(target);
    return true;
  }
  framebuffer() {
    return this.video.framebuffer;
  }
  renderFrame() {
    return this.video.renderFrame();
  }
  screenshotPpm() {
    this.video.renderFrame();
    return this.video.framebufferToPpm();
  }
  drainAudio() {
    const chunks = this.audioBuffer;
    this.audioBuffer = [];
    let total = 0;
    for (const chunk of chunks) total += chunk.length;
    const out = new Float32Array(total);
    let pos = 0;
    for (const chunk of chunks) {
      out.set(chunk, pos);
      pos += chunk.length;
    }
    return out;
  }
  describe() {
    return {
      powered: this.powered,
      region: this.region,
      frameCount: this.frameCount,
      totalCycles: this.totalCycles,
      cpu: this.cpu.describe(),
      cartridge: this.cartridge ? this.cartridge.describe() : null,
      screen: { width: SCREEN_W, height: SCREEN_H },
      halted: this.cpu.halted,
    };
  }
}
export function createConsole(options) {
  return new RetroConsole(options);
}
export function runHeadless(image, frames = 60, inputScript = []) {
  const machine = new RetroConsole();
  machine.loadCartridge(image);
  const frameResults = [];
  for (let i = 0; i < frames; i += 1) {
    if (inputScript[i]) machine.setButtons(0, inputScript[i][0] || 0);
    frameResults.push(machine.runFrame());
    if (machine.cpu.halted) break;
  }
  return {
    machine,
    frames: frameResults.length,
    halted: machine.cpu.halted,
    framebuffer: machine.framebuffer(),
    description: machine.describe(),
  };
}
export { MemoryBus } from "./memory.mjs";
export { Cpu, OPCODES } from "./cpu.mjs";
export { Video } from "./video.mjs";
export { Audio } from "./audio.mjs";
export { Cartridge, buildCartridgeImage, parseHeader } from "./cartridge.mjs";
export { assemble, Assembler } from "./assembler.mjs";
export { decodeAt, disassembleBytes, formatDisassembly } from "./disassembler.mjs";
export { InputSystem, BUTTON_A, BUTTON_B, BUTTON_START, BUTTON_UP, BUTTON_DOWN, BUTTON_LEFT, BUTTON_RIGHT } from "./input.mjs";
export { Debugger } from "./debugger.mjs";
export { serializeState, deserializeState } from "./savestate.mjs";
export { buildDemoRom, DEMO_SOURCE } from "./demo.mjs";
