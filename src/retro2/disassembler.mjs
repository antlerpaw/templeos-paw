import { U8, hex8, hex16, s8 } from "./util.mjs";
import { OPCODE_BY_CODE } from "./cpu.mjs";
export function formatOperand(entry, operandBytes, address, labels = new Map()) {
  const mode = entry.mode;
  if (mode === "imp") return "";
  if (mode === "acc") return "A";
  if (mode === "imm8") return `#$${hex8(operandBytes[0])}`;
  if (mode === "imm16") {
    const value = operandBytes[0] | (operandBytes[1] << 8);
    const label = labels.get(value);
    return label ? `#${label}` : `#$${hex16(value)}`;
  }
  if (mode === "zp") return `$${hex8(operandBytes[0])}`;
  if (mode === "zpx") return `$${hex8(operandBytes[0])},X`;
  if (mode === "zpy") return `$${hex8(operandBytes[0])},Y`;
  if (mode === "port") return `$${hex8(operandBytes[0])}`;
  if (mode === "rel") {
    const target = (address + entry.size + s8(operandBytes[0])) & 0xffff;
    const label = labels.get(target);
    return label || `$${hex16(target)}`;
  }
  const value = operandBytes[0] | (operandBytes[1] << 8);
  const label = labels.get(value);
  const base = label || `$${hex16(value)}`;
  if (mode === "abs") return base;
  if (mode === "absx") return `${base},X`;
  if (mode === "absy") return `${base},Y`;
  if (mode === "ind") return `(${base})`;
  if (mode === "indx") return `($${hex8(operandBytes[0])},X)`;
  if (mode === "indy") return `($${hex8(operandBytes[0])}),Y`;
  return base;
}
export function decodeAt(readByte, address, labels = new Map()) {
  const opcode = readByte(address) & U8;
  const entry = OPCODE_BY_CODE.get(opcode);
  if (!entry) {
    return {
      address, opcode, entry: null, size: 1, mnemonic: ".byte",
      operand: `$${hex8(opcode)}`, bytes: [opcode], cycles: 0,
      text: `.byte $${hex8(opcode)}`, isBranch: false, isJump: false, isCall: false, isReturn: false,
    };
  }
  const bytes = [opcode];
  const operandBytes = [];
  for (let i = 1; i < entry.size; i += 1) {
    const byte = readByte((address + i) & 0xffff) & U8;
    bytes.push(byte);
    operandBytes.push(byte);
  }
  const operand = formatOperand(entry, operandBytes, address, labels);
  let target = null;
  if (entry.mode === "rel") target = (address + entry.size + s8(operandBytes[0])) & 0xffff;
  if ((entry.mode === "abs" || entry.mode === "ind") && operandBytes.length === 2) {
    target = operandBytes[0] | (operandBytes[1] << 8);
  }
  const branchMnemonics = ["BEQ", "BNE", "BCS", "BCC", "BMI", "BPL", "BVS", "BVC", "BRA"];
  return {
    address,
    opcode,
    entry,
    size: entry.size,
    mnemonic: entry.mnemonic,
    operand,
    operandBytes,
    bytes,
    cycles: entry.cycles,
    target,
    text: operand ? `${entry.mnemonic} ${operand}` : entry.mnemonic,
    isBranch: branchMnemonics.includes(entry.mnemonic),
    isJump: entry.mnemonic === "JMP",
    isCall: entry.mnemonic === "JSR",
    isReturn: entry.mnemonic === "RTS" || entry.mnemonic === "RTI",
    isHalt: entry.mnemonic === "HALT" || entry.mnemonic === "BRK",
  };
}
export function disassembleBytes(bytes, origin = 0xd000, labels = new Map()) {
  const readByte = (address) => {
    const offset = address - origin;
    if (offset < 0 || offset >= bytes.length) return 0;
    return bytes[offset];
  };
  const instructions = [];
  let address = origin;
  while (address < origin + bytes.length) {
    const decoded = decodeAt(readByte, address, labels);
    instructions.push(decoded);
    address += decoded.size;
  }
  return instructions;
}
export function formatDisassembly(instructions, options = {}) {
  const showBytes = options.showBytes !== false;
  const showCycles = options.showCycles === true;
  const labels = options.labels || new Map();
  const lines = [];
  for (const instruction of instructions) {
    const label = labels.get(instruction.address);
    if (label) lines.push(`${label}:`);
    const addressPart = `$${hex16(instruction.address)}`;
    const bytesPart = showBytes
      ? instruction.bytes.map((b) => hex8(b)).join(" ").padEnd(9, " ")
      : "";
    const cyclesPart = showCycles ? ` ; ${instruction.cycles} cyc` : "";
    lines.push(`${addressPart}  ${bytesPart} ${instruction.text}${cyclesPart}`);
  }
  return lines.join("\n");
}
export function traceRecursive(readByte, entryPoints, options = {}) {
  const maxInstructions = options.maxInstructions || 10000;
  const visited = new Map();
  const queue = [...entryPoints];
  const labels = new Map();
  let labelCounter = 0;
  const ensureLabel = (address, prefix) => {
    if (!labels.has(address)) {
      labels.set(address, `${prefix}_${hex16(address)}`);
      labelCounter += 1;
    }
  };
  for (const entry of entryPoints) ensureLabel(entry, "sub");
  while (queue.length > 0 && visited.size < maxInstructions) {
    let address = queue.shift();
    while (address !== null && !visited.has(address) && visited.size < maxInstructions) {
      const decoded = decodeAt(readByte, address);
      visited.set(address, decoded);
      if (decoded.isReturn || decoded.isHalt) {
        address = null;
        break;
      }
      if (decoded.isJump) {
        if (decoded.target !== null && decoded.entry.mode === "abs") {
          ensureLabel(decoded.target, "loc");
          queue.push(decoded.target);
        }
        address = null;
        break;
      }
      if (decoded.isCall) {
        if (decoded.target !== null) {
          ensureLabel(decoded.target, "sub");
          queue.push(decoded.target);
        }
        address = (address + decoded.size) & 0xffff;
        continue;
      }
      if (decoded.isBranch) {
        if (decoded.target !== null) {
          ensureLabel(decoded.target, "loc");
          queue.push(decoded.target);
        }
        if (decoded.mnemonic === "BRA") {
          address = null;
          break;
        }
        address = (address + decoded.size) & 0xffff;
        continue;
      }
      address = (address + decoded.size) & 0xffff;
    }
  }
  const instructions = Array.from(visited.values()).sort((a, b) => a.address - b.address);
  for (const instruction of instructions) {
    const operand = formatOperand(instruction.entry || { mode: "imp", size: 1 }, instruction.operandBytes || [], instruction.address, labels);
    instruction.operand = operand;
    instruction.text = operand ? `${instruction.mnemonic} ${operand}` : instruction.mnemonic;
  }
  return { instructions, labels, labelCount: labelCounter };
}
export function buildControlFlowGraph(instructions) {
  const byAddress = new Map(instructions.map((item) => [item.address, item]));
  const edges = [];
  for (const instruction of instructions) {
    const next = (instruction.address + instruction.size) & 0xffff;
    if (instruction.isBranch) {
      if (instruction.target !== null) edges.push({ from: instruction.address, to: instruction.target, kind: "branch" });
      if (instruction.mnemonic !== "BRA" && byAddress.has(next)) {
        edges.push({ from: instruction.address, to: next, kind: "fallthrough" });
      }
    } else if (instruction.isJump) {
      if (instruction.target !== null) edges.push({ from: instruction.address, to: instruction.target, kind: "jump" });
    } else if (instruction.isCall) {
      if (instruction.target !== null) edges.push({ from: instruction.address, to: instruction.target, kind: "call" });
      if (byAddress.has(next)) edges.push({ from: instruction.address, to: next, kind: "return-site" });
    } else if (!instruction.isReturn && !instruction.isHalt && byAddress.has(next)) {
      edges.push({ from: instruction.address, to: next, kind: "next" });
    }
  }
  return { nodes: instructions.map((item) => item.address), edges };
}
export function findBasicBlocks(instructions) {
  const leaders = new Set();
  if (instructions.length > 0) leaders.add(instructions[0].address);
  const byAddress = new Map(instructions.map((item) => [item.address, item]));
  for (const instruction of instructions) {
    if (instruction.target !== null && byAddress.has(instruction.target)) leaders.add(instruction.target);
    if (instruction.isBranch || instruction.isJump || instruction.isCall || instruction.isReturn) {
      const next = (instruction.address + instruction.size) & 0xffff;
      if (byAddress.has(next)) leaders.add(next);
    }
  }
  const blocks = [];
  let current = null;
  for (const instruction of instructions) {
    if (leaders.has(instruction.address)) {
      current = { start: instruction.address, instructions: [], end: instruction.address };
      blocks.push(current);
    }
    if (!current) {
      current = { start: instruction.address, instructions: [], end: instruction.address };
      blocks.push(current);
    }
    current.instructions.push(instruction);
    current.end = (instruction.address + instruction.size) & 0xffff;
  }
  return blocks;
}
export function estimateCycles(instructions) {
  let total = 0;
  let branches = 0;
  let calls = 0;
  for (const instruction of instructions) {
    total += instruction.cycles;
    if (instruction.isBranch) branches += 1;
    if (instruction.isCall) calls += 1;
  }
  return { total, branches, calls, count: instructions.length };
}
export function mnemonicHistogram(instructions) {
  const histogram = new Map();
  for (const instruction of instructions) {
    histogram.set(instruction.mnemonic, (histogram.get(instruction.mnemonic) || 0) + 1);
  }
  return Array.from(histogram.entries())
    .map(([mnemonic, count]) => ({ mnemonic, count }))
    .sort((a, b) => b.count - a.count);
}
export function findPattern(instructions, mnemonicSequence) {
  const hits = [];
  const wanted = mnemonicSequence.map((item) => item.toUpperCase());
  for (let i = 0; i + wanted.length <= instructions.length; i += 1) {
    let matched = true;
    for (let j = 0; j < wanted.length; j += 1) {
      if (instructions[i + j].mnemonic !== wanted[j]) {
        matched = false;
        break;
      }
    }
    if (matched) hits.push(instructions[i].address);
  }
  return hits;
}
export function annotateWithSymbols(instructions, symbols) {
  const byAddress = new Map();
  for (const [name, address] of symbols.entries()) byAddress.set(address, name);
  return instructions.map((instruction) => ({
    ...instruction,
    symbol: byAddress.get(instruction.address) || null,
    targetSymbol: instruction.target !== null ? byAddress.get(instruction.target) || null : null,
  }));
}
export function reassembleText(instructions, labels = new Map()) {
  const lines = [];
  let expectedAddress = null;
  for (const instruction of instructions) {
    if (expectedAddress === null || instruction.address !== expectedAddress) {
      lines.push(`.org $${hex16(instruction.address)}`);
    }
    const label = labels.get(instruction.address);
    if (label) lines.push(`${label}:`);
    lines.push(`  ${instruction.text}`);
    expectedAddress = (instruction.address + instruction.size) & 0xffff;
  }
  return lines.join("\n");
}
export class Disassembler {
  constructor(readByte, labels = new Map()) {
    this.readByte = readByte;
    this.labels = labels;
    this.cache = new Map();
  }
  at(address) {
    if (!this.cache.has(address)) {
      this.cache.set(address, decodeAt(this.readByte, address, this.labels));
    }
    return this.cache.get(address);
  }
  range(start, count) {
    const out = [];
    let address = start;
    for (let i = 0; i < count; i += 1) {
      const decoded = this.at(address);
      out.push(decoded);
      address = (address + decoded.size) & 0xffff;
    }
    return out;
  }
  invalidate(address) {
    if (address === undefined) this.cache.clear();
    else this.cache.delete(address);
  }
  addLabel(address, name) {
    this.labels.set(address, name);
    this.cache.clear();
  }
}
