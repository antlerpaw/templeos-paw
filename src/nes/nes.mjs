import { APU } from "./apu.mjs";
import { Bus } from "./bus.mjs";
import { Controller } from "./controller.mjs";
import { CPU6502 } from "./cpu.mjs";
import { parseINES, buildINES } from "./ines.mjs";
import { createMapper } from "./mapper.mjs";
import { PPU, SCREEN_WIDTH, SCREEN_HEIGHT } from "./ppu.mjs";
import { assembleToPrg } from "./assembler.mjs";

export class NES {
  constructor(options = {}) {
    this.sampleRate = options.sampleRate ?? 44100;
    this.rom = null;
    this.mapper = null;
    this.ppu = null;
    this.apu = null;
    this.bus = null;
    this.cpu = null;
    this.controller1 = new Controller();
    this.controller2 = new Controller();
    this.frameCount = 0;
  }

  loadROM(bytes) {
    const rom = parseINES(bytes);
    this.loadParsedROM(rom);
    return rom;
  }

  loadParsedROM(rom) {
    this.rom = rom;
    this.mapper = createMapper(rom);
    this.ppu = new PPU(this.mapper);
    this.apu = new APU({ sampleRate: this.sampleRate });
    this.bus = new Bus({
      ppu: this.ppu,
      apu: this.apu,
      mapper: this.mapper,
      controller1: this.controller1,
      controller2: this.controller2,
    });
    this.cpu = new CPU6502(this.bus);
    this.apu.setReadMemory((address) => this.bus.cpuRead(address));
    this.ppu.onNmi = () => {
      this.cpu.triggerNmi();
    };
    this.reset();
  }

  loadProgram(source, options = {}) {
    const { prg, labels } = assembleToPrg(source, options);
    const chrRom = options.chrRom ?? new Uint8Array(0x2000);
    const bytes = buildINES({
      prgRom: prg,
      chrRom,
      mapper: options.mapper ?? 0,
      mirroring: options.mirroring,
    });
    this.loadROM(bytes);
    return { labels, prg };
  }

  requireLoaded() {
    if (!this.cpu) {
      throw new Error("no ROM loaded");
    }
  }

  reset() {
    this.requireLoaded();
    this.mapper.reset();
    this.ppu.reset();
    this.apu.reset();
    this.bus.reset();
    this.controller1.reset();
    this.controller2.reset();
    const cycles = this.cpu.powerOn();
    this.ppu.step(cycles);
    this.apu.step(cycles);
    this.frameCount = 0;
  }

  stepInstruction() {
    this.requireLoaded();
    this.cpu.setIrqLine(this.bus.irqAsserted());
    let cycles = this.cpu.step();
    const dmaStall = this.bus.takeDmaStallCycles(this.cpu.totalCycles);
    if (dmaStall > 0) {
      cycles += dmaStall;
      this.cpu.totalCycles += dmaStall;
    }
    this.ppu.step(cycles);
    const dmcStall = this.apu.step(cycles);
    if (dmcStall > 0) {
      this.cpu.totalCycles += dmcStall;
      this.ppu.step(dmcStall);
      cycles += dmcStall;
    }
    return cycles;
  }

  runCycles(cycleBudget) {
    let elapsed = 0;
    while (elapsed < cycleBudget) {
      elapsed += this.stepInstruction();
    }
    return elapsed;
  }

  runFrame() {
    this.requireLoaded();
    const startFrame = this.ppu.frame;
    let cycles = 0;
    let guard = 0;
    while (this.ppu.frame === startFrame) {
      cycles += this.stepInstruction();
      guard += 1;
      if (guard > 200000) {
        throw new Error("runFrame guard tripped: PPU frame never completed");
      }
    }
    this.frameCount += 1;
    return cycles;
  }

  runFrames(count) {
    let cycles = 0;
    for (let i = 0; i < count; i += 1) {
      cycles += this.runFrame();
    }
    return cycles;
  }

  runUntilPc(address, maxInstructions = 100000) {
    let instructions = 0;
    while (this.cpu.pc !== address && instructions < maxInstructions) {
      this.stepInstruction();
      instructions += 1;
    }
    return instructions;
  }

  readMemory(address) {
    return this.bus.cpuRead(address);
  }

  peekMemory(address) {
    return this.bus.cpuPeek(address);
  }

  writeMemory(address, value) {
    this.bus.cpuWrite(address, value);
  }

  framebuffer() {
    return this.ppu.framebuffer;
  }

  indexedFramebuffer() {
    return this.ppu.indexedFramebuffer;
  }

  drainAudioSamples() {
    return this.apu.drainSamples();
  }

  serialize() {
    this.requireLoaded();
    return {
      version: 1,
      mapperId: this.rom.mapper,
      frameCount: this.frameCount,
      cpu: this.cpu.serialize(),
      bus: this.bus.serialize(),
      ppu: this.ppu.serialize(),
      apu: this.apu.serialize(),
      mapper: this.mapper.serialize(),
      controller1: this.controller1.serialize(),
      controller2: this.controller2.serialize(),
    };
  }

  restore(state) {
    this.requireLoaded();
    if (state.version !== 1) {
      throw new Error(`unsupported savestate version ${state.version}`);
    }
    if (state.mapperId !== this.rom.mapper) {
      throw new Error(
        `savestate mapper ${state.mapperId} does not match loaded ROM mapper ${this.rom.mapper}`,
      );
    }
    this.frameCount = state.frameCount;
    this.cpu.restore(state.cpu);
    this.bus.restore(state.bus);
    this.mapper.restore(state.mapper);
    this.ppu.restore(state.ppu);
    this.apu.restore(state.apu);
    this.controller1.restore(state.controller1);
    this.controller2.restore(state.controller2);
  }

  serializeToJson() {
    return JSON.stringify(this.serialize());
  }

  restoreFromJson(json) {
    this.restore(JSON.parse(json));
  }
}

export { SCREEN_WIDTH, SCREEN_HEIGHT };
