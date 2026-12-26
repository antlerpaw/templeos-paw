import { APU } from "./apu.mjs";
import { Cartridge } from "./cartridge.mjs";
import { CPU } from "./cpu.mjs";
import { Debugger } from "./debugger.mjs";
import { MMU } from "./mmu.mjs";
import { Joypad, SerialPort, Timer, InterruptController, INTERRUPT } from "./peripherals.mjs";
import { PPU, CYCLES_PER_FRAME, SCREEN_WIDTH, SCREEN_HEIGHT } from "./ppu.mjs";

export const CPU_FREQUENCY = 4194304;
export const FRAME_CYCLES = CYCLES_PER_FRAME;

export class GameBoy {
  constructor({ sampleRate = 44100 } = {}) {
    this.interrupts = new InterruptController();
    this.mmu = new MMU();
    this.cpu = new CPU(this.mmu, this.interrupts);
    this.ppu = new PPU(this.mmu, this.interrupts);
    this.apu = new APU({ sampleRate, cpuFrequency: CPU_FREQUENCY });
    this.timer = new Timer(this.interrupts);
    this.joypad = new Joypad(this.interrupts);
    this.serial = new SerialPort(this.interrupts);
    this.debugger = new Debugger(this);
    this.totalCycles = 0;
    this.wireIo();
  }

  wireIo() {
    this.mmu.ioRead = (address) => this.readIo(address);
    this.mmu.ioWrite = (address, value) => this.writeIo(address, value);
  }

  loadRom(bytes) {
    const cartridge = bytes instanceof Cartridge ? bytes : new Cartridge(bytes);
    this.mmu.loadCartridge(cartridge);
    this.reset();
    return cartridge.header;
  }

  reset() {
    this.interrupts.reset();
    this.mmu.reset();
    this.cpu.reset();
    this.ppu.reset();
    this.apu.reset();
    this.timer.reset();
    this.joypad.reset();
    this.serial.reset();
    this.totalCycles = 0;
    this.syncBootIo();
  }

  syncBootIo() {
    this.mmu.io[0x40] = this.ppu.lcdc;
    this.mmu.io[0x41] = 0x85;
    this.mmu.io[0x47] = this.ppu.bgp;
    this.mmu.io[0x48] = this.ppu.obp0;
    this.mmu.io[0x49] = this.ppu.obp1;
    this.mmu.io[0x24] = this.apu.nr50;
    this.mmu.io[0x25] = this.apu.nr51;
    this.mmu.io[0x26] = this.apu.readNr52();
    this.mmu.io[0x00] = this.joypad.read();
    this.mmu.io[0x0f] = this.interrupts.readIf();
  }

  readIo(address) {
    if (address === 0xff00) return this.joypad.read();
    if (address === 0xff01 || address === 0xff02) return this.serial.read(address);
    if (address >= 0xff04 && address <= 0xff07) return this.timer.read(address);
    if (address === 0xff0f) return this.interrupts.readIf();
    if (address >= 0xff10 && address <= 0xff3f) {
      const value = this.apu.read(address);
      if (value !== undefined) return value;
    }
    if (address >= 0xff40 && address <= 0xff4b) {
      if (address === 0xff46) return this.mmu.io[0x46];
      const value = this.ppu.read(address);
      if (value !== undefined) return value;
    }
    if (address === 0xffff) return this.interrupts.readIe();
    return undefined;
  }

  writeIo(address, value) {
    if (address === 0xff00) {
      this.joypad.write(value);
      return;
    }
    if (address === 0xff01 || address === 0xff02) {
      this.serial.write(address, value);
      return;
    }
    if (address >= 0xff04 && address <= 0xff07) {
      this.timer.write(address, value);
      return;
    }
    if (address === 0xff0f) {
      this.interrupts.writeIf(value);
      return;
    }
    if (address >= 0xff10 && address <= 0xff3f) {
      this.apu.write(address, value);
      return;
    }
    if (address >= 0xff40 && address <= 0xff4b && address !== 0xff46) {
      this.ppu.write(address, value);
      return;
    }
    if (address === 0xffff) {
      this.interrupts.writeIe(value);
      this.mmu.ie = value;
    }
  }

