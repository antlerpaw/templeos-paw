import { HH2Error, hex, hexWord } from "./constants.mjs";
import {
  disassembleMemory,
  disassembleOne,
  formatDisassembly,
  hexDump,
  isCallInstruction,
  isReturnInstruction,
  traceLine,
} from "./disassembler.mjs";
export class Debugger {
  constructor(machine) {
    this.machine = machine;
    this.breakpoints = new Map();
    this.watchpoints = new Map();
    this.nextBreakpointId = 1;
    this.nextWatchpointId = 1;
    this.trace = [];
    this.traceCapacity = 10000;
    this.tracing = false;
    this.lastStopReason = null;
    this.opcodeCounts = new Uint32Array(512);
    this.pcHeat = new Map();
    this.profiling = false;
    this.removeReadHook = machine.bus.addReadHook((address, value) => {
      this.checkWatchpoint("read", address, value, value);
    });
    this.removeWriteHook = machine.bus.addWriteHook((address, value, oldValue) => {
      this.checkWatchpoint("write", address, value, oldValue);
    });
    this.pendingWatchpointHit = null;
  }
  detach() {
    this.removeReadHook();
    this.removeWriteHook();
  }
  addBreakpoint(address, options = {}) {
    const id = this.nextBreakpointId;
    this.nextBreakpointId += 1;
    this.breakpoints.set(id, {
      id,
      address: address & 0xffff,
      condition: options.condition ?? null,
      enabled: options.enabled !== false,
      hitCount: 0,
      ignoreCount: options.ignoreCount ?? 0,
      label: options.label ?? "",
      temporary: Boolean(options.temporary),
    });
    return id;
  }
  removeBreakpoint(id) {
    return this.breakpoints.delete(id);
  }
  clearBreakpoints() {
    this.breakpoints.clear();
  }
  setBreakpointEnabled(id, enabled) {
    const breakpoint = this.breakpoints.get(id);
    if (!breakpoint) throw new HH2Error(`no breakpoint ${id}`, "NO_BREAKPOINT");
    breakpoint.enabled = Boolean(enabled);
  }
  listBreakpoints() {
    return [...this.breakpoints.values()].map((bp) => ({ ...bp, condition: bp.condition ? "fn" : null }));
  }
  addWatchpoint(address, options = {}) {
    const id = this.nextWatchpointId;
    this.nextWatchpointId += 1;
    this.watchpoints.set(id, {
      id,
      address: address & 0xffff,
      endAddress: (options.endAddress ?? address) & 0xffff,
      onRead: options.onRead !== false && options.kind !== "write",
      onWrite: options.onWrite !== false && options.kind !== "read",
      enabled: true,
      hitCount: 0,
      label: options.label ?? "",
    });
    return id;
  }
  removeWatchpoint(id) {
    return this.watchpoints.delete(id);
  }
  clearWatchpoints() {
    this.watchpoints.clear();
  }
  listWatchpoints() {
    return [...this.watchpoints.values()].map((wp) => ({ ...wp }));
  }
  checkWatchpoint(kind, address, value, oldValue) {
    if (this.pendingWatchpointHit) return;
    for (const watchpoint of this.watchpoints.values()) {
      if (!watchpoint.enabled) continue;
      if (address < watchpoint.address || address > watchpoint.endAddress) continue;
      if (kind === "read" && !watchpoint.onRead) continue;
      if (kind === "write" && !watchpoint.onWrite) continue;
      watchpoint.hitCount += 1;
      this.pendingWatchpointHit = {
        type: "watchpoint",
        watchpointId: watchpoint.id,
        kind,
        address,
        value,
        oldValue,
        pc: this.machine.cpu.pc,
      };
      return;
    }
  }
  breakpointAt(pc) {
    for (const breakpoint of this.breakpoints.values()) {
      if (!breakpoint.enabled || breakpoint.address !== pc) continue;
      if (breakpoint.condition && !breakpoint.condition(this.machine)) continue;
      if (breakpoint.ignoreCount > 0) {
        breakpoint.ignoreCount -= 1;
        continue;
      }
      return breakpoint;
    }
    return null;
  }
  recordTrace() {
    if (!this.tracing && !this.profiling) return;
    const cpu = this.machine.cpu;
    if (this.profiling) {
      const opcode = this.machine.bus.readRaw(cpu.pc);
      if (opcode === 0xcb) {
        const second = this.machine.bus.readRaw((cpu.pc + 1) & 0xffff);
        this.opcodeCounts[256 + second] += 1;
      } else {
        this.opcodeCounts[opcode] += 1;
      }
      this.pcHeat.set(cpu.pc, (this.pcHeat.get(cpu.pc) ?? 0) + 1);
    }
    if (this.tracing) {
      this.trace.push(traceLine(cpu, this.machine.bus));
      if (this.trace.length > this.traceCapacity) this.trace.shift();
    }
  }
  step() {
    this.pendingWatchpointHit = null;
    this.recordTrace();
    const cycles = this.machine.stepInstruction();
    if (this.pendingWatchpointHit) {
      this.lastStopReason = this.pendingWatchpointHit;
    }
    return cycles;
  }
  run(maxInstructions = 100000) {
    let executed = 0;
    while (executed < maxInstructions) {
      const breakpoint = this.breakpointAt(this.machine.cpu.pc);
      if (breakpoint && executed > 0) {
        breakpoint.hitCount += 1;
        this.lastStopReason = {
          type: "breakpoint",
          breakpointId: breakpoint.id,
          address: breakpoint.address,
          pc: this.machine.cpu.pc,
        };
        if (breakpoint.temporary) this.breakpoints.delete(breakpoint.id);
        return { reason: "breakpoint", executed, breakpoint };
      }
      if (breakpoint && executed === 0) {
        this.step();
        executed += 1;
        continue;
      }
      this.step();
      executed += 1;
      if (this.pendingWatchpointHit) {
        const hit = this.pendingWatchpointHit;
        this.pendingWatchpointHit = null;
        return { reason: "watchpoint", executed, hit };
      }
    }
    this.lastStopReason = { type: "limit", executed };
    return { reason: "limit", executed };
  }
  runUntilAddress(address, maxInstructions = 1000000) {
    const id = this.addBreakpoint(address, { temporary: true });
    try {
      return this.run(maxInstructions);
    } finally {
      this.breakpoints.delete(id);
    }
  }
  stepOver(maxInstructions = 100000) {
    const instruction = disassembleOne(
      (addr) => this.machine.bus.readRaw(addr),
      this.machine.cpu.pc,
    );
    if (!isCallInstruction(instruction)) {
      this.step();
      return { reason: "step", executed: 1 };
    }
    const returnAddress = (instruction.address + instruction.length) & 0xffff;
    return this.runUntilAddress(returnAddress, maxInstructions);
  }
  stepOut(maxInstructions = 1000000) {
    let depth = 1;
    let executed = 0;
    while (executed < maxInstructions) {
      const instruction = disassembleOne(
        (addr) => this.machine.bus.readRaw(addr),
        this.machine.cpu.pc,
      );
      if (isCallInstruction(instruction)) depth += 1;
      if (isReturnInstruction(instruction)) {
        depth -= 1;
        this.step();
        executed += 1;
        if (depth <= 0) return { reason: "step-out", executed };
        continue;
      }
      this.step();
      executed += 1;
    }
    return { reason: "limit", executed };
  }
  continueUntilFrameEnd(maxInstructions = 1000000) {
    const startFrame = this.machine.video.frameCount;
    let executed = 0;
    while (executed < maxInstructions && this.machine.video.frameCount === startFrame) {
      const breakpoint = this.breakpointAt(this.machine.cpu.pc);
      if (breakpoint && executed > 0) {
        return { reason: "breakpoint", executed, breakpoint };
      }
      this.step();
      executed += 1;
    }
    return { reason: "frame", executed };
  }
  disassembleAround(address = this.machine.cpu.pc, before = 4, count = 16) {
    let start = address & 0xffff;
    for (let i = 0; i < before; i += 1) {
      let candidate = (start - 3) & 0xffff;
      let found = null;
      for (let back = 3; back >= 1; back -= 1) {
        const probe = (start - back) & 0xffff;
        const instruction = disassembleOne((addr) => this.machine.bus.readRaw(addr), probe);
        if ((probe + instruction.length) & 0xffff === start) {
          found = probe;
          break;
        }
      }
      if (found === null) break;
      start = found;
      candidate = start;
      void candidate;
    }
    const instructions = disassembleMemory(this.machine.bus, start, count + before);
    return formatDisassembly(instructions, { showCycles: true });
  }
  dumpMemory(address, length = 256) {
    const bytes = this.machine.bus.readBlock(address, length);
    return hexDump(bytes, address);
  }
  dumpStack(depth = 16) {
    const lines = [];
    const sp = this.machine.cpu.sp;
    for (let i = 0; i < depth; i += 1) {
      const address = (sp + i * 2) & 0xffff;
      const value = this.machine.bus.readRaw(address)
        | (this.machine.bus.readRaw((address + 1) & 0xffff) << 8);
      lines.push(`SP+${(i * 2).toString().padStart(2, "0")}  $${hex(address, 4)}  ${hexWord(value)}`);
    }
    return lines.join("\n");
  }
  evaluateExpression(text) {
    const cpu = this.machine.cpu;
    const registers = {
      A: cpu.a, B: cpu.b, C: cpu.c, D: cpu.d, E: cpu.e, H: cpu.h, L: cpu.l,
      AF: cpu.af, BC: cpu.bc, DE: cpu.de, HL: cpu.hl, SP: cpu.sp, PC: cpu.pc,
      F: cpu.f,
    };
    let expression = String(text).trim();
    expression = expression.replace(/\[([^\]]+)\]/g, (match, inner) => {
      const address = this.evaluateExpression(inner) & 0xffff;
      return String(this.machine.bus.readRaw(address));
    });
    expression = expression.replace(/\$([0-9a-fA-F]+)/g, (match, digits) => String(parseInt(digits, 16)));
    expression = expression.replace(/\b(AF|BC|DE|HL|SP|PC|A|B|C|D|E|H|L|F)\b/g, (name) => {
      return String(registers[name]);
    });
    if (!/^[0-9+\-*/%()<>&|^~! ]+$/.test(expression)) {
      throw new HH2Error(`unsupported debugger expression "${text}"`, "BAD_EXPRESSION");
    }
    const value = Function(`"use strict"; return (${expression});`)();
    if (typeof value !== "number" || Number.isNaN(value)) {
      throw new HH2Error(`expression "${text}" did not produce a number`, "BAD_EXPRESSION");
    }
    return Math.trunc(value);
  }
  setRegister(name, value) {
    const cpu = this.machine.cpu;
    const upper = String(name).toUpperCase();
    const byte = value & 0xff;
    const word = value & 0xffff;
    switch (upper) {
      case "A": cpu.a = byte; break;
      case "B": cpu.b = byte; break;
      case "C": cpu.c = byte; break;
      case "D": cpu.d = byte; break;
      case "E": cpu.e = byte; break;
      case "H": cpu.h = byte; break;
      case "L": cpu.l = byte; break;
      case "F": cpu.f = byte & 0xf0; break;
      case "AF": cpu.af = word; break;
      case "BC": cpu.bc = word; break;
      case "DE": cpu.de = word; break;
      case "HL": cpu.hl = word; break;
      case "SP": cpu.sp = word; break;
      case "PC": cpu.pc = word; break;
      default: throw new HH2Error(`unknown register ${name}`, "BAD_REGISTER");
    }
  }
  profileReport(topCount = 10) {
    const opcodeEntries = [];
    for (let i = 0; i < 512; i += 1) {
      if (this.opcodeCounts[i] > 0) {
        opcodeEntries.push({
          opcode: i < 256 ? hex(i) : `CB ${hex(i - 256)}`,
          count: this.opcodeCounts[i],
        });
      }
    }
    opcodeEntries.sort((a, b) => b.count - a.count);
    const pcEntries = [...this.pcHeat.entries()]
      .map(([address, count]) => ({ address, count }))
      .sort((a, b) => b.count - a.count);
    return {
      totalInstructions: opcodeEntries.reduce((sum, entry) => sum + entry.count, 0),
      topOpcodes: opcodeEntries.slice(0, topCount),
      topPcs: pcEntries.slice(0, topCount),
      distinctPcs: pcEntries.length,
    };
  }
  resetProfile() {
    this.opcodeCounts.fill(0);
    this.pcHeat.clear();
  }
  startTracing(capacity = 10000) {
    this.tracing = true;
    this.traceCapacity = capacity;
    this.trace = [];
  }
  stopTracing() {
    this.tracing = false;
    return [...this.trace];
  }
  stateSummary() {
    const cpu = this.machine.cpu;
    const video = this.machine.video;
    return {
      cpu: cpu.snapshot(),
      pcInstruction: disassembleOne((addr) => this.machine.bus.readRaw(addr), cpu.pc).text,
      video: {
        ly: video.ly,
        mode: video.mode,
        dot: video.dot,
        frameCount: video.frameCount,
        lcdc: video.lcdc,
      },
      interrupts: {
        enable: this.machine.bus.interrupts.enableRegister,
        flags: this.machine.bus.interrupts.flagRegister,
        pending: this.machine.bus.interrupts.pending(),
      },
      breakpoints: this.listBreakpoints(),
      watchpoints: this.listWatchpoints(),
      lastStopReason: this.lastStopReason,
    };
  }
}
