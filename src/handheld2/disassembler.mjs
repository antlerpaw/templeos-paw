import { bytesToHex, hex, hexByte, hexWord, signExtend8 } from "./constants.mjs";
import { CB_OPCODES, OPCODES } from "./opcodes.mjs";
export function disassembleOne(readByte, address) {
  const opcode = readByte(address) & 0xff;
  if (opcode === 0xcb) {
    const second = readByte((address + 1) & 0xffff) & 0xff;
    const info = CB_OPCODES[second];
    return {
      address,
      opcode,
      cbOpcode: second,
      bytes: new Uint8Array([opcode, second]),
      length: 2,
      mnemonic: info.mnemonic,
      text: info.pattern,
      cycles: info.cycles,
      cyclesTaken: info.cyclesTaken,
      kind: info.kind,
      target: null,
    };
  }
  const info = OPCODES[opcode];
  const bytes = new Uint8Array(info.bytes);
  for (let i = 0; i < info.bytes; i += 1) {
    bytes[i] = readByte((address + i) & 0xffff) & 0xff;
  }
  let text = info.pattern;
  let target = null;
  if (info.pattern.includes("d16") || info.pattern.includes("a16")) {
    const word = bytes[1] | (bytes[2] << 8);
    text = text.replace("d16", hexWord(word)).replace("a16", hexWord(word));
    if (info.kind === "jump" || info.kind === "call") target = word;
  } else if (info.pattern.includes("d8")) {
    text = text.replace("d8", hexByte(bytes[1]));
  } else if (info.pattern.includes("(a8)")) {
    text = text.replace("(a8)", `(${hexWord(0xff00 + bytes[1])})`);
  } else if (info.pattern.includes("e8")) {
    const offset = signExtend8(bytes[1]);
    if (info.mnemonic === "JR") {
      target = (address + info.bytes + offset) & 0xffff;
      text = text.replace("e8", hexWord(target));
    } else if (info.pattern.includes("SP+e8")) {
      const sign = offset < 0 ? "-" : "+";
      text = text.replace("SP+e8", `SP${sign}${Math.abs(offset)}`);
    } else {
      text = text.replace("e8", offset < 0 ? `-${Math.abs(offset)}` : `${offset}`);
    }
  }
  if (info.mnemonic === "RST") target = opcode & 0x38;
  return {
    address,
    opcode,
    cbOpcode: null,
    bytes,
    length: info.bytes,
    mnemonic: info.mnemonic,
    text,
    cycles: info.cycles,
    cyclesTaken: info.cyclesTaken,
    kind: info.kind,
    target,
  };
}
export function disassembleBytes(bytes, startAddress = 0, maxInstructions = Infinity) {
  const source = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const readByte = (address) => {
    const offset = address - startAddress;
    return offset >= 0 && offset < source.length ? source[offset] : 0;
  };
  const instructions = [];
  let address = startAddress;
  while (address - startAddress < source.length && instructions.length < maxInstructions) {
    const instruction = disassembleOne(readByte, address);
    instructions.push(instruction);
    address += Math.max(1, instruction.length);
  }
  return instructions;
}
export function disassembleMemory(bus, startAddress, count = 16) {
  const instructions = [];
  let address = startAddress & 0xffff;
  for (let i = 0; i < count; i += 1) {
    const instruction = disassembleOne((addr) => bus.readRaw(addr), address);
    instructions.push(instruction);
    address = (address + Math.max(1, instruction.length)) & 0xffff;
  }
  return instructions;
}
export function formatInstruction(instruction, options = {}) {
  const addressPart = options.showAddress === false ? "" : `$${hex(instruction.address, 4)}  `;
  const bytesPart = options.showBytes === false
    ? ""
    : `${bytesToHex(instruction.bytes).padEnd(8)}  `;
  const cyclesPart = options.showCycles
    ? `  ; ${instruction.cycles}${instruction.cyclesTaken !== instruction.cycles ? "/" + instruction.cyclesTaken : ""}T`
    : "";
  const labelPart = options.label ? `${options.label}: ` : "";
  return `${addressPart}${bytesPart}${labelPart}${instruction.text}${cyclesPart}`;
}
export function formatDisassembly(instructions, options = {}) {
  const targets = new Set();
  if (options.labels !== false) {
    const addresses = new Set(instructions.map((instruction) => instruction.address));
    for (const instruction of instructions) {
      if (instruction.target !== null && addresses.has(instruction.target)) {
        targets.add(instruction.target);
      }
    }
  }
  const lines = [];
  for (const instruction of instructions) {
    if (targets.has(instruction.address)) {
      lines.push(`loc_${hex(instruction.address, 4)}:`);
    }
    let text = instruction.text;
    if (instruction.target !== null && targets.has(instruction.target)) {
      text = text.replace(hexWord(instruction.target), `loc_${hex(instruction.target, 4)}`);
    }
    lines.push(formatInstruction({ ...instruction, text }, options));
  }
  return lines.join("\n");
}
export function traceLine(cpu, bus) {
  const instruction = disassembleOne((addr) => bus.readRaw(addr), cpu.pc);
  return `$${hex(cpu.pc, 4)}  ${bytesToHex(instruction.bytes).padEnd(8)}  ${instruction.text.padEnd(18)} ${cpu.formatState()}`;
}
export function isBranchInstruction(instruction) {
  return instruction.kind === "jump" || instruction.kind === "call" || instruction.kind === "return";
}
export function isCallInstruction(instruction) {
  return instruction.mnemonic === "CALL" || instruction.mnemonic === "RST";
}
export function isReturnInstruction(instruction) {
  return instruction.mnemonic === "RET" || instruction.mnemonic === "RETI";
}
export function nextSequentialAddress(instruction) {
  return (instruction.address + instruction.length) & 0xffff;
}
export function analyzeControlFlow(instructions) {
  const calls = [];
  const jumps = [];
  const returns = [];
  const targets = new Set();
  for (const instruction of instructions) {
    if (instruction.target !== null) targets.add(instruction.target);
    if (isCallInstruction(instruction)) calls.push(instruction);
    else if (instruction.kind === "jump") jumps.push(instruction);
    else if (isReturnInstruction(instruction)) returns.push(instruction);
  }
  return {
    instructionCount: instructions.length,
    calls,
    jumps,
    returns,
    targets: [...targets].sort((a, b) => a - b),
    totalMinCycles: instructions.reduce((sum, item) => sum + item.cycles, 0),
    totalMaxCycles: instructions.reduce((sum, item) => sum + item.cyclesTaken, 0),
  };
}
export function findBytePattern(bytes, pattern) {
  const source = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const needle = pattern instanceof Uint8Array ? pattern : new Uint8Array(pattern);
  const matches = [];
  if (needle.length === 0 || needle.length > source.length) return matches;
  for (let offset = 0; offset <= source.length - needle.length; offset += 1) {
    let matched = true;
    for (let i = 0; i < needle.length; i += 1) {
      if (source[offset + i] !== needle[i]) {
        matched = false;
        break;
      }
    }
    if (matched) matches.push(offset);
  }
  return matches;
}
export function hexDump(bytes, startAddress = 0, bytesPerLine = 16) {
  const source = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const lines = [];
  for (let offset = 0; offset < source.length; offset += bytesPerLine) {
    const chunk = source.subarray(offset, Math.min(source.length, offset + bytesPerLine));
    const hexPart = bytesToHex(chunk).padEnd(bytesPerLine * 3 - 1);
    let ascii = "";
    for (const byte of chunk) {
      ascii += byte >= 32 && byte < 127 ? String.fromCharCode(byte) : ".";
    }
    lines.push(`$${hex((startAddress + offset) & 0xffff, 4)}  ${hexPart}  |${ascii}|`);
  }
  return lines.join("\n");
}
