import { OPCODES } from "./opcodes.mjs";

function hex(value, width) {
  return value.toString(16).toUpperCase().padStart(width, "0");
}

export function formatOperand(op, bytes, pc) {
  const b1 = bytes[1] ?? 0;
  const word = b1 | ((bytes[2] ?? 0) << 8);
  switch (op.mode) {
    case "imp":
      return "";
    case "acc":
      return "A";
    case "imm":
      return `#$${hex(b1, 2)}`;
    case "zp":
      return `$${hex(b1, 2)}`;
    case "zpx":
      return `$${hex(b1, 2)},X`;
    case "zpy":
      return `$${hex(b1, 2)},Y`;
    case "abs":
      return `$${hex(word, 4)}`;
    case "abx":
      return `$${hex(word, 4)},X`;
    case "aby":
      return `$${hex(word, 4)},Y`;
    case "ind":
      return `($${hex(word, 4)})`;
    case "izx":
      return `($${hex(b1, 2)},X)`;
    case "izy":
      return `($${hex(b1, 2)}),Y`;
    case "rel": {
      const signed = b1 & 0x80 ? b1 - 0x100 : b1;
      const target = (pc + 2 + signed) & 0xffff;
      return `$${hex(target, 4)}`;
    }
    default:
      return "";
  }
}

export function disassembleOne(readByte, pc) {
  const opcode = readByte(pc & 0xffff) & 0xff;
  const op = OPCODES[opcode];
  if (!op) {
    return {
      pc: pc & 0xffff,
      opcode,
      mnemonic: ".BYTE",
      operand: `$${hex(opcode, 2)}`,
      text: `.BYTE $${hex(opcode, 2)}`,
      size: 1,
      cycles: 0,
      illegal: true,
      bytes: [opcode],
    };
  }
  const bytes = [];
  for (let i = 0; i < op.size; i += 1) {
    bytes.push(readByte((pc + i) & 0xffff) & 0xff);
  }
  const operand = formatOperand(op, bytes, pc);
  const text = operand ? `${op.mnemonic} ${operand}` : op.mnemonic;
  return {
    pc: pc & 0xffff,
    opcode,
    mnemonic: op.mnemonic,
    mode: op.mode,
    operand,
    text,
    size: op.size,
    cycles: op.cycles,
    pageCross: op.pageCross,
    illegal: false,
    bytes,
  };
}

export function disassembleBytes(bytes, origin = 0x8000, maxInstructions = Infinity) {
  const results = [];
  let offset = 0;
  while (offset < bytes.length && results.length < maxInstructions) {
    const pc = (origin + offset) & 0xffff;
    const instruction = disassembleOne(
      (address) => bytes[(address - origin + 0x10000) % 0x10000] ?? 0,
      pc,
    );
    results.push(instruction);
    offset += instruction.size;
  }
  return results;
}

export function formatDisassembly(instructions) {
  const lines = [];
  for (const instruction of instructions) {
    const byteText = instruction.bytes
      .map((byte) => hex(byte, 2))
      .join(" ")
      .padEnd(8, " ");
    lines.push(`$${hex(instruction.pc, 4)}  ${byteText}  ${instruction.text}`);
  }
  return lines.join("\n");
}

export function disassembleToText(bytes, origin = 0x8000) {
  return formatDisassembly(disassembleBytes(bytes, origin));
}
