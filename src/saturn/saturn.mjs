import { ADDR, DmaController, InterruptController, IRQ, MemoryBus, Pad, Timer, normalizeAddress } from "./bus.mjs";
import { DualSH2 } from "./cpu.mjs";
import { VDP1 } from "./vdp1.mjs";
import { VDP2 } from "./vdp2.mjs";
import { SCSP } from "./scsp.mjs";
import { CDBlock } from "./cdblock.mjs";
import { assemble, disassemble } from "./asm.mjs";
import { RingBuffer, base64ToBytes, bytesToBase64, checksumObject, crc32, hex, hexAddr } from "./util.mjs";
export const SATURN_CLOCK = 28636360;
export const SATURN_FPS = 60;
export const CYCLES_PER_FRAME = Math.floor(SATURN_CLOCK / SATURN_FPS);
export const SCANLINES = 263;
export class SaturnDebugger {
  constructor(system) {
    this.system = system;
    this.breakpoints = new Set();
    this.watchpoints = [];
    this.trace = new RingBuffer(4096);
    this.tracing = false;
    this.lastHit = null;
    this.hitCount = 0;
    this.stepCount = 0;
  }
  addBreakpoint(address) {
    this.breakpoints.add(normalizeAddress(address));
    return this.breakpoints.size;
  }
  removeBreakpoint(address) {
    return this.breakpoints.delete(normalizeAddress(address));
  }
  clearBreakpoints() {
    this.breakpoints.clear();
  }
  hasBreakpoint(address) {
    return this.breakpoints.has(normalizeAddress(address));
  }
  addWatchpoint(address, size, kind = "write") {
    const entry = { address: normalizeAddress(address), size, kind, hits: [] };
    const busWatch = this.system.bus.addWatchpoint(address, size, (event) => {
      entry.hits.push(event);
      this.lastHit = { type: "watchpoint", ...event };
      this.hitCount++;
    }, kind);
    entry.busWatch = busWatch;
    this.watchpoints.push(entry);
    return entry;
  }
  removeWatchpoint(entry) {
    const index = this.watchpoints.indexOf(entry);
    if (index >= 0) {
      this.system.bus.removeWatchpoint(entry.busWatch);
      this.watchpoints.splice(index, 1);
    }
    return index >= 0;
  }
  enableTrace(enabled = true) {
    this.tracing = enabled;
    const callback = enabled ? (entry) => this.trace.push(entry) : null;
    this.system.cpu.master.traceCallback = callback;
    this.system.cpu.slave.traceCallback = callback;
  }
  step(cpuName = "master") {
    const cpu = cpuName === "slave" ? this.system.cpu.slave : this.system.cpu.master;
    const result = cpu.step();
    this.stepCount++;
    return result;
  }
  stepOver(cpuName = "master") {
    const cpu = cpuName === "slave" ? this.system.cpu.slave : this.system.cpu.master;
    const opcode = this.system.bus.read16(cpu.pc);
    const isCall = (opcode >>> 12) === 0xb || (opcode & 0xf0ff) === 0x400b || (opcode & 0xf0ff) === 0x0003;
    if (!isCall) return this.step(cpuName);
    const returnAddress = (cpu.pc + 4) >>> 0;
    let steps = 0;
    while (cpu.pc !== returnAddress && steps < 100000) {
      this.step(cpuName);
      steps++;
      if (this.hasBreakpoint(cpu.pc)) break;
    }
    return { type: "step-over", steps, pc: cpu.pc };
  }
  runUntilBreakpoint(maxSteps = 1000000) {
    let steps = 0;
    while (steps < maxSteps) {
      const pc = normalizeAddress(this.system.cpu.master.pc);
      if (steps > 0 && this.breakpoints.has(pc)) {
        this.lastHit = { type: "breakpoint", pc };
        this.hitCount++;
        return { reason: "breakpoint", pc, steps };
      }
      this.system.cpu.master.step();
      steps++;
      if (this.system.cpu.master.halted) return { reason: "halted", pc: this.system.cpu.master.pc, steps };
    }
    return { reason: "limit", pc: this.system.cpu.master.pc, steps };
  }
  runToAddress(address, maxSteps = 1000000) {
    const target = normalizeAddress(address);
    let steps = 0;
    while (steps < maxSteps) {
      if (normalizeAddress(this.system.cpu.master.pc) === target) {
        return { reason: "address", pc: target, steps };
      }
      this.system.cpu.master.step();
      steps++;
    }
    return { reason: "limit", pc: this.system.cpu.master.pc, steps };
  }
  disassembleAt(address, count = 16) {
    const out = [];
    for (let i = 0; i < count; i++) {
      const pc = (address + i * 2) >>> 0;
      const opcode = this.system.bus.read16(pc);
      out.push({ address: pc, opcode, text: disassemble(opcode, pc) });
    }
    return out;
  }
  formatDisassembly(address, count = 16) {
    return this.disassembleAt(address, count)
      .map((entry) => `${hex(entry.address)}: ${hex(entry.opcode, 4)}  ${entry.text}`)
      .join("\n");
  }
  dumpRegisters(cpuName = "master") {
    const cpu = cpuName === "slave" ? this.system.cpu.slave : this.system.cpu.master;
    const snapshot = cpu.snapshotRegisters();
    const lines = [];
    for (let i = 0; i < 16; i += 4) {
      const row = [];
      for (let j = 0; j < 4; j++) row.push(`r${i + j}=${hexAddr(snapshot.regs[i + j])}`);
      lines.push(row.join(" "));
    }
    lines.push(`pc=${hexAddr(snapshot.pc)} pr=${hexAddr(snapshot.pr)} sr=${hexAddr(snapshot.sr)}`);
    lines.push(`gbr=${hexAddr(snapshot.gbr)} vbr=${hexAddr(snapshot.vbr)} mach=${hexAddr(snapshot.mach)} macl=${hexAddr(snapshot.macl)}`);
    lines.push(`t=${snapshot.t} q=${snapshot.q} m=${snapshot.m} cycles=${snapshot.cycles} instructions=${snapshot.instructions}`);
    return lines.join("\n");
  }
  dumpMemory(address, length = 256) {
    const lines = [];
    for (let offset = 0; offset < length; offset += 16) {
      const rowAddress = (address + offset) >>> 0;
      const bytes = [];
      let ascii = "";
      for (let i = 0; i < 16 && offset + i < length; i++) {
        const value = this.system.bus.read8(rowAddress + i);
        bytes.push(hex(value, 2));
        ascii += value >= 32 && value < 127 ? String.fromCharCode(value) : ".";
      }
      lines.push(`${hex(rowAddress)}: ${bytes.join(" ").padEnd(47)}  ${ascii}`);
    }
    return lines.join("\n");
  }
  evaluateRegister(expression, cpuName = "master") {
    const cpu = cpuName === "slave" ? this.system.cpu.slave : this.system.cpu.master;
    const text = expression.trim().toLowerCase();
    const regMatch = text.match(/^r(1[0-5]|[0-9])$/);
    if (regMatch) return cpu.regs[Number(regMatch[1])] >>> 0;
    const named = {
      pc: cpu.pc,
      pr: cpu.pr,
      sr: cpu.sr,
      gbr: cpu.gbr,
      vbr: cpu.vbr,
      mach: cpu.mach,
      macl: cpu.macl,
      sp: cpu.regs[15],
    };
    if (Object.hasOwn(named, text)) return named[text] >>> 0;
    throw new RangeError(`unknown register expression ${expression}`);
  }
}
export class Saturn {
  constructor(options = {}) {
    this.width = options.width ?? 320;
    this.height = options.height ?? 224;
    this.bus = new MemoryBus();
    this.interrupts = new InterruptController();
    this.vdp1 = new VDP1({ width: this.width, height: this.height });
    this.vdp2 = new VDP2({ width: this.width, height: this.height });
    this.scsp = new SCSP({ sampleRate: options.sampleRate ?? 44100 });
    this.cd = new CDBlock();
    this.pads = [new Pad(0), new Pad(1)];
    this.frt = new Timer("frt", 16);
    this.wdt = new Timer("wdt", 8);
    this.scuTimer0 = new Timer("scu0", 16);
    this.scuTimer1 = new Timer("scu1", 16);
    this.dma = new DmaController(this.bus, 3);
    this.cpu = new DualSH2(this.bus, this.interrupts);
    this.debugger = new SaturnDebugger(this);
    this.frameCount = 0;
    this.totalCycles = 0;
    this.smpcRegisters = new Uint8Array(128);
    this.scuRegisters = new Uint32Array(64);
    this.slaveControl = 0;
    this.setupMemoryMap(options);
    this.setupInterrupts();
    this.vdp1.paletteProvider = (index) => this.vdp2.getPalette(index);
  }
  setupMemoryMap(options) {
    const biosSize = options.biosSize ?? 512 * 1024;
    this.bus.createRegion("bios", ADDR.bios, biosSize, { readOnly: false });
    this.bus.createRegion("smpc", ADDR.smpc, 0x1000, {
      onRead: (offset, size) => this.readSmpc(offset, size),
      onWrite: (offset, value, size) => this.writeSmpc(offset, value, size),
    });
    this.bus.createRegion("workRamLow", ADDR.workRamLow, 1024 * 1024);
    this.bus.createRegion("cartridge", ADDR.cartridge, options.cartridgeSize ?? 4 * 1024 * 1024);
    this.bus.createRegion("cdBlock", ADDR.cdBlock, 0x1000, {
      onRead: (offset) => this.cd.readRegister(offset),
      onWrite: (offset, value) => {
        this.cd.writeRegister(offset, value);
        return true;
      },
    });
    this.bus.createRegion("scspRam", ADDR.scspRam, 512 * 1024, { data: this.scsp.sampleRam });
    this.bus.region("scspRam").data = this.scsp.sampleRam;
    this.bus.createRegion("scspRegs", ADDR.scspRegs, 0x1000, {
      onRead: (offset) => this.scsp.readRegister(offset),
      onWrite: (offset, value) => {
        this.scsp.writeRegister(offset, value);
        return true;
      },
    });
    this.bus.createRegion("vdp1Vram", ADDR.vdp1Vram, 512 * 1024, { data: this.vdp1.vram });
    this.bus.region("vdp1Vram").data = this.vdp1.vram;
    this.bus.createRegion("vdp1Fb", ADDR.vdp1Fb, 256 * 1024, {
      onRead: (offset, size) => this.readFramebuffer(offset, size),
      onWrite: (offset, value, size) => this.writeFramebuffer(offset, value, size),
    });
    this.bus.createRegion("vdp1Regs", ADDR.vdp1Regs, 0x100, {
      onRead: (offset) => this.vdp1.readRegister(offset),
      onWrite: (offset, value) => {
        this.vdp1.writeRegister(offset, value);
        return true;
      },
    });
    this.bus.createRegion("vdp2Vram", ADDR.vdp2Vram, 512 * 1024, { data: this.vdp2.vram });
    this.bus.region("vdp2Vram").data = this.vdp2.vram;
    this.bus.createRegion("vdp2Cram", ADDR.vdp2Cram, 4 * 1024, { data: this.vdp2.cram });
    this.bus.region("vdp2Cram").data = this.vdp2.cram;
    this.bus.createRegion("vdp2Regs", ADDR.vdp2Regs, 0x200, {
      onRead: (offset) => this.vdp2.readRegister(offset),
      onWrite: (offset, value) => {
        this.vdp2.writeRegister(offset, value);
        return true;
      },
    });
    this.bus.createRegion("scuRegs", ADDR.scuRegs, 0x100, {
      onRead: (offset) => this.readScu(offset),
      onWrite: (offset, value) => this.writeScu(offset, value),
    });
    this.bus.createRegion("workRamHigh", ADDR.workRamHigh, 1024 * 1024);
  }
  setupInterrupts() {
    this.vdp1.onDrawEnd = () => {
      this.interrupts.raise(IRQ.spriteDrawEnd.vector, IRQ.spriteDrawEnd.level, IRQ.spriteDrawEnd.source);
    };
    this.cd.onInterrupt = () => {
      this.interrupts.raise(IRQ.cdBlock.vector, IRQ.cdBlock.level, IRQ.cdBlock.source);
    };
    this.scsp.onTimerOverflow = () => {
      this.interrupts.raise(IRQ.soundRequest.vector, IRQ.soundRequest.level, IRQ.soundRequest.source);
    };
    this.frt.onCompareA = () => {
      this.interrupts.raise(IRQ.frt.vector, IRQ.frt.level, IRQ.frt.source);
    };
    this.wdt.onOverflow = () => {
      this.interrupts.raise(IRQ.wdt.vector, IRQ.wdt.level, IRQ.wdt.source);
    };
    this.scuTimer0.onCompareA = () => {
      this.interrupts.raise(IRQ.timer0.vector, IRQ.timer0.level, IRQ.timer0.source);
    };
    this.scuTimer1.onCompareA = () => {
      this.interrupts.raise(IRQ.timer1.vector, IRQ.timer1.level, IRQ.timer1.source);
    };
    for (const channel of this.dma.channels) {
      channel.onComplete = () => {
        this.interrupts.raise(IRQ.dmaEnd.vector, IRQ.dmaEnd.level, IRQ.dmaEnd.source);
      };
    }
  }
  readFramebuffer(offset, size) {
    const index = (offset >>> 1) % this.vdp1.framebuffer.length;
    if (size === 1) {
      const word = this.vdp1.framebuffer[index];
      return offset & 1 ? word & 0xff : word >>> 8;
    }
    if (size === 2) return this.vdp1.framebuffer[index];
    const next = this.vdp1.framebuffer[(index + 1) % this.vdp1.framebuffer.length];
    return ((this.vdp1.framebuffer[index] << 16) | next) >>> 0;
  }
  writeFramebuffer(offset, value, size) {
    const index = (offset >>> 1) % this.vdp1.framebuffer.length;
    if (size === 1) {
      const word = this.vdp1.framebuffer[index];
      this.vdp1.framebuffer[index] = offset & 1 ? (word & 0xff00) | (value & 0xff) : (word & 0x00ff) | ((value & 0xff) << 8);
      this.vdp1.priorityBuffer[index] = 1;
      return true;
    }
    if (size === 2) {
      this.vdp1.framebuffer[index] = value & 0x7fff;
      this.vdp1.priorityBuffer[index] = 1;
      return true;
    }
    this.vdp1.framebuffer[index] = (value >>> 16) & 0x7fff;
    this.vdp1.framebuffer[(index + 1) % this.vdp1.framebuffer.length] = value & 0x7fff;
    this.vdp1.priorityBuffer[index] = 1;
    return true;
  }
  readSmpc(offset, size) {
    if (offset >= 0x40 && offset < 0x50) {
      const port = offset >= 0x48 ? 1 : 0;
      const index = offset - (port ? 0x48 : 0x40);
      return this.pads[port].readByte(index);
    }
    if (offset === 0x00) return this.slaveControl;
    if (offset === 0x01) return this.cpu.slaveEnabled ? 1 : 0;
    return this.smpcRegisters[offset & 0x7f];
  }
  writeSmpc(offset, value, size) {
    this.smpcRegisters[offset & 0x7f] = value & 0xff;
    if (offset === 0x00) {
      this.slaveControl = value & 0xff;
      if (value & 1) this.cpu.enableSlave();
      else this.cpu.disableSlave();
    }
    if (offset === 0x02 && (value & 1)) {
      this.reset(this.cpu.master.pc, this.cpu.master.regs[15]);
    }
    return true;
  }
  readScu(offset) {
    if (offset < 0x30) return this.dma.readRegister(offset);
    if (offset >= 0x40 && offset < 0x50) return this.scuTimer0.readRegister(offset - 0x40);
    if (offset >= 0x50 && offset < 0x60) return this.scuTimer1.readRegister(offset - 0x50);
    if (offset === 0x60) return this.interrupts.mask;
    if (offset === 0x64) return this.interrupts.list().length;
    return this.scuRegisters[(offset >>> 2) & 63] ?? 0;
  }
  writeScu(offset, value) {
    if (offset < 0x30) {
      this.dma.writeRegister(offset, value);
      return true;
    }
    if (offset >= 0x40 && offset < 0x50) {
      this.scuTimer0.writeRegister(offset - 0x40, value);
      return true;
    }
    if (offset >= 0x50 && offset < 0x60) {
      this.scuTimer1.writeRegister(offset - 0x50, value);
      return true;
    }
    if (offset === 0x60) {
      this.interrupts.setMask(value);
      return true;
    }
    this.scuRegisters[(offset >>> 2) & 63] = value >>> 0;
    return true;
  }
  loadBios(bytes) {
    return this.bus.region("bios").load(0, bytes);
  }
  loadCartridge(bytes) {
    return this.bus.region("cartridge").load(0, bytes);
  }
  loadProgram(bytes, address = ADDR.workRamHigh) {
    return this.bus.load(address, bytes);
  }
  assembleAndLoad(source, address = ADDR.workRamHigh) {
    const result = assemble(source, address);
    this.loadProgram(result.bytes, address);
    return result;
  }
  reset(pc = ADDR.workRamHigh, sp = ADDR.workRamHigh + 0x80000) {
    this.interrupts.reset();
    this.cpu.slaveEnabled = false;
    this.cpu.reset(pc, sp, pc, sp - 0x10000);
    this.cpu.master.sr &= ~0x10000000;
    this.cpu.master.sr = this.cpu.master.sr >>> 0;
    this.vdp1.clear(0);
    this.vdp1.displayFramebuffer.fill(0);
    this.vdp1.displayPriority.fill(0);
    this.frameCount = 0;
    this.totalCycles = 0;
    this.setupInterrupts();
  }
  enableSlave(pc, sp) {
    this.cpu.enableSlave(pc, sp);
    this.cpu.slave.sr &= ~0x10000000;
    this.cpu.slave.sr = this.cpu.slave.sr >>> 0;
  }
  setPadButtons(port, mask) {
    return this.pads[port].setButtons(mask);
  }
  pressPad(port, name) {
    return this.pads[port].press(name);
  }
  releasePad(port, name) {
    return this.pads[port].release(name);
  }
  runFrame(options = {}) {
    const cyclesPerScanline = Math.floor(CYCLES_PER_FRAME / SCANLINES);
    let executedCycles = 0;
    for (let line = 0; line < SCANLINES; line++) {
      this.vdp2.scanline = line;
      this.vdp2.hblank = line >= this.height;
      if (line === this.height) {
        this.vdp2.vblank = true;
        this.vdp1.swapBuffers();
        this.interrupts.raise(IRQ.vblankIn.vector, IRQ.vblankIn.level, IRQ.vblankIn.source);
      }
      if (line === 0) {
        this.vdp2.vblank = false;
        this.interrupts.raise(IRQ.vblankOut.vector, IRQ.vblankOut.level, IRQ.vblankOut.source);
      }
      const result = this.cpu.runCycles(cyclesPerScanline);
      executedCycles += result.cycles;
      this.dma.tick(256);
      this.frt.tick(cyclesPerScanline);
      this.wdt.tick(cyclesPerScanline);
      this.scuTimer0.tick(cyclesPerScanline);
      this.scuTimer1.tick(cyclesPerScanline);
      if (line < this.height && options.renderScanlines) {
        this.vdp2.renderScanline(line, this.vdp1);
      }
    }
    this.cd.tick(1);
    const frame = this.vdp2.render(this.vdp1);
    this.frameCount++;
    this.totalCycles += executedCycles;
    return { frame, frameCount: this.frameCount, cycles: executedCycles };
  }
  runFrames(count, options = {}) {
    let result = null;
    for (let i = 0; i < count; i++) result = this.runFrame(options);
    return result;
  }
  renderAudio(frames = 735) {
    const cdSamples = this.cd.getAudioSamples(frames);
    return this.scsp.render(frames, cdSamples);
  }
  step() {
    const result = this.cpu.stepBoth();
    this.dma.tick(16);
    this.frt.tick(1);
    this.wdt.tick(1);
    return result;
  }
  serializeState() {
    const memory = {};
    for (const region of this.bus.regions) {
      if (region.onRead || region.onWrite) continue;
      memory[region.name] = bytesToBase64(region.data);
    }
    const state = {
      format: "templeos-paw-saturn-savestate",
      version: 1,
      width: this.width,
      height: this.height,
      frameCount: this.frameCount,
      totalCycles: this.totalCycles,
      cpu: this.cpu.serialize(),
      interrupts: this.interrupts.serialize(),
      vdp1: this.vdp1.serialize(),
      vdp2: this.vdp2.serialize(),
      scsp: this.scsp.serialize(),
      cd: this.cd.serialize(),
      dma: this.dma.serialize(),
      frt: this.frt.serialize(),
      wdt: this.wdt.serialize(),
      scuTimer0: this.scuTimer0.serialize(),
      scuTimer1: this.scuTimer1.serialize(),
      pads: this.pads.map((pad) => pad.serialize()),
      memory,
      slaveControl: this.slaveControl,
    };
    state.checksum = checksumObject({ ...state, checksum: undefined });
    return state;
  }
  saveState() {
    return JSON.stringify(this.serializeState());
  }
  saveStateBytes() {
    return new TextEncoder().encode(this.saveState());
  }
  loadState(serialized, options = {}) {
    const state = typeof serialized === "string"
      ? JSON.parse(serialized)
      : serialized instanceof Uint8Array
        ? JSON.parse(new TextDecoder().decode(serialized))
        : serialized;
    if (state.format !== "templeos-paw-saturn-savestate") {
      throw new Error("invalid savestate format");
    }
    if (state.version !== 1) throw new Error(`unsupported savestate version ${state.version}`);
    if (!options.skipChecksum) {
      const expected = state.checksum;
      const actual = checksumObject({ ...state, checksum: undefined });
      if (expected !== actual) throw new Error("savestate checksum mismatch");
    }
    if (state.width !== this.width || state.height !== this.height) {
      this.width = state.width;
      this.height = state.height;
      this.vdp1.resize(state.width, state.height);
      this.vdp2.resize(state.width, state.height);
    }
    for (const [name, encoded] of Object.entries(state.memory ?? {})) {
      const region = this.bus.regionByName.get(name);
      if (!region) continue;
      region.restore(base64ToBytes(encoded));
    }
    this.syncSharedMemory();
    this.cpu.deserialize(state.cpu);
    this.interrupts.deserialize(state.interrupts);
    this.vdp1.deserialize(state.vdp1);
    this.vdp2.deserialize(state.vdp2);
    this.scsp.deserialize(state.scsp);
    this.cd.deserialize(state.cd, options.discImage ?? null);
    this.dma.deserialize(state.dma);
    this.frt.deserialize(state.frt);
    this.wdt.deserialize(state.wdt);
    this.scuTimer0.deserialize(state.scuTimer0);
    this.scuTimer1.deserialize(state.scuTimer1);
    state.pads.forEach((padState, i) => this.pads[i].deserialize(padState));
    this.frameCount = state.frameCount;
    this.totalCycles = state.totalCycles;
    this.slaveControl = state.slaveControl ?? 0;
    this.setupInterrupts();
    return true;
  }
  syncSharedMemory() {
    this.vdp1.vram = this.bus.region("vdp1Vram").data;
    this.vdp2.vram = this.bus.region("vdp2Vram").data;
    this.vdp2.cram = this.bus.region("vdp2Cram").data;
    this.scsp.sampleRam = this.bus.region("scspRam").data;
    for (const voice of this.scsp.voices) voice.sampleRam = this.scsp.sampleRam;
    this.vdp1.paletteProvider = (index) => this.vdp2.getPalette(index);
  }
  stateHash() {
    return crc32(this.saveStateBytes());
  }
  describe() {
    return {
      frameCount: this.frameCount,
      totalCycles: this.totalCycles,
      masterPc: this.cpu.master.pc,
      slavePc: this.cpu.slave.pc,
      slaveEnabled: this.cpu.slaveEnabled,
      activeVoices: this.scsp.activeVoiceCount(),
      cdStatus: this.cd.status,
      memory: this.bus.describe(),
      interrupts: this.interrupts.list(),
    };
  }
}
export function createSaturn(options = {}) {
  return new Saturn(options);
}
