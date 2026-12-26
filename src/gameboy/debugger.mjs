const REGISTER_NAMES = ["b", "c", "d", "e", "h", "l", "[hl]", "a"];
const PAIR_NAMES = ["bc", "de", "hl", "sp"];
const STACK_PAIR_NAMES = ["bc", "de", "hl", "af"];
const CONDITION_NAMES = ["nz", "z", "nc", "c"];
const ALU_NAMES = ["add", "adc", "sub", "sbc", "and", "xor", "or", "cp"];
const CB_ROTATE_NAMES = ["rlc", "rrc", "rl", "rr", "sla", "sra", "swap", "srl"];

function hex(value, width = 2) {
  return `0x${(value >>> 0).toString(16).padStart(width, "0")}`;
}

function signedByte(value) {
  return value < 128 ? value : value - 256;
}

export function instructionLength(opcode) {
  if (opcode === 0xcb) return 2;
  if (opcode === 0x10) return 2;
  const threeByte = new Set([
    0x01, 0x08, 0x11, 0x21, 0x31,
    0xc2, 0xc3, 0xc4, 0xca, 0xcc, 0xcd,
    0xd2, 0xd4, 0xda, 0xdc, 0xea, 0xfa,
  ]);
  if (threeByte.has(opcode)) return 3;
  if ((opcode & 0xc7) === 0x06) return 2;
  if ((opcode & 0xc7) === 0xc6) return 2;
  const twoByte = new Set([
    0x18, 0x20, 0x28, 0x30, 0x38,
    0xe0, 0xe8, 0xf0, 0xf8,
  ]);
  if (twoByte.has(opcode)) return 2;
  return 1;
}

export function disassembleOne(readByte, address) {
  const opcode = readByte(address & 0xffff);
  const byte1 = readByte((address + 1) & 0xffff);
  const byte2 = readByte((address + 2) & 0xffff);
  const word = byte1 | (byte2 << 8);
  const length = instructionLength(opcode);
  let text = disassembleOpcode(opcode, byte1, word, address);
  if (opcode === 0xcb) {
    text = disassembleCb(byte1);
  }
  return { address: address & 0xffff, opcode, length, text, bytes: [opcode, byte1, byte2].slice(0, length) };
}

function disassembleCb(opcode) {
  const reg = REGISTER_NAMES[opcode & 0x07];
  const bit = (opcode >> 3) & 0x07;
  const group = opcode >> 6;
  if (group === 0) return `${CB_ROTATE_NAMES[bit]} ${reg}`;
  if (group === 1) return `bit ${bit},${reg}`;
  if (group === 2) return `res ${bit},${reg}`;
  return `set ${bit},${reg}`;
}

