import { OPCODE_BY_CODE, PAIR_NAMES, REG8_NAMES } from "./constants.mjs";
import { hex, hexAddr, s8 } from "./util.mjs";

const DISPLAY = {
  LD_R_N8: (o) => `LD ${o.r}, $${hex(o.n8)}`,
  LD_R_R: (o) => `LD ${o.rd}, ${o.rs}`,
  LD_R_ADDR: (o) => `LD ${o.r}, [${hexAddr(o.addr)}]`,
  LD_ADDR_R: (o) => `LD [${hexAddr(o.addr)}], ${o.r}`,
  LD_RR_N16: (o) => `LD ${o.rr}, ${hexAddr(o.n16)}`,
  LD_R_HL: (o) => `LD ${o.r}, [HL]`,
  LD_HL_R: (o) => `LD [HL], ${o.r}`,
  LD_R_HLI: (o) => `LD ${o.r}, [HL+]`,
  LD_HLI_R: (o) => `LD [HL+], ${o.r}`,
  LD_R_HLD: (o) => `LD ${o.r}, [HL-]`,
  LD_HLD_R: (o) => `LD [HL-], ${o.r}`,
  LD_SP_HL: () => "LD SP, HL",
  LD_R_DE: (o) => `LD ${o.r}, [DE]`,
  LD_DE_R: (o) => `LD [DE], ${o.r}`,
  LD_R_BC: (o) => `LD ${o.r}, [BC]`,
  LD_BC_R: (o) => `LD [BC], ${o.r}`,
  LD_ADDR_SP: (o) => `LD [${hexAddr(o.addr)}], SP`,
  LD_HL_ADDR: (o) => `LD HL, [${hexAddr(o.addr)}]`,
  LD_ADDR_HL: (o) => `LD [${hexAddr(o.addr)}], HL`,
  ADD_R: (o) => `ADD A, ${regOrMem(o.r)}`,
  ADC_R: (o) => `ADC A, ${regOrMem(o.r)}`,
  SUB_R: (o) => `SUB A, ${regOrMem(o.r)}`,
  SBC_R: (o) => `SBC A, ${regOrMem(o.r)}`,
  AND_R: (o) => `AND A, ${regOrMem(o.r)}`,
  XOR_R: (o) => `XOR A, ${regOrMem(o.r)}`,
  OR_R: (o) => `OR A, ${regOrMem(o.r)}`,
  CP_R: (o) => `CP A, ${regOrMem(o.r)}`,
  ADD_N8: (o) => `ADD A, $${hex(o.n8)}`,
  ADC_N8: (o) => `ADC A, $${hex(o.n8)}`,
  SUB_N8: (o) => `SUB A, $${hex(o.n8)}`,
  SBC_N8: (o) => `SBC A, $${hex(o.n8)}`,
  AND_N8: (o) => `AND A, $${hex(o.n8)}`,
  XOR_N8: (o) => `XOR A, $${hex(o.n8)}`,
  OR_N8: (o) => `OR A, $${hex(o.n8)}`,
  CP_N8: (o) => `CP A, $${hex(o.n8)}`,
  INC_R: (o) => `INC ${regOrMem(o.r)}`,
  DEC_R: (o) => `DEC ${regOrMem(o.r)}`,
  INC_RR: (o) => `INC ${o.rr}`,
  DEC_RR: (o) => `DEC ${o.rr}`,
  ADD_HL_RR: (o) => `ADD HL, ${o.rr}`,
  ADD_SP_E8: (o) => `ADD SP, ${s8(o.e8)}`,
  LD_HL_SP_E8: (o) => `LD HL, SP${s8(o.e8) >= 0 ? "+" : ""}${s8(o.e8)}`,
  JP_ADDR: (o) => `JP ${hexAddr(o.addr)}`,
  JP_NZ: (o) => `JP NZ, ${hexAddr(o.addr)}`,
  JP_Z: (o) => `JP Z, ${hexAddr(o.addr)}`,
  JP_NC: (o) => `JP NC, ${hexAddr(o.addr)}`,
  JP_C: (o) => `JP C, ${hexAddr(o.addr)}`,
  JP_HL: () => "JP [HL]",
  JR_REL: (o) => `JR ${hexAddr(o.target)}`,
  JR_NZ: (o) => `JR NZ, ${hexAddr(o.target)}`,
  JR_Z: (o) => `JR Z, ${hexAddr(o.target)}`,
  JR_NC: (o) => `JR NC, ${hexAddr(o.target)}`,
  JR_C: (o) => `JR C, ${hexAddr(o.target)}`,
  DJNZ: (o) => `DJNZ ${hexAddr(o.target)}`,
  LOOP_C: (o) => `LOOP ${hexAddr(o.target)}`,
  CALL_ADDR: (o) => `CALL ${hexAddr(o.addr)}`,
  CALL_NZ: (o) => `CALL NZ, ${hexAddr(o.addr)}`,
  CALL_Z: (o) => `CALL Z, ${hexAddr(o.addr)}`,
  CALL_NC: (o) => `CALL NC, ${hexAddr(o.addr)}`,
  CALL_C: (o) => `CALL C, ${hexAddr(o.addr)}`,
  RET_NZ: () => "RET NZ",
  RET_Z: () => "RET Z",
  RET_NC: () => "RET NC",
  RET_C: () => "RET C",
  PUSH_RR: (o) => `PUSH ${o.rr}`,
  POP_RR: (o) => `POP ${o.rr}`,
  RST: (o) => `RST $${hex(o.n8)}`,
  SLA_R: (o) => `SLA ${regOrMem(o.r)}`,
  SRA_R: (o) => `SRA ${regOrMem(o.r)}`,
  SRL_R: (o) => `SRL ${regOrMem(o.r)}`,
  ROL_R: (o) => `ROL ${regOrMem(o.r)}`,
  ROR_R: (o) => `ROR ${regOrMem(o.r)}`,
  SWAP_R: (o) => `SWAP ${regOrMem(o.r)}`,
  BIT_R: (o) => `BIT ${o.bit}, ${regOrMem(o.r)}`,
  RES_R: (o) => `RES ${o.bit}, ${regOrMem(o.r)}`,
  SET_R: (o) => `SET ${o.bit}, ${regOrMem(o.r)}`,
  EX_DE_HL: () => "EX DE, HL",
  SWAP_RR: () => "SWAP",
  IN_A_PORT: (o) => `IN A, [$${hex(o.port)}]`,
  OUT_PORT_A: (o) => `OUT [$${hex(o.port)}], A`,
  LD_A_IO: (o) => `LD A, [IO+$${hex(o.n8)}]`,
  LD_IO_A: (o) => `LD [IO+$${hex(o.n8)}], A`,
  MUL_R: (o) => `MUL A, ${regOrMem(o.r)}`,
  DIV_R: (o) => `DIV A, ${regOrMem(o.r)}`,
  MOD_R: (o) => `MOD A, ${regOrMem(o.r)}`,
  PUSH_ALL: () => "PUSH ALL",
  POP_ALL: () => "POP ALL",
  LD_R_IXD: (o) => `LD ${o.r}, [IX${disp(o.d8)}]`,
  LD_IXD_R: (o) => `LD [IX${disp(o.d8)}], ${o.r}`,
  LD_R_IYD: (o) => `LD ${o.r}, [IY${disp(o.d8)}]`,
  LD_IYD_R: (o) => `LD [IY${disp(o.d8)}], ${o.r}`,
  INC_ADDR: (o) => `INC [${hexAddr(o.addr)}]`,
  DEC_ADDR: (o) => `DEC [${hexAddr(o.addr)}]`,
  LD_ADDR_N8: (o) => `LD [${hexAddr(o.addr)}], $${hex(o.n8)}`,
  LD_A_RND: () => "LD A, RND",
  WAIT_VBLANK: () => "WAIT",
  SEX_A: () => "SEX",
};
function regOrMem(name) {
  return name === "M" ? "[HL]" : name;
}
function disp(value) {
  const signed = s8(value);
  return signed >= 0 ? `+${signed}` : `${signed}`;
}
export function decodeInstruction(readByte, address) {
  const code = readByte(address) & 0xff;
  const op = OPCODE_BY_CODE[code];
  if (!op) {
    return {
      address, code, size: 1, mnemonic: "DB", text: `DB $${hex(code)}`,
      bytes: [code], cycles: 4, operands: {},
    };
  }
  const bytes = [];
  for (let i = 0; i < op.size; i++) bytes.push(readByte(address + i) & 0xff);
  const operands = {};
  const kind = op.operands;
  if (["r","r,hl","r,hli","r,hld","r,de","r,bc"].includes(kind)) {
    operands.r = REG8_NAMES[bytes[1] & 7];
  } else if (["hl,r","hli,r","hld,r","de,r","bc,r"].includes(kind)) {
    operands.r = REG8_NAMES[bytes[1] & 7];
  } else if (kind === "rr") {
    operands.rr = PAIR_NAMES[bytes[1]] ?? `RR${bytes[1]}`;
  } else if (kind === "n8" || kind === "port" || kind === "e8") {
    operands.n8 = bytes[1];
    operands.port = bytes[1];
    operands.e8 = bytes[1];
  } else if (kind === "addr" || kind === "n16") {
    operands.addr = bytes[1] | (bytes[2] << 8);
    operands.n16 = operands.addr;
  } else if (kind === "rel") {
    operands.rel = s8(bytes[1]);
    operands.target = (address + op.size + operands.rel) & 0xffff;
  } else if (kind === "r,n8") {
    operands.r = REG8_NAMES[bytes[1] & 7];
    operands.n8 = bytes[2];
  } else if (kind === "r,r") {
    operands.rd = REG8_NAMES[(bytes[1] >> 4) & 7];
    operands.rs = REG8_NAMES[bytes[1] & 7];
  } else if (kind === "r,addr") {
    operands.r = REG8_NAMES[bytes[1] & 7];
    operands.addr = bytes[2] | (bytes[3] << 8);
  } else if (kind === "addr,r") {
    operands.r = REG8_NAMES[bytes[1] & 7];
    operands.addr = bytes[2] | (bytes[3] << 8);
  } else if (kind === "rr,n16") {
    operands.rr = PAIR_NAMES[bytes[1]] ?? `RR${bytes[1]}`;
    operands.n16 = bytes[2] | (bytes[3] << 8);
  } else if (kind === "bit,r") {
    operands.bit = (bytes[1] >> 4) & 7;
    operands.r = REG8_NAMES[bytes[1] & 7];
  } else if (kind === "r,d8") {
    operands.r = REG8_NAMES[bytes[1] & 7];
    operands.d8 = bytes[2];
  } else if (kind === "d8,r") {
    operands.d8 = bytes[1];
    operands.r = REG8_NAMES[bytes[2] & 7];
  } else if (kind === "addr,n8") {
    operands.addr = bytes[1] | (bytes[2] << 8);
    operands.n8 = bytes[3];
  }
  const formatter = DISPLAY[op.mnemonic];
  const text = formatter ? formatter(operands) : op.mnemonic;
  return {
    address, code, size: op.size, mnemonic: op.mnemonic,
    text, bytes, cycles: op.cycles, operands,
    isJump: /^(JP|JR|CALL|RET|RST|DJNZ|LOOP)/.test(op.mnemonic),
    isCall: op.mnemonic.startsWith("CALL"),
    isReturn: op.mnemonic.startsWith("RET"),
    target: operands.target ?? operands.addr ?? null,
  };
}
export function disassembleBytes(bytes, origin = 0, count = Infinity) {
  const data = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes);
  const out = [];
  let offset = 0;
  while (offset < data.length && out.length < count) {
    const address = origin + offset;
    const instruction = decodeInstruction(
      (addr) => data[addr - origin] ?? 0, address);
    if (offset + instruction.size > data.length) {
      out.push({
        address, size: data.length - offset, mnemonic: "DB",
        text: `DB ${[...data.subarray(offset)].map((b) => "$" + hex(b)).join(", ")}`,
        bytes: [...data.subarray(offset)], cycles: 4, operands: {},
      });
      break;
    }
    out.push(instruction);
    offset += instruction.size;
  }
  return out;
}
export function disassembleMemory(memory, address, count = 16) {
  const out = [];
  let pc = address & 0xffff;
  for (let i = 0; i < count; i++) {
    const instruction = decodeInstruction((addr) => memory.peek(addr), pc);
    out.push(instruction);
    pc = (pc + instruction.size) & 0xffff;
  }
  return out;
}
export function formatInstruction(instruction, symbols = {}) {
  const byteText = instruction.bytes.map((b) => hex(b)).join(" ");
  let text = instruction.text;
  if (instruction.target !== null && instruction.target !== undefined) {
    const label = Object.entries(symbols)
      .find(([, addr]) => addr === instruction.target)?.[0];
    if (label) text += ` ; ${label}`;
  }
  return `${hexAddr(instruction.address)}  ${byteText.padEnd(11)} ${text}`;
}
export function formatDisassembly(instructions, symbols = {}) {
  return instructions.map((i) => formatInstruction(i, symbols)).join("\n");
}
export function findReferences(bytes, origin, target) {
  return disassembleBytes(bytes, origin)
    .filter((i) => i.target === target)
    .map((i) => i.address);
}
export function traceControlFlow(bytes, origin, entry = origin, maxSteps = 1000) {
  const visited = new Set();
  const queue = [entry];
  const data = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes);
  while (queue.length > 0 && visited.size < maxSteps) {
    let pc = queue.shift();
    while (pc >= origin && pc < origin + data.length && !visited.has(pc)) {
      visited.add(pc);
      const instruction = decodeInstruction(
        (addr) => data[addr - origin] ?? 0, pc);
      if (instruction.isCall && instruction.target !== null) {
        queue.push(instruction.target);
      }
      if (instruction.isJump && !instruction.isCall) {
        if (instruction.target !== null) queue.push(instruction.target);
        if (/^(JP_|JR_REL|RET)/.test(instruction.mnemonic)) break;
      }
      if (instruction.isReturn) break;
      if (instruction.mnemonic === "HALT") break;
      pc += instruction.size;
    }
  }
  return [...visited].sort((a, b) => a - b);
}
export function instructionAt(bytes, origin, address) {
  const all = disassembleBytes(bytes, origin);
  return all.find((i) => i.address === address) ?? null;
}
