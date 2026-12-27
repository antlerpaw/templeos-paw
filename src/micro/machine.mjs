import { Audio, Sequencer } from "./audio.mjs";
import { assemble } from "./assembler.mjs";
import { Disk, parseCartridge, verifyCartridge } from "./cartridge.mjs";
import {
  CPU_HZ, CYCLES_PER_FRAME, IO, IRQ_AUDIO, IRQ_DMA, IRQ_KEY,
  IRQ_TIMER, IRQ_VBLANK, MACHINE_NAME,
} from "./constants.mjs";
import { Cpu } from "./cpu.mjs";
import { Debugger } from "./debugger.mjs";
import { buildDemo } from "./demo.mjs";
import { Input } from "./input.mjs";
import { Memory } from "./memory.mjs";
import { SaveSlots, deserializeState, serializeState } from "./savestate.mjs";
import { Video } from "./video.mjs";

export class Machine {
  constructor(options = {}) {
    this.name = MACHINE_NAME;
    this.memory = new Memory(options.memory);
    this.video = new Video(this.memory, {
      onVblank: () => this.cpu.requestInterrupt(IRQ_VBLANK),
    });
    this.audio = new Audio(options.audio);
    this.input = new Input({
      onChange: () => this.cpu.requestInterrupt(IRQ_KEY),
      onKey: () => this.cpu.requestInterrupt(IRQ_KEY),
    });
    this.disk = options.disk ?? new Disk();
    this.cpu = new Cpu(this.memory, {
      onIoIn: (port) => this.readPort(port),
      onIoOut: (port, value) => this.writePort(port, value),
    });
    this.ports = new Uint8Array(256);
    this.serialLog = [];
    this.frame = 0;
    this.totalCycles = 0;
    this.running = false;
    this.symbols = {};
    this.cartridgeInfo = null;
    this.debugger = new Debugger(this);
    this.saves = new SaveSlots(this);
    this.sequencer = new Sequencer(this.audio, 0, 132);
    this.wireIo();
    this.reset();
  }
  wireIo() {
    const offsets = new Set([
      ...Object.values(IO),
    ]);
    for (const offset of offsets) {
      this.memory.registerIo(offset,
        () => this.readIo(offset),
        (off, value) => this.writeIo(off, value));
    }
    this.memory.onDmaComplete = () => this.cpu.requestInterrupt(IRQ_DMA);
  }
  reset() {
    this.memory.reset();
    this.video.reset();
    this.audio.reset();
    this.input.reset();
    this.cpu.reset();
    this.frame = 0;
    this.totalCycles = 0;
    this.serialLog = [];
    this.video.loadFont();
    this.video.clearTileMap(32);
    this.video.hideAllSprites();
  }
  readIo(offset) {
    const fromCpu = this.cpu.readIo(offset);
    if (fromCpu !== null) return fromCpu;
    const fromVideo = this.video.readIo(offset);
    if (fromVideo !== null) return fromVideo;
    const fromAudio = this.audio.readIo(offset);
    if (fromAudio !== null) return fromAudio;
    const fromInput = this.input.readIo(offset);
    if (fromInput !== null) return fromInput;
    const fromDisk = this.disk.readIo(offset);
    if (fromDisk !== null) return fromDisk;
    if (offset === IO.BANK_ROM) return this.memory.romBank;
    if (offset === IO.BANK_RAM) return this.memory.ramBank;
    if (offset === IO.BANK_VRAM) return this.memory.vramBank;
    if (offset === IO.DMA_CTRL) return this.memory.dmaActive ? 1 : 0;
    return this.memory.ioStorage[offset];
  }
  writeIo(offset, value) {
    this.memory.ioStorage[offset] = value & 0xff;
    if (offset === IO.BANK_ROM || offset === IO.BANK_RAM ||
        offset === IO.BANK_VRAM) {
      return;
    }
    if (this.cpu.writeIo(offset, value)) {
      if (offset === IO.SERIAL_CTRL && (value & 0x80)) {
        this.serialLog.push(this.cpu.serialData);
      }
      return;
    }
    if (this.video.writeIo(offset, value)) return;
    if (this.audio.writeIo(offset, value)) return;
    if (this.input.writeIo(offset, value)) return;
    if (offset === IO.DMA_SRC_HI) {
      this.dmaSourceHi = value;
      return;
    }
    if (offset === IO.DMA_CTRL) {
      const source = ((this.dmaSourceHi ?? 0) << 8) | (value & 0xf0);
      this.memory.startDma(source, 0xc000, 160);
      return;
    }
    this.disk.writeIo(offset, value, this.memory);
  }
  readPort(port) {
    if (port === 0x00) return this.input.readIo(IO.JOYPAD);
    if (port === 0x01) return this.input.popKey();
    return this.ports[port & 0xff];
  }
  writePort(port, value) {
    this.ports[port & 0xff] = value & 0xff;
    if (port === 0x02) this.serialLog.push(value & 0xff);
    if (port === 0x03) this.audio.writeIo(IO.BEEPER, value);
  }
  loadRom(bytes, entry = 0) {
    this.reset();
    this.memory.loadRom(bytes);
    this.cpu.pc = entry & 0xffff;
    this.video.loadFont();
    this.video.clearTileMap(32);
    return bytes.length;
  }
  loadCartridge(bytes) {
    const verification = verifyCartridge(bytes);
    if (!verification.ok) {
      throw new Error(`invalid cartridge: ${verification.errors.join(", ")}`);
    }
    const cart = parseCartridge(bytes);
    this.reset();
    const romImage = new Uint8Array(
      Math.max(bytes.length, cart.romBanks * 0x4000));
    romImage.set(cart.program.subarray(0, 0x8000));
    if (cart.program.length > 0x8000) {
      romImage.set(cart.program.subarray(0x8000), 0x8000);
    }
    this.memory.loadRom(romImage);
    this.cpu.pc = cart.entry;
    this.cartridgeInfo = cart;
    this.video.loadFont();
    this.video.clearTileMap(32);
    return cart;
  }
  loadAssembly(source, options = {}) {
    const result = assemble(source, options);
    const rom = new Uint8Array(0x8000);
    rom.set(result.bytes.subarray(0, 0x8000), result.origin);
    this.loadRom(rom, options.entry ?? result.origin);
    this.symbols = result.symbols;
    this.debugger.setSymbols(result.symbols);
    return result;
  }
  loadDemo() {
    const demo = buildDemo();
    this.loadRom(demo.rom, 0);
    this.symbols = demo.assembly.symbols;
    this.debugger.setSymbols(demo.assembly.symbols);
    this.cartridgeInfo = parseCartridge(demo.cartridge);
    return demo;
  }
  stepInstruction() {
    const cycles = this.cpu.step();
    this.totalCycles += cycles;
    this.video.step(cycles);
    this.audio.step(cycles, CPU_HZ);
    if (this.memory.dmaActive) this.memory.stepDma(8);
    return cycles;
  }
  runCycles(cycles) {
    let spent = 0;
    while (spent < cycles) spent += this.stepInstruction();
    return spent;
  }
  runFrame(inputScript = null) {
    if (inputScript) this.input.applyScript(inputScript, this.frame);
    const spent = this.runCycles(CYCLES_PER_FRAME);
    this.input.endFrame();
    this.frame++;
    return spent;
  }
  runFrames(count, inputScript = null) {
    let spent = 0;
    for (let i = 0; i < count; i++) spent += this.runFrame(inputScript);
    return spent;
  }
  runSeconds(seconds) {
    return this.runFrames(Math.round(seconds * 60));
  }
  press(name) {
    return this.input.press(name);
  }
  release(name) {
    return this.input.release(name);
  }
  typeText(text) {
    return this.input.pushText(text);
  }
  renderFrame() {
    return this.video.renderFrame();
  }
  framebufferChecksum() {
    this.video.renderFrame();
    return this.video.checksum();
  }
  saveState() {
    return serializeState(this);
  }
  loadState(bytes) {
    return deserializeState(this, bytes);
  }
  saveSlot(slot) {
    return this.saves.save(slot);
  }
  loadSlot(slot) {
    return this.saves.load(slot);
  }
  playMelody(text, channel = 0) {
    this.sequencer.channel = channel;
    this.sequencer.load(text);
    return this.sequencer.renderAll();
  }
  serialText() {
    return String.fromCharCode(...this.serialLog);
  }
  stats() {
    return {
      name: this.name,
      frame: this.frame,
      totalCycles: this.totalCycles,
      cpu: this.cpu.registersText(),
      memory: this.memory.stats(),
      videoFrame: this.video.frame,
      scanline: this.video.scanline,
      joypad: this.input.pressedNames(),
      cartridge: this.cartridgeInfo?.title ?? null,
    };
  }
  snapshotSummary() {
    return {
      pc: this.cpu.pc,
      sp: this.cpu.sp,
      a: this.cpu.a,
      frame: this.frame,
      cycles: this.totalCycles,
      checksum: this.video.checksum(),
    };
  }
}
export function createMachine(options) {
  return new Machine(options);
}
export { IRQ_TIMER, IRQ_AUDIO };
