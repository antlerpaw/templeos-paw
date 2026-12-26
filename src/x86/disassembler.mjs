import {
  ALU_NAMES, CONDITION_NAMES, REG16_NAMES, REG8_NAMES, SEG_NAMES, hex,
  signExtend8, toSigned,
} from "./core.mjs";

const SHIFT_NAMES = ["rol", "ror", "rcl", "rcr", "shl", "shr", "sal", "sar"];
const GROUP_F6 = ["test", "test", "not", "neg", "mul", "imul", "div", "idiv"];
const RM_TEXT = [
  "bx+si", "bx+di", "bp+si", "bp+di", "si", "di", "bp", "bx",
];
class Reader {
  constructor(bytes, address) {
    this.bytes = bytes;
    this.address = address;
    this.position = 0;
  }
  get remaining() {
    return this.bytes.length - this.position;
  }
  next8() {
    if (this.position >= this.bytes.length) {
      throw new RangeError("truncated instruction");
    }
    const value = this.bytes[this.position];
    this.position += 1;
    return value;
  }
  next16() {
    const low = this.next8();
    const high = this.next8();
    return low | (high << 8);
  }
  peek8() {
    return this.bytes[this.position] ?? 0;
  }
}
function formatImm(value, size) {
  return `0x${hex(value & (size === 8 ? 0xff : 0xffff), size === 8 ? 2 : 4)}`;
}
function formatSigned(value) {
  if (value >= 0) return `+0x${hex(value, 2)}`;
  return `-0x${hex(-value, 2)}`;
}
export class Disassembler {
  decodeModRm(reader, size, segmentOverride) {
    const byte = reader.next8();
    const mod = (byte >> 6) & 3;
    const reg = (byte >> 3) & 7;
    const rm = byte & 7;
    const prefix = segmentOverride ? `${segmentOverride}:` : "";
    let rmText;
    if (mod === 3) {
      rmText = size === 8 ? REG8_NAMES[rm] : REG16_NAMES[rm];
    } else if (mod === 0 && rm === 6) {
      rmText = `${prefix}[0x${hex(reader.next16())}]`;
    } else {
      let inside = RM_TEXT[rm];
      if (mod === 1) {
        const displacement = signExtend8(reader.next8());
        if (displacement !== 0) {
          inside += formatSigned(displacement);
        }
      } else if (mod === 2) {
        const displacement = toSigned(reader.next16(), 16);
        if (displacement !== 0) {
          inside += formatSigned(displacement);
        }
      }
      rmText = `${prefix}[${inside}]`;
    }
    return {
      mod, reg, rm, rmText,
      regText: size === 8 ? REG8_NAMES[reg] : REG16_NAMES[reg],
      isMemory: mod !== 3,
    };
  }
  decodeOne(bytes, address = 0) {
    const reader = new Reader(bytes, address);
    const prefixes = [];
    let segmentOverride = null;
    let opcode = reader.next8();
    while ([0xf0, 0xf2, 0xf3, 0x26, 0x2e, 0x36, 0x3e].includes(opcode)) {
      if (opcode === 0xf3) prefixes.push("rep");
      if (opcode === 0xf2) prefixes.push("repne");
      if (opcode === 0xf0) prefixes.push("lock");
      if (opcode === 0x26) segmentOverride = "es";
      if (opcode === 0x2e) segmentOverride = "cs";
      if (opcode === 0x36) segmentOverride = "ss";
      if (opcode === 0x3e) segmentOverride = "ds";
      opcode = reader.next8();
    }
    const result = this.decodeOpcode(reader, opcode, segmentOverride, address);
    const length = reader.position;
    const prefixText = prefixes.length > 0 ? `${prefixes.join(" ")} ` : "";
    return {
      address,
      length,
      bytes: Array.from(bytes.slice(0, length)),
      opcode,
      mnemonic: result.mnemonic,
      operands: result.operands ?? [],
      text: `${prefixText}${result.mnemonic}` +
        (result.operands && result.operands.length > 0
          ? ` ${result.operands.join(", ")}` : ""),
    };
  }
  decodeOpcode(reader, opcode, segmentOverride, address) {
    if (opcode <= 0x3d && (opcode & 7) <= 5) {
      const operation = ALU_NAMES[(opcode >> 3) & 7];
      const form = opcode & 7;
      if (form <= 3) {
        const size = form % 2 === 0 ? 8 : 16;
        const decoded = this.decodeModRm(reader, size, segmentOverride);
        if (form <= 1) {
          return { mnemonic: operation, operands: [decoded.rmText, decoded.regText] };
        }
        return { mnemonic: operation, operands: [decoded.regText, decoded.rmText] };
      }
      if (form === 4) {
        return { mnemonic: operation, operands: ["al", formatImm(reader.next8(), 8)] };
      }
      return { mnemonic: operation, operands: ["ax", formatImm(reader.next16(), 16)] };
    }
    if (opcode >= 0x40 && opcode <= 0x47) {
      return { mnemonic: "inc", operands: [REG16_NAMES[opcode - 0x40]] };
    }
    if (opcode >= 0x48 && opcode <= 0x4f) {
      return { mnemonic: "dec", operands: [REG16_NAMES[opcode - 0x48]] };
    }
    if (opcode >= 0x50 && opcode <= 0x57) {
      return { mnemonic: "push", operands: [REG16_NAMES[opcode - 0x50]] };
    }
    if (opcode >= 0x58 && opcode <= 0x5f) {
      return { mnemonic: "pop", operands: [REG16_NAMES[opcode - 0x58]] };
    }
    if (opcode >= 0x70 && opcode <= 0x7f) {
      const displacement = signExtend8(reader.next8());
      const target = (address + reader.position + displacement) & 0xffff;
      return {
        mnemonic: `j${CONDITION_NAMES[opcode & 0x0f]}`,
        operands: [`0x${hex(target)}`],
      };
    }
    if (opcode >= 0x91 && opcode <= 0x97) {
      return { mnemonic: "xchg", operands: ["ax", REG16_NAMES[opcode - 0x90]] };
    }
    if (opcode >= 0xb0 && opcode <= 0xb7) {
      return {
        mnemonic: "mov",
        operands: [REG8_NAMES[opcode - 0xb0], formatImm(reader.next8(), 8)],
      };
    }
    if (opcode >= 0xb8 && opcode <= 0xbf) {
      return {
        mnemonic: "mov",
        operands: [REG16_NAMES[opcode - 0xb8], formatImm(reader.next16(), 16)],
      };
    }
    switch (opcode) {
      case 0x06: return { mnemonic: "push", operands: ["es"] };
      case 0x07: return { mnemonic: "pop", operands: ["es"] };
      case 0x0e: return { mnemonic: "push", operands: ["cs"] };
      case 0x16: return { mnemonic: "push", operands: ["ss"] };
      case 0x17: return { mnemonic: "pop", operands: ["ss"] };
      case 0x1e: return { mnemonic: "push", operands: ["ds"] };
      case 0x1f: return { mnemonic: "pop", operands: ["ds"] };
      case 0x27: return { mnemonic: "daa", operands: [] };
      case 0x2f: return { mnemonic: "das", operands: [] };
      case 0x37: return { mnemonic: "aaa", operands: [] };
      case 0x3f: return { mnemonic: "aas", operands: [] };
      case 0x60: return { mnemonic: "pusha", operands: [] };
      case 0x61: return { mnemonic: "popa", operands: [] };
      case 0x68: return { mnemonic: "push", operands: [formatImm(reader.next16(), 16)] };
      case 0x69: case 0x6b: {
        const decoded = this.decodeModRm(reader, 16, segmentOverride);
        const immediate = opcode === 0x69 ? reader.next16() :
          signExtend8(reader.next8()) & 0xffff;
        return {
          mnemonic: "imul",
          operands: [decoded.regText, decoded.rmText, formatImm(immediate, 16)],
        };
      }
      case 0x6a: {
        const value = signExtend8(reader.next8()) & 0xffff;
        return { mnemonic: "push", operands: [formatImm(value, 16)] };
      }
      case 0x80: case 0x81: case 0x82: case 0x83: {
        const size = opcode === 0x81 || opcode === 0x83 ? 16 : 8;
        const decoded = this.decodeModRm(reader, size, segmentOverride);
        let immediate;
        if (opcode === 0x81) immediate = reader.next16();
        else if (opcode === 0x83) immediate = signExtend8(reader.next8()) & 0xffff;
        else immediate = reader.next8();
        const sizeWord = decoded.isMemory ? `${size === 8 ? "byte" : "word"} ` : "";
        return {
          mnemonic: ALU_NAMES[decoded.reg],
          operands: [`${sizeWord}${decoded.rmText}`, formatImm(immediate, size)],
        };
      }
      case 0x84: case 0x85: {
        const size = opcode === 0x84 ? 8 : 16;
        const decoded = this.decodeModRm(reader, size, segmentOverride);
        return { mnemonic: "test", operands: [decoded.rmText, decoded.regText] };
      }
      case 0x86: case 0x87: {
        const size = opcode === 0x86 ? 8 : 16;
        const decoded = this.decodeModRm(reader, size, segmentOverride);
        return { mnemonic: "xchg", operands: [decoded.rmText, decoded.regText] };
      }
      case 0x88: case 0x89: case 0x8a: case 0x8b: {
        const size = opcode === 0x88 || opcode === 0x8a ? 8 : 16;
        const decoded = this.decodeModRm(reader, size, segmentOverride);
        if (opcode === 0x88 || opcode === 0x89) {
          return { mnemonic: "mov", operands: [decoded.rmText, decoded.regText] };
        }
        return { mnemonic: "mov", operands: [decoded.regText, decoded.rmText] };
      }
      case 0x8c: {
        const decoded = this.decodeModRm(reader, 16, segmentOverride);
        return { mnemonic: "mov", operands: [decoded.rmText, SEG_NAMES[decoded.reg & 3]] };
      }
      case 0x8d: {
        const decoded = this.decodeModRm(reader, 16, segmentOverride);
        return { mnemonic: "lea", operands: [decoded.regText, decoded.rmText] };
      }
      case 0x8e: {
        const decoded = this.decodeModRm(reader, 16, segmentOverride);
        return { mnemonic: "mov", operands: [SEG_NAMES[decoded.reg & 3], decoded.rmText] };
      }
      case 0x8f: {
        const decoded = this.decodeModRm(reader, 16, segmentOverride);
        return { mnemonic: "pop", operands: [decoded.rmText] };
      }
      case 0x90: return { mnemonic: "nop", operands: [] };
      case 0x98: return { mnemonic: "cbw", operands: [] };
      case 0x99: return { mnemonic: "cwd", operands: [] };
      case 0x9a: {
        const offset = reader.next16();
        const segment = reader.next16();
        return { mnemonic: "call", operands: [`0x${hex(segment)}:0x${hex(offset)}`] };
      }
      case 0x9b: return { mnemonic: "wait", operands: [] };
      case 0x9c: return { mnemonic: "pushf", operands: [] };
      case 0x9d: return { mnemonic: "popf", operands: [] };
      case 0x9e: return { mnemonic: "sahf", operands: [] };
      case 0x9f: return { mnemonic: "lahf", operands: [] };
      case 0xa0: case 0xa1: case 0xa2: case 0xa3: {
        const offset = reader.next16();
        const prefix = segmentOverride ? `${segmentOverride}:` : "";
        const memory = `${prefix}[0x${hex(offset)}]`;
        const accumulator = opcode === 0xa0 || opcode === 0xa2 ? "al" : "ax";
        if (opcode === 0xa0 || opcode === 0xa1) {
          return { mnemonic: "mov", operands: [accumulator, memory] };
        }
        return { mnemonic: "mov", operands: [memory, accumulator] };
      }
      case 0xa4: return { mnemonic: "movsb", operands: [] };
      case 0xa5: return { mnemonic: "movsw", operands: [] };
      case 0xa6: return { mnemonic: "cmpsb", operands: [] };
      case 0xa7: return { mnemonic: "cmpsw", operands: [] };
      case 0xa8: return { mnemonic: "test", operands: ["al", formatImm(reader.next8(), 8)] };
      case 0xa9: return { mnemonic: "test", operands: ["ax", formatImm(reader.next16(), 16)] };
      case 0xaa: return { mnemonic: "stosb", operands: [] };
      case 0xab: return { mnemonic: "stosw", operands: [] };
      case 0xac: return { mnemonic: "lodsb", operands: [] };
      case 0xad: return { mnemonic: "lodsw", operands: [] };
      case 0xae: return { mnemonic: "scasb", operands: [] };
      case 0xaf: return { mnemonic: "scasw", operands: [] };
      case 0xc0: case 0xc1: {
        const size = opcode === 0xc0 ? 8 : 16;
        const decoded = this.decodeModRm(reader, size, segmentOverride);
        const count = reader.next8();
        const sizeWord = decoded.isMemory ? `${size === 8 ? "byte" : "word"} ` : "";
        return {
          mnemonic: SHIFT_NAMES[decoded.reg],
          operands: [`${sizeWord}${decoded.rmText}`, formatImm(count, 8)],
        };
      }
      case 0xc2: return { mnemonic: "ret", operands: [formatImm(reader.next16(), 16)] };
      case 0xc3: return { mnemonic: "ret", operands: [] };
      case 0xc4: case 0xc5: {
        const decoded = this.decodeModRm(reader, 16, segmentOverride);
        return {
          mnemonic: opcode === 0xc4 ? "les" : "lds",
          operands: [decoded.regText, decoded.rmText],
        };
      }
      case 0xc6: case 0xc7: {
        const size = opcode === 0xc6 ? 8 : 16;
        const decoded = this.decodeModRm(reader, size, segmentOverride);
        const immediate = size === 8 ? reader.next8() : reader.next16();
        const sizeWord = decoded.isMemory ? `${size === 8 ? "byte" : "word"} ` : "";
        return {
          mnemonic: "mov",
          operands: [`${sizeWord}${decoded.rmText}`, formatImm(immediate, size)],
        };
      }
      case 0xc8: {
        const frame = reader.next16();
        const level = reader.next8();
        return { mnemonic: "enter", operands: [formatImm(frame, 16), formatImm(level, 8)] };
      }
      case 0xc9: return { mnemonic: "leave", operands: [] };
      case 0xca: return { mnemonic: "retf", operands: [formatImm(reader.next16(), 16)] };
      case 0xcb: return { mnemonic: "retf", operands: [] };
      case 0xcc: return { mnemonic: "int3", operands: [] };
      case 0xcd: return { mnemonic: "int", operands: [formatImm(reader.next8(), 8)] };
      case 0xce: return { mnemonic: "into", operands: [] };
      case 0xcf: return { mnemonic: "iret", operands: [] };
      case 0xd0: case 0xd1: case 0xd2: case 0xd3: {
        const size = opcode === 0xd0 || opcode === 0xd2 ? 8 : 16;
        const decoded = this.decodeModRm(reader, size, segmentOverride);
        const count = opcode <= 0xd1 ? "0x01" : "cl";
        const sizeWord = decoded.isMemory ? `${size === 8 ? "byte" : "word"} ` : "";
        return {
          mnemonic: SHIFT_NAMES[decoded.reg],
          operands: [`${sizeWord}${decoded.rmText}`, count],
        };
      }
      case 0xd4: return { mnemonic: "aam", operands: [formatImm(reader.next8(), 8)] };
      case 0xd5: return { mnemonic: "aad", operands: [formatImm(reader.next8(), 8)] };
      case 0xd7: return { mnemonic: "xlat", operands: [] };
      case 0xe0: case 0xe1: case 0xe2: case 0xe3: {
        const names = { 0xe0: "loopne", 0xe1: "loope", 0xe2: "loop", 0xe3: "jcxz" };
        const displacement = signExtend8(reader.next8());
        const target = (address + reader.position + displacement) & 0xffff;
        return { mnemonic: names[opcode], operands: [`0x${hex(target)}`] };
      }
      case 0xe4: return { mnemonic: "in", operands: ["al", formatImm(reader.next8(), 8)] };
      case 0xe5: return { mnemonic: "in", operands: ["ax", formatImm(reader.next8(), 8)] };
      case 0xe6: return { mnemonic: "out", operands: [formatImm(reader.next8(), 8), "al"] };
      case 0xe7: return { mnemonic: "out", operands: [formatImm(reader.next8(), 8), "ax"] };
      case 0xe8: case 0xe9: {
        const displacement = toSigned(reader.next16(), 16);
        const target = (address + reader.position + displacement) & 0xffff;
        return {
          mnemonic: opcode === 0xe8 ? "call" : "jmp",
          operands: [`0x${hex(target)}`],
        };
      }
      case 0xea: {
        const offset = reader.next16();
        const segment = reader.next16();
        return { mnemonic: "jmp", operands: [`0x${hex(segment)}:0x${hex(offset)}`] };
      }
      case 0xeb: {
        const displacement = signExtend8(reader.next8());
        const target = (address + reader.position + displacement) & 0xffff;
        return { mnemonic: "jmp", operands: [`short 0x${hex(target)}`] };
      }
      case 0xec: return { mnemonic: "in", operands: ["al", "dx"] };
      case 0xed: return { mnemonic: "in", operands: ["ax", "dx"] };
      case 0xee: return { mnemonic: "out", operands: ["dx", "al"] };
      case 0xef: return { mnemonic: "out", operands: ["dx", "ax"] };
      case 0xf4: return { mnemonic: "hlt", operands: [] };
      case 0xf5: return { mnemonic: "cmc", operands: [] };
      case 0xf6: case 0xf7: {
        const size = opcode === 0xf6 ? 8 : 16;
        const decoded = this.decodeModRm(reader, size, segmentOverride);
        const sizeWord = decoded.isMemory ? `${size === 8 ? "byte" : "word"} ` : "";
        if (decoded.reg <= 1) {
          const immediate = size === 8 ? reader.next8() : reader.next16();
          return {
            mnemonic: "test",
            operands: [`${sizeWord}${decoded.rmText}`, formatImm(immediate, size)],
          };
        }
        return {
          mnemonic: GROUP_F6[decoded.reg],
          operands: [`${sizeWord}${decoded.rmText}`],
        };
      }
      case 0xf8: return { mnemonic: "clc", operands: [] };
      case 0xf9: return { mnemonic: "stc", operands: [] };
      case 0xfa: return { mnemonic: "cli", operands: [] };
      case 0xfb: return { mnemonic: "sti", operands: [] };
      case 0xfc: return { mnemonic: "cld", operands: [] };
      case 0xfd: return { mnemonic: "std", operands: [] };
      case 0xfe: {
        const decoded = this.decodeModRm(reader, 8, segmentOverride);
        const sizeWord = decoded.isMemory ? "byte " : "";
        const names = ["inc", "dec"];
        return {
          mnemonic: names[decoded.reg] ?? `db 0xfe`,
          operands: [`${sizeWord}${decoded.rmText}`],
        };
      }
      case 0xff: {
        const decoded = this.decodeModRm(reader, 16, segmentOverride);
        const names = ["inc", "dec", "call", "call far", "jmp", "jmp far", "push"];
        const sizeWord = decoded.isMemory && decoded.reg <= 1 ? "word " : "";
        const mnemonic = names[decoded.reg] ?? "db 0xff";
        const operandPrefix = decoded.reg === 3 || decoded.reg === 5 ? "far " : "";
        return {
          mnemonic,
          operands: [`${operandPrefix}${sizeWord}${decoded.rmText}`],
        };
      }
      default:
        return { mnemonic: "db", operands: [formatImm(opcode, 8)] };
    }
  }
  disassemble(bytes, address = 0, maxInstructions = Infinity) {
    const instructions = [];
    let offset = 0;
    while (offset < bytes.length && instructions.length < maxInstructions) {
      const instruction = this.decodeOne(bytes.slice(offset), (address + offset) & 0xffff);
      instructions.push(instruction);
      offset += Math.max(1, instruction.length);
    }
    return instructions;
  }
  formatListing(bytes, address = 0) {
    return this.disassemble(bytes, address).map((instruction) => {
      const byteText = instruction.bytes
        .map((byte) => hex(byte, 2)).join(" ").padEnd(17, " ");
      return `${hex(instruction.address)}  ${byteText}  ${instruction.text}`;
    }).join("\n");
  }
}
export function disassemble(bytes, address = 0) {
  return new Disassembler().disassemble(bytes, address);
}
export function disassembleOne(bytes, address = 0) {
  return new Disassembler().decodeOne(bytes, address);
}
