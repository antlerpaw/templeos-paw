export {
  ALU_NAMES, CONDITION_NAMES, FLAG_BITS, Flags, Memory, REG16_NAMES,
  REG8_NAMES, Registers, SEG_NAMES, conditionHolds, formatSegmentOffset,
  hex, maskFor, parityEven, physicalAddress, signExtend8, toSigned,
} from "./core.mjs";
export {
  DiskImage, Keyboard, PortBus, TextScreen, Timer,
} from "./devices.mjs";
export { Cpu, CpuError, DivideError } from "./cpu.mjs";
export { Bios } from "./bios.mjs";
export {
  Assembler, AssemblerError, assemble, parseNumberToken, parseOperand,
  splitOperands, stripComment,
} from "./assembler.mjs";
export {
  Disassembler, disassemble, disassembleOne,
} from "./disassembler.mjs";
export { Machine, createMachine } from "./machine.mjs";
export {
  BOOT_LOAD_OFFSET, BOOT_SECTOR_SIZE, BootError, DISK_READ_BOOT_SOURCE,
  HELLO_BOOT_SOURCE, assembleDiskReadBootSector, assembleHelloBootSector,
  bootFromDisk, hasBootSignature, loadBootSector, makeBootableImage,
  validateBootSector,
} from "./boot.mjs";
export { Debugger, createDebugger } from "./debugger.mjs";
import { Machine } from "./machine.mjs";
import { assemble } from "./assembler.mjs";
import { loadBootSector } from "./boot.mjs";
export function runBootSector(image, options = {}) {
  const machine = new Machine(options.machine ?? {});
  if (options.disk) {
    machine.attachDisk(options.disk);
  }
  if (options.keys) {
    machine.keyboard.pushString(options.keys);
  }
  loadBootSector(machine, image, options);
  const result = machine.run(options.maxInstructions ?? 100000);
  return { machine, result, screenText: machine.screenText() };
}
export function assembleAndRun(source, options = {}) {
  const assembled = assemble(source, options.assembler ?? {});
  const machine = new Machine(options.machine ?? {});
  if (options.disk) {
    machine.attachDisk(options.disk);
  }
  if (options.keys) {
    machine.keyboard.pushString(options.keys);
  }
  const origin = assembled.origin;
  machine.loadProgram(assembled.bytes, 0, origin === 0 ? 0x7c00 : origin);
  const result = machine.run(options.maxInstructions ?? 100000);
  return { machine, assembled, result, screenText: machine.screenText() };
}
export const SUPPORTED_OPCODE_NOTES = [
  "real-mode 16-bit subset; no 0x0F escape, no 32-bit operand/address prefixes",
  "no x87 FPU opcodes 0xD8-0xDF, no 0x62/0x63/0x82 is aliased to 0x80 group",
  "BIOS is high-level: int 10h/11h/12h/13h/15h/16h/1Ah, other vectors use the IVT",
];
