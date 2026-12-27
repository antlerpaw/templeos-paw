import { hex16, hex8, RingBuffer } from "./util.mjs";
import { decodeAt, formatDisassembly } from "./disassembler.mjs";
export class Debugger {
  constructor(consoleRef) {
    this.console = consoleRef;
    this.cpu = consoleRef.cpu;
    this.bus = consoleRef.bus;
    this.breakpoints = new Map();
    this.watchpoints = [];
    this.trace = new RingBuffer(4096);
    this.tracingEnabled = true;
    this.profiler = new Map();
    this.profilerEnabled = false;
    this.hitCount = 0;
    this.lastHit = null;
    this.stepOverDepth = null;
    this.callStack = [];
    this.memorySnapshots = new Map();
  }
  addBreakpoint(address, options = {}) {
    const breakpoint = {
      address: address & 0xffff,
      enabled: options.enabled !== false,
      condition: options.condition || null,
      hitCount: 0,
      ignoreCount: options.ignoreCount || 0,
      label: options.label || "",
      oneShot: Boolean(options.oneShot),
    };
    this.breakpoints.set(breakpoint.address, breakpoint);
    return breakpoint;
  }
  removeBreakpoint(address) {
    return this.breakpoints.delete(address & 0xffff);
  }
  toggleBreakpoint(address) {
    const breakpoint = this.breakpoints.get(address & 0xffff);
    if (!breakpoint) return this.addBreakpoint(address);
    breakpoint.enabled = !breakpoint.enabled;
    return breakpoint;
  }
  clearBreakpoints() {
    this.breakpoints.clear();
  }
  listBreakpoints() {
    return Array.from(this.breakpoints.values()).sort((a, b) => a.address - b.address);
  }
  addWatchpoint(start, end, kind = "write", callback = null) {
    const watchpoint = { start, end, kind, callback, hits: [] };
    this.watchpoints.push(watchpoint);
    if (kind === "write" || kind === "both") {
      this.bus.addWriteWatcher(start, end, (event) => this.recordWatchHit(watchpoint, event));
    }
    if (kind === "read" || kind === "both") {
      this.bus.addReadWatcher(start, end, (event) => this.recordWatchHit(watchpoint, event));
    }
    return watchpoint;
  }
  recordWatchHit(watchpoint, event) {
    const hit = { ...event, pc: this.cpu.pc };
    watchpoint.hits.push(hit);
    if (watchpoint.hits.length > 1000) watchpoint.hits.shift();
    if (watchpoint.callback) watchpoint.callback(hit);
  }
  clearWatchpoints() {
    this.watchpoints.length = 0;
    this.bus.clearWatchers();
  }
  checkBreakpoint() {
    const breakpoint = this.breakpoints.get(this.cpu.pc);
    if (!breakpoint || !breakpoint.enabled) return null;
    if (breakpoint.condition && !breakpoint.condition(this.cpu, this.bus)) return null;
    breakpoint.hitCount += 1;
    if (breakpoint.hitCount <= breakpoint.ignoreCount) return null;
    this.hitCount += 1;
    this.lastHit = { address: breakpoint.address, hitCount: breakpoint.hitCount, cycles: this.cpu.cycles };
    if (breakpoint.oneShot) this.breakpoints.delete(breakpoint.address);
    return breakpoint;
  }
  recordTrace(decoded) {
    if (!this.tracingEnabled) return;
    this.trace.push({
      address: decoded.address,
      text: decoded.text,
      a: this.cpu.a,
      b: this.cpu.b,
      x: this.cpu.x,
      y: this.cpu.y,
      sp: this.cpu.sp,
      status: this.cpu.status,
      cycles: this.cpu.cycles,
    });
    if (this.profilerEnabled) {
      const entry = this.profiler.get(decoded.address) || { address: decoded.address, count: 0, cycles: 0, mnemonic: decoded.mnemonic };
      entry.count += 1;
      entry.cycles += decoded.cycles;
      this.profiler.set(decoded.address, entry);
    }
    if (decoded.isCall) this.callStack.push(decoded.address);
    if (decoded.isReturn && this.callStack.length > 0) this.callStack.pop();
  }
  stepInstruction() {
    const decoded = decodeAt((addr) => this.bus.peek(addr), this.cpu.pc);
    this.recordTrace(decoded);
    const cycles = this.cpu.step();
    return { decoded, cycles, pc: this.cpu.pc };
  }
  stepOver(maxInstructions = 100000) {
    const decoded = decodeAt((addr) => this.bus.peek(addr), this.cpu.pc);
    if (!decoded.isCall) return this.stepInstruction();
    const returnAddress = (decoded.address + decoded.size) & 0xffff;
    let count = 0;
    this.stepInstruction();
    count += 1;
    while (this.cpu.pc !== returnAddress && count < maxInstructions && !this.cpu.halted) {
      if (this.checkBreakpoint()) break;
      this.stepInstruction();
      count += 1;
    }
    return { decoded, instructions: count, pc: this.cpu.pc };
  }
  stepOut(maxInstructions = 100000) {
    const initialDepth = this.callStack.length;
    let count = 0;
    while (count < maxInstructions && !this.cpu.halted) {
      const decoded = decodeAt((addr) => this.bus.peek(addr), this.cpu.pc);
      this.stepInstruction();
      count += 1;
      if (decoded.isReturn && this.callStack.length < initialDepth) break;
      if (initialDepth === 0 && decoded.isReturn) break;
    }
    return { instructions: count, pc: this.cpu.pc };
  }
  runUntilBreakpoint(maxInstructions = 1000000) {
    let count = 0;
    while (count < maxInstructions && !this.cpu.halted) {
      const breakpoint = this.checkBreakpoint();
      if (breakpoint && count > 0) {
        return { reason: "breakpoint", breakpoint, instructions: count, pc: this.cpu.pc };
      }
      if (breakpoint && count === 0) {
        this.stepInstruction();
        count += 1;
        continue;
      }
      this.stepInstruction();
      count += 1;
    }
    return {
      reason: this.cpu.halted ? "halted" : "limit",
      instructions: count,
      pc: this.cpu.pc,
    };
  }
  runToAddress(address, maxInstructions = 1000000) {
    const target = address & 0xffff;
    let count = 0;
    while (this.cpu.pc !== target && count < maxInstructions && !this.cpu.halted) {
      this.stepInstruction();
      count += 1;
    }
    return { reached: this.cpu.pc === target, instructions: count, pc: this.cpu.pc };
  }
  disassembleAround(address, before = 4, after = 8) {
    const instructions = [];
    let cursor = address;
    const backwards = [];
    for (let i = 0; i < before; i += 1) {
      let found = null;
      for (let back = 1; back <= 3; back += 1) {
        const candidate = (cursor - back) & 0xffff;
        const decoded = decodeAt((addr) => this.bus.peek(addr), candidate);
        if ((candidate + decoded.size) & 0xffff === cursor) {
          found = decoded;
          break;
        }
      }
      if (!found) break;
      backwards.unshift(found);
      cursor = found.address;
    }
    instructions.push(...backwards);
    cursor = address;
    for (let i = 0; i <= after; i += 1) {
      const decoded = decodeAt((addr) => this.bus.peek(addr), cursor);
      instructions.push(decoded);
      cursor = (cursor + decoded.size) & 0xffff;
    }
    return instructions;
  }
  formatContext(address = this.cpu.pc) {
    const instructions = this.disassembleAround(address);
    const lines = formatDisassembly(instructions).split("\n");
    return lines.map((line) => {
      const marker = line.includes(`$${hex16(address)}`) ? ">" : " ";
      return `${marker} ${line}`;
    }).join("\n");
  }
  registerDump() {
    return {
      pc: this.cpu.pc,
      a: this.cpu.a,
      b: this.cpu.b,
      c: this.cpu.c,
      d: this.cpu.d,
      x: this.cpu.x,
      y: this.cpu.y,
      sp: this.cpu.sp,
      status: this.cpu.status,
      flags: this.cpu.flagsString(),
      cycles: this.cpu.cycles,
      instructions: this.cpu.instructions,
      halted: this.cpu.halted,
    };
  }
  stackDump(depth = 16) {
    const entries = [];
    for (let i = 1; i <= depth; i += 1) {
      const sp = (this.cpu.sp + i) & 0xff;
      entries.push({ address: 0x0100 + sp, value: this.bus.peek(0x0100 + sp) });
    }
    return entries;
  }
  formatStack(depth = 16) {
    return this.stackDump(depth)
      .map((entry) => `$${hex16(entry.address)}: $${hex8(entry.value)}`)
      .join("\n");
  }
  memoryDump(start, length) {
    return this.bus.hexDump(start, length);
  }
  searchMemory(pattern, start = 0, end = 0xffff) {
    return this.bus.searchBytes(pattern, start, end);
  }
  snapshotMemory(name, start = 0, length = 0xc000) {
    const bytes = new Uint8Array(length);
    for (let i = 0; i < length; i += 1) bytes[i] = this.bus.peek((start + i) & 0xffff);
    this.memorySnapshots.set(name, { start, bytes });
    return name;
  }
  diffMemorySnapshot(name) {
    const snapshot = this.memorySnapshots.get(name);
    if (!snapshot) throw new Error(`no memory snapshot ${name}`);
    const changes = [];
    for (let i = 0; i < snapshot.bytes.length; i += 1) {
      const current = this.bus.peek((snapshot.start + i) & 0xffff);
      if (current !== snapshot.bytes[i]) {
        changes.push({ address: snapshot.start + i, before: snapshot.bytes[i], after: current });
      }
    }
    return changes;
  }
  enableProfiler() {
    this.profilerEnabled = true;
    this.profiler.clear();
  }
  disableProfiler() {
    this.profilerEnabled = false;
  }
  profilerReport(limit = 20) {
    return Array.from(this.profiler.values())
      .sort((a, b) => b.cycles - a.cycles)
      .slice(0, limit)
      .map((entry) => ({
        address: entry.address,
        mnemonic: entry.mnemonic,
        count: entry.count,
        cycles: entry.cycles,
        percent: this.cpu.cycles ? (entry.cycles / this.cpu.cycles) * 100 : 0,
      }));
  }
  traceText(limit = 50) {
    const entries = this.trace.toArray().slice(-limit);
    return entries.map((entry) => {
      return `$${hex16(entry.address)} ${entry.text.padEnd(16)} A=${hex8(entry.a)} X=${hex16(entry.x)} Y=${hex16(entry.y)} SP=${hex8(entry.sp)}`;
    }).join("\n");
  }
  evaluateWatch(expression) {
    const registers = {
      a: this.cpu.a, b: this.cpu.b, c: this.cpu.c, d: this.cpu.d,
      x: this.cpu.x, y: this.cpu.y, pc: this.cpu.pc, sp: this.cpu.sp,
    };
    const trimmed = expression.trim().toLowerCase();
    if (registers[trimmed] !== undefined) return registers[trimmed];
    const memMatch = trimmed.match(/^mem\[\$?([0-9a-f]+)\]$/);
    if (memMatch) return this.bus.peek(parseInt(memMatch[1], 16));
    const flagMatch = trimmed.match(/^flag_([zncv])$/);
    if (flagMatch) {
      const map = { z: this.cpu.flagZ, n: this.cpu.flagN, c: this.cpu.flagC, v: this.cpu.flagV };
      return map[flagMatch[1]] ? 1 : 0;
    }
    throw new Error(`cannot evaluate watch expression ${expression}`);
  }
  reset() {
    this.trace.clear();
    this.profiler.clear();
    this.callStack.length = 0;
    this.hitCount = 0;
    this.lastHit = null;
    for (const breakpoint of this.breakpoints.values()) breakpoint.hitCount = 0;
  }
}
export function formatBreakpoint(breakpoint) {
  const state = breakpoint.enabled ? "enabled" : "disabled";
  const label = breakpoint.label ? ` ${breakpoint.label}` : "";
  return `$${hex16(breakpoint.address)} ${state} hits=${breakpoint.hitCount}${label}`;
}