function disassembleOpcode(opcode, byte1, word, address) {
  if (opcode >= 0x40 && opcode <= 0x7f) {
    if (opcode === 0x76) return "halt";
    const dst = REGISTER_NAMES[(opcode >> 3) & 0x07];
    const src = REGISTER_NAMES[opcode & 0x07];
    return `ld ${dst},${src}`;
  }
  if (opcode >= 0x80 && opcode <= 0xbf) {
    const operation = ALU_NAMES[(opcode >> 3) & 0x07];
    const src = REGISTER_NAMES[opcode & 0x07];
    return operation === "add" || operation === "adc" || operation === "sbc"
      ? `${operation} a,${src}`
      : `${operation} ${src}`;
  }
  if ((opcode & 0xc7) === 0x04) return `inc ${REGISTER_NAMES[(opcode >> 3) & 0x07]}`;
  if ((opcode & 0xc7) === 0x05) return `dec ${REGISTER_NAMES[(opcode >> 3) & 0x07]}`;
  if ((opcode & 0xc7) === 0x06) return `ld ${REGISTER_NAMES[(opcode >> 3) & 0x07]},${hex(byte1)}`;
  if ((opcode & 0xcf) === 0x01) return `ld ${PAIR_NAMES[(opcode >> 4) & 0x03]},${hex(word, 4)}`;
  if ((opcode & 0xcf) === 0x03) return `inc ${PAIR_NAMES[(opcode >> 4) & 0x03]}`;
  if ((opcode & 0xcf) === 0x0b) return `dec ${PAIR_NAMES[(opcode >> 4) & 0x03]}`;
  if ((opcode & 0xcf) === 0x09) return `add hl,${PAIR_NAMES[(opcode >> 4) & 0x03]}`;
  if ((opcode & 0xc7) === 0xc6) {
    const operation = ALU_NAMES[(opcode >> 3) & 0x07];
    return `${operation} a,${hex(byte1)}`;
  }
  if ((opcode & 0xc7) === 0xc7) return `rst ${hex(opcode & 0x38)}`;
  if ((opcode & 0xcf) === 0xc1) return `pop ${STACK_PAIR_NAMES[(opcode >> 4) & 0x03]}`;
  if ((opcode & 0xcf) === 0xc5) return `push ${STACK_PAIR_NAMES[(opcode >> 4) & 0x03]}`;
  if ((opcode & 0xe7) === 0x20) {
    const condition = CONDITION_NAMES[(opcode >> 3) & 0x03];
    const target = (address + 2 + signedByte(byte1)) & 0xffff;
    return `jr ${condition},${hex(target, 4)}`;
  }
  if ((opcode & 0xe7) === 0xc0) return `ret ${CONDITION_NAMES[(opcode >> 3) & 0x03]}`;
  if ((opcode & 0xe7) === 0xc2) return `jp ${CONDITION_NAMES[(opcode >> 3) & 0x03]},${hex(word, 4)}`;
  if ((opcode & 0xe7) === 0xc4) return `call ${CONDITION_NAMES[(opcode >> 3) & 0x03]},${hex(word, 4)}`;
  const simple = new Map([
    [0x00, "nop"],
    [0x02, "ld [bc],a"],
    [0x07, "rlca"],
    [0x08, `ld [${hex(word, 4)}],sp`],
    [0x0a, "ld a,[bc]"],
    [0x0f, "rrca"],
    [0x10, "stop"],
    [0x12, "ld [de],a"],
    [0x17, "rla"],
    [0x18, `jr ${hex((address + 2 + signedByte(byte1)) & 0xffff, 4)}`],
    [0x1a, "ld a,[de]"],
    [0x1f, "rra"],
    [0x22, "ld [hl+],a"],
    [0x27, "daa"],
    [0x2a, "ld a,[hl+]"],
    [0x2f, "cpl"],
    [0x32, "ld [hl-],a"],
    [0x37, "scf"],
    [0x3a, "ld a,[hl-]"],
    [0x3f, "ccf"],
    [0xc3, `jp ${hex(word, 4)}`],
    [0xc9, "ret"],
    [0xcd, `call ${hex(word, 4)}`],
    [0xd9, "reti"],
    [0xe0, `ldh [${hex(byte1)}],a`],
    [0xe2, "ldh [c],a"],
    [0xe8, `add sp,${signedByte(byte1)}`],
    [0xe9, "jp hl"],
    [0xea, `ld [${hex(word, 4)}],a`],
    [0xf0, `ldh a,[${hex(byte1)}]`],
    [0xf2, "ldh a,[c]"],
    [0xf3, "di"],
    [0xf8, `ld hl,sp+${signedByte(byte1)}`],
    [0xf9, "ld sp,hl"],
    [0xfa, `ld a,[${hex(word, 4)}]`],
    [0xfb, "ei"],
  ]);
  if (simple.has(opcode)) return simple.get(opcode);
  return `db ${hex(opcode)} ; illegal or unknown`;
}

export function disassembleRange(readByte, start, count) {
  const lines = [];
  let address = start & 0xffff;
  for (let i = 0; i < count; i++) {
    const instruction = disassembleOne(readByte, address);
    const byteText = instruction.bytes.map((b) => b.toString(16).padStart(2, "0")).join(" ");
    lines.push(`${hex(address, 4)}: ${byteText.padEnd(8)} ${instruction.text}`);
    address = (address + instruction.length) & 0xffff;
  }
  return lines;
}