  step() {
    if (this.cpu.stopped) {
      const cycles = 4;
      this.advancePeripherals(cycles);
      this.totalCycles += cycles;
      if (this.joypad.pressed.size > 0) this.cpu.stopped = false;
      return cycles;
    }
    const cycles = this.cpu.step();
    this.advancePeripherals(cycles);
    this.totalCycles += cycles;
    return cycles;
  }

  advancePeripherals(cycles) {
    this.timer.step(cycles);
    this.serial.step(cycles);
    this.ppu.step(cycles);
    this.apu.step(cycles);
    this.mmu.stepDma(cycles);
  }

  runCycles(cycles) {
    let elapsed = 0;
    while (elapsed < cycles) {
      elapsed += this.step();
    }
    return elapsed;
  }

  runFrame() {
    this.ppu.frameReady = false;
    const startFrame = this.ppu.frameCount;
    let elapsed = 0;
    while (this.ppu.frameCount === startFrame && elapsed < FRAME_CYCLES * 2) {
      elapsed += this.step();
    }
    if (!this.ppu.lcdEnabled) {
      const remaining = FRAME_CYCLES - elapsed;
      if (remaining > 0) elapsed += this.runCycles(remaining);
    }
    return elapsed;
  }

  runFrames(count) {
    let elapsed = 0;
    for (let i = 0; i < count; i++) {
      elapsed += this.runFrame();
    }
    return elapsed;
  }

  runInstructions(count) {
    let elapsed = 0;
    for (let i = 0; i < count; i++) {
      elapsed += this.step();
    }
    return elapsed;
  }

  press(button) {
    this.joypad.press(button);
    if (this.cpu.stopped) this.cpu.stopped = false;
  }

  release(button) {
    this.joypad.release(button);
  }

  setButtons(buttons) {
    this.joypad.releaseAll();
    for (const button of buttons) this.press(button);
  }

  get framebuffer() {
    return this.ppu.framebuffer;
  }

  get screenWidth() {
    return SCREEN_WIDTH;
  }

  get screenHeight() {
    return SCREEN_HEIGHT;
  }

  framebufferRgba(palette) {
    return this.ppu.toRgba(palette);
  }

  drainAudioSamples() {
    return this.apu.drainSamples();
  }

  readMemory(address) {
    return this.mmu.read(address);
  }

  writeMemory(address, value) {
    this.mmu.write(address, value);
  }

  serialize() {
    return {
      version: 1,
      totalCycles: this.totalCycles,
      cpu: this.cpu.serialize(),
      mmu: this.mmu.serialize(),
      ppu: this.ppu.serialize(),
      apu: this.apu.serialize(),
      timer: this.timer.serialize(),
      joypad: this.joypad.serialize(),
      serial: this.serial.serialize(),
      interrupts: this.interrupts.serialize(),
    };
  }

  deserialize(state) {
    if (!state || state.version !== 1) {
      throw new Error("unsupported save state version");
    }
    this.totalCycles = state.totalCycles ?? 0;
    this.cpu.deserialize(state.cpu);
    this.mmu.deserialize(state.mmu);
    this.ppu.deserialize(state.ppu);
    this.apu.deserialize(state.apu);
    this.timer.deserialize(state.timer);
    this.joypad.deserialize(state.joypad);
    this.serial.deserialize(state.serial);
    this.interrupts.deserialize(state.interrupts);
    this.mmu.ie = this.interrupts.ie;
  }

  serializeToJson() {
    return JSON.stringify(this.serialize());
  }

  deserializeFromJson(json) {
    this.deserialize(JSON.parse(json));
  }

  snapshot() {
    return {
      cycles: this.totalCycles,
      cpu: this.cpu.registers(),
      ppu: {
        ly: this.ppu.ly,
        mode: this.ppu.mode,
        lcdc: this.ppu.lcdc,
        frameCount: this.ppu.frameCount,
        checksum: this.ppu.checksum(),
      },
      interrupts: {
        ie: this.interrupts.ie,
        if: this.interrupts.readIf(),
        pending: this.interrupts.pending(),
      },
      header: this.mmu.cartridge ? this.mmu.cartridge.header : null,
    };
  }
}

export function createGameBoy(options) {
  return new GameBoy(options);
}

export { INTERRUPT };
