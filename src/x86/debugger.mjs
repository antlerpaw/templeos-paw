import { formatSegmentOffset, hex, physicalAddress } from "./core.mjs";
import { Disassembler } from "./disassembler.mjs";

export class Debugger {
  constructor(machine) {
    this.machine = machine;
    this.cpu = machine.cpu;
    this.disassembler = new Disassembler();
    this.breakpoints = new Set();
    this.trace = [];
    this.traceEnabled = false;
    this.maxTrace = 10000;
    this.hitCount = new Map();
  }
  breakpointKey(segment, offset) {
    return physicalAddress(segment, offset);
  }
  addBreakpoint(segment, offset) {
    const key = this.breakpointKey(segment, offset);
    this.breakpoints.add(key);
    return key;
  }
  addBreakpointAt(offset) {
    return this.addBreakpoint(this.cpu.regs.cs, offset);
  }
  removeBreakpoint(segment, offset) {
    return this.breakpoints.delete(this.breakpointKey(segment, offset));
  }
  clearBreakpoints() {
    this.breakpoints.clear();
    this.hitCount.clear();
  }
  hasBreakpoint(segment, offset) {
    return this.breakpoints.has(this.breakpointKey(segment, offset));
  }
  listBreakpoints() {
    return [...this.breakpoints].map((physical) => ({
      physical,
      text: `0x${hex(physical, 5)}`,
      hits: this.hitCount.get(physical) ?? 0,
    }));
  }
  enableTrace(maxTrace = 10000) {
    this.traceEnabled = true;
    this.maxTrace = maxTrace;
  }
  disableTrace() {
    this.traceEnabled = false;
  }
  clearTrace() {
    this.trace.length = 0;
  }
  currentInstruction() {
    const regs = this.cpu.regs;
    const bytes = this.machine.memory.slice(regs.cs, regs.ip, 16);
    try {
      return this.disassembler.decodeOne(bytes, regs.ip);
    } catch {
      return { address: regs.ip, length: 1, text: "db 0x??", mnemonic: "db", operands: [] };
    }
  }
  recordTrace() {
    if (!this.traceEnabled) {
      return null;
    }
    const regs = this.cpu.regs;
    const instruction = this.currentInstruction();
    const entry = {
      cs: regs.cs,
      ip: regs.ip,
      address: formatSegmentOffset(regs.cs, regs.ip),
      text: instruction.text,
      bytes: instruction.bytes ?? [],
      registers: regs.snapshot(),
    };
    this.trace.push(entry);
    if (this.trace.length > this.maxTrace) {
      this.trace.splice(0, this.trace.length - this.maxTrace);
    }
    return entry;
  }
  step() {
    const entry = this.recordTrace();
    const result = this.cpu.step();
    return { ...result, traceEntry: entry, instruction: entry?.text ?? null };
  }
  stepOver(maxInstructions = 100000) {
    const instruction = this.currentInstruction();
    if (instruction.mnemonic !== "call" && !instruction.text.startsWith("int ")) {
      return this.step();
    }
    const returnAddress = (this.cpu.regs.ip + instruction.length) & 0xffff;
    const returnPhysical = this.breakpointKey(this.cpu.regs.cs, returnAddress);
    const temporary = !this.breakpoints.has(returnPhysical);
    if (temporary) {
      this.breakpoints.add(returnPhysical);
    }
    try {
      return this.run(maxInstructions, { skipFirstBreakpoint: true });
    } finally {
      if (temporary) {
        this.breakpoints.delete(returnPhysical);
      }
    }
  }
  run(maxInstructions = 100000, options = {}) {
    let executed = 0;
    let first = true;
    while (!this.cpu.halted && executed < maxInstructions) {
      const regs = this.cpu.regs;
      const key = this.breakpointKey(regs.cs, regs.ip);
      const skip = first && options.skipFirstBreakpoint;
      if (!skip && this.breakpoints.has(key)) {
        this.hitCount.set(key, (this.hitCount.get(key) ?? 0) + 1);
        return {
          executed, halted: false, breakpoint: key,
          cs: regs.cs, ip: regs.ip, limitReached: false,
        };
      }
      first = false;
      this.step();
      executed += 1;
    }
    return {
      executed,
      halted: this.cpu.halted,
      breakpoint: null,
      cs: this.cpu.regs.cs,
      ip: this.cpu.regs.ip,
      limitReached: !this.cpu.halted && executed >= maxInstructions,
    };
  }
  continue(maxInstructions = 100000) {
    if (this.cpu.halted) {
      return { executed: 0, halted: true, breakpoint: null, limitReached: false };
    }
    this.step();
    const rest = this.run(Math.max(0, maxInstructions - 1));
    return { ...rest, executed: rest.executed + 1 };
  }
  dumpRegisters() {
    const regs = this.cpu.regs;
    const lines = [
      `AX=${hex(regs.ax)} BX=${hex(regs.bx)} CX=${hex(regs.cx)} DX=${hex(regs.dx)}`,
      `SI=${hex(regs.si)} DI=${hex(regs.di)} BP=${hex(regs.bp)} SP=${hex(regs.sp)}`,
      `CS=${hex(regs.cs)} DS=${hex(regs.ds)} ES=${hex(regs.es)} SS=${hex(regs.ss)}`,
      `IP=${hex(regs.ip)} FLAGS=${hex(regs.flags.toWord())} [${regs.flags.toString()}]`,
      `next: ${formatSegmentOffset(regs.cs, regs.ip)}  ${this.currentInstruction().text}`,
    ];
    return lines.join("\n");
  }
  dumpMemory(segment, offset, length = 64) {
    const lines = [];
    for (let row = 0; row < length; row += 16) {
      const rowOffset = (offset + row) & 0xffff;
      const bytes = this.machine.memory.slice(segment, rowOffset, Math.min(16, length - row));
      const hexPart = [...bytes].map((byte) => hex(byte, 2)).join(" ");
      let ascii = "";
      for (const byte of bytes) {
        ascii += byte >= 0x20 && byte < 0x7f ? String.fromCharCode(byte) : ".";
      }
      lines.push(`${formatSegmentOffset(segment, rowOffset)}  ${hexPart.padEnd(47, " ")}  ${ascii}`);
    }
    return lines.join("\n");
  }
  dumpStack(words = 8) {
    const regs = this.cpu.regs;
    const values = [];
    for (let index = 0; index < words; index += 1) {
      const offset = (regs.sp + index * 2) & 0xffff;
      values.push({
        offset,
        value: this.machine.memory.read16(regs.ss, offset),
      });
    }
    return values;
  }
  formatStack(words = 8) {
    return this.dumpStack(words)
      .map((entry) => `${formatSegmentOffset(this.cpu.regs.ss, entry.offset)}  ${hex(entry.value)}`)
      .join("\n");
  }
  disassembleAt(segment, offset, count = 8) {
    const bytes = this.machine.memory.slice(segment, offset, count * 8);
    return this.disassembler.disassemble(bytes, offset, count);
  }
  formatDisassembly(segment, offset, count = 8) {
    return this.disassembleAt(segment, offset, count)
      .map((instruction) => {
        const byteText = instruction.bytes.map((byte) => hex(byte, 2)).join(" ");
        return `${formatSegmentOffset(segment, instruction.address)}  ${byteText.padEnd(17, " ")}  ${instruction.text}`;
      })
      .join("\n");
  }
  formatTrace() {
    return this.trace
      .map((entry) => `${entry.address}  ${entry.text}`)
      .join("\n");
  }
}
export function createDebugger(machine) {
  return new Debugger(machine);
}
