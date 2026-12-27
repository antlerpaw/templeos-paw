import { MemoryBus, RAM_BASE, HOLLY_BASE, AICA_BASE, GDROM_BASE, MAPLE_BASE, TA_BASE } from "./memory.mjs";
import { SH4CPU } from "./cpu.mjs";
import { PowerVR, packRGBA } from "./gpu.mjs";
import { AICA } from "./audio.mjs";
import { GDROM, DMAC, Timers, MapleBus, InterruptController, BTN_A, BTN_START } from "./peripherals.mjs";
import { Assembler, Disassembler, assemble, disassemble, disassembleBytes } from "./asm.mjs";
export * from "./memory.mjs";
export * from "./cpu.mjs";
export * from "./gpu.mjs";
export * from "./audio.mjs";
export * from "./peripherals.mjs";
export * from "./asm.mjs";
export const DREAMCAST_CLOCK_HZ = 200000000;
export const DREAMCAST_FRAME_RATE = 60;
export const CYCLES_PER_FRAME = Math.floor(DREAMCAST_CLOCK_HZ / DREAMCAST_FRAME_RATE);
export const SAVESTATE_VERSION = 1;
export const SAVESTATE_MAGIC = "DCST";
export class Dreamcast {
  constructor(options = {}) {
    this.memory = new MemoryBus(options.memory || {});
    this.cpu = new SH4CPU(this.memory, options.cpu || {});
    this.gpu = new PowerVR(options.gpu || {});
    this.audio = new AICA(this.memory.audioRam, options.audio || {});
    this.gdrom = new GDROM();
    this.dma = new DMAC(this.memory);
    this.timers = new Timers();
    this.maple = new MapleBus();
    this.interrupts = new InterruptController();
    this.assembler = new Assembler();
    this.disassembler = new Disassembler(this.memory);
    this.frame = 0;
    this.totalCycles = 0;
    this.running = false;
    this.hollyRegisters = new Uint32Array(0x2000);
    this.g2Registers = new Uint32Array(256);
    this.installMmio();
    this.wireInterrupts();
    this.reset(options.pc);
  }
  installMmio() {
    this.memory.registerHandler(HOLLY_BASE, 0x8000, (offset, size) => {
      if (offset < 0x1000) return this.gpu.readRegister(offset);
      return this.hollyRegisters[(offset >> 2) & 0x1fff] >>> 0;
    }, (offset, size, value) => {
      if (size === 1) {
        const index = (offset >> 2) & 0x1fff;
        const shift = (offset & 3) * 8;
        this.hollyRegisters[index] = ((this.hollyRegisters[index] & ~(0xff << shift)) | ((value & 0xff) << shift)) >>> 0;
        if ((offset & 3) === 3) this.gpu.writeRegister(offset & ~3, this.hollyRegisters[index]);
        return;
      }
      this.hollyRegisters[(offset >> 2) & 0x1fff] = value >>> 0;
      this.gpu.writeRegister(offset, value >>> 0);
    }, "holly");
    this.memory.registerHandler(AICA_BASE, 0x8000, (offset) => {
      return this.audio.readRegister(offset) & 0xff;
    }, (offset, size, value) => {
      const index = (offset >> 2) & 0x1fff;
      const shift = (offset & 3) * 8;
      const current = this.audio.registers[index] >>> 0;
      const merged = ((current & ~(0xff << shift)) | ((value & 0xff) << shift)) >>> 0;
      if ((offset & 3) === 3 || size > 1) this.audio.writeRegister(offset & ~3, merged);
      else this.audio.registers[index] = merged;
    }, "aica");
    this.memory.registerHandler(GDROM_BASE, 0x100, (offset) => {
      return this.gdrom.readRegister(offset) & 0xff;
    }, (offset, size, value) => {
      if ((offset & 3) === 0) this.gdrom.writeRegister(offset, value);
    }, "gdrom");
    this.memory.registerHandler(MAPLE_BASE, 0x100, (offset) => {
      return this.maple.readRegister(offset) & 0xff;
    }, (offset, size, value) => {
      if ((offset & 3) === 0) this.maple.writeRegister(offset, value);
    }, "maple");
    this.memory.registerHandler(TA_BASE, 0x01000000, () => 0, (offset, size, value) => {
      this.handleTaWrite(offset, value);
    }, "ta");
  }
  handleTaWrite(offset, value) {
    if (!this.taBuffer) this.taBuffer = [];
    this.taBuffer.push(value & 0xff);
    if (this.taBuffer.length >= 64) {
      const bytes = Uint8Array.from(this.taBuffer.splice(0, 64));
      const view = new DataView(bytes.buffer);
      const x = view.getFloat32(16, true);
      const y = view.getFloat32(20, true);
      const z = view.getFloat32(24, true);
      if (!this.taVertices) this.taVertices = [];
      this.taVertices.push({ x, y, z, screen: true, color: 0xffffffff, u: 0, v: 0 });
      if (this.taVertices.length >= 3) {
        const tri = this.taVertices.splice(0, 3);
        this.gpu.submitTriangle(tri);
      }
    }
  }
  wireInterrupts() {
    this.timers.onInterrupt = (index) => {
      this.interrupts.raise(4 + index);
      this.cpu.requestInterrupt(8 + index);
    };
    this.dma.onComplete = (index) => {
      this.interrupts.raise(8 + index);
    };
    this.maple.onInterrupt = () => {
      this.interrupts.raise(12);
      this.cpu.requestInterrupt(6);
    };
  }
  reset(pc = 0x8c010000) {
    this.cpu.reset(pc);
    this.gpu.clear();
    this.audio.stopAll();
    this.frame = 0;
    this.totalCycles = 0;
    this.running = false;
    this.taBuffer = [];
    this.taVertices = [];
  }
  loadProgram(bytes, address = 0x8c010000) {
    this.memory.writeBytes(address, bytes);
    this.cpu.pc = address >>> 0;
    this.cpu.nextPc = (address + 2) >>> 0;
    this.cpu.halted = false;
    return bytes.length;
  }
  loadAssembly(source, address = 0x8c010000) {
    const result = this.assembler.assemble(source, address);
    this.loadProgram(result.bytes, address);
    return result;
  }
  loadDisc(data, tracks) {
    return this.gdrom.insertDisc(data, tracks);
  }
  step() {
    const cycles = this.cpu.step();
    this.totalCycles += cycles;
    this.timers.tick(cycles);
    return cycles;
  }
  runInstructions(count) {
    let cycles = 0;
    for (let i = 0; i < count; i++) {
      if (this.cpu.halted) break;
      cycles += this.step();
    }
    return cycles;
  }
  runFrame(maxInstructions = 100000) {
    const startCycles = this.totalCycles;
    let instructions = 0;
    while (this.totalCycles - startCycles < CYCLES_PER_FRAME && instructions < maxInstructions) {
      if (this.cpu.halted || this.cpu.sleeping) break;
      this.step();
      instructions++;
    }
    this.gpu.render();
    this.audio.render(Math.floor(this.audio.sampleRate / DREAMCAST_FRAME_RATE));
    this.gdrom.tick(1);
    this.frame++;
    this.interrupts.raise(0);
    return { frame: this.frame, instructions, cycles: this.totalCycles - startCycles };
  }
  runFrames(count, maxInstructionsPerFrame = 100000) {
    const results = [];
    for (let i = 0; i < count; i++) {
      results.push(this.runFrame(maxInstructionsPerFrame));
    }
    return results;
  }
  pressButton(port, button) {
    const controller = this.maple.getController(port);
    if (controller) controller.press(button);
  }
  releaseButton(port, button) {
    const controller = this.maple.getController(port);
    if (controller) controller.release(button);
  }
  saveState() {
    return {
      magic: SAVESTATE_MAGIC,
      version: SAVESTATE_VERSION,
      frame: this.frame,
      totalCycles: this.totalCycles,
      cpu: this.cpu.snapshot(),
      memory: this.memory.snapshot(),
      gpu: this.gpu.snapshot(),
      audio: this.audio.snapshot(),
      gdrom: this.gdrom.snapshot(),
      dma: this.dma.snapshot(),
      timers: this.timers.snapshot(),
      maple: this.maple.snapshot(),
      interrupts: this.interrupts.snapshot(),
      hollyRegisters: Array.from(this.hollyRegisters),
    };
  }
  loadState(state) {
    if (!state || state.magic !== SAVESTATE_MAGIC) {
      throw new Error("bad savestate magic");
    }
    if (state.version !== SAVESTATE_VERSION) {
      throw new Error("unsupported savestate version " + state.version);
    }
    this.frame = state.frame;
    this.totalCycles = state.totalCycles;
    this.memory.restore(state.memory);
    this.cpu.restore(state.cpu);
    this.gpu.restore(state.gpu);
    this.audio.restore(state.audio);
    this.gdrom.restore(state.gdrom);
    this.dma.restore(state.dma);
    this.timers.restore(state.timers);
    this.maple.restore(state.maple);
    this.interrupts.restore(state.interrupts);
    this.hollyRegisters.set(state.hollyRegisters || []);
    return true;
  }
  saveStateJSON() {
    return JSON.stringify(this.saveState());
  }
  loadStateJSON(json) {
    return this.loadState(JSON.parse(json));
  }
  createDebugger() {
    return new Debugger(this);
  }
  stats() {
    return {
      frame: this.frame,
      totalCycles: this.totalCycles,
      cpuInstructions: this.cpu.instructions,
      cpuPc: this.cpu.pc,
      trianglesDrawn: this.gpu.trianglesDrawn,
      pixelsDrawn: this.gpu.pixelsDrawn,
      activeVoices: this.audio.activeVoiceCount(),
      samplesRendered: this.audio.samplesRendered,
      gdromReads: this.gdrom.readCount,
      memory: this.memory.stats(),
    };
  }
}
export class Debugger {
  constructor(machine) {
    this.machine = machine;
    this.cpu = machine.cpu;
    this.memory = machine.memory;
    this.breakpoints = new Set();
    this.watchpoints = [];
    this.trace = [];
    this.tracing = false;
  }
  addBreakpoint(address) {
    this.breakpoints.add(address >>> 0);
    this.cpu.addBreakpoint(address);
  }
  removeBreakpoint(address) {
    this.breakpoints.delete(address >>> 0);
    this.cpu.removeBreakpoint(address);
  }
  clearBreakpoints() {
    this.breakpoints.clear();
    this.cpu.clearBreakpoints();
  }
  addWatchpoint(address, kind = "write") {
    const hits = [];
    const wp = this.memory.addWatchpoint(address, kind, (event) => {
      hits.push({ ...event, pc: this.cpu.pc });
    });
    this.watchpoints.push({ wp, hits });
    return hits;
  }
  step() {
    const pc = this.cpu.pc;
    const opcode = this.memory.read16(pc);
    if (this.tracing) {
      this.trace.push({ pc, opcode, text: disassemble(opcode, pc) });
    }
    this.cpu.halted = false;
    return this.machine.step();
  }
  stepOver(maxSteps = 10000) {
    const opcode = this.memory.read16(this.cpu.pc);
    const isCall = (opcode >> 12) === 0xb || (opcode & 0xf0ff) === 0x400b;
    if (!isCall) return this.step();
    const returnAddress = (this.cpu.pc + 4) >>> 0;
    let steps = 0;
    while (this.cpu.pc !== returnAddress && steps < maxSteps && !this.cpu.halted) {
      this.step();
      steps++;
    }
    return steps;
  }
  continue(maxSteps = 100000) {
    this.cpu.halted = false;
    let steps = 0;
    while (steps < maxSteps) {
      if (this.breakpoints.has(this.cpu.pc) && steps > 0) break;
      if (this.cpu.halted) break;
      this.step();
      steps++;
    }
    return steps;
  }
  disassembleAt(address, count = 16) {
    return this.machine.disassembler.at(address, count);
  }
  disassembleHere(count = 16) {
    return this.disassembleAt(this.cpu.pc, count);
  }
  dumpMemory(address, length = 64) {
    const bytes = this.memory.readBytes(address, length);
    const lines = [];
    for (let offset = 0; offset < length; offset += 16) {
      const chunk = bytes.subarray(offset, offset + 16);
      const hex = Array.from(chunk).map((b) => b.toString(16).padStart(2, "0")).join(" ");
      const ascii = Array.from(chunk).map((b) => b >= 32 && b < 127 ? String.fromCharCode(b) : ".").join("");
      lines.push((address + offset).toString(16).padStart(8, "0") + ": " + hex.padEnd(47) + " " + ascii);
    }
    return lines.join("\n");
  }
  dumpRegisters() {
    return this.cpu.dumpRegisters();
  }
  evaluate(expression) {
    const expr = String(expression).trim().toLowerCase();
    if (/^r\d+$/.test(expr)) return this.cpu.r[parseInt(expr.slice(1), 10)] >>> 0;
    if (/^fr\d+$/.test(expr)) return this.cpu.fr[parseInt(expr.slice(2), 10)];
    if (expr === "pc") return this.cpu.pc;
    if (expr === "pr") return this.cpu.pr;
    if (expr === "sr") return this.cpu.sr;
    if (expr === "gbr") return this.cpu.gbr;
    if (expr === "vbr") return this.cpu.vbr;
    if (expr === "mach") return this.cpu.mach;
    if (expr === "macl") return this.cpu.macl;
    const memMatch = /^\[(.+)\]$/.exec(expr);
    if (memMatch) {
      const address = this.evaluate(memMatch[1]);
      return this.memory.read32(address);
    }
    if (/^0x[0-9a-f]+$/.test(expr)) return parseInt(expr, 16);
    if (/^-?\d+$/.test(expr)) return parseInt(expr, 10);
    throw new Error("cannot evaluate " + expression);
  }
  startTrace() {
    this.tracing = true;
    this.trace.length = 0;
    this.cpu.traceEnabled = true;
  }
  stopTrace() {
    this.tracing = false;
    this.cpu.traceEnabled = false;
    return this.trace.slice();
  }
  backtrace(maxFrames = 16) {
    const frames = [{ pc: this.cpu.pc, pr: this.cpu.pr }];
    let sp = this.cpu.r[15];
    for (let i = 0; i < maxFrames; i++) {
      const value = this.memory.read32(sp);
      if (value >= RAM_BASE && value < RAM_BASE + 0x01000000) {
        frames.push({ pc: value, sp });
      }
      sp = (sp + 4) >>> 0;
      if (sp > RAM_BASE + 0x01000000) break;
    }
    return frames;
  }
}
export function createDreamcast(options) {
  return new Dreamcast(options);
}
export function runAssembly(source, options = {}) {
  const machine = new Dreamcast(options);
  const result = machine.loadAssembly(source, options.address || 0x8c010000);
  machine.runInstructions(options.instructions || 1000);
  return { machine, result };
}
