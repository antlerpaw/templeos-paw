import {
  ALU_NAMES,
  CB_NAMES,
  CONDITION_NAMES,
  PAIR_NAMES,
  REG_NAMES,
  STACK_PAIR_NAMES,
} from "./constants.mjs";
function entry(mnemonic, pattern, bytes, cycles, cyclesTaken = cycles, kind = "misc") {
  return Object.freeze({ mnemonic, pattern, bytes, cycles, cyclesTaken, kind });
}
function buildMainTable() {
  const table = new Array(256).fill(null);
  const set = (opcode, mnemonic, pattern, bytes, cycles, cyclesTaken, kind) => {
    table[opcode] = entry(mnemonic, pattern, bytes, cycles, cyclesTaken, kind);
  };
  set(0x00, "NOP", "NOP", 1, 4, 4, "control");
  set(0x10, "STOP", "STOP", 2, 4, 4, "control");
  set(0x76, "HALT", "HALT", 1, 4, 4, "control");
  set(0xf3, "DI", "DI", 1, 4, 4, "interrupt");
  set(0xfb, "EI", "EI", 1, 4, 4, "interrupt");
  set(0xcb, "PREFIX", "PREFIX CB", 1, 4, 4, "prefix");
  for (let pair = 0; pair < 4; pair += 1) {
    const name = PAIR_NAMES[pair];
    set(0x01 + pair * 0x10, "LD", `LD ${name},d16`, 3, 12, 12, "load16");
    set(0x03 + pair * 0x10, "INC", `INC ${name}`, 1, 8, 8, "alu16");
    set(0x0b + pair * 0x10, "DEC", `DEC ${name}`, 1, 8, 8, "alu16");
    set(0x09 + pair * 0x10, "ADD", `ADD HL,${name}`, 1, 8, 8, "alu16");
    const stackName = STACK_PAIR_NAMES[pair];
    set(0xc1 + pair * 0x10, "POP", `POP ${stackName}`, 1, 12, 12, "stack");
    set(0xc5 + pair * 0x10, "PUSH", `PUSH ${stackName}`, 1, 16, 16, "stack");
  }
  set(0x02, "LD", "LD (BC),A", 1, 8, 8, "load");
  set(0x12, "LD", "LD (DE),A", 1, 8, 8, "load");
  set(0x22, "LD", "LD (HL+),A", 1, 8, 8, "load");
  set(0x32, "LD", "LD (HL-),A", 1, 8, 8, "load");
  set(0x0a, "LD", "LD A,(BC)", 1, 8, 8, "load");
  set(0x1a, "LD", "LD A,(DE)", 1, 8, 8, "load");
  set(0x2a, "LD", "LD A,(HL+)", 1, 8, 8, "load");
  set(0x3a, "LD", "LD A,(HL-)", 1, 8, 8, "load");
  set(0x08, "LD", "LD (a16),SP", 3, 20, 20, "load16");
  set(0xea, "LD", "LD (a16),A", 3, 16, 16, "load");
  set(0xfa, "LD", "LD A,(a16)", 3, 16, 16, "load");
  set(0xe0, "LDH", "LDH (a8),A", 2, 12, 12, "load");
  set(0xf0, "LDH", "LDH A,(a8)", 2, 12, 12, "load");
  set(0xe2, "LD", "LD (C),A", 1, 8, 8, "load");
  set(0xf2, "LD", "LD A,(C)", 1, 8, 8, "load");
  set(0xf8, "LD", "LD HL,SP+e8", 2, 12, 12, "load16");
  set(0xf9, "LD", "LD SP,HL", 1, 8, 8, "load16");
  set(0xe8, "ADD", "ADD SP,e8", 2, 16, 16, "alu16");
  for (let reg = 0; reg < 8; reg += 1) {
    const name = REG_NAMES[reg];
    const memoryCycles = reg === 6 ? 12 : 4;
    set(0x04 + reg * 8, "INC", `INC ${name}`, 1, memoryCycles, memoryCycles, "alu8");
    set(0x05 + reg * 8, "DEC", `DEC ${name}`, 1, memoryCycles, memoryCycles, "alu8");
    const immediateCycles = reg === 6 ? 12 : 8;
    set(0x06 + reg * 8, "LD", `LD ${name},d8`, 2, immediateCycles, immediateCycles, "load");
  }
  const accumulatorOps = [
    [0x07, "RLCA"],
    [0x0f, "RRCA"],
    [0x17, "RLA"],
    [0x1f, "RRA"],
    [0x27, "DAA"],
    [0x2f, "CPL"],
    [0x37, "SCF"],
    [0x3f, "CCF"],
  ];
  for (const [opcode, mnemonic] of accumulatorOps) {
    set(opcode, mnemonic, mnemonic, 1, 4, 4, "alu8");
  }
  set(0x18, "JR", "JR e8", 2, 12, 12, "jump");
  for (let cond = 0; cond < 4; cond += 1) {
    const name = CONDITION_NAMES[cond];
    set(0x20 + cond * 8, "JR", `JR ${name},e8`, 2, 8, 12, "jump");
    set(0xc0 + cond * 8, "RET", `RET ${name}`, 1, 8, 20, "return");
    set(0xc2 + cond * 8, "JP", `JP ${name},a16`, 3, 12, 16, "jump");
    set(0xc4 + cond * 8, "CALL", `CALL ${name},a16`, 3, 12, 24, "call");
  }
  set(0xc3, "JP", "JP a16", 3, 16, 16, "jump");
  set(0xe9, "JP", "JP HL", 1, 4, 4, "jump");
  set(0xc9, "RET", "RET", 1, 16, 16, "return");
  set(0xd9, "RETI", "RETI", 1, 16, 16, "return");
  set(0xcd, "CALL", "CALL a16", 3, 24, 24, "call");
  for (let vec = 0; vec < 8; vec += 1) {
    const target = vec * 8;
    const label = "$" + target.toString(16).toUpperCase().padStart(2, "0");
    set(0xc7 + vec * 8, "RST", `RST ${label}`, 1, 16, 16, "call");
  }
  for (let dst = 0; dst < 8; dst += 1) {
    for (let src = 0; src < 8; src += 1) {
      const opcode = 0x40 + dst * 8 + src;
      if (opcode === 0x76) continue;
      const cycles = dst === 6 || src === 6 ? 8 : 4;
      set(opcode, "LD", `LD ${REG_NAMES[dst]},${REG_NAMES[src]}`, 1, cycles, cycles, "load");
    }
  }
  for (let op = 0; op < 8; op += 1) {
    const mnemonic = ALU_NAMES[op];
    for (let src = 0; src < 8; src += 1) {
      const opcode = 0x80 + op * 8 + src;
      const cycles = src === 6 ? 8 : 4;
      set(opcode, mnemonic, `${mnemonic} A,${REG_NAMES[src]}`, 1, cycles, cycles, "alu8");
    }
    set(0xc6 + op * 8, mnemonic, `${mnemonic} A,d8`, 2, 8, 8, "alu8");
  }
  const illegal = [0xd3, 0xdb, 0xdd, 0xe3, 0xe4, 0xeb, 0xec, 0xed, 0xf4, 0xfc, 0xfd];
  for (const opcode of illegal) {
    const label = "$" + opcode.toString(16).toUpperCase().padStart(2, "0");
    set(opcode, "ILLEGAL", `ILLEGAL ${label}`, 1, 4, 4, "illegal");
  }
  return table;
}
function buildCbTable() {
  const table = new Array(256).fill(null);
  for (let op = 0; op < 8; op += 1) {
    for (let reg = 0; reg < 8; reg += 1) {
      const opcode = op * 8 + reg;
      const cycles = reg === 6 ? 16 : 8;
      table[opcode] = entry(CB_NAMES[op], `${CB_NAMES[op]} ${REG_NAMES[reg]}`, 2, cycles, cycles, "cb-shift");
    }
  }
  const bitKinds = [
    ["BIT", 0x40],
    ["RES", 0x80],
    ["SET", 0xc0],
  ];
  for (const [mnemonic, base] of bitKinds) {
    for (let bit = 0; bit < 8; bit += 1) {
      for (let reg = 0; reg < 8; reg += 1) {
        const opcode = base + bit * 8 + reg;
        let cycles = 8;
        if (reg === 6) cycles = mnemonic === "BIT" ? 12 : 16;
        table[opcode] = entry(mnemonic, `${mnemonic} ${bit},${REG_NAMES[reg]}`, 2, cycles, cycles, "cb-bit");
      }
    }
  }
  return table;
}
export const OPCODES = Object.freeze(buildMainTable());
export const CB_OPCODES = Object.freeze(buildCbTable());
export function opcodeInfo(opcode) {
  return OPCODES[opcode & 0xff];
}
export function cbOpcodeInfo(opcode) {
  return CB_OPCODES[opcode & 0xff];
}
export function isIllegalOpcode(opcode) {
  return OPCODES[opcode & 0xff].kind === "illegal";
}
export function instructionLength(opcode, secondByte = 0) {
  if ((opcode & 0xff) === 0xcb) return CB_OPCODES[secondByte & 0xff].bytes;
  return OPCODES[opcode & 0xff].bytes;
}
export function instructionCycles(opcode, secondByte = 0, taken = false) {
  if ((opcode & 0xff) === 0xcb) return CB_OPCODES[secondByte & 0xff].cycles;
  const info = OPCODES[opcode & 0xff];
  return taken ? info.cyclesTaken : info.cycles;
}
export function normalizePattern(pattern) {
  return String(pattern)
    .toUpperCase()
    .replace(/\s+/g, " ")
    .replace(/\s*,\s*/g, ",")
    .replace(/\(\s+/g, "(")
    .replace(/\s+\)/g, ")")
    .trim();
}
function buildPatternIndex() {
  const index = new Map();
  for (let opcode = 0; opcode < 256; opcode += 1) {
    const info = OPCODES[opcode];
    if (info.kind === "illegal" || info.kind === "prefix") continue;
    index.set(normalizePattern(info.pattern), { opcode, cb: false, info });
  }
  for (let opcode = 0; opcode < 256; opcode += 1) {
    const info = CB_OPCODES[opcode];
    index.set(normalizePattern(info.pattern), { opcode, cb: true, info });
  }
  index.set("JP (HL)", { opcode: 0xe9, cb: false, info: OPCODES[0xe9] });
  index.set("LD (HL),A", { opcode: 0x77, cb: false, info: OPCODES[0x77] });
  index.set("LD A,(HL)", { opcode: 0x7e, cb: false, info: OPCODES[0x7e] });
  for (let op = 0; op < 8; op += 1) {
    const mnemonic = ALU_NAMES[op];
    for (let src = 0; src < 8; src += 1) {
      const opcode = 0x80 + op * 8 + src;
      index.set(`${mnemonic} ${REG_NAMES[src]}`, { opcode, cb: false, info: OPCODES[opcode] });
    }
    const immOpcode = 0xc6 + op * 8;
    index.set(`${mnemonic} D8`, { opcode: immOpcode, cb: false, info: OPCODES[immOpcode] });
  }
  return index;
}
export const PATTERN_INDEX = buildPatternIndex();
export function lookupPattern(pattern) {
  return PATTERN_INDEX.get(normalizePattern(pattern)) ?? null;
}
export function allMnemonics() {
  const names = new Set();
  for (const info of OPCODES) names.add(info.mnemonic);
  for (const info of CB_OPCODES) names.add(info.mnemonic);
  return [...names].sort();
}
export function opcodesByKind(kind) {
  const result = [];
  for (let opcode = 0; opcode < 256; opcode += 1) {
    if (OPCODES[opcode].kind === kind) result.push(opcode);
  }
  return result;
}
export function describeOpcode(opcode, cb = false) {
  const info = cb ? CB_OPCODES[opcode & 0xff] : OPCODES[opcode & 0xff];
  const prefix = cb ? "CB " : "";
  const code = prefix + (opcode & 0xff).toString(16).toUpperCase().padStart(2, "0");
  return `${code} ${info.pattern} (${info.bytes}B, ${info.cycles}T)`;
}