export class Debugger {
  constructor(gameboy) {
    this.gb = gameboy;
    this.breakpoints = new Set();
    this.watchpoints = new Map();
    this.trace = [];
    this.traceLimit = 4096;
    this.traceEnabled = true;
    this.hitCount = new Map();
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

  addWatchpoint(address, label = "") {
    this.watchpoints.set(address & 0xffff, {
      label,
      lastValue: this.gb.mmu.readRaw(address & 0xffff),
      hits: 0,
    });
    return this;
  }

  removeWatchpoint(address) {
    this.watchpoints.delete(address & 0xffff);
    return this;
  }

  recordTrace() {
    if (!this.traceEnabled) return;
    const cpu = this.gb.cpu;
    const instruction = disassembleOne((a) => this.gb.mmu.readRaw(a), cpu.pc);
    this.trace.push({
      pc: cpu.pc,
      opcode: instruction.opcode,
      text: instruction.text,
      a: cpu.a,
      f: cpu.f,
      bc: cpu.bc,
      de: cpu.de,
      hl: cpu.hl,
      sp: cpu.sp,
      cycles: cpu.totalCycles,
    });
    if (this.trace.length > this.traceLimit) {
      this.trace.splice(0, this.trace.length - this.traceLimit);
    }
  }

  checkWatchpoints() {
    const hits = [];
    for (const [address, watch] of this.watchpoints) {
      const value = this.gb.mmu.readRaw(address);
      if (value !== watch.lastValue) {
        hits.push({ address, label: watch.label, oldValue: watch.lastValue, newValue: value });
        watch.lastValue = value;
        watch.hits += 1;
      }
    }
    return hits;
  }

  step() {
    this.recordTrace();
    const cycles = this.gb.step();
    const watchHits = this.checkWatchpoints();
    return { cycles, watchHits, pc: this.gb.cpu.pc };
  }

  run(maxInstructions = 100000) {
    let executed = 0;
    let cycles = 0;
    while (executed < maxInstructions) {
      if (this.breakpoints.has(this.gb.cpu.pc) && executed > 0) {
        const address = this.gb.cpu.pc;
        this.hitCount.set(address, (this.hitCount.get(address) ?? 0) + 1);
        return { reason: "breakpoint", address, executed, cycles };
      }
      if (this.breakpoints.has(this.gb.cpu.pc) && executed === 0 && this.trace.length > 0) {
        const address = this.gb.cpu.pc;
        this.hitCount.set(address, (this.hitCount.get(address) ?? 0) + 1);
        return { reason: "breakpoint", address, executed, cycles };
      }
      const result = this.step();
      cycles += result.cycles;
      executed += 1;
      if (result.watchHits.length > 0) {
        return { reason: "watchpoint", hits: result.watchHits, executed, cycles };
      }
    }
    return { reason: "limit", executed, cycles };
  }

  runUntil(address, maxInstructions = 1000000) {
    const target = address & 0xffff;
    const hadBreakpoint = this.breakpoints.has(target);
    this.breakpoints.add(target);
    const result = this.run(maxInstructions);
    if (!hadBreakpoint) this.breakpoints.delete(target);
    return result;
  }

  stepOver(maxInstructions = 100000) {
    const pc = this.gb.cpu.pc;
    const opcode = this.gb.mmu.readRaw(pc);
    const isCall = opcode === 0xcd || (opcode & 0xe7) === 0xc4 || (opcode & 0xc7) === 0xc7;
    if (!isCall) {
      const result = this.step();
      return { reason: "step", ...result };
    }
    const next = (pc + instructionLength(opcode)) & 0xffff;
    return this.runUntil(next, maxInstructions);
  }

  dumpRegisters() {
    const r = this.gb.cpu.registers();
    const flags = `${r.flags.z ? "Z" : "-"}${r.flags.n ? "N" : "-"}${r.flags.h ? "H" : "-"}${r.flags.c ? "C" : "-"}`;
    return [
      `AF=${hex(r.af, 4)} BC=${hex(r.bc, 4)} DE=${hex(r.de, 4)} HL=${hex(r.hl, 4)}`,
      `SP=${hex(r.sp, 4)} PC=${hex(r.pc, 4)} IME=${r.ime ? 1 : 0} HALT=${r.halted ? 1 : 0} FLAGS=${flags}`,
    ].join("\n");
  }

  dumpMemory(start, length = 64) {
    const lines = [];
    for (let offset = 0; offset < length; offset += 16) {
      const address = (start + offset) & 0xffff;
      const bytes = [];
      const chars = [];
      for (let i = 0; i < 16 && offset + i < length; i++) {
        const value = this.gb.mmu.readRaw((address + i) & 0xffff);
        bytes.push(value.toString(16).padStart(2, "0"));
        chars.push(value >= 32 && value < 127 ? String.fromCharCode(value) : ".");
      }
      lines.push(`${hex(address, 4)}: ${bytes.join(" ").padEnd(47)} ${chars.join("")}`);
    }
    return lines.join("\n");
  }

  disassemble(start, count = 16) {
    return disassembleRange((a) => this.gb.mmu.readRaw(a), start, count).join("\n");
  }

  formatTrace(count = 32) {
    return this.trace.slice(-count).map((entry) => {
      return `${hex(entry.pc, 4)} ${entry.text.padEnd(18)} A=${hex(entry.a)} F=${hex(entry.f)} `
        + `BC=${hex(entry.bc, 4)} DE=${hex(entry.de, 4)} HL=${hex(entry.hl, 4)} SP=${hex(entry.sp, 4)}`;
    }).join("\n");
  }

  clearTrace() {
    this.trace.length = 0;
  }
}
