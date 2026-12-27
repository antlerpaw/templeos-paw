import { decodeInstruction, disassembleMemory, formatInstruction } from "./disassembler.mjs";
import { formatBytes, hex, hexAddr } from "./util.mjs";

export class Debugger {
  constructor(machine) {
    this.machine = machine;
    this.breakpoints = new Map();
    this.nextBreakpointId = 1;
    this.watchpoints = new Map();
    this.symbols = {};
    this.running = false;
    this.lastStopReason = null;
    this.stepOverDepth = null;
    this.history = [];
    this.historyLimit = 256;
  }
  setSymbols(symbols) {
    this.symbols = { ...symbols };
    this.addressToSymbol = new Map(
      Object.entries(symbols).map(([name, addr]) => [addr, name]));
  }
  resolveAddress(text) {
    if (typeof text === "number") return text & 0xffff;
    const trimmed = String(text).trim();
    if (Object.hasOwn(this.symbols, trimmed)) return this.symbols[trimmed];
    if (/^\$[0-9a-f]+$/i.test(trimmed)) return parseInt(trimmed.slice(1), 16);
    if (/^0x[0-9a-f]+$/i.test(trimmed)) return parseInt(trimmed.slice(2), 16);
    const value = Number(trimmed);
    if (!Number.isNaN(value)) return value & 0xffff;
    throw new Error(`unknown address ${text}`);
  }
  addBreakpoint(address, options = {}) {
    const addr = this.resolveAddress(address);
    const id = this.nextBreakpointId++;
    this.breakpoints.set(id, {
      id, address: addr, enabled: options.enabled ?? true,
      condition: options.condition ?? null,
      hits: 0, ignoreCount: options.ignoreCount ?? 0,
      label: options.label ?? this.addressToSymbol?.get(addr) ?? null,
    });
    return id;
  }
  removeBreakpoint(id) {
    return this.breakpoints.delete(id);
  }
  clearBreakpoints() {
    this.breakpoints.clear();
  }
  enableBreakpoint(id, enabled = true) {
    const bp = this.breakpoints.get(id);
    if (!bp) throw new Error(`no breakpoint ${id}`);
    bp.enabled = enabled;
    return bp;
  }
  listBreakpoints() {
    return [...this.breakpoints.values()].map((bp) => ({ ...bp }));
  }
  breakpointAt(address) {
    for (const bp of this.breakpoints.values()) {
      if (bp.enabled && bp.address === address) return bp;
    }
    return null;
  }
  addWatchpoint(address, kind = "write") {
    const addr = this.resolveAddress(address);
    const id = this.machine.memory.addWatchpoint(addr, kind);
    this.watchpoints.set(id, { id, address: addr, kind });
    return id;
  }
  removeWatchpoint(id) {
    this.watchpoints.delete(id);
    return this.machine.memory.removeWatchpoint(id);
  }
  checkBreakpoint() {
    const bp = this.breakpointAt(this.machine.cpu.pc);
    if (!bp) return null;
    if (bp.condition && !bp.condition(this.machine)) return null;
    bp.hits++;
    if (bp.hits <= bp.ignoreCount) return null;
    return bp;
  }
  step() {
    const before = this.machine.cpu.pc;
    const instruction = decodeInstruction(
      (addr) => this.machine.memory.peek(addr), before);
    const cycles = this.machine.stepInstruction();
    const entry = {
      pc: before, text: instruction.text, cycles,
      nextPc: this.machine.cpu.pc,
    };
    this.history.push(entry);
    if (this.history.length > this.historyLimit) this.history.shift();
    this.lastStopReason = "step";
    return entry;
  }
  stepOver(maxSteps = 100000) {
    const pc = this.machine.cpu.pc;
    const instruction = decodeInstruction(
      (addr) => this.machine.memory.peek(addr), pc);
    if (!instruction.isCall && instruction.mnemonic !== "RST") {
      return this.step();
    }
    const returnAddress = (pc + instruction.size) & 0xffff;
    let steps = 0;
    do {
      this.step();
      steps++;
      const bp = this.checkBreakpoint();
      if (bp && this.machine.cpu.pc !== returnAddress) {
        this.lastStopReason = "breakpoint";
        return { steps, breakpoint: bp };
      }
    } while (this.machine.cpu.pc !== returnAddress && steps < maxSteps);
    this.lastStopReason = "step-over";
    return { steps, pc: this.machine.cpu.pc };
  }
  stepOut(maxSteps = 100000) {
    const startSp = this.machine.cpu.sp;
    let steps = 0;
    while (steps < maxSteps) {
      this.step();
      steps++;
      if (this.machine.cpu.sp > startSp) break;
      const bp = this.checkBreakpoint();
      if (bp) {
        this.lastStopReason = "breakpoint";
        return { steps, breakpoint: bp };
      }
    }
    this.lastStopReason = "step-out";
    return { steps, pc: this.machine.cpu.pc };
  }
  runUntilBreakpoint(maxInstructions = 1000000) {
    let steps = 0;
    this.running = true;
    while (steps < maxInstructions) {
      const bp = steps > 0 ? this.checkBreakpoint() : null;
      if (bp) {
        this.running = false;
        this.lastStopReason = "breakpoint";
        return { stopped: true, reason: "breakpoint", breakpoint: bp, steps,
          pc: this.machine.cpu.pc };
      }
      this.machine.stepInstruction();
      steps++;
      if (this.machine.cpu.halted &&
          this.machine.cpu.pendingInterrupts() === 0 &&
          !this.machine.cpu.ime) {
        this.running = false;
        this.lastStopReason = "halted";
        return { stopped: true, reason: "halted", steps,
          pc: this.machine.cpu.pc };
      }
    }
    this.running = false;
    this.lastStopReason = "limit";
    return { stopped: false, reason: "limit", steps, pc: this.machine.cpu.pc };
  }
  runToAddress(address, maxInstructions = 1000000) {
    const target = this.resolveAddress(address);
    const id = this.addBreakpoint(target);
    try {
      return this.runUntilBreakpoint(maxInstructions);
    } finally {
      this.removeBreakpoint(id);
    }
  }
  runFrames(frames) {
    let totalCycles = 0;
    for (let i = 0; i < frames; i++) {
      totalCycles += this.machine.runFrame();
      const bp = this.checkBreakpoint();
      if (bp) return { frames: i + 1, breakpoint: bp, totalCycles };
    }
    return { frames, breakpoint: null, totalCycles };
  }
  disassemble(address = this.machine.cpu.pc, count = 16) {
    return disassembleMemory(this.machine.memory, address, count);
  }
  disassembleText(address = this.machine.cpu.pc, count = 16) {
    return this.disassemble(address, count)
      .map((instruction) => {
        const marker = instruction.address === this.machine.cpu.pc ? ">" : " ";
        const bp = this.breakpointAt(instruction.address) ? "*" : " ";
        return `${marker}${bp} ${formatInstruction(instruction, this.symbols)}`;
      })
      .join("\n");
  }
  registers() {
    const cpu = this.machine.cpu;
    return {
      a: cpu.a, b: cpu.b, c: cpu.c, d: cpu.d, e: cpu.e,
      h: cpu.h, l: cpu.l, f: cpu.f, bc: cpu.bc, de: cpu.de,
      hl: cpu.hl, af: cpu.af, sp: cpu.sp, pc: cpu.pc,
      ix: cpu.ix, iy: cpu.iy, ime: cpu.ime, halted: cpu.halted,
      flagZ: cpu.flagZ, flagN: cpu.flagN, flagH: cpu.flagH,
      flagC: cpu.flagC, cycles: cpu.cycles,
      instructions: cpu.instructions,
    };
  }
  setRegister(name, value) {
    const cpu = this.machine.cpu;
    const key = name.toLowerCase();
    if (["a", "b", "c", "d", "e", "h", "l", "f"].includes(key)) {
      cpu[key] = value & 0xff;
    } else if (["bc", "de", "hl", "af", "sp", "pc", "ix", "iy"].includes(key)) {
      cpu[key] = value & 0xffff;
    } else {
      throw new Error(`unknown register ${name}`);
    }
    return this.registers();
  }
  memoryDump(address, length = 256) {
    const data = this.machine.memory.readBlock(address, length);
    return formatBytes(data, 16, address);
  }
  stackDump(depth = 16) {
    const cpu = this.machine.cpu;
    const entries = [];
    for (let i = 0; i < depth; i++) {
      const addr = (cpu.sp + i * 2) & 0xffff;
      const value = this.machine.memory.peek(addr) |
        (this.machine.memory.peek(addr + 1) << 8);
      entries.push({
        address: addr, value,
        symbol: this.addressToSymbol?.get(value) ?? null,
      });
    }
    return entries;
  }
  stackText(depth = 8) {
    return this.stackDump(depth)
      .map((entry) => `${hexAddr(entry.address)}: ${hexAddr(entry.value)}` +
        (entry.symbol ? ` ${entry.symbol}` : ""))
      .join("\n");
  }
  evaluate(expression) {
    const regs = this.registers();
    const names = Object.keys(regs).sort((a, b) => b.length - a.length);
    let text = String(expression);
    for (const name of names) {
      text = text.replace(new RegExp(`\\b${name}\\b`, "gi"),
        String(regs[name]));
    }
    for (const [name, addr] of Object.entries(this.symbols)) {
      text = text.replace(new RegExp(`\\b${name}\\b`, "g"), String(addr));
    }
    if (!/^[0-9+\-*/%()&|^~<> ]+$/.test(text)) {
      throw new Error(`cannot evaluate ${expression}`);
    }
    return Function(`"use strict"; return (${text});`)();
  }
  command(line) {
    const parts = String(line).trim().split(/\s+/);
    const cmd = (parts[0] ?? "").toLowerCase();
    const arg = parts[1];
    switch (cmd) {
      case "": return "";
      case "s": case "step": {
        const entry = this.step();
        return `${hexAddr(entry.pc)} ${entry.text} -> ${hexAddr(entry.nextPc)}`;
      }
      case "n": case "next": {
        const result = this.stepOver();
        return `pc=${hexAddr(this.machine.cpu.pc)} steps=${result.steps ?? 1}`;
      }
      case "c": case "continue": case "run": {
        const result = this.runUntilBreakpoint(
          arg ? Number(arg) : 100000);
        return `stopped ${result.reason} pc=${hexAddr(result.pc)} steps=${result.steps}`;
      }
      case "b": case "break": {
        const id = this.addBreakpoint(arg);
        return `breakpoint ${id} at ${hexAddr(this.resolveAddress(arg))}`;
      }
      case "d": case "delete":
        return this.removeBreakpoint(Number(arg)) ? "deleted" : "not found";
      case "info": case "i":
        if (arg === "breakpoints" || arg === "b") {
          return this.listBreakpoints()
            .map((bp) => `${bp.id} ${hexAddr(bp.address)} hits=${bp.hits}`)
            .join("\n") || "no breakpoints";
        }
        return this.machine.cpu.registersText();
      case "r": case "regs":
        return this.machine.cpu.registersText();
      case "x": case "dis":
        return this.disassembleText(
          arg ? this.resolveAddress(arg) : this.machine.cpu.pc,
          Number(parts[2] ?? 12));
      case "m": case "mem":
        return this.memoryDump(this.resolveAddress(arg ?? "0"),
          Number(parts[2] ?? 128));
      case "stack":
        return this.stackText(Number(arg ?? 8));
      case "p": case "print":
        return String(this.evaluate(parts.slice(1).join(" ")));
      case "set":
        this.setRegister(arg, this.resolveAddress(parts[2]));
        return this.machine.cpu.registersText();
      case "poke":
        this.machine.memory.poke(this.resolveAddress(arg),
          Number(parts[2]) & 0xff);
        return "ok";
      case "help":
        return [
          "step s | next n | continue c [n] | break b <addr>",
          "delete d <id> | regs r | dis x [addr] [n] | mem m <addr> [n]",
          "stack | print p <expr> | set <reg> <value> | poke <addr> <byte>",
        ].join("\n");
      default:
        throw new Error(`unknown debugger command ${cmd}`);
    }
  }
  profile(maxInstructions = 100000) {
    const counts = new Map();
    const startCycles = this.machine.cpu.cycles;
    for (let i = 0; i < maxInstructions; i++) {
      const pc = this.machine.cpu.pc;
      counts.set(pc, (counts.get(pc) ?? 0) + 1);
      this.machine.stepInstruction();
      if (this.machine.cpu.halted) break;
    }
    const hot = [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 20)
      .map(([address, count]) => ({
        address, count,
        symbol: this.addressToSymbol?.get(address) ?? null,
        text: decodeInstruction(
          (addr) => this.machine.memory.peek(addr), address).text,
      }));
    return {
      instructions: [...counts.values()].reduce((a, b) => a + b, 0),
      cycles: this.machine.cpu.cycles - startCycles,
      uniqueAddresses: counts.size,
      hot,
    };
  }
}
export function hexDumpLine(address, bytes) {
  return `${hexAddr(address)} ${[...bytes].map((b) => hex(b)).join(" ")}`;
}
