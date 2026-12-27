// Debugger: breakpoints, read/write watchpoints, single-step, step-over,
// execution trace ring buffer, disassembly and memory/register inspection.

import { disassembleOne, disassembleRange, formatDisassembly } from './disassembler.mjs';
import { hex, hexAddr } from './util.mjs';

export class Debugger {
  constructor(machine, options = {}) {
    this.machine = machine;
    this.breakpoints = new Set(options.breakpoints ?? []);
    this.readWatchpoints = new Set();
    this.writeWatchpoints = new Set();
    this.watchHits = [];
    this.traceEnabled = options.trace ?? false;
    this.traceCapacity = options.traceCapacity ?? 1024;
    this.trace = [];
    this.watches = [];
    this.lastStopReason = null;
    this.installHooks();
  }

  installHooks() {
    const bus = this.machine.bus;
    this.previousOnRead = bus.onRead;
    this.previousOnWrite = bus.onWrite;
    bus.onRead = (address, value) => {
      if (this.previousOnRead) this.previousOnRead(address, value);
      if (this.readWatchpoints.has(address)) {
        this.watchHits.push({
          type: 'read',
          address,
          value,
          pc: this.machine.cpu.pc,
        });
      }
    };
    bus.onWrite = (address, value) => {
      if (this.previousOnWrite) this.previousOnWrite(address, value);
      if (this.writeWatchpoints.has(address)) {
        this.watchHits.push({
          type: 'write',
          address,
          value,
          pc: this.machine.cpu.pc,
        });
      }
    };
  }

  detach() {
    this.machine.bus.onRead = this.previousOnRead;
    this.machine.bus.onWrite = this.previousOnWrite;
  }

  addBreakpoint(address) {
    this.breakpoints.add(address & 0xffff);
    return this;
  }

  removeBreakpoint(address) {
    this.breakpoints.delete(address & 0xffff);
    return this;
  }

  clearBreakpoints() {
    this.breakpoints.clear();
    return this;
  }

  addWatchpoint(address, type = 'write') {
    if (type === 'read' || type === 'both') {
      this.readWatchpoints.add(address & 0xffff);
    }
    if (type === 'write' || type === 'both') {
      this.writeWatchpoints.add(address & 0xffff);
    }
    return this;
  }

  removeWatchpoint(address) {
    this.readWatchpoints.delete(address & 0xffff);
    this.writeWatchpoints.delete(address & 0xffff);
    return this;
  }

  clearWatchpoints() {
    this.readWatchpoints.clear();
    this.writeWatchpoints.clear();
    this.watchHits.length = 0;
    return this;
  }

  addWatch(name, address, size = 1) {
    this.watches.push({ name, address: address & 0xffff, size });
    return this;
  }

  evaluateWatches() {
    return this.watches.map((watch) => {
      let value = 0;
      for (let i = watch.size - 1; i >= 0; i -= 1) {
        value =
          (value << 8) |
          this.machine.peekMemory((watch.address + i) & 0xffff);
      }
      return { ...watch, value };
    });
  }

  currentInstruction() {
    return disassembleOne(
      (address) => this.machine.peekMemory(address),
      this.machine.cpu.pc,
    );
  }

  disassembleAt(address, count = 8) {
    return disassembleRange(
      (addr) => this.machine.peekMemory(addr),
      address,
      count,
    );
  }

  disassemblyText(address = this.machine.cpu.pc, count = 8) {
    return this.disassembleAt(address, count)
      .map((decoded) => formatDisassembly(decoded))
      .join('\n');
  }

  recordTrace(decoded) {
    if (!this.traceEnabled) return;
    const cpu = this.machine.cpu;
    this.trace.push({
      pc: decoded.pc,
      text: decoded.text,
      a: cpu.a,
      f: cpu.f,
      bc: cpu.bc,
      de: cpu.de,
      hl: cpu.hl,
      sp: cpu.sp,
      cycles: this.machine.totalCycles,
    });
    if (this.trace.length > this.traceCapacity) {
      this.trace.splice(0, this.trace.length - this.traceCapacity);
    }
  }

  step() {
    const decoded = this.currentInstruction();
    this.recordTrace(decoded);
    this.watchHits.length = 0;
    const cycles = this.machine.step();
    return {
      reason: this.machine.cpu.breakRequested ? 'brk' : 'step',
      pc: this.machine.cpu.pc,
      cycles,
      instruction: decoded,
      watchHits: [...this.watchHits],
    };
  }

