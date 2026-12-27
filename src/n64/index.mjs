export * from "./util.mjs";
export * from "./memory.mjs";
export * from "./cop0.mjs";
export * from "./fpu.mjs";
export * from "./cpu.mjs";
export * from "./rsp.mjs";
export * from "./rdp.mjs";
export * from "./asm.mjs";
export * from "./system.mjs";
import { N64System, Debugger } from "./system.mjs";
import { assemble } from "./asm.mjs";
export function createSystem(options = {}) {
  return new N64System(options);
}
export function createDebugger(system) {
  return new Debugger(system);
}
export function runProgram(source, options = {}) {
  const system = new N64System(options);
  const base = options.baseAddress ?? 0x80000400;
  const assembled = assemble(source, base);
  system.loadProgram(assembled.bytes, base);
  const steps = options.steps ?? 1000;
  system.runSteps(steps);
  return { system, assembled };
}
