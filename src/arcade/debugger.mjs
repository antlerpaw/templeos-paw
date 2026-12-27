import { disassemble, disassembleOne, formatHex } from "./asm.mjs";
export class Debugger {
  constructor(machine) {
    this.machine = machine;
    this.breakpoints = new Map();
    this.nextBreakpointId = 1;
    this.trace = [];
    this.traceLimit = 4096;
    this.tracing = false;
    this.opcodeCounts = new Map();
    this.addressCounts = new Map();
    this.callStack = [];
    this.watchpoints = [];
    this.lastHit = null;
    this.instructionsExecuted = 0;
  }
  addBreakpoint(address, options = {}) {
    const id = this.nextBreakpointId;
    this.nextBreakpointId += 1;
    this.breakpoints.set(id, {
      id,
      address: address & 0xffff,
      enabled: options.enabled ?? true,
      condition: options.condition ?? null,
      hitCount: 0,
      ignoreCount: options.ignoreCount ?? 0,
      label: options.label ?? "",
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
    if (!breakpoint) return false;
    breakpoint.enabled = Boolean(enabled);
    return true;
  }
  listBreakpoints() {
    return [...this.breakpoints.values()].map((bp) => ({ ...bp, condition: undefined }));
  }
  addWatchpoint(address, options = {}) {
    const watch = {
      address: address & 0xffff,
      onRead: options.onRead ?? false,
      onWrite: options.onWrite ?? true,
      lastValue: this.machine.readMemory(address),
      hits: 0,
      label: options.label ?? "",
    };
    this.watchpoints.push(watch);
    return watch;
  }
  clearWatchpoints() {
    this.watchpoints = [];
  }
  checkWatchpoints() {
    const hits = [];
    for (const watch of this.watchpoints) {
      const value = this.machine.readMemory(watch.address);
      if (value !== watch.lastValue) {
        watch.hits += 1;
        hits.push({
          address: watch.address,
          oldValue: watch.lastValue,
          newValue: value,
          label: watch.label,
        });
        watch.lastValue = value;
      }
    }
    return hits;
  }
  breakpointAt(address) {
    for (const breakpoint of this.breakpoints.values()) {
      if (!breakpoint.enabled) continue;
      if (breakpoint.address !== (address & 0xffff)) continue;
      if (breakpoint.condition && !breakpoint.condition(this.machine)) continue;
      return breakpoint;
    }
    return null;
  }
  startTrace(limit = 4096) {
    this.traceLimit = limit;
    this.tracing = true;
    this.trace = [];
  }
  stopTrace() {
    this.tracing = false;
    return this.trace;
  }
  recordTrace(pc, instruction) {
    if (!this.tracing) return;
    this.trace.push({
      pc,
      text: instruction.text,
      a: this.machine.cpu.a,
      x: this.machine.cpu.x,
      y: this.machine.cpu.y,
      sp: this.machine.cpu.sp,
      p: this.machine.cpu.p,
      cycles: this.machine.cpu.cycles,
    });
    if (this.trace.length > this.traceLimit) this.trace.shift();
  }
  formatTrace(entries = this.trace) {
    return entries.map((entry) => {
      const regs = `A=${formatHex(entry.a, 2)} X=${formatHex(entry.x, 2)} Y=${formatHex(entry.y, 2)} SP=${formatHex(entry.sp, 2)}`;
      return `$${formatHex(entry.pc, 4)}  ${entry.text.padEnd(16, " ")} ${regs} cyc=${entry.cycles}`;
    }).join("\n");
  }
  currentInstruction() {
    const pc = this.machine.cpu.pc;
    const bytes = new Uint8Array(3);
    for (let i = 0; i < 3; i += 1) bytes[i] = this.machine.readMemory(pc + i);
    return disassembleOne(bytes, pc, 0);
  }
  step() {
    const pc = this.machine.cpu.pc;
    const instruction = this.currentInstruction();
    this.recordTrace(pc, instruction);
    this.opcodeCounts.set(instruction.mnemonic, (this.opcodeCounts.get(instruction.mnemonic) ?? 0) + 1);
    this.addressCounts.set(pc, (this.addressCounts.get(pc) ?? 0) + 1);
    if (instruction.mnemonic === "JSR") {
      this.callStack.push({ returnAddress: (pc + 3) & 0xffff, target: instruction.operand, from: pc });
    }
    const cycles = this.machine.stepCpu();
    if (instruction.mnemonic === "RTS" || instruction.mnemonic === "RTI") {
      if (this.callStack.length > 0) this.callStack.pop();
    }
    this.instructionsExecuted += 1;
    const watchHits = this.checkWatchpoints();
    return { pc, instruction, cycles, watchHits };
  }
  stepOver(maxSteps = 100000) {
    const instruction = this.currentInstruction();
    if (instruction.mnemonic !== "JSR") return this.step();
    const returnAddress = (this.machine.cpu.pc + instruction.size) & 0xffff;
    let steps = 0;
    let result = this.step();
    steps += 1;
    while (this.machine.cpu.pc !== returnAddress && steps < maxSteps) {
      result = this.step();
      steps += 1;
      if (this.breakpointAt(this.machine.cpu.pc)) break;
    }
    return { ...result, stepsOver: steps, returned: this.machine.cpu.pc === returnAddress };
  }
  stepOut(maxSteps = 100000) {
    const depth = this.callStack.length;
    let steps = 0;
    let result = null;
    while (steps < maxSteps) {
      result = this.step();
      steps += 1;
      if (this.callStack.length < depth) break;
      if (depth === 0 && result.instruction.mnemonic === "RTS") break;
    }
    return { ...result, stepsOut: steps };
  }
  run(maxInstructions = 100000) {
    let executed = 0;
    this.lastHit = null;
    while (executed < maxInstructions) {
      const breakpoint = this.breakpointAt(this.machine.cpu.pc);
      if (breakpoint && executed > 0) {
        breakpoint.hitCount += 1;
        if (breakpoint.hitCount <= breakpoint.ignoreCount) {
          this.step();
          executed += 1;
          continue;
        }
        this.lastHit = { type: "breakpoint", breakpoint: { ...breakpoint, condition: undefined }, pc: this.machine.cpu.pc };
        return { reason: "breakpoint", executed, hit: this.lastHit };
      }
      const result = this.step();
      executed += 1;
      if (result.watchHits.length > 0) {
        this.lastHit = { type: "watchpoint", hits: result.watchHits, pc: this.machine.cpu.pc };
        return { reason: "watchpoint", executed, hit: this.lastHit };
      }
    }
    return { reason: "limit", executed, hit: null };
  }
  runTo(address, maxInstructions = 1000000) {
    const id = this.addBreakpoint(address, { label: "run-to" });
    try {
      return this.run(maxInstructions);
    } finally {
      this.removeBreakpoint(id);
    }
  }
  disassembleAt(address, count = 16) {
    const bytes = new Uint8Array(count * 3);
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = this.machine.readMemory(address + i);
    }
    return disassemble(bytes, address, count);
  }
  hexDump(address, length = 256, bytesPerRow = 16) {
    const lines = [];
    for (let row = 0; row < length; row += bytesPerRow) {
      const rowAddress = (address + row) & 0xffff;
      const hexParts = [];
      let ascii = "";
      for (let i = 0; i < bytesPerRow && row + i < length; i += 1) {
        const value = this.machine.readMemory(rowAddress + i);
        hexParts.push(formatHex(value, 2));
        ascii += value >= 32 && value < 127 ? String.fromCharCode(value) : ".";
      }
      lines.push(`$${formatHex(rowAddress, 4)}  ${hexParts.join(" ").padEnd(bytesPerRow * 3 - 1, " ")}  |${ascii}|`);
    }
    return lines.join("\n");
  }
  stackDump() {
    const cpu = this.machine.cpu;
    const values = [];
    for (let sp = 0xff; sp > cpu.sp; sp -= 1) {
      values.push(this.machine.readMemory(0x0100 | sp));
    }
    return values;
  }
  registerDump() {
    return this.machine.cpu.registersToString();
  }
  hotSpots(limit = 10) {
    return [...this.addressCounts.entries()]
      .map(([address, count]) => ({ address, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, limit);
  }
  opcodeHistogram() {
    return [...this.opcodeCounts.entries()]
      .map(([mnemonic, count]) => ({ mnemonic, count }))
      .sort((a, b) => b.count - a.count);
  }
  resetProfile() {
    this.opcodeCounts.clear();
    this.addressCounts.clear();
    this.instructionsExecuted = 0;
  }
  evaluateExpression(text) {
    const cpu = this.machine.cpu;
    const symbols = new Map([
      ["A", cpu.a],
      ["X", cpu.x],
      ["Y", cpu.y],
      ["SP", cpu.sp],
      ["PC", cpu.pc],
      ["P", cpu.p],
    ]);
    const replaced = String(text).replace(/\$([0-9a-fA-F]+)/g, (whole, hex) => String(Number.parseInt(hex, 16)));
    const tokens = replaced.match(/[A-Za-z]+|\d+|[+\-*/()]/g) ?? [];
    let position = 0;
    const parsePrimary = () => {
      const token = tokens[position];
      position += 1;
      if (token === "(") {
        const value = parseAddSub();
        position += 1;
        return value;
      }
      if (symbols.has(token)) return symbols.get(token);
      const number = Number.parseInt(token, 10);
      if (Number.isNaN(number)) throw new RangeError(`bad debugger expression token: ${token}`);
      return number;
    };
    const parseMulDiv = () => {
      let value = parsePrimary();
      while (tokens[position] === "*" || tokens[position] === "/") {
        const op = tokens[position];
        position += 1;
        const rhs = parsePrimary();
        value = op === "*" ? value * rhs : Math.trunc(value / rhs);
      }
      return value;
    };
    const parseAddSub = () => {
      let value = parseMulDiv();
      while (tokens[position] === "+" || tokens[position] === "-") {
        const op = tokens[position];
        position += 1;
        const rhs = parseMulDiv();
        value = op === "+" ? value + rhs : value - rhs;
      }
      return value;
    };
    return parseAddSub();
  }
}