  stepOver(maxInstructions = 100000) {
    const decoded = this.currentInstruction();
    const isCall =
      decoded.kind === 'call' ||
      decoded.kind === 'call-cc' ||
      decoded.kind === 'rst' ||
      decoded.kind === 'trap';
    if (!isCall) return this.step();
    const returnAddress = (decoded.pc + decoded.length) & 0xffff;
    let instructions = 0;
    let cycles = 0;
    // Execute the call itself first so the return breakpoint is not
    // mistaken for the current position.
    cycles += this.step().cycles;
    instructions += 1;
    while (
      this.machine.cpu.pc !== returnAddress &&
      instructions < maxInstructions
    ) {
      if (this.breakpoints.has(this.machine.cpu.pc)) {
        return {
          reason: 'breakpoint',
          pc: this.machine.cpu.pc,
          cycles,
          instructions,
        };
      }
      const result = this.step();
      cycles += result.cycles;
      instructions += 1;
      if (result.cycles === 0) break;
    }
    return {
      reason: this.machine.cpu.pc === returnAddress ? 'step-over' : 'limit',
      pc: this.machine.cpu.pc,
      cycles,
      instructions,
    };
  }

  run(maxInstructions = 100000) {
    let instructions = 0;
    let cycles = 0;
    while (instructions < maxInstructions) {
      const pc = this.machine.cpu.pc;
      if (instructions > 0 && this.breakpoints.has(pc)) {
        this.lastStopReason = 'breakpoint';
        return {
          reason: 'breakpoint',
          pc,
          cycles,
          instructions,
          watchHits: [...this.watchHits],
        };
      }
      const result = this.step();
      cycles += result.cycles;
      instructions += 1;
      if (result.watchHits.length > 0) {
        this.lastStopReason = 'watchpoint';
        return {
          reason: 'watchpoint',
          pc: this.machine.cpu.pc,
          cycles,
          instructions,
          watchHits: result.watchHits,
        };
      }
      if (this.machine.cpu.breakRequested) {
        this.machine.cpu.breakRequested = false;
        this.lastStopReason = 'brk';
        return {
          reason: 'brk',
          pc: this.machine.cpu.pc,
          cycles,
          instructions,
          watchHits: [],
        };
      }
      if (result.cycles === 0) {
        this.lastStopReason = 'stopped';
        return {
          reason: 'stopped',
          pc: this.machine.cpu.pc,
          cycles,
          instructions,
          watchHits: [],
        };
      }
    }
    this.lastStopReason = 'limit';
    return {
      reason: 'limit',
      pc: this.machine.cpu.pc,
      cycles,
      instructions,
      watchHits: [],
    };
  }

  runTo(address, maxInstructions = 100000) {
    const target = address & 0xffff;
    const hadBreakpoint = this.breakpoints.has(target);
    this.addBreakpoint(target);
    const result = this.run(maxInstructions);
    if (!hadBreakpoint) this.removeBreakpoint(target);
    return result;
  }

  registers() {
    return this.machine.cpu.registers();
  }

  setRegister(name, value) {
    const cpu = this.machine.cpu;
    const key = String(name).toLowerCase();
    if (['a', 'f', 'b', 'c', 'd', 'e', 'h', 'l'].includes(key)) {
      cpu[key] = key === 'f' ? value & 0xf0 : value & 0xff;
    } else if (['af', 'bc', 'de', 'hl'].includes(key)) {
      cpu[key] = value & 0xffff;
    } else if (key === 'sp' || key === 'pc') {
      cpu[key] = value & 0xffff;
    } else {
      throw new RangeError(`unknown register ${name}`);
    }
  }

  peek(address) {
    return this.machine.peekMemory(address);
  }

  poke(address, value) {
    this.machine.bus.writeRaw(address & 0xffff, value & 0xff);
  }

  memoryDump(start, length = 64, bytesPerRow = 16) {
    const rows = [];
    for (let offset = 0; offset < length; offset += bytesPerRow) {
      const address = (start + offset) & 0xffff;
      const bytes = [];
      for (let i = 0; i < bytesPerRow && offset + i < length; i += 1) {
        bytes.push(this.machine.peekMemory((address + i) & 0xffff));
      }
      const hexPart = bytes.map((byte) => hex(byte, 2)).join(' ');
      const asciiPart = bytes
        .map((byte) =>
          byte >= 0x20 && byte < 0x7f ? String.fromCharCode(byte) : '.',
        )
        .join('');
      rows.push(`${hexAddr(address)}: ${hexPart.padEnd(bytesPerRow * 3 - 1)}  ${asciiPart}`);
    }
    return rows.join('\n');
  }

  stackDump(depth = 8) {
    const values = [];
    for (let i = 0; i < depth; i += 1) {
      const address = (this.machine.cpu.sp + i * 2) & 0xffff;
      const value =
        this.machine.peekMemory(address) |
        (this.machine.peekMemory((address + 1) & 0xffff) << 8);
      values.push({ address, value });
    }
    return values;
  }

  snapshot() {
    return {
      registers: this.registers(),
      instruction: this.currentInstruction().text,
      watches: this.evaluateWatches(),
      summary: this.machine.stateSummary(),
    };
  }
}

export function createDebugger(machine, options = {}) {
  return new Debugger(machine, options);
}
